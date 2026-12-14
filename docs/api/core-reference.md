# Core Reference

The low-level companion to the [Core API guide](./core.md). It documents the pieces you reach for
when writing custom shaders or wiring resources by hand: the **bind-group conventions** the engine
assumes, the **instance data layout**, the **`Camera`** uniform, **`ComputeStageConfig`** in full,
the two resource managers (`BufferManager`, `TextureManager`) plus the shared context
(`engine.ctx`), and textures made from a canvas, an image or a video frame, with their mip chains
(`SourceTexture`, `MipmapGenerator`).

Read [core.md](./core.md) first for the high-level engine flow.

---

## 1. Bind-group conventions

Every shader NullGraph runs shares the same group layout. If you write custom WGSL, match it — the
engine binds these groups for you and a mismatch throws at bind-group creation.

| Group | Binding | Resource | Bound by |
|---|---|---|---|
| **0** | 0 | `camera` uniform (432-byte block) | `createBatch` (automatic) |
| **0** | 1 | instance **storage buffer** (`array<...>`, `strideFloats` per instance) | `createBatch` (automatic) |
| **1** | 0… | material params + textures/samplers | `createTextureBindGroup` / `setRenderPassBindGroup` / a `Material` |
| **2** | 0… | lights (and cluster grid/indices) | `LightSystem.applyToBatch` |

- **Group 0** is filled automatically for every batch: binding 0 is the global camera uniform,
  binding 1 is the batch's own instance storage buffer (what `updateBatchData` streams into).
  `storage: false` (1.3.1) binds the camera alone, for a shader that reads no instances; `cameraBuffer`
  replaces the camera for one batch (a shadow cascade's, say).
  `group0` (1.3.6) gives group 0 yourself, as entries or a group shared by batches of one pipeline: the engine
  then makes no instance storage, and the records are yours to write ([Core](./core.md#a-group-0-of-your-own)).
- **Group 1** is the conventional "material" slot. The material classes and
  `createTextureBindGroup` default to group index 1.
- **Group 2** is the conventional "lights" slot (`LightSystem.applyToBatch` defaults to it).

Compute stages are independent: `setComputePassBindGroup` defaults to **group 0**, and you declare
whatever bindings your kernel needs.

---

## 2. Instance data layout

Each batch owns one pre-allocated storage buffer of `maxInstances * strideFloats * 4` bytes.
`updateBatchData(batch, data, count)` streams a flat `Float32Array` into it (Zero-Copy), and the
vertex shader indexes it by `@builtin(instance_index)`.

The stock shader builders assume a **14-float stride**:

| Float offset | Field | Notes |
|---|---|---|
| 0 | index / pad | free slot (the builders start reading at 1) |
| 1, 2, 3 | position | world XYZ |
| 4, 5, 6, 7 | rotation | quaternion XYZW |
| 8, 9, 10 | scale | XYZ |
| 11, 12, 13 | color | RGB |

```wgsl
// How the built-in vertex shaders read it:
let base = iIdx * 14u;
let ecsPos   = vec3<f32>(ecs[base + 1u], ecs[base + 2u], ecs[base + 3u]);
let ecsRot   = vec4<f32>(ecs[base + 4u], ecs[base + 5u], ecs[base + 6u], ecs[base + 7u]);
let ecsScale = vec3<f32>(ecs[base + 8u], ecs[base + 9u], ecs[base + 10u]);
```

```ts
// Populate one instance
const data = new Float32Array(14);
data[1] = x; data[2] = y; data[3] = z;   // position
data[7] = 1.0;                            // rotation quat W (identity)
data[8] = data[9] = data[10] = 1.0;       // scale
data[11] = 0.1; data[12] = 0.5; data[13] = 0.9; // color
engine.updateBatchData(batch, data, 1);
```

`strideFloats` is per-batch and fully custom — set it to whatever your own shader reads (post-process
passes use `8`, for example). The 14-float layout is only a convention the material builders adopt.

---

## 3. `Camera`

```ts
import { Camera } from 'null-graph';

const camera = new Camera(
    75,                              // fovDegrees
    canvas.width / canvas.height,    // aspect
    0.1,                             // near
    1000.0,                          // far
);
```

| Method | Description |
|---|---|
| `updateView(eye, target, up?)` | Recompute view + inverse-view and the combined matrices. `up` defaults to `[0,1,0]`. |
| `updateProjection(aspect)` | Recompute projection + inverse-projection (call on resize / aspect change). |
| `updateTime(simTime)` | Write a time value into the uniform's padding slot (float 99) — drives GPU animation (e.g. `EmissiveMaterial` pulse). |

Public fields include `fovDegrees`, `near`, `far`, the matrices, and `bufferData` (108 floats /
432 bytes — the contiguous block `engine.updateCamera` uploads).

### The Camera uniform (WGSL)

Custom shaders declare this struct at `@group(0) @binding(0)`. It matches `Camera.bufferData`
byte-for-byte:

```wgsl
struct Camera {
    viewProj:    mat4x4f,  // 0
    view:        mat4x4f,  // 16
    proj:        mat4x4f,  // 32
    invViewProj: mat4x4f,  // 48
    invView:     mat4x4f,  // 64
    invProj:     mat4x4f,  // 80
    eye:         vec3f,    // 96  (eye position)
    time:        f32,      // 99  (updateTime writes here)
    near:        f32,      // 100
    far:         f32,      // 101
    fovRads:     f32,      // 102
    aspect:      f32,      // 103
    _padEnd:     vec4f,    // 104–107 (reserved)
};
@group(0) @binding(0) var<uniform> camera: Camera;
```

**The struct and its offsets are exported** (1.3.1) as the one description `Camera` and post's shader composer
use, so a shader or a worker need not copy them:

```ts
import { CAMERA_WGSL, CAMERA_LAYOUT } from 'null-graph';

const shader = `${CAMERA_WGSL}
@group(0) @binding(0) var<uniform> camera: Camera;
…`;
const eye = camera.bufferData.subarray(CAMERA_LAYOUT.eye, CAMERA_LAYOUT.eye + 3);   // floats 96–98
```

`CAMERA_LAYOUT` holds each field's float offset (`viewProj` 0, `view` 16, `proj` 32, `invViewProj` 48, `invView` 64,
`invProj` 80, `eye` 96, `time` 99, `near` 100, `far` 101, `fovRads` 102, `aspect` 103) and `floats: 108`.

> The inverse matrices exist for World-space reconstruction (SSR, decals, SSAO), billboarding, and
> clustered light culling. See [Deprecated API §3](../deprecated-api.md) for the migration note if you
> maintained a shader against the old 20-float camera.

### Frame usage

```ts
function frame() {
    const t = performance.now() * 0.001;
    camera.updateTime(t);
    camera.updateView([Math.sin(t) * 8, 3, Math.cos(t) * 8], [0, 0, 0]);
    engine.updateCamera(camera);   // uploads the 432-byte block
    engine.render([scenePass]);
    requestAnimationFrame(frame);
}

// On canvas resize:
engine.resize(w, h);
camera.updateProjection(w / h);
```

---

## 4. `ComputeStageConfig`

`engine.createComputeStage(config)` builds a standalone `ComputeStageNode`. The kernel's entry point
must be `cs_main`.

```ts
const stage = engine.createComputeStage({
    name: 'My Compute',
    shaderCode: myWGSL,                 // must define @compute fn cs_main(...)
    dispatchCount: [64, 1, 1],          // static, OR a function (see below)
    workgroupSize: [64, 1, 1],          // deprecated, ignored: the WGSL's @workgroup_size decides
    preClearBuffers: [
        { buffer: counterBuffer, offset: 0, data: new Uint32Array([0]) },
    ],
});
```

| Field | Type | Notes |
|---|---|---|
| `name` | `string` | Debug label. |
| `shaderCode` | `string` | WGSL; entry point `cs_main`. Exactly one of `shaderCode` and `pipeline` (1.3.1: before, it was required). |
| `pipeline` | `GPUComputePipeline` | (1.3.1) A pipeline compiled once, by `engine.compileComputePipelineAsync` or elsewhere: the stage compiles nothing. It stays the caller's. |
| `dispatchCount` | `[x,y,z]` **or** `() => [x,y,z]` | Workgroup counts. A function is re-evaluated each frame — use it for size-dependent dispatch (e.g. tied to canvas resolution). |
| `workgroupSize` | `[x,y,z]` | **Deprecated.** Accepted, and read by nothing in 1.2.1: the `@workgroup_size(...)` in the WGSL alone sets the size. Size `dispatchCount` from that. Retained for compatibility throughout 1.x; removal planned for 2.0, not before. |
| `preClearBuffers` | `BufferClearConfig[]` | Buffer resets run **immediately before** the dispatch, every frame. |

`BufferClearConfig` = `{ buffer: GPUBuffer, offset: number, data: Uint32Array | Float32Array }`.

The node, `ComputeStageNode`, carries `kind: 'compute'` (1.3.1, what `render()` dispatches on), `enabled` (a
disabled stage costs nothing in the frame) and `timestampWrites` (1.3.1): timestamps for this stage alone, which
then runs in a compute pass of its own. `GPUProfiler.track` sets them ([profiler.md](./profiler.md)).

The dynamic-dispatch form is why culling stages can react to a resize without recompiling:

```ts
dispatchCount: () => [Math.ceil(engine.width / 8), Math.ceil(engine.height / 8), 1],
```

Bind resources with `engine.setComputePassBindGroup(stage, entries, groupIndex = 0)`, then include
the stage in the `render(...)` sequence **before** whatever consumes its output. See
[Indirect Drawing](./core.md#indirect-drawing-gpu-compute-culling) and the
[Lights compute reference](./lights-shader-reference.md#4-rolling-your-own-compute-stage-over-the-light-buffers).

---

## 5. `BufferManager` (`engine.bufferManager`)

Thin helpers that create GPU buffers from typed arrays, mapped at creation (no staging copy).

```ts
const vbo = engine.bufferManager.createVertexBuffer(float32Vertices); // VERTEX | COPY_DST
const ibo = engine.bufferManager.createIndexBuffer(uint16OrUint32Indices); // INDEX | COPY_DST
engine.setBatchGeometry(batch, vbo, ibo, indices.length, 'uint16');
```

| Method | Returns | Notes |
|---|---|---|
| `createVertexBuffer(data: Float32Array)` | `GPUBuffer` | Vertex usage; sized to `data.byteLength`. |
| `createIndexBuffer(data: Uint16Array \| Uint32Array)` | `GPUBuffer` | Index usage; size rounded up to 4-byte alignment. Pass the matching `'uint16'`/`'uint32'` format to `setBatchGeometry`. |

(The [`Geometry`](./geometry.md) class wraps these behind `upload(engine)` — use the manager
directly when you have raw arrays, e.g. from `GeometryBuilder.build()` or a GLB parser.)

---

## 6. `TextureManager` (`engine.textureManager`)

Loads, decodes, caches, and generates textures, and hands out samplers. Cached by URL + color space,
so loading the same texture twice is free.

```ts
// Albedo/color maps: sRGB TRUE (GPU linearizes on sample).
const albedo = await engine.textureManager.load('/tex/albedo.png', { sRGB: true });
// Normal / ARM / data maps: sRGB FALSE.
const normal = await engine.textureManager.load('/tex/normal.png', { sRGB: false });
```

| Member | Description |
|---|---|
| `load(url, { sRGB?, samplerDescriptor? })` | Fetch → decode → upload → cached `GPUTextureView`. Falls back to a 1×1 white texture on failure. |
| `getSampler(descriptor)` | Cached `GPUSampler` (keyed by stringified descriptor). |
| `getSolidTexture(r, g, b, a?)` | 1×1 solid-color `GPUTextureView` (0–255 per channel), cached. |
| `fallbackWhite` | 1×1 white — default albedo/packed fallback. |
| `fallbackNormal` | 1×1 `(128,128,255)` — flat tangent-space normal. |
| `defaultSampler` | Linear filtering, `repeat` addressing — good default for 3D models. |
| `clearCache()` | Destroy all cached textures and drop samplers (call when tearing down a scene). |

> **`sRGB` matters.** Pass `true` only for color/albedo maps. Passing it for normal/roughness/metallic
> maps corrupts the data by applying gamma to values that aren't colors.

The materials system leans on `fallbackWhite` / `fallbackNormal` whenever a texture option is
omitted — see [Materials](./materials.md#how-materials-work).

`load()` uploads one level and builds no mip chain. For a mipmapped texture from a canvas, a bitmap,
an image or a video frame, see [§8](#8-source-textures-and-mip-chains).

---

## 7. The shared context (`engine.ctx`)

`engine.ctx` is the `WebGPUContext` — a `public readonly` surface for the low-level resources the
engine allocates. Reach for it when a custom compute stage or shader needs a shared buffer.

| Member | Type | Notes |
|---|---|---|
| `ctx.device` | `GPUDevice` | Same object as `engine.device`. |
| `ctx.format` | `GPUTextureFormat` | Swapchain format (may be `*-srgb`). |
| `ctx.cameraUniformBuffer` | `GPUBuffer` | The 432-byte global camera uniform — bind it into compute stages. |
| `ctx.depthTexture` | `GPUTexture` | Engine depth attachment (`depth24plus`, `RENDER_ATTACHMENT` only — not samplable). |
| `ctx.width` / `ctx.height` | `number` | Current drawing-buffer size (also `engine.width` / `engine.height`). |
| `ctx.destroy()` / `ctx.isDestroyed` | method / `boolean` | Releases the targets, the camera uniform and the canvas configuration, and the device only when `ctx.ownsDevice`; `engine.destroy()` calls it. |

> `ctx.depthTexture` is render-attachment only. For a **samplable** scene depth (e.g. SSAO), declare
> `gbuffer.depth` on a [`PostChain`](./post.md), which allocates a separate sampled depth target.

---

## 8. Source textures and mip chains

`SourceTexture` uploads what the browser can draw (a canvas you painted, an `ImageBitmap`, an image, a
video frame) as a sampled texture **with a full mip chain**, and brings it up to date with one call.
`MipmapGenerator` builds the chain of any texture you render into.

Both are exported from `null-graph` and stand alone. The engine imports neither, so an application
that names neither carries none of their code. Whoever makes one releases it: `engine.destroy()` does
not know them.

### `SourceTexture`

```ts
import { SourceTexture } from 'null-graph';

const card = new SourceTexture(engine.device, canvas);    // once: uploads and fills every level

const sampler = engine.textureManager.getSampler({
    magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', maxAnisotropy: 8,
    addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge',
});
const cardBatch = engine.createBatch(scenePass, {
    // ... shaders and layout configs
    blend: {                                              // the texture holds premultiplied colour
        color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
        alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    },
});
engine.createTextureBindGroup(cardBatch, card.view, sampler);

// Whenever the canvas was redrawn:
card.update();    // in place, before engine.render([...]); the view and the bind group stay valid
```

| Option | Default | Meaning |
|---|---|---|
| `sRGB` | `true` | The format is `rgba8unorm-srgb`: reads, filtering and mips are in linear light. `false` gives `rgba8unorm`: the source's sRGB-encoded numbers as stored, never decoded. It does not make a canvas linear, and it is not a raw upload of data bytes (use `queue.writeTexture` for those). |
| `mipmaps` | `true` | The full chain, down to 1 × 1. `false` keeps one level. |
| `premultipliedAlpha` | `true` | The texture holds colour multiplied by alpha, in linear light when `sRGB`. `false` keeps straight alpha, whose mips bleed the colour of transparent texels into the edges: for opaque sources, or when you composite straight alpha yourself. |
| `flipY` | `false` | The source's top row is the texture's row 0. `true` copies the bottom row first. |
| `extraUsage` | none | Usages beyond `TEXTURE_BINDING \| COPY_DST \| RENDER_ATTACHMENT`, e.g. `COPY_SRC` to read the texture back. |
| `label` | none | Names the texture in GPU errors and in this class's own. |

| Member | Description |
|---|---|
| `texture`, `view` | The `GPUTexture` and a view of all its levels. Neither ever changes. |
| `width`, `height`, `mipLevelCount`, `format` | Fixed at creation. |
| `premultipliedAlpha` | Whether the texture holds premultiplied colour: it decides your blend factors. |
| `update(source?)` | One copy, then one small pass per level, queued before it returns. Call it only when the content changed. |
| `destroy()` | Releases the texture and its staging texture. Idempotent; `update()` throws afterwards. |

- **Sources.** Anything `copyExternalImageToTexture` takes: `HTMLCanvasElement`, `OffscreenCanvas`,
  `ImageBitmap`, `ImageData`, `HTMLImageElement`, `HTMLVideoElement`, `VideoFrame`. The source must be
  ready when it is copied: an image decoded (`await img.decode()`), a video holding a frame
  (`'loadeddata'`), a bitmap or frame not yet closed. The class never decodes, closes or watches a
  source: it stays yours.
- **The size is fixed**, and it is the size the copy reads: an image's natural size, a video's
  `videoWidth` × `videoHeight`, a `VideoFrame`'s display size. `update()` refuses a source of another
  size, because views and bind groups made over the texture would go stale: make a new `SourceTexture`
  and rebind it.
- **`update(replacement)`** takes another source of the same size, of any kind. Once its copy was
  accepted it is the source of later `update()` calls; a refused one leaves the previous source in place.
- **Blending.** With the defaults, blend the sampled colour with `one` / `one-minus-src-alpha`, for
  colour and alpha alike. Do not multiply it by alpha again. To fade it, multiply colour **and** alpha
  by the opacity.
- **Sampling.** Ask for `mipmapFilter: 'linear'`. With `maxAnisotropy` above 1 all three filters must
  be `'linear'`, and a filter left out of the descriptor is `'nearest'`.
- **Queued, not finished.** When the constructor or `update()` returns, the work is queued. Anything
  submitted later on the same device sees every level: no wait is needed before `engine.render`.
- **Memory.** The chain adds about a third to level 0 (up to as much again for a strip one texel
  high), and the default plan keeps a second, one-level texture of level 0's size, explained below. A
  1920 × 1080 card is 7.9 MiB, 2.6 MiB of mips and 7.9 MiB of staging. With `premultipliedAlpha: false`
  or `sRGB: false` there is no staging texture.
- **Errors** come at the call, and name the texture (by its `label`) and the way out: a source that is
  0 × 0 (not loaded, never sized, or closed), larger than `maxTextureDimension2D`, not of a kind the
  copy takes, or of another size than the texture. What the browser itself refuses (a cross-origin
  image, a video without a frame) is rethrown saying what was being done, with the browser's error as
  its `cause`. Nothing falls back to a blank texture, and a refused `update(replacement)` leaves the
  texture and its source as they were.
- **Device loss.** On a lost device `update()` returns and does nothing, as every WebGPU call does.
  The signal is your `device.lost`: make the `SourceTexture` again on the new device, and rebind it.
- **Workers.** Both classes run in a worker, where the sources are an `OffscreenCanvas`, an
  `ImageBitmap`, `ImageData` and a `VideoFrame`. They name no DOM constructor.

> **Why the staging texture.** Into an `-srgb` texture, `copyExternalImageToTexture` multiplies the
> *encoded* colour by alpha: Chrome stores half-transparent red as 128, where premultiplied red in
> linear light is 188. Every read then decodes that value, and every soft edge (antialiased text, a
> rounded corner, a glow) comes out dark. So a premultiplied sRGB source is copied with straight alpha
> into a staging texture, and one pass writes colour × alpha, in linear light, into level 0.

### `MipmapGenerator` and `MipChain`

```ts
import { MipmapGenerator, mipLevelCountFor } from 'null-graph';

const minimap = engine.device.createTexture({
    size: [512, 512], format: 'rgba8unorm-srgb',
    mipLevelCount: mipLevelCountFor(512, 512),            // 10
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
});
// Draw into level 0 through a one-level view; sample through a view of all levels.
const target = minimap.createView({ baseMipLevel: 0, mipLevelCount: 1 });

const chain = MipmapGenerator.of(engine.device).createChain(minimap);    // once

// After each engine.render([...]) that drew into level 0 (render() submits its work):
chain.generate();
```

In an encoder of your own, the chain shares the submission:

```ts
const encoder = engine.device.createCommandEncoder();
// ... a render pass that draws level 0, ended ...
chain.encode(encoder);              // appends one pass per level; neither finishes nor submits
// ... passes that sample the texture ...
engine.device.queue.submit([encoder.finish()]);
```

| Member | Description |
|---|---|
| `MipmapGenerator.of(device)` | The device's generator, made on first use. It keeps one pipeline per target format, compiled when a chain first needs it. |
| `createChain(texture)` | The plan for `texture`: its views and bind groups, built once. Returns a `MipChain`. |
| `generate(texture)` | `createChain(texture).generate()`, for a texture filled once. It builds a new plan on every call: not for a per-frame path. |
| `chain.generate()` | Runs the chain in an encoder of its own and submits it. Whatever drew level 0 must already be submitted. |
| `chain.encode(encoder)` | Appends the chain's passes to your encoder. Not while a pass is open on it. |
| `chain.texture`, `chain.levels` | The borrowed texture, and its allocated level count. |
| `mipLevelCountFor(width, height)` | The levels of a full chain: `mipLevelCountFor(1920, 1080)` is 11. |
| `MIP_FORMATS` | The formats a chain can be built for. |

- **What a chain takes.** One 2D layer, single-sampled, with `RENDER_ATTACHMENT | TEXTURE_BINDING`,
  in one of `MIP_FORMATS`: `rgba8unorm`, `rgba8unorm-srgb`, `bgra8unorm`, `bgra8unorm-srgb`,
  `rgba16float`, `r8unorm`, `rg8unorm`, `r16float`, `rg16float`, `rgb10a2unorm`. `createChain` refuses
  anything else, naming the texture and what to change.
- **Every allocated level below 0 is filled.** A texture with fewer levels than `mipLevelCountFor`
  gives is fine, and a one-level texture is a chain that does nothing.
- **Each level is the exact area average of the one above**, on the values the format reads: an
  `-srgb` texture is averaged in linear light, and an odd size loses no row or column.
- **The values are averaged as they are.** For colour with soft edges, level 0 must hold premultiplied
  colour, or the colour of transparent texels bleeds into the edges. An average of normals, depth,
  roughness or a distance field is not a smaller version of it: the generator does not know them.
- **The texture stays yours.** A chain borrows it and never destroys it. Drop the chain with the
  texture; after a device loss, make both again.
- **Running a chain creates no GPU object** but its command encoder: the pipelines, views and bind
  groups belong to the plan.
