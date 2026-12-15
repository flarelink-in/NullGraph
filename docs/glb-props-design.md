# A prop as its file says: GLBParser's materials and mirrors, the stock normal, the builders' indirect light (TS-9, TS-12, TS-13, TS-14): design

**Draft 1, 2026-12-15.** Asked by the user on 2026-12-15: "could u pickup some request by tessel raised". Read as the
four requests Tessel wrote up and left waiting on the user's word (its `docs/work/now.md`, 2026-12-15): TS-9, TS-12,
TS-13 and TS-14. All four change what a plain null-graph page draws from a GLB. Spike P0 ran the same day (Results).
No library code; nothing committed.

| | |
|---|---|
| **Parents** | Loaders: `GLBParser` (`src/extras/loaders/GLBParser.ts`), [`api/loaders.md`](./api/loaders.md). Materials: the shared fragments (`src/extras/materials/materialFragments.ts`), the builders, [`api/materials.md`](./api/materials.md). Environment: [`api/environment.md`](./api/environment.md) §6. [`design-principles.md`](./design-principles.md) §14, §15 |
| **Asked by** | Tessel's TS-9 (P1), TS-12 (P1), TS-13 (P2) and TS-14 (P2), in its [`null-graph-requests.md`](D:/orion-realms/tessel/docs/null-graph-requests.md) §5, §9, §10 and §11, written up 2026-12-13 to 2026-12-15 and not raised. Taken up here at the user's word above, as plan item 29 |
| **Found beside them** | P0: `ToonMaterial` writes its two texture flags one float past where WGSL reads them (§9.1), so a toon albedo map never shows and its normal map follows the albedo flag. `StandardPBRMaterial.updateUniforms` resets `mapFormat` (§9.2). Lambert's and Toon's builders share TS-14's fault (§8) |
| **Spike** | [`test/spikes/props/`](../test/spikes/props/): `p0-faults.mjs` (headless: TS-9, TS-13, TS-14's text, the uniform layouts); `p0-gpu.mjs` (Dawn: TS-12's NaN at its source and in Tessel's light, TS-12's flag against 1.3.6, TS-14's compile) |
| **Phase** | P0, G1, G2 and G3 done 2026-12-15 (Results); released as 1.3.7 the same day ([`release-1.3.7.md`](./release-1.3.7.md)) |
| **Status** | **Decided 2026-12-15 by the user: Q1–Q4 as recommended** (all six; the frame from N where NaN; the inverse transpose where needed; `GLBData.materials` with an index). **Q5 and Q6 decided 2026-12-15 by the user, as recommended:** the parser's line 4,000 B and the entry's 10,000 B; 1.3.7 with item 29 alone |

---

## 1. Purpose

Four requests, one path: a GLB loaded by `GLBParser` and drawn by the stock builders and materials, as a game made with
null-graph draws it. Tessel's comparison page (its K1X, `frontend/test/gpu/plain.ts`) is that page; it works around
three of the four, about 90 lines.

- **TS-9 (P1), a primitive's material.** `RawGeometryData` carries each primitive's texture URLs, and neither its
  material's index nor its factors. A prop of factors only (most props without textures, every prop Tessel makes)
  draws untinted. Asked: the index, and the base colour, metallic, roughness and emissive factors, glTF's defaults
  where absent. Additive.
- **TS-12 (P1), the PBR normal is NaN where a triangle's UVs give no tangent.** `getNormalFromMap` builds its tangent
  from the UVs' screen derivatives and normalizes it with no guard, for every material, with a normal map or without.
  Where v does not change across a pixel (UVs of no area, a strip of zero width, no UVs at all) the tangent is the
  zero vector, and N is NaN. Asked: (1) N the vertex normal when the material has no normal texture, as the toon
  fragment does; (2) with a normal texture, a tangent from the normal alone where the UVs give none.
- **TS-13 (P2), a mirrored node draws inside out.** `bakeTransform` keeps each triangle's corner order whatever the
  node's determinant; glTF says a negative determinant makes the front faces clockwise. Normals go through the matrix's
  3×3 part, not its inverse transpose, so under a scale that differs by axis they lean off their faces. Asked: the
  triangles reversed where the determinant is negative, and normals by the inverse transpose, normalized.
- **TS-14 (P2), `buildPBRShader` leaves out the `indirect` layout's WGSL.** Its fragment calls the layout's functions
  and the module does not define them, so the environment guide's direct path does not compile. Asked: write out
  `config.indirect`'s structs and logic, as `buildMaterialFragment` does.

**The single most important pre-existing fact.** Other programs depend on these outputs byte for byte where they are
right. `loaders-compat.test.mjs` holds `GLBParser`'s whole output to an earlier build's across a corpus; Axion bakes its
models from `GLBParser.parse` (`packages/model/src/bake.ts:339`); the films' scenes and Tessel's K1X compare frames.
So each fix is drawn to change only what is wrong today:

- a file without a mirrored node, or a node whose scale differs by axis, parses to the same bytes (§5);
- a pixel whose normal is not NaN today draws the same bytes (§7, measured in G1);
- a builder's module without `indirect` draws the same (§8).

**The second fact (P0).** The NaN is not always black. With the stock fallback light, every term that reads N passes
through `max(…, 0)`, which returns 0 for NaN on both GPUs here: the face draws in its ambient alone, dim, not black.
With the environment's image-based light the NaN reaches the colour, and the pixel is black. P0's box: 100 % black on
the AMD iGPU, 24.4 % (speckled) on the GTX 1650 where rounding leaves the interpolated v uneven, 100 % on both with no
UVs. Tessel's lantern showed the same, in Chrome.

**Non-goals.**
- Material textures' samplers, `texCoord` sets, `KHR_texture_transform`, and extensions (`KHR_materials_emissive_strength`
  among them). The texture URLs stay as they are.
- A `StandardPBRMaterial` made from a GLB material, and an emissive term in the PBR fragment (it has none): a page maps
  the factors itself. Deferred.
- `loadMerged` keeping materials (a merged mesh with a range per material, drawn with 1.3.6's `firstIndex`). Deferred.
- A skinned primitive's mirror: `GLBParser` does not bake skinned nodes; its joints decide (glTF ignores the node's
  transform). Not changed.
- Primitives without indices, and modes other than triangles: `GLBParser` reads neither today. Not changed.
- Tangents from a file's `TANGENT` attribute. Not asked.
- The fallback normal texel's lean. The 1×1 fallback is (128, 128, 255) in `rgba8unorm`, so a material without a normal
  map gets N leaning atan(√2/255) ≈ 0.32° off the vertex normal on every pixel. Removing it changes 15 to 32 % of a
  NaN-free PBR frame by 1/255 (P0, §7). Not changed (Q2).

---

## 2. Definitions, and what must hold

### 2.1 A baked node (TS-13)

A non-skinned primitive under a node whose world matrix W has the linear part A (3×3) and the translation t. Its
vertices p_i, n_i, its triangles (a, b, c). Baked today: p′ = A p + t, n′ = A n (not normalized), triangles kept.

- d = det A. glTF: a triangle's front is counter-clockwise where d > 0, clockwise where d < 0.
- A is **conformal** when its columns are orthogonal and of one length s: A = s·R with R orthogonal (det R = ±1). Then
  A⁻ᵀ = A / s², parallel to A: today's normal already points the right way.
- A is **singular** when |d| is 0 to rounding (a node scaled to nothing on an axis). It has no inverse transpose.

The fix:
- **(W)** d < 0: each triangle (a, b, c) becomes (a, c, b). Otherwise kept.
- **(N)** A conformal or singular: n′ = A n, as today, to the byte. Otherwise n′ = normalize(A⁻ᵀ n).

Since (Au) × (Av) = d·A⁻ᵀ(u × v), a baked triangle's winding normal is d·A⁻ᵀ f for its file normal f. Swapping two
corners where d < 0 makes it |d|·A⁻ᵀ f, on the side of A⁻ᵀ n for a flat face. That is why (W) and (N) together keep a
face's front.

| | Property | Checked by |
|---|---|---|
| P1 | For a flat face (each corner's normal the face's), the baked winding's front agrees with every baked corner normal, for every invertible A | PR1: the box under P0's eight nodes and 200 seeded random A |
| P2 | For a flat face, the angle between each baked normal and the baked face's normal line is ≤ 0.01° | PR1 |
| P3 | A conformal, d > 0: `vertices` and `indices` equal 1.3.6's byte for byte. Conformal, d < 0: `vertices` equal; `indices` are 1.3.6's with each triangle's second and third swapped. Singular: both equal | PR1, against 1.3.6's `dist/loaders.js` |
| P4 | Skinned primitives unchanged; `MathUtils.transformNorm`, which is public, unchanged | PR1 |

### 2.2 The stock normal (TS-12)

In a fragment: P the interpolated world position, n the interpolated world normal (finite, not zero), uv, and t the
tangent-space normal sampled from the normal texture (×2 − 1). N = normalize(n); Q1 = dpdx(P), Q2 = dpdy(P);
st1 = dpdx(uv), st2 = dpdy(uv). Today: T = normalize(Q1·st2.y − Q2·st1.y), B = −normalize(N × T), N_out =
normalize([T B N]·t). Where v does not change across the pixel, T is NaN, and so is N_out.

The fix (Q2's (a)): where T and B are both finite, as today. Where either is not, T and B are built from N alone: the
branchless orthonormal basis of Duff et al. (2017), T_N ⟂ N, B = −N × T_N. "Finite" is read from the bits (an exponent
of all ones is NaN or infinity), not from a length: a tolerance would change pixels that are finite today, and a
compiler may fold `x != x` away (WGSL lets it assume NaNs absent); it cannot fold a bitcast.

| | Property | Checked by |
|---|---|---|
| P5 | N_out is finite on every pixel of the box with UVs of area, of no area, and none; PBR with and without a normal map; Toon with a normal map | PG1, the P0 detector: 0 pixels |
| P6 | Where today's N_out is finite, the frame is today's byte for byte | PG2: the box with UVs of area, against 1.3.6's helper |
| P7 | In Tessel's light (lit, and the image-based light), the box with UVs of no area or none has no black pixel | PG3 |

### 2.3 The builders' layouts (TS-14)

For each builder (`buildPBRShader`, `buildLambertShader`, `buildToonShader`) and each subset of {`lighting`,
`indirect`, `aerial`}: the module holds the lighting layout's WGSL, then the indirect layout's, then the aerial
layout's, as `buildMaterialFragment` does (`materialFragments.ts:634-644`).

| | Property | Checked by |
|---|---|---|
| P8 | Every builder compiles with every subset: 3 × 8 modules, no error | PR3 (every function called is defined); PG4 (the device compiles them) |
| P9 | Without `indirect`, a builder's module is 1.3.6's but for §7's normal functions and WGSL's comments (§9.1 corrects the toon struct's) | PR3 (the helpers cut out and comments removed, the text's hash against 1.3.6's) |

A page that worked around TS-14 by handing the environment's WGSL in through `lighting` (Tessel's plain page) declares
it twice after the fix, and its module fails to compile ("redefinition"). It drops the workaround when it moves. No
shim: it would keep a dual path for one page, against [the project's rule on legacy paths](./design-principles.md).

### 2.4 A primitive's material (TS-9)

| | Property | Checked by |
|---|---|---|
| P10 | Each material's factors are the file's, or glTF's defaults where the file leaves them out: base colour (1, 1, 1, 1), metallic 1, roughness 1, emissive (0, 0, 0); with Q4's (a), double-sided false, alpha mode `OPAQUE`, cutoff 0.5 | PR2 |
| P11 | A primitive's index names its material; a primitive without one has none, and glTF's default material applies | PR2 |
| P12 | Every field 1.3.6 returned is unchanged (P3 aside): the corpus compared with `materials` and `material` set aside, as `nodes` and `node` are | PR2; the corpus run (G3) |

---

## 3. Integration facts

Each read in the checkout at `581a35b` (1.3.6) on 2026-12-15, unless it names another repository.

| # | Fact | Where |
|---|---|---|
| F1 | `processNode` bakes each non-skinned node's world matrix into its primitives (`bakeTransform`), keeping every triangle's corner order | `src/extras/loaders/GLBParser.ts:55-94`, `:96-110` |
| F2 | Normals go through `MathUtils.transformNorm`: the 3×3 part as it is, not normalized | `src/extras/loaders/MathUtils.ts:59-66`; called at `GLBParser.ts:105` |
| F3 | `MathUtils` is public: `export * from "./MathUtils"` in the loaders entry | `src/extras/loaders/index.ts:4` |
| F4 | glTF 2.0, on meshes: "the determinant of the node's global transform defines the winding order of that primitive" | the glTF 2.0 specification, as Tessel's §10 quotes it |
| F5 | `RawGeometryData` has texture URLs and no material index or factor; the parser reads only a material's textures | `src/extras/loaders/types.ts:5-28`; `GLBParser.ts:190-211` |
| F6 | `GLBData.nodes` with `RawGeometryData.node` is the pattern for "the file's list, and an index into it" | `types.ts:20-25`, `:62-63`; `GLBParser.ts:50`, `:83` |
| F7 | `loadMerged` returns one mesh with no texture URLs, and no `nodes` or `imageUrls` | `GLBParser.ts:243-304` |
| F8 | The corpus test compares the whole output, deep, with `nodes` and `node` set aside | `test/loaders-compat.test.mjs:19-37` |
| F9 | Axion's model bake parses with `GLBParser.parse` | `axion-engine/packages/model/src/bake.ts:7`, `:339` |
| F10 | The loaders guide records both losses: no colour factors; no inverse transpose for rest normals | `docs/api/loaders.md:5-6`, `:75-76`; Cycle D's phase 1 results (`agents-animated-models-design.md`, "Known limitations") name the cow's head |
| F11 | `getNormalFromMap` normalizes the tangent with no guard. `getToonNormal` returns the vertex normal when `hasNormalTexture < 0.5`, then does the same | `src/extras/materials/materialFragments.ts:183-192`, `:224-238` |
| F12 | The PBR fragment calls `getNormalFromMap` for every material. `PBRShaderCode`, exported, carries its own copy | `materialFragments.ts:489`; `PBRShaderCode.ts:108-123`, `:148` |
| F13 | The builders take the helpers verbatim from `materialFragments.ts`, as visibility does | `PBRShaderChunks.ts:3`, `:53-54`; `ToonChunks.ts:3`, `:60`; `VisibilitySystem.ts:581` |
| F14 | Without a normal map, materials bind the 1×1 fallback (128, 128, 255) in `rgba8unorm`: t = (1/255, 1/255, 1) | `src/core/TextureManager.ts:123`, `:150`; `StandardPBRMaterial.ts:28`; `ToonMaterial.ts:80` |
| F15 | PBR's uniform is 32 B, its last float `padding` (byte 28); `StandardPBRMaterial` writes 0 there | `materialFragments.ts:132-144`; `StandardPBRMaterial.ts:36-42` |
| F16 | `StandardPBRMaterial.updateUniforms` writes 0 into `mapFormat` (byte 24) | `StandardPBRMaterial.ts:76-81` |
| F17 | WGSL lays out `ToonMaterialParams` with `outlineEnabled` at byte 60 (packed after `outlineColor`'s 12 bytes), `hasAlbedoTexture` at 64, `hasNormalTexture` at 68, size 80. `ToonMaterial` writes the flags at bytes 68 and 72, 84 B in all, in its constructor and in `updateUniforms`. The struct's comments assume a `vec3` takes 16 bytes | `materialFragments.ts:111-129`; `ToonMaterial.ts:52-64`, `:111-124`; P0 (wgsl_reflect) |
| F18 | `ToonMaterial.updateUniforms` writes white as the base colour when none is given | `ToonMaterial.ts:110` |
| F19 | Basic, Lambert, Emissive and Matcap write their flags where WGSL reads them | P0 (wgsl_reflect, against each class's writer) |
| F20 | The three builders write the `lighting` and `aerial` layouts' WGSL and not `indirect`'s | `PBRShaderBuilder.ts:64-77`; `LambertShaderBuilder.ts:27-31`; `ToonShaderBuilder.ts:69-73` |
| F21 | `buildMaterialFragment` writes lighting, indirect, aerial, in that order | `materialFragments.ts:634-644` |
| F22 | The environment guide shows `buildPBRShader({ useSkinning: false, lighting, indirect })` | `docs/api/environment.md:471` |
| F23 | U8 composes the indirect layout with `buildMaterialFragment` only; no test builds a builder with `indirect` | `test/environment-ibl.test.mjs:228-230` |
| F24 | Tessel's plain page reads the factors itself (TS-9), reverses mirrored nodes' triangles (TS-13) and hands the environment's WGSL in through `lighting` (TS-14) | Tessel's `frontend/test/gpu/plain.ts:72-99`, `:144-147`, `:172-181` |
| F25 | Size lines: the loaders' parser 3,500 B (3,414 B measured), the entry 9,300 B (9,106 B), min+gzip | `test/loaders-api.test.mjs:25`; run 2026-12-15 |
| F26 | The test site's four `ToonMaterial`s pass no albedo or normal map | the site's `3DGeometryWithLighting.ts:22`, `ClusteredForwardDemo/index.ts:74`, `3DToonMaterial.ts:22`, `HerdWolvesCoevo/index.ts:499` |

---

## 4. Data model

```ts
/** A glTF material's factors, glTF's defaults filled in (the file's `materials`, in order). */
export interface GLBMaterial {
    name?: string;
    baseColorFactor: [number, number, number, number];
    metallicFactor: number;
    roughnessFactor: number;
    emissiveFactor: [number, number, number];
    // Q4's (a):
    doubleSided: boolean;
    alphaMode: 'OPAQUE' | 'MASK' | 'BLEND';
    alphaCutoff: number;
}

export interface GLBData {
    // …as today, and:
    /** The file's materials, in its order; empty when it has none. Not set by `loadMerged`. */
    materials?: GLBMaterial[];
}

export interface RawGeometryData {
    // …as today, and:
    /** The primitive's material, an index into `GLBData.materials`; absent when the file names none. */
    material?: number;
}

/** glTF's default material: what a primitive without `material` is drawn with. */
export const GLB_DEFAULT_MATERIAL: Readonly<GLBMaterial>;
```

No GPU struct changes under Q2's (a). The toon uniform's writer moves two floats to where WGSL reads them (§9.1); the
struct stays as it is.

---

## 5. `GLBParser`: a mirrored node, and its normals (TS-13)

Per node, once: the linear part A of `worldMatrix`, d = det A, and whether A is conformal (its columns' squared lengths
within 1e-5 of their mean, their dot products within 1e-5 of it) or singular (|d| ≤ 1e-12 of that mean to the power
3/2). `bakeTransform` then:

```ts
// positions: unchanged (transformPos)
// normals:
//   conformal or singular → MathUtils.transformNorm(n, matrix), as 1.3.6 (to the byte)
//   otherwise             → normalize(cof(A)·n)·sign(d), which is normalize(A⁻ᵀ n)
// indices: d < 0 → swap the second and third of each triangle (in the primitive's own copy)
```

The cofactor matrix needs no division, and its sign is d's, so `sign(d)` restores A⁻ᵀ's direction. The arithmetic is
in JavaScript's doubles, stored as `Float32Array` as today.

- **What changes, by node.** A mirrored node: its indices. A node whose scale differs by axis, or a sheared one: its
  normals, now perpendicular to their faces. Every other node: nothing.
- **Its consumers.** The rigid bake reads the parsed rest vertices (`bakeRigidAnimation`), so a mirrored part's winding
  and an unevenly scaled part's normals change there too, rightly. The cow of the site's Herd & Wolves has such a head
  (F10): its normals change, and so would a film of it.
- **Tolerances.** Float32 rounding leaves a rotation's columns equal to about 1e-7; four levels of `MathUtils.multiply`
  stay well within 1e-5. A scale of (1, 1.0001, 1) counts as uneven, and gets the (correct) inverse transpose.

Option (Q3's (b)): the inverse transpose for every node, always normalized. Simpler (no conformal test), and Tessel's
words. It changes the last bits of every rotated node's normals, and makes a uniformly scaled node's normals unit
(today they have length s; every stock fragment normalizes). That breaks P3 for most files of the corpus.

---

## 6. `GLBParser`: a primitive's material (TS-9)

`parse` reads `gltf.materials` once into `GLBData.materials`, glTF's defaults filled in, and `extractPrimitive` sets
`material` from `primitive.material`. The texture URLs stay as they are (each primitive's, from its material).

```ts
const readMaterial = (m: any): GLBMaterial => {
    const pbr = m.pbrMetallicRoughness ?? {};
    return {
        ...(m.name !== undefined ? { name: m.name } : {}),
        baseColorFactor: pbr.baseColorFactor ?? [1, 1, 1, 1],
        metallicFactor: pbr.metallicFactor ?? 1,
        roughnessFactor: pbr.roughnessFactor ?? 1,
        emissiveFactor: m.emissiveFactor ?? [0, 0, 0],
        doubleSided: m.doubleSided ?? false,
        alphaMode: m.alphaMode ?? 'OPAQUE',
        alphaCutoff: m.alphaCutoff ?? 0.5,
    };
};
```

A page then reads `data.materials[mesh.material]`, or `GLB_DEFAULT_MATERIAL` where `material` is absent.
`doubleSided` matters to a page that culls back faces, as Tessel's does (`cullMode: 'back'`); `alphaMode` and
`alphaCutoff` to one that sorts or clips. They cost one line each.

Option (Q4's (b)): the four factors on each `RawGeometryData`, as Tessel's words have it (`baseColorFactor`, … on the
mesh), and the index. Each primitive carries its own copy; `RawGeometryData` grows five fields where it would grow one.

---

## 7. The stock normal (TS-12)

The PBR helper, as it would read (the toon helper's normal-map path takes the same two lines; `PBRShaderCode`'s copy
the same):

```wgsl
fn getNormalFromMap(uv: vec2<f32>, worldPos: vec3<f32>, worldNormal: vec3<f32>) -> vec3<f32> {
    let tangentNormal = textureSample(texNormal, samp, uv).xyz * 2.0 - 1.0;
    let Q1 = dpdx(worldPos); let Q2 = dpdy(worldPos);
    let st1 = dpdx(uv);      let st2 = dpdy(uv);
    let N = normalize(worldNormal);
    let T0 = normalize(Q1 * st2.y - Q2 * st1.y);
    let B0 = -normalize(cross(N, T0));
    // Where the UVs give no tangent (v unchanged across the pixel), T0 is NaN: a frame from N alone (Duff et al. 2017).
    let s = select(-1.0, 1.0, N.z >= 0.0);
    let a = -1.0 / (s + N.z);
    let TN = vec3<f32>(1.0 + s * N.x * N.x * a, s * N.x * N.y * a, -s * N.x);
    let ok = all((bitcast<vec3<u32>>(T0) & vec3<u32>(0x7f800000u)) != vec3<u32>(0x7f800000u))
          && all((bitcast<vec3<u32>>(B0) & vec3<u32>(0x7f800000u)) != vec3<u32>(0x7f800000u));
    let TBN = mat3x3<f32>(select(TN, T0, ok), select(-cross(N, TN), B0, ok), N);
    return normalize(TBN * tangentNormal);
}
```

- No branch, no new uniform, no new binding; the derivatives and the sample stay where they are (uniform control flow).
  About 20 ALU operations a pixel on top of a BRDF of a few hundred.
- Without a normal map, a pixel whose UVs give no tangent gets the fallback texel's 0.32° lean in the direction of T_N
  instead of NaN: the lean every other pixel of the material has, in another direction.

**Options (Q2).**
- **(a) the frame from N alone, where the UVs' frame is not finite (recommended).** Every NaN goes, with or without a
  normal map, in PBR and Toon, and every other pixel stays (P6).
- **(b) also Tessel's first ask, a `hasNormalTexture` flag in PBR's `padding` float.** N = the vertex normal without a
  normal map, as toon does. It saves the sample and the derivatives where there is no map. But it is not "a picture
  without a NaN does not change": P0 measured 3,380 of the box's 10,486 pixels changed by 1/255 under the fallback
  light (both GPUs), and 1,968 (AMD) and 1,558 (NVIDIA) under Tessel's light, all from the fallback texel's lean. And a
  page that writes PBR's uniform itself, as the struct allows, has 0 in that float: its normal map would switch off.
- (c) the flag alone would leave the NaN where a material has a normal map.

---

## 8. The builders' layouts (TS-14)

Each of the three builders writes `config.indirect`'s structs and logic after the lighting layout's, before the aerial
one's, appended to the lighting line so that a module without `indirect` keeps its text (P9). Lambert's and Toon's
builders have TS-14's fault too (P0: "unresolved call target 'getIndirectDiffuse'"), so all three, in one change.

The test (PR3) builds each module for the eight subsets and checks that every function its fragment calls is defined
in it, and the GPU suite compiles all 24 (PG4). U8's composition stays as it is.

---

## 9. Found beside them

### 9.1 `ToonMaterial`'s flags, one float off

WGSL packs a `f32` into the four bytes after a `vec3<f32>`, so `outlineEnabled` sits at byte 60, not 64 as the struct's
comment says, and each later member four bytes earlier (F17). `ToonMaterial` writes by the comment. The shader reads:

| WGSL member | Byte | What `ToonMaterial` put there |
|---|---|---|
| `outlineEnabled` | 60 | 0 (a pad) |
| `hasAlbedoTexture` | 64 | 0 (the old `outlineEnabled` pad): **always 0** |
| `hasNormalTexture` | 68 | **the albedo flag** |
| `padding` | 72 | the normal flag, then 0 |

So a toon material never shows its albedo map, applies its normal map only when it also has an albedo map, and takes
the normal-map path (with the fallback texel) whenever it has an albedo map. P0 on the GPU: a toon box with a red albedo
map draws white on both GPUs; with that map and UVs of no area its normal is NaN on 100 % (AMD) and 24.4 % (NVIDIA).

The fix is in the writer, which is the side that is wrong: the struct is the contract that visibility's path and any
page writing its own buffer already follow. `ToonMaterial` writes 20 floats (80 B) with the flags at floats 16 and 17,
in the constructor and in `updateUniforms`. Since `updateUniforms` is rewritten for it, it keeps the base colour it was
given (F18) instead of resetting it to white. No toon material on the test site passes a map (F26): none of its
pictures change.

### 9.2 `StandardPBRMaterial.updateUniforms` and `mapFormat`

It writes `[...baseColor, metallic, roughness, 0, 0]`, so an `MRAO` material reads its packed map as `ARM` after any
update (F16). It keeps the format flag it was made with. One line.

---

## 10. Test suite

**Headless.**

| | File | Checks |
|---|---|---|
| PR1 | `test/loaders-props.test.mjs` (in `test:loaders`) | P1–P4: the box under P0's eight nodes and 200 seeded random A (conformal, mirrored, uneven, sheared, singular); for P3, against the formula 1.3.6 bakes with (`MathUtils.transformPos` and `transformNorm`, which P4 pins unchanged). G3's corpus run compares with 1.3.6's own build |
| PR2 | the same file | P10–P12: every factor and default, an index shared by two primitives, a primitive without one, `loadMerged` (no materials), `GLB_DEFAULT_MATERIAL` frozen |
| PR3 | `test/materials-props.test.mjs` (new `test:materials`) | P8's text half and P9: 3 builders × 8 subsets; every called function defined; without `indirect`, 1.3.6's text with 1.3.6's helpers put back |
| PR4 | the same file | Every stock material's writer against its WGSL struct (wgsl_reflect), through a recording device: the constructor and every `update…`; Toon's flags at 64 and 68; PBR's `mapFormat` kept |
| — | `test/loaders-api.test.mjs` | The size lines (Q5) |

**GPU** (a new suite, `props`: `test/props-gpu/run.js` and `index.html`; Dawn on both GPUs, Chrome on the AMD iGPU):

| | Checks | Expected |
|---|---|---|
| PG1 | P5: P0's detector on the box, 3 kinds of UVs × PBR, PBR with a normal map, Toon with a normal map, Toon with an albedo map | 0 NaN pixels (P0: up to 10,486) |
| PG2 | P6: the box with UVs of area, PBR with and without a normal map, Toon with one: the frame against the same frame drawn with 1.3.6's helpers | 0 pixels differ |
| PG3 | P7: Tessel's light (a directional light and the image-based light) on the box with UVs of no area and none | 0 black pixels (P0: 2,563 to 10,486) |
| PG4 | P8: 24 modules compile | 0 errors (P0: 12 of 24 fail) |
| PG5 | P1 on the device: the box under scale (−1, 1, 1), back faces culled, against the plain box (the box is its own mirror image) | equal frames |
| PG6 | §9.1: a toon albedo map shows (the box's mean colour follows the map); a toon normal map alone changes the frame | P0: white; unchanged |

**Mutants** (`test/props-mutants.mjs`, as item 28's): the winding not swapped; swapped for d > 0; the inverse transpose
not normalized; the conformal test inverted; the fallback frame removed; `ok` inverted; one builder not writing
`indirect`; the toon flags back at 68 and 72. Each must fail a check above.

---

## 11. Errors

None new. A singular node is baked as today, not refused. A material without `pbrMetallicRoughness` reads as glTF's
defaults.

---

## 12. Engine touchpoints, and who sees a change

**Library.** No core change. Loaders: `GLBParser.ts`, `types.ts`, the entry's exports (`GLBMaterial`,
`GLB_DEFAULT_MATERIAL`). Materials: `materialFragments.ts` (the two helpers), `PBRShaderCode.ts`,
`PBRShaderBuilder.ts`, `LambertShaderBuilder.ts`, `ToonShaderBuilder.ts`, `ToonMaterial.ts`, `StandardPBRMaterial.ts`.
Guides: loaders (the two losses become what is read), materials ("Things to know": the normal; Toon's maps), the
environment's §6 example (now true), the agent guide's line on GLBs, the release note.

**Who sees a change.**
- **Tessel:** its plain page drops `factorsOf`, `worldSigns` and TS-14's workaround, which would no longer compile
  (§2.3). K1X should stay at 0.000 %: both of its frames are null-graph's fragment. Material Preview's black faces and
  specks go (its fragment is `buildMaterialFragment`'s, which shares the helper).
- **Axion:** models with a mirrored node get their winding fixed, and those with an unevenly scaled node new normals,
  in its bake; every other model bakes to the same bytes (P3). Its stamps and laps do not touch these paths.
- **The site and the films:** the cow's head's normals (F10). Toon demos: unchanged (F26).
- **Anyone with a toon albedo map:** it shows, at last.

---

## 13. Build order

| Phase | What | Exit |
|---|---|---|
| **G1** | Materials: TS-14 in the three builders; TS-12's frame in both helpers and `PBRShaderCode`; §9.1; §9.2. PR3, PR4; the `props` GPU suite's PG1–PG4 and PG6 | PR3, PR4 pass; PG1–PG4, PG6 on Dawn AMD, Dawn NVIDIA and Chrome AMD; every headless suite as before; mutants killed |
| **G2** | Loaders: TS-13, TS-9. PR1, PR2, PG5 | PR1, PR2 pass; PG5 on the three hosts; the size lines (Q5) |
| **G3** | The guides, the release note, the corpus (`NG_GLB_COMPAT_DIR` on the site's and the user's GLBs, `NG_GLB_OLD_LOADER` on 1.3.6's build: a copy of npm's `dist/loaders.js`, 24,045 B and self-contained, kept in the ignored `out/props-p0/loaders-1.3.6.js`; the compat test taught that `materials`/`material` are new and that mirrored and uneven nodes change as §5 says) | The guides' examples checked; the corpus run recorded |

Each phase is a commit when the user asks; G1 and G2 touch no file in common. **Built 2026-12-15:** G1, G2, and G3 but
for the release itself (Results). Two internal modules not planned above: `indirectWGSL.ts` and `tangentFrameWGSL.ts`
in `src/extras/materials/`, not re-exported, so that the builders and the three normal helpers share one text each.

**Deferred.** A `StandardPBRMaterial` from a `GLBMaterial`; an emissive term in the PBR fragment; `loadMerged` with a
range per material (1.3.6's `firstIndex`); `KHR_materials_emissive_strength`; non-indexed primitives; `GLBParser`'s
per-image `console.log` (`GLBParser.ts:373`).

---

## 14. Where this differs from the asks

| Ask | Here | Why |
|---|---|---|
| TS-9: the factors on each `RawGeometryData` | The file's materials on `GLBData.materials`, an index on each mesh, as `nodes` and `node` (Q4) | One copy a material; the shape the parser already uses for nodes |
| TS-9: four factors | Also `name`, `doubleSided`, `alphaMode`, `alphaCutoff` (Q4) | A page that culls or clips needs them; one line each |
| TS-12 (1): a `hasNormalTexture` flag | Not taken (Q2) | It changes NaN-free pictures (P0: up to 32 % of pixels by 1/255) and switches off normal maps for pages writing their own uniform |
| TS-12 (2): a tangent from N where the UVs give none | As asked, for every material, decided by the bits | A length threshold would change pixels that are finite today |
| TS-13 (2): normals by the inverse transpose, normalized | Only where A is not conformal (Q3) | Every file without an uneven scale keeps its bytes (P3) |
| TS-14: `buildPBRShader` | Also `buildLambertShader` and `buildToonShader` | The same fault (P0) |
| — | `ToonMaterial`'s flags; PBR's `updateUniforms` (§9) | Found in P0, in the same functions (Q1) |

---

## 15. Questions

Q1 to Q4 were asked on 2026-12-15 with the four recommendations first, and Q5 and Q6 after G3 with the measured sizes;
the user chose each recommended option.

1. **Q1, the scope. Decided: (a)**, TS-9, TS-12, TS-13 and TS-14, with the two found beside them (§9), as item 29.
   Alternative: Tessel's four alone; §9 later.
2. **Q2, TS-12's form. Decided: (a)**, the frame from N alone where the UVs' frame is not finite (§7).
   Alternative: (b), with Tessel's flag as well.
3. **Q3, TS-13's normals. Decided: (a)**, the inverse transpose only where A is not conformal (§5).
   Alternative: (b), always.
4. **Q4, TS-9's shape. Decided: (a)**, `GLBData.materials` and `RawGeometryData.material`, with `doubleSided`,
   `alphaMode`, `alphaCutoff` and `GLB_DEFAULT_MATERIAL` (§4, §6). Alternative: (b), the four factors on each mesh.
5. **Q5, the size lines. Decided: 4,000 B and 10,000 B.** The parser's 3,500 B and the entry's 9,300 B had 86 B and 194 B of room; G2 was estimated
   at 250 to 350 B. Measured after G2: the parser 3,869 B (+455 B: TS-13's bake 288 B, TS-9's materials 159 B) and the
   entry 9,594 B (+488 B); the other three bundles as 1.3.6 (Results, G2). Recommended: the parser 4,000 B and the
   entry 10,000 B (3.4 % and 4.2 % of room), as item 26's were set. Alternatives: the measured sizes exactly; the
   old lines, with about 370 B to find in the parser.
6. **Q6, the release. Decided: (a).** Recommended: 1.3.7 with item 29 alone once G1–G3 pass (its publish yours, as ever), so that
   Tessel can drop its three workarounds; committed and tagged here, its push and publish the user's. Alternatives:
   commit without a release; hold everything.

---

## Results

### P0, 2026-12-15: the faults on 1.3.6, before any change

`node test/spikes/props/p0-faults.mjs` (headless, on 1.3.6's production `dist/`, which equals npm's), and
`NG_DAWN_FLAGS=adapter=AMD|NVIDIA node test/gpu/run-harness.mjs test/spikes/props/p0-gpu.mjs __PROPS_P0__` under the
GPU lock (Dawn, D3D12: `amd gcn-5`, driver 31.0.12002.1002; `nvidia turing`, 32.0.15.8183). On battery or AC was not
recorded; nothing here was timed. Frames in `out/props-p0/` (ignored).

**TS-13** (headless; the box, 12 triangles, under each node):

| Node | det | Inside out | Normals off their face | Normal length |
|---|---|---|---|---|
| none | — | 0 of 12 | 0.00° | 1 |
| scale (−1, 1, 1) | −1 | **12 of 12** | 0.00° | 1 |
| a parent's scale (1, 1, −1) | −1 | **12 of 12** | 0.00° | 1 |
| scale (−1, −1, 1) | +1 | 0 of 12 | 0.00° | 1 |
| a mirroring matrix | −1 | **12 of 12** | 0.00° | 1 |
| uniform scale 2, turned 30° | +8 | 0 of 12 | 0.00° | 2 |
| a parent's scale (1, 4, 1), the child turned 45° | +4 | 0 of 12 | **61.93°** | 1–2.92 |
| a parent's scale (1, 4, −1), the child turned 45° | −4 | **12 of 12** | **61.93°** | 1–2.92 |

**TS-9** (headless): three primitives of materials 0 (factors set), 1 (glTF's defaults) and none. `GLBData`'s keys:
`meshes, skin, animations, imageUrls, nodes`; each mesh's: `indexCount, vertexCount, isSkinned`, five texture URLs,
`node`. Nothing of a material's index or factors.

**TS-14** (headless and on the device): each builder with `indirect` (the environment's layout) leaves undefined what
its fragment calls: PBR `fresnelSchlickRoughness`, `getIndirectDiffuse`, `getIndirectSpecular`; Lambert and Toon
`getIndirectDiffuse`. Compiled on both GPUs, inside an error scope: 12 of 24 modules fail, every one with `indirect`
("unresolved call target 'fresnelSchlickRoughness'" for PBR, "… 'getIndirectDiffuse'" for the others); the 12 without
compile. `buildMaterialFragment` defines them all (the control).

**TS-12** (on the device; the box, 10,486 pixels at 256 × 256; UVs of area, of no area (v = 0.5 at every corner), none):

| | AMD | NVIDIA |
|---|---|---|
| PBR's N NaN (the detector), UVs of area | 0 | 0 |
| … UVs of no area | **10,486 (100 %)** | **2,563 (24.4 %)** |
| … no UVs | **10,486 (100 %)** | **10,486 (100 %)** |
| The same with a normal map | the same counts | the same counts |
| Black pixels, the fallback light | 0 in every case | 0 in every case |
| Black pixels, Tessel's light (directional + image-based), UVs of no area | **10,486** | **2,563** (specks) |
| … no UVs | **10,486** | **10,486** |
| Toon's N with a normal map, any UVs | 0 (the flag misread: §9.1) | 0 |
| Toon's N with an albedo map, UVs of no area / none | **100 % / 100 %** | **24.4 % / 100 %** |

So the fallback light hides the NaN (`max(NaN, 0)` gives 0 here), and the image-based light shows it, as Tessel found
in Chrome. On NVIDIA, rounding leaves the interpolated constant v uneven on most of the box, and those pixels get a
tangent; on AMD it is exact everywhere.

**TS-12's flag against 1.3.6** (Q2's (b); the box with UVs of area, no NaN anywhere; N = the vertex normal, the
normal texture still named so that the layout keeps its binding):

| Light | AMD | NVIDIA |
|---|---|---|
| The fallback light | 3,380 of 10,486 pixels change, by 1/255 | 3,380, by 1/255 |
| Tessel's light | 1,968, by 1/255 | 1,558, by 1/255 |

**The uniform layouts** (headless, wgsl_reflect on each `MaterialBindings[kind](1)`): Basic, Lambert, Emissive, Matcap
and PBR as their writers have them. Toon: `outlineEnabled@60 hasAlbedoTexture@64 hasNormalTexture@68 padding@72`, size
80; `ToonMaterial` writes the flags at 68 and 72, 84 B. On the device: a toon box with a red albedo map draws white
(mean 255, 255, 255) on both GPUs; a PBR box with the same map draws red (164, 66, 66).

A first run of the flag comparison drew nothing for the flagged frames: with `getNormalFromMap` gone, the 'auto' layout
dropped `texNormal`'s binding and the material's group failed (6 validation errors, the run failing on them). The rows
above are from the run that keeps it named.

### G1 and G2, 2026-12-15: built, on the development build

Each new test was seen failing on 1.3.6 before its fix: `test/materials-props.test.mjs` 5 of 8 (P8 twice, the toon
flags twice, PBR's `mapFormat`; P9 passed), `test/loaders-props.test.mjs` 5 of 7 (P1 and P2, P3, P10, P11 twice; P4 and
P12 passed). On the G2 build both pass: 8 of 8, and 7 of 7 (8 of 8 with the guide's example, added in G3).

**Headless** (every `test:*` suite but the GPU, browser and timing ones): 26 suites, 25 pass. `test:loaders` fails
one test of 22, the size lines: the parser over its line (Q5). Logs in `out/props-g2/headless/` (ignored).

**GPU**, `test/props-gpu/` (`npm run test:gpu -- --only props`; 67 checks), under the GPU lock: 67 of 67 on Dawn
(D3D12) on `amd gcn-5`, driver 31.0.12002.1002, and on `nvidia turing`, driver 32.0.15.8183, and in Chrome on the AMD
iGPU. 0 WebGPU errors on each.

| Check | Measured (AMD and Chrome / NVIDIA) | Its control, with 1.3.6's code put back |
|---|---|---|
| PG1, NaN normals: PBR, PBR with a normal map, Toon with each pair of maps; UVs of area, of none, no UVs | 0 of 10,486 in all 15 | 10,486 / 2,563 on UVs of no area |
| PG2, the frame where the UVs have area: PBR, with a normal map, Toon's, PBR lit and with the image-based light | 0 px differ in all 5 | 10,486 / 2,563 px differ on UVs of no area, by up to 52 |
| PG3, black pixels in Tessel's light, each builder given `indirect` as it is | 0 of 10,486 in all 12 | (P0: 10,486 / 2,563) |
| PG4, each builder with each subset of `lighting`, `indirect`, `aerial` | 24 of 24 compile, and their pipelines build | "unresolved call target 'getIndirectDiffuse'" |
| PG5, a box under scale (−1, 1, 1) and under a parent's (1, 1, −1), back faces culled | the plain box's frame, 0 px differ | 10,486 px differ |
| PG6, Toon's maps | a red albedo map's mean 255, 94, 94; a white one draws the plain frame; a normal map alone changes 4,834 px | (P0: white, 255, 255, 255) |

**Mutants**, `npm run test:props:mutants` (18; each run with the headless tests and the GPU suite): every one killed
on Dawn on each adapter, each by every check it must break; the baseline green, 82 checks. Logs in `out/props-g1/`.

**Sizes** (min+gzip, `test/loaders-api.test.mjs`'s measure):

| Bundle | 1.3.6 | 1.3.7 | Its line |
|---|---|---|---|
| `GLBParser` alone | 3,414 B | 3,869 B | 3,500 B: over by 369 B |
| the whole loaders entry | 9,106 B | 9,594 B | 9,300 B: over by 294 B |
| the rigid bake | 3,479 B | 3,479 B | 3,600 B |
| the skinned bake | 4,617 B | 4,616 B | 4,800 B |
| the palette | 786 B | 787 B | 1,100 B |

The parser's growth, split by putting 1.3.6's pieces back one at a time: TS-13's bake 288 B, TS-9's materials 159 B. A
first build had the bakes 99 B and the palette 112 B over 1.3.6: `GLB_DEFAULT_MATERIAL`'s module-level `Object.freeze`
calls kept it in every bundle that imports the types. Marked `/* @__PURE__ */`, it is shaken out, and with the lines
raised in a scratch copy every other assertion of the size test passes (tree-shaking, "an unused entry leaves no code").

### G3, 2026-12-15: the corpus and the guides

**The corpus**, `test/loaders-compat.test.mjs` taught item 29 (it reads each mesh's normals in the file, by parsing it
with every node's transform taken out, and checks a changed normal against normalize(A⁻ᵀ n), to 1e-6; a changed index
order against the previous build's swapped, only where det < 0), against npm's 1.3.6 (`out/props-p0/loaders-1.3.6.js`):

| Collection | GLBs | Meshes (skinned) | Mirrored (indices swapped) | Normals by the inverse transpose |
|---|---|---|---|---|
| The test site's `public/` | 193 | 509 (6) | 0 | 1: `animal-cow.glb`'s `Group`, under a scale of (1.27, 0.89, 1.27) |
| Tessel | 3 | 10,506 (0) | 3, in one test prop | 0 |
| Orion Racer | 6 | 28 (0) | 0 | 0 |
| The portfolio | 3 | 8 (0) | 0 | 0 |
| null-graph's spikes | 3 | 17 (0) | 0 | 1: the same cow |

Every other byte is 1.3.6's. The bakes on the site's animals (U38–U39, and the skinned external models) pass. The
optional rigid comparison against an older build (`test/loaders-skinned.test.mjs`) gave each bake its own build's
parse; run against 1.3.6 it failed on the cow's new normals, as it must, so it now gives both bakes this build's parse,
and compares the bake alone (it passes against 1.3.6's).

**The guides:** `loaders.md` (How a node is baked; Materials, with an example the loaders test type-checks and runs;
the rigid bake's rest normals), `materials.md` (Things to know: faces, the normal frame, Toon's maps, `mapFormat`, the
builders' `indirect`; its stale "`PipelineConfig` has none" corrected, `cullMode` being there since 1.3.1),
`environment.md` §6. [`release-1.3.7.md`](./release-1.3.7.md) drafted.

**The release** (Q5, Q6): [`release-1.3.7.md`](./release-1.3.7.md) §2.
