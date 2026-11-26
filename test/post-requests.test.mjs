// 1.3.1, phase R2: the post half of the engine requests (docs/axion-requests-design.md §5).
//
// A real NullGraph and real PostChains over a mock device that RECORDS every pipeline it compiles, sync and
// async, and every texture it destroys. The questions: does a recompile keep the effects' values, where does
// each field live in the arena, how many pipelines does a resize compile, what does an asynchronous compile
// leave on screen when a pass fails. The device half is RG7–RG8 in test/core-gpu/run.js.
//   npm run build:lib && node test/post-requests.test.mjs

import { build } from 'esbuild';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

globalThis.GPUBufferUsage = globalThis.GPUBufferUsage ?? {
    MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32,
    UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512,
};
globalThis.GPUTextureUsage = globalThis.GPUTextureUsage ?? {
    COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16,
};

const { NullGraph } = await import('../dist/index.js');
const post = await import('../dist/post.js');
const { PostChain, Tonemap, Vignette, Bloom, SSAO, CustomEffect, GodRays, LensFlare, layoutFields } = post;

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
    return error;
}

const BROKEN = 'BROKEN';

/** A device that records compiles and texture destroys; a module holding BROKEN fails, as in core-requests. */
function mockDevice() {
    const rec = { sync: 0, async: 0, textures: 0, texturesDestroyed: 0 };
    const scopes = [];
    const pipeline = (d) => ({ label: d.label, getBindGroupLayout: (group) => ({ group }) });
    const pass = {
        setPipeline() {}, setBindGroup() {}, setViewport() {}, setScissorRect() {}, setVertexBuffer() {}, setIndexBuffer() {},
        drawIndexed() {}, draw() {}, drawIndexedIndirect() {}, end() {},
    };
    const device = {
        features: new Set(), adapterInfo: { vendor: 'mock' },
        createBuffer: (d) => ({ ...d, getMappedRange: () => new ArrayBuffer(d.size), unmap() {}, destroy() {} }),
        createTexture: (d) => { rec.textures++; const t = { ...d, createView: () => ({ texture: t }), destroy() { rec.texturesDestroyed++; } }; return t; },
        createSampler: () => ({}),
        createShaderModule: (d) => {
            if (String(d.code).includes(BROKEN) && scopes.length) scopes.at(-1).push({ message: `error in ${d.label}: unresolved value 'BROKEN'` });
            return { code: d.code };
        },
        createRenderPipeline: (d) => { rec.sync++; return pipeline(d); },
        createRenderPipelineAsync: (d) => {
            rec.async++;
            return String(d.vertex.module.code).includes(BROKEN) ? Promise.reject(new Error('the module is invalid')) : Promise.resolve(pipeline(d));
        },
        createComputePipeline: (d) => pipeline(d),
        createComputePipelineAsync: (d) => Promise.resolve(pipeline(d)),
        createBindGroup: () => ({}),
        pushErrorScope: () => { scopes.push([]); },
        popErrorScope: () => Promise.resolve(scopes.pop()?.[0] ?? null),
        createCommandEncoder: () => ({ beginRenderPass: () => pass, beginComputePass: () => pass, finish: () => ({}) }),
        queue: { writeBuffer() {}, writeTexture() {}, submit() {} },
        destroy() {},
    };
    return { device, rec };
}

async function engineOnMock(width = 64, height = 32) {
    const mock = mockDevice();
    const engine = new NullGraph();
    const res = await engine.init(null, { device: mock.device, width, height });
    assert(res.success, `init failed: ${res.error}`);
    return { engine, mock };
}

const u32 = (f32) => new Uint32Array(f32.buffer, f32.byteOffset, f32.length);

// ---------------------------------------------------------------------------
// The fix: a recompile keeps the effects' values.
// ---------------------------------------------------------------------------

await check('R14 (fix): a recompile, a setChain with the same effects and a move to another chain keep every value, bit for bit', async () => {
    const { engine } = await engineOnMock();
    const tonemap = new Tonemap({ exposure: 1.5 });
    const vignette = new Vignette({ intensity: 0.4 });
    const ssao = new SSAO({ samples: 12 });
    const chain = new PostChain(engine, { gbuffer: { depth: 'depth24plus' } });
    chain.setChain([vignette, ssao, tonemap]);
    assert(tonemap.exposure === 1.5 && ssao.samples === 12, `after the first compile: exposure ${tonemap.exposure}, samples ${ssao.samples}`);
    chain.compile();
    assert(tonemap.exposure === 1.5, `after compile(): exposure ${tonemap.exposure}`);
    assert(ssao.samples === 12, `after compile(): the u32 samples is ${ssao.samples}`);
    vignette.intensity = 0.25;
    chain.setChain([tonemap, vignette]);
    assert(tonemap.exposure === 1.5 && Math.abs(vignette.intensity - 0.25) < 1e-7, `after setChain: exposure ${tonemap.exposure}, intensity ${vignette.intensity}`);
    vignette.enabled = false;
    chain.compile();
    vignette.enabled = true;
    chain.compile();
    assert(Math.abs(vignette.intensity - 0.25) < 1e-7, `a disabled-then-enabled effect lost its value: ${vignette.intensity}`);
    const other = new PostChain(engine);
    other.setChain([tonemap]);
    assert(tonemap.exposure === 1.5, `moved to another chain: exposure ${tonemap.exposure}`);
    chain.destroy();
    other.destroy();
});

await check('R14 (fix): a recompile after adoption carries what the array\'s owner wrote; adoption itself never stomps it', async () => {
    const { engine } = await engineOnMock();
    const tonemap = new Tonemap({ exposure: 1.5 });
    const chain = new PostChain(engine);
    chain.setChain([tonemap]);
    const at = chain.describeLayout().Tonemap.layout.find(f => f.name === 'exposure').offsetFloats;
    const data = new Float32Array(chain.paramFloatCount);
    chain.setRawParams(data);
    assert(tonemap.exposure === 0, `adoption without seed should leave the owner's zeros, read ${tonemap.exposure}`);
    data[at] = 2.5;
    assert(tonemap.exposure === 2.5, `the effect does not read the adopted array: ${tonemap.exposure}`);
    chain.compile();
    assert(tonemap.exposure === 2.5, `a recompile after adoption read ${tonemap.exposure}, not the owner's 2.5`);
    chain.destroy();
});

// ---------------------------------------------------------------------------
// NG-4: parameters a worker can own.
// ---------------------------------------------------------------------------

await check('R15 (NG-4): describeLayout gives each field\'s name, type and offset from the arena\'s start, in chain order', async () => {
    const { engine } = await engineOnMock();
    const chain = new PostChain(engine);
    const v1 = new Vignette(), v2 = new Vignette(), tonemap = new Tonemap();
    chain.setChain([v1, tonemap, v2]);
    const layout = chain.describeLayout();
    assert(JSON.stringify(Object.keys(layout)) === JSON.stringify(['Vignette', 'Tonemap', 'Vignette#2']), `keys ${Object.keys(layout)}`);
    assert(layout.Vignette.index === 0 && layout.Tonemap.index === 1 && layout['Vignette#2'].index === 2, 'indices');
    for (const [name, effect] of [['Vignette', v1], ['Tonemap', tonemap], ['Vignette#2', v2]]) {
        const entry = layout[name];
        const fields = layoutFields(effect.schema);
        assert(JSON.stringify(entry.fields) === JSON.stringify(effect.schema.map(f => f.name)), `${name}: fields`);
        entry.layout.forEach((f, i) => {
            assert(f.name === effect.schema[i].name && f.type === effect.schema[i].type, `${name}.${f.name}: name or type`);
            assert(f.offsetFloats === entry.offsetFloats + fields.byteOffsets[i] / 4, `${name}.${f.name}: offset ${f.offsetFloats}`);
        });
    }
    // The offsets are where the effects read: a value written there through an adopted array reads back.
    const data = new Float32Array(chain.paramFloatCount);
    chain.setRawParams(data);
    data[layout['Vignette#2'].layout.find(f => f.name === 'intensity').offsetFloats] = 0.75;
    data[layout.Tonemap.layout.find(f => f.name === 'exposure').offsetFloats] = 3;
    assert(v2.intensity === 0.75 && v1.intensity === 0 && tonemap.exposure === 3, `read back ${v2.intensity}, ${v1.intensity}, ${tonemap.exposure}`);
    chain.destroy();
});

await check('R15 (NG-4): paramsSnapshot copies the current values; setRawParams seeds an adopted array from them; schema is public', async () => {
    const { engine } = await engineOnMock();
    const tonemap = new Tonemap({ exposure: 1.5 });
    const ssao = new SSAO({ samples: 12 });
    const chain = new PostChain(engine, { gbuffer: { depth: 'depth24plus' } });
    chain.setChain([ssao, tonemap]);
    const layout = chain.describeLayout();
    const exposureAt = layout.Tonemap.layout.find(f => f.name === 'exposure').offsetFloats;
    const samplesAt = layout.SSAO.layout.find(f => f.name === 'samples').offsetFloats;
    const snapshot = chain.paramsSnapshot();
    assert(snapshot.length === chain.paramFloatCount && snapshot[exposureAt] === 1.5 && u32(snapshot)[samplesAt] === 12, 'snapshot values');
    snapshot[exposureAt] = 9;
    assert(tonemap.exposure === 1.5, 'the snapshot is the arena itself, not a copy');
    const data = new Float32Array(chain.paramFloatCount);
    chain.setRawParams(data, { seed: true });
    assert(data[exposureAt] === 1.5 && u32(data)[samplesAt] === 12, `seeded ${data[exposureAt]}, ${u32(data)[samplesAt]}`);
    assert(tonemap.exposure === 1.5 && ssao.samples === 12, 'the effects do not read the seeded array');
    data[exposureAt] = 2;
    assert(tonemap.exposure === 2, 'the seeded array was copied, not adopted');
    assert(Array.isArray(tonemap.schema) && tonemap.schema.some(f => f.name === 'exposure'), 'schema is not readable');
    chain.destroy();
});

// ---------------------------------------------------------------------------
// NG-5: a pipeline cache in the chain.
// ---------------------------------------------------------------------------

await check('R16 (NG-5): a recompile, and resizes that change Bloom\'s pass count, compile only pipelines the chain has not seen', async () => {
    const { engine, mock } = await engineOnMock(64, 32);
    const chain = new PostChain(engine);
    chain.setChain([new Bloom(), new Tonemap()]);
    const first = mock.rec.sync;
    const passes = chain.getPassSequence().length;
    assert(first >= 3 && first <= passes + 1, `the first compile made ${first} pipelines for ${passes} passes and the blit`);
    chain.compile();
    assert(mock.rec.sync === first, `a recompile compiled ${mock.rec.sync - first} pipelines`);
    chain.resize(8, 8);
    const small = chain.getPassSequence().length;
    assert(small < passes, `the resize did not change Bloom's pass count (${passes} -> ${small})`);
    assert(mock.rec.sync === first, `a resize to fewer passes compiled ${mock.rec.sync - first} pipelines`);
    chain.resize(64, 32);
    assert(chain.getPassSequence().length === passes && mock.rec.sync === first, `the resize back compiled ${mock.rec.sync - first} pipelines`);
    chain.destroy();
    // A destroyed chain keeps nothing: a new chain compiles again.
    const again = new PostChain(engine);
    again.setChain([new Tonemap()]);
    assert(mock.rec.sync > first, 'a new chain compiled nothing');
    again.destroy();
});

// ---------------------------------------------------------------------------
// NG-3: an asynchronous compile.
// ---------------------------------------------------------------------------

const broken = (name) => new CustomEffect({ name, code: `fn effect(uv: vec2f) -> vec4f { return ${BROKEN}; }` });

await check('R17 (NG-3): setChainAsync compiles every pipeline before anything changes, and the install compiles nothing', async () => {
    const { engine, mock } = await engineOnMock();
    const chain = new PostChain(engine);
    const effects = [new Bloom(), new Vignette(), new Tonemap({ exposure: 1.25 })];
    const engineTextures = mock.rec.textures;   // the engine's own screen and depth targets
    const pending = chain.setChainAsync(effects);
    assert(mock.rec.textures === engineTextures, `${mock.rec.textures - engineTextures} textures were made before the compile finished`);
    await pending;
    assert(mock.rec.textures > engineTextures, 'the installed chain made no targets');
    assert(mock.rec.async >= 3 && mock.rec.sync === 0, `${mock.rec.async} async and ${mock.rec.sync} sync compiles`);
    assert(chain.getPassSequence().length >= 3 && effects[2].exposure === 1.25, 'the chain was not installed');
    // A second chain of the same effects and size compiles nothing at all.
    const before = mock.rec.async;
    await chain.compileAsync();
    assert(mock.rec.async === before && mock.rec.sync === 0, `compileAsync of an unchanged chain compiled ${mock.rec.async - before}`);
    chain.destroy();
});

await check('R17 (NG-3): a pass that does not compile rejects naming every failing pass; the chain on screen is untouched', async () => {
    const { engine, mock } = await engineOnMock();
    const chain = new PostChain(engine);
    const tonemap = new Tonemap({ exposure: 1.5 });
    chain.setChain([new Vignette(), tonemap]);
    const sequence = chain.getPassSequence().slice();
    const layout = JSON.stringify(chain.describeLayout());
    const destroyed = mock.rec.texturesDestroyed;
    let error = null;
    try { await chain.setChainAsync([broken('Ink'), new Bloom(), broken('Smudge'), tonemap]); } catch (e) { error = e; }
    assert(error instanceof post.PostChainCompileError && error.name === 'PostChainCompileError', `rejected with ${error?.name}: ${error?.message}`);
    const named = error.failures.map(f => `${f.effect}/${f.pass}`);
    assert(JSON.stringify(named) === JSON.stringify(['Ink/Ink', 'Smudge/Smudge']), `failures ${JSON.stringify(named)}`);
    assert(error.failures.every(f => /unresolved value 'BROKEN'/.test(f.message)), `messages ${error.failures.map(f => f.message)}`);
    assert(/2 pass\(es\) did not compile: "Ink" \(pass "Ink"\)/.test(error.message), `message "${error.message}"`);
    assert(JSON.stringify(chain.getPassSequence()) === JSON.stringify(sequence) && chain.getPassSequence().every((n, i) => n === sequence[i]), 'the sequence on screen changed');
    assert(JSON.stringify(chain.describeLayout()) === layout && tonemap.exposure === 1.5, 'the arena on screen changed');
    assert(mock.rec.texturesDestroyed === destroyed, 'the pool on screen was reset');
    chain.destroy();
});

await check('R17 (NG-3): a later setChain or destroy supersedes a pending asynchronous compile, which installs nothing', async () => {
    const { engine } = await engineOnMock();
    const chain = new PostChain(engine);
    const vignette = new Vignette();
    const pending = chain.setChainAsync([new Bloom(), new Tonemap()]);
    chain.setChain([vignette]);
    let error = null;
    try { await pending; } catch (e) { error = e; }
    assert(error && /superseded/.test(error.message), `the superseded compile ${error ? `rejected "${error.message}"` : 'resolved'}`);
    assert(Object.keys(chain.describeLayout()).join() === 'Vignette', `installed ${Object.keys(chain.describeLayout())}`);
    const late = chain.compileAsync();
    chain.destroy();
    error = null;
    try { await late; } catch (e) { error = e; }
    assert(error && /superseded/.test(error.message), 'destroy() did not supersede a pending compile');
    let thrown = null;
    try { chain.getPassSequence(); } catch (e) { thrown = e; }
    assert(thrown, 'a destroyed chain was compiled again');
});

// ---------------------------------------------------------------------------
// NG-17: null-graph/post/layout.
// ---------------------------------------------------------------------------

await check('R18 (NG-17): null-graph/post/layout carries layoutFields alone, and lays out as null-graph/post does', async () => {
    const root = fileURLToPath(new URL('../', import.meta.url));
    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    const entry = manifest.exports['./post/layout'];
    assert(entry && existsSync(join(root, entry.import)) && existsSync(join(root, entry.types)), `the export is ${JSON.stringify(entry)}`);
    const bundle = async (from) => (await build({
        stdin: { contents: `export { layoutFields } from '${join(root, from).replaceAll('\\', '/')}';`, loader: 'js', resolveDir: root },
        bundle: true, minify: true, format: 'esm', platform: 'browser', external: ['gl-matrix', 'null-graph'], write: false, logLevel: 'silent',
    })).outputFiles[0].text;
    const alone = await bundle(entry.import), whole = await bundle('dist/post.js');
    log(`        post/layout: layoutFields ${alone.length} B min, from null-graph/post ${whole.length} B min`);
    assert(alone.length < 1500 && alone.length * 3 < whole.length, `layoutFields alone is ${alone.length} B (null-graph/post: ${whole.length} B)`);
    for (const mark of ['PostChain', 'Tonemap', 'fn effect']) assert(!alone.includes(mark), `the layout entry carries '${mark}'`);
    const { layoutFields: lone } = await import('../dist/post-layout.js');
    const schema = new Tonemap().schema.concat([{ name: 'tint', type: 'vec3f', default: [1, 1, 1] }]);
    assert(JSON.stringify(lone(schema, 'P')) === JSON.stringify(layoutFields(schema, 'P')), 'the two entries lay out differently');
});

// ---------------------------------------------------------------------------
// NG-23: options compiled into the WGSL are refused, not clamped.
// ---------------------------------------------------------------------------

await check('R19 (NG-23): GodRays samples and LensFlare ghosts outside their range, or not integers, are refused', async () => {
    for (const samples of [7, 65, 100, 32.5]) {
        throws(() => new GodRays({ samples }), new RegExp(`GodRays: samples ${samples} must be an integer from 8 to 64`), `samples ${samples}`);
    }
    for (const samples of [8, 32, 64, undefined]) new GodRays({ samples });
    for (const ghosts of [0, 9, 2.5]) {
        throws(() => new LensFlare({ ghosts }), new RegExp(`LensFlare: ghosts ${ghosts} must be an integer from 1 to 8`), `ghosts ${ghosts}`);
    }
    for (const ghosts of [1, 5, 8, undefined]) new LensFlare({ ghosts });
});

log(failures === 0 ? '\nAll post request tests passed.' : `\n${failures} test(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
