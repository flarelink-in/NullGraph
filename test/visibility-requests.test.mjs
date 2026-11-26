// 1.3.1, phase R3: the visibility and shadows half of the engine requests (docs/axion-requests-design.md §6, §7).
//
// Real NullGraph, VisibilitySystem and ShadowSystem objects over a mock device ADOPTED through
// init(null, { device }), as visibility-lifecycle.test.mjs does. The mock records the compute pipelines it
// compiles, the bind groups it makes and the buffers written; the engine's stage list is read directly.
//   npm run build:lib && node test/visibility-requests.test.mjs

import { WgslReflect } from '../node_modules/wgsl_reflect/wgsl_reflect.module.js';

globalThis.GPUBufferUsage ??= {
    MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16,
    VERTEX: 32, UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512,
};
globalThis.GPUTextureUsage ??= {
    COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16,
};
globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };

const { NullGraph, Camera } = await import('../dist/index.js');
const { VisibilitySystem } = await import('../dist/visibility.js');
const { ShadowSystem, buildShadowBindingsWGSL, buildAtlasBindingsWGSL, SHADOW_STRUCTS_WGSL } = await import('../dist/shadows.js');

const log = console.log;
console.log = (...a) => { if (!/^NullGraph: (Using GPU|Adopted)/.test(String(a[0]))) log(...a); };

let failures = 0;
async function check(name, fn) {
    try { await fn(); log(`  ok    ${name}`); }
    catch (e) { failures++; log(`  FAIL  ${name}\n        ${e.message}`); }
}
function assert(v, m) { if (!v) throw new Error(m); }
function throws(fn, pattern, label) {
    let error = null;
    try { fn(); } catch (e) { error = e; }
    if (!error) throw new Error(`${label}: expected a throw matching ${pattern}, got none`);
    if (!pattern.test(error.message)) throw new Error(`${label}: expected ${pattern}, got "${error.message}"`);
}

function mockDevice() {
    const rec = { computePipelines: [], bindGroups: [], writes: new Map() };
    const pipeline = (d) => ({ label: d.label, getBindGroupLayout: () => ({}) });
    const res = (extra = {}) => ({ ...extra, destroy() {} });
    const device = {
        features: new Set(), adapterInfo: { vendor: 'mock' }, limits: { maxComputeWorkgroupsPerDimension: 65535 },
        createBuffer: (d) => res({ ...d, getMappedRange: () => new ArrayBuffer(d.size), unmap() {} }),
        createTexture: (d) => { const t = res({ ...d }); t.createView = (v) => ({ of: t, ...v }); return t; },
        createSampler: (d) => ({ ...d }),
        createShaderModule: () => ({}),
        createRenderPipeline: pipeline,
        createComputePipeline: (d) => { rec.computePipelines.push(d.label); return pipeline(d); },
        createBindGroup: (d) => { rec.bindGroups.push(d); return {}; },
        createCommandEncoder: () => ({}),
        queue: {
            writeBuffer: (buffer) => { rec.writes.set(buffer, (rec.writes.get(buffer) ?? 0) + 1); },
            submit() {},
        },
    };
    return { device, rec };
}

async function engineOnMock(width = 256, height = 128) {
    const mock = mockDevice();
    const engine = new NullGraph();
    const r = await engine.init(null, { device: mock.device, width, height });
    assert(r.success, `init failed: ${r.error}`);
    return { engine, mock };
}

// ---------------------------------------------------------------------------
// NG-12: two fixes in Hi-Z.
// ---------------------------------------------------------------------------

await check('R23 (NG-12): a resize removes the previous Hi-Z stages from the engine and compiles nothing; a first configure compiles two', async () => {
    const { engine, mock } = await engineOnMock();
    const depth = { label: 'depth A' };
    const vis = new VisibilitySystem(engine, { maxInstances: 64, hiZ: { depthSource: depth } });
    const hiZCompiles = () => mock.rec.computePipelines.filter(l => /^Hi-Z mip/.test(l));
    assert(hiZCompiles().length === 2, `the first configure compiled ${hiZCompiles().length} Hi-Z pipelines: ${hiZCompiles()}`);
    const stages = () => engine.computeStages.filter(s => /^Hi-Z mip/.test(s.name));
    const before = stages().length;
    assert(before >= 7, `a 256 × 128 pyramid has ${before} mip stages`);
    vis.resize(512, 256);
    vis.resize(64, 32);
    const after = stages();
    assert(hiZCompiles().length === 2, `the resizes compiled ${hiZCompiles().length - 2} more Hi-Z pipelines`);
    assert(after.length < before && after.every(s => s.name.startsWith('Hi-Z')), `${after.length} stages after the resizes`);
    assert(new Set(after.map(s => s.name)).size === after.length, `the engine holds stages of several configures: ${after.map(s => s.name)}`);
    vis.destroy();
    assert(stages().length === 0, `destroy() left ${stages().length} Hi-Z stages with the engine`);
});

await check('R24 (NG-12): resize(width, height, depthSource) rebuilds Hi-Z from the resized source and keeps it; the config is not touched', async () => {
    const { engine, mock } = await engineOnMock();
    const first = { label: 'depth A' }, resized = { label: 'depth B' };
    const config = { maxInstances: 64, hiZ: { depthSource: first, width: 256, height: 128 } };
    const vis = new VisibilitySystem(engine, config);
    // Each configure binds a new mip-0 group whose binding 0 is the depth source: the latest one is current.
    const mip0Source = () => mock.rec.bindGroups
        .filter(g => g.entries[0]?.resource === first || g.entries[0]?.resource === resized).at(-1)?.entries[0].resource;
    assert(mip0Source() === first, 'mip 0 does not read the first source');
    vis.resize(512, 256, resized);
    assert(mip0Source() === resized, 'mip 0 does not read the resized source');
    const mips512 = engine.computeStages.filter(s => /^Hi-Z mip/.test(s.name)).length;
    vis.resize(512, 256);
    assert(mip0Source() === resized, 'a later resize went back to the first source');
    assert(engine.computeStages.filter(s => /^Hi-Z mip/.test(s.name)).length === mips512, 'a later resize changed the pyramid\'s size');
    assert(config.hiZ.depthSource === first && config.hiZ.width === 256, 'resize() changed the caller\'s config');
    const plain = new VisibilitySystem(engine, { maxInstances: 64 });
    throws(() => plain.resize(64, 64, resized), /resize\(\) was given a depth source, and this system has no Hi-Z/, 'no Hi-Z');
    plain.resize(64, 64);
    vis.destroy();
    plain.destroy();
});

// ---------------------------------------------------------------------------
// NG-11: casters the caller draws (Phase 1), and receiver bindings at a binding base.
// ---------------------------------------------------------------------------

await check('R25 (NG-11): getCascade(k) gives the cascade\'s depth-only pass, camera and caster parameters, with no VisibilitySystem', async () => {
    const { engine, mock } = await engineOnMock();
    const shadows = new ShadowSystem(engine, { cascades: 2, resolution: 256, shadowDistance: 20 });
    const c0 = shadows.getCascade(0), c1 = shadows.getCascade(1);
    assert(c0.pass.depthStencilAttachment && c0.pass.colorAttachments.length === 0 && c0.pass.size?.[0] === 256, 'cascade 0\'s pass');
    assert(c0.camera.size === 432 && c1.camera.size === 432 && c0.camera !== c1.camera, 'cascade cameras');
    assert(c0.casterParams && c0.casterParams !== c1.casterParams, 'caster parameters');
    assert(shadows.getCascade(0).pass === c0.pass, 'a second call made another pass');
    // What a caller draws there: its own depth-only pipeline with depth bias, against the cascade's camera.
    const caster = `@group(0) @binding(0) var<uniform> camera: array<vec4f, 27>;
@group(0) @binding(1) var<storage, read> rows: array<vec4f>;
@vertex fn vs_main(@builtin(instance_index) i: u32) -> @builtin(position) vec4f { return camera[0] * rows[i].x; }`;
    const batch = engine.createBatch(c0.pass, { shaderCode: caster, strideFloats: 4, maxInstances: 4, depthOnly: true, depthBias: 2, depthBiasSlopeScale: 2, cameraBuffer: c0.camera });
    assert(c0.pass.batches.includes(batch), 'the caller\'s batch is not in the cascade pass');
    const camera = new Camera(60, 2, 0.1, 100);
    camera.updateView([0, 5, 10], [0, 0, 0]);
    shadows.update(camera);
    assert(mock.rec.writes.get(c0.camera) >= 1 && mock.rec.writes.get(c1.camera) >= 1, 'update() did not write the cascade cameras');
    const passes = shadows.getPasses();
    assert(passes.includes(c0.pass) && passes.includes(c1.pass), 'getPasses() does not list the cascade passes');
    throws(() => shadows.getCascade(2), /cascade 2 does not exist; this system has 2 \(0 … 1\)/, 'out of range');
    throws(() => shadows.getCascade(-1), /cascade -1 does not exist/, 'negative');
    const atlas = new ShadowSystem(engine, { atlasSize: 1024, maxTileSize: 512 });
    throws(() => atlas.getCascade(0), /getCascade\(\) is the Phase 1 path/, 'atlas');
    shadows.destroy();
    atlas.destroy();
});

await check('R28 (NG-11): getCascade(k) makes every cascade\'s pass, as registerCaster does: getPasses() lists all N, so a cascade no one draws into is still cleared', async () => {
    const { engine } = await engineOnMock();
    const shadows = new ShadowSystem(engine, { cascades: 3, resolution: 256, shadowDistance: 20 });
    const { pass } = shadows.getCascade(1);
    const camera = new Camera(60, 2, 0.1, 100);
    camera.updateView([0, 5, 10], [0, 0, 0]);
    shadows.update(camera);
    const passes = shadows.getPasses();
    // A layer whose pass never runs is never cleared: it reads depth 0, and its whole range is in shadow.
    assert(passes.length === 3 && [0, 1, 2].every(k => passes[k]?.kind === 'render'), `getPasses() holds ${passes.length} entries: ${[0, 1, 2].map(k => passes[k]?.name ?? 'none')}`);
    assert(passes[1] === pass && new Set(passes).size === 3, 'cascade 1\'s pass is not the one getCascade(1) gave, or a pass repeats');
    assert(passes.every(p => p.depthStencilAttachment?.depthLoadOp === 'clear'), 'a cascade pass does not clear its layer');
    shadows.destroy();
});

await check('R26 (NG-11): receiverEntries(bindingBase) are applyToBatch\'s entries at the base; the WGSL declares them there', async () => {
    const { engine, mock } = await engineOnMock();
    const shadows = new ShadowSystem(engine, { cascades: 2, resolution: 256 });
    const at0 = shadows.receiverEntries(), at4 = shadows.receiverEntries(4);
    // A buffer resource is a new { buffer } object on each call: the same binding holds the same buffer.
    const same = (a, b) => a === b || (a?.buffer !== undefined && a.buffer === b?.buffer);
    assert(JSON.stringify(at0.map(e => e.binding)) === '[0,1,2]' && JSON.stringify(at4.map(e => e.binding)) === '[4,5,6]', 'bindings');
    assert(at0.every((e, i) => same(e.resource, at4[i].resource)), 'resources differ by base');
    const batch = engine.createBatch(engine.createPass({ name: 'scene', isMainScreenPass: true }), {
        shaderCode: '@vertex fn vs_main() -> @builtin(position) vec4f { return vec4f(0.0); } @fragment fn fs_main() -> @location(0) vec4f { return vec4f(1.0); }',
        strideFloats: 4, maxInstances: 1,
    });
    shadows.applyToBatch(batch);
    const applied = mock.rec.bindGroups.at(-1).entries;
    assert(applied.length === 3 && applied.every((e, i) => e.binding === i && same(e.resource, at0[i].resource)), 'applyToBatch binds other entries');
    const atlas = new ShadowSystem(engine, { atlasSize: 1024, maxTileSize: 512 });
    assert(JSON.stringify(atlas.receiverEntries(2).map(e => e.binding)) === '[2,3,4,5,6]', 'atlas bindings');
    // The default base is the WGSL of 1.3.0, byte for byte; a base moves every binding.
    assert(buildShadowBindingsWGSL(3) === `
@group(3) @binding(0) var shadowMaps    : texture_depth_2d_array;
@group(3) @binding(1) var shadowSampler : sampler_comparison;
@group(3) @binding(2) var<uniform> shadow : ShadowData;
`, 'the default bindings changed');
    const code = `${SHADOW_STRUCTS_WGSL}${buildShadowBindingsWGSL(1, 4)}
@fragment fn fs_main() -> @location(0) vec4f {
    let d = textureSampleCompareLevel(shadowMaps, shadowSampler, vec2f(0.5), 0, 0.5);
    return vec4f(d * shadow.lightDir.x);
}`;
    const reflect = new WgslReflect(code);
    const bound = reflect.getBindGroups()[1].map((b, i) => b && `${i}:${b.name}`).filter(Boolean);
    assert(JSON.stringify(bound) === JSON.stringify(['4:shadowMaps', '5:shadowSampler', '6:shadow']), `group 1 holds ${JSON.stringify(bound)}`);
    assert(/@group\(2\) @binding\(7\) var<storage, read> shadowSlots/.test(buildAtlasBindingsWGSL(2, 3)), 'the atlas bindings at a base');
    shadows.destroy();
    atlas.destroy();
});

log(failures === 0 ? '\nAll visibility request tests passed.' : `\n${failures} test(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
