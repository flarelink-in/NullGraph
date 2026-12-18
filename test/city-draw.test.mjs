// null-graph/city/draw (docs/city-district-design.md §6.11, G3), headless: the packer, the bundles, and the draw on a mock
// device that records what it is asked (the pipelines compiled, the bind groups made, every buffer's bytes as written, the
// buffers destroyed). The device half is test/city-gpu/run.js. Each check was seen failing first: test/city-draw-mutants.mjs.
//   DH9   the draw imports no district layout and no terrain generation (FH9, in city.test.mjs, skips draw/)
//   DH10  city/draw alone carries no layout and no terrain generation; packBoxes alone no GPU code; an app importing
//         neither carries none of the draw; the size line
//   PK1   packBoxes: each row byte for byte against one written from §6.11's words; each page's box the least f32 box
//         holding its rows' boxes widened by δ; the same bytes packed in a worker; Y1's slabs and bases among the rows,
//         and Y2's block slabs and pillars
//   PK2   packBoxes' refusals, each naming the box (or Y1's slab, Y2's block slab or pillar) by its key
//   DH17a the pipelines compiled once: four at create, one at casters however many calls overlap, none after
//   DH17b the groups bound, the batches' indirect arguments, the cube, the stages' dispatches
//   DH17c the rows, pages and uniform on the device: each column's rows at its pages, the lowest free pages first, the
//         entries, the high water mark, replaced, emptied and removed columns, rows from a worker; the offsets; a rebase
//         writing the uniform alone
//   DH17d every refusal by name, before anything is compiled, allocated or written
//   DH17e destroy frees the draw's own buffers and no other, removes its batches, disables and forgets its stages, also
//         during the casters' compile
//   DH17f the facade's bindings: refused by name, emitted, kept in the layout, bound at their group, none in the casters
//   DH17g the WGSL: each shader parses, and its structs lie where packBoxes and the draw write them
//
//   npm run test:city (this file alone: node --test test/city-draw.test.mjs)

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import { WgslReflect } from '../node_modules/wgsl_reflect/wgsl_reflect.module.js';

globalThis.GPUBufferUsage = globalThis.GPUBufferUsage ?? {
    MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32,
    UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512,
};
globalThis.GPUTextureUsage = globalThis.GPUTextureUsage ?? {
    COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16,
};
globalThis.GPUShaderStage = globalThis.GPUShaderStage ?? { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUMapMode = globalThis.GPUMapMode ?? { READ: 1, WRITE: 2 };

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { NullGraph } = await import('../dist/index.js');
const D = await import('../dist/city-draw.js');
const city = await import('../dist/city.js');
const F = await import('./fixtures/district-fixtures.mjs');

const L = 1024;
const C0 = { x: 0n, z: 0n }, C1 = { x: 1n, z: 0n }, C2 = { x: -1n, z: 5n }, C3 = { x: 7n, z: -2n };

/** n boxes made by hand, turned and sized by k, at places reaching the rules' edges ([−L, 2L), parts above 255, wide seeds). */
function made(n, salt = 0) {
    const out = [];
    for (let k = 0; k < n; k++) {
        const a = k * 0.37 + salt;
        out.push({
            key: { district: { i: BigInt(salt), j: -3n }, n: k % 7, l: k % 5, side: k % 4, s: k, part: k % 300 },
            x: -1024 + ((k * 977 + salt * 131) % 3072) + 0.37, y: ((k * 13) % 200) - 100.25, z: ((k * 541 + salt) % 3072) - 1024 + 0.11,
            half: [1 + (k % 23) * 0.75, 1 + (k % 17) * 1.25, (k % 11) * 1.75], axis: [Math.cos(a), Math.sin(a)], style: k % 256, seed: (k * 2654435761 + salt) >>> 0,
        });
    }
    return out;
}
/** Boxes at the rules' very edges: axes along the axes and off unit by up to 2^−10, no extent, x and z at −L and just below 2L, y at ±2^20. */
const EDGES = [
    [-1024, 0, -1024, [0, 0, 0], [1, 0]], [2047.9999, 1, 2047.9999, [5, 5, 5], [0, 1]], [10, -1048576, 10, [3, 4, 0], [-1, 0]],
    [20, 1048566, 20, [3, 4, 5], [0, -1]], [30, 2, 30, [1, 2, 3], [1.0009, 0]], [40, 3, 40, [1e6, 2, 3], [0.6, 0.8]],
    [50, 4, 50, [2, 3, 4], [Math.SQRT1_2, -Math.SQRT1_2]], [60, -5.5, 60, [0.001, 0.002, 1e5], [-0.8, -0.6]],
].map(([x, y, z, half, axis], k) => ({ key: { district: { i: 9n, j: 9n }, n: 0, l: 0, side: 0, s: k, part: k * 100 }, x, y, z, half, axis, style: 255 - k, seed: 0xffffffff - k }));

let layoutBoxes = null;
/** A real column's boxes: G2's lots fixture at column (0, 0). */
const real = () => (layoutBoxes ??= F.makeDistricts(city, F.lotsRecipe()).cell(C0).boxes);
/** Y1: a decked column's boxes (their bases part 128) and slabs (part 0), in one list as a game would draw them. */
let deckRecords = null;
const decked = () => (deckRecords ??= (cell => [...cell.boxes, ...cell.slabs])(F.makeDistricts(city, F.decksRecipe()).cell(C0)));
/** Y2: a roofed column's boxes (bases parts 128 and 129), slabs (street and block) and pillars, in one list. */
let roofRecords = null;
const roofed = () => (roofRecords ??= (cell => [...cell.boxes, ...cell.slabs, ...cell.pillars])(F.makeDistricts(city, F.roofedRecipe()).cell(C0)));

// ---------------------------------------------------------------------------------------------------------------
// The mock device
// ---------------------------------------------------------------------------------------------------------------

/** A device that records what the engine and the draw ask of it: pipelines, bind groups, each buffer's bytes as written. */
function mockDevice(limits = {}) {
    const rec = { pipelines: [], buffers: [], bindGroups: [], destroyed: new Set(), writes: [] };
    const pipeline = (kind, d) => { rec.pipelines.push({ kind, label: d.label, d }); return { descriptor: d, getBindGroupLayout: group => ({ group, of: d.label }) }; };
    const device = {
        features: new Set(), adapterInfo: { vendor: 'mock' },
        limits: { maxTextureArrayLayers: 256, maxComputeWorkgroupsPerDimension: 65535, maxBindGroups: 4, maxStorageBufferBindingSize: 134217728, maxBufferSize: 268435456, ...limits },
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
        createBindGroup: d => { rec.bindGroups.push(d); return { descriptor: d }; },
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
                rec.writes.push({ buffer, offset, size: src.length });
            },
            writeTexture() {}, submit() {},
        },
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
    const target = name => engine.createPass({ name, isMainScreenPass: false, colorAttachments: [{ view: {}, loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment: { view: {}, depthLoadOp: 'clear', depthStoreOp: 'store' } });
    const pass = target('scene'), cascades = [target('cascade 0'), target('cascade 1')];
    const cams = [0, 1].map(k => mock.device.createBuffer({ label: `cascade ${k} camera`, size: 432, usage: GPUBufferUsage.UNIFORM }));
    /** Enough of a Phase 1 ShadowSystem for the draw: two cascades, and the receiver's three entries from a base. */
    const shadows = {
        isAtlas: false,
        receiverEntries: base => [0, 1, 2].map(i => ({ binding: base + i, resource: { shadow: i } })),
        getCascade: k => { if (k > 1) throw new Error(`ShadowSystem: cascade ${k} does not exist`); return { pass: cascades[k], camera: cams[k] }; },
    };
    return { mock, engine, pass, cascades, cams, shadows, camera: engine.ctx.cameraUniformBuffer };
}

/** The draw's buffer with this label, made after `from` (the mock's buffer count when the draw was made). */
const bufferOf = (mock, label, from = 0) => {
    const found = mock.rec.buffers.slice(from).filter(b => b.label === label);
    assert.equal(found.length, 1, `one buffer labelled "${label}"`);
    return found[0];
};
const dv = b => new DataView(b.bytes.buffer);

// ---------------------------------------------------------------------------------------------------------------
// DH9, DH10
// ---------------------------------------------------------------------------------------------------------------

test('DH9: the draw imports no district layout and no terrain generation: its values come from itself, the shadows\' chunks and the camera\'s WGSL', () => {
    const dir = join(root, 'src', 'extras', 'city', 'draw');
    const allowed = new Set(['./pack', './shaders', './draw', '../../shadows/shadowShaders', '../../../core/cameraLayout']);
    const found = [];
    for (const f of readdirSync(dir).filter(f => f.endsWith('.ts'))) {
        const text = readFileSync(join(dir, f), 'utf8');
        for (const m of text.matchAll(/^(import|export)\s+(type\s+)?[^;]*?from\s+'([^']+)'/gms)) {
            if (m[2]) continue;                                                    // a type alone: erased
            const spec = m[3], values = m[0].replace(/\btype\s+\w+\s*,?/g, '');
            if (!allowed.has(spec) && /\{\s*\w/.test(values)) found.push(`${f}: ${m[0].replace(/\s+/g, ' ')}`);
        }
    }
    assert.deepEqual(found, []);
});

test('DH10: city/draw alone carries no layout and no terrain generation; packBoxes alone no GPU code; an app importing neither none of the draw; the size line', async () => {
    const bundle = async contents => (await build({ stdin: { contents, resolveDir: root, loader: 'js' }, bundle: true, minify: true, write: false, format: 'esm', logLevel: 'silent' })).outputFiles[0];
    const alone = await bundle(`export * from './dist/city-draw.js';`);
    assert.ok(/cityFacade/.test(alone.text) && /packBoxes/.test(alone.text), 'the draw is not in null-graph/city/draw');
    assert.ok(!/DistrictLayout|ABRK|roadFromPolyline|caps\.props/.test(alone.text), 'the layout in null-graph/city/draw');
    assert.ok(!/sampleHeight|sampleGradient|columnBounds|makeTile|TerrainSurface|selectTiles|TerrainDraw/.test(alone.text), 'the terrain in null-graph/city/draw');
    const pack = await bundle(`import { packBoxes } from './dist/city-draw.js'; console.log(packBoxes);`);
    assert.ok(!/GPUBufferUsage|createBuffer|createRenderPipeline|@compute|@vertex|@fragment|cityFacade|CAMERA|Camera/.test(pack.text), 'GPU code with packBoxes alone');
    for (const app of [`import { NullGraph } from './dist/index.js'; console.log(NullGraph);`, `import { DistrictLayout } from './dist/city.js'; console.log(DistrictLayout);`]) {
        assert.ok(!/cityFacade|packBoxes|CityDraw/.test((await bundle(app)).text), `the draw in an app that does not import it: ${app}`);
    }
    const gz = gzipSync(alone.contents).length;
    console.log(`        DH10: null-graph/city/draw ${alone.contents.length} B min, ${gz} B min+gzip; packBoxes alone ${gzipSync(pack.contents).length} B min+gzip`);
    assert.ok(gz <= CITY_DRAW_LINE, `null-graph/city/draw is ${gz} B min+gzip, above its ${CITY_DRAW_LINE} B line`);
});
// The line: about 9% above the 11,030 B measured at G3's build; set by the user 2026-12-16 ("12,000 B (Recommended)").
const CITY_DRAW_LINE = Number(process.env.CITY_DRAW_LINE ?? 12000);

// ---------------------------------------------------------------------------------------------------------------
// PK1, PK2: packBoxes
// ---------------------------------------------------------------------------------------------------------------

/** §6.11's row, from its words: x, y, z, h = 2·half[2], hu, hv as f32; the axis as WGSL's pack2x16snorm; style, part (≤ 255; a slab's 0, Y1's §6.10), seed mod 2^16. */
function rowOf(b) {
    const v = new DataView(new ArrayBuffer(32));
    [b.x, b.y, b.z, 2 * b.half[2], b.half[0], b.half[1]].forEach((x, i) => v.setFloat32(4 * i, x, true));
    const snorm = a => Math.floor(0.5 + 32767 * Math.min(1, Math.max(-1, a)));
    v.setInt16(24, snorm(b.axis[0]), true); v.setInt16(26, snorm(b.axis[1]), true);
    v.setUint8(28, b.style); v.setUint8(29, Math.min(b.key.part ?? 0, 255)); v.setUint16(30, b.seed % 65536, true);
    return new Uint8Array(v.buffer);
}
const bits32 = new Float32Array(1), int32 = new Int32Array(bits32.buffer);
/** The next f32 above (up) or below an f32. */
function nextF32(v, up) {
    if (v === 0) return up ? 1.401298464324817e-45 : -1.401298464324817e-45;
    bits32[0] = v; int32[0] += (v > 0) === up ? 1 : -1;
    return bits32[0];
}
/** Each page's entry against its rows (as packed): the least f32 box holding each row's box widened by δ, its live count. */
function checkPages(packed, label) {
    const rows = new DataView(packed.rows), pages = new DataView(packed.pages);
    assert.equal(packed.pages.byteLength, Math.ceil(packed.count / 256) * 32, `${label}: one entry for each 256 rows`);
    for (let p = 0; p * 256 < packed.count; p++) {
        const n = Math.min(256, packed.count - p * 256), want = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
        const lo = [0, 4, 8].map(o => pages.getFloat32(p * 32 + o, true)), hi = [16, 20, 24].map(o => pages.getFloat32(p * 32 + o, true));
        for (let k = p * 256; k < p * 256 + n; k++) {
            const [x, y, z, h, hu, hv] = [0, 1, 2, 3, 4, 5].map(i => rows.getFloat32(k * 32 + 4 * i, true));
            const dx = Math.max(rows.getInt16(k * 32 + 24, true) / 32767, -1), dz = Math.max(rows.getInt16(k * 32 + 26, true) / 32767, -1);
            const d = 2 ** -6 + 2 ** -20 * (Math.abs(x) + Math.abs(y) + Math.abs(z) + hu + hv + h);
            const ex = Math.abs(dx) * hu + Math.abs(dz) * hv, ez = Math.abs(dz) * hu + Math.abs(dx) * hv;
            want[0] = Math.min(want[0], x - ex - d); want[1] = Math.min(want[1], y - d); want[2] = Math.min(want[2], z - ez - d);
            want[3] = Math.max(want[3], x + ex + d); want[4] = Math.max(want[4], y + h + d); want[5] = Math.max(want[5], z + ez + d);
            // and the box itself, by its corners: inside by δ at least
            for (const su of [-1, 1]) for (const sv of [-1, 1]) {
                const cx = x + su * hu * dx - sv * hv * dz, cz = z + su * hu * dz + sv * hv * dx;
                assert.ok(cx - lo[0] >= d * 0.999 && hi[0] - cx >= d * 0.999 && cz - lo[2] >= d * 0.999 && hi[2] - cz >= d * 0.999, `${label} row ${k}: a corner within δ of its page's box`);
            }
            assert.ok(y - lo[1] >= d * 0.999 && hi[1] - (y + h) >= d * 0.999, `${label} row ${k}: its base or top within δ of its page's box`);
        }
        for (let a = 0; a < 3; a++) {
            assert.ok(lo[a] <= want[a] && nextF32(lo[a], true) > want[a], `${label} page ${p}: lo[${a}] ${lo[a]} is not the greatest f32 at or below ${want[a]}`);
            assert.ok(hi[a] >= want[3 + a] && nextF32(hi[a], false) < want[3 + a], `${label} page ${p}: hi[${a}] ${hi[a]} is not the least f32 at or above ${want[3 + a]}`);
        }
        assert.equal(pages.getUint32(p * 32 + 12, true), 0, `${label} page ${p}: its slot word is 0 until the draw writes one`);
        assert.equal(pages.getUint32(p * 32 + 28, true), n, `${label} page ${p}: its live rows`);
    }
}

test('PK1: packBoxes writes each row as §6.11 words it and each page\'s box as the least f32 box holding its rows\' boxes widened by δ; a worker packs the same bytes', async () => {
    const sets = { real: real(), made: made(1500, 3), edges: EDGES, one: made(1, 7), page: made(256, 1), empty: [], decked: decked(), roofed: roofed() };
    const slabs = sets.decked.filter(b => b.key.deck !== undefined).length, bases = sets.decked.filter(b => b.key.part === 128).length;
    assert.ok(slabs > 20 && bases > 100, `the decked column holds ${slabs} slabs and ${bases} bases`);
    const blocks = sets.roofed.filter(b => b.key.block).length, pillars = sets.roofed.filter(b => typeof b.key.i === 'number').length;
    assert.ok(blocks > 10 && pillars > 100, `the roofed column holds ${blocks} block slabs and ${pillars} pillars`);
    for (const [name, boxes] of Object.entries(sets)) {
        const packed = D.packBoxes(boxes, L);
        assert.equal(packed.count, boxes.length);
        assert.equal(packed.cellSize, L);
        assert.equal(packed.rows.byteLength, boxes.length * D.CITY_ROW_BYTES);
        const rows = new Uint8Array(packed.rows);
        boxes.forEach((b, k) => assert.deepEqual(rows.subarray(k * 32, k * 32 + 32), rowOf(b), `${name} box ${k}: its row`));
        checkPages(packed, name);
    }
    assert.equal(D.CITY_PAGE_ROWS, 256); assert.equal(D.CITY_PAGE_BYTES, 32);
    // in a worker (no GPU globals there): the same bytes, the buffers transferred
    const boxes = real();
    const fromWorker = await new Promise((resolve, reject) => {
        const w = new Worker(`const { parentPort, workerData } = require('node:worker_threads');
import(workerData.url).then(D => { const r = D.packBoxes(workerData.boxes, 1024); parentPort.postMessage(r, [r.rows, r.pages]); });`,
        { eval: true, workerData: { url: pathToFileURL(join(root, 'dist', 'city-draw.js')).href, boxes } });
        w.once('message', m => { w.terminate(); resolve(m); });
        w.once('error', reject);
    });
    const here = D.packBoxes(boxes, L);
    assert.equal(fromWorker.count, here.count);
    assert.deepEqual(new Uint8Array(fromWorker.rows), new Uint8Array(here.rows));
    assert.deepEqual(new Uint8Array(fromWorker.pages), new Uint8Array(here.pages));
});

test('PK2: packBoxes refuses, naming the box by its key, a value not finite, a negative or too wide extent, an axis not unit, a place outside [−L, 2L), a y beyond 2^20 m, a style, part or seed out of range; and a cellSize not the terrain\'s', () => {
    const base = made(5, 0), key = /box 3 \(district \(0, -3\), block \(3, 3\), side 3, lot 3, part 3\)/;
    const bad = (change, re, named = key) => {
        const boxes = base.map((b, k) => (k === 3 ? { ...b, ...change(b) } : b));
        assert.throws(() => D.packBoxes(boxes, L), e => e instanceof RangeError && named.test(e.message) && re.test(e.message), JSON.stringify(change(base[3]), (k, v) => (typeof v === 'bigint' ? `${v}` : v)));
    };
    bad(() => ({ x: NaN }), /has x NaN; every value must be a finite number/);
    bad(() => ({ y: Infinity }), /has y Infinity/);
    bad(b => ({ half: [b.half[0], b.half[1], -0.5] }), /has half\[2\] -0\.5; a half extent is metres ≥ 0/);
    bad(b => ({ half: [1048577, b.half[1], b.half[2]] }), /has half\[0\] 1048577, beyond 2\^20 m/);
    bad(() => ({ axis: [1.001, 0] }), /has an axis of length 1\.001; it must be a unit vector within 2\^-10/);
    bad(() => ({ axis: [0, 0] }), /has an axis of length 0/);
    bad(() => ({ x: -1024.001 }), /lies at \(-1024\.001, .*\), outside \[−L, 2L\) = \[-1024, 2048\) of its column's corner/);
    bad(() => ({ z: 2048 }), /outside \[−L, 2L\)/);
    bad(b => ({ y: 1048570, half: [b.half[0], b.half[1], 4] }), /spans y 1048570 to 1048578, beyond ±2\^20 m/);
    bad(() => ({ y: -1048577 }), /beyond ±2\^20 m/);
    bad(() => ({ style: 256 }), /has style 256; a style is a u8/);
    bad(b => ({ key: { ...b.key, part: -1 } }), /has part -1; a part is a whole number ≥ 0/, /box 3 \(district \(0, -3\), block \(3, 3\), side 3, lot 3, part -1\)/);
    bad(() => ({ seed: 2 ** 32 }), /has seed 4294967296; a seed is a u32/);
    // Y1: a slab is named by its key
    const slab = { key: { district: { i: 4n, j: -2n }, deck: 7, street: { district: { i: 4n, j: -2n }, axis: 1, line: 5, segment: -3 } }, x: 10, y: 20, z: 30, half: [12, 4, 0.75], axis: [1, 0], style: 8, seed: 99 };
    assert.throws(() => D.packBoxes([...base, { ...slab, y: NaN }], L), e => e instanceof RangeError && /slab 5 \(district \(4, -2\), deck 7, street 1 5 -3\) has y NaN/.test(e.message));
    assert.equal(D.packBoxes([...base, slab], L).count, 6);
    // Y2: a block slab by its deck and block, a pillar by its block and place
    const floor = { key: { district: { i: 4n, j: -2n }, deck: 7, block: { n: 3, l: -1, as: 'floor' } }, x: 10, y: 20, z: 30, half: [40, 30, 0.75], axis: [1, 0], style: 8, seed: 99 };
    assert.throws(() => D.packBoxes([...base, { ...floor, y: NaN }], L), e => e instanceof RangeError && /slab 5 \(district \(4, -2\), deck 7, the floor of block \(3, -1\)\) has y NaN/.test(e.message));
    const pillar = { key: { district: { i: 4n, j: -2n }, n: 3, l: -1, i: -2, j: 1 }, x: 10, y: 20, z: 30, half: [0.75, 0.75, 6], axis: [1, 0], style: 9, seed: 5 };
    assert.throws(() => D.packBoxes([...base, { ...pillar, half: [0.75, 0.75, -1] }], L), e => e instanceof RangeError && /pillar 5 \(district \(4, -2\), block \(3, -1\), place -2 1\) has half\[2\] -1/.test(e.message));
    assert.equal(D.packBoxes([...base, floor, pillar], L).count, 7);
    assert.throws(() => D.packBoxes([{ x: 0 }], L), /packBoxes: box 0 has no half or axis/);
    assert.throws(() => D.packBoxes([null], L), /packBoxes: box 0 is not a Box record/);
    for (const c of [1000, 32, 131072, '1024']) assert.throws(() => D.packBoxes(base, c), /packBoxes: cellSize .* is not a power of two from 64 to 65536/);
    assert.throws(() => D.packBoxes('boxes', L), /boxes must be an array of Box records/);
});

// ---------------------------------------------------------------------------------------------------------------
// DH17 on the mock
// ---------------------------------------------------------------------------------------------------------------

test('DH17a: the pipelines are compiled once: the cull, the scan, the scatter and the colour at create, the caster once at casters, however many calls overlap, and none after', async () => {
    const { mock, engine, pass, shadows } = await setup();
    const p0 = mock.rec.pipelines.length;
    const draw = await D.CityDraw.create(engine, pass, { cellSize: L });
    const made3 = mock.rec.pipelines.slice(p0).map(p => `${p.kind}:${p.label}`).sort();
    assert.deepEqual(made3, ['compute:city cull', 'compute:city scan', 'compute:city scatter', 'render:city']);
    draw.setColumn(C0, made(600)); draw.setColumn(C1, real()); draw.view({ x: 3n, y: 1n, z: -2n }); draw.removeColumn(C0); draw.setColumn(C1, made(10));
    assert.equal(mock.rec.pipelines.length, p0 + 4, 'nothing compiled by setColumn, view or removeColumn');
    await Promise.all([draw.casters(shadows), draw.casters(shadows)]);
    await draw.casters(shadows);
    assert.deepEqual(mock.rec.pipelines.slice(p0 + 4).map(p => `${p.kind}:${p.label}`), ['render:city caster']);
    const caster = mock.rec.pipelines.at(-1).d;
    assert.equal(caster.fragment, undefined, 'the caster is depth-only');
    assert.equal(caster.primitive.cullMode, 'none');
    assert.equal(caster.depthStencil.depthBias, 8); assert.equal(caster.depthStencil.depthBiasSlopeScale, 3);
    assert.equal(mock.rec.pipelines.find(p => p.label === 'city').d.primitive.cullMode, 'back');
    draw.setColumn(C2, made(300)); draw.view({ x: 0n, y: 0n, z: 0n });
    assert.equal(mock.rec.pipelines.length, p0 + 5, 'nothing compiled after casters');
    draw.destroy();
});

test('DH17b: the groups bound, the batches drawn from the arguments, the cube, and the stages\' dispatches', async () => {
    const { mock, engine, pass, cascades, cams, shadows, camera } = await setup();
    const b0 = mock.rec.buffers.length, g0 = mock.rec.bindGroups.length;
    const draw = await D.CityDraw.create(engine, pass, { cellSize: L, maxBoxes: 2048, maxColumns: 8, shadows });
    const buf = label => bufferOf(mock, label, b0);
    const [rows, pages, ubo, bits, counts, list0, args, cube] = ['city rows', 'city pages', 'city uniform', 'city bits', 'city counts', 'city list 0', 'city arguments', 'city cube'].map(buf);
    const unused = [1, 2, 3, 4].map(v => buf(`city list ${v} (unused)`));
    assert.deepEqual([rows.size, pages.size, ubo.size, bits.size, counts.size, list0.size, args.size, cube.size], [2048 * 32, 8 * 32, 16 + 16 * 8, 5 * 8 * 32, 5 * 8 * 4, 2048 * 4, 100, 72]);
    const groups = () => mock.rec.bindGroups.slice(g0).map(g => ({ of: g.layout.of, group: g.layout.group, at: Object.fromEntries(g.entries.map(e => [e.binding, e.resource.buffer ?? e.resource])) }));
    const group = (of, n) => groups().filter(g => g.of === of && g.group === n).at(-1)?.at;
    assert.deepEqual(group('city', 0), { 0: camera, 1: rows, 2: pages, 3: list0 });
    assert.deepEqual(Object.keys(group('city', 1)), ['0', '3', '4', '5']);
    assert.equal(group('city', 1)[0], ubo);
    assert.deepEqual(group('city cull', 0), { 0: camera, 1: camera, 2: camera, 3: camera, 4: camera, 5: rows, 6: pages, 7: ubo, 8: bits, 9: counts });
    assert.deepEqual(group('city scan', 0), { 0: ubo, 1: counts, 2: args });
    assert.deepEqual(group('city scatter', 0), { 0: ubo, 1: bits, 2: counts, 3: list0, 4: unused[0], 5: unused[1], 6: unused[2], 7: unused[3] });
    assert.ok(new Set(unused).size === 4 && unused.every(b => b.size === 16), 'each view not cast has a small list of its own');
    // the batch: indirect, from the arguments at offset 0; the cube as its index and vertex buffer
    assert.ok(pass.batches.includes(draw.batch));
    assert.equal(draw.batch.isIndirect, true); assert.equal(draw.batch.indirectBuffer, args); assert.equal(draw.batch.indirectOffset, 0);
    assert.equal(draw.batch.indexBuffer, cube); assert.equal(draw.batch.vertexBuffer, cube); assert.equal(draw.batch.indexCount, 36); assert.equal(draw.batch.indexFormat, 'uint16');
    assert.deepEqual(Array.from(new Uint32Array(args.bytes.buffer)), [36, 0, 0, 0, 0, 36, 0, 0, 0, 0, 36, 0, 0, 0, 0, 36, 0, 0, 0, 0, 36, 0, 0, 0, 0]);
    assert.deepEqual(Array.from(new Uint16Array(cube.bytes.buffer)), Array.from({ length: 36 }, (_, i) => i));
    // the stages, in order: the cull a workgroup a page below the high water mark (1 at least); the scan one a view; the
    // scatter a row of pages for each view
    const [cull, scan, scatter] = draw.stages;
    assert.deepEqual(draw.stages.map(x => x.name), ['city cull', 'city scan', 'city scatter']);
    assert.ok(draw.stages.every(x => engine.computeStages.includes(x)));
    assert.deepEqual([cull.dispatchCount, scan.dispatchCount, scatter.dispatchCount], [[1, 1, 1], [1, 1, 1], [1, 1, 1]]);
    draw.setColumn(C0, made(600));
    assert.deepEqual([cull.dispatchCount, scan.dispatchCount, scatter.dispatchCount], [[3, 1, 1], [1, 1, 1], [3, 1, 1]]);
    // casting: the cull's cameras and the scatter's lists for two cascades, a batch in each cascade's pass
    await draw.casters(shadows);
    const lists = [1, 2].map(v => buf(`city list ${v}`));
    assert.ok(lists.every(l => l.size === 2048 * 4));
    assert.deepEqual(group('city cull', 0), { 0: camera, 1: cams[0], 2: cams[1], 3: camera, 4: camera, 5: rows, 6: pages, 7: ubo, 8: bits, 9: counts });
    assert.deepEqual(group('city scan', 0), { 0: ubo, 1: counts, 2: args });
    assert.deepEqual(group('city scatter', 0), { 0: ubo, 1: bits, 2: counts, 3: list0, 4: lists[0], 5: lists[1], 6: unused[2], 7: unused[3] });
    assert.deepEqual([cull.dispatchCount, scan.dispatchCount, scatter.dispatchCount], [[3, 1, 1], [3, 1, 1], [3, 3, 1]]);
    const casterGroups = groups().filter(g => g.of === 'city caster');
    assert.deepEqual(casterGroups.map(g => g.at), [{ 0: cams[0], 1: rows, 2: pages, 3: lists[0] }, { 0: ubo }, { 0: cams[1], 1: rows, 2: pages, 3: lists[1] }, { 0: ubo }]);
    for (const k of [0, 1]) {
        const b = cascades[k].batches.find(x => x.label === `city caster ${k}`);
        assert.ok(b, `a caster batch in cascade ${k}'s pass`);
        assert.equal(b.isIndirect, true); assert.equal(b.indirectBuffer, args); assert.equal(b.indirectOffset, 20 * (k + 1)); assert.equal(b.indexBuffer, cube);
    }
    assert.equal(dv(ubo).getUint32(4, true), 3, 'the uniform\'s views: the camera and two cascades');
    // drawn(): each view's instance count, read back from the arguments
    new Uint32Array(args.bytes.buffer).set([36, 17, 0, 0, 0, 36, 5, 0, 0, 0, 36, 9, 0, 0, 0]);
    assert.deepEqual(await draw.drawn(), { color: 17, casters: [5, 9] });
    draw.destroy();
});

test('DH17c: each column\'s rows lie at its pages, the lowest free first; the entries, the high water mark and the offsets follow every set, replace, empty and remove; a rebase writes the uniform alone', async () => {
    const { mock, engine, pass } = await setup();
    const b0 = mock.rec.buffers.length;
    const draw = await D.CityDraw.create(engine, pass, { cellSize: L, maxBoxes: 8192, maxColumns: 4, storey: 3.25 });
    const rowsBuf = bufferOf(mock, 'city rows', b0), pagesBuf = bufferOf(mock, 'city pages', b0), ubo = bufferOf(mock, 'city uniform', b0);
    const held = new Map();                                                    // column name → { column, packed, pages }
    const name = c => `${c.x},${c.z}`;
    let cell = { x: 0n, y: 0n, z: 0n };
    /** The device's state against what the draw should hold: rows, entries, free pages zeroed, the uniform. */
    function expect(step, hw) {
        const P = dv(pagesBuf), U = dv(ubo), rows = rowsBuf.bytes, used = new Set(), slots = new Map();
        for (const { column, packed, pages } of held.values()) {
            const src = new Uint8Array(packed.pages), srcRows = new Uint8Array(packed.rows);
            const slot = P.getUint32(pages[0] * 32 + 12, true);
            assert.ok(!slots.has(slot) && slot < 4, `${step}: column ${name(column)} has a slot of its own`);
            slots.set(slot, column);
            pages.forEach((p, i) => {
                used.add(p);
                const entry = new Uint8Array(pagesBuf.bytes.buffer, p * 32, 32);
                assert.deepEqual(entry.subarray(0, 12), src.subarray(i * 32, i * 32 + 12), `${step}: ${name(column)} page ${i} (at ${p}): lo`);
                assert.equal(P.getUint32(p * 32 + 12, true), slot, `${step}: ${name(column)} page ${i}: its slot`);
                assert.deepEqual(entry.subarray(16, 32), src.subarray(i * 32 + 16, i * 32 + 32), `${step}: ${name(column)} page ${i}: hi and live`);
                const n = Math.min(256, packed.count - i * 256);
                assert.deepEqual(rows.subarray(p * 8192, p * 8192 + n * 32), srcRows.subarray(i * 8192, i * 8192 + n * 32), `${step}: ${name(column)} page ${i}: its rows at page ${p}`);
            });
        }
        for (let p = 0; p < 32; p++) if (!used.has(p)) assert.ok(new Uint8Array(pagesBuf.bytes.buffer, p * 32, 32).every(x => x === 0), `${step}: page ${p} is free and dead`);
        assert.deepEqual([draw.stats.columns, draw.stats.boxes, draw.stats.pages, draw.stats.highWater],
            [held.size, [...held.values()].reduce((s, h) => s + h.packed.count, 0), used.size, hw], `${step}: stats`);
        assert.equal(U.getFloat32(0, true), 3.25); assert.equal(U.getUint32(4, true), 1); assert.equal(U.getUint32(8, true), hw, `${step}: the uniform's high water mark`);
        for (let s = 0; s < 4; s++) {
            const c = slots.get(s), got = [0, 4, 8, 12].map(o => U.getFloat32(16 + 16 * s + o, true));
            const want = c ? [Number(c.x - cell.x) * L, Number(-cell.y) * L, Number(c.z - cell.z) * L, 1] : [0, 0, 0, 0];
            const far = c && want.slice(0, 3).some(v => Math.abs(v) > 2 ** 24);
            assert.deepEqual(got, far ? [0, 0, 0, 0] : want, `${step}: slot ${s}'s offset`);
        }
    }
    const set = (column, boxes, pages) => {
        draw.setColumn(column, boxes);
        const packed = Array.isArray(boxes) ? D.packBoxes(boxes, L) : boxes;
        if (packed.count === 0) held.delete(name(column)); else held.set(name(column), { column, packed, pages });
    };
    const remove = column => { assert.equal(draw.removeColumn(column), held.delete(name(column))); };
    set(C0, made(600, 1), [0, 1, 2]); expect('A set', 3);
    set(C1, made(400, 2), [3, 4]); expect('B set', 5);
    remove(C0); expect('A removed', 5);
    set(C2, made(300, 3), [0, 1]); expect('C set in A\'s lowest pages', 5);
    set(C1, made(1000, 4), [2, 3, 4, 5]); expect('B replaced: its own pages free first, then the lowest', 6);
    set(C3, D.packBoxes(real(), L), Array.from({ length: Math.ceil(real().length / 256) }, (_, i) => 6 + i)); expect('D from packed rows', 6 + Math.ceil(real().length / 256));
    remove(C3); expect('D removed: the high water mark falls', 6);
    set(C1, [], null); expect('B emptied: it holds nothing', 2);
    assert.equal(draw.removeColumn(C1), false, 'an emptied column is not held');
    set(C1, [], null); expect('an empty column set: nothing held', 2);
    // the offsets: a rebase writes the uniform, once, and nothing else; the same cell again writes nothing
    const w0 = mock.rec.writes.length;
    cell = { x: 1n, y: -2n, z: 3n };
    draw.view(cell); expect('rebased', 2);
    assert.deepEqual(mock.rec.writes.slice(w0).map(w => [w.buffer.label, w.offset, w.size]), [['city uniform', 0, 16 + 16 * 4]]);
    draw.view({ ...cell });
    assert.equal(mock.rec.writes.length, w0 + 1, 'the same cell writes nothing');
    // a column more than 2^24 m away on an axis is not drawn; nearer again, it is
    const farX = BigInt(2 ** 24 / L) + 2n;
    set({ x: farX, z: 0n }, made(10, 5), [2]); expect('a far column held, not drawn', 3);
    cell = { x: 2n, y: 0n, z: 0n }; draw.view(cell); expect('nearer: drawn', 3);
    // rows packed in a worker give the device the same bytes as boxes packed here (PK1's worker), and refuse another L
    draw.destroy();
});

test('DH17d: every refusal names its cause, before anything is compiled, allocated or written', async () => {
    const { mock, engine, pass, shadows } = await setup();
    const quiet = () => [mock.rec.pipelines.length, mock.rec.buffers.length, mock.rec.bindGroups.length, mock.rec.writes.length];
    const refuses = async (options, re, limits) => {
        const s = limits ? await setup(limits) : { mock, engine, pass };
        const before = [s.mock.rec.pipelines.length, s.mock.rec.buffers.length, s.mock.rec.writes.length];
        await assert.rejects(D.CityDraw.create(s.engine, s.pass, options), e => e instanceof RangeError && re.test(e.message), String(re));
        assert.deepEqual([s.mock.rec.pipelines.length, s.mock.rec.buffers.length, s.mock.rec.writes.length], before, `nothing made before refusing ${re}`);
    };
    await refuses(null, /^CityDraw: options must be an object with cellSize\.$/);
    for (const c of [1000, 32, 131072, '1024', undefined]) await refuses({ cellSize: c }, /^CityDraw: cellSize .* is not a power of two from 64 to 65536/);
    for (const m of [0, 255, 300, 4194560, 1.5]) await refuses({ cellSize: L, maxBoxes: m }, /^CityDraw: maxBoxes .* is not a multiple of 256 from 256 to 4,194,304\.$/);
    for (const m of [0, 257, 2.5]) await refuses({ cellSize: L, maxColumns: m }, /^CityDraw: maxColumns .* is not a whole number from 1 to 256\.$/);
    for (const s of [0, -1, 101, NaN, '3']) await refuses({ cellSize: L, storey: s }, /^CityDraw: storey .* is not metres above 0 and at most 100\.$/);
    await refuses({ cellSize: L, cull: 'yes' }, /^CityDraw: cull yes is not true or false\.$/);
    await refuses({ cellSize: L, debug: 'normals' }, /^CityDraw: debug normals is not 'position'\.$/);
    await refuses({ cellSize: L, facade: { wgsl: 'fn cityFacade(p: vec3f) -> vec3f { return p; }' } }, /^CityDraw: facade WGSL does not define fn cityFacade\(f: CityFacadeIn\) -> vec3f\.$/);
    await refuses({ cellSize: L, shadows: { isAtlas: true } }, /^CityDraw: options\.shadows uses the shadow atlas \(atlasSize\)/);
    await refuses({ cellSize: L }, /^CityDraw: maxBoxes 262144 needs 8388608 bytes of rows, above this device's maxStorageBufferBindingSize \(1048576\)\.$/, { maxStorageBufferBindingSize: 1048576 });
    await refuses({ cellSize: L }, /above this device's maxBufferSize \(4194304\)/, { maxBufferSize: 4194304 });
    // setColumn: nothing written, nothing changed
    const draw = await D.CityDraw.create(engine, pass, { cellSize: L, maxBoxes: 768, maxColumns: 1 });
    draw.setColumn(C0, made(300));
    const stats = { ...draw.stats };
    const setRefuses = (column, boxes, re) => {
        const before = quiet();
        assert.throws(() => draw.setColumn(column, boxes), e => e instanceof RangeError && re.test(e.message), String(re));
        assert.deepEqual(quiet(), before, `nothing written before refusing ${re}`);
        assert.deepEqual({ ...draw.stats }, stats);
    };
    setRefuses({ x: 0, z: 0 }, made(1), /^CityDraw\.setColumn: column must be \{ x: bigint, z: bigint \}\.$/);
    setRefuses(null, made(1), /column must be/);
    setRefuses(C0, made(5).map((b, k) => (k === 3 ? { ...b, half: [-1, 1, 1] } : b)), /^packBoxes: box 3 \(district \(0, -3\), block \(3, 3\), side 3, lot 3, part 3\) has half\[0\] -1/);
    setRefuses(C0, D.packBoxes(made(5).map(x => ({ ...x, x: 100, z: 100 })), 512), /^CityDraw\.setColumn: the rows were packed for cellSize 512; this draw's is 1024\.$/);
    const p = D.packBoxes(made(256), L);
    setRefuses(C0, { ...p, rows: p.rows.slice(32) }, /^CityDraw\.setColumn: rows must be an ArrayBuffer of count × 32 = 8192 bytes\.$/);
    setRefuses(C0, { ...p, pages: new ArrayBuffer(64) }, /^CityDraw\.setColumn: pages must be an ArrayBuffer of 1 × 32 = 32 bytes\.$/);
    const wrong = p.pages.slice(0); new DataView(wrong).setUint32(28, 255, true);
    setRefuses(C0, { ...p, pages: wrong }, /^CityDraw\.setColumn: page 0 holds 255 rows; a count of 256 gives it 256\.$/);
    setRefuses(C0, { ...p, count: 1.5 }, /the rows' count 1\.5 is not a whole number/);
    setRefuses(C0, 'boxes', /boxes must be an array of Box records, or packBoxes' CityRows/);
    setRefuses(C0, made(1000), /^CityDraw\.setColumn: column \(0, 0\) needs 4 pages for 1000 boxes and 3 of 3 are free \(maxBoxes 768\); raise maxBoxes, or removeColumn others first\.$/);
    setRefuses(C1, made(10), /^CityDraw\.setColumn: column \(1, 0\) would be one more than maxColumns \(1\); raise maxColumns, or removeColumn one first\.$/);
    draw.setColumn(C1, []);                                                   // an empty column holds nothing, so no slot
    draw.setColumn(C0, made(500));                                             // a held column replaced in its own pages and slot
    assert.deepEqual([draw.stats.columns, draw.stats.pages], [1, 2]);
    assert.throws(() => draw.removeColumn({ x: 1, z: 2 }), /^RangeError: CityDraw\.removeColumn: column must be/);
    assert.throws(() => draw.view({ x: 0n, y: 0, z: 0n }), /^RangeError: CityDraw\.view: cameraCell must be \{ x: bigint, y: bigint, z: bigint \}\.$/);
    // casters
    await assert.rejects(draw.casters({ isAtlas: true }), /^RangeError: CityDraw\.casters: this ShadowSystem uses the shadow atlas/);
    await draw.casters(shadows);
    const other = { ...shadows };
    await assert.rejects(draw.casters(other), /CityDraw\.casters: it already casts into another ShadowSystem; destroy this draw or use a second one\./);
    // destroyed: every method refuses; destroy again is nothing
    draw.destroy(); draw.destroy();
    for (const f of [() => draw.setColumn(C0, []), () => draw.removeColumn(C0), () => draw.view({ x: 0n, y: 0n, z: 0n })]) assert.throws(f, /^RangeError: CityDraw: it was destroyed\.$/);
    for (const f of [() => draw.casters(shadows), () => draw.drawn()]) await assert.rejects(f(), /^RangeError: CityDraw: it was destroyed\.$/);
});

test('DH17e: destroy frees the draw\'s own buffers and no other, removes its batches, disables and forgets its stages, also while casters compiles', async () => {
    const { mock, engine, pass, cascades, cams, shadows, camera } = await setup();
    const tint = mock.device.createBuffer({ label: 'the game\'s tint', size: 16, usage: GPUBufferUsage.UNIFORM });
    const b0 = mock.rec.buffers.length;
    const draw = await D.CityDraw.create(engine, pass, { cellSize: L, shadows, facade: { bindings: '@group(2) @binding(0) var<uniform> tint: vec4f;', wgsl: 'fn cityFacade(f: CityFacadeIn) -> vec3f { return tint.rgb; }', entries: [{ binding: 0, resource: { buffer: tint } }] } });
    draw.setColumn(C0, real());
    await draw.casters(shadows);
    await draw.drawn();                                                        // its staging buffer is its own, freed at once
    const mine = mock.rec.buffers.slice(b0);
    assert.ok(mine.every(b => b.label?.startsWith('city ')), mine.map(b => b.label).join(', '));
    const staging = mine.filter(b => b.label === 'city arguments read');
    assert.ok(staging.length === 1 && mock.rec.destroyed.has(staging[0]), 'drawn() frees its staging buffer');
    const stages = [...draw.stages];
    draw.destroy();
    assert.deepEqual(new Set([...mock.rec.destroyed].filter(b => !staging.includes(b))), new Set(mine.filter(b => !staging.includes(b))), 'exactly the draw\'s own buffers');
    for (const b of [camera, tint, ...cams]) assert.ok(!mock.rec.destroyed.has(b), `${b.label} is not the draw's`);
    assert.ok(!pass.batches.includes(draw.batch) && cascades.every(c => !c.batches.some(b => b.label?.startsWith('city caster'))), 'the batches removed');
    assert.ok(stages.every(s => s.enabled === false && !engine.computeStages.includes(s)), 'the stages disabled and forgotten');
    // destroy() while casters' pipeline compiles: the call rejects, and no batch is added
    const cut = await D.CityDraw.create(engine, pass, { cellSize: L });
    const pending = cut.casters(shadows);
    cut.destroy();
    await assert.rejects(pending, /^RangeError: CityDraw: it was destroyed\.$/);
    assert.ok(cascades.every(c => !c.batches.some(b => b.label?.startsWith('city caster'))), 'no caster batch from the cut call');
});

test('DH17f: the facade\'s bindings are refused by name, emitted, kept in the layout, bound at their group from the colour pipeline, and absent from the casters', async () => {
    const { mock, engine, pass, shadows } = await setup();
    const tint = mock.device.createBuffer({ label: 'tint', size: 16, usage: GPUBufferUsage.UNIFORM });
    const facade = (over = {}) => ({ bindings: '@group(2) @binding(0) var<uniform> tint: vec4f;\n@group(2) @binding(1) var<storage, read> spare: array<f32>;',
        wgsl: 'fn cityFacade(f: CityFacadeIn) -> vec3f { return tint.rgb * cityShadow(f.p); }', entries: [{ binding: 0, resource: { buffer: tint } }, { binding: 1, resource: { buffer: tint } }], ...over });
    const refuses = async (f, re) => {
        const before = [mock.rec.pipelines.length, mock.rec.buffers.length];
        await assert.rejects(D.CityDraw.create(engine, pass, { cellSize: L, facade: f }), e => e instanceof RangeError && re.test(e.message), String(re));
        assert.deepEqual([mock.rec.pipelines.length, mock.rec.buffers.length], before);
    };
    await refuses(facade({ group: 1 }), /^CityDraw: facade\.group 1 must be a whole number from 2 to 3 \(device\.limits\.maxBindGroups − 1\): groups 0 and 1 are the draw's\.$/);
    await refuses(facade({ group: 4 }), /facade\.group 4 must be a whole number from 2 to 3/);
    await refuses(facade({ group: 3 }), /^CityDraw: facade declares @group\(2\); its bindings must be at group 3 \(facade\.group\)\.$/);
    await refuses(facade({ entries: undefined }), /^CityDraw: facade declares bindings 0, 1 at group 2 but gives no entries\.$/);
    await refuses({ wgsl: 'fn cityFacade(f: CityFacadeIn) -> vec3f { return f.n; }', entries: [{ binding: 0, resource: {} }] }, /^CityDraw: facade gives entries but declares no binding at group 2\.$/);
    await refuses(facade({ entries: [{ binding: 0, resource: { buffer: tint } }] }), /^CityDraw: facade\.entries bind 0; its declarations at group 2 are 0, 1\.$/);
    await refuses(facade({ entries: 'tint' }), /^CityDraw: facade\.entries must be an array of GPUBindGroupEntry\.$/);
    // emitted, kept, bound at group 2; at group 3 with an empty group 2 below
    for (const g of [2, 3]) {
        const f = g === 2 ? facade() : facade({ group: 3, bindings: facade().bindings.replaceAll('@group(2)', '@group(3)') });
        const p0 = mock.rec.pipelines.length, g0 = mock.rec.bindGroups.length;
        const draw = await D.CityDraw.create(engine, pass, { cellSize: L, facade: f, shadows });
        await draw.casters(shadows);
        const color = mock.rec.pipelines.slice(p0).find(p => p.label === 'city').d.vertex.module.code;
        const caster = mock.rec.pipelines.slice(p0).find(p => p.label === 'city caster').d.vertex.module.code;
        assert.ok(color.includes(f.bindings) && color.includes(f.wgsl), `group ${g}: the facade emitted`);
        assert.ok(color.includes('if (false) { _ = &tint; _ = &spare; }'), `group ${g}: each declaration kept in the layout`);
        assert.ok(color.includes('if (false) { _ = cityShadow(i.p); }'), 'the receiver kept, whatever the facade calls');
        assert.ok(!caster.includes('tint') && !caster.includes('cityFacade') && !caster.includes(`@group(${g})`), 'nothing of the facade in the casters');
        const bound = mock.rec.bindGroups.slice(g0).filter(b => b.layout.of === 'city' && b.layout.group >= 2).map(b => [b.layout.group, b.entries.map(e => e.binding)]);
        assert.deepEqual(bound, g === 2 ? [[2, [0, 1]]] : [[2, []], [3, [0, 1]]]);
        draw.destroy();
        assert.ok(!mock.rec.destroyed.has(tint), 'the facade\'s buffers stay the caller\'s');
    }
});

test('DH17g: each shader parses, and its structs lie where packBoxes and the draw write them', async () => {
    const { mock, engine, pass, shadows } = await setup();
    const p0 = mock.rec.pipelines.length;
    const draws = [
        await D.CityDraw.create(engine, pass, { cellSize: L, maxColumns: 5 }),
        await D.CityDraw.create(engine, pass, { cellSize: L, maxColumns: 5, shadows }),
        await D.CityDraw.create(engine, pass, { cellSize: L, maxColumns: 5, debug: 'position', targetFormat: 'rgba32float' }),
        await D.CityDraw.create(engine, pass, { cellSize: L, maxColumns: 5, cull: false }),
    ];
    await draws[0].casters(shadows);
    const shaders = mock.rec.pipelines.slice(p0).map(p => [p.label, p.kind === 'compute' ? p.d.compute.module.code : p.d.vertex.module.code]);
    assert.equal(shaders.length, 17);
    for (const [label, code] of shaders) {
        let r;
        assert.doesNotThrow(() => { r = new WgslReflect(code); }, `${label}: parses`);
        const struct = n => r.structs.find(s => s.name === n);
        const at = s => Object.fromEntries(s.members.map(m => [m.name, m.offset]));
        if (struct('Row')) {
            assert.equal(struct('Row').size, 32);
            assert.deepEqual(at(struct('Row')), { x: 0, y: 4, z: 8, h: 12, hu: 16, hv: 20, axis: 24, tag: 28 }, `${label}: Row`);
        }
        if (struct('Page')) assert.deepEqual([struct('Page').size, at(struct('Page'))], [32, { lo: 0, slot: 12, hi: 16, live: 28 }], `${label}: Page`);
        assert.deepEqual([struct('CityU').size, at(struct('CityU'))], [16 + 16 * 5, { storey: 0, views: 4, pages: 8, spare: 12, cols: 16 }], `${label}: CityU`);
        if (['city cull', 'city scan', 'city scatter'].includes(label)) assert.equal(r.entry.compute[0].name, 'cs_main');
    }
    for (const d of draws) d.destroy();
});
