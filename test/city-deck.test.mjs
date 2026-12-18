// null-graph/city's decks, Y1 and Y2 (docs/city-deck-design.md §9): YH3 orders and workers, YH4 one owner and equal
// bytes over 7 × 7 columns with covers against its rule, YH5 stacks (K19, K20), YH6 no shared volume over a thousand
// districts, YH7 clearance over every finest triangle under a slab (the valley, the planes' extremes, random districts),
// YH8 every slab reached from the ground, the graph rebuilt from the records alone, YH9 bounds from the recipe alone,
// YH10 halls and the roof against a slow reference, YH11 refusals by name and caps before work, YH12 edits stay local.
// Y2's halls, pillars and roof run through each. YH1 is in DH1 (test/city-district.test.mjs), YH2 in DH2
// (test/terrain-engines.mjs --suite district). Each was seen failing first (test/city-district-mutants.mjs).
//
//   node --test test/city-deck.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import * as city from '../dist/city.js';
import * as T from '../dist/terrain.js';
import * as D from './fixtures/district-fixtures.mjs';
import { NONE, lotHash as refHash, referenceMassing, unitOf } from './fixtures/district-reference.mjs';
import { sha256 } from './fixtures/sha256.mjs';

const L = 1024, SEED = D.SEED_D, EPS = 2 ** -20, BASE = 128;
const name = c => `${c.x},${c.z}`;
const ks = k => `${k.i},${k.j}`;
/** A column axis within signed 64 bits: past either end there is no column. */
const inI64 = v => v >= -(2n ** 63n) && v < 2n ** 63n;
const hashOf = (lay, c) => D.columnHash(lay, c, sha256);
const lotKey = k => `${ks(k.district)}|${k.n}|${k.l}|${k.side}|${k.s}`;
const streetKey = k => `${ks(k.district)}|${k.axis}|${k.line}|${k.segment}`;
/** A street slab by its street; Y2's block slab by its block and what it is there (floor, ceiling or roof). */
const slabKey = k => `${ks(k.district)}|${k.deck}|${k.street ? streetKey(k.street) : `block ${k.block.n} ${k.block.l} ${k.block.as}`}`;
const blockKey = (d, n, l) => `${ks(d)}|${n}|${l}`;
const pillarKey = k => `${blockKey(k.district, k.n, k.l)}|${k.i}|${k.j}`;
const columns = (x0, x1, z0, z1) => { const o = []; for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) o.push({ x: BigInt(x), z: BigInt(z) }); return o; };
const rng = seed => { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; };
const gapOf = (lay, recipe, t) => recipe.grids[lay.district(t.key.district).grid].lots.gap;

// ---------------------------------------------------------------------------------------------------------------
// references, written from the gate's rows (§6.11) in whole 1/64 m

/** Plane Y_k: (64·y₀ + k·pitch·64·storey)/64, in BigInt. */
const plane = (r, k) => Number(BigInt(64 * r.decks.datum) + BigInt(k) * BigInt(r.decks.pitch) * BigInt(64 * r.storey)) / 64;
/** A base's bottom: its terrace sunk to the storey lattice from y₀. */
function sunkOf(r, T_) {
    const y64 = BigInt(64 * r.decks.datum), S64 = BigInt(64 * r.storey), d = BigInt(64 * T_) - y64;
    let q = d / S64;                                       // toward zero; floor below
    if (q * S64 > d) q -= 1n;
    return Number(y64 + S64 * q) / 64;
}
/** A district's stack from its site's ground (the game's stamps only) and its depth field, or null. */
function stackOf(lay, r, ground, key, depth) {
    const d = lay.district(key), G = r.grids[d.grid];
    if (!d.built || G.decks === undefined) return null;
    const fx = Math.floor(d.x / L), fz = Math.floor(d.z / L), col = { x: d.anchor.x + BigInt(fx), z: d.anchor.z + BigInt(fz) };
    const h = T.sampleHeight(ground.recipe, SEED, ground.stamps, col, d.x - fx * L, d.z - fz * L), h0 = r.step * Math.round(h / r.step);
    const dk = r.decks, N = BigInt(64 * h0) + BigInt(64 * dk.clearance) + BigInt(64 * dk.slab) - BigInt(64 * dk.datum);
    const P = BigInt(dk.pitch) * BigInt(64 * r.storey);
    let lo = N / P;                                        // toward zero: the ceiling below 0, the floor above
    if (lo * P < N) lo += 1n;
    const v = Math.max(0, Math.min(depth(col, d.x - fx * L, d.z - fz * L), 1 - 2 ** -24)), [c0, c1] = G.decks.count;
    const n = c0 + Math.min(c1 - c0, Math.floor((c1 - c0 + 1) * v));
    return { lo: Number(lo), hi: Number(lo) + n - 1 };
}

// ---------------------------------------------------------------------------------------------------------------
// geometry

/** Oriented rectangles: centre, axis d, half extents; shifted into another column's frame. */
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
/** Whether two convex polygons are apart by more than eps along an edge's normal of either. */
function apart(P, Q, eps) {
    for (const poly of [P, Q]) for (let i = 0; i < poly.length; i++) {
        const [x0, z0] = poly[i], [x1, z1] = poly[(i + 1) % poly.length], len = Math.sqrt((x1 - x0) ** 2 + (z1 - z0) ** 2), nx = -(z1 - z0) / len, nz = (x1 - x0) / len;
        let p0 = Infinity, p1 = -Infinity, q0 = Infinity, q1 = -Infinity;
        for (const [x, z] of P) { const d = x * nx + z * nz; p0 = Math.min(p0, d); p1 = Math.max(p1, d); }
        for (const [x, z] of Q) { const d = x * nx + z * nz; q0 = Math.min(q0, d); q1 = Math.max(q1, d); }
        if (p0 > q1 + eps || q0 > p1 + eps) return true;
    }
    return false;
}
const reachOf = R => Math.sqrt(R.h[0] * R.h[0] + R.h[1] * R.h[1]);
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
/** A district's frame: a record's middle, in its owner's frame, as (u, v) about the district's site. */
function framer(lay, key) {
    const d = lay.district(key), [d0, d1] = d.axis;
    return (owner, x, z) => {
        const dx = Number(owner.x - d.anchor.x) * L + x - d.x, dz = Number(owner.z - d.anchor.z) * L + z - d.z;
        return [dx * d0 + dz * d1, -dx * d1 + dz * d0];
    };
}
/** Two rectangles of one frame meeting at a face: touching along one axis, overlapping by more than tol along the other. */
const TOL = 1e-6;
function touch(A, B) {
    const ou = Math.min(A.u1, B.u1) - Math.max(A.u0, B.u0), ov = Math.min(A.v1, B.v1) - Math.max(A.v0, B.v0);
    return (Math.abs(ou) <= TOL && ov > TOL) || (Math.abs(ov) <= TOL && ou > TOL);
}
function segD2(px, pz, ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2)) : 0;
    const qx = ax + t * dx - px, qz = az + t * dz - pz;
    return qx * qx + qz * qz;
}
/** Every column's records over a sweep, by district, each with its owner. */
function gather(lay, cols) {
    const by = new Map();
    const of = k => { const s = ks(k); let e = by.get(s); if (!e) by.set(s, e = { key: k, slabs: [], boxes: [], lots: [], pillars: [], blocks: [] }); return e; };
    for (const c of cols) {
        const cell = lay.cell(c);
        for (const y of cell.slabs) of(y.key.district).slabs.push({ c, r: y });
        for (const x of cell.boxes) of(x.key.district).boxes.push({ c, r: x });
        for (const t of cell.lots) of(t.key.district).lots.push({ c, r: t });
        for (const p of cell.pillars) of(p.key.district).pillars.push({ c, r: p });
        for (const b of cell.blocks) of(b.key.district).blocks.push({ c, r: b });
    }
    return by;
}
/** Whether a district's cell lies inside a sweep of columns [x0, x1] × [z0, z1]. */
function inSweep(lay, key, [x0, x1, z0, z1]) {
    const d = lay.district(key), V = d.vertices;
    for (let m = 0; m < V.length; m += 2) {
        const x = Number(d.anchor.x) * L + V[m], z = Number(d.anchor.z) * L + V[m + 1];
        if (x < x0 * L || x > (x1 + 1) * L || z < z0 * L || z > (z1 + 1) * L) return false;
    }
    return true;
}
/** DH4's covers rule, over every record: a bed's half-width; else a box (a base included), an open block, a block or a cut lot. */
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

// ---------------------------------------------------------------------------------------------------------------
// YH3

const inWorker = (columns, recipe) => new Promise((res, rej) => {
    const w = new Worker(new URL('./fixtures/district-worker.mjs', import.meta.url), { workerData: { columns: columns.map(c => ({ x: String(c.x), z: String(c.z) })), recipe } });
    w.once('message', res); w.once('error', rej);
});

test('YH3: decks, and Y2\'s halls under a roof: the same bytes in any order, with stacks asked first, and in workers', async () => {
    for (const [nm, recipe] of [['decks', D.decksRecipe], ['roofed', D.roofedRecipe]]) {
        const lc = D.LOTS_COLUMNS.slice(0, 6), fwd = {}, a = D.makeDistricts(city, recipe());
        for (const c of lc) fwd[name(c)] = hashOf(a, c);
        const back = {}, b = D.makeDistricts(city, recipe());
        for (const c of lc.slice().reverse()) back[name(c)] = hashOf(b, c);
        assert.deepEqual(back, fwd, nm);
        // every district's stack asked before any column: the stack is the district's, whoever asks first
        const first = {}, s = D.makeDistricts(city, recipe());
        for (const c of lc) for (let dj = -1n; dj <= 1n; dj++) for (let di = -1n; di <= 1n; di++) { const k = D.districtOf(c, 2); s.stack({ i: k.i + di, j: k.j + dj }); }
        for (const c of lc) first[name(c)] = hashOf(s, c);
        assert.deepEqual(first, fwd, nm);
        const [w1, w2] = await Promise.all([inWorker(lc.slice(0, 3).reverse(), nm), inWorker(lc.slice(3), nm)]);
        assert.deepEqual({ ...w1, ...w2 }, fwd, nm);
    }
});

// ---------------------------------------------------------------------------------------------------------------
// YH4

test('YH4: decks: one owner a slab or pillar over 7 × 7 columns, at its middle; a base after its lot\'s massing, on its footprint from its terrace sunk to the storey lattice up to the top deck, or under the roof, cut by its block\'s hall; the massing on the top deck, none under a roof; equal bytes wherever computed; covers as its rule', () => {
    const fixtures = [
        { name: 'decks', recipe: D.decksRecipe(), least: { slabs: 10000, bases: 3000, above: 20 } },
        { name: 'open-topped halls', recipe: D.hallsRecipe(), least: { slabs: 10000, bases: 3000, above: 20, blockSlabs: 200, pillars: 10000, cut: 200, uppers: 300, through: 100 } },
        // under the roof a lot has no massing, so its first box is a base, its footprint: covers' Y1 rule, unchanged
        { name: 'roofed halls', recipe: D.roofedRecipe(), least: { slabs: 10000, bases: 2500, above: 20, blockSlabs: 1000, pillars: 10000, cut: 200, uppers: 300 }, covers: false },
    ];
    for (const fx of fixtures) {
        const recipe = fx.recipe, lay = D.makeDistricts(city, recipe), seen = new Map(), t = recipe.decks.slab, roof = recipe.roof === true;
        const n = { slabs: 0, blockSlabs: 0, pillars: 0, bases: 0, above: 0, cut: 0, uppers: 0, lotsBuilt: 0, through: 0 };
        // first every block, block slab and pillar of the 7 × 7 columns, by block
        const blocks = new Map(), held = new Map(), pillars = new Map(), sweep = columns(-2, 4, -2, 4);
        for (const c of sweep) {
            const cell = lay.cell(c);
            for (const b of cell.blocks) blocks.set(blockKey(b.key.district, b.key.n, b.key.l), b);
            for (const y of cell.slabs) {
                const k = slabKey(y.key);
                assert.ok(!seen.has(k), `${fx.name}: slab ${k} owned by ${seen.get(k)} and ${name(c)}`); seen.set(k, name(c));
                assert.ok(y.x >= 0 && y.x < L && y.z >= 0 && y.z < L, `${fx.name}: slab ${k}'s middle outside its owner ${name(c)}`);
                const d = lay.district(y.key.district);
                assert.ok(y.axis[0] === d.axis[0] && y.axis[1] === d.axis[1] && y.style === recipe.decks.style, `${fx.name}: slab ${k}: not its district's axis, or not the lattice's style`);
                if (y.key.street) { assert.equal(ks(y.key.street.district), ks(y.key.district), `${fx.name}: slab ${k}: its street is another district's`); n.slabs++; continue; }
                // a block slab: its block's middle, in its block's owner
                const b = cell.blocks.find(q => q.key.n === y.key.block.n && q.key.l === y.key.block.l && ks(q.key.district) === ks(y.key.district));
                assert.ok(b && b.x === y.x && b.z === y.z, `${fx.name}: slab ${k} not at its block's middle in its block's column ${name(c)}`);
                const bk = blockKey(y.key.district, y.key.block.n, y.key.block.l);
                if (!held.has(bk)) held.set(bk, {});
                held.get(bk)[y.key.block.as] = y;
                n.blockSlabs++;
            }
            for (const p of cell.pillars) {
                const k = `pillar ${blockKey(p.key.district, p.key.n, p.key.l)} ${p.key.i} ${p.key.j}`, G = recipe.grids[lay.district(p.key.district).grid];
                assert.ok(!seen.has(k), `${fx.name}: ${k} owned by ${seen.get(k)} and ${name(c)}`); seen.set(k, name(c));
                assert.ok(p.x >= 0 && p.x < L && p.z >= 0 && p.z < L, `${fx.name}: ${k}'s middle outside its owner ${name(c)}`);
                assert.ok(p.style === G.decks.halls.pillars.style, `${fx.name}: ${k}: not its hall rule's style`);
                const bk = blockKey(p.key.district, p.key.n, p.key.l);
                if (!pillars.has(bk)) pillars.set(bk, []);
                pillars.get(bk).push(p);
                n.pillars++;
            }
        }
        for (const c of sweep) {
            const cell = lay.cell(c);
            // a lot's boxes: its massing's parts, consecutive from 0 (a podium) or 1, then its bases, parts 128 and 129, last
            const lots = new Map(cell.lots.map(t_ => [lotKey(t_.key), t_])), parts = new Map();
            for (const x of cell.boxes) { const k = lotKey(x.key); if (!parts.has(k)) parts.set(k, []); parts.get(k).push(x); }
            for (const [k, list] of parts) {
                const lot = lots.get(k), what = `${fx.name}: lot ${k} of ${name(c)}`;
                assert.ok(lot, `${fx.name}: boxes of ${k} without their lot in ${name(c)}`);
                const bk = blockKey(lot.key.district, lot.key.n, lot.key.l), blk = blocks.get(bk);
                if (blk === undefined) continue;                     // its block beyond the sweep: its slabs unknown
                const bases = list.filter(x => x.key.part >= BASE), mass = list.filter(x => x.key.part < BASE);
                assert.ok(list.slice(-bases.length || list.length).every(x => bases.length === 0 || x.key.part >= BASE), `${what}: a base before its massing`);
                mass.forEach((x, i) => assert.equal(x.key.part, mass[0].key.part + i, `${what}: parts not consecutive`));
                if (mass.length > 0) assert.ok(mass[0].key.part <= 1, `${what}: massing from part ${mass[0].key.part}`);
                const st = lay.stack(lot.key.district), top = st ? plane(recipe, st.hi) : undefined, mine = held.get(bk) ?? {};
                n.lotsBuilt++;
                // in the stack: below the top deck; under a roof, in a block bearing it
                if (top === undefined || !lot.whole || !(roof ? mine.roof !== undefined : lot.y < top)) {
                    assert.equal(bases.length, 0, `${what}: a base outside its district's stack`);
                    assert.ok(mass.length > 0 && mass[0].y === lot.y, `${what}: outside the stack, its building does not stand on its terrace`);
                    if (top !== undefined) n.above++;
                    continue;
                }
                const g = gapOf(lay, recipe, lot), sunk = sunkOf(recipe, lot.y), end = roof ? top - t : top;
                for (const base of bases) {
                    assert.ok(base.x === lot.x && base.z === lot.z && base.axis[0] === lot.axis[0] && base.axis[1] === lot.axis[1], `${what}: its base off its middle`);
                    assert.ok(base.half[0] === lot.half[0] - g / 2 && base.half[1] === lot.half[1] - g / 2, `${what}: its base is not its footprint`);
                    assert.ok(base.style === lot.style && base.seed === lot.seed, `${what}: its base has not its lot's style and seed`);
                }
                // its block's hall, from its records: a floor on a deck, a ceiling (or the roof at the top deck), pillars
                const hall = pillars.has(bk) || mine.floor !== undefined || mine.ceiling !== undefined;
                const spans = bases.map(x => [x.key.part, x.y, x.y + 2 * x.half[2]]), want = [];
                if (!hall) want.push([BASE, sunk, end]);
                else {
                    if (mine.floor) { want.push([BASE, sunk, mine.floor.y]); n.cut++; }
                    const yb = mine.ceiling ? mine.ceiling.y + t : top;
                    if (yb < end) { want.push([BASE + 1, yb, end]); n.uppers++; }
                }
                // a built lot of a whole block in the stack has a base, but where a hall stands from its terrace to the top
                assert.deepEqual(spans, want, `${what}: its bases (part, from, to)${hall ? ' in a hall\'s block' : ''}, terrace ${lot.y} m, top ${top} m`);
                if (want.length === 0) n.through++;
                assert.ok(sunk <= lot.y && sunk > lot.y - recipe.storey, `${what}: sunk ${sunk} m is not within a storey under its terrace ${lot.y} m`);
                if (roof) assert.equal(mass.length, 0, `${what}: massing under the roof`);
                else assert.equal(mass[0].y, top, `${what}: its massing stands at ${mass[0].y} m, not on its top deck ${top} m`);
                n.bases++;
            }
        }
        for (const [k, least] of Object.entries(fx.least)) assert.ok(n[k] > least, `${fx.name}: ${n[k]} ${k}, YH4's checks are thin`);
        // a column computed alone, by a fresh layout, gives the same bytes
        for (const c of [{ x: 0n, z: 0n }, { x: 2n, z: 1n }, { x: 1n, z: 2n }]) assert.equal(hashOf(D.makeDistricts(city, recipe), c), hashOf(lay, c), `${fx.name}: column ${name(c)}`);
        // covers: the layout's index against the rule over every record, half the points in bases, a third of those in a
        // part 129 that is its lot's only base, over massing (a hall on the ground): there the base holds the footprint
        // whole, where the lot's first box may be a section
        if (fx.covers === false) { console.log(`        YH4: ${fx.name}: ${n.slabs} street slabs and ${n.blockSlabs} block slabs over 7 × 7 columns, ${n.pillars} pillars; ${n.bases} lots with bases (${n.lotsBuilt} built lots, ${n.above} in decked districts out of the stack), ${n.cut} cut under a hall's floor, ${n.uppers} with a base over a hall, ${n.through} with none under a hall from the terrace to the top`); continue; }
        const U = rng(0x2545f491), hits = [0, 0, 0, 0, 0, 0, 0, 0];
        let pts = 0, inBase = 0;
        for (let dz = 0n; dz <= 2n; dz++) for (let dx = 0n; dx <= 2n; dx++) {
            const c = { x: dx, z: dz }, all = lay.cell(c).boxes, targets = all.filter(x => x.key.part >= BASE), cut = new Set(all.filter(x => x.key.part === BASE).map(x => lotKey(x.key)));
            const uppers = all.filter(x => x.key.part === BASE + 1 && !cut.has(lotKey(x.key)));
            for (let q = 0; q < 400; q++) {
                let x, z;
                if (q % 2 === 0 || targets.length === 0) { x = -40 + (L + 80) * U(); z = -40 + (L + 80) * U(); }
                else {
                    const from = q % 6 === 1 && uppers.length > 0 ? uppers : targets, b = from[Math.floor(U() * from.length)], u = (2 * U() - 1) * b.half[0] * 1.02, v = (2 * U() - 1) * b.half[1] * 1.02;
                    x = b.x + u * b.axis[0] - v * b.axis[1]; z = b.z + u * b.axis[1] + v * b.axis[0]; inBase++;
                }
                const got = lay.covers(c, x, z), want = coversReference(lay, c, x, z);
                assert.equal(got, want, `${fx.name}: covers at (${x}, ${z}) of ${name(c)}`);
                hits[got]++; pts++;
            }
        }
        assert.ok(hits[6] > 1000 && hits[2] > 100 && hits[5] > 50, `${fx.name}: covers' answers are thin: ${hits.join(',')}`);
        console.log(`        YH4: ${fx.name}: ${n.slabs} street slabs and ${n.blockSlabs} block slabs over 7 × 7 columns, ${n.pillars} pillars; ${n.bases} lots with bases (${n.lotsBuilt} built lots, ${n.above} in decked districts out of the stack), ${n.cut} cut under a hall's floor, ${n.uppers} with a base over a hall, ${n.through} with none under a hall from the terrace to the top; covers at ${pts} points, ${inBase} aimed at bases (2: ${hits[2]}, 5: ${hits[5]}, 6: ${hits[6]}, 7: ${hits[7]})`);
    }
});

// ---------------------------------------------------------------------------------------------------------------
// YH5

/** A depth field of the game's, so a stack's count can be found without the layout. */
const deep = (c, x, z) => { const s = Math.sin(Number(c.x % 1000n) * 12.9898 + Number(c.z % 1000n) * 78.233 + x * 0.013 + z * 0.007) * 43758.5453; return s - Math.floor(s); };

test('YH5: stacks: k_lo the least plane clearing the site\'s ground, the count by the depth field, made whoever asks first (K20); every slab on its deck\'s plane of the one lattice, every base to its top deck or under a slab of it, a part 129 from a plane (K19); district() reads no height', () => {
    const fixtures = [
        { name: 'hills', recipe: D.decksRecipe({ depth: 'deep' }), ground: D.GROUND },
        { name: 'bedrock', recipe: D.coruscantRecipe({ depth: 'deep' }), ground: D.FLAT },
        { name: 'Trantor', recipe: D.trantorRecipe({ depth: 'deep' }), ground: D.FLAT },
    ];
    for (const fx of fixtures) {
        const r = fx.recipe, lay = D.makeDistricts(city, r, fx.ground, { fields: { deep } }), keys = [];
        for (let j = -2n; j <= 2n; j++) for (let i = -2n; i <= 2n; i++) keys.push({ i, j });
        for (const k of keys) lay.district(k);
        assert.equal(lay.stats.heights, 0, `${fx.name}: district() read a height`);
        const stacks = new Map(), counts = new Set();
        let below = 0;
        for (const k of keys) {
            const got = lay.stack(k), want = stackOf(lay, r, fx.ground, k, deep);
            assert.deepEqual(got, want, `${fx.name}: district ${ks(k)}'s stack`);
            if (got) { stacks.set(ks(k), got); counts.add(got.hi - got.lo + 1); if (got.lo <= 0) below++; }
        }
        // K20: a fresh layout asked first for a column the district reaches, then for its stack: the same stack
        const k0 = keys.find(k => stacks.has(ks(k)) && k.i >= -1n && k.i <= 1n && k.j >= -1n && k.j <= 1n);
        for (const [dx, dz] of [[0n, 0n], [1n, 1n], [-1n, 0n]]) {
            const fresh = D.makeDistricts(city, r, fx.ground, { fields: { deep } });
            fresh.cell({ x: k0.i * 2n + dx, z: k0.j * 2n + dz });
            assert.deepEqual(fresh.stack(k0), stacks.get(ks(k0)), `${fx.name}: district ${ks(k0)}'s stack after column (${dx}, ${dz}) of its square`);
        }
        // K19: every slab's top on its deck's plane, within its district's stack, a roof on the top deck; a base ends on
        // its district's top deck, or under a slab of the lattice (the roof's, or Y2's hall's floor); a part 129 starts
        // on a plane, its hall's ceiling, and ends as a part 128 without a hall would
        const t = r.decks.slab, roof = r.roof === true, kinds = {};
        let slabs = 0, bases = 0, uppers = 0;
        const deckOf = (st, y) => { for (let k = st.lo; k <= st.hi; k++) if (y === plane(r, k)) return k; return null; };
        for (const c of columns(-2, 3, -2, 3)) {
            const cell = lay.cell(c);
            for (const y of cell.slabs) {
                const st = stacks.get(ks(y.key.district)), k = y.key.deck, what = `${fx.name}: slab ${slabKey(y.key)}`;
                assert.ok(st && k >= st.lo && k <= st.hi, `${what} outside its district's stack`);
                assert.ok(y.y + 2 * y.half[2] === plane(r, k) && y.y === plane(r, k) - t, `${what}: from ${y.y} m, not under plane ${plane(r, k)} m`);
                if (y.key.block?.as === 'roof') assert.equal(k, st.hi, `${what}: a roof off the top deck`);
                const kind = y.key.block?.as ?? 'street';
                kinds[kind] = (kinds[kind] ?? 0) + 1;
                slabs++;
            }
            for (const x of cell.boxes) {
                if (x.key.part < BASE) continue;
                const st = stacks.get(ks(x.key.district)), y1 = x.y + 2 * x.half[2], what = `${fx.name}: base ${lotKey(x.key)} part ${x.key.part}`;
                assert.ok(st, `${what} outside a stack`);
                const ends = roof ? y1 === plane(r, st.hi) - t : y1 === plane(r, st.hi);
                if (x.key.part === BASE + 1) {
                    const k = deckOf(st, x.y);
                    assert.ok(k !== null && k < st.hi && ends, `${what}: from ${x.y} m to ${y1} m, not from a plane under the top deck to ${roof ? 'under the roof' : 'the top deck'}`);
                    uppers++;
                } else {
                    const k = deckOf(st, y1 + t);
                    assert.ok(ends || (k !== null && k < st.hi), `${what} ends at ${y1} m: not ${roof ? 'under the roof' : 'on the top deck'}, nor under a hall's floor`);
                }
                bases++;
            }
        }
        console.log(`        YH5: ${fx.name}: ${stacks.size} stacks of ${keys.length} districts against the reference (counts ${[...counts].sort((a, b) => a - b).join(', ')}; ${below} from plane 0 or below); ${slabs} slabs on their planes (${Object.entries(kinds).map(([k, v]) => `${v} ${k}`).join(', ')}), ${bases} bases on the lattice (${uppers} part 129s)`);
        assert.ok(stacks.size >= 10 && counts.size >= 3 && slabs > 1000 && bases > 1000, `${fx.name}: YH5's checks are thin`);
        if (roof) assert.ok(kinds.roof > 50 && kinds.floor > 10 && kinds.ceiling > 10 && uppers > 100, `${fx.name}: YH5's checks of Y2 are thin`);
    }
});

// ---------------------------------------------------------------------------------------------------------------
// YH6

test('YH6: no shared volume beyond 2^-20 m over a thousand districts: slabs, bases, buildings and Y2\'s block slabs and pillars meet only at faces', () => {
    // Y1's decks, Y2's open-topped halls and Y2's halls under a roof, a trial each in turn
    const lattice = { lattice: { columns: 1, jitter: 0.9 } }, recipes = [D.decksRecipe(lattice), D.hallsRecipe(lattice), D.roofedRecipe(lattice)];
    const U = rng(0x9e3779b9), districts = new Set(), S = 32, key = (i, j) => (i + 4096) * 16384 + (j + 4096);
    let trials = 0, items = 0, pairs = 0, across = 0, stacked = 0, halls = 0, blockSlabs = 0, pillars = 0;
    for (; trials < 150 && districts.size < 1000; trials++) {
        // a layout a trial: the trials lie far apart and share nothing, and one layout keeps every district it makes
        const lay = D.makeDistricts(city, recipes[trials % 3]);
        const c0 = { x: BigInt(Math.floor(U() * 2 ** 32) - 2 ** 31) * 4096n + BigInt(Math.floor(U() * 4096)), z: -(BigInt(Math.floor(U() * 2 ** 32) - 2 ** 31) * 4096n) + BigInt(Math.floor(U() * 4096)) };
        const all = [], lots = new Map();
        const add = (b, sx, sz, lot, district, what, part = null) => {
            const R = rectOf(b, sx, sz), c = corners(R), xs = c.map(p => p[0]), zs = c.map(p => p[1]);
            const it = { R, c, x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs), y0: b.y, y1: b.y + 2 * b.half[2], lot, district, what, part };
            all.push(it);
            if (lot !== null) { if (!lots.has(lot)) lots.set(lot, []); lots.get(lot).push(it); }
        };
        for (let dz = -1n; dz <= 1n; dz++) for (let dx = -1n; dx <= 1n; dx++) {
            const cell = lay.cell({ x: c0.x + dx, z: c0.z + dz }), sx = Number(dx) * L, sz = Number(dz) * L;
            for (const y of cell.slabs) { add(y, sx, sz, null, ks(y.key.district), `slab ${slabKey(y.key)}`); districts.add(ks(y.key.district)); if (y.key.block) blockSlabs++; }
            for (const x of cell.boxes) add(x, sx, sz, lotKey(x.key), ks(x.key.district), `box ${lotKey(x.key)} part ${x.key.part}`, x.key.part);
            for (const q of cell.pillars) { add(q, sx, sz, null, ks(q.key.district), `pillar ${pillarKey(q.key)}`); pillars++; }
        }
        // a lot's boxes stack: each from the one under it, the base's top the massing's bottom; a hall parts them over
        // its part 128, under its part 129 or, where the hall reaches the top deck, its massing
        for (const list of lots.values()) {
            list.sort((p, q) => p.y0 - q.y0);
            for (let k = 1; k < list.length; k++) {
                if (list[k - 1].part === BASE && list[k].y0 !== list[k - 1].y1) {
                    assert.ok(list[k].y0 > list[k - 1].y1, `${list[k - 1].what} and ${list[k].what} overlap near column ${name(c0)}`);
                    halls++;
                    continue;
                }
                assert.equal(list[k].y0, list[k - 1].y1, `${list[k - 1].what} and ${list[k].what} do not meet at a face near column ${name(c0)}`);
                stacked++;
            }
        }
        // in plan: buckets of 32 m, each swept by height; a pair is tested in the bucket holding its boxes' meeting corner
        const buckets = new Map();
        all.forEach((it, n) => {
            for (let j = Math.floor(it.z0 / S); j <= Math.floor(it.z1 / S); j++) for (let i = Math.floor(it.x0 / S); i <= Math.floor(it.x1 / S); i++) {
                const k = key(i, j), list = buckets.get(k);
                if (list) list.push(n); else buckets.set(k, [n]);
            }
        });
        for (const [k, list] of buckets) {
            list.sort((p, q) => all[p].y0 - all[q].y0);
            for (let a = 0; a < list.length; a++) {
                const A = all[list[a]];
                for (let b = a + 1; b < list.length; b++) {
                    const B = all[list[b]];
                    if (B.y0 >= A.y1 - EPS) break;                  // the rest start at or above A's top
                    if (Math.min(A.y1, B.y1) - Math.max(A.y0, B.y0) <= EPS || (A.lot !== null && A.lot === B.lot)) continue;
                    const mx = Math.max(A.x0, B.x0), mz = Math.max(A.z0, B.z0);
                    if (mx > Math.min(A.x1, B.x1) || mz > Math.min(A.z1, B.z1) || key(Math.floor(mx / S), Math.floor(mz / S)) !== k) continue;
                    assert.ok(!overlap(A.R, B.R, EPS), `${A.what} (${A.y0}–${A.y1} m) and ${B.what} (${B.y0}–${B.y1} m) share a volume near column ${name(c0)}`);
                    pairs++;
                    if (A.district !== B.district) across++;
                }
            }
        }
        items += all.length;
    }
    console.log(`        YH6: ${districts.size} districts with slabs over ${trials} random 3 × 3 columns; ${items} slabs, boxes and pillars (${blockSlabs} block slabs, ${pillars} pillars), ${pairs} pairs sharing heights apart in plan (${across} of two districts), ${stacked} parts on their lot's, ${halls} bases parted by a hall`);
    // two districts' boxes lie an arterial and its gaps apart, so their bounds rarely meet: those pairs are counted, not required
    assert.ok(districts.size >= 1000 && pairs > 1000000 && stacked > 100000 && halls > 300 && blockSlabs > 1000 && pillars > 10000, 'YH6\'s checks are thin');
});

// ---------------------------------------------------------------------------------------------------------------
// YH7

/** The f32 samples of the finest tiles over the joined stamps, made on request. */
function finest(fx, lay) {
    const r = fx.ground.recipe, joined = c => [...fx.ground.stamps(c), ...lay.stamps(c)];
    const N = r.tileQuads, K = r.finestLevel, n = 1 << K, s = L / n / N, Q = n * N, count = N + 3, tiles = new Map();
    const tileOf = key => {
        const id = `${key.column.x},${key.column.z},${key.level},${key.i},${key.j}`;
        let t = tiles.get(id);
        if (!t) { t = T.makeTile(r, SEED, joined, key); tiles.set(id, t); }
        return t;
    };
    const sample = (col, a, b) => {
        const fa = Math.floor(a / Q), fb = Math.floor(b / Q), A = a - fa * Q, B = b - fb * Q, i = Math.floor(A / N), j = Math.floor(B / N);
        const t = tileOf({ column: { x: col.x + BigInt(fa), z: col.z + BigInt(fb) }, level: K, i, j });
        return t.heights[(B - j * N + 1) * count + (A - i * N + 1)];
    };
    return { s, sample, tiles };
}
/**
 * Y2's block slabs (§6.11's "The ground under a block slab"): each c over its block's terrace, and in the window of the
 * columns searched holding the most blocks, every f32 sample of every finest triangle meeting a block's F_β its terrace,
 * bit for bit. So no other bed or terrace reaches F_β, and no h⁺ is needed.
 */
function underBlocks(fx, lay, s, sample) {
    const r = fx.recipe, c_ = r.decks.clearance, slack = {}, kinds = {};
    let best, n = 0;
    for (const c of fx.search) {
        const cell = lay.cell(c), byKey = new Map(cell.blocks.map(b => [blockKey(b.key.district, b.key.n, b.key.l), b])), mine = new Map();
        for (const y of cell.slabs) {
            if (!y.key.block) continue;
            const as = y.key.block.as, b = byKey.get(blockKey(y.key.district, y.key.block.n, y.key.block.l)), what = `${fx.name}: slab ${slabKey(y.key)} of ${name(c)}`;
            assert.ok(b && b.whole && b.y !== undefined, `${what}: its block is not a whole block with a terrace in its column`);
            assert.ok(y.y >= b.y + c_, `${what} from ${y.y} m stands less than c = ${c_} m over its block's terrace ${b.y} m`);
            slack[as] = Math.min(slack[as] ?? Infinity, y.y - b.y - c_);
            kinds[as] = (kinds[as] ?? 0) + 1;
            mine.set(blockKey(y.key.district, y.key.block.n, y.key.block.l), { b, F: { x: b.x, z: b.z, d: b.axis, h: [y.half[0], y.half[1]] } });
            n++;
        }
        for (let wz = 0; wz < L; wz += fx.window) for (let wx = 0; wx < L; wx += fx.window) {
            const inside = [...mine.values()].filter(({ b }) => b.x >= wx && b.x < wx + fx.window && b.z >= wz && b.z < wz + fx.window);
            if (!best || inside.length > best.inside.length) best = { c, inside, wx, wz };
        }
    }
    let samples = 0;
    for (const { b, F } of best.inside) {
        const fp = corners(F), xs = fp.map(p => p[0]), zs = fp.map(p => p[1]);
        for (let a = Math.floor(Math.min(...xs) / s) - 1; a <= Math.floor(Math.max(...xs) / s) + 1; a++) {
            for (let q = Math.floor(Math.min(...zs) / s) - 1; q <= Math.floor(Math.max(...zs) / s) + 1; q++) {
                const quad = [[a * s, q * s], [(a + 1) * s, q * s], [(a + 1) * s, (q + 1) * s], [a * s, (q + 1) * s]];
                if (apart(quad, fp, 1e-9)) continue;
                for (const [da, dq] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
                    const v = sample(best.c, a + da, q + dq);
                    assert.ok(v === b.y, `${fx.name}: block ${blockKey(b.key.district, b.key.n, b.key.l)}: the f32 sample at (${(a + da) * s}, ${(q + dq) * s}) of ${name(best.c)} is ${v} m, not its terrace ${b.y} m`);
                    samples++;
                }
            }
        }
    }
    console.log(`        YH7: ${fx.name}: ${n} block slabs (${Object.entries(kinds).map(([k, v]) => `${v} ${k}s, the least slack over T + c ${slack[k]} m`).join('; ')}); ${best.inside.length} blocks in ${fx.window} m about (${best.wx}, ${best.wz}) of ${name(best.c)}, ${samples} f32 samples under them, each its block's terrace`);
    assert.ok(kinds.floor > 0 && kinds.ceiling > 0 && kinds.roof > 10 && best.inside.length >= 5 && samples > 100000, `${fx.name}: YH7's checks of block slabs are thin`);
    // where c is least, some of each kind stands exactly c over its terrace: the rule's ≥ is tested, not only its side
    for (const k of fx.exact ?? []) assert.equal(slack[k], 0, `${fx.name}: no ${k} stands exactly c over its terrace (the least slack ${slack[k]} m): its clearance's bound is untested`);
}
/** Distance from a segment to the box [−hu, hu] × [−hv, hv]: 0 where they meet (Liang–Barsky), else an end's or a corner's. */
function segBoxD(au, av, bu, bv, hu, hv) {
    let t0 = 0, t1 = 1;
    const du = bu - au, dv = bv - av;
    const clip = (p, q) => {
        if (p === 0) return q >= 0;
        const t = q / p;
        if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
        return true;
    };
    if (clip(-du, au + hu) && clip(du, hu - au) && clip(-dv, av + hv) && clip(dv, hv - av)) return 0;
    const pd = (u, v) => Math.hypot(Math.max(0, Math.abs(u) - hu), Math.max(0, Math.abs(v) - hv));
    let d = Math.min(pd(au, av), pd(bu, bv));
    for (const [cu, cv] of [[-hu, -hv], [hu, -hv], [hu, hv], [-hu, hv]]) d = Math.min(d, Math.sqrt(segD2(cu, cv, au, av, bu, bv)));
    return d;
}
/** A point in an oriented rectangle's frame. */
const local = (R, x, z) => { const lx = x - R.x, lz = z - R.z; return [lx * R.d[0] + lz * R.d[1], -lx * R.d[1] + lz * R.d[0]]; };
/** Distance between two oriented rectangles: 0 where they meet, else the least of A's edges' to B. */
function rectRectD(A, B) {
    const ia = local(B, A.x, A.z), ib = local(A, B.x, B.z);
    if ((Math.abs(ia[0]) <= B.h[0] && Math.abs(ia[1]) <= B.h[1]) || (Math.abs(ib[0]) <= A.h[0] && Math.abs(ib[1]) <= A.h[1])) return 0;
    const ca = corners(A).map(([x, z]) => local(B, x, z));
    let d = Infinity;
    for (let k = 0; k < 4; k++) d = Math.min(d, segBoxD(ca[k][0], ca[k][1], ca[(k + 1) % 4][0], ca[(k + 1) % 4][1], B.h[0], B.h[1]));
    return d;
}

test('YH7: clearance: h⁺ from the records; each street slab c over it, no other district\'s bed or terrace reaching it, every f32 sample of every finest triangle meeting its footprint at or under it; Y2\'s block slab c over its block\'s terrace, every sample under it the terrace bit for bit: the valley, near ±2^17 m with the least c, random districts', () => {
    // near ±2^17 m: the least c, 2^-6 m, on a lattice of one storey from t + c, so a slab's underside stands c over every
    // storey: over a terrace a slab may stand exactly c above the f32 samples of its ground
    const least = 2 ** -6, tightLattice = { decks: { datum: 1.5 + least, pitch: 1, slab: 1.5, clearance: least, style: 8 } };
    const deeper = r => r.grids.map(g => ({ ...g, decks: { ...g.decks, count: [12, 30] } }));
    const tight = D.decksRecipe({ ...tightLattice, grids: deeper(D.decksRecipe()) }), tightRoofed = D.roofedRecipe({ ...tightLattice, grids: deeper(D.roofedRecipe()) });
    // Y2's least c over the hills: stacks of two to four decks and halls one deck tall, so a floor, a hall's ceiling on
    // the ground and a roof each stand exactly c over their terrace somewhere
    const shallowRoofed = D.roofedRecipe({ ...tightLattice, grids: D.roofedRecipe().grids.map(g => ({ ...g, decks: { ...g.decks, count: [2, 4], halls: { ...g.decks.halls, levels: [1, 1] } } })) });
    const lifted = base => ({ recipe: { ...D.GROUND.recipe, base }, stamps: () => [] });
    const U = rng(0x7f4a7c15), random = () => ({ x: BigInt(Math.floor(U() * 2 ** 32) - 2 ** 31) * 4096n + BigInt(Math.floor(U() * 4096)), z: BigInt(Math.floor(U() * 2 ** 32) - 2 ** 31) * 4096n + BigInt(Math.floor(U() * 4096)) });
    const fixtures = [
        { name: 'the valley', recipe: D.decksRecipe(), ground: D.GROUND, search: columns(-1, 1, -1, 1), window: 512, undercut: true },
        { name: 'near +2^17 m, c = 2^-6', recipe: tight, ground: lifted(125000), search: [{ x: 0n, z: 0n }, { x: 1n, z: 1n }], window: 512, undercut: true, tight: true },
        { name: 'near -2^17 m, c = 2^-6', recipe: tight, ground: lifted(-125000), search: [{ x: 1n, z: -1n }, { x: -1n, z: 0n }, { x: 0n, z: 1n }], window: 512, undercut: true, tight: true },
        { name: 'at the end of i64', recipe: D.decksRecipe(), ground: D.GROUND, search: [D.LOTS_COLUMNS[10], D.LOTS_COLUMNS[11]], window: 256 },
        ...[0, 1].map(i => ({ name: `random ${i}`, recipe: D.decksRecipe(), ground: D.GROUND, search: [random(), random()], window: 512, random: true })),
        // by the arterials: blocks at the arterial's edge (gap 0) and beds reaching 24 m, so streets between whole blocks
        // end within reach of an arterial's bed, and the margins decide which slabs stand. The decks' recipe's never do:
        // its blocks keep 6 m clear of the arterial and its beds reach 8 m, and over 25 columns they refuse no slab
        { name: 'by the arterials', recipe: D.decksRecipe({ arterial: { ...D.decksRecipe().arterial, gap: 0 }, falloff: 24 }), ground: D.GROUND, search: [{ x: 2n, z: -2n }, { x: 2n, z: -1n }, { x: 2n, z: 0n }], window: 512, margins: true },
        // Y2: halls under a roof, over the hills and near +2^17 m with the least c
        { name: 'the valley, roofed', recipe: D.roofedRecipe(), ground: D.GROUND, search: columns(-1, 1, -1, 1), window: 512, undercut: true, blocks: true },
        { name: 'near +2^17 m, roofed, c = 2^-6', recipe: tightRoofed, ground: lifted(125000), search: [{ x: 0n, z: 0n }, { x: 1n, z: 1n }], window: 512, undercut: true, tight: true, blocks: true, exact: ['floor'] },
        { name: 'the valley, roofed, shallow stacks, c = 2^-6', recipe: shallowRoofed, ground: D.GROUND, search: columns(-1, 1, -1, 1), window: 512, undercut: true, blocks: true, exact: ['floor', 'ceiling', 'roof'] },
    ];
    // the least distance by which another district's bed or terrace misses a footprint, measured to NEAR m
    const NEAR = 8, MARGIN_NEAR = 4;
    let undercut = 0;
    for (const fx of fixtures) {
        const lay = D.makeDistricts(city, fx.recipe, fx.ground), r = fx.recipe, c_ = r.decks.clearance, f = r.falloff, tf = r.terrace.falloff;
        const gr = fx.ground.recipe, eps = Math.SQRT2 * (L / ((1 << gr.finestLevel) * gr.tileQuads)) + 0.001;
        // footprints: a street's slabs share one at every deck, but where a bridge reaches its line's middle; the lowest
        // slab of each bounds them all. Of the columns searched and their windows, the one holding the most footprints
        // (over the valley and near ±2^17 m, the most whose lowest slab stands above its district's lowest deck: there the
        // ground cut the decks, and h⁺ set the lowest)
        let best;
        const printsOf = new Map();
        for (const c of fx.search) {
            const prints = new Map();
            for (const y of lay.cell(c).slabs) {
                if (y.key.block) continue;                                 // Y2's block slabs: below
                const k = `${y.x},${y.z},${y.half[0]},${y.half[1]}`, p = prints.get(k);
                if (!p || y.y < p.y) prints.set(k, y);
            }
            printsOf.set(c, [...prints.values()]);
            for (let wz = 0; wz < L; wz += fx.window) for (let wx = 0; wx < L; wx += fx.window) {
                const mine = [...prints.values()].filter(y => y.x >= wx && y.x < wx + fx.window && y.z >= wz && y.z < wz + fx.window);
                const cut = mine.filter(y => y.key.deck > lay.stack(y.key.district).lo).length, score = (fx.undercut ? cut * 10000 : 0) + mine.length;
                if (!best || score > best.score) best = { c, mine, cut, wx, wz, score };
            }
        }
        if (fx === fixtures[0]) undercut = best.cut;
        // every bed and terrace of the 3 × 3 columns about a column, in its frame: an arterial's beds are every district's
        const around = c => {
            const beds = [], terraces = [];
            for (let dz = -1n; dz <= 1n; dz++) for (let dx = -1n; dx <= 1n; dx++) {
                if (!(inI64(c.x + dx) && inI64(c.z + dz))) continue;              // past the end of i64: no column
                const cell = lay.cell({ x: c.x + dx, z: c.z + dz }), sx = Number(dx) * L, sz = Number(dz) * L;
                for (const a of cell.arterials) for (let k = 0; k + 3 < a.points.length; k += 3) beds.push({ P: [a.points[k] + sx, a.points[k + 2] + sz, a.points[k + 3] + sx, a.points[k + 5] + sz], y: Math.max(a.points[k + 1], a.points[k + 4]), w: a.width, of: null, what: `arterial ${ks(a.key.a)}–${ks(a.key.b)}` });
                for (const s of cell.streets) beds.push({ P: [s.points[0] + sx, s.points[2] + sz, s.points[3] + sx, s.points[5] + sz], y: Math.max(s.points[1], s.points[4]), w: s.width, of: ks(s.key.district), what: `street ${streetKey(s.key)}` });
                for (const b of cell.blocks) if (b.y !== undefined) terraces.push({ R: rectOf(b, sx, sz), y: b.y, of: ks(b.key.district), what: `block ${ks(b.key.district)} ${b.key.n} ${b.key.l}` });
                for (const t of cell.lots) if (!t.whole) terraces.push({ R: rectOf(t, sx, sz), y: t.y, of: ks(t.key.district), what: `lot ${lotKey(t.key)}` });
            }
            return { beds, terraces };
        };
        // a footprint's h⁺: the greatest target of its district's beds and terraces reaching it, where no other district's
        // does; it stands c over it. Returns h⁺ and how many reach it; the nearest miss of another's goes to `miss`
        let miss = Infinity;
        const hOf = (y, { beds, terraces }, what) => {
            const R = rectOf(y, 0, 0), rr = reachOf(R), of = ks(y.key.district);
            let h = -Infinity, n = 0;
            for (const b of beds) {
                const reach = b.w / 2 + f + eps, far = reach + (b.of === of ? 0 : NEAR);
                if (Math.min(b.P[0], b.P[2]) > R.x + rr + far || Math.max(b.P[0], b.P[2]) < R.x - rr - far || Math.min(b.P[1], b.P[3]) > R.z + rr + far || Math.max(b.P[1], b.P[3]) < R.z - rr - far) continue;
                const [au, av] = local(R, b.P[0], b.P[1]), [bu, bv] = local(R, b.P[2], b.P[3]), d = segBoxD(au, av, bu, bv, R.h[0], R.h[1]);
                if (b.of !== of) { assert.ok(!(d <= reach), `${what}: ${b.what}'s bed reaches its footprint`); miss = Math.min(miss, d - reach); continue; }
                if (d <= reach) { h = Math.max(h, b.y); n++; }
            }
            for (const t of terraces) {
                const reach = tf + eps, far = reach + (t.of === of ? 0 : NEAR);
                if (Math.abs(t.R.x - R.x) > rr + reachOf(t.R) + far || Math.abs(t.R.z - R.z) > rr + reachOf(t.R) + far) continue;
                const d = rectRectD(t.R, R);
                if (t.of !== of) { assert.ok(!(d <= reach), `${what}: ${t.what}'s terrace reaches its footprint`); miss = Math.min(miss, d - reach); continue; }
                if (d <= reach) { h = Math.max(h, t.y); n++; }
            }
            assert.ok(h > -Infinity && y.y >= h + c_, `${what} from ${y.y} m stands less than c = ${c_} m over its h⁺ ${h} m`);
            return { h, n };
        };
        // the beds, the terraces and h⁺ + c at every footprint of every column searched; the f32 samples in the best window
        let every = 0;
        for (const c of fx.search) {
            const near = around(c);
            for (const y of printsOf.get(c)) { hOf(y, near, `${fx.name}: slab ${slabKey(y.key)} of ${name(c)}`); every++; }
        }
        const near = around(best.c), { s, sample, tiles } = finest(fx, lay);
        let samples = 0, at = 0, gap = Infinity, slack = Infinity, reached = 0;
        for (const y of best.mine) {
            const R = rectOf(y, 0, 0), what = `${fx.name}: slab ${slabKey(y.key)}`, { h, n } = hOf(y, near, what);
            reached += n;
            slack = Math.min(slack, y.y - h - c_);
            const fp = corners(R), xs = fp.map(p => p[0]), zs = fp.map(p => p[1]);
            for (let a = Math.floor(Math.min(...xs) / s) - 1; a <= Math.floor(Math.max(...xs) / s) + 1; a++) {
                for (let b = Math.floor(Math.min(...zs) / s) - 1; b <= Math.floor(Math.max(...zs) / s) + 1; b++) {
                    const quad = [[a * s, b * s], [(a + 1) * s, b * s], [(a + 1) * s, (b + 1) * s], [a * s, (b + 1) * s]];
                    if (apart(quad, fp, 1e-9)) continue;                   // a triangle with a point under the footprint
                    for (const [da, db] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
                        const v = sample(best.c, a + da, b + db);
                        assert.ok(v <= h, `${what}: the f32 sample at (${(a + da) * s}, ${(b + db) * s}) of ${name(best.c)} is ${v} m, above its h⁺ ${h} m`);
                        if (v === h) at++;
                        gap = Math.min(gap, y.y - v);
                        samples++;
                    }
                }
            }
        }
        console.log(`        YH7: ${fx.name}: ${every} footprints over the ${fx.search.length} columns searched, each c over h⁺ and clear of other districts' beds and terraces, the nearest missing one by ${miss.toFixed(3)} m; ${best.mine.length} footprints (${best.cut} above their district's lowest deck) in ${fx.window} m about (${best.wx}, ${best.wz}) of ${name(best.c)}, ${reached} beds and terraces reaching them; ${samples} f32 samples (${at} at h⁺), the least ${gap} m under a slab, the least slack over h⁺ + c ${slack} m (c ${c_} m); ${tiles.size} finest tiles`);
        assert.ok(best.mine.length >= 10 && samples > 100000 && (fx.random || at > 1000), `${fx.name}: YH7's checks are thin`);
        if (fx.tight) assert.ok(slack === 0 && gap === c_, `${fx.name}: no slab stands exactly c over its h⁺ and a sample (slack ${slack} m, gap ${gap} m): the least c is untested`);
        if (fx.margins) assert.ok(miss < MARGIN_NEAR, `${fx.name}: no footprint within ${MARGIN_NEAR} m of another district's bed or terrace (the nearest ${miss} m): the margins are untested`);
        if (fx.blocks) underBlocks(fx, lay, s, sample);
    }
    assert.ok(undercut > 10, `only ${undercut} footprints where the ground ended the lower decks: no undercity`);
});

// ---------------------------------------------------------------------------------------------------------------
// YH8

/** Y1's islands: buildings only on patches of a game's density field, so whole stretches of deck have no door. */
const islands = (c, x, z) => { const wx = Number(c.x) * L + x, wz = Number(c.z) * L + z; return (Math.floor(wx / 300) + Math.floor(wz / 300)) % 4 === 0 ? 0.95 : 0; };
const islandsRecipe = () => {
    const base = D.decksRecipe(), m = [{ rule: 0, weight: 1 }, { rule: 1, weight: 1 }];
    return D.decksRecipe({
        massing: [{ podium: [0, 4], least: 4, styles: [{ style: 2, weight: 1 }] }, { podium: [0, 3], least: 3, styles: [{ style: 3, weight: 1 }] }],
        density: 'wealth', grids: base.grids.map(g => ({ ...g, lots: { ...g.lots, massing: m } })),
    });
};

/** Y2's islands under a roof: Y1's islands with the halls' rules, so blocks whose lots build nothing still bear the roof. */
const islandsRoofed = () => { const b = islandsRecipe(); return { ...b, roof: true, grids: b.grids.map((g, i) => ({ ...g, decks: { ...g.decks, halls: D.HALLS[i] } })) }; };

/** Union-find over integers. */
function unionFind(n) {
    const parent = new Int32Array(n);
    for (let i = 0; i < n; i++) parent[i] = i;
    const find = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    return { find, join: (p, q) => { const u = find(p), v = find(q); if (u !== v) parent[Math.max(u, v)] = Math.min(u, v); } };
}

test('YH8: reachable: every slab joined to the ground through slabs meeting at faces and bases\' doors; Y2\'s bases, floors, pillars, ceilings and roofs resting on one another; the graph rebuilt from the records alone', () => {
    // the union-find itself, on a hand-made graph: {0, 2, 4}, {1, 3}, {5}
    const h = unionFind(6);
    h.join(4, 2); h.join(2, 0); h.join(3, 1);
    assert.deepEqual([0, 1, 2, 3, 4, 5].map(i => h.find(i)), [0, 1, 0, 1, 0, 5]);
    const wealth = { fields: { wealth: islands } };
    const fixtures = [
        { name: 'the valley', recipe: D.decksRecipe(), ground: D.GROUND, extra: {} },
        { name: 'the islands', recipe: islandsRecipe(), ground: D.GROUND, extra: wealth, pruned: 20 },
        { name: 'bedrock', recipe: D.coruscantRecipe(), ground: D.FLAT, extra: {} },
        { name: 'the valley, open-topped halls', recipe: D.hallsRecipe(), ground: D.GROUND, extra: {}, halls: true },
        { name: 'the valley, roofed', recipe: D.roofedRecipe(), ground: D.GROUND, extra: {}, halls: true },
        { name: 'Trantor', recipe: D.trantorRecipe(), ground: D.FLAT, extra: {}, halls: true },
        { name: 'the islands, roofed', recipe: islandsRoofed(), ground: D.GROUND, extra: wealth, halls: true, pruned: 20 },
    ];
    const sweep = [-2, 3, -2, 3];
    const within = (A, B) => A.u0 >= B.u0 - TOL && A.u1 <= B.u1 + TOL && A.v0 >= B.v0 - TOL && A.v1 <= B.v1 + TOL;
    for (const fx of fixtures) {
        const lay = D.makeDistricts(city, fx.recipe, fx.ground, fx.extra), r = fx.recipe, roof = r.roof === true, by = gather(lay, columns(...sweep));
        const n = { districts: 0, slabs: 0, bases: 0, pillars: 0, faces: 0, doors: 0, 'bases on the ground': 0, 'slabs on bases': 0, 'bases on slabs': 0, 'pillars on terraces': 0, 'pillars on floors': 0, 'pillars under slabs': 0, 'street slabs on roofed top decks': 0 };
        for (const e of by.values()) {
            if (e.slabs.length === 0 || !inSweep(lay, e.key, sweep)) continue;
            const st = lay.stack(e.key), uv = framer(lay, e.key), what = `${fx.name}: district ${ks(e.key)}`;
            const rect = (c, x) => { const [u, v] = uv(c, x.x, x.z); return { u0: u - x.half[0], u1: u + x.half[0], v0: v - x.half[1], v1: v + x.half[1], y0: x.y, y1: x.y + 2 * x.half[2] }; };
            const S = e.slabs.map(({ c, r: y }) => ({ y, k: y.key.deck, ...rect(c, y) }));
            const X = e.boxes.filter(({ r: x }) => x.key.part >= BASE).map(({ c, r: x }) => ({ x, ...rect(c, x) }));
            const P = e.pillars.map(({ c, r: q }) => ({ q, ...rect(c, q) }));
            const g = unionFind(1 + S.length + X.length + P.length);      // 0 the ground, then the slabs, the bases, the pillars
            const sId = i => 1 + i, xId = i => 1 + S.length + i, pId = i => 1 + S.length + X.length + i;
            // slabs of one deck meeting at a face: a street's with the next, a block slab with the streets round its block
            const decks = new Map();
            S.forEach((s, i) => { if (!decks.has(s.k)) decks.set(s.k, []); decks.get(s.k).push(i); });
            for (const list of decks.values()) {
                for (let p = 0; p < list.length; p++) for (let q = p + 1; q < list.length; q++) if (touch(S[list[p]], S[list[q]])) { g.join(sId(list[p]), sId(list[q])); n.faces++; }
            }
            // Y2: each block's slabs and its terrace
            const held = new Map(), terraceOf = new Map(e.blocks.map(({ r: b }) => [blockKey(b.key.district, b.key.n, b.key.l), b.y]));
            S.forEach((s, i) => {
                if (!s.y.key.block) return;
                const bk = blockKey(s.y.key.district, s.y.key.block.n, s.y.key.block.l);
                if (!held.has(bk)) held.set(bk, []);
                held.get(bk).push(i);
            });
            // a base: a part 128 on the ground, sunk into its terrace; each resting on or under its block's slabs, inside
            // them; its doors on its lot's street's slab at each deck of its span, meeting it at a face
            const lots = new Map(e.lots.map(({ r: l }) => [lotKey(l.key), l])), at = new Map();
            S.forEach((s, i) => { if (s.y.key.street) at.set(`${s.k}|${streetKey(s.y.key.street)}`, i); });
            X.forEach((B, i) => {
                const x = B.x, l = lots.get(lotKey(x.key)), bw = `${what}: base ${lotKey(x.key)} part ${x.key.part}`;
                assert.ok(l, `${bw} without its lot`);
                if (x.key.part === BASE) {
                    assert.ok(B.y0 <= l.y, `${bw} from ${B.y0} m, above its terrace ${l.y} m`);
                    g.join(0, xId(i)); n['bases on the ground']++;
                }
                for (const j of held.get(blockKey(x.key.district, x.key.n, x.key.l)) ?? []) {
                    if (!within(B, S[j])) continue;
                    if (B.y1 === S[j].y0) { g.join(xId(i), sId(j)); n['slabs on bases']++; }
                    if (B.y0 === S[j].y1) { g.join(xId(i), sId(j)); n['bases on slabs']++; }
                }
                for (let k = st.lo; k <= st.hi; k++) {
                    const Yk = plane(r, k);
                    if (!(B.y0 <= Yk && Yk <= B.y1)) continue;
                    const j = at.get(`${k}|${streetKey(l.street)}`);
                    if (j === undefined) continue;
                    assert.ok(touch(B, S[j]), `${bw}'s door at deck ${k} meets no face of its street's slab`);
                    g.join(xId(i), sId(j)); n.doors++;
                }
            });
            // a pillar: on its block's terrace or on a floor, under a ceiling or the roof, inside its block's slabs
            P.forEach((Q, i) => {
                const bk = blockKey(Q.q.key.district, Q.q.key.n, Q.q.key.l);
                if (Q.y0 === terraceOf.get(bk)) { g.join(0, pId(i)); n['pillars on terraces']++; }
                for (const j of held.get(bk) ?? []) {
                    if (!within(Q, S[j])) continue;
                    if (Q.y0 === S[j].y1) { g.join(pId(i), sId(j)); n['pillars on floors']++; }
                    if (Q.y1 === S[j].y0) { g.join(pId(i), sId(j)); n['pillars under slabs']++; }
                }
            });
            S.forEach((s, i) => assert.equal(g.find(sId(i)), 0, `${what}: slab ${slabKey(s.y.key)} is not joined to the ground`));
            X.forEach((B, i) => assert.equal(g.find(xId(i)), 0, `${what}: base ${lotKey(B.x.key)} part ${B.x.key.part} is not joined to the ground`));
            P.forEach((Q, i) => assert.equal(g.find(pId(i)), 0, `${what}: pillar ${pillarKey(Q.q.key)} is not joined to the ground`));
            // under a roof the top deck has no doors: its street slabs stand by the roofs alone
            if (roof) n['street slabs on roofed top decks'] += S.filter(s => s.k === st.hi && s.y.key.street).length;
            n.districts++; n.slabs += S.length; n.bases += X.length; n.pillars += P.length;
        }
        console.log(`        YH8: ${fx.name}: ${Object.entries(n).map(([k, v]) => `${v} ${k}`).join(', ')}; ${lay.stats.unjoined} slabs left unjoined by the layout`);
        assert.ok(n.districts >= 2 && n.slabs > 2000 && n.doors > 1000, `${fx.name}: YH8's checks are thin`);
        if (fx.pruned) assert.ok(lay.stats.unjoined > fx.pruned, `${fx.name} left only ${lay.stats.unjoined} slabs unjoined: the graph's pruning is untested`);
        if (fx.halls) assert.ok(n['pillars on terraces'] > 50 && n['pillars on floors'] > 50 && n['pillars under slabs'] > 1000 && n['slabs on bases'] > 100 && n['bases on slabs'] > 100, `${fx.name}: YH8's checks of Y2 are thin`);
        if (roof) assert.ok(n['street slabs on roofed top decks'] > 50, `${fx.name}: ${n['street slabs on roofed top decks']} street slabs on its top decks: the roof's joins are untested`);
    }
});

// ---------------------------------------------------------------------------------------------------------------
// YH9

test('YH9: bounds from the recipe alone, no district made and no height read; every slab, base, building and Y2\'s pillar within them; under a roof, no higher than without, and lower where the decks set them', () => {
    const fixtures = [
        { name: 'the valley', recipe: D.decksRecipe(), ground: D.GROUND },
        { name: 'bedrock', recipe: D.coruscantRecipe(), ground: D.FLAT },
        { name: 'the valley, roofed', recipe: D.roofedRecipe(), ground: D.GROUND, open: D.hallsRecipe() },
        { name: 'Trantor', recipe: D.trantorRecipe(), ground: D.FLAT, open: D.coruscantRecipe() },
    ];
    for (const fx of fixtures) {
        const lay = D.makeDistricts(city, fx.recipe, fx.ground), r = fx.ground.recipe, cols = columns(-1, 1, -1, 1);
        const B = new Map(cols.map(c => [name(c), lay.bounds(c)]));
        assert.equal(lay.stats.districts, 0, `${fx.name}: bounds made a district`);
        assert.equal(lay.stats.heights, 0, `${fx.name}: bounds read a height`);
        const halo = L / r.tileQuads;
        let slabs = 0, boxes = 0, pillars = 0, lowest = Infinity, highest = -Infinity;
        for (const c of cols) {
            const [lo, hi] = B.get(name(c));
            for (let dz = -1n; dz <= 1n; dz++) for (let dx = -1n; dx <= 1n; dx++) {
                const sx = Number(dx) * L, sz = Number(dz) * L, cell = lay.cell({ x: c.x + dx, z: c.z + dz });
                for (const x of [...cell.slabs, ...cell.boxes, ...cell.pillars]) {
                    const rr = Math.sqrt(x.half[0] ** 2 + x.half[1] ** 2), cx = x.x + sx, cz = x.z + sz;
                    if (cx + rr < -halo || cx - rr > L + halo || cz + rr < -halo || cz - rr > L + halo) continue;
                    const y0 = x.y, y1 = x.y + 2 * x.half[2];
                    const what = x.key.deck !== undefined ? `slab ${slabKey(x.key)}` : x.key.part !== undefined ? `box ${lotKey(x.key)} part ${x.key.part}` : `pillar ${pillarKey(x.key)}`;
                    assert.ok(y0 >= lo && y1 <= hi, `${fx.name}: ${what} from ${y0} to ${y1} m reaches ${name(c)}, bounded by [${lo}, ${hi}]`);
                    if (x.key.part === BASE) lowest = Math.min(lowest, y0 - lo);
                    if (x.key.part !== undefined) highest = Math.max(highest, y1 - hi);
                    if (x.key.deck !== undefined) slabs++; else if (x.key.part !== undefined) boxes++; else pillars++;
                }
            }
        }
        // under a roof the deck term drops the tallest massing: no higher than the same recipe's open-topped bounds
        let lower = 0;
        if (fx.open) {
            const O = D.makeDistricts(city, fx.open, fx.ground);
            for (const c of cols) {
                const [lo, hi] = B.get(name(c)), [olo, ohi] = O.bounds(c);
                assert.ok(lo === olo && hi <= ohi, `${fx.name}: column ${name(c)} bounded by [${lo}, ${hi}] under the roof, [${olo}, ${ohi}] without`);
                if (hi < ohi) lower++;
            }
            assert.ok(lower >= cols.length / 2, `${fx.name}: the roof lowered only ${lower} of ${cols.length} columns' bounds`);
        }
        console.log(`        YH9: ${fx.name}: ${slabs} slabs, ${boxes} boxes and ${pillars} pillars within their columns' bounds; the lowest base ${lowest.toFixed(3)} m over its bottom, the highest building ${(-highest).toFixed(3)} m under its top${fx.open ? `; the roof lowered ${lower} of ${cols.length} columns' tops` : ''}`);
        assert.ok(slabs > 1000 && boxes > 1000 && (!fx.open || pillars > 1000), `${fx.name}: YH9's checks are thin`);
    }
});

// ---------------------------------------------------------------------------------------------------------------
// YH10

const AS = { floor: 0, ceiling: 1, roof: 2 };
/** DH15's density field, a ramp over each column: the reference reads it where the layout does. */
const wealth = (c, x, z) => 0.15 + (0.8 * ((x * 3 + z * 5) % 2048)) / 2048;
const rhoOf = field => (c, l) => Math.max(0, Math.min(field(c, l.x, l.z), 1 - 2 ** -24));
/** Halls whose pillars are as wide as the blocks: about half the blocks hold one, and the rest hold no hall. */
/** Its second grid's halls are three to six decks tall in stacks of two to six, so some have no room. */
const WIDE = [{ share: 0.6, levels: [1, 3], pillars: { spacing: 70, half: 33, style: 9 } }, { share: 0.6, levels: [3, 6], pillars: { spacing: 80, half: 37, style: 10 } }];
const YH10_LEAST = { blocks: 400, roofs: 300, pillars: 5000, 'part 128s cut': 500, 'part 129s': 500, 'lots under a roof': 3000, 'lots out of the stack': 500, wells: 20000, 'top-deck cross slabs': 400,
    'chosen none': 200, 'no room': 5, 'not clear': 50, 'nothing built': 10, 'no pillar room': 20, 'on the ground': 50, 'on a deck': 30, 'roof pruned': 5 };

/**
 * Y2's rows for a whole block of a stack (§6.11's "A hall" and "The roof"), from the recipe, the stack, the terrace and
 * whether slice 2 builds any of its lots, with the tests' own hash: its hall (a, b) or why it has none, and its roof.
 */
function referenceBlock(r, lay, b, stack, built) {
    const k = b.key, G = r.grids[lay.district(k.district).grid], gi = lay.district(k.district).grid, HR = G.decks.halls, t = r.decks.slab, c = r.decks.clearance;
    const word = tag => unitOf(refHash(tag, gi, k.district, NONE, k.n, k.l, NONE));
    const roofed = r.roof === true && plane(r, stack.hi) - t >= b.y + c;
    if (HR === undefined || b.open || !(word('YHAL') < HR.share)) return { roofed, hall: null, why: 'chosen none' };
    if (!(HR.pillars.half <= Math.min(b.half[0], b.half[1]) - G.lots.gap / 2)) return { roofed, hall: null, why: 'no pillar room' };
    const [s0, s1] = HR.levels, s = s0 + Math.min(s1 - s0, Math.floor((s1 - s0 + 1) * word('YHSP'))), room = stack.hi - stack.lo + 1 - s;
    if (room < 0) return { roofed, hall: null, why: 'no room' };
    const a = stack.lo - 1 + Math.min(room, Math.floor((room + 1) * word('YHFL')));
    if (!(plane(r, a >= stack.lo ? a : a + s) - t >= b.y + c)) return { roofed, hall: null, why: 'not clear' };
    if (!built) return { roofed, hall: null, why: 'nothing built' };
    return { roofed, hall: { a, b: a + s }, why: a < stack.lo ? 'on the ground' : 'on a deck' };
}

test('YH10: halls and the roof against a slow reference from Y2\'s rows, with a MurmurHash3 of its own: block slabs, pillars, cut bases, the massing; no slab over a block but its own (wells); no bridge on a roofed top deck', () => {
    const ramp = { fields: { wealth } }, wide = D.roofedRecipe({ density: 'wealth' });
    const fixtures = [
        { name: 'the valley, roofed', recipe: D.roofedRecipe({ density: 'wealth' }), ground: D.GROUND, extra: ramp, rho: rhoOf(wealth) },
        { name: 'the valley, open-topped', recipe: D.hallsRecipe({ density: 'wealth' }), ground: D.GROUND, extra: ramp, rho: rhoOf(wealth) },
        { name: 'Trantor', recipe: D.trantorRecipe(), ground: D.FLAT, extra: {}, rho: () => 1 },
        { name: 'the islands, roofed', recipe: islandsRoofed(), ground: D.GROUND, extra: { fields: { wealth: islands } }, rho: rhoOf(islands) },
        { name: 'the valley, roofed, pillars as wide as the blocks', recipe: { ...wide, grids: wide.grids.map((g, i) => ({ ...g, decks: { ...g.decks, halls: WIDE[i] } })) }, ground: D.GROUND, extra: ramp, rho: rhoOf(wealth) },
    ];
    const total = {};
    for (const fx of fixtures) {
        const r = fx.recipe, lay = D.makeDistricts(city, r, fx.ground, fx.extra), t = r.decks.slab, roof = r.roof === true;
        const n = { blocks: 0, roofs: 0, 'roof pruned': 0, pillars: 0, 'part 128s cut': 0, 'part 129s': 0, 'lots under a roof': 0, 'lots out of the stack': 0, wells: 0, 'top-deck cross slabs': 0 };
        // every record of the 4 × 4 columns about the inner 2 × 2, by block, each with its owner
        const by = new Map(), slabs = [], of = bk => { let e = by.get(bk); if (!e) by.set(bk, e = { slabs: [], pillars: [], lots: [], boxes: [] }); return e; };
        for (const c of columns(-1, 2, -1, 2)) {
            const cell = lay.cell(c);
            for (const y of cell.slabs) { slabs.push({ c, y }); if (y.key.block) of(blockKey(y.key.district, y.key.block.n, y.key.block.l)).slabs.push({ c, y }); }
            for (const p of cell.pillars) of(blockKey(p.key.district, p.key.n, p.key.l)).pillars.push({ c, p });
            for (const l of cell.lots) of(blockKey(l.key.district, l.key.n, l.key.l)).lots.push({ c, l });
            for (const x of cell.boxes) of(blockKey(x.key.district, x.key.n, x.key.l)).boxes.push(x);
        }
        for (const c of columns(0, 1, 0, 1)) for (const b of lay.cell(c).blocks) {
            const stack = b.whole && b.y !== undefined ? lay.stack(b.key.district) : null;
            if (stack === null) continue;
            const bk = blockKey(b.key.district, b.key.n, b.key.l), e = by.get(bk) ?? { slabs: [], pillars: [], lots: [], boxes: [] }, what = `${fx.name}: block ${bk}`;
            const G = r.grids[lay.district(b.key.district).grid], g = G.lots.gap, HR = G.decks.halls;
            // which of its lots slice 2 builds, by DH15's reference
            const mass = new Map(e.lots.map(({ c: lc, l }) => [lotKey(l.key), referenceMassing(r, lay, l, fx.rho(lc, l))]));
            const ref = referenceBlock(r, lay, b, stack, [...mass.values()].some(m => m.parts.length > 0));
            n[ref.why] = (n[ref.why] ?? 0) + 1; n.blocks++;
            // its block slabs: a hall's floor on a deck, its ceiling (the roof where it reaches the top deck under one), the roof
            const want = new Map();
            if (ref.hall && ref.hall.a >= stack.lo) want.set('floor', ref.hall.a);
            if (ref.hall && !(ref.roofed && ref.hall.b === stack.hi)) want.set('ceiling', ref.hall.b);
            if (ref.roofed) want.set('roof', stack.hi);
            const got = new Map(e.slabs.map(s => [s.y.key.block.as, s]));
            // a roof over a block whose lots build nothing stands only where a street slab joins it to the ground (YH8)
            if (ref.roofed && !got.has('roof') && ![...mass.values()].some(m => m.parts.length > 0)) { want.delete('roof'); n['roof pruned']++; }
            if (got.has('roof')) n.roofs++;
            assert.deepEqual([...got.keys()].sort(), [...want.keys()].sort(), `${what}: block slabs ${[...got.keys()].join(', ')}, the reference's ${[...want.keys()].join(', ')} (${ref.why})`);
            for (const [as, k] of want) {
                const { c: sc, y } = got.get(as), w = `${what}: its ${as}`;
                assert.ok(sc.x === c.x && sc.z === c.z && y.x === b.x && y.z === b.z && y.axis[0] === b.axis[0] && y.axis[1] === b.axis[1], `${w} off its block's middle or owner`);
                assert.equal(y.key.deck, k, `${w} at deck ${y.key.deck}, the reference's ${k}`);
                assert.ok(y.half[0] === b.half[0] - g / 2 && y.half[1] === b.half[1] - g / 2 && y.half[2] === t / 2, `${w}: halves ${y.half}, not its block's less g/2`);
                assert.ok(y.y === plane(r, k) - t && y.style === r.decks.style && y.seed === refHash('YBSD', 0, b.key.district, AS[as], b.key.n, b.key.l, k), `${w}: its height, style or seed`);
            }
            // its pillars: every place p, q with |p|·σ + h and |q|·σ + h inside the block less g/2, floor to ceiling
            const places = new Map();
            if (ref.hall) {
                const sp = HR.pillars.spacing, h = HR.pillars.half, fu = b.half[0] - g / 2, fv = b.half[1] - g / 2, mu = Math.ceil(fu / sp), mv = Math.ceil(fv / sp);
                for (let p = -mu; p <= mu; p++) for (let q = -mv; q <= mv; q++) if (Math.abs(p) * sp + h <= fu && Math.abs(q) * sp + h <= fv) places.set(`${p},${q}`, true);
            }
            assert.equal(e.pillars.length, places.size, `${what}: ${e.pillars.length} pillars, the reference's ${places.size}`);
            const floorTop = ref.hall ? (ref.hall.a >= stack.lo ? plane(r, ref.hall.a) : b.y) : 0, ceilUnder = ref.hall ? plane(r, ref.hall.b) - t : 0;
            for (const { c: pc, p: P } of e.pillars) {
                const sp = HR.pillars.spacing, [d0, d1] = b.axis, ox = Number(c.x - pc.x) * L, oz = Number(c.z - pc.z) * L, w = `${what}: pillar ${P.key.i} ${P.key.j}`;
                assert.ok(places.has(`${P.key.i},${P.key.j}`), `${w}: a place the reference has not`);
                const ex = b.x + ox + P.key.i * sp * d0 - P.key.j * sp * d1, ez = b.z + oz + P.key.i * sp * d1 + P.key.j * sp * d0;
                assert.ok(Math.abs(P.x - ex) < 1e-6 && Math.abs(P.z - ez) < 1e-6 && P.axis[0] === d0 && P.axis[1] === d1, `${w} at (${P.x}, ${P.z}) of ${name(pc)}, the reference's (${ex}, ${ez})`);
                assert.ok(P.y === floorTop && P.half[2] === (ceilUnder - floorTop) / 2 && P.half[0] === HR.pillars.half && P.half[1] === HR.pillars.half, `${w} from ${P.y} m by ${2 * P.half[2]} m, not from its floor's top ${floorTop} m to its ceiling's underside ${ceilUnder} m`);
                assert.ok(P.style === HR.pillars.style && P.seed === refHash('YPSD', 0, b.key.district, P.key.i, b.key.n, b.key.l, P.key.j), `${w}: its style or seed`);
                n.pillars++;
            }
            // its lots: in the stack where it bears the roof (or, open-topped, below the top deck), their bases cut by its hall
            const top = plane(r, stack.hi), end = roof ? top - t : top, inStack = roof ? ref.roofed : b.y < top;
            for (const { l } of e.lots) {
                const m = mass.get(lotKey(l.key)), mine = e.boxes.filter(x => lotKey(x.key) === lotKey(l.key)).sort((p, q) => p.key.part - q.key.part), lw = `${what}: lot ${lotKey(l.key)}`;
                const massing = mine.filter(x => x.key.part < BASE), bases = mine.filter(x => x.key.part >= BASE);
                if (m.parts.length === 0) { assert.equal(mine.length, 0, `${lw} builds nothing, yet has ${mine.length} boxes`); continue; }
                if (!inStack) {
                    assert.ok(bases.length === 0 && massing.length === m.parts.length && massing[0].y === l.y, `${lw}: out of the stack, not slice 2's building on its terrace`);
                    n['lots out of the stack']++;
                    continue;
                }
                assert.equal(massing.length, roof ? 0 : m.parts.length, `${lw}: ${massing.length} parts of massing${roof ? ' under the roof' : ''}`);
                if (!roof) assert.equal(massing[0].y, top, `${lw}: its massing stands at ${massing[0].y} m, not on the top deck ${top} m`);
                const sunk = sunkOf(r, l.y), spans = [];
                if (!ref.hall) spans.push([BASE, sunk, end]);
                else {
                    if (ref.hall.a >= stack.lo) spans.push([BASE, sunk, plane(r, ref.hall.a) - t]);
                    if (plane(r, ref.hall.b) < end) spans.push([BASE + 1, plane(r, ref.hall.b), end]);
                }
                assert.deepEqual(bases.map(x => [x.key.part, x.y, x.y + 2 * x.half[2]]), spans, `${lw}: its bases (part, from, to), the reference's for ${ref.why}`);
                if (ref.hall) { if (ref.hall.a >= stack.lo) n['part 128s cut']++; if (spans.some(s => s[0] === BASE + 1)) n['part 129s']++; }
                if (roof) n['lots under a roof']++;
            }
            // wells: no slab over the block less g/2 but its own block slabs
            const F = { x: b.x, z: b.z, d: b.axis, h: [b.half[0] - g / 2, b.half[1] - g / 2] };
            for (const { c: sc, y } of slabs) {
                if (y.key.block && blockKey(y.key.district, y.key.block.n, y.key.block.l) === bk) continue;
                const R = rectOf(y, Number(sc.x - c.x) * L, Number(sc.z - c.z) * L);
                if (Math.abs(R.x - F.x) > reachOf(R) + reachOf(F) || Math.abs(R.z - F.z) > reachOf(R) + reachOf(F)) continue;
                assert.ok(!overlap(R, F, EPS), `${what}: slab ${slabKey(y.key)} lies over the block`);
                n.wells++;
            }
            // under a roof the top deck closes the canyons: a cross street's slab beside a roofed block spans the block alone
            if (got.has('roof')) {
                const R = got.get('roof').y;
                for (const { c: sc, y } of slabs) {
                    const s = y.key.street;
                    if (!s || s.axis !== 1 || y.key.deck !== stack.hi || ks(y.key.district) !== ks(b.key.district) || s.segment !== b.key.n || (s.line !== b.key.l && s.line !== b.key.l + b.rows)) continue;
                    const [u] = local({ x: b.x, z: b.z, d: b.axis }, y.x + Number(sc.x - c.x) * L, y.z + Number(sc.z - c.z) * L);
                    assert.ok(Math.abs(u) < 1e-6 && Math.abs(y.half[0] - R.half[0]) < 1e-6, `${what}: slab ${slabKey(y.key)} on the roofed top deck spans ${2 * y.half[0]} m about u = ${u}, past the block's ${2 * R.half[0]} m: a bridge`);
                    n['top-deck cross slabs']++;
                }
            }
        }
        console.log(`        YH10: ${fx.name}: ${Object.entries(n).map(([k, v]) => `${v} ${k}`).join(', ')}`);
        for (const [k, v] of Object.entries(n)) total[k] = (total[k] ?? 0) + v;
    }
    console.log(`        YH10: in all: ${Object.entries(total).map(([k, v]) => `${v} ${k}`).join(', ')}`);
    for (const [k, least] of Object.entries(YH10_LEAST)) assert.ok((total[k] ?? 0) >= least, `YH10's checks are thin: ${total[k] ?? 0} ${k}, fewer than ${least}`);
});

// ---------------------------------------------------------------------------------------------------------------
// YH11

test('YH11: refusals by name, before any work: format, lattice, rules, Y2\'s halls and roof, the stack\'s range; caps.boxes counts slabs and pillars, a hall\'s pillars before they are made; caps before any height', () => {
    const base = D.decksRecipe(), [g0, g1] = base.grids, m0 = D.MASSING[0], [h0, h1] = D.HALLS;
    const decks = (over, i = 0) => ({ grids: base.grids.map((g, k) => k === i ? { ...g, decks: { ...g.decks, ...over } } : g) });
    const lattice = over => ({ decks: { ...D.DECK_LATTICE, ...over } });
    const bad = [
        [{ format: 2 }, /format 2 has no grids\[0\]\.decks: decks are format 3's; set format 3/],
        [{ format: 2, grids: D.lotsRecipe().grids }, /format 2 has no decks: decks are format 3's/],
        [{ format: 2, grids: D.lotsRecipe().grids, decks: undefined }, /format 2 has no depth/],
        [lattice({ datum: 0.3 }), /decks\.datum 0\.3 is not a multiple of 2\^-6 m within ±2\^17 m/],
        [lattice({ datum: 131072 }), /decks\.datum 131072/],
        [lattice({ pitch: 0 }), /decks\.pitch 0 is not a whole number of storeys/],
        [lattice({ pitch: 1.5 }), /decks\.pitch 1\.5/],
        [lattice({ slab: 0 }), /decks\.slab 0 is not a multiple of 2\^-6 m above 0/],
        [lattice({ slab: 0.3 }), /decks\.slab 0\.3/],
        [lattice({ slab: 10.5 }), /decks\.slab 10\.5 m is not thinner than a deck's height, pitch·storey = 10\.5 m/],
        [lattice({ clearance: 0 }), /decks\.clearance 0/],
        [lattice({ style: 256 }), /decks\.style 256 is not a u8/],
        [{ depth: '' }, /depth names no field/],
        [{ decks: undefined }, /grids\[0\] has decks, but the recipe has no decks lattice/],
        [{ depth: undefined }, /grids\[0\] has decks, but the recipe names no depth field/],
        [{ grids: [{ ...D.districtRecipe().grids[0], decks: { count: [1, 2] } }, g1] }, /grids\[0\] has decks but no lots/],
        [decks({ count: [0, 3] }), /grids\[0\]\.decks\.count is not decks \[lo, hi\]/],
        [decks({ count: [3, 2] }), /grids\[0\]\.decks\.count/],
        [decks({ count: [1, 401] }), /grids\[0\]\.decks\.count/],
        [decks({ count: [1.5, 2] }, 1), /grids\[1\]\.decks\.count/],
        [decks({ canyons: { share: 2, kept: [0, 1] } }), /grids\[0\]\.decks\.canyons\.share 2 is not in \[0, 1\]/],
        [decks({ canyons: { kept: [-1, 2] } }), /grids\[0\]\.decks\.canyons\.kept is not decks/],
        [{ grids: [{ ...g0, gv: 24 }, g1] }, /grids\[0\]: a decked grid's lines can come closer than their widths plus the lots' gap plus 1 m/],
        [{ massing: [{ ...m0, tower: { ...m0.tower, storeys: [6, 400], every: 3 } }, ...D.MASSING.slice(1)] }, /massing\[0\], named by decked grids\[0\], makes parts up to 135/],
        // Y2: the roof is format 3's, and a boolean; each grid's halls
        [{ format: 2, grids: D.lotsRecipe().grids, decks: undefined, depth: undefined, roof: true }, /format 2 has no roof: decks are format 3's; set format 3/],
        [{ roof: 1 }, /roof 1 is not a boolean/],
        [{ roof: 'yes' }, /roof yes is not a boolean/],
        [decks({ halls: 3 }), /grids\[0\]\.decks\.halls is not a hall rule/],
        [decks({ halls: { ...h0, share: 1.5 } }), /grids\[0\]\.decks\.halls\.share 1\.5 is not in \[0, 1\]/],
        [decks({ halls: { ...h0, share: undefined } }), /grids\[0\]\.decks\.halls\.share undefined/],
        [decks({ halls: { ...h0, levels: [0, 2] } }), /grids\[0\]\.decks\.halls\.levels is not decks \[lo, hi\], whole numbers with 1 ≤ lo ≤ hi ≤ 10, the count's hi/],
        [decks({ halls: { ...h0, levels: [2, 11] } }), /grids\[0\]\.decks\.halls\.levels is not decks .* ≤ 10, the count's hi/],
        [decks({ halls: { ...h1, levels: [3, 2] } }, 1), /grids\[1\]\.decks\.halls\.levels is not decks .* ≤ 6, the count's hi/],
        [decks({ halls: { ...h1, levels: [1.5, 2] } }, 1), /grids\[1\]\.decks\.halls\.levels/],
        [decks({ halls: { ...h0, pillars: 7 } }), /grids\[0\]\.decks\.halls\.pillars is not a pillar rule/],
        [decks({ halls: { ...h0, pillars: { ...h0.pillars, half: 0 } } }), /grids\[0\]\.decks\.halls\.pillars\.half 0 is not metres > 0/],
        [decks({ halls: { ...h0, pillars: { ...h0.pillars, spacing: 1.5 } } }), /grids\[0\]\.decks\.halls\.pillars\.spacing 1\.5 is not wider than a pillar, 2·half = 1\.5 m; neighbouring pillars would meet/],
        [decks({ halls: { ...h0, pillars: { ...h0.pillars, spacing: NaN } } }), /pillars\.spacing NaN/],
        [decks({ halls: { ...h0, pillars: { ...h0.pillars, style: 256 } } }), /grids\[0\]\.decks\.halls\.pillars\.style 256 is not a u8/],
    ];
    for (const [over, re] of bad) assert.throws(() => D.makeDistricts(city, D.decksRecipe(over)), re, JSON.stringify(over));
    // Y2's rules accepted: halls in both grids, a roof
    D.makeDistricts(city, D.roofedRecipe());
    D.makeDistricts(city, D.decksRecipe({ roof: false }));
    assert.throws(() => D.makeDistricts(city, D.decksRecipe({ depth: 'deep' })), /depth reads field 'deep'/);
    // the stack's range: decks beyond ±2^17 m are refused, naming the district
    const tall = D.makeDistricts(city, D.decksRecipe({ decks: { ...D.DECK_LATTICE, pitch: 400 }, grids: base.grids.map(g => ({ ...g, decks: { count: [100, 100] } })) }));
    assert.throws(() => tall.cell({ x: 0n, z: 0n }), /district \(-?\d+, -?\d+\)'s stack, decks -?\d+–-?\d+ from .* passes ±2\^17 m/);
    // caps.boxes against a column's boxes and slabs together
    const probe = D.makeDistricts(city, base).cell({ x: 0n, z: 0n }), nb = probe.boxes.length, ns = probe.slabs.length;
    assert.ok(ns > 0);
    assert.throws(() => D.makeDistricts(city, D.decksRecipe({ caps: { boxes: nb + 1 } })).cell({ x: 0n, z: 0n }), new RegExp(`owns ${nb} boxes and ${ns} slabs, above caps\\.boxes ${nb + 1}; raise it, or thin the massing or the decks`));
    D.makeDistricts(city, D.decksRecipe({ caps: { boxes: nb + ns } })).cell({ x: 0n, z: 0n });
    // Y2: caps.boxes against a column's boxes, slabs and pillars together; a hall's pillars against it before they are made
    const held = D.makeDistricts(city, D.hallsRecipe()).cell({ x: 0n, z: 0n }), hb = held.boxes.length, hs = held.slabs.length, hp = held.pillars.length;
    assert.ok(hp > 0 && held.slabs.some(y => y.key.block), 'column (0, 0) holds no hall: the checks below test nothing');
    const per = new Map();
    for (const q of held.pillars) { const k = blockKey(q.key.district, q.key.n, q.key.l); per.set(k, (per.get(k) ?? 0) + 1); }
    const most = Math.max(...per.values());
    assert.throws(() => D.makeDistricts(city, D.hallsRecipe({ caps: { boxes: hb + hs + hp - 1 } })).cell({ x: 0n, z: 0n }), new RegExp(`owns ${hb} boxes and ${hs} slabs and ${hp} pillars, above caps\\.boxes ${hb + hs + hp - 1}; raise it, or thin the massing or the decks`));
    D.makeDistricts(city, D.hallsRecipe({ caps: { boxes: hb + hs + hp } })).cell({ x: 0n, z: 0n });
    assert.throws(() => D.makeDistricts(city, D.hallsRecipe({ caps: { boxes: 2 } })).cell({ x: 0n, z: 0n }), /DistrictLayout: the hall of block \(-?\d+, -?\d+\) -?\d+ -?\d+ has \d+ pillars, above caps\.boxes 2; widen its grid's pillars' spacing, or raise the cap/);
    assert.ok(most > 2, `the most pillars a hall of column (0, 0) holds is ${most}: the hall's cap is untested`);
    // caps before any height: a stack asked for, or a column, with too few streets allowed
    const k = { i: 0n, j: 0n }, narrow = D.makeDistricts(city, D.decksRecipe({ caps: { streets: 10 } }));
    assert.ok(D.makeDistricts(city, base).stack(k), 'district (0, 0) has no stack: the check below tests nothing');
    assert.throws(() => narrow.stack(k), /caps\.streets 10/);
    assert.equal(narrow.stats.heights, 0, 'the stack read a height before the caps');
    assert.throws(() => narrow.cell({ x: 0n, z: 0n }), /caps\.streets 10/);
    assert.equal(narrow.stats.heights, 0, 'the column read a height before the caps');
});

// ---------------------------------------------------------------------------------------------------------------
// YH12

test('YH12: edits stay local: the depth at a district\'s site changes its slabs and buildings alone; a game\'s choice for one district changes no column beyond the reach', () => {
    const key = { i: 0n, j: 0n }, plain = D.makeDistricts(city, D.decksRecipe({ depth: 'deep' }), D.GROUND, { fields: { deep: () => 0.05 } });
    const d = plain.district(key), site = { x: d.anchor.x + BigInt(Math.floor(d.x / L)), z: d.anchor.z + BigInt(Math.floor(d.z / L)) };
    const edited = D.makeDistricts(city, D.decksRecipe({ depth: 'deep' }), D.GROUND, { fields: { deep: c => (c.x === site.x && c.z === site.z ? 0.999 : 0.05) } });
    assert.notDeepEqual(edited.stack(key), plain.stack(key), 'the edit changed no stack');
    const own = l => ['Y', 'X', 'P'].some(h => l.startsWith(`${h} ${key.i}:${key.j} `));
    const lines = (lay, c, keep) => D.columnText(lay, c).split('\n').filter(keep).join('\n');
    let changed = 0;
    for (const c of columns(-2, 3, -2, 3)) {
        assert.equal(lines(edited, c, l => !own(l) && !l.startsWith('C ')), lines(plain, c, l => !own(l) && !l.startsWith('C ')), `column ${name(c)}: the edit changed another district's records`);
        if (lines(edited, c, own) !== lines(plain, c, own)) changed++;
    }
    assert.ok(changed >= 2, `the edit changed district (0, 0)'s slabs and buildings in ${changed} columns`);
    const far = Math.ceil(plain.reach / L) + 1;
    for (const [dx, dz] of [[far + 1, 0], [-far, -far], [0, far + 1]]) {
        const c = { x: BigInt(dx), z: BigInt(dz) };
        assert.equal(hashOf(edited, c), hashOf(plain, c), `column ${name(c)}`);
    }
    // a game's choice for one district: its decks go with it, and nothing beyond the reach moves
    const decks = D.makeDistricts(city, D.decksRecipe()), built = decks.district(key).built;
    const chosen = D.makeDistricts(city, D.decksRecipe(), D.GROUND, { choices: k => k.i === 0n && k.j === 0n ? { built: !built, grid: 0 } : undefined });
    assert.notEqual(hashOf(chosen, { x: 0n, z: 0n }), hashOf(decks, { x: 0n, z: 0n }), 'the choice changed nothing');
    for (const [dx, dz] of [[far + 1, 0], [-far, -far], [0, far + 1]]) {
        const c = { x: BigInt(dx), z: BigInt(dz) };
        assert.equal(hashOf(chosen, c), hashOf(decks, c), `column ${name(c)}`);
    }
    console.log(`        YH12: the depth edit at column ${name(site)} moved district (0, 0)'s stack from ${JSON.stringify(plain.stack(key))} to ${JSON.stringify(edited.stack(key))}, changing its records in ${changed} columns and no other's; beyond ${far} columns nothing moved`);
});
