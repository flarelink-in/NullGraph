# The ride's budget (Cycle E, E3.4): design

**Draft 1, 2026-11-27.** Written at the user's word ("yes condense now.md and proceed with E3.4"), before any code, as
the parent's build order asks of a step that needs its own design. Its numbers come from probes run for it (§3).

| | |
|---|---|
| **Parent** | [`terrain-design.md`](./terrain-design.md): P10 (§2), §8, EG4 and EG5 (§9), E3.4 (§12) |
| **Phase** | E3.4, after E3.3 (`12d8e26`) |
| **Status** | **Decided 2026-11-27 by the user:** R1 A, the loop in the test and E4's guide. R2: first A, S11's numbers; then, shown eight rides, worst second ≤ 50% (§8). Built (Results) |

## 1. Purpose

P10: *one data worker keeps up at 60 km/h, and a frame fits D17 on both GPUs.* The parent's two tests:
- **EG4** (Node/Dawn, a worker): a 6 km ride at 60 km/h, generation in one worker, a camera on the line. Every tile is
  ready before it is selected, and the worker's busy share stays within S11's margin.
- **EG5** (Chrome, both GPUs, 1080p): the ride's frame times with the default ranges, within D17 (16.7 ms on the GTX
  1650, 33 ms on the AMD iGPU).

S11 measured the worker's load by making each missing tile in the frame that needed it. EG4 asks for more: tiles made
by another thread, ahead of need. That needs a streaming policy, which the parent leaves to the caller (§6.7: "the
caller streams"). This design fixes one for the test, and says how EG4 and EG5 measure.

## 2. Formal definition

**The ride.**
- S11's recipe in the library's terms, with its four material rules, N = 64, K = 5. The stamps are the line's
  corridors and the hero's hill (`test/spikes/terrain/s11/recipes.js`).
- The path `p(s)` is S11's line, from z = +200 to −5,800 m, at arc length s.
- Speed v = 50/3 m/s (60 km/h), so T = 360 s. Frames come at `t_f = f/60`, f = 0 … 21,599.
- The camera is `c(t) = p(v·t) + (0, 4, 0)`.

**The cover.** `W(c)` is the set of tiles of the full-detail cover at camera c, leaves and their ancestors:
`selectTiles` with every tile resident, the default ranges (`terrainRanges(5)`, 64 m doubling) and radius 1.

**The policy** (§4.1, recommended A):
- **Prediction:** `ĉ(t, δ) = c(t) + δ·u(t)`, where u is the camera's velocity over the last frame. A game knows its
  velocity, not its path.
- **Wanted at frame f:** `A_f = W(c(t_f)) ∪ W(ĉ(t_f, Δ/2)) ∪ W(ĉ(t_f, Δ))`, with lookahead Δ = 1 s.
- **Requests:** at `t_f`, each tile of `A_f` neither resident nor requested is requested. The current cover goes first,
  then coarse levels before fine.

**The worker.**
- It serves requests one at a time, in order; `d_k` is its measured time for tile k (`makeTile`, packing included).
- In ride time, tile k starts at `s_k = max(q_k, e_{k−1})`, where `q_k` is its request time, and ends at
  `e_k = s_k + d_k`.
- It is **usable** from the first frame with `t_f ≥ e_k + 1/60`: the render loop takes it up a frame later.

**The atlas.**
- It holds M = 256 tiles, the default device's `maxTextureArrayLayers` (§3).
- A usable tile is uploaded (`setTile`). To make room, the least recently wanted resident tile outside `A_f` is
  removed (`removeTile`).

**Invariants:**
- **R-I1, no tile late:** for every f, `W(c(t_f))` is resident when frame f is drawn. Then `view()` never falls back
  to a coarser level, for this reason:
  - `W` is computed with each column's exact `columnBounds`.
  - `view()` selects with the resident tiles' own minimum and maximum, a range inside those bounds. A camera's
    distance to a narrower range is no smaller, so its selection is coarser or the same, and every tile it selects
    lies in `W`.
  - EG4 checks this too: every tile `view()` returns must lie in `W`.
- **R-I2, no overflow:** whenever a tile must be uploaded, some resident tile is outside `A_f`, or the atlas has room.

**Busy share.**
- For ride second j, `b_j` = the worker's busy time (the union of `[s_k, e_k]`) within `[j, j + 1)`.
- The mean is `Σ d_k / T`. The 99th percentile and the maximum are taken over seconds j ≥ 2, S11's steady window.

**Frame time (EG5).**
- `G_f`: the GPU time of frame f's passes, from timestamp queries, summed. The span between `GPUProfiler`'s two marks is
  recorded beside it. It also holds the uploads' copies and any time the GPU gave to other work: on this laptop the
  iGPU drives the display, and some 90–125 ms spans held 7.4 ms of passes.
- `C_f`: the main thread's time for `view()`, the uploads and `render()`.

**Testable properties:**
- **P-R1:** R-I1 holds at all 21,600 frames, and `view()` selects only tiles of `W` (EG4).
- **P-R2:** R-I2 holds throughout, with M = 256 (EG4).
- **P-R3:** the busy share's mean is at most 4%, and its maximum over seconds at most 50% (EG4; R2, revisited).
- **P-R4:** every 60th frame, drawn, shows no hole (EG1's count), and there is no WebGPU error (EG4).
- **P-R5:** on each GPU in Chrome at 1920 × 1080, p99 of `G_f` and p99 of `C_f` are within D17, with the terrain's
  shadows and without them (EG5).

## 3. Facts measured for this design (2026-11-27)

| Fact | Value | How |
|---|---|---|
| The ride's cover alone, at most | 177 tiles (S11's figure) | `selectTiles` along the ride, 10 frames a second (a scratch probe) |
| With a lookahead: the covers now and Δ ahead, at most | 236 (Δ = 0.5 s), 236 (1 s), 238 (2 s) | The same probe. The peaks are column crossings, where both neighbourhoods' far columns are wanted |
| The device's array layers | 256: core raises only three limits (`PROGRESSION_LIMITS`), not `maxTextureArrayLayers`. The adapters offer 2,048. An app's own device (adopted) can ask for more | `src/core/WebGPUContext.ts:30`; an adapter probe in Chrome |
| The library's cost on S11's ride, made when needed | 2.51% mean, 20.0% p99, 21.8% worst second (Node); 2.52%, 20.2%, 23.0% (Chrome). 2,714 tiles in 360 s | E1's `test/spikes/terrain/e1/out/run-3-built`, after Q17 |
| Chrome's GPU on this laptop | The AMD iGPU for every `powerPreference`. `--force_high_performance_gpu` gives the GTX 1650 (Turing). `--use-webgpu-power-preference=force-high-performance` gives no adapter | An adapter probe through `test/spikes/terrain/lib/browser.mjs` |
| Timestamps in Chrome | `timestamp-query` offered on both GPUs | The same probe; `GPUProfiler` (`null-graph/profiler`) uses it |
| The machine | Ryzen 5 5600H (6 cores), 11.35 GB visible, 4.1 GB free, on AC power | WMI |

## 4. Mechanisms

### 4.1 The streaming policy

| Option | What it requests | For | Against |
|---|---|---|---|
| **A. Velocity lookahead (recommended)** | The covers at the camera and at `c + δ·u` for δ = Δ/2 and Δ | Any game knows its velocity; at most 236 tiles here | A sharp turn makes the prediction miss. Δ = 1 s at 60 km/h is 17 m, against 32 m finest tiles, so a turn costs at most a few tiles |
| B. Path lookahead | The covers at `p(s + v·δ)` | Exact, minimal | Only for rails: games rarely know the path |
| C. A distance ring | The cover from points on a ring of radius `v·Δ` | Direction-blind | More tiles; scaled ranges stop doubling, so it needs several covers |

Δ = 1 s. The slack is recorded: the least, over tiles, of the time first wanted minus the time usable. If the slack
is thin, the next step is Δ, not the line.

### 4.2 EG4's clock

| Option | How | Cost |
|---|---|---|
| **V. Ride time (recommended, S11's way)** | A real worker thread makes the tiles and measures `d_k`. The schedule is computed in ride time (§2), and the main loop waits for the worker's results before passing a frame that could use them. The schedule is exact for the measured durations | About 30–60 s a run |
| R. Real time | The loop paced at 60 frames a second, the worker beside it | 6 minutes a run; the result depends on the machine's other load |

Under V the busy share is S11's measure, and R-I1 is checked against the worker's own times. The worker's durations
are real, measured while the main thread selects on another core.

### 4.3 EG5's frames

- **Tiles:** made in the page, outside the timed region, when first wanted. EG4 owns making them on time; EG5 times
  drawing them. Uploads happen in the frame that first wants a tile, so their cost is timed.
- **The frame:** one 1920 × 1080 pass of `TerrainDraw`. Measured twice: alone, and with a `ShadowSystem` (4 cascades,
  2,048 texels, `casters()` and receiving). Both must pass P-R5.
- **Pacing:** frames back to back, each after the previous one's GPU work is done, after 300 frames of warm-up (the
  GTX 1650's clocks; gotchas). This measures cost, not pacing. A GPU paced at 60 Hz may clock lower, so the record
  says so.
- **Hosts:** headless Chrome on the AMD iGPU, and with `--force_high_performance_gpu` on the GTX 1650.

### 4.4 Where it runs

`test/terrain-ride/`, `npm run test:terrain:ride` (`--only eg4|eg5`, `--gpus amd,nvidia`). It is a standalone runner,
like the spikes'. EG4 needs `worker_threads` and Dawn under Node, and EG5 needs Chrome with its own flags; the GPU
suite runs one file on both hosts, so it cannot carry either. Results go to `test/out/terrain-ride/<time>/`
(git-ignored), and the runner exits non-zero on a failed property. It is not part of `test:gpu`: it is long, and it
needs AC power and closed apps (the machine-prep rule).

## 5. Tests and how each is seen failing

| Test | Checks | Seen failing by |
|---|---|---|
| EG4 | P-R1 to P-R4 | No lookahead (Δ = 0): tiles late. A worker slowed by 5 ms a tile: busy share over the line (the lookahead absorbs the delay: no tile late). Eviction blind to `A_f`: tiles late. M = 200: R-I2. In the library, `removeTile` not freeing its slot: the atlas fills. Results: as observed |
| EG5 | P-R5 | The budget set to 0.5 ms (a check of the check). A material with a heavy loop: G over D17 on the iGPU |

## 6. Where this refines the parent

| The parent says | This design | Why |
|---|---|---|
| EG4: "every tile ready before it is selected" | R-I1 on all 21,600 frames, with policy A and the atlas at 256 | The parent names no policy; the caller streams (§6.7) |
| EG4: "within S11's margin" | Mean ≤ 4%, worst second ≤ 50% (R2, revisited) | First S11's own summary, "busy 2–4% of the time on average, and at most 30% in any second". Eight rides put the worst second at 23–33%, so the user moved the line (§8) |
| EG4: "Node/Dawn, a worker" | A `worker_threads` worker; `TerrainDraw` on Dawn for uploads and views; ride time (V) | §4.2 |
| EG5: "the ride's frame times" | p99 of GPU time and of main-thread time per frame, with and without shadows, frames back to back after warm-up | A frame budget binds on the slower of the two; shadows draw the cover four more times |
| EG5: "Chrome, both GPUs" | `--force_high_performance_gpu` for the GTX 1650 | Chrome ignores `powerPreference` on this laptop (§3) |
| D17 | Its proposed numbers, as the parent uses them | D17 is still open in Nekobin's roadmap |

## 7. Build order

| Phase | Builds | Exit |
|---|---|---|
| **E3.4a** | The runner and EG4: the worker, policy A, the ride-time schedule, the atlas's LRU, the checks | P-R1 to P-R4 on Node/Dawn AMD, and on NVIDIA as a second run; each mutant in §5 seen failing; the results in the parent's Results |
| **E3.4b** | EG5 in Chrome, both GPUs | P-R5 on both, with and without shadows; the record in the parent's Results; machine prep before the runs |

One commit for E3.4, validated alone in a temporary worktree, as the earlier phases were.

## 8. Questions, decided

The user answered both on 2026-11-27, choosing the recommended options: R1 "Test + guide" and R2 "S11's numbers".

**R2, revisited the same day.** Over eight full rides, the worst second measured between 23% and 33%. It is always a
column crossing, where three new columns' coarse tiles arrive together (3 tiles at level 0, then 8 at each level).
- Its wall-clock share moves with the machine's state; the worker's own CPU time (`process.threadCpuUsage`) moves
  as much (23–31%).
- The mean stayed at 2.4–3.0%, and no tile was ever late, with at least 0.72 s of the 1 s lookahead to spare.

Asked again, with smoothing the crossings or a median of three rides as the other options, the user chose "Worst ≤
50% (Recommended)". The mean's line, 4%, stands.

- **R1. Where the streaming loop lives.**
  - **A. In the test, and shown in E4's guide (recommended).** No API grows; Axion streams its own way (§3 of the
    parent: its data worker and its streaming). If a game without Axion needs it, it can become a helper then, from
    a measured loop.
  - B. A library helper in `null-graph/terrain/draw`, such as a `TerrainStream` that keeps the wanted sets, the
    requests, the LRU and the uploads. More to design, document and test now.
- **R2. EG4's line for the busy share.**
  - **A. S11's own numbers: mean ≤ 4%, worst second ≤ 30% (recommended).** The library measured 2.5% and 22–23% on
    S11's ride after Q17, so prefetching and rework have some room.
  - B. A looser line, worst second ≤ 50%, leaving room for richer recipes than S11's.

## Results (2026-11-27)

**Built,** in `test/terrain-ride/`, run by `npm run test:terrain:ride`:

| File | What it is |
|---|---|
| `ride.mjs` | The ride: S11's recipe in the library's terms, its line, the camera, the cover |
| `worker.mjs` | The data worker: `makeTile`, its wall and CPU time, the tile's buffers transferred |
| `eg4.mjs` | EG4 under Node/Dawn: policy A, the ride-time schedule, the atlas's LRU, the checks |
| `eg5-page.mjs` | EG5's page |
| `run.mjs` | The runner: EG4 as a child process per GPU, EG5 in headless Chrome on each GPU |

No library change. The streaming loop stays in the test (R1), and E4's guide will show it.

**Two corrections on the way:**
- **EG5 timed the wrong thing at first:** the span between `GPUProfiler`'s marks. On the AMD iGPU, which also drives
  the display, spans of 90–125 ms held 7.4 ms of passes; the rest was other GPU work. `G_f` is now the passes,
  summed, as §2 defines it, and the span is recorded beside it.
- **EG4's line for the worst second** was revisited (§8).

**EG4,** the final run (`test/out/terrain-ride/e34-full-2`, git-ignored):

| GPU (Dawn) | Late frames | Overflows | Tiles made (again after eviction) | Most resident | Slack: least / p1 / median | Busy, wall: mean / p99 / worst second | Busy, CPU: worst second | Holes, errors |
|---|---|---|---|---|---|---|---|---|
| AMD iGPU | 0 | 0 | 2,718 (91) | 256 of 256 | 0.788 / 0.812 / 0.965 s | 2.60% / 20.7% / 22.4% | 23.3% | 0 of 360, 0 |
| GTX 1650 | 0 | 0 | 2,718 (91) | 256 of 256 | 0.788 / 0.816 / 0.966 s | 2.52% / 20.3% / 24.9% | 25.0% | 0 of 360, 0 |

- The loading screen makes 177 tiles in 0.93 s before the ride.
- By level, 0 to 5: 66, 164, 244, 392, 648 and 1,204 tiles.
- The worst seconds are column crossings, where three new columns' coarse tiles arrive together. Over the eight
  earlier rides, the worst second ranged 23–33% (§8).

**EG5,** in headless Chrome 158 at 1920 × 1080: 21,600 frames each, after 300 of warm-up, back to back.

| GPU | Run | GPU passes, ms: p50 / p99 / max | Main thread, ms: p50 / p99 / max | p99 against D17 |
|---|---|---|---|---|
| AMD iGPU | alone | 1.36 / 1.86 / 2.01 | 0.37 / 0.90 / 4.80 | 5.6% of 33 ms |
| AMD iGPU | with shadows | 7.81 / 8.69 / 11.68 | 0.43 / 0.88 / 3.19 | 26% of 33 ms |
| GTX 1650 | alone | 0.94 / 2.04 / 2.70 | 0.33 / 0.66 / 3.25 | 12% of 16.7 ms |
| GTX 1650 | with shadows | 2.66 / 2.85 / 8.33 | 0.39 / 0.70 / 3.83 | 17% of 16.7 ms |

- **Uploads:** 2,553 over the ride, at most 32 in one frame (a column crossing). EG5 uploads each tile in the frame
  that first wants it, so it is the worse case: EG4's loop spreads them over the lookahead.
- **Shadows on the iGPU:** the four cascades take 5.6 ms of the 7.8 ms (1.3–1.5 ms each), and receiving adds 0.85 ms
  to the terrain's pass. Each cascade draws the whole resident cover; E3.3 culls nothing per cascade. If Nekobin's
  frame needs the room, culling tiles to each cascade, or coarser tiles in the far cascades, would cut it. On the GTX
  1650 the cascades take 1.8 ms.
- **The spans:**
  - AMD iGPU with shadows: 9.11 / 10.87 / 138.95 ms, with one spike of other GPU work.
  - GTX 1650 with shadows: 3.21 / 3.47 / 9.01 ms.
- **Clocks:** the GTX 1650's terrain pass alone has a higher p99 (2.04 ms) than with shadows (0.97 ms). Its clocks
  drop when the frame is light.

**Seen failing,** EG4 under Node/Dawn on AMD and EG5 in Chrome on AMD:

| Mutant | Caught by |
|---|---|
| No lookahead (Δ = 0) | P-R1: 1,069 late frames |
| A worker slower by 5 ms a tile | P-R3: 6.34% mean, 62.3% worst second. No tile late: the lookahead absorbs the delay |
| Eviction blind to the wanted set | P-R1: 1,873 late frames; P-R3: 85% worst second |
| An atlas of 200 | P-R2: 1,172 overflows; P-R1: 3 late frames; P-R3 |
| `removeTile` not freeing its slot (in `dist`) | P-R2: 5,498 uploads refused by `setTile`; P-R1; P-R3 |
| A budget of 0.5 ms (a check of the check) | P-R5 |
| A material with a heavy loop | P-R5: 95–98 ms of passes on the iGPU |

**Time:** EG4 takes about 47 s on each GPU. EG5 takes 360 s on the iGPU and 219 s on the GTX 1650. About 15 minutes in
all.

**Found on the way, fixed in its own commit (`9e12dcb`):** receiving shadows broke with a material that never calls
`terrainShadow`. See the parent's E3.3 Results.
