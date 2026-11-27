# Terrain pieces: holes and interiors, placed pieces, floating islands (Cycle E, the authored half of (b)): design

**Draft 2, reviewed 2026-11-26.**

| | |
|---|---|
| **The shape** | [`terrain-shape-analysis.md`](./terrain-shape-analysis.md)'s option (b), chosen by the user on 2026-11-26: "ok u can write design docs for b also keep the docs with some rigous condition as … pass-graph-loop-design.md" |
| **Parents** | The analysis's §4; [`terrain-design.md`](./terrain-design.md), the ground, whose contracts this keeps: §6.1 (arithmetic), §6.5 (stamps, `hole` reserved), §6.6 (bounds), §7 (the surface query) |
| **Phase** | E5, E6 and E7, each built **only when a Nekobin line pulls it** ("Build only the reusable mechanisms the current milestone needs", Axion's `engine-and-game.md` §1) |
| **Status** | **Open** (Q11–Q16). Nothing is built, and nothing is pulled yet |

**What this designs.** Three kinds of authored piece, and how each joins the ground:

| Phase | Kind | Makes |
|---|---|---|
| **E5** | **Holes and interior cells** | Caves and levels below ground: a hole in the ground where a mouth is, and authored interiors in their own streamed cells |
| **E6** | **Placed pieces** | Arches, overhangs, rocks, bridges: the game's meshes with colliders, set into the ground by stamps |
| **E7** | **Floating islands** | Double heightfields (a top and an underside), made, drawn and queried by the ground's own machinery |

It also specifies the **composition rule** Axion applies when several sources answer the surface query.

**What the ground already reserves,** so none of this changes it:
- the `hole` stamp operation and `Tile.holes`;
- `SurfaceHit.source`;
- bounds per column, which pieces widen;
- the canonical order `(priority, id)`;
- the query's window.

## Review disposition (Draft 2)

Q11–Q16 remain open, and no phase has been pulled or implemented. The ground's Draft 2 validation, immutable
revision identities, work budgets and readiness rules also apply here. This review corrects the following blockers:

| Risk found | Required correction | Evidence before shipping |
|---|---|---|
| Width alone does not make a hole LOD transition invisible | Protect mouths in the collision/render region; test projection and mixed-LOD edges (§6.1) | EH15, EG8 |
| A portal is not the same shape as a sample-expanded cut | Author/adapt the collar to the actual retained triangle boundary | S14a, EG8 |
| General quaternion rotation does not preserve 2D stamp types | Yaw-only footprints, or separately baked world-space stamps (§6.2) | EH23 |
| `lift ≥ amplitude` ignores recipe base and edits | Validate full height intervals (§6.3) | EH16 with nonzero bases and stamps |
| Equal rim heights alone do not establish a closed mesh at every LOD | Shared retained topology, welded positions, manifold edge tests | EH16, EG9 |
| Packing rank with a u32 ID into 24 bits aliases sources | Structured identity from the ground's `SurfaceSource` | EH18 with high IDs and multiple cells |
| Least absolute signed distance can classify a union incorrectly | Sign-first classification; no SDF promise (§6.4) | EH18 with overlapping solids |

Integration facts retain their original provenance unless explicitly rechecked. Acceptance tests below describe future
work, not results obtained by this document review.

---

## 1. Purpose

**What it does.** A Nekobin line that wants a cave, an arch or a floating island gets one without a redesign:
- the ground cuts exact holes, and draws them as it answers them;
- Axion streams authored interiors into cells below ground;
- placed pieces carry their own meshes and colliders;
- islands are made, drawn and queried as ground in their own frame;
- every answer of the surface query is composed in one fixed order.

**The pull rule.** A phase starts only when a Nekobin line's design asks for its feature. Its part of spike S14 runs
first (§10). Until then, this document is the contract that the ground keeps room for.

**The most important pre-existing facts (§4):**
- **The portfolio's walker already composes the ground with authored pieces,** taking the larger of the ground and the
  platform tops, with no window (`walking.ts:38`). E6 is that, made general and given a window.
- **Axion already has an `authored` content source,** returning the same manifest as the procedural one
  (`assets.ts:84`–94). Interiors use it.
- **C13's exit asks for "occupied cells above/below ground"**, and streaming is 3D (`Engine.ts:46`).
- **C12's colliders are "boxes, discs and ground heights"**: no triangle-mesh collider. An arch needs one, or a compound
  of boxes (§9).
- **null-graph has no mesh collider anywhere.** It does draw meshes at levels of detail (`MeshletBuilder`'s LOD
  chains, visibility's LOD bands).
- **No Nekobin line asks for these yet.** The game design's later lines are themes (`game-design.md` §3.9).

**Non-goals:**
- caves carved anywhere, which is volumetric terrain, the analysis's (c);
- digging and destruction;
- caves generated by noise: interiors are authored;
- levels of detail inside interiors, beyond drawing them only near or inside their mouth;
- moving pieces: a moving platform is one of Axion's moving frames, not terrain;
- tools for authoring pieces: the game's modelling tools make them;
- physics between pieces and bodies beyond the surface query (Axion's C12).

**Principles:**
1. **Pieces are content; mechanisms are shared out.** null-graph owns holes and island heightfields. Axion owns
   placements, colliders, interiors and the composition. Nekobin owns every mesh, collider, placement, island recipe
   and interior.
2. **One rule, two places.** Whatever the CPU skips, the GPU skips; whatever the CPU answers on, the GPU draws (J1, J5).
3. **Pure composition.** Answers combine in a fixed order, never in the order content streamed in (J6).
4. **A piece widens the bounds.** No piece lies in a cell declared empty (J4).
5. **Pulled, not pushed.**
6. **Exact or nothing.** Island recipes, rim weights and the stamps under pieces use the ground's §6.1 (J7).

---

## 2. Formal definition

From the ground: `L`, the column `κ`, `N`, `K`, `s_k`, `h`, `S`, `Q`, `B(κ)`, the stamps `E_κ`, and the arithmetic rule
(`terrain-design.md` §2 and §6.1).

| Symbol | Is |
|---|---|
| `ω` | A hole stamp: `op: 'hole'`, a shape and no falloff |
| **Flagged sample** | A sample whose position lies inside the shape of some hole stamp touching its column |
| **The triangle rule** | A triangle of `S`, cut by the ground's diagonal rule, is a hole if **any** of its three corner samples is flagged |
| `w(ω)` | A hole's least width: a disc's diameter; a rectangle's shorter side; a corridor's width |
| `k(ω)` | The coarsest level at which `ω` is cut: the least `k` with `s_k ≤ w(ω)/4` |
| `ι` | An interior: authored content in one or more cells, delivered by Axion's `authored` source, with a portal polygon that a hole's mouth matches |
| `π` | A placement: `(id, priority, piece, anchor cell, offset, basis, scale, seed)`. The basis is a unit quaternion given as data, and the scale is a dyadic rational |
| `P` | A piece definition (the game's): meshes with levels of detail, a collider, footprint stamps in the piece's frame, and a local box |
| `ν` | An island: `(id, priority, anchor cell, offset, footprint F, rim r, y₀, top (R_t, lift), underside (R_u, drop))`. `F` is a convex polygon of 3–16 vertices, in metres |
| `d_F(x, z)` | The distance from `(x, z)` to `F`'s boundary inside `F`, and 0 outside it |
| `ρ(x, z)` | The rim weight, `smoothstep(0, r, d_F(x, z))` |
| `T(x, z)` | The island's top: `y₀ + ρ·(lift + h_t(x, z))` |
| `U(x, z)` | The island's underside: `y₀ − ρ·(drop + h_u(x, z))` |
| `A_t`, `A_u` | The top's and the underside's noise amplitude sums, as the ground's §6.6 computes them |
| `Q*` | Axion's composition of the ground's `Q`, the islands', the placements' colliders and the interiors' colliders (§6.4) |

**Invariants:**
- **J1, holes agree.** At every level where a hole is cut, the CPU (the query) and the GPU (the draw) drop exactly the
  triangles the triangle rule names.
- **J2, holes at distance.** A hole is cut at every level `k ≥ k(ω)`, and the ground is drawn closed over it at coarser
  levels. The query always uses the finest level, so the walker always meets the hole.
- **J3, no answer from partial content.**
  - `Q*` is a function of the content, never of what has finished loading.
  - Before the walker comes within reach of a hole, Axion holds its interior's colliders in the simulation worker,
    through C13's predicted streaming or a stall.
  - The ground's own answer over a hole (none) never depends on load state.
- **J4, bounds include pieces.** Every bound Axion uses to declare a cell empty includes every placement's and island's
  bounds. No piece lies in an empty cell.
- **J5, islands are watertight.** On `F`'s boundary `ρ = 0`, so `T = U = y₀`; full interval checks ensure `T ≥ U`.
  Both surfaces use identical retained triangle topology and transitioned xz positions. Every geometric boundary
  edge has coincident top/under endpoints, and the welded nondegenerate mesh has exactly two incident faces per
  edge with opposing orientation. Equality at selected samples alone is not a proof; EH16 checks this at every LOD.
- **J6, canonical composition.** Sources combine by `(rank, cell key, priority, id)`, giving the same answer in any
  streaming order.
- **J7, exact pieces.** Island recipes, rim weights and footprint stamps use the ground's §6.1. A placement's numbers
  are data. Meshes and colliders are the game's bytes.
- **J8, free until pulled.**
  - Before E5, `Tile.holes` is `null` and `hole` is refused.
  - The ground's CPU entry stays within 64 bytes of its size line without this document's code.

**Testable properties:**

| # | Property | Test |
|---|---|---|
| PP1 | Hole flags equal containment computed by brute force; a tile no hole touches has `holes = null` | EH13 |
| PP2 | Support, ray and contact near holes equal brute force under the triangle rule, at 10,000 points | EH14 |
| PP3 | Every level coarser than `k(ω)` carries no flag of `ω`; the finest level always does | EH15 |
| PP4 | An island's rim samples are bit-identical between top and underside, and `T ≥ U` at every sample | EH16 |
| PP5 | No sample of a piece or island lies in a cell declared empty | EH17 |
| PP6 | Composed answers equal brute force over every source, identical in three random load orders | EH18 |
| PP7 | The drawn holes are exactly the triangle rule's triangles | EG7 |
| PP8 | A scripted walk under an arch, onto an island and into a cave meets the expected surface at every beat | EG10 |

---

## 3. Architecture

```
the game: hole stamps, interiors, placements and pieces, islands (data and meshes)
   │
   ├─ null-graph/terrain        holes into Tile.holes (E5); island tiles T and U (E7); bounds widened by both
   ├─ null-graph/terrain/draw   holed tiles drawn by the exact variant (E5); island tiles top and underside (E7)
   │
   └─ Axion: placements and their colliders (C12), interiors (authored source, C13 below ground),
             Q* = composition of the ground, islands, placements and interiors (§6.4): the walker's query
```

| Owner | Takes | Phase |
|---|---|---|
| **null-graph** | Hole flags; the triangle rule in the query and in the draw; the level rule; island tiles, their drawing and their answers; bounds widened by islands | E5, E7 |
| **Axion** | Placements' storage and streaming; their colliders (C12, a mesh collider by Q16); interiors through its `authored` source and its streaming below ground (C13); the composition `Q*` (§6.4); the stall when an interior is not ready (J3) | E5, E6, E7 |
| **Nekobin** | Every mesh, collider, placement, island recipe, interior and hole: content | Each, when its line pulls |

---

## 4. Integration facts

Checked on 2026-11-26, as the ground's §4.

| Fact | Where |
|---|---|
| `ContentSource` includes `'authored'`, and a `ContentRequest` names it with a `ref` (an endpoint or a bundle key) | Axion `packages/core/src/contracts/assets.ts:84`–94 |
| "`authored` (bundle load) … The render worker cannot tell which produced a cell" | Axion `docs/architecture/workers/CONTENT-POOL.md` §4 |
| C13: "Full 3D streaming remains available"; exit: "occupied cells above/below ground pass" | Axion `docs/nekobin-roadmap.md:593` |
| C12 builds "colliders per cell (boxes, discs and ground heights)": no triangle-mesh collider | `nekobin-roadmap.md:572` |
| C9's walker takes obstacles "as data, from whoever owns them": boxes and discs today | `nekobin-roadmap.md:474`; §5's `Obstacle` |
| `walkSurfaceY` returns the larger of the ground and the platform tops, with no window | Portfolio `src/scene/walking.ts:38` |
| No mesh collider in null-graph; `DiscContacts` separates discs on the XZ plane | `src/extras/physics/`; `docs/physics/README.md` |
| Levels of detail for meshes: `MeshletBuilder`'s LOD chains; visibility's `InstanceDrawOptions.lod` bands | `docs/api/geometry.md` (`MeshletBuilder`); `docs/api/visibility.md` |
| The ground reserves `op: 'hole'` (refused until E5) and `Tile.holes` (null until then) | `docs/terrain-design.md` §5.1, §6.5 |
| The ground's diagonal rule: a quad `(a, b)` is cut from `(a + 1, b)` to `(a, b + 1)` | `terrain-design.md` §6.3 |
| Nekobin's later lines are themes, none asking for caves, arches or islands yet | `D:/orion-realms/nekobin/docs/game-design.md` §3.9 |

---

## 5. Data model

```ts
// Proposed, beside the ground's §5. Positions are metres in their anchor cell's frame; numbers obey the ground's §6.1.

/** E5. The ground's Stamp with op 'hole' and falloff 0; it may name the interior behind it. */
export interface HoleInterior {
    readonly cells: readonly { x: bigint; y: bigint; z: bigint }[];   // usually below the ground
    readonly ref: string;                                             // Axion's authored bundle key
    readonly portal: readonly { x: number; y: number; z: number }[];  // anchor-local; collar matches the actual triangle cut
}

/** E6. Axion's data, specified here for the composition and the bounds. */
export interface Placement {
    readonly id: number;                            // u32, unique in its anchor cell
    readonly priority: number;                      // i32
    readonly piece: string;                         // the game's piece id
    readonly anchor: { x: bigint; y: bigint; z: bigint };
    readonly offset: readonly [number, number, number];
    readonly basis: readonly [number, number, number, number];  // unit quaternion as data; footprint restrictions in §6.2
    readonly scale: number;                         // dyadic: 2^-4 to 2^4 in powers of two, or 1
    readonly seed: number;                          // a u32, for the piece's own variation
}

/** The game's piece. null-graph never reads its meshes or collider; it reads its stamps and its box. */
export interface PieceFootprint {
    readonly stamps: readonly Stamp[];              // piece-local authoring data; restricted transforms in §6.2
    readonly box: { readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number] };
}

/** E7. A floating island, made by the ground's machinery in its own frame. */
export interface Island {
    readonly id: number;
    readonly priority: number;
    readonly anchor: { x: bigint; y: bigint; z: bigint };
    readonly offset: readonly [number, number, number];
    readonly footprint: readonly (readonly [number, number])[];  // convex, 3 to 16 vertices, counter-clockwise
    readonly rim: number;                           // metres, > 0
    readonly top: { readonly recipe: TerrainRecipe; readonly lift: number };     // lift + min(h_t) ≥ 0, checked conservatively
    readonly under: { readonly recipe: TerrainRecipe; readonly drop: number };   // drop + min(h_u) ≥ 0, checked conservatively
    readonly side: number;                          // the side of its quadtree's square: a power of two covering F
}

/** Ranks in the ground's structured SurfaceSource; never pack a u32 id into 24 bits. */
export const enum SourceRank { Ground = 0, Island = 1, Placement = 2, Interior = 3, Moving = 4 }
```

---

## 6. Mechanisms

### 6.1 Holes and interiors (E5)

- **Flags.** A `hole` stamp flags the samples inside its shape, using containment only, with no falloff. `Tile.holes`
  holds one bit per sample, `(N + 1)²` bits, and is created only for tiles a hole touches. Heights and bounds are
  unchanged.
  Bits are row-major `index = z·(N+1)+x`, least-significant bit first within each byte; unused trailing bits are zero.
  Hole shapes are disc, rectangle or corridor only, with closed-boundary containment. Image holes are refused.
  `HoleInterior` association is Axion metadata keyed by the stamp's stable ID, not an undeclared field on `Stamp`.
- **The triangle rule on the CPU.** Support, ray, contact and sweep skip any triangle with a flagged corner. Over a
  hole, the ground answers none, so the walker's `Q*` answers from the interior behind it.
- **The triangle rule on the GPU (J1).**
  - Discarding where an interpolated flag is above zero is not exact: it keeps pixels on the edge opposite a flagged
    corner.
  - Tiles with holes are drawn instead by a **non-indexed variant**. Each vertex works out its triangle (`vertex_index
    / 3`) and its corners from the ground's diagonal rule, reads the three flags, and collapses the whole triangle to
    one point when any is set.
  - That is the CPU's rule exactly. It costs 6N² vertex invocations for those tiles alone, instead of `(N + 1)²`.
  - Tiles without holes keep the indexed path.
- **The level rule (J2).**
  - A hole is cut at levels `k ≥ k(ω)`, where `s_k ≤ w(ω)/4`, so at least four quads span its least width. Coarser
    levels ignore its flags and draw the ground closed.
  - World-space width/range alone does not bound projected pixels: FOV, viewport, slope and grazing angles matter.
    `w/4` is a minimum sampling criterion, not a visibility proof. Pin finest, unmorphed mouth tiles and compatible
    neighbours throughout the walker's interaction region. Outside it, S14a must measure projected closure/popping
    and define a per-mouth transition policy; Q12 remains blocked until that policy passes EG8.
  - A coarse closed neighbour must never border an open fine cut without a tested collar or constrained selection.
    The any-flagged rule expands the opening beyond the analytic stamp. Derive the retained-edge boundary from the
    finest triangle mask; the interior collar covers that boundary and its height variation, not merely the stamp
    polygon. Budget its width and prevent ground/interior z-fighting. A too-small mouth mesh is rejected content.
- **Interiors.**
  - A hole stamp names the interior's cells and bundle.
  - Axion streams them through its `authored` source when the mouth's column enters the neighbourhood: below ground,
    as C13's exit asks.
  - Their meshes and colliders are the game's, drawn and collided by Axion.
  - **J3 is Axion's rule:** the simulation holds an interior's colliders before the walker can reach its mouth, or
    holds the walker there. A query never answers from a half-loaded scene.
- **Bounds.** Holes change no bound. An interior's cells are declared occupied by their own source, not by the ground.

### 6.2 Placed pieces (E6)

- **Footprint stamps.** A piece's footprint stamps (flatten under its base, lower where it sinks in) are transformed by
  its placement and join the column's stamps in canonical order. Deterministic floating-point operations are not
  exact real rotations. For stamp-bearing placements, permit positive power-of-two scale and yaw-only quaternion
  (x=z=0, norm within the validated tolerance); full pitch/roll requires separately baked world-space stamps.
  Transform disc centres/radii, rectangle axes/extents, corridor points/y/width, falloff and height amounts explicitly,
  including vertical offset for set/flatten but not raise/lower magnitudes. Rotated image grids are not representable
  by the current image schema: refuse them or supply pre-baked images. Assign transformed stamp IDs globally;
  do not reuse local piece stamp IDs across placements. EH23 verifies transformed bounds and seam consistency.
- **Meshes** are drawn by Axion (or the app) at their own levels of detail. The ground draws nothing of a piece.
- **Colliders** are C12's. An arch or an overhang needs a triangle-mesh collider, or a compound of boxes (Q16). That
  collider answers the five queries in the same terms as the ground's §7.
- **Bounds (J4).** The placement's transformed box widens the bounds of every column it overlaps, and so the empty-cell
  answers. Transform all eight box corners with outward rounding and include collider bounds, not just visible mesh
  bounds. Rasterize closed horizontal extents conservatively into column coverage; use anchor-relative bigint cell
  differences before Number conversion. Preserve separate source occupancy: unioning surface intervals is not a
  reason to skip authored content between or beneath them.

### 6.3 Floating islands (E7)

- **Construction.** `T = y₀ + ρ·(lift + h_t)` and `U = y₀ − ρ·(drop + h_u)`, with `ρ` the rim weight.
  - Let the complete outward bounds, including base and supported edits, be `[m_t,M_t]` and `[m_u,M_u]`.
    Require outward lower bounds of `lift + m_t` and `drop + m_u` to be nonnegative. The old amplitude-only test
    was sufficient only for zero-base, unstamped recipes. Reject hole stamps on islands.
  - Inside a validated convex CCW footprint, `d_F` is the minimum nonnegative inward edge-plane distance; outside
    it is zero. Derive edge normals from vertices using the permitted arithmetic and sqrt, rejecting zero-length
    edges and inconsistent winding. Clamp `ρ` to `[0,1]`; set boundary/outside heights explicitly to the same `y₀`
    value, including canonical +0, rather than relying on multiplying by zero.
- **Tiles.**
  - An island has its own quadtree over a square of side `side` (a power of two covering `F`), with the ground's `N`
    and the levels that reach the ground's finest spacing.
  - `makeIslandTile` gives both height arrays.
  - Samples outside `F` have `ρ = 0`, so `T = U = y₀` there, bit-identically.
  - **The rule is not the hole's.** A triangle whose three corners all lie outside `F` is flat and shared by both
    surfaces, and is dropped. A triangle straddling the boundary is kept: its outside corners are where top and
    underside meet, which closes the rim (J5).
  - Dropping on "any corner outside", the hole's rule, would remove the boundary triangles and leave the remaining
    edge, inside `F` where `T > U`, open.
  - The same exact variant draws island tiles, with "all corners" in place of "any corner".
  - This produces a **grid approximation** to F, not a polygon-clipped mesh. A thin footprint can contain no
    samples and vanish; reject unresolved features or require finer spacing. Pad the quadtree square by at least
    one coarsest-grid ring so retained triangles never terminate at its outer edge with nonzero thickness.
    Top/under selection and edge transitions are shared. EH16 welds equal positions and checks edge incidence,
    orientation, degenerates and boundary positions across tile/LOD edges; if that fails, use explicit clipped rim
    geometry or defer E7. S14c must settle the topology, not merely photograph matching rim samples.
- **Drawing.** The proposed E7 extension registers an island handle, paired tiles and an island `TerrainSurface`
  adapter; its concrete signatures must be designed in S14c (the current `TileKey` alone cannot identify an island).
  Top/under use shared instances/selection, with underside winding reversed. A separate surface-kind parameter
  extends the E7 material hook; do not steal one of the existing four material weights. Islands cast into cascades.
- **Answers.** Islands answer through `TerrainSurface`:
  - support over `T`, within the window;
  - ray, contact and sweep against `T` and `U` together, a closed solid;
  - solid against the **retained triangulated** top/under, not analytic F (boundary triangles extend beyond F).
    Return a negative classification measure only between those surfaces; outside/no retained triangle is positive
    or +Infinity. It is not an SDF. Include upward-facing underside triangles in support if the recipe creates them;
    the support predicate, not the name "top", decides eligibility.
- **Bounds:** outward enclosure `[y₀ − max(0, drop + M_u), y₀ + max(0, lift + M_t)]` in anchor-local metres,
  widened for f32 storage, transforms and the actual retained footprint. The anchor's Y remains bigint (J4).

### 6.4 Composition (Axion's, specified here)

Each source answers alone (the ground, each island, each placement's collider, each interior's colliders, Axion's
moving colliders). Axion's `Q*` then combines them:

| Query | Combined answer | Ties |
|---|---|---|
| support | The highest surface within the window | Lower `(rank, cell key, priority, id)` wins |
| ray | The nearest hit | As above |
| contact | The deepest penetration | As above |
| sweep | The earliest fraction of the path | As above |
| solid | Negative if any source is negative: choose the largest negative value among inside sources; otherwise zero if any is zero, else the least positive value (or +Infinity for no source) | As above; classification measure only, not Euclidean union distance |

The order is a total one on content, never on arrival, so `Q*` is pure (J6). `SurfaceHit.source` names the winner, so
the walker and the sounds know what was struck.

**Identity and ties.** Compare cell axes numerically as bigint `(x,y,z)`, never lexicographically as decimal strings.
Use the ground's structured `SurfaceSource` with u32 ID scoped by rank and anchor cell. Equal metric values use
that total order, then canonical primitive ID. Do not use a pairwise epsilon comparator (it is not transitive).
Require finite hit metrics; misses do not compete. World-space queries are transformed to source-local frames
before bounded geometry work, and results back into the query's origin frame before comparison.

**Union limits.** The deepest contact is one candidate, not a minimum translation out of intersecting solids and
not a contact manifold. Axion's solver owns multi-contact resolution. For a union, an outside positive value must
never override an inside negative value merely because its magnitude is smaller. Readiness is a versioned snapshot:
preflight every source overlapping the query footprint/swept region, not just interior colliders. Unknown or unloaded
required content stalls/refuses; it never masquerades as empty. Choose safety reach from maximum motion per tick,
radius, support windows and streaming latency, not a fixed camera distance alone.

---

## 7. Tests

The ground's EH and EG series continue here.

| ID | Where | Checks | Expected | Catches |
|---|---|---|---|---|
| EH13 | Headless | Hole flags for discs, rectangles and corridors, against brute-force containment; tiles no hole touches | Equal; `holes === null` for untouched tiles | Containment errors; flags allocated everywhere (J8) |
| EH14 | Headless | Support, ray and contact at 10,000 points around holes, against brute force under the triangle rule | Equal | The quad rule used by mistake; a missed corner |
| EH15 | Headless | `k(ω)` for each shape; flags at every level | No flag of `ω` below `k(ω)`; the finest always flagged | Holes drawn at distance; holes missing near the walker (J2) |
| EH16 | Headless | Island tiles and mixed-LOD boundaries; nonzero recipe bases/edits; unresolved footprints; welded edge incidence/orientation | Equal rim positions; T ≥ U; closed oriented nondegenerate mesh; invalid full intervals and unresolved footprints refused | Leaky or inverted islands, amplitude-only bounds and inconsistent top/under topology |
| EH17 | Headless | 1,000 random scenes with islands and placements: every piece sample against the empty-cell answers | None in an empty cell | Bounds that forget pieces (J4) |
| EH18 | Headless | A reference `Q*` (§6.4) over ground, islands, placements (box colliders) and interiors: the five queries at 10,000 points, in three random load orders | Equal to brute force over all sources; identical across orders | Composition in arrival order; a tie broken by chance (J6) |
| EH19 | Headless | The pieces' code under EH9's scan; goldens for island tiles and hole flags; EH2's four engines | No forbidden name; goldens equal; four engines agree | Inexact pieces (J7) |
| EH20 | Headless | Before E5 lands: the ground's size line; `Tile.holes`; `'hole'` | Within 64 B; `null`; refused | Pieces' cost paid early (J8) |
| EH23 | Headless | Repeated piece placements, high IDs, yaw/scale/offset stamp transforms, pitched bases and rotated images | Unique source/stamp identities; bounds and shared samples agree; unsupported transforms refused | False exact-transform claims and identity aliases |
| EG7 | Node/Dawn AMD and NVIDIA; Chrome AMD | A holed tile drawn with a debug target recording each triangle's id | Exactly the triangle rule's triangles missing | J1 |
| EG8 | The same | A camera receding from a cave mouth across levels | No crack around the mouth; no hole drawn below `k(ω)` | J2's transition |
| EG9 | The same | An island at grazing angles over a magenta background; its shadow on the ground | Zero magenta pixels through the rim; the shadow present | Leaks; missing casters |
| EG10 | The same, in a worker | S14's scripted walk as a regression: under an arch, onto an island, into a cave, with Axion's `Q*` | The expected source and height at each beat; frames within D17 | The composition as the walker meets it |

Every test is seen failing first. EH14 against the quad rule; EH15 with the level rule removed; EH16 with `lift = 0`;
EH18 composing in arrival order; EG7 with the interpolated-discard shortcut.

---

## 8. Errors

| Situation | Message |
|---|---|
| A hole with a falloff | `Stamp 31: a 'hole' takes no falloff (got 2 m).` |
| A hole too narrow for the finest level | `Stamp 31: hole width 1.5 m is under 4 quads at the finest spacing (0.5 m).` |
| An island not convex, or with too many vertices | `Island 3: the footprint must be convex with 3 to 16 vertices.` |
| An island that could invert | `Island 3: lift + top minimum is -2.5 m; raise lift or change the recipe.` |
| A placement scale not a power of two | `Placement 12: scale 1.5 is not a power of two between 2^-4 and 2^4.` |
| A basis that is not a unit quaternion | `Placement 12: basis has length 0.98; give a unit quaternion.` |
| A phase not built | `Island 3: islands are the terrain pieces' phase E7, not built.` |

---

## 9. Touchpoints

| Change | Required? | Fallback, and its cost |
|---|---|---|
| **null-graph E5:** hole flags in tiles; the exact variant in the draw; the triangle rule in `TerrainSurface` | For caves | — |
| **null-graph E7:** island tiles, their drawing and their answers | For floating islands | Islands as plain meshes with mesh colliders (E6): no level of detail of their own, and their seams are authored |
| **Axion C12:** a triangle-mesh collider answering the five queries (Q16) | For arches and overhangs (E6) | Compounds of boxes: coarse to walk on and under |
| **Axion C13:** interiors streamed below ground with their mouth's column; a stall when one is not ready (J3) | For caves (E5) | None: without it the walker could fall into an unloaded cave |
| **Axion:** `Q*`'s composition (§6.4) | For any piece | — |
| **Axion's `authored` source** for interiors | For caves (E5) | Exists (`assets.ts:84`) |
| **Nekobin:** meshes, colliders, placements, island recipes, interiors and holes | Each, as its line pulls | — |

---

## 10. Build order

Each phase starts only when a Nekobin line pulls it, after its spike.

| Step | Pulled by | Builds | Exit | Size |
|---|---|---|---|---|
| **S14a** | A line with a cave | A cave mouth (a hole stamp) and an interior cell below ground, streamed by Axion; a walk into it | The walk's answers; memory per cell; the interior ready before reach | Days |
| **E5** | The same | Hole flags, the triangle rule in the query and the draw, the level rule; Axion's interior streaming and stall | EH13–EH15, EH19, EH20 seen failing first; EG7, EG8 on the three pairs | S–M |
| **S14b** | A line with an arch or an overhang | An arch with a mesh collider and footprint stamps; walks under and over it | The answers; the collider's cost per query | Days |
| **E6** | The same | Restricted deterministic footprint transforms; bounds widened; Axion's mesh collider (Q16) and `Q*` | EH17, EH18, EH23; EG10's arch beat | S (null-graph), M (Axion) |
| **S14c** | A line with floating ground | A double-heightfield island; walks onto and under it | Watertightness; memory; frame time | Days |
| **E7** | The same | Island tiles, drawing (top and underside), answers, bounds | EH16, EH17, EH19; EG9, EG10's island beat | M |

**Deferred:**
- caves carved by noise, and overhangs from 3D noise (volumetric, (c));
- destructible pieces;
- moving islands (a moving island is a vehicle: Axion's moving frames);
- pieces with their own physics;
- levels of detail inside interiors;
- holes in islands.

---

## 11. Where this refines the analysis

| The analysis says | This proposes |
|---|---|
| Caves: "a hole in the heightfield where the mouth is" | The triangle rule, exact on CPU and GPU by a non-indexed variant; the level rule `s_k ≤ w/4` |
| Floating islands: "a double heightfield … from the same seeded noise" | Full recipe-interval checks and shared retained topology; watertightness is an EH16/S14c acceptance gate, not a consequence of amplitude sums alone |
| The query's union: "the highest surface within the window among them, in fixed order" | A rank and tie rule for all five queries (§6.4) |
| Interiors streamed below ground | J3: no answer from partial content; Axion holds the walker if an interior is late |
| Pieces' colliders in C12 | A triangle-mesh collider, or box compounds as the fallback (Q16) |

---

## 12. Open questions

11. **Q11, the hole rule.** The triangle rule (any corner flagged), rather than a rule per quad. *Recommended.*
    **Open.**
12. **Q12, holes at distance.** Cut where `s_k ≤ w/4`, closed at coarser levels, with the mouth mesh covering the
    transition. *Recommended.* **Open.**
13. **Q13, interiors.** Authored cells only; interiors generated by noise deferred. *Recommended.* **Open.**
14. **Q14, islands.** Double heightfields by the ground's machinery (E7), rather than meshes only. *Recommended.*
    **Open.**
15. **Q15, composition.** §6.4's ranks and ties. Axion's to accept, since `Q*` is its code. *Recommended.* **Open.**
16. **Q16, pieces' colliders.** C12 gains a triangle-mesh collider when E6 is pulled, rather than box compounds only.
    *Recommended.* **Open.**

---

## Results

**2026-11-26, Draft 2 review (documentation only).** Corrected identity, composition, transforms, island bounds and
readiness contracts. Added topology and mouth-transition gates. No S14 result, collider implementation, GPU run or
accepted decision is claimed. See the ground's review disposition for shared corrections and verification scope.

Each step appends its own here: the numbers, the GPU and browser, the commands, the evidence paths, and what was not
run.
