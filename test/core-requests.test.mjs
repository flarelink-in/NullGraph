// 1.3.1, phase R1: the core half of the engine requests (docs/axion-requests-design.md §3, §4).
//
// A real NullGraph over a mock device that RECORDS every descriptor, bind group, pass and draw, as
// core-headless.test.mjs does. The questions are "what did the engine ask the device for", "what did init
// report", "which pass did the stage run in": none of which a rendered image answers. The device half is
// RG1–RG6 in test/core-gpu/run.js.
//   npm run build:lib && node test/core-requests.test.mjs

import { WgslReflect } from '../node_modules/wgsl_reflect/wgsl_reflect.module.js';

globalThis.GPUBufferUsage = globalThis.GPUBufferUsage ?? {
    MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32,
    UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512,
};
globalThis.GPUTextureUsage = globalThis.GPUTextureUsage ?? {
    COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16,
};

const core = await import('../dist/index.js');
const { NullGraph, Camera, RenderPassNode, PROGRESSION_FEATURES } = core;
const { composePassShader, layoutFields } = await import('../dist/post.js');

// init announces the GPU it got; against mock devices that is noise.
const log = console.log;
console.log = (...a) => { if (!/^NullGraph: (Using GPU|Adopted)/.test(String(a[0]))) log(...a); };

let failures = 0;
async function check(name, fn) {
    try { await fn(); log(`  ok    ${name}`); }
    catch (e) { failures++; log(`  FAIL  ${name}\n        ${e.message}`); }
}
function assert(v, m) { if (!v) throw new Error(m); }
async function rejects(fn, pattern, label) {
    let error = null;
    try { await fn(); } catch (e) { error = e; }
    if (!error) throw new Error(`${label}: expected a rejection matching ${pattern}, got none`);
    if (!pattern.test(error.message)) throw new Error(`${label}: expected ${pattern}, got "${error.message}"`);
    return error;
}
function throws(fn, pattern, label) {
    let error = null;
    try { fn(); } catch (e) { error = e; }
    if (!error) throw new Error(`${label}: expected a throw matching ${pattern}, got none`);
    if (!pattern.test(error.message)) throw new Error(`${label}: expected ${pattern}, got "${error.message}"`);
    return error;
}
/** Capture console.warn / console.error while fn runs. */
async function capture(kind, fn) {
    const lines = [];
    const original = console[kind];
    console[kind] = (...a) => lines.push(a.map(String).join(' '));
    try { await fn(); } finally { console[kind] = original; }
    return lines;
}

/** WGSL a shader module made from a mock "fails to compile" with. */
const BROKEN = 'BROKEN';
const DEVICE_SAYS = 'error: unresolved value \'BROKEN\'';

/**
 * A device that records what the engine asks of it. Error scopes are real stacks: a module whose code holds
 * BROKEN records a GPUError-shaped object (not an Error, as in a browser) in the innermost scope, and its
 * async pipeline rejects.
 */
function mockDevice({ features = [] } = {}) {
    const rec = {
        modules: [], renderPipelines: [], renderPipelinesAsync: [], computePipelines: [], computePipelinesAsync: [],
        bindGroups: [], buffers: [], destroyedBuffers: [], renderPasses: [], computePasses: [], draws: [], dispatches: [],
    };
    const scopes = [];
    const pipeline = (descriptor) => ({ descriptor, getBindGroupLayout: (group) => ({ group, of: descriptor?.label }) });
    const computePass = (descriptor) => {
        const record = { descriptor, pipelines: [] };
        rec.computePasses.push(record);
        return {
            setPipeline(p) { record.pipelines.push(p); }, setBindGroup() {},
            dispatchWorkgroups(...a) { rec.dispatches.push(['direct', ...a]); },
            dispatchWorkgroupsIndirect(...a) { rec.dispatches.push(['indirect', ...a]); },
            end() { record.ended = true; },
        };
    };
    const device = {
        features: new Set(features),
        adapterInfo: { vendor: 'mock' },
        limits: { maxComputeWorkgroupsPerDimension: 65535 },
        createBuffer: (d) => {
            const buf = { ...d, getMappedRange: () => new ArrayBuffer(d.size), unmap() {}, destroy() { rec.destroyedBuffers.push(buf); } };
            rec.buffers.push(buf);
            return buf;
        },
        createTexture: (d) => { const tex = { ...d, createView: () => ({ texture: tex }), destroy() {} }; return tex; },
        createSampler: () => ({}),
        createShaderModule: (d) => {
            rec.modules.push(d);
            if (String(d.code).includes(BROKEN) && scopes.length) scopes[scopes.length - 1].push({ message: DEVICE_SAYS });
            return { code: d.code, label: d.label };
        },
        createRenderPipeline: (d) => { rec.renderPipelines.push(d); return pipeline(d); },
        createRenderPipelineAsync: (d) => {
            rec.renderPipelinesAsync.push(d);
            const broken = String(d.vertex.module.code).includes(BROKEN);
            return broken ? Promise.reject(new Error('GPUPipelineError: the module is invalid')) : Promise.resolve(pipeline(d));
        },
        createComputePipeline: (d) => { rec.computePipelines.push(d); return pipeline(d); },
        createComputePipelineAsync: (d) => {
            rec.computePipelinesAsync.push(d);
            const broken = String(d.compute.module.code).includes(BROKEN);
            return broken ? Promise.reject(new Error('GPUPipelineError: the module is invalid')) : Promise.resolve(pipeline(d));
        },
        createBindGroup: (d) => { rec.bindGroups.push(d); return { descriptor: d }; },
        pushErrorScope: () => { scopes.push([]); },
        popErrorScope: () => Promise.resolve(scopes.pop()?.[0] ?? null),
        createCommandEncoder: () => ({
            beginRenderPass: (d) => {
                const record = { descriptor: d, draws: [] };
                rec.renderPasses.push(record);
                return {
                    setPipeline() {}, setBindGroup() {}, setViewport() {}, setScissorRect() {}, setVertexBuffer() {}, setIndexBuffer() {},
                    draw: (...a) => record.draws.push(['draw', ...a]),
                    drawIndexed: (...a) => record.draws.push(['drawIndexed', ...a]),
                    drawIndexedIndirect: (...a) => record.draws.push(['drawIndexedIndirect', ...a]),
                    end() {},
                };
            },
            beginComputePass: (d) => computePass(d),
            finish: () => ({}),
        }),
        queue: { writeBuffer() {}, writeTexture() {}, submit() {} },
        destroy() {},
    };
    return { device, rec };
}

async function engineOnMock(opts) {
    const mock = mockDevice(opts);
    const engine = new NullGraph();
    const res = await engine.init(null, { device: mock.device, width: 64, height: 32 });
    assert(res.success, `init failed: ${res.error}`);
    return { engine, mock };
}

const SHADER = `@vertex fn vs_main() -> @builtin(position) vec4f { return vec4f(0.0); }
@fragment fn fs_main() -> @location(0) vec4f { return vec4f(1.0); }`;
const COMPUTE = `@compute @workgroup_size(1) fn cs_main() {}`;
/** A pass that draws offscreen into one color target and a depth attachment. */
const depthPass = (engine, name = 'scene') => engine.createPass({
    name, isMainScreenPass: false, colorAttachments: [{ view: {}, loadOp: 'clear', storeOp: 'store' }],
    depthStencilAttachment: { view: {}, depthLoadOp: 'clear', depthStoreOp: 'store' },
});
const colorPass = (engine, name = 'post') => engine.createPass({
    name, isMainScreenPass: false, colorAttachments: [{ view: {}, loadOp: 'clear', storeOp: 'store' }],
});
/** A descriptor with its module replaced by the module's code, so two descriptors compare as JSON. */
const plain = (d) => JSON.parse(JSON.stringify(d, (k, v) => (k === 'module' ? `<${v.code === undefined ? '?' : 'module'}>` : v)));

// ---------------------------------------------------------------------------
// NG-1: init fails with a code; throwOnFailure rejects with a typed error.
// ---------------------------------------------------------------------------

function setNavigator(value) {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, writable: true, value });
}
/** navigator.gpu whose adapter and device behave as told. */
function navigatorWith({ adapter = 'ok', device = 'ok' } = {}) {
    const { device: dev } = mockDevice();
    const adapterObject = {
        features: new Set(), limits: {}, info: { vendor: 'mock-adapter' },
        requestDevice: async () => { if (device === 'reject') throw new Error('device request refused'); return dev; },
    };
    setNavigator({
        gpu: {
            requestAdapter: async () => {
                if (adapter === 'throw') throw new Error('adapter request threw');
                return adapter === 'null' ? null : adapterObject;
            },
            getPreferredCanvasFormat: () => 'bgra8unorm',
        },
    });
}
/** A canvas whose getContext returns `context`. */
const canvasWith = (context) => ({ width: 8, height: 8, getContext: () => context });

const FAILURES = [
    ['BAD_OPTIONS', () => {}, null, { }, /needs options\.width and options\.height/],
    ['NO_WEBGPU', () => setNavigator({}), null, { width: 8, height: 8 }, /navigator\.gpu is missing/],
    ['NO_ADAPTER', () => navigatorWith({ adapter: 'null' }), null, { width: 8, height: 8 }, /No appropriate GPU adapter/],
    ['NO_ADAPTER', () => navigatorWith({ adapter: 'throw' }), null, { width: 8, height: 8 }, /adapter request threw/],
    ['DEVICE_REQUEST_FAILED', () => navigatorWith({ device: 'reject' }), null, { width: 8, height: 8 }, /device request refused/],
    ['CANVAS_CONTEXT_FAILED', () => navigatorWith(), canvasWith(null), {}, /no 'webgpu' context/],
    ['CANVAS_CONTEXT_FAILED', () => navigatorWith(), canvasWith({ configure() { throw new Error('configure refused'); } }), {}, /configure refused/],
];

await check('R1 (NG-1): every init failure resolves with its code and the message it had, and is logged as before', async () => {
    for (const [code, arrange, canvas, options, message] of FAILURES) {
        arrange();
        let result;
        const errors = await capture('error', async () => {
            const warned = await capture('warn', async () => { result = await new NullGraph().init(canvas, options); });
            void warned;
        });
        assert(result.success === false, `${code}: init succeeded`);
        assert(result.code === code, `${code}: result.code is ${result.code}`);
        assert(message.test(result.error), `${code}: result.error "${result.error}" does not match ${message}`);
        assert(errors.length === 1 && errors[0].startsWith('NullGraph Initialization Failed:'), `${code}: logged ${JSON.stringify(errors)}`);
    }
});

await check('R1 (NG-1): throwOnFailure rejects with a NullGraphInitError (name, code, cause, the same message) and logs nothing', async () => {
    for (const [code, arrange, canvas, options, message] of FAILURES) {
        arrange();
        let error = null;
        const errors = await capture('error', async () => {
            await capture('warn', async () => {
                try { await new NullGraph().init(canvas, { ...options, throwOnFailure: true }); } catch (e) { error = e; }
            });
        });
        assert(error, `${code}: init did not reject`);
        assert(error instanceof core.NullGraphInitError && error.name === 'NullGraphInitError', `${code}: rejected with ${error?.name}`);
        assert(error.code === code, `${code}: error.code is ${error.code}`);
        assert(message.test(error.message), `${code}: message "${error.message}"`);
        assert(errors.length === 0, `${code}: logged ${JSON.stringify(errors)}`);
    }
    navigatorWith({ device: 'reject' });
    const e = await rejects(() => new NullGraph().init(null, { width: 8, height: 8, throwOnFailure: true }), /refused/, 'cause');
    assert(e.cause instanceof Error && e.cause.message === 'device request refused', `cause is ${e.cause}`);
});

await check('R1 (NG-1): a successful init has no code, with or without throwOnFailure', async () => {
    for (const throwOnFailure of [false, true]) {
        const { device } = mockDevice();
        const result = await new NullGraph().init(null, { device, width: 8, height: 8, throwOnFailure });
        assert(result.success && result.code === undefined, `throwOnFailure ${throwOnFailure}: ${JSON.stringify(result)}`);
    }
});

// ---------------------------------------------------------------------------
// NG-24: compile errors with fields.
// ---------------------------------------------------------------------------

await check('R2 (NG-24): createBatchAsync and createComputeStageAsync reject with a NullGraphCompileError; the messages are unchanged', async () => {
    const { engine } = await engineOnMock();
    const pass = colorPass(engine);
    const e = await rejects(() => engine.createBatchAsync(pass, { label: 'sky', shaderCode: `${SHADER}\n${BROKEN}`, strideFloats: 4, maxInstances: 1 }),
        /did not compile/, 'batch');
    assert(e instanceof core.NullGraphCompileError && e.name === 'NullGraphCompileError', `rejected with ${e.name}`);
    assert(e.kind === 'batch' && e.label === 'sky' && e.deviceMessage === DEVICE_SAYS, `fields ${e.kind} / ${e.label} / ${e.deviceMessage}`);
    assert(e.message === `NullGraph: batch "sky" did not compile: ${DEVICE_SAYS}`, `message "${e.message}"`);
    const s = await rejects(() => engine.createComputeStageAsync({ name: 'cull', shaderCode: `${COMPUTE}\n${BROKEN}` }), /did not compile/, 'stage');
    assert(s instanceof core.NullGraphCompileError && s.kind === 'compute stage' && s.label === 'cull' && s.deviceMessage === DEVICE_SAYS,
        `stage fields ${s.kind} / ${s.label} / ${s.deviceMessage}`);
    assert(s.message === `NullGraph: compute stage "cull" did not compile: ${DEVICE_SAYS}`, `message "${s.message}"`);
});

// ---------------------------------------------------------------------------
// NG-2: pipelines compiled once.
// ---------------------------------------------------------------------------

await check('R3 (NG-2): compileRenderPipelineAsync compiles the pipeline createBatch would, once, for a pass or for { depth }', async () => {
    const { engine, mock } = await engineOnMock();
    const pass = depthPass(engine);
    const options = { shaderCode: SHADER, label: 'ground', targetFormat: 'rgba16float', cullMode: 'back', depthBias: 2, vertexLayouts: [] };
    const pipeline = await engine.compileRenderPipelineAsync(pass, options);
    assert(mock.rec.modules.length === 1 && mock.rec.renderPipelinesAsync.length === 1, `${mock.rec.modules.length} modules, ${mock.rec.renderPipelinesAsync.length} pipelines`);
    assert(pipeline.descriptor === mock.rec.renderPipelinesAsync[0], 'the returned pipeline is not the compiled one');
    engine.createBatch(pass, { ...options, strideFloats: 4, maxInstances: 1 });
    const [async, sync] = [plain(mock.rec.renderPipelinesAsync[0]), plain(mock.rec.renderPipelines[0])];
    assert(JSON.stringify(async) === JSON.stringify(sync), `descriptors differ:\n${JSON.stringify(async)}\n${JSON.stringify(sync)}`);
    assert(pass.batches.length === 1, 'compiling touched the pass');

    const without = await engine.compileRenderPipelineAsync({ depth: false }, { shaderCode: SHADER });
    const withDepth = await engine.compileRenderPipelineAsync({ depth: true }, { shaderCode: SHADER });
    assert(without.descriptor.depthStencil === undefined, '{ depth: false } compiled depth state');
    assert(withDepth.descriptor.depthStencil?.format === 'depth24plus', '{ depth: true } compiled no depth state');
    assert(without.descriptor.label === 'render pipeline' && pipeline.descriptor.label === 'ground', `labels ${without.descriptor.label}, ${pipeline.descriptor.label}`);
    const named = await engine.compileRenderPipelineAsync(pass, { shaderCode: SHADER });
    assert(named.descriptor.label === 'scene pipeline', `a pass's default label is "${named.descriptor.label}"`);
});

await check('R3 (NG-2, NG-24): a pipeline that does not compile rejects with the device\'s words; compute pipelines alike', async () => {
    const { engine, mock } = await engineOnMock();
    const e = await rejects(() => engine.compileRenderPipelineAsync({ depth: true }, { label: 'rock', shaderCode: `${SHADER}\n${BROKEN}` }),
        /did not compile/, 'render');
    assert(e instanceof core.NullGraphCompileError && e.kind === 'render pipeline' && e.label === 'rock' && e.deviceMessage === DEVICE_SAYS,
        `fields ${e.kind} / ${e.label} / ${e.deviceMessage}`);
    const compute = await engine.compileComputePipelineAsync({ name: 'cull', shaderCode: COMPUTE });
    const d = mock.rec.computePipelinesAsync[0];
    assert(compute.descriptor === d && d.label === 'cull' && d.layout === 'auto' && d.compute.entryPoint === 'cs_main', 'compute descriptor');
    const c = await rejects(() => engine.compileComputePipelineAsync({ name: 'cull', shaderCode: `${COMPUTE}\n${BROKEN}` }), /did not compile/, 'compute');
    assert(c.kind === 'compute pipeline' && c.deviceMessage === DEVICE_SAYS, `compute fields ${c.kind} / ${c.deviceMessage}`);
});

await check('R4 (NG-2): createBatch and createComputeStage given a pipeline compile nothing, and build the batch around it', async () => {
    const { engine, mock } = await engineOnMock();
    const pass = depthPass(engine);
    const pipeline = await engine.compileRenderPipelineAsync(pass, { shaderCode: SHADER });
    const compiledBefore = mock.rec.modules.length + mock.rec.renderPipelines.length + mock.rec.renderPipelinesAsync.length;
    const camera = mock.device.createBuffer({ size: 432, usage: 0 });
    const shared = mock.device.createBuffer({ size: 64, usage: 0 });
    let materialSaw = null;
    const material = { applyToBatch: (batch) => { materialSaw = batch; return { material: true }; }, destroy() {} };
    const a = engine.createBatch(pass, { pipeline, label: 'cell 0', strideFloats: 4, maxInstances: 8, cameraBuffer: camera, material });
    const b = await engine.createBatchAsync(pass, { pipeline, strideFloats: 4, maxInstances: 8, isIndirect: true, sharedSourceBuffer: shared });
    const compiledAfter = mock.rec.modules.length + mock.rec.renderPipelines.length + mock.rec.renderPipelinesAsync.length;
    assert(compiledAfter === compiledBefore, `${compiledAfter - compiledBefore} modules or pipelines compiled for batches given a pipeline`);
    assert(a.pipeline === pipeline && b.pipeline === pipeline, 'a batch does not hold the given pipeline');
    assert(a.storageBuffer.size === 8 * 4 * 4 && b.indirectBuffer && b.sourceStorageBuffer === shared, 'buffers');
    const group0 = mock.rec.bindGroups.find(d => d.entries.some(e => e.resource.buffer === a.storageBuffer));
    assert(group0.layout.group === 0 && group0.layout.of === pipeline.descriptor.label, 'group 0 is not from the given pipeline\'s layout');
    assert(group0.entries[0].resource.buffer === camera && group0.entries.length === 2, 'group 0 entries');
    assert(materialSaw === a && a.customBindGroups[1].material, 'the material was not applied');
    assert(pass.batches.includes(a) && pass.batches.includes(b), 'batches not in their pass');

    const compute = await engine.compileComputePipelineAsync({ name: 'cull', shaderCode: COMPUTE });
    const before = mock.rec.modules.length + mock.rec.computePipelines.length + mock.rec.computePipelinesAsync.length;
    const s1 = engine.createComputeStage({ name: 'cell 0 cull', pipeline: compute, dispatchCount: [2, 1, 1] });
    const s2 = await engine.createComputeStageAsync({ name: 'cell 1 cull', pipeline: compute });
    const after = mock.rec.modules.length + mock.rec.computePipelines.length + mock.rec.computePipelinesAsync.length;
    assert(after === before, `${after - before} compiled for stages given a pipeline`);
    assert(s1.computePipeline === compute && s2.computePipeline === compute && s1.dispatchCount[0] === 2, 'stages');

    engine.clearBatch(pass, a);
    assert(mock.rec.destroyedBuffers.includes(a.storageBuffer) && !mock.rec.destroyedBuffers.includes(camera), 'clearBatch freed the wrong buffers');
});

const SHAPE = {
    vertexLayouts: [], topology: 'line-list', cullMode: 'back', frontFace: 'cw', targetFormats: ['rgba8unorm'], targetFormat: 'rgba8unorm',
    blend: { color: {}, alpha: {} }, targetBlends: [undefined], depthWriteEnabled: false, depthCompare: 'always', depthFormat: 'depth32float',
    depthBias: 1, depthBiasSlopeScale: 1, depthBiasClamp: 0, multisample: { count: 1 }, depthOnly: true,
};

await check('R5 (NG-2): exactly one of shaderCode and pipeline; with a pipeline, every field that shapes one is refused by name', async () => {
    const { engine } = await engineOnMock();
    const pass = depthPass(engine);
    const pipeline = await engine.compileRenderPipelineAsync(pass, { shaderCode: SHADER });
    throws(() => engine.createBatch(pass, { shaderCode: SHADER, pipeline, strideFloats: 4, maxInstances: 1 }), /exactly one of shaderCode and pipeline \(got both\)/, 'both');
    throws(() => engine.createBatch(pass, { strideFloats: 4, maxInstances: 1 }), /exactly one of shaderCode and pipeline \(got neither\)/, 'neither');
    await rejects(() => engine.createBatchAsync(pass, { strideFloats: 4, maxInstances: 1 }), /got neither/, 'async neither');
    for (const [field, value] of Object.entries(SHAPE)) {
        throws(() => engine.createBatch(pass, { pipeline, strideFloats: 4, maxInstances: 1, [field]: value }),
            new RegExp(`batch "scene #\\d+": ${field} shapes a pipeline`), field);
    }
    const compute = await engine.compileComputePipelineAsync({ name: 'c', shaderCode: COMPUTE });
    throws(() => engine.createComputeStage({ name: 's', shaderCode: COMPUTE, pipeline: compute }), /ComputeStage "s": give exactly one.*both/, 'stage both');
    throws(() => engine.createComputeStage({ name: 's' }), /ComputeStage "s": give exactly one.*neither/, 'stage neither');
    await rejects(() => engine.createComputeStageAsync({ name: 's' }), /neither/, 'stage async neither');
    assert(pass.batches.length === 0, 'a refused batch joined its pass');
});

// ---------------------------------------------------------------------------
// NG-9: pipeline state.
// ---------------------------------------------------------------------------

await check('R6 (NG-9): cull mode, front face, depth bias, depth format, a blend per target and multisampling reach the descriptor', async () => {
    const { engine, mock } = await engineOnMock();
    const add = { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } };
    engine.createBatch(depthPass(engine), {
        shaderCode: SHADER, strideFloats: 4, maxInstances: 1, cullMode: 'back', frontFace: 'cw',
        depthBias: 3, depthBiasSlopeScale: 1.5, depthBiasClamp: 0.01, depthFormat: 'depth32float',
        targetFormats: ['rgba16float', 'rgba8unorm'], targetBlends: [add, undefined], multisample: { count: 4 },
    });
    const d = mock.rec.renderPipelines[0];
    assert(d.primitive.cullMode === 'back' && d.primitive.frontFace === 'cw' && d.primitive.topology === 'triangle-list', `primitive ${JSON.stringify(d.primitive)}`);
    const z = d.depthStencil;
    assert(z.depthBias === 3 && z.depthBiasSlopeScale === 1.5 && z.depthBiasClamp === 0.01 && z.format === 'depth32float', `depth ${JSON.stringify(z)}`);
    const [t0, t1] = d.fragment.targets;
    assert(t0.format === 'rgba16float' && t0.blend === add && t1.format === 'rgba8unorm' && !('blend' in t1), `targets ${JSON.stringify(d.fragment.targets)}`);
    assert(d.multisample.count === 4, `multisample ${JSON.stringify(d.multisample)}`);
});

await check('R6 (NG-9): a 1.3.0 config builds the descriptor it built then, key for key', async () => {
    const { engine, mock } = await engineOnMock();
    const blend = { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'zero' } };
    const layouts = [{ arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] }];
    engine.createBatch(depthPass(engine), {
        shaderCode: SHADER, strideFloats: 4, maxInstances: 1, label: 'old', targetFormat: 'rgba8unorm', blend,
        depthWriteEnabled: false, depthCompare: 'always', vertexLayouts: layouts, topology: 'triangle-strip',
    });
    engine.createBatch(colorPass(engine), { shaderCode: SHADER, strideFloats: 4, maxInstances: 1, label: 'flat', depthOnly: false });
    const expected = [
        { label: 'old', layout: 'auto', vertex: { module: '<module>', entryPoint: 'vs_main', buffers: layouts },
            fragment: { module: '<module>', entryPoint: 'fs_main', targets: [{ format: 'rgba8unorm', blend }] },
            primitive: { topology: 'triangle-strip' },
            depthStencil: { depthWriteEnabled: false, depthCompare: 'always', format: 'depth24plus' } },
        { label: 'flat', layout: 'auto', vertex: { module: '<module>', entryPoint: 'vs_main', buffers: [] },
            fragment: { module: '<module>', entryPoint: 'fs_main', targets: [{ format: 'rgba8unorm' }] },
            primitive: { topology: 'triangle-list' } },
    ];
    for (let i = 0; i < 2; i++) {
        const got = JSON.stringify(plain(mock.rec.renderPipelines[i])), want = JSON.stringify(expected[i]);
        assert(got === want, `descriptor ${i}:\n  got  ${got}\n  want ${want}`);
    }
});

await check('R7 (NG-9): state that would be ignored or cannot match its target is refused, by createBatch and by the compile alike', async () => {
    const { engine } = await engineOnMock();
    const flat = colorPass(engine), screen = engine.createPass({ name: 'screen', isMainScreenPass: true });
    const base = { shaderCode: SHADER, strideFloats: 4, maxInstances: 1 };
    for (const field of ['depthFormat', 'depthBias', 'depthBiasSlopeScale', 'depthBiasClamp']) {
        const value = field === 'depthFormat' ? 'depth32float' : 1;
        throws(() => engine.createBatch(flat, { ...base, [field]: value }), new RegExp(`${field} needs a depth attachment`), field);
        await rejects(() => engine.compileRenderPipelineAsync({ depth: false }, { shaderCode: SHADER, [field]: value }), /needs a depth attachment/, `compile ${field}`);
    }
    throws(() => engine.createBatch(screen, { ...base, depthFormat: 'depth32float' }), /main-screen pass draws into the engine's depth24plus/, 'screen depth format');
    engine.createBatch(screen, { ...base, depthFormat: 'depth24plus' });
    throws(() => engine.createBatch(screen, { ...base, multisample: { count: 4 } }), /single-sampled/, 'screen multisample');
    engine.createBatch(colorPass(engine, 'msaa'), { ...base, multisample: { count: 4 } });
    const add = { color: {}, alpha: {} };
    throws(() => engine.createBatch(flat, { ...base, blend: add, targetBlends: [add] }), /blend or targetBlends, not both/, 'both blends');
    throws(() => engine.createBatch(flat, { ...base, targetBlends: [add, add] }), /2 entries for 1 color target/, 'blend count');
    throws(() => engine.createBatch(flat, { ...base, vertexCount: 0 }), /vertexCount 0 must be a positive integer/, 'vertex count');
    // What PostChain has always passed on passes without depth is still accepted: it was never refused.
    engine.createBatch(flat, { ...base, depthWriteEnabled: false, depthCompare: 'always' });
});

// ---------------------------------------------------------------------------
// NG-7, NG-6, NG-8, NG-10 (part).
// ---------------------------------------------------------------------------

await check('R8 (NG-7): storage: false binds the camera alone at group 0; the storage buffer is still allocated and sets the count', async () => {
    const { engine, mock } = await engineOnMock();
    const pass = colorPass(engine);
    const sky = engine.createBatch(pass, { shaderCode: SHADER, strideFloats: 4, maxInstances: 1, storage: false });
    const group0 = mock.rec.bindGroups.at(-1);
    assert(group0.entries.length === 1 && group0.entries[0].binding === 0 && group0.entries[0].resource.buffer === engine.ctx.cameraUniformBuffer,
        `group 0 entries ${JSON.stringify(group0.entries.map(e => e.binding))}`);
    assert(sky.storageBuffer && sky.storageBuffer.size === 16, 'no storage buffer');
    engine.updateBatchData(sky, new Float32Array(4), 1);
    assert(sky.currentInstanceCount === 1, 'updateBatchData did not set the count');
    engine.createBatch(pass, { shaderCode: SHADER, strideFloats: 4, maxInstances: 1 });
    assert(mock.rec.bindGroups.at(-1).entries.length === 2, 'the default no longer binds the storage');
});

await check('R9 (NG-6): a main-screen pass clears to its own clearValue and depthClearValue, mutable; other passes refuse them', async () => {
    const { engine, mock } = await engineOnMock();
    const plainScreen = engine.createPass({ name: 'a', isMainScreenPass: true });
    const sky = engine.createPass({ name: 'b', isMainScreenPass: true, clearValue: { r: 0.2, g: 0.4, b: 0.8, a: 1 }, depthClearValue: 0 });
    engine.render([plainScreen, sky]);
    const [first, second] = mock.rec.renderPasses.map(p => p.descriptor);
    const c0 = first.colorAttachments[0].clearValue;
    assert(c0.r === 0.05 && c0.g === 0.05 && c0.b === 0.05 && c0.a === 1 && first.depthStencilAttachment.depthClearValue === 1, `default ${JSON.stringify(c0)}`);
    assert(second.colorAttachments[0].clearValue.b === 0.8 && second.depthStencilAttachment.depthClearValue === 0, `given ${JSON.stringify(second.colorAttachments[0].clearValue)}`);
    sky.clearValue = { r: 1, g: 0, b: 0, a: 1 };
    engine.render([sky]);
    assert(mock.rec.renderPasses.at(-1).descriptor.colorAttachments[0].clearValue.r === 1, 'a changed clearValue was not used next frame');
    throws(() => engine.createPass({ name: 'off', isMainScreenPass: false, clearValue: { r: 0, g: 0, b: 0, a: 1 } }), /RenderPassNode "off": clearValue and depthClearValue are for a main-screen pass/, 'offscreen');
    throws(() => engine.createPass({ name: 'off', isMainScreenPass: false, depthClearValue: 0 }), /are for a main-screen pass/, 'offscreen depth');
});

await check('R10 (NG-8): nodes carry their kind; a node of another copy runs; non-objects are skipped; an untagged object warns once', async () => {
    const { engine, mock } = await engineOnMock();
    const pass = colorPass(engine);
    const stage = engine.createComputeStage({ name: 's', shaderCode: COMPUTE });
    assert(pass.kind === 'render' && stage.kind === 'compute', `kinds ${pass.kind}, ${stage.kind}`);
    // What a second bundled copy's nodes look like to this copy: the same fields, another class.
    const foreignPass = { ...pass, batches: [], kind: 'render' };
    const foreignStage = Object.assign(Object.create({ get dispatchCount() { return [3, 1, 1]; } }), {
        kind: 'compute', enabled: true, preClearBuffers: [], customBindGroups: {}, computePipeline: stage.computePipeline, indirectOffset: 0,
    });
    assert(!(foreignPass instanceof RenderPassNode), 'the foreign pass is an instance of this copy\'s class');
    const untagged = { name: 'old', batches: [], colorAttachments: [] };
    const warnings = await capture('warn', async () => {
        engine.render([foreignStage, null, undefined, false, foreignPass, untagged]);
        engine.render([untagged]);
    });
    assert(mock.rec.dispatches.some(d => d[0] === 'direct' && d[1] === 3), 'the foreign stage did not dispatch');
    assert(mock.rec.renderPasses.length === 1, `${mock.rec.renderPasses.length} render passes began, expected the foreign pass's one`);
    assert(warnings.length === 1 && /skipped entry 5 \(Object\)/.test(warnings[0]) && /before 1\.3\.1/.test(warnings[0]), `warnings ${JSON.stringify(warnings)}`);
});

await check('R11 (NG-10, part): a non-indexed batch draws its vertexCount (default 3), mutable', async () => {
    const { engine, mock } = await engineOnMock();
    const pass = colorPass(engine);
    const tri = engine.createBatch(pass, { shaderCode: SHADER, strideFloats: 4, maxInstances: 2 });
    const quad = engine.createBatch(pass, { shaderCode: SHADER, strideFloats: 4, maxInstances: 2, vertexCount: 6 });
    engine.updateBatchData(tri, new Float32Array(8), 2);
    engine.updateBatchData(quad, new Float32Array(8), 2);
    engine.render([pass]);
    const draws = mock.rec.renderPasses[0].draws;
    assert(JSON.stringify(draws) === JSON.stringify([['draw', 3, 2, 0, 0], ['draw', 6, 2, 0, 0]]), `draws ${JSON.stringify(draws)}`);
    quad.vertexCount = 4;
    engine.render([pass]);
    assert(mock.rec.renderPasses[1].draws[1][1] === 4, 'a changed vertexCount was not drawn');
});

// ---------------------------------------------------------------------------
// NG-19: the camera's WGSL and offsets.
// ---------------------------------------------------------------------------

await check('R12 (NG-19): CAMERA_LAYOUT is the WGSL struct\'s layout, Camera writes there, and the composer declares that struct', async () => {
    const { CAMERA_WGSL, CAMERA_LAYOUT } = core;
    const reflect = new WgslReflect(`${CAMERA_WGSL}\n@group(0) @binding(0) var<uniform> camera: Camera;\n@fragment fn fs_main() -> @location(0) vec4f { return vec4f(camera.time); }`);
    const struct = reflect.structs.find(s => s.name === 'Camera');
    assert(struct.size === CAMERA_LAYOUT.floats * 4, `struct size ${struct.size}, layout ${CAMERA_LAYOUT.floats * 4}`);
    for (const [field, at] of Object.entries(CAMERA_LAYOUT)) {
        if (field === 'floats') continue;
        const member = struct.members.find(m => m.name === field);
        assert(member && member.offset === at * 4, `${field}: struct offset ${member?.offset}, layout ${at * 4}`);
    }
    const camera = new Camera(60, 2, 0.5, 900);
    camera.updateView([1, 2, 3], [0, 0, 0]);
    camera.updateTime(7.25);
    const b = camera.bufferData;
    assert(b.length === CAMERA_LAYOUT.floats, `bufferData has ${b.length} floats`);
    assert(b[CAMERA_LAYOUT.eye] === 1 && b[CAMERA_LAYOUT.eye + 2] === 3 && b[CAMERA_LAYOUT.time] === 7.25, 'eye or time');
    assert(b[CAMERA_LAYOUT.near] === 0.5 && b[CAMERA_LAYOUT.far] === 900 && b[CAMERA_LAYOUT.aspect] === 2, 'near, far or aspect');
    assert(Math.abs(b[CAMERA_LAYOUT.fovRads] - Math.PI / 3) < 1e-6, 'fovRads');
    assert(b[CAMERA_LAYOUT.view + 12] === camera.viewMatrix[12] && b[CAMERA_LAYOUT.invProj] === camera.inverseProjectionMatrix[0], 'matrices');
    const params = layoutFields([], 'Params');
    const composed = composePassShader({ body: 'fn effect(uv: vec2f) -> vec4f { return vec4f(1.0); }', paramsWgsl: params.wgsl, paramsTouchField: params.touchField, inputs: [], encodeToSRGB: false });
    assert(composed.code.includes(CAMERA_WGSL), 'the composer does not declare CAMERA_WGSL');
});

// ---------------------------------------------------------------------------
// NG-15, core half: timestamp-query negotiated; timestampWrites on passes and stages.
// ---------------------------------------------------------------------------

await check('R13 (NG-15): timestamp-query is negotiated; a timed pass gets its timestampWrites; a timed stage runs in a compute pass of its own', async () => {
    assert(PROGRESSION_FEATURES.includes('timestamp-query'), 'timestamp-query is not a progression feature');
    const { engine, mock } = await engineOnMock({ features: ['timestamp-query'] });
    assert(engine.capabilities.timestampQuery === true, 'capabilities.timestampQuery');
    const { engine: without } = await engineOnMock();
    assert(without.capabilities.timestampQuery === false, 'capabilities.timestampQuery on a device without it');

    const querySet = { label: 'q' };
    const pass = colorPass(engine);
    pass.timestampWrites = { querySet, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 };
    const stages = [0, 1, 2, 3].map(i => engine.createComputeStage({ name: `s${i}`, shaderCode: COMPUTE }));
    stages[1].timestampWrites = { querySet, beginningOfPassWriteIndex: 2, endOfPassWriteIndex: 3 };
    engine.render([...stages, pass]);
    const passes = mock.rec.computePasses.map(p => [p.descriptor?.timestampWrites?.beginningOfPassWriteIndex ?? null, p.pipelines.length]);
    assert(JSON.stringify(passes) === JSON.stringify([[null, 1], [2, 1], [null, 2]]), `compute passes [timestamp index, stages] ${JSON.stringify(passes)}`);
    assert(mock.rec.computePasses.every(p => p.ended), 'a compute pass was left open');
    assert(mock.rec.renderPasses[0].descriptor.timestampWrites?.querySet === querySet, 'the render pass got no timestampWrites');
    // Untimed stages share one pass, as before.
    mock.rec.computePasses.length = 0;
    stages[1].timestampWrites = undefined;
    engine.render(stages);
    assert(mock.rec.computePasses.length === 1 && mock.rec.computePasses[0].pipelines.length === 4, 'untimed stages no longer share a pass');
});

// ---------------------------------------------------------------------------
// The guide's example (docs/api/core.md, "Pipelines compiled once"): checked against the built types, bundled,
// and run, as test/visibility-hook.test.mjs checks the visibility guide's.
// ---------------------------------------------------------------------------

await check('R29 (NG-2): the core guide\'s cellDraws example type-checks against dist\'s types and compiles one render and one compute pipeline, asynchronously, for every cell', async () => {
    const { readFileSync, mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
    const { execFileSync } = await import('node:child_process');
    const { join } = await import('node:path');
    const { fileURLToPath, pathToFileURL } = await import('node:url');
    const { build } = await import('esbuild');
    const root = fileURLToPath(new URL('../', import.meta.url));
    const guide = readFileSync(join(root, 'docs/api/core.md'), 'utf8');
    const examples = [...guide.matchAll(/```ts\r?\n([\s\S]*?)```/g)].map(m => m[1]).filter(s => s.includes('export async function cellDraws'));
    assert(examples.length === 1, `the guide holds ${examples.length} cellDraws examples`);
    const dir = mkdtempSync(join(root, 'test/.core-api-'));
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
        const { cellDraws } = await import(pathToFileURL(module).href);

        const { engine, mock } = await engineOnMock();
        const scene = depthPass(engine);
        const { draw, cull, batches, stages } = await cellDraws(engine, scene, SHADER, COMPUTE, 3);
        assert(mock.rec.renderPipelinesAsync.length === 1 && mock.rec.computePipelinesAsync.length === 1,
            `compiled ${mock.rec.renderPipelinesAsync.length} render and ${mock.rec.computePipelinesAsync.length} compute pipelines asynchronously`);
        assert(mock.rec.renderPipelines.length === 0 && mock.rec.computePipelines.length === 0, 'something compiled synchronously');
        assert(mock.rec.renderPipelinesAsync[0].primitive.cullMode === 'back', 'cullMode did not reach the pipeline');
        assert(batches.length === 3 && batches.every(b => b.pipeline === draw) && scene.batches.length === 3, 'the batches do not share the pipeline');
        assert(stages.length === 3 && stages.every(s => s.computePipeline === cull), 'the stages do not share the pipeline');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

log(failures === 0 ? '\nAll core request tests passed.' : `\n${failures} test(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
