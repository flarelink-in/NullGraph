# Terrain for cell-streamed worlds (Cycle E, E0): design

**Draft 3, 2026-11-27:** E0.1's spikes ran, and the user decided Q2–Q6 from them (§14, Results). Draft 2 was
reviewed on 2026-11-26. **Amended the same day from E1** (Results, "E1, continued"): §5.1 as built, a stamp's reach
(§6.5), refusals (§10), the tests (§2, §9), and Q17, the material slope, **decided by the user (the analytic gradient)
and built** (§6.5, Results, "Q17 built").

| | |
|---|---|
| **The shape** | [`terrain-shape-analysis.md`](./terrain-shape-analysis.md)'s option (b), a heightfield plus authored pieces, chosen by the user on 2026-11-26: "ok u can write design docs for b also keep the docs with some rigous condition as … pass-graph-loop-design.md" |
| **Parents** | [`work/plan.md`](./work/plan.md) §3 (Cycle E) and §5 items 15 and 18; Axion's NG-21 (`D:/orion-realms/axion-engine/docs/null-graph-requests.md`) |
| **Companion** | [`terrain-pieces-design.md`](./terrain-pieces-design.md): (b)'s authored half |
| **Phase** | E0, this design. Its phases E1–E4 are in §12; E5–E7 are the companion's |
| **Status** | **Open** (Q9–Q10). Decided: Q1, separate CPU/GPU entries; Q8, target 1.3.1; **Q2–Q6, from E0.1's spikes (2026-11-27)**; **Q17, the analytic slope (2026-11-27)**; **Q7, the material hook (2026-11-27)**. **E1 and E2 built:** `null-graph/terrain` with Q17's slope and `TerrainSurface`; 12 of 12 headless tests and EH2 in five V8 runs pass; generation's size line, 8,000 B, approved by the user (2026-11-27). The whole entry's line with the surface, 14,200 B (13,210 B measured), approved by the user the same day. **E1 and E2 closed** (2026-11-27): EH2 equal to the goldens in nine runs on three engines (V8, SpiderMonkey, JavaScriptCore), with and without their JITs. E0–E2 committed (`01b25c1`, `d0125cc`, `dee77f3`, `0865203`). **E3 started:** E3.1, the selection, built and committed (`2aee4a0`); **E3.2, `TerrainDraw`, built**: EG1 and EG2 pass on the three hosts. **E3.3 built**: shadows cast and received (EG6: silhouette agreement, no acne, lifecycle), the rebase (EG3), EG2 at columns 2^40 and −2^62. **E3.4 built**: the ride's budget, in its own design ([`terrain-ride-design.md`](./terrain-ride-design.md)): one worker keeps every tile ready (EG4), and a frame fits D17 on both GPUs (EG5). **E3.5 built, E3 closed** (2026-11-27): two unrelated fixtures through one adapter (EH22), the draw entry's size line (9,400 B, approved). **E4 built** (2026-11-27): the guide `docs/api/terrain.md` with its checked example (EH12), the agent kit, the release note: **1.3.2**, the user's version since npm already holds 1.3.1 (Q8). The ground (E1–E4) is done; tagging and publishing are the user's. E4 not started |

**What this designs.** The ground half of (b), and the contracts both halves share. The ground:
- is a heightfield made per cell from a seed, byte-identical in every JavaScript engine;
- is drawn camera-relative, with levels of detail and no cracks;
- answers the walker's surface query on the CPU;
- takes its edits as data (stamps).

The shared contracts are the surface query, the arithmetic rule, the exact bounds that declare cells empty, the canonical
order of sources, and a hole channel reserved in every tile. The companion builds on them without changing them.

## Review disposition (Draft 2)

This is a proposal, not an implementation or a proof supplied by measurements. The Draft 2 review left Q1–Q10 open;
the subsequent user decisions on Q1 and Q8 are recorded in §14. The integration facts below retain their Draft 1 provenance; the local
coordinate contract, ownership contract, portfolio noise and shadow implementation were re-read for this review.

| Risk found | Required correction | Evidence before shipping |
|---|---|---|
| Negative lattice division and truncation to 64 bits | Euclidean division; hash every coordinate limb (§6.2) | EH8, including negative remainders and high limbs |
| Column-local stamp sets and halo evaluation can disagree | Globally complete stamp discovery and stamp-local evaluation (§6.5) | EH7 with boundary and halo-only stamps |
| Four resident children do not balance a streamed forest | Atomic, balanced selection with an explicit edge rule (§6.4) | EH21 and EG1 with delayed neighbours |
| A final one-ulp expansion does not bound all intermediate rounding | Outward interval evaluation, including f32 storage (§6.6) | EH5 plus boundary adversaries |
| Fixed-distance sweep sampling can tunnel | Continuous swept-sphere tests (§7.2) | EH6 with thin ridges, tangencies and initial overlap |
| Query geometry caps do not cap cold generation or stamp work | Separate work budgets and readiness (§7.3) | EH11 and S13 cold/warm measurements |
| Rebasing need not preserve GPU bits | Geometric and image tolerances, not byte equality | EG3 |

**Extraction gate.** E1–E3 must also run unchanged on two small fixtures: a corridor-stamped landscape and a
non-route stepped test plateau. Each supplies only recipe/stamp data. EH10 checks omission from unrelated bundles;
EH22 runs the same generation/query/draw adapter on both. No second game or game-specific mechanism is required.

---

## Historical Draft 1 against the analysis (superseded where noted above)

What designing found in the analysis, checked against the code and the specification on 2026-11-26:

| # | The analysis | Found | This design |
|---|---|---|---|
| 1 | T1 named the forbidden operations by example (`Math.sin`, `exp`, `pow`) and left `Math.sqrt` to S10 | The current ECMA-262 specifies `Math.sqrt` ("Return 𝔽(the square root of ℝ(n))") and `Math.fround` exactly. §21.3.2 lists the approximated functions: acos, acosh, asin, asinh, atan, atanh, atan2, cbrt, cos, cosh, exp, expm1, hypot, log, log1p, log2, log10, pow, random, sin, sinh, tan, tanh. `**` is `Number::exponentiate`, which `Math.pow` returns; its section was not read | §6.1: an explicit list. `sqrt` is allowed; `**` and every listed function are forbidden |
| 2 | Seams from "globally-addressed samples" | Axion's cell axes are `bigint` (`spatial.ts:29`). A world coordinate built as an f64 (cell × 1,024 + local) stops being exact past 2^53 m. The portfolio's `hash2` truncates its coordinates to 32 bits (`x \| 0`, `noise.ts:5`) | §6.2: lattice coordinates are integers built from the bigint column, never an f64 world position (I2, EH8) |
| 3 | The portfolio's fbm as the look's start | Its lacunarity of 2.03 and its octave offsets (`noise.ts`) put octaves off any global integer lattice | Lacunarity is exactly 2, with a salt per octave (Q6). The look is judged in S11's pictures |
| 4 | Stamps: raise, lower, set, flatten, smooth, paint | "Smooth" reads its neighbours. A sample would then depend on other samples, which breaks shared borders (I3) | Stamps are point functions only. "Smooth" is dropped; "hole" is reserved for the companion |
| 5 | Bounds from a range the recipe declares | The range can be computed exactly from the amplitudes and the stamps | Computed, not declared (§6.6) |
| 6 | Levels of detail by CDLOD or skirts (S12) | A quadtree fed by streaming can hold children before their parents | A node splits only when all four children are resident (§6.4), so nothing is drawn with a hole |
| 7 | The query answers on "the finest triangulation" | CDLOD moves vertices in each range's outer band | I5 holds where the finest level is unmorphed. The ranges guarantee that around the walker (§6.4) |

---

## 1. Purpose

**What it does.** null-graph gains terrain in two new entries:
- `null-graph/terrain`, pure CPU, safe in any worker and in Node, with no WebGPU;
- `null-graph/terrain/draw`, the GPU part.

A game supplies a recipe and stamps as data. Each piece of Axion's machinery then uses one part:

| Who | Uses | For |
|---|---|---|
| Axion's data worker | `makeTile` | A column's tiles, and its exact bounds |
| Axion's streaming | The bounds | Declaring the empty cells above and below the ground |
| Axion's render worker | `TerrainDraw` | Drawing the tiles camera-relative, with levels of detail |
| Axion's simulation worker | `TerrainSurface` | Asking the ground the surface query |

The ground is the same bytes in every engine, worker and machine, so "a link is a place" holds on it.

**The order:**
1. **Spikes S10–S13** (scripts only), which settle Q2–Q6.
2. **E1:** the ground on the CPU.
3. **E2:** the terrain's answer to the query.
4. **E3:** drawing.
5. **E4:** the guide and the release.

The companion's pieces wait until a Nekobin line pulls them.

**The most important pre-existing facts (§4):**
- **The walker's contract is Axion's, and it is a surface query.** "A walker consumes surface/contact queries … not a
  required railway or heightfield implementation" (`engine-and-game.md` §2). C9 makes C8's height function "one
  adapter, not a dependency".
- **The engine's world is volumetric.** "Surface generation is optional; it must not turn the engine's volumetric world
  into a heightfield" (C8). Streaming loads a (2r + 1)³ cube (`Engine.ts:46`), and C13 skips a cell only when "its
  content source declares [it] empty". Today's `SceneManifest` has no way to say so.
- **The portfolio's ground repeats byte for byte in one engine only.** It uses `Math.sin`, `Math.exp`, `Math.hypot`
  and `**` (`layout.ts:11`, 16, 43, 65, 100–101, 437).
- **The portfolio already stands its walker on two surfaces.** `walkSurfaceY` (`walking.ts:38`) is the larger of the
  noise height and the platforms' tops, while its trees stand on the drawn mesh (`drawnGround`, `layout.ts:412`).
- **null-graph 1.3.1 already has what drawing needs:** one pipeline for many batches (`compileRenderPipelineAsync`),
  `depthFormat`, `depthBias`, `CAMERA_WGSL`, and casters the caller draws into the sun's cascades
  (`ShadowSystem.getCascade`).

**Non-goals:**
- Volumetric terrain, the analysis's (c).
- Generating content on the GPU: its floats differ across GPUs.
- Clipmaps. Their texels belong to the camera, not to cells (the analysis's §3).
- Erosion and hydrology, water, vegetation (Axion's C8 scatter), and terrain textures beyond a material hook (Q7).
- The far field beyond the neighbourhood (S16).
- Planet-scale terrain (Axion's V4).
- Edits made in real time, edits synchronized between players, and editing tools.
- The walker's response to contacts (Axion's C9) and collision between bodies (Axion's C12). This design answers
  queries only.
- Adoption by the portfolio, which keeps its own ground (Axion's D13).

**Principles:**
1. **Exact or nothing.** Content and queries use only the operations §6.1 lists. A scan refuses any other (EH9).
2. **One surface.** The surface drawn at the finest level is the surface queried: the same samples and the same
   diagonal.
3. **The recipe is data; the mechanism is the library's.** No game's words appear in the API, the docs or the WGSL. A
   recipe holds numbers, not functions.
4. **Cells are 3D.** The terrain declares what it does not occupy. Nothing outside its own module assumes a ground
   plane.
5. **Pulled, not pushed.** A kind of piece joins only when a line pulls it (the companion).
6. **Seen failing first.** Every test is watched failing before it is trusted, as in every design here.

---

## 2. Formal definition

| Symbol | Is |
|---|---|
| `L` | The cell size in metres, Axion's `CELL_SIZE_METERS` (1,024). A power of two |
| `c = (cx, cy, cz)` | A cell, with `bigint` axes (`CellCoord`). A **column** `κ = (cx, cz)` |
| `σ` | The world seed (`HierarchicalSeed.worldSeed`), a u32 |
| `R` | The recipe: the game's data (§5.1) |
| `E_κ` | The stamps that touch column κ, in canonical order (§6.5) |
| `N` | Quads along a tile's side: 64 (Q3) |
| `K` | The finest level: 5 (Q3) |
| `t = (κ, k, i, j)` | A tile: level `k ∈ [0, K]`, index `(i, j) ∈ [0, 2^k)²` in its column; side `L / 2^k`; spacing `s_k = L / (2^k N)` (16 m down to 0.5 m for L = 1,024) |
| `h(κ, x, z)` | The height in metres at local `(x, z) ∈ [0, L]²` of column κ: the recipe, then the stamps, by §6.1's operations only |
| `H_t` | The tile's samples, `H_t[a][b] = fround(h(κ, x_a, z_b))`, with `x_a = i·L/2^k + a·s_k` for `a, b ∈ [−1, N + 1]` (one halo ring) |
| `S` | The collision surface: the triangulation of the finest level's samples, two triangles a quad, cut by the diagonal rule (§6.3) |
| `Q` | The surface query (§7): `support`, `ray`, `contact`, `sweep`, `solid` |
| `B(κ)` | A conservative enclosing interval `[ymin, ymax]` for the evaluated heights and stored f32 samples over column κ; not necessarily a tight extremum (§6.6) |
| `Draw(t)` | What the GPU draws for tile `t` |

**Invariants:**
- **I1, byte-identical tiles.** `H_t` is a function of `(σ, R, E_κ, t)` alone. It is the same bytes in V8, SpiderMonkey
  and JavaScriptCore, in any worker, on any machine, in any run, whatever was made before.
- **I2, global addressing.** Every sample is computed from integer lattice coordinates, built from the column's
  `bigint` axes and exact local offsets. Never from an f64 world position.
- **I3, shared borders.**
  - Two tiles that share an edge at the same level, in one column or two, hold bit-identical samples along it.
  - Grids nest (`s_(k−1) = 2·s_k`), so a coarser tile's samples equal the finer tile's at every second vertex.
- **I4, no cracks.** The drawn surface has no gap between any two adjacent drawn tiles, across levels and columns, while
  tiles stream in and out.
- **I5, one surface.** Where the finest level is drawn unmorphed, `Draw` is `S`: the same samples and the same diagonal,
  up to the vertex stage's f32 rounding.
- **I6, a pure query.**
  - `Q`'s answers depend only on `(σ, R, E, the inputs)`.
  - Sources are combined in canonical order.
  - Nothing survives a call except caches of tiles, which are themselves pure (I1).
- **I7, a bounded query.** Every `Q` call has validated geometry and total-work caps (§7.2–§7.3), including cold
  generation and stamp evaluation. Exceeding a cap is explicit, never a miss. S13 measures cold and warm costs.
- **I8, camera-relative.** Spatial positions sent to the GPU are bounded by the configured relative draw extent.
  Offsets come from integer cell differences, including the vertical axis (§6.7). This does not constrain non-position data.
- **I9, conservative emptiness.** A cell the terrain declares empty contains no point of `S`: `B(κ)` contains every
  value of `h` over κ.
- **I10, optional and split.**
  - An app that imports neither entry carries none of either.
  - `null-graph/terrain` imports nothing from WebGPU or core's GPU classes, and runs in Node and in any worker.

**Testable properties:**

| # | Property | Test |
|---|---|---|
| P1 | **Golden tiles:** a fixed `(σ, R, E)` and 26 tiles at every level hash to committed goldens, and so do the f64 heights of the point function at 121 samples of each and the columns' bounds. The tiles include columns at ±(2^31 ± 1), ±2^40, ±2^62 and the ends of i64 | EH1 |
| P2 | **Engines agree:** the same tiles, f64 heights and bounds hash the same in Node, Chrome, the SpiderMonkey shell and Bun (JavaScriptCore), with and without the JIT | EH2 |
| P3 | **Order and workers:** making the tiles in three random orders, and in two workers, gives the golden bytes | EH3 |
| P4 | **Borders:** for 1,000 random adjacent pairs (same level, across levels, across columns), every shared sample is bit-identical | EH4 |
| P5 | **Bounds:** for 10,000 random columns with stamps, every sample lies in `B(κ)`; and no cell declared empty contains a sample | EH5 |
| P6 | **The query on S:** support at 10,000 random points equals the barycentric height of `S`'s triangle, recomputed exactly. Ray, contact and sweep agree with brute force over every triangle in reach | EH6 |
| P7 | **No cracks:** a camera sweeping hills at grazing angles, tiles streaming in random order, shows zero background pixels through the ground | EG1 |
| P8 | **One surface, drawn:** at 1,000 pixels of the finest level, the height interpolated by the vertex stage (written to an `r32float` target) agrees with support's height at the same `(x, z)` within 1 mm | EG2 |
| P9 | **Rebase:** equivalent world poses in adjacent origin frames stay within the geometric and image tolerances of EG3 | EG3 |
| P10 | **Budget:** one data worker keeps up at 60 km/h, and a frame fits D17 on both GPUs | EG4, EG5 |

---

## 3. Architecture

```
the game: recipe R, stamps E (data)
      │
      ├─► data worker:  makeTile(R, E, t) ─► H_t ──transfer──► render worker: TerrainDraw
      │                 columnBounds(R, E, κ) ─► Axion's streaming: which cells are empty
      │
      └─► simulation worker: TerrainSurface(R, E) ─► Q: support, ray, contact, sweep, solid
                                                      │
                      Axion composes Q with C12's colliders, the cars and (later) the pieces:
                      the walker's surface/contact query
```

| Module | Role | Change |
|---|---|---|
| `src/extras/terrain/` → `null-graph/terrain` | Exact helpers and the lattice hash (§6.1–§6.2); value noise and fbm; the recipe's evaluator; stamps (§6.5); `makeTile`; `columnBounds` (§6.6); `TerrainSurface` (§7). CPU only | New |
| `src/extras/terrain/draw/` → `null-graph/terrain/draw` | `TerrainDraw`: the atlas, the grid mesh, instanced tiles, selection and morph, camera-relative offsets, the material hook, casters into the cascades (§6.7) | New |
| `build.js`, `package.json` | Two entries; `./terrain` and `./terrain/draw` in `exports` | Changed |
| core, shadows, visibility | Nothing: 1.3.1's `compileRenderPipelineAsync`, `depthFormat`, `depthBias`, `CAMERA_WGSL` and `getCascade` serve | None |
| `test/terrain-*.test.mjs`, `test/terrain-gpu/run.js`, `test/spikes/terrain/` | §9's tests; S10–S13 | New |
| `docs/api/terrain.md` | The guide, with a checked example (EH12) | New (E4) |

---

## 4. Integration facts

Checked on 2026-11-26. Axion at its working tree; the portfolio at its working tree; null-graph at `8df9ba7` (1.3.1).

| Fact | Where |
|---|---|
| `CellAxis = bigint`; `CellCoord { x, y, z }`; `LocalPosition` is f32 in `[0, CELL_SIZE_METERS)` | Axion `packages/core/src/contracts/spatial.ts:29`–43 |
| `CELL_SIZE_METERS = 1024` | `spatial.ts:22` |
| `HierarchicalSeed { worldSeed: number; cellSeed(cell): number }`, a "hash, not RNG state" | `spatial.ts:70`–74 |
| `BorderSeam.haloUnits`: "overlap generated past each cell face, in world units; discarded at adoption" | `spatial.ts:76`–78 |
| `chunkOffset` is "f32((chunkCell − cameraCell) × CELL_SIZE_METERS)" | `spatial.ts:91`–93 |
| `STREAM_RADIUS = 1`: "(2r+1)^3 volumetric neighbourhood" | `packages/render-worker/src/Engine.ts:46`, 545 |
| RenderCore's 32-byte `BlockInfo` carries a `chunkOffset` per block | `render-worker/src/render-core/RenderCore.ts:262`, 292–304 |
| `ContentSource = 'procedural' \| 'network' \| 'authored'`; `ContentRequest { cell (decimal strings), source, ref?, priority }` | `core/src/contracts/assets.ts:84`–94 |
| `SceneManifest { schema: 1, cell, environment, draws, lights }`: nothing in it declares a cell empty | `core/src/contracts/manifest.ts:104`–110 |
| C8: "Surface generation is optional; it must not turn the engine's volumetric world into a heightfield"; exit: "one cell made twice is byte-identical" | Axion `docs/nekobin-roadmap.md:431` (C8) |
| C9: the walker "consumes a surface/contact query; C8's height function is one adapter, not a dependency"; its tests use "a supplied surface without C8" | `nekobin-roadmap.md:474` (C9) |
| C12: "colliders per cell (boxes, discs and ground heights)"; queries: "overlap and sweep for a body, the ground's height under a point, a ray …, and `entitiesInRegion`"; "each query's cost per tick is measured" | `nekobin-roadmap.md:572` (C12) |
| C13: "skip cells only when their content source declares them empty"; exit: "occupied cells above/below ground pass" | `nekobin-roadmap.md:593` (C13) |
| D16 (open): port the portfolio's height function per cell now; adopt null-graph's terrain when Cycle E ships | `nekobin-roadmap.md:749` |
| D17 (open): 16.7 ms on the GTX 1650 and 33 ms on the AMD iGPU, in Chrome at 1080p | `nekobin-roadmap.md:751` |
| "A link is a place: a URL reproduces an exact location, moment and run" | Axion `docs/VERTICAL-SLICES.md:88` |
| F0.3: "noise heightfields meshed in the content worker, seams by global seeds and halo overlap", 1–3 weeks | `VERTICAL-SLICES.md:169` |
| The walker's contract; 3D, source-agnostic streaming; the extraction gate's four questions | Axion `docs/engine-and-game.md` §2 (lines 26–33), §3 |
| `hash2` uses `Math.imul` and shifts over `x \| 0`, `y \| 0`; `vnoise`, `fbm` (lacunarity 2.03, offsets 17.1 and 9.2), `rng` (Mulberry32): exact operations, but 32-bit coordinates | Portfolio `src/scene/noise.ts:4`–9 |
| `height` and the line's geometry use `Math.sin`, `Math.cos`, `Math.exp`, `Math.hypot` and `**` | `src/scene/layout.ts:11`, 16, 43, 65, 81, 100–101 |
| `drawnGround` reads the drawn mesh: a quad's cut runs from `b` to `c` (`s + t ≤ 1`) | `layout.ts:412`–433 |
| `buildTerrain`'s `warp` uses `Math.abs(u) ** 3` | `layout.ts:437` |
| `walkSurfaceY(x, z)` is the larger of `height` and the platform tops | `src/scene/walking.ts:38` |
| ECMA-262: `Math.sqrt` returns "𝔽(the square root of ℝ(n))" and `Math.fround` is exact; §21.3.2 lists the implementation-approximated functions; fdlibm is "recommended (but not specified)" | tc39.es/ecma262, "Function Properties of the Math Object", read 2026-11-26 |
| `compileRenderPipelineAsync`, and `PipelineConfig.pipeline`: one pipeline backs many batches | null-graph `src/core/NullGraph.ts`, `src/core/BatchManager.ts` (1.3.1, R1) |
| `cullMode`, `depthBias`, `depthFormat` on a pipeline | `src/core/types.ts` `RenderPipelineOptions` |
| `CAMERA_WGSL`, `CAMERA_LAYOUT` | `src/core/cameraLayout.ts` |
| `ShadowSystem.getCascade(k)` gives `{ pass, camera, casterParams }`; its first call makes every cascade's pass | `src/extras/shadows/ShadowSystem.ts` (1.3.1, R3) |
| The tree's "Terrain" branch: heightmap and clipmap LOD; splat and triplanar texturing; vegetation scatter; a heightfield shared with physics (◻ v2.0) | `docs/architecture-tree.md:568`–572 |
| No triplanar code in `src/` | grep, 2026-11-26 |
| Agents move on the XZ plane, `y` carried; the field sensor is recommended as their way to read a 2D field | `docs/agents-design.md` (non-goals); `work/plan.md` §5 item 17 |

---

## 5. Data model

### 5.1 `null-graph/terrain` (CPU)

```ts
// Built in E1 (format version 1, §6.5's schema gate). Every number below enters arithmetic only through §6.1's operations.

/** A column: a cell's x and z axes, bigint as Axion's CellAxis, within the signed 64-bit range (§6.2). */
export interface Column { readonly x: bigint; readonly z: bigint }

/** The game's recipe: data only. Its `version` is part of every tile's identity (EH1). */
export interface TerrainRecipe {
    readonly version: number;                       // a u32; bump it when the evaluation's meaning changes
    readonly cellSize: number;                      // L: a power of two, 64 to 65,536 (Axion: 1,024)
    readonly finestLevel: number;                   // K: 0 to 8 (Q3: 5)
    readonly tileQuads: number;                     // N: 16, 32, 64 or 128 (Q3: 64)
    readonly base: number;                          // metres
    readonly layers: readonly NoiseLayer[];         // summed in order, 0 to 8
    readonly materials: readonly MaterialRule[];    // 0 to 4: weights by slope and height, for the draw (§6.7)
}

export interface NoiseLayer {
    readonly kind: 'value';                         // Q6
    readonly lattice: number;                       // metres between lattice points: a power of two, 2^-4 to 2^20
    readonly octaves: number;                       // 1 to 8; lacunarity exactly 2
    readonly amplitude: number;                     // metres, first octave; the octave's noise spans [-amplitude, amplitude)
    readonly gain: number;                          // amplitude factor per octave, in (0, 1]
    readonly salt: number;                          // a u32 mixed with σ and the octave (§6.2)
}

export interface MaterialRule {
    readonly slope: readonly [number, number];      // as the normal's y component (cosine), so no angle function is needed
    readonly slopeBlend: number;                    // cosine units, ≥ 0 (§6.5's schema gate)
    readonly height: readonly [number, number];     // metres
    readonly heightBlend: number;                   // metres, ≥ 0
}

/** Edits as data (§6.5). Positions are metres relative to `anchor`'s origin; the reach (shape plus falloff) lies within
 *  2^20 m of it. Treat a stamp as immutable once given: validation is remembered by identity. */
export interface Stamp {
    readonly id: number;                            // u32, unique; the canonical order is (priority, id)
    readonly priority: number;                      // i32
    readonly anchor: Column;
    readonly shape: StampShape;
    readonly falloff: number;                       // metres, ≥ 0; the blend is smoothstep: a polynomial
    readonly op: 'raise' | 'lower' | 'set' | 'flatten' | 'paint' | 'hole';
    readonly amount: number;                        // metres, or a material index for 'paint'; 'hole' is the companion's (E5)
}

export type StampShape =
    | { readonly kind: 'disc'; readonly x: number; readonly z: number; readonly radius: number }
    | { readonly kind: 'rect'; readonly x: number; readonly z: number; readonly half: readonly [number, number];
        readonly axis: readonly [number, number] }  // a unit vector given as data: no angle function
    | { readonly kind: 'corridor'; readonly points: readonly { x: number; z: number; y: number }[];
        readonly width: number }                    // flatten toward y along a polyline: a rail line's bed
    | { readonly kind: 'image'; readonly x: number; readonly z: number; readonly spacing: number;
        readonly cols: number; readonly rows: number; readonly heights: Float32Array };

/** An immutable revision's complete candidates: every stamp whose reach meets the closed column square grown by the
 *  largest halo, L/N (the level-0 spacing), falloff included (§6.5). Supersets are harmless. */
export type StampSource = (column: Column) => readonly Stamp[];

export interface TileKey { readonly column: Column; readonly level: number; readonly i: number; readonly j: number }

export interface Tile {
    readonly key: TileKey;
    readonly spacing: number;                       // s_k, dyadic metres
    readonly heights: Float32Array;                 // (N + 3)², the halo ring included, rows by z then x
    readonly weights: Uint8Array;                   // 4 per sample, (N + 1)² samples, each four summing to 255
    readonly holes: Uint8Array | null;              // reserved for the companion (E5): null until a 'hole' stamp touches the tile
    readonly min: number;                           // over the tile's own (N + 1)² samples
    readonly max: number;
}

/** The evaluation's own format version (§6.1), distinct from the game's recipe.version: 1. */
export declare const TERRAIN_FORMAT: number;
export declare function makeTile(recipe: TerrainRecipe, seed: number, stamps: StampSource, key: TileKey): Tile;
/** The f64 height at local (x, z) of a column, evaluated alone: f32 storage of it is the sample every tile and level
 *  holds there (EH7). (x, z) lie within [−L/N, L + L/N], the column and its largest halo; slower than a tile. */
export declare function sampleHeight(recipe: TerrainRecipe, seed: number, stamps: StampSource, column: Column, x: number, z: number): number;
/** [h, ∂h/∂x, ∂h/∂z] at local (x, z): sampleHeight's bits, and the slope every tile's materials read there, at any level
 *  (Q17); its cosine is 1/√(1 + gx² + gz²). The same range as sampleHeight. For a scatter by slope (Axion's C8). */
export declare function sampleGradient(recipe: TerrainRecipe, seed: number, stamps: StampSource, column: Column, x: number, z: number): [number, number, number];
export declare function columnBounds(recipe: TerrainRecipe, stamps: StampSource, column: Column): readonly [number, number];
/** Ground-surface occupancy only; never a declaration that other sources or the whole cell are empty (§6.6). */
export declare function cellMayHoldGround(recipe: TerrainRecipe, stamps: StampSource, column: Column, y: bigint): boolean;
/** Validation alone, with §10's refusals; each returns its argument. */
export declare function checkRecipe(recipe: TerrainRecipe): TerrainRecipe;
export declare function checkStamp(stamp: Stamp): Stamp;
```

E1 added `TERRAIN_FORMAT`, `sampleHeight`, `checkRecipe` and `checkStamp` to the proposal, and `MaterialRule` took the
schema gate's two blends (2026-11-27). Q17's build added `sampleGradient` the same day.

### 5.2 The surface query, as the terrain answers it

```ts
/** Adapter representation: bigint cell plus finite f64 local metres in [0,L); not Axion's WorldPosition type. */
export interface SurfacePoint { readonly cell: { x: bigint; y: bigint; z: bigint }; readonly x: number; readonly y: number; readonly z: number }

/** Filled in place, as Axion's sim code prefers: no allocation per call. */
export interface SurfaceHit {
    hit: boolean;
    x: number; y: number; z: number;                // the hit point, in the frame of the query's cell
    nx: number; ny: number; nz: number;             // the unit normal
    distance: number;                               // along the ray or path, or the vertical drop for support
    source: SurfaceSource;                          // stable content identity; never a load-order handle
    material: number;                               // the dominant material at the nearest vertex of the triangle hit (E2)
    recovery: boolean;                              // contact only: the centre was below S, answered by vertical recovery (§7.2; E2)
}

export declare function surfaceHit(): SurfaceHit;   // a miss to fill in place (E2)
export declare const GROUND_SOURCE: SurfaceSource;  // the ground's identity: rank 0, cell (0, 0, 0), priority 0, id 0 (E2)

export interface SurfaceSource {
    readonly rank: number;                          // ground 0; companion defines other ranks
    readonly cell: { readonly x: bigint; readonly y: bigint; readonly z: bigint };
    readonly priority: number;
    readonly id: number;                            // u32, unique within (rank, anchor cell)
}

export declare class TerrainSurface {
    /** cachedTiles: finest tiles kept (256, a 512 m square; Q4): heights, each vertex's dominant material and the
     *  broad phase's block bounds, about 5.7 MB (E2). maxNewTiles: tiles one call may make, 4; beyond it a named refusal
     *  (§7.3), 0 to make none. tiles: the data worker's Tiles, handed over when it has them (the same bytes, I1);
     *  otherwise the surface makes them. */
    constructor(recipe: TerrainRecipe, seed: number, stamps: StampSource,
        options?: { cachedTiles?: number /* 256 */; maxNewTiles?: number /* 4 */; tiles?: (key: TileKey) => Tile | undefined });
    /** Work so far: tiles made and handed over, cache misses, quads read, triangles tested (§7.3's diagnostics; E2). */
    readonly stats: { tilesMade: number; tilesProvided: number; cacheMisses: number; quads: number; triangles: number };
    /** Makes (or takes) the finest tiles under a square of half-side `radius` metres around p, before a tick; returns how many were made. */
    prewarm(p: SurfacePoint, radius: number): number;
    support(p: SurfacePoint, up: number, down: number, out: SurfaceHit): SurfaceHit;
    ray(origin: SurfacePoint, dx: number, dy: number, dz: number, length: number, out: SurfaceHit): SurfaceHit;
    contact(centre: SurfacePoint, radius: number, out: SurfaceHit): SurfaceHit;   // distance: the penetration depth
    sweep(from: SurfacePoint, to: SurfacePoint, radius: number, out: SurfaceHit): SurfaceHit;  // distance: the fraction of the path
    solid(p: SurfacePoint): number;                 // signed classification measure (§7.1), NOT a Euclidean SDF
}
```

As built in E2 (2026-11-27), with the refinements above: `recovery`, `surfaceHit`, `GROUND_SOURCE`, `maxNewTiles`,
`stats`, a provider of `Tile`s rather than heights, and the material from cached dominant materials (Results, "E2").

### 5.3 `null-graph/terrain/draw` (GPU)

```ts
// As built in E3.2 (Results, "E3.2"): also `radius` (columns around the camera's, 1), `targetFormat` (a pass that is not
// the screen), and `debug: 'position'` (each pixel's position, for EG2). `view` returns the drawn tiles; `casters` is E3.3's.
// 1.3.3 (Axion's NG-28, `terrain-requests-design.md`): `material` also takes `bindings`, `entries` and `group`, and the
// colour batch is public, `readonly batch`.
export interface TerrainDrawOptions {
    readonly recipe: TerrainRecipe;                 // for N, K and L; the draw generates nothing
    readonly atlasTiles?: number;                   // capacity, 64 to 1,024 (default 256: 4.6 MB of heights, 4.3 MB of weights)
    readonly ranges?: readonly number[];            // metres per level, finest last; each the double of the next (§6.4)
    readonly morph?: number;                        // the outer share of each range given to the morph, 0.1 to 0.5 (0.3)
    readonly material?: { readonly wgsl: string };  // defines terrainColor (§6.7); default: the four weights' colours
    readonly depthFormat?: GPUTextureFormat;        // as the pass's
}

export declare class TerrainDraw {
    static create(engine: NullGraph, pass: RenderPassNode, options: TerrainDrawOptions): Promise<TerrainDraw>;  // compiles once
    setTile(tile: Tile): void;                      // copies heights and weights into an atlas layer
    removeTile(key: TileKey): void;
    view(cameraCell: { x: bigint; y: bigint; z: bigint }, cameraLocal: readonly [number, number, number]): void;  // per frame
    casters(shadows: ShadowSystem, depthBias?: number, slopeScale?: number): Promise<void>;  // a depth-only batch per cascade (E3.3: async; defaults 8, 3); options.shadows receives
    readonly stats: { drawnTiles: number; residentTiles: number; morphingTiles: number };
    destroy(): void;
}
```

---

## 6. Mechanisms

### 6.1 The arithmetic rule (T1, made exact)

**Allowed in `null-graph/terrain`:**
- Number's `+ − * / %` and comparisons;
- `Math.floor`, `ceil`, `trunc`, `round`, `abs`, `sign`, `min`, `max`, `imul`, `clz32`, `fround` and `sqrt`;
- bitwise operations and shifts;
- `BigInt` arithmetic, and `Number()` of a `BigInt` within ±2^53;
- stores into `Float32Array`, `Uint32Array` and `Uint8Array`.

ECMA-262 specifies each of these exactly.

**Specification baseline.** The sqrt claim targets ECMA-262 **2026**, §21.3.2.33; the 2024 edition still described
sqrt as implementation-approximated. A new specification is not evidence that every deployed runtime implements
it. References checked on 2026-11-26:
`tc39.es/ecma262/2026/multipage/numbers-and-dates.html` (§21.3.2.33),
`tc39.es/ecma262/2024/multipage/numbers-and-dates.html` (§21.3.2.32), and
`www.w3.org/TR/2026/CRD-webgpu-20260512/` (limits; array layer baseline 256).

**The supported runtimes (Q5, decided 2026-11-27).** The cross-engine promise covers the runtimes that EH2 has
verified, re-run on each release; there is no software sqrt. S10 verified nine runs, JIT and interpreter:
- V8 in Node 24.12 and in Chrome and Edge 158;
- SpiderMonkey 161;
- JavaScriptCore in Bun 1.4.5.

In all of them every allowed operation was correctly rounded, `sqrt` on its hardest inputs included. An older runtime
is not promised.

**Constants and data (Q5).** Numeric literals in the module, and numbers in recipes and stamps, carry at most 17
significant digits. Number's `toString` produces such a form. ECMA-262 lets an engine read only the first 20 digits
of a longer numeral; S10 found none that did, but the rule does not rely on it. Constants that need an exact bit
pattern are built from their bits with `DataView`.

**Input and byte rules.** Reject non-finite inputs, non-finite intermediates, f32 overflow, invalid integer fields
and negative amplitudes/raise/lower amounts. Canonicalize stored zero to +0. Goldens serialize numeric fields with
`DataView` in little-endian order, never native typed-array byte order. The evaluation algorithm has a library
format version distinct from the game's `recipe.version`. Cache/transfer identities include both versions, seed,
the complete recipe digest, immutable stamp revision and tile key. Caller-owned arrays are copied or held immutable
for that revision; a revision change replaces dependent tiles atomically, not partway through a query.

**Forbidden there:**
- every function ECMA-262 §21.3.2 calls implementation-approximated (acos, acosh, asin, asinh, atan, atanh, atan2,
  cbrt, cos, cosh, exp, expm1, hypot, log, log1p, log2, log10, pow, sin, sinh, tan, tanh);
- the `**` operator;
- `Math.random`, `Date` and `performance`;
- anything computed on a GPU.

**Consequences:**
- **Shapes come from polynomials:** smoothstep for falloffs, rationals where a curve is needed.
- **Orientations are unit vectors given as data,** never angles.
- **Lengths use `Math.sqrt`.**
- **Order is fixed by the code.** JavaScript rounds each operation and never fuses or reorders them, so the order the
  code writes is the order evaluated.

**Checked by:**
- EH1, goldens;
- EH2, four engines;
- EH9, a scan of the entry's source that refuses every forbidden name. It is a guard, like Axion's R2 noun scan, not a
  proof.

### 6.2 Global addressing and noise

- **Lattice coordinates.** A layer of lattice `λ` (a power of two) addresses its points by integers. A sample at local
  `x` of column `cx` lies at lattice `u = (cx·L + x)/λ`.
  - **For `λ ≤ L`:** the integer part is `cx·(L/λ) + floor(x/λ)`, with `cx·(L/λ)` a `bigint`. The fraction is
    `x/λ − floor(x/λ)`, exact because `x` is dyadic.
  - **For `λ > L`:** use Euclidean division, not truncation toward zero: for positive divisor `d`, choose `q,r`
    with `n = q·d + r` and `0 ≤ r < d`. Fold local offsets and halos into this decomposition and renormalize carries.
    The fractional part stays exact because the divisor is a power of two. Test negative columns explicitly.
- **Per tile, the `bigint` work happens once.** The tile's origin gives a base lattice point, and samples inside the
  tile add small integers to its low 32 bits, with the carry propagated by hand. No `bigint` is created per sample.
- **The hash.** Hash the full signed lattice coordinates, not just their low 64 bits. A cell near 2^62 at fine
  octave spacing already needs more than 64 lattice bits. Restrict public cell axes to signed i64 (Axion's intended
  reach), then encode each lattice axis as a signed 128-bit two's-complement value in four low-to-high u32 limbs.
  Mix axis tags, all limbs, salt, octave and seed in a fixed order using `imul`, xor and shifts. Hash collisions remain
  possible, but truncation must not impose an accidental 2^64 lattice period. The per-tile fast path must propagate
  all carries.
  - **Fixed by S10, format version 1:** MurmurHash3_x86_32, seeded with σ, over the 12 words
    `[salt, octave, 0x58, X0, X1, X2, X3, 0x5a, Z0, Z1, Z2, Z3]`.
  - It matches the 15 published vectors. Its reference vectors are in
    `test/spikes/terrain/s10/lattice-vectors.json`.
  - The format version changes if any of this changes.
- **Value noise.** A corner's value is `(hash >>> 8) / 2^23 − 1`, exactly, in `[−1, 1)`. The four corner values are
  interpolated with the smoothstep fade `f² (3 − 2f)`, in the order §6.1 fixes.
- **fbm.** The octaves halve the lattice exactly (lacunarity 2) and take the salt plus the octave. Amplitudes go
  `amplitude · gain^o`, computed by repeated multiplication, never `**`.
- **An offset per octave (Q6, decided 2026-11-27).**
  - **The offset:** each octave's lattice is shifted along x and along z by `λ_o · u / 65,536`. `u` is the top
    16 bits of the lattice hash under seed `0x5e1f5e1f`, over `[salt, octave, 0x58, axis, 0, 0, 0, 0x5a, 0, 0, 0, 0]`,
    with axis 0 for x and 1 for z.
  - **Where it applies:** the sample's position becomes `x + offset` before the lattice decomposition above.
  - **It stays exact:** the offset is a dyadic multiple of `λ_o / 65,536`, so addressing stays global.
  - **Why:** without it, every octave's lattice lines fall on the coarser octaves' lines, and value noise shows
    straight creases along them (S11's pictures). The offset removes them at no measurable cost.
- **The height** is `h = base + Σ layers`, then the stamps in canonical order (§6.5).

### 6.3 Tiles and the triangulation

- **Sample positions** `x_a = i·L/2^k + a·s_k` are dyadic, and exact in f64 for every level ≤ 8 and `L ≤ 65,536`.
  - **The halo** (`a = −1` and `N + 1`) is computed like any sample, so normals at a border agree on both sides.
  - Halos are never drawn, so Axion has nothing to discard at adoption.
- **The diagonal rule.** A quad `(a, b)` is cut from `(a + 1, b)` to `(a, b + 1)`, as the portfolio's `drawnGround`
  cuts ("from b to c").
  - The CPU query (§7) and the GPU's index buffer (§6.7) use the same rule. EH6 and EG2 check both against it.
- **Heights** are stored as `fround(h)`. **Weights** come from the material rules over the slope cosine (from the
  gradient of `h` at the sample, Q17) and the stored height, rounded into four `u8` values that sum to 255.

### 6.4 Levels of detail and seams

**1.3.4** (Axion's NG-35, NG-36 and NG-39): a late tile morphing in, a faster selection, and ranges scaled while the
draw runs, in [`terrain-streaming-requests-design.md`](./terrain-streaming-requests-design.md) §5 and §6.

**Decided (Q2, 2026-11-27): CDLOD with a balancing pass and an edge rule, without skirts.** S12 specified it and
demonstrated it:
- in a model in emulated f32, with no holes in 67,090 shared edges under random cameras and residency;
- on the AMD iGPU and the GTX 1650 under Dawn, and in Chrome, with 0 holes in 960 frames each, flights over hills at
  grazing angles included.

The model and the renderer are `test/spikes/terrain/lib/lod.js` and `s12/gpu.js`.

- **A quadtree per column:** level `k` has `2^k × 2^k` tiles of side `L/2^k`. The resident columns' quadtrees form one
  forest.
- **Ranges:** they double from the finest level up: `r_K` (64 m), `r_(k−1) = 2·r_k`. Level `k`'s morph band is
  `[(1 − morph)·r_k, r_k]`, with morph 0.3.
- **1. Selection: a complete cover of each ready column.**
  - From each root, a node at level `k < K` splits when its box (with the column's height bounds `B(κ)`) lies within
    `r_(k+1)` of the camera, **and all four of its children are resident**. Otherwise it is drawn.
  - A column is drawn only once its root is resident. An unready root is no surface, not a crack.
  - Missing detail is drawn by an ancestor, never left as a hole (I4).
- **2. Balancing, across tiles and columns.** Wherever a drawn tile borders drawn tiles two or more levels finer, the
  finer side is collapsed into its ancestor one level finer than the tile, until no edge joins levels more than one
  apart.
  - Collapsing only coarsens, and ancestors are resident (pinned), so residency never blocks it.
  - With everything resident, distance selection never made a two-level jump in S12. With tiles missing, it did:
    717 cracked edges without balancing, none with it.
- **3. The edge rule.** Each drawn tile flags its edges whose neighbour is one level coarser. On a flagged edge:
  - its vertices are computed exactly as the coarser tile computes them: that level's position and morph, from the same
    inputs;
  - its odd vertices collapse onto the even vertex below them.

  So the edge is the coarser tile's polyline, with no T-junction.
  - **Why local morphing is not enough:** a coarse tile is unsplit once its box is `r_(k+1)` away. But its edge runs up
    to a tile's length beyond that, into its own morph band, which starts at `1.4·r_(k+1)`. So the coarse edge moves
    while the fine tile's vertices do not.
  - With 32 m finest tiles and `r_K` = 64 m this happens at every level. S12 found gaps of up to 50 m in the model, and
    holes in 603 of 960 frames on the GPU.
- **4. The morph, compatible with §6.3's cut.**
  - An odd vertex moves toward the midpoint of the coarser edge it splits: along x, along z, or, for an odd-odd vertex,
    along the cut from `(a + 1, b − 1)` to `(a − 1, b + 1)`.
  - Its weight is `clamp((d − (1 − morph)·r_k) / (morph·r_k), 0, 1)`, with `d` the distance from the camera to its
    unmorphed position.
  - The cut is the same at every level, so a fully morphed tile lies exactly on its parent's triangles: midpoint
    subdivision.
- **5. Canonical positions,** so that shared vertices are bit-identical without a tolerance.
  - A vertex's camera-relative x is its column's f32 base plus its finest-level index times `s_K`. On the column's
    far edge, it is the next column's f32 base instead. z works the same way.
  - Each base is the exact f64 offset `(column − cameraColumn)·L − cameraLocal`, rounded once on the CPU.
  - Every tile that holds a vertex forms it from the same inputs in the same order.
  - In the vertex stage the position function has one call site; a flagged edge changes only the level and indices
    it is called with. Even a compiler that fuses operations then runs the same instructions on the same numbers on
    both sides of an edge.
- **6. Atomic selection and eviction.** Upload first, publish the complete cover second, and retire a referenced atlas
  slot only after safe reuse. Shadow and colour passes share the main view's selection, edge flags and morph.
- **One surface (I5).** CDLOD morphs each vertex by its own distance from the camera. So the walker stands on `S` when
  its quad's corners are inside the unmorphed part of the finest range: `(1 − morph)·r_K ≥ D + s_K·√2`, with `D` the
  camera-to-walker distance.
  - With the defaults (`r_K = 64 m`, `morph = 0.3`, `s_K = 0.5 m`), that is 44.8 m against `D + 0.7 m`. It holds for
    a camera within 44 m of the walker; Nekobin's follows at a few metres. EG2 checks it.
  - Finest tiles must also be resident and pinned in this region, with no flagged edge touching the walker's
    footprint. If that readiness condition fails, Axion holds movement or explicitly accepts visual mismatch.
- **No skirts.** With the edge rule off, skirts hid every hole in S12's flights. But they hang a wall below each edge
  and do not make the surface watertight, and the edge rule needs none.

### 6.5 Stamps: edits as data

- **Canonical order.** The module sorts each column's stamps by `(priority, id)`, so a reordered source gives the same
  bytes (EH7). Duplicate ids in one column are refused.
- **Discovery and identity.** IDs are unique among the stamps every column's source returns, and one stamp's id
  carries identical data wherever it is returned. (Relaxed 2026-12-05 from "globally unique within an immutable
  terrain revision", by [`city-design.md`](./city-design.md)'s Q4: a u32 cannot name every stamp of an unbounded
  world, and the code checks only a column's ids.) `StampSource(κ)` includes every influence intersecting the closed
  column expanded by the largest halo (`s_0`), including falloff and image support. Exact-boundary candidates belong
  to both sides. The producer guarantees completeness: a callback cannot be checked for stamps it silently omits.
- **One evaluation frame.** Canonicalize sample column/local pairs, including negative halos and `local = L`.
  Evaluate stamps in their anchor-local frame from bounded integer column differences, so a shared sample executes
  identical arithmetic on either side. Reject distant candidates by bigint extent checks before Number conversion.
  EH7 covers halo-only influences and different harmless candidate supersets.
- **Point functions only.** Each stamp's effect at a sample depends on that sample's position and the height so far,
  never on another sample. That is what keeps I3.
- **Operations:**

  | Op | Effect at weight `w` | Notes |
  |---|---|---|
  | `raise` | Adds `w·amount` | |
  | `lower` | Subtracts `w·amount` | |
  | `set` | Moves to `amount` by `w` | |
  | `flatten` | Moves to the shape's own height (a corridor's interpolated `y`; elsewhere `amount`) by `w` | |
  | `paint` | Moves the weights toward one material by `w` | Heights untouched |
  | `hole` | Marks the sample | Heights untouched; the companion's E5, refused until then |

  `w` is 1 inside the shape and the smoothstep of the distance over `falloff` outside it.
- **Shapes.**
  - **Distances:** a disc's and a corridor's use `Math.sqrt`; a rectangle's uses its axis vector by dot products; an
    image is read bilinearly with exact operations.
  - **Frames:** positions are metres from the stamp's anchor column. A sample's offset from the anchor is the integer
    column difference times `L`, plus local metres.
  - **Extent:** a stamp's extent is capped at 2^20 m, so that difference stays exact.
- **Rail lines and plains are stamps.** A line's bed is a `corridor` built from the rail network's segments (Axion's
  C7): game data the module never reads by name.

**Schema gate: closed 2026-11-27, format version 1.** Draft 2 asked for these before E1. The spike evaluator
(`test/spikes/terrain/lib/terrain.js`) already follows those marked *(S10–S13)*.

| Item | Format version 1 |
|---|---|
| **Material rules** | `MaterialRule { slope: [cosMin, cosMax], slopeBlend, height: [min, max], heightBlend }`. Slope bounds and `slopeBlend` are in cosine units (the normal's y), and `heightBlend` is in metres; each blend is ≥ 0. A rule's membership of a value `v` is `clamp(min(v − lo, hi − v)/blend + 0.5, 0, 1)`, or a hard band when the blend is 0. Its weight is the product of its slope and height memberships *(S11)*. The height is the stored f32 sample |
| **The no-rule material** | A sample that no rule claims (every weight 0), and every sample of a recipe without rules, is all material 0: `[255, 0, 0, 0]` |
| **Quantizing** | `floor(255·w_i/Σw)`; the units left go one each to the largest remainders, ties to the lower index; the four sum to 255 *(S11)* |
| **The slope** | **The gradient of `h` (Q17, decided 2026-11-27)**, `cos = 1/sqrt(1 + gx² + gz²)`. It is carried beside the height through §6.2's octaves and §6.5's stamps, in a fixed order with §6.1's operations: `∂/∂x` of an octave is `(amp/λ)·fade'(fx)·((v10 − v00) + ((v11 − v01) − (v10 − v00))·fade(fz))`, with `fade'(f) = 6f(1 − f)`, and `∂/∂z` is `(amp/λ)·fade'(fz)·(b − a)`. Through a stamp, `raise` and `lower` add `±amount·∇w`, and `set` and `flatten` give `g + (∇target − g)·w + (target − h)·∇w`. Here `∇w = −6τ(1 − τ)/falloff · ∇d` inside the falloff and 0 elsewhere; a corridor's target slopes along its nearest segment (flat where clamped at an end), and an image's bilinearly (flat outside it). It is a point function, so a coarse tile's slope equals the finest tile's at the same vertex, as the gate required. It is made only when a rule's slope band is narrower than `[0, 1]`. It is the slope of `h`, not of the drawn facets: octaves finer than about twice the finest spacing alias in the materials as they do in the heights, so recipes keep their finest octave at λ ≥ 2·s_K (1 m by default). Format 1 first used central differences at the finest spacing; E1 measured them at 4.2–4.9 times a coarse tile and replaced them before format 1 shipped (Results) |
| **Paint** | After the rules: in canonical order, each paint stamp moves the normalized weight vector toward its material (`amount`, an integer 0–3) by `w`, as `W' = W·(1 − w) + e·w`, before quantizing |
| **Rectangle** | Distance is outside-only: `d = sqrt(max(|lx| − hx, 0)² + max(|lz| − hz, 0)²)` in the frame of `axis` (`lx = dx·ax + dz·az`, `lz = dz·ax − dx·az`); inside, `d = 0` and `w = 1`. `axis` is used as given and must satisfy `|ax² + az² − 1| ≤ 2^−20`; half-extents are ≥ 0 *(S10)* |
| **Corridor** | `width` is the full width: `w = 1` within `width/2` of the polyline, falloff beyond. The nearest segment wins, ties to the lower index. Consecutive repeated points are refused; at least 2 and at most 4,096 points. The target `y` is linear along the nearest segment's clamped parameter *(S10)*. The piecewise-linear `y` shows faint creases on flat ground at the joins (S11): points are data, and denser points smooth them |
| **Image** | `cols` and `rows` from 2 to 1,024, `spacing` > 0, `heights` an f32 array of `cols·rows`, rows by z. Support is the closed rectangle `[x, x + (cols − 1)·spacing] × [z, z + (rows − 1)·spacing]`. Inside, `w = 1` and the target is the bilinear sample in a fixed order. Outside, `w` falls off with the distance to the rectangle, and the target is the sample at the clamped position |
| **Shape and op pairs** | `disc` and `rect`: raise, lower, set, flatten (to `amount`), paint. `corridor`: raise, lower, set, flatten (to its `y`), paint. `image`: set and flatten (to its sample) only. `hole` is refused until E5. Every other pair is refused |
| **Bounds of the data** | Every number is finite with at most 17 significant digits. `falloff`, `radius` and widths are ≥ 0, a stamp's extent is at most 2^20 m, and **its reach lies within 2^20 m of its anchor's origin**: tiles cull stamps by column distance on that promise, which the size alone does not keep (E1's review). `id` is a u32 unique in its column whatever its priority, and `priority` an i32. A `raise` or `lower` amount is ≥ 0 |

### 6.6 Bounds and empty cells

- **The ideal recipe range** is `[base − A, base + A]`, with `A = Σ` over layers of `Σ_o amplitude·gain^o`.
  The actual bound uses outward interval evaluation through amplitude recurrences, interpolation, accumulation and
  stamp blends, then encloses final f32 storage. One final f64 ulp is insufficient. `nextDown`/`nextUp` helpers step
  IEEE-754 representations with `DataView` (also allowed by §6.1), with explicit zero/overflow handling. Reject
  non-finite enclosing intervals. These are conservative bounds, not exact continuous extrema.
- **Stamps widen it**, applied over the stamps touching the column in canonical order:
  - `raise` adds `amount` to the top;
  - `lower` subtracts it from the bottom;
  - `set` and `flatten` widen to include their target (or the corridor's lowest and highest `y`);
  - `paint` and `hole` change nothing.
  - Image targets include their sample minimum/maximum; every update includes the rounding enclosure above.
- **A cell `(cx, cy, cz)` may hold ground** only if `[cy·L, (cy + 1)·L)` meets `[ymin, ymax]`.
  Compare bigint `cy` against endpoint cell indices from exact dyadic decomposition, never Number(`cy·L`). A value
  on a face belongs to its half-open cell; extra conservative occupied cells are allowed.
  - Every drawn level stays within that range, because a tile's vertices are samples of `h` and its triangles
    interpolate between them. Skirts hang below, but they are part of the column's drawing, not content in a cell.
  - Every other cell is declared empty, before any tile is made (I9).
  - Ground lying inside one layer of cells leaves 18 of the 27 neighbourhood cells empty. Ground straddling a layer's
    boundary, as a valley near y = 0 does, leaves 9.
- **This is one source's contribution to C13.** A whole cell is empty only if every registered source declares it
  empty; unknown means potentially occupied. This bounds ground **surface** occupancy, not its collision half-space.
  Interiors and other below-ground content remain independently requestable.
- **Columns and Axion's 3D cells.**
  - Tiles belong to a column, not to a cell. Axion asks the terrain for the columns under its neighbourhood (3 × 3 for
    r = 1), whatever their vertical cells.
  - A column straddling two layers of cells is made, sent and drawn once: `TerrainDraw.setTile` is keyed by tile, and
    a second call with the same content identity is idempotent; a new revision is an atomic replacement.
  - `cellMayHoldGround` serves only the 3D question: which cells Axion may skip, and which cells' other content (C8's
    scatter, C12's colliders) can stand on ground.

### 6.7 Drawing

**1.3.4** (Axion's NG-34): with the camera given to `view()`, the colour batch is culled to its frustum and each caster
batch to its cascade, changing no pixel; [`terrain-streaming-requests-design.md`](./terrain-streaming-requests-design.md) §4.

- **One pipeline per variant:** the colour pass, and a depth-only caster with `depthBias`. Each is compiled once with
  1.3.1's `compileRenderPipelineAsync`, and every batch shares it.
- **One grid mesh,** shared by every tile: `(N + 1)²` vertices as `(a, b)` integer pairs, and `6N²` indices cut by
  §6.3's rule.
- **An instance per drawn tile,** 12 words (48 bytes), as S12 drew them:
  - its atlas layer, level and index `(i, j)`;
  - its four edge flags (§6.4's edge rule);
  - its column's four f32 bases `x0, x1, z0, z1` (§6.4's canonical positions).

  The ranges, morph bands, `s_K` and the camera's height are uniforms.
- **Each frame,** `view()` selects and balances on the CPU (§6.4), writes the instances once with
  `updateBatchData`, and the pass draws them in one indexed, instanced draw.
  - S12: about 100 tiles drawn a frame; the spike's selection took 0.5 ms, with string keys.
  - At 1080p, 87 tiles (713K triangles) took 2.1 ms on the AMD iGPU and 0.4–0.65 ms on the GTX 1650.
- **The atlas:** an `r32float` 2D array of `(N + 3)²` per layer for heights (read with `textureLoad`, no filtering),
  and an `rgba8unorm` array for weights.
- **The vertex stage** (§6.4's function, with one call site):
  - forms the canonical position;
  - on a flagged edge, takes the coarser level's indices;
  - reads the heights;
  - morphs toward the midpoint of the coarser edge by the camera distance;
  - computes the normal from the halo's neighbours;
  - projects through `CAMERA_WGSL`'s matrices.
- **Camera-relative (I8).** A tile's origin is the cell difference `(κ − cameraCell)·L` (in `bigint`, then `Number`)
  plus the tile's local origin. **As built (E3.2):** positions are relative to the camera's cell, so a column's base is
  a whole multiple of L, and every vertex position is an exact f32. Shared vertices agree without §6.4's next-column
  rule (S12's camera-relative bases needed it), and the morph's distance is taken to the camera's local position.
  - The camera's own position stays in its view matrix, relative to its cell, as in Axion's floating origin.
  - Every magnitude stays within `(r + 1)·L` horizontally, about 0.25 mm of f32 precision.
  - Absolute f32 ground heights cannot preserve fine relief at arbitrary huge Y: that is outside this recipe schema.
    Decompose accepted heights into vertical cell and residual on the CPU; subtract cameraCell.y as bigint, then
    convert only bounded deltas. Cull out-of-extent columns first. Never form a huge Number(cameraCell.y·L) and
    subtract it. S12 settles rebased atlas upload costs; islands use anchor-local heights.
  - Validate texture dimensions and array layers against device limits; 1,024 layers are not assumed portable.
    Never evict a selected tile or its required fallback silently to meet atlas capacity.
- **The material hook:** the game's WGSL defines `fn terrainColor(p: vec3f, n: vec3f, w: vec4f) -> vec3f`. The
  default mixes four colours by the weights.
  - The look is the game's, by Axion's ownership rule. Triplanar textures wait until a look pulls them (Q7).
  - **1.3.3:** the material's own bindings at group 2 or 3 (Axion's NG-28), and the atlas past 256 layers on a device
    `init` creates (NG-29): [`terrain-requests-design.md`](./terrain-requests-design.md).
- **Shadows.** `casters()` registers batches once per cascade pass from `getCascade(k)`, with `cameraBuffer` set to
  the cascade's camera. Registration is idempotent; `destroy()` removes owned batches/resources. Selection, edge
  masks and morph distances still use the main camera, not the light camera. Include resident off-screen casters
  in the shadow footprint. EG6 checks silhouette agreement and lifecycle as well as ridge shadows. **As built (E3.3):**
  `casters()` is async (the pipeline compiles once) and idempotent while it compiles; `destroy()` during the compile adds
  no batch. `options.shadows` receives (`fn terrainShadow(p)`). Both take Phase 1's cascades only: a system in the
  atlas path (`atlasSize`) is refused by name.

---

## 7. The surface query

### 7.1 The contract (Axion's)

Axion owns the query's type, as the walker's contract (`engine-and-game.md` §2), and composes every source's answer.
null-graph's `TerrainSurface` answers it for the ground. It matches the type by shape, without importing Axion: a
library never depends on its consumer.

| Query | Asks | Answers |
|---|---|---|
| **support** | A point `p`, a step-up `u`, a fall `d` | The highest point of `S` between `p.y − d` and `p.y + u`, with its normal; or none |
| **ray** | An origin, a unit direction, a length | The first hit on `S`: its distance, point and normal; or none |
| **contact** | A sphere | The deepest penetration into the solid below `S`: its depth and push-out normal; nothing when clear |
| **sweep** | A sphere from `a` to `b` | The first contact along the path: its fraction of the path, point and normal |
| **solid** | A point | The vertical distance to `S`, negative below it |

On a heightfield, support is NG-21's "height query", answered within a window. The window is what lets the companion's
pieces add surfaces without changing the contract.

**Common semantics.** All local input coordinates are finite and normalized to `[0,L)`; cross-cell endpoint
differences use bigint subtraction before bounded conversion. `up`, `down` and `length` are finite and nonnegative;
directions are unit length within a documented tolerance; sphere radii are strictly positive and at most 8 m.
Zero-length rays are misses; zero-length sweeps use contact. A sweep starting overlapped returns fraction 0.
Touching counts as contact with depth 0, within an absolute tolerance of 1 µm. S13: a sphere placed exactly r from a
face read as just clear in 227 of 500 cases, by at most 3.2e-14 m. Ray triangles are two-sided; ground normals face out of the below-ground
solid. Exact triangle ties use canonical global quad address then triangle index, not traversal order.

`out` is fully overwritten on every call: a miss sets `hit=false`, zero point/normal/material, ground source identity
and `distance=Infinity`. Support distance is `p.y − hit.y` (negative for a step-up); contact distance is nonnegative
depth; sweep distance is a fraction in `[0,1]`. For sphere hits, the point lies on the contacted surface, not the sphere
centre. `solid` is a signed **classification measure** (negative inside, zero boundary, positive outside), not an
SDF and never a safe advancement distance. With E5, it is `+Infinity` where the vertical probe has no retained triangle;
the open rim's lateral-wall/volume interpretation must be specified with the interior adapter before E5 ships.

### 7.2 The terrain's answers

All of them use §6.1's operations. A query that crosses a column border reads the neighbour's tiles, made on demand
if they are not cached (I1 makes them identical to the data worker's).

| Query | Algorithm | Cap |
|---|---|---|
| **support** | Finds the canonical finest quad and triangle, interpolates its 3 stored f32 samples, and checks the window; normal is the normalized triangle cross product | Reads 3 height samples once geometry is resident; boundary ownership fixed by global address |
| **ray** | A 2D DDA over the finest grid along the ray's projection (Amanatides and Woo), testing each quad's two triangles in order (Möller and Trumbore), to the first hit | `length ≤ 512 m`; at most `2·ceil(length/s_K) + 2` quads |
| **contact** | Enumerates quads under the sphere footprint; tests closest triangle face/edge/vertex features for centres outside. Below-ground centres require a separately defined deterministic recovery policy, not an unsupported claim that nearest-triangle depth is a global push-out | `radius ≤ 8 m`; at most `(ceil(2 radius/s_K) + 2)²` quads, plus §7.3 budget |
| **sweep** | Continuous swept-sphere/triangle tests against faces, edges and vertices in the swept horizontal AABB; choose earliest time, with initial-overlap handling. Never step by radius and infer a miss between samples | Path `≤ 64 m`, `0 < radius ≤ 8 m`; at most `(ceil((abs(Δx)+2 radius)/s_K)+2)·(ceil((abs(Δz)+2 radius)/s_K)+2)` quads, 2 triangles each; §7.3 budget may refuse |
| **solid** | `p.y` minus support's height at `(x, z)`, ignoring the window | 3 samples |

- **Tiles for queries (Q4, decided 2026-11-27).**
  - **The cache:** an LRU of finest tiles sized to the queried area, holding heights only: 18 KB a tile with the halo.
    The default is 256 tiles, 4.6 MB, enough for a 512 m square; 1,024 tiles cover 1 km. **As built (E2):** each tile
    also keeps its vertices' dominant materials (4.2 KB, for `SurfaceHit.material`) and the broad phase's block bounds
    (0.5 KB): 22.7 KB a tile, about 5.7 MB at the default.
  - **The provider:** `tiles` takes the tiles Axion's data worker already made, which are the same bytes (I1). The
    surface makes a tile only when none is handed over.
  - **Prewarming:** `prewarm` makes the walker's region ahead of the tick.
  - **What S13 measured:**
    - the walker and 1,000 agents take about 1 ms a tick with their area cached;
    - a 16-tile cache thrashes once agents spread past about 64 m: 2 s ticks at 256 m;
    - a miss inside a tick costs 1.5–6 ms, one tile made.
  - Agents far from the camera stand on coarse tiles anyway. A coarser query level for them is Axion's C10 question.
- **A broad phase (for E2).** At the caps, a contact (r = 8 m) costs 0.5 ms and a sweep (64 m path, r = 8 m) reaches
  about 26,000 quads (S13). Before testing triangles, E2 culls quads by per-block height bounds. The walker's own calls
  cost 3–7 µs.
- **Bounds and refusals.** A call beyond a cap throws, naming the cap (§10). The caps fit the walker, the camera and
  the bodies of C12; a larger need is a design change, not a silent truncation (I7).

The DDA bound counts projection crossings: `ceil(abs(dx)·length/s_K) + ceil(abs(dz)·length/s_K) + 2`, bounded
by the looser table expression. Include edge/corner and vertical-ray cases explicitly. Radius-step sampling followed
by bisection is rejected: both endpoints can be clear despite an intervening hit.

**S13 specified the predicates** (`test/spikes/terrain/lib/surface.js`). They agree with brute force and dense sampling
in every case tried, a 3 m knife-edge ridge included:
- ray: Möller–Trumbore, two-sided, edges included;
- contact: Ericson's closest point on a triangle;
- sweep: Fauerby's continuous test, with the initial overlap first, then the face by plane distance, then each vertex
  and edge by the lowest root of its quadratic in `[0, 1]`;
- ties: the canonical quad and triangle;
- tolerance: 1 µm for touching.

For a centre
deep inside the ground, the first implementation may use vertical recovery at `(x,z)` (depth `h + radius − y`,
normal +Y), explicitly labelled recovery rather than minimum translation; Axion must accept that policy at Q10.

### 7.3 Work budgets and readiness

The geometry caps do not bound stamp-source callbacks or cold tile generation. Defaults and their measured limits
are settled by S13: maximum candidates per column, corridor points/image bytes, columns visited, newly generated
samples, triangles tested and cache bytes. Each limit is validated before expensive work where possible. The source
callback is caller-supplied code and must meet its own bounded-time contract; the library cannot preempt it.
Expose diagnostics for generated samples, candidate stamps, cache misses and tested triangles. A budget refusal is a
named error, **not** `hit=false`. Prewarm the walker's swept region before a tick; Axion stalls if its query cannot
complete within the accepted budget. A warm support reads 3 heights, but a cold one can generate an entire tile.
S13's costs, warm in Chrome's worker:

| Call | Cost |
|---|---|
| support | 0.28 µs |
| walker's contact | 3.3 µs |
| walker's sweep | 6.2 µs |
| 8 m ray | 3.6 µs |
| cold support (one tile made) | 2.4 ms median, 6.4 ms at most |

Those are the budget's basis.

**As built in E2 (2026-11-27):**
- **The budget:** a call may make at most `maxNewTiles` tiles, 4 by default. A contact or sweep counts the tiles its
  footprint lacks (after asking the provider) before making any, and is refused by name if they are too many. A ray
  counts as it walks. `prewarm` has no budget: making tiles is what it is for. `maxNewTiles: 0` makes a surface that
  never generates, for ticks that must find everything prewarmed.
- **The broad phase:** blocks of 8 × 8 quads keep their corner heights' range. A contact or sweep skips a block whose
  range misses the sphere's vertical reach (1 µm wider); a triangle lies within its corners' heights, so nothing is
  lost (EH6 against brute force).
- **The vertical frame:** heights convert to the query cell's frame with one rounding for any cell. Up to |cell.y| =
  2^31 by a Number subtraction, and beyond it exactly, through a bigint split. A walker 2^40 cells up still gets
  support's exact answer (EH6).
- **Diagnostics:** `stats` counts tiles made and handed over, cache misses, quads read and triangles tested. Candidate
  stamps are the source's to count, since `makeTile` calls it.
- **A sweep's start:** it counts as overlapped at a distance ≤ r, without contact's 1 µm. So a walker resting exactly
  on the ground may read 0 by rounding: Axion's walker sweeps from a lifted pose (C9's skin).
- **Costs, warm, under Node, EH11 run alone:** support 0.62–0.67 µs, the walker's contact 2.5–3.0 µs, its sweep
  5.6–5.9 µs, an 8 m ray 5.0–5.1 µs, and 1,000 agents' supports with the walker's sweep 0.76 ms a tick. EH11 holds S13's
  costs as a budget with ten times their margin.

---

## 8. Memory, time and streaming

The analysis's estimates (§3 there), against what E0.1 measured on 2026-11-27 (Results):

| Item | Estimate | Measured |
|---|---|---|
| A tile | Heights `(N + 3)²·4` = 17.9 KB; weights `(N + 1)²·4` = 16.9 KB; ≈ 35 KB | As estimated (S11) |
| Resident in the render worker | ~100 tiles, ≈ 3.5 MB | 161–177 tiles needed, 5.4–6 MB; 8.5 MB with the LRU's headroom (S11) |
| A tile's generation, including its halo | ~1–2 ms in V8, at 0.2–0.4 µs a sample | Noise alone 1.1 ms (0.25 µs a sample); 3.5 ms with the line's corridors; up to 15 ms for a level-0 tile (S11) |
| Riding at 60 km/h | ~4–8 new finest tiles a second, ≈ 1–2% of one data worker | 3.3 finest and 7.5 in all a second; 2.7% of one worker, 23–28% in the worst second (S11). With the library and a 1 s lookahead: 2.5–2.6%, 22–25% in the worst second, every tile ready at least 0.79 s early (EG4, E3.4) |
| Selection per frame | Tens of quadtree nodes on the render worker's CPU | About 100 tiles drawn; 0.5 ms with balancing in the spike's code (S12) |
| Drawing at 1080p | Not estimated | 2.1 ms on the AMD iGPU, 0.4–0.65 ms on the GTX 1650, for 87 tiles (S12) |
| The query | Support, about 0.1 µs from a cached tile; the cache, ≈ 560 KB | Support 0.28–0.34 µs; the cache 256 tiles of heights, 4.6 MB (S13, Q4) |
| A coarse tile's material slope (§6.5) | Four more evaluations a sample, when a rule's slope band matters | Central differences: 4.2–4.9 times the tile, the ride 7–9% of one worker on average and 81–139% in its worst seconds. **As built (Q17's gradient): 3–34% over no slope, the ride 2.5% on average and 22–23% in its worst second** (E1) |

---

## 9. Tests

| ID | Where | Checks | Expected | Catches |
|---|---|---|---|---|
| EH1 | Headless | 26 golden tiles, all levels, columns near 0, ±(2^31 ± 1), ±2^40, ±2^62 and the ends of i64; the f64 heights of the point function at 121 samples of each tile (3,146); the fixture columns' bounds; 200 surface answers (E2) | Hashes equal the committed goldens | Any change to the evaluation not marked by `recipe.version` |
| EH2 | `npm run test:terrain:engines`: Node, Chrome and Edge, the SpiderMonkey shell (Firefox's engine) and Bun (JavaScriptCore), JIT and interpreter, as S10's runner does; two repetitions each | EH1's tiles, f64 heights, bounds and surface answers, hashed in the engine | Every engine's hashes equal the committed goldens | An approximated function or an engine-dependent operation (the portfolio's `layout.ts` differs between all four families at f64: S10). The f64 heights are what catch it: f32 tiles hid a `Math.exp` in every engine (E1) |
| EH3 | Headless, two `worker_threads` | The tiles in three random orders, and split over two workers, each in its own order | The golden bytes, not a first pass in the same thread: a leaking cache is stable once warm | Hidden state: a cache leaking into results, RNG state, a fresh instance's first use |
| EH4 | Headless | 1,000 random adjacent pairs: same level, levels `k` and `k + 1`, across columns, across the 2^32 lattice carry | Shared samples bit-identical | Seams; a broken nesting (a level's grid offset); a carry bug |
| EH5 | Headless | 10,000 random columns with stamps: every sample against `B(κ)`; 1,000 cells declared empty against their samples | Inside; none in an empty cell | Bounds that miss a stamp or an octave (I9) |
| EH6 | Headless (`test/terrain-surface.test.mjs`) | Support against barycentric heights of corners from the point function; ray, contact and continuous sweep against brute force over every triangle in a box 2 m wider, on S rebuilt from `makeTile` with its own lookup; dense walks and dense sweep sampling; a knife-edge ridge, touching spheres, starts overlapped, deep recovery, column borders, a cell 2^40 up | Bit-identical answers (point, normal, distance, material); touching within 1 µm counts; no earlier crossing, no sweep outside its dense bracket, no tunnelling | Wrong diagonal, tunnelling, wrong feature/root or recovery semantics, a broad phase that drops a triangle, a cache keyed wrong, a frame converted wrong |
| EH7 | Headless | Stamps shuffled, each op alone, the point-function property (a tile equals per-point evaluation), duplicate ids | The same bytes; each op as §6.5 says; duplicates refused | Order dependence; a stamp reading neighbours |
| EH8 | Headless | Columns at ±(2^31 ± 1), ±2^40, ±2^62; layers with `λ > L`; samples either side of every lattice carry | Exact against a slow `bigint` reference | f64 world coordinates; 32-bit truncation (the portfolio's `x \| 0`) |
| EH9 | Headless | The `null-graph/terrain` source scanned for forbidden names (§6.1) and for GPU imports | None | A `Math.sin` or a `**` slipping in; GPU code in the CPU entry (I10) |
| EH10 | Headless | Each entry bundled alone; an app importing neither; size lines | No GPU code in the CPU bundle; nothing of either in the app; sizes within their lines | Coupling the two entries; bloat in unrelated apps |
| EH11 | Headless | Every query past its cap; the budget (`maxNewTiles`), the provider and `prewarm`; work counters at the caps; S13's costs, warm, with ten times their margin | Refused, naming the cap or budget, before any tile is made; counters within §7.2's bounds; costs within the budget | An unbounded query (I7); generation inside a tick that should find its tiles prewarmed |
| EH12 | Headless | The guide's example: type-checked against `dist`'s declarations, bundled, run on a mock (as R29) | Passes | Guide drift (E4) |
| EH21 | Headless (`test/terrain-draw.test.mjs`) | `selectTiles` over 300 frames: residency 1, 0.85 and 0.6 (roots 1, 0.9 and 0.75), drawn afresh each frame (evictions); cameras low and high, by column borders and corners, and 2^40 cells up | Each ready column covered exactly once and an unready one not at all; every tile and its ancestors resident; no edge joining levels more than one apart; a flag exactly where the neighbour is one level coarser; every shared edge the same polyline, bit for bit, through the vertex stage's function (S12's model, emulated f32); with everything resident, the pure distance cover | Residency-induced cracks missed by same-level sample tests; missing flags; a split before its children are resident |
| EH22 | Headless and GPU | Corridor landscape and unrelated stepped plateau, unchanged adapter. As built (E3.5): the plateau unlike the corridor in every size a recipe gives (L 256 against 1,024 m, N 16 against 64, K 3 against 5); one adapter module for both, headless and drawn | Same API works: tiles equal to the point function, support bit for bit against the triangles, the data's own heights, no hole and the finest level within 1 mm drawn; a consumer bundle carries what it uses (generation and the query: no draw, no core; selection alone: no draw, no shader text, no gl-matrix); the declarations name no game (a guard) | A configurable API concealing game policy; a size taken from one recipe; load-time work in an entry |
| EH23 | Headless | The material slope (Q17): `sampleGradient` at 2,000 points, near every fixture stamp and in far columns; every own vertex of three tiles from level 0 to the finest | Its height is `sampleHeight`'s, bit for bit; its gradient matches central differences (1e-5), or at a crease or lattice line a one-sided difference (1e-4) on one side, for at most 1% of points; each tile's weights equal §6.5's schema applied in the test, independently, to the tile's heights and that slope | A wrong term of the gradient; a tile's slope that is not the point function's; weights that leave the schema |
| EG1 | Node/Dawn AMD and NVIDIA; Chrome AMD | A camera sweeping hills at grazing angles, tiles streamed in random order, over a magenta background | Zero magenta pixels | Cracks between levels or columns; holes while streaming (I4) |
| EG2 | The same | A debug variant writes each pixel's interpolated world `x`, `y`, `z` to an `rgba32float` target. At 1,000 finest-level pixels, support at that `(x, z)` is compared with `y`. Depth is not used: at 50 m its precision is about 1.5 mm | Within 1 mm | Two surfaces (I5); a GPU diagonal differing from §6.3's |
| EG3 | The same | As built (E3.3): one pose on an x, z, corner and vertical cell border, drawn from the cell on either side (2^-20 m short of the border below it: the border itself as an f32); the same tiles resident; ranges of 61.3 m doubling, so that no tile distance ties with a range; the vertical crossing over ground lifted to 1,004 m | The same tiles and edges drawn; each pixel's ground within 1 mm of the other frame's surface along its normal, plus 1/256 of the pixel's footprint (the raster's sub-pixel snapping); each pixel column's horizon within 1 pixel; no seam; the colour change recorded. Cancellation: EG2 at columns 2^40 and −2^62 within 1 mm | Rebase jumps and large-coordinate cancellation (I8) |
| EG4 | Node/Dawn, a worker | A 6 km ride at 60 km/h, generation in one worker, a camera on the line | Every tile ready before it is selected; the worker's busy share within S11's margin | Generation that cannot keep up (C13's question) |
| EG5 | Chrome, both GPUs, 1080p | The ride's frame times with the default ranges | Within D17 (16.7 ms GTX 1650, 33 ms AMD iGPU) | Drawing too costly |
| EG6 | The same | As built (E3.3): flat ground and a 25 m ridge under a sun 31° up, four views; a system with no receiver bias and no normal offset, so the casters' own bias is the only guard; the shadow term drawn as white or black, pixels placed by a position pass | Silhouette agreement: on ground facing the sun, every pixel lit or shadowed as the surface query's ray toward the sun says, beyond 0.5 m of the shadow's edge. No acne: the sun-facing flank and the ground east at least 99% lit. Lifecycle: one batch per cascade, also for overlapping calls; removed by destroy(), also during the compile, and then no shadow; another system and the atlas path refused by name | Missing, shifted or self-acne casters; shadows not received; leaked or doubled batches |

Every test is seen failing first. EH1, EH4 and EH8 against a mutated hash and an offset grid; EH5 with an octave left
out of the bounds; EH6 with the other diagonal; EG1 with the all-children rule removed; EG2 with the GPU's diagonal
flipped; EH23 with each term of the gradient wrong, and EH4 with a slope that depends on the level (Results, "Q17
built"); EH6 and EH11 with ten faults of the surface, EH10 with a surface kept alive by a side effect (Results, "E2").

---

## 10. Errors

Each refusal names what is wrong and the way out, as every module here does.

| Situation | Message |
|---|---|
| A recipe's lattice not a power of two | `TerrainRecipe: layers[1].lattice 3 is not a power of two between 2^-4 and 2^20.` |
| Too many octaves or layers | `TerrainRecipe: layers[0].octaves 12 is above 8.` |
| A cell size the levels cannot divide | `TerrainRecipe: cellSize 1000 is not a power of two between 64 and 65536.` |
| A non-finite number anywhere | `TerrainRecipe: layers[2].amplitude is not finite.` |
| A stamp too large | `Stamp 17: its extent, 2,000,000 m, is above 2^20 m; split it.` |
| A degenerate shape | `Stamp 4: a corridor needs at least 2 points.` |
| A `hole` before the companion's E5 | `Stamp 9: 'hole' is the terrain pieces' phase E5, not built.` |
| Two stamps with one id in a column | `StampSource: id 12 appears twice for column (3, -4).` |
| A stamp anchored far from its shape | `Stamp 3: it reaches 3,000,022 m from its anchor's origin, beyond 2^20 m; anchor it at a column under its shape.` |
| A cell axis outside i64 | `makeTile: column (9223372036854775808, 0) is outside the signed 64-bit range of cell axes.` |
| A point outside its column | `sampleHeight: x 1040.5 is outside [-16, 1040], the column and its halo; ask the column that holds the point.` |
| A tile outside its level | `makeTile: tile (5, 1) is outside level 2's 4 × 4.` |
| A query past its cap | `TerrainSurface.ray: length 900 m is above 512 m.` |
| A query past its budget (E2) | `TerrainSurface.contact: it needs 4 tiles not made yet, above maxNewTiles (1); prewarm the region before the tick, or raise maxNewTiles.` |
| A point outside its cell (E2) | `TerrainSurface.support: p.x 1024 is not in [0, 1024); normalize the point into its cell.` |
| A prewarm larger than the cache (E2) | `TerrainSurface.prewarm: a square of half-side 100 m needs 49 tiles, above cachedTiles (4); raise cachedTiles or prewarm less.` |
| The atlas full | `TerrainDraw: the atlas holds 256 tiles; raise atlasTiles or shorten the ranges.` |
| A material without its function | `TerrainDraw: material WGSL does not define fn terrainColor(p: vec3f, n: vec3f, w: vec4f) -> vec3f.` |
| Casting into a second system (E3.3) | `TerrainDraw.casters: it already casts into another ShadowSystem; destroy this draw or use a second one.` |
| A system in the atlas path (E3.3) | `TerrainDraw.casters: this ShadowSystem uses the shadow atlas (atlasSize); the terrain casts into and receives the cascades only, so give it a ShadowSystem without atlasSize.` (receiving: `TerrainDraw: options.shadows uses the shadow atlas …`) |
| A draw used after destroy() (E3.3) | `TerrainDraw: it was destroyed.` (also a `casters()` call whose compile `destroy()` overtook) |

---

## 11. Touchpoints

| Change | Required? | Fallback, and its cost |
|---|---|---|
| null-graph: two entries in `build.js` and `package.json`; size lines; `docs/api/terrain.md` | Required | — |
| **Axion C9 and C12:** the surface query's type, owned by Axion, with `TerrainSurface` as the ground's adapter | Required to adopt | D16's port of the portfolio's height function behind the same type: it works, without levels of detail, and without agreement across engines until §6.1 is applied to it |
| **Axion C13:** a content source answering "may this cell hold anything" before generating, from `cellMayHoldGround`; and terrain requested per column, not per cell (§6.6) | Required to skip empty cells | Generate and return an empty manifest: a request and a worker round trip for each empty cell (9 to 18 of 27) |
| **Axion's data worker:** the terrain registered as a generator, in the game's worker entries (Axion's D10) | Required | — |
| **Axion's render worker:** `TerrainDraw` in its scene pass, with the camera's cell and local position each frame | Required for E3's drawing | Axion meshes tiles itself into RenderCore, with skirts and no morph |
| Axion's D6 (culling) | Not needed: the terrain selects its own tiles | — |
| Nekobin: the recipe and stamps, the corridor built from its network | Required (game data) | — |
| The portfolio | None (D13) | — |
| null-graph's shadows | None: `getCascade` exists (1.3.1) | — |

---

## 12. Build order

| Step | Builds | Exit | Size |
|---|---|---|---|
| **E0.1, the spikes** | S10–S13 in `test/spikes/terrain/` (the analysis's §8), scripts only | Each spike's numbers in Results; Q2–Q6 decided from them by the user | **Done 2026-11-27** in one day; Q2–Q6 decided the same day |
| **E1, the ground on the CPU** | `null-graph/terrain`: §6.1–§6.6 | Schema gate closed; EH1–EH5, EH7–EH10 and EH23, each seen failing first; EH2 in four engines; a size line | S–M. **Closed 2026-11-27** |
| **E2, the terrain's answer** | `TerrainSurface` (§7) | EH6, EH11; S13's costs kept as a budget check | S. **Closed 2026-11-27** (Results, "E2") |
| **E3, drawing** | `null-graph/terrain/draw` (§6.7) | EH21–EH22; EG1–EG6 on Node/Dawn AMD and NVIDIA and Chrome AMD, no WebGPU error; EG5 within D17 | M, in five phases (below). **Closed 2026-11-27** |
| **E4, the guide and the release** | `docs/api/terrain.md` and its checked example (EH12); the release note; the agent kit; target 1.3.1 (Q8, decided) | `test:agent-kit`; every headless suite; the GPU matrix | S. **Built 2026-11-27, as 1.3.2** (Results; Q8) |
| **E5–E7** | The companion's pieces, each when a line pulls it | The companion's exits | S–M each |

**E3's phases** (2026-11-27):

| Phase | Builds | Exit |
|---|---|---|
| E3.1 | `selectTiles` and `terrainRanges` (§6.4: selection, balancing, the edge rule's flags), CPU only, in `null-graph/terrain/draw` | EH21. **Built 2026-11-27** (Results) |
| E3.2 | `TerrainDraw`: the atlas, the shared grid mesh, the instances, the vertex stage (canonical positions, the edge rule, the morph, the normal), the material hook (Q7) | EG1 and EG2 on the three hosts, no WebGPU error. **Built 2026-11-27** (Results) |
| E3.3 | Shadows (`casters`) and the rebase | EG6, EG3. **Built 2026-11-27** (Results) |
| E3.4 | The ride's budget | EG4, EG5 within D17. Its design: [`terrain-ride-design.md`](./terrain-ride-design.md) (R1 and R2 decided by the user: the loop in the test; the worst second ≤ 50%). **Built 2026-11-27** (Results) |
| E3.5 | Two unrelated recipes through the same adapter; the draw entry's size line | EH22; EH10. **Built 2026-11-27** (Results) |

**The cut line.** Nekobin's stretched line (N1.5) needs E1–E3. Axion can adopt E1–E2 first, meshing tiles itself (the
fallback in §11), and swap to E3's drawing after.

**Deferred.** Each comes back only with a consumer that pulls it and its own design:
- volumetric terrain;
- clipmaps;
- generation on the GPU;
- erosion and hydrology; water;
- vegetation, which is Axion's C8 scatter;
- triplanar and splat textures (Q7);
- the far field (S16, Q9);
- reading the ground from GPU agents: the field sensor of `plan.md` §5 item 17, with S17;
- planet-scale terrain;
- real-time and multiplayer edits.

---

## 13. Where this refines the parents

| The parent says | This proposes |
|---|---|
| NG-21: "a height query on the CPU, pure and deterministic" | The surface query, whose support is a height query on a heightfield; the ground's answer in `null-graph/terrain` |
| NG-21's split: null-graph provides "seeded heightfield chunks, crack-free LOD seams, a triplanar material, shadows" | The same, plus the CPU module (generation, bounds, the query), and a material hook in place of a triplanar material |
| `architecture-tree.md`: "Heightmap + clipmap LOD"; "Heightfield shared with physics" | A CDLOD quadtree per cell; the heightfield shared with any CPU consumer through `TerrainSurface` |
| `plan.md` §3: E0's questions (CPU or GPU, shape, level of detail, agents) | CPU for content and queries, the GPU for drawing; (b); CDLOD per cell; Axion's agents through support, GPU agents through item 17's field sensor |
| The analysis's T1 | §6.1's list, verified against ECMA-262; integer lattices from `bigint` columns |
| Axion's D16: port the portfolio's height function now | Port it behind the surface query, so adoption is an adapter change |

---

## 14. Open questions

1. **Q1, the entries.** `null-graph/terrain` (CPU, no GPU) and `null-graph/terrain/draw` (GPU), as §3 lays them out.
   **Decided by the user, 2026-11-27: accept the separate CPU/GPU entries.** CPU-only consumers must not import
   or initialize WebGPU. This settles the entry boundary, not the remaining algorithm and query decisions.
Q2–Q6 were decided by the user on 2026-11-27, from E0.1's spikes and their recommendations: "yes u can accept
recommendations and continue".

2. **Q2, the level-of-detail method.** **Decided: CDLOD with S12's balancing pass and edge rule; no skirts** (§6.4,
   §6.7).
   - **Why:** local morphing alone, with skirts as the fallback, was the proposal. S12 found it leaves real gaps at
     these ranges.
   - **The measured scheme:** no holes in the model (0 of 67,090 shared edges), and none on either GPU or in Chrome
     (0 of 960 frames each). It takes 2.1 ms at 1080p on the AMD iGPU and 0.4–0.65 ms on the GTX 1650.
3. **Q3, the tile's geometry.** **Decided: `N = 64`, `K = 5`** (0.5 m at the finest level) for `L = 1,024`, as
   proposed.
   - S11 measured all three sizes at one worker 2–4% busy while riding.
   - N = 32 needs three times the tiles; N = 128's tiles take 17–50 ms and twice the memory.
4. **Q4, where queries get tiles.** **Decided:**
   - an LRU of finest tiles sized to the queried area: 256 by default, 4.6 MB of heights, enough for a 512 m square;
   - a provider hook, so Axion can hand over the tiles its data worker already made;
   - `prewarm` for the walker's region (§5.2, §7.2).

   The proposal was 16 tiles made on demand. S13 found it thrashes once agents spread past about 64 m: 2 s ticks at
   256 m.
5. **Q5, the arithmetic rule.** **Decided: §6.1's list as written**, `sqrt` allowed; `**` and §21.3.2's list
   forbidden. Two additions:
   - constants and data of at most 17 significant digits;
   - the supported runtimes are those EH2 verifies, re-run on each release.

   S10 found every allowed operation exact in V8, SpiderMonkey and JavaScriptCore, and every forbidden function, and
   `**`, different between engine families.
6. **Q6, the noise.** **Decided: value noise with lacunarity exactly 2, a salt per octave, and a dyadic offset per
   octave and axis** (§6.2).
   - S11's pictures showed straight creases where the octaves' lattice lines coincide; the offset removes them, is
     exact and costs nothing.
   - It is close to the portfolio's look but not identical. Gradient noise comes later, if a look asks for it.
7. **Q7, the material.** A WGSL hook (`terrainColor`) owned by the game's look, plus a default by weights; triplanar
   textures only when a look pulls them. **Decided by the user, 2026-11-27: as recommended** (the hook and a default),
   chosen over built-in triplanar textures and over default colours alone.
8. **Q8, the version.** **Decided by the user, 2026-11-27: target 1.3.1**, rather than the proposed 1.4.0.
   Keep the current package version; this records the delivery target, not completed implementation or publication.
   **Superseded the same day, in E4:** npm received 1.3.1 on 2026-11-26 (Axion's lock file resolves it from the registry)
   without the terrain, and a version cannot be republished. Asked, the user chose 1.3.2 ("1.3.2 (Recommended)"), over
   1.4.0 and over no bump yet.
9. **Q9, the far field.** Not built, unless S16 shows the stretched line's views need ground past the neighbourhood.
   *Recommended.* **Open.** Axion asked for it on 2026-11-30 (NG-37, levels above a column's root); it waits for a
   design of its own after a spike ([`terrain-streaming-requests-design.md`](./terrain-streaming-requests-design.md) §7).
10. **Q10, the query's type.** Axion owns it; `TerrainSurface` matches it by shape and imports nothing of Axion's.
    *Recommended.* **Open.**

(Q11–Q16 are the companion's.)

17. **Q17, the material slope (raised 2026-11-27 by E1's measurement).** **Decided by the user, 2026-11-27: B, the
    analytic gradient** ("ok yes u can choose analytic graident and continue"); built the same day (§6.5, Results, "Q17
    built"), the anchor offset converted once a stamp with it. The question as it was put:

    §6.5's schema gate fixed the slope as the
    central difference at the finest spacing, at every level, so that materials agree across a level's edge, and asked
    E1 to measure what that costs at coarse levels (Results, "E1, continued").
    - **A. As written.** No change. A coarse tile costs 4.2–4.9 times as much. S11's ride takes 7–9% of one worker on
      average and 81–139% in its worst seconds (column crossings). Axion's streaming would need a column of prefetch,
      or a second data worker, to keep up.
    - **B. The analytic gradient (recommended).** The slope is the exact gradient of `h`, carried beside it through
      the octaves and the stamps by the chain rule:
      - for value noise, a polynomial of the same four lattice values (`fade'(f) = 6f(1 − f)`);
      - for stamps, the distance's gradient inside the falloff, a corridor's slope along its segment, an image's
        bilinear slope.

      It uses §6.1's operations only, is level-independent by construction, and needs no evaluation beyond the
      sample's own. The prototype (`test/spikes/terrain/e1/analytic.js`):
      - costs 0–18% a tile at every level;
      - gives S11's ride 2.6% on average and 25% in the worst second;
      - keeps heights bit-identical to `makeTile`'s;
      - agrees across levels at 35,832 vertices.

      What changes:
      - the finest level stops reading its halo for the slope (the draw still reads it, for normals);
      - the weights change at every level, so the goldens are written again (format 1 has not shipped);
      - about 120 lines in `ground.ts` replace the four grids;
      - the size line moves, by an estimated 0.3–0.5 KB min+gzip (to be measured).

      A crease in `h` (a corridor's bend, an image's grid line) gives a material edge either way.
    - **C. One-sided differences:** two grids instead of four. Not measured: about 2.9 times by count. Worse than B
      everywhere.
    - **D. Each tile's own spacing (S11's way):** the cheapest. But materials then change across a level's edge and
      while a tile morphs, which is why the gate chose the finest spacing.

    With A or B, the anchor offset can be converted once a stamp rather than once a sample. That gives the same bits and
    takes 20–25% off a coarse tile in Node (seen in the prototype). **Decided: B.**

---

## Results

**2026-11-26, Draft 2 review (documentation only).** Revised contracts and acceptance gates; no terrain implementation,
S10–S14 spike or GPU acceptance result is claimed. Arithmetic and device-limit references were rechecked against
ECMA-262's Math object and WebGPU's limits sections. The referenced `pass-graph-loop-design.md` was not found in
this repository; the formal invariant/property/test structure already present here was retained.

Each step appends its own here: the numbers, the GPU and browser, the commands, the evidence paths, and what was not
run.

### S10, determinism across engines (2026-11-27)

The user started E0.1 with "can u start with terrain-design build-order". The spike is `test/spikes/terrain/s10/`
(`npm run spike:s10`).

**What it runs.** The spike evaluator in `test/spikes/terrain/lib/` covers the §6.2 lattice, value noise, the §6.5
stamps and tiles, and the portfolio's ground ported to exact operations. The payload is one bundled script that every
engine runs unchanged. It includes the portfolio's `layout.ts` as it is, at `fbda59c81b28`.

**The run.** The user ran it on all nine configurations:

    npm run spike:s10 -- --out test/spikes/terrain/s10/out/run-2

| Run | Engine |
|---|---|
| node | Node 24.12.0, V8 13.6.233.17 |
| node-jitless | the same, `--jitless` |
| bun | Bun 1.4.5 (JavaScriptCore, WebKit `d6375c72`) |
| bun-nojit | the same, `BUN_JSC_useJIT=0` |
| sm | the SpiderMonkey shell of Firefox 161.0 |
| sm-interp | the same, `--no-blinterp --no-baseline --no-ion` |
| chrome | Chrome 158, headless |
| chrome-jitless | the same, `--js-flags=--jitless` |
| edge | Edge 158 |

**Where the engines came from.** The SpiderMonkey shell (`jsshell-win64.zip`) and Bun (`bun-windows-x64.zip`) are in
`D:/orion-realms/js-engines/`. Both checksums match the publishers' SHA-256 lists. The auto-mode classifier would not
let Claude run them, so the user ran the spike.

**Evidence.** `out/run-2/summary.md` and `results.json`; each engine's raw bytes are in `<engine>.json` (27 MB each,
git-ignored). Run-1, V8 only and on an earlier bundle, is superseded.

**Not run:**
- **Firefox** is not installed. Its engine ran as the shell.
- **Safari** needs a Mac. JavaScriptCore there may take the approximated functions from Apple's libm, so its W2 need
  not match Bun's. Its exact operations were not checked either; EH2 should add it when a Mac is available.

**W1, the allowed operations, against an exact BigInt reference.** The reference is `reference.mjs`. It reproduces 24
known facts and calls none of the operations it checks. **0 of 65,761 results differ from ECMA-262, in each of the
nine runs.**
- `sqrt`: 6,015 inputs, among them 3,000 doubles just below and just above the square of a midpoint between two
  doubles. These are the hardest cases to round.
- `fround`, DataView's `setFloat32` and `Float32Array` stores: 7,921 inputs, with exact f32 ties, subnormals and the
  overflow threshold.
- `+ − × ÷ %`, `min` and `max`: 2,224 pairs, with exact ties and subnormal results.
- `floor`, `ceil`, `trunc`, `round`, `abs` and `sign`: 2,324 inputs, with `0.49999999999999994` and `−0.5`.
- `| 0`, `>>> 0`, `imul`, `clz32`; `Number(bigint)`, with exact ties.
- `Number`, `parseFloat` and `JSON.parse` of 360 numerals with more than 20 significant digits. ECMA-262 lets an
  engine read only 20 digits; none did.
- BigInt `asUintN`, `asIntN`, `>>`, `/`, `%` and `×`: the same digest in every run.

**W2, §21.3.2's implementation-approximated functions (all 22 but `random`) and `**`: every one differs between at
least two engine families.** There are four families: V8 13.6 (Node), V8 in Chrome 158, SpiderMonkey 161 and JavaScriptCore (Bun).
Each function had 2,059 or 2,129 inputs. In every family, the interpreter agrees with the JIT, and Chrome agrees with
Edge.

| Groups of identical results | Functions | Worst |
|---|---|---|
| Node · SpiderMonkey and Bun · Chrome | `sin`, `cos`, `tan` | 1 ulp |
| Node and SpiderMonkey · Bun · Chrome | `asin`, `acos`, `atan`, `cosh`, `asinh`, `acosh`, `atanh`, `exp`, `expm1`, `log1p`, `cbrt` | 2 ulp |
| Node and SpiderMonkey · Bun and Chrome | `tanh`, `log`, `atan2` | 2 ulp |
| All four apart | `sinh` | 2 ulp |
| Node · Bun and Chrome · SpiderMonkey | `log10` | 2 ulp |
| Node and Chrome · Bun · SpiderMonkey | `pow`, `**`, `hypot` with 2 and 3 arguments | 4 ulp (Bun's `pow`) |
| All but Bun (2 inputs) | `log2` | 1 ulp |

**Correct rounding, checked exactly** (integer cube roots, and a 320-bit series for `exp`), over 2,059 inputs each:

| | Chrome 158 | Node 24 | SpiderMonkey 161 | Bun 1.4.5 |
|---|---|---|---|---|
| `cbrt` not correctly rounded | 0 | 178 | 178 | 613 |
| `exp` not correctly rounded | 0 | 146 | 146 | 7 |

Node and SpiderMonkey miss on the same inputs, since both use fdlibm. Chrome 158's V8 has moved to correctly rounded
results, so these functions changed their bytes between two releases of one engine. Bun uses a third library.

**Integer powers.**
- **`x ** 2`** equals `x * x` on all 4,096 inputs, everywhere.
- **`Math.abs(x) ** 3`** gives different results in different engines. SpiderMonkey and JavaScriptCore compute it
  by multiplying, so it always equals `a * a * a`. V8 rounds once, and differs from `a * a * a` on 1,050 of 4,096
  inputs.
- **`Math.sqrt(x*x + y*y)`** is the same everywhere, being made of exact operations. `Math.hypot` differs within
  every engine: on 245 to 535 of 2,129 inputs.

**W3, the portfolio's ground as it is: 16 tiles (71,824 samples) and the mesh it draws.**
- **f64 heights:** the families differ in every one of the 16 tiles, by up to 390 samples a tile and up to 256 ulp.
  The road's sines are amplified through the noise.
- **Stored f32 values,** in the tiles and in the 2,169,608 floats of `buildTerrain`'s mesh: identical in all nine.
  This is chance. f32 rounding hides an f64 difference of k ulp except with probability of about k·2^−29.

**W4, the exact candidate and the exact port:**
- **The candidate's 26 tiles** are the same bytes in all nine runs and in both repetitions of each: f64 heights, f32
  heights and slope cosines. They cover 13 octaves in four layers, one layer above L, six stamps of every shape, and
  columns to ±2^63.
- **Shared samples:** the 9 tile pairs share 3,673 samples, all bit-identical in every run. The pairs cross columns at
  x = 0, 2^31, 2^40 and 2^62, with stamps on the borders, and join levels 3, 4 and 5.
- **EH7's checks pass in every run:**
  - every sample of three tiles evaluated alone equals the tile's sample;
  - a reversed source, and every stamp in the world, give the same bytes;
  - a duplicate stamp id is refused.
- **The hash:** MurmurHash3_x86_32 over §6.2's 12 words matches all 15 published vectors. The lattice reference
  vectors agree in every run and are committed as `test/spikes/terrain/s10/lattice-vectors.json`. That is the
  constants and vectors §6.2 asks S10 to fix.
- **The portfolio's exact port** (`lib/portfolio-exact.js`):
  - it is the same bytes in all nine runs;
  - its heights lie within 4.3e-14 m of the original's;
  - its drawn mesh equals the portfolio's in every engine: 0 of 2,169,608 floats differ.

  Its polynomials are within 1.0e-15 for `sin`, 8.9e-16 for `cos`, and 2.2e-16 relative for `exp`.

**Speed** (warm, the second repetition), as milliseconds for the portfolio's ground / the candidate with the port:

| Node | Bun | SpiderMonkey | Chrome | Edge |
|---|---|---|---|---|
| 419 / 576 | 367 / 509 | 680 / 716 | 431 / 452 | 483 / 489 |

- Each interpreter is 30–65× slower than its JIT on the warm repetition.
- SpiderMonkey's timed work took about 5 s of its 54 s. The rest is serializing and printing 27 MB of JSON.
- A level-5 tile of the candidate, with its halo, takes 1.9 ms warm in Node. S11 measures cost properly.

**What this settles, for Q5:**
- The arithmetic rule of §6.1 holds as written in V8, SpiderMonkey and JavaScriptCore.
- `sqrt` is correctly rounded on its hardest inputs in all three.
- Everything §21.3.2 lists has to stay forbidden, and so does `**`: even an integer power of 3 differs between
  engines.

Two refinements for E1:
1. **Constants and data:** at most 17 significant digits. No engine truncated after 20, but ECMA-262 allows it.
2. **The supported runtimes:** the versions S10 verified, re-checked by EH2 on each release. There is no reason to
   ship a software `sqrt`.

**For Axion's D16:**
- **The portfolio's ground is not the same function in any two engine families.** Its stored values agreeing here was
  luck.
- **The exact port is a drop-in:** it gives the portfolio's mesh bit for bit, and the same bytes everywhere.

### S11, the heightfield's cost and look (2026-11-27)

`test/spikes/terrain/s11/`. Run: `node test/spikes/terrain/s11/run.mjs --out test/spikes/terrain/s11/out/run-1`.

**The setup.**
- **Hosts:** the work ran in a Node 24 worker thread and in a Web Worker of headless Chrome 158, on a page that is
  cross-origin isolated.
- **The recipe:** the portfolio's valley written in §5.1's terms (`s11/recipes.js`): four noise layers (13 octaves)
  and three stamps. A wide corridor flattened toward the line is the valley, a narrow one is the formation, and a
  raised disc is the hero's hill. The line is the portfolio's road, stretched to 6 km and carried as corridor points.
- **Selection:** the quadtree uses §6.4's ranges, `r_K` = 64 m doubling per level, over a 3 × 3 neighbourhood. The
  camera rides 4 m above the line.

Evidence: `out/run-1/summary.md`, `results.json` and the PNGs, git-ignored.

**One tile, median ms in Chrome's worker** (Node within about 30%):

| N, K | Finest level: noise / + stamps / + weights | Level 0, everything |
|---|---|---|
| 32, 6 | 0.66 / 1.32 / 1.44 | 5.1 |
| 64, 5 | 1.10 / 3.42 / 3.52 (0.78 µs a sample) | 14.6 |
| 128, 4 | 2.46 / 12.6 / 17.2 | 50.1 |

- **Noise alone costs 0.25–0.29 µs a sample**, within §8's estimate.
- **The line's corridors more than double a tile.** Each sample tests the segments that can reach the tile, about 15
  for the valley's 220 m reach. Material weights add about 0.1–0.2 ms at N = 64.
- **Coarse tiles cost more than fine ones.** I3 makes every octave and stamp count at every level, so a level-0
  tile evaluates the 4 m grain at 16 m spacing, and it meets more corridor segments.
- **Not optimized.** The spike evaluator culls stamps and segments per tile only. Its lattice uses one BigInt per tile
  and hand-carried offsets, as §6.2 says (`addSmall`, checked against BigInt).

**A fresh neighbourhood** (everything the camera needs at the line's start, made from nothing):

| N, K | Resident (drawn) | MB | Chrome | Node |
|---|---|---|---|---|
| 32, 6 | 473 (357) | 4.2 | 0.50 s | 0.65 s |
| 64, 5 | 161 (123) | 5.4 | 0.58 s | 0.75 s |
| 128, 4 | 73 (57) | 9.4 | 1.05 s | 1.35 s |

**The ride: 6 km at 60 km/h, 60 frames a second.** The LRU holds about 1.5× the most tiles needed. The missing tiles
are made in the frame that needs them, and that time is counted.

| N, K | New tiles a second (most in one) | Needed at most | Worker busy share, Chrome: mean / p99 / worst second | Node |
|---|---|---|---|---|
| 32, 6 | 23.3 (95) | 493 | 2.3% / 8.7% / 9.6% | 2.4% / 10.4% / 12.0% |
| 64, 5 | 7.5 (71) | 177 | 2.7% / 22.6% / 23.3% | 2.7% / 23.3% / 28.2% |
| 128, 4 | 2.3 (11) | 73 | 3.9% / 21.3% / 29.6% | 3.1% / 18.7% / 24.8% |

- **C13's question, for the ground: one data worker keeps up.** It is busy 2–4% of the time on average, and at most
  30% in any second.
- **The worst seconds are column crossings.** Each brings three new columns' coarse tiles, and coarse tiles are the
  costliest. There are 19 over the ride, so the ride makes 57 level-0 tiles after the first 9. Only 6 crossings come
  from moving along the line. The other 13 come from the line wandering back and forth across x = 0, and the LRU
  cannot hold both neighbourhoods.
- **A note for Axion's C13:** hysteresis on the streamed neighbourhood, or one column of margin, would remove most of
  that rework.

**Against §8's estimates:**
- **A finest tile:** 3.5 ms with the line's stamps, against 1–2 ms.
- **The resident set:** 161–177 tiles and 5.4–6 MB, against about 100 tiles and 3.5 MB.
- **Riding:** 3.3 new finest tiles a second, and 7.5 at all levels, against 4–8.
- **Busy share:** 2.7% of one worker, against 1–2%. Still a wide margin.

**The pictures,** for Q6 and Q3. They compare the portfolio's ground, through its exact port (bit-identical, S10),
with the recipe at 0.5 m. There are 10 PNGs and 5 side-by-side previews in `out/run-1/`.
- **Noise alone** (`4-noise-*`, `preview-4-noise.png`). Lacunarity 2 with only a salt per octave puts every octave's
  lattice lines on top of each other. That leaves straight creases along x and z through the aligned picture.
  - **The fix:** a dyadic offset per octave and axis, derived from the hash (`shift: true`, `octaveShift` in
    `lib/terrain.js`). It removes the creases at no measurable cost.
  - **It stays exact:** the offset is a multiple of λ/65,536, and only §6.1's operations are used.
  - **Not yet checked across engines.** It is not in S10's bundle; EH2 covers it.
  - The portfolio's lacunarity of 2.03 has no creases.
- **The valley** (`1-valley-*`). The recipe language makes the same valley. Two differences:
  - its corridor gives a wider, flatter floor than the portfolio's, which a recipe can tune;
  - a corridor's height is piecewise linear between points, so faint creases show on flat ground at the segment
    joins. Denser points or a smoother interpolation belong to the schema gate.
- **The close-up** (`2-closeup-*`, 128 m by the hero's hill, contours every 1 m). The raised disc with a smoothstep
  falloff is close to the portfolio's Gaussian hill, and the formation cuts its flank the same way.

**Toward Q3 (the tile's geometry):**
- The three sizes cost about the same on average: 2.3–3.9% busy.
- N = 32 needs three times the tiles: 493 resident, with more instances and selection work for S12.
- N = 128 tiles take 17–50 ms each, which means longer stalls for a cold query and a worse worst second, and twice the
  memory.
- **N = 64, K = 5 stands**, pending S12's draw cost.

**Toward Q6:** value noise with lacunarity exactly 2, a salt per octave, and the per-octave dyadic offset.

### S13, the surface query (2026-11-27)

`test/spikes/terrain/s13/` holds the query's workload. `test/spikes/terrain/lib/surface.js` is a prototype of §7.2's
`TerrainSurface`, on the finest level of S11's recipe (N = 64, K = 5, lattices offset per octave). That recipe has the
line's corridors, and a 3 m knife-edge ridge added for tunnelling.

**Run:** `node test/spikes/terrain/s13/run.mjs --out test/spikes/terrain/s13/out/run-1`. The checks ran in a Node 24
worker thread; the costs ran there and in a Web Worker of headless Chrome 158. Evidence: `out/run-1/summary.md` and
`results.json`.

**Agreement with independent references** (EH6's shape):

| Query | Cases | Result |
|---|---|---|
| support, against its triangle's corners evaluated point by point, stored as f32, then the same fixed-order formula | 6,000 (on quad edges, vertices, the diagonal, tile and column borders) | **0 differ, bit for bit**; normals unit and upward |
| ray, against brute force over a box 2 m wider (random, grazing, steep, vertical, horizontal; ≤ 64 m) | 1,500 (776 hits) | **0 differ**: the same t, and the same triangle by §7.1's canonical tie rule |
| contact, against brute force (clear, touching, penetrating; radii 0.3–8 m) | 1,500 (226 below the ground took the vertical recovery) | **0 differ** in depth and triangle |
| sweep, against the same continuous test over a box 2 m wider | 1,495 (1,255 hits, 36 starting overlapped) | **0 differ** |
| sweep, against dense sampling at 32 steps a radius | 1,495 | **0 missed**, 0 outside the bracket between the last clear step and the first touching one |
| sweep across a 3 m knife-edge ridge one sample wide, 6 m a call, r = 0.3 and 1 m | 500 | **500 hit**: no tunnelling |

**Touching.** A centre placed exactly r along a face normal reads as just clear in 227 of 500 cases, by at most
3.2e-14 m. So "touching counts as contact" needs an absolute tolerance. 1 µm covers that rounding millions of times
over and cannot be seen. One sphere in a concave spot also touched the neighbouring triangle, by 6.9e-5 m: that is
geometry, not error.

**Drawn against queried.** The finest triangle as the vertex stage would place it differs from the queried one by:

| Camera within | Largest difference |
|---|---|
| 2 m | 1.2e-7 m |
| 50 m | 3.2e-7 m |
| 1 km | 4.8e-6 m |

The vertex stage here means f32 offsets from the camera, with the plane through them. EG2's 1 mm is about 3,000 times
the rounding at 50 m. Rasterization is EG2's to measure.

**Cost a call, warm** (tiles cached), Chrome / Node:

| Query | Chrome | Node |
|---|---|---|
| support | 284 ns | 338 ns |
| solid | 317 ns | 355 ns |
| ray, 8 m | 3.6 µs | 3.3 µs |
| contact, r = 0.3 m (the walker) | 3.3 µs | 4.0 µs |
| contact, r = 2 m | 36 µs | 43 µs |
| contact, r = 8 m (§7.2's cap; about 2,300 triangles) | 0.49 ms | 0.59 ms |
| sweep, the walker (r = 0.3 m, a 0.1 m step) | 6.2 µs | 7.4 µs |
| sweep, a 2 m path | 27 µs | 29 µs |

- **A cold support makes one tile:** 2.4 / 1.5 ms median, 3.6 ms at p95, 6.4 ms at most.
- **The direct path,** evaluating a triangle's corners with no tile, takes 198 / 154 µs a call. That is 450–700 times
  a warm support. Tiles are needed.

**A 60 Hz tick:** the walker (a support, a 0.1 m sweep, an 8 m camera ray) and 1,000 agents, each taking a support while
it wanders. Milliseconds a tick, Chrome; Node agrees within about 30%:

| Agents over | 16 tiles cached | 64 | 256 | 1,024 |
|---|---|---|---|---|
| 64 m | 1.3 | 1.0 | 1.0 | 1.0 |
| 256 m | 2,196 (761 tiles made a tick) | 216 (72 made) | 1.1 | 0.9 |
| 1 km | 2,163 (987 made) | 1,954 (937 made) | 1,133 (740 made) | 1.1 (9 made) |

- **With the agents' area cached, a tick costs about 1 ms**, 6% of 16.7 ms.
- **When it is not cached, the LRU thrashes.** The agents visit tiles in random order, so each tick remakes hundreds of
  tiles and takes seconds. 64 tiles do not hold the 64 tiles of a 256 m square either, because the walker's tile and
  the visiting order evict them.

**What this settles:**
- **The query's algorithms hold:**
  - support is bit-exact;
  - ray, contact and sweep match brute force;
  - the sweep is continuous: no miss, no tunnelling;
  - recovery and initial overlap behave as §7.1 says.
- **§7.1 gains a touching tolerance:** contact when the distance is within r + 1 µm.
- **Q4 changes.** The proposed 16 tiles serve the walker and agents within about 64 m, and nothing wider.
  - **Recommendation:** a cache sized to the queried area. That is 256 tiles (4.6 MB of heights) for a 512 m square,
    and 1,024 (18 MB) for 1 km.
  - **Plus a provider hook,** so Axion can hand over the finest tiles its data worker already made. They are the same
    bytes (I1), so nothing is made twice.
  - **Plus prewarming** of the walker's swept region, as §7.3 says: a miss inside a tick costs 1.5–6 ms.
  - Agents far from the camera stand on coarse tiles anyway, and could query a coarser level. That is a design
    question for Axion's C10.
- **§7.2's caps are too loose for 60 Hz.** At the caps, a contact (r = 8 m) costs 0.5 ms. A sweep (64 m path, r = 8 m)
  reaches about 26,000 quads. E2 needs a broad phase (per-block height bounds) or tighter defaults. The walker's own
  calls are 3–7 µs.
- **§8's query estimate (0.1 µs a support from a cached tile)** measures about 0.3 µs in this prototype. It allocates
  a little per call, which E2 need not.

### S12, levels of detail and seams, part one: the model (2026-11-27)

`test/spikes/terrain/lib/lod.js` models drawing on the CPU in emulated f32 arithmetic: `Math.fround` after every
operation, with no fused multiply-add. It specifies §6.4's four points:
1. **Cover:** node-box selection over a 3 × 3 neighbourhood. A node splits only when all four children are resident;
   roots are always drawn, and an unready root is no surface, not a crack.
2. **Balancing:** across tiles and columns, a leaf that borders leaves two or more levels finer has them collapsed into
   their ancestor one level finer, until no edge joins levels more than one apart. Collapsing only coarsens, so
   residency never blocks it.
3. **The edge rule:** each leaf flags the edges where its neighbour is one level coarser. On a flagged edge:
   - its even vertices are computed by the coarse level's own function: that level's morph, from the same canonical
     inputs;
   - its odd vertices collapse onto the even vertex below.

   So the edge is the coarse tile's polyline, with no T-junction.
4. **The morph:** an odd vertex moves toward the midpoint of the coarser edge it splits: along x, along z, or for an
   odd-odd vertex along the cut from (a + 1, b − 1) to (a − 1, b + 1). Because §6.3's cut is the same at every level,
   a fully morphed tile lies exactly on its parent's triangles: midpoint subdivision.

**Canonical positions.** A vertex's x is its column's f32 base plus its finest-level index times `s_K`. On the column's
far edge it is the next column's base instead. Every tile holding a vertex forms it from the same inputs in the same
order.

**Run:** `node test/spikes/terrain/s12/model.mjs --trials 200`, output in `s12/out/model-run-1.txt`. It used 200
random cameras over the 3 × 3 columns, for each residency level and variant. Each tile was resident with
probability p, roots always. Each frame, every edge shared by two drawn tiles was computed from both sides and
compared bit for bit. The heights were a fixed random value per world vertex, rugged on purpose.

| Residency p | Variant | Shared edges (coarse–fine) | Cracked | Gap vertices (worst) |
|---|---|---|---|---|
| 1 | **full scheme** | 54,689 (19,860) | **0** | 0 |
| 1 | no edge rule (local morphing alone) | 54,689 (19,860) | 19,860: every coarse–fine edge | 722,445 (50 m) |
| 1 | no balancing | 54,689 (19,860) | 0 | 0 |
| 0.85 | **full scheme** | 8,440 (3,282) | **0** | 0 |
| 0.85 | no balancing | 12,531 (5,573) | 717, in 130 of 200 frames | 36,128 (53 m) |
| 0.6 | **full scheme** | 3,961 (1,160) | **0** | 0 |
| 0.6 | no balancing | 4,180 (1,312) | 63 | 3,072 |

- **Local morphing alone leaves real gaps, not only T-junctions, at the design's default ranges.**
  - A coarse tile is left unsplit when its box is at least `r_(k+1)` away. But its shared edge runs up to a tile's
    length beyond that, into its own morph band, which starts at 0.7·`r_k` = 1.4·`r_(k+1)`.
  - So the coarse edge moves while the fine tile's even vertices do not. With 32 m finest tiles and `r_K` = 64 m,
    this happens at every level.
  - Strugar's guidance avoids it only with ranges much larger than the tiles.
  - The edge rule removes the problem at any ranges.
- **Balancing matters only when residency is incomplete.**
  - With everything resident, distance selection never produced a two-level jump.
  - With p = 0.85, 1,239 leaves sat beside one, and 717 edges cracked; balancing brings both to 0.
- **Leaves a frame:** 130 when everything is resident (levels 0–5: 1/24/24/24/24/32). Fewer when tiles are missing:
  23 at p = 0.85, because a split needs all four children. Independent random residency is a harsh model; real
  streaming loads near tiles first.

**Toward Q2:** CDLOD with balancing and the edge rule is watertight, bit for bit, in exact f32 arithmetic. Part two
checks it on real GPUs, where a compiler may fuse operations differently in different branches, and measures its cost
at 1080p.

### S12, part two: the GPU (2026-11-27)

**The renderer** (`test/spikes/terrain/s12/gpu.js`, WGSL):
- one instanced draw of a shared 64 × 64 grid, cut by §6.3's rule;
- heights read with `textureLoad` from a 256-layer `r32float` atlas;
- each instance carries its column's f32 bases and its four edge flags;
- the vertex function is `lod.js`'s with a single call site, so a flagged edge changes only the level and indices it
  is evaluated at.

**The flights:** 8 flights of 120 frames over S11's ground (N = 64, K = 5, lattices offset per octave).
- **Half fly over the line,** looking steeply down.
- **Half fly over the hills, as EG1 asks:** 250–500 m beside the line, 6–56 m above the ground, with the top of the
  view 3–15° below the horizon.
- **Streaming:** a tile reaches the atlas 0–20 frames after it is first wanted, and the least recently used tile is
  evicted when the atlas is full.

**Counting holes.** Each frame, every variant's selection is drawn over a magenta clear at 960 × 540. A hole is a
magenta pixel not connected to the top row. 62 magenta pixels did reach the top row (sky over the hills) and are not
counted.

**Runs:**
- `node test/spikes/terrain/s12/run.mjs --flights 8 --out test/spikes/terrain/s12/out/gpu-run-2`;
- for time, `--flights 0 --timing-rounds 4`, twice (`gpu-timing-1`, `gpu-timing-2`).

**Hosts:** Dawn under Node on the AMD Radeon iGPU (GCN 5, D3D12) and on the NVIDIA GTX 1650 (Turing, D3D12), and
Chrome 158 headless on the AMD iGPU. There was no WebGPU error on any. Evidence: `summary.md`, `results.json` and
snapshots in each `out/` folder. Run-1 had only the steep flights, and the same result: 0 holes for the full scheme in
720 frames on each host.

| Variant | Frames with holes, of 960, on each host | Hole pixels (worst frame) |
|---|---|---|
| **full scheme** | **0** | **0** |
| no edge rule | 601–603 | about 4,140 (85) |
| no edge rule, with skirts | 0 | 0 |
| no balancing | 50 | 725 (112) |

- **The three hosts agree within 3 pixels in every variant.** The GPUs computed shared vertices the same way the model
  did, so the model's bit-exactness carries to the hardware here.
- **EG1's zero holes:** passes on both GPUs and in Chrome.

**GPU time at 1080p,** the full scheme with everything resident: 87 tiles, 712,704 triangles. Each sample is 8 draws
in one timed pass, taken in the last of 4 warm-up rounds, in two runs.

| Host | Time a frame | Share of D17's budget |
|---|---|---|
| AMD iGPU, Dawn and Chrome alike | 2.1 ms | 6% of 33 ms |
| GTX 1650 | 0.41–0.65 ms | 2.5–4% of 16.7 ms |

Without warm-up, the GTX 1650 once read 2.25 ms: its clocks (gotchas).

**On the CPU:**
- Selection with balancing takes 0.47–0.54 ms a frame for about 100 drawn tiles. That is the spike's code, with
  string keys; E3 can do better.
- Making the 1,202 tiles of the flights took 3.6 s, about 3 ms a tile.

**Skirts hid every hole that turning the edge rule off left in these flights.** They do not make the surface
watertight: they hang a wall below each edge. The edge rule makes shared edges identical, and needs no skirts.

**Toward Q2:** CDLOD with the balancing pass and the edge rule. It has no holes in the model (exact f32) or on either
GPU, and fits D17 with a wide margin. §6.4's text needs these points once Q2 is decided: the edge rule, balancing,
canonical positions, and the midpoint morph along the cut.

### E0.1 in one table: what the spikes say for Q2–Q6 (2026-11-27)

| Q | The question | What the spikes found | Recommendation |
|---|---|---|---|
| Q2 | The level-of-detail method | Local morphing alone leaves real gaps at the design's ranges. With balancing and the edge rule there are 0 cracked edges in 67,090 in the model, and 0 holes in 960 frames on each GPU and Chrome. 2.1 ms (AMD iGPU) and 0.4–0.65 ms (GTX 1650) at 1080p | CDLOD with S12's balancing pass and edge rule; no skirts |
| Q3 | The tile's geometry | All sizes cost one worker 2–4% while riding. N = 64, K = 5 is the middle: 177 tiles and 6 MB resident, 3.5 ms a finest tile | N = 64, K = 5, as proposed |
| Q4 | Where queries get tiles | A 16-tile cache serves the walker. Agents spread past 64 m make it thrash: 2 s ticks at 256 m. With the area cached, the walker and 1,000 agents take about 1 ms a tick | A cache sized to the queried area (256 tiles by default), a provider hook for the data worker's tiles, and prewarming |
| Q5 | The arithmetic rule | Every allowed operation is exact in V8, SpiderMonkey and JavaScriptCore. Every forbidden function, and `**`, differs between engine families; Chrome 158 even changed V8's own results | §6.1's list as written; constants of at most 17 significant digits; EH2 re-checks each release |
| Q6 | The noise | Lacunarity 2 with only a salt leaves straight creases where the octaves' lattice lines coincide | Value noise, lacunarity exactly 2, a salt and a dyadic offset per octave |

**For Axion, from the spikes:**
- **Hysteresis on the streamed neighbourhood.** A line wandering back and forth across a column border made 13 of the
  ride's 19 column changes.
- **Agents far from the camera** need a query cache covering their area, or a coarser query level. That is C10's
  design question.
- **A broad phase for the larger queries.** At §7.2's caps, contact and sweep cost 0.5 ms and more.

**Next:** E1, the ground on the CPU, after §6.5's schema gate.

### E1, the ground on the CPU: started, stopped at the user's word (2026-11-27)

The user accepted Q2–Q6 ("yes u can accept recommendations and continue") and later said "could u stop for now and
update logs".

**Built, uncommitted:**
- **`src/extras/terrain/`, the `null-graph/terrain` entry** (`build.js`, and `./terrain` in `package.json`'s
  `exports`). It implements §6.1–§6.6 at format version 1:
  - S10's hash;
  - value noise with lacunarity 2, a salt and a dyadic offset per octave (Q6);
  - stamps under the closed schema gate (§6.5);
  - tiles: f32 heights with the halo ring, and u8 weights whose slope is taken at the finest spacing whatever the
    level, then paint;
  - `columnBounds`, rounded outward, and `cellMayHoldGround`;
  - §10's refusals.

  The API adds `sampleHeight`, the point function, and `checkRecipe` and `checkStamp`. §5.1 is to be amended.
- **Tests:** `test/terrain.test.mjs` (`node --test`, about 85 s) and `test/fixtures/terrain-fixtures.mjs`, with the
  goldens in `test/fixtures/terrain-goldens.json`.

**The tests: all 8 pass.**

| Test | What it checked |
|---|---|
| EH1 | 26 goldens |
| EH3 | three orders |
| EH4 | 1,000 tile pairs: 423,000 shared heights and 321,000 shared weights, identical across levels and columns |
| EH5 | 10,000 columns: 3.6 million samples inside their bounds, and 20,000 empty cells holding none |
| EH7 | order, each op, the point function, refusals |
| EH8 | 224 points and 4 tile samples equal to an independent BigInt reference, at columns to i64's ends |
| EH9 | the forbidden-name scan |
| EH10 | the entry bundles alone with no GPU code |

**Seen failing first:**
- EH1 failed before the goldens existed.
- One mutant per test was caught: a hash constant, hidden state, coarse tiles taking their own spacing's slope, an
  octave dropped from the bounds, no canonical order, 32-bit lattice coordinates, a `Math.sin`, and GPU code.
- EH7's first version missed "no canonical order": an overlapping raise and lower summed to the same bits in either
  order. It now holds an order-sensitive pair, set then raise, and catches it.

**The size line:** 15,747 B min and 6,497 B min+gzip. The line is set at 7,000 B in EH10, **for the user's approval**.

**Not done:**
- **EH2, four engines.** The fixtures were moved into their own module for it; the runner is not written. SpiderMonkey
  and Bun need the user's run, as in S10.
- **EH3's half with two workers.**
- **A `test:terrain` npm script.**
- **Measuring the cost of the slope's extra grids at coarse levels,** which the schema gate asks E1 to do.
- **Amending §5.1** for the added exports.
- **E2–E4.**

### E1, continued: review fixes, EH2, EH3's workers, the slope's cost (2026-11-27, a second session)

The user: "could you pick up from where previous agent left for terrain-design". Claude (Opus 5.5) read the design, the
entry and its tests, then took the list above in order. All of it below is uncommitted.

**Found in review.** Each was reproduced first, then fixed. These are refusals only: no tile's bytes changed, and EH1's
tile goldens stand.

| # | Found | What it broke | Fix |
|---|---|---|---|
| F1 | The duplicate-id check compared neighbours in canonical order. One id given twice with different priorities passed whenever another stamp sorted between them | Two data under one id, which §6.5 forbids | A set of the ids |
| F2 | `checkStamp` capped a stamp's size, not where it lies. A 26 m disc 3,000 km from its anchor's origin passed | Tiles cull stamps by bigint column distance (2^20 m) and `sampleHeight` does not. At one place, the tile said 10 m and the point said 13 m | A stamp's reach lies within 2^20 m of its anchor's origin (§6.5, §10) |
| F3 | Columns, anchors and `y` went unchecked. A column past i64 met `limbs128`'s RangeError, a number column a TypeError, and a number `y` compared silently | §6.2 restricts cell axes to signed 64-bit | `checkColumn` in every entry point, with named refusals (§10) |
| F4 | `sampleHeight` took any `(x, z)` | The source owes stamps only within the column grown by L/N (§6.5), so a farther point could be answered without them | `(x, z)` finite and within `[−L/N, L + L/N]` |

EH4's random pairs then included the west neighbour of −2^63, which is outside i64. That column is now −2^63 + 1, so the
pair still reaches −2^63.

**The tests: 9 of 9 pass** (`npm run test:terrain`, about 40 s; EH3 is now two tests).
- **EH1** also holds two f64 goldens:
  - the point function at 121 samples of each of the 26 tiles, 3,146 heights;
  - the 10 fixture columns' bounds.

  The tile goldens did not change.
- **EH3's two halves** both compare with the goldens:
  - three random orders in this thread;
  - the tiles split over two `worker_threads`, each in its own random order.

  Comparing with a first pass in the same thread missed a cache that leaks between tiles: once warm, it agrees with
  itself in any order.
- **EH7 and EH8** gained F1–F4's refusals. Each of the 12 new checks was run alone against the unfixed build: all 11
  refusals failed there. The twelfth, the halo's corner from two columns, passed, as it should: it is not a fix.

**Seen failing.** Mutants of `dist/terrain.js`, each restored and checked by hash:

| Mutant | EH1 | EH3, three orders | EH3, two workers |
|---|---|---|---|
| A fresh instance's first lattice offset is wrong (a lazy table's first fill) | fails | passes: the bug is spent before it runs | fails |
| A plan cache keyed without the column (a cache leaking between tiles) | fails | fails | fails |

**EH2's runner: `npm run test:terrain:engines`** (`test/terrain-engines.mjs`).
- **What runs:** one classic script, bundled from `dist/terrain.js` and the fixtures, runs unchanged in each engine,
  twice, since a JIT may tier up between repetitions.
- **What it returns:** the SHA-256 of each tile's bytes, of the f64 heights and of the bounds. The hashing happens in
  the engine, by `test/fixtures/sha256.mjs` (S10's), which the runner checks against Node's crypto first.
- **Against what:** every engine must equal the committed goldens, so runs made apart compare without being merged.
- **Engines:** as S10.

| Run | Engine | Against the goldens | Time (warm repetition: tiles, f64 heights) |
|---|---|---|---|
| node | Node 24.12.0, V8 13.6 | equal | 1.7 s (466 ms, 135 ms) |
| node-jitless | the same, `--jitless` | equal | 32 s (15.5 s, 1.1 s) |
| chrome | Chrome 158, headless | equal | 2.3 s (332 ms, 93 ms) |
| chrome-jitless | the same, `--js-flags=--jitless` | equal | 38 s (17.2 s, 1.2 s) |
| edge | Edge 158 | equal | 2.8 s (330 ms, 102 ms) |

- **Evidence:** `test/out/terrain-engines/run-1/`, and `final/` for the final bundle (all five equal again; it differs
  from run-1's only in how the payload names its engine). Both git-ignored.
- **Not run:** SpiderMonkey and Bun, because the classifier refuses Claude running them (gotchas). The user's command:
  `npm run test:terrain:engines -- --engines sm,sm-interp,bun,bun-nojit`. Firefox is not installed.

**EH2 seen failing.**
- **The mutant:** `Math.exp` in the fade, `(exp(f) − 1)/(e − 1)`, with the goldens written again under it in Node.
- **The result:** Node equal; **Chrome and Edge differ, on the f64 heights only. All 26 f32 tiles agreed in every
  engine.**
- **So:** a runner comparing tiles alone, as EH2 was first written, passes this mutant. It is S10's W3 again: f32
  storage hides a 1-ulp f64 difference except by chance.

Restored and checked by hash.

**The slope's cost at coarse levels.**
- **Where:** `test/spikes/terrain/e1/`, run by `node test/spikes/terrain/e1/slope-cost.mjs`, in a Node worker thread and
  a Web Worker of Chrome 158. Evidence in `out/run-1` and `out/run-2`, git-ignored.
- **The recipe:** S11's (N = 64, K = 5, the line's corridors) on the library, with its four material rules three ways:
  - as S11 wrote them, so the slope matters;
  - with their slope bands opened to every cosine: the same work without the four grids;
  - with no rules.
- **Why S11 did not show it:** S11 took the slope at each tile's own spacing (`lib/terrain.js`), so its costs held no
  extra grids.

One tile, median ms in Chrome's worker (Node within about 30%, the same ratios):

| Level | Slope rules | Bands opened | No rules | × |
|---|---|---|---|---|
| 5 | 4.1 | 3.6 | 3.4 | 1.16 |
| 4 | 17.6 | 4.1 | 3.6 | 4.30 |
| 3 | 21.7 | 4.9 | 4.6 | 4.45 |
| 2 | 28.8 | 6.3 | 6.0 | 4.61 |
| 1 | 39.9 | 8.8 | 8.6 | 4.55 |
| 0 | 57.2 | 13.5 | 13.0 | 4.24 |

**S11's ride, replayed with the library.** It uses S11's traversal, ranges, bounds and LRU, so it makes the same 2,714
tiles in the same order (by level, 66, 164, 244, 388, 648 and 1,204, as S11's). One worker's busy share, as mean / p99
second / worst second:

| | Chrome | Node |
|---|---|---|
| Slope rules (format 1 as written) | 7.0% / 76% / 81% | 9.3% / 105% / 113% |
| Bands opened (no grids) | 2.5% / 21% / 22% | 3.0% / 26% / 31% |
| The analytic prototype, slope rules | 2.6% / 21% / 25% | 2.6% / 21% / 25% |

A first run, which timed two variants instead of three, gave a 7.1–8.5% mean and 126–139% for the worst second.

**As written, the slope:**
- costs a coarse tile 4.2–4.9 times;
- triples the ride's mean;
- puts the worst seconds, the column crossings, at or above one whole worker.

So S11's "one data worker keeps up" holds only without it.

**An analytic slope, prototyped** (`e1/analytic.js`: a spike, not the library).
- **How:** the gradient of `h` is carried beside it, using §6.1's operations only and no evaluation beyond the
  sample's own:
  - value noise: an exact polynomial of the same four lattice values;
  - stamps, by the chain rule: `∇w` from the distance's gradient inside the falloff, a corridor's target slope along
    its segment, an image's bilinear slope.
- **Its heights** equal `makeTile`'s bit for bit, in 38 tiles: S11's along the line and the 26 fixture tiles.
- **Level independence:** at 35,832 vertices shared by a level-5 tile and its five ancestors, 0 weights differ.
- **Against central differences of `sampleHeight`** (h = 2^−12 m), the median relative error:
  - 2.5e-11 on S11's recipe;
  - 1.1e-7 on the fixtures, near every stamp.

  5 of 4,000 points are above 1e-5. Each matches a one-sided difference (h = 2^−20 m) on one side. They are lattice
  lines, where smoothstep value noise is C¹ but not C², so a central difference is only first order there.
- **Cost:** 0.97–1.18 times its own no-slope baseline at every level, and the ride as in the table above.

**Also seen: a free speed-up.** The prototype loops stamps outside and samples inside, and converts each stamp's anchor
offset once. That makes coarse tiles 20–25% faster in Node than the library, which converts `Number(column − anchor)`
for every sample and every stamp. The operations are the same, so the bits are the same.

The decision is Q17 (§14).

**The size line:** 16,974 B min and 6,884 B min+gzip after F1–F4 (6,497 B before). The 7,000 B line proposed is the
user's to approve, and depends on Q17.

**Not done:**
- EH2 in SpiderMonkey and Bun: the user's run.
- Q17, then its build if the user picks B. The goldens' weights change with it, so EH2 then runs again in every engine.
- E2–E4.

### Q17 built: the analytic slope (2026-11-27, the same session)

The user: "ok yes u can choose analytic graident and continue".

**What changed in `ground.ts`:**
- **The gradient:** `gridHeights` carries it beside the height whenever a rule's slope band matters (§6.5, "The
  slope"), and tiles take their slope from it. The four extra grids are gone, and the finest level no longer reads its
  halo for the slope.
- **Stamps:** `weighAt` gives each stamp's weight and target with their gradients. Stamps are applied stamp outside,
  sample inside, each stamp's anchor offset converted once (and paint's in `weightsOf`). These are the same operations
  as before, so the same bits.
- **`sampleGradient`**, a new export, is a tile's grid of one sample: `[h, ∂h/∂x, ∂h/∂z]`.
- **The format stays 1:** it had not shipped.

**Built in two steps, so that each check failed for its own reason first:**
1. **The gradient and `sampleGradient`, with tiles still on central differences.**
   - EH1 passed unchanged: the restructured stamp loop gives the same heights, f64 values and bounds.
   - EH23's gradient checks passed.
   - Its tile check failed: at one level-0 vertex, the tile's weights were [125, 130, 0, 0] and the gradient's
     [29, 226, 0, 0].
2. **Tiles on the gradient:** EH23 passed; EH1's tile goldens failed and were written again.

**Against format 1 as first built, over all 26 fixture tiles:**
- heights: 0 differ;
- weights: 7.6% of samples differ (8,362 of 109,850), by up to 255 of 255 in one weight.

The big changes come from the fixtures' 0.25 m octave, finer than the finest spacing. Central differences over
±0.5 m averaged it away, and the gradient keeps it: hence §6.5's guidance on the finest octave. The f64 point and bound
goldens did not change.

**Tests: 10 of 10** (`npm run test:terrain`, about 20 s).
- Without the grids, EH4 fell from 21–38 s to 6 s, and EH5 from 19–33 s to 8 s.
- **EH23 is new (§9):** 2,000 gradients, 3 of them needing the one-sided check; 12,675 vertices whose weights equal
  §6.5's schema, read independently in the test.

**Seen failing:** seven mutants of `dist/terrain.js`, each restored and checked by hash.

| Mutant | EH4 | EH23 |
|---|---|---|
| The noise's `fade'` as `6f` | passes | fails |
| `set` and `flatten` without `(target − h)·∇w` | passes | fails |
| A slope scaled by the tile's spacing (level-dependent) | **fails** | fails |
| A corridor's target slope with its sign flipped | passes | fails |
| An image's target slope times its spacing | passes | fails |
| A rect's distance gradient rotated the wrong way | passes | fails |
| The smoothstep's slope with its sign flipped | passes | fails |

EH4 catches only a slope that differs by level, which is its job. The other six are consistent across levels, and
EH23's comparisons catch them.

**EH2:** equal to the new goldens in Node, Chrome 158 and Edge 158, with and without the JIT
(`test/out/terrain-engines/q17/`). The 26 tiles take 106–151 ms warm, against 300–466 ms before. SpiderMonkey and Bun
are the user's run.

**The cost as built** (`e1/out/run-3-built`): the library with slope rules against the same rules with their bands
opened, median ms a tile, and the ratio.

| Level | Chrome | Node |
|---|---|---|
| 5 | 4.95 / 4.16 (1.19) | 4.27 / 3.70 (1.15) |
| 4 | 4.71 / 3.50 (1.34) | 4.44 / 3.87 (1.15) |
| 3 | 5.06 / 4.48 (1.13) | 4.96 / 4.65 (1.07) |
| 2 | 6.35 / 6.09 (1.04) | 6.69 / 6.42 (1.04) |
| 1 | 9.04 / 8.54 (1.06) | 9.40 / 8.65 (1.09) |
| 0 | 14.34 / 13.87 (1.03) | 14.49 / 14.11 (1.03) |

**S11's ride:**
- with slope rules: 2.5% of one worker on average, 20% in the p99 second and 22–23% in the worst, in Chrome and
  Node (central differences gave 7–9%, 76–105% and 81–139%);
- without slope rules: 2.2%. It was 2.5–3.0% before the anchor offsets moved.

**The size line:** 18,183 B min and 7,496 B min+gzip, +612 B for the gradient and `sampleGradient`. EH10's line is
now 8,000 B, **approved by the user** ("yes approve 8000 B size line and continue", 2026-11-27).

**Not done:**
- EH2 in SpiderMonkey and Bun: the user's run;
- E1's close;
- E2–E4.

### E2, the terrain's answer: `TerrainSurface` built (2026-11-27, the same session)

The user approved the 8,000 B line and said "continue": E2, while E1's SpiderMonkey and Bun runs wait on the user.

**Built:** `src/extras/terrain/surface.ts`, exported from `null-graph/terrain`.
- **The queries:** `TerrainSurface` with support, ray, contact, sweep, solid and prewarm (§5.2, §7), and `surfaceHit`
  and `GROUND_SOURCE`.
- **The predicates:** S13's (Möller–Trumbore, Ericson's closest point, Fauerby's continuous sweep), §6.1's operations
  only.
- **Frames:** geometry in the query's frame (column-relative x and z, cell-relative y), exact for any cell.
- **The cache:** an LRU of finest tiles with a memo of the last one, a tile provider, and a per-call budget.
- **The broad phase:** 8 × 8-quad blocks for contact and sweep.

**Where E2 refines §5.2 and §7:**

| §5.2 or §7 said | As built | Why |
|---|---|---|
| `SurfaceHit` has `material`; the cache holds heights only | Each cached tile keeps its vertices' dominant materials (u8 a vertex), and a hit takes its triangle's vertex of largest barycentric weight (ties in vertex order). The cache is 5.7 MB at 256 tiles, not 4.6 | Without weights a hit cannot say its material, and a point evaluation per hit would cost 100–200 µs |
| The provider returns heights (`Float32Array`) | It returns the data worker's `Tile` | The same bytes, and the materials with them |
| Recovery "explicitly labelled" | `SurfaceHit.recovery` | The label needs a field |
| Budgets "settled by S13" | `maxNewTiles`, 4 a call by default, checked before work for contact and sweep; `stats` for diagnostics | S13 gave costs, not limits: 4 tiles is 6–25 ms of cold work at most |
| A sweep starting overlapped returns 0 | Overlapped means distance ≤ r, without contact's 1 µm | S13's semantics; Axion's walker sweeps from a lifted pose |
| — | `GROUND_SOURCE`: one constant identity for the ground (rank 0) | Tiles belong to columns, not cells; one source, allocated once |

**The tests: 12 of 12** (`npm run test:terrain`, about 35 s, the two files side by side).

EH6 (`test/terrain-surface.test.mjs`) runs against references that never read `TerrainSurface`. S is rebuilt from
`makeTile`'s tiles with its own lookup, plus a second copy of S13's predicates (`test/fixtures/terrain-surface-ref.mjs`):

| Part | Cases | Result |
|---|---|---|
| support, against corners from `sampleHeight` stored as f32 and the same formula; edges, vertices, the diagonal, tile and column borders, columns at −2^62 | 3,000 | bit-identical heights; unit normals, up; materials as the vertex rule says |
| ray, against brute force over a box 2 m wider; and a dense walk at s/8 for an earlier crossing | 1,200 (596 hits), a third across a column border | bit-identical t, point and normal; no earlier crossing |
| contact, against brute force (the deepest, touching within 1 µm, ties canonical) | 1,200 (523 hits, 214 recoveries, all labelled) | bit-identical depth, point and normal |
| touching: r along a face's normal | 476 (251 just clear by rounding; 124 in concave spots, left to the row above) | all read as contact at depth 0 |
| sweep, against the same continuous test over a box 2 m wider, and dense sampling at r/64 | 1,200 (1,011 hits, 30 overlapped) | bit-identical t; every one inside its dense bracket |
| a 3 m knife-edge ridge one sample wide, crossed at 6 m a call | 400 | all hit: no tunnelling |
| support from a cell 2^40 up | 200 | exact, against the reference's bigint conversion; a 512 m ray misses |

**EH11:**
- every cap and budget refused by name, before any tile is made;
- the provider's tiles and prewarm's are free;
- quads read and triangles tested within §7.2's bounds at the caps;
- the costs as above.

**Also new:**
- **A golden for the surface:** `surfaceValues`, 200 fixed queries (support, two rays, a contact and a sweep at 40
  places near column A's stamps), now part of EH1's goldens. The earlier goldens did not change.
- **EH2 compares them in every engine:** a walker's place after many ticks is made of these answers.
- **EH10:** an app that imports generation alone carries no surface code.

**Seen failing:**
- the new golden failed EH1 before it was written;
- ten mutants of the surface, each caught at the check aimed at it;
- EH10's tree-shaking check, against the surface kept alive by a top-level side effect.

| Mutant | Caught by |
|---|---|
| support splits a quad on the other diagonal | EH6: a support height |
| the broad phase culls blocks within a metre of the sphere | EH6: a contact brute force finds |
| a ray tests only a quad's lower triangle | EH6: a ray miss |
| a sweep skips the edges' quadratics | EH6: a later t than the wider box |
| no touching tolerance | EH6: a sphere clear by 2.2e-16 read as a miss |
| recovery not labelled | EH6: the recovery check |
| a far cell's conversion drops the fraction | EH6: support from 2^40 |
| no budget check before making tiles | EH11: the refusal's message, and a tile made |
| the tile memo ignores the column | EH6: a support height in another column |
| the material from the wrong vertex | EH6: a material |

**EH2:** equal to the goldens, now with the surface answers, in Node, Chrome 158 and Edge 158, with and without the JIT
(`test/out/terrain-engines/e2/`). The surface's 200 queries take 25–51 ms warm with the JIT, about 0.9 s without.
SpiderMonkey and Bun are the user's run.

**Costs, warm, under Node** (EH11 alone; in the two-file run, about 1.7 times these, from sharing the CPU):

| | Built | S13's prototype |
|---|---|---|
| support | 0.62–0.67 µs | 0.34 µs |
| the walker's contact (r = 0.3 m) | 2.5–3.0 µs | 4.0 µs |
| the walker's sweep (0.1 m) | 5.6–5.9 µs | 7.4 µs |
| an 8 m ray | 5.0–5.1 µs | 3.3 µs |
| 1,000 agents' supports and the walker's sweep, a tick | 0.76 ms | about 1 ms |

Validation had cost support 1.55 µs, until the point check stopped allocating an array a call.

**The size lines:**

| | Measured | Line |
|---|---|---|
| Generation alone (what Axion's data worker imports) | 7,563 B min+gzip | 8,000 B, approved |
| The whole entry with `TerrainSurface` | 13,210 B min+gzip (32,377 B min) | 14,200 B, **approved by the user** ("ok yes u can commit and continue", 2026-11-27) |

**Not done:**
- EH2 in SpiderMonkey and Bun: the user's run;
- E1's and E2's close;
- E3 (drawing) and E4 (the guide and the release).

**Committed** at the user's word ("ok yes u can commit and continue", which also approved the 14,200 B line), one phase a
commit, each validated alone in a temporary worktree: E0's docs `01b25c1`, E0.1's spikes `d0125cc`, E1 `dee77f3`, E2
`0865203`.

### E3.1, the selection (2026-11-27, the same session)

**Built:** `src/extras/terrain/draw/select.ts`, in a new entry, `null-graph/terrain/draw` (`build.js`, `package.json`):
`selectTiles(options, view, resident, bounds)` and `terrainRanges(K, finest = 64)`.
- **The scheme:** §6.4's, ported from S12's model (`lib/lod.js`):
  - a node splits when its box (with the column's height bounds) lies within the next level's range and its four
    children are resident;
  - an unready root draws nothing;
  - balancing collapses whatever borders a drawn tile two or more levels finer, across tiles and columns;
  - each tile flags the edges whose neighbour is drawn one level coarser.
- **What changed from the model:** numeric keys in place of strings; collapse by walking a subtree, not by scanning
  every tile; a canonical output order; the camera's vertical frame exact for any cell, as the surface's.
- **Found while testing:** a root has no coarser neighbour, but "nothing covers that neighbour" (−1) equalled its
  level − 1. So level-0 tiles beside a split or unready column were flagged. S12's model had the same slip, harmless
  there because its vertex function ignores flags at level 0; the library now flags only a coarser neighbour that
  exists. The test had expected the same wrong flag at the neighbourhood's edge, and was corrected with it.

**EH21** (`test/terrain-draw.test.mjs`): 300 frames, 9,799 tiles drawn (32.7 a frame), 18,533 shared edges watertight
through the vertex stage's function (6,404 of them coarse to fine). The reference is S12's vertex model in emulated f32
(`test/fixtures/terrain-draw-ref.mjs`); E3.2's WGSL implements the same function, and EG1 checks it on the GPU.

**Seen failing:** six mutants of `dist/terrain-draw.js`, each at the check aimed at it:

| Mutant | Caught at |
|---|---|
| no balancing | a tile bordering one two levels coarser |
| no edge flags | a flag (and, alone, the watertight check: 1,932 of 5,406 shared edges crack without flags, 0 with them) |
| a split without all four children resident | a tile's ancestor not resident |
| an unready root drawn | a column drawn before its root |
| level-0 tiles flagged beside nothing coarser | a flag |
| a split by the tile's own range | the cover with everything resident |

**Tests:** `npm run test:terrain` 13 of 13 (EH21 joins the script). EH10's "an app that imports neither entry" now looks
for the draw entry's code too.

**Next:** E3.2, the GPU draw, waits on Q7 (the material hook).

**Q7 decided** by the user the same day: the WGSL hook and a default by the weights.

### E3.2, `TerrainDraw` (2026-11-27, the same session)

**Built:** `src/extras/terrain/draw/draw.ts`, exported from `null-graph/terrain/draw`.
- **One pipeline,** compiled once with 1.3.1's `compileRenderPipelineAsync`; back faces culled (the grid faces up).
- **One shared grid:** (N + 1)² vertices as `uint16x2` (a, b), and 6N² indices cut by §6.3's rule.
- **The atlas:** an `r32float` texture array for heights ((N + 3)² a layer) and an `rgba8unorm` one for weights.
  `setTile` writes a layer, `removeTile` frees it, and the caller streams; the atlas never evicts on its own, and when
  full refuses by §10's name.
- **An instance per drawn tile:** 8 words (layer, level, i, j, edge flags, the column's x0 and z0), written once a
  frame by `view()`, which selects with E3.1's `selectTiles`. Column bounds come from the resident tiles' ranges.
- **The vertex stage** is S12's function with one call site: canonical positions, the edge rule on flagged edges,
  the midpoint morph along x, z or the cut.
  - **Frame:** positions relative to the camera's cell (§6.7, Axion's floating origin), so every vertex is an exact
    f32.
  - **Normals and weights:** the normal comes from the tile's own samples either side (the halo at its border); the
    weights are read at the vertex used.
- **The material (Q7):** `fn terrainColor(p, n, w) -> vec3f`, the game's WGSL; by default, four colours by the
  weights, lit by a fixed sun. A material without it is refused by name.
- **Stats:** `drawnTiles`, `residentTiles`, and `morphingTiles` (tiles whose farthest corner lies past their level's
  morph start).

**Not yet:** shadows (`casters`, E3.3); normals that morph with their vertex, so a level's edge can show a seam in
the lighting (not a crack).

**The GPU suite:** `test/terrain-gpu/`, `npm run test:gpu -- --only terrain`, registered in `test/gpu/suites.mjs`.
- **EG1:** four flights of 60 frames at grazing angles (6–56 m up, 3–15° down) through a column corner. Tiles stream
  in 0–20 frames after they are first wanted, in random order (roots at once), and the least recently wanted are
  evicted. Over a magenta clear, a hole is a magenta pixel that does not reach the top row through magenta ones.
- **EG2:** a debug variant writes each pixel's position to an `rgba32float` target. At pixels within 40 m (the
  unmorphed finest level, §6.4), `TerrainSurface.support` at the same (x, z) is compared.

| Host | EG1: frames with holes | EG2: worst difference, 6,000 pixels | WebGPU errors |
|---|---|---|---|
| Node/Dawn, AMD iGPU | 0 of 240 (98 tiles a frame, 20,112 flagged edges, 541 uploads, 327 evictions) | 0.082 mm | 0 |
| Node/Dawn, GTX 1650 | 0 of 240 | 0.27 mm | 0 |
| Chrome 158, AMD iGPU | 0 of 240 | 0.082 mm | 0 |

Its first EG2 run read 0.97 m: the harness had evicted a tile that view needed, so a coarser level drew there. The
harness now marks a view's tiles before evicting; the library was not changed for it.

**Seen failing:** mutants of `dist/terrain-draw.js`, under Node on the AMD iGPU:

| Mutant | Result |
|---|---|
| the vertex stage ignores the edge rule's flags | EG1: holes in 216 of 240 frames |
| the grid cut on the other diagonal | EG2: 7.7 cm |
| every odd vertex fully morphed | EG2: 13 cm |
| a corner on two flagged edges not collapsed both ways | not caught, and equivalent: a corner's indices are 0 or N, both even. The line (S12's) was dead and is removed |

EH10 now holds that the draw entry bundles without a second copy of core: core's error name in it fails the check,
seen with a mutant. The entry is 6,884 B min+gzip; its line comes with E3.5.

**Tests:** `npm run test:terrain` 13 of 13; the terrain GPU suite 5 of 5 on each host.

### E3.3, shadows and the rebase (2026-11-27, the same session)

The user ran EH2 in SpiderMonkey and Bun (E1 and E2 closed, above) and said "yes u can proceed".

**Built in `draw.ts`:**
- **`casters(shadows, depthBias = 8, slopeScale = 3)`** compiles one depth-only pipeline and puts a batch in each
  cascade's pass with that cascade's camera. Each frame `view()` writes the main view's tiles into them, so the
  selection, the edge flags and the morph follow the main camera (§6.7). Nothing is culled per cascade: off-screen
  resident tiles cast too.
  - It is async, since the pipeline compiles. A call with the same system, even while the first compiles, returns the
    first's promise; another system is refused. `destroy()` removes the batches, and a `destroy()` during the
    compile leaves none (the call then rejects: "it was destroyed").
  - The cascade count comes from `getCascade` refusing past the last cascade: `getPasses()` refuses before the app's
    first `update(camera)`.
- **Receiving: `options.shadows`.** The colour shader declares the system's receiver bindings in the draw's group 1
  (`receiverEntries(3)`, `buildShadowBindingsWGSL(1, 3)`) and defines `fn terrainShadow(p: vec3f) -> f32`. Without
  the option it returns 1. The default material darkens its sunlit term by it; a game's `terrainColor` may call it, so
  Q7's signature is unchanged.
- **Phase 1 only.** A system in the atlas path (`atlasSize`) has views, not cascades, and binds five receiver
  entries, not three: `create` and `casters` refuse it by name. Before the refusal, receiving one failed in
  `createBindGroup` with a texture-dimension error. Casting into and receiving the atlas are later work, if a game
  needs them.
- **The caster bias.** The first default, 2 and 1.5, let acne through on 19% of lit pixels when it was the only
  guard. 8 and 3 hold on their own (99.1% lit), as a second guard beside a system's receiver bias.
- **The draw entry** takes the shadows' WGSL, and with it `shadowMath`'s module-level scratch vectors: gl-matrix's
  `vec3` and `mat4` (external, as in `shadows.js`; core already imports `mat4`). As shipped it is 23,141 B min and
  8,888 B min+gzip, 2.0 KB more than E3.2's. EH10 now measures it with gl-matrix external, as the library ships.

**EG3, the rebase.** The design asks for one pose in adjacent frames with the selection fixed. The first versions
moved the camera 1 mm across the border, and their measures (the changed pixels, then positions along the normal
within 200 m) passed while hiding the cause. Drawing the same pose from both sides showed it:
1. **Selection ties.** On a border, a tile's distance is a multiple of a power of two, and with the default ranges
   (64 m doubling) it is often exactly one. 1 µm then decides the selection: 108 tiles drawn from one side, 96 from
   the other, and the far ground up to 2 m apart. Not the rebase: an app draws one frame per pose. So EG3 draws with
   its own ranges, 61.3 m doubling, which no tile distance equals; the CPU's selection agrees from both sides at
   every crossing (checked first in Node).
2. **The raster's snapping.** With the same tiles, the pictures agree to 1 colour level and the horizons exactly, but
   each pixel's sample point slides along the ground by up to 46 mm at 1 km. Rasterizers snap vertices to 1/256 of a
   pixel (8 sub-pixel bits, D3D12's minimum), and the slide grows with the pixel's footprint. Measured along the
   normal (from neighbouring pixels), the ground agrees within about 4% of the slide.
3. **The vertical crossing** looked at ground 1–2 km below, where that bound is 25 mm. Its recipe now lifts the ground
   to about 1,004 m, 20 m below cell y 1's floor, and it compares 128,104 pixels within 100 m.

So EG3 checks: the same tiles and edges from both sides; each pixel's ground within 1 mm plus footprint/256 of the
other frame's surface; each pixel column's horizon within 1 pixel; no seam. It records the colour change.
Large-coordinate cancellation, I8's other half, is EG2's: two views at columns 2^40 and −2^62 are within 0.087 mm
(AMD) and 0.27 mm (NVIDIA) of the surface query.

| Crossing | Tiles, both sides | Within 100 m: pixels, the ground within | Most of the bound | Colour |
|---|---|---|---|---|
| x | the same 96 | 67,312, 0.99 mm | 40% | at most 1 level |
| z | the same 96 | 63,112, 0.63 mm | 26% | at most 1 level |
| a corner | the same 64 | 71,631, 1.41 mm | 58% (2.2 mm at 169 m) | at most 1 level |
| y, ground at 1,004 m | the same 84 | 128,104, 0.33 mm | 21% | at most 1 level |

The worst of AMD's and NVIDIA's runs; Chrome's equals AMD's. No hole pixels, and every horizon equal.

**EG6, shadows:** a ridge recipe (flat ground at 10 m, a 25 m rect raise with a 20 m falloff) under a sun travelling
(−1, −0.6, 0), seen from four views (the last from the west, where the cast shadow is). The shadow term is drawn as
white or black; a position pass places each pixel.
- **Silhouette agreement:** at each pixel on ground facing the sun (n·sun ≥ 0.1), the surface query casts a ray toward
  the sun from the ground at the pixel's (x, z). Pixels within 0.5 m of the shadow's edge (where the answer at
  x ± 0.5 m differs) are skipped: a few of the cascades' texels at these distances, as estimated from the splits (not measured). 18,222 pixels, 1,969 of them in the cast
  shadow: all agree, on every host. The CPU's rays take about 2.5 s.
- **No acne:** 9,178 of 9,259 pixels on the sun-facing flank and the ground east are bright (99.1%).
- **Lifecycle:** each cascade's pass has 0, then 1, then 0 batches (two overlapping calls and a third; destroy). A
  call cut short by `destroy()` rejects and adds none. After `destroy()`, a receiver-only draw sees the 1,025
  pixels where the shadow was lit. Another system and an atlas system (cast and received) are refused by name.

The suite is 10 of 10 on Node/Dawn AMD iGPU and GTX 1650 and on Chrome 158 AMD, with no WebGPU error.

**Seen failing,** nine mutants of `dist/terrain-draw.js` under Node on the AMD iGPU:

| Mutant | Caught by |
|---|---|
| the cascades get no instances | EG6 silhouette (16,253 of 18,222) |
| received shadows ignored | EG6 silhouette |
| casters without depth bias | EG6 acne (28 of 9,259 lit) and silhouette. First not caught: the system's default receiver bias (0.0015 in NDC, about 1 m here) prevents acne alone, so EG6 runs without it |
| the camera cell's vertical base 5 mm off above cell y 0 | EG2 (5.1 mm) and EG3 |
| the casters 1 m east of the ground (a caster frame error) | EG6 silhouette (13,031 of 18,222) and acne |
| `destroy()` leaves the caster batches | EG6 lifecycle |
| `casters()` not idempotent | EG6 lifecycle and silhouette. First it crashed the suite (a rejected `Promise.all`); the check now catches it |
| `destroy()` during the compile not seen | EG6 lifecycle |
| an atlas system received without refusal | EG6 refusals, and the WebGPU binding error the refusal prevents |

**Fixed after E3.3 (found while building E3.4, 2026-11-27).** With `options.shadows`, two draws failed
`createBindGroup` with "binding index 3 not present in the bind group layout":
- a material that never calls `terrainShadow`;
- the positions variant.

The pipeline's layout is derived from the shader ('auto'), and a binding no code reaches is left out of it, while the
draw's bind group always carried the receiver's entries. `fs_main` now references `terrainShadow` in a branch that never
runs, so the bindings stay in the layout at no cost, whatever the material does.
- EG6 checks both draws in a validation error scope: 11 of 11 on the three hosts.
- Without the reference, EG6 fails with Dawn's own message.

**Tests:** `npm run test:terrain` 13 of 13.

**Next:** E3.4, the ride's budget (EG4, EG5); E3.5, EH22 and the draw entry's size line.

### E1 and E2 closed: EH2 in every engine (2026-11-27, the same session)

The user ran SpiderMonkey and Bun ("this is result and yes u can proceed"): `npm run test:terrain:engines -- --engines
sm,sm-interp,bun,bun-nojit`. Their bundle (`59ea553aa9b85932`) is the one Claude's five V8 runs used, so all nine runs
tested the same code: the 26 tiles, the f64 point heights, the column bounds and the 200 surface answers.

| Run | Engine | Against the goldens | Warm repetition: tiles, f64 heights, surface |
|---|---|---|---|
| node | Node 24.12.0, V8 13.6 | equal | 154 ms, 98 ms, 25 ms |
| node-jitless | the same, `--jitless` | equal | 4.1 s, 0.86 s, 0.85 s |
| chrome | Chrome 158 | equal | 155 ms, 83 ms, 49 ms |
| chrome-jitless | the same, `--js-flags=--jitless` | equal | 4.9 s, 1.0 s, 0.87 s |
| edge | Edge 158 | equal | 149 ms, 92 ms, 44 ms |
| sm | the SpiderMonkey shell of Firefox 161.0 | equal | 168 ms, 87 ms, 40 ms |
| sm-interp | the same, `--no-blinterp --no-baseline --no-ion` | equal | 11.6 s, 2.5 s, 2.3 s |
| bun | Bun 1.4.5 (JavaScriptCore, WebKit `d6375c72`) | equal | 199 ms, 92 ms, 43 ms |
| bun-nojit | the same, `BUN_JSC_useJIT=0` | equal | 4.2 s, 1.1 s, 0.80 s |

Evidence: `test/out/terrain-engines/e2/` and `test/out/terrain-engines/2026-11-27T13-38-18/`, git-ignored. With EH1–EH11 and
EH23 already passing and the size lines approved, **E1 and E2 are closed.** Safari (JavaScriptCore with Apple's libm)
and Firefox itself are still not run; S10's note stands.

### E3.4, the ride's budget (2026-11-27, the same session)

Its design is [`terrain-ride-design.md`](./terrain-ride-design.md), written before any code at the user's word ("yes
condense now.md and proceed with E3.4"). The user decided its two questions:
- **R1:** the streaming loop stays in the test, and E4's guide shows it.
- **R2:** first S11's numbers. Then, shown eight rides whose worst second measured 23–33%, the user chose a worst second
  ≤ 50%. The mean's line, ≤ 4%, stands.

**EG4** (Node/Dawn, one worker thread, S11's 6 km ride at 60 km/h, a 1 s velocity lookahead, the atlas at 256):
- no tile late in 21,600 frames on either GPU, each at least 0.79 s early;
- the worker 2.5–2.6% busy on average, and 22–25% in its worst second;
- 360 frames drawn without a hole.

**EG5** (Chrome, 1920 × 1080, the GPU passes at p99):
- the terrain alone: 1.86 ms on the AMD iGPU, 2.04 ms on the GTX 1650;
- with four shadow cascades: 8.69 ms (26% of D17's 33 ms) and 2.85 ms (17% of its 16.7 ms);
- the main thread under 1 ms at p99.

**Found:**
- **The atlas is capped at 256 tiles on an engine-made device.** Such a device keeps WebGPU's default array layers,
  since core raises only `PROGRESSION_LIMITS`. The ride needs 236–238 tiles with the lookahead.
- **Chrome on this laptop uses the AMD iGPU** for any `powerPreference`; `--force_high_performance_gpu` gives the GTX
  1650.
- **The cascades are the shadows' cost on the iGPU:** 5.6 ms of the 7.8, since each draws the whole cover.
- **Receiving shadows broke with a material that never calls `terrainShadow`.** Fixed in its own commit, `9e12dcb`
  (E3.3's Results).

**Seen failing:** seven mutants: four of the streaming loop, one of the library (`removeTile` not freeing its slot)
and two of EG5's measure. The ride design's Results have each one.

**Next:** E3.5: EH22, two unrelated recipes through the same adapter, and the draw entry's size line for the user.

### E3.5, two unrelated recipes through one adapter; E3 closed (2026-11-27, the same session)

At the user's word ("ok yes proceed with E3.5").

**Built:**
- **Two fixtures, data only,** each in its own module:
  - `test/fixtures/terrain-eh22-corridor.mjs`, the source kind: a winding route flattened across a column border, its
    verge painted, a hill beside it. Cells of 1,024 m, 64 quads a tile, six levels.
  - `terrain-eh22-plateau.mjs`, the contrasting kind: three nested rotated terraces set at 8, 14 and 20 m across a
    column border, and a pit across another, with no route. Cells of 256 m, 16 quads a tile, four levels.

  Each also gives a camera to draw from and the heights its data fixes.
- **One adapter,** `terrain-eh22-adapter.mjs`, holding generation, the query and selection. Nothing in it knows which
  fixture it has. EH22's headless half (`test/terrain-eh22.test.mjs`, now in `npm run test:terrain`) and its GPU
  half (`test/terrain-gpu/run.js`) use it unchanged.
- **EH10's draw line:** 8,833 B min+gzip measured, and the line 9,400 B, approved by the user ("9,400 B
  (Recommended)").

**Found and fixed: the draw entry did work at load.** A consumer importing only `selectTiles` from
`null-graph/terrain/draw` (a data worker choosing tiles) carried 22 KB of gl-matrix.
- The cause: E3.3's receiver imports the shadows' WGSL, and `shadowShaders` took `MAX_CASCADES` from `shadowMath`,
  whose module-level `vec3.create()` and `mat4.create()` a bundler must keep.
- The fix: `MAX_CASCADES` now lives in `src/extras/shadows/limits.ts`, a module with no imports.
  `shadowShaders` and `atlasShaders` read it there, and `shadowMath` re-exports it, so every export is unchanged.
- The result: selection alone went from 26,460 B to 4,320 B min, and the draw entry imports no gl-matrix. The shadows
  suites pass (headless; 14/14 on the GPU).

**EH22:**

| Half | The corridor landscape | The stepped plateau |
|---|---|---|
| Generation: the camera's cover, every third sample against the point function | 173 tiles, 91,517 samples, all equal | 113 tiles, 5,537 samples, all equal |
| The query: support bit for bit against the triangles; rays down | 2,000 and 2,000 | 2,000 and 2,000 |
| The data's own heights (route levels; terrace heights, one in column 1) | 3, exact to 1 nm | 4, exact to 1 nm |
| Drawn: holes; the finest level against support, within 40 m | 0; 78,675 pixels, at most 0.025 mm | 0; 90,891 pixels, at most 0.125 mm |

The worst differences are NVIDIA's; AMD and Chrome measured 0.009 and 0.032 mm. The terrain suite is 12 of 12 on the
three hosts, and `npm run test:terrain` 16 of 16.

**Consumers carry what they use:**
- The plateau's consumer of generation and the query bundles only `dist/terrain.js` and its fixture (29,958 B min).
- Selection alone bundles only `dist/terrain-draw.js`'s selection (4,320 B min).
- The draw does bring its shader text: the check of the check.
- **A guard,** the gate's noun scan, which the gate itself calls "not a semantic generality test": the terrain's
  declarations name no game.

**Seen failing:**

| Mutant | Caught by |
|---|---|
| The surface takes 64 quads a tile whatever the recipe | EH22 headless, on the plateau |
| The draw takes 64 quads a tile | EH22 drawn: the plateau 5,358 hole pixels and 8.8 m off, while the corridor passes |
| The draw entry does work at load (gl-matrix scratch) | EH22's bundle check |
| The API names a route | EH22's guard |
| The draw entry 1.2 KB larger | EH10: 9,985 B, above the 9,400 B line |

**The extraction gate's four questions** (Axion's `docs/engine-and-game.md` §3), as E3 answers them:
1. **The capability and the policy.** null-graph gives the capability: generation, the surface query, selection and
   drawing. A game's policy (routes, terraces, looks) arrives as data: stamps, recipes and the material's WGSL.
2. **Can an unrelated scene leave it out?** Yes, by EH10: an app importing neither entry carries none of either. By
   EH22, a consumer carries only the parts it uses.
3. **The contrasting fixture** is the stepped plateau, a test fixture, not a second game.
4. **The tests** are EH22 (both fixtures, one adapter, both halves) and EH10.

**E3 is closed:** EH21–EH22, EG1–EG6 on the three hosts with no WebGPU error, EG4, and EG5 within D17.

**Next:** E4: the guide (`docs/api/terrain.md`, with E3.4's streaming loop) and EH12, the release note, the agent kit.

### E4, the guide and the release: 1.3.2 (2026-11-27, the same session)

At the user's word ("ok yes proceed with E4").

**The version.** E4's row targeted 1.3.1 (Q8). Axion's lock file showed npm had received 1.3.1 on 2026-11-26 without
the terrain. Asked, the user chose 1.3.2 (Q8, superseded).

**Built:**
- **[`api/terrain.md`](./api/terrain.md),** the guide. Its one checked example, `groundInScene`, streams the tiles a
  moving camera wants now and up to 1 s ahead, evicts the least recently wanted, draws the frame, and finds the ground
  under a walker. The guide also covers:
  - positions, cells and the floating origin;
  - the recipe and stamps, with every bound `checkRecipe` holds;
  - generation, the query (its caps and budgets) and drawing (every option, the material, shadows);
  - streaming (E3.4's loop and numbers), costs, refusals and limits.
- **EH12** (`test/terrain-guide.test.mjs`, now in `npm run test:terrain`), R29's way:
  - the block taken from the guide, type-checked strictly against `dist`'s declarations as an app imports them, and
    bundled;
  - then run with real generation and queries and the draw on a mock device: 193 tiles streamed over 120 frames, at
    least 126 drawn a frame, one pipeline compiled asynchronously, the road under a walker at 20.0000 m.
- **Seen failing,** three ways:
  - the guide drifting (an option the library lacks: TS2353);
  - the API drifting (dist's declarations renaming `atlasTiles`: TS2353);
  - the example not drawing ("a frame drew nothing").
- **The release:**
  - `package.json` 1.3.2;
  - the agent kit (both `llms.txt` files, the guide, validation, `test:agent-kit`), which names 1.3.2 and routes
    to the terrain guide;
  - the README's module table, with both entries;
  - [`release-1.3.2.md`](./release-1.3.2.md).

  `test:agent-kit` was seen failing on the bump first, then passed 4 of 4.

**Checked:**
- **Headless:** the seventeen suites exit 0, `test:terrain` 17 of 17 among them.
- **Core:** the production build of `dist/index.js` equals 1.3.1's committed one, byte for byte. Core is unchanged.
- **The GPU matrix:** every GPU suite passes with no WebGPU error: 20 of 20 under Node/Dawn on the AMD iGPU and on the GTX 1650 (482 checks each), and 16 of 16 in Chrome on the AMD iGPU (465 checks).

**The ground is done:** E0–E4. The pieces (E5–E7: holes, interiors, placed pieces, floating islands) wait in
[`terrain-pieces-design.md`](./terrain-pieces-design.md) until a Nekobin line pulls one. Q9 (the far field) and Q10
(the query's type, Axion's) stay open. Tagging `v1.3.2` and publishing are the user's.
