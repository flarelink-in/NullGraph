# Requests from an engine that owns its passes: what 1.3.1 takes (design)

**Status: R1–R5 built, 2026-11-26, over two sessions; checked headless and on the device (every GPU suite on
Node/Dawn AMD and NVIDIA and Chrome AMD); version 1.3.1; committed one phase a commit, R1 to R5, each validated
alone in a temporary worktree.** Asked by the user: "could you start working on
`axion-engine/docs/null-graph-requests.md` and bump the package version to 1.3.1"; the second session at "you were
working previously on this but had to stop … could u continue". Built in the order of §9's phases. Results are in
§11; the release note is [`release-1.3.1.md`](./release-1.3.1.md). **Decided by the user, 2026-11-26, as
recommended** ("yes u can accept recommmendation and continue"): §2's choice of what 1.3.1 takes, the core's
growth (§11, +24%), and NG-23's refusals in a patch release.

**The source.** Axion's request list (`D:/orion-realms/axion-engine/docs/null-graph-requests.md`, written
2026-11-26 against null-graph 1.3.0 at `316b483`) names 24 requests, NG-1 to NG-24. Each one says what Axion
does until it ships and what that costs. Axion's rule is that it never edits null-graph, so this document is
null-graph's own answer: what the library takes, in what form, and what it leaves.

**The test for each request** (plan §1, plan-2 §3's rule, design principles): does it serve any engine that
owns its passes, batches and worker, not only Axion? Every request taken here passes that test. What stays
Axion's own (cells, streaming, the floating origin, its look interfaces, collision) is the list's own §4,
and nothing here touches it.

---

## 1. Integration facts (verified against this repository at `316b483`)

| Claim | Where | Consequence |
|---|---|---|
| `init` catches every error, option validation included, logs it, and resolves `{ success: false, error }` | `src/core/NullGraph.ts:48`, its `catch` at 69 | A caller that forgets to read `success` goes on with `engine.device` undefined. A typed rejection must be opt-in: the result form is public API and callers read it |
| The failure points of `init` are distinct throws | `src/core/WebGPUContext.ts:108` (`validateInitOptions`), 204 (`navigator.gpu` missing), 236 (no adapter), 276 (`requestDevice`), 131 (`getContext`) | Each can carry its own code at the point it is raised |
| T9 checks that a bundle of `NullGraph` alone contains `'NullGraph Initialization Failed'` | `test/core-textures.test.mjs:503` | The log line stays, word for word |
| `PipelineConfig` has no pipeline field; `createBatch` and `createBatchAsync` compile a module and a pipeline on every call, `layout: 'auto'` | `src/core/types.ts:10`, `src/core/BatchManager.ts:112`, 132, 175 | A caller compiling one shader for many batches pays the compile per batch |
| Group 0 is bound from `pipeline.getBindGroupLayout(0)`, camera at 0 and the batch's storage at 1 | `src/core/BatchManager.ts:241` | Works for any pipeline, `'auto'` or explicit, so a pipeline compiled elsewhere can back a batch. A shader that reads no instances still has to touch binding 1 (gotchas: "Group 0 is engine-owned") |
| A compute stage compiles its module and pipeline at creation | `src/core/BatchManager.ts:261`, 281 | Same as batches |
| The render pipeline's state is `topology` only, one `blend` for every target, `depth24plus` hardcoded | `src/core/BatchManager.ts:157`–199 | No cull mode, depth bias, per-target blend, depth format or multisampling |
| `RenderPipeline.render` dispatches with `instanceof ComputeStageNode` and `instanceof RenderPassNode` | `src/core/RenderPipeline.ts:24`, 74 | A node from a second copy of null-graph matches neither and is skipped without a word. A `null` entry is skipped the same way, and callers may rely on that |
| A main-screen pass clears to (0.05, 0.05, 0.05, 1) and depth 1, whatever it was given | `src/core/RenderPipeline.ts:86`–96 | A world without a sky shows that grey |
| A non-indexed batch always draws 3 vertices; an indirect batch draws once at offset 0 | `src/core/RenderPipeline.ts:150`–158 | |
| Compute stages share one compute pass until a clear or a render pass ends it | `src/core/RenderPipeline.ts:30`–48 | A stage timed with `timestampWrites` needs a pass of its own |
| Extras import core as types only: no `dist/*.js` but `index.js` carries core's code | `grep 'Initialization Failed' dist/*.js` | An extra calling a new engine method needs the app's engine at the same version, which the single package guarantees |
| `PostChain.compile()` builds a new `ParamArena`, then `e.bind(slot)`; an effect flushes its constructor values on its FIRST bind only | `src/extras/post/PostChain.ts:185`–190, `src/extras/post/PostEffectBase.ts:39` | **A recompile zeroes every effect's parameters.** Measured on a mock device: `Tonemap({ exposure: 1.5 })`, then `chain.compile()` or `setChain` again with the same effects, reads `exposure` 0, which draws black. Not in the request list; found while reading NG-4 |
| `describeLayout()` gives each effect's slice offset, keyed by name, with field names only | `src/extras/post/ParamArena.ts:152` | No field offsets or types |
| An effect's `schema` is `protected` | `src/extras/post/PostEffectBase.ts:20` | |
| `PostChain.compile()` makes every pass with the synchronous `createBatch` | `src/extras/post/PostChain.ts:506`, 599 | A WGSL error throws nothing; the first frame waits for the compile |
| A resize that changes the pass count re-instantiates every pass | `src/extras/post/PostChain.ts:284` | Bloom's mip count follows the size, so a small resize recompiles |
| `TransientPool`'s declare phase allocates nothing; `info()` is legal in either phase | `src/extras/post/TransientPool.ts:124`, 346 | Pass shaders can be composed on a scratch pool, without touching the chain on screen |
| `layoutFields` comes only from `dist/post.js` | `src/extras/post/index.ts:11` | Measured: `export { layoutFields } from 'dist/post.js'` bundles to 6,968 B min, 2,761 B min+gzip |
| `GodRays` clamps `samples` to 8–64; `LensFlare` clamps and floors `ghosts` to 1–8. Both are baked into the WGSL | `src/extras/post/GodRays.ts:76`, `src/extras/post/LensFlare.ts:93` | A non-integer `samples` (32.5) passes the clamp into WGSL that does not compile |
| `GPUProfiler` creates a timestamp query set unconditionally | `src/extras/profiler/GPUProfiler.ts:11` | Without `timestamp-query` that is a validation error, where `docs/api/profiler.md:17` promises a no-op |
| `timestamp-query` is not in `PROGRESSION_FEATURES` | `src/core/WebGPUContext.ts:9` | |
| `HiZPyramid.configure` makes new compute stages every time and never removes the old ones from the engine | `src/extras/visibility/HiZPyramid.ts:63` | Each resize leaks one stage per mip into `engine.computeStages` and compiles every mip's shader again |
| `VisibilitySystem.resize` reconfigures Hi-Z from the depth source given at construction | `src/extras/visibility/VisibilitySystem.ts:696` | After an engine resize the source is a destroyed texture |
| Phase 1 shadows: `update()` writes each cascade's 432-byte camera uniform and needs no `VisibilitySystem`; only `registerCaster` does | `src/extras/shadows/ShadowSystem.ts:425`, 830; the per-cascade pass is `getOrCreatePass` (private), 1018 | Exposing the pass and the camera lets a caller draw its own casters |
| The receiver bindings take a group but no binding base | `src/extras/shadows/shadowShaders.ts:42`, `atlasShaders.ts:68` | |
| `test/gpu/drive-page.mjs`'s `send()` has no timeout, and nothing watches the socket closing | `test/gpu/drive-page.mjs:170` | A page or GPU process that stops answering hangs the driver |

## 2. What 1.3.1 takes, and what it leaves

| # | Request | 1.3.1 | Section |
|---|---|---|---|
| NG-1 | `init` that fails loudly, with a code | **Taken** | §3.1 |
| NG-2 | Batches and stages from a pipeline compiled once | **Taken** | §3.2 |
| NG-3 | An asynchronous `PostChain` compile | **Taken** | §5.3 |
| NG-4 | Post parameters a worker can own | **Taken**, with the recompile fix | §5.1, §5.2 |
| NG-5 | No compile on a resize whose passes are unchanged | **Taken** | §5.4 |
| NG-6 | A clear colour for the main screen pass | **Taken** | §3.5 |
| NG-7 | Group 0 without the batch's storage | **Taken** | §3.4 |
| NG-8 | Nodes dispatched by a tag | **Taken** | §3.6 |
| NG-9 | Pipeline state | **Taken**: cull mode, front face, depth bias, depth format, a blend per target, multisampling | §3.3 |
| NG-10 | Indirect draws at an offset, many from one buffer | **Part:** a vertex count for non-indexed batches. The rest is left (C13 pulls it; it needs a caller-owned argument buffer's ownership rules) | §3.7 |
| NG-11 | Shadow casters the caller draws | **Taken for Phase 1 (cascades):** the cascade's pass, camera and caster parameters, and receiver bindings at a binding base. The atlas path's casters are left | §7 |
| NG-12 | `VisibilitySystem` over the caller's buffers; Hi-Z fixes | **The two fixes.** External backing is left: D6, decided by Axion's C8 spike, decides whether it is wanted | §6 |
| NG-13 | Lights at the caller's group | Left: P2 (Nekobin N3); its camera argument is a CPU `Camera`, so honouring it needs a new parameter type | §10 |
| NG-14 | Text in a worker | Left: P1 for C7, after C5.3 and C5.4; needs its own worker harness | §10 |
| NG-15 | The profiler without the feature; timing per pass | **Taken** | §4 |
| NG-16 | Device loss surfaced | Left: the request is a restore path that rebuilds pipelines and uploads again, a design of its own | §10 |
| NG-17 | `layoutFields` from an entry with no side effects | **Taken:** `null-graph/post/layout` | §5.5 |
| NG-18 | The page driver's DevTools calls | **Taken** | §8 |
| NG-19 | The camera's WGSL and offsets, exported | **Taken** | §3.8 |
| NG-20 | `Outline` on sloped planes; `CelShade`'s blacks | Left for the user: a look change to presets other demos use (as `ChainPresets.anime()` was, 2026-10-15) | §10 |
| NG-21 | Terrain | Left: Cycle E, E0 not started | §10 |
| NG-22 | Skinning WGSL at the caller's group | Left: P2 (C9, C10) | §10 |
| NG-23 | Options refused, not clamped | **Taken** for the options baked into WGSL: `GodRays.samples`, `LensFlare.ghosts` | §5.6 |
| NG-24 | Compile errors with fields | **Taken** | §3.1 |

Every change is additive except three, which are fixes and are named in the release note:
- a recompiled `PostChain` keeps its effects' values (it zeroed them);
- `GodRays` and `LensFlare` refuse a `samples` or `ghosts` they used to clamp;
- one type widens: `PipelineConfig.shaderCode` and `ComputeStageConfig.shaderCode` become optional, because
  a pipeline can be given instead. Code that writes configs is unaffected. Code that reads `.shaderCode` from a
  config typed `PipelineConfig` gets `string | undefined`.

## 3. Core

### 3.1 Failures with a code (NG-1, NG-24)

- **`EngineInitResult.code`** on every failure: `'BAD_OPTIONS' | 'NO_WEBGPU' | 'NO_ADAPTER' |
  'DEVICE_REQUEST_FAILED' | 'CANVAS_CONTEXT_FAILED' | 'INIT_FAILED'` (anything else), raised at the points
  of §1's second row.
- **`EngineInitOptions.throwOnFailure`** (default `false`): `init` rejects with a `NullGraphInitError`
  (`name`, `code`, `cause`, the same message) and logs nothing. Without it, `init` resolves and logs as
  before. The default stays because the result form is what callers read today.
- **`NullGraphCompileError`** (`name`, `kind`: `'batch' | 'compute stage' | 'render pipeline' |
  'compute pipeline'`, `label`, `deviceMessage`): what `createBatchAsync`, `createComputeStageAsync` and
  §3.2's compiles reject with. Their messages are unchanged
  (`NullGraph: batch "<label>" did not compile: <device message>`), so code matching them still matches.
- Both classes are exported from core, and checked by `name` as well as `instanceof`, since a second copy of
  null-graph makes its own class.

### 3.2 Pipelines compiled once (NG-2)

```ts
const pipeline = await engine.compileRenderPipelineAsync(scenePass, { shaderCode, vertexLayouts, cullMode: 'back' });
const batch = engine.createBatch(scenePass, { pipeline, strideFloats: 16, maxInstances: 1024 });
const cull = await engine.compileComputePipelineAsync({ name: 'cell cull', shaderCode: cullWGSL });
const stage = engine.createComputeStage({ name: 'cell 12 cull', pipeline: cull, dispatchCount: [4, 1, 1] });
```

- **`compileRenderPipelineAsync(target, options)`.** `target` is the pass the batches will draw in, or
  `{ depth: boolean }` before that pass exists: the pass decides only whether the pipeline has depth state.
  `options` is `RenderPipelineOptions`: `shaderCode`, `label` and every field that shapes a pipeline (§3.3).
  The module is made inside a validation error scope, as `createBatchAsync` does, so a rejection carries what
  the device said about the WGSL.
- **`compileComputePipelineAsync({ name, shaderCode })`.** The same for a compute stage.
- **`PipelineConfig.pipeline` and `ComputeStageConfig.pipeline`.** Exactly one of `shaderCode` and `pipeline`.
  With a pipeline, nothing is compiled: the batch's buffers and group 0 come from the pipeline's layout, as
  today. `createBatchAsync` and `createComputeStageAsync` take one too, and compile nothing.
- **Fail loud.** With `pipeline`, each field that would shape a pipeline (`vertexLayouts`, `topology`,
  `targetFormat(s)`, `blend`, `targetBlends`, the depth fields, `depthOnly`, `cullMode`, `frontFace`,
  `multisample`) is refused by name: it would be ignored. The engine cannot read a compiled pipeline's state,
  so a pipeline that does not suit its pass (formats, depth, samples) fails as WebGPU's own validation error at
  the first draw. The API guide says so.
- **What stays the caller's:** the pipeline. The engine frees a batch's buffers, never its pipeline, which
  other batches may share.

### 3.3 Pipeline state (NG-9)

`RenderPipelineOptions` (and so `PipelineConfig`) gains:

| Field | Goes to | Refused when |
|---|---|---|
| `cullMode`, `frontFace` | `primitive` | |
| `depthBias`, `depthBiasSlopeScale`, `depthBiasClamp` | `depthStencil` | the target has no depth: they would be ignored |
| `depthFormat` (default `'depth24plus'`) | `depthStencil.format` | the target has no depth; on a main-screen pass, any format but `'depth24plus'`, the engine's depth texture |
| `targetBlends` | one `blend` per color target, `undefined` for none | given with `blend`; a length other than the target count |
| `multisample` | `multisample` | a count above 1 on a main-screen pass, whose targets are single-sampled |

Existing configs build the same descriptor field for field (H19 checks it). `PostChain`'s warning about a scene
depth format other than `depth24plus` now names the way out: batches drawn into that pass set `depthFormat`.

### 3.4 Group 0 without the batch's storage (NG-7)

`PipelineConfig.storage` (default `true`). `false` binds the camera alone at group 0, for a shader that reads
no instances: a sky, a fullscreen pass. The batch's storage buffer is still allocated, so `updateBatchData`
still sets the instance count, and `clearBatch` frees it as before. The shader must still use the camera, or
`'auto'` drops it too; the guide says so.

### 3.5 The main screen pass's clear (NG-6)

`RenderPassConfig.clearValue` and `depthClearValue`, for a main-screen pass only: other passes clear through
their own attachments, so there the two are refused by name. `RenderPassNode.clearValue` and `depthClearValue`
are public and mutable; the defaults stay (0.05, 0.05, 0.05, 1) and 1.

### 3.6 Nodes dispatched by a tag (NG-8)

`RenderPassNode.kind` is `'render'` and `ComputeStageNode.kind` is `'compute'`; `RenderPipeline.render`
dispatches on it, so a node built by another copy of null-graph (1.3.1 or later) draws. A `null` or
`undefined` entry is skipped as before. Anything else is skipped with one warning per object, naming its index
and constructor: a node from a copy older than 1.3.1 has no tag. A warning, not a throw, because the frame loop
is the wrong place to throw (principles §2) and an existing app may pass other values today.

### 3.7 A vertex count for non-indexed batches (NG-10, part)

`PipelineConfig.vertexCount` (default 3) and `RenderBatch.vertexCount`, mutable: a batch without index and
vertex buffers draws that many vertices per instance.

### 3.8 The camera's WGSL and offsets (NG-19)

Core exports `CAMERA_WGSL` (the `struct Camera` that matches `Camera.bufferData`, with the composer's field
names: `viewProj`, `view`, `proj`, `invViewProj`, `invView`, `invProj`, `eye`, `time`, `near`, `far`, `fovRads`,
`aspect`) and `CAMERA_LAYOUT`, each field's float offset and `floats: 108`. `ShaderComposer` takes the struct
from the same module, so there is one source. `Camera` writes its fields at `CAMERA_LAYOUT`'s offsets.

## 4. Profiling (NG-15)

- **`'timestamp-query'` joins `PROGRESSION_FEATURES`,** and `capabilities.timestampQuery` reports it.
  Like every progression feature, it is requested only where the adapter has it.
- **`GPUProfiler` without the feature** creates nothing; `begin`, `end` and `track` do nothing;
  `profiler.supported` is `false`. This is what `docs/api/profiler.md` already promised.
- **Per pass.** `RenderPassNode.timestampWrites` and `ComputeStageNode.timestampWrites` are passed to the
  pass that runs the node. A timed compute stage runs in a compute pass of its own: the pass is split before
  and after it, so the timing is the stage's alone. `GPUProfiler.track(node, label)` fills the node's
  `timestampWrites` from its own query set (`new GPUProfiler(device, { maxTracked })`, default 16), and
  `end(onFrame, onTracked)` reads every tracked node with the frame, in one resolve. A node that did not run
  in the frame being read (a disabled stage, a pass left out of the sequence) is reported with `ms: null`, not
  with the stale timestamps it left: a pair outside the frame's own pair did not run in it.

## 5. Post

### 5.1 Values that survive a recompile (the fix)

`PostEffectBase.bind(slot, true)` copies the effect's values from the slot it was bound to before, bit for bit
(through `u32` views). A recompile, a `setChain` with the same effects, and an effect moved to another chain
keep their values. The first bind still flushes the constructor's values. Adoption is the one case that must
not copy: the adopted array holds what its owner wrote. `Effect.bind` gains an optional second argument,
`carry`: `PostChain.compile()` passes `true`; a bind without it points at the slot as it is, as before 1.3.1,
and `setRawParams` passes `false`. (Built first with `carry` defaulting to `true`; that broke
`post-arena.test.mjs`'s "constructor values flush on first bind only", which pins the effect-level contract,
so the default stayed as it was.) An `Effect` written by hand that ignores the argument behaves as before.

### 5.2 Parameters a worker can own (NG-4)

- **`describeLayout()`**'s entries gain `index` (the effect's place among the enabled effects) and `layout`:
  each field's `{ name, type, offsetFloats }`, the offset counted from the arena's start. `fields` stays.
- **`paramsSnapshot()`**: a copy of the arena as it stands, every effect's current values in it.
- **`setRawParams(data, { seed: true })`**: the current values are copied into `data` first, then `data` is
  adopted. Without `seed`, adoption is as before.
- **`schema`** is public and read-only on `PostEffectBase`.

A worker can then lay out nothing of its own: it reads the offsets, starts from the snapshot, and writes only
what it changes.

### 5.3 An asynchronous compile (NG-3)

`setChainAsync(effects)` and `compileAsync()` compile every pass's pipeline with
`compileRenderPipelineAsync` before anything changes:
- the chain on screen keeps drawing meanwhile;
- on success the new chain is installed at once from the chain's pipeline cache (§5.4), so its first frame
  compiles nothing;
- on failure they reject with a `PostChainCompileError`, whose `failures` lists every failing pass with its
  effect's name and the device's message, and the chain on screen is untouched.

The passes are declared on a scratch `TransientPool`, which allocates nothing (§1). A later `setChain`,
`setChainAsync`, `compile`, `compileAsync` or `destroy` supersedes a pending one, which then rejects saying
so. An effect changed while its pipelines compile is compiled at install as `setChain` would (correct; a hitch
at most).

### 5.4 A pipeline cache in the chain (NG-5)

Each compiled pass looks up its pipeline by composed code, target format and whether it is the screen pass,
and compiles only what it has not seen. A resize that changes the pass count, a recompile and the debug blit
reuse every pipeline whose code and format are unchanged. Bounded at 64, oldest first out; emptied on
`destroy()`.

### 5.5 `null-graph/post/layout` (NG-17)

A new entry with `layoutFields`, `SLICE_BYTES`, `SLICE_FLOATS` and the schema types, and no top-level
statement but constants. `null-graph/post` exports the same functions as before.

### 5.6 Options refused, not clamped (NG-23)

`GodRays({ samples })` outside 8–64 or not an integer, and `LensFlare({ ghosts })` outside 1–8 or not an
integer, throw naming the option and the range. Both are compiled into the WGSL, so a clamp changed the look
without a word (and a non-integer `samples` reached the WGSL). Runtime setters that clamp (`SSAO.samples`,
`Kuwahara.radius`, `CelShade.bands`) are left: the shader clamps the same value, and a setter on the frame
path is no place to throw.

## 6. Visibility: two fixes in Hi-Z (NG-12)

- `HiZPyramid.configure` removes its previous stages from the engine, and compiles its two shaders (from depth,
  from a mip) once: later configures reuse the pipelines through §3.2. `destroy()` removes its stages.
- `VisibilitySystem.resize(width, height, depthSource?)`: given the resized depth source, the pyramid is
  rebuilt from it at `width × height`, and the system keeps it for later resizes. Without one, as before.

## 7. Shadows: casters the caller draws (NG-11, Phase 1)

- **`ShadowSystem.getCascade(k)`** (Phase 1): `{ pass, camera, casterParams }`. The cascade's depth-only pass
  (the first call makes every cascade's pass, as `registerCaster` does: built first making cascade `k`'s alone,
  which left `getPasses()` with holes and a cascade no one drew into never cleared, reading depth 0, its whole
  range in shadow; found writing RG11, fixed, R28), its 432-byte camera uniform (written by `update()`), and
  its caster-parameter uniform (texel size, normal offset, bias; what `buildShadowCasterWGSL` reads). A caller
  draws its casters into `pass` with `cameraBuffer: camera`, a depth-only pipeline compiled once (§3.2) with
  depth bias (§3.3), and its own culls against `camera`. No `VisibilitySystem` is needed; `getPasses()`
  returns these passes with any others.
- **Receiver bindings at a binding base:** `buildShadowBindingsWGSL(group, bindingBase = 0)`,
  `buildAtlasBindingsWGSL(group, bindingBase = 0)` and `shadows.receiverEntries(bindingBase = 0)`, the bind
  group entries `applyToBatch` binds, so a caller can put them in a group of its own beside its other bindings.

## 8. The page driver (NG-18)

Every DevTools call on the page's own session gives up after `--cdp-timeout` seconds (default 30) and ends the
run with exit 2, naming the call. A call on a worker's session rejects instead, as a worker can go away
mid-call. A DevTools connection that closes ends the run with exit 2; the target list's `fetch` is bounded.

## 9. Phases

| Phase | Delivers | Tests |
|---|---|---|
| R1 | §3, and §4's core half: core (NG-1, 2, 6, 7, 8, 9, 10 part, 15 part, 19, 24) | R1–R13 headless (`test/core-requests.test.mjs`), RG1–RG6 on the device (`test/core-gpu/run.js`); R29, the guide's example (R5) |
| R2 | §5: post (the fix, NG-3, 4, 5, 17, 23) | R14–R19 headless (`test/post-requests.test.mjs`), RG7–RG8 |
| R3 | §4's profiler, §6, §7 (NG-15, 12, 11) | R21–R22 (`test/profiler.test.mjs`), R23–R26 and R28 (`test/visibility-requests.test.mjs`), RG9–RG11 |
| R4 | §8: the page driver (NG-18) | R27 (`test/gpu/drive-page-timeout.mjs`): a real headless Chrome on a page that stops answering |
| R5 | 1.3.1: the manifest, the agent kit, the API guides, the release note | `test:agent-kit`, every headless suite, the GPU suites of §11 |

Each new test is watched failing against 1.3.0's build (or against a mutation of the new code) before it is
trusted.

## 10. Left, and why

- **NG-10's indirect offset and draw count, and multi-draw.** A caller-owned argument buffer needs ownership
  and validation rules (whose buffer, what size per draw); C13 pulls it.
- **NG-11's callback form, and atlas casters.** The node array is the execution model; a callback per cascade
  would be a second one. §7 gives the same result with nodes. Atlas casters (spot and point lights) are viewport-
  scoped batches per tile; nothing in C5.4 needs them.
- **NG-12's external backing** (planned, `docs/architecture-tree.md:211`). Whether Axion adopts
  `VisibilitySystem` at all is D6, decided by its C8 spike.
- **NG-13.** `getShaderLayout({ group, bindingBase })` is small; honouring `getComputeStage(camera)` needs a
  GPU buffer where it takes a CPU `Camera`. Both together, when Nekobin N3 pulls them.
- **NG-14.** A worker harness for text (atlas, layout, `WorldTextSystem` on an `OffscreenCanvas`), the
  font-loading path, async text batches, pixel maths from the pass's size. C7.
- **NG-16.** Surfacing `device.lost` is a line; the request is the restore path (rebuild every pipeline and
  upload again), which touches every extra. Its own design.
- **NG-20.** The fix exists (the portfolio's lab m1, `Ink`), but it changes how `Outline` and `CelShade` look
  wherever they are used, presets included. The user's call, as `ChainPresets.anime()`'s change was.
- **NG-21** is Cycle E; **NG-22** waits for C9 and C10.

## 11. Results

**First session, 2026-11-26: R1–R4 built and checked headless; stopped at the user's word ("could u stop for now
and update the work logs") before the device checks and R5.** The second session's results follow the first's,
after "Not done" (which records what the first session left).

**R1, core.** Built as §3 and §4's core half describe. `test/core-requests.test.mjs`, 17 checks (R1–R13), wired
into `test:core`:
- Watched failing against 1.3.0's build: 15 of 17 failed. The other 2 are guards that 1.3.0's behaviour holds
  (a successful init has no code; a 1.3.0 config builds its 1.3.0 descriptor key for key), and they pass on both.
- 10 mutations of the built `dist/index.js`, each caught. They were: `messageOf` stringifying a GPUError, shape
  fields ignored, any depth format on the main pass, depth bias dropped, `storage: false` ignored, dispatch by
  `instanceof`, a timed stage sharing its pass, the grey clear, `vertexCount` ignored, `throwOnFailure` ignored.
- The 16 headless suites exited 0 after R1 (not re-run after R2–R4).
- One test fix during the build: R10's pattern, after the warning was shortened.

**Size (T9's method; no line holds `NullGraph` alone).**
- `NullGraph` alone: 6,467 B min+gzip at `316b483`, 8,012 B now (+1,545 B, +24%).
- The whole core entry: 9,484 B, now 11,218 B.
- Shortening the new messages saved 89 B; folding the four async compiles into one helper (`compiled()`, which
  also pops its error scope when making the module throws) saved 87 B more.
- `BatchManager` is most of it: 6,562 B min before, 9,350 B now.
- For the user: accept the growth, or name what to cut.

**R2, post.** Built as §5 describes, but for `carry`'s default (§5.1). `test/post-requests.test.mjs`, 10 checks
(R14–R19), wired into `test:post`:
- Watched failing: 9 of 10 failed against the build before R2. R14's first case already passed there, because
  `PostEffectBase`'s carry had been built. Mutation M1 (compile without carry) then failed both R14 cases.
- 7 more mutations of `dist/post.js`, each caught: setRawParams carrying, seed copying nothing, field offsets
  without their slice, the cache never read, a superseded compile installing, a failure not reported,
  GodRays clamping.
- `test:post`'s five files pass.
- `null-graph/post/layout`: `layoutFields` bundles to 846 B min, against 6,968 B through `null-graph/post`.

**R3, profiler, Hi-Z, shadows.** Built as §4, §6 and §7 describe.
- `test/profiler.test.mjs`: R21 and R22 added, both watched failing. Its mock device gained `features`, as a
  real device has one.
- `test/visibility-requests.test.mjs`: R23–R26, wired into `test:visibility`, all four watched failing.
- Before the fix, a 256 × 128 pyramid compiled 9 pipelines on its first configure. It now compiles 2, and a
  resize compiles none.
- Two test-side mistakes fixed while building: an atlas whose default tile exceeded its size, and `{ buffer }`
  resources compared by identity.
- No mutations run for R3.

**R4, the page driver.** `--cdp-timeout` (default 30 s), the socket's close, and a bounded target-list fetch.
R27 drives a real headless Chrome through one eval step that never returns:
- this driver exits 2 in 7.1 s, its note naming `Runtime.evaluate`;
- 1.3.0's driver, on the same page and without the new flag, hung until it was killed at 51 s, and left no Chrome
  behind.
- R27 is not in any npm script: it needs Chrome.

**Not done.**
- RG1–RG11 are written but neither added to `test/core-gpu/run.js` nor run on any adapter. The draft is
  `docs/work/drafts/1.3.1-rg-checks.js` (private notes), to append before `await finish(…)`.
- No GPU suite has been run on this work.
- The 16 headless suites have not been re-run since R2.
- R5 has not started: the version bump to 1.3.1, the agent kit's version, `docs/api/` (core, post, profiler,
  shadows, visibility), the release note.
- Axion's list (§6 there) asks that `now.md` be corrected (1.3.0 is on npm; Axion's path and imports): done in
  `now.md` this session.

**Second session, 2026-11-26 (claude2, at the user's word: "you were working previously on this but had to stop …
could u continue").** The device checks and R5. Nothing committed.

- **Headless first:** the 16 suites exit 0 on the R1–R4 tree, as the first session left it.
- **A fault in R3, found writing RG11, fixed.** `getCascade(k)` made cascade `k`'s pass alone, where
  `registerCaster` makes every cascade's. `getPasses()` then held a hole and lacked the others: `getCascade(1)` of
  3 cascades gave `[hole, cascade 1]`. A cascade no one drew into had no pass, so its layer was never cleared and
  read depth 0, which puts its whole range in shadow. The first `getCascade` call now makes every cascade's pass
  (§7). R28 (`test/visibility-requests.test.mjs`) failed on the old code ("getPasses() holds 2 entries:
  none,Shadow Cascade 1,none") and passes on the fix; R25 had missed it by asking for both cascades.
- **The drafted RG checks had two faults of their own, both fixed:**
  - RG7 built `Tonemap({ curve: 'linear' })`, a curve that does not exist (`aces`, `reinhard`, `agx`, `none`): its
    WGSL would not have compiled. Now `'none'`.
  - RG4 compared 0.5 in `rgba8unorm` exactly: NVIDIA stores 127, AMD 128 (gotchas: "A GPU does not round a float
    to 8 bits at one half"). RG4 and RG5 now compare within 1, as C1 does. This was the one failure seen on a
    device, NVIDIA's first run (21/22).
- **Changed besides:** RG11's expectation that cascade 1 reads 1 was right, and is what exposed the fault above;
  it now also checks that `getPasses()` holds both cascades, and its pipeline sets `depthBias` 2 (the draft passed
  0 and a stray `storage` field). RG8 now also checks NG-3's claim that `setChainAsync` installs with no compile of
  its own: 6 pipelines compiled asynchronously, 0 at install, on every pair.
- **The core GPU suite, 22 of 22, no WebGPU error,** under Node/Dawn on the AMD iGPU (`amd gcn-5`, D3D12, driver
  31.0.12002.1002) and the GTX 1650 (`nvidia turing`, D3D12, 32.0.15.8183), and in headless Chrome on the AMD iGPU.
  What the device read:
  - RG3: depth 0.5 unbiased and 0.50005960 with `depthBias` 1000 in `depth32float`, +5.960e-5 where 1000 · 2⁻²⁴
    predicts 5.960e-5, on all three;
  - RG9: the busy stage 0.72 ms (Node AMD), 2.03 ms (Node NVIDIA), 0.86 ms (Chrome AMD); the screen pass 0 ms
    under Node and 0.24 µs in Chrome; the disabled stage `null` on all three;
  - RG11: cascade 0 at 0.25000006, cascade 1 at 1 (cleared, though only cascade 0 was asked for).
- **Every GPU suite, against regressions** (the change touches every batch, the frame loop, post, shadows and
  Hi-Z): 19 of 19 under Node/Dawn on each GPU, the three render scenes included, and 15 of 15 in Chrome on the AMD
  iGPU (film is Node only), no WebGPU error. The first Node run read all 19 red: its `--json-dir` did not exist, so
  no suite could write its report (gotchas). Every suite's own line had passed; the rerun, with the folder made,
  is the result above.
- **8 mutants on the device** (`dist/` edited one fault at a time, the core suite run on Node/AMD, each file
  restored and its hash checked; scratch `rg-mutants.mjs`): the cascade gap (RG11), compile without carry (RG8),
  the cache never read (RG8), depth bias dropped (RG3), `storage: false` ignored (RG4, and RG11 with 2 WebGPU
  errors), the grey clear (RG5), a pass's timestamps dropped (RG9), the resized depth source forgotten (RG10).
  Each caught by the check it targets.
- **R5:** `package.json`, the agent kit's four entry documents and `test/agent-kit.test.mjs` name 1.3.1
  (`test:agent-kit` 4/4; 3/4 before the manifest moved). `docs/api/`: `core.md` (failures with a code, pipelines
  compiled once, pipeline state, `storage: false`, `vertexCount`, the clears, node kinds, timing),
  `core-reference.md` (group 0, `CAMERA_WGSL`/`CAMERA_LAYOUT`, a stage's `pipeline`), `post.md` (values across a
  recompile, the asynchronous compile, the cache, a worker's layout, `null-graph/post/layout`, the refused
  options; it had also left `GodRays.samples` out of the constructor-tier options), `profiler.md` (rewritten),
  `shadows.md` (casters you draw, receiver bindings at a base; its note that `PipelineConfig` has no `depthBias`
  was 1.3.0's), `visibility.md` (resize with a depth source; Hi-Z's compiles). The release note,
  [`release-1.3.1.md`](./release-1.3.1.md), maps each of Axion's workarounds to what replaces it.
- **R29**, new: the core guide's `cellDraws` example type-checks against `dist`'s `.d.ts`, bundles, and on the mock
  compiles one render and one compute pipeline, asynchronously, for three cells. With 1.3.0's required
  `shaderCode` restored in `dist/core/types.d.ts` it fails (TS2345: "Property 'shaderCode' is missing"); the file
  was restored after.
- **Size, measured again:** `NullGraph` alone 25,563 B min, 8,012 B min+gzip; the whole core entry 11,218 B.
  Unchanged by this session (its one code change is in shadows).
- **Headless last:** the 16 suites exit 0 on the final tree (60 s), R28, R29 and `test:agent-kit` 4/4 among them.
- **Decided and committed:** the user accepted the three recommendations (2026-11-26): §2 as it stands, the size,
  and NG-23's throw. Committed at the user's word, one phase a commit (R1 core with this design, R2 post, R3
  profiler, Hi-Z and shadows, R4 the page driver, R5 the release with the production `dist/index.js`), each
  validated alone in a temporary worktree before it was made.
- **Not done:** the tag and the publish, the user's. R27 is still in no npm script (it needs Chrome).
