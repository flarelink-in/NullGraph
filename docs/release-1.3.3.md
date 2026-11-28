# null-graph 1.3.3: the terrain's material reads the game's bindings, and atlases past 256 layers

**2026-11-28. Status: built; checked headless and on the device (Node/Dawn on the AMD iGPU and the GTX 1650, headless
Chrome on the AMD iGPU); committed one phase a commit at the user's word; not tagged, not published.**

1.3.3 takes Axion's two requests about the terrain, NG-28 and NG-29 (its `docs/null-graph-requests.md`, §11), written
against 1.3.2. The design is [`terrain-requests-design.md`](./terrain-requests-design.md), and the guide is
[`api/terrain.md`](./api/terrain.md).

**The version.** npm received 1.3.2 on 2026-11-28 at 03:36 UTC, so nothing more could join it. The user chose 1.3.3
("1.3.3 (Recommended)", 2026-11-28).

## 1. What changes

### The terrain's material reads the game's own bindings (NG-28)

- **`TerrainDrawOptions.material`** is now a `TerrainMaterial`: `{ wgsl, bindings?, entries?, group? }`, as
  `VisibilitySystem`'s `vertexHook` takes them.
  - `bindings` is WGSL emitted as it is, before `wgsl`: the declarations at `group`, and their structs.
  - `entries` gives a resource for each binding declared at `group`. They are bound once, at `create`, from the colour
    pipeline's layout, and stay the caller's: a queue write between frames is drawn at the next frame.
  - `group` is 2 by default, and may be up to `device.limits.maxBindGroups − 1`. Groups 0 and 1 are the draw's. At
    group 3, group 2 is bound empty.
  - Every declaration stays in the pipeline's layout whether `terrainColor` reads it or not, so `entries` always match.
  - The shadow casters run no material, and are unchanged.
- **`draw.batch`:** the colour batch, read-only, in its pass's `batches`. An engine may move it within that array to
  order it among its own.
- **Refused by name, before anything compiles:** a group out of range; a `@group(n)` at another group in `bindings`
  or `wgsl` (comments aside); declarations without `entries`, `entries` without declarations, or entries whose
  binding numbers differ from the declarations'.
- **Unchanged without bindings:** the shader, the pipeline's descriptor and the bind groups are 1.3.2's, byte for byte
  (TM1, against hashes recorded from 1.3.2's build).
- **One change for existing code:** a material whose `wgsl` declares a binding at group 0 or 1 is now refused. In
  1.3.2 it compiled, then could not draw: its binding was dropped from the layout, or `createBindGroup` failed.
- **Size:** `null-graph/terrain/draw` is 9.5 KB min+gzip (9,501 B; 1.3.2: 8,833 B). The user raised its line from
  9,400 to 9,700 B.

### Core: texture array layers raised to the adapter's (NG-29)

- **`PROGRESSION_LIMITS`** gains `maxTextureArrayLayers`. A device that `init` creates with `autoNegotiate` (the
  default) now has the adapter's: 2,048 on both measured GPUs, where it had WebGPU's 256.
- **Its consumer** is the terrain's atlas: `TerrainDraw`'s `atlasTiles` can go past 256 tiles, up to its own 1,024.
  Its default stays 256.
- **Unchanged:** a device with `autoNegotiate: false`, and an adopted device (`init(…, { device })`), which has what
  its maker asked for.
- **The refusal** above the device's layers now says how to get more: `TerrainDraw: atlasTiles 512 is above this
  device's maxTextureArrayLayers (256). init raises it to the adapter's unless autoNegotiate is false; an adopted
  device must ask for it.`
- **Core's production build** changes by that one entry: `dist/index.js` is this tree's production build.

## 2. How it was checked

**Headless:** the seventeen suites exit 0 on the final tree, on the development build.
- **`npm run test:terrain`, 22 of 22.** It gains TM1–TM5 (`test/terrain-material.test.mjs`):
  - TM1: with no bindings, six option sets against hashes recorded from 1.3.2's build;
  - TM2: 17 refusals, each with nothing compiled or allocated;
  - TM3: emission, references, groups and ownership at groups 2, 3 and 7;
  - TM4: `draw.batch`;
  - TM5: the guide's new example, type-checked, bundled and run on a mock device.
- **`npm run test:core`:** H8 pins the four raised limits.
- **The agent kit:** 4 of 4.

**On the device:** the GPU matrix on the final tree, each adapter named, with no WebGPU error:

| Host | Suites | Checks |
|---|---|---|
| Node/Dawn, AMD iGPU | 20 of 20 | 491 |
| Node/Dawn, GTX 1650 | 20 of 20 | 491 |
| Chrome, AMD iGPU | 16 of 16 | 474 |

1.3.2's matrix had 482 and 465. It ran before NG-27, whose world-text checks add 2, and the terrain suite gains 7 (12 to
19). Its new checks are the same on the three hosts:
- **EG7a:** a caller's uniform drawn on all 123,786 ground pixels, and after one queue write and no call to the draw, the
  new colour on all of them;
- **EG7b:** a material declaring a storage buffer, a texture and a sampler it never reads binds, and draws;
- **EG7c:** EG6's ridge under a material at group 2 beside the receiver, where 18,222 of 18,222 pixels agree with the
  surface query's sun rays;
- **EG7d and EG7e:** a material at group 3, and the batch moved to the front of its pass;
- **EG8:** a 512-tile atlas draws 132 tiles from layers 339 to 511, its frame equal byte for byte to a 256-tile
  atlas's. With `autoNegotiate: false` the device keeps 256 layers, and the atlas is refused by name.

One core GPU run on the GTX 1650, while the laptop was on battery, ended early with no failed check. The four runs after
it, and the matrix, passed.

**Seen failing:** every new test, first. Eight mutants of `dist`, seven for NG-28 and one for NG-29, were each caught.
One of them, the empty group below a material's left out, is caught only headless: Dawn draws with that group unset.

**Each phase alone,** in a temporary worktree:
- **NG-28:** `test:terrain`, and the terrain GPU suite 17 of 17 on both GPUs;
- **NG-29:** `test:terrain` and `test:core`, and the terrain and core GPU suites on both GPUs;
- **the release:** the seventeen headless suites.

**The production build** (`npm run build:lib:prod`; two builds, one hash):
- core's bundle differs from 1.3.2's by `,"maxTextureArrayLayers"`, 24 B (35,387 B minified; 11,217 B gzipped, as
  before);
- on it, the core and terrain GPU suites pass, 22 of 22 and 19 of 19 on the AMD iGPU;
- 16 of the 17 headless suites pass on it. Text fails WT4 alone, which builds its expected message from a class name
  the minifier renames. Every production build since 1.3.0 does the same.

## 3. Adopting it

- **Install:** `npm install null-graph@1.3.3` once it is published.
- **NG-28, Axion's C8.4:** the workaround of the ground design's §5.5 can go:
  - the look's ground is `material: { wgsl: <the game's terrainColor>, bindings: <the frame and look blocks at
    group 2>, entries: <the look's two buffers> }`;
  - `draw.batch` replaces taking the last batch of the pass, and can be kept among the opaque batches;
  - no touch lines: an unread block stays bound.
- **Names the draw's shader already declares,** which `bindings` must leave out: `Camera` among them (from
  `CAMERA_WGSL`). Axion's look header declares its own `struct Camera`, so the header given as `bindings` must be one
  without it. The guide lists the others.
- **NG-29:** a device `init` creates holds an atlas of 512 tiles or more. A recipe whose cover needs 257 tiles (Axion's
  4,096 m cell with K = 7 and the default ranges) can raise `atlasTiles`.

## 4. Not done

- **Tag and publish (the user's):** tag `v1.3.3` and `npm publish`, by the release checklist in
  [`agent/validation.md`](./agent/validation.md). `master` is not pushed.
- **The request list's "may follow" items,** not asked yet: an external backing of `VisibilitySystem` for scatter, a
  cull per cascade for the terrain's casters, and a `depth32float` main screen pass.
- **Rebinding a material's entries after `create`,** and a material in the casters: not asked.
