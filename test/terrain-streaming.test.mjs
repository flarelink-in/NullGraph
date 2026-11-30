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
    return keys;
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

// ---------------------------------------------------------------------------------------------------------------
// S3, NG-36 (docs/terrain-streaming-requests-design.md §6): a faster selection, and the selection kept while still
//   TS5  selectTiles equals 1.3.3's (test/fixtures/select-1.3.3.mjs) on 2,000 random cameras, sizes and residencies,
//        tile for tile and flag for flag; and a camera moved less than the reported margin selects the same
//   TS6  a draw that keeps its selection draws what a fresh selection would, frame for frame, on a random walk with
//        tiles coming and going (a twin draw, made to select every frame, is the reference)
//   TS7  what ends a kept selection: a tile come or gone, a move past the margin, another cell; and a kept selection
//        without a camera writes no instance
// ---------------------------------------------------------------------------------------------------------------
const ref = await import('./fixtures/select-1.3.3.mjs');
const sameTiles = (a, b) => a.length === b.length && a.every((t, q) => {
    const u = b[q];
    return t.column.x === u.column.x && t.column.z === u.column.z && t.dx === u.dx && t.dz === u.dz && t.level === u.level && t.i === u.i && t.j === u.j && t.edges === u.edges;
});

test('TS5: selectTiles equals 1.3.3\'s on 2,000 random selections, and a move inside the reported margin selects the same (NG-36)', () => {
    let seed = 0x5eed;
    const U = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    const pick = a => a[Math.floor(U() * a.length)];
    const hash = (...v) => { let h = 2166136261; for (const x of v) { const s = String(x); for (let q = 0; q < s.length; q++) h = Math.imul(h ^ s.charCodeAt(q), 16777619); } return (h >>> 0) / 4294967296; };
    let tiles = 0, flagged = 0, deep = 0, moves = 0;
    for (let run = 0; run < 2000; run++) {
        const L = pick([64, 128, 256, 1024, 4096]), K = Math.floor(U() * 7), R = U() < 0.1 ? 8 + Math.floor(U() * 5) : Math.floor(U() * 4);
        const ranges = terrainRanges(K, pick([4, 8, 16, 32, 64, 100]) * (0.5 + U()));
        const cell = { x: BigInt(Math.floor((U() - 0.5) * 1e6)) * (U() < 0.2 ? 1n << 40n : 1n), y: BigInt(Math.floor((U() - 0.5) * 4)), z: BigInt(Math.floor((U() - 0.5) * 1e6)) };
        const view = { cell, x: U() * L, y: U() * L, z: U() * L };
        const pRoot = 0.7 + U() * 0.3, pKid = U() < 0.3 ? 1 : 0.4 + U() * 0.6, salt = U(), nearGround = U() < 0.5;
        // residency and bounds as functions of the key, so both selections see the same; partial residency deep down
        // is what makes balancing collapse
        const resident = (c, k, i, j) => k === 0 ? hash(salt, c.x, c.z) < pRoot : hash(salt, c.x, c.z, k, i, j) < pKid;
        const bounds = c => { const h = (hash(salt + 1, c.x, c.z) - 0.5) * L * 0.6, s = hash(salt + 2, c.x, c.z) * L * 0.3; return [Number(cell.y) * L + h, Number(cell.y) * L + h + s]; };
        if (nearGround) { const b0 = bounds({ x: cell.x, z: cell.z }), y = b0[1] - Number(cell.y) * L + U() * 30; if (y >= 0 && y < L) view.y = y; }
        const opts = { cellSize: L, finestLevel: K, ranges, radius: R }, report = { margin: NaN };
        const a = ref.selectTiles(opts, view, resident, bounds), b = selectTiles(opts, view, resident, bounds, report);
        assert.ok(sameTiles(a, b), `run ${run} (L ${L}, K ${K}, R ${R}): ${b.length} tiles against 1.3.3's ${a.length}`);
        assert.ok(report.margin >= 0, `run ${run}: margin ${report.margin}`);
        tiles += b.length; flagged += b.filter(t => t.edges).length; deep += b.some(t => t.level >= 3) ? 1 : 0;
        if (report.margin > 0 && report.margin < Infinity) {
            const d = report.margin * (0.2 + 0.79 * U()), th = U() * Math.PI * 2, ph = (U() - 0.5) * Math.PI;
            const m = { cell, x: view.x + d * Math.cos(ph) * Math.cos(th), y: view.y + d * Math.sin(ph), z: view.z + d * Math.cos(ph) * Math.sin(th) };
            if (m.x >= 0 && m.x < L && m.y >= 0 && m.y < L && m.z >= 0 && m.z < L) {
                moves++;
                assert.ok(sameTiles(ref.selectTiles(opts, m, resident, bounds), b), `run ${run}: a move of ${d} m, inside the margin ${report.margin} m, changed the selection`);
            }
        }
    }
    console.log(`        TS5: 2000 selections equal to 1.3.3's, ${tiles} tiles, ${flagged} flagged, ${deep} reaching level 3; ${moves} moves inside the margin selected the same`);
    assert.ok(flagged > 10000 && deep > 200 && moves > 1000, 'the fuzz is too shallow to mean much');
});

/** Two draws given the same tiles; the second re-sets one tile before each view, so it never keeps a selection. */
async function twins() {
    const { engine, pass, written } = await setup();
    const draw = await TerrainDraw.create(engine, pass, { recipe: RECIPE, atlasTiles: 1024 });
    const fresh = await TerrainDraw.create(engine, pass, { recipe: RECIPE, atlasTiles: 1024 });
    const writes = new Map(), update = engine.updateBatchData;
    engine.updateBatchData = (batch, data, count) => { writes.set(batch, (writes.get(batch) ?? 0) + 1); update(batch, data, count); };
    return { draw, fresh, written, writes };
}

test('TS6: a draw that keeps its selection draws what a fresh selection would, frame for frame, while the camera wanders and tiles come and go (NG-36)', async () => {
    const { draw, fresh, written } = await twins();
    let seed = 0xbead;
    const U = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    const resident = new Map();
    const put = key => { const t = tileOf(key); draw.setTile(t); fresh.setTile(t); resident.set(keyName(key), key); };
    const drop = key => { draw.removeTile(key); fresh.removeTile(key); resident.delete(keyName(key)); };
    let X = 600, Y = 70, Z = 600, frames = 0, keptFrames = 0, events = 0;
    const steps = [0, 0, 0.002, 0.05, 0.4, 3, 25];
    for (let f = 0; f < 400; f++, frames++) {
        const s = steps[Math.floor(U() * steps.length)], th = U() * Math.PI * 2;
        X += s * Math.cos(th); Z += s * Math.sin(th); Y = Math.max(20, Math.min(400, Y + (U() - 0.5) * s));
        const cell = { x: BigInt(Math.floor(X / L)), y: 0n, z: BigInt(Math.floor(Z / L)) }, local = [X - Number(cell.x) * L, Y, Z - Number(cell.z) * L];
        if (f === 0 || U() < 0.06) {
            // tiles come and go: the cover at this point made resident, then a few non-roots dropped
            const leaves = selectTiles({ cellSize: L, finestLevel: K, ranges, radius: 1 }, { cell, x: local[0], y: local[1], z: local[2] }, () => true, c => TT.columnBounds(RECIPE, SRC, c));
            for (const t of leaves) for (let k = t.level; k >= 0; k--) {
                const key = { column: t.column, level: k, i: t.i >> (t.level - k), j: t.j >> (t.level - k) };
                if (!resident.has(keyName(key))) put(key);
            }
            const deep = [...resident.values()].filter(k => k.level > 0);
            for (let q = 0; q < 3 && deep.length; q++) drop(deep.splice(Math.floor(U() * deep.length), 1)[0]);
            events++;
        }
        const a = draw.view(cell, local);
        fresh.setTile(tileOf(resident.values().next().value));             // in place: no slot moves, the selection is made again
        const b = fresh.view(cell, local);
        assert.ok(!fresh.stats.reused, 'the reference kept its selection');
        assert.ok(sameTiles(a, b), `frame ${f}: the kept selection (${a.length} tiles) is not the fresh one (${b.length})`);
        assert.deepEqual(written.get(draw.batch), written.get(fresh.batch), `frame ${f}: the instances drawn differ`);
        assert.equal(draw.stats.morphingTiles, fresh.stats.morphingTiles, `frame ${f}: morphingTiles`);
        if (draw.stats.reused) keptFrames++;
    }
    console.log(`        TS6: ${frames} frames, ${keptFrames} drawn from a kept selection; ${events} times tiles came and went`);
    assert.ok(keptFrames > 100 && keptFrames < frames - 50, `${keptFrames} of ${frames} frames kept: the walk does not test both`);
    draw.destroy(); fresh.destroy();
});

test('TS7: a tile come or gone, a move past the margin or another cell ends a kept selection; kept and without a camera, no instance is written (NG-36)', async () => {
    const { draw, written, writes } = await twins();
    // off the dyadic grid: at (512, ·, 512) a node's box lies exactly on a range, and the margin is truly 0
    const cell = { x: 0n, y: 0n, z: 0n }, local = [517.3, 90.7, 509.1];
    const keys = stream(cell, local, draw);
    const camera = new Camera(60, 16 / 9, 0.5, 6000);
    camera.updateView(local, [512, 60, -400]);
    const first = draw.view(cell, local);
    assert.equal(draw.stats.reused, false);
    const n0 = writes.get(draw.batch);
    // still: kept, the same array, nothing written
    assert.equal(draw.view(cell, local), first);
    assert.equal(draw.stats.reused, true);
    assert.equal(writes.get(draw.batch), n0, 'a kept selection without a camera wrote its instances again');
    // a millimetre: kept
    draw.view(cell, [local[0] + 0.001, local[1], local[2]]);
    assert.equal(draw.stats.reused, true, 'a millimetre ended the selection');
    // with a camera: kept, but culled each frame, so a turn changes what the colour batch draws
    draw.view(cell, local, { camera });
    const ahead = records(written.get(draw.batch));
    assert.equal(draw.stats.reused, true);
    camera.updateView(local, [512, 60, 1400]);
    draw.view(cell, local, { camera });
    const behind = records(written.get(draw.batch));
    assert.ok(draw.stats.reused && behind.length === draw.stats.colorTiles && behind.join() !== ahead.join(), 'the culls did not follow the turn');
    // without the camera again: every instance written once more, then not
    const n1 = writes.get(draw.batch);
    draw.view(cell, local);
    assert.equal(writes.get(draw.batch), n1 + 1, 'after a culled frame, the full instances were not written');
    assert.equal(written.get(draw.batch).length, first.length * STRIDE);
    draw.view(cell, local);
    assert.equal(writes.get(draw.batch), n1 + 1);
    // a tile come: selected again
    const resident = draw.stats.residentTiles;
    draw.setTile(tileOf({ column: { x: 3n, z: 3n }, level: 0, i: 0, j: 0 }));
    draw.view(cell, local);
    assert.equal(draw.stats.reused, false, 'a tile come did not end the selection');
    // and gone, named with numbers for its column, as 1.3.3's string keys allowed: selected again
    draw.removeTile({ column: { x: 3, z: 3 }, level: 0, i: 0, j: 0 });
    assert.equal(draw.stats.residentTiles, resident, 'a column given in numbers did not find its tile');
    draw.view(cell, local);
    assert.equal(draw.stats.reused, false, 'a tile gone did not end the selection');
    // the margin as selectTiles reports it for the draw's own tiles and bounds (each column's tiles' heights, as only
    // tiles were added there); half of it keeps the selection, one and a half does not
    const bounds = c => {
        let lo = Infinity, hi = -Infinity;
        for (const key of keys.values()) if (key.column.x === c.x && key.column.z === c.z) { const t = tileOf(key); lo = Math.min(lo, t.min); hi = Math.max(hi, t.max); }
        return [lo, hi];
    };
    const report = { margin: NaN };
    selectTiles({ cellSize: L, finestLevel: K, ranges, radius: 1 }, { cell, x: local[0], y: local[1], z: local[2] },
        (c, k, i, j) => keys.has(keyName({ column: c, level: k, i, j })), bounds, report);
    assert.ok(report.margin > 0.01 && report.margin < 100, `margin ${report.margin}`);
    // (the selection kept now is the one made at `local` just above, after the tile went)
    draw.view(cell, [local[0], local[1] + report.margin * 0.5, local[2]]);
    assert.equal(draw.stats.reused, true, 'a move of half the margin ended the selection');
    draw.view(cell, [local[0], local[1] + report.margin * 1.5, local[2]]);
    assert.equal(draw.stats.reused, false, 'a move past the margin kept the selection');
    // another cell, the same position in it, right after a view at that position, which a kept selection would answer
    draw.view(cell, local);
    draw.view({ x: 1n, y: 0n, z: 0n }, local);
    assert.equal(draw.stats.reused, false, 'another cell kept the selection');
    draw.destroy();
});

// ---------------------------------------------------------------------------------------------------------------
// S4, NG-39 (docs/terrain-streaming-requests-design.md §6.3): the ranges scaled while the draw runs
//   TS8  setRangeScale(s) selects and writes the bands as a draw created with the ranges times s does, byte for byte;
//        draw.ranges gives them, frozen; it ends a kept selection; and it refuses a scale outside 1/8 to 8
// ---------------------------------------------------------------------------------------------------------------
test('TS8: setRangeScale selects and writes its bands as a draw created with the scaled ranges, ends a kept selection, and refuses outside 1/8 to 8 (NG-39)', async () => {
    const { engine, pass } = await setup();
    // the uniform each draw last wrote, from the mock queue
    const uniforms = new Map(), queue = engine.device.queue, write = queue.writeBuffer.bind(queue);
    queue.writeBuffer = (buffer, offset, data, ...rest) => {
        if (buffer.label === 'terrain uniforms') uniforms.set(buffer, Array.from(new Uint8Array(data.slice(0))));
        return write(buffer, offset, data, ...rest);
    };
    const uniformOf = d => uniforms.get(d.ubo);
    const times = s => ranges.map(r => r * s);
    const draw = await TerrainDraw.create(engine, pass, { recipe: RECIPE, atlasTiles: 1024 });
    const twins = new Map();
    for (const s of [1, 1.5, 0.7, 2.25]) twins.set(s, await TerrainDraw.create(engine, pass, { recipe: RECIPE, atlasTiles: 1024, ranges: times(s) }));
    const poses = [[517.3, 90.7, 509.1], [120.4, 210.2, 880.9], [1000.5, 40.3, 30.2]];
    for (const p of poses) stream({ x: 0n, y: 0n, z: 0n }, p, draw, ...twins.values());
    // the refusals, by name, and nothing changed by them
    for (const bad of [0, -1, NaN, Infinity, 0.1, 9, 8.000001]) {
        assert.throws(() => draw.setRangeScale(bad), e => e instanceof RangeError && e.message === `TerrainDraw.setRangeScale: ${bad} is not from 1/8 to 8.`, `${bad} was not refused`);
    }
    assert.deepEqual(draw.ranges, ranges);
    let compared = 0;
    for (const s of [1.5, 0.7, 2.25, 1]) {
        draw.setRangeScale(s);
        assert.deepEqual(draw.ranges, times(s));
        assert.ok(Object.isFrozen(draw.ranges), 'draw.ranges can be changed from outside');
        const twin = twins.get(s);
        for (const p of poses) {
            const a = draw.view({ x: 0n, y: 0n, z: 0n }, p), b = twin.view({ x: 0n, y: 0n, z: 0n }, p);
            assert.ok(sameTiles(a, b), `scale ${s}: ${a.length} tiles against the twin's ${b.length}`);
            assert.deepEqual(uniformOf(draw), uniformOf(twin), `scale ${s}: the uniform (its bands) is not the twin's`);
            assert.equal(draw.stats.morphingTiles, twin.stats.morphingTiles);
            compared++;
        }
    }
    // the scales select differently (or the comparison above is vacuous)
    const counts = [...twins.entries()].map(([s, d]) => [s, d.view({ x: 0n, y: 0n, z: 0n }, poses[0]).length]);
    assert.ok(new Set(counts.map(c => c[1])).size >= 3, `the scales select alike: ${JSON.stringify(counts)}`);
    // a kept selection ends at a new scale
    draw.view({ x: 0n, y: 0n, z: 0n }, poses[0]);
    draw.view({ x: 0n, y: 0n, z: 0n }, poses[0]);
    assert.equal(draw.stats.reused, true);
    draw.setRangeScale(1.02);
    draw.view({ x: 0n, y: 0n, z: 0n }, poses[0]);
    assert.equal(draw.stats.reused, false, 'a new scale kept the old selection');
    console.log(`        TS8: ${compared} views at four scales equal to their twins'; tiles at scales 1, 1.5, 0.7, 2.25: ${counts.map(c => c[1]).join(', ')}`);
    draw.destroy();
    for (const d of twins.values()) d.destroy();
});

// ---------------------------------------------------------------------------------------------------------------
// S5, NG-35 (docs/terrain-streaming-requests-design.md §5): a split made by an arrival morphs in
//   TS9   selectTiles' hooks: `waiting` names exactly the leaves within their split range; with `whole` absent the
//         selection is 1.3.3's; a node `whole` holds is never split; the margin still holds
//   TS10  the draw: a node waiting for a child, the child come: the node splits and fades while its children stay
//         whole (A-I3); each tile lists exactly the regions at its level or the one above whose closed boxes meet its
//         own; the floor eases from 1 to 0 over arrivalMorph; the region's end lets the children split, and they fade in
//         turn; at the end the draw selects what a draw without the fade does
//   TS11  no region from a split by distance alone; nothing new with arrivalMorph 0; the refusals; the shaders
// ---------------------------------------------------------------------------------------------------------------
/** A node's distance from the camera, as selectTiles measures it (its box with the column's height bounds). */
function nodeDistance(L, view, t, hb) {
    const yBase = Number(view.cell.y) * L, ylo = hb[0] - yBase - view.y, yhi = hb[1] - yBase - view.y;
    const dy = ylo > 0 ? ylo : yhi < 0 ? -yhi : 0;
    const T = L / (1 << t.level), x0 = t.dx * L - view.x + t.i * T, z0 = t.dz * L - view.z + t.j * T;
    const ex = x0 > 0 ? x0 : x0 + T < 0 ? -(x0 + T) : 0, ez = z0 > 0 ? z0 : z0 + T < 0 ? -(z0 + T) : 0;
    return Math.sqrt(ex * ex + dy * dy + ez * ez);
}

test('TS9: selectTiles\' waiting names exactly the leaves within their split range, whole holds a node unsplit, and neither changes 1.3.3\'s selection when whole is absent (NG-35)', () => {
    let seed = 0x7a17;
    const U = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    const pick = a => a[Math.floor(U() * a.length)];
    const hash = (...v) => { let h = 2166136261; for (const x of v) { const s = String(x); for (let q = 0; q < s.length; q++) h = Math.imul(h ^ s.charCodeAt(q), 16777619); } return (h >>> 0) / 4294967296; };
    let reported = 0, heldWhole = 0, moves = 0;
    for (let run = 0; run < 600; run++) {
        const L = pick([64, 256, 1024]), K = 1 + Math.floor(U() * 6), R = Math.floor(U() * 3);
        const ranges = terrainRanges(K, pick([8, 16, 32, 64]) * (0.5 + U()));
        const cell = { x: BigInt(Math.floor((U() - 0.5) * 1e5)), y: 0n, z: BigInt(Math.floor((U() - 0.5) * 1e5)) };
        const view = { cell, x: U() * L, y: U() * L * 0.2, z: U() * L };
        const pKid = U() < 0.3 ? 1 : 0.5 + U() * 0.5, pWhole = U() < 0.5 ? 0 : U() * 0.3, salt = U();
        const resident = (c, k, i, j) => k === 0 || hash(salt, c.x, c.z, k, i, j) < pKid;
        const bounds = c => { const h = (hash(salt + 1, c.x, c.z) - 0.2) * L * 0.1; return [h, h + hash(salt + 2, c.x, c.z) * L * 0.1]; };
        const whole = (c, k, i, j) => hash(salt + 3, c.x, c.z, k, i, j) < pWhole;
        const opts = { cellSize: L, finestLevel: K, ranges, radius: R };
        const named = new Set(), held = new Set();
        const report = { margin: NaN, waiting: (c, k, i, j) => named.add(`${c.x},${c.z},${k},${i},${j}`) };
        if (pWhole > 0) report.whole = (c, k, i, j) => { const w = whole(c, k, i, j); if (w) held.add(`${c.x},${c.z},${k},${i},${j}`); return w; };
        const tiles = selectTiles(opts, view, resident, bounds, report);
        if (pWhole === 0) assert.ok(sameTiles(tiles, ref.selectTiles(opts, view, resident, bounds)), `run ${run}: the hooks changed the selection`);
        // exactly the leaves in range: a leaf in range that is not named would have split; a named node is such a leaf
        const inRange = new Set(tiles.filter(t => t.level < K && nodeDistance(L, view, t, bounds(t.column)) < ranges[t.level + 1]).map(t => `${t.column.x},${t.column.z},${t.level},${t.i},${t.j}`));
        assert.deepEqual([...named].sort(), [...inRange].sort(), `run ${run}: waiting named ${named.size} nodes, ${inRange.size} leaves are in range`);
        // a node whole held is not split: it is a leaf, or under one
        const leaves = new Set(tiles.map(t => `${t.column.x},${t.column.z},${t.level},${t.i},${t.j}`));
        for (const h of held) {
            const [x, z, k, i, j] = h.split(','), level = +k;
            let covered = false;
            for (let q = level; q >= 0 && !covered; q--) covered = leaves.has(`${x},${z},${q},${+i >> (level - q)},${+j >> (level - q)}`);
            assert.ok(covered, `run ${run}: node ${h}, held whole, was split`);
        }
        reported += named.size; heldWhole += held.size;
        // the margin holds with the hooks given
        if (report.margin > 0 && report.margin < Infinity) {
            const d = report.margin * 0.9, th = U() * Math.PI * 2;
            const m = { cell, x: view.x + d * Math.cos(th), y: view.y, z: view.z + d * Math.sin(th) };
            if (m.x >= 0 && m.x < L && m.z >= 0 && m.z < L) {
                moves++;
                assert.ok(sameTiles(selectTiles(opts, m, resident, bounds, pWhole > 0 ? { margin: 0, whole } : undefined), tiles), `run ${run}: a move inside the margin changed the selection`);
            }
        }
    }
    console.log(`        TS9: 600 selections; ${reported} nodes named waiting, each a leaf in range; ${heldWhole} held whole, none split; ${moves} moves inside the margin`);
    assert.ok(reported > 1000 && heldWhole > 200 && moves > 100);
});

/** A draw with the queue's writes to its regions and lists watched, and what it last wrote to its colour batch. */
async function fadeSetup(arrivalMorph) {
    const { engine, pass, cascadePasses, written } = await setup();
    const writes = new Map(), queue = engine.device.queue, write = queue.writeBuffer.bind(queue);
    queue.writeBuffer = (buffer, offset, data, dataOffset = 0, size) => {
        if (buffer.label === 'terrain regions' || buffer.label === 'terrain region lists') {
            const bytes = new Uint8Array(data instanceof ArrayBuffer ? data : data.buffer, dataOffset, size ?? undefined);
            writes.set(buffer.label, bytes.slice());
        }
        return write(buffer, offset, data, dataOffset, size);
    };
    const draw = await TerrainDraw.create(engine, pass, { recipe: RECIPE, atlasTiles: 1024, arrivalMorph });
    return { engine, pass, cascadePasses, written, writes, draw };
}
const listsOf = (draw, written, writes) => {
    const words = written.get(draw.batch), lists = writes.get('terrain region lists') ? new Uint32Array(writes.get('terrain region lists').buffer) : new Uint32Array(0);
    return Array.from({ length: words.length / STRIDE }, (_, q) => {
        const word = words[q * STRIDE + 5], first = word >>> 8, count = word & 255;
        return Array.from(lists.subarray(first, first + count));
    });
};

test('TS10: a node waiting for a child splits when it comes and fades in, its children held whole; each tile lists the regions that touch it; the fade passes down a level at a time (NG-35)', async () => {
    const { draw, written, writes } = await fadeSetup(0.3);
    const { draw: plain } = await fadeSetup(0);
    const cell = { x: 0n, y: 0n, z: 0n }, local = [517.3, 60.7, 509.1];
    const keys = stream(cell, local, draw, plain);
    // n: the level-3 node holding the camera; its four children withheld, its grandchildren resident
    const T3 = L / 8, ni = Math.floor(local[0] / T3), nj = Math.floor(local[2] / T3);
    const kids = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([a, b]) => ({ column: { x: 0n, z: 0n }, level: 4, i: 2 * ni + a, j: 2 * nj + b }));
    for (const k of kids) { assert.ok(keys.has(keyName(k)), 'the cover lacks a child of n'); draw.removeTile(k); plain.removeTile(k); }
    const at = t => draw.view(cell, local, { time: t });
    const has = (tiles, level, i, j) => tiles.some(t => t.column.x === 0n && t.column.z === 0n && t.level === level && t.i === i && t.j === j);
    let tiles = at(10);
    assert.ok(has(tiles, 3, ni, nj) && draw.stats.fading === 0, 'n is not drawn whole while a child is missing');
    for (const k of kids) { draw.setTile(tileOf(k)); plain.setTile(tileOf(k)); }
    tiles = at(10.1);
    // the regions as the draw wrote them: each a box (cell-relative), its fading level and its floor
    const regionsNow = () => {
        const data = new Float32Array(writes.get('terrain regions').buffer);
        return Array.from({ length: draw.stats.fading }, (_, q) => ({ box: Array.from(data.subarray(q * 8, q * 8 + 4)), level: data[q * 8 + 4], floor: data[q * 8 + 5] }));
    };
    let regions = regionsNow();
    const x0 = ni * T3, z0 = nj * T3, mine = regions.findIndex(g => g.level === 4 && g.box.join() === [x0, z0, x0 + T3, z0 + T3].join());
    assert.ok(mine >= 0, `the arrival made no region for n: ${JSON.stringify(regions)}`);
    // any other region is a split the balance held back while n was whole, released now; it fades too
    for (const k of kids) assert.ok(has(tiles, 4, k.i, k.j), `child (${k.i}, ${k.j}) is not drawn whole while n fades`);
    const plainTiles = plain.view(cell, local);
    assert.ok(plainTiles.some(t => t.level === 5 && t.i >> 2 === ni && t.j >> 2 === nj), "without the fade n's grandchildren are not drawn: the deferral is not tested");
    // the lists: each tile lists exactly the regions at its level or the one above whose closed boxes meet its own
    const lists = listsOf(draw, written, writes);
    let listing = 0;
    tiles.forEach((t, q) => {
        const T = L / (1 << t.level), tx = t.dx * L + t.i * T, tz = t.dz * L + t.j * T;
        const want = regions.flatMap((g, r) => (g.level === t.level || g.level === t.level - 1) && g.box[0] <= tx + T && tx <= g.box[2] && g.box[1] <= tz + T && tz <= g.box[3] ? [r] : []);
        assert.deepEqual(lists[q], want, `tile ${q} (level ${t.level}, ${t.i}, ${t.j}) lists ${JSON.stringify(lists[q])}, not ${JSON.stringify(want)}`);
        listing += want.length > 0 ? 1 : 0;
    });
    assert.ok(regions.every(g => g.floor === 1), 'a floor does not start at 1');
    // halfway: kept, every floor at a half (smoothstep's middle); then at 0.23 s
    at(10.25);
    assert.ok(draw.stats.reused && regionsNow().every(g => Math.abs(g.floor - 0.5) < 1e-6), `halfway: kept ${draw.stats.reused}, floors ${regionsNow().map(g => g.floor)}`);
    at(10.33);
    const eased = 1 - ((0.23 / 0.3) ** 2) * (3 - 2 * (0.23 / 0.3));
    assert.ok(regionsNow().every(g => Math.abs(g.floor - eased) < 1e-6), `the floors at 0.23 s: ${regionsNow().map(g => g.floor)} against ${eased}`);
    const first = regions.length;
    // their end: n's children split, each an arrival in turn
    tiles = at(10.4);
    assert.ok(!draw.stats.reused, "the regions' end kept the selection");
    const split = kids.filter(k => !has(tiles, 4, k.i, k.j)).length;
    regions = regionsNow();
    const kidsFading = kids.filter(k => regions.some(g => g.level === 5 && g.box[0] === k.i * T3 / 2 && g.box[1] === k.j * T3 / 2)).length;
    assert.ok(split > 0 && kidsFading === split, `${split} children split, ${kidsFading} of them fading`);
    // and at the last end, the selection is the one without the fade
    tiles = at(11);
    assert.equal(draw.stats.fading, 0);
    assert.ok(sameTiles(tiles, plain.view(cell, local)), 'after the fades, the selection is not the one without them');
    console.log(`        TS10: ${first} regions at the arrival (n's and the balance's), ${listing} tiles listing one; after them, ${split} children split and faded in their turn`);
    draw.destroy(); plain.destroy();
});

test('TS11: a split by distance makes no region; arrivalMorph 0 adds nothing; refusals; the shaders (NG-35)', async () => {
    const { engine, pass, written, writes, draw } = await fadeSetup(0.3);
    const cell = { x: 0n, y: 0n, z: 0n };
    // every tile of a walk's covers resident, then the walk: each split is by distance
    const walk = Array.from({ length: 30 }, (_, k) => [100 + k * 12.7, 45 + k * 0.5, 300 + k * 9.1]);
    for (const p of walk) stream(cell, p, draw);
    let splits = 0, before = null;
    for (const [k, p] of walk.entries()) {
        const tiles = draw.view(cell, p, { time: k / 60 });
        if (before) splits += tiles.filter(t => !before.has(keyName({ column: t.column, level: t.level, i: t.i, j: t.j }))).length;
        before = new Set(tiles.map(t => keyName({ column: t.column, level: t.level, i: t.i, j: t.j })));
        assert.equal(draw.stats.fading, 0, `step ${k}: a split by distance made a region`);
    }
    assert.ok(splits > 20, `${splits} new tiles over the walk: the walk does not split`);
    // arrivalMorph 0: no buffers, every list word 0, the shaders without the fade
    const off = await TerrainDraw.create(engine, pass, { recipe: RECIPE, atlasTiles: 1024 });
    for (const p of walk.slice(0, 3)) stream(cell, p, off);
    off.view(cell, walk[0]);
    const words = written.get(off.batch);
    for (let q = 0; q < words.length / STRIDE; q++) assert.equal(words[q * STRIDE + 5], 0);
    assert.equal(off.stats.fading, 0);
    // the refusals
    for (const bad of [-0.1, 2.5, NaN]) {
        await assert.rejects(TerrainDraw.create(engine, pass, { recipe: RECIPE, arrivalMorph: bad }), e => e instanceof RangeError && e.message === `TerrainDraw: arrivalMorph ${bad} is not from 0 to 2 seconds.`);
    }
    // the shaders: the colour and caster pipelines read the regions with arrivalMorph, and never without
    const codes = [];
    const compile = engine.compileRenderPipelineAsync.bind(engine);
    engine.compileRenderPipelineAsync = (p, cfg) => { codes.push([cfg.label, cfg.shaderCode]); return compile(p, cfg); };
    const { cascadePasses } = await setup();
    const shadows = standIn(cascadePasses, engine, null);
    const on = await TerrainDraw.create(engine, pass, { recipe: RECIPE, arrivalMorph: 0.2 });
    await on.casters(shadows);
    const plainDraw = await TerrainDraw.create(engine, pass, { recipe: RECIPE });
    await plainDraw.casters(standIn(cascadePasses, engine, null));
    const [colourOn, casterOn, colourOff, casterOff] = codes.map(c => c[1]);
    for (const c of [colourOn, casterOn]) assert.ok(/@group\(1\) @binding\(7\) var<storage, read> regions/.test(c) && /m = max\(m, f\.y\)/.test(c), 'a pipeline with arrivalMorph does not read the regions');
    for (const c of [colourOff, casterOff]) assert.ok(!/regions/.test(c), 'a pipeline without arrivalMorph reads regions');
    assert.ok(writes.size === 0 || draw.stats.fading === 0);
    draw.destroy(); off.destroy(); on.destroy(); plainDraw.destroy();
});

test('TS12: a region ends when its node merges mid-fade, or when the camera leaves its column\'s neighbourhood (NG-35)', async () => {
    const { draw, writes } = await fadeSetup(0.3);
    const cell = { x: 0n, y: 0n, z: 0n }, local = [517.3, 60.7, 509.1];
    stream(cell, local, draw);
    const T3 = L / 8, ni = Math.floor(local[0] / T3), nj = Math.floor(local[2] / T3);
    const kids = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([a, b]) => ({ column: { x: 0n, z: 0n }, level: 4, i: 2 * ni + a, j: 2 * nj + b }));
    for (const k of kids) draw.removeTile(k);
    draw.view(cell, local, { time: 10 });
    for (const k of kids) draw.setTile(tileOf(k));
    draw.view(cell, local, { time: 10.1 });
    const boxes = () => {
        const data = new Float32Array(writes.get('terrain regions').buffer);
        return Array.from({ length: draw.stats.fading }, (_, q) => Array.from(data.subarray(q * 8, q * 8 + 5)).join());
    };
    const nBox = [ni * T3, nj * T3, (ni + 1) * T3, (nj + 1) * T3, 4].join();
    const before = draw.stats.fading;
    assert.ok(boxes().includes(nBox), 'no region for n');
    // a child goes mid-fade: n is drawn whole again, and its region ends; the others go on
    draw.removeTile(kids[0]);
    const tiles = draw.view(cell, local, { time: 10.15 });
    assert.ok(tiles.some(t => t.level === 3 && t.i === ni && t.j === nj), 'n is not drawn whole after its child went');
    assert.ok(!boxes().includes(nBox) && draw.stats.fading < before, `n's region outlived its split: ${draw.stats.fading} of ${before} left`);
    // far away, in another cell: no region's column is in the neighbourhood
    draw.view({ x: 9n, y: 0n, z: 9n }, local, { time: 10.2 });
    assert.equal(draw.stats.fading, 0, 'regions outlived their columns\' neighbourhood');
    draw.destroy();
});
