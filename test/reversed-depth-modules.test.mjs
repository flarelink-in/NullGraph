// A reversed depth, phase R2: the stock modules (docs/reversed-depth-design.md §7, §8, §10).
//
// The real modules on a real NullGraph over a mock device that RECORDS the pipelines and passes it is asked for, as
// test/reversed-depth.test.mjs does for the core. Each check builds a module twice, on a standard engine and on one
// made with { reversedDepth: true }: the standard one must ask for what 1.3.5 asked for (P4), the reversed one for the
// compare and format of its pass (P3), and a target the module's own camera draws into keeps 'less' (P6). The device
// half is RZ1–RZ5 in test/depth-gpu/run.js.
//   npm run build:lib && node test/reversed-depth-modules.test.mjs
//
//   RD6 (P3, P4, P6)  each stock module's depth state, its WGSL's far plane, and its refusals, on both engines:
//                     text, the sky and the stars, the debug drawings, visibility's draws (and Hi-Z's refusal, and
//                     NG-30's destroy), picking, the chain (its scene pass, screen passes, composer, pool), the aerial
//                     perspective, the terrain's colour and casters
//   RD7 (P5)          ngViewDistance in f32 against f64: on a standard depth no worse than the formula it replaces,
//                     on a reversed one within 1e-6

globalThis.GPUBufferUsage = globalThis.GPUBufferUsage ?? {
    MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32,
    UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512,
};
globalThis.GPUTextureUsage = globalThis.GPUTextureUsage ?? {
    COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16,
};
globalThis.GPUShaderStage = globalThis.GPUShaderStage ?? { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUMapMode = globalThis.GPUMapMode ?? { READ: 1, WRITE: 2 };

const { NullGraph, Camera } = await import('../dist/index.js');
const T = await import('../dist/text.js');
const E = await import('../dist/environment.js');
const D = await import('../dist/debug-ui.js');
const V = await import('../dist/visibility.js');
const G = await import('../dist/geometry.js');
const P = await import('../dist/picking.js');
const Post = await import('../dist/post.js');
const { TerrainDraw } = await import('../dist/terrain-draw.js');
const { RECIPE } = await import('./fixtures/terrain-fixtures.mjs');
const { syntheticFont } = await import('./gpu/synthetic-font.mjs');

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

/** A device that records the textures, pipelines and render passes asked of it. */
function mockDevice() {
    const rec = { textures: [], renderPipelines: [], renderPipelinesAsync: [], computePipelines: [], renderPasses: [] };
    const pipeline = (descriptor) => ({ descriptor, getBindGroupLayout: (group) => ({ group }) });
    const device = {
        features: new Set(),
        adapterInfo: { vendor: 'mock' },
        limits: { maxComputeWorkgroupsPerDimension: 65535, maxTextureArrayLayers: 256, maxBindGroups: 4 },
        createBuffer: (d) => ({ ...d, getMappedRange: () => new ArrayBuffer(d.size), unmap() {}, destroy() {} }),
        createTexture: (d) => { const tex = { ...d, createView: () => ({ texture: tex }), destroy() {} }; rec.textures.push(tex); return tex; },
        createSampler: () => ({}),
        createShaderModule: (d) => ({ code: d.code, label: d.label }),
        createRenderPipeline: (d) => { rec.renderPipelines.push(d); return pipeline(d); },
        createRenderPipelineAsync: (d) => { rec.renderPipelinesAsync.push(d); return Promise.resolve(pipeline(d)); },
        createComputePipeline: (d) => { rec.computePipelines.push(d); return pipeline(d); },
        createComputePipelineAsync: (d) => { rec.computePipelines.push(d); return Promise.resolve(pipeline(d)); },
        createBindGroup: (d) => ({ descriptor: d }),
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
            copyBufferToBuffer() {}, copyTextureToBuffer() {},
            finish: () => ({}),
        }),
        queue: { writeBuffer() {}, writeTexture() {}, submit() {}, onSubmittedWorkDone: () => Promise.resolve() },
        destroy() {},
    };
    return { device, rec };
}

async function engineOnMock(reversed) {
    const mock = mockDevice();
    const engine = new NullGraph();
    const res = await engine.init(null, { device: mock.device, width: 64, height: 32, reversedDepth: reversed });
    assert(res.success, `init failed: ${res.error}`);
    return { engine, mock };
}

/** What `op` asked the device for: the render pipelines (sync and async) and compute pipelines it made. */
async function made(mock, op) {
    const r0 = mock.rec.renderPipelines.length, a0 = mock.rec.renderPipelinesAsync.length, c0 = mock.rec.computePipelines.length;
    const value = await op();
    return {
        value,
        render: [...mock.rec.renderPipelines.slice(r0), ...mock.rec.renderPipelinesAsync.slice(a0)],
        compute: mock.rec.computePipelines.slice(c0),
    };
}
/** A pipeline's depth state as `compare format`, or 'none'. */
const depthOf = (d) => (d.depthStencil ? `${d.depthStencil.depthCompare} ${d.depthStencil.format}` : 'none');
/** Every WGSL module a pipeline descriptor holds, joined. */
const codeOf = (d) => [d.vertex?.module?.code, d.fragment?.module?.code, d.compute?.module?.code].filter(Boolean).join('\n');

const color = () => [{ view: {}, loadOp: 'clear', storeOp: 'store' }];
const mainPass = (engine, name = 'main') => engine.createPass({ name, isMainScreenPass: true });
/** A scene pass of its own in the engine's convention: on a reversed engine depth32float, cleared to 0, as declared. */
const scenePass = (engine, name = 'scene') => engine.createPass({
    name, isMainScreenPass: false, colorAttachments: color(),
    depthStencilAttachment: { view: {}, depthClearValue: engine.reversedDepth ? 0 : 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    ...(engine.reversedDepth ? { reversedDepth: true, depthFormat: 'depth32float' } : {}),
});
/** A light's view (a cascade's, a probe's): a standard pass of its own, drawn through its own camera. */
const lightPass = (engine, name = 'cascade') => engine.createPass({
    name, isMainScreenPass: false, colorAttachments: [],
    depthStencilAttachment: { view: {}, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
});
const ENGINES = [false, true];
const way = (reversed) => (reversed ? 'reversed' : 'standard');
/** The compare that keeps the nearer fragment on a pass of that convention, and its or-equal form. */
const nearer = (reversed) => (reversed ? 'greater' : 'less');
const nearerEq = (reversed) => (reversed ? 'greater-equal' : 'less-equal');
/** The format a scenePass() of that convention declares; a standard one declares none, so its batches take 1.3.5's. */
const sceneFormat = (reversed) => (reversed ? 'depth32float' : 'depth24plus');

const SKY = {
    zenith: [0.10, 0.22, 0.52], horizon: [0.65, 0.72, 0.85], ground: [0.28, 0.24, 0.20],
    sunDir: [-0.4, -1.0, -0.35], sunIntensity: 0,
};

// ---------------------------------------------------------------------------
// RD6: the writers (§7).
// ---------------------------------------------------------------------------

await check('RD6 (P3, P4): text compares nearer-or-equal on its pass\'s convention, both systems, main and own passes; always without depthTest', async () => {
    for (const reversed of ENGINES) {
        const { engine, mock } = await engineOnMock(reversed);
        const atlas = T.FontAtlas.fromSDF(engine, syntheticFont());
        const cases = [
            ['world text, main pass', () => new T.WorldTextSystem(engine, atlas, { maxLabels: 2, maxGlyphs: 8 }).createDrawBatch(mainPass(engine)),
                `${nearerEq(reversed)} ${engine.depthFormat}`],
            ['world text, own pass', () => new T.WorldTextSystem(engine, atlas, { maxLabels: 2, maxGlyphs: 8 }).createDrawBatch(scenePass(engine)),
                `${nearerEq(reversed)} ${sceneFormat(reversed)}`],
            ['screen text, own pass', () => new T.TextSystem(engine, atlas, { maxLabels: 2, maxGlyphs: 8, depthTest: true }).createDrawBatch(scenePass(engine)),
                `${nearerEq(reversed)} ${sceneFormat(reversed)}`],
            ['world text without depthTest', () => new T.WorldTextSystem(engine, atlas, { maxLabels: 2, maxGlyphs: 8, depthTest: false }).createDrawBatch(mainPass(engine)),
                `always ${engine.depthFormat}`],
        ];
        for (const [what, op, want] of cases) {
            const { render } = await made(mock, op);
            assert(render.length === 1, `${way(reversed)}, ${what}: ${render.length} render pipelines`);
            assert(depthOf(render[0]) === want, `${way(reversed)}, ${what}: ${depthOf(render[0])}, want ${want}`);
        }
    }
});

await check('RD6 (P3, P4): the sky and the stars sit on the far plane and compare nearer-or-equal; the sky\'s ray comes through the far plane', async () => {
    for (const reversed of ENGINES) {
        const { engine, mock } = await engineOnMock(reversed);
        const env = new E.EnvironmentSystem(engine, { sourceSize: 32 });
        env.setSky(new E.GradientSky(SKY));
        const target = {
            colorAttachments: [{ view: {}, loadOp: 'load', storeOp: 'store' }],
            depthStencilAttachment: { view: {}, depthLoadOp: 'load', depthStoreOp: 'store' },
            targetFormat: 'rgba16float',
            ...(reversed ? { depthFormat: 'depth32float' } : {}),
        };
        const sky = await made(mock, () => env.getSkyPass(target));
        const pass = sky.value;
        assert(pass.reversedDepth === reversed, `${way(reversed)}: the sky pass's reversedDepth is ${pass.reversedDepth}: by default the engine's`);
        assert(sky.render.length === 1, `${way(reversed)}: the sky made ${sky.render.length} render pipelines`);
        const want = `${nearerEq(reversed)} ${sceneFormat(reversed)}`;
        assert(depthOf(sky.render[0]) === want, `${way(reversed)}: the sky's depth state is ${depthOf(sky.render[0])}, want ${want}`);
        const code = codeOf(sky.render[0]);
        const [z, ray] = reversed
            ? ['vec4<f32>(p[vi], 0.0, 1.0)', 'camera.invViewProj * vec4<f32>(in.ndc, 0.0, 1.0)']
            : ['vec4<f32>(p[vi], 0.999999, 1.0)', 'camera.invViewProj * vec4<f32>(in.ndc, 1.0, 1.0)'];
        assert(code.includes(z), `${way(reversed)}: the sky's triangle is not at ${z}`);
        assert(code.includes(ray), `${way(reversed)}: the sky's ray is not ${ray}`);

        const stars = new E.StarField(engine, { maxStars: 4, stars: new Float32Array(16) });
        const field = await made(mock, () => stars.attachToPass(pass));
        assert(field.render.length === 1 && depthOf(field.render[0]) === want,
            `${way(reversed)}: the stars' depth state is ${field.render.map(depthOf)}, want ${want}`);
        const starZ = reversed ? 'vec4<f32>(centre.xy, 0.0, centre.w)' : 'vec4<f32>(centre.xy, centre.w * 0.999998, centre.w)';
        assert(codeOf(field.render[0]).includes(starZ), `${way(reversed)}: a star is not at ${starZ}`);

        // A target with no depth: no convention, no depth state.
        const bare = await engineOnMock(reversed);
        const env2 = new E.EnvironmentSystem(bare.engine, { sourceSize: 32 });
        env2.setSky(new E.GradientSky(SKY));
        const flat = await made(bare.mock, () => env2.getSkyPass({ colorAttachments: target.colorAttachments, targetFormat: 'rgba16float' }));
        assert(flat.value.reversedDepth === false && depthOf(flat.render[0]) === 'none',
            `${way(reversed)}: a sky without depth: reversedDepth ${flat.value.reversedDepth}, ${depthOf(flat.render[0])}`);
    }
    // The pass's convention, given, wins over the engine's: a standard target on a reversed engine is refused by the
    // core's convention check, since the sky draws with the engine's camera.
    const { engine } = await engineOnMock(true);
    const env = new E.EnvironmentSystem(engine, { sourceSize: 32 });
    env.setSky(new E.GradientSky(SKY));
    throws(() => env.getSkyPass({
        colorAttachments: [{ view: {}, loadOp: 'load', storeOp: 'store' }],
        depthStencilAttachment: { view: {}, depthLoadOp: 'load', depthStoreOp: 'store' }, reversedDepth: false,
    }), 'batch "Env: Sky #0": it projects with the engine\'s reversed camera into a standard pass; give the pass reversedDepth: true.', 'a standard sky target on a reversed engine');
});

await check('RD6 (P3, P4): the debug drawings compare nearer-or-equal on their pass\'s convention', async () => {
    for (const reversed of ENGINES) {
        const { engine, mock } = await engineOnMock(reversed);
        const grid = await made(mock, () => D.groundGrid(engine, mainPass(engine), { min: [-1, -1], max: [1, 1] }));
        const want = `${nearerEq(reversed)} ${engine.depthFormat}`;
        assert(grid.render.length === 1 && depthOf(grid.render[0]) === want, `${way(reversed)}: the grid is ${grid.render.map(depthOf)}, want ${want}`);
        const agents = {
            engine, capacity: 4, buffer: engine.device.createBuffer({ size: 64 }), definition: { species: [{}] },
            grid: { getComputeStages: () => [] },
        };
        const arrows = await made(mock, () => D.agentArrows(engine, scenePass(engine), agents));
        const wantOwn = `${nearerEq(reversed)} ${sceneFormat(reversed)}`;
        assert(arrows.render.length === 1 && depthOf(arrows.render[0]) === wantOwn, `${way(reversed)}: the arrows are ${arrows.render.map(depthOf)}, want ${wantOwn}`);
    }
});

/** A VisibilitySystem on `engine` with one cube, and a meshlet pack of it. */
function cubeSystem(engine, config = {}) {
    const mega = new G.MegabufferBuilder(G.StandardLayout.strideFloats);
    const builder = new G.MeshletBuilder(mega, { positionOffsetFloats: 0 });
    const cube = G.Primitives.createCube(G.StandardLayout, 1, 1, 1);
    builder.addMesh('cube', { vertices: cube.vertices, indices: Array.from(cube.indices) });
    const pack = builder.build();
    const vis = new V.VisibilitySystem(engine, { maxInstances: 16, maxMeshletsPerInstance: 8, maxVisibleMeshletInstances: 16, ...config });
    vis.setGeometry(mega, pack);
    return vis;
}

await check('RD6 (P3, P4, P6): visibility\'s draws take their pass\'s compare: nearer in the scene, less in a light\'s view', async () => {
    for (const reversed of ENGINES) {
        const { engine, mock } = await engineOnMock(reversed);
        const vis = cubeSystem(engine);
        const scene = await made(mock, () => vis.createInstanceDrawBatch(mainPass(engine), 'cube', 0));
        const want = `${nearer(reversed)} ${engine.depthFormat}`;
        assert(depthOf(scene.render.at(-1)) === want, `${way(reversed)}: the instance draw is ${depthOf(scene.render.at(-1))}, want ${want}`);
        const meshlets = await made(mock, () => vis.createMeshletDrawBatch(scenePass(engine)));
        const wantOwn = `${nearer(reversed)} ${sceneFormat(reversed)}`;
        assert(depthOf(meshlets.render.at(-1)) === wantOwn, `${way(reversed)}: the meshlet draw is ${depthOf(meshlets.render.at(-1))}, want ${wantOwn}`);
        const cascadeCamera = engine.device.createBuffer({ size: 432, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        const light = await made(mock, () => vis.createInstanceDrawBatch(lightPass(engine), 'cube', 0, { camera: cascadeCamera, depthOnly: true }));
        assert(depthOf(light.render.at(-1)) === 'less depth24plus', `${way(reversed)}: a light's view draws ${depthOf(light.render.at(-1))}, want less depth24plus`);
    }
});

await check('RD6 (Q4): Hi-Z is refused on a reversed engine, and kept on a standard one', async () => {
    const rev = await engineOnMock(true);
    throws(() => new V.VisibilitySystem(rev.engine, { maxInstances: 16, hiZ: { depthSource: {} } }),
        'VisibilitySystem: Hi-Z reads a standard depth; this engine\'s is reversed.', 'Hi-Z on a reversed engine');
    new V.VisibilitySystem(rev.engine, { maxInstances: 16 }).destroy();
    const std = await engineOnMock(false);
    new V.VisibilitySystem(std.engine, { maxInstances: 16, hiZ: { depthSource: {} } }).destroy();
});

await check('RD6 (NG-30): destroy() takes the draws out of their passes, and disables its stages and has the engine forget them; twice is safe', async () => {
    const { engine } = await engineOnMock(false);
    const vis = cubeSystem(engine, { hiZ: { depthSource: {} } });
    const scene = scenePass(engine), meshlets = scenePass(engine, 'meshlets');
    const batch = vis.createInstanceDrawBatch(scene, 'cube', 0);
    const meshletBatch = vis.createMeshletDrawBatch(meshlets);
    const stages = vis.getComputeStages();
    assert(stages.length >= 4 && stages.some(s => /^Hi-Z/.test(s.name)), `the chain holds ${stages.length} stages: ${stages.map(s => s.name)}`);
    assert(scene.batches.includes(batch) && meshlets.batches.includes(meshletBatch), 'the draws are not in their passes');
    vis.destroy();
    assert(!scene.batches.includes(batch) && !meshlets.batches.includes(meshletBatch), 'destroy() left a draw in its pass');
    const live = stages.filter(s => s.enabled);
    assert(live.length === 0, `destroy() left ${live.length} stages enabled: ${live.map(s => s.name)}`);
    const held = stages.filter(s => engine.computeStages.includes(s));
    assert(held.length === 0, `the engine still holds ${held.length} of the system's stages: ${held.map(s => s.name)}`);
    vis.destroy();
    assert(vis.removeDrawBatch(batch) === false, 'a destroyed system still knows its draw');
});

await check('RD6 (§7.6): the pick pass takes the engine\'s convention, so the nearer fragment wins; a standard camera is refused on a reversed engine', async () => {
    for (const reversed of ENGINES) {
        const { engine, mock } = await engineOnMock(reversed);
        const vis = cubeSystem(engine);
        const scene = scenePass(engine);
        vis.createInstanceDrawBatch(scene, 'cube', 0);
        const plain = engine.createBatch(scene, {
            shaderCode: `@vertex fn vs_main() -> @builtin(position) vec4f { return vec4f(0.0); }
@fragment fn fs_main() -> @location(0) vec4f { return vec4f(1.0); }`,
            strideFloats: 14, maxInstances: 2, vertexLayouts: G.StandardLayout.getWebGPUDescriptor(),
        });
        const built = await made(mock, () => new P.Picker(engine, { maxRadius: 2 }));
        const picker = built.value;
        const depthTexture = mock.rec.textures.find(t => t.label === 'NullGraph_PickDepth');
        assert(depthTexture?.format === sceneFormat(reversed), `${way(reversed)}: the pick depth is ${depthTexture?.format}`);
        const pass = engine.passes.find(p => p.name === 'NullGraph Pick');
        const clear = pass.depthStencilAttachment.depthClearValue;
        assert(pass.reversedDepth === reversed && clear === (reversed ? 0 : 1) && pass.depthFormat === (reversed ? 'depth32float' : undefined),
            `${way(reversed)}: the pick pass is reversedDepth ${pass.reversedDepth}, cleared to ${clear}, depthFormat ${pass.depthFormat}`);
        const want = `${nearer(reversed)} ${sceneFormat(reversed)}`;
        const instances = await made(mock, () => picker.addInstances(vis, 'cube', 0));
        assert(depthOf(instances.render.at(-1)) === want, `${way(reversed)}: the instance pick draws ${depthOf(instances.render.at(-1))}, want ${want}`);
        const batch = await made(mock, () => picker.addBatch(plain));
        assert(depthOf(batch.render.at(-1)) === want, `${way(reversed)}: the batch pick draws ${depthOf(batch.render.at(-1))}, want ${want}`);
        const standardCamera = new Camera(60, 2, 0.1, 100);
        if (reversed) {
            throws(() => picker.pick(1, 1, standardCamera), 'Picker: this engine\'s depth is reversed; make the camera with { reversedDepth: true }.', 'a standard camera');
        }
        picker.destroy();
    }
});

await check('RD6 (§7.6): a tie between texels as far from the pixel goes to the nearer depth: the smaller, or the larger when reversed', async () => {
    // A 3 × 3 target (maxRadius 1): the centre empty, its left and right neighbours hit, at the same distance.
    const texels = (left, right) => {
        const t = new Uint32Array(3 * 12), f = new Float32Array(t.buffer);
        for (const [tx, [tag, depth]] of [[0, left], [2, right]]) {
            const o = 1 * 12 + tx * 4;
            t[o + P.PICK_TAG] = tag; t[o + P.PICK_INDEX] = tag; f[o + P.PICK_DEPTH_BITS] = depth;
        }
        return t;
    };
    for (const [left, right] of [[[1, 0.3], [2, 0.7]], [[2, 0.7], [1, 0.3]]]) {
        const t = texels(left, right);
        const std = P.selectHit(t, 12, 1, 1, 10, 10, 64, 64);
        const rev = P.selectHit(t, 12, 1, 1, 10, 10, 64, 64, true);
        assert(std?.tag === 1, `standard: the tie went to tag ${std?.tag} (depth ${std?.depth}), want the smaller depth's`);
        assert(rev?.tag === 2, `reversed: the tie went to tag ${rev?.tag} (depth ${rev?.depth}), want the larger depth's`);
    }
});

// ---------------------------------------------------------------------------
// RD6: the readers (§8).
// ---------------------------------------------------------------------------

await check('RD6 (§8.1): the chain\'s scene attachments carry the engine\'s convention and the g-buffer\'s format, cleared to the far plane', async () => {
    for (const reversed of ENGINES) {
        const { engine, mock } = await engineOnMock(reversed);
        const format = reversed ? 'depth32float' : 'depth24plus';
        const chain = new Post.PostChain(engine, { gbuffer: { depth: format } });
        const att = chain.sceneAttachments();
        const clear = att.depthStencilAttachment.depthClearValue;
        assert(att.reversedDepth === reversed && att.depthFormat === format && clear === (reversed ? 0 : 1),
            `${way(reversed)}: reversedDepth ${att.reversedDepth}, depthFormat ${att.depthFormat}, cleared to ${clear}`);
        const scene = engine.createPass({ name: 'scene', isMainScreenPass: false, ...att });
        const drawn = await made(mock, () => engine.createBatch(scene, {
            shaderCode: `@vertex fn vs_main() -> @builtin(position) vec4f { return vec4f(0.0); }
@fragment fn fs_main() -> @location(0) vec4f { return vec4f(1.0); }`, strideFloats: 4, maxInstances: 1, targetFormat: 'rgba16float',
        }));
        assert(depthOf(drawn.render[0]) === `${nearer(reversed)} ${format}`, `${way(reversed)}: a batch in the scene pass draws ${depthOf(drawn.render[0])}`);
        // The sky over the chain's scene, its target spread from the attachments.
        const env = new E.EnvironmentSystem(engine, { sourceSize: 32 });
        env.setSky(new E.GradientSky(SKY));
        const sky = await made(mock, () => env.getSkyPass({ ...chain.sceneAttachments(), targetFormat: 'rgba16float' }));
        assert(depthOf(sky.render[0]) === `${nearerEq(reversed)} ${format}`, `${way(reversed)}: the sky over the chain draws ${depthOf(sky.render[0])}`);
        if (reversed) {
            throws(() => chain.sceneAttachments({ depthClearValue: 1 }), 'PostChain: a reversed depth clears to 0, its far plane, not 1.', 'a clear to 1');
            chain.sceneAttachments({ depthClearValue: 0 });
        } else {
            chain.sceneAttachments({ depthClearValue: 0.5 });   // 1.3.5 took any value
            assert(chain.sceneAttachments().depthStencilAttachment.depthClearValue === 0.5, 'a standard chain did not keep its clear');
        }
        // Without a depth, nothing of the convention.
        const flat = new Post.PostChain(engine).sceneAttachments();
        assert(!('reversedDepth' in flat) && !('depthFormat' in flat) && !flat.depthStencilAttachment, `${way(reversed)}: a chain without depth gave ${Object.keys(flat)}`);
    }
});

await check('RD6 (§8.1, §8.2): the screen passes are compiled for the engine\'s depth format, sync and async; a depth pass gets NG_DEPTH_FAR and ngViewDistance', async () => {
    for (const reversed of ENGINES) {
        const { engine, mock } = await engineOnMock(reversed);
        const chain = new Post.PostChain(engine, { gbuffer: { depth: reversed ? 'depth32float' : 'depth24plus' } });
        const sync = await made(mock, () => chain.setChain([new Post.SSAO(), new Post.Outline(), new Post.Bokeh(), new Post.Tonemap()]));
        const screen = sync.render.filter(d => d.depthStencil);
        assert(screen.length >= 1 && screen.every(d => depthOf(d) === `always ${engine.depthFormat}` && d.depthStencil.depthWriteEnabled === false),
            `${way(reversed)}: the screen pipelines draw ${screen.map(depthOf)}`);
        const far = `const NG_DEPTH_FAR: f32 = ${reversed ? '0.0' : '1.0'};`;
        const helper = 'fn ngViewDistance(d: f32) -> f32 { return camera.proj[3][2] / (d + camera.proj[2][2]); }';
        const readers = sync.render.filter(d => /sampleInput\d\(uv: vec2f\) -> f32/.test(codeOf(d)));
        assert(readers.length >= 4, `${way(reversed)}: ${readers.length} passes read depth (SSAO's, Outline's, Bokeh's two)`);
        assert(readers.every(d => codeOf(d).includes(far) && codeOf(d).includes(helper)), `${way(reversed)}: a depth pass lacks ${far} or ngViewDistance`);
        const others = sync.render.filter(d => !readers.includes(d));
        assert(others.every(d => !codeOf(d).includes('NG_DEPTH_FAR')), `${way(reversed)}: a pass without a depth input got the helpers`);

        const asyncChain = new Post.PostChain(engine, { gbuffer: { depth: reversed ? 'depth32float' : 'depth24plus' } });
        const compiled = await made(mock, () => asyncChain.setChainAsync([new Post.Vignette(), new Post.Tonemap()]));
        const screenAsync = compiled.render.filter(d => d.depthStencil);
        assert(screenAsync.length >= 1 && screenAsync.every(d => depthOf(d) === `always ${engine.depthFormat}`),
            `${way(reversed)}: the async screen pipelines draw ${screenAsync.map(depthOf)}`);
    }
});

await check('RD6 (§8.2): an effect is told the convention while it declares; the pool clears a depth history to the far plane', async () => {
    for (const reversed of ENGINES) {
        const { engine } = await engineOnMock(reversed);
        let seen = null;
        const probe = {
            name: 'probe', enabled: true,
            declare(ctx) {
                seen = ctx.reversedDepth;
                ctx.pass({ name: 'probe', shaderCode: 'fn effect(uv: vec2f) -> vec4f { return sampleInput0(uv); }', inputs: ['chain'], output: 'chain' });
                return { params: [] };
            },
            bind() {},
        };
        new Post.PostChain(engine).setChain([probe]);
        assert(seen === reversed, `${way(reversed)}: ctx.reversedDepth was ${seen}`);

        const { device, rec } = mockDevice();
        const pool = reversed ? new Post.TransientPool(device, 64, 32, 'rgba16float', 0) : new Post.TransientPool(device, 64, 32, 'rgba16float');
        const history = pool.alloc({ scale: 1, format: 'depth32float', history: 2 }, 'depth history');
        pool.markWrite(history, 0); pool.markRead(history, 1);
        pool.resolve();
        const clears = rec.renderPasses.filter(p => p.depthStencilAttachment).map(p => p.depthStencilAttachment.depthClearValue);
        assert(clears.length === 2 && clears.every(v => v === (reversed ? 0 : 1)), `${way(reversed)}: the depth history's sides were cleared to ${clears}`);
    }
});

await check('RD6 (§8.5): the aerial perspective rebuilds its froxel rays through the far plane and finds the sky at the far depth', async () => {
    const config = E.resolveAerialConfig({});
    const std = { volume: E.buildAerialVolumeWGSL({ config }), apply: E.buildAerialApplyWGSL(config) };
    const rev = { volume: E.buildAerialVolumeWGSL({ config, reversedDepth: true }), apply: E.buildAerialApplyWGSL(config, true) };
    assert(std.volume.includes('camera.invViewProj * vec4<f32>(ndc, 1.0, 1.0)') && rev.volume.includes('camera.invViewProj * vec4<f32>(ndc, 0.0, 1.0)')
        && !rev.volume.includes('(ndc, 1.0, 1.0)'), 'the froxel ray is not rebuilt through each convention\'s far plane');
    assert(std.apply.includes('let agrees = tapDepth < 1.0') && std.apply.includes('if (depth >= 1.0 ||'), 'the standard apply pass is not 1.3.5\'s');
    assert(rev.apply.includes('let agrees = tapDepth > 0.0') && rev.apply.includes('if (depth <= 0.0 ||') && !rev.apply.includes('1.0 ||'),
        'the reversed apply pass does not find the sky at depth 0');
    // Through the system, which takes the engine's convention.
    for (const reversed of ENGINES) {
        const { engine, mock } = await engineOnMock(reversed);
        const built = await made(mock, () => new E.AerialPerspective(engine, { fog: true }));
        const aerial = built.value;
        const ray = `vec4<f32>(ndc, ${reversed ? '0.0' : '1.0'}, 1.0)`;
        assert(built.compute.some(d => codeOf(d).includes(ray)), `${way(reversed)}: the system's froxel kernel lacks ${ray}`);
        aerial.getStages();
        const apply = await made(mock, () => aerial.getApplyPass({ source: {}, depth: {}, colorAttachments: [{ view: {}, loadOp: 'clear', storeOp: 'store' }] }));
        const sky = reversed ? 'if (depth <= 0.0 ||' : 'if (depth >= 1.0 ||';
        assert(apply.render.some(d => codeOf(d).includes(sky)), `${way(reversed)}: the system's apply pass lacks "${sky}"`);
    }
});

await check('RD6 (§7.1, P6): the terrain\'s colour pipeline takes its pass\'s compare and format; its casters keep less in the cascades', async () => {
    for (const reversed of ENGINES) {
        const { engine, mock } = await engineOnMock(reversed);
        const scene = scenePass(engine);
        const cascades = [lightPass(engine, 'cascade 0'), lightPass(engine, 'cascade 1')];
        const shadows = {
            isAtlas: false,
            receiverEntries: (base) => [0, 1, 2].map(i => ({ binding: base + i, resource: { shadow: i } })),
            getCascade: (k) => {
                if (k > 1) throw new Error(`ShadowSystem: cascade ${k} does not exist`);
                return { pass: cascades[k], camera: engine.device.createBuffer({ size: 432, usage: GPUBufferUsage.UNIFORM }) };
            },
        };
        const colour = await made(mock, () => TerrainDraw.create(engine, scene, { recipe: RECIPE }));
        const want = `${nearer(reversed)} ${sceneFormat(reversed)}`;
        assert(colour.render.length === 1 && depthOf(colour.render[0]) === want, `${way(reversed)}: the colour pipeline draws ${colour.render.map(depthOf)}, want ${want}`);
        const casters = await made(mock, () => colour.value.casters(shadows));
        assert(casters.render.length >= 1 && casters.render.every(d => depthOf(d) === 'less depth24plus'),
            `${way(reversed)}: the casters draw ${casters.render.map(depthOf)}, want less depth24plus`);
        colour.value.destroy();
    }
});

// ---------------------------------------------------------------------------
// RD7 (P5): ngViewDistance's precision.
// ---------------------------------------------------------------------------

await check('RD7 (P5): ngViewDistance in f32 is no worse than the formula it replaces on a standard depth, and within 1e-6 on a reversed one', async () => {
    const f = Math.fround, FAR = 8000, N = 10000;
    const rows = [];
    for (const near of [0.05, 0.2, 0.5]) for (const reversed of ENGINES) {
        const P = new Camera(60, 1, near, FAR, { reversedDepth: reversed }).projectionMatrix;
        // As the GPU has them: the block's f32 entries and scalars, and the depth a depth32float holds.
        const P10 = f(P[10]), P14 = f(P[14]), n = f(near), far = f(FAR);
        let worstNew = 0, worstOld = 0, sumNew = 0, sumOld = 0;
        for (let i = 0; i < N; i++) {
            const s = near * Math.pow(FAR / near, i / (N - 1));
            const d = f((P[10] * -s + P[14]) / s);
            const fresh = f(P14 / f(d + P10));                          // camera.proj[3][2] / (d + camera.proj[2][2])
            const e = Math.abs(fresh - s) / s;
            worstNew = Math.max(worstNew, e); sumNew += e * e;
            if (!reversed) {
                const old = f(f(n * far) / f(far - f(d * f(far - n))));   // Outline's olLinDepth before 1.3.6
                const eo = Math.abs(old - s) / s;
                worstOld = Math.max(worstOld, eo); sumOld += eo * eo;
            }
        }
        rows.push({ near, reversed, worstNew, rmsNew: Math.sqrt(sumNew / N), worstOld, rmsOld: Math.sqrt(sumOld / N) });
    }
    for (const r of rows) {
        log(`        near ${r.near} ${way(r.reversed).padEnd(8)}: worst ${r.worstNew.toExponential(2)}, rms ${r.rmsNew.toExponential(2)}` +
            (r.reversed ? '' : `; the old formula's worst ${r.worstOld.toExponential(2)}, rms ${r.rmsOld.toExponential(2)}`));
    }
    for (const r of rows) {
        if (r.reversed) assert(r.worstNew <= 1e-6, `reversed, near ${r.near}: worst ${r.worstNew}`);
        else assert(r.worstNew <= r.worstOld && r.rmsNew <= r.rmsOld, `standard, near ${r.near}: worst ${r.worstNew} against ${r.worstOld}, rms ${r.rmsNew} against ${r.rmsOld}`);
    }
});

log(failures === 0 ? '\nAll reversed-depth module tests passed.' : `\n${failures} test(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
