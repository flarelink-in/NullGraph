# Terrain spikes (E0.1 of docs/terrain-design.md)

Scripts that measure, then decide: Q2–Q6 of the design's §14. Results are written into the design's Results section;
each run's raw output stays in its own `out/` folder (git-ignored).

| Spike | Asks | Run | Decides |
|---|---|---|---|
| S10 | Is the ground the same bytes in every engine? | `npm run spike:s10` | Q5, the arithmetic rule |
| S11 | What does the ground cost a worker, and how does it look? | `node test/spikes/terrain/s11/run.mjs` | Q3 (tile geometry), Q6 (noise) |
| S12 | Is the drawn surface free of holes across levels, columns and streaming, and what does it cost? | `node test/spikes/terrain/s12/model.mjs`, then `node test/spikes/terrain/s12/run.mjs` | Q2 (level of detail) |
| S13 | Does the surface query agree with brute force, and what does it cost a tick? | `node test/spikes/terrain/s13/run.mjs` | Q4 (where queries get tiles) |
| E1 | What does format 1's slope (the finest spacing at every level) cost coarse tiles, and what would an analytic gradient cost? On the library itself, with `e1/analytic.js` as the prototype | `node test/spikes/terrain/e1/slope-cost.mjs` (after `npm run build:lib`) | Q17 (the material slope) |
| SC0, GL0 | Can a corridor be continuous and C1 across its segments, its bends and its own near approaches (NG-47)? What does a grade-limited falloff do to the shoulders (NG-48)? On Orion Racer's four valleys, read from its checkout (`D:/orion-realms/orion-racer`, or `NG_ORION_RACER`) | `node test/spikes/terrain/corridor/run.mjs --valleys <id> --out <dir>` (after `npm run build:lib`), and the checks beside it; `tables.mjs <dir>` prints the tables | [`terrain-corridor-design.md`](../../../docs/terrain-corridor-design.md): Q1, Q4, Q5 |
| SC1, GL1 | Does the library give the prototype's bits, and what does it cost? Do the tests catch what they are for? | `node test/spikes/terrain/corridor/port.mjs`, `libcost.mjs` (after `npm run build:lib`); `mutants.mjs` | The same design: Results, the build |

`lib/` is a spike-grade evaluator, not the library (E1 writes `null-graph/terrain`):

| File | Holds |
|---|---|
| `bits.js` | Exact helpers: DataView bit access, little-endian packing, base64, Mulberry32, 128-bit limbs |
| `sha256.js` | SHA-256 for hosts without crypto, checked against Node's |
| `hash.js` | The lattice hash: MurmurHash3_x86_32 over §6.2's 12 words |
| `terrain.js` | The ground: the bigint lattice, value noise, stamps, tiles, material weights |
| `poly.js` | Fixed polynomials for sin, cos and exp |
| `portfolio-exact.js` | The portfolio's ground ported to exact operations (its mesh is the portfolio's, bit for bit) |
| `cdlod.js` | The quadtree traversal S11 counts with |
| `lod.js` | S12's drawing model: selection, balancing, the edge rule, the vertex function in emulated f32 |
| `surface.js` | A prototype `TerrainSurface`: support, ray, contact, sweep, solid |
| `png.js`, `browser.mjs` | Pictures, and running a bundle in headless Chrome |

**Engines.** S10 runs Node, Chrome and Edge from where they are installed. It also runs the SpiderMonkey shell and Bun
(for JavaScriptCore) from `../js-engines/` beside this repository, or from `--sm` and `--bun`. Get them from the
publishers and check their SHA-256 lists:
- `archive.mozilla.org/pub/firefox/releases/<version>/jsshell/jsshell-win64.zip`;
- `github.com/oven-sh/bun/releases`.

Under an agent's auto mode, running a downloaded engine may be refused. The user runs it instead.

**GPU.** S12's part two picks its adapter with `NG_DAWN_FLAGS=adapter=AMD` or `adapter=NVIDIA` under Node/Dawn. Chrome
uses its default adapter.
