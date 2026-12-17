# Cities: megacities, undercities and city-planets (a direction study)

**Status: decided 2026-12-04: A,** at the user's word ("This is good study i liked it,yes u can now create design spec
for it"). A road-following layout comes first, pulled by Nekobin's villages (§12, §14). Designed, draft 1:
[`city-design.md`](./city-design.md). No code; no spike run. The study below is as written. The decision is recorded
where it changes it: the Summary, §4's table, and §12–§14.

**Asked:** "ok so i want u to do analysis first so what i want is to make way for 3d cities i think uses manhattan
algorithums and need cave like systems to showcases cities like trantor but it should also be able to use with terrain
system ,and things like poi etc it should be good algorithum basically to pave way for creating mega cities or
croscuant/trantor like planets for now i want u to do analysis and let me know best approach".

**Decision:** [`work/plan.md`](./work/plan.md) §5, item 21: A, decided 2026-12-04. Axion's and Nekobin's documents are
theirs to change: the design lists what it asks of them (its §11).

**Read for it:**

| What | Where |
|---|---|
| The ground's contracts: exact arithmetic, global addressing, stamps, bounds, the surface query | [`terrain-design.md`](./terrain-design.md) §2, §6.1, §6.2, §6.5, §6.6, §7; [`api/terrain.md`](./api/terrain.md) |
| Caves in the terrain as designed: holes, interior cells, placed pieces, islands, ranks | [`terrain-shape-analysis.md`](./terrain-shape-analysis.md) §4; [`terrain-pieces-design.md`](./terrain-pieces-design.md) §2, §6, §12 |
| The far field: levels above a column, reverse-Z | [`terrain-streaming-requests-design.md`](./terrain-streaming-requests-design.md) §7 |
| Drawing many instances | [`api/visibility.md`](./api/visibility.md); Axion's `docs/ground-scatter-design.md` §6 (scatter) and §7–§8 (D6) |
| Axion's cells, origin, streaming and ownership | Axion's `docs/architecture/SPATIAL-MODEL.md`, `architecture/ENGINE-ARCHITECTURE.md` §1–§2, `engine-and-game.md` §1–§3 |
| Axion's slices and genres | its `docs/VERTICAL-SLICES.md` (V4), `docs/architecture/GAME-FLOW.md` §3 |
| A voxel world measured in Axion's sandbox | its `docs/work/log/2026-11.md`, 2026-11-29, "the sandbox's blocks" |
| Nekobin's world and pillars | `D:/orion-realms/nekobin/docs/game-design.md` §1, §3 |
| Methods and shipped examples | §15, with a source for each |

**Numbers.** Every size, count and time below is an estimate, derived from the assumptions written beside it; the spikes
of §11 measure them. Effort uses the terrain analysis's scale, solo with coding assistants, full time:

| Size | Time |
|---|---|
| XS | under a week |
| S | 1–3 weeks |
| M | 1–2 months |
| L | 2–4 months |
| XL | more than 4 months |

---

## Summary

- **The best approach is a pyramid of small algorithms, not one big one.** World → sector → district → block → parcel →
  building → detail. Each level is a pure function of its parent and a hashed seed, and each region's border is fixed
  by its parent before the region is made. So any 1,024 m cell can be made alone, in any order and worker, with the
  same bytes: the terrain's rules (exact arithmetic, global addressing, shared borders) carried from heights to street
  graphs. That is what lets a city grow to a planet: only what is near is made, at the detail it is seen at (§3).
- **"Manhattan" is the right base, in three senses** (§2):
  - **Manhattan grids** for streets: an oriented, jittered grid per district, answerable at any point without making
    anything around it. Districts turn to different angles; avenues, diagonals, superblocks and radial plazas around
    POIs break the repetition.
  - **A Manhattan world** for what is built: boxes and vertical spans in each district's frame. It makes generation,
    the surface query and drawing cheap and exact.
  - **Manhattan distance** as the walking heuristic on grid streets.
- **The cave-like undercity is decks and spans, not voxels** (§5). A district has a stack of decks; each block holds a
  short sorted list of vertical spans (slab, street air, building, hall, void). Wells and canyons cut through decks,
  halls remove several, shafts and ramps join them. Coruscant is the stack open at the top; Trantor is the same stack
  under a roof. One generator, different numbers.
- **POIs are the pyramid's anchors** (§6). Placed at the level that owns them (a spaceport per sector, a station per
  district), they reserve space, bend the streets, are connected by construction, and can be found from far away
  without making a single building. Authored POIs are data that override generated ones.
- **The terrain works both ways** (§7). The city reads the ground (slope, height, water) for where to build and at
  which terrace height, and edits it with the stamps that exist today (flatten, paint), plus E5's holes for ways down.
  A city-planet is the same generator with density 1 everywhere; its far field is the city's skyline drawn as terrain
  tiles.
- **Draw boxes, not buildings** (§8). One unit cube, instanced and scaled, with windows, floors and fake rooms made in
  the shader (interior mapping); kit pieces only near the camera; Hi-Z occlusion for canyons and decks. Not one mesh
  per building, and not voxels: Axion's voxel sandbox measured its caves at twice the vertices and ten times the
  making, and turned them off.
- **Not recommended** (§9): volumetric cities (voxels, or WFC everywhere), growth algorithms over a whole city
  (L-systems, agents, streamlines), and ML generators. WFC and model synthesis stay inside bounded volumes whose
  borders a parent fixed.
- **Where it would live** (§10): `null-graph/city` (CPU, exact) and `null-graph/city/draw` (GPU), as the terrain's two
  entries. Axion streams, composes and draws it; the game owns the recipe, the kits and the POIs.
- **Nothing pulls it yet** (as written). Nekobin's N1 is rural, and Axion builds "only the reusable mechanisms the
  current milestone needs". So: this study now, spikes and slices when something pulls. The cheapest real pull is CS0,
  one Coruscant-like district in null-graph's demo site, which measures the three unknowns that decide the rest: the
  look, the draw cost and the making cost (§11, §12).
  - **Since decided (2026-12-04):** the pull is Nekobin's villages, through a road-following layout. Rural villages line
    their roads, and the user added the slice: "add a road following step road-following layout this basically since
    nekobin rural village building is far enough to pick this up".
- **Effort, once pulled:**
  - a road-following layout S–M (its settlements' lanes M);
  - a Manhattan district on the ground M;
  - decks and the undercity M–L;
  - POIs S–M;
  - the skyline at distance M (with NG-37);
  - a city-planet XL, after Axion's V4 gives a planet frame.

---

## 1. What has to be made

### 1.1 Three kinds of city

| Kind | What it is | What it needs that a town does not |
|---|---|---|
| **A megacity on terrain** | Tens to hundreds of square kilometres over hills, coasts and rivers | Streets that bend with the ground; terraces; bridges and tunnels; a skyline seen from far away |
| **Coruscant-like** | A city over a whole planet, open to the sky on top, its levels stacked down into dark underlevels | Deep vertical stacks; canyons between towers; bridges in the air; light that dies with depth |
| **Trantor-like** | The land under domes, the city kilometres deep, only the palace grounds open to the sky (fan summaries of Asimov's novels, §15) | Everything enclosed: one huge cave system of corridors and halls; artificial skies; deep heat-sink shafts |

**What exists at scale.**
- Epic's City Sample, a few kilometres of city, was generated ahead of time with Houdini and UE5's tools. Its update
  for 5.8 makes it with the PCG framework, on uneven terrain with curved roads.
- Microsoft Flight Simulator draws about 1.5 billion buildings that Blackshark.ai reconstructed from satellite images
  (the company's figure): made offline from data, not generated.
- Steinberger et al. (2014) generated infinite shape-grammar cities on the GPU at render time, at up to 100 frames a
  second with thousands of buildings.

### 1.2 Requirements

| # | Requirement |
|---|---|
| R1 | **Scale:** from one district to a planet, about 5×10^8 cells of 1,024 m for an Earth-sized one; only what is near is made |
| R2 | **Locality:** a cell is made alone, in any order and worker, with the same bytes ("a link is a place") |
| R3 | **Vertical:** decks, enclosed volumes, vertical links; several walkable surfaces per column |
| R4 | **Terrain:** on the ground, reading and editing it; and instead of it, for a city-planet |
| R5 | **POIs:** placed, reachable, findable from far away, generated or authored |
| R6 | **Budget:** frames within D17 (16.7 ms on the GTX 1650, 33 ms on the AMD iGPU, Chrome at 1080p); one data worker keeps up; something to see beyond the neighbourhood |
| R7 | **Queries:** the walker's surface query on streets, roofs and decks; graphs for crowds and traffic |
| R8 | **Data, not code:** the recipe, styles, kits and POIs are the game's; no game's words in the mechanism |

### 1.3 What the existing rules already fix

| Rule | Source | For a city |
|---|---|---|
| **Exact arithmetic (T1)** | terrain-design §6.1 | `+ − × ÷`, `sqrt`, floor and round, integers, `fround`; no `sin`, `cos`, `atan2`, `pow` or `**`. Orientations are unit vectors as data, never angles. Rotating by them is not an exact real rotation, but the same operations in the same order give the same bits in every engine |
| **Global addressing (I2)** | §6.2 | Positions from bigint cell axes and exact local offsets; hashes over every lattice limb |
| **Shared borders (I3)** | §2 | A street, block or building across a cell border is the same on both sides |
| **The surface query** | §7; pieces §6.4 | support, ray, contact, sweep, solid; several surfaces a column; sources combined by rank, never by arrival |
| **3D cells and emptiness** | §6.6 | The city declares empty the cells above its skyline and below its deepest deck |
| **Camera-relative drawing (I8)** | §6.7 | Records relative to their cell; a rebase writes uniforms only |
| **Ownership** | Axion's engine-and-game §2 | Axion: workers, streaming, origin, manifests. The game: content and policy |
| **Pulled, not pushed** | engine-and-game §1; pieces §1 | "Build only the reusable mechanisms the current milestone needs; do not build speculative features for hypothetical games" |

---

## 2. "Manhattan": three meanings, all useful

### 2.1 Manhattan grids: the streets

- **The grid.** A district has a frame: an origin `o` and a unit direction `d`, both data. A point `p` maps to
  `(u, v) = (d·(p − o), d⊥·(p − o))`. Street lines lie at `u_i = i·s_u + j_i` and `v_k = k·s_v + j_k`, each offset hashed
  from its line's index.
- **Any point, O(1).** The block holding `p` is `floor(u / s_u)`, corrected by one neighbour's offset, and the same for
  `v`. Nothing else has to be made first. That is why a grid suits a planet: a point is answered without its
  surroundings. Greuter et al. (2003) built "pseudo-infinite" cities on demand on a regular grid in this spirit.
- **Variety, as data, without losing that:**
  - each district's direction and spacing from smooth fields, so grids meet at angles along arterials, as Manhattan's
    meets the Village's;
  - **avenues:** every k-th line wider;
  - **superblocks:** a line's segment dropped by its hash;
  - **diagonals:** a few straight lines across the grid, a Broadway, cutting triangular blocks;
  - **radial plazas** around POIs, a Paris étoile: lines through the POI, out to a radius.
- **Tensor fields** (Chen et al. 2008) blend grid, radial and boundary-following patterns smoothly. Here their idea
  chooses the districts' directions; streets traced along a field inside a district are a later layout kind (§4).

### 2.2 A Manhattan world: what is built

- Every built thing is a box in its district's frame: towers, podiums, deck slabs, bridges, halls.
- **What it buys:**
  - **analytic queries:** which block in O(1), which parcel by a short replay of its splits, which span by binary
    search; boxes for ray, contact and sweep; no triangle soup;
  - **small data:** a building is a few boxes, a block's vertical structure a few spans;
  - **one mesh:** a unit cube, instanced and scaled, its detail made in the shader (§8);
  - **detail levels by merging:** a building's boxes become its bound, then a sample of the skyline;
  - **large flat occluders,** which Hi-Z culls best.
- Curved things (domes, round towers, ramps) are kit pieces: the exception, not the rule.

### 2.3 Manhattan distance: walking

- On a grid without diagonals, the walking distance between two street points is at least their L1 distance in the
  district's frame: the natural A* heuristic there. Diagonal streets, and districts turned to other angles, need the
  Euclidean distance to stay admissible.
- It is also the cheap measure behind fields such as "how far to the nearest station".

---

## 3. The core: a generation pyramid

### 3.1 The levels

| ℓ | Region | Size (indicative) | Made from | Makes |
|---|---|---|---|---|
| 0 | The world | A plane, or a planet's charts | The recipe | Fields: density, height, depth (decks), openness, style, age |
| 1 | Sector | 8–32 km | A jittered lattice, kept by density | Arterials (expressways, maglevs, canals); sector polygons; sector POIs; each sector's character |
| 2 | District | 1–2 km | The sector's polygon and the fields | Direction, spacing, deck stack, style; district POIs |
| 3 | Block | 60–250 m | The district's grid, clipped to its polygon | Blocks; streets and their widths per deck; plazas; wells |
| 4 | Parcel | 10–60 m | The block, split along oriented boxes (Vanegas et al. 2012; Parish and Müller 2001) | Parcels, each touching a street |
| 5 | Building | A parcel | Massing rules as data (split grammars: Wonka et al. 2003; Müller et al. 2006) | Boxes: podium, shaft, setbacks, crown; cores through the decks |
| 6 | Detail | 2–8 m modules | A bounded volume of a building or deck | Facade bays, rooms, undercity props; near the camera only (§5.5) |

Axion's 1,024 m cells cut across districts. A cell's content is the union of the districts it overlaps, each clipped to
it; a district is made once, kept in a cache, and read by every cell it touches.

### 3.2 A formal model

| Symbol | Is |
|---|---|
| `σ` | The world seed, a u32, as the terrain's |
| `R` | The city recipe: the game's data (fields, each level's parameters, styles, kits, POI kinds) |
| `A` | Authored data: POIs and overrides, with priorities, as stamps are for the ground |
| `ℓ` | A level, 0 to 6 (§3.1) |
| `r`, `P(r)` | A region at level ℓ, and its parent at ℓ − 1 |
| `id(r)` | A structured identity, `(ℓ, id(P(r)), index)`: never a flat u32 |
| `∂r` | The region's border, decided at level ℓ − 1 |
| `N(r)` | A fixed neighbourhood of `P(r)` at level ℓ − 1, which `r`'s generator may read |
| `G_ℓ` | Level ℓ's generator |
| `X(r)` | The region's content: its children's borders, its graph edges, its spans and boxes, its POIs |
| `B(r)` | A conservative box around everything `r`'s subtree can make |
| `own(x)` | The one cell that emits record `x`: the cell holding its anchor point |

**Invariants:**
- **C1, pure and local.** `X(r) = G_ℓ(σ, R, A ∩ B(r), ∂r, X(N(r)))`. The same bytes in any engine, worker, order or
  route.
- **C2, borders first.** `∂r` comes from level ℓ − 1 alone. Regions sharing a border read bit-identical border data, so
  nothing is stitched afterwards: the terrain's I3, for graphs.
- **C3, nesting.** A child lies inside its parent's border, `B(child) ⊆ B(r)`, and a child's streets meet its parent's
  network only where the parent fixed the joins.
- **C4, bounds before content.** `B(r)` follows from `P(r)` without making `r`: for empty cells, culling and the far
  field.
- **C5, exact.** The terrain's §6.1 operations only. Randomness is a hash of `(σ, id(r), salt, counter)`, never a
  generator's state.
- **C6, reachable.** Every walkable part (street decks, halls, POIs) connects to level 1's network through streets and
  vertical links.
- **C7, one owner.** Every record has exactly one owning cell. A cell emits what it owns, and a query sees every owner
  within its reach.
- **C8, one surface.** Near the camera, what is drawn is what the query answers on.
- **C9, bounded work.** Making a cell costs at most a measured W, whatever its position or the route to it.

**Properties, for the tests a design would set:**

| # | Property |
|---|---|
| CP1 | Goldens: a fixed `(σ, R, A)` and cells at the ends of i64 hash to committed goldens |
| CP2 | V8, SpiderMonkey and JavaScriptCore agree, with and without their JITs (as the terrain's EH2) |
| CP3 | Cells made in random orders, and in two workers, give the goldens |
| CP4 | Every record seen from two cells is identical; none is emitted twice |
| CP5 | Every box lies inside its parcel, block, district and their bounds; no two solid boxes overlap |
| CP6 | In 1,000 random districts, every walkable span and POI reaches the arterial network |
| CP7 | support, ray, contact and sweep agree with brute force over every box in reach |
| CP8 | No record lies in a cell declared empty |

### 3.3 Why borders first is the whole trick

- A district needs its polygon: the arterials around it. Level 1 decides them from the sector lattice nearby, a fixed
  neighbourhood. Two cells that share the district compute the same polygon from the same inputs, so the same blocks,
  parcels and buildings. Nothing waits for a neighbour; nothing is stitched.
- A building on a cell border is emitted by the cell holding its anchor (C7), and seen from both.
- **Growth algorithms cannot do this by themselves.** An L-system, an agent simulation, or streamlines traced across a
  whole city decide each street from what grew before it, so a cell's streets depend on the order the city grew in,
  not on the cell. Fixing borders first is how to make them local, and that is this pyramid.
- **The price of locality:** a cell that touches a district's corner still makes the whole district (then cached).
  Districts of 1–2 km keep that bounded (C9).

---

## 4. Streets and arterials: the methods compared

| Method | Makes | Local per cell? | Exact? | Control | Here |
|---|---|---|---|---|---|
| **L-systems with global goals and local constraints** (Parish and Müller 2001) | Networks grown from seeds; highways seek population | No: each segment depends on what grew first | With care | Indirect | One hero city made offline, at most |
| **Tensor fields and streamlines** (Chen et al. 2008) | Grid, radial and boundary-following streets, blended | Only inside a region whose border is fixed | Yes: fields added as vectors, directions by `sqrt` | Direct: fields and brushes | District directions now; organic districts later |
| **Agents or growth simulation** (Lechner et al. 2003) | Growth with a history | No | With care | Low | No |
| **Oriented jittered grids** (Greuter et al. 2003) | Planned grids | Yes: any point, O(1) | Yes | Direct, as data | **Inside districts: the default** |
| **Frontage along roads** (added 2026-12-04): lots strung along any curve, a jittered lattice along its length; parcels that touch their street, as Vanegas et al. (2012) split blocks | Villages and towns that line their roads | Yes: any place along a road, O(1) | Yes | Direct, as data | **First: settlements along roads** ([`city-design.md`](./city-design.md)) |
| **Least-cost paths over terrain** (Galin et al. 2010, 2011) | Roads that follow slopes; bridges and tunnels where the cost says | Yes, when each edge's search stays in a box both its ends agree on | Yes | Cost weights | **Arterials over ground** |
| **ML generators** (InfiniCity 2023; CityDreamer, CVPR 2024) | Plausible layouts and pictures | No | No: models on GPUs whose floats differ | Low | No |

**The network recommended** (levels 1–3):
1. **The sector lattice:** one node per lattice square of 8–32 km, at a hashed position, kept where the density field
   allows. Each node joins its lattice neighbours, or the next one within two squares where a neighbour is missing.
   These edges are the expressways, maglevs or canals.
2. **Over ground,** each edge is routed by a weighted least-cost path inside the box of its two squares (Galin et al.
   2010: slope, water and curvature in the cost; bridges and tunnels decided from it), with fixed tie-breaking, so
   every cell that needs the edge computes the same polyline. On a city-planet the edges can run straight, or follow
   the buried ground for variety.
3. **Districts:** a finer lattice cuts each sector's polygon; each district samples its direction, spacing, deck stack
   and style from smooth fields at its centre.
4. **Blocks:** the district's grid clipped to its polygon. The clipped blocks at its edge are the triangles and
   trapezoids where grids meet.

### 4.1 On a planet

- No street grid covers a sphere without singular points: Poincaré–Hopf, which Ray et al. (2008) carry to direction
  fields with N-fold symmetry. On a cube-sphere, the sector lattice is regular on each face, folds along the twelve
  edges, and meets itself at the eight corners with three directions instead of four. Make those eight places
  landmarks: imperial plazas, megastructures, hubs of the traffic.
- District directions may jump at arterials, so streets themselves are free. Only a continent-wide lattice of
  expressways feels the topology.
- A 1,024 m cell on a planet of 6,400 km radius sags by about 2 cm across its width (`1,024² / (8 × 6.4×10^6)` m), so
  every cell can stay planar. The sphere is the far field's problem, and Axion's V4's.

---

## 5. The vertical city and its cave-like undercity

### 5.1 Decks and spans

- **Decks.** A district has a stack of deck elevations at whole multiples of a storey unit (4 m, say) above a datum:
  integers, so exact. The depth field says how many decks stand where.
- **Spans.** Each block, and each parcel, holds a sorted list of vertical spans `[y0, y1)` in storeys, each with a kind.
  Recast keeps the same structure, a list of spans per grid column, for navigation meshes over several floors
  (Mononen). Here a column is a block or a parcel, not a voxel, because the world is boxes. One parcel, as an example:

  ```
  storeys    kind
  40-42      roof
  30-40      building (a tower; open sky above it, Coruscant-like)
  29-30      slab, deck 3
  20-29      street air, or building
  19-20      slab, deck 2
   5-19      hall air (decks 1 and 2 taken away over this block)
   4-5       slab, deck 0
   0-4       building
  -2-0       rock: the old ground, flattened
  ```

- **What a cell holds** (estimates for a dense Coruscant-like cell: 1,024 m; blocks of 80 × 160 m on a 100 × 180 m
  pitch, about 58 blocks; parcels of about 600 m², about 20 a block; 10 decks):
  - about 1,200 parcels a deck, 12,000 parcel-decks; at about 3 spans each and 8 bytes a span, **about 300 KB a cell**;
  - **about 10,000–30,000 boxes a cell:** towers of three boxes, a box per parcel per deck where built, deck slabs cut
    around wells.
- **The city's answers to the surface query:**
  - **support:** the parcel under `(x, z)`, then a binary search of its spans for the highest walkable top within the
    window;
  - **ray:** a walk over the district grid's blocks (a 2D DDA), then their spans and boxes;
  - **contact and sweep:** against boxes; **solid:** inside a solid span or not.
  - Exact operations only, and no triangles. They compose with the ground's answers by rank. The pieces' ranks run
    from Ground 0 to Moving 4 (§6.4 there); a city would take a rank of its own, Axion's to accept.

### 5.2 Coruscant and Trantor from one stack

```
   Coruscant-like: open on top             Trantor-like: under a roof

   #     ##    #        #                  ============ roof: the domes ============
   #  #  ##    #    #   #                  #  hall   ###   #    corridor     ####
 ==#==#==##====#====#===#==  deck 3        ===============   =======================
   #  #  ##    #    #   #                  ####   #####   S   ######     #######
 ==#==#==##==      ==#==#==  deck 2        ===============  S  ========   ==========
   #  #  ##   well   #  #                  #      sector cavern: decks 1-2        #
 ==#==#==##==      ==#==#==  deck 1        #                                      #
 ~~~~~~~~~~~~~ ground ~~~~~~~~~~~~~        ~~~~~~~~~~~~~~~~~ bedrock ~~~~~~~~~~~~~~~

 #  a building's span     =  a deck slab     S  a shaft     a gap in a deck: a well
```

| | Coruscant-like | Trantor-like |
|---|---|---|
| **Top** | Open sky; tower crowns | A roof deck: the domes, "Upperside" |
| **Between decks** | Streets in the air, bridges, canyons down many decks | Corridors, concourses, sector halls |
| **Light** | The sun above, fading with depth: fog, lit signs, local lights | Artificial skies on ceilings; local lights everywhere |
| **The recipe's numbers** | Openness 1 at the top; depth 5 to 50 decks | Openness 0; depth tens of decks; heat-sink shafts as sector POIs |

### 5.3 The cave feel: halls, wells, shafts, bridges

- **Halls:** decks taken away over a footprint, so one volume spans several decks: a concourse, a market, a sector
  cavern under an artificial sky.
- **Wells and canyons:** holes through decks, with the view down into the levels below. It is the terrain pieces'
  hole (E5), applied to decks: an exact rule for which slab pieces are cut.
- **Links:** lifts, ramps, stairs and escalators at block corners and plazas, as graph edges between decks. Every deck
  region reaches the network (C6).
- **Bridges:** slabs across streets between towers, at deck heights.
- **On terrain, the undercity makes itself:** decks held at fixed elevations over falling ground leave caves below
  them, over every valley.

### 5.4 Natural caves

- **A cave system under a city,** or a city inside a cavern, is a graph first: chambers as nodes and tunnels as edges,
  at depths from fields, connected by construction (Dormans 2010 makes a level's missions first, then the space that
  fits them). Then it is carved, as capsules and boxes.
- **Its mouths are E5's holes** in the ground, and its inside is a procedural interior cell. The pieces' Q13 (open)
  recommends authored interiors only, with generated ones deferred; a generated undercity under the ground would
  change that recommendation.
- **Not noise caves** like Minecraft 1.18's cheese, spaghetti and noodle caves: they need volumetric meshing, the
  terrain analysis's option (c). Axion's voxel sandbox measured it on 2026-11-29: caves doubled the 375,000 vertices of
  its 27 cells of 160 m and cost ten times the making, so they are off.
- **Cellular-automata caves** (Johnson et al. 2010) are local per chunk, but make 2D game levels, not cities.
- **A city in a cavern** needs a ceiling of rock: a heightfield facing down over a footprint. E7's island undersides
  are that machinery. Later, if ever.

### 5.5 Detail inside bounded volumes: WFC and model synthesis

- **WFC and model synthesis** (Merrell and Manocha 2011) fill a grid of modules under adjacency rules: pipes,
  catwalks, room layouts, market stalls. They are not local: a constraint can travel across the whole grid.
- **They become local** when they run only inside a volume whose border a parent fixed: a hall, a block's inside, a
  deck between two slabs. Merrell's synthesis works through large models block by block for this reason; N-WFC nests
  WFCs of a fixed size and reports them deterministic and free of backtracking (Nie et al. 2023).
- **Determinism:** a fixed visiting order, integer state, and a fallback module that fits anything, so a contradiction
  never leaves its volume.
- **Only near the camera,** never for the skeleton.
- **Interiors at city scale are feasible on a grid:** Shadows of Doubt makes every room of its city enterable, through
  city, district, block, building, floor, address, room and tile, with tiles of 1.8 m and floors of 15 × 15 tiles.

### 5.6 Crowds and traffic

- The streets, decks and links form the navigation graph: A* with §2.3's heuristic.
- **Crowds per deck:** null-graph's GPU agents, through the 2D field sensor the agents study recommends (plan §5,
  item 17), one field per deck.
- **Air traffic** (Coruscant): lanes as splines along arterials at fixed altitudes, clear of the boxes by construction;
  agents follow them.

---

## 6. POIs

### 6.1 What a POI is

`(id, kind, level, anchor, footprint or volume, attachment, influence)`:
- **level:** the pyramid level that owns it. Sector: a spaceport, a palace, a heat sink, a megatower. District: a
  station, a plaza, a market, a park. Block: a shop, a post box. Deck: an undercity market, a shrine;
- **footprint or volume:** the space it reserves;
- **attachment:** how it joins the network: the nearest arterial, a shaft to the decks above;
- **influence:** what it does to the levels below it: a radial plaza, taller towers around it, a void under it.

### 6.2 Placement

- **Generated:** at most one candidate a lattice square of its level, at a hashed position, kept by fields (density;
  the ground: a temple on a local high point, a port where land meets water). Axion's scatter already places this way:
  "A square of a lattice holds at most one placement of a rule" (its ground-scatter design §6).
- **Authored:** POIs as data, with a priority, overriding generated ones within a radius, as stamps do for the ground.
  Lipp et al. (2011) keep edits of this kind anchored, so they persist when the layout around them is made again.

### 6.3 What a POI does to the levels below

1. **Reserves:** no building in its footprint.
2. **Shapes:** grids clipped around it; radial streets toward it.
3. **Raises or lowers:** height and depth fields bent around it.
4. **Connects:** graph edges to the network, by construction (C6).
5. **Carves:** wells, halls or shafts, for undercity POIs.

### 6.4 Finding them

- A region's POIs come out of its own level's generator, so "the nearest spaceport" walks outward over sectors without
  making a block. The minimap, quests, fast travel and names (null-graph's text) read this index.
- A POI's identity is structured (level, region, index), so a link can name one.

---

## 7. With the terrain

### 7.1 A city on terrain

- **Reading the ground:** `sampleHeight` and `sampleGradient` give the suitability fields (slope, height, water) and
  each block's terrace height, rounded to storeys. Arterials are routed over the ground's cost (§4).
- **Writing it, with stamps that exist (1.3.2 and later):**
  - `rect` flatten per block, the district's direction as the stamp's axis;
  - `corridor` flatten per street or road, as the terrain design makes a rail line's bed;
  - `paint` for pavement;
  - `hole`, for stairs down, subway mouths and canyons through the ground, once E5 is built.
  - Bruneton and Neyret (2008) keep roads and rivers as vector data in the terrain's own quadtree, rasterised at the
    resolution each view needs: the same idea, at render time.
- **One surface:** at ground level the street is the terrain itself, and the city draws nothing there. Buildings sink a
  little below their terrace, so a flatten's rounding never opens a gap under them.
- **Two findings for the terrain** (CS4):
  - **Cost.** A dense column holds hundreds to thousands of stamps, and every sample weighs its column's candidates. A
    stamp kind for a district's whole grid of terraces (its frame, spacing and one height per block), read in O(1) per
    sample, may be needed.
  - **Identity.** Stamp ids are u32, "globally unique within an immutable terrain revision" (terrain-design §6.5). An
    Earth-sized city-planet holds about 3×10^10 blocks (5×10^8 cells × 58). One grid stamp per district (about
    2.5×10^8 districts of 2 km²) fits in a u32; one stamp per block does not.

### 7.2 A city-planet

- The old ground stays below as bedrock: the lowest deck rests on it, and the heat sinks reach it. What is seen is the
  city's top.
- The same fields, with density 1 everywhere, depth high, and openness 0 (Trantor) or 1 at the top (Coruscant). The
  buried planet's mountains and seas still show, as arcologies and sea districts.

### 7.3 The far field, out to orbit

- **The skyline at distance is a heightfield:** the highest roof at each sample, and weights for roof, glass and light.
  `TerrainDraw` draws tiles it is given (`setTile`), so the city's skyline could be drawn by the terrain's own CDLOD,
  with boxes replacing it near the camera. Open: drawing only beyond a radius, and the handover (CS5).
- **Beyond the neighbourhood,** nothing is drawn today ("nothing is drawn beyond (2R + 1)² columns", the terrain
  guide), and Axion's `streamRadius` (1 to 3, since 2026-11-29) reaches about 3.5 km. Long skylines and any view from
  altitude need NG-37 (levels above a column) and reverse-Z past about 8 km (the streaming design's §7).
- **From orbit:** a texture of night lights and roof colour from the fields; no building is made. The planet's own
  terrain is a non-goal of the terrain design ("Planet-scale terrain (Axion's V4)").

---

## 8. Drawing it

### 8.1 Boxes and shaders

- **One unit cube, instanced and scaled.** A box record holds a centre, half-extents, its district frame, a style and a
  seed: about 32 bytes, relative to its cell.
- **The facade in the shader:** bays and floors from box-local metres (scale times position); lit windows by hash and
  by the clock; and interior mapping (van Dongen 2008: rooms behind windows found by ray-casting in the pixel shader,
  as Marvel's Spider-Man shows them) for depth with no geometry.
- **Purely visual detail may be made on the GPU** (Steinberger et al. 2014 make whole cities there). Anything the
  walker touches may not: the GPU's floats differ, which is the terrain's own non-goal.
- **Kit pieces near the camera:** shopfronts, balconies, signs, pipes, railings; instanced, with size bands.
- **The undercity's look mostly exists:** clustered lights (`null-graph/lights`), emissive materials, bloom and SSAO
  (`post`), height fog (`environment`), shadows of local lights (the shadow atlas), signs in the world (`text`), crowds
  and traffic (`agents`).
- **Why not a mesh per building:** Axion's megabuffer holds 1M vertices; a box as geometry is 24 vertices, so a dense
  near field of 160,000 boxes would be 3.8M. Instanced, the geometry is one cube.

### 8.2 Culling

- The frustum and size bands at least. **Hi-Z matters most here:** the visibility guide names "Dense occlusion
  (interiors, cities)" as its case, and inside a deck almost everything is behind a wall.
- **Cells and portals** (Teller and Séquin 1991) are the classic answer for enclosed spaces, and the decks' wells and
  shafts are natural portals. Only if Hi-Z is not enough.

### 8.3 Whose draw path (CS3 decides)

| Path | Records | On a rebase | Shadows | Note |
|---|---|---|---|---|
| null-graph's `VisibilitySystem` | 96 B rows in one world frame | Every row rewritten; NG-12's external backing is not shipped | `ShadowSystem`'s casters, a second shadow path beside the look's | Hi-Z built in; not measured in Axion's valley |
| Axion's A+ (its D6) | Its 14-float instances | Uniforms only | C5.4's casters | Frustum and size bands; no Hi-Z |
| A draw of the city's own, `city/draw` | About 32 B boxes, cell-relative | Uniforms only | Casters per cascade, as `TerrainDraw` | New; Axion could adopt it as it adopted `TerrainDraw` |

### 8.4 Estimates

- **The near field,** 3 × 3 columns of dense city: about 90,000–270,000 boxes; 3–9 MB of 32-byte records, or 9–26 MB
  at 96 bytes; 1–3M triangles if every box were drawn, far fewer after Hi-Z.
- **Making a cell:** 12,000 parcel-decks at 5–20 µs each (splits, spans, boxes) is 0.06–0.24 s; with the layout above
  them, about 0.1–0.3 s of one worker. Riding at 60 km/h, a new row of three columns every 61 s: 0.5–1.5% of a worker.
  Flying at 400 m/s, one every 2.6 s: 12–35%.

---

## 9. Options

### A. The layered Manhattan pyramid, built in slices when pulled (recommended)

- **What:** §3–§8. Borders first and exact; Manhattan grids in districts; decks and spans; POIs as anchors; stamps and
  holes into the ground; boxes with shader facades; the skyline as terrain tiles at distance.
- **Makes:** all three kinds of city, their undercities and POIs, cell by cell.
- **Risks:** grids can look repetitive (variety comes from fields, POIs, decks and kits); many boxes on the AMD iGPU
  (CS3); the ground's stamp cost (CS4).

### B. A 2.5D city: streets and extruded buildings on the ground

- What most city generators make: lots and extruded footprints.
- **Makes:** megacities on terrain. No decks, no undercity, nothing enclosed.
- **Cost:** S–M. But Trantor and Coruscant then need a new representation, query and draw. A's first slice is B-sized
  and keeps them open, so B as an end point is a detour.

### C. A volumetric city: a 3D grid of modules everywhere (WFC), or voxels

- **Makes:** anything, anywhere.
- **Against:** WFC across cells needs fixed borders anyway, which is A's pyramid; and the volume costs: a city 1 km
  deep in 4 m modules is 256³, about 16.8M modules a cell. Voxels meshed per cell were measured in Axion's sandbox:
  caves at twice the vertices and ten times the making, and a cell refused by the megabuffer at 192 m cells. The
  terrain analysis put its own (c) at about ten times the memory and worker time.
- **Cost:** L–XL.

### D. Growth over a whole city (L-systems, agents, streamlines)

- **Makes:** organic cities with a history.
- **Against:** global and order-dependent; no cell can be made alone, so no planet. It suits one hero city made
  offline and shipped as authored content, through Axion's `authored` source.

### E. ML generators

- **Against:** not exact, not local, large models on GPUs whose floats differ. Outside "game design first, ML later"
  and item 17's direction.

### F. Not yet

- Keep the study; build nothing; revisit when a game or slice pulls a city.

### Side by side

| | A | B | C | D | E |
|---|---|---|---|---|---|
| **Undercity, enclosed levels** | Decks and spans | No | Anywhere | No | No |
| **On terrain** | Reads it; stamps and holes | Reads it; stamps | Replaces it | Offline | No |
| **POIs** | Anchors of the pyramid | Placed on lots | Anywhere | Grown | No |
| **City-planet** | Yes, after V4 | 2D only | Too costly | No | No |
| **Cell by cell, same bytes** | Yes | Yes | Only with fixed borders | No | No |
| **Exact (T1)** | Yes | Yes | Yes, more to guard | With care | No |
| **Effort** | M to the first district; L–XL in all | S–M | L–XL | M a city, offline | — |

---

## 10. Where it would live

Following the terrain's split, and Axion's ownership rule:

| Owner | Takes |
|---|---|
| **null-graph, `null-graph/city`** (CPU, exact, any worker) | The pyramid's mechanisms: lattices and their graphs; oriented grids; parcel splits; massing from rule data; decks and spans; the city's answers to the surface query; stamps for the ground; bounds and empty cells; the POI index. Recipes are numbers, not functions (the terrain's principle 3) |
| **null-graph, `null-graph/city/draw`** (GPU) | Box records and their cull; the facade material hook (as the terrain's `terrainColor`); kit instances; skyline tiles handed to `TerrainDraw`; casters per cascade |
| **Axion** | The city as a procedural content source per cell; its rank in `Q*`; the floating origin; graphs for its agents; drawing through A+ or by adopting `city/draw` |
| **The game** | The recipe: fields, styles, deck counts, kits (its meshes), POI kinds, authored POIs, names |

**The other precedent:** Axion's scatter lives in Axion (`@axion-engine/core/scatter`), not in null-graph. A city is more
like the terrain than like scatter: a representation of its own, with its own query, draw and detail levels, which
null-graph's site could also use alone.

**Axion's extraction gate,** answered ahead:
1. **The capability:** making, querying and drawing cities from data. The policy (styles, kits, POIs, names) is the
   game's.
2. **Omitted when unused:** two optional entries, as the terrain's; an app importing neither carries none.
3. **Contrasting fixtures:** a deep Coruscant-like stack on flat bedrock, and a one-deck hill town on a terrain recipe.
4. **Tests:** CP1–CP8 on both, and bundle omission, as the terrain's EH10.

---

## 11. Spikes to settle the unknowns (not run)

Numbered CS, for cities. Each is a script that measures, then decides.

| Spike | Measures | Decides |
|---|---|---|
| **CS0, a showcase district** | One Coruscant-like district of 8–10 decks, made in a worker, drawn as boxes with a facade shader, fog and local lights, flown through on both GPUs in Chrome. As any site demo: no size cap tuned to this machine, and the guard against the GPU reset | The look; first numbers for CS2 and CS3; whether the direction is worth its cost |
| **CS1, determinism and locality** | Levels 1–5 over a sector: cells in random orders, two workers, three engines; every record on a border compared | That C1–C5 and C7 hold |
| **CS2, making** | Milliseconds a cell in a worker (layout, splits, spans, boxes, stamps); memory | Whether one data worker keeps up; C9's W |
| **CS3, drawing** | 100,000–300,000 boxes at 1080p on both GPUs, in Chrome, through §8.3's three paths, with and without Hi-Z, in a canyon and inside a deck | The draw path; D17 |
| **CS4, stamps into the ground** | `makeTile` with hundreds to thousands of `rect` and `corridor` stamps a column, against a single grid-of-terraces stamp | Whether the terrain needs a new stamp kind; stamp identity |
| **CS5, the skyline** | Skyline tiles through `TerrainDraw` beyond the near columns; the handover to boxes | The far field's path; what NG-37 must add for it |
| **CS6, the query** | The city's support, ray, contact and sweep against brute force; cost a call; composed with the ground | C8; the city's rank |
| **CS7, POIs** | The nearest of a kind over 10,000 sectors; reachability in 1,000 districts | The index; C6 |

**Order:** CS0 first, since it is the pull itself and measures roughly what CS2 and CS3 measure exactly. Then CS1 with
the first design, and CS4–CS7 as their slices come.

---

## 12. Recommendation

**A, the layered Manhattan pyramid, built in slices, each designed first (a formal definition, phases, questions) and
each only when pulled:**

| Slice | Builds | Pulls on null-graph or Axion | Size |
|---|---|---|---|
| **1. A road-following layout** (added 2026-12-04, at the user's word; [`city-design.md`](./city-design.md), F1–F4) | Lots along any curve, their houses and pads, props at a spacing (Nekobin's AX-15), settlements and their lanes; no draw of its own | Axion's data worker streams its records; Nekobin's villages (N1.4, N2) | S–M; lanes M |
| **CS0** | A showcase district in the site | Nothing | XS–S |
| **2. A Manhattan district on the ground** | Levels 1–5 on one deck, its lots as slice 1's frontage along its streets; stamps; boxes and facades; the query; CS1, CS2, CS4, CS6 | Perhaps a terrace-grid stamp | M |
| **3. Decks and the undercity** (designed from 2026-12-17; [`city-deck-design.md`](./city-deck-design.md), Y0–Y4) | Spans, halls, wells, links, bridges; the undercity's look | E5's holes, for ways down through the ground | M–L |
| **4. POIs** | Placement, effects, connection, the index; slice 1's settlements are POIs along roads | — | S–M |
| **5. The skyline at distance** | Skyline tiles; night lights | NG-37; reverse-Z | M |
| **6. A city-planet** | Cube faces as charts; landmarks at the corners; lights from orbit | Axion's V4: a planet frame | XL |

The slices were numbered 1–5 before 2026-12-04; the road-following layout was added as slice 1.

- **Not C, D or E.** WFC lives inside slice 3's bounded volumes. Natural caves come after slice 3, through the same
  holes, as graph-first procedural interiors.
- **What changes now:** nothing in code. The terrain's contracts already leave the room a city needs: holes reserved,
  the query's ranks, bounds per column.

---

## 13. Against the plans

- **null-graph's plan:** no cycle holds cities. Plan §1's program is batched agents, and Cycle E's ground is done (its
  pieces wait for a pull). A city cycle is new scope, the user's to open (the work README's rules against drift).
- **Axion's engine-and-game §1:** "Build only the reusable mechanisms the current milestone needs; do not build
  speculative features for hypothetical games." Nekobin's N1 needs no city, so nothing reaches Axion before a milestone
  pulls it.
- **What could pull it, the user's choice:**
  - **CS0, in null-graph's demo site:** a showcase of null-graph alone, in no game's plan;
  - **a Nekobin city line:** stations under a dense city, a cat small among towers (its pillar "a small cat in a big
    world");
  - **Axion's V4, falling from orbit onto a city-planet:** its calling card, after planet terrain.
  - **Decided 2026-12-04, none of these:** Nekobin's villages, through the road-following layout (§12, slice 1).
    Recorded as Cycle F in the plan (its §3).
- **The pieces' Q13** (open) recommends authored interiors only; a generated undercity under the ground changes it.
- **The terrain's stamp identity** (u32, unique per revision) suits districts, not blocks, at planet scale (§7.1).
- **No conflict** with T1, the surface query, 3D streaming or the extraction gate.

---

## 14. The decision

Recorded as [`work/plan.md`](./work/plan.md) §5, item 21:

| Option | What it means | Then |
|---|---|---|
| **A. The layered Manhattan pyramid (recommended)** | §3–§8, built in slices, each when pulled | CS0 when a pull comes; then slice 1's design |
| B. 2.5D only | Streets and extruded buildings on the ground | A smaller design; a redesign for decks later |
| C. Volumetric | Modules or voxels everywhere | Spikes on memory and making first; L–XL |
| D. Growth | One hero city made offline, shipped as authored content | Offline tools; not cell by cell |
| F. Not yet | Keep the study | Nothing |

**Questions, each with a recommendation:**
1. **Q-C1, the approach:** A.
2. **Q-C2, what pulls it first:** CS0 in the site, whenever cities start: XS–S, and it answers the look and both costs
   before any design. Or a Nekobin line, Axion's V4, or nothing yet.
3. **Q-C3, where it lives:** null-graph's two entries (§10). Or an Axion package, as scatter is; or the game's own code.
4. **Q-C4, caves:** the undercity's decks first; natural caves later, as graph-first procedural interiors behind E5's
   holes. Or natural caves first.

**Decided by the user, 2026-12-04:** "ok add a road following step road-following layout this basically since nekobin
rural village building is far enough to pick this up ,This is good study i liked it,yes u can now create design spec
for it".
- **Q-C1:** A.
- **Q-C2:** neither CS0 nor a city line first. A road-following layout for Nekobin's villages, added as slice 1.
- **Q-C3:** not answered in words. The design takes the recommendation (null-graph's entry) and asks it again as its Q1.
- **Q-C4:** not touched by slice 1. It stays as recommended until a slice needs caves.

The design is [`city-design.md`](./city-design.md), draft 1, the same day: F1–F4 and Q1–Q10.

---

## 15. Sources

**This repository and its neighbours, read 2026-12-04:**
- [`terrain-shape-analysis.md`](./terrain-shape-analysis.md); [`terrain-design.md`](./terrain-design.md) §1–§7;
  [`terrain-pieces-design.md`](./terrain-pieces-design.md); [`terrain-streaming-requests-design.md`](./terrain-streaming-requests-design.md)
  §7; [`api/terrain.md`](./api/terrain.md); [`api/visibility.md`](./api/visibility.md); [`work/plan.md`](./work/plan.md)
  §1, §3, §5; the README's modules; `src/extras/environment/AerialPerspective.ts` (`HeightFog`).
- **Axion** (`D:/orion-realms/axion-engine/docs/`): `engine-and-game.md` §1–§3; `architecture/ENGINE-ARCHITECTURE.md`
  §1–§2; `architecture/SPATIAL-MODEL.md`; `architecture/GAME-FLOW.md` §2–§3; `VERTICAL-SLICES.md` §1, §7 (V4);
  `ground-scatter-design.md` §6–§8; `work/log/2026-11.md` (2026-11-29, the blocks); `work/now.md`.
- **Nekobin:** `D:/orion-realms/nekobin/docs/game-design.md` §1, §3.

**Methods and examples, read 2026-12-04** (abstracts, project pages and summaries; not every full text):
- Y. Parish and P. Müller, *Procedural Modeling of Cities*, SIGGRAPH 2001: [SIGGRAPH history](https://history.siggraph.org/?p=116923);
  a summary in [Purdue's SIGGRAPH 2011 course](https://www.cs.purdue.edu/cgvlab/urban/sg_2011_course/umc_SG11_02_urban_layouts.pdf).
- G. Chen, G. Esch, P. Wonka, P. Müller, E. Zhang, *Interactive Procedural Street Modeling*, ACM TOG 27(3), 2008:
  [project page](https://www.sci.utah.edu/~chengu/street_sig08/street_project.htm).
- S. Greuter, J. Parker, N. Stewart, G. Leach, *Real-time Procedural Generation of "Pseudo Infinite" Cities*,
  GRAPHITE 2003: [PDF](https://svn.sable.mcgill.ca/sable/courses/COMP763/oldpapers/greuter-03-real-time.pdf).
- M. Steinberger, M. Kenzel, B. Kainz, P. Wonka, D. Schmalstieg, *On-the-fly Generation and Rendering of Infinite
  Cities on the GPU*, CGF 33(2), Eurographics 2014: [Eurographics library](https://diglib.eg.org/handle/10.1111/v33i2pp105-114).
- C. Vanegas, T. Kelly, B. Weber, J. Halatsch, D. Aliaga, P. Müller, *Procedural Generation of Parcels in Urban
  Modeling*, CGF 31(2), 2012: [PDF](https://www.cs.purdue.edu/cgvlab/papers/aliaga/eg2012.pdf).
- P. Wonka, M. Wimmer, F. Sillion, W. Ribarsky, *Instant Architecture*, SIGGRAPH 2003:
  [PDF](https://www.cg.tuwien.ac.at/research/vr/instantarchitecture/instant_architecture.pdf).
- P. Müller, P. Wonka, S. Haegler, A. Ulmer, L. Van Gool, *Procedural Modeling of Buildings*, SIGGRAPH 2006:
  [SIGGRAPH history](https://history.siggraph.org/?p=113547).
- E. Galin, A. Peytavie, N. Maréchal, E. Guérin, *Procedural Generation of Roads*, CGF 29(2), Eurographics 2010:
  [PDF](https://perso.liris.cnrs.fr/egalin/Articles/2010-roads.pdf). E. Galin, A. Peytavie, E. Guérin, B. Beneš,
  *Authoring Hierarchical Road Networks*, Pacific Graphics 2011:
  [Eurographics library](https://diglib.eg.org/items/33f74b9d-6792-4d51-8c32-c1d6c1824ea0/full).
- M. Lipp, D. Scherzer, P. Wonka, M. Wimmer, *Interactive Modeling of City Layouts using Layers of Procedural
  Content*, CGF 30(2), Eurographics 2011: [TU Wien](https://www.cg.tuwien.ac.at/research/publications/2011/lipp2011a/).
- T. Lechner, B. Watson, U. Wilensky, *Procedural City Modeling*, 2003:
  [PDF](https://ccl.northwestern.edu/testsite/rp/cities/papers/midgraph.cities.pdf).
- E. Bruneton and F. Neyret, *Real-time Rendering and Editing of Vector-based Terrains*, CGF 27(2), Eurographics 2008:
  [INRIA](https://evasion.inrialpes.fr/Publications/2008/BN08).
- P. Merrell and D. Manocha, *Model Synthesis: A General Procedural Modeling Algorithm*, IEEE TVCG 17(6), 2011:
  [PDF](https://www.cs.princeton.edu/courses/archive/spring11/cos598A/pdfs/Merrell10b.pdf).
- Y. Nie, S. Zheng, Z. Zhuang, X. Song, *Extend Wave Function Collapse to Large-Scale Content Generation* (N-WFC),
  IEEE Conference on Games 2023: [arXiv 2308.07307](https://arxiv.org/abs/2308.07307).
- N. Ray, B. Vallet, W. C. Li, B. Lévy, *N-Symmetry Direction Field Design*, ACM TOG 2008:
  [HAL](https://hal.archives-ouvertes.fr/inria-00331900).
- M. Mononen, Recast: span lists per column, and layers, for navigation over several floors:
  [Recast's reference](https://rwindegger.github.io/recastnavigation/group__recast.html).
- J. Dormans, *Adventures in Level Design: Generating Missions and Spaces for Action Adventure Games*, 2010:
  [PDF](https://pcgworkshop.com/archive/dormans2010adventures.pdf).
- L. Johnson, G. N. Yannakakis, J. Togelius, *Cellular Automata for Real-time Generation of Infinite Cave Levels*,
  2010: [ITU](https://pure.itu.dk/da/publications/cellular-automata-for-real-time-generation-of-infinite-cave-level/).
- Minecraft 1.18's noise caves: [Minecraft Wiki, "Caves"](https://minecraft.wiki/w/Caves).
- J. van Dongen, *Interior Mapping*, CGI 2008; its use in Marvel's Spider-Man:
  [Game Developer](https://gamedeveloper.com/programming/interior-mapping-rendering-real-rooms-without-geometry).
- S. Teller and C. Séquin, *Visibility Preprocessing for Interactive Walkthroughs*, SIGGRAPH 1991:
  [SIGGRAPH history](https://history.siggraph.org/?p=120572).
- Shadows of Doubt's interiors: [ColePowered, DevBlog #13](https://colepowered.com/2019/02/).
- Epic's City Sample: [documentation](https://dev.epicgames.com/documentation/en-us/unreal-engine/city-sample-project-unreal-engine-demonstration);
  its PCG update: [Unreal Engine](https://www.unrealengine.com/learning/city-sample-gets-a-major-update-with-pcg-and-unreal-mcp-workflows).
- Microsoft Flight Simulator's buildings: [TechCrunch, 2020-08-17](https://techcrunch.com/2020/08/17/meet-the-startup-that-helped-microsoft-build-the-world-of-flight-simulator).
- InfiniCity: [arXiv 2301.09637](https://arxiv.org/abs/2301.09637). CityDreamer, CVPR 2024:
  [CVF](https://openaccess.thecvf.com/content/CVPR2024/html/Xie_CityDreamer_Compositional_Generative_Model_of_Unbounded_3D_Cities_CVPR_2024_paper.html).
- Trantor, from fan summaries of Asimov's *Prelude to Foundation*:
  [TV Tropes](https://www.tvtropes.org/pmwiki/pmwiki.php/Literature/PreludeToFoundation).
