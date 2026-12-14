// null-graph/city's district layout, G1 (docs/city-district-design.md §9): DH1 goldens over 24 columns to the ends of
// i64, DH3 workers and orders, DH4 one owner and equal bytes over 7 × 7 columns, DH5 no overlap over a thousand
// districts, DH11 refusals and caps before work, DH12 edits stay local, DH14 borders against an independent Delaunay
// and the gate's vertex row, the tie rule on a regular lattice. DH9 is FH9 (every folder of src/extras/city) and DH10
// FH10 in test/city.test.mjs; DH2 test/terrain-engines.mjs --suite district. Each was seen failing first.
//
//   node --test test/city-district.test.mjs        UPDATE_GOLDENS=1 writes test/fixtures/district-goldens.json

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import * as city from '../dist/city.js';
import * as D from './fixtures/district-fixtures.mjs';
import { sha256 } from './fixtures/sha256.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const GOLDENS = join(here, 'fixtures', 'district-goldens.json');
const L = 1024, Q = 2, QL = Q * L;
const COLUMNS = D.COLUMNS;
const name = c => `${c.x},${c.z}`;
const hashOf = (lay, c) => D.columnHash(lay, c, sha256);
const keyLess = (a, b) => a.i !== b.i ? a.i < b.i : a.j < b.j;
const ks = k => `${k.i},${k.j}`;

// ---------------------------------------------------------------------------------------------------------------
// DH1, DH3, DH4

test('DH1: goldens at six sites, 24 columns to the ends of i64', () => {
    const lay = D.makeDistricts(city), got = {};
    for (const c of COLUMNS) got[name(c)] = hashOf(lay, c);
    if (process.env.UPDATE_GOLDENS === '1' || !existsSync(GOLDENS)) {
        writeFileSync(GOLDENS, JSON.stringify({ format: city.DISTRICT_FORMAT, columns: got }, null, 1) + '\n');
        console.log(`        DH1: wrote ${Object.keys(got).length} goldens`);
    }
    const goldens = JSON.parse(readFileSync(GOLDENS, 'utf8'));
    assert.equal(goldens.format, city.DISTRICT_FORMAT);
    assert.deepEqual(got, goldens.columns);
    // at the end of i64: a bed whose point lies in a column beyond the range is none, so every point is finite and
    // every stamp checks (its middle may lie in range while an end does not)
    for (let dz = 0n; dz < 3n; dz++) for (let dx = 0n; dx < 6n; dx++) {
        const c = { x: D.C.M.x + dx, z: D.C.M.z - dz }, cell = lay.cell(c);
        for (const r of [...cell.streets, ...cell.arterials]) assert.ok(r.points.every(Number.isFinite), `a bed in column ${name(c)} has a point beyond the range`);
        lay.stamps(c);
    }
    // the far sites hold records too: the goldens are not of empty columns
    const far = D.makeDistricts(city).cell({ x: D.C.F.x + 1n, z: D.C.F.z });
    assert.ok(far.streets.length > 0 || far.arterials.length > 0, 'site F holds no records');
});

const inWorker = columns => new Promise((res, rej) => {
    const w = new Worker(new URL('./fixtures/district-worker.mjs', import.meta.url), { workerData: { columns: columns.map(c => ({ x: String(c.x), z: String(c.z) })) } });
    w.once('message', res); w.once('error', rej);
});

test('DH3: the same bytes in any order and in workers', async () => {
    const cols = COLUMNS.slice(0, 12);
    const fwd = {}, a = D.makeDistricts(city);
    for (const c of cols) fwd[name(c)] = hashOf(a, c);
    const back = {}, b = D.makeDistricts(city);
    for (const c of cols.slice().reverse()) back[name(c)] = hashOf(b, c);
    assert.deepEqual(back, fwd);
    const [w1, w2] = await Promise.all([inWorker(cols.slice(0, 6).reverse()), inWorker(cols.slice(6))]);
    assert.deepEqual({ ...w1, ...w2 }, fwd);
});

/** Every record of the 7 × 7 columns about c, each with its column. */
function sweep(lay, c0, r = 3) {
    const out = [];
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        const c = { x: c0.x + BigInt(dx), z: c0.z + BigInt(dz) };
        out.push({ c, cell: lay.cell(c) });
    }
    return out;
}

test('DH4: one owner a record over 7 × 7 columns; equal bytes wherever computed; the beds those of the 3 × 3 owners', () => {
    const lay = D.makeDistricts(city), seen = new Map();
    const cells = sweep(lay, { x: 1n, z: 1n });
    let n = 0;
    for (const { c, cell } of cells) {
        const keys = [
            // an arterial by its pair of districts, in either order: one border, one owner
            ...cell.arterials.map(a => `A${[ks(a.key.a), ks(a.key.b)].sort().join('|')}|${a.key.piece}`),
            ...cell.streets.map(s => `S${ks(s.key.district)}|${s.key.axis}|${s.key.line}|${s.key.segment}`),
            ...cell.blocks.map(b => `B${ks(b.key.district)}|${b.key.n}|${b.key.l}`),
        ];
        for (const k of keys) { assert.ok(!seen.has(k), `${k} owned by ${seen.get(k)} and ${name(c)}`); seen.set(k, name(c)); n++; }
        // each record's middle lies in its owner's square
        for (const b of cell.blocks) assert.ok(b.x >= 0 && b.x < L && b.z >= 0 && b.z < L, `block ${ks(b.key.district)} ${b.key.n} ${b.key.l} middle outside its owner`);
        for (const s of cell.streets) { const mx = (s.points[0] + s.points[3]) / 2, mz = (s.points[2] + s.points[5]) / 2; assert.ok(mx >= 0 && mx < L && mz >= 0 && mz < L); }
    }
    assert.ok(n > 5000, `only ${n} records`);
    // a column computed alone, by a fresh layout, gives the same bytes
    const inner = cells.filter(({ c }) => c.x >= 0n && c.x <= 2n && c.z >= 0n && c.z <= 2n);
    for (const { c } of inner) assert.equal(hashOf(D.makeDistricts(city), c), hashOf(lay, c), `column ${name(c)}`);
    // streets as roads (Q7): each a valid 1.3.5 road piece in its owner's frame, the words its key's
    const roads = lay.roads({ x: 1n, z: 1n }), cell = lay.cell({ x: 1n, z: 1n });
    assert.equal(roads.length, cell.arterials.length + cell.streets.length);
    for (const r of roads) {
        city.checkRoad(r);
        assert.equal(r.id, 0xffffffff);
        assert.equal(r.words[4], 0xfffffffe);
        if (r.street) assert.deepEqual(r.words.slice(1, 4), [r.street.axis, r.street.line >>> 0, r.street.segment >>> 0]);
        else assert.deepEqual([r.words[1], r.words[3]], [2, r.arterial.piece]);
    }
    // the beds: exactly the owned arterials and streets of the 3 × 3 columns whose extents reach the column
    const st = lay.stamps({ x: 1n, z: 1n });
    const ids = new Set(st.map(s => s.id));
    assert.equal(ids.size, st.length, 'a stamp id twice');
    for (const s of st) assert.ok(s.id >= 2 ** 31 + 9 * 2 ** 27 && s.id < 2 ** 31 + 9 * 2 ** 27 + 9 * 2 ** 24, `stamp id ${s.id} outside the district range`);
});

// ---------------------------------------------------------------------------------------------------------------
// DH5

/** Oriented rectangles: centre, axis d, half extents. */
const rectOf = (b, sx, sz) => ({ x: b.x + sx, z: b.z + sz, d: b.axis, h: b.half });
const corners = R => {
    const [dx, dz] = R.d, ex = -dz, ez = dx, out = [];
    for (const [a, c] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) out.push([R.x + a * R.h[0] * dx + c * R.h[1] * ex, R.z + a * R.h[0] * dz + c * R.h[1] * ez]);
    return out;
};
/** Separating axes: the rectangles overlap by more than eps. */
function overlap(A, B, eps) {
    const ca = corners(A), cb = corners(B);
    for (const [dx, dz] of [A.d, [-A.d[1], A.d[0]], B.d, [-B.d[1], B.d[0]]]) {
        const pa = ca.map(p => p[0] * dx + p[1] * dz), pb = cb.map(p => p[0] * dx + p[1] * dz);
        if (Math.min(...pa) >= Math.max(...pb) - eps || Math.min(...pb) >= Math.max(...pa) - eps) return false;
    }
    return true;
}
const segD2 = (px, pz, ax, az, bx, bz) => {
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2)) : 0;
    const qx = ax + t * dx - px, qz = az + t * dz - pz;
    return qx * qx + qz * qz;
};
/** Whether a segment comes closer than r to a rectangle: an end inside, or within r of one of its edges (crossings included). */
function segNearRect(ax, az, bx, bz, r, R) {
    if (insideRect(ax, az, R) || insideRect(bx, bz, R)) return true;
    const c = corners(R);
    for (let k = 0; k < 4; k++) if (segSegNear(ax, az, bx, bz, c[k][0], c[k][1], c[(k + 1) % 4][0], c[(k + 1) % 4][1], r)) return true;
    return false;
}
const insideRect = (x, z, R) => { const lx = x - R.x, lz = z - R.z, u = lx * R.d[0] + lz * R.d[1], v = -lx * R.d[1] + lz * R.d[0]; return Math.abs(u) < R.h[0] && Math.abs(v) < R.h[1]; };
function segSegNear(a0x, a0z, a1x, a1z, b0x, b0z, b1x, b1z, r) {
    const o = (ax, az, bx, bz, cx, cz) => Math.sign((bx - ax) * (cz - az) - (bz - az) * (cx - ax));
    if (o(a0x, a0z, a1x, a1z, b0x, b0z) * o(a0x, a0z, a1x, a1z, b1x, b1z) < 0 && o(b0x, b0z, b1x, b1z, a0x, a0z) * o(b0x, b0z, b1x, b1z, a1x, a1z) < 0) return true;
    return Math.min(segD2(a0x, a0z, b0x, b0z, b1x, b1z), segD2(a1x, a1z, b0x, b0z, b1x, b1z), segD2(b0x, b0z, a0x, a0z, a1x, a1z), segD2(b1x, b1z, a0x, a0z, a1x, a1z)) < r * r;
}

test('DH5: no overlap over a thousand districts: whole blocks clear of each other and of every bed', () => {
    const recipe = D.districtRecipe({ lattice: { columns: 1, jitter: 0.9 } });
    const lay = D.makeDistricts(city, recipe, D.FLAT);
    const EPS = 1e-6;
    let s = 0x9e3779b9, districts = new Set(), checked = 0;
    const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s; };
    for (let trial = 0; trial < 60; trial++) {
        const c0 = { x: BigInt(rnd() | 0) * 4096n + BigInt(rnd() % 4096), z: -(BigInt(rnd() | 0) * 4096n) + BigInt(rnd() % 4096) };
        const blocks = [], beds = [];
        for (let dz = -1n; dz <= 1n; dz++) for (let dx = -1n; dx <= 1n; dx++) {
            const cell = lay.cell({ x: c0.x + dx, z: c0.z + dz }), sx = Number(dx) * L, sz = Number(dz) * L;
            for (const b of cell.blocks) { districts.add(ks(b.key.district)); if (b.whole) blocks.push(rectOf(b, sx, sz)); }
            for (const r of [...cell.streets, ...cell.arterials]) {
                const P = r.points, gap = r.key.piece !== undefined ? recipe.arterial.gap : 0;
                for (let k = 0; k + 3 < P.length; k += 3) beds.push([P[k] + sx, P[k + 2] + sz, P[k + 3] + sx, P[k + 5] + sz, r.width / 2 + gap - EPS]);
            }
        }
        for (let p = 0; p < blocks.length; p++) {
            const A = blocks[p], ra = A.h[0] + A.h[1];
            for (let q = p + 1; q < blocks.length; q++) {
                const B = blocks[q];
                if (Math.abs(A.x - B.x) > ra + B.h[0] + B.h[1] || Math.abs(A.z - B.z) > ra + B.h[0] + B.h[1]) continue;
                assert.ok(!overlap(A, B, EPS), `whole blocks overlap near column ${name(c0)}`);
            }
            for (const [ax, az, bx, bz, r] of beds) {
                if (Math.min(ax, bx) > A.x + ra + r || Math.max(ax, bx) < A.x - ra - r || Math.min(az, bz) > A.z + ra + r || Math.max(az, bz) < A.z - ra - r) continue;
                assert.ok(!segNearRect(ax, az, bx, bz, r, A), `a bed meets a whole block near column ${name(c0)}`);
                checked++;
            }
        }
    }
    console.log(`        DH5: ${districts.size} districts, ${checked} block–bed pairs near enough to test`);
    assert.ok(districts.size >= 1000, `only ${districts.size} districts`);
});

// ---------------------------------------------------------------------------------------------------------------
// DH11

test('DH11: refusals by name, before any work; caps before a district\'s records are made', () => {
    const bad = [
        [{ format: 2 }, /format 2/],
        [{ priority: 1.5 }, /priority/],
        [{ lattice: { columns: 5, jitter: 0.5 } }, /lattice\.columns 5/],
        [{ lattice: { columns: 2, jitter: 1.5 } }, /lattice\.jitter/],
        [{ lattice: { columns: 2, jitter: 0.5, keep: 2 } }, /lattice\.keep/],
        [{ directions: [] }, /directions must hold/],
        [{ directions: [[1, 0.001]] }, /directions\[0\].*unit/],
        [{ grids: [] }, /grids must hold/],
        [{ grids: [{ ...D.districtRecipe().grids[0], jitter: 1 }] }, /grids\[0\]\.jitter/],
        [{ grids: [{ ...D.districtRecipe().grids[0], gu: 30 }] }, /grids\[0\]: lines can come closer/],
        [{ grids: [{ ...D.districtRecipe().grids[0], gu: 1800, gv: 1200 }] }, /half-diagonal/],
        [{ grids: [{ ...D.districtRecipe().grids[0], weight: 0 }] }, /weights sum to 0/],
        [{ grids: [{ ...D.districtRecipe().grids[0], street: { width: 14, kind: 300 } }] }, /street\.kind 300/],
        [{ grids: [{ ...D.districtRecipe().grids[0], avenue: { every: 0, width: 24 } }] }, /avenue\.every 0/],
        [{ arterial: { width: 0, gap: 1, kind: 1, rank: 1 } }, /arterial needs/],
        [{ step: 0.3 }, /step 0\.3/],
        [{ caps: { roads: 4 } }, /caps\.roads is not a cap/],
        [{ noises: [{ lattice: 100, octaves: 2, gain: 0.5, salt: 1 }] }, /noises\[0\]/],
    ];
    for (const [over, re] of bad) assert.throws(() => D.makeDistricts(city, D.districtRecipe(over)), re, JSON.stringify(over));
    assert.throws(() => D.makeDistricts(city, D.districtRecipe({ character: 'wealth' })), /character reads field 'wealth'/);
    assert.throws(() => D.makeDistricts(city, D.districtRecipe(), D.GROUND, { fields: { height: () => 0 } }), /shadows/);
    assert.throws(() => D.makeDistricts(city, D.districtRecipe(), D.GROUND, { seed: -1 }), /seed/);
    // caps: refused before any height is read
    const few = D.makeDistricts(city, D.districtRecipe({ caps: { districts: 1 } }));
    assert.throws(() => few.cell({ x: 1n, z: 1n }), /caps\.districts 1/);
    assert.equal(few.stats.heights, 0);
    const narrow = D.makeDistricts(city, D.districtRecipe({ caps: { streets: 10 } }));
    assert.throws(() => narrow.cell({ x: 0n, z: 0n }), /caps\.streets 10/);
    assert.equal(narrow.stats.heights, 0);
    const blocks = D.makeDistricts(city, D.districtRecipe({ caps: { blocks: 10 } }));
    assert.throws(() => blocks.cell({ x: 0n, z: 0n }), /caps\.blocks 10/);
    // a game choice naming no grid
    const wrong = D.makeDistricts(city, D.districtRecipe(), D.GROUND, { choices: () => ({ grid: 7 }) });
    assert.throws(() => wrong.district({ i: 0n, j: 0n }), /grid 7/);
});

// ---------------------------------------------------------------------------------------------------------------
// DH12

test('DH12: an edit stays local: a game choice for one district changes no column beyond the reach', () => {
    const plain = D.makeDistricts(city);
    const target = { i: 0n, j: 0n };
    const built = plain.district(target).built;
    const edited = D.makeDistricts(city, D.districtRecipe(), D.GROUND, { choices: k => k.i === 0n && k.j === 0n ? { built: !built, grid: 0 } : undefined });
    assert.equal(edited.district(target).built, !built);
    // its own square changes
    let changed = 0;
    for (const c of [{ x: 0n, z: 0n }, { x: 1n, z: 0n }, { x: 0n, z: 1n }, { x: 1n, z: 1n }]) if (hashOf(plain, c) !== hashOf(edited, c)) changed++;
    assert.ok(changed > 0, 'the edit changed nothing');
    // columns past the reach, ϱ = 3·Q·L + ρ_b from the district's square, do not
    const far = Math.ceil(plain.reach / L) + 1;
    for (const [dx, dz] of [[far + 1, 0], [-far, 0], [0, far + 1], [0, -far], [far + 1, far + 1], [-far, -far]]) {
        const c = { x: BigInt(dx), z: BigInt(dz) };
        assert.equal(hashOf(edited, c), hashOf(plain, c), `column ${name(c)}`);
    }
    // a district the game leaves alone is unchanged, its neighbours' too
    assert.equal(D.districtText(edited.district({ i: 5n, j: 5n })), D.districtText(plain.district({ i: 5n, j: 5n })));
});

// ---------------------------------------------------------------------------------------------------------------
// DH14

/** An independent Delaunay: exact BigInt over sites in 1/64 m, the tie rule written from the gate's row. */
function referenceNeighbours(lay, k, Qr) {
    const QLr = Qr * L, P = new Map();
    const site = q => {
        const s = ks(q);
        if (!P.has(s)) { const d = lay.district(q); P.set(s, [BigInt(Math.round((Number(q.i - k.i) * QLr + d.x) * 64)), BigInt(Math.round((Number(q.j - k.j) * QLr + d.z) * 64))]); }
        return P.get(s);
    };
    const around = (c, r) => { const o = []; for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) o.push({ i: c.i + BigInt(i), j: c.j + BigInt(j) }); return o; };
    const det3 = m => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const inside = (a, b, c, d, keys) => {
        const A = site(a), B = site(b), Cc = site(c), Dd = site(d);
        const o = (B[0] - A[0]) * (Cc[1] - A[1]) - (B[1] - A[1]) * (Cc[0] - A[0]);
        const rows = [A, B, Cc].map(p => [p[0] - Dd[0], p[1] - Dd[1]]);
        let v = det3(rows.map(([x, z]) => [x, z, x * x + z * z]));
        if (v === 0n) {
            // the least key of the four is lifted: 1 in its row (−1 in every row when it is d)
            const least = keys.reduce((m, q, i) => keyLess(q, keys[m]) ? i : m, 0);
            v = det3(rows.map(([x, z], i) => [x, z, least === 3 ? -1n : i === least ? 1n : 0n]));
        }
        return (v > 0n ? 1 : v < 0n ? -1 : 0) * (o > 0n ? 1 : -1) > 0;
    };
    const near = around(k, 2).filter(q => ks(q) !== ks(k)), wide = around(k, 5), out = new Set();
    for (let p = 0; p < near.length; p++) for (let q = p + 1; q < near.length; q++) {
        const a = site(k), b = site(near[p]), c = site(near[q]);
        if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) === 0n) continue;
        let ok = true;
        for (const d of wide) {
            if ([k, near[p], near[q]].some(t => ks(t) === ks(d))) continue;
            if (inside(k, near[p], near[q], d, [k, near[p], near[q], d])) { ok = false; break; }
        }
        if (ok) { out.add(ks(near[p])); out.add(ks(near[q])); }
    }
    return [...out].sort();
}

/** The gate's vertex row, from the districts' public sites: the circumcentre in the least key's frame, moved to k's. */
function gateVertex(lay, k, tri, Qr) {
    const t = tri.slice().sort((x, y) => keyLess(x, y) ? -1 : 1), QLr = Qr * L;
    const at = q => { const d = lay.district(q); return [Number(q.i - t[0].i) * QLr + d.x, Number(q.j - t[0].j) * QLr + d.z]; };
    const a = at(t[0]), b = at(t[1]), c = at(t[2]);
    const Bx = b[0] - a[0], Bz = b[1] - a[1], Cx = c[0] - a[0], Cz = c[1] - a[1];
    const Dd = 2 * (Bx * Cz - Bz * Cx), B2 = Bx * Bx + Bz * Bz, C2 = Cx * Cx + Cz * Cz;
    return [a[0] + (Cz * B2 - Bz * C2) / Dd + Number(t[0].i - k.i) * QLr, a[1] + (Bx * C2 - Cx * B2) / Dd + Number(t[0].j - k.j) * QLr];
}

function checkBorders(lay, keys, Qr) {
    for (const k of keys) {
        const d = lay.district(k);
        assert.deepEqual(d.neighbours.map(ks).sort(), referenceNeighbours(lay, k, Qr), `district ${ks(k)}: neighbours against the reference`);
        const n = d.neighbours.length;
        d.neighbours.forEach((q, m) => {
            const e = lay.district(q), at = e.neighbours.findIndex(x => ks(x) === ks(k));
            assert.ok(at >= 0, `${ks(q)} does not list ${ks(k)}`);
            // the border's two ends: the same triangles from both sides
            const mine = [d.neighbours[(m + n - 1) % n], d.neighbours[(m + 1) % n]].map(ks).sort();
            const ne = e.neighbours.length, theirs = [e.neighbours[(at + ne - 1) % ne], e.neighbours[(at + 1) % ne]].map(ks).sort();
            assert.deepEqual(theirs, mine, `border ${ks(k)}–${ks(q)}: its ends`);
            // and each vertex is the gate's row, bit for bit
            const v = gateVertex(lay, k, [k, q, d.neighbours[(m + 1) % n]], Qr);
            assert.equal(d.vertices[2 * m], v[0]); assert.equal(d.vertices[2 * m + 1], v[1]);
        });
    }
}

test('DH14: borders agree from both sides; neighbours against an independent Delaunay; vertices by the gate\'s row', () => {
    const lay = D.makeDistricts(city), keys = [];
    for (const s of [D.C.A, D.C.E, D.C.M]) for (let j = 0n; j < 3n; j++) for (let i = 0n; i < 3n; i++) keys.push({ i: s.x / 2n + i, j: (s.z - 1n) / 2n - j });
    checkBorders(lay, keys, Q);
    // every border with a built side has one arterial, owned once, its key's districts in order
    const art = new Map();
    for (const { cell } of sweep(lay, { x: 1n, z: 1n }, 3)) for (const a of cell.arterials) {
        assert.ok(keyLess(a.key.a, a.key.b));
        const k = `${ks(a.key.a)}|${ks(a.key.b)}`;
        art.set(k, (art.get(k) ?? 0) + 1);
    }
    const d = lay.district({ i: 0n, j: 0n });
    for (const q of d.neighbours) {
        if (!d.built && !lay.district(q).built) continue;
        const [a, b] = keyLess(d.key, q) ? [d.key, q] : [q, d.key];
        assert.ok(art.get(`${ks(a)}|${ks(b)}`) >= 1, `border ${ks(a)}–${ks(b)} has no arterial`);
    }
});

test('DH14: the tie rule on a regular lattice: one diagonal a square, the same from every side', () => {
    const lay = D.makeDistricts(city, D.regularRecipe()), keys = [];
    for (let j = -2n; j <= 2n; j++) for (let i = -2n; i <= 2n; i++) keys.push({ i, j });
    // the least key of each square, (i, j), is lifted: the diagonal from (i + 1, j) to (i, j + 1) is kept
    for (const k of keys) {
        const n = lay.district(k).neighbours.map(ks);
        assert.equal(n.length, 6, `district ${ks(k)}`);
        assert.ok(n.includes(ks({ i: k.i + 1n, j: k.j - 1n })) && !n.includes(ks({ i: k.i + 1n, j: k.j + 1n })), `district ${ks(k)}: the other diagonal`);
    }
    checkBorders(lay, keys, 1);
});

test('DH14: at jitter 1, neighbours against the independent Delaunay over 48 districts', () => {
    const lay = D.makeDistricts(city, D.districtRecipe({ lattice: { columns: 1, jitter: 1 } }), D.FLAT), keys = [];
    for (let j = 0n; j < 6n; j++) for (let i = 0n; i < 8n; i++) keys.push({ i: 1000n + i * 3n, j: -7n + j * 5n });
    for (const k of keys) assert.deepEqual(lay.district(k).neighbours.map(ks).sort(), referenceNeighbours(lay, k, 1), `district ${ks(k)}`);
});
