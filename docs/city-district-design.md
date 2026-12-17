# Manhattan districts on the ground (Cycle G): design

**Draft 1, 2026-12-06.** Written at the user's word, after 1.3.5: "ok go with A, start the district design". It is
slice 2 of [`cities-direction-study.md`](./cities-direction-study.md)'s pyramid: a Manhattan district on the ground.
No code yet. The same day the user decided Q1–Q4 as recommended and started CS0: "ok go with recommendations for
q1-q4 and start CS0". Q5–Q9 are open.

| | |
|---|---|
| **The direction** | The study's option A, a layered pyramid of small exact algorithms built in slices, approved 2026-12-04 |
| **This slice** | The study's slice 2: "Levels 1–5 on one deck, its lots as slice 1's frontage along its streets; stamps; boxes and facades; the query; CS1, CS2, CS4, CS6" |
| **Chosen** | 2026-12-06, the user's option A of four (districts; POIs; decks; the physics study): "ok go with A, start the district design" |
| **Parent** | [`city-design.md`](./city-design.md), slice 1, released as 1.3.5. This design keeps all its contracts (its K1–K13) and reuses its roads, frontage, pads, conflicts and keys |
| **Pulled by** | CS0, a showcase district in null-graph's demo site (`npm run dev`): the study's own first pull (its §11, §13). No game asks for a city yet: Nekobin's villages were slice 1's pull, and Axion's V4 is far off |
| **Phase** | G0, this design. Its phases G1–G5 are in §12 |
| **Status** | **Open:** none. Decided 2026-12-06: Q1–Q4; Q3a, Q4a, Q10, Q11; Q7, Q12–Q14 (G1's gate closed). Decided 2026-12-16: Q5, Q6, Q15–Q17 (G2's gate closed, §6.10); Q8, after 1.3.8 reached npm; Q18 and Q19 (G3's gate closed, §6.11); Q20 and the draw's size line, after G3's build; Q9 (1.3.9) and the showcase page's place (Q8), after G5's build. CS0, CS1, CS3, CS4 run. **G1 built 2026-12-06**, committed for 1.3.6 on 2026-12-14 (Q9), every city test passing; its size line, 35,000 B, approved the same day. **G2 built 2026-12-16** and committed for 1.3.8 the same day, ahead of G3–G5, at the user's word ("u can bump to v1.3.8 and proceed for commits and push"): every district test passing, 37 mutants failing their tests, DH2 equal in five V8 runs; the city's line 44,000 B (42,192 B measured), set by the user the same day. **G3 built 2026-12-16** (`null-graph/city/draw`) and committed for 1.3.9 the same day, with Q20's scan stage: every city test passing, 40 headless and 15 GPU mutants failing their tests, the GPU suite passing on Dawn (AMD iGPU, GTX 1650) and in Chrome; frame times at CS3's scale in the Results; its size line 12,000 B (11,165 B measured), set by the user the same day. **G5 built 2026-12-16** and committed for 1.3.9 the same day, at the user's word ("Release as 1.3.9 (Recommended)"): the guide grown, DH16 and CG7 with their mutants (44 headless, 16 GPU, each failing its test). **The showcase page built 2026-12-16** in this repository's harness (Q8): the guide's district at dusk, shot on both GPUs and measured 2026-12-17 (Results): the scene within 31 % of D17, a crossing into another cell 4–5 ms of the main thread in the guide's example (the first 18–20 ms), nearly all of it `packBoxes`, which makes about 2 KB of garbage a box (not fixed: `src/`, for a later release). Every step of §12 is built but G4, which Q5 left out |

**What this designs.**
- **Districts:** regions of 1–2 km, each with a frame (an origin and a unit direction), a street spacing and a
  character, their borders decided before their insides (the study's C2).
- **Streets:** the district's oriented jittered grid, clipped to the district, with avenues and dropped segments;
  arterials along the districts' borders.
- **Blocks and lots:** the grid's blocks, their lots as slice 1's frontage along each block's streets, corners
  included.
- **Buildings:** boxes by massing rules (podium, shaft, setbacks, crown), from a density field.
- **The ground:** terraces per block, stamped as 1.3.5 stamps pads.
- **Drawing:** `null-graph/city/draw`, instanced boxes with facades in the shader, if CS3 says so (Q3).

Decks, the undercity, POIs at city scale, skylines at distance and city-planets stay later slices (§12.2).

---

## 1. Purpose

**What it does.** `null-graph/city` grows a second layout kind beside 1.3.5's: a **district layout**. A game, or the
demo site, gives a city recipe (fields, district rules, grid rules, massing rules), the ground, and optionally the
arterials and districts it authors. For each column, the district layout gives:
- the boxes the column owns (towers, podiums, lower buildings), as records;
- its streets, as roads in 1.3.5's form, so frontage, along-rules and the game's own systems follow them;
- its stamps for the ground: blocks' terraces and streets' beds;
- `covers`, `bounds` and `cellMayHoldLayout`, as 1.3.5's.

A second entry, **`null-graph/city/draw`**, draws the boxes: one unit cube, instanced, its facade made in the shader
(bays, floors, lit windows), culled by the visibility system's Hi-Z or its own (Q3).

| Who | Uses | For |
|---|---|---|
| The demo site (CS0) | `DistrictLayout.cell(κ)`, `city/draw` | A district flown through, on both GPUs |
| A game's data worker | `cell(κ)`, `stamps(κ)` | Boxes into its manifest; terraces and streets into the ground |
| A game's draw | `city/draw`, or its own instancing from the records | The boxes |
| A walker | `TerrainSurface` over the joined stamps (streets and terraces); boxes as colliders, or the city's own query (Q5) | Walking streets; touching buildings |

**The order:**
1. **G0.1, the spikes CS0, CS1, CS3, CS4** (scripts and a site page; §12).
2. **G1:** districts and their borders; the grid, streets and blocks.
3. **G2:** lots, corners, massing: boxes as records; terraces in the ground.
4. **G3:** `null-graph/city/draw`.
5. **G4:** the query, if Q5 asks for it.
6. **G5:** the guide and the release.

**Non-goals:**
- Decks, spans, halls and wells; the undercity (slice 3). This slice has one deck: the ground.
- POIs at city scale (slice 4), skylines beyond the neighbourhood (slice 5), city-planets (slice 6).
- Least-cost arterials over the ground (the study's §4) unless Q2 asks for them: arterials are the districts' borders,
  or the game's roads.
- Interiors, rooms behind windows as geometry (interior mapping in the shader is in scope, §8), detail kits near the
  camera (shopfronts, signs) beyond a hook for the game's own.
- Traffic and crowds: the agents' slice, which the walking graph here would serve later.

**Principles:** 1.3.5's seven (exact or nothing; roads first; candidates, not outcomes; the recipe is data; the ground
is the terrain's; pulled, not pushed; seen failing first), and one more:
8. **Borders first.** A region's border is decided by its parent level alone, from a fixed neighbourhood, so two columns
   that share a district compute the same district, and nothing is stitched (the study's §3.3).

**Extraction gate,** as 1.3.5's:
1. **The capability and the policy:** null-graph gives districts, grids, blocks, lots, massing and their draw; the game
   gives the recipe, styles and fields.
2. **Left out when unused:** `city/draw` is an entry of its own; a game drawing its own meshes carries none of it, and
   an app importing neither carries none of either (DH10).
3. **The contrasting fixtures:** a flat Manhattan-like grid of towers on a plain, and a hill town whose terraces step
   down a slope with low buildings.
4. **The tests:** §9.

---

## 2. Formal definition

1.3.5's symbols hold (`L`, `κ`, `σ`, `h₀`, `s_K`, `𝓡`, `A`, `ϱ`, `L/N`, `own`, `≺`, `⋈`, `keep`). New:

| Symbol | Is |
|---|---|
| `Δ` | The district recipe: the game's data (§5) |
| `F_d`, `F_ρ`, … | The recipe's fields: density, character and others, smooth functions of a world point (the layout's own noises, or the game's) |
| `ℓ` | A level: 1 sector (arterials), 2 district, 3 block, 4 lot, 5 building (the study's §3.1) |
| `Q_2` | The district lattice: squares of side `q_2` (1–2 km), each with a site `c_i = q_2·(i + ½ + j·(u_i − ½))`, `u_i` hashed per axis |
| `D_i` | District `i`: the points nearer `c_i` than any other site (a Voronoi cell of the jittered lattice), or the game's polygon (Q1) |
| `∂D_i` | Its border: the bisectors with its neighbours' sites, read within two lattice squares |
| `(o_i, d_i)` | Its frame: origin `o_i = c_i`, unit direction `d_i`, chosen from the recipe's direction field and quantized to a table of unit vectors (no angles, §6.1) |
| `(u, v)` | A point in the frame: `u = d·(p − o)`, `v = d⊥·(p − o)` |
| `a_k`, `b_l` | Street lines: `u = a_k`, `v = b_l`, each a jittered lattice of spacing `g_u`, `g_v` (1.3.5's lattice along `s`, along `u` and `v`) |
| `β = (i, k, l)` | A block: the cell `[a_k, a_(k+1)) × [b_l, b_(l+1))` of district `i`'s grid, clipped to `D_i` and shrunk by its streets' half-widths |
| `S(β)` | Its streets: the four (or fewer, at the border) edges, as roads in 1.3.5's form |
| `λ` | A lot: 1.3.5's frontage lot along one of `S(β)`, facing into the block; or a corner lot (§6.5) |
| `M(λ)` | Its massing: a short list of boxes in the district's frame (podium, shaft, setbacks, crown) |
| `y(β)` | The block's terrace: an f32 height on the recipe's storey step (§6.6) |
| `X(κ)` | What column κ owns: its boxes, props, and the streets' and lots' records |

**Invariants.** 1.3.5's K1–K13 hold for this layout too, with "road" read as street or arterial. New:
- **K14, borders first.** `∂D_i` and `(o_i, d_i)` are functions of `(σ, Δ)` and the sites within two lattice squares
  of `i`, and nothing else. Two columns that both need district `i` compute the same district, bit for bit.
- **K15, nesting.** Every block lies in its district; every lot in its block; every box in its lot's footprint,
  grown by nothing. Every box's top lies within the district's height bound, which follows from `Δ` alone (K4).
- **K16, one frame.** Every street, block, lot and box of a district is placed in its frame by the same exact
  operations, so a box's corners are the same bits in every column.
- **K17, corners.** A lot at a block's corner faces one street; no two lots' reaches meet at a corner (K10 there).
- **K18, terraces.** Under every box's footprint, `h` is its block's terrace `y(β)`, bit for bit (K8 for blocks).

**Testable properties** (§9 numbers the tests):

| # | Property |
|---|---|
| DP1 | Goldens at six sites from 0 to the ends of i64: districts, streets, lots, boxes and stamps |
| DP2 | The engines agree (V8, SpiderMonkey, JavaScriptCore, with and without the JIT) |
| DP3 | Columns in any order and in two workers give the goldens |
| DP4 | One owner: every record once over a 7 × 7 block; equal bytes wherever computed |
| DP5 | Borders: two columns on either side of every district border in a 9 × 9 field compute the same district polygon and grid, bit for bit |
| DP6 | No overlap: boxes, reaches, streets and reserves, by brute force in 1,000 random districts |
| DP7 | Reachable: every lot's gate on a street; every street joined to the district's border streets |
| DP8 | Terraces: every finest sample under a box's footprint is its block's terrace |
| DP9 | Bounds: every box within `bounds(κ)`, made without a candidate |
| DP10 | Edits stay local: a field, an authored district or a reserve changed changes nothing farther than `ϱ` |

---

## 3. Architecture

```
the game or the site: city recipe Δ (data); fields (functions); authored districts and arterials (Q1, Q2); ground T
      │
      ├─► data worker: DistrictLayout ─► districts (K14) ─► grid, streets, blocks ─► lots (1.3.5's frontage) ─► massing
      │                     │                                    │                                            │
      │                     │                                    └─► streets as roads ─► along-rules (lamps, trees)
      │                     ├─► cell(κ): boxes, props, streets ─► the game's manifest, or city/draw
      │                     ├─► stamps(κ): terraces, streets' beds ─► joined with the game's ─► makeTile ─► TerrainDraw
      │                     └─► bounds(κ), covers(κ, x, z)
      │
      └─► main thread: city/draw ─► one cube, instanced; facades in WGSL; Hi-Z (Q3)
```

| Module | Role | Change |
|---|---|---|
| `src/extras/city/district/` → `null-graph/city` | Districts, grids, blocks, corners, massing, terraces; `DistrictLayout` | New, in the existing entry |
| `src/extras/city/` (1.3.5) | Roads, frontage, pads, conflicts, keys: reused by the district layout through internal modules | Refactored inside, its API and records unchanged (DH1 keeps 1.3.5's goldens) |
| `src/extras/city/draw/` → `null-graph/city/draw` | Box records to GPU instances; the facade hook; casters per cascade | New entry (G3), if Q3 |
| `src/extras/terrain/` | Nothing, unless CS4 asks for a grid-of-terraces stamp kind (Q4) | None, or a new stamp kind as a minor format change |
| The demo site | CS0's page | New page |

---

## 4. Integration facts

From the study (checked 2026-12-04) and 1.3.5 (2026-12-06):

| Fact | Where |
|---|---|
| Stamps exist for terraces and streets: `rect` flatten with an axis, `corridor` flatten along points, `paint` | `docs/api/terrain.md`, "The recipe and the stamps" |
| 1.3.5 measured pads in `makeTile`: about 15 ms over a column's coarse tiles at village density, 32 ms at a street's 155 pads; FS2 found no batched stamp kind needed at village density, and named a grid's town as where one might be | `city-design.md` Results, FS2 and F2 |
| A dense district's column holds hundreds to thousands of blocks' and lots' stamps; one grid stamp per district fits u32 ids at planet scale, one per block does not | Study §7.1 |
| The visibility system's rows are 96 B in one world frame, rewritten on a rebase; Hi-Z built in | Study §8.3; `docs/api/visibility.md` |
| `TerrainDraw` draws relative to the camera's cell and writes uniforms only on a rebase; its material hook is `terrainColor` | `docs/api/terrain.md` |
| A box record of about 32 bytes, cell-relative; the near field of 3 × 3 dense columns holds 90,000–270,000 boxes | Study §8.1, §8.4 |
| 1.3.5's frontage defers corner lots ("corner lots facing two roads … comes back only with a consumer that pulls it"): a grid pulls them | `city-design.md` §12.2 |
| 1.3.5's lots face one road, are boxes from a kind's fixed width and depth, and are kept in one round of conflicts | `docs/api/city.md` |
| D17's frame budgets: 16.7 ms on the GTX 1650, 33 ms on the AMD iGPU, Chrome at 1080p | Study §1.2, R6 |

---

## 5. Data model (sketch)

```ts
/** G1. A city of districts on the ground. Every length in metres; every direction a unit vector, never an angle. */
export interface DistrictRecipe {
    readonly format: number;
    readonly priority: number;                        // the layout's stamps take this and the next two
    readonly noises?: readonly LayoutNoise[];         // fields noise:0, … as 1.3.5's
    /** Level 2: the district lattice, or the game's districts (Q1). */
    readonly districts: {
        readonly spacing: number;                     // q_2, 1,000–2,000 m
        readonly jitter: number;                      // [0, 1)
        readonly directions: readonly (readonly [number, number])[];   // the table a district's d is chosen from
        readonly direction: string;                   // the field choosing it, read at c_i
        readonly where?: readonly Band[];             // districts kept where the field allows; else open ground
        readonly border: { readonly width: number; readonly kind: number; readonly rank: number };   // the arterials on ∂D
    };
    /** Level 3: the grid inside a district, chosen by its character field. */
    readonly grids: readonly {
        readonly spacing: readonly [number, number];  // g_u, g_v
        readonly jitter: number;
        readonly street: { readonly width: number; readonly kind: number; readonly rank: number };
        readonly avenue?: { readonly every: number; readonly width: number; readonly kind: number };   // every k-th line
        readonly drop?: number;                       // [0, 1): segments dropped by hash, for superblocks
    }[];
    readonly character: string;                       // the field choosing a district's grid and massing
    /** Level 4: lots, as 1.3.5's frontage along each block's streets, plus corners. */
    readonly frontage: readonly FrontageRule[];
    readonly corners: { readonly kind: 'skip' | 'one' };   // Q6
    /** Level 5: massing rules, by density. */
    readonly massing: readonly MassingRule[];
    readonly density: string;                         // the field for heights and keep
    readonly storey: number;                          // terraces and floors on its multiples
    readonly along: readonly AlongRule[];             // lamps and trees along streets, as 1.3.5's
    readonly props: readonly PropKind[];
    readonly caps?: Partial<DistrictCaps>;
}

/** A building as boxes: a podium filling the lot, a shaft set back, setbacks with height, a crown. */
export interface MassingRule {
    readonly id: number;
    readonly podium: { readonly storeys: readonly [number, number] };
    readonly shaft?: { readonly inset: number; readonly storeys: readonly [number, number] };   // scaled by density
    readonly setbacks?: { readonly every: number; readonly inset: number };
    readonly crown?: { readonly storeys: number; readonly inset: number };
    readonly styles: readonly { readonly style: number; readonly weight: number }[];
}

/** A box, cell-relative: about 32 bytes in the draw's buffer. */
export interface Box {
    readonly key: LotKey & { readonly part: number }; // its lot and its place in the massing
    readonly x: number; readonly y: number; readonly z: number;   // its base's middle, owner column's frame
    readonly half: readonly [number, number, number];
    readonly axis: readonly [number, number];         // the district's d
    readonly style: number;
    readonly seed: number;
}
```

`DistrictLayout` takes `{ recipe, seed, ground, reserves?, districts?, arterials?, fields? }` and answers `cell`,
`stamps`, `covers`, `bounds`, `cellMayHoldLayout` and `reach`, as `Layout` does. A district's streets are given back as
`Road`s, so a game can run 1.3.5's `Layout` along them too.

---

## 6. Mechanisms

### 6.1 Exact arithmetic, as 1.3.5's

The terrain's §6.1 operations only. Directions are unit vectors from the recipe's table, never angles: a district's
`d` is the table's entry chosen by its direction field at `c_i`, so the frame is exact data. Projection into the frame
is two dot products; back out is the transpose. Keys are structured: `(district i, axis, line k)`, `(i, k, l)` for a
block, then 1.3.5's `LotKey` with the block's street as its road.

### 6.2 Districts and their borders (K14)

As CS1 found (Results), §6.9's rows hold the formulas.
- **The lattice:** squares of `Q` whole columns (Q12). Each site is anchored at its square's corner column and
  jittered within it, so every coordinate stays small at the ends of i64.
- **Neighbours by exact predicates:** two districts border if a Delaunay triangle holds both sites.
  - **How:** a triangle is found by an in-circle test over the sites near its least site. The test runs in f64, or in
    BigInt when f64 cannot decide, with a tie rule for four sites on one circle: a regular lattice, jitter 0, has
    them everywhere.
  - **So:** every district that asks about a triangle gets the same answer.
- **Vertices made once:** each corner of a cell is the circumcentre of its triangle's three sites, in key order, in the
  least site's frame. Both sides of an edge then hold the same bits; CS1 found clipping from each side does not.
- **Built or open:** a district is built where the recipe's bands hold at its site, or where the game says so (Q13).
  An open district has no grid; its borders with built neighbours are still arterials.
- **Arterials:** each edge between two districts, one of them built, is a road of the border's width. Its key is the
  pair, and it is owned by the column holding its middle.

### 6.3 The grid, streets and blocks

- **Lines:** `a_k` in `u` and `b_l` in `v`, 1.3.5's lattice in the district's frame. Every `avenue.every`-th line is
  an avenue.
- **Segments:** each line's segment between two crossings is a street, unless its hash drops it (`drop`) to make a
  superblock.
  - **The clip:** a segment is clipped to the district's cell shrunk by its margin (the arterial's half-width and a
    gap), as an interval cut by each edge's half-plane. A segment cut short ends at the arterial.
- **Blocks:** each grid cell, shrunk by its streets' half-widths.
  - **Whole or cut:** a block is whole when its four corners lie inside the shrunk cell. It is cut when only some do;
    G2 then keeps its lots one by one, each on its own terrace (Q11). With no corner inside, there is no block.
  - **Merging:** a dropped segment merges the two blocks beside it.
- **Streets as roads:** each segment becomes a two-point `Road` piece with a street key (Q7). Slice 1's frontage and
  along-rules then follow it in G2.

### 6.4 Lots: 1.3.5's frontage along a block's streets

- Each block's edges are its streets, seen from inside: frontage rules lay lots along them, facing the street, set
  back, to a depth no more than half the block's shorter side.
- **Conflicts:** 1.3.5's one round, over all the block's lots together. Lots on two streets meeting at a corner would
  overlap there: the corner rule decides (§6.5).
- **Kinds sized to their lot:** a district's lot is filled by its massing (§6.6), not by a fixed kind. The kind's width
  and depth become the lot's own.

### 6.5 Corners (K17)

1.3.5 deferred corner lots until a grid pulled them; this is that pull.
- **`skip`:** the corner squares (each street's setback plus depth from the corner) hold no lot. Simple and exact;
  blocks show gaps at corners.
- **`one`:** the corner square is one lot, facing the higher-ranked street (ties to the lower id), and the lots along
  both streets stop short of it. Manhattan's corners are buildings, so this is the recommendation (Q6).

### 6.6 Massing and terraces (K18)

- **Height:** the density field at the lot's middle picks storeys within each part's range: podium, then the shaft
  inset from it, setbacks every `every` storeys, a crown. All on the storey step.
- **Boxes:** each part is a box in the district's frame: its footprint the lot's (inset), its base the block's terrace,
  its top on the storey step.
- **Terraces:** each block's terrace `y(β)` is the ground at its middle, rounded to the storey step and held within the
  block's streets' heights (1.3.5's pad rule, `drop` and `rise`, at block scale). Stamped as one `rect` flatten per
  block, its axis the district's `d`, or as one grid stamp per district if CS4 asks (Q4).
- **Streets' beds:** one `corridor` flatten per street segment, between its two ends' terraces: streets slope where
  blocks step.

### 6.7 Strata and ids

1.3.5's rule, one stratum more: the game's stamps, then streets' beds, then terraces, then 1.3.5's pads and lanes if
the game also runs a `Layout`. Ids in the layout's range above 2^31, by owner and place (1.3.5's §6.7). A district's
column can hold thousands of stamps: CS4 measures whether the terrain needs a grid kind (Q4).

### 6.8 Reach, bounds and owners

- **The reach:** a column reads every district whose cell, grown by a block's half-diagonal, meets its square
  (CS1, finding 3). Those districts' sites lie within `2·Q·L` of the square, and their neighbours' within two more
  squares (CS1, finding 2). Districts are made once a worker and cached (CS1, finding 4).
- **Bounds:** the ground's bounds, widened by the beds' and terraces' `drop` and `rise`, plus the tallest massing the
  recipe allows at the density field's bound: from `Δ` alone (K4).
- **Owners:** a street or arterial by its middle's column; a block by its middle's; a box by its base's middle's, as
  1.3.5's buildings.

### 6.9 The schema gate (G1)

**Closed 2026-12-06,** when the user decided Q7, Q12, Q13 and Q14 as recommended: "yes u can proceed with with recommendations". As slice 1's §6.11, it is
closed before G1's code; a change found while building is recorded here, marked as found at the build.
Each formula is evaluated as written, left to right, with the terrain's §6.1 operations (`sqrt`, never `hypot`).
Districts are keyed `(i, j)`, two bigints. A site's square is the columns `[i·Q, (i + 1)·Q) × [j·Q, (j + 1)·Q)`; its
anchor is column `(i·Q, j·Q)`.

| Item | Format version 1 |
|---|---|
| **The format** | `DISTRICT_FORMAT` is 1; a recipe of another `format` is refused |
| **The hash** | 1.3.5's MurmurHash3_x86_32, seeded with σ, over 10 u32 words, finished with 40: `[tag, rule, i low, i high, j low, j high, axis, n low, n high, side]`. `i` and `j` are two's complement in two words, low first, over the whole i64 range. `axis` is 0 for `u`, 1 for `v`, and `0xffffffff` for none; `n` is a line or segment index, within ±2^53; `side` is as 1.3.5's |
| **Tags** | `DSIX` and `DSIZ`, a site's jitter on each axis; `DKEP` built or open; `DDIR` its direction; `DGRD` its grid; `GBRK` a line's `u_n`; `GAVE` unused (avenues are by index); `GDRP` a segment's drop |
| **A site** | In its anchor's frame: `s = (Q·L)·(½ + J·(u(DSIX) − ½))` on x, and alike on z under `DSIZ`, with `J` the recipe's jitter in [0, 1] and `u = (h >>> 8)/2^24`. Products of a power of two and a 24-bit fraction: exact |
| **Another site, in a frame** | Its anchor's column difference from the frame's anchor, a bigint times `L`, plus its offset. Exact while the difference is within ±2^20 m, as the terrain's stamps; the rows use at most five squares |
| **Neighbours** | The Delaunay triangles that hold the site, among the sites of the 7 × 7 squares about it. A triangle `{a, b, c}`, taken in key order (`i`, then `j`), is Delaunay if no site of the 7 × 7 squares about `a` lies inside its circumcircle. Two sites are neighbours if a Delaunay triangle holds both |
| **The in-circle test** | In `a`'s frame, with `d` the tested site. The 3 × 3 determinant of the rows `(x − d_x, z − d_z, (x − d_x)² + (z − d_z)²)` for `a`, `b`, `c`, the orientation of `a, b, c` making it positive inside. Evaluated in f64; if its magnitude is below `2^−40` times the sum of its terms' magnitudes, again in BigInt over the coordinates scaled by `2^24` (exact integers). Zero: the tie rule |
| **The tie rule** | Four sites on one circle. The site with the least key among the four counts as if lifted by an infinitesimal: the sign is that of the determinant with the lifted column replaced by 1 in that site's row and 0 in the others, so exactly one diagonal of the four is chosen, the same from every side |
| **A vertex** | The circumcentre of a Delaunay triangle `{a, b, c}` in key order, in `a`'s frame: `B = b − a`, `C = c − a`, `D = 2·(B_x·C_z − B_z·C_x)`, `x = a_x + (C_z·|B|² − B_z·|C|²)/D`, `z = a_z + (B_x·|C|² − C_x·|B|²)/D`, with `|B|² = B_x·B_x + B_z·B_z`. Moved to another frame by its anchor difference. A cell is its vertices in angular order about its site |
| **Built** | `u(DKEP) < keep` and the recipe's bands at the site, read in its owner column; a game's choice for `(i, j)` overrides both (Q13) |
| **The frame** | The site, and `d = directions[m]`: `m` by the `direction` field at the site (Q14), `floor(v·M)` for `M` directions, at most `M − 1`. Each direction is a unit vector within 2^−20. `e = (−d_z, d_x)`. A point's `(u, v)`: `u = (p − o)·d`, `v = (p − o)·e`; back: `o + u·d + v·e`, each axis, left to right |
| **The grid** | `grids[g]`: `g` by the `character` field at the site, by weights as 1.3.5's kinds (`t = v·W`). Lines `a_n = g_u·(n + J_g·(u_n − ½))` under `GBRK`, axis 0, and `b_n` under axis 1: 1.3.5's lattice. Line `n` on `u` is an avenue if `n mod every = 0`, Euclidean |
| **The shrunk cell** | Each edge's half-plane moved inward by `m = W_a/2 + gap`, `W_a` the arterial's width: a point `p` is inside if, for each neighbour `q`, `(p − (s + q)/2)·(q − s) ≤ −m·√((q − s)·(q − s))`, in the district's frame |
| **A street** | The segment of line `a_n` from `v = b_l` to `b_(l+1)`, and alike on the other axis. Dropped if `u(GDRP) < drop`, keyed by its axis, `n` and `l` (for segments, `n` takes `l` and the line goes in `axis`, see Q7). Clipped: the interval `[0, 1]` of `t`, cut by each half-plane, `t` from `(c − p₀·w)/(p₁·w − p₀·w)` for a half-plane `p·w ≤ c`; empty, or shorter than `least`, no street |
| **A block** | The cell `[a_n + w_n/2, a_(n+1) − w_(n+1)/2] × [b_l + w′_l/2, b_(l+1) − w′_(l+1)/2]`, `w` a line's width (avenue or street). Whole if its four corners are inside the shrunk cell; cut if one to three are; else none. With dropped segments, the blocks either side of one merge (G1's record holds the merged rectangle's indices) |
| **Heights** | A crossing's `y`: `h₀` at it, in its owner column, rounded to `step` as 1.3.5's pads. A street's points take its ends' crossing heights; a clipped end takes `h₀` at its own point, rounded alike |
| **Records** | A column's: the arterials, streets and blocks whose middles it holds, each in its owner's frame, keyed. Districts are not records; their cells are read through `district(i, j)` |
| **Stamps** | Each arterial and street: a `corridor` flatten, its points and width, `falloff`, at the layout's priority, by owner then key. Ids `2^31 + 9·2^27 + c·2^24 + i`: `c` 0–8 as 1.3.5's (the owner's column mod 3), `i` below 2^24. Above 1.3.5's range, so a game can run both layouts |
| **`covers`** | 2 within a street's or arterial's half-width; else 5 within a whole block; else 0 |
| **The reach (G1)** | `ϱ = 3·Q·L + ρ_b`, `ρ_b` the largest block half-diagonal, `√((g_u·(1 + J))² + (g_v·(1 + J))²)/2` over the grids: a column reads districts within `2·Q·L + ρ_b`, and their neighbours one square more |
| **Caps (G1)** | `caps.districts` against the districts a column reads, before any is made; `caps.streets` and `caps.blocks` against a district's candidates, before its clip |
| **The recipe's checks (G1)** | `format`; `priority` an i32; `Q` an integer 1–4; `jitter` in [0, 1]; `keep` in [0, 1]; directions 1–16, each unit within 2^−20; grids 1–16, each `g_u`, `g_v` > 0, `jitter` in [0, 1), widths > 0, `every` an integer ≥ 1, `drop` in [0, 1), `least` ≥ 0, weights ≥ 0 with a positive sum; the arterial's width and gap > 0; `step` a power of two from 2^−6 to 8; fields named in `noises`; a block's half-diagonal below `L` (K3) |

---

**As built (G1, 2026-12-06).** The code keeps every row above. Where building it showed a row was loose, the code is
tighter, and these rows now stand beside the gate's:

| Item | As built |
|---|---|
| **A site** | Rounded to 1/64 m, since `J·(u − ½)` is not exact for every `J`. The in-circle fallback then scales by 2^6, not 2^24: the sites are integers below 2^22 there |
| **Neighbour candidates** | The 5 × 5 squares about the district; each triangle tested against the 7 × 7 about its least site, as the row says. DH14 checks both against an independent BigInt Delaunay over 11 × 11 squares |
| **Dropped streets** | Only streets of constant `v` at odd lines, by `u(GDRP) < drop` over `[GDRP, grid, i, j, 1, l, n]`. Blocks merge in pairs, never more, so `ρ_b` counts two rows when `drop > 0`. A district's lines of constant `v` run from an even line to an even line, so no drop sits on the range's edge |
| **A line** | `u_n` under `[GBRK, grid, i, j, axis, n, none]`: the grid's index is the rule word |
| **Arterials** | The shared edge between a border's two vertices, made by the district of lesser key when either side is built. Cut into pieces of at most 512 m, points at most 64 m apart, each point at `h₀` rounded to `step`. Keyed `(a, b, piece)`; owned by the column holding its middle |
| **The i64 range** | A street or arterial piece with a point in a column beyond the range is none; blocks need only their middle in range |
| **Caps** | `caps.districts` is counted over the districts whose cells reach the column. Then each of those districts' grids is planned against `caps.streets` and `caps.blocks`. Only after that is any height read (DH11) |
| **Streets as roads** | `roads(column)`: 1.3.5's `Road` pieces, two points a street, the anchor the owner, `width` the bed's plus `2·falloff`, `id` 0xffffffff. Words `[DSTR(i, j), axis, line, segment, 0xfffffffe]` for a street, `[DSTR(a), 2, DSTR(b), piece, 0xfffffffe]` for an arterial. Kinds and ranks: the grid's `avenue.kind`/`rank` and `street.kind`/`rank`, by default 2 and 3; arterials take the recipe's |

### 6.10 The schema gate (G2)

**Drafted 2026-12-06; closed 2026-12-16,** when the user decided Q5, Q6 and Q15–Q17 as recommended: "ok yes so v1.3.7
is released u can proceed for city requests with recommendations". G2 adds lots, corners, massing and terraces to G1's
blocks. As G1's gate (§6.9), these rows say what the code computes, before the code; a change found while building is
recorded in the rows after them, marked as found at the build.

**What the recipe gains** (format stays 1: G1 is unreleased):
- **Each grid gets `lots`:**
  - `depth`, `width`, `jitter`, `least`, `gap`;
  - `open`, the share of whole blocks left as plazas;
  - `corners`, `'one'` or `'skip'` (Q6);
  - `massing`, a weighted list of massing rules.
- **The recipe gets:**
  - `massing`, its rules (each with `podium`, `tower?`, `crown?`, `styles`);
  - `density`, a field name;
  - `storey`, metres;
  - `terrace: { falloff, curb }`;
  - two caps, `lots` and `boxes`.

| Item | Rule |
|---|---|
| **Lot words** | G1's hash, its ten words reused: `[tag, rule, i low, i high, j low, j high, side, n, l, s]`. `side` is the lot's place on its block, 0–3 for edges and 4–7 for corners; `n` and `l` are the block's key; `s` is the lot's index on its run. Tags: `LOPN` open, `LWID` a run's width, `MRUL` the massing rule, `MPOD` the podium, `MTWR` a tower or not, `MSHF` the shaft, `MSTY` the style, `MSED` the seed |
| **A block's frame** | The block's rectangle `[u₀, u₁] × [v₀, v₁]` in its district's `(u, v)` (G1), `U = u₁ − u₀`, `V = v₁ − v₀`. The depth `D = min(depth, U/2, V/2)` |
| **Open** | A whole block with `u(LOPN) < open` holds no lot: a plaza (`covers` 7) |
| **Corners (Q6)** | `one`: the four `D × D` squares at the block's corners, each a lot facing the street of lower rank (1.3.5's precedence; a tie goes to the line of constant `u`). `skip`: those squares hold nothing |
| **Runs** | Along each side, between its corner squares: a run of length `U − 2D` or `V − 2D`, `D` deep. Shorter than `least`: no lots. Otherwise `w = width·(1 + jitter·(u(LWID) − ½))`, `m = max(1, round(len / w))`, and lot `s` spans `len·s/m` to `len·(s + 1)/m` from the run's start. Each faces its side's street. The block's middle, beyond `D` from every side, is a courtyard (`covers` 5) |
| **Cut blocks (Q11)** | Each lot is kept only if its four corners lie inside the shrunk cell (G1's half-planes, `m = W/2 + gap`). A kept lot stands on a terrace of its own |
| **Density** | `ρ = density` at the lot's middle, read in its owner column, held to `[0, 1 − 2⁻²⁴]`; with no `density` field, `ρ = 1` |
| **Massing rule** | Chosen from the grid's list by `u(MRUL)` and the weights, as 1.3.5's kinds |
| **Footprint** | The lot inset by `gap/2` on every side |
| **Podium** | `n_p = lo + min(hi − lo, floor((hi − lo + 1)·ρ·u(MPOD)))` storeys, filling the footprint |
| **Tower** | Present if `u(MTWR) < min(1, share·ρ·(corner lot ? corner : 1))`. Its storeys: `n_s = lo + min(hi − lo, floor((hi − lo + 1)·ρ·u(MSHF)))`. They come in sections of `every` storeys, section `k` inset `inset + k·step` from the footprint. A section whose shorter side would fall below `least` ends the tower. The crown, `crown.storeys` tall, is inset `crown.inset` more than the last section |
| **Boxes** | Each part is a box in the district's frame. Its base: the terrace plus the storeys below it, times `storey`. `half = (f_u/2, f_v/2, n·storey/2)`. Its key: the lot's key and the part, 0 for the podium, then sections 1… and the crown last. Its style comes from `MSTY` by the rule's weights, its seed is `MSED`'s u32, and its axis is the district's `d` |
| **Terraces** | A whole block's: `y = clamp(storey·round(h₀(middle)/storey), min(y_c) + curb, max(y_c) + curb)`, `y_c` the heights of its four corner crossings (G1's rows). A cut block's lot: the same rule at the lot's middle |
| **Stamps** | Each terrace is a `rect` flatten: the block (or lot), its axis `d`, `terrace.falloff`, at priority `p + 1`, above the beds at `p`. Ids continue the column's block after its beds: `2^31 + 9·2^27 + c·2^24 + i`. No paint (Q4a) |
| **K3 for terraces** | `ρ_b + terrace.falloff < L − L/N`, and `terrace.falloff ≤` the narrowest street's half-width, so a terrace's edge stays in its street's bed: checked in the recipe |
| **Records** | A column's `lots` (key, rectangle, corner or not, the street it faces, terrace `y`) and `boxes` (as §5's `Box`), each owned by the column holding its middle. A box's middle is its lot's, since the insets are symmetric |
| **`covers`** | 2 a street's bed; 6 under a box; 5 elsewhere in a block; 7 an open block; 0 else |
| **Bounds** | The ground's, widened by `step/2 + curb`, plus the tallest building any rule allows, `storey·(podium hi + tower hi + crown storeys)`: from the recipe alone (K4) |
| **The reach** | G1's `ϱ`: lots and boxes lie within their blocks |
| **Caps** | `caps.lots` against a block's lot candidates before any is massed; `caps.boxes` against a column's boxes |
| **Recipe checks (G2)** | Each grid's `lots`: `depth`, `width`, `least`, `gap` > 0; `jitter` in [0, 1); `open` in [0, 1); `corners` one of the two words; massing indices valid, weights ≥ 0 with a positive sum. Each massing rule: storeys ranges as integers `0 ≤ lo ≤ hi ≤ 400`, `share` in [0, 1], `corner` ≥ 0, `every` ≥ 1, insets ≥ 0, `least` > 0. `storey` > 0; `density` a known field; K3 as above |

**As built (2026-12-16).** Found at the build, each changing or adding to a row above:

| Item | As built |
|---|---|
| **Format 2** | G1 shipped in 1.3.6 as format 1, so "format stays 1" no longer held. `DISTRICT_FORMAT` is 2. A format 1 recipe is read as 1.3.6 read it, and its G2 fields are refused by name. A format 2 recipe with no lots gives format 1's bytes (DH1). 1.3.6 and 1.3.7 refuse format 2 rather than drop its lots unseen |
| **The game's stamps** | In format 2, each game stamp lies below the layout's priority, with an id outside the layout's range. A column's stamps are checked when the layout first reads them, and refused by id and column (§6.7's strata; K18 needs no game stamp after a terrace) |
| **K18 in the recipe** | `storey` and `terrace.curb` are multiples of 2⁻⁶ m; with `step` already a power of two ≥ 2⁻⁶, every terrace is an f32. Half the gap holds a neighbour's kerb: `gap/2 ≥ terrace.falloff + √2·s_K + 1 mm`, `s_K` the finest sample spacing, so no other terrace reaches a sample of a triangle under a footprint. The kerb, `terrace.falloff`, is at most the narrowest of the avenue's and the street's half-widths and the arterial's half-width plus its gap |
| **K18 at the build** | A terrace's `|y|` < 2^17 m, and the ground under its rectangle within ±2^17 m (the columns' bounds, cached), as 1.3.5's pads; else refused, naming the block or lot |
| **The gate** | A lot is kept only if its gate, its front's middle, lies along its street's kept stretch. A street clipped short at an oblique border, or never kept, holds no lot (DH7) |
| **A corner's street** | A corner facing a line of constant `u` fronts the segment its gate lies along: in a merged block, the dropped street's line decides, as for a run's lots |
| **The tower** | Section `k` is inset `inset + k·setback` (the row's `step` is the tower's `setback`). A podium narrower than `least` ends the building. The crown stands on the last part built, podium or section. Parts: the podium 0 when it has storeys, sections 1…, the crown last |
| **`covers`** | 2 within a bed's half-width, first; then 6 within a lot's first box (every later part steps in from it), 7 in an open block, 5 in a whole block (its courtyard included) or a cut block's lot; else 0. An index of 16 m buckets over the 3 × 3 owners' records, as 1.3.5's. G1's answers are unchanged |
| **Caps** | `caps.lots` (default 1,024) against each block's lot candidates, every block of the district counted before any lot is massed; `caps.boxes` (default 65,536) against the boxes a column owns. `stats.lots` counts the lots massed (DH11) |
| **Records** | A whole block of a grid with lots carries its terrace `y` and `open`; blocks of grids without lots keep G1's fields alone. A lot carries its gate, the side it faces, its street, and its rule, style and seed |
| **The tags** | Pure calls, so an app importing `Layout` alone carries none of the district's tags (found at the size check: G1's already leaked) |

### 6.11 The draw's gate (G3)

**Drafted and closed 2026-12-16,** after 1.3.8 reached npm; the user decided Q18 and Q19 as recommended. It is §8 made
exact, with Q3a's three decisions: a draw entry of its own, rows of about 32 bytes relative to their own column with
the camera's offset in a uniform, and a frustum cull on the GPU with no Hi-Z. As the gates before it, these rows say
what the code computes, before the code; a change found while building is recorded after the rows, marked as found at
the build.

**The entry.** `src/extras/city/draw/` → `null-graph/city/draw` (`dist/city-draw.js`). It holds `CityDraw`,
`packBoxes` and their types. It imports no district layout and no terrain generation: it draws `Box` records, the
layout's or a game's. FH9's scan of `src/extras/city` skips `draw/`, as the terrain's scan skips the terrain's draw.

```ts
export interface CityDrawOptions {
    readonly cellSize: number;           // L: the boxes' columns are the terrain's
    readonly maxBoxes?: number;          // rows held: a multiple of 256, 256 to 4,194,304 (262,144: 8 MiB of rows)
    readonly maxColumns?: number;        // columns held at once, 1 to 256 (64)
    readonly storey?: number;            // metres a floor, for the facade: the recipe's storey (3.5)
    readonly facade?: CityFacade;        // the game's look: WGSL defining cityFacade, and its own bindings
    readonly shadows?: ShadowSystem;     // receive its cascades: cityShadow(p)
    readonly cull?: boolean;             // false: every box held is drawn, to check the culls (true)
    readonly targetFormat?: GPUTextureFormat;
    readonly depthFormat?: GPUTextureFormat;
    readonly debug?: 'position';         // each pixel's cell-relative position and its row, to rgba32float
}
export class CityDraw {
    static create(engine: NullGraph, pass: RenderPassNode, options: CityDrawOptions): Promise<CityDraw>;
    readonly batch: RenderBatch;                     // the colour batch, in its pass
    readonly stages: readonly ComputeStageNode[];    // the cull, then the scatter: run before the passes, each frame
    setColumn(column: Column, boxes: readonly Box[] | CityRows): void;
    removeColumn(column: Column): void;
    view(cameraCell: { readonly x: bigint; readonly y: bigint; readonly z: bigint }): void;
    casters(shadows: ShadowSystem, depthBias?: number, slopeScale?: number): Promise<void>;
    drawn(): Promise<{ color: number; casters: number[] }>;   // each view's count at the last frame done
    readonly stats: { columns: number; boxes: number; pages: number; highWater: number };
    destroy(): void;
}
/** Pure, no GPU: a data worker packs a column's boxes and posts the two buffers. */
export function packBoxes(boxes: readonly Box[]): CityRows;   // { count, rows: ArrayBuffer, pages: ArrayBuffer }
```

| Item | Rule |
|---|---|
| **A row** | 32 bytes, eight words, little-endian. `x`, `y`, `z`: f32, the box's base middle (`x` and `z` in its column's frame, `y` as the record's). `h = 2·half[2]`, `hu = half[0]`, `hv = half[1]`: f32. `axis`: `pack2x16snorm`, each component `round(clamp(a, −1, 1)·32767)`, as WGSL's. `meta`: `style` in bits 0–7, `min(part, 255)` in 8–15, `seed & 0xffff` in 16–31. A row names no column: its page does |
| **A page** | 256 rows, one workgroup of the cull. A column's rows fill whole pages from the first, in the order given; the last page's tail is dead. Each page has a 32-byte entry: its box in its column's frame (`lo` and `hi`, f32), its column's slot, and its live rows (0 for a free page) |
| **A page's box** | Over its live rows, in f64, from each row's packed values, the axis unpacked as WGSL does (`max(i/32767, −1)`): `x ± (|d_x|·hu + |d_z|·hv)`, `z ± (|d_z|·hu + |d_x|·hv)`, `y` to `y + h`. Widened on every side by `δ = 2^−6 m + 2^−20·(|x| + |y| + |z| + hu + hv + h)`, the row's largest, then rounded outward to f32 |
| **Packing's refusals** | Each names the box by its key: a value not finite; a `half` below 0; `|axis|` not within 2^−10 of 1; `x` or `z` outside `[−L, 2L)`; `|y|` or `|y + h|` beyond 2^20 m |
| **Columns** | Up to `maxColumns` slots. `view(cell)` writes each held column's offset, `((c.x − cell.x)·L, −cell.y·L, (c.z − cell.z)·L)`, to a uniform, as f32: exact while each product is within ±2^24 m. A column farther than that is skipped that frame, its pages culled. A rebase rewrites the slots alone, never a row |
| **Pages held** | Free pages are kept in order, and a column takes the lowest. `setColumn` on a held column replaces it, its pages freed first. The cull covers the pages below the high water mark: the highest page held, plus 1 |
| **`setColumn`'s refusals** | A column that is not two bigints; a draw out of columns or rows. Each names the column and the way out (`maxColumns`, `maxBoxes`, or `removeColumn`) |
| **The cull** (stage 1) | One workgroup a page, for each view `v`: 0 is the main camera, 1–4 the cascades when casting. A view's six planes `P` are its `viewProj`'s rows (Gribb–Hartmann, WebGPU's `0 ≤ z ≤ w`), unnormalized. The page is out of a view when its box, offset by its column, lies behind one plane: `P·c + P_w < −(e_x·|P_x| + e_y·|P_y| + e_z·|P_z|)`, with `c` and `e` the box's middle and half extents. A page out of every view reads no row. Otherwise a live row is out of a view when, for one plane, `P·c + P_w < −(hu·|P·d| + hv·|P·e| + (h/2)·|P_y| + δ·(|P_x| + |P_y| + |P_z|))`. Here `c` is the row's middle relative to the camera's cell, `d = (d_x, 0, d_z)` its axis unpacked, `e = (−d_z, 0, d_x)`, and `δ` the row's, as above. With `cull: false`, every live row survives in every view. Each workgroup writes a view's survivors as eight words of bits and a count, as the visibility system's instance cull does: no atomic across pages |
| **The scatter** (stage 2) | One workgroup for each page and view. Its offset is the sum of the counts of the pages before it in that view, summed in parallel, as the visibility system's scatter. Each survivor writes its row's index into the view's list, at the offset plus its rank among the page's survivors. So a list is in row order, the same every frame and run. The last page writes the view's count into the view's indirect arguments |
| **The draw** | One unit cube, drawn indexed and indirect: 36 vertices from an index buffer holding `0…35` (u16). The vertex index picks the face and the corner, as CS0's shader does. The colour batch reads arguments 0; cascade `k`'s caster reads arguments at `20·(k + 1)`. Group 0 holds the camera, the rows, the pages and the view's list. A vertex is at `p = (x + o_x, y + o_y, z + o_z) + d·(s_u·hu) + (0, t·h, 0) + e·(s_v·hv)`, with `s_u, s_v ∈ {−1, 1}` and `t ∈ {0, 1}`, each axis evaluated left to right. A row past its page's live count draws nothing (a list left stale by a frame without the stages) |
| **The facade** | The game's WGSL defines `fn cityFacade(f: CityFacadeIn) -> vec3f`. `CityFacadeIn` holds: the fragment's position, relative to the camera's cell; its face's outward normal; its box-local metres (along the axis from the box's middle, up from its base, across); the box's half extents (up: half its height); its face (0 +u, 1 up, 2 +v, 3 −u, 4 down, 5 −v); its style, part and seed (16 bits); and `storey`. It is a struct, so that a later release can add fields without breaking a game's facade. The facade may call `cityShadow(p)` (1 lit, 0 shadowed; always 1 without a receiver) and `cityHash(a, b, c)` (a value in [0, 1)). Its own bindings work as `TerrainMaterial`'s do (NG-28): at group 2 by default, checked before anything compiles |
| **The default facade** | Walls by style and seed; windows in bays and floors, `storey` apart from the box's base, as dark glass tinted by the sky; grey roofs; lit by a fixed sun and `cityShadow`. It gives no light of its own: lit windows are the game's facade (Q18) |
| **Shadows** | Receiving: `options.shadows` binds its receiver at group 1, as the terrain's draw does. Casting: `casters(shadows)` compiles one depth-only pipeline (no facade, cull none, `depthBias` 8 and `slopeScale` 3, as the terrain's) and adds a batch to each cascade's pass, with that cascade's camera. The cull's views grow to `1 + cascades`, the cascades' camera buffers bound into it. Calling it again is idempotent; another system, or the atlas path, is refused |
| **The stages** | Each frame, the app runs `draw.stages` before the passes that draw the boxes, and after the cameras are written (`shadows.update(camera)` included) |
| **Stats and counts** | `stats`: the columns and boxes held, the pages held, and the high water mark. `drawn()`: each view's count, read back from the arguments |
| **Not in G3** | Hi-Z (Q3a); size bands (Q19); interior mapping and lit windows in the default facade (Q18); picking; kits near the camera; the skyline at distance |
| **Tests** | **DH9:** the draw imports no district layout, and FH9 skips `draw/`. **DH10:** `city/draw` alone carries no layout and no terrain generation; `packBoxes` alone carries no GPU code; an app importing neither carries none; the size line is set at the build. **DH17** on a mock device: the pipelines compiled once, the groups bound, the rows and pages against an independent reference, every refusal before any allocation, `destroy` freeing only the draw's own buffers, and the facade's bindings. **DH17** in the GPU matrix: positions on the boxes within 1 mm (`debug: 'position'`); the culls changing no pixel (`cull: false`, byte for byte, with shadows); a rebase moving no box; columns streamed in and out; the facade's bindings; shadows and the casters' lifecycle. Frame times at CS3's scale on both GPUs go in the Results |

**As built (2026-12-16).** Found at the build, each changing or adding to a row above:

| Item | As built |
|---|---|
| **`packBoxes`** | `packBoxes(boxes, cellSize)`: the `[−L, 2L)` check needs `L`. `CityRows` carries `cellSize`, and `setColumn` refuses rows packed for another `L` |
| **Packing's refusals** | Besides the row's: a width beyond 2^20 m; a style not a u8; a part not a whole number ≥ 0; a seed not a u32; a `cellSize` not a power of two from 64 to 65,536 |
| **The row's last word** | `tag`, not `meta`: WGSL reserves `meta` (the first GPU run's compile error) |
| **An empty column** | `setColumn(column, [])` holds nothing: the column's pages and slot are freed |
| **`removeColumn`** | Returns whether the column was held |
| **Before `view`** | The camera's cell is (0, 0, 0) |
| **`destroy`** | Also disables the stages and removes them from the engine. A `casters` call still compiling then rejects ("it was destroyed") and adds nothing |
| **The scan (Q20)** | A stage between the cull and the scatter, one workgroup a view. Each lane sums the counts of a run of the pages below the high water mark; the lanes' sums are scanned in workgroup memory; each lane rewrites its run's counts, in place, as offsets. Lane 255 writes the view's total into its indirect arguments (0 with no page). The scatter reads its page's offset, and no longer sums counts or writes the arguments. `stages` holds the cull, the scan and the scatter |

## 7. The surface query

At street level the street is the terrain itself; terraces are in it (K18). Buildings are boxes:
- **Option A, colliders:** the game poses colliders from the records, as Axion's C12 does for 1.3.5's houses. Nothing
  new here.
- **Option B, the city's own query:** `support`, `ray`, `contact` and `sweep` against the boxes in reach, composed with
  the ground's by rank (the study's CS6; roofs walkable).

Q5 chooses. A walker on roofs and in canyons is CS0's showcase, not a game's need yet: recommended A now, B with decks.

## 8. Drawing: `null-graph/city/draw` (G3, if Q3)

Q3a decided the path after CS3, and §6.11 holds G3's rows: they refine this section.

- **One unit cube, instanced:** each box record becomes an instance: centre, half-extents, the district's axis, style,
  seed, relative to the camera's cell. A rebase writes uniforms only, as `TerrainDraw`.
- **The facade in WGSL:** bays and floors from box-local metres; lit windows by hash and the clock; interior mapping
  for rooms with no geometry. A hook like the terrain's `terrainColor`: `fn cityFacade(...)` the game may replace.
- **Culling:** frustum and size bands always; Hi-Z through the visibility system, or a pass of its own (CS3 decides).
- **Shadows:** casters per cascade, as `TerrainDraw`'s.
- **Not here:** kits near the camera (the game's meshes, from the records), the skyline at distance (slice 5).

## 9. Tests

1.3.5's FH-series pattern, as DH1–DH17:

| Test | Checks |
|---|---|
| DH1 | Goldens at six sites; 1.3.5's own goldens unchanged |
| DH2 | Engines (V8, SpiderMonkey, JavaScriptCore, with and without the JIT) |
| DH3 | Order and workers |
| DH4 | One owner over 7 × 7 columns; equal bytes wherever computed |
| DH5 | No overlap in 1,000 random districts |
| DH6 | Terraces: every finest sample under a box is its terrace |
| DH7 | Reachable: gates on streets; the street graph connected to the border streets |
| DH8 | Bounds, made without a candidate |
| DH9 | Entry hygiene: no forbidden name, no GPU import in `city` |
| DH10 | Bundles and size lines: `city` alone; `city/draw` alone; an app importing neither carries none |
| DH11 | Refusals by name, caps before work |
| DH12 | Edits stay local |
| DH13 | Two fixtures through one adapter: the flat grid of towers, the hill town |
| DH14 | Borders: both sides of every district border agree, bit for bit (K14) |
| DH15 | Massing against a slow reference from the gate's rows |
| DH16 | The guide's example, type-checked, bundled and run |
| DH17 | `city/draw` on a mock device; then GPU smoke and frames on both GPUs in the matrix |

Each is seen failing first; mutants as 1.3.5's.

## 10. Errors

Every refusal names what is wrong and the way out, as 1.3.5's. To be written with each phase's gate rows.

## 11. Touchpoints

| Who | What it asks | State |
|---|---|---|
| The demo site | A page for CS0, then the district fixture | Ours |
| The terrain | A grid-of-terraces stamp kind, if CS4 needs it (Q4) | A format change: its own design note |
| Axion | Nothing until a milestone pulls a city; then `city/draw` or its own instancing | None now |
| Nekobin | Nothing | None |

## 12. Build order

| Step | Builds | Exit | Size |
|---|---|---|---|
| **G0.1, the spikes** | CS0, CS1, CS3, CS4 (below) | Their numbers in Results; Q3, Q4 and the caps decided from them | S |
| **G1, districts and grids** | Districts, borders, arterials; grid lines, streets, blocks; streets as roads | DH1–DH5, DH9–DH12, DH14 on districts and streets | S–M |
| **G2, lots and massing** | Frontage along blocks, corners, massing, terraces, strata | DH5–DH8, DH13, DH15 | M |
| **G3, the draw** | `null-graph/city/draw` | DH10, DH17; frames in the GPU matrix | M |
| **G4, the query** | If Q5 is B | CS6's comparison against brute force | S–M |
| **G5, the guide and the release** | `docs/api/city.md` grown; DH16; the release note | Every headless suite; the GPU matrix | S |

**The spikes** (the study's §11, narrowed to this slice):

| Spike | Measures | Decides |
|---|---|---|
| **CS0, a showcase district** | One district on the ground, made in a worker, drawn as boxes with a facade shader in the demo site, flown through in Chrome on both GPUs | The look; first numbers for CS2 and CS3; whether the slice is worth its cost |
| **CS1, borders and locality** | Districts over a 9 × 9 field: both sides of each border; random orders, two workers | That K14 holds as designed |
| **CS3, drawing** | 100,000–300,000 boxes at 1080p, on both GPUs, through the visibility system and a draw of its own, with and without Hi-Z | Q3; D17 |
| **CS4, stamps** | `makeTile` with a district's terraces and streets as `rect` and `corridor` stamps, against one grid stamp | Q4 |

CS2 (making's cost) rides on CS0 and G1. CS5–CS7 belong to later slices.

### 12.2 Later slices

As the study's §12: decks and the undercity (slice 3, designed in [`city-deck-design.md`](./city-deck-design.md) from
2026-12-17), POIs (4), the skyline (5), a city-planet (6). Each reuses this slice's districts, grids and boxes.

## 13. Where this refines the study

| The study says | This design |
|---|---|
| Level 1: a sector lattice with least-cost arterials over the ground | Arterials are the districts' Voronoi borders, straight; least-cost routing waits for Q2 |
| Level 4: parcels by oriented-box splits (Vanegas et al. 2012) | Lots are 1.3.5's frontage along each block's streets, plus corners: one mechanism, already exact and tested |
| CS0: a Coruscant-like district of 8–10 decks | One deck, the ground: decks are slice 3 (Q8) |
| `B(r)` per region | `bounds(κ)` per column, as 1.3.5's, from `Δ` alone |

## 14. Open questions

1. **Q1, where districts come from.** *Recommended:* the lattice's Voronoi cells, generated, with the game's authored
   districts taking priority where given. **Against:** authored polygons only (simplest, but a site cannot fly over an
   endless city); or a sector level above districts (the study's level 1), which waits for a city larger than a few
   districts. **Blocks:** G1.
   **Decided 2026-12-06: as recommended.** The user: "ok go with recommendations for q1-q4 and start CS0".
2. **Q2, the arterials.** *Recommended:* straight streets along the districts' borders, plus any roads the game gives.
   **Against:** least-cost paths over the ground (the study's §4), better on hills but a search per edge in a box both
   ends agree on: M of its own. **Blocks:** G1.
   **Decided 2026-12-06: as recommended.** The user: "ok go with recommendations for q1-q4 and start CS0".
3. **Q3, the draw path.** *Recommended:* decide after CS3, expecting `null-graph/city/draw` of its own (cell-relative
   records, uniforms on a rebase), with Hi-Z through the visibility system if CS3 shows it pays. **Against:** the
   visibility system alone (96 B rows rewritten on a rebase), or no draw entry (records only, as 1.3.5). **Blocks:**
   CS3's shape, G3.
   **Decided 2026-12-06: as recommended.** The user: "ok go with recommendations for q1-q4 and start CS0".
4. **Q4, terraces in the ground.** *Recommended:* `rect` flattens per block now; a grid-of-terraces stamp kind only if
   CS4 shows thousands of stamps a column cost too much in `makeTile`. **Against:** the grid kind now. **Blocks:** CS4,
   G2.
   **Decided 2026-12-06: as recommended.** The user: "ok go with recommendations for q1-q4 and start CS0".
5. **Q5, the query.** *Recommended:* colliders from the records now (A, §7); the city's own query with decks.
   **Against:** B now, for roofs in CS0.
   **Decided 2026-12-16: as recommended.** The user: "ok yes so v1.3.7 is released u can proceed for city requests with
   recommendations". So G4 is not built in this slice.
6. **Q6, corners.** *Recommended:* `one`: a corner lot facing the higher-ranked street. **Against:** `skip`; or lots
   that wrap a corner (L-shaped), deferred.
   **Decided 2026-12-16: as recommended** (Q5's words); `skip` stays a recipe's choice.
7. **Q7, streets' ids.** **Decided 2026-12-06 as recommended:** "yes u can proceed with with recommendations". Streets made by the layout need road ids that cannot meet the game's u32 ids.
   *Recommended:* a `RoadKey` variant for generated streets, `{ district, axis, line, segment }`, as lanes have their own
   key in 1.3.5. **Against:** a reserved id range.
8. **Q8, CS0's look.** *Recommended:* one deck on the ground, towers and avenues at dusk, lit windows, fog: what this
   slice builds. **Against:** the study's Coruscant-like stack of decks, which needs slice 3 first.
   **Decided 2026-12-16: as recommended.** The user, after 1.3.8 reached npm: "ok 1.3.8 is published u can proceed with
   grid districts work etc", answering "take Q8 as recommended and let me start G3". The page's place (this
   repository's harness, as CS0's, or a site) is asked when it is built, after G3.
   **The place, decided 2026-12-16:** the user chose "This repo's harness (Recommended)" when asked: a page under
   `test/spikes/city`, as CS0's, drawn with `null-graph/city/draw` and the guide's dusk facade; the demo site can take
   it later.
9. **Q9, the version.** As 1.3.5: one release after G5, the number the user's. Not blocking.
   **Decided 2026-12-14 by the user:** G1 ships in 1.3.6, ahead of G2–G5, with every other item built: "prepare for
   v1.3.6 release so tessel and others could consume".
   **Decided 2026-12-16 for G3 and G5:** the user chose "Release as 1.3.9 (Recommended)" when asked, whose terms were:
   only if the full matrix passes; G3 and G5 committed each alone, checked in a worktree; then a release commit
   (version, agent kit, README, `docs/release-1.3.9.md`), tagged `v1.3.9` and pushed; npm's publish the user's.

3a. **Q3 after CS3:** **Decided 2026-12-06 as recommended:** "yes proceed with recommendations". *Recommended:* `null-graph/city/draw` of its own.
   - **Rows:** about 32 bytes, relative to their own column, with the camera's offset in a uniform, so a rebase
     rewrites nothing.
   - **Culling:** a frustum cull on the GPU, as the visibility system's instance tier does.
   - **No Hi-Z.**
   **Against:**
   - the visibility system's instance tier as it is: it works and culls, but has 96-byte rows rewritten on a rebase
     (2–4 ms at 172,515), and no facade in box space;
   - no draw entry (records only).
4a. **Q4 after CS4:** **Decided 2026-12-06 as recommended:** "yes proceed with recommendations". *Recommended:* in this order.
   1. Take paint out of stamps: decide the street's material in the terrain shader from the street's records. That
      halves the cost, and the paint was blocky anyway.
   2. Bin stamps by sample inside `makeTile`: no format change and no bit change. It is the terrain's code: a design
      note of its own, measured against the estimate.
   3. Only if that misses its estimate: a grid-of-terraces stamp kind, a format change.
   **Against:** the grid kind now; or the `image` stand-in, which costs 0.6–0.8 s a column to make, holds a column's
   whole ground, and is not exact at the terraces' edges.
10. **Q10, the two visibility bugs** **Decided 2026-12-06 as recommended:** "yes proceed with recommendations". (CS3, finding 4): `hiZMipCount` at 1080p, and Hi-Z over-culling.
    *Recommended:* fix the first in the next patch release, a one-line change with a test at 1920 × 1080. Investigate
    the second there, with a GPU test that compares a Hi-Z picture with a frustum one, as CS3's check did. The city's
    draw does not wait on either. **Against:** leave both until a consumer turns Hi-Z on at 1080p.
11. **Q11, where cut blocks go** **Decided 2026-12-06 as recommended:** "yes proceed with recommendations". (CS0, finding 3). *Recommended:* keep a block the border cuts, lot by lot, each lot
    on its own terrace, as CS0 does. **Against:** drop cut blocks, which leaves open bands along every arterial.

12. **Q12, the district lattice in whole columns.** **Decided 2026-12-06 as recommended:** "yes u can proceed with with recommendations". *Recommended:* `Q` columns a square, an integer 1–4
    (1,024–4,096 m), with each site anchored at its square's corner column (§6.9).
    - **For:** every site, vertex and street stays a small offset from a column, exact at the ends of i64, as slice 1's
      records are.
    - **Against:** any spacing in metres (CS0's 1,400 m), which needs a site's metres from the origin and so loses
      exactness far out. **Blocks:** G1.
13. **Q13, authored districts in G1.** **Decided 2026-12-06 as recommended:** "yes u can proceed with with recommendations". *Recommended:* in G1, the game may choose, per lattice site, built or open, its
    direction and its grid. Authored polygons that override the lattice wait for a consumer.
    - **For:** this keeps K14's exact neighbours.
    - **Against:** polygons now, which cut generated cells and need polygon clipping with its own exactness rows.
    **Blocks:** G1.
14. **Q14, direction and grid by fields.** **Decided 2026-12-06 as recommended:** "yes u can proceed with with recommendations". *Recommended:* the `direction` and `character` fields, read at the site,
    choose them, as slice 1's bands read fields. A field that varies smoothly then gives neighbouring districts similar
    grids. **Against:** a hash per district (CS0's), which is simpler but has no structure. **Blocks:** G1.

Q7 (streets' ids) now blocks G1 too. Its recommendation is in §6.9's rows:
- **The key:** a street key `{ district (i, j), axis, line n, segment l }`, and an arterial key, the pair of districts.
- **The order:** both sort after every game road and its lanes in 1.3.5's road-key order.
- **The hash words:** G2's frontage along a street hashes `[street-hash of (i, j) under DSTR, axis, n, l, 0xfffffffe]`
  into 1.3.5's five road words.

15. **Q15, how lots are laid.** *Recommended:* divide each block directly, as CS0 did. Corners first, then even runs
    along each side, keyed by the block (§6.10). Exact, and cut blocks are one test a lot. **Against:** 1.3.5's
    frontage walk along each street as a road (§6.4's first plan). That reuses F2's code, but a block's lots would then
    come from four roads' lattices that never meet at its corners, and a superblock's dropped street would need a road
    that isn't there.
    **Decided 2026-12-16: as recommended** (Q5's words).
16. **Q16, where massing is chosen.** *Recommended:* each grid names its massing rules by weight. A district's
    character then picks its street grid and its buildings together, a field away from both. **Against:** one list
    for the whole recipe, by density alone.
    **Decided 2026-12-16: as recommended** (Q5's words).
17. **Q17, terraces' place.** *Recommended:* terraces above the beds (`p + 1`), their falloff no wider than the
    narrowest street's half-width, so blocks meet streets as a kerb. **Against:** terraces below the beds: streets
    cut into the blocks' falloff, and a steep block shows a slope at its edge.
    **Decided 2026-12-16: as recommended** (Q5's words).

18. **Q18, what the default facade draws** (§6.11). *Recommended:* walls, windows in bays and floors as dark glass,
    roofs, lit by a fixed sun and `cityShadow`. A game's facade gets what it needs to do more: the box-local metres, the
    face, the style, part and seed, `storey`, and `cityHash`. Lit windows at dusk are then the game's facade, and the
    guide's example and the showcase page show them (CS0's look, Q8). Interior mapping waits until a page or a game
    asks for it.
    - **Against:** lit windows by the clock in the default, which would have to guess the time of day (the
      environment system's); or interior mapping in G3, a few dozen lines of WGSL whose look needs tuning, with nothing
      pulling it.
    - **Blocks:** G3.
    - **Decided 2026-12-16: as recommended.** The user chose "Daylight default (Recommended)" when asked.
19. **Q19, size bands** (§8 says "frustum and size bands always"). *Recommended:* the frustum alone in G3, as Q3a
    says. A band of on-screen size comes later, if a city's far boxes cost: slice 5's skyline takes over at distance.
    - **Against:** a `minPixels` band now. It needs each view's height in pixels, and it drops boxes that still cover
      pixels, so the culls would change pixels.
    - **Blocks:** G3.
    - **Decided 2026-12-16: as recommended.** The user chose "Frustum only now (Recommended)" when asked.

**G3's gate closed** 2026-12-16 with Q18 and Q19.

**Found at G3's build:**

20. **Q20, the scatter at many pages** (G3's Results). Each page's offset in a view's list sums the counts of the
    pages before it (§6.11, as the visibility system's scatter), so the scatter's work grows with the pages squared and
    the views. Measured with four cascades cast: 0.33 ms at the default 262,144 boxes and 1.8 ms at 1,048,576 on the
    AMD iGPU, but 15.7 ms at the cap, 4,194,304 boxes (the GTX 1650: 0.20, 0.85 and 6.9 ms). *Recommended:* a scan
    stage between the cull and the scatter: one workgroup a view turns its pages' counts into offsets, in work that
    grows with the pages alone, and the scatter reads its offset. The lists, their order and the counts are unchanged;
    `stages` holds three; the cap stays.
    - **Against:** lowering the cap to 1,048,576 boxes (4,096 pages), with no stage added; or keeping both, the cost
      written in the guide.
    - **Blocks:** G5 (the guide names the cap and its cost).
    - **Decided 2026-12-16: as recommended.** The user chose "Add a scan stage (Recommended)" when asked. Built the
      same day (§6.11's as-built rows; at the cap with four cascades, the scan and the scatter take 1.1 ms on either GPU).

**Blocking the spikes:** Q1–Q4. Q5–Q8 block G2 and later. After the spikes, Q3a and Q4a block G1's shape and G3.

---

## Results

### CS0, a showcase district (2026-12-06)

`test/spikes/city/cs0/` (its README in `test/spikes/city/README.md`). Built in this repository, not the demo site: the
site's checkout holds 236 uncommitted changes of its own, so the spike leaves it alone, as EG5 did. `run.mjs shots`
takes 1920 × 1080 pictures through `drive-page`, and `run.mjs measure` times a 42 s flight. The flight goes down a
street at 25–35 m, up over the towers, and out to 700 m over the city.

**What was built (spike grade, plain f64, one world frame):**
- **Districts:** 12 Voronoi districts of a jittered lattice at 1,400 m (Q1). Frames come from a table of seven
  rational unit vectors, and grids from three characters: Manhattan 250 × 80 m, square 130 m, long 200 × 110 m.
- **Streets:** arterials along the 49 borders between built districts (Q2); 2,685 street segments, clipped at the
  borders.
- **Blocks and lots:** 1,465 blocks (56 open), 15,312 lots, 4,304 of them corner lots (Q6's `one`).
- **Buildings:** 22,146 boxes in 2,783 towers and their podiums; setbacks every 12–21 storeys, then a crown.
- **The ground:** 12,844 stamps: a `rect` terrace for each whole block, one for each lot of a block the border cuts
  (Q4), a `corridor` bed for each segment and arterial, and `paint` for asphalt and pavement.
- **Making it:** 412 ms in V8 on one thread, about 34 ms a district.

**Drawn:**
- `TerrainDraw` with a dusk material. One batch of instanced boxes: 36 vertices from the vertex index and a 48-byte row
  a box, rewritten on a rebase. The facade comes from the fragment shader: bays, floors, lit windows by hash, and a
  glass style.
- No culling but the GPU's, and no shadows.
- Cover: radius 4 columns, finest range 48 m. At 64 m the cover wanted more than the atlas's 256 tiles from altitude
  (the first run failed there).

**Frame times at 1920 × 1080, Chrome, 2,520 frames after 120 of warm-up:**

| GPU | Run | GPU passes ms p50 / p99 / max | Main thread ms p50 / p99 / max | p99 share of D17 |
|---|---|---|---|---|
| AMD iGPU (gcn-5) | city: 22,146 boxes and the ground | 2.66 / 3.68 / 4.24 | 0.23 / 0.77 / 6.90 | 11 % of 33 ms |
| AMD iGPU | the ground alone | 1.29 / 1.95 / 2.19 | 0.21 / 0.69 / 5.92 | 6 % |
| GTX 1650 (turing) | city | 0.56 / 0.86 / 0.88 | 0.19 / 0.74 / 7.62 | 5 % of 16.7 ms |
| GTX 1650 | the ground alone | 0.21 / 0.25 / 0.26 | 0.22 / 0.73 / 5.81 | 1.5 % |

The worst GPU frames are at the flight's highest point, 26–28 s, with every district in view. The main thread's maxima,
6–8 ms, are frames that upload tiles or rewrite the 22,146 rows on a rebase. No WebGPU error on either GPU.

**Findings:**
1. **Drawing is cheap at this size.** 22,146 boxes with no culling cost 1.4 ms of the AMD iGPU's frame and 0.35 ms of
   the GTX 1650's. CS3 still has to measure 100,000–300,000 boxes (Q3); nothing here argues for Hi-Z yet.
2. **The ground's tiles cost the most** (the open question for CS4).
   - **Measured:** a city column's root tile with 306 stamps took 211 ms in Node, against 15 ms for slice 1's
     columns. The flight's 390 tiles took 8.6–9.6 s to make in the page, about 25 ms each.
   - **Not yet split:** how much of this is the stamps' count and how much the paint. CS4 measures it.
3. **Clipping at the borders matters to the look.** The first version kept a block only when all its corners lay
   inside, which left a band of open ground a block deep on both sides of every arterial. Lots are now kept one by one,
   on terraces of their own: a design point for §6.3.
4. **Paint is coarse:** the asphalt's edge is stair-stepped at street level, at the tile's material spacing. Streets
   want a finer paint, the street drawn as geometry, or the material decided in the shader from the street's records.
   Not a blocker for G1.
5. **The rebase rewrite works but costs** a few milliseconds a crossing at 22,146 rows: it argues for G3's own draw,
   with cell-relative rows and uniforms (Q3's recommendation).

**Pictures:** `test/spikes/city/cs0/out/shots4/` (git-ignored): `avenue`, `street`, `towers`, `above`, `city`, `border`.

### CS1, borders and locality (2026-12-06)

`node test/spikes/city/cs1/run.mjs` (`test/spikes/city/cs1/`). The field is 9 × 9 districts at q₂ = 1,400 m. The
script uses the terrain's §6.1 operations only (`sqrt`, never `hypot`), and exits 1 on a failed check. It passes.

| Part | Question | Result |
|---|---|---|
| A | Is a district's cell, read from the sites within r squares, the true cell (read from within 4)? 20 seeds a row, 1,620 cells | Ring 2: all true at jitters 0.3, 0.6, 0.8 and 1.0. Ring 1: all true up to 0.6; 87 wrong at 0.8; 484 wrong at 1.0 |
| B | Do two districts give their shared edge the same bits? 4,160 shared edges, 20 seeds | Clipped from each side (CS0's way): **3,810 differ**, by at most 3.6 × 10⁻¹² m. Each vertex as the circumcentre of its three sites in key order: **none differ** |
| C | Do columns made from scratch, in order in one worker and shuffled with a warm cache in another, give equal bytes? Is every block owned once? 256 columns, 3 seeds, about 9,500 blocks each | Equal bytes in every column; every block owned once. Cold, a column costs about 11 ms, nearly all of it remaking its 25 districts; with districts cached, about 1 ms |

**Findings for G1:**
1. **K14 needs canonical vertices.**
   - **The problem:** a cell clipped from its own side differs in the last bits from its neighbour's, on 92 % of
     edges. Blocks, lots and arterials would then disagree across a border.
   - **The fix:** make each vertex once, from its three sites taken in key order (one formula, so the same bits in
     every column), and use the clipping only to find which sites border which.
   - **Into the design:** §6.2 and K14 say so. G1 also needs a tie rule for four sites on one circle, the case where
     the neighbours are found by a tolerance; the spike's 1.2 × 10⁴ cells met none.
2. **Two rings are enough** at any jitter up to 1. This confirms §6.2's 25 sites and keeps the reach's district term
   at two squares.
3. **Ownership by a block's middle needs the district grown by a block.** A column must read every district whose
   cell, grown by a block's half-diagonal, meets the column. A block kept for one corner can have its middle outside
   its cell; with no growth, 5–22 blocks a seed had no owner. This adds a term to §6.8's reach.
4. **Cache districts per worker.** A column's own work is about 1 ms; remaking its districts is ten times that.

### CS4, stamps (2026-12-06)

`node test/spikes/city/cs4/run.mjs` (`test/spikes/city/cs4/`). It uses CS0's city, three columns: (0, 0) downtown,
(1, 0), and (−1, −1). The heaviest has 803 stamps, of which 403 change heights. Times are milliseconds a tile, in Node,
averaged over all tiles at levels 0–2 and 12 spread tiles at levels 3–5.

| Level | none | all (CS0's) | heights (no paint) | terraces only | beds only | one `image` a column | Stamps reaching a tile, most (heights) |
|---|---|---|---|---|---|---|---|
| 0 (the root) | 0.8–1.3 | **215–387** | 116–188 | 53–96 | 68–101 | **1.7–3.6** | 565–795 (287–403) |
| 1 | 1.0–1.4 | 88–117 | 43–57 | 18–29 | 29–32 | 1.4–2.3 | 210–296 |
| 2 | 1.1–1.4 | 33–40 | 16–22 | 7–11 | 11–13 | 1.8–2.3 | 98–117 |
| 3 | 1.1–1.5 | 14–18 | 9–10 | 3–5 | 6 | 1.6–1.7 | 38–46 |
| 4 | 1.2–1.5 | 10 | 6–7 | 3 | 4–5 | 1.7–2.5 | 24–25 |
| 5 (finest) | 1.0–1.9 | 7–16 | 4–5 | 2–3 | 3 | 1.3–2.7 | 14–19 |

A column's whole quadtree (1,365 tiles) took 12–21 s with every stamp, 7.3–7.8 s with the height stamps only, and
2.0–3.5 s with one image. Making the image itself took 0.6–0.8 s.

**Findings for Q4:**
1. **The cost follows the stamps that reach a tile, and coarse tiles are reached by all of them.**
   - **Where:** at the finest level a tile is reached by about 15 stamps and costs 2–8 times the bare ground. A root
     tile is reached by every stamp of its column and costs 100–300 times.
   - **Why it matters:** the coarse tiles are the ones the view needs first and most widely. Q4's condition, that
     "thousands of stamps a column cost too much in `makeTile`", is met at 600–800.
2. **A batched representation removes it.** One `image` stamp a column costs the bare ground's time at every level, about
   100 times less at the root. The image stood in for a grid-of-terraces kind, whose cost per sample would likewise
   not grow with the blocks' count.
3. **Half the cost is paint.** Asphalt and pavement as `paint` stamps cost as much as every height stamp together. The
   street's material decided in the shader from the street's records (CS0's finding 4) would remove them, and the
   blocky paint with them.
4. **A third way, inside the terrain:**
   - **What:** bin a tile's stamps by sample rows, so each sample runs only the few stamps that reach it. `makeTile`
     already does this per tile box, as `stampsForBox`.
   - **Effect:** it would change no format and no bits, since a stamp that does not reach a sample weighs 0 there.
     From the finest level's cost, about 0.07 µs a stamp-sample, it should bring the root near the finest level's
     few milliseconds.
   - **Not built.** It is the terrain's code: a design note of its own, and Axion's to know of.

### CS3, drawing (2026-12-06)

`node test/spikes/city/cs3/run.mjs` (`test/spikes/city/cs3/`). It uses CS0's generator, its ground and its 42 s
flight, with two cities: radius 6,500 m with 98,454 boxes, and 9,000 m with 172,515 (the study's 300,000 was not
reached).
- **The paths:** three, each drawn over the same ground into one offscreen colour and samplable depth:
  - **plain:** CS0's batch with 48-byte rows, no culling but the GPU's;
  - **frustum:** the visibility system's instance tier, with 96-byte rows and a unit box mesh;
  - **hiz:** the same, with its Hi-Z.
- **The size:** 2048 × 1152, the same aspect as 1080p with 14 % more pixels (see finding 4).
- **Rounds:** each path runs twice in turn, and the second round is kept. Every tile of the flight is made before
  timing: making them during the first run idled the GPU, and its clocks fell.

| GPU | Boxes | Path | GPU ms p50 / p99 | Boxes' pass p50 / p99 | Culls p50 / p99 | Rebase ms p50 / max |
|---|---|---|---|---|---|---|
| AMD iGPU | 98,454 | plain | 3.95 / 4.87 | 2.93 / 3.78 | — | 7.7 / 8.6 |
| | | frustum | 2.59 / 3.77 | 1.28 / 2.50 | 0.46 / 0.74 | 2.1 / 7.7 |
| | | hiz | 2.98 / 4.13 | 0.88 / 1.72 | 1.48 / 2.05 | 2.1 / 2.4 |
| AMD iGPU | 172,515 | plain | 5.47 / **6.50** | 4.56 / 5.41 | — | 14.9 / 15.6 |
| | | frustum | 3.01 / **4.20** | 1.52 / 2.74 | 0.70 / 1.09 | 3.9 / 13.1 |
| | | hiz | 3.14 / 4.37 | 0.92 / 1.87 | 1.59 / 2.17 | 3.5 / 3.9 |
| GTX 1650 | 98,454 | plain | 1.40 / 1.68 | 1.18 / 1.43 | — | 7.9 / 8.3 |
| | | frustum | 1.26 / 2.11 | 0.78 / 1.53 | 0.15 / 0.18 | 2.2 / 7.4 |
| | | hiz | 1.41 / 1.94 | 0.55 / 0.97 | 0.58 / 0.71 | 2.2 / 3.4 |
| GTX 1650 | 172,515 | plain | 1.91 / 2.27 | 1.69 / 2.03 | — | 14.6 / 16.4 |
| | | frustum | 1.30 / 2.35 | 0.80 / 1.73 | 0.20 / 0.26 | 3.6 / 13.5 |
| | | hiz | 1.29 / 2.13 | 0.48 / 1.16 | 0.54 / 0.68 | 3.5 / 3.9 |

The main thread stayed under 1 ms at p99 on every path; its maxima are the rebases. No WebGPU error.

**The picture check:** one view over the towers, settled for three frames and read back.
- **The means agree:** 73.9–74.4 of 255 on every path.
- **Frustum** differs from plain on 21 % of pixels. That is expected: its facade lays windows out in the world rather
  than in each box.
- **Hi-Z** differs on 38 %. Its picture is missing whole low blocks in open view, so Hi-Z over-culls here.
  - **Ruled out:** settling (10 frames: still 25 %), and odd mip sizes (2048 × 1024: still 28 %).
  - **Not found:** the cause.

**Findings for Q3:**
1. **Every path fits D17 with room.** The worst p99 is 6.5 ms on the AMD iGPU (20 % of 33 ms) and 2.35 ms on the
   GTX 1650 (14 % of 16.7 ms), at 172,515 boxes and no culling.
2. **Frustum culling pays on the AMD iGPU and is even on the GTX 1650.**
   - **AMD iGPU:** p99 6.50 → 4.20 ms at 172,515 boxes.
   - **GTX 1650:** within noise.
   - **Cost:** the cull itself, 0.2–1.1 ms.
3. **Hi-Z does not pay here, and is wrong.** Its cull costs 1.5–2.2 ms on the AMD iGPU, about what it saves in the
   draw, and its picture drops visible buildings. It stays out of the city's draw until the visibility system's Hi-Z
   is fixed and shown to pay.
4. **Two bugs in `null-graph/visibility`, found here, outside this slice:**
   - **`hiZMipCount`:** it returns `ceil(log2(max(w, h))) + 1`, 12 mips at 1920 × 1080, where WebGPU allows 11
     (`floor + 1`). So Hi-Z fails at 1080p, and at any width short of a power of two.
   - **Over-culling:** as above.
5. **The rebase is the main thread's real cost.** Rewriting cell-relative rows on crossing a cell takes 8–16 ms for the
   48-byte rows (packed in JS, uploaded through `updateBatchData`), and 2–4 ms for the 96-byte rows (one
   `writeBuffer`). Both are frame hitches at this size. A draw that keeps rows relative to their own column and puts
   the camera's offset in a uniform rewrites nothing: §8's design, and `TerrainDraw`'s.

### G1, districts and grids (2026-12-06)

`src/extras/city/district/`: `DistrictLayout` with `district`, `cell`, `roads`, `stamps`, `covers` and `bounds`, plus
`checkDistrictRecipe`, exported from `null-graph/city`. Tests are in `test/city-district.test.mjs`, in
`npm run test:city`.

| Test | Result |
|---|---|
| DH1 | 24 columns, near 0 to the ends of i64, equal to `test/fixtures/district-goldens.json`; at the end of i64 every bed's points are finite |
| DH2 | `node test/terrain-engines.mjs --suite district`: equal in V8 (Node, Chrome, Edge, with and without the JIT), SpiderMonkey (with and without), JavaScriptCore (Bun, with and without); Firefox not installed |
| DH3 | Forward, reversed and split over two workers: the same bytes |
| DH4 | 7 × 7 columns: one owner a record, every middle in its owner, a column alone equal to it in a sweep; roads pass `checkRoad` |
| DH5 | 1,074 districts at jitter 0.9: whole blocks clear of each other and of every bed (arterials with their gap) |
| DH9 | FH9, now over every folder of `src/extras/city` (it had read the top folder only) |
| DH10 | FH10: the entry still bundles alone, with no GPU code; 33,893 B min+gzip. The line raised from 1.3.5's 27,500 B to **35,000 B**, approved by the user 2026-12-06 ("yes u can continue with recommendation"). An app importing `Layout` alone still carries 25,900 B; the district code alone, with the terrain generation it shares, is 14,856 B |
| DH11 | 18 recipe refusals by name; the three caps, before any height |
| DH12 | A game's choice for one district changes its columns and none past the reach |
| DH14 | Borders: neighbours against an independent Delaunay at jitter 0.8 and 1; each border's ends the same triangles from both sides; vertices bit for bit by the gate's row. A regular lattice: six neighbours each, one diagonal a square |

Each test was seen failing: `node test/city-district-mutants.mjs` (also in `npm run test:city:mutants`) runs 16
mutants, and each fails its test. The first run showed five survivors:
- **Weak tests:** DH4 keyed arterials as given, not by their pair; DH1 missed streets owned past its 24 columns.
- **Equivalent mutants:** on a square lattice, the least and greatest keys share a diagonal; a 3 × 3 window held at
  jitter 0.8.

The tests and the mutants were changed until each fails. Building G1 also found and fixed three bugs:
- streets sampling heights beyond i64;
- caps checked after heights;
- FH9 not reading subfolders.

Cost: 16 columns of the hill fixture take about 1 s cold, most of it `h₀` at street ends.


### G2, lots and massing (2026-12-16)

`DistrictLayout` now lays lots, buildings and terraces where a grid has `lots` (format 2; §6.10 and its as-built rows).
`cell` gives `lots` and `boxes` beside G1's records; `stamps` adds the terraces; `covers` and `bounds` grow as the rows
say. The new types (`DistrictLot`, `Box` and their keys, `LotRule`, `MassingRule`) are exported from `null-graph/city`.
G2's tests are in `test/city-district-lots.test.mjs` (DH6–DH8, DH13, DH15) and in G1's file (DH1, DH3–DH5, DH11, DH12
grown), both in `npm run test:city`. Three fixtures: the hills' lots (G1's recipe with lots in both grids, density from
the layout's noise); a flat grid of towers; a hill town of small blocks on slopes.

| Test | Result |
|---|---|
| DH1 | G1's 24 columns byte for byte as 1.3.6's goldens, and G2's lots at 12 of them, near 0 to the ends of i64; a format 2 recipe with no lots gives format 1's bytes at 8 columns; at the end of i64 every lot and box is finite and every stamp checks |
| DH2 | `node test/terrain-engines.mjs --suite district`: G2's 12 columns beside G1's 24, equal to the goldens in V8 (Node, Chrome, Edge; Node and Chrome also without the JIT). SpiderMonkey and Bun are the user's runs, pending |
| DH3 | G2's 6 columns forward, reversed and split over two workers: the same bytes |
| DH4 | Over 7 × 7 columns, 36,259 lots (3,417 cut), 235 open blocks and 73,418 boxes, each owned once, every box at its lot's middle, parts counting up; a column alone equal to it in a sweep; each owner's stamps numbered from its block's start, its beds then its terraces at `p + 1` (1,003 terraces in the inner 3 × 3); `covers` equal to its rule over every record at 5,400 points, every answer met (0: 155, 2: 648, 5: 1,091, 6: 3,428, 7: 78) |
| DH5 | 1,074 districts at jitter 0.9 (1,004 with lots): G1's blocks as before; 1,709,145 lot pairs apart; 1,476,763 lot–bed pairs clear, an arterial's gap included; 364,323 lots inside their blocks; 759,588 boxes inside their lots, half the gap in |
| DH6 | Every f32 sample at the corners of every finest quad touching a footprint is its terrace's `y` bit for bit, and so is the support query there and at 20 points in each footprint: the hills (130 footprints, 67 of them on cut lots' own terraces; 1,074,952 samples from 189 finest tiles), the hill town (855, 183; 1,385,280 from 303), the hills at the end of i64 (46, 19; 305,540 from 56) |
| DH7 | Every gate on its street's edge, inside the street's kept stretch, the lot's front facing it: 1,925 (hills), 3,899 (towers), 32,617 (hill town). Every street of the districts wholly inside each sweep is joined to the arterials through its crossings: 1,481, 945 and 8,509 streets in 2, 2 and 13 districts |
| DH8 | `bounds` with no district made and no height read; within the bounds of every column it reaches: every box (9,647 and 30,840 in the two fixtures, the tallest to 113.75 m and 217.75 m), every terrace (1,333 and 2,226), every bed point (3,370 and 2,987) and 360 points of the joined ground |
| DH11 | 36 more recipe refusals by name: format 3; G2's fields in format 1; ranges of the lots, the massing rules, `storey`, `terrace`, `priority` and `density`; K3; K18's multiples and gap; the kerb. The game's stamps at or above the layout's priority, or in its ids, refused (format 1 reads them as 1.3.6 did); a terrace beyond 2^17 m refused; `caps.lots` before any lot is massed (`stats.lots` still 0), `caps.boxes` |
| DH12 | A density edit in one column changes its boxes alone (its lots, beds, terraces and bounds unchanged), its 3 × 3 only in `covers`, no column beyond; a game's choice changes no column past the reach |
| DH13 | Through one adapter: the towers, 231 blocks (10 open), 3,899 lots (687 corners, 601 cut), 12,719 boxes of 2 styles, up to part 5, at most 217.5 m above a terrace, the 763 terraces at one height (flat ground); the hill town, 1,394 blocks, 14,569 lots (4,856 corners, 1,247 cut), 17,294 boxes of 3 styles, at most 12 m tall, its 2,363 terraces at 173 heights. No declaration, the district folder's included, names a game |
| DH15 | A slow reference from the rows, with its own MurmurHash3 (bytes, BigInt products): for every whole block its lots (1,702 hills, 3,301 towers: keys, places, faces, streets), and for every lot its rule, style, seed and boxes (1,925 and 3,899 lots; 26 and 3,517 with towers, 989 and 590 crowned), by a density field and at ρ = 1 |
| DH10 | FH10: the entry bundles alone, no GPU code; 42,192 B min+gzip (1.3.6: 36,678 B; the district layout grew by 9 kB min). The line raised from 38,000 B to **44,000 B**, set by the user 2026-12-16 ("yes"). An app importing `Layout` alone carries 27,821 B (27,897 B at 1.3.6: the district's tags are now pure calls), `DistrictLayout` alone 22,936 B |

Each test was seen failing: `node test/city-district-mutants.mjs` (in `npm run test:city:mutants`) runs 37 mutants,
G1's 16 and G2's 21, and on the first run each failed its test. Two were also read by their message: the gate's filter
removed fails DH7 with a gate beyond its street's kept stretch; a terrace 2 m wider fails DH6 with a sample off its
terrace. Five first versions of tests were wrong, not the code, and were fixed before that run:
- DH11 refused `format: 2`, now valid (it refuses 3);
- DH6's column at the end of i64 held no lot;
- DH13 expected a part 6, but the towers' sections fall under `least` (8 m) first: the highest part is 5;
- DH15's count of towers is now per fixture;
- DH4's "no terrace before a bed" read a neighbour's partial list; it now reads each owner's own stamps.

Building G2 also found two faults, both fixed:
- **FH9** (`test/city.test.mjs`, outside the district files and their mutants) refused `**` in the K18 check; it is
  now `1 << K`, the same value for the terrain's `finestLevel` of 0 to 8.
- **The district's tags** were carried by an app importing `Layout` alone, since G1: a module-level object of calls.
  They are now pure calls.

Cost, cold, one thread: 9 columns of the hills' lots take 1.5 s (G1's recipe 0.6 s); 9 of the hill town, with 32,617
lots, 2.8 s. DH6 makes 548 finest tiles over the joined stamps, with its layouts and queries, in 12.8 s.

### G3, the draw (2026-12-16)

`null-graph/city/draw` draws `Box` records (§6.11 and its as-built rows, Q20's scan stage among them):
`src/extras/city/draw/` (`pack.ts`, `shaders.ts`, `draw.ts`, `index.ts`), an entry of its own in `build.js` and
`package.json`. Its headless tests are in
`test/city-draw.test.mjs` (in `npm run test:city`). Its device half is `test/city-gpu/run.js`, the suite `city` in
`npm run test:gpu` and `npm run test:gpu:browser`. Committed for 1.3.9 (`a2b4733`).

| Test | Result |
|---|---|
| DH9 | The draw's files import no district layout and no terrain generation: their values come from themselves, the shadows' WGSL chunks and the camera's. FH9 skips `draw/` |
| DH10 | `null-graph/city/draw` alone: 31,371 B min, **11,165 B min+gzip** (11,030 B before the scan stage), with no layout and no terrain generation; `packBoxes` alone 2,078 B, with no GPU code; an app importing `NullGraph` or `DistrictLayout` alone carries none of the draw. The line **12,000 B**, set by the user 2026-12-16 ("12,000 B (Recommended)", when asked) |
| PK1 | Each row byte for byte against one written from §6.11's words; each page's box the least f32 box holding its rows' boxes widened by δ; the same bytes packed in a worker |
| PK2 | Each refusal names the box by its key: §6.11's and the as-built rows'; a `cellSize` refused by name |
| DH17a–g | On a mock device: the pipelines compiled once (four at `create`, the caster once however many `casters` calls overlap); the groups, the indirect arguments, the cube and the three stages' dispatches, in order; each column's rows at its pages, the lowest free first, through sets, replaces, empties and removes, rows from a worker, a rebase writing the uniform alone; every refusal before anything is compiled, allocated or written; `destroy` freeing the draw's own buffers and no other, also during the casters' compile; the facade's bindings; each shader parsing, its structs where `packBoxes` and the draw write them |
| CG1 | `debug: 'position'`, 7 views of the towers and of the hills' lots, near column 0 and at columns 2^40 and −2^62: every covered pixel (682,106) on its row's box, within 1 mm of a face's plane (worst 0.808 mm on the GTX 1650, 0.449 mm on the AMD iGPU) and inside the face within 1 mm (0.267 mm) |
| CG2 | 8 poses over 27,829 boxes, two cascades cast and received: each frame with the culls equal byte for byte to the frame with `cull: false`; with `cull: false`, all 27,829 counted in colour and in each cascade (the scan's totals). The culls drew 12,309 boxes a frame in colour, and cast 564 and 12,541 (cascades 0 and 1) |
| CG3 | One pose on each border (x, z, a corner, y), drawn from the cells either side: 880,232 points on their rows' boxes (worst 0.482 mm); 121 pixels of 440,116 with another row and none covered from one side only, the raster's snapping. A pixel's point slid along a grazing face by up to 327 mm (recorded) |
| CG4 | A 60-frame flight over 5 × 5 columns: 19 arriving 0–10 frames late in random order, 9 replaced by the other layout's boxes, 15 removed. Each frame's coverage equals a draw holding the same columns set afresh, and all 6,058,600 covered pixels lie on a held box |
| CG5 | A facade writing what it is given: style, part and seed at all 339,959 pixels; face, normal and height in the box at all 338,257. Its own uniform rewritten between frames beside an unread binding and the receiver, at group 2 and at group 3, with no WebGPU error. Two draws in one pass in either order, `destroy` removing one |
| CG6 | A tower on a slab, with no receiver bias: 220,219 slab pixels, 2,497 of them in the shadow, all where a ray toward the sun says, beyond `pcfRadius + 1.5` of the cascade's texels of the shadow's edge (0.55–2.39 m). No acne: 217,722 lit slab pixels and the 777 on the tower's sunward faces bright. One caster batch a cascade, once however calls overlap, removed by `destroy` (also during the compile), and then no shadow; another system and the atlas refused by name |

The GPU suite passed its 15 checks, with no WebGPU error, on Dawn on both GPUs (D3D12) and in Chrome on the AMD iGPU,
before and after the scan stage (14 checks before it; the scan's totals added with it).

Each test was seen failing. `node test/city-draw-mutants.mjs` (in `npm run test:city:mutants`) runs 40 mutants of the
built draw, and each failed its test. `npm run test:city:gpu-mutants` (`test/city-gpu-mutants.mjs`, run with
`NG_DAWN_FLAGS=adapter=AMD`, then `NVIDIA`) runs 15 against CG1–CG6, each failing its checks on both GPUs, from a
green baseline: a vertex 2 mm off; a column's offset made from rounded Numbers; the rebase's y sign flipped; a row's
radius without its `hv` term; the culls keeping every box; every view culled by the main camera; the scan's offsets
inclusive; the scan's total from one lane's run; a page let go left live; the style read from the part; the face one
off; the facade's group bound empty; the casters without their bias; every cascade's casters drawn with cascade 0's
camera; `destroy` leaving the casters' batches.

**The checks' bounds, as measured:**
- **Snapping.** The raster snaps each vertex to 1/256 of a pixel, so near a face's edge a pixel's point may lie past the
  edge, carried onto the face by its foreshortening. The checks allow four such steps over |n · v|; no pixel needed any.
- **Slivers.** A face seen within 1° of edge-on is a sliver on screen, where the GPU's interpolation is ill-conditioned.
  When CG4's camera flew within centimetres of a wall's plane, the GTX 1650 put 8 of 6 million points up to 4.83 mm off
  it, the same in the draw made afresh (the AMD iGPU: 0.41 mm). Such pixels are counted (3,124 in CG4) and held to
  10 cm, which no wrong box meets.
- **Shadows.** CG6's margin follows the cascade the pixel's depth selects. Its taps reach `pcfRadius + ½` texels, the
  tower's silhouette is rasterized at texel centres, and half a texel is spare; all of it is stretched along the slab
  by 1/sin of the sun's elevation.

**Frame times at CS3's scale.** `node test/spikes/city/cs3/run.mjs --paths plain,frustum,city`, with a city path added
to CS3's page: CS3's two cities, its ground and flight, at 2048 × 1152 in Chrome, the second round kept. The city path
draws CS0's rows as `Box` records in their columns, with CS0's dusk facade written as a `cityFacade`. At 9,000 m its
281 columns are split by x between two draws in one pass, since a draw holds 256. Plain and frustum are from the first
run; the city's rows are from a second, with the scan stage (`--paths plain,city`; plain's within 0.15 ms of the first
at p50 and p99).

| GPU | Boxes | Path | GPU ms p50 / p99 | Boxes' pass p50 / p99 | Culls p50 / p99 | Rebase ms p50 / max |
|---|---|---|---|---|---|---|
| AMD iGPU | 98,454 | plain | 3.89 / 4.90 | 2.93 / 3.78 | — | 8.8 / 10.9 |
| | | frustum | 2.56 / 3.78 | 1.28 / 2.50 | 0.43 / 0.73 | 2.0 / 7.9 |
| | | **city** | **2.14 / 3.48** | 1.17 / 2.36 | 0.07 / 0.28 | 0.06 / 0.07 |
| AMD iGPU | 172,515 | plain | 5.44 / 6.55 | 4.56 / 5.42 | — | 14.9 / 16.8 |
| | | frustum | 3.02 / 4.24 | 1.52 / 2.73 | 0.72 / 1.09 | 5.8 / 11.2 |
| | | **city** | **2.58 / 3.91** | 1.53 / 2.75 | 0.11 / 0.46 | 0.09 / 0.11 |
| GTX 1650 | 98,454 | plain | 1.38 / 1.66 | 1.15 / 1.40 | — | 8.8 / 11.6 |
| | | frustum | 1.24 / 2.32 | 0.76 / 1.70 | 0.15 / 0.19 | 2.0 / 7.6 |
| | | **city** | **1.30 / 2.28** | 0.97 / 1.91 | 0.06 / 0.07 | 0.07 / 0.08 |
| GTX 1650 | 172,515 | plain | 1.90 / 2.27 | 1.69 / 2.02 | — | 16.7 / 18.3 |
| | | frustum | 1.32 / 1.98 | 0.83 / 1.44 | 0.20 / 0.23 | 5.7 / 16.3 |
| | | **city** | **1.37 / 2.40** | 1.00 / 2.00 | 0.09 / 0.11 | 0.09 / 0.11 |

- **The picture:** the city's differs from plain's on 0.01 % of pixels (frustum's on 21 %, its windows laid out in the
  world), and the means agree (73.95–73.99 of 255).
- **The culls** cost a fifth to a half of the visibility system's. A rebase writes one uniform: under 0.11 ms, against
  2–18 ms of rows rewritten. The main thread's worst frame is 1.3 ms. No WebGPU error.
- **The GTX 1650's boxes' pass** is about 0.2 ms behind the frustum path's. The city draws 36 vertices a box from
  `0…35`, where an indexed box shares each face's corners (24). D17 does not need the change; it can come later if a
  game does.
- **D17:** the city's worst p99 is 3.91 ms on the iGPU (12 % of 33 ms) and 2.40 ms on the GTX 1650 (14 % of 16.7 ms).

**The scatter at many pages (Q20).** A scratch timing on Dawn: 256 columns of full pages, the camera over the middle,
medians of 40 frames; 5 views are the main camera and four cascades cast.

| Pages (boxes) | Views | AMD iGPU cull / scatter ms | GTX 1650 cull / scatter ms |
|---|---|---|---|
| 1,024 (262,144, the default) | 1 | 0.13 / 0.07 | 0.07 / 0.07 |
| | 5 | 0.13 / 0.33 | 0.07 / 0.20 |
| 4,096 (1,048,576) | 1 | 0.46 / 0.39 | 0.20 / 0.20 |
| | 5 | 0.59 / 1.84 | 0.20 / 0.85 |
| 16,384 (4,194,304, the cap) | 1 | 1.90 / 3.28 | 0.59 / 1.44 |
| | 5 | 2.43 / 15.73 | 0.79 / 6.88 |

Each page's offset sums the counts of the pages before it, so the scatter's cost grows with the pages squared and the
views: fine to a million boxes, but half the iGPU's frame at the cap with four cascades. Q20 asked what to do; the user
chose the scan stage. With it (the same timing; timestamps come in steps of 65.5 µs, so 0 is under one step):

| Pages (boxes) | Views | AMD iGPU cull / scan / scatter ms | GTX 1650 cull / scan / scatter ms |
|---|---|---|---|
| 1,024 (262,144, the default) | 1 | 0.13 / 0 / 0 | 0.07 / 0 / 0 |
| | 5 | 0.13 / 0 / 0.07 | 0.07 / 0 / 0.07 |
| 4,096 (1,048,576) | 1 | 0.46 / 0 / 0.07 | 0.20 / 0 / 0.07 |
| | 5 | 0.59 / 0 / 0.26 | 0.20 / 0 / 0.26 |
| 16,384 (4,194,304, the cap) | 1 | 1.90 / 0.07 / 0.33 | 0.59 / 0.07 / 0.26 |
| | 5 | 2.49 / 0.07 / 1.05 | 0.79 / 0.07 / 1.05 |

At the cap with four cascades the scan and the scatter take 1.1 ms on either GPU, where the scatter alone took 15.7 ms
on the iGPU and 6.9 ms on the GTX 1650; the cull, 2.5 ms on the iGPU, is now the larger part.

Five first versions of the GPU checks were wrong, not the code, and were fixed before their final runs:
- CG3 compared each pixel's world point between the two cells. At a grazing face, the raster's snapping slides it along
  the face (327 mm), so each frame's points are now checked against their rows' boxes.
- CG1, CG3 and CG4 held every point to 1 mm of a face. Snapping past an edge, and slivers, now have the bounds above.
- CG4's floor expected more than 20 arrivals; the seeded flight brings 19.
- CG5 counted pixels with a draw it had destroyed.
- CG6's margin was a fixed 0.75 m, short of cascade 1's texels (0.48 m) stretched along the slab.

Building G3 also found a fault outside it, now fixed: `test/city-mutants.mjs` (the settlements' mutants) has not parsed
since 1.3.5. FH16's entry held an unescaped apostrophe and line breaks inside quotes, so `npm run test:city:mutants`
stopped at its first file. Escaped, the file runs. Two targets had drifted with the bundle and were retargeted: FH8's
`lo` and `hi`, renamed by esbuild, and FH4's line, which the district's layout now also holds. All 44 mutants fail
their tests again, and with G2's 37 and G3's 38 the script passes.

### G5, the guide (2026-12-16)

`docs/api/city.md` grew two parts. **Districts:** how a district is made, the recipe, the records, the ground, roads
and `covers`, choices, fields and the reach, the caps, costs, columns from a worker, and refusals. **Drawing
districts:** the options, columns and the camera, the frame, the facade, shadows, teardown, costs and limits. The
districts part opens with a second complete example: a district at dusk. Its facade, `DUSK`, gives lit windows as
Q18 says the guide's example would. The first example, the village, is unchanged.

| Test | Result |
|---|---|
| DH16 | `test/city-guide.test.mjs`, beside FH16: the example type-checks against `dist`'s declarations (with WebGPU's types), bundles, and runs. The origin's district is the game's downtown. The 25 columns about the origin hold 44,884 boxes, the tallest reaching 202.5 m. Every podium of the inner 3 × 3 (8,723) stands on its terrace: the ground under its middle is its `y`, bit for bit, and `covers` is 6 there. On a mock device: the columns about a camera moving over three cells held (25), the facade in the colour pipeline as written and parsing, a caster batch in each of two cascades, `destroy` freeing the draw's buffers and the example's own |
| CG7 | The city GPU suite reads `DUSK` from the guide itself (`test/city-gpu/guide.mjs`; DH16 checks it is the example's own) and draws it over the towers, receiving the shadows: 127,032 pixels covered, 14,226 of them brighter at dusk than by day (the lit windows). 16 of 16 on Dawn (AMD iGPU, GTX 1650) and in Chrome on the AMD iGPU, with no WebGPU error; in Chrome the suite fetches the guide |

**Mutants:**
- **DH16**, four in `test/city-draw-mutants.mjs` (44 in all), each failing it: the draw's `storey` renamed in its
  declarations; every terrace stamped 0.25 m above its lots; a column let go still counted in the boxes held; the
  facade emitted with its comments stripped.
- **A first version of the last one survived.** It trimmed the facade instead, but the colour stage's template already
  puts a newline before the facade, so trimming the facade's own leading newline changed nothing the check could see.
- **CG7**, one in `test/city-gpu-mutants.mjs` (16 in all): the facade given a storey of 0, so that its windows are
  never lit. Caught on both GPUs, as all 16 were.

**Found when first drawn:** by day, the walls that faced away from the low sun were nearly black. The facade's ambient
light was raised from (0.10, 0.12, 0.18) to (0.20, 0.22, 0.30) before the runs above. Pictures:
`test/out/city-gpu-g5/{amd,nvidia}/city-guide-{dusk,day}.png` (git-ignored).

**The example's costs, for the guide** (Node 24): the first column took 0.46 s cold, making most of the 81 districts the
25 columns meet; the 25 took 0.9 s. A root tile took 120–130 ms over 290–395 stamps.

### The showcase page (2026-12-17)

`test/spikes/city/showcase/` (`page.mjs`, `run.mjs`; a row and a paragraph in `test/spikes/city/README.md`) is Q8's
page, in this repository's harness. Its city is the guide's second example, a district at dusk (`docs/api/city.md`).
`run.mjs` takes that block from the guide as written, as DH16 does, and bundles it with `page.mjs`, which imports the
library by its package name, as a game does. Every run below used `dist/` as built for 1.3.9 (its pack's shasum
`a327deac…`) and DH16's seed, whose 25 columns about the origin hold 44,884 boxes.

- **The guide's part:** the gentle ground in 1,024 m columns, the recipe with a downtown of towers in the origin's
  district, the `DUSK` facade, and `cityInScene`. Once a frame, its `update` holds the boxes of the 5 × 5 columns about
  the camera's cell in a `CityDraw`, which casts into the page's shadows and receives them.
- **The page's part,** what the guide leaves to a game:
  - the ground: `TerrainDraw` over the layout's stamps (the streets' beds and the terraces), 5 × 5 columns, the finest
    range 48 m, 256 tiles in its atlas. Its material lights the paving as `DUSK` lights the walls (the low sun, the
    towers' shadows, the ambient, the fog), plus a warm term for street lamps that grows as it darkens;
  - a `ShadowSystem`: four cascades of 2048², to 2,400 m, its light `DUSK`'s sun;
  - a sky: the fog's colour at the horizon, and an afterglow toward the low sun that fades as night falls;
  - a flight of 42 s: down the downtown's avenue nearest its site at 20–35 m, up among the towers to 170 m, and out over
    the districts to 760 m.
- **How dark:** 0.65 by default (0 is day, 1 night; `name@d` draws another). The first pictures, at CG7's 0.8, read as
  night (`out/first/`; `out/second/` holds `towers` at 0.5, 0.65, 0.8 and 1).
- **Ready in about 2 s:** 0.8–1.1 s to make the draws, and 0.9 s for the page to find its avenue, which lays out 16
  columns cold.

**Pictures** (`run.mjs shots`, 2026-12-16; `out/amd/`, `out/nvidia/`, git-ignored): seven views at 1920 × 1080 in
Chrome on each GPU, with no WebGPU error.
- `avenue`: a walker's eye, 2.5 m up, looking along the downtown's avenue to the towers.
- `street` and `towers`: the flight at 9 s and 20 s.
- `among`: inside the towers' blocks at 95 m.
- `skyline`: from the downtown's south-east toward the sun, the towers against the afterglow.
- `above` and `city`: the flight at 30 s and 42 s.

The views hold 44,088–46,700 boxes in 25 columns. The two GPUs' pictures agree: the mean difference is at most 0.04 of
255 in a view, and at most 0.008 % of a view's pixels (160 of 2,073,600, in `city`) differ by more than 24 in a
channel.

**Frame times at 1920 × 1080, Chrome, 2,520 frames of the flight after 120 of warm-up** (`run.mjs measure`,
`out/measure-2026-12-17/`; on AC, the machine held awake, under the GPU lock). The flight is first flown untimed, so
that every tile and column it meets is made: 169 tiles, made on the main thread in 6.6–6.9 s, all held in the atlas, so
no timed frame uploads one. The GPU is timed by pass. The main thread is timed from the frame's start to the render's
submit: the tiles' selection, the guide's `update`, the cameras and the views.

| GPU | The frame on the GPU, ms p50 / p99 / max | Cull, scan, scatter, ms p99 | Four cascades, ms p50 in all (p99 each) | The screen, ms p50 / p99 | Main thread, ms p50 / p99 / max | GPU p99, share of D17 |
|---|---|---|---|---|---|---|
| AMD iGPU (gcn-5) | 5.89 / 9.53 / 9.90 | 0.22, 0.01, 0.07 | 2.54 (0.62–0.91) | 3.21 / 7.06 | 0.49 / 0.75 / 18.4 | 29 % of 33 ms |
| GTX 1650 (turing) | 3.25 / 5.23 / 5.33 | 0.04, 0.01, 0.02 | 1.64 (0.38–0.62) | 1.57 / 3.65 | 0.48 / 0.75 / 19.7 | 31 % of 16.7 ms |

A run the day before gave the GPU's numbers within 0.1 ms. It timed the main thread only from after the guide's
`update`, which left out the crossings below.

**The crossings.** The flight crosses into another cell four times. Each time, the guide's `update` lets five columns go
and sets five, handing `setColumn` the layout's `Box` records, which it packs on the main thread. The page timed the
packing (`packBoxes`, as `setColumn` calls it) apart from the rest of `setColumn`, which writes the rows. The CPU is the
same in both runs; only the GPU differs.

| At | Boxes set | AMD iGPU run: the frame / packing / writing, ms | GTX 1650 run: the same |
|---|---|---|---|
| 2.93 s | 9,824 | 18.4 / 16.1 / 1.3 | 19.7 / 17.1 / 1.4 |
| 23.83 s | 7,725 | 4.6 / 2.9 / 0.9 | 4.9 / 3.0 / 0.9 |
| 24.47 s | 9,315 | 4.5 / 2.5 / 1.1 | 4.1 / 2.3 / 1.0 |
| 36.48 s | 7,550 | 3.9 / 2.0 / 1.1 | 4.2 / 2.1 / 1.2 |

Letting five columns go took under 0.2 ms. No other frame's main thread took more than 1.51 ms.

**Findings:**
1. **The scene fits D17 with room on both GPUs.** Its worst p99 is 29 % of the iGPU's 33 ms and 31 % of the GTX
   1650's 16.7 ms, for the whole scene: the ground, the sky, four cascades and the city.
2. **The draw's own stages are the least of it.** Together they take under 0.3 ms at p99 on the iGPU and 0.07 ms on
   the GTX 1650. At the flight's end the draw holds 46,664 boxes in 193 pages, 16,895 of them in the camera's view.
3. **The shadows cost about as much as the screen at p50.** The four cascades take 2.54 ms of the iGPU's 5.89 ms and
   1.64 ms of the GTX 1650's 3.25 ms. At the flight's end they cast 0, 1,266, 10,584 and 42,733 boxes. A game short of
   time would trim the `ShadowSystem` (fewer or smaller cascades), not the draw.
4. **The worst GPU frames come at 27 s on both GPUs,** halfway up the climb from the towers (170 m) to 460 m, looking
   down on the downtown. The screen's spread from p50 to p99 (3.21 to 7.06 ms on the iGPU) covers the frame's
   (5.89 to 9.53 ms); each cascade's p99 is within 0.2 ms of its p50.
5. **A crossing costs the main thread 4–5 ms in the guide's example, and the first 18–20 ms.** Nearly all of it is the
   packing. At 60 fps the first crossing drops a frame. The guide's "Columns from a worker" packs on a worker and
   hands `setColumn` the rows; its complete example packs on the main thread for brevity, and does not say what that
   costs.
6. **`packBoxes` makes about 2 KB of garbage a box**, warm, in Node 24 (1,986 B): 62 times the 32-byte row it
   writes. For each box, its checks build a list of eight name–value pairs and read it through the iterator protocol,
   and it makes a closure. A scratch copy with the same checks written out flat packed the same bytes on 12 sets of
   9,824 boxes. It allocated nothing a box when warm, and took 1.4–1.6 ms where the shipped one takes 5.0–5.2 ms
   (cold: 20–21 ms against 37 ms).
   - **In the page:** three runs read the JS heap around each packing. In two, the heap was 28.8 MB smaller after the
     first crossing's packing than before it: a collection ran inside it. In the third it was not smaller, and that
     packing took as long. So the first crossing's extra 13–15 ms is not fully explained.
   - **Not fixed here:** the change is to `src/`, for a later release.
7. **From altitude the city's edge shows.** In `above` and `city` (460–760 m up), the 5 × 5 columns held, 5,120 m
   across, end against the sky about 2.5 km off, and the fog (2,500 m) does not hide that edge. What lies beyond them is
   slice 5's, the skyline (§12.2). Until then a game can hold more columns or thicken its fog.
8. **The paving is plain.** The layout's stamps cut beds and terraces and paint nothing (Q4a took paint out of the
   stamps), and the page's material reads no weights. So a street shows only as the gap between buildings. Painting
   streets would need the material told from the streets' records (CS0's finding 4), or a decal pass. Neither is part
   of this slice.
