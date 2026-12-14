// The draw loop: what a batch costs a frame and what its draw can say (docs/draw-loop-design.md §5 to §8, §10).
// Headless, over mock devices: the questions are "what state did the encoder hold at each draw", "what did the
// engine ask the device for" and "what did it refuse", which a rendered image does not answer. The device half is
// test/drawloop-gpu/run.js; the loop's allocation (DLH5) is test/draw-loop-alloc.test.mjs.
//   npm run build:lib && node test/draw-loop.test.mjs
//
// D1, the loop and the draw:
//   DLH1 (I, P2)  random passes, several frames, their batches changed between frames: the encoder's state at every
//                 draw is L0's (the loop before item 28), stale entries included, and each draw's arguments are §7's;
//                 never more calls than L0, none that sets what is already set, none overwritten before a draw
//   DLH4 (P6)     every refusal (§11), its message verbatim
//   DLH6 (P5)     the new fields at their defaults make L0's draws, argument for argument
//   DLH7 (§8)     group0 as entries or as a group; no instance storage; an arguments buffer given; NG-25's caster;
//                 item 25's camera check with group0
//   DLH8          the core guide's example
// D2, the bundle (§6):
//   DLH2          Σ reads every field the loop reads
//   DLH3 (P4, R)  each field of Σ, changed on one batch (or the pass's), records the pass again, and the new bundle
//                 draws what the direct loop would; nothing changed, nothing recorded; the bundle's targets

globalThis.GPUBufferUsage = globalThis.GPUBufferUsage ?? {
    MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32,
    UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512,
};
globalThis.GPUTextureUsage = globalThis.GPUTextureUsage ?? {
    COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16,
};

const { NullGraph, RenderPipeline, RenderPassNode, RenderBatch } = await import('../dist/index.js');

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

/** A seeded random in [0, 1), as the depth suites': the scenes are the same every run. */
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

// =====================================================================================================================
// A pass encoder that keeps the state WebGPU keeps, and L0
// =====================================================================================================================

/**
 * A render pass encoder that holds what a WebGPU pass holds between draws (the pipeline, the group at each index, the
 * vertex buffer at slot 0, the index buffer and its format) and records, at each draw, the draw and that state. It
 * counts every call; a call that sets what is already set (`redundant`); and a call whose value is set again before
 * any draw reads it (`dead`).
 */
function trackingPass(k) {
    const state = { pipeline: undefined, groups: new Array(k).fill(undefined), vb: undefined, ib: undefined, fmt: undefined };
    const written = new Set();
    const out = { draws: [], calls: 0, redundant: 0, dead: 0, bundles: [] };
    const write = (slot, same) => {
        out.calls++;
        if (same) out.redundant++;
        if (written.has(slot)) out.dead++;
        written.add(slot);
    };
    const draw = (kind, args) => {
        out.calls++;
        written.clear();
        out.draws.push({ kind, args, pipeline: state.pipeline, groups: [...state.groups], vb: state.vb, ib: state.ib, fmt: state.fmt });
    };
    out.encoder = {
        setPipeline(p) { write('pipeline', p === state.pipeline); state.pipeline = p; },
        setBindGroup(i, g) {
            if (!(Number.isInteger(i) && i >= 0 && i < k)) throw new Error(`setBindGroup(${i}): not a group of this device (maxBindGroups ${k})`);
            write(`group ${i}`, g === state.groups[i]);
            state.groups[i] = g;
        },
        setVertexBuffer(slot, b) { write('vertex', b === state.vb); state.vb = b; },
        setIndexBuffer(b, f) { write('index', b === state.ib && f === state.fmt); state.ib = b; state.fmt = f; },
        setViewport() { out.calls++; },
        setScissorRect() { out.calls++; },
        draw: (...a) => draw('draw', a),
        drawIndexed: (...a) => draw('drawIndexed', a),
        drawIndexedIndirect: (...a) => draw('drawIndexedIndirect', a),
        executeBundles(bundles) { out.calls++; out.bundles.push(bundles); },
        end() {},
    };
    return out;
}

/**
 * L0, the pass loop before item 28 (RenderPipeline.ts at 1.3.5), on `enc`: every call for every batch it draws, the
 * batch's own group 0 first, then its custom groups by `for…in`. Its draws take §7's fields where L0 had zeros, so its
 * state and arguments are what I asks of the new loop (DLH6 holds the zeros).
 */
function referenceLoop(enc, node, passSize) {
    let narrowed = false;
    for (const batch of node.batches) {
        if (!batch.isIndirect && batch.currentInstanceCount === 0) continue;
        if (batch.viewport && (batch.viewport[2] <= 0 || batch.viewport[3] <= 0)) continue;
        enc.setPipeline(batch.pipeline);
        enc.setBindGroup(0, batch.bindGroup);
        if (batch.viewport) {
            const [x, y, w, h] = batch.viewport;
            enc.setViewport(x, y, w, h, 0, 1);
            enc.setScissorRect(x, y, w, h);
            narrowed = true;
        } else if (narrowed && passSize) {
            enc.setViewport(0, 0, passSize[0], passSize[1], 0, 1);
            enc.setScissorRect(0, 0, passSize[0], passSize[1]);
            narrowed = false;
        }
        if (batch.customBindGroups) {
            for (const key in batch.customBindGroups) {
                const index = parseInt(key, 10);
                enc.setBindGroup(index, batch.customBindGroups[index]);
            }
        }
        if (batch.vertexBuffer) enc.setVertexBuffer(0, batch.vertexBuffer);
        if (batch.indexBuffer) enc.setIndexBuffer(batch.indexBuffer, batch.indexFormat);
        if (batch.isIndirect && batch.indirectBuffer) {
            enc.drawIndexedIndirect(batch.indirectBuffer, batch.indirectOffset);
        } else if (batch.vertexBuffer && batch.indexBuffer) {
            enc.drawIndexed(batch.indexCount, batch.currentInstanceCount, batch.firstIndex, batch.baseVertex, batch.firstInstance);
        } else {
            enc.draw(batch.vertexCount, batch.currentInstanceCount, batch.firstVertex, batch.firstInstance);
        }
    }
}

/**
 * A render bundle encoder over a tracking pass: what a bundle records, with the state it holds at each draw. It has
 * no viewport, scissor or bundles of its own (DL2's B2), so a call to one throws.
 */
function trackingBundleEncoder(k, descriptor) {
    const recorded = trackingPass(k);
    recorded.descriptor = descriptor;
    const encoder = { ...recorded.encoder };
    delete encoder.setViewport; delete encoder.setScissorRect; delete encoder.executeBundles; delete encoder.end;
    encoder.finish = (d) => ({ label: d?.label, recorded });
    return encoder;
}

/** A RenderPipeline over a device whose passes are tracking passes, `k` groups. */
function loopOn(k) {
    const passes = [];
    const device = {
        limits: { maxBindGroups: k },
        createRenderBundleEncoder: (d) => trackingBundleEncoder(k, d),
        createCommandEncoder: () => ({
            beginRenderPass: () => { const p = trackingPass(k); passes.push(p); return p.encoder; },
            beginComputePass: () => {
                const p = { groups: [], pipelines: [] };
                passes.push(p);
                return {
                    setPipeline(x) { p.pipelines.push(x); }, setBindGroup(i, g) { p.groups.push([i, g]); },
                    dispatchWorkgroups() {}, dispatchWorkgroupsIndirect() {}, end() {},
                };
            },
            finish: () => ({}),
        }),
        queue: { writeBuffer() {}, submit() {} },
    };
    const ctx = { device, reversedDepth: false, width: 64, height: 32, getScreenView: () => ({}), depthTexture: { createView: () => ({}) } };
    return { loop: new RenderPipeline(ctx), passes };
}

const nameOf = (x) => x === undefined ? 'unset' : x === null ? 'null' : typeof x === 'object' ? (x.name ?? 'an object') : String(x);

/** The new loop's pass against L0's on the same batches: every draw, its state and its arguments; then the calls. */
function compareDraws(got, want, where, k) {
    assert(got.draws.length === want.draws.length, `${where}: ${got.draws.length} draws, L0 ${want.draws.length}`);
    for (let d = 0; d < want.draws.length; d++) {
        const a = got.draws[d], b = want.draws[d], at = `${where}, draw ${d}`;
        assert(a.kind === b.kind, `${at}: ${a.kind}, L0 ${b.kind}`);
        const args = (x) => x.args.map(nameOf).join(', ');
        assert(a.args.length === b.args.length && a.args.every((x, i) => x === b.args[i]), `${at}: ${a.kind}(${args(a)}), L0 ${b.kind}(${args(b)})`);
        assert(a.pipeline === b.pipeline, `${at}: pipeline ${nameOf(a.pipeline)}, L0 ${nameOf(b.pipeline)}`);
        for (let i = 0; i < k; i++) assert(a.groups[i] === b.groups[i], `${at}: group ${i} ${nameOf(a.groups[i])}, L0 ${nameOf(b.groups[i])}`);
        assert(a.vb === b.vb, `${at}: vertex buffer ${nameOf(a.vb)}, L0 ${nameOf(b.vb)}`);
        assert(a.ib === b.ib && a.fmt === b.fmt, `${at}: index buffer ${nameOf(a.ib)} ${a.fmt}, L0 ${nameOf(b.ib)} ${b.fmt}`);
    }
    assert(got.calls <= want.calls, `${where}: ${got.calls} calls, more than L0's ${want.calls}`);
    assert(got.redundant === 0, `${where}: ${got.redundant} call(s) set what was already set`);
    assert(got.dead === 0, `${where}: ${got.dead} call(s) set a value no draw read`);
}

/** Random batches over small pools, so pipelines, groups and buffers are shared or not; `mutate` changes one field. */
function scene(seed, k) {
    const rnd = random(seed);
    const int = (n) => Math.floor(rnd() * n);
    const pick = (xs) => xs[int(xs.length)];
    const pool = (name, n) => Array.from({ length: n }, (_, i) => ({ name: `${name} ${i}` }));
    const pools = {
        pipelines: pool('pipeline', 1 + int(3)), groups: pool('shared group', 3),
        vertex: pool('vertices', 1 + int(3)), index: pool('indices', 1 + int(3)), args: pool('arguments', 2),
    };
    let made = 0;
    const fresh = (what) => ({ name: `${what} #${made++}` });
    const fields = [
        (b) => { b.pipeline = pick(pools.pipelines); },
        (b) => { b.bindGroup = rnd() < 0.5 ? fresh('own group') : pick(pools.groups); },
        (b) => {
            // Both shapes a caller writes: the object RenderBatch starts with, and an array.
            const custom = rnd() < 0.2 ? [] : {};
            for (let i = 0; i < k; i++) {
                if (rnd() < (i === 0 ? 0.3 : 0.45)) custom[i] = rnd() < 0.6 ? pick(pools.groups) : fresh(`group ${i}`);
            }
            b.customBindGroups = custom;
        },
        (b) => { const g = rnd(); b.vertexBuffer = g < 0.85 ? pick(pools.vertex) : null; b.indexBuffer = g < 0.7 ? pick(pools.index) : null; },
        (b) => { b.indexFormat = rnd() < 0.5 ? 'uint16' : 'uint32'; },
        (b) => { b.indexCount = 3 * (1 + int(20)); b.vertexCount = 3 * (1 + int(5)); },
        (b) => { b.currentInstanceCount = rnd() < 0.12 ? 0 : 1 + int(4); },
        (b) => { b.isIndirect = rnd() < 0.3; b.indirectBuffer = b.isIndirect && rnd() < 0.9 ? pick(pools.args) : undefined; b.indirectOffset = 4 * int(20); },
        (b) => { b.firstIndex = int(100); b.baseVertex = int(200) - 100; b.firstVertex = int(50); b.firstInstance = int(8); },
        (b) => { b.viewport = rnd() < 0.1 ? [int(32), int(16), 8 * int(3), 16] : undefined; },
    ];
    const make = () => { const b = new RenderBatch(); for (const f of fields) f(b); return b; };
    return { rnd, int, make, mutate: (b) => pick(fields)(b) };
}

const target = (name) => new RenderPassNode({
    name, isMainScreenPass: false, colorAttachments: [{ view: {}, loadOp: 'clear', storeOp: 'store' }], size: [64, 32],
});

log('DLH1: the loop');

await check('DLH1 (I, P2) the state at every draw is L0\'s, stale entries included; no call sets what is set or is overwritten', () => {
    let draws = 0, saved = 0, oldRedundant = 0, oldDead = 0;
    for (let seed = 1; seed <= 300; seed++) {
        const k = seed % 3 === 0 ? 8 : 4;
        const s = scene(seed, k);
        const passes = [target('first'), target('second')];
        for (const p of passes) for (let j = 1 + s.int(24); j > 0; j--) p.addBatch(s.make());
        // One batch in both passes, first in the second: what the first pass set is not the second's (§5's scratch).
        if (s.rnd() < 0.6) passes[1].batches.unshift(passes[0].batches.at(-1));
        const { loop, passes: drawn } = loopOn(k);
        for (let frame = 0; frame < 3; frame++) {
            const from = drawn.length;
            loop.render(passes);
            passes.forEach((p, i) => {
                const got = drawn[from + i], want = trackingPass(k);
                referenceLoop(want.encoder, p, p.size);
                compareDraws(got, want, `seed ${seed} (k ${k}), frame ${frame}, pass ${i}`, k);
                draws += want.draws.length; saved += want.calls - got.calls;
                oldRedundant += want.redundant; oldDead += want.dead;
            });
            // Between frames: a field changed on a third of the batches, one removed, one added.
            for (const p of passes) {
                for (const b of p.batches) if (s.rnd() < 0.33) s.mutate(b);
                if (p.batches.length > 1 && s.rnd() < 0.3) p.batches.splice(s.int(p.batches.length), 1);
                if (s.rnd() < 0.3) p.batches.splice(s.int(p.batches.length + 1), 0, s.make());
            }
        }
    }
    // The counters can see what they look for: L0 makes such calls on the same batches.
    assert(oldRedundant > 0 && oldDead > 0, `L0 made ${oldRedundant} redundant and ${oldDead} dead calls; the tracker sees neither`);
    log(`        ${draws} draws compared; ${saved} calls fewer than L0 (L0: ${oldRedundant} redundant, ${oldDead} overwritten)`);
});

await check('DLH1 a compute stage\'s groups, walked by index, are set as before', () => {
    const { loop, passes } = loopOn(4);
    const g0 = { name: 'g0' }, g2 = { name: 'g2' }, g3 = { name: 'g3' };
    const stage = {
        kind: 'compute', enabled: true, preClearBuffers: [], computePipeline: { name: 'cull' },
        customBindGroups: { 0: g0, 2: g2, 3: g3 }, dispatchCount: [1, 1, 1],
    };
    const sparse = [];
    sparse[0] = g0; sparse[2] = g2; sparse[3] = g3;
    const arrayStage = { ...stage, customBindGroups: sparse };
    loop.render([stage, arrayStage]);
    const groups = passes[0].groups.map(([i, g]) => `${i}:${g.name}`).join(' ');
    assert(groups === '0:g0 2:g2 3:g3 0:g0 2:g2 3:g3', `groups set: ${groups}`);
});

// =====================================================================================================================
// The engine over a recording device
// =====================================================================================================================

function recordingDevice({ maxBindGroups = 4 } = {}) {
    const rec = { buffers: [], bindGroups: [], passes: [], writes: [] };
    const pipeline = (d) => ({ label: d.label, descriptor: d, getBindGroupLayout: (group) => ({ group, of: d.label }) });
    const device = {
        features: new Set(),
        adapterInfo: { vendor: 'mock' },
        limits: { maxComputeWorkgroupsPerDimension: 65535, maxBindGroups },
        createBuffer: (d) => {
            const buffer = { ...d, destroyed: false, getMappedRange: () => new ArrayBuffer(d.size), unmap() {}, destroy() { buffer.destroyed = true; } };
            rec.buffers.push(buffer);
            return buffer;
        },
        createTexture: (d) => { const tex = { ...d, createView: () => ({ texture: tex }), destroy() {} }; return tex; },
        createSampler: () => ({}),
        createShaderModule: (d) => ({ code: d.code, label: d.label }),
        createRenderPipeline: (d) => pipeline(d),
        createRenderPipelineAsync: (d) => Promise.resolve(pipeline(d)),
        createComputePipeline: (d) => pipeline(d),
        createComputePipelineAsync: (d) => Promise.resolve(pipeline(d)),
        createBindGroup: (d) => { const g = { descriptor: d }; rec.bindGroups.push(g); return g; },
        createRenderBundleEncoder: (d) => trackingBundleEncoder(maxBindGroups, d),
        pushErrorScope: () => {},
        popErrorScope: () => Promise.resolve(null),
        createCommandEncoder: () => ({
            beginRenderPass: () => { const p = trackingPass(maxBindGroups); rec.passes.push(p); return p.encoder; },
            beginComputePass: () => ({ setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, dispatchWorkgroupsIndirect() {}, end() {} }),
            finish: () => ({}),
        }),
        queue: { writeBuffer: (...a) => rec.writes.push(a), writeTexture() {}, submit() {} },
        destroy() {},
    };
    return { device, rec };
}

async function engineOnMock(options = {}) {
    const mock = recordingDevice(options);
    const engine = new NullGraph();
    const res = await engine.init(null, { device: mock.device, width: 64, height: 32, ...(options.reversedDepth ? { reversedDepth: true } : {}) });
    assert(res.success, `init failed: ${res.error}`);
    return { engine, mock };
}

const SHADER = `@vertex fn vs_main() -> @builtin(position) vec4f { return vec4f(0.0); }
@fragment fn fs_main() -> @location(0) vec4f { return vec4f(1.0); }`;
const BASE = { shaderCode: SHADER, strideFloats: 4, maxInstances: 1 };
const buffer = (mock, size, usage, label) => mock.device.createBuffer({ label, size, usage });
const INDIRECT = () => GPUBufferUsage.INDIRECT | GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;

log('DLH6: the defaults');

await check('DLH6 (P5) the new fields at their defaults make L0\'s draws, argument for argument', async () => {
    const { engine, mock } = await engineOnMock();
    const pass = engine.createPass({ name: 'scene', isMainScreenPass: true });
    const vb = buffer(mock, 96, GPUBufferUsage.VERTEX), ib = buffer(mock, 72, GPUBufferUsage.INDEX);
    const indexed = engine.createBatch(pass, { ...BASE, maxInstances: 4, label: 'indexed' });
    engine.setBatchGeometry(indexed, vb, ib, 36, 'uint16');
    engine.updateBatchData(indexed, new Float32Array(16), 2);
    const indirect = engine.createBatch(pass, { ...BASE, isIndirect: true, label: 'indirect' });
    engine.setBatchGeometry(indirect, vb, ib, 36, 'uint16');
    const plain = engine.createBatch(pass, { ...BASE, vertexCount: 6, label: 'plain' });
    engine.updateBatchData(plain, new Float32Array(4), 1);
    for (const b of [indexed, indirect, plain]) {
        for (const f of ['firstIndex', 'baseVertex', 'firstVertex', 'firstInstance', 'indirectOffset']) {
            assert(b[f] === 0, `batch "${b.label}": ${f} is ${b[f]}, not 0`);
        }
    }
    engine.render([pass]);
    const draws = mock.rec.passes.at(-1).draws.map(d => [d.kind, ...d.args]);
    const want = [['drawIndexed', 36, 2, 0, 0, 0], ['drawIndexedIndirect', indirect.indirectBuffer, 0], ['draw', 6, 1, 0, 0]];
    assert(JSON.stringify(draws.map(d => d.map(nameOf))) === JSON.stringify(want.map(d => d.map(nameOf))) &&
        draws[1][1] === indirect.indirectBuffer, `draws ${JSON.stringify(draws.map(d => d.map(nameOf)))}`);
});

log('DLH7: group 0 given by its caller');

await check('DLH7 group0 entries become the batch\'s group 0, from its pipeline\'s layout; no instance storage is made', async () => {
    const { engine, mock } = await engineOnMock();
    const pass = engine.createPass({ name: 'scene', isMainScreenPass: true });
    const pipeline = await engine.compileRenderPipelineAsync(pass, { shaderCode: SHADER, label: 'skinned' });
    const regions = buffer(mock, 1024, GPUBufferUsage.STORAGE, 'regions');
    const entries = [
        { binding: 0, resource: { buffer: engine.ctx.cameraUniformBuffer } },
        { binding: 1, resource: { buffer: regions, offset: 256, size: 64 } },
    ];
    const buffers = mock.rec.buffers.length, groups = mock.rec.bindGroups.length;
    const batch = engine.createBatch(pass, { pipeline, group0: entries, label: 'rocks' });
    assert(mock.rec.buffers.length === buffers, `${mock.rec.buffers.length - buffers} buffer(s) made`);
    assert(mock.rec.bindGroups.length === groups + 1, `${mock.rec.bindGroups.length - groups} group(s) made`);
    const made = mock.rec.bindGroups.at(-1);
    assert(batch.bindGroup === made, 'the batch\'s bindGroup is not the group made');
    assert(made.descriptor.layout.group === 0 && made.descriptor.layout.of === 'skinned', `layout ${JSON.stringify(made.descriptor.layout)}`);
    const e = made.descriptor.entries;
    assert(e.length === 2 && e[0].binding === 0 && e[0].resource.buffer === engine.ctx.cameraUniformBuffer &&
        e[1].binding === 1 && e[1].resource.buffer === regions && e[1].resource.offset === 256 && e[1].resource.size === 64,
    'the entries were not taken as given');
    assert(batch.storageBuffer === undefined, 'a storage buffer was set');
    assert(batch.stride === 0 && batch.maxInstanceCount === 0, `stride ${batch.stride}, maxInstanceCount ${batch.maxInstanceCount}`);
    assert(batch.label === 'rocks', `label ${batch.label}`);
    // Drawn as any batch: its group 0 is the one given, its instances the caller's count.
    batch.currentInstanceCount = 3;
    engine.render([pass]);
    const draw = mock.rec.passes.at(-1).draws[0];
    assert(draw.groups[0] === made && draw.args[1] === 3, 'not drawn with its group 0 and count');
});

await check('DLH7 a group0 group is taken as it is, and batches share it', async () => {
    const { engine, mock } = await engineOnMock();
    const pass = engine.createPass({ name: 'scene', isMainScreenPass: true });
    const pipeline = await engine.compileRenderPipelineAsync(pass, { shaderCode: SHADER, label: 'shared' });
    const group = mock.device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [] });
    const buffers = mock.rec.buffers.length, groups = mock.rec.bindGroups.length;
    const a = engine.createBatch(pass, { pipeline, group0: group, firstInstance: 0, label: 'a' });
    const b = engine.createBatch(pass, { pipeline, group0: group, firstInstance: 7, label: 'b' });
    assert(a.bindGroup === group && b.bindGroup === group, 'the group was not taken as it is');
    assert(mock.rec.buffers.length === buffers && mock.rec.bindGroups.length === groups, 'something was made');
    assert(a.firstInstance === 0 && b.firstInstance === 7, `firstInstance ${a.firstInstance}, ${b.firstInstance}`);
    // §8.3: set once for the pipeline, each batch's records chosen by its firstInstance.
    const vb = buffer(mock, 96, GPUBufferUsage.VERTEX), ib = buffer(mock, 4896, GPUBufferUsage.INDEX);
    engine.setBatchGeometry(a, vb, ib, 36, 'uint32', { firstIndex: 0, baseVertex: 0 });
    engine.setBatchGeometry(b, vb, ib, 36, 'uint32', { firstIndex: 36, baseVertex: 24 });
    a.currentInstanceCount = b.currentInstanceCount = 1;
    engine.render([pass]);
    const p = mock.rec.passes.at(-1);
    assert(p.calls === 6, `${p.calls} calls; want setPipeline, setBindGroup, setVertexBuffer, setIndexBuffer and two draws`);
    assert(JSON.stringify(p.draws.map(d => d.args)) === '[[36,1,0,0,0],[36,1,36,24,7]]', `draws ${JSON.stringify(p.draws.map(d => d.args))}`);
});

await check('DLH7 an indirect batch with group0: its own arguments buffer and nothing else; given one, nothing', async () => {
    const { engine, mock } = await engineOnMock();
    const pass = engine.createPass({ name: 'scene', isMainScreenPass: true });
    const pipeline = await engine.compileRenderPipelineAsync(pass, { shaderCode: SHADER, label: 'p' });
    const group = mock.device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [] });
    let buffers = mock.rec.buffers.length;
    const own = engine.createBatch(pass, { pipeline, group0: group, isIndirect: true, label: 'own' });
    const made = mock.rec.buffers.slice(buffers);
    assert(made.length === 1 && made[0] === own.indirectBuffer && made[0].size === 20 && (made[0].usage & GPUBufferUsage.INDIRECT),
        `made ${made.map(b => b.size).join(', ')}`);
    assert(own.sourceStorageBuffer === undefined && own.storageBuffer === undefined, 'instance storage was made');
    const args = buffer(mock, 400, INDIRECT(), 'arguments');
    buffers = mock.rec.buffers.length;
    const given = engine.createBatch(pass, { pipeline, group0: group, isIndirect: true, indirectBuffer: args, indirectOffset: 40, label: 'given' });
    assert(mock.rec.buffers.length === buffers, 'a buffer was made');
    assert(given.indirectBuffer === args && given.indirectOffset === 40, `indirectBuffer ${nameOf(given.indirectBuffer)} at ${given.indirectOffset}`);
    engine.render([pass]);
    const draws = mock.rec.passes.at(-1).draws;
    assert(draws[1].kind === 'drawIndexedIndirect' && draws[1].args[0] === args && draws[1].args[1] === 40, 'not drawn from its offset');
    engine.clearBatch(pass, given);
    engine.clearBatch(pass, own);
    assert(!args.destroyed, 'clearBatch destroyed the caller\'s arguments buffer');
    assert(own.indirectBuffer.destroyed, 'clearBatch kept the batch\'s own arguments buffer');
});

await check('DLH7 a compiled batch with group0 takes its own pipeline\'s layout; createBatchAsync keeps the entries as given', async () => {
    const { engine, mock } = await engineOnMock();
    const pass = engine.createPass({ name: 'scene', isMainScreenPass: true });
    const regions = buffer(mock, 1024, GPUBufferUsage.STORAGE, 'regions');
    const entries = () => [{ binding: 0, resource: { buffer: engine.ctx.cameraUniformBuffer } }, { binding: 1, resource: { buffer: regions, offset: 256 } }];
    const compiled = engine.createBatch(pass, { shaderCode: SHADER, group0: entries(), label: 'compiled' });
    assert(compiled.bindGroup.descriptor.layout.of === 'compiled', `layout of ${compiled.bindGroup.descriptor.layout.of}`);
    const given = entries();
    const pending = engine.createBatchAsync(pass, { shaderCode: SHADER, group0: given, label: 'async' });
    given[1].resource.offset = 512;
    given.push({ binding: 9, resource: { buffer: regions } });
    const batch = await pending;
    const e = batch.bindGroup.descriptor.entries;
    assert(e.length === 2 && e[1].resource.offset === 256, `entries ${JSON.stringify(e.map(x => [x.binding, x.resource.offset]))}`);
});

await check('DLH7 NG-25: a caster made from the main batch\'s buffers allocates nothing and frees nothing of its', async () => {
    const { engine, mock } = await engineOnMock();
    const scene = engine.createPass({ name: 'scene', isMainScreenPass: true });
    const cascade = engine.createPass({
        name: 'cascade 0', isMainScreenPass: false,
        depthStencilAttachment: { view: {}, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
    const main = engine.createBatch(scene, { ...BASE, isIndirect: true, strideFloats: 16, maxInstances: 8, label: 'main' });
    const casterPipeline = await engine.compileRenderPipelineAsync(cascade, { shaderCode: SHADER, depthOnly: true, label: 'caster' });
    const cascadeCamera = buffer(mock, 432, GPUBufferUsage.UNIFORM, 'cascade camera');
    const buffers = mock.rec.buffers.length;
    const caster = engine.createBatch(cascade, {
        pipeline: casterPipeline, isIndirect: true, label: 'caster',
        group0: [{ binding: 0, resource: { buffer: cascadeCamera } }, { binding: 1, resource: { buffer: main.storageBuffer } }],
        indirectBuffer: main.indirectBuffer, indirectOffset: main.indirectOffset,
    });
    assert(mock.rec.buffers.length === buffers, `${mock.rec.buffers.length - buffers} buffer(s) allocated`);
    engine.clearBatch(cascade, caster);
    assert(!main.indirectBuffer.destroyed && !main.storageBuffer.destroyed && !main.sourceStorageBuffer.destroyed, 'the main batch lost a buffer');
});

await check('DLH7 item 25\'s camera check with group0: entries binding the engine\'s camera are checked; others are the caller\'s', async () => {
    const { engine, mock } = await engineOnMock({ reversedDepth: true });
    const standard = engine.createPass({
        name: 'own', isMainScreenPass: false, colorAttachments: [{ view: {}, loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment: { view: {}, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
    const pipeline = await engine.compileRenderPipelineAsync({ depth: true }, { shaderCode: SHADER, label: 'p' });
    const other = buffer(mock, 432, GPUBufferUsage.UNIFORM, 'another camera');
    throws(() => engine.createBatch(standard, { pipeline, group0: [{ binding: 0, resource: { buffer: engine.ctx.cameraUniformBuffer } }], label: 'engine camera' }),
        'batch "engine camera": it projects with the engine\'s reversed camera into a standard pass; give the pass reversedDepth: true.', 'engine camera');
    engine.createBatch(standard, { pipeline, group0: [{ binding: 0, resource: { buffer: other } }], label: 'another camera' });
    engine.createBatch(standard, { pipeline, group0: mock.device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [] }), label: 'a group' });
});

log('DLH4: the refusals');

await check('DLH4 (P6) group0 with what describes the group the engine makes', async () => {
    const { engine, mock } = await engineOnMock();
    const pass = engine.createPass({ name: 'scene', isMainScreenPass: true });
    const pipeline = await engine.compileRenderPipelineAsync(pass, { shaderCode: SHADER, label: 'p' });
    const group0 = [{ binding: 0, resource: { buffer: engine.ctx.cameraUniformBuffer } }];
    const camera = buffer(mock, 432, GPUBufferUsage.UNIFORM);
    throws(() => engine.createBatch(pass, { pipeline, group0, cameraBuffer: camera, label: 'rocks' }),
        'batch "rocks": cameraBuffer describes the group 0 the engine makes; this batch\'s group0 is given.', 'cameraBuffer');
    throws(() => engine.createBatch(pass, { pipeline, group0, storage: false, label: 'rocks' }),
        'batch "rocks": storage describes the group 0 the engine makes; this batch\'s group0 is given.', 'storage');
    throws(() => engine.createBatch(pass, { pipeline, group0, strideFloats: 16, label: 'rocks' }),
        'batch "rocks": strideFloats sizes the instance storage the engine makes; this batch\'s group0 is given.', 'strideFloats');
    throws(() => engine.createBatch(pass, { pipeline, group0, maxInstances: 8, label: 'rocks' }),
        'batch "rocks": maxInstances sizes the instance storage the engine makes; this batch\'s group0 is given.', 'maxInstances');
    await rejects(() => engine.createBatchAsync(pass, { shaderCode: SHADER, group0, strideFloats: 16, label: 'rocks' }),
        'batch "rocks": strideFloats sizes the instance storage the engine makes; this batch\'s group0 is given.', 'async');
});

await check('DLH4 (P6) without group0, strideFloats and maxInstances are both needed', async () => {
    const { engine } = await engineOnMock();
    const pass = engine.createPass({ name: 'scene', isMainScreenPass: true });
    const message = 'batch "rocks": strideFloats and maxInstances size its instance storage; give both, or group0.';
    throws(() => engine.createBatch(pass, { shaderCode: SHADER, label: 'rocks' }), message, 'neither');
    throws(() => engine.createBatch(pass, { shaderCode: SHADER, strideFloats: 4, label: 'rocks' }), message, 'no maxInstances');
    throws(() => engine.createBatch(pass, { shaderCode: SHADER, maxInstances: 4, label: 'rocks' }), message, 'no strideFloats');
});

await check('DLH4 (P6) updateBatchData refuses a batch whose group0 is given', async () => {
    const { engine } = await engineOnMock();
    const pass = engine.createPass({ name: 'scene', isMainScreenPass: true });
    const batch = engine.createBatch(pass, { shaderCode: SHADER, group0: [], label: 'rocks' });
    throws(() => engine.updateBatchData(batch, new Float32Array(16), 1),
        'batch "rocks": its group0 is given, so its instances are its caller\'s; write them there and set currentInstanceCount.', 'updateBatchData');
});

await check('DLH4 (P6) an arguments buffer given: its offset, its usage, its room, and an indirect batch', async () => {
    const { engine, mock } = await engineOnMock();
    const pass = engine.createPass({ name: 'scene', isMainScreenPass: true });
    const args = buffer(mock, 32, INDIRECT());
    throws(() => engine.createBatch(pass, { ...BASE, isIndirect: true, indirectBuffer: args, indirectOffset: 6, label: 'rocks' }),
        'batch "rocks": indirectOffset 6 must be a non-negative multiple of 4.', 'offset 6');
    throws(() => engine.createBatch(pass, { ...BASE, isIndirect: true, indirectBuffer: args, indirectOffset: -4, label: 'rocks' }),
        'batch "rocks": indirectOffset -4 must be a non-negative multiple of 4.', 'offset -4');
    throws(() => engine.createBatch(pass, { ...BASE, isIndirect: true, indirectBuffer: buffer(mock, 32, GPUBufferUsage.STORAGE), label: 'rocks' }),
        'batch "rocks": indirectBuffer lacks GPUBufferUsage.INDIRECT, so the draw cannot read its arguments.', 'usage');
    throws(() => engine.createBatch(pass, { ...BASE, isIndirect: true, indirectBuffer: args, indirectOffset: 16, label: 'rocks' }),
        'batch "rocks": indirectBuffer is 32 bytes; five u32 at offset 16 need 36.', 'room');
    throws(() => engine.createBatch(pass, { ...BASE, indirectBuffer: args, label: 'rocks' }),
        'batch "rocks": indirectBuffer and indirectOffset are an indirect batch\'s; give isIndirect: true.', 'not indirect');
    throws(() => engine.createBatch(pass, { ...BASE, indirectOffset: 0, label: 'rocks' }),
        'batch "rocks": indirectBuffer and indirectOffset are an indirect batch\'s; give isIndirect: true.', 'not indirect, offset');
    throws(() => engine.createBatch(pass, { ...BASE, isIndirect: true, indirectOffset: 20, label: 'rocks' }),
        'batch "rocks": indirectOffset addresses a given indirectBuffer; this batch has none.', 'offset alone');
    // At the edge: 12 + 20 = 32 bytes fit.
    engine.createBatch(pass, { ...BASE, isIndirect: true, indirectBuffer: args, indirectOffset: 12, label: 'fits' });
});

await check('DLH4 (P6) firstInstance and firstVertex: non-negative integers, a direct draw\'s', async () => {
    const { engine } = await engineOnMock();
    const pass = engine.createPass({ name: 'scene', isMainScreenPass: true });
    throws(() => engine.createBatch(pass, { ...BASE, firstInstance: -1, label: 'rocks' }),
        'batch "rocks": firstInstance -1 must be a non-negative integer.', 'firstInstance -1');
    throws(() => engine.createBatch(pass, { ...BASE, firstVertex: 2.5, label: 'rocks' }),
        'batch "rocks": firstVertex 2.5 must be a non-negative integer.', 'firstVertex 2.5');
    throws(() => engine.createBatch(pass, { ...BASE, isIndirect: true, firstInstance: 3, label: 'rocks' }),
        'batch "rocks": firstInstance is a direct draw\'s; an indirect batch\'s comes from its arguments.', 'indirect firstInstance');
    throws(() => engine.createBatch(pass, { ...BASE, isIndirect: true, firstVertex: 3, label: 'rocks' }),
        'batch "rocks": firstVertex is a direct draw\'s; an indirect batch\'s comes from its arguments.', 'indirect firstVertex');
    const batch = engine.createBatch(pass, { ...BASE, firstInstance: 5, firstVertex: 9, label: 'fine' });
    assert(batch.firstInstance === 5 && batch.firstVertex === 9, `firstInstance ${batch.firstInstance}, firstVertex ${batch.firstVertex}`);
});

await check('DLH4 (P6) setBatchGeometry\'s range: integers, within the index buffer, a direct draw\'s', async () => {
    const { engine, mock } = await engineOnMock();
    const pass = engine.createPass({ name: 'scene', isMainScreenPass: true });
    const batch = engine.createBatch(pass, { ...BASE, label: 'rocks' });
    const vb = buffer(mock, 96, GPUBufferUsage.VERTEX), ib = buffer(mock, 4896, GPUBufferUsage.INDEX);
    throws(() => engine.setBatchGeometry(batch, vb, ib, 36, 'uint32', { firstIndex: 1200 }),
        'setBatchGeometry("rocks"): indices 1,200 to 1,236 run past the index buffer\'s 1,224 (uint32).', 'past the end');
    throws(() => engine.setBatchGeometry(batch, vb, ib, 36, 'uint16', { firstIndex: 2420 }),
        'setBatchGeometry("rocks"): indices 2,420 to 2,456 run past the index buffer\'s 2,448 (uint16).', 'uint16');
    throws(() => engine.setBatchGeometry(batch, vb, ib, 36, 'uint32', { firstIndex: -3 }),
        'setBatchGeometry("rocks"): firstIndex -3 must be a non-negative integer.', 'firstIndex -3');
    throws(() => engine.setBatchGeometry(batch, vb, ib, 36, 'uint32', { baseVertex: 0.5 }),
        'setBatchGeometry("rocks"): baseVertex 0.5 must be an integer.', 'baseVertex 0.5');
    const indirect = engine.createBatch(pass, { ...BASE, isIndirect: true, label: 'cull' });
    throws(() => engine.setBatchGeometry(indirect, vb, ib, 36, 'uint32', { firstIndex: 36 }),
        'setBatchGeometry("cull"): firstIndex and baseVertex are a direct draw\'s; an indirect batch\'s come from its arguments.', 'indirect');
    // Accepted: the last whole range, and a negative baseVertex (DL2's B7); a call without a range sets both to 0.
    engine.setBatchGeometry(batch, vb, ib, 36, 'uint32', { firstIndex: 1188, baseVertex: -24 });
    assert(batch.firstIndex === 1188 && batch.baseVertex === -24, `firstIndex ${batch.firstIndex}, baseVertex ${batch.baseVertex}`);
    engine.setBatchGeometry(batch, vb, ib, 36, 'uint32');
    assert(batch.firstIndex === 0 && batch.baseVertex === 0, `after a call without a range: ${batch.firstIndex}, ${batch.baseVertex}`);
    engine.setBatchGeometry(indirect, vb, ib, 36, 'uint32');
});

await check('DLH4 (P6) the setters refuse a group the loop would not walk', async () => {
    const { engine, mock } = await engineOnMock();
    const pass = engine.createPass({ name: 'scene', isMainScreenPass: true });
    const batch = engine.createBatch(pass, { ...BASE, label: 'rocks' });
    throws(() => engine.setRenderPassBindGroup(batch, [], 4),
        'setRenderPassBindGroup("rocks"): group 4 is past this device\'s maxBindGroups, 4.', 'setRenderPassBindGroup 4');
    throws(() => engine.setRenderPassBindGroup(batch, [], -1),
        'setRenderPassBindGroup("rocks"): group -1 must be an integer from 0 to 3.', 'setRenderPassBindGroup -1');
    throws(() => engine.createTextureBindGroup(batch, {}, {}, [], 5),
        'createTextureBindGroup("rocks"): group 5 is past this device\'s maxBindGroups, 4.', 'createTextureBindGroup');
    const material = { applyToBatch: () => { throw new Error('the material was asked'); }, destroy() {} };
    throws(() => engine.batchManager.attachMaterial(batch, material, 4),
        'attachMaterial("rocks"): group 4 is past this device\'s maxBindGroups, 4.', 'attachMaterial');
    const stage = engine.createComputeStage({ name: 'cull', shaderCode: '@compute @workgroup_size(1) fn cs_main() {}' });
    throws(() => engine.setComputePassBindGroup(stage, [], 4),
        'setComputePassBindGroup("cull"): group 4 is past this device\'s maxBindGroups, 4.', 'setComputePassBindGroup');
    // In range, as before: groups 0 to 3.
    engine.setRenderPassBindGroup(batch, [], 0);
    engine.setRenderPassBindGroup(batch, [], 3);
    engine.setComputePassBindGroup(stage, [], 3);
    // On a device with more groups, more are walked and taken.
    const wide = await engineOnMock({ maxBindGroups: 8 });
    const widePass = wide.engine.createPass({ name: 'scene', isMainScreenPass: true });
    const wideBatch = wide.engine.createBatch(widePass, { ...BASE, label: 'wide' });
    wide.engine.setRenderPassBindGroup(wideBatch, [], 7);
    throws(() => wide.engine.setRenderPassBindGroup(wideBatch, [], 8),
        'setRenderPassBindGroup("wide"): group 8 is past this device\'s maxBindGroups, 8.', 'eight groups');
    void mock;
});

log('DLH8: the guide');

// The guide's example (docs/api/core.md, "Every object of a pipeline from one buffer of each kind"): checked against
// the built types, bundled, and drawn on a mock, as core-requests.test.mjs checks the guide's cellDraws (R29).
await check('DLH8 the core guide\'s drawFromOneBuffer type-checks against dist\'s types, and its pass sets each shared thing once', async () => {
    const { readFileSync, mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
    const { execFileSync } = await import('node:child_process');
    const { join } = await import('node:path');
    const { fileURLToPath, pathToFileURL } = await import('node:url');
    const { build } = await import('esbuild');
    const root = fileURLToPath(new URL('../', import.meta.url));
    const guide = readFileSync(join(root, 'docs/api/core.md'), 'utf8');
    const examples = [...guide.matchAll(/```ts\r?\n([\s\S]*?)```/g)].map(m => m[1]).filter(s => s.includes('export function drawFromOneBuffer'));
    assert(examples.length === 1, `the guide holds ${examples.length} drawFromOneBuffer examples`);
    const dir = mkdtempSync(join(root, 'test/.draw-loop-'));
    try {
        writeFileSync(join(dir, 'example.ts'), examples[0]);
        writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: {
            target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', strict: true,
            noEmit: true, skipLibCheck: true, types: ['@webgpu/types'], lib: ['ES2022', 'DOM', 'DOM.Iterable'],
        }, files: ['example.ts'] }));
        try { execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--project', join(dir, 'tsconfig.json')], { cwd: root, stdio: 'pipe' }); }
        catch (error) { throw new Error(`the example does not type-check:\n${error.stdout}\n${error.stderr}`); }
        const output = await build({ stdin: { contents: examples[0], loader: 'ts', resolveDir: root },
            bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent' });
        const module = join(dir, 'example.mjs');
        writeFileSync(module, output.outputFiles[0].text);
        const { drawFromOneBuffer } = await import(pathToFileURL(module).href);

        const { engine, mock } = await engineOnMock();
        const scene = engine.createPass({ name: 'scene', isMainScreenPass: true });
        const pipeline = await engine.compileRenderPipelineAsync(scene, { shaderCode: SHADER, label: 'props' });
        const vertices = buffer(mock, 24 * 3 * 24, GPUBufferUsage.VERTEX), indices = buffer(mock, 4 * 36 * 3, GPUBufferUsage.INDEX);
        const records = buffer(mock, 64 * 8, GPUBufferUsage.STORAGE);
        const objects = [0, 1, 2].map(i => ({ name: `prop ${i}`, firstIndex: 36 * i, indexCount: 36, baseVertex: 24 * i, firstRecord: 2 * i, records: 1 + i }));
        const groups = mock.rec.bindGroups.length, made = mock.rec.buffers.length;
        const batches = drawFromOneBuffer(engine, scene, pipeline, vertices, indices, records, objects);
        assert(mock.rec.bindGroups.length === groups + 1 && mock.rec.buffers.length === made, 'more than the one group 0 was made');
        engine.render([scene]);
        const p = mock.rec.passes.at(-1);
        assert(p.calls === 7, `${p.calls} calls; want the pipeline, group 0 and both buffers once, and three draws`);
        assert(JSON.stringify(p.draws.map(d => d.args)) === '[[36,1,0,0,0],[36,2,36,24,2],[36,3,72,48,4]]', `draws ${JSON.stringify(p.draws.map(d => d.args))}`);
        assert(batches.every(b => b.storageBuffer === undefined), 'instance storage was made');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

// =====================================================================================================================
// D2: the bundle (§6)
// =====================================================================================================================

log('DLH2, DLH3: the bundle');

const COLOR = () => [{ view: {}, loadOp: 'clear', storeOp: 'store' }];
const DEPTH = () => ({ view: {}, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' });
/** A pass of its own, bundled, with a colour and a depth attachment and the targets that match them. */
const bundledTarget = (name) => new RenderPassNode({
    name, isMainScreenPass: false, colorAttachments: COLOR(), depthStencilAttachment: DEPTH(),
    bundle: { colorFormats: ['rgba8unorm'], depthStencilFormat: 'depth24plus' },
});

await check('DLH2 Σ reads every field the loop reads', () => {
    const k = 4;
    const reads = new Set(), groupReads = new Set();
    const spy = (target, log) => new Proxy(target, { get(t, key, receiver) { if (typeof key === 'string') log.add(key); return Reflect.get(t, key, receiver); } });
    const s = scene(11, k);
    const make = (kind) => {
        const b = s.make();
        b.viewport = undefined;
        b.currentInstanceCount = 2;
        b.isIndirect = kind === 'indirect';
        b.indirectBuffer = kind === 'indirect' ? { name: 'arguments' } : undefined;
        b.vertexBuffer = kind === 'plain' ? null : { name: 'vertices' };
        b.indexBuffer = kind === 'plain' ? null : { name: 'indices' };
        // The plain batch has no custom group 0, so the loop reads its own.
        const custom = {};
        for (let i = kind === 'plain' ? 1 : 0; i < k; i++) custom[i] = { name: `group ${i}` };
        b.customBindGroups = spy(custom, groupReads);
        return spy(b, reads);
    };
    const batches = [make('indexed'), make('indirect'), make('plain')];
    const { loop } = loopOn(k);
    const direct = target('direct');
    for (const b of batches) direct.addBatch(b);
    reads.clear(); groupReads.clear();
    loop.render([direct]);
    const loopReads = new Set(reads), loopGroups = new Set(groupReads);
    const bundled = bundledTarget('bundled');
    for (const b of batches) bundled.addBatch(b);
    loop.render([bundled]);
    reads.clear(); groupReads.clear();
    loop.render([bundled]);
    assert(bundled.bundleRecords === 1, `${bundled.bundleRecords} recordings`);
    const missing = [...loopReads].filter(f => !reads.has(f)).concat([...loopGroups].filter(g => !groupReads.has(g)).map(g => `customBindGroups[${g}]`));
    assert(missing.length === 0, `the loop reads what Σ does not: ${missing.join(', ')}`);
    assert(loopReads.size >= 17, `the loop read only ${[...loopReads].join(', ')}`);
});

await check('DLH3 (P4, R) each field of Σ, changed, records the pass again, and its bundle draws what the loop would', () => {
    const k = 4;
    const { loop, passes: drawn } = loopOn(k);
    const s = scene(7, k);
    const pass = bundledTarget('bundled');
    for (let j = 0; j < 12; j++) {
        const b = s.make();
        b.viewport = undefined;
        if (j === 5) { b.currentInstanceCount = 2; b.isIndirect = false; b.vertexBuffer = { name: 'v5' }; b.indexBuffer = { name: 'i5' }; }
        pass.addBatch(b);
    }
    /** A frame: the pass makes one call, executeBundles of one bundle. */
    const frame = (where) => {
        loop.render([pass]);
        const p = drawn.at(-1);
        assert(p.calls === 1 && p.bundles.length === 1 && p.bundles[0].length === 1, `${where}: ${p.calls} calls, ${p.draws.length} draws outside a bundle`);
        return p.bundles[0][0];
    };
    const expect = (bundle, where) => {
        const want = trackingPass(k);
        referenceLoop(want.encoder, pass, undefined);
        compareDraws(bundle.recorded, want, where, k);
    };
    const first = frame('first frame');
    assert(pass.bundleRecords === 1 && first.label === 'bundled', `first frame: ${pass.bundleRecords} recordings, label ${first.label}`);
    expect(first, 'first frame');
    assert(frame('second frame') === first && pass.bundleRecords === 1, 'an unchanged pass was recorded again');

    const another = (what) => ({ name: `another ${what}` });
    const batchChanges = [
        ['pipeline', b => { b.pipeline = another('pipeline'); }],
        ['bindGroup', b => { b.bindGroup = another('group 0'); }],
        ...[0, 1, 2, 3].map(i => [`customBindGroups[${i}]`, b => { b.customBindGroups[i] = another(`group ${i}`); }]),
        ['vertexBuffer', b => { b.vertexBuffer = another('vertices'); }],
        ['indexBuffer', b => { b.indexBuffer = another('indices'); }],
        ['indexFormat', b => { b.indexFormat = b.indexFormat === 'uint16' ? 'uint32' : 'uint16'; }],
        ['indexCount', b => { b.indexCount += 3; }],
        ['vertexCount', b => { b.vertexCount += 3; }],
        ['currentInstanceCount', b => { b.currentInstanceCount += 1; }],
        ['firstIndex', b => { b.firstIndex += 1; }],
        ['baseVertex', b => { b.baseVertex -= 1; }],
        ['firstVertex', b => { b.firstVertex += 1; }],
        ['firstInstance', b => { b.firstInstance += 1; }],
        ['isIndirect', b => { b.isIndirect = true; b.indirectBuffer = undefined; }],
        ['indirectBuffer', b => { b.indirectBuffer = another('arguments'); }],
        ['indirectOffset', b => { b.indirectOffset += 4; }],
    ];
    const passChanges = [
        ['a batch removed', p => { p.batches.splice(2, 1); }],
        ['a batch added', p => { const b = s.make(); b.viewport = undefined; b.currentInstanceCount = 1; p.batches.splice(3, 0, b); }],
        ['two batches swapped', p => { [p.batches[0], p.batches[1]] = [p.batches[1], p.batches[0]]; }],
        ['a colour format changed in place', p => { p.bundle.colorFormats[0] = 'bgra8unorm'; }],
        ['the depth format changed in place', p => { p.bundle.depthStencilFormat = 'depth32float'; }],
        ['the sample count changed in place', p => { p.bundle.sampleCount = 4; }],
        ['depthReadOnly set', p => { p.depthStencilAttachment.depthReadOnly = true; }],
        ['stencilReadOnly set', p => { p.depthStencilAttachment.stencilReadOnly = true; }],
    ];
    // What Σ compares is what the bundle holds, not which objects hold it.
    const unchanged = [
        ['the targets replaced by equal ones', p => { p.bundle = { ...p.bundle, colorFormats: [...p.bundle.colorFormats] }; }],
        ['customBindGroups replaced by an equal object', p => { const b = p.batches[5]; b.customBindGroups = { ...b.customBindGroups }; }],
    ];
    let last = first;
    for (const [name, change] of [...batchChanges.map(([n, c]) => [n, () => c(pass.batches[5])]), ...passChanges.map(([n, c]) => [n, () => c(pass)])]) {
        const before = pass.bundleRecords;
        change();
        const bundle = frame(name);
        assert(pass.bundleRecords === before + 1 && bundle !== last, `${name}: ${pass.bundleRecords - before} recordings`);
        expect(bundle, name);
        assert(frame(`${name}, again`) === bundle && pass.bundleRecords === before + 1, `${name}: recorded again with nothing changed`);
        last = bundle;
    }
    for (const [name, change] of unchanged) {
        const before = pass.bundleRecords;
        change(pass);
        assert(frame(name) === last && pass.bundleRecords === before, `${name}: recorded again`);
    }
    // The last recording's targets are the pass's as it is now.
    const d = last.recorded.descriptor;
    assert(d.label === 'bundled' && d.colorFormats.join() === 'bgra8unorm' && d.depthStencilFormat === 'depth32float' && d.sampleCount === 4 &&
        d.depthReadOnly === true && d.stencilReadOnly === true, `descriptor ${JSON.stringify(d)}`);
});

await check('DLH3 a main-screen pass with bundle: true records with the engine\'s targets', async () => {
    const { engine, mock } = await engineOnMock();
    const pass = engine.createPass({ name: 'scene', isMainScreenPass: true, bundle: true });
    const batch = engine.createBatch(pass, { ...BASE, label: 'one' });
    engine.updateBatchData(batch, new Float32Array(4), 1);
    engine.render([pass]);
    engine.render([pass]);
    const p = mock.rec.passes.at(-1);
    assert(pass.bundleRecords === 1 && p.calls === 1, `${pass.bundleRecords} recordings, ${p.calls} calls in the last frame`);
    const d = p.bundles[0][0].recorded.descriptor;
    assert(d.colorFormats.length === 1 && d.colorFormats[0] === engine.ctx.format && d.depthStencilFormat === engine.depthFormat &&
        d.sampleCount === 1 && !d.depthReadOnly && !d.stencilReadOnly, `descriptor ${JSON.stringify(d)}`);
    // Off again: drawn directly, as before.
    pass.bundle = undefined;
    engine.render([pass]);
    assert(mock.rec.passes.at(-1).draws.length === 1 && mock.rec.passes.at(-1).bundles.length === 0, 'not drawn directly');
});

await check('DLH4 (P6) a bundle\'s targets, and viewports in a bundled pass', async () => {
    throws(() => new RenderPassNode({ name: 'shadow', isMainScreenPass: false, depthStencilAttachment: DEPTH(), bundle: true }),
        'RenderPassNode "shadow": a bundle needs this pass\'s targets; give bundle: { colorFormats, depthStencilFormat, sampleCount }.', 'true off screen');
    throws(() => new RenderPassNode({ name: 'scene', isMainScreenPass: true, bundle: { colorFormats: ['bgra8unorm'] } }),
        'RenderPassNode "scene": a main-screen pass\'s targets are the engine\'s; give bundle: true.', 'targets on screen');
    throws(() => new RenderPassNode({ name: 'gbuffer', isMainScreenPass: false, colorAttachments: [...COLOR(), ...COLOR()], bundle: { colorFormats: ['rgba8unorm'] } }),
        'RenderPassNode "gbuffer": bundle.colorFormats gives 1 format for 2 color attachments.', 'count');
    throws(() => new RenderPassNode({ name: 'gbuffer', isMainScreenPass: false, colorAttachments: COLOR(), bundle: { colorFormats: ['rgba8unorm', 'rgba16float'] } }),
        'RenderPassNode "gbuffer": bundle.colorFormats gives 2 formats for 1 color attachment.', 'count, the other way');
    throws(() => new RenderPassNode({ name: 'shadow', isMainScreenPass: false, depthStencilAttachment: DEPTH(), bundle: { depthStencilFormat: 'depth24plus' } }),
        'RenderPassNode "shadow": bundle.colorFormats is required: a format for each color attachment, [] for none.', 'no colorFormats');
    throws(() => new RenderPassNode({ name: 'x', isMainScreenPass: false, colorAttachments: COLOR(), depthStencilAttachment: DEPTH(), bundle: { colorFormats: ['rgba8unorm'] } }),
        'RenderPassNode "x": this pass has a depthStencilAttachment; give bundle.depthStencilFormat.', 'no depth format');
    throws(() => new RenderPassNode({ name: 'x', isMainScreenPass: false, colorAttachments: COLOR(), bundle: { colorFormats: ['rgba8unorm'], depthStencilFormat: 'depth24plus' } }),
        'RenderPassNode "x": bundle.depthStencilFormat describes a depthStencilAttachment; this pass has none.', 'depth format alone');
    throws(() => new RenderPassNode({
        name: 'x', isMainScreenPass: false, colorAttachments: COLOR(), depthStencilAttachment: { ...DEPTH(), depthClearValue: 0 },
        reversedDepth: true, depthFormat: 'depth32float', bundle: { colorFormats: ['rgba8unorm'], depthStencilFormat: 'depth24plus' },
    }), 'RenderPassNode "x": this pass\'s depth is depth32float, not depth24plus.', 'against the pass\'s depth');
    const { engine, mock } = await engineOnMock();
    const atlas = engine.createPass({ name: 'atlas', isMainScreenPass: false, depthStencilAttachment: DEPTH(), bundle: { colorFormats: [], depthStencilFormat: 'depth24plus' } });
    throws(() => engine.createBatch(atlas, { ...BASE, depthOnly: true, viewport: [0, 0, 512, 512], label: 'tile 3' }),
        'batch "tile 3": a viewport cannot be recorded in a bundle; pass "atlas" has bundle set.', 'createBatch');
    const tile = engine.createBatch(atlas, { ...BASE, depthOnly: true, label: 'tile 3' });
    engine.updateBatchData(tile, new Float32Array(4), 1);
    engine.render([atlas]);
    assert(atlas.bundleRecords === 1, `${atlas.bundleRecords} recordings`);
    // Set by hand: refused at the next recording, and at every frame after while it stays, never the bundle before it.
    tile.viewport = [0, 0, 512, 512];
    const viewport = 'RenderPassNode "atlas": batch "tile 3" has a viewport, which a bundle cannot set; draw this pass without bundle.';
    throws(() => engine.render([atlas]), viewport, 'at recording');
    throws(() => engine.render([atlas]), viewport, 'at the frame after, nothing changed');
    tile.viewport = undefined;
    engine.render([atlas]);
    assert(atlas.bundleRecords === 2, `${atlas.bundleRecords} recordings after the viewport went`);
    // An unnamed batch is named by its place in the pass.
    const loose = new RenderBatch();
    Object.assign(loose, { pipeline: tile.pipeline, bindGroup: tile.bindGroup, currentInstanceCount: 1, viewport: [0, 0, 8, 8] });
    atlas.addBatch(loose);
    throws(() => engine.render([atlas]), 'RenderPassNode "atlas": batch 1 has a viewport, which a bundle cannot set; draw this pass without bundle.', 'unnamed');
    atlas.removeBatch(loose);
    atlas.bundle = true;
    throws(() => engine.render([atlas]), 'RenderPassNode "atlas": a bundle needs this pass\'s targets; give bundle: { colorFormats, depthStencilFormat, sampleCount }.', 'true set by hand');
    throws(() => engine.render([atlas]), 'RenderPassNode "atlas": a bundle needs this pass\'s targets; give bundle: { colorFormats, depthStencilFormat, sampleCount }.', 'true set by hand, the frame after');
    atlas.bundle = { colorFormats: [], depthStencilFormat: 'depth24plus' };
    engine.render([atlas]);
    assert(atlas.bundleRecords === 3, `${atlas.bundleRecords} recordings at the end`);
    // A refusal leaves no pass open: each refused frame began none.
    assert(mock.rec.passes.length === 3, `${mock.rec.passes.length} passes begun for 3 frames drawn`);
});

log(failures === 0 ? '\nThe draw loop: every check passed.' : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
