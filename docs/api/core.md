# Core API Usage

The `null-graph` core package owns the WebGPU device, render passes, compute stages, batches, and
buffer streaming. This page covers the main `NullGraph` engine surface; see
[Deprecated API](../deprecated-api.md) if you are migrating from an older version.

> **Going lower level?** For the bind-group conventions, the instance-data layout, the `Camera`
> uniform (WGSL struct + offsets), the full `ComputeStageConfig`, and the `BufferManager` /
> `TextureManager` / `engine.ctx` surfaces, see the
> [Core Reference](./core-reference.md).

## Engine Initialization

```ts
import { NullGraph, Camera } from 'null-graph';

const engine = new NullGraph();
const result = await engine.init(canvas, {
    desiredFeatures: ['timestamp-query'],   // extra optional features, negotiated against the adapter
    powerPreference: 'high-performance',    // 'high-performance' (default) | 'low-power'
    autoNegotiate: true,                    // default: opportunistically enable modern features
    // width / height override — useful with an OffscreenCanvas
});

if (!result.success) throw new Error(result.error);
```

**A failed init says why** (1.3.1). The result carries a `code` beside `error`, and the error is logged:

| `code` | When |
|---|---|
| `'BAD_OPTIONS'` | an option init refuses (the message names it and the way out) |
| `'NO_WEBGPU'` | no `navigator.gpu`: an old browser, or Node without Dawn |
| `'NO_ADAPTER'` | `requestAdapter` gave no adapter, or threw |
| `'DEVICE_REQUEST_FAILED'` | `adapter.requestDevice` rejected |
| `'CANVAS_CONTEXT_FAILED'` | the canvas gave no `'webgpu'` context, or refused its configuration |
| `'INIT_FAILED'` | anything else |

With `throwOnFailure: true`, init rejects instead, with a `NullGraphInitError` (`code`, `cause`, the same message),
and logs nothing. A caller that forgets to read `success` then cannot go on with `engine.device` undefined. The
default stays `false`, because the result form is what existing callers read. Recognise the error by `name`
(`'NullGraphInitError'`) where a second bundled copy of null-graph may have thrown it: each copy has its own class.

`canvas` may be an `HTMLCanvasElement` **or** an `OffscreenCanvas`, so the whole engine can run in a
Web Worker — **or `null`**, see below. After init you can read `engine.width` / `engine.height`,
reach shared GPU resources via `engine.ctx` (e.g. `engine.ctx.cameraUniformBuffer`), and access
`engine.device`, `engine.bufferManager`, `engine.textureManager`, and `engine.capabilities`.

## Headless rendering & sharing a device

Two options change *where* the engine runs rather than how it renders. Both are additive — a
canvas-only `init(canvas)` behaves exactly as before.

**No canvas — `init(null, { width, height })`.** The main-screen pass renders into an offscreen
texture, `engine.screenTexture` (`RENDER_ATTACHMENT | COPY_SRC`, format `engine.ctx.format`:
`'rgba8unorm'` unless you pass `format`). This is how the engine runs in Node (Dawn), in tests, and
in the render-to-PNG tool. `width` and `height` are required — there is no canvas to size from —
and `engine.resize(w, h)` recreates the screen texture. `engine.ctx.isHeadless` tells the two apart.

```ts
const engine = new NullGraph();
await engine.init(null, { width: 512, height: 512 });
// ...build passes; a pass with isMainScreenPass: true draws into engine.screenTexture
engine.render(sequence);
// copyTextureToBuffer(engine.screenTexture) to read the frame — in a test, never in the frame loop
```

**Adopt a device — `init(canvas | null, { device })`.** Use a `GPUDevice` another library already
created instead of requesting one, so the two share buffers with no copy. The motivating case is
ONNX Runtime Web: create the session first (ORT owns the device), then adopt it, and bind a model
output's `tensor.gpuBuffer` directly in a compute stage.

```ts
import * as ort from 'onnxruntime-web/webgpu';

const session = await ort.InferenceSession.create(model, {
    executionProviders: ['webgpu'], preferredOutputLocation: 'gpu-buffer',
});
await engine.init(canvas, { device: await ort.env.webgpu.device });

const { output } = await session.run({ input });              // stays on the GPU
engine.setComputePassBindGroup(stage, [{ binding: 0, resource: { buffer: output.gpuBuffer } }, /* … */]);
engine.render([stage, scenePass]);
await engine.device.queue.onSubmittedWorkDone();               // keep the tensor alive until read…
output.dispose();                                              // …then release it
```

- Adopt in that direction (the runtime owns, NullGraph adopts): the runtime requests the features
  and limits its kernels need, and NullGraph's baseline needs no optional feature. ONNX Runtime
  1.29 allows no other: given a device the app made, its runs fail.
- **ONNX Runtime destroys its device with its last session.** Keep a session alive while the
  engine renders on that device, or use `OrtRuntime` from `null-graph/inference`, which keeps one
  for its whole life and runs models over the engine's buffers
  ([inference.md](./inference.md#onnx-runtime)).
- Nothing is negotiated on an adopted device. `engine.capabilities` reports what it already has
  (subgroup sizes from `device.adapterInfo` where the browser exposes it); `powerPreference` and
  `autoNegotiate` are refused with a named error, and a missing `desiredFeatures` entry warns.
- `engine.ctx.ownsDevice` is `false`, and NullGraph never destroys a device it adopted.
- **`engine.destroy()` releases what the engine created, and only that.** That covers:
  - its batches' own buffers — never a `sharedSourceBuffer`, geometry, or a `cameraBuffer` you passed;
  - the texture manager's textures;
  - the screen and depth targets and the camera uniform;
  - the canvas's configuration;
  - the device, only if the engine requested it.

  `render()` then does nothing. Destroy extras first (`PostChain`, `LightSystem`, …): they own
  their resources. Idempotent, and safe after a failed `init`; every release is attempted and
  failures are thrown together. Destroying an engine's own device rejects reads still pending on
  it, so await `device.queue.onSubmittedWorkDone()` first if something is reading back.
- Pipelines and shader modules carry labels — a batch's `label` (default `"<pass> #<index>"`) and a
  compute stage's `name` — so a WebGPU validation error names what caused it.

Executable versions of both: `test/core-gpu` (C1–C6) and `test/onnx-gpu` (O1–O3), run by
`npm run test:gpu`.

## Feature Negotiation & Capabilities

To stay in sync with WebGPU's progression, `init()` **opportunistically enables** a curated set of
forward-looking features whenever the adapter supports them — currently `subgroups`, `shader-f16`,
`bgra8unorm-storage`, `dual-source-blending` and (1.3.1) `timestamp-query` (`PROGRESSION_FEATURES`). This is purely additive:
every candidate is checked against the adapter's support list first, so it can only ever *enable* an
optional capability, never fail init. Set `autoNegotiate: false` to request only your explicit
`desiredFeatures`.

It also raises four **limits** to the adapter's own values (`PROGRESSION_LIMITS`):
`maxStorageBuffersPerShaderStage`, `maxStorageBufferBindingSize`, `maxBufferSize` and (1.3.3)
`maxTextureArrayLayers`. Without that, a device gets WebGPU's defaults whatever the GPU offers: 8
storage buffers per stage, 128 MB bindings and 256 texture array layers, where current desktop
GPUs report 16, about 2 GB and 2,048. The last is for the terrain's atlas past 256 tiles
([terrain.md](./terrain.md)). The list is curated, not
"every limit", because the spec warns that better limits can cost performance on some
implementations. Read the result on `engine.device.limits`. Modules size against those limits and
refuse above them with a named error, so code that needs more than the defaults fails loudly on a
baseline device. `autoNegotiate: false` gives a device with the defaults, which is how to check
that an app runs on the baseline. An adopted device keeps the limits its owner chose.

The negotiated result is exposed as `engine.capabilities` — a structured, queryable snapshot the
engine uses internally (e.g. the clustered `LightSystem` switches to a subgroup-accelerated binning
kernel when `capabilities.subgroups` is set) and that you can read for your own code paths:

```ts
const caps = engine.capabilities; // GPUCapabilities

caps.subgroups;           // boolean — subgroup ops (enable subgroups;) available
caps.shaderF16;           // boolean — 16-bit floats (enable f16;) available
caps.bgra8unormStorage;   // boolean — bgra8unorm usable as a storage texture
caps.dualSourceBlending;  // boolean — @blend_src(0/1) available
caps.timestampQuery;      // boolean — (1.3.1) GPUProfiler and a node's timestampWrites work
caps.subgroupMinSize;     // number  — hardware subgroup size range (0 if unsupported)
caps.subgroupMaxSize;     // number
caps.has('timestamp-query'); // membership test against the enabled feature set
caps.features;            // ReadonlySet<GPUFeatureName> — everything the device granted
```

> The `shaderF16`, `bgra8unormStorage`, and `dualSourceBlending` flags are detected as **groundwork**
> — they are surfaced now so those features can be adopted later without re-plumbing negotiation.

## Render Passes
NullGraph isolates rendering logic into distinct passes. You can render pristine 3D scenes offscreen and pipe them into post-processing passes.

```ts
// 1. Create an offscreen pass
const scenePass = engine.createPass({
    name: 'Offscreen Pass',
    isMainScreenPass: false,
    colorAttachments: [{
        view: offscreenTexture.createView(),
        clearValue: { r: 0.0, g: 0.01, b: 0.03, a: 1.0 },
        loadOp: 'clear', storeOp: 'store'
    }],
    // ... depth attachments
});

// 2. Create the final Post-Processing pass
const hudPass = engine.createPass({
    name: 'HUD Post Process',
    isMainScreenPass: true
});

// 3. Bind the offscreen texture to your post-process batch
const hudBatch = engine.createBatch(hudPass, { /* shader args */ });
engine.createTextureBindGroup(hudBatch, offscreenTexture.createView(), sampler);
```

**A main-screen pass clears to its own `clearValue` and `depthClearValue`** (1.3.1; before, always to
`(0.05, 0.05, 0.05, 1)` and 1). The defaults are those, and both are public and mutable on the pass: the next frame
clears to the new value. The engine replaces a main-screen pass's attachments with the screen's, so any
`colorAttachments` it was given are ignored, and on any other pass the two options are refused by name: that pass
clears through its own attachments.

```ts
const screen = engine.createPass({ name: 'world', isMainScreenPass: true, clearValue: { r: 0.4, g: 0.6, b: 0.9, a: 1 } });
const reversed = engine.createPass({ name: 'reverse-Z', isMainScreenPass: true, depthClearValue: 0 });   // batches use depthCompare: 'greater'
```

**Nodes are told apart by a tag** (1.3.1): `RenderPassNode.kind` is `'render'`, `ComputeStageNode.kind` is
`'compute'`, and `render()` dispatches on it, where it used `instanceof`. A node made by another bundled copy of
null-graph (1.3.1 or later) therefore runs. An entry that is not an object (`null`, `undefined`, the `false` of
`cond && pass`) is skipped, as before; an object of neither kind is skipped with one warning per object, naming its
index: a node of a copy older than 1.3.1 has no tag.

## A reversed depth (1.3.6)

**Far from the origin, a standard depth loses the order of near surfaces.** With the near plane at 0.1 m and the eye
3 km from the origin, a layer 1 mm over a surface 12 m away loses up to 69 % of its pixels to it, on both GPUs measured:
the projection's depth row cancels in f32. A reversed depth stores 1 at the near plane and 0 at the far, in
`depth32float`, whose precision follows the distance. There the same layer loses none, and a 0.5 mm one holds to 30 m
([the design](../reversed-depth-design.md), RZ0 and RZ1).

Turn it on at init, and make the camera with it:

```ts
await engine.init(canvas, { reversedDepth: true });
const camera = new Camera(60, aspect, 0.1, 20000, { reversedDepth: true });   // its far plane must be finite
engine.updateCamera(camera);
```

- **The engine:** its depth texture is `depth32float` (`engine.depthFormat`), and `engine.reversedDepth` is true. A
  main-screen pass clears its depth to 0, the far plane; any other value is refused, at `createPass` and again when it
  is drawn.
- **Batches:** with no `depthCompare`, a batch takes `'greater'` in a reversed pass (`'less'` in a standard one) and
  the pass's depth format. A compare you give is WebGPU's, literally: on a reversed pass write `'greater'` where you
  meant `'less'`.
- **A pass of your own** says what its depth holds:
  ```ts
  const scene = engine.createPass({
      name: 'scene', isMainScreenPass: false,
      colorAttachments: [{ view: color.createView(), loadOp: 'clear', storeOp: 'store' }],
      depthStencilAttachment: { view: depth.createView(), depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'store' },
      reversedDepth: true, depthFormat: 'depth32float',
  });
  ```
  A post chain's `sceneAttachments()` carries both ([post](./post.md#scene-attachments)). A light's pass (a shadow
  cascade, a probe) stays standard: it projects with its own camera.
- **Refused, each naming the fix:**
  - a standard camera on a reversed engine (`updateCamera`, `Picker.pick`);
  - a reversed pass that clears to anything but 0;
  - a batch drawn through the engine's camera into a depth pass of the other convention, the commonest mistake (a scene
    pass of your own left standard);
  - a pipeline of another depth format than its pass declared.
- **Every stock module follows its pass:** text, the sky and the stars, the debug drawings, visibility's draws, the
  terrain, picking, the post chain and its depth readers (SSAO, Outline, Bokeh), and the aerial perspective. Hi-Z
  occlusion is refused on a reversed engine for now, as it reads a standard depth.
- **In a module of your own,** `isReversedDepth(pass, engine)` gives a pass's convention, and
  `nearerCompare(reversed, orEqual?)` the compare that keeps the nearer fragment. A post effect that reads depth uses
  the composer's `NG_DEPTH_FAR` and `ngViewDistance(d)` ([post](./post.md#custom-effects)). Code that writes
  `ctx.cameraUniformBuffer` itself is not checked.
- **A standard engine is unchanged:** every pipeline, pass and clear is 1.3.5's, key for key. The reverse-Z by hand
  above, a reversed camera on a standard engine, still works.

## Indirect Drawing (GPU Compute Culling)
Stop relying on the CPU to figure out what to render. A **compute stage** evaluates thousands of
instances, writes an `IndirectDrawArgs` buffer, and commands the vertex shader without the CPU ever
knowing what happened.

> **Changed:** compute is no longer embedded in a batch via `computeShaderCode`. Create a standalone
> `ComputeStageNode` with `engine.createComputeStage(...)` and sequence it explicitly in `render()`.
> See [Deprecated API §2](../deprecated-api.md) for the migration.

```ts
// 1. An indirect batch allocates its indirect + source buffers (no pipeline)
const batch = engine.createBatch(scenePass, {
    isIndirect: true,
    shaderCode: renderShaderCode,
    strideFloats: 14,
    maxInstances: 5000,
    vertexLayouts: geometry.layout.getWebGPUDescriptor(),
});

// 2. A separate compute stage does the culling and writes drawArgs
const cull = engine.createComputeStage({
    name: 'Frustum Cull',
    shaderCode: cullWGSL, // atomicAdd(&drawArgs.instanceCount, 1u); ... cull & pack
    dispatchCount: [Math.ceil(5000 / 64), 1, 1],
    preClearBuffers: [
        { buffer: batch.indirectBuffer!, offset: 4, data: new Uint32Array([0]) },
    ],
});

engine.setComputePassBindGroup(cull, [
    { binding: 0, resource: { buffer: engine.ctx.cameraUniformBuffer } },
    { binding: 1, resource: { buffer: batch.sourceStorageBuffer! } },
    { binding: 2, resource: { buffer: batch.storageBuffer } },
    { binding: 3, resource: { buffer: batch.indirectBuffer! } },
], 0);

// 3. Execute compute first, then the draw pass
engine.render([cull, scenePass]);
```

## Advanced Alpha Blending
Whether you need standard transparency or intense additive glowing effects, NullGraph exposes WebGPU's blend states directly at the batch level.

```ts
// Example: Additive Blending for a particle system (Quantum Nebula)
const physicsBatch = engine.createBatch(scenePass, {
    // ... shaders and layout configs
    
    // ADDITIVE BLENDING: Colors sum together, creating intense glowing cores
    blend: {
        color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
        alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' }
    },
    depthWriteEnabled: false,
    depthCompare: 'less'
});
```

## Pipelines compiled once (1.3.1)

`createBatch` and `createComputeStage` compile a shader module and a pipeline on every call. An app that draws one
shader in many batches (a batch per streamed cell, say) can compile it once instead, while frames go on, and give
the pipeline to each batch, which then compiles nothing:

```ts
import type { ComputeStageNode, NullGraph, RenderBatch, RenderPassNode } from 'null-graph';

/** One shader for every cell's batch, and one cull kernel for every cell's stage, each compiled once. */
export async function cellDraws(engine: NullGraph, scene: RenderPassNode, drawWGSL: string, cullWGSL: string, cells: number) {
    const draw = await engine.compileRenderPipelineAsync(scene, { label: 'cell draw', shaderCode: drawWGSL, cullMode: 'back' });
    const cull = await engine.compileComputePipelineAsync({ name: 'cell cull', shaderCode: cullWGSL });
    const batches: RenderBatch[] = [];
    const stages: ComputeStageNode[] = [];
    for (let i = 0; i < cells; i++) {
        batches.push(engine.createBatch(scene, { pipeline: draw, label: `cell ${i}`, strideFloats: 16, maxInstances: 1024 }));
        stages.push(engine.createComputeStage({ name: `cell ${i} cull`, pipeline: cull, dispatchCount: [16, 1, 1] }));
    }
    return { draw, cull, batches, stages };
}
```

- **`compileRenderPipelineAsync(target, options)`** compiles what `createBatch` would for the same options, with
  `createRenderPipelineAsync`. `target` is the pass its batches will draw in, or `{ depth: boolean }` before that
  pass exists: the pass decides only whether the pipeline has depth state (a main-screen pass, or one with a depth
  attachment, has). `options` is a `RenderPipelineOptions`: `shaderCode`, `label`, and every field that shapes a
  pipeline, checked as `createBatch` checks them.
- **`compileComputePipelineAsync({ name, shaderCode })`** does the same for a compute stage (`cs_main`).
- **A batch or a stage takes exactly one of `shaderCode` and `pipeline`.** `createBatchAsync` and
  `createComputeStageAsync` take a pipeline too, and then compile nothing.
- **Given a pipeline, a field that would shape one is refused by name**, since it could only be ignored:
  `vertexLayouts`, `topology`, `cullMode`, `frontFace`, `targetFormat(s)`, `blend`, `targetBlends`, the depth fields,
  `depthOnly`, `multisample`. The batch's own fields (`label`, `strideFloats`, `maxInstances`, `isIndirect`,
  `viewport`, `cameraBuffer`, `storage`, `vertexCount`, and in 1.3.6 `group0`, `indirectBuffer`, `indirectOffset`,
  `firstInstance`, `firstVertex`) stay. Its buffers and group 0 come from the pipeline's
  layout, as they always have.
- **A pipeline must suit the pass it draws in** (color formats, depth, sample count). The engine cannot read a
  compiled pipeline's state, so a mismatch is WebGPU's own validation error at the first draw.
- **The pipeline stays yours.** `clearBatch` frees a batch's buffers, never its pipeline, which other batches may
  share.
- **A shader that does not compile rejects with a `NullGraphCompileError`**: `kind` (`'render pipeline'`,
  `'compute pipeline'`, or for the asynchronous creates `'batch'` and `'compute stage'`), `label`, and
  `deviceMessage`, what the device said about the WGSL. Its message is as before 1.3.1, `NullGraph: <kind> "<label>"
  did not compile: <deviceMessage>`, and nothing is raised uncaptured. Recognise it by `name` across bundled copies.

## Pipeline state (1.3.1)

`RenderPipelineOptions`, and so a batch's `PipelineConfig`, sets more than `topology` and one blend:

| Field | Sets | Refused when |
|---|---|---|
| `cullMode`, `frontFace` | the primitive state: `'none'` and `'ccw'` unless given | — |
| `depthBias`, `depthBiasSlopeScale`, `depthBiasClamp` | the depth bias: a constant in the depth format's units, a slope factor, a clamp. Against acne in a shadow caster's depth-only pipeline | the target has no depth, where it would be ignored |
| `depthFormat` | the depth format, `'depth24plus'` unless given | the target has no depth; on a main-screen pass, anything but `'depth24plus'`, the format of the engine's depth texture |
| `targetBlends` | a blend per color target, in `targetFormats` order, `undefined` for none | given with `blend`; a length other than the number of targets |
| `multisample` | the multisample state, for a pass whose attachments share its sample count (and a `resolveTarget`) | a count above 1 on a main-screen pass: its screen and depth textures are single-sampled |

A config that sets none of these builds the descriptor 1.3.0 built, key for key. A scene pass whose depth is
`depth32float` (a post chain's `gbuffer.depth`, a reverse-Z depth) needs `depthFormat: 'depth32float'` on every
batch drawn into it.

## Batches without instances, and a vertex count (1.3.1)

- **`storage: false`** binds the camera alone at group 0, for a shader that reads no instances: a sky, a fullscreen
  pass. Under `layout: 'auto'` such a shader's group 0 has no binding 1, and binding the batch's storage there was a
  validation error, so shaders had to read a dummy word of it. The storage buffer is still allocated, so
  `updateBatchData` still sets the instance count. The shader must still use the camera, or `'auto'` drops binding
  0 as well.
- **`vertexCount`** (default 3) is how many vertices each instance of a batch without index and vertex buffers
  draws: `draw(vertexCount, instances)`. `RenderBatch.vertexCount` is mutable.

## Streaming Instance Data (Zero-Copy)
Batches are backed by a pre-allocated storage buffer. Blast a flat `Float32Array` — computed on the
main thread or in a Web Worker — straight into it. The default instance stride is 14 floats
(index/pad, position xyz, rotation quat xyzw, scale xyz, color rgb).

```ts
engine.setBatchGeometry(batch, geom.vertexBuffer!, geom.indexBuffer!, geom.indices.length);

const data = new Float32Array(instanceCount * 14);
// ... fill per-instance transforms ...
engine.updateBatchData(batch, data, instanceCount);
```

## Custom Bind Groups
Attach arbitrary resources to a batch's render pipeline (materials, skeletons, light buffers). For
compute stages, use the compute variant.

```ts
// Render pipeline (default group index 1)
engine.setRenderPassBindGroup(batch, [
    { binding: 0, resource: { buffer: skeletonManager.boneBuffer } },
], 2);

// Compute stage (default group index 0)
engine.setComputePassBindGroup(computeStage, entries, 0);
```

## The draw loop: ranges, offsets, a group 0 of your own, and bundles (1.3.6)

A pass draws its batches in order, and its encoder keeps its pipeline, groups and buffers from one draw to the next.
So `render()` makes a call only when it changes something. Batches that share a pipeline set it once, a group or buffer
shared by consecutive batches is set once, and nothing is allocated for a batch. Each draw sees what it saw before
1.3.6, when every batch set everything ([draw-loop-design.md](../draw-loop-design.md) §5).

- A batch's custom groups are walked by index, from 0 to the device's `maxBindGroups` − 1 (4 unless your device has
  more). `setRenderPassBindGroup`, `createTextureBindGroup`, `attachMaterial` and `setComputePassBindGroup` refuse a
  group past that, naming the batch or stage; one written into `customBindGroups` by hand is never set.
- A custom group 0 still replaces the batch's own. The own one is no longer set first.

### Many meshes in one buffer

`setBatchGeometry`'s sixth argument is where a batch's mesh starts in buffers it shares with others:

```ts
engine.setBatchGeometry(batch, vertices, indices, mesh.indexCount, 'uint32', {
    firstIndex: mesh.firstIndex,   // the first index the draw reads
    baseVertex: mesh.baseVertex,   // added to each index before the vertex is fetched; negative allowed
});
```

The range must fit the index buffer, or the call is refused, naming the batch. An indirect batch refuses a range: its
arguments carry their own. A call without a range sets both to 0. `batch.firstIndex` and `batch.baseVertex` are
mutable, as `indexCount` is.

Two config options go with it, both mutable fields after: `firstInstance`, from which `@builtin(instance_index)` counts,
and `firstVertex`, where a batch without buffers starts its `vertexCount` vertices. Both are non-negative integers, and
an indirect batch refuses both.

### Many batches' arguments in one buffer

```ts
const args = engine.device.createBuffer({
    size: 20 * lists, usage: GPUBufferUsage.INDIRECT | GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
});
const batch = engine.createBatch(scene, {
    pipeline, isIndirect: true, strideFloats: 16, maxInstances: 1024,
    indirectBuffer: args, indirectOffset: 20 * list,   // five u32 at the offset
});
```

The offset must be a multiple of 4, the buffer needs `INDIRECT` usage and 20 bytes past the offset; `createBatch`
refuses each. The batch makes no arguments buffer of its own, and `clearBatch` never frees yours. One write clears
every list's count, so the culls that fill them need no `preClearBuffers` of their own and can run in one compute pass.
`batch.indirectOffset` is mutable. A record's own `firstInstance` must be 0 unless the device has
`indirect-first-instance`.

### A group 0 of your own

`group0` replaces the group the engine makes from the camera and the batch's instance storage. Give it entries, made
into a group from the pipeline's layout 0:

```ts
const skinned = engine.createBatch(scene, {
    pipeline: skinnedPipeline, isIndirect: true,
    group0: [
        { binding: 0, resource: { buffer: engine.ctx.cameraUniformBuffer } },
        { binding: 1, resource: { buffer: instances, offset: 256 * region, size: 256 } },
        { binding: 2, resource: { buffer: bones } },
    ],
});
```

Or give it a group, taken as it is, so every batch of a pipeline can share one. It must come from that pipeline's
layout 0: a group from an `'auto'` layout serves its own pipeline alone, and another is WebGPU's error at the first draw.

- **The instances are yours.** The engine makes no instance storage for such a batch: `storageBuffer` is undefined (its
  type stays `GPUBuffer` in 1.3.x), an indirect batch gets no source buffer, and `updateBatchData` refuses the batch.
  Write your records yourself and set `batch.currentInstanceCount`. Until you do, a direct batch draws nothing.
- **Refused with it:** `strideFloats` and `maxInstances`, which size the storage the engine makes (without `group0`
  they are still required), and `cameraBuffer` and `storage`, which describe the group it makes.
- **On a reversed engine:** a batch whose entries bind the engine's camera buffer is checked against its pass as any
  other batch. A group, or entries binding another camera, are yours to match.
- **A caster that draws another batch's instances** is made from that batch's buffers, allocating nothing and freeing
  nothing of the other's: `group0: [cascade camera, main.storageBuffer]`, `indirectBuffer: main.indirectBuffer` and
  `indirectOffset: main.indirectOffset`.

### Every object of a pipeline from one buffer of each kind

One group 0 over every object's records, shared by every batch of the pipeline, and each batch's `firstInstance` its
first record: `instance_index` counts from it, so a shader's `instances[instance_index]` reads the batch's own records
unchanged. One write updates every object's records, and the pass sets group 0 once for the pipeline. Binding each
batch a range of the buffer instead would align every range to 256 bytes and set a group for every batch.

```ts
import type { NullGraph, RenderPassNode, RenderBatch } from 'null-graph';

/** One object of a shared buffer: its index range, its vertices' start, and its records. */
export interface Placed { name: string; firstIndex: number; indexCount: number; baseVertex: number; firstRecord: number; records: number }

/** Every object of one pipeline drawn from one vertex buffer, one index buffer and one record buffer (1.3.6). */
export function drawFromOneBuffer(
    engine: NullGraph, scene: RenderPassNode, pipeline: GPURenderPipeline,
    vertices: GPUBuffer, indices: GPUBuffer, records: GPUBuffer, objects: Placed[],
): RenderBatch[] {
    const group0 = engine.device.createBindGroup({
        label: 'records',
        layout: pipeline.getBindGroupLayout(0),
        entries: [
            { binding: 0, resource: { buffer: engine.ctx.cameraUniformBuffer } },
            { binding: 1, resource: { buffer: records } },
        ],
    });
    return objects.map((o) => {
        const batch = engine.createBatch(scene, { pipeline, group0, firstInstance: o.firstRecord, label: o.name });
        engine.setBatchGeometry(batch, vertices, indices, o.indexCount, 'uint32', { firstIndex: o.firstIndex, baseVertex: o.baseVertex });
        batch.currentInstanceCount = o.records;   // the engine writes no records for a batch whose group 0 is yours
        return batch;
    });
}
```

### A pass drawn from a bundle

`bundle` on a pass records its draws once into a render bundle and replays it each frame. A frame then costs a
comparison of what the draws read, not a call for each. Each frame the engine compares every field its loop reads of
each batch, the pass's list of batches and its targets with the last recording's, and records again when any
differs. Whatever writes the batches need not say: `updateBatchData`, a field written by hand, a batch added or
removed are all seen ([draw-loop-design.md](../draw-loop-design.md) §6).

```ts
// The main screen: its targets are the engine's.
const world = engine.createPass({ name: 'world', isMainScreenPass: true, bundle: true });

// A pass of your own gives its targets: a view does not say its format.
const gbuffer = engine.createPass({
    name: 'gbuffer', isMainScreenPass: false,
    colorAttachments: [{ view: albedo.createView(), loadOp: 'clear', storeOp: 'store' }],
    depthStencilAttachment: { view: depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    bundle: { colorFormats: ['rgba8unorm'], depthStencilFormat: 'depth24plus' },
});

world.bundleRecords;        // how many times it was recorded: one more every frame means the bundle buys nothing here
world.bundle = undefined;   // drawn directly from the next frame
```

- It compares fields, not what buffers hold. Instance data, a buffer you write and the arguments a cull writes are
  read when the bundle replays, so they change without a recording: a pass whose draws are all indirect records once.
- A pass whose batches change every frame gains nothing. `bundleRecords` shows it.
- A bundle cannot set a viewport. `createBatch` refuses a batch with one in a bundled pass, and a viewport set by hand
  is refused at the next frame, naming the batch.
- The targets are checked against the pass, when it is made and at each frame: a format for each color attachment;
  `depthStencilFormat` when it has a depth attachment, and the pass's `depthFormat` if it gave one. The depth's
  read-only flags come from the attachment. A format the views do not have is WebGPU's error at the first frame,
  naming the pass.

## Execution
`render()` accepts an explicit, ordered sequence of compute stages and render passes — the modern,
Data-Oriented path. Called with no arguments it replays every tracked pass in creation order.

```ts
engine.updateCamera(camera);            // upload camera uniforms (432-byte block)
engine.render([cullStage, scenePass, postPass]); // explicit order
// engine.render();                     // legacy: replays all createPass() nodes
```

Consecutive compute stages share one compute pass until a buffer clear or a render pass ends it. A node with
`timestampWrites` (1.3.1, set by `GPUProfiler.track`) gets them on the pass that runs it, and a timed compute stage
runs in a compute pass of its own, so its time is its alone ([profiler.md](./profiler.md)).

## Camera & resource managers

A core `Camera` produces the view/projection matrices the engine uploads; `engine.bufferManager` and
`engine.textureManager` create geometry buffers and load/generate textures.

```ts
import { Camera } from 'null-graph';

const camera = new Camera(75, canvas.width / canvas.height, 0.1, 1000);
camera.updateView([0, 3, 8], [0, 0, 0]); // eye, target
engine.updateCamera(camera);

// Geometry buffers from raw typed arrays
const vbo = engine.bufferManager.createVertexBuffer(vertices);
const ibo = engine.bufferManager.createIndexBuffer(indices);

// Textures (sRGB TRUE for albedo/color, FALSE for normal/data maps)
const albedo = await engine.textureManager.load('/albedo.png', { sRGB: true });
```

Full signatures — the `Camera` methods, the WGSL camera struct, and every `BufferManager` /
`TextureManager` member — are in the [Core Reference](./core-reference.md).

## Cheat sheet

| Method | Purpose |
|---|---|
| `init(canvas, options)` | Boot WebGPU; returns `{ success, enabledFeatures, error?, code? }` (1.3.1: `code` on every failure). With `throwOnFailure: true` (1.3.1) a failure rejects with a `NullGraphInitError` instead. |
| `init(null, { width, height })` | Boot headless — the main pass renders into `engine.screenTexture`. |
| `init(canvas, { reversedDepth: true })` | (1.3.6) A reversed depth in `depth32float`: precision far from the origin. Make the camera with `{ reversedDepth: true }` too. |
| `init(canvas \| null, { device })` | Adopt an existing device (e.g. ONNX Runtime's) instead of requesting one. |
| `resize(w, h)` | Reallocate the depth texture (and the headless screen texture) for a new size. |
| `createPass(config)` | Create a render pass (screen or offscreen). With `bundle` (1.3.6), drawn from a render bundle, recorded again only when what its draws read has changed; `pass.bundleRecords` counts the recordings. |
| `removePass(pass)` | (1.2.1) Forget a pass: `render()` without a sequence stops drawing it. Its batches stay: `clearBatch` them first. True when the engine held it. |
| `compileRenderPipelineAsync(target, options)` | (1.3.1) Compile a render pipeline once, for any number of batches; rejects with a `NullGraphCompileError`. |
| `compileComputePipelineAsync({ name, shaderCode })` | (1.3.1) The same for compute stages. |
| `createBatch(pass, config)` | Create a render batch (pipeline + storage buffer). Given `pipeline` (1.3.1), it compiles nothing. Given `group0` (1.3.6), its group 0 is yours and it makes no storage; given `indirectBuffer` and `indirectOffset`, it draws its arguments from your buffer. |
| `createBatchAsync(pass, config)` | (1.2.1) The same batch, its pipeline from `createRenderPipelineAsync`: frames go on while it compiles, so a world rebuilds without freezing the one on screen. Nothing is allocated and the pass is untouched until the pipeline exists. A shader that does not compile rejects, naming the batch, with the device's message about the WGSL; so does an engine destroyed during the compile. |
| `clearBatch(pass, batch)` | Remove a batch from its pass and free the buffers the engine allocated for it (never a caller's shared buffer). |
| `createComputeStage(config)` | Create a standalone GPU compute stage. |
| `createComputeStageAsync(config)` | The same stage, its pipeline from `createComputePipelineAsync`: the compile does not hold the caller. A shader that does not compile rejects, naming the stage, with the device's message about the WGSL. |
| `removeComputeStage(stage)` | (1.2.1) Forget a stage. The engine holds every stage it makes until `destroy()`; a world that replaces its stages removes the old ones so their pipelines can be collected. A sequence that still lists the stage still runs it. True when the engine held it. |
| `setBatchGeometry(batch, vb, ib, count, format?, range?)` | Bind vertex/index buffers to a batch. `range` (1.3.6): `{ firstIndex, baseVertex }`, where its mesh starts in buffers shared with others; checked against the index buffer. |
| `updateBatchData(batch, data, count)` | Stream instance data into a batch (Zero-Copy). Refused for a batch whose `group0` was given (1.3.6): its records are yours. |
| `createTextureBindGroup(batch, views, sampler, extra?, group?)` | Build/cache a texture bind group. |
| `setRenderPassBindGroup(batch, entries, group?)` | Bind custom resources to a batch. |
| `setComputePassBindGroup(stage, entries, group?)` | Bind custom resources to a compute stage. |
| `updateCamera(camera)` | Upload the camera uniform block. On a reversed engine (1.3.6) it refuses a standard camera. |
| `render(sequence?)` | Execute the pipeline. |
| `destroy()` | Release what the engine created (batch buffers it allocated, textures, targets, camera uniform, canvas configuration; its device only if it requested it). `render()` does nothing afterwards. |

**Engine properties:** `device`, `ctx` (readonly `WebGPUContext`), `capabilities` (readonly
`GPUCapabilities`), `bufferManager`, `textureManager`, `width`, `height`, `isDestroyed`,
`screenTexture` (headless only), `canvas` (`null` when headless), `reversedDepth` and `depthFormat` (1.3.6). On `ctx`: `isHeadless`,
`ownsDevice`, `getScreenView()`, and `context` (`undefined` when headless). See the
[Core Reference](./core-reference.md#7-the-shared-context-enginectx).
