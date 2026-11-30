# The ground at speed: Axion's NG-33 to NG-39 (design)

**Draft 1, 2026-11-30.** Asked by the user: "could u proceed with … NG33 and onwards". The requests are Axion's NG-33 to
NG-37 and NG-39 (`D:/orion-realms/axion-engine/docs/null-graph-requests.md` §14), written that day from Axion's
pop-in analysis at 100 to 500 m/s (its `streaming-design.md`, C15, proposed) against 1.3.3 at `f0f2705`. NG-38 was
withdrawn into NG-9's remainder (its §3). Written before any code. Nothing built.

| | |
|---|---|
| **Parents** | [`terrain-design.md`](./terrain-design.md) §6.4 (selection, balancing, the morph), §6.7 (the draw, shadows), Q9 (the far field); [`shadows-design.md`](./shadows-design.md) §8.3 (sampling, the fade band); [`terrain-requests-design.md`](./terrain-requests-design.md) (NG-28, NG-29: the form this follows) |
| **Release** | 1.3.4, after S5 (Q-S3) |
| **Wanted by** | Axion's C15, in this order of use: NG-33 and NG-34 (C15.1, C15.2), NG-35 and NG-36, NG-39 (C15.6); NG-37 with NG-9's remainder after C15.2. All P2: none blocks C15, each has a workaround |
| **Status** | **Decided 2026-11-30 by the user:** Q-S1 to Q-S4 as recommended (five now, NG-37 later; `arrivalMorph` off, one level at a time; 1.3.4 after S5); the size line, asked again, 11,500 B provisionally from S2 and 12,250 B at S5. **Built, 1.3.4** (S1–S6, one phase a commit; Results). Not tagged, published or pushed: the user's |

## 1. Purpose

Axion streams its ground through `TerrainDraw` at camera speeds of 100 to 500 m/s. Six things in null-graph show at
that speed, or cost too much at the radii it needs:

| # | What the user sees, or pays | Asked |
|---|---|---|
| NG-33 | A line at `shadowDistance` where shadows switch on, sweeping the ground at the camera's speed | `ShadowConfig.fadeDistance`: every receiver fades to lit over the last metres |
| NG-34 | Every resident tile cast into every cascade, and drawn in colour behind the camera | Casters culled to each cascade; the colour batch to the view |
| NG-35 | A tile that arrives while the camera is inside its band snaps the surface in one frame | A split made by an arrival morphs in over `arrivalMorph` seconds |
| NG-36 | 625 columns cost the selection about a millisecond a frame, every frame | The selection kept while nothing has changed |
| NG-37 | No ground past (2R + 1)² columns | Levels above a column's root (Q9) |
| NG-39 | Ranges fixed at `create` | `setRangeScale(s)` |

**Recommended scope (Q-S1):** NG-33, NG-34, NG-35, NG-36 and NG-39 here, in five phases (§8). NG-37 and NG-9's
remainder (the main screen pass in `depth32float` with reverse-Z) are a step of their own, designed after this one
ships: they change the selection's root, the generator's levels, the vertex stage's level arithmetic and core's main
pass, and need a spike (§7).

## 2. Facts (read 2026-11-30, at `f0f2705`)

| Fact | Where |
|---|---|
| Past the last split `sampleShadow` returns 1.0; the cascades cross-fade over `blendTexels` | `src/extras/shadows/shadowShaders.ts:93`, 96–102 |
| The atlas path does the same for its directional light | `src/extras/shadows/atlasShaders.ts:159`–171 |
| `ShadowData.lightDir` is a `vec4`, its `.w` "unused" and packed 0 | `shadowShaders.ts:29`; `shadowMath.ts:445` |
| The terrain's receiver is `sampleShadow(p)`, so a fade there reaches it | `src/extras/terrain/draw/draw.ts:182` |
| `view()` writes one instance array to the colour batch and every caster batch | `draw.ts:356`–357 |
| A cascade's CPU matrices are `cascadeResults[k].viewData` (viewProj at 0), private, made by `update(camera)` | `ShadowSystem.ts:141`, 425–447; `shadowMath.ts:338` |
| `Camera.bufferData` holds viewProj at float 0 | `src/core/cameraLayout.ts` |
| Each tile carries `min` and `max` over its own (N + 1)² samples | `src/extras/terrain/types.ts:93`–95 |
| A node splits when its box is within `ranges[k + 1]` and its four children are resident | `src/extras/terrain/draw/select.ts:100`–103 |
| The morph follows distance alone: `m = clamp((d − start) · inv)` | `draw.ts:155`–157 |
| The instance's sixth word is `pad`, written 0 | `draw.ts:105`, 346 |
| `TerrainU` fills its 128 B uniform (local, baseY, sK, N, K, QK, starts[12], inv[12]); `view()` writes all 128 B each frame | `draw.ts:106`, 338–341 |
| `ranges` and the f32 bands are fixed at `create` | `draw.ts:238`, 279–280 |
| The draw entry is 9,501 B min+gzip against a 9,700 B line | `terrain-requests-design.md` §9 |

**Measured here** (`selectTiles` alone, Node 22, the residency and bounds callbacks free; 300 calls, the camera moving
1.6 m a call):

| Draw | Tiles | ms a selection |
|---|---|---|
| The endless valley today: L 2,048 m, K 6, R 1 | 15 | 0.11 |
| C15.2: the same at R 3 | 55 | 0.25 |
| The blocks' far land: L 128 m, R 12, K 0 (nothing splits) | 625 | 0.66 |
| The same at K 2 | 631 | 1.03 |

At K 0 nothing splits, yet 625 roots cost 0.66 ms. The cost is the selection's own bookkeeping, not the tree: a
`Map` keyed by number for every leaf, balancing that walks every leaf's four edges and allocates an array for each,
the flag pass's covering search, and a sort. The draw's `view()` adds a string key per residency test and per tile
(`draw.ts:335`, 345), not counted above. **So NG-36 is two things (§6):** the selection made cheap every frame, which
helps while flying too, and the request's reuse while still.

## 3. NG-33: the shadow's fade at its end

### 3.1 Definition

- **Symbols:** `D` is `shadowDistance`, `F` is `fadeDistance`, `z` a receiver's view depth, `s(z)` what `sampleShadow`
  returned in 1.3.3.
- **F-I1:** `sampleShadow` returns `mix(s(z), 1, clamp((z − (D − F)) / F, 0, 1))` when `F > 0`, and `s(z)` when
  `F = 0`. So the fade ends at 1.0 exactly at `D`, where 1.3.3 already returns 1.0: no line remains.
- **F-I2:** with `F = 0` (the default) the WGSL's output and the packed uniform are 1.3.3's for every receiver.
- **F-I3:** `0 ≤ F ≤ D`; out of range, `ShadowSystem` throws by name at construction. *As built:* the bound was
  `D − split₍last−1₎`, to keep the fade inside the last cascade. But the splits follow the camera's near plane, known
  only at `update`, and a longer fade is still right: it applies after the cascades' cross-fade, to whatever they
  gave.
- **F-I4:** the atlas path's directional light fades alike (same formula on `cascadeSplits[last]`).

### 3.2 How

- `ShadowConfig.fadeDistance?: number` (metres, default 0), checked in the constructor.
- Packed into `lightDir.w` (Phase 1; `packShadowData` takes it as a last, optional argument) and into the atlas
  `ShadowParams`' first pad, renamed `fadeDistance`: no struct grows, no binding changes, and a 1.3.3 shader reading
  the uniform ignores it.
- In `sampleShadow`, after the cascade's value (cross-fade included):
  `let f = shadow.lightDir.w; if (f > 0.0) { lit = mix(lit, 1.0, clamp((viewDepth − (D − f)) / f, 0.0, 1.0)); }`, with
  `D` the last `splitFar`. `SHADOW_BIASED_WGSL` calls `sampleShadow` and follows.
- Nothing in the terrain changes: `terrainShadow` is `sampleShadow`. Axion's two copies of its curve go.

### 3.3 Tests

- **Headless (shadows' suite):** the packing of `F` and its refusals; the WGSL reads it after the cross-fade.
- **GPU:** a receiver plane under one caster: with `F = 0` the frame equals 1.3.3's byte for byte; with `F = 20 m`
  the shadow's darkness along the view ramps monotonically to lit, reaching 1.0 at `D`, and is unchanged before
  `D − F`. The atlas path likewise. On the three hosts.
- **Mutants:** the fade ignored (ramp check); the fade from the camera instead of to `D` (unchanged-before check).

## 4. NG-34: casters per cascade, colour to the view

### 4.1 Definition

- **Symbols:** `S` the selection (the drawn tiles), `B(t)` a tile's box: its x and z extent, cell-relative, and its
  own `[min, max]` heights relative to the camera's cell base. `V(M)` the clip volume of a view-projection `M`.
- **C-I0, opt-in:** both culls run only when `view()` is given the frame's camera. Without it, the colour batch and
  every caster batch get all of `S`, and the instance bytes are 1.3.3's. *Refined before building:* the design had the
  casters culled whenever the system had fitted cascades. But a caller that calls `view()` before
  `shadows.update(camera)`, as EG6 does, would then cull its casters to last frame's cascades: a caster just entering
  a cascade would be missing for a frame. The camera is the caller's word that it follows the order below.
- **C-I1, the colour batch:** given the frame's camera, it draws `{t ∈ S : B(t) ∩ V(camera.viewProj) ≠ ∅}`.
- **C-I2, a cascade's casters:** given the camera, and a `ShadowSystem` that has fitted its cascades, cascade k draws
  `{t ∈ S : B(t) ∩ V(cascade k's viewProj) ≠ ∅}`. That volume is already extruded toward the light by
  `casterExtrusion` (§5.4 there), the same volume the system's own casters are culled to. A system not yet updated
  has no cascades: all of `S`.
- **C-I3, the shape is the selection's:** flags and the morph come from `S` whole. Culling removes instances, never
  changes one, so a culled neighbour cannot open a crack in a drawn tile.
- **C-I4, conservative:** `B(t)` holds every vertex the tile can draw at any morph: a morphed vertex is a convex mix of
  the tile's own samples, and the edge rule moves odd vertices onto even ones. So no drawn pixel's tile is culled.
- **C-I5, exact:** a tile outside a view's clip volume puts nothing in that view: no fragment on the screen, no depth
  in the cascade (the rasterizer clips at every plane, the cascade's near plane included). So culling changes no
  pixel and no shadow-map texel. EG9 checks it byte for byte.
- **The order, with the camera:** `shadows.update(camera)`, then `draw.view(…, { camera })`, in the frame. The guide
  says so.

### 4.2 How

- `view(cell, local, options?: { camera?: { bufferData } })`: the `Camera` the pass draws with this frame, read for
  its viewProj (float 0, in the tiles' cell-relative frame). A test of a box against a viewProj's six planes
  (Gribb–Hartmann; WebGPU's clip depth is 0 to w), one per tile and view, on the CPU.
- A tile's box is exact in x and z, which are exact f32 dyadics (§6.7 there). Its heights are padded by a millimetre
  and a few f32 ulps of the values, as the vertex stage computes `height − baseY` in f32.
- The cascades' matrices from `ShadowSystem.fittedCascades`, public since Phase 1: `update` makes them, each
  `viewData` holding its viewProj at float 0. *As designed this was a new accessor, `cascadeViewProj(k)`; found
  already there while building S1, so the shadows entry gains nothing for NG-34.*
- A scratch instance array per caster batch (capacity × 32 B, at most four), filled by the cull, each written with
  `updateBatchData`.
- `stats` gains `colorTiles` (the colour batch's instances) and `casterTiles` (one count a caster batch).
  `drawnTiles` stays the selection's count, as 1.3.3's.

### 4.3 Tests

- **Headless (a new file, `test/terrain-streaming.test.mjs`, on TM's mock):** each tile with a vertex inside the frustum
  is kept (a sampled check, independent of the box test); the kept are in the selection's order, with their words
  unchanged; a tile beside the view but tall enough to enter it is kept (C-I4); the casters likewise against a
  stand-in system's fitted cascades; no camera, or no cascades: every tile, as 1.3.3.
- **GPU:** EG6's ridge seen from four headings: the frame with culling equals the frame without, byte for byte
  (C-I4 on the device), with fewer colour tiles; the cast shadow's pixels unchanged with fewer caster tiles.
- **Mutants:** the far plane's test inverted; the height bounds left out (a tall tile above the frustum's base culled:
  the four headings catch it); the cascades given the colour list.

## 5. NG-35: an arrival morphs in

### 5.1 Why a per-tile morph alone would crack

The morph is a function of the vertex's position and level only, so a vertex two tiles share is the same bits from
either (S12's watertightness). A morph floor carried per instance breaks that: a fading tile's edge vertex would sit at
its coarser midpoint while the neighbour, not fading, puts the same vertex at its own height. So the floor must be a
function of position and level too, the same from both sides.

### 5.2 Definition

- **An arrival split:** node n at level k splits this frame, and last frame it was **held**: within `ranges[k + 1]`
  but drawn as a leaf because a child was not resident. A split by distance alone (the camera crossed the range, the
  children resident) is not one.
- **A fading region:** `R = (k + 1, box of n, t₀)`, made at an arrival split at time t₀. Its floor at time t is
  `φ(t) = 1 − smoothstep(0, A, t − t₀)`, A = `arrivalMorph`; the region ends when φ reaches 0.
- **The morph with regions:** a vertex computed at level ℓ (its own, or the coarser one on a flagged edge) at canonical
  position C morphs by `max(m_distance, max{φ(R) : R at level ℓ, C ∈ closed box of R})`.
- **A-I1, watertight:** two tiles that share a vertex compute it at the same level from the same C, and see the same
  regions (§5.3), so they agree to the bit, as today.
- **A-I2, from the parent's surface:** at φ = 1 a child's odd vertices are at its coarser edge's midpoints, the
  parent's surface, wherever the parent was not itself in its own band (d below `start₍k−1₎`); beside it, the
  difference is the parent's own morph, which 1.3.3 has at every split too.
- **A-I3, one level at a time:** a child of a fading region does not split until its region ends. So a camera that
  slows and gets every level at once refines a level each A seconds, each one faded (Q-S2).
- **A-I4, off by default:** `arrivalMorph` 0 (the default) adds no binding and no WGSL: the shaders and the instance
  bytes are 1.3.3's.
- **A-I5, the casters agree:** they run the same `vertexAt` with the same regions, so shadows follow the fade.

### 5.3 How

- **The selection reports held nodes.** `selectTiles` gains an optional `held` callback: called for each node in range
  whose children are not all resident. The draw keeps last frame's held set; a node in it that splits now makes a
  region. It also passes `fading(column, level, i, j)` so that A-I3 holds (the node splits only if not fading).
- **The regions reach the vertex through the instance's `pad` word**, which is 0 today: the offset and count of the
  tile's regions in a small storage buffer (group 1, a new binding, colour and caster pipelines). The CPU lists for
  each drawn tile the regions at its level and the level above whose closed boxes meet its closed box (a few at most).
  A vertex on a shared edge lies in a region's closed box only if both tiles' boxes meet it, so both lists hold it
  (A-I1).
- **Time:** `view(…, { time })` in seconds; default `performance.now() / 1000`. A film or a held instant (Axion's
  `heldAt`) passes its own.
- **Bounds:** at most 256 live regions; past that, a new arrival splits without a fade, counted in
  `stats.unfadedSplits`.
- `TerrainDrawOptions.arrivalMorph?: number`, seconds, 0 to 2 (0).

**As built (S5), four refinements:**
- **The hooks.** `SelectReport` carries them: `waiting(column, level, i, j)` and `whole(column, level, i, j)`.
  - `waiting` names a node drawn whole although within its split range. That covers a child not resident, a node
    `whole` held, and a node balancing collapsed.
  - The last makes a split that a change in balance releases fade in too, where 1.3.3 snapped it.
  - The nodes are named from the final leaves, after balancing: a node named earlier can vanish under an ancestor's
    collapse (TS9 found it).
- **`whole` also holds the children of a node that was waiting at the last selection.** So the frame a waiting node
  splits, its children stay whole with no second pass, and A-I3 holds from the first frame.
- **A tile lists at most 8 regions.** A tile's closed box meets at most four nodes of the level above: its parent and,
  at a corner, two edge neighbours and a diagonal one. Two levels above it is the same. So `MAX_LISTED` is 8 words a
  tile.
- **A-I2 measured (EG10):**
  - at an arrival, 5 of 22,205 pixels of the node moved by more than a millimetre (at most 2.3 mm);
  - at a handover from one level's fade to the next, nothing moved by more than a millimetre within 87.6 m. Beyond, up
    to 72 mm moved: that is where the fading level's parent (level 4) is in its own morph band, and the next level
    fades in from its unmorphed samples;
  - the same holds at any split by distance in 1.3.3, by the same construction. It is not measured separately here.

### 5.4 Tests

- **Headless:** `selectTiles`' `held` callback on a fixture where one child arrives; the held-then-split rule; a split
  by distance makes no region; A-I3's deferral; the region lists (each shared edge's two tiles list the same regions).
  `arrivalMorph` 0: the shaders and instance bytes are 1.3.3's.
- **GPU (EG2's position target):** a child made resident at t₀ under a still camera:
  - at t₀ its positions equal the parent's frame at t₀ − 1 within one ulp where A-I2 holds;
  - at t₀ + A they equal the distance-only frame;
  - between, the heights move monotonically;
  - at every frame, every shared edge is watertight (EG2's crack test), through the fade and on flagged edges beside it.
- **Mutants:** the floor per instance instead of per region (EG2's crack test fails); regions not listed for the
  neighbour; the casters without regions (a shadow edge moves ahead of the surface).

## 6. NG-36 and NG-39: a cheaper selection, kept while still, scaled while running

### 6.1 The selection made cheap (every frame)

- The same output, to the tile and the flag, in less time. Ideas, each measured: typed arrays indexed by column for
  the roots; balancing driven from the split nodes, not from every leaf (a root leaf with no split neighbour has no
  work); `across` without an array; numeric residency keys in the draw (`slots` keyed by a number, not a string).
- **Target, to be measured, not promised:** the far land's 625 roots under 0.15 ms (0.66 today), and the K 2 case
  under 0.3 ms (1.03).
- **The check:** EH21's selections, and a new fuzz of 2,000 random cameras, residencies and radii, compared tile for
  tile and flag for flag with 1.3.3's `selectTiles`, kept in the test as the reference.

### 6.2 Kept while still (the request)

- **K-I1, exact:** `view()` reuses the last selection only when it would select the same: the residency has not
  changed (no `setTile` or `removeTile` since), the scale has not (NG-39), no fading region began or ended, the camera
  is in the same cell, and it moved less than the **margin**: the least `|d − ranges[k + 1]|` over every node whose
  split was decided by distance with its children resident. Distance is 1-Lipschitz in the camera's position, so no
  decision can change within the margin. No approximation, no hysteresis, no pop.
- The instances are not written again, unless NG-34's colour cull changed (a camera that turns). The uniform is
  written as now.
- `stats.reused` says it, a frame at a time (*as built:* a flag, not a count; a caller counts).
- **What it does not help:** a camera that moves a metre and more a frame. That is §6.1's job.

### 6.3 `setRangeScale(s)` (NG-39)

- `s` a finite number in [1/8, 8]. The draw's ranges are `ranges × s`, still each the double of the next; the bands
  and `starts` are recomputed in f32 and reach the GPU with the next `view()`, which writes the whole uniform already.
- `draw.ranges`, read-only: the scaled ranges, for a streamer that calls `selectTiles` itself, so the two agree.
- **A change moves every morphing vertex at once,** by about `Δs / (s · morph)` of its half-sample offset. The guide
  says to change it a little a frame (1 to 2%); the draw does not ease it.
- With NG-35: a finer scale whose tiles are not yet resident makes held nodes, so their arrival fades.

### 6.4 Tests

- §6.1's fuzz; a reuse fixture: still, then moving less than the margin (reused), then more (selected again, equal to
  a fresh selection); a `setTile` between still frames (not reused). `setRangeScale`: its refusals; the bands equal a
  draw created with the scaled ranges, byte for byte; `selectTiles` with `draw.ranges` equals the draw's.
- **Measured:** `view()`'s CPU time for the far land's 625 columns, still and flying, before and after, recorded in
  Results.

## 7. NG-37 and NG-9's remainder: later, in a design of their own (Q-S1)

Levels above a column's root change four things at once, each needing more than this design can settle:
- **the selection's root:** a node of 2^m × 2^m columns, aligned to 2^m in column coordinates, so the quadtree starts
  above the column. Balancing and the edge rule then cross a level-0 border into level −1;
- **the generator:** negative levels, a node's key a column aligned to 2^m, still exact at its samples;
- **the vertex stage:** `level` and the shifts (`K − level`, `u32`) signed; the morph of a level-0 tile toward level −1;
  `starts` and `inv` past their 12 entries (K 8 plus three);
- **core's main pass:** `depth32float` with reverse-Z (NG-9's remainder), once the far plane passes about 8 km;
  every pipeline that draws to the screen then compares `greater`.

A spike first: one ring of level −1 around R = 1 on the endless valley, watertight under EG2, and the depth at 15 km
with and without reverse-Z. Axion uses it after C15.2, so it does not wait on this design's phases. It also answers
this repository's own Q9.

## 8. Build order

| Phase | What | Exit |
|---|---|---|
| S1, NG-33 | `fadeDistance`; the shadows suite; the GPU ramp, both paths | Headless and the shadows GPU suite on the three hosts; the mutants caught. One commit |
| S2, NG-34 | `view(…, { camera })`; the culls, from `fittedCascades`; stats | The terrain suites; EG6 with culling equal to without, on the three hosts. One commit |
| S3, NG-36 | §6.1's faster selection with its fuzz; §6.2's reuse | The fuzz equal to 1.3.3's; the times recorded. One commit |
| S4, NG-39 | `setRangeScale`, `draw.ranges` | Headless; EG1–EG7 unchanged. One commit |
| S5, NG-35 | `held`, regions, `arrivalMorph` | The fade checks and EG2's crack test through the fade, on the three hosts. One commit |
| S6, the release | 1.3.4 (Q-S3); the guide; the agent kit; the note | Every headless suite; the GPU matrix as for 1.3.3 |

S3 and S4 come before S5 because the fade's regions end and begin inside the reuse rule and the scale. Each commit is
validated alone in a temporary worktree, as the tree holds others' uncommitted files. Tag, publish and push stay the
user's.

**Sizes:** the draw entry is 9,501 B against 9,700 B. Estimated: S2 +350 B, S3 ±200 B, S4 +120 B, S5 +900 B, about
11,000 B in all. If a phase ends above the line, I stop and ask (Q-S4). The shadows entry grows by about 60 B.

## 9. Docs

- `docs/api/terrain.md`: the frame's order (shadows' update, then `view`); `view`'s options; `arrivalMorph`;
  `setRangeScale` and `draw.ranges`; the stats; the regions' bound.
- `docs/api/shadows.md` and its shader reference: `fadeDistance` (S1).
- `terrain-design.md` §6.4 and §6.7: pointers here; Q9 pointed at §7.
- `docs/release-1.3.4.md`; `plan.md` §5, item 20.
- **Not edited:** Axion's request list, which is Axion's.

## 10. Questions

1. **Q-S1, the scope.** **Recommended:** NG-33, 34, 35, 36 and 39 here (S1 to S6); NG-37 with NG-9's remainder in a
   design of their own, after a spike, started once this ships or sooner if Axion's C15.2 reaches them first.
   *Instead:* all of them in this design, which then waits on the spike.
2. **Q-S2, NG-35's defaults.** **Recommended:** `arrivalMorph` off by default (0), so 1.3.3's shaders stay byte for byte
   unless asked; and one level at a time (A-I3), so every level fades. *Instead:* on by default at 0.3 s; or every
   level at once, the finer ones fading only from the next coarser level, never the old surface.
3. **Q-S3, the version.** **Recommended:** 1.3.4, one release after S5, as 1.3.2 and 1.3.3 carried features.
   *Instead:* 1.4.0, since five features and two new public APIs is a minor by semver; or a release after S2, for
   Axion's C15.1 and C15.2 first, and another after S5.
4. **Q-S4, the draw entry's size line.** **Recommended:** measured at each phase, the line raised once, at S5, to what
   it measures plus 200 B, with your word then. *Instead:* hold 9,700 B, which S2 already passes.

   **Asked again at S2 (2026-11-30):** S2 measured 10,122 B, so raising only at S5 would leave S2 to S4 committed with
   EH10 failing. The user chose "Provisional 11,500 B now (Recommended)": 11,500 B from S2's commit, and at S5 the
   last line, its measure plus 200 B, with the user's word then.

   **Set at S5 (2026-11-30):** S5 measured 12,042 B. The user chose "12,250 B (Recommended)".

## Results

### S1, NG-33: the fade at shadowDistance (2026-11-30)

**Built,** in `src/extras/shadows/`:
- `ShadowConfig.fadeDistance` (metres, default 0), refused outside 0 to `shadowDistance` by name, in the constructor.
- **Phase 1:** packed into `ShadowData.lightDir.w`, which 1.3.3 packed 0 (`packShadowData` takes it as a last, optional
  argument). `sampleShadow` applies it after the cascades' cross-fade, to the last split: every receiver follows,
  `shadowFactorBiased` and the terrain's `terrainShadow` included.
- **The atlas path:** `ShadowParams`' first pad is now `fadeDistance`; the decorator applies the same fade to the
  directional light.
- No struct grows and no binding changes.
- **Two refinements while building**, written into §3 and §4:
  - F-I3's bound is `D`, not `D − split₍last−1₎`: the splits follow the camera's near plane;
  - NG-34 needs no new accessor, as `fittedCascades` is public already.
- The fade's comments sit in TypeScript, not in the WGSL: the terrain's draw entry bundles the receiver chunk, and WGSL
  ships as written.

**Headless:**
- **The shadows suite gains "NG-33":** the packing (only `lightDir.w` changes); the system's packing on each update; four
  refusals by message; the atlas's `ShadowParams` float 10; the WGSL's order (the fade after the cross-fade).
- **TM1** (`test/terrain-material.test.mjs`) pins the terrain's receiver shader to 1.3.2's hash, and the fade changed
  it. TM1 now puts 1.3.3's two shadow chunks back first, from a new fixture (`test/fixtures/shadow-receiver-1.3.3.mjs`,
  copied verbatim from `f0f2705`), and the 1.3.2 pins stay unchanged. So the fade is that shader's only change, and the
  fixture is exact, since the hash matches.

**On the device,** T9 in the shadows GPU suite. A 200 m disc of an occluder at y = 3 is in the shadow maps only; the
scene draws the ground alone. D = 60 m, F = 20 m.

| Check | What | Each host |
|---|---|---|
| T9a | `sampleShadow` in a compute pass at 160 points along a level camera's axis, F = 0 and F = 20, against `mix(s, 1, clamp((z − (D − F)) / F))` with s = 0 | Largest error 0 and 3.6e-8; 119 and 79 points shadowed, as expected; at 45.25, 50.25 and 59.75 m: 0.2625, 0.5125, 0.9875 |
| T9b | Phase 1 and the atlas, frames through the lights' decorator: without a fade, the line at D | Shadowed 38, lit 191; 104 rows before D − F, 28 in the band, 20 past D |
| T9c | The fade changes no pixel before D − F or past D | 0 of 124 rows, both paths |
| T9d | Inside the band: never darker, never falling, no step | 0 falls; the largest step 8 (the line: 153) |

- 22 of 22 checks on each of the three hosts: Node/Dawn on the AMD iGPU and on the GTX 1650, and Chrome on the AMD
  iGPU.
- The terrain GPU suite is 19 of 19 on the three hosts. EG6's counts are 1.3.3's: 18,222 of 18,222 agree, and 9,178
  of 9,259 are bright.

**F-I2, byte for byte:** the shadows and terrain suites, frames saved on 1.3.3's shadows code and on S1's, on each GPU.

| Frames | AMD iGPU | GTX 1650 |
|---|---|---|
| T1, T5, T7; T9's two with no fade; EG1, EG6 and EG7c's receiver frames, EG8, EH22 (18) | Equal to 1.3.3's | Equal to 1.3.3's |
| T9's two with a fade (Phase 1 and the atlas) | Differ, as they must | Differ |

**Seen failing:**
- **On 1.3.3's shadows code, with S1's tests:** T9a at F = 20 (error 0.99; 119 points shadowed, 79 expected), and T9d
  on both paths (a step of 153). The headless check fails too.
- **Six mutants of `dist/shadows.js`, each caught:**

| Mutant | Caught by |
|---|---|
| The Phase 1 fade ignored | T9a, T9d (Phase 1) |
| The fade from the camera, not to D | T9a, T9c, T9d (Phase 1); the headless check |
| The atlas fade ignored | T9d (the atlas); the headless check |
| The system packs no fade | T9a, T9d (Phase 1); the headless check |
| The refusal left out | The headless check |
| The atlas params without the fade | T9d (the atlas); the headless check |

**Size:** the terrain draw entry is 9,559 B min+gzip, from 9,501 B (+58 B), within the 9,700 B line. With the fade's
comments inside the WGSL it was 9,641 B.

**Docs:**
- `docs/api/shadows.md`: the option, its row, and the example.
- `docs/api/shadows-shader-reference.md`: `ShadowData`, `sampleShadow`, `ShadowParams` (now the source's, with
  `blendTexels`), and a row in the symptoms table.

### S2, NG-34: casters per cascade, colour to the view (2026-11-30)

**Built,** in `src/extras/terrain/draw/draw.ts`:
- `view(cell, local, options?)`, with `TerrainViewOptions` exported. Its `camera` is the `Camera` the pass draws with
  (read for `bufferData`'s viewProj).
- **With the camera:** each tile's box is computed as the instances are written: x and z from its key, the heights from
  the tile's own `min` and `max` less `baseY`. Every side is padded by a millimetre and 2^-20 of the values, for the f32
  rounding of `height − baseY` and of the clip transform.
  - Then one cull per view: the colour batch against the camera, and each caster batch against its cascade's viewProj
    from `fittedCascades`. Each cull uses the six Gribb–Hartmann planes and WebGPU's 0-to-w depth.
  - The kept records are copied, in order and unchanged, into one scratch array, which `updateBatchData` copies at the
    call.
- **Opt-in (C-I0):** without the camera, 1.3.3's writes. With it but no fitted cascades, every tile casts.
- `stats.colorTiles` and `stats.casterTiles`.
- No new shadows API: `fittedCascades` was already public (§4.2).

**Headless,** `test/terrain-streaming.test.mjs`, now in `test:terrain`, on real tiles of the fixtures' recipe. TS1 to TS4
were seen failing on S1's draw (4 of 4), then pass (4 of 4).

| Test | What |
|---|---|
| TS1 | Four poses: every tile with a vertex of its 9 × 9 grid in the frustum is kept; every tile wholly behind the camera is dropped; the kept are the selection's records in order, word for word; the selection unchanged by the option |
| TS2 | Nine roots under a camera 100 m up, looking 10° above the horizon through a 10° field: none kept. The column ahead with one sample 3 km up: kept, alone |
| TS3 | A stand-in system: before it fits, both casters get every tile; fitted, a 256 m cascade keeps the tiles meeting it and none well outside, a cascade over everything keeps all, and the colour batch keeps its own set |
| TS4 | Without the camera: the colour batch and both casters get the same records, 1.3.3's layout; the three counts equal |

**On the device,** EG9 in the terrain GPU suite: the hills, casting and receiving a low sun's shadows, from eight poses
(grazing, high, looking up), each frame drawn with every tile and then with the culls.

| Check | Each host |
|---|---|
| The frames equal, byte for byte | 0 bytes differ over the eight poses |
| The culls left tiles out | Of 102.8 tiles selected a frame: 38.9 drawn in colour, 32.9 and 80.1 cast (cascades 0 and 1) |

- The terrain suite is 21 of 21 on the three hosts: Node/Dawn on the AMD iGPU and on the GTX 1650, and Chrome on the
  AMD iGPU.

**Mutants** of `dist/terrain-draw.js`:

| Mutant | Caught by |
|---|---|
| The height bounds left out (the box flat at 0) | TS2; EG9 (273,352 bytes differ) |
| The far plane inverted | TS1, TS2, TS3; EG9 |
| The casters given the colour cull | TS3 |
| A record copied short (its offsets lost) | TS1, TS2, TS3; EG9 |
| x and z swapped in the box | TS1, TS2, TS3; EG9 |
| The near plane as OpenGL's (z ≥ −w) | **Not caught, and not a defect:** it keeps more, never less. A perspective frustum's side planes meet at the eye, so its near plane decides only boxes within 0.5 m of it. A cascade would keep tiles up to one depth range past its extrusion |

**The CPU's cost,** `view()` on a mock device after warm-up (2,000 calls):
- radius 1: 72 tiles, 24 in colour, 0.188 ms plain and 0.208 ms with the colour cull;
- radius 3: 112 tiles, 40 in colour, 0.64 and 0.42 ms, which is noise.
- EG9's first measure, eight cold calls, read 0.7 against 1.7 ms: JIT warm-up. It is not in the suite.

**Size:** the draw entry is 10,122 B min+gzip (+563 B). That is past the 9,700 B line, so the user set a provisional
11,500 B (§10, Q-S4).

**Docs:**
- `docs/api/terrain.md`: `options.camera`, the order `shadows.update(camera)` then `view`, and the stats.
- `terrain-design.md`: pointers from §6.4 and §6.7, and Q9's note.
- The guide's checked example (EH12) is unchanged, since the culls are opt-in.

### S3, NG-36: the selection made cheap, and kept while still (2026-11-30)

**Built:**
- **`selectTiles`** (`select.ts`): 1.3.3's tiles and flags, by other means, and an optional fifth argument, a
  `SelectReport`, whose `margin` it sets.
  - **Balancing** walks the split nodes below the roots. It collapses one whose parent borders a leaf of the parent's
    level on a side they share, and repeats until nothing changes. Every such collapse is forced in any balanced cover,
    so the walk ends at the one largest balanced cover, the one 1.3.3's walk over every leaf found.
  - **A flag is one lookup**, a leaf one level coarser across the edge: leaves are disjoint, so 1.3.3's search down the
    chain could find no other.
  - **`across`** writes into four locals instead of returning an array.
  - **One `visit` function** serves every column.
  - **The columns' bigints** are made once per row and column, not once per column.
  - **The keys** are sorted as a `Uint32Array` filled by a loop. `Float64Array.from(iterator)` had taken 56% of the
    time.
  - **The margin** is the least `|d − r|` over the decisions distance could change: the splits made, and the nodes out
    of range. A node in range with a child missing stays a leaf wherever the camera is, and its children's residency is
    never asked again, so 1.3.3's calls to `resident` are made unchanged.
- **The draw** (`draw.ts`):
  - the resident tiles keyed by column x, then z, as bigints (a `Map` compares them by value), then by
    `(level · 256 + i) · 256 + j`, with the last column looked up remembered. 1.3.3 built a string a residency test and
    a tile. A column given in numbers still finds its tiles, as 1.3.3's strings did (`BigInt()` on the way in);
  - each column's height bounds kept beside its tiles. They widen as tiles come and are recomputed as one goes, as
    1.3.3's were;
  - `view()` keeps its last selection while no tile has come or gone (a version, bumped by `setTile` and
    `removeTile`), the cell is the same, and the camera is within the margin less `L·2^-40`. Then it returns the same
    array, and the instances and each tile's box stand. Without a camera, nothing is written if the last frame wrote
    everything; with one, the culls run as always;
  - the boxes are now made with every selection, so a kept selection can be culled. `morphingTiles` is counted every
    frame;
  - `stats.reused`.

**Headless,** `test/terrain-streaming.test.mjs`. TS5 to TS7 were seen failing on S2's code (3 of 3), then pass.

| Test | What |
|---|---|
| TS5 | 2,000 random selections (L 64 to 4,096 m, K 0 to 6, R 0 to 12, cells to 2^40, half the cameras on the ground, partial residency below the roots) equal 1.3.3's, kept as `test/fixtures/select-1.3.3.mjs`, 1.3.3's source with only its types stripped: 506,293 tiles, 60,158 flagged. And 1,455 moves of 20% to 99% of the reported margin, each selecting the same |
| TS6 | 400 frames of a camera wandering at steps of 0 to 25 m, tiles coming and going 25 times: 282 frames kept, and every frame's tiles, written instances and `morphingTiles` those of a twin draw made to select afresh each frame |
| TS7 | Still, a millimetre, half the margin: kept, and without a camera nothing written. With a camera turned: kept, the culls following. A tile come, a tile gone (its column in numbers), 1.5 margins, another cell: selected again. After a culled frame, every instance written once more |

**Two of the test's own mistakes, found as it was written:**
- TS7's first camera, at (512, 90, 512), had a margin of exactly 0: a level-2 node's box lay exactly on its 256 m range.
  That is correct, and keeps nothing there. The test moved to (517.3, 90.7, 509.1).
- A TS7 check that a move past the margin selects anew did not fail when the cell check was removed: the view before
  the cell change was 1.5 margins away, so even that mutant selected anew. TS7 now views at the same position first.

**Mutants** of `dist/terrain-draw.js`, each caught:

| Mutant | Caught by |
|---|---|
| Balancing without the z side | TS5 |
| Balancing in one pass | TS5 |
| A flag for a neighbour at the same level | TS5 |
| The margin without the nodes out of range | TS5 |
| Kept across a tile come or gone | TS2, TS6, TS7 |
| Kept in another cell | TS7 |
| The margin measured in x and z only | TS7 |
| After a culled frame, the full instances not written again | TS7 |

**Measured,** Node 24, best of five interleaved batches. `selectTiles` alone has free callbacks:

| Draw | Tiles | 1.3.3 | Now |
|---|---|---|---|
| The endless valley, R 1 | 15 | 0.043 ms | 0.026 ms (1.7×) |
| C15.2, R 3 | 55 | 0.084 | 0.028 (2.9×) |
| The far land, K 0 | 625 | 0.565 | 0.115 (4.9×) |
| The far land, K 1 | 631 | 0.585 | 0.128 (4.6×) |
| The far land, K 2 | 631 | 0.751 | 0.132 (5.7×) |

**`view()` for the blocks' far land,** on a mock device (L 128 m, N 32, K 2, R 12; 693 tiles resident, 664 drawn):
- S2: 1.53 to 1.60 ms flying at 1.6 m a call, and 1.44 to 1.64 ms still;
- S3: 0.43 to 0.45 ms flying, and 0.016 to 0.018 ms still (the selection kept).

**On the device:** the terrain suite, unchanged, is 21 of 21 on the three hosts (Node/Dawn on the AMD iGPU and on the
GTX 1650, and Chrome on the AMD iGPU). EG1 streams tiles each frame, so most of its 240 frames select anew. EG9's counts
are S2's.

**Size:** the draw entry is 10,536 B min+gzip (+414 B), within the provisional 11,500 B. `selectTiles` alone is 2,160 B
min+gzip, 4,333 B min.

**Docs:** `docs/api/terrain.md`: the faster selection and its `SelectReport`, and the kept selection with
`stats.reused`.

### S4, NG-39: the ranges scaled while the draw runs (2026-11-30)

**Built,** in `draw.ts`:
- `setRangeScale(s)`, from 1/8 to 8 of the ranges `create` was given, refused by name outside. It makes the scaled
  ranges, writes their bands into the uniform, and bumps the version, so a kept selection ends (NG-36).
- `draw.ranges`, the ranges as scaled, frozen.
- **One method, `bands()`,** now makes the morph bands for `create` and `setRangeScale` alike. Each start is
  `f32(r_k (1 − morph))` and each inverse `f32(1 / f32(r_k − start_k))`, written to the uniform and kept for
  `morphingTiles`. Scaling by s in f64 keeps every range the double of the next, exactly (×2 is exact), so
  `selectTiles` takes them as they are.
- `view()` writes the whole uniform every frame already, so the GPU has the bands at the next frame.

**Headless,** TS8, seen failing on S3's code (`draw.setRangeScale is not a function`), then passing:
- seven refusals by message: 0, −1, NaN, Infinity, 0.1, 9 and 8.000001. None of them changes `draw.ranges`;
- four twin draws created with the ranges times 1, 1.5, 0.7 and 2.25. At each scale, from three poses, the scaled draw
  selects the twin's tiles and writes the twin's uniform byte for byte, with the same `morphingTiles`. That is 12
  views, the scales selecting 72, 162, 60 and 180 tiles;
- a kept selection ends at a new scale.

**Mutants** of `dist/terrain-draw.js`, each caught by TS8: the bands not written again; a kept selection not ended;
the selection on `create`'s ranges; the bands from `create`'s ranges; the upper bound let through.

**On the device:** no new check. The bands reach the vertex stage only through the uniform, which TS8 holds byte for
byte to a draw created with those ranges. The terrain suite, unchanged, is 21 of 21 on the three hosts (Node/Dawn on the AMD iGPU and
on the GTX 1650, and Chrome on the AMD iGPU) with S4's `bands()`. The seventeen headless suites exit 0.

**Size:** the draw entry is 10,665 B min+gzip (+129 B).

**Docs:** `docs/api/terrain.md`: `setRangeScale` and `draw.ranges`, with the advice to change it a little a frame.

### S5, NG-35: an arrival morphs in (2026-11-30)

**Built:**
- **`selectTiles`:** `SelectReport.waiting` and `.whole` (§5.3, as built). `waiting` is named from the final leaves. With
  `whole` absent the selection is 1.3.3's, and `resident` is asked as before.
- **The draw,** with `arrivalMorph` (0 to 2 s, refused by name outside):
  - **On the GPU:** two storage buffers at group 1, `regions` (binding 7: a box, a fading level and a floor, 256 at
    most) and `lists` (binding 8: up to 8 region indices a tile). Each instance's sixth word, 0 in 1.3.3, holds its
    list's offset and length.
  - **The vertex stage** takes the morph's floor from the regions its tile lists that hold C at the level the vertex is
    computed at, boxes closed. That is a function of C and that level alone, so it is the same from both tiles of a
    shared vertex.
  - **After a fresh selection:**
    - a region whose node is no longer split, or whose column has left the neighbourhood, ends;
    - a node waiting at the last selection and split now begins one;
    - then the boxes relative to the camera's cell, and the lists.
  - **Every frame:** each floor is `1 − smoothstep(0, A, t − t₀)`. A region whose time is up ends and bumps the
    version, so the next selection lets its children split.
  - **The casters** bind the same buffers and run the same vertex stage.
  - `view(…, { time })`, `stats.fading`, `stats.unfaded`.
  - **With `arrivalMorph` 0, nothing is added.** No buffer is made, the list word is 0, and the shaders are S4's: TM1's
    1.3.2 pins hold.

**Headless,** `test/terrain-streaming.test.mjs`. TS9 to TS12 were seen failing on S4's code (4 of 4), then pass.

| Test | What |
|---|---|
| TS9 | 600 random selections. `waiting` names exactly the leaves in range: 10,617 named, each such a leaf. The 3,055 nodes held whole were never split. Without `whole`, 1.3.3's selection. 509 moves inside the margin selected the same. It first failed on 58 named against 50 leaves in range: a node named and then removed by an ancestor's collapse. It is now named from the final leaves |
| TS10 | A node n under the camera, its four children withheld, then come: n splits and fades while its children stay whole (a draw without the fade draws its grandchildren). Three regions at the arrival: n's and two the balance had held back. Each of the 20 tiles that list a region lists exactly those §5.3 defines. The floors are 1, then 0.5 halfway, then smoothstep's value at 0.23 s, with the selection kept. At their end n's child under the camera splits and fades in turn. At the last end, the selection is a fade-off draw's |
| TS11 | A walk of 30 splits by distance makes no region. `arrivalMorph` 0: list words 0. Three refusals. The colour and caster shaders read the regions only with `arrivalMorph` |
| TS12 | A child gone mid-fade: n is drawn whole and its region ends. Another cell far away: no region left |

**On the device,** EG10 in the terrain GPU suite. The same arrival over the hills, with a colour draw over magenta, a
positions draw with the fade and one without, at 15 times through the fade; then a draw that casts and receives
shadows through another arrival.

| Check | AMD iGPU, Node/Dawn | GTX 1650 | Chrome, AMD iGPU |
|---|---|---|---|
| At the arrival, pixels of n moved over 1 mm | 5 of 22,205 (at most 2.26 mm); without the fade 21,815 (275 mm) | 5 (2.31 mm); 21,813 (275 mm) | 5 (2.26 mm); 21,815 (275 mm) |
| Frames with a crack, of 15 | 0 | 0 | 0 |
| At the handover to the next level, within 87.6 m: pixels over 1 mm | 0 of 21,563 (at most 0.98 mm) | 0 (0.98 mm) | 0 (0.98 mm) |
| The same beyond 87.6 m, where level 4 morphs itself | 572 (at most 71.8 mm) | 572 (71.8 mm) | 572 (71.8 mm) |
| At the second handover, pixels over 1 mm | 0 | 0 | 0 |
| At the end, floats differing from the fade-off draw | 0 of 518,400 | 0 | 0 |
| With shadows cast and received | No WebGPU error, no crack, up to 5 regions | the same | the same |

- The regions over the 15 times: 5, 5, 5, 5, 5, 5, 5, 3, 3, 3, 3, 3, 0, 0, 0.
- The terrain suite is 26 of 26 on the three hosts.

**Mutants** of `dist/terrain-draw.js`, each caught:

| Mutant | Caught by |
|---|---|
| The floor ignored by the vertex stage | TS11; EG10 at the arrival (21,651 pixels) and at the handover |
| The lists without the level above (flagged edges) | TS10; **EG10's crack test** (6 frames with holes), and with shadows |
| The lists with open boxes | TS10; **EG10's crack test** (3 frames), and with shadows |
| No level held whole | TS10; EG10 at the arrival and the handover |
| The floor not eased | TS10; EG10 at the handover |
| A region kept after its node merged | TS12, written when this mutant first went uncaught |
| The casters without the fade | TS11; EG10 with shadows (a WebGPU error) |

**The size line,** asked at S5 as Q-S4 had it: the draw entry is 12,042 B min+gzip (+1,377 B). The user chose
"12,250 B (Recommended)", the measure plus about 200 B, in place of the provisional 11,500 B.

**Docs:** `docs/api/terrain.md`: the option's row, the arrival morph with `time`, `fading`, `unfaded` and A-I2's
bound, and `SelectReport`'s hooks. §5.3 here: the refinements as built.

### S6, the release: 1.3.4 (2026-11-30)

- **Bumped:**
  - 1.3.4 in `package.json`, the agent kit's entry documents (`docs/agent/guide.md`, `docs/agent/llms.txt`,
    `llms.txt`) and its release checklist;
  - `test:agent-kit`, seen failing on the bump, then 4 of 4;
  - the README's shadows and terrain rows.
- **The release note:** [`release-1.3.4.md`](./release-1.3.4.md).
- **The GPU matrix,** on the final tree, each adapter named, with no WebGPU error: 20 of 20 suites and 506 checks on
  each GPU under Node/Dawn, and 16 of 16 and 489 in Chrome on the AMD iGPU (1.3.3: 491 and 474; T9 adds 8, and EG9 and
  EG10 add 7).
- **Against 1.3.3, on the final tree:** 18 frames of the shadows and terrain suites without the new options are 1.3.3's,
  byte for byte, on each GPU. EG1's streaming flight is among them.
- **Headless:** the seventeen suites exit 0 (`test:terrain` 34 of 34).
- **The production build:**
  - two builds, one hash (`75e56c89…`), and `dist/index.js` equal to 1.3.3's committed build, so core is unchanged;
  - on it, shadows 22 of 22 and terrain 26 of 26 on the AMD iGPU, and 16 of the 17 headless suites. Text fails WT4
    alone, on the minifier's class name, as since 1.3.0.
- **Not done (the user's):** tag `v1.3.4`, publish, push.
