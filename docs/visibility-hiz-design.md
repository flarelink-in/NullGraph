# Hi-Z occlusion that never culls what is visible: design

**Draft 1, 2026-12-06.** Written at the user's word, "ok you can make design", after the study of webgpu-virtual-mesh
found that the visibility system's Hi-Z pyramid samples the wrong place. It is also the investigation that the district
design's Q10 decided the same day: "`hiZMipCount` fixed in the next patch release, with the over-culling investigated
there" ([`city-district-design.md`](./city-district-design.md) §14, Q10). The spikes HS0 and HS1 ran the same day
(Results). The user then decided Q1–Q4 as recommended, the same day: "yes proceed with recommendations for q1-q4 and
start H1". H1 was built that day (Results).

| | |
|---|---|
| **Parent** | [`visibility-design.md`](./visibility-design.md) §5 (the pyramid) and §6.4 (the test), which this corrects (§13) |
| **Asked by** | The user, 2026-12-06; the district design's Q10, from its spike CS3 (its Results: Hi-Z's picture differs from the frustum's on 38 % of pixels, "cause not found") |
| **Companion** | [`shadows-atlas-design.md`](./shadows-atlas-design.md) §7.2: the atlas remap, and the light-view pyramid, which §9 finds unwired |
| **Phase** | H0: this design and its spikes. H1–H3 in §12 |
| **Status** | **Decided 2026-12-06:** Q1–Q4, as recommended (§14). **H1 built 2026-12-06** (Results): its checks and mutants pass on three hosts; its timing waits for a quiet machine. **H1 committed for 1.3.6 on 2026-12-14** (Q2). H2 next |

---

## 1. Purpose

**What it does.** The Hi-Z test of `null-graph/visibility` culls only what last frame's depth hides. That holds at any
size of depth source, under perspective and orthographic cameras, and both in the whole view and in a sub-rectangle of
the depth (`hizRect`). The pyramid allocates at every size.

**The single most important pre-existing fact.** The pyramid's level 0 has the depth's own size, but its kernel reads
the depth at twice the texel's coordinate:
- `HiZPyramid.ts:56–62` makes level 0 `width × height`;
- `visibilityShaders.ts:233` reads `let s = dst * 2u;` for level 0, as for every other level.

So every texel holds the depth near twice its own place, and the right and bottom halves of every level repeat the
depth's last column and row. The test maps a footprint by each level's own size, so it reads the depth from about twice
the footprint's position. In HS0 a wall covers the right half of a 256 × 256 view. Hi-Z culls all 33 spheres standing in
the open just left of the centre, on the AMD iGPU and on the GTX 1650 alike.

**The faults.** F1 is the one above:

| | Fault | Where | Effect | Evidence |
|---|---|---|---|---|
| F1 | Level 0 has the depth's size, and its kernel reads the depth at 2× | `HiZPyramid.ts:56–62`; `visibilityShaders.ts:233` | Reads the depth from about twice the footprint's position | HS0, both GPUs: 33 open spheres culled. HS1: 60–81 % of visible objects culled, at eight sizes |
| F2 | `hiZMipCount` is `⌈log2 max(w, h)⌉ + 1` | `cullMath.ts:218–220` | One level more than WebGPU allows whenever the larger side is not a power of two (1920, 1366, 1280, 2560, 3840 …). The texture is refused, and the submit holding the culls is invalid, with every pass in it | HS0 at 1920 × 1080: "Texture mip level count (12) exceeds the maximum (11)", 47 WebGPU errors, nothing drawn. CS3 |
| F3 | Odd sides floor on the way down: a level's last row or column is dropped | the 2 × 2 kernel; parent §5.1 | A dropped column lowers the stored max, which culls **more**. §5.1 says the opposite | HS1: with F1 and F2 fixed alone (A1), 2.4–12.9 % of visible objects are still culled wherever a side is not a power of two |
| F4 | The footprint is the centre ± r, at the centre's depth | `visibilityShaders.ts:165–174` | Exact for an orthographic camera. Under perspective it is too narrow by sec θ on each axis, 29 % at the side edges of a 16 : 9 view at 60° vertical, and too narrow even on the axis for a large or near sphere | HS1: every one of 7,500 perspective spheres had surface points outside it, by up to 91 % of the footprint. No GPU test yet, because F1 masks it (V12) |
| F5 | The atlas remap is computed and never used | `visibilityShaders.ts:179–180` against `:192–193` | A draw whose `hizRect` is not the identity samples the wrong rectangle | Reading; `handoff.md`'s known suspect |
| F6 | The shadows' light-view occlusion reads the camera's pyramid | `ShadowSystem.ts:256–258, :732, :897`; `VisibilitySystem.ts:364` | `lightViewOcclusion: true` culls casters against the camera's depth through the light's camera, or throws a TypeError when the visibility system has no Hi-Z. The atlas pyramid is built each frame and never read | Reading (§9) |

**Q10's one-line change is not enough by itself.** Fixing F2 alone lets the pyramid allocate at 1080p, and it then
over-culls there just as HS0 shows at 256 × 256 (F1). So H1 fixes F2 along with the pyramid that F2 sizes.

**CS3's "cause not found", found.** CS3 ruled out odd sizes by rendering at 2048 × 1024, and still saw 28 % of pixels
differ. Both sides are powers of two there, so F2 and F3 vanish, but F1 reads at 2× at every size.

**Who it touches.**
- **No consumer** turns Hi-Z on, as of 2026-12-06: not the site, Axion, Nekobin or the portfolio. CS3 turned it on and
  found F2 and the over-culling.
- **The docs advertise it:** the README (line 78), [`api/visibility.md`](./api/visibility.md) §7, and
  [`api/shadows.md`](./api/shadows.md), whose example sets `lightViewOcclusion: true`.
- **All three culls** share the faulty test: the instance tier, the meshlet tier and meshlet instances.
- **`test/visibility-gpu` V3 passes** because its wall fills the view. Every texel holds the wall, so a pyramid that
  reads the wrong place still answers right.

**Non-goals.**
- **Two-phase culling** (the parent's §9): still reserved, and it still throws.
- **A finer test:** 16 taps at a lower level, as virtual-mesh's `isOccludedByHiZ` does. It culls more; deferred (§12).
- **A build of several levels per dispatch** in workgroup memory (virtual-mesh's `reduce_mip4`): deferred.
- **Reversed Z and multisampled depth sources:** not supported today (§4), and not here.
- **Wiring the light-view occlusion (F6):** that needs a design of its own (§9). This one makes it fail loud.
- **Whether Hi-Z pays for the city:** CS3's question, re-measured after H2.

**Principles.** "Conservative has a direction" ([`design-principles.md`](./design-principles.md) §3). For visibility the
safe direction is to draw something hidden. Every choice below reads at least the depth that a footprint touches, and
none culls on a guess. The rest follows §1 (verify against the tree, cite the line), §13 (tests pinned to numbers,
watched failing, the inverted case caught) and §13.1 (a CPU mirror pinned by invariants).

---

## 2. Formal definition

| Symbol | Is |
|---|---|
| `W × H` | The depth source, in pixels. Pixel `(i, j)` covers the square `[i/W, (i+1)/W) × [j/H, (j+1)/H)` of the view's uv |
| `D(i, j)` | Its depth, in standard Z: 0 near, 1 far, cleared to 1, drawn with `depthCompare: 'less'` (`VisibilitySystem.ts:317`) |
| `S` | An object's bounding sphere: centre `c`, radius `r`, wholly beyond the near plane. A sphere that crosses the near plane is drawn (`visibilityShaders.ts:163`) |
| `Φ(S)` | Its true footprint: the projection of `S` into the view's uv |
| `Φ̂(S)` | The footprint the test computes |
| `ẑ(S)` | The depth of `S`'s nearest point. For both kinds of projection here, NDC depth depends only on view z, so this is the point nearest along the view axis (`:189–190`) |
| `P(X)` | The pixels whose squares meet the set `X` |
| `data(t)` | The pixels whose depths texel `t` holds the max of |
| `reg(t)` | The uv rectangle the test's mapping sends to texel `t` |
| `T(S)`, `occ(S)` | The texels the test reads, and the max over them |
| `R(S)` | The test's verdict, "occluded": `occ(S) > 0` and `ẑ(S) > occ(S)` |
| `M(S)` | The truth: the max of `D` over `P(Φ(S))` |

**The invariant.** `R(S) ⇒ ẑ(S) > M(S)`, for every sphere, every frame and every size.
- **Why it suffices:**
  - Every fragment of a mesh inside `S` falls at a pixel centre in `Φ(S)`.
  - Its depth is at least `ẑ(S)`, which is greater than `M(S)`, which is at least `D` at that pixel.
  - So `less` rejects it, and leaving `S` out changes no pixel.
- **Ties:** equal depths do not pass `less`, and the test is strict.

**Testable properties** (§10 numbers the tests):

| # | Property | Guards |
|---|---|---|
| P1 | **Allocation:** at every `W × H ≥ 1`, the pyramid has no more levels than WebGPU allows for its own size | F2 |
| P2 | **Data:** at every level, `data(t) ⊇ P(reg(t))` | F1, F3 |
| P3 | **Taps:** the union of `reg(t)` over `T(S)` covers `Φ̂(S)`, clamped to the view, in the arithmetic the shader uses | The level choice |
| P4 | **Footprint:** `Φ̂(S) ⊇ Φ(S)`, under perspective (with the projection's off-centre terms) and under orthographic projections | F4 |
| P5 | **Remap:** a draw into the rectangle `hizRect` of the depth reads texels of that rectangle, plus coarse neighbours, which only raise `occ` | F5 |
| P6 | **No history:** a zero pyramid culls nothing, in frame 0 and in the frame after every resize | Kept: V3a |
| P7 | **Pictures:** at steady state, a static scene drawn with Hi-Z is the frustum-only picture, byte for byte | All of them, end to end (Q10's test) |
| P8 | **Not vacuous:** an object behind a wall that covers its whole footprint is culled | A test that never culls passes P1–P7 |

P2, P3 and P4 give the invariant: `P(Φ̂) ⊇ P(Φ)`, and every touched pixel lies in the data of some tapped texel.

**No epsilon.** Fragments exist only at pixel centres, half a pixel inside the squares that `P` counts. The test's f32
mapping errs by under 10⁻³ px at 8,192 px, so it cannot move a fragment's pixel out of the data it reads. P3 is checked
in the arithmetic actually used (§8, step 4), so it needs no margin either.

---

## 3. Architecture

The frame is unchanged: `engine.render([...vis.getComputeStages(), scenePass])`. The pyramid's stages come first
(`VisibilitySystem.ts:546`), then the culls, then the draws.

```
 last frame's depth, W × H (texture_depth_2d)
        │  level 0: each texel the max over every depth pixel it touches       §6, a new kernel
        ▼
 pyramid level 0: Pw × Ph, powers of two, texels near square (1024 × 512 at 1080p)
        │  levels 1 … n: 2 × 2 max; halving a power of two drops nothing       today's kernel
        ▼
 levels 1 … n, down to 1 × 1
        │
        ▼  per sphere: exact footprint (§7) → clamped to the view → hizRect remap → level in
           level-0 texels, gap-checked (§8) → 4 corner taps → occ → culled iff occ > 0 and ẑ > occ
```

---

## 4. Integration facts

Verified against the tree on 2026-12-06.

| Fact | Where |
|---|---|
| Level 0 is `width × height`, with `hiZMipCount` levels. Its usage is `TEXTURE_BINDING` and `STORAGE_BINDING`, without `COPY_SRC` | `HiZPyramid.ts:49–62` |
| One compute stage per level: level 0 reads the depth, level L reads level L − 1. Two pipelines, compiled once and shared (1.3.1) | `HiZPyramid.ts:36–37, :65–87` |
| Both kernels read their source at `dst * 2u`, clamped, and store the max of four | `visibilityShaders.ts:216–245` (`:233`) |
| `hiZMipCount = ⌈log2 max(w, h)⌉ + 1`; `hiZMipSize` floors `w / 2^L`; `hiZLevelForFootprint = ⌈log2 size⌉`, clamped. All three are public (`export *`) | `cullMath.ts:212–226`; `visibility/index.ts:2` |
| WebGPU allows `⌊log2 max(w, h)⌋ + 1` levels for a 2D texture (the spec's maximum mipLevel count) | Dawn, in HS0: "Texture mip level count (12) exceeds the maximum (11) for its size" |
| The test, in order: near-plane guard, footprint, remap, level, nearest depth, taps, no-history guard, comparison | `visibilityShaders.ts:159–203` |
| Its callers: the instance cull, the meshlet cull, the meshlet-instance cull. One fix serves all three | `:322`, `:469`, `:553` |
| `CullParams` is 48 B, with `hizMaxLevel`, `screenSize` and `hizRect`, written per cull | `:84–95`; `VisibilitySystem.ts:652–680` |
| `screenSize` also sizes the LOD bands, so it stays | `visibilityShaders.ts:271`, `:448` |
| The camera holds `view` and `proj` apart (108 floats) | `visibilityShaders.ts:17–32` |
| Both kinds of projection reach the test: the main camera's `perspectiveZO`, the cascades' `orthoZO`, and the spot and point faces' `perspectiveZO` | `core/Camera.ts:67`; `shadows/shadowMath.ts:323`; `shadows/atlasMath.ts:378`, `:422` |
| A draw batch's `hizRect` and `screenSize` options are stored with its cull | `VisibilitySystem.ts:54–62`, `:383–384` |
| The shadows build a pyramid over the atlas when `lightViewOcclusion` is set, and return its stages, but nothing binds it. Their caster batches pass `occlusion` and no `hizRect`, and the visibility system binds its own pyramid, `this.hiZ!.view` | `ShadowSystem.ts:256–258`, `:897`, `:726–745`; `VisibilitySystem.ts:364` |
| The depth source must be a samplable, single-sampled depth view, read as `texture_depth_2d` | `types.ts:5–12`; `visibilityShaders.ts:216–222` |
| V3's wall is 60 × 60 at z = −5 before a 256 × 256 view, so it fills the view | `test/visibility-gpu/run.js:30`, `:219–271` |
| U3 and U3b pin today's numbers: `hiZMipCount(1920, 1080) = 12`; `hiZMipSize(1920, 1080, 1) = 960 × 540` | `test/visibility-cull.test.mjs:97–115` |
| The instance cull's WGSL is pinned by hash, occlusion included | `test/visibility-lod.test.mjs` (`BEFORE.occlusion`) |

---

## 5. Data model

**The pyramid texture** stays `r32float`, with the same usage.
- **Its size** is `hiZBaseSize(W, H)` (§6.2).
- **Its levels** number `log2 max(Pw, Ph) + 1`: WebGPU's limit for that size.
- **At 1920 × 1080** it is 1024 × 512 with 11 levels, 2.7 MiB in all. Today's would be 10.5 MiB, at the sizes where it
  allocates.

**`CullParams` is unchanged,** 48 B.
- **`hizMaxLevel`** is the number of levels less one.
- **`screenSize`** keeps sizing the LOD bands. It no longer feeds the Hi-Z level.
- **`hizRect`** keeps its layout, and is now applied.

**`cullMath`, the headless mirror, all public:**

| Function | Today | Now |
|---|---|---|
| `hiZBaseSize(w, h)` | — | New: `[Pw, Ph]` (§6.2) |
| `hiZMipCount(w, h)` | `⌈log2 max⌉ + 1`: 12 at 1920 × 1080 | `log2 max(Pw, Ph) + 1`: 11 |
| `hiZMipSize(w, h, L)` | `⌊w / 2^L⌋ × ⌊h / 2^L⌋`: 960 × 540 at level 1 | `max(1, Pw >> L) × max(1, Ph >> L)`: 512 × 256 |
| `hiZLevelForFootprint(e, maxLevel)` | `⌈log2 e⌉`, clamped; `e` in pixels | The same; `e` in level-0 texels, computed in integers (§8) |
| `hiZFootprint(…)` | — | New: §7's bounds, for the tests and for an app that wants to predict a cull |

The names stay because each still says what it returns. Two values change because the pyramid did.
[`deprecated-api.md`](./deprecated-api.md) renames an API only when its name stops fitting, so the release note
records the change and nothing is renamed.

---

## 6. The pyramid

### 6.1 Options

HS1 models each option on the CPU, built and read as the GPU would, at eight sizes (Results). The table gives the
numbers at 1920 × 1080:
- **visible culled:** the false culls;
- **hidden culled:** the share of truly hidden objects culled.

| | Level 0 | Levels ≥ 1 | The test's mapping | Visible culled | Hidden culled | Memory, 1080p / 4K |
|---|---|---|---|---|---|---|
| **A, today** | `W × H`, reading the depth at 2× | 2 × 2, floored, clamped | Each level's own size | 65.1 % | 71.7 % | Refused |
| **A1, the smallest fix** | `W × H`, a 1 : 1 copy | The same; odd sides dropped | The same | 5.8 % | 70.7 % | 10.5 / 42.2 MiB |
| **B, floor sizes made exact** | `W × H`, a copy | 2 × 2; a level's last texel also takes the odd row or column | By pixel: `⌊u·W / 2^L⌋`, clamped | 0 | 83.9 % | 10.5 / 42.2 MiB |
| **C, powers of two (virtual-mesh)** | `prevPow2` of each side; each texel the max over every pixel it touches | 2 × 2; nothing dropped | Each level's own size | 0 | 78.3 % | 5.3 / 21.3 MiB |
| **C2, powers of two, near-square texels** | C's, but each side `prevPow2` or half of it: the pair with the squarest texels | The same | The same | 0 | 84.2 % | 2.7 / 10.7 MiB |

HS1 reads B, C and C2 with §8's level choice, and A and A1 with today's. So part of the gap in hidden culled comes from
the level choice, not from the pyramid.

**Recommended: C2.**
- **It is exact by construction.** Level 0's kernel takes every pixel its texel touches, in integer arithmetic, and
  halving a power of two drops nothing. At all eight sizes, no tap missed a touched pixel and no visible object was
  culled.
- **It culls about as much as B.** It is within 1.5 points either way at every size (Results). It uses a quarter of
  B's memory at 1080p and 4K, and about half at 720p, at 1366 × 768 and at 1440p.
- **It changes the least code.** The kernel for levels ≥ 1 and the test's mapping are today's. Only level 0's kernel,
  the sizes and the level line change.

**Against the others:**
- **B:** up to four times the memory (42 MiB at 4K), a changed reduction kernel, and a mapping by pixel.
- **C:** 4.7–5.9 points less culling than C2 at 16 : 9 and at 5 : 3, because its texels are 1.9 × 1.05 px at 1080p.
  C2's choice of sides fixes that at no cost.
- **A1:** it still culls visible objects, the failure this design exists to end.

### 6.2 C2's sides

`hiZBaseSize(W, H)`:
- **Candidates:** `Pw` is `prevPow2(W)` or `max(1, prevPow2(W)/2)`, and `Ph` is `prevPow2(H)` or
  `max(1, prevPow2(H)/2)`.
- **Choice:** the pair that minimizes `|log2((W/Pw) / (H/Ph))|`, the texel's skew. Ties go to the larger pair.
- **Result:** a texel spans `W/Pw` by `H/Ph` pixels, each in `[1, 4)`.

| Depth | Level 0 | A texel, px | Levels |
|---|---|---|---|
| 1920 × 1080 | 1024 × 512 | 1.88 × 2.11 | 11 |
| 1366 × 768 | 1024 × 512 | 1.33 × 1.50 | 11 |
| 1280 × 720 | 1024 × 512 | 1.25 × 1.41 | 11 |
| 2560 × 1440 | 2048 × 1024 | 1.25 × 1.41 | 12 |
| 3840 × 2160 | 2048 × 1024 | 1.88 × 2.11 | 12 |
| 1000 × 600 | 512 × 256 | 1.95 × 2.34 | 10 |
| 1080 × 1920 | 512 × 1024 | 2.11 × 1.88 | 11 |
| 4096 × 4096, the shadow atlas | 4096 × 4096 | 1 × 1 | 13 |

A square power of two is its own level 0, copied 1 : 1, so the atlas loses no resolution.

### 6.3 Level 0's kernel

It replaces `buildHiZMipWGSL(true)` with the same bindings and entry point, so `HiZPyramid` changes only its sizes:

```wgsl
@group(0) @binding(0) var srcDepth: texture_depth_2d;
@group(0) @binding(1) var dstMip: texture_storage_2d<r32float, write>;

@compute @workgroup_size(8, 8, 1)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
    let dst = gid.xy;
    let dstDim = textureDimensions(dstMip);
    if (dst.x >= dstDim.x || dst.y >= dstDim.y) { return; }
    let srcDim = textureDimensions(srcDepth);
    let lo = (dst * srcDim) / dstDim;                                        // ⌊i·S/D⌋
    let hi = min(((dst + 1u) * srcDim + dstDim - 1u) / dstDim, srcDim) - 1u; // ⌈(i+1)·S/D⌉ − 1
    var m = 0.0;
    for (var y = lo.y; y <= hi.y; y++) {
        for (var x = lo.x; x <= hi.x; x++) {
            m = max(m, textureLoad(srcDepth, vec2<u32>(x, y), 0));
        }
    }
    textureStore(dstMip, dst, vec4<f32>(m, 0.0, 0.0, 0.0));
}
```

- **Exact:** `[⌊i·S/D⌋, ⌈(i+1)·S/D⌉ − 1]` is every pixel that meets texel `i`'s span `[i·S/D, (i+1)·S/D)`. The u32
  arithmetic does not round, and `S·D` stays under 2²⁶ at 8,192 px.
- **The source's size comes from the texture,** not from the configured size. If the configured size differs from the
  depth's real size, the mapping is still exact.
- **Levels ≥ 1 keep `buildHiZMipWGSL(false)`.** With power-of-two sides, `2x + 1` never passes the edge, and a side of
  1 re-reads its one texel.
- **Cost:** at most `(⌈W/Pw⌉ + 1)(⌈H/Ph⌉ + 1)` loads per texel, 3 × 4 at 1080p, over 524,288 texels. Today's level 0
  at 2048 × 1152, the nearest size where it allocates, is 2.36 M texels of 4 loads. H1 measures both (§12).

### 6.4 What the mapping keeps

Every level's sides are powers of two, so texel `t` of level L spans `[t / dim_L, (t + 1) / dim_L)` on each axis. That
is what the test already assumes (`clamp(uv)·dim`, `:192–193`), so P2 holds with the mapping unchanged.

---

## 7. The footprint

**Today** (`:165–174`), the centre is offset by `r` along view x and y, at the centre's depth.
- **Orthographic:** exact, because NDC is affine in view x and y.
- **Perspective:** a sphere projects to an ellipse stretched away from the axis. To first order its half-extent along x
  is `(r / z)·sec θx`, where `θx` is its angle off the axis in the xz plane. Today's is `r / z`.

| Where, on a 16 : 9 view at 60° vertical | x: today / exact | y: today / exact |
|---|---|---|
| Centre | 1.000 | 1.000 |
| Right edge, middle | 0.708 | 1.000 |
| Top edge, middle | 1.000 | 0.872 |
| Top-right corner | 0.708 | 0.872 |

- **At the side edges** a footprint is 29 % too narrow, so its taps can miss open texels beside it.
- **On the axis** a large or near sphere is too narrow as well: its tangent is `r / √(z_v² − r²)`, not `r / z_v`.
- **In HS1's brute-force check** (Results), every one of 7,500 perspective spheres had surface points outside today's
  bounds, by up to 91 % of the footprint. None of 2,500 orthographic ones did.
- **No GPU has shown it yet,** because F1 masks it. H2's V12 isolates it.

**Now:** on each axis, take the two planes through the eye that touch the sphere (Mara and McGuire 2013; virtual-mesh's
`cull_select.wgsl` and niagara's `projectSphere` do the same). The view-space centre is `(x, y)`, at distance
`z_v = −v.z > r`:

```
w  = √(x² + z_v² − r²)
t₀ = (w·x − r·z_v) / (w·z_v + r·x)        t₁ = (w·x + r·z_v) / (w·z_v − r·x)     (tangents x / z_v)
ndc = P₀₀·t − P₂₀                          (and y with P₁₁, P₂₁)
```

- **Off-centre terms:** `P₂₀` and `P₂₁` (`proj[2][0]`, `proj[2][1]`) are 0 for today's cameras. They carry a jitter or
  an off-centre frustum exactly.
- **The denominators are positive:** `(w·z_v)² − (r·x)² = (z_v² − r²)(x² + z_v²) > 0` while `z_v > r`, which the
  near-plane guard ensures.
- **Orthographic** (`proj[2][3] == 0`): the centre ± `r·|P₀₀|` and ± `r·|P₁₁|`. That is today's arithmetic, and it is
  exact there.
- **The nearest depth is unchanged** (`:189–190`).
- **Cost:** two square roots and four divisions per sphere, after the frustum test has rejected most.

---

## 8. Level, remap and taps

Today's order is wrong in two places: the level ignores the remap, and the taps use the un-remapped uv. The new order:

1. **Clamp:** the footprint, in the view's uv, is clamped to `[0, 1]²`. Parts outside the view cover no pixel of its
   depth.
2. **Remap** into the depth source: `uvA = uv·hizRect.xy + hizRect.zw`. The main view's `(1, 1, 0, 0)` is the identity.
3. **Level:**
   - `e` is the larger extent in level-0 texels, `max((uvMaxA − uvMinA) · (Pw, Ph))`.
   - The level is `⌈log2 e⌉`, in integers: `n = ⌈e⌉`, then `level = n ≤ 1 ? 0 : firstLeadingBit(n − 1) + 1`, clamped to
     `hizMaxLevel`.
   - Integers, because f32 `log2` may round across an integer.
4. **Taps:**
   - `t₀ = min(⌊uvMinA · dim_L⌋, dim_L − 1)`, and `t₁` likewise.
   - If `t₁ − t₀ > 1` on either axis, go one level up. f32 rounding can cause it at an extent of exactly a power of two.
   - The four corners are then every texel in `[t₀, t₁]`, which is P3.
5. **Verdict**, unchanged: `occ` is the max of the four taps, and the sphere is culled iff `occ > 0` and `ẑ > occ`.

```wgsl
fn occludedByHiZ(c: vec3<f32>, r: f32, cam: Camera, hizMaxLevel: u32, hiz: texture_2d<f32>, hizRect: vec4<f32>) -> bool {
    let vc = (cam.view * vec4<f32>(c, 1.0)).xyz;
    let zv = -vc.z;
    if (zv - r < cam.zNear) { return false; }
    let p = cam.proj;
    var lo: vec2<f32>;
    var hi: vec2<f32>;
    if (p[2][3] == 0.0) {                                   // orthographic: centre ± r is exact
        let n = (p * vec4<f32>(vc, 1.0)).xy;
        let e = r * abs(vec2<f32>(p[0][0], p[1][1]));
        lo = n - e;
        hi = n + e;
    } else {                                                // perspective: the tangent planes (§7)
        let w = sqrt(vc.xy * vc.xy + vec2<f32>(zv * zv - r * r));
        let s = vec2<f32>(p[0][0], p[1][1]);
        let a = s * (w * vc.xy - r * zv) / (w * zv + r * vc.xy);
        let b = s * (w * vc.xy + r * zv) / (w * zv - r * vc.xy);
        lo = min(a, b) - vec2<f32>(p[2][0], p[2][1]);
        hi = max(a, b) - vec2<f32>(p[2][0], p[2][1]);
    }
    let uvMin = clamp(vec2<f32>(lo.x, -hi.y) * 0.5 + 0.5, vec2<f32>(0.0), vec2<f32>(1.0)) * hizRect.xy + hizRect.zw;
    let uvMax = clamp(vec2<f32>(hi.x, -lo.y) * 0.5 + 0.5, vec2<f32>(0.0), vec2<f32>(1.0)) * hizRect.xy + hizRect.zw;
    let e = (uvMax - uvMin) * vec2<f32>(textureDimensions(hiz, 0));
    let n = u32(ceil(max(max(e.x, e.y), 1.0)));
    var level = min(select(firstLeadingBit(n - 1u) + 1u, 0u, n <= 1u), hizMaxLevel);
    var dim = textureDimensions(hiz, level);
    var t0 = min(vec2<u32>(uvMin * vec2<f32>(dim)), dim - 1u);
    var t1 = min(vec2<u32>(uvMax * vec2<f32>(dim)), dim - 1u);
    if (any(t1 - t0 > vec2<u32>(1u)) && level < hizMaxLevel) {
        level += 1u;
        dim = textureDimensions(hiz, level);
        t0 = min(vec2<u32>(uvMin * vec2<f32>(dim)), dim - 1u);
        t1 = min(vec2<u32>(uvMax * vec2<f32>(dim)), dim - 1u);
    }
    let occ = max(max(textureLoad(hiz, t0, level).r, textureLoad(hiz, vec2<u32>(t1.x, t0.y), level).r),
                  max(textureLoad(hiz, vec2<u32>(t0.x, t1.y), level).r, textureLoad(hiz, t1, level).r));
    if (occ <= 0.0) { return false; }                       // ZERO_IS_NO_HISTORY, unchanged
    let nearPt = p * vec4<f32>(vc.xy, vc.z + r, 1.0);
    return nearPt.z / nearPt.w > occ;
}
```

The signature loses `screenSize`, so the three callers change. The instance cull's pinned hash changes by design (§10).

---

## 9. The light view (shadows)

**The facts (F6):**
- **The atlas pyramid is built but never read.** With `lightViewOcclusion: true`, the shadows build a `HiZPyramid` over
  last frame's atlas (`ShadowSystem.ts:256–258`) and return its build stages (`:897`). Nothing binds that pyramid.
- **The casters read the camera's pyramid instead.** The caster batches ask the visibility system for `occlusion`
  (`:732`), and the visibility system binds its own pyramid, `this.hiZ!.view` (`VisibilitySystem.ts:364`). That
  pyramid holds the camera's depth, read here through the light's camera. When the visibility system has no Hi-Z, it
  throws a TypeError instead.
- **No `hizRect` or tile `screenSize` is passed,** so F5 never even came into play.
- **No test turns it on,** but [`api/shadows.md`](./api/shadows.md)'s example does.

**What this design does (Q3).** `lightViewOcclusion: true` throws at construction until the option is wired, naming
this section (§11). The guide's example drops it.

**What wiring it needs.** This gets its own design, deferred:
- **Bind the atlas pyramid** in place of the camera's.
- **Give each slot's cull its tile.** Each needs its tile's `hizRect` and size, rewritten every frame as tiles move. The
  cull record holds them from creation (`VisibilitySystem.ts:383–384`).
- **Add a rule for history that is not the view's own.**
  - The atlas-bleed argument (shadows-atlas §7.2, design-principles §3) holds only within one view's history: a
    neighbour's texels only raise `occ`.
  - A tile handed to another light since the last frame holds that light's depth, which can be nearer. A max over it
    can fall below this view's true depth: that is over-culling, and so missing shadows.
  - So only views whose tile and owner are unchanged since the pyramid's frame may cull by it.

---

## 10. Tests

**Headless**, in `test/visibility-cull.test.mjs`:

| # | Checks | Expected | Seen failing with |
|---|---|---|---|
| HZ1 | **P1.** Every `W` in 1–4096 against `H` in {1, 2, 3, 600, 1080, 2160, 4095, 4096}, and the transpose: `hiZBaseSize` gives powers of two, `Pw ≤ W`, `Ph ≤ H`, `W/Pw < 4`, `H/Ph < 4`, and `hiZMipCount = log2 max(Pw, Ph) + 1` | 0 violations. 1920 × 1080 gives 1024 × 512 with 11 levels (Q10's test at 1920 × 1080) | M5 |
| HZ2 | **P2** on the mirror's kernel, the WGSL's integer formula, at 1920 × 1080, 1366 × 768, 1280 × 720, 1000 × 600, 1080 × 1920, 37 × 23, 1 × 1 and 1 × 4096 | Every texel's data ⊇ the pixels meeting its span: 0 violations | M2 in the mirror |
| HZ3 | **The invariant on the mirror:** HS1's sweep at 1920 × 1080 and 1366 × 768 (12 scenes of a wall with 14 holes, 3,000 footprints each) | 0 taps missing a touched pixel; 0 visible culled; hidden culled ≥ 80 % (HS1: 84.2 % and 82.3 %) | A1's pyramid swapped in (HS1: 202 visible culled) |
| HZ3b | **§8's gap check,** on a footprint built to round across a texel edge | Without the check, `t₁ − t₀ = 2`. With it, the test goes one level up and reads every touched pixel | The check removed from the mirror |
| HZ4 | **P4:** `hiZFootprint` against brute force. 10,000 spheres under perspective (fov 20–120°, aspect 0.5–3, with and without ±1 px of jitter in `P₂₀`, `P₂₁`) and under orthographic projections, with 256 silhouette points each | Every point inside (to 10⁻⁶), and the bounds tight (within 10⁻⁴ of the points' extent) | Today's centre ± r: in HS1 every perspective sphere had points outside it |
| HZ5 | **`hiZLevelForFootprint` in integers:** `e` in {0, 1, 2, 3, 2^k, 2^k ± 2⁻²⁰} | `⌈log2 e⌉` exactly; U3's rows hold | — |
| HZ6 | **The generated WGSL:** the level-0 kernel and the three culls | They parse, with bindings unchanged: 0 and 1 for the build; 5, 8 and 7 for the culls | — |
| U3b | **Re-pinned** | `hiZMipCount(1920, 1080) = 11`; `hiZMipSize(1920, 1080, 1) = [512, 256]` | Today's values |
| — | **`visibility-lod`'s hash** of the occlusion cull (`BEFORE.occlusion`) | Changes by design in H1, and again in H2, each with its reason | — |

**On a GPU**, in `test/visibility-gpu/run.js`, each run on Node/AMD, Node/NVIDIA and Chrome/AMD:

| # | Scene | Expected | Today |
|---|---|---|---|
| V8 | **HS0, promoted.** A wall over the right half; spheres in the open (A, B) and behind it (C), each group its own mesh. At 256 × 256 and at 1366 × 768 | A 33, B 33, C 0 drawn | B 0 (HS0, both GPUs) |
| V9 | **V8 at 1920 × 1080** | 0 WebGPU errors; 33 / 33 / 0 | 47 errors; 0 / 0 / 0 |
| V10 | **A seeded depth image,** written through `frag_depth` at 1366 × 768. Every level is read back through a compute stage (the pyramid has no `COPY_SRC`) and compared with the mirror's pyramid, built from the depth read back the same way | Equal bit for bit (a max does not round) | — |
| V11 | **P5.** V8's view, drawn into the right half of a 2W × H depth (`viewport`) with `hizRect = (0.5, 1, 0.5, 0)` and `screenSize = (W, H)`, beside a wall filling the left half | 33 / 33 / 0 | A and B culled: F5 reads the view's uv across the whole depth, the left wall included |
| V12 | **P4.** 16 : 9 at 60° vertical; a wall with a slit near the right edge. A sphere behind it has a centre ± r footprint on the wall, but its true footprint, and some of its pixels, reach the slit. The mirror places it so that today's taps miss the slit | Drawn | Culled (after H1, before H2) |
| V13 | **P7, Q10's test: CS3's check made a suite.** 4,096 boxes in streets behind rows of walls at 1920 × 1080. The camera is at street level and static; settled three frames; drawn frustum-only and with Hi-Z | The pictures are equal byte for byte, and Hi-Z draws at least K fewer boxes, K being those behind the nearest wall by construction | CS3: 38 % of pixels differ |
| V3 | **Kept as it is** | V3a–c | Passes |

**Mutants.** `test/visibility-hiz-mutants.mjs` edits `dist/visibility.js` one rule at a time, as
`test/city-mutants.mjs` does. Each mutant must turn its tests red:

| # | Mutant | Fails |
|---|---|---|
| M1 | Level 0 reads at `2·dst` again | V8, V10 |
| M2 | Level 0's last touched pixel dropped (`⌈⌉` → `⌊⌋` in `hi`) | V10 |
| M3 | The footprint back to centre ± r | V12; HZ4 in the mirror |
| M4 | The taps taken from the un-remapped uv | V11 |
| M5 | `hiZMipCount` back to `⌈log2⌉ + 1` | V9, HZ1 |
| M6 | Never cull | V8 (C drawn), V13's floor |
| M7 | The comparison flipped | V3b, V8 |
| M8 | `hiZLevelForFootprint` back to a float `⌈log2⌉` (added in H1, so that HZ5 is seen failing) | HZ5 |

The mirror's own inverted cases (HZ2's `hi` rounded down, HZ3's A1, HZ3b's missing check) run inside those checks, on
every run, and must fail there. The mirror is `test/fixtures/hiz-mirror.mjs`, shared with V10.

---

## 11. Errors

| When | Error |
|---|---|
| `new ShadowSystem({ …, lightViewOcclusion: true })`, until §9 is built (Q3) | `ShadowSystem: lightViewOcclusion is not wired yet: its pyramid is built from the atlas, but the caster culls would read the camera's (docs/visibility-hiz-design.md §9). Leave it unset.` |

Nothing else is new:
- **P1 removes the WebGPU error** at every size.
- **The depth source's contract is unchanged.** WebGPU refuses a multisampled view at bind time, as today. A view does
  not expose its sample count, so nothing can check it earlier.

---

## 12. Touchpoints and build order

**Touchpoints.**
- **Required:** none in core.
- **Changed:** `src/extras/visibility/` (`cullMath.ts`, `HiZPyramid.ts`, `visibilityShaders.ts`), plus one throw in
  `src/extras/shadows/ShadowSystem.ts` (Q3).
- **Sizes:** `visibility.js` grows by the footprint and the level-0 kernel, measured in H1 and H2. Core's bundle stays
  the same, byte for byte.

**H1, the pyramid and the remap (F1, F2, F3, F5).** Built 2026-12-06 (Results): every exit below is met except the
timing, which has smoke numbers only.
- **Code:**
  - `hiZBaseSize`, `hiZMipCount`, `hiZMipSize`;
  - `HiZPyramid`'s sizes;
  - level 0's kernel;
  - §8's five steps, with today's footprint.
- **Tests:** HZ1–HZ3b, HZ5, HZ6, U3b; V8–V11; M1, M2, M4–M7.
- **Exit:**
  - V8 gives 33 / 33 / 0 at 256 × 256 and at 1366 × 768, on all three hosts.
  - V9 gives the same at 1920 × 1080, with no WebGPU error, on all three hosts.
  - V10 is equal bit for bit.
  - Every listed mutant has been seen failing.
  - The build's GPU time at 1920 × 1080 is measured on both GPUs, against today's at 2048 × 1152.

**H2, the footprint (F4).**
- **Code:** `hiZFootprint`; §7 in the shader.
- **Tests:** HZ4, V12, M3.
- **Exit:** V12 draws the sphere on all three hosts, and V8–V11 still pass.

**H3, the pictures and the light view (P7, F6).**
- **Code:** the shadows' throw (Q3).
- **Tests:** V13 on all three hosts.
- **Docs:** §13's rows applied to the parent and the guides; the release note.
- **Exit:**
  - V13 has no differing pixel.
  - Every suite that culls passes on both GPUs with no WebGPU error: visibility, shadows, picking, probes, loaders,
    agents and film.
  - CS3 has been re-run, read-only, for the district design to record.

**Deferred:**
- Wiring the light-view occlusion (§9).
- The finer test: 16 taps a level lower, as virtual-mesh does. It culls more, and HS1 can measure it first.
- A four-level build in workgroup memory (virtual-mesh's `reduce_mip4`): fewer dispatches, if H1's measured build
  cost matters.
- Two-phase culling (the parent's §9).

---

## 13. Where this refines the parent

| Where | It says | Now |
|---|---|---|
| `visibility-design.md` §5.1 | `⌈log2 max(w, h)⌉` nodes. Mip 0 is a 2 × 2 of the depth. Odd sides floor and "stay conservative because a dropped column can only make the stored occluder depth smaller (less occlusion)" | Level 0 is C2's power of two, each texel the max over every pixel it touches, with the base's own `log2 + 1` levels. A smaller max culls *more*, so dropping a column is the unsafe direction |
| §5.2 | "Frame 0: the pyramid is cleared to 1.0 (far)" | It starts zeroed, and a zero footprint means no history (ZERO_IS_NO_HISTORY, `visibilityShaders.ts:151–158`). Cycle A fixed the code; the text was never updated |
| §6.4 | The bounds are "conservative: project center ± r on x/y"; the level comes from `max(du, dv)·max(screen)` | Exact under perspective (§7). Clamped, remapped, per axis in level-0 texels, and gap-checked (§8) |
| §10, U3 | `level = ⌈log2 sizePx⌉` | In level-0 texels, in integers (HZ5) |
| `shadows-atlas-design.md` §7.2 | The remap is applied "just before sampling"; `HiZPyramid` is reused over the atlas | Applied in H1. The atlas pyramid is never bound (§9) |
| `design-principles.md` §3 | One case worth knowing: atlas bleed | A second, the other way round: §5.1's dropped column, where the same direction argument was got backwards |
| `api/visibility.md` §7 | Nothing on sizes | The pyramid's size and memory; exact at any size, with both kinds of camera |
| `api/shadows.md` | Its example sets `lightViewOcclusion: true` | Dropped from the example (Q3) |
| `cullMath`'s public functions | `hiZMipCount(1920, 1080) = 12`; `hiZMipSize` floors `W × H` | 11; the base's sizes; `hiZBaseSize` and `hiZFootprint` are new (§5) |

---

## 14. Open questions

1. **Q1, the pyramid.** *Recommended:* C2 (§6.1). It is exact, it culls about as much as B with a quarter to a half of
   B's memory, and it keeps today's kernel above level 0. **Against:**
   - B: exact, but up to four times the memory, with a new reduction kernel and mapping;
   - C: virtual-mesh's sides, 4.7–5.9 points less culling at 16 : 9;
   - A1: the smallest change, which still culls visible objects.

   **Blocks:** H1.
   **Decided 2026-12-06: as recommended.** The user: "yes proceed with recommendations for q1-q4 and start H1".
2. **Q2, the release.** *Recommended:* 1.3.6, holding H1–H3 and nothing else, as Q10 decided ("the next patch
   release"). Its build must not pick up the districts' uncommitted work. **Against:** ship it with the districts'
   release (the district design's Q9). **Blocks:** the release note only.
   **Decided 2026-12-06: as recommended.** The same words.
   **Superseded 2026-12-14 by the user:** H1 alone in 1.3.6, with every other item built, the districts' G1 among
   them; H2 and H3 in a later release. "prepare for v1.3.6 release so tessel and others could consume".
3. **Q3, the light view.** *Recommended:* `lightViewOcclusion: true` throws until it is wired (§9, §11). **Against:**
   wire it now, which needs a design of its own with the stale-tile rule; or remove the option, which breaks callers
   of a feature no one can be using correctly. **Blocks:** H3.
   **Decided 2026-12-06: as recommended.** The same words.
4. **Q4, the spikes.** *Recommended:* keep `test/spikes/hiz/` (HS0 and HS1, with a README), as the city's spikes are
   kept. **Against:** delete them after H3, since V8 and HZ3 replace them. **Blocks:** nothing.
   **Decided 2026-12-06: as recommended.** The same words.

---

## Results

### HS0, the over-culling on a GPU (2026-12-06)

`test/spikes/hiz/hs0-repro.mjs`, run as
`NG_DAWN_FLAGS=adapter=AMD node test/gpu/run-harness.mjs test/spikes/hiz/hs0-repro.mjs __HIZ_HS0__`. Prefix
`NG_HS0_W=1920 NG_HS0_H=1080` to run it at 1080p.

**The scene:**
- **The camera:** V3's (60°, eye at z = 12, looking at the origin).
- **The wall:** a cube 30 × 60 × 1 centred at x = 15, z = −5, covering the right half of the view (x ≥ 0).
- **The spheres:** radius 0.5, at z = −20, in eleven rows from y = −15 to 15, and in three groups, each its own mesh, so
  that each batch's draw count counts one group:
  - **A:** x = −16, −14, −12, in the open;
  - **B:** x = −7, −5, −3, in the open;
  - **C:** x = 3 … 15, wholly behind the wall.

Spheres drawn, A / B / C:

| Host | Size | Frustum only | Hi-Z, frame 0 | Frame 1 | Frame 2 |
|---|---|---|---|---|---|
| Node/Dawn, AMD gcn-5, D3D12 | 256 × 256 | 33 / 33 / 66 | 33 / 33 / 66 | 33 / 0 / 0 | 33 / 0 / 0 |
| Node/Dawn, NVIDIA Turing, D3D12 | 256 × 256 | 33 / 33 / 66 | 33 / 33 / 66 | 33 / 0 / 0 | 33 / 0 / 0 |
| Node/Dawn, AMD gcn-5, D3D12 | 1920 × 1080 | 33 / 33 / 66 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0, with 47 WebGPU errors |

- **Frame 0 is right:** there is no history yet.
- **From frame 1, the pyramid holds the depth near twice each texel's place:**
  - **B** stands at u ≈ 0.31–0.42, reads the wall at u ≈ 0.6–0.85, and is culled.
  - **A** stands at u ≈ 0.07–0.18, reads the open sky at u ≈ 0.13–0.35, and survives.
  - **C** is culled rightly, but by accident: it reads the last column.
- **At 1920 × 1080 the texture is refused (F2),** and the culls and draws in the same submit fail with it.

### HS1, the pyramids on the CPU (2026-12-06)

`node test/spikes/hiz/hs1-models.mjs [W H …]`.

**The model:**
- **Coverage is exact.** Each model's texels carry the exact depth pixels their value is the max of, built by that
  model's own rules, so a tap's coverage is checked exactly.
- **The scenes:**
  - a wall at depth 0.4–0.6, with 14 rectangular holes at depth 1, each up to 8 % of a side;
  - footprints: squares from 2 px to 6 % of the width, at depth 0.75, anywhere on screen;
  - 12 scenes of 3,000 footprints each (4 scenes at 4K).
- **The truth:** an object is truly visible when some pixel its footprint touches holds a depth of at least 0.75. That
  is stricter than rasterization, which needs a pixel's centre. So A's and A1's false culls are upper bounds, and the
  zeros hold either way.

Visible culled % / hidden culled %:

| Size | A, today | A1 | B | C | C2 |
|---|---|---|---|---|---|
| 1920 × 1080 | 65.1 / 71.7, refused | 5.8 / 70.7 | 0 / 83.9 | 0 / 78.3 | 0 / 84.2 |
| 1366 × 768 | 66.0 / 72.6, refused | 2.4 / 68.1 | 0 / 81.8 | 0 / 82.3 | 0 / 82.3 |
| 1280 × 720 | 63.3 / 70.0, refused | 4.4 / 72.1 | 0 / 83.5 | 0 / 84.1 | 0 / 84.1 |
| 2560 × 1440 | 60.1 / 72.9, refused | 8.6 / 72.0 | 0 / 82.4 | 0 / 83.8 | 0 / 83.8 |
| 3840 × 2160 | 62.8 / 78.3, refused | 7.6 / 70.0 | 0 / 83.8 | 0 / 77.4 | 0 / 82.3 |
| 1000 × 600 | 61.4 / 67.1, refused | 12.9 / 71.2 | 0 / 84.5 | 0 / 79.2 | 0 / 83.9 |
| 1080 × 1920 | 79.5 / 84.2, refused | 5.7 / 85.7 | 0 / 92.3 | 0 / 90.0 | 0 / 91.5 |
| 256 × 256 | 80.7 / 79.1 | 0 / 86.1 | 0 / 86.1 | 0 / 86.1 | 0 / 86.1 |

**Taps missing a touched pixel:**
- **A:** 96.7–99.4 % of footprints, at every size.
- **A1:** none at 256 × 256, and 27.9–52.9 % at every other size.
- **B, C and C2:** none.

Memory, MiB:

| Size | A, A1, B | C | C2 |
|---|---|---|---|
| 1920 × 1080 | 10.5 | 5.3 | 2.7 |
| 1366 × 768 | 5.3 | 2.7 | 2.7 |
| 1280 × 720 | 4.7 | 2.7 | 2.7 |
| 2560 × 1440 | 18.7 | 10.7 | 10.7 |
| 3840 × 2160 | 42.2 | 21.3 | 10.7 |
| 1000 × 600 | 3.1 | 1.3 | 0.7 |
| 1080 × 1920 | 10.5 | 5.3 | 2.7 |
| 256 × 256 | 0.3 | 0.3 | 0.3 |

- **At 256 × 256 every exact model is the same pyramid,** and A1 is exact there too: F3 needs an odd side.
- **C trails at 16 : 9 and at 5 : 3,** and C2 closes the gap.
- **The footprint table** is in §7.

**The footprint against brute force.**
- **The trial:** 10,000 spheres in view space.
  - 7,500 under perspective: fov 20–120°, aspect 0.5–3, half of them with up to ±1 px of jitter in `P₂₀` and `P₂₁`.
  - 2,500 under orthographic projections.
  - Each sphere's surface sampled at 4,096 points and projected.
- **§8's bounds,** in f64: no point outside, ever. The worst overshoot, 0.86 % of the footprint, is the sampling: no
  sample lies exactly on the silhouette.
- **Today's centre ± r:** points outside for all 7,500 perspective spheres, by up to 91.0 % of the footprint; none for
  the orthographic ones.
- **The WGSL** of §6.3 and §8 compiles, and makes pipelines, in Dawn on the AMD iGPU.

### H1, built (2026-12-06)

**The code,** as §12's H1 lists it:
- **`cullMath`:** `hiZBaseSize`; `hiZMipCount` and `hiZMipSize` from it; `hiZLevelForFootprint` in integers.
- **`HiZPyramid`:** the texture is `hiZBaseSize(W, H)`.
- **The kernels:** `buildHiZMipWGSL(true)` is §6.3's; `buildHiZMipWGSL(false)` is unchanged, byte for byte.
- **`occludedByHiZ`:** §8's five steps, with today's footprint. `screenSize` left its signature and its three callers.
  The comments that said it chose the level now say it sizes LOD only.
- **Sizes, minified:** `visibility.js` 57,589 → 58,482 B (+893); `shadows.js`, which bundles the same shaders,
  49,043 → 50,017 B (+974). Core's production bundle, built from this tree, equals the committed `dist/index.js`
  byte for byte (35,387 B).

**Headless,** in `test/visibility-cull.test.mjs`, about 4 s:
- **U3b,** re-pinned to 11 levels and 512 × 256 at level 1. It failed against today's 12 and 960 × 540 first.
- **HZ1:** 16,384 sizes, no violation; §6.2's table, row for row.
- **HZ2:** at the 8 sizes, every level: no pixel missing, none extra.
- **HZ3:**

  | Size | Footprints | Visible, culled | Hidden, culled | A1 in the same sweep |
  |---|---|---|---|---|
  | 1920 × 1080 | 36,000 | 3,502, none | 84.2 % of 32,498 | 209 visible culled |
  | 1366 × 768 | 36,000 | 3,670, none | 83.7 % of 32,330 | 120 visible culled |

- **HZ3b:** without the check, level 2's texels 0 to 2, and a hole that only texel 1 holds culls the sphere; with it,
  level 3's texels 0 and 1, and the sphere is kept.
- **HZ5** holds; a float ⌈log2⌉ fails it from e just above 16 (M8).
- **HZ6:** bindings 0 and 1 for the build, 5, 8 and 7 for the culls; each cull calls the test without `screenSize`.
- **`visibility-lod`'s hash** of the occlusion cull, re-pinned with its reason: `b70acb75…` → `6bc14f5e…`.
- **Each check runs the broken version it guards against, and requires it to fail:** `hi` rounded down (HZ2), A1's
  pyramid (HZ3), the gap check removed (HZ3b). So the inverted cases are checked on every run, not once.
- **The other headless suites that import the bundle pass:** `npm run test:visibility`, agents-instances, picking and
  shadows-csm.

**On a GPU,** `test/visibility-gpu/run.js` passes 16 of 16 on all three hosts:
- **The hosts:** Node/Dawn on the AMD gcn-5 (D3D12, driver 31.0.12002.1002), Node/Dawn on the NVIDIA Turing (D3D12,
  32.0.15.8183), and Chrome on its default adapter, the AMD.

| Check | Expected | On all three hosts |
|---|---|---|
| V8, 256 × 256 | Frustum only 33 / 33 / 66; Hi-Z 33 / 33 / 66 with no history, then 33 / 33 / 0 | As expected |
| V8, 1366 × 768 | The same | As expected |
| V9, 1920 × 1080 | 33 / 33 / 0, no WebGPU error | As expected, no error |
| V10, 1366 × 768 | Equal bit for bit | 11 levels, 699,051 texels: none differ. The depth holds 1,016,887 distinct values over 1,049,088 pixels |
| V11, the right half of 512 × 256 | 33 / 33 / 0 | As expected |
| V1–V7 | Unchanged | Pass |

- **`test/core-gpu/run.js`,** which builds and resizes a pyramid (RG10), passes 22 of 22 on both GPUs.
- **HS0** now passes at 256 × 256 and at 1920 × 1080.

**Mutants,** `test/visibility-hiz-mutants.mjs`, on Node/AMD and Node/NVIDIA:
- **The result is the same on both:** the baseline is green (32 checks ran), and every mutant is killed.
- **M8 is added** to §10's list, so that HZ5 has been seen failing.

| # | Rule broken | Must fail | Failed |
|---|---|---|---|
| M1 | Level 0 reads at 2·dst | V8, V10 | V8, V10, V11 |
| M2 | `hi` rounded down | V10 | V10 |
| M4 | The level and taps from the un-remapped uv | V11 | V11 |
| M5 | ⌈log2⌉ + 1 levels | HZ1, V9 | U3b, HZ1, V8, V9, V10 |
| M6 | Never cull | V8 | V3b, V8, V9, V11 |
| M7 | The comparison flipped | V3b, V8 | V3b, V3c, V8, V9, V11 |
| M8 | A float ⌈log2⌉ level | HZ5 | HZ5 |

**The build's GPU time,** HS2 (`test/spikes/hiz/hs2-build-time.mjs`): a smoke run only.
- **Why provisional:** 5 samples of 5 builds each, taken with 1.2 GB of memory free and a browser open, which
  composites on the integrated GPU. Dawn quantizes timestamps to 65.536 µs on both GPUs here, so each value below is
  a multiple of 13.1 µs.
- **µs per build, median:**

| GPU | 1.3.5, 2048 × 1152 | H1, 1920 × 1080 | H1, 2048 × 1152 | H1, 2560 × 1440 | 1.3.5, 4096 × 2304 | H1, 3840 × 2160 |
|---|---|---|---|---|---|---|
| AMD | 1,206 | 524 | 1,219 | 1,416 | 7,733 | 2,674 |
| NVIDIA | 328 | 210 | 380 | 524 | 1,140 | 590 |

- **At the size each can take, H1's build costs less:** 43 % of 1.3.5's on AMD, 64 % on NVIDIA, because its pyramid
  is a quarter the size.
- **Over the same depth, 2048 × 1152:**
  - On AMD, the two are within 1 %.
  - On NVIDIA, H1's is 16 % slower: level 0's loop reads up to 3 × 4 pixels a texel.
- **The measurement H1's exit asks for** (31 samples of 20 builds, on a quiet machine) has not been taken yet.
