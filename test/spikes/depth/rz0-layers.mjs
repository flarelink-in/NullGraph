// RZ0 (docs/reversed-depth-design.md, Results): Axion's AX-35, layers a few millimetres apart fighting under a
// near plane of 0.2 m kilometres from the origin, reproduced through null-graph's own Camera and render loop, and the
// reversed depth set up by hand on the same engine: before any library change.
//
// Axion's G1 (its docs/depth-and-motion-design.md §3.1) measured the same scene in raw WebGPU. Here every draw goes
// through 1.3.5's dist/: `Camera` (gl-matrix perspectiveZO, Float32Array matrices), `engine.updateCamera`, `createPass`,
// `createBatch` and `render`. Two depth targets each way:
//   main     the main-screen pass: the engine's depth texture, depth24plus (the only format 1.3.5 allows there)
//   own32    a pass of the spike's own, with a depth32float attachment and `depthFormat: 'depth32float'` batches
// and two ways:
//   standard today's: the camera as made, cleared to 1, `less`
//   reversed by hand: the camera's proj[10] and proj[14] rewritten (depth 1 at the near plane, 0 at the far), viewProj
//            and the inverses made again, cleared to 0, `greater`. The design's §5 does this in the library.
//
// A board (id 1) and seven layers in front of it (ids 2–8), 0.5 to 6 mm off, at (2070.37, 11.83, 3039.61) m from the
// origin, as Nekobin's first station stands from its cell's corner. Seen from 3, 12, 30 and 100 m, square on and at 45°
// and 70°, six eyes a case a few centimetres apart (seeded), at near planes of 0.05, 0.2 and 0.5 m; far 8,000 m. Counted:
// of each layer's own pixels (a mask drawn without depth), the share the board wins.
//
//   npm run build:lib            (or use the dist/ already built: only core is read)
//   NG_DAWN_FLAGS=adapter=AMD node test/gpu/run-harness.mjs test/spikes/depth/rz0-layers.mjs __RZ0__
//   NG_DAWN_FLAGS=adapter=NVIDIA …
//   NG_RZ0_JSON=<file>           also write every row as JSON
//
// A measurement, not a suite: nothing runs it in CI. The design's Results quote its output.

import { mat4 } from 'gl-matrix';
import { NullGraph, Camera, CAMERA_WGSL, CAMERA_LAYOUT } from '../../../dist/index.js';
import { harnessEnv } from '../../gpu/harness-env.mjs';

const { log, check, fatal, finish } = harnessEnv('__RZ0__');
const env = globalThis.process?.env ?? {};

const SIZE = 512;
const SEPS_MM = [0.5, 1, 1.2, 2, 3, 4, 6];
const NEARS = [0.05, 0.2, 0.5];
const DISTS = [3, 12, 30, 100];
const ANGLES = [0, 45, 70];
const JITTERS = 6;
const FAR = 8000;
const FOV_DEG = 60;
const BOARD = [2070.37, 11.83, 3039.61];

const engine = new NullGraph();
const init = await engine.init(null, { width: SIZE, height: SIZE, format: 'rgba8unorm' });
if (!init.success) { fatal(init.error); throw new Error(init.error); }
const device = engine.device;

/** A seeded random in [0, 1), as G1's: the jitters are the same every run. */
function random(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** The quads of one case, as G1's: the board, then the layers, two triangles each, 3 f32 and a u32 a vertex. */
function quads(scale) {
    const out = [];
    const push = (cx, cy, z, w, h, id) => {
        const c = [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]];
        for (const [x, y] of c) out.push({ p: [x, y, z], id });
    };
    const [bx, by, bz] = BOARD;
    push(bx, by, bz, 8 * scale, 4 * scale, 1);
    const step = (8 * scale) / 7;
    SEPS_MM.forEach((mm, i) => push(bx + (i - 3) * step, by, bz + mm / 1000, step * 0.8, 2.5 * scale, i + 2));
    const data = new ArrayBuffer(out.length * 16);
    const f = new Float32Array(data), u = new Uint32Array(data);
    out.forEach((v, k) => { for (let a = 0; a < 3; a++) f[k * 4 + a] = v.p[a]; u[k * 4 + 3] = v.id; });
    return { data, count: out.length };
}

const COUNT = 6 * (1 + SEPS_MM.length);
const vbo = device.createBuffer({ label: 'RZ0 quads', size: COUNT * 16, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
const ibo = device.createBuffer({ label: 'RZ0 indices', size: Math.ceil(COUNT * 2 / 4) * 4, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
const indices = new Uint16Array(Math.ceil(COUNT / 2) * 2);
for (let i = 0; i < COUNT; i++) indices[i] = i;
device.queue.writeBuffer(ibo, 0, indices);

const SHADER = /* wgsl */ `
${CAMERA_WGSL}
@group(0) @binding(0) var<uniform> camera: Camera;
struct O { @builtin(position) p: vec4f, @location(0) @interpolate(flat) id: u32 };
@vertex fn vs_main(@location(0) pos: vec3f, @location(1) id: u32) -> O {
    var o: O;
    o.p = camera.viewProj * vec4f(pos, 1.0);
    o.id = id;
    return o;
}
@fragment fn fs_main(i: O) -> @location(0) vec4f { return vec4f(f32(i.id) / 255.0, 0.0, 0.0, 1.0); }
`;
const LAYOUT = [{ arrayStride: 16, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'uint32' }] }];

function colorTarget(label) {
    return device.createTexture({ label, size: [SIZE, SIZE], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
}

/** One pass with one batch drawing the quads. `kind`: main (the engine's depth), own32 (a depth32float of its own), mask (no depth). */
function target(kind, reversed) {
    const clear = reversed ? 0 : 1;
    let pass, color = null, depth = null;
    if (kind === 'main') {
        pass = engine.createPass({ name: `RZ0 main ${reversed ? 'reversed' : 'standard'}`, isMainScreenPass: true, depthClearValue: clear, clearValue: { r: 0, g: 0, b: 0, a: 1 } });
    } else {
        color = colorTarget(`RZ0 ${kind} color`);
        if (kind === 'own32') depth = device.createTexture({ label: 'RZ0 own depth32float', size: [SIZE, SIZE], format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT });
        pass = engine.createPass({
            name: `RZ0 ${kind} ${reversed ? 'reversed' : 'standard'}`, isMainScreenPass: false,
            colorAttachments: [{ view: color.createView(), clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
            ...(depth ? { depthStencilAttachment: { view: depth.createView(), depthClearValue: clear, depthLoadOp: 'clear', depthStoreOp: 'discard' } } : {}),
        });
    }
    const batch = engine.createBatch(pass, {
        label: pass.name, shaderCode: SHADER, strideFloats: 4, maxInstances: 1, storage: false,
        vertexLayouts: LAYOUT, targetFormat: 'rgba8unorm',
        ...(kind === 'mask' ? {} : { depthWriteEnabled: true, depthCompare: reversed ? 'greater' : 'less' }),
        ...(kind === 'own32' ? { depthFormat: 'depth32float' } : {}),
    });
    engine.setBatchGeometry(batch, vbo, ibo, COUNT, 'uint16');
    batch.currentInstanceCount = 1;
    return { kind, reversed, pass, batch, texture: kind === 'main' ? engine.screenTexture : color, owned: [color, depth].filter(Boolean) };
}

const staging = device.createBuffer({ size: SIZE * SIZE * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
/** The red channel of a target: each pixel's id (0 nothing, 1 the board, 2–8 the layers). */
async function ids(texture) {
    const enc = device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture }, { buffer: staging, bytesPerRow: SIZE * 4 }, [SIZE, SIZE]);
    device.queue.submit([enc.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const rgba = new Uint8Array(staging.getMappedRange());
    const out = new Uint8Array(SIZE * SIZE);
    for (let p = 0; p < out.length; p++) out[p] = rgba[p * 4];
    staging.unmap();
    return out;
}

/** The camera as the design's §5 makes it reversed: proj[10] = n/(f − n), proj[14] = n·f/(f − n), the rest as made. */
function reverse(camera) {
    const p = camera.projectionMatrix, n = camera.near, f = camera.far;
    p[10] = n / (f - n);
    p[14] = (n * f) / (f - n);
    mat4.invert(camera.inverseProjectionMatrix, p);
    mat4.multiply(camera.viewProjectionMatrix, p, camera.viewMatrix);
    mat4.invert(camera.inverseViewProjectionMatrix, camera.viewProjectionMatrix);
    camera.bufferData.set(camera.viewProjectionMatrix, CAMERA_LAYOUT.viewProj);
    camera.bufferData.set(p, CAMERA_LAYOUT.proj);
    camera.bufferData.set(camera.inverseViewProjectionMatrix, CAMERA_LAYOUT.invViewProj);
    camera.bufferData.set(camera.inverseProjectionMatrix, CAMERA_LAYOUT.invProj);
}

const mask = target('mask', false);
const ways = [target('main', false), target('own32', false), target('main', true), target('own32', true)];

const tally = new Map();   // way|target|near|dist|angle|sep → [layer pixels, of them the board's]
const rand = random(19);
const t0 = performance.now();
for (const dist of DISTS) for (const angle of ANGLES) for (let j = 0; j < JITTERS; j++) {
    const a = (angle * Math.PI) / 180, scale = dist / 12;
    const jitter = () => (rand() - 0.5) * 0.1 * scale;
    const eye = new Float32Array([BOARD[0] + Math.sin(a) * dist + jitter(), BOARD[1] - 0.25 * scale + jitter(), BOARD[2] + Math.cos(a) * dist + jitter()]);
    const at = new Float32Array(BOARD);
    device.queue.writeBuffer(vbo, 0, quads(scale).data);

    const maskCamera = new Camera(FOV_DEG, 1, 0.5, FAR);
    maskCamera.updateView(eye, at);
    engine.updateCamera(maskCamera);
    engine.render([mask.pass]);
    const m = await ids(mask.texture);

    for (const near of NEARS) for (const way of ways) {
        const camera = new Camera(FOV_DEG, 1, near, FAR);
        camera.updateView(eye, at);
        if (way.reversed) reverse(camera);
        engine.updateCamera(camera);
        engine.render([way.pass]);
        const drawn = await ids(way.texture);
        // Of each layer's pixels: lost (the board drawn there) and kept (the layer itself). A pass that drew
        // nothing loses nothing, so kept is what proves the layers were drawn (added 2026-12-07, with RZ1's RZ1e).
        const total = new Uint32Array(9), lost = new Uint32Array(9), kept = new Uint32Array(9);
        for (let p = 0; p < drawn.length; p++) {
            const id = m[p];
            if (id < 2) continue;
            total[id]++;
            if (drawn[p] === 1) lost[id]++;
            else if (drawn[p] === id) kept[id]++;
        }
        SEPS_MM.forEach((mm, i) => {
            const key = `${way.reversed ? 'reversed' : 'standard'}|${way.kind}|${near}|${dist}|${angle}|${mm}`;
            const row = tally.get(key) ?? [0, 0, 0];
            row[0] += total[i + 2]; row[1] += lost[i + 2]; row[2] += kept[i + 2];
            tally.set(key, row);
        });
    }
}
const seconds = (performance.now() - t0) / 1000;
const rows = [...tally].map(([key, [total, lost, kept]]) => {
    const [way, tgt, near, dist, angle, sep] = key.split('|');
    return { way, target: tgt, near: +near, dist: +dist, angle: +angle, sepMm: +sep, total, lost, kept };
});
const pct = (r) => (r.total ? (100 * r.lost) / r.total : 0);
/** The share of a layer's pixels drawn as neither the layer nor the board (%). */
const missing = (r) => (r.total ? (100 * (r.total - r.lost - r.kept)) / r.total : 100);
const find = (way, tgt, near, dist, angle, sep) => rows.find(r => r.way === way && r.target === tgt && r.near === near && r.dist === dist && r.angle === angle && r.sepMm === sep);

log(`RZ0: ${rows.length} rows in ${seconds.toFixed(1)} s at ${SIZE}x${SIZE}; ${DISTS.length * ANGLES.length * JITTERS} eyes`);
log('At 12 m, square on: the share lost (%), by the layer\'s height over the board (mm)');
log(`  ${'way'.padEnd(9)} ${'target'.padEnd(6)} ${'near'.padEnd(5)} ${SEPS_MM.map(s => String(s).padStart(6)).join('')}`);
for (const way of ['standard', 'reversed']) for (const tgt of ['main', 'own32']) for (const near of NEARS) {
    log(`  ${way.padEnd(9)} ${tgt.padEnd(6)} ${String(near).padEnd(5)} ${SEPS_MM.map(s => pct(find(way, tgt, near, 12, 0, s)).toFixed(1).padStart(6)).join('')}`);
}

/** The thinnest layer that holds (at most 0.1% lost at every angle), mm; Infinity when none does. */
function thinnest(way, tgt, near, dist) {
    for (const s of SEPS_MM) {
        if (ANGLES.every(a => pct(find(way, tgt, near, dist, a, s)) <= 0.1)) return s;
    }
    return Infinity;
}
log('The thinnest layer that holds (≤ 0.1% lost at 0°, 45° and 70°), mm; "over 6" when none does');
log(`  ${'way'.padEnd(9)} ${'target'.padEnd(6)} ${'near'.padEnd(5)} ${DISTS.map(d => `${d} m`.padStart(8)).join('')}`);
for (const way of ['standard', 'reversed']) for (const tgt of ['main', 'own32']) for (const near of NEARS) {
    log(`  ${way.padEnd(9)} ${tgt.padEnd(6)} ${String(near).padEnd(5)} ${DISTS.map(d => { const t = thinnest(way, tgt, near, d); return (t === Infinity ? 'over 6' : String(t)).padStart(8); }).join('')}`);
}

const std12 = rows.filter(r => r.way === 'standard' && r.dist === 12);
const rev = rows.filter(r => r.way === 'reversed');
const worstStd12 = Math.max(...std12.map(pct));
const worstRev = Math.max(...rev.filter(r => r.sepMm >= 1).map(pct));
const worstRevThin = Math.max(...rev.filter(r => r.sepMm === 0.5 && r.dist <= 30).map(pct));
const worstMissing = Math.max(...rows.map(missing));
check('RZ0d: every layer pixel is drawn, as the layer or as the board, both ways (a pass that draws nothing loses nothing)', worstMissing <= 0.1, `worst ${worstMissing.toFixed(2)}% drawn as neither`);
check('RZ0a: today\'s depth loses layer pixels at 12 m (AX-35 seen in null-graph\'s own engine)', worstStd12 > 1, `worst ${worstStd12.toFixed(1)}%`);
check('RZ0b: reversed by hand, no layer of 1 mm or more loses over 0.1% at any distance, near plane or target', worstRev <= 0.1, `worst ${worstRev.toFixed(2)}%`);
check('RZ0c: reversed by hand, the 0.5 mm layer holds (≤ 0.1%) to 30 m', worstRevThin <= 0.1, `worst ${worstRevThin.toFixed(2)}%`);

if (env.NG_RZ0_JSON) {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(env.NG_RZ0_JSON, JSON.stringify({ size: SIZE, jitters: JITTERS, seconds, rows }, null, 1));
    log(`rows written to ${env.NG_RZ0_JSON}`);
}

for (const t of [mask, ...ways]) for (const tex of t.owned) tex.destroy();
vbo.destroy(); ibo.destroy(); staging.destroy();
finish();
