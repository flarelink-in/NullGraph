// GM2 of docs/terrain-corridor-design.md §10 (NG-46): DynamicGeometryManager's uploads on a real device. Two meshes go
// up as views into one vertex buffer and one index buffer, the second with an odd uint16 index count, and are read back
// by drawing them: the manager's buffers are VERTEX/INDEX | COPY_DST, not COPY_SRC, so a point list draws one pixel per
// vertex the indices reach, at x = the vertex's slot (an indexed draw's vertex_index is the index plus baseVertex), into
// two rgba32float targets that hold its six floats. Nothing is blended or interpolated, so the floats come back exact.
// GM1 (test/geometry-dynamic.test.mjs) is the unit half, on a fake device.
//
//   npm run build:lib && node test/gpu/run-harness.mjs test/geometry-gpu/run.js __GEOMETRY_GPU_RESULTS__
//   (or npm run test:gpu -- --only geometry)

import { DynamicGeometryManager } from '../../dist/geometry.js';
import { harnessEnv } from '../gpu/harness-env.mjs';

const { log, check, fatal, finish } = harnessEnv('__GEOMETRY_GPU_RESULTS__');

const adapter = await navigator.gpu?.requestAdapter();
if (!adapter) { fatal('no adapter'); throw new Error('no WebGPU adapter'); }
const device = await adapter.requestDevice();
const info = adapter.info ?? {};
log(`GM2 on ${[info.vendor, info.architecture, info.description].filter(Boolean).join(' ') || 'an unnamed adapter'}`);

const W = 64, STRIDE = 6, SENTINEL = -7;

const SHADER = /* wgsl */`
struct V {
    @builtin(position) pos: vec4f,
    @location(0) @interpolate(flat) a: vec4f,
    @location(1) @interpolate(flat) b: vec4f,
};
struct F { @location(0) a: vec4f, @location(1) b: vec4f };
@vertex fn vs(@builtin(vertex_index) vi: u32, @location(0) p: vec3f, @location(1) q: vec3f) -> V {
    var o: V;
    o.pos = vec4f((f32(vi) + 0.5) / ${W}.0 * 2.0 - 1.0, 0.0, 0.0, 1.0);
    o.a = vec4f(p, f32(vi));
    o.b = vec4f(q, 1.0);
    return o;
}
@fragment fn fs(i: V) -> F { return F(i.a, i.b); }
`;

const module = device.createShaderModule({ code: SHADER });
const pipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module, entryPoint: 'vs', buffers: [{ arrayStride: STRIDE * 4, attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'float32x3' }] }] },
    fragment: { module, entryPoint: 'fs', targets: [{ format: 'rgba32float' }, { format: 'rgba32float' }] },
    primitive: { topology: 'point-list' },
});

/** Draw every mesh's indices as points; return the two targets' floats, W × 4 each. */
async function drawBack(m, meshes) {
    const targets = [0, 1].map(() => device.createTexture({ size: [W, 1], format: 'rgba32float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC }));
    const reads = [0, 1].map(() => device.createBuffer({ size: 256 * Math.ceil(W * 16 / 256), usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }));
    const enc = device.createCommandEncoder();
    const pass = enc.beginRenderPass({ colorAttachments: targets.map(t => ({ view: t.createView(), loadOp: 'clear', storeOp: 'store',
        clearValue: { r: SENTINEL, g: SENTINEL, b: SENTINEL, a: SENTINEL } })) });
    pass.setPipeline(pipeline);
    pass.setVertexBuffer(0, m.vbo);
    pass.setIndexBuffer(m.ibo, m.indexFormat);
    for (const o of meshes) pass.drawIndexed(o.indexCount, 1, o.firstIndex, o.baseVertex, 0);
    pass.end();
    targets.forEach((t, k) => enc.copyTextureToBuffer({ texture: t }, { buffer: reads[k], bytesPerRow: 256 * Math.ceil(W * 16 / 256) }, [W, 1]));
    device.queue.submit([enc.finish()]);
    const out = [];
    for (const r of reads) { await r.mapAsync(GPUMapMode.READ); out.push(new Float32Array(r.getMappedRange().slice(0, W * 16))); r.unmap(); r.destroy(); }
    targets.forEach(t => t.destroy());
    return out;
}

/** Whether every vertex each mesh's indices reach came back as its view holds it, and no other slot was drawn. */
function compare(name, [A, B], meshes, views) {
    const drawn = new Set();
    let wrong = 0, first = '';
    meshes.forEach((o, n) => {
        const { v, i } = views[n];
        for (let k = 0; k < i.length; k++) {
            const local = i[k], slot = o.baseVertex + local;
            drawn.add(slot);
            const want = [v[local * STRIDE], v[local * STRIDE + 1], v[local * STRIDE + 2], slot, v[local * STRIDE + 3], v[local * STRIDE + 4], v[local * STRIDE + 5], 1];
            const got = [A[slot * 4], A[slot * 4 + 1], A[slot * 4 + 2], A[slot * 4 + 3], B[slot * 4], B[slot * 4 + 1], B[slot * 4 + 2], B[slot * 4 + 3]];
            if (want.some((x, q) => !Object.is(x, got[q]))) { wrong++; first ||= `mesh ${n} slot ${slot}: [${got}] not [${want}]`; }
        }
    });
    let stray = 0;
    for (let x = 0; x < W; x++) if (!drawn.has(x) && A[x * 4 + 3] !== SENTINEL) stray++;
    check(`${name}: each mesh's vertices and indices came back as its view holds them`, wrong === 0, wrong ? `${wrong} wrong; first ${first}` : `${drawn.size} vertices`);
    check(`${name}: no slot the indices do not reach was drawn`, stray === 0, stray ? `${stray} stray pixels` : '');
}

// one buffer each for both meshes' vertices and indices; each mesh is a view at an offset
async function viewsCase(name, maxVertices, Indices) {
    const m = new DynamicGeometryManager(device, maxVertices, 64, STRIDE);
    const all = new Float32Array((1 + 4 + 3) * STRIDE);
    for (let k = 0; k < all.length; k++) all[k] = 0.25 * k + 3;
    const va = all.subarray(STRIDE, 5 * STRIDE), vb = all.subarray(5 * STRIDE, 8 * STRIDE);
    const idx = new Indices([9, 0, 1, 2, 3, 2, 1, 0, 9]), ia = idx.subarray(1, 5), ib = idx.subarray(5, 8);   // 4, then an odd 3
    device.pushErrorScope('validation');
    let a, b, threw = null;
    try { a = m.addMesh('a', va, ia); b = m.addMesh('b', vb, ib); } catch (e) { threw = e; }   // writeBuffer throws on a size not a multiple of 4
    const err = await device.popErrorScope();
    check(`${name}: the uploads throw nothing and raise no validation error`, !threw && !err,
        threw ? `${threw.name}: ${threw.message}` : err ? err.message.split('\n')[0] : `index format ${m.indexFormat}`);
    if (threw) { m.vbo.destroy(); m.ibo.destroy(); return; }
    compare(name, await drawBack(m, [a, b]), [a, b], [{ v: va, i: ia }, { v: vb, i: ib }]);
    m.vbo.destroy(); m.ibo.destroy();
}

await viewsCase('uint16', 64, Uint16Array);
await viewsCase('uint32', 70000, Uint32Array);
await finish('GM2: DynamicGeometryManager uploads each view\'s own bytes on a real device.');
device.destroy();
