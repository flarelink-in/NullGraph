// null-graph/terrain/draw, NG-28 (docs/terrain-requests-design.md §2.1, §5): the material's own bindings and the
// colour batch, headless, on EH12's mock device (it records the pipelines compiled, the bind groups made and the
// buffers destroyed). The device half is EG7 (test/terrain-gpu/run.js). Each check was seen failing first.
//   TM1  with no bindings, the shaders, the pipelines' descriptors and the groups bound are 1.3.2's (M-I1, P-M5)
//   TM2  every refusal by name, before anything compiles or is allocated (M-I2, M-I4, M-I7, P-M4)
//   TM3  with bindings: emitted, kept in the layout, bound at their group from the colour pipeline, an empty group
//        below them, nothing in the casters, the caller's buffers never destroyed (M-I3 to M-I6)
//   TM4  draw.batch: the batch in the pass, removed by destroy() wherever the engine moved it (B-I1, P-B1)
//   TM5  the guide's material example (docs/api/terrain.md) type-checks against dist's declarations, bundles, and
//        binds its uniform at group 2 on the mock (as EH12 checks the guide's other example)
//
//   npm run test:terrain

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

globalThis.GPUBufferUsage = globalThis.GPUBufferUsage ?? {
    MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32,
    UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512,
};
globalThis.GPUTextureUsage = globalThis.GPUTextureUsage ?? {
    COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16,
};
globalThis.GPUShaderStage = globalThis.GPUShaderStage ?? { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
const { NullGraph } = await import('../dist/index.js');
const { TerrainDraw } = await import('../dist/terrain-draw.js');
const { SHADOW_STRUCTS_WGSL, SHADOW_SAMPLING_WGSL } = await import('../dist/shadows.js');
const { SHADOW_STRUCTS_WGSL_1_3_3, SHADOW_SAMPLING_WGSL_1_3_3 } = await import('./fixtures/shadow-receiver-1.3.3.mjs');

/**
 * NG-33 (1.3.4) changed the shadow receiver's chunks, which the terrain's receiver shader includes whole: sampleShadow
 * fades to lit before shadowDistance. This puts 1.3.3's chunks back, so that TM1 can hold the rest to 1.3.2's goldens.
 */
function as133(code) {
    assert.ok(code.includes(SHADOW_STRUCTS_WGSL) && code.includes(SHADOW_SAMPLING_WGSL), 'the receiver shader lacks the shadow chunks');
    return code.replace(SHADOW_STRUCTS_WGSL, () => SHADOW_STRUCTS_WGSL_1_3_3).replace(SHADOW_SAMPLING_WGSL, () => SHADOW_SAMPLING_WGSL_1_3_3);
}

/** The guide's recipe (docs/api/terrain.md). */
const recipe = {
    version: 1, cellSize: 1024, finestLevel: 5, tileQuads: 64, base: 20,
    layers: [{ kind: 'value', lattice: 512, octaves: 3, amplitude: 24, gain: 0.5, salt: 0x51a70001 }],
    materials: [{ slope: [0.9, 1], slopeBlend: 0.05, height: [-1000, 1000], heightBlend: 0 }],
};
const GAME = 'fn terrainColor(p: vec3f, n: vec3f, w: vec4f) -> vec3f { return vec3f(0.5) * terrainShadow(p) + n * 0.1; }';
const sha = s => createHash('sha256').update(s).digest('hex').slice(0, 16);

/** A device that records what the engine asks of it (EH12's mock, with the bind groups' layouts and destroyed buffers). */
function mockDevice(limits = {}) {
    const rec = { asyncPipelines: [], syncPipelines: 0, textures: 0, buffers: 0, bindGroups: [], destroyed: new Set() };
    const pipeline = d => ({ descriptor: d, getBindGroupLayout: group => ({ group, of: d.label }) });
    const device = {
        features: new Set(), adapterInfo: { vendor: 'mock' },
        limits: { maxTextureArrayLayers: 256, maxComputeWorkgroupsPerDimension: 65535, maxBindGroups: 4, ...limits },
        createBuffer: d => { rec.buffers++; const b = { ...d, getMappedRange: () => new ArrayBuffer(d.size), unmap() {}, destroy() { rec.destroyed.add(b); } }; return b; },
        createTexture: d => { rec.textures++; const t = { ...d, createView: () => ({ texture: t }), destroy() {} }; return t; },
        createSampler: () => ({}),
        createShaderModule: d => ({ code: d.code, label: d.label }),
        createRenderPipeline: d => { rec.syncPipelines++; return pipeline(d); },
        createRenderPipelineAsync: d => { rec.asyncPipelines.push(d); return Promise.resolve(pipeline(d)); },
        createComputePipeline: d => pipeline(d),
        createComputePipelineAsync: d => Promise.resolve(pipeline(d)),
        createBindGroup: d => { rec.bindGroups.push(d); return { descriptor: d }; },
        pushErrorScope() {}, popErrorScope: () => Promise.resolve(null),
        createCommandEncoder: () => ({
            beginRenderPass: () => ({ setPipeline() {}, setBindGroup() {}, setViewport() {}, setScissorRect() {}, setVertexBuffer() {}, setIndexBuffer() {}, draw() {}, drawIndexed() {}, drawIndexedIndirect() {}, end() {} }),
            beginComputePass: () => ({ setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, dispatchWorkgroupsIndirect() {}, end() {} }),
            finish: () => ({}),
        }),
        queue: { writeBuffer() {}, writeTexture() {}, submit() {} },
        destroy() {},
    };
    return { device, rec };
}

async function setup(limits) {
    const mock = mockDevice(limits), engine = new NullGraph(), log = console.log;
    console.log = (...a) => { if (!/^NullGraph: (Using GPU|Adopted)/.test(String(a[0]))) log(...a); };
    let res;
    try { res = await engine.init(null, { device: mock.device, width: 64, height: 32 }); } finally { console.log = log; }
    assert.ok(res.success, `init on the mock failed: ${res.error}`);
    const target = () => engine.createPass({ name: 'scene', isMainScreenPass: false, colorAttachments: [{ view: {}, loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment: { view: {}, depthLoadOp: 'clear', depthStoreOp: 'store' } });
    const pass = target(), cascades = [target(), target()];
    /** Enough of a Phase 1 ShadowSystem for the draw: two cascades, and the receiver's three entries from a base. */
    const shadows = {
        isAtlas: false,
        receiverEntries: base => [0, 1, 2].map(i => ({ binding: base + i, resource: { shadow: i } })),
        getCascade: k => { if (k > 1) throw new Error(`ShadowSystem: cascade ${k} does not exist`); return { pass: cascades[k], camera: mock.device.createBuffer({ size: 256 }) }; },
    };
    return { mock, engine, pass, shadows };
}

/** What create (and casters) asked of the device: each pipeline's shader and descriptor, and the groups bound. */
async function record(options, cast = false, undo = code => code) {
    const { mock, engine, pass, shadows } = await setup();
    const p0 = mock.rec.asyncPipelines.length, g0 = mock.rec.bindGroups.length;
    const draw = await TerrainDraw.create(engine, pass, { recipe, ...options, ...(options.shadows ? { shadows } : {}) });
    if (cast) await draw.casters(shadows);
    const pipelines = mock.rec.asyncPipelines.slice(p0).map(d => ({
        shader: sha(undo(d.vertex.module.code)),
        descriptor: sha(JSON.stringify(d, (k, v) => (k === 'module' ? sha(undo(v.code)) : v))),
    }));
    const groups = mock.rec.bindGroups.slice(g0).map(b => `${b.layout.of}:${b.layout.group}:${b.entries.length}`);
    draw.destroy();
    return { pipelines, groups };
}

// Recorded from 1.3.2's dist (94a27dc) before NG-28's change, by this test's first run. Never updated: M-I1. The receiver is
// compared with 1.3.3's shadow chunks put back (as133), since NG-33 changed them in 1.3.4.
const GOLDENS = {
    default: { pipelines: [{ shader: '7b4872a26c56915a', descriptor: 'a714cdd7ed71e0cb' }], groups: ['terrain:0:2', 'terrain:1:3'] },
    game: { pipelines: [{ shader: '522112c5ec69e7dc', descriptor: '3d03cd15de225771' }], groups: ['terrain:0:2', 'terrain:1:3'] },
    receiver: { pipelines: [{ shader: 'c6b662f9c0a7ea7e', descriptor: '76a030e86f8122d8' }], groups: ['terrain:0:2', 'terrain:1:6'] },
    positions: { pipelines: [{ shader: '1afddfb6af7d3f78', descriptor: '792b2f457a284873' }], groups: ['terrain (positions):0:2', 'terrain (positions):1:3'] },
    casters: {
        pipelines: [{ shader: '7b4872a26c56915a', descriptor: 'a714cdd7ed71e0cb' }, { shader: '974d92d779a76f01', descriptor: 'dc68a376810147ba' }],
        groups: ['terrain:0:2', 'terrain:1:3', 'terrain caster:0:2', 'terrain caster:1:2', 'terrain caster:0:2', 'terrain caster:1:2'],
    },
};

test('TM1: with no bindings, the shaders, the pipelines and the groups bound are 1.3.2\'s, byte for byte', async () => {
    const actual = {
        default: await record({}),
        game: await record({ material: { wgsl: GAME } }),
        // 1.3.2's with 1.3.3's shadow chunks put back: NG-33's fade is the only change (as133)
        receiver: await record({ material: { wgsl: GAME }, shadows: true }, false, as133),
        positions: await record({ debug: 'position', targetFormat: 'rgba32float' }),
        casters: await record({}, true),
        // the material's new fields, left empty, change nothing either
        empty: await record({ material: { wgsl: GAME, bindings: '', group: 3 } }),
    };
    assert.deepEqual(actual, { ...GOLDENS, empty: GOLDENS.game }, JSON.stringify(actual));
});

// A uniform, a storage buffer (its attributes the other way round), a texture and a sampler at group g; comments that
// mention other groups and an old declaration, which are ignored
const BINDINGS = (g = 2) => `struct Tint { colour: vec3f, k: f32 };
@group(${g}) @binding(0) var<uniform> tint: Tint;
@binding(1) @group(${g}) var<storage, read> extra: array<f32>;
@group(${g}) @binding(2) var tex: texture_2d<f32>;
@group(${g})
@binding(3) var samp: sampler;
// @group(${g}) @binding(9) var<uniform> gone: Tint;   (an old declaration; and @group(1) is the draw's)
/* @group(0) */`;
const USES = (g = 2) => `@group(${g}) @binding(4) var<uniform> more: vec4f;
fn terrainColor(p: vec3f, n: vec3f, w: vec4f) -> vec3f { return tint.colour * terrainShadow(p); }`;

async function refused(options, limits) {
    const { mock, engine, pass } = await setup(limits);
    const before = [mock.rec.asyncPipelines.length, mock.rec.syncPipelines, mock.rec.textures, mock.rec.buffers, pass.batches.length];
    let message = 'not refused';
    try { (await TerrainDraw.create(engine, pass, { recipe, ...options })).destroy(); } catch (e) { message = `${e.constructor.name}: ${e.message}`; }
    const after = [mock.rec.asyncPipelines.length, mock.rec.syncPipelines, mock.rec.textures, mock.rec.buffers, pass.batches.length];
    if (message !== 'not refused') assert.deepEqual(after, before, `${message}: something was compiled or allocated before the refusal`);
    return message;
}

test('TM2: every refusal of the material\'s group, declarations and entries, by name, before anything compiles or is allocated', async () => {
    const entries = n => n.map(b => ({ binding: b, resource: { buffer: {} } }));
    const five = entries([0, 1, 2, 3, 4]);
    const range = /^RangeError: TerrainDraw: material\.group (\S+) must be a whole number from 2 to (\d+) \(device\.limits\.maxBindGroups − 1\): groups 0 and 1 are the draw's\.$/;
    for (const [group, top, limits] of [[0, 3], [1, 3], [2.5, 3], [4, 3], [-2, 3], [8, 7, { maxBindGroups: 8 }]]) {
        const m = await refused({ material: { wgsl: USES(group), bindings: BINDINGS(group), entries: five, group } }, limits);
        assert.match(m, range, `group ${group}`);
        assert.equal(m.match(range)[1], String(group)); assert.equal(m.match(range)[2], String(top));
    }
    // a declaration at another group, in bindings or in wgsl
    assert.equal(await refused({ material: { wgsl: USES(2), bindings: BINDINGS(1), entries: five } }),
        'RangeError: TerrainDraw: material declares @group(1); its bindings must be at group 2 (material.group).');
    assert.equal(await refused({ material: { wgsl: USES(0), bindings: BINDINGS(2), entries: five } }),
        'RangeError: TerrainDraw: material declares @group(0); its bindings must be at group 2 (material.group).');
    assert.equal(await refused({ material: { wgsl: USES(3), bindings: BINDINGS(3), entries: five } }),
        'RangeError: TerrainDraw: material declares @group(3); its bindings must be at group 2 (material.group).');
    // a declaration without bindings: the 1.3.2 form that could never draw
    assert.equal(await refused({ material: { wgsl: `@group(1) @binding(7) var<uniform> u: vec4f;\n${GAME}` } }),
        'RangeError: TerrainDraw: material declares @group(1); its bindings must be at group 2 (material.group).');
    assert.equal(await refused({ material: { wgsl: GAME, bindings: '@group(G) @binding(0) var<uniform> u: vec4f;', entries: entries([0]) } }),
        'RangeError: TerrainDraw: material declares @group(G); its bindings must be at group 2 (material.group).');
    // declarations and entries
    assert.equal(await refused({ material: { wgsl: USES(), bindings: BINDINGS() } }),
        'RangeError: TerrainDraw: material declares bindings 0, 1, 2, 3, 4 at group 2 but gives no entries.');
    assert.equal(await refused({ material: { wgsl: GAME, bindings: 'struct Unused { x: f32 };', entries: entries([0]) } }),
        'RangeError: TerrainDraw: material gives entries but declares no binding at group 2.');
    assert.equal(await refused({ material: { wgsl: USES(), bindings: BINDINGS(), entries: entries([0, 1, 2, 4]) } }),
        'RangeError: TerrainDraw: material.entries bind 0, 1, 2, 4; its declarations at group 2 are 0, 1, 2, 3, 4.');
    assert.equal(await refused({ material: { wgsl: USES(), bindings: BINDINGS(), entries: entries([0, 0, 1, 2, 3, 4]) } }),
        'RangeError: TerrainDraw: material.entries bind 0, 0, 1, 2, 3, 4; its declarations at group 2 are 0, 1, 2, 3, 4.');
    assert.equal(await refused({ material: { wgsl: USES(), bindings: BINDINGS(), entries: {} } }),
        'RangeError: TerrainDraw: material.entries must be an array of GPUBindGroupEntry.');
    // the signature check still comes first, as in 1.3.2
    assert.match(await refused({ material: { wgsl: 'fn shade() -> vec3f { return vec3f(1.0); }', bindings: BINDINGS(1) } }), /does not define fn terrainColor/);
});

/** The colour shader's fs_main. */
const fsMain = code => code.slice(code.indexOf('@fragment fn fs_main'));
const KEEP = 'if (false) { _ = &tint; _ = &extra; _ = tex; _ = samp; _ = &more; }';

test('TM3: bindings are emitted before the material, kept in the layout, bound once at their group with the caller\'s entries; the casters are 1.3.2\'s; the caller\'s buffers stay the caller\'s', async () => {
    for (const [group, limits] of [[2], [3], [7, { maxBindGroups: 8 }]]) {
        const { mock, engine, pass, shadows } = await setup(limits);
        const buffers = [0, 1, 4].map(() => mock.device.createBuffer({ size: 64, usage: 0 }));
        const entries = [{ binding: 0, resource: { buffer: buffers[0] } }, { binding: 1, resource: { buffer: buffers[1] } },
            { binding: 2, resource: { texture: true } }, { binding: 3, resource: { sampler: true } }, { binding: 4, resource: { buffer: buffers[2] } }];
        const p0 = mock.rec.asyncPipelines.length, g0 = mock.rec.bindGroups.length;
        const draw = await TerrainDraw.create(engine, pass, { recipe, shadows, material: { wgsl: USES(group), bindings: BINDINGS(group), entries, group } });
        await draw.casters(shadows);
        const [colour, caster] = mock.rec.asyncPipelines.slice(p0).map(d => d.vertex.module.code);
        // emitted as they are, before the material's own WGSL
        const at = colour.indexOf(BINDINGS(group));
        assert.ok(at > 0 && at < colour.indexOf(USES(group)), `group ${group}: the bindings are not emitted before the material`);
        // one reference to each declaration in fs_main, in a branch that never runs: & for buffers, none for handles
        const fs = fsMain(colour);
        assert.ok(fs.includes(KEEP), `group ${group}: fs_main is ${fs}`);
        assert.ok(!/\bgone\b/.test(fs), 'a commented-out declaration is referenced');
        assert.ok(fs.includes('_ = terrainShadow(i.p)'), 'the receiver\'s reference is gone');
        // the casters run 1.3.2's shader: no material, no bindings
        assert.equal(sha(caster), GOLDENS.casters.pipelines[1].shader, `group ${group}: the caster shader changed`);
        // bound once at the group, from the colour pipeline's layout, with the caller's entries; empty groups below it
        const groups = mock.rec.bindGroups.slice(g0);
        const own = groups.filter(b => b.layout.of === 'terrain').map(b => `${b.layout.group}:${b.entries.length}`);
        const empties = Array.from({ length: group - 2 }, (_, k) => `${k + 2}:0`);
        assert.deepEqual(own, ['0:2', '1:6', ...empties, `${group}:5`], `group ${group}: the colour batch's groups`);
        const mine = groups.find(b => b.layout.of === 'terrain' && b.layout.group === group);
        assert.ok(mine.entries.every((e, k) => e === entries[k]), 'the entries were copied, not passed');
        assert.equal(draw.batch.customBindGroups[group].descriptor, mine, 'the batch does not hold the group');
        for (const b of groups.filter(b => b.layout.of === 'terrain caster')) assert.ok(b.layout.group <= 1, `a caster bound group ${b.layout.group}`);
        // destroy() destroys none of the caller's buffers
        draw.destroy();
        assert.ok(buffers.every(b => !mock.rec.destroyed.has(b)), `group ${group}: destroy() destroyed a caller's buffer`);
    }
    // the positions variant keeps them too, with no receiver
    const { mock, engine, pass } = await setup();
    const p0 = mock.rec.asyncPipelines.length;
    const pos = await TerrainDraw.create(engine, pass, { recipe, debug: 'position', targetFormat: 'rgba32float',
        material: { wgsl: USES(), bindings: BINDINGS(), entries: [0, 1, 2, 3, 4].map(binding => ({ binding, resource: {} })) } });
    const fs = fsMain(mock.rec.asyncPipelines[p0].vertex.module.code);
    assert.ok(fs.includes(KEEP) && fs.includes('return vec4f(i.p, 1.0);'), fs);
    assert.ok(pos.batch.customBindGroups[2], 'the positions variant did not bind group 2');
    pos.destroy();
});

test('TM4: draw.batch is the batch create added to the pass; an engine may move it, and destroy() still removes it', async () => {
    const { engine, pass } = await setup();
    const a = await TerrainDraw.create(engine, pass, { recipe }), b = await TerrainDraw.create(engine, pass, { recipe });
    assert.ok(a.batch && b.batch && a.batch !== b.batch, 'draw.batch is missing');
    assert.deepEqual(pass.batches, [a.batch, b.batch], 'draw.batch is not the batch create added');
    pass.batches.reverse();                                    // an engine orders its batches
    a.destroy();
    assert.deepEqual(pass.batches, [b.batch], 'destroy() did not remove a moved batch');
    b.destroy();
    assert.deepEqual(pass.batches, []);
    // read-only in the declarations
    const dts = readFileSync(new URL('../dist/extras/terrain/draw/draw.d.ts', import.meta.url), 'utf8');
    assert.match(dts, /^\s*readonly batch: RenderBatch;/m, 'draw.batch is not declared readonly');
});

test('TM5: the guide\'s material example type-checks against dist\'s types, bundles, and binds its uniform at group 2 on the mock', async () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..');
    const guide = readFileSync(join(root, 'docs/api/terrain.md'), 'utf8');
    const blocks = [...guide.matchAll(/```ts\r?\n([\s\S]*?)```/g)].map(m => m[1]).filter(s => s.includes('bindings:') && s.includes('TerrainDraw.create'));
    assert.equal(blocks.length, 1, `the guide holds ${blocks.length} material examples`);
    const source = `import type { NullGraph, RenderPassNode } from 'null-graph';
import type { TerrainRecipe } from 'null-graph/terrain';
import { TerrainDraw } from 'null-graph/terrain/draw';
export async function example(engine: NullGraph, pass: RenderPassNode, recipe: TerrainRecipe) {
${blocks[0]}
    return { draw, sky };
}
`;
    const dir = mkdtempSync(join(root, 'test/.terrain-material-'));
    try {
        writeFileSync(join(dir, 'example.ts'), source);
        writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: {
            target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', strict: true,
            noEmit: true, skipLibCheck: true, types: ['@webgpu/types'], lib: ['ES2022', 'DOM', 'DOM.Iterable'],
        }, files: ['example.ts'] }));
        try { execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--project', join(dir, 'tsconfig.json')], { cwd: root, stdio: 'pipe' }); }
        catch (error) { throw new Error(`the example does not type-check:\n${error.stdout}\n${error.stderr}`); }
        const output = await build({ stdin: { contents: source, loader: 'ts', resolveDir: root }, bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent' });
        writeFileSync(join(dir, 'example.mjs'), output.outputFiles[0].text);
        const { example } = await import(pathToFileURL(join(dir, 'example.mjs')).href);
        const { mock, engine, pass } = await setup();
        const p0 = mock.rec.asyncPipelines.length;
        const { draw, sky } = await example(engine, pass, recipe);
        const fs = fsMain(mock.rec.asyncPipelines[p0].vertex.module.code);
        assert.ok(fs.includes('if (false) { _ = &sky; }'), fs);
        assert.equal(draw.batch.customBindGroups[2].descriptor.entries[0].resource.buffer, sky, 'the example\'s uniform is not bound at group 2');
        draw.destroy();
        assert.ok(!mock.rec.destroyed.has(sky), 'destroy() destroyed the example\'s uniform');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
