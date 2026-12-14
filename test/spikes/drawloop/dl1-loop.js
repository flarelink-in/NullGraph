// DL1 (docs/draw-loop-design.md, Results): what a render pass's batches cost the CPU a frame, by loop variant, on a
// real device: Dawn in Node, or Chrome.
//
//   NG_DAWN_FLAGS=adapter=AMD node test/gpu/run-harness.mjs test/spikes/drawloop/dl1-loop.js __DL1__   (then NVIDIA)
//   npm run drive -- --serve . /test/spikes/drawloop/index.html --wait-for "DL1 (done|FATAL)" --timeout 900
//   NG_DL1_SIZES=100 NG_DL1_FRAMES=20 …   (a smoke test; the defaults are 100, 500, 2000 and 300 timed frames)
//   In Chrome: index.html?sizes=100&frames=20
//   NG_DL1_LIBRARY=1, or index.html?library=1: DLG7 (the design's §10), the same scenes through item 28's build. Then
//   L0 is this file's copy of the loop before item 28, made by hand; N is engine.render, the library's loop; B is
//   engine.render with the pass's bundle (§6), its check included; L3x stays, a replay with no check.
//   NG_DL1_VARIANTS=L0,L2,N,NX, or index.html?variants=…: only these variants, in this order, in every scene (S has no
//   L0). NX is the library's own loop (RenderPipeline's encodeBatches, reached past its privacy) in this file's frame,
//   without engine.render around it: with N and L2, it tells the loop's cost from the frame's.
//   LX and LP find what in the loop costs: LX is the library's loop as it was before DLG7's fix, copied word for word
//   into this file, LP is L2's loop without its count of calls. LXa to LXi each change one thing in LX toward LP
//   (README.md): in Chrome 158, LXc and LXf to LXi reached TurboFan and LX did not.
//   v8=1, with Chrome given --js-flags=--allow-natives-syntax (NG_CHROME_FLAGS), or Node given --allow-natives-syntax:
//   after each variant, what V8 made of its loop's function (%GetOptimizationStatus, its bits as V8's runtime.h names
//   them in the V8 this runs on).
//
// Library code is not changed. L0 is engine.render as built (dist/index.js). L1 to L3 are this file's copies of its
// pass loop, each changed in one way, over the same batches:
//   L0  engine.render: custom groups walked with for…in;
//   L1  the same calls, the groups walked by index (TS-11's first ask);
//   L2  L1, and a call that sets what is already set is skipped: pipeline, a group, the vertex or index buffer;
//   L3  the pass's draws recorded once in a GPURenderBundle by L2's loop, then each frame a check that nothing a draw
//       reads has changed (a snapshot of each batch's fields), and executeBundles (TS-11's second ask);
//   L3x L3 without the check, to see what the check costs.
// Three scenes, each a grid of cubes in a 256 × 256 target:
//   T  Tessel's (its R3, viewport-design.md): a batch per object, each with its own vertex and index buffers, its own
//      group 0 (the engine's: camera and its storage) and its own group 1 (as MatcapMaterial.applyToBatch makes one
//      per batch), one pipeline shared;
//   A  Axion's (RenderCore.ts): indirect batches over one shared vertex and index buffer, each with the engine's
//      group 0 and its own custom group 0 over a region of one storage buffer, one group 1 shared, its own arguments;
//   S  what TS-10 and NG-42 would allow: every batch's geometry a range of one buffer (firstIndex, baseVertex), one
//      group 0 and one group 1 shared by all, its instance chosen by firstInstance. The library cannot draw it, so
//      S has no L0: its fields beyond RenderBatch's are this file's.
// Each variant: 60 frames to warm up, then the timed frames. A frame is timed from the command encoder's creation to
// the submit, as engine.render is; then the queue is drained, untimed, so frames do not pile up. Each variant's
// picture is read back and compared with L0's on its scene (S's with T's), to the byte.
//
// A measurement, not a suite: nothing runs it in CI. Before a run that counts: free RAM, AC power, and nothing else
// drawing on the GPU. Numbers taken on battery are discarded.

import { NullGraph, CAMERA_WGSL, CAMERA_LAYOUT } from '../../../dist/index.js';
import { harnessEnv } from '../../gpu/harness-env.mjs';

const { log, check, fatal, finish, inBrowser, saveImage } = harnessEnv('__DL1__');
const query = inBrowser ? new URLSearchParams(location.search) : null;
const param = (name, env, fallback) => (inBrowser ? query.get(name) : globalThis.process?.env?.[env]) ?? fallback;
const SIZES = String(param('sizes', 'NG_DL1_SIZES', '100,500,2000')).split(',').map(Number);
const FRAMES = Number(param('frames', 'NG_DL1_FRAMES', 300)), WARM = Math.min(60, FRAMES);
const LIBRARY = String(param('library', 'NG_DL1_LIBRARY', '')) !== '';
const ONLY = String(param('variants', 'NG_DL1_VARIANTS', '')).split(',').filter(Boolean);
let optimizationStatus = null;
if (String(param('v8', 'NG_DL1_V8', '')) !== '') {
    try { optimizationStatus = new Function('f', 'return %GetOptimizationStatus(f);'); }
    catch { fatal('v8=1 needs Chrome given --js-flags=--allow-natives-syntax'); throw new Error('no natives syntax'); }
}
// V8 13.6's numbering (Node 24). V8 then dropped always-optimize, bit 2, which moved every bit above it down one (15.8,
// Chrome 158). Which numbering this V8 uses, a function TurboFan has just compiled tells: optimized and turbofan are
// 0x50 in the first, 0x28 in the second. Before 2026-12-14 this file named Chrome's bits by 13.6's numbering, so its
// "maglev" was TurboFan and its "marked-deopt" was Sparkplug (docs/draw-loop-design.md, DLG7).
const STATUS_BITS_13_6 = ['function', 'never-optimize', 'always-optimize', 'maybe-deopted', 'optimized', 'maglev',
    'turbofan', 'interpreted', 'marked', 'marked-concurrent', 'optimizing', 'executing', 'top-turbofan', 'lite',
    'marked-deopt', 'baseline', 'top-interpreted', 'top-baseline', 'lazy', 'top-maglev', 'next-call-maglev',
    'maglev-to-turbofan', 'marked-maglev', 'marked-concurrent-maglev'];
let STATUS_BITS = STATUS_BITS_13_6;
if (optimizationStatus) {
    const probe = new Function('return function probe(x) { return x + 1; }')();
    new Function('f', '%PrepareFunctionForOptimization(f); f(1); f(2); %OptimizeFunctionOnNextCall(f); f(3);')(probe);
    const s = optimizationStatus(probe);
    if ((s & 0x28) === 0x28 && (s & 0x50) !== 0x50) STATUS_BITS = STATUS_BITS_13_6.filter((n) => n !== 'always-optimize');
    else if ((s & 0x50) !== 0x50) {
        STATUS_BITS = [];
        log(`v8=1: a function TurboFan compiled read 0x${s.toString(16)}, in neither numbering: statuses in hex only`);
    }
}
const statusOf = (f) => { const n = optimizationStatus(f); return `0x${n.toString(16)} ${STATUS_BITS.filter((_, i) => n & (1 << i)).join(' ')}`; };
const W = 256, H = 256;

const engine = new NullGraph();
const init = await engine.init(null, { width: W, height: H });
if (!init.success) { fatal(init.error); throw new Error(init.error); }
const device = engine.device, ctx = engine.ctx;
const MAX_GROUPS = device.limits.maxBindGroups;
const info = device.adapterInfo ?? {};
log(`${LIBRARY ? 'DL1 through the library (DLG7)' : 'DL1'} on ${[info.vendor, info.architecture, info.description].filter(Boolean).join(' ') || 'unknown adapter'}` +
    `${inBrowser ? ` (${navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0] ?? 'browser'})` : ' (Node/Dawn)'}; sizes ${SIZES.join(', ')}; ` +
    `${FRAMES} timed frames after ${WARM}`);

// ---------------------------------------------------------------------------------------------------------------
// Shaders and pipelines
// ---------------------------------------------------------------------------------------------------------------

const LIGHT = 'normalize(vec3f(0.3, 0.5, 0.8))';
const VERTEX_OUT = 'struct VOut { @builtin(position) pos: vec4f, @location(0) color: vec4f };';
/** T and A: the tint is the batch's own group 1 (a uniform at its own offset). */
const SHADER_T = /* wgsl */ `${CAMERA_WGSL}
@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var<storage, read> instances: array<mat4x4f>;
@group(1) @binding(0) var<uniform> tint: vec4f;
${VERTEX_OUT}
@vertex fn vs_main(@location(0) p: vec3f, @location(1) n: vec3f, @builtin(instance_index) iid: u32) -> VOut {
    var o: VOut;
    o.pos = camera.viewProj * (instances[iid] * vec4f(p, 1.0));
    o.color = vec4f(tint.rgb * (0.6 + 0.4 * max(dot(n, ${LIGHT}), 0.0)), 1.0);
    return o;
}
@fragment fn fs_main(i: VOut) -> @location(0) vec4f { return i.color; }`;
/** S: every tint in one array, read at the instance's index (firstInstance). */
const SHADER_S = /* wgsl */ `${CAMERA_WGSL}
@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var<storage, read> instances: array<mat4x4f>;
@group(1) @binding(0) var<storage, read> tints: array<vec4f>;
${VERTEX_OUT}
@vertex fn vs_main(@location(0) p: vec3f, @location(1) n: vec3f, @builtin(instance_index) iid: u32) -> VOut {
    var o: VOut;
    o.pos = camera.viewProj * (instances[iid] * vec4f(p, 1.0));
    o.color = vec4f(tints[iid].rgb * (0.6 + 0.4 * max(dot(n, ${LIGHT}), 0.0)), 1.0);
    return o;
}
@fragment fn fs_main(i: VOut) -> @location(0) vec4f { return i.color; }`;

const pass = engine.createPass({ name: 'DL1', isMainScreenPass: true });
if (LIBRARY && !('bundleRecords' in pass)) {
    fatal('DL1 with library=1 needs a build with item 28 (npm run build:lib); dist/index.js has no bundleRecords.');
    throw new Error('not item 28\'s build');
}
const LAYOUT = { arrayStride: 24, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'float32x3' }] };
const common = { vertexLayouts: [LAYOUT], cullMode: 'back' };
const pipelineT = await engine.compileRenderPipelineAsync(pass, { ...common, shaderCode: SHADER_T, label: 'DL1 T' });
const pipelineS = await engine.compileRenderPipelineAsync(pass, { ...common, shaderCode: SHADER_S, label: 'DL1 S' });

// ---------------------------------------------------------------------------------------------------------------
// The camera: an orthographic view of the grid, written at CAMERA_LAYOUT.viewProj
// ---------------------------------------------------------------------------------------------------------------

const camera = new Float32Array(CAMERA_LAYOUT.floats);
const SPAN = 1.05;
camera.set([1 / SPAN, 0, 0, 0, 0, 1 / SPAN, 0, 0, 0, 0, -0.1, 0, 0, 0, 0.5, 1], CAMERA_LAYOUT.viewProj);
device.queue.writeBuffer(ctx.cameraUniformBuffer, 0, camera);

// ---------------------------------------------------------------------------------------------------------------
// Geometry: a unit cube, 24 vertices and 36 indices, position and normal
// ---------------------------------------------------------------------------------------------------------------

function cube() {
    const v = [], idx = [];
    const faces = [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]];
    for (const [axis, sign] of faces) {
        const n = [0, 0, 0]; n[axis] = sign;
        const u = (axis + 1) % 3, w = (axis + 2) % 3, base = v.length / 6;
        for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
            const p = [0, 0, 0]; p[axis] = sign * 0.5; p[u] = a * 0.5; p[w] = b * 0.5;
            v.push(...p, ...n);
        }
        // Counter-clockwise seen from outside, whichever way the face points.
        const quad = sign > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
        for (const q of quad) idx.push(base + q);
    }
    return { vertices: new Float32Array(v), indices: new Uint32Array(idx) };
}
const CUBE = cube();
const INDEX_COUNT = CUBE.indices.length, VERTEX_COUNT = CUBE.vertices.length / 6;

function gpuBuffer(data, usage, label) {
    const buffer = device.createBuffer({ label, size: Math.max(16, Math.ceil(data.byteLength / 4) * 4), usage: usage | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buffer, 0, data);
    return buffer;
}

/** Object i's place: a grid cell, turned a little so three faces show, scaled to the cell. */
function transform(i, n) {
    const side = Math.ceil(Math.sqrt(n)), cell = 2 / side;
    const x = -1 + cell * (i % side + 0.5), y = -1 + cell * (Math.floor(i / side) + 0.5);
    const s = cell * 0.55, a = 0.5 + i * 0.01, b = 0.4;
    const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
    // Rotation about y by a, then about x by b; columns of R scaled by s; translation (x, y, 0).
    const r = [ca, sa * sb, -sa * cb, 0, cb, sb, sa, -ca * sb, ca * cb];
    return new Float32Array([
        r[0] * s, r[1] * s, r[2] * s, 0,
        r[3] * s, r[4] * s, r[5] * s, 0,
        r[6] * s, r[7] * s, r[8] * s, 0,
        x, y, 0, 1,
    ]);
}
const tintOf = (i) => [((i * 97) % 255) / 255, ((i * 57 + 80) % 255) / 255, ((i * 31 + 160) % 255) / 255, 1];

// ---------------------------------------------------------------------------------------------------------------
// The scenes
// ---------------------------------------------------------------------------------------------------------------

/** T: Tessel's. Made through the library, as Tessel makes its batches. */
function sceneT(n) {
    const tints = device.createBuffer({ label: 'T tints', size: n * 256, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const owned = [tints];
    for (let i = 0; i < n; i++) {
        device.queue.writeBuffer(tints, i * 256, new Float32Array(tintOf(i)));
        const batch = engine.createBatch(pass, { pipeline: pipelineT, strideFloats: 16, maxInstances: 1, label: `T ${i}` });
        const vbo = gpuBuffer(CUBE.vertices, GPUBufferUsage.VERTEX, `T ${i} vertices`);
        const ibo = gpuBuffer(CUBE.indices, GPUBufferUsage.INDEX, `T ${i} indices`);
        owned.push(vbo, ibo);
        engine.setBatchGeometry(batch, vbo, ibo, INDEX_COUNT, 'uint32');
        engine.setRenderPassBindGroup(batch, [{ binding: 0, resource: { buffer: tints, offset: i * 256, size: 16 } }], 1);
        engine.updateBatchData(batch, transform(i, n), 1);
    }
    return owned;
}

/** A: Axion's. Indirect batches, one shared geometry, its own custom group 0 over a region, one group 1 shared. */
function sceneA(n) {
    const vbo = gpuBuffer(CUBE.vertices, GPUBufferUsage.VERTEX, 'A vertices');
    const ibo = gpuBuffer(CUBE.indices, GPUBufferUsage.INDEX, 'A indices');
    const regions = device.createBuffer({ label: 'A regions', size: n * 256, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const tint = device.createBuffer({ label: 'A tint', size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(tint, 0, new Float32Array([0.8, 0.6, 0.3, 1]));
    const group1 = device.createBindGroup({ layout: pipelineT.getBindGroupLayout(1), entries: [{ binding: 0, resource: { buffer: tint } }] });
    for (let i = 0; i < n; i++) {
        device.queue.writeBuffer(regions, i * 256, transform(i, n));
        const batch = engine.createBatch(pass, { pipeline: pipelineT, isIndirect: true, strideFloats: 16, maxInstances: 1, label: `A ${i}` });
        batch.customBindGroups[1] = group1;
        engine.setRenderPassBindGroup(batch, [
            { binding: 0, resource: { buffer: ctx.cameraUniformBuffer } },
            { binding: 1, resource: { buffer: regions, offset: i * 256, size: 64 } },
        ], 0);
        device.queue.writeBuffer(batch.indirectBuffer, 0, new Uint32Array([INDEX_COUNT, 1, 0, 0, 0]));
        engine.setBatchGeometry(batch, vbo, ibo, INDEX_COUNT, 'uint32');
    }
    return [vbo, ibo, regions, tint];
}

/**
 * S: every mesh a range of one buffer, every record a slot of one buffer, one group 0 and one group 1. Made through
 * the library, then given what it cannot give yet: the shared group 0, and firstIndex, baseVertex and firstInstance.
 */
function sceneS(n) {
    const vertices = new Float32Array(n * CUBE.vertices.length), indices = new Uint32Array(n * INDEX_COUNT);
    for (let i = 0; i < n; i++) {
        vertices.set(CUBE.vertices, i * CUBE.vertices.length);
        indices.set(CUBE.indices, i * INDEX_COUNT);   // each range's own indices, rebased by baseVertex
    }
    const vbo = gpuBuffer(vertices, GPUBufferUsage.VERTEX, 'S vertices');
    const ibo = gpuBuffer(indices, GPUBufferUsage.INDEX, 'S indices');
    const records = device.createBuffer({ label: 'S records', size: n * 64, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const tints = device.createBuffer({ label: 'S tints', size: n * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    for (let i = 0; i < n; i++) {
        device.queue.writeBuffer(records, i * 64, transform(i, n));
        device.queue.writeBuffer(tints, i * 16, new Float32Array(tintOf(i)));
    }
    const group0 = device.createBindGroup({ layout: pipelineS.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer: ctx.cameraUniformBuffer } }, { binding: 1, resource: { buffer: records } }] });
    const group1 = device.createBindGroup({ layout: pipelineS.getBindGroupLayout(1), entries: [{ binding: 0, resource: { buffer: tints } }] });
    for (let i = 0; i < n; i++) {
        const batch = engine.createBatch(pass, { pipeline: pipelineS, strideFloats: 16, maxInstances: 1, label: `S ${i}` });
        batch.bindGroup = group0;
        batch.customBindGroups[1] = group1;
        engine.setBatchGeometry(batch, vbo, ibo, INDEX_COUNT, 'uint32');
        batch.currentInstanceCount = 1;
        batch.firstIndex = i * INDEX_COUNT;
        batch.baseVertex = i * VERTEX_COUNT;
        batch.firstInstance = i;
    }
    return [vbo, ibo, records, tints];
}

// ---------------------------------------------------------------------------------------------------------------
// The loops
// ---------------------------------------------------------------------------------------------------------------

let calls = 0;

function beginPass(encoder) {
    return encoder.beginRenderPass({
        colorAttachments: [{ view: ctx.getScreenView(), clearValue: pass.clearValue, loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment: { view: ctx.depthTexture.createView(), depthClearValue: pass.depthClearValue, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
}

/**
 * The pass loop's per-batch body, as RenderPipeline has it (no viewports here), on `enc` (a pass or a bundle
 * encoder). `skip`: L2's, a call that sets what is set already is not made.
 */
function encodeBatches(enc, batches, skip) {
    let pipeline = null, vertexBuffer = null, indexBuffer = null, indexFormat = null;
    const groups = new Array(MAX_GROUPS).fill(null);
    for (let b = 0; b < batches.length; b++) {
        const batch = batches[b];
        if (!batch.isIndirect && batch.currentInstanceCount === 0) continue;
        if (!skip || batch.pipeline !== pipeline) { enc.setPipeline(pipeline = batch.pipeline); calls++; }
        const custom = batch.customBindGroups;
        if (!skip) {
            // L1: L0's calls exactly, the batch's own group 0 first, then every custom group from 0 up.
            enc.setBindGroup(0, batch.bindGroup); calls++;
            for (let i = 0; i < MAX_GROUPS; i++) {
                const g = custom[i];
                if (g !== undefined) { enc.setBindGroup(i, g); calls++; }
            }
        } else {
            // L2: a custom group 0 replaces the batch's own before any draw reads it, so only the one drawn is set.
            const g0 = custom[0] !== undefined ? custom[0] : batch.bindGroup;
            if (g0 !== groups[0]) { enc.setBindGroup(0, groups[0] = g0); calls++; }
            for (let i = 1; i < MAX_GROUPS; i++) {
                const g = custom[i];
                if (g !== undefined && g !== groups[i]) { enc.setBindGroup(i, groups[i] = g); calls++; }
            }
        }
        if (batch.vertexBuffer && (!skip || batch.vertexBuffer !== vertexBuffer)) { enc.setVertexBuffer(0, vertexBuffer = batch.vertexBuffer); calls++; }
        if (batch.indexBuffer && (!skip || batch.indexBuffer !== indexBuffer || batch.indexFormat !== indexFormat)) {
            enc.setIndexBuffer(indexBuffer = batch.indexBuffer, indexFormat = batch.indexFormat); calls++;
        }
        if (batch.isIndirect && batch.indirectBuffer) enc.drawIndexedIndirect(batch.indirectBuffer, 0);
        else if (batch.vertexBuffer && batch.indexBuffer) {
            enc.drawIndexed(batch.indexCount, batch.currentInstanceCount, batch.firstIndex ?? 0, batch.baseVertex ?? 0, batch.firstInstance ?? 0);
        } else enc.draw(batch.vertexCount, batch.currentInstanceCount, 0, batch.firstInstance ?? 0);
        calls++;
    }
}

function frameLoop(skip) {
    const encoder = device.createCommandEncoder();
    const p = beginPass(encoder);
    encodeBatches(p, pass.batches, skip);
    p.end();
    device.queue.submit([encoder.finish()]);
}

// What a bundle's draws read from each batch, in one flat array: compared each frame, field by field.
const FIELDS = 13;
let snap = [], bundle = null;

function snapshot(batches) {
    const out = new Array(batches.length * FIELDS);
    let k = 0;
    for (let b = 0; b < batches.length; b++) {
        const t = batches[b], g = t.customBindGroups;
        out[k++] = t; out[k++] = t.pipeline; out[k++] = t.bindGroup; out[k++] = g[0]; out[k++] = g[1]; out[k++] = g[2]; out[k++] = g[3];
        out[k++] = t.vertexBuffer; out[k++] = t.indexBuffer; out[k++] = t.indexFormat; out[k++] = t.indexCount;
        out[k++] = t.currentInstanceCount; out[k++] = t.indirectBuffer;
    }
    return out;
}

/** True when every field a recorded draw reads is as it was recorded: no allocation, a comparison a field. */
function unchanged(batches) {
    if (snap.length !== batches.length * FIELDS) return false;
    let k = 0;
    for (let b = 0; b < batches.length; b++) {
        const t = batches[b], g = t.customBindGroups;
        if (snap[k] !== t || snap[k + 1] !== t.pipeline || snap[k + 2] !== t.bindGroup || snap[k + 3] !== g[0] ||
            snap[k + 4] !== g[1] || snap[k + 5] !== g[2] || snap[k + 6] !== g[3] || snap[k + 7] !== t.vertexBuffer ||
            snap[k + 8] !== t.indexBuffer || snap[k + 9] !== t.indexFormat || snap[k + 10] !== t.indexCount ||
            snap[k + 11] !== t.currentInstanceCount || snap[k + 12] !== t.indirectBuffer) return false;
        k += FIELDS;
    }
    return true;
}

let recordMs = 0;
function record(batches) {
    const t0 = performance.now();
    const enc = device.createRenderBundleEncoder({ label: 'DL1 bundle', colorFormats: [ctx.format], depthStencilFormat: ctx.depthTexture.format, sampleCount: 1 });
    encodeBatches(enc, batches, true);
    bundle = enc.finish();
    snap = snapshot(batches);
    recordMs = performance.now() - t0;
}

function frameBundle(check) {
    const encoder = device.createCommandEncoder();
    if (check && !unchanged(pass.batches)) record(pass.batches);
    const p = beginPass(encoder);
    p.executeBundles([bundle]);
    calls++;
    p.end();
    device.queue.submit([encoder.finish()]);
}

/**
 * The loop before item 28 (RenderPipeline.ts at 1.3.5) by hand, for DLG7: every call for every batch, the batch's own
 * group 0 first, its custom groups by `for…in`, zeros where item 28 has ranges. As engine.render, one encoder and one
 * submit a frame. No viewports here.
 */
function frameL0() {
    const encoder = device.createCommandEncoder();
    const p = beginPass(encoder);
    const batches = pass.batches;
    for (let b = 0; b < batches.length; b++) {
        const batch = batches[b];
        if (!batch.isIndirect && batch.currentInstanceCount === 0) continue;
        p.setPipeline(batch.pipeline); calls++;
        p.setBindGroup(0, batch.bindGroup); calls++;
        if (batch.customBindGroups) {
            for (const key in batch.customBindGroups) { p.setBindGroup(parseInt(key, 10), batch.customBindGroups[key]); calls++; }
        }
        if (batch.vertexBuffer) { p.setVertexBuffer(0, batch.vertexBuffer); calls++; }
        if (batch.indexBuffer) { p.setIndexBuffer(batch.indexBuffer, batch.indexFormat); calls++; }
        if (batch.isIndirect && batch.indirectBuffer) p.drawIndexedIndirect(batch.indirectBuffer, 0);
        else if (batch.vertexBuffer && batch.indexBuffer) p.drawIndexed(batch.indexCount, batch.currentInstanceCount, 0, 0, 0);
        else p.draw(batch.vertexCount, batch.currentInstanceCount, 0, 0);
        calls++;
    }
    p.end();
    device.queue.submit([encoder.finish()]);
}

/**
 * RenderPipeline.encodeBatches as item 28 had it before DLG7's fix, copied word for word as a function of this file's
 * (LX): its held groups reset with fill(undefined), which in Chrome 158 kept V8 from keeping it compiled.
 */
const LX_GROUPS = new Array(MAX_GROUPS).fill(undefined);
function loopLX(encoder, batches, passSize) {
    const k = MAX_GROUPS, groups = LX_GROUPS;
    groups.fill(void 0);
    let pipeline;
    let vertexBuffer, indexBuffer, indexFormat;
    let narrowed = false;
    for (let at = 0; at < batches.length; at++) {
        const batch = batches[at];
        if (!batch.isIndirect && batch.currentInstanceCount === 0) continue;
        const viewport = batch.viewport;
        if (viewport && (viewport[2] <= 0 || viewport[3] <= 0)) continue;
        if (batch.pipeline !== pipeline) encoder.setPipeline(pipeline = batch.pipeline);
        const custom = batch.customBindGroups;
        const custom0 = custom ? custom[0] : void 0;
        const group0 = custom0 !== void 0 ? custom0 : batch.bindGroup;
        if (group0 !== groups[0]) encoder.setBindGroup(0, groups[0] = group0);
        if (viewport) {
            const pass = encoder;
            pass.setViewport(viewport[0], viewport[1], viewport[2], viewport[3], 0, 1);
            pass.setScissorRect(viewport[0], viewport[1], viewport[2], viewport[3]);
            narrowed = true;
        } else if (narrowed && passSize) {
            const pass = encoder;
            pass.setViewport(0, 0, passSize[0], passSize[1], 0, 1);
            pass.setScissorRect(0, 0, passSize[0], passSize[1]);
            narrowed = false;
        }
        if (custom) {
            for (let index = 1; index < k; index++) {
                const group = custom[index];
                if (group !== void 0 && group !== groups[index]) encoder.setBindGroup(index, groups[index] = group);
            }
        }
        const vb = batch.vertexBuffer, ib = batch.indexBuffer;
        if (vb && vb !== vertexBuffer) encoder.setVertexBuffer(0, vertexBuffer = vb);
        if (ib && (ib !== indexBuffer || batch.indexFormat !== indexFormat)) {
            encoder.setIndexBuffer(indexBuffer = ib, indexFormat = batch.indexFormat);
        }
        if (batch.isIndirect && batch.indirectBuffer) {
            encoder.drawIndexedIndirect(batch.indirectBuffer, batch.indirectOffset ?? 0);
        } else if (vb && ib) {
            encoder.drawIndexed(batch.indexCount, batch.currentInstanceCount, batch.firstIndex, batch.baseVertex, batch.firstInstance);
        } else {
            encoder.draw(batch.vertexCount, batch.currentInstanceCount, batch.firstVertex, batch.firstInstance);
        }
    }
}

/** The second round: which of LXc's two changes, and does a shared array do if it is held otherwise. */
const LX_PACKED = Array.from({ length: MAX_GROUPS }, () => null);
const LX_HOLEY = new Array(MAX_GROUPS).fill(null);
const LX_LOOPED = Array.from({ length: MAX_GROUPS }, () => null);
function loopLXe(encoder, batches, passSize) {
    const k = MAX_GROUPS, groups = LX_GROUPS;
    groups.fill(void 0);
    let pipeline = null;
    let vertexBuffer = null, indexBuffer = null, indexFormat = null;
    let narrowed = false;
    for (let at = 0; at < batches.length; at++) {
        const batch = batches[at];
        if (!batch.isIndirect && batch.currentInstanceCount === 0) continue;
        const viewport = batch.viewport;
        if (viewport && (viewport[2] <= 0 || viewport[3] <= 0)) continue;
        if (batch.pipeline !== pipeline) encoder.setPipeline(pipeline = batch.pipeline);
        const custom = batch.customBindGroups;
        const custom0 = custom ? custom[0] : void 0;
        const group0 = custom0 !== void 0 ? custom0 : batch.bindGroup;
        if (group0 !== groups[0]) encoder.setBindGroup(0, groups[0] = group0);
        if (viewport) {
            const pass = encoder;
            pass.setViewport(viewport[0], viewport[1], viewport[2], viewport[3], 0, 1);
            pass.setScissorRect(viewport[0], viewport[1], viewport[2], viewport[3]);
            narrowed = true;
        } else if (narrowed && passSize) {
            const pass = encoder;
            pass.setViewport(0, 0, passSize[0], passSize[1], 0, 1);
            pass.setScissorRect(0, 0, passSize[0], passSize[1]);
            narrowed = false;
        }
        if (custom) {
            for (let index = 1; index < k; index++) {
                const group = custom[index];
                if (group !== void 0 && group !== groups[index]) encoder.setBindGroup(index, groups[index] = group);
            }
        }
        const vb = batch.vertexBuffer, ib = batch.indexBuffer;
        if (vb && vb !== vertexBuffer) encoder.setVertexBuffer(0, vertexBuffer = vb);
        if (ib && (ib !== indexBuffer || batch.indexFormat !== indexFormat)) {
            encoder.setIndexBuffer(indexBuffer = ib, indexFormat = batch.indexFormat);
        }
        if (batch.isIndirect && batch.indirectBuffer) {
            encoder.drawIndexedIndirect(batch.indirectBuffer, batch.indirectOffset ?? 0);
        } else if (vb && ib) {
            encoder.drawIndexed(batch.indexCount, batch.currentInstanceCount, batch.firstIndex, batch.baseVertex, batch.firstInstance);
        } else {
            encoder.draw(batch.vertexCount, batch.currentInstanceCount, batch.firstVertex, batch.firstInstance);
        }
    }
}

function loopLXf(encoder, batches, passSize) {
    const k = MAX_GROUPS, groups = LX_PACKED;
    groups.fill(null);
    let pipeline;
    let vertexBuffer, indexBuffer, indexFormat;
    let narrowed = false;
    for (let at = 0; at < batches.length; at++) {
        const batch = batches[at];
        if (!batch.isIndirect && batch.currentInstanceCount === 0) continue;
        const viewport = batch.viewport;
        if (viewport && (viewport[2] <= 0 || viewport[3] <= 0)) continue;
        if (batch.pipeline !== pipeline) encoder.setPipeline(pipeline = batch.pipeline);
        const custom = batch.customBindGroups;
        const custom0 = custom ? custom[0] : void 0;
        const group0 = custom0 !== void 0 ? custom0 : batch.bindGroup;
        if (group0 !== groups[0]) encoder.setBindGroup(0, groups[0] = group0);
        if (viewport) {
            const pass = encoder;
            pass.setViewport(viewport[0], viewport[1], viewport[2], viewport[3], 0, 1);
            pass.setScissorRect(viewport[0], viewport[1], viewport[2], viewport[3]);
            narrowed = true;
        } else if (narrowed && passSize) {
            const pass = encoder;
            pass.setViewport(0, 0, passSize[0], passSize[1], 0, 1);
            pass.setScissorRect(0, 0, passSize[0], passSize[1]);
            narrowed = false;
        }
        if (custom) {
            for (let index = 1; index < k; index++) {
                const group = custom[index];
                if (group !== void 0 && group !== groups[index]) encoder.setBindGroup(index, groups[index] = group);
            }
        }
        const vb = batch.vertexBuffer, ib = batch.indexBuffer;
        if (vb && vb !== vertexBuffer) encoder.setVertexBuffer(0, vertexBuffer = vb);
        if (ib && (ib !== indexBuffer || batch.indexFormat !== indexFormat)) {
            encoder.setIndexBuffer(indexBuffer = ib, indexFormat = batch.indexFormat);
        }
        if (batch.isIndirect && batch.indirectBuffer) {
            encoder.drawIndexedIndirect(batch.indirectBuffer, batch.indirectOffset ?? 0);
        } else if (vb && ib) {
            encoder.drawIndexed(batch.indexCount, batch.currentInstanceCount, batch.firstIndex, batch.baseVertex, batch.firstInstance);
        } else {
            encoder.draw(batch.vertexCount, batch.currentInstanceCount, batch.firstVertex, batch.firstInstance);
        }
    }
}

function loopLXg(encoder, batches, passSize) {
    const k = MAX_GROUPS, groups = LX_HOLEY;
    groups.fill(null);
    let pipeline;
    let vertexBuffer, indexBuffer, indexFormat;
    let narrowed = false;
    for (let at = 0; at < batches.length; at++) {
        const batch = batches[at];
        if (!batch.isIndirect && batch.currentInstanceCount === 0) continue;
        const viewport = batch.viewport;
        if (viewport && (viewport[2] <= 0 || viewport[3] <= 0)) continue;
        if (batch.pipeline !== pipeline) encoder.setPipeline(pipeline = batch.pipeline);
        const custom = batch.customBindGroups;
        const custom0 = custom ? custom[0] : void 0;
        const group0 = custom0 !== void 0 ? custom0 : batch.bindGroup;
        if (group0 !== groups[0]) encoder.setBindGroup(0, groups[0] = group0);
        if (viewport) {
            const pass = encoder;
            pass.setViewport(viewport[0], viewport[1], viewport[2], viewport[3], 0, 1);
            pass.setScissorRect(viewport[0], viewport[1], viewport[2], viewport[3]);
            narrowed = true;
        } else if (narrowed && passSize) {
            const pass = encoder;
            pass.setViewport(0, 0, passSize[0], passSize[1], 0, 1);
            pass.setScissorRect(0, 0, passSize[0], passSize[1]);
            narrowed = false;
        }
        if (custom) {
            for (let index = 1; index < k; index++) {
                const group = custom[index];
                if (group !== void 0 && group !== groups[index]) encoder.setBindGroup(index, groups[index] = group);
            }
        }
        const vb = batch.vertexBuffer, ib = batch.indexBuffer;
        if (vb && vb !== vertexBuffer) encoder.setVertexBuffer(0, vertexBuffer = vb);
        if (ib && (ib !== indexBuffer || batch.indexFormat !== indexFormat)) {
            encoder.setIndexBuffer(indexBuffer = ib, indexFormat = batch.indexFormat);
        }
        if (batch.isIndirect && batch.indirectBuffer) {
            encoder.drawIndexedIndirect(batch.indirectBuffer, batch.indirectOffset ?? 0);
        } else if (vb && ib) {
            encoder.drawIndexed(batch.indexCount, batch.currentInstanceCount, batch.firstIndex, batch.baseVertex, batch.firstInstance);
        } else {
            encoder.draw(batch.vertexCount, batch.currentInstanceCount, batch.firstVertex, batch.firstInstance);
        }
    }
}

function loopLXh(encoder, batches, passSize) {
    const k = MAX_GROUPS, groups = new Array(MAX_GROUPS).fill(void 0);
    let pipeline;
    let vertexBuffer, indexBuffer, indexFormat;
    let narrowed = false;
    for (let at = 0; at < batches.length; at++) {
        const batch = batches[at];
        if (!batch.isIndirect && batch.currentInstanceCount === 0) continue;
        const viewport = batch.viewport;
        if (viewport && (viewport[2] <= 0 || viewport[3] <= 0)) continue;
        if (batch.pipeline !== pipeline) encoder.setPipeline(pipeline = batch.pipeline);
        const custom = batch.customBindGroups;
        const custom0 = custom ? custom[0] : void 0;
        const group0 = custom0 !== void 0 ? custom0 : batch.bindGroup;
        if (group0 !== groups[0]) encoder.setBindGroup(0, groups[0] = group0);
        if (viewport) {
            const pass = encoder;
            pass.setViewport(viewport[0], viewport[1], viewport[2], viewport[3], 0, 1);
            pass.setScissorRect(viewport[0], viewport[1], viewport[2], viewport[3]);
            narrowed = true;
        } else if (narrowed && passSize) {
            const pass = encoder;
            pass.setViewport(0, 0, passSize[0], passSize[1], 0, 1);
            pass.setScissorRect(0, 0, passSize[0], passSize[1]);
            narrowed = false;
        }
        if (custom) {
            for (let index = 1; index < k; index++) {
                const group = custom[index];
                if (group !== void 0 && group !== groups[index]) encoder.setBindGroup(index, groups[index] = group);
            }
        }
        const vb = batch.vertexBuffer, ib = batch.indexBuffer;
        if (vb && vb !== vertexBuffer) encoder.setVertexBuffer(0, vertexBuffer = vb);
        if (ib && (ib !== indexBuffer || batch.indexFormat !== indexFormat)) {
            encoder.setIndexBuffer(indexBuffer = ib, indexFormat = batch.indexFormat);
        }
        if (batch.isIndirect && batch.indirectBuffer) {
            encoder.drawIndexedIndirect(batch.indirectBuffer, batch.indirectOffset ?? 0);
        } else if (vb && ib) {
            encoder.drawIndexed(batch.indexCount, batch.currentInstanceCount, batch.firstIndex, batch.baseVertex, batch.firstInstance);
        } else {
            encoder.draw(batch.vertexCount, batch.currentInstanceCount, batch.firstVertex, batch.firstInstance);
        }
    }
}

function loopLXi(encoder, batches, passSize) {
    const k = MAX_GROUPS, groups = LX_LOOPED;
    for (let i = 0; i < k; i++) groups[i] = null;
    let pipeline;
    let vertexBuffer, indexBuffer, indexFormat;
    let narrowed = false;
    for (let at = 0; at < batches.length; at++) {
        const batch = batches[at];
        if (!batch.isIndirect && batch.currentInstanceCount === 0) continue;
        const viewport = batch.viewport;
        if (viewport && (viewport[2] <= 0 || viewport[3] <= 0)) continue;
        if (batch.pipeline !== pipeline) encoder.setPipeline(pipeline = batch.pipeline);
        const custom = batch.customBindGroups;
        const custom0 = custom ? custom[0] : void 0;
        const group0 = custom0 !== void 0 ? custom0 : batch.bindGroup;
        if (group0 !== groups[0]) encoder.setBindGroup(0, groups[0] = group0);
        if (viewport) {
            const pass = encoder;
            pass.setViewport(viewport[0], viewport[1], viewport[2], viewport[3], 0, 1);
            pass.setScissorRect(viewport[0], viewport[1], viewport[2], viewport[3]);
            narrowed = true;
        } else if (narrowed && passSize) {
            const pass = encoder;
            pass.setViewport(0, 0, passSize[0], passSize[1], 0, 1);
            pass.setScissorRect(0, 0, passSize[0], passSize[1]);
            narrowed = false;
        }
        if (custom) {
            for (let index = 1; index < k; index++) {
                const group = custom[index];
                if (group !== void 0 && group !== groups[index]) encoder.setBindGroup(index, groups[index] = group);
            }
        }
        const vb = batch.vertexBuffer, ib = batch.indexBuffer;
        if (vb && vb !== vertexBuffer) encoder.setVertexBuffer(0, vertexBuffer = vb);
        if (ib && (ib !== indexBuffer || batch.indexFormat !== indexFormat)) {
            encoder.setIndexBuffer(indexBuffer = ib, indexFormat = batch.indexFormat);
        }
        if (batch.isIndirect && batch.indirectBuffer) {
            encoder.drawIndexedIndirect(batch.indirectBuffer, batch.indirectOffset ?? 0);
        } else if (vb && ib) {
            encoder.drawIndexed(batch.indexCount, batch.currentInstanceCount, batch.firstIndex, batch.baseVertex, batch.firstInstance);
        } else {
            encoder.draw(batch.vertexCount, batch.currentInstanceCount, batch.firstVertex, batch.firstInstance);
        }
    }
}

/** LX less one of its differences from LP each: a, no viewport; b, LP's draws; c, LP's held state; d, no guard. */
function loopLXa(encoder, batches, passSize) {
    const k = MAX_GROUPS, groups = LX_GROUPS;
    groups.fill(void 0);
    let pipeline;
    let vertexBuffer, indexBuffer, indexFormat;
    let narrowed = false;
    for (let at = 0; at < batches.length; at++) {
        const batch = batches[at];
        if (!batch.isIndirect && batch.currentInstanceCount === 0) continue;
        if (batch.pipeline !== pipeline) encoder.setPipeline(pipeline = batch.pipeline);
        const custom = batch.customBindGroups;
        const custom0 = custom ? custom[0] : void 0;
        const group0 = custom0 !== void 0 ? custom0 : batch.bindGroup;
        if (group0 !== groups[0]) encoder.setBindGroup(0, groups[0] = group0);
        if (custom) {
            for (let index = 1; index < k; index++) {
                const group = custom[index];
                if (group !== void 0 && group !== groups[index]) encoder.setBindGroup(index, groups[index] = group);
            }
        }
        const vb = batch.vertexBuffer, ib = batch.indexBuffer;
        if (vb && vb !== vertexBuffer) encoder.setVertexBuffer(0, vertexBuffer = vb);
        if (ib && (ib !== indexBuffer || batch.indexFormat !== indexFormat)) {
            encoder.setIndexBuffer(indexBuffer = ib, indexFormat = batch.indexFormat);
        }
        if (batch.isIndirect && batch.indirectBuffer) {
            encoder.drawIndexedIndirect(batch.indirectBuffer, batch.indirectOffset ?? 0);
        } else if (vb && ib) {
            encoder.drawIndexed(batch.indexCount, batch.currentInstanceCount, batch.firstIndex, batch.baseVertex, batch.firstInstance);
        } else {
            encoder.draw(batch.vertexCount, batch.currentInstanceCount, batch.firstVertex, batch.firstInstance);
        }
    }
}

function loopLXb(encoder, batches, passSize) {
    const k = MAX_GROUPS, groups = LX_GROUPS;
    groups.fill(void 0);
    let pipeline;
    let vertexBuffer, indexBuffer, indexFormat;
    let narrowed = false;
    for (let at = 0; at < batches.length; at++) {
        const batch = batches[at];
        if (!batch.isIndirect && batch.currentInstanceCount === 0) continue;
        const viewport = batch.viewport;
        if (viewport && (viewport[2] <= 0 || viewport[3] <= 0)) continue;
        if (batch.pipeline !== pipeline) encoder.setPipeline(pipeline = batch.pipeline);
        const custom = batch.customBindGroups;
        const custom0 = custom ? custom[0] : void 0;
        const group0 = custom0 !== void 0 ? custom0 : batch.bindGroup;
        if (group0 !== groups[0]) encoder.setBindGroup(0, groups[0] = group0);
        if (viewport) {
            const pass = encoder;
            pass.setViewport(viewport[0], viewport[1], viewport[2], viewport[3], 0, 1);
            pass.setScissorRect(viewport[0], viewport[1], viewport[2], viewport[3]);
            narrowed = true;
        } else if (narrowed && passSize) {
            const pass = encoder;
            pass.setViewport(0, 0, passSize[0], passSize[1], 0, 1);
            pass.setScissorRect(0, 0, passSize[0], passSize[1]);
            narrowed = false;
        }
        if (custom) {
            for (let index = 1; index < k; index++) {
                const group = custom[index];
                if (group !== void 0 && group !== groups[index]) encoder.setBindGroup(index, groups[index] = group);
            }
        }
        const vb = batch.vertexBuffer, ib = batch.indexBuffer;
        if (vb && vb !== vertexBuffer) encoder.setVertexBuffer(0, vertexBuffer = vb);
        if (ib && (ib !== indexBuffer || batch.indexFormat !== indexFormat)) {
            encoder.setIndexBuffer(indexBuffer = ib, indexFormat = batch.indexFormat);
        }
        if (batch.isIndirect && batch.indirectBuffer) {
            encoder.drawIndexedIndirect(batch.indirectBuffer, 0);
        } else if (vb && ib) {
            encoder.drawIndexed(batch.indexCount, batch.currentInstanceCount, batch.firstIndex ?? 0, batch.baseVertex ?? 0, batch.firstInstance ?? 0);
        } else {
            encoder.draw(batch.vertexCount, batch.currentInstanceCount, batch.firstVertex, batch.firstInstance);
        }
    }
}

function loopLXc(encoder, batches, passSize) {
    const k = MAX_GROUPS, groups = new Array(MAX_GROUPS).fill(null);
    let pipeline = null;
    let vertexBuffer = null, indexBuffer = null, indexFormat = null;
    let narrowed = false;
    for (let at = 0; at < batches.length; at++) {
        const batch = batches[at];
        if (!batch.isIndirect && batch.currentInstanceCount === 0) continue;
        const viewport = batch.viewport;
        if (viewport && (viewport[2] <= 0 || viewport[3] <= 0)) continue;
        if (batch.pipeline !== pipeline) encoder.setPipeline(pipeline = batch.pipeline);
        const custom = batch.customBindGroups;
        const custom0 = custom ? custom[0] : void 0;
        const group0 = custom0 !== void 0 ? custom0 : batch.bindGroup;
        if (group0 !== groups[0]) encoder.setBindGroup(0, groups[0] = group0);
        if (viewport) {
            const pass = encoder;
            pass.setViewport(viewport[0], viewport[1], viewport[2], viewport[3], 0, 1);
            pass.setScissorRect(viewport[0], viewport[1], viewport[2], viewport[3]);
            narrowed = true;
        } else if (narrowed && passSize) {
            const pass = encoder;
            pass.setViewport(0, 0, passSize[0], passSize[1], 0, 1);
            pass.setScissorRect(0, 0, passSize[0], passSize[1]);
            narrowed = false;
        }
        if (custom) {
            for (let index = 1; index < k; index++) {
                const group = custom[index];
                if (group !== undefined && group !== groups[index]) encoder.setBindGroup(index, groups[index] = group);
            }
        }
        const vb = batch.vertexBuffer, ib = batch.indexBuffer;
        if (vb && vb !== vertexBuffer) encoder.setVertexBuffer(0, vertexBuffer = vb);
        if (ib && (ib !== indexBuffer || batch.indexFormat !== indexFormat)) {
            encoder.setIndexBuffer(indexBuffer = ib, indexFormat = batch.indexFormat);
        }
        if (batch.isIndirect && batch.indirectBuffer) {
            encoder.drawIndexedIndirect(batch.indirectBuffer, batch.indirectOffset ?? 0);
        } else if (vb && ib) {
            encoder.drawIndexed(batch.indexCount, batch.currentInstanceCount, batch.firstIndex, batch.baseVertex, batch.firstInstance);
        } else {
            encoder.draw(batch.vertexCount, batch.currentInstanceCount, batch.firstVertex, batch.firstInstance);
        }
    }
}

function loopLXd(encoder, batches, passSize) {
    const k = MAX_GROUPS, groups = LX_GROUPS;
    groups.fill(void 0);
    let pipeline;
    let vertexBuffer, indexBuffer, indexFormat;
    let narrowed = false;
    for (let at = 0; at < batches.length; at++) {
        const batch = batches[at];
        if (!batch.isIndirect && batch.currentInstanceCount === 0) continue;
        const viewport = batch.viewport;
        if (viewport && (viewport[2] <= 0 || viewport[3] <= 0)) continue;
        if (batch.pipeline !== pipeline) encoder.setPipeline(pipeline = batch.pipeline);
        const custom = batch.customBindGroups;
        const custom0 = custom[0];
        const group0 = custom0 !== void 0 ? custom0 : batch.bindGroup;
        if (group0 !== groups[0]) encoder.setBindGroup(0, groups[0] = group0);
        if (viewport) {
            const pass = encoder;
            pass.setViewport(viewport[0], viewport[1], viewport[2], viewport[3], 0, 1);
            pass.setScissorRect(viewport[0], viewport[1], viewport[2], viewport[3]);
            narrowed = true;
        } else if (narrowed && passSize) {
            const pass = encoder;
            pass.setViewport(0, 0, passSize[0], passSize[1], 0, 1);
            pass.setScissorRect(0, 0, passSize[0], passSize[1]);
            narrowed = false;
        }
        for (let index = 1; index < k; index++) {
            const group = custom[index];
            if (group !== void 0 && group !== groups[index]) encoder.setBindGroup(index, groups[index] = group);
        }
        const vb = batch.vertexBuffer, ib = batch.indexBuffer;
        if (vb && vb !== vertexBuffer) encoder.setVertexBuffer(0, vertexBuffer = vb);
        if (ib && (ib !== indexBuffer || batch.indexFormat !== indexFormat)) {
            encoder.setIndexBuffer(indexBuffer = ib, indexFormat = batch.indexFormat);
        }
        if (batch.isIndirect && batch.indirectBuffer) {
            encoder.drawIndexedIndirect(batch.indirectBuffer, batch.indirectOffset ?? 0);
        } else if (vb && ib) {
            encoder.drawIndexed(batch.indexCount, batch.currentInstanceCount, batch.firstIndex, batch.baseVertex, batch.firstInstance);
        } else {
            encoder.draw(batch.vertexCount, batch.currentInstanceCount, batch.firstVertex, batch.firstInstance);
        }
    }
}

/** L2's loop without its count of calls (LP). */
function loopLP(enc, batches) {
    let pipeline = null, vertexBuffer = null, indexBuffer = null, indexFormat = null;
    const groups = new Array(MAX_GROUPS).fill(null);
    for (let b = 0; b < batches.length; b++) {
        const batch = batches[b];
        if (!batch.isIndirect && batch.currentInstanceCount === 0) continue;
        if (batch.pipeline !== pipeline) enc.setPipeline(pipeline = batch.pipeline);
        const custom = batch.customBindGroups;
        const g0 = custom[0] !== undefined ? custom[0] : batch.bindGroup;
        if (g0 !== groups[0]) enc.setBindGroup(0, groups[0] = g0);
        for (let i = 1; i < MAX_GROUPS; i++) {
            const g = custom[i];
            if (g !== undefined && g !== groups[i]) enc.setBindGroup(i, groups[i] = g);
        }
        if (batch.vertexBuffer && batch.vertexBuffer !== vertexBuffer) enc.setVertexBuffer(0, vertexBuffer = batch.vertexBuffer);
        if (batch.indexBuffer && (batch.indexBuffer !== indexBuffer || batch.indexFormat !== indexFormat)) {
            enc.setIndexBuffer(indexBuffer = batch.indexBuffer, indexFormat = batch.indexFormat);
        }
        if (batch.isIndirect && batch.indirectBuffer) enc.drawIndexedIndirect(batch.indirectBuffer, 0);
        else if (batch.vertexBuffer && batch.indexBuffer) {
            enc.drawIndexed(batch.indexCount, batch.currentInstanceCount, batch.firstIndex ?? 0, batch.baseVertex ?? 0, batch.firstInstance ?? 0);
        } else enc.draw(batch.vertexCount, batch.currentInstanceCount, 0, batch.firstInstance ?? 0);
    }
}

function frameWith(loop) {
    const encoder = device.createCommandEncoder();
    const p = beginPass(encoder);
    loop(p, pass.batches, [W, H]);
    p.end();
    device.queue.submit([encoder.finish()]);
}

const VARIANTS = {
    LX: () => frameWith(loopLX),
    LP: () => frameWith(loopLP),
    LXa: () => frameWith(loopLXa),
    LXb: () => frameWith(loopLXb),
    LXc: () => frameWith(loopLXc),
    LXd: () => frameWith(loopLXd),
    LXe: () => frameWith(loopLXe),
    LXf: () => frameWith(loopLXf),
    LXg: () => frameWith(loopLXg),
    LXh: () => frameWith(loopLXh),
    LXi: () => frameWith(loopLXi),
    L0: LIBRARY ? frameL0 : () => engine.render([pass]),
    N: () => engine.render([pass]),
    B: () => engine.render([pass]),
    NX: () => {
        const encoder = device.createCommandEncoder();
        const p = beginPass(encoder);
        engine.renderPipeline.encodeBatches(p, pass.batches, [W, H]);
        p.end();
        device.queue.submit([encoder.finish()]);
    },
    L1: () => frameLoop(false),
    L2: () => frameLoop(true),
    L3: () => frameBundle(true),
    L3x: () => frameBundle(false),
};

// ---------------------------------------------------------------------------------------------------------------
// Timing and pictures
// ---------------------------------------------------------------------------------------------------------------

async function picture() {
    const texture = engine.screenTexture, bpr = W * 4;
    const out = device.createBuffer({ size: bpr * H, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture }, { buffer: out, bytesPerRow: bpr }, [W, H]);
    device.queue.submit([enc.finish()]);
    await out.mapAsync(GPUMapMode.READ);
    const bytes = new Uint8Array(out.getMappedRange()).slice();
    out.unmap(); out.destroy();
    return bytes;
}

function differing(a, b) {
    let n = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
    return n;
}

const quantile = (xs, q) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

async function run(label, frame) {
    // The library's variants: the pass drawn directly, or from its bundle. Their calls are the library's to count.
    pass.bundle = label === 'B' ? true : undefined;
    const recordings = pass.bundleRecords;
    for (let f = 0; f < WARM; f++) { frame(); await device.queue.onSubmittedWorkDone(); }
    calls = 0;
    frame();
    const callsPerFrame = calls;
    await device.queue.onSubmittedWorkDone();
    const ms = [];
    for (let f = 0; f < FRAMES; f++) {
        const t0 = performance.now();
        frame();
        ms.push(performance.now() - t0);
        await device.queue.onSubmittedWorkDone();
    }
    const library = label === 'N' || label === 'B' || label === 'NX' || label.startsWith('LX') || label === 'LP';
    const out = { label, median: quantile(ms, 0.5), p95: quantile(ms, 0.95), calls: library ? undefined : callsPerFrame };
    if (label === 'B') out.recordings = pass.bundleRecords - recordings;
    pass.bundle = undefined;
    return out;
}

const rows = [];
function report(scene, n, r) {
    rows.push({ scene, n, ...r });
    log(`  ${scene} N=${String(n).padEnd(5)} ${r.label.padEnd(4)} median ${r.median.toFixed(3)} ms  p95 ${r.p95.toFixed(3)} ms  ` +
        `${r.calls === undefined ? '' : `${r.calls} calls`}${r.recordings === undefined ? '' : `${r.recordings} recording(s) over ${WARM + 1 + FRAMES} frames`}`);
}

function clearScene(owned) {
    for (const batch of [...pass.batches]) engine.clearBatch(pass, batch);
    for (const buffer of owned) buffer.destroy();
    snap = []; bundle = null;
}

for (const n of SIZES) {
    let reference = null;
    const sets = LIBRARY
        ? [['T', sceneT, ['L0', 'N', 'B', 'L3x']], ['A', sceneA, ['L0', 'N', 'B', 'L3x']], ['S', sceneS, ['N', 'B', 'L3x']]]
        : [['T', sceneT, ['L0', 'L1', 'L2', 'L3', 'L3x']], ['A', sceneA, ['L0', 'L1', 'L2', 'L3', 'L3x']], ['S', sceneS, ['L1', 'L2', 'L3', 'L3x']]];
    for (const [scene, make, all] of sets) {
        const variants = ONLY.length ? ONLY.filter((v) => scene !== 'S' || v !== 'L0') : all;
        if (ONLY.some((v) => !(v in VARIANTS))) throw new Error(`variants: one of ${ONLY.join(', ')} is not a variant`);
        if (ONLY.includes('NX') && !LIBRARY) throw new Error('NX is the library\'s loop: give library=1 too');
        const owned = make(n);
        let own = null;
        for (const v of variants) {
            snap = []; bundle = null;
            if (v === 'L3x') record(pass.batches);
            const r = await run(v, VARIANTS[v]);
            if (v === 'L3' || v === 'L3x') r.record = recordMs;
            report(scene, n, r);
            if (optimizationStatus) {
                const f = { L1: encodeBatches, L2: encodeBatches, LP: loopLP, LX: loopLX, LXa: loopLXa, LXb: loopLXb, LXc: loopLXc, LXd: loopLXd, LXe: loopLXe, LXf: loopLXf, LXg: loopLXg, LXh: loopLXh, LXi: loopLXi, N: engine.renderPipeline.encodeBatches, NX: engine.renderPipeline.encodeBatches, B: engine.renderPipeline.bundleFor }[v];
                if (f) log(`  ${scene} N=${String(n).padEnd(5)} ${v.padEnd(4)} its loop: ${statusOf(f)}`);
            }
            if (v === 'B') check(`DLG7 ${scene} N=${n} the library's bundle records once and then replays`, r.recordings === 1, `${r.recordings} recordings`);
            const pic = await picture();
            if (scene === 'T' && (v === 'L0' || reference === null)) {
                reference = pic;
                // A picture equal to another proves nothing if both are the clear colour: most of the grid is drawn.
                let drawn = 0;
                for (let i = 0; i < pic.length; i += 4) if (pic[i] !== pic[0] || pic[i + 1] !== pic[1] || pic[i + 2] !== pic[2]) drawn++;
                check(`DL1 T N=${n} L0 draws the grid`, drawn > W * H * 0.2, `${(100 * drawn / (W * H)).toFixed(1)} % of pixels drawn`);
                await saveImage(`dl1-T-${n}`, pic, W, H);
            }
            if (own === null) own = pic;
            const against = scene === 'A' ? own : reference;
            const diff = differing(pic, against);
            check(`DL1 ${scene} N=${n} ${v} draws ${scene === 'A' ? "A's first variant's" : "T's L0"} picture`, diff === 0, `${diff} bytes differ`);
        }
        // What the check alone costs a frame, over the same batches (L3's minus L3x's, measured directly).
        record(pass.batches);
        const t0 = performance.now();
        let same = true;
        for (let f = 0; f < FRAMES; f++) same = unchanged(pass.batches) && same;
        const checkMs = (performance.now() - t0) / FRAMES;
        log(`  ${scene} N=${String(n).padEnd(5)} the check alone ${(checkMs * 1000).toFixed(1)} µs a frame; recording ${recordMs.toFixed(2)} ms`);
        rows.push({ scene, n, label: 'check', median: checkMs, record: recordMs });
        check(`DL1 ${scene} N=${n} the check finds nothing changed`, same);
        // And that it sees a change: a field of the last batch, set back after.
        const last = pass.batches[pass.batches.length - 1], was = last.indexCount;
        last.indexCount = was - 3;
        check(`DL1 ${scene} N=${n} the check sees one field of one batch change`, !unchanged(pass.batches));
        last.indexCount = was;
        clearScene(owned);
    }
}

globalThis.__DL1_ROWS__ = rows;
if (!inBrowser && globalThis.process?.env?.NG_DL1_JSON) {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(globalThis.process.env.NG_DL1_JSON, JSON.stringify({ adapter: info, rows }, null, 1));
}
log('DL1 done');
await finish(LIBRARY ? 'DLG7: every variant drew its reference picture, and the bundle was recorded once a scene.' : 'DL1: every variant drew its reference picture.');
