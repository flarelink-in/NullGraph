# null-graph 1.3.8: lots and buildings in the districts

**2026-12-16. Status: committed, G2 and then this release commit, and tagged `v1.3.8`; pushed with `v1.3.7` at the
user's word. Checked on the final tree: headless, on three GPU hosts, and on the production build (§2). Not published
to npm: the user's.**

1.3.8 holds plan item 22's G2, the second phase of the cities' slice 2
([`city-district-design.md`](./city-district-design.md)): lots, corner lots, buildings as boxes and terraces in the
districts 1.3.6 laid out. The user's words on 2026-12-16: "ok yes so v1.3.7 is released u can proceed for city requests
with recommendations" (G2's gate, the design's §6.10: Q5, Q6 and Q15–Q17, each the recommended option), then "yes and
v1.3.7 is published u can bump to v1.3.8 and proceed for commits and push" (the size line, §1.5, and this release,
ahead of G3–G5).

| What | Design |
|---|---|
| Lots along each block's streets, and corner lots (§1.1) | §6.10, rows "Corners" to "Cut blocks" (Q6, Q15) |
| Buildings as boxes: a podium, a tower in sections that step in, a crown (§1.2) | rows "Density" to "Boxes" (Q16) |
| Terraces stamped into the ground, exact in f32 (§1.3) | rows "Terraces" to "K3", K18 (Q17) |
| `covers`, `bounds`, caps and refusals (§1.4) | rows "Records" to "Recipe checks"; the "As built" rows |

**For code written against 1.3.7:**
- `DISTRICT_FORMAT` is 2. A recipe of format 1 is read as 1.3.7 read it, to the same bytes; G2's fields in it are
  refused by name. 1.3.7 refuses a format 2 recipe rather than drop its lots unseen.
- `DistrictCell` has `lots` and `boxes`, empty where no grid has lots. `DistrictCaps` has `lots` (1,024 a block) and
  `boxes` (65,536 a column).
- In format 2, the game's stamps lie below the layout's priority, with ids outside its range: a column's stamp that
  does not is refused by id when the layout first reads that column.

Nothing else changes: of the production build's 271 files, 265 are npm's 1.3.7, byte for byte, and the 6 others are
the city's (§2).

## 1. What is new

### 1.1 Lots

Each grid of a format 2 recipe may have `lots`. Each block's sides then hold runs of lots facing their streets, `depth`
deep (at most half the block's shorter side). Each run is cut into lots of about `width` metres, `jitter` varying the
width by run; a run shorter than `least` holds none. `corners: 'one'` makes each corner square one lot, facing the
street of lower rank (`'skip'` leaves it empty). A share `open` of the whole blocks stay plazas.
- **The gate:** a lot's gate is the middle of its front, on its street's edge. A lot is kept only where its gate lies
  along its street's kept stretch, so a street clipped short at a border holds no lot past its end.
- **Cut blocks:** in a block cut by its district's border, each lot is kept alone if it lies inside, on a terrace of
  its own.
- **Keys:** the block's, then the lot's side (0–3 the runs, 4–7 the corners) and its index along its run.

### 1.2 Buildings

The recipe's `massing` rules make each lot a building of boxes, chosen by weight from its grid's list. ρ, the `density`
field at the lot's middle (1 without one), raises the podium's storeys within its range and makes a tower likelier
(`share`, times `corner` on a corner lot).
- **A tower** comes in sections of `every` storeys, the first `inset` metres in from the footprint and each later one
  `setback` metres further in; a section narrower than `least` ends it. A crown stands on the last part built.
- **Each box is a record:** its lot's key and its part (0 the podium, then the sections, the crown last), its base's
  middle, its half-extents, the district's axis, a style chosen by the rule's weights, and a u32 seed for the game.
- **Footprints** are their lots inset by half the `gap`, so neighbours stand `gap` apart.

### 1.3 Terraces

Each whole block stands on one terrace, and each kept lot of a cut block on its own: the ground at its middle, rounded
to the storey, held between its crossings' heights plus `curb`. Each is a `rect` flatten stamped after the streets'
beds. The recipe's checks keep every building's ground exact:
- `storey` and `terrace.curb` are multiples of 2⁻⁶ m, so every terrace is an f32;
- half the `gap` covers a neighbour's falloff and a finest triangle's diagonal, so the terrain gives every sample under
  a footprint its terrace's height, bit for bit (DH6);
- a terrace, or the ground under it, beyond 2^17 m is refused, as 1.3.5's pads are.

### 1.4 The rest of the layout

- **`covers`:** 6 under a building, 7 in an open block, 5 elsewhere in a block or a cut lot; G1's 2 for a street's bed
  comes first. Its answers for a recipe without lots are unchanged.
- **`bounds`:** still from the recipe alone, widened by the tallest building its rules allow.
- **Caps:** `caps.lots` bounds each block's lot candidates, every block counted before any lot is massed;
  `caps.boxes` bounds a column's boxes. `stats.lots` counts the lots massed.
- **Refusals:** each new field's range by name; K3 for terraces, and K18's multiples, gap and kerb, in the recipe.
- **An app importing `Layout` alone** no longer carries the district's tags, as it had since 1.3.6: 27,821 B
  min+gzip (1.3.7: 27,897 B).

### 1.5 The size line (set by the user on 2026-12-16)

| Bundle (min+gzip) | 1.3.7 | 1.3.8 | Line |
|---|---|---|---|
| `null-graph/city`, alone (FH10, the development build) | 36,678 B | 42,192 B (the district layout 9 kB more, min) | 44,000 B (was 38,000 B) |
| the same, the production build | 36,594 B | 42,071 B | |

## 2. How it was checked

### On the final tree, 2026-12-16

**Each commit was checked alone,** its tree holding that phase's files alone, in a worktree of its own: the build with
`tsc`, and the 26 headless suites. G2, then this release's commit. The final tree equals the working tree where G2 was
built, file for file.

**Headless:** the 26 suites exit 0 on the development build (`test:city` with `test/city-district-lots.test.mjs`, new).

**On a GPU:** the matrix, each adapter named on every suite, with no WebGPU error:

| Host | Suites | Checks |
|---|---|---|
| Node/Dawn, AMD iGPU (gcn-5, D3D12, driver 31.0.12002.1002) | 24 of 24: 21 suites and 3 render scenes | 666 |
| Node/Dawn, GTX 1650 (turing, D3D12, driver 32.0.15.8183) | 24 of 24 | 666 |
| Chrome, AMD iGPU | 20 of 20; `film` runs in Node only | 649 |

1.3.7's matrix had the same counts: no GPU suite changed. The first Node/Dawn runs, on both adapters, passed every check
but stopped at writing each suite's JSON report into a folder not yet made. They were run again after it was made.

**The production build** (`npm run build:lib:prod`): two builds, one hash, 271 files. Against npm's 1.3.7 `dist/`, 265
are equal, byte for byte. The 6 that differ are the city's: `city.js` (98,102 to 112,947 B) and the declarations of
`extras/city/index` and of the district's `hash`, `layout`, `types` and `validate`. Core's `dist/index.js` is 1.3.6's,
byte for byte: 46,679 B, sha256 `4e6ed233…`.
- On it, Node/Dawn on the AMD iGPU passes the whole matrix, 24 of 24, 666 checks, with no WebGPU error.
- 25 of the 26 headless suites pass on it. Text fails WT4 alone, which expects the minifier's class name in a message
  that is correct, as on every production build since 1.3.0.

**The package** (`npm pack --dry-run`): 274 files, 1,628,139 B unpacked, 512,480 B packed, shasum `63a5dee9…`.

### G2, when built

Details in the design's Results, "G2".
- **Tests:** DH1, DH3–DH5, DH11 and DH12 grown and DH6–DH8, DH13 and DH15 new, 17 in all, over three fixtures (the hills'
  lots, a flat grid of towers, a hill town): 36,259 lots and 73,418 boxes over 7 × 7 columns, each owned once; no
  overlap over 1,074 districts (1.7 million lot pairs); 2.77 million f32 samples under footprints, each its terrace's;
  every lot and box against a slow reference with a MurmurHash3 of its own.
- **Mutants:** 37 (`npm run test:city:mutants`, G1's 16 and G2's 21), each failing its test.
- **DH2:** G2's 12 columns beside G1's 24 equal the goldens in V8 (Node, Chrome, Edge; Node and Chrome also without the
  JIT). The SpiderMonkey and Bun runs are the user's.

## 3. For the projects on null-graph

- **No project lays districts yet.** The slice's pull is CS0, a showcase district in the demo site, whose look (Q8)
  is still open. Nothing draws districts yet: `null-graph/city/draw` is G3.
- **Nekobin's villages** (1.3.5's `Layout`): the same records; an app importing `Layout` alone is 76 B smaller.
- **Tessel, Axion, Orion Racer:** nothing they import changes.
