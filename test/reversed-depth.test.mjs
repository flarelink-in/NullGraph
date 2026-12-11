// A reversed depth, phase R1: the core (docs/reversed-depth-design.md §6, §10).
//
// A real NullGraph over a mock device that RECORDS its textures, pipelines and passes, as core-requests.test.mjs
// does: the questions are "what did the engine ask the device for" and "what did it refuse", which a rendered image
// does not answer. The device half is RZ1 in test/depth-gpu/run.js.
//   npm run build:lib && node test/reversed-depth.test.mjs
//
//   RD1 (P1)  the camera's reversed projection: depth 1 at the near plane, 0 at the far; the other rows untouched
//   RD2 (P2)  its six frustum planes are the standard projection's, near and far swapped
//   RD3 (P4)  an engine without the option builds what 1.3.5 built, and a camera without it is 1.3.5's
//   RD4 (P3)  the defaults on a reversed target: 'greater', the target's format, a clear to 0
//   RD5 (P7)  every refusal, its message verbatim

import { mat4 } from 'gl-matrix';

globalThis.GPUBufferUsage = globalThis.GPUBufferUsage ?? {
    MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32,
    UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512,
};
globalThis.GPUTextureUsage = globalThis.GPUTextureUsage ?? {
    COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16,
};

const { NullGraph, Camera, RenderPassNode, CAMERA_LAYOUT } = await import('../dist/index.js');

// init announces the GPU it got; against mock devices that is noise.
const log = console.log;
console.log = (...a) => { if (!/^NullGraph: (Using GPU|Adopted)/.test(String(a[0]))) log(...a); };

let failures = 0;
async function check(name, fn) {
    try { await fn(); log(`  ok    ${name}`); }
    catch (e) { failures++; log(`  FAIL  ${name}\n        ${e.message}`); }
}
function assert(v, m) { if (!v) throw new Error(m); }
function throws(fn, message, label) {
    let error = null;
    try { fn(); } catch (e) { error = e; }
    if (!error) throw new Error(`${label}: expected "${message}", got no throw`);
    if (error.message !== message) throw new Error(`${label}: expected\n          "${message}"\n        got\n          "${error.message}"`);
}
async function rejects(fn, message, label) {
    let error = null;
    try { await fn(); } catch (e) { error = e; }
    if (!error) throw new Error(`${label}: expected "${message}", got no rejection`);
    if (error.message !== message) throw new Error(`${label}: expected\n          "${message}"\n        got\n          "${error.message}"`);
}

/** A device that records the textures, render pipelines and render passes the engine asks for. */
function mockDevice() {
    const rec = { textures: [], renderPipelines: [], renderPipelinesAsync: [], renderPasses: [], bindGroups: [] };
    const pipeline = (descriptor) => ({ descriptor, getBindGroupLayout: (group) => ({ group }) });
    const device = {
        features: new Set(),
        adapterInfo: { vendor: 'mock' },
        limits: { maxComputeWorkgroupsPerDimension: 65535 },
        createBuffer: (d) => ({ ...d, getMappedRange: () => new ArrayBuffer(d.size), unmap() {}, destroy() {} }),
        createTexture: (d) => { const tex = { ...d, createView: () => ({ texture: tex }), destroy() {} }; rec.textures.push(tex); return tex; },
        createSampler: () => ({}),
        createShaderModule: (d) => ({ code: d.code, label: d.label }),
        createRenderPipeline: (d) => { rec.renderPipelines.push(d); return pipeline(d); },
        createRenderPipelineAsync: (d) => { rec.renderPipelinesAsync.push(d); return Promise.resolve(pipeline(d)); },
        createComputePipeline: (d) => pipeline(d),
        createBindGroup: (d) => { rec.bindGroups.push(d); return { descriptor: d }; },
        pushErrorScope: () => {},
        popErrorScope: () => Promise.resolve(null),
        createCommandEncoder: () => ({
            beginRenderPass: (d) => {
                rec.renderPasses.push(d);
                return {
                    setPipeline() {}, setBindGroup() {}, setViewport() {}, setScissorRect() {}, setVertexBuffer() {}, setIndexBuffer() {},
                    draw() {}, drawIndexed() {}, drawIndexedIndirect() {}, end() {},
                };
            },
            beginComputePass: () => ({ setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, dispatchWorkgroupsIndirect() {}, end() {} }),
            finish: () => ({}),
        }),
        queue: { writeBuffer() {}, writeTexture() {}, submit() {} },
        destroy() {},
    };
    return { device, rec };
}

async function engineOnMock(options = {}) {
    const mock = mockDevice();
    const engine = new NullGraph();
    const res = await engine.init(null, { device: mock.device, width: 64, height: 32, ...options });
    assert(res.success, `init failed: ${res.error}`);
    return { engine, mock };
}

const SHADER = `@vertex fn vs_main() -> @builtin(position) vec4f { return vec4f(0.0); }
@fragment fn fs_main() -> @location(0) vec4f { return vec4f(1.0); }`;
const BASE = { shaderCode: SHADER, strideFloats: 4, maxInstances: 1 };
const color = () => [{ view: {}, loadOp: 'clear', storeOp: 'store' }];
/** A pass of its own with a depth attachment cleared to `clear`, its config's other fields as given. */
const ownPass = (engine, name, clear, extra = {}) => engine.createPass({
    name, isMainScreenPass: false, colorAttachments: color(),
    depthStencilAttachment: { view: {}, depthClearValue: clear, depthLoadOp: 'clear', depthStoreOp: 'store' }, ...extra,
});
const depthState = (mock) => mock.rec.renderPipelines.at(-1).depthStencil;

const NEARS = [0.05, 0.2, 0.5];
const FAR = 8000;
const P = CAMERA_LAYOUT.proj;

/** Clip-space depth z/w of a point s metres along the view axis, through a column-major projection, in f64. */
function depthAt(proj, s) {
    const z = -s;
    return (proj[10] * z + proj[14]) / (proj[11] * z + proj[15]);
}

// ---------------------------------------------------------------------------
// RD1 (P1): the projection.
// ---------------------------------------------------------------------------

await check('RD1 (P1): a reversed camera writes depth 1 at the near plane and 0 at the far, and changes only the depth row', async () => {
    for (const near of NEARS) {
        const std = new Camera(60, 1.5, near, FAR), rev = new Camera(60, 1.5, near, FAR, { reversedDepth: true });
        assert(rev.reversedDepth === true && std.reversedDepth === false, 'the field');
        const p = rev.bufferData.subarray(P, P + 16), q = std.bufferData.subarray(P, P + 16);
        const dn = depthAt(p, near), df = depthAt(p, FAR);
        // One f32 ulp at 1 (2⁻²³) for the near plane; the far plane is a difference of two rounded terms ~n/(f − n).
        assert(Math.abs(dn - 1) <= 2 ** -23, `near ${near}: d(n) = ${dn}`);
        assert(Math.abs(df) <= 1e-9, `near ${near}: d(f) = ${df}`);
        assert(p[10] === Math.fround(near / (FAR - near)) && p[14] === Math.fround((near * FAR) / (FAR - near)), `near ${near}: [10], [14] = ${p[10]}, ${p[14]}`);
        for (let i = 0; i < 16; i++) {
            if (i === 10 || i === 14) continue;
            assert(p[i] === q[i], `near ${near}: proj[${i}] ${p[i]} is not the standard ${q[i]}`);
        }
        // The convention's sign (NullGraph.updateCamera reads it): negative standard, positive reversed.
        assert(q[10] < 0 && p[10] > 0, `near ${near}: signs ${q[10]}, ${p[10]}`);
        // d_rev = 1 − d_std, through each camera's own f32 matrix.
        for (const s of [near, 1, 12, 100, 3000, FAR]) {
            const sum = depthAt(p, s) + depthAt(q, s);
            assert(Math.abs(sum - 1) <= 1e-6, `near ${near}, s ${s}: d_rev + d_std = ${sum}`);
        }
    }
});

await check('RD1 (P1): the inverses invert, and the block holds the reversed matrices and the scalars at CAMERA_LAYOUT\'s offsets', async () => {
    const eye = [2070.37 + 9, 11.83 + 1, 3039.61 + 8], at = [2070.37, 11.83, 3039.61];
    for (const near of NEARS) {
        const cam = new Camera(75, 16 / 9, near, FAR, { reversedDepth: true });
        cam.updateView(eye, at);
        const b = cam.bufferData;
        // P·P⁻¹ in f64 from the f32 block.
        const prod = mat4.multiply(new Float64Array(16), b.subarray(P, P + 16), b.subarray(CAMERA_LAYOUT.invProj, CAMERA_LAYOUT.invProj + 16));
        for (let i = 0; i < 16; i++) assert(Math.abs(prod[i] - (i % 5 === 0 ? 1 : 0)) <= 1e-6, `near ${near}: P·P⁻¹[${i}] = ${prod[i]}`);
        // A point in front of the eye, through viewProj and back through invViewProj (the world is 3 km out).
        const vp = b.subarray(CAMERA_LAYOUT.viewProj, CAMERA_LAYOUT.viewProj + 16), ivp = b.subarray(CAMERA_LAYOUT.invViewProj, CAMERA_LAYOUT.invViewProj + 16);
        const clip = [0, 0, 0, 0], back = [0, 0, 0, 0];
        const mul = (m, v, out) => { for (let r = 0; r < 4; r++) out[r] = m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r] * v[3]; };
        mul(vp, [...at, 1], clip);
        const d = clip[2] / clip[3];
        assert(d > 0 && d < 1, `near ${near}: the target's depth ${d}`);
        mul(ivp, [clip[0] / clip[3], clip[1] / clip[3], d, 1], back);
        for (let k = 0; k < 3; k++) assert(Math.abs(back[k] / back[3] - at[k]) <= 0.05, `near ${near}: unprojected ${k} ${back[k] / back[3]} vs ${at[k]}`);
        assert(b[CAMERA_LAYOUT.near] === Math.fround(near) && b[CAMERA_LAYOUT.far] === FAR, `near ${near}: scalars`);
    }
});

await check('RD1 (P1): the field is read by updateProjection, both ways; a reversed camera refuses an infinite far plane', async () => {
    const cam = new Camera(60, 1, 0.2, FAR);
    assert(cam.bufferData[P + 10] < 0, 'made standard');
    cam.reversedDepth = true;
    cam.updateProjection(1);
    assert(cam.bufferData[P + 10] > 0, 'reversed by the field');
    cam.reversedDepth = false;
    cam.updateProjection(1);
    assert(cam.bufferData[P + 10] < 0, 'standard again');
    throws(() => new Camera(60, 1, 0.2, Infinity, { reversedDepth: true }), 'Camera: a reversed depth needs a finite far plane, not Infinity.', 'infinite far');
    // A standard camera keeps gl-matrix's infinite far, as before.
    const inf = new Camera(60, 1, 0.2, Infinity);
    assert(inf.bufferData[P + 10] === -1, `standard infinite far ${inf.bufferData[P + 10]}`);
});

// ---------------------------------------------------------------------------
// RD2 (P2): the frustum.
// ---------------------------------------------------------------------------

/** A seeded random in [0, 1). */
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

/** The six ZO planes of a column-major viewProj (Gribb–Hartmann), normalized, in f64. */
function planes(m) {
    const row = (r) => [m[r], m[4 + r], m[8 + r], m[12 + r]];
    const [r0, r1, r2, r3] = [row(0), row(1), row(2), row(3)];
    const add = (a, b, k) => a.map((v, i) => v + k * b[i]);
    return [add(r3, r0, 1), add(r3, r0, -1), add(r3, r1, 1), add(r3, r1, -1), r2, add(r3, r2, -1)].map(p => {
        const len = Math.hypot(p[0], p[1], p[2]);
        return p.map(v => v / len);
    });
}

await check('RD2 (P2): the reversed projection\'s six planes are the standard\'s, near and far swapped, for 100 eyes up to 4 km out', async () => {
    const rand = random(25);
    let worst = 0;
    for (let k = 0; k < 100; k++) {
        const near = NEARS[k % 3];
        const eye = [(rand() - 0.5) * 8000, rand() * 300, (rand() - 0.5) * 8000];
        const at = [eye[0] + (rand() - 0.5) * 50, eye[1] + (rand() - 0.5) * 20, eye[2] + (rand() - 0.5) * 50];
        // In f64: the projections as Camera makes them, before their f32 rounding (RD1 pins that rounding).
        const v = mat4.lookAt(new Float64Array(16), eye, at, [0, 1, 0]);
        const std = mat4.perspectiveZO(new Float64Array(16), Math.PI / 3, 1.5, near, FAR);
        const rev = Float64Array.from(std);
        rev[10] = near / (FAR - near);
        rev[14] = (near * FAR) / (FAR - near);
        const a = planes(mat4.multiply(new Float64Array(16), std, v)), b = planes(mat4.multiply(new Float64Array(16), rev, v));
        // left, right, bottom, top the same; the standard near (row 2) is the reversed far (row 3 − row 2), and back.
        const pairs = [[0, 0], [1, 1], [2, 2], [3, 3], [4, 5], [5, 4]];
        for (const [i, j] of pairs) {
            for (let c = 0; c < 4; c++) {
                const err = Math.abs(a[i][c] - b[j][c]) / (c === 3 ? Math.max(1, Math.abs(a[i][c])) : 1);
                worst = Math.max(worst, err);
                assert(err <= 1e-6, `eye ${k}: standard plane ${i} vs reversed ${j}, component ${c}: ${a[i][c]} vs ${b[j][c]}`);
            }
        }
    }
    log(`        worst difference ${worst.toExponential(1)}`);
});

// ---------------------------------------------------------------------------
// RD3 (P4): nothing changes without the option.
// ---------------------------------------------------------------------------

await check('RD3 (P4): without the option, the depth texture, the main pass\'s clear and every default are 1.3.5\'s', async () => {
    const { engine, mock } = await engineOnMock({ samplableDepth: true });
    assert(engine.reversedDepth === false && engine.depthFormat === 'depth24plus', `engine ${engine.reversedDepth} ${engine.depthFormat}`);
    const depth = mock.rec.textures.find(t => String(t.format).startsWith('depth'));
    assert(depth.format === 'depth24plus' && depth.usage === (GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING), `texture ${depth.format} ${depth.usage}`);
    const screen = engine.createPass({ name: 'screen', isMainScreenPass: true });
    assert(screen.depthClearValue === 1 && screen.reversedDepth === false, `main pass ${screen.depthClearValue} ${screen.reversedDepth}`);
    engine.render([screen]);
    const att = mock.rec.renderPasses.at(-1).depthStencilAttachment;
    assert(att.depthClearValue === 1 && att.depthLoadOp === 'clear' && att.depthStoreOp === 'store', `attachment ${JSON.stringify(att)}`);
    // The defaults, on the main pass, on a pass of its own, and for { depth }.
    engine.createBatch(screen, BASE);
    assert(JSON.stringify(depthState(mock)) === '{"depthWriteEnabled":true,"depthCompare":"less","format":"depth24plus"}', `main ${JSON.stringify(depthState(mock))}`);
    engine.createBatch(ownPass(engine, 'own', 1), BASE);
    assert(JSON.stringify(depthState(mock)) === '{"depthWriteEnabled":true,"depthCompare":"less","format":"depth24plus"}', `own ${JSON.stringify(depthState(mock))}`);
    await engine.compileRenderPipelineAsync({ depth: true }, { shaderCode: SHADER });
    const z = mock.rec.renderPipelinesAsync.at(-1).depthStencil;
    assert(z.depthCompare === 'less' && z.format === 'depth24plus', `targets ${JSON.stringify(z)}`);
    // 1.3.1's reverse-Z by hand on a standard engine (core guide; R9): a main pass cleared to 0, and a camera
    // whose depth is reversed, are still accepted.
    const byHand = engine.createPass({ name: 'by hand', isMainScreenPass: true, depthClearValue: 0 });
    engine.render([byHand]);
    assert(mock.rec.renderPasses.at(-1).depthStencilAttachment.depthClearValue === 0, 'a main pass cleared to 0 by hand');
    engine.updateCamera(new Camera(60, 1, 0.2, FAR, { reversedDepth: true }));
    engine.updateCamera(new Camera(60, 1, 0.2, FAR));
    // A pass node made outside createPass draws as before.
    const loose = new RenderPassNode({ name: 'loose', isMainScreenPass: true });
    engine.render([loose]);
    assert(mock.rec.renderPasses.at(-1).depthStencilAttachment.depthClearValue === 1, 'a loose main pass');
});

await check('RD3 (P4): a camera without the option is gl-matrix\'s perspectiveZO, entry for entry', async () => {
    for (const near of NEARS) {
        const cam = new Camera(75, 16 / 9, near, FAR);
        const want = mat4.perspectiveZO(mat4.create(), (75 * Math.PI) / 180, 16 / 9, near, FAR);
        for (let i = 0; i < 16; i++) assert(cam.bufferData[P + i] === want[i], `near ${near}: proj[${i}] ${cam.bufferData[P + i]} vs ${want[i]}`);
    }
});

// ---------------------------------------------------------------------------
// RD4 (P3): the defaults on a reversed target.
// ---------------------------------------------------------------------------

await check('RD4 (P3): a reversed engine makes its depth texture depth32float, also after a resize, and says so', async () => {
    const { engine, mock } = await engineOnMock({ reversedDepth: true, samplableDepth: true });
    assert(engine.reversedDepth === true && engine.depthFormat === 'depth32float', `engine ${engine.reversedDepth} ${engine.depthFormat}`);
    const depths = () => mock.rec.textures.filter(t => String(t.format).startsWith('depth'));
    assert(depths().length === 1 && depths()[0].format === 'depth32float', `texture ${depths().map(t => t.format)}`);
    assert(depths()[0].usage === (GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING), `usage ${depths()[0].usage}`);
    engine.resize(80, 40);
    assert(depths().length === 2 && depths()[1].format === 'depth32float' && depths()[1].size[0] === 80, `resized ${depths().map(t => `${t.format} ${t.size}`)}`);
});

await check('RD4 (P3): its main pass clears to 0 and its batches compare greater in depth32float; an own reversed pass likewise', async () => {
    const { engine, mock } = await engineOnMock({ reversedDepth: true });
    const screen = engine.createPass({ name: 'screen', isMainScreenPass: true });
    assert(screen.depthClearValue === 0 && screen.reversedDepth === true && screen.depthFormat === 'depth32float', `node ${screen.depthClearValue} ${screen.reversedDepth} ${screen.depthFormat}`);
    engine.render([screen]);
    assert(mock.rec.renderPasses.at(-1).depthStencilAttachment.depthClearValue === 0, 'the recorded clear');
    assert(engine.createPass({ name: 'zero', isMainScreenPass: true, depthClearValue: 0 }).depthClearValue === 0, 'a clear of 0 given');
    engine.createBatch(screen, BASE);
    assert(JSON.stringify(depthState(mock)) === '{"depthWriteEnabled":true,"depthCompare":"greater","format":"depth32float"}', `main ${JSON.stringify(depthState(mock))}`);
    // Given state is WebGPU's, literally.
    engine.createBatch(screen, { ...BASE, depthCompare: 'greater-equal', depthWriteEnabled: false, depthFormat: 'depth32float' });
    assert(depthState(mock).depthCompare === 'greater-equal' && depthState(mock).depthWriteEnabled === false, 'given compare');
    engine.createBatch(screen, { ...BASE, depthCompare: 'always' });
    assert(depthState(mock).depthCompare === 'always', 'always');
    // A pass of its own that holds the camera's depth, with and without a declared format.
    const own = ownPass(engine, 'own', 0, { reversedDepth: true, depthFormat: 'depth32float' });
    assert(own.reversedDepth === true && own.depthFormat === 'depth32float', 'own node');
    engine.createBatch(own, BASE);
    assert(depthState(mock).depthCompare === 'greater' && depthState(mock).format === 'depth32float', `own ${JSON.stringify(depthState(mock))}`);
    engine.createBatch(ownPass(engine, 'own24', 0, { reversedDepth: true }), BASE);
    assert(depthState(mock).depthCompare === 'greater' && depthState(mock).format === 'depth24plus', `own24 ${JSON.stringify(depthState(mock))}`);
    // An attachment that loads keeps what is there: no clear to check.
    ownPass(engine, 'loads', undefined, { reversedDepth: true, depthStencilAttachment: { view: {}, depthLoadOp: 'load', depthStoreOp: 'store' } });
    // A pass without depth: nothing to compare.
    engine.createBatch(engine.createPass({ name: 'flat', isMainScreenPass: false, colorAttachments: color() }), BASE);
    assert(mock.rec.renderPipelines.at(-1).depthStencil === undefined, 'no depth state without depth');
    // compileRenderPipelineAsync, for the main pass and for { depth, reversedDepth }.
    await engine.compileRenderPipelineAsync(screen, { shaderCode: SHADER });
    let z = mock.rec.renderPipelinesAsync.at(-1).depthStencil;
    assert(z.depthCompare === 'greater' && z.format === 'depth32float', `compiled for the screen ${JSON.stringify(z)}`);
    await engine.compileRenderPipelineAsync({ depth: true, reversedDepth: true }, { shaderCode: SHADER, depthFormat: 'depth32float' });
    z = mock.rec.renderPipelinesAsync.at(-1).depthStencil;
    assert(z.depthCompare === 'greater' && z.format === 'depth32float', `compiled for { depth, reversedDepth } ${JSON.stringify(z)}`);
    // The async batch path takes the same defaults.
    await engine.createBatchAsync(own, BASE);
    z = mock.rec.renderPipelinesAsync.at(-1).depthStencil;
    assert(z.depthCompare === 'greater' && z.format === 'depth32float', `createBatchAsync ${JSON.stringify(z)}`);
});

await check('RD4 (P3): batches through another camera (a cascade\'s, a probe\'s) keep their own pass\'s defaults on either engine', async () => {
    const { engine, mock } = await engineOnMock({ reversedDepth: true });
    const lightCamera = engine.device.createBuffer({ size: 432, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    // A light's standard depth on a reversed engine: 'less', as before.
    engine.createBatch(ownPass(engine, 'cascade', 1), { ...BASE, cameraBuffer: lightCamera, depthOnly: true });
    assert(depthState(mock).depthCompare === 'less' && depthState(mock).format === 'depth24plus', `cascade ${JSON.stringify(depthState(mock))}`);
    // A reversed pass of its own on a standard engine, through its own camera.
    const std = await engineOnMock();
    const own = std.engine.device.createBuffer({ size: 432, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    std.engine.createBatch(ownPass(std.engine, 'mirror', 0, { reversedDepth: true, depthFormat: 'depth32float' }), { ...BASE, cameraBuffer: own });
    assert(depthState(std.mock).depthCompare === 'greater' && depthState(std.mock).format === 'depth32float', `mirror ${JSON.stringify(depthState(std.mock))}`);
});

// ---------------------------------------------------------------------------
// RD5 (P7): the refusals.
// ---------------------------------------------------------------------------

await check('RD5 (P7): updateCamera refuses a standard camera on a reversed engine, and takes a reversed one', async () => {
    const { engine } = await engineOnMock({ reversedDepth: true });
    throws(() => engine.updateCamera(new Camera(60, 1, 0.2, FAR)), 'NullGraph.updateCamera: this engine\'s depth is reversed; make the camera with { reversedDepth: true }.', 'standard camera');
    engine.updateCamera(new Camera(60, 1, 0.2, FAR, { reversedDepth: true }));
    // Judged by the matrix uploaded: the field changed without updateProjection is still a standard camera.
    const stale = new Camera(60, 1, 0.2, FAR);
    stale.reversedDepth = true;
    throws(() => engine.updateCamera(stale), 'NullGraph.updateCamera: this engine\'s depth is reversed; make the camera with { reversedDepth: true }.', 'stale field');
});

await check('RD5 (P7): a pass\'s reversedDepth and depthFormat are refused on a main-screen pass and without a depth attachment', async () => {
    const { engine } = await engineOnMock({ reversedDepth: true });
    for (const field of [{ reversedDepth: true }, { reversedDepth: false }, { depthFormat: 'depth32float' }]) {
        throws(() => engine.createPass({ name: 'screen', isMainScreenPass: true, ...field }),
            'RenderPassNode "screen": a main-screen pass takes the engine\'s depth; give reversedDepth to init.', `main ${JSON.stringify(field)}`);
        throws(() => engine.createPass({ name: 'flat', isMainScreenPass: false, colorAttachments: color(), ...field }),
            'RenderPassNode "flat": reversedDepth and depthFormat describe a depthStencilAttachment; this pass has none.', `flat ${JSON.stringify(field)}`);
    }
    // The node refuses them alone, without an engine.
    throws(() => new RenderPassNode({ name: 'n', isMainScreenPass: false, reversedDepth: true }),
        'RenderPassNode "n": reversedDepth and depthFormat describe a depthStencilAttachment; this pass has none.', 'node');
});

await check('RD5 (P7): a reversed depth cleared to anything but 0 is refused: the main pass, a pass of its own, a main pass changed later', async () => {
    const { engine } = await engineOnMock({ reversedDepth: true });
    throws(() => engine.createPass({ name: 'screen', isMainScreenPass: true, depthClearValue: 1 }),
        'RenderPassNode "screen": a reversed depth clears to 0, its far plane, not 1.', 'main given 1');
    throws(() => ownPass(engine, 'own', 1, { reversedDepth: true }),
        'RenderPassNode "own": a reversed depth clears to 0, its far plane, not 1.', 'own cleared to 1');
    throws(() => ownPass(engine, 'half', 0.5, { reversedDepth: true }),
        'RenderPassNode "half": a reversed depth clears to 0, its far plane, not 0.5.', 'own cleared to 0.5');
    const screen = engine.createPass({ name: 'later', isMainScreenPass: true });
    screen.depthClearValue = 1;
    throws(() => engine.render([screen]), 'RenderPassNode "later": a reversed depth clears to 0, its far plane, not 1.', 'changed later');
    // A node made outside createPass keeps its default of 1, and is refused when drawn.
    throws(() => engine.render([new RenderPassNode({ name: 'loose', isMainScreenPass: true })]),
        'RenderPassNode "loose": a reversed depth clears to 0, its far plane, not 1.', 'loose node');
    // A standard pass of its own may still clear to anything: P4.
    ownPass(engine, 'standard', 0.25);
});

await check('RD5 (P7): a depth format that is not its pass\'s is refused, by createBatch and by the compile alike', async () => {
    const { engine } = await engineOnMock({ reversedDepth: true });
    const screen = engine.createPass({ name: 'screen', isMainScreenPass: true });
    throws(() => engine.createBatch(screen, { ...BASE, label: 'b', depthFormat: 'depth24plus' }),
        'batch "b": a main-screen pass draws into the engine\'s depth32float texture, not depth24plus.', 'main');
    await rejects(() => engine.compileRenderPipelineAsync(screen, { shaderCode: SHADER, label: 'p', depthFormat: 'depth24plus' }),
        'render pipeline "p": a main-screen pass draws into the engine\'s depth32float texture, not depth24plus.', 'main compiled');
    const own = ownPass(engine, 'own', 0, { reversedDepth: true, depthFormat: 'depth32float' });
    throws(() => engine.createBatch(own, { ...BASE, label: 'c', depthFormat: 'depth24plus' }),
        'batch "c": this pass\'s depth is depth32float, not depth24plus.', 'own');
    // A pass that declared no format takes any, as before.
    engine.createBatch(ownPass(engine, 'free', 0, { reversedDepth: true }), { ...BASE, depthFormat: 'depth16unorm' });
    await rejects(() => engine.compileRenderPipelineAsync({ depth: false, reversedDepth: true }, { shaderCode: SHADER, label: 'q' }),
        'render pipeline "q": reversedDepth describes a depth target; this one has none.', 'targets without depth');
});

await check('RD5 (P7): a batch through the engine\'s camera into a depth of the other convention is refused, compiled pipeline or not', async () => {
    const { engine } = await engineOnMock({ reversedDepth: true });
    const standard = ownPass(engine, 'scene', 1);
    const message = (label) => `batch "${label}": it projects with the engine's reversed camera into a standard pass; give the pass reversedDepth: true.`;
    throws(() => engine.createBatch(standard, { ...BASE, label: 'a' }), message('a'), 'default camera');
    throws(() => engine.createBatch(standard, { ...BASE, label: 'b', cameraBuffer: engine.ctx.cameraUniformBuffer }), message('b'), 'the engine\'s camera named');
    throws(() => engine.createBatch(standard, { ...BASE, label: 'c', depthCompare: 'always', depthWriteEnabled: false }), message('c'), 'whatever the compare');
    const pipeline = await engine.compileRenderPipelineAsync({ depth: true }, { shaderCode: SHADER });
    throws(() => engine.createBatch(standard, { label: 'd', pipeline, strideFloats: 4, maxInstances: 1 }), message('d'), 'a compiled pipeline');
    await rejects(() => engine.createBatchAsync(standard, { ...BASE, label: 'e' }), message('e'), 'createBatchAsync');
    // The other way round, on a standard engine.
    const std = await engineOnMock();
    throws(() => std.engine.createBatch(ownPass(std.engine, 'mirror', 0, { reversedDepth: true }), { ...BASE, label: 'f' }),
        'batch "f": it projects with the engine\'s standard camera into a reversed pass; give the pass reversedDepth: false.', 'standard engine');
    // Not refused: a pass without depth, and a batch through another camera.
    engine.createBatch(engine.createPass({ name: 'flat', isMainScreenPass: false, colorAttachments: color() }), BASE);
    const other = engine.device.createBuffer({ size: 432, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    engine.createBatch(standard, { ...BASE, cameraBuffer: other });
});

log(failures === 0 ? '\nAll reversed-depth core tests passed.' : `\n${failures} test(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
