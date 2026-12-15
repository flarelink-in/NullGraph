# null-graph 1.3.7: a prop as its file says

**2026-12-15. Status: committed, each phase a commit and then this release commit, and tagged `v1.3.7`. Checked on
the final tree: headless, on three GPU hosts, and on the production build (§2). Not pushed, not published to npm: both
are the user's.**

1.3.7 holds plan item 29: the four requests Tessel wrote up and left waiting on the user's word, taken up at it on
2026-12-15 ("could u pickup some request by tessel raised"), and two faults found beside them. All of them change what
a plain null-graph page draws from a GLB. The user's decisions (the design's §15, 2026-12-15), each the
recommended option: Q1 to Q4 on the build; Q5, the size lines (§1.6); Q6, this release, of item 29 alone.

| What | Asked by | Design |
|---|---|---|
| `GLBParser` keeps each primitive's material (§1.1) | Tessel's TS-9 (P1) | [`glb-props-design.md`](./glb-props-design.md) §6 |
| The stock normal where the UVs give no tangent (§1.2) | Tessel's TS-12 (P1) | §7 |
| A mirrored node keeps its front faces; an uneven one's normals by the inverse transpose (§1.3) | Tessel's TS-13 (P2) | §5 |
| The builders write the `indirect` layout (§1.4) | Tessel's TS-14 (P2) | §8 |
| `ToonMaterial`'s texture flags; `StandardPBRMaterial.updateUniforms` (§1.5) | Found beside them | §9 |

**For code written against 1.3.6,** these can change what it draws:
- a GLB's mirrored node draws its outside (its triangles rewound), and a node whose scale differs by axis gets unit
  normals perpendicular to its faces;
- where the stock PBR or Toon normal was NaN (UVs of no area, or none), it is finite: faces that drew black under the
  image-based light, or without their direct light under the built-in one, draw lit;
- a `ToonMaterial` with an albedo map shows it, and one with a normal map alone applies it; `updateUniforms` keeps the
  base colour it was given;
- `StandardPBRMaterial.updateUniforms` keeps an `'MRAO'` packed map's format;
- a page that handed the environment's WGSL in through `lighting` to work around TS-14 must drop that: the module now
  declares it twice and does not compile.

Everything else is 1.3.6's: every pixel whose normal was finite (PG2), each builder's module without `indirect`
(PR3's P9), and every file without a mirrored or unevenly scaled node, which parses to 1.3.6's bytes (P3, P12, and 208
GLBs of the corpus, §2).

## 1. What is new

### 1.1 A primitive's material (TS-9)

`GLBData.materials` holds the file's materials in its order, glTF's defaults filled in: `baseColorFactor`,
`metallicFactor`, `roughnessFactor`, `emissiveFactor`, `doubleSided`, `alphaMode`, `alphaCutoff`, and `name` when the
file has one. Each mesh's `material` is its index there, absent when the file names none; `GLB_DEFAULT_MATERIAL` is
glTF's default material, frozen. Additive: every field 1.3.6 returned is unchanged. `loadMerged` keeps neither when it
merges (a file of one mesh it returns as `parse` does). [`loaders.md`](./api/loaders.md), Materials.

### 1.2 The stock normal (TS-12)

PBR's and Toon's normal helpers (and `PBRShaderCode`'s copy) build the tangent frame from the normal alone where the
UVs' frame is not finite, read from its bits. Before, the normal there was NaN for every material, with a normal map or
without: 100 % of a box whose UVs have no area on the AMD iGPU, 24.4 % on the GTX 1650, 100 % with no UVs on both. Not
Tessel's first ask (a flag): it would have changed 15 to 32 % of a NaN-free PBR frame by 1/255.

### 1.3 A baked node (TS-13)

A non-skinned node whose determinant is negative has each triangle's last two corners swapped, as glTF requires. A node
that is not conformal (a scale that differs by axis, a shear) has its normals by the inverse transpose, normalized.
A conformal node, and a flattened one, bake to 1.3.6's bytes; positions and uvs never change. [`loaders.md`](./api/loaders.md),
How a node is baked.

### 1.4 The builders' `indirect` (TS-14)

`buildPBRShader`, `buildLambertShader` and `buildToonShader` write the `indirect` layout's WGSL between `lighting`'s
and `aerial`'s, as `buildMaterialFragment` does. Before, all 12 of their modules given `indirect` failed to compile
("unresolved call target"). The environment guide's direct example now compiles.

### 1.5 Found beside them

- **`ToonMaterial`** wrote its two texture flags one float past where WGSL reads them (a `f32` packs into the four
  bytes after a `vec3`), so an albedo map never showed and a normal map followed the albedo flag. It writes 80 bytes at
  WGSL's offsets now. Every stock material's writer is checked against its struct (PR4).
- **`StandardPBRMaterial.updateUniforms`** wrote 0 into `mapFormat`.

### 1.6 The size lines (set by the user on 2026-12-15)

| Bundle (min+gzip) | 1.3.6 | 1.3.7 | Line |
|---|---|---|---|
| `GLBParser` alone | 3,414 B | 3,869 B (TS-13's bake 288 B, TS-9's materials 159 B) | 4,000 B (was 3,500 B) |
| the whole loaders entry | 9,106 B | 9,594 B | 10,000 B (was 9,300 B) |
| the rigid bake, the skinned bake, the palette | 3,479, 4,617, 786 B | 3,479, 4,616, 787 B | 3,600, 4,800, 1,100 B |

## 2. How it was checked

### On the final tree, 2026-12-15

**Each phase was committed alone,** its tree holding that phase's files alone, and checked on that tree before its
commit, in a worktree of its own: the build with `tsc`, and every headless suite. G1 (the materials), G2 (the loaders,
with the size lines), G3 (the GPU suite, the mutants, the corpus test), then this release's commit. The final tree
equals the working tree where item 29 was built, file for file.

**Headless:** the 26 suites exit 0 on the development build: every `test:*` script that runs without a GPU, 1.3.6's
twenty-five (its note counted twenty of them) and `test:materials`, new. `test:loaders` holds
`test/loaders-props.test.mjs` (new: 208 baked nodes, the materials, the guide's example).

**On a GPU:** the matrix, each adapter named, with no WebGPU error:

| Host | Suites | Checks |
|---|---|---|
| Node/Dawn, AMD iGPU (gcn-5, D3D12, driver 31.0.12002.1002) | 24 of 24: 21 suites and 3 render scenes | 666 |
| Node/Dawn, GTX 1650 (turing, D3D12, driver 32.0.15.8183) | 24 of 24 | 666 |
| Chrome, AMD iGPU | 20 of 20; `film` runs in Node only | 649 |

1.3.6's matrix had 599, 599 and 582: the difference is the new suite, `props`, 67 checks on each host. Each run named
its adapter on every suite, Chrome's included.

**The production build** (`npm run build:lib:prod`): two builds, one hash, all 271 files of `dist/` equal (1.3.6's
269, and the declarations of the two new internal modules). Core's `dist/index.js` is 1.3.6's, byte for byte: 46,679 B,
sha256 `4e6ed233…`. §1.6's sizes are this build's.
- On it, Node/Dawn on the AMD iGPU passes the whole matrix, 24 of 24, 666 checks, with no WebGPU error.
- 25 of the 26 headless suites pass on it. Text fails WT4 alone, which expects the minifier's class name in a message
  that is correct, as on every production build since 1.3.0.

### Item 29, when built

Details in the design's Results.
- **Seen failing first:** `test:materials` 5 of its 8 tests on 1.3.6, `test/loaders-props.test.mjs` 5 of its 7.
- **Mutants:** 18 (`npm run test:props:mutants`), each killed by every check it must break, on Dawn on both adapters,
  from a green baseline of 82 checks.
- **The corpus:** 208 GLBs (the test site's 193, Tessel's, Orion Racer's, the portfolio's, the spikes'), 11,068 meshes,
  against npm's 1.3.6: unchanged but for 3 mirrored meshes in one of Tessel's test props, and the cow's `Group` part
  (under a scale of 1.27, 0.89, 1.27), whose normals are by the inverse transpose.

## 3. For the projects on null-graph

- **Tessel:** its plain page drops `factorsOf`, `worldSigns` and TS-14's workaround (which would no longer compile);
  its own patched copy of the PBR fragment can go back to the stock one.
- **Axion:** its model bake parses with `GLBParser`: a model with a mirrored node gets its winding fixed, one with an
  unevenly scaled node new normals; every other model bakes to the same bytes.
- **The test site:** its pages that draw the cow get new normals on its `Group` part. No toon material in the site or
  the films passes a map, so none changes: without maps, the flags were 0 where WGSL reads them, and still are.
