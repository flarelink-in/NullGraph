# A reversed depth for the camera: design

**Draft 1, 2026-12-07.** Asked by the user on 2026-12-07: "could u take a look at axion-engine and work on related to
ax-35 blocked thing NG-25,etc". This is read as this plan's item 25, the thing Axion's AX-35 waits on: Axion's NG-9
remainder, a reversed depth. The "etc" is read as Axion's other open requests (§13). Its spike RZ0 ran the same day on
both GPUs (Results). R1 to R3 were built the same day, uncommitted (Results).

| | |
|---|---|
| **Parent** | [`architecture-tree.md`](./architecture-tree.md):243, under Depth: "Reverse-Z ◻ v1.3, precision; touches every projection". [`terrain-streaming-requests-design.md`](./terrain-streaming-requests-design.md) §7, "NG-37 and NG-9's remainder: later, in a design of their own": this is that design for the remainder, without NG-37 (plan item 25) |
| **Asked by** | Axion's NG-9 remainder, pulled at P1 by its C19 and raised in this plan as item 25 on 2026-12-07, at the user's word in an Axion session (its D52). It comes from Nekobin's AX-35: the boards' layers fight under Axion's follow camera, whose near plane is 0.2 m (`FOLLOW_NEAR`) |
| **Companion** | Axion's [`depth-and-motion-design.md`](D:/orion-realms/axion-engine/docs/depth-and-motion-design.md): §3.1 is its gate G1 (raw WebGPU), §4 its half. Its C19.2 starts when this ships |
| **Phase** | R0 to R3 done. **Committed for 1.3.6 on 2026-12-14** (Q3), with item 22's G1, item 23's H1, and items 26 and 28. R1–R3 are in §12 |
| **Status** | **Decided 2026-12-07, Q1–Q5 as recommended** (the user: "ok yes u can accept recommendation and continue"): B, opt-in, built next and the first ready takes 1.3.6, Hi-Z refused on a reversed engine, NG-25's first half and NG-30 alongside. **R1 to R3 built 2026-12-07**, committed 2026-12-14: RD1–RD7; RZ1–RZ5 on three hosts; 21 mutants killed on both GPUs; the guides, and the release note [`release-1.3.6.md`](./release-1.3.6.md) (Results). Refinements found while building are in §6.3, §6.5, §7.3, §8.1 and §11. Q3 superseded 2026-12-14: one 1.3.6 |

---

## 1. Purpose

**What it does.** An engine made with `reversedDepth: true` writes depth 1 at the near plane and 0 at the far, into a
`depth32float` texture. It holds layers a few millimetres apart at any distance from the origin, at any near plane.
Every stock module that writes or reads the camera's depth then follows that convention. An engine without the option
is 1.3.5's, descriptor for descriptor.

**The single most important pre-existing fact.** The fight is in the vertex stage's arithmetic, not in the depth's
storage. `Camera` builds `perspectiveZO` (`core/Camera.ts:67`). In viewProj, its depth row is about −1 times the view's
z row, translation included. So with the eye kilometres from the origin, each vertex's depth is a sum of terms in the
thousands of metres. Their f32 rounding outweighs the depth between two layers a millimetre apart, which shrinks with
the near plane. Reversed, the row's terms shrink by n/(f − n) and their rounding goes. RZ0 shows it through 1.3.5's own
engine (Results):
- **Today:** at 12 m, square on, a 0.5 to 4 mm layer loses 4 to 40 % of its pixels on both GPUs, at near planes of
  0.05 to 0.5 m; seen at 70°, up to 69 %. The engine's `depth24plus` loses exactly as much as a `depth32float` pass, in
  every case.
- **Reversed** (set up by hand, which 1.3.5 already allows): nothing is lost. A 0.5 mm layer holds to 30 m and a 1 mm
  layer to 100 m.

**Non-goals.**
- **An infinite far plane.** Not asked; G1 found no gain. It would also turn the far frustum plane into
  (0, 0, 0, n), which the terrain's and the text's culls never cull by (§9.4).
- **Reversed depth by default.** That is Q2; the recommendation is no, for now.
- **Hi-Z on a reversed depth.** The pyramid reduces by max and is mid-correction (item 23). It is refused here (Q4).
- **Light space.** Shadow cascades, atlas tiles and probe faces keep the standard depth, cleared to 1, casters `less`.
  Nothing asks to reverse them, and they never share a depth target with the camera.
- **A `depth32float` main pass for a standard engine.** It gains nothing (RZ0: the same pixels lost in both formats).

**Principles.**
- Fail loud ([`design-principles.md`](./design-principles.md) §2): a camera, a pass or a clear of the other convention
  is refused, naming the fix. A silent mismatch draws an inside-out picture.
- Decorate the contract, don't fork it (§4): the convention is a fact on the engine and the pass, and the existing
  defaults follow it. There is no second path through any module.
- Verify against the tree and cite the line (§1); tests pin numbers and are watched failing (§13).

---

## 2. Formal definition

| Symbol | Is |
|---|---|
| n, f | the camera's near and far planes, 0 < n < f < ∞ |
| s | a point's distance along the view axis, s = −z_view, n ≤ s ≤ f |
| d | the depth written: clip.z / clip.w, in WebGPU's range [0, 1] |
| P_std | gl-matrix `perspectiveZO`, today's: P[10] = f/(n − f), P[14] = n·f/(n − f), P[11] = −1 |
| P_rev | P_std with P[10] = n/(f − n) and P[14] = n·f/(f − n); its rows 0, 1 and 3 are P_std's |
| c | a depth convention: std or rev |
| d_c(s) | d_std(s) = f(s − n) / (s(f − n)); d_rev(s) = n(f − s) / (s(f − n)) = 1 − d_std(s) |
| F_c | the far value: what a target clears to and what the background reads. F_std = 1, F_rev = 0 |
| N_c, N≤_c | the compares that keep the nearer fragment: `less`, `less-equal` (std); `greater`, `greater-equal` (rev) |
| c(E), c(K), c(T) | the convention of the engine (fixed at init), of a camera (its projection), of a depth target (what is written into it) |

**The invariant.** Let K be the engine's camera and T any depth target it writes. Then:
- c(K) = c(E) = c(T);
- every pipeline that tests T compares with N_c(T), N≤_c(T) or `always`;
- T clears to F_c(T).

A depth target written through any other camera (a light's cascade or tile, a probe's face) keeps the convention of
that camera's projection, which is std.

**Properties**, each a test (§10):
- **P1, the projection.** For a reversed camera, d(n) = 1 and d(f) = 0 within one f32 ulp. Rows 0, 1 and 3 equal
  P_std's. The inverses invert (P · P⁻¹ = I within 1e-6).
- **P2, the frustum.** The six Gribb–Hartmann planes of P_rev·V are the same set as those of P_std·V (normalized, within
  1e-6). Row 2 becomes the far plane, and row 3 − row 2 the near. So every cull keeps the same objects:
  `cullMath.ts` and `visibilityShaders.ts:100`, the terrain's `cull` (`draw.ts:633`), the text's
  (`worldTextShaders.ts:133`).
- **P3, the defaults.** On a target of convention c, a pipeline given no `depthCompare` compares N_c. Its depth format
  defaults to the target's. The target clears to F_c.
- **P4, nothing changes without the option.** An engine without `reversedDepth`, running any program that ran on
  1.3.5, builds the same pipeline descriptors, pass attachments and clears as 1.3.5, key for key, and draws the same
  frames. (A program that failed WebGPU validation on 1.3.5 may now run: a batch on a `depth32float` scene pass that
  gave no format used to default to `depth24plus`.)
- **P5, the readers.** Every stock shader that reads the camera's depth tests the background as d = F_c. On a standard
  engine its distance from d is 1.3.5's, within the f32 rounding of the two formulas. On a reversed engine it is the true
  distance within 1e-6 relative over [n, f].
- **P6, light space.** Cascades, atlas tiles and probe captures stay std on both engines: their passes clear to 1, and
  their casters compare `less`.
- **P7, mismatches refused.** These are refused:
  - a standard camera on a reversed engine, at `updateCamera` and `Picker.pick` (§6.5);
  - a reversed target cleared to anything but 0;
  - a pipeline whose depth format is not its pass's;
  - a batch drawn through the engine's camera into a pass of the other convention;
  - Hi-Z on a reversed engine.
- **P8, AX-35.** RZ0's scene, drawn through the library's option and not by hand, loses at most 0.1 % of a 0.5 mm layer
  to 30 m and of a 1 mm layer to 100 m, at every near plane, on both GPUs. The same scene on 1.3.5 fails (RZ0a).

---

## 3. Architecture

```
NullGraph.init(canvas, { reversedDepth: true })
 └─ the engine: reversedDepth = true, depthFormat = 'depth32float'   (WebGPUContext makes the depth texture)
     ├─ new Camera(fov, aspect, near, far, { reversedDepth: true })  → P_rev; updateCamera checks c(K) = c(E)
     ├─ main-screen pass                    → reversed, depth32float, cleared to 0
     ├─ PostChain(engine, { gbuffer: { depth: 'depth32float' } })
     │    its scene depth cleared to 0; sceneAttachments() carries { reversedDepth, depthFormat } into createPass
     ├─ a caller's own pass holding the camera's depth → { reversedDepth: true, depthFormat: 'depth32float' }
     └─ createBatch / compileRenderPipelineAsync(pass, …)
          default compare N_c(pass); default depth format the pass's; mismatches refused (P7)

writers of the camera's depth  → read their pass:   terrain, text, sky, stars, debug-ui, visibility's draws, picking
readers of the camera's depth  → read the engine:   post (Outline, SSAO, Bokeh, the composer), aerial, the sky's ray
light space (cascades, atlas, probes, their casters) → untouched
```

The frame sequence (`engine.render([...])`) does not change. Nothing new runs per frame. The only per-frame addition is
one float compare in `updateCamera`.

---

## 4. Integration facts (verified 2026-12-07)

Read in this working tree: 1.3.5's source, with Hi-Z's H1 and the districts' G1, all uncommitted. Lines in
`src/extras/visibility/` are as H1 left them.

### 4.1 Core

| Where | What it does today | Reversed |
|---|---|---|
| `core/Camera.ts:43-50`, `:59-89` | `new Camera(fov, aspect, near, far)`; `updateProjection` builds `perspectiveZO` (`:67`) and the inverses and viewProj from it | an option; P_rev's two entries (§6.1) |
| `core/Camera.ts:91-113` | `updateView`: view, its inverse, viewProj | unchanged |
| `core/cameraLayout.ts:6-37` | the block: 108 floats, `proj` at 32, `near` 100, `far` 101, `_padEnd` 104–107 | unchanged (§5's option E is not taken) |
| `core/WebGPUContext.ts:349-366` | the depth texture, `format: 'depth24plus'` (`:360`), samplable when `samplableDepth` | `depth32float` when reversed |
| `core/types.ts:199-235` | `EngineInitOptions`: no depth option | `reversedDepth?: boolean` |
| `core/RenderPass.ts:3-28`, `:47-48`, `:53-56` | `depthClearValue`, main-screen passes only, default 1; refused on others | default F_c(E); `reversedDepth`, `depthFormat` for a pass with its own depth |
| `core/RenderPipeline.ts:107-115` | a main-screen pass's depth attachment is the engine's texture, cleared to the pass's value | unchanged |
| `core/BatchManager.ts:6-15` | `TargetInfo { depth, main }` | gains the pass's convention and format |
| `core/BatchManager.ts:53-54` | a main-screen pass refuses any `depthFormat` but `depth24plus` | refuses any but the engine's |
| `core/BatchManager.ts:300-305` | `depthCompare: options.depthCompare \|\| 'less'`, `format: options.depthFormat ?? 'depth24plus'` | defaults N_c(T) and the target's format |
| `core/NullGraph.ts:156-160` | `createPass` builds the node from its config alone | stamps a main-screen pass with the engine's convention and format |
| `core/NullGraph.ts:303-310` | `updateCamera` writes the block, checks nothing | refuses c(K) ≠ c(E) (§6.5) |
| `core/types.ts:77-83` | `PipelineTargets { depth }`, for a pipeline compiled before its pass exists | `reversedDepth?`, for its default compare |
| `docs/api/core.md:193` | 1.3.1's example: a main-screen pass with `depthClearValue: 0`, "batches use `depthCompare: 'greater'`" | it becomes the option's own path |

### 4.2 Writers of the camera's depth (pipeline state)

| Where | Today | Reversed |
|---|---|---|
| `terrain/draw/draw.ts:354-359` | the colour pipeline, compiled for `pass` with no compare: the default `less`; `depthFormat` passed when given | **no change:** the pass's default compare and format (§7.1) |
| `terrain/draw/draw.ts:675-683` | casters compiled for `shadows.getCascade(0).pass`, a light pass | unchanged: std pass, `less` |
| `text/labelStore.ts:223-240` | `depthCompare: depthTest ? 'less-equal' : 'always'` (`:238`); no format, so `depth24plus` | N≤_c(pass); the pass's format (§7.2) |
| `environment/EnvironmentSystem.ts:553-557`, `:579-586` | the sky pass from the caller's target, loading its depth; `less-equal` "(cleared depth = 1.0)" (`:585`) | N≤_c; the target's convention and format (§7.3) |
| `environment/envShaders.ts:611` | the sky's triangle at z = 0.999999 | z = 0 when reversed (§7.3) |
| `environment/StarField.ts:66-73`; `nightShaders.ts:124` | stars at z = 0.999998·w, `less-equal` | z = 0, `greater-equal` (§7.3) |
| `debug-ui/agentDrawing.ts:44-46`; `gridDrawing.ts:43-45` | `less-equal` | N≤_c(pass) (§7.4) |
| `visibility/VisibilitySystem.ts:308-321`, `:421-431` | instance and meshlet draws: explicit `less` (`:318`, `:430`); used for the camera, cascades and probes alike | the pass's default (§7.5) |
| `picking/Picker.ts:99-117`, `:169-179` | its own `depth24plus`, cleared to 1, `less`, through the engine's camera zoomed in x and y (`pickMath.ts:80-94`) | the engine's convention: cleared to F_c, N_c (§7.6) |
| `picking/pickMath.ts:148` | `selectHit`: equal distances go to the smaller depth | to the nearer: the larger when reversed |
| `post/PostChain.ts:590-596`, `:619-621` | the effect passes: `always`, no format, so `depth24plus` on the screen pass | the engine's format on the screen pass (§8.1) |

### 4.3 Readers of the camera's depth (shader math)

| Where | Today | Reversed |
|---|---|---|
| `post/Outline.ts:30-32` | `n·f / (f − d·(f − n))`: std only | one formula for both: `proj[3][2] / (d + proj[2][2])` (§8.3) |
| `post/SSAO.ts:69`, `:89`, `:96` | `min(depth, 0.99999)` against the far plane; `depth >= 1.0` is the sky; positions by `invProj`, already convention-free | the far clamp and the sky test from F_c (§8.4) |
| `post/Bokeh.ts:41-45` | `min(depth, 0.99999)`; distance by `invProj` | the far clamp from F_c |
| `post/PostChain.ts:150-155`, `:166-173`, `:195-205` | warns on a scene depth other than `depth24plus`; clears it to 1; `sceneAttachments({ depthClearValue })` | cleared to F_c; carries `reversedDepth` and `depthFormat`; the warning goes (§8.1) |
| `post/TransientPool.ts:216-223` | a history target of a depth format is cleared to 1 on frame 0 (no stock effect has one; AutoExposure's is `rg16float`) | F_c |
| `post/ShaderComposer.ts:116-121`; `post/Effect.ts:5-15` | a depth input is a `texture_depth_2d`; `DeclareContext.has('depth')` | the convention helpers and `ctx.reversedDepth` (§8.2) |
| `environment/aerialShaders.ts:244-245` | the froxel ray from `invViewProj × (ndc, 1, 1)`, the far plane | z = F_c, the far plane in both (§9.3) |
| `environment/aerialShaders.ts:315`, `:384` | `tapDepth < 1.0`; `depth >= 1.0` is the sky | against F_c |
| `environment/aerialShaders.ts:350-357` | the distance by `invProj`: convention-free | unchanged |
| `environment/envShaders.ts:619-620` | the sky's view ray from `invViewProj × (ndc, 1, 1)` | z = F_c (§9.3) |
| `visibility/HiZPyramid.ts`; `visibilityShaders.ts:150-165`, `occludedByHiZ` (`:171`) | max-reduces the depth; "a REAL max-reduced depth is 0 only if geometry touches the near plane"; culls when the max is below the sphere's nearest depth | refused (Q4) |

### 4.4 Unchanged, and why

| Where | Why |
|---|---|
| `shadows/ShadowSystem.ts:273`, `:1049-1058`, `:931-932`; `shadowMath.ts:323` (`orthoZO`); `atlasMath.ts:378`, `:422` (`perspectiveZO`) | light space: its own projections, std, cleared to 1 |
| `shadows/shadowShaders.ts:91-97` | cascades chosen by view depth from `camera.view`, not by d |
| `shadows/shadowMath.ts:398-400`; `atlasMath.ts:110-113` | the cascade splits from `camera.near`; a tile's importance from its distance and `camera.near`; neither from P |
| `environment/ProbeVolume.ts:218`, `:236`; `probeShaders.ts:273`, `:361` | a probe face is its own std camera into its own depth; its background test reads that depth |
| `lights/LightSystem.ts:271-285` | clusters by view depth and log slices of `near`/`far` |
| `text/textShaders.ts:100` | `clip.z < 0 \|\| clip.z > clip.w` is the clip volume in both conventions |
| `terrain/draw/draw.ts:633-639`; `text/worldTextShaders.ts:133`; `visibility/visibilityShaders.ts:100-110` | the six planes from viewProj's rows (P2) |
| `visibility/visibilityShaders.ts:298-299`, `:474-475` | the screen-size test and the LOD, by distance from the eye |

---

## 5. Where the convention lives: options

| | Option | For | Against |
|---|---|---|---|
| A | **A field per module**, as Axion asked: a Camera option, the engine's format, a terrain `depthCompare`, a text `depthCompare` and `depthFormat`, the Outline's formula | the smallest change; exactly Axion's five parts | the other writers and readers of §4.2–4.3 (sky, stars, aerial, SSAO, Bokeh, picking, debug-ui, visibility's draws) stay std. Under a reversed camera they draw inside out or nothing, silently. Every caller must set every field the same way |
| **B** | **The convention on the engine and the pass** (recommended). `init({ reversedDepth })` fixes it. The main-screen pass and the chain's scene pass carry it, and a caller's own pass says so. Defaults follow the pass; each stock module reads its pass or the engine | one fact, read everywhere: every stock module follows, and the mistakes are refused (P7). Terrain needs no change at all | touches more files (§12): core, post, text, environment, picking, debug-ui, visibility |
| C | **Compares by meaning.** null-graph's `less` would mean "nearer", and the engine would turn it into `greater` on a reversed pass | callers' code unchanged | it is not WebGPU's meaning, so `greater` from a caller who knows WebGPU becomes `less`. A compiled `pipeline` cannot be turned. Axion's own plan writes `greater` |
| D | **Reversed for every engine**, breaking, documented in `deprecated-api.md` | one convention, as most engines now use | every caller's explicit `less` and every custom depth reader breaks at once, the test site's demos among them. Q2 |
| E | **A field in the camera block** (`_padEnd`) that shaders branch on at run time | custom shaders read it | compares are pipeline state and must be known at compile time anyway. Two sources of one fact. Not taken |

**Recommended: B** (Q1), opt-in (Q2).

---

## 6. Core (R1)

### 6.1 The camera

- **Asked for:** `new Camera(fov, aspect, near, far, { reversedDepth: true })`. A public `reversedDepth` field works
  like `near` and `far`: `updateProjection` reads it.
- **`updateProjection`:** `perspectiveZO` as today, then, when reversed, P[10] = n/(f − n) and P[14] = n·f/(f − n), each
  computed in f64 and stored as f32. The inverses, viewProj and the block follow, as today. RZ0's `reverse()` is exactly
  this.
- **The block does not change:** `proj` carries the convention. P[10] < 0 is std and P[10] > 0 is rev, for any finite far
  (§6.5).

### 6.2 The engine and its depth texture

- **`EngineInitOptions.reversedDepth?: boolean`,** default false. When true:
  - the depth texture is made `depth32float` (`WebGPUContext.ts:360`), with the same usages: `TEXTURE_BINDING` when
    `samplableDepth`;
  - the engine reports `engine.reversedDepth` and `engine.depthFormat` (read-only getters).
- **`depth32float` is core WebGPU,** so no feature is negotiated (design-principles §12). `TransientPool.ts:31-32`
  already counts both formats at 4 bytes a texel, so its memory estimate does not change.
- **Why one option, not a format and a flag:** the format matters only once the depth is reversed. Reversed in
  `depth24plus` is still ordered right, and it still fixes the arithmetic of §1. But where `depth24plus` is a 24-bit
  integer, it loses the far field's precision (§9.2). A standard depth gains nothing from `depth32float` (RZ0).

### 6.3 Passes

- **`RenderPassConfig.reversedDepth?: boolean` and `depthFormat?: GPUTextureFormat`,** for a pass with its own
  `depthStencilAttachment`:
  - the convention and format of what that attachment holds;
  - refused without a depth attachment;
  - refused on a main-screen pass, which takes the engine's.
- **`RenderPassNode.reversedDepth`** (default false) and **`depthFormat`** (undefined unless given). `createPass` sets a
  main-screen pass's from the engine.
- **A main-screen pass's `depthClearValue`** defaults to F_c(E). When the pass is reversed, any value but 0 is refused
  ("a reversed depth clears to 0, its far plane"). The field is mutable (`RenderPass.ts:47-48`), and a node need not
  come from `createPass`, so `RenderPipeline` refuses a main-screen pass of a reversed engine whose clear is not 0 when
  it is drawn. (Built so in R1, in place of an accessor: it also covers a node made with `new RenderPassNode`.)
- **A reversed own pass** whose attachment clears (`depthLoadOp: 'clear'`) to anything but 0 is refused at `createPass`
  the same way. An attachment swapped in later (`depthStencilAttachment` is a public field) is the caller's.
  - Standard passes keep today's freedom (P4).
  - A reversed depth cleared to 1 puts the whole target at the near plane, where nothing can pass `greater`. It cannot
    mean what the caller thinks (§2 of the principles).

### 6.4 Pipelines (`BatchManager`)

- **`TargetInfo` gains the convention and format:**
  - from a pass, `pass.reversedDepth` and `pass.depthFormat`, or the engine's for a main-screen pass;
  - from `PipelineTargets`, its new `reversedDepth?`.
- **Defaults** (`BatchManager.ts:300-305`):
  - `depthCompare` N_c(T), that is `greater` on a reversed target, as before on a std one;
  - `format` the target's format, else `depth24plus` as before.
- **Refusals,** each naming the fix:
  - a main-screen pass refuses any `depthFormat` but the engine's (`BatchManager.ts:53-54`, generalized);
  - a pass with a declared `depthFormat` refuses a pipeline of another (today a validation error at the first draw);
  - a batch drawn through the engine's camera buffer (`cameraBuffer` unset or `ctx.cameraUniformBuffer`) into a pass
    that has depth and is of the other convention is refused: "it projects with the engine's reversed camera into a
    standard pass; give the pass `reversedDepth: true`".
    - This catches the commonest mistake, a scene pass of the caller's own left standard.
    - It holds whatever the compare, and for a batch given a compiled `pipeline` too, such as the terrain's, whose
      pipeline took its compare from that pass.
    - No stock batch trips it by right: the chain's effect passes draw on the engine's own main pass or have no depth.
    - A batch through another camera buffer (a cascade, a probe, the picker) is the caller's to match.
- **Explicit compares stay the caller's,** literally WebGPU's: on a reversed target, write `greater` where you meant
  `less`. The guide says so.

### 6.5 The camera check

- **`updateCamera(camera)`** refuses a standard camera on a reversed engine: `engine.reversedDepth` and not
  `camera.bufferData[proj + 10] > 0`.
- **Not the other way round** (found in R1). A reversed camera on a standard engine is 1.3.1's reverse-Z by hand: the
  core guide's example (`docs/api/core.md:193`), a main pass cleared to 0 (core-requests R9) and a projection written
  by hand, as RZ0 did. P4 keeps it working, so it is not refused.
- It reads the projection actually uploaded, so a camera whose field and matrix disagree (the field changed, no
  `updateProjection` since) is still judged by what it draws. It costs one float compare a frame.
- **A reversed camera needs a finite far plane:** `updateProjection` throws otherwise (§9.4). An infinite far would make
  P[10] zero, and the sign test with it.
- `Picker.pick(camera)` checks the same.
- Code that writes `ctx.cameraUniformBuffer` itself is not checked; the guide says so.

---

## 7. Writers (R2)

### 7.1 Terrain

- **No code change.** The colour pipeline gives no compare and is compiled for its pass (`draw.ts:354`). So under B it
  takes `greater` on a reversed pass, and the pass's format unless `options.depthFormat` is given.
- Casters are compiled for a cascade's pass (`:675`), std: `less`.
- Its culls are P2's.

### 7.2 Text (`labelStore`, both systems)

- `depthCompare`: N≤_c(pass), or `always` without `depthTest` (`labelStore.ts:238`).
- The format: the pass's default, so a `depth32float` pass needs no new option. That is Axion's part 4, met by §6.4.

### 7.3 The sky and the stars

- **Sky** (`EnvironmentSystem.getSkyPass(target)`):
  - the target's type gains `reversedDepth?` and `depthFormat?`, which a spread `chain.sceneAttachments()` will carry
    (§8.1); the sky pass is made with them;
  - the batch compares N≤_c;
  - `buildSkyWGSL` takes the convention: the triangle at z = 0 when reversed (0.999999 when std, as today), and the view
    ray from z = F_c (§9.3).
- **A target over a depth of its own** that is `depth32float` gives `depthFormat` as well (found in R2). A pass of one's
  own that declares no format compiles its batches for `depth24plus` (§6.4), as 1.3.5 did. `chain.sceneAttachments()`
  carries both.
- **Stars** (`StarField.attachToPass(pass)`): N≤_c(pass); `buildStarWGSL` puts a star at z = 0 when reversed, as
  0.999998·w when std (`nightShaders.ts:124`).
- A sky at exactly z = 0 under `greater-equal` passes only where nothing was drawn, the depth being still 0. Axion's two
  skies do the same.

### 7.4 Debug drawings

`agentDrawing` and `gridDrawing`: N≤_c(pass).

### 7.5 Visibility's draws

- `createInstanceDrawBatch` and `createMeshletDrawBatch` give no compare (`VisibilitySystem.ts:318`, `:430`), so each
  takes its pass's default:
  - `greater` in a reversed scene pass;
  - `less` in a cascade's or a probe's (P6), as today.
- **Hi-Z:** `config.hiZ` on a reversed engine is refused (Q4).

### 7.6 Picking

- **The pick camera is the engine's camera, zoomed in x and y** (`buildPickCamera`, `pickMath.ts:80-94`). Its depth row
  is the engine's, so on a reversed engine the pick depth is reversed whatever the picker does. A pick pass left as
  today, cleared to 1 with `less`, would keep the farthest fragment: picking would return the farthest hit, silently.
- **So the pick pass takes the engine's convention:** `reversedDepth: engine.reversedDepth`, cleared to F_c, its
  batches N_c. Its format is `depth32float` when reversed, else `depth24plus` as today.
- `selectHit`'s tie (`pickMath.ts:148`) goes to the nearer depth: the larger when reversed.
- `unprojectPixel` (`pickMath.ts:100-112`) inverts through the main camera's `invViewProj`, already convention-free.
- A hit's `depth` stays the depth written. Its comment (`Picker.ts:42`, "Clip-space depth of the hit, in [0, 1]") gains
  "1 is the near plane on a reversed engine".

---

## 8. Readers (R2)

### 8.1 The post chain

- **Its convention is the engine's:** the scene depth holds the engine camera's depth.
- **The scene depth:**
  - cleared to F_c (`PostChain.ts:169`);
  - `sceneAttachments()` adds `reversedDepth` and `depthFormat: gbuffer.depth` when there is a depth. So
    `engine.createPass({ name, ...chain.sceneAttachments() })` makes a pass whose batches default right;
  - `sceneAttachments({ depthClearValue })` refuses anything but 0 on a reversed chain.
- **The warning goes:** the one about a scene depth other than `depth24plus` (`:151-155`) is answered by the pass's
  format.
- **`gbuffer.depth: 'depth24plus'` on a reversed engine** is allowed: ordered right, less precise far off on hardware
  where it is an integer (§9.2). The guide recommends `depth32float`.
- **The effect passes on the screen** are compiled with `depthFormat: engine.depthFormat` (`:595`, `:620`), still
  `always`. Axion's part 2. As built, only `precompile`'s `compileRenderPipelineAsync`, which knows no pass, is given
  it. The synchronous screen batch needs nothing: a main-screen pass already defaults to the engine's format (§6.4).
- **A depth history target** clears to F_c on frame 0 (`TransientPool.ts:222`).

### 8.2 The composer

- **For every pass with a depth input,** after the existing `sampleInputN` helpers (`ShaderComposer.ts:116-121`), the
  composer emits the following. Every composed pass binds the camera (`ShaderComposer.ts:149-150`), so the helper can
  read it:
  - `const NG_DEPTH_FAR: f32 = 1.0;`, or `0.0` when reversed;
  - `fn ngViewDistance(d: f32) -> f32 { return camera.proj[3][2] / (d + camera.proj[2][2]); }`, the distance along the
    view axis for either convention (§8.3).
- **`DeclareContext` gains `readonly reversedDepth: boolean`** for effects that branch while declaring.
- **A custom effect** that reads depth uses the helpers and works on both engines. Today it can only hard-code a std
  formula, as Nekobin's Pencil does. Axion's `axionViewDistance` (its §4.4) can then be this helper.
- The `ng` prefix keeps the helpers out of a caller's names.

### 8.3 Outline

- **`olLinDepth(d)` becomes `ngViewDistance(d)`.** For any perspective ZO projection, clip.z = A·z + B and clip.w = −z,
  with A = P[10] and B = P[14]. So d = (A·z + B)/(−z), and s = −z = B/(d + A):
  - std: B/(d + A) = n·f/(f − d(f − n)), today's formula;
  - rev: n·f/(n + d(f − n)), Axion's part 5.
- **One formula, no branch.** On a std engine it equals today's within their f32 rounding (P5, RD7).

### 8.4 SSAO and Bokeh

- SSAO's two far clamps and its sky test (`SSAO.ts:69`, `:89`, `:96`) and Bokeh's clamp (`Bokeh.ts:42`) move from
  0.99999 and 1.0 to `NG_DEPTH_FAR`:
  - std: `min(d, 0.99999)` and `d >= 1.0`, as today;
  - rev: `max(d, 0.00001)` and `d <= 0.0`.
- Their positions already come through `camera.invProj`, which is convention-free.

### 8.5 Aerial perspective

- **The apply pass** (`aerialShaders.ts:384`): the sky test becomes `depth == F_c`; the taps (`:315`) agree when
  `tapDepth != F_c`. Its distance (`:350-357`) is through `invProj`, unchanged.
- **The froxel kernel's ray** (`:244`) comes from z = F_c (§9.3).
- It reads the engine's depth or the view it is given. Both hold the engine camera's depth, so the engine's convention
  applies.

---

## 9. Precision

### 9.1 What RZ0 and G1 measured

- **Sources:** RZ0, through 1.3.5's own engine (Results), and G1, raw WebGPU in Chrome (Axion's §3.1). Both put the
  board 2 to 3 km from the origin, with the far plane at 8 km.
- **Today's way:** at 12 m a 0.5 to 4 mm layer loses 4 to 40 % square on and up to 69 % at 70°. From 12 m on, no layer
  up to 6 mm holds at any near plane.
- **Reversed:** nothing is lost. A 0.5 mm layer holds from 3 to 30 m, and 1 mm at 100 m, in both formats.

### 9.2 `depth24plus` against `depth32float`

- **Under Dawn's D3D12 backend here, `depth24plus` behaves as a 32-bit float.** RZ0's reversed main pass holds a 1 mm
  layer at 100 m with n = 0.05.
  - A 24-bit integer could not: d ≈ n/s, so one step of 2⁻²⁴ is s²·2⁻²⁴/n ≈ 12 mm of distance there. The layer's depth
    step is 5·10⁻⁹, a twelfth of one integer step.
  - WebGPU does not promise the float: `depth24plus` may be a 24-bit integer elsewhere.
- **A reversed integer depth** still fixes §1's arithmetic. Its storage holds a 1 mm layer to about 40 m at n = 0.2
  (est., two integer steps), so it suits AX-35's boards but not the far field. Hence `depth32float` is the engine's
  format when reversed (§6.2).

### 9.3 Rays from the far plane

- **The sky and the froxel kernel** each rebuild a world-space view ray as `invViewProj × (ndc, 1, 1)` minus the eye
  (`envShaders.ts:619-620`, `aerialShaders.ts:244-245`).
  - Today z = 1 is the far plane, 8 km away.
  - Reversed, z = 1 is the near plane, 0.05 to 0.5 m from an eye kilometres from the origin. The point's f32 rounding
    there is about 2.4·10⁻⁴ m (an ulp between 2,048 and 4,096). So the ray would be off by up to about 10⁻³ rad at
    n = 0.2 and 5·10⁻³ rad at n = 0.05 (est.). The sun disc's default radius is 0.266°, 4.6·10⁻³ rad
    (`SkySource.ts:122`, `AtmosphereSky.ts:20`), so its edge would shimmer as the eye moves.
- **So both take z = F_c:** the far plane in either convention, and the same ray as today.
- Axion's skies use `invProj` (view space, no translation) and are unaffected (its §2.1).
- RZ2 checks the sky far from the origin on both engines.

### 9.4 Why the far plane stays finite

- **With an infinite far,** P_rev[10] = 0 and P_rev[14] = n. Viewproj's row 2 becomes (0, 0, 0, n), so its plane never
  culls:
  - the terrain's `cull` and the text's would keep everything past every far plane;
  - visibility's GPU cull divides each plane by the length of its normal (`visibilityShaders.ts:109`), here 0, while
    `cullMath`'s mirror falls back to 1 (`cullMath.ts:124`): the two would disagree.
- **Not asked,** and G1 found 8 km and infinity equal. Deferred. (`ngViewDistance` would hold for it unchanged: s = n/d.
  Today only the Outline reads `camera.far`, `Outline.ts:31`, and after §8.3 it does not.)

---

## 10. Tests

**Headless** (`test/core-requests.test.mjs`'s recording mock for core; each module's own headless file for R2):

| Test | Checks | Expected |
|---|---|---|
| RD1 (P1) | `Camera` reversed against std, n ∈ {0.05, 0.2, 0.5}, f = 8000: d at n and f; rows 0, 1, 3; P·P⁻¹; the block's offsets | d(n) = 1, d(f) = 0 within 1 ulp; rows equal; I within 1e-6 |
| RD2 (P2) | the six planes of P_rev·V and P_std·V for 100 seeded eyes | the same set within 1e-6 |
| RD3 (P4) | every pipeline descriptor, pass attachment and clear of R6's configs and of every stock module's batch, on a std engine | 1.3.5's, key for key (JSON) |
| RD4 (P3) | defaults on a reversed main pass, a reversed own pass, a chain's scene pass and `PipelineTargets` | `greater`, the target's format, cleared to 0 |
| RD5 (P7) | each refusal of §11 | the message, verbatim |
| RD6 (P3, P6) | each stock module's descriptors on a reversed engine: terrain colour and casters; text; sky and stars (and their WGSL's z); debug drawings; visibility's draws in a scene pass and a cascade; picking; the chain's screen passes | rev targets N_c or N≤_c; light targets `less`; formats right |
| RD7 (P5) | `ngViewDistance` in f32 (`Math.fround` each step) against f64, both conventions, s over [n, f], 10⁴ points | std: within the old formula's own error; rev: within 1e-6 relative |

**On a GPU** (Node/Dawn on `adapter=AMD` and `adapter=NVIDIA`, and Chrome; each run names its adapter):

| Test | Checks | Expected |
|---|---|---|
| RZ1 (P8) | RZ0's scene through the option: `init({ reversedDepth: true })`, the camera's option, the main pass and a chain's scene pass | P8's numbers; the std rows still fail (RZ0a), so the test is seen failing |
| RZ2 (P3, P5) | one scene of terrain, world text, sky, stars and the debug grid, 2 to 3 km from the origin, on a std and a reversed engine | the two pictures equal within 2/255 on 99.9 % of pixels; the rest only where std layers fought |
| RZ3 (P5) | the chain's readers (Outline, SSAO, Bokeh) and the aerial perspective: at the origin std against reversed; 2.5 km out, where std's own error is AX-35's, reversed against std at the origin | the same equality; at the origin, without the readers, the same picture bit for bit |
| RZ4 (§7.6) | picking two overlapping objects, at the origin and 2.5 km out | the nearer on both engines; at the origin world positions equal within 1e-3 relative, at depths that sum to 1; 2.5 km out the reversed hit within 1e-4 relative |
| RZ5 (P6) | the shadow suite's scene on a reversed engine | the cascades' depths and the receiver's picture equal std's |

**Mutants** (each must be caught):
- the default compare left `less`;
- a reversed clear left 1;
- the depth texture left `depth24plus`;
- P[14]'s sign flipped;
- the camera check skipped;
- the pass-convention check skipped (a terrain on a forgotten std scene pass must be refused);
- text's compare left `less-equal`;
- the sky at 0.999999 when reversed;
- the sky's ray from z = 1;
- `NG_DEPTH_FAR` left 1;
- the pick pass left standard on a reversed engine (it would pick the farthest);
- the picker's tie to the smaller depth;
- visibility's draws given `less` back.

**Every existing suite**, headless and on a GPU, runs unchanged on a std engine (P4).

---

## 11. Errors

Short, as thrown strings ship in the bundle.

| Where | When | Message |
|---|---|---|
| `NullGraph.updateCamera` | rev engine, std camera (the other way round is not refused: §6.5) | `NullGraph.updateCamera: this engine's depth is reversed; make the camera with { reversedDepth: true }.` |
| `Picker.pick` | the same, for the camera it is given (as built: its own name) | `Picker: this engine's depth is reversed; make the camera with { reversedDepth: true }.` |
| `Camera.updateProjection` | reversed, far not finite | `Camera: a reversed depth needs a finite far plane, not <f>.` |
| `compileRenderPipelineAsync` | `{ depth: false, reversedDepth: true }` | `<what>: reversedDepth describes a depth target; this one has none.` |
| `RenderPassNode` | main-screen pass given `reversedDepth` or `depthFormat` | `RenderPassNode "<name>": a main-screen pass takes the engine's depth; give reversedDepth to init.` |
| the same | `reversedDepth` or `depthFormat` without a depth attachment | `RenderPassNode "<name>": reversedDepth and depthFormat describe a depthStencilAttachment; this pass has none.` |
| the same, `RenderPipeline.render`, `PostChain.sceneAttachments` | a reversed target cleared to v ≠ 0 (a main-screen pass's: at `createPass`, and again when drawn) | `<who>: a reversed depth clears to 0, its far plane, not <v>.` |
| `createBatch`, `compileRenderPipelineAsync` | a main-screen pass given another format | `<what>: a main-screen pass draws into the engine's <format> texture, not <given>.` (1.3.1's, generalized) |
| the same | an own pass of declared format given another | `<what>: this pass's depth is <format>, not <given>.` |
| `createBatch`, `createBatchAsync` | a batch through the engine's camera into a depth pass of the other convention, compiled pipeline or not | `<what>: it projects with the engine's <reversed\|standard> camera into a <standard\|reversed> pass; give the pass reversedDepth: <true\|false>.` |
| `VisibilitySystem` | `hiZ` on a reversed engine | `VisibilitySystem: Hi-Z reads a standard depth; this engine's is reversed.` |

---

## 12. Touchpoints and build order

**Required engine touchpoints** (design-principles §14):
- **`Camera`, `EngineInitOptions`, `WebGPUContext`'s depth texture, `RenderPassConfig`/`RenderPassNode`,
  `BatchManager`'s defaults and checks, `updateCamera`.**
  - **The zero-change fallback** is what RZ0 does by hand: rewrite the camera's two entries, and draw a pass of your own
    in `depth32float`, cleared to 0, with `greater` batches.
  - **Why it is worse:** the main-screen pass cannot take `depth32float` (`BatchManager.ts:53`). Every stock module
    hard-codes the std compare or formula, so the terrain, the text and the Outline would have to be forked. That is
    Axion's position today, and why AX-35 waits.
- **No GPU struct changes.** The camera block keeps its 108 floats.

**Build order**, each phase ending in a picture checked on both GPUs:

| Phase | What | Exit |
|---|---|---|
| R0 | This design; RZ0 | Done 2026-12-07 (Results) |
| R1 | Core (§6): the camera, the option, the texture, the passes, the defaults and refusals, the check. RD1–RD5; RZ1 on the main pass and an own pass. Core's mutants | RZ1 passes on Node/AMD, Node/NVIDIA and Chrome/AMD; RD3 key for key; every headless suite and the core GPU suite unchanged |
| R2 | Writers and readers (§7, §8): text, sky, stars, debug drawings, visibility's draws and Hi-Z's refusal, picking, the chain, the composer, Outline, SSAO, Bokeh, aerial. RD6, RD7, RZ1 through a chain, RZ2–RZ5. The modules' mutants | All pass on the three hosts; every GPU suite unchanged on a std engine |
| R3 | Docs: `api/core.md`, `post.md`, `text.md`, `environment.md`, `night-sky.md`, `aerial-perspective.md`, `picking.md`, `agent-grid.md` (the debug drawings; `debug-ui.md` has only the widgets), `visibility.md` and `terrain.md` (it follows its pass); the guide and `llms.txt` (a paragraph); the tree's Reverse-Z ✅; a release note. The release (Q3), built in a clean worktree without the districts' uncommitted work | The release check; Axion can pin it |

**Deferred:**
- Hi-Z on a reversed depth (Q4): min-reduced, the test flipped, its own HZ checks;
- an infinite far (§9.4);
- reversed by default (Q2);
- a `depth32float` std engine.

**Sequencing with the tree.** `VisibilitySystem.ts` holds H1's uncommitted edits, and item 25 changes about ten lines
of it (§7.5). Whatever ships first, each commit is checked alone in a temporary worktree, as the README asks. The
districts' uncommitted work touches none of §4's files.

---

## 13. Beside it: Axion's other open requests (the "etc")

Read in this tree on 2026-12-07; all four are still open in 1.3.5.

| # | Asked | Today | Size |
|---|---|---|---|
| NG-25 (P1), its first half | `ShadowConfig.visibility` optional in the types; the shadows guide's §2 brought up to date | `shadows/types.ts:78` declares it required. `docs/api/shadows.md:85` still says "required — Phase 1 has no CPU caster path", though the runtime has made a system without one since 1.3.1 (R25) | a line and a paragraph |
| NG-25, its second half | `createBatch(pass, { pipeline, cameraBuffer, drawsOf: batch })`: a batch drawing another batch's instances and indirect arguments, never allocating or freeing them | Axion sets `indirectBuffer` by hand | small: `finishBatch`'s buffers and `clearBatch`'s ownership (`BatchManager.ts`) |
| NG-26 (P2) | a frame's GPU time inside its own command buffer | `GPUProfiler.begin()`/`end()` each submit a pass of their own (`profiler/GPUProfiler.ts:96-140`, submits at `:110` and `:140`), so the bracket includes waits between submissions | a design of its own |
| NG-30 (P2) | `VisibilitySystem.destroy()` takes its draw batches and culls out of their passes | it frees the buffers only (`VisibilitySystem.ts:720-738`): a pass still holding a batch draws freed buffers | a few lines, in H1's file |
| NG-42 (P2, item 24) | `createBatch({ group0 })`, or `group0: false` | `finishBatch` makes group 0 from the layout (`BatchManager.ts:369-378`) | small, the same function as NG-25's second half |

**Recommended (Q5):**
- take NG-25's first half and NG-30 into this release: both are sharp edges, and both are small;
- design NG-25's second half with NG-42, since both reshape what `finishBatch` owns;
- leave NG-26 for later.

---

## 14. Where this refines Axion's ask

| Axion asked (its NG-9 remainder, parts 1–5) | This design | Why |
|---|---|---|
| 1. A reversed projection on `Camera`, the far finite | The same (§6.1), and `updateCamera` checks it against the engine (§6.5) | a mismatch draws inside out |
| 2. The engine's depth texture in `depth32float` at init, with the main pass's check and the post passes following it | `init({ reversedDepth: true })` gives `depth32float` (§6.2); the check follows the engine's format; the chain's screen passes take it (§8.1) | one option: the format matters only reversed |
| 3. A compare option for the terrain's colour pipeline | None needed: it takes its pass's default (§7.1) | the pass knows; one place |
| 4. A compare and a depth format for world text | The compare follows its pass; the format is the pass's default (§7.2) | the same |
| 5. The Outline's distance from a reversed depth | `ngViewDistance`, one formula for both (§8.3), also given to custom effects (§8.2) | no branch, and Axion's helper can be the library's |
| — | The sky, stars, aerial, SSAO, Bokeh, picking, debug drawings and visibility's draws follow too; Hi-Z is refused | Axion uses none of them, but this library's other callers do |
| — | `RenderPassConfig.reversedDepth` and `depthFormat`; the refusals of §11 | the commonest mistakes fail loud |

**What Axion's half (its §4.2) becomes on this design:**
- `init(…, { reversedDepth: true })`;
- `new Camera(75, aspect, CAMERA_NEAR, 8000, { reversedDepth: true })`, and the follow camera's the same;
- its own scene pipelines may drop their compares to take `greater` from the pass, or give `greater` and
  `greater-equal` themselves;
- its skies at z = 0 under `greater-equal`;
- its chain with `gbuffer: { depth: 'depth32float' }`, and `sceneAttachments()` without `depthClearValue: 1`
  (refused) or with 0;
- `axionViewDistance` may wrap `ngViewDistance`.

---

## 15. Open questions

**All five decided 2026-12-07 as recommended:** "ok yes u can accept recommendation and continue". They are kept as
asked.

1. **Q1, the mechanism (§5).**
   - **(B) The convention on the engine and the pass (recommended):** every stock module follows, and the mistakes are
     refused.
   - **(A) Axion's five fields:** smaller, but null-graph's sky, picking, post and visibility silently break under a
     reversed camera.
2. **Q2, the default.**
   - **Opt-in now (recommended):** `reversedDepth: true`; 1.3.5's frames unchanged without it (P4).
   - **Reversed for every engine (D):** a breaking change, `deprecated-api.md` and a major version. It could follow once
     the opt-in has been used.
3. **Q3, the release and its order.** Hi-Z's 1.3.6 (item 23, Q2) still has H2, H3 and HS2 to go.
   - **(A) Build this next, as its own release; whichever is ready first ships first and takes 1.3.6 (recommended).**
     It is P1 for Axion's C19, whose C19.2 waits on it. Nothing waits on Hi-Z's H2 and H3: the city's draw path chose
     no Hi-Z (district Q3a), and Axion does not use it.
   - **(B) After Hi-Z:** this as 1.3.7.
   - **(C) One release with both.**
   **Superseded 2026-12-14 by the user:** one 1.3.6 with every item built: this, Hi-Z's H1 (H2 and H3 later), the
   districts' G1, NG-46 to NG-48 and the draw loop: "prepare for v1.3.6 release so tessel and others could consume".
4. **Q4, Hi-Z on a reversed engine.**
   - **(A) Refused now; after H3, a short design of its own (recommended):** min-reduction, the test flipped, HZ checks
     both ways.
   - **(B) Both conventions built into H2 and H3:** this touches H1's uncommitted work.
5. **Q5, the other open requests (§13).**
   - **(A) NG-25's first half and NG-30 in this release; NG-25's second half with NG-42 later; NG-26 later
     (recommended).**
   - **(B) Item 25 alone.**
   - **(C) All four designed now.**

---

## Results

### RZ0, AX-35 through 1.3.5's own engine (2026-12-07)

**What:** `test/spikes/depth/rz0-layers.mjs`, under Node/Dawn on each GPU, against this tree's `dist/` (core only is read).
- **The scene is G1's** (Axion's §3.1), the same seed:
  - a board, and seven layers 0.5 to 6 mm in front of it, at (2,070.37, 11.83, 3,039.61) m from the origin;
  - seen from 3, 12, 30 and 100 m, square on and at 45° and 70°, six jittered eyes a case;
  - near planes of 0.05, 0.2 and 0.5 m; far 8,000 m; 60°; 512 × 512.
- **Every draw goes through the library:** `Camera`, `updateCamera`, `createPass`, `createBatch`, `render`.
- **Two targets:**
  - the main-screen pass, the engine's `depth24plus`;
  - a pass of the spike's own with a `depth32float` attachment and `depthFormat: 'depth32float'` batches.
- **Two ways:**
  - **standard:** the camera as made, cleared to 1, `less`;
  - **reversed by hand:** the camera's P[10] and P[14] rewritten as §6.1's, viewProj and the inverses made again,
    cleared to 0, `greater`.
- **Counted:** of each layer's own pixels (a mask drawn without depth), the share the board wins.

**Run:**
- `NG_DAWN_FLAGS=adapter=AMD node test/gpu/run-harness.mjs test/spikes/depth/rz0-layers.mjs __RZ0__`, then
  `adapter=NVIDIA`;
- 1,008 rows each, in 2.5 s and 2.6 s (4.0 s with start-up);
- no WebGPU error;
- rows in `test/spikes/depth/out/rz0-{amd,nvidia}.json` (not committed).

At 12 m, square on, the share lost (%), by the layer's height over the board. "main" and "own32" counted the same in
every row, so one line stands for both:

| GPU (Dawn, D3D12) | Way | Near | 0.5 mm | 1 | 1.2 | 2 | 3 | 4 | 6 |
|---|---|---|---|---|---|---|---|---|---|
| AMD iGPU (gcn-5) | standard | 0.05 | 24.5 | 34.4 | 28.0 | 38.5 | 11.1 | 8.7 | 17.2 |
| | | 0.2 | 40.2 | 31.0 | 36.9 | 27.3 | 32.7 | 20.3 | 0 |
| | | 0.5 | 37.2 | 25.0 | 36.3 | 17.5 | 12.1 | 3.7 | 0 |
| GTX 1650 (turing) | standard | 0.05 | 24.7 | 34.1 | 28.0 | 38.6 | 11.1 | 8.7 | 17.1 |
| | | 0.2 | 40.3 | 30.9 | 36.8 | 27.2 | 32.7 | 20.3 | 0 |
| | | 0.5 | 37.3 | 24.9 | 36.4 | 17.5 | 12.1 | 3.8 | 0 |
| both | reversed by hand | every one | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

The thinnest layer that holds (at most 0.1 % lost at 0°, 45° and 70°), mm, the same on both GPUs and both targets:

| Way | Near | 3 m | 12 m | 30 m | 100 m |
|---|---|---|---|---|---|
| standard | 0.05 | over 6 | over 6 | over 6 | over 6 |
| | 0.2 | 6 | over 6 | over 6 | over 6 |
| | 0.5 | 2 | over 6 | over 6 | over 6 |
| reversed by hand | every one | 0.5 | 0.5 | 0.5 | 1 |

- **Checks** (3/3 on each GPU):
  - RZ0a: today's depth loses layer pixels at 12 m. The worst is 69.3 % on AMD and 69.4 % on NVIDIA, both the 0.5 mm
    layer at 70° with n = 0.2.
  - RZ0b: reversed, no layer of 1 mm or more loses over 0.1 % anywhere (worst 0.00 %).
  - RZ0c: reversed, 0.5 mm holds to 30 m (worst 0.00 %).
  - "main" and "own32" count the same in all 1,008 rows on each GPU.
- **Against G1:**
  - on the AMD iGPU every number at 12 m is G1's (Chrome), to the decimal;
  - on the GTX 1650, Dawn's counts are close to the AMD's, while G1's in Chrome differ: for the 0.5 mm layer at
    n = 0.05, 10.2 % in Chrome against 24.7 % under Dawn. The fight is real on both, and its rounding is the shader
    compiler's;
  - the reversed rows are 0 everywhere, as in G1.
- **Found:**
  - **The mechanism already works inside 1.3.5's render loop.** A reversed camera, a main pass cleared to 0 and
    `greater` batches hold every layer. What the library lacks is the option, the main pass's format and the stock
    modules' compares and formulas (§4).
  - **`depth24plus` acts as a 32-bit float under Dawn/D3D12 here** (§9.2): its standard rows equal `depth32float`'s,
    and its reversed main pass holds 1 mm at 100 m, which a 24-bit integer could not.
- **Not run:** Chrome (G1 covers raw WebGPU there); larger distances from the origin than 3.7 km; the stock modules (R2's
  RZ2–RZ5).
- **Re-checked 2026-12-07, with R1:** RZ0 now also counts the pixels where each layer itself is drawn (RZ0d). A pass that
  drew nothing would have lost nothing, so "nothing lost" needed it. On both GPUs every layer pixel was drawn, as the
  layer or as the board (0.00 % as neither), and the numbers above are unchanged.

### R1, the core (2026-12-07)

**Built** (uncommitted):
- `Camera`'s fifth argument, `{ reversedDepth }`, and its public field, read by `updateProjection`;
- `init`'s `reversedDepth`, the engine's `depth32float` texture, and the getters `engine.reversedDepth` and
  `engine.depthFormat`;
- a pass's `reversedDepth` and `depthFormat`, and a main-screen pass stamped by `createPass`;
- the defaults `'greater'` and the target's format; `PipelineTargets.reversedDepth`;
- the refusals of §11, the clear of a main-screen pass checked again when it is drawn, and `updateCamera`'s check.

Files: `core/Camera.ts`, `WebGPUContext.ts`, `types.ts`, `RenderPass.ts`, `NullGraph.ts`, `RenderPipeline.ts`,
`BatchManager.ts`.

**Headless:** `test/reversed-depth.test.mjs`, in `test:core`. All 14 checks pass:
- RD1: d(n) = 1 within 2⁻²³ and |d(f)| ≤ 10⁻⁹ at each near plane; P · P⁻¹ = I within 10⁻⁶.
- RD2: the planes agree within 2.6·10⁻¹¹ (f64) over 100 eyes up to 4 km out.
- RD3–RD5: the descriptors and refusals.
- `test:core`, `post`, `visibility`, `shadows`, `picking`, `text`, `environment` and `profiler` pass unchanged.

**On a GPU:** `test/depth-gpu/run.js`, the suite `depth`, RZ1 (RZ0's scene through the option):

| Host | RZ1a, the standard control at 12 m (worst lost) | RZ1b, RZ1c (reversed, worst lost) | RZ1e (drawn as neither) | RZ1d (main = own) |
|---|---|---|---|---|
| Node/Dawn, AMD gcn-5 | 69.3 % | 0.00 % | 0.00 % | every row |
| Node/Dawn, NVIDIA turing | 69.4 % | 0.00 % | 0.00 % | every row |
| Chrome, AMD gcn-5 | 69.3 % | 0.00 % | 0.00 % | every row |

- The core GPU suite passes 22/22 on both GPUs, unchanged.
- **Mutants:** `test/reversed-depth-mutants.mjs` (`npm run test:depth:mutants`) edits `dist/index.js` one rule at a
  time. On both GPUs the baseline is green and all 13 are killed:
  - C1: the default compare left `less`;
  - C2: the texture left `depth24plus`;
  - C3: P[14]'s sign flipped;
  - C4: P[10] left standard;
  - C5: the camera check skipped;
  - C6: the pass-convention check skipped;
  - C7: a reversed main pass cleared to 1;
  - C8: the draw-time clear check skipped;
  - C9: a main pass taken as standard;
  - C10: the main-pass format check left at `depth24plus`;
  - C11: a declared format not checked;
  - C12: a reversed own pass cleared to anything;
  - C13: the default format not the target's.
- **Found in R1:**
  - the one-way camera check (§6.5);
  - the draw-time clear check (§6.3);
  - RZ1e, the guard against a pass that draws nothing: RZ1 had the same hole as RZ0, and C1, C7, C9 and C13 are
    killed by it.

### R2, the modules (2026-12-07)

**Built** (uncommitted):
- **The writers (§7):** text's two systems, the sky and the stars, the debug drawings, visibility's draws (their
  compare now the pass's) and Hi-Z's refusal, and picking's pass and tie.
- **The readers (§8):**
  - the chain's scene depth and attachments, and its depth history's clear;
  - the composer's `NG_DEPTH_FAR` and `ngViewDistance`, and `DeclareContext.reversedDepth`;
  - Outline, SSAO and Bokeh;
  - the aerial perspective's apply and froxel rays.
- **`core/depthConvention.ts`:** `isReversedDepth(pass, engine)` and `nearerCompare(reversed, orEqual)`. The extras
  import core as types only, since a second copy of a core class breaks `instanceof`. So this helper imports nothing,
  and each extra bundles its own copy.
- **Axion's NG-30 and NG-25's first half (§13).**

Files:
- `core/depthConvention.ts`, `core/index.ts`;
- `text/labelStore.ts`;
- `environment/envShaders.ts`, `EnvironmentSystem.ts`, `nightShaders.ts`, `StarField.ts`, `aerialShaders.ts`,
  `AerialPerspective.ts`;
- `debug-ui/agentDrawing.ts`, `gridDrawing.ts`;
- `visibility/VisibilitySystem.ts`;
- `picking/Picker.ts`, `pickMath.ts`;
- `post/Effect.ts`, `ShaderComposer.ts`, `TransientPool.ts`, `PostChain.ts`, `Outline.ts`, `SSAO.ts`, `Bokeh.ts`;
- `shadows/types.ts`;
- `docs/api/shadows.md`.

**Headless:** `test/reversed-depth-modules.test.mjs`, in `test:depth` with RD1–RD5. All 14 checks pass.
- **RD6:** each stock module's descriptors and WGSL on a reversed engine, through a recording device. Light views stay
  `less depth24plus`. It also covers the refusals and NG-30.
- **RD7:** `ngViewDistance` in f32 against f64, 10⁴ points over [n, 8000]:

| near | std, new: worst / RMS | std, old formula: worst / RMS | reversed: worst |
|---|---|---|---|
| 0.05 | 4.65·10⁻³ / 5.62·10⁻⁴ | 1.11·10⁻² / 1.23·10⁻³ | 1.36·10⁻⁷ |
| 0.2 | 1.33·10⁻³ / 1.50·10⁻⁴ | 2.34·10⁻³ / 2.25·10⁻⁴ | 1.41·10⁻⁷ |
| 0.5 | 4.63·10⁻⁴ / 6.23·10⁻⁵ | 1.28·10⁻³ / 1.67·10⁻⁴ | 1.40·10⁻⁷ |

**On a GPU:** `test/depth-gpu/run.js` and `scenes.js`, 32 checks, all passing on every host:

| Host | Checks | RZ1: worst lost at 12 m | RZ2: apart | RZ3 at the origin: chain / aerial | RZ3 2.5 km out: chain / aerial | RZ4: hit off, origin std / rev; 2.5 km rev | RZ5: cascades worst; picture apart |
|---|---|---|---|---|---|---|---|
| Node/Dawn, AMD gcn-5 | 32/32, 23 s | 69.3 % on std; 0.00 %, 0.00 % reversed | 0.000 % | 0.000 % / 0.000 % | 0.007 % / 0.001 % | 4.00e-6 / 2.68e-7; 9.69e-6 | 0; 0.000 % |
| Node/Dawn, NVIDIA turing | 32/32, 21 s | 69.4 % on std; 0.00 %, 0.00 % reversed | 0.000 % | 0.000 % / 0.000 % | 0.007 % / 0.001 % | 4.00e-6 / 2.68e-7; 9.69e-6 | 0; 0.000 % |
| Chrome, AMD gcn-5 | 32/32 | 69.3 % on std; 0.00 %, 0.00 % reversed | 0.000 % | 0.000 % / 0.000 % | 0.007 % / 0.001 % | 4.00e-6 / 2.68e-7; 9.69e-6 | 0; 0.000 % |

- **The devices:** `amd gcn-5 D3D12 driver version 31.0.12002.1002` and `nvidia turing D3D12 driver version
  32.0.15.8183` under Dawn; Chrome reports `amd gcn-5`.
- **Logged, not checked:**
  - 2.5 km out, the standard engine's hit is 1.43e-3 of its distance off on every host (RZ4).
  - Its chain picture there is 0.070 % (AMD) to 0.202 % (NVIDIA) apart from its picture at the origin; the reversed
    engine's is 0.007 % (RZ3).
- **Earlier runs on the full checkout** (with the other threads' uncommitted work) agree: the mutants' baselines on
  both GPUs, and Chrome's depth suite run alone.

**Mutants:** M1–M8 edit the modules' bundles. On both GPUs the baseline (60 checks) is green, and all 21, C1–C13 and
M1–M8, are killed:
- M1: text's compare left `less-equal`;
- M2: the sky at 0.999999 when reversed;
- M3: the sky's ray from z = 1;
- M4: `NG_DEPTH_FAR` left 1;
- M5: the pick pass left standard;
- M6: the picker's tie to the smaller depth;
- M7: visibility's draws given `less` back;
- M8: the aerial perspective's sky test left standard.

M3 and M6 are caught headless only. A ray from the near plane points the same way, losing only precision, and a tie
needs two hits at one distance from the pixel. RZ2–RZ5 also catch C1, C3 and C13.

**Found in R2:**
- **The design, amended:**
  - a sky target over a `depth32float` depth of one's own gives `depthFormat` (§7.3);
  - only `precompile` needed the engine's format (§8.1);
  - the Picker's refusal names the Picker (§11).
- **To compare two conventions picture for picture, the scene must be one only the depth can change.** Each of
  these made the first runs fail for reasons that were not the modules':
  - **Clipping:** clipping against the near and far planes is the one step of drawing that differs between
    conventions (z is tested against 0 and w, which swap). x, y and w are the same on both, and so is everything
    interpolated from them. RZ3's ground first crossed both planes, and its far checker flipped 1.2 % of pixels. It is
    now strips between the planes. The controls, the pictures without readers, are equal bit for bit.
  - **Contacts:** surfaces that meet at equal depth (a box on the ground) fight, and rounding picks a different winner
    in each convention. RZ3's boxes stand 5 cm off the ground.
  - **The standard depth's own error 2.5 km out:** 1.4·10⁻³ of the distance (RZ4). It shows in SSAO's contact
    shading. 2.5 km out, the standard engine's picture is 0.070 % (AMD) to 0.202 % (NVIDIA) of pixels apart from its
    picture at the origin, over 2/255; the reversed engine's is 0.007 %. So the standard engine is the oracle at the
    origin only, and 2.5 km out the reversed engine is held to the standard picture at the origin.
  - **Large world coordinates:** one GPU interpolates them more coarsely. A checker shaded from them 2.5 km out came
    out 3/255 to 4/255 off. RZ3 shades from coordinates local to its set.
- **`Primitives.createPlane` builds both faces of its quad, and a batch culls none by default.** So in any pass with
  a depth the two coplanar faces fight, and where the down face wins the ground is unlit. The shadow suite's scene
  pass has no depth, so its up face, drawn last, shows. RZ5 keeps the up face. This is older than item 25 and outside
  it, and is reported.

### R3, the docs and the release check (2026-12-07)

**Written** (uncommitted):
- `api/core.md`: "A reversed depth (1.3.6)", with the measurement, the option and the camera, the engine and its
  batches, a pass of one's own, the refusals, the stock modules and the helpers. Also the cheat sheet's rows and the
  two properties.
- `api/post.md`: the scene attachments in `depth32float`, `NG_DEPTH_FAR` and `ngViewDistance(d)`, and
  `DeclareContext.reversedDepth`.
- A paragraph or a row each in `text.md`, `environment.md`, `night-sky.md`, `aerial-perspective.md`, `picking.md`,
  `agent-grid.md`, `visibility.md` (with NG-30) and `terrain.md`. `shadows.md` took NG-25's in R2.
- The agent guide's "A reversed depth" (§5), `llms.txt`'s Core line, and the tree's Reverse-Z ✅ v1.3.6.
- [`release-1.3.6.md`](./release-1.3.6.md).

**The release check** ran on 1.3.4's commit plus item 25's changes alone, in a temporary worktree. The city's 1.3.5
shares three of item 25's files (`package.json`, the agent guide and its `llms.txt`), and only item 25's hunks of
those went in. Hi-Z H1's two comment hunks in `VisibilitySystem.ts` were left out. Results:
- the eighteen headless suites there exit 0, and `tsc` passes;
- `npm run test:gpu`, the whole GPU sweep on a standard engine, on the same tree:
  - **Node/AMD:** all 21 suites pass.
  - **Node/NVIDIA:** 20 pass. `inference` fails two of A29's checks with ONNX Runtime 1.29's graph-capture fault,
    `Cannot set properties of undefined (setting 'Symbol(gpuBufferMetadata)')` (`agents-ort-design.md` §14,
    decision 5). A29 asks for capture on purpose, and item 25 changes nothing a standard engine sends to the GPU
    (RD3).
  - **Chrome/AMD** (`npm run test:gpu:browser`): shadows, sky, visibility, loaders, core, depth and onnx pass. Claude
    Code then stopped the run for low system memory, during `inference`, so Chrome's other suites are still to run.
- the production build: core 11,911 B min+gzip, 686 B over 1.3.5's; the modules +76 to +258 B; shadows and
  terrain-draw unchanged. npm's 1.3.5 bundles are 1.3.4's production build, byte for byte, so H1 did not ship.

**Not done:**
- The version (1.3.6), the agent kit's manifest, the commits, the tag and the publish: each waits on the user.
- Chrome's GPU suites after `onnx`: they run once memory is free.
