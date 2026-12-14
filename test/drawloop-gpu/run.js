// GPU checks for the draw loop (docs/draw-loop-design.md §10), phases D1 and D2. The headless half, over mock devices,
// is test/draw-loop.test.mjs.
//
//   DLG1 (P1)        the loop draws L0's picture to the byte: L0 is the loop before item 28, every call for every
//                    batch, made here by hand on the same batches. Scenes T (Tessel's: a batch an object, its own
//                    buffers and groups), A (Axion's: indirect, its group 0 bound as custom group 0 over a region,
//                    one group 1 shared) and S (everything shared, so the loop skips the most)
//   DLG3 (NG-40)     many batches' arguments in one buffer, each at its offset, draw what a buffer each draws
//   DLG4 (TS-10, §7) firstIndex, baseVertex (negative too) and firstVertex draw what copies of the ranges draw
//   DLG5 (§8)        one group 0 shared by every batch, each its firstInstance, draws T's picture; group0 entries in
//                    place of Axion's custom group 0 draw A's
//   DLG1 bundled     T, A and S drawn from a bundle (§6), recorded and then replayed, draw the direct loop's pictures
//   DLG2 (P4)        a bundled pass through a change a frame, one field each: each frame records once and draws the
//                    direct loop's picture, and each change is seen in the picture, so a stale replay would not pass
//   DLG6 (§6.5)      a pass of its own, bundled with its targets (rgba16float, depth32float), draws its direct
//                    picture; wrong targets raise a WebGPU error naming the pass, and right ones again draw it
// Every comparison that should hold has a control that must not: the same scene with the field it tests wrong, so a
// check that cannot fail is seen to.
//
// Two hosts, one file (test/gpu/harness-env.mjs): `npm run test:gpu` (Node/Dawn; name the adapter with
// NG_DAWN_FLAGS=adapter=AMD or adapter=NVIDIA), or `npm run dev:serve` → http://localhost:3000/test/drawloop-gpu/.

import { NullGraph, CAMERA_WGSL, CAMERA_LAYOUT } from '../../dist/index.js';
import { harnessEnv } from '../gpu/harness-env.mjs';

const { log, check, fatal, finish, saveImage } = harnessEnv('__DRAWLOOP_RESULTS__');

const W = 256, H = 256, N = 64;

const engine = new NullGraph();
const init = await engine.init(null, { width: W, height: H });
if (!init.success) { fatal(init.error); throw new Error(init.error); }
const device = engine.device, ctx = engine.ctx;
const info = device.adapterInfo ?? {};
log(`Draw loop (D1, D2) on ${[info.vendor, info.architecture, info.description].filter(Boolean).join(' ') || 'an unnamed adapter'}; ${N} objects`);

// ---------------------------------------------------------------------------------------------------------------------
// Shaders, pipelines, the camera
// ---------------------------------------------------------------------------------------------------------------------

const LIGHT = 'normalize(vec3f(0.3, 0.5, 0.8))';
const VOUT = 'struct VOut { @builtin(position) pos: vec4f, @location(0) color: vec4f };';
/** T and A: a tint of the batch's own at group 1. */
const SHADER_T = /* wgsl */ `${CAMERA_WGSL}
@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var<storage, read> instances: array<mat4x4f>;
@group(1) @binding(0) var<uniform> tint: vec4f;
${VOUT}
@vertex fn vs_main(@location(0) p: vec3f, @location(1) n: vec3f, @builtin(instance_index) iid: u32) -> VOut {
    var o: VOut;
    o.pos = camera.viewProj * (instances[iid] * vec4f(p, 1.0));
    o.color = vec4f(tint.rgb * (0.6 + 0.4 * max(dot(n, ${LIGHT}), 0.0)), 1.0);
    return o;
}
@fragment fn fs_main(i: VOut) -> @location(0) vec4f { return i.color; }`;
/** S: every tint in one array, read at the instance's index. */
const SHADER_S = /* wgsl */ `${CAMERA_WGSL}
@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var<storage, read> instances: array<mat4x4f>;
@group(1) @binding(0) var<storage, read> tints: array<vec4f>;
${VOUT}
@vertex fn vs_main(@location(0) p: vec3f, @location(1) n: vec3f, @builtin(instance_index) iid: u32) -> VOut {
    var o: VOut;
    o.pos = camera.viewProj * (instances[iid] * vec4f(p, 1.0));
    o.color = vec4f(tints[iid].rgb * (0.6 + 0.4 * max(dot(n, ${LIGHT}), 0.0)), 1.0);
    return o;
}
@fragment fn fs_main(i: VOut) -> @location(0) vec4f { return i.color; }`;
/** S2: S's layout, its tints' channels turned: another pipeline for DLG2. */
const SHADER_S2 = SHADER_S.replace('tints[iid].rgb', 'tints[iid].gbr');
/** V: no vertex buffer; each vertex pulled from storage by its index (firstVertex). */
const SHADER_V = /* wgsl */ `
@group(0) @binding(0) var<storage, read> corners: array<vec4f>;
${VOUT}
@vertex fn vs_main(@builtin(vertex_index) v: u32) -> VOut {
    var o: VOut;
    let c = corners[v];
    o.pos = vec4f(c.xy, 0.5, 1.0);
    o.color = vec4f(c.z, c.w, 1.0 - c.z, 1.0);
    return o;
}
@fragment fn fs_main(i: VOut) -> @location(0) vec4f { return i.color; }`;

const pass = engine.createPass({ name: 'drawloop', isMainScreenPass: true });
const LAYOUT = { arrayStride: 24, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'float32x3' }] };
const common = { vertexLayouts: [LAYOUT], cullMode: 'back' };
const pipelineT = await engine.compileRenderPipelineAsync(pass, { ...common, shaderCode: SHADER_T, label: 'drawloop T' });
const pipelineS = await engine.compileRenderPipelineAsync(pass, { ...common, shaderCode: SHADER_S, label: 'drawloop S' });
const pipelineV = await engine.compileRenderPipelineAsync(pass, { shaderCode: SHADER_V, label: 'drawloop V' });

const camera = new Float32Array(CAMERA_LAYOUT.floats);
const SPAN = 1.05;
camera.set([1 / SPAN, 0, 0, 0, 0, 1 / SPAN, 0, 0, 0, 0, -0.1, 0, 0, 0, 0.5, 1], CAMERA_LAYOUT.viewProj);
device.queue.writeBuffer(ctx.cameraUniformBuffer, 0, camera);

// ---------------------------------------------------------------------------------------------------------------------
// Geometry: a cube of 24 vertices and 36 indices, each object's its own size, so a wrong range draws a wrong cube
// ---------------------------------------------------------------------------------------------------------------------

function cube() {
    const v = [], idx = [];
    for (const [axis, sign] of [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]]) {
        const n = [0, 0, 0]; n[axis] = sign;
        const u = (axis + 1) % 3, w = (axis + 2) % 3, base = v.length / 6;
        for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
            const p = [0, 0, 0]; p[axis] = sign * 0.5; p[u] = a * 0.5; p[w] = b * 0.5;
            v.push(...p, ...n);
        }
        for (const q of (sign > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2])) idx.push(base + q);
    }
    return { vertices: new Float32Array(v), indices: new Uint32Array(idx) };
}
const CUBE = cube();
const IC = CUBE.indices.length, VC = CUBE.vertices.length / 6;   // 36, 24

/** Object i's cube: its positions scaled by one of five sizes. */
function cubeOf(i) {
    const s = 0.6 + 0.4 * ((i * 7) % 5) / 4, out = CUBE.vertices.slice();
    for (let v = 0; v < VC; v++) for (let a = 0; a < 3; a++) out[v * 6 + a] *= s;
    return out;
}

/** Object i's place: a grid cell, turned so three faces show. */
function transform(i) {
    const side = Math.ceil(Math.sqrt(N)), cell = 2 / side;
    const x = -1 + cell * (i % side + 0.5), y = -1 + cell * (Math.floor(i / side) + 0.5);
    const s = cell * 0.55, a = 0.5 + i * 0.01, b = 0.4;
    const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
    const r = [ca, sa * sb, -sa * cb, 0, cb, sb, sa, -ca * sb, ca * cb];
    return new Float32Array([r[0] * s, r[1] * s, r[2] * s, 0, r[3] * s, r[4] * s, r[5] * s, 0, r[6] * s, r[7] * s, r[8] * s, 0, x, y, 0, 1]);
}
const tintOf = (i) => new Float32Array([((i * 97) % 255) / 255, ((i * 57 + 80) % 255) / 255, ((i * 31 + 160) % 255) / 255, 1]);

let owned = [];
function gpuBuffer(data, usage, label) {
    const buffer = device.createBuffer({ label, size: Math.max(16, Math.ceil(data.byteLength / 4) * 4), usage: usage | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buffer, 0, data);
    owned.push(buffer);
    return buffer;
}
function clearScene() {
    for (const batch of [...pass.batches]) engine.clearBatch(pass, batch);
    for (const buffer of owned) buffer.destroy();
    owned = [];
}

// ---------------------------------------------------------------------------------------------------------------------
// Frames: the library's, and L0's calls by hand
// ---------------------------------------------------------------------------------------------------------------------

async function picture() {
    const bpr = W * 4, out = device.createBuffer({ size: bpr * H, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: engine.screenTexture }, { buffer: out, bytesPerRow: bpr }, [W, H]);
    device.queue.submit([enc.finish()]);
    await out.mapAsync(GPUMapMode.READ);
    const bytes = new Uint8Array(out.getMappedRange()).slice();
    out.unmap(); out.destroy();
    return bytes;
}

async function drawn() {
    engine.render([pass]);
    return picture();
}

/**
 * L0 by hand: the loop before item 28 on the pass's batches, every call for every batch, the batch's own group 0
 * first, then its custom groups from 0. `ownLast` sets the own group 0 after the custom ones: a control, so that a
 * loop where a custom group 0 no longer replaces the own one is seen to draw another picture.
 */
async function byHand({ ownLast = false } = {}) {
    const encoder = device.createCommandEncoder();
    const p = encoder.beginRenderPass({
        colorAttachments: [{ view: ctx.getScreenView(), clearValue: pass.clearValue, loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment: { view: ctx.depthTexture.createView(), depthClearValue: pass.depthClearValue, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
    for (const b of pass.batches) {
        if (!b.isIndirect && b.currentInstanceCount === 0) continue;
        p.setPipeline(b.pipeline);
        if (!ownLast) p.setBindGroup(0, b.bindGroup);
        for (const key in b.customBindGroups) p.setBindGroup(Number(key), b.customBindGroups[key]);
        if (ownLast) p.setBindGroup(0, b.bindGroup);
        if (b.vertexBuffer) p.setVertexBuffer(0, b.vertexBuffer);
        if (b.indexBuffer) p.setIndexBuffer(b.indexBuffer, b.indexFormat);
        if (b.isIndirect && b.indirectBuffer) p.drawIndexedIndirect(b.indirectBuffer, b.indirectOffset);
        else if (b.vertexBuffer && b.indexBuffer) p.drawIndexed(b.indexCount, b.currentInstanceCount, b.firstIndex, b.baseVertex, b.firstInstance);
        else p.draw(b.vertexCount, b.currentInstanceCount, b.firstVertex, b.firstInstance);
    }
    p.end();
    device.queue.submit([encoder.finish()]);
    return picture();
}

function differing(a, b) {
    let n = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
    return n;
}
function covered(pic) {
    let n = 0;
    for (let i = 0; i < pic.length; i += 4) if (pic[i] !== pic[0] || pic[i + 1] !== pic[1] || pic[i + 2] !== pic[2]) n++;
    return n / (W * H);
}
const same = (name, pic, reference) => { const d = differing(pic, reference); check(name, d === 0, `${d} bytes differ`); };
const unlike = (name, pic, reference) => { const d = differing(pic, reference); check(name, d > 0, `${d} bytes differ`); };

// ---------------------------------------------------------------------------------------------------------------------
// The scenes
// ---------------------------------------------------------------------------------------------------------------------

/** T: Tessel's. A batch an object: its own buffers, its own group 0 (the engine's) and group 1. */
function sceneT() {
    const tints = gpuBuffer(new Uint8Array(N * 256), GPUBufferUsage.UNIFORM, 'T tints');
    for (let i = 0; i < N; i++) {
        device.queue.writeBuffer(tints, i * 256, tintOf(i));
        const batch = engine.createBatch(pass, { pipeline: pipelineT, strideFloats: 16, maxInstances: 1, label: `T ${i}` });
        engine.setBatchGeometry(batch, gpuBuffer(cubeOf(i), GPUBufferUsage.VERTEX, `T ${i} vertices`),
            gpuBuffer(CUBE.indices, GPUBufferUsage.INDEX, `T ${i} indices`), IC, 'uint32');
        engine.setRenderPassBindGroup(batch, [{ binding: 0, resource: { buffer: tints, offset: i * 256, size: 16 } }], 1);
        engine.updateBatchData(batch, transform(i), 1);
    }
}

/** Object i's arguments in A: fewer faces for some, so arguments read from the wrong place draw another picture. */
const argsOf = (i) => new Uint32Array([IC - 6 * (i % 6), 1, 0, 0, 0]);

/**
 * A: Axion's. Indirect batches over one vertex and index buffer, one group 1 shared. `mode`:
 *   'custom'  its group 0 bound as custom group 0 over a region of one buffer (Axion's today), an arguments buffer each;
 *   'shared'  the same, the arguments in one buffer at offsets (NG-40); `offsets: false` points every batch at 0;
 *   'group0'  its group 0 given as entries (NG-42), an arguments buffer each.
 */
function sceneA(mode, { offsets = true } = {}) {
    const vbo = gpuBuffer(CUBE.vertices, GPUBufferUsage.VERTEX, 'A vertices');
    const ibo = gpuBuffer(CUBE.indices, GPUBufferUsage.INDEX, 'A indices');
    const regions = gpuBuffer(new Uint8Array(N * 256), GPUBufferUsage.STORAGE, 'A regions');
    const tint = gpuBuffer(new Float32Array([0.8, 0.6, 0.3, 1]), GPUBufferUsage.UNIFORM, 'A tint');
    const group1 = device.createBindGroup({ layout: pipelineT.getBindGroupLayout(1), entries: [{ binding: 0, resource: { buffer: tint } }] });
    const args = mode === 'shared' ? gpuBuffer(new Uint8Array(N * 20), GPUBufferUsage.INDIRECT | GPUBufferUsage.STORAGE, 'A arguments') : null;
    for (let i = 0; i < N; i++) {
        device.queue.writeBuffer(regions, i * 256, transform(i));
        const region = [
            { binding: 0, resource: { buffer: ctx.cameraUniformBuffer } },
            { binding: 1, resource: { buffer: regions, offset: i * 256, size: 64 } },
        ];
        const config = { pipeline: pipelineT, isIndirect: true, label: `A ${i}` };
        if (mode === 'group0') config.group0 = region;
        else { config.strideFloats = 16; config.maxInstances = 1; }
        if (args) { config.indirectBuffer = args; config.indirectOffset = offsets ? i * 20 : 0; }
        const batch = engine.createBatch(pass, config);
        if (mode !== 'group0') engine.setRenderPassBindGroup(batch, region, 0);
        batch.customBindGroups[1] = group1;
        device.queue.writeBuffer(batch.indirectBuffer, batch.indirectOffset + (args && !offsets ? i * 20 : 0), argsOf(i));
        engine.setBatchGeometry(batch, vbo, ibo, IC, 'uint32');
    }
}

/**
 * S: every mesh a range of one buffer, every record a slot of one buffer, one group 0 and one group 1 for all. `ranges`:
 *   'first'     each range's indices name its own vertices; firstIndex picks the range;
 *   'base'      each range's indices count from 0; firstIndex picks it, baseVertex rebases it;
 *   'negative'  each range's indices count from the next object's vertices; baseVertex −24 brings them back.
 * `wrong` names a field to set wrong on every batch, for the controls. `into` and `pipeline`: another pass, and a
 * pipeline of S's layout compiled for it. Returns what the batches share.
 */
function sceneS(ranges, wrong = null, { into = pass, pipeline = pipelineS } = {}) {
    const vertices = new Float32Array(N * CUBE.vertices.length), indices = new Uint32Array(N * IC);
    const shift = { first: (i) => i * VC, base: () => 0, negative: (i) => (i + 1) * VC }[ranges];
    for (let i = 0; i < N; i++) {
        vertices.set(cubeOf(i), i * CUBE.vertices.length);
        for (let k = 0; k < IC; k++) indices[i * IC + k] = CUBE.indices[k] + shift(i);
    }
    const vbo = gpuBuffer(vertices, GPUBufferUsage.VERTEX, 'S vertices');
    const ibo = gpuBuffer(indices, GPUBufferUsage.INDEX, 'S indices');
    const records = gpuBuffer(new Uint8Array(N * 64), GPUBufferUsage.STORAGE, 'S records');
    const tints = gpuBuffer(new Uint8Array(N * 16), GPUBufferUsage.STORAGE, 'S tints');
    for (let i = 0; i < N; i++) {
        device.queue.writeBuffer(records, i * 64, transform(i));
        device.queue.writeBuffer(tints, i * 16, tintOf(i));
    }
    const group0 = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer: ctx.cameraUniformBuffer } }, { binding: 1, resource: { buffer: records } }] });
    const group1 = device.createBindGroup({ layout: pipeline.getBindGroupLayout(1), entries: [{ binding: 0, resource: { buffer: tints } }] });
    for (let i = 0; i < N; i++) {
        const batch = engine.createBatch(into, { pipeline, group0, firstInstance: wrong === 'firstInstance' ? 0 : i, label: `S ${i}` });
        batch.customBindGroups[1] = group1;
        const base = { first: 0, base: i * VC, negative: -VC }[ranges];
        engine.setBatchGeometry(batch, vbo, ibo, IC, 'uint32', {
            firstIndex: wrong === 'firstIndex' ? 0 : i * IC,
            baseVertex: wrong === 'baseVertex' ? (ranges === 'negative' && i > 0 ? -2 * VC : 0) : base,
        });
        batch.currentInstanceCount = 1;
    }
    return { vertices, indices, vbo, ibo, group0, group1 };
}

/** V: quads drawn without buffers, each six vertices pulled from storage from its firstVertex; `copies`: each its own. */
function sceneV({ copies = false, wrong = false } = {}) {
    const side = 8, cell = 2 / side, quad = [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]];
    const all = new Float32Array(N * 6 * 4);
    for (let i = 0; i < N; i++) {
        const x = -1 + cell * (i % side), y = -1 + cell * Math.floor(i / side), m = 0.15 * cell;
        quad.forEach(([a, b], v) => all.set([x + m + a * (cell - 2 * m), y + m + b * (cell - 2 * m), (i % 7) / 6, (i % 5) / 4], (i * 6 + v) * 4));
    }
    const shared = copies ? null : gpuBuffer(all, GPUBufferUsage.STORAGE, 'V corners');
    for (let i = 0; i < N; i++) {
        const corners = copies ? gpuBuffer(all.slice(i * 24, i * 24 + 24), GPUBufferUsage.STORAGE, `V ${i} corners`) : shared;
        const batch = engine.createBatch(pass, {
            pipeline: pipelineV, group0: [{ binding: 0, resource: { buffer: corners } }], vertexCount: 6,
            firstVertex: copies || wrong ? 0 : i * 6, label: `V ${i}`,
        });
        batch.currentInstanceCount = 1;
    }
}

/** The pass drawn from its bundle for two frames, a recording and a replay, against its direct picture (§6). */
async function bundled(name, reference) {
    const before = pass.bundleRecords;
    pass.bundle = true;
    const recorded = await drawn(), replayed = await drawn();
    pass.bundle = undefined;
    const a = differing(recorded, reference), b = differing(replayed, reference), n = pass.bundleRecords - before;
    check(`DLG1 (P1) ${name}, bundled: recorded once, then replayed; both draw the direct loop's picture`, a === 0 && b === 0 && n === 1,
        `${a} and ${b} bytes differ; ${n} recordings`);
}

// ---------------------------------------------------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------------------------------------------------

sceneT();
const T = await drawn();
check('DLG1 T draws the grid', covered(T) > 0.2, `${(100 * covered(T)).toFixed(1)} % of the target covered`);
await saveImage('drawloop-T', T, W, H);
same('DLG1 (P1) T: the loop draws L0\'s picture', T, await byHand());
await bundled('T', T);
clearScene();

sceneA('custom');
const A = await drawn();
check('DLG1 A draws the grid', covered(A) > 0.1, `${(100 * covered(A)).toFixed(1)} % of the target covered`);
await saveImage('drawloop-A', A, W, H);
same('DLG1 (P1) A: the loop draws L0\'s picture (its custom group 0 replaces its own)', A, await byHand());
unlike('DLG1 control: A with its own group 0 set last draws another picture', A, await byHand({ ownLast: true }));
await bundled('A', A);
clearScene();

sceneS('first');
const S = await drawn();
same('DLG1 (P1) S: the loop, skipping what is set, draws L0\'s picture', S, await byHand());
same('DLG5 (§8.3) S: one group 0 for every batch, each its firstInstance, draws T\'s picture', S, T);
await saveImage('drawloop-S', S, W, H);
await bundled('S', S);
clearScene();

sceneA('shared');
same('DLG3 (NG-40) A: every batch\'s arguments in one buffer at its offset draw A\'s picture', await drawn(), A);
clearScene();
sceneA('shared', { offsets: false });
unlike('DLG3 control: every batch at offset 0 draws another picture', await drawn(), A);
clearScene();

sceneA('group0');
same('DLG5 (NG-42) A: group 0 given as entries draws the picture of Axion\'s custom group 0', await drawn(), A);
clearScene();

sceneS('base');
same('DLG4 (TS-10) firstIndex and baseVertex draw the picture of a buffer each (T)', await drawn(), T);
clearScene();
sceneS('negative');
same('DLG4 (TS-10) a negative baseVertex draws T\'s picture', await drawn(), T);
clearScene();
for (const [ranges, wrong] of [['first', 'firstIndex'], ['base', 'baseVertex'], ['negative', 'baseVertex'], ['first', 'firstInstance']]) {
    sceneS(ranges, wrong);
    unlike(`DLG4 control: ${wrong} wrong (${ranges}) draws another picture`, await drawn(), T);
    clearScene();
}

sceneV({ copies: true });
const V = await drawn();
check('DLG4 V draws its quads', covered(V) > 0.2, `${(100 * covered(V)).toFixed(1)} % of the target covered`);
clearScene();
sceneV();
same('DLG4 (§7) firstVertex draws the picture of a buffer each', await drawn(), V);
clearScene();
sceneV({ wrong: true });
unlike('DLG4 control: firstVertex 0 on every batch draws another picture', await drawn(), V);
clearScene();

// ---------------------------------------------------------------------------------------------------------------------
// D2: a bundled pass through a change a frame (DLG2), and a pass of its own (DLG6)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * One change to the bundled pass: the next frame records once and draws what the direct loop draws of the changed
 * batches, and the change is seen, so the bundle before it, replayed, would not pass. `previous` is the frame before.
 */
let previous = null;
async function step(name, change) {
    const before = pass.bundleRecords;
    change();
    const after = await drawn();
    pass.bundle = undefined;
    const direct = await drawn();
    pass.bundle = true;
    const a = differing(after, direct), seen = differing(after, previous), n = pass.bundleRecords - before;
    check(`DLG2 (P4) ${name}: recorded once, the direct loop's picture, the change seen`, a === 0 && seen > 0 && n === 1,
        `${a} bytes differ from the direct loop's, ${seen} from the frame before; ${n} recordings`);
    previous = after;
}

{
    // S's two pipelines over one explicit layout, made by hand: a group from an 'auto' layout serves its own pipeline
    // alone (DL2), so only these let the pipeline change by itself.
    const stage = GPUShaderStage.VERTEX;
    const layout = device.createPipelineLayout({ bindGroupLayouts: [
        device.createBindGroupLayout({ entries: [{ binding: 0, visibility: stage, buffer: { type: 'uniform' } }, { binding: 1, visibility: stage, buffer: { type: 'read-only-storage' } }] }),
        device.createBindGroupLayout({ entries: [{ binding: 0, visibility: stage, buffer: { type: 'read-only-storage' } }] }),
    ] });
    const explicit = (code, label) => {
        const module = device.createShaderModule({ code, label });
        return device.createRenderPipeline({
            label, layout,
            vertex: { module, entryPoint: 'vs_main', buffers: [LAYOUT] },
            fragment: { module, entryPoint: 'fs_main', targets: [{ format: ctx.format }] },
            primitive: { topology: 'triangle-list', cullMode: 'back' },
            depthStencil: { format: engine.depthFormat, depthWriteEnabled: true, depthCompare: 'less' },
        });
    };
    const pipelineE = explicit(SHADER_S, 'drawloop S, explicit'), pipelineE2 = explicit(SHADER_S2, 'drawloop S2, explicit');
    const shared = sceneS('first', null, { pipeline: pipelineE });
    const b = pass.batches.slice();
    const other = (data, usage, label) => gpuBuffer(data, usage, label);
    // What the changes swap in: each draws another picture than what it replaces.
    const smaller = shared.vertices.slice();
    for (let v = 0; v < smaller.length / 6; v++) for (let a = 0; a < 3; a++) smaller[v * 6 + a] *= 0.7;
    const vbo2 = other(smaller, GPUBufferUsage.VERTEX, 'DLG2 smaller vertices');
    const turned = shared.indices.slice();
    for (let t = 0; t < turned.length; t += 3) [turned[t + 1], turned[t + 2]] = [turned[t + 2], turned[t + 1]];
    const ibo2 = other(turned, GPUBufferUsage.INDEX, 'DLG2 turned indices');
    const records2 = other(new Uint8Array(N * 64), GPUBufferUsage.STORAGE, 'DLG2 records');
    for (let i = 0; i < N; i++) { const m = transform(i); for (let c = 0; c < 12; c++) m[c] *= 0.6; device.queue.writeBuffer(records2, i * 64, m); }
    const group0b = device.createBindGroup({ layout: pipelineE.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer: ctx.cameraUniformBuffer } }, { binding: 1, resource: { buffer: records2 } }] });
    const tints2 = other(new Uint8Array(N * 16), GPUBufferUsage.STORAGE, 'DLG2 tints');
    for (let i = 0; i < N; i++) device.queue.writeBuffer(tints2, i * 16, tintOf(i + 29));
    const group1b = device.createBindGroup({ layout: pipelineE.getBindGroupLayout(1), entries: [{ binding: 0, resource: { buffer: tints2 } }] });
    // Batch 0's arguments: half its faces at 0; cube 1's size at 20. Another buffer: two faces. Instance 0, so no
    // indirect-first-instance is needed.
    const args = other(new Uint32Array([IC / 2, 1, 0, 0, 0, IC, 1, IC, 0, 0]), GPUBufferUsage.INDIRECT, 'DLG2 arguments');
    const args2 = other(new Uint32Array([12, 1, 0, 0, 0, 12, 1, 0, 0, 0]), GPUBufferUsage.INDIRECT, 'DLG2 other arguments');
    b[0].indirectBuffer = args;   // read only once isIndirect is set

    const directS = await drawn();
    pass.bundle = true;
    const first = pass.bundleRecords;
    previous = await drawn();
    same('DLG2 the bundled pass, recorded, draws the direct loop\'s picture', previous, directS);
    check('DLG2 the scene draws the grid', covered(previous) > 0.2, `${(100 * covered(previous)).toFixed(1)} % of the target covered`);
    check('DLG2 a frame with nothing changed replays', differing(await drawn(), previous) === 0 && pass.bundleRecords === first + 1,
        `${pass.bundleRecords - first} recordings for two frames`);

    await step('currentInstanceCount 0 (batch 3)', () => { b[3].currentInstanceCount = 0; });
    await step('firstInstance (batch 5 at record 6)', () => { b[5].firstInstance = 6; });
    await step('firstIndex (batch 7 drawing range 8)', () => { b[7].firstIndex = 8 * IC; });
    await step('baseVertex (batch 9 on the next cube\'s vertices)', () => { b[9].baseVertex = VC; });
    await step('indexCount (batch 11, half its faces)', () => { b[11].indexCount = IC / 2; });
    await step('indexFormat (batch 13 read as uint16)', () => { b[13].indexFormat = 'uint16'; });
    await step('pipeline (batch 15, its tint\'s channels turned)', () => { b[15].pipeline = pipelineE2; });
    await step('customBindGroups[1] (batch 17, other tints)', () => { b[17].customBindGroups[1] = group1b; });
    await step('bindGroup (batch 19, smaller records)', () => { b[19].bindGroup = group0b; });
    await step('customBindGroups[0] (batch 21, replacing its own)', () => { b[21].customBindGroups[0] = group0b; });
    await step('vertexBuffer (batch 23, smaller cubes)', () => { b[23].vertexBuffer = vbo2; });
    await step('indexBuffer (batch 25, its winding turned)', () => { b[25].indexBuffer = ibo2; });
    await step('isIndirect (batch 0, from its arguments)', () => { b[0].isIndirect = true; });
    await step('indirectOffset (batch 0, the arguments at 20)', () => { b[0].indirectOffset = 20; });
    await step('indirectBuffer (batch 0, another buffer)', () => { b[0].indirectBuffer = args2; });
    await step('a batch removed (27)', () => { pass.removeBatch(b[27]); });
    await step('a batch added (27 again, last)', () => { pass.addBatch(b[27]); });
    const replays = pass.bundleRecords;
    check('DLG2 after the changes, a frame with nothing changed replays', differing(await drawn(), previous) === 0 && pass.bundleRecords === replays,
        `${pass.bundleRecords - replays} recordings`);
    pass.bundle = undefined;
    clearScene();

    sceneV();
    pass.bundle = true;
    previous = await drawn();
    same('DLG2 V, bundled, draws V\'s picture', previous, V);
    const q = pass.batches.slice();
    await step('firstVertex (quad 2 drawn as quad 3)', () => { q[2].firstVertex = 3 * 6; });
    await step('vertexCount (quad 4, half of it)', () => { q[4].vertexCount = 3; });
    pass.bundle = undefined;
    clearScene();
}

{
    const color = device.createTexture({ size: [W, H], format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const depth = device.createTexture({ size: [W, H], format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT });
    const TARGETS = { colorFormats: ['rgba16float'], depthStencilFormat: 'depth32float' };
    const off = engine.createPass({
        name: 'drawloop offscreen', isMainScreenPass: false, depthFormat: 'depth32float', bundle: TARGETS,
        colorAttachments: [{ view: color.createView(), clearValue: { r: 0.05, g: 0.05, b: 0.05, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment: { view: depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
    const pipelineOff = await engine.compileRenderPipelineAsync(off, { ...common, shaderCode: SHADER_S, targetFormat: 'rgba16float', label: 'drawloop offscreen S' });
    sceneS('first', null, { into: off, pipeline: pipelineOff });
    const read = async () => {
        engine.render([off]);
        const bpr = W * 8, out = device.createBuffer({ size: bpr * H, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        const enc = device.createCommandEncoder();
        enc.copyTextureToBuffer({ texture: color }, { buffer: out, bytesPerRow: bpr }, [W, H]);
        device.queue.submit([enc.finish()]);
        await out.mapAsync(GPUMapMode.READ);
        const bytes = new Uint8Array(out.getMappedRange()).slice();
        out.unmap(); out.destroy();
        return bytes;
    };
    const scoped = async (fn) => { device.pushErrorScope('validation'); const value = await fn(); return { value, error: await device.popErrorScope() }; };

    const recorded = await scoped(read);
    const replayed = await read();
    off.bundle = undefined;
    const direct = await read();
    let lit = 0;
    for (let i = 0; i < direct.length; i += 8) if (direct[i] !== direct[0] || direct[i + 2] !== direct[2] || direct[i + 4] !== direct[4]) lit++;
    check('DLG6 the pass of its own draws the grid', lit / (W * H) > 0.2, `${(100 * lit / (W * H)).toFixed(1)} % of its target covered`);
    check('DLG6 (§6.5) bundled with its targets, it records without an error and draws its direct picture, then replays it',
        recorded.error === null && differing(recorded.value, direct) === 0 && differing(replayed, direct) === 0 && off.bundleRecords === 1,
        `${recorded.error ? recorded.error.message : 'no error'}; ${differing(recorded.value, direct)} and ${differing(replayed, direct)} bytes differ; ${off.bundleRecords} recordings`);

    off.bundle = { colorFormats: ['rgba8unorm'], depthStencilFormat: 'depth32float' };
    const wrong = await scoped(read);
    check('DLG6 (§6.5) wrong targets raise a WebGPU error that names the pass', wrong.error !== null && wrong.error.message.includes('drawloop offscreen'),
        wrong.error ? wrong.error.message.split('\n')[0].slice(0, 220) : 'no error');
    off.bundle = { ...TARGETS };
    const right = await scoped(read);
    check('DLG6 the right targets again: recorded again, no error, the direct picture', right.error === null && differing(right.value, direct) === 0 && off.bundleRecords === 3,
        `${right.error ? right.error.message : 'no error'}; ${differing(right.value, direct)} bytes differ; ${off.bundleRecords} recordings`);
    for (const batch of [...off.batches]) engine.clearBatch(off, batch);
    engine.removePass(off);
    color.destroy(); depth.destroy();
    for (const buffer of owned) buffer.destroy();
    owned = [];
}

await finish('Draw loop (D1, D2): every check passed.');
