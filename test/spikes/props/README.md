# Spike P0: a prop as its file says (item 29)

Tessel's TS-9, TS-12, TS-13 and TS-14 reproduced on 1.3.6's `dist/`, before any library change. The design and the
numbers: [`docs/glb-props-design.md`](../../../docs/glb-props-design.md), Results, P0.

| File | Runs | Shows |
|---|---|---|
| `p0-faults.mjs` | `node test/spikes/props/p0-faults.mjs` (headless) | TS-13: mirrored nodes inside out, uneven scales' normals off their faces. TS-9: no material on a mesh. TS-14: the functions each builder's fragment calls and its module leaves undefined. The stock materials' uniform layouts against their writers (Toon's flags one float off) |
| `p0-gpu.mjs` | `NG_DAWN_FLAGS=adapter=AMD node test/gpu/run-harness.mjs test/spikes/props/p0-gpu.mjs __PROPS_P0__` (and `adapter=NVIDIA`); `NG_GPU_ARTIFACTS=<dir>` saves the frames | TS-12: the NaN normal at its source, hidden by the fallback light, black in Tessel's light; TS-12's flag against 1.3.6; Toon's albedo map not shown. TS-14: 12 of 24 modules fail to compile |

Measurements, not suites: their checks record that each box was drawn, and nothing runs them in CI. Take
`D:/orion-realms/gpu-check.lock` before a GPU run (Tessel's sessions share the GPU).
