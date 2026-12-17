# City spikes (F0.1 and F3 of docs/city-design.md; G0.1 of docs/city-district-design.md)

Scripts that measure, then decide: the caps (K9), the reach's defaults, Q5 (conflicts in one round), whether pads need a
batched stamp kind, and, before F3, the lanes' walk (Q7, its starting values, `caps.lanes`). Results go into the
design's Results section. Each run's raw output stays in its own `out/` folder (git-ignored).

| Spike | Asks | Run | Decides |
|---|---|---|---|
| FS1 | What does a column of the road-following layout cost, cold, in a worker? How far do its reads reach? How many lots does one round lose against a greedy pass? Do `roadFromPolyline`'s claims (§6.2) hold? | `node test/spikes/city/fs1/run.mjs` | The caps, the reach's defaults, Q5 |
| FS2 | What do a column's pads and lanes' beds cost `makeTile`, level by level? | `node test/spikes/city/fs2/run.mjs` | Whether pads need a batched stamp kind (the cities study's CS4) at village density |
| FS3 | What do lanes walked over S11's hills look like from above, and what does a lane cost? How many end in a field? What does a least-cost path between a lane's own ends cost? | `node test/spikes/city/fs3/run.mjs` | Q7, the lanes' starting values, `caps.lanes` |
| CS0 | What does a city of districts on the ground look like, flown through in Chrome? What do its boxes and its ground cost to draw, and to make? | `node test/spikes/city/cs0/run.mjs shots` and `… measure` | Whether slice 2 is worth its cost; first numbers for CS2 and CS3 |
| CS1 | Is a district's cell, read from two rings of sites, the true cell? Do both sides of a border make the same bits? Do columns in any order and worker give equal bytes, each block owned once? | `node test/spikes/city/cs1/run.mjs` | That K14 holds, and how (canonical vertices) |
| CS3 | What do 120,000 and 230,000 boxes cost at 2048 × 1152 on both GPUs: drawn plain, culled by the visibility system's frustum, and with its Hi-Z? Does each path draw the same picture? | `node test/spikes/city/cs3/run.mjs` | Q3, the draw path |
| CS4 | What do a city column's stamps cost `makeTile`, level by level, against one `image` stamp a column? | `node test/spikes/city/cs4/run.mjs` | Q4, terraces in the ground |
| Showcase | What does the city guide's district at dusk look like, drawn by the library alone, and what does the whole scene cost on both GPUs? | `node test/spikes/city/showcase/run.mjs shots` and `… measure` | Nothing: Q8's page, the look slice 2 builds |

FS3 compares fourteen lane rules and draws 1,280 m pictures around each settlement, with `sheet.png` two by two;
`--pick <rule>` names the rule for Q7's comparison and the other settlements' pictures, and h₀'s picture grids are kept
in `fs3/out/grids` between runs. FS3 reads no Nekobin.

Run `npm run build:lib` first: all three import the library's `dist/terrain.js`. FS1 and FS2 read Nekobin's repository,
read only, from `--nekobin`, by default `../nekobin` beside this one. Time them on AC power with the machine otherwise
idle.

`lib/` is a spike-grade layout, not the library (F1 writes `null-graph/city`):

| File | Holds |
|---|---|
| `city.js` | `roadFromPolyline`; a road's frame at s; the lattice along s; along-rules and frontage lots with their own tests; conflicts in one round and greedily; pads as stamps; one column made alone, or whole roads offline |
| `fixtures.js` | The village recipe (the spike's numbers, with `checked` and `dense` variants); Nekobin's valley, read from its repository; S11's hills with two polyline roads and their beds |
| `lanes.js` | F3's parts at spike grade: settlements and their density, lane starts, the greedy walk over h₀ and its stops, the one-round cut, beds; and, for Q7, a least-cost path between two given ends |

Positions are in one world frame, column (0, 0)'s metres, which the fixtures' sizes allow. The library makes them local
to each column with bigint differences.

CS0 (`cs0/`) is slice 2's showcase, in this repository rather than the demo site: `district.mjs` is a spike-grade
district layout (Voronoi districts of a jittered lattice, a grid each, lots with corners, massing, terraces and streets
as stamps), and `page.mjs` draws it with `TerrainDraw` and one batch of instanced boxes whose facades are made in the
shader. `shots` takes 1920 × 1080 pictures of named views through `test/gpu/drive-page.mjs`; `measure` times a 42 s
flight on both GPUs, the city and the ground alone.

The showcase (`showcase/`) is Q8's page: the city guide's own district example (`docs/api/city.md`, the block DH16
checks), taken from the guide as written and bundled with `page.mjs`, which imports the library by its own name as a
game does. `CityDraw` holds the 5 × 5 columns about the camera with the guide's `DUSK` facade, casting into a
`ShadowSystem`; around it the page adds the ground (`TerrainDraw` over the layout's stamps, receiving the towers'
shadows, with a warm term for street lamps that grows as it darkens), a sky with an afterglow toward the low sun, and
a flight down a downtown avenue and up over the districts. `shots` takes 1920 × 1080 pictures (`name@1` for another
darkness than 0.65, dusk); `measure` times the 42 s flight on both GPUs, the GPU by pass and the main thread with each
cell the camera crosses (the guide's `update` packing and writing five columns); `bundle` writes the page alone, to
serve elsewhere.
