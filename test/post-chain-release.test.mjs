// 1.2.1: PostChain releases the engine batches and passes it made. Before 1.2.1 its destroy() freed its
// pooled targets and its arena but left every compiled pass's batch (a 32-byte header buffer, a pipeline)
// and the debug blit's with the engine, and a recompile (setChain, or a resize that changes the pass count)
// left the previous passes' as well: a small leak per replaced world, until the engine's own destroy().
//
// A real NullGraph and a real PostChain over a mock device that RECORDS every buffer and every destroy()
// call, as core-headless.test.mjs does. The real-device half is C11 in test/core-gpu/run.js.
//   npm run build:lib && node test/post-chain-release.test.mjs

globalThis.GPUBufferUsage = globalThis.GPUBufferUsage ?? {
    MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32,
    UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512,
};
globalThis.GPUTextureUsage = globalThis.GPUTextureUsage ?? {
    COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16,
};

const { NullGraph } = await import('../dist/index.js');
const { PostChain, Vignette, Bloom, Tonemap, PASS_HEADER_FLOATS } = await import('../dist/post.js');

const log = console.log;
console.log = (...a) => { if (!/^NullGraph: (Using GPU|Adopted)/.test(String(a[0]))) log(...a); };

let failures = 0;
async function check(name, fn) {
    try { await fn(); console.log(`  ok    ${name}`); }
    catch (e) { failures++; console.log(`  FAIL  ${name}\n        ${e.message}`); }
}
function assert(v, m) { if (!v) throw new Error(m); }

/** A device that records every buffer and every destroy() call on one (once per call, so a double release shows). */
function mockDevice() {
    const rec = { buffers: [], destroyedBuffers: [], textures: 0 };
    const pass = {
        setPipeline() {}, setBindGroup() {}, setViewport() {}, setScissorRect() {}, setVertexBuffer() {}, setIndexBuffer() {},
        drawIndexed() {}, draw() {}, drawIndexedIndirect() {}, end() {},
    };
    const device = {
        features: new Set(),
        adapterInfo: { vendor: 'mock' },
        createBuffer: (d) => {
            const buf = { ...d, getMappedRange: () => new ArrayBuffer(d.size), unmap() {}, destroy() { rec.destroyedBuffers.push(buf); } };
            rec.buffers.push(buf);
            return buf;
        },
        createTexture: (d) => {
            rec.textures++;
            const tex = { ...d, createView: () => ({ texture: tex }), destroy() {} };
            return tex;
        },
        createSampler: () => ({}),
        createShaderModule: () => ({}),
        createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
        createComputePipeline: () => ({ getBindGroupLayout: () => ({}) }),
        createBindGroup: () => ({}),
        createCommandEncoder: () => ({ beginRenderPass: () => pass, beginComputePass: () => pass, finish: () => ({}) }),
        queue: { writeBuffer() {}, writeTexture() {}, submit() {} },
        destroy() {},
    };
    return { device, rec };
}

async function engineOnMock() {
    const mock = mockDevice();
    const engine = new NullGraph();
    const res = await engine.init(null, { device: mock.device, width: 64, height: 32 });
    assert(res.success, `init failed: ${res.error}`);
    return { engine, mock };
}

/** What the engine holds: its live batches' buffers (BatchManager) and the passes render() would draw. */
const held = (engine) => ({ batches: engine.batchManager.owned.size, passes: engine.passes.length });
/** Each pass batch's header buffer: one instance of PASS_HEADER_FLOATS floats. */
const HEADER_BYTES = PASS_HEADER_FLOATS * 4;
const headers = (list) => list.filter(b => b.size === HEADER_BYTES);
const count = (list, item) => list.filter(x => x === item).length;

await check('P1: destroy() frees the header buffer of every batch the chain made, the debug blit\'s included, and forgets every pass it made', async () => {
    const { engine, mock } = await engineOnMock();
    const scene = engine.createPass({ name: 'scene', isMainScreenPass: false, colorAttachments: [] });
    const before = held(engine);
    const madeBefore = mock.rec.buffers.length;
    const chain = new PostChain(engine);
    chain.setChain([new Bloom(), new Vignette(), new Tonemap()]);
    const passes = chain.getPassSequence().length;
    assert(passes >= 3, `the chain compiled ${passes} passes`);
    const made = headers(mock.rec.buffers.slice(madeBefore));
    assert(made.length === passes + 1, `the chain made ${made.length} header buffers for ${passes} passes and the debug blit`);
    assert(held(engine).batches === before.batches + passes + 1 && held(engine).passes === before.passes + passes + 1,
        `the engine holds ${JSON.stringify(held(engine))} after the chain, from ${JSON.stringify(before)}`);
    chain.destroy();
    for (const b of made) assert(count(mock.rec.destroyedBuffers, b) === 1, `a header buffer was released ${count(mock.rec.destroyedBuffers, b)} times`);
    assert(JSON.stringify(held(engine)) === JSON.stringify(before), `the engine still holds ${JSON.stringify(held(engine))}, not ${JSON.stringify(before)}`);
    assert(engine.passes.includes(scene), 'the chain forgot a pass that was not its own');
    // Idempotent: nothing released twice.
    chain.destroy();
    for (const b of made) assert(count(mock.rec.destroyedBuffers, b) === 1, 'a second destroy() released a buffer again');
});

await check('P2: a recompile and a resize that changes the pass count leave nothing of the old passes behind', async () => {
    const { engine, mock } = await engineOnMock();
    const before = held(engine);
    const chain = new PostChain(engine);
    const firstAt = mock.rec.buffers.length;
    chain.setChain([new Vignette(), new Tonemap()]);
    const first = headers(mock.rec.buffers.slice(firstAt));
    const secondAt = mock.rec.buffers.length;
    chain.setChain([new Bloom(), new Tonemap()]);
    const second = headers(mock.rec.buffers.slice(secondAt));
    for (const b of first) assert(count(mock.rec.destroyedBuffers, b) === 1, 'a recompile kept a header buffer of the chain it replaced');
    assert(second.every(b => count(mock.rec.destroyedBuffers, b) === 0), 'a recompile released the new chain\'s buffers');
    const one = chain.getPassSequence().length + 1;
    assert(held(engine).batches === before.batches + one && held(engine).passes === before.passes + one,
        `after a recompile the engine holds ${JSON.stringify(held(engine))}: more than one chain's ${one}`);
    // Bloom's mip count follows the size: a much smaller canvas compiles fewer passes, and re-instantiates.
    const passesAt = chain.getPassSequence().length;
    const resizeAt = mock.rec.buffers.length;
    chain.resize(8, 8);
    const after = chain.getPassSequence().length;
    if (after !== passesAt) {
        for (const b of second) assert(count(mock.rec.destroyedBuffers, b) === 1, 'a re-instantiating resize kept the old passes\' buffers');
        assert(headers(mock.rec.buffers.slice(resizeAt)).length === after + 1, 'the resize did not make one header per pass and the blit');
    }
    assert(held(engine).batches === before.batches + after + 1 && held(engine).passes === before.passes + after + 1,
        `after the resize the engine holds ${JSON.stringify(held(engine))}`);
    chain.destroy();
    assert(JSON.stringify(held(engine)) === JSON.stringify(before), `after destroy() the engine holds ${JSON.stringify(held(engine))}`);
});

await check('P3: a chain destroyed after its engine throws nothing and releases nothing twice', async () => {
    const { engine, mock } = await engineOnMock();
    const chain = new PostChain(engine);
    const at = mock.rec.buffers.length;
    chain.setChain([new Vignette()]);
    const made = headers(mock.rec.buffers.slice(at));
    engine.destroy();
    chain.destroy();
    for (const b of made) assert(count(mock.rec.destroyedBuffers, b) === 1, `a header buffer was released ${count(mock.rec.destroyedBuffers, b)} times`);
});

console.log(failures === 0 ? '\nAll PostChain release tests passed.' : `\n${failures} test(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
