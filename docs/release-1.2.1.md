# null-graph 1.2.1: release without freezing, and without leaking

**2026-11-01. Status: built, reviewed and fixed, checked headless and on both GPUs; published by the user the same day
(npm `latest` 1.2.1; its tarball's production `dist` holds every change, the review fixes included); this repository
not yet committed.** Asked by the Wexy project (its frontend plan's Q12, decided 2026-11-01: "yes null-graph can
be updated, do add the required changes and validation in null-graph scope"), for its agent worlds (EA5),
which replace a world's batches, stages and post chain while the old world is still on screen.

## 1. What changes

**Compute configuration deprecation (follow-up).** `ComputeStageConfig.workgroupSize` is marked
`@deprecated`: the field is ignored, and the WGSL's `@workgroup_size(...)` alone sets the workgroup
size. Size `dispatchCount` from that shader-declared size. This documents the existing behavior;
it does not change dispatch behavior. The public field remains accepted throughout 1.x for compatibility.
Removal is planned for 2.0, not before, because removing the field is a breaking API change.
This follow-up is a source/type and documentation change, not a claim about the already-published tarball.

| Change | Where | Before 1.2.1 |
|---|---|---|
| `NullGraph.createBatchAsync(pass, config)` | `core/NullGraph.ts`, `core/BatchManager.ts` | `createBatch` compiles with `createRenderPipeline`, which can hold the caller for 0.5–27 s on a heavy shader, and allocates before a compile error shows |
| `NullGraph.removeComputeStage(stage)` | `core/NullGraph.ts` | The engine held every stage it made until `destroy()`: about 18 KB a replaced stage |
| `NullGraph.removePass(pass)` | `core/NullGraph.ts` | Only `clearPasses()`, which forgets every pass |
| `PostChain.destroy()` releases its engine batches and passes; a recompile releases the old ones | `post/PostChain.ts` | `destroy()` freed the pool and the arena only; each compiled pass's batch (a 32-byte header buffer, a pipeline) and the debug blit's stayed with the engine, and a recompile (`setChain`, a resize that changes the pass count) left the previous ones too |
| Film `output.hardwareAcceleration` | `film/output.ts`, `probe.ts`, `sinks.ts`, `session.ts`, `mediabunny.ts` | Fixed at `'no-preference'` in the sink |

Each is additive: no signature changes, and an app that uses none of them behaves as on 1.2.0, except that a
`PostChain` now frees what it made.

**`createBatchAsync`.** The same batch as `createBatch`. The module is made inside a validation error scope, so
a rejection carries what the device said about the WGSL, not only "the module is invalid", and nothing is raised
uncaptured. Nothing is allocated and the pass is untouched until the pipeline exists. An engine destroyed during
the compile rejects with nothing allocated. The viewport rule `createBatch` enforces is checked before the compile
and again after it (a batch may have joined the pass meanwhile). `createBatch` and `createBatchAsync` share
everything but the compile (`pipelineDescriptor`, `finishBatch`).

After the review of 2026-11-01, two windows across the awaits are closed:
- **The config is read once, at the call** (`snapshotConfig`). Its plain data is copied, the nested vertex layouts,
  target formats, blend state and viewport included; GPU buffers and a material stay references, as in `createBatch`.
  A caller reusing its config for the next batch while this one compiles changes nothing about this one.
- **A destroy between the batch's allocation and `NullGraph.createBatchAsync`'s own continuation** rejects. That
  destroy freed the batch's buffers with every other's, so the batch is neither tracked again nor returned.

**`removeComputeStage`, `removePass`.** Bookkeeping only: they forget, and return whether the engine held the
node. A sequence that still lists a removed stage still runs it; a removed pass's batches are the caller's to
clear first.

**`PostChain`.** `releaseEngineNodes()` clears each batch through the engine's `clearBatch` (which frees only the
buffers the engine allocated) and forgets each pass through `removePass`, the debug blit's included. It is safe
after the engine's own `destroy()`: by then the engine holds nothing of the chain's, so nothing is freed twice.

**`hardwareAcceleration`.** `'no-preference'` (default), `'prefer-software'` or `'prefer-hardware'`, refused for a
PNG sequence. A stated preference is checked codec by codec through mediabunny's `canEncodeVideo`, which takes one
(its `getEncodableVideoCodecs` does not); `'no-preference'` asks as before. The probe takes the same option. The
report's `output.hardwareAcceleration` says what was asked, and `encoderConfig` what was configured.

## 2. Tests

| Test | Where | Checks |
|---|---|---|
| H16 (two cases) | `test/core-headless.test.mjs` | `createBatchAsync` makes `createBatch`'s batch (fields, buffers, pipeline descriptor), allocates nothing and touches no pass while compiling, and is freed by `clearBatch`; a module error, a pipeline refusal, a destroyed engine, the viewport rule before and after the compile, each rejecting with nothing allocated |
| H17 | the same | `removeComputeStage` and `removePass` forget only what they name; a removed stage listed in a sequence still runs; `render()` without a sequence stops drawing a removed pass |
| H18 (two cases, the review) | the same | A destroy scheduled between the batch's allocation and the engine's continuation: rejected, untracked, its buffer released once. A config changed while its batch compiles (blend, stride, maximum, indirect, label, a nested blend factor): the pipeline and the batch both follow the config as it was |
| P1–P3 | `test/post-chain-release.test.mjs` (new, in `test:post`) | `destroy()` frees every header buffer the chain made, the blit's included, once, and forgets its passes; a recompile and a re-instantiating resize leave one chain's nodes; a chain destroyed after its engine releases nothing twice |
| B2, B8, §4.8, 1.2.1 | `test/film-browser.test.mjs` | The option's values and refusals; the probe checks a stated preference codec by codec and names it in a refusal; the sink checks and configures the same preference and the report says so; unstated, nothing changes |
| C10, C11 | `test/core-gpu/run.js` | On a real device: `createBatchAsync` draws; a WGSL error rejects in the device's words, raises nothing uncaptured, allocates nothing. A PostChain's recompile and `destroy()` free its batches (their buffers refuse use), every frame after draws cleanly, removed stages and passes are forgotten |
| G10 | `test/film-browser-gpu/cases.js` (`test:film:browser`) | In Chrome, on each GPU: the probe answers each preference at 4K; with a software encoder there, a 4K Kerr film under `'prefer-software'` films, its report says what was asked and that the encoder was configured with it, and ffprobe reads it as any other film; without one, the refusal names the preference |
| agent kit | `test/agent-kit.test.mjs` | The manifest and the kit's entry documents name 1.2.1 |

## 3. Results

**2026-11-01 (Claude, Opus 5.5, from the Wexy session).**
- Headless, after `npm run build:lib`:
  - `test:core` passes (H16 and H17 new);
  - `test:post` passes (P1 to P3 new);
  - `test:film` 116 of 116 (2 new; 2 updated: the option completes `readOutput`'s result and the report's
    output block);
  - `test:agent-kit` 4 of 4;
  - `test:visibility`, `test:shadows`, `test:picking`, `test:text` and `test:geometry` pass, after the
    `createBatch` refactor.
- **Breakages: 16 of 16 caught** (each protection broken alone, `node build.js`, its test run, restored; scratch
  `mutate_ng121.py` in the Wexy session): 4 on PostChain, 6 on core, 6 on film. Each new test was seen failing.
- The lockfile's root still says 1.1.1, as 1.2.0 left it.

**The review, 2026-11-01 evening** (an outside review of the uncommitted changes: two P2 findings, both reproduced).
- **The findings.** An engine destroyed between an async batch's allocation and the engine's own continuation:
  `createBatchAsync` resolved with the batch, tracked again, its buffer already destroyed. A config changed while its
  batch compiled: a pipeline compiled without the blend, in a batch with the later stride and indirect mode.
- **H18's two cases failed on that code exactly so,** then passed after the fixes (§1).
- **Breakages 3 of 3 caught:** the post-await check removed, the snapshot removed, the blend shared rather than
  copied. 19 of 19 in all.
- **Headless after the fix:** `test:core`, `test:post`, `test:agent-kit`, `test:visibility`, `test:shadows`,
  `test:picking`, `test:text` and `test:geometry` pass; `test:film` 116 of 116.

**On the GPUs (on the charger, the user's go):**
- **The core suite, 11 of 11 each, no uncaptured error:** Node/Dawn on the AMD iGPU (`amd gcn-5`, D3D12) and on the
  GTX 1650 (`nvidia turing`, D3D12), and headless Chrome 156 (AMD, its default adapter). C10's and C11's first run
  failed on two faults of the tests themselves, not of the engine:
  - C10 read 64×64 of a screen C6 had resized to 48×32;
  - C11 drew the scene pass after `chain.destroy()`, whose colour target was the chain's own pooled texture, freed
    with it.

  Both were fixed in the tests.
- **The browser film suite** (`npm run test:film:browser -- --gpu amd,nvidia`): 18 cases with G10 new, **435 of 435
  checks on each GPU**, no console error. G10 on both:
  - the probe answers `avc` at 4K under each preference;
  - a 1 s 4K Kerr film under `'prefer-software'` was configured with it (the real `encoderConfig`). It asked
    79.63 Mbit/s and delivered 79.59 (AMD) and 79.27 (NVIDIA): H.264 High, 3840×2160, 60 frames by ffprobe;
  - the same scene at 4K under `'no-preference'` (G3-kerr-4k) delivered 9.24 and 9.27 Mbit/s of the same 79.63 asked:
    the browser's hardware encoder undershoots by about 8.6×. That is what the option is for.

## 4. Publishing (the user's)

1. Review; commit (this repository's rule: one phase a commit, at the user's word). C10, C11 and G10 have run on both GPUs.
2. `npm run build:lib:prod` (the published `dist/index.js` is the production build, as 1.2.0's commit holds),
   then the release checklist (`agent/validation.md`): tag `v1.2.1`, `npm publish`.
3. In Wexy's frontend: `npm install null-graph@1.2.1`, regenerate the engine bundle (`dev/engine-bundle.mjs`),
   copy it to the backend, re-record the wire. The bundle's hash changes (new members and documents), so the
   backend and the frontend deploy together.
