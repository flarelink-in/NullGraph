// FH16 (docs/city-design.md §9): the city guide's example, docs/api/city.md's one `village` block, type-checked against
// dist's declarations as an app imports them (`null-graph/city`, `null-graph/terrain`), bundled, and run: the village
// laid out, its houses on their pads in the final ground, its lanes walked. A guide that drifts from the API fails here,
// as EH12 does for the terrain's.
// DH16 (docs/city-district-design.md §9): the guide's districts example, its one `cityInScene` block, type-checked the
// same way (with `null-graph`, `null-graph/city/draw` and `null-graph/shadows` too), bundled, and run as EH12 runs the
// terrain's: the layout for real, every podium of the inner 3 × 3 columns on its terrace; the draw on a mock device,
// holding the 5 × 5 columns about a moving camera, casting into two cascades. Its facade, DUSK, is the one the city GPU
// suite's CG7 reads from the guide and draws on each GPU (test/city-gpu/guide.mjs).
//
//   npm run test:city

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { WgslReflect } from '../node_modules/wgsl_reflect/wgsl_reflect.module.js';
import * as T from '../dist/terrain.js';
import { duskFromGuide } from './city-gpu/guide.mjs';

// WebGPU's flag constants, which Node lacks without Dawn (as the draw's tests set them for their mock)
globalThis.GPUBufferUsage = globalThis.GPUBufferUsage ?? {
    MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32,
    UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512,
};
globalThis.GPUTextureUsage = globalThis.GPUTextureUsage ?? {
    COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16,
};
globalThis.GPUShaderStage = globalThis.GPUShaderStage ?? { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUMapMode = globalThis.GPUMapMode ?? { READ: 1, WRITE: 2 };
const { NullGraph } = await import('../dist/index.js');

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..');

test('FH16: the city guide\'s example type-checks against dist\'s types, bundles, and lays out a village: houses on their pads in the final ground, lanes with cottages, refusals none', async () => {
    const guide = readFileSync(join(root, 'docs/api/city.md'), 'utf8');
    const examples = [...guide.matchAll(/```ts\r?\n([\s\S]*?)```/g)].map(m => m[1]).filter(s => s.includes('export function village('));
    assert.equal(examples.length, 1, `the guide holds ${examples.length} village examples`);
    const dir = mkdtempSync(join(root, 'test/.city-guide-'));
    try {
        // 1. it type-checks, strictly, against the published declarations
        writeFileSync(join(dir, 'example.ts'), examples[0]);
        writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: {
            target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', strict: true, noEmit: true, skipLibCheck: true, types: [], lib: ['ES2022'],
        }, files: ['example.ts'] }));
        try { execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--project', join(dir, 'tsconfig.json')], { cwd: root, stdio: 'pipe' }); }
        catch (error) { throw new Error(`the example does not type-check:\n${error.stdout}\n${error.stderr}`); }

        // 2. it bundles, alone: the city and the terrain's generation, no GPU code
        const output = await build({ stdin: { contents: examples[0], loader: 'ts', resolveDir: root }, bundle: true, format: 'esm', platform: 'neutral', write: false, logLevel: 'silent' });
        const text = output.outputFiles[0].text;
        assert.ok(!/GPUBufferUsage|createRenderPipeline|NullGraph/.test(text), 'the example carries GPU code');
        const module = join(dir, 'example.mjs');
        writeFileSync(module, text);
        const { village, instancesIn, rootTile, ground } = await import(pathToFileURL(module).href);

        // 3. it runs: the village's columns, every house on its pad in the final ground, bit for bit at its middle
        const seed = 0x2545f491, { layout, stamps } = village(seed);
        let houses = 0, cottages = 0, posts = 0, lanes = 0, tiles = 0;
        for (let z = -1n; z <= 1n; z++) {
            for (let x = -1n; x <= 1n; x++) {
                const column = { x, z }, got = instancesIn(layout, column), [lo, hi] = layout.bounds(column);
                for (const [i, h] of got.houses.entries()) {
                    const b = layout.cell(column).buildings[i];
                    assert.equal(layout.covers(column, b.x, b.z), 4, 'a house not on its pad');
                    const y = T.sampleHeight(ground, seed, stamps, column, b.x, b.z);
                    assert.equal(Math.fround(y), h.position[1], `the ground under a house is ${y}, its pad ${h.position[1]}`);
                    assert.ok(h.position[1] >= lo && h.position[1] <= hi, 'a house outside bounds');
                    houses++;
                    if (h.kind === 2) cottages++;
                }
                posts += got.posts.length;
                lanes += got.lanes.length;
                rootTile(seed, stamps, column);
                tiles++;
            }
        }
        assert.ok(houses >= 10 && cottages >= 3 && lanes >= 2 && posts >= 200, `the example lays out too little: ${houses} houses (${cottages} cottages), ${lanes} lanes, ${posts} posts`);
        console.log(`        FH16: the example type-checks and bundles; ${houses} houses (${cottages} cottages on lanes) on their pads, ${lanes} lanes, ${posts} posts, ${tiles} root tiles over the joined stamps; reach ${layout.reach.toFixed(0)} m`);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

/** A device that records what the engine and the draw ask of it: pipelines, buffers and their bytes as written. */
function mockDevice() {
    const rec = { pipelines: [], buffers: [], destroyed: new Set() };
    const pipeline = (kind, d) => { rec.pipelines.push({ kind, label: d.label, d }); return { descriptor: d, getBindGroupLayout: group => ({ group }) }; };
    const device = {
        features: new Set(), adapterInfo: { vendor: 'mock' },
        limits: { maxTextureArrayLayers: 256, maxComputeWorkgroupsPerDimension: 65535, maxBindGroups: 4, maxStorageBufferBindingSize: 134217728, maxBufferSize: 268435456 },
        createBuffer: d => {
            const b = { ...d, bytes: new Uint8Array(d.size), getMappedRange: () => b.bytes.slice().buffer, mapAsync: () => Promise.resolve(), unmap() {}, destroy() { rec.destroyed.add(b); } };
            rec.buffers.push(b);
            return b;
        },
        createTexture: d => { const t = { ...d, createView: () => ({ texture: t }), destroy() {} }; return t; },
        createSampler: () => ({}),
        createShaderModule: d => ({ code: d.code, label: d.label }),
        createRenderPipeline: d => pipeline('render', d),
        createRenderPipelineAsync: d => Promise.resolve(pipeline('render', d)),
        createComputePipeline: d => pipeline('compute', d),
        createComputePipelineAsync: d => Promise.resolve(pipeline('compute', d)),
        createBindGroup: d => ({ descriptor: d }),
        pushErrorScope() {}, popErrorScope: () => Promise.resolve(null),
        createCommandEncoder: () => ({
            beginRenderPass: () => ({ setPipeline() {}, setBindGroup() {}, setViewport() {}, setScissorRect() {}, setVertexBuffer() {}, setIndexBuffer() {}, draw() {}, drawIndexed() {}, drawIndexedIndirect() {}, end() {} }),
            beginComputePass: () => ({ setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, dispatchWorkgroupsIndirect() {}, end() {} }),
            copyBufferToBuffer: (src, so, dst, dso, size) => dst.bytes.set(src.bytes.subarray(so, so + size), dso),
            finish: () => ({}),
        }),
        queue: {
            writeBuffer(buffer, offset, data, dataOffset = 0, size) {
                const src = ArrayBuffer.isView(data)
                    ? new Uint8Array(data.buffer, data.byteOffset + dataOffset * data.BYTES_PER_ELEMENT, (size ?? data.length - dataOffset) * data.BYTES_PER_ELEMENT)
                    : new Uint8Array(data, dataOffset, size ?? data.byteLength - dataOffset);
                buffer.bytes?.set(src, offset);
            },
            writeTexture() {}, submit() {},
        },
        destroy() {},
    };
    return { device, rec };
}

test('DH16: the city guide\'s districts example type-checks against dist\'s types, bundles, lays out a downtown whose podiums stand on their terraces, and draws it on a mock device about a moving camera', async () => {
    const guide = readFileSync(join(root, 'docs/api/city.md'), 'utf8');
    const examples = [...guide.matchAll(/```ts\r?\n([\s\S]*?)```/g)].map(m => m[1]).filter(s => s.includes('export async function cityInScene('));
    assert.equal(examples.length, 1, `the guide holds ${examples.length} cityInScene examples`);
    const dir = mkdtempSync(join(root, 'test/.city-guide-'));
    try {
        // 1. it type-checks, strictly, against the published declarations, with WebGPU's types
        writeFileSync(join(dir, 'example.ts'), examples[0]);
        writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: {
            target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', strict: true, noEmit: true, skipLibCheck: true,
            types: ['@webgpu/types'], lib: ['ES2022', 'DOM', 'DOM.Iterable'],
        }, files: ['example.ts'] }));
        try { execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--project', join(dir, 'tsconfig.json')], { cwd: root, stdio: 'pipe' }); }
        catch (error) { throw new Error(`the example does not type-check:\n${error.stdout}\n${error.stderr}`); }

        // 2. it bundles; its facade is the one CG7 reads from the guide
        const output = await build({ stdin: { contents: examples[0], loader: 'ts', resolveDir: root }, bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent' });
        const module = join(dir, 'example.mjs');
        writeFileSync(module, output.outputFiles[0].text);
        const { districts, cityInScene, DUSK, ground, recipe } = await import(pathToFileURL(module).href);
        assert.equal(DUSK, duskFromGuide(guide), 'CG7 reads another facade than the example\'s');

        // 3. the layout: the 5 × 5 columns about the origin; every podium of the inner 3 × 3 on its terrace, bit for bit
        const seed = 0x2545f491, { layout, stamps } = districts(seed);
        const downtown = layout.district({ i: 0n, j: 0n });
        assert.ok(downtown.built && downtown.grid === 1, `the origin's district is not the game's downtown: built ${downtown.built}, grid ${downtown.grid}`);
        const window = c => { const out = []; for (let z = c.z - 2n; z <= c.z + 2n; z++) for (let x = c.x - 2n; x <= c.x + 2n; x++) out.push({ x, z }); return out; };
        const held = cs => cs.filter(c => layout.cell(c).boxes.length > 0);
        let boxes = 0, podiums = 0, tallest = 0;
        const off = [];
        for (const column of window({ x: 0n, z: 0n })) {
            const cell = layout.cell(column), inner = column.x >= -1n && column.x <= 1n && column.z >= -1n && column.z <= 1n;
            boxes += cell.boxes.length;
            for (const b of cell.boxes) {
                tallest = Math.max(tallest, b.y + 2 * b.half[2]);
                if (b.key.part !== 0 || !inner) continue;
                podiums++;
                const y = T.sampleHeight(ground, seed, stamps, column, b.x, b.z), covers = layout.covers(column, b.x, b.z);
                if (y !== b.y || covers !== 6) off.push(`(${column.x}, ${column.z}) ${b.x}, ${b.z}: ground ${y}, terrace ${b.y}, covers ${covers}`);
            }
        }
        assert.deepEqual(off.slice(0, 5), [], `${off.length} of ${podiums} podiums off their terraces`);
        assert.ok(podiums >= 5000 && boxes >= 30000 && tallest >= 150, `the example lays out too little: ${boxes} boxes, ${podiums} podiums, the tallest ${tallest} m`);

        // 4. the draw on the mock: the columns about the camera held, its own uniform written, cast into two cascades
        const mock = mockDevice(), engine = new NullGraph(), log = console.log;
        console.log = (...a) => { if (!/^NullGraph: (Using GPU|Adopted)/.test(String(a[0]))) log(...a); };
        let res;
        try { res = await engine.init(null, { device: mock.device, width: 64, height: 32 }); } finally { console.log = log; }
        assert.ok(res.success, `init on the mock failed: ${res.error}`);
        const target = name => engine.createPass({ name, isMainScreenPass: false, colorAttachments: [{ view: {}, loadOp: 'clear', storeOp: 'store' }],
            depthStencilAttachment: { view: {}, depthLoadOp: 'clear', depthStoreOp: 'store' } });
        const pass = target('scene'), cascades = [target('cascade 0'), target('cascade 1')];
        const cams = cascades.map((_, k) => mock.device.createBuffer({ label: `cascade ${k} camera`, size: 432, usage: GPUBufferUsage.UNIFORM }));
        // enough of a ShadowSystem for the draw: two cascades, and the receiver's three entries from a base
        const shadows = {
            isAtlas: false,
            receiverEntries: base => [0, 1, 2].map(i => ({ binding: base + i, resource: { shadow: i } })),
            getCascade: k => { if (k > 1) throw new Error(`ShadowSystem: cascade ${k} does not exist`); return { pass: cascades[k], camera: cams[k] }; },
        };
        const b0 = mock.rec.buffers.length;
        const city = await cityInScene(engine, pass, layout, shadows);
        assert.deepEqual(city.stages.map(s => s.name), ['city cull', 'city scan', 'city scatter']);
        const color = mock.rec.pipelines.filter(p => p.kind === 'render' && p.label === 'city');
        assert.equal(color.length, 1, 'one colour pipeline');
        const code = color[0].d.vertex.module.code;
        assert.ok(code.includes(DUSK), 'the colour pipeline holds the example\'s facade as written');
        assert.doesNotThrow(() => new WgslReflect(code), 'the colour pipeline with the facade parses');
        assert.ok(cascades.every(c => c.batches.filter(b => b.label?.startsWith('city caster')).length === 1), 'a caster batch in each cascade');
        const evening = mock.rec.buffers.slice(b0).find(b => b.label === 'evening');
        for (const [cell, dark] of [[{ x: 0n, y: 0n, z: 0n }, 0.8], [{ x: 1n, y: 0n, z: 0n }, 0.9], [{ x: 1n, y: 0n, z: -1n }, 1]]) {
            city.update(cell, dark);
            const want = held(window(cell));
            assert.equal(city.draw.stats.columns, want.length, `${city.draw.stats.columns} columns held about (${cell.x}, ${cell.z}); ${want.length} hold boxes`);
            assert.equal(city.draw.stats.boxes, want.reduce((a, c) => a + layout.cell(c).boxes.length, 0));
            assert.equal(new Float32Array(evening.bytes.buffer, 0, 1)[0], Math.fround(dark), 'evening written');
            engine.render([...city.stages, ...cascades, pass]);
        }
        const mine = mock.rec.buffers.slice(b0).filter(b => b.label?.startsWith('city ') || b.label === 'evening');
        const last = { ...city.draw.stats };
        city.destroy();
        assert.ok(mine.every(b => mock.rec.destroyed.has(b)), 'destroy frees the draw\'s buffers and evening');
        assert.ok(!pass.batches.includes(city.draw.batch) && cascades.every(c => !c.batches.some(b => b.label?.startsWith('city caster'))), 'the batches removed');
        console.log(`        DH16: the example type-checks and bundles; ${boxes} boxes in 25 columns, the tallest ${tallest.toFixed(1)} m; ${podiums} podiums on their terraces; on the mock, ${last.columns} columns and ${last.boxes} boxes held at the last pose, in ${last.pages} pages; the storey ${recipe.storey} m`);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
