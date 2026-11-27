// EH12 (docs/terrain-design.md §9): the terrain guide's example, docs/api/terrain.md's one `groundInScene` block,
// type-checked against dist's declarations, bundled, and run as R29 runs core's: the CPU half for real, the draw on a
// mock device that records what the engine asks of it. A guide that drifts from the API fails here.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

// WebGPU's flag constants, which Node lacks without Dawn (as core-requests.test.mjs sets them for its mock)
globalThis.GPUBufferUsage = globalThis.GPUBufferUsage ?? {
    MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32,
    UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512,
};
globalThis.GPUTextureUsage = globalThis.GPUTextureUsage ?? {
    COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16,
};
globalThis.GPUShaderStage = globalThis.GPUShaderStage ?? { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
const { NullGraph } = await import('../dist/index.js');

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..');

/** A device that records what the engine asks of it: enough of WebGPU for a TerrainDraw (R29's mock, narrowed). */
function mockDevice() {
    const rec = { renderPipelines: [], renderPipelinesAsync: [], textures: [], textureWrites: 0, bindGroups: 0, renderPasses: 0 };
    const pipeline = d => ({ descriptor: d, getBindGroupLayout: group => ({ group }) });
    const device = {
        features: new Set(), adapterInfo: { vendor: 'mock' },
        limits: { maxTextureArrayLayers: 256, maxComputeWorkgroupsPerDimension: 65535 },
        createBuffer: d => ({ ...d, getMappedRange: () => new ArrayBuffer(d.size), unmap() {}, destroy() {} }),
        createTexture: d => { const t = { ...d, createView: () => ({ texture: t }), destroy() {} }; rec.textures.push(d); return t; },
        createSampler: () => ({}),
        createShaderModule: d => ({ code: d.code, label: d.label }),
        createRenderPipeline: d => { rec.renderPipelines.push(d); return pipeline(d); },
        createRenderPipelineAsync: d => { rec.renderPipelinesAsync.push(d); return Promise.resolve(pipeline(d)); },
        createComputePipeline: d => pipeline(d),
        createComputePipelineAsync: d => Promise.resolve(pipeline(d)),
        createBindGroup: d => { rec.bindGroups++; return { descriptor: d }; },
        pushErrorScope() {}, popErrorScope: () => Promise.resolve(null),
        createCommandEncoder: () => ({
            beginRenderPass: () => { rec.renderPasses++; return { setPipeline() {}, setBindGroup() {}, setViewport() {}, setScissorRect() {}, setVertexBuffer() {}, setIndexBuffer() {}, draw() {}, drawIndexed() {}, drawIndexedIndirect() {}, end() {} }; },
            beginComputePass: () => ({ setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, dispatchWorkgroupsIndirect() {}, end() {} }),
            finish: () => ({}),
        }),
        queue: { writeBuffer() {}, writeTexture() { rec.textureWrites++; }, submit() {} },
        destroy() {},
    };
    return { device, rec };
}

test('EH12: the terrain guide\'s example type-checks against dist\'s types, bundles, streams and draws a moving camera\'s ground on a mock device, and finds the road under a walker', async () => {
    const guide = readFileSync(join(root, 'docs/api/terrain.md'), 'utf8');
    const examples = [...guide.matchAll(/```ts\r?\n([\s\S]*?)```/g)].map(m => m[1]).filter(s => s.includes('export async function groundInScene'));
    assert.equal(examples.length, 1, `the guide holds ${examples.length} groundInScene examples`);
    const dir = mkdtempSync(join(root, 'test/.terrain-guide-'));
    try {
        // 1. it type-checks against dist's declarations, strictly, as an app would import it (`null-graph/...`)
        writeFileSync(join(dir, 'example.ts'), examples[0]);
        writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: {
            target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', strict: true,
            noEmit: true, skipLibCheck: true, types: ['@webgpu/types'], lib: ['ES2022', 'DOM', 'DOM.Iterable'],
        }, files: ['example.ts'] }));
        try { execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--project', join(dir, 'tsconfig.json')], { cwd: root, stdio: 'pipe' }); }
        catch (error) { throw new Error(`the example does not type-check:\n${error.stdout}\n${error.stderr}`); }

        // 2. it bundles
        const output = await build({ stdin: { contents: examples[0], loader: 'ts', resolveDir: root }, bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent' });
        const module = join(dir, 'example.mjs');
        writeFileSync(module, output.outputFiles[0].text);
        const { groundInScene, recipe } = await import(pathToFileURL(module).href);

        // 3. it runs: a camera along the road at 60 km/h for two seconds, the CPU half for real, the draw on the mock
        const mock = mockDevice(), engine = new NullGraph();
        const log = console.log;
        console.log = (...a) => { if (!/^NullGraph: (Using GPU|Adopted)/.test(String(a[0]))) log(...a); };
        let res;
        try { res = await engine.init(null, { device: mock.device, width: 64, height: 32 }); } finally { console.log = log; }
        assert.ok(res.success, `init on the mock failed: ${res.error}`);
        const pass = engine.createPass({ name: 'scene', isMainScreenPass: false, colorAttachments: [{ view: {}, loadOp: 'clear', storeOp: 'store' }],
            depthStencilAttachment: { view: {}, depthLoadOp: 'clear', depthStoreOp: 'store' } });
        const g = await groundInScene(engine, pass, 0x2545f491);
        const L = recipe.cellSize, speed = 50 / 3, dir2 = [800 / Math.hypot(800, 200), 200 / Math.hypot(800, 200)];
        let least = Infinity;
        for (let f = 0; f < 120; f++) {
            const X = 100 + dir2[0] * speed * f / 60, Z = 100 + dir2[1] * speed * f / 60;
            const cx = Math.floor(X / L), cz = Math.floor(Z / L);
            const drawn = g.update({ x: BigInt(cx), y: 0n, z: BigInt(cz) }, [X - cx * L, 24, Z - cz * L], [dir2[0] * speed, 0, dir2[1] * speed]);
            least = Math.min(least, drawn);
            assert.ok(g.draw.stats.residentTiles <= 256, `frame ${f}: ${g.draw.stats.residentTiles} tiles resident`);
        }
        assert.ok(least > 0, 'a frame drew nothing');
        assert.equal(mock.rec.renderPipelinesAsync.length, 1, `${mock.rec.renderPipelinesAsync.length} pipelines compiled asynchronously`);
        assert.equal(mock.rec.renderPipelines.length, 0, 'a pipeline compiled synchronously');
        const uploads = mock.rec.textureWrites / 2;                  // heights and weights, a tile
        assert.ok(uploads >= 150 && Number.isInteger(uploads), `${mock.rec.textureWrites} texture writes`);

        // the road's level under a walker: at its first point (20 m) and halfway along it (22 m); none 50 m above it
        const cell0 = { x: 0n, y: 0n, z: 0n };
        const onRoad = g.feet(cell0, [100, 30, 100]), halfway = g.feet(cell0, [500, 30, 200]), high = g.feet(cell0, [500, 80, 200]);
        assert.ok(onRoad !== null && Math.abs(onRoad - 20) < 1e-3, `the road under the walker at ${onRoad}, its level 20 m`);
        assert.ok(halfway !== null && Math.abs(halfway - 22) < 1e-3, `halfway along the road: ${halfway}, its level 22 m`);
        assert.equal(high, null, 'feet found ground more than 50 m below the walker');
        g.destroy();
        console.log(`        EH12: the example type-checks and bundles; on the mock, ${uploads} tiles streamed over 120 frames, at least ${least} drawn a frame; the road under a walker at ${onRoad.toFixed(4)} m`);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
