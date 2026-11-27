# Terrain's shape for Nekobin's world through Axion (Cycle E, E0: the first analysis)

**Status: analysis only, 2026-11-26.** No code, no spikes run, nothing decided.

**Asked:** "Start Cycle E's E0 with an analysis only: the terrain's shape. Compare three options for Nekobin's world
through Axion: (a) a heightfield; (b) a heightfield plus authored pieces (floating islands, cave interiors as their
own streamed cells, stamped arches and overhangs); (c) full volumetric terrain … End with one recommendation and
the decision as options. Put it in null-graph's docs/ and add the decision to plan.md §5. No code."

**Decision:** [`work/plan.md`](./work/plan.md) §5, item 18. **What follows it:** E0's design proper (a formal
definition, the phases, the API), once the shape and the spikes of §8 are settled. That design will be
`docs/terrain-design.md`.

**Read for it:**

| What | Where |
|---|---|
| Axion's request NG-21 | `D:/orion-realms/axion-engine/docs/null-graph-requests.md` |
| Axion's ownership contract | its `docs/engine-and-game.md` |
| Axion's Cycle C, steps C8–C13 and D16 | its `docs/nekobin-roadmap.md` |
| Axion's coordinates, floating origin and seams | its `docs/architecture/SPATIAL-MODEL.md` |
| Axion's content sources | its `docs/architecture/workers/CONTENT-POOL.md` |
| Axion's terrain slice, F0.3 | its `docs/VERTICAL-SLICES.md` |
| Nekobin's world | `D:/orion-realms/nekobin/docs/game-design.md` |
| The portfolio's ground, noise and walker today | `D:/orion-realms/vikaskumarsingh.com/src/scene/` |
| Cycle E's place in this repository's plan | [`work/plan.md`](./work/plan.md) §3 and §5 item 15 |
| null-graph's planned terrain branch | [`architecture-tree.md`](./architecture-tree.md) |

**Numbers.** Every memory and time figure below is an estimate, derived from the assumptions written beside it. The
spikes of §8 measure them. Effort uses the use-case studies' scale: solo with coding assistants, full time.

| Size | Time |
|---|---|
| XS | under a week |
| S | 1–3 weeks |
| M | 1–2 months |
| L | 2–4 months |
| XL | more than 4 months |

---

## Summary

| | (a) Heightfield | (b) Heightfield + authored pieces | (c) Volumetric (voxels or SDF) |
|---|---|---|---|
| **Can make** | Hills, valleys, cliffs up to vertical; no overhang, cave, arch or floating ground | (a)'s, plus arches and overhangs (pieces), caves (interiors as their own cells, behind holes in the ground), floating islands (pieces), levels below ground (interior cells) | Everything, carved anywhere: caves, overhangs, arches, floating mountains, tunnels |
| **Resident memory, the 27-cell neighbourhood** (est.) | ~3–4 MB, or ~10–18 MB if every tile is a CPU mesh | (a)'s, plus a few KB of placements per cell, a shared piece library and interiors near the walker | ~30–65 MB |
| **Worker time** (est.) | ~0.1–0.2 s to fill a neighbourhood; ~1–2% of one worker while riding at 60 km/h | (a)'s; pieces load rather than mesh | ~5–13 s to fill; ~25% to over 100% of one worker while riding |
| **Level of detail and seams** | A quadtree per cell; seams by morphing (CDLOD) or skirts; solved, well known | (a)'s; pieces carry their own detail levels; joins are authored or stamped | Octree chunks; seams between detail levels by Transvoxel: the hardest of the three |
| **Byte-identical from a seed** | Straightforward, under one arithmetic rule | (a)'s, plus pieces as data in a fixed order | Possible, with more code under the same rule |
| **Surface query** (§2) | One surface per column | Several surfaces per column: ground, pieces, interiors | A signed distance: several surfaces, natural |
| **Effort** | M | M, then S–M per kind of piece, when pulled | L–XL |

**Recommendation (§9): (b).** Build its heightfield half now, which is what Nekobin's stretched line needs, behind a
surface query that already allows several surfaces per column. Add each kind of authored piece only when a Nekobin
line asks for it. Not (c). Nothing in Nekobin's design asks for volumetric ground, and (c) would cost about ten
times the memory and worker time, with the hardest level-of-detail seams.

**Against NG-21, engine-and-game.md and `plan.md` §5 item 15 (§7):** no conflict. One refinement: NG-21's "height
query" becomes a surface query, which on a heightfield is a height query.

---

## 1. What the world has to be

### 1.1 Nekobin's world

- **N1:**
  - the portfolio's valley, run as one cell of 4,096 m;
  - then the stretched line (Nekobin's Q2): about 6 km, six stations about 1.2 km apart over generated country, in
    cells of 1,024 m. That pulls Axion's C11–C13.
- **Later lines:**
  - the night line (N3), to stations "not on the day map";
  - nine themed lines (N6): Hanami, Inari, Tsukimi, Yukiakari, Momiji, Hotaru, Seigaiha (the coast), Urushi (a
    lacquer-craft town), Hyakki.
- **Nothing in the game design asks for caves, overhangs or floating ground yet.** Some later themes might.
- **The cat** is a body of 0.30 m radius. It walks on the ground, on platforms and inside moving cars, and it jumps,
  so it lands.

### 1.2 What Axion fixes

- **Coordinates:**
  - `position = { cell: ivec3 (bigint), local: vec3<f32> }`;
  - the CPU works in f64 metres;
  - the GPU gets camera-relative f32 through the floating origin. Each resident cell carries one offset, computed
    from integer cell differences.
- **Cells:** 1,024 m. Streaming loads the (2r + 1)³ = 27 cells around the camera, in 3D: "vertical freedom: space,
  caves".
- **Workers:**
  - a data worker generates each cell's ground, scatter and colliders;
  - a 60 Hz simulation worker runs the walker and the collision queries;
  - a render worker draws.
- **Seams between cells:** "globally-addressed deterministic functions (`noise3D(worldSeed, cell, localPos)`)", plus a
  halo of overlap that the render worker discards. That handles seams at one detail level, not between levels.
- **Content sources:** `procedural`, `network` and `authored` all return the same manifest, and the render worker
  cannot tell which made a cell.
- **Determinism, as promised:** "a link is a place: a URL reproduces an exact location, moment and run", along with
  shareable replays and checkable leaderboards. That reaches across machines and browsers.
- **Budget:** D17 is 16.7 ms on the GTX 1650 and 33 ms on the AMD iGPU, in Chrome at 1080p. The megabuffer holds 1M
  vertices and 3M indices.
- **Ground, until null-graph's terrain exists:** D16, open with the user, recommends porting the portfolio's height
  function per cell now and adopting null-graph's terrain when Cycle E ships.

### 1.3 What the portfolio does today

- **`height(x, z)`** is fbm of value noise over an integer hash (`noise.ts`), with sines for the road's line and a
  Gaussian hill.
- **`walkSurfaceY(x, z)`** returns the larger of `height` and the platforms' tops. That is a heightfield and authored
  pieces composed by taking the highest: **(b) in miniature**. But there is no window, so nothing can pass under a
  platform.
- **Two surfaces.** The walker stands on `height`, while the scenery stands on the drawn mesh (`drawnGround`).
- **A determinism finding:**
  - `noise.ts` uses only integer hashes, `Math.floor` and `+ − × ÷`, which are exact in every engine.
  - `layout.ts` uses `Math.sin`, `Math.cos`, `Math.exp`, `Math.hypot` and `**`, and `buildTerrain` uses `**`.
    ECMAScript leaves all of these "implementation-approximated".
  - So the ground repeats byte for byte within one engine, which is C8's exit. It is not promised to match between
    Chrome, Firefox and Safari, which "a link is a place" needs.

### 1.4 Rules every option must keep

| # | Rule | From |
|---|---|---|
| T1 | **Byte-identical content:** a cell's terrain is a pure function of the world seed, the cell, the game's recipe and its edits, with the same bytes in any worker, browser or machine. Generation and queries use only exact operations: `+ − × ÷`, comparisons, integer and bitwise operations, `Math.floor`, `ceil`, `trunc`, `round`, `abs`, `min`, `max`, `sign`, `imul` and `fround`, with a fixed order of evaluation. No `Math.sin`, `exp` or `pow`-like calls and no `**`, unless S10 shows a given one agrees everywhere; transcendental shapes come from fixed polynomials. | NG-21 ("byte-identical when made twice"); "a link is a place"; §1.3 |
| T2 | **Camera-relative drawing:** geometry is cell-local; offsets come from integer cell differences | NG-21; SPATIAL-MODEL §2 |
| T3 | **Seams:** watertight across cells and across detail levels | NG-21 |
| T4 | **A pure CPU query,** synchronous, in the simulation worker: the surface query of §2 | NG-21; C9; C12 |
| T5 | **Three-dimensional and optional:** terrain is one content source. It declares cells empty; streaming stays 3D; a scene without terrain loads none of it | engine-and-game.md §2 and §3; C8's gate; C13 |
| T6 | **The recipe is the game's** (noise parameters, the plain, the corridor along the line, pieces); the mechanism is the engine's and null-graph's | engine-and-game.md §2; C8 |
| T7 | **Budget:** one data worker keeps up at 60 km/h (C13's own question), and drawing fits D17 | C13; D17 |

---

## 2. The surface query

**Why not a single height.** A height answers "how high is the ground at (x, z)", one value per column. As soon as
anything is solid above other solid ground, a column has several surfaces: a platform over the ground (the portfolio
already has these), an arch, a floating island, a cave's floor under the hill. The walker then needs to know what is
under its feet: the first solid surface below it within reach, not the top of the column.

**Definition.** The **surface query** answers questions about the solid world near a point.
- **Pure:** the answer is a function of the cells' content (seed, recipe, edits, placed pieces) and the inputs alone.
- **The same bits** in every worker, browser and machine (T1).
- **Bounded:** each call has a measured upper cost (S13).
- **Inputs and outputs** are in Axion's canonical coordinates (cell plus f64 local).
- **Across borders:** a query that crosses a cell border reads the neighbouring cell's content. Because content is
  generated deterministically, a cell nobody has streamed can still be answered.

| Query | Asks | Answers | Serves |
|---|---|---|---|
| **support** | A point p, a step-up height u, a fall distance d | The highest solid surface between p.y − d and p.y + u: its point, normal, surface id and material; or none | The walker standing and landing; agents placed on the ground; spawning |
| **ray** | An origin, a unit direction, a length | The first hit: distance, point, normal, surface id; or none | The camera kept out of walls (C12); line of sight; a jump's landing preview |
| **contact** | A sphere or capsule | The deepest penetration into solid, with its depth and push-out normal; nothing when clear | Colliders (C12's "overlap") |
| **sweep** | A sphere moving from a to b | The first contact along the path: its fraction of the path, point and normal | The walker's moves (C12's "sweep"); fast bodies |
| **solid** | A point | Inside or outside, and the signed distance where one is defined | Spawning; "is this indoors"; audio occlusion |

**Rules that follow:**
- **One surface for feet, scenery and drawing.** The query answers on the finest detail level's triangulation, the
  surface the nearest tiles draw, and not on the raw noise between samples. The cat's feet and the trees then stand
  where the ground is drawn, which ends §1.3's two surfaces.
- **Fixed order.** Where several sources answer (ground, pieces, interiors), they are combined in a fixed order: by
  cell key, then by piece id. Never by the order they streamed in, which differs with the route taken.
- **It is C12's list, generalized.** C12 plans "overlap and sweep for a body, the ground's height under a point, a ray".
  Here "the ground's height under a point" becomes **support** within a window. On a heightfield, that is the height.

**Who owns what.**
- **Axion** owns the query as the walker's contract ("a walker consumes surface/contact queries … not a required
  railway or heightfield implementation"). It composes the answers of every source: terrain, colliders per cell, cars,
  agents.
- **null-graph's terrain** answers for the terrain.
- **Pieces and interiors** answer through Axion's colliders.

---

## 3. Option (a): a heightfield

**What it can make.**
- Hills, valleys, plains, terraces, riverbeds, the corridor along the line, and cliffs up to vertical (steep slopes
  stretch triangles, which triplanar texturing hides).
- Not overhangs, arches, caves, floating ground or levels below ground: one surface per column, by construction.
- **Enough for N1** and for every line whose ground is country.

**Memory and streaming per cell.** Assumptions: tiles of 64 × 64 quads (65² = 4,225 samples); a quadtree per
1,024 m cell, from one 16 m-spaced tile down to 0.5 m spacing near the camera; about 100 tiles resident over the
neighbourhood.

| Item | Estimate |
|---|---|
| Heights (f32) | 17 KB a tile |
| Packed normals | ~8 KB a tile |
| Material weights (4 × u8) | 17 KB a tile |
| **Per tile, total** | **~25–42 KB** |
| **Resident, about 100 tiles** | **~2.5–4 MB** |
| If every tile is also a CPU mesh (32 B a vertex) | +135 KB a tile, ~+14 MB, and 0.42M of the megabuffer's 1M vertices |
| CDLOD's alternative | One shared grid mesh, with heights read in the vertex shader |
| Edits | A few KB a cell |

- **Only the cells the ground passes through hold anything.** A column's heights have a minimum and a maximum, so the
  source declares the cells above and below it empty. Of the 27 cells, about 9 matter.

**Meshing cost in a worker.**
- **Assumption:** 0.2–0.4 µs a sample in V8 for a recipe like the portfolio's (6-octave value noise, the plain, the
  corridor). S11 measures it.
- **Per tile with its halo:** 67² samples, so ~1–2 ms.
- **A fresh neighbourhood:** ~0.1–0.2 s.
- **Riding at 60 km/h** (16.7 m/s): the finest ring of 32 m tiles moves on every ~2 s. That is ~4–8 new tiles a
  second, ~5–15 ms of worker time a second, so ~1–2% of one worker.
- **Meshing itself is trivial:** an index pattern shared by every tile, or none at all with CDLOD.

**Level of detail, and seams.**
- **Inside a cell:** a quadtree of tiles, three known ways to join levels:

  | Way | How it works | Its catch |
  |---|---|---|
  | Skirts | A curtain hangs below each tile edge | Cheap and robust; seen at grazing angles |
  | Stitched edges | Index patterns per neighbour combination | Neighbours must be at most one level apart |
  | CDLOD | Vertices morph to the coarser grid near each level's boundary (Strugar 2009) | Crack-free without stitching; heights sampled in the vertex shader |

- **Across cells:** the same three ways. The level is chosen by distance, which is continuous across a border. Border
  samples agree because they are globally addressed, and normals at a border agree because of the halo (Axion's
  overlap).
- **Clipmaps** are rings centred on the camera, which [`architecture-tree.md`](./architecture-tree.md) planned
  ("heightmap + clipmap LOD", v2.0, not started).
  - They are the fastest way to draw one large heightmap.
  - But their texels belong to the camera, not to cells. They fit neither Axion's per-cell generation, edits and
    bookkeeping, nor its floating origin's offsets.
  - **E0 should replace them with a quadtree per cell.**
- **The far field:** 27 cells show about 1–1.5 km. If the stretched line's views need more, a ring of cells beyond r
  can be drawn at the coarsest level only (S16).

**Byte-identical generation.**
- Straightforward under T1: the portfolio's `noise.ts` already uses only exact operations.
- What has to change is the recipe's `Math.sin`, `exp`, `hypot` and `**`. They are replaced by fixed polynomials, or
  kept only where S10 shows them identical in every engine.
- Heights stored as f32 through `Float32Array` round exactly. Normals use `Math.sqrt`, or are normalized on the GPU.

**The query.**

| Query | On a heightfield |
|---|---|
| support | The triangulation's height at (x, z), if it is inside the window; otherwise none |
| ray | Steps through the finest grid's cells, with an exact triangle test |
| contact | The closest point on the few triangles under the body |
| sweep | Conservative advancement |
| solid | y below the height |

Each costs tens to hundreds of nanoseconds from cached tiles, or a generation's worth (µs) when evaluated from the
function (S13).

**Agents and collision.**
- **Axion's walker and colliders:** through the query; the ground is one source among C12's colliders.
- **Axion's clock agents (C10):** take their y from support, a pure call.
- **null-graph's GPU agents:** read the ground through the field sensor that
  [`agents-direction-study.md`](./agents-direction-study.md) recommends (a per-cell texture of height and gradient).
  A heightfield is exactly a 2D field, so terrain becomes that sensor's second consumer.
- **Disc contacts** (`null-graph/physics`) stay on the XZ plane; slopes come from the field.

**Authoring (edits as data).** An ordered list of stamps per cell, applied after the base recipe:
- **Shape:** a disc, a rectangle, a spline corridor, or a small height image;
- **Falloff;**
- **Operation:** raise, lower, set, flatten to, smooth, paint material.

Each stamp is a few dozen bytes, versioned with the world. The flattening along the rail line is one such stamp,
computed from the network (game data).

**Effort: M.**

| Part | Size |
|---|---|
| Generation and stamps | S |
| Drawing with level of detail and seams | S–M |
| The terrain material (triplanar, layers by slope and height) | S |
| The CPU query | S |
| Fixtures and tests | S |

Axion's F0.3 ("noise heightfields meshed in the content worker, seams by global seeds and halo overlap", 1–3 weeks)
is a first slice of it, without detail levels, edits or the query.

---

## 4. Option (b): a heightfield plus authored pieces

**What it can make.** Everything (a) makes, plus:

| Feature | Made as |
|---|---|
| **Arches and overhangs** | Pieces (meshes with their own colliders), set into the ground by stamps that flatten or carve beneath them |
| **Caves** | A **hole** in the heightfield where the mouth is, an authored mouth mesh, and the interior as **its own streamed cell**, usually below ground (an `authored` source in Axion's content pool) |
| **Floating islands** | Pieces: a mesh, or a **double heightfield** (a top and an underside over a footprint, from the same seeded noise) with a small quadtree of its own |
| **Levels below ground** | Interior cells, reached through their mouths |

What (b) cannot do is carve caves anywhere into generated ground, or let the player dig. Every cave, arch and island
is placed.

**Memory and streaming per cell.**
- (a)'s ground, plus:
  - the cell's placements: id, transform, parameters, seed; a few KB;
  - meshes from a piece library shared by every cell; a few MB in all, with detail levels;
  - interiors only near their mouths: authored, sized by their content, from hundreds of KB to a few MB each;
  - colliders per piece: simplified shapes or triangle meshes, KB each.
- **Streaming uses Axion's 3D cells as designed.** C13's exit already asks for "occupied cells above/below ground".

**Meshing cost in a worker.** (a)'s, plus near nothing: pieces are loaded and placed, not meshed. A double-heightfield
island costs a small (a)-style quadtree.

**Level of detail, and seams.**
- The ground as in (a).
- Pieces carry detail levels of their own (null-graph's LOD chains and visibility's LOD bands).
- Joins between a piece and the ground are hidden by stamps under the footprint and by aprons.
- A cave mouth's join is authored to fit its hole, and an interior is drawn only through its mouth.
- None of this needs a new seam algorithm.

**Byte-identical generation.** (a)'s, plus:
- placements taken from `cellSeed` or authored data, exact by construction;
- pieces are bytes;
- the one new rule is the query's fixed order (§2): ties between the ground and a piece resolve the same on every
  route.

**The query.** The union of the ground and the cell's pieces and interiors, in fixed order:
- **support** returns the highest surface within the window among them;
- over a hole, the ground answers none, so support falls through to the interior's floor;
- **ray** takes the nearest hit, **contact** the deepest, and **sweep** the earliest.
- **Cost:** (a)'s, plus a lookup in the cell's piece index.
- The portfolio's `walkSurfaceY` is this already (ground and platforms by maximum), less the window.

**Agents and collision.**
- **Axion's walker and colliders:** as in (a), with pieces as more C12 colliders.
- **GPU agents** read a per-cell "walkable top" field with the pieces baked in. A herd cannot pass under an arch or
  reach an island, which herds do not need. Agents that need more than that call for a different sensor (§5).

**Authoring.** (a)'s stamps, plus:
- **placements:** a piece id, a cell-local transform, parameters and a seed;
- **holes**, as one more stamp operation;
- **interior cells**, as authored manifests.

All of it is data, small, and versioned with the world. Pieces themselves are made in a modelling tool, as the game's
content.

**Effort: M for the ground, as in (a), then S–M for each kind of piece, when pulled.**

| Piece | Size | Where most of the work lands |
|---|---|---|
| Holes and stamps under pieces | S | null-graph |
| Double-heightfield islands | S–M | null-graph |
| Piece colliders in the query | S | Axion's C12 |
| Interior cells behind mouths | M | Axion's C13 (streaming below ground) and its authored source |

---

## 5. Option (c): full volumetric terrain (voxels or SDF)

**What it can make:** everything. Caves carved anywhere, overhangs, arches, floating mountains, tunnels, levels below
ground, and digging if the game wanted it.

**Memory and streaming per cell.** Assumptions: chunks of 32³ voxels at 0.5 m at the finest level, to match (a)'s
detail (16 m chunks); an octree of levels. A ground surface on rolling hills crosses 2–3 chunks vertically per column.

| Item | Estimate |
|---|---|
| Samples (i8 distance + u8 material, with a border) | ~72 KB a chunk |
| Mesh (2–4K triangles) | ~70–150 KB a chunk |
| Resident chunks | ~200–300 |
| **Total resident** | **~30–65 MB**: about ten times (a) |

- Every one of the 27 cells can hold content, so all of them stream.

**Meshing cost in a worker.**
- **Assumption:** 0.5–1 µs a sample for 6 octaves of 3D noise (8 hashes an octave). S15 measures it.
- **Per chunk:** the field (35³ samples) takes ~20–40 ms, and marching cubes ~2–5 ms.
- **A fresh neighbourhood:** ~5–13 s.
- **Riding at 60 km/h:** each shift of a ring of chunks re-meshes ~10–30 chunks a second. That is ~0.25–1.35 s of
  worker time a second: up to more than one worker.
- So (c) likely needs Axion's deferred worker pool (M7), WebAssembly, or both. Moving the work to the GPU would break
  T1, since floats differ across GPUs.

**Level of detail, and seams.** An octree of chunks, joined by one of three methods:

| Method | How it handles seams |
|---|---|
| Marching cubes with Transvoxel's transition cells (Lengyel 2010) | Seam-free joins between levels, through a second, larger case table |
| Dual contouring | Keeps sharp features, but needs extra stitching across chunks and levels, and a QEF solve per cell |
| Surface nets | Simpler, but still needs seam handling between levels |

Across cells, chunks align to the 1,024 m cell (a power of two), so cell borders are chunk borders. This is the
hardest seam work of the three options, and it fixes (c)'s schedule.

**Byte-identical generation.**
- Possible under T1. 3D noise uses exact operations; marching cubes is a table lookup and linear interpolation.
- Vertices must be deduplicated by index, never by iterating a hash map.
- Dual contouring's QEF solves are sensitive numerics.
- More code under the rule, so more places to break it.

**The query.**
- Natural on a signed distance:
  - **support** steps down the column to the first zero crossing within the window;
  - **ray** is sphere tracing;
  - **contact** is the distance and gradient at the body's centre, the cheapest of the three options;
  - **solid** is the sign.
- **The cost:** each evaluation is a full 3D noise call (µs), unless it reads cached voxels (trilinear). A ray or
  support query can therefore cost tens of µs.
- The marching-cubes surface is not exactly the trilinear zero set, so the drawn and queried surfaces differ slightly
  (S13's gap).

**Agents and collision.**
- **Axion's walker and colliders:** through the query.
- **GPU agents** need a 3D field: a distance texture per chunk, sampled in the sense stage. That is a different
  sensor from the 2D field sensor, with its own memory and cost; it is far.

**Authoring.** Two ways:

| Way | What is stored | Its catch |
|---|---|---|
| CSG operations | Add, subtract and smooth-union primitives and noise volumes: light as data | Every operation adds to every evaluation |
| Sculpted voxel deltas | The changed voxels | Heavy, and they must be quantized to stay byte-identical |

Either way, authoring caves and overhangs well wants a 3D editor, a project of its own.

**Effort: L–XL.**

| Part | Size |
|---|---|
| The signed distance and 3D noise | S–M |
| Chunk meshing with Transvoxel's detail levels | M–L |
| Octree streaming and memory | M |
| The query | S–M |
| Edits | M |
| Performance work (WebAssembly or the worker pool) | M |
| The triplanar material (needed by every option) | S |

---

## 6. Side by side

| | (a) | (b) | (c) |
|---|---|---|---|
| **Caves** | No | Placed: interior cells behind holes | Anywhere |
| **Overhangs, arches** | No | Placed pieces | Anywhere |
| **Floating mountains** | No | Placed pieces (double heightfields or meshes) | Anywhere |
| **Underground levels** | No | Interior cells | Anywhere |
| **Resident memory** (est.) | ~3–4 MB (CDLOD) | (a) + KB placements + a shared library + nearby interiors | ~30–65 MB |
| **Worker time riding at 60 km/h** (est.) | ~1–2% of one worker | ≈ (a) | ~25% to over 100% of one worker |
| **Seams between levels** | Known: CDLOD or skirts | (a)'s; joins authored or stamped | Transvoxel or stitching: hard |
| **Byte-identical** | Easy under T1 | Easy, plus a fixed order | Possible; more to guard |
| **Query's cost per call** | Tens to hundreds of ns | (a) + an index lookup | Up to tens of µs uncached |
| **GPU agents read it through** | The field sensor (2D) | A "walkable top" field (2D) | A 3D distance field (new) |
| **Edits as data** | Stamps | Stamps, placements, holes, interiors | CSG operations or voxel deltas |
| **Effort** | M | M, then S–M a piece | L–XL |
| **What Nekobin needs now** | All of it (N1.5's country) | All of it, and the later lines' likely features | More than anything asked |

---

## 7. Checks

### 7.1 Axion's NG-21

| NG-21 needs | (a) | (b) | (c) |
|---|---|---|---|
| **Per-cell chunks from a seed, byte-identical** | Yes, under T1 | Yes, under T1 and a fixed order | Yes, under T1, at more cost |
| **Drawn camera-relative** | Yes: cell-local geometry plus the cell's offset | Yes | Yes |
| **Seams across cell borders** | Yes: global samples, halos, CDLOD or skirts | Yes; plus authored joins | Yes, with Transvoxel |
| **A pure CPU query** | Yes: NG-21's "height query" is support | Yes: support, with several surfaces | Yes: on a signed distance |

**The one refinement.** NG-21 asks for "a height query". The analysis answers with the surface query of §2, whose
support is a height query on a heightfield and stays correct once pieces stand on the ground. Axion's own C9 already
says the walker "consumes a surface/contact query".

### 7.2 Axion's `engine-and-game.md`

| Clause | How the options stand |
|---|---|
| "A walker consumes surface/contact queries … not a required railway or heightfield implementation" | All three answer the surface query. A height-only interface would break this clause for (b) and (c), and for the platforms the walker already stands on |
| "Streaming remains three-dimensional and source-agnostic … must not assume tracks or a ground plane" (and C8: surface generation "must not turn the engine's volumetric world into a heightfield") | (a) holds only as an optional source that declares cells empty. (b) uses 3D cells for interiors and islands. (c) is 3D throughout. **The query and streaming stay 3D whichever is chosen** |
| Ownership: the engine owns mechanisms; the game owns content | The noise parameters, plain, corridor, stamps, pieces and interiors are Nekobin's data. Generation, drawing and the query are mechanisms |
| The extraction gate: optional, absent from bundles that do not use it, a contrasting synthetic fixture, tests | Terrain is an optional module. Its contrasting fixture is a small test world unlike Nekobin's: a crater field with one stamped arch. That fixture is E0 design's to define |

### 7.3 `work/plan.md` §5, item 15, and §3's questions for E0

- **"When E0's design starts":** answered at the user's word. E0 starts now, with this analysis only; its building
  waits for the decision and the spikes.
- **"Whether D1's phase 5.4 stays ahead of it":** unaffected. 5.4 still waits on the skinned animals, and an analysis
  takes no GPU or build time from it.
- **"E0's split with Axion":** proposed, for the user to accept with the shape:

  | Owner | Takes |
  |---|---|
  | **null-graph** | A pure CPU module (generation under T1, stamps and holes, the terrain's answer to the surface query; CPU mirrors, as `resolveDiscContacts` is for Axion); GPU drawing (a quadtree per cell with seams, cell-relative offsets, the triplanar material, shadows) |
  | **Axion** | The surface query as the walker's contract, composing the terrain with C12's colliders; 3D streaming and empty cells; the authored source for interiors; the floating origin |
  | **Nekobin** | The recipe, stamps, pieces and interiors |

  This is NG-21's proposed split, with the query moved to where `engine-and-game.md` puts it.
- **§3's own questions:**

  | Question | Answer here |
  |---|---|
  | **CPU or GPU** | CPU for generation and queries, by T1; the GPU draws |
  | **Shape** | §9 |
  | **Level of detail** | A quadtree per cell, CDLOD or skirts by S12. Clipmaps don't fit per-cell content |
  | **Agents** | Axion's through support; null-graph's GPU agents through the field sensor |
- **The portfolio's v1** (its flat void, item 15's note) is unaffected. The portfolio keeps its own implementation
  (Axion's D13).

---

## 8. Spikes to settle the unknowns (not run)

Numbered on from S9. Each is a script that measures, then decides.

| Spike | Measures | Decides |
|---|---|---|
| **S10, determinism across engines** | One cell's tiles made with the portfolio's height function as it is, and with an exact-operations version, in Node and Chrome (V8), Firefox (SpiderMonkey) and JavaScriptCore (Bun on this machine, or Safari on a Mac); hashes compared | T1's list of allowed operations, `Math.sqrt` included; whether D16's port needs the polynomial version now |
| **S11, heightfield cost** | Generation and meshing per tile and per fresh neighbourhood in one worker, with the portfolio's recipe at 0.5 m; resident memory; worker time a second while riding at 60 km/h | Tile size and finest spacing; C13's "does one content worker keep up", for the ground |
| **S12, level of detail and seams** | CDLOD morphing against skirts and stitched edges, drawn through Axion's culled batches and null-graph's `VisibilitySystem`: crack pixels (background showing through), popping (pixels changed a frame at transitions), GPU time at 1080p on both GPUs | The level-of-detail method, within D17 |
| **S13, the surface query** | Support, ray, contact and sweep on the drawn triangulation, evaluated from the function and from cached tiles: cost per call and per tick for the walker plus 1,000 agents; the largest gap between drawn and queried surfaces (want none at the finest level) | Cached or direct evaluation; the query's cost budget per tick (C12's "each query's cost per tick is measured") |
| **S14, authored pieces** *(if (b))* | A double-heightfield island, an arch with its collider, and a cave mouth with a hole and an interior cell below ground; a scripted walk under the arch, onto the island and into the cave, with the query's answers checked at each step; the extra memory per cell; the interior's streaming below ground | That (b)'s composition holds, and its costs |
| **S15, volumetric cost** *(only if (c) is considered)* | 3D noise and marching cubes with Transvoxel's transitions per chunk, in JavaScript and in WebAssembly with SIMD; a fresh neighbourhood; a ride's steady state; resident memory | Whether (c) is affordable in Axion's workers at all |
| **S16, the far field** | How far the ground must show from the train on the stretched line; the cost of a coarsest-level ring of cells beyond r | Whether E1 draws a far ring |
| **S17, GPU agents on the ground** | The field sensor over per-cell height textures: cost per agent at 4K–64K on the three host and GPU pairs | The sensor's design, with `plan.md` §5 item 17 |

**Order:**
1. S10 first: it constrains every option.
2. Then S11–S13, which set the ground every option builds on.
3. S14 for (b), and S15 only if (c) is still in question.
4. S16–S17 when E1 is designed.

---

## 9. Recommendation

**(b): a heightfield plus authored pieces, built in two halves.**

- **Now, the heightfield half:** what Nekobin's stretched line needs.
  - Exact arithmetic (T1, settled by S10).
  - A quadtree per cell, with CDLOD or skirts (S12).
  - Stamps as data.
  - The terrain's answer to the surface query.
  - null-graph ships it as a pure CPU module plus GPU drawing and the triplanar material.
  - The query is the surface query from the first day, not a height function. Streaming stays 3D.
- **Later, per piece, when a Nekobin line pulls it:** holes and interior cells for caves, pieces for arches and
  overhangs, double heightfields for floating islands. Each is designed and spiked (S14) when needed, not before.
  That follows `engine-and-game.md`'s rule to "build only the reusable mechanisms the current milestone needs".
- **Not (c).**
  - Nothing in Nekobin's design asks for ground that is volumetric everywhere.
  - (b) makes every listed feature as a placed piece.
  - (c) would cost about ten times the memory and worker time (estimates), the hardest seams, and a 3D editor.
  - Because the surface query is the contract, a volumetric source could still answer it later for one region,
    without changing the walker, the colliders or streaming.

**Why (b) over (a):**
- Their cost now is the same. (b) is (a) plus a query and streaming that already allow several surfaces per column,
  and both are needed anyway: the cat walks on platforms over the ground today.
- (b) keeps the later lines' likely features at S–M each, instead of a redesign.

**For Axion's D16, now:**
- Port the portfolio's height function behind the surface query (support, not height), so that adopting null-graph's
  terrain later is an adapter change.
- Until S10 reports, C8's "made twice, byte-identical" holds within one engine only (§1.3).

---

## 10. The decision

Recorded as [`work/plan.md`](./work/plan.md) §5, item 18:

| Option | What it means | Then |
|---|---|---|
| **A. (b), the heightfield half first, pieces when pulled (recommended)** | The surface query and 3D streaming from the start; the ground now; each kind of piece when a line asks | S10–S13, then E0's design (`docs/terrain-design.md`) and its phases |
| B. (a) only | The same query and ground; caves, arches and islands never part of the terrain (ordinary meshes with colliders if ever needed) | The same spikes; a smaller E0 design |
| C. (c), volumetric | Caves and overhangs anywhere | S15 first, then an L–XL design |
| D. Not yet | Run S10–S13 before choosing a shape | Decide after |

Open after the shape, for E0's design: the split of §7.3, the level-of-detail method (S12), the material, the format
of edits, and the far field (S16).

---

## 11. Sources

All read 2026-11-26:
- **Axion** (`D:/orion-realms/axion-engine/docs/`):
  - `null-graph-requests.md` NG-21;
  - `engine-and-game.md` §1–§3;
  - `nekobin-roadmap.md` §3–§5, C8–C13 and §15 (D16, D17);
  - `architecture/SPATIAL-MODEL.md` §1–§4;
  - `architecture/workers/CONTENT-POOL.md` §3–§4;
  - `VERTICAL-SLICES.md` (F0.3, "a link is a place").
- **Nekobin:** `D:/orion-realms/nekobin/docs/game-design.md` §3.2, §3.9, §8 and §13.
- **The portfolio:** `D:/orion-realms/vikaskumarsingh.com/src/scene/`: `noise.ts`, `layout.ts` (`height`,
  `drawnGround`, `buildTerrain`) and `walking.ts` (`walkSurfaceY`).
- **This repository:**
  - [`work/plan.md`](./work/plan.md) §3 (Cycle E) and §5 items 15 and 17;
  - [`architecture-tree.md`](./architecture-tree.md), "Terrain";
  - [`physics/README.md`](./physics/README.md);
  - [`agents-direction-study.md`](./agents-direction-study.md).
- **Methods, cited and not re-checked online:**
  - F. Strugar, *Continuous Distance-Dependent Level of Detail for Rendering Heightmaps (CDLOD)*, Journal of
    Graphics, GPU, and Game Tools, 2009;
  - E. Lengyel, *Voxel-Based Terrain for Real-Time Virtual Simulations* (Transvoxel), PhD thesis, UC Davis, 2010;
  - T. Ju et al., *Dual Contouring of Hermite Data*, SIGGRAPH 2002;
  - W. Lorensen and H. Cline, *Marching Cubes*, SIGGRAPH 1987;
  - ECMA-262, the `Math` functions specified as "implementation-approximated".
