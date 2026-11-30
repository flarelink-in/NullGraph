# null-graph 1.3.4: the ground at speed

**2026-11-30. Status: built; checked headless and on the device (Node/Dawn on the AMD iGPU and the GTX 1650, headless
Chrome on the AMD iGPU); committed one phase a commit; not tagged, not published.**

1.3.4 takes five of Axion's requests from its analysis of the ground's pop-in at 100 to 500 m/s: NG-33, NG-34, NG-35,
NG-36 and NG-39 (its `docs/null-graph-requests.md` §14), written against 1.3.3. The design is
[`terrain-streaming-requests-design.md`](./terrain-streaming-requests-design.md); the guides are
[`api/terrain.md`](./api/terrain.md) and [`api/shadows.md`](./api/shadows.md).

**The user's decisions,** 2026-11-30:
- Q-S1, these five now. NG-37 (levels above a column's root) and NG-9's remainder (the main pass in `depth32float`
  with reverse-Z) wait for a design of their own after a spike.
- Q-S2, the arrival morph off by default, a level at a time.
- Q-S3, 1.3.4.
- Q-S4, the draw entry's size line: 11,500 B provisionally from S2, then 12,250 B at S5.

Every change is opt-in. Without the new options, 1.3.3's frames and instances are unchanged: shown byte for byte where
it could be measured (below).

## 1. What changes

### Shadows fade out before shadowDistance (NG-33)

- **`ShadowConfig.fadeDistance`,** in metres, 0 (the default) to `shadowDistance`, refused by name outside. Every
  receiver fades to lit over the last `fadeDistance` metres before `shadowDistance`, by view depth. The line where
  shadows ended, which swept the ground with the camera, is gone.
- **Both paths:** `sampleShadow` (so `shadowFactorBiased`, the lights' decorator and the terrain's `terrainShadow`
  follow) and the atlas path's directional light.
- **No struct grows:** the fade rides in `ShadowData.lightDir.w` and in `ShadowParams`' first pad. `packShadowData`
  takes it as a last, optional argument.

### The terrain's casters culled to each cascade, and its colour batch to the view (NG-34)

- **`draw.view(cell, local, { camera })`:**
  - the colour batch draws only the tiles whose boxes (their own height bounds included) meet the camera's frustum;
  - each caster batch casts only those that meet its cascade, as the ShadowSystem last fitted it (`fittedCascades`).
    Call `shadows.update(camera)` first.
- **Neither cull changes a pixel.** A tile outside a view puts nothing in it, and the kept tiles keep the selection's
  order and words.
- **Opt-in:** without the camera, every tile is drawn and cast, as in 1.3.3.
- `stats.colorTiles` and `stats.casterTiles`.

### The selection made cheap, and kept while still (NG-36)

- **`selectTiles`** gives 1.3.3's tiles and flags in a fifth to a half of the time, 5.7 times faster for 631 tiles.
- **Given a `SelectReport`,** it sets `margin`: how far the camera may move, in the same cell with the same tiles
  resident, and select the same.
- **The draw keeps its last selection within that margin.** It returns the same array, and without a camera writes no
  instance. `stats.reused` says so. It is exact: a kept frame draws what a new selection would.
- **The draw finds its resident tiles by column bigints,** no longer by strings built for every lookup. A column given
  in numbers still finds its tiles.

### The ranges scaled while the draw runs (NG-39)

- **`draw.setRangeScale(s)`,** 1/8 to 8 of the ranges `create` was given. It makes the ranges and their morph bands,
  which the next `view()` selects with and writes to the GPU, and ends a kept selection.
- **`draw.ranges`** gives the ranges as scaled, frozen, for a streamer that selects for itself.
- **A scaled draw writes exactly** the uniform a draw created with those ranges writes.

### A late tile morphs in, a level at a time (NG-35)

- **`TerrainDrawOptions.arrivalMorph`,** in seconds, 0 (the default) to 2. A split made by a tile's arrival eases in:
  its children start at the parent's surface and reach their own over that time.
- **A level at a time:** while a split's children fade, they are not split further, so a camera that slows refines
  a level at a time. A split that the balance had held back fades too.
- **Watertight:** the floor is a function of the vertex's position and level, from regions each tile lists, so a
  shared vertex gets the same morph from either tile. The casters fade alike.
- `view(…, { time })` for films and held instants; `stats.fading` and `stats.unfaded` (256 fade at once).
- **`SelectReport.waiting` and `.whole`,** the hooks it uses, are open to any caller.
- **With 0, nothing is added:** the shaders and instances are 1.3.3's.
- **The children start at the parent's surface exactly where the parent is not itself in its own morph band.** Within
  the band, the difference is the parent's own morph, as at any split by distance (EG10 measured both).

### Sizes

- `null-graph/terrain/draw`: 12,042 B min+gzip (1.3.3: 9,501 B), under the user's 12,250 B line.
- `selectTiles` alone: 2,160 B.
- Core (`dist/index.js`, the production build): unchanged from 1.3.3, byte for byte.

## 2. How it was checked

**Headless:** the seventeen suites exit 0 on the final tree, on the development build.
- `test:terrain`, 34 tests. It gains TS1 to TS12 (`test/terrain-streaming.test.mjs`):
  - the culls against sampled vertices and stand-in cascades;
  - 2,000 random selections against 1.3.3's, kept verbatim as a fixture, and the margin's promise;
  - a kept selection against a twin made to select every frame, over a 400-frame walk;
  - the scale against draws created with the scaled ranges, byte for byte;
  - the hooks against their definition over 600 selections;
  - the arrival morph's regions, lists, floors, deferral and ends.
- TM1 keeps its 1.3.2 pins for the receiver shader by putting 1.3.3's two shadow chunks back first, from a verbatim
  fixture: the fade is that shader's only change.
- `test:shadows`: the fade's packing, refusals and WGSL.
- The agent kit: 4 of 4.

**On the device:** the GPU matrix on the final tree, each adapter named, with no WebGPU error:

| Host | Suites | Checks |
|---|---|---|
| Node/Dawn, AMD iGPU | 20 of 20 | 506 |
| Node/Dawn, GTX 1650 | 20 of 20 | 506 |
| Chrome, AMD iGPU | 16 of 16 | 489 |

1.3.3's matrix had 491 and 474. The shadows suite gains 8 (T9: 14 to 22), and the terrain suite 7 (EG9 and EG10: 19 to
26).

The new checks are the same on the three hosts:
- **T9 (shadows):** `sampleShadow` in a compute pass at 160 depths, within 3.6e-8 of the formula; frames on both paths
  unchanged before the fade and past `shadowDistance`, and inside it no step larger than 8 where the line was 153.
- **EG9:** the hills with shadows from eight poses, each frame with the culls equal to the frame without, byte for
  byte. 38.9 of 102.8 tiles are drawn in colour, and 32.9 and 80.1 cast.
- **EG10, at an arrival:**
  - 5 of 22,205 pixels move over 1 mm; without the fade, 21,815 do, by up to 275 mm;
  - no crack in 15 frames of the fade;
  - at the hand to the next level, nothing over 1 mm within 87.6 m;
  - at the end, the positions of a draw without the fade, bit for bit;
  - with shadows, no WebGPU error and no crack.
- **Byte for byte against 1.3.3,** on each GPU, on the final tree: 18 frames of the shadows and terrain suites without
  the new options are 1.3.3's. Among them is EG1's streaming flight, drawn through the new selection, residency, kept
  selection and bands. Only T9's two frames with a fade differ, as they must.

**Seen failing:** every new test, first, on the code before its phase. 32 mutants of `dist` (6 + 6 + 8 + 5 + 7) were
run, and 31 caught. Two of the arrival morph's were caught by EG10's crack test. The one not caught, an OpenGL near
plane in the culls, only keeps more tiles.

**Each phase was committed alone,** its tree holding only that phase's changes besides files that are not the
library's. Each was checked on that tree before its commit: the headless suites, and its GPU suites on the three hosts.

**The production build** (`npm run build:lib:prod`; two builds, one hash, `75e56c89…`):
- core's bundle is 1.3.3's, byte for byte;
- on it, the shadows and terrain GPU suites pass, 22 of 22 and 26 of 26 on the AMD iGPU;
- 16 of the 17 headless suites pass on it. Text fails WT4 alone, which expects the minifier's class name in a message
  that is correct, as on every production build since 1.3.0.

## 3. Adopting it

**Axion's C15,** by its phases:
- **C15.1:** `fadeDistance` on its ShadowSystem replaces its two copies of the curve (`axionSunShadow` and the
  ground's material).
- **C15.2:** `shadows.update(camera)`, then `draw.view(cell, local, { camera })`. The casters and the colour batch are
  culled, and the wider ground costs what it shows.
- **The streamer:** its `selectTiles` calls are faster as they are. With a `SelectReport` it can keep its covers while
  the margin holds, as the draw does. `draw.ranges` gives it the draw's ranges.
- **C15.6:** `setRangeScale(s)`, a little a frame, finer when slow and coarser at speed.
- **C15.3, C15.4, C15.6:** `arrivalMorph: 0.3`. With a held instant (`heldAt`), pass the frame's time to `view()`.

## 4. Not done

- **Tag, publish and push (the user's):** tag `v1.3.4` and `npm publish`, by the release checklist in
  [`agent/validation.md`](./agent/validation.md). `master` is not pushed.
- **NG-37 and NG-9's remainder:** the far field above a column's root, with the main screen pass in `depth32float` and
  reverse-Z. A design of their own after a spike (the design's §7); they also answer this repository's Q9.
- **Axion's request list** is Axion's to update.
