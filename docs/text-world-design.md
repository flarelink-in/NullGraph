# World-Space Text — Design (B3.2)

**Module:** `null-graph/text` · **Status:** designed 2026-11-11, reviewed 2026-11-12, **built 2026-11-12 and not yet closed** (Results says what is measured and what is left) · **Asked:** 2026-11-11 (the user, for in-scene
UI) · **Companion:** [`texture-sources-design.md`](./texture-sources-design.md) (B3.1) · **Parent:**
[`text-labels-design.md`](./text-labels-design.md), whose Deferred list names "world-size (non-pixel)
labels" (§13)

## 1. Purpose

Text that lives **in** the world: printed on a sign, a plaque, a panel or a card at a size in world
units, foreshortened by perspective, passing behind a branch where the branch is in front of it —
or, as a world-size billboard, always facing the camera but still shrinking with distance. The same
fonts, layout and one-draw-call scale as the screen-space labels.

**Most important pre-existing fact:** the screen-space labels depth-test **at their anchor**: the
draw puts every corner of a label at the anchor's clip depth (`textShaders.ts:153`, `o.position =
vec4(ndc * clip.w, clip.z, clip.w)`) and keeps its distance-to-pixel ratio constant per label
(`textShaders.ts:157`, `pxRange`). That is right for a constant-pixel label and wrong for text on a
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

## 3. Integration facts (verified against this repository, 2026-11-11)

| Fact | Where | Consequence |
|---|---|---|
| Screen labels put every corner at the anchor's depth | `textShaders.ts:153` | world text computes each corner's own clip position |
| Screen labels keep `pxRange` constant per label, so need no derivatives | `textShaders.ts:157` | world text derives it per fragment from `fwidth(uv)`, so its sample and derivatives come before any branch |
| The glyph record (16 B) and the layout are pure and shared | `layout.ts:7-13` | world labels reuse `layoutText` and the glyph record unchanged |
| The atlas exposes `type`, `distanceRange`, `emSize`, `view`, `sampler`, `tableBuffer` | `FontAtlas.ts:139-154` | one atlas serves both systems |
| The atlas is one level, sampled linearly | `FontAtlas.ts:179-187` | text far smaller than it was rasterised cannot be filtered: `minPixels` culls it, and `pxRange ≥ 1` keeps what is drawn solid (corrected 2026-11-12: this row said it "blurs rather than aliases"; see §6 and Results) |
| Cull pattern: thread per glyph, `atomicAdd` on `drawArgs[1]`, args pre-cleared, one `drawIndexedIndirect` | `TextSystem.ts:297-303`, `RenderPipeline.ts:153` | the same pattern, a different test |
| An indirect batch can read an external source buffer | `BatchManager.createBatch`'s `config.sharedSourceBuffer` branch (line 154 at `eff44ba`; 227 in the 1.2.1 tree) | the draw reads the glyph buffer in place |
| The camera block carries `invView` and `proj` | `visibilityShaders.ts:16-31` (`CAMERA_STRUCT_WGSL`) | camera-facing labels take the camera's axes from `invView`; the pixel test uses `proj[1][1]` |
| The text design deferred world-size labels | `text-labels-design.md:140`; `docs/api/text.md:110` | this design is that item |
| Text pipelines are standalone (not material shaders) | `TextSystem.ts:266-295` | no entry in the bind-group budget (`lighting-ibl-design.md` §4.4) |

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
from `viewProj`'s rows (WebGPU's depth range `0 ≤ z ≤ w`), and the em height on screen at the
sphere's centre, `size · proj[1][1] · viewport.y / (2 w)`, against `minPixels`. A sphere whose centre
has `w ≤ 0` crosses the camera plane and is never culled by size. (As built, the two are compared
multiplied through by `w`, `size · proj[1][1] · viewport.y < minPixels · 2 w`, which is never true
for `w ≤ 0`: the rule needs no test of its own.) Survivors append.

**Safe directions:**

| Approximation | Direction | Why |
|---|---|---|
| A sphere around each glyph quad | draws a glyph just outside the frustum | a sphere encloses the quad: nothing visible is dropped |
| `minPixels` (default 0) | drop only when asked | dropping illegible text is a choice; its default draws everything |
| The em height measured as if facing the camera | keeps a foreshortened plane glyph | a plane seen at an angle is smaller on screen, never larger, so the estimate culls less |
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

Depth: the quad's own, per fragment; `less-equal` with `depthTest`, `always` without; never written.
Draw it after the opaque scene, in the same pass.

## 10. Test suite

**Headless** (`test/text-world.test.mjs`, in `npm run test:text`, an adopted mock device):

| ID | Checks |
|---|---|
| WT1 | `setLabel` writes the 64-byte record at §4's offsets; colour R in the low byte; `facing: 'camera'` sets bit 1 |
| WT2 | orientation: `right` normalized, `up` orthogonalized then normalized; `[1,0,0]`/`[0,2,1]` → up `[0,0.894,0.447]` |
| WT3 | `setLabelOrientation` / `setLabelPosition` / `setLabelHidden` touch only the record (no layout, no glyph writes) |
| WT4 | the shared store: S2's scenario (reuse in place, clear the tail, grow at the end) on a world system |
| WT5 | WGSL: entry points; every binding used; no backtick; the decode per atlas type; `textureSample` and `fwidth` before the first `if`, `switch`, loop or `discard` in `fs_main` (WGSL's uniformity rule: a device rejects the alternative, the headless parser does not check it) |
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
| WX3 | GPU cull count = CPU mirror | hidden, behind, off-frustum, too far, under `minPixels`, back-facing: exact |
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
  `createDrawBatch()`, `getComputeStages()` before it.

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

**In progress, 2026-11-12: built and measured as below, not closed, and not called complete.** The
session that built it was stopped by a usage limit before its last runs. "What is left" lists them.

**Built.** `labelStore.ts` (internal: the store both systems sit on), `textChunks.ts` (internal: the
coverage lines both draws share, as a TypeScript fragment), `worldTextShaders.ts` and
`WorldTextSystem.ts` (public: the API of §2, as designed). `TextSystem.ts` is now its 48-byte record
and its two shaders, on the store. Headless suite `test/text-world.test.mjs` (WT1–WT11, in
`npm run test:text`); GPU suite `test/text-world-gpu` (26 checks under WX1–WX10); `docs/api/text.md`
§5, whose five TypeScript examples type-check against `dist/` (strict).

**Measured.**

- Headless: `npm run test:text` passes: the screen labels' suite, untouched, and WT1–WT11.
- `TextSystem`'s generated WGSL is byte for byte what it was: the four fingerprints of §13 (WT8).
- Sizes, min+gzip: `TextSystem` + `FontAtlas` 8,419 B (8,262 B before the store: +157 B, 1.9%; the
  design allows 2%, 8,427 B). `WorldTextSystem` + `FontAtlas` 9,034 B; `WorldTextSystem` alone
  6,094 B; both systems + `FontAtlas` 9,785 B. A bundle of `TextSystem` alone carries none of the
  world shaders. **The world system's line in WT11, 9,300 B, is proposed, not approved.**
- GPU, the suite as it stands (26 checks): 26/26 under Node/Dawn on the AMD adapter, no WebGPU error.
  An earlier state of it (22 checks) passed 22/22 on all four pairs: Node/Dawn and Chrome 157, on the
  AMD and the NVIDIA adapter. The four checks added since have run on Node/Dawn AMD only.
- The screen labels' GPU suite (`text`, X1–X9) on the store: 9/9 under Node/Dawn AMD.
- Mutations, on a scratch copy (script and reports: `test/text-world-gpu/out/mutations/`, not in
  git): 106 faults. Headless, every fault outside a shader is caught, after 13 gaps the first pass
  found in the headless suite were closed and run again. On a device (Node/Dawn AMD) the first 21 of
  68 are caught, each by the check written for it; **47 are not run yet**.

**What the device said** (the same on the four pairs unless noted):

| Check | Measured |
|---|---|
| WX2, the same label at 5 and 10 units | 77.95 px and 38.97 px: ratio 2.0000 |
| WX3, the cull against its CPU mirror | 4,000 glyphs: the same list of 266, each of the six reasons to drop exercised; and one label inside and one outside each of the six planes |
| WX4, a label through a wall | 50.4% visible, cut at the line where they meet; all of it with `depthTest: false` |
| WX5, a 60° orbit | camera-facing: 38.95 px before and after; plane: 38.95 → 22.38 px (57.5%) |
| WX6, `lift` over a surface in the text's plane | lift 0.005 (10 units away, depth 0.1–200): 100%; −0.005: none. With no lift 91.6% on the AMD adapter and 99.8% on the NVIDIA one: each GPU settles the tie its own way. Lift 0.001: 100% (AMD) |
| WX7, a halo of 0.08 em | 4.16 px at 52 px per em (want 4.16), 8.35 px at 104 px per em (want 8.31) |
| WX8, an edge's ramp, facing the camera | 1.13 px with the em 100 px high, 1.11 px with it 12 px high (§7's formula gives 1.10 for text turned 6° in its plane) |
| WX8, at an angle | turned 60° in front of the camera: 0.71 and 0.89 px across the upright edges, 1.48 and 1.60 px across the level ones. Turned 75° off to the side: 0.85–1.00 and 1.29–1.41 px. Each within 0.05 px of the formula on that edge |
| WX8, an em of 2 px | the pixel at a glyph's middle is fully covered (75% without the clamp) |
| WX10, 200,000 glyphs | one draw; the cull keeps the 180,000 not hidden; a frame 1.3 ms (AMD) and 5.4 ms (NVIDIA) under Node/Dawn, submit to idle |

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
   option; a halo wider than the field; the ramp against the formula, edge by edge.
7. The store allocates the params' two views in its constructor body, where `TextSystem` had field
   initialisers. Nothing observes it; the order of its checks and of its GPU buffers is unchanged.
8. §3's line numbers are those of `eff44ba`. This phase moved what they point at: the screen draw's
   position and range are `textShaders.ts:150` and `:154`; the batch, the cull stage and its
   pre-cleared arguments are `labelStore.ts:217-262`.

**What is left.**

- The mutation pass on a device: 47 of 68 (`B32_SLICE=2/3` and `3/3` of the script).
- The GPU suite as it stands on Node/Dawn NVIDIA and in Chrome on both adapters; `text` (X1–X9) on
  those three; the `agents` GPU suite, which draws with `TextSystem`.
- The other headless suites once over the final tree (`npm run test:core` and the rest).
- A page that draws §5's example with a real font is written
  (`test/text-world-gpu/out/demo/`, not in git) and has never been run.
- The user's: the 9,300 B line; item 3; and whether item 1 is accepted as documented.
