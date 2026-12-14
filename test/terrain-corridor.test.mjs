// null-graph/terrain's smooth corridor (NG-47) and grade limit (NG-48): SC1–SC6, SC10 and GL1–GL3 of
// docs/terrain-corridor-design.md §10, with format 1 left as it was (P10). SC7 and SC8 (format 1's goldens unchanged,
// the smooth goldens) are EH1's two halves in test/terrain.test.mjs, and SC9 is its EH9 scan; test/terrain-engines.mjs
// runs SC8 in every engine (EH2).
//
//   npm run build:lib && node --test test/terrain-corridor.test.mjs
//   NG_TERRAIN_DIST=<a terrain.js> node --test test/terrain-corridor.test.mjs      against another build (seen failing)

import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { C, HAIRPIN, LOOP, OPEN, RECIPE, SEED, SMOOTH_SRC, SMOOTH_STAMPS, SMOOTH_TILES, ZIGZAG } from './fixtures/terrain-fixtures.mjs';

const T = await import(process.env.NG_TERRAIN_DIST ? pathToFileURL(process.env.NG_TERRAIN_DIST).href : '../dist/terrain.js');

/** Flat ground at 0 with no materials: a stamp's own shape shows in the heights, h = T·w for a flatten, a·w for a raise. */
const FLAT = { ...RECIPE, layers: [], materials: [], base: 0 };
const height = (recipe, list, x, z, column = C.A) => T.sampleHeight(recipe, SEED, () => list, column, x, z);
const gradient = (recipe, list, x, z, column = C.A) => T.sampleGradient(recipe, SEED, () => list, column, x, z);
const corridor = (id, points, width, falloff, op = 'flatten', amount = 0, smooth = true) =>
    ({ id, priority: 0, anchor: C.A, shape: { kind: 'corridor', points, width, smooth }, falloff, op, amount });
const plain = st => ({ ...st, shape: { ...st.shape, smooth: false } });
let seed = 0x2026;
const U = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;

/** A point within `reach` of a random segment of the polyline: [x, z]. */
function near(points, reach) {
    const k = Math.floor(U() * (points.length - 1)), a = points[k], b = points[k + 1], t = U();
    const ex = b.x - a.x, ez = b.z - a.z, l = Math.sqrt(ex * ex + ez * ez), o = (U() * 2 - 1) * reach;
    return [a.x + t * ex - (ez / l) * o, a.z + t * ez + (ex / l) * o];
}

// ---------------------------------------------------------------------------------------------------------------
// SC1: continuous and C1 (P1, P2), by halving the step: a jump's largest step stays as the spacing halves, a continuous
// value's halves, and so does a continuous slope's
// ---------------------------------------------------------------------------------------------------------------
/** The largest step of h and of ∇h along a line of `len` metres from (x0, z0), direction (dx, dz), every s metres. */
function steps(recipe, list, x0, z0, dx, dz, len, s) {
    let ph = 0, pgx = 0, pgz = 0, maxH = 0, maxG = 0;
    const n = Math.round(len / s);
    for (let i = 0; i <= n; i++) {
        const g = gradient(recipe, list, x0 + dx * (i * s), z0 + dz * (i * s));
        if (!g.every(Number.isFinite)) throw new Error(`a value not finite, [${g}], at (${x0 + dx * (i * s)}, ${z0 + dz * (i * s)})`);
        if (i > 0) { maxH = Math.max(maxH, Math.abs(g[0] - ph)); maxG = Math.max(maxG, Math.abs(g[1] - pgx), Math.abs(g[2] - pgz)); }
        ph = g[0]; pgx = g[1]; pgz = g[2];
    }
    return { maxH, maxG };
}
// lines through the hairpin's arc, the inside of its bend and between its arms; across the loop's seam; across the open
// corridor's start and its peak; through the zigzag, where the fallback N acts
const LINES = [
    ['hairpin', HAIRPIN, 360, 605, 1, 0, 90], ['hairpin', HAIRPIN, 360, 614, 1, 0, 90], ['hairpin', HAIRPIN, 360, 622, 1, 0, 90],
    ['hairpin', HAIRPIN, 405, 570, 0, 1, 90], ['hairpin', HAIRPIN, 300, 570, 0, 1, 90], ['hairpin', HAIRPIN, 390, 570, 0, 1, 90],
    ['loop', LOOP, 890, 750, 1, 0, 60], ['loop', LOOP, 915, 715, 0, 1, 70], ['loop', LOOP, 925, 715, 0, 1, 70],
    ['open', OPEN, 525, 120, 1, 0, 70], ['open', OPEN, 553, 95, 0, 1, 50], ['open', OPEN, 650, 165, 1, 0, 70], ['open', OPEN, 681, 125, 0, 1, 80],
    ['zigzag', ZIGZAG, 390, 709.5, 1, 0, 60], ['zigzag', ZIGZAG, 427, 690, 0, 1, 40],                   // where the fallback acts
];
const FIX = { hairpin: [12, 20], loop: [14, 16], open: [10, 14], zigzag: [12, 20] };

test('SC1: a smooth corridor\'s height and slope are continuous through hairpins, between arms, across a loop\'s seam and an open end; format 1\'s jump there', () => {
    let worst = Infinity, at = '', format1Jumps = 0;
    for (const [name, points, x0, z0, dx, dz, len] of LINES) {
        const [width, falloff] = FIX[name];
        for (const [op, amount] of [['flatten', 0], ['raise', 2]]) {
            const st = corridor(1, points, width, falloff, op, amount);
            const a = steps(FLAT, [st], x0, z0, dx, dz, len, 0.02), b = steps(FLAT, [st], x0, z0, dx, dz, len, 0.01);
            for (const [what, s2, s1] of [['height', a.maxH, b.maxH], ['slope', a.maxG, b.maxG]]) {
                if (s1 < 1e-12) continue;                                          // nothing moves on this line
                const ratio = s2 / s1;
                if (ratio < worst) { worst = ratio; at = `${name} ${op} ${what} on the line from (${x0}, ${z0}) toward (${dx}, ${dz}): ${s2} at 2 cm, ${s1} at 1 cm`; }
            }
            // format 1 on the same line: its height jumps where the nearest segment changes (the inside of a bend)
            const f2 = steps(FLAT, [plain(st)], x0, z0, dx, dz, len, 0.02), f1 = steps(FLAT, [plain(st)], x0, z0, dx, dz, len, 0.01);
            if (f1.maxH > 1e-12 && f2.maxH / f1.maxH < 1.3) format1Jumps++;
        }
    }
    console.log(`        SC1: ${LINES.length * 2} lines, the smallest ratio of steps at 2 cm to steps at 1 cm ${worst.toFixed(3)} (${at}); format 1 jumps on ${format1Jumps}`);
    assert.ok(worst >= 1.8, `a jump or a crease: ${at}`);
    assert.ok(format1Jumps >= 4, `format 1 jumped on only ${format1Jumps} lines: the lines miss the bends`);
});

// ---------------------------------------------------------------------------------------------------------------
// SC2: the reach (P3). D ≥ min D_k, so a smooth corridor weighs no more than format 1's, and nothing where format 1's is 0
// ---------------------------------------------------------------------------------------------------------------
test('SC2: a smooth corridor reaches no farther than format 1\'s, and weighs no more anywhere', () => {
    let n = 0, outside = 0;
    for (const [name, points] of [['hairpin', HAIRPIN], ['loop', LOOP], ['open', OPEN]]) {
        const [width, falloff] = FIX[name], st = corridor(1, points, width, falloff, 'raise', 1);
        for (let q = 0; q < 3000; q++) {
            const [x, z] = near(points, width / 2 + falloff + 15), hs = height(FLAT, [st], x, z), hf = height(FLAT, [plain(st)], x, z);
            n++;
            assert.ok(hs <= hf, `${name} at (${x}, ${z}): the smooth weight ${hs} is above format 1's ${hf}`);
            if (hf === 0) { outside++; assert.equal(hs, 0, `${name} at (${x}, ${z}): the smooth corridor weighs ${hs} where format 1's weighs 0`); }
        }
    }
    console.log(`        SC2: ${n} points (${outside} beyond format 1's reach)`);
    assert.ok(outside > 1000);
});

// ---------------------------------------------------------------------------------------------------------------
// SC3: joints (P4), mid-segment (P5) and an open end (P6), exactly
// ---------------------------------------------------------------------------------------------------------------
test('SC3: a smooth corridor passes through its joints\' heights, is format 1\'s mid-segment to the bit, and flat past an open end', () => {
    // P4: every interior joint (turns ≤ 120°, no other part within c), a loop's seam included; flat ground at 0, so h = T
    let joints = 0;
    for (const [name, points, from, to] of [['hairpin', HAIRPIN, 1, HAIRPIN.length - 1], ['loop', LOOP, 0, LOOP.length - 1], ['open', OPEN, 1, OPEN.length - 1]]) {
        const [width, falloff] = FIX[name], st = corridor(1, points, width, falloff);
        for (let j = from; j < to; j++) { joints++; assert.equal(height(FLAT, [st], points[j].x, points[j].z), points[j].y, `${name} joint ${j}`); }
    }
    // P5: the open corridor's long segment between two short ones, at every offset of its reach, on the noise: the heights
    // and slopes of format 1's corridor, bit for bit
    const open = corridor(1, OPEN, 10, 14);
    let mids = 0;
    for (let q = 0; q < 2000; q++) {
        const a = OPEN[1], b = OPEN[2], t = 0.15 + 0.65 * U(), o = (U() * 2 - 1) * 20, ex = b.x - a.x, ez = b.z - a.z, l = Math.sqrt(ex * ex + ez * ez);
        const x = a.x + t * ex - (ez / l) * o, z = a.z + t * ez + (ex / l) * o;
        assert.ok(Object.is(height(RECIPE, [open], x, z), height(RECIPE, [plain(open)], x, z)), `mid-segment height at (${x}, ${z})`);
        assert.deepEqual(gradient(RECIPE, [open], x, z), gradient(RECIPE, [plain(open)], x, z), `mid-segment slope at (${x}, ${z})`);
        mids++;
    }
    // P6: past the start's strip (its first segment is 4 m, so b = 2 m) and within r, the target is the start's height, flat
    let ends = 0;
    for (let q = 0; q < 200; q++) {
        const x = 551.2 + 2.6 * U(), z = 119 + 2 * U(), g = gradient(FLAT, [open], x, z);
        assert.equal(height(FLAT, [open], x, z), 11.5, `past the start at (${x}, ${z})`);
        assert.deepEqual(g, [11.5, 0, 0], `the slope past the start at (${x}, ${z})`);
        ends++;
    }
    console.log(`        SC3: ${joints} joints at their heights; ${mids} mid-segment points format 1's to the bit; ${ends} points past an end flat`);
});

// ---------------------------------------------------------------------------------------------------------------
// SC4: bounds (P7). A smooth target can rise above its points beside a peak; columnBounds widens by O and encloses it
// ---------------------------------------------------------------------------------------------------------------
test('SC4: a smooth target overshoots its points beside a peak, and columnBounds still encloses every sample', () => {
    const open = corridor(1, OPEN, 10, 14);
    let top = -Infinity, samples = 0;
    for (const [recipe, list] of [[FLAT, [open]], [RECIPE, [open]], [RECIPE, SMOOTH_STAMPS.filter(st => st.anchor === C.A)]]) {
        const [lo, hi] = T.columnBounds(recipe, () => list, C.A);
        for (const k of [{ level: 3, i: 5, j: 1 }, { level: 4, i: 10, j: 2 }, { level: 2, i: 2, j: 0 }, { level: 5, i: 21, j: 4 }]) {
            const tile = T.makeTile(recipe, SEED, () => list, { column: C.A, ...k });
            for (const h of tile.heights) {
                samples++;
                assert.ok(h >= lo && h <= hi, `a sample ${h} outside the column's bounds [${lo}, ${hi}]`);
                if (recipe === FLAT) top = Math.max(top, h);
            }
        }
    }
    console.log(`        SC4: ${samples} samples within their bounds; on flat ground the open corridor's highest sample ${top} m, its points' highest 48 m`);
    assert.ok(top > 48, 'no overshoot beside the peak: the test does not reach what O is for');
});

// ---------------------------------------------------------------------------------------------------------------
// SC5: any tile (P8): a sample's bits from every tile and level are the point function's, the boxes' segment lists in
// ---------------------------------------------------------------------------------------------------------------
test('SC5: every smooth tile\'s samples equal their point evaluation, at every level; a box\'s segment list keeps a segment c + η past the reach', () => {
    const N = RECIPE.tileQuads, count = N + 3;
    let checked = 0;
    const same = (recipe, src, k, stride) => {
        const tile = T.makeTile(recipe, SEED, src, k), Ts = recipe.cellSize / (1 << k.level), s = Ts / N;
        let differ = 0;
        for (let b = 0; b < count; b += stride) for (let a = 0; a < count; a += stride) {
            const h = T.sampleHeight(recipe, SEED, src, k.column, k.i * Ts + (a - 1) * s, k.j * Ts + (b - 1) * s);
            checked++;
            if (!Object.is(Math.fround(h) === 0 ? 0 : Math.fround(h), tile.heights[b * count + a])) differ++;
        }
        return differ;
    };
    for (const k of SMOOTH_TILES) assert.equal(same(RECIPE, SMOOTH_SRC, k, 3), 0, `tile ${k.name}`);
    // a U whose arms are 33 m apart (reach 16 m, c + η 4.5 m): a tile under one arm, 17.5 m from the other at its halo, holds
    // samples 15 m from the near arm and 18 m from the far one, which the gates let in (18 − 15 < c)
    const u = corridor(1, [{ x: 100, z: 497, y: 20 }, { x: 600, z: 497, y: 22 }, { x: 600, z: 530, y: 22.6 }, { x: 100, z: 530, y: 25 }], 12, 10);
    assert.equal(same(FLAT, () => [u], { column: C.A, level: 5, i: 10, j: 15 }, 1), 0, 'the tile under one arm of the U');
    console.log(`        SC5: ${checked} samples equal their point evaluation`);
});

// ---------------------------------------------------------------------------------------------------------------
// SC6: the slope (P9): sampleGradient's analytic gradient against central differences of sampleHeight
// ---------------------------------------------------------------------------------------------------------------
test('SC6: sampleGradient through smooth corridors and grade limits agrees with central differences of sampleHeight', () => {
    const e = 1e-5, src = SMOOTH_STAMPS.filter(st => st.anchor === C.A);
    let worst = 0, at = '', n = 0;
    for (const recipe of [FLAT, RECIPE]) {
        for (const [points, reach] of [[HAIRPIN, 26], [LOOP, 23], [OPEN, 45]]) {
            for (let q = 0; q < 700; q++) {
                const [x, z] = near(points, reach), g = gradient(recipe, src, x, z);
                const fx = (height(recipe, src, x + e, z) - height(recipe, src, x - e, z)) / (2 * e);
                const fz = (height(recipe, src, x, z + e) - height(recipe, src, x, z - e)) / (2 * e);
                const err = Math.max(Math.abs(fx - g[1]), Math.abs(fz - g[2]));
                n++;
                if (err > worst) { worst = err; at = `(${x}, ${z}): [${g[1]}, ${g[2]}] against [${fx}, ${fz}]`; }
            }
        }
        for (let q = 0; q < 700; q++) {                                           // about the graded disc (stamp 34)
            const a = U() * 2 * Math.PI, d = 25 + 80 * U(), x = 300 + d * Math.cos(a), z = 300 + d * Math.sin(a), g = gradient(recipe, src, x, z);
            const fx = (height(recipe, src, x + e, z) - height(recipe, src, x - e, z)) / (2 * e);
            const fz = (height(recipe, src, x, z + e) - height(recipe, src, x, z - e)) / (2 * e);
            const err = Math.max(Math.abs(fx - g[1]), Math.abs(fz - g[2]));
            n++;
            if (err > worst) { worst = err; at = `(${x}, ${z}): [${g[1]}, ${g[2]}] against [${fx}, ${fz}]`; }
        }
    }
    console.log(`        SC6: ${n} gradients, the worst difference ${worst.toExponential(2)} at ${at}`);
    assert.ok(worst < 1e-6, `the slope differs from its differences: ${at}`);
});

// ---------------------------------------------------------------------------------------------------------------
// SC10: the refusals of §4.2 and §11, and format 1 unchanged (P10)
// ---------------------------------------------------------------------------------------------------------------
test('SC10: each refusal of a smooth corridor, a grade limit or an unknown key, by its message; smooth: false is format 1', () => {
    const base = { ...corridor(40, OPEN, 10, 15), id: 40 };
    const no = (st, re) => assert.throws(() => T.checkStamp(st), re);
    no({ ...base, shape: { ...base.shape, smooth: 1 } }, /Stamp 40: smooth 1 is not a boolean\./);
    no({ ...base, shape: { kind: 'disc', x: 10, z: 10, radius: 5, smooth: true } }, /Stamp 40: smooth applies to corridors only\./);
    no({ ...base, shape: { ...base.shape, width: 0 } }, /Stamp 40: a smooth corridor needs a width > 0\./);
    no({ ...base, shape: { ...base.shape, points: [{ x: 100, z: 100, y: 0 }, { x: 200, z: 100, y: 0 }, { x: 100, z: 100.0001, y: 0 }] } },
        /Stamp 40: corridor points 0, 1 and 2 turn back on themselves; a smooth corridor's joints turn by less than 179\.9°\./);
    const seam = [{ x: 100, z: 100, y: 0 }, { x: 200, z: 100, y: 0 }, { x: 250, z: 150, y: 0 }, { x: 300, z: 100, y: 0 }, { x: 100, z: 100, y: 0 }];
    no({ ...base, shape: { ...base.shape, points: seam } }, /Stamp 40: corridor points 3, 0 and 1 turn back on themselves/);
    no({ ...base, maxGrade: 0.3 }, /Stamp 40: maxGrade needs maxFalloff\./);
    no({ ...base, maxFalloff: 40 }, /Stamp 40: maxFalloff needs maxGrade\./);
    no({ ...base, op: 'raise', amount: 1, maxGrade: 0.3, maxFalloff: 40 }, /Stamp 40: maxGrade applies to flatten only, not 'raise'\./);
    no({ ...base, maxGrade: 0, maxFalloff: 40 }, /Stamp 40: maxGrade 0 is not a finite number > 0\./);
    no({ ...base, maxGrade: 0.3, maxFalloff: 10 }, /Stamp 40: maxFalloff 10 is not above the falloff, 15\./);
    no({ ...base, maxGrade: 0.3, maxFalloff: Infinity }, /Stamp 40: maxFalloff Infinity is not a finite number\./);
    no({ ...base, maxgrade: 0.3 }, /Stamp 40: key 'maxgrade' is not part of format 1\./);
    no({ ...base, shape: { kind: 'corridor', points: OPEN, width: 10, smoth: true } }, /Stamp 40: key 'smoth' of its corridor shape is not part of format 1\./);
    // maxFalloff is the reach: a disc 2^20 m out passes with its falloff and is refused with its maxFalloff
    const far = { id: 41, priority: 0, anchor: C.A, shape: { kind: 'disc', x: 1048000, z: 0, radius: 10 }, falloff: 10, op: 'flatten', amount: 0 };
    T.checkStamp(far);
    no({ ...far, maxGrade: 0.3, maxFalloff: 1000 }, /Stamp 41: it reaches 1,049,010 m from its anchor's origin, beyond 2\^20 m/);
    // accepted: a loop, and smooth: false on a corridor of width 0 (format 1's)
    T.checkStamp(corridor(42, LOOP, 14, 16));
    T.checkStamp({ ...corridor(43, OPEN, 0, 5), shape: { kind: 'corridor', points: OPEN, width: 0, smooth: false } });
    // P10: smooth: false is format 1's, bit for bit
    const f1 = { id: 44, priority: 0, anchor: C.A, shape: { kind: 'corridor', points: HAIRPIN, width: 12 }, falloff: 20, op: 'flatten', amount: 0 };
    for (let q = 0; q < 300; q++) {
        const [x, z] = near(HAIRPIN, 30);
        assert.deepEqual(gradient(RECIPE, [plain(f1)], x, z), gradient(RECIPE, [f1], x, z), `smooth: false at (${x}, ${z})`);
    }
});

// ---------------------------------------------------------------------------------------------------------------
// GL1–GL3: the grade limit
// ---------------------------------------------------------------------------------------------------------------
// a level road at 40 m across a plane rising 0.1 a metre in x (an image stamp: bilinear over 2 × 2 corners is the plane);
// the gap Δ = 40 − h runs from +20 to −20 m along it, so the falloff passes the knee (f_h = F ∓ κ) on both sides
const PLANE = { id: 1, priority: 0, anchor: C.A, shape: { kind: 'image', x: 300, z: 300, spacing: 400, cols: 2, rows: 2, heights: new Float32Array([20, 60, 20, 60]) }, falloff: 0, op: 'set', amount: 0 };
const LEVEL = { id: 2, priority: 1, anchor: C.A, shape: { kind: 'corridor', points: [{ x: 300, z: 500, y: 40 }, { x: 700, z: 500, y: 40 }], width: 12 }, falloff: 8, op: 'flatten', amount: 0, maxGrade: 0.35, maxFalloff: 60 };

test('GL1: across the knee of the cap and across the gap, a grade-limited height and slope stay continuous', () => {
    const G = 0.35, f = 8, F = 60, kn = (F - f) / 4, run = d => Math.sqrt(d * d - f * f) * G / 1.5 / 0.1;   // x − 500 where f_h = d
    const windows = [
        [500 + run(F - kn), [20, 30, 40, 50]], [500 - run(F - kn), [20, 30, 40, 50]], [500 + run(F + kn), [30, 45, 60]], [500 - run(F + kn), [30, 45, 60]],
        [500 + (G * f / 1.5) / 0.1, [8, 10, 12]], [500, [8, 10, 12]],               // where Orion Racer's max(f, 1.5|Δ|/G) has its kink, and Δ = 0
    ];
    let worst = Infinity, at = '', moved = 0;
    for (const [x0, offsets] of windows) {
        for (const o of offsets) {
            const a = steps(FLAT, [PLANE, LEVEL], x0 - 2, 500 + o, 1, 0, 4, 0.02), b = steps(FLAT, [PLANE, LEVEL], x0 - 2, 500 + o, 1, 0, 4, 0.01);
            for (const [what, s2, s1] of [['height', a.maxH, b.maxH], ['slope', a.maxG, b.maxG]]) {
                if (s1 < 1e-12) continue;
                if (s2 / s1 < worst) { worst = s2 / s1; at = `${what} about x ${x0.toFixed(2)}, ${o} m off the centre line: ${s2} at 2 cm, ${s1} at 1 cm`; }
            }
            const { maxGrade, maxFalloff, ...unlimited } = LEVEL;
            if (height(FLAT, [PLANE, LEVEL], x0, 500 + o) !== height(FLAT, [PLANE, unlimited], x0, 500 + o)) moved++;
        }
    }
    console.log(`        GL1: the smallest ratio of steps at 2 cm to steps at 1 cm ${worst.toFixed(3)} (${at}); the limit moved the ground on ${moved} of the lines`);
    assert.ok(worst >= 1.8, `a crease: ${at}`);
    assert.ok(moved >= 12, 'the grade limit moved too few of the lines: the test does not reach the knee');
});

test('GL2: on level ground the grade-limited shoulder is no steeper than maxGrade; without the limit it is', () => {
    const road = { ...LEVEL, shape: { ...LEVEL.shape, points: [{ x: 200, z: 500, y: 10 }, { x: 800, z: 500, y: 10 }] } };
    const { maxGrade, maxFalloff, ...unlimited } = road;
    let steep = 0, steepUnlimited = 0, reach = 0;
    for (let z = 500; z <= 570; z += 0.05) {
        const g = gradient(FLAT, [road], 500, z), u = gradient(FLAT, [unlimited], 500, z);
        steep = Math.max(steep, Math.abs(g[2])); steepUnlimited = Math.max(steepUnlimited, Math.abs(u[2]));
        if (g[0] > 0) reach = z - 500;
    }
    console.log(`        GL2: the steepest shoulder ${steep.toFixed(4)} against maxGrade 0.35 (${steepUnlimited.toFixed(3)} without it), reaching ${reach.toFixed(2)} m from the centre line`);
    assert.ok(steep <= 0.35 && steep > 0.3, `the steepest shoulder grade ${steep}`);
    assert.ok(steepUnlimited > 1.8, `without the limit ${steepUnlimited}`);
    assert.ok(reach > 45, `the shoulder reaches ${reach} m: the falloff did not widen`);
});

test('GL3: stampExtent reaches maxFalloff, and a tile only maxFalloff reaches keeps the stamp, to its samples\' bits', () => {
    const disc = SMOOTH_STAMPS.find(st => st.id === 34), { maxGrade, maxFalloff, ...unlimited } = disc;
    assert.equal(typeof T.stampExtent, 'function', 'stampExtent is not exported from null-graph/terrain');
    assert.deepEqual(T.stampExtent(disc), [200, 400, 200, 400]);
    assert.deepEqual(T.stampExtent(unlimited), [260, 340, 260, 340]);
    const k = { column: C.A, level: 5, i: 11, j: 9 };                              // x 352 to 384: 52 m from the centre, past r + f = 40
    const tile = T.makeTile(FLAT, SEED, () => [disc], k), bare = T.makeTile(FLAT, SEED, () => [unlimited], k), N = RECIPE.tileQuads, count = N + 3;
    assert.ok(bare.heights.every(h => h === 0), 'the stamp without its limit reaches the tile');
    assert.ok(tile.max > 1, `the tile is ${tile.max} m at most: the limit's reach did not arrive`);
    let differ = 0;
    for (let b = 0; b < count; b++) for (let a = 0; a < count; a++) {
        const h = height(FLAT, [disc], k.i * 32 + (a - 1) * 0.5, k.j * 32 + (b - 1) * 0.5);
        if (!Object.is(Math.fround(h) === 0 ? 0 : Math.fround(h), tile.heights[b * count + a])) differ++;
    }
    assert.equal(differ, 0, `${differ} samples differ from their point evaluation`);
});
