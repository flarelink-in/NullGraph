// The GPU suite registry — one list for both hosts:
//   npm run test:gpu           Node + Dawn (test/gpu/run-gpu-tests.mjs)
//   npm run test:gpu:browser   headless Chrome (test/gpu/browser-run.mjs)
//
// A new GPU harness is one line here plus its folder: test/<name>-gpu/{run.js,index.html}, with
// run.js publishing its summary on `key` through test/gpu/harness-env.mjs.
// `timeout` (seconds) is for a suite that outlasts the browser runner's default of 120 s; an explicit
// --timeout still wins.

export const SUITES = [
    { name: 'shadows', file: 'test/shadows-gpu/run.js', key: '__SHADOW_RESULTS__' },
    { name: 'sky', file: 'test/environment-gpu/run.js', key: '__SKY_RESULTS__' },
    { name: 'visibility', file: 'test/visibility-gpu/run.js', key: '__VISIBILITY_RESULTS__' },
    { name: 'loaders', file: 'test/loaders-gpu/run.js', key: '__LOADERS_RESULTS__' },
    { name: 'core', file: 'test/core-gpu/run.js', key: '__CORE_GPU_RESULTS__' },
    // NG-46 (docs/terrain-corridor-design.md §10, GM2): DynamicGeometryManager uploads each view's own bytes.
    { name: 'geometry', file: 'test/geometry-gpu/run.js', key: '__GEOMETRY_GPU_RESULTS__' },
    // Item 25: a reversed depth (docs/reversed-depth-design.md §10). RZ1, AX-35 through the library's option.
    { name: 'depth', file: 'test/depth-gpu/run.js', key: '__DEPTH_RESULTS__' },
    // Item 28: the draw loop (docs/draw-loop-design.md §10). DLG1, DLG3–DLG5: L0's pictures, NG-40, TS-10, NG-42.
    { name: 'drawloop', file: 'test/drawloop-gpu/run.js', key: '__DRAWLOOP_RESULTS__' },
    // Item 29: a prop as its file says (docs/glb-props-design.md §10). PG1–PG6: Tessel's TS-12, TS-13, TS-14; Toon's maps.
    { name: 'props', file: 'test/props-gpu/run.js', key: '__PROPS_RESULTS__' },
    { name: 'onnx', file: 'test/onnx-gpu/run.js', key: '__ONNX_RESULTS__' },
    // Step 9: null-graph/inference's ONNX Runtime adapter on the device ONNX Runtime makes.
    { name: 'inference', file: 'test/inference-gpu/run.js', key: '__INFERENCE_RESULTS__' },
    { name: 'picking', file: 'test/picking-gpu/run.js', key: '__PICKING_RESULTS__' },
    { name: 'text', file: 'test/text-gpu/run.js', key: '__TEXT_RESULTS__' },
    // B3.2: world-space text (null-graph/text's WorldTextSystem).
    { name: 'text-world', file: 'test/text-world-gpu/run.js', key: '__TEXT_WORLD_RESULTS__' },
    // B3.1: SourceTexture and MipmapGenerator (core). TG6–TG8 need a canvas and run in Chrome only.
    { name: 'textures', file: 'test/textures-gpu/run.js', key: '__TEXTURES_RESULTS__' },
    { name: 'probes', file: 'test/probes-gpu/run.js', key: '__PROBE_RESULTS__' },
    { name: 'agents', file: 'test/agents-gpu/run.js', key: '__AGENTS_RESULTS__' },
    { name: 'physics', file: 'test/physics-gpu/run.js', key: '__PHYSICS_RESULTS__', timeout: 360 },
    // A8 runs ten 30-second episodes: about a minute under Node, and two in Chrome.
    { name: 'agent-tools', file: 'test/agent-tools-gpu/run.js', key: '__AGENT_TOOLS_RESULTS__', timeout: 360 },
    // D2.1: the film tool (tools/film). `node` says why a suite runs under Node only; the Chrome runner skips it.
    // Cycle E, E3: null-graph/terrain/draw (EG1 no cracks while streaming, EG2 one surface).
    { name: 'terrain', file: 'test/terrain-gpu/run.js', key: '__TERRAIN_RESULTS__', timeout: 600 },
    // Slice 2, G3: null-graph/city/draw (docs/city-district-design.md §6.11; DH17's device half, CG1–CG6).
    { name: 'city', file: 'test/city-gpu/run.js', key: '__CITY_RESULTS__', timeout: 600 },
    { name: 'film', file: 'test/film-gpu/run.js', key: '__FILM_RESULTS__', node: 'it runs ffmpeg and reads the test site\'s files' },
];

/**
 * Render scenes smoke-tested through the CLI (test/gpu/render.mjs): exit 0, no WebGPU error, not a
 * uniform frame. The quick start is here because it is the first code every user and agent copies.
 * Node only — the CLI is the Node host.
 */
export const RENDER_SCENES = [
    { name: 'render:quick-start', file: 'test/gpu/scenes/quick-start.mjs' },
    { name: 'render:instancing', file: 'test/gpu/scenes/instancing.mjs' },
    { name: 'render:culling', file: 'test/gpu/scenes/culling.mjs' },
];
