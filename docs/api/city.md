# City: settlements and districts

An optional entry, **`null-graph/city`**, lays out settlements over the terrain's ground. Everything comes from data:
- a recipe, a seed, and the terrain's recipe and stamps;
- the game's roads, the places it keeps clear, its own settlements and its choices.

It holds two layouts:
- **`Layout`** places props beside roads, houses on lots facing them, villages along them, and lanes that leave a
  village and follow the hills.
- **`DistrictLayout`** lays out cities: districts with arterials along their borders, a street grid in each, blocks,
  lots, and buildings as boxes on terraces ([Districts](#districts)).

It runs on the CPU only, in Node and in any worker, and imports nothing of WebGPU. An app that does not import it
carries none of it. A second entry, **`null-graph/city/draw`**, draws the districts' boxes on the GPU
([Drawing districts](#drawing-districts-null-graphcitydraw)). It imports no layout.

What `Layout` gives a game:
- **Records** for each column: buildings, props and lanes, in the column's frame. The game draws and collides them
  with its own meshes.
- **Terrain stamps:** each building's pad and each lane's bed, joined with the game's own, so the ground under every
  house is flat.
- **A field, `covers`**, which says what stands at a point, for the terrain's scatter.

Both layouts are **exact and pure**, as the terrain is. The same inputs give the same records in V8, SpiderMonkey and
JavaScriptCore, with and without the JIT, in any order and in any worker, at column 0 as at the ends of i64. (The
districts' lots and buildings are checked in V8 so far: Node, Chrome and Edge, with and without the JIT.) Each column
is made from the data within a fixed distance of it, `layout.reach`, so a world of any size is laid out column by
column. The designs and their measurements are in [`../city-design.md`](../city-design.md) and, for districts and
their draw, [`../city-district-design.md`](../city-district-design.md).

## A complete example: a village

A road across rolling ground, with its own flattened bed. A village where the game places one, at the road's middle.
The rules make:
- farmsteads along the road;
- lanes walked from the village over the hills, with cottages along them;
- fence posts beside every road and lane.

The example builds the world once, then hands out each column's instances and the stamps for its ground tiles.

```ts
import { Layout, roadFromPolyline, type LayoutRecipe, type Road, type Site } from 'null-graph/city';
import { makeTile, sampleHeight, type Column, type Stamp, type StampSource, type TerrainRecipe, type Tile } from 'null-graph/terrain';

/** Rolling ground in 1,024 m cells, 0.5 m at its finest. */
export const ground: TerrainRecipe = {
    version: 1, cellSize: 1024, finestLevel: 5, tileQuads: 64, base: 20,
    layers: [
        { kind: 'value', lattice: 256, octaves: 3, amplitude: 18, gain: 0.5, salt: 0x51a70011 },
        { kind: 'value', lattice: 32, octaves: 2, amplitude: 1.5, gain: 0.5, salt: 0x51a70012 },
    ],
    materials: [],
};

/** Farmsteads, a village with lanes, cottages on the lanes, fence posts. */
export const recipe: LayoutRecipe = {
    format: 1, priority: 1000, maxRoadWidth: 12,
    // a farmhouse, a barn, a cottage: metres; the door is along the front from its middle
    kinds: [{ width: 14, depth: 11, height: 9, door: 2 }, { width: 22, depth: 14, height: 11, door: -5 }, { width: 9, depth: 8, height: 6 }],
    // a fence post
    props: [{ radius: 0.06, height: 1.2 }],
    along: [{ id: 1, roads: [0, 5], sides: 0, spacing: 3, jitter: 0.3, offset: [0.3, 0.6], kinds: [{ kind: 0, weight: 1 }] }],
    frontage: [
        { id: 11, roads: [0], sides: 0, width: 70, jitter: 0.3, keep: [0.4, 1], setback: [8, 16], depth: 60, sideGap: 6, approach: 3.5,
            kinds: [{ kind: 0, weight: 3 }, { kind: 1, weight: 1 }], pad: { margin: 0.75, falloff: 4, step: 0.25, drop: 30, rise: 30 }, relief: 4, gap: 1 },
        // road kind 5: the lanes
        { id: 12, roads: [5], sides: 0, width: 40, jitter: 0.3, keep: [0.3, 0.9], setback: [6, 10], depth: 30, sideGap: 6, approach: 3,
            kinds: [{ kind: 2, weight: 1 }], pad: { margin: 0.75, falloff: 3, step: 0.25, drop: 6, rise: 6 }, relief: 3, gap: 1 },
    ],
    // no generated villages here (keep 0): the game's site below uses this rule for its lanes
    settlements: [{ id: 21, roads: [0], spacing: 2000, jitter: 0, keep: 0, extent: [150, 250], lanes: 0 }],
    lanes: [{ id: 31, kind: 5, rank: 3, spacing: 60, jitter: 0.6, keep: 0.9, sides: 0, width: 4, falloff: 3, paint: 1, step: 8, length: 240,
        turn: [0.984807753012208, 0.17364817766693033], turns: 2, spread: 0.5, slope: 0.15, cost: { slope: 8, turn: 0.1, away: 0.5 },
        clearance: 12, least: 48 }],
};

const origin: Column = { x: 0n, z: 0n };

/** The world: the layout, and the stamp source to make the ground with. */
export function village(seed: number) {
    // the road follows the ground, 1 m above it; its bed is the game's own stamp
    const line: number[] = [];
    for (let i = 0; i <= 24; i++) {
        const x = 40 + 40 * i, z = 300 + 220 * Math.sin(i / 5);
        line.push(x, sampleHeight(ground, seed, () => [], origin, x, z) + 1, z);
    }
    const { pieces } = roadFromPolyline({ id: 1, rank: 0, kind: 0, anchor: origin, width: 10, points: new Float64Array(line) }, { resample: 4 });
    // the bed: 6 m flat and 2 m of falloff each side, the road's 10 m kept clear
    const bed: Stamp = { id: 1, priority: 0, anchor: origin, falloff: 2, op: 'flatten', amount: 0, shape: { kind: 'corridor', width: 6, points: pointsOf(pieces) } };
    const game: StampSource = column => (near(column, 1n) ? [bed] : []);
    const sites: Site[] = [{ id: 1, road: 1, s: pieces[0].span[1] / 2, extent: 200, rule: 0 }];

    // Every source answers for every column within `layout.reach` of what it holds (more is harmless).
    // One small world near the origin can answer near it.
    const reachColumns = (): bigint => BigInt(Math.ceil(layout.reach / ground.cellSize)) + 1n;
    const layout: Layout = new Layout({
        recipe, seed, ground: { recipe: ground, stamps: game },
        roads: (column): readonly Road[] => (near(column, reachColumns()) ? pieces : []),
        sites: column => (near(column, reachColumns()) ? sites : []),
    });
    // the terrain's source: the game's stamps, then the layout's pads and beds
    const stamps: StampSource = column => [...game(column), ...layout.stamps(column)];
    return { layout, stamps };
}

/** A column's instances for the game's own meshes: positions in the column's frame, a yaw as (y, w) of a quaternion. */
export function instancesIn(layout: Layout, column: Column) {
    const cell = layout.cell(column);
    return {
        houses: cell.buildings.map(b => ({ kind: b.kind, position: [b.x, b.y, b.z] as const, yaw: b.yaw, seed: b.seed })),
        posts: cell.props.map(p => ({ kind: p.kind, position: [p.x, p.y, p.z] as const, yaw: p.yaw })),
        lanes: cell.lanes,
    };
}

/** The column's root tile over the joined stamps: the ground with the pads and beds cut in. */
export function rootTile(seed: number, stamps: StampSource, column: Column): Tile {
    return makeTile(ground, seed, stamps, { column, level: 0, i: 0, j: 0 });
}

/** The road's points as a corridor stamp's, each with its own height (one piece here: a corridor holds 4,096). */
function pointsOf(pieces: readonly Road[]): { x: number; z: number; y: number }[] {
    const out: { x: number; z: number; y: number }[] = [];
    for (const p of pieces) for (let i = 0; i < p.points.length; i += 3) out.push({ x: p.points[i], y: p.points[i + 1], z: p.points[i + 2] });
    return out;
}

/** Whether a column lies within `r` columns of the origin's. */
function near(column: Column, r: bigint): boolean {
    const dx = column.x - origin.x, dz = column.z - origin.z;
    return dx >= -r && dx <= r && dz >= -r && dz <= r;
}
```

A game draws `houses` with its own meshes. Each house's front is its kind's local +z, turned by `yaw`. It makes the
column's ground tiles over `stamps`, as the terrain guide's example does, so the pads and the lanes' beds are in the
ground it draws and walks on. FH16 type-checks this example against the published declarations, bundles it and runs
it.

## How it fits

| The game gives | The layout gives |
|---|---|
| Its roads, as pieces (`roadFromPolyline` makes them from any polyline) | `cell(κ)`: the column's buildings, props and lanes, each in precedence order |
| Its reserves: discs, rectangles and corridors kept clear (a shrine, a platform, a stream) | `stamps(κ)`: the pads and lanes' beds reaching the column, to join with the game's own stamps |
| Its sites: settlements it places itself (a station, a crossing) | `covers(κ, x, z)`: 4 a pad, 3 a prop, 2 a road or lane, 1 a yard or approach, 0 open |
| Its fields: functions of a point, for the rules' bands | `bounds(κ)` and `cellMayHoldLayout(κ, y)`: what a column's records occupy, made without laying anything out |
| The terrain's recipe and its own stamps | `reach`: how far around a column every source must answer |

**Columns and frames.** Positions are a column `κ = { x, z }` (bigints) and metres inside it, as the terrain's are.
Each record belongs to exactly one column, its owner, and its position is in that column's frame. A record near a
border is given once, by its owner. Neighbours agree on everything they share.

**Stamps' priorities.** The layout's stamps take `recipe.priority` and the next, above the game's. A game stamp at or
above the layout's priority is refused, and so is one with an id of 2^31 or more, which the layout uses for its own.
So pads flatten the ground after the game's own edits, and lanes' beds come before pads.

**`covers` for the scatter.** The terrain's scatter takes fields for its bands. `covers` keeps grass and stones off
pads, roads and lanes, and props apart:

```ts
const clear = (column: Column, x: number, z: number) => (layout.covers(column, x, z) === 0 ? 1 : 0);
```

## Roads

A **road** is any curve the layout follows: a road, a track, a railway's route. It comes as pieces, each up to 4,096
points at an even spacing in `s`, with the whole road's `span`. Pieces of one road share its id.
- **`roadFromPolyline(line, { resample })`** makes pieces from any polyline. Without `resample` the points are kept as
  given. With it, the line is resampled at that spacing in metres, and `deviation` reports the most the pieces stray
  from the line.
- **`width`** is the metres kept clear, its bed's falloff included: nothing of the layout stands in it.
- **`rank`** orders roads: where two rules' candidates conflict, the lower rank's keep their place.
- **`kind`** is the game's class: rules name the kinds they follow. A lane rule's `kind` makes lanes a kind too, so
  frontage and along-rules can follow them.

A **lane** record is a road the layout made. Its key is its origin road's id, plus its rule, side and place along that
road: `{ road, lane: { rule, side, j } }`. A game can give lanes to its own systems (navigation, a map) as it gives
roads.

## The recipe

| Field | Meaning |
|---|---|
| `format` | `LAYOUT_FORMAT`, 1 |
| `priority` | An i32: the layout's stamps take this and the next |
| `maxRoadWidth` | The widest road or lane, metres: it bounds the reach |
| `noises` | The layout's own value noises, read as fields `noise:0`, `noise:1`, … in [0, 1) |
| `kinds` | Buildings: `width` along the front, `depth`, `height`, `door` along the front from its middle |
| `props` | `radius` and `height` |
| `along` | Props at a spacing beside roads: masts, fence posts, an avenue, lamps |
| `frontage` | Lots along roads, each a building on its pad if it passes its tests |
| `settlements` | Villages along roads: where lots grow dense, and where lanes leave the road |
| `lanes` | Lanes walked from settlements over the ground |
| `caps` | Each column's limits (below) |

`checkLayoutRecipe(recipe, ground)` checks a recipe against its terrain, and `new Layout` checks it again. Each rule
says what it needs in its declaration. The layout's own fields are `height` and `slope` (the cosine of the ground's
normal with up), plus its noises. A band `{ field, from, to }` keeps a rule's candidates where the field is in
`[from, to)`.

**Along-rules** place props at a spacing in `s`, jittered. Each prop is offset from the road's edge and faces the road.
It is kept unless it meets a road, a reserve, a building's reach or an earlier prop.

**Frontage** cuts each side of a road into lots of `width` metres. Each lot holds one building, set back from the road
and facing it, with a straight approach from its door to the road's edge (`gate`). A lot is kept:
- with probability `keep[0]` away from settlements, rising to `keep[1]` at a settlement's core;
- if its bands hold, and the ground under it varies by no more than `relief`;
- if its reach meets no road, reserve or earlier building, in one round of conflicts over candidates.

Its **pad** is a flatten stamp at a height near the road's (`drop` below to `rise` above), rounded to `pad.step`.
`merge` joins pairs of lots for wider buildings.

**Settlements** are places along roads, at a spacing and jittered, kept with probability `keep` where their bands hold.
Each is `extent` metres long either way. The game's own sites come first: a generated settlement is dropped where it
would overlap one. A settlement's density is 1 at its middle, falling smoothly to 0 at its ends. Frontage keeps more lots there,
and lanes start there.

**Lanes** start along a settlement's road, at a spacing, kept with the settlement's density:
- **The walk:** each starts on the road's edge, heading straight out, and steps `step` metres at a time. Each step tries
  the heading and `turns` turns either way. It keeps those within `spread` of its first heading and within `slope`,
  then takes the least cost (ties to the leftmost).
- **Stops:** at `length`, at another road or a reserve within `clearance`, or back at its own road once it is well
  away.
- **The cut:** in precedence order (road rank, road, rule, right side first, place), each lane is cut where it would
  come within `clearance` of an earlier lane's walk, in one round.
- **What is kept:** a lane longer than `least` (two steps by default). Its heights are smoothed, and its bed is a
  corridor flatten of `width + 2·falloff`, painted with `paint` if given.

## Records

Each column's `cell(κ)` gives:

| Record | Holds |
|---|---|
| `Building` | `key` (road, side, rule, lot), `kind`, `x, y, z` (the footprint's middle on its pad), `front` and `yaw`, `seed` (a u32 for the game's variation), `s` (the lot's frontage), `gate` (on the road's edge in front of the door) |
| `Prop` | `key`, `kind`, `x, y, z` on the final ground, `front`, `yaw`, `seed` |
| `Lane` | `key`, `rank`, `kind`, `anchor` (its owner column), `step`, `points` (x, y, z, anchor-local) and `width`, its bed included |

`yaw` is a quaternion's y and w (x = z = 0): it turns a model whose front is local +z onto `front`. Keys are the
records' addresses: the same building has the same key in every run, so a game can keep state against it (a door
opened, a house burnt).

## The ground: stamps and bounds

- **`stamps(κ)`** gives the layout's stamps whose reach meets the column or its halo: the pads and lanes' beds of the
  columns around it. Join them after the game's: `(κ) => [...game(κ), ...layout.stamps(κ)]`. Every sample under a
  building's footprint is then its pad's `y`, bit for bit, and every prop stands on the final ground.
- **A pad stays within `L − L/N`** of its owner's column, so a column's stamps come only from its eight neighbours.
  The recipe check refuses a kind, margin or falloff that would reach farther, and a lane whose bed would.
- **`bounds(κ)`** is `[lo, hi]` over every record's vertical extent in the column. It is made from the ground's bounds
  and the roads given the column, without laying anything out, so a streamer can cull cheaply.
  `cellMayHoldLayout(κ, y)` answers for a vertical cell; a column with no road holds nothing.

## Sources and the reach

A **source** is a function of a column: `RoadSource`, `ReserveSource` and `SiteSource`. Each must give everything it
holds within `layout.reach` metres of the column's square. More is harmless; less changes the records.
- **The reach** comes from the recipe alone. It is about `4·lane length + 3·extent` plus the buildings' and props'
  reaches. The example's is about 2.1 km.
- **A large world** indexes its roads by column, as the terrain's stamp sources do.
- **Locality:** a column's records depend only on what lies within the reach. Moving a road, adding a reserve or
  changing a game stamp changes nothing farther away (FH12).

**Caps** limit a column's work, each checked before the work it guards:

| Cap | Counts | Default |
|---|---|---|
| `roads` | Road points given a column | 65,536 |
| `lots` | Lot candidates | 4,096 |
| `props` | Prop candidates | 32,768 |
| `settlements` | Settlement places | 256 |
| `lanes` | Lane starts near the column, before walking | 1,024 |

## Costs

Measured in Node 24 on the design's fixtures (Results in the design):
- **The hills** (farmsteads, villages, lanes): a column met cold takes 60–160 ms, mostly reading heights at about
  33 µs each. A layout reused over neighbouring columns, which caches the lanes' walks, takes about 40 ms a column.
- **A flat street** of row houses (155 pads a column): at most 10 ms a column.
- **Pads in `makeTile`:** at village density they add about 15 ms over a column's coarse tiles; a street's 155 pads,
  about 32 ms.
- **Make columns on a data worker,** as the terrain's tiles are. The records are plain data, and the same in every
  worker.

`layout.stats` counts columns, candidates, lots, heights read, lanes and steps walked.

## Refusals

Everything is checked before work starts, and refused by name with the way out. Some examples:

| Situation | Message |
|---|---|
| A polyline of one point | `roadFromPolyline: road 12 has 1 point; a road needs 2.` |
| A road too wide | `Road 12: width 300 m is above the recipe's maxRoadWidth, 40 m.` |
| A pad's margin | `LayoutRecipe: frontage[0].pad.margin 0.5 m is below √2·s_K + 1 mm, 0.708 m, for the ground's finest spacing of 0.5 m.` |
| A house too near its road | `LayoutRecipe: frontage[0].setback[0] 4 m is below margin + falloff + gap, 5.75 m; its pad would reach into its road.` |
| Lanes' clearance | `LayoutRecipe: lanes[0].clearance 9 m is below width/2 + falloff + the lane rules' largest falloff plus 1 mm, 10.001 m; two lanes' beds could meet.` |
| Stamps reaching too far | `LayoutRecipe: lanes[0]'s bed may reach 1,040 m past the column it starts in; a layout stamp must stay within 1,008 m of its owner's column (L less the ground's halo, 16 m); shorten it.` |
| A field the layout lacks | `Layout: frontage[0] bands on field 'wetland'; the layout has height, slope, noise:0 and the game's side, built.` |
| A game stamp in the layout's band | `Layout: the game's stamp 7 in column (3, -4) has priority 1,000, not below the layout's 1,000; lower it, or raise recipe.priority.` |
| A site the reach does not count | `SiteSource: site 1: extent 400 m is not in (0, 250], the settlement rules' largest half-length, which the reach counts.` |
| A cap | `Layout.cell: column (5, 2) has 4,400 lot candidates, above caps.lots (4,096); thin the rules or raise the cap.` |

## Districts

`DistrictLayout` lays out cities on the same ground. The world is a lattice of squares of whole columns, each with a
site; the districts are the cells of their sites, arterials run along their borders, and each district has a street
grid of its own. With lots (recipe format 2), each block holds lots facing its streets, and each lot a building of
boxes on a terrace stamped into the ground. Its records are plain data, made column by column, as `Layout`'s.

### A complete example: a district at dusk

A city on gentle ground: a district every 2 × 2 columns, each a grid of square blocks with mid-rises and houses. The
game places a downtown of towers on long blocks in the origin's district. The boxes of the 5 × 5 columns about the
camera are drawn with a facade of lit windows at dusk, receiving the shadows and casting them.

The example lays out its columns inline for brevity. A game lays them out on a data worker
([Columns from a worker](#columns-from-a-worker)).

```ts
import type { NullGraph, RenderPassNode } from 'null-graph';
import { DistrictLayout, type DistrictRecipe } from 'null-graph/city';
import { CityDraw } from 'null-graph/city/draw';
import type { ShadowSystem } from 'null-graph/shadows';
import { makeTile, type Column, type StampSource, type TerrainRecipe, type Tile } from 'null-graph/terrain';

/** Gentle ground in 1,024 m columns, 0.5 m at its finest. */
export const ground: TerrainRecipe = {
    version: 1, cellSize: 1024, finestLevel: 5, tileQuads: 64, base: 20,
    layers: [{ kind: 'value', lattice: 512, octaves: 2, amplitude: 8, gain: 0.5, salt: 0x51a70021 }],
    materials: [],
};

/** Square blocks of mid-rises and houses; long blocks of towers downtown. */
export const recipe: DistrictRecipe = {
    format: 2, priority: 1000,
    // a district every 2 × 2 columns, its site up to half its square from the middle
    lattice: { columns: 2, jitter: 0.5 },
    // a district's avenues run along one of these
    directions: [[1, 0], [0.6, 0.8], [0.8, -0.6]],
    // noise:0, a field in [0, 1) that raises the buildings (density, below)
    noises: [{ lattice: 2048, octaves: 2, gain: 0.5, salt: 0x2a61 }],
    grids: [
        // square blocks, some streets dropped to make superblocks: mid-rises and houses
        { gu: 130, gv: 130, jitter: 0.15, avenue: { every: 4, width: 24 }, street: { width: 14 }, drop: 0.3, least: 20, weight: 3,
            lots: { depth: 30, width: 16, jitter: 0.4, least: 10, gap: 4, open: 0.05, corners: 'one', massing: [{ rule: 1, weight: 2 }, { rule: 2, weight: 1 }] } },
        // downtown: long blocks, an avenue every third line, towers
        { gu: 240, gv: 80, jitter: 0.05, avenue: { every: 3, width: 30 }, street: { width: 18 }, weight: 1,
            lots: { depth: 30, width: 20, jitter: 0.2, least: 12, gap: 4, corners: 'one', massing: [{ rule: 0, weight: 1 }] } },
    ],
    // the roads along districts' borders: 40 m wide, blocks kept 8 m from them
    arterial: { width: 40, gap: 8, kind: 1, rank: 1 },
    falloff: 6, step: 0.25,
    massing: [
        // a tower: a podium, sections that step in every 10 storeys, a crown
        { podium: [3, 8], tower: { share: 0.9, corner: 1.2, storeys: [20, 60], every: 10, inset: 2, setback: 1.5 }, crown: { storeys: 3, inset: 2 },
            least: 8, styles: [{ style: 0, weight: 1 }, { style: 1, weight: 1 }] },
        // a mid-rise under a crown
        { podium: [3, 10], crown: { storeys: 1, inset: 3 }, least: 4, styles: [{ style: 2, weight: 1 }] },
        // houses
        { podium: [1, 3], least: 3, styles: [{ style: 3, weight: 1 }] },
    ],
    density: 'noise:0',
    storey: 3.75,
    terrace: { falloff: 1, curb: 0.25 },
};

/** The layout, a downtown in the origin's district, and the stamp source to make the ground with. */
export function districts(seed: number) {
    const game: StampSource = () => [];                // the game's own stamps: none here
    const layout = new DistrictLayout({
        recipe, seed, ground: { recipe: ground, stamps: game },
        // the game's choice for one district: built, as downtown; every other as the recipe says
        choices: key => (key.i === 0n && key.j === 0n ? { built: true, grid: 1 } : undefined),
    });
    // the terrain's source: the game's stamps, then the streets' beds and the terraces
    const stamps: StampSource = column => [...game(column), ...layout.stamps(column)];
    return { layout, stamps };
}

/** The column's root tile over the joined stamps: the ground with the beds and terraces cut in. */
export function rootTile(seed: number, stamps: StampSource, column: Column): Tile {
    return makeTile(ground, seed, stamps, { column, level: 0, i: 0, j: 0 });
}

/**
 * Lit windows at dusk. `evening.x` is the game's: how dark it is, 0 by day to 1 at night. Windows sit in bays 3.2 m
 * wide and a storey apart; a share of them is lit, more as night falls; a low sun, its shadows, and fog.
 */
export const DUSK = /* wgsl */ `
@group(2) @binding(0) var<uniform> evening: vec4f;
fn cityFacade(f: CityFacadeIn) -> vec3f {
    var walls = array<vec3f, 4>(vec3f(0.50, 0.48, 0.45), vec3f(0.42, 0.24, 0.17), vec3f(0.16, 0.20, 0.26), vec3f(0.66, 0.61, 0.52));
    var c = walls[f.style % 4u] * (0.85 + 0.3 * cityHash(f.seed, 7u, 3u));
    var glow = vec3f(0.0);
    if (f.face == 1u || f.face == 4u) {
        c = vec3f(0.17, 0.17, 0.18);                                       // roofs
    } else {
        let along = select(f.local.x, f.local.z, f.face == 0u || f.face == 3u);   // metres along the wall
        let bay = u32(i32(floor(along / 3.2)) + 4096);
        let level = u32(floor(f.local.y / f.storey));
        let fs = fract(along / 3.2);
        let fy = fract(f.local.y / f.storey);
        if (fs > 0.16 && fs < 0.84 && fy > 0.28 && fy < 0.86) {
            c = vec3f(0.07, 0.085, 0.11);                                  // glass
            if (cityHash(f.seed + f.face * 131u, bay, level) < 0.35 * evening.x) {
                glow = mix(vec3f(1.0, 0.74, 0.42), vec3f(0.85, 0.9, 1.0), cityHash(f.seed, bay, level + 99u));
            }
        }
    }
    let sun = normalize(vec3f(-0.6, 0.25, 0.4));                               // low in the west
    let light = vec3f(1.0, 0.62, 0.38) * max(dot(f.n, sun), 0.0) * cityShadow(f.p) * (1.0 - evening.x) + vec3f(0.20, 0.22, 0.30);
    let fog = 1.0 - exp(-distance(f.p, camera.eye) / 2500.0);              // camera: the engine's, in p's frame
    return mix(c * light + glow, vec3f(0.18, 0.16, 0.22), fog);
}`;

type Cell = { x: bigint; y: bigint; z: bigint };

/**
 * The boxes of the 5 × 5 columns about the camera, drawn with the dusk facade; with `shadows`, receiving its cascades
 * and casting into them. Each frame, after the cameras are written: `engine.render([...city.stages, ...passes])`.
 */
export async function cityInScene(engine: NullGraph, pass: RenderPassNode, layout: DistrictLayout, shadows?: ShadowSystem) {
    const evening = engine.device.createBuffer({ label: 'evening', size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const draw = await CityDraw.create(engine, pass, {
        cellSize: ground.cellSize, storey: recipe.storey, shadows,
        facade: { wgsl: DUSK, entries: [{ binding: 0, resource: { buffer: evening } }] },
    });
    if (shadows) await draw.casters(shadows);
    const held = new Map<string, Column>();

    /** Once a frame: the camera's cell, and how dark it is. */
    function update(cell: Cell, dark: number) {
        const wanted = new Map<string, Column>();
        for (let dz = -2n; dz <= 2n; dz++) {
            for (let dx = -2n; dx <= 2n; dx++) wanted.set(`${cell.x + dx},${cell.z + dz}`, { x: cell.x + dx, z: cell.z + dz });
        }
        for (const [name, column] of held) if (!wanted.has(name)) { draw.removeColumn(column); held.delete(name); }
        for (const [name, column] of wanted) {
            if (!held.has(name)) { draw.setColumn(column, layout.cell(column).boxes); held.set(name, column); }
        }
        draw.view(cell);
        engine.device.queue.writeBuffer(evening, 0, new Float32Array([dark, 0, 0, 0]));
    }

    return { draw, stages: draw.stages, update, destroy() { draw.destroy(); evening.destroy(); } };
}
```

The host sets the engine's camera relative to the camera's cell, as for the terrain, and runs `stages` before the
passes each frame. It makes the columns' ground tiles over `stamps`, as the village does, so the streets' beds and the
terraces are in the ground it draws and walks on. `test/city-guide.test.mjs` (DH16) takes this block from this file
and checks it three ways:
- it type-checks against `dist`'s declarations, and bundles;
- it lays out the 5 × 5 columns, and every podium in the inner 3 × 3 stands on its terrace: the ground under its
  middle is its `y`, bit for bit;
- the draw runs on a mock device, holding the columns about a moving camera, casting into two cascades.

The city GPU suite's CG7 reads `DUSK` from this file and draws it on each GPU of the matrix.

### How a district is made

- **Districts:** the lattice's squares are `lattice.columns` × `lattice.columns` whole columns (1 to 4), keyed
  `{ i, j }`. Each holds a site, up to `jitter` of the square from its middle. A district is built with probability
  `keep` where the bands `where` hold at its site, or as the game's `choices` say.
- **Borders:** the districts are the Voronoi cells of their sites. Each vertex is made once, from its three sites in
  key order, so both sides of a border agree bit for bit.
- **Arterials** run along every border with a built district on either side, `arterial.width` wide. Blocks keep
  `arterial.gap` from them.
- **The grid:** a district's axis is one of `directions`, chosen by the `direction` field at its site (a hash without
  one). Its grid is one of `grids`, chosen by weight by the `character` field (a hash without one). Lines of constant
  u lie `gu` apart and lines of constant v `gv` apart, each jittered; every `avenue.every`-th line of constant u is an
  avenue. `drop` removes a share of the narrow streets, merging the blocks either side into superblocks.
- **Streets** are the lines' segments between crossings, clipped to the district shrunk by its arterials and their
  gap; one shorter than `least` is none. A crossing's height is the ground's there, rounded to `step`.
- **Blocks** lie between the lines. A block is whole when its four corners lie inside the shrunk district, and cut
  when one to three do.

With `lots` in a grid (format 2):
- **Lots:** each block's corners first. With `corners: 'one'`, each `depth` × `depth` corner square is a lot facing
  the street of lower rank; `'skip'` leaves it empty. Then a run along each side, `depth` deep, divided evenly into lots
  of about `width` metres, `jitter` varying the width by run; a run shorter than `least` holds none. A share `open` of
  the whole blocks are plazas. In a cut block, each lot inside the district is kept alone.
- **The gate:** a lot is kept only where the middle of its front lies along its street's kept stretch.
- **Buildings:** each lot takes a massing rule from its grid's list, by weight. ρ, the `density` field at the lot's
  middle (1 without one), raises the podium within its storeys and makes a tower likelier: `share`, times `corner` on
  a corner lot. A tower comes in sections of `every` storeys, the first `inset` metres in from the footprint and each
  later one `setback` metres more. A part narrower than `least` is not built, and the crown stands on the last part
  built. A footprint is its lot inset by half the `gap`.
- **Terraces:** a whole block stands on one terrace, and each lot of a cut block on its own: the ground at its middle,
  rounded to `storey`, held between its crossings' heights plus `terrace.curb`.

### The district recipe

`DISTRICT_FORMAT` is 2. A recipe of format 1 (1.3.6's) is read as it was, with no lots; the fields of format 2 in it
are refused.

| Field | Meaning |
|---|---|
| `format` | 2; or 1, districts, streets and blocks alone |
| `priority` | An i32: the beds take it and the terraces the next; the game's stamps lie below |
| `noises` | The layout's own value noises, read as fields `noise:0`, `noise:1`, … in [0, 1) |
| `lattice` | `columns` (1 to 4), `jitter` in [0, 1], `keep` in [0, 1] (1), bands `where` |
| `directions`, `direction` | 1 to 16 unit vectors (x, z), a district's avenues running along one; the field choosing it |
| `grids`, `character` | 1 to 16 street grids, chosen by weight; the field choosing one |
| `arterial` | `width`, the `gap` kept to blocks, and the roads' `kind` and `rank` |
| `falloff` | The beds' falloff, metres |
| `step` | A power of two from 2⁻⁶ to 8 m: crossings and beds stand on its multiples |
| `massing` | Format 2: 1 to 64 building rules, named by each grid's `lots` |
| `density` | Format 2: the field that raises buildings; without one, 1 |
| `storey` | Format 2: metres a storey, a multiple of 2⁻⁶ m: floors and terraces stand on its multiples |
| `terrace` | Format 2: its `falloff` into the streets, and its `curb` above the crossings |
| `caps` | Each column's limits (below) |

- **A grid:** `gu` and `gv`; `jitter`; `avenue` (`every`, `width`, `kind` and `rank`, 2 and 2 by default); `street`
  (`width`, `kind` and `rank`, 3 and 3); `drop`; `least`; `weight`; and `lots` (`depth`, `width`, `jitter`, `least`,
  `gap`, `open`, `corners`, and `massing`: rules by weight).
- **A massing rule:** `podium`, its storeys `[lo, hi]` by density; `tower` (`share`, `corner`, `storeys`, `every`,
  `inset`, `setback`); `crown` (`storeys`, `inset`); `least`; and `styles`, the game's u8s by weight.

`checkDistrictRecipe(recipe, ground)` checks a recipe against its terrain, and `new DistrictLayout` checks it again.
Its checks keep every building's ground exact:
- `storey` and `terrace.curb` are multiples of 2⁻⁶ m, so every terrace is an f32;
- half the `gap` holds a neighbouring terrace's falloff and a finest triangle's diagonal;
- a terrace's falloff is at most the narrowest half-street, so a terrace ends in its street's bed.

The ground under every footprint is then its terrace's height, bit for bit.

### District records

`cell(κ)` gives the column's records, each owned by the column holding its middle, in key order:

| Record | Holds |
|---|---|
| `Arterial` | `key` (its two districts, lesser first, and its piece), `points` (x, y, z; 2 to 9), `width` |
| `Street` | `key` (district, axis, line, segment), `avenue`, `points` (its two ends), `width` |
| `Block` | `key` (district, the grid cell `n` and `l`), `rows` merged, `whole`, its middle `x, z`, `axis`, `half`; in a grid with lots, its terrace `y` and `open` |
| `DistrictLot` | `key` (the block's, its `side`: 0–3 the runs, 4–7 the corners; `s`, its place on its run), its middle and terrace `y`, `axis`, `half`, `whole`, `faces`, `street`, `gate`, `rule`, `style`, `seed` |
| `Box` | `key` (the lot's, and its `part`: 0 the podium, the tower's sections from 1, the crown last), its base's middle `x, y, z`, `half` (along u, along v, up), `axis`, `style`, `seed` |

`district({ i, j })` gives a district itself: its site, `axis`, `grid` (−1 when open), its neighbours and the vertices
of its cell, in its anchor column's frame. Keys are addresses, as `Layout`'s: a game can keep state against a lot or a
building.

### The ground, roads and `covers`

- **`stamps(κ)`:** the streets' and arterials' beds, each a corridor flatten at `priority`, then the terraces, each a
  rect flatten at `priority + 1`, from the 3 × 3 columns about κ. Join them after the game's:
  `(κ) => [...game(κ), ...layout.stamps(κ)]`. In format 2, a game stamp at or above `priority`, or with an id in the
  layout's range (2^31 + 9·2^27 and up), is refused.
- **`roads(κ)`:** the column's arterials and streets as `Layout`'s roads ([Roads](#roads)), with the grid's kinds and
  ranks, so a `Layout` can line them with props. Its road source joins those of every column within its reach. The
  two layouts' stamp ids do not meet, so a game can run both.
- **`covers(κ, x, z)`:** 2 on a bed, 6 under a building, 7 in a plaza, 5 elsewhere in a block or a cut block's lot, 0
  else.
- **`bounds(κ)`:** `[lo, hi]` over every bed, terrace and box in the column, from the ground's bounds and the recipe
  alone, without laying anything out.

### Choices, fields and the reach

- **`choices(key)`** overrides a district's `built`, `direction` or `grid`: the game's own downtown, park or harbour.
- **`fields`** are the game's functions of a column and a point, for `where`, `direction`, `character` and `density`.
  The layout's own are `height`, `slope` and its noises.
- **The reach** is `3·Q·L` plus the largest block's half-diagonal: about 6.3 km in the example. A column's records
  depend on nothing farther away, the game's stamps, fields and choices included.

**Caps** limit a column's work, each checked before the work it guards:

| Cap | Counts | Default |
|---|---|---|
| `districts` | Districts whose cells reach a column | 64 |
| `streets` | A district's street candidates | 8,192 |
| `blocks` | A district's block candidates | 8,192 |
| `lots` | A block's lot candidates | 1,024 |
| `boxes` | A column's boxes | 65,536 |

### District costs

Measured in Node 24 (Results in the district design):
- **Districts are made once a layout,** and a column's records come from the districts that reach it. In the example,
  the first column took 0.46 s, making most of the 81 districts the 25 columns meet; the 25 took 0.9 s in all. Keep one
  layout a worker, and give each worker neighbouring columns.
- **The design's fixtures,** cold: 9 columns of the hills' lots take 1.5 s; 9 of a hill town, 32,617 lots, 2.8 s.
- **The ground:** a root tile is reached by every stamp of its column. The example's took 120–130 ms over 290–395
  stamps, against about 1 ms for bare ground; a finest tile is reached by about 15, and costs a few milliseconds. Make
  tiles on a data worker.

`layout.stats` counts the districts made, the heights read and the lots massed.

### Columns from a worker

`packBoxes(boxes, cellSize)`, from `null-graph/city/draw`, is pure and carries no GPU code: a data worker lays out a
column, packs its boxes and posts the two buffers; the main thread hands them to `setColumn`.

```ts
// in the worker, one layout for all its columns
const rows = packBoxes(layout.cell(column).boxes, ground.cellSize);
postMessage({ column, rows }, [rows.rows, rows.pages]);

// on the main thread
draw.setColumn(column, rows);
```

### District refusals

| Situation | Message |
|---|---|
| A format this build does not read | `DistrictLayout: recipe format 3 is not 1 or 2; this build reads format 1 (districts, streets and blocks) and 2 (lots and buildings too).` |
| Lots in a format 1 recipe | `DistrictLayout: recipe format 1 has no grids[0].lots: lots and buildings are format 2's; set format 2.` |
| A storey off the grid of 2⁻⁶ m | `DistrictLayout: recipe storey 3.7 is not a multiple of 2^-6 m from 2^-6 to 64 m.` |
| A gap too narrow | `DistrictLayout: recipe grids[0].lots.gap 2 m is narrower than twice the terrace's falloff and the finest triangle's diagonal, plus 1 mm, 3.4162135623730947 m; a neighbouring lot's terrace would reach under a footprint (K18). Widen the gap.` |
| A terrace's falloff too wide | `DistrictLayout: recipe terrace.falloff 12 m is wider than grids[0]'s narrowest half-street, or the arterial's half-width and gap, 9 m; a terrace would reach past its street's middle.` |
| A field the layout lacks | `DistrictLayout: density reads field 'wealth'; the layout has height, slope.` |
| A game stamp in the layout's band | `DistrictLayout: the game's stamp 7 in column (2, 0) has priority 1000, not below the layout's 1000; lower it, or raise recipe.priority.` |
| A choice the recipe lacks | `DistrictLayout: the game's choice for district (-3, -3) names grid 4; the recipe has 1.` |
| A cap | `DistrictLayout: column (0, 0) owns 3320 boxes, above caps.boxes 100; raise it, or thin the massing.` |

## Drawing districts: `null-graph/city/draw`

`CityDraw` draws boxes, the district layout's or a game's own, on the GPU. Each column's boxes are held in its frame;
each frame they are culled against the camera and the shadow cascades, and one unit cube is drawn a box, its look from
the game's facade. Moving the camera into another cell writes one uniform; no box is rewritten.

**`CityDraw.create(engine, pass, options)`** compiles its pipelines once, and makes the draw's buffers and its colour
batch in `pass`. Every option is checked before anything is compiled or allocated:

| Option | Meaning | Default |
|---|---|---|
| `cellSize` | The terrain's L: a power of two from 64 to 65,536 | required |
| `maxBoxes` | Rows held: a multiple of 256, up to 4,194,304. Each takes 32 bytes, and 4 in each view's list | 262,144: 8 MiB of rows |
| `maxColumns` | Columns held at once, 1 to 256 | 64 |
| `storey` | Metres a storey, for the facade's floors: the recipe's | 3.5 |
| `facade` | The game's look ([The facade](#the-facade)) | daylight walls, windows and roofs |
| `shadows` | A `ShadowSystem` whose cascades the boxes receive | none |
| `cull` | `false` keeps every box held, in every view: for checks | `true` |
| `targetFormat`, `depthFormat` | As the pass's, when it is not the screen | the engine's |
| `debug` | `'position'`: each pixel's position and row, to an `rgba32float` target, for tests | none |

### Columns and the camera

- **`setColumn(κ, boxes)`** holds a column's boxes, given in its frame: `layout.cell(κ).boxes`, or `packBoxes`' rows
  from a worker. It replaces a held column, and an empty list lets it go.
- **A column takes whole pages of 256 rows,** the lowest free first, so its last page is partly empty.
- **`removeColumn(κ)`** frees the column's pages and slot, and returns whether it was held.
- **`view(cell)`** takes the camera's cell, as `TerrainDraw.view` does. Each column's offset from it goes to a
  uniform, and nothing else is written; before the first call the cell is (0, 0, 0). Positions are exact while a
  column lies within 2^24 m of the camera's cell on each axis; a column farther away is not drawn until the camera
  comes nearer.
- **`stats`:** the columns and boxes held, the pages in use, and the high water mark the stages cover.

### The frame

Each frame, after the cameras are written (`shadows.update(camera)` included), the app runs the draw's stages before
the passes that draw the boxes:

```ts
engine.render([...city.stages, ...shadows.getPasses(), pass]);
```

- **The cull** tests each page of 256 rows, then each of its rows, against the camera's frustum and each cascade's.
- **The scan** turns each view's counts into offsets.
- **The scatter** writes each view's list of survivors, in row order, and its indirect arguments.
- **The colour batch** draws one cube a survivor, its 36 vertices from the vertex index; each cascade's caster batch
  does the same into its shadow map.

The colour batch is `draw.batch`, in its pass's batches: an engine may move it within that array to order it among its
own. `await draw.drawn()` reads back each view's count from the last frame: for statistics, not every frame.

### The facade

A facade is WGSL defining `fn cityFacade(f: CityFacadeIn) -> vec3f`, the colour of a box's pixel. `CityFacadeIn`
holds:

| Member | Holds |
|---|---|
| `p` | The pixel's position, relative to the camera's cell; the engine's `camera.eye` is in the same frame |
| `n` | Its face's outward normal |
| `local` | Metres in the box: along its axis from its middle, up from its base, across from its middle |
| `half` | The box's half extents: along its axis, up (half its height), across |
| `face` | 0 +u, 1 up, 2 +v, 3 −u, 4 down, 5 −v |
| `style`, `part`, `seed` | The box's style, its part (255 at most) and the low 16 bits of its seed |
| `storey` | The draw's `storey` |

It may call `cityShadow(p)`, 1 lit and 0 shadowed (always 1 without `shadows`), and `cityHash(a, b, c)`, a value in
[0, 1). `CityFacadeIn` is a struct, so that a later release can add members without breaking a facade.
- **Its own bindings** are declared in `wgsl` or `bindings`, at `group` (2 by default, up to the device's
  `maxBindGroups` − 1), each with its resource in `entries`. They are bound once, at `create`, and stay the game's: the
  example writes its `evening` uniform each frame. They are checked before anything compiles: an entry for each
  declaration, and no more.
- **The default facade** draws walls by style and seed, windows in bays and floors as dark glass, and grey roofs, lit
  by a fixed sun and the shadows. It gives no light of its own: lit windows at night are the game's facade, as in the
  example.
- **Names the draw takes,** which a facade must not declare: `Camera`, `camera`, `Row`, `Page`, `CityU`, `U`, `rows`,
  `pages`, `list`, `BoxVertex`, `boxVertex`, `Out`, `vs_main`, `fs_main`, and the shadow chunks' names.

### Shadows

- **Receiving:** `options.shadows` binds the system's cascades at group 1, and `cityShadow` reads them.
- **Casting:** `await draw.casters(shadows)` compiles one depth-only pipeline, with a depth bias of 8 and a slope
  factor of 3 against acne, and adds a batch to each cascade's pass. The cull then serves the camera and every
  cascade. Calling it again with the same system does nothing more; another system is refused, and so is the atlas
  path, casting or receiving.
- **The system's** `update(camera)` and passes are the app's, as for any receiver.

### Ownership and teardown

`draw.destroy()` removes its batches, disables its stages and removes them from the engine, and frees every buffer it
made. A `casters` call still compiling then rejects, and adds nothing. The facade's buffers, the shadow system and the
engine stay the game's: free them after the draw, as the example frees `evening`.

### The draw's costs

Measured in Chrome at 2048 × 1152, on CS3's city (CS0's districts out to 6,500 and 9,000 m) flown for 42 s with the
ground drawn (Results in the district design):

| GPU | Boxes | The frame on the GPU, ms p50 / p99 | The draw's stages, ms p50 / p99 |
|---|---|---|---|
| AMD iGPU (gcn-5) | 98,454 | 2.14 / 3.48 | 0.07 / 0.28 |
| | 172,515, two draws | 2.58 / 3.91 | 0.11 / 0.46 |
| GTX 1650 | 98,454 | 1.30 / 2.28 | 0.06 / 0.07 |
| | 172,515, two draws | 1.37 / 2.40 | 0.09 / 0.11 |

- **Against the same boxes drawn with no culling,** the frame is 1.8–2.9 ms shorter at p50 on the iGPU. On the GTX
  1650 it is 0.1–0.5 ms shorter at p50, and 0.1–0.6 ms longer at p99.
- **A rebase,** the camera into another cell, takes under 0.11 ms on the main thread: one uniform written.
- **At many boxes,** every page full and four cascades cast, the stages take about 0.2 ms at 262,144 boxes, 0.5–0.9 ms
  at 1,048,576, and 1.9–3.6 ms at the cap, 4,194,304 (the GTX 1650 first, the AMD iGPU second).
- **Size:** `null-graph/city/draw` adds 11,165 B min+gzip to an app; `packBoxes` alone, in a worker, 2,078 B.

### The draw's limits

- **Boxes only:** one unit cube a box, its look from the facade. No interiors, no picking, no kits near the camera, and
  no skyline at distance.
- **The frustum alone culls:** no occlusion culling (on these cities, CS3 found Hi-Z cost about what it saved) and no
  band of on-screen size, so far boxes cost until a skyline takes over.
- **Caps:** 4,194,304 boxes and 256 columns a draw. More columns take a second draw in the same pass: CS3's 9,000 m
  city, 281 columns, took two.
- **The shadow atlas** is refused: the city casts into and receives the cascades only.

## Limits

- **Buildings are boxes,** one to a lot, facing one road. Along roads, corner lots, lots that bend with a road,
  terraces and interiors are not built; districts build corner lots and terraces ([Districts](#districts)).
- **One round of conflicts:** a candidate blocked by an earlier one stays out even if that one falls itself. That
  keeps columns independent; it loses some lots, more where rules crowd.
- **Lanes are walked greedily,** a step at a time, not searched for. They follow the ground but aim nowhere.
- **Districts are one deck, on the ground:** straight grids in the cells of a lattice, buildings as boxes from a few
  rules, and no interiors. Decks and the undercity, points of interest, the skyline at distance and a city-planet are
  later slices ([`city-district-design.md`](../city-district-design.md), §12.2).
- **Colliding with districts:** a game poses its colliders from the records, as for `Layout`'s houses; the city has
  no query of its own yet.
- **No edits in real time:** a changed road means a new `Layout` for the columns within its reach; a changed district
  recipe, choice or field, a new `DistrictLayout`.

## Seeing a layout

`npm run map -- winding` (a repository tool, not part of the package) draws a fixture's layout from above: the final
ground with its pads and beds, and every record over it. See `tools/map/README.md`.
