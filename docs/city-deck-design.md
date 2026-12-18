# Decks and the undercity (cities, slice 3): design

**Draft 2, 2026-12-17.** Written at the user's word, the day 1.3.9 reached npm: "ok you can start with slice 3 design
doc,since its a tricky one,once u done with design doc,send it to a subagent for independent review and bringing it to
draft 2,then we will proceed".
- **The review:** an independent agent reviewed draft 1 the same day. It read the draft against the study, slice 2's
  design and code, the terrain and the draw, and tested its geometry in scripts on 1.3.9's districts. Draft 2 answers
  its fifteen findings (§15).
- **The slice:** slice 3 of [`cities-direction-study.md`](./cities-direction-study.md)'s pyramid: decks, spans, halls
  and wells; the undercity.
- No code is built and no spike has run.

| | |
|---|---|
| **The direction** | The study's option A, a layered pyramid of small exact algorithms built in slices, approved 2026-12-04 |
| **This slice** | The study's slice 3, "Decks and the undercity": "Spans, halls, wells, links, bridges; the undercity's look" (its §12), from its §5.1–§5.3 |
| **Parent** | [`city-district-design.md`](./city-district-design.md), slice 2: districts, grids, blocks, lots, massing and terraces (1.3.6, 1.3.8) and their draw (1.3.9). This design keeps its contracts (K1–K18) and grows its layout |
| **Pulled by** | The user's word, above. No game asks for decks yet: Axion's C23 (designed 2026-12-16) takes the districts on the ground. The look is the study's first CS0, "a Coruscant-like district of 8–10 decks", which slice 2's Q8 left for this slice; and the user's first ask, "cave like systems to showcases cities like trantor" |
| **Phase** | Y1 built, checked and committed 2026-12-17 (Results). Y2 built and checked the same day (Results), committed 2026-12-18. Its phases Y1–Y4 are in §12 |
| **Status** | **Decided 2026-12-17: Q1–Q15, as recommended** (§14), after draft 2. Q13's size line set by the user at 48,000 B the same day, from Y1's measured size, and raised to 49,000 B on 2026-12-18, from Y2's. Q15 answered by the user the same day: 1.4.0, released after Y2 with Y1, Y2 and `packBoxes`' fix ("bump up v to 1.4.0", then "After Y2"). Y0.1, the spikes CS8 and CS9, done 2026-12-17 (Results): they answer Q11, a depth pre-pass in Y3, and raise Q16 and Q17, **decided the same day as recommended**. Y1's gate rows written the same day (§6.11). Y1 built the same day: YH1–YH9, YH11 and YH12 pass and each fails on its mutants (Results); the city entry measures 46,516 B, under the 48,000 B line the user then set (Q13). Y2 built the same day: YH1–YH12 pass and each fails on its mutants (Results); the city entry measures 48,104 B, 104 B over that line, which is the user's (Q13). Draft 2, after an independent review (§15). Every size, count and time below is an estimate unless marked as measured; Results holds what the spikes measured |

**What this designs.**
- **Decks:** horizontal planes on one lattice for the whole recipe, `y₀ + k·H`. A district's stack uses a run of them,
  from the first that clears the ground at its site.
- **Streets in the air:** at each deck, a slab over each street between whole blocks, and over each crossing that whole
  blocks surround. Avenues may stay open as canyons, which their cross streets cross as bridges.
- **Buildings through the decks:** each lot's building rises from its terrace through every deck, with slice 2's
  massing on top.
- **Wells:** whatever no slab covers (courtyards, open blocks, the alleys between buildings) is open from the sky to the
  ground.
- **Halls:** a block's buildings cut between two decks, with a floor and a ceiling over the whole block and pillars
  between.
- **The roof:** the top deck closed over the blocks: Trantor's stack (Q8).
- **The deck graph:** every slab is joined to the ground through the streets, the buildings and the halls (the study's
  C6).

Later slices take what lies below the ground (stations, subways, natural caves), bridges across arterials, POIs, the
skyline and city-planets (§12.2).

---

## 1. Purpose

**What it does.** A district's grid may carry decks (format 3 of the district recipe, Q13). Where it does,
`DistrictLayout` gives for each column, beside slice 2's records:
- the **slabs** it owns: street slabs at each deck, halls' floors and ceilings, roofs;
- the **pillars** of its halls;
- slice 2's **boxes**, grown: each lot's building gains a base from its terrace up through the decks, and its massing
  stands on the top deck.

Everything new is a box in its district's frame, as slice 2's buildings are. `city/draw` draws it, and a game's box
colliders walk on it (Q10).

**A decked district,** in a section across one street (Coruscant-like: open on top):

```
             block (n − 1, l)                street, a line of           block (n, l)
     lot       its courtyard        lot      constant u (axis 0)     lot      courtyard
   ┌─────┐                        ┌─────┐                        ┌─────┐
   │tower│                        │     │      open sky          │     │
 ┌─┴─────┴─┐                    ┌─┴─────┴─┐                    ┌─┴─────┴─┐  slice 2's massing on Y_top
 │  base   │                    │  base   │══════ deck 3 ══════│  base   │  the top deck: streets in the sun
 │         │      a well:       │         │      level 2       │         │
 │         │    open from the   │         │══════ deck 2 ══════│         │
 │         │    sky to the      │         │      level 1       │         │  covered streets: the undercity
 │         │    ground          │         │══════ deck 1 ══════│         │
 │         │                    │         │   the old street   │         │
─┴─────────┴────────────────────┴─────────┴──── the ground ────┴─────────┴──  slice 2's terraces and beds

 ═  a street slab, its top on a deck plane Y_k       base  a lot's building, terrace to Y_top, one box
```

| Who | Uses | For |
|---|---|---|
| The showcase page | `DistrictLayout.cell(κ)`, `city/draw` with a night facade and lamps | The undercity flown through, on both GPUs (Q14) |
| A game's data worker | `cell(κ)` | Slabs, bases and pillars into its manifest, as slice 2's boxes |
| A game's walker | Box colliders from the records | Walking the decks (Q10). Axion's walker walks boxes. Its colliders from records (its C12) are designed, not built, and no walker has yet met a decked column's thousands of boxes |
| A game's look | Its facade, given the deck lattice in its own uniform; lamps placed from the slabs | The undercity's light (Q12) |

**The order:**
1. **Y0.1, the spikes CS8 and CS9** (§12).
2. **Y1:** the lattice and stacks; street slabs, canyons and bridges; bases and the massing on top; the deck graph.
   Wells come with it: they are what no slab covers.
3. **Y2:** halls and the roof.
4. **Y3:** the draw: a depth pre-pass (CS9, Q17), the joins' remedy (CS8, Q16), and lamps in a facade (CS8's L1).
5. **Y4:** the guide, the showcase page, the release.

**Non-goals:**
- Anything below the ground: stations, subways, natural caves. They need E5's holes
  ([`terrain-pieces-design.md`](./terrain-pieces-design.md)), and the study's Q-C4 keeps natural caves for later.
- Decks over arterials and bridges across them (Q3).
- The city's own surface query (Q10).
- Kits near the camera: railings, stairs, lift doors, signs, shopfronts as geometry. Interiors.
- Lamps as records (Q12).
- Crowds, traffic and air lanes. The deck graph stays internal (§6.8); exposing it is the agents' slice.
- Wells floored at a deck; halls over several blocks (Q6, Q7).

**Principles:** slice 2's eight, and two more:
9. **The ground stays the ground.** Decks stand above it. This slice adds no stamp and cuts no hole.
10. **Boxes meet, never overlap.** Every new thing is a box in its district's frame. Two boxes may share a face, never a
    volume: overlapping coplanar faces flicker, and gaps are holes in a walkway.

**Extraction gate,** as slice 2's:
1. **The capability and the policy:** null-graph gives decks, slabs, bases, halls, wells, the roof and their graph. The
   game gives the numbers, the styles and the look.
2. **Left out when unused:** decks live in `null-graph/city`'s district layout. An app using districts without decks
   carries their code (estimated at 3–5 kB), measured against the city's size line (Q13). An app importing `Layout`
   alone carries none of it (DH10's check).
3. **The contrasting fixtures:**
   - a deep Coruscant-like stack on flat bedrock: 12–20 decks, canyons, halls;
   - a decked town over a valley, its lower decks ending where the ground rises: the undercity that "makes itself" (the
     study's §5.3);
   - the same stack under a roof.
4. **The tests:** §9.

---

## 2. Formal definition

Slice 2's symbols hold, and so do its K1–K18: `L`, `κ`, `σ`, `h₀`, `s_K`, `ϱ`, `Δ`, `D_i`, `(o_i, d_i)`, `(u, v)`,
`β`, `λ`, `M(λ)` (a lot's massing), `S(β)` (a block's streets), `y(β)`, and G1's `Q`, `J`, `g_u`, `g_v` and `ρ_b`. Its
lines `a_k`, `b_l` are written here `a_n`, `b_l`, as the records' keys index them. `storey` is the recipe's storey
height. New:

| Symbol | Is |
|---|---|
| `y₀` | The datum: metres, the recipe's, a multiple of 2⁻⁶ |
| `p` | The pitch: storeys from deck to deck, a whole number ≥ 1 |
| `H` | `p·storey`: metres from deck to deck |
| `t` | A slab's thickness: metres, a multiple of 2⁻⁶, `0 < t < H` |
| `c` | The clearance: metres a slab's underside keeps above the ground under it, a multiple of 2⁻⁶, `c > 0` |
| `Y_k` | Deck plane `k`, `k` an integer: `y₀ + k·H`. A slab at deck `k` fills `[Y_k − t, Y_k]` |
| `h₀(D)` | The ground at `D`'s site as G1's crossings read it (with the game's stamps, without the layout's), rounded to `step` |
| `k_lo(D)`, `k_hi(D)` | `D`'s stack: the decks `k_lo … k_hi` it uses |
| `Y_top(D)` | `Y_(k_hi(D))`, its top deck's plane |
| `T(β)` | Block `β`'s terrace, `y(β)` |
| `g` | The lots' gap (G2's, its grid's): a footprint is its lot inset by `g/2` |
| `w`, `w′` | A line's width: `w` for a line of constant `u` (an avenue or a street), `w′` for a line of constant `v` |
| `W` | The arterial's width. A block is whole inside its district's cell shrunk by `W/2 + gap` (G1) |
| **A decked crossing** | A crossing, or a T where a line ends, that whole blocks surround (§6.3) |
| `h⁺(s)` | Slab `s`'s ground bound: the highest target of any of its district's beds and terraces that reach its footprint; for a block's slab, `T(β)` (§6.3) |
| **A base** | A lot's building below its massing: a box on its footprint, from its terrace, sunk to the storey lattice, up through the decks; in two pieces where a hall cuts it (§6.4) |
| `hall(β)` | Block `β`'s hall: its floor `a` (a deck, or the ground, counted as deck `k_lo − 1`) and its ceiling deck `b > a`; or none |
| `𝒢(D)` | `D`'s deck graph (§6.8) |
| **Level `k`** | The air between deck `k` and deck `k + 1`; the ground's level lies under `k_lo` |

**Invariants.** K1–K18 hold. New:
- **K19, one lattice.** Every slab's top is a plane `Y_k`, bit for bit, in every district, column and engine. Two
  districts' decks always lie at the same heights.
- **K20, stacks by their site.** `k_lo(D)` and `k_hi(D)` are functions of `(σ, Δ)`, the fields at `D`'s site (which
  choose its grid and its count) and `h₀(D)`, and of nothing else. They are made with `D`'s records, after a column's
  caps, never when the district alone is made: K14 for stacks.
- **K21, slabs over shaped ground.** Every point under a slab lies in the flat core of one of its district's beds or
  terraces, and the slab's underside lies at least `c` above `h⁺(s)`, which bounds every finest sample under it.
- **K22, no shared volume.** Computed in its district's `(u, v)` frame, no two boxes of a district share volume: slice
  2's massing, the bases, the slabs and the pillars. They may share faces.
  - Each shared face is computed once, and both boxes are made from it. The records' rounding leaves at most 2⁻²⁰ m of
    sliver or gap.
  - Overlap to hide cracks is the draw's: CS8 found cracks, and Q16 is the remedy (§8). The records never overlap.
- **K23, reachable** (the study's C6). Every slab is joined to the ground through `𝒢(D)`; a slab that is not joined is
  not made. Every base and every hall is joined by construction (§6.8).
- **K24, through the decks.** In a decked district, a lot qualifies when slice 2 builds it, it lies in a whole block,
  and its terrace lies below `Y_top` (under a roof: its block bears the roof).
  - A qualifying lot has a base, from its terrace sunk to the storey lattice up to `Y_top`; under a roof, up to the
    roof's underside. Only its block's hall breaks it.
  - Its massing stands on `Y_top`. Under a roof it has none.
  - Every other lot keeps slice 2's building on its terrace.

**Testable properties** (§9 numbers the tests):

| # | Property |
|---|---|
| YP1 | Goldens: format 2 recipes give 1.3.9's bytes; format 3 records at six sites from 0 to the ends of i64 |
| YP2 | The engines agree: V8, SpiderMonkey and JavaScriptCore, with and without the JIT |
| YP3 | Columns in any order and in two workers give the goldens |
| YP4 | One owner: every slab, base and pillar once over a 7 × 7 block of columns; equal bytes wherever computed |
| YP5 | Stacks: every column that reads a district computes the same `k_lo` and `k_hi`; every slab's top is a `Y_k`; the caps still come before any height |
| YP6 | No shared volume beyond 2⁻²⁰ m: every pair of boxes in 1,000 random districts, shared faces allowed |
| YP7 | Clearance: every sample of every finest triangle that meets a slab's footprint lies at least `c` below its underside |
| YP8 | Reachable: `𝒢(D)` rebuilt from the records alone; every slab in the ground's component |
| YP9 | Bounds: every box within `bounds(κ)`, made without a candidate |
| YP10 | Edits stay local: a field or the ground changed changes nothing farther than `ϱ` |

---

## 3. Architecture

```
the game or the page: recipe Δ (format 3: a lattice of decks; a deck rule per grid); fields; ground T
      │
      ├─► data worker: DistrictLayout ─► districts, grids, streets, blocks, lots (slice 2)
      │                     │               └─► stacks (K20: with the records, after the caps) ─► decked crossings,
      │                     │                   street slabs, canyons, bridges ─► bases, the massing on Y_top
      │                     │                   ─► halls, the roof (Y2) ─► the deck graph (K23)
      │                     ├─► cell(κ): slice 2's records, its boxes grown by the bases; slabs; pillars
      │                     ├─► stack(D): k_lo and k_hi, made on request
      │                     ├─► stamps(κ): slice 2's, unchanged
      │                     └─► bounds(κ): up to the tallest stack its districts can hold, from their sites' ground bounds
      │
      └─► main thread: city/draw ─► packBoxes takes slabs and pillars beside boxes (Q11); the game's facade and lights
```

| Module | Role | Change |
|---|---|---|
| `src/extras/city/district/` → `null-graph/city` | The lattice, stacks, slabs, bases, halls, wells, the roof, the deck graph | Grows: format 3 (Q13) |
| `src/extras/city/draw/` → `null-graph/city/draw` | `packBoxes` packs slabs and pillars beside boxes and names them by their keys | Its input's type widened; the rows unchanged (Q11) |
| `src/extras/lights/` | Lamps through a facade at group 2 (§8) | None |
| `src/extras/terrain/` | Nothing | None |
| The harness | CS8, CS9; the showcase page with decks | New pages |

---

## 4. Integration facts

Checked 2026-12-17 against the code and the documents named; the review checked them again.

| Fact | Where |
|---|---|
| `#district` reads the fields alone. `cell` makes the 7 × 7 districts round a column, checks `caps.districts`, then plans and makes their records whole, once a worker: the caps come before any height (DH11) | `src/extras/city/district/layout.ts` (`#district`, `cell`, `#records`) |
| `bounds(κ)` reads the ground's bounds of the 5 × 5 columns round `κ` | `layout.ts` (`bounds`) |
| Crossings stand at `h₀` rounded to `step`; a whole block's terrace is held between its four crossings' heights plus `curb` | District design §6.9 ("Heights"), §6.10 ("Terraces") |
| Blocks are grid cells shrunk by their streets' half-widths. Beds sit at `p`, terraces at `p + 1`: a block's terrace is a rect flatten over it, and its kerb (its falloff) reaches no farther than its streets' middles. Under every footprint the ground is its terrace, bit for bit (K18) | District design §6.10; `src/extras/city/district/validate.ts` (`checkLots`) |
| The game's stamps lie below the layout's priority, so every bed and terrace comes after them | `layout.ts` (`checkedGameStamps`) |
| Lines come no closer than their widths plus 1 m: `g_u·(1 − J) ≥ max(w) + 1`, `g_v·(1 − J) ≥ w′ + 1` | `validate.ts` |
| A footprint is its lot inset by `g/2`. A lot's boxes: part 0 the podium, the sections from 1, the crown last; a podium narrower than its rule's `least` builds nothing | `layout.ts` (the massing); `docs/api/city.md` (`Box`) |
| The guide's district: streets 14 m, avenues 24 m, `g` 4 m, lots 30 m deep, storeys of 3.75 m, arterials 40 m with a gap of 8 m | `docs/api/city.md`, the second example |
| `columnBounds` is the recipe's base plus or minus its amplitudes' sum, widened by the column's stamps: the same for every column of a recipe, so it cannot say where a valley is | `src/extras/terrain/bounds.ts` |
| The ground reserves `op: 'hole'` and refuses it; E5 is designed, not built, and nothing pulls it | `docs/terrain-pieces-design.md` (status, J8) |
| 1.3.5's along-rules place a prop at the ground's height where it stands, not at its road's | `src/extras/city/layout.ts` (props) |
| `packBoxes` reads `x`, `y`, `z`, `half`, `axis`, `style`, `seed` and `key.part` (0 when absent). It names a refused box by its lot key whenever its key has a district | `src/extras/city/draw/pack.ts` (`nameOf`) |
| A facade binds its own resources at its group, 2 by default, and every `@group` in its WGSL must be that group. The lights' WGSL declares its buffers at `@group(2)`; the draw binds the engine's camera at group 0, as the clustered lights need | `src/extras/city/draw/draw.ts`; `src/extras/lights/LightSystem.ts`; `docs/api/lights-shader-reference.md` §2 |
| Slice 2's boxes: 73,418 over 7 × 7 columns (DH4), about 1,500 a column; the showcase's 44,884 in 25 columns. On the guide's recipe the review measured 116 streets, about 960 lots (830 in whole blocks) and 1,482–1,685 boxes a column | District design, G2's Results and the showcase's; the review |
| Frames: the showcase district at 1080p in Chrome, the GPU's frame 5.89 / 9.53 ms p50 / p99 on the AMD iGPU and 3.25 / 5.23 ms on the GTX 1650. CS3's 172,515 boxes through the city's path, 3.91 ms p99 on the iGPU and 2.40 ms on the GTX 1650 | District design, the showcase's Results and G3's; `docs/api/city.md` |
| Making, cold, one thread: 9 columns of the hills' lots in 1.5 s, of the hill town in 2.8 s | District design, G2's Results |
| The city entry: 42,192 B min+gzip against its 44,000 B line; G2 added about 5.5 kB | District design, DH10 |
| `packBoxes` made about 2 KB of garbage a box in 1.3.9; the fix (under 8 B) is on the branch `city-pack-garbage`, unreleased | District design, "`packBoxes`' garbage" |
| Axion's walker walks "onto and off boxes (decks, ramps, seats, floors)", checked with 32 boxes. Axion's C23 brings the districts on the ground into Axion; its colliders from records (C12) are designed, not built | Axion `docs/walker-design.md`; `docs/villages-and-cities-design.md` |

---

## 5. Data model (sketch)

```ts
/** Y1. The recipe's decks: one lattice for every district (K19). Format 3. */
export interface DeckLattice {
    readonly datum: number;        // y₀, metres: a multiple of 2⁻⁶
    readonly pitch: number;        // p, storeys from deck to deck, a whole number ≥ 1: H = pitch·storey
    readonly slab: number;         // t, metres: a multiple of 2⁻⁶, 0 < t < H
    readonly clearance: number;    // c, metres: a multiple of 2⁻⁶, > 0
    readonly style: number;        // the slabs' style (a u8), for the facade
}

/** Y1. A grid's decks. Absent, the grid's districts stand on the ground. */
export interface DeckRule {
    readonly count: readonly [number, number];                         // decks in a stack, chosen by the depth field
    readonly canyons?: { readonly kept: readonly [number, number] };   // Q5: an avenue keeps its lowest `kept` decks
    readonly halls?: {                                                 // Y2, Q7
        readonly share: number;
        readonly levels: readonly [number, number];                    // b − a, the ground counted as deck k_lo − 1
        readonly pillars: { readonly spacing: number; readonly half: number; readonly style: number };
    };
}

export interface DistrictRecipe {
    // … slice 2's fields; format 3 adds:
    readonly decks?: DeckLattice;  // required when a grid has decks
    readonly depth?: string;       // the field choosing a stack's count at its site; required when a grid has decks
    readonly roof?: boolean;       // Y2, Q8: the top deck closed over the blocks
}
// GridRule gains `decks?: DeckRule`. A decked grid must have lots, blocks with room for g (§10), and massing of fewer
// than 128 parts.

/** Y1. A slab: a box whose top is a deck plane. */
export interface SlabKey {
    readonly district: DistrictKey;
    readonly deck: number;                                             // k: its top is Y_k
    readonly street?: StreetKey;                                       // a street slab, a bridge's half included
    readonly block?: { readonly n: number; readonly l: number; readonly as: 'floor' | 'ceiling' | 'roof' };
}
export interface Slab { readonly key: SlabKey; readonly x: number; readonly y: number; readonly z: number;
    readonly half: readonly [number, number, number]; readonly axis: readonly [number, number];
    readonly style: number; readonly seed: number }

/** Y2. A hall's pillar: its block, and its place (i, j) on the hall's grid. A Pillar is a box as a Slab is. */
export interface PillarKey { readonly district: DistrictKey; readonly n: number; readonly l: number;
    readonly i: number; readonly j: number }
export interface Pillar { readonly key: PillarKey; readonly x: number; readonly y: number; readonly z: number;
    readonly half: readonly [number, number, number]; readonly axis: readonly [number, number];
    readonly style: number; readonly seed: number }

// Y1. A base is a Box, slice 2's record: its lot's key with part 128 (whole, or under its block's hall) or 129 (over
// the hall, Y2), its lot's style and seed. The massing keeps its parts: 0 the podium, the sections from 1, the crown last.

export interface DistrictCell {
    // … slice 2's lists, `boxes` holding the bases too; format 3 adds, each in key order:
    readonly slabs: readonly Slab[];
    readonly pillars: readonly Pillar[];
}

// DistrictLayout gains stack(key: DistrictKey): { lo: number; hi: number } | null. It is made on request, because it
// reads the ground at the site; null where the district's grid has no decks.
```

The deck graph is not a record (§6.8). `roads`, `stamps` and `covers` are slice 2's: decks change nothing on the ground.

---

## 6. Mechanisms

### 6.1 Exact arithmetic

- G1's and G2's rules hold.
- **The lattice is integers in 1/64 m:** `64·Y_k = 64·y₀ + k·p·(64·storey)`, every term an integer far below 2^53. Every
  plane used lies within ±2^17 m (refused otherwise, §10), so it is an f32, as K18's terraces are. A base's sunk bottom
  is computed in the same integers (§6.4).
- **Comparisons only:** a stack, a slab's clearance and a hall's compare exact numbers (planes, crossing heights and
  terraces, all on the 2⁻⁶ grid). The ground's samples under a slab round; `c` must stay above that rounding, which is
  an f32's step, 2⁻⁶ m near 2^17 m. Y1's gate sets the least `c` from it, and YH7 checks it at the extremes.
- **Choices by hash,** as G2's: `u(tag) < share`, and a count `lo + min(hi − lo, floor((hi − lo + 1)·u))`, over G2's
  ten words with new tags.

### 6.2 The lattice and stacks (K19, K20)

- **One lattice.** The planes `Y_k = y₀ + k·H` are the recipe's, the same everywhere. A district never moves its decks
  to fit its ground; it chooses which planes it uses (K19).
- **A stack.**
  - `k_lo`: the least `k` with `Y_k − t ≥ h₀(D) + c`.
  - `n`: chosen within its grid's `count` by the depth field at the site.
  - `k_hi = k_lo + n − 1`.
- **When it is made.** With the district's records, in `#records`, after `cell`'s caps and plan; once a district a
  worker. `stack(D)` makes it on request. `#district` and `district()` stay fields-only, so DH11's "caps before any
  height" holds.
- **Why from the site.** One read places the stack, and it follows the land a district at a time: "the depth field says
  how many decks stand where" (the study's §5.1).
  - Where a plane cannot clear the ground under a street, that street has no slab there (§6.3).
  - So a stack on a slope loses its lower decks uphill and keeps them downhill, with a cave beneath: "decks held at
    fixed elevations over falling ground leave caves below them" (the study's §5.3).
- **Neighbouring districts** use the same planes, so their decks lie level with each other, though nothing joins them in
  this slice (Q3).

### 6.3 Streets in the air (K21, K22)

**Decked crossings.** A crossing (or a T where a line ends) is decked when every block round it is whole, merged blocks
included.
- Its square then lies in the hull of those blocks, so inside the district's cell shrunk by the blocks' margin
  (`W/2 + gap`), where both its streets are kept.
- Near the border, a crossing beside a cut block is not decked.

**Which segments.** A segment of a street that G1 keeps, from crossing to crossing, holds a slab at deck `k` of its
stack when:
- both blocks beside it are whole (open blocks are whole; Q4);
- its line is not open as a canyon at `k` (Q5);
- and the slab clears its ground: `Y_k − t ≥ h⁺(s) + c` (below).

**Its box,** in the district's `(u, v)` frame:
- **A line of constant `u`** (axis 0), at `a_n`, `w` wide:
  - across, `u` within `(w + g)/2` of `a_n`;
  - along, from the middle of a decked crossing at each end. Where an end's crossing is not decked, the slab stops at
    the facade line before it, `b_l ∓ (w′ + g)/2`.
- **A line of constant `v`** (axis 1), at `b_l`, `w′` wide:
  - across, `v` within `(w′ + g)/2` of `b_l`;
  - along, between the planes `a_n + (w + g)/2` and `a_(n+1) − (w + g)/2`, whether or not those lines' slabs stand
    at `k`.
- **So** a deck's slabs reach the lots' faces (footprints are inset by `g/2`), and meet each other only at faces.
- **A slab lies in the hull of its two blocks and its decked crossings.** That is inside the shrunk cell, never over a
  cut block or an arterial's ring. Every point under it lies in a kept street's bed core or a whole block's terrace
  core: K21's first half.
- **Measured.** The review built draft 1's slabs (the same rule in the interior) on 1.3.9's districts: 2,154 slabs, no
  overlap, every point under a full-weight core.

**The ground bound, `h⁺(s)`.**
- **For a street slab:** the highest target of any of its district's beds and terraces whose reach (core and falloff)
  meets the slab's footprint.
  - A bed's targets are its control heights on the pieces that reach the slab: G1's crossing heights, a clipped end's
    height, an arterial's targets near the border.
  - A terrace's target is its `y`.
- **For a block's slab:** `T(β)`. Under a block the ground is its terrace, bit for bit: the terrace comes after every
  bed, and no other terrace reaches past a street's middle (§4).
- **Why it bounds the ground:**
  1. The game's stamps come before the layout's.
  2. Every point under the slab lies in a core.
  3. A flatten blends between the height before it and its target.

  So no sample under the slab rises above `h⁺(s)` but by rounding, and `c` absorbs that (§6.1).
- **Measured.** In the interior, the bound is the crossings at the slab's ends and beside them along the crossing
  lines, and the terraces round them. The review found no sample above that bound: 168,862 samples under 148 slabs.
- **At Y1's gate (§6.11):** the reaching stamps are found by distance in `(u, v)`, among the district's own streets
  and terraces. Slabs keep clear of every other bed, arterials included, so no other district's height enters `h⁺`.

**Canyons (Q5).** An avenue chosen as a canyon keeps slabs only at its lowest `kept` decks (from the rule's range, by
hash; 0: open from the ground) and is open above them. Under a roof, the top deck closes it (§6.7).

**Bridges.** Where the canyon is open, at a decked crossing on it, the cross street's two slabs reach the avenue's
middle line `a_n` and meet there: a bridge `w′ + g` wide.
- Both halves stand, or neither crosses. If one does not stand, each half that does ends at the canyon's edge,
  `a_n ± (w + g)/2`.

**Style and seed:** the lattice's style; the seed hashed from the key.

### 6.4 Buildings through the decks (K24)

- **The base.** In a decked district, each lot of a whole block that slice 2 builds (its podium not narrower than its
  rule's `least`) gains a base: a box on its footprint, its building's part 128, its lot's style and seed.
  - From its terrace, sunk to the storey lattice: `y₀ + storey·⌊(T(β) − y₀)/storey⌋`, computed in whole 1/64 m. That
    is less than a storey into the ground, so its storeys meet every deck plane (a facade counts windows from a box's
    bottom).
  - Up to `Y_top`; under a roof, to the roof's underside, `Y_top − t` (§6.7).
  - Its footprint is slice 2's, so the ground under it is its terrace, bit for bit (K18).
- **The massing on top.** Slice 2's massing for the lot (podium, sections, crown) stands on `Y_top` instead of the
  terrace, by the same rows (the district design's §6.10) and with the same parts. Under a roof it has none.
- **Lots outside the stack** have no base, and their massing stands on their terraces, as in slice 2:
  - a lot whose terrace stands at or above `Y_top`;
  - under a roof, a lot whose block bears no roof (§6.7);
  - every lot of a cut block: the ring along each arterial, which no slab meets (§6.3).
- **A lot slice 2 does not build** (a narrow podium) has no base either: it stays open, as an alley (§6.5).

### 6.5 Wells (Y1, by construction; Q6)

- What no slab and no building covers is open from the sky, or from the lowest block slab over it, down to the ground:
  - **courtyards:** a block's middle, behind its lots;
  - **open blocks:** G2's, with no lot; their plazas on the ground;
  - **alleys:** the gap `g` between two footprints, a slot from the top down to the ground behind the facade line; and
    any corner or run slice 2 leaves unbuilt.
- A hall's floor and ceiling, and a roof, cover their block's wells (§6.6, §6.7). Elsewhere a well reaches the ground.
- **No hole rule.** Slabs cover streets alone, so a well is what nothing covers. E5's holes (the study's §5.3) are for
  the ground.

### 6.6 Halls (Y2, Q7)

- **Which blocks.** A whole block with lots, chosen by `u(HALL) < share`. Its floor `a` and ceiling `b` are chosen by
  hash: `b − a` within the rule's `levels`, counting the ground as deck `k_lo − 1`, and `k_lo − 1 ≤ a < b ≤ k_hi`.
- **Clearance.** A hall's floor on a deck, or its ceiling over a floor on the ground, needs `Y − t ≥ T(β) + c`. A hall
  that fails is not made, and its block's bases stand whole.
- **The cut.** Its lots' bases stop under the floor and start again on the ceiling:
  - part 128 runs from the terrace to `Y_a − t`; a hall on the ground leaves none;
  - part 129 runs from `Y_b` to `Y_top`, or to `Y_top − t` under a roof; there is none when that is empty, and the
    massing then stands on the ceiling.
- **Floor and ceiling.** One slab each over the block shrunk by `g/2`, so they meet the street slabs round it at faces.
  - The floor stands at deck `a`; on the ground, the terrace is the floor.
  - The ceiling stands at deck `b`. Where `b` is the top deck and the district has a roof, the roof is the ceiling:
    one slab, keyed as the roof.
- **Pillars** stand on a square grid of the rule's spacing, centred on the block's middle: a pillar at every node
  whose square (the rule's `half`) lies inside the block shrunk by `g/2`. Each runs from the floor's top to the
  ceiling's underside.
- **Galleries.** Between the floor and the ceiling the street slabs round the block stand as everywhere, open on the
  hall's side.

### 6.7 The roof (Y2, Q8)

- With `roof`, the top deck is closed: a block slab at `k_hi` over every whole block whose terrace it clears,
  `Y_top − t ≥ T(β) + c`. Its rectangle is the block shrunk by `g/2`, open blocks and courtyards included. With the
  top deck's street slabs it makes one surface at `Y_top`: Trantor's Upperside.
- **Under it:** the bases end at `Y_top − t`, and no massing stands.
- **A block the roof cannot clear** keeps slice 2's buildings, rising through it (§6.4). The street slabs round it
  cannot clear either, because their bound includes its terrace, so nothing meets those buildings.
- **Canyons:** an avenue's canyon is closed at the top deck.
- **What stays open:** the canyons along the arterials, and the rings of cut blocks. Each district stands under its
  own roof.

### 6.8 The deck graph and reachability (K23)

- **Nodes:** each slab; each base (parts 128 and 129); each hall; and the ground. The ground is one node a district: its
  streets are joined to the arterials (slice 2's DH7).
- **Edges,** from the records' keys, never from geometry:
  1. two street slabs of one deck that meet by §6.3's rules:
     - consecutive slabs of a line at a decked crossing's middle;
     - a slab of a line of constant `v` and the slabs of the line of constant `u` it abuts at a decked crossing;
     - a bridge's halves;
  2. a block slab (a floor, a ceiling, a roof) and the street slabs round its block at its deck;
  3. a base occupying `[y₁, y₂]` and its lot's street's slab at each deck `k` with `y₁ ≤ Y_k ≤ y₂`: its door at that
     deck (K17: one street). The closed interval gives an open-topped base its door at `Y_top`, where its massing
     stands. Under a roof a base reaches no higher than `Y_top − t`, which is below `Y_top`, so it has no door there;
  4. a base and the block slab its top touches or its bottom stands on: a stair through a hall's floor or the roof, or
     its ground floor on a hall's ceiling;
  5. a base standing on its terrace and the ground;
  6. a hall: its floor (or the ground) and its ceiling, by its stairs and lifts, at its pillars.
- **Every base and every hall is reached by construction:**
  - a part 128 stands on its terrace (5);
  - a hall's floor is the ground, or is joined to the part 128s under it (4);
  - the hall's ceiling is joined to its floor (6);
  - a part 129 is joined to its ceiling (4);
  - the roof is joined to every base under it (4).
- **Kept:** the slabs in the ground's component, found once a district by a union-find over integer keys. Any other
  slab is not made. Removing those slabs changes no component, so one pass suffices.
- **What it is not:** a navigation mesh. It says a walker can get there; doors, lifts and stairs are the game's kits
  (Q9).

### 6.9 Owners, reach, bounds and caps

- **Owners:** every slab and pillar by the column holding its middle, as slice 2's records; a base by its lot's owner.
- **The reach is unchanged.**
  - Every new record depends on its whole district, through its stack (`h₀` at the site) and its graph.
  - A district is made whole wherever it is read, and its grid is already chosen by the fields at its site (G1). So
    G1's `ϱ = 3·Q·L + ρ_b` covers the stack as it covers the grid.
  - The review measured a district's diameter: at most 1.68·Q·L at jitter 0.5, 2.06·Q·L at jitter 1.
- **Bounds:** from the recipe, the fields and the ground's bounds alone, never a height (K4):
  - **Top:** take the higher of two values. The first is slice 2's top. The second is the highest, over every
    district the column reads (chosen as `cell` chooses them, from the fields alone), of:
    - the ground's upper bound in the column holding its site,
    - plus `step/2 + c + t + H·n_max`,
    - plus the tallest massing (none under a roof),
    - plus 1 mm.

    This holds because `k_lo` is the least plane that clears, so `Y_top < h₀ + c + t + n·H`.
  - **Bottom:** slice 2's, lowered by `storey − curb` where that is positive. A base sinks less than a storey below
    its terrace, and a terrace stands at least `curb` above slice 2's lowest bed.
- **Caps:** `caps.boxes` counts everything a column owns (massing, bases, slabs and pillars), checked before sorting.

### 6.10 Keys, records and order

- **Keys:**
  - a street slab by its district, deck and street key;
  - a block slab by its district, deck and block, as floor, ceiling or roof (a roof that is also a hall's ceiling is
    keyed as the roof);
  - a base as a `Box`: its lot key and part 128 or 129;
  - a pillar by its block and its place `(i, j)` on the hall's grid.
- **Order:** each list in key order, as slice 2's. Boxes are sorted by lot key, then part, so a lot's bases follow its
  massing.
- **The draw's rows:**
  - a slab's part is 0 and a pillar's is 0, since their keys have none; their styles are the lattice's and the hall
    rule's;
  - a base's part is 128 or 129, so a facade tells it from the massing by its part.
- **Stamps:** unchanged. Decks add none.

### 6.11 The schema gates

As slice 2's §6.9–§6.11: Y1's rows, then Y2's, are written and closed before each phase's code. A change found while
building is recorded beside them, marked as found at the build.

**Y1's rows (format 3),** written 2026-12-17 under the user's word to go on with the build order as recommended.
- Positions are in the district's `(u, v)` frame unless named.
- `A_n` and `B_l` are G1's lines; `w_n` is line `n`'s width (avenue or street), `w′` the streets' of constant `v`.
- `g` is the grid's lots' gap, `S` the storey, `f` the beds' falloff, `W` the arterial's width.
- `s_K` is the finest sample spacing, and `ε = √2·s_K + 1 mm`.

| Item | Rule |
|---|---|
| **The format** | `DISTRICT_FORMAT` is 3. Formats 1 and 2 are read as 1.3.9 reads them, and `decks`, `depth` or a grid's `decks` in either is refused by name. A format 3 recipe with no decked grid gives format 2's bytes |
| **The recipe** | `decks` (§5's `DeckLattice`), `depth` (a field), and each grid's `decks: { count, canyons? }`. `canyons` takes `share` too (in [0, 1], 1 when absent): §6.3's "an avenue chosen as a canyon", found at the gate. `roof` and `halls` are Y2's |
| **Words** | A line's choices take G1's ten words (`districtHash`): `[YCAN or YKPT, grid, i, j, 0, n, none]`. A slab's seed takes G2's (`lotHash`): `[YSED, 0, i, j, axis, line, segment, k]` |
| **A plane** | `Y_k = (64·y₀ + k·P)/64`, with `P = pitch·64·storey`: whole numbers below 2^53 over 64, so exact |
| **A stack** | `h₀(D) = step·round(h/step)`, `h` the ground at the site, read in its anchor's frame as G1's crossings read it. `k_lo = ⌈N/P⌉` in whole numbers, `N = 64·(h₀ + c + t − y₀)`. `n = lo + min(hi − lo, ⌊(hi − lo + 1)·v⌋)`, `v` the depth field at the site held to [0, 1 − 2⁻²⁴]. `k_hi = k_lo + n − 1`, `Y_top = Y_(k_hi)`. Made by `#records` and by `stack(key)`, each after the district's plan and its caps; `district()` reads no height |
| **The range** | `Y_(k_lo) − t` and `Y_top` within ±2^17 m, or the district is refused by name |
| **A decked crossing** | `(n, l)`: each of the four cells `(n − 1, l − 1)`, `(n, l − 1)`, `(n − 1, l)`, `(n, l)` lies in a whole block with a terrace. A merged block holds two cells |
| **Canyons** | Line `n` of constant `u`, an avenue, in a grid with `canyons`, is a canyon when `u(YCAN) < share`. It keeps `κ_n = lo + min(hi − lo, ⌊(hi − lo + 1)·u(YKPT)⌋)` decks, `[lo, hi]` being `kept`, and is open at each `k ≥ k_lo + κ_n` |
| **A slab on line `n` of constant `u`** | Street `(0, n, l)` kept by G1, with cells `(n − 1, l)` and `(n, l)` in whole blocks. Footprint: `u` within `(w_n + g)/2` of `A_n`; `v` from `B_l` if `(n, l)` is decked, else from `B_l + (w′ + g)/2`, to `B_(l+1)` if `(n, l + 1)` is decked, else to `B_(l+1) − (w′ + g)/2`; none if that is empty. A slab at each deck `k` of the stack where the line is not open and `Y_k − t ≥ h⁺ + c` |
| **A slab on line `l` of constant `v`** | Street `(1, l, n)` kept by G1, with cells `(n, l − 1)` and `(n, l)` in whole blocks. Footprint: `v` within `(w′ + g)/2` of `B_l`; `u` from `A_n + (w_n + g)/2` to `A_(n+1) − (w_(n+1) + g)/2`, either end reaching its line as a bridge. A slab at each deck `k` where `Y_k − t ≥ h⁺ + c` |
| **Bridges** | At deck `k`, where line `n` is open and `(n, l)` is decked, the halves `(1, l, n − 1)` and `(1, l, n)` reach `A_n` when both stand with that end reaching it. A half that reaches both its lines clears both of its one-end footprints, so it clears the whole |
| **`h⁺`** | The greater of the two end heights of each of `D`'s kept streets whose segment lies within `w/2 + f + ε` of the footprint, and the `y` of each of `D`'s terraces (a whole block's, a cut block's lot's) whose rectangle, grown by `terrace.falloff + ε`, meets it. `ε` takes in the finest triangles that meet the footprint (YH7) |
| **Foreign beds** | A slab stands only where no other district's bed and no arterial reaches: its footprint's corners lie inside `D`'s cell shrunk by `max(W/2 + f, ŵ/2 + f − W/2) + ε`, `ŵ` the widest line of any grid. With `f + ε` below the arterial's gap this takes no slab. Found at the gate: §15's finding 8 took the arterials into `h⁺`, but near a vertex an arterial's heights are other districts', past the reach. Other districts' terraces never reach a slab: G2's kerb rule ends them at their borders |
| **Clearance** | An f32 sample under a slab never passes `h⁺`. It lies within an f64 rounding of a blend of targets no higher, and `h⁺` is an f32. So `c > 0` on the 2⁻⁶ grid suffices: the least `c` is 2⁻⁶ m |
| **A base** | For each lot of a whole block whose terrace `T` lies below `Y_top` and for which slice 2 makes a box: part 128 on its footprint (its rectangle less `g/2`), from `sunk = (64·y₀ + 64S·⌊(64T − 64y₀)/(64S)⌋)/64` up to `Y_top`, with the lot's style and seed. Its massing stands on `Y_top`: `y = Y_top + S·below` |
| **The graph** | Union-find over `D`'s slabs, its bases and its ground. Edges: slabs `(0, n, l − 1)` and `(0, n, l)` at one deck where `(n, l)` is decked; slab `(1, l, n)` and slabs `(0, n, l − 1)` and `(0, n, l)` where `(n, l)` is decked, and alike at `A_(n+1)`; a bridge's halves; a base and its lot's street's slab at each deck with `sunk ≤ Y_k ≤ Y_top`; each base and the ground. A slab outside the ground's component is not made |
| **Records** | A slab is keyed `{ district, deck: k, street }` and owned by the column holding its middle: `y = Y_k − t`, `half = (hu, hv, t/2)`, the district's axis, the lattice's style. A column's slabs are sorted by district, deck, then street (axis, line, segment). Bases are `Box`es, after their lot's massing |
| **Caps** | `caps.boxes` against a column's boxes and slabs together, before sorting |
| **Bounds** | Top: the greater of slice 2's and, over each district whose cell reaches the column, the ground's top in its site's column plus `step/2 + c + t + H·n_hi + S·tallest + 1 mm`. `n_hi` is the largest count of any decked grid. Sites and cells are hashes, so no field and no height is read. Bottom: slice 2's, less `max(0, S − curb)` |
| **`covers`** | 6 within a lot's base where it has one, else within its first box. Found at the gate: a lot with no podium has a base wider than its first box |
| **Recipe checks (Y1)** | `decks.datum`, `slab` and `clearance` are multiples of 2⁻⁶, `|datum| < 2^17`, `0 < slab < pitch·storey`, `clearance > 0`; `pitch` is a whole number 1–400; `style` a u8. `decks` and `depth` (a known field) are required when a grid has decks. A decked grid has lots; `gu·(1 − J) ≥ max(w) + g + 1` and `gv·(1 − J) ≥ w′ + g + 1`; `count` whole numbers `1 ≤ lo ≤ hi ≤ 400`; `canyons.kept` whole numbers `0 ≤ lo ≤ hi ≤ 400`, `share` in [0, 1]. Each massing rule its lots name makes parts below 128: `⌈tower's hi/every⌉ + (a crown ? 1 : 0) ≤ 127` |

**Found at Y1's build:**
- **Format 1's refusal of lots** named the format from `DISTRICT_FORMAT`, so with 3 it said "lots and buildings are
  format 3's". It says format 2 again, in 1.3.9's words, and DH11 checks the whole message. The format messages name
  their formats as literals.
- **A slab's row** in `packBoxes`: its key has no part, so the row's part is 0 (§6.10). PK1's reference row, written
  for boxes, would read it as `min(undefined, 255)`: NaN, which a byte stores as 0, right by accident. It reads 0 by the
  rule now, and PK1 packs a decked column.

**Y2's rows (format 3),** written 2026-12-17 under the user's word: "yes u can start with that and recommendations".
- `β` is a whole block of a decked district with a terrace `T_β`: its key `(n, l)`, `ρ` rows, `(u_β, v_β)` its middle,
  `(h_u, h_v)` its half extents.
- `F_β`, its slab footprint, is β less `g/2` on every side: half extents `(h_u − g/2, h_v − g/2)`.
- `Y_top = Y_(k_hi)`. A lot is **built** when slice 2 makes a box for it (§6.4).

| Item | Rule |
|---|---|
| **The recipe** | A decked grid's `decks.halls: { share, levels: [lo, hi], pillars: { spacing, half, style } }`, and the recipe's `roof: boolean` (absent: false). Formats 1 and 2 refuse `roof` by name, as they refuse `decks`. A format 3 recipe with neither gives Y1's bytes. `roof` with no decked grid changes nothing, as `decks` and `depth` do not |
| **Words** | A hall's choices take G2's words (`lotHash`): `[YHAL, grid, i, j, NONE, n, l, NONE]` for the choice, and the same with `YHSP` for its span and `YHFL` for its floor. A block slab's seed: `[YBSD, 0, i, j, as, n, l, k]`, `as` 0 for a floor, 1 a ceiling, 2 the roof. A pillar's: `[YPSD, 0, i, j, p, n, l, q]` |
| **The ground under a block slab** | `T_β`, bit for bit. `F_β` lies `g/2` inside β's terrace, and G2's K18 check holds `g/2 ≥ terrace.falloff + √2·s_K + 1 mm`, so every finest triangle meeting `F_β` lies in the terrace's rectangle, where the terrace's flatten comes last. A block slab at deck `k` clears where `Y_k − t ≥ T_β + c`. So `c > 0` suffices, and no other district's bed reaches it: "Foreign beds" is the street slabs' row. Found at the gate: K18 already makes §6.6's and §6.7's "clears its terrace" exact |
| **A hall** | β, not open, in a grid with halls, when `u(YHAL) < share`. Its span is `s = lo + min(hi − lo, ⌊(hi − lo + 1)·u(YHSP)⌋)`. With `room = (k_hi − k_lo + 1) − s` there is none where `room < 0`. Its floor is `a = k_lo − 1 + min(room, ⌊(room + 1)·u(YHFL)⌋)`, its ceiling `b = a + s`: so `k_lo − 1 ≤ a < b ≤ k_hi`, and `a = k_lo − 1` is a hall on the ground. It stands where its floor's slab clears (`a ≥ k_lo`), or on the ground where its ceiling's does, and where some lot of β is built. Found at the gate: a hall with no base under its floor could not be reached (§6.8), so a block whose lots build nothing has no hall. Found at the build: it stands only where β holds a pillar, `h ≤ min(h_u, h_v) − g/2`, `h` the pillars' half; else its ceiling would stand on nothing |
| **The cut** | In a hall's block each built lot's base is cut: part 128 from `sunk` to `Y_a − t`, none on the ground; part 129 from `Y_b` to the base's top, none where that is empty. Any other built lot in the stack keeps one base, part 128 from `sunk` to the base's top. The base's top is `Y_top`, or `Y_top − t` under a roof |
| **Floor, ceiling and pillars** | A hall's floor is a block slab over `F_β` at deck `a`; on the ground there is none, the terrace being its floor. Its ceiling is one at deck `b`, or the roof where `b = k_hi` under one. Its pillars stand at `(u_β + p·σ, v_β + q·σ)`, σ the spacing, for each whole `p`, `q` with `|p|·σ + h ≤ h_u − g/2` and `|q|·σ + h ≤ h_v − g/2`, `h` the pillars' half. Each runs from the floor's top (`Y_a`, or `T_β` on the ground) to the ceiling's underside, `Y_b − t`. Their count is checked against `caps.boxes` before any is made |
| **The roof** | Under `roof`, each whole block with a terrace, open ones included, bears a block slab at `k_hi` where it clears: `Y_top − t ≥ T_β + c`. A lot is in the stack (§6.4) where its block bears the roof, in place of Y1's `T < Y_top`; any other keeps slice 2's building on its terrace. No massing stands under the roof: a built lot keeps its base alone. An avenue's canyon is closed at `k_hi`: `open(n, k)` holds for `k_lo + κ_n ≤ k < k_hi`, so the top deck has no bridges |
| **Records** | A block slab is a `Slab` keyed `{ district, deck: k, block: { n, l, as } }`, `as` being `'floor'`, `'ceiling'` or `'roof'`; a roof that is a hall's ceiling is keyed as the roof. It has β's record's middle and owner, `half = (h_u − g/2, h_v − g/2, t/2)`, `y = Y_k − t`, the lattice's style. `SlabKey.street` is absent for it. A pillar is a `Pillar` keyed `{ district, n, l, i: p, j: q }`, a box as a slab is, with the hall rule's style, owned by the column holding its middle. A column's slabs are sorted by district, deck, then street slabs (axis, line, segment) before block slabs (`n`, `l`); its pillars by district, `n`, `l`, `i`, `j` |
| **The graph** | Y1's union-find gains the block slabs. A block slab joins the street slabs round its block at its deck: `(0, n, l + r)` and `(0, n + 1, l + r)` for `0 ≤ r < ρ`, `(1, l, n)` and `(1, l + ρ, n)`. A base's door is at each deck `k` with `y₁ ≤ Y_k ≤ y₂`, its span: a part 128's joins the ground, a part 129's its hall's ceiling. In a hall's block the floor joins the ground (through its part 128s), and the ceiling joins the floor, or the ground for a hall on the ground (through its pillars). Under a roof the roof joins the ground where a part 128 ends under it, and the ceiling where a part 129 does. A block slab outside the ground's component is not made: only a roof over a block with no built lot can be. Found at the build: in a block with a built lot each of these chains reaches the ground, so the layout joins each door, and each block slab of such a block, to the ground itself. YH8 rebuilds the chains from the records' faces |
| **`covers`** | 6 within a lot's base, part 128 or 129, where it has one, else within its first box. Either part has the lot's footprint |
| **Bounds** | Y1's, with the tallest massing counted only without a roof: under one, the deck term is the ground's top at each district's site plus `step/2 + c + t + H·n_hi + 1 mm`. Slice 2's term still holds the buildings of blocks the roof cannot clear. Pillars and block slabs lie between a terrace and `Y_top` |
| **Caps** | `caps.boxes` against a column's boxes, slabs and pillars together, before sorting; a hall's pillars against it before they are made |
| **Recipe checks (Y2)** | `halls.share` in [0, 1]; `levels` whole numbers `1 ≤ lo ≤ hi ≤` the grid's `count[1]`; `pillars.spacing` and `half` finite, `half > 0`, `2·half < spacing`; `pillars.style` a u8; `roof` a boolean |

**Found at Y2's build:**
- **A hall needs room for a pillar.** A block narrower than one pillar would hold a hall whose ceiling stood on
  nothing, while the graph took it as joined to the ground. Such a block holds no hall (the row "A hall"). No fixture
  block is that narrow; YH10's fixture with pillars as wide as the blocks drops 41 halls by this rule.
- **The graph's chains collapse to the ground.** A part 129's door joins its ceiling, the ceiling its pillars, they the
  floor or the terrace, the floor its part 128s, which stand on the ground. In a block with a built lot every chain
  ends on the ground, so the layout joins each such door and block slab to the ground itself, with the same counts in
  every fixture. YH8 does not take the shortcut: it rebuilds the chains from faces and finds each record joined.
- **A hall from the ground to the top deck** leaves its lots no base, as the row "The cut" says. Open-topped, their
  massing stands on the hall's ceiling at the top deck; under a roof they keep nothing, and the roof stands on the
  hall's pillars. YH4 had asked a base of every built lot in the stack; it now asks the cut's, and counts 773 such lots
  over its 7 × 7 columns.

---

## 7. The surface query

On the ground the street is the terrain itself, as in slice 2. On a deck the walker stands on a slab, which is a box.
Q10 chooses who answers:
- **Option A, colliders:** the game poses box colliders from the records, as slice 2's Q5 chose. Axion's walker walks
  "onto and off boxes (decks, ramps, seats, floors)", but its colliders from records (C12) are designed, not built. Its
  checks used 32 boxes; a decked column holds 3,000–5,000. That scale is unmeasured.
- **Option B, the city's own query:** support, ray, contact and sweep against the boxes in reach, composed with the
  ground's by rank (the study's CS6). A point's spans, the study's §5.1, are then the vertical order of the boxes over
  it.

Recommended: A. The district design's Q5 deferred B "with decks", but no walker asks for B yet.

---

## 8. Drawing

- **No new draw for the geometry.** Slabs and pillars are boxes, and bases are slice 2's boxes. `packBoxes` takes a
  `Box`, a `Slab` or a `Pillar` (its input's type widened), and names a refused slab or pillar by its own key (Y1).
- **What a facade knows:**
  - `CityFacadeIn` gives the pixel's position relative to the camera's cell, the box's local metres, and its style,
    part, seed and storey.
  - The deck planes are the recipe's, the same everywhere. A facade given `y₀`, `H` and its camera cell's height in its
    own uniform finds the deck under any pixel: storefronts at every deck, lit undersides.
  - A row does not carry its district's `Y_top`. So "darker the deeper" goes by height on the lattice, or by what the
    game passes in its own uniform.
  - Slabs and pillars are told apart by their styles, and bases by parts 128 and 129.
- **Lamps:** clustered lights, through the facade.
  - The lights' WGSL declares its buffers at `@group(2)`, so a lit facade binds them at group 2 (the default).
  - The draw binds the engine's camera at group 0, as the lights' clustering needs. `LightSystem` gives a facade its
    entries, and its buffers have a fixed capacity, so the facade binds them once.
  - A facade's position is relative to the camera's cell, so lamps are placed in that frame and rewritten at every
    rebase. The draw rebases with one uniform; the lights rebase with every light.
  - **CS8:** the facade reaches the lights once their WGSL reads the core camera's `near` and `far`; it reads
    `zNear` and `zFar` (L1, Results). Y3 makes that so. Choosing and rewriting 2,048 lamps at a cell crossing took
    0.9–1.3 ms.
- **Joins:** boxes meet at faces: slab to slab end to end, a cross street's slab against an avenue's side, a slab's
  side against a base's wall.
  - **CS8 found cracks of 1–3 mm**, from the row's axis, not from f32 positions. Two snorm16 turn a box about its own
    middle by up to 2.2 × 10⁻⁵ rad and stretch it by up to 2 × 10⁻⁵, and slabs are about 210 m long (Results).
  - **The remedy is the draw's (Q16):** the row's axis word to f32, and each box grown 0.5 mm across in its vertex
    shader. The records do not change (K22).
  - **Depth:** with standard depth and a near plane of 0.05 m, a slab's hidden end face shows along a joint from about
    10 m. Decks want reversed depth, and the guide says so (Y4).
- **Overdraw:** inside a deck, the decks above and below are hidden by the ceiling and the floor, but the frustum cull
  still draws them.
  - **CS9:** with lamps, it costs 37–49 % of a frame inside and above the stack, on both GPUs, and a depth pre-pass
    takes it off (Results).
  - Y3 adds a depth pre-pass to `CityDraw` (Q11, its shape Q17). Hi-Z was not tried: what is left after the pre-pass
    is mostly the shadow cascades.
- **Estimates:** at 10 decks, about 3,000–5,000 boxes a column:
  - slice 2's 1,482–1,685 boxes (measured);
  - a base for each built lot of a whole block: about 830;
  - a slab for each street at each deck: 116 streets × up to 10, fewer where canyons, borders and clearance remove them.

  The page's 5 × 5 columns would hold 75,000–125,000 boxes, under CS3's 172,515.

  **Measured by CS8,** at 8–16 decks: at most 5,494 boxes a column, and 100,977 at the page's 5 × 5 columns.

---

## 9. Tests

Slice 2's pattern, as YH1–YH13 and YG1; slice 2's DH1–DH17 and their mutants stay green:

| Test | Checks |
|---|---|
| YH1 | Goldens: format 2 recipes byte for byte as 1.3.9's; format 3 at six sites from 0 to the ends of i64 |
| YH2 | Engines, as DH2 |
| YH3 | Order and workers |
| YH4 | One owner over 7 × 7 columns; equal bytes wherever computed. Y2: block slabs and pillars owned once; each base's span the cut's; no massing under a roof; `covers` aimed at parts 129 |
| YH5 | Stacks: K19 and K20 from every column that reads a district; DH11's caps still before any height |
| YH6 | No shared volume beyond 2⁻²⁰ m in 1,000 random districts. It uses a sweep along `u` in each district's frame, since a district at 10 decks holds about 14,000 boxes |
| YH7 | Clearance: every sample of every finest triangle meeting a slab's footprint lies at least `c` under its underside (DH6's `√2·s_K`). Run on the valley fixture, at the planes' extremes, and on random districts. No other district's bed or terrace, and no arterial's, reaches a footprint: at every footprint of the columns searched, and by the arterials, where the foreign beds' margin (§6.11) decides which slabs stand (Y1). Y2: each block slab c over its block's terrace, and every sample under `F_β` that terrace, bit for bit; with the least c, a floor, a ceiling and a roof each exactly c over its terrace |
| YH8 | Reachable: `𝒢(D)` rebuilt from the records alone, every slab in the ground's component. Covers open-topped, roofed and hall-holding districts, and the union-find on a hand-made graph. Y2: bases, pillars, floors, ceilings and roofs joined where they rest on one another, not by the layout's shortcut (§6.11's "The graph") |
| YH9 | Bounds, made without a candidate; the lowest base and the highest massing among the samples |
| YH10 | Halls and the roof against a slow reference from Y2's rows, as DH15. Outside halls and roofs, no slab over a courtyard, an open block or an alley |
| YH11 | Refusals by name, caps before work |
| YH12 | Edits stay local |
| YH13 | The guide's example, type-checked, bundled and run |
| YG1 | On both GPUs, at Y4: slabs, bases and pillars drawn as rows; the culls and the pre-pass change no pixel; no crack at the page's views, nor at CS8's close-ups of each kind of joint on its worst axis |

Each test is seen failing first, with mutants as slice 2's.

## 10. Errors

Every refusal names what is wrong and the way out, as slice 2's, written with each phase's gate rows. Among them:
- **A decked grid** without lots, or with no room in its blocks for `g`:
  - `g_u·(1 − J) < max(w) + g + 1` or `g_v·(1 − J) < w′ + g + 1` (in metres);
  - otherwise two slabs could meet inside a block, and a block slab could be empty.
- **A decked recipe** without `decks` or `depth`.
- **A lattice** off the 2⁻⁶ grid, or a pitch that is not a whole number ≥ 1; `t ≥ H`; `c ≤ 0`, or `c` under the least
  value Y1's gate sets.
- **A stack** whose planes could pass ±2^17 m, judged by the bounds.
- **Massing** of 128 parts or more in a decked grid.
- **Halls:** pillars wider than their spacing; `levels` outside `[1, count's top]`; a hall's pillars above
  `caps.boxes`.
- **`roof`** that is not a boolean, or in format 1 or 2.

## 11. Touchpoints

| Who | What it asks | State |
|---|---|---|
| `city/draw` | `packBoxes` taking slabs and pillars; a depth pre-pass (Q11, Q17); the axis word to f32 and boxes grown 0.5 mm (Q16) | Ours |
| The packing fix | Decks double a column's boxes, so `packBoxes`' garbage matters more: the fix on `city-pack-garbage` should ship first | Waiting on the user's release |
| The lights | Their WGSL to compile beside the core camera, which names `near` and `far` (CS8's L1). L2 and L3, their binning and their loop, are theirs, outside this slice | L1 in Y3; L2 and L3 the user's |
| The terrain | Nothing: no stamp, no hole | None |
| Axion | Nothing until C23 or a milestone asks for decks. Its walker walks boxes; its colliders from records are not built | None now |
| Nekobin | Nothing | None |

## 12. Build order

| Step | Builds | Exit | Size |
|---|---|---|---|
| **Y0.1, the spikes** | CS8, CS9 (below) | Their numbers in Results; Q11, the joins' remedy and the caps decided. **Done 2026-12-17:** Q11 answered, the caps unchanged, the joins' remedy Q16 | S |
| **Y1, decks** | The lattice and stacks; decked crossings, street slabs, canyons, bridges; bases; the massing on `Y_top`; wells by construction; the deck graph; format 3; `packBoxes`' input | YH1–YH9, YH11, YH12 | M |
| **Y2, halls and the roof** | §6.6, §6.7 | YH10; YH4–YH8 grown | S–M |
| **Y3, the draw** | A depth pre-pass (CS9, Q17); the joins' remedy (CS8, Q16); the lights' WGSL beside the core camera (CS8's L1) | Frames in the GPU matrix; CS8's close-ups with no crack | S |
| **Y4, the guide and the release** | `docs/api/city.md` grown; YH13; the showcase page with decks; the release note | YG1; every headless suite; the GPU matrix | S |

**The spikes** (the study's §11, narrowed to this slice; CS2, making's cost, rides on CS8 and Y1):

| Spike | Measures | Decides |
|---|---|---|
| **CS8, a stack of decks** | A deep stack (10–20 decks) built in a script from slice 2's records by §6's rules: street slabs, canyons, bases, a hall, wells. Drawn with `city/draw`, a night facade, fog by depth, and lamps as clustered lights through the facade. Flown from above into a canyon and along a deck, on both GPUs in Chrome. Measures boxes a column, making's extra cost, and frame times | Q1 and Q2 confirmed or not; the look; cracks and their remedy; whether the facade reaches the lights, and what a rebase costs them |
| **CS9, inside a deck** | Frame times with the camera inside a deck and above the stack, at the page's 5 × 5 columns, shadow casters on, with a depth pre-pass and without; Hi-Z through the visibility system if it is cheap to try | Q11 |

### 12.2 Later slices

- **Below the ground:** stations, subways and natural caves, behind E5's holes, as graph-first interiors (the study's
  §5.4, Q-C4).
- **Arterials:** decks over them, and bridges across their canyons, once the oblique join is designed (Q3).
- **POIs (slice 4):** POIs that carve, such as an undercity market, a shaft or a heat sink (the study's §6.3).
- **The skyline (5)** and **a city-planet (6):** Trantor's roofs seen from far away and from orbit.

## 13. Where this refines the study

| The study says | This design |
|---|---|
| Spans per block and parcel, as data (§5.1) | Boxes. A point's spans are the vertical order of the boxes over it, derived only if a query needs them (Q1, Q10) |
| A stack of decks at whole storeys above a datum; a depth field says how many | One lattice of planes for the recipe; each stack starts at the first plane clearing its site's ground, its count by the depth field (Q2) |
| About 10,000–30,000 boxes a dense cell | About 3,000–5,000 at 10 decks (estimated): a building is one box through every deck |
| Wells: E5's hole rule, applied to decks | Courtyards, open blocks and alleys, open by construction: slabs cover streets alone (Q6) |
| Bridges: slabs across streets between towers | The street slabs are the walks between the towers; bridges cross canyons at decked crossings (Q5); across arterials later (Q3) |
| Links: lifts, ramps, stairs at block corners and plazas, as graph edges | The buildings at their fronts and the halls; the graph internal, the kits the game's (Q9) |
| Slice 3 pulls E5's holes, for ways down through the ground | Nothing below the ground: the undercity is the levels between the ground and the top deck |
| The city's answers to the surface query (support by a binary search of spans) | Colliders from the records (Q10) |
| CS0: a Coruscant-like district of 8–10 decks | CS8, then the showcase page (Q14) |
| "Hi-Z matters most here" (§8.2) | Measured first (CS9, Q11) |

## 14. Open questions

1. **Q1, the model.** *Recommended:* streets in the air. Decks are slabs over the streets; buildings rise from the
   ground through them (§6.3, §6.4). A building is one box through every deck, so a decked column holds about twice
   slice 2's boxes, not ten times, and slice 2's lots, terraces and massing stand unchanged.
   - **Against:** stacked grounds: each deck a slab over the whole district with its own buildings on it, as the
     study's span example reads. That means a set of buildings for every deck, about ten times the boxes. A slab over a
     block must also be cut round every tower through it: rectangles less rectangles, many boxes, and each join a place
     to crack.
   - **Against:** spans as data, the study's §5.1 to the letter: a sorted list of spans for each lot and street, boxes
     made from them to draw. The same structure kept twice; worth it only for the city's own query (Q10).
   - **Blocks:** CS8, Y1.
   - **Decided 2026-12-17: as recommended.** The user: "u can proceed with recommendations for starting build order".
2. **Q2, where decks stand.** *Recommended:* one lattice, `y₀ + k·H`, for every district; each stack starts at the
   first plane that clears the ground at its site (§6.2).
   - **Against:** a datum per district, at its site's ground. Decks then follow the land exactly, but neighbouring
     districts' decks miss each other by up to `H`, so no later bridge or arterial deck can join them level.
   - **Against:** a stack per block: decks that step at every block.
   - **Blocks:** CS8, Y1.
   - **Decided 2026-12-17: as recommended.** The user: "u can proceed with recommendations for starting build order".
3. **Q3, the arterials.** *Recommended:* canyons. No slab over an arterial; districts' stacks are joined through the
   ground, their decks to their streets and their streets to the arterials.
   - **Against:** decked arterials. An arterial runs at its own angle, so the street slabs meet it with a triangle of
     gap or overlap at every join. Boxes cannot fill it, and overlapping coplanar tops flicker.
   - **Against:** bridges across the canyons now, from a street's end to the other district. They land on whatever
     stands there, and need a landing rule of their own.
   - Both come later, with the oblique join designed (§12.2).
   - **Blocks:** Y1.
   - **Decided 2026-12-17: as recommended.** The user: "u can proceed with recommendations for starting build order".
4. **Q4, slabs at the stack's edge.** *Recommended:* slabs only between whole blocks, and over crossings only where
   whole blocks surround them (§6.3).
   - The ring of cut blocks along each arterial stays on the ground with slice 2's buildings, and the stack ends at it,
     over the canyon.
   - Under such a slab the ground is beds and terraces only, whose targets the layout holds.
   - **Against:** slabs along cut blocks too. Their unkept parts are the natural ground, whose height between samples
     the layout never reads. The clearance would need a bound it does not have: `columnBounds` is the same for every
     column of a recipe.
   - **Blocks:** Y1.
   - **Decided 2026-12-17: as recommended.** The user: "u can proceed with recommendations for starting build order".
5. **Q5, canyons inside districts.** *Recommended:* a grid may open its avenues as canyons. Each such avenue keeps its
   lowest decks (a count by hash in the rule's range; 0: open from the ground) and is open above them, and its cross
   streets bridge it at decked crossings (§6.3). Light then falls down the avenues, and the cross streets cross them as
   bridges: the Coruscant look.
   - **Against:** no canyons, every street decked and light only through the wells.
   - **Against:** canyons on any line by hash, not only avenues: more variety, but ragged.
   - **Blocks:** Y1.
   - **Decided 2026-12-17: as recommended.** The user: "u can proceed with recommendations for starting build order".
6. **Q6, wells.** *Recommended:* whatever no slab covers is open from the sky to the ground, with no rule of its own
   (§6.5): courtyards, open blocks, the alleys between buildings, and unbuilt corners.
   - **Against:** wells floored at a deck: a plaza in the air, over a covered plaza on the ground. That needs a hall
     under each such well, and more rules.
   - **Against:** courtyards decked, as yards closed in by their buildings: more slabs, reached only through the
     buildings.
   - **Blocks:** Y1.
   - **Decided 2026-12-17: as recommended.** The user: "u can proceed with recommendations for starting build order".
7. **Q7, halls.** *Recommended:* within one block (§6.6). Its lots' bases are cut between two decks, with a floor and a
   ceiling over the block, pillars between, and galleries on the streets round it. A hall clears its terrace by `c`, or
   is not made.
   - **Against:** halls over several blocks, with the streets' slabs inside them taken away. Bigger caverns, but the
     streets' graph then breaks inside the hall, and the hall's rim needs rules of its own.
   - **Blocks:** Y2.
   - **Decided 2026-12-17: as recommended.** The user: "u can proceed with recommendations for starting build order".
8. **Q8, the roof.** *Recommended:* in this slice, as a recipe flag (§6.7). The top deck is closed over every block it
   clears, the bases end under it, no massing stands above, and a block it cannot clear keeps slice 2's buildings,
   rising through it. The study's claim is that Coruscant and Trantor are one generator with different numbers; the
   user's first ask named Trantor; and the roof is one slab a block.
   - **Against:** later, when something pulls Trantor.
   - **Against:** closing the arterials' canyons too, with a strip one slab above the roofs, wide enough to cover the cut
     blocks' rings, so no tops overlap at one height. Later, with Q3.
   - **Blocks:** Y2.
   - **Decided 2026-12-17: as recommended.** The user: "u can proceed with recommendations for starting build order".
9. **Q9, links and reachability.** *Recommended:* the buildings and the halls are the links (§6.8).
   - A base joins every deck it reaches at its lot's street, and the block slab it touches.
   - A hall joins its floor and its ceiling.
   - Every base and hall is then reached by construction. A street slab the graph does not join to the ground is not
     made: K23 in one pass.
   - The game places its doors, lifts and stairs at the bases' fronts, through the slabs they touch, and in the halls.
   - **Against:** explicit lifts and stairs as records now (shafts at block corners): geometry a game would replace with
     its kits.
   - **Against:** halls joined only through their rims, which needs a fixed point: the halls dropped are retried until
     none falls (the review's proposal).
   - **Against:** no guarantee: K23 tested on the fixtures only.
   - **Blocks:** Y1.
   - **Decided 2026-12-17: as recommended.** The user: "u can proceed with recommendations for starting build order".
10. **Q10, the query.** *Recommended:* colliders from the records, as slice 2's Q5 (A). Slabs, bases and pillars are
    boxes, and Axion's walker walks boxes (§7). The city's own query waits for a walker that asks for it.
    - **Against:** the city's own query now: exact answers composed with the ground's by rank (the study's CS6), about
      M of work of its own. The district design's Q5 said "the city's own query with decks".
    - **Blocks:** Y1's scope.
    - **Decided 2026-12-17: as recommended.** The user: "u can proceed with recommendations for starting build order".
11. **Q11, the draw.** *Recommended:* no new draw.
    - `packBoxes` takes slabs and pillars beside boxes (its input's type widened, its names by key).
    - Bases are boxes with parts 128 and 129, which a facade tells from the massing.
    - A depth pre-pass or occlusion is added only if CS9 shows the overdraw inside the decks costs; a crack remedy only
      if CS8 sees cracks.
    - **Against:** Hi-Z for the city now (the study's §8.2: "Hi-Z matters most here"), before a measurement. Over open
      districts, slice 2's CS3 found Hi-Z cost about what it saved.
    - **Against:** bases as a record of their own, with a part 0 that a facade cannot tell from a podium's.
    - **Blocks:** Y3, after CS8 and CS9.
    - **Decided 2026-12-17: as recommended.** The user: "u can proceed with recommendations for starting build order".
    - **CS9's answer, 2026-12-17:** the overdraw costs, 37–49 % of a lit frame inside and above the stack; Y3 adds a
      depth pre-pass (Results). Its shape is Q17. CS8 saw cracks; their remedy is Q16.
12. **Q12, lamps on decks.** *Recommended:* the game's, placed from the slab records: each gives its line, its middle,
    its length and its deck. The guide shows lamps placed along slabs, and the page lights them.
    - **Against:** along-rules at deck heights in the layout. 1.3.5's props take the ground's height where they stand,
      so they would need a deck's height of their own.
    - **Blocks:** Y4.
    - **Decided 2026-12-17: as recommended.** The user: "u can proceed with recommendations for starting build order".
13. **Q13, the format and where decks live.** *Recommended:* format 3 of the district recipe.
    - The recipe holds one lattice of decks, and each grid a deck rule, so a district's character picks a decked grid
      or one on the ground (slice 2's Q16 pattern).
    - The layout itself grows: bases change where slice 2's massing stands.
    - **Its size:** about 3–5 kB min+gzip (G2 added 5.5 kB), so the city entry would grow to about 45,000–47,000 B,
      over its 44,000 B line. The line is the user's to set, from Y1's measured size.
    - **The line, set 2026-12-17: 48,000 B,** from Y1's 46,516 B. The user: "yes set 48000, commit and push both".
    - **At Y2: 48,104 B,** 104 B over the line (Results). **The line, raised 2026-12-18: 49,000 B.** The user:
      "raise the line to 49000 and commit Y2".
    - **Against:** a separate `DeckLayout` over a `DistrictLayout`. An app with districts and no decks would carry none
      of the deck code, but the deck layout would have to move slice 2's massing up from outside and key it again.
    - **Blocks:** Y1.
    - **Decided 2026-12-17: as recommended.** The user: "u can proceed with recommendations for starting build order".
14. **Q14, the showcase.** *Recommended:* a page in this repository's harness, as slice 2's (its Q8). It shows a deep
    stack at night, flown from above down a canyon, along a deck, through a hall and up a well, with lamps as clustered
    lights; and a view under the roof.
    - **Against:** the demo site; or no page, fixtures only.
    - **Blocks:** CS8's shape, Y4.
    - **Decided 2026-12-17: as recommended.** The user: "u can proceed with recommendations for starting build order".
15. **Q15, the version.** As slice 2's: a release after Y2 or Y4, the number the user's. Not blocking.
    **Decided 2026-12-17: as recommended.** The user: "u can proceed with recommendations for starting build order".
    **The number, the user's, the same day: 1.4.0,** after Y2, with Y1, Y2 and `packBoxes`' fix: "also bump up v to
    1.4.0", then "After Y2 (Recommended)" when asked whether before Y2 or after. Y3's draw and Y4's guide come later.
16. **Q16, the joins' remedy** (raised by CS8). *Recommended:* the draw's: the row's axis word carries the direction to
    f32, and each box is grown 0.5 mm across in its vertex shader.
    - The word: the smaller component's magnitude in 29 bits, as a fraction of √½; a bit for which component is larger;
      the two signs. The larger is √(1 − s²). `packBoxes` writes it; the cull and `boxVertex` read it. It turns an axis
      by at most 1.2 × 10⁻⁷ rad, against snorm16's 2.2 × 10⁻⁵.
    - With it, every joint overlaps 0.76–1.22 mm on every axis CS8 tried, and its close-ups show 0–12 pixels on both
      GPUs (Results).
    - The records do not change (K22). The row does. A game packing with `packBoxes` sees nothing; one writing rows
      itself follows the new word.
    - **Against:** each box grown 3 mm, the row unchanged. It closes today's worst joint with 1.5 mm to spare, but the
      growth a joint needs rises with its boxes' length (2.2 × 10⁻⁵ of each half), and 3–5 mm overlaps z-fight where
      two looks meet.
    - **Against:** the layout snapping each district's axis to snorm16's grid, with the shader normalizing. Joints close,
      but format 3 would move every record by up to 2 cm at a district's edge to suit a draw.
    - **Blocks:** Y3.
    - **Decided 2026-12-17: as recommended.** The user: "yes commit it, then go with recommendations for Q16 and Q17".
17. **Q17, the pre-pass** (raised by CS9). *Recommended:* an option of `CityDraw`, off by default. When on, the draw
    lays the cull's list into the depth first, the position `@invariant`, and its colour pass compares 'equal'. No copy,
    and no second cull.
    - Off by default because it pays where facades are costly and views deep. With lamps it took 37–49 % off a frame
      inside and above the stack and 16–22 % under it. Without lamps under the decks it saved nothing on either GPU.
      Slice 2's open districts at dusk should keep their frame.
    - **Against:** always on, simpler, at about 1 ms where it saves nothing; Hi-Z, not measured, which would not touch
      the shadow cascades, the largest part left.
    - **Blocks:** Y3.
    - **Decided 2026-12-17: as recommended.** The user: "yes commit it, then go with recommendations for Q16 and Q17".

**Blocking the spikes:** Q1, Q2, Q14. Q3–Q6, Q9, Q10 and Q13 block Y1; Q7 and Q8 block Y2; Q11, Q16 and Q17 block Y3; Q12 blocks Y4.

---

## 15. The review: draft 1 to draft 2

On 2026-12-17 an independent agent reviewed draft 1. It was given the documents and the code, not the author's
reasoning. It read draft 1 against the study, slice 2's design, the district layout, the draw, the terrain, the lights
and Axion's documents, and it tested the geometry on 1.3.9's districts in scripts of its own. It reported one blocker,
seven findings to fix and seven nits. Each is answered:

| # | Finding | Draft 2 |
|---|---|---|
| 1 | **Blocker.** Under a roof nothing reached the top deck. The bases ended under it, and the only rising edge was a base's door, so the graph dropped the top deck and the roof. "Spans" was not defined | The door rule is a closed interval (§6.8, edge 3). A base joins the block slab its top touches (edge 4), so the roof is joined to every base under it. YH8 holds a roofed district |
| 2 | Dropping a hall removes its ceiling, which may be the only way to some street slabs, so one pass of draft 1's rule is not sound | Answered another way. A hall joins its own floor and ceiling (edge 6), and the bases join the slabs they touch, so every hall is reached by construction and no hall is dropped. One pass is then sound (§6.8; Q9 lists the fixed point the review proposed) |
| 3 | The roof had no clearance rule: on a slope it could bury a terrace or leave a base of no height | The roof covers only blocks it clears; any other block keeps slice 2's buildings, and no street slab meets them (§6.7, K24) |
| 4 | K22 had three holes: blocks narrower than `g`, pillars in the galleries' margin, and shared faces from different expressions | Narrow blocks are refused (§10). Pillars stay inside the block shrunk by `g/2` (§6.6). K22 is stated in the district's frame, each shared face computed once, with a 2⁻²⁰ m tolerance; overlap for cracks is the draw's only (§2, §8) |
| 5 | The text contradicted itself: courtyards were wells, but halls and roofs covered them; K24 said every lot has a base | Wells are what nothing covers, under the lowest block slab (§6.5). K24 is limited to built lots of whole blocks inside the stack. YH10 checks wells outside halls and roofs |
| 6 | The bounds were wrong at both ends: the stack's top needs the ground at the site's column (`bounds` reads ±2 columns, and a site can lie farther) and `step/2`; bases sink below slice 2's bottom bound | Both are fixed in §6.9: the top reads the ground's bound at every read district's site, and the bottom drops by `storey − curb` |
| 7 | Making the stack with the district would read heights before the caps, and break DH11 | The stack is made with the records, after the caps; `district()` stays fields-only, and `stack(D)` makes it on request (§6.2, K20, YH5) |
| 8 | K21's border case was deferred, not written: clipped ends, and an arterial's falloff wider than its gap | A crossing is decked only where whole blocks surround it (§6.3). `h⁺(s)` takes every bed and terrace that reaches the slab, clipped ends and arterials included, so no refusal is needed |
| 9 | Nit: §4's CS3 frames (3.92 / 2.31 ms) were from before the scan stage | 3.91 / 2.40 ms, from the Results and the guide |
| 10 | Nit: the reach is unchanged, but not because boxes stay in their streets | It is unchanged because a district is made whole and its grid already depends on its site (§6.9) |
| 11 | Nit: lamps need group 2, a rebase rewrites every light, and a row does not carry `Y_top` | All three are written in §8; CS8 measures the rebase |
| 12 | Nit: §1 and §7 overstated Axion's readiness | Its colliders are designed, not built; the walker's checks used 32 boxes (§1, §4, §7) |
| 13 | Nit: Q13 gave no size for the decks' code | 3–5 kB, about 45,000–47,000 B against the 44,000 B line, the line the user's (Q13) |
| 14 | Nit: YG1 sat in a phase that may not run; YH6 needs a broad phase; YP7 should sample whole triangles | YG1 is Y4's exit; YH6 sweeps along `u`; YP7 and YH7 sample every finest triangle meeting the footprint |
| 15 | Nits: unspecified points: `b − a` from the ground; an empty upper base; bridge width and a half that fails; a slab's end where the slab it meets is missing; the roof's key over a hall; bases' style and part; `nameOf`; `depth`'s fallback; `c ≥ 0`; a lot slice 2 does not build; unbuilt corners as wells; K20's grid; CS9's shadows | Each is answered where it belongs: §6.3, §6.4, §6.5, §6.6, §6.10, §2 (K20, `c > 0`), §5 (`depth` required), §8, §12 |

**Found sound by the review, and kept:**
- K19's arithmetic. The facade counts windows from a box's bottom, so sunk bases line up with every deck.
- §6.3's interior geometry: 2,154 slabs in seven districts with no overlap, every point under a full-weight core;
  merged blocks cover their dropped crossings.
- The interior clearance bound: 168,862 samples under 148 slabs, none above it.
- Halls' floors and ceilings meeting the street slabs at faces.
- The lots' `street` fields, from which the graph can be rebuilt.
- §4's facts other than the frames.
- §8's estimate of boxes a column (measured 116 streets, about 960 lots, 1,482–1,685 boxes).
- §14's blocking line.
- The lights' fixed-capacity buffers, which a facade binds once.

---

## Results

### CS8, a stack of decks (2026-12-17)

`test/spikes/city/cs8/` (its row in `test/spikes/city/README.md`):
- **`recipe.mjs`:** the city guide's ground and recipe, with towers among grid 0's square blocks, and district (0, 0),
  the downtown, on grid 1.
  - The spike's deck rule: planes every 3 storeys (11.25 m) from 0 m, slabs 1.5 m thick, 4.5 m of clearance, and 8–16
    decks a stack.
  - Three avenues in four are canyons above their lowest 0–4 decks. Halls take 8 % of whole blocks, at levels 2–4,
    with pillars every 18 m. Lamps hang every 24 m, 2 m under each slab.
- **`decks.mjs`:** a spike-grade `DeckWorld`. It makes each district's decks from slice 2's records by §6.2–§6.4 and
  §6.6:
  - the stack, decked crossings, street slabs, canyons and bridges;
  - bases (parts 128 and 129), with the massing moved up to `Y_top`;
  - halls and their pillars.

  Wells come by construction (§6.5). It works in plain f64, in one world frame.
- **`page.mjs`:**
  - `CityDraw` holds the 5 × 5 columns about the camera, with a night facade: lit undersides, storefronts on every
    deck, and fog by depth. It casts into a `ShadowSystem` (4 cascades of 2,048). `TerrainDraw` draws the ground.
  - The lamps are `LightSystem`'s clustered lights (16 × 9 × 24, 100 a cluster): each frame, the 2,048 nearest within
    600 m, each reaching 26 m.
  - Five flights over the downtown: above the stack (6 s), a descent into a canyon (30 s), along a deck (8 s), under
    the lowest deck (8 s), and through a hall (6 s).
- **`run.mjs`:** `count` runs in Node; `shots`, `measure` and `joins` run in Chrome through `drive-page`. `seams.mjs`
  and `joins.py` measure the joins.

**Counts and making** (Node, one thread, each made cold; the counts for the 25 columns about cell (0, 0), the times
for those about cells (0, 0), (1, 1) and (−1, 0)):
- **Boxes:** slice 2 alone, 49,909. With decks, 100,977: massing 49,909, bases 22,190, slabs 25,884 and pillars
  2,994. At most 5,494 in a column, at (0, 2).
- **Slice 2's records** for 25 columns: 1.0–1.6 s.
- **The decks** of the 21–23 districts they touch: 0.69–1.07 s, or 30–49 ms a district; without lamps, 0.50–0.69 s.
  - This is spike grade: the profile is string-keyed maps and garbage.
  - Packing: 63–81 ms.
- **The spike's own cost:** it reads 126–129 columns, 3.5–4.5 s, to gather each district's records whole. Y1 makes a
  stack with its district's records (§6.2), so it pays none of this.
- **The downtown:** ground 25.69 m at its site, decks 3 to 18, `Y_top` 202.5 m. Every stack starts at k = 2 or 3.
- **Lamps:** 447,386 in the 23 districts the page made, about 19,500 a district.

**The look** (1920 × 1080; the pictures are in the spike's `out/`, git-ignored):
- **Along a deck:** an undercity street, storefronts on both sides, lamps under the ceiling.
- **A canyon's floor:** bridges across it at every deck above its kept ones.
- **Under the lowest deck:** the ground's street in the decks' shade, lit by their lamps.
- **A hall:** pillars through its four levels.
- **Above the stack:** dense towers. The massing hides the decks between them.
- **No WebGPU error** in any run, on either GPU.

**Frame times.** Chrome, 1920 × 1080, each flight after 60 frames of warm-up. GPU ms p50 of the whole frame / the lit
screen pass, with L2 fixed and the lights' own loop:

| Flight | AMD iGPU (gcn-5) | GTX 1650 (turing) |
|---|---|---|
| Above the stack | 32.6 / 24.7 | 17.3 / 12.4 |
| The descent into a canyon | 22.8 / 14.3 | 12.7 / 6.8 |
| Along a deck | 25.5 / 17.2 | 13.6 / 7.8 |
| Under the lowest deck | 17.4 / 9.1 | 9.7 / 3.9 |
| Through a hall | 26.8 / 18.5 | 14.6 / 8.7 |

- **The rest of a frame:**
  - the cascades, about 7 ms (AMD) and 4.5 ms (NVIDIA), with 65,000–84,000 casters in the widest;
  - the lights' binning, 1.0–1.1 ms;
  - the draw's cull, scan and scatter, about 0.15 ms.

  The colour pass draws 17,000–31,000 boxes.
- **The main thread:** 0.55 ms (AMD) and 0.45 ms (NVIDIA) p50.
- **A cell crossing,** about 19,500 boxes: about 20 ms p50, at most 38 ms. That is the spike's decks 10–12 ms, packing
  7–23 ms, `setColumn` 1 ms, and the lamps' rebase 0.9–1.3 ms.

**The lights.** The facade reaches them, once L1 is worked round. CS8 found three things in `null-graph/lights`:
- **L1:** the lights' WGSL reads `camera.zNear` and `camera.zFar` (`src/extras/lights/LightSystem.ts:284`), as the
  materials' cameras name them.
  - The core camera, which `CityDraw` and `TerrainDraw` declare (`CAMERA_WGSL`), names them `near` and `far`. So a
    facade with the lights' logic does not compile.
  - The page renames them in the lights' WGSL.
- **L2:** the clustering kernel sizes a cluster across the screen at 1/GRID_Y of its width.
  - The line is `src/extras/lights/clusteredComputeShader.ts:140`, `yExtent * camera.aspect / f32(GRID_X)`. It should
    be `yExtent * camera.aspect * f32(GRID_Y) / f32(GRID_X)`.
  - So the side columns' clusters are tested near the middle, with spheres too small, and miss lamps that reach them.
  - In the canyon, it darkened 9–23 % of the pixels of columns 1–3 and 12–14 (of 16), by 1–3 levels of 255. That is
    little only because these lamps reach 26 m.
  - The page runs with the line fixed.
- **L3:** `getIncidentLight` finds the pixel's cluster again for every light.
  - Finding it once a pixel (the page's `once` loop) draws the same picture, with no pixel different.
  - It takes about a fifth off the lit pass (CS9's tables).
- **The rebase:** the page chooses its lamps again when the eye moves 4 m or the cell changes. At a crossing that takes
  0.9–1.3 ms for 2,048 lamps. The draw's own rebase is one uniform.

L1 belongs to Y3, since a lit facade is §8's lamps. L2 and L3 belong to the lights, outside this slice.

**Joins.** CS8 found cracks. They come from the row's axis, not from f32 positions.
- **In Node:** `seams.mjs` places every slab's corners as the draw's vertex shader does:
  - the rows in f32, from their column's corner;
  - the axis as two snorm16;
  - the column's offset from the camera's cell;
  - then `boxVertex`, term by term in f32.

  It measures every joint of a district:
  - 1,687–2,025 "ends", where two slabs meet end to end at a decked crossing;
  - 1,690–2,033 "tees", where a cross street's slab meets an avenue's side;
  - 55,861–69,083 "walls", where a slab's side meets a base's wall.
- **Why:** a box turns about its own middle.
  - Two snorm16 get an axis's length wrong by up to 2 × 10⁻⁵ and its direction by up to 2.2 × 10⁻⁵ rad.
  - The slabs are about 210 m long, 238 m at most.
  - So a joint parts by the error times the boxes' lever arms (mm; negative is an overlap):

| The district's axis | End | Tee | Wall |
|---|---|---|---|
| (1, 0), exact in snorm16 | −0.12 to 0.12 | −0.06 to 0 | −0.12 to 0.06 |
| (0.8, −0.6), the recipe's | −0.59 to −0.32 | −1.21 to −0.13 | −1.59 to 1.27; 11,822 over 0.5 |
| (315/653, 572/653), snorm16's shortest | 1.39 to 1.71 | 2.09 to 2.73 | −0.11 to 1.10 |

  The recipe's axes pack 6 × 10⁻⁶ long. So their ends and tees overlap, but their walls part.
- **On the GPU:** one deck's slabs alone, tops and undersides white, sides dark, on magenta, with reversed depth.
  - The close-ups are 1.6 m from a joint, where a pixel is about 1.4 mm.
  - On (315/653, 572/653) the joints are lines: 1,104–1,113 pixels along an end and 1,862–1,887 along a tee, on both
    GPUs alike. From 12 m they are dotted lines.
  - (1, 0) and the recipe's axis show 0–9 pixels.
- **Remedies:**

| Remedy | Joints in Node | Close-ups on the GPU |
|---|---|---|
| Each box grown 3 mm across | All overlap, 3.2–4.6 mm, on the worst axis | 0–24 pixels (AMD) |
| The shader normalizes the axis | Up to 0.40 mm open | Not drawn |
| That, and every box placed with the axis as packed | Up to 0.27 mm | 2–10 pixels (AMD) |
| The axis word to f32 ("precise", below) | Up to 0.33 mm | 0–1 pixels on the worst axis (both GPUs); 18–34 on the recipe's (AMD) |
| "Precise", and each box grown 0.5 mm across | All overlap, 0.76–1.22 mm, on every axis | 0–12 pixels (both GPUs) |

  "Precise" puts the smaller component's magnitude in 29 bits, as a fraction of √½. One bit says which component is
  larger, and two bits hold the signs. The larger component is √(1 − s²).
  - It turns an axis by at most 1.2 × 10⁻⁷ rad: 0.014 mm over 115 m.
  - What is left is the rounding of f32 positions, up to 0.33 mm, which 0.5 mm covers.
- **Depth:** with the engine's standard depth (`depth24plus`) and a near plane of 0.05 m, a slab's hidden end face
  wins the depth test along a joint seen from about 10 m.
  - Even on (1, 0) it shows as a dotted line along a tee: 262 pixels in one view from 12 m.
  - With reversed depth, 2 pixels; with a near plane of 0.5 m, 54.
  - Decks want reversed depth (1.3.6's `reversedDepth: true`).

**Decided by CS8:**
- **Q1 holds.** Decks double slice 2's boxes (49,909 to 100,977); they do not multiply them by ten. That is at most
  5,494 a column, inside §8's estimate, and 101,000 at the page's 5 × 5 columns, under CS3's 172,515.
- **Q2 holds.** One lattice; every stack starts at k = 2 or 3.
- **The caps stay.**
  - `caps.boxes`, 65,536, is 12 times the most a column held, at 16 decks.
  - `CityDraw`'s default `maxBoxes`, 262,144, is 2.6 times the page's.
- **The facade reaches the lights,** with L1 worked round. Y3 makes that so in the library.
- **Cracks:** found, 1–3 mm, from the axis's 16 bits. A fraction of a millimetre does not close them: Q16.

### CS9, inside a deck (2026-12-17)

`run.mjs measure --flight cs9` flies above the stack, along a deck and under the lowest deck, with shadow casters on.
- **`--prepass`** draws a depth pre-pass first.
  - It is a second `CityDraw` holding the same columns, with a facade that writes nothing, into a depth of its own.
  - A full-screen pass copies that into the colour pass's depth, 4 × 10⁻⁷ farther, since the colour pass compares
    'less'.
  - With it, the pictures equal the plain ones, with no pixel different, in every view.
- **`--lamps off`** draws without lamps.
- **`--loop once`** uses L3's loop.

GPU ms p50, the whole frame / the lit screen pass:

| AMD iGPU | Above the stack | In a deck | Under the decks |
|---|---|---|---|
| Lamps, the lights' loop | 32.5 / 24.7 | 25.7 / 17.3 | 17.6 / 9.1 |
| The same, pre-pass | 16.6 / 6.9 | 14.5 / 5.0 | 13.7 / 4.0 |
| No lamps | 16.9 / 8.8 | 13.8 / 5.5 | 12.0 / 3.7 |
| No lamps, pre-pass | 12.9 / 3.1 | 12.1 / 2.3 | 12.0 / 2.3 |
| Lamps, L3's loop | 27.6 / 19.7 | 22.2 / 13.8 | 15.9 / 7.5 |
| The same, pre-pass | 15.4 / 5.6 | 13.9 / 4.3 | 13.0 / 3.5 |

| GTX 1650 | Above the stack | In a deck | Under the decks |
|---|---|---|---|
| Lamps, the lights' loop | 17.4 / 12.5 | 13.6 / 7.9 | 9.7 / 3.9 |
| The same, pre-pass | 9.4 / 3.1 | 8.6 / 2.0 | 8.1 / 1.6 |
| No lamps | 9.8 / 4.7 | 8.3 / 2.4 | 7.5 / 1.6 |
| No lamps, pre-pass | 7.8 / 1.3 | 7.5 / 0.9 | 7.4 / 0.9 |
| Lamps, L3's loop | 14.8 / 9.8 | 12.0 / 6.2 | 8.9 / 3.1 |
| The same, pre-pass | 8.8 / 2.4 | 8.2 / 1.7 | 7.9 / 1.4 |

- **The pre-pass's own cost:**
  - the pre-pass, 0.7–1.3 ms on AMD and 0.3–1.2 ms on NVIDIA;
  - the copy, 0.35–0.49 ms and 0.17 ms;
  - its cull, scan and scatter, about 0.07 ms.
- **Hi-Z: not tried.** With the pre-pass, the lit pass takes 2.3–6.9 ms (AMD) and 0.9–3.1 ms (NVIDIA). The largest
  part left is the cascades (4.5–7 ms), which Hi-Z on the camera's view would not touch.

**Decided by CS9 (Q11):** the overdraw costs.
- With lamps, a pre-pass takes 37–49 % off a frame inside and above the stack, and 16–22 % under it, on both GPUs.
- Y3 adds a depth pre-pass to `CityDraw`: the cull's list laid into the depth first, the position `@invariant`, and the
  colour pass comparing 'equal', so with no copy. Its shape is Q17.

### Y1, decks (2026-12-17)

**Built:** format 3 of the district recipe (§6.11's rows).
- The lattice and the stacks; decked crossings, street slabs, canyons and bridges; bases, and the massing on `Y_top`.
- The deck graph: a slab not joined to the ground is not made. Wells by construction.
- `packBoxes` and `setColumn` take slabs.

**Byte for byte:** formats 1 and 2 give 1.3.9's bytes (DH1's 36 goldens unchanged). A format 3 recipe with no decked
grid gives format 2's at the 12 lots columns.

**The tests (§9), measured on Node 24** (the times from runs beside other suites, so rough):

| Test | Measured |
|---|---|
| YH1 | 12 decked goldens at the six sites, from 0 to the ends of i64; sites A and M each hold over 100 slabs and bases |
| YH2 | `node test/terrain-engines.mjs --suite district`: equal to the goldens, the 12 decked ones among them, in V8 (Node, Chrome, Edge; Node and Chrome also without the JIT, 323.7 s and 260.7 s). SpiderMonkey and Bun are the user's runs, pending |
| YH3 | Six columns forward and backward; again with every stack around them asked first; and split over two workers: equal bytes |
| YH4 | 37,066 slabs over 7 × 7 columns, each owned once, at its middle. 26,780 bases on their footprints, from their sunk terraces to their top decks, their massing on them. 3,411 lots of decked districts above their tops keep slice 2's buildings. `covers` against its rule at 3,600 points, half aimed at bases |
| YH5 | 47 stacks against a reference from the site's ground and a game's depth field: counts 2–10 on the hills, 12–20 on bedrock. 62,161 slabs on their planes; 48,652 bases to their tops. `district()` reads no height |
| YH6 | 1,007 decked districts over 72 random 3 × 3 columns: 1.44 M slabs and boxes; 3.97 M pairs sharing heights, every one apart in plan; 699,210 parts each on the one under it. 113 s; DH5 took 77 s in the same run |
| YH7 | h⁺ rebuilt from the records at 2,102 footprints, every one of the columns searched in seven fixtures: the valley, near ±2^17 m, the end of i64, two random places, and by the arterials. Each stands c over its h⁺, and no other district's bed or terrace, nor an arterial's, reaches one. In a window of each fixture, 291 footprints over 9.3 M f32 samples, none above its slab's h⁺ |
| YH8 | The graph rebuilt from the records, from faces and doors: 15,940 slabs in six whole districts, each joined to the ground. On the islands (buildings on patches of a game's field), the layout left 206 slabs unjoined |
| YH9 | Bounds made with no district and no height: 15,131 slabs and 51,144 boxes within them |
| YH11 | 25 recipe refusals by name, the stack's range naming its district, `caps.boxes` counting slabs, caps before any height |
| YH12 | A depth edit at one site moved its district from 2 decks to 6: its records changed in 8 columns, no other district's did, and nothing beyond the reach moved. A game's choice behaves the same |
| PK1, PK2 | A decked column's 41 slabs and 330 bases packed as §6.11's rows; a slab named by its key |

**The least c, at the extremes (YH7):**
- The fixture's planes stand 10.5 m apart. That slack hides the rounding, so YH7 compares every sample with an h⁺ of
  its own.
- Near ±2^17 m it takes c = 2⁻⁶ m on a lattice of one storey from `t + c`. There a slab's underside stands c over
  every storey, so over a terrace a slab may stand exactly c above its ground.
- Measured: slabs stand exactly 2⁻⁶ m over f32 samples at 125,000 m and at −125,000 m, and no sample passes h⁺. So
  the gate's clearance row holds at the coarsest f32 step of the range.

**Mutants:** run in full after the fixes below, each fails as it should: the district layout's 60 (23 of them Y1's,
`test/city-district-mutants.mjs`) and the draw's 46 (2 of them Y1's, `test/city-draw-mutants.mjs`).

**Making's cost and memory (CS2):** one thread, each recipe in its own process, measured beside the mutants' run, so
the times are rough. "Cold" is a fresh process, as G2's "cost, cold, one thread" (1.5 s for the hills' lots then).

| Recipe | 9 columns, cold | The JIT warm | Their records | Kept for each column far apart |
|---|---|---|---|---|
| G2's lots | 1.60 s | 1.23 s | 8,609 boxes | 16.3 MB |
| Y1's decks over them | 1.34 s | 1.29 s | 11,165 boxes, 2,445 slabs | 21.9 MB |
| G2's towers | 1.46 s | 0.96 s | 27,829 boxes | 28.9 MB |
| The towers decked 12–20 deep | 2.05 s | 1.41 s | 34,874 boxes, 7,441 slabs | 39.9 MB |

- With the JIT warm, decks cost about 5 % over the lots they stand on, and a deep stack about 47 % over its towers.
- A layout keeps about a third more for each column with decks.

**Size (Q13):**
- The city entry measures 46,516 B min+gzip: 4,324 B over G2's 42,192 B, inside Q13's estimate of 3–5 kB.
- That was over its 44,000 B line. The user set the line at 48,000 B the same day (Q13), so FH10 passes.
- An app importing `Layout` alone carries 27,822 B (27,821 B at G2) and no deck code.

**Found at the build:**
- **Two mutants survived the first run.**
  - *YH8's, a slab joined to the next along its line at a crossing not decked*, could change nothing. The two stand
    only where the four cells about the crossing between them are whole, so the crossing is decked. The check was
    dropped from the layout. The mutant moved to the join of a slab of a line of constant `v` to one of a line of
    constant `u`, where the check is not implied: at a crossing not decked both may stand, meeting at a corner alone.
  - *YH7's, slabs kept from the arterial by its half-width alone*, changed nothing YH7 looked at. YH7 checked other
    districts' beds only in the window it samples, and the decks' recipe never brings a slab near an arterial: its
    blocks keep 6 m clear of the arterial and its beds reach 8 m, so over 25 columns the margin refuses no slab.
    YH7 now checks every footprint of the columns it searches, and a fixture by the arterials. There blocks touch
    the arterial (gap 0) and beds reach 24 m: the margin refuses slabs, and with the mutant 27 more stand in the
    fixture's 3 columns (38 over 25 columns).
- **Covers' row:** the fixture's towers may now stand without a podium. A base is then wider than its first box, so
  covers' row (found at the gate) is exercised: YH4's covers check fails without it.
- **Memory:** a layout keeps every district and column it makes (slice 2's CS1 finding 4: cached per worker, never
  dropped). With decks that is about 22 MB for each column read far from the last (CS2, above).
  - YH6 makes a new layout for each trial: one layout for all its trials ran out of a 2 GB heap.
  - Bounding the cache is not Y1's work; it would be an item of its own.

### Y2, halls and the roof (2026-12-17)

**Built:** §6.11's rows for Y2, in format 3.
- A decked grid's `halls`: a block's hall, its floor and ceiling as block slabs, its pillars, and its lots' bases cut
  about it (parts 128 and 129).
- The recipe's `roof`: a block slab at the top deck over each whole block it clears. Under it no massing stands, the
  bases end under it, and the top deck's canyons are closed.
- Block slabs in the deck graph; `covers` and bounds; `packBoxes` and `setColumn` take block slabs and pillars beside
  boxes and street slabs.

**Byte for byte:** formats 1 and 2 and Y1's decks give 1.3.9's and Y1's bytes (DH1's 48 goldens unchanged). A format 3
recipe whose halls are never chosen, with `roof: false`, gives Y1's at 6 of the 12 lots columns.

**The tests (§9), measured on Node 24** in the commit check's worktree, each suite run alone:

| Test | Measured |
|---|---|
| YH1 | 24 goldens more: the open-topped halls and the roofed ones at the 12 lots columns, each layout's records finite at the end of i64. Sites A and M each hold block slabs, pillars and parts 129 in both |
| YH2 | `node test/terrain-engines.mjs --suite district`: equal to the goldens, Y2's 24 among them, in V8: Node, Chrome and Edge; Node and Chrome also without the JIT (248 s, and 268.5 s for one repetition in Chrome). SpiderMonkey and Bun are the user's runs, pending |
| YH3 | The roofed halls as the decks: six columns forward and backward, again with every stack around them asked first, and split over two workers: equal bytes. 44 s |
| YH4 | Three fixtures over 7 × 7 columns. The open-topped halls: 37,063 street slabs, 1,697 block slabs and 48,437 pillars, each owned once, at its middle; 5,433 lots' bases cut under a floor, 5,527 with a part 129, and 773 lots with no base, under a hall from their terrace to the top deck. Roofed: 4,947 block slabs; 25,600 lots with bases, none with massing. `covers` against its rule at 3,600 points in the decks and in the open-topped halls; in the halls, a third of the aimed points go to parts 129 that are their lots' only base |
| YH5 | Trantor added: 25 stacks against the reference; 35,934 slabs on their planes (370 floors, 366 ceilings and 1,456 roofs among them, each roof on its top deck); 37,339 bases on the lattice, 7,901 of them parts 129 |
| YH6 | 1,008 districts over 71 random 3 × 3 columns, the trials in turn Y1's decks, the open-topped halls and the roofed: 1.58 M records (23,957 block slabs, 313,919 pillars); 3.89 M pairs sharing heights, every one apart in plan; 474,172 parts each on the one under it, and 34,468 bases parted by a hall. 108 s |
| YH7 | Three fixtures more: the roofed valley, the roofed lattice near +2^17 m with c = 2⁻⁶ m, and the roofed valley in stacks of 2–4 decks with c = 2⁻⁶ m. 1,063 block slabs, each at least c over its block's terrace. Under 68 blocks' `F_β`, 9.34 M f32 samples, each its block's terrace bit for bit. With the least c, a floor, a hall's ceiling and a roof each stand exactly c over their terrace. 78 s |
| YH8 | The graph rebuilt from faces in seven fixtures, four of them Y2's: bases, pillars, floors, ceilings and roofs joined where they rest on one another, and doors joining bases to their streets' slabs. In 14 whole districts every slab, base and pillar is joined to the ground. Under the roofs, 2,481 street slabs of the top decks, which have no doors, are joined through the roofs. The islands under a roof: the layout left 271 slabs unjoined |
| YH9 | The roofed valley and Trantor added: their 15,652 pillars and their block slabs within the bounds. The roof lowered all 18 columns' tops against the same recipes open-topped, and raised none |
| YH10 | 802 blocks in five fixtures against a slow reference with a MurmurHash3 of its own. Their halls: 97 on the ground, 67 on a deck; of the rest, 442 not chosen, 85 not clear, 40 with no room, 41 with no room for a pillar, 30 over lots that build nothing. Each block slab's deck, middle, halves and seed; 11,198 pillars' places, heights and seeds; each base's span; the massing only where it stands. 39,858 slabs near a block checked clear of it, but its own (wells); 830 slabs of the roofed top decks beside a roofed block, each spanning that block alone, so no bridge; 14 roofs over blocks that build nothing, pruned by the graph |
| YH11 | 15 recipe refusals more by name: the roof's format and type, and each field of a hall rule. `caps.boxes` counting a column's pillars with its boxes and slabs; a hall's pillars above it refused, naming its block, before any is made |
| YH12 | Unchanged: a depth edit at one site moved its district from 2 decks to 6, its records changing in 8 columns and no other district's |
| PK1, PK2 | The roofed column's 27 block slabs and 528 pillars packed as §6.11's rows; a block slab and a pillar named by their keys |

**Mutants:** run in full on the final tests, each fails as it should. The district layout's 100: 40 of them Y2's, and 3
of Y1's moved onto Y2's code. The draw's 48, 2 of them Y2's, and slice 1's 44. One survived the first run (below).

**Making's cost and memory (CS2):** one thread, each recipe in its own process, as at Y1.

| Recipe | 9 columns, cold | The JIT warm | Their records | Kept for each column far apart |
|---|---|---|---|---|
| Y1's decks | 1.66 s | 1.04 s | 11,165 boxes, 2,445 slabs | 21.9 MB |
| The open-topped halls | 1.77 s | 0.95 s | 10,878 boxes, 2,637 slabs, 8,485 pillars | 27.1 MB |
| The roofed halls | 1.66 s | 1.00 s | 4,927 boxes, 2,960 slabs, 8,485 pillars | 22.2 MB |
| Y1's towers decked 12–20 deep | 1.85 s | 0.96 s | 34,874 boxes, 7,441 slabs | 39.9 MB |
| Trantor: those roofed, with halls | 1.73 s | 1.19 s | 13,520 boxes, 8,067 slabs, 5,762 pillars | 31.1 MB |

- Halls cost no time that the runs can tell apart. Their pillars add about a quarter to what a layout keeps for a
  column: 27.1 MB against 21.9 MB.
- Under a roof the massing goes. The roofed halls keep about what Y1's decks keep, and Trantor keeps 22 % less than the
  deep towers it roofs.

**Size (Q13):**
- The city entry measures 48,104 B min+gzip: 1,588 B over Y1's 46,516 B.
- That was 104 B over its 48,000 B line. The user raised the line to 49,000 B on 2026-12-18 (Q13), so FH10 passes.
- An app importing `Layout` alone carries 27,822 B, as at Y1, and none of the decks' or halls' code.
- `null-graph/city/draw` measures 11,282 B, under its 12,000 B line (DH10).

**Found at the build** (beside §6.11's "Found at Y2's build"):
- **One mutant survived the first run:** *YH4's, covers blind to a part 129, answering its lot's first box.* YH4
  checked `covers` in the roofed halls. There a lot keeps no massing, so its first box is its base and the base's rule
  is never needed. YH4 now checks `covers` in the open-topped halls instead. There a hall on the ground leaves a lot a
  part 129 alone over its massing, a base wider than the lot's first box. A third of the aimed points go to those (443
  in the 9 columns sampled), and the mutant fails.
- **DH1 ran out of a 2 GB heap** with its eight layouts alive at once: the pillars of Y2's two layouts took it over.
  Each of Y2's layouts is now made, read and let go in turn.
