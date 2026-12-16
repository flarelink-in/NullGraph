# City: settlements along roads

An optional entry, **`null-graph/city`**, lays out settlements over the terrain's ground. It places props beside roads,
houses on lots facing them, villages along them, and lanes that leave a village and follow the hills. Everything comes
from data:
- a recipe, a seed, and the terrain's recipe and stamps;
- the game's roads, the places it keeps clear, and its own settlements.

It runs on the CPU only, in Node and in any worker, and imports nothing of WebGPU. An app that does not import it
carries none of it.

What it gives a game:
- **Records** for each column: buildings, props and lanes, in the column's frame. The game draws and collides them
  with its own meshes.
- **Terrain stamps:** each building's pad and each lane's bed, joined with the game's own, so the ground under every
  house is flat.
- **A field, `covers`**, which says what stands at a point, for the terrain's scatter.

It is **exact and pure**, as the terrain is. The same inputs give the same records in V8, SpiderMonkey and
JavaScriptCore, with and without the JIT, in any order and in any worker, at column 0 as at the ends of i64. Each column
is made from the data within a fixed distance of it, `layout.reach`, so a world of any size is laid out column by
column. The design and its measurements are in [`../city-design.md`](../city-design.md).

## A complete example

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

## Limits

- **Buildings are boxes,** one to a lot, facing one road. Along roads, corner lots, lots that bend with a road,
  terraces and interiors are not built; districts build corner lots and terraces (below), and no interiors.
- **One round of conflicts:** a candidate blocked by an earlier one stays out even if that one falls itself. That
  keeps columns independent; it loses some lots, more where rules crowd.
- **Lanes are walked greedily,** a step at a time, not searched for. They follow the ground but aim nowhere.
- **Districts are a second phase** (1.3.8): `DistrictLayout` lays out districts, their borders and arterials,
  street grids with blocks and, in a format 2 recipe, each block's lots and corner lots, with buildings as boxes (a
  podium, a tower stepping in, a crown) on terraces stamped into the ground. Nothing draws them yet: that is a later
  phase. Until this guide covers it, its reference is [`city-district-design.md`](../city-district-design.md), §6.10
  and its "As built" rows.
- **No edits in real time:** a changed road means a new `Layout` for the columns within its reach.

## Seeing a layout

`npm run map -- winding` (a repository tool, not part of the package) draws a fixture's layout from above: the final
ground with its pads and beds, and every record over it. See `tools/map/README.md`.
