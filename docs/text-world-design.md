# World-Space Text — Design (B3.2)

**Module:** `null-graph/text` · **Status:** designed 2026-11-11, reviewed 2026-11-12, **built, measured, reviewed and closed 2026-11-12: the user made the four decisions, the cull was changed for the fourth and measured on the four pairs** (Results, "Closed") · **Asked:** 2026-11-11 (the user, for in-scene
UI) · **Companion:** [`texture-sources-design.md`](./texture-sources-design.md) (B3.1) · **Parent:**
[`text-labels-design.md`](./text-labels-design.md), whose Deferred list names "world-size (non-pixel)
labels" (§13)

## 1. Purpose

Text that lives **in** the world: printed on a sign, a plaque, a panel or a card at a size in world
units, foreshortened by perspective, passing behind a branch where the branch is in front of it —
or, as a world-size billboard, always facing the camera but still shrinking with distance. The same
fonts, layout and one-draw-call scale as the screen-space labels.

**Most important pre-existing fact:** the screen-space labels depth-test **at their anchor**: the
draw puts every corner of a label at the anchor's clip depth (`textShaders.ts:150`, `o.position =
vec4(ndc * clip.w, clip.z, clip.w)`) and keeps its distance-to-pixel ratio constant per label
(`textShaders.ts:154`, `pxRange`). That is right for a constant-pixel label and wrong for text on a
plane, whose depth and pixel scale change across the glyph. World text needs per-fragment depth
and a per-fragment `pxRange`.

**Non-goals (v1):**
- UI layout in WebGPU (boxes, flow, rich text with mixed fonts in one run). A card is several labels
  — a title, a paragraph, a caption — placed by the application; one atlas per system, as today.
- Shaping, bidi, ligatures (as the parent design).
- Text on curves; cylindrical billboards (rotation about one axis only); double-sided plane labels.
- Mipmapped distance fields (they distort when filtered); minification is handled by `minPixels`.

**Principles:** the parent's — draw calls do not scale with label count; the frame path allocates
nothing; labels are flat records a Worker can fill; baseline core WebGPU; fail loud — plus: the
screen-space system's behaviour and generated WGSL do not change (fingerprints pinned, WT8).

## 2. Architecture

```
app / worker:  layoutText(atlas, text, …)  or  worldText.setLabel(i, { text, position, right, up, size, … })
per frame:     worldText.upload()                                              (dirty ranges only)
engine.render([ ...worldText.getComputeStages(), scenePass(… world text batch after the opaque scene …) ])

 glyphs ─┐      ┌─────────── cull (compute, one thread per glyph) ───────────┐     ┌─ draw (1 indirect) ─┐
 labels ─┼────▶ │ hidden? too far? back-facing plane? the glyph quad's sphere  │ ──▶ │ world-space quad,    │
 follow ─┘      │ outside the frustum? smaller on screen than minPixels?       │     │ per-fragment depth,  │
                └──────────────────────────────────── append ────────────────┘     │ pxRange from fwidth  │
                                                                                    └──────────────────────┘
```

Both systems sit on one internal store (`labelStore.ts`): label and glyph records, glyph ranges,
dirty ranges, `setRawData`, the follow buffer. `TextSystem` keeps its public members and messages;
`WorldTextSystem` adds its record and shaders.

**API (as designed):**

```ts
export interface WorldTextSystemOptions {
    maxLabels: number; maxGlyphs: number;
    follow?: { buffer: GPUBuffer; strideFloats: number; positionOffset: number };  // as TextSystem
    depthTest?: boolean;      // default true: each fragment against the scene's depth
    maxDistance?: number;     // anchor distance, world units; default: no limit
    minPixels?: number;       // cull glyphs whose em is smaller on screen; default 0 (draw all)
    camera?: GPUBuffer;       // default: the engine's
}
export interface WorldLabelOptions extends LayoutOptions {
    text: string;
    position?: [number, number, number];   // anchor, or the offset when following
    follow?: number;
    size?: number;                         // em height, world units; default 0.25
    facing?: 'plane' | 'camera';           // default 'plane'
    right?: [number, number, number];      // default [1, 0, 0]
    up?: [number, number, number];         // default [0, 1, 0]
    color?: RGBA;
    halo?: { color: RGBA; width: number }; // width in em
    lift?: number;                         // along right × up; default 0
    hidden?: boolean;
}
export class WorldTextSystem {   // same shape as TextSystem
    setLabel(i, o: WorldLabelOptions); setLabelPosition(i, x, y, z); setLabelOrientation(i, right, up);
    setLabelHidden(i, hidden); setRawData(labels, glyphs, glyphCount); upload();
    createDrawBatch(pass, { targetFormat? }); getComputeStages(); destroy();
}
export const WORLD_LABEL_FLOATS = 16, WORLD_TEXT_PARAMS_FLOATS = 12, WORLD_LABEL_FLAG_CAMERA = 2;
export function buildWorldTextCullWGSL(): string;
export function buildWorldTextDrawWGSL(type: DistanceType): string;
```

## 3. Integration facts (verified against this repository, 2026-11-11; the lines this phase moved re-pointed to the built tree, 2026-11-12)

| Fact | Where | Consequence |
|---|---|---|
| Screen labels put every corner at the anchor's depth | `textShaders.ts:150` | world text computes each corner's own clip position |
| Screen labels keep `pxRange` constant per label, so need no derivatives | `textShaders.ts:154` | world text derives it per fragment from `fwidth(uv)`, so its sample and derivatives come before any branch |
| The glyph record (16 B) and the layout are pure and shared | `layout.ts:7-13` | world labels reuse `layoutText` and the glyph record unchanged |
| The atlas exposes `type`, `distanceRange`, `emSize`, `view`, `sampler`, `tableBuffer` | `FontAtlas.ts:139-154` | one atlas serves both systems |
| The atlas is one level, sampled linearly | `FontAtlas.ts:179-187` | text far smaller than it was rasterised cannot be filtered: `minPixels` culls it, and `pxRange ≥ 1` keeps what is drawn solid (corrected 2026-11-12: this row said it "blurs rather than aliases"; see §6 and Results) |
| Cull pattern: thread per glyph, `atomicAdd` on `drawArgs[1]`, args pre-cleared, one `drawIndexedIndirect` | `textShaders.ts:108`, `labelStore.ts:247-253` (the stage both systems now share), `RenderPipeline.ts:153` | the same pattern, a different test |
| An indirect batch can read an external source buffer | `BatchManager.createBatch`'s `config.sharedSourceBuffer` branch (line 154 here and at `eff44ba`; 227 in the main checkout's uncommitted 1.2.1 tree) | the draw reads the glyph buffer in place |
| The camera block carries `invView` and `proj` | `visibilityShaders.ts:16-31` (`CAMERA_STRUCT_WGSL`) | camera-facing labels take the camera's axes from `invView`; the pixel test uses `proj[1][1]` |
| The text design deferred world-size labels | `text-labels-design.md:140` and `docs/api/text.md:110`, as they stood at `eff44ba`; both now say where the item went (`:140-142`, `:191-192`) | this design is that item |
| Text pipelines are standalone (not material shaders) | `labelStore.ts:221-245` (`TextSystem.ts:266-295` at `eff44ba`) | no entry in the bind-group budget (`lighting-ibl-design.md` §4.4) |

## 4. Data model

**World label record** (64 B, `WORLD_LABEL_FLOATS = 16`):

| Offset | Field | Type | Meaning |
|---|---|---|---|
| 0 | `pos` | vec3 f32 | anchor — or, when following, an offset added to the followed position |
| 12 | `size` | f32 | em height in world units |
| 16 | `right` | vec3 f32 | the text's +x (unit; orthonormal with `up`) |
| 28 | `color` | u32 | RGBA8, unpremultiplied |
| 32 | `up` | vec3 f32 | the text's +y (unit) |
| 44 | `halo` | u32 | RGBA8 |
| 48 | `haloEm` | f32 | halo width, em |
| 52 | `follow` | u32 | index into the follow buffer, or `0xFFFFFFFF` |
| 56 | `flags` | u32 | bit 0 hidden, bit 1 faces the camera |
| 60 | `lift` | f32 | offset along the normal `right × up`, world units |

**Params** (48 B, `WORLD_TEXT_PARAMS_FLOATS = 12`): `viewport.xy, distanceRange, emSize, maxDistance,
glyphCount (u32), followStride (u32), followOffset (u32), minPixels, _pad × 3`.

**Glyph record** (16 B) and **atlas glyph** (32 B): the parent's, unchanged.

## 5. Placement

A glyph corner `c` (em, from the atlas plane, `pen` applied) lands at

`world = anchor + (right · c.x + up · c.y) · size + normal · lift`, with `normal = right × up`.

- **`facing: 'plane'`** (the default): `right` and `up` are the record's. The CPU normalizes `right`
  and orthogonalizes `up` against it (Gram–Schmidt) when the label is set, so the shader never does.
  The defaults (`[1,0,0]`, `[0,1,0]`) lay text in the XY plane, readable from +Z.
- **`facing: 'camera'`**: `right = invView[0].xyz`, `up = invView[1].xyz` — the camera's own axes, a
  spherical billboard of fixed world size.
- **`lift`** prints text on a surface without depth fighting: a few millimetres toward the viewer.

## 6. The cull

One thread per glyph record: skip `GLYPH_NONE`, hidden labels, anchors beyond `maxDistance`, and
plane labels seen from behind (`dot(normal, eye − anchor) ≤ 0`). Then the glyph quad's bounding
sphere (centre of its two corners, radius half their distance) against the six frustum planes taken
from `viewProj`'s rows (WebGPU's depth range `0 ≤ z ≤ w`), and the most an em can measure on
screen at the sphere's centre, however the glyph is turned, against `minPixels`. Facing the camera
that is `size · proj[1][1] · viewport.y / (2 w)`. A perspective projection stretches what is turned
toward the eye away from the view's axis, by the eye's distance over `w` (1/cos of the angle off the
axis), so the test multiplies by that: with `lean` the centre's sideways place in view space,
`(proj[2].xy · w − clip.xy · proj[2].w) / (proj[0][0], proj[1][1])`, the stretch is
`length(lean, w) / |w|`. It is 1 on the axis, and 1 everywhere for an orthographic camera, whose
`lean` is nothing. (Changed 2026-11-12 at the user's word, Results item 12: as first built the test
had no stretch, and could drop a plane glyph near the view's edge while its em was still over
`minPixels`.) A sphere whose centre has `w ≤ 0` crosses the camera plane and is never culled by
size: the two sides are compared multiplied through by `w · |w|`,
`size · proj[1][1] · viewport.y · length(lean, w) < minPixels · 2 · w · |w|`, which is never true
there. Survivors append.

Hidden, too far and seen from behind are decided once for a label, at its anchor; the frustum and
the size, for each glyph. The side a plane label is seen from is taken at the anchor's plane, not at
the lifted one: an eye closer to the surface than `lift` is behind the text and is still shown it
(mirrored). That is an eye inside the gap `lift` opens, a few millimetres.

**Safe directions:**

| Approximation | Direction | Why |
|---|---|---|
| A sphere around each glyph quad | draws a glyph just outside the frustum | a sphere encloses the quad: nothing visible is dropped |
| `minPixels` (default 0) | drop only when asked | dropping illegible text is a choice; its default draws everything |
| The em measured as the largest it can be at its place in the view, however the glyph is turned | keeps a glyph that is foreshortened, and a camera-facing one away from the axis whose em is up to 1/cos α under `minPixels` (about 1.55 in the corner of a 16:9 view 60° high) | no glyph is dropped while its em on screen is `minPixels` or more. History: the first row here said the camera-facing height "culls less"; the review of 2026-11-12 found that false away from the axis (Results item 12), and the cull was changed the same day. WX3 pins the inverted version: a plane label facing the eye near the view's edge, its em 9 px by projection and 7.2 px as the old test measured it, must be drawn under `minPixels: 8` |
| `w ≤ 0` never culled by size | keeps a glyph straddling the camera plane | there the formula's sign flips and would drop text in front of the camera |
| Back-facing plane labels culled | drops text seen from behind | text is printed on one side; drawn from behind it would read mirrored, which is a wrong image, not a conservative one |
| `pxRange` held at ≥ 1 | keeps minified text solid | under one pixel of range the formula would fade a glyph into its quad (its middle 75% covered and its whole quad 25%, at half a pixel of range); held at 1 the glyph keeps its ink and loses its antialiasing. Corrected 2026-11-12: this row said "blurs minified text: blur rather than sparkle", which is not what the clamp does (WX8 measures it) |

## 7. The draw

Vertex pulling over the parent's quad (`[0,1,2, 2,1,3]`): each corner's world position as §5, then
`viewProj`. Fragment: sample the atlas first, then

`pxRange = max(½ · dot(distanceRange / atlasSize, 1 / fwidth(uv)), 1)` — the screen pixels the
field's range spans, from how fast `uv` changes on screen (the msdfgen formula) — so, facing the
camera, the edge stays one pixel wide at any distance. (Corrected 2026-11-12: this said "at any
distance and angle". The formula gives one range for both directions of the text, so at an angle an
edge is sharper across the foreshortened direction and softer along the other; Results has the
measurements.) The halo converts from em: `haloPx = min(haloEm · pxRange ·
emSize / distanceRange, ½ pxRange − ½)`. Coverage and the premultiplied output are the parent's, from
one shared WGSL fragment (`textCoverageWGSL`), byte for byte what `TextSystem` generates today.

What that `min` means for a halo in the world (added 2026-11-12, from the formula; Results item 13):
the field lets a halo reach half its range less half a pixel, which in em is
`distanceRange / (2 · emSize) · (1 − 1 / pxRange)`. The parent's labels have one `pxRange` for
life. Here it falls as the text recedes, so a halo keeps its width in em only while the text is
large enough, then thins, and is gone where `pxRange` reaches 1 (the same em that loses its
antialiasing). With `fromCanvas`'s defaults (an em of 48 atlas pixels, a range of 8), a halo of
0.05 em is whole while the em is 15 px or more on screen, and none is drawn under 6 px.

Depth: the quad's own, per fragment; `less-equal` with `depthTest`, `always` without; never written.
Draw it after the opaque scene, in the same pass.

## 8. Ownership and lifetime

Added 2026-11-12 by the review of this document, from the code as built (`labelStore.ts`); it
closes the gap the section numbers had, as B3.1's review did for its design.

| Resource | Owner | Released |
|---|---|---|
| Label, glyph and params buffers; the quad's index buffer; the 16-byte buffer bound when nothing is followed | the system | `destroy()` |
| The batch: its list of visible glyphs (4 B per glyph of capacity) and its 20 bytes of draw arguments | the engine, made by `createBatch` | `destroy()` takes the batch out of its pass and the engine releases its buffers (WT10) |
| The cull stage | the application's render sequence | `destroy()` cannot reach it: drop `getComputeStages()` from the sequence, or each frame still encodes it over destroyed buffers. The engine keeps the stage, its pipeline and its bind group in its own list until the engine's `destroy()` (`NullGraph.ts:156-160`, `:133`) |
| The atlas, a follow buffer, a `camera` buffer | whoever made them | never here (WT10 holds the follow buffer; `destroy()` names neither of the others) |

- `destroy()` twice is harmless (WT10). Nothing guards a call after it: the class keeps no
  "destroyed" state, a later `upload()` writes to destroyed buffers, and it is the device that
  reports it, not this class.
- **Refused at the call:** §11. A refused `setLabel` writes nothing (WT9).
- **Not checked**, among others (read in the code, 2026-11-12): a `position`, `lift`,
  `halo.width` or `maxDistance` that is not a number, and the numbers given to `setLabelPosition`;
  a `follow` that is negative, fractional or past the end of the follow buffer (−1 wraps to
  "follows nothing"; Results item 10 says what a device reads past the end); the records given to
  `setRawData`, which are used as they are, so `right` and `up` must already be perpendicular
  unit vectors and each glyph's label index a real one; and a setter's index that is inside
  `maxLabels` and past the end of a shorter adopted array.
- A lost device was not run for this system (Results, "Not run"). B3.1 measured, for its own
  classes, that creating, encoding and submitting on a lost device do nothing and raise no error
  (its §8); that `upload()`'s `writeBuffer` behaves the same is inferred here, not measured.
  Recreate the system on the new device.

## 9. Cost and limits

Added 2026-11-12 by the same review.

- **Per frame:** one cull dispatch of ⌈`glyphCount` / 64⌉ workgroups and one `drawIndexedIndirect`.
  `glyphCount` is the allocator's high-water mark, not the number drawn: the glyphs of hidden
  labels, and ranges a label gave up when its text grew, are still visited, and dropped.
- **Glyph ranges are never compacted.** A label whose text outgrows its range takes a new one at
  the end and the old one stays counted. `setLabel` refuses when no room is left (§11);
  `setRawData` starts over.
- **CPU:** `upload()` with nothing dirty writes nothing and constructs no typed array (WT7), and
  the setters (`setLabelPosition`, `setLabelOrientation`, `setLabelHidden`) construct none (WT3):
  a label may be moved or turned every frame. What those two tests count is typed arrays. By
  reading, not by measurement: the `upload()` after a change makes one two-element array per dirty
  range (`labelStore.ts:185-192`), and the cull's `dispatchCount` one three-element array a frame
  (`labelStore.ts:250`), both as the parent's did at `eff44ba`. So §1's "the frame path allocates
  nothing" holds for typed arrays and buffers, and is not shown for those small arrays. `setLabel`
  lays text out and allocates its scratch: not for every frame.
- **Glyph ranges are given back** (1.3.2): a label that outgrows its range returns it, and the ranges
  are packed when the free space is in pieces, so `maxGlyphs` bounds the sum of each label's longest
  text. [`text-glyph-ranges-design.md`](./text-glyph-ranges-design.md), Axion's NG-27.
- **A ceiling nothing checks.** The dispatch is one-dimensional, so a device's
  `maxComputeWorkgroupsPerDimension` (65,535 by default) allows 4,194,240 glyphs. `maxGlyphs` is
  not held to it (`labelStore.ts:91-96`); the engine leaves that to the caller (`types.ts:232-236`).
  The most world glyphs run on a device is 200,000 (the screen labels' X8: 600,000).
- **Memory**, by capacity: on the GPU 20 B per glyph (its record and its slot in the visible list)
  and 64 B per label; on the CPU 16 B per glyph and 76 B per label (the record and its range).
- **Measured:** 200,000 glyphs, one draw, 1.2 to 5.1 ms a frame on this machine (Results, WX10). No
  ceiling is drawn from one machine.
- **`minPixels` is in pixels of the engine's canvas** (`labelStore.ts:194`: the params carry
  `engine.width` and `engine.height`), whatever the size of the target the batch's pass draws into.
  In a pass that renders to a texture of another height, scale `minPixels` by canvas height over
  target height. Nothing else in the world system reads the viewport.
- **Projections.** The size test reads `proj[0][0]`, `proj[1][1]`, `proj[2]` and the clip position.
  For an orthographic camera (`w` = 1, `proj[2].xyw` = 0) it is the em's height in pixels with no
  stretch, by the algebra; only a perspective camera has been run on a device (Results, "Not run").
  It takes pixels to be square: the projection's aspect is the target's.
- **Order.** After the opaque scene, in its pass (§7). Among the glyphs of one system the order is
  whatever the cull's threads finished in (`docs/api/text.md` §6): overlapping translucent labels
  of one system blend in no fixed order.

## 10. Test suite

**Headless** (`test/text-world.test.mjs`, in `npm run test:text`, an adopted mock device):

| ID | Checks |
|---|---|
| WT1 | `setLabel` writes the 64-byte record at §4's offsets; colour R in the low byte; `facing: 'camera'` sets bit 1 |
| WT2 | orientation: `right` normalized, `up` orthogonalized then normalized; `[1,0,0]`/`[0,2,1]` → up `[0,0.894,0.447]` |
| WT3 | `setLabelOrientation` / `setLabelPosition` / `setLabelHidden` touch only the record (no layout, no glyph writes) |
| WT4 | the shared store: S2's scenario (reuse in place, clear the tail, grow at the end) on a world system |
| WT5 | WGSL: entry points; every binding used; no backtick; the decode per atlas type; `textureSample` and `fwidth` before the first `if`, `switch`, loop or `discard` in `fs_main` (WGSL's uniformity rule: a device rejects the alternative, the headless parser does not check it); the follow buffer read only inside the test for a label that follows something (added 2026-11-12: on Direct3D 12 no device check can see that test missing, Results item 10) |
| WT6 | `createDrawBatch`: premultiplied blend, `less-equal` / `always`, no depth write, indirect, 6 indices; the cull's 8 and the draw's 7 bindings |
| WT7 | `upload()`: params at §4's offsets; with nothing dirty it writes nothing and constructs no typed array |
| WT8 | `TextSystem` is unchanged: its cull and three draw WGSL fingerprints equal those recorded before B3.2 (`b21f8a89`, `5bfe7db5`, `af055425`, `102250c2`) and the existing text suite passes untouched |
| WT9 | every error of §11, verbatim patterns |
| WT10 | `destroy()` takes the batch out of its pass and releases its buffers; twice is harmless |
| WT11 | size: `TextSystem` + `FontAtlas` alone printed (8,262 B min+gzip at `eff44ba`) and within 2% of it after the shared store; a size line for `WorldTextSystem`; a `TextSystem`-only bundle contains none of the world shaders |

**GPU** (`test/text-world-gpu`, `npm run test:gpu -- --only text-world`, both hosts; synthetic-font
rectangles, expectations from the CPU projection of each corner):

| ID | Checks | Expected |
|---|---|---|
| WX1 | a plane label's glyph lands on its projected world corners | ±1 px |
| WX2 | perspective: one label at 5 m and at 10 m | width ratio 2.0 ±2% (screen labels: 1) |
| WX3 | GPU cull count = CPU mirror | hidden, behind, off-frustum, too far, under `minPixels`, back-facing: exact. Added with item 12: `minPixels` away from the axis, by projection; a centre behind the camera plane never dropped for its size |
| WX4 | per-fragment depth: a label half behind an opaque quad | 50% ±3% visible; `depthTest: false`: 100% |
| WX5 | facing at a 60° orbit | camera-facing width unchanged ±2%; plane width = the CPU projection of its corners ±1 px (about half: perspective makes it not exactly cos 60°) |
| WX6 | `lift` over a coplanar opaque quad | ≥ 99% of the coverage visible |
| WX7 | halo in em at two distances | ring width = `haloEm` × px per em, ±1 px |
| WX8 | antialiasing near and far | edge ramp 1 px ±0.5 |
| WX9 | follow a GPU-written buffer | positions tracked with zero CPU writes |
| WX10 | 200,000 glyphs | exactly one draw; count = CPU expectation |

## 11. Errors

At the call, prefixed `WorldTextSystem:` (the shared store's messages keep each system's own name):

- `label 3 size 0 must be positive (em height in world units).`
- `minPixels -1 must be zero or positive.`
- `label 3's right [0, 0, 0] is not a direction — give the text's +x in the world.` (likewise `up`)
- `label 3's right and up are parallel — give two directions across the text's plane.`
- The parent's, for this system: index outside `[0, maxLabels)`, glyph capacity with counts, `follow`
  without a follow buffer, a follow buffer without `STORAGE`, raw data over capacity, a second
  `createDrawBatch()`, `getComputeStages()` before it. And three the first list left out (added
  2026-11-12; WT9 holds each): `maxLabels` or `maxGlyphs` that is not a positive integer; a follow
  stride and `positionOffset` that leave no room for xyz inside a record; a raw `glyphCount` that
  does not fit the glyph records supplied.

## 12. Engine touchpoints

**None.** Public engine surface only, as the parent (`createBatch`, `createComputeStage`, bind groups,
`sharedSourceBuffer`, `preClearBuffers`). Inside the module, `TextSystem` moves onto the shared store;
its behaviour is pinned by its suites (headless; GPU X1–X9 on both hosts) and WT8.

## 13. Build order

One phase, **B3.2**: the shared store under `TextSystem` (its suites green, WT8), `WorldTextSystem`
and its shaders, the headless suite, the GPU suite on both hosts, the API doc's section, results.

**Wiring notes for the build** (checked 2026-11-11):
- **The store keeps `TextSystem` byte-identical.** Its public fields (`labelsF32`, `labelsU32`,
  `glyphsF32`, `glyphsU32`, `glyphCount`, `labelBuffer`, `glyphBuffer`, `maxLabels`, `maxGlyphs`) stay
  plain fields, declared in the base class, so assignment keeps working; every message keeps its
  `TextSystem:` prefix (the store takes the system's name); buffer labels stay `NullGraph_TextLabels`,
  `NullGraph_TextGlyphs`, `NullGraph_TextParams`, `NullGraph_TextNoFollow` (world:
  `NullGraph_WorldText…`); the constructor's order of checks and allocations does not move.
- **WGSL is shared as TypeScript fragments, not as new WGSL functions**, so `TextSystem`'s generated
  text does not change: the distance decode per type (`fill`, `halo` expressions) and the coverage
  lines, parameterized by the names of `pxRange`, `haloPx` and the colours. The fingerprints to
  hold (sha-256, first 16 hex digits, of `dist/text.js`'s output on `master` `eff44ba`): cull
  `b21f8a892a8d0abb`; draw sdf `5bfe7db555fea98f`, msdf `af055425271efc45`, mtsdf `102250c20917f0fe`.
- The headless suite is `test/text-world.test.mjs`, appended to `package.json`'s `test:text` line; it
  reuses `test/text.test.mjs`'s mock device and `test/gpu/synthetic-font.mjs`. WT11 measures as
  `test/loaders-api.test.mjs` does (esbuild from `src/`, minified, `gl-matrix` external, gzip); the
  whole text entry is 8,460 B today. The GPU suite is one
  line in `test/gpu/suites.mjs` — `{ name: 'text-world', file: 'test/text-world-gpu/run.js', key:
  '__TEXT_WORLD_RESULTS__' }` — modelled on `test/text-gpu/run.js` (its `anchor`/`bbox`/readback
  helpers).
- Update the parent: `text-labels-design.md` §13's Deferred and `docs/api/text.md`'s "Not yet" point
  here; the README's `null-graph/text` row says world-space text.
- Name the WGSL carefully: WGSL reserves many ordinary words (`target`, `filter`, `meta`, …; gotchas),
  and the headless parser does not know them — compile every new module on a device too.

**Deferred:** cylindrical billboards; double-sided plane labels; per-glyph colour and mixed runs
(the parent's rich text); decluttering; picking world labels.

## Results

**Built and measured, 2026-11-12, in two sessions; reviewed in a third, which then made the one
change the user decided on and closed the phase at the user's word ("Closed", at the end).** The session that built it was stopped by a usage limit before its last
runs; a second session made them the same evening. Those runs found three holes in the GPU suite,
each of the same kind (test data too plain to show a fault) and each now closed by a check that was
watched failing: items 9 to 11. A third session reviewed this document against the tree and the
saved evidence, changing no source and no test and running no suite: "Review of this document", and
items 12 to 14. The user then decided item 12 for a change to the cull, and that change, its two
checks and its runs are the same session's: item 12 and "Closed".

**Tree and hosts.** Everything measured before item 12's change is on the sources of `0ae36b0`
(`world-text`). The change touches one file under `src/`, `worldTextShaders.ts` (the cull's last
test and its comment); what was measured after it is said where it is reported. The suites measured are that commit's plus the uncommitted changes to
`test/text-world-gpu/run.js` and `test/text-world.test.mjs` (items 9 to 11). (`dist/index.js` also
reads modified in the working tree: it is the development build, not this work's to commit.) Both
suites end in a non-zero exit when a check fails, and the mutation runs show it: each caught fault
is an exit 1. The machine is B3.1's
(its Results, "Hosts"): Windows 11, Node 24.12.0 with Dawn (`webgpu` 0.6.1), the AMD Radeon iGPU
(driver 31.0.12002.1002) and the GeForce GTX 1650 (32.0.15.8183), adapters named by
`NG_DAWN_FLAGS=adapter=AMD` / `NVIDIA` and, for Chrome, `NG_CHROME_FLAGS=--force_high_performance_gpu`.

**Built.** `labelStore.ts` (internal: the store both systems sit on), `textChunks.ts` (internal: the
coverage lines both draws share, as a TypeScript fragment), `worldTextShaders.ts` and
`WorldTextSystem.ts` (public: the API of §2, as designed). `TextSystem.ts` is now its 48-byte record
and its two shaders, on the store. Headless suite `test/text-world.test.mjs` (WT1–WT11, in
`npm run test:text`); GPU suite `test/text-world-gpu` (31 checks under WX1–WX10: 26 when the first
session stopped, 29 after the second, two more with item 12's change); `docs/api/text.md` §5, whose five TypeScript examples type-check against `dist/`
(strict).

**Measured.**

- Headless: `npm run test:text` passes: the screen labels' suite, untouched, and WT1–WT11. So do the
  fifteen other headless npm suites over the same sources (`test:agents`, `core`, `picking`,
  `shadows`, `visibility`, `physics`, `loaders`, `agent-kit`, `post`, `geometry`, `profiler`,
  `cameras`, `inference`, `environment`, `film`: each exit 0; the loaders' six skipped tests want
  model files and settings this machine does not have).
- `TextSystem`'s generated WGSL is byte for byte what it was: the four fingerprints of §13 (WT8),
  and the same four computed side by side from `master`'s own build and from this one.
- Sizes, min+gzip: `TextSystem` + `FontAtlas` 8,419 B (8,262 B before the store: +157 B, 1.9%; the
  design allows 2%, 8,427 B). `WorldTextSystem` + `FontAtlas` 9,034 B; `WorldTextSystem` alone
  6,094 B; both systems + `FontAtlas` 9,785 B. A bundle of `TextSystem` alone carries none of the
  world shaders. After item 12's change: 9,092 B, 6,153 B and 9,834 B, and `TextSystem` + `FontAtlas`
  still 8,419 B. **The world system's line in WT11, 9,300 B, was approved by the user on 2026-11-12**
  ("Closed"); 9,092 B leaves it 2.2% of room.
- GPU, the final tree, on the four pairs: Node/Dawn (it reports Direct3D 12) and Chrome
  157.0.8103.78 (its file's version; these suites do not print it), each on the AMD integrated
  adapter and on the NVIDIA one, the GTX 1650. No WebGPU error on any.

  | Suite | Node/Dawn AMD | Node/Dawn NVIDIA | Chrome AMD | Chrome NVIDIA |
  |---|---|---|---|---|
  | `text-world` (WX1–WX10) | 29/29 | 29/29 | 29/29 | 29/29 |
  | `text-world` after item 12's change | 31/31 | 31/31 | 31/31 | 31/31 |
  | `text` after it | 9/9 | 9/9 | 10/10 | 10/10 |
  | `text` (X1–X9, the screen labels on the store, untouched) | 9/9 | 9/9 | 10/10 | 10/10 |
  | `agents` (it draws a label with `TextSystem`) | 197/197 | 197/197 | 197/197 | 197/197 |

  `text` has one check more in a browser: X9 draws from an atlas a canvas made. Logs, reports and
  frames: `test/text-world-gpu/out/final/`, and `out/item4/` for the runs after item 12's change
  (not in git). `agents` was not run again after that change: it touches the world cull alone, and
  `TextSystem`'s WGSL is still what WT8 fingerprints.
- A page that draws §5's example with a real font (`test/text-world-gpu/out/demo/`, not in git) ran
  in Chrome on the AMD adapter: 71 glyphs in one draw, no error. Its frame (`shots/demo.png`) shows a
  sign cut, pixel by pixel, by the pillar standing in front of it; text lying on the floor; a name
  facing the camera; text on a panel turned 55°; and the label under `minPixels` not drawn.
- Mutations, on a scratch copy (script and reports: `test/text-world-gpu/out/mutations/`, not in
  git): 107 faults, each one deliberate change to the text module's sources (106 from the first
  session; a dropped follow offset added by the second). **Every one is caught by a suite.**
  - Headless, the final suites, all 107 in one pass: 74 caught (11 of them only after gaps the
    first pass found in the headless suite were closed, and a twelfth, SH36, since WT5 holds it, item 10; the first session's "13" counted two faults
    added at the same time). The 33 others are all in the world shaders' arithmetic, which no
    headless suite can see, and each of the 33 is caught on a device.
  - On a device (Node/Dawn AMD): 64 run, 63 caught. They are the 62 marked for a device and two of
    the store's that only a label other than the first can show. The one not caught cannot be shown
    on Direct3D 12 and is caught headless (item 10).
  - The device pass first left three survivors, one in each third. They are items 9 to 11. Where a
    check was changed (WX9), the faults it had caught were run against it again.
  - Of the two GPU suites' 38 checks under Node (39 in Chrome, with X9), 37 have been seen failing under some fault; X8 (the screen
    labels' one draw call, untouched) has not. Three were seen failing only together with most of
    the suite: WX1's trapezoid, WX4 with `depthTest: false`, WX5's foreshortened plane.
  - The first session's note here read "the first 21 of 68 are caught … 47 are not run yet". It was
    written while that run was still going: the script held 61, and the run ended with a survivor.

**What the device said** (the same on the four pairs unless noted):

| Check | Measured |
|---|---|
| WX2, the same label at 5 and 10 units | 77.95 px and 38.97 px: ratio 2.0000 |
| WX3, the cull against its CPU mirror | 4,000 glyphs: the same list of 266 (297 after item 12's change, which keeps more), each of the six reasons to drop exercised; and one label inside and one outside each of the six planes |
| WX4, a label through a wall | 50.4% visible, cut at the line where they meet; all of it with `depthTest: false` |
| WX5, a 60° orbit | camera-facing: 38.95 px before and after; plane: 38.95 → 22.38 px (57.5%) |
| WX6, `lift` over a surface in the text's plane | lift 0.005 (10 units away, depth 0.1–200): 100%; −0.005: none. With no lift 91.6% on the AMD adapter and 99.8% on the NVIDIA one: each GPU settles the tie its own way. Lift 0.001: 100% on both |
| WX1, the third label of a world system and of a screen system | moved (the plane label turned too), hidden and shown: each time within 1 px of where its corners project, the other four labels where they were |
| WX7, a halo of 0.08 em | 4.16 px at 52 px per em (want 4.16), 8.35 px at 104 px per em (want 8.31) |
| WX7, the layers: a green glyph with a red halo over a blue surface | opaque: (0, 255, 0) in the glyph, (255, 0, 0) in the ring, (0, 0, 64) beyond it. Both colours half transparent: (64, 128, 16), (128, 0, 32), (0, 0, 64). To the byte what fill over halo over surface gives, for a plane label and for a screen label |
| WX8, an edge's ramp, facing the camera | 1.13 px with the em 100 px high, 1.11 px with it 12 px high (§7's formula gives 1.10 for text turned 6° in its plane) |
| WX8, at an angle | turned 60° in front of the camera: 0.71 and 0.89 px across the upright edges, 1.48 and 1.60 px across the level ones. Turned 75° off to the side: 0.85–1.00 and 1.29–1.41 px. Each within about 0.05 px of the formula on that edge (the farthest, 1.604 for 1.554) |
| WX8, an em of 2 px | the pixel at a glyph's middle is fully covered (75% without the clamp) |
| WX9, followed records of five floats, the position inside | a follower is where its record's position and its own offset put it, before and after the GPU moves the record; 9s beside each position are never read |
| WX10, 200,000 glyphs | one draw; the cull keeps the 180,000 not hidden; a frame, submit to idle, in the final runs: 1.2 ms (AMD) and 4.5 ms (NVIDIA) under Node/Dawn, 3.9 and 5.1 ms in Chrome (1.3 and 5.4 ms under Node in the first session's) |
| A read past the end of a storage array (a probe, `test/text-world-gpu/out/probe/`, not in git) | zero, on the four pairs: one float past the end, a thousand past it, and at index `0xFFFFFFFC`. Never the buffer's last float |

**Differences from the design, and corrections to it.**

1. **§7 said the edge stays one pixel wide "at any distance and angle". It does at any distance; at
   an angle it does not**, and cannot with this formula: one range serves both directions of the
   text. Measured above; the sentence is corrected in place, and `docs/api/text.md` says what is
   true. A range for each direction would need the field's gradient (two more atlas samples a
   fragment, or the derivative of the sampled distance, which is noisy when magnified). Not done:
   the user's to ask for.
2. **§3 and §6 said the clamp `pxRange ≥ 1` "blurs minified text". It does the opposite**: it keeps a
   glyph solid where the formula would fade it into its quad, at the cost of antialiasing. Both rows
   are corrected in place; WX8 measures it.
3. **A defect the store inherited, fixed for both systems.** `setLabel` with text that needed a new
   range cleared the label's old glyphs before finding there was no room: the call threw and the
   label was left empty. The room is now checked first, and a refused label keeps its text (WT4,
   WT9). **This changes `TextSystem` on that error path: for the user to acknowledge.**
4. §6's rule for `w ≤ 0` needs no test of its own: compared multiplied through by `w`, the size test
   is never true there. The guard first written was dead code and was removed.
5. The test font's five glyphs are symmetric about both axes, so no check could tell text drawn
   mirrored or upside down, in either system. `test/gpu/synthetic-font.mjs` takes `extra: true` for
   an L; the default font is byte for byte what it was (compared by digest). WX1 holds the world
   system and, beside it, a screen label to it.
6. Checks beyond §10's lists: the L; the three atlas types with the MSDFs' red channel emptied; the
   setters and a label set again with shorter text, on a device; `minPixels` measured in projected
   pixels; the six planes one at a time; a camera-facing label anchored behind the eye; the `camera`
   option; a halo wider than the field; the ramp against the formula, edge by edge. And, from the
   device mutation pass: the layers of fill, halo and scene (item 9); followed records with the
   position inside them (item 10); a label that is not its system's first (item 11).
7. The store allocates the params' two views in its constructor body, where `TextSystem` had field
   initialisers. Nothing observes it; the order of its checks and of its GPU buffers is unchanged.
8. §3's line numbers were those of `eff44ba`, and this phase moved what four rows point at. The
   review of 2026-11-12 re-pointed them, in §1 and §3, to the built tree: the screen draw's position
   and range are `textShaders.ts:150` and `:154`; the batch, the cull stage and its pre-cleared
   arguments are in `labelStore.ts:217-262`. The other rows' lines did not move.
9. **No check on a device held the halo behind the fill.** The device mutation pass put the fault
   `h = hc.a · ha` for `hc.a · ha · (1 − f)` into the lines both draws share, and both GPU suites
   passed (WT8's fingerprints caught it headless: they hold the screen draw's text, and say nothing
   of what it draws). Every halo check, here and in `test/text-gpu` (X6), drew white text with a red
   halo, and white already holds all the red a halo could add: over the fill or under it, the bytes
   are the same. Dark text with a light halo would vanish into it. Two checks added under WX7: a
   green glyph with a red halo over a blue surface, opaque and with both colours half transparent,
   on a plane and as a screen label, each channel against plain layering (fill over halo over
   surface, ±2 of 255). Under the fault the glyph's middle reads (255, 255, 0) for (0, 255, 0): both
   checks fail, on both kinds of label.
10. **The follow buffer of WX9 could not show a wrong read, and one fault cannot be shown on this
    machine at all.** Its records were `x, y, z, 0` with the position first.
    - A shader that dropped `followOffset` read the same numbers. The records are now five floats
      with the position inside (stride 5, offset 1) and 9 beside it; that fault, added to the list,
      fails both WX9 checks.
    - With the test `L.follow != 0xFFFFFFFF` taken out of `labelFrame`, a label that follows nothing
      reads at an index far past the buffer's end, and every GPU check still passes, 9s or not: on
      Direct3D 12 such a read returns zero, which leaves the label where it is (the probe above; all
      four pairs). WebGPU also allows a value from inside the buffer, and a device that clamps the
      index would move the label by the buffer's last float. So that test is held in the shader's
      text, headless: WT5 requires all three reads of the follow buffer inside it, and fails with it
      taken out. (The screen labels' own copy of that test, in `anchorWorld`, is held by WT8's
      fingerprint.)
11. **No check on a device touched a label that was not its system's first.** A `TextSystem` built
    with 16-float records (for 12) passed both GPU suites: every label was set from the first one
    in one upload, and every setter worked on label 0, where a record of any size starts at 0. One
    check added under WX1: three labels in a world system and three in a screen system; the third
    of each is moved (the plane label turned too), hidden and shown, alone. That fault fails it, and
    so do two of the store's that had never met a device (`setLabelPosition` stepping by the screen
    labels' stride; the hidden flag in the record's last word).
12. **§6 named the wrong direction for `minPixels`** (found by the review of this document, by
    reading; no suite shows it). Its row said the em's height "as if facing the camera" is never
    smaller than what a plane glyph shows, so the test could only cull less. On the view's axis
    that holds. Off it, perspective stretches what is turned toward the eye: for an em at angle α
    from the axis, the largest projection over every way of turning it is 1/cos α times the
    estimate (worked out in doubles for α up to 50°: 1.044, 1.155, 1.414 and 1.547 at tan α = 0.3,
    0.577, 1 and 1.18, each equal to 1/cos α to four places). So in the corner of a 16:9 view 60°
    high, `minPixels: 8` can drop a plane glyph whose em is up to 12.4 px. A camera-facing label is
    measured exactly, and nothing is dropped that the estimate itself puts at `minPixels` or over.
    - Why no check saw it: WX3 measures `minPixels` by projecting the em of two labels 2 units
      either side of the axis, 10 away, lying parallel to the screen, which is where the estimate is
      exact; and its 4,000-glyph mirror repeats the shader's own formula. The same kind of hole as
      items 9 to 11: data too plain, here "facing the camera, near the middle of the view".
    - **Changed at the user's word, 2026-11-12** ("Closed"). The cull now measures the most an em
      can be at its place in the view (§6): the camera-facing height times the stretch, 1 on the
      axis and for an orthographic camera. The CPU mirror in `test/text-world-gpu/run.js` follows
      it, and two checks were added under WX3, each measured by projecting, not by the formula:
      - away from the axis: 7 units to a side and 10 in front, a plane label facing the eye with an
        em of 9.00 px (7.22 px parallel to the screen, which the old test would have dropped) is
        drawn under `minPixels: 8`, one of 7.00 px is not, and a camera-facing em of 7.00 px is
        kept (the direction the test now errs in);
      - a glyph whose centre is 0.2 behind the camera plane is kept under a `minPixels` of a
        million, which drops the label in front of the eye. No `minPixels` a screen could hold
        makes §6's `w ≤ 0` rule do anything, so near the eye is an em; hence the million.
    - Watched failing, on a scratch copy, Node/Dawn AMD (`out/item4/mutations.txt`): seven faults
      of the new line. The cull as it was, `minPixels` halved, the horizontal scale for the
      vertical, `lean` without its vertical part, `lean` not divided by the scales and the stretch
      squared are each caught by WX3's mirror, the first three and the last also by the new check
      away from the axis. `w · w` for `w · |w|` passed all 30 checks there were; the check behind
      the camera plane was written for it and fails under it.
    - Measured after the change: the four pairs' table above; `npm run test:text`, `core`,
      `agents`, `agent-kit`, `visibility` and `picking`, each exit 0. WX3's list is 297 glyphs for
      266: the 31 more are glyphs the old test dropped. WX10's frame: 1.2 and 5.8 ms under
      Node/Dawn (AMD, NVIDIA), 4.5 and 4.9 ms in Chrome.
13. **A halo's reach was stated without its half pixel** (the same review). §7's formula is right
    and WX7 holds it; what it means for text that recedes was not written down, here or in the API
    page: a halo keeps its width in em only while the text is large enough, and is gone where the
    text loses its antialiasing. §7 now says so, and `docs/api/text.md` no longer says a halo "keeps
    its proportion at any distance". No check measures a halo thinning with distance: WX7's two
    distances are both inside the field's reach.
14. The same review also: added §8 (who owns what, and what is not checked) and §9 (cost, and three
    limits: `minPixels` is in pixels of the engine's canvas, not of the pass's target; only a
    perspective camera has been run; glyph ranges are never compacted), each from the code as built;
    completed §11's list with three refusals WT9 already held; and noted in §6 that the side a plane
    label is seen from is taken at the anchor's plane, not the lifted one.

**Review of this document, 2026-11-12** (a third session; documentation only). Read beside B3.1's
design, the principles (§3, §14, §15) and the built sources. Checked, and found as written: §4's
offsets against the shader's structs and `setLabel`; §2's API against the module's exports; §5 to
§7's formulas against `worldTextShaders.ts`; §11's messages against the code and WT9; §12 (the
commit touches nothing under `src/core`); §13's updates to the parent, the API page and the README;
and Results against the saved evidence: the four final logs (29/29, 9/9 or 10/10, 197/197, no GPU
error), the headless battery (16 suites, exit 0), the mutation reports (107 headless: 74 caught, 33
not; on a device 21 + 20 + 20 with one survivor each, then the reruns that close two of the three),
the size lines in WT11, and Chrome's version. Found and fixed: items 12 to 14 and item 8's lines.
An independent reviewer then read the result (next).

**The independent second read, 2026-11-12** (a fresh reviewer, read only, given the files and not
the first review's conclusions). It re-derived §6's and §7's arithmetic, re-read every cited line and
re-counted Results against the saved logs and reports, and found no high-severity error. Its
findings, each checked against the code before it was acted on:
- *§9 said the setters "allocate nothing (WT3)".* WT3 and WT7 count typed arrays only. Reworded to
  what is tested and what is read, with the two small arrays a frame named.
- *No ceiling on the glyph count.* Added to §9.
- *§8's cull-stage row left out the engine's own list; its "Not checked" read as complete; B3.1's
  lost-device measurement was stretched to `writeBuffer`.* Each reworded.
- *"Not run" left out four things.* Added below.
- *The shader's comment contradicts the corrected row; `dist/index.js` reads modified; the suites'
  failing exit was not said.* Recorded (item 12, "Tree and hosts").
- *Small numbers:* "about 1.55" (1.545 exactly); "within about 0.05 px"; the twelfth headless gap
  (SH36); 39 checks in Chrome.
- *Not taken:* that §3's "1.2.1 tree" does not exist. It does, uncommitted, in the main checkout,
  where the line is 227; the row now says which tree.
- It could not check: which adapter the `chrome-amd` log ran on (the log does not name it), the
  probe and the demo, the size figures (no build was run), and that the final logs came from the
  uncommitted `run.js`.

**Not run** (said here so that silence is not read as a pass).
- Any browser but Chrome, and any backend but Direct3D 12 (item 10 depends on it).
- An orthographic camera; a pass whose target is not the canvas's size with `minPixels` set (§9).
- A lost device; a resize of the engine's canvas on a device (WT7 holds the params headless).
- `setRawData` on a device (WT4 and WT9 hold it headless).
- A halo thinning with distance (item 13).
- The demo page on any pair but Chrome on the AMD adapter.
- Anything after `destroy()` on a device (§8's sentences about it are read from the code).
- Drawing to the canvas: every WX check draws into a 400 × 300 `rgba8unorm` texture; only the demo
  draws to a canvas.
- A world label following a `VisibilitySystem`'s buffer (X4b does it for a screen label).
- More than 200,000 world glyphs.

**Closed, 2026-11-12, at the user's word.** Asked for the four decisions with a recommendation on
each, the user answered: "yes fine u can take recommendations for those as accepted for 1-4 and
once done u can commit and merge world-text and also bump up the null-graph version".

1. **WT11's size line** is 9,300 B for `WorldTextSystem` + `FontAtlas` (9,092 B measured).
2. **Item 3** is accepted: a `setLabel` refused for want of glyph room leaves the label's text as it
   was, in both systems.
3. **Item 1** is accepted as documented: one range serves both directions of the text, so at an
   angle an edge is sharper across the foreshortened direction and softer along the other.
4. **Item 12**: the cull is changed to err toward drawing. Done and measured, above.

B3.2 is complete. Committed on `world-text` and merged at the same word.

Seen, and not done:

- `test/text-gpu`'s own halo check (X6) still draws only white text. On a device, the layers of the
  screen labels' draw are held by the screen labels inside WX7, in `test/text-world-gpu`.
- The shader's test for "follows nothing" has never been exercised on a device whose read past a
  buffer's end is not zero (item 10): this machine has none. WX9's 9s are there for such a device.
