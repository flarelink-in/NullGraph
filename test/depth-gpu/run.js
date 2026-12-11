// GPU checks for the reversed depth (docs/reversed-depth-design.md §10). The headless half, over a recording mock,
// is test/reversed-depth.test.mjs.
//
//   RZ1 (P8)  Axion's AX-35 through the library's own option: RZ0's scene (test/spikes/depth/rz0-layers.mjs), a
//             board and seven layers 0.5 to 6 mm in front of it 3.7 km from the origin, drawn by an engine made with
//             { reversedDepth: true } and a camera made with { reversedDepth: true }. Its batches give no compare and
//             no format: they take the pass's. Into the main-screen pass and into a pass of its own that says
//             { reversedDepth: true, depthFormat: 'depth32float' }. The same scene on a standard engine is the
//             control: it must lose pixels (RZ0a), so this suite is seen able to fail. And into a chain's scene pass,
//             made from chain.sceneAttachments() with gbuffer.depth 'depth32float': it carries the convention.
//   RZ2–RZ5   the stock modules on both engines (./scenes.js).
//
// Two hosts, one file (test/gpu/harness-env.mjs): `npm run test:gpu` (Node/Dawn; name the adapter with
// NG_DAWN_FLAGS=adapter=AMD or adapter=NVIDIA), or `npm run dev:serve` → http://localhost:3000/test/depth-gpu/.

import { NullGraph, Camera, CAMERA_WGSL } from '../../dist/index.js';
import { PostChain, Tonemap } from '../../dist/post.js';
import { harnessEnv } from '../gpu/harness-env.mjs';
import { rz2, rz3, rz4, rz5 } from './scenes.js';

const env = harnessEnv('__DEPTH_RESULTS__');
const { log, check, fatal, finish } = env;

const SIZE = 512;
const SEPS_MM = [0.5, 1, 1.2, 2, 3, 4, 6];
const NEARS = [0.05, 0.2, 0.5];
const DISTS = [3, 12, 30, 100];
const ANGLES = [0, 45, 70];
const JITTERS = 6;
const FAR = 8000;
const FOV_DEG = 60;
const BOARD = [2070.37, 11.83, 3039.61];
const COUNT = 6 * (1 + SEPS_MM.length);

/** A seeded random in [0, 1), as G1's and RZ0's: the eyes are the same every run. */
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

/** The quads of one case: the board, then the layers, two triangles each, 3 f32 and a u32 a vertex. */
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
    return data;
}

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

/** The chain's scene colour (rgba16float, a pool view) copied into an rgba8unorm texture the test can read: ids survive. */
const READOUT = /* wgsl */ `
${CAMERA_WGSL}
@group(0) @binding(0) var<uniform> camera: Camera;
@group(1) @binding(0) var src: texture_2d<f32>;
@vertex fn vs_main(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
    let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
    return vec4f(p * 2.0 - 1.0, 0.5, 1.0);
}
@fragment fn fs_main(@builtin(position) fc: vec4f) -> @location(0) vec4f {
    return vec4f(textureLoad(src, vec2i(fc.xy), 0).rgb + vec3f(camera.time * 0.0), 1.0);
}
`;

/** One engine of one convention, its geometry, a mask pass (no depth) and its two depth targets. */
async function world(reversed) {
    const engine = new NullGraph();
    const init = await engine.init(null, { width: SIZE, height: SIZE, format: 'rgba8unorm', reversedDepth: reversed });
    if (!init.success) { fatal(init.error); throw new Error(init.error); }
    const device = engine.device;
    const vbo = device.createBuffer({ label: 'RZ1 quads', size: COUNT * 16, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    const ibo = device.createBuffer({ label: 'RZ1 indices', size: Math.ceil(COUNT * 2 / 4) * 4, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    const indices = new Uint16Array(Math.ceil(COUNT / 2) * 2);
    for (let i = 0; i < COUNT; i++) indices[i] = i;
    device.queue.writeBuffer(ibo, 0, indices);
    const owned = [vbo, ibo];
    const colorTarget = (label) => {
        const t = device.createTexture({ label, size: [SIZE, SIZE], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
        owned.push(t);
        return t;
    };
    const way = reversed ? 'reversed' : 'standard';
    const batchFor = (pass, depth, targetFormat = 'rgba8unorm') => {
        // No depthCompare and no depthFormat: the pass's defaults are what RZ1 checks.
        const batch = engine.createBatch(pass, {
            label: pass.name, shaderCode: SHADER, strideFloats: 4, maxInstances: 1, storage: false, vertexLayouts: LAYOUT,
            targetFormat, ...(depth ? { depthWriteEnabled: true } : {}),
        });
        engine.setBatchGeometry(batch, vbo, ibo, COUNT, 'uint16');
        batch.currentInstanceCount = 1;
        return batch;
    };
    const main = engine.createPass({ name: `RZ1 main ${way}`, isMainScreenPass: true, clearValue: { r: 0, g: 0, b: 0, a: 1 } });
    batchFor(main, true);
    const ownColor = colorTarget(`RZ1 own ${way} color`);
    const ownDepth = device.createTexture({ label: `RZ1 own ${way} depth32float`, size: [SIZE, SIZE], format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT });
    owned.push(ownDepth);
    const own = engine.createPass({
        name: `RZ1 own ${way}`, isMainScreenPass: false,
        colorAttachments: [{ view: ownColor.createView(), clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment: { view: ownDepth.createView(), depthClearValue: reversed ? 0 : 1, depthLoadOp: 'clear', depthStoreOp: 'discard' },
        depthFormat: 'depth32float', ...(reversed ? { reversedDepth: true } : {}),
    });
    batchFor(own, true);
    // A chain's scene pass: its attachments, convention and format all from sceneAttachments().
    const chain = new PostChain(engine, { gbuffer: { depth: 'depth32float' } });
    const chainScene = engine.createPass({ name: `RZ1 chain ${way}`, isMainScreenPass: false, ...chain.sceneAttachments({ clearValue: { r: 0, g: 0, b: 0, a: 1 } }) });
    batchFor(chainScene, true, 'rgba16float');
    chain.setChain([new Tonemap()]);   // compiles: the scene attachments' views are the pool's from here
    const chainOut = colorTarget(`RZ1 chain ${way} readout`);
    const readout = engine.createPass({
        name: `RZ1 chain ${way} readout`, isMainScreenPass: false,
        colorAttachments: [{ view: chainOut.createView(), clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
    });
    const copy = engine.createBatch(readout, { label: 'RZ1 chain readout', shaderCode: READOUT, strideFloats: 4, maxInstances: 1, storage: false, targetFormat: 'rgba8unorm' });
    copy.currentInstanceCount = 1;
    engine.setRenderPassBindGroup(copy, [{ binding: 0, resource: chain.sceneAttachments().colorAttachments[0].view }], 1);
    const maskColor = colorTarget(`RZ1 mask ${way}`);
    const mask = engine.createPass({
        name: `RZ1 mask ${way}`, isMainScreenPass: false,
        colorAttachments: [{ view: maskColor.createView(), clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
    });
    batchFor(mask, false);
    const staging = device.createBuffer({ size: SIZE * SIZE * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    owned.push(staging);
    /** The red channel of a target: each pixel's id (0 nothing, 1 the board, 2–8 the layers). */
    const ids = async (texture) => {
        const enc = device.createCommandEncoder();
        enc.copyTextureToBuffer({ texture }, { buffer: staging, bytesPerRow: SIZE * 4 }, [SIZE, SIZE]);
        device.queue.submit([enc.finish()]);
        await staging.mapAsync(GPUMapMode.READ);
        const rgba = new Uint8Array(staging.getMappedRange());
        const out = new Uint8Array(SIZE * SIZE);
        for (let p = 0; p < out.length; p++) out[p] = rgba[p * 4];
        staging.unmap();
        return out;
    };
    return {
        engine, reversed, way, vbo, ids, mask: { pass: mask, texture: maskColor },
        targets: [
            { name: 'main', pass: main, texture: () => engine.screenTexture },
            { name: 'own32', pass: own, texture: () => ownColor },
            { name: 'chain', pass: chainScene, after: [readout], texture: () => chainOut },
        ],
        destroy() { for (const r of owned) r.destroy(); engine.destroy(); },
    };
}

const worlds = [await world(false), await world(true)];
for (const w of worlds) {
    log(`${w.way}: engine.reversedDepth ${w.engine.reversedDepth}, depth ${w.engine.depthFormat}; main pass clears to ${w.targets[0].pass.depthClearValue}`);
}

const tally = new Map();   // way|target|near|dist|angle|sep → [layer pixels, of them the board's]
const rand = random(19);
const t0 = performance.now();
for (const dist of DISTS) for (const angle of ANGLES) for (let j = 0; j < JITTERS; j++) {
    const a = (angle * Math.PI) / 180, scale = dist / 12;
    const jitter = () => (rand() - 0.5) * 0.1 * scale;
    const eye = new Float32Array([BOARD[0] + Math.sin(a) * dist + jitter(), BOARD[1] - 0.25 * scale + jitter(), BOARD[2] + Math.cos(a) * dist + jitter()]);
    const at = new Float32Array(BOARD);
    const data = quads(scale);
    for (const w of worlds) {
        w.engine.device.queue.writeBuffer(w.vbo, 0, data);
        const maskCamera = new Camera(FOV_DEG, 1, 0.5, FAR, { reversedDepth: w.reversed });
        maskCamera.updateView(eye, at);
        w.engine.updateCamera(maskCamera);
        w.engine.render([w.mask.pass]);
        const m = await w.ids(w.mask.texture);
        for (const near of NEARS) for (const t of w.targets) {
            const camera = new Camera(FOV_DEG, 1, near, FAR, { reversedDepth: w.reversed });
            camera.updateView(eye, at);
            w.engine.updateCamera(camera);
            w.engine.render([t.pass, ...(t.after ?? [])]);
            const drawn = await w.ids(t.texture());
            // Of each layer's pixels: lost (the board drawn there) and kept (the layer itself). A pass that drew
            // nothing loses nothing, so kept is what proves the layers were drawn at all.
            const total = new Uint32Array(9), lost = new Uint32Array(9), kept = new Uint32Array(9);
            for (let p = 0; p < drawn.length; p++) {
                const id = m[p];
                if (id < 2) continue;
                total[id]++;
                if (drawn[p] === 1) lost[id]++;
                else if (drawn[p] === id) kept[id]++;
            }
            SEPS_MM.forEach((mm, i) => {
                const key = `${w.way}|${t.name}|${near}|${dist}|${angle}|${mm}`;
                const row = tally.get(key) ?? [0, 0, 0];
                row[0] += total[i + 2]; row[1] += lost[i + 2]; row[2] += kept[i + 2];
                tally.set(key, row);
            });
        }
    }
}
const seconds = (performance.now() - t0) / 1000;
const rows = [...tally].map(([key, [total, lost, kept]]) => {
    const [way, target, near, dist, angle, sep] = key.split('|');
    return { way, target, near: +near, dist: +dist, angle: +angle, sepMm: +sep, total, lost, kept };
});
const pct = (r) => (r.total ? (100 * r.lost) / r.total : 0);
/** The share of a layer's pixels drawn as neither the layer nor the board (%): 0 when every pixel was drawn. */
const missing = (r) => (r.total ? (100 * (r.total - r.lost - r.kept)) / r.total : 100);
const find = (way, target, near, dist, angle, sep) => rows.find(r => r.way === way && r.target === target && r.near === near && r.dist === dist && r.angle === angle && r.sepMm === sep);

log(`RZ1: ${rows.length} rows in ${seconds.toFixed(1)} s at ${SIZE}x${SIZE}`);
log('At 12 m, square on: the share lost (%), by the layer\'s height over the board (mm)');
log(`  ${'way'.padEnd(9)} ${'target'.padEnd(6)} ${'near'.padEnd(5)} ${SEPS_MM.map(s => String(s).padStart(6)).join('')}`);
for (const way of ['standard', 'reversed']) for (const target of ['main', 'own32', 'chain']) for (const near of NEARS) {
    log(`  ${way.padEnd(9)} ${target.padEnd(6)} ${String(near).padEnd(5)} ${SEPS_MM.map(s => pct(find(way, target, near, 12, 0, s)).toFixed(1).padStart(6)).join('')}`);
}

const worstMissing = Math.max(...rows.map(missing));
const drawnEverywhere = worstMissing <= 0.1;
const std12 = rows.filter(r => r.way === 'standard' && r.dist === 12);
const rev = rows.filter(r => r.way === 'reversed');
const worstStd12 = Math.max(...std12.map(pct));
const worstRev = Math.max(...rev.filter(r => r.sepMm >= 1).map(pct));
const worstRevThin = Math.max(...rev.filter(r => r.sepMm === 0.5 && r.dist <= 30).map(pct));
const sameTargets = rev.filter(r => r.target === 'main').every(r => ['own32', 'chain'].every(target => {
    const o = find('reversed', target, r.near, r.dist, r.angle, r.sepMm);
    return o.total === r.total && o.lost === r.lost;
}));
check('RZ1a: the control, a standard engine, loses layer pixels at 12 m (the suite can fail)', worstStd12 > 1, `worst ${worstStd12.toFixed(1)}%`);
check('RZ1e: on both engines every layer pixel is drawn, as the layer or as the board (a pass that draws nothing loses nothing)', drawnEverywhere,
    `worst ${worstMissing.toFixed(2)}% drawn as neither`);
check('RZ1b (P8): through { reversedDepth: true }, no layer of 1 mm or more loses over 0.1% at any distance, near plane or target', drawnEverywhere && worstRev <= 0.1,
    `worst ${worstRev.toFixed(2)}%${drawnEverywhere ? '' : '; some layer pixels were not drawn (RZ1e)'}`);
check('RZ1c (P8): through { reversedDepth: true }, the 0.5 mm layer holds (≤ 0.1%) to 30 m', drawnEverywhere && worstRevThin <= 0.1, `worst ${worstRevThin.toFixed(2)}%`);
check('RZ1d: the reversed engine\'s main pass (its depth32float), its own reversed depth32float pass and a chain\'s scene pass count the same pixels', sameTargets,
    sameTargets ? 'every row' : 'they differ');

for (const w of worlds) w.destroy();

// RZ2–RZ5: the stock modules. Each runs alone: a throw is a failed check, and the others still run.
for (const [name, run] of [['RZ2', rz2], ['RZ3', rz3], ['RZ4', rz4], ['RZ5', rz5]]) {
    const t1 = performance.now();
    try { await run(env); }
    catch (e) { check(`${name}: ran to the end`, false, e.stack ?? e.message); }
    log(`${name}: ${((performance.now() - t1) / 1000).toFixed(1)} s`);
}

await finish('All depth GPU tests passed.');
