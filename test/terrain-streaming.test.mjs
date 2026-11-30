// The ground at speed (1.3.4; docs/terrain-streaming-requests-design.md), headless, on a mock device:
//   TS1  NG-34, the colour batch culled to the camera: every tile with a vertex in the frustum is kept, every tile behind
//        the camera is not, and the kept are the selection's instances in its order, word for word (C-I1, C-I3, C-I4)
//   TS2  NG-34, the height bounds: a tile below the frustum is culled, and the same tile tall enough to enter it is kept
//   TS3  NG-34, the casters culled to each cascade the ShadowSystem fitted, with the camera; all of them before it fits
//   TS4  NG-34, opt-in: without a camera every batch gets every instance, as 1.3.3 wrote them (C-I0)
//
//   npm run test:terrain

import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.GPUBufferUsage = globalThis.GPUBufferUsage ?? {
    MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32,
    UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512,
};
globalThis.GPUTextureUsage = globalThis.GPUTextureUsage ?? {
    COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16,
};
globalThis.GPUShaderStage = globalThis.GPUShaderStage ?? { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
const { NullGraph, Camera } = await import('../dist/index.js');
const { TerrainDraw, selectTiles, terrainRanges } = await import('../dist/terrain-draw.js');
const TT = await import('../dist/terrain.js');
const { RECIPE, SEED, SRC } = await import('./fixtures/terrain-fixtures.mjs');

const L = RECIPE.cellSize, K = RECIPE.finestLevel, N = RECIPE.tileQuads, STRIDE = 8;

/** A device that records nothing but answers everything the draw asks (TM's mock, smaller). */
function mockDevice() {
    const pipeline = d => ({ descriptor: d, getBindGroupLayout: group => ({ group, of: d.label }) });
    return {
        features: new Set(), adapterInfo: { vendor: 'mock' },
        limits: { maxTextureArrayLayers: 2048, maxComputeWorkgroupsPerDimension: 65535, maxBindGroups: 4 },
        createBuffer: d => ({ ...d, getMappedRange: () => new ArrayBuffer(d.size), unmap() {}, destroy() {} }),
        createTexture: d => { const t = { ...d, createView: () => ({ texture: t }), destroy() {} }; return t; },
        createSampler: () => ({}),
        createShaderModule: d => ({ code: d.code, label: d.label }),
        createRenderPipeline: d => pipeline(d),
        createRenderPipelineAsync: d => Promise.resolve(pipeline(d)),
        createComputePipeline: d => pipeline(d),
        createComputePipelineAsync: d => Promise.resolve(pipeline(d)),
        createBindGroup: d => ({ descriptor: d }),
        pushErrorScope() {}, popErrorScope: () => Promise.resolve(null),
        createCommandEncoder: () => ({
            beginRenderPass: () => ({ setPipeline() {}, setBindGroup() {}, setViewport() {}, setScissorRect() {}, setVertexBuffer() {}, setIndexBuffer() {}, draw() {}, drawIndexed() {}, drawIndexedIndirect() {}, end() {} }),
            beginComputePass: () => ({ setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, dispatchWorkgroupsIndirect() {}, end() {} }),
            finish: () => ({}),
        }),
        queue: { writeBuffer() {}, writeTexture() {}, submit() {} },
        destroy() {},
    };
}

/** An engine on the mock, a scene pass, two cascade passes, and what updateBatchData was last given for each batch. */
async function setup() {
    const engine = new NullGraph(), log = console.log;
    console.log = (...a) => { if (!/^NullGraph: (Using GPU|Adopted)/.test(String(a[0]))) log(...a); };
    let res;
    try { res = await engine.init(null, { device: mockDevice(), width: 64, height: 32 }); } finally { console.log = log; }
    assert.ok(res.success, `init on the mock failed: ${res.error}`);
    const target = () => engine.createPass({ name: 'scene', isMainScreenPass: false, colorAttachments: [{ view: {}, loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment: { view: {}, depthLoadOp: 'clear', depthStoreOp: 'store' } });
    const pass = target(), cascadePasses = [target(), target()];
    const written = new Map(), update = engine.updateBatchData.bind(engine);
    engine.updateBatchData = (batch, data, count) => {
        written.set(batch, new Uint32Array(data.buffer.slice(data.byteOffset, data.byteOffset + count * STRIDE * 4)));
        update(batch, data, count);
    };
    return { engine, pass, cascadePasses, written };
}

const made = new Map();
const keyName = k => `${k.column.x},${k.column.z},${k.level},${k.i},${k.j}`;
const tileOf = k => { const n = keyName(k); let t = made.get(n); if (!t) { t = TT.makeTile(RECIPE, SEED, SRC, k); made.set(n, t); } return t; };
const ranges = terrainRanges(K);
/** Every tile the full-detail cover needs for a camera, made resident in each draw given. */
function stream(cell, local, ...draws) {
    const leaves = selectTiles({ cellSize: L, finestLevel: K, ranges, radius: 1 }, { cell, x: local[0], y: local[1], z: local[2] }, () => true,
        column => TT.columnBounds(RECIPE, SRC, column));
    const keys = new Map();
    for (const t of leaves) for (let k = t.level; k >= 0; k--) {
        const key = { column: t.column, level: k, i: t.i >> (t.level - k), j: t.j >> (t.level - k) };
        keys.set(keyName(key), key);
    }
    for (const key of keys.values()) for (const d of draws) d.setTile(tileOf(key));
    return keys.size;
}
/** The instances as 8-word records, for comparing lists. */
const records = words => Array.from({ length: words.length / STRIDE }, (_, q) => Array.from(words.subarray(q * STRIDE, q * STRIDE + STRIDE)).join(','));
/** `part` is `whole` with some records left out, the rest in their order and unchanged. */
function isSubsequence(part, whole) {
    let at = 0;
    for (const r of part) { at = whole.indexOf(r, at); if (at < 0) return false; at++; }
    return true;
}
/** A drawn tile's own vertices on a 9 × 9 grid, relative to the camera's cell, with its heights (rows by z, halo first). */
function vertices(t, cell) {
    const tile = made.get(`${t.column.x},${t.column.z},${t.level},${t.i},${t.j}`), T = L / (1 << t.level), out = [];
    for (let b = 0; b <= N; b += N / 8) for (let a = 0; a <= N; a += N / 8) {
        out.push([t.dx * L + t.i * T + (a * T) / N, tile.heights[(b + 1) * (N + 3) + a + 1] - Number(cell.y) * L, t.dz * L + t.j * T + (b * T) / N]);
    }
    return { tile, out };
}
const clipOf = (m, p) => [0, 1, 2, 3].map(r => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
const inside = c => c[0] >= -c[3] && c[0] <= c[3] && c[1] >= -c[3] && c[1] <= c[3] && c[2] >= 0 && c[2] <= c[3];

test('TS1: with a camera the colour batch keeps every tile with a vertex in the frustum, drops every tile behind it, and keeps the rest of each record (NG-34)', async () => {
    const { engine, pass, written } = await setup();
    const draw = await TerrainDraw.create(engine, pass, { recipe: RECIPE, atlasTiles: 1024 });
    let views = 0, culledSum = 0;
    for (const [x, y, z, tx, ty, tz] of [[512, 140, 512, 512, 60, -400], [100, 90, 900, 900, 40, 300], [990, 200, 40, -500, 0, 600], [512, 400, 512, 512, 0, 500]]) {
        const cell = { x: 0n, y: 0n, z: 0n }, local = [x, y, z];
        stream(cell, local, draw);
        const camera = new Camera(60, 16 / 9, 0.5, 6000);
        camera.updateView(local, [tx, ty, tz]);
        const tiles = draw.view(cell, local);
        const whole = records(written.get(draw.batch));
        const again = draw.view(cell, local, { camera });
        assert.deepEqual(again, tiles, 'the selection changed with the camera');
        const kept = records(written.get(draw.batch));
        assert.equal(draw.stats.colorTiles, kept.length);
        assert.equal(draw.stats.drawnTiles, whole.length);
        assert.ok(isSubsequence(kept, whole), 'the kept are not the selection\'s records in order, unchanged');
        const keptSet = new Set(kept), m = camera.bufferData, v = camera.viewMatrix;
        tiles.forEach((t, q) => {
            const { out } = vertices(t, cell);
            const r = whole[q];
            if (out.some(p => inside(clipOf(m, p)))) assert.ok(keptSet.has(r), `tile ${keyName({ column: t.column, level: t.level, i: t.i, j: t.j })} has a vertex in view but was culled`);
            // behind the camera: every vertex's view-space z beyond the near plane on the wrong side
            if (out.every(p => v[2] * p[0] + v[6] * p[1] + v[10] * p[2] + v[14] > -0.5)) assert.ok(!keptSet.has(r), `tile ${q} is behind the camera but was kept`);
        });
        views++; culledSum += whole.length - kept.length;
        assert.ok(kept.length > 0 && kept.length < whole.length, `view ${views}: ${kept.length} of ${whole.length} kept: the check is vacuous`);
    }
    assert.ok(culledSum > 40, `${culledSum} tiles culled over ${views} views`);
    draw.destroy();
});

test('TS2: a tile below the frustum is culled, and the same tile tall enough to reach into it is kept (the height bounds, NG-34)', async () => {
    const { engine, pass, written } = await setup();
    const draw = await TerrainDraw.create(engine, pass, { recipe: RECIPE, atlasTiles: 256 });
    // the camera's column and its eight neighbours as roots only; the camera 100 m up, looking 10° above the horizon
    // with a 10° vertical field: the frustum's floor rises 1 m in 11.4, so the ground (under 140 m) is below it
    const cell = { x: 0n, y: 0n, z: 0n }, local = [512, 100, 512];
    const roots = [];
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) roots.push(tileOf({ column: { x: BigInt(dx), z: BigInt(dz) }, level: 0, i: 0, j: 0 }));
    for (const t of roots) draw.setTile(t);
    const camera = new Camera(10, 1, 0.5, 20000);
    const pitch = 10 * Math.PI / 180;
    camera.updateView(local, [local[0], local[1] + Math.sin(pitch), local[2] - Math.cos(pitch)]);
    draw.view(cell, local, { camera });
    assert.ok(Math.max(...roots.map(t => t.max)) < 140, 'the fixture\'s ground is taller than the test assumes');
    assert.equal(draw.stats.drawnTiles, 9);
    assert.equal(draw.stats.colorTiles, 0, `${draw.stats.colorTiles} ground tiles kept under the frustum's floor`);
    // the column ahead (dz = −1) as a tower: one sample 3 km up. Its box now reaches into the frustum
    const ahead = roots[1], heights = ahead.heights.slice(), at = (N / 2 + 1) * (N + 3) + N / 2 + 1;
    heights[at] = 3000;
    const tower = { ...ahead, heights, max: 3000 };
    draw.setTile(tower);
    draw.view(cell, local, { camera });
    assert.equal(draw.stats.colorTiles, 1, 'the tall tile was culled: its box ignores its heights');
    const kept = records(written.get(draw.batch));
    draw.view(cell, local);
    assert.ok(records(written.get(draw.batch)).includes(kept[0]), 'the kept record is not the tower\'s');
    draw.destroy();
});

/** Enough of a Phase 1 ShadowSystem for the casters: two cascades, their fitted view-projections when `fitted`. */
function standIn(cascadePasses, engine, fitted) {
    return {
        isAtlas: false,
        receiverEntries: base => [0, 1, 2].map(i => ({ binding: base + i, resource: { shadow: i } })),
        getCascade: k => { if (k > 1) throw new Error(`ShadowSystem: cascade ${k} does not exist`); return { pass: cascadePasses[k], camera: engine.device.createBuffer({ size: 256 }) }; },
        fittedCascades: fitted,
    };
}
/**
 * An orthographic view-projection looking straight down on [x0, x1] × [z0, z1], from y = 1000 to y = −1000, as a
 * cascade's (column-major, WebGPU's 0-to-1 depth), in a CascadeResult's viewData.
 */
function orthoDown(x0, x1, z0, z1) {
    const view = new Float32Array(16), proj = new Float32Array(16);
    // the eye at y = 1000 looking down −y, up −z (right-handed): x_view = x, y_view = −z, z_view = y − 1000
    view.set([1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, -1000, 1]);
    const l = x0, r = x1, b = -z1, t = -z0, n = 0, f = 2000;
    proj.set([2 / (r - l), 0, 0, 0, 0, 2 / (t - b), 0, 0, 0, 0, -1 / (f - n), 0, -(r + l) / (r - l), -(t + b) / (t - b), -n / (f - n), 1]);
    const m = new Float32Array(16);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += proj[k * 4 + i] * view[j * 4 + k]; m[j * 4 + i] = s; }
    const viewData = new Float32Array(108); viewData.set(m, 0);
    // the test's own check of the matrix: the box's centre on the ground maps inside, a point past its edge outside
    const at = p => clipOf(m, p);
    if (!inside(at([(x0 + x1) / 2, 0, (z0 + z1) / 2])) || inside(at([x1 + 1, 0, (z0 + z1) / 2]))) throw new Error('orthoDown is wrong');
    return { viewData };
}

test('TS3: with the camera, each caster batch keeps the tiles in its cascade as the system fitted it; before it fits, all (NG-34)', async () => {
    const { engine, pass, cascadePasses, written } = await setup();
    const draw = await TerrainDraw.create(engine, pass, { recipe: RECIPE, atlasTiles: 1024 });
    const cell = { x: 0n, y: 0n, z: 0n }, local = [512, 140, 512];
    stream(cell, local, draw);
    const camera = new Camera(60, 16 / 9, 0.5, 6000);
    camera.updateView(local, [512, 60, -400]);
    const fitted = [orthoDown(384, 640, 384, 640), orthoDown(-1024, 2048, -1024, 2048)];
    const shadows = standIn(cascadePasses, engine, null);
    await draw.casters(shadows);
    const casterBatches = cascadePasses.map(p => p.batches.find(b => b.pipeline.descriptor.label === 'terrain caster'));
    // not fitted yet: every tile casts
    const tiles = draw.view(cell, local, { camera });
    const whole = (() => { draw.view(cell, local); return records(written.get(draw.batch)); })();
    draw.view(cell, local, { camera });
    assert.deepEqual(draw.stats.casterTiles, [tiles.length, tiles.length], 'a system with no cascades yet: every tile casts');
    for (const b of casterBatches) assert.deepEqual(records(written.get(b)), whole);
    // fitted: the first cascade a 256 m square around the camera, the second everything
    shadows.fittedCascades = fitted;
    draw.view(cell, local, { camera });
    const [near, far] = casterBatches.map(b => records(written.get(b)));
    assert.deepEqual(draw.stats.casterTiles, [near.length, far.length]);
    assert.deepEqual(far, whole, 'the cascade over everything lost a tile');
    assert.ok(near.length > 0 && near.length < whole.length && isSubsequence(near, whole), `${near.length} of ${whole.length} in the small cascade`);
    // each tile in the small cascade's square is kept, each well outside it is not
    tiles.forEach((t, q) => {
        const T = L / (1 << t.level), x0 = t.dx * L + t.i * T, z0 = t.dz * L + t.j * T, r = whole[q];
        const overlaps = x0 < 640 && x0 + T > 384 && z0 < 640 && z0 + T > 384;
        const apart = x0 > 641 || x0 + T < 383 || z0 > 641 || z0 + T < 383;
        if (overlaps) assert.ok(near.includes(r), `tile ${q} meets the cascade but was culled`);
        if (apart) assert.ok(!near.includes(r), `tile ${q} is outside the cascade but was kept`);
    });
    // and the colour batch is culled to the camera, not to a cascade
    assert.ok(draw.stats.colorTiles < whole.length && draw.stats.colorTiles !== near.length);
    draw.destroy();
});

test('TS4: without a camera every batch gets every instance, as 1.3.3 wrote them (NG-34 is opt-in)', async () => {
    const { engine, pass, cascadePasses, written } = await setup();
    const draw = await TerrainDraw.create(engine, pass, { recipe: RECIPE, atlasTiles: 1024 });
    const cell = { x: 0n, y: 0n, z: 0n }, local = [512, 140, 512];
    stream(cell, local, draw);
    const shadows = standIn(cascadePasses, engine, [orthoDown(384, 640, 384, 640), orthoDown(384, 640, 384, 640)]);
    await draw.casters(shadows);
    const tiles = draw.view(cell, local);
    const colour = written.get(draw.batch);
    assert.equal(colour.length, tiles.length * STRIDE);
    for (const p of cascadePasses) assert.deepEqual(written.get(p.batches.find(b => b.pipeline.descriptor.label === 'terrain caster')), colour);
    assert.deepEqual([draw.stats.drawnTiles, draw.stats.colorTiles, ...draw.stats.casterTiles], [tiles.length, tiles.length, tiles.length, tiles.length]);
    // 1.3.3's record: slot, level, i, j, edges, 0, then the column's offset in metres as two f32
    const f = new Float32Array(colour.buffer);
    tiles.forEach((t, q) => {
        assert.deepEqual([colour[q * 8 + 1], colour[q * 8 + 2], colour[q * 8 + 3], colour[q * 8 + 4], colour[q * 8 + 5]], [t.level, t.i, t.j, t.edges, 0]);
        assert.deepEqual([f[q * 8 + 6], f[q * 8 + 7]], [t.dx * L, t.dz * L]);
    });
    draw.destroy();
});
