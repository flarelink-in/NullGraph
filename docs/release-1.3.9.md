# null-graph 1.3.9: the districts drawn

**2026-12-16. Status: committed, G3, G5 and then this release commit, and tagged `v1.3.9`; pushed at the user's word.
Checked on the final tree: headless, on three GPU hosts, and on the production build (§2). Not published to npm: the
user's.**

1.3.9 holds plan item 22's G3 and G5, the last phases of the cities' slice 2
([`city-district-design.md`](./city-district-design.md)): `null-graph/city/draw`, which draws the districts' boxes on
the GPU, and the city guide grown to cover the districts and their draw. The user's words on 2026-12-16: "ok 1.3.8 is
published u can proceed with grid districts work etc" (G3), with G3's gate (the design's §6.11) closed by Q18 "Daylight
default (Recommended)" and Q19 "Frustum only now (Recommended)"; after G3's build, "12,000 B (Recommended)" (the draw's
size line, §1.4) and "Add a scan stage (Recommended)" (Q20); after G5's, "Release as 1.3.9 (Recommended)".

| What | Design |
|---|---|
| `null-graph/city/draw`: `CityDraw` and `packBoxes` (§1.1, §1.2) | §6.11 and its "As built" rows (Q3a, Q18–Q20) |
| The city guide: districts, and their draw (§1.3) | §12's G5 (DH16), and CG7 |

**For code written against 1.3.8:** nothing changes. `null-graph/city/draw` is a new entry, and `null-graph/city`
draws nothing: an app that imports neither carries none of the draw.

Nothing else changes: of the production build's 276 files, 271 are npm's 1.3.8, byte for byte, and the 5 others are
the draw's, new (§2).

## 1. What is new

### 1.1 The draw

`CityDraw.create(engine, pass, options)` draws boxes, the district layout's or a game's own, on the GPU:
- **Columns:** `setColumn(column, boxes)` holds a column's boxes in its frame, as 32-byte rows in pages of 256;
  `removeColumn` lets one go. `packBoxes(boxes, cellSize)` packs them in a worker, with no GPU code.
- **The camera's cell:** `view(cell)` writes one uniform, each column's offset from the camera's cell; no row is ever
  rewritten.
- **Each frame,** three compute stages (`draw.stages`), then one draw:
  - a cull of each page and row against the camera's frustum and each cascade's (frustum culls only: Q19);
  - a scan of each view's counts into offsets (Q20);
  - a scatter of each view's list, in row order, with its indirect arguments;
  - then a unit cube drawn a survivor, indirect.
- **The look** is the game's facade: WGSL defining `fn cityFacade(f: CityFacadeIn) -> vec3f`. It is given the pixel's
  place in its box, its face, its box's style, part, seed and storey, and may call `cityShadow` and `cityHash` and
  bind uniforms of its own. The default draws walls, windows and roofs by daylight (Q18).
- **Shadows:** received from a `ShadowSystem`'s cascades (`options.shadows`), and cast into them (`casters`).
- **Caps:** 4,194,304 boxes (262,144 by default) and 256 columns a draw.

### 1.2 Its costs

CS3's two cities, flown at 2048 × 1152 in Chrome: the frame's GPU time, and the draw's three compute stages. CS3's
plain path drew the same boxes with no culling. Details in the design's Results, "G3".

| GPU | Boxes | The frame, ms p50 / p99 | Plain, ms p50 / p99 | The stages, ms p50 / p99 |
|---|---|---|---|---|
| AMD iGPU (gcn-5) | 98,454 | 2.14 / 3.48 | 3.89 / 4.90 | 0.07 / 0.28 |
| | 172,515, two draws | 2.58 / 3.91 | 5.44 / 6.55 | 0.11 / 0.46 |
| GTX 1650 | 98,454 | 1.30 / 2.28 | 1.38 / 1.66 | 0.06 / 0.07 |
| | 172,515, two draws | 1.37 / 2.40 | 1.90 / 2.27 | 0.09 / 0.11 |

- **A rebase** costs under 0.11 ms, against 2–18 ms of rows rewritten by the visibility system's paths.
- **The GTX 1650's p99** is up to 0.6 ms above plain's, which draws every box with no compute stage: the draw's frame
  is shorter at p50 alone there.
- **At the cap,** 4,194,304 boxes with four cascades, the scan and the scatter take 1.1 ms on either GPU, where the
  scatter alone took 15.7 ms on the iGPU before Q20's scan.

### 1.3 The guide

`docs/api/city.md` covers the districts and their draw:
- **The districts:** how a district is made, the recipe, the records, the ground, roads and `covers`, choices, fields
  and the reach, the caps, costs, columns from a worker, and refusals.
- **Their draw:** the options, columns and the camera, the frame, the facade, shadows, teardown, costs and limits.

A second complete example lays out a downtown and draws it at dusk: its windows are lit by a facade of the example's
own, bound to a uniform of its own. DH16 runs it (§2). The first example, the village, is unchanged.

### 1.4 The size line (set by the user on 2026-12-16)

| Bundle (min+gzip) | 1.3.9 | Line |
|---|---|---|
| `null-graph/city/draw` alone (DH10, the development build) | 11,165 B | 12,000 B (new) |
| `packBoxes` alone | 2,078 B | |

## 2. How it was checked

### On the final tree, 2026-12-16

**Each commit was checked alone,** its tree holding that phase's files alone, in a worktree of its own: the build with
`tsc`, and the 26 headless suites. G3, G5, then this release's commit. The final tree equals the working tree where G3
and G5 were built, file for file.

**Headless:** the 26 suites exit 0 on the development build.

**On a GPU:** the matrix, each adapter named on every suite, with no WebGPU error:

| Host | Suites | Checks |
|---|---|---|
| Node/Dawn, AMD iGPU (gcn-5, D3D12, driver 31.0.12002.1002) | 25 of 25: 22 suites and 3 render scenes | 682 |
| Node/Dawn, GTX 1650 (turing, D3D12, driver 32.0.15.8183) | 25 of 25 | 682 |
| Chrome, AMD iGPU | 21 of 21; `film` runs in Node only | 665 |

Each host runs 16 checks more than for 1.3.8 (666, 666 and 649): the city suite's, new, CG1–CG7.

**The production build** (`npm run build:lib:prod`): two builds, one hash, 276 files. Against npm's 1.3.8 `dist/`, 271
are equal, byte for byte, and none differs. The 5 added are the draw's: `city-draw.js` (31,432 B) and the declarations
of `extras/city/draw`'s `draw`, `index`, `pack` and `shaders`. Core's `dist/index.js` is 1.3.6's, byte for byte:
46,679 B, sha256 `4e6ed233…`.
- On it, Node/Dawn on the AMD iGPU passes the whole matrix, 25 of 25, 682 checks, with no WebGPU error.
- 25 of the 26 headless suites pass on it. Text fails WT4 alone, which expects the minifier's class name in a message
  that is correct, as on every production build since 1.3.0.

**The package** (`npm pack --dry-run`): 279 files, 1,676,052 B unpacked, 528,523 B packed, shasum `a327deac…`.

### G3 and G5, when built

Details in the design's Results, "G3" and "G5".
- **Tests:**
  - DH9, DH10, PK1, PK2 and DH17a–g, headless (`test/city-draw.test.mjs`, in `test:city`).
  - DH16, the guide's example (`test/city-guide.test.mjs`): type-checked against `dist`'s declarations, bundled and
    run. Its 25 columns hold 44,884 boxes, and each of the inner 8,723 podiums stands on its terrace, bit for bit.
  - CG1–CG7 on the GPU (`test/city-gpu/run.js`, the suite `city`):
    - positions within 1 mm of the boxes;
    - the culls changing no pixel;
    - a rebase moving no box;
    - columns streamed;
    - the facade's inputs and bindings;
    - shadows where a ray says;
    - the guide's own facade, read from the guide.
- **Mutants:** each fails its test. 44 headless for the draw (`npm run test:city:mutants`, beside the settlements' 44
  and the districts' 37). 16 on the GPU (`npm run test:city:gpu-mutants`), on both GPUs.
- **The GPU suite:** 16 of 16 on Dawn (AMD iGPU, GTX 1650) and in Chrome on the AMD iGPU, with no WebGPU error.
- **Also fixed:** `test/city-mutants.mjs`, the settlements' mutants, had not parsed since 1.3.5. All 44 fail their
  tests again.

## 3. For the projects on null-graph

- **No project draws districts yet.** The showcase page is next: one deck on the ground, towers and avenues at dusk,
  lit windows, fog (Q8). It goes in this repository's harness, as CS0's page did, at the user's word of 2026-12-16
  ("This repo's harness (Recommended)").
- **Axion:** nothing it imports changes. When a milestone pulls a city, it can use `null-graph/city/draw` or its own
  instancing.
- **Nekobin, Tessel, Orion Racer:** nothing they import changes.
