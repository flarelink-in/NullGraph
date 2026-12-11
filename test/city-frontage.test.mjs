// null-graph/city's headless tests for F2's frontage and F3's lanes in it (docs/city-design.md §9): FH5 no overlap over
// 1,000 random fixtures, lanes' beds among them, and the separating axes against clipping; FH6 the ground under every
// kept footprint, bit for bit, under every prop, and along every lane; FH7 gates, approaches and lanes' starts; FH12
// edits stay within the reach; FH13 two unrelated fixtures through one adapter. FH15 is test/city-lanes.test.mjs. FH1–FH4, FH8–FH11, FH14 and FH17 are test/city.test.mjs. Each was seen failing first (Results).
//
//   npm run test:city

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import * as city from '../dist/city.js';
import * as T from '../dist/terrain.js';
import * as F from './fixtures/city-fixtures.mjs';
import * as S from './fixtures/city-shapes.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const COLUMNS = F.columnsOf(F.SITES);
const EPS = 1e-6;
const name = b => `building (${S.keyName(b.key.road)}, ${b.key.side === 1 ? 'right' : 'left'}, rule ${b.key.rule}, k ${b.key.k})`;
const piecesOf = fx => fx.lines.flatMap(({ line, resample }) => city.roadFromPolyline(line, resample === undefined ? undefined : { resample }).pieces);
const block = (x0, x1, z0, z1) => { const out = []; for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) out.push({ x, z }); return out; };

/** The kept buildings, props and lanes of some columns, every shape in the frame of `origin`. */
function gather(fx, layout, columns, origin) {
    const B = [], P = [], Ln = [];
    for (const c of columns) {
        const cell = layout.cell(c);
        for (const b of cell.buildings) B.push({ b, owner: c, s: S.shapesOf(fx, b, c, origin) });
        for (const p of cell.props) P.push({ p, x: p.x + Number(c.x - origin.x) * fx.L, z: p.z + Number(c.z - origin.z) * fx.L, r: fx.recipe.props[p.kind].radius });
        for (const l of cell.lanes) Ln.push(S.lanePiece(l));
    }
    return { B, P, Ln };
}

/** The lanes of the columns within one of `columns`: every lane that reaches them, since a lane reaches less than L. */
function lanesAround(layout, columns) {
    const seen = new Set(), out = [];
    for (const c of columns) {
        for (let dz = -1n; dz <= 1n; dz++) {
            for (let dx = -1n; dx <= 1n; dx++) {
                const k = `${c.x + dx},${c.z + dz}`, i64 = v => v >= -(2n ** 63n) && v < 2n ** 63n;
                if (seen.has(k) || !i64(c.x + dx) || !i64(c.z + dz)) continue;
                seen.add(k);
                for (const l of layout.cell({ x: c.x + dx, z: c.z + dz }).lanes) out.push(S.lanePiece(l));
            }
        }
    }
    return out;
}

/** K10 for lanes: no two lanes' beds meet (each reaches W_ℓ/2 from its centreline), and no prop stands on a lane's. */
function lanesApart(fx, Ln, P, origin, tag) {
    const bySeg = [];
    Ln.forEach((l, li) => S.segmentsOf([l], fx.L, origin).forEach(s => bySeg.push({ a: s[0], b: s[1], half: s[2], li })));
    for (let i = 0; i < bySeg.length; i++) {
        for (let j = i + 1; j < bySeg.length; j++) {
            const p = bySeg[i], q = bySeg[j];
            if (p.li === q.li) continue;
            if (Math.min(p.a[0], p.b[0]) > Math.max(q.a[0], q.b[0]) + 30 || Math.min(q.a[0], q.b[0]) > Math.max(p.a[0], p.b[0]) + 30) continue;
            const d = S.segSegDist(p.a, p.b, q.a, q.b);
            assert.ok(d >= p.half + q.half - EPS, `${tag}: ${S.keyName(Ln[p.li].key)} and ${S.keyName(Ln[q.li].key)} come ${d} m apart; their beds reach ${p.half + q.half} m`);
        }
    }
    for (const p of P) {
        for (const s of bySeg) {
            if (Math.abs(p.x - s.a[0]) > 40 && Math.abs(p.x - s.b[0]) > 40) continue;
            const d = S.pointSegDist(p.x, p.z, s.a[0], s.a[1], s.b[0], s.b[1]);
            assert.ok(d >= s.half + p.r - EPS, `${tag}: a prop stands ${d} m from ${S.keyName(Ln[s.li].key)}, on its bed (${s.half} m, radius ${p.r} m)`);
        }
    }
    return bySeg.length;
}

/** K10 by brute force: every pair of kept reaches, every road's width and reserve, props among them. */
function noOverlap(fx, B, P, segs, origin, tag) {
    for (let i = 0; i < B.length; i++) {
        const A = B[i].s;
        for (let j = i + 1; j < B.length; j++) {
            const C = B[j].s;
            if (Math.hypot(A.cx - C.cx, A.cz - C.cz) > 400) continue;
            for (const [pa, na] of [[A.reach, 'O⁺'], [A.path, 'Π']]) {
                for (const [pc, nc] of [[C.reach, 'O⁺'], [C.path, 'Π']]) {
                    const a = S.clipArea(pa, pc);
                    assert.ok(a <= 1e-7, `${tag}: ${name(B[i].b)}'s ${na} overlaps ${name(B[j].b)}'s ${nc} by ${a} m²`);
                }
            }
        }
        for (const [a, b, half, id] of segs) {
            const d = S.segPolyDist(A.reach, a, b);
            assert.ok(d >= half - EPS, `${tag}: ${name(B[i].b)}'s O⁺ comes ${d} m from road ${id}'s centreline, within its half-width ${half} m`);
        }
        for (const r of fx.reserves) {
            for (const [poly, nm] of [[A.reach, 'O⁺'], [A.path, 'Π']]) {
                const c = S.reserveClearance(r, fx.L, origin, poly);
                assert.ok(c >= -EPS, `${tag}: ${name(B[i].b)}'s ${nm} meets reserve ${r.id} (clearance ${c} m)`);
            }
        }
        for (const p of P) {
            if (Math.hypot(A.cx - p.x, A.cz - p.z) > 400) continue;
            for (const [poly, nm] of [[A.reach, 'O⁺'], [A.path, 'Π']]) {
                const d = S.pointPolyDist(poly, p.x, p.z);
                assert.ok(d >= p.r - EPS, `${tag}: prop (rule ${p.p.key.rule}, k ${p.p.key.k}) stands ${d} m from ${name(B[i].b)}'s ${nm}, within its radius ${p.r} m`);
            }
        }
    }
    const sorted = P.slice().sort((a, b) => a.x - b.x);
    for (let i = 0; i < sorted.length; i++) {
        for (let j = i + 1; j < sorted.length && sorted[j].x - sorted[i].x < 2; j++) {
            const d = Math.hypot(sorted[i].x - sorted[j].x, sorted[i].z - sorted[j].z);
            assert.ok(d >= sorted[i].r + sorted[j].r - EPS, `${tag}: two props ${d} m apart, within their radii`);
        }
    }
}

/** The entry's geometry, bundled from source: for the separating axes against clipping. */
async function geometry() {
    const out = await build({ stdin: { contents: `export * from './src/extras/city/geometry.ts';`, resolveDir: root, loader: 'ts' }, bundle: true, write: false, format: 'esm', logLevel: 'silent' });
    return import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
}

// ---------------------------------------------------------------------------------------------------------------
test('FH5: 1,000 random fixtures (crossing roads, sharp bends, road ends, reserves, merged lots): no kept reach overlaps another, a road\'s width or a reserve; the separating axes against clipping', async () => {
    let buildings = 0, props = 0, merged = 0, wide = 0, lanes = 0, onLanes = 0;
    const t0 = performance.now();
    for (let n = 0; n < 1000; n++) {
        let fx = S.randomFixture(n);
        if (fx.atLeast) fx = withClearance(fx, leastClearance(fx));
        const layout = F.makeLayout(city, fx);
        const { B, P, Ln } = gather(fx, layout, block(-1n, 4n, -1n, 4n), fx.origin);
        noOverlap(fx, B, P, S.segmentsOf([...piecesOf(fx), ...Ln], fx.L, fx.origin), fx.origin, fx.name);
        lanesApart(fx, Ln, P, fx.origin, fx.name);
        buildings += B.length; props += P.length; lanes += Ln.length; onLanes += B.filter(x => x.b.key.road.lane).length;
        const q = fx.recipe.frontage[0].width;
        merged += B.filter(x => x.b.s[1] - x.b.s[0] > 1.5 * q).length;
        wide += fx.recipe.frontage[0].merge > 0 ? 1 : 0;
    }
    const ms = performance.now() - t0;
    // the entry's rectangles against clipping: a separating axis dropped or misprojected disagrees somewhere
    const G = await geometry();
    let s = 0x2545f491, checked = 0;
    const U = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    const R = () => { const a = U() * 2 * Math.PI; return { cx: U() * 20, cz: U() * 20, ax: Math.cos(a), az: Math.sin(a), hx: 0.2 + U() * 6, hz: U() < 0.1 ? 0 : 0.2 + U() * 6 }; };
    const poly = r => S.rectPoly(r.cx, r.cz, r.ax, r.az, r.hx, r.hz);
    for (let i = 0; i < 200000; i++) {
        const A = R(), B = R(), pa = poly(A), pb = poly(B);
        const d = A.hz > 0 && B.hz > 0 ? S.polyPolyDist(pa, pb) : NaN, a = S.clipArea(pa, pb);
        if (a > 1e-9) { assert.equal(G.rectsOverlap(A, B), true, `rectsOverlap misses an overlap of ${a} m²: ${JSON.stringify([A, B])}`); checked++; }
        else if (d > 1e-9) { assert.equal(G.rectsOverlap(A, B), false, `rectsOverlap sees an overlap ${d} m apart: ${JSON.stringify([A, B])}`); checked++; }
        const rho = U() * 3;
        if (A.hz > 0 && B.hz > 0) {
            const dd = S.polyPolyDist(pa, pb);
            if (Math.abs(dd - rho) > 1e-9) assert.equal(G.rectMeetsRect(A, rho, B), dd < rho, `rectMeetsRect at ${dd} m against ρ ${rho}`);
        }
        const p0 = [U() * 20, U() * 20], p1 = [U() * 20, U() * 20];
        if (A.hz > 0) {
            const ds = S.segPolyDist(pa, p0, p1);
            if (Math.abs(ds - rho) > 1e-9 && (ds > 1e-9 || rho > 1e-9)) assert.equal(G.segmentMeetsRect(p0[0], p0[1], p1[0], p1[1], rho, A), ds < rho || (ds === 0 && rho > 0), `segmentMeetsRect at ${ds} m against ρ ${rho}`);
        }
    }
    // the winding fixture's lanes over the hills, a 5 × 5 block a site
    const winding = F.windingFixture([F.SITES[0], F.SITES[5]]), wl = F.makeLayout(city, winding);
    let hillLanes = 0;
    for (const site of [F.SITES[0], F.SITES[5]]) {
        const cols = [];
        for (let dz = -2n; dz <= 1n; dz++) for (let dx = -1n; dx <= 3n; dx++) cols.push({ x: site.x + dx, z: site.z + dz });
        const { B, P, Ln } = gather(winding, wl, cols.filter(c => c.x >= -(2n ** 63n) && c.x < 2n ** 63n && c.z >= -(2n ** 63n) && c.z < 2n ** 63n), site);
        // this site's reserves only: another site's lie 2^62 columns away, past any polygon arithmetic
        noOverlap({ ...winding, reserves: winding.reserves.filter(r => r.anchor.x === site.x && r.anchor.z === site.z) }, B, P, S.segmentsOf([...piecesOf(winding).filter(p => p.anchor.x === site.x && p.anchor.z === site.z), ...Ln], winding.L, site), site, `winding at (${site.x}, ${site.z})`);
        lanesApart(winding, Ln, P, site, 'winding');
        hillLanes += Ln.length;
    }
    console.log(`        FH5: 1,000 fixtures in ${(ms / 1000).toFixed(1)} s: ${buildings} buildings (${merged} on merged lots, ${wide} fixtures merging, ${onLanes} on lanes), ${props} props, ${lanes} lanes; ${hillLanes} lanes over the hills; ${checked} rectangle pairs against clipping`);
    assert.ok(buildings > 10000 && merged > 1000, 'the random fixtures place too few buildings to test anything');
    assert.ok(lanes > 1000 && onLanes > 100 && hillLanes > 10, 'the fixtures walk too few lanes to test anything');
});

/** The least lanes' clearance the recipe check accepts for a fixture's first lane rule, by bisection (F3). */
function leastClearance(fx) {
    const accepts = c => {
        try { city.checkLayoutRecipe(withClearance(fx, c).recipe, fx.groundRecipe); return true; }
        catch (e) { if (/\.clearance/.test(e.message)) return false; throw e; }
    };
    let lo = 0, hi = 64;
    assert.ok(accepts(hi) && !accepts(lo));
    for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (accepts(m)) hi = m; else lo = m; }
    return hi;
}
const withClearance = (fx, c) => ({ ...fx, recipe: { ...fx.recipe, lanes: fx.recipe.lanes.map(l => ({ ...l, clearance: c })) } });

/** The least pad margin the recipe check accepts for a fixture's first frontage rule, by bisection. */
function leastMargin(fx) {
    const accepts = m => {
        const f = { ...fx.recipe.frontage[0], pad: { ...fx.recipe.frontage[0].pad, margin: m } };
        try { city.checkLayoutRecipe({ ...fx.recipe, frontage: [f] }, fx.groundRecipe); return true; }
        catch (e) { if (/pad\.margin/.test(e.message)) return false; throw e; }
    };
    let lo = 0, hi = fx.recipe.frontage[0].pad.margin;     // the fixture's own margin passes; a smaller one meets no other check first
    assert.ok(accepts(hi) && !accepts(lo));
    for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (accepts(m)) hi = m; else lo = m; }
    return hi;
}
const withMargin = (fx, m) => ({ ...fx, name: `${fx.name} at margin ${m}`, recipe: { ...fx.recipe, frontage: fx.recipe.frontage.map(f => ({ ...f, pad: { ...f.pad, margin: m } })) } });

test('FH6: the terrain over the joined stamps: every finest sample under each kept footprint, and support there and at 100 points in it, is the pad\'s y bit for bit; every prop stands on the final ground', () => {
    // the street as given, its pads on the plateau cutting below the game's stamp; the winding fixture at the least
    // margin the recipe check accepts, its houses at every angle
    const winding = F.windingFixture(), least = leastMargin(winding);
    for (const fx of [F.streetFixture(), withMargin(winding, least)]) {
        const layout = F.makeLayout(city, fx), joined = F.joinedStamps(fx, layout), r = fx.groundRecipe;
        const L = r.cellSize, N = r.tileQuads, K = r.finestLevel, n = 1 << K, T_ = L / n, s = T_ / N, Q = n * N, count = N + 3;
        const tiles = new Map();
        const tileOf = key => {
            const id = `${key.column.x},${key.column.z},${key.level},${key.i},${key.j}`;
            let t = tiles.get(id);
            if (!t) { t = T.makeTile(r, fx.seed, joined, key); tiles.set(id, t); }
            return t;
        };
        const S_ = new T.TerrainSurface(r, fx.seed, joined, { cachedTiles: 65536, maxNewTiles: Infinity, tiles: key => (key.level === K ? tileOf(key) : undefined) }), out = T.surfaceHit();
        // the f32 sample at global sample (a, b) of a column, and support at a point of it
        const sample = (col, a, b) => {
            const fa = Math.floor(a / Q), fb = Math.floor(b / Q), A = a - fa * Q, B = b - fb * Q, i = Math.floor(A / N), j = Math.floor(B / N);
            const t = tileOf({ column: { x: col.x + BigInt(fa), z: col.z + BigInt(fb) }, level: K, i, j });
            return t.heights[(B - j * N + 1) * count + (A - i * N + 1)];
        };
        const support = (col, x, z, y) => {
            const fa = Math.floor(x / L), fb = Math.floor(z / L), cy = Math.floor(y / L);
            S_.support({ cell: { x: col.x + BigInt(fa), y: BigInt(cy), z: col.z + BigInt(fb) }, x: x - fa * L, y: y - cy * L, z: z - fb * L }, 1, 1, out);
            return out.hit ? out.y + cy * L : NaN;
        };
        let buildings = 0, samples = 0, points = 0, seed = 0x9e3779b9;
        const U = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
        for (const c of COLUMNS) {
            for (const b of layout.cell(c).buildings) {
                const sh = S.shapesOf(fx, b, c, c), y = b.y;
                assert.equal(Math.fround(y), y, `${fx.name}: ${name(b)}'s pad height ${y} is not an f32`);
                const xs = sh.box.map(p => p[0]), zs = sh.box.map(p => p[1]);
                for (let a = Math.floor(Math.min(...xs) / s) - 1; a <= Math.floor(Math.max(...xs) / s) + 1; a++) {
                    for (let bb = Math.floor(Math.min(...zs) / s) - 1; bb <= Math.floor(Math.max(...zs) / s) + 1; bb++) {
                        const quad = [[a * s, bb * s], [(a + 1) * s, bb * s], [(a + 1) * s, (bb + 1) * s], [a * s, (bb + 1) * s]];
                        if (S.polyPolyDist(quad, sh.box) > 1e-9) continue;     // a triangle with a point under the footprint
                        for (const [da, db] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
                            const h = sample(c, a + da, bb + db);
                            assert.ok(Object.is(h, y), `${fx.name}: ${name(b)}: the f32 sample at (${(a + da) * s}, ${(bb + db) * s}) of (${c.x}, ${c.z}) is ${h}, not its pad's ${y}`);
                            const v = support(c, (a + da) * s, (bb + db) * s, y);
                            assert.ok(Object.is(v, y), `${fx.name}: ${name(b)}: support at sample (${(a + da) * s}, ${(bb + db) * s}) gives ${v}, not ${y}`);
                            samples++;
                        }
                    }
                }
                const w = sh.kind.width / 2, d = sh.kind.depth / 2;
                for (let k = 0; k < 100; k++) {
                    const u = 2 * U() - 1, v = 2 * U() - 1, x = sh.cx + u * w * sh.tx - v * d * sh.tz, z = sh.cz + u * w * sh.tz + v * d * sh.tx;
                    const h = support(c, x, z, y);
                    assert.ok(Object.is(h, y), `${fx.name}: ${name(b)}: support at (${x}, ${z}) in its footprint gives ${h}, not ${y}`);
                    points++;
                }
                buildings++;
            }
        }
        // every prop stands on the final ground: its y, h₀ from the game's stamps alone, is the f64 height over the joined
        // stamps at its point, since each stands outside every kept reach and so beyond every pad's falloff
        let props = 0;
        for (const c of COLUMNS) {
            for (const p of layout.cell(c).props) {
                const h = T.sampleHeight(r, fx.seed, joined, c, p.x, p.z);
                assert.ok(Object.is(h, p.y), `${fx.name}: a prop at (${p.x}, ${p.z}) of (${c.x}, ${c.z}) stands at ${p.y}; the ground with its pads is ${h} there`);
                props++;
            }
        }
        // every lane's centreline: the ground over the joined stamps is its bed's height there, to rounding (F3): no pad
        // and no other lane's bed reaches it, and its own corridor flattens it with weight 1
        let lanePoints = 0;
        for (const c of COLUMNS) {
            for (const l of layout.cell(c).lanes) {
                for (let i = 0; i < l.points.length; i += 3) {
                    const x = l.points[i], z = l.points[i + 2], fa = Math.floor(x / L), fb = Math.floor(z / L);
                    const h = T.sampleHeight(r, fx.seed, joined, { x: c.x + BigInt(fa), z: c.z + BigInt(fb) }, x - fa * L, z - fb * L);
                    assert.ok(Math.abs(h - l.points[i + 1]) <= 1e-9 * Math.max(1, Math.abs(h)), `${fx.name}: ${S.keyName(l.key)}'s point ${i / 3} has y ${l.points[i + 1]}; the ground over the joined stamps is ${h} there`);
                    lanePoints++;
                }
            }
        }
        console.log(`        FH6: ${fx.name}: ${buildings} footprints, ${samples} samples and ${points} points, ${tiles.size} finest tiles; ${props} props on the final ground; ${lanePoints} lane points on their beds`);
        assert.ok(buildings > 100, `${fx.name}: too few footprints`);
    }
});

/**
 * FH7's driveways: a straight street of houses whose doors sit at their fronts' edge and whose approaches are wider than
 * twice the side gap, on lots at the least frontage; each approach then reaches its neighbour's reach by about 1 m
 * unless the conflicts refuse one of the two. Half the lots are kept by the hash, so the chain breaks.
 */
function drivewaysFixture() {
    const L = 64, origin = { x: 0n, z: 0n }, w = 6, sideGap = 1.42 + 1 + 0.0011;
    const groundRecipe = { version: 1, cellSize: L, finestLevel: 2, tileQuads: 16, base: 0, layers: [], materials: [] };
    const recipe = { format: 1, priority: 10, maxRoadWidth: 6, kinds: [{ width: w, depth: 8, height: 5, door: w / 2 }], props: [], along: [],
        frontage: [{ id: 5, roads: [0], sides: 0, width: w + 2 * sideGap + 0.0005, jitter: 0, keep: [0.5, 1], setback: [4, 4], depth: 12, sideGap, approach: 2 * sideGap + 2,
            kinds: [{ kind: 0, weight: 1 }], pad: { margin: 1.42, falloff: 1, step: 0.25, drop: 1, rise: 1 }, relief: 1, gap: 0 }] };
    const lines = [{ line: { id: 1, rank: 0, kind: 0, anchor: origin, width: 6, points: new Float64Array([-100, 0, 96, 420, 0, 96]) } }];
    return { name: 'driveways', L, recipe, seed: 0xd71e0001, groundRecipe, groundStamps: () => [], lines, reserves: [], fields: {}, origin };
}

test('FH7: gates on their road\'s edge within 1 µm, in front of their doors on a straight street; approaches clear of every other kept reach, prop and reserve', () => {
    const fixtures = [{ fx: F.windingFixture(), columns: COLUMNS, origin: c => F.SITES.find(s => c.x - s.x >= 0n && c.x - s.x <= 2n && c.z - s.z >= -1n && c.z - s.z <= 0n) },
        { fx: F.streetFixture(), columns: COLUMNS, origin: c => F.SITES.find(s => c.x - s.x >= 0n && c.x - s.x <= 2n && c.z - s.z >= -1n && c.z - s.z <= 0n), straight: true },
        { fx: drivewaysFixture(), columns: block(-2n, 6n, 0n, 2n), origin: () => ({ x: 0n, z: 0n }), straight: true }];
    for (let n = 0; n < 200; n++) { const fx = S.randomFixture(n); fixtures.push({ fx, columns: block(-1n, 4n, -1n, 4n), origin: () => fx.origin }); }
    let gates = 0, paths = 0, onLanes = 0, starts = 0;
    for (const { fx, columns, origin, straight } of fixtures) {
        const layout = F.makeLayout(city, fx), game = piecesOf(fx), pieces = [...game, ...lanesAround(layout, columns)];
        const groups = new Map();
        for (const c of columns) { const o = origin(c); const k = `${o.x},${o.z}`; if (!groups.has(k)) groups.set(k, { o, cols: [] }); groups.get(k).cols.push(c); }
        for (const { o, cols } of groups.values()) {
            const { B, P } = gather(fx, layout, cols, o);
            for (const x of B) {
                const b = x.b, sh = x.s, side = b.key.side;
                // the gate: the road's edge at s_c − ς·door, the test's own interpolation of the road
                const sg = (b.s[0] + b.s[1]) / 2 - side * (sh.kind.door ?? 0);
                const pc = pieces.find(p => S.sameKey(p.key ?? { road: p.id }, b.key.road) && p.from <= sg && sg <= p.from + (p.points.length / 3 - 1) * p.step);
                if (b.key.road.lane) onLanes++;
                assert.ok(pc, `${fx.name}: ${name(b)}: no piece holds its gate's s ${sg}`);
                const np = pc.points.length / 3, v = (sg - pc.from) / pc.step, i = Math.min(Math.floor(v), np - 2), t = v - i, P_ = pc.points;
                const ax = Number(pc.anchor.x - o.x) * fx.L, az = Number(pc.anchor.z - o.z) * fx.L;
                const px = P_[3 * i] + t * (P_[3 * i + 3] - P_[3 * i]) + ax, pz = P_[3 * i + 2] + t * (P_[3 * i + 5] - P_[3 * i + 2]) + az;
                const dx = P_[3 * i + 3] - P_[3 * i], dz = P_[3 * i + 5] - P_[3 * i + 2], l = Math.hypot(dx, dz), nx = -dz / l, nz = dx / l;
                const [gx, gz] = sh.gate, off = (gx - px) * side * nx + (gz - pz) * side * nz, across = Math.abs((gx - px) * dx / l + (gz - pz) * dz / l);
                assert.ok(Math.abs(off - pc.width / 2) <= EPS && across <= EPS, `${fx.name}: ${name(b)}'s gate is ${off} m out from its road and ${across} m along, not on its edge (${pc.width / 2} m)`);
                if (straight) {
                    const [Dx, Dz] = sh.door, fx_ = b.front[0], fz_ = b.front[1], ahead = (gx - Dx) * fx_ + (gz - Dz) * fz_, aside = Math.abs((gx - Dx) * fz_ - (gz - Dz) * fx_);
                    assert.ok(ahead > 0 && aside <= EPS, `${fx.name}: ${name(b)}'s gate is not in front of its door (${ahead} m ahead, ${aside} m aside)`);
                }
                gates++;
                // its approach against every other kept reach and approach, every prop, every reserve
                for (const y of B) {
                    if (y === x || Math.hypot(y.s.cx - sh.cx, y.s.cz - sh.cz) > 400) continue;
                    for (const [poly, nm] of [[y.s.reach, 'O⁺'], [y.s.path, 'Π']]) {
                        const a = S.clipArea(sh.path, poly);
                        assert.ok(a <= 1e-7, `${fx.name}: ${name(b)}'s approach overlaps ${name(y.b)}'s ${nm} by ${a} m²`);
                    }
                }
                for (const p of P) {
                    if (Math.hypot(p.x - sh.cx, p.z - sh.cz) > 400) continue;
                    const d = S.pointPolyDist(sh.path, p.x, p.z);
                    assert.ok(d >= p.r - EPS, `${fx.name}: a prop stands in ${name(b)}'s approach (${d} m, radius ${p.r} m)`);
                }
                for (const r of fx.reserves) {
                    if (r.anchor.x !== o.x || r.anchor.z !== o.z) continue;
                    const c = S.reserveClearance(r, fx.L, o, sh.path);
                    assert.ok(c >= -EPS, `${fx.name}: ${name(b)}'s approach meets reserve ${r.id} (clearance ${c} m)`);
                }
                paths++;
            }
        }
        // every lane's first point on its origin road's edge: half the road's width out along a segment's normal, its foot
        // within that segment, to 1 µm (on a sharp bend the road may come back nearer than that elsewhere)
        for (const c of columns) {
            for (const l of layout.cell(c).lanes) {
                const x = l.points[0], z = l.points[2];
                let on = false, half = 0;
                for (const p of game.filter(p => p.id === l.key.road)) {
                    const ox = Number(p.anchor.x - c.x) * fx.L, oz = Number(p.anchor.z - c.z) * fx.L, P_ = p.points;
                    half = p.width / 2;
                    for (let i = 0; i + 5 < P_.length && !on; i += 3) {
                        const ax = P_[i] + ox, az = P_[i + 2] + oz, dx = P_[i + 3] - P_[i], dz = P_[i + 5] - P_[i + 2], len = Math.hypot(dx, dz);
                        const along = ((x - ax) * dx + (z - az) * dz) / len, out = Math.abs((x - ax) * -dz + (z - az) * dx) / len;
                        on = along >= -EPS && along <= len + EPS && Math.abs(out - half) <= EPS;
                    }
                }
                assert.ok(on, `${fx.name}: ${S.keyName(l.key)} does not start on its origin road's edge (${half} m out along a segment)`);
                starts++;
            }
        }
    }
    console.log(`        FH7: ${gates} gates (${onLanes} on lanes), ${paths} approaches, ${starts} lanes' starts over 3 fixtures and 200 random ones`);
    assert.ok(gates > 5000 && onLanes > 20 && starts > 100);
});

/**
 * FH12's field: 64 m cells; a gentle arc of 2 km radius whose inner side is one chain of conflicts (lots at the least
 * frontage the checks allow), a straight road, a game stamp. `edit` changes one thing: the road moved 3 m, the stamp
 * raised, or a reserve added over the first building of the chain.
 */
function chainFixture(edit, reserveAt) {
    const L = 64, origin = { x: 0n, z: 0n }, g = 1.42 + 1, sideGap = g + 0.0011;
    const groundRecipe = { version: 1, cellSize: L, finestLevel: 2, tileQuads: 16, base: 0, layers: [], materials: [] };
    const stamp = { id: 1, priority: 0, anchor: origin, shape: { kind: 'disc', x: 420, z: 120, radius: 10 }, falloff: 8, op: 'raise', amount: edit === 'stamp' ? 2.5 : 1 };
    const recipe = {
        format: 1, priority: 10, maxRoadWidth: 6, kinds: [{ width: 6, depth: 6, height: 5 }], props: [], along: [],
        frontage: [{ id: 1, roads: [0], sides: 0, width: 6 + 2 * sideGap + 0.0005, jitter: 0, keep: [1, 1], setback: [3.5, 3.5], depth: 12, sideGap, approach: 1.5,
            kinds: [{ kind: 0, weight: 1 }], pad: { margin: 1.42, falloff: 1, step: 0.25, drop: 3, rise: 3 }, relief: 5, gap: 0 }],
    };
    const arc = [];
    for (let i = 0; i <= 135; i++) { const x = 20 + 4 * i, d = x - 300; arc.push(x, 0, 300 - d * d / 4000); }
    const z2 = edit === 'road' ? 103 : 100, straight = [];
    for (let x = 30; x <= 540; x += 10) straight.push(x, 0, z2);
    const lines = [{ line: { id: 1, rank: 0, kind: 0, anchor: origin, width: 6, points: new Float64Array(arc) } }, { line: { id: 2, rank: 0, kind: 0, anchor: origin, width: 6, points: new Float64Array(straight) } }];
    const reserves = edit === 'reserve' ? [{ id: 1, anchor: origin, shape: { kind: 'disc', x: reserveAt[0], z: reserveAt[1], radius: 0.5 }, gap: 0 }] : [];
    return { name: `chain (${edit})`, L, recipe, seed: 0x0c4a1001, groundRecipe, groundStamps: c => (c.x >= 5n && c.x <= 7n && c.z >= 1n && c.z <= 2n ? [stamp] : []), lines, reserves, fields: {}, origin };
}

/**
 * FH12's lanes field (F3): 64 m cells on a rough noise, a straight road 3.8 km long, settlements on it every 400 m and a
 * site at s 1,500, short lanes walked from them with cottages along them. Its edits: the site moved 20 m, and a hill
 * raised under the lanes by a game stamp.
 */
function laneFieldFixture(edit) {
    const L = 64, origin = { x: 0n, z: 0n }, g = 1.42 + 0.5, sideGap = g + 0.0011;
    const groundRecipe = { version: 1, cellSize: L, finestLevel: 2, tileQuads: 16, base: 0, layers: [{ kind: 'value', lattice: 32, octaves: 2, amplitude: 3, gain: 0.5, salt: 0x1a4e0001 }], materials: [] };
    const hill = { id: 1, priority: 0, anchor: origin, shape: { kind: 'disc', x: 2600, z: 110, radius: 15 }, falloff: 10, op: 'raise', amount: 4 };
    const recipe = {
        format: 1, priority: 10, maxRoadWidth: 6, kinds: [{ width: 4, depth: 4, height: 4 }], props: [], along: [],
        frontage: [{ id: 2, roads: [2], sides: 0, width: 10, jitter: 0.2, keep: [0.5, 1], setback: [1.93, 2.5], depth: 8, sideGap, approach: 1.5,
            kinds: [{ kind: 0, weight: 1 }], pad: { margin: 1.42, falloff: 0.5, step: 0.25, drop: 2, rise: 2 }, relief: 3, gap: 0 }],
        settlements: [{ id: 3, roads: [0], spacing: 400, jitter: 0.5, keep: 1, extent: [30, 40], lanes: 0 }],
        lanes: [{ id: 4, kind: 2, rank: 2, spacing: 5, jitter: 0.5, keep: 1, sides: 0, width: 2, falloff: 1, step: 2, length: 24,
            turn: [0.9659258262890683, 0.25881904510252074], turns: 2, spread: 0.4, slope: 0.3, cost: { slope: 4, turn: 0.1, away: 0.5 }, clearance: 3.5 }],
    };
    const road = [];
    for (let x = 10; x <= 3810; x += 20) road.push(x, 0, 96);
    const lines = [{ line: { id: 1, rank: 0, kind: 0, anchor: origin, width: 6, points: new Float64Array(road) } }];
    const places = [{ anchor: origin, site: { id: 9, road: 1, s: edit === 'site' ? 1520 : 1500, extent: 40, rule: 0 } }];
    const stamps = c => (edit === 'hill' && c.x >= 40n && c.x <= 41n && c.z >= 1n && c.z <= 2n ? [hill] : []);
    return { name: `lanes (${edit})`, L, recipe, seed: 0x1a4e0002, groundRecipe, groundStamps: stamps, lines, reserves: [], places, fields: {}, origin };
}

test('FH12: a 9 × 9 field: one road moved, one reserve added, one game stamp changed; a lanes field: a site moved, a hill raised under its lanes: every column farther than ϱ keeps its records byte for byte', () => {
    const field = block(0n, 8n, 0n, 8n);
    const bytes = (layout, c) => { const a = F.cellBytes(layout.cell(c)), b = F.stampBytes(layout.stamps(c)); return Buffer.concat([Buffer.from(a), Buffer.from(b)]).toString('hex'); };
    const base = chainFixture('none'), baseLayout = F.makeLayout(city, base), reach = baseLayout.reach, L = base.L;
    const before = new Map(field.map(c => [`${c.x},${c.z}`, bytes(baseLayout, c)]));
    // the chain's first kept building: the inner (left) side of road 1, least k
    const inner = field.flatMap(c => baseLayout.cell(c).buildings.map(b => ({ b, c }))).filter(x => x.b.key.road.road === 1 && x.b.key.side === -1).sort((p, q) => p.b.key.k - q.b.key.k);
    assert.ok(inner.length >= 1, 'no building on the chain\'s side');
    const first = inner[0], at = [first.b.x + Number(first.c.x) * L, first.b.z + Number(first.c.z) * L];
    // distance from a column's square to a set of points (a shape's samples), metres
    const far = (c, pts, grow, rho = reach) => pts.every(([x, z]) => { const x0 = Number(c.x) * L, z0 = Number(c.z) * L, dx = Math.max(x0 - x, 0, x - (x0 + L)), dz = Math.max(z0 - z, 0, z - (z0 + L)); return Math.hypot(dx, dz) > rho + grow; });
    const road2 = z => { const p = []; for (let x = 30; x <= 540; x += 1) p.push([x, z]); return p; };
    const edits = [
        { edit: 'road', near: c => !far(c, [...road2(100), ...road2(103)], 0) },
        { edit: 'stamp', near: c => !far(c, [[420, 120]], 10 + 8) },
        { edit: 'reserve', near: c => !far(c, [at], 0.5) },
    ];
    for (const { edit, near } of edits) {
        const fx = chainFixture(edit, at), layout = F.makeLayout(city, fx);
        let kept = 0, changed = 0;
        for (const c of field) {
            const same = bytes(layout, c) === before.get(`${c.x},${c.z}`);
            if (near(c)) { if (!same) changed++; continue; }
            assert.ok(same, `${fx.name}: column (${c.x}, ${c.z}), farther than ϱ (${reach.toFixed(1)} m) from the edit, changed`);
            kept++;
        }
        console.log(`        FH12: ${fx.name}: ${kept} columns farther than ϱ unchanged; ${changed} near it changed`);
        assert.ok(kept >= 40 && changed >= 1, `${fx.name}: the edit changed nothing, or left too few columns far from it`);
    }
    // F3: the lanes field, 60 × 3 columns; a site moved, a hill raised under its lanes
    const lfield = block(0n, 59n, 0n, 2n), lbase = laneFieldFixture('none'), llayout = F.makeLayout(city, lbase), lreach = llayout.reach;
    const lbefore = new Map(lfield.map(c => [`${c.x},${c.z}`, bytes(llayout, c)]));
    const lanesThere = lfield.reduce((n, c) => n + llayout.cell(c).lanes.length, 0);
    assert.ok(lanesThere > 50, `the lanes field walks too few lanes (${lanesThere})`);
    for (const { edit, near } of [
        { edit: 'site', near: (c, r) => !far(c, [[1510, 96], [1530, 96]], 0, r) },
        { edit: 'hill', near: (c, r) => !far(c, [[2600, 110]], 15 + 10, r) },
    ]) {
        const fx = laneFieldFixture(edit), layout = F.makeLayout(city, fx);
        assert.equal(layout.reach, lreach);
        let kept = 0, changed = 0;
        for (const c of lfield) {
            const same = bytes(layout, c) === lbefore.get(`${c.x},${c.z}`);
            if (near(c, lreach)) { if (!same) changed++; continue; }
            assert.ok(same, `${fx.name}: column (${c.x}, ${c.z}), farther than ϱ (${lreach.toFixed(1)} m) from the edit, changed`);
            kept++;
        }
        console.log(`        FH12: ${fx.name}: ${kept} columns farther than ϱ (${lreach.toFixed(1)} m) unchanged; ${changed} near it changed; ${lanesThere} lanes in the field`);
        assert.ok(kept >= 40 && changed >= 1, `${fx.name}: the edit changed nothing, or left too few columns far from it`);
    }
});

test('FH13: two unrelated fixtures through one adapter: buildings, pads, props, and over the hills settlements and lanes, from the same API; the declarations name no game', () => {
    for (const fx of [F.windingFixture(), F.streetFixture()]) {
        const layout = F.makeLayout(city, fx);
        let buildings = 0, props = 0, stamps = 0, lanes = 0, beds = 0, onLanes = 0, alongLanes = 0;
        const kinds = new Set(), sides = new Set();
        for (const c of COLUMNS) {
            const cell = layout.cell(c), served = layout.stamps(c);
            buildings += cell.buildings.length; props += cell.props.length; stamps += served.length; lanes += cell.lanes.length;
            beds += served.filter(s => s.shape.kind === 'corridor').length;
            onLanes += cell.buildings.filter(b => b.key.road.lane).length; alongLanes += cell.props.filter(p => p.key.road.lane).length;
            for (const b of cell.buildings) { kinds.add(b.kind); sides.add(b.key.side); }
        }
        console.log(`        FH13: ${fx.name}: ${buildings} buildings of ${kinds.size} kinds (${onLanes} on lanes), ${stamps} stamps served (${beds} lanes' beds and paints), ${props} props (${alongLanes} along lanes), ${lanes} lanes`);
        assert.ok(buildings > 100 && props > 1000 && stamps >= buildings && kinds.size === fx.recipe.kinds.length && sides.size === 2, `${fx.name}: the adapter's records are thin`);
        if (fx.recipe.lanes?.length) assert.ok(lanes > 10 && beds >= lanes && onLanes > 10 && alongLanes > 100, `${fx.name}: the hills' settlements and lanes are thin`);
    }
    const dir = join(root, 'dist', 'extras', 'city');
    for (const f of readdirSync(dir).filter(f => f.endsWith('.d.ts'))) {
        const text = readFileSync(join(dir, f), 'utf8');
        const m = text.match(/nekobin|axion|wexy|metaforge|feral|orion/i);
        assert.ok(!m, `dist/extras/city/${f} names '${m?.[0]}': the mechanism names no game`);
    }
});
