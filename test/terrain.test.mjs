// null-graph/terrain, E1 (docs/terrain-design.md §9): EH1 goldens (tiles, f64 point heights, column bounds), EH3 order
// and two workers, EH4 borders, EH5 bounds, EH7 stamps, EH8 huge columns against a slow BigInt reference, EH9 the
// forbidden-name scan, EH10 bundles and the size line. EH2 (every engine) is test/terrain-engines.mjs. Every test here
// was seen failing first (the design's Results, E1).
//
//   npm run test:terrain                         UPDATE_GOLDENS=1 writes test/fixtures/terrain-goldens.json

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { build } from 'esbuild';
import * as T from '../dist/terrain.js';
import { C, P31, P40, P62, P63, RECIPE, SEED, STAMPS, SRC, TILES, boundValues, f64Bytes, pointValues, smoothValues, surfaceValues, tileBytes } from './fixtures/terrain-fixtures.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const GOLDENS = join(here, 'fixtures', 'terrain-goldens.json');

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const tileDigest = t => sha(tileBytes(t));

// ---------------------------------------------------------------------------------------------------------------
test('EH1: 26 tiles at every level, columns to ±2^63, their f64 point heights, column bounds and surface answers, equal the committed goldens', () => {
    const got = Object.fromEntries(TILES.map(k => [k.name, tileDigest(T.makeTile(RECIPE, SEED, SRC, k))]));
    const points = sha(f64Bytes(pointValues(T))), bounds = sha(f64Bytes(boundValues(T))), surface = sha(f64Bytes(surfaceValues(T)));
    if (process.env.UPDATE_GOLDENS) {
        writeFileSync(GOLDENS, JSON.stringify({ format: T.TERRAIN_FORMAT, recipe: 'test/fixtures/terrain-fixtures.mjs RECIPE, SEED, STAMPS', tiles: got,
            points, bounds, surface, smooth: sha(smoothValues(T)) }, null, 2) + '\n');
    }
    assert.ok(existsSync(GOLDENS), 'no goldens: run with UPDATE_GOLDENS=1 once, read the diff, commit');
    const want = JSON.parse(readFileSync(GOLDENS, 'utf8'));
    assert.equal(want.format, T.TERRAIN_FORMAT);
    for (const k of TILES) assert.equal(got[k.name], want.tiles[k.name], `tile ${k.name}`);
    assert.equal(points, want.points, 'the f64 point heights (pointValues)');
    assert.equal(bounds, want.bounds, 'the column bounds (boundValues)');
    assert.equal(surface, want.surface, 'the surface query\'s answers (surfaceValues)');
});

// SC8 of docs/terrain-corridor-design.md: smooth corridors (NG-47) and grade limits (NG-48) have a golden of their own, so
// format 1's above stay as they were (P10, SC7); test/terrain-engines.mjs compares it in every engine (EH2)
test('EH1, its smooth half (SC8): the smooth fixtures\' tiles, point heights, slopes and column bounds equal the committed golden', () => {
    const want = JSON.parse(readFileSync(GOLDENS, 'utf8'));
    assert.ok(want.smooth, 'no smooth golden: run with UPDATE_GOLDENS=1 once, read the diff, commit');
    assert.equal(sha(smoothValues(T)), want.smooth, 'the smooth fixtures (smoothValues)');
});

// EH3 compares with the goldens, not with a first pass in this thread: a cache that leaks between tiles is stable once
// warm, so a warm thread agrees with itself in any order (seen: a plan cache keyed without the column passed that way).
const goldenTiles = () => JSON.parse(readFileSync(GOLDENS, 'utf8')).tiles;

test('EH3: the tiles split over two workers, each in its own random order, give the golden bytes', async () => {
    const want = goldenTiles(), main = TILES.map(k => want[k.name]);
    let seed = 31;
    const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
    const order = TILES.map((k, q) => [rnd(), q]).sort((p, q) => p[0] - q[0]).map(p => p[1]);
    const halves = [order.filter((q, at) => at % 2 === 0), order.filter((q, at) => at % 2 === 1)];
    const run = list => new Promise((resolve, reject) => {
        const w = new Worker(new URL('./fixtures/terrain-worker.mjs', import.meta.url), { workerData: { order: list } });
        w.once('message', resolve);
        w.once('error', reject);
        w.once('exit', code => { if (code !== 0) reject(new Error(`a worker exited with ${code}`)); });
    });
    const answers = await Promise.all(halves.map(run));
    let n = 0;
    answers.forEach((answer, w) => {
        assert.deepEqual(answer.map(([q]) => q), halves[w], `worker ${w} answered other tiles`);
        for (const [q, digest] of answer) { assert.equal(digest, main[q], `worker ${w}, tile ${TILES[q].name}`); n++; }
    });
    assert.equal(n, TILES.length);
});

test('EH3: the tiles in three random orders give the golden bytes', () => {
    const want = goldenTiles(), once = TILES.map(k => want[k.name]);
    let seed = 7;
    const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
    for (let round = 0; round < 3; round++) {
        const order = TILES.map((k, q) => [rnd(), q]).sort((p, q) => p[0] - q[0]).map(p => p[1]);
        for (const q of order) assert.equal(tileDigest(T.makeTile(RECIPE, SEED, SRC, TILES[q])), once[q], `order ${round}, tile ${TILES[q].name}`);
    }
});

/** Every sample two tiles share (halo rings included), heights and (own samples) weights, compared bit for bit. */
function shared(ta, tb, A, B) {
    const N = RECIPE.tileQuads, count = N + 3, side = N + 1, per = BigInt(256 * N);
    const origin = t => [t.column.x * per + BigInt(t.i * ((256 * N) >> t.level)), t.column.z * per + BigInt(t.j * ((256 * N) >> t.level))];
    const [ax, az] = origin(ta), [bx, bz] = origin(tb), sa = BigInt(256 >> ta.level), sb = BigInt(256 >> tb.level);
    let n = 0, differ = 0, weights = 0, weightsDiffer = 0;
    for (let b = 0; b < count; b++) for (let a = 0; a < count; a++) {
        const X = ax + BigInt(a - 1) * sa - bx, Z = az + BigInt(b - 1) * sa - bz;
        if (X % sb !== 0n || Z % sb !== 0n) continue;
        const a2 = Number(X / sb) + 1, b2 = Number(Z / sb) + 1;
        if (a2 < 0 || b2 < 0 || a2 >= count || b2 >= count) continue;
        n++;
        if (!Object.is(A.heights[b * count + a], B.heights[b2 * count + a2])) differ++;
        if (a >= 1 && b >= 1 && a <= side && b <= side && a2 >= 1 && b2 >= 1 && a2 <= side && b2 <= side) {
            weights++;
            const p = ((b - 1) * side + (a - 1)) * 4, q = ((b2 - 1) * side + (a2 - 1)) * 4;
            for (let c = 0; c < 4; c++) if (A.weights[p + c] !== B.weights[q + c]) { weightsDiffer++; break; }
        }
    }
    return { n, differ, weights, weightsDiffer };
}

test('EH4: 1,000 random adjacent pairs (same level, nested levels, across columns and 2^32 carries) share bit-identical samples', () => {
    let seed = 99;
    const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    // −2^63 + 1, so that a west neighbour is still a cell axis (signed 64-bit, §6.2): the pair then reaches −2^63 itself
    const columns = [0n, -1n, P31 - 2n, (1n << 32n) - 1n, P62 - 1n, -P63 + 1n];
    let pairs = 0, samples = 0, weights = 0;
    for (let p = 0; p < 1000; p++) {
        const level = 1 + Math.floor(rnd() * 5), n = 1 << level;
        const column = { x: columns[Math.floor(rnd() * columns.length)], z: columns[Math.floor(rnd() * columns.length)] };
        const kind = p % 4, i = kind === 3 ? 0 : Math.floor(rnd() * n), j = Math.floor(rnd() * n);
        const a = { column, level, i, j };
        let b;
        if (kind === 0) b = i + 1 < n ? { column, level, i: i + 1, j } : { column: { x: column.x + 1n, z: column.z }, level, i: 0, j };
        else if (kind === 1) b = j + 1 < n ? { column, level, i, j: j + 1 } : { column: { x: column.x, z: column.z + 1n }, level, i, j: 0 };
        else if (kind === 2) b = { column, level: level - 1, i: i >> 1, j: j >> 1 };           // the parent: nested samples
        else b = { column: { x: column.x - 1n, z: column.z }, level, i: n - 1, j };                 // across the column's west border
        const r = shared(a, b, T.makeTile(RECIPE, SEED, SRC, a), T.makeTile(RECIPE, SEED, SRC, b));
        assert.ok(r.n > 0, `pair ${p} shares nothing`);
        assert.equal(r.differ, 0, `pair ${p}: ${r.differ} of ${r.n} shared heights differ`);
        assert.equal(r.weightsDiffer, 0, `pair ${p}: ${r.weightsDiffer} of ${r.weights} shared weights differ`);
        pairs++; samples += r.n; weights += r.weights;
    }
    console.log(`        EH4: ${pairs} pairs, ${samples} shared heights, ${weights} shared weights, all identical`);
});

test('EH5: every sample of 10,000 random columns lies within columnBounds; no cell declared empty holds one', () => {
    const small = { ...RECIPE, tileQuads: 16, finestLevel: 3 };
    let seed = 5;
    const rnd = () => (seed = (Math.imul(seed, 22695477) + 1) >>> 0) / 4294967296;
    const L = small.cellSize;
    let samples = 0, emptyChecked = 0;
    for (let c = 0; c < 10000; c++) {
        const column = { x: BigInt(Math.floor(rnd() * 4096) - 2048), z: BigInt(Math.floor(rnd() * 4096) - 2048) };
        // stamps of every op over this column, some reaching only its halo
        const list = [
            { id: 1, priority: 0, anchor: column, shape: { kind: 'disc', x: rnd() * L, z: rnd() * L, radius: rnd() * 80 }, falloff: rnd() * 60, op: 'raise', amount: rnd() * 40 },
            { id: 2, priority: 1, anchor: column, shape: { kind: 'disc', x: rnd() * L, z: rnd() * L, radius: rnd() * 80 }, falloff: rnd() * 60, op: 'lower', amount: rnd() * 40 },
            { id: 3, priority: 2, anchor: column, shape: { kind: 'rect', x: rnd() * L, z: rnd() * L, half: [rnd() * 50, rnd() * 50], axis: [0.6, 0.8] }, falloff: rnd() * 30, op: 'set', amount: rnd() * 300 - 150 },
            { id: 4, priority: 3, anchor: column, shape: { kind: 'corridor', width: rnd() * 20, points: [{ x: -10, z: rnd() * L, y: rnd() * 100 - 50 }, { x: L + 10, z: rnd() * L, y: rnd() * 100 - 50 }] }, falloff: rnd() * 40, op: 'flatten', amount: 0 },
        ];
        const src = () => list;
        const [lo, hi] = T.columnBounds(small, src, column);
        const n = 1 << Math.floor(rnd() * 4), level = Math.log2(n);
        const t = T.makeTile(small, (c * 2654435761) >>> 0, src, { column, level, i: Math.floor(rnd() * n), j: Math.floor(rnd() * n) });
        for (const h of t.heights) {
            assert.ok(h >= lo && h <= hi, `column ${c}: ${h} outside [${lo}, ${hi}]`);
            samples++;
        }
        // cells declared empty: below the lowest and above the highest that may hold ground
        const yLo = BigInt(Math.floor(lo / L)), yHi = BigInt(Math.floor(hi / L));
        for (const y of [yLo - 1n, yHi + 1n]) {
            assert.equal(T.cellMayHoldGround(small, src, column, y), false);
            for (const h of t.heights) assert.ok(!(h >= Number(y) * L && h < Number(y + 1n) * L), `a sample in cell ${y}, declared empty`);
            emptyChecked++;
        }
    }
    console.log(`        EH5: ${samples} samples within their bounds; ${emptyChecked} empty cells hold none`);
});

test('EH7: stamps in any order, each op as §6.5 says, a tile equals its samples alone, duplicates refused', () => {
    const k = TILES[16], own = SRC(k.column);
    const base = tileDigest(T.makeTile(RECIPE, SEED, SRC, k));
    assert.equal(tileDigest(T.makeTile(RECIPE, SEED, () => own.slice().reverse(), k)), base, 'reversed source');
    assert.equal(tileDigest(T.makeTile(RECIPE, SEED, () => STAMPS.slice().reverse(), k)), base, 'every stamp in the world');
    // an order-sensitive pair: set to 5 (priority 0), then raise by 3 (priority 1), whatever order the source gives
    const setTo5 = { id: 21, priority: 0, anchor: C.A, shape: { kind: 'disc', x: 16, z: 16, radius: 6 }, falloff: 0, op: 'set', amount: 5 };
    const raise3 = { id: 20, priority: 1, anchor: C.A, shape: { kind: 'disc', x: 16, z: 16, radius: 6 }, falloff: 0, op: 'raise', amount: 3 };
    const centre = list => T.makeTile(RECIPE, SEED, () => list, { column: C.A, level: 5, i: 0, j: 0 }).heights[33 * 67 + 33];
    assert.equal(centre([setTo5, raise3]), 8, 'set, then raise');
    assert.equal(centre([raise3, setTo5]), 8, 'the same in the other order: canonical (priority, id)');
    // the point function: every sample of three tiles evaluated alone
    for (const q of [16, 2, 18]) {
        const t = TILES[q], tile = T.makeTile(RECIPE, SEED, SRC, t), N = RECIPE.tileQuads, count = N + 3;
        const Ts = RECIPE.cellSize / (1 << t.level), s = Ts / N;
        let differ = 0;
        for (let b = 0; b < count; b += 3) for (let a = 0; a < count; a += 3) {
            const h = T.sampleHeight(RECIPE, SEED, SRC, t.column, t.i * Ts + (a - 1) * s, t.j * Ts + (b - 1) * s);
            if (!Object.is(Math.fround(h) === 0 ? 0 : Math.fround(h), tile.heights[b * count + a])) differ++;
        }
        assert.equal(differ, 0, `tile ${t.name}: ${differ} samples differ from their point evaluation`);
    }
    // each op alone, on a flat ground
    const flat = { ...RECIPE, layers: [], materials: [{ slope: [0, 1], slopeBlend: 0, height: [-1e9, 1e9], heightBlend: 0 }], base: 10 };
    const at = (list, x, z) => T.sampleHeight(flat, SEED, () => list, C.A, x, z);
    const disc = (op, amount) => [{ id: 1, priority: 0, anchor: C.A, shape: { kind: 'disc', x: 500, z: 500, radius: 20 }, falloff: 10, op, amount }];
    assert.equal(at(disc('raise', 4), 500, 500), 14);
    assert.equal(at(disc('lower', 4), 500, 500), 6);
    assert.equal(at(disc('set', 2), 500, 500), 2);
    assert.equal(at(disc('raise', 4), 500, 535), 10, 'beyond radius + falloff');
    const mid = at(disc('raise', 4), 500, 525);
    assert.ok(mid > 10 && mid < 14, 'inside the falloff');
    const corridor = [{ id: 1, priority: 0, anchor: C.A, shape: { kind: 'corridor', width: 10, points: [{ x: 0, z: 100, y: 0 }, { x: 1000, z: 100, y: 20 }] }, falloff: 5, op: 'flatten', amount: 0 }];
    assert.equal(at(corridor, 500, 100), 10, 'flattened to the corridor y, halfway');
    assert.equal(at(corridor, 250, 104), 5, 'within its half-width');
    const painted = T.makeTile(flat, SEED, () => [{ id: 2, priority: 0, anchor: C.A, shape: { kind: 'disc', x: 16, z: 16, radius: 4 }, falloff: 0, op: 'paint', amount: 2 }], { column: C.A, level: 5, i: 0, j: 0 });
    const side = RECIPE.tileQuads + 1, w = q => Array.from(painted.weights.subarray(q * 4, q * 4 + 4));
    assert.deepEqual(w(32 * side + 32), [0, 0, 255, 0], 'painted at the centre');
    assert.deepEqual(w(0), [255, 0, 0, 0], 'the rule elsewhere');
    // refusals
    assert.throws(() => T.makeTile(RECIPE, SEED, () => [STAMPS[0], STAMPS[0]], k), /id 1 appears twice for column \(0, 0\)/);
    assert.throws(() => T.makeTile(RECIPE, SEED, () => [{ ...STAMPS[0], id: 9, op: 'hole' }], k), /'hole' is the terrain pieces' phase E5, not built/);
    assert.throws(() => T.makeTile(RECIPE, SEED, () => [{ ...STAMPS[5], id: 10, op: 'raise' }], k), /op 'raise' does not apply to the image shape/);
    assert.throws(() => T.makeTile({ ...RECIPE, cellSize: 1000 }, SEED, SRC, k), /cellSize 1000 is not a power of two between 64 and 65536/);
    assert.throws(() => T.makeTile(RECIPE, SEED, SRC, { column: C.A, level: 2, i: 5, j: 1 }), /tile \(5, 1\) is outside level 2's 4 × 4/);
    assert.throws(() => T.makeTile(RECIPE, SEED, () => [{ ...STAMPS[4], id: 11, shape: { ...STAMPS[4].shape, points: [STAMPS[4].shape.points[0]] } }], k), /a corridor needs at least 2 points/);
    // found in review (2026-11-27): one id twice with different priorities, so not side by side in canonical order
    // (priorities 0, 5, 9: stamp 8 sorts between the two)
    assert.throws(() => T.makeTile(RECIPE, SEED, () => [STAMPS[0], STAMPS[2], { ...STAMPS[0], priority: 9 }], k), /id 1 appears twice for column \(0, 0\)/);
    // a small stamp far from its anchor: tiles cull it by column distance while sampleHeight applies it, so it is refused
    assert.throws(() => T.makeTile(RECIPE, SEED, () => [{ ...STAMPS[0], id: 12, shape: { kind: 'disc', x: 3000016, z: 16, radius: 6 } }], k),
        /Stamp 12: it reaches 3,000,042 m from its anchor's origin, beyond 2\^20 m/);
    // the point function answers within its column and the largest halo (L/N = 16 m) only: the source owes no stamps beyond
    assert.throws(() => T.sampleHeight(RECIPE, SEED, SRC, C.A, 1040.5, 0), /sampleHeight: x 1040.5 is outside \[-16, 1040\], the column and its halo/);
    assert.throws(() => T.sampleHeight(RECIPE, SEED, SRC, C.A, 0, -16.5), /sampleHeight: z -16.5 is outside \[-16, 1040\]/);
    assert.throws(() => T.sampleHeight(RECIPE, SEED, SRC, C.A, NaN, 0), /sampleHeight: x NaN is not finite/);
    assert.equal(T.sampleHeight(RECIPE, SEED, SRC, C.A, -16, 1040), T.sampleHeight(RECIPE, SEED, SRC, { x: -1n, z: 1n }, 1008, 16), 'the halo\'s corner, from either column');
});

// ---------------------------------------------------------------------------------------------------------------
// EH23: the material slope (Q17, decided 2026-11-27: the analytic gradient of h, carried beside it)
// ---------------------------------------------------------------------------------------------------------------
/** §6.5's material schema read on its own (format 1): bands, their product, normalized; no rule → material 0; disc paint
 *  in canonical order; largest remainder to 255, ties to the lower index. Independent of the library's code. */
function specWeights(rules, paints, c, h, px, pz) {
    const band = (v, lo, hi, b) => { if (!(b > 0)) return v >= lo && v <= hi ? 1 : 0; const m = Math.min(v - lo, hi - v) / b + 0.5; return m <= 0 ? 0 : m >= 1 ? 1 : m; };
    let W = [0, 1, 2, 3].map(m => rules[m] ? band(c, rules[m].slope[0], rules[m].slope[1], rules[m].slopeBlend) * band(h, rules[m].height[0], rules[m].height[1], rules[m].heightBlend) : 0);
    const total = W[0] + W[1] + W[2] + W[3];
    W = total > 0 ? W.map(w => w / total) : [1, 0, 0, 0];
    for (const st of paints) {
        assert.equal(st.shape.kind, 'disc', 'specWeights reads disc paint only');
        const dx = px(st) - st.shape.x, dz = pz(st) - st.shape.z, d = Math.sqrt(dx * dx + dz * dz), r = st.shape.radius, f = st.falloff;
        const t = 1 - (d - r) / f, w = d <= r ? 1 : (!(f > 0) || d >= r + f) ? 0 : t * t * (3 - 2 * t);
        if (w !== 0) W = W.map((v, m) => v * (1 - w) + (m === st.amount ? w : 0));
    }
    const q = W.map(v => Math.floor(255 * v)), frac = W.map((v, m) => 255 * v - q[m]);
    for (let left = 255 - q[0] - q[1] - q[2] - q[3]; left > 0; left--) { let best = 0; for (let m = 1; m < 4; m++) if (frac[m] > frac[best]) best = m; q[best]++; frac[best] = -1; }
    return q;
}

test('EH23: the slope is the gradient of h: the point function\'s against differences of sampleHeight, and every tile\'s weights from it', () => {
    let seed = 2026;
    const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    const L = RECIPE.cellSize;
    // points near every fixture stamp, and anywhere in far columns (the noise alone, the λ > L layer included)
    const near = () => {
        const st = STAMPS[Math.floor(rnd() * STAMPS.length)], sh = st.shape;
        const cx = sh.kind === 'corridor' ? sh.points[1].x : sh.x, cz = sh.kind === 'corridor' ? sh.points[1].z : sh.z;
        const x = cx + (rnd() - 0.5) * 120, z = cz + (rnd() - 0.5) * 120, dx = Math.floor(x / L), dz = Math.floor(z / L);
        return [{ x: st.anchor.x + BigInt(dx), z: st.anchor.z + BigInt(dz) }, x - dx * L, z - dz * L];
    };
    const anywhere = () => [{ x: BigInt(Math.floor(rnd() * 2 ** 40)) - (1n << 39n), z: BigInt(Math.floor(rnd() * 2 ** 40)) - (1n << 39n) }, rnd() * L, rnd() * L];
    const H = (column, x, z) => T.sampleHeight(RECIPE, SEED, SRC, column, x, z);
    const rel = (a, b) => Math.abs(a - b) / Math.max(1, Math.abs(a), Math.abs(b));
    let points = 0, oneSided = 0;
    for (const pick of [near, anywhere]) for (let n = 0; n < 1000; n++) {
        const [column, x, z] = pick();
        const [h, gx, gz] = T.sampleGradient(RECIPE, SEED, SRC, column, x, z);
        assert.ok(Object.is(h, H(column, x, z)), `sampleGradient's height at (${column.x}, ${column.z}) (${x}, ${z}) is not sampleHeight's`);
        const c = 1 / 4096, fx = (H(column, x + c, z) - H(column, x - c, z)) / (2 * c), fz = (H(column, x, z + c) - H(column, x, z - c)) / (2 * c);
        points++;
        if (rel(gx, fx) <= 1e-5 && rel(gz, fz) <= 1e-5) continue;
        // a crease (a corridor's bend, an image's grid line) or a lattice line (value noise is C¹, not C²): the gradient
        // is one side's derivative there, so it must match a one-sided difference on one side, along each axis
        const e = 1 / 1048576, h0 = H(column, x, z);
        const side = (g, plus, minus) => Math.min(rel(g, (plus - h0) / e), rel(g, (h0 - minus) / e)) <= 1e-4;
        assert.ok(side(gx, H(column, x + e, z), H(column, x - e, z)) && side(gz, H(column, x, z + e), H(column, x, z - e)),
            `the gradient at (${column.x}, ${column.z}) (${x}, ${z}) is (${gx}, ${gz}); central differences give (${fx}, ${fz})`);
        oneSided++;
    }
    assert.ok(oneSided <= points / 100, `${oneSided} of ${points} points needed the one-sided check: more than creases explain`);
    // every own vertex of three tiles in column A (its stamps, the paint disc among them), from level 0 to the finest
    const N = RECIPE.tileQuads, count = N + 3, side = N + 1, paints = SRC(C.A).filter(st => st.op === 'paint').sort((p, q) => (p.priority - q.priority) || (p.id - q.id));
    let vertices = 0;
    for (const key of [{ column: C.A, level: 0, i: 0, j: 0 }, { column: C.A, level: 2, i: 0, j: 0 }, { column: C.A, level: 5, i: 0, j: 7 }]) {
        const tile = T.makeTile(RECIPE, SEED, SRC, key), s = tile.spacing, ox = key.i * (L >> key.level), oz = key.j * (L >> key.level);
        for (let b = 0; b < side; b++) for (let a = 0; a < side; a++) {
            const x = ox + a * s, z = oz + b * s, [, gx, gz] = T.sampleGradient(RECIPE, SEED, SRC, key.column, x, z);
            const want = specWeights(RECIPE.materials, paints, 1 / Math.sqrt(1 + gx * gx + gz * gz), tile.heights[(b + 1) * count + a + 1],
                st => Number(key.column.x - st.anchor.x) * L + x, st => Number(key.column.z - st.anchor.z) * L + z);
            const got = Array.from(tile.weights.subarray((b * side + a) * 4, (b * side + a) * 4 + 4));
            assert.deepEqual(got, want, `tile ${key.level}/${key.i},${key.j}, vertex (${a}, ${b})`);
            vertices++;
        }
    }
    console.log(`        EH23: ${points} gradients (${oneSided} at a crease or lattice line, one-sided); ${vertices} vertices' weights as §6.5 says`);
});

// ---------------------------------------------------------------------------------------------------------------
// EH8: a slow reference, independent of the library's lattice decomposition: positions as exact BigInt rationals
// ---------------------------------------------------------------------------------------------------------------
const C1 = 0xcc9e2d51 | 0, C2 = 0x1b873593 | 0;
const mixW = (h, k) => { k = Math.imul(k, C1); k = (k << 15) | (k >>> 17); k = Math.imul(k, C2); h ^= k; h = (h << 13) | (h >>> 19); return (Math.imul(h, 5) + 0xe6546b64) | 0; };
const fmixW = h => { h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b | 0); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35 | 0); h ^= h >>> 16; return h >>> 0; };
function murmurWords(seed, words) { let h = seed | 0; for (const w of words) h = mixW(h, w | 0); return fmixW(h ^ (words.length * 4)); }
const limbsRef = v => { const u = BigInt.asUintN(128, v); return [0n, 32n, 64n, 96n].map(s => Number((u >> s) & 0xffffffffn)); };
/** An exact dyadic double as [numerator, log2 denominator]. */
function dyadic(x) {
    if (x === 0) return [0n, 0];
    const dv = new DataView(new ArrayBuffer(8)); dv.setFloat64(0, x);
    const b = dv.getBigUint64(0), neg = b >> 63n, e = Number((b >> 52n) & 0x7ffn), f = b & ((1n << 52n) - 1n);
    let m = e === 0 ? f : f | (1n << 52n), p = (e === 0 ? -1074 : e - 1075);
    if (neg) m = -m;
    return p >= 0 ? [m << BigInt(p), 0] : [m, -p];
}
function refNoise(recipe, seed, column, x, z) {
    const L = BigInt(recipe.cellSize);
    let h = recipe.base;
    const fade = f => f * f * (3 - 2 * f);
    for (const layer of recipe.layers) {
        let lambda = layer.lattice, amp = layer.amplitude;
        for (let o = 0; o < layer.octaves; o++) {
            const axis = (cell, local, ax) => {
                const off = lambda * (murmurWords(0x5e1f5e1f, [layer.salt, o, 0x58, ax, 0, 0, 0, 0x5a, 0, 0, 0, 0]) >>> 16) / 65536;
                // the world position cell·L + local + off, and λ, as exact rationals over a common power of two
                const [ln, ld] = dyadic(local), [on, od] = dyadic(off), [mn, md] = dyadic(lambda), D = Math.max(ld, od, md, 0);
                const num = cell * L * (1n << BigInt(D)) + ln * (1n << BigInt(D - ld)) + on * (1n << BigInt(D - od));
                const den = mn * (1n << BigInt(D - md));
                let q = num / den; if (num % den !== 0n && (num < 0n) !== (den < 0n)) q -= 1n;   // floor
                let rem = num - q * den, d = den;                                              // 0 ≤ rem < den, den a power of two
                while (rem !== 0n && (rem & 1n) === 0n) { rem >>= 1n; d >>= 1n; }               // reduce, so the conversion is exact
                return [q, Number(rem) / Number(d)];
            };
            const [X, fx] = axis(column.x, x, 0), [Z, fz] = axis(column.z, z, 1);
            const v = (a, b) => (murmurWords(seed, [layer.salt, o, 0x58, ...limbsRef(a), 0x5a, ...limbsRef(b)]) >>> 8) / 8388608 - 1;
            const ux = fade(fx), uz = fade(fz);
            const a = v(X, Z) + (v(X + 1n, Z) - v(X, Z)) * ux, b = v(X, Z + 1n) + (v(X + 1n, Z + 1n) - v(X, Z + 1n)) * ux;
            h = h + amp * (a + (b - a) * uz);
            lambda = lambda / 2; amp = amp * layer.gain;
        }
    }
    return h;
}

test('EH8: columns at ±(2^31 ± 1), ±2^40, ±2^62 and the ends of i64, a lattice above L, samples by every carry, against a slow BigInt reference', () => {
    const recipe = { ...RECIPE, materials: [] };
    const cols = [0n, -1n, P31 - 1n, P31, P31 + 1n, -(P31 - 1n), -P31, -(P31 + 1n), P40, -P40, P62, -P62, P63 - 1n, -P63, (1n << 32n) - 1n, 1n << 32n];
    let n = 0;
    for (const cx of cols) for (const cz of [cols[(n * 7) % cols.length], -cx === 0n ? 3n : (cx > 0n ? -cx : cx + 1n)]) {
        const column = { x: cx, z: cz };
        for (const [x, z] of [[0, 0], [1023.5, 1023.5], [0.5, 1023], [511.75, 2.25], [-0.5, 1024], [1024.5, -0.5], [0.125, 0.0625]]) {
            const want = refNoise(recipe, SEED, column, x, z), got = T.sampleHeight(recipe, SEED, () => [], column, x, z);
            assert.ok(Object.is(got, want), `column (${cx}, ${cz}) at (${x}, ${z}): ${got} against the reference's ${want}`);
            n++;
        }
    }
    // the tile path at the same places: a level-5 tile's samples against the reference
    const t = T.makeTile(recipe, SEED, () => [], { column: { x: P62 - 1n, z: -P63 }, level: 5, i: 31, j: 0 });
    for (const [a, b] of [[0, 0], [66, 66], [1, 65], [33, 2]]) {
        const s = 0.5, want = Math.fround(refNoise(recipe, SEED, { x: P62 - 1n, z: -P63 }, 31 * 32 + (a - 1) * s, (b - 1) * s));
        assert.ok(Object.is(t.heights[b * 67 + a], want === 0 ? 0 : want), `tile sample (${a}, ${b})`);
    }
    // cell axes are signed 64-bit (§6.2): one past either end is refused by name, not by a RangeError from the limbs
    for (const column of [{ x: P63, z: 0n }, { x: 0n, z: -P63 - 1n }]) {
        assert.throws(() => T.makeTile(recipe, SEED, () => [], { column, level: 0, i: 0, j: 0 }), new RegExp(`makeTile: column \\(${column.x}, ${column.z}\\) is outside the signed 64-bit range`));
        assert.throws(() => T.columnBounds(recipe, () => [], column), /columnBounds: column .* is outside the signed 64-bit range/);
    }
    assert.throws(() => T.sampleHeight(recipe, SEED, () => [], { x: 0, z: 0 }, 0, 0), /sampleHeight: a column is \{ x: bigint, z: bigint \}/);
    assert.throws(() => T.cellMayHoldGround(recipe, () => [], C.A, 0), /cellMayHoldGround: y 0 is not a bigint/);
    assert.throws(() => T.makeTile(recipe, SEED, () => [{ ...STAMPS[0], anchor: { x: P63, z: 0n } }], { column: C.A, level: 0, i: 0, j: 0 }), /Stamp 1: anchor .* is outside the signed 64-bit range/);
    console.log(`        EH8: ${n} points and 4 tile samples equal the reference`);
});

test('EH9: the entry\'s source holds no forbidden name and imports nothing of the GPU', () => {
    const dir = join(here, '..', 'src', 'extras', 'terrain');
    const forbidden = /Math\.(sin|cos|tan|asin|acos|atan2?|sinh|cosh|tanh|asinh|acosh|atanh|exp|expm1|log|log1p|log2|log10|pow|hypot|cbrt|random)\b|\*\*|\bDate\b|\bperformance\b|navigator\.gpu|\bGPU[A-Z]\w*|from '(?:\.\.\/)+core|webgpu/;
    const found = [];
    for (const f of readdirSync(dir).filter(f => f.endsWith('.ts'))) {
        // comments may name what is forbidden: blank them, keeping the line numbers
        const text = readFileSync(join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '));
        text.split('\n').forEach((line, k) => {
            const code = line.replace(/\/\/.*$/, '');
            if (forbidden.test(code)) found.push(`${f}:${k + 1}: ${line.trim()}`);
        });
    }
    assert.deepEqual(found, []);
});

test('EH10: the entry bundles alone with no GPU code; an app importing neither entry carries none of it; one importing generation carries no surface; the size lines', async () => {
    const bundle = async contents => (await build({ stdin: { contents, resolveDir: join(here, '..'), loader: 'js' }, bundle: true, minify: true, write: false, format: 'esm', logLevel: 'silent' })).outputFiles[0];
    const alone = await bundle(`export * from './dist/terrain.js';`);
    assert.ok(!/navigator\.gpu|GPUBufferUsage|createRenderPipeline|requestAdapter/.test(alone.text), 'GPU code in null-graph/terrain');
    const app = await bundle(`import { NullGraph } from './dist/index.js'; console.log(NullGraph);`);
    assert.ok(!/makeTile|columnBounds|0x5e1f5e1f|1578065439|selectTiles|terrainRanges/.test(app.text), 'terrain code (either entry) in an app that does not import it');
    // the data worker's half: generation, bounds and the point functions, without the surface query (E2)
    const generation = await bundle(`export { TERRAIN_FORMAT, makeTile, sampleHeight, sampleGradient, columnBounds, cellMayHoldGround, checkRecipe, checkStamp } from './dist/terrain.js';`);
    assert.ok(!/maxNewTiles|prewarm|cachedTiles/.test(generation.text), 'TerrainSurface in a bundle that imports only generation');
    // the draw entry (E3) bundles alone, without a second copy of core: it imports core's types and its camera WGSL only
    // measured as the library ships it: gl-matrix external (null-graph depends on it; since E3.5 the draw imports none)
    const drawAlone = (await build({ stdin: { contents: `export * from './dist/terrain-draw.js';`, resolveDir: join(here, '..'), loader: 'js' }, bundle: true, minify: true, write: false, format: 'esm', logLevel: 'silent', external: ['gl-matrix'] })).outputFiles[0];
    assert.ok(!/NullGraphCompileError/.test(drawAlone.text), 'core bundled into null-graph/terrain/draw');
    const gzDraw = gzipSync(drawAlone.contents).length;
    console.log(`        EH10: null-graph/terrain/draw ${drawAlone.contents.length} B min, ${gzDraw} B min+gzip`);
    // the draw entry's line, with E3.3's shadows and E3.5's leaner shadow import: 8,833 B measured, 9,400 B (about 6%
    // above), approved by the user on 2026-11-27 ("9,400 B (Recommended)"). 1.3.3's material bindings (NG-28) bring it
    // to 9,446 B and the atlas refusal's hint (NG-29) to 9,501 B: 9,700 B (about 2% above), the user's on 2026-11-28
    // ("9,700 B (Recommended)"; docs/terrain-requests-design.md). 1.3.4's shadow fade (NG-33) brings it to 9,559 B and
    // the culls (NG-34) to 10,122 B, the faster and kept selection (NG-36) to 10,536 B, the range scale (NG-39) to
    // 10,665 B and the arrival morph (NG-35) to 12,042 B: 12,250 B, its measure plus about 200 B, the user's on
    // 2026-11-30 ("12,250 B (Recommended)"; docs/terrain-streaming-requests-design.md, Q-S4)
    assert.ok(gzDraw <= 12250, `null-graph/terrain/draw is ${gzDraw} B min+gzip, above its 12,250 B line`);
    const gz = gzipSync(alone.contents).length, gzGeneration = gzipSync(generation.contents).length;
    console.log(`        EH10: null-graph/terrain ${alone.contents.length} B min, ${gz} B min+gzip; generation alone ${generation.contents.length} B min, ${gzGeneration} B min+gzip`);
    // generation's line, approved by the user on 2026-11-27 ("yes approve 8000 B size line"): 7,496 B measured with
    // Q17's analytic slope and sampleGradient (6,497 B at E1's start), about 7% above. Set to 10,750 B by the user on
    // 2026-12-14 for NG-47's smooth corridors and NG-48's grade limit: 10,338 B measured, about 4% above
    assert.ok(gzGeneration <= 10750, `null-graph/terrain's generation is ${gzGeneration} B min+gzip, above its 10,750 B line`);
    // the whole entry's line, with E2's TerrainSurface: 13,210 B measured, 14,200 B (about 7.5% above), approved by the
    // user on 2026-11-27 ("ok yes u can commit and continue"). Set to 16,600 B by the user on 2026-12-14 for NG-47 and
    // NG-48: 15,963 B measured, about 4% above
    assert.ok(gz <= 16600, `null-graph/terrain is ${gz} B min+gzip, above its 16,600 B line`);
});
