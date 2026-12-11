# Map tool

Maps of a `null-graph/city` fixture's layout, seen from above, to judge by eye whether its villages read well. It is a
repository tool, like the film tool, and not part of the package. CPU only: no GPU, no browser.

```
npm run build:lib
npm run map -- winding|street|random:<n> [--site <0-5>] [--px <m>] [--zoom <m>] [--out <dir>] [--workers <n>]
```

- **The fixtures** are the city tests' own (`test/fixtures/city-fixtures.mjs` and `city-shapes.mjs`):
  - `winding`: the hills, with farmsteads, settlements and lanes.
  - `street`: the flat grid of row houses.
  - `random:<n>`: FH5's random fixture `n`; odd `n` have settlements and lanes.
- **`--site`**: which of the six test sites, from 0 (near the origin) to 5 (the ends of i64). The maps are the same at
  every site, as FH1's goldens require.
- **`--px` and `--zoom`**: metres a pixel for the overview and for the close maps. By default, about 1,400 pixels
  across.
- **The tool refuses a stale build:** `dist/city.js` must be newer than `src/extras/city/`.

**What it draws:**
- **The ground:** the final ground, read with the terrain's public `sampleHeight` over the game's stamps joined with
  the layout's: the pads and the lanes' beds are cut in. It is shaded from the upper left, with contours every 2 m and
  10 m.
- **Over the ground:** reserves (red), game roads (grey), lanes (tan) on their beds, buildings by kind, with their pads
  and approaches in the close maps, props, lanes' starts, and sites (white rings).

**Output,** in `tools/map/out/<fixture>-site<k>/` (git ignores every `out/` folder):
- `overview.png`: every road of the fixture's anchor;
- `village-<i>.png`: one for each cluster of lanes, with a 60 m margin; with no lanes, `close.png`, 400 m round the
  densest buildings;
- `index.html`: the maps with a legend;
- `report.json`: each map's size, scale, ground range and counts.

**Time:** the winding fixture takes about 50 s on 12 threads, the street about 18 s. Workers read the heights; each
builds the fixture's layout itself.
