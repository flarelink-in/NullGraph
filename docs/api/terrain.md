# Terrain: generated ground, queried and drawn

Two optional entries:
- **`null-graph/terrain`, the ground on the CPU:** generation, bounds and the surface query. It imports nothing of
  WebGPU, and runs in Node and in any worker.
- **`null-graph/terrain/draw`, the GPU half:** tile selection and `TerrainDraw`.

An app that imports neither carries none of either. Importing only part of an entry carries only that part: generation
without the query, or selection without the draw.

The ground is a heightfield, generated tile by tile from a recipe, a seed and stamps (all data). The same inputs give
the same bytes in V8, SpiderMonkey and JavaScriptCore. It is drawn relative to the camera's cell, with levels of
detail and no cracks, and it answers a walker's surface query on the CPU. The design and its measurements are in
[`../terrain-design.md`](../terrain-design.md); the streaming budget is in
[`../terrain-ride-design.md`](../terrain-ride-design.md).

## A complete example

The host supplies an initialized `NullGraph` and a pass to draw into, and sets the engine camera each frame relative to
the same cell. This example does five things:
- streams the tiles the camera wants, now and up to 1 s ahead;
- evicts the least recently wanted when the atlas is full;
- draws the frame;
- finds the ground under a walker;
- makes its tiles inline for brevity.

A game makes its tiles on a data worker instead: one keeps up at 60 km/h ([Streaming](#streaming)).

```ts
import type { NullGraph, RenderPassNode } from 'null-graph';
import { columnBounds, makeTile, surfaceHit, TerrainSurface, type Column, type Stamp, type TerrainRecipe, type TileKey } from 'null-graph/terrain';
import { selectTiles, TerrainDraw, terrainRanges } from 'null-graph/terrain/draw';

/** Rolling ground in 1,024 m cells; grass where it is flat, rock where it is steep. */
export const recipe: TerrainRecipe = {
    version: 1, cellSize: 1024, finestLevel: 5, tileQuads: 64, base: 20,
    layers: [
        { kind: 'value', lattice: 512, octaves: 3, amplitude: 24, gain: 0.5, salt: 0x51a70001 },
        { kind: 'value', lattice: 64, octaves: 3, amplitude: 2, gain: 0.5, salt: 0x51a70002 },
    ],
    materials: [
        { slope: [0.9, 1], slopeBlend: 0.05, height: [-1000, 1000], heightBlend: 0 },
        { slope: [0, 0.92], slopeBlend: 0.05, height: [-1000, 1000], heightBlend: 0 },
    ],
};

/** A road flattened to its own level, from 20 m to 24 m, in column (0, 0). */
export const stamps: Stamp[] = [{
    id: 1, priority: 0, anchor: { x: 0n, z: 0n }, falloff: 20, op: 'flatten', amount: 0,
    shape: { kind: 'corridor', width: 8, points: [{ x: 100, z: 100, y: 20 }, { x: 900, z: 300, y: 24 }] },
}];

type Cell = { x: bigint; y: bigint; z: bigint };
type V3 = [number, number, number];
const ATLAS = 256;                     // TerrainDraw's default, which any device holds (WebGPU's default is 256 array layers)

export async function groundInScene(engine: NullGraph, pass: RenderPassNode, seed: number) {
    const source = () => stamps, L = recipe.cellSize, K = recipe.finestLevel, ranges = terrainRanges(K);
    const draw = await TerrainDraw.create(engine, pass, { recipe, atlasTiles: ATLAS });
    const surface = new TerrainSurface(recipe, seed, source);
    const hit = surfaceHit();
    const resident = new Map<string, { key: TileKey; wanted: number }>();
    const bounds = new Map<string, readonly [number, number]>();
    const boundsOf = (c: Column) => {
        const k = `${c.x},${c.z}`;
        let b = bounds.get(k);
        if (!b) { b = columnBounds(recipe, source, c); bounds.set(k, b); }
        return b;
    };
    let frame = 0;

    /** Every tile of the full-detail cover at a point given by a cell and a position that may lie past it. */
    function coverAt(cell: Cell, p: V3, into: Map<string, TileKey>) {
        const dx = Math.floor(p[0] / L), dy = Math.floor(p[1] / L), dz = Math.floor(p[2] / L);
        const view = { cell: { x: cell.x + BigInt(dx), y: cell.y + BigInt(dy), z: cell.z + BigInt(dz) },
            x: p[0] - dx * L, y: p[1] - dy * L, z: p[2] - dz * L };
        for (const t of selectTiles({ cellSize: L, finestLevel: K, ranges, radius: 1 }, view, () => true, boundsOf)) {
            for (let k = t.level; k >= 0; k--) {        // the leaf and its ancestors: a split needs all four children
                const key = { column: t.column, level: k, i: t.i >> (t.level - k), j: t.j >> (t.level - k) };
                into.set(`${key.column.x},${key.column.z},${k},${key.i},${key.j}`, key);
            }
        }
    }

    /** Once a frame: the camera's cell, its position in the cell, and its velocity in m/s. */
    function update(cell: Cell, local: V3, velocity: V3): number {
        frame++;
        const wanted = new Map<string, TileKey>();
        for (const ahead of [0, 0.5, 1]) {
            coverAt(cell, [local[0] + velocity[0] * ahead, local[1] + velocity[1] * ahead, local[2] + velocity[2] * ahead], wanted);
        }
        for (const [name, key] of wanted) {
            const r = resident.get(name);
            if (r) { r.wanted = frame; continue; }
            if (resident.size >= ATLAS) {                // make room: the least recently wanted tile not wanted now
                let victim: string | null = null, oldest = Infinity;
                for (const [n, x] of resident) if (!wanted.has(n) && x.wanted < oldest) { victim = n; oldest = x.wanted; }
                if (victim === null) break;            // everything resident is wanted: the rest waits a frame
                draw.removeTile(resident.get(victim)!.key);
                resident.delete(victim);
            }
            draw.setTile(makeTile(recipe, seed, source, key));
            resident.set(name, { key, wanted: frame });
        }
        draw.view(cell, local);
        return draw.stats.drawnTiles;
    }

    /** The ground under a walker: its height in the frame of the walker's cell, or null where there is none. */
    function feet(cell: Cell, p: V3): number | null {
        surface.support({ cell, x: p[0], y: p[1], z: p[2] }, 2, 50, hit);
        return hit.hit ? hit.y : null;
    }

    return { draw, surface, update, feet, destroy: () => draw.destroy() };
}
```

`test/terrain-guide.test.mjs` (EH12) takes this block from this file and checks it three ways:
- it type-checks against `dist`'s declarations;
- it bundles;
- it runs on a mock device: it streams a moving camera's tiles, draws them, and finds the road under a walker's feet.

## Positions: cells and the floating origin

A world position is a cell, three `bigint` axes, plus a position in metres inside it, each in `[0, cellSize)`. Columns
are cells' `(x, z)`.
- Generation, bounds and the query take a column or a cell explicitly, so the ground is the same at column 2^62 as at 0.
- `TerrainDraw` draws relative to the camera's cell, and every vertex position it sends is an exact f32. One pose
  drawn from the cells on either side of a border gives the same tiles and the same ground (EG3). The drawn ground is
  within 1 mm of the query at columns 2^40 and −2^62, as at 0 (EG2).
- Normalize a position into its cell before handing it over: `selectTiles`, `view()` and the query refuse a position
  outside `[0, cellSize)`. The example's `coverAt` normalizes a point ahead of the camera this way.
- The engine camera's view matrix must use the same frame: the camera at its position in its cell.

## The recipe and the stamps

A **recipe** is the ground's shape everywhere:

| Field | Meaning | Allowed |
|---|---|---|
| `version` | The format of the recipe | `TERRAIN_FORMAT`, 1 |
| `cellSize` | `L`, a cell's side in metres | A power of two from 64 to 65,536 |
| `finestLevel` | `K`, the levels of detail below a column's root tile | 0 to 8 |
| `tileQuads` | `N`, quads along a tile's side | 16, 32, 64 or 128 |
| `base` | The height everything adds to | Finite |
| `layers` | Value-noise layers: `lattice` (a power of two, metres), `octaves` (1–8), `amplitude`, `gain` (0–1], `salt` (u32) | At most 8 |
| `materials` | Rules: a slope band in cosines of the normal's y, a height band in metres, each with a blend | At most 4 |

The finest spacing is `L / (2^K · N)`: 0.5 m for the example.

**Stamps** are the game's edits. Each is anchored at a column and placed in metres from that column's origin.

| Shape | Placed by | Ops |
|---|---|---|
| `disc` | centre and radius | raise, lower, set, flatten, paint |
| `rect` | centre, half-extents, a unit axis | raise, lower, set, flatten, paint |
| `corridor` | points `{ x, z, y }` (2 to 4,096), a width, and `smooth` (1.3.6; below) | raise, lower, set, flatten, paint; `flatten` targets the line's own `y`, interpolated along its segment |
| `image` | origin, spacing, `cols × rows` heights | set, flatten |

- **Weight:** 1 within the shape, falling to 0 over `falloff` metres.
- **Ops:** `raise` and `lower` add or take away `amount`, and `set` and `flatten` blend towards a target height.
  `paint` gives material `amount` (0–3) its weight, without changing heights.
- **Order:** stamps apply in `(priority, id)` order, so the result does not depend on the order a source lists them.
- **`hole`:** reserved for the companion's holes (not built), and refused.

### A smooth corridor (1.3.6)

`smooth: true` on a corridor blends the segments near each point, where a plain corridor takes its nearest segment.
- **What it fixes:** a plain corridor's target jumps on the inside of every bend, between a hairpin's arms and where a
  loop closes, and its slope creases there. A smooth corridor's height and slope are continuous everywhere.
- **What it keeps:**
  - Mid-segment it is the plain corridor, to the bit.
  - It passes through each joint's height, where a joint turns by up to 120° and no other part of the corridor lies
    near it.
  - Past an open end it is flat at the end's height.
  - It reaches no farther than the plain corridor, and weighs no more anywhere.
- **A loop:** a smooth corridor whose last point equals its first (x, z and y) closes there, with no seam.
- **Overshoot:** beside a peak its target can rise a little above its points: 5.5 mm at most on Orion Racer's tracks,
  more at a sharp peak. `columnBounds` allows for it.
- **Its rules:** a width > 0, and every joint turning by less than 179.9°.
- **Its cost:** about 0.7 µs a sample within its reach, as a tile pays it.
  - Across the tiles a road reaches, a finest tile costs about 1.5 times a plain road's.
  - A tile under both a smooth road and a smooth valley floor 116 m wide costs about 3 times. A wide corridor blends
    more segments at each point.
  - Costs and the method: [`../terrain-corridor-design.md`](../terrain-corridor-design.md) (Results).

### A grade limit (1.3.6)

`maxGrade` and `maxFalloff` on a `flatten` widen its falloff where the target is far above or below the ground, so
that its shoulder's grade, rise over run, stays near `maxGrade`.
- **How:** the falloff grows with the gap between the target and the ground beneath, up to `maxFalloff` metres.
- **What it holds:** on level ground the shoulder is no steeper than `maxGrade` while the falloff it needs fits within
  `maxFalloff`. A deeper gap, or sloping ground, can still give a steeper shoulder.
- **Continuous:** the height and the slope stay continuous across the widening. Near `maxFalloff` it eases into the
  cap rather than stopping at it.
- **The price is the ground itself:** a deep cut lowers the ground tens of metres beside the road.
- **Its rules:** both fields or neither, on a `flatten` only. `maxGrade` > 0 and `maxFalloff` > `falloff`.
- **Its reach:** the shape plus `maxFalloff`. Index stamps by `stampExtent` (below), which includes it.

```js
const road = { id: 40, priority: 1, anchor, op: 'flatten', amount: 0, falloff: 15, maxGrade: 0.35, maxFalloff: 60,
    shape: { kind: 'corridor', width: 27, smooth: true, points } };   // points: { x, z, y }, the last equal to the first: a loop
```

A library before 1.3.6 ignores these fields without a word and gives a plain corridor, so a game that uses them needs
1.3.6 or later. Since 1.3.6 a key format 1 does not know is refused, typos included.

A **source** is `(column) => stamps`. It must give every stamp whose reach meets the column and its one-sample halo. A
small world can give every stamp to every column; a large one indexes them, by `stampExtent(stamp)`, the reach in the
stamp's anchor frame.

## Generation: `null-graph/terrain`

| Function | Returns |
|---|---|
| `makeTile(recipe, seed, source, key)` | A `Tile` for `key = { column, level, i, j }`: `(N + 3)²` f32 heights with a one-sample halo, rows by z then x; `(N + 1)²` × 4 u8 material weights summing to 255; its `min`, `max` and `spacing` |
| `sampleHeight(recipe, seed, source, column, x, z)` | The height at a point, an f64: as an f32, a tile's sample there, bit for bit |
| `sampleGradient(…)` | `[h, ∂h/∂x, ∂h/∂z]`, the exact gradient the material rules use |
| `columnBounds(recipe, source, column)` | `[lo, hi]`: every height of the column lies within it (conservative) |
| `cellMayHoldGround(recipe, source, column, y)` | Whether cell `y` of the column may hold ground; a cell it says no to holds none |
| `checkRecipe`, `checkStamp` | The recipe or stamp, or a refusal that names the field |
| `stampExtent(stamp)` | `[minX, maxX, minZ, maxZ]`, the stamp's reach in its anchor frame, falloff (or `maxFalloff`) included; conservative (1.3.6) |

- **Pure:** the same inputs give the same bytes in V8, SpiderMonkey and JavaScriptCore, with and without the JIT (EH2,
  nine runs), in any order and in any worker.
- **Seamless:** where tiles share an edge, across levels and across columns, their samples are equal, bit for bit.
- **Cost:** with S11's recipe (four layers, 13 octaves, a route's corridors; N = 64, K = 5), a finest tile took
  3.5 ms in V8 and a column's root tile 15 ms. Fewer layers and stamps cost less, and smooth corridors cost more (above).

## The surface query: `TerrainSurface`

```ts
const surface = new TerrainSurface(recipe, seed, source, { cachedTiles: 256, maxNewTiles: 4, tiles: provider });
```

It answers on the finest level's triangles, the same surface `TerrainDraw` draws at its finest level. A query point
is `{ cell, x, y, z }`. Answers go into a `SurfaceHit` the caller reuses (`surfaceHit()`): `hit`, the point, the
normal, `distance`, the dominant `material`, and `recovery`.

| Method | Answers |
|---|---|
| `support(p, up, down, out)` | The highest point of the surface between `p.y − down` and `p.y + up` at `p`'s `(x, z)` |
| `solid(p)` | `p.y` minus the surface's height there: negative below it |
| `ray(origin, dx, dy, dz, length, out)` | The first hit along a unit direction, up to 512 m |
| `contact(centre, radius, out)` | A sphere's deepest penetration (radius up to 8 m). Touching within 1 µm counts. A centre below the surface is answered by vertical recovery, labelled `recovery` |
| `sweep(from, to, radius, out)` | A moving sphere's first contact: its fraction of the path (up to 64 m). Continuous, so a thin ridge cannot be tunnelled through |
| `prewarm(p, radius)` | Makes the tiles under a square ahead of time, outside any budget |

- **Budgets:** a call makes at most `maxNewTiles` tiles (4 by default). Past that it is refused before it makes any,
  naming the budget, so a tick never generates unexpectedly. Call `prewarm` ahead of the walker, or hand over the data
  worker's tiles with `tiles`: they are the same bytes.
- **Caps:** lengths, paths and radii are capped as above, and refused by name past them. `stats` counts tiles made and
  handed over, cache misses, and quads and triangles tested.

## Drawing: `null-graph/terrain/draw`

**Selection.** `selectTiles(options, view, resident, bounds)` picks the tiles to draw for a camera:
- levels of detail by distance, with `terrainRanges(K)` giving 64 m doubling per level;
- a tile split only when all four of its children are resident;
- neighbours at most one level apart;
- edge flags where a neighbour is coarser.

It is pure CPU, so a data worker can use it to decide what to make, and bundles to about 4 KB without the draw.

Since 1.3.4 it selects the same tiles and flags as before in a third to a half of the time. Given a fifth argument, a
`SelectReport`, it sets `report.margin`: the distance, in metres, the camera may move in the same cell, with the same
tiles resident, and select the same. It is the least gap between a node's box and the range its split was decided
against, and Infinity when no decision depends on the position. A streamer that asks for its cover every frame can
reuse it the same way the draw does. The report may also carry two hooks, which the draw's arrival morph uses:
`waiting(column, level, i, j)` is told of each tile drawn whole although within its split range (a child not resident,
or held for the balance), and `whole(column, level, i, j)` returning true holds a node unsplit.

**`TerrainDraw.create(engine, pass, options)`** compiles one pipeline and allocates the atlas.

| Option | Meaning | Default |
|---|---|---|
| `recipe` | The ground's recipe (its `N`, `K` and `L` size everything) | required |
| `atlasTiles` | Resident tiles, 64 to 1,024, at most the device's `maxTextureArrayLayers` (see [Streaming](#streaming)) | 256 |
| `ranges` | Distances per level, coarsest first, each double the next | `terrainRanges(K)` |
| `morph` | The outer share of each range given to the morph between levels | 0.3 |
| `radius` | Columns drawn around the camera's: `(2R + 1)²` | 1 |
| `arrivalMorph` | Seconds, 0 to 2, over which a split made by a tile's arrival morphs in from its parent's surface (1.3.4; below) | 0: it snaps, as in 1.3.3 |
| `material` | `{ wgsl, bindings?, entries?, group? }`: `wgsl` defines `fn terrainColor(p: vec3f, n: vec3f, w: vec4f) -> vec3f`; the rest are its own bindings (below) | Four colours by the weights |
| `targetFormat`, `depthFormat` | The pass's formats | the pass's: its declared depth format, the engine's on a main-screen pass, else `depth24plus` |
| `shadows` | A `ShadowSystem` to receive | none |
| `debug` | `'position'`: write each pixel's cell-relative position to an `rgba32float` target | none |

The colour pipeline takes its pass's depth compare: `'greater'` in a reversed pass (1.3.6, [core](./core.md#a-reversed-depth-136)).
The casters draw into the cascades, which stay standard.

**Each frame and each tile:**
- **`setTile(tile)` and `removeTile(key)`:** the caller streams. The atlas never evicts on its own; a full atlas
  refuses by name.
- **`view(cell, local, options?)`:** once a frame, with the camera's cell and position. It selects among the resident
  tiles, writes the instances, and returns the drawn tiles. `stats` gives `drawnTiles` (the selection),
  `residentTiles` and `morphingTiles`.
- **A kept selection** (1.3.4): while it would select the same, `view()` keeps the last selection and returns the same
  array. That holds while no tile has come or gone, the camera is in the same cell, and it has moved less than the
  selection's margin (`SelectReport`). Without a camera, nothing is then written again. `stats.reused` says whether it
  did. It is exact, not a hysteresis: a kept frame draws what a new selection would.
- **`options.camera`** (1.3.4): the `Camera` the pass draws with this frame. Given, the colour batch draws only the
  tiles whose boxes (their own height bounds included) meet its frustum, and each caster batch only those that meet
  its cascade. Neither cull changes a pixel or a shadow; they save the GPU the tiles behind the camera, and the
  casters outside each cascade. `stats.colorTiles` and `stats.casterTiles` (one count a cascade) say how many are
  left. With casters, call `shadows.update(camera)` first: the casters are culled to the cascades it last fitted.
  Left out, every selected tile is drawn and cast, as in 1.3.3.

  ```ts
  shadows.update(camera);
  draw.view(cell, local, { camera });
  ```
- **The arrival morph** (1.3.4, `arrivalMorph`): a tile that comes while the camera is already inside its range used
  to change the surface in one frame. With `arrivalMorph`, its parent's split eases in instead: its children start at
  the parent's surface and reach their own over that many seconds. While they fade they are not split further, so a
  camera that slows refines a level at a time. A split by distance alone, the camera crossing a range, is unchanged.
  - `view(…, { time })` gives the frame's time in seconds (default `performance.now() / 1000`). A film or a held
    instant passes its own.
  - `stats.fading` counts the splits fading now. At most 256 fade at once; past that an arrival snaps, counted in
    `stats.unfaded`.
  - It is watertight: a vertex two tiles share gets the same morph from either.
  - The children start exactly at the parent's surface where the parent is not itself in its own morph band. Within
    the band, the difference is the parent's own morph, as at any split by distance.
  - With 0, the default, the shaders and the instances are 1.3.3's.
- **`setRangeScale(s)`** (1.3.4): the ranges and their morph bands times `s`, from 1/8 to 8 of those `create` was given,
  from the next `view()`. Finer when the camera is slow (a subtler morph), coarser at speed or when the frame is
  short. Every morphing vertex moves at once, by about `Δs / (s · morph)` of its half-sample offset, so change it a
  little a frame (1 to 2%). `draw.ranges` gives the ranges as scaled, frozen: a streamer that calls `selectTiles` itself
  uses them, so that it asks for the tiles the draw will select.
- **`draw.batch`** (1.3.3): the colour batch, in the pass's `batches`. An engine that orders its own batches may move
  it within that array, for example among its opaque ones. Its pipeline, buffers and bind groups are the draw's.
- **`destroy()`:** releases the pipeline's batch, the atlas, the grid and any caster batches.

**The material** is the game's WGSL:
- `p` is the position relative to the camera's cell, `n` the normal, and `w` the four material weights (0–1).
- It may call `fn terrainShadow(p: vec3f) -> f32`: 1 lit, 0 shadowed, and always 1 without `options.shadows`.
- A material that ignores it still works.

**The material's own bindings** (1.3.3) let it read the game's uniforms: a sun that moves through the day, fog, a
palette.

```ts
const sky = engine.device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
const draw = await TerrainDraw.create(engine, pass, { recipe, material: {
    bindings: `struct Sky { sun: vec3f, warmth: f32, fog: vec4f };
@group(2) @binding(0) var<uniform> sky: Sky;`,
    wgsl: `fn terrainColor(p: vec3f, n: vec3f, w: vec4f) -> vec3f {
    let lit = max(dot(n, sky.sun), 0.0) * terrainShadow(p);
    let c = mix(vec3f(0.31, 0.45, 0.20), vec3f(0.43, 0.41, 0.39), w.z) * (0.3 + 0.7 * lit);
    return mix(c, sky.fog.rgb, clamp(length(p) * sky.fog.w, 0.0, 1.0));
}`,
    entries: [{ binding: 0, resource: { buffer: sky } }],
} });
// each frame, or whenever the hour changes: the next frame draws it, with no call to the draw
engine.device.queue.writeBuffer(sky, 0, new Float32Array([0.4, 0.8, 0.3, 1, 0.7, 0.75, 0.8, 0.0005]));
```

- **Where:** declarations go at `group`, 2 by default, in `bindings` or in `wgsl`. `bindings` is emitted as it is,
  before `wgsl`. Groups 0 and 1 are the draw's (the receiver of `options.shadows` is group 1), so `group` is 2 to
  `device.limits.maxBindGroups − 1`, which is 3 on a device with WebGPU's defaults. At group 3, group 2 is bound empty.
- **Kept, read or not:** every declaration stays in the pipeline's layout even when `terrainColor` does not read it.
  So `entries` always match.
- **`entries`:** a resource for each binding declared at `group`, no more and no fewer. They are bound once, at
  `create`.
- **The caller's:** the draw never writes, copies or destroys them. Write them through the queue, and keep them alive
  while the draw is.
- **Not in the casters:** the shadow casters run no material.
- **Names the draw's shader already declares,** which a material must not declare again: `Camera`, `camera`, `Inst`,
  `insts`, `TerrainU`, `T`, `heights`, `weights`, `startOf`, `invOf`, `heightAt`, `canon`, `V`, `vertexAt`, `Out`,
  `vs_main`, `fs_main` and `terrainShadow`. With `options.shadows`, also the shadow receiver's names, such as
  `sampleShadow`. A repeat fails the compile, and `create` rejects with the device's message.
- **Refused by name before anything compiles:**
  - a `group` outside that range;
  - a `@group(n)` at another group, in `bindings` or `wgsl`, comments aside;
  - declarations without `entries`, `entries` without declarations, or `entries` whose binding numbers differ from
    the declarations'.

**Shadows:**
- **Casting:** `await draw.casters(shadows)` puts the terrain in each cascade of a Phase 1 `ShadowSystem`, using the
  same tiles, edge flags and morph as the main view. It is idempotent, and `destroy()` removes it.
- **Receiving:** pass the system as `options.shadows`.
- **Phase 1 only:** a system in the atlas path (`atlasSize`) is refused by name, for casting and receiving.
- **Cost:** each cascade draws the whole resident cover (see [Costs](#costs)).

## Streaming

The loop is the game's: the library makes and draws tiles but never decides what to keep. The example's loop is the
one E3.4 measured over a 6 km ride at 60 km/h, with one data worker making the tiles:
- **Wanted:** the full-detail cover at the camera, and at the camera moved by its velocity for 0.5 s and 1 s.
- **Requested:** each wanted tile neither resident nor already asked for.
- **Uploaded:** when ready, making room by evicting the least recently wanted tile not wanted now.
- **A loading screen** first makes the starting cover: about 180 tiles, 0.9 s on one worker.

| Measured (EG4, Node, a worker thread) | |
|---|---|
| Frames with a wanted tile missing | 0 of 21,600 |
| How early each tile was ready | at least 0.79 s (median 0.97 s) |
| The worker busy | 2.5–2.6% on average; 22–25% in its worst second (a column crossing) |
| Tiles wanted at once | at most 177; with the lookahead, about 238 |

The cover with the lookahead fits the default 256-tile atlas, with little to spare. A recipe with more levels or longer
ranges can need more: Axion measured 257 tiles for a 4,096 m cell with K = 7 and the default ranges. Since 1.3.3 a
device that `init` creates has the adapter's `maxTextureArrayLayers` (2,048 on the measured desktop GPUs), so
`atlasTiles` can go up to 1,024 there. WebGPU's default, 256, is what a device keeps with `autoNegotiate: false`, and
what an adopted device (`init(…, { device })`) has unless its maker asked for more.

## Costs

Frame times in headless Chrome at 1920 × 1080, along the same ride: the GPU's passes and the main thread's work (EG5).

| GPU | Terrain alone, p99 | With 4 shadow cascades, p99 | Main thread, p99 |
|---|---|---|---|
| AMD Radeon iGPU (GCN 5) | 1.86 ms | 8.69 ms | under 1 ms |
| NVIDIA GTX 1650 | 2.04 ms | 2.85 ms | under 1 ms |

On the iGPU the cascades take 5.6 ms of the 7.8 ms (p50): each draws the whole resident cover.

Sizes, minified and gzipped:

| Bundle | Size |
|---|---|
| Generation alone | 10.3 KB, with 1.3.6's smooth corridors and grade limits |
| `null-graph/terrain`, whole | 16.0 KB |
| `null-graph/terrain/draw` | 9.5 KB |
| Selection alone | about 2 KB |

## Refusals

Everything is checked before work starts, and refused by name. Some examples:

| Situation | Message |
|---|---|
| A tile outside its level | `makeTile: tile (5, 1) is outside level 2's 4 × 4.` |
| A query past its budget | `TerrainSurface.contact: it needs 4 tiles not made yet, above maxNewTiles (1); prewarm the region before the tick, or raise maxNewTiles.` |
| A point outside its cell | `TerrainSurface.support: p.x 1024 is not in [0, 1024); normalize the point into its cell.` |
| The atlas full | `TerrainDraw: the atlas holds 256 tiles; raise atlasTiles or shorten the ranges.` |
| An atlas above the device's layers | `TerrainDraw: atlasTiles 512 is above this device's maxTextureArrayLayers (256). init raises it to the adapter's unless autoNegotiate is false; an adopted device must ask for it.` |
| A material without its function | `TerrainDraw: material WGSL does not define fn terrainColor(p: vec3f, n: vec3f, w: vec4f) -> vec3f.` |
| A material's binding at the draw's group | `TerrainDraw: material declares @group(1); its bindings must be at group 2 (material.group).` |
| A material's declarations and entries apart | `TerrainDraw: material.entries bind 0, 2; its declarations at group 2 are 0, 1.` |
| A shadow system in the atlas path | `TerrainDraw.casters: this ShadowSystem uses the shadow atlas (atlasSize); …` |
| A smooth corridor folding back | `Stamp 40: corridor points 12, 13 and 14 turn back on themselves; a smooth corridor's joints turn by less than 179.9°.` |
| Half a grade limit | `Stamp 40: maxGrade needs maxFalloff.` |
| A key format 1 does not know | `Stamp 40: key 'smoth' of its corridor shape is not part of format 1.` |

## Limits

- **Not built:** holes, overhangs, placed pieces and floating islands are the companion design's phases
  ([`../terrain-pieces-design.md`](../terrain-pieces-design.md)), and a `hole` stamp is refused.
- **Nothing past the neighbourhood:** nothing is drawn beyond `(2R + 1)²` columns.
- **Phase 1 shadows only,** with no culling per cascade.
- **Absolute heights are f32 in a tile.** Relief stays exact to f32 precision of the absolute height, which is plenty
  for ground within kilometres of sea level, not for arbitrary heights.
