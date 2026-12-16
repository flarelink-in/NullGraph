// CS3's page (docs/city-district-design.md §12), bundled by run.mjs: 100,000–300,000 boxes at 1920 × 1080 in Chrome,
// drawn three ways over CS0's ground and flight, each into the same offscreen colour and samplable depth:
//   plain    CS0's batch: 36 vertices from the vertex index, 48-byte rows, no culling but the GPU's
//   frustum  the visibility system's instance tier: 96-byte rows, a unit box mesh, frustum culling on the GPU
//   hiz      the same, with Hi-Z occlusion from the last frame's depth
//   city     null-graph/city/draw (G3, §6.11): 32-byte rows in pages per column, its own frustum culls, the same dusk
//            facade written for it (the box's own frame, as plain); added 2026-12-16 for G3's Results
// The facade is the same arithmetic in both shaders (the visibility one reads world position and normal, so its
// windows are laid out in the world rather than in each box). Rows are relative to the camera's cell and rewritten on a
// rebase: the 48-byte rows through updateBatchData, the 96-byte ones by one writeBuffer (setInstanceCount).
//
// measure({ radius }) posts { stats, runs: [{ path, gpu, cpu, rebase, ... }] }.

import { NullGraph, Camera } from '../../../../dist/index.js';
import * as T from '../../../../dist/terrain.js';
import { TerrainDraw, selectTiles, terrainRanges } from '../../../../dist/terrain-draw.js';
import { GPUProfiler } from '../../../../dist/profiler.js';
import { Primitives, StandardLayout, MegabufferBuilder } from '../../../../dist/geometry.js';
import { VisibilitySystem } from '../../../../dist/visibility.js';
import { CityDraw } from '../../../../dist/city-draw.js';
import { makeCity, stampSource, L } from '../cs0/district.mjs';
import { CAPACITY, FLOATS, FOG, DUSK, TERRAIN, BOXES } from '../cs0/page.mjs';

// 2048 × 1152, not 1920 × 1080: the visibility system's hiZMipCount asks for ceil(log2(1920)) + 1 = 12 mips at 1920,
// one more than WebGPU allows, so Hi-Z fails at 1080p (a bug in null-graph/visibility, found here). Every path renders
// at this size, the same aspect and 14 % more pixels than 1080p.
const Q_ = new URLSearchParams(globalThis.location?.search ?? '');
const W = Number(Q_.get('w') ?? 2048), H = Number(Q_.get('h') ?? 1152), SETTLE = Number(Q_.get('settle') ?? 3);

const FORMAT = 'rgba8unorm', DEPTH = 'depth24plus';

const FACADE = /* wgsl */`${DUSK}
fn h3(a: u32, b: u32, c: u32) -> f32 {
    var h = a * 747796405u + b * 2891336453u + c * 277803737u;
    h = (h ^ (h >> 16u)) * 2246822519u;
    h = h ^ (h >> 13u);
    return f32(h & 0xffffffu) / 16777216.0;
}
@fragment fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
    let nw = normalize(in.worldNormal);
    let p = in.worldPos;
    var wall = vec3f(0.5, 0.47, 0.44);
    var emit = vec3f(0.0);
    var glass = 0.0;
    if (abs(nw.y) < 0.5) {
        let t = normalize(vec3f(-nw.z, 0.0, nw.x));
        let s = dot(p, t);
        let fs = fract(s / 3.2);
        let fy = fract(p.y / 3.5);
        let bay = u32(i32(floor(s / 3.2)) + 1048576);
        let floor_ = u32(i32(floor(p.y / 3.5)) + 4096);
        if ((fs > 0.16) && (fs < 0.84) && (fy > 0.28) && (fy < 0.86)) {
            glass = 1.0;
            let lit = h3(u32(i32(floor(dot(p, nw))) + 1048576), bay, floor_);
            if (lit < 0.32) { emit = mix(vec3f(1.0, 0.74, 0.42), vec3f(0.85, 0.9, 1.0), h3(bay, floor_, 99u)) * (0.9 + 0.8 * lit); }
        }
    } else {
        wall = vec3f(0.17, 0.17, 0.18);
    }
    let lightIn = SUN_COLOUR * max(dot(nw, normalize(SUN)), 0.0) * 0.8 + skyLight(nw);
    let col = mix(wall * lightIn, vec3f(0.07, 0.085, 0.11) + skyLight(reflect(-nw, nw)) * 0.15, glass * 0.85) + emit;
    return vec4f(fogged(col, distance(p, camera.eyePos)), 1.0);   // the visibility shader's name for it
}`;

// the plain path's facade for CityDraw: the same arithmetic on what CityFacadeIn gives (its local, face, style, seed)
const CITY_FACADE = /* wgsl */`${DUSK}
fn cityFacade(f: CityFacadeIn) -> vec3f {
    var normals = array<vec3f, 6>(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, 1.0), vec3f(-1.0, 0.0, 0.0), vec3f(0.0, -1.0, 0.0), vec3f(0.0, 0.0, -1.0));
    let nl = normals[f.face];
    let nw = f.n;
    var walls = array<vec3f, 4>(vec3f(0.50, 0.48, 0.45), vec3f(0.42, 0.24, 0.17), vec3f(0.16, 0.20, 0.26), vec3f(0.66, 0.61, 0.52));
    var wall = walls[f.style % 4u] * (0.85 + 0.3 * cityHash(f.seed, 7u, 3u));
    var emit = vec3f(0.0);
    var glass = 0.0;
    if (abs(nl.y) < 0.5) {
        let s = select(f.local.x, f.local.z, abs(nl.x) > 0.5);
        let bayW = select(3.2, 1.6, f.style == 2u);
        let fs = fract(s / bayW);
        let fy = fract(f.local.y / 3.5);
        let bay = u32(i32(floor(s / bayW)) + 4096);
        let floor_ = u32(floor(f.local.y / 3.5));
        let face = u32(nl.x * 2.0 + nl.z * 3.0 + 5.0);
        let plain = (fs > 0.16) && (fs < 0.84) && (fy > 0.28) && (fy < 0.86);
        let curtain = (fy > 0.12) && (fy < 0.94);
        let win = select(plain, curtain, f.style == 2u);
        if (win) {
            glass = 1.0;
            let lit = cityHash(f.seed + face * 131u, bay, floor_);
            if (lit < 0.32) {
                let warm = mix(vec3f(1.0, 0.74, 0.42), vec3f(0.85, 0.9, 1.0), cityHash(f.seed, bay, floor_ + 99u));
                emit = warm * (0.9 + 0.8 * lit);
            }
        }
    } else {
        wall = vec3f(0.17, 0.17, 0.18) * (0.8 + 0.4 * cityHash(f.seed, 1u, 1u));
    }
    let lightIn = SUN_COLOUR * max(dot(nw, normalize(SUN)), 0.0) * 0.8 + skyLight(nw);
    let col = mix(wall * lightIn, vec3f(0.07, 0.085, 0.11) + skyLight(reflect(-nw, nw)) * 0.15, glass * 0.85) + emit;
    return fogged(col, distance(f.p, camera.eye));
}`;

function toCell(p) {
    const cx = Math.floor(p[0] / L), cy = Math.floor(p[1] / L), cz = Math.floor(p[2] / L);
    return { cell: { x: BigInt(cx), y: BigInt(cy), z: BigInt(cz) }, local: [p[0] - cx * L, p[1] - cy * L, p[2] - cz * L], key: `${cx},${cy},${cz}`, o: [cx * L, cy * L, cz * L] };
}
const tileName = k => `${k.column.x},${k.column.z},${k.level},${k.i},${k.j}`;
const stat = xs => { const s = xs.slice().sort((a, b) => a - b), q = p => s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0;
    return { frames: s.length, mean: +(s.reduce((a, b) => a + b, 0) / (s.length || 1)).toFixed(3), p50: +q(0.5).toFixed(3), p99: +q(0.99).toFixed(3), max: +(s[s.length - 1] ?? 0).toFixed(3) }; };

export async function measure({ radius = 6500, fps = 60, warmup = 120, paths = ['plain', 'frustum', 'hiz'], flight = 1 } = {}) {
    const engine = new NullGraph();
    const init = await engine.init(null, { width: W, height: H });
    if (!init.success) throw new Error(init.error);
    const device = engine.device, errors = [];
    device.addEventListener('uncapturederror', e => errors.push(String(e.error?.message ?? e.error)));
    const info = device.adapterInfo ?? {};

    const t0 = performance.now();
    const city = makeCity({ radius });
    const madeMs = performance.now() - t0;
    const { recipe, seed } = city, K = recipe.finestLevel, source = stampSource(city.stamps), ranges = terrainRanges(K, 48);
    const n = city.boxes.length / FLOATS;

    // the target: colour and a samplable depth, shared by every pass
    const colour = device.createTexture({ size: [W, H], format: FORMAT, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC });
    const depth = device.createTexture({ size: [W, H], format: DEPTH, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    const cv = colour.createView(), dv = depth.createView();
    const ground = engine.createPass({ name: 'ground', isMainScreenPass: false,
        colorAttachments: [{ view: cv, clearValue: { r: FOG[0], g: FOG[1], b: FOG[2], a: 1 }, loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment: { view: dv, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } });
    const boxPass = name => engine.createPass({ name, isMainScreenPass: false,
        colorAttachments: [{ view: cv, loadOp: 'load', storeOp: 'store' }],
        depthStencilAttachment: { view: dv, depthLoadOp: 'load', depthStoreOp: 'store' } });

    const draw = await TerrainDraw.create(engine, ground, { recipe, atlasTiles: CAPACITY, material: { wgsl: TERRAIN }, targetFormat: FORMAT, depthFormat: DEPTH });

    // plain: CS0's batch
    const plainPass = boxPass('plain');
    const plain = engine.createBatch(plainPass, { shaderCode: BOXES, strideFloats: FLOATS, maxInstances: n, vertexCount: 36, depthWriteEnabled: true, depthCompare: 'less', cullMode: 'back', targetFormat: FORMAT, depthFormat: DEPTH, label: 'cs3 plain' });
    const rows48 = new Float32Array(city.boxes.length);

    // frustum and hiz: the visibility system's instance tier, a box of x, z ∈ [−1, 1], y ∈ [−½, ½]
    const cube = Primitives.createCube(StandardLayout, 2, 1, 2);
    const visOf = (hiz, pass) => {
        const mega = new MegabufferBuilder(StandardLayout.strideFloats);
        mega.addMesh('box', cube.vertices, cube.indices);
        const vis = new VisibilitySystem(engine, { maxInstances: n, ...(hiz ? { hiZ: { depthSource: dv, width: W, height: H } } : {}) });
        vis.setGeometry(mega);
        vis.createInstanceDrawBatch(pass, 'box', 0, { vertexLayouts: StandardLayout.getWebGPUDescriptor(), fragmentBody: FACADE, targetFormat: FORMAT });
        vis.setInstanceCount(n);
        return vis;
    };
    const frustumPass = boxPass('frustum'), hizPass = boxPass('hiz');
    const vis = { frustum: visOf(false, frustumPass), hiz: visOf(true, hizPass) };
    const rows96 = new Float32Array(n * 24), u96 = new Uint32Array(rows96.buffer);

    // city: CS0's rows as Box records in their owner columns' frames, set once (untimed); a rebase is view(cell). A draw
    // holds 256 columns at most: past that (281 at 9,000 m), the columns sorted by x are split between draws in one pass
    const cityDraws = [];
    let cityPass = null, cityColumns = 0, citySetMs = 0;
    if (paths.includes('city')) {
        const byColumn = new Map();
        for (let k = 0; k < n; k++) {
            const b = k * FLOATS, B = city.boxes, cx = Math.floor(B[b] / L), cz = Math.floor(B[b + 2] / L), name = `${cx},${cz}`;
            if (!byColumn.has(name)) byColumn.set(name, { column: { x: BigInt(cx), z: BigInt(cz) }, boxes: [] });
            byColumn.get(name).boxes.push({ key: { district: { i: 0n, j: 0n }, n: k, l: 0, side: 0, s: 0, part: B[b + 10] }, x: B[b] - cx * L, y: B[b + 1], z: B[b + 2] - cz * L,
                half: [B[b + 3], B[b + 5], B[b + 4] / 2], axis: [B[b + 6], B[b + 7]], style: B[b + 8], seed: B[b + 9] });
        }
        const list = [...byColumn.values()].sort((a, b) => Number(a.column.x - b.column.x) || Number(a.column.z - b.column.z));
        const groups = Math.ceil(list.length / 256), per = Math.ceil(list.length / groups);
        cityColumns = list.length;
        cityPass = boxPass('city');
        for (let g = 0; g < groups; g++) {
            const part = list.slice(g * per, (g + 1) * per), pages = part.reduce((a, c) => a + Math.ceil(c.boxes.length / 256), 0);
            const d = await CityDraw.create(engine, cityPass, { cellSize: L, maxBoxes: pages * 256, maxColumns: part.length, facade: { wgsl: CITY_FACADE }, targetFormat: FORMAT, depthFormat: DEPTH });
            const s0 = performance.now();
            for (const c of part) d.setColumn(c.column, c.boxes);
            citySetMs += performance.now() - s0;
            cityDraws.push(d);
        }
    }

    let cellKey = null, rebaseMs = [];
    const rebase = (o, path) => {
        const r0 = performance.now();
        if (path === 'city') {
            for (const d of cityDraws) d.view({ x: BigInt(Math.round(o[0] / L)), y: BigInt(Math.round(o[1] / L)), z: BigInt(Math.round(o[2] / L)) });
        } else if (path === 'plain') {
            for (let b = 0; b < city.boxes.length; b += FLOATS) {
                rows48.set(city.boxes.subarray(b, b + FLOATS), b);
                rows48[b] = city.boxes[b] - o[0]; rows48[b + 1] = city.boxes[b + 1] - o[1]; rows48[b + 2] = city.boxes[b + 2] - o[2];
            }
            engine.updateBatchData(plain, rows48, n);
        } else {
            for (let k = 0; k < n; k++) {
                const b = k * FLOATS, r = k * 24, B = city.boxes;
                const hu = B[b + 3], hh = B[b + 4], hv = B[b + 5], ax = B[b + 6], az = B[b + 7];
                // column-major: x axis → the box's axis · hu; y → up · height; z → across · hv; translation: the base's middle, raised by half
                rows96[r] = ax * hu; rows96[r + 1] = 0; rows96[r + 2] = az * hu; rows96[r + 3] = 0;
                rows96[r + 4] = 0; rows96[r + 5] = hh; rows96[r + 6] = 0; rows96[r + 7] = 0;
                rows96[r + 8] = -az * hv; rows96[r + 9] = 0; rows96[r + 10] = ax * hv; rows96[r + 11] = 0;
                rows96[r + 12] = B[b] - o[0]; rows96[r + 13] = B[b + 1] + hh / 2 - o[1]; rows96[r + 14] = B[b + 2] - o[2]; rows96[r + 15] = 1;
                rows96[r + 16] = 0; rows96[r + 17] = 0; rows96[r + 18] = 0; rows96[r + 19] = 1.5;
                u96[r + 20] = 0; u96[r + 21] = 0xffffffff; u96[r + 22] = 0; u96[r + 23] = 0;
            }
            device.queue.writeBuffer(vis[path].instanceBuffer, 0, rows96);
        }
        rebaseMs.push(performance.now() - r0);
    };

    // tiles, as CS0
    const boundsOf = new Map();
    const bounds = c => { const k = `${c.x},${c.z}`; let b = boundsOf.get(k); if (!b) { b = T.columnBounds(recipe, source, c); boundsOf.set(k, b); } return b; };
    const height = (x, z) => { const cx = Math.floor(x / L), cz = Math.floor(z / L); return T.sampleHeight(recipe, seed, source, { x: BigInt(cx), z: BigInt(cz) }, x - cx * L, z - cz * L); };
    const made = new Map(), resident = new Map();
    let tileMs = 0;
    const camera = new Camera(60, W / H, 0.5, 9000);
    function frame(eye, target, f, path) {
        const v = toCell(eye);
        const leaves = selectTiles({ cellSize: L, finestLevel: K, ranges, radius: 4 }, { cell: v.cell, x: v.local[0], y: v.local[1], z: v.local[2] }, () => true, bounds);
        const all = new Map();
        for (const t of leaves) for (let k = t.level; k >= 0; k--) { const key = { column: t.column, level: k, i: t.i >> (t.level - k), j: t.j >> (t.level - k) }; all.set(tileName(key), key); }
        const m0 = performance.now();
        for (const [name, key] of all) if (!made.has(name)) made.set(name, T.makeTile(recipe, seed, source, key));
        tileMs += performance.now() - m0;
        const c0 = performance.now();
        if (v.key !== cellKey) { rebase(v.o, path); cellKey = v.key; }
        for (const [name] of all) {
            if (resident.has(name)) { resident.set(name, f); continue; }
            if (resident.size >= CAPACITY) {
                let victim = null;
                for (const [m, w] of resident) if (!all.has(m) && (!victim || w < victim[1])) victim = [m, w];
                if (!victim) throw new Error(`CS3: the atlas's ${CAPACITY} tiles are all wanted`);
                draw.removeTile(made.get(victim[0]).key); resident.delete(victim[0]);
            }
            draw.setTile(made.get(name)); resident.set(name, f);
        }
        draw.view(v.cell, v.local);
        camera.updateView(v.local, [target[0] - v.o[0], target[1] - v.o[1], target[2] - v.o[2]]);
        engine.updateCamera(camera);
        return c0;
    }

    // CS0's flight
    const mid = city.districts.find(d => d.i === 0 && d.j === 0), [ax, az] = mid.axis, [ex, ez] = [-az, ax];
    const v0 = mid.lines.B.reduce((best, b) => Math.abs(b) < Math.abs(best) ? b : best, Infinity);
    const at = (u, v, up) => { v += v0; const x = mid.site[0] + ax * u + ex * v, z = mid.site[1] + az * u + ez * v; return [x, height(x, z) + up, z]; };
    const keys = [
        { t: 0, eye: at(-700, 0, 25), look: at(-500, 0, 40) },
        { t: 14, eye: at(100, 0, 35), look: at(300, 0, 60) },
        { t: 22, eye: at(400, 120, 180), look: at(700, 300, 60) },
        { t: 32, eye: at(900, 700, 450), look: at(0, 0, 0) },
        { t: 42, eye: at(-600, 900, 700), look: at(0, -200, 0) },
    ].map(k => ({ ...k, t: k.t * flight }));
    const duration = keys[keys.length - 1].t;
    const pose = t => {
        let k = 0;
        while (k + 2 < keys.length && t > keys[k + 1].t) k++;
        const a = keys[k], b = keys[k + 1], s0 = Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))), s = s0 * s0 * (3 - 2 * s0);
        const lerp = (p, q) => p.map((x, i) => x + (q[i] - x) * s);
        return { eye: lerp(a.eye, b.eye), look: lerp(a.look, b.look) };
    };

    // the colour target, read back: its mean, and the share of pixels that differ from the plain path's by more than 8
    let reference = null;
    async function readBack() {
        const bpr = Math.ceil(W * 4 / 256) * 256, buf = device.createBuffer({ size: bpr * H, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        const enc = device.createCommandEncoder();
        enc.copyTextureToBuffer({ texture: colour }, { buffer: buf, bytesPerRow: bpr }, [W, H]);
        device.queue.submit([enc.finish()]);
        await buf.mapAsync(GPUMapMode.READ);
        const src = new Uint8Array(buf.getMappedRange()), px = new Uint8Array(W * H * 4);
        for (let y = 0; y < H; y++) px.set(src.subarray(y * bpr, y * bpr + W * 4), y * W * 4);
        buf.unmap(); buf.destroy();
        let sum = 0, differ = 0;
        for (let k = 0; k < px.length; k += 4) {
            sum += px[k] + px[k + 1] + px[k + 2];
            if (reference && Math.max(Math.abs(px[k] - reference[k]), Math.abs(px[k + 1] - reference[k + 1]), Math.abs(px[k + 2] - reference[k + 2])) > 8) differ++;
        }
        if (!reference) reference = px;
        // half size, RGBA, base64: run.mjs writes it as a PNG
        const w2 = W >> 1, h2 = H >> 1, small = new Uint8Array(w2 * h2 * 4);
        for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) small.set(px.subarray(((2 * y) * W + 2 * x) * 4, ((2 * y) * W + 2 * x) * 4 + 4), (y * w2 + x) * 4);
        let bin = '';
        for (let k = 0; k < small.length; k += 32768) bin += String.fromCharCode(...small.subarray(k, k + 32768));
        return { width: w2, height: h2, rgba: btoa(bin), mean: +(sum / (W * H * 3)).toFixed(2), differFromPlain: +(differ / (W * H)).toFixed(4) };
    }

    const profiler = new GPUProfiler(device);
    if (!profiler.supported) throw new Error('CS3: no timestamp-query');
    // every tile of the flight made first, untimed: making them during the first timed run idled the GPU for seconds
    // and its clocks fell (CS3's first tries: the first path ran 3–6 times slower than the same path run second)
    for (let f = 0; f <= Math.round(duration * fps); f += 10) { const p = pose(f / fps); frame(p.eye, p.look, -1, paths[0]); }
    { const p = pose(22 * flight); frame(p.eye, p.look, -1, paths[0]); }
    // each path twice, in turn; the second round is kept (clocks settle over the first)
    const runs = [], kept = new Map();
    for (const [round, path] of [...paths.map(p => [0, p]), ...paths.map(p => [1, p])]) {
        const boxes = path === 'plain' ? plainPass : path === 'frustum' ? frustumPass : path === 'city' ? cityPass : hizPass;
        const stages = path === 'plain' ? [] : path === 'city' ? cityDraws.flatMap(d => [...d.stages]) : vis[path].getComputeStages();
        profiler.track(ground, 'ground'); profiler.track(boxes, 'boxes');
        stages.forEach((s, k) => profiler.track(s, `stage ${k}`));
        cellKey = null; rebaseMs = [];
        const G = [], C = [], B = [], S = [], frames = Math.round(duration * fps);
        for (let f = -warmup; f < frames; f++) {
            const p = pose(Math.max(0, f) / fps);
            const c0 = frame(p.eye, p.look, f, path);
            if (path !== 'plain' && path !== 'city') vis[path].upload();
            profiler.begin();
            engine.render(path === 'plain' ? [ground, boxes] : [...stages, ground, boxes]);
            const read = new Promise(res => profiler.end(() => {}, t => res(t)));
            const cpu = performance.now() - c0;
            const timings = await read;
            if (f < 0) continue;
            const ms = timings.map(x => x.ms ?? 0);
            G.push(ms.reduce((a, b) => a + b, 0)); C.push(cpu);
            B.push(ms[1]); S.push(ms.slice(2).reduce((a, b) => a + b, 0));
        }
        profiler.untrack(ground); profiler.untrack(boxes); for (const s of stages) profiler.untrack(s);
        if (round === 0) continue;
        // the picture check: one view over the towers, three frames (Hi-Z reads the last one's depth), read back
        const look = pose(22 * flight);
        for (let k = 0; k < SETTLE; k++) { frame(look.eye, look.look, 1e6 + k, path); if (path !== 'plain' && path !== 'city') vis[path].upload(); engine.render(path === 'plain' ? [ground, boxes] : [...stages, ground, boxes]); }
        const picture = await readBack();
        runs.push({ path, picture, rowBytes: path === 'plain' ? FLOATS * 4 : path === 'city' ? 32 : 96, ...(path === 'city' ? { columns: cityColumns, draws: cityDraws.length, setMs: Math.round(citySetMs), drawn: (await Promise.all(cityDraws.map(d => d.drawn()))).reduce((a, d) => a + d.color, 0), pages: cityDraws.reduce((a, d) => a + d.stats.pages, 0) } : {}), gpu: stat(G), boxesPass: stat(B), culls: stat(S), cpu: stat(C), rebase: stat(rebaseMs),
            byTime: Array.from({ length: Math.ceil(duration / 2) }, (_, k) => ({ t: k * 2, p50: stat(G.slice(k * 2 * fps, (k + 1) * 2 * fps)).p50 })) });
    }
    await device.queue.onSubmittedWorkDone();
    return { cs: 'CS3', adapter: [info.vendor, info.architecture].filter(Boolean).join(' '), radius, boxes: n, stats: city.stats, madeMs: Math.round(madeMs), tiles: { made: made.size, ms: Math.round(tileMs) }, runs, gpuErrors: errors };
}
