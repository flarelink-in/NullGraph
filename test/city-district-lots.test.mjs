// null-graph/city's district layout, G2 (docs/city-district-design.md §6.10, §9): lots, buildings as boxes and terraces.
// DH6 the ground under every footprint is its terrace bit for bit, in f32 tiles and support; DH7 every gate on its street's
// edge and every street joined to the arterials; DH8 bounds from the recipe alone hold every box, terrace and the joined
// ground; DH13 the two fixtures through one adapter, the declarations naming no game; DH15 lots and massing against a slow
// reference from the gate's rows, with a MurmurHash3 of its own. DH1, DH3–DH5, DH11 and DH12's G2 parts are in
// test/city-district.test.mjs. Each was seen failing first (test/city-district-mutants.mjs).
//
//   node --test test/city-district-lots.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as city from '../dist/city.js';
import * as T from '../dist/terrain.js';
import * as D from './fixtures/district-fixtures.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const L = 1024, SEED = D.SEED_D;
const name = c => `${c.x},${c.z}`;
const ks = k => `${k.i},${k.j}`;
const lotKey = k => `${ks(k.district)}|${k.n}|${k.l}|${k.side}|${k.s}`;
const streetKey = k => `${ks(k.district)}|${k.axis}|${k.line}|${k.segment}`;
const gapOf = (lay, recipe, t) => recipe.grids[lay.district(t.key.district).grid].lots.gap;
const columns = (x0, x1, z0, z1) => { const o = []; for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) o.push({ x: BigInt(x), z: BigInt(z) }); return o; };
const rng = seed => { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; };

/** A lot's footprint, its rectangle inset by half the gap, as four corners in its owner's frame. */
function footprint(t, gap) {
    const hu = t.half[0] - gap / 2, hv = t.half[1] - gap / 2, [dx, dz] = t.axis, ex = -dz, ez = dx;
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, c]) => [t.x + a * hu * dx + c * hv * ex, t.z + a * hu * dz + c * hv * ez]);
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

// ---------------------------------------------------------------------------------------------------------------
// DH6

test('DH6: the terrain over the joined stamps: every finest sample touching a footprint, and support there and at 20 points in it, is its terrace\'s y bit for bit', () => {
    // the hills' lots, where cut lots stand on terraces of their own; the hill town's, stepping down the slopes; the
    // hills at the end of i64. Each in the quadrant (or smaller window) of its column holding the most cut lots.
    const fixtures = [
        { name: 'hills', recipe: D.lotsRecipe(), ground: D.GROUND, column: { x: -1n, z: -1n }, window: 512 },
        { name: 'hill town', recipe: D.hillTownRecipe(), ground: D.GROUND, column: { x: 1n, z: 0n }, window: 512 },
        { name: 'hills at the end of i64', recipe: D.lotsRecipe(), ground: D.GROUND, column: D.LOTS_COLUMNS[11], window: 256 },
    ];
    for (const fx of fixtures) {
        const lay = D.makeDistricts(city, fx.recipe, fx.ground), r = fx.ground.recipe;
        const joined = c => [...fx.ground.stamps(c), ...lay.stamps(c)];
        const N = r.tileQuads, K = r.finestLevel, n = 1 << K, s = L / n / N, Q = n * N, count = N + 3;
        const tiles = new Map();
        const tileOf = key => {
            const id = `${key.column.x},${key.column.z},${key.level},${key.i},${key.j}`;
            let t = tiles.get(id);
            if (!t) { t = T.makeTile(r, SEED, joined, key); tiles.set(id, t); }
            return t;
        };
        const S = new T.TerrainSurface(r, SEED, joined, { cachedTiles: 65536, maxNewTiles: Infinity, tiles: key => (key.level === K ? tileOf(key) : undefined) }), hit = T.surfaceHit();
        const sample = (col, a, b) => {
            const fa = Math.floor(a / Q), fb = Math.floor(b / Q), A = a - fa * Q, B = b - fb * Q, i = Math.floor(A / N), j = Math.floor(B / N);
            const t = tileOf({ column: { x: col.x + BigInt(fa), z: col.z + BigInt(fb) }, level: K, i, j });
            return t.heights[(B - j * N + 1) * count + (A - i * N + 1)];
        };
        const support = (col, x, z, y) => {
            const fa = Math.floor(x / L), fb = Math.floor(z / L), cy = Math.floor(y / L);
            S.support({ cell: { x: col.x + BigInt(fa), y: BigInt(cy), z: col.z + BigInt(fb) }, x: x - fa * L, y: y - cy * L, z: z - fb * L }, 1, 1, hit);
            return hit.hit ? hit.y + cy * L : NaN;
        };
        const c = fx.column, cell = lay.cell(c), built = new Set(cell.boxes.map(x => lotKey(x.key)));
        // the window: of the column's quadrants (or 256 m squares), the one holding the most cut lots with buildings
        let best = [0, 0], most = -1;
        for (let wz = 0; wz < L; wz += fx.window) for (let wx = 0; wx < L; wx += fx.window) {
            const k = cell.lots.filter(t => !t.whole && built.has(lotKey(t.key)) && t.x >= wx && t.x < wx + fx.window && t.z >= wz && t.z < wz + fx.window).length;
            if (k > most) { most = k; best = [wx, wz]; }
        }
        const U = rng(0x9e3779b9);
        let footprints = 0, cutPrints = 0, samples = 0, points = 0;
        for (const t of cell.lots) {
            if (!built.has(lotKey(t.key)) || t.x < best[0] || t.x >= best[0] + fx.window || t.z < best[1] || t.z >= best[1] + fx.window) continue;
            const y = t.y, fp = footprint(t, gapOf(lay, fx.recipe, t)), what = `${fx.name}: lot ${lotKey(t.key)}`;
            assert.equal(Math.fround(y), y, `${what}'s terrace ${y} is not an f32`);
            const xs = fp.map(p => p[0]), zs = fp.map(p => p[1]);
            for (let a = Math.floor(Math.min(...xs) / s) - 1; a <= Math.floor(Math.max(...xs) / s) + 1; a++) {
                for (let b = Math.floor(Math.min(...zs) / s) - 1; b <= Math.floor(Math.max(...zs) / s) + 1; b++) {
                    const quad = [[a * s, b * s], [(a + 1) * s, b * s], [(a + 1) * s, (b + 1) * s], [a * s, (b + 1) * s]];
                    if (apart(quad, fp, 1e-9)) continue;                   // a triangle with a point under the footprint
                    for (const [da, db] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
                        const h = sample(c, a + da, b + db);
                        assert.ok(Object.is(h, y), `${what}: the f32 sample at (${(a + da) * s}, ${(b + db) * s}) of ${name(c)} is ${h}, not its terrace's ${y}`);
                        samples++;
                    }
                    if ((a & 1) === 0 && (b & 1) === 0) {
                        const v = support(c, a * s, b * s, y);
                        assert.ok(Object.is(v, y), `${what}: support at sample (${a * s}, ${b * s}) gives ${v}, not ${y}`);
                    }
                }
            }
            const [dx, dz] = t.axis, hu = t.half[0] - gapOf(lay, fx.recipe, t) / 2, hv = t.half[1] - gapOf(lay, fx.recipe, t) / 2;
            for (let k = 0; k < 20; k++) {
                const u = (2 * U() - 1) * hu, v = (2 * U() - 1) * hv, x = t.x + u * dx - v * dz, z = t.z + u * dz + v * dx;
                const h = support(c, x, z, y);
                assert.ok(Object.is(h, y), `${what}: support at (${x}, ${z}) in its footprint gives ${h}, not ${y}`);
                points++;
            }
            footprints++; if (!t.whole) cutPrints++;
        }
        console.log(`        DH6: ${fx.name}: ${footprints} footprints (${cutPrints} on cut lots' own terraces) in ${fx.window} m about (${best}) of ${name(c)}; ${samples} f32 samples, ${points} support points; ${tiles.size} finest tiles`);
        assert.ok(footprints > 40 && cutPrints > 3, `${fx.name}: too few footprints`);
    }
});

// ---------------------------------------------------------------------------------------------------------------
// DH7

/** Every street of the columns given, in its owner's frame, by key; and each district's streets in its anchor's frame. */
function streetsOf(lay, cols) {
    const byKey = new Map(), byDistrict = new Map();
    for (const c of cols) {
        for (const s of lay.cell(c).streets) {
            byKey.set(streetKey(s.key), { s, owner: c });
            const d = lay.district(s.key.district), ox = Number(c.x - d.anchor.x) * L, oz = Number(c.z - d.anchor.z) * L;
            // the anchor's frame is where the district made its streets: owner + offset gives those bits back exactly
            const P = s.points, e = [[P[0] + ox, P[2] + oz], [P[3] + ox, P[5] + oz]];
            const k = ks(s.key.district);
            if (!byDistrict.has(k)) byDistrict.set(k, []);
            byDistrict.get(k).push({ key: s.key, ends: e });
        }
    }
    return { byKey, byDistrict };
}

test('DH7: reachable: every lot\'s gate on its street\'s edge, inside the street\'s kept stretch; every street joined to the arterials through its crossings', () => {
    const fixtures = [
        { name: 'hills', recipe: D.lotsRecipe(), ground: D.GROUND, sweep: [-2, 3, -2, 3], inner: [0, 1, 0, 1] },
        { name: 'towers', recipe: D.towersRecipe(), ground: D.FLAT, sweep: [-2, 3, -2, 3], inner: [0, 1, 0, 1] },
        { name: 'hill town', recipe: D.hillTownRecipe(), ground: D.GROUND, sweep: [-2, 2, -2, 2], inner: [-1, 1, -1, 1] },
    ];
    for (const fx of fixtures) {
        const lay = D.makeDistricts(city, fx.recipe, fx.ground), all = columns(...fx.sweep), { byKey, byDistrict } = streetsOf(lay, all);
        // gates: each lot of the inner columns fronts a street that exists, its gate on that street's edge, within its span
        let gates = 0;
        for (const c of columns(...fx.inner)) {
            for (const t of lay.cell(c).lots) {
                const what = `${fx.name}: lot ${lotKey(t.key)} of ${name(c)}`, rec = byKey.get(streetKey(t.street));
                assert.ok(rec, `${what} fronts street ${streetKey(t.street)}, which is none`);
                const ox = Number(rec.owner.x - c.x) * L, oz = Number(rec.owner.z - c.z) * L, P = rec.s.points;
                const ax = P[0] + ox, az = P[2] + oz, bx = P[3] + ox, bz = P[5] + oz, dx = bx - ax, dz = bz - az, len = Math.sqrt(dx * dx + dz * dz);
                const [gx, gz] = t.gate, off = Math.abs((gx - ax) * dz - (gz - az) * dx) / len, along = ((gx - ax) * dx + (gz - az) * dz) / (len * len);
                assert.ok(Math.abs(off - rec.s.width / 2) < 1e-6, `${what}: its gate lies ${off} m from its street's line, not half its width, ${rec.s.width / 2} m`);
                assert.ok(along >= -1e-9 && along <= 1 + 1e-9, `${what}: its gate lies beyond its street's kept stretch (${along})`);
                // the gate is its front's middle: its faces, toward its street
                const [ux, uz] = t.axis, f = t.faces, sign = f % 2 === 0 ? -1 : 1, h = f < 2 ? t.half[0] : t.half[1];
                const fx_ = f < 2 ? ux : -uz, fz_ = f < 2 ? uz : ux;
                assert.ok(Math.abs(t.x + sign * h * fx_ - gx) < 1e-6 && Math.abs(t.z + sign * h * fz_ - gz) < 1e-6, `${what}: its gate is not its front's middle`);
                gates++;
            }
        }
        // connectivity: within each built district whose cell lies inside the sweep, the streets through their shared
        // crossings, and each street's end clipped at the shrunk border (W/2 from an edge's line) joined to the arterial
        const W = fx.recipe.arterial.width, x0 = fx.sweep[0] * L, x1 = (fx.sweep[1] + 1) * L, z0 = fx.sweep[2] * L, z1 = (fx.sweep[3] + 1) * L;
        let tested = 0, streets = 0, clipped = 0;
        for (const [k, list] of byDistrict) {
            const d = lay.district(list[0].key.district), ax = Number(d.anchor.x) * L, az = Number(d.anchor.z) * L, V = d.vertices, n = V.length / 2;
            let inside = true;
            for (let m = 0; m < n; m++) if (V[2 * m] + ax < x0 || V[2 * m] + ax > x1 || V[2 * m + 1] + az < z0 || V[2 * m + 1] + az > z1) inside = false;
            if (!inside) continue;
            const parent = new Map(), find = a => { while (parent.get(a) !== a) { parent.set(a, parent.get(parent.get(a))); a = parent.get(a); } return a; };
            const node = a => { if (!parent.has(a)) parent.set(a, a); return a; }, join_ = (a, b) => parent.set(find(node(a)), find(node(b)));
            node('arterial');
            for (const { ends } of list) {
                const [p, q] = ends.map(([x, z]) => `${x},${z}`);
                join_(p, q);
                for (const [x, z] of ends) {
                    for (let m = 0; m < n; m++) {
                        const k0 = (m + n - 1) % n, px = V[2 * k0], pz = V[2 * k0 + 1], qx = V[2 * m], qz = V[2 * m + 1], ex = qx - px, ez = qz - pz;
                        const dist = Math.abs((x - px) * ez - (z - pz) * ex) / Math.sqrt(ex * ex + ez * ez);
                        if (Math.abs(dist - W / 2) < 1e-6) { join_(`${x},${z}`, 'arterial'); clipped++; break; }
                    }
                }
            }
            for (const { key, ends } of list) assert.equal(find(`${ends[0][0]},${ends[0][1]}`), find('arterial'), `${fx.name}: district ${k}'s street ${streetKey(key)} is joined to no arterial`);
            tested++; streets += list.length;
        }
        console.log(`        DH7: ${fx.name}: ${gates} gates on their streets; ${tested} whole districts, ${streets} streets joined to the arterials (${clipped} ends at the border)`);
        assert.ok(gates > 1000 && tested >= 1 && streets > 100, `${fx.name}: DH7's checks are thin`);
    }
});

// ---------------------------------------------------------------------------------------------------------------
// DH8

test('DH8: bounds from the recipe alone, no district made and no height read; every box, bed, terrace and the joined ground within them', () => {
    for (const fx of [{ name: 'hills', recipe: D.lotsRecipe(), ground: D.GROUND }, { name: 'towers', recipe: D.towersRecipe(), ground: D.FLAT }]) {
        const lay = D.makeDistricts(city, fx.recipe, fx.ground), r = fx.ground.recipe, cols = columns(-1, 1, -1, 1);
        const B = new Map(cols.map(c => [name(c), lay.bounds(c)]));
        assert.equal(lay.stats.districts, 0, `${fx.name}: bounds made a district`);
        assert.equal(lay.stats.heights, 0, `${fx.name}: bounds read a height`);
        const joined = c => [...fx.ground.stamps(c), ...lay.stamps(c)], halo = L / r.tileQuads, U = rng(0x51ed270b);
        let boxes = 0, beds = 0, terraces = 0, ground = 0, top = -Infinity;
        for (const c of cols) {
            const [lo, hi] = B.get(name(c));
            // every box whose footprint reaches the column grown by its halo, from the 3 × 3 owners about it
            for (let dz = -1n; dz <= 1n; dz++) for (let dx = -1n; dx <= 1n; dx++) {
                const sx = Number(dx) * L, sz = Number(dz) * L;
                for (const x of lay.cell({ x: c.x + dx, z: c.z + dz }).boxes) {
                    const rr = Math.sqrt(x.half[0] ** 2 + x.half[1] ** 2), cx = x.x + sx, cz = x.z + sz;
                    if (cx + rr < -halo || cx - rr > L + halo || cz + rr < -halo || cz - rr > L + halo) continue;
                    assert.ok(x.y >= lo && x.y + 2 * x.half[2] <= hi, `${fx.name}: a box from ${x.y} to ${x.y + 2 * x.half[2]} m reaches ${name(c)}, bounded by [${lo}, ${hi}]`);
                    top = Math.max(top, x.y + 2 * x.half[2]);
                    boxes++;
                }
            }
            for (const st of lay.stamps(c)) {
                if (st.shape.kind === 'rect') { assert.ok(st.amount >= lo && st.amount <= hi, `${fx.name}: terrace ${st.id} at ${st.amount} reaches ${name(c)}, bounded by [${lo}, ${hi}]`); terraces++; }
                else for (const p of st.shape.points) { assert.ok(p.y >= lo && p.y <= hi, `${fx.name}: bed ${st.id} at ${p.y} reaches ${name(c)}, bounded by [${lo}, ${hi}]`); beds++; }
            }
            for (let k = 0; k < 40; k++) {
                const h = T.sampleHeight(r, SEED, joined, c, U() * L, U() * L);
                assert.ok(h >= lo && h <= hi, `${fx.name}: the joined ground at ${h} m in ${name(c)}, bounded by [${lo}, ${hi}]`);
                ground++;
            }
        }
        console.log(`        DH8: ${fx.name}: ${boxes} boxes (the tallest to ${top.toFixed(2)} m), ${terraces} terraces, ${beds} bed points and ${ground} ground points within their columns' bounds`);
        assert.ok(boxes > 1000 && terraces > 100 && beds > 100, `${fx.name}: DH8's checks are thin`);
    }
});

// ---------------------------------------------------------------------------------------------------------------
// DH13

/** One adapter, as a game would write it: each box a cuboid in its owner's frame with a style, each terrace a pad. */
function adapt(lay, cols) {
    const o = { blocks: 0, open: 0, lots: 0, corners: 0, cut: 0, boxes: 0, sections: 0, crowns: 0, pads: 0, heights: new Set(), styles: new Set(), rise: 0, parts: 0 };
    for (const c of cols) {
        const cell = lay.cell(c), y = new Map();
        for (const b of cell.blocks) { o.blocks++; if (b.open) o.open++; }
        for (const t of cell.lots) { o.lots++; if (t.key.side >= 4) o.corners++; if (!t.whole) o.cut++; o.heights.add(t.y); y.set(lotKey(t.key), t.y); }
        for (const x of cell.boxes) {
            o.boxes++; o.styles.add(x.style); o.parts = Math.max(o.parts, x.key.part);
            o.rise = Math.max(o.rise, x.y + 2 * x.half[2] - y.get(lotKey(x.key)));
        }
        o.pads += lay.stamps(c).filter(s => s.shape.kind === 'rect' && s.anchor.x === c.x && s.anchor.z === c.z).length;
    }
    return o;
}

test('DH13: two fixtures through one adapter: the flat grid of towers and the hill town, from the same API; the declarations name no game', () => {
    const towers = adapt(D.makeDistricts(city, D.towersRecipe(), D.FLAT), columns(0, 1, 0, 1));
    const town = adapt(D.makeDistricts(city, D.hillTownRecipe(), D.GROUND), columns(0, 1, 0, 1));
    for (const [n, o] of [['towers', towers], ['hill town', town]]) {
        console.log(`        DH13: ${n}: ${o.blocks} blocks (${o.open} open), ${o.lots} lots (${o.corners} corners, ${o.cut} cut), ${o.boxes} boxes of ${o.styles.size} styles, up to part ${o.parts}, ${o.rise.toFixed(1)} m above a terrace at most; ${o.pads} terraces at ${o.heights.size} heights`);
    }
    // the towers: tall, stepping in, on one level; plazas; both styles
    assert.ok(towers.boxes > 5000 && towers.parts >= 5 && towers.rise > 150 && towers.open > 0 && towers.corners > 100 && towers.styles.size === 2 && towers.heights.size === 1, 'the towers are thin');
    // the hill town: low houses, many terraces at many heights, cut lots at its borders, three styles
    assert.ok(town.lots > 5000 && town.rise <= 4 * 3 && town.parts <= 1 && town.pads > 1000 && town.heights.size > 100 && town.cut > 100 && town.styles.size === 3, 'the hill town is thin');
    // the mechanism names no game: every declaration of the entry, its district folder's too
    for (const dir of [join(root, 'dist', 'extras', 'city'), join(root, 'dist', 'extras', 'city', 'district')]) {
        for (const f of readdirSync(dir).filter(f => f.endsWith('.d.ts'))) {
            const m = readFileSync(join(dir, f), 'utf8').match(/nekobin|axion|wexy|metaforge|feral|orion|tessel/i);
            assert.ok(!m, `${f} names '${m?.[0]}': the mechanism names no game`);
        }
    }
});

// ---------------------------------------------------------------------------------------------------------------
// DH15

// MurmurHash3_x86_32 from its definition, over bytes, with BigInt products: DH15's own, apart from the layout's
const M32 = 0xffffffffn;
const mul = (a, b) => Number((BigInt(a >>> 0) * BigInt(b >>> 0)) & M32);
const rotl = (x, r) => ((x << r) | (x >>> (32 - r))) >>> 0;
function murmur3(bytes, seed) {
    let h = seed >>> 0;
    const blocks = bytes.length >> 2;
    for (let i = 0; i < blocks; i++) {
        let k = (bytes[4 * i] | (bytes[4 * i + 1] << 8) | (bytes[4 * i + 2] << 16) | (bytes[4 * i + 3] << 24)) >>> 0;
        k = mul(rotl(mul(k, 0xcc9e2d51), 15), 0x1b873593);
        h = (mul(rotl((h ^ k) >>> 0, 13), 5) + 0xe6546b64) >>> 0;
    }
    let k = 0;
    const tail = bytes.length & 3, o = 4 * blocks;
    if (tail >= 3) k ^= bytes[o + 2] << 16;
    if (tail >= 2) k ^= bytes[o + 1] << 8;
    if (tail >= 1) { k ^= bytes[o]; h = (h ^ mul(rotl(mul(k >>> 0, 0xcc9e2d51), 15), 0x1b873593)) >>> 0; }
    h = (h ^ bytes.length) >>> 0;
    h = mul((h ^ (h >>> 16)) >>> 0, 0x85ebca6b);
    h = mul((h ^ (h >>> 13)) >>> 0, 0xc2b2ae35);
    return (h ^ (h >>> 16)) >>> 0;
}
const NONE = 0xffffffff;
const u32 = v => Number(BigInt.asUintN(32, BigInt(v)));
const tagWord = s => ((s.charCodeAt(0) << 24) | (s.charCodeAt(1) << 16) | (s.charCodeAt(2) << 8) | s.charCodeAt(3)) >>> 0;
/** §6.10's lot words: [tag, rule, i low, i high, j low, j high, side, n, l, s], each a u32 little-endian. */
function lotHash(tag, rule, district, side, n, l, s) {
    const i = BigInt.asUintN(64, district.i), j = BigInt.asUintN(64, district.j);
    const words = [tagWord(tag), u32(rule), Number(i & M32), Number(i >> 32n), Number(j & M32), Number(j >> 32n), u32(side), u32(n), u32(l), u32(s)];
    const bytes = new Uint8Array(40);
    words.forEach((w, k) => { bytes[4 * k] = w & 255; bytes[4 * k + 1] = (w >>> 8) & 255; bytes[4 * k + 2] = (w >>> 16) & 255; bytes[4 * k + 3] = w >>> 24; });
    return murmur3(bytes, SEED);
}
const unitOf = h => Math.floor(h / 256) / 16777216;
/** 1.3.5's choice by weight: the first index whose running sum of weights is above u times their total. */
function pick(u, list) {
    const total = list.reduce((a, x) => a + x.weight, 0);
    let run = 0, last = -1;
    for (let i = 0; i < list.length; i++) {
        if (!(list[i].weight > 0)) continue;
        run += list[i].weight; last = i;
        if (u * total < run) return i;
    }
    return last;
}

/** §6.10's rows "Open" to "Runs" for a whole block, in the block's own frame (its middle at 0): its lots, or none if open. */
function referenceLots(recipe, lay, b) {
    const k = b.key, gi = lay.district(k.district).grid, G = recipe.grids[gi], LR = G.lots;
    const open = LR.open !== undefined && unitOf(lotHash('LOPN', gi, k.district, NONE, k.n, k.l, NONE)) < LR.open;
    if (open) return { open, lots: [] };
    const U = 2 * b.half[0], V = 2 * b.half[1], Dd = Math.min(LR.depth, U / 2, V / 2), out = [];
    const u0 = -U / 2, u1 = U / 2, v0 = -V / 2, v1 = V / 2;
    const segments = b.rows === 2 ? [k.l, k.l + 1] : [k.l];
    for (let side = 0; side < 4; side++) {
        const len = side < 2 ? V - 2 * Dd : U - 2 * Dd;
        if (!(len >= LR.least)) continue;
        const w = LR.width * (1 + LR.jitter * (unitOf(lotHash('LWID', gi, k.district, side, k.n, k.l, NONE)) - 0.5)), m = Math.max(1, Math.round(len / w));
        const a = side < 2 ? v0 + Dd : u0 + Dd;
        for (let s = 0; s < m; s++) {
            const t0 = a + (len * s) / m, t1 = a + (len * (s + 1)) / m;
            if (side === 0) out.push({ side, s, u: [u0, u0 + Dd], v: [t0, t1], faces: 0, axis: 0, line: k.n, segments });
            else if (side === 1) out.push({ side, s, u: [u1 - Dd, u1], v: [t0, t1], faces: 1, axis: 0, line: k.n + 1, segments });
            else if (side === 2) out.push({ side, s, u: [t0, t1], v: [v0, v0 + Dd], faces: 2, axis: 1, line: k.l, segments: [k.n] });
            else out.push({ side, s, u: [t0, t1], v: [v1 - Dd, v1], faces: 3, axis: 1, line: k.l + b.rows, segments: [k.n] });
        }
    }
    if (LR.corners === 'one') {
        // the street of lower rank; a tie to the line of constant u (Q6)
        const rankU = n => (((n % G.avenue.every) + G.avenue.every) % G.avenue.every === 0 ? (G.avenue.rank ?? 2) : (G.street.rank ?? 3)), rankV = G.street.rank ?? 3;
        for (let side = 4; side < 8; side++) {
            const hiU = side === 5 || side === 7, hiV = side >= 6, u = hiU ? [u1 - Dd, u1] : [u0, u0 + Dd], v = hiV ? [v1 - Dd, v1] : [v0, v0 + Dd];
            const un = hiU ? k.n + 1 : k.n;
            if (rankU(un) <= rankV) out.push({ side, s: 0, u, v, faces: hiU ? 1 : 0, axis: 0, line: un, segments });
            else out.push({ side, s: 0, u, v, faces: hiV ? 3 : 2, axis: 1, line: hiV ? k.l + b.rows : k.l, segments: [k.n] });
        }
    }
    return { open, lots: out };
}

/** §6.10's rows "Density" to "Boxes" for a lot: its rule, style and seed, and its parts with their storeys below. */
function referenceMassing(recipe, lay, t, rho) {
    const k = t.key, gi = lay.district(k.district).grid, LR = recipe.grids[gi].lots;
    const h = (tag, rule) => lotHash(tag, rule, k.district, k.side, k.n, k.l, k.s);
    const ri = LR.massing[pick(unitOf(h('MRUL', gi)), LR.massing)].rule, M = recipe.massing[ri];
    const style = M.styles[pick(unitOf(h('MSTY', ri)), M.styles)].style, seed = h('MSED', ri);
    const storeys = (range, tag) => range[0] + Math.min(range[1] - range[0], Math.floor((range[1] - range[0] + 1) * rho * unitOf(h(tag, ri))));
    const np = storeys(M.podium, 'MPOD');
    const tw = M.tower, ns = tw && unitOf(h('MTWR', ri)) < Math.min(1, tw.share * rho * (k.side >= 4 ? (tw.corner ?? 1) : 1)) ? storeys(tw.storeys, 'MSHF') : 0;
    const fu = t.half[0] - LR.gap / 2, fv = t.half[1] - LR.gap / 2, parts = [];
    let below = 0, last;
    const narrow = (a, b) => 2 * Math.min(a, b) < M.least;
    if (np > 0) {
        if (narrow(fu, fv)) return { rule: ri, style, seed, parts, sections: 0, crowned: false };
        parts.push({ part: 0, hu: fu, hv: fv, n: np, below }); below += np; last = [fu, fv];
    }
    let sections = 0;
    for (let s = 0; s * (tw?.every ?? 1) < ns; s++) {
        const inset = tw.inset + s * tw.setback, hu = fu - inset, hv = fv - inset;
        if (narrow(hu, hv)) break;
        const n = Math.min(tw.every, ns - s * tw.every);
        parts.push({ part: s + 1, hu, hv, n, below }); below += n; last = [hu, hv]; sections++;
    }
    const crowned = M.crown !== undefined && last !== undefined && !narrow(last[0] - M.crown.inset, last[1] - M.crown.inset);
    if (crowned) parts.push({ part: sections + 1, hu: last[0] - M.crown.inset, hv: last[1] - M.crown.inset, n: M.crown.storeys, below });
    return { rule: ri, style, seed, parts, sections, crowned };
}

test('DH15: lots and massing against a slow reference from the gate\'s rows, with a MurmurHash3 of its own', () => {
    const wealth = (c, x, z) => 0.15 + (0.8 * ((x * 3 + z * 5) % 2048)) / 2048;       // x, z in [0, L): [0.15, 0.95)
    const fixtures = [
        { name: 'hills', recipe: D.lotsRecipe({ density: 'wealth' }), ground: D.GROUND, extra: { fields: { wealth } }, rho: (c, t) => Math.max(0, Math.min(wealth(c, t.x, t.z), 1 - 2 ** -24)), towers: 10 },
        { name: 'towers', recipe: D.towersRecipe(), ground: D.FLAT, extra: {}, rho: () => 1, towers: 1000 },
    ];
    for (const fx of fixtures) {
        const lay = D.makeDistricts(city, fx.recipe, fx.ground, fx.extra), recipe = fx.recipe, S = recipe.storey;
        const all = columns(-1, 2, -1, 2), inner = columns(0, 1, 0, 1), { byKey } = streetsOf(lay, all);
        const lots = new Map();
        for (const c of all) for (const t of lay.cell(c).lots) lots.set(lotKey(t.key), { t, owner: c });
        // lots: every whole block of the inner columns, its lots the reference's; one it lacks has its gate off its street
        let blocks = 0, matched = 0, gated = 0, opens = 0;
        for (const c of inner) {
            for (const b of lay.cell(c).blocks) {
                if (!b.whole) continue;
                const ref = referenceLots(recipe, lay, b), what = `${fx.name}: block ${ks(b.key.district)} ${b.key.n} ${b.key.l}`;
                assert.equal(b.open ?? false, ref.open, `${what}: open`);
                if (ref.open) opens++;
                const [dx, dz] = b.axis;
                for (const q of ref.lots) {
                    const key = `${ks(b.key.district)}|${b.key.n}|${b.key.l}|${q.side}|${q.s}`, got = lots.get(key);
                    const uc = (q.u[0] + q.u[1]) / 2, vc = (q.v[0] + q.v[1]) / 2;
                    const gu = q.faces === 0 ? q.u[0] : q.faces === 1 ? q.u[1] : uc, gv = q.faces === 2 ? q.v[0] : q.faces === 3 ? q.v[1] : vc;
                    const gx = b.x + gu * dx - gv * dz, gz = b.z + gu * dz + gv * dx;       // its gate, in the block's owner frame
                    // how far inside its street's kept stretch the gate lies, over the segments it may front (> 0 inside)
                    let within = -Infinity;
                    for (const seg of q.segments) {
                        const rec = byKey.get(`${ks(b.key.district)}|${q.axis}|${q.line}|${seg}`);
                        if (!rec) continue;
                        const ox = Number(rec.owner.x - c.x) * L, oz = Number(rec.owner.z - c.z) * L, P = rec.s.points;
                        const ax = P[0] + ox, az = P[2] + oz, ex = P[3] + ox - ax, ez = P[5] + oz - az, len = Math.sqrt(ex * ex + ez * ez);
                        const along = ((gx - ax) * ex + (gz - az) * ez) / len;
                        within = Math.max(within, Math.min(along, len - along));
                    }
                    if (!got) { assert.ok(within < 1e-6, `${what}: the reference's lot ${q.side} ${q.s} fronts its street ${within} m inside its stretch, yet the layout has none`); gated++; continue; }
                    const { t, owner } = got, ox = Number(owner.x - c.x) * L, oz = Number(owner.z - c.z) * L;
                    const lx = t.x + ox - b.x, lz = t.z + oz - b.z, u = lx * dx + lz * dz, v = -lx * dz + lz * dx;
                    assert.ok(Math.abs(u - uc) < 1e-6 && Math.abs(v - vc) < 1e-6, `${what}: lot ${q.side} ${q.s} at (${u}, ${v}), the reference's (${uc}, ${vc})`);
                    assert.ok(Math.abs(t.half[0] - (q.u[1] - q.u[0]) / 2) < 1e-6 && Math.abs(t.half[1] - (q.v[1] - q.v[0]) / 2) < 1e-6, `${what}: lot ${q.side} ${q.s}'s halves`);
                    assert.ok(t.whole && t.faces === q.faces && t.street.axis === q.axis && t.street.line === q.line && q.segments.includes(t.street.segment), `${what}: lot ${q.side} ${q.s} faces ${t.faces}, street ${streetKey(t.street)}`);
                    assert.ok(within > -1e-6, `${what}: lot ${q.side} ${q.s} kept, its gate ${-within} m off its street's stretch`);
                    matched++;
                }
                const mine = [...lots.values()].filter(({ t }) => ks(t.key.district) === ks(b.key.district) && t.key.n === b.key.n && t.key.l === b.key.l).length;
                assert.equal(mine, ref.lots.length - ref.lots.filter(q => !lots.has(`${ks(b.key.district)}|${b.key.n}|${b.key.l}|${q.side}|${q.s}`)).length, `${what}: a lot the reference has not`);
                blocks++;
            }
        }
        // massing: every lot of the inner columns, its rule, style, seed and boxes the reference's
        let massed = 0, towers = 0, crowns = 0, empty = 0, boxes = 0;
        for (const c of inner) {
            const cell = lay.cell(c), byLot = new Map();
            for (const x of cell.boxes) { const k = lotKey(x.key); if (!byLot.has(k)) byLot.set(k, []); byLot.get(k).push(x); }
            for (const t of cell.lots) {
                const ref = referenceMassing(recipe, lay, t, fx.rho(c, t)), got = byLot.get(lotKey(t.key)) ?? [], what = `${fx.name}: lot ${lotKey(t.key)}`;
                assert.deepEqual([t.rule, t.style, t.seed], [ref.rule, ref.style, ref.seed], `${what}: rule, style and seed`);
                assert.equal(got.length, ref.parts.length, `${what}: ${got.length} boxes, the reference's ${ref.parts.length}`);
                ref.parts.forEach((p, i) => {
                    const x = got[i];
                    assert.equal(x.key.part, p.part, `${what}: part`);
                    assert.ok(x.y === t.y + S * p.below && x.half[2] === (p.n * S) / 2, `${what}: part ${p.part} from ${x.y} by ${2 * x.half[2]} m, the reference's ${p.n} storeys on ${p.below}`);
                    assert.ok(Math.abs(x.half[0] - p.hu) < 1e-6 && Math.abs(x.half[1] - p.hv) < 1e-6, `${what}: part ${p.part}'s halves`);
                    assert.ok(x.x === t.x && x.z === t.z && x.style === ref.style && x.seed === ref.seed, `${what}: part ${p.part}'s place, style or seed`);
                });
                if (ref.sections > 0) towers++;
                if (ref.crowned) crowns++;
                if (ref.parts.length === 0) empty++;
                boxes += got.length; massed++;
            }
        }
        console.log(`        DH15: ${fx.name}: ${blocks} whole blocks (${opens} open), ${matched} lots as the reference's, ${gated} it lays that no street reaches; ${massed} lots massed alike (${towers} with towers, ${crowns} crowned, ${empty} too narrow to build), ${boxes} boxes`);
        assert.ok(blocks > 50 && matched > 1000 && massed > 1000 && boxes > massed && towers > fx.towers && crowns > 100, `${fx.name}: DH15's checks are thin`);
    }
});
