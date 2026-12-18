// null-graph/city's district layout, G1 and G2 (docs/city-district-design.md §9): DH1 goldens over 24 columns to the
// ends of i64, G2's lots at 12 of them and Y1's decks and Y2's halls, open-topped and roofed, at the same 12
// (docs/city-deck-design.md's YH1), DH3 workers and
// orders, DH4 one owner and equal bytes over 7 × 7 columns and covers against its rule, DH5 no overlap over a thousand
// districts (blocks, lots and boxes), DH11 refusals and caps before work, DH12 edits stay local, DH14 borders against an
// independent Delaunay and the gate's vertex row, the tie rule on a regular lattice. G2's DH6–DH8, DH13 and DH15 are in
// test/city-district-lots.test.mjs, Y1's YH3–YH12 in test/city-deck.test.mjs. DH9 is FH9 (every folder of
// src/extras/city) and DH10 FH10 in test/city.test.mjs; DH2 test/terrain-engines.mjs --suite district. Each was seen
// failing first.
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

test('DH1: goldens at six sites, 24 columns to the ends of i64, and G2\'s lots at 12 of them; format 2 with no lots gives format 1\'s bytes. YH1: Y1\'s decks and Y2\'s halls, open-topped and roofed, at the same 12; format 3 with no decks gives format 2\'s bytes, and halls never chosen with no roof Y1\'s', () => {
    const lay = D.makeDistricts(city), lots = D.makeDistricts(city, D.lotsRecipe()), decks = D.makeDistricts(city, D.decksRecipe()), got = {};
    for (const c of COLUMNS) got[name(c)] = hashOf(lay, c);
    for (const c of D.LOTS_COLUMNS) got[`lots/${name(c)}`] = hashOf(lots, c);
    for (const c of D.LOTS_COLUMNS) got[`decks/${name(c)}`] = hashOf(decks, c);
    // Y2's, a layout each, let go once read (each holds its pillars): its goldens, its records finite at the end of
    // i64, and block slabs, pillars and part 129s near 0 and at the end of i64
    for (const [nm, recipe] of [['halls', D.hallsRecipe], ['roofed', D.roofedRecipe]]) {
        const l = D.makeDistricts(city, recipe());
        for (const c of D.LOTS_COLUMNS) got[`${nm}/${name(c)}`] = hashOf(l, c);
        for (let dz = 0n; dz < 3n; dz++) for (let dx = 0n; dx < 6n; dx++) {
            const cell = l.cell({ x: D.C.M.x + dx, z: D.C.M.z - dz });
            for (const x of [...cell.boxes, ...cell.slabs, ...cell.pillars]) assert.ok([x.x, x.y, x.z, ...x.half].every(Number.isFinite), `${nm}: a box, slab or pillar near the end of i64 is not finite`);
        }
        for (const s of [D.C.A, D.C.M]) {
            let blocks = 0, pillars = 0, uppers = 0;
            for (const c of D.LOTS_COLUMNS.filter(c => c.x - s.x <= 1n && c.x >= s.x && s.z - c.z <= 1n && c.z <= s.z)) {
                const cell = l.cell(c);
                blocks += cell.slabs.filter(y => y.key.block).length; pillars += cell.pillars.length; uppers += cell.boxes.filter(x => x.key.part === 129).length;
            }
            assert.ok(blocks >= 5 && pillars > 100 && uppers > 10, `site ${name(s)} holds ${blocks} block slabs, ${pillars} pillars and ${uppers} part 129s in its ${nm} columns`);
        }
    }
    if (process.env.UPDATE_GOLDENS === '1' || !existsSync(GOLDENS)) {
        writeFileSync(GOLDENS, JSON.stringify({ format: city.DISTRICT_FORMAT, columns: got }, null, 1) + '\n');
        console.log(`        DH1: wrote ${Object.keys(got).length} goldens`);
    }
    const goldens = JSON.parse(readFileSync(GOLDENS, 'utf8'));
    assert.equal(goldens.format, city.DISTRICT_FORMAT);
    assert.deepEqual(got, goldens.columns);
    // a format 2 recipe that lays no lot: G1's records, roads, stamps, covers and bounds, byte for byte
    {
        const two = D.makeDistricts(city, D.districtRecipe({ format: 2 }));
        for (const c of [...COLUMNS.slice(0, 4), ...COLUMNS.slice(-4)]) assert.equal(hashOf(two, c), got[name(c)], `format 2 without lots, column ${name(c)}`);
    }
    // YH1: a format 3 recipe that stacks no deck: G2's records, roads, stamps, covers and bounds, byte for byte
    {
        const three = D.makeDistricts(city, D.lotsRecipe({ format: 3 }));
        for (const c of D.LOTS_COLUMNS) assert.equal(hashOf(three, c), got[`lots/${name(c)}`], `format 3 without decks, column ${name(c)}`);
    }
    // YH1 (Y2): halls never chosen and roof false: Y1's bytes, at every other of the 12
    {
        const never = D.hallsRecipe({ roof: false }), y1 = D.makeDistricts(city, { ...never, grids: never.grids.map(g => ({ ...g, decks: { ...g.decks, halls: { ...g.decks.halls, share: 0 } } })) });
        for (const c of D.LOTS_COLUMNS.filter((_, i) => i % 2 === 0)) assert.equal(hashOf(y1, c), got[`decks/${name(c)}`], `halls never chosen, no roof, column ${name(c)}`);
    }
    // at the end of i64: a bed whose point lies in a column beyond the range is none, so every point is finite and
    // every stamp checks (its middle may lie in range while an end does not); the same for lots, boxes and terraces
    for (let dz = 0n; dz < 3n; dz++) for (let dx = 0n; dx < 6n; dx++) {
        const c = { x: D.C.M.x + dx, z: D.C.M.z - dz };
        for (const l of [lay, lots, decks]) {
            const cell = l.cell(c);
            for (const r of [...cell.streets, ...cell.arterials]) assert.ok(r.points.every(Number.isFinite), `a bed in column ${name(c)} has a point beyond the range`);
            for (const t of cell.lots) assert.ok([t.x, t.y, t.z, ...t.half, ...t.gate].every(Number.isFinite), `a lot in column ${name(c)} is not finite`);
            for (const x of [...cell.boxes, ...cell.slabs]) assert.ok([x.x, x.y, x.z, ...x.half].every(Number.isFinite), `a box or slab in column ${name(c)} is not finite`);
            l.stamps(c);
        }
    }
    // the far sites hold records too: the goldens are not of empty columns
    const far = D.makeDistricts(city).cell({ x: D.C.F.x + 1n, z: D.C.F.z });
    assert.ok(far.streets.length > 0 || far.arterials.length > 0, 'site F holds no records');
    for (const s of [D.C.F, D.C.M]) {
        let n = 0;
        for (const c of D.LOTS_COLUMNS.filter(c => c.x - s.x <= 1n && c.x >= s.x && s.z - c.z <= 1n && c.z <= s.z)) n += lots.cell(c).boxes.length;
        assert.ok(n > 100, `site ${name(s)} holds ${n} boxes in its lots columns`);
    }
    // YH1: the decked goldens hold slabs and bases near 0 and at the end of i64
    for (const s of [D.C.A, D.C.M]) {
        let slabs = 0, bases = 0;
        for (const c of D.LOTS_COLUMNS.filter(c => c.x - s.x <= 1n && c.x >= s.x && s.z - c.z <= 1n && c.z <= s.z)) {
            const cell = decks.cell(c);
            slabs += cell.slabs.length; bases += cell.boxes.filter(x => x.key.part === 128).length;
        }
        assert.ok(slabs > 100 && bases > 100, `site ${name(s)} holds ${slabs} slabs and ${bases} bases in its decks columns`);
    }
});

const inWorker = (columns, recipe) => new Promise((res, rej) => {
    const w = new Worker(new URL('./fixtures/district-worker.mjs', import.meta.url), { workerData: { columns: columns.map(c => ({ x: String(c.x), z: String(c.z) })), recipe } });
    w.once('message', res); w.once('error', rej);
});

test('DH3: the same bytes in any order and in workers, G1\'s and G2\'s', async () => {
    const cols = COLUMNS.slice(0, 12);
    const fwd = {}, a = D.makeDistricts(city);
    for (const c of cols) fwd[name(c)] = hashOf(a, c);
    const back = {}, b = D.makeDistricts(city);
    for (const c of cols.slice().reverse()) back[name(c)] = hashOf(b, c);
    assert.deepEqual(back, fwd);
    const [w1, w2] = await Promise.all([inWorker(cols.slice(0, 6).reverse()), inWorker(cols.slice(6))]);
    assert.deepEqual({ ...w1, ...w2 }, fwd);
    // G2: lots, buildings and terraces, two columns at each of three sites
    const lc = D.LOTS_COLUMNS.slice(0, 6), lf = {}, la = D.makeDistricts(city, D.lotsRecipe());
    for (const c of lc) lf[name(c)] = hashOf(la, c);
    const lb = {}, lbl = D.makeDistricts(city, D.lotsRecipe());
    for (const c of lc.slice().reverse()) lb[name(c)] = hashOf(lbl, c);
    assert.deepEqual(lb, lf);
    const [v1, v2] = await Promise.all([inWorker(lc.slice(0, 3).reverse(), 'lots'), inWorker(lc.slice(3), 'lots')]);
    assert.deepEqual({ ...v1, ...v2 }, lf);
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

/** `covers` from its rule alone, over every record of the 3 × 3 owners (§6.10): 2 a bed; 6 a box; 7 an open block; 5 a whole block or a cut block's lot. */
function coversReference(lay, c, x, z) {
    let best = 0;
    for (let dz = -1n; dz <= 1n; dz++) for (let dx = -1n; dx <= 1n; dx++) {
        const cell = lay.cell({ x: c.x + dx, z: c.z + dz }), px = x - Number(dx) * L, pz = z - Number(dz) * L;
        for (const r of [...cell.arterials, ...cell.streets]) {
            const P = r.points, h = r.width / 2;
            for (let k = 0; k + 3 < P.length; k += 3) if (segD2(px, pz, P[k], P[k + 2], P[k + 3], P[k + 5]) < h * h) return 2;
        }
        const inside = b => { const lx = px - b.x, lz = pz - b.z, u = lx * b.axis[0] + lz * b.axis[1], v = -lx * b.axis[1] + lz * b.axis[0]; return Math.abs(u) <= b.half[0] && Math.abs(v) <= b.half[1]; };
        for (const b of cell.boxes) if (inside(b)) best = Math.max(best, 3);
        for (const b of cell.blocks) if (b.whole && inside(b)) best = Math.max(best, b.open ? 2 : 1);
        for (const t of cell.lots) if (!t.whole && inside(t)) best = Math.max(best, 1);
    }
    return [0, 5, 7, 6][best];
}

test('DH4: G2: one owner a lot and a box over 7 × 7 columns, a box at its lot\'s middle; equal bytes wherever computed; terraces after the beds; covers as its rule', () => {
    const recipe = D.lotsRecipe(), lay = D.makeDistricts(city, recipe), seen = new Map();
    const cells = sweep(lay, { x: 1n, z: 1n });
    let lots = 0, boxes = 0, cut = 0, open = 0;
    for (const { c, cell } of cells) {
        const keys = [
            ...cell.lots.map(t => `L${ks(t.key.district)}|${t.key.n}|${t.key.l}|${t.key.side}|${t.key.s}`),
            ...cell.boxes.map(x => `X${ks(x.key.district)}|${x.key.n}|${x.key.l}|${x.key.side}|${x.key.s}|${x.key.part}`),
        ];
        for (const k of keys) { assert.ok(!seen.has(k), `${k} owned by ${seen.get(k)} and ${name(c)}`); seen.set(k, name(c)); }
        const mine = new Map(cell.lots.map(t => [`${ks(t.key.district)}|${t.key.n}|${t.key.l}|${t.key.side}|${t.key.s}`, t]));
        for (const t of cell.lots) {
            assert.ok(t.x >= 0 && t.x < L && t.z >= 0 && t.z < L, `a lot's middle outside its owner ${name(c)}`);
            lots++; if (!t.whole) cut++;
        }
        // a box stands at its lot's middle, so its lot's owner owns it; its parts count up from 0 (a podium) or 1
        let last = '', part = -1;
        for (const x of cell.boxes) {
            const lk = `${ks(x.key.district)}|${x.key.n}|${x.key.l}|${x.key.side}|${x.key.s}`, t = mine.get(lk);
            assert.ok(t, `box ${lk} ${x.key.part} without its lot in ${name(c)}`);
            assert.ok(x.x === t.x && x.z === t.z && x.axis[0] === t.axis[0] && x.axis[1] === t.axis[1], `box ${lk} ${x.key.part} off its lot's middle`);
            if (lk !== last) { assert.ok(x.key.part <= 1, `box ${lk} starts at part ${x.key.part}`); last = lk; }
            else assert.equal(x.key.part, part + 1, `box ${lk}: parts not consecutive`);
            part = x.key.part;
            boxes++;
        }
        for (const b of cell.blocks) if (b.open) open++;
    }
    assert.ok(lots > 10000 && boxes > lots && cut > 500 && open > 10, `${lots} lots (${cut} cut), ${boxes} boxes, ${open} open blocks: thin`);
    // a column computed alone, by a fresh layout, gives the same bytes
    for (const c of [{ x: 0n, z: 0n }, { x: 2n, z: 1n }, { x: 1n, z: 2n }]) assert.equal(hashOf(D.makeDistricts(city, recipe), c), hashOf(lay, c), `column ${name(c)}`);
    // the stamps: unique ids in the district range; each owner's own, all of which reach its square, numbered from its
    // block's start: its beds, then its terraces, rect flattens at p + 1
    const st = lay.stamps({ x: 1n, z: 1n }), ids = new Set(st.map(s => s.id));
    assert.equal(ids.size, st.length, 'a stamp id twice');
    for (const s of st) assert.ok(s.id >= 2 ** 31 + 9 * 2 ** 27 && s.id < 2 ** 31 + 9 * 2 ** 27 + 9 * 2 ** 24, `stamp id ${s.id} outside the district range`);
    let terraces = 0;
    for (let dz = 0n; dz <= 2n; dz++) for (let dx = 0n; dx <= 2n; dx++) {
        const o = { x: dx, z: dz }, own = lay.stamps(o).filter(s => s.anchor.x === o.x && s.anchor.z === o.z).sort((a, b) => a.id - b.id);
        const start = 2 ** 31 + 9 * 2 ** 27 + Number(3n * (dx % 3n) + (dz % 3n)) * 2 ** 24, first = own.findIndex(s => s.shape.kind === 'rect');
        assert.ok(first > 0, `owner ${name(o)}: no terrace after a bed`);
        for (const [i, s] of own.entries()) {
            assert.equal(s.id, start + i, `owner ${name(o)}: its stamps not numbered from its block's start`);
            if (i < first) assert.ok(s.shape.kind === 'corridor' && s.priority === recipe.priority, `owner ${name(o)}: stamp ${s.id} before the terraces is not a bed`);
            else { assert.ok(s.shape.kind === 'rect' && s.priority === recipe.priority + 1 && s.falloff === recipe.terrace.falloff && s.op === 'flatten', `owner ${name(o)}: stamp ${s.id} after the beds is not a terrace`); terraces++; }
        }
    }
    // covers: the layout's index against the rule over every record, at points in and about the inner 3 × 3 columns,
    // half of them in boxes, open blocks and cut lots
    let s = 0x2545f491, n = 0;
    const U = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    const hits = [0, 0, 0, 0, 0, 0, 0, 0];
    for (let dz = 0n; dz <= 2n; dz++) for (let dx = 0n; dx <= 2n; dx++) {
        const c = { x: dx, z: dz }, cell = lay.cell(c);
        const targets = [...cell.boxes, ...cell.blocks.filter(b => b.open), ...cell.lots.filter(t => !t.whole)];
        for (let q = 0; q < 600; q++) {
            let x, z;
            if (q % 2 === 0 || targets.length === 0) { x = -40 + (L + 80) * U(); z = -40 + (L + 80) * U(); }
            else {
                const b = targets[Math.floor(U() * targets.length)], u = (2 * U() - 1) * b.half[0] * 1.02, v = (2 * U() - 1) * b.half[1] * 1.02;
                x = b.x + u * b.axis[0] - v * b.axis[1]; z = b.z + u * b.axis[1] + v * b.axis[0];
            }
            const got = lay.covers(c, x, z), want = coversReference(lay, c, x, z);
            assert.equal(got, want, `covers at (${x}, ${z}) of ${name(c)}`);
            hits[got]++; n++;
        }
    }
    assert.ok(hits[2] > 100 && hits[5] > 100 && hits[6] > 500 && hits[7] > 20 && hits[0] > 20, `covers' answers are thin: ${hits.join(',')}`);
    console.log(`        DH4: G2: ${lots} lots (${cut} cut), ${boxes} boxes, ${open} open blocks over 7 × 7 columns; ${terraces} terraces owned by the inner 3 × 3; covers at ${n} points (0: ${hits[0]}, 2: ${hits[2]}, 5: ${hits[5]}, 6: ${hits[6]}, 7: ${hits[7]})`);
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
function segD2(px, pz, ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2)) : 0;
    const qx = ax + t * dx - px, qz = az + t * dz - pz;
    return qx * qx + qz * qz;
}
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

/** A uniform grid over x–z: each item under the cells its box meets; `near` gives the items under a box's cells. */
class Buckets {
    constructor(size) { this.size = size; this.map = new Map(); }
    #each(x0, x1, z0, z1, f) {
        const s = this.size;
        for (let j = Math.floor(z0 / s); j <= Math.floor(z1 / s); j++) for (let i = Math.floor(x0 / s); i <= Math.floor(x1 / s); i++) f(`${i},${j}`);
    }
    add(id, x0, x1, z0, z1) { this.#each(x0, x1, z0, z1, k => { const l = this.map.get(k); if (l) l.push(id); else this.map.set(k, [id]); }); }
    near(x0, x1, z0, z1) { const out = new Set(); this.#each(x0, x1, z0, z1, k => { for (const id of this.map.get(k) ?? []) out.add(id); }); return out; }
}
const reachOf = R => Math.sqrt(R.h[0] * R.h[0] + R.h[1] * R.h[1]);

test('DH5: no overlap over a thousand districts: whole blocks clear of each other and of every bed; lots clear of each other and of every bed, inside their blocks; boxes in their lots, half the gap in', () => {
    // G2's recipe: its blocks are G1's, byte for byte (DH1), so G1's rows are tested on them too
    const recipe = D.lotsRecipe({ lattice: { columns: 1, jitter: 0.9 } });
    const lay = D.makeDistricts(city, recipe, D.FLAT);
    const EPS = 1e-6;
    let s = 0x9e3779b9, checked = 0, lotBeds = 0, lotPairs = 0, inBlock = 0, boxes = 0;
    const districts = new Set(), withLots = new Set();
    const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s; };
    for (let trial = 0; trial < 60; trial++) {
        const c0 = { x: BigInt(rnd() | 0) * 4096n + BigInt(rnd() % 4096), z: -(BigInt(rnd() | 0) * 4096n) + BigInt(rnd() % 4096) };
        const blocks = [], beds = [], lots = [], blockOf = new Map(), bedGrid = new Buckets(32);
        for (let dz = -1n; dz <= 1n; dz++) for (let dx = -1n; dx <= 1n; dx++) {
            const cell = lay.cell({ x: c0.x + dx, z: c0.z + dz }), sx = Number(dx) * L, sz = Number(dz) * L;
            for (const b of cell.blocks) {
                districts.add(ks(b.key.district));
                if (b.whole) blocks.push(rectOf(b, sx, sz));
                blockOf.set(`${ks(b.key.district)}|${b.key.n}|${b.key.l}`, rectOf(b, sx, sz));
            }
            for (const r of [...cell.streets, ...cell.arterials]) {
                const P = r.points, gap = r.key.piece !== undefined ? recipe.arterial.gap : 0;
                for (let k = 0; k + 3 < P.length; k += 3) {
                    const bed = [P[k] + sx, P[k + 2] + sz, P[k + 3] + sx, P[k + 5] + sz, r.width / 2 + gap - EPS];
                    bedGrid.add(beds.length, Math.min(bed[0], bed[2]) - bed[4], Math.max(bed[0], bed[2]) + bed[4], Math.min(bed[1], bed[3]) - bed[4], Math.max(bed[1], bed[3]) + bed[4]);
                    beds.push(bed);
                }
            }
            const lotOf = new Map();
            for (const t of cell.lots) {
                const R = rectOf(t, sx, sz), key = `${ks(t.key.district)}|${t.key.n}|${t.key.l}`;
                R.block = key; R.gap = recipe.grids[lay.district(t.key.district).grid].lots.gap;
                lots.push(R); lotOf.set(`${key}|${t.key.side}|${t.key.s}`, R);
                withLots.add(ks(t.key.district));
            }
            // each box in its lot, half the gap in from every side: the same middle and axis, its halves no wider
            for (const x of cell.boxes) {
                const R = lotOf.get(`${ks(x.key.district)}|${x.key.n}|${x.key.l}|${x.key.side}|${x.key.s}`);
                assert.ok(R && x.x + sx === R.x && x.z + sz === R.z && x.axis[0] === R.d[0] && x.axis[1] === R.d[1], `a box off its lot near column ${name(c0)}`);
                assert.ok(x.half[0] <= R.h[0] - R.gap / 2 + EPS && x.half[1] <= R.h[1] - R.gap / 2 + EPS && x.half[2] > 0, `a box wider than its lot less half the gap near column ${name(c0)}`);
                boxes++;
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
        // lots: clear of each other and of every bed (an arterial's with its gap), each inside its block
        const lotGrid = new Buckets(32);
        lots.forEach((R, i) => { const r = reachOf(R); lotGrid.add(i, R.x - r, R.x + r, R.z - r, R.z + r); });
        lots.forEach((A, i) => {
            const r = reachOf(A);
            for (const j of lotGrid.near(A.x - r, A.x + r, A.z - r, A.z + r)) {
                if (j <= i) continue;
                assert.ok(!overlap(A, lots[j], EPS), `two lots overlap near column ${name(c0)}`);
                lotPairs++;
            }
            for (const k of bedGrid.near(A.x - r, A.x + r, A.z - r, A.z + r)) {
                const [ax, az, bx, bz, w] = beds[k];
                assert.ok(!segNearRect(ax, az, bx, bz, w, A), `a bed meets a lot near column ${name(c0)}`);
                lotBeds++;
            }
            const B = blockOf.get(A.block);
            if (B) {
                for (const [x, z] of corners(A)) {
                    const lx = x - B.x, lz = z - B.z, u = lx * B.d[0] + lz * B.d[1], v = -lx * B.d[1] + lz * B.d[0];
                    assert.ok(Math.abs(u) <= B.h[0] + EPS && Math.abs(v) <= B.h[1] + EPS, `a lot outside its block near column ${name(c0)}`);
                }
                inBlock++;
            }
        });
    }
    console.log(`        DH5: ${districts.size} districts (${withLots.size} with lots), ${checked} block–bed pairs near enough to test; ${lotPairs} lot pairs, ${lotBeds} lot–bed pairs, ${inBlock} lots in their blocks, ${boxes} boxes in their lots`);
    assert.ok(districts.size >= 1000 && withLots.size >= 1000, `only ${districts.size} districts, ${withLots.size} with lots`);
    assert.ok(lotPairs > 100000 && lotBeds > 100000 && inBlock > 50000 && boxes > 50000, 'DH5\'s G2 checks are thin');
});

// ---------------------------------------------------------------------------------------------------------------
// DH11

test('DH11: refusals by name, before any work; caps before a district\'s records are made', () => {
    const bad = [
        [{ format: 4 }, /format 4 is not 1, 2 or 3/],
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

test('DH11: G2\'s refusals by name: lots, massing, storey, terrace, the game\'s stamps, the f32 range; caps.lots before any lot is massed, caps.boxes', () => {
    const base = D.lotsRecipe(), [g0, g1] = base.grids, m0 = D.MASSING[0];
    const lots = (over, i = 0) => ({ grids: base.grids.map((g, k) => k === i ? { ...g, lots: { ...g.lots, ...over } } : g) });
    const rule = over => ({ massing: [{ ...m0, ...over }, ...D.MASSING.slice(1)] });
    const wide = { grids: [{ ...g0, lots: { ...g0.lots, gap: 15 } }, { ...g1, lots: { ...g1.lots, gap: 15 } }] };
    const bad = [
        [{ format: 4 }, /format 4 is not 1, 2 or 3/],
        [{ format: 1 }, /format 1 has no grids\[0\]\.lots: lots and buildings are format 2's; set format 2\./],
        [{ format: 1, grids: D.districtRecipe().grids }, /format 1 has no massing/],
        [{ format: 1, grids: D.districtRecipe().grids, massing: undefined, density: undefined }, /format 1 has no storey/],
        [{ massing: undefined }, /no massing rules/],
        [{ storey: undefined }, /no storey/],
        [{ terrace: undefined }, /no terrace/],
        [{ storey: 3.3 }, /storey 3\.3 is not a multiple of 2\^-6/],
        [{ storey: 0 }, /storey 0/],
        [{ terrace: { falloff: 1.5, curb: 0.1 } }, /terrace\.curb 0\.1/],
        [{ terrace: { falloff: -1, curb: 0 } }, /terrace\.falloff -1/],
        [{ ...wide, terrace: { falloff: 6.5, curb: 0.25 } }, /terrace\.falloff 6\.5 m is wider than grids\[1\]'s narrowest half-street/],
        [lots({ gap: 4 }), /grids\[0\]\.lots\.gap 4 m is narrower/],
        [lots({ depth: 0 }), /grids\[0\]\.lots\.depth 0/],
        [lots({ least: -1 }, 1), /grids\[1\]\.lots\.least -1/],
        [lots({ jitter: 1 }), /grids\[0\]\.lots\.jitter 1/],
        [lots({ open: 1 }), /grids\[0\]\.lots\.open 1/],
        [lots({ corners: 'both' }), /grids\[0\]\.lots\.corners both/],
        [lots({ massing: [] }), /grids\[0\]\.lots\.massing must name/],
        [lots({ massing: [{ rule: 5, weight: 1 }] }), /massing\[0\]\.rule 5/],
        [lots({ massing: [{ rule: 0, weight: 0 }] }), /grids\[0\]\.lots\.massing's weights sum to 0/],
        [{ grids: [{ ...g0, gu: 1190, gv: 1190, avenue: { every: 4, width: 24 } }, g1] }, /grids\[0\]: a block's terrace may reach .* \(K3\)/],
        [{ massing: [] }, /massing must hold 1 to 64/],
        [rule({ podium: [3, 2] }), /massing\[0\]\.podium/],
        [rule({ podium: [0, 401] }), /massing\[0\]\.podium/],
        [rule({ tower: { ...m0.tower, share: 2 } }), /massing\[0\]\.tower\.share 2/],
        [rule({ tower: { ...m0.tower, corner: -1 } }), /massing\[0\]\.tower\.corner -1/],
        [rule({ tower: { ...m0.tower, every: 0 } }), /massing\[0\]\.tower\.every 0/],
        [rule({ tower: { ...m0.tower, setback: -2 } }), /massing\[0\]\.tower\.setback -2/],
        [rule({ crown: { storeys: 0, inset: 1 } }), /massing\[0\]\.crown\.storeys 0/],
        [rule({ least: 0 }), /massing\[0\]\.least 0/],
        [rule({ styles: [{ style: 300, weight: 1 }] }), /massing\[0\]\.styles\[0\]\.style 300 is not a u8/],
        [rule({ styles: [{ style: 1, weight: 0 }] }), /massing\[0\]\.styles' weights sum to 0/],
        [{ priority: 2147483647 }, /priority 2147483647 leaves no i32/],
        [{ density: '' }, /density names no field/],
    ];
    for (const [over, re] of bad) assert.throws(() => D.makeDistricts(city, D.lotsRecipe(over)), re, JSON.stringify(over));
    assert.throws(() => D.makeDistricts(city, D.lotsRecipe({ density: 'wealth' })), /density reads field 'wealth'/);
    // the game's stamps (format 2): below the layout's priority, out of its ids; format 1 reads them as 1.3.6 did
    const extra = st => ({ recipe: D.GROUND.recipe, stamps: c => (c.x === 0n && c.z === 0n ? [...D.GROUND.stamps(c), { ...st, anchor: c }] : D.GROUND.stamps(c)) });
    const disc = { falloff: 2, op: 'raise', amount: 1, shape: { kind: 'disc', x: 500, z: 500, radius: 10 } };
    assert.throws(() => D.makeDistricts(city, D.lotsRecipe(), extra({ ...disc, id: 99, priority: 1000 })).cell({ x: 0n, z: 0n }), /stamp 99 in column \(0, 0\) has priority 1000, not below the layout's 1000/);
    assert.throws(() => D.makeDistricts(city, D.lotsRecipe(), extra({ ...disc, id: 2 ** 31 + 9 * 2 ** 27 + 5, priority: 5 })).cell({ x: 0n, z: 0n }), /has an id in the layout's range.*renumber it/);
    D.makeDistricts(city, D.districtRecipe(), extra({ ...disc, id: 99, priority: 1000 })).cell({ x: 0n, z: 0n });
    // a terrace beyond 2^17 m is refused, as 1.3.5's pads are
    const high = { recipe: { ...D.FLAT.recipe, base: 200000 }, stamps: () => [] };
    assert.throws(() => D.makeDistricts(city, D.lotsRecipe(), high).cell({ x: 0n, z: 0n }), /terrace at 200000\.25 m lies beyond 2\^17 m/);
    // caps: caps.lots against a block's candidates before any lot is massed; caps.boxes against a column's
    const few = D.makeDistricts(city, D.lotsRecipe({ caps: { lots: 3 } }));
    assert.throws(() => few.cell({ x: 0n, z: 0n }), /lot candidates, above caps\.lots 3/);
    assert.equal(few.stats.lots, 0);
    const boxes = D.makeDistricts(city, D.lotsRecipe({ caps: { boxes: 10 } }));
    assert.throws(() => boxes.cell({ x: 0n, z: 0n }), /boxes, above caps\.boxes 10/);
    assert.throws(() => D.makeDistricts(city, D.lotsRecipe({ caps: { boxes: -1 } })), /caps\.boxes/);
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

test('DH12: G2: a density edit in one column changes its buildings alone, and covers about it; a game choice changes no column beyond the reach', () => {
    // density, a field of the game's: an edit inside column (1, 1) reaches only the lots whose middles it holds
    const wealth = edit => ({ wealth: (c, x, z) => (edit && c.x === 1n && c.z === 1n ? 0.97 : 0.2 + (0.6 * ((x + 2 * z) % 1024)) / 1024) });
    const recipe = D.lotsRecipe({ density: 'wealth' });
    const plain = D.makeDistricts(city, recipe, D.GROUND, { fields: wealth(false) });
    const edited = D.makeDistricts(city, recipe, D.GROUND, { fields: wealth(true) });
    const lines = (lay, c, pick) => D.columnText(lay, c).split('\n').filter(pick).join('\n');
    const at = { x: 1n, z: 1n }, is = p => l => l.startsWith(p);
    assert.notEqual(lines(edited, at, is('X ')), lines(plain, at, is('X ')), 'the edit changed no building');
    for (const p of ['A ', 'S ', 'B ', 'L ', 'R ', 'T ', 'H ']) assert.equal(lines(edited, at, is(p)), lines(plain, at, is(p)), `the edit changed column (1, 1)'s ${p.trim()} lines`);
    // its 3 × 3: records, roads, stamps and bounds alike, covers aside; beyond it, every byte alike
    for (let dz = -1n; dz <= 3n; dz++) for (let dx = -1n; dx <= 3n; dx++) {
        const c = { x: dx, z: dz };
        if (c.x === at.x && c.z === at.z) continue;
        if (dx >= 0n && dx <= 2n && dz >= 0n && dz <= 2n) assert.equal(lines(edited, c, l => !l.startsWith('C ')), lines(plain, c, l => !l.startsWith('C ')), `column ${name(c)}`);
        else assert.equal(hashOf(edited, c), hashOf(plain, c), `column ${name(c)}`);
    }
    // a game's choice for one district: the lots recipe's reach is G1's, its lots and buildings inside its blocks
    const lots = D.makeDistricts(city, D.lotsRecipe());
    const built = lots.district({ i: 0n, j: 0n }).built;
    const chosen = D.makeDistricts(city, D.lotsRecipe(), D.GROUND, { choices: k => k.i === 0n && k.j === 0n ? { built: !built, grid: 0 } : undefined });
    assert.notEqual(hashOf(chosen, { x: 0n, z: 0n }), hashOf(lots, { x: 0n, z: 0n }), 'the choice changed nothing');
    const far = Math.ceil(lots.reach / L) + 1;
    for (const [dx, dz] of [[far + 1, 0], [-far, -far], [0, far + 1]]) {
        const c = { x: BigInt(dx), z: BigInt(dz) };
        assert.equal(hashOf(chosen, c), hashOf(lots, c), `column ${name(c)}`);
    }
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
