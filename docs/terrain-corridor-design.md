# Smooth corridors and grade-limited flattens (NG-47, NG-48), with NG-46, NG-49 and NG-50: design

**Draft 2, 2026-12-11.** Asked by the user on 2026-12-11: "could you work on current latest axion-engine requests!"
That is read as this plan's item 26: Axion's NG-46 to NG-49, raised on 2026-12-10 from Orion Racer's list, and NG-50,
written up and not raised. Spikes SC0 (the smooth corridor) and GL0 (the grade limit) ran the same day on Orion Racer's
four valleys (Results). Draft 1 was written before any library code. After the user's decisions, GM1, SC1 and GL1
were built the same day (Results: the build). Nothing is committed.

| | |
|---|---|
| **Parents** | [`terrain-design.md`](./terrain-design.md): §6.5, stamps, and format 1's Corridor row ("The nearest segment wins"); §6.1, the arithmetic rule; §6.6, bounds. For NG-46, [`api/geometry.md`](./api/geometry.md):175. For NG-49, [`terrain-pieces-design.md`](./terrain-pieces-design.md) §10 and §12 |
| **Asked by** | Axion's NG-46 to NG-49 ([`null-graph-requests.md`](D:/orion-realms/axion-engine/docs/null-graph-requests.md) §20), raised in this plan as item 26 on 2026-12-10, at the user's word in an Axion session. They come from Orion Racer, a second game on Axion (`D:/orion-realms/orion-racer`): OR-2, OR-9, OR-10 and OR-12 in its `docs/axion-engine-requests.md`. NG-50 (OR-1's later part) is written up there, not raised |
| **Companion** | Axion's [`orion-racer-requests-design.md`](D:/orion-realms/axion-engine/docs/orion-racer-requests-design.md) (its C21). Orion Racer never imports null-graph: what ships here reaches it through Axion's subpaths |
| **Spike** | [`test/spikes/terrain/corridor/`](../test/spikes/terrain/corridor/): `prototype.js` (format 1's corridor, S1, S2, the grade limit); `run.mjs` (Orion Racer's measures); `smoothness.mjs`, `jumps.mjs`, `gradcheck.mjs`, `centre.mjs`, `gradekinks.mjs`, `gradesmooth.mjs` (the properties); `edge.mjs`, `cuts.mjs`, `valley.mjs`, `cost.mjs`, `where.mjs` (diagnostics); `tables.mjs` (Results) |
| **Phase** | SC0, GL0, GM1, SC1 and GL1 done (Results). Three size lines set by the user 2026-12-14 (Results: the build). **Committed for 1.3.6 on 2026-12-14** (Q10) |
| **Status** | **Decided 2026-12-11 by the user: Q1–Q10 as recommended** ("ok yes u can accept recommendations and continue"). Q10 superseded 2026-12-14: one 1.3.6 |

---

## 1. Purpose

Five requests, of different sizes:

- **NG-47 (P1), a smooth corridor.** An opt-in corridor flatten whose target height, weight and slope are continuous
  everywhere: across its segments, round its bends, and where two parts of it come near each other.
  `sampleGradient` stays the height's exact gradient. A corridor without the opt-in keeps format 1's bits.
- **NG-48 (P2), a grade limit.** An opt-in `maxGrade` on a flatten. Where the gap between the target and the ground is
  large, the falloff widens so that the shoulder is no steeper than the limit. A `maxFalloff` bounds the widening, so the
  reach stays finite. With it, `stampExtent` is exported from `null-graph/terrain`.
- **NG-46 (P1), a fix.** `DynamicGeometryManager.addMesh` uploads each view's own bytes.
- **NG-49 (P1), a question for the user.** Does Orion Racer's line pull the terrain pieces (E5 to E7) as a Nekobin line
  would?
- **NG-50 (P3), noted.** Not raised.

**The single most important pre-existing fact (NG-47).** Format 1's seam comes from the rule "the nearest segment
wins", not from how dense the points are.
- **Inner side.** Across a joint's bisector the nearest segment changes, so the target jumps by
  (γ_{j−1} + γ_j)·d·tan(θ/2). Here θ is the joint's turn, γ the two segments' grades and d the distance from the
  centre line.
- **Outer side.** In the outer wedge the target is flat, a slope step.
- **The weight's distance** creases along the inner bisector, so the shoulder's slope creases too, scaled by the gap.

Denser points shrink θ but leave the rule, and Orion Racer found more points no help. A continuous target must blend
segments.

**The second fact (NG-47).** No rule that reads "the cross-section through this point" can be continuous inside a bend
tighter than the reach.
- A polyline's cross-sections cross each other about a bend radius R inside the bend.
- Red-rock's tightest hairpin has R ≈ 19 m, against a reach (half-width plus falloff) of 28.5 m.
- Past R, a method that follows the cross-section must jump. S2 stops following cross-sections there (§2.3).

**NG-48's fact.** A smoothstep of height Δ (the gap) over a fixed falloff f has a steepest grade of 1.5·Δ/f, with no
bound as Δ grows. Red-rock's road cuts up to 66 m into its canyon walls under a 15 m falloff, and caldera's up to 75 m
under 14 m (Results).

**NG-46's fact.** `writeBuffer(buffer, offset, view.buffer)` uploads the buffer from its start, whatever the view's
`byteOffset`. Four more faults of the same method, and an index format a caller needs but cannot read, were found
beside it (§7).

---

## 2. Formal definition

### 2.1 Symbols

| Symbol | Meaning |
|---|---|
| p_0 … p_K | The corridor's points: K ≥ 1 segments. Each p has x and z (metres, anchor frame) and y (the target height) |
| e_k, ℓ_k, u_k | Segment k's vector p_{k+1} − p_k in x and z; its length; its unit direction |
| γ_k | Its grade, (p_{k+1}.y − p_k.y)/ℓ_k |
| r, f | Half the width; the falloff |
| t_k(P) | P's parameter on segment k's line, ((P − p_k)·e_k)/ℓ_k², unclamped. t̂_k = clamp(t_k, 0, 1) |
| D_k(P) | The distance to segment k, \|P − (p_k + t̂_k·e_k)\|: format 1's |
| Y_k(P) | Segment k's line height, p_k.y + t_k(P)·(p_{k+1}.y − p_k.y): unclamped, affine in P |
| a_j, b_j | Joint j's bisector direction, normalize(u_{j−1} + u_j); its strip's half-length, β·min(ℓ_{j−1}, ℓ_j)/2 |
| λ_j(P) | S((s_j + b_j)/(2b_j)), with s_j = (P − p_j)·a_j: 0 before joint j's strip, 1 past it |
| S(x) | The clamped smoothstep: 0 for x ≤ 0, x²(3 − 2x) on (0, 1), 1 for x ≥ 1 |
| c, η | The gate's band and its smoothing length, metres (§2.2) |
| ε_k(P) | √(D_k² + η²): the distance, made smooth on the segment itself |
| G(x) | The gate's step: 1 for x ≤ 0, S(1 − x/c) on (0, c), 0 for x ≥ c |
| τ | The fallback's threshold, 1/2 |
| W(D) | Format 1's weight: 1 for D ≤ r, S(1 − (D − r)/f) on (r, r + f), 0 beyond |

**Loops.** A smooth corridor whose last point equals its first (x, z and y) is closed. Joint 0 is then joint K, and
joins segment K − 1 to segment 0 (Q3).

**Ends.** An open corridor has two virtual segments, −1 before p_0 and K after p_K.
- **Height:** each takes its end's, Y_{−1} = p_0.y and Y_K = p_K.y.
- **Distance:** each takes its end segment's, D_{−1} = D_0 and D_K = D_{K−1}.
- **Strips:** joints 0 and K are its end strips, with a_0 = u_0, a_K = u_{K−1}, b_0 = β·ℓ_0/2 and b_K = β·ℓ_{K−1}/2.
- **No joint beyond them:** none lies before −1 (its λ is 1) or after K (its λ is 0).

### 2.2 The smooth corridor (S2)

For each segment k (real, and at an open corridor's ends virtual):

- **membership** μ_k = λ_k·(1 − λ_{k+1}): 1 between its joints' strips, a smoothstep across each;
- **gate** g_k = Π_{m≠k} G(ε_k − ε_m): 1 for the nearest segment, 0 for any segment c farther than another. It is a
  product, so it is symmetric and C1, and no minimum is taken;
- **fallback** σ = Σ_k g_k·μ_k, and N = S(1 − σ/τ), which is 0 where σ ≥ τ;
- **partition** ρ_k = g_k·(μ_k + N), φ_k = ρ_k / Σ_m ρ_m.

Then:
- **the target** T = Σ_k φ_k·Y_k;
- **the weight's distance** D = Σ_k φ_k·D_k, and the weight w = W(D);
- **the flatten**, format 1's: h′ = h + (T − h)·w, and ∇h′ = ∇h + (∇T − ∇h)·w + (T − h)·∇w (`terrain-design.md`'s
  Q17).

**Constants (Q4).**
- β = 1 and τ = 1/2.
- c = min((r + f)/4, 4r/5) and η = c/8. They come from the stamp's own size, so a corridor scaled by s gives the same
  ground scaled by s.
- The cap at 4r/5 is for P2. At a point on the centre line, every segment the gates admit lies within
  √(c² + 2cη) = √1.25·c ≤ 0.9r of it. On Orion Racer's roads the cap does not bind (7.1 m against 10.8 m).
- A smooth corridor needs width > 0.

**Order.** Sums and products run over the segments in index order, with the virtual −1 before 0 and K after K − 1. A
segment whose gate is 0 adds nothing, so a per-box list that leaves it out changes no bit (§5.3).

### 2.3 What each part is for

- **The strips (μ, S1's)** blend a joint's two segments across ±b about its bisector. Mid-segment one segment alone
  counts, and T is its line, as in format 1.
  - Strips alone (S1) need a window of segments about the nearest one.
  - The window's edges jump where strips cross, inside bends tighter than the reach: up to 1.45 m on red-rock (Results).
- **The gates (g)** replace the window. A segment counts only where it lies within c of the nearest, in ε.
  - That keeps a hairpin's other arm off this arm's road. The other arm lies inside its own strip too.
  - Where two parts of the corridor are about equally near, both count, and the target crosses from one to the other
    over a band about c wide. Format 1 has a cliff there.
- **The fallback (N)** covers points that no gated segment's strip claims (σ small). Those lie past the crossing of
  strips, inside bends tighter than the reach. There it adds distance-weighted blending, so the sum never falls to 0:
  Σρ ≥ σ + N ≥ 0.478 (the nearest segment's gate is 1).
- **ε rather than D** keeps the gates smooth on the centre line, where D has a kink.
- **D = Σφ·D_k, rather than format 1's min:**
  - The min creases on every inner bisector. The blend is C1, and never below the min (P3).
  - A first form blended the distance by a narrow gate of its own, with no membership, and was dropped (Results).
    - Mid-segment it let in each neighbour's larger distance: 20 m off the centre line it raised D by 0.49 m.
    - The largest slope steps along the road's edges grew from S1's 0.8–5.1 % to 6.5–17 % (red-rock, caldera).

### 2.4 Properties

Each is tested (§10).

- **P1, continuity.** T and w are continuous everywhere in the plane, for every valid smooth corridor: each part is
  continuous, and Σρ ≥ 0.478.
- **P2, smoothness.** T is C1 everywhere. D is C1 everywhere except on the centre line, where each segment's distance
  has its kink; w = W(D) is C1 everywhere, because w = 1 all round the centre line.
  - At a point on the centre line, ε is η for the segment through it, so a segment the gates admit has ε < η + c, that
    is D < √(c² + 2cη) = √1.25·c ≤ 0.9r. D is a mean of such distances, so D < r and w = 1.
  - Measured: D ≤ 0.31r on the centre lines of 320 synthetic corridors, with turns up to 175° (Results).
  - So the flattened height and its slope are continuous wherever the height before the stamp is.
- **P3, reach.** D ≥ min_k D_k, so w = 0 wherever format 1's w is. The stamp's extent is format 1's.
- **P4, joints.** On the centre line at an interior joint p_j (any joint of a loop), T = p_j.y.
  - It holds when the neighbouring joints turn by at most 120°, and no other part of the corridor lies within c.
  - Then only segments j − 1 and j have membership at p_j, their memberships sum to 1, and N = 0.
  - Measured: exact, to the bit, at every joint of the synthetic set with turns up to 120°.
- **P5, mid-segment.** Where segment k is the only segment that both passes the gates and has membership, T = Y_k and
  D = D_k: format 1's target, slope and distance. That is mid-segment, between its joints' strips, when no other part of
  the corridor comes within c.
- **P6, ends.** An open corridor's target is p_0.y past its start's strip and p_K.y past its end's. Across each end's
  strip it eases from the line to flat.
- **P7, bounds.** Where w > 0, T lies within [min y − O, max y + O], with O = (r + f + c + η)·max_k \|γ_k\|.
- **P8, any tile.** A sample's bits are the same from every tile, with §5.3's per-box segment lists.
- **P9, slope.** `sampleGradient` returns S2's analytic gradient, and it agrees with central differences.
- **P10, format 1 unchanged.** A corridor without `smooth` gives format 1's bits, and EH1's goldens are unchanged.

**Not promised:**
- **Crossings.** Where the corridor comes back within c of itself, its parts blend. A road over a road is two stamps,
  or a piece (NG-49).
- **Inside bends tighter than the reach.** Past the crossing of the bend's cross-sections, the target is a
  distance-weighted blend of the bend's segments.
  - It is continuous and smooth, but no longer a cross-section of the road.
  - It lies off the road, beyond R on the bend's inner side.
- **The road's flat edge.** Within a joint's strip, D exceeds the true distance, so w dips below 1 just inside r.
  - The dip is quadratic: w ≥ 1 − 3((D − min D_k)/f)².
  - Along the road's edges (±13.5 m) the ground moved from format 1's by at most 6 cm on red-rock and 9 cm on caldera,
    the same as S1's, mostly through the target (Results).
- **The centre line's profile.** Within a strip, T bends from one grade to the next. It leaves the polyline by at most
  about 0.087·b·|γ_j − γ_{j−1}|: millimetres on Orion Racer's roads.

### 2.5 The grade limit (NG-48)

**Inputs.** `maxGrade` G (a rise over run, > 0) and `maxFalloff` F (metres, > f), on a flatten. At each sample the gap
is Δ = T − h, h being the height so far.

**The falloff:**
- **The need:** f_h(Δ) = √(f² + (1.5·Δ/G)²). This is G-hyp, smooth in Δ and equal to f at Δ = 0.
- **The cap, by a C1 knee:** f′ = f_h where f_h ≤ F − κ; F − (F + κ − f_h)²/(4κ) on (F − κ, F + κ); F beyond. Here
  κ = (F − f)/4.
- **The weight:** w = W(D), with f′ in place of f.

**Its slope.** ∇w = W_D·∇D + W_f·(df′/dΔ)·(∇T − ∇h).
- W_f = ∂W/∂f′ = S′(t)·(D − r)/f′².
- df′/dΔ = (df′/df_h)·(1.5/G)²·Δ/f_h.

**Its reach** is the shape's plus F:
- a disc's radius + F;
- a rectangle's circumcircle + F;
- a corridor's r + F;
- an image's rectangle + F.

The height still lies between h and T, so bounds (§6.6) widen only in the columns the longer reach touches.

**Properties:**
- **G1.** f′ is C1 in Δ, so the height and its slope stay continuous.
- **G2.** Where f_h < F − κ, on level ground under the shoulder, the shoulder's steepest grade is 1.5·|Δ|/f_h ≤ G.
  On sloping ground it is approximate (Results).
- **G3.** The reach is the shape's plus F, and `stampExtent` says so.

---

## 3. NG-47: options

| | Option | For | Against |
|---|---|---|---|
| A | **A smooth curve through the points, its height at the true nearest point** (Axion's first example) | The road becomes a curve, not a polyline | No closed form with §6.1's operations for the nearest point on a cubic, so a fixed count of iterations. It still jumps inside bends tighter than the reach and between arms, where the nearest point jumps. The most cost |
| B | **S1: adjacent segments blended by strips, in a window about the nearest segment** (Axion's second example) | The road's own cross-section wherever one exists; cheap | The window's edges jump where strips cross, inside bends tighter than the reach. Even a window that walks until its edges are flat jumps 1.45 m on red-rock's hairpin, 25 m off the centre line, against format 1's 6.5 cm; and salt-flats' weight jumps (Results) |
| C | **Distance weights alone** (S2 with μ ≡ 1, ends by long virtual segments) | Continuous by construction | A joint's blend is c long whatever its segments' lengths, so long segments get short vertical curves. Ends need a treatment of their own |
| **D** | **S2: S1's strips, gated by distance, with a fallback** (recommended) | Continuous and C1 everywhere, measured on all four valleys. S1's numbers on and beside the road. No window | About 3.5 times format 1's corridor cost in the prototype: 0.45–0.6 µs more per sample near a road, against 19–23 µs for the rest of the sample (Results). **Corrected when built:** a tile's sample costs about 0.8 µs, not 19–23, so a finest tile in a road's reach costs about 1.5 times a plain one's (Results: the build). Three constants |

---

## 4. The data: how both enter format 1

### 4.1 The fields

```ts
    | { readonly kind: 'corridor'; readonly points: readonly { readonly x: number; readonly z: number; readonly y: number }[];
        readonly width: number;
        /** NG-47: the target, weight and slope blend the segments near each point (§2.2), continuous everywhere.
         *  Default false: format 1's nearest segment. A smooth corridor whose last point equals its first is a loop. */
        readonly smooth?: boolean }

export interface Stamp {
    // … format 1's fields …
    /** NG-48, flatten only: the steepest shoulder (rise over run, > 0) that the falloff widens to keep. Needs maxFalloff. */
    readonly maxGrade?: number;
    /** NG-48: the widest the falloff grows, metres, > falloff. Needs maxGrade. The reach is the shape's plus this. */
    readonly maxFalloff?: number;
}
```

### 4.2 Validation (`checkStamp`)

- **`smooth`:**
  - a boolean, on a corridor only;
  - width > 0;
  - every joint's bisector defined: |u_{j−1} + u_j| ≥ 2^−10, a turn below about 179.9°.
- **`maxGrade` and `maxFalloff`:**
  - both or neither, on a flatten only (Q6);
  - `maxGrade` finite and > 0, `maxFalloff` finite and > `falloff`;
  - the reach with `maxFalloff` within 2^20 m of the anchor's origin, as today's rule.
- **Unknown keys (Q3):** a stamp or shape with a key format 1 does not know is refused. A later field then fails
  loudly here, rather than being ignored.

### 4.3 The format version (Q3)

**Recommended: `TERRAIN_FORMAT` stays 1.**
- Every existing stamp evaluates as before (P10). The new fields only add data.
- **The risk:** a library older than this one ignores `smooth` and `maxGrade`, and gives format 1's ground for them,
  silently.
  - A game that uses them requires the release that has them.
  - Orion Racer gets them through Axion's pinned dependency.

**The other answers:**
- **Bump to 2.** The number then says "this library knows smooth corridors", but every cache identity changes for data
  that did not.
- **A new shape kind and a new op.** An older library refuses them, loudly. The price is a second corridor kind, and no
  natural op for a grade limit.

---

## 5. NG-47: mechanisms

### 5.1 `ground.ts`

- **`weighAt`'s corridor branch:** `smooth` takes S2's path, and today's path stays untouched beside it.
  - It returns [w, T, ∂w/∂x, ∂w/∂z, ∂T/∂x, ∂T/∂z] as now, with S2's analytic gradients.
  - The prototype's are in `test/spikes/terrain/corridor/prototype.js`.
- **Per stamp, once:** u_k, ℓ_k, a_j, b_j, the loop flag, c and η. They are cached by the stamp object, which is
  immutable.
- **The slope through the stamp:** format 1's formula unchanged, fed S2's ∇T and ∇w.
- **Beyond the reach** (min D_k > r + f, or r + F with a grade limit), w = 0 whatever the blend, by P3. Every caller
  skips a weight of 0, so the blend is skipped. Exact, and it halves the cost across a road's tiles (added when built;
  Results: the build).

### 5.2 `validate.ts`

- **`checkStamp`:** §4.2.
- **`stampExtent`:** unchanged for smooth corridors (P3). With `maxFalloff`, F replaces f.

### 5.3 Culling (`stampsForBox`)

**The margin.** A corridor's segment list for a box keeps every segment within reach + c + η of it, not within the reach
alone. At a point within the reach, a segment that can be gated in lies that near (ε_k < min ε + c).

**The joints** need only the points, by index, so the list is enough for the λ.

**P8 follows.** At every sample where w can be non-zero, the list's candidates are all segments' candidates, summed in
the same order.

**Checked.** The spike gave each sample the list for its 64 m tile, at 20,000 samples per valley: 0 differences.

### 5.4 Bounds (`bounds.ts`)

A smooth corridor's flatten widens [min y, max y] by O (P7).
- **Red-rock:** O = (13.5 + 15 + 7.1 + 0.9)·0.032 ≈ 1.2 m. Caldera's is 2.1 m, at a steepest grade of 6.1 %.
- **The largest overshoot measured:** 5.5 mm, on caldera (Results). O is loose but safe, and costs only a little
  culling in the columns beside the road.
- **With `maxFalloff`:** F replaces f in O.

### 5.5 The export

`stampExtent` from `null-graph/terrain`: NG-48's second ask. Axion's `extentOf` copy then goes.

---

## 6. NG-48: options

| | Falloff | For | Against |
|---|---|---|---|
| G-max | max(f, 1.5·\|Δ\|/G), capped at F: Orion Racer's sketch | Exactly format 1 where the gap is small | Kinks where 1.5·\|Δ\|/G = f, and at F. Each creases the slope by up to 8/9·\|∇Δ\|: 44 % where the gap changes by 0.5 m per metre. Measured: 8.9 % where it changes by 0.1 m per metre (Results) |
| **G-hyp** | √(f² + (1.5·Δ/G)²), capped at F by a C1 knee (recommended) | C1 in the gap, measured across every kink. Gentler than G-max at the 99th percentile on red-rock's and caldera's shoulders (Results) | Differs a little from format 1 wherever Δ ≠ 0 (an opt-in, so allowed). With a hard cap instead of the knee it creases at the cap (Results) |
| Batter | A cone: the shoulder's slope fixed | An engineer's batter | Does not bound the transition's grade, and a cap makes steps |

**The crease, worked.**
- At G-max's lower kink |Δ| = G·f/1.5.
- The weight's derivative by the falloff is W_f = 6u²(1 − u)/f, with u = (D − r)/f. It reaches 8/(9f), at u = 2/3.
- The falloff's derivative by the gap jumps by 1.5/G.
- So the height's slope jumps by up to Δ·W_f·(1.5/G)·|∇Δ| = 8/9·|∇Δ|.
- The cap's kink gives the same, and so does G-hyp's with a hard cap: 8/9·(1 − f²/F²)·|∇Δ|. The knee removes both.

**What the limit costs.** Holding a grade means cutting further into whatever stands beside the road.
- On red-rock, G-hyp at 0.35 and 100 m lowers the ground 28.5 m from the centre line by up to 63 m, and 40 m off by up
  to 68 m.
- On caldera, by up to 73 m and 83 m (Results).

That is what OR-10 asks for, but it changes a valley's look, and the game should see it before adopting it.

**What it buys.** Red-rock's shoulder grades from 9 to 32 m off the centre line fall from p50 62 %, p99 228 % and
max 657 % to 13 %, 37 % and 147 %.
- The max stays above G where the cap binds, and where the ground beside the shoulder is itself steep.
- G2 holds on level ground only.

---

## 7. NG-46: the upload

**The fix.** `addMesh` passes each typed array itself to `writeBuffer`, which then reads the view's own bytes. No copy of
the mesh's data.

**Found beside it**, in the same method (Q8):
- **The index format is private.** It is `'uint32'` when maxVertices > 65,535, else `'uint16'`, and a caller must repeat
  that rule to bind the buffer. Made `public readonly indexFormat`.
- **A mismatched index array is read at the other width.** A uint16 manager given a Uint32Array uploads 4-byte indices
  as pairs of 2-byte ones. Refused, with a `TypeError` naming both.
- **A vertex array whose length is not a multiple of the stride** gives a fractional vertex count. Refused, with a
  `RangeError`.
- **uint16 meshes with an odd index count break `writeBuffer`'s 4-byte rule.**
  - Either the size is 2 × odd, or every later mesh's offset is.
  - The write fails validation, and the mesh draws garbage.
  - Fixed by allocating index room in even counts, so every mesh's offset is a multiple of 4.
  - An odd count's first count − 1 indices are written from the view, by element count. The last goes up with a 0
    beside it, in a 4-byte write of its own; that slot is never counted.
- **A failed index allocation leaks the vertex room** just taken. It is freed before the error is rethrown.

Axion's C21.1a copies such views until this ships, and then drops the copy.

---

## 8. NG-49: the question

**What Orion Racer wants:**
- roads that cross over and under themselves;
- tunnels and caves;
- overhangs, loops and tubes;
- floating islands joined by bridges.

**What the pieces design says.** Each phase is built "only when a Nekobin line pulls it", after its spike (S14a–c).

**Recommended: yes.** A second game's line pulls the pieces as a Nekobin line would, in the order Axion's own side
allows:
1. no null-graph work before Axion's C12 has its composed query (Q15) and a triangle-mesh collider (Q16), after its D61;
2. then S14b and E6: footprints and placed pieces serve bridges, arches, overhangs and loops. A road over itself needs a
   bridge, because a smooth corridor cannot be two heights at one spot (§2.4);
3. then S14a and E5: tunnels and caves;
4. S14c and E7 last: islands;
5. before each phase starts, the pieces design's Q11–Q16 answered.

---

## 9. NG-50: noted

`resolveDiscContacts`' CPU mirror uses `Math.cos` and `Math.sin` (`tieBreak`), and `Math.hypot` (the clamp). When a game
pulls disc against disc, the fix is small:
- **the pair's direction** from the circle's rational map of the hash: ((1 − t²), 2t)/(1 + t²), with t from the hash in
  [−1, 1], exact in +, −, × and ÷;
- **the clamp** by `Math.sqrt(x * x + z * z)`.

It is not designed further until it is raised.

---

## 10. Tests

Each test is seen failing before its code.

| ID | Checks | How |
|---|---|---|
| SC1 | P1, P2: continuous and C1, by halving the step. A jump's largest step stays as the spacing halves; a slope's halves | Straight lines in x and z through fixtures, at 2 cm and 1 cm. Fixtures: a hairpin tighter than the reach; two arms nearer than twice the reach; an open corridor's ends; a loop's seam. Steps of T, w and their gradients: ratio ≥ 1.8 |
| SC2 | P3: reach | Random samples: D ≥ min D_k, and w = 0 wherever format 1's w is |
| SC3 | P4, P5, P6 | Exact: joints' heights, mid-segment lines, the ends' flat |
| SC4 | P7: bounds | The fixtures' targets within O; `columnBounds` encloses every sample |
| SC5 | P8: any tile | EH7 extended to smooth fixtures: samples on tile edges give the same bits from each side and from every box |
| SC6 | P9: slope | Analytic against central differences (the prototype: ≤ 4.3e-10 on four valleys) |
| SC7 | P10: format 1 unchanged | EH1's goldens, unchanged |
| SC8 | Smooth goldens | EH1 gains them, and EH2 runs them in four engines |
| SC9 | EH9 | The scan passes: no forbidden names |
| SC10 | Validation | Each refusal of §4.2, with its message |
| GL1 | G1: f′ is C1 | Step halving across the knee and across the gap |
| GL2 | G2 on level ground | The steepest shoulder grade ≤ G |
| GL3 | G3 and the export | `stampExtent` with F; the tile cull keeps a stamp only F reaches |
| GM1 | NG-46 | Unit, with a fake device recording writes: views at offsets upload their own bytes; uint16 padding; the refusals; the leak |
| GM2 | NG-46 on a GPU | Dawn, adapter named: two meshes as views into one buffer, read back. Seen failing first on today's code |

---

## 11. Errors

**New refusals, as built** (SC10 checks each):
- `Stamp 40: smooth 1 is not a boolean.`
- `Stamp 40: smooth applies to corridors only.`
- `Stamp 40: a smooth corridor needs a width > 0.`
- `Stamp 40: corridor points 12, 13 and 14 turn back on themselves; a smooth corridor's joints turn by less than 179.9°.`
  A loop's seam is checked too, as points K − 1, 0 and 1.
- `Stamp 40: maxGrade needs maxFalloff.` (and the reverse)
- `Stamp 40: maxGrade applies to flatten only, not 'raise'.`
- `Stamp 40: maxGrade 0 is not a finite number > 0.`
- `Stamp 40: maxFalloff Infinity is not a finite number.`
- `Stamp 40: maxFalloff 10 is not above the falloff, 15.`
- `Stamp 40: key 'maxgrade' is not part of format 1.` (Q3)
- `Stamp 40: key 'smoth' of its corridor shape is not part of format 1.` (Q3)
- `DynamicGeometryManager.addMesh('car-3'): its indices are a Uint32Array, but this manager's index format is uint16 (maxVertices ≤ 65,535).`
- `DynamicGeometryManager.addMesh('car-3'): its vertices hold 1,001 floats, not a multiple of the stride, 6.`

---

## 12. Touchpoints and build order

| Phase | Builds | Exit | Size |
|---|---|---|---|
| GM1 | NG-46: the fix and §7's checks. `api/geometry.md` documents the manager | GM1, GM2 seen failing, then passing | Hours |
| SC1 | NG-47: `ground.ts`, `validate.ts`, `bounds.ts`, the cull's margin. `api/terrain.md` and the agent guide | SC1–SC10; EH1, EH2, EH7, EH9 | 1–2 days |
| GL1 | NG-48 and the export | GL1–GL3; EH1, EH7 | Half a day |

**Releases (Q10).**
- Recommended: NG-46 with Hi-Z's fix in 1.3.7, and NG-47 with NG-48 in 1.3.8.
- 1.3.6 is item 25's, and waits on the user.

**Not touched.** The city module's own corridors (another thread). It builds corridor flattens and may adopt `smooth`
later. Its import of `stampExtent` from `../terrain/validate` is unaffected.

---

## 13. Where this refines Axion's ask

- **NG-47.** Axion offered two examples.
  - The second, adjacent targets blended by a smooth weight, is S1. It is continuous on the road but not inside tight
    bends, so S2 adds gates and a fallback.
  - The weight's distance is blended too. Otherwise the slope would still crease in the shoulders, where OR-9's 8.5 m
    lines and OR-10's table live.
- **NG-48.** The sketch is G-max. G-hyp with a C1 knee keeps the slope continuous ("stays continuous", the ask says),
  and the knee keeps the cap from creasing it.
- **Beyond the ask.** Orion Racer's valley floors are format-1 corridors too (stamp 1 of three valleys, 116 m wide),
  and their seams reach 2.6 m (Results). `smooth` serves them as well; that is Orion Racer's choice.
- **NG-46.** The fix as asked, with the four faults and the private index format found beside it (§7).
- **NG-49.** Answered by a recommendation (§8); the user decides.

---

## 14. Open questions

1. **Q1, NG-47's mechanism.** S2, strips gated by distance with a fallback, rather than S1 (a window) or a curve with
   nearest points. *Recommended.* **Decided 2026-12-11: as recommended.**
2. **Q2, its form.** `smooth: true` on the corridor shape, rather than a shape kind of its own. *Recommended.* **Decided 2026-12-11: as recommended.**
3. **Q3, the format and loops.**
   - `TERRAIN_FORMAT` stays 1.
   - `checkStamp` refuses unknown keys from this release.
   - A smooth corridor whose last point equals its first is a loop, with no `closed` flag.

   *Recommended.* **Decided 2026-12-11: as recommended.**
4. **Q4, the constants.** c = min((r + f)/4, 4r/5) and η = c/8, from the stamp's size, rather than fixed metres
   (8 m and 1 m). *Recommended.* **Decided 2026-12-11: as recommended.**
5. **Q5, NG-48's falloff.** G-hyp with a C1 knee at the cap, rather than Orion Racer's G-max. *Recommended.* **Decided 2026-12-11: as recommended.**
6. **Q6, NG-48's scope.** Flatten only, rather than `set` too; `maxGrade` and `maxFalloff` both or neither.
   *Recommended.* **Decided 2026-12-11: as recommended.**
7. **Q7, the export.** `stampExtent` from `null-graph/terrain`. *Recommended.* **Decided 2026-12-11: as recommended.**
8. **Q8, NG-46.** The fix with §7's checks, rather than the fix alone. *Recommended.* **Decided 2026-12-11: as recommended.**
9. **Q9, NG-49.** A second game's line pulls E5–E7 as a Nekobin line would, in §8's order: after Axion's C12, E6
   first. *Recommended.* **Decided 2026-12-11 by the user: as recommended.**
10. **Q10, releases.** NG-46 with Hi-Z's fix in 1.3.7; NG-47 and NG-48 in 1.3.8. *Recommended.* **Decided 2026-12-11: as recommended.**
    **Superseded 2026-12-14 by the user:** NG-46, NG-47 and NG-48 in one 1.3.6, with every other item built:
    "prepare for v1.3.6 release so tessel and others could consume".

---

## Results

### SC0: the smooth corridor (2026-12-11)

**Setup.**
- **The roads:** Orion Racer's four valleys, read from its checkout. Each road is stamp 40, a corridor flatten 27 m
  wide, with a falloff of 15 m (red-rock, salt-flats) or 14 m (caldera, sakura). Each is a loop: its last point repeats
  its first.
- **The prototype** (`prototype.js`) is plain JavaScript in doubles, not the library. Its format-1 corridor equals the
  library's at 1,500 random samples per valley, heights and slopes to the bit.
- **The variants:**
  - **Today** is format 1.
  - **S1** blends by strips in a window of two segments each side of the nearest; **walk** widens the window until the
    strips at its edges are flat.
  - **S2** is §2.2 with fixed constants (c = 8 m, η = 1 m); **S2, relative** uses §2.2's rule (c = 7.1 m on red-rock
    and salt-flats, 6.9 m on caldera and sakura).
  - **S2, gate** is the dropped first form (§2.3).
- **What is measured:** the terrain alone, without the game's lifts. Node 24.12, this laptop.

**The roads.**

| Valley | Points | Segments | Turn p50 / max | Tightest radius | Reach | Steepest grade | Deepest cut / fill |
|---|---|---|---|---|---|---|---|
| red-rock | 221 | 12.1–12.4 m | 2.9° / 35.7° | 18.8 m | 28.5 m | 3.2 % | 66 m / 16 m |
| caldera | 241 | 12.5–12.6 m | 2.1° / 18.9° | 37.6 m | 27.5 m | 6.1 % | 75 m / 16.5 m |
| sakura | 241 | 12.3 m | 1.8° / 12.1° | 58.1 m | 27.5 m | 5.3 % | 6.5 m / 1.3 m |
| salt-flats | 221 | 14.9–15.4 m | 1.1° / 35.2° | 23.6 m | 28.5 m | 0 % | 0 m / 0.25 m |

**Continuity and smoothness (`smoothness.mjs`, SC1's method).**
- **Method:** straight lines in x and in z through a box about a stretch of track, sampled at h = 2 cm and h/2 = 1 cm.
- **Each entry:** the largest step between neighbouring samples at h/2, and in brackets its ratio to the largest at h.
  - A continuous quantity's steps halve with the spacing (ratio 2); a jump's stay (ratio 1).
  - For the analytic gradients, ratio 2 means C1, and ratio 1 a crease.
- **The flattened height's slope** is estimated as w·|Δ∇T| + |T − h0|·|Δ∇w|.

| Stretch | Variant | Target T | ∇T | ∇w | The height's slope |
|---|---|---|---|---|---|
| red-rock, the hairpin (2,370–2,460 m), lines every 1 m | today | 0.395 m (1) | 0.0109 (1) | 0.0949 (1.01) | 1.46 (1.01) |
| | walk | 0.199 m (1) | 0.0313 (1) | 0.0434 (1) | 0.664 (1) |
| | S2 | 0.0009 m (2) | 0.0006 (2) | 0.0005 (2) | 0.0072 (2) |
| | S2, relative | 0.0010 m (2) | 0.0008 (2) | 0.0005 (2) | 0.0073 (2) |
| red-rock, 1,130–1,175 m, every 1 m | today | 0.27 m (1) | 0.0238 (1) | 0.0393 (1) | 0.611 (1) |
| | walk | 0.0015 m (1.23) | 0.0083 (1.05) | 0.0003 (2) | 0.0046 (2) |
| | S2, relative | 0.0009 m (2) | 0.0003 (2) | 0.0003 (2) | 0.0044 (2) |
| red-rock, the whole lap, every 8 m | today | 0.344 m (1) | 0.0316 (1) | 0.0601 (1) | 0.923 (1) |
| | walk | 0.147 m (1) | 0.030 (1) | 0.0382 (1) | 0.581 (1) |
| | S2, relative | 0.0009 m (2) | 0.0006 (2) | 0.0004 (2) | 0.0176 (2) |
| caldera, the whole lap, every 8 m | today | 0.346 m (1) | 0.0609 (1) | 0.0298 (1) | 0.154 (1) |
| | walk, S2, S2 relative | ≤ 0.001 m (2) | ≤ 0.0002 (2) | 0.0003 (2) | 0.0192 (2) |
| sakura, the whole lap, every 8 m | today | 0.224 m (1) | 0.0531 (1) | 0.0211 (1) | 0.0531 (1) |
| | walk, S2, S2 relative | 0.0006 m (2) | 0.0001 (2) | 0.0003 (2) | 0.0020 (2) |
| salt-flats, the whole lap, every 8 m | today | 0 (a flat road) | 0 | 0.0604 (1) | 0.0151 (1) |
| | walk | 0 | 0 | 0.0117 (0.99) | 0.0029 (0.99) |
| | S2, relative | 0 | 0 | 0.0003 (2) | 0.0001 (2) |

- **Every S2 form is continuous and C1 on every stretch.** That covers S2, S2 relative, the bands 4 m and 15 m, and the
  dropped gate. Every ratio is 2, except band 4's ∇T at 1.99.
- **Format 1** jumps and creases everywhere.
- **Walk** jumps on red-rock, and its weight jumps on salt-flats.

**Height jumps on red-rock (`jumps.mjs`).** On lines a fixed distance off the centre line, the largest step of the
flattened height beyond the terrain's own, in cm, at steps of 1 cm and then 0.5 cm. A jump stays as the step halves; a
slope halves.

| Offset | Today | Walk | S2 | S2, relative |
|---|---|---|---|---|
| 8.5 m | 5.17 → 5.18 | 0.03 → 0.01 | 0.03 → 0.01 | 0.03 → 0.01 |
| −13.5 m | 12.12 → 12.12 | 0.11 → 0.06 | 0.11 → 0.06 | 0.11 → 0.06 |
| 20 m | 7.62 → 7.68 | 25.24 → 25.21 | 0.36 → 0.18 | 0.36 → 0.18 |
| −20 m | 11.46 → 11.42 | 0.65 → 0.33 | 0.65 → 0.33 | 0.65 → 0.33 |
| 25 m | 6.51 → 6.35 | 145.43 → 145.45 | 0.44 → 0.22 | 0.45 → 0.23 |

**OR-9's measure (`run.mjs`).**
- **Method:** on lines a fixed distance off the centre line, sampled every 5 cm of track, the change of slope across
  ±0.5 m, as Orion Racer's `road-profile.mjs` measures it.
- **Each entry:** the largest over the lap, in %: on the centre line with the 99th percentile in brackets, elsewhere
  left / right (offsets + left, − right).
- **The road's edge** is at ±13.5 m.

| Red-rock | Today | S1 | Walk | S2 | S2, relative | S2, gate (dropped) |
|---|---|---|---|---|---|---|
| 0 | 0.56 (0.12) | 0.07 (0.04) | 0.07 (0.04) | 0.07 (0.04) | 0.07 (0.05) | 0.07 (0.04) |
| ±8.5 m | 17.68 / 21.24 | 0.19 / 0.14 | 0.19 / 0.14 | 0.19 / 0.14 | 0.19 / 0.14 | 0.19 / 0.14 |
| ±11 m | 29.52 / 30.82 | 0.25 / 0.19 | 0.25 / 0.19 | 0.25 / 0.19 | 0.25 / 0.19 | 0.25 / 0.19 |
| ±13.5 m | 50.74 / 43.13 | 3.16 / 5.10 | 3.16 / 5.10 | 3.16 / 5.10 | 3.16 / 5.10 | 13.79 / 12.57 |
| ±20 m | 276.3 / 126.4 | 261.1 / 118.3 | 261.1 / 118.3 | 262.5 / 118.4 | 262.7 / 118.4 | 266.8 / 122.2 |
| Metres over 1 %, ±13.5 m | 132.6 / 118.2 | 3.6 / 4.2 | 3.6 / 4.2 | 3.6 / 4.2 | 3.6 / 4.2 | 173.8 / 236.2 |
| Most moved from today, within ±11 m | | 0.049 m | 0.049 m | 0.049 m | 0.049 m | 0.049 m |
| … at ±13.5 m | | 0.04 / 0.06 m | 0.04 / 0.06 m | 0.04 / 0.06 m | 0.04 / 0.06 m | 0.18 / 0.23 m |
| … at ±20 m | | 1.01 / 0.64 m | 1.03 / 0.64 m | 0.87 / 0.60 m | 0.85 / 0.60 m | 0.74 / 2.56 m |

| Caldera | Today | S1 | S2 | S2, relative | S2, gate (dropped) |
|---|---|---|---|---|---|
| 0 | 0.67 (0.18) | 0.09 (0.05) | 0.09 (0.06) | 0.09 (0.06) | 0.09 (0.06) |
| ±8.5 m | 28.84 / 6.51 | 0.11 / 0.25 | 0.13 / 0.24 | 0.14 / 0.24 | 0.13 / 0.24 |
| ±11 m | 40.60 / 8.62 | 0.14 / 0.33 | 0.12 / 0.33 | 0.12 / 0.33 | 0.12 / 0.33 |
| ±13.5 m | 54.59 / 10.96 | 0.83 / 2.43 | 0.83 / 2.43 | 0.83 / 2.43 | 6.49 / 17.05 |
| ±20 m | 105.2 / 31.3 | 82.8 / 31.6 | 82.6 / 31.7 | 82.6 / 31.7 | 88.2 / 87.3 |
| Most moved, within ±11 m | | 0.073 m | 0.073 m | 0.073 m | 0.073 m |
| … at ±13.5 m | | 0.09 / 0.04 m | 0.09 / 0.04 m | 0.09 / 0.04 m | 0.10 / 0.26 m |
| … at ±20 m | | 0.08 / 0.15 m | 0.08 / 0.15 m | 0.08 / 0.15 m | 0.78 / 3.21 m |

- **Sakura:** today 12.09 / 15.93 % at ±8.5 m and 20.60 / 27.90 % at ±13.5 m; S2 0.16 / 0.14 % and 0.32 / 0.23 %.
  The ground moves at most 4.4 cm within ±11 m.
- **Salt-flats:** a flat road, so every variant is near 0 on it. The edge's largest steps are 0.03 / 0.15 % for both.
- **On and beside the road S2 equals S1**, and removes format 1's seams: from 6–55 % to 0.1–5 %.
- **At ±20 m the slope steps stay large for every variant**, format 1's included. Those are the canyon walls under the
  falloff, which is NG-48's matter (GL0).
- **The dropped gate form** is worse along the road's edge and moves the shoulders by metres; the edge diagnostic
  (`edge.mjs`) traced that to its distance (§2.3).

**Fine lines.** At ±8.5 m, sampled every 1 cm, the largest change of slope per cm:
- red-rock: today 8.68 / 10.52 %, S2 0.0007 / 0.0002 %;
- caldera: today 14.27 / 2.98 %, S2 0.0003 / 0.0002 %;
- sakura: today 5.82 / 7.86 %, S2 0.0001 / 0.0001 %.

At 20 m and 25 m off, S2's largest changes are 14–140 % per cm, as large as format 1's. They halve with the step (the
jumps above): steep shoulder slopes where the line crosses the falloff in a bend, not jumps.

**The other properties.**

| Check | Result |
|---|---|
| P9: S2's analytic gradient against central differences (h = 10⁻⁵ m), 2,000 random points within the reach (`gradcheck.mjs`) | T ≤ 2.3e-9, w ≤ 4.5e-9, for every S2 form on four valleys |
| P9: the flattened height's slope against central differences, 3,000 points (`run.mjs`) | ≤ 4.3e-10 on four valleys |
| P8: each of 20,000 samples given only the segments that can reach its 64 m tile (margin reach + c + η) | Bits equal on all 20,000, four valleys |
| P7: the target beyond the points' heights, where w > 0 | 2 mm (red-rock), 5.5 mm (caldera), 1 mm (sakura), 0 (salt-flats). The bound O is 1.2 m and 2.1 m |
| P2, P4: 320 synthetic corridors, one joint or two, turns 0.5–175°, segments 6–100 m, (r, f) from (1 m, 2 m) to (13.5 m, 15 m) and (6 m, 40 m) (`centre.mjs`) | On the centre line D ≤ 0.31·r (≤ 0.39·c), so w = 1 throughout. At every joint with turns ≤ 120°, T = p_j.y to the bit. At 175° folds, where the corridor comes back within c of itself, up to 0.72 m off |
| Loops: S2 run as an open corridor | A seam where the lap starts: red-rock's edge 8.32 % against 3.16 %, sakura's road 0.35 % against 0.07 % |
| The constants: bands 4 m and 15 m; β = 1/2 | All C1. At ±13.5 m, both bands equal S2; band 4's ∇T steps are 3 times larger. β = 1/2 is worse on the road: 0.68 % against 0.19 % at 8.5 m |

**Cost (`cost.mjs`, quiet: one process, best of 5 rounds over 20,000 samples within 28 m of the centre line).**

| Valley | Today | S2 | S2, relative | Segments per tile list (today, S2) | The rest of the sample |
|---|---|---|---|---|---|
| red-rock | 0.23 µs | 0.82 µs | 0.85 µs | 11.3, 13.2 | 23.2 µs |
| caldera | 0.22 µs | 0.75 µs | 0.76 µs | 10.9, 12.5 | 23.2 µs |
| sakura | 0.22 µs | 0.77 µs | 0.78 µs | 10.9, 12.7 | 20.5 µs |
| salt-flats | 0.20 µs | 0.66 µs | 0.67 µs | 9.1, 10.5 | 19.5 µs |

- Each sample is given its 64 m tile's segment list, as the library's cull gives it.
- "The rest of the sample" is the library's `sampleHeight` with the valley's other stamps.
- Every lap's segments, without lists: today 2.6–2.9 µs, S2 2.8–3.0 µs.
- **So S2 adds 0.45–0.6 µs to a sample near a road, about 2–3 %.**

**Found beside the road: the valley floors' seams (`valley.mjs`).**
- Three of the four valleys lay their floor with stamp 1, a format-1 corridor 116 m wide with a falloff of 112–122 m,
  under the road. Salt-flats has none.
- Its seams are format 1's, at a larger scale. Along its joints' bisectors, on the noise beneath it, the flattened
  height jumps by up to:
  - 2.6 m on red-rock (44 of 75 joints over 10 cm);
  - 1.7 m on caldera (53 of 83);
  - 2.0 m on sakura (51 of 83).
- **The largest,** at red-rock's joint 35, 90 m off its centre line, is where the floor's far parts are equally near.
  There the nearest segment changes from 35 to 29, and the target from 86.9 m to 90.1 m.
- **In the finished ground** beside caldera's deepest road cut, the step is 3.25 m across 2.5 mm. It goes when stamp 1
  is left out.
- A smooth corridor serves the floors as it serves the roads.

### GL0: the grade limit (2026-12-11)

**Setup.**
- **OR-10's measure (`run.mjs`):** every 2 m of track, on both sides from 9 to 32 m off the centre line, the grade over
  each 0.5 m. Each entry is p50 / p99 / max, in %.
- **The falloff** is computed per sample from the gap to the ground beneath (§2.5), in three forms: G-max (Orion
  Racer's sketch), G-hyp with a hard cap, and G-hyp with §2.5's knee.
- **The base** is S2. On format 1's corridor the same forms land within 1 point of these.

| Form (G, F) | Red-rock | Caldera | Sakura |
|---|---|---|---|
| No limit, format 1 | 62.4 / 228 / 657 | 7.1 / 196 / 789 | 3.5 / 14.0 / 75 |
| No limit, S2 | 62.5 / 228 / 657 | 7.1 / 197 / 789 | 3.5 / 14.0 / 75 |
| G-max (0.35, 60 m) | 15.3 / 68.1 / 182 | 7.1 / 66.1 / 222 | 3.5 / 14.0 / 69 |
| G-hyp, knee (0.35, 60 m) | 15.5 / 63.3 / 182 | 7.5 / 55.3 / 222 | 4.0 / 12.6 / 60 |
| G-max (0.35, 100 m) | 13.3 / 43.2 / 168 | 7.1 / 50.3 / 145 | 3.5 / 14.0 / 69 |
| G-hyp, knee (0.35, 100 m) | 12.7 / 36.6 / 147 | 7.5 / 43.3 / 145 | 4.0 / 12.6 / 60 |
| G-max (0.5, 60 m) | 25.8 / 75.7 / 182 | 7.1 / 75.1 / 222 | 3.5 / 14.0 / 72 |
| G-hyp, knee (0.5, 60 m) | 23.4 / 67.7 / 182 | 7.7 / 62.5 / 222 | 3.6 / 13.2 / 65 |

Salt-flats: 1.0 / 2.5 / 2.5–2.6 for every form.

**How far the ground moves.** The largest change from format 1's ground, with G-hyp and the knee on S2, at 20 / 28.5 /
40 / 60 m off the centre line (negative: lower).

| (G, F) | Red-rock | Caldera | Sakura |
|---|---|---|---|
| (0.35, 60 m) | −19.8 / −56.4 / −47.9 / +12.9 m | −26.0 / −65.4 / −58.7 / −17.5 m | −0.9 / −4.1 / −6.8 / −3.3 m |
| (0.35, 100 m) | −20.9 / −62.8 / −67.5 / −50.5 m | −27.3 / −72.9 / −82.7 / −75.1 m | −0.9 / −4.1 / −7.1 / −13.8 m |
| (0.5, 60 m) | −19.8 / −56.4 / −47.9 / +11.9 m | −26.0 / −65.4 / −58.7 / −17.5 m | −0.6 / −2.6 / −3.7 / −3.3 m |

S2 alone moves it by at most 0.84 m at those distances.

**G1, measured (`gradekinks.mjs`).**
- **Where the kinks are crossed:** a level, straight road on a plane that rises along it at a slope s, so the gap crosses
  every kink along lines parallel to the road.
- **The lines** run from 14 to 72 m off the centre line, at steps of 2 cm and 1 cm.
- **Each entry:** the largest slope change per 2 cm step, and its ratio to that at 1 cm (2: C1; 1: a crease).

| (s, G, F) | G-max | G-hyp, hard cap | G-hyp, knee |
|---|---|---|---|
| (0.1, 0.35, 60 m) | 0.089 (1) | 0.065 (1.4) | 0.0001 (2) |
| (0.3, 0.35, 60 m) | 0.22 (1.25) | 0.19 (1.46) | 0.001 (2) |
| (0.1, 0.35, 100 m) | 0.088 (1) | 0.0001 (2): its cap lies beyond the lines | 0.0001 (2) |
| (0.1, 0.5, 60 m) | 0.088 (1) | 0.080 (1.05) | 0.0001 (2) |

- **G-max's crease** at s = 0.1 is 0.0888: §6's 8/9·|∇Δ| = 0.0889.
- **The knee** is C1 in every case.
- **On red-rock's and caldera's deepest cuts (`gradesmooth.mjs`)**, on the ground without the valley floor, every form
  is C1 (ratio 2).
  - There the gap exceeds the cap's across the whole shoulder, so no kink is crossed.
  - The limit lowers the shoulder's curvature there: on red-rock at (0.35, 100 m), the largest slope change per 2 cm
    falls from 0.092 to 0.004.

**Findings.**
- **The limit does what OR-10 asks where the gaps are large.** With G-hyp and the knee at (0.35, 100 m), red-rock's p99
  falls from 228 % to 37 %, and caldera's from 197 % to 43 %.
- **G-hyp is gentler than G-max at the 99th percentile** in every setting, on both:
  - red-rock: 63 against 68 %, 37 against 43 %, 68 against 76 %;
  - caldera: 55 against 66 %, 43 against 50 %, 62 against 75 %.
- **Its cost is a slightly wider falloff for small gaps:** sakura's p50 rises from 3.5 % to 4.0 %.
- **The knee costs nothing measurable:** within 0.5 points of the hard cap on every percentile.
- **The max stays at 145–222 % where the cap binds.** Red-rock's 66 m cut would need a falloff of
  1.5 × 66 ÷ 0.35 = 283 m.
- **The price is the ground itself:** tens of metres lower beside the deep cuts.
- **Not measured:** GL0 measured heights. The slope's added term (§2.5) is checked when built, by GL1 and P9's method.

### GM1, SC1 and GL1: the build (2026-12-11)

**Built** after the user's decisions (Q1–Q10 as recommended). Nothing is committed.
- **NG-46, `DynamicGeometryManager`:**
  - `addMesh` passes each view to `writeBuffer` with its own element range, so a view at an offset uploads its own
    bytes.
  - It pads an odd `uint16` count to 4 bytes.
  - It refuses indices of the wrong width and vertices that are not whole vertices, by name (§11).
  - When the index allocation fails, it frees the vertex room it took.
  - `indexFormat` is public and read-only. [`api/geometry.md`](./api/geometry.md) documents the manager.
- **NG-47:**
  - `corridor.ts` holds S2, with the relative rule and Q4's constants.
  - `weighAt` has a branch for it; format 1's paths keep their operations.
  - The cull's margin is c + η, the bounds widen by O, and `checkStamp` applies §4.2.
- **NG-48:**
  - The grade limit's tail in `weighAt`: G-hyp with the knee, and ∇w's term through the gap.
  - The reach with `maxFalloff`, in `stampExtent` and the cull, and the checks.
  - `stampExtent` is exported.
- **One addition to §5.1:** a point beyond the reach skips the blend. It is exact: the goldens, the tests and the
  prototype's bits are unchanged by it.
- **The city** carries all of it: it samples the ground through the same functions.
- **Docs:** [`api/terrain.md`](./api/terrain.md) and the agent guide.

**Tests (§10).** `test/terrain-corridor.test.mjs` (in `test:terrain`), `test/geometry-dynamic.test.mjs` (in
`test:geometry`), and GM2 as the GPU suites' `geometry`.

| ID | Result |
|---|---|
| GM1 | 9 checks, with a fake device that keeps bytes. All 9 failed on the code before the fix, each for its reason; all pass |
| GM2 | Dawn, on "amd gcn-5 D3D12 driver version 31.0.12002.1002". Before the fix, the uint16 manager's upload threw (a size not a multiple of 4), and the uint32 one drew 7 vertices wrong and 2 stray pixels. After: 6 of 6, no WebGPU error |
| SC1 | 30 lines through a hairpin, a loop's seam, an open corridor's start and peak, and a zigzag; flatten and raise. The smallest ratio of steps, 2 cm to 1 cm: 1.98. Format 1 jumps on 10 of the lines |
| SC2 | 9,000 points, 2,992 of them beyond format 1's reach: never above format 1's weight, and 0 wherever format 1's is 0 |
| SC3 | 20 joints at their heights, to the bit. 2,000 mid-segment points equal format 1's heights and slopes, to the bit, on the noise. 200 points past an open end are flat at its height |
| SC4 | 53,868 samples within `columnBounds`. On flat ground the open corridor's highest sample is 48.34 m, beside its 48 m peak |
| SC5 | 11,895 samples, from 14 tiles at levels 0–5 (some in columns at 2^40 m) and a tile under one arm of a U: each equals its point evaluation, to the bit |
| SC6 | 5,600 gradients, smooth and graded, against central differences (h = 10⁻⁵): within 4.8 × 10⁻⁸ |
| SC7 | EH1's format 1 goldens unchanged |
| SC8 | EH1's smooth golden: the smooth fixtures' tiles, point heights, slopes and column bounds, by sha256. The goldens' diff only adds it. EH2: equal in node, node-jitless, chrome, chrome-jitless, edge, sm, sm-interp, bun and bun-nojit; Firefox is not installed here |
| SC9 | EH9 passes |
| SC10 | Every refusal, by its message. `smooth: false` is format 1's, to the bit |
| GL1 | A level road across a plane rising 0.1 m a metre, in windows about the knee's two edges, Orion Racer's kink and Δ = 0: the smallest ratio 2.00. The limit moves 17 of the 18 lines |
| GL2 | Level ground: the steepest shoulder is 0.344, against `maxGrade` 0.35 (1.875 without the limit), and reaches 49.6 m |
| GL3 | `stampExtent` with `maxFalloff`. A tile only `maxFalloff` reaches keeps the stamp, to its samples' bits |

**Seen failing.**
- **On the committed code** (a build of it, given by `NG_TERRAIN_DIST`): 6 of the 10 fail, SC1, SC4, SC10, GL1, GL2
  and GL3.
- **SC2, SC3, SC5 and SC6** check properties format 1 already has, which a smooth corridor must keep. Each was seen
  failing on a mutant instead ([`mutants.mjs`](../test/spikes/terrain/corridor/mutants.mjs)):

| Mutant | Fails |
|---|---|
| No c + η margin in the cull | SC5, SC6 |
| No overshoot O in the bounds | SC4 |
| The segment list reaches the falloff, not `maxFalloff` | SC6, GL2, the golden |
| A hard cap in place of the knee | GL1, the golden |
| ∇w without the gap's term | SC6, the golden |
| No fallback N | The golden: its zigzag, whose 163° joints are where N moves the ground, by up to 4.4 cm |
| D from the unclamped line | SC1, SC2, the golden |
| The virtual ends sloped | SC3, SC6, the golden |
| The shortcut 2 m inside the reach | SC1, SC3, SC6, the golden |

- **The order:** SC1's library code was written before its tests, against §10. The two checks above stand in for it.

**The port against the prototype ([`port.mjs`](../test/spikes/terrain/corridor/port.mjs)).**
- **Bits:** 6,000 points on each of seven corridors (four roads, three valley floors), on a flat base. No height and no
  gradient differs.
- **Cost:** 0.86 µs a call, against the prototype's 0.79 µs, on `cost.mjs`'s samples and lists.

**Cost, corrected ([`libcost.mjs`](../test/spikes/terrain/corridor/libcost.mjs)).** Orion Racer's recipe, whose finest
tiles are 32 m; quiet, best of 5.

| Valley | The road's tiles: plain / the road smooth | Under the road: plain / the road and the floor smooth | A point within 28 m: plain / the road smooth |
|---|---|---|---|
| Red-rock (358 tiles) | 3.87 / 5.50 ms (+42 %) | 4.14 / 11.15 ms (+169 %) | 26.03 / 27.62 µs |
| Caldera (385) | 3.09 / 4.63 ms (+50 %) | 3.27 / 10.23 ms (+213 %) | 25.83 / 27.48 µs |
| Sakura (366) | 2.90 / 4.33 ms (+50 %) | 2.98 / 9.65 ms (+224 %) | 22.95 / 24.58 µs |
| Salt-flats (436) | 2.15 / 3.49 ms (+62 %) | 2.35 / 4.88 ms (+107 %), the road alone | 21.70 / 22.90 µs |

- **§3 was wrong about the cost.** It set S2's 0.45–0.6 µs against `sampleHeight`'s 19–23 µs a point. A tile's sample
  costs about 0.8 µs, so S2 roughly doubles what a tile pays where it reaches.
- **The shortcut halves that.** Without it, the road's tiles cost 2.2–2.4 times a plain road's (+115 to +143 %). Over
  half of red-rock's road calls (55 %) lie beyond the reach, in tiles beside the road.
- **Within the reach every call blends several segments.** Red-rock's road blends 3 or 4: its segments average 12.4 m,
  against c = 7.1 m. Its floor blends 4 to 7 (c = 44 m). One segment alone never occurs on these tiles, so a fast path
  for it would not pay.
- **A point costs 5–7 % more,** 1.2–1.7 µs.

**Sizes (EH10, FH10), min+gzip.**

| Bundle | Before | Now | Its line |
|---|---|---|---|
| Generation alone | 7,563 B | 10,338 B | 8,000 B; 10,750 B since 2026-12-14 |
| `null-graph/terrain`, whole | 13,210 B | 15,963 B | 14,200 B; 16,600 B since 2026-12-14 |
| `null-graph/city` | 33,841 B: today's city with HEAD's terrain, from the sources | 36,678 B | 35,000 B; 38,000 B since 2026-12-14 |
| `null-graph/terrain/draw` | 12,042 B | 12,042 B | 12,250 B |

- **Where the bytes went,** minified, in generation: `corridor.ts` 3.7 KB; `validate.ts` 1.6 KB more (the checks and
  their messages); `ground.ts` 0.9 KB more; `bounds.ts` 0.3 KB more.
- **The lines are the user's.** The build exceeded three of them. **Set by the user 2026-12-14, about 4 % over these
  sizes:** generation 10,750 B, the whole entry 16,600 B, `null-graph/city` 38,000 B.
