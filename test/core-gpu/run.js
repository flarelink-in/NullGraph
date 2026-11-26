// GPU integration tests for the core execution model — Cycle A (docs/handoff.md).
//
// The headless half (core-compute + core-headless, mock devices) pins WHICH commands the engine
// issues. These pin what a real device does with them:
//   C1  headless init: the main-screen pass draws into engine.screenTexture
//   C2  device adoption: an engine on someone else's device renders, and the owner keeps it
//   C3  zero copy: a buffer another library wrote drives instances, GPU-counted — the ONNX seam,
//       proven without ONNX Runtime (no model, no download, deterministic)
//   C4  indirect dispatch: a stage dispatches exactly the workgroup count a prior stage wrote,
//       inside one compute pass (RenderPipeline's "no barrier needed" comment, measured)
//   C5  a validation error names the stage it came from (labels)
//   C6  headless resize: the screen texture follows engine.resize
//   C7  limits: a created device gets the adapter's storage limits, unless autoNegotiate is off
//   C8  a GPUProfiler whose device is destroyed during its read drops the read, and throws nothing
//   C9  teardown: destroy() frees the engine's buffers and targets, never an adopted device or the
//       app's shared buffer; an engine that made its device destroys it
//   C10 (1.2.1) createBatchAsync draws; a WGSL error rejects in the device's words, raises nothing
//       uncaptured and allocates nothing
//   C11 (1.2.1) a PostChain's recompile and destroy() free its batches; removed stages and passes
//       are forgotten
//   RG1–RG11 (1.3.1) the engine requests of docs/axion-requests-design.md on a real device:
//       pipelines compiled once (RG1) and their failures (RG2); cull mode, front face, depth bias
//       (RG3); storage: false (RG4); the main pass's clears (RG5); vertexCount (RG6); PostChain's
//       asynchronous compile (RG7), its recompile and its pipeline cache (RG8); per-node timing
//       (RG9); Hi-Z rebuilt from a resized source (RG10); a caster the caller draws (RG11)
//
// Two hosts, one file (test/gpu/harness-env.mjs): `npm run test:gpu` (Node/Dawn), or
// `npm run dev:serve` → http://localhost:3000/test/core-gpu/. Both run headless (canvas null) —
// a browser can render without a canvas too, and that is part of what C1 claims.

import { NullGraph, PROGRESSION_LIMITS } from '../../dist/index.js';
import { GPUProfiler } from '../../dist/profiler.js';
import { harnessEnv } from '../gpu/harness-env.mjs';

const { log, check, fatal, finish } = harnessEnv('__CORE_GPU_RESULTS__');

const W = 64, H = 64;
const engine = new NullGraph();
const init = await engine.init(null, { width: W, height: H });
if (!init.success) {
    fatal(init.error);
    throw new Error(init.error);
}
const device = engine.device;

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

/** Read mip 0 of an rgba8unorm texture into tightly packed RGBA8, top row first. */
async function readRGBA8(texture, w, h) {
    const bpr = Math.ceil(w * 4 / 256) * 256;
    const buf = device.createBuffer({ size: bpr * h, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture }, { buffer: buf, bytesPerRow: bpr }, [w, h]);
    device.queue.submit([enc.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const src = new Uint8Array(buf.getMappedRange());
    const out = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) out.set(src.subarray(y * bpr, y * bpr + w * 4), y * w * 4);
    buf.unmap(); buf.destroy();
    return out;
}

async function readU32(buffer, count, dev = device) {
    const buf = dev.createBuffer({ size: count * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = dev.createCommandEncoder();
    enc.copyBufferToBuffer(buffer, 0, buf, 0, count * 4);
    dev.queue.submit([enc.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const out = new Uint32Array(buf.getMappedRange().slice(0));
    buf.unmap(); buf.destroy();
    return out;
}

const near = (a, b, tol = 1) => Math.abs(a - b) <= tol;
const px = (data, w, x, y) => Array.from(data.subarray((y * w + x) * 4, (y * w + x) * 4 + 4));

// Group 0 is engine-owned on every batch: binding 0 the 432-byte camera uniform, binding 1 the
// instance storage. layout:'auto' drops bindings a shader never touches, and the engine always
// supplies both — so each test shader references both, at zero cost.
const GROUP0 = /* wgsl */ `
@group(0) @binding(0) var<uniform> camera: array<vec4<f32>, 27>;
@group(0) @binding(1) var<storage, read> instances: array<vec4<f32>>;
fn touchGroup0() -> f32 { return camera[0].x * 0.0 + instances[0].x * 0.0; }
`;

/** A batch that fills the screen with one colour: a single full-screen triangle. */
function solidBatch(target, pass, rgba) {
    const batch = target.createBatch(pass, {
        label: 'solid fill',
        shaderCode: GROUP0 + /* wgsl */ `
            @vertex fn vs_main(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
                let p = vec2<f32>(f32((i << 1u) & 2u), f32(i & 2u));
                return vec4<f32>(p * 2.0 - 1.0 + touchGroup0(), 0.5, 1.0);
            }
            @fragment fn fs_main() -> @location(0) vec4<f32> {
                return vec4<f32>(${rgba.map(v => v.toFixed(4)).join(', ')});
            }`,
        strideFloats: 4, maxInstances: 1,
    });
    batch.currentInstanceCount = 1;   // a non-indirect batch with 0 instances is skipped
    return batch;
}

// ---------------------------------------------------------------------------
// C1 — headless: the main-screen pass draws into engine.screenTexture
// ---------------------------------------------------------------------------
{
    const pass = engine.createPass({ name: 'screen', isMainScreenPass: true });
    solidBatch(engine, pass, [0.25, 0.5, 0.75, 1]);
    engine.render([pass]);
    const data = await readRGBA8(engine.screenTexture, W, H);
    const want = [64, 128, 191, 255];
    let bad = 0;
    for (let i = 0; i < W * H; i++) {
        for (let c = 0; c < 4; c++) if (!near(data[i * 4 + c], want[c])) { bad++; break; }
    }
    check('C1: headless init renders the main-screen pass into engine.screenTexture',
        engine.ctx.isHeadless && engine.screenTexture && engine.ctx.format === 'rgba8unorm' && bad === 0,
        `format=${engine.ctx.format} centre=${px(data, W, 32, 32)} want≈${want} — ${bad}/${W * H} px off`);
    engine.clearPasses();
}

// ---------------------------------------------------------------------------
// C2 — adoption: render on a device someone else created; the owner keeps using it
// ---------------------------------------------------------------------------
{
    const adapter = await navigator.gpu.requestAdapter();
    const owned = await adapter.requestDevice();            // "another library's" device
    const guest = new NullGraph();
    const r = await guest.init(null, { device: owned, width: 32, height: 32 });
    let ok = r.success && guest.device === owned && guest.ctx.ownsDevice === false;
    let detail = r.success ? '' : r.error;
    if (ok) {
        const pass = guest.createPass({ name: 'guest screen', isMainScreenPass: true });
        solidBatch(guest, pass, [1, 0, 0, 1]);
        guest.render([pass]);
        const bpr = 256;
        const read = owned.createBuffer({ size: bpr * 32, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        const enc = owned.createCommandEncoder();
        enc.copyTextureToBuffer({ texture: guest.screenTexture }, { buffer: read, bytesPerRow: bpr }, [32, 32]);
        owned.queue.submit([enc.finish()]);
        await read.mapAsync(GPUMapMode.READ);
        const c = Array.from(new Uint8Array(read.getMappedRange(), 16 * bpr + 16 * 4, 4));
        read.unmap(); read.destroy();
        ok = c[0] === 255 && c[1] === 0 && c[2] === 0;
        detail = `guest centre=${c}`;

        // The owner's own work still runs after the guest's — the guest did not take the device.
        const mine = owned.createBuffer({ size: 4, usage: GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
        owned.queue.writeBuffer(mine, 0, new Uint32Array([0xC0FFEE]));
        const [back] = await readU32(mine, 1, owned);
        ok = ok && back === 0xC0FFEE;
        detail += ` owner round-trip=0x${back.toString(16)}`;
    }
    check('C2: an engine on an adopted device renders, and the owner keeps the device', ok, detail);
}

// ---------------------------------------------------------------------------
// C3 — zero copy: a buffer ANOTHER library wrote drives instances, counted on the GPU
//
// The ONNX seam without ONNX Runtime: the "model" is a raw compute pass this test encodes itself
// (its own encoder, its own pipeline — the engine never sees it) that writes 4 points into a
// storage buffer. A NullGraph compute stage binds that buffer AS-IS, expands it into the batch's
// instance data and writes the indirect instanceCount; the batch draws. The CPU never reads the
// points, and never learns how many there are.
// ---------------------------------------------------------------------------
{
    const N = 4;
    // "Model output": N points [x_ndc, y_ndc, r, g] + [b, 1, 0, 0] — 8 floats each.
    const modelOut = device.createBuffer({ size: N * 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const producer = device.createComputePipeline({
        label: 'foreign model',
        layout: 'auto',
        compute: {
            module: device.createShaderModule({ code: /* wgsl */ `
                @group(0) @binding(0) var<storage, read_write> outPts: array<vec4<f32>>;
                @compute @workgroup_size(4) fn main(@builtin(global_invocation_id) g: vec3<u32>) {
                    let q = vec2<f32>(f32(g.x & 1u), f32(g.x >> 1u)) - 0.5;    // 4 quadrants
                    let colours = array<vec3<f32>, 4>(vec3(1.0, 0.0, 0.0), vec3(0.0, 1.0, 0.0),
                                                      vec3(0.0, 0.0, 1.0), vec3(1.0, 1.0, 0.0));
                    let c = colours[g.x];
                    outPts[g.x * 2u] = vec4<f32>(q, c.r, c.g);
                    outPts[g.x * 2u + 1u] = vec4<f32>(c.b, 1.0, 0.0, 0.0);
                }` }),
            entryPoint: 'main',
        },
    });
    {
        const enc = device.createCommandEncoder();
        const cp = enc.beginComputePass();
        cp.setPipeline(producer);
        cp.setBindGroup(0, device.createBindGroup({ layout: producer.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: modelOut } }] }));
        cp.dispatchWorkgroups(1);
        cp.end();
        device.queue.submit([enc.finish()]);
    }

    // NullGraph side: an indirect batch drawing one small quad per instance.
    const target = device.createTexture({ size: [W, H], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const pass = engine.createPass({
        name: 'points', isMainScreenPass: false,
        colorAttachments: [{ view: target.createView(), clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
    });
    const quadVB = engine.bufferManager.createVertexBuffer(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
    const quadIB = engine.bufferManager.createIndexBuffer(new Uint16Array([0, 1, 2, 2, 1, 3]));
    const batch = engine.createBatch(pass, {
        label: 'model points',
        isIndirect: true,
        strideFloats: 8, maxInstances: N,
        vertexLayouts: [{ arrayStride: 8, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }] }],
        shaderCode: /* wgsl */ `
            @group(0) @binding(0) var<uniform> camera: array<vec4<f32>, 27>;
            @group(0) @binding(1) var<storage, read> inst: array<vec4<f32>>;
            struct V { @builtin(position) pos: vec4<f32>, @location(0) col: vec3<f32> };
            @vertex fn vs_main(@location(0) corner: vec2<f32>, @builtin(instance_index) i: u32) -> V {
                let a = inst[i * 2u]; let b = inst[i * 2u + 1u];
                var o: V;
                o.pos = vec4<f32>(a.xy + corner * 0.08 + camera[0].x * 0.0, 0.5, 1.0);
                o.col = vec3<f32>(a.z, a.w, b.x);
                return o;
            }
            @fragment fn fs_main(v: V) -> @location(0) vec4<f32> { return vec4<f32>(v.col, 1.0); }`,
    });
    engine.setBatchGeometry(batch, quadVB, quadIB, 6);

    // The expand stage: reads the foreign buffer, writes instance data + the GPU-side count.
    const expand = engine.createComputeStage({
        name: 'expand model output', dispatchCount: [1, 1, 1],
        shaderCode: /* wgsl */ `
            @group(0) @binding(0) var<storage, read> pts: array<vec4<f32>>;
            @group(0) @binding(1) var<storage, read_write> inst: array<vec4<f32>>;
            @group(0) @binding(2) var<storage, read_write> args: array<atomic<u32>, 5>;
            @compute @workgroup_size(${N}) fn cs_main(@builtin(global_invocation_id) g: vec3<u32>) {
                inst[g.x * 2u] = pts[g.x * 2u];
                inst[g.x * 2u + 1u] = pts[g.x * 2u + 1u];
                if (g.x == 0u) { atomicStore(&args[0], 6u); }    // indexCount
                atomicAdd(&args[1], 1u);                          // instanceCount: counted, not told
            }`,
        preClearBuffers: [{ buffer: batch.indirectBuffer, offset: 0, data: new Uint32Array([0, 0, 0, 0, 0]) }],
    });
    engine.setComputePassBindGroup(expand, [
        { binding: 0, resource: { buffer: modelOut } },          // the foreign buffer, unwrapped
        { binding: 1, resource: { buffer: batch.storageBuffer } },
        { binding: 2, resource: { buffer: batch.indirectBuffer } },
    ], 0);
    engine.render([expand, pass]);

    const data = await readRGBA8(target, W, H);
    // Quadrant centres (NDC ±0.5 → pixels 16/48; NDC +y is up, row 0 is the top).
    const at = (ndcX, ndcY) => px(data, W, Math.round((ndcX * 0.5 + 0.5) * W), Math.round((0.5 - ndcY * 0.5) * H));
    const got = [at(-0.5, -0.5), at(0.5, -0.5), at(-0.5, 0.5), at(0.5, 0.5)];
    const want = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]];
    const okPts = got.every((c, i) => c[0] === want[i][0] && c[1] === want[i][1] && c[2] === want[i][2]);
    const bg = px(data, W, 32, 32);
    check('C3: a buffer another library wrote drives 4 instances through a GPU-counted indirect draw',
        okPts && bg[0] === 0 && bg[1] === 0 && bg[2] === 0,
        `points=${got.map(c => c.slice(0, 3).join(',')).join(' | ')} centre(bg)=${bg.slice(0, 3)}`);
    target.destroy(); modelOut.destroy();
    engine.clearPasses();
}

// ---------------------------------------------------------------------------
// C4 — indirect dispatch: the consumer runs exactly the workgroups the producer wrote
// ---------------------------------------------------------------------------
{
    const args = engine.bufferManager.createDispatchIndirectBuffer(1, 'C4 dispatch args');
    const counter = device.createBuffer({ size: 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
    const want = new Uint32Array([0]);
    // The counter reset rides on the PRODUCER: RenderPipeline closes the compute pass before any
    // stage with preClearBuffers, so a reset on the consumer would split the two into separate
    // passes — and the claim under test is the single-pass case.
    const producer = engine.createComputeStage({
        name: 'C4 producer', dispatchCount: [1, 1, 1],
        shaderCode: /* wgsl */ `
            struct P { n: u32 };
            @group(0) @binding(0) var<storage, read_write> args: array<u32, 3>;
            @group(0) @binding(1) var<uniform> p: P;
            @compute @workgroup_size(1) fn cs_main() { args[0] = p.n; args[1] = 1u; args[2] = 1u; }`,
        preClearBuffers: [{ buffer: counter, offset: 0, data: want }],
    });
    const params = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    engine.setComputePassBindGroup(producer, [
        { binding: 0, resource: { buffer: args } },
        { binding: 1, resource: { buffer: params } },
    ], 0);
    const consumer = engine.createComputeStage({
        name: 'C4 consumer', indirectBuffer: args,
        shaderCode: /* wgsl */ `
            @group(0) @binding(0) var<storage, read_write> count: atomic<u32>;
            @compute @workgroup_size(64) fn cs_main() { atomicAdd(&count, 1u); }`,
    });
    engine.setComputePassBindGroup(consumer, [{ binding: 0, resource: { buffer: counter } }], 0);

    const counts = [];
    for (const n of [7, 3]) {
        device.queue.writeBuffer(params, 0, new Uint32Array([n, 0, 0, 0]));
        engine.render([producer, consumer]);             // one render() → one compute pass
        counts.push((await readU32(counter, 1))[0]);
    }
    check('C4: an indirect stage dispatches exactly the count a prior stage wrote, in the same pass',
        counts[0] === 7 * 64 && counts[1] === 3 * 64,
        `invocations=${counts.join(', ')} want=${7 * 64}, ${3 * 64}`);
    args.destroy(); counter.destroy(); params.destroy();
}

// ---------------------------------------------------------------------------
// C5 — a validation error names the stage that caused it
// ---------------------------------------------------------------------------
{
    device.pushErrorScope('validation');
    engine.createComputeStage({ name: 'C5 deliberately broken', shaderCode: 'fn cs_main( { }' });
    const err = await device.popErrorScope();
    check('C5: a WGSL error names the compute stage it came from (labels)',
        err !== null && /C5 deliberately broken/.test(err.message),
        err ? err.message.split('\n').find(l => /broken/.test(l))?.trim() ?? err.message.split('\n')[0] : 'no error raised');
}

// ---------------------------------------------------------------------------
// C6 — headless resize: the screen texture follows engine.resize
// ---------------------------------------------------------------------------
{
    engine.resize(48, 32);
    const pass = engine.createPass({ name: 'resized screen', isMainScreenPass: true });
    solidBatch(engine, pass, [0, 1, 0, 1]);
    engine.render([pass]);
    const t = engine.screenTexture;
    const data = await readRGBA8(t, 48, 32);
    const corner = px(data, 48, 47, 31);
    check('C6: headless resize recreates the screen target at the new size, and it renders',
        t.width === 48 && t.height === 32 && corner[1] === 255 && corner[0] === 0,
        `screen=${t.width}x${t.height} bottom-right=${corner}`);
    engine.clearPasses();
}

// ---------------------------------------------------------------------------
// C7 — limits: a device NullGraph creates gets the adapter's PROGRESSION_LIMITS; with
// autoNegotiate off it keeps WebGPU's defaults, the baseline every module must run on.
// ---------------------------------------------------------------------------
{
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    const raised = PROGRESSION_LIMITS.every(k => device.limits[k] === adapter.limits[k]);
    const plain = new NullGraph();
    const r = await plain.init(null, { width: 8, height: 8, autoNegotiate: false });
    const baseline = r.success && plain.device.limits.maxStorageBuffersPerShaderStage === 8 &&
        plain.device.limits.maxStorageBufferBindingSize === 134217728;
    check('C7: a created device gets the adapter’s storage limits; autoNegotiate: false keeps the defaults',
        raised && baseline,
        PROGRESSION_LIMITS.map(k => `${k} ${device.limits[k]} (adapter ${adapter.limits[k]})`).join(', ') +
        (r.success ? `; baseline ${plain.device.limits.maxStorageBuffersPerShaderStage} buffers` : `; ${r.error}`));
    if (r.success) plain.device.destroy();
}

// ---------------------------------------------------------------------------
// C8 — a GPUProfiler whose device is destroyed while its read is pending. The read rejects
// (AbortError in Chrome); the profiler drops it, and nothing reaches the page or the process.
// Step 10's device switch met it as an uncaught error (docs/agents-live-switch-design.md, B).
// ---------------------------------------------------------------------------
{
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter.features.has('timestamp-query')) {
        log('C8 not run: the adapter has no timestamp-query');
    } else {
        const doomed = await adapter.requestDevice({ requiredFeatures: ['timestamp-query'] });
        const unhandled = [];
        const onNode = (reason) => unhandled.push(reason);
        const onPage = (ev) => { ev.preventDefault(); unhandled.push(ev.reason); };
        if (typeof window !== 'undefined') window.addEventListener('unhandledrejection', onPage);
        else process.on('unhandledRejection', onNode);
        const profiler = new GPUProfiler(doomed);
        let updates = 0;
        profiler.begin();
        profiler.end(() => updates++);
        doomed.destroy();                        // the read is pending: it cannot have landed yet
        await doomed.lost;
        // Until the read is settled one way or the other: dropped (the profiler can read again),
        // or rejected with no one to catch it.
        for (let t = 0; t < 200 && profiler.isMapping && unhandled.length === 0; t++) {
            await new Promise((done) => setTimeout(done, 10));
        }
        await new Promise((done) => setTimeout(done, 10));
        if (typeof window !== 'undefined') window.removeEventListener('unhandledrejection', onPage);
        else process.off('unhandledRejection', onNode);
        check('C8: a profiler whose device is destroyed during its read drops the read, and throws nothing',
            unhandled.length === 0 && updates === 0 && !profiler.isMapping,
            unhandled.length ? `unhandled: ${unhandled.map((e) => `${e?.name}: ${e?.message}`).join('; ')}`
                : `read dropped; onUpdate called ${updates} times`);
    }
}

// ---------------------------------------------------------------------------
// C9 — teardown (offline-films-browser-design.md §12): destroy() frees what the engine made, on a real
// device. A film engine adopts the app's device, so afterwards the device and the app's own buffers must
// still work, while the engine's buffers and targets refuse use. An engine that made its device loses it.
// ---------------------------------------------------------------------------
{
    const adapter = await navigator.gpu.requestAdapter();
    const app = await adapter.requestDevice();
    const film = new NullGraph();
    const r = await film.init(null, { device: app, width: 32, height: 32 });
    const shared = app.createBuffer({ size: 64, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
    app.queue.writeBuffer(shared, 0, new Uint32Array([7, 8, 9, 10]));
    const screenPass = film.createPass({ name: 'C9 screen', isMainScreenPass: true });
    const plain = solidBatch(film, screenPass, [1, 0, 0, 1]);
    // Indirect batches are allocated, never drawn (a draw needs geometry and filled arguments).
    const unused = film.createPass({ name: 'C9 unused', isMainScreenPass: false });
    const indirect = { shaderCode: GROUP0 + /* wgsl */ `
        @vertex fn vs_main() -> @builtin(position) vec4<f32> { return vec4<f32>(touchGroup0(), 0.0, 0.5, 1.0); }
        @fragment fn fs_main() -> @location(0) vec4<f32> { return vec4<f32>(1.0); }`, strideFloats: 4, maxInstances: 4, isIndirect: true, targetFormat: 'rgba8unorm' };
    const own = film.createBatch(unused, indirect);
    const viaShared = film.createBatch(unused, { ...indirect, sharedSourceBuffer: shared });
    film.render([screenPass]);
    await app.queue.onSubmittedWorkDone();
    const screen = film.screenTexture, camera = film.ctx.cameraUniformBuffer;
    film.destroy();

    /** Whether using `buffer` raises a validation error now (captured, so the run stays clean). */
    const refused = async (use) => { app.pushErrorScope('validation'); use(); return (await app.popErrorScope()) !== null; };
    const write = (buffer) => () => app.queue.writeBuffer(buffer, 0, new Uint32Array(1));
    const engineOwn = { 'plain storage': plain.storageBuffer, 'indirect storage': own.storageBuffer, 'indirect args': own.indirectBuffer,
        'indirect source': own.sourceStorageBuffer, 'shared-source storage': viaShared.storageBuffer, 'camera uniform': camera };
    const alive = [];
    for (const [name, buffer] of Object.entries(engineOwn)) if (!(await refused(write(buffer)))) alive.push(name);
    const screenRefused = await refused(() => {
        const out = app.createBuffer({ size: 256 * 32, usage: GPUBufferUsage.COPY_DST });
        const enc = app.createCommandEncoder();
        enc.copyTextureToBuffer({ texture: screen }, { buffer: out, bytesPerRow: 256 }, [32, 32]);
        app.queue.submit([enc.finish()]);
    });
    // The device first: had destroy() taken it, every read below would reject instead of reporting.
    const lost = await Promise.race([app.lost.then(info => `destroyed (${info.reason})`), new Promise(done => setTimeout(() => done('alive'), 50))]);
    let sharedOk = false;
    if (lost === 'alive') {
        try { sharedOk = !(await refused(write(shared))) && (await readU32(shared, 4, app)).join() === '0,8,9,10'; } catch (e) { sharedOk = `read failed: ${e.name}`; }
    }
    const renderQuiet = lost === 'alive' && !(await refused(() => film.render([screenPass])));

    const self = new NullGraph();
    const s = await self.init(null, { width: 8, height: 8 });
    const selfLost = s.success ? self.device.lost : Promise.resolve(null);
    self.destroy();
    const selfInfo = await Promise.race([selfLost, new Promise(done => setTimeout(() => done('timeout'), 2000))]);

    check('C9: destroy() frees the engine\'s buffers and targets; the adopted device and the app\'s buffer keep working; an own device is destroyed',
        r.success && alive.length === 0 && screenRefused && sharedOk === true && renderQuiet && lost === 'alive' && selfInfo?.reason === 'destroyed',
        `still usable after destroy: ${alive.join(', ') || 'none'}; screen refused ${screenRefused}; app buffer ok ${sharedOk}; ` +
        `render after destroy quiet ${renderQuiet}; adopted device ${lost}; own device ${selfInfo?.reason ?? selfInfo}`);
    if (lost === 'alive') app.destroy();
}

// ---------------------------------------------------------------------------
// C10 (1.2.1) — createBatchAsync on a real device: the batch draws what createBatch's draws; a shader
// that does not compile rejects with the device's own words, raises no uncaptured error, and allocates
// nothing.
// ---------------------------------------------------------------------------
{
    const uncaptured = [];
    const onError = (ev) => uncaptured.push(ev.error?.message ?? String(ev));
    device.addEventListener('uncapturederror', onError);
    const pass = engine.createPass({ name: 'C10 screen', isMainScreenPass: true });
    const solid = GROUP0 + /* wgsl */ `
        @vertex fn vs_main(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
            let p = vec2<f32>(f32((i << 1u) & 2u), f32(i & 2u));
            return vec4<f32>(p * 2.0 - 1.0 + touchGroup0(), 0.5, 1.0);
        }
        @fragment fn fs_main() -> @location(0) vec4<f32> { return vec4<f32>(0.0, 1.0, 0.0, 1.0); }`;
    const batch = await engine.createBatchAsync(pass, { label: 'C10 async fill', shaderCode: solid, strideFloats: 4, maxInstances: 1 });
    batch.currentInstanceCount = 1;
    engine.render([pass]);
    // The engine's size now: C6 resized it.
    const [w, h] = [engine.width, engine.height];
    const drawn = px(await readRGBA8(engine.screenTexture, w, h), w, w >> 1, h >> 1);

    const broken = engine.createPass({ name: 'C10 broken', isMainScreenPass: true });
    const createBuffer = device.createBuffer.bind(device);
    let allocated = 0;
    device.createBuffer = (d) => { allocated++; return createBuffer(d); };
    let message = '';
    try {
        await engine.createBatchAsync(broken, { label: 'C10 broken', shaderCode: GROUP0 + 'fn vs_main( -> {', strideFloats: 4, maxInstances: 1 });
    } catch (e) { message = e.message; }
    device.createBuffer = createBuffer;
    await device.queue.onSubmittedWorkDone();
    await new Promise(done => setTimeout(done, 50));
    device.removeEventListener('uncapturederror', onError);
    engine.removePass(pass);
    engine.removePass(broken);

    check('C10 (1.2.1): createBatchAsync draws on a real device; a WGSL error rejects naming the batch, raises nothing uncaptured, allocates nothing',
        drawn.join() === '0,255,0,255' && message.startsWith('NullGraph: batch "C10 broken" did not compile: ') && message.length > 50
            && allocated === 0 && broken.batches.length === 0 && uncaptured.length === 0,
        `drawn ${drawn}; rejected "${message.slice(0, 160)}"; buffers allocated by the broken batch ${allocated}; uncaptured ${uncaptured.join(' | ') || 'none'}`);
}

// ---------------------------------------------------------------------------
// C11 (1.2.1) — releases on a real device: a PostChain's recompile and its destroy() free the batches it
// made (their buffers refuse use afterwards), the frames after each draw cleanly, and the engine holds
// none of its passes; a removed compute stage and pass are forgotten.
// ---------------------------------------------------------------------------
{
    const { PostChain, Vignette, Tonemap, Bloom } = await import('../../dist/post.js');
    const adapter = await navigator.gpu.requestAdapter();
    const app = await adapter.requestDevice();
    const world = new NullGraph();
    const r = await world.init(null, { device: app, width: 64, height: 64 });
    const quiet = async (use) => { app.pushErrorScope('validation'); await use(); return (await app.popErrorScope()) === null; };
    const refused = async (buffer) => !(await quiet(() => app.queue.writeBuffer(buffer, 0, new Uint32Array(1))));
    const passesBefore = world.passes.length;

    const chain = new PostChain(world);
    const scene = world.createPass({ name: 'C11 scene', isMainScreenPass: false, ...chain.sceneAttachments() });
    const fill = world.createBatch(scene, {
        label: 'C11 scene fill', targetFormat: 'rgba16float', strideFloats: 4, maxInstances: 1,
        shaderCode: GROUP0 + /* wgsl */ `
            @vertex fn vs_main(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
                let p = vec2<f32>(f32((i << 1u) & 2u), f32(i & 2u));
                return vec4<f32>(p * 2.0 - 1.0 + touchGroup0(), 0.5, 1.0);
            }
            @fragment fn fs_main() -> @location(0) vec4<f32> { return vec4<f32>(0.5, 0.25, 0.125, 1.0); }`,
    });
    fill.currentInstanceCount = 1;
    const frame = () => { chain.upload(); world.render([scene, ...chain.getPassSequence()]); return app.queue.onSubmittedWorkDone(); };
    const ownBuffers = () => [...chain.compiledPasses.map(cp => cp.batch.storageBuffer), chain.debugBatch.storageBuffer];

    chain.setChain([new Vignette(), new Tonemap()]);
    const firstQuiet = await quiet(frame);
    const first = ownBuffers();
    chain.setChain([new Bloom(), new Tonemap()]);
    const secondQuiet = await quiet(frame);
    const second = ownBuffers();
    const firstFreed = (await Promise.all(first.map(refused))).every(Boolean);
    const secondLive = (await Promise.all(second.map(refused))).every(x => !x);
    const heldAfterRecompile = world.passes.length - passesBefore;
    chain.destroy();
    const secondFreed = (await Promise.all(second.map(refused))).every(Boolean);
    const heldAfterDestroy = world.passes.length - passesBefore;
    // The engine draws cleanly with the chain gone. (The scene pass itself drew into the chain's pooled target, which
    // went with it.)
    const screen = world.createPass({ name: 'C11 screen', isMainScreenPass: true });
    solidBatch(world, screen, [0, 0, 1, 1]);
    const sceneQuiet = await quiet(() => { world.render([screen]); return app.queue.onSubmittedWorkDone(); });
    world.removePass(screen);

    const stage = world.createComputeStage({ name: 'C11 stage', shaderCode: '@compute @workgroup_size(1) fn cs_main() {}', dispatchCount: [1, 1, 1] });
    const stageQuiet = await quiet(() => { world.render([stage]); return app.queue.onSubmittedWorkDone(); });
    const forgotten = world.removeComputeStage(stage) && !world.computeStages.includes(stage) && world.removePass(scene) && !world.passes.includes(scene);
    world.destroy();
    app.destroy();

    check('C11 (1.2.1): a PostChain\'s recompile and destroy() free its batches on a real device; every frame after draws cleanly; removed stages and passes are forgotten',
        r.success && firstQuiet && secondQuiet && firstFreed && secondLive && secondFreed && sceneQuiet && stageQuiet && forgotten
            && heldAfterRecompile === 1 + second.length && heldAfterDestroy === 1,
        `frames quiet ${firstQuiet}/${secondQuiet}/${sceneQuiet}/${stageQuiet}; first chain freed ${firstFreed}, second live ${secondLive} then freed ${secondFreed}; ` +
        `passes held over the baseline: ${heldAfterRecompile} after the recompile (scene + ${second.length}), ${heldAfterDestroy} after destroy(); forgotten ${forgotten}`);
}

// ===========================================================================
// 1.3.1, the engine requests on a real device (docs/axion-requests-design.md §9): RG1–RG11.
// Each block makes its own headless engine on a device of its own, so one block's errors cannot land in another's.
// ===========================================================================

/** A headless engine on its own device; `quiet(use)` is true when `use` raised no validation error. */
async function freshEngine(w = 64, h = 64, options = {}) {
    const adapter = await navigator.gpu.requestAdapter();
    const dev = await adapter.requestDevice({
        requiredFeatures: adapter.features.has('timestamp-query') ? ['timestamp-query'] : [],
    });
    const eng = new NullGraph();
    const r = await eng.init(null, { device: dev, width: w, height: h, ...options });
    if (!r.success) throw new Error(`init failed: ${r.error}`);
    const quiet = async (use) => {
        dev.pushErrorScope('validation');
        await use();
        await dev.queue.onSubmittedWorkDone();
        return (await dev.popErrorScope()) === null;
    };
    const read = async (texture, tw = w, th = h) => {
        const bpr = Math.ceil(tw * 4 / 256) * 256;
        const buf = dev.createBuffer({ size: bpr * th, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        const enc = dev.createCommandEncoder();
        enc.copyTextureToBuffer({ texture }, { buffer: buf, bytesPerRow: bpr }, [tw, th]);
        dev.queue.submit([enc.finish()]);
        await buf.mapAsync(GPUMapMode.READ);
        const src = new Uint8Array(buf.getMappedRange());
        const out = new Uint8Array(tw * th * 4);
        for (let y = 0; y < th; y++) out.set(src.subarray(y * bpr, y * bpr + tw * 4), y * tw * 4);
        buf.unmap(); buf.destroy();
        return out;
    };
    return { eng, dev, quiet, read, done: () => { eng.destroy(); dev.destroy(); } };
}

/** Fill shader: a full-screen triangle at depth `z` whose colour is the batch's first instance row. */
const FILL_FROM_ROW = (z = 0.5) => GROUP0 + /* wgsl */ `
    @vertex fn vs_main(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
        let p = vec2<f32>(f32((i << 1u) & 2u), f32(i & 2u));
        return vec4<f32>(p * 2.0 - 1.0 + touchGroup0(), ${z.toFixed(3)}, 1.0);
    }
    @fragment fn fs_main() -> @location(0) vec4<f32> { return instances[0]; }`;

// ---------------------------------------------------------------------------
// RG1 (NG-2): one pipeline compiled once backs several batches and stages, and draws what a compiled-per-batch
// batch draws.
// ---------------------------------------------------------------------------
{
    const { eng, dev, quiet, read, done } = await freshEngine();
    const screen = eng.createPass({ name: 'RG1 screen', isMainScreenPass: true });
    const pipeline = await eng.compileRenderPipelineAsync(screen, { label: 'RG1 fill', shaderCode: FILL_FROM_ROW() });
    const left = eng.createBatch(screen, { pipeline, strideFloats: 4, maxInstances: 1, viewport: [0, 0, 32, 64] });
    const right = eng.createBatch(screen, { pipeline, strideFloats: 4, maxInstances: 1, viewport: [32, 0, 32, 64] });
    eng.updateBatchData(left, new Float32Array([1, 0, 0, 1]), 1);
    eng.updateBatchData(right, new Float32Array([0, 0, 1, 1]), 1);
    const drawQuiet = await quiet(() => eng.render([screen]));
    const shared = await read(eng.screenTexture);
    // The same frame from a batch that compiled its own pipeline.
    eng.clearBatch(screen, left);
    eng.clearBatch(screen, right);
    const own = eng.createBatch(screen, { shaderCode: FILL_FROM_ROW(), strideFloats: 4, maxInstances: 1, viewport: [0, 0, 32, 64] });
    eng.updateBatchData(own, new Float32Array([1, 0, 0, 1]), 1);
    const second = eng.createBatch(screen, { pipeline, strideFloats: 4, maxInstances: 1, viewport: [32, 0, 32, 64] });
    eng.updateBatchData(second, new Float32Array([0, 0, 1, 1]), 1);
    eng.render([screen]);
    const reference = await read(eng.screenTexture);
    const same = shared.every((v, i) => v === reference[i]);

    const compute = await eng.compileComputePipelineAsync({ name: 'RG1 write', shaderCode: /* wgsl */ `
        @group(0) @binding(0) var<storage, read_write> out: array<u32>;
        @group(0) @binding(1) var<uniform> value: vec4<u32>;
        @compute @workgroup_size(1) fn cs_main() { out[0] = value.x; }` });
    const values = [7, 9].map(v => {
        const out = dev.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
        const uni = dev.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        dev.queue.writeBuffer(uni, 0, new Uint32Array([v, 0, 0, 0]));
        const stage = eng.createComputeStage({ name: `RG1 stage ${v}`, pipeline: compute, dispatchCount: [1, 1, 1] });
        eng.setComputePassBindGroup(stage, [{ binding: 0, resource: { buffer: out } }, { binding: 1, resource: { buffer: uni } }], 0);
        return { stage, out };
    });
    const computeQuiet = await quiet(() => eng.render(values.map(v => v.stage)));
    const got = [];
    for (const v of values) got.push((await readU32(v.out, 1, dev))[0]);
    check('RG1 (NG-2): a pipeline compiled once backs two batches and draws what a batch compiling its own draws; one compute pipeline backs two stages',
        drawQuiet && computeQuiet && same && px(shared, 64, 8, 32).join() === '255,0,0,255' && px(shared, 64, 56, 32).join() === '0,0,255,255'
            && left.pipeline === pipeline && right.pipeline === pipeline && values.every(v => v.stage.computePipeline === compute) && got.join() === '7,9',
        `quiet ${drawQuiet}/${computeQuiet}; left ${px(shared, 64, 8, 32)}, right ${px(shared, 64, 56, 32)}; same as own-pipeline frame ${same}; stages wrote ${got}`);
    done();
}

// ---------------------------------------------------------------------------
// RG2 (NG-2, NG-24): a compile that fails rejects with a NullGraphCompileError in the device's words, and raises
// nothing uncaptured.
// ---------------------------------------------------------------------------
{
    const { eng, dev, done } = await freshEngine();
    const caught = [];
    for (const attempt of [
        () => eng.compileRenderPipelineAsync({ depth: true }, { label: 'RG2 render', shaderCode: '@vertex fn vs_main() -> @builtin(position) vec4f { return nope; }' }),
        () => eng.compileComputePipelineAsync({ name: 'RG2 compute', shaderCode: '@compute @workgroup_size(1) fn cs_main() { let x: u32 = 1.5; }' }),
    ]) {
        try { await attempt(); caught.push(null); } catch (e) { caught.push(e); }
    }
    await dev.queue.onSubmittedWorkDone();
    const ok = caught.every(e => e?.name === 'NullGraphCompileError' && e.deviceMessage.length > 20 && e.message.includes(e.deviceMessage));
    check('RG2 (NG-2, NG-24): a render or compute pipeline that does not compile rejects with a NullGraphCompileError carrying the device\'s message',
        ok && caught[0].kind === 'render pipeline' && caught[1].kind === 'compute pipeline',
        caught.map(e => e ? `${e.name} ${e.kind} "${e.label}": ${String(e.deviceMessage).split('\n')[0].slice(0, 90)}` : 'resolved').join(' | '));
    done();
}

// ---------------------------------------------------------------------------
// RG3 (NG-9): cull mode and front face; depth bias in a depth32float target, read back.
// ---------------------------------------------------------------------------
{
    const { eng, dev, quiet, read, done } = await freshEngine();
    const color = dev.createTexture({ size: [64, 64], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const depth = dev.createTexture({ size: [64, 64], format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const pass = eng.createPass({
        name: 'RG3', isMainScreenPass: false,
        colorAttachments: [{ view: color.createView(), clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment: { view: depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
    // A clockwise triangle on screen, around the centre: back-facing under the default front face (ccw).
    const cw = GROUP0 + /* wgsl */ `
        @vertex fn vs_main(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
            var p = array<vec2<f32>, 3>(vec2<f32>(-0.8, -0.8), vec2<f32>(0.0, 0.8), vec2<f32>(0.8, -0.8));
            return vec4<f32>(p[i] + touchGroup0(), 0.5, 1.0);
        }
        @fragment fn fs_main() -> @location(0) vec4<f32> { return vec4<f32>(0.0, 1.0, 0.0, 1.0); }`;
    const centre = async (cullMode, frontFace) => {
        const b = eng.createBatch(pass, { shaderCode: cw, strideFloats: 4, maxInstances: 1, targetFormat: 'rgba8unorm', depthFormat: 'depth32float', cullMode, frontFace });
        b.currentInstanceCount = 1;
        eng.render([pass]);
        const c = px(await read(color), 64, 32, 32);
        eng.clearBatch(pass, b);
        return c[1];
    };
    const culled = await centre('back', undefined), kept = await centre('back', 'cw'), none = await centre(undefined, undefined);
    // Depth bias: a flat full-screen triangle at z = 0.5, unbiased and with a constant bias of 1000.
    const depthAt = async (depthBias) => {
        const b = eng.createBatch(pass, { shaderCode: FILL_FROM_ROW(0.5), strideFloats: 4, maxInstances: 1, targetFormat: 'rgba8unorm', depthFormat: 'depth32float', depthBias });
        eng.updateBatchData(b, new Float32Array([1, 1, 1, 1]), 1);
        eng.render([pass]);
        const buf = dev.createBuffer({ size: 256 * 64, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        const enc = dev.createCommandEncoder();
        enc.copyTextureToBuffer({ texture: depth }, { buffer: buf, bytesPerRow: 256 }, [64, 64]);
        dev.queue.submit([enc.finish()]);
        await buf.mapAsync(GPUMapMode.READ);
        const z = new Float32Array(buf.getMappedRange())[32 * 64 + 32];
        buf.unmap(); buf.destroy();
        eng.clearBatch(pass, b);
        return z;
    };
    let plainZ = 0, biasedZ = 0;
    const biasQuiet = await quiet(async () => { plainZ = await depthAt(undefined); biasedZ = await depthAt(1000); });
    const expected = 1000 * 2 ** -24;   // r = 2^(exponent(0.5) - 23) for a float depth format
    check('RG3 (NG-9): cullMode drops a back face and frontFace keeps it; depthBias raises depth32float depth by its constant',
        culled === 0 && kept === 255 && none === 255 && biasQuiet && Math.abs(plainZ - 0.5) < 1e-6
            && biasedZ - plainZ > expected / 2 && biasedZ - plainZ < expected * 2,
        `centre green: culled ${culled}, cw front ${kept}, no cull ${none}; depth ${plainZ} unbiased, ${biasedZ} with bias 1000 ` +
        `(+${(biasedZ - plainZ).toExponential(3)}, expected about +${expected.toExponential(3)}); quiet ${biasQuiet}`);
    color.destroy(); depth.destroy();
    done();
}

// ---------------------------------------------------------------------------
// RG4–RG6 (NG-7, NG-6, NG-10 part): group 0 with the camera alone; the main pass's clears; a vertex count.
// ---------------------------------------------------------------------------
{
    const { eng, quiet, read, done } = await freshEngine();
    const screen = eng.createPass({ name: 'RG4 screen', isMainScreenPass: true, clearValue: { r: 0.2, g: 0.4, b: 0.6, a: 1 } });
    const clearQuiet = await quiet(() => eng.render([screen]));
    const cleared = await read(eng.screenTexture);

    // A sky: reads the camera and no instances, so 'auto' drops binding 1, and storage: false binds no storage.
    const sky = eng.createBatch(screen, {
        storage: false, strideFloats: 4, maxInstances: 1,
        shaderCode: /* wgsl */ `
            @group(0) @binding(0) var<uniform> camera: array<vec4<f32>, 27>;
            @vertex fn vs_main(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
                let p = vec2<f32>(f32((i << 1u) & 2u), f32(i & 2u));
                return vec4<f32>(p * 2.0 - 1.0 + camera[0].x * 0.0, 0.5, 1.0);
            }
            @fragment fn fs_main() -> @location(0) vec4<f32> { return vec4<f32>(1.0, 0.5, 0.0, 1.0); }`,
    });
    eng.updateBatchData(sky, new Float32Array(4), 1);
    const skyQuiet = await quiet(() => eng.render([screen]));
    const skyFrame = await read(eng.screenTexture);
    eng.clearBatch(screen, sky);

    // Two triangles from six vertices cover the screen; the default three cover half of it.
    const quad = GROUP0 + /* wgsl */ `
        @vertex fn vs_main(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
            var p = array<vec2<f32>, 6>(vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0),
                                        vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, 1.0), vec2<f32>(-1.0, 1.0));
            return vec4<f32>(p[i] + touchGroup0(), 0.5, 1.0);
        }
        @fragment fn fs_main() -> @location(0) vec4<f32> { return vec4<f32>(1.0, 1.0, 1.0, 1.0); }`;
    const corners = async (vertexCount) => {
        const b = eng.createBatch(screen, { shaderCode: quad, strideFloats: 4, maxInstances: 1, vertexCount });
        b.currentInstanceCount = 1;
        eng.render([screen]);
        const f = await read(eng.screenTexture);
        eng.clearBatch(screen, b);
        return [px(f, 64, 2, 2)[0], px(f, 64, 61, 61)[0]];   // top-left, bottom-right
    };
    const three = await corners(undefined), six = await corners(6);

    // Reverse-Z style: depth cleared to 0, a batch passing 'greater' draws.
    const reverse = eng.createPass({ name: 'RG5 reverse', isMainScreenPass: true, depthClearValue: 0 });
    const fill = eng.createBatch(reverse, { shaderCode: FILL_FROM_ROW(0.5), strideFloats: 4, maxInstances: 1, depthCompare: 'greater' });
    eng.updateBatchData(fill, new Float32Array([0, 1, 1, 1]), 1);
    eng.render([reverse]);
    const reversed = px(await read(eng.screenTexture), 64, 32, 32);

    check('RG4 (NG-7): storage: false binds the camera alone; a shader that reads no instances draws, with no validation error',
        // 0.5 is 127.5 in rgba8unorm: AMD rounds it to 128, NVIDIA to 127. Within 1, as C1 compares.
        skyQuiet && px(skyFrame, 64, 32, 32).every((v, i) => near(v, [255, 128, 0, 255][i])), `quiet ${skyQuiet}; centre ${px(skyFrame, 64, 32, 32)}`);
    check('RG5 (NG-6): a main-screen pass clears to its clearValue, and to its depthClearValue (0: a greater-test batch draws)',
        clearQuiet && px(cleared, 64, 10, 50).every((v, i) => near(v, [51, 102, 153, 255][i])) && reversed.join() === '0,255,255,255',
        `cleared to ${px(cleared, 64, 10, 50)} (want 51,102,153,255); reverse-Z centre ${reversed}`);
    check('RG6 (NG-10, part): vertexCount 6 draws two triangles over the whole screen; the default 3 draws one',
        six.join() === '255,255' && three[0] !== three[1], `corners (top-left, bottom-right) red: 3 vertices ${three}, 6 vertices ${six}`);
    done();
}

// ---------------------------------------------------------------------------
// RG7–RG8 (NG-3, the recompile fix, NG-5): a PostChain compiled asynchronously on a real device, a pass that does
// not compile, a recompile that keeps Tonemap's exposure, and resizes that compile nothing.
// ---------------------------------------------------------------------------
{
    const { PostChain, Tonemap, CustomEffect, Bloom } = await import('../../dist/post.js');
    const { eng, dev, quiet, read, done } = await freshEngine();
    let compiles = 0, syncCompiles = 0;
    const createRenderPipeline = dev.createRenderPipeline.bind(dev);
    const createRenderPipelineAsync = dev.createRenderPipelineAsync.bind(dev);
    dev.createRenderPipeline = (d) => { compiles++; syncCompiles++; return createRenderPipeline(d); };
    dev.createRenderPipelineAsync = (d) => { compiles++; return createRenderPipelineAsync(d); };

    const chain = new PostChain(eng);
    const scene = eng.createPass({ name: 'RG7 scene', isMainScreenPass: false, ...chain.sceneAttachments() });
    const fill = eng.createBatch(scene, { shaderCode: FILL_FROM_ROW(0.5), strideFloats: 4, maxInstances: 1, targetFormat: 'rgba16float' });
    eng.updateBatchData(fill, new Float32Array([0.25, 0.25, 0.25, 1]), 1);
    const tonemap = new Tonemap({ exposure: 2, curve: 'none' });
    const tint = new CustomEffect({ name: 'RG7 tint', code: 'fn effect(uv: vec2f) -> vec4f { let c = sampleInput0(uv); return vec4f(c.r, c.g * 0.5, c.b, c.a); }' });
    const frame = async () => { chain.upload(); eng.render([scene, ...chain.getPassSequence()]); return px(await read(eng.screenTexture), 64, 32, 32); };

    await chain.setChainAsync([tint, tonemap]);
    let installedQuiet = false, before = null;
    installedQuiet = await quiet(async () => { before = await frame(); });
    let failure = null;
    try { await chain.setChainAsync([new CustomEffect({ name: 'RG7 broken', code: 'fn effect(uv: vec2f) -> vec4f { return undefinedThing; }' }), tonemap]); }
    catch (e) { failure = e; }
    let afterFailure = null;
    const failureQuiet = await quiet(async () => { afterFailure = await frame(); });
    check('RG7 (NG-3): setChainAsync installs a chain compiled off the frame; a pass that does not compile rejects in the device\'s words and the chain on screen draws on',
        installedQuiet && failureQuiet && failure?.name === 'PostChainCompileError' && failure.failures.length === 1
            && failure.failures[0].effect === 'RG7 broken' && failure.failures[0].message.length > 20 && afterFailure.join() === before.join(),
        `frame ${before}, after the failed compile ${afterFailure}; rejected ${failure?.name}: ${failure?.failures?.[0]?.message?.split('\n')[0].slice(0, 90)}`);

    chain.compile();
    const recompiled = await frame();
    const syncBefore = syncCompiles, allBefore = compiles;
    await chain.setChainAsync([new Bloom(), tonemap]);
    const installSync = syncCompiles - syncBefore, installAsync = compiles - allBefore - installSync;
    const counted = compiles;
    chain.resize(8, 8); eng.resize(8, 8);
    chain.resize(64, 64); eng.resize(64, 64);
    const resizeCompiles = compiles - counted;
    const resizedQuiet = await quiet(async () => { await frame(); });
    check('RG8 (fix, NG-3, NG-5): a recompile keeps Tonemap\'s exposure on the device; setChainAsync installs Bloom with no compile of its own; resizes that change Bloom\'s passes compile nothing',
        recompiled.join() === before.join() && installSync === 0 && installAsync > 0 && resizeCompiles === 0 && resizedQuiet,
        `centre ${before} before the recompile, ${recompiled} after; setChainAsync compiled ${installAsync} asynchronously and ${installSync} at install; ` +
        `${resizeCompiles} pipelines compiled by the resizes; quiet ${resizedQuiet}`);
    chain.destroy();
    done();
}

// ---------------------------------------------------------------------------
// RG9 (NG-15): a render pass and a compute stage timed per node by GPUProfiler; a disabled stage reads null.
// ---------------------------------------------------------------------------
{
    const { eng, dev, quiet, done } = await freshEngine();
    const profiler = new GPUProfiler(dev);
    if (!profiler.supported) {
        check('RG9 (NG-15): GPUProfiler without timestamp-query does nothing and raises nothing',
            eng.capabilities.timestampQuery === false, 'this adapter has no timestamp-query');
    } else {
        const screen = eng.createPass({ name: 'RG9 screen', isMainScreenPass: true });
        const fill = eng.createBatch(screen, { shaderCode: FILL_FROM_ROW(0.5), strideFloats: 4, maxInstances: 1 });
        eng.updateBatchData(fill, new Float32Array([1, 1, 1, 1]), 1);
        const out = dev.createBuffer({ size: 4 * 64 * 256, usage: GPUBufferUsage.STORAGE });
        const busy = eng.createComputeStage({
            name: 'RG9 busy', dispatchCount: [256, 1, 1], shaderCode: /* wgsl */ `
                @group(0) @binding(0) var<storage, read_write> out: array<f32>;
                @compute @workgroup_size(64) fn cs_main(@builtin(global_invocation_id) id: vec3<u32>) {
                    var x = f32(id.x);
                    for (var i = 0u; i < 4096u; i++) { x = fract(sin(x) * 43758.5453 + f32(i)); }
                    out[id.x] = x;
                }` });
        eng.setComputePassBindGroup(busy, [{ binding: 0, resource: { buffer: out } }], 0);
        const idle = eng.createComputeStage({ name: 'RG9 idle', shaderCode: '@compute @workgroup_size(1) fn cs_main() {}' });
        idle.enabled = false;
        profiler.track(screen, 'screen');
        profiler.track(busy, 'busy');
        profiler.track(idle, 'idle');
        let frameMs = null, tracked = null;
        const reported = new Promise((resolve) => {
            profiler.begin();
            eng.render([busy, idle, screen]);
            profiler.end((ms) => { frameMs = ms; }, (t) => { tracked = t; resolve(); });
        });
        const timedQuiet = await quiet(() => Promise.race([reported, new Promise(r => setTimeout(r, 5000))]));
        const by = Object.fromEntries((tracked ?? []).map(t => [t.label, t.ms]));
        check('RG9 (NG-15): GPUProfiler times a tracked render pass and compute stage within the frame; a disabled stage reads null',
            timedQuiet && eng.capabilities.timestampQuery && frameMs > 0 && by.screen !== null && by.screen >= 0 && by.busy > 0
                && by.idle === null && by.busy <= frameMs,
            `frame ${frameMs} ms; tracked ${JSON.stringify(tracked)}; quiet ${timedQuiet}`);
    }
    done();
}

// ---------------------------------------------------------------------------
// RG10 (NG-12): Hi-Z rebuilt from a resized depth source draws cleanly; the engine's stage list stays one pyramid.
// ---------------------------------------------------------------------------
{
    const { VisibilitySystem } = await import('../../dist/visibility.js');
    const { eng, dev, quiet, done } = await freshEngine();
    const depthTexture = (s) => dev.createTexture({ size: [s, s], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    const first = depthTexture(64);
    const vis = new VisibilitySystem(eng, { maxInstances: 64, hiZ: { depthSource: first.createView(), width: 64, height: 64 } });
    const pyramid = () => vis.hiZ.getBuildStages();
    const firstQuiet = await quiet(() => eng.render(pyramid()));
    first.destroy();
    const second = depthTexture(128);
    vis.resize(128, 128, second.createView());
    const resizedQuiet = await quiet(() => eng.render(pyramid()));
    vis.resize(128, 128);
    const keptQuiet = await quiet(() => eng.render(pyramid()));
    const held = eng.computeStages.filter(s => /^Hi-Z mip/.test(s.name)).length;
    check('RG10 (NG-12): Hi-Z rebuilt from the resized depth source runs with no validation error; the engine holds one pyramid\'s stages',
        firstQuiet && resizedQuiet && keptQuiet && held === pyramid().length,
        `quiet ${firstQuiet}/${resizedQuiet}/${keptQuiet}; the engine holds ${held} Hi-Z stages for a pyramid of ${pyramid().length}`);
    vis.destroy();
    second.destroy();
    done();
}

// ---------------------------------------------------------------------------
// RG11 (NG-11): a caster the caller draws, with a depth-only pipeline and depth bias, lands in cascade 0's layer.
// ---------------------------------------------------------------------------
{
    const { ShadowSystem } = await import('../../dist/shadows.js');
    const { Camera } = await import('../../dist/index.js');
    const { eng, dev, quiet, done } = await freshEngine();
    const shadows = new ShadowSystem(eng, { cascades: 2, resolution: 256, shadowDistance: 20 });
    const camera = new Camera(60, 1, 0.1, 100);
    camera.updateView([0, 5, 10], [0, 0, 0]);
    shadows.update(camera);
    const { pass, camera: cascadeCamera } = shadows.getCascade(0);
    // The caster covers the whole cascade at depth 0.25: its own shader, the cascade's camera at group 0.
    const pipeline = await eng.compileRenderPipelineAsync(pass, {
        label: 'RG11 caster', depthOnly: true, depthBias: 2,
        shaderCode: /* wgsl */ `
            @group(0) @binding(0) var<uniform> camera: array<vec4<f32>, 27>;
            @vertex fn vs_main(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
                let p = vec2<f32>(f32((i << 1u) & 2u), f32(i & 2u));
                return vec4<f32>(p * 2.0 - 1.0, 0.25 + camera[0].x * 0.0, 1.0);
            }`,
    });
    const caster = eng.createBatch(pass, { pipeline, storage: false, strideFloats: 4, maxInstances: 1, cameraBuffer: cascadeCamera });
    caster.currentInstanceCount = 1;
    const drawQuiet = await quiet(() => eng.render(shadows.getPasses()));
    // Read the depth layers back through a compute textureLoad (depth24plus cannot be copied).
    const out = dev.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const probe = eng.createComputeStage({ name: 'RG11 probe', shaderCode: /* wgsl */ `
        @group(0) @binding(0) var maps: texture_depth_2d_array;
        @group(0) @binding(1) var<storage, read_write> out: array<f32>;
        @compute @workgroup_size(1) fn cs_main() {
            out[0] = textureLoad(maps, vec2<i32>(128, 128), 0, 0);
            out[1] = textureLoad(maps, vec2<i32>(128, 128), 1, 0);
        }` });
    eng.setComputePassBindGroup(probe, [{ binding: 0, resource: shadows.receiverEntries()[0].resource }, { binding: 1, resource: { buffer: out } }], 0);
    eng.render([probe]);
    const buf = dev.createBuffer({ size: 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = dev.createCommandEncoder();
    enc.copyBufferToBuffer(out, 0, buf, 0, 16);
    dev.queue.submit([enc.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const [layer0, layer1] = new Float32Array(buf.getMappedRange().slice(0, 8));
    buf.unmap();
    check('RG11 (NG-11): a caster drawn by the caller into getCascade(0).pass, with its own depth-only pipeline, fills cascade 0\'s layer only',
        drawQuiet && pass.batches.includes(caster) && shadows.getPasses().length === 2 && Math.abs(layer0 - 0.25) < 1e-3 && layer1 === 1,
        `quiet ${drawQuiet}; ${shadows.getPasses().length} cascade passes; depth at the centre: cascade 0 ${layer0} (want 0.25), ` +
        `cascade 1 ${layer1} (want 1: cleared, though only cascade 0 was asked for)`);
    shadows.destroy();
    done();
}

await finish('All core GPU tests passed.');
