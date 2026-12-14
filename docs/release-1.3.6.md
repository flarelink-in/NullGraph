# null-graph 1.3.6: a reversed depth, the draw loop, smooth corridors and districts

**2026-12-14. Status: committed, one item a commit and then this release commit, and tagged `v1.3.6`. Checked on the
final tree: headless, on three GPU hosts, and on the production build (§2). Not yet published to npm.**

1.3.6 holds everything built since 1.3.5: five items of the plan, released together at the user's word on 2026-12-14
("prepare for v1.3.6 release so tessel and others could consume"). Each item had planned a release of its own. That
plan is superseded, and each design records it.

| Item | What | Asked by | Design |
|---|---|---|---|
| 25 | A reversed depth, opt-in (§1.1) | Axion's NG-9 remainder, which its C19.2 and Nekobin's AX-35 wait on; Axion's NG-25 (first half) and NG-30 | [`reversed-depth-design.md`](./reversed-depth-design.md) |
| 28 | The draw loop: ranges, offsets, a group 0 of your own, and bundles (§1.2) | Tessel's TS-11 and TS-10; Axion's NG-40 and NG-42, with NG-25's second half | [`draw-loop-design.md`](./draw-loop-design.md) |
| 23, its H1 | Hi-Z keeps what its pyramid shows (§1.3) | Found here: faults F1 to F6 | [`visibility-hiz-design.md`](./visibility-hiz-design.md) |
| 26 | Dynamic geometry's upload; smooth corridors; a grade limit (§1.4) | Orion Racer, through Axion's NG-46 to NG-48 | [`terrain-corridor-design.md`](./terrain-corridor-design.md) |
| 22, its G1 | Districts, the first phase of the cities' second slice (§1.5) | The cities' direction; no game yet | [`city-district-design.md`](./city-district-design.md) |

**For code written against 1.3.5,** four changes can refuse or change what it did (§1.6):
- a terrain stamp with a key format 1 does not know is refused;
- `DynamicGeometryManager` refuses indices of the other width and vertices that are not whole;
- H1 changed four of the Hi-Z helpers, and the WGSL `occludedByHiZ` lost its `screenSize` argument;
- a group index past the device's `maxBindGroups` − 1 is refused when it is set.

The rest is opt-in. Without the new options, a standard engine's descriptors and draws are 1.3.5's (RD3, DLH6), and so
is every stamp's ground (SC7). Hi-Z is the exception: its fix changes what it culls.

**The size lines** the user set on 2026-12-14, about 4 % over item 26's sizes: the terrain's generation 10,750 B, the
whole `null-graph/terrain` 16,600 B, and `null-graph/city` 38,000 B (§1.8).

## 1. What is new

### 1.1 A reversed depth (item 25)

**The user's decisions** (2026-12-07, "ok yes u can accept recommendation and continue"; the design's §15):
- **Q1, where the convention lives (B):** on the engine and the pass. Every stock module follows its pass, and a
  mismatch is refused.
- **Q2:** opt-in, `init({ reversedDepth: true })`.
- **Q3 (A):** its own release, built next; whichever of this and Hi-Z's fix was ready first would take 1.3.6.
  Superseded on 2026-12-14 by one 1.3.6 with every item built.
- **Q4 (A):** Hi-Z refused on a reversed engine for now.
- **Q5 (A):** NG-25's first half and NG-30 in this release. NG-25's second half came with NG-42 (§1.2); NG-26 later.

**Why:** far from the origin, a standard depth loses the order of surfaces close together, because the projection's
depth row cancels in f32. Take AX-35's scene: a board 3.7 km from the origin, seen from 12 m. Square on, a layer
0.5 mm over it lost 24 to 40 % of its pixels to the board at each near plane from 0.05 to 0.5 m, and up to 69 % at
70°, on both GPUs (RZ0, and RZ1a through the library). Reversed, in `depth32float`, no layer of 1 mm or more loses over
0.1 % from 3 to 100 m, and 0.5 mm holds to 30 m (RZ1b, RZ1c).

- **The engine:** `init(canvas, { reversedDepth: true })` makes the depth texture `depth32float`. The engine reports
  `engine.reversedDepth` and `engine.depthFormat`. A main-screen pass clears its depth to 0, the far plane.
- **The camera:** `new Camera(fov, aspect, near, far, { reversedDepth: true })`, with a finite far plane. The camera
  block is unchanged: `proj` carries the convention, and no GPU struct changes.
- **Passes:** a pass of one's own says what its depth holds, with `reversedDepth` and `depthFormat`.
- **Batches:** given no compare or format, a batch takes `'greater'` in a reversed pass, and the pass's depth format.
- **Refusals, each naming the fix:**
  - a standard camera on a reversed engine, and a reversed camera without a finite far plane;
  - a reversed depth cleared to anything but 0;
  - a batch drawn through the engine's camera into a depth pass of the other convention;
  - a pipeline of another format than its pass declared.
- **Every stock module follows its pass:** text (both systems), the sky and the stars, the debug drawings, visibility's
  draws, the terrain, picking, the post chain and its depth readers (SSAO, Outline, Bokeh), and the aerial perspective.
  Light views (cascades, probes) stay standard.
- **For modules of one's own:** `isReversedDepth(pass, engine)` and `nearerCompare(reversed, orEqual?)` in core. In
  post, the composer gives every pass with a depth input `NG_DEPTH_FAR` and `ngViewDistance(d)`, and `DeclareContext`
  gains `reversedDepth`. `chain.sceneAttachments()` carries the convention and format.
- **A standard engine is unchanged:** every pipeline descriptor, pass attachment and clear is 1.3.5's, key for key
  (RD3). The core guide's reverse-Z by hand still works: a reversed camera on a standard engine is not refused.
- **Two of Axion's requests with it:**
  - **NG-25, its first half:** `ShadowConfig.visibility` is optional in the types, as it was at run time, and the
    shadows guide's §2 says so.
  - **NG-30:** `VisibilitySystem.destroy()` takes its draw batches out of their passes and its stages out of the
    engine. Before, it freed the buffers only, and a pass that outlived it drew freed buffers.

The guide: [`api/core.md`](./api/core.md#a-reversed-depth-136), and a paragraph in each module's guide.

### 1.2 The draw loop (item 28)

**The user's decisions** (2026-12-13, "ok yes u can accept recommendations and continue"; the design's §14):
- **Q1, scope:** one item, holding TS-11's three asks, TS-10, NG-40 and NG-42. Out: NG-10's draw count,
  `multi-draw-indirect`, and the materials' shared groups.
- **Q2 (A):** a bundle is opt-in per pass, and the engine checks each frame whether to record it again.
- **Q3:** `group0` is given as entries or as a group. With it the engine makes no instance storage.
- **Q4:** TS-11's third ask is served by a shared `group0` and `firstInstance`, not by a storage option.
- **Q5:** both phases in one release. Superseded on 2026-12-14: in this 1.3.6.

The guide: [`api/core.md`](./api/core.md#the-draw-loop-ranges-offsets-a-group-0-of-your-own-and-bundles-136).

**The loop sets only what changes (TS-11's first ask).**
- A pass's encoder keeps its pipeline, groups and buffers from one draw to the next. So the loop makes a call only when
  it changes one: the pipeline, a group at an index, the vertex buffer, or the index buffer with its format.
- **Each draw sees what it saw in 1.3.5.** DLH1 checks this over 300 random scenes, three frames each, with batches
  changed between frames: 20,669 draws, the encoder's state and arguments at each equal to the old loop's, stale
  entries included. The new loop made 37,267 fewer calls. None of its calls set what was already set, and none was
  overwritten before a draw read it. The old loop made 31,633 of the first kind and 6,109 of the second on the same
  batches.
- **A batch's custom groups are walked by index**, from 0 to the device's `maxBindGroups` − 1. The old walk, `for…in`,
  allocated 152 to 168 bytes for each batch, each frame (DL0). Now a frame allocates nothing for a batch (DLH5).
- **A custom group 0 still replaces the batch's own,** and the batch's own is no longer set first: no draw could read
  it.

**A batch's draw says where it starts (TS-10, NG-40).**
- **Many meshes in one buffer:**
  `setBatchGeometry(batch, vertices, indices, count, format, { firstIndex, baseVertex })`. `baseVertex` may be negative.
  The range is checked against the index buffer.
- **A direct batch's `firstVertex` and `firstInstance`,** in its config.
- **Many batches' arguments in one buffer:** `indirectBuffer` and `indirectOffset` in an indirect batch's config. The
  buffer is checked as a compute stage's is: `INDIRECT` usage, an offset that is a multiple of 4, and 20 bytes of room.

**A group 0 of your own (NG-42, TS-11's third ask, NG-25's second half).**
- **`group0` in a batch's config:** entries, made into a group from the pipeline's layout 0, or a group, taken as it is
  so batches of one pipeline share it.
- **No instance storage with it:** `strideFloats`, `maxInstances`, `cameraBuffer` and `storage` are refused with it,
  `storageBuffer` stays undefined, and `updateBatchData` refuses the batch. The caller writes its records and sets
  `currentInstanceCount`. Without `group0`, `strideFloats` and `maxInstances` are required, as before.
- **Every object of a pipeline from one buffer of each kind:** a shared `group0` over one records buffer, each batch
  its `firstInstance` and its range. The guide's example is type-checked and run by the tests (DLH8).
- **Item 25's camera check** treats `group0` entries that bind the engine's camera buffer as the engine's camera. A
  group, or entries binding another camera, are the caller's to match.

**A pass drawn from a bundle (TS-11's second ask).**
- **`bundle` on a pass:** `true` on a main-screen pass, whose targets are the engine's; on another pass, its targets,
  `{ colorFormats, depthStencilFormat, sampleCount }`. The draws are recorded once into a render bundle, which each
  frame replays.
- **The engine checks; the caller declares nothing.** Each frame it compares two things with the last recording's:
  - Σ: every field the loop reads of each batch, in the pass's order (DLH2 holds the two lists together);
  - the targets, by value, with the depth attachment's read-only flags.

  When anything differs it records again. `updateBatchData`, a field written by hand, and a batch added, removed or
  moved are all seen. What buffers hold is not compared, since the bundle reads it at replay: instance data, and the
  arguments a cull writes.
- **`pass.bundleRecords`** counts the recordings. One more every frame says the bundle buys nothing on that pass.
- **A replay allocates nothing for a batch:** 333 bytes a frame in all, at 100 batches and at 2,100 (DLH5).
- **A bundle cannot set a viewport.** `createBatch` refuses a batch with one in a bundled pass. One set by hand is
  refused at the next frame, naming the batch, and at each frame after while it stays.
- **The check and any recording come before the pass begins.** So a refusal leaves no pass open and takes no screen
  texture.

**Also.**
- **`RenderBatch.label`:** its config's label, else `"<pass> #<n>"`. The refusals name the batch with it.
- **`DRAW_INDEXED_INDIRECT_BYTES`** (20), exported from core, as `DISPATCH_INDIRECT_BYTES` is.
- **The new fields of `RenderBatch`:** `firstIndex`, `baseVertex`, `firstVertex`, `firstInstance` and
  `indirectOffset`, all 0 by default.
- **Unchanged by default:** without the new options, every draw's arguments are 1.3.5's, argument for argument (DLH6),
  and the state at each draw is the old loop's (DLH1). No shader and no GPU struct changed.

**Refusals,** each naming its batch, stage or pass, and the fix (the design's §11):
- `group0` with `cameraBuffer`, `storage`, `strideFloats` or `maxInstances`; neither `group0` nor both sizes;
  `updateBatchData` on a batch whose `group0` is given;
- an arguments buffer that is not an indirect batch's, lacks `INDIRECT`, has too little room, or an offset that is not a
  non-negative multiple of 4; an `indirectOffset` without a buffer;
- `firstInstance` and `firstVertex` that are not non-negative integers, or are given to an indirect batch;
- a range past the index buffer, one that is not integers, or one given to an indirect batch;
- a group index past the device's `maxBindGroups` − 1, or not an integer, by `setRenderPassBindGroup`,
  `createTextureBindGroup`, `attachMaterial` and `setComputePassBindGroup` (§1.6);
- `bundle: true` off screen, targets on screen, a count of colour formats that is not the color attachments', a depth
  format missing, given without a depth attachment, or other than the pass's `depthFormat`; a viewport in a bundled
  pass.

### 1.3 Hi-Z keeps what its pyramid shows (item 23's H1)

**The fault.** Hi-Z occlusion culled visible objects. The design found six faults, F1 to F6. On both GPUs HS0 saw 33
open spheres culled, and on the CPU HS1 culled 60 to 81 % of visible objects at eight sizes. H1 fixes four:
- **F1:** level 0 had the depth's size, and its kernel read the depth at about twice the footprint's position.
- **F2:** `hiZMipCount` gave one level more than WebGPU allows whenever the larger side is not a power of two (1920,
  1366, 1280, 2560, 3840 …), and the texture was refused.
- **F3:** an odd side dropped a level's last row or column, which culls more.
- **F5:** the atlas remap was computed and never used, so a draw whose `hizRect` is not the whole texture sampled the
  wrong rectangle.

**Now** (the design's §6 and §8; decided by the user on 2026-12-06):
- **Level 0 is a power of two on each side,** its texels near square: `hiZBaseSize(width, height)`, 1024 × 512 for a
  1920 × 1080 or a 1366 × 768 depth.
- **Each texel holds the farthest depth of every pixel it covers,** odd edges included.
- **The cull** picks its level from the footprint in level-0 texels, in integers, as the WGSL does, and reads through
  the atlas remap.

**The helpers changed with it,** all exported from `null-graph/visibility`:
- `hiZBaseSize(width, height)` is new.
- `hiZMipCount` and `hiZMipSize` count and size that pyramid, never a level more than WebGPU allows.
- `hiZLevelForFootprint(size, maxLevel)` takes the footprint in level-0 texels, where it took screen pixels.
- The WGSL `occludedByHiZ(c, r, cam, hizMaxLevel, hiz, hizRect)` no longer takes `screenSize`. A cull shader of one's
  own that calls it drops that argument.
- Where the visibility system takes a `screenSize`, it now sizes the levels of detail alone.

**Not yet** (H2 and H3, in a later release; the design's Q2):
- **F4:** under perspective the footprint is too narrow, by sec θ on each axis away from the view's centre (29 % at the
  side edges of a 16 : 9 view at 60° vertical), and even on the axis for a large or near sphere. So Hi-Z can still
  cull such a sphere while part of it shows.
- **F6:** `lightViewOcclusion: true` in the shadows culls casters against the camera's depth, or throws a `TypeError`
  when the visibility system has no Hi-Z. Leave it off.
- **Hi-Z on a reversed engine** stays refused (§1.1, Q4).

### 1.4 Orion Racer's requests, through Axion (item 26)

Orion Racer, a second game on Axion, never imports null-graph. Axion raised its requests here as NG-46 to NG-49, from
its OR-2, OR-9, OR-10 and OR-12, and passes what ships through its own subpaths. **The user's decisions** (2026-12-11,
"ok yes u can accept recommendations and continue"; the design's §14): Q1 to Q10 as recommended. Q10's two releases
were superseded on 2026-12-14 by this one.

**Dynamic geometry uploads a view's own bytes (NG-46).**
- `DynamicGeometryManager.addMesh` wrote each view's buffer from its start, whatever its `byteOffset`, so a mesh given
  as a view into a larger buffer uploaded another mesh's bytes. It now uploads the view's own range.
- An odd `uint16` index count is padded, so every write keeps WebGPU's 4-byte rule. Before, the upload threw.
- An index array of the other width, and a vertex array that is not a whole number of vertices, are refused, each
  naming the fix (§1.6).
- A failed index allocation frees the vertex room it took.
- `indexFormat` is public and read-only. [`api/geometry.md`](./api/geometry.md#dynamicgeometrymanager) documents the
  manager.

**Smooth corridors (NG-47).**
- **`smooth: true` on a corridor:** its target height, weight and slope blend the segments near each point, continuous
  everywhere: across segments, round bends, and where two parts of it come near each other (S2, strips gated by
  distance, with a fallback at sharp turns).
- **Why:** format 1's corridor takes the nearest segment, so its target jumps across each joint's bisector. Orion Racer
  measured slope steps off its roads' centre lines of up to 19 % at 6 m and 29 % at 8.5 m, every 4.3 to 4.7 m, and
  more points did not help.
- A smooth corridor whose last point equals its first is a loop. Mid-segment, its heights and slopes are format 1's,
  to the bit (SC3).
- The guide: [`api/terrain.md`](./api/terrain.md#a-smooth-corridor-136).

**A grade limit on a flatten (NG-48).**
- **`maxGrade` with `maxFalloff`:** where the gap between the target and the ground is large, the falloff widens so
  the shoulder is no steeper than `maxGrade`, up to `maxFalloff`, so the reach stays finite.
- **Why:** a smoothstep falloff's steepest grade is 1.5 × gap / falloff, with no bound. Orion Racer measured its
  shoulders at 226 % (red-rock) and 196 % (caldera) at p99, and up to 657 to 789 %.
- On level ground, with `maxGrade` 0.35, the steepest shoulder is 0.344; without the limit it was 1.875 (GL2).
- The guide: [`api/terrain.md`](./api/terrain.md#a-grade-limit-136).

**Beside them.**
- **`stampExtent(stamp)`** is exported from `null-graph/terrain`: the stamp's reach in its anchor frame, with any
  `maxFalloff`. Axion had copied it, and its copy would miss a widened reach.
- **`TERRAIN_FORMAT` stays 1** (Q3). A library before 1.3.6 ignores `smooth`, `maxGrade` and `maxFalloff` without a
  word and gives format 1's ground, so a game that uses them needs 1.3.6. From 1.3.6 a key format 1 does not know is
  refused, typos included: `Stamp 40: key 'smoth' of its corridor shape is not part of format 1.`
- **NG-49** (roads over and under themselves, tunnels, overhangs, islands) is answered in the design's §8, without
  code: the terrain pieces, after Axion's C12, bridges first. **NG-50** is noted in §9.

**What it costs:** on Orion Racer's four valleys, a finest tile in a smooth road's reach costs 42 to 62 % more; an
exact shortcut beyond the reach halved it. A point query costs 5 to 7 % more.

### 1.5 Districts (item 22's G1)

The first phase of the cities' second slice, a Manhattan district on the ground (the study's option A, chosen by the
user on 2026-12-06):
- **`DistrictLayout`,** with `district`, `cell`, `roads`, `stamps`, `covers` and `bounds`; **`checkDistrictRecipe`**;
  **`DISTRICT_FORMAT`**; and their types, exported from `null-graph/city`.
- **Districts** of 1 to 2 km on a lattice of whole columns, each with a frame, a street spacing and a character.
  Their borders come first: neighbours from exact in-circle tests (in BigInt when f64 cannot decide) with a tie rule,
  each vertex made once, so both sides of a border hold the same bits. Arterials run along the borders.
- **Inside each district:** a jittered grid of streets, clipped to the district by half-planes, with avenues and
  dropped segments, and blocks between them. Streets are roads that pass `checkRoad`. Stamps take ids in the layout's
  range above 2^31, by 1.3.5's rule.
- **Columns stay independent,** as 1.3.5's are: a column alone equals the same column in a sweep, forward, reversed
  and over two workers, and in every engine (DH1 to DH4).
- **No guide yet:** the design documents districts until G5 grows `docs/api/city.md`. Lots and massing (G2), the draw
  (G3) and the query (G4) come first.
- **Cost:** 16 columns of the hill fixture take about 1 s cold.

### 1.6 What can change for code written against 1.3.5

- **Terrain:** a stamp or shape with a key format 1 does not know is refused by name. 1.3.5 ignored it (§1.4).
- **Dynamic geometry:** `DynamicGeometryManager` refuses an index array of the other width and a vertex array that is
  not a whole number of vertices. 1.3.5 took both without a check (§1.4).
- **Hi-Z:** `hiZLevelForFootprint` takes level-0 texels; `hiZMipCount` and `hiZMipSize` follow the new pyramid; the
  WGSL `occludedByHiZ` lost its `screenSize` argument; the pyramid's texture has the new size (§1.3).
- **Group indices:** a group index past the device's `maxBindGroups` − 1, or one that is not an integer, is refused
  where it is set. 1.3.5 set it, and WebGPU raised a validation error (§1.2).

### 1.7 Not in this release

- Hi-Z's H2 and H3 (F4, F6), and Hi-Z on a reversed engine (§1.3).
- An infinite far plane, a reversed depth by default, and a `depth32float` standard engine (the reversed-depth
  design's §12).
- NG-10's draw count, `multi-draw-indirect`, and the materials' shared groups (the draw-loop design's Q1).
- The districts' G2 to G5, and their guide (§1.5).
- NG-49's pieces, after Axion's C12; NG-50 (§1.4).

### 1.8 Sizes

The production build of the final tree, each entry minified and gzipped, against npm's 1.3.5:

| Entry | 1.3.5 | 1.3.6 | Change | From |
|---|---|---|---|---|
| core (`dist/index.js`) | 11,225 B | 14,266 B | +3,041 B | the reversed depth +686 B; the draw loop +2,355 B |
| `null-graph/city` | 25,729 B | 36,647 B | +10,918 B | the districts; the terrain's NG-47 and NG-48, which it bundles |
| `null-graph/terrain` | 13,191 B | 15,946 B | +2,755 B | NG-47, NG-48 |
| `null-graph/geometry` | 7,040 B | 7,363 B | +323 B | NG-46 |
| `null-graph/visibility` | 15,101 B | 15,382 B | +281 B | H1; the reversed depth |
| `null-graph/environment` | 49,945 B | 50,203 B | +258 B | the reversed depth |
| `null-graph/shadows` | 15,624 B | 15,850 B | +226 B | H1's shaders, which it bundles |
| `null-graph/post` | 19,813 B | 20,000 B | +187 B | the reversed depth |
| `null-graph/picking` | 4,195 B | 4,323 B | +128 B | the reversed depth |
| `null-graph/text` | 10,421 B | 10,500 B | +79 B | the reversed depth |
| `null-graph/debug-ui` | 5,876 B | 5,952 B | +76 B | the reversed depth |

- **Unchanged, byte for byte:** agents, cameras, film, inference, lights, loaders, materials, physics, `post/layout`
  and profiler.
- **`null-graph/terrain/draw`** is 1.3.5's code under other minified names: 30,685 B either way, 12,051 B gzipped.
- **Core's draw loop** is in core's entry alone: the extras import core's classes as types, or reach the engine at run
  time. At gzip's level 9 it is the loop and the draw 1,162 B, and the bundle 1,189 B.
- **The size lines:** EH10 and FH10 bundle their entries from the sources, as the tests always have: the terrain's
  generation 10,338 B (line 10,750 B), the whole terrain 15,963 B (16,600 B), the city 36,678 B (38,000 B), and the
  terrain's draw 12,042 B (12,250 B).

## 2. How it was checked

### On the final tree

**Each item was committed alone,** its tree holding that item's changes alone, besides files that are not the
library's, and checked on that tree before its commit: `tsc` through the build, and that item's headless suites. The
final tree equals the working tree where the items were built, file for file, but for 1.3.5's note, whose status was
brought up to date.

**Headless:** the twenty suites exit 0 on the development build: 1.3.5's eighteen, `test:depth` and `test:drawloop`.
Among them `test:terrain` runs 45 tests, `test:city` 25, `test:agents` 149 and `test:film` 116.

**On a GPU:** the matrix, each adapter named, with no WebGPU error:

| Host | Suites | Checks |
|---|---|---|
| Node/Dawn, AMD iGPU (gcn-5, D3D12, driver 31.0.12002.1002) | 23 of 23: 20 suites and 3 render scenes | 599 |
| Node/Dawn, GTX 1650 (turing, D3D12, driver 32.0.15.8183) | 23 of 23 | 599 |
| Chrome, AMD iGPU | 19 of 19; `film` runs in Node only | 582 |

- 1.3.4's matrix had 506, 506 and 489. The difference is three new suites, `geometry` (6), `depth` (32) and `drawloop`
  (50), and H1's five visibility checks.
- **Item 25's Chrome sweep,** cut short on 2026-12-07 by low memory, is complete: every suite passes in Chrome.
- **`inference` passes on the GTX 1650** (17 of 17). Item 25's run there failed two of A29's checks with ONNX Runtime
  1.29's graph-capture fault ([`agents-ort-design.md`](./agents-ort-design.md) §14), which nothing here touches.

**The production build** (`npm run build:lib:prod`): two builds, one hash, all 269 files of `dist/` equal. Core's
`dist/index.js` is 46,679 B, sha256 `4e6ed233…`, and §1.8's sizes are this build's.
- On it, Node/Dawn on the AMD iGPU passes the whole matrix, 23 of 23, 599 checks, with no WebGPU error.
- 19 of the 20 headless suites pass on it. Text fails WT4 alone, which expects the minifier's class name in a message
  that is correct, as on every production build since 1.3.0.

### Item by item, when built

**A reversed depth** (2026-12-07):
- **`test:depth`:** 28 checks over two files. RD1, RD2: the projection, its inverses and its six planes, against f64,
  for 100 eyes up to 4 km out. RD3: without the option, the depth texture and every descriptor, clear and default are
  1.3.5's, key for key. RD4, RD5: a reversed engine's texture, clears and compares, and every refusal. RD6: each stock
  module on a reversed engine, through a recording device. RD7: `ngViewDistance` in f32 against f64.
- **The suite `depth`,** 32 checks on each host:
  - **RZ1:** AX-35's layers through the option. The standard control loses up to 69.3 % (69.4 % on NVIDIA). Reversed,
    nothing is lost, through the main pass, a pass of one's own and a chain's scene pass alike.
  - **RZ2:** the terrain, the grid, world text, the sky and the stars, 3 km out. The reversed picture is the standard's:
    no pixel more than 1/255 apart.
  - **RZ3:** SSAO, Outline, Bokeh and the aerial perspective. At the origin the reversed picture is the standard's, no
    pixel more than 2/255 apart. 2.5 km out, the reversed engine still draws the standard picture of the origin, 0.007 %
    of pixels apart; the standard engine there is 0.07 % (AMD) to 0.2 % (NVIDIA) apart.
  - **RZ4:** picking over two cubes. The nearer wins on both engines. 2.5 km out, the reversed hit is 9.7·10⁻⁶ of its
    distance off the cube, and the standard's 1.4·10⁻³.
  - **RZ5:** shadows. The cascades are the same bit for bit on both engines, and the receivers' picture is the
    standard's.
- **Seen failing:** 21 mutants (`npm run test:depth:mutants`), C1–C13 in core and M1–M8 in the modules, each killed on
  both GPUs from a green baseline of 60 checks.
- **Found, not changed:** `Primitives.createPlane` builds both faces of its quad, and a batch culls none by default.
  So in a pass with a depth the two faces fight. It is older than this release.

**The draw loop** (2026-12-13 and 14):
- **`test:drawloop`:** 23 checks over two files, every one seen failing before its code or under a mutant. DLH1, the
  loop over random scenes against the old loop; DLH2, Σ reads every field the loop reads; DLH3, each of 19 batch
  fields, 3 changes to the list and 5 to the targets records exactly once, and nothing changed records nothing; DLH4,
  every refusal, its message verbatim; DLH5, nothing allocated for a batch; DLH6, the defaults make 1.3.5's draws;
  DLH7, `group0` as entries and as a group, an arguments buffer, NG-25's caster, item 25's camera check; DLH8, the
  guide's example.
- **The suite `drawloop`,** 50 checks, each comparison to the byte, each with a control that must differ: DLG1, Tessel's
  scene, Axion's and a fully shared one draw the old loop's picture, direct and bundled; DLG2, a bundled pass through 19
  changes, each recorded once and seen in the picture; DLG3–DLG5, NG-40's offsets, TS-10's ranges (a negative
  `baseVertex` too), `firstVertex`, and a shared `group0` with `firstInstance`; DLG6, a pass of its own in
  `rgba16float` and `depth32float`, bundled.
- **Seen failing:** 28 mutants (`npm run test:drawloop:mutants`), each killed on AMD and on NVIDIA from a green
  baseline of 73 checks.
- **Timed** (on AC, the machine quiet; the design's DL0, DL1, DLG7). The page's CPU time a frame in Chrome 158 on the
  AMD iGPU; the GTX 1650 gives the same to within 8 %:

  | Scene | 1.3.5's loop | 1.3.6, direct | 1.3.6, bundled |
  |---|---|---|---|
  | Tessel's, a batch for each object, 500 batches | 0.57 to 0.64 ms | 0.37 to 0.555 ms | 0.095 ms |
  | Axion's, indirect with a group 0 each, 2,000 batches | 3.1 to 3.3 ms | 1.09 to 1.13 ms | 0.24 ms |
  | Everything shared (TS-10's ranges, one `group0`, `firstInstance`), 2,000 batches | not possible | 0.285 to 0.29 ms | 0.14 ms |

  - **DLG7 found a fault, now fixed.** In Chrome the direct loop at first cost more than 1.3.5's on Tessel's scene. In
    V8's own trace, the spike's copy of it was compiled 271 times in a 21-second run and thrown away 270 times, at its
    read of the groups held between frames, reset at each with `fill(undefined)`. With `fill(null)` the loop stays
    compiled, in TurboFan. Timed again on all four hosts, the direct loop now costs less than 1.3.5's in Chrome, in
    every scene on both GPUs. Node's V8 does not show the fault, so no headless test guards it; the spike re-checks it.
  - **The bundle's check reads first:** a comparison a field, up to the first batch that differs. A replayed frame
    costs 27 to 48 % less than with its first form, in Chrome at 500 and 2,000 batches, on both GPUs.
  - On Tessel's scene the direct loop's gain depends on what the loop drew before: 0.37 ms where it came first, 0.515
    to 0.555 after three other scenes.

**Hi-Z's H1** (2026-12-06):
- **Headless,** in `test/visibility-cull.test.mjs`: U3b re-pinned to 11 levels; HZ1, 16,384 sizes with no violation;
  HZ2, at 8 sizes and every level no pixel missing and none extra; HZ3, the invariant over 36,000 footprints at
  1920 × 1080 and at 1366 × 768, no visible sphere culled, where the smallest candidate fix (A1) culls 209 and 120;
  HZ3b, a footprint rounded across a texel edge; HZ5, the level in integers; HZ6, the generated WGSL. Each check runs
  the broken version it guards against and requires it to fail. `visibility-lod`'s hash of the occlusion cull is
  re-pinned, with its reason.
- **On a GPU,** the suite `visibility`, 16 checks: V8 at 256 × 256 and 1366 × 768, V9 at 1920 × 1080 with no WebGPU
  error, V10 the pyramid equal bit for bit to the CPU's mirror (11 levels, 699,051 texels), V11 the atlas remap.
- **Seen failing:** the seven mutants of `test/visibility-hiz-mutants.mjs`, M1, M2 and M4 to M8, each killed on both
  GPUs (M3 is H2's).
- **The build's GPU time** (HS2) is a smoke run only. At the size each can take, H1's build costs 43 % of 1.3.5's on
  AMD and 64 % on NVIDIA. The measure the design asks for, on a quiet machine, is still to take.

**Orion Racer's requests** (2026-12-11):
- **NG-46:** GM1, 9 checks with a fake device that keeps bytes, all 9 failing on the code before; GM2, the suite
  `geometry`, 6 checks on each host.
- **NG-47, NG-48:** `test/terrain-corridor.test.mjs` (in `test:terrain`), SC1 to SC10 and GL1 to GL3. Six fail on
  the code before; SC2, SC3, SC5 and SC6 check properties format 1 already has, and each was seen failing on one of
  nine mutants. EH1's format-1 goldens are unchanged (SC7), and the smooth fixtures have a golden of their own (SC8),
  equal in nine engine runs (EH2: Node and Chrome with and without the JIT, Edge, and SpiderMonkey and Bun with and
  without).
- **The port:** on 6,000 points of each of Orion Racer's seven corridors (four roads, three valley floors), no height
  and no gradient differs from the spike's prototype.

**Districts** (2026-12-06):
- **`test/city-district.test.mjs`** (in `test:city`): DH1, 24 columns from near 0 to the ends of i64 equal to their
  goldens; DH3, forward, reversed and over two workers the same bytes; DH4, 7 × 7 columns, one owner a record; DH5,
  1,074 districts with whole blocks clear of each other and of every bed; DH11, 18 refusals by name; DH12, a game's
  choice for one district changes no column past its reach; DH14, borders against an independent Delaunay.
- **DH2:** equal in nine engine runs (`node test/terrain-engines.mjs --suite district`).
- **Seen failing:** 16 mutants (`npm run test:city:mutants`), each failing its test. Building G1 also found and fixed
  three bugs: streets sampling heights beyond i64, caps checked after heights, and FH9 not reading subfolders.

## 3. For Tessel

- **TS-11's first ask:** the pipeline is set once a pass, and nothing is allocated for a batch.
- **The cost,** its R3 shape at 500 batches in Chrome 158 on the AMD iGPU: 1.3.5, 0.57 to 0.64 ms a frame; direct,
  0.37 to 0.555; bundled, 0.095. The bundle is the gain. The direct loop's gain depends on what else the loop draws
  (§2).
- **Its third:** with its records in one buffer, which its `RecordStore` keeps, behind one `group0`, and its meshes in
  one buffer (TS-10), a batch is one draw beside its group 1.
- **Its second:** `bundle: true` on its scene pass. A frame that changes only buffer contents replays, and one that adds
  or removes an object records once.
- **Pin:** 1.3.6, once it is published.

## 4. For Axion

- **AX-35, Axion's C19.2,** as its `depth-and-motion-design.md` §4.2 plans it, with less written by hand:
  - `init(canvas, { reversedDepth: true })`: the main screen pass is then `depth32float` and clears to 0 by itself.
  - Every camera made with `{ reversedDepth: true }`; its 8,000 m far plane stays.
  - With a chain, the scene pass from `chain.sceneAttachments()`, the chain made with
    `{ gbuffer: { depth: engine.depthFormat } }`. The convention and the format come with the attachments.
  - Its own pipelines leave the compare out or write `'greater'`, and the skies at z = 0 `'greater-equal'`. Their
    format follows the pass.
  - The ground, the text and the stock Outline follow their pass, with nothing to pass them. The casters stay as they
    are: light views keep the standard depth.
  - Measured here 2.5 km from the origin: a pick lands 1.4·10⁻³ of its distance off the surface on a standard engine,
    and 1.0·10⁻⁵ on a reversed one (RZ4).
- **NG-42:** `group0` entries replace each plain-pipeline twin and the custom group 0 that relied on the loop's order.
- **NG-40:** one arguments buffer for each list, its levels and casters at offsets, cleared by one write. Its culls
  then need no `preClearBuffers`.
- **The cost,** its shape at 2,000 indirect batches in Chrome 158 on the AMD iGPU: 1.3.5, 3.1 to 3.3 ms a frame;
  direct, 1.09 to 1.13; bundled, 0.24.
- **The bundle:** `bundle` on its scene pass, and on cascade passes it makes, with their depth-only targets. Every draw
  is indirect, so a frame replays unless cells stream in or out.
- **For Orion Racer's lines,** through its `./ground`: the new stamp fields `smooth`, `maxGrade` and `maxFalloff`, and
  `stampExtent` in place of its copy.
- **Before pinning,** check that no stamp it builds carries a key of its own: format 1 now refuses it (§1.6).
- **Pin:** 1.3.6, once it is published.

## 5. For Orion Racer, through Axion

- **OR-10, its shoulders:** `maxGrade` with `maxFalloff` on its road flattens, once Axion passes them.
- **Its seams:** `smooth: true` on its road corridors. Its loops need no flag: a smooth corridor whose last point equals
  its first is one.
- **NG-46:** a mesh given as a view into a larger buffer now uploads its own bytes.
- **Its recorded laps keep their ground:** both options are off by default, and format 1's ground is unchanged to the
  bit.
- **NG-49,** the pieces, waits on Axion's C12 (§1.4).
