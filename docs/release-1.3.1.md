# null-graph 1.3.1: what an engine that owns its passes asked for

**2026-11-26. Status: built; checked headless and on the device (Node/Dawn on the AMD and the NVIDIA GPU, headless
Chrome on the AMD one); committed one phase a commit at the user's word; not tagged, not published.** Asked by the
user: "could you start working on `axion-engine/docs/null-graph-requests.md` and bump the package version to
1.3.1". That list (Axion's, written 2026-11-26 against 1.3.0) names 24 requests, NG-1 to NG-24, from an engine that
owns its passes, batches and worker. What 1.3.1 takes of them, in what form, and what it leaves is designed in
[`axion-requests-design.md`](./axion-requests-design.md) (§2). The user accepted that choice, the core's growth and
NG-23's refusals in a patch release, as recommended (2026-11-26). Every change serves any such engine, not only Axion.

## 1. What changes

### Core

| Change | Request | Before 1.3.1 |
|---|---|---|
| `EngineInitResult.code` on every failure; `init(…, { throwOnFailure: true })` rejects with a `NullGraphInitError` (`code`, `cause`) | NG-1 | `init` caught every error, option validation included, logged it and resolved `{ success: false, error }`: a caller that did not read `success` went on with no device |
| `compileRenderPipelineAsync(target, options)`, `compileComputePipelineAsync({ name, shaderCode })`; `PipelineConfig.pipeline` and `ComputeStageConfig.pipeline` | NG-2 | Every `createBatch` and `createComputeStage` compiled its own module and pipeline. A caller sharing one pipeline across batches filled `RenderBatch`'s fields by hand |
| `NullGraphCompileError` (`kind`, `label`, `deviceMessage`) from every asynchronous compile | NG-24 | An `Error` whose message held the device's words after a prefix |
| `cullMode`, `frontFace`, `depthBias`, `depthBiasSlopeScale`, `depthBiasClamp`, `depthFormat`, `targetBlends`, `multisample` | NG-9 | `topology` and one blend only; `depth24plus` hardcoded |
| `PipelineConfig.storage: false`: the camera alone at group 0 | NG-7 | A shader that read no instances still had to touch binding 1 |
| `RenderPassConfig.clearValue` and `depthClearValue` for a main-screen pass; mutable on the node | NG-6 | Always `(0.05, 0.05, 0.05, 1)` and 1 |
| `RenderPassNode.kind` and `ComputeStageNode.kind`; `render()` dispatches on them | NG-8 | `instanceof`: a node of a second bundled copy was skipped without a word |
| `PipelineConfig.vertexCount` and `RenderBatch.vertexCount` (default 3) | NG-10, part | A non-indexed batch always drew 3 vertices |
| `CAMERA_WGSL` and `CAMERA_LAYOUT`, the one description `Camera` and post's composer use | NG-19 | Copied by hand into every shader and worker that read the camera |
| `timestamp-query` in `PROGRESSION_FEATURES`; `capabilities.timestampQuery`; `timestampWrites` on both node kinds, a timed stage running in a compute pass of its own | NG-15 | Not negotiated; the frame only |

### Post, profiler, visibility, shadows, tooling

| Change | Request | Before 1.3.1 |
|---|---|---|
| **A recompiled `PostChain` keeps its effects' values** | found reading NG-4 | `compile()` made a new arena and an effect wrote its constructor values on its first bind only: every recompile zeroed every parameter (`Tonemap` drew black) |
| `describeLayout()`'s `index` and per-field `layout`; `paramsSnapshot()`; `setRawParams(data, { seed: true })`; public `schema` | NG-4 | Field names only, and an adopted array held only what its owner wrote |
| `setChainAsync(effects)`, `compileAsync()`, `PostChainCompileError` naming every failing pass | NG-3 | A custom effect whose WGSL did not compile threw nothing; the first frame waited for the compile |
| A pipeline cache in each chain (64, oldest first out) | NG-5 | A resize that changed Bloom's pass count compiled every pass again |
| `null-graph/post/layout`: `layoutFields` alone, 846 B minified | NG-17 | 6,968 B through `null-graph/post` |
| `GodRays({ samples })` and `LensFlare({ ghosts })` refuse what they clamped | NG-23 | Clamped into the WGSL without a word; a non-integer `samples` reached the WGSL and did not compile |
| `GPUProfiler` without `timestamp-query` does nothing (`supported`); `track(node, label)`, `untrack`, `end(onUpdate, onTracked)` | NG-15 | Its constructor raised a validation error there; it timed the frame only |
| `HiZPyramid` compiles its two shaders once and removes its old stages; `VisibilitySystem.resize(w, h, depthSource?)` | NG-12, the two fixes | Each resize compiled one pipeline per mip and left the old stages with the engine; a resize reconfigured from the construction-time (destroyed) depth source |
| `ShadowSystem.getCascade(k)` (`pass`, `camera`, `casterParams`); `receiverEntries(bindingBase)`; `buildShadowBindingsWGSL` and `buildAtlasBindingsWGSL` at a binding base | NG-11, Phase 1 | Casters only through a `VisibilitySystem` (`registerCaster`); receiver bindings at 0–2 only |
| `test/gpu/drive-page.mjs`: `--cdp-timeout` (default 30 s) on every DevTools call, the socket's close, a bounded target fetch | NG-18 | A page or GPU process that stopped answering hung the driver (one run waited 9 minutes) |

**What behaves differently for existing code** (everything else is additive):
- a recompiled `PostChain` keeps its values (a fix: it zeroed them);
- `GodRays` and `LensFlare` throw on a `samples` or `ghosts` outside 8–64 or 1–8, or not an integer, where they
  clamped. Code passing one out of range throws in a patch release;
- `init` also requests `timestamp-query` where the adapter has it, like the other progression features;
  `autoNegotiate: false` still requests only `desiredFeatures`;
- `render()` warns once per object for an entry that is neither kind of node (a node of a null-graph before
  1.3.1, or a stray value), where it skipped it silently. `null`, `undefined` and `false` are skipped as before;
- one type widens: `PipelineConfig.shaderCode` and `ComputeStageConfig.shaderCode` are optional, because a
  pipeline can be given instead. Code that writes configs is unaffected; code that reads `.shaderCode` from a
  config typed `PipelineConfig` gets `string | undefined`.

**Left, and why** (the design's §10): NG-10's indirect offset, draw count and multi-draw (they need ownership rules
for a caller's argument buffer; C13 pulls them); NG-11's atlas casters and its callback form (the node array is the
execution model); NG-12's external buffer backing (whether Axion adopts `VisibilitySystem` is its D6); NG-13 lights
at the caller's group; NG-14 text in a worker; NG-16 the device-loss restore path; NG-20 the `Outline` and
`CelShade` look change (the user's call, as `ChainPresets.anime()`'s was); NG-21 terrain (Cycle E); NG-22 skinning
at the caller's group.

**For Axion,** what each workaround in its list becomes on 1.3.1:

| Its workaround | On 1.3.1 |
|---|---|
| Checking `init`'s result for `GPU_UNAVAILABLE` | `throwOnFailure: true`, and `code` |
| Filling `RenderBatch` and `ComputeStageNode` field by field, after a warm-up batch | `compileRenderPipelineAsync` / `compileComputePipelineAsync`, then `createBatch(pass, { pipeline, … })` / `createComputeStage({ pipeline, … })` |
| Composing each custom effect alone and an error scope around `setChain` | `setChainAsync`, rejecting with every failing pass |
| Laying out every field again, its own defaults table, writing every parameter | `describeLayout()`'s `layout`, then `setRawParams(data, { seed: true })` or `paramsSnapshot()` |
| `RENDER_STATS.pipelines` counting Bloom's resize compile | The chain's cache: a resize compiles nothing it compiled before |
| Drawing its own background under a main-screen pass | `clearValue` |
| The sky shaders' dummy read of the storage (U28) | `storage: false` |
| Its look header's copy of `struct Camera` and the driver's offsets (U26) | `CAMERA_WGSL`, `CAMERA_LAYOUT` |
| `layoutFields` from `null-graph/post` (about 7 KB in its host) | `null-graph/post/layout` |
| Stripping the compile error's prefix | `NullGraphCompileError.deviceMessage` |
| Refusing `GodRays.samples` out of range itself | The constructor refuses it |
| No shadows until D6 (`axionSunShadow` returns 1) | `getCascade(k)` for each cascade, a depth-only pipeline with `depthBias`, `receiverEntries(bindingBase)` |
| Frame intervals from `requestAnimationFrame` | `GPUProfiler.track` per pass and stage |

## 2. Tests

| Test | Where | Checks |
|---|---|---|
| R1–R13 | `test/core-requests.test.mjs` (new, in `test:core`) | Over a recording mock device: each init failure's code, `throwOnFailure`, the compile errors, pipelines compiled once and refused shape fields, the pipeline state reaching the descriptor (and a 1.3.0 config building its 1.3.0 descriptor, key for key), refused state, `storage: false`, the main pass's clears, node kinds, `vertexCount`, the camera layout, timestamps per node |
| R29 | the same | The core guide's `cellDraws` example type-checks against `dist`'s types, bundles, and compiles one render and one compute pipeline, asynchronously, for every cell |
| R14–R19 | `test/post-requests.test.mjs` (new, in `test:post`) | Values across a recompile, the layout and snapshot, seeding, the asynchronous compile and its failures and supersession, the cache across resizes, `null-graph/post/layout`, the refused options |
| R21–R22 | `test/profiler.test.mjs` | The profiler without the feature; tracked nodes' queries, and `null` for a node that did not run |
| R23–R26, R28 | `test/visibility-requests.test.mjs` (new, in `test:visibility`) | Hi-Z's stages removed and its two pipelines shared; the resized depth source kept; `getCascade`; every cascade's pass made by the first `getCascade` (R28); `receiverEntries` and the WGSL at a base |
| R27 | `test/gpu/drive-page-timeout.mjs` (needs Chrome; in no npm script) | The driver on a page whose one eval never returns: exits 2 naming the call |
| RG1–RG11 | `test/core-gpu/run.js` | On a real device: shared pipelines draw what own-pipeline batches draw; compile failures in the device's words; cull mode, front face and depth bias read back from `depth32float`; `storage: false`; the clears (reverse-Z included); `vertexCount`; `setChainAsync` installing with no compile of its own and rejecting a broken pass while the old chain draws on; a recompile keeping `Tonemap`'s exposure; resizes compiling nothing; per-node timing; Hi-Z from a resized source; a caller-drawn caster in cascade 0 with cascade 1 still cleared |
| agent kit | `test/agent-kit.test.mjs` | The manifest and the kit's entry documents name 1.3.1 |

## 3. Results

**2026-11-26 (Claude, Opus 5.5).** Built in two sessions; numbers and evidence in the design's §11.
- **Headless:** the sixteen suites exit 0 on the final tree, R28, R29 and the agent kit's 4 of 4 among them.
- **Watched failing first:** every new check, against 1.3.0's build or a mutation of the new code, but two that
  guard 1.3.0's behaviour and pass on both builds by design (a successful init has no code; a 1.3.0 config builds
  its 1.3.0 descriptor). 18 mutants of the built files headless, all caught; R28 against the code before its fix;
  R29 against 1.3.0's required `shaderCode`.
- **On the device:** the core suite 22 of 22 (C1–C11, RG1–RG11) under Node/Dawn on the AMD iGPU (`amd gcn-5`) and
  on the GTX 1650 (`nvidia turing`), and in headless Chrome on the AMD one, no WebGPU error. 8 mutants of the built
  files, one fault each (the cascade gap, carry, the cache, depth bias, `storage: false`, the grey clear, a pass's
  timestamps, the resized depth source), each caught on the device by the check it targets.
- **Every GPU suite, against regressions:** 19 of 19 under Node/Dawn on each GPU (shadows, sky, visibility, loaders,
  core, onnx, inference, picking, text, text-world, textures, probes, agents 197/197, physics, agent-tools, film,
  and the three render scenes), and 15 of 15 in Chrome on the AMD iGPU (film is Node only), no WebGPU error.
- **Two faults found while checking,** both fixed: `getCascade(k)` made only cascade `k`'s pass, so `getPasses()`
  could hold holes and a cascade no one drew into was never cleared (it read depth 0: its whole range in shadow);
  and two of the drafted device checks were wrong (a `Tonemap` curve that does not exist; an exact compare of a
  colour that NVIDIA and AMD round differently).
- **Size:** `NullGraph` alone 8,012 B min+gzip, against 6,467 B at 1.3.0 (+24%); the whole core entry 11,218 B
  (9,484 B). Accepted by the user (2026-11-26).

## 4. Publishing (the user's)

1. Done: the design's §2, the size and NG-23's throw accepted; committed one phase a commit (R1 core, R2 post, R3
   profiler, Hi-Z and shadows, R4 the page driver, R5 the release), each validated alone in a temporary worktree.
   The release commit's `dist/index.js` is the production build (`npm run build:lib:prod`), as since 1.2.0.
2. The release checklist (`agent/validation.md`): tag `v1.3.1`, `npm publish`.
3. In Axion: `npm install null-graph@1.3.1`, then remove each workaround above in the next step that touches it
   (its list's §7).
