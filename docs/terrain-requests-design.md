# The terrain's material bindings and atlas layers (NG-28, NG-29, for 1.3.3): design

**Draft 1, 2026-11-28.** Asked by the user: "could u take up requests for terrain related … and ng-29". The requests
are Axion's NG-28 and NG-29 (`D:/orion-realms/axion-engine/docs/null-graph-requests.md`, §11), written against 1.3.2
(`94a27dc`). The list's other terrain items are not taken here (§8). Written before any code. Nothing built.

| | |
|---|---|
| **Parents** | [`terrain-design.md`](./terrain-design.md): §6.7, the drawing and the material hook (Q7); the core's device negotiation ([`api/core.md`](./api/core.md), "limits") |
| **Release** | 1.3.3. npm has held 1.3.2 since 2026-11-28, 03:36 UTC, so nothing more can join it (Q-T1) |
| **Wanted by** | Axion's C8.4, the first phase that draws the ground under a look (NG-28, P1). NG-29 is P2: Axion has recipes that fit 256 layers |
| **Status** | **Decided 2026-11-28 by the user:** Q-T1, 1.3.3 ("1.3.3 (Recommended)"); Q-T2, A ("Raise it in core (Recommended)"); the draw entry's size line, 9,700 B ("9,700 B (Recommended)"). **Built** (Results) |

## 1. Purpose

**NG-28, the material with the caller's bindings.** `TerrainDraw`'s material is `{ wgsl }`, a function inside the
draw's own shader. That shader declares groups 0 and 1, and nothing else is bound. So a game's `terrainColor` can read
nothing of its own: a sun that moves through the day, fog, a palette, a season. Axion's look blocks (the hour, the sun,
the look's fields) are the case at hand. And the colour batch is private, so an engine that orders its batches in a
pass (opaque first, then what writes no depth) can find it in `pass.batches` but has no promise to hold it by.

**Asked:**
1. `material: { wgsl, bindings?, entries?, group? }`, as `VisibilitySystem`'s `vertexHook` takes them:
   - `bindings` emitted as they are, before `wgsl`;
   - `entries` bound at `group` once, at `create`, from the colour pipeline's layout;
   - `group` 2 by default;
   - refused by name before anything compiles: a group of 0 or 1; one at or past `maxBindGroups`; declarations at
     another group; `bindings` without `entries`, or the reverse;
   - every declared binding kept in the layout, read or not;
   - the casters unchanged;
   - the caller's buffers the caller's, a write between frames seen without a rebind;
   - with no `bindings`, the shader and the pipeline 1.3.2's, byte for byte.
2. `draw.batch`, read-only: the colour batch.

**NG-29, atlas layers on an engine-made device.** `init` raises three limits to the adapter's
(`PROGRESSION_LIMITS`), not `maxTextureArrayLayers`. An engine-made device therefore keeps WebGPU's default, 256, and
`TerrainDraw` refuses an atlas above it. Axion measured a cover of 257 tiles for a 4,096 m cell with K = 7 and the
default ranges. **Asked:** `maxTextureArrayLayers` among the limits `init` raises.

## 2. Formal definition

### 2.1 NG-28

**Symbols:**
- The material is `M = (W, B, E, g)`: its `wgsl` W, its `bindings` B (empty when left out), its `entries` E, and its
  `group` g (2 when left out).
- `strip(x)` is WGSL text x without its comments (`//` to the line's end, and `/* … */`).
- `G(M)` is the set of numbers n of every `@group(n)` in `strip(B)` and `strip(W)`.
- `D(M)` is the set of declarations in `strip(B)` and `strip(W)`: each module-scope `var` carrying `@group(n)` and
  `@binding(b)`, in either order, as `(n, b, name, handle)`. `handle` is true when the `var` has no address space (a
  texture or a sampler).
- `S(o)` is the colour shader `create` makes for options o, and `S₁.₃.₂(o)` the one 1.3.2 makes.

**Invariants:**
- **M-I1, unchanged without bindings:** if B is empty and `D(M)` is empty, then `S(o) = S₁.₃.₂(o)` byte for byte, and
  the pipeline's descriptor and the bind groups made are 1.3.2's.
- **M-I2, the draw's groups stay the draw's:** g is a whole number with `2 ≤ g < device.limits.maxBindGroups`, and
  `G(M) ⊆ {g}`.
- **M-I3, the layout keeps every declaration:** each `(g, b, name, ·)` in `D(M)` is in the colour pipeline's `'auto'`
  layout at group g, whether `terrainColor` reads it or not.
- **M-I4, the entries match:** E's binding numbers are those of `D(M)`, each once. E is bound at g once, at `create`,
  from the colour pipeline's layout. When `D(M)` is not empty, each group from 2 to g − 1 gets an empty bind group, so
  a material at group 3 leaves no group unset.
- **M-I5, the caller's resources:** the draw never writes, copies or destroys a resource of E. A queue write between
  frames is drawn at the next frame without a call to the draw.
- **M-I6, the casters:** their shader and bind groups are 1.3.2's. They run no material.
- **M-I7, refusal first:** a breach of M-I2 or of M-I4's numbers is a `RangeError` naming it, thrown before any
  compile or allocation.
- **B-I1, the batch:** `draw.batch` is the batch `create` added to `pass.batches`, the same object for the draw's life.
  An engine may move it within `pass.batches`. `destroy()` removes it from wherever it is (`pass.removeBatch` finds it
  by identity).

**Testable properties:**
- **P-M1:** a material that returns a caller's uniform colour draws that colour. A queue write of another colour
  between frames draws the new one at the next frame.
- **P-M2:** a material that declares two bindings and reads one binds and draws, with no WebGPU error.
- **P-M3:** with `options.shadows`, `terrainShadow` still shades EG6's ridge, the receiver at group 1 and the material
  at group 2.
- **P-M4:** each refusal of M-I2 and M-I4, by name, with nothing compiled.
- **P-M5:** with no bindings, the colour shader equals 1.3.2's for the default material, a game's material, a receiver
  and the positions variant.
- **P-M6:** a material at group 3, group 2 empty, draws with no WebGPU error.
- **P-B1:** `draw.batch` is in `pass.batches`. Moved to the front, it still draws, and `destroy()` still removes it.

### 2.2 NG-29

- **L-I1:** a device `init` creates with `autoNegotiate` (the default) has the adapter's `maxTextureArrayLayers`. With
  `autoNegotiate: false`, and on an adopted device (`init(…, { device })`), nothing changes.
- **P-L1:** `requestDevice` is asked for the adapter's value, and for nothing else new (H8, headless). On the hosts,
  C7 already checks every entry of `PROGRESSION_LIMITS` against the adapter.
- **P-L2:** on the hosts, an engine-made device holds a 512-tile atlas: 512 distinct tiles set, then drawn, with no
  WebGPU error. With `autoNegotiate: false` the same atlas is refused by name, naming the device's 256.

## 3. Facts (read 2026-11-28, at `94a27dc`)

| Fact | Where |
|---|---|
| `material` is `{ wgsl }`, checked only for `terrainColor`'s signature | `src/extras/terrain/draw/draw.ts:30`, 199–200 |
| The shader declares group 0 (camera, instances) and group 1 (uniforms, heights, weights); the receiver is group 1 from binding 3 | `draw.ts:65`–69, 140 |
| The material is emitted after `terrainShadow`, before `fs_main` | `draw.ts:142` |
| The receiver's bindings stay in the `'auto'` layout through `if (false) { _ = terrainShadow(i.p); }` | `draw.ts:145` |
| The colour batch and the casters' batches are private | `draw.ts:174`, 176 |
| Group 1 is bound once after `createBatch`, through `setRenderPassBindGroup`, which builds from `batch.pipeline.getBindGroupLayout(group)` | `draw.ts:217`–222; `src/core/BatchManager.ts:477`–484 |
| A frame binds every group in `customBindGroups` by its index | `src/core/RenderPipeline.ts:160`–163 |
| `clearBatch` removes a batch from its pass by identity | `src/core/BatchManager.ts:429`–430 |
| `vertexHook` refuses group 0, a group at or past `maxBindGroups`, a group in use, and declarations at another group in its `bindings` or `wgsl`. It does not check `entries` against the declarations, and keeps nothing in the layout | `src/extras/visibility/VisibilitySystem.ts:276`–289 |
| `init` raises `PROGRESSION_LIMITS` (three) when `autoNegotiate` is on; each entry is asked for only when the adapter reports a number | `src/core/WebGPUContext.ts:30`, 280–294 |
| `TerrainDraw` refuses `atlasTiles` outside 64–1,024 and above `device.limits.maxTextureArrayLayers` | `draw.ts:191`–193 |
| H8 pins the raised limits exactly; C7 compares each with the adapter's | `test/core-headless.test.mjs:201`–216; `test/core-gpu/run.js:338` |
| The draw entry's size line is 9,400 B min+gzip, 8,833 B measured | `test/terrain.test.mjs:392`–394 |
| Axion's look header declares `struct Camera` and helper names prefixed `axion`; the draw's shader already declares `Camera` (`CAMERA_WGSL`) | `axion-engine/packages/look/src/shaders.ts`; `draw.ts:62` |

**Names the draw's colour shader already declares,** which a material's `bindings` and `wgsl` must not repeat (a repeat
fails the compile, and `compileRenderPipelineAsync` names it with the device's message): `Camera`, `camera`, `Inst`,
`insts`, `TerrainU`, `T`, `heights`, `weights`, `startOf`, `invOf`, `heightAt`, `canon`, `V`, `vertexAt`, `Out`,
`vs_main`, `fs_main`, `terrainShadow`, and with a receiver the shadow WGSL's names (`sampleShadow`, `shadow`,
`shadowMaps`, `shadowSampler` and its structs). The guide lists them.

## 4. Options

### 4.1 Keeping the declarations in the layout (M-I3)

| Option | How | For | Against |
|---|---|---|---|
| **A. A reference to each declaration, in a branch that never runs (recommended)** | `fs_main` gains `if (false) { _ = &frame; _ = &look; }`: `&name` for a buffer, `name` for a texture or a sampler (WGSL's phony assignment takes pointers, textures and samplers) | The receiver's trick already (`draw.ts:145`), measured on both GPUs. No new line at all without declarations, so M-I1 holds. The `'auto'` layout stays the device's | The declarations are found by a pattern, not a WGSL parser: a declaration with an `override` group number would be missed (refused instead, §4.3) |
| B. An explicit pipeline layout from the declarations | Parse each binding's type into a layout entry | No reference needed | A WGSL type parser (sample types, view dimensions, storage formats, sampler kinds) in a 9 KB entry: bytes and new ways to be wrong |
| C. Leave it to the caller | Document "read every binding" | Nothing to build | The request asks against it: Axion's touch lines are the workaround |

### 4.2 Where declarations may be

As `vertexHook`: in `bindings` or in `wgsl`, all at `group`. `bindings` is where a header goes (Axion's frame and look
blocks), and `wgsl` the game's code. Both are found by `D(M)`, kept by §4.1 and checked against `entries`. No question:
it is the request's model.

One change from 1.3.2: a material whose `wgsl` declares a binding at group 0 or 1 is now refused. In 1.3.2 it compiled,
and then failed `createBindGroup` (an extra entry in group 1) or was dropped from the layout when unread. Nothing could
draw that way, so no working caller changes.

### 4.3 The refusals (M-I7), in the order checked

| Situation | Message |
|---|---|
| `group` not a whole number, or below 2 | `TerrainDraw: material.group 1 must be a whole number from 2 to 3 (device.limits.maxBindGroups − 1): groups 0 and 1 are the draw's.` |
| `group` at or past `maxBindGroups` | The same message, with the device's numbers |
| A `@group(n)` with n ≠ g in `bindings` or `wgsl` (comments ignored), a group that is not a number (`@group(G)`) among them | `TerrainDraw: material declares @group(1); its bindings must be at group 2 (material.group).` |
| `entries` that is not an array | `TerrainDraw: material.entries must be an array of GPUBindGroupEntry.` |
| Declarations without `entries` | `TerrainDraw: material declares bindings 0, 1 at group 2 but gives no entries.` |
| `entries` without declarations | `TerrainDraw: material gives entries but declares no binding at group 2.` |
| `entries` whose numbers differ from the declarations' | `TerrainDraw: material.entries bind 0, 2; its declarations at group 2 are 0, 1.` |

The signature check stays as it is (`draw.ts:200`).

### 4.4 The batch (B-I1)

`private readonly batch` becomes `readonly batch: RenderBatch`, documented as follows:
- it is in `pass.batches`, and an engine may move it within that array;
- its pipeline, buffers and bind groups are the draw's: an engine that changes them is on its own, as with any batch;
- `destroy()` removes it.

The casters' batches stay private (not asked).

### 4.5 NG-29

| Option | How | For | Against |
|---|---|---|---|
| **A. `maxTextureArrayLayers` in `PROGRESSION_LIMITS` (recommended)** | One entry, with its consumer named in the list's comment (the terrain's atlas) | What the request asks. An engine-made device gets the adapter's layers: 2,048 on both GPUs here, through D3D12 under Node/Dawn and in Chrome (EG8; no Vulkan or Metal adapter was measured), and `TerrainDraw` up to its own 1,024 | Core changes, where 1.3.2's production core was 1.3.1's byte for byte. The spec's caution about better limits applies to every raised limit; no cost is known for this one |
| B. Core unchanged; the guide's own-device path | `init(…, { device })` with the limit asked for | No core change | Every app that wants a bigger atlas writes device creation itself, and loses the other negotiated features and limits unless it repeats them |

`TerrainDraw`'s own range, 64 to 1,024, stays (§6.7: "1,024 layers are not assumed portable"). Its default, 256, stays
too, so an app's atlas is the same size on every device unless it asks.

The refusal above the device's limit gains a hint: `TerrainDraw: atlasTiles 512 is above this device's
maxTextureArrayLayers (256); a device init creates asks for the adapter's, and an adopted device must ask for it.`

## 5. Tests, each seen failing first

**Headless,** a new file `test/terrain-material.test.mjs` in `test:terrain`, on EH12's mock device (it records the
pipelines compiled and the bind groups made):

| Test | What | Catches |
|---|---|---|
| TM1 | With no bindings: the colour shader's SHA-256 for four option sets equals 1.3.2's, recorded from 1.3.2's `dist` before any change (P-M5). The caster shader likewise | Any drift in the shader without bindings (M-I1) |
| TM2 | Each refusal of §4.3, by its message, with no pipeline compiled and no texture made (P-M4) | A missing or late refusal |
| TM3 | With bindings at 2, and at 3: the declarations emitted before `wgsl`; one reference per declaration in `fs_main` (`&` for buffers, none for handles), none in the caster shader; the bind group at g made from the colour pipeline's layout with the caller's entries; an empty group at 2 when g is 3; `destroy()` destroys none of the caller's buffers | M-I3 to M-I6 on the CPU side |
| TM4 | `draw.batch` is the batch in `pass.batches`; moved to the front, `destroy()` still removes it (P-B1) | B-I1 |
| TM5 (added in the build) | The guide's material example: type-checked against `dist`'s declarations, bundled, and run on the mock, its uniform bound at group 2 | A guide that drifts from the API |
| H8 (core) | The raised limits now include `maxTextureArrayLayers`, and only it (P-L1) | L-I1 |

**On the device,** EG7 and EG8 in `test/terrain-gpu/run.js`, on the three hosts (Node/Dawn AMD and NVIDIA, Chrome
AMD):

| Test | What | Catches |
|---|---|---|
| EG7a | A material returns a caller's uniform colour: the ground's pixels are that colour. A queue write of another colour, then a frame: the new colour (P-M1) | Entries not bound, copied, or rebound only at `create` |
| EG7b | A material declaring a uniform, a storage buffer, a texture and a sampler, reading the uniform only: no WebGPU error, and it draws (P-M2). As built, the texture and the sampler were added, so that a reference to each kind compiles on the device | The layout dropping an unread binding |
| EG7c | EG6's ridge under a material at group 2 multiplying its colour by `terrainShadow(p)`: the shadow where the surface query puts it, as EG6 measures (P-M3) | The receiver broken by the material's group |
| EG7d | A material at group 3, group 2 empty: no WebGPU error, and it draws (P-M6) | A group left unset |
| EG7e | `draw.batch` moved to the front of `pass.batches`: it still draws (P-B1) | |
| EG8 | An engine-made device: `atlasTiles: 512`, 512 distinct tiles set, a frame drawn, no WebGPU error. The same with `autoNegotiate: false`: refused, naming 256. Each device's `maxTextureArrayLayers` printed (P-L2) | L-I1 on a real adapter |
| C7 (core) | Unchanged: it already loops over `PROGRESSION_LIMITS` | |

**Mutants,** each to be caught:
- the references dropped;
- `&` dropped for buffers;
- the bind group made at 2 whatever `group` says;
- the empty group 2 not made;
- the group refusal left out;
- `entries` bound to the casters;
- the bindings emitted when absent (TM1);
- the new limit left out of `PROGRESSION_LIMITS`.

**Sizes:** the draw entry's line is 9,400 B, with 8,833 B measured. The refusals and the declaration pattern should
cost about 300 to 450 B. If the entry ends above the line, I will stop and ask the user, as for E3.5. Core grows by
the one array entry, about 25 B, under no line.

## 6. Docs and release

- **`docs/api/terrain.md`:**
  - the `material` row and a "Material bindings" paragraph, with the names the shader already declares (§3);
  - `draw.batch` under "Each frame and each tile";
  - the refusals table;
  - "The cover with the lookahead fits the 256 array layers…" rewritten for NG-29.

  EH12's example stays as it is. **As built:** the bindings paragraph gained a short example of its own, checked by
  TM5 as EH12 checks the other.
- **`docs/api/core.md`:** four limits, the new one's consumer named.
- **`terrain-design.md` §6.7:** a pointer here, from the material hook.
- **`docs/release-1.3.3.md`,** and `package.json` 1.3.3 with the agent kit's version (`test:agent-kit` fails on the
  bump until it names it), if the user chooses 1.3.3 (Q-T1).
- **`plan.md` §5:** an item for these requests, dated.
- **Not edited:** Axion's request list, which is Axion's.

## 7. Build order

| Phase | What | Exit |
|---|---|---|
| T1, NG-28 | TM1's goldens recorded from today's `dist` first; then `draw.ts`; TM1–TM4; EG7a–e; the guide's sections | The headless suites exit 0; EG1–EG7 on the three hosts; the mutants caught; the draw entry under its line. One commit |
| T2, NG-29 | `PROGRESSION_LIMITS`; the refusal's hint; H8; EG8; core's and the guide's paragraphs | H8, C7 and EG8 on the three hosts; the core suites. One commit |
| T3, the release | 1.3.3 in `package.json`, the agent kit, the release note | Every headless suite and the GPU matrix, as for 1.3.2. One commit. Tag, publish and push stay the user's |

Each commit is validated alone in a temporary worktree, as the tree holds others' uncommitted files.

## 8. Not here

- **NG-21's CPU height query:** shipped in 1.3.2 (`TerrainSurface`).
- **The list's "may follow" items,** not asked yet: NG-12's external backing for scatter (D6), a cull per cascade for
  the terrain's casters, and a `depth32float` main screen pass. Each waits for Axion's C8.1 spikes to ask.
- **Rebinding the entries after `create`** (`setMaterialEntries`): not asked. A caller writes its buffers, and
  replaces the draw to change them.
- **A material in the casters** (alpha-tested ground): not asked. M-I6 keeps them as they are.

## 9. Questions, decided

The user chose as recommended on 2026-11-28: Q-T1, 1.3.3; Q-T2, A. Built, the draw entry came to 9,501 B, past its
9,400 B line (§5); asked, the user raised the line to 9,700 B.

- **Q-T1, the version:** **1.3.3 (recommended)**, bumped in T3, with tag, publish and push left to the user; or both
  requests on `master` with no version until more joins them.
- **Q-T2, NG-29's place:** **A, the limit in core's `PROGRESSION_LIMITS` (recommended)**; or B, core unchanged and
  the own-device path documented.

## Results (2026-11-28)

### T1, NG-28: the material's own bindings, and `draw.batch`

**Built,** in `src/extras/terrain/draw/draw.ts`:
- **`TerrainMaterial`,** exported from `null-graph/terrain/draw`: `{ wgsl, bindings?, entries?, group? }`.
- **`materialBindings`** checks it before anything compiles: the group's range; every `@group` in `bindings` and
  `wgsl`, comments removed; `entries`, an array whose binding numbers equal the declarations'. It returns one
  reference per declaration.
- **The colour shader:**
  - `bindings` is emitted before the material;
  - `fs_main` gains `if (false) { _ = &tint; _ = tex; … }`, with `&` for a buffer and none for a texture or a
    sampler;
  - with no declarations, nothing is added.
- **`create`** binds an empty group from 2 to g − 1, then the caller's entries at g, from the colour pipeline's
  layout. Nothing else changes, and the casters not at all.
- **`readonly batch: RenderBatch`.**

**Two refinements found building it,** both written into the sections above:
- the empty groups below g are made only when there are declarations (M-I4);
- a `@group` whose number is not a literal is refused by the same message as any other wrong group, which saved 28 B
  (§4.3).

**Headless,** `test/terrain-material.test.mjs`, now in `test:terrain` (22 of 22). TM2–TM4 were seen failing on
1.3.2's build; TM1 passed there, as it must, and TM5 was seen failing on two broken copies of the guide's example.

| Test | Result |
|---|---|
| TM1 | Recorded from 1.3.2's `dist` before any change: six option sets (the default material, a game's, a receiver, the positions variant, the casters, and the new fields left empty). Their shaders' and descriptors' SHA-256 and the groups bound equal 1.3.2's |
| TM2 | 17 refusals by message, each with nothing compiled or allocated: six groups out of range (0, 1, 2.5, 4, −2, and 8 with 8 groups); five wrong `@group`s (in `bindings`, in `wgsl`, both at another group, in a material with no `bindings`, and one that is not a number); five about entries (none, no declarations, a number missing, a number twice, not an array); and the signature, still checked first |
| TM3 | At groups 2, 3 and 7 (with 8 groups), with a receiver and casters: the bindings emitted before the material; one reference per declaration, none for a commented-out one; the casters' shader 1.3.2's; the groups bound 0, 1, the empty ones, then g with the caller's own entry objects; none of the caller's buffers destroyed. The positions variant too |
| TM4 | `draw.batch` is the batch in the pass; the batches reversed, `destroy()` removes it; `readonly` in the declarations |
| TM5 | The guide's example type-checks, bundles, and binds its uniform at group 2 on the mock. Broken, it fails: a misspelled buffer (the type check), and a binding off by one (the entries refusal). Once, outside the suites, the example's WGSL also compiled and drew on Node/Dawn |

**On the device,** EG7 in the terrain GPU suite, the same on the three hosts (Node/Dawn on the AMD iGPU and on the GTX
1650, Chrome on the AMD iGPU, each named; T3's matrix), with no WebGPU error:

| Check | Each host |
|---|---|
| EG7a, a caller's uniform | 123,786 of 123,786 ground pixels its colour; after one queue write and no call to the draw, 123,786 of 123,786 the new colour |
| EG7b, an unread storage buffer, texture and sampler | 123,786 of 123,786, no WebGPU error |
| EG7c, beside the receiver | 18,222 of 18,222 pixels agree with the query's sun rays (1,969 in the cast shadow); 9,178 of 9,259 lit pixels bright (99.1%) |
| EG7d, group 3 | 123,786 of 123,786, no WebGPU error |
| EG7e, `draw.batch` moved | 123,786 of 123,786; no batch left after `destroy()` |

**Mutants** of `dist/terrain-draw.js`:

| Mutant | Caught by |
|---|---|
| The references dropped | TM3; EG7b on the device ("binding index 1 not present in the bind group layout") |
| `&` dropped for buffers | TM3; on the device, the compile ("cannot assign 'array<f32>' to '_'") |
| Bound at group 2 whatever `group` says | TM3; EG7d ("binding index 0 not present in the bind group layout") |
| No empty group below g | TM3 only. Dawn draws with group 2 unset, so EG7d passes. The empty group stays, as a guard for an implementation that requires every group of a layout; none was measured here |
| The range refusal left out | TM2 |
| The `@group` refusal left out | TM2 |
| The bindings emitted when absent | TM1 |

The design's "entries bound to the casters" was not run as a mutant: the casters' code never sees the material. TM3
checks that they bind groups 0 and 1 only, and run 1.3.2's shader.

**Size:** the draw entry is 9,446 B min+gzip with T1 (1.3.2: 8,833 B), above the 9,400 B line, against the design's
estimate of 300 to 450 B. The user raised the line to 9,700 B, for T1 and T2 together (§9).

### T2, NG-29: the atlas past 256 layers

**Built:**
- `PROGRESSION_LIMITS` gains `maxTextureArrayLayers` (`src/core/WebGPUContext.ts`);
- the atlas refusal names how to get more layers: `… (256). init raises it to the adapter's unless autoNegotiate is
  false; an adopted device must ask for it.`

**Checked:**
- **H8,** headless: seen failing on the build without the limit, then passing.
- **C7,** on the device: the core suite 22 of 22 on the three hosts (T3's matrix). Before it, one run on the GTX 1650,
  with the laptop on battery at 16%, ended without its summary line and with no failed check; the four runs after it
  passed 22 of 22.
- **EG8,** the same on the three hosts:
  - `maxTextureArrayLayers` is 2,048, the adapter's;
  - a 512-tile atlas holds 512 tiles, and draws 132 of them from layers 339 to 511;
  - its frame equals a 256-tile atlas's of the same view, byte for byte (518,400 of 518,400);
  - with `autoNegotiate: false` the device has 256 layers, and the atlas is refused by name.
- **The mutant,** the limit left out of core's build: caught by H8 and by EG8 ("256 layers (the adapter's 2048)").
- **Size:** the draw entry is 9,501 B (the hint, 55 B), within the user's 9,700 B.

### T3, the release: 1.3.3

**Bumped:** 1.3.3 in `package.json`, the agent kit's entry documents and its release checklist, and `test:agent-kit`
(seen failing on the bump, then 4 of 4). The README's draw row names the bindings. The release note is
[`release-1.3.3.md`](./release-1.3.3.md).

**The GPU matrix,** on the final tree, each adapter named, with no WebGPU error:

| Host | Suites | Checks |
|---|---|---|
| Node/Dawn, AMD iGPU | 20 of 20 | 491 |
| Node/Dawn, GTX 1650 | 20 of 20 | 491 |
| Chrome, AMD iGPU | 16 of 16 | 474 |

A first run with no adapter named put 14 suites on the GTX 1650 and 3 on the AMD iGPU: Node/Dawn's default changes from
one suite's process to the next. It was not counted as the AMD host; the run above names the adapter.

**Headless:** the seventeen suites exit 0 on the final tree, and alone in the temporary worktree, on the development
build.

**Each phase alone,** in a temporary worktree at the commit before it, with its files only:
- T1: `test:terrain` 22 of 22, and the terrain GPU suite 17 of 17 on both GPUs;
- T2: `test:terrain` and `test:core`, the terrain suite 19 of 19 and core 22 of 22 on both GPUs;
- T3: the seventeen headless suites.

**The production build:**
- `npm run build:lib:prod`, two builds, one hash (`75e56c89…`);
- it differs from 1.3.2's committed `dist/index.js` by `,"maxTextureArrayLayers"` alone, 24 B (35,363 to 35,387 B
  minified, 11,217 B gzipped either way);
- on it, core 22 of 22 and the terrain suite 19 of 19 on the AMD iGPU;
- 16 of the 17 headless suites pass on it. Text fails WT4, which expects the minified class name (`de`) in a message
  that is correct, as on every production build since 1.3.0.

**Not done (the user's):** tag `v1.3.3`, publish, push.
