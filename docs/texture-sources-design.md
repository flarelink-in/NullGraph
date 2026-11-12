# Image sources and mipmaps: browser pixels that hold up in the world

**Module:** core (new `SourceTexture` and `MipmapGenerator`, exported from `null-graph`; `TextureManager`
unchanged) · **Phase:** B3.1 · **Status:** designed 2026-11-11; revised and reviewed 2026-11-12;
**built 2026-11-12 and committed on `world-text`, not merged: every gate run on Node and Chrome, on
the AMD and the NVIDIA adapter (Results); an outside review answered; the size lines and TG2's
criteria approved by the user the same day.** · **Asked:** 2026-11-11 (the user, for
in-scene UI: "the 2 additions are helpful, so let's add them") · **Companion:**
[`text-world-design.md`](./text-world-design.md) (B3.2)

## 1. Purpose

Upload what the browser can draw — a canvas the application painted (a card, a sign, a minimap), an
`ImageBitmap`, a video frame — as a sampled texture **with a full mip chain**, and keep it current
with one call when the source changes. And build a mip chain for any texture an application renders
into and samples later.

**Most important pre-existing fact:** `TextureManager.load` already uploads through
`copyExternalImageToTexture`, but into a **single-level** texture (`createTexture` without
`mipLevelCount`, `TextureManager.ts:69-73`). Anything minified — a sign seen from across a field, a
card at a grazing angle — aliases, and nothing in core can build the chain.

**The second fact, which shapes §5:** into an sRGB texture, `copyExternalImageToTexture`
premultiplies the *encoded* values (§3). Decoded on every read, that is not linear premultiplied
colour, and every soft edge reads darker. Level 0 is therefore premultiplied by a pass of our own.

**Non-goals:**
- Rendering DOM into a texture. That is the HTML-in-Canvas proposal: detect-later, as the text
  design already says (`text-labels-design.md` §1). An application draws into a canvas itself.
- Packing several sources into one atlas; compressed formats (BCn / ETC2 / ASTC need features);
  KTX2 / Basis transcoding.
- Cube, array and 3D textures: one 2D layer.
- Changing `TextureManager`: `load()` keeps returning single-level, straight-alpha textures, its
  cache keys and its (silent) fallback. See Deferred.
- `GPUExternalTexture` (`importExternalTexture`): it cannot hold mips; video that needs mips takes
  the copy path here, at the cost of one copy per update.

**Principles:** build once, update in place; the update path builds nothing (no textures, views,
bind groups or pipelines); fail loud at creation, naming the source and the way out; core WebGPU
only; averaging happens in linear light and on premultiplied colour, because both are where
hand-written mip generators go wrong; an application that imports neither class pays nothing for
them (T9).

### 1.1 What success looks like

A canvas card keeps its soft edges and detail as it recedes, without the application writing a
mip generator. Redrawing that canvas takes one explicit `update()`. A rendered minimap can append
mip generation to the application's command encoder. Neither use changes existing image loading,
the font atlas, the render loop or an unrelated bundle.

This is a texture primitive, not a UI system. The application owns drawing the card, choosing its
world geometry, binding the texture and scheduling updates. B3.2's world-space text is independent:
it does not consume these mipmaps.

### 1.2 Invariants

| ID | Contract | Held by |
|---|---|---|
| I1 | Creation uploads the source and generates every allocated level before subsequent queued draws | T2, TG6, TG7 |
| I2 | Texture identity, dimensions, format, view and alpha convention never change | T4, T10 |
| I3 | Warm updates create no texture, view, bind group, shader module, layout, pipeline or sampler; command and render-pass encoders are allowed | T5, TG8 |
| I4 | Default colour is averaged in linear light and premultiplied before filtering, including level 0 | TG3, TG5, TG6, TG10 |
| I5 | Odd dimensions lose no source row or column; each destination texel integrates its full footprint | T11, TG2, TG4 |
| I6 | The caller owns scheduling, source lifetime and texture destruction; a chain never destroys a borrowed texture | T8, T12 |
| I7 | Existing loading, atlas sampling and engine bind groups do not change; unused exports add no feature code to `NullGraph` alone | T9, existing core/text tests |
| I8 | Locally checkable invalid input fails before copying; browser security and asynchronous GPU errors are never disguised as fallback success | T7, T10, TG9 |

## 2. Architecture

```
once:       const card = new SourceTexture(engine.device, canvas)          texture, staging, pass plan
on change:  (draw into the canvas) → card.update()                          copy, premultiply, n−1 passes, submit
draw:       bind card.view with engine.textureManager.getSampler({ magFilter: 'linear', minFilter: 'linear',
                mipmapFilter: 'linear', maxAnisotropy: 8, addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' })
engine.render([...])                                                       queued after the update's submit

 source ──copyExternalImageToTexture──▶ staging ──premultiply──▶ level 0 ──pass──▶ level 1 ──pass──▶ … ──pass──▶ level n−1
 (canvas, bitmap,   straight alpha,              c·a in linear       each pass: one fullscreen triangle into level i,
  image, video)     flipY optional               light (§5)          textureLoad over the exact footprint in level i−1
```

`MipmapGenerator.of(device).createChain(texture)` is the same chain for a texture the application
renders into: `chain.generate()` after each render that changes level 0.

**API (as designed):**

```ts
// src/core/MipmapGenerator.ts
export const MIP_FORMATS: readonly GPUTextureFormat[];            // §4's list
export function mipLevelCountFor(width: number, height: number): number;   // integer halving, no log2
export class MipChain {
    readonly texture: GPUTexture; readonly levels: number;
    encode(encoder: GPUCommandEncoder): void;                     // appends the n−1 passes
    generate(): void;                                             // its own encoder, one submit
}
export class MipmapGenerator {                                    // one per device; pipelines cached per format
    static of(device: GPUDevice): MipmapGenerator;                // a WeakMap keyed by device, made on first use
    createChain(texture: GPUTexture): MipChain;                   // validates (§11), builds views + bind groups once
    generate(texture: GPUTexture): void;                          // one-shot
}

// src/core/SourceTexture.ts
export type TextureSource = GPUCopyExternalImageSource;
export interface SourceTextureOptions {
    sRGB?: boolean;               // default true  → rgba8unorm-srgb
    mipmaps?: boolean;            // default true  → mipLevelCountFor(w, h) levels
    premultipliedAlpha?: boolean; // default true  → linear-light premultiplied colour (§5)
    flipY?: boolean;              // default false
    extraUsage?: GPUTextureUsageFlags;  // e.g. COPY_SRC to read it back (the GPU suite does); as PostChain's TargetSpec.extraUsage
    label?: string;
}
export class SourceTexture {
    constructor(device: GPUDevice, source: TextureSource, options?: SourceTextureOptions);
    readonly texture: GPUTexture; readonly view: GPUTextureView;
    readonly width: number; readonly height: number; readonly mipLevelCount: number;
    readonly format: GPUTextureFormat; readonly premultipliedAlpha: boolean;
    update(source?: TextureSource): void;   // retains replacement on successful enqueue (§7)
    destroy(): void;                        // idempotent; releases the texture and its staging
}
```

`src/core/index.ts` re-exports both files. Their owner releases them, as for `TextSystem`:
`engine.destroy()` does not know them (§3). On a device the engine owns, its destruction frees them
anyway; on an adopted device, call `destroy()`.

The copy's descriptors (`{ source, flipY }`, `{ texture, colorSpace, premultipliedAlpha }`, the size)
and each pass's `GPURenderPassDescriptor` are built once and reused by `update()` / `generate()`.
Every copy explicitly uses `colorSpace: 'srgb'` (§5). A replacement changes the retained source
reference and the reusable copy descriptor's `source` field, not its other options.

## 3. Integration facts (verified against this repository, 2026-11-11; re-checked 2026-11-12)

| Fact | Where | Consequence |
|---|---|---|
| `load()` uploads with `copyExternalImageToTexture` into one level, straight alpha (no `premultipliedAlpha`) | `TextureManager.ts:69-80` | the upload path exists; the chain is the gap; `load()` is left as it is |
| `load()`'s textures already carry `RENDER_ATTACHMENT` | `TextureManager.ts:72` | the copy requires it; the passes draw into it too |
| `getSampler(descriptor)` caches any sampler descriptor | `TextureManager.ts:98-106` | mip and anisotropic sampling need no new API |
| `engine.destroy()` releases its batches, its `TextureManager`'s textures and its context; the device only when it owns it | `NullGraph.destroy()` (`NullGraph.ts:123-136`); `WebGPUContext.destroy()` (`ownsDevice`) | the new objects are released by their owner, as `TextSystem` is: it creates its buffers on the device and frees them in its own `destroy()` |
| Core's index re-exports whole files; `TextureManager` is not among them | `src/core/index.ts` | two `export *` lines; classes nobody imports are dropped by the bundler, as `loaders-api.test.mjs` pins for its entry |
| Core's size today: `NullGraph` alone 6,067 B min+gzip; the whole core entry 6,522 B | measured 2026-11-12 at `eff44ba` with the size lines' method (esbuild, minified ESM, `gl-matrix` external, gzip) | as methods on `TextureManager`, which `NullGraph` always builds, the feature would cost every application; a mip builder of similar size (`HiZPyramid`) adds 823 B wherever it is imported. T9 checks that nothing of B3.1 reaches `NullGraph` alone |
| The mip code that exists is purpose-built: GGX prefiltering, a max-reduction Hi-Z pyramid | `EnvironmentSystem.ts`, `HiZPyramid.ts` | a colour mip generator is new; it lives in core because textures do |
| The font atlas samples one level with a linear sampler | `FontAtlas.ts:179-187` | distance fields stay single-level; this phase does not touch them |
| Under Node, Dawn has `queue.copyExternalImageToTexture` but no `ImageBitmap` or `OffscreenCanvas` | measured 2026-11-11 (`webgpu` 0.6.1) | the copy is exercised in the browser host; the premultiply pass and the chain on both hosts |
| A batch's group 0 is engine-owned | `BatchManager.createBatch`; gotchas | not this pipeline: the generator is not a batch, it owns its layout |
| **External:** into an `-srgb` format, `copyExternalImageToTexture` writes its colour space's encoded values unchanged — the bytes the base format would get — and premultiplies those encoded values | WebGPU CTS `web_platform/copyToTexture/canvas.spec.ts` (`6dffd78`): an `-srgb` format's expected bytes are its base format's, "copyExternalImageToTexture does not perform gamma-encoding into `-srgb` formats"; the order is `util/color_space_conversion.ts`'s `makeInPlaceColorConversion` (unpremultiply, convert only between different colour spaces, premultiply). Read 2026-11-12; **measured 2026-11-12** in Chrome 157.0.8103.39 on the AMD iGPU, before the pass was written (B3.1a, Results): half-transparent red is stored as `(128, 0, 0, 128)` | a direct premultiplied copy stores `c·a` on encoded values: the premultiply pass of §5 |
| **External:** what Chrome throws when it refuses a copy. An image that is not origin-clean: `SecurityError`, "The external image is tainted by cross-origin data". A video that has its size and no frame yet (`readyState` 1): `OperationError`, "Failed to import texture from video element that doesn't have back resource", where the specification's usability check says `InvalidStateError` | measured 2026-11-12 in Chrome 157.0.8103.39 (TG8, TG6): the image from the test server's other loopback name, the video through MediaSource with its initialisation segment alone | both `InvalidStateError` and `OperationError` are rethrown with the readiness guidance of §11; as first built, only the former was |
| **External:** on a lost device (`device.destroy()`), creating objects, encoding, submitting and `copyExternalImageToTexture` return without throwing, and raise no error event | measured 2026-11-12 on Dawn (`webgpu` 0.6.1) and Chrome 157 (TG11) | the classes add no throw and no recovery of their own: §8's "after loss, recreate" is the whole contract |
| A module worker has no import map, and the core entry imports `gl-matrix` by name | `dist/index.js` (its one bare import); measured 2026-11-12 (TG12 hands the worker the entry with that import resolved) | in a worker the library needs a bundler, as any use of `null-graph` there does; the two classes themselves name no DOM constructor |

## 4. Data model

**The texture.** `rgba8unorm-srgb` (`sRGB: true`, the default: canvas, image and video pixels are
sRGB-encoded colour) or `rgba8unorm`. `mipLevelCount = ⌊log₂ max(w, h)⌋ + 1` (`mipmaps: true`, the
default) or 1. Usage `TEXTURE_BINDING | COPY_DST | RENDER_ATTACHMENT`, plus `extraUsage`. With the
defaults every level holds `encode(c_lin · a)`: linear-light premultiplied colour, sRGB-encoded.

**The staging texture** (premultiplied sRGB sources only, §5): `rgba8unorm-srgb`, level 0's size, one
level, `COPY_DST | TEXTURE_BINDING | RENDER_ATTACHMENT` (the copy requires the last). It is kept for
the source's life so that `update()` builds nothing. For a large power-of-two texture with both
axes greater than one, the chain adds approximately ⅓ and the staging 1 more:
a 2048 × 1024 card is 8 MiB + 2.67 MiB + 8 MiB of staging. `premultipliedAlpha: false` (an opaque
source looks the same either way) or `sRGB: false` has no staging. The exact logical byte count is
`4 × Σ(wᵢ × hᵢ)`, plus `4 × w × h` for staging, where each axis halves independently down to 1.
A 1D strip approaches twice level 0's size, not 4/3; report this logical count separately from
driver allocation overhead.

**The passes** (built once per texture): for each level `i` in `1 … n−1`, a source view (`baseMipLevel
i−1`, one level), a target view (`baseMipLevel i`, one level) and a bind group `{0: source view}`;
with a staging, one more, from the staging's view into level 0. No uniforms: the destination size is
the standard chain's, `max(⌊src/2⌋, 1)` per axis, and the shader derives it from `textureDimensions`
of its source.

**Pipelines:** per device (`MipmapGenerator.of`), each made on first use and cached: one downsample
render pipeline per target format, and the premultiply pipeline (`rgba8unorm-srgb`). Formats: the
explicitly supported core-renderable colour formats — `rgba8unorm(-srgb)`, `bgra8unorm(-srgb)`, `rgba16float`,
`r8unorm`, `rg8unorm`, `r16float`, `rg16float`, `rgb10a2unorm`.

## 5. The upload

**Colour-space boundary.** Every external copy requests `colorSpace: 'srgb'`: the browser converts
supported source colour spaces to that destination encoding. The `sRGB` option chooses the texture
format, not the source's colour space. `sRGB: false` preserves those encoded numeric values without
automatic decoding on reads; it does **not** turn an ordinary canvas into linear-light colour or
promise a raw, colour-management-free data upload. Use `queue.writeTexture` for exact data bytes.
Wide-gamut output and HDR external sources are not a v1 contract.

- **Where premultiplication happens.** `copyExternalImageToTexture` premultiplies the encoded values
  of its `colorSpace` and writes them into an `-srgb` format unchanged (§3). A direct copy with
  `premultipliedAlpha: true` therefore stores `c_enc · a`, and every read decodes it to
  `decode(c_enc · a)`, which generally differs from `c_lin · a` at partial alpha: a
  half-transparent white texel reads 0.21 where linear premultiplied colour is 0.50. Antialiased text
  on a transparent canvas and a card's rounded corners come out darker and thinner — at level 0,
  through the sampler's filtering, and in every mip.
- **So a premultiplied sRGB source takes two steps.** The copy writes **straight** alpha into the
  staging texture (`premultipliedAlpha: false`: the bytes are the source's own encoded colour and its
  alpha). One pass then loads each staging texel — the sRGB view decodes it to `c_lin` — and writes
  `(c_lin · a, a)` into level 0, whose sRGB view encodes on store. Level 0 holds `encode(c_lin · a)`,
  so every read, every filter tap and every mip average is on linear premultiplied colour. Blend with
  `one, one-minus-src-alpha`.
- **The other options copy straight into level 0.** `sRGB: false` (numeric values, or colour the application
  wants averaged as stored) takes the copy's own premultiplication, which is right there because
  nothing decodes. `premultipliedAlpha: false` keeps straight alpha: its mips average straight colour
  and bleed the colour of transparent texels into the edges, so it is for opaque sources and for
  applications that composite straight alpha themselves (the API doc says so).
- **Precision.** A conventional 8-bit premultiplied canvas can make a straight copy coarse at low
  alpha (at `a = 1/255` a channel is 0 or 255). The pass multiplies it by `a` again, so the error is
  at most what that alpha contributes.
- **Size** is read from the source: `naturalWidth/Height` for an image, `videoWidth/Height` for a
  video, `displayWidth/Height` for a `VideoFrame`, `width/height` otherwise. It is fixed for the
  texture's life. An update at another size is refused: views and bind groups the application made
  over the old texture would go stale, a visual failure far from its cause.

## 6. The mip filter

Each destination texel is the **area average of its exact footprint** in the level above. With
source size `s` and destination `t = max(⌊s/2⌋, 1)`, a texel `d` covers `[d·s/t, (d+1)·s/t)`: two
texels of weight ½ when `s` is even, up to three with fractional weights when it is odd (`s = 2t+1`
gives a footprint of `2 + 1/t`), per axis.

- **Loads, not samples** (`textureLoad`): the weights are exact, no sampler is involved, and every
  listed format takes the same code. An sRGB view decodes on load and an sRGB target encodes on
  store, so the average is taken **in linear light** with no extra code — the gamma-correct chain.
- **The invariant** (pinned on the GPU, TG2): the mean of every level equals the mean of level 0,
  because each destination texel averages an equal area and the footprints tile the source. It
  holds before quantisation. Rounding accumulates at each pass: §10.2 bounds the whole chain by the
  level, and holds it exact where the data lets nothing round.
- **The inverted versions** (TG4): the usual shortcuts drop the odd column. A 3 × 1 row
  `[255, 0, 0]` must mip to 85: a two-texel box (`textureLoad` at `2d` and `2d + 1`) gives 128, and one
  bilinear tap at the destination's centre reads only the middle texel, 0.

**Shader sketch.** A fullscreen triangle from `vertex_index` (no buffers); the fragment takes
`s = textureDimensions(src, 0)`, `t = max(floor(s / 2), 1)`, `r = s / t`, the footprint
`[d·r, d·r + r)` of its texel `d = floor(position.xy)`, and sums `textureLoad(src, x, y) · wx · wy`
over the at most 4 × 4 texels it touches, each axis weight `max(0, min(i + 1, hi) − max(i, lo))`,
then divides by the footprint's area `r.x · r.y`. One binding (`src`, the level above as a one-level
view); no sampler, no uniform. The premultiply pass is the same triangle around
`let c = textureLoad(staging, xy, 0); return vec4(c.rgb * c.a, c.a);`, also one binding. Their
explanation stays in TS comments (WGSL text ships in the bundle).

## 7. Updating, and chains for render targets

`update(source = the creation source)` copies into the staging (or into level 0), then encodes the
premultiply pass and the `n−1` mip passes into one command encoder and submits. It creates no
texture, view, bind group or pipeline — counted by wrapping the device's `create*` methods (T5,
TG8). A video texture updated every frame costs one copy and `n` single-triangle passes (`n−1`
without a staging).

`MipmapGenerator.of(device).createChain(texture)` returns that same plan for a texture the
application owns (it must carry `RENDER_ATTACHMENT | TEXTURE_BINDING`; one level is a no-op);
`chain.generate()` is allocation-free in the same sense. `generate(texture)` is the one-shot form (it
builds a chain and drops it).

### 7.1 Source and submission contract

The constructor calls the same upload path once. Successful return means the operations are
**enqueued**, not that the GPU has finished. Consumers submitted later on the same device's queue
see the generated levels; normal rendering needs no `onSubmittedWorkDone()` wait.

`update()` reads the retained source. `update(replacement)` first validates type, readiness and
dimensions, then copies and generates; if synchronous enqueueing succeeds, that replacement is
retained for future no-argument calls. Validation or a synchronous copy exception leaves the prior
source retained. This is not a transaction for GPU contents: asynchronous device errors cannot be
rolled back by this synchronous API. Reusing a closed bitmap or frame is the caller's error.

No source is decoded, fetched, closed or watched by this class. An image must be decoded, a video
must have current frame data, and a `VideoFrame` or `ImageBitmap` must be open when copied. Source
checks must not reference absent DOM constructors in Node or Workers. Same-size replacements are
allowed across supported source types; resizing requires a new object and rebinding.

### 7.2 Borrowed render targets

`createChain()` accepts a single-sampled, one-layer 2D texture in §4's format list with
`TEXTURE_BINDING | RENDER_ATTACHMENT`. It generates all **allocated** levels below 0; a partial
chain is valid. A one-level texture is a valid no-op plan (no render passes; `generate()` need not
submit). Other sample counts, dimensions, formats or missing usages fail before building views.
`mipLevelCountFor()` accepts positive safe-integer dimensions only; reject zero, negatives,
fractions and non-finite inputs instead of letting an integer-halving loop misbehave.

For work in one submission: end the application's level-0 render pass, call `chain.encode(encoder)`,
then encode consumers or finish and submit. `encode()` neither finishes nor submits the encoder and
must not be called while a render/compute pass is open. For separate submissions, submit the
producer **before** `chain.generate()`. Encoding a producer without submitting it is insufficient.
Every mip pass uses one-level views, `loadOp: 'clear'`, `storeOp: 'store'`, no blending, and a
three-vertex triangle covering the full destination; no pass reads its destination subresource.

A chain borrows its texture and retains views/bind groups, not pixel storage of its own. Drop the
chain when no longer needed; destroy the texture only through its owner. The caller must supply
level 0 in the intended alpha convention: the generator averages values and never infers or
converts straight alpha, normal vectors, depth, roughness or distance-field semantics.

## 8. Ownership, failures and recovery

| Resource | Owner | Release / recovery |
|---|---|---|
| Canvas, image, bitmap, video or frame | Application | The helper never closes it or installs listeners; stop video callbacks before teardown |
| Source texture and optional staging | `SourceTexture` | Idempotent `destroy()` destroys both and drops retained source/pass references; later `update()` throws |
| Render-target texture | Application | Chain never destroys it; using a chain after its texture is destroyed is invalid |
| Cached pipelines and layouts | Per-device generator | Reused for that device; no global strong device registry or per-frame cache growth |
| Device | Engine or adopting application | After loss, recreate the device and all sources/chains; no silent resurrection |

Validate before allocating where possible. If initial synchronous creation/upload throws after
allocation, destroy any textures already created and rethrow with operation/label context, preserving
the original exception as `cause`. Do not replace a CORS/security error with the zero-size message.
Known input errors are synchronous; WebGPU validation, out-of-memory and device-loss errors may
arrive asynchronously. The helper must not claim it catches those through `try/catch`, or install
global error listeners per source. Applications use their existing device error policy; GPU tests
use the harness's error scopes/watchers and fail on unexpected GPU errors.

No implicit per-frame polling, resizing, device recovery or fallback texture. These would hide
costs and invalidate bind groups owned elsewhere.

Measured (TG11, §3): on a lost device every call of these classes returns and does nothing: no
exception, no error event, nothing drawn. The application's `device.lost` is the only signal there
is, and its handler is where sources and chains are made again, on the new device. A generator
belongs to its device: the new one compiles its own pipelines.

## 9. Cost and application integration

### 9.1 Work that is allowed

| Operation | Copies | Render passes | Persistent allocation |
|---|---|---|---|
| Default creation | 1 | `n` (premultiply + `n−1` mips) | Texture, staging, pass plan; cold per-format pipelines |
| Default warmed update | 1 | `n` | None (I3); one command encoder and one submit |
| Direct-copy update | 1 | `n−1` | None; for `n = 1`, copy only, no empty submit required |
| `chain.encode()` | 0 | `n−1` | None; caller submits |
| `generate(texture)` convenience | 0 | `n−1` | New plan each call: not the hot-path API |

Build-time gates record cold and warmed CPU time, adapter/host, dimensions, level count and exact
logical texture bytes for 256², 1920×1080 and a thin odd strip. GPU timing is optional when supported;
CPU enqueue time is not GPU completion time. No invented frame-time promise: measurements establish
the baseline, and any budget must be recorded before declaring B3.1 complete (§13).

### 9.2 Sampling and scheduling

Use a sampler with `minFilter`, `magFilter` and `mipmapFilter` all `'linear'` when requesting
anisotropy; a partial sampler descriptor may default a filter to `'nearest'`. A UI card usually
wants clamp-to-edge addressing. The existing `TextureManager.getSampler()` can cache this complete
descriptor; this feature does not add a sampler API or bind group.

For default output, the consumer samples linear premultiplied RGB and uses colour blend factors
`one` / `one-minus-src-alpha` (and the same factors for alpha). A shader must not multiply sampled
RGB by alpha again. With opacity `k`, multiply **both** RGB and alpha by `k`. This is a consumer
contract, not an automatic change to existing material shaders.

Only call `update()` after content changes. For video, the application may schedule it from
`requestVideoFrameCallback`; visibility/throttling and cancellation remain application policy.
For a bitmap or frame, copy while it is open, then close it when appropriate; a later no-argument
update still needs a live retained source. Worker use requires supported sources and the same
device/queue ownership, not a DOM dependency in module scope. The sources a worker has are an
`OffscreenCanvas`, an `ImageBitmap`, `ImageData` and a `VideoFrame` (TG12). A module worker has no
import map, so the entry's `gl-matrix` import is a bundler's to resolve there (§3).

## 10. Test suite

**Headless** (`test/core-textures.test.mjs`, in `npm run test:core`; a mock device records calls):

| ID | Checks | Expected |
|---|---|---|
| T1 | `mipLevelCountFor` | 1×1 → 1, 2×1 → 2, 256×128 → 9, 1000×1 → 10, 1920×1080 → 11, 4096² → 13 |
| T2 | the constructor's defaults | `rgba8unorm-srgb`, 11 levels for 1920×1080, the three usages; a one-level `rgba8unorm-srgb` staging of 1920×1080 with `COPY_DST \| TEXTURE_BINDING \| RENDER_ATTACHMENT`; one copy into it with `premultipliedAlpha: false, flipY: false`; 11 passes of 3 vertices — the first draws level 0 from the staging, then level `i` from level `i−1` |
| T3 | options | `sRGB: false` → `rgba8unorm`, no staging, the copy into level 0 with `premultipliedAlpha: true`; `premultipliedAlpha: false` → no staging, the copy into level 0 with `false`; `mipmaps: false` → 1 level and only the premultiply pass; `flipY` reaches the copy |
| T4 | source sizes | image `naturalWidth`, video `videoWidth`, `VideoFrame` `displayWidth`, canvas `width` |
| T5 | `update()` builds nothing | 0 `createTexture` / `createView` / `createBindGroup` / pipeline calls; 1 copy, 11 passes, 1 submit |
| T6 | the generated WGSL, both pipelines | parses (`wgsl_reflect`), `vs_main` and `fs_main`, its one binding used, no backtick (quoting hazard) |
| T7 | errors | each message pattern of §11, including context and remedy |
| T8 | teardown | `destroy()` destroys the texture and its staging; twice is harmless; `update()` after it throws |
| T9 | size and tree-shaking | a bundle of `NullGraph` alone contains none of the two files' WGSL or messages, and its size is printed (6,067 B min+gzip at `eff44ba`, §3; the 1.2.1 release moves it); the sizes of `SourceTexture` and `MipmapGenerator` are measured and recorded, and the lines the test holds them to are proposals until they are explicitly approved (§13.1): approved on 2026-11-12 at 3,150 B and 1,900 B |

**GPU** (`test/textures-gpu`, `npm run test:gpu -- --only textures`; both hosts unless marked):

| ID | Checks | Expected |
|---|---|---|
| TG1 | a constant colour | every level equals it, ±1 |
| TG2 | every level against an independent CPU area average, on fixed-seed noise (odd sizes, strips, not powers of two) | **§10.2 holds what decides it**: one pass at a time, the whole chain, and exact data. This row's first wording is in §10.2's history |
| TG3 | linear light | a black/white 2 × 2 checker in `rgba8unorm-srgb` mips to 188 ±1 (naive: 128); in `rgba8unorm` to 128 ±1 |
| TG4 | odd footprints | 3 × 1 `[255, 0, 0]` mips to 85 ±1 (two-texel box: 128; one bilinear tap: 0) |
| TG5 | the premultiply pass | straight bytes `(255, 0, 0, 128)` written into a staging with `queue.writeTexture` read back from level 0 as `(188, 0, 0, 128)` ±1; `r = a` (128) means premultiplied on encoded values, the dark fringe |
| TG6 | (browser) the copy | **first, before the pass exists:** a direct `premultipliedAlpha: true` copy of a canvas filled with `rgba(255, 0, 0, 0.5)` reads `(128, 0, 0, 128)` ±1 — §3's external fact on this browser (if it reads 188, the fact is wrong: stop and revise §5). Then through `SourceTexture`: level 0 `(188, 0, 0, 128)` ±1, and on every level the texels with `a ≥ 0.1` decode to red ÷ alpha = 1.0 ±3% (the direct copy: 0.43 at half alpha) |
| TG7 | (browser) orientation and size | the canvas's top-left marker lands in row 0; `flipY` moves it to the last row; 11 levels for 1920 × 1080 |
| TG8 | (browser) `update()` | new canvas content reaches level 0 and the 1 × 1 level; no resource `create*` call except `createCommandEncoder` (I3) |

Additional required coverage: T10 checks replacement retention, invalid-input/copy failure and
constructor cleanup; T11 checks invalid dimensions, multisampling, partial chains and one-level
no-op chains; T12 checks that `encode()` never finishes/submits and borrowed textures are never
destroyed. These hold I2, I5, I6 and I8 alongside the original tests.

TG9 checks producer render → `chain.encode()` → readback in one encoder, partial/one-level chains
and GPU validation. TG10 checks premultiplied compositing over black/white, opacity on both RGB
and alpha, and zero-alpha nonzero straight RGB. Synthetic inputs allow both to run on both hosts.

**TG2 is decided by §10.2 alone.** Smoke-test every listed format with format-appropriate
readback/tolerance; detailed byte fixtures use RGBA8.

**Added at the build, and after the outside review (2026-11-12).** A part whose ground the browser
does not give (no recorder, no codec, a server that sends no cross-origin file) is printed NOT RUN,
never passed.
- T10 also holds the names a browser refuses under (`SecurityError`, `InvalidStateError`, Chrome's
  `OperationError`) and a refusal of any other kind. T11 pins the list of formats.
- TG6 also: every kind of source; the plans without a staging texture, on a real device; a video
  that has its size and no frame yet (held there through MediaSource: refused by the browser, and
  rethrown with its cause and the way out); a video the browser decodes; a `VideoFrame` out of a
  `VideoDecoder`.
- TG8 also: an image that is not origin-clean, from the test server's other loopback name, is
  refused with its cause and the way out; a replacement the browser refuses leaves the texture and
  its source as they were, and `update()` then uploads the original source.
- TG11, both hosts: a lost device (`device.destroy()`). No call of either class throws or revives
  anything; a new device has its own generator and compiles its own pipelines; what is made again
  on it is right.
- TG12, browser: a dedicated worker with no document. The four kinds of source a worker has,
  `update()`, the refusal of what is not a source, and a chain read as they do on the page.
- TG13, both hosts: through the engine, as `docs/api/core-reference.md` §8 shows it. Half red over
  grey reads `(192, 64, 64)` ±1 on the headless screen and a transparent texel the grey; a change
  shows after an update and a render, with the bind group untouched.

### 10.1 Evidence required for completion

Record tree state, commands, exit codes, host, full browser/Dawn version, adapter, assertion counts,
skips, GPU errors and artifact paths. Save TG6's direct/corrected bytes, TG2's per-level errors,
T9's bundle sizes and §9's measurements. Inspect and save a transparent card at frontal and grazing
angles; visual inspection supplements numeric checks. Missing hardware is **not run**, not passed.

### 10.2 TG2: what decides it

**These are TG2's criteria, and the only ones.** The wordings they replace are kept at the end of
this section as history, and decide nothing.

- **Approval:** written on 2026-11-12 in answer to an outside review whose findings the user asked
  to be fixed, and approved by the user as written the same day ("yes i accept both of
  recommendations").
- **Execution:** Results, "B3.1 built".

The data is fixed-seed noise at 37 × 23, 61 × 1, 1 × 47, 255 × 3 and 250 × 130, in `rgba8unorm` and
in `rgba8unorm-srgb`. The oracle is an independent area average in doubles, in the footprint's own
coordinates.

| Gate | What is compared | Bound |
|---|---|---|
| One pass | Every texel of level `i` with the oracle's average of the level **the GPU stored** at `i − 1`, rounded | 1 byte |
| Whole chain | Every texel of level `i` with the **unrounded** average of level 0 over its whole footprint, worked out from level 0 alone | `i × ρ`. In `rgba8unorm`, `ρ` is 1 byte. In `-srgb`, colour is compared in decoded light with `ρ` = 2.27/255 (what one byte is worth at its brightest), and alpha in bytes with `ρ` = 1 |
| Weights | The same chain in `rgba16float` at 37 × 23, 255 × 3 and 250 × 130: each level with the unrounded average of the level above, and with that of level 0 | 0.0005, and `i × 0.0005` |
| Exact | A 32 × 32 `rgba8unorm` texture of integers whose every 2 × 2 mean is an integer, and a 32 × 32 `rgba16float` texture of zeros and ones | no difference, at any level |

Printed on every run, and gated by nothing: a second quantised chain run alongside from level 0;
each level's distance from the unrounded average of the level above; the drift of each level's
mean from level 0's; and the fraction at which the host's GPU steps from one byte to the next.

**Why `i × ρ`.** Level `i` is the area average of level `i − 1`, plus what storing it changed. That
is at most `ρ` a value, because a store keeps one of the two nearest values (D3D allows 0.6 of a
step; 0.62 was measured, and 0.78 through the sRGB conversions). An average cannot grow the largest
error it is given. So `i` passes add up to `i × ρ` at most, and reach it only if every pass rounds
the same way. In `-srgb` the argument is made in light, where the average is taken.

**Why no tighter bound holds on every GPU.** A GPU does not round at one half when it stores 8 bits.
The step from byte `k` to `k + 1` was measured anywhere from `k + 0.40` to `k + 0.62`, by value,
format and vendor, and the way an exact tie goes moves the mean of a box-filtered level by an eighth
of a byte. A second quantised chain run beside the GPU's parts from it by 2 bytes with every weight
right. A tighter bound on the 8-bit output would bind the GPU's rounding, not the library.

**What holds the library itself.** Its shader is the same text for every format, so its own error is
measured where storing costs least. Four faults were put into every pass on purpose (Results):

| Fault in every pass | One pass, 8 bits | Whole chain, 8 bits | Weights | Exact |
|---|---|---|---|---|
| + 0.0015, a third of a byte | fails in 3 of the 10 | passes | fails | fails |
| + 0.0003, a thirteenth of a byte | passes | passes | passes | **fails** |
| − 0.0003 | passes | passes | fails | fails |
| weights a thousandth heavy | passes | passes | fails | fails |

The whole-chain bound in 8 bits says what a chain delivers on any GPU. It is not what finds a small
fault: the exact gate is, having no tolerance for one to hide in.

**What is not excluded.** A fault that shifts an 8-bit format alone by less than `ρ` a pass and
leaves the float formats exact. Nothing in the library differs by format but a pipeline's target,
so such a fault would be the GPU's own.

**History: superseded, deciding nothing.**
1. 2026-11-11, the table's row: "the mean invariant on a 37 × 23 noise texture (odd, not a power of
   two): each level's mean per channel: `rgba8unorm` bytes ±1 of level 0's; `rgba8unorm-srgb`
   decoded values ±2/255".
2. 2026-11-12, the design review's refinement: "use fixed-seed noise and thin odd strips as well as
   37 × 23. Compare every level's texels with an independent double-precision CPU area-average
   oracle, quantised after each pass. Use the table's tolerances against that oracle, not against
   level 0's mean: rounding accumulates across passes. Report drift separately. The mean invariant
   in §6 is exact before quantisation, not an assertion of one rounding step for the entire chain."
3. 2026-11-12, the build. Read as a second quantised chain run alongside from level 0, the
   refinement fails on both GPUs with every weight right: 2 bytes in `rgba8unorm`, 2.17/255 decoded
   in `-srgb`. The mean drifts by up to 1.15/255, past the first wording too. The build gated one
   pass at a time and pinned the weights in `rgba16float`.
4. 2026-11-12, the outside review: one pass at a time leaves the whole chain without a bound, and
   the document without one statement of what decides. The whole-chain and exact gates, and this
   section, are the answer.

**On §13's rule** against changing a numeric expectation to match the output: the expectations of 1
and 2 rested on a store rounding at one half, which the suite measures to be false on both GPUs.
They were not loosened until an implementation passed. The criteria above are derived, and each
gate was watched failing under faults made on purpose.

## 11. Errors

Locally detectable errors occur at creation or the offending call, not by background polling.
T7 checks the patterns' context and remedy rather than exact punctuation. Browser copy exceptions
preserve their cause (§8); asynchronous GPU errors follow the application's device error policy.

- `SourceTexture: the source is 0×0 — an image that has not loaded or a canvas that was never sized. Wait for it (img.decode(), a video's 'loadeddata') or size the canvas first.`
- `SourceTexture: the source is 9000×100, larger than this device's maxTextureDimension2D (8192). Draw it smaller, or split it across textures.`
- `SourceTexture: <type> is not a source copyExternalImageToTexture takes — use an ImageBitmap, ImageData, HTMLImageElement, HTMLVideoElement, VideoFrame, HTMLCanvasElement or OffscreenCanvas.`
- `SourceTexture.update: the source is now 300×200 but the texture is 256×128. A texture keeps its size: make a new SourceTexture and rebind it.`
- `SourceTexture.update: called after destroy().`
- `SourceTexture: the copy was refused — <the browser's error name>: <its message>`, with the browser's error as `cause`, followed for a `SecurityError` by ` The source is not origin-clean: serve it with CORS and set crossOrigin before loading it.` and for an `InvalidStateError` or an `OperationError` by the unready-source guidance of the first message. Any other name is given no remedy.
- `MipChain: '<label>' lacks GPUTextureUsage.RENDER_ATTACHMENT — every level is drawn into.` (likewise `TEXTURE_BINDING`)
- `MipChain: '<label>' uses unsupported format rgba32float — this generator supports: <list>.`
- `MipChain: '<label>' has 6 layers (or is 3D) — chains are built for one 2D layer.`
- `MipChain: '<label>' has sampleCount 4 — resolve level 0 into a single-sampled texture first.`
- `mipLevelCountFor: width and height must be positive safe integers; got <width>×<height>.`

Same-device use is a caller precondition validated by WebGPU: the helper cannot infer a texture's
owning device from public properties. Closed sources and video without a current frame retain
their operation/label context and actionable readiness guidance (§7.1).

## 12. Engine touchpoints

**Required (core, additive):** two new files, `src/core/SourceTexture.ts` and
`src/core/MipmapGenerator.ts`, and their two `export *` lines in `src/core/index.ts`. `NullGraph`,
`TextureManager` and every other file are unchanged, and an application that imports neither class
pays nothing for them (T9). **Zero-change fallback:** every application writes its own generator —
about 150 lines whose odd-size, sRGB and premultiplied cases are where they go wrong (§5, §6), which
is the reason to own it here.

**Optional:** none.

## 13. Build order

One phase, **B3.1**, with independently reviewable exits. These are planned steps, not completed
work. Do not advance past a failed dependency or change a numeric expectation to match the output.

### 13.1 Dependencies and gates

```text
B3.1a facts + baseline → B3.1b generator → B3.1c source upload → B3.1d integration + evidence
```

| Step | Deliverable | Exit / stop condition |
|---|---|---|
| B3.1a | Capture current bundle/tree state; run TG6's direct-copy Chrome probe before the correction | Actual bytes agree with §3, or revise the design; preserve unrelated local edits |
| B3.1b | Generator, independent CPU oracle, validation and ordering tests | Odd/strip footprints, linear light, allocated-level semantics and queue order pass on both hosts |
| B3.1c | Source upload, correction, replacement state and cleanup | Browser copy/orientation/update and premultiplied compositing pass; I3 holds |
| B3.1d | Exports, test wiring, API reference, measurements, visual evidence and review | All required gates pass on named hosts/adapters; existing affected suites pass; budgets recorded, or mark **Gated** |

**Budget gate:** compare `NullGraph` alone against a baseline from the same tree/toolchain before
exports land: no feature WGSL/messages and no min+gzip increase attributable to B3.1. Record
separate `SourceTexture` and `MipmapGenerator` sizes. Their absolute ceilings and any time ceiling
are **pending measurement**, not automatically approved by the first number produced. Review and
record ceilings before B3.1d exits; do not retroactively raise a failing ceiling. Correctness and
I3 remain hard gates regardless of timing.

### 13.2 Completion and rollback

For each step, build the library, run relevant checks, inspect changed files and record results.
Run GPU tests serially on the intended AMD and NVIDIA adapters; distinguish Node/Dawn from Chrome.
Missing required hardware remains a named gate. Existing core and text suites must remain green
at final integration; no weakening existing assertions to make the feature pass.

Rollback is additive: remove new modules, exports, runner entries and API section together, or fix
the failing step before its consumer proceeds. Do not patch `TextureManager.load()` as a fallback.
Preserve pre-existing local changes, including generated output. Documentation review does not
authorise implementation, commits or publishing.

### 13.3 Repository wiring

**Wiring notes for the build** (checked 2026-11-11; revised 2026-11-12):
- The headless suite joins `npm run test:core` (`package.json`'s `test:core` line; the uncommitted
  release may change other lines: inspect the actual tree instead of assuming a clean merge). It parses WGSL with
  `new WgslReflect(code)` from `../node_modules/wgsl_reflect/wgsl_reflect.module.js`, as the agents
  suites do, and ends with the summary line and `process.exit(failures === 0 ? 0 : 1)`.
- T9 measures as `test/loaders-api.test.mjs` does (esbuild from `src/`, minified, `gl-matrix`
  external, gzip) and asserts its absences on the bundle's text the same way. Keep module scope free
  of work (create the generators' `WeakMap` inside `MipmapGenerator.of`), or the bundler keeps it.
- The GPU suite is one line in `test/gpu/suites.mjs` — `{ name: 'textures', file:
  'test/textures-gpu/run.js', key: '__TEXTURES_RESULTS__' }` — plus `test/textures-gpu/{run.js,index.html}`
  built on `test/gpu/harness-env.mjs`; TG6–TG8 check `inBrowser` and skip under Node, as X9 does.
- Readback needs `COPY_SRC`: TG1–TG5 make their own textures with it; TG6–TG8 pass `extraUsage`.
- Document the API as a new last section of `docs/api/core-reference.md`, "8. Source textures and mip
  chains" (appending keeps the section numbers other documents cite), not in `docs/api/core.md`,
  which the uncommitted 1.2.1 release edits.
- Build with `npm run build:lib` before every test run (every suite imports `dist/`; gotchas).
- Run GPU suites one at a time and name the adapter (`NG_DAWN_FLAGS=adapter=AMD` / `NVIDIA`):
  the laptop crashed under GPU tests on 2026-11-11.

**Deferred:** `load(url, { mipmaps: true })` (it changes `load`'s cache keys, its textures are
straight alpha, and its silent fallback is its own fail-loud question); chains over array and cube
layers; compressed formats; one staging shared per device (today each premultiplied sRGB source keeps
its own, at level 0's size); dropping the staging of sources that never update; alpha-weighted mips
for straight alpha; HTML-in-Canvas element sources when that API ships (detect then).

## Results

### Design review, 2026-11-12

Documentation only. Compared with the UI-base design's explicit invariants, ownership, staged
exits and evidence gates, without importing its UI-specific scope. Checked the current texture
manager, core exports and GPU registry/harness. Clarified replacement, readiness, cleanup,
submission ordering, no-op/partial chains, colour-space semantics, memory and numeric tests.
Added §§8–9 to close the section-number gap. Runtime modules/tests remain **unbuilt**.

### B3.1 built, 2026-11-12

Built in the worktree (`world-text`, from `eff44ba`) in one day, in three stretches. A first Claude
session wrote both modules and both suites, and was cut off by its usage limit after the GPU suite
first passed. A second wired `test:core`, watched the tests fail (mutations), made the pictures and
wrote the reference. Then an outside review was answered (below), and at the user's word device
loss, a worker, the browser's own refusals, decoded video and the engine were put under test.
**Committed on `world-text` at the user's word; not merged, not pushed.** The two decisions left
open were closed by the user the same day (the end of this section), who then asked for B3.2.

**What exists.** `src/core/MipmapGenerator.ts` and `src/core/SourceTexture.ts`; two `export *` lines
in `src/core/index.ts`; `test/core-textures.test.mjs` (T1–T12, the last file of `npm run test:core`);
`test/textures-gpu/` (`run.js`, its page, `worker.js` and one 75-byte image; the suite `textures` in
`test/gpu/suites.mjs`); `docs/api/core-reference.md` §8. In the shared GPU harness, two additions the
suite needs: a file another origin may embed (`?corp=cross-origin`) and extra Chrome switches
(`NG_CHROME_FLAGS`), in `test/gpu/browser-run.mjs` and `drive-page.mjs`.

**Hosts.** Windows 11, on the charger. Node 24.12.0 with Dawn (`webgpu` 0.6.1) on the AMD Radeon iGPU
(driver 31.0.12002.1002) and on the GeForce GTX 1650 (32.0.15.8183), named by
`NG_DAWN_FLAGS=adapter=AMD` and `adapter=NVIDIA`. Headless Chrome 157.0.8103.39 on the AMD adapter,
its default here, and on the GTX 1650 with `NG_CHROME_FLAGS=--force_high_performance_gpu`. Sizes by
esbuild 0.27.4. The evidence is generated output, ignored by git, on this machine:
`test/textures-gpu/out/` (`out/` below).

| Command | Exit | Result |
|---|---|---|
| `npm run build:lib` | 0 | |
| `npm run test:core` | 0 | T1–T12: 12 of 12 |
| `NG_DAWN_FLAGS=adapter=AMD node test/gpu/run-gpu-tests.mjs --only textures` | 0 | 29 of 29 checks, 0 GPU errors (`out/node-amd/`) |
| the same with `adapter=NVIDIA` | 0 | 29 of 29, 0 GPU errors (`out/node-nvidia/`) |
| `node test/gpu/browser-run.mjs --only textures` | 0 | 45 of 45, 0 GPU errors, nothing NOT RUN (`out/chrome/`) |
| the same with `NG_CHROME_FLAGS=--force_high_performance_gpu` | 0 | 45 of 45, 0 GPU errors, nothing NOT RUN (`out/chrome-nvidia/`) |
| `--only core` on the same four | 0 | 9 of 9 each (`out/core-suite/`) |
| `npm run test:text`, `test:picking`, `test:shadows`, `test:visibility`, `test:physics`, `test:loaders`, `test:agent-kit`, `test:post`, `test:agents` | 0 each | all pass (`out/headless/`); `test:loaders` skips 6, which wait for model files and environment variables, not for this change |

Under Node the sixteen checks that need a canvas, an image, a video or a worker (TG6–TG8, TG12) are
**not run**: Dawn there has the copy and nothing to hand it. They run in Chrome only. Of the 18 built
entries, only `dist/index.js` differs between a build with the two export lines and one without
(`out/mutations/dist-compare.txt`).

**The outside review, 2026-11-12.** The user's: two mid findings, one mid gap in validation, two low,
none high. Each was checked against the document and the code, and each held.
1. *TG2's gate left the whole chain without a bound.* Added: the whole-chain gate in 8 bits and in
   `rgba16float`, and the exact gate (§10.2). Faults made on purpose show which gate finds what
   (§10.2's second table).
2. *No one statement of what decides TG2.* §10.2 is that statement. The earlier wordings are its
   history, and approval is said apart from execution.
3. *The browser's refusals were held against a mock only.* Three checks in Chrome (below). They
   found a fault: Chrome refuses a video that has no frame yet as an `OperationError`, and that name
   was given no way out. Fixed in `SourceTexture`, and T10 holds it.
4. *§2's sampler example hid two of the three filters.* Spelled out.
5. *T9 said its ceiling is "set from the built number".* Reworded: sizes are measured and recorded,
   and the lines stay proposals until they are approved.

**B3.1a, before the pass was written.** Chrome copies a canvas filled with `rgba(255, 0, 0, 0.5)` into
`rgba8unorm-srgb` as `(128, 0, 0, 128)` with `premultipliedAlpha: true`, and as `(255, 0, 0, 128)`
without. §3's external fact holds, so §5 stands. The same bytes come from an `OffscreenCanvas`, an
`ImageBitmap` of the canvas and `ImageData`, and into `rgba8unorm`. At 2% alpha,
`rgba(200, 100, 50, 0.02)` copies straight as `(204, 102, 51, 5)` and premultiplied as `(4, 2, 1, 5)`:
§5's precision note, measured.

**TG6, corrected.** Through `SourceTexture` the same canvas reads `(188, 0, 0, 128)` at level 0 and at
the 1 × 1 level. Red ÷ alpha is within 0.18% of 1 over the 5,461 texels of its 7 levels (the direct
copy: 57% low).
- A disc with an antialiased rim (176 partly covered texels): level 0 is within 1 byte of its straight
  colour times alpha in linear light, and each level within 1 byte of the area average of the one above.
- All six kinds of source upload (a canvas, an `OffscreenCanvas`, an `ImageBitmap`, `ImageData`, an
  image, a `VideoFrame`), and a closed frame is refused by name.
- A playing video (a canvas's capture stream) uploads at its 64 × 32 beside a layout width of 300, and
  `update()` brought its next frame to the 1 × 1 level.
- A video the browser decodes (VP8, from a 1,369-byte WebM it recorded, through MediaSource) uploads
  at 64 × 32 as `(254, 0, 0, 255)`. A `VideoFrame` out of a `VideoDecoder` (I420, BT.709) uploads as
  `(255, 1, 0, 255)`.
- The plans without a staging texture read what their copy gives at every level: `(128, 0, 0, 128)`
  with `sRGB: false`, `(255, 0, 0, 128)` with `premultipliedAlpha: false`.

**What the browser refuses (TG6, TG8), from Chrome itself.**
- An image from the test server's other loopback name, loaded without CORS:
  `SourceTexture 'elsewhere': the copy was refused — SecurityError: Failed to execute
  'copyExternalImageToTexture' on 'GPUQueue': The external image is tainted by cross-origin data.
  The source is not origin-clean: serve it with CORS and set crossOrigin before loading it.` Its
  `cause` is Chrome's `SecurityError`. The same file from the page's own origin uploads.
- A video held at `readyState` 1, with its size and no frame (the 143 bytes of the recorded file
  before its first Cluster, through MediaSource): `… the copy was refused — OperationError: … Failed
  to import texture from video element that doesn't have back resource.`, then the unready-source
  guidance. Its `cause` is Chrome's `OperationError`.
- A replacement the browser refuses leaves the 1 × 1 level as it was. `update()` then uploads the
  original canvas, repainted meanwhile, and a replacement the browser accepts follows it.

**A lost device (TG11), both hosts.** After `device.destroy()`, `chain.generate()`, `chain.encode()`,
`createChain()`, `generate(texture)` and, in Chrome, `update()`, the constructor and `destroy()` all
return: no exception, and no error event. A new device has its own generator, which compiled one
module and one pipeline for its first chain, and `[255, 0, 0]` mips to 85 on it; in Chrome a
`SourceTexture` over the same canvas reads it again. The loss is the one an application can cause;
a driver's reset or a crash of the GPU process was not provoked.

**A worker (TG12), Chrome.** In a `DedicatedWorkerGlobalScope` with no document: `SourceTexture` over
an `OffscreenCanvas`, an `ImageBitmap`, `ImageData` and a `VideoFrame` reads `(188, 0, 0, 128)` at
level 0 and at the last level; `update()` after repainting reads the new colour; a plain object is
refused as `Object is not a source`; a chain mips `[255, 0, 0]` to 85; the worker's device raised no
error. The worker is handed the entry with its `gl-matrix` import resolved (§3).

**Through the engine (TG13), both hosts.** The engine's device, a sampler from
`engine.textureManager.getSampler` with three linear filters and anisotropy 8, a batch blended
`one` / `one-minus-src-alpha`, `engine.createTextureBindGroup`, `engine.render`: half red over grey
reads `(192, 64, 64, 255)`, as on paper, and the transparent texel `(128, 128, 128, 255)`. After the
card changes and is brought up to date, the next render shows it with the bind group untouched.
`engine.destroy()` and then the card's raise nothing. One thing the first attempt met: a card drawn
at the backdrop's own depth fails the default depth test and draws nothing.

**TG2 (§10.2), and where the GPUs round.** Five sizes in both 8-bit formats, three in `rgba16float`;
the worst over every level and size. Chrome and Node gave the same numbers on each adapter.

| | AMD (Node and Chrome) | NVIDIA (Node and Chrome) |
|---|---|---|
| One pass: each level against the oracle's average of the level above (**gated:** 1 byte) | 1 byte | 1 byte |
| Whole chain, `rgba8unorm`: nearest its bound, and farthest anywhere (**gated:** `i` bytes at level `i`) | 0.62 of 1, at level 1; 1.20 bytes | 0.55 of 1, at level 1; 1.15 bytes |
| Whole chain, `-srgb`, in light (**gated:** `i × 2.27/255`) | 1.32 of 2.27, at level 1; 1.38/255 | 1.36 of 2.27, at level 1; 1.47/255 |
| Weights, `rgba16float`: one pass (**gated:** 0.0005) | 0.000488 | 0.000488 |
| Whole chain, `rgba16float`: nearest its bound, and farthest anywhere (**gated:** `i × 0.0005`) | 0.000486 of 0.0005, at level 1; 0.00152 | 0.000486 of 0.0005, at level 1; 0.00148 |
| Exact: values that differ, at any level (**gated:** none) | none | none |
| Not gated: distance from the unrounded average of the level above, `rgba8unorm` / `-srgb` | 0.617 / 0.735 byte | 0.557 / 0.775 byte |
| Not gated: a second chain alongside from level 0, `rgba8unorm` / `-srgb` | 2 bytes / 2.17/255 decoded | 2 bytes / 2.02/255 decoded |
| Not gated: drift of a level's mean from level 0's | 1.15/255 | 1.15/255 |
| The fraction at which a stored byte steps from `k` to `k + 1`, in `rgba8unorm` | 0.500 to 0.621 | 0.501 to 0.563 |
| The same in `rgba8unorm-srgb` | 0.453 to 0.571 | 0.403 to 0.546 |

Exact rounding would step at 0.500 for every `k`; the suite sweeps ten values of `k` in steps of
0.001 and prints each.

**The other gates.** TG1, TG3 (188 and 128), TG4 (85 for the row and for the column; `[102, 0]` then
51; `[36, 73, 0]`), TG5 (`(188, 0, 0, 128)`, and `(150, 118, 118, 128)` at the chain's 1 × 1 level),
all ten formats, TG7, TG8 (`update()` created `{"createCommandEncoder":1}`), TG9, TG10 and I3 pass on
every host that runs them.

**Sizes (T9), min+gzip.** `NullGraph` alone is 6,067 B with the two export lines and without them, and
its unminified code is the same text. The whole core entry grows from §3's 6,522 B to 9,075 B.
`SourceTexture` with its generator is 3,056 B. `MipmapGenerator` alone, with `MipChain`, `MIP_FORMATS`
and `mipLevelCountFor`, is 1,826 B. The test's lines are 3,150 B and 1,900 B: **approved by the user
on 2026-11-12** (§13.1), and budgets since.

**Cost (§9.1).** The default plan (staging, premultiply pass, full chain) in `rgba8unorm-srgb`, in
milliseconds. The first figure of each pair is the time the calls take to return, the second the time
until the queue reports the work done. "Warm" is the mean of 10 runs queued together.

| Size | Levels | Logical bytes, texture + staging | Node/AMD: first; warm | Node/NVIDIA: first; warm | Chrome/AMD: first; warm | Chrome/NVIDIA: first; warm |
|---|---|---|---|---|---|---|
| 256 × 256 | 9 | 349,524 + 262,144 | 61.7, 62.2; 0.70, 0.73 | 60.6, 60.7; 0.64, 0.65 | 0.29, 9.0; 0.09, 0.82 | 0.27, 10.6; 0.05, 1.42 |
| 1920 × 1080 | 11 | 11,058,620 + 8,294,400 | 3.7, 6.5; 0.74, 0.82 | 4.4, 6.6; 0.60, 0.63 | 0.18, 11.3; 0.07, 1.01 | 0.21, 18.4; 0.10, 1.79 |
| 2047 × 3 | 11 | 32,708 + 24,564 | 1.1, 2.3; 0.55, 0.57 | 1.0, 2.0; 0.58, 0.59 | 0.21, 5.2; 0.06, 1.07 | 0.18, 3.5; 0.08, 0.78 |

These are the last run's figures, the ones in `out/`. Across the day's runs each warm figure moved by
up to 0.2 ms, and Chrome's first "done" between 5 and 18 ms.

The first plan on a device pays for its two pipelines, and the 256 × 256 row ran first: about 60 ms of
the caller's time under Node/Dawn, where a compile holds the thread, and none of it in Chrome, which
compiles in its GPU process. In Chrome, `SourceTexture` over a canvas, the copy included: on the AMD
adapter the constructor returns in 0.29 to 0.37 ms (done in 8 to 15 ms) and `update()` in 0.08 to
0.11 ms (done in 1.5 to 1.7 ms); on the GTX 1650, 0.35 to 0.39 ms (done in 8 to 19 ms) and 0.08 to
0.10 ms (done in 1.9 to 4.7 ms, the 1920 × 1080 canvas the slowest). One machine, and no ceiling is
drawn from these.

**The pictures (§10.1).** `out/node-amd/textures-card.png` and `out/node-nvidia/textures-card.png` (a
card painted on the CPU), and `out/chrome-card/textures-card.png` (a real 2D canvas with text;
`page.png` is the page as shown). Each is 1280 × 720: above, the card from the front at 5.4 times
minification; below, 19° off its plane. Left, `SourceTexture`'s chain with anisotropy 8; right, one
level premultiplied by the copy. Looked at, enlarged:
- left: the glow fades into the sky, the panel is white, and the fine print and the grating are even
  greys (in Chrome, soft but whole text);
- right: a dark ring where the glow should be, a greyer panel, dark rims on the white shapes, and fine
  print and grating aliased into moiré (in Chrome, broken text).

A still shows the aliasing, not how it moves: no motion was recorded.

**Mutations.** 74 deliberate faults: 38 in the generator, 35 in `SourceTexture`, and one in the
engine's imports, for T9. Each was applied to a scratch copy of the worktree, built with `build.js`
and run (`out/mutations/`: the runner, its reports, and which checks each fault failed).
- Headless catches 64. The ten it cannot see are faults in the two shaders, and all ten fail the GPU
  suite. On Node/AMD, 18 of the 18 run there are caught; in Chrome, 12 of 12.
- Four of the ten are a small error in every pass, the outside review's concern: §10.2 has what each
  gate made of them.
- One fault first passed everything: a format dropped from `MIP_FORMATS`. T11 now pins the list.
- 55 of the 57 checks were seen failing. The other two are TG6's measurements of the browser's own copy, which no fault in the library can reach.
- Every caught fault exits non-zero (§13.2 of the principles).

**Where the build differs from the text above.**
- `MipmapGenerator.createPremultiplyChain(texture, staging)` exists, marked `@internal`, and is not in
  §2. It is `SourceTexture`'s plan, and what lets both hosts test the premultiply pass (TG5, TG10,
  TG13) where Node has no canvas.
- §11's messages keep their context and remedy in other words: the unready-source message also covers
  a closed bitmap or frame, and a layered texture reads `'cube' is 2d with 6 layer(s)`.
- TG2 is decided by §10.2, not by the table's first row.
- Checks beyond the first §10: listed there under "Added at the build".

**Not run.** Any browser but Chrome. A driver's reset or a crash of the GPU process (TG11's loss is
`device.destroy()`). A video from a file on disk or over the network, and a hardware decoder's
frames: the decoded video is a VP8 WebM the browser recorded, and the decoded frame was I420. A
wide-gamut or HDR source (not a v1 contract). A shared or a service worker. Suites whose built
entries are byte-identical were not re-run beyond those in the table (`test:film`,
`test:environment`, `test:inference` among them).

**Decided by the user, 2026-11-12** ("yes i accept both of recommendations and u can proceed with
implementation of B3.2").
1. The size lines are 3,150 B and 1,900 B. No time ceiling is set: the measurements above are the
   baseline, and correctness and I3 are the hard gates.
2. §10.2's criteria stand as written.

**Open, the user's.** Merging `world-text`.
