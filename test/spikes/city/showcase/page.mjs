// The showcase page (docs/city-district-design.md, Q8): the city guide's district at dusk, laid out and drawn by the
// library alone, flown through at 1920 × 1080 in Chrome. Bundled by run.mjs.
//
// The city is the guide's own example (docs/api/city.md, "A complete example: a district at dusk"), taken from the
// guide by run.mjs and bundled as it is written, the block DH16 checks: the gentle ground, the recipe with its downtown
// of towers in the origin's district, the DUSK facade, and cityInScene, which holds the boxes of the 5 × 5 columns about
// the camera in a CityDraw and casts them into the shadows. Around it, this page does what the guide leaves to a game:
// - the ground: its tiles made over the layout's stamps (the streets' beds and the terraces) and streamed into a
//   TerrainDraw, with a material of the facade's sun, ambient and fog, receiving the towers' shadows;
// - a ShadowSystem, its light the facade's low sun in the west;
// - a sky behind everything: the fog's colour at the horizon, an afterglow toward the sun, night above;
// - a camera, flown down an avenue of the downtown, up among its towers and out over the districts.
//
// Two modes:
//   view     a canvas; window.showcase.show(name, dark?) draws a named view and logs "shown <name>" (run.mjs shots)
//   measure  frame times along the flight: the GPU's by pass, the main thread's with each cell the camera crosses (the
//            guide's update, its packing and writing timed apart, and the JS heap around each packing); posts JSON to
//            /result (run.mjs measure)
// The ground's tiles are made in the page outside the timed region, as CS0's were; a column's boxes are laid out by
// the guide's update, on the main thread, when the camera's cell first nears it.

import { NullGraph, Camera } from 'null-graph';
import { columnBounds, makeTile, sampleHeight } from 'null-graph/terrain';
import { TerrainDraw, selectTiles, terrainRanges } from 'null-graph/terrain/draw';
import { ShadowSystem } from 'null-graph/shadows';
import { packBoxes } from 'null-graph/city/draw';
import { GPUProfiler } from 'null-graph/profiler';
import { ground, districts, cityInScene } from 'guide:district';

export const W = 1920, H = 1080;
/** DH16's seed: the layout the guide's test checks (44,884 boxes in the 25 columns about the origin). */
export const SEED = 0x2545f491;
/** How dark it is when a view names no darkness: dusk, the afterglow still in the sky (CG7 draws 0.8; 1 is night). */
export const DUSK_DARK = 0.65;
const L = ground.cellSize, K = ground.finestLevel;
/** The facade's sun (toward it), its fog colour and distance: DUSK's numbers, which the ground and the sky repeat. */
const SUN = [-0.6, 0.25, 0.4], FOG = [0.18, 0.16, 0.22], FOG_METRES = 2500;
/** The ground's draw: 5 × 5 columns, as the city's; 48 m the finest range, as CS0's. */
const ATLAS = 256, RADIUS = 2, FINEST = 48;
const f = v => v.map(x => x.toFixed(3)).join(', ');

/**
 * The ground's material: paving lit as the facade lights its walls (the low sun, shadowed by the towers and fading as
 * night falls, and the sky's ambient), with street lamps that come on as it darkens; fogged as the towers are.
 */
export const GROUND = /* wgsl */`
@group(2) @binding(0) var<uniform> dusk: vec4f;
fn terrainColor(p: vec3f, n: vec3f, w: vec4f) -> vec3f {
    let sun = normalize(vec3f(${f(SUN)}));
    let lamps = vec3f(1.0, 0.72, 0.42) * 0.45 * smoothstep(0.3, 0.9, dusk.x);
    let light = vec3f(1.0, 0.62, 0.38) * max(dot(n, sun), 0.0) * terrainShadow(p) * (1.0 - dusk.x) + vec3f(0.20, 0.22, 0.30) + lamps;
    let fog = 1.0 - exp(-distance(p, camera.eye) / ${FOG_METRES.toFixed(1)});
    return mix(vec3f(0.20, 0.20, 0.21) * light, vec3f(${f(FOG)}), fog);
}`;

const CAMERA = /* wgsl */`struct Camera { viewProj: mat4x4f, view: mat4x4f, proj: mat4x4f, invViewProj: mat4x4f, invView: mat4x4f,
    invProj: mat4x4f, eye: vec3f, time: f32, near: f32, far: f32, fovRads: f32, aspect: f32, _padEnd: vec4f };`;

/** The sky: one triangle on the far plane, drawn where nothing nearer was. Its one row: how dark it is. */
export const SKY = /* wgsl */`${CAMERA}
@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var<storage, read> ecs: array<f32>;
struct Out { @builtin(position) pos: vec4f, @location(0) ndc: vec2f };
@vertex fn vs_main(@builtin(vertex_index) v: u32) -> Out {
    let xy = vec2f(f32((v << 1u) & 2u), f32(v & 2u)) * 2.0 - 1.0;
    var o: Out;
    o.pos = vec4f(xy, 1.0, 1.0);
    o.ndc = xy;
    return o;
}
@fragment fn fs_main(o: Out) -> @location(0) vec4f {
    let far = camera.invViewProj * vec4f(o.ndc, 1.0, 1.0);
    let d = normalize(far.xyz / far.w - camera.eye);
    let dark = ecs[0];
    let sun = normalize(vec3f(${f(SUN)}));
    let up = max(d.y, 0.0);
    let zenith = mix(vec3f(0.26, 0.36, 0.58), vec3f(0.03, 0.04, 0.10), dark);
    var c = mix(vec3f(${f(FOG)}), zenith, smoothstep(0.0, 0.45, up));
    // the afterglow: warm along the horizon toward the sun, fading as night falls
    let toward = max(dot(normalize(vec3f(d.x, 1e-4, d.z)), normalize(vec3f(sun.x, 0.0, sun.z))), 0.0);
    c += vec3f(0.85, 0.42, 0.20) * pow(toward, 3.0) * exp(-up * 7.0) * max(1.15 - dark, 0.0);
    return vec4f(c, 1.0);
}`;

/** A point in the world (column (0, 0)'s metres): its cell, its place in that cell, and the cell's origin. */
function toCell(p) {
    const cx = Math.floor(p[0] / L), cy = Math.floor(p[1] / L), cz = Math.floor(p[2] / L);
    return { cell: { x: BigInt(cx), y: BigInt(cy), z: BigInt(cz) }, local: [p[0] - cx * L, p[1] - cy * L, p[2] - cz * L], o: [cx * L, cy * L, cz * L] };
}
const tileName = k => `${k.column.x},${k.column.z},${k.level},${k.i},${k.j}`;

/** The scene: the guide's city, the ground, the shadows, the sky, and the flight. */
async function scene(engine, pass) {
    const device = engine.device;
    const t0 = performance.now();
    const { layout, stamps } = districts(SEED);
    const dusk = device.createBuffer({ label: 'showcase dusk', size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const shadows = new ShadowSystem(engine, { cascades: 4, resolution: 2048, shadowDistance: 2400, fadeDistance: 400, casterExtrusion: 1500 });
    shadows.setLight(SUN.map(v => -v));
    const sky = engine.createBatch(pass, { shaderCode: SKY, strideFloats: 4, maxInstances: 1, vertexCount: 3, depthWriteEnabled: false, depthCompare: 'less-equal', cullMode: 'none', label: 'showcase sky' });
    const ranges = terrainRanges(K, FINEST);
    const terrain = await TerrainDraw.create(engine, pass, { recipe: ground, atlasTiles: ATLAS, ranges, radius: RADIUS, shadows, material: { wgsl: GROUND, entries: [{ binding: 0, resource: { buffer: dusk } }] } });
    const city = await cityInScene(engine, pass, layout, shadows);
    const setup_ms = performance.now() - t0;

    const boundsOf = new Map();
    const bounds = c => { const k = `${c.x},${c.z}`; let b = boundsOf.get(k); if (!b) { b = columnBounds(ground, stamps, c); boundsOf.set(k, b); } return b; };
    const height = (x, z) => { const cx = Math.floor(x / L), cz = Math.floor(z / L); return sampleHeight(ground, SEED, stamps, { x: BigInt(cx), z: BigInt(cz) }, x - cx * L, z - cz * L); };

    // the downtown: the origin's district, the guide's game made it towers on long blocks. Its avenues are the lines of
    // constant u flagged so; the flight follows the one nearest the district's site, along v.
    const town = layout.district({ i: 0n, j: 0n });
    const site = [Number(town.anchor.x) * L + town.x, Number(town.anchor.z) * L + town.z];
    const [ax, az] = town.axis, [vx, vz] = [-az, ax];
    let line = null;
    const t1 = performance.now();
    for (let cx = -1; cx <= 2; cx++) {
        for (let cz = -1; cz <= 2; cz++) {
            for (const s of layout.cell({ x: BigInt(cx), z: BigInt(cz) }).streets) {
                if (!s.avenue || s.key.axis !== 0 || s.key.district.i !== 0n || s.key.district.j !== 0n) continue;
                const u = (cx * L + s.points[0] - site[0]) * ax + (cz * L + s.points[2] - site[1]) * az;
                if (line === null || Math.abs(u) < Math.abs(line)) line = u;
            }
        }
    }
    if (line === null) throw new Error('showcase: the downtown has no avenue');
    const avenue_ms = performance.now() - t1;
    /** u across the avenue, v along it (from the site's foot on it), up above the ground there. */
    const at = (u, v, up) => {
        const x = site[0] + ax * (line + u) + vx * v, z = site[1] + az * (line + u) + vz * v;
        return [x, height(x, z) + up, z];
    };

    // the ground's tiles: the full-detail cover, made when first wanted (untimed), uploaded with eviction (timed)
    const made = new Map(), resident = new Map();
    let tileMs = 0, layMs = 0;
    const camera = new Camera(55, W / H, 0.5, 12000);
    const sky1 = new Float32Array(4);
    let lastCell = null;
    /** One frame's main-thread work but the render; `f0` its start, `making` the tiles made in it (a game's worker's). */
    function frame(eye, look, n, dark = DUSK_DARK) {
        const f0 = performance.now();
        const v = toCell(eye);
        const leaves = selectTiles({ cellSize: L, finestLevel: K, ranges, radius: RADIUS }, { cell: v.cell, x: v.local[0], y: v.local[1], z: v.local[2] }, () => true, bounds);
        const all = new Map();
        for (const t of leaves) for (let k = t.level; k >= 0; k--) { const key = { column: t.column, level: k, i: t.i >> (t.level - k), j: t.j >> (t.level - k) }; all.set(tileName(key), key); }
        const m0 = performance.now();
        for (const [name, key] of all) if (!made.has(name)) made.set(name, makeTile(ground, SEED, stamps, key));
        const making = performance.now() - m0;
        tileMs += making;
        const l0 = performance.now();
        city.update(v.cell, dark);              // the guide's: holds the columns about the cell (laying out one first seen)
        const update = performance.now() - l0;
        layMs += update;
        const cellName = `${v.cell.x},${v.cell.y},${v.cell.z}`, crossed = lastCell !== null && cellName !== lastCell;
        lastCell = cellName;
        let uploads = 0;
        for (const [name] of all) {
            if (resident.has(name)) { resident.set(name, n); continue; }
            if (resident.size >= ATLAS) {
                let victim = null;
                for (const [m, w] of resident) if (!all.has(m) && (!victim || w < victim[1])) victim = [m, w];
                if (!victim) throw new Error(`showcase: the atlas's ${ATLAS} tiles are all wanted`);
                terrain.removeTile(made.get(victim[0]).key); resident.delete(victim[0]);
            }
            terrain.setTile(made.get(name)); resident.set(name, n); uploads++;
        }
        camera.updateView(v.local, look.map((x, i) => x - v.o[i]));
        engine.updateCamera(camera);
        shadows.update(camera);
        terrain.view(v.cell, v.local, { camera });
        sky1[0] = dark;
        engine.updateBatchData(sky, sky1, 1);
        device.queue.writeBuffer(dusk, 0, new Float32Array([dark, 0, 0, 0]));
        return { f0, making, update, crossed, uploads };
    }
    const render = () => engine.render([...city.stages, ...shadows.getPasses(), pass]);

    // the flight: down the avenue at 20–35 m, up among the towers, then out and up over the districts
    const keys = [
        { t: 0, eye: at(0, -900, 20), look: at(0, -600, 32) },
        { t: 14, eye: at(0, -150, 35), look: at(0, 150, 60) },
        { t: 22, eye: at(160, 120, 170), look: at(420, 420, 80) },
        { t: 32, eye: at(900, 700, 460), look: at(0, 0, 0) },
        { t: 42, eye: at(-700, 1100, 760), look: at(0, -200, 0) },
    ];
    const pose = t => {
        let k = 0;
        while (k + 2 < keys.length && t > keys[k + 1].t) k++;
        const a = keys[k], b = keys[k + 1], s0 = Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))), s = s0 * s0 * (3 - 2 * s0);
        const lerp = (p, q) => p.map((x, i) => x + (q[i] - x) * s);
        return { eye: lerp(a.eye, b.eye), look: lerp(a.look, b.look) };
    };
    const views = {
        // a walker's eye, looking up the avenue to the towers (the paving is plain: the layout's beds flatten, not paint)
        avenue: { eye: at(0, -560, 2.5), look: at(0, 0, 110) },
        street: pose(9),
        towers: pose(20),
        among: { eye: at(-180, 60, 95), look: at(260, 380, 150) },
        // from the downtown's south-east, over its lower blocks, toward the sun: the towers against the afterglow
        skyline: { eye: at(1300, -900, 120), look: at(-600, 500, 150) },
        above: pose(30),
        city: pose(42),
    };
    const info = { site, axis: town.axis, line: +line.toFixed(2), setup_ms: Math.round(setup_ms), avenue_ms: Math.round(avenue_ms) };
    return { info, frame, render, pose, views, city, shadows, terrain, sky, duration: keys[keys.length - 1].t,
        tiles: () => ({ made: made.size, resident: resident.size, ms: Math.round(tileMs) }), layMs: () => Math.round(layMs),
        destroy: () => { city.destroy(); terrain.destroy(); shadows.destroy(); dusk.destroy(); } };
}

async function start(canvas) {
    const engine = new NullGraph();
    const init = await engine.init(canvas, { width: W, height: H });
    if (!init.success) throw new Error(init.error);
    const errors = [];
    engine.device.addEventListener('uncapturederror', e => errors.push(String(e.error?.message ?? e.error)));
    const pass = engine.createPass({ name: 'showcase', isMainScreenPass: true, clearValue: { r: FOG[0], g: FOG[1], b: FOG[2], a: 1 } });
    const s = await scene(engine, pass);
    const info = engine.device.adapterInfo ?? {};
    return { engine, pass, s, errors, adapter: [info.vendor, info.architecture].filter(Boolean).join(' ') };
}

const stat = xs => { const s = xs.slice().sort((a, b) => a - b), q = p => s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0;
    return { frames: s.length, mean: +(s.reduce((a, b) => a + b, 0) / (s.length || 1)).toFixed(3), p50: +q(0.5).toFixed(3), p99: +q(0.99).toFixed(3), max: +(s[s.length - 1] ?? 0).toFixed(3) }; };

/** Frame times along the flight: the GPU's by part (the city's three stages, the four cascades, the screen) and the
 *  main thread's, from the frame's start to the render's submit, less the tiles it made (none once the untimed flight
 *  has made them; a game makes them on a worker). The guide's update, within it, is also timed alone: it swaps the
 *  columns, packing the new ones' boxes, when the camera crosses into another cell. The flight is flown once untimed
 *  first, so every tile and column it meets is made. */
export async function measure({ fps = 60, warmup = 120 } = {}) {
    const { engine, pass, s, errors, adapter } = await start(null);
    const profiler = new GPUProfiler(engine.device);
    if (!profiler.supported) throw new Error('showcase: no timestamp-query');
    const frames = Math.round(s.duration * fps);
    for (let n = 0; n < frames; n += 6) { s.frame(s.pose(n / fps).eye, s.pose(n / fps).look, n); s.render(); }
    await engine.device.queue.onSubmittedWorkDone();
    const [cull, scan, scatter] = s.city.stages, cascades = s.shadows.getPasses();
    profiler.track(cull, 'cull'); profiler.track(scan, 'scan'); profiler.track(scatter, 'scatter');
    cascades.forEach((c, k) => profiler.track(c, `cascade ${k}`));
    profiler.track(pass, 'screen');
    // the guide's update, split from outside: setColumn's packing (packBoxes, as setColumn would call it) and the rest
    // of setColumn (the rows written), and removeColumn. The same work as the guide's call, timed in parts.
    // The JS heap around each packing (Chrome's performance.memory, precise with --enable-precise-memory-info): a heap
    // smaller after than before means a collection ran inside it.
    const heap = () => performance.memory?.usedJSHeapSize ?? NaN;
    const draw = s.city.draw, split = { pack: 0, set: 0, setBoxes: 0, remove: 0, shrunk: 0 };
    const setColumn = draw.setColumn.bind(draw), removeColumn = draw.removeColumn.bind(draw);
    draw.setColumn = (c, boxes) => {
        const h0 = heap(), t0 = performance.now(), rows = Array.isArray(boxes) ? packBoxes(boxes, L) : boxes, t1 = performance.now(), h1 = heap();
        const r = setColumn(c, rows);
        split.pack += t1 - t0; split.set += performance.now() - t1; split.setBoxes += boxes.length ?? 0; split.shrunk = Math.max(split.shrunk, h0 - h1);
        return r;
    };
    draw.removeColumn = c => { const t = performance.now(); const r = removeColumn(c); split.remove += performance.now() - t; return r; };
    const G = [], C = [], U = [], parts = new Map(), worst = [], crossings = [];
    for (let n = -warmup; n < frames; n++) {
        const p = s.pose(Math.max(0, n) / fps);
        split.pack = split.set = split.setBoxes = split.remove = split.shrunk = 0;
        const { f0, making, update, crossed, uploads } = s.frame(p.eye, p.look, n + frames);
        profiler.begin();
        s.render();
        const read = new Promise(res => profiler.end(() => {}, t => res(t)));
        const cpu = performance.now() - f0 - making;
        const timings = await read;
        if (n < 0) continue;
        let g = 0;
        for (const x of timings) { g += x.ms ?? 0; if (!parts.has(x.label)) parts.set(x.label, []); parts.get(x.label).push(x.ms ?? 0); }
        G.push(g); C.push(cpu); U.push(update);
        const row = { n, t: +(n / fps).toFixed(2), gpu: +g.toFixed(2), cpu: +cpu.toFixed(2), update: +update.toFixed(2), crossed, uploads, made: +making.toFixed(2),
            pack: +split.pack.toFixed(2), set: +split.set.toFixed(2), setBoxes: split.setBoxes, remove: +split.remove.toFixed(2),
            heapShrunkMB: +(split.shrunk / 2 ** 20).toFixed(1), heapMB: +(heap() / 2 ** 20).toFixed(1) };
        worst.push(row);
        if (crossed) crossings.push(row);
    }
    const worstCpu = worst.slice().sort((a, b) => b.cpu - a.cpu).slice(0, 5);
    worst.sort((a, b) => b.gpu - a.gpu);
    await engine.device.queue.onSubmittedWorkDone();
    const drawn = await s.city.draw.drawn();
    return { cs: 'showcase', adapter, size: [W, H], info: s.info, stats: { ...s.city.draw.stats }, drawn, tiles: s.tiles(), lay_ms: s.layMs(),
        gpu: stat(G), cpu: stat(C), update: stat(U), crossings, worstCpu, parts: Object.fromEntries([...parts].map(([k, xs]) => [k, stat(xs)])), worst: worst.slice(0, 5),
        byTime: Array.from({ length: Math.ceil(s.duration / 2) }, (_, k) => { const xs = G.slice(k * 2 * fps, (k + 1) * 2 * fps); return { t: k * 2, p50: stat(xs).p50, max: stat(xs).max }; }),
        gpuErrors: errors, userAgent: navigator.userAgent };
}

export async function view() {
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    canvas.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh';
    document.body.style.margin = '0';
    document.body.appendChild(canvas);
    const { engine, s, errors, adapter } = await start(canvas);
    let n = 0;
    window.showcase = {
        info: s.info, adapter, errors,
        async show(name, dark = DUSK_DARK) {
            const v = s.views[name] ?? s.pose(Number(name));
            for (let k = 0; k < 3; k++) { s.frame(v.eye, v.look, n++, dark); s.render(); await engine.device.queue.onSubmittedWorkDone(); }
            const st = s.city.draw.stats;
            console.log(`shown ${name} at ${dark}: ${st.columns} columns, ${st.boxes} boxes; ${JSON.stringify(s.tiles())}; laid out in ${s.layMs()} ms so far`);
        },
    };
    console.log(`showcase ready: ${JSON.stringify(s.info)} on ${adapter}`);
}
