# Cities and settlements (Cycle F): design

**Draft 1, 2026-12-04; amended 2026-12-05.** Written at the user's word, after the cities study. On 2026-12-05 the
user decided Q1 and Q10 as recommended, and Q2 with an amendment: any polyline becomes a road through
`roadFromPolyline` (§6.2). F0.1's spikes FS1 and FS2 ran the same day (Results), and the user decided the caps and Q5
from them as recommended, closing F0.1. F1, roads and along-rules, was built the same day (Results), and the user
approved its size line. Then the user decided Q3 and Q4 as recommended, and F2 began: its schema gate's rows (§6.11)
closed before its code. F2, frontage, was built the same day (Results), and the user approved its size line with
"ok u can proceed for F3". F3 began with its spike, FS3, run the same day (Results). On 2026-12-06 the user decided
Q7, the lanes' starting values, the lanes cap and a correction to the clearance check as recommended ("ok for 1-4 u
can accept recommendation and continue"); F3's gate rows closed, then F3 was built the same day (Results). The user
approved its size line the same day. The map tool's pictures raised Q11. The same day the user decided Q11 as recommended and Q8 as one
release after F4, numbered 1.3.5; F4 began. Q6 and Q9 are open, for Axion and Nekobin to answer.

| | |
|---|---|
| **The direction** | [`cities-direction-study.md`](./cities-direction-study.md)'s option A, a layered pyramid of small exact algorithms, approved by the user on 2026-12-04: "This is good study i liked it,yes u can now create design spec for it" |
| **The first slice** | A road-following layout, added at the user's word the same day: "add a road following step road-following layout this basically since nekobin rural village building is far enough to pick this up" |
| **Parents** | [`work/plan.md`](./work/plan.md) §5 item 21 and §3 (Cycle F); the study's §12 |
| **Pulled by** | Nekobin's villages (`D:/orion-realms/nekobin/docs/game-design.md` §3.4): "N1 needs only a few houses near the destination station" (its N1.4, the mail run), and "Villages generated per cell come later, from N2 on". Also N1.5's props along the line, Nekobin's AX-15 to Axion |
| **Companions** | [`terrain-design.md`](./terrain-design.md), whose code and format this uses unchanged (one sentence of its §6.5 asks more of stamp ids than its code checks: Q4); [`terrain-pieces-design.md`](./terrain-pieces-design.md) (E6's placements, E5's holes) |
| **Phase** | F0, this design. Its phases F1–F4 are in §12; each later slice of the study gets a design of its own (§12.2) |
| **Status** | **Open** (Q6, Q9: Axion's and Nekobin's to answer). Q8 and Q11 decided 2026-12-06. **F4 built the same day:** 1.3.5, ready to commit; tag and publish are the user's. Decided 2026-12-05 (§14): Q1, Q2 (amended), Q10; then, from F0.1's spikes (Results), Q5 and the caps; then Q3 and Q4. **F0.1 closed 2026-12-05. F1 built the same day** (§6.11's gate, `null-graph/city`, 9 of 9 tests, Results), its size line approved. **F2 built the same day** (its gate's rows first; 14 of 14 tests, Results), its size line approved. **F3 under way:** FS3 run the same day (Results); 2026-12-06 the user decided Q7, the lanes' starting values, `caps.lanes` and the clearance check, as recommended (§14), and F3's gate rows closed before its code (§6.11). **F3 built the same day** (15 of 15 tests, Results), its size line, 27,500 B, approved |

**What this designs.**
- **Shared by every slice of the pyramid:** its contracts. Exact arithmetic, keys and hashes, one owner per record, the
  layout's stamps in the ground, bounds, and a single conflict rule.
- **Its first slice in full:** settlements laid out along roads. That is:
  - houses in lots strung along any curve the game gives (a road, a lane, a path, a railway's route, a river's bank);
  - props at a spacing beside it;
  - settlements along the roads, and the lanes that leave them.

Rural Japan's villages line their roads and valleys, so this slice comes before the study's Manhattan district, and the
district will reuse it: a grid's lots are frontage along its streets (§12.2).

---

## 1. Purpose

**What it does.** null-graph gains `null-graph/city`, pure CPU, safe in any worker and in Node, with no WebGPU. A game
supplies data: roads, a layout recipe, the places to keep clear, and (F3) settlements it authors. For each column, the
layout gives:
- the buildings, props and lanes the column owns, as records;
- its stamps for the ground (lanes' beds, buildings' pads);
- a field that says what is built where;
- its bounds.

| Who | Uses | For |
|---|---|---|
| Axion's data worker | `Layout.cell(κ)` | A column's buildings, props and lanes, into the cell's manifest as draw groups, as scatter's records go |
| Axion's data worker | `Layout.stamps(κ)`, joined to the game's stamps | The ground's `StampSource`: `makeTile` then flattens lanes and pads, and `TerrainDraw` draws them |
| Axion's scatter | `Layout.covers(κ, x, z)` as a game field | Trees, rocks and flowers kept off houses, yards and lanes (Nekobin's `built` field already does this for what it builds) |
| Axion's streaming | `Layout.bounds`, `cellMayHoldLayout` | Which cells hold none of the layout (C13) |
| Axion's simulation worker | `TerrainSurface` over the joined stamps; C12's colliders posed by `Building` | The walker on lanes and pads; its contacts with houses |

Everything is the same bytes in every engine, worker and machine, so "a link is a place" holds in a village too.

**The order:**
1. **F0.1, spikes FS1 and FS2** (scripts only): the making's cost, and stamps' cost in the ground.
2. **F1:** roads, their frames, and placements along them (props).
3. **F2:** frontage lots and their buildings, pads in the ground.
4. **F3:** settlements and lanes, after spike FS3.
5. **F4:** the guide and the release.

**The most important pre-existing facts (§4):**
- **Nekobin's world is already data on null-graph's terrain.** Its valley's route is "x, y and z every 0.25 m of *s*",
  and its ground is the terrain's format 1 with seven stamps, the house's pad last. Its scatter rules all keep a band on
  its `built` field.
- **A stamp after a pad pulls it off its height.** Nekobin's log has "the house's pad pulled 63 mm by the formation's
  falloff" (VL-U5). Its fix:
  - the pad holds the house and its veranda only;
  - it comes "last, since the formation's falloff reaches its near edge … while its own 4 m falloff stops 2.5 m short
    of the formation".

  The layout makes both rules its own. Its pads come after every other stamp, and their reach keeps off every road's
  bed (§6.5).
- **Axion's rail is a curve at equal steps of s.** It is read with "+, −, ×, ÷, floor and Math.sqrt", and its right side
  is the level normal (−C′z, 0, C′x). A road here has the same form.
- **Axion's scatter does not place along a line.** "They stand along the line, which Axion's scatter does not place
  along": the avenue's cherries are posed once by Nekobin's driver. N1.5 asks for it (AX-15).
- **Support on a flat triangle is its corner, bit for bit.** It reads `H0 + (H1 − H0)·u + (H2 − H0)·v`. So a pad whose
  samples all hold one f32 is queried at exactly that height (§6.5).

**Non-goals:**
- Drawing. F1–F4 make records; the game's meshes (its kinds) are drawn by Axion. `null-graph/city/draw`, the study's
  instanced boxes with facades, comes with the grid slice (§12.2).
- The city's own surface query. Houses collide as Axion's C12 colliders, from the game's kinds; the ground under them is
  the terrain's.
- Manhattan districts, decks and the undercity, city-scale POIs, skylines at distance, city-planets: later slices (§12.2).
- Networks of roads between settlements: the game gives its roads (Nekobin's are its line and its crossings). Least-cost
  arterials over the ground (the study's §4) come with the grid slice.
- Interiors; edits in real time; generation on the GPU.

**Principles:**
1. **Exact or nothing.** The terrain's §6.1 operations only, its scan applied to this entry too.
2. **Roads first.** Everything a settlement holds hangs off roads: given roads are data, and lanes are made from roads
   and the ground before any lot. Roads play the part the study's C2 gives borders.
3. **Candidates, not outcomes.** A record may test itself against other records' candidates, never against whether
   they were kept. One round, so no decision travels along a road, and any column can be made alone.
4. **The recipe is data; the mechanism is the library's.** No game's words in the API, the docs' API sections or the
   code. A recipe holds numbers, not functions; fields are the game's functions, as scatter's are.
5. **The ground is the terrain's.** The layout changes it only through stamps, and reads it only beneath them.
6. **Pulled, not pushed.** Each phase starts when its pull comes; later slices wait for theirs.
7. **Seen failing first.** Every test is watched failing before it is trusted.

**Extraction gate.** Axion's four questions (its `docs/engine-and-game.md` §3), answered as the terrain answered them:
1. **The capability and the policy.** null-graph gives the mechanism: frames, lattices, lots, pads, conflicts, lanes.
   A game's policy (its roads, its kinds, its rules, where it keeps clear) arrives as data, and its fields as functions.
2. **Can an unrelated scene leave it out?** Yes: an app importing neither `city` nor `terrain` carries none of them, and
   `city` carries the terrain's generation, never its draw (FH10).
3. **The contrasting fixture:** a straight street on a flat plateau, with row houses and lamps on both sides. It is a
   test fixture, not a second game.
4. **The tests:** FH13 runs both fixtures through one adapter. FH10 checks the bundles.

---

## 2. Formal definition

| Symbol | Is |
|---|---|
| `L`, `κ`, `σ` | As the terrain's: the cell size (Axion's default 1,024 m; Nekobin's valley is one cell of 4,096 m, Axion's D8), a column with `bigint` axes, the world seed (a u32) |
| `T = (R_T, E^g)` | The ground the layout reads: the terrain recipe and the game's own stamps |
| `h₀(κ, x, z)` | `sampleHeight(R_T, σ, E^g, κ, x, z)`: the height before the layout |
| `s_K` | The ground's finest spacing, `L / (2^K·N)` (0.5 m for Nekobin's recipe) |
| `Λ` | The layout recipe: the game's data (§5) |
| `𝓡` | The roads: the game's, each `r = (id, rank, kind, anchor, curve, width)`; and lanes, made by Λ (F3) |
| `P_i`, `s_i` | A road's points, `(x_i, y_i, z_i)` at `s_i = from + i·step` for `i ∈ [0, n)`, in its anchor column's frame |
| `p_r(s)`, `t_r(s)`, `n_r(s)` | The point at `s`, linear between `P_i` and `P_(i+1)`; the unit tangent of that segment in x–z; its right normal `(−t_z, t_x)` |
| `W_r` | The road's width: what it keeps clear, its bed and its bed's falloff included |
| `ς` | A side: +1 right, −1 left, looking along increasing `s` |
| `b_k` | A breakpoint of a lattice along `s`: `q·(k + j·(u_k − ½))` for `k ∈ ℤ`, spacing `q`, jitter `j ∈ [0, 1)`, `u_k` hashed (§6.1) |
| `λ = (r, ς, ρ, k)` | A lot of frontage rule ρ on side ς of road r: frontage `[b_k, b_(k+1))`, or `[b_k, b_(k+2))` when its pair merges |
| `O(λ)` | Its building's box: an oriented rectangle, its first axis along `t_r(s_c)`, at the lot's middle `s_c` |
| `y(λ)` | Its pad's height: an f32, on the pad's step (§6.5) |
| `O⁺(λ)` | Its reach: `O(λ)` grown by the pad's margin, its falloff and the rule's gap; with its approach `Π(λ)`, a strip from its door to its gate on the road's edge (§6.4) |
| `A` | The reserves: shapes the game keeps clear (stations, sheds, an authored house), each with a gap |
| `own(c)` | A candidate's own tests (§6.3–§6.5): each a function of data alone, never of another candidate |
| `≺`, `⋈` | Precedence, a total order on candidates; conflict, two reaches overlapping (§6.6) |
| `keep(c)` | `own(c)` and no `c′ ≺ c` with `own(c′)` and `c′ ⋈ c` |
| `E^ℓ` | The layout's stamps: kept pads, and lanes' beds |
| `h(κ, x, z)` | The ground drawn and queried: the terrain with `E^g ∪ E^ℓ` |
| `X(κ)` | What column κ owns: its buildings, props and lanes |
| `ϱ` | The layout's reach (§6.9): roads, reserves and sites are given this far around a column |
| `L/N` | The terrain's largest halo, its level-0 spacing (64 m for Nekobin's recipe, 16 m at 1,024 m cells with N = 64): a column's stamp source answers for its square grown by it |

**Invariants.** The study's C1–C9 are K1–K9 here, since Axion's steps are C-numbered (C9, C12, C13).
- **K1, pure and local.**
  - `X(κ)`, and `E^ℓ` over κ, are functions of `(σ, Λ, T, 𝓡, A, the sites)` within `ϱ` of κ alone.
  - The same bytes in V8, SpiderMonkey and JavaScriptCore, in any worker and in any order, whatever was made before.
- **K2, roads first.** Given roads are data. Lanes read given roads, reserves and `h₀`. Lots read roads, lanes, reserves
  and `h₀`. Nothing reads a record's outcome except through `keep`'s one round (principle 3).
- **K3, nesting.** A building's box lies within its lot's frontage. Its pad's flat part covers the box with a margin
  `m ≥ √2·s_K + 1 mm`. Every stamp of the layout reaches less than `L − L/N` past its owner's square. So the columns
  whose sources return it lie within the 3 × 3 around its owner.
- **K4, bounds before content.** `bounds(κ)` and `cellMayHoldLayout` follow from roads and Λ's maxima without making a
  lot.
- **K5, exact.** The terrain's §6.1 operations only. Randomness is the terrain's lattice hash over structured keys,
  never a generator's state.
- **K6, reachable.**
  - Every kept building's gate lies on its road's edge, in front of its door.
  - Its approach `Π`, from the door to the gate, meets no other kept building's reach, no kept prop and no reserve.
  - Every lane starts on its origin road's edge.

  So every building reaches a game road, crossing at most a road or a lane on the way.
- **K7, one owner.** Every record has one owning column, the one holding its anchor point. Any column that computes it
  computes the same bytes.
- **K8, one surface.** Under every kept building's footprint, `h` is `y(λ)`, bit for bit, in the finest tiles. So it is
  `y(λ)` in the surface query, and in the finest level where it is drawn unmorphed (the terrain's I5) (§6.5).
- **K9, bounded work.** Every call has caps: road points, candidates and lanes a column, and a lane's steps by its
  length. Past a cap, it refuses by name; it never truncates silently. Roads are counted in points, not pieces, since
  a piece may hold 4,096 (decided 2026-12-05, with the defaults in `LayoutCaps`).
- **K10, no overlap.**
  - No two kept reaches overlap: buildings' and props' alike.
  - No kept building's box reach `O⁺`, and no kept prop, meets a road's width (its own road's included) or a reserve's
    shape grown by its gap.
  - No two lanes' beds meet. A lane's bed meets a game road's width only around its start.
- **K11, strata.** The layout reads `h₀` only, never its own stamps. Its stamps come after every game stamp: their
  priorities are above the game's, and their ids lie in the layout's own range (§6.7).
- **K12, edits stay local.** Changing one road, reserve, site or game stamp changes only records within `ϱ` of it.
- **K13, stable names.** A record's key (its road, side, rule and lattice index) is the same in every column, run and
  revision while its inputs within `ϱ` are unchanged. A building's key is its address.

**Testable properties:**

| # | Property | Test |
|---|---|---|
| KP1 | **Goldens:** fixed inputs, and 24 columns near 0, at ±(2^31 ± 1), ±2^40 and ±2^62 and the ends of i64, hash to committed goldens: every record and stamp | FH1 |
| KP2 | **Engines agree:** FH1's hashes in Node, Chrome, the SpiderMonkey shell and Bun, with and without the JIT | FH2 |
| KP3 | **Order and workers:** the columns in three random orders, and split over two workers, give the golden bytes | FH3 |
| KP4 | **One owner:** over a 7 × 7 block of columns, each record is emitted once, and every column that computes it computes the same bytes. `makeTile` over every column of the block, with the joined stamps, refuses no id | FH4 |
| KP5 | **No overlap:** in 1,000 random fixtures (crossing roads, sharp bends, reserves), brute force over every pair finds none | FH5 |
| KP6 | **One surface:** `TerrainSurface` over `E^g ∪ E^ℓ` answers support at every finest sample under each kept footprint, and at 100 points in it, with `y(λ)` bit for bit | FH6 |
| KP7 | **Reachable:** every gate lies on its road's edge within 1 µm, its approach clear of every other kept reach, prop and reserve; every lane's first point on its origin road's edge | FH7 |
| KP8 | **Bounds:** every record within `bounds(κ)`, computed before any lot; none in a cell declared empty | FH8 |
| KP9 | **Edits stay local:** one road moved, or a reserve added, in a 9 × 9 field of columns: every record farther than `ϱ` from it is byte-identical | FH12 |

---

## 3. Architecture

```
the game: roads 𝓡, reserves A, sites, recipe Λ (data); fields (functions); the ground T = (R_T, E^g)
      │
      ├─► data worker:  Layout ─► cell(κ): buildings, props, lanes ─► Axion's manifest (draw groups); C12's colliders
      │                        ─► stamps(κ): pads and lanes' beds ─┐
      │                 the game's stamps E^g ─────────────────────┴─► E^g ∪ E^ℓ ─► makeTile ─► TerrainDraw
      │                        ─► covers(κ, x, z) ─► scatter's fields (`built`)
      │                        ─► bounds(κ) ─► Axion's streaming: which cells are empty
      │
      └─► simulation worker: TerrainSurface(R_T, E^g ∪ E^ℓ): lanes and pads in the ground; C12: the houses
```

| Module | Role | Change |
|---|---|---|
| `src/extras/city/` → `null-graph/city` | Roads and their frames; lattices along `s`; along-rules; frontage lots, buildings and pads; conflicts; settlements and lanes (F3); stamps, covers, bounds; `Layout`. CPU only | New |
| `src/extras/terrain/` | Nothing. The city calls its public `sampleHeight`, `sampleGradient` and `checkStamp`, and shares its exact helpers, value noise and hash through internal modules | None: format 1 unchanged |
| `build.js`, `package.json` | `./city` in `exports` | Changed |
| `test/city-*.test.mjs`, `test/spikes/city/` | §9's tests; FS1–FS3 | New |
| `docs/api/city.md` | The guide, with a checked example (FH16) | New (F4) |

---

## 4. Integration facts

Checked on 2026-12-04. null-graph at `a1a6c45` (1.3.4); Axion and Nekobin at their working trees.

| Fact | Where |
|---|---|
| A rail curve is "points at equal steps of s, the line's own measure along it"; `Curve { from, step, points }`, at least four points; pure, with "+, −, ×, ÷, floor and Math.sqrt" | Axion `packages/rail/src/curve.ts:1`–17 |
| A track lies "right of the route, looking along increasing s"; the route's level normal is (−C′z, 0, C′x) | `packages/rail/src/network.ts:4`, 27, 107 |
| Nekobin's route: "*x*, *y* and *z* every 0.25 m of *s*", 9,137 points, little-endian f64 in base64 (`route.js`) | Nekobin `docs/valley-design.md` §5 (lines 349–351) |
| The rail's s: "For a line laid out by length, s is metres of arc", but "s may be any measure that grows along the line"; Nekobin's route has "*s* = −*z* in the portfolio's frame" (checked 2026-12-05) | Axion `docs/rail-design.md:123`–124 (§5.1); Nekobin `valley-design.md:97` |
| Nekobin's `road.js`: the road, its side factor and the forest's fronts every 4 m, over the cell and 800 m past it | `valley-design.md:1241`–1243, Results (N1.1c) |
| Nekobin's ground: "null-graph's format 1, four noise layers, no materials, seven stamps in order", the house's pad last | `valley-design.md:1248`–1250 |
| Nekobin's valley is "One cell of 4,096 m (Axion D8): the valley needs no streaming between cells"; its recipe has `cellSize: CELL` (4,096), `finestLevel: 7`, `tileQuads: 64` (checked 2026-12-05, FS1) | Nekobin `src/content/scene.js:3`, 14; `src/content/ground.js` `RECIPE` |
| "The house's pad holds the house and its veranda, not the farmyard, and comes after the formation"; Nekobin's log: "the house's pad pulled 63 mm by the formation's falloff"; its ground's notes: "last, since the formation's falloff reaches its near edge, 20.5 m from the line, while its own 4 m falloff stops 2.5 m short of the formation" | `valley-design.md:1293`; Nekobin `docs/work/log/2026-11.md:241`; `src/content/ground.js:22`–25 |
| VL-U5 holds "the house's pad within 1 mm" | `valley-design.md:1311` |
| Nekobin's fields include `built`; "Every rule keeps a band on `built`" | `valley-design.md:1253`–1254 |
| The house is posed "so that its floor stands 0.18 m over the pad" | `valley-design.md:1267` |
| "N1 needs only a few houses near the destination station … Villages generated per cell come later, from N2 on"; "An address is a house with a letterbox (郵便受け) at its door"; N1.4 is "Mail: the post box, the letter, the house, the run's state machine and its screens" | Nekobin `docs/game-design.md` §3.4 (lines 178–180), §13 (line 404) |
| A letter's address as a picture and in words: "the house with the blue roof, past the level crossing, at the third stop" | `game-design.md:175`–176 (§3.4) |
| "From the station's exit (`station.ts` `EXITS`), the cat walks 100 to 300 m along a path to the house" | `game-design.md:202` (§3.7) |
| AX-15, scatter along a line, cell by cell (P2, N1.5): "The sleepers, masts, fence posts and the cherry avenue must stream with their cells"; asked: "a rule whose places lie along a curve (rail's `Network`, or a polyline), at a spacing, cell by cell, with offsets across it" | Nekobin `docs/axion-engine-requests.md:405`–412 |
| The avenue is posed by the driver: "They stand along the line, which Axion's scatter does not place along" | `valley-design.md:1274`–1275 |
| Scatter's lattice: "A square of a lattice holds at most one placement of a rule"; "A square's name is its world index … as bigints"; not Poisson discs, whose result "depends on the order they are made in" | Axion `docs/ground-scatter-design.md:346`, 354, 357 (§6.1) |
| Scatter's rules: bands on fields; `clear` of an earlier rule's placements. Its fields: built in `height`, `slope` ("the cosine of the ground's normal from the vertical (1 is flat)") and `noise:<i>`; any other name the game's, "a function the game's data-worker entry gives" | `ground-scatter-design.md` §6.2–§6.3 (its fields: lines 404–419) |
| "One placement is one 14-float record: an id, a position, a quaternion, a scale and a colour"; its position "in the cell's own metres" | `ground-scatter-design.md` §6.7 (Axion's `packages/core/src/contracts/manifest.ts:74`) |
| A stamp's id is "a u32, unique among the stamps of a column". Stamps are sorted by `(priority, id)`, and "an id given twice, whatever its priorities, is refused". Nothing else in the terrain reads an id | `src/extras/terrain/types.ts:62`; `validate.ts:129`–135; every `.id` under `src/extras/terrain/` |
| The terrain design asks more: "IDs are globally unique within an immutable terrain revision, with identical data wherever returned" | `terrain-design.md:606` (§6.5) |
| A column's source gives "every stamp whose reach meets the closed column square grown by the largest halo, L/N (the level-0 spacing)"; `sampleHeight` refuses "x 1040.5 is outside [-16, 1040], the column and its halo" | `terrain-design.md:314`–316, 931 |
| Limits: reach within 2^20 m of the anchor; a corridor of 2 to 4,096 points; a rectangle's axis "a unit vector within 2^-20" | `validate.ts:11`–12, 99–100 |
| `set` and `flatten` compute `h + (target − h) * w` | `src/extras/terrain/ground.ts:186` |
| Support reads `H[0] + gx·u + gz·v` with `gx = H[1] − H[0]`, `gz = H[2] − H[0]` (and the mirror on the other triangle), from the finest tiles' `Float32Array` heights | `src/extras/terrain/surface.ts:365`–366; 66, 228–229 |
| I5: "Where the finest level is drawn unmorphed, `Draw` is `S`: the same samples and the same diagonal" | `terrain-design.md:158` |
| `sampleHeight`: the f64 height at a point within the column and its halo, "slower than a tile"; a finest tile 3.5 ms with S11's recipe | `terrain-design.md:333`–334; `docs/api/terrain.md` |
| E6: "For stamp-bearing placements, permit positive power-of-two scale and yaw-only quaternion"; "Assign transformed stamp IDs globally" | `terrain-pieces-design.md:289`–293 (§6.2) |
| Ranks Ground 0 to Moving 4; ties by `(rank, cell key, priority, id)` | `terrain-pieces-design.md:240` (§5), 352 (§6.4) |
| C12: "colliders per cell (boxes, discs and ground heights)"; C13: "skip cells only when their content source declares them empty" | `terrain-design.md:233`–234 (§4, Axion's roadmap) |
| "Build only the reusable mechanisms the current milestone needs; do not build speculative features for hypothetical games"; the extraction gate's four questions | Axion `docs/engine-and-game.md:14`–15 (§1), 37–50 (§3) |

---

## 5. Data model

```ts
// Proposed for F1–F3, format version 1 (its schema gate closes at F1, as the terrain's did at E1). Every number enters
// arithmetic only through the terrain's §6.1 operations. Positions are metres in a column's frame: x and z from its
// corner, y as the ground's heights.

import type { Column, Stamp, StampShape, StampSource, TerrainRecipe } from 'null-graph/terrain';

/** Any curve the layout follows: a road, a lane, a path, a railway's route, a river's bank. A road may come in pieces:
 *  the same id, s running on from piece to piece, each piece with the whole road's span. */
export interface Road {
    readonly id: number;                              // u32, unique among the game's roads
    readonly rank: number;                            // u8, precedence (§6.6): lower first
    readonly kind: number;                            // u8, the game's class; rules name the kinds they follow
    readonly anchor: Column;
    readonly from: number;                            // s at the first point
    readonly step: number;                            // s from one point to the next, > 0 (Axion's rail Curve)
    readonly points: Float64Array;                    // x, y, z a point, anchor-local: 2 to 4,096 points
    readonly span: readonly [number, number];         // the whole road's first and last s
    readonly width: number;                           // metres kept clear, its bed's falloff included
}

/** Every road piece that comes within `layout.reach` of the column's square. Supersets are harmless. */
export type RoadSource = (column: Column) => readonly Road[];

/** A shape the layout keeps clear, in the terrain's stamp shapes (disc, rect, corridor). */
export interface Reserve { readonly id: number; readonly anchor: Column; readonly shape: StampShape; readonly gap: number }
export type ReserveSource = (column: Column) => readonly Reserve[];

/** The game's number at a point: a pure function, as scatter's fields are. */
export type Field = (column: Column, x: number, z: number) => number;
export interface Band { readonly field: string; readonly from?: number; readonly to?: number }  // value in [from, to)

/** What the layout knows of a building: the game's meshes and collider are its own. Its front is its local +z. */
export interface BuildingKind {
    readonly width: number;                           // metres along its front
    readonly depth: number;                           // metres back from its front
    readonly height: number;                          // metres above its floor, for the bounds
    readonly door?: number;                           // metres from the front's middle, along it (0)
}
export interface PropKind { readonly radius: number; readonly height: number }

/** F1. Things at a spacing beside roads: masts, fence posts, an avenue, lamps. */
export interface AlongRule {
    readonly id: number;                              // u32, unique among the recipe's rules: salts their hashes
    readonly roads: readonly number[];                // the road kinds it follows
    readonly sides: 1 | -1 | 0;                       // right, left, or both
    readonly spacing: number;                         // q, metres of s
    readonly jitter: number;                          // [0, 1)
    readonly keep?: number;                           // (0, 1], the share of places that hold one (1)
    readonly where?: readonly Band[];
    readonly offset: readonly [number, number];       // metres out from the road's edge; [0] ≥ its kinds' radii + 1 mm
    readonly kinds: readonly { readonly kind: number; readonly weight: number }[];   // into `props`
}

/** F2. Lots along roads; a building in each one kept. */
export interface FrontageRule {
    readonly id: number;
    readonly roads: readonly number[];
    readonly sides: 1 | -1 | 0;
    readonly width: number;                           // q, a lot's frontage, metres of s
    readonly jitter: number;                          // [0, 1)
    readonly merge?: number;                          // [0, 1), the share of lot pairs that are one wide lot (0)
    readonly keep: readonly [number, number];         // the share of lots built: away from settlements, at their core (F3)
    readonly where?: readonly Band[];
    readonly setback: readonly [number, number];      // metres from the road's edge to the building's front
    readonly depth: number;                           // metres from the road's edge to the lot's back (its yard)
    readonly sideGap: number;                         // metres kept free at each end of the frontage
    readonly approach: number;                        // metres: the width of the strip from door to gate, kept clear
    readonly kinds: readonly { readonly kind: number; readonly weight: number }[];   // into `kinds`
    readonly pad: {
        readonly margin: number;                      // metres around the footprint, ≥ √2·s_K + 1 mm
        readonly falloff: number;                     // metres
        readonly step: number;                        // a power of two from 2^−6 to 8 m: pads stand on its multiples
        readonly drop: number;                        // metres it may lie below its road
        readonly rise: number;                        // metres it may stand above it
    };
    readonly relief: number;                          // metres h₀ may vary under a footprint
    readonly gap: number;                             // metres kept between this rule's reaches and any other
}

/** F3. Settlements strung along roads: where lots grow dense, and where lanes leave the road. */
export interface SettlementRule {
    readonly id: number;
    readonly roads: readonly number[];
    readonly spacing: number;                         // metres of s between candidate places
    readonly jitter: number;
    readonly keep: number;                            // the share of candidates that are settlements
    readonly where?: readonly Band[];
    readonly extent: readonly [number, number];       // half a settlement's length along s, metres
    readonly lanes?: number;                          // its lane rule, an index into `lanes`
}

export interface LaneRule {
    readonly id: number;
    readonly kind: number;                            // the lanes' road kind, which frontage rules may follow
    readonly rank: number;                            // their precedence, after the game's roads
    readonly spacing: number;                         // metres of s between candidate starts along a road
    readonly jitter: number;
    readonly keep: number;                            // the share kept at a settlement's core, scaled by its density
    readonly sides: 1 | -1 | 0;
    readonly width: number;                           // metres kept clear
    readonly falloff: number;                         // its bed's
    readonly paint?: number;                          // a material for its bed, 0 to 3
    readonly step: number;                            // metres a step: a power of two, 2 to 32
    readonly length: number;                          // metres at most
    readonly turn: readonly [number, number];         // one turn, a unit vector (cos, sin) within 2^−20
    readonly turns: number;                           // 0 to 3 turns either way, tried each step
    readonly spread: number;                          // (0, 1]: the least cosine between a step and the first heading
    readonly slope: number;                           // the steepest grade allowed
    readonly cost: { readonly slope: number; readonly turn: number; readonly away: number };
    readonly clearance: number;                       // metres from other roads and lanes, ≥ width/2 + falloff + F (§6.8)
    readonly least?: number;                          // metres: a lane cut shorter is dropped; 2·step to floor(length/step)·step; 2·step by default (Q11)
}

/** F3. A settlement the game places itself: at a station, a crossing, a shrine. */
export interface Site {
    readonly id: number;
    readonly road: number;                            // the road it lies along
    readonly s: number;
    readonly extent: number;                          // half its length along s
    readonly rule: number;                            // its settlement rule, for its lanes
}
export type SiteSource = (column: Column) => readonly Site[];

export interface LayoutRecipe {
    readonly format: number;                          // LAYOUT_FORMAT, 1: a recipe of another format is refused
    readonly priority: number;                        // i32: the layout's stamps take this and the next; the game's lie below
    readonly maxRoadWidth: number;                    // metres, for the reach
    readonly noises?: readonly { lattice: number; octaves: number; gain: number; salt: number }[];   // fields noise:0, … (§6.1)
    readonly kinds: readonly BuildingKind[];
    readonly props: readonly PropKind[];
    readonly along: readonly AlongRule[];             // F1
    readonly frontage: readonly FrontageRule[];       // F2
    readonly settlements?: readonly SettlementRule[]; // F3
    readonly lanes?: readonly LaneRule[];             // F3
    readonly caps?: Partial<LayoutCaps>;
}
/** Each a column: road points given, lot and prop candidates, settlements, lane candidates. Defaults decided
 *  2026-12-05 from FS1 (Results): roads 65,536, lots 4,096, props 32,768, settlements 256; lanes 1,024, confirmed from
 *  FS3 on 2026-12-06. */
export interface LayoutCaps { roads: number; lots: number; props: number; settlements: number; lanes: number }

/** Records. A game road's key is its id. A lane's is its origin road's id and its start's place along it (§6.8). */
export interface RoadKey {
    readonly road: number;
    readonly lane?: { readonly rule: number; readonly side: 1 | -1; readonly j: number };
}
export interface LotKey { readonly road: RoadKey; readonly side: 1 | -1; readonly rule: number; readonly k: number }

export interface Building {
    readonly key: LotKey;                             // its address
    readonly kind: number;
    readonly x: number; readonly y: number; readonly z: number;   // its footprint's middle on its pad, in its owner's frame
    readonly front: readonly [number, number];        // the unit vector its front faces: toward its road
    readonly yaw: readonly [number, number];          // its quaternion's y and w (x = z = 0)
    readonly seed: number;                            // u32, for the game's variation (a roof's colour)
    readonly s: readonly [number, number];            // its lot's frontage along its road
    readonly gate: readonly [number, number];         // x and z on its road's edge in front of its door, owner's frame
}
export interface Prop {
    readonly key: LotKey;                             // its rule's place along its road
    readonly kind: number;
    readonly x: number; readonly y: number; readonly z: number;   // on the ground h
    readonly front: readonly [number, number];
    readonly yaw: readonly [number, number];
    readonly seed: number;
}
/** A lane, followed as a road is: anchored at its start's column, s from 0. Its key stands where a road's id would. */
export interface Lane {
    readonly key: RoadKey;
    readonly rank: number;
    readonly kind: number;
    readonly anchor: Column;
    readonly step: number;
    readonly points: Float64Array;                    // x, y, z a point, anchor-local
    readonly width: number;
}

export interface LayoutCell {
    readonly column: Column;
    readonly buildings: readonly Building[];          // in precedence order
    readonly props: readonly Prop[];
    readonly lanes: readonly Lane[];                  // F3: the lanes that start in this column
}

export declare const LAYOUT_FORMAT: number;          // 1

export declare class Layout {
    constructor(inputs: {
        readonly recipe: LayoutRecipe;
        readonly seed: number;                        // σ, as the terrain's
        readonly ground: { readonly recipe: TerrainRecipe; readonly stamps: StampSource };   // T: the game's stamps only
        readonly roads: RoadSource;
        readonly reserves?: ReserveSource;
        readonly sites?: SiteSource;
        readonly fields?: Readonly<Record<string, Field>>;
    }, options?: { cachedColumns?: number /* 64 */ });
    readonly reach: number;                           // ϱ, metres (§6.9)
    cell(column: Column): LayoutCell;
    /** The layout's stamps whose reach meets the column and the terrain's halo: join them to the game's. */
    stamps(column: Column): readonly Stamp[];
    /** 0 open, 1 a yard, 2 a road or lane, 3 a prop, 4 a building's pad: a field for scatter's bands. */
    covers(column: Column, x: number, z: number): number;
    bounds(column: Column): readonly [number, number];
    cellMayHoldLayout(column: Column, y: bigint): boolean;
    readonly stats: { columns: number; candidates: number; heights: number; lanes: number; steps: number };
}
/** Validation alone, with §10's refusals; each returns its argument. */
export declare function checkLayoutRecipe(recipe: LayoutRecipe, ground: TerrainRecipe): LayoutRecipe;
export declare function checkRoad(road: Road): Road;

/** Q2: any polyline as a road, in pieces of the form above (§6.2). */
export interface Polyline {
    readonly id: number; readonly rank: number; readonly kind: number;
    readonly anchor: Column;
    readonly points: Float64Array;                    // x, y, z a point, anchor-local: 2 or more, at any spacing
    readonly width: number;
    readonly from?: number;                           // s at the first point (0)
}
/** Without `resample`, exact: one piece per segment, every point kept. With it: points every `resample` metres of s
 *  or a little less, the line's ends kept, at most 4,096 a piece. s is metres along the line in x–z. */
export declare function roadFromPolyline(line: Polyline, options?: { readonly resample?: number }):
    { readonly pieces: readonly Road[]; readonly deviation: number };   // metres in x–z: 0 when exact
```

**The game puts it together** (Nekobin's valley, as an example; numbers illustrative):

```ts
const layout = new Layout({ recipe: VILLAGE, seed, ground: { recipe: GROUND, stamps: gameStamps },
    roads: (κ) => roadsNear(κ),                       // the route through roadFromPolyline at 4 m; its crossings
    reserves: (κ) => reservesNear(κ),                 // the stations, the sheds, the crossings, the authored house
    sites: (κ) => sitesNear(κ) });                    // a settlement at the third stop
const stamps: StampSource = (κ) => [...gameStamps(κ), ...layout.stamps(κ)];   // the ground the game draws and queries
const built = (κ, x, z) => Math.max(gameBuilt(κ, x, z), layout.covers(κ, x, z));   // scatter keeps clear of both
```

---

## 6. Mechanisms

### 6.1 Arithmetic, hashes, keys and fields

- **The terrain's arithmetic rule** (its §6.1) holds for every line of `src/extras/city/`. Its scan (EH9) runs over this
  entry too (FH9).
- **One hash:** the terrain's MurmurHash3_x86_32 (its format 1), seeded with σ, over a word list. Each list starts with a
  purpose tag, then the rule's id, then the key's integers.
  - A road key is five words: the road's id, then a lane's rule id, its side (0 right, 1 left) and its start index `j`
    in two words. For a game road those four are `0xffffffff`.
  - Every other integer of up to 53 bits is two words, low then high, in two's complement.
- **A unit value** is `u = (hash >>> 8) / 2^24`, exactly, in `[0, 1)`. A choice by weights takes `u·Σw` and the first
  cumulative weight above it.
- **The word lists and tags** are fixed at F1's schema gate and written down beside the goldens. The format version
  changes if they change.
- **Keys are structured, never packed.** A lot's key is `(road key, side, rule, k)`. A road's lattice index `k` is an
  integer within ±2^53: positions along a road stay within ±2^40 m of s, checked.
- **Fields** are read by name, as Axion's scatter reads them (its §6.3):
  - `height`: `h₀`;
  - `slope`: the cosine of `h₀`'s normal from the vertical (1 is flat), from `sampleGradient`;
  - `noise:<i>`: the recipe's own seeded value noise, `noises[i]`, in [0, 1): the terrain's lattice noise under its
    salt;
  - any other name: the game's `fields`.

  Bands read them at a candidate's place. A rule that names a field the layout lacks is refused at construction.

### 6.2 A road and its frame

- **Equal steps of s** (Q2, decided), as Axion's rail `Curve`. For `s` in a piece's range: `v = (s − from)/step`,
  `i = min(floor(v), n − 2)`, `f = v − i`. Then `p(s) = P_i + f·(P_(i+1) − P_i)`, each axis in that order.
- **s should be metres along the road.** Lots' frontages and props' spacings are metres of s.
  - The rail lets s be "any measure that grows along the line" (its design's §5.1), and Nekobin's route has
    `s = −z`. Given as it is, its lots would stretch on its bends by `1/cos α`, α its angle to the z axis.
  - `roadFromPolyline` measures s in x–z, so a route passed through it has true metres.
- **Any polyline, through `roadFromPolyline`** (Q2's amendment). The form belongs to the layout, not to one game. A game
  whose roads are polylines at any spacing makes pieces from them once, and the layout reads one form.
  - **Exact** (no `resample`): one piece per segment. Its `from` is the cumulative x–z length to its first point, and
    its `step` the segment's x–z length. Every point is kept bit for bit, corners included. Each piece's last `s`,
    `from + step`, is the next piece's `from` bit for bit, since both are that one sum. For sparse lines: streets, a
    grid, a path drawn by hand.
  - **Resample** (`resample: q`):
    - the line's x–z length is `ℓ`; the step is `q′ = ℓ/ceil(ℓ/q)`, so whole steps span the line, and its two ends are
      kept bit for bit;
    - each point is found on the line from the cumulative lengths, in one pass, its height linear along its segment;
    - pieces hold at most 4,096 points and share their end points. Each piece's `from` is the last one's
      `from + (n − 1)·q′`, the expression a reader takes for that piece's end (the rail's `Spline.to`), so no `s`
      falls between two pieces.

    For dense lines: survey data, a route sampled finely.
  - **The deviation** is the farthest any given point lies, in x–z, from the chord that replaces it. It is computed in
    the same pass, and is 0 when exact.
    - It bounds the distance between the two lines both ways. A line from one end of a chord to the other crosses every
      perpendicular to the chord, so each point of the chord lies within it of the given line.
    - It is at most `q′/2`, and at most `(q′/2)·sin(θ/2)` at a lone corner turning by θ.
    - The game grows its road's `width` by twice it, or takes a smaller `q`.
  - **The same bytes everywhere:** §6.1's operations in a fixed order, so every column that makes a road's pieces makes
    the same ones (K1).
  - **Why not a second form,** points with an `s` each.
    - A column would find `s` among them by binary search, `O(log n)`. It would not read every point before it, as
      draft 1 said, since the game sums `s` once.
    - The cost is a second form to validate, test and keep in step with the rail's, for no road the helper cannot
      already give.
- **A segment's frame:** `t = (dx, dz)/√(dx² + dz²)` and the right normal `n = (−t_z, t_x)`, Axion's rail's. Two
  consecutive points with the same x and z are refused, since such a segment has no direction.
- **Straight segments, not a spline.** A corridor bed is piecewise linear, so lots line up with the ground the bed
  flattens. Nekobin's route at 4 m steps turns by about 0.04 rad a step on a 100 m bend.
- **The edge** on side ς at `s` is `p(s) + ς·(W/2)·n(s)`.
- **Pieces.**
  - A road may arrive in pieces: the same id, contiguous ranges of `s`, each piece anchored in its own column and
    carrying the whole road's `span`.
  - The frame at `s` comes from the piece whose range holds it; at a shared end point, the later piece.
  - Distance tests read every piece within reach, each moved into the tester's frame by its bigint column difference
    times `L`.
- **Limits** (`checkRoad`):
  - 2 to 4,096 points a piece, so a lane's bed is one corridor, and no two consecutive points with the same x and z;
  - coordinates within 2^20 m of the anchor, as stamps' reach;
  - `step` > 0 and `width` ≤ the recipe's `maxRoadWidth`;
  - every number finite, with at most 17 significant digits.

  `roadFromPolyline`'s pieces meet them by construction, and are checked anyway.

### 6.3 Along a road: one lattice, and the along-rules (F1)

- **The lattice along s.** Spacing `q`, jitter `j`:
  - breakpoints `b_k = q·(k + j·(u_k − ½))`;
  - places `c_k = q·(k + ½ + j·(u_k − ½))`.

  For `j < 1`, `b_k < b_(k+1)` and `|b_k − k·q| ≤ j·q/2`. This is the study's jittered grid line (its §2.1) in one
  dimension.
- **The index for s, O(1).** Take `k₀ = floor(s/q)`. Then step down to `k₀ − 1` if `s < b_(k₀)`, or up to `k₀ + 1` if
  `s ≥ b_(k₀+1)`. Nothing else is read, so any column finds any place without walking the road.
- **The places in a region.** For each segment whose band of offsets on a side meets the region's box, take the
  segment's range of `s`, and from it the range of `k`.
- **An along-rule** at each place `c_k`, on each of its sides:
  1. it is kept with probability `keep`;
  2. its bands are tested at the place;
  3. it draws its kind by weight;
  4. its offset is `W/2 + offset[0] + u·(offset[1] − offset[0])`;
  5. it stands at `p(c_k) + ς·offset·n(c_k)`, facing `−ς·n` (toward the road), at the height of the ground `h` (pads and
     lanes in it).
- **Its own tests:**
  - its disc keeps out of every road's width, its own included;
    - on a straight stretch its offset keeps it clear, since `offset[0]` is at least its kinds' largest radius plus
      1 mm (checked);
    - on a sharp bend's inside the road comes back, and the place is dropped;
  - it keeps out of every reserve, grown by the reserve's gap;
  - it keeps out of every kept building's reach, approach included, so a fence leaves each gate open (F2; the round
    after buildings, §6.6).
- **AX-15 in these terms** (numbers illustrative). Masts every 50 m, 3.5 m out from the formation's edge; fence posts
  every 2.5 m; the avenue's cherries every 12 m on both sides. One rule each on the route, cell by cell, the same at any
  column (FH14).
- **The yaw.**
  - From a front `(f_x, f_z)`: `w = √((1 + f_z)/2)`, `y = sign(f_x)·√((1 − f_z)/2)`. When `f_x = 0` and `f_z = −1`,
    `(y, w) = (1, 0)`.
  - Square roots only, so it is the same quaternion in every engine.
  - It turns a kind whose front is its local +z onto `f`.

### 6.4 Frontage lots (F2)

- **Lots** are the lattice's intervals, `[b_k, b_(k+1))`.
  - A pair `p = floor(k/2)` merges when `u(merge, p) < merge`. The wide lot `[b_(2p), b_(2p+2))` takes the key `2p`.
  - A lot exists only if its whole frontage lies within the road's `span`.
- **Kept** with probability `keep[0] + (keep[1] − keep[0])·D(s_c)`. `s_c` is the lot's middle, and `D` the
  settlements' density there (§6.8; 0 before F3). Then its bands are tested at `p(s_c)`.
- **Its building:**
  - **The kind** is drawn by weight among the rule's kinds that fit: `width ≤ (frontage − 2·sideGap)` and
    `setback[1] + depth_kind ≤ depth`.
  - **The setback** is `setback[0] + u·(setback[1] − setback[0])`.
  - **Its box `O`:**
    - middle `c = p(s_c) + ς·(W/2 + setback + depth_kind/2)·n(s_c)`;
    - first axis `t(s_c)`;
    - half-extents `(width/2, depth_kind/2)`, the kind's;
    - front `−ς·n(s_c)`.
  - **The gate `G`:** the road's edge at `s_c − ς·door`, with the kind's `door`. The door stands at the kind's local
    +x, which the yaw turns onto `−ς·t`, so the gate is in front of it on either side (corrected at F2's gate; draft
    1 had `s_c + door`, which put a right-side gate opposite its door).
  - **The approach `Π`:** the rectangle from the door's point on the box's front to `G`, `approach` wide. Nothing else
    may stand in it, so the house keeps its way to the road (K6).
  - **The seed** is the hash's u32 under its own tag.
- **Its own tests,** each from data alone:
  1. kept;
  2. a kind fits;
  3. relief: `h₀` at `O`'s four corners and middle varies by at most `relief`;
  4. its reach `O⁺` keeps out of every road's width, its own included (a sharp bend can bring the road back);
  5. `O⁺` and `Π` keep out of every reserve, grown by the reserve's gap.

  `Π` may cross another road or a lane: a corner house reaches its road across the other.
- **Two recipe checks** (Q5, decided 2026-12-05). With `g = pad.margin + pad.falloff + gap`, the growth from a box to
  its reach `O⁺`:
  - `sideGap ≥ g`. Boxes on a straight stretch stand `2·sideGap` apart, so their reaches never meet there and the
    one round gives way only at bends and crossings. FS1 measured it losing at most 0.8% then, and 7–22% without the
    check (Results).
  - `setback[0] ≥ g`. A nearer house puts its pad's reach into its own road's width and always fails test 4.

  F2's gate checks each with 1 mm more, as F1's spacing check: at exactly `g`, reaches only touch, and rounding could
  turn a touch into an overlap.
- **Bends and road ends need no special case.**
  - On the inside of a sharp bend, neighbouring lots' boxes overlap, and the conflict rule keeps the first (§6.6).
  - Corners where two roads meet lose the lots that would stand in the other road.
  - Lots past a road's ends do not exist.

### 6.5 Pads, and the ground under a building (K8)

- **The pad's height.**
  - `g = h₀(c)` and `y_r = y_r(s_c)`, the road's own height at the lot.
  - `y = step·round(clamp(g, y_r − drop, y_r + rise)/step) + 0`. The step is a power of two, so the division and the
    product are exact. The `+ 0` turns a `−0` into 0 (`Math.round` gives `−0` just below 0, and the ground's flatten
    gives 0 there), so a record's `y` and the ground under it agree in sign (added at F2's build).
  - `|y|` stays below 2^17 m, and so does the ground where a pad goes: the layout checks both, the ground through the
    terrain's `columnBounds`. So `y` is an f32: a multiple of 2^−6 m within 2^17 needs at most 23 bits.
- **The pad** is a stamp:
  - a `rect` at `c` with axis `t(s_c)`, half-extents `(width/2 + margin, depth/2 + margin)`;
  - `falloff` from the rule, `op: 'flatten'`, `amount: y`;
  - priority `Λ.priority + 1`, after lanes' beds (`Λ.priority`) and after every game stamp.
- **Why the ground under the footprint is `y` exactly:**
  1. Inside the rectangle the stamp's weight is 1 (its distance is 0), so the height becomes `h + (y − h)·1`
     (`ground.ts:186`).
  2. With `|h|, |y| < 2^17` that differs from `y` by less than 2^−34 m, below half an f32 step at any `y` that is a
     nonzero multiple of 2^−6. When `y = 0` it is 0 exactly, since `h − h` is exact. So the stored f32 sample is `y`.
  3. No stamp after the pad touches it. Game stamps and lanes' beds lie below it in priority (K11). The pads after it
     in id order have reaches disjoint from its own (K10).
  4. Every triangle with a point under the footprint has its corners within `√2·s_K` of it, so inside the rectangle by
     the margin.
  5. Equal corners give the corner bit for bit, both in support (`surface.ts:365`) and in the drawn finest level, which
     holds the same samples (the terrain's I5).

  FH6 holds this. A kind then stands its floor where the game says, as Nekobin's house stands 0.18 m over its pad.
  Nekobin's VL-U5 holds its authored pad "within 1 mm"; the layout's pads are exact.
- **Both of Nekobin's rules, by construction.**
  - Its house's pad was "pulled 63 mm by the formation's falloff", and it now comes last. Here every pad comes after
    every other stamp it meets, by its priority (§6.7).
  - Its pad's "own 4 m falloff stops 2.5 m short of the formation". Here a pad's reach keeps out of every road's width,
    which the game sets to include its bed's falloff. So no pad pulls a road's bed either.

### 6.6 Conflicts: one round over candidates (Q5)

- **Precedence `≺`**, lower first:
  - **buildings:** `(road rank, road key, side: right first, the rule's place in the recipe, k)`;
  - **props:** after every building, by `(the rule's place, road rank, road key, side, k)`;
  - **lanes:** `(their origin road's rank, its id, the lane rule's place, side: right first, j)`.
- **Conflict `⋈`:** two reaches overlap.
  - A building's reach is two oriented rectangles, `O⁺` and its approach `Π`. Rectangles are tested by separating
    axes: four axes, dot products and comparisons.
  - A prop's reach is a disc of its kind's radius.
- **`keep(c) = own(c) ∧ ¬∃ c′ ≺ c: own(c′) ∧ c′ ⋈ c`.** A candidate yields to an earlier one that passed its own tests,
  whether or not that one was kept.
- **Why one round.**
  - Greedy along a road (keep a lot unless an earlier kept lot overlaps it) makes each lot depend on every lot before
    it, so a column would need the whole road.
  - One round reads only candidates within reach (K1, K12).
  - Its price: a candidate can yield to one that is itself dropped, so some lots stay empty that a greedy pass would
    fill. FS1 measures how many, against a greedy pass run offline over whole roads.
- **No overlap holds by construction.**
  - Say two kept candidates conflict, with `c′ ≺ c`. Then `own(c′)` holds, since it was kept, and so `c` was not kept.
    So no two kept candidates conflict.
  - Each candidate's own tests keep it out of roads and reserves.
- **Props are a second round.** Their own tests read kept buildings, which are first-round results and local. Among
  props, the same one round applies, by their precedence, within a rule as across rules.
  - On a straight stretch a rule's own places never conflict: the check requires `q·(1 − j) ≥ 2·radius`.
  - On a bend's inside, or where two followed roads cross, the later of two that meet is dropped.

### 6.7 Strata, stamps and their ids (Q4)

- **Strata:**
  - **0:** the terrain recipe and the game's stamps, giving `h₀`. This is the only ground the layout reads: pads,
    relief, lanes' walks, and bands on height and slope.
  - **1:** lanes' beds, at `Λ.priority`: a corridor flatten each, and a corridor paint of the same shape when the rule
    gives `paint`.
  - **2:** pads, at `Λ.priority + 1`.

  Props stand on the final `h`. From F2 a kept prop stands outside every kept building's reach, so beyond every pad's
  falloff, and its `y`, `h₀`, is the final ground at its point: FH6 checks each against `sampleHeight` over the joined
  stamps. F3 settles the same for lanes' beds.
- **Ids.** The layout's stamp ids are `2^31 + c·2^27 + i`:
  - `c = 3·(κx mod 3) + (κz mod 3)`, Euclidean, for the stamp's owner column κ;
  - `i`, below 2^27, its place among that column's own stamps in precedence order.

  The game's ids lie below 2^31.
- **Unique in every column's source, with no format change.**
  - A column's source answers for its square grown by `L/N`. Every layout stamp reaches less than `L − L/N` past its
    owner's square (K3, checked at the recipe).
  - So the stamps one column's source returns have owners within the 3 × 3 columns around it, at most two apart on each
    axis. Owners that close differ mod 3 on some axis unless they are one column, and one column's places differ.
  - A stamp has the same id wherever it is returned. So two neighbours apply the stamps they share in the same order,
    and seams hold.
  - Two stamps share an id only when no column's source returns both. If anything slipped, `makeTile` would still
    refuse the duplicate by name.
- **The terrain's rule, and its design's wording (Q4).**
  - The code asks for ids "unique among the stamps of a column", checks just that, and reads ids nowhere else (§4).
    These ids keep that rule.
  - The terrain design's §6.5 asks more: ids "globally unique within an immutable terrain revision". No u32 can name
    every pad of an unbounded world (the study's §7.1). Q4 asks to bring that sentence to the code's rule.
  - **Decided 2026-12-05** (Q4, as recommended). The terrain design's sentence now reads as the code's rule, with a
    pointer here.
- **Anchored at its owner,** with positions in that column's frame.
- **`stamps(κ)`** returns every layout stamp whose reach meets κ grown by the terrain's largest halo (`L/N`): the kept
  pads and lanes of the 3 × 3 columns around it. It is kept per column, since `makeTile` asks once a tile.
  - It also reads the game's source for κ. A game stamp there at `Λ.priority` or above, or with an id of 2^31 or
    above, is refused by name. So K11 is checked in every column the joined source serves.
- **What the layout does not stamp:** the game's own roads. Their beds can be kilometres long and are the game's stamps
  already (Nekobin's formation and crossing). The layout stamps only what it makes.

### 6.8 Settlements and lanes (F3)

- **Settlements.**
  - **Generated:** per settlement rule and road of its kinds, at the lattice's places `c_k` with the rule's spacing.
    Kept with probability `keep` and by bands at the place; the half-length `e` is drawn from `extent`.
  - **The game's own** (`SiteSource`): one at a station or a crossing suppresses every generated settlement on its road
    whose extent overlaps its own.
- **Density along a road:** `D(s) = max over its settlements of bump(|s − s_site|/e)`.
  - `bump(τ)` is 1 for `τ ≤ ½`, `1 − smoothstep(2τ − 1)` up to 1, and 0 beyond.
  - It is a polynomial, the terrain's smoothstep. Lots read it for `keep` (§6.4).
- **Lane starts** lie on the game roads that a settlement rule naming a lane rule follows.
  - **Where:** at that lane rule's lattice places `c_j` along the whole road, on its sides.
  - **Kept** with probability `keep·D_ℓ(c_j)`, where `D_ℓ` counts only the settlements whose rule names this lane rule.
  - **A start** is the road's edge at `c_j`, heading `d₀ = ς·n(c_j)`.
  - **Its key** is `(road, lane rule, side, j)`, whichever settlement it falls in. The lattice is the road's, so a lane
    keeps its name when a settlement moves.
  - Lanes start only from game roads: no lane leaves a lane.
- **The walk.** It takes up to `length/step` steps. At each step:
  1. **Candidates:** `2·turns + 1` headings `d_i = R^i·d` for `i` from `−turns` to `turns`. `R` is the rule's turn as a
     unit vector: each multiplication is renormalized by a square root, in a fixed order.
  2. **Discarded:** those with `d_i·d₀ < spread`, or whose grade `|h₀(x + step·d_i) − h₀(x)|/step` exceeds `slope`.
  3. **Chosen:** the least `cost.slope·grade + cost.turn·|i| − cost.away·(d_i·d₀)`, ties to the lower `i`.
  4. **It ends** when no candidate is left, or when its next segment would come within `clearance` (plus half the
     other's width) of:
     - a reserve, grown by its gap;
     - a game road, its origin road included once the walk has gone `(clearance + width)/spread` metres (each step
       moves at least `spread` of a step away from it, so by then a straight road is out of reach);
     - an earlier lane's walk: a candidate, uncut, in one round, as §6.6.
- **A lane** is kept if it took at least two steps, and its cut leaves it at least `least` metres long (Q11). The cut
  is still against every walk of two steps or more, so a lane dropped for its length changes no other.
  - **Its height:** `h₀` at each point, smoothed once with weights (¼, ½, ¼), its ends as they are.
  - **Its curve:** from 0, at the rule's step. The steps are `step` apart up to rounding, so `s` is the lane's own
    measure, as the rail's is.
  - **Its bed:** a corridor flatten with its width and falloff, and a paint of the same shape when the rule gives one
    (§6.7). Around its start the bed reaches `width/2 + falloff` into its road's width. The game's width includes its
    bed's falloff, which should be at least that (Nekobin's formation falls over 7 m).
  - **As a road:** of the rule's kind and rank, with frontage of its own.
- **No two lanes meet.**
  - A later lane stops before coming within `clearance` of an earlier lane's whole walk, so it stays clear of that
    lane's cut length too.
  - `clearance ≥ width/2 + falloff + F`, `F` the largest falloff among the recipe's lane rules, checked with 1 mm
    more, so their beds never touch and their order in the ground does not matter. A later lane keeps its centreline
    `clearance + width_b/2` from an earlier one, and each bed reaches `width/2 + falloff` from its own.
    - Draft 1 checked `clearance ≥ width + falloff`. FS3 found it short when a falloff exceeds half a width: at width 4,
      falloff 3 and clearance 7 two beds overlapped by 0.79 m (Results).
    - **Decided 2026-12-06** (the user, of FS3's four questions): "ok for 1-4 u can accept recommendation and continue".
  - A lane cut short where an earlier walk would have gone can end in a field. Rural lanes do.
- **Why a greedy walk (Q7, decided 2026-12-06 as recommended).**
  - A least-cost path (the study's Galin et al.) needs a goal and a search box; a lane has neither.
  - The walk reads `(2·turns + 1)` heights a step, keeps no state between lanes, and is the same in any column that
    computes it.
  - Least-cost paths stay for arterials between settlements, a later slice.

### 6.9 Reach, bounds and owners

- **The reach `ϱ`** bounds how far any record reads. `checkLayoutRecipe` computes it from the recipe's maxima, and
  `layout.reach` exposes it. Each step of a record's reads lies within a fixed distance of the last, and `ϱ` is their
  sum:

  | Step | Reads | Distance |
  |---|---|---|
  | A record's road | From its anchor | `a`: the farthest a building's middle or a prop stands from its road's centreline |
  | A building's keep | Its own tests (its reach), the candidates whose reaches meet it, and their own tests | `3·r_b`: `r_b` the largest distance from a building's middle to its reach, approach included |
  | A prop's keep | The kept buildings its disc meets, and their keep; the props it may conflict with, and theirs | `3·r_p + r_b`, on top of the buildings' `3·r_b`: `r_p` the largest prop radius |
  | A lot's or a lane start's density | The settlements within a half-length of it, and the game's sites that suppress them | `2·e`: `e` the largest half-length |
  | A lane that meets any of these | Its start; the earlier lanes it stops at; what their walks read | `ℓ`, then `2·ℓ + c`, then `ℓ + c + W/2`: in all `4·ℓ + 2·c + W/2`. Here `ℓ` is the longest lane plus half its width and its falloff, `c` the largest clearance, and `W` the recipe's `maxRoadWidth` |

  So `ϱ = a + 4·r_b + 4·r_p + 2·e + 4·ℓ + 2·c + W/2`. F3's gate made it `a + 4·r_b + 4·r_p + 3·e + 4·ℓ + 2·c + W`
  (§6.11, F3's rows): a site suppressing a settlement lies `2·e` past it, and a lane meets a lot's reach by its
  half-width.
  - **`4·r_p`, not draft 1's `3·r_p`** (found at F2's gate). The table counts a column's own records. `covers` also
    reads the props reaching the column, up to `r_p` past it, and from F2 their own tests read kept buildings. One
    `r_p` more covers that chain whatever the kinds' sizes.
  - It is a bound, not a measure: FS1 reports how far a column's reads really reach.
  - For Nekobin-like numbers (lanes of 300 m, settlements 300 m long) it is about 1.7 km; the lanes are most of it.
  - The game's road, reserve and site sources answer for `ϱ` around a column. As with the terrain's `StampSource`,
    completeness is the producer's promise.
- **K3's limit.** Each layout stamp reaches less than `L − L/N` past its owner's square, checked (§6.7):
  - a lane's bed: its length plus half its width and its falloff;
  - a pad: its half-diagonal plus its falloff.

  For Nekobin's recipe (L = 4,096 m, N = 64) that is 4,032 m; at 1,024 m cells, 1,008 m. Lanes of 300 m are far within
  either.
- **Owners:**
  - a building's anchor is its box's middle;
  - a prop's, its position;
  - a lane's, its start.

  The owner column is the road's anchor plus `floor(position/L)` on each axis, as bigints. Positions are then made local
  to it.
- **Bounds:**
  - **`bounds(κ)`** is made without a lot (K4). §6.11's rows give its formula:
    - the column's own ground, its `columnBounds` over the game's stamps, `[lo, hi]`;
    - the heights of the road pieces given the column, `[r_lo, r_hi]`, widened by the recipe's largest `drop` and `rise`,
      and half its largest step for the rounding. Every pad that reaches the column, its own or a neighbour's, stands on
      a lot of one of those pieces (within `a + r_b` of the column), and its clamp keeps its `y` within them whatever the
      ground under it;
    - `H`, the tallest kind or prop, on top, and 1 mm either way.

    It is conservative. Draft 1 read the ground over every column within `ϱ`; the pads' clamp makes the column's own
    enough (F2). F3's lanes, which follow the ground, bring their own rows.
  - **`cellMayHoldLayout`** answers as the terrain's `cellMayHoldGround` does.
  - The terrain's `columnBounds` over the joined stamps already includes pads and lanes: a flatten widens it to its
    target.

### 6.10 What others read: covers and addresses

- **`covers(κ, x, z)`**, in this order:
  1. 4 inside a kept pad's reach;
  2. 2 inside a road's or a lane's width;
  3. 3 within a prop's radius;
  4. 1 inside a kept lot's yard (a rectangle from the road's edge to `depth`, along its frontage at `s_c`), its
     approach included;
  5. 0 elsewhere.

  It reads an index of 16 m buckets per column. Nekobin's `built` field takes the larger of its own and this, and a
  scatter band `{ field: 'built', to: 1 }` keeps a tree to open ground.
- **An address.** A building's key is its address, and the record carries what a letter needs:
  - its gate on the road's edge, in front of its door, where a letterbox can stand;
  - its lot's frontage, as `s` along its road;
  - its kind and seed, for the picture ("the house with the blue roof");
  - its road and side, for the words. The game names the landmarks along `s` itself ("past the level crossing, at the
    third stop").

### 6.11 The schema gate (F1–F3)

**Closed 2026-12-05 for F1's parts, format version 1; F2's rows (below the first table) closed the same day, before
F2's code; F3's rows (below F2's) on 2026-12-06, before F3's code.** It is the terrain's practice (its §6.5): every operation's order is fixed before the code, so the goldens
name one format. F3 adds its rows before its build. Each formula is evaluated as written, left to right, with §6.1's
operations.

| Item | Format version 1 |
|---|---|
| **The format** | `LAYOUT_FORMAT` is 1. A recipe of another `format` is refused |
| **The hash** | MurmurHash3_x86_32, seeded with σ (as a u32), over 10 u32 words, finished with the byte count, 40: `[tag, rule, road id, lane rule, lane side, j low, j high, side, k low, k high]`. A game road's four lane words are `0xffffffff`. `side` is 0 right, 1 left, and `0xffffffff` for a value of the road's lattice, shared by both sides. `k` and `j` are two's complement in two words, low first, within ±2^53 |
| **Tags** | Four ASCII letters, the first in the high byte. Along-rules: `ABRK` the lattice's `u_k`; `AKEP` keep; `AKND` the kind; `AOFF` the offset; `ASED` the seed. F2's tags will start with `F`, F3's with `S` and `L` |
| **A unit value; a choice** | `u = (h >>> 8)/2^24`. By weights: `t = u·W`, `W` the weights summed in order; the first kind whose running sum is above `t`. Weights are ≥ 0 and `W` > 0 |
| **A segment's length** | `ℓ = √(dx·dx + dz·dz)`, `dx` and `dz` the next point less this one |
| **`roadFromPolyline`, exact** | Piece `i` holds points `i` and `i + 1`, `from = f_i`, `step = ℓ_i`; `f_0` the line's `from` (0), `f_(i+1) = f_i + ℓ_i`. The span is `[f_0, f_n]` |
| **`roadFromPolyline`, resampled** | Arc lengths `A_0 = 0`, `A_(i+1) = A_i + ℓ_i`; `M = ceil(A_n/q)`, `q′ = A_n/M`. Point `m < M` lies at `a = m·q′`: segment `i` the last with `A_i ≤ a`, found in one pass; `t = (a − A_i)/ℓ_i`; each axis `P_i + t·(P_(i+1) − P_i)`. Points 0 and `M` are the line's ends, copied. Pieces of at most 4,096 points share their end points. The first piece's `from` is the line's; each next is `from + (n − 1)·q′` of the one before. The span is `[the line's from, the last piece's from + (n − 1)·q′]` |
| **The deviation** | For each given point `i` between the ends: its distance in x–z to the resampled segment `m` with `m·q′ ≤ A_i ≤ (m + 1)·q′`. The largest; 0 when exact |
| **A piece's range** | `[from, from + (n − 1)·step]`. The frame at `s` comes from the given piece with the largest `from ≤ s` whose range holds `s` |
| **A point and its frame** | `v = (s − from)/step`, `i = min(floor(v), n − 2)`, `f = v − i`; each axis `P_i + f·(P_(i+1) − P_i)`. Tangent `t = (dx, dz)/ℓ` of segment `i`; right normal `n = (−t_z, t_x)` |
| **The lattice** | `b_k = q·(k + j·(u_k − 0.5))`, `c_k = q·((k + 0.5) + j·(u_k − 0.5))`, `u_k` under `ABRK` with `side` `0xffffffff`. The index: `k₀ = floor(s/q)`; `k₀ − 1` if `s < b_(k₀)`, else `k₀ + 1` if `s ≥ b_(k₀+1)`, else `k₀` |
| **The places near a region** | For each given segment whose band of offsets on a side meets the region: `k` from the index of its first `s`, less 1, to the index of its last, plus 1. A place counts once per (rule, road, side, `k`), if `c_k` lies within the road's span and a given piece holds it. A place whose owner column (below) lies outside the signed 64-bit range is no candidate |
| **A prop** | Kept if `u(AKEP) < keep`; its kind by `AKND`; its offset `(W/2 + offset[0]) + u(AOFF)·(offset[1] − offset[0])`. It stands at `p + (ς·offset)·n` in its road's anchor frame. Its owner is that anchor plus `floor(x/L)` and `floor(z/L)`, as bigints; its position there is `x − floor(x/L)·L`, exact. Its front is `−ς·n`. Its `y` is `sampleHeight` over the game's stamps at its owner's frame (K11). Its seed is the whole hash under `ASED` |
| **The yaw** | `w = √(max(0, (1 + f_z)/2))`, `y = σ_x·√(max(0, (1 − f_z)/2))`, `σ_x` −1 if `f_x < 0`, else 1. The `max` keeps a front one ulp past unit length from a root of a negative |
| **Its own tests** | In its road's anchor frame, every other frame's points moved by the bigint column difference times `L`. A road fails it if `d² < (W/2 + r)²`, `d` the distance to a segment in x–z, its parameter `((p − a)·(b − a))/|b − a|²` clamped to [0, 1]. A reserve fails it within its gap plus `r`: a disc by `|p − c|² < (R + gap + r)²`; a rect by its outside distance (the terrain's) squared; a corridor by its segments, against `width/2 + gap + r`. Then its bands, read at its position in its owner's frame |
| **Props' conflicts** | Precedence `(the rule's index in the recipe, road rank, road key, side: right first, k)`. Two conflict if `dx² + dz² < (r + r′)²`, in the later one's road frame. One round (§6.6) |
| **Fields** | `height` as a prop's `y`. `slope` `1/√(1 + gx·gx + gz·gz)` from `sampleGradient`. `noise:<i>`: `v` the terrain's `sampleHeight` of a recipe of base 0 and the one layer `{lattice, octaves, amplitude 1, gain, salt}`, without stamps, in the ground's cells; `A = Σ gain^o`, summed in order; `min((v + A)/(2·A), 1 − 2^−24)`, at least 0. A band holds `v` in `[from, to)` |
| **`covers` (F1)** | 2 if `d² < (W/2)²` for a given road's segment; else 3 if `d² < r²` for a kept prop of the column or a neighbour that reaches it; else 0. Buckets of 16 m |
| **`bounds` (F1)** | `[lo, hi + H]`: `[lo, hi]` the ground's `columnBounds` over the game's stamps, `H` the tallest prop kind an along-rule names. `cellMayHoldLayout` is false where no road piece is given, and otherwise as the terrain's `cellMayHoldGround` over `bounds` |
| **The reach (F1)** | `ϱ = a + 4·r_b + 3·r_p + 2·e + 4·ℓ + 2·c + W/2`, an absent feature's term 0. `a = W/2 + offset[1]`, the largest over along-rules; `r_p` the largest radius they name |
| **Caps (F1)** | Before any read: `caps.roads` against the points of the pieces given a column; `caps.props` against its candidates, the places within its square grown by `2·r_p` |
| **The recipe's checks (F1)** | `format`; `priority` an i32; `maxRoadWidth` > 0; prop radii > 0 and heights ≥ 0. Each along-rule: an id unique among them (u32); road kinds u8; `sides` 1, −1 or 0; `spacing` > 0; `jitter` in [0, 1); `keep` in (0, 1]; `offset[0] ≤ offset[1]`, `offset[0]` at least its kinds' largest radius plus 1 mm; `spacing·(1 − jitter)` at least twice that radius plus 1 mm, so its own places never meet on a straight stretch; kinds in range, weights ≥ 0 with a positive sum. Caps positive integers. Frontage, settlements and lanes are refused until F2 and F3 build them |

The 1 mm in the last row is the gate's: §6.6 asked `q·(1 − j) ≥ 2·radius`, and rounding can bring two places a hair
closer than that.

**F2's rows** (frontage, pads, conflicts, stamps), built at F2 (Results). Rectangles are `{c, a, h}`: a centre, a unit
first axis `a`, the second `b = (−a_z, a_x)`, and half-extents `(h_x, h_z)`.

| Item | Format version 1 |
|---|---|
| **Tags (F2)** | `FBRK` the frontage lattice's `u_k`, side `0xffffffff`; `FMRG` a pair's merge, its `k` the pair `p`, its side the lot's; `FKEP` keep, `FKND` the kind, `FSET` the setback and `FSED` the seed, each at the lot's side and key |
| **A lot** | The lattice of F1's row with `q` the rule's `width`, its `jitter`, `u_k` under `FBRK`. For `k`, its pair `p = floor(k/2)` merges if `merge > 0` and `u(FMRG) < merge`: the lot is then `[b_(2p), b_(2p+2)]`, keyed `2p`; else `[b_k, b_(k+1)]`, keyed `k`. It exists if `span[0] ≤ s₀` and `s₁ ≤ span[1]`. Its frontage `f = s₁ − s₀`; its middle `s_c = (s₀ + s₁)/2`, framed (`p`, `t`, `n`, and the road's `y_r`) by the given piece that holds it, as F1's row: no such piece, no lot |
| **Its kind** | Among the rule's kinds, in order, those with `width ≤ f − 2·sideGap` and `setback[1] + depth ≤` the rule's `depth`: `t = u(FKND)·W`, `W` their weights summed in order; the first whose running sum is above `t`. None, or `W = 0`: no candidate |
| **Its box** | `sb = setback[0] + u(FSET)·(setback[1] − setback[0])`; `o = (W_r/2 + sb) + d/2`, `W_r` the road's width, `w` and `d` the kind's width and depth. Middle `c = p + (ς·o)·n`, each axis as a prop's; axis `t`; half-extents `(w/2, d/2)`; front `f⃗ = −ς·n`. Its owner and its position there as a prop's; a lot whose owner lies outside the signed 64-bit range is no candidate |
| **Its reach** | `g = (margin + falloff) + gap`. `O⁺ = {c, t, (w/2 + g, d/2 + g)}`. The door `D = (c + door·u⃗) + (d/2)·f⃗`, each axis, `u⃗ = (f_z, −f_x)`: the kind's local +x, where the yaw turns it. The gate `G`: at `s_g = s_c − ς·door`, framed by the given piece that holds it (none: no candidate), `p + (ς·(W_r/2))·n`. The approach: `v = G − D`, `ℓ = √(v_x·v_x + v_z·v_z)`, `Π = {(D + G)/2, v/ℓ, (ℓ/2, approach/2)}`; `ℓ = 0` fails its own tests |
| **Distances** | A point to a rectangle: `l_x = (p − c)·a`, `l_z = (p − c)·b`, `e_x = max(|l_x| − h_x, 0)`, `e_z` alike, `d² = e_x·e_x + e_z·e_z` (the terrain's). Two rectangles **overlap** unless an axis among their four separates them: on `u`, `|(c_B − c_A)·u| ≥ r_A + r_B` (as built; draft rows read `|c_A·u − c_B·u|`, which rounds otherwise), with `r = h_x·|a·u| + h_z·|b·u|`; touching is not overlap. A segment is the rectangle `{its middle, its direction, (its length/2, 0)}`. Distance² between two that do not overlap: the least of each one's corners' `d²` to the other (a segment's two ends; F1's segment distance from the other's corners). A shape grown by `ρ` meets a rectangle if they overlap or that distance² is below `ρ²`; a disc is its centre grown by its radius |
| **Its own tests** | All must hold, each from data alone, in its road's anchor frame (other frames moved as F1's): (1) `u(FKEP) < keep[0] + (keep[1] − keep[0])·D(s_c)`, `D` 0 until F3; (2) `O⁺` meets no given road segment grown by its road's `W/2`, its own road's included; (3) `O⁺` and `Π` each meet no reserve grown by its gap; (4) its bands, read at `p(s_c)`, in that point's owner column; (5) relief: `h₀` at `O`'s corners, `(c + (σ_a·(w/2))·t) + (σ_b·(d/2))·n` for `(σ_a, σ_b)` = (−,−), (+,−), (+,+), (−,+), each read in its own owner column, and at `c`: their largest less their least is at most `relief` |
| **Buildings' conflicts** | Precedence `(road rank, road key, side: right first, the rule's index in the recipe, k)`. Two conflict if a rectangle of one's reach (`O⁺`, `Π`) overlaps one of the other's, in the later one's road frame. One round (§6.6) |
| **Props, against buildings** | A prop's own tests gain one: its disc meets no kept building's `O⁺` or `Π`, in the prop's road frame. Props stay a second round after every building (§6.6). A kept prop so stands beyond every pad's falloff, and its `y`, `h₀`, is the final ground at its point (§6.7) |
| **The pad's height** | `h = h₀(c)` at its owner; `y = step·round(min(max(h, y_r − drop), y_r + rise)/step) + 0`, `round` ECMAScript's `Math.round`; the `+ 0` makes a `−0` 0, the sign of the ground's flatten (§6.5, added at F2's build). Made with its record: a `y` at or beyond 2^17 m is refused, and so is ground beyond ±2^17 m in `columnBounds` of a column the pad's flat rectangle's box meets |
| **The pad** | `{ id, priority: Λ.priority + 1, anchor: its owner, shape: { kind: 'rect', x, z: its position, half: [w/2 + margin, d/2 + margin], axis: t }, falloff, op: 'flatten', amount: y }` |
| **A building's record** | `key`; `kind`; `x`, `z` its position; `y` its pad's height; `front` `f⃗`; `yaw` as a prop's; `seed` the whole hash under `FSED`; `s` `[s₀, s₁]`; `gate` `G` in its owner's frame, `G_x − floor(c_x/L)·L` and alike. A column's in precedence order |
| **Stamp ids (Q4)** | `2^31 + c·2^27 + i`: `c = 3·(κ_x mod 3) + (κ_z mod 3)`, Euclidean, for the owner κ; `i` its place among its owner's stamps, lanes' beds first (F3), then pads in its buildings' order |
| **`stamps(κ)`** | The game's source for κ, read for its checks (§6.7). Then the pads of the 3 × 3 columns around κ whose terrain extent (`stampExtent`: the circumcircle, falloff added), moved into κ's frame, meets κ's closed square grown by `L/N`: by owner, z then x, then `i` |
| **`covers` (F2)** | In order: 4 within a kept building's pad, its rectangle's `d²` 0 or below `falloff²`; 2 a road and 3 a prop, F1's; 1 within a kept building's yard or approach, `d²` 0. The yard: `{p + (ς·(W_r/2 + depth/2))·n, t, (f/2, depth/2)}` at `s_c`. Else 0 |
| **`bounds` (F2)** | With frontage rules: `[min(lo, r_lo − drop) − step/2 − 1 mm, max(hi, r_hi + rise) + step/2 + H + 1 mm]`: `[lo, hi]` the ground's `columnBounds`; `[r_lo, r_hi]` the least and largest `y` of the points of the pieces given the column; `drop`, `rise`, `step` the frontage rules' largest; `H` the tallest kind or prop the rules name. Without frontage rules, F1's row |
| **The reach (F2)** | `ϱ = a + 4·r_b + 4·r_p + 2·e + 4·ℓ + 2·c + W/2` (§6.9: `4·r_p`). `a` also takes `W/2 + depth + |door|` for each frontage rule and its kinds. `r_b`, the largest over frontage rules and their kinds of: `O⁺`'s half-diagonal; `W + |door| + setback[1] + d/2 + approach/2` (the approach); `√((f_max/2)² + depth²)` (the yard), `f_max = q·(2 + j)` with merging, else `q·(1 + j)`. It takes `s` as metres along the road (§6.2) |
| **Caps (F2)** | `caps.lots` against the lots with a kind whose middles lie in the column's square grown by `2·r_b`, before any read |
| **The recipe's checks (F2)** | Kinds: `width` and `depth` > 0, `height` ≥ 0, `|door|` ≤ `width/2`. Each frontage rule: an id unique among them (u32); road kinds u8; `sides` 1, −1 or 0; `width` > 0; `jitter` in [0, 1); `merge` in [0, 1); `keep` two numbers in [0, 1]; `setback[0] ≤ setback[1]`; `depth` > 0; `approach` > 0; kinds in range, weights ≥ 0 with a positive sum, and one at least with `setback[1] + depth ≤` the rule's `depth`; `pad.margin` ≥ `√2·s_K + 1 mm`; `pad.falloff`, `drop`, `rise`, `relief` and `gap` ≥ 0; `pad.step` a power of two from 2^−6 to 8; `sideGap` and `setback[0]` each ≥ `g + 1 mm` (Q5); each kind's pad reaching less than `L − L/N` past its owner's square, `√((w/2 + margin)² + (d/2 + margin)²) + falloff` (K3). `caps.lots` at most 2^27 |

**F3's rows** (settlements, lanes, their stamps), closed 2026-12-06 before F3's code, after the user decided FS3's
four questions. They hold the decisions: Q7's greedy walk, the clearance check, `caps.lanes` 1,024. Where they settle
what §6.8 left open, the item says so.

| Item | Format version 1 |
|---|---|
| **Tags (F3)** | `SBRK` a settlement lattice's `u_k`, `SKEP` its keep and `SEXT` its half-length, each with side `0xffffffff`; `LBRK` a lane lattice's `u_j`, side `0xffffffff`; `LKEP` a start's keep, at its side. Each hashes the game road's words, its rule's id and `k` or `j` |
| **A lane's road words** | `[origin road id, lane rule id, side (0 right, 1 left), j low, j high]`, F1's five words. Its records' and its lots' hashes take them where a game road's take `[id, 0xffffffff × 4]` |
| **Settlements** | Only on game roads. For each settlement rule, in order, and each game road of its kinds: F1's lattice with `q` its `spacing`, its `jitter`, `u_k` under `SBRK`, places `c_k`. A place counts if `span[0] ≤ c_k ≤ span[1]` and a given piece holds it. It is a settlement if `u(SKEP) < keep` and its bands hold at `p(c_k)`, read in that point's owner column. Its half-length `e = extent[0] + u(SEXT)·(extent[1] − extent[0])` |
| **Sites** | The game's `SiteSource` for the column, each checked: `id` a u32, `road` a u32, `s` finite, `rule` an index into `settlements`, `extent` in `(0, E]`, `E` the largest `extent[1]` among the rules (so the reach holds). Ids given twice must carry the same data. A site on a road no piece is given for has no effect |
| **Suppression** | A generated settlement at `c` with half-length `e` is dropped if a site on its road has `|c − s| < e + extent` |
| **Density** | `bump(τ)`: 1 if `τ ≤ 0.5`; 0 if `τ ≥ 1`; else `x = 2·τ − 1`, `1 − (x·x)·(3 − 2·x)`. On a game road, `D(s)` is the largest `bump(|s − c|/e)` over its sites and kept settlements, 0 with none. `D_ℓ(s)` takes only those whose rule (a site's `rule`) has `lanes` equal to lane rule ℓ's index. A lot on a lane takes `D` at its lane's start, `c_j` on the origin road (settled here: §6.8 gave lanes no settlements of their own) |
| **Lane starts** | For each lane rule ℓ, in order, and each game road: the lattice with `q` its `spacing`, its `jitter`, `u_j` under `LBRK`; places `c_j` within the road's span held by a given piece. On each of its sides ς a start is kept if `u(LKEP) < keep·D_ℓ(c_j)`. It stands at the road's edge, `p + (ς·(W_r/2))·n` at `c_j`, heading `d₀ = (ς·n_x, ς·n_z)`, in that piece's anchor frame. A start whose owner column lies outside the signed 64-bit range is no candidate |
| **Headings** | `h_0 = d`. For `i = 1 … turns`, outward from `d`: `a = (R_c·p_x − R_s·p_z, R_s·p_x + R_c·p_z)`, `p = a/√(a·a)`, gives `h_i`; `b = (R_c·m_x + R_s·m_z, R_c·m_z − R_s·m_x)`, `m = b/√(b·b)`, gives `h_−i`. `(R_c, R_s)` is the rule's `turn`; `p` and `m` start at `d` |
| **The walk** | `x₀` the start, `y₀ = h₀(x₀)`, `d = d₀`; up to `floor(length/step)` steps. Step `k`: for `i` from `−turns` to `turns`, `a_i = h_i·d₀`; skip if `a_i < spread`; `q = x + step·h_i`, each axis; skip if `q`'s owner column lies outside the signed 64-bit range; `y′ = h₀(q)`, `g = |y′ − y|/step`; skip if `g > slope`; cost `(cost.slope·g + cost.turn·|i|) − cost.away·a_i`. The least cost wins, the lower `i` on a tie. None: the walk ends. Then the segment `x → q` is tested against the stops (below); if it meets one the walk ends, else `x = q`, `y = y′`, `d = h_i`. Every `h₀` is `sampleHeight` over the game's stamps in the point's owner column, the point in the start's piece frame |
| **Its stops** | In the start's piece frame, others moved by their bigint column difference times `L`. A segment `S` meets a game road's segment `T` if `dist²(S, T) < (clearance + W_r/2)²`; its origin road (by id) only from step `k` with `k·step ≥ (clearance + width)/spread`. A reserve: a disc if `dist²(S, centre) < (R + gap + clearance)²`; a rect as F2's segment grown by `gap + clearance` against it; a corridor by its segments, against `width/2 + gap + clearance` |
| **Two segments' distance²** | 0 if they cross: `r = a₁ − a₀`, `t⃗ = b₁ − b₀`, `δ = r_x·t_z − r_z·t_x`; if `δ ≠ 0`, `w = b₀ − a₀`, `t = (w_x·t_z − w_z·t_x)/δ`, `u = (w_x·r_z − w_z·r_x)/δ`, crossing if both lie in `[0, 1]`. Else the least of F1's point-to-segment `d²` from `a₀`, `a₁` to `b`, and from `b₀`, `b₁` to `a` |
| **Lanes' one round** | Own: a kept start whose walk took at least two steps. Precedence `(origin road rank, origin road id, the lane rule's index, side: right first, j)`. A lane's cut `m` is the least segment index of its walk that meets an earlier own lane's whole walk, any of its segments, `dist² < (clearance_a + width_b/2)²`, in the later lane's frame; with none, its whole walk. It is kept if `m ≥ 2` and `m·step ≥ least` (exact: `step` a power of two; `least` absent, 0). Settled 2026-12-06 (Q11) |
| **A kept lane** | Points 0 to `m`. Heights: `y_0` and `y_m` as walked; between, `(0.25·y_(i−1) + 0.5·y_i) + 0.25·y_(i+1)`, from the walked heights. Its owner: the start's piece anchor plus `floor(x₀/L)` and `floor(z₀/L)`; every point moved by that, exact. Its record: `key` `{ road: origin id, lane: { rule: id, side, j } }`, the rule's `rank` and `kind`, `anchor` the owner, `step`, `points`, `width` `W_ℓ = width + 2·falloff` (settled here: as a game road's, its bed's falloff included, so props, pads and `covers` keep off the whole bed) |
| **As a road** | A piece `{ id: origin id, rank, kind, anchor, from: 0, step, points, span: [0, m·step], width: W_ℓ }`, its road key the lane's. Frontage and along-rules of its kind follow it. Every own test that reads roads (F1's, F2's, `covers`) reads kept lanes as roads. A road key's order: id, a game road before its lanes, the lane rule's index, side right first, `j` |
| **Its stamps** | `{ id, priority: Λ.priority, anchor: owner, shape: { kind: 'corridor', points: [{ x, z, y }…], width }, falloff, op: 'flatten', amount: 0 }`; with `paint`, a second of the same shape, `op: 'paint'`, `amount: paint`. A column's own: each kept lane's bed then its paint, in lanes' precedence, then the pads (F2's row on ids) |
| **`stamps(κ)` (F3)** | F2's row, with each owner's lanes' stamps before its pads |
| **`covers` (F3)** | F2's row, a kept lane's segments read as a road's, with half-width `W_ℓ/2` |
| **`bounds` (F3)** | With lane rules: `[min(lo′, G_lo − σ − drop) − step/2 − 1 mm, max(hi′, G_hi + σ + rise) + step/2 + H + 1 mm]`. `[lo′, hi′]` the ground and road rows of F2 (F1's ground alone without frontage); `[G_lo, G_hi]` the ground's `columnBounds` over every column within `m = ceil((ℓ + a + r_b)/L)` columns of κ on each axis; `σ` the largest `slope·length` among lane rules. A lane's heights lie within `σ` of `h₀` at its start (each step within `slope·step`, and smoothing stays within them), and every lane or lot on a lane that reaches κ starts within `ℓ + a + r_b` of it. `drop`, `rise`, `step` 0 without frontage |
| **The reach (F3)** | `ϱ = a + 4·r_b + 4·r_p + 3·e + 4·ℓ + 2·c + W`. `e` the largest `extent[1]`; `ℓ` the largest `length + width/2 + falloff`; `c` the largest `clearance`. Two changes from §6.9, found at this gate: `3·e`, since a lot's density reads settlements within `e` and their suppression sites within `2·e` more; and `W` for `W/2`, since a lane meets a lot's reach by its half-width (`W` bounds `W_ℓ`) |
| **What a column walks** | `E₁ = 4·r_p + 3·r_b + max(r_b, a) + W/2`. Starts within its square grown by `E₁ + 3·ℓ + c` are walked; those within `E₁ + ℓ` are cut; the rest only cut them. Walks are kept between columns, since each is a function of data within the reach |
| **Caps (F3)** | `caps.settlements` against the settlement places a column evaluates: for each rule and game road of its kinds, the lattice indices of every given segment's s-range, less 1 to plus 1, whose box meets the square grown by `E₁ + 3·ℓ + c + 3·e`, before any band. `caps.lanes` against the kept starts within the square grown by `3·ℓ + c`, before any walk |
| **The recipe's checks (F3)** | Settlement rules: an id unique among them (u32); road kinds u8; `spacing` > 0; `jitter` in [0, 1); `keep` in [0, 1]; `extent` two metres, `0 < extent[0] ≤ extent[1]`; `lanes` absent or an index into `lanes`. Lane rules: an id unique among them (u32); `kind` and `rank` u8; `spacing` > 0; `jitter` in [0, 1); `keep` in [0, 1]; `sides` 1, −1 or 0; `width` > 0, `falloff` ≥ 0, `width + 2·falloff ≤ maxRoadWidth`; `paint` absent or 0 to 3; `step` a power of two from 2 to 32; `length` > 0 with `floor(length/step) ≤ 4,095`; `turn` a unit vector within 2^−20; `turns` 0 to 3; `spread` in (0, 1]; `slope` > 0; `cost`'s three ≥ 0; `clearance ≥ width/2 + falloff + F + 1 mm`, `F` the largest falloff among lane rules; its bed reaching less than `L − L/N` past its owner's square, `length + width/2 + falloff` (K3). Caps as F1's |

---

## 7. The surface query

F1–F4 answer no query of their own:
- **The ground**, with lanes and pads in it, is the terrain's `TerrainSurface` over `E^g ∪ E^ℓ`.
- **Houses** are C12's colliders, made by Axion from the game's kinds and posed by `Building`.

The city's own answers (support on decks, rays through canyons: the study's §5.1), and its rank in the pieces'
composition, come with the slices that need them.

---

## 8. Memory, time and streaming

Estimates, for FS1 to measure. Nekobin-like numbers: a road both sides, lots of 20 m, one settlement in three columns,
fence posts every 2.5 m, six lanes a settlement of 300 m at 8 m steps. FS1 and FS2 measured all but the lanes
(Results, 2026-12-05): a column took at most 47 ms and 1,138 reads at 1,024 m cells, Nekobin's whole valley 151 ms.
FS3 measured the lanes the same day: a hills column walked at most 17 under the proposed rule, reading 2,182 heights
in 86 ms (Results).

| Item | Estimate |
|---|---|
| Lot candidates a column (1 km of road, both sides) | About 100; about 40 kept near a settlement, a few elsewhere |
| Props a column | About 800 fence posts a side a kilometre where a rule asks for them; masts about 20 |
| Heights read a column | About 6 a lot, 1 a prop, `5 × 38` a lane: about 3,000 |
| Lanes walked for one column alone, cold | Those starting within `3·ℓ + c` of it: at this density about 50 lanes, 10,000 heights. A stream of columns walks each lane about once, since the cache keeps them |
| Time a column | Unknown until FS1 measures a lone `sampleHeight`. At 5–20 µs a read, about 15–60 ms. At 60 km/h, a new row of three columns every 61 s: under 0.3% of a worker |
| Stamps a column | About 40 pads and 6 beds; `makeTile`'s added time is FS2's |
| Records a column | About 100 B each: tens of KB |

---

## 9. Tests

| ID | Where | Checks | Expected | Catches |
|---|---|---|---|---|
| FH1 | Headless | Two fixtures' records and stamps over 24 columns, near 0, at ±(2^31 ± 1), ±2^40, ±2^62 and the ends of i64; serialized with `DataView`, little-endian | Hashes equal the committed goldens | An unversioned change |
| FH2 | The terrain's engine runner, grown: Node, Chrome and Edge, SpiderMonkey, Bun; JIT and interpreter | FH1's hashes, in the engine | Equal to the goldens | An approximated function, or an engine-dependent operation |
| FH3 | Headless, two `worker_threads` | The columns in three random orders, and split over two workers | The golden bytes | Hidden state; a cache leaking into results |
| FH4 | Headless | A 7 × 7 block of columns: every record from every column that computes it; `makeTile` over every column with the joined stamps, stamps placed near borders and corners | One owner each; equal bytes wherever computed; no id refused | A record emitted twice; a border computed two ways; two stamps of one id in a halo |
| FH5 | Headless | 1,000 random fixtures: crossing roads, sharp bends, road ends, reserves, merged lots; brute force over every pair of kept reaches, every road and reserve, every pair of lanes | No overlap (K10) | A missing test; a wrong separating axis; a chain |
| FH6 | Headless | `TerrainSurface` over the joined stamps: support at every finest sample under each kept footprint and at 100 points in it; the f32 tile samples there | `y` bit for bit (K8) | A margin too small; a stamp after a pad; a `y` that is not an f32 |
| FH7 | Headless | Gates against their road's edge; approaches against every other kept reach, prop and reserve; lanes' first points against their origin's edge | Within 1 µm; clear (K6) | A gate off its road; a house fenced in; a lane floating free |
| FH8 | Headless | Every record's vertical extent against `bounds(κ)`; `cellMayHoldLayout`; a counter showing no lot made for `bounds` | Inside; none in an empty cell (K4) | A bound missing a rule's maxima |
| FH9 | Headless | The terrain's scan (EH9) over `src/extras/city/` | No forbidden name, no GPU import | A `Math.atan2` for a yaw; a `**` |
| FH10 | Headless | The entry bundled alone; an app importing neither city nor terrain; the city's bundle carries the terrain's generation and not its draw; size lines | Within their lines | Coupling; bloat in unrelated apps |
| FH11 | Headless | Every cap passed; a game stamp at the layout's priority; a game id at 2^31; a recipe whose stamps would reach `L − L/N` past their owner's square; a band on a field the layout lacks | Refused by name, before work (K9) | Silent truncation; a duplicate id at run time |
| FH12 | Headless | A 9 × 9 field of columns: one road moved, one reserve added, one game stamp changed | Every record farther than `ϱ` byte-identical (K12) | A dependency beyond the reach: a chain, a global pass |
| FH13 | Headless | Two unrelated fixtures through one adapter: a winding road over S11's hills with farmsteads, settlements and lanes; a straight street on a flat plateau with merged row-house lots and lamps both sides | The same API; tests FH1–FH8 on both; the declarations name no game (a guard) | Game policy inside the mechanism (the extraction gate) |
| FH14 | Headless | Along-rules: every place against the lattice's formula, from every column that computes it; `s` at every breakpoint and one ulp either side | Equal; the index correction right | An off-by-one at breakpoints |
| FH15 | Headless | Lanes against a slow reference walk; truncation only against earlier walks; no lane within its clearance of another, or of a road past its start | Equal; clear | Order dependence; a lane reading another's cut |
| FH16 | Headless | The guide's example, type-checked against `dist` and run (F4, as EH12) | Passes | Guide drift |
| FH17 | Headless | `roadFromPolyline` on 1,000 random polylines (uneven segments, sharp corners, a hairpin), exact and resampled at four steps; Nekobin's route resampled at 4 m | Exact: every point bit for bit, s at each one its cumulative x–z length, each piece's end `s` its successor's `from`. Resampled: the ends bit for bit, every point on the line within 1 µm, pieces joined bit for bit, no two-way distance between the lines (100 points a segment) above the deviation, and the deviation within `q′/2` | A dropped corner; an `s` between two pieces; a deviation that misses one way |

Each test is seen failing first. Mutants:
- FH1 with a tag changed;
- FH4 with stamps allowed to reach `L` past their owner's square, the halo forgotten;
- FH5 with one separating axis dropped, and with a second round of conflicts;
- FH7 with approaches left out of conflicts;
- FH6 with a margin of `s_K` and with a pad's priority below a lane's;
- FH12 with a greedy pass along a road;
- FH14 with the index correction removed;
- FH15 with lanes tested against cut lanes;
- FH17 with each resampled piece's `from` taken as `from + k·4,095·q′`, not from the piece before.

---

## 10. Errors

Each refusal names what is wrong and the way out, as every module here does.

| Situation | Message |
|---|---|
| A road's step | `Road 12: step 0 is not a positive number of metres.` |
| Too many points | `Road 12: 5,000 points; a piece holds 2 to 4,096; give it as pieces that share its id, its s and its span.` |
| A point repeated in x and z | `Road 12: points 41 and 42 have the same x and z; a road's frame needs a direction.` |
| A road too wide | `Road 12: width 300 m is above the recipe's maxRoadWidth, 40 m.` |
| Pieces that disagree | `RoadSource: road 4's pieces give two spans, [0, 2280] and [0, 2300].` |
| A polyline of one point | `roadFromPolyline: road 12 has 1 point; a road needs 2.` |
| A resample step | `roadFromPolyline: road 12: resample 0 is not a positive number of metres.` |
| A polyline's repeated point | `roadFromPolyline: road 12: points 41 and 42 have the same x and z; a road's frame needs a direction.` |
| A pad's step | `LayoutRecipe: frontage[1].pad.step 0.3 is not a power of two from 2^-6 to 8 m.` |
| A pad's margin | `LayoutRecipe: frontage[0].pad.margin 0.5 m is below √2·s_K + 1 mm, 0.708 m, for the ground's finest spacing of 0.5 m.` |
| Stamps reaching too far | `LayoutRecipe: lanes[0]'s bed may reach 1,040 m past the column it starts in; a layout stamp must stay within 1,008 m of its owner's column (L less the ground's halo, 16 m); shorten it.` |
| A prop's offset | `LayoutRecipe: along[2].offset[0] 0.1 m is below its kinds' largest radius plus 1 mm, 0.151 m.` |
| A field the layout lacks | `Layout: frontage[0] bands on field 'wetland'; the layout has height, slope, noise:0 and the game's side, built.` |
| Lanes' clearance | `LayoutRecipe: lanes[0].clearance 9 m is below width/2 + falloff + the lane rules' largest falloff plus 1 mm, 10.001 m; two lanes' beds could meet.` |
| A kind out of range | `LayoutRecipe: frontage[2] names kind 9; the recipe has 4 kinds.` |
| A game stamp in the layout's band | `Layout: the game's stamp 7 in column (3, -4) has priority 1,000, not below the layout's 1,000; lower it, or raise recipe.priority.` |
| A game stamp in the layout's ids | `Layout: the game's stamp 2147483650 in column (3, -4) uses the layout's ids, 2^31 and above.` |
| A pad too high | `Layout: lot (road 3, right, rule 0, k 41) needs a pad at 140,000 m, beyond 2^17 m.` |
| A cap | `Layout.cell: column (5, 2) has 4,400 lot candidates, above caps.lots (4,096); thin the rules or raise the cap.` |
| Lots that would conflict in chains | `LayoutRecipe: frontage[0].sideGap 2 m is below margin + falloff + gap, 5.75 m; neighbouring lots' reaches would meet along the road.` |
| A house too near its road | `LayoutRecipe: frontage[0].setback[0] 4 m is below margin + falloff + gap, 5.75 m; its pad would reach into its road.` |
| A lane wider than a road may be | `LayoutRecipe: lanes[0]: width + 2·falloff, 22 m, is above the recipe's maxRoadWidth, 20 m; a lane is a road, its bed included.` |
| A lane's step | `LayoutRecipe: lanes[0].step 3 is not a power of two from 2 to 32 m.` |
| A lane's turn | `LayoutRecipe: lanes[0].turn must be a unit vector (cos, sin) within 2^-20.` |
| A site the reach does not count | `SiteSource: site 1: extent 400 m is not in (0, 250], the settlement rules' largest half-length, which the reach counts.` |
| The lanes cap | `Layout.cell: column (1, -1) has 40 lane starts, above caps.lanes (2); thin the rules or raise the cap.` |

---

## 11. Touchpoints

| Change | Required? | Fallback, and its cost |
|---|---|---|
| null-graph: the `./city` entry, its size line, `docs/api/city.md` | Required | — |
| **Axion's data worker:** the layout as a generator. `cell(κ)` into the cell's manifest as draw groups (one a kind, as scatter's); `stamps` joined to the ground's source; `covers` as a field; `bounds` into C13 | Required to stream villages (N2) | For N1's one cell, Nekobin makes the layout once and adds its stamps to its ground's, its buildings to what its driver poses (as it poses the cherries), and `covers` to its `built` field. No streaming |
| **Axion's C12:** colliders for the game's kinds, posed by `Building` | Required for the cat to meet a wall | The game's own contacts |
| **Axion's AX-15:** along-rules here, streamed by Axion with the rest of the layout (Q6) | Axion's and Nekobin's to accept | Axion's scatter grows an along-rule of its own on the same frame |
| **Axion's scatter:** `covers` read through a game field | None: game fields exist | — |
| **Nekobin:** the recipe, roads (its route through `roadFromPolyline` at 4 m, so that its s is metres along it, not −z; its crossings), reserves (stations, sheds, crossings, the authored house), its kinds' footprints, settlements (one at the third stop) | Required (game data) | — |
| **The terrain** | None: format 1 unchanged; the layout's stamps are ordinary stamps | — |
| **The pieces' E6** | None (Q3): a `Building` maps to a `Placement` when E6 exists | — |

---

## 12. Build order

| Step | Builds | Exit | Size |
|---|---|---|---|
| **F0.1, the spikes** | FS1 and FS2 in `test/spikes/city/`, scripts only (below) | Their numbers in Results; the caps and Q5 settled from them by the user | XS. **Closed 2026-12-05** |
| **F1, roads and along-rules** | `Layout` with roads, frames, the lattice along `s`, along-rules, keys and hashes, `covers` for roads and props, `bounds`; `roadFromPolyline`; the schema gate | FH1–FH4, FH8–FH11, FH14, FH17; FH2 in every engine; a size line | S. **Built 2026-12-05** (Results); its size line, 16,000 B, approved the same day |
| **F2, frontage** | Lots, buildings, pads in the ground, conflicts, `stamps`, `covers` for yards and pads | FH5–FH7, FH12, FH13's street fixture; FS2's cost kept as a budget | S–M. **Built 2026-12-05** (Results), after its gate's rows (§6.11); its size line, 22,000 B, approved the same day |
| **F3, settlements and lanes** | Settlements, density, lane starts, walks, lanes' beds and frontage | FS3 first (run 2026-12-05, Results); FH13's hill fixture, FH15; FH1–FH8 grown to lanes | M. **Built 2026-12-06** (Results), after its gate's rows; its size line, 27,500 B, approved the same day |
| **F4, the guide and the release** | `docs/api/city.md` and FH16; the agent kit; the release note | `test:agent-kit`; every headless suite | S. **Built 2026-12-06** (Results): 1.3.5, not committed, tagged or published |

Sizes as the terrain analysis's: XS under a week, S 1–3 weeks, M 1–2 months.

**The spikes** (all three run 2026-12-05, Results):

| Spike | Measures | Decides |
|---|---|---|
| **FS1, the making** | Nekobin's route as a road, resampled at 4 m, a settlement at the third stop, S11's hills as a second recipe. Per column in a worker: time, heights read, a lone `sampleHeight`'s cost, candidates. The share of lots lost to the one-round rule, against a greedy pass over whole roads offline | The caps (K9), the reach's defaults, Q5 |
| **FS2, stamps in the ground** | `makeTile` with 0, 50, 200 and 800 pads and 10 lanes a column: tile time, bounds | Whether pads need a batched stamp kind (the study's CS4, at village density) |
| **FS3, lanes** (before F3) | Walks over S11's hills: pictures from above with the ground's shading, time a lane, the share ending in fields | The walk's defaults; Q7 |

**The cut line.**
- N1.4's houses need F2. Nekobin can pose them once without Axion's generator (§11).
- N1.5's props (AX-15) need F1 and Axion's streaming of its records.
- N2's villages need F3 and Axion's generator.

### 12.2 Later slices

Each comes with a pull and a design of its own. Each reuses what F1–F3 build.

| Slice | Builds | Reuses | Pulled by |
|---|---|---|---|
| **Manhattan districts** | Districts, oriented jittered grids, blocks; `null-graph/city/draw` (instanced boxes, facades, interior mapping, Hi-Z); least-cost arterials | F2's frontage along every block's streets; F1's lattice as the grid's lines | The study's CS0, a showcase district in the site; or a city line |
| **Decks and the undercity** | Decks, spans, halls, wells, shafts | F2's lots per deck; E5's holes in the ground | A Coruscant- or Trantor-like slice |
| **POIs at city scale** | Placement by level, effects on the levels below, an index | F3's settlements: POIs along roads | A game's quests or maps |
| **The skyline at distance** | Skyline tiles through `TerrainDraw`; lights | Bounds per column | NG-37, reverse-Z |
| **A city-planet** | Cube faces as charts; landmarks at the corners | All of it | Axion's V4 |

**Deferred.** Each comes back only with a consumer that pulls it:
- corner lots facing two roads;
- lots that bend with a road;
- buildings that are not boxes;
- interiors;
- terraces stepping within a lot;
- edits in real time.

---

## 13. Where this refines the study

| The study says | This design |
|---|---|
| C2: each region's border fixed by its parent, first | Roads first. In a settlement along roads, the roads are the borders: lots read roads and the ground, never one another's outcomes, by one round over candidates (§6.6) |
| §3.1's levels: sector, district, block, parcel, building | For settlements along roads: the game's roads, settlements along them, lanes, frontage lots, buildings. The grid slice puts districts and blocks above the same frontage |
| §2.1: oriented jittered grid lines | The same lattice in one dimension, along `s` (§6.3) |
| §6: POIs placed by the level that owns them | Settlements are POIs along roads; the game's own (a station's) override generated ones (§6.8) |
| §7.1: u32 stamp ids name districts, not blocks, at planet scale | A reserved range above 2^31, named by an owner's class mod 3 and a local place: unique in every column's source with no format change, as the terrain's code asks; its design's "globally unique" relaxed to that (§6.7, Q4) |
| §8: boxes drawn by the city's own draw | Not for villages: buildings are the game's kinds, drawn by Axion. `city/draw` comes with the grid slice |
| §12: slice 1, a Manhattan district on the ground | Slice 1 is the road-following layout (the user, 2026-12-04). The Manhattan district is slice 2 and reuses its frontage |
| C8: one surface near the camera | Exact under every footprint: pads land on an f32 height, and support returns it bit for bit (§6.5) |

---

## 14. Open questions

1. **Q1, the entry.** `null-graph/city`, CPU only, calling `null-graph/terrain`'s generation and never its draw.
   `null-graph/city/draw` comes only with the grid slice. *Recommended.* This was the study's Q-C3: Axion's scatter is
   the other precedent, living in Axion. Here, roads and frontage serve any game on null-graph's terrain.
   - **Decided 2026-12-05: as recommended.** The user: "yes amend it and thats only for q2 and q1 and q10 u can accept
     recommendation and continue".
2. **Q2, a road's form.** Points at equal steps of `s`, as Axion's rail `Curve`. A column then finds any `s` in O(1),
   and `s` runs on across pieces. It is the form Nekobin's route already has. *Recommended.*
   - **Asked by the user:** "ok about q2 is it nekobinspecific and what if other game want usure different polyline!"
     It is not Nekobin's: it is the rail's form, and a piece's `step` is its own.
   - **Decided 2026-12-05, amended** (the user, as Q1). The form stays, and any polyline reaches it through
     `roadFromPolyline` (§5, §6.2): exact, one piece per segment, or resampled at a step with its deviation reported.
     s is metres along the line, so Nekobin's route (`s = −z`) passes through it too. Its test is FH17, in F1.
   - **Against (corrected):** a second form, points with an `s` each. Draft 1 said a column would read every point
     before it. It would not: the game sums `s` once, and a column finds `s` by binary search, `O(log n)`. Its real
     cost is a second form to validate and test, out of step with the rail's, for no road the helper cannot give.
3. **Q3, the buildings' records.** The layout's own `Building`, with a yaw-only pose, a kind, a seed and its lot. Shaped
   so that an E6 `Placement` follows from it, but not E6 itself. *Recommended.* **Decided 2026-12-05: as
   recommended.** The user, of Q3 and Q4: "ok yes u can proceed for q3+q4 as recommended and proceed for F2".
   - **Against:** building E6 first. That pulls its footprint transforms, which the layout does not need, since it
     makes its pads in the world's frame.
4. **Q4, the stamps' ids.** The layout's ids above 2^31, named by an owner's class mod 3 and a local place. The game's
   ids lie below 2^31, and its priorities below the layout's. *Recommended.* **Decided 2026-12-05: as recommended**
   (the user, as Q3). The terrain design's §6.5 sentence was brought to the code's rule the same day.
   - **It keeps** the terrain's code: ids "unique among the stamps of a column" (`types.ts:62`), which is all the code
     checks or reads.
   - **It relaxes** one sentence of the terrain design's §6.5, "IDs are globally unique within an immutable terrain
     revision", to that rule: unique in every column's source, and one stamp's id the same wherever it is returned. A
     u32 cannot name every pad of an unbounded world.
   - **Against:** a terrain format change to structured ids, which would re-key every tile's goldens.
5. **Q5, conflicts.** One round over candidates. *Recommended*, with FS1's measure of what it costs. **Decided
   2026-12-05: one round, with the two recipe checks** (§6.4, §10). The user, of Q5 and the caps: "yes u can accept
   recommendation for these 2 and move on to next phse!"
   - **Against:** greedy along each road, which keeps more lots but needs every lot before it.
   - **FS1 measured it** (Results, 2026-12-05). One round loses 7–10% of lots at the valley's density, and 22% dense,
     when `sideGap` is below `g` (the pad's margin, falloff and gap), since neighbours then conflict in chains. With
     `sideGap ≥ g` it loses at most 0.8%, at bends and crossings.
   - **Recommended now:** one round, with two recipe checks, `sideGap ≥ g` and `setback[0] ≥ g`. They would join §6.4
     and §10's refusals once the user decides.
6. **Q6, AX-15.** The layout's along-rules serve it: masts, fence posts and the avenue as rules on the route, streamed by
   Axion with the layout's records. *Recommended*, for Axion and Nekobin to accept. **Open.**
   - **Against:** an along-rule in Axion's scatter, on the same frame.
   - **FS1 found** that along-rules as written cannot serve the sleepers and catenary masts. Those stand on the formation,
     inside the route's width, where no prop may stand (Results).
     - **A way:** an along-rule that stands inside its own road, its offset from the centreline. It would be tested
       against other roads, reserves and buildings, but not its own road's width.
     - To decide with Q6.
7. **Q7, lanes.** A greedy walk over `h₀` with turns given as unit vectors. *Recommended*, with FS3's pictures.
   **Decided 2026-12-06: as recommended,** with FS3's three other questions: the lanes' starting values (the proposed
   rule), `caps.lanes` 1,024, and the clearance check `clearance ≥ width/2 + falloff + F`. The user: "ok for 1-4 u can
   accept recommendation and continue".
   - **Against:** least-cost paths per lane, each needing a goal and a search box.
   - **FS3:** between a lane's own two ends, a least-cost path read 3.3 times the heights and cost 0.99 of the walk's
     on average. The pictures show lanes that follow the ground.
8. **Q8, the version.** A minor release after F2 (1.4.0: a new entry), with F3 and F4 in the next. Or each phase a
   release of its own, as the terrain's requests shipped. At F3 the recommendation became one release after F4, F1–F4
   together, as 1.4.0. **Decided 2026-12-06: one release after F4, numbered 1.3.5,** the user's own number: "ok go with
   both recommendations and proceed for F4 and make it rather 1.3.5". 
9. **Q9, N1.4's houses.** Generated by F2 near the third stop, with the authored house kept as a reserve, or authored as
   now. *Recommended:* generated, so that N2's villages are the same mechanism. **Open:** Nekobin's to decide.
10. **Q10, the size line.** Measured at F1, and approved by the user, as the terrain's were. **Decided 2026-12-05: as
    recommended** (the user, as Q1).
    - **F1's line, 16,000 B min+gzip** (14,884 B measured), with the terrain's generation carried in the entry. The
      user approved both the same day, "ok yes", answering the report that asked for them. Each later phase that grows
      the entry past its line brings a new one to the user.
    - **F2's line, 22,000 B min+gzip** (20,366 B measured: the city's own code 14,858 B and the terrain's parts
      6,367 B, each alone; Results). The user approved it the same day, "ok u can proceed for F3", answering the report
      that asked for it.
11. **Q11, lanes that hold nothing.** The maps (Results, F3) show short lanes, kept at two steps, with no building on
    them: 4 of the winding's 13 near its first site, 16–64 m long. *Recommended:* a lane rule's optional `least`, in
    metres; a lane whose cut leaves it shorter is dropped. The default, `2·step`, keeps today's records. The one round
    cuts against earlier walks whole, so a dropped lane changes no other. **Against:** dropping lanes that hold no lot,
    which would make lanes wait on frontage, a second round. **Decided 2026-12-06: as recommended.** The user: "ok go
    with both recommendations and proceed for F4". The winding fixture's rule takes `least` 48 m.

---

## Results

Each step appends its own here: the numbers, the machine, the commands, the evidence paths, and what was not run.

### F0.1, spikes FS1 and FS2 (2026-12-05)

The user: "q1 and q10 u can accept recommendation and continue". The spikes are `test/spikes/city/` (its README),
scripts only: a spike-grade layout in `lib/city.js` (roads, `roadFromPolyline`, the lattice, along-rules, frontage lots,
one round and greedy, pads), the fixtures in `lib/fixtures.js`. They import the library's `dist/terrain.js` (1.3.4's
build) and read Nekobin's repository, unchanged.

**The runs.** Node 24.12.0, in a worker thread; the Ryzen 5 5600H on AC power. Earlier runs on battery are discarded.

    node test/spikes/city/fs1/run.mjs --out test/spikes/city/fs1/out/run-1
    node test/spikes/city/fs2/run.mjs --out test/spikes/city/fs2/out/run-2

Evidence: each `out/run-*/summary.md` and `results.json` (git-ignored). FS2's run-1 measured its first row before the
JIT had warmed, and is superseded by run-2, which warms first.

**The fixtures** (the recipes' numbers are the spike's, not Nekobin's policy):
- **valley:** Nekobin's one cell of 4,096 m, with its seven ground stamps. Its route, through `roadFromPolyline` at 4 m,
  42 m wide (the formation and its 7 m falloff). A 600 m crossing road at the level crossing, exact, in 2 pieces.
  Reserves for the six stations, two sheds, the level crossing and the authored house. A settlement at the third stop,
  250 m either way.
- **hills:** S11's noise layers in 1,024 m cells. An 8 km winding road given at uneven spacing (6–40 m) and a 1.4 km
  crossing road, both exact: 287 and 14 pieces. Their beds are corridors; two settlements and a reserve.
- **The village recipe:** lots of 20 m, jitter 0.3, a fifth merged; built 6% away from settlements and 80% at their core.
  Four kinds, 6–12 m wide, set back 6–10 m. Pads with a 0.75 m margin, 4 m falloff, steps of 1/16 m, and a 1 m gap.
  Fence posts every 2.5 m on both sides; on the valley an avenue every 12 m and masts every 50 m, on the hills lamps
  every 30 m.

**FS1: roadFromPolyline (§6.2).** 300 random polylines (uneven segments, hairpins), exact and resampled at 0.5, 2, 4
and 16 m:
- every claim held, with no failure: points and ends bit for bit, pieces joined bit for bit, every resampled point on
  the line within 1 µm, the deviation above a brute-force two-way distance and within `q′/2` (at worst 0.99 of it);
- a 600-point line over 22 km, resampled at 4 m, made 2 pieces that join bit for bit.

**FS1: Nekobin's route.** Its `s = −z` spans 2,284 m over 2,320 m of road. Lots given that s would stretch 1.6% on
average and 6.1% at worst on its bends. Resampled at 4 m it is one piece of 582 points, `q′` 3.993 m, at most 8.6 mm
from the 0.25 m route.

**FS1: a lone read.** h₀ by the public `sampleHeight`:

| Ground | `sampleHeight` | The noise alone | `sampleGradient` (same bits) |
|---|---|---|---|
| valley (10 octaves; four corridors of ~1,100 segments) | 45.9 µs | 17.6 µs | 61.8 µs |
| hills (13 octaves; two corridors) | 33.5 µs | 27.4 µs | 38.8 µs |

- A point read weighs every segment of every corridor. A tile's grid culls them, and so does `sampleGradient`, a grid of
  one sample, but its gradient costs more than the culling saves.
- An internal point path with the tiles' culling would give `sampleHeight`'s bits (EH7) for close to the noise's cost.

**FS1: a column, cold, in a worker** (h₀ by `sampleHeight`):

| | valley (its one column) | hills, its slowest column (−1, −4) | hills, the most of each over 15 columns |
|---|---|---|---|
| Time | 151 ms | 47 ms | 47 ms |
| Heights read | 2,260 | 1,138 | 1,138 |
| Road pieces given (`caps.roads`) | 3 | 41 | 52 |
| Their points | 586 | 82 | 104 |
| Lot candidates near (`caps.lots`) | 249 | 150 | 150 |
| Of them tested with heights | 27 | 21 | 29 |
| Prop candidates near (`caps.props`) | 2,768 | 1,111 | 1,111 |
| Kept | 19 buildings, 2,125 props | 13 buildings, 1,033 props | 19 buildings, 1,058 props |
| Reads past the column's square | 0 m | 16 m | 35 m |

- At a lone read's cost, reads are about 70–90% of a column's time. Most are the kept props' heights: 94% of the
  valley's reads, 91% of the slowest hills column's (fence posts every 2.5 m).
- At 60 km/h, three new hills columns every 61 s cost about 0.23% of a worker. With FS2's added tile cost for their
  pads, about 0.5%. The valley is made once.
- The reads stay within 35 m of a column's square, under `2·r_b` (`r_b` 20.6 m). The reach `ϱ` (§6.9) gives 544 m for the
  hills and 615 m for the valley without lanes. Most of it is `2·e` (440 and 500 m): how far sites are read, not
  heights.

**FS1: K8 on the library's own tiles.**
- **Pads:** each column's pads joined to its game stamps, `makeTile`'s finest samples under every kept footprint:
  25,346 samples in 142 tiles under 86 buildings, none off its pad's height.
  - **Seen failing:** with the valley's pads given a priority below the game's stamps, all 4,761 samples are off, by up
    to 4.64 m.
- **Props:** at all 9,856 kept props the joined ground is h₀ bit for bit. A prop keeps out of every kept building's
  `O⁺`, which holds its pad's falloff. So in F1–F2 props read h₀ alone, never the layout's own stamps (K11); only F3's
  lanes' beds can change the ground under one.

**FS1: Q5, one round against greedy, over whole roads.** Lots kept:

| Recipe | valley: one round / greedy | lost | hills: one round / greedy | lost |
|---|---|---|---|---|
| As above (`sideGap` 2 m) | 19 / 21 | 9.5% | 67 / 72 | 6.9% |
| Checked (`sideGap` 5.75 m, lots of 26 m) | 19 / 19 | 0% | 64 / 64 | 0% |
| Dense (built 85–95% everywhere) | 85 / 109 | 22.0% | 360 / 460 | 21.7% |
| Dense and checked | 123 / 123 | 0% | 484 / 488 | 0.8% |

- **Why:** a pad's reach `O⁺` grows its box by its margin, falloff and gap, `g` = 5.75 m here. Boxes keep `2·sideGap`
  apart on a straight stretch. So with `sideGap < g`, neighbours conflict along the road in chains, and one round keeps
  only the first lot of each chain that passes its own tests.
- **With `sideGap ≥ g`,** lots on a straight stretch never conflict, as an along-rule's places never do (§6.6). Only
  bends and crossings remain, and one round loses at most 0.8%. It keeps more houses than the unchecked recipe does
  even greedily: 123 against 109 on the valley, 484 against 460 on the hills.

**FS1: a second check the recipe needs.** The first recipe set houses back 4–9 m, partly below `g`. Every lot nearer its
road then put its pad's reach into the road's width, which holds the bed's falloff, and failed. On the valley that was
14 of the 32 lots its keep roll built. So `setback[0] ≥ g` belongs among the recipe's checks, beside `sideGap ≥ g`.

**FS1: props against boxes.** Tested against a building's box grown by its margin and gap, not its pad's falloff,
1.1% more props stand on the valley and 0.2% more on the hills. But a prop could then stand in a pad's falloff and
would need the joined ground. As designed, props read h₀ alone.

**FS1: AX-15 (Q6).** Nekobin's sleepers and catenary portals stand on the formation, inside the route's width. An
along-rule cannot stand there: a prop keeps out of every road's width, its own included, and its offsets start at the
road's edge. §6.3's own example, masts "3.5 m out from the formation's edge", lies in the formation's 7 m falloff, which
the width holds. Along-rules as written serve the fence posts and the avenue, not the sleepers and masts (Q6).

**FS1: Nekobin's cell.** Nekobin's valley is one cell of 4,096 m (§4), not Axion's default 1,024 m. Its halo `L/N` is
64 m and K3's limit 4,032 m; §2 and §6.9 said 16 m and 1,008 m, and now say both.

**FS2: pads and lanes in `makeTile`.** Mean ms a tile over the village, a few tiles to 24 a level; 10 lanes in both
rows below:

| Ground | Pads | Level 0 | Level 1 | Level 2 | Finest |
|---|---|---|---|---|---|
| hills (finest level 5) | 0 | 44.8 | 16.9 | 7.2 | 1.26 |
| | 50 | 63.0 (×1.41) | 22.3 (×1.32) | 8.6 (×1.19) | 1.36 (×1.08) |
| | 800 | 279.2 (×6.24) | 82.5 (×4.89) | 26.5 (×3.67) | 2.15 (×1.71) |
| valley (finest level 7) | 0 | 96.9 | 45.5 | 37.0 | 4.90 |
| | 50 | 109.5 (×1.13) | 50.1 (×1.10) | 40.8 (×1.10) | 5.30 (×1.08) |
| | 800 | 327.6 (×3.38) | 118.0 (×2.59) | 102.2 (×2.76) | 5.01 (×1.02) |

- **Pads cost the coarse tiles, not the fine ones.** A tile culls stamps by its own box, not per sample, so every
  sample of a coarse tile weighs every pad in it.
- **At village density** (50 a column; §8 estimated 40), a hills column's coarse tiles (levels 0–2), each made once,
  cost about 55 ms more without lanes and 62 ms with them. Each finer tile over the village costs 0.1–0.4 ms more.
  Ratios mislead on cheap ground: without lanes the hills' level 0 shows ×2.5, yet that is 14 ms.
- **At a town's density** (800 a column), pads add 0.8–1.0 s to a column's coarse tiles (the hills' levels 0–2, the
  valley's 0–3). A level-0 tile alone takes 243–328 ms.
- **`columnBounds`** takes under 1.5 ms, and pads within the ground's range leave it unchanged.

**What this settles, and what it leaves to the user** (F0.1's exit):
- **Pads need no batched stamp kind at village density.** For a town (the grid slice), the first remedy would be inside
  `makeTile`: each stamp weighed only at the samples its extent meets. That gives the same bits with no format change,
  and comes before any new kind. CS4 stays open for the grid slice.
- **Q5:** one round, with `sideGap ≥ g` and `setback[0] ≥ g` checked (`g` = margin + falloff + gap). Its measured price
  is then at most 0.8%. **Decided 2026-12-05 as recommended** (§14).
- **The caps:** defaults, per column, **decided 2026-12-05 as proposed** (K9, `LayoutCaps`). The densest column
  measured is Nekobin's valley, one cell of 4,096 m:

  | Cap | Default | The most a column was given |
  |---|---|---|
  | `roads`, counted in points, not pieces | 65,536 | 586 (the valley: its route resampled at 4 m, and its crossing) |
  | `lots` (candidates) | 4,096 | 249 (the valley; at most 150 in a hills column) |
  | `props` (candidates) | 32,768 | 2,768 (the valley; at most 1,111 in a hills column) |
  | `settlements` | 256 | 1 in the valley, 2 in all the hills |
  | `lanes` | 1,024, for FS3 to confirm before F3 | — |

  - **Roads in points.** K9 counts road pieces, but a piece may hold 4,096 points, so 4,096 pieces could carry
    16.8 million. Points measure the distance tests' work, so K9 and `LayoutCaps` now count them.
    - Nekobin's whole route at its own resolution (9,137 points) fits either way: about 18,300 points given exactly,
      two a piece, or about 9,300 resampled at 0.25 m.
  - **Each default is at least 11 times the most measured,** so only a runaway recipe reaches one. A game raises them in
    its recipe.
- **The reach:** `ϱ` as computed (§6.9). It bounds what the sources give, and costs no reads past 35 m.
- **h₀ in F1:** the public `sampleHeight` is within budget. An internal point path with the tiles' culling is an option
  for later, not needed now.
- **Not run:** FS3 (lanes, before F3); Chrome and the other engines (FS1 and FS2 time V8 in Node, and K1's engine
  agreement is FH2's, at F1); an exact `r_b` (the spike's carries a margin for gates on bends).

### F1, roads and along-rules (2026-12-05)

The user, deciding the caps and Q5: "yes u can accept recommendation for these 2 and move on to next phse!" F1 began
with the schema gate (§6.11), closed before any code.

**Built:** `null-graph/city`, in `src/extras/city/` (types, hash, road, lattice, validate, layout, index), and its
`./city` entry in `build.js` and `package.json`:
- `roadFromPolyline`, `checkRoad` and `checkLayoutRecipe`, with §10's refusals;
- `Layout`: `cell` (the along-rules' props), `stamps` (none until F2's pads), `covers` (roads and props), `bounds`,
  `cellMayHoldLayout`, `reach` and `stats`; the caps, roads counted in points.

**Tests:** `npm run test:city` (`test/city.test.mjs`; fixtures in `test/fixtures/city-fixtures.mjs`, goldens in
`test/fixtures/city-goldens.json`). All 9 pass:

| Test | What ran |
|---|---|
| FH1 | Two fixtures over 24 columns, near 0, at ±(2^31 ± 1), ±2^40, ±2^62 and the ends of i64: 22,622 and 4,659 props, their bounds and 256 covers answers a column, equal to the goldens |
| FH3 | The 48 columns in three random orders, split over two workers, with caches of 1, 3 and 64 |
| FH4 | A 7 × 7 block of each fixture: 7,065 and 1,065 props, each emitted once, inside its owner; the same bytes from a fresh layout per column and from one walking back with a cache of 1; 5 props near a border seen by the neighbour's `covers` |
| FH8 | Every prop's extent inside `bounds`; `cellMayHoldLayout` true at each, false above the bounds and where no road is given; no candidate made for either |
| FH9 | The terrain's forbidden-name scan, and the terrain's draw, over the entry's source |
| FH10 | The entry alone carries the terrain's point functions and bounds, not its tiles, surface query, draw or any GPU code; an app importing neither carries none of it; the size line (below) |
| FH11 | Both caps, a game stamp at the layout's priority and one in its ids, a band on a missing field, the recipe's and the roads' refusals: each by name, the caps before any read |
| FH14 | 7,236 breakpoints and one ulp either side, against an independent MurmurHash3 and the lattice's formula; 344 bollards where the formula, the frame and the offset put them, bit for bit |
| FH17 | 1,000 random polylines, exact and resampled at 0.5, 2, 4 and 16 m (worst deviation 0.993 of `q′/2`); a 23.4 km line resampled at 4, 2 and 1 m, in 2, 3 and 6 pieces joined bit for bit |

**Seen failing:** `node test/city-mutants.mjs`. Each mutant broke one rule, and its test failed:

| Test | Mutant |
|---|---|
| FH1 | a tag changed |
| FH3 | the cache keyed by x alone: a cell leaking into another column |
| FH4 | every kept prop near a column emitted, not only its own |
| FH8 | bounds without the tallest prop |
| FH9 | a `Math.sin` in the source |
| FH11 | the props cap not checked |
| FH14 | the index correction removed |
| FH17 | each resampled piece's `from` taken from the line's start, not the piece before (the design's mutant; it shows only from three pieces on, so FH17 gained the 2 m and 1 m resamples) |

FH10 failed first at a guessed 12,000 B line.

**FH2:** `node test/terrain-engines.mjs --suite city` (`npm run test:terrain:engines -- --suite city`). The terrain's
runner grew a suite and kept its own: the same bundle, hosts and judging, against the city's goldens. Every run's
hashes equal them, two repetitions each:

| Run | Engine | Warm, 48 columns |
|---|---|---|
| node | Node 24.12.0, V8 13.6 | 1,034 ms |
| node-jitless | the same, `--jitless` | 9,413 ms |
| chrome | Chrome 158, headless | 825 ms |
| chrome-jitless | the same, `--js-flags=--jitless` | 12,185 ms |
| edge | Edge 158, headless | 960 ms |
| sm | the SpiderMonkey shell of Firefox 161.0 | 947 ms |
| sm-interp | the same, its interpreter alone | 26,775 ms |
| bun | Bun 1.4.5 (JavaScriptCore) | 1,111 ms |
| bun-nojit | the same, `BUN_JSC_useJIT=0` | 11,763 ms |

Firefox is not installed; its engine ran as the shell, as in the terrain's EH2. The evidence is in
`test/out/city-engines/f1-all/` (git-ignored). The terrain's EH2 still passes in Node with the runner grown.

**The size line (the user's, Q10):** 14,884 B min+gzip alone, measured by FH10. Of it, the city's own code is 9,385 B
and the terrain's point functions and bounds 6,408 B, each measured alone. Proposed: **16,000 B**, about 7.5% above,
as the terrain's lines were set.
- An app importing both `null-graph/terrain` and `null-graph/city` carries the terrain's generation twice, as the draw
  entry carries the terrain's checks.
- Importing `null-graph/terrain` as an external instead would share one copy. That is a build choice, for the user.

**Cost** (Node 24, AC power; `Layout.cell` alone, a fresh layout a pass, the best of three after a warm-up pass):
- **The winding fixture:** 18–53 ms a column (median 38 ms) for 590–1,343 props, reading 603–1,371 heights.
- **The street:** at most 3.4 ms a column.
- **The engines:** the warm time of all 48 columns, FH1's answers included, is in FH2's table.

**Where F1 settles what the design left open** (each in §6.11):
- **Places on both sides:** one lattice a road and rule, both sides at each `c_k`, as §6.3 reads.
- **The spacing check:** gains 1 mm, against rounding.
- **Owners outside i64:** a place owned by a column outside the signed 64-bit range is no candidate. The fixtures'
  site at the end of i64 needed it: a read there would have refused the column.
- **`covers` and `bounds`:** for F1's records only, roads and props.
- **Later phases:** frontage, settlements and lanes are refused until F2 and F3.
- **Fields:** a game field may not shadow the layout's own names, and must give a finite number.
- **Reserves:** disc, rect or corridor; an image is refused.
- **Candidates:** the cap counts those within `2·r_p` of the column. The layout evaluates out to `3·r_p`, so that
  `covers` sees a neighbour's prop near its border from its own keep of it.

**Not done** (from F1's exit):
- **FH4's `makeTile`** over the joined stamps: F1 has no stamps. It runs at F2, with the pads.
- **FH11's stamp reach:** no layout stamps until F2 and F3.
- **FH17's Nekobin route:** the library's test reads no other repository. FS1's spike checked the route (8.6 mm).
- **The size line's approval:** the user's.

### F2, frontage (2026-12-05)

The user, deciding Q3 and Q4: "ok yes u can proceed for q3+q4 as recommended and proceed for F2". Its "ok yes"
answered F1's report, which had asked for F1's size line, so it is read as approving that line, 16,000 B, with the
terrain's generation carried in the entry (§14, Q10). F2 began with its gate's rows (§6.11), closed before any code.

**Built,** in `src/extras/city/`:
- `geometry.ts`, rectangles: a point's distance, the separating axes, a segment as a rectangle, a shape grown by `ρ`;
- `layout.ts`:
  - lots, their kinds, boxes, doors, gates and approaches;
  - their own tests, then one round of conflicts over buildings;
  - props tested against the kept buildings, a second round;
  - pads: their heights, the refusals at 2^17 m, their ids (Q4);
  - `stamps(κ)`, `covers` for pads, yards and approaches, `bounds` with frontage, and `caps.lots`;
- `validate.ts`: §6.11's F2 checks, and the reach with `4·r_p`;
- `hash.ts`: the six `F` tags.

**Tests:** `npm run test:city` runs `test/city.test.mjs` and the new `test/city-frontage.test.mjs`.
- **The fixtures:** both gained frontage. The winding road has farmsteads of three kinds, whose pads may cut and fill
  30 m. The street has row houses on merged lots, their pads cut 0.5 m into a plateau below the game's stamp.
- **`test/fixtures/city-shapes.mjs`** holds the tests' own geometry: polygon clipping, distances, each building's shapes
  rebuilt from its record, and the random fixtures.

All 14 pass at the proposed size line (below):

| Test | What ran |
|---|---|
| FH1 | As F1's, the goldens now holding buildings and the stamps each column is served: the winding 322 buildings, 340 stamps and 22,091 props; the street 1,556 buildings, 1,674 stamps and 3,787 props |
| FH3 | As F1's, over the new goldens |
| FH4 | Three fixtures, each over a 7 × 7 block. The third, the halo fixture, has 64 m cells and thin, deep houses (8 × 114 m) at the largest falloff the check accepts (1.329 m), so its pads reach just short of `L − L/N` past their column. Checked: every building and prop once, inside its owner; the same bytes fresh and walked back; `covers` 4 at each pad, and at its corners from a neighbour (197 probes in the halo fixture); each inner column's stamps exactly the pads reaching it, against a brute force over owners two columns out, with the same data wherever served (18 halo pads across a border, 10 at a corner); `makeTile` over all 49 columns with the joined stamps, no id refused |
| FH5 | 1,000 random fixtures of 64 m cells: crossing roads, sharp bends, road ends, reserves, merged lots, and in some doors at the front's edge and approaches wider than twice the side gap. 15,194 buildings (2,128 on merged lots) and 201,905 props; every pair of reaches and approaches clipped, and each against every road's width and reserve. Then the entry's separating axes against clipping, on 161,930 random rectangle pairs |
| FH6 | The street's 1,556 footprints: 378,812 finest samples (734 tiles), support at each and at 155,600 points, all their pad's `y`. The winding at the least margin the check accepts, 0.7081 m: 322 footprints, 868,024 samples, 32,200 points. Every prop of both (3,787 and 22,094): its `y` the final ground at its point |
| FH7 | 5,104 gates within 1 µm of their road's edge, at `s_c − ς·door` by the test's own interpolation; on the street and the driveways, in front of their doors. Every approach clear of other reaches, approaches, props and reserves. The driveways fixture is a straight street whose approaches would reach the next lot's reach by about 1 m |
| FH8 | Buildings and props inside `bounds`; the terrain's `columnBounds` over the joined stamps inside too. Both fixtures again without frontage, for F1's bounds |
| FH9 | As F1's |
| FH10 | As F1's; the size line (below) |
| FH11 | F2's refusals by name: an id, a step, a margin, a reach of 607 m, a kind out of range, `sideGap`, `setback[0]`, a door past its front, `caps.lots` above 2^27, a band on a missing field, the lots cap before any read, a pad at 199,999 m, ground at 140,000 m under a pad. K3's limit at its boundary: a pad reaching 1 mm short of `L − L/N`, by the test's own reckoning, accepted, and 1 mm past it refused |
| FH12 | A 9 × 9 field of 64 m cells: an arc of 2 km radius whose inner side is one chain of conflicts, a straight road, a game stamp. The road moved 3 m: 54 columns farther than `ϱ` unchanged, 9 nearer changed. The stamp raised: 69 and 1. A reserve over the chain's first building: 75 and 1 |
| FH13 | Both fixtures through the one adapter: buildings of every kind on both sides, pads served, props. The declarations name none of the user's games or apps |
| FH14, FH17 | As F1's |

**Seen failing:** `node test/city-mutants.mjs` runs F1's eight and F2's 18. Each broke one rule, and its test failed.
F2's:

| Test | Mutant |
|---|---|
| FH1 | a frontage tag changed |
| FH4 | every kept building near a column emitted, not only its own |
| FH4 | K3's limit at `L`, not `L − L/N`: the halo fixture's pads then reach a column two out, and it is served fewer stamps than reach it |
| FH4 | `stamps(κ)` against the column's square, its halo forgotten |
| FH5 | a projection cut short in the separating axes |
| FH5 | a separating axis dropped, in the source (caught by the axes against clipping) |
| FH5 | a second round of conflicts: a lot whose blocker fell admitted again |
| FH5 | props not tested against the kept buildings |
| FH6 | the pad margin at `s_K + 1 mm`, not `√2·s_K + 1 mm` |
| FH6 | pads below the game's stamps |
| FH6 | props tested against the bare boxes, not their reaches |
| FH7 | the gate at the lot's middle, not in front of its door |
| FH7 | approaches left out of the conflicts |
| FH8 | bounds without the buildings' height |
| FH11 | the lots cap not checked |
| FH11 | K3's limit at `L`, not `L − L/N`, at its boundary |
| FH12 | a greedy keep along the road, its candidates unculled |
| FH13 | a game named in a declaration |

F1's FH8 mutant (bounds without the tallest prop) now runs on both fixtures without frontage.

**FH2:** `node test/terrain-engines.mjs --suite city`. Every run's hashes equal the new goldens, two repetitions each:

| Run | Engine | Warm, 48 columns |
|---|---|---|
| node | Node 24.12.0, V8 13.6 | 2,219 ms |
| node-jitless | the same, `--jitless` | 20,498 ms |
| chrome | Chrome 158, headless | 1,857 ms |
| chrome-jitless | the same, `--js-flags=--jitless` | 25,180 ms |
| edge | Edge 158, headless | 2,399 ms |
| sm | the SpiderMonkey shell of Firefox 161.0 | 2,177 ms |
| sm-interp | the same, its interpreter alone | 60,248 ms |
| bun | Bun 1.4.5 (JavaScriptCore) | 2,575 ms |
| bun-nojit | the same, `BUN_JSC_useJIT=0` | 25,240 ms |

Firefox is not installed, as at F1. The evidence is in `test/out/city-engines/f2-all/` (git-ignored).

**The size line (the user's, Q10):** 20,366 B min+gzip alone, measured by FH10, above F1's approved 16,000 B. Of it,
the city's own code is 14,858 B (9,385 B at F1) and the terrain's parts 6,367 B, each measured alone. The growth is
the city's own: frontage, its checks, and their messages. Proposed: **22,000 B**, about 8% above, as F1's line was
set. **Approved by the user the same day:** "ok u can proceed for F3", answering the report that asked for it.

**Cost** (Node 24, AC power):
- **`Layout.cell`** (a fresh layout a pass, the best of three after a warm-up):
  - **The winding fixture:** 19.6–60.6 ms a column (median 47.7 ms), with 3–22 buildings, 567–1,314 props and
    632–1,469 heights read. F1 took 18–53 ms. The slowest column sits at the top of §8's estimate, 15–60 ms.
  - **The street:** at most 6.4 ms.
- **Pads in `makeTile`, against FS2's budget** (each tile the pads meet, up to 24 a level, its best of three after a
  warm-up, the mean over the level):
  - **The winding fixture's hills,** FS2's ground, at the three columns most pads reach (20–22): level 0 +3.4–4.5 ms,
    a level-1 tile +1.1–2.0 ms, a level-2 tile +0.7 ms, finer tiles +0.1–0.6 ms. Over a column's coarse tiles, about
    14–15 ms. FS2 measured about 55 ms at 50 pads, so F2's pads cost less a pad than FS2's.
  - **The street,** flat, at 155–157 pads a column: level 0 +8.0–8.7 ms, a level-1 tile +2.9 ms, a level-2 tile
    +1.0 ms, about 32 ms over a column's coarse tiles.
  - So FS2's budget holds, and no batched stamp kind is needed at these densities (§12, FS2).

**Where F2 settles what the design left open** (each in §6 or §6.11):
- **The pad's `+ 0`:** `Math.round` gives `−0` just below 0, and the ground's flatten gives 0 there, so `y` takes
  `+ 0` (§6.5, and the gate's row).
- **Props on the final ground:** a kept prop stands outside every kept reach, so no pad reaches it. FH6 now checks each
  (§6.7).
- **`bounds`:** the column's own ground and the road pieces given it, widened by `drop`, `rise` and half a step. The
  pads' clamp makes the ground of the columns around it unnecessary (§6.9).
- **The mutants of §9, as built:**
  - **K3's limit** shows in FH4 only when a pad two columns out stands within `L/N` of its owner's edge. The halo
    fixture has one, so FH4 fails on the mutant, but by its pads' placement. FH11 also tests the limit at its
    boundary, which needs none, and fails on it too.
  - **FH5's second round** is a lot whose blocker fell, admitted again. Along a chain of four, the third and fourth
    then overlap. A dropped separating axis only adds conflicts, so FH5 catches it through the axes against clipping;
    a projection cut short loses conflicts, and the brute force sees the overlaps.
  - **FH6's pad below a lane's** is below the game's stamps until F3 brings lanes.
  - **FH7's approaches:** an approach meets another lot's reach only where it is wider than about twice the side gap,
    with its door near the front's edge. The random fixtures never met that, and the mutant survived. They gained such
    rules and then met it 3 times in 200, so FH7 also gained the driveways fixture: no overlap kept, and 21 under the
    mutant.
  - **FH12's greedy pass** also drops the candidates' culls. Culled at `E_B`, a greedy pass reads no farther than the
    one round, and FH12 could not see it.
- **FH8 without frontage:** both fixtures have frontage now, so F1's bounds would have gone untested; FH8 runs both
  without it too.
- **FH13's guard** looks for the user's games and apps. It found "Axion's rail Curve" in a declaration's comment; the
  comment now reads "s from one point to the next, > 0", and the provenance stays in `road.ts` and §6.2.

**Not done** (from F2's exit):
- **F3's parts:** FH13's hill fixture with settlements and lanes; FH15; lanes in FH5–FH8.
- **Commits:** nothing committed.

### FS3, lanes (2026-12-05)

The user, approving F2's size line, began F3: "ok u can proceed for F3". As §12 orders, F3 began with its spike, FS3.

**What ran:** `test/spikes/city/fs3/`, over S11's hills (`lib/fixtures.js`).
- **Ground and roads:** the winding road (8,032 m) and its crossing (1,432 m), with their beds among the game's stamps.
  h₀ is read by the public `sampleHeight`, 33–43 µs a read (FS1 measured 33.5 µs).
- **Settlements:** the fixture's two sites (s 1,500 and 4,300) and one generated rule on both roads' kinds (spacing
  1,800 m, keep 0.6, half-lengths 150–250 m). It placed three more: at s 762 and 2,993 on the winding road, and s 1,034
  on the crossing.
- **Lanes:** started by density, walked over h₀ as §6.8 has it, and cut in one round, under fourteen lane rules: §8's
  numbers as a draft, and changes to it.
- **Spike code:** `lib/lanes.js` (settlements, density, starts, the walk, the cut, beds, and an A* for Q7), and
  `fs3/` (the measure, run in a worker, and the pictures).
- **Output:** `fs3/out/run-4`, git-ignored. Runs 1–3 were the way there.
- **Timing:** Node 24, on AC power. The slowest column varied up to twice between runs; medians stayed within 15%.

**The rules.** The draft: spacing 50 m, jitter 0.6, keep 0.9, both sides, width 4, falloff 3, step 8, length 300,
turns 2 of 10°, spread 0.4, slope 0.15, cost (slope 8, turn 0.05, away 0.4), clearance 9. Over both roads whole:

| Rule | Changed from the draft | Kept (walks) | Metres kept: mean | Reads a lane: mean | ms a lane: median | Ends: length, blocked, a road, a kept lane, a field | Under 40 m | Alongside | Least gap between beds |
|---|---|---|---|---|---|---|---|---|---|
| draft | §8's numbers: spacing 50, clearance 9, spread 0.4, cost (8, 0.05, 0.4) | 47 (57) | 192 | 104 | 4.67 | 47%, 19%, 4%, 28%, 2% | 9% | 29% | 1.09 m |
| straight | no turns | 44 (57) | 141 | 17 | 0.60 | 16%, 66%, 5%, 14%, 0% | 11% | 17% | 1.17 m |
| gentle | turns 1 of 10°, spread 0.5 | 44 (57) | 197 | 63 | 2.67 | 48%, 32%, 7%, 14%, 0% | 7% | 18% | 1.34 m |
| winding | turns 3 of 15°, spread 0.2, cost (12, 0.03, 0.2) | 47 (57) | 193 | 163 | 6.12 | 43%, 15%, 11%, 32%, 0% | 6% | 31% | 1.00 m |
| level | slope 0.08 | 32 (57) | 149 | 58 | 0.87 | 28%, 56%, 3%, 13%, 0% | 16% | 28% | 1.18 m |
| step 4 | step 4 | 46 (57) | 188 | 190 | 6.69 | 41%, 28%, 7%, 24%, 0% | 4% | 28% | 1.01 m |
| step 16 | step 16 | 47 (57) | 191 | 59 | 2.54 | 43%, 23%, 6%, 26%, 2% | 2% | 22% | 1.04 m |
| dense | spacing 25, keep 1 | 91 (116) | 151 | 114 | 4.89 | 32%, 15%, 3%, 42%, 8% | 21% | 41% | 1.22 m |
| fine turns | turns 3 of 5° | 45 (57) | 194 | 149 | 6.07 | 42%, 24%, 4%, 27%, 2% | 4% | 25% | 1.37 m |
| clearance 7 | clearance 7, the least §6.8's check accepts | 48 (57) | 190 | 105 | 4.14 | 46%, 21%, 6%, 27%, 0% | 10% | 30% | −0.79 m |
| spacing 100 | spacing 100 | 26 (28) | 208 | 116 | 5.64 | 50%, 23%, 8%, 19%, 0% | 8% | 6% | 1.05 m |
| **proposed** | spacing 100, clearance 12, spread 0.5, cost (8, 0.1, 0.5) | 25 (28) | 195 | 113 | 5.31 | 40%, 28%, 8%, 24%, 0% | 4% | 7% | 4.03 m |
| squared | `cost.slope·grade²`, cost (35, 0.1, 0.5) | 48 (57) | 187 | 112 | 5.00 | 33%, 33%, 6%, 23%, 4% | 6% | 32% | 1.17 m |
| squared spaced | squared, spacing 100, clearance 12 | 26 (28) | 194 | 122 | 5.39 | 35%, 35%, 12%, 19%, 0% | 4% | 5% | 4.24 m |

- **Ends:** "a road" counts its own road, another road and a reserve. "A field": cut by an earlier walk where that
  lane is not (§6.8).
- **Under 40 m:** kept lanes that short. **Alongside:** the share of kept lanes' points, past their first 25 m, within
  25 m of another kept lane.

**What the pictures show.** `sheet.png` holds the draft and the proposed rule at the settlement at s 762, and the
proposed rule at the site at s 1,500 and on the crossing:
- **The walk follows the ground.** A lane leaves its road along the normal, bends along the contours on a slope and
  goes round a hill. It ends after 300 m, or where the ground is too steep for it. With no turns, two thirds stop at
  the grade limit.
- **Close starts comb.** Starts near each other read the same ground and take the same way, so their lanes run side
  by side, `clearance + width/2` apart, as far as the ground leads them. On a bend's inside the starts' normals
  converge, and the later lanes stop within a few steps, as stubs.
  - The draft runs 29% of its lane length within 25 m of another lane, and keeps 9% of its lanes under 40 m.
  - Spacing 100 alone brings these to 6% and 8%; the proposed rule to 7% and 4%.
- **A squared grade** (`cost.slope·grade²`, weighed so a 10% slope turns a lane about 45°) gives straight lanes with
  kinks, a third of them blocked. §6.8's linear grade gives curves, and stays.
- **Turns and steps:**
  - Turns 3 of 15° with spread 0.2 zigzag, and run lanes along their road.
  - Turns 3 of 5° look like 2 of 10°, at 6.6 reads a step rather than 4.5.
  - Steps of 16 m look the same on these hills at half the reads; steps of 4 m read twice as many.

**The share ending in a field** (the price of one round, §6.8): 1 lane in 47 (2%) under the draft, none under the
proposed rule, and 7 in 91 (8%) at the stress density (spacing 25, keep 1).

**Time a lane** (the proposed rule): median 5.3 ms (p90 6.5, at most 7.1), reading 113 heights on average and 186 at
most, 4.7 a step. At FS1's 33.5 µs a read, reads are about 90% of it. The one-round cut of all 28 walks took 0.6 ms.

**A column alone, cold:** the starts within `3·ℓ + c` of its square (927 m under the proposed rule), walked and cut,
over 16 columns.

| Rule | Most places | Most walks | Most ms | Mean ms | Most reads | Own lanes, the same as over the whole roads |
|---|---|---|---|---|---|---|
| draft | 50 | 36 | 140 | 74 | 4,044 | 189 of 189 |
| dense | 100 | 72 | 367 | 164 | 9,652 | 398 of 398 |
| **proposed** | 22 | 17 | 86 | 42 | 2,182 | 98 of 98 |

- **Against §8:** it estimated about 50 lanes and 10,000 heights at its density. The proposed rule walks at most 17
  lanes and reads 2,182 heights.
- **Against F2:** FS1 measured 47 ms for a hills column without lanes, so lanes about double a cold column.
- **In a stream,** each lane is walked about once if F3 keeps walks between columns, as §8 assumed: 25 lanes over the
  hills' 16 columns.
- **A column's own lanes** (starting within `ℓ` of its square) come out the same, bit for bit, from its own window as
  from the whole roads, under every rule. So the lanes' `3·ℓ + c` holds (§6.9), and FH15 has its reference.

**Q7: a least-cost path between each lane's own ends.** A* on a grid at the lane's step: 16 moves, a move costing its
length × (1 + `cost.slope`·grade), the slope limit kept. It was given the walk's own end as its goal, in the two ends'
box grown by 64 m:
- **Reads and time:** it read 3.3 times the heights (410 against 126) and took 3.6 times as long (16.2 against
  4.5 ms).
- **Cost:** its paths cost 0.99 of the walk's on average (0.86 to 1.16: the grid's 16 directions lengthen some).
- **The picture:** in `road1-gen-762-q7.png` the paths lie on or beside the walks.
- So between its own two ends the walk is about as good as a least-cost path, without the goal and the box that a
  lane does not have.

**§6.8's clearance check falls short.** §6.8 checks `clearance ≥ width + falloff` "so their beds never touch".
- **Why:** a later lane keeps its centreline only `clearance + width_b/2` from an earlier walk, and each bed reaches
  `width/2 + falloff` from its own centreline. So the beds stay apart only when
  `clearance ≥ width_a/2 + falloff_a + falloff_b`. That is more than `width + falloff` whenever a falloff exceeds
  half a width.
- **Measured:** at width 4 and falloff 3, clearance 7 passes the check, and two beds overlapped by 0.79 m. At 9 and 12
  they kept 1.09 and 4.03 m apart. Each is about `clearance − width/2 − 2·falloff`.
- **Against roads it holds:** a road's width includes its bed (§6.8), so `clearance ≥ width/2 + falloff` is enough
  there.
- **The fix:** `clearance ≥ width/2 + falloff + F`, with `F` the largest falloff among the recipe's lane rules. For
  one rule that is `width/2 + 2·falloff`.

**What this settles, and what it leaves to the user** (FS3's exit):
- **Q7:** the greedy walk, as recommended. **The user's to decide.**
- **The lanes' starting values.** `LaneRule`'s fields stay required, as frontage's are. The docs and FH13's hill
  fixture start from the proposed rule. **The user's to approve.**

  | Field | Value | Field | Value |
  |---|---|---|---|
  | `spacing` | 100 m | `step` | 8 m (16 m on gentle ground, for half the reads) |
  | `jitter` | 0.6 | `length` | 300 m |
  | `keep` | 0.9 | `turn` | 10°: `[0.984807753012208, 0.17364817766693033]` |
  | `sides` | 0 | `turns` | 2 |
  | `width` | 4 m | `spread` | 0.5 |
  | `falloff` | 3 m | `slope` | 0.15 |
  | `clearance` | 12 m | `cost` | slope 8, turn 0.1, away 0.5 |

- **`caps.lanes`:** 1,024, counting the starts a column walks: those kept by `keep·D_ℓ` within `3·ℓ + c` of it.
  That is 14 times the most measured, 72 at the stress density (17 under the proposed rule). **The user's to confirm.**
- **The clearance check:** the fix above. If approved, §5's comment, §6.8 and F3's gate rows change. **The user's to
  approve.**
- **Settled without a question:**
  - §6.8's linear grade stays.
  - An earlier lane cuts a later one only if its own uncut walk took at least two steps: own(c′) of §6.6.
  - F3 keeps walks between columns, so a stream walks each lane about once (§8).

**Not done** (FS3's exit): F3's gate rows and code wait on the user's four answers above. Nothing committed.

**Decided 2026-12-06,** all four as recommended: "ok for 1-4 u can accept recommendation and continue". F3's gate rows
closed the same day, then its code (Results, F3).

### F3, settlements and lanes (2026-12-06)

The user decided Q7, the lanes' starting values, `caps.lanes` and the clearance check, all as recommended: "ok for 1-4
u can accept recommendation and continue". F3's gate rows (§6.11) closed before any code; then it was built.

**Built,** in `src/extras/city/`:
- `hash.ts`: the five tags `SBRK`, `SKEP`, `SEXT`, `LBRK`, `LKEP`; a lane's road words.
- `geometry.ts`: two segments' distance².
- `validate.ts`: §6.11's F3 checks (settlements, lane rules, the corrected clearance check, the bed's reach against
  `L − L/N`), the caps, and the reach with `3e` and `W`.
- `layout.ts`:
  - **Settlements:** sites, generated places suppressed by sites, and density.
  - **Lanes:** starts by density, the greedy walk with its stops, the one-round cut against earlier walks whole, and
    smoothed heights. Walks are cached between columns.
  - **Lanes as roads:** frontage and along-rules on them; their beds and paints served before the pads; `covers` on
    them; `bounds`' F3 row; `caps.settlements` and `caps.lanes`.

**Tests:** `npm run test:city` now also runs `test/city-lanes.test.mjs`. All 15 pass at the proposed size line
(below):

| Test | What ran |
|---|---|
| FH1 | The goldens now hold settlements and lanes: on the winding, 509 buildings, 645 stamps, 23,562 props and 45 lanes over 24 columns |
| FH3 | As before, over the new goldens |
| FH4 | Lanes once each, inside their owner; `covers` 2 at lane points; their beds served alike wherever computed. The winding's 7 × 7 block holds 13 lanes |
| FH5 | 1,000 random fixtures, the odd ones with settlements, a lane rule and sites: 14,364 buildings (977 on lanes), 269,010 props, 8,226 lanes. Half the lane rules at the least clearance the entry's check accepts, found by bisection. No reach meets another, a road or a reserve |
| FH6 | 877 lane points on their beds, bit for bit; the winding's 510 footprints and 23,564 props on the final ground |
| FH7 | 1,790 lanes' starts on their origin road's edge within 1 µm, along a segment's normal; 316 gates on lanes |
| FH8 | Lanes' points inside `bounds`. Both fixtures without frontage, settlements or lanes, for F1's row; the winding with lanes and no frontage, for F3's row alone. **The hollow:** lanes walk in a cut 200 m deep that ends 0.1 m short of the next column's halo, so that column is not served the cut. 4 of their beds reach it, and its bounds hold them |
| FH9, FH10, FH14, FH17 | As before; FH10 at the proposed line |
| FH11 | F3's refusals by name: a lane wider than `maxRoadWidth`, a step, a turn, a clearance below the corrected check (with and without a second rule's falloff), a bed's reach 1 mm past `L − L/N`, a site's extent, both caps before any walk |
| FH12 | As F2's, plus a lanes field of 60 × 3 columns with 115 lanes: a site moved 20 m (150 columns farther than `ϱ`, 293 m, unchanged; 7 nearer changed), a hill raised under the lanes (147 and 6) |
| FH13 | The winding: 45 lanes, 153 buildings and 1,757 props on them, 108 beds and paints served. The street: none, from the same adapter |
| FH15 | **New:** a slow reference written from the gate's rows, over whole roads, with its own hash, settlements, starts, walk, stops and cut. 121 fixtures (the winding at a site, 100 random, 20 with a zero cost so every heading ties): 4,258 walks, 2,088 lanes kept, 195 cut by an earlier walk (30 of them in a field), 19,211 points. Every one equals the reference bit for bit, and no other lane appears. Then K10 on the kept lanes: none within its clearance of an earlier lane, nor of a road past its start |

**Seen failing:** `node test/city-mutants.mjs` runs 40 mutants (F1's 8, F2's 18, F3's 14). Each fails its test. F3's:

| Test | Mutant |
|---|---|
| FH1 | a lane tag changed |
| FH4 | every kept lane near a column emitted, not only its own |
| FH5 | draft 1's clearance check, `width + falloff`: two beds can meet |
| FH6 | a lane's road width without its bed's falloff: props stand on its bed |
| FH7 | a lane started on its road's centreline |
| FH8 | bounds reading the column's own ground for its lanes, without the ring their starts lie in |
| FH11 | the lanes cap not checked; the settlements cap not checked; draft 1's clearance check |
| FH15 | lanes cut against earlier lanes' cut lengths, not their whole walks; a tie to the higher turn; the origin road never a stop; heights unsmoothed; walks cached without the side |

Two survived their first run:
- **FH8's ring:** in every earlier fixture the climb margin, `slope·length`, already covered what the ring is for.
  The hollow fixture was added for it.
- **FH15's tie:** with real costs, two headings never tie exactly. The tie cases were added for it.

F2's two K3 mutants were re-aimed: F3's bed check repeats their line.

**FH2:** `node test/terrain-engines.mjs --suite city`. Every run's hashes equal the new goldens, two repetitions each:

| Run | Engine | Warm, 48 columns |
|---|---|---|
| node | Node 24.12.0, V8 13.6 | 8,271 ms |
| node-jitless | the same, `--jitless` | 34,952 ms |
| chrome | Chrome 158, headless | 4,890 ms |
| chrome-jitless | the same, `--js-flags=--jitless` | 40,272 ms |
| edge | Edge 158, headless | 4,830 ms |
| sm | the SpiderMonkey shell of Firefox 161.0 | 3,956 ms |
| sm-interp | the same, its interpreter alone | 102,489 ms |
| bun | Bun 1.4.5 (JavaScriptCore) | 4,464 ms |
| bun-nojit | the same, `BUN_JSC_useJIT=0` | 36,543 ms |

Firefox is not installed, as before. The evidence is in `test/out/city-engines/2026-12-06T05-56-47/` (git-ignored).

**The size line (the user's, Q10):** 25,687 B min+gzip alone, measured by FH10, above F2's approved 22,000 B. Of it,
the terrain's parts are about 6.3 kB (6,367 B at F2) and the city's own code about 20.0 kB (14,858 B at F2), each
measured alone. The growth is the city's own: settlements, lanes, their checks and messages. Proposed: **27,500 B**,
about 7% above, as F1's and F2's lines were set. **Approved by the user the same day:** "ok yes i approve
recommendation u can proceed", answering the report that asked for it.

**Cost** (Node 24, AC power), the winding fixture:
- **A fresh layout for each column**, the best of three after a warm-up: 60–161 ms a column (median 113 ms), with 8–26
  walks and 1,000–3,807 heights read. F2 took 20–61 ms. Reads are most of it: about 33 µs each.
- **One layout walking a 5 × 5 block in order**, its walks cached: 37–46 ms a column on average (median 27–36 ms), the
  first columns 134–177 ms.
- So a column met cold, with every walk near it new, is up to about 2.7 times §8's estimate of 15–60 ms. In a game's
  usual order, near neighbours first, the cost is within it.
- **The street:** at most 10 ms, with no lanes.

**Where F3 settles what the design left open** (each in §6 or §6.11):
- **Suppression:** a generated place is suppressed by the road's sites only, not by other rules' generated places. A
  draft of the code suppressed a later rule's places by an earlier rule's; the gate's row has it right.
- **Reserve stops** sum left to right as the gate's rows do (`(radius + gap) + c`). F2's separating-axes row was
  corrected to its code: `|(c_B − c_A)·u|`.
- **Opposite sides:** two lanes at the same `j` on opposite sides cut each other where the road is narrower than
  `c + w/2`. The later one is then shorter than 2 steps and is dropped.
- **The reach** counts `3e` and `W` (§6.9).
- **FH6's mutant "pads below a lane's bed"** is equivalent: pads' reaches keep off `W_ℓ`, so a pad and a lane's bed
  never meet, whatever their order.
- **Refusals in metres** keep their millimetres past 1,000 m (`1,008.001 m`): before, they printed `1,008 m` for a
  reach 1 mm past the limit.

**The maps** (`tools/map/`, at the user's word: "make a small tool, like the film tool, [that] renders maps from a
fixture's records into a git-ignored folder"). `npm run map -- winding` draws the final ground, with the pads and
the lanes' beds cut in, and the records over it: an overview, and a close map for each village. Output goes to
`tools/map/out/` (ignored by git). The winding's first site took 50–75 s on 12 threads; the street's 16 s. What they
show:
- **Villages read as hamlets:** lanes branch off the road over the hills and follow the ground; cottages stand on both
  sides, facing them. Two lanes from opposite sides at the same start meet across the road and read as one cross
  street.
- **Stubs:** 4 of the winding's 13 lanes near its first site hold no building, at 16, 24, 48 and 64 m. On the
  maps they read as clutter (Q11).
- **Sparse cores:** the main road through a village is no denser than outside it. The library is right: density
  raises the farmsteads' keep there. But the fixture's rule has 70 m lots, and slope and relief bands, on hilly
  ground. A village core needs a frontage rule of its own, a recipe's choice.

**Q11's `least`, built 2026-12-06** at the user's word ("ok go with both recommendations and proceed for F4"):
- **The rule:** a lane rule's optional `least` (§5, §6.8, the gate's "Lanes' one round"). A lane is kept if
  `m·step ≥ least`. The cut still runs against every walk of two steps or more, so a dropped lane changes no other.
- **The fixtures:** the winding's rule takes 48 m; a quarter of FH5's random rules take 2 to 5 steps.
- **On the hills,** over FH1's 24 columns: 38 lanes kept instead of 45, with all 509 buildings, 631 stamps and
  23,543 props. The 7 dropped held no building.
- **FH15:** 2,007 lanes kept, 81 dropped for `least`, each against the reference bit for bit.
- **FH11** refuses a `least` below `2·step` or past the longest walk, by name.
- **Mutants:** 43 in all. The new three, caught: `least` ignored (FH15); `least` applied before the cut, so short walks
  stop cutting later ones (FH15); `least` not checked (FH11).

### F4, the guide and the release (2026-12-06)

The user: "ok go with both recommendations and proceed for F4 and make it rather 1.3.5".

**Built:**
- **`docs/api/city.md`, the guide:** a complete example (a road over rolling ground, its bed, a site, farmsteads,
  lanes with cottages, fence posts), how the layout fits a game, roads, the recipe, records, the ground's stamps and
  bounds, sources and the reach, costs, refusals and limits.
- **FH16** (`test/city-guide.test.mjs`): the example type-checks strictly against dist's declarations, as an app
  imports them. It bundles with no GPU code and runs: 33 houses (15 cottages on lanes), each with the final ground
  under its middle its pad's height, 5 lanes, 1,363 posts, and 9 root tiles over the joined stamps. It failed first,
  on the example's own type error. A mutant renaming `least` in the declarations fails it.
- **The declarations:** every field of the frontage, settlement and lane rules, sites and buildings now documented.
- **The agent kit, the README, the manifest:** 1.3.5, with the city routed and listed.
- **`docs/release-1.3.5.md`.**

**Checked:**
- **Headless:** the eighteen suites exit 0, `test:city` 16 of 16.
- **FH2:** every engine run equal to the goldens after Q11.
- **The production build:** two builds, one hash. Core's bundle equals 1.3.4's committed build; the city, terrain and
  kit suites pass on it.
- **The entry:** 25,770 B min+gzip, under the 27,500 B line.

