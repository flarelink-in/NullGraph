# Draw-loop spikes (docs/draw-loop-design.md)

Scripts that measure before the draw loop's changes (this repository's plan item 28: Tessel's TS-10 and TS-11, Axion's
NG-40 and NG-42) are built. Results go into the design's Results section. No library code is changed: each imports
`dist/` as built, and the loop variants are the scripts' own copies.

| Spike | Asks | Run | Decides |
|---|---|---|---|
| DL0 | What walking a batch's `customBindGroups` with `for…in` costs in V8, against a walk by index: nanoseconds and bytes a batch | `node --expose-gc --min-semi-space-size=256 --max-semi-space-size=256 test/spikes/drawloop/dl0-forin.mjs` | TS-11's first ask (§5). On 2026-12-13: 152–168 bytes a batch a frame by `for…in`, 0 by index |
| DL1 | What a pass's batches cost the CPU a frame: L0 (`engine.render`), L1 (groups walked by index), L2 (calls that set what is set skipped), L3 (a render bundle replayed after a check of every field), L3x (L3 without the check). Scenes T (Tessel's), A (Axion's) and S (shared group 0, `firstIndex`, `baseVertex`, `firstInstance`); every picture compared with L0's to the byte | Dawn: `NG_DAWN_FLAGS=adapter=AMD node test/gpu/run-harness.mjs test/spikes/drawloop/dl1-loop.js __DL1__` (then `adapter=NVIDIA`); `NG_DL1_JSON=<file>` writes every row. Chrome: `npm run drive -- --serve . test/spikes/drawloop/index.html --wait-for "DL1 (done\|FATAL)" --timeout 900`, and with `NG_CHROME_FLAGS=--force_high_performance_gpu` for the GTX 1650 | §5's skips and §6's bundle, and P7's numbers |
| DL2 | The WebGPU rules the design leans on, on a device: state after `executeBundles`, what a bundle encoder lacks, target and read-only matching, groups across `setPipeline`, a negative `baseVertex` | Dawn: `NG_DAWN_FLAGS=adapter=AMD node test/gpu/run-harness.mjs test/spikes/drawloop/dl2-rules.js __DL2__`. Chrome: `npm run drive -- --serve . test/spikes/drawloop/dl2.html --wait-for "DL2 (done\|FATAL)"` | §3's F16. On 2026-12-13: 11 of 11 on Dawn (both GPUs) and Chrome 158 |

**DLG7** (the design's §10) is DL1 through item 28's build: after `npm run build:lib`, add `NG_DL1_LIBRARY=1` (Chrome:
`index.html?library=1`). L0 is then this file's copy of the loop before item 28, by hand; N is `engine.render`, the
library's loop; B is `engine.render` with `bundle: true`, its check included; L3x stays, a replay with no check. B must
record once a scene. Plain DL1 needs HEAD's `dist/index.js` (`git checkout -- dist/index.js`), whose
`engine.render` is L0.

**Finding what a loop costs** (how the design's DLG7 result was reached):

- `variants=L0,LP,N,NX` (`NG_DL1_VARIANTS`) runs only these variants, in this order, in every scene (S has no L0).
- **NX** is the library's own loop (`RenderPipeline`'s `encodeBatches`, reached past its privacy) in this file's
  frame, without `engine.render` around it. With N, it tells the loop's cost from the frame's.
- **LP** is L2's loop without its count of calls.
- **LX** is the library's loop as it was before the fix, copied word for word. **LXa–LXi** are copies of LX that each
  change one thing toward LP. In Chrome 158, LX was slow and LXc and LXf–LXi were not. LXg is the fix: the shared
  array reset with `fill(null)` instead of `fill(undefined)`.
- `v8=1`, with Chrome given `NG_CHROME_FLAGS=--js-flags=--allow-natives-syntax` (under Node/Dawn,
  `node --allow-natives-syntax`), logs after each variant the tier V8 runs its loop's function in
  (`%GetOptimizationStatus`): `turbofan`, `maglev`, `baseline` (Sparkplug) or `interpreted`. A loop that costs what
  LP does reads `turbofan`. V8 renumbered these bits between 13.6 (Node 24) and 15.8 (Chrome 158); the spike tells
  which numbering it runs on from a function TurboFan has just compiled. Before 2026-12-14 it named Chrome's bits by
  13.6's numbering: its `maglev` was TurboFan, and its `marked-deopt` was Sparkplug.
- Node's V8 (13.6) did not reproduce the slowdown in a pure-JavaScript copy, so no headless test guards it. Re-check
  with `library=1&variants=LP,N,NX&v8=1` after changing the loop.

DL1 is a timing run: before one that counts, check free RAM and AC power, and close what else draws on the GPU.
Numbers taken on battery are discarded. In Git Bash, give `drive` the page relative to `--serve` (a leading `/` is
rewritten into a Windows path). Smoke settings: `NG_DL1_SIZES=50 NG_DL1_FRAMES=10`, or `index.html?sizes=50&frames=10`.

None of them runs in CI.
