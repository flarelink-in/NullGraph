// CS0's page (docs/city-district-design.md §12), bundled by run.mjs: a city of districts on the ground, flown through
// at 1920 × 1080 in Chrome.
//
// The ground is TerrainDraw over the city's stamps (terraces, streets' beds, paint). The buildings are one batch of
// instanced boxes: 36 vertices from the vertex index, a 48-byte row a box (12 floats, relative to the camera's cell,
// rewritten on a rebase), the facade made in the fragment shader (bays, floors, lit windows at dusk). No culling but
// the GPU's: CS3 measures culling. No shadows.
//
// Two modes:
//   measure  frame times along the flight, the city and the ground alone; posts JSON to /result (run.mjs measure)
//   view     a canvas; window.cs0.show(name) draws a named view and logs "shown <name>" (run.mjs shots)
// Tiles are made in the page, outside the timed region, as EG5 did.

import { NullGraph, Camera } from '../../../../dist/index.js';
import * as T from '../../../../dist/terrain.js';
import { TerrainDraw, selectTiles, terrainRanges } from '../../../../dist/terrain-draw.js';
import { GPUProfiler } from '../../../../dist/profiler.js';
import { makeCity, stampSource, L } from './district.mjs';

export const W = 1920, H = 1080, CAPACITY = 256, FLOATS = 12;
export const FOG = [0.43, 0.42, 0.52], FOG_DENSITY = 0.00042;

const CAMERA = /* wgsl */`struct Camera { viewProj: mat4x4f, view: mat4x4f, proj: mat4x4f, invViewProj: mat4x4f, invView: mat4x4f,
    invProj: mat4x4f, eye: vec3f, time: f32, near: f32, far: f32, fovRads: f32, aspect: f32, _padEnd: vec4f };`;

export const DUSK = /* wgsl */`
const SUN = vec3f(-0.78, 0.28, -0.56);
const SUN_COLOUR = vec3f(1.0, 0.62, 0.38);
const FOG = vec3f(${FOG.join(', ')});
fn skyLight(n: vec3f) -> vec3f { return mix(vec3f(0.10, 0.10, 0.13), vec3f(0.30, 0.33, 0.48), 0.5 + 0.5 * n.y); }
fn fogged(c: vec3f, d: f32) -> vec3f { return mix(FOG, c, exp(-d * ${FOG_DENSITY})); }
`;

export const TERRAIN = /* wgsl */`${DUSK}
fn terrainColor(p: vec3f, n: vec3f, w: vec4f) -> vec3f {
    let base = vec3f(0.22, 0.30, 0.15) * w.x + vec3f(0.34, 0.32, 0.30) * w.y + vec3f(0.13, 0.13, 0.14) * w.z + vec3f(0.30, 0.29, 0.28) * w.w;
    let lit = max(dot(n, normalize(SUN)), 0.0);
    return fogged(base * (SUN_COLOUR * lit * 0.8 + skyLight(n)), distance(p, camera.eye));
}`;

export const BOXES = /* wgsl */`${CAMERA}
@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var<storage, read> ecs: array<f32>;
${DUSK}
struct Out {
    @builtin(position) pos: vec4f,
    @location(0) world: vec3f,      // relative to the camera's cell
    @location(1) local: vec3f,      // metres in the box: along its axis, up from its base, across
    @location(2) normal: vec3f,     // in the box's frame
    @location(3) @interpolate(flat) style: u32,
    @location(4) @interpolate(flat) seed: u32,
    @location(5) @interpolate(flat) axis: vec2f,
};

fn corner(v: u32) -> array<vec3f, 2> {
    let face = v / 6u;
    let k = v % 6u;
    var ab = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(1, 1), vec2f(-1, -1), vec2f(1, 1), vec2f(-1, 1));
    var e = vec3f(0.0);
    let axis = face % 3u;
    if (axis == 0u) { e = vec3f(1, 0, 0); } else if (axis == 1u) { e = vec3f(0, 1, 0); } else { e = vec3f(0, 0, 1); }
    var s = e.zxy;
    var t = e.yzx;
    var n = e;
    if (face >= 3u) { n = -e; s = e.yzx; t = e.zxy; }
    let q = n + s * ab[k].x + t * ab[k].y;
    return array<vec3f, 2>(q, n);
}

@vertex fn vs_main(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Out {
    let b = i * ${FLOATS}u;
    let c = vec3f(ecs[b], ecs[b + 1u], ecs[b + 2u]);
    let half = vec3f(ecs[b + 3u], ecs[b + 4u], ecs[b + 5u]);    // along, height (full), across
    let ax = vec2f(ecs[b + 6u], ecs[b + 7u]);
    let qn = corner(v);
    let q = qn[0];
    let local = vec3f(q.x * half.x, (q.y * 0.5 + 0.5) * half.y, q.z * half.z);
    let u = vec3f(ax.x, 0.0, ax.y);
    let w = vec3f(-ax.y, 0.0, ax.x);
    let p = c + u * local.x + vec3f(0.0, local.y, 0.0) + w * local.z;
    var o: Out;
    o.pos = camera.viewProj * vec4f(p, 1.0);
    o.world = p;
    o.local = local;
    o.normal = qn[1];
    o.style = u32(ecs[b + 8u]);
    o.seed = u32(ecs[b + 9u]);
    o.axis = ax;
    return o;
}

fn h3(a: u32, b: u32, c: u32) -> f32 {
    var h = a * 747796405u + b * 2891336453u + c * 277803737u;
    h = (h ^ (h >> 16u)) * 2246822519u;
    h = h ^ (h >> 13u);
    return f32(h & 0xffffffu) / 16777216.0;
}

@fragment fn fs_main(o: Out) -> @location(0) vec4f {
    let nl = o.normal;
    let nw = normalize(vec3f(o.axis.x * nl.x - o.axis.y * nl.z, nl.y, o.axis.y * nl.x + o.axis.x * nl.z));
    var walls = array<vec3f, 4>(vec3f(0.50, 0.48, 0.45), vec3f(0.42, 0.24, 0.17), vec3f(0.16, 0.20, 0.26), vec3f(0.66, 0.61, 0.52));
    var wall = walls[o.style % 4u] * (0.85 + 0.3 * h3(o.seed, 7u, 3u));
    var emit = vec3f(0.0);
    var glass = 0.0;
    if (abs(nl.y) < 0.5) {
        let s = select(o.local.x, o.local.z, abs(nl.x) > 0.5);
        let bayW = select(3.2, 1.6, o.style == 2u);
        let fs = fract(s / bayW);
        let fy = fract(o.local.y / 3.5);
        let bay = u32(i32(floor(s / bayW)) + 4096);
        let floor_ = u32(floor(o.local.y / 3.5));
        let face = u32(nl.x * 2.0 + nl.z * 3.0 + 5.0);
        let plain = (fs > 0.16) && (fs < 0.84) && (fy > 0.28) && (fy < 0.86);
        let curtain = (fy > 0.12) && (fy < 0.94);
        let win = select(plain, curtain, o.style == 2u);
        if (win) {
            glass = 1.0;
            let lit = h3(o.seed + face * 131u, bay, floor_);
            if (lit < 0.32) {
                let warm = mix(vec3f(1.0, 0.74, 0.42), vec3f(0.85, 0.9, 1.0), h3(o.seed, bay, floor_ + 99u));
                emit = warm * (0.9 + 0.8 * lit);
            }
        }
    } else {
        wall = vec3f(0.17, 0.17, 0.18) * (0.8 + 0.4 * h3(o.seed, 1u, 1u));
    }
    let lightIn = SUN_COLOUR * max(dot(nw, normalize(SUN)), 0.0) * 0.8 + skyLight(nw);
    var col = mix(wall * lightIn, vec3f(0.07, 0.085, 0.11) + skyLight(reflect(-nw, nw)) * 0.15, glass * 0.85) + emit;
    return vec4f(fogged(col, distance(o.world, camera.eye)), 1.0);
}`;

// ---------------------------------------------------------------------------------------------------------------

function toCell(p) {
    const cx = Math.floor(p[0] / L), cy = Math.floor(p[1] / L), cz = Math.floor(p[2] / L);
    return { cell: { x: BigInt(cx), y: BigInt(cy), z: BigInt(cz) }, local: [p[0] - cx * L, p[1] - cy * L, p[2] - cz * L], key: `${cx},${cy},${cz}`, o: [cx * L, cy * L, cz * L] };
}
const tileName = k => `${k.column.x},${k.column.z},${k.level},${k.i},${k.j}`;

/** The scene: the city, its draw and its flight. */
async function scene(engine, screen) {
    const t0 = performance.now();
    const city = makeCity();
    const made_ms = performance.now() - t0;
    const { recipe, seed } = city, K = recipe.finestLevel, source = stampSource(city.stamps), ranges = terrainRanges(K, 48);
    const boundsOf = new Map();
    const bounds = c => { const k = `${c.x},${c.z}`; let b = boundsOf.get(k); if (!b) { b = T.columnBounds(recipe, source, c); boundsOf.set(k, b); } return b; };
    const height = (x, z) => { const cx = Math.floor(x / L), cz = Math.floor(z / L); return T.sampleHeight(recipe, seed, source, { x: BigInt(cx), z: BigInt(cz) }, x - cx * L, z - cz * L); };

    const draw = await TerrainDraw.create(engine, screen, { recipe, atlasTiles: CAPACITY, material: { wgsl: TERRAIN } });
    const n = city.boxes.length / FLOATS;
    const batch = engine.createBatch(screen, { shaderCode: BOXES, strideFloats: FLOATS, maxInstances: n, vertexCount: 36, depthWriteEnabled: true, depthCompare: 'less', cullMode: 'back', label: 'cs0 boxes' });
    const rows = new Float32Array(city.boxes.length);
    let cellKey = null;
    const rebase = o => {
        for (let b = 0; b < city.boxes.length; b += FLOATS) {
            rows.set(city.boxes.subarray(b, b + FLOATS), b);
            rows[b] = city.boxes[b] - o[0]; rows[b + 1] = city.boxes[b + 1] - o[1]; rows[b + 2] = city.boxes[b + 2] - o[2];
        }
        engine.updateBatchData(batch, rows, n);
    };

    // tiles: the full-detail cover, made when first wanted (untimed), uploaded with eviction (timed)
    const made = new Map(), resident = new Map();
    let tileMs = 0;
    const camera = new Camera(60, W / H, 0.5, 9000);
    function frame(eye, target, f) {
        const v = toCell(eye);
        const leaves = selectTiles({ cellSize: L, finestLevel: K, ranges, radius: 4 }, { cell: v.cell, x: v.local[0], y: v.local[1], z: v.local[2] }, () => true, bounds);
        const all = new Map();
        for (const t of leaves) for (let k = t.level; k >= 0; k--) { const key = { column: t.column, level: k, i: t.i >> (t.level - k), j: t.j >> (t.level - k) }; all.set(tileName(key), key); }
        const m0 = performance.now();
        for (const [name, key] of all) if (!made.has(name)) made.set(name, T.makeTile(recipe, seed, source, key));
        tileMs += performance.now() - m0;
        const c0 = performance.now();
        let uploads = 0;
        if (v.key !== cellKey) { rebase(v.o); cellKey = v.key; }
        for (const [name] of all) {
            if (resident.has(name)) { resident.set(name, f); continue; }
            if (resident.size >= CAPACITY) {
                let victim = null;
                for (const [m, w] of resident) if (!all.has(m) && (!victim || w < victim[1])) victim = [m, w];
                if (!victim) throw new Error(`CS0: the atlas's ${CAPACITY} tiles are all wanted`);
                draw.removeTile(made.get(victim[0]).key); resident.delete(victim[0]);
            }
            draw.setTile(made.get(name)); resident.set(name, f); uploads++;
        }
        draw.view(v.cell, v.local);
        camera.updateView(v.local, [target[0] - v.o[0], target[1] - v.o[1], target[2] - v.o[2]]);
        engine.updateCamera(camera);
        return { c0, uploads };
    }

    // the flight: down an avenue of the middle district at 30 m, up over the towers, then out over the border
    const mid = city.districts.find(d => d.i === 0 && d.j === 0), [ax, az] = mid.axis, [ex, ez] = [-az, ax];
    // v0: the street line nearest the site, so the flight runs down a street (along u, between blocks)
    const v0 = mid.lines.B.reduce((best, b) => Math.abs(b) < Math.abs(best) ? b : best, Infinity);
    const at = (u, v, up) => { v += v0; const x = mid.site[0] + ax * u + ex * v, z = mid.site[1] + az * u + ez * v; return [x, height(x, z) + up, z]; };
    const keys = [
        { t: 0, eye: at(-700, 0, 25), look: at(-500, 0, 40) },
        { t: 14, eye: at(100, 0, 35), look: at(300, 0, 60) },
        { t: 22, eye: at(400, 120, 180), look: at(700, 300, 60) },
        { t: 32, eye: at(900, 700, 450), look: at(0, 0, 0) },
        { t: 42, eye: at(-600, 900, 700), look: at(0, -200, 0) },
    ];
    const pose = t => {
        let k = 0;
        while (k + 2 < keys.length && t > keys[k + 1].t) k++;
        const a = keys[k], b = keys[k + 1], s0 = Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))), s = s0 * s0 * (3 - 2 * s0);
        const lerp = (p, q) => p.map((x, i) => x + (q[i] - x) * s);
        return { eye: lerp(a.eye, b.eye), look: lerp(a.look, b.look) };
    };
    const views = {
        avenue: { eye: at(-350, 0, 2), look: at(0, 0, 18) },
        street: pose(8),
        towers: pose(20),
        above: pose(30),
        city: pose(42),
        border: (() => { const v = at(0, -600, 260); return { eye: v, look: at(0, -1300, 0) }; })(),
    };
    return { city, made_ms, batch, n, frame, pose, views, duration: keys[keys.length - 1].t, destroy: () => { draw.destroy(); engine.clearBatch?.(screen, batch); }, tiles: () => ({ made: made.size, ms: tileMs }) };
}

async function start(canvas) {
    const engine = new NullGraph();
    const init = await engine.init(canvas, { width: W, height: H });
    if (!init.success) throw new Error(init.error);
    const errors = [];
    engine.device.addEventListener('uncapturederror', e => errors.push(String(e.error?.message ?? e.error)));
    const screen = engine.createPass({ name: 'cs0', isMainScreenPass: true, clearValue: { r: FOG[0], g: FOG[1], b: FOG[2], a: 1 } });
    const s = await scene(engine, screen);
    const info = engine.device.adapterInfo ?? {};
    return { engine, screen, s, errors, adapter: [info.vendor, info.architecture].filter(Boolean).join(' ') };
}

const stat = xs => { const s = xs.slice().sort((a, b) => a - b), q = p => s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0;
    return { frames: s.length, mean: +(s.reduce((a, b) => a + b, 0) / (s.length || 1)).toFixed(3), p50: +q(0.5).toFixed(3), p99: +q(0.99).toFixed(3), max: +(s[s.length - 1] ?? 0).toFixed(3) }; };

export async function measure({ fps = 60, warmup = 120 } = {}) {
    const { engine, screen, s, errors, adapter } = await start(null);
    const profiler = new GPUProfiler(engine.device);
    if (!profiler.supported) throw new Error('CS0: no timestamp-query');
    profiler.track(screen, 'cs0');
    const runs = [];
    for (const which of ['city', 'ground']) {
        s.batch.currentInstanceCount = which === 'city' ? s.n : 0;
        const G = [], C = [], frames = Math.round(s.duration * fps);
        const worst = [];
        for (let f = -warmup; f < frames; f++) {
            const p = s.pose(Math.max(0, f) / fps);
            const { c0, uploads } = s.frame(p.eye, p.look, f);
            if (which === 'ground') s.batch.currentInstanceCount = 0;
            profiler.begin();
            engine.render([screen]);
            const read = new Promise(res => profiler.end(() => {}, t => res(t)));
            const cpu = performance.now() - c0;
            const timings = await read;
            if (f < 0) continue;
            const g = timings.reduce((a, x) => a + (x.ms ?? 0), 0);
            G.push(g); C.push(cpu);
            worst.push({ f, t: +(f / fps).toFixed(2), gpu: +g.toFixed(2), cpu: +cpu.toFixed(2), uploads });
        }
        worst.sort((a, b) => b.gpu - a.gpu);
        runs.push({ run: which, boxes: which === 'city' ? s.n : 0, gpu: stat(G), cpu: stat(C), worst: worst.slice(0, 5),
            byTime: Array.from({ length: Math.ceil(s.duration / 2) }, (_, k) => { const xs = G.slice(k * 2 * fps, (k + 1) * 2 * fps); return { t: k * 2, p50: stat(xs).p50, max: stat(xs).max }; }) });
    }
    await engine.device.queue.onSubmittedWorkDone();
    return { cs: 'CS0', adapter, size: [W, H], stats: s.city.stats, made_ms: +s.made_ms.toFixed(1), tiles: s.tiles(), runs, gpuErrors: errors, userAgent: navigator.userAgent };
}

export async function view() {
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    canvas.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh';
    document.body.style.margin = '0';
    document.body.appendChild(canvas);
    const { engine, screen, s, errors, adapter } = await start(canvas);
    let f = 0;
    window.cs0 = {
        stats: s.city.stats, adapter, errors,
        async show(name) {
            const v = s.views[name] ?? s.pose(Number(name));
            for (let k = 0; k < 3; k++) { s.frame(v.eye, v.look, f++); engine.render([screen]); await engine.device.queue.onSubmittedWorkDone(); }
            console.log(`shown ${name}`);
        },
    };
    console.log(`CS0 ready: ${JSON.stringify(s.city.stats)} on ${adapter}`);
}
