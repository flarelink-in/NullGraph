# Hi-Z spikes (docs/visibility-hiz-design.md)

Scripts that measured, then decided, before and during the Hi-Z pyramid's correction. Results go into the design's
Results section. Kept by the design's Q4 (decided 2026-12-06), as the city's spikes are, though V8–V10 and HZ3 now cover
what HS0 and HS1 found.

| Spike | Asks | Run | Decides |
|---|---|---|---|
| HS0 | Does Hi-Z cull a visible object on a GPU? A wall over the right half of the view, spheres in the open (A, B) and behind it (C), each group its own mesh | `NG_DAWN_FLAGS=adapter=AMD node test/gpu/run-harness.mjs test/spikes/hiz/hs0-repro.mjs __HIZ_HS0__`; `NG_HS0_W=1920 NG_HS0_H=1080` for 1080p | That the fault is real (F1) and that 1080p allocates nothing (F2). Before H1 it drew 33 / 0 / 0 and, at 1080p, raised 47 WebGPU errors; since H1 it draws 33 / 33 / 0 at every size |
| HS1 | Which pyramid and test are conservative, and how much does each cull? Five pyramids (1.3.5's, the smallest fix, exact floor sizes, two power-of-two level 0s) on the CPU, swept over walls with holes; then today's footprint against the exact one, and against brute force | `node test/spikes/hiz/hs1-models.mjs [W H …]` | Q1: C2. F3 and F4 found here |
| HS2 | What does the pyramid's build cost on each GPU, against 1.3.5's at the nearest sizes where 1.3.5's allocates? | `NG_DAWN_FLAGS=adapter=AMD node test/gpu/run-harness.mjs test/spikes/hiz/hs2-build-time.mjs __HIZ_HS2__` (then `adapter=NVIDIA`); `NG_HS2_N=5 NG_HS2_R=5` for a smoke test | H1's exit measurement; whether the deferred four-level build in workgroup memory is worth doing |

HS0 and HS2 import the library's `dist/`: run `npm run build:lib` first, and name the adapter. HS2 is a timing run:
take its numbers on AC power with free memory, and with what else draws on the GPU closed, since a browser composites
on the integrated GPU and its work lands inside the timestamps. HS1 needs no GPU and no build.

None of them runs in CI. The suites that hold their findings are `test/visibility-cull.test.mjs` (HZ1–HZ6),
`test/visibility-gpu/run.js` (V8–V11) and `test/visibility-hiz-mutants.mjs`.
