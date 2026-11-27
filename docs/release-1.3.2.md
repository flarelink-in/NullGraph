# null-graph 1.3.2: generated ground for cell-streamed worlds, and glyph ranges given back

**2026-11-27. Status: built; checked headless and on the device (Node/Dawn on the AMD iGPU and the GTX 1650, headless
Chrome on the AMD iGPU); committed one phase a commit at the user's word; not tagged, not published.**

1.3.2 adds the ground of Cycle E: two optional entries, `null-graph/terrain` and `null-graph/terrain/draw`. Axion's
request NG-21 asked for "seeded heightfield chunks, crack-free LOD seams, a triplanar material, shadows". The design is
[`terrain-design.md`](./terrain-design.md), and the guide is [`api/terrain.md`](./api/terrain.md).

**The version.** The design targeted 1.3.1 (its Q8, the user's decision on 2026-11-27, chosen over 1.4.0). npm received
1.3.1 on 2026-11-26 without the terrain, and a version cannot be republished. The user chose 1.3.2 ("1.3.2
(Recommended)", 2026-11-27).

## 1. What changes

### Two new entries

| Entry | What it gives | min+gzip |
|---|---|---|
| `null-graph/terrain` | The ground on the CPU, with no WebGPU and in any worker. `makeTile`, `sampleHeight`, `sampleGradient`, `columnBounds`, `cellMayHoldGround`, `checkRecipe`, `checkStamp`; `TerrainSurface` with `support`, `ray`, `contact`, `sweep`, `solid` and `prewarm`; `surfaceHit`, `GROUND_SOURCE`, `TERRAIN_FORMAT` | 13.2 KB (generation alone 7.6 KB) |
| `null-graph/terrain/draw` | Drawing it: `selectTiles`, `terrainRanges` and the `EDGE_*` flags; `TerrainDraw` with `create`, `setTile`, `removeTile`, `view`, `casters`, `destroy` and `stats` | 8.8 KB (selection alone about 2 KB) |

**What the ground is.** A heightfield per cell from a recipe, a seed and stamps (all data). It has:
- value-noise layers, and material rules by slope and height;
- stamps, which raise, lower, set, flatten or paint by disc, rect, corridor or image.

**What it guarantees:**
- **Determinism:** the same bytes in V8, SpiderMonkey and JavaScriptCore, with and without the JIT, in any order and in
  any worker.
- **Bounds:** exact column bounds, so a streamer can declare empty cells.
- **One surface:** the query answers on the same triangles the draw draws at its finest level.
- **Drawing:** levels of detail chosen by distance, with no cracks (balancing and the edge rule) and a morph between
  levels. Positions are relative to the camera's cell, so columns at 2^62 draw as well as column 0.
- **The material** is the game's WGSL, `fn terrainColor(p, n, w)`, which may call `terrainShadow(p)`. A default mixes
  four colours by the material weights. NG-21's "triplanar material" became this hook (the design's Q7): textures wait
  until a game's look pulls them.
- **Shadows:** a Phase 1 `ShadowSystem`'s cascades, cast into (`casters`) and received (`options.shadows`).

An app that imports neither entry carries none of either. One that imports part of an entry carries that part:
generation without the query, or selection without the draw.

### Shadows

`MAX_CASCADES` now lives in `src/extras/shadows/limits.ts`, a module with no imports. `shadowShaders` and
`atlasShaders` read it there, and `shadowMath` re-exports it, so every export of `null-graph/shadows` is unchanged.
Before, a bundle that took only shader text from the shadows (the terrain's receiver) carried `shadowMath`'s
gl-matrix scratch vectors.

### Text: glyph ranges given back (Axion's NG-27)

Taken into 1.3.2 at the user's word ("ok could u pick this request … the gylf-space one also for the 1.3.2"). The
design is [`text-glyph-ranges-design.md`](./text-glyph-ranges-design.md); the user chose ranges given back over
`reserveLabel`.
- **Before:** a label whose text outgrew its glyph range took a fresh range at the end, and the old one was never used
  again. Text that changes over time ran a face out: Axion's 36 board rows used 1,024 glyphs in 9 s, needing at most
  about 900 at once.
- **Now:** the range is given back (neighbours merged), and the label takes the first free range that fits. When the
  free space is in pieces, the ranges are packed down and the moved records uploaded once. `maxGlyphs` bounds the sum
  of each label's longest text. A refusal names that room, and changes nothing.
- **Both** `TextSystem` and `WorldTextSystem` gain it, with no API change. Axion's reservation workaround can go.
- **Sizes:** `TextSystem` + `FontAtlas` 8,766 B and `WorldTextSystem` + `FontAtlas` 9,437 B min+gzip, about 345 B
  more each. The user raised WT11's lines to 8,950 and 9,650 B.

### Core

Unchanged: the production `dist/index.js` built for 1.3.2 equals 1.3.1's, byte for byte.

## 2. How it was checked

**Headless:** the seventeen suites exit 0 on the final tree (`test:terrain` is the new one).
- **`npm run test:terrain`, 17 of 17:**
  - generation's goldens, the order and worker independence, borders, bounds and the slope;
  - the query against references, its caps and budgets;
  - selection over 300 frames;
  - EH10's size lines: generation 8,000 B, the whole CPU entry 14,200 B, the draw 9,400 B, each approved by the user;
  - EH22, two unrelated fixtures through one adapter;
  - EH12, the guide's example: type-checked against `dist`'s declarations, bundled, and run on a mock device.
- **EH2, the goldens in other engines:** equal in nine runs on three engines: V8 (Node, Chrome, Edge), SpiderMonkey
  (its shell) and JavaScriptCore (Bun), each with and without its JIT. The user ran SpiderMonkey and Bun.
- **The agent kit:** 4 of 4.
- **`npm run test:text`:** all pass, the world-text tests (WT1–WT11 and NG-27's TG1–TG3) among them.

**On the device:**
- **The terrain GPU suite, 12 of 12** on Node/Dawn AMD and NVIDIA and in Chrome on AMD, with no WebGPU error:
  - no holes while tiles stream (EG1);
  - the drawn ground within 1 mm of the query, at columns 2^40 and −2^62 too (EG2);
  - one pose drawn from either side of a border, with the same tiles and the same ground (EG3);
  - shadows where the surface query puts them, with no acne, and their lifecycle (EG6);
  - the two fixtures drawn (EH22).
- **The ride budget, `npm run test:terrain:ride`, both GPUs:**
  - one worker makes every tile at least 0.79 s before it is needed on a 6 km ride at 60 km/h, busy 2.5–2.6% on
    average (EG4);
  - at 1080p in Chrome, the GPU's passes at p99 are 1.86 / 2.04 ms for the terrain alone and 8.69 / 2.85 ms with four
    shadow cascades (AMD / GTX 1650), within D17 (EG5).
- **The GPU matrix,** before NG-27: every GPU suite passes with no WebGPU error, 20 of 20 under Node/Dawn on the AMD
  iGPU and on the GTX 1650 (482 checks each), and 16 of 16 in Chrome on the AMD iGPU (465 checks).
- **After NG-27,** the text suites again on the three hosts: world text 33 of 33 (TG4 among them), screen text 9 of 9
  (10 of 10 in Chrome), with no WebGPU error.

**Seen failing:** every test was seen failing first. Mutants of `dist` were caught in every phase; the design's Results
list each one.

## 3. Adopting it

- **Install and read:** `npm install null-graph@1.3.2` once it is published. Read [`api/terrain.md`](./api/terrain.md);
  its example is the checked starting point.
- **Make tiles on a data worker** (`makeTile`). Hand them to the render worker's `TerrainDraw` and to the walker's
  `TerrainSurface` (its `tiles` provider): they are the same bytes.
- **Stream.** The application decides which tiles to make, upload and evict. The guide's loop is the one E3.4 measured.
- **Array layers.** An engine-made device has 256 array layers, enough for the ride (about 238 tiles at most). An
  engine that adopts its own device can ask for more and raise `atlasTiles` up to 1,024.
- **Open questions:** the far field past the drawn neighbourhood (Q9), and the query's type, which Axion owns (Q10).

## 4. Not done

- **Tag and publish (the user's):** tag `v1.3.2` and `npm publish`, by the release checklist in
  [`agent/validation.md`](./agent/validation.md). `master` is ahead of `origin/master` (1.3.1's release commit) and
  not pushed.
- **The companion design's phases (E5–E7)** are not built: holes, overhangs, placed pieces and floating islands. A
  `hole` stamp is refused.
