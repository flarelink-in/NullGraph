# Depth spikes (docs/reversed-depth-design.md)

Scripts that measure before the reversed depth (this repository's plan item 25, Axion's NG-9 remainder) is built.
Results go into the design's Results section.

| Spike | Asks | Run | Decides |
|---|---|---|---|
| RZ0 | Does Axion's AX-35 (layers a few millimetres apart fighting under a 0.2 m near plane, kilometres from the origin) happen through null-graph's own Camera and render loop, and does a reversed depth set up by hand fix it there? Axion's gate G1 scene, through 1.3.5's `dist/`: the main-screen pass (`depth24plus`) and a `depth32float` pass of its own, today's way and reversed | `NG_DAWN_FLAGS=adapter=AMD node test/gpu/run-harness.mjs test/spikes/depth/rz0-layers.mjs __RZ0__` (then `adapter=NVIDIA`); `NG_RZ0_JSON=<file>` writes every row | That the cause is the projection, not the format (both formats lose the same), and that the mechanism needs no change to the render loop. On 2026-12-07 today's way lost up to 69 % of a layer at 12 m on both GPUs, reversed nothing |

RZ0 imports the library's `dist/` (only core): run `npm run build:lib` first if `src/core` changed, and name the
adapter. It is not a timing run. It takes about 4 s.

None of them runs in CI. Once R1 is built, the design's RZ1 holds RZ0's scene as a suite (§10).
