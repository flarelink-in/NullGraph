// CS1, borders and locality (docs/city-district-design.md §12): does K14 hold as designed?
//
//   node test/spikes/city/cs1/run.mjs [--seeds 20] [--out <dir>]
//
// Three parts, each over a 9 × 9 field of districts (the lattice at q₂ = 1,400 m), with the terrain's §6.1 operations
// only (+ − × ÷, sqrt, floor, comparisons; no hypot):
//   A  the neighbourhood: is a district's Voronoi cell, read from the sites within r squares, the true cell (read from
//      within 4)? For r = 1, 2 and jitters 0.3–1.0, over many seeds.
//   B  both sides of a border: is the shared edge the same bits when each district clips its own cell (Sutherland–
//      Hodgman, as CS0 did)? And when each vertex is made canonically, as the circumcentre of its three sites taken in
//      key order?
//   C  columns in any order, in two workers: each 1,024 m column computes, from scratch, the districts meeting it and
//      the blocks and border edges it owns. Worker 1 walks the columns in order, worker 2 shuffled with a warm cache.
//      Equal bytes, and every block owned once (DP3, DP4)?
// A measurement and a check: exits 1 if part C's bytes differ or a block is owned other than once.

import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const Q = 1400, L = 1024, FIELD = 4;
const GROW = Number(process.env.CS1_GROW ?? 170);   // metres; 0 is CS1's first run, which left blocks unowned               // districts −4…4 on each axis
const DIRECTIONS = [[1, 0], [24 / 25, 7 / 25], [12 / 13, 5 / 13], [4 / 5, 3 / 5], [3 / 5, 4 / 5], [5 / 13, 12 / 13], [7 / 25, 24 / 25]];
const GRIDS = [{ gu: 250, gv: 80, avenue: 30, street: 18, jitter: 0.08 }, { gu: 130, gv: 130, avenue: 22, street: 16, jitter: 0.12 }, { gu: 200, gv: 110, avenue: 26, street: 16, jitter: 0.1 }];

// ---------------------------------------------------------------------------------------------------------------
function mix(a, b) { let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ b; h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35); h ^= h >>> 16; return h >>> 0; }
const hash = (seed, ...xs) => xs.reduce((h, x) => mix(h, x | 0), seed >>> 0);
const unit = (seed, ...xs) => hash(seed, ...xs) / 4294967296;

const site = (seed, jitter, i, j) => [Q * (i + 0.5 + jitter * (unit(seed, 0xd1, i, j) - 0.5)), Q * (j + 0.5 + jitter * (unit(seed, 0xd2, i, j) - 0.5))];

/** The cell by clipping a square with each neighbour's bisector, in the order given: CS0's way. */
function clipCell(c, others) {
    let poly = [[c[0] - 3 * Q, c[1] - 3 * Q], [c[0] + 3 * Q, c[1] - 3 * Q], [c[0] + 3 * Q, c[1] + 3 * Q], [c[0] - 3 * Q, c[1] + 3 * Q]];
    for (const o of others) {
        const nx = o.p[0] - c[0], nz = o.p[1] - c[1], mx = (o.p[0] + c[0]) / 2, mz = (o.p[1] + c[1]) / 2;
        const side = p => (p[0] - mx) * nx + (p[1] - mz) * nz;
        const out = [];
        for (let k = 0; k < poly.length; k++) {
            const a = poly[k], b = poly[(k + 1) % poly.length], sa = side(a), sb = side(b);
            if (sa <= 0) out.push(a);
            if ((sa <= 0) !== (sb <= 0)) { const t = sa / (sa - sb); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
        }
        poly = out;
    }
    return poly;
}

/** The sites within r squares of (i, j), but (i, j): { key, p }. */
function ring(seed, jitter, i, j, r) {
    const out = [];
    for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) if (a || b) out.push({ key: [i + a, j + b], p: site(seed, jitter, i + a, j + b) });
    return out;
}

const keyLess = (a, b) => a[0] !== b[0] ? a[0] < b[0] : a[1] < b[1];

/** The circumcentre of three sites, taken in key order, so every district that needs the vertex makes the same bits. */
function circumcentre(s) {
    const t = s.slice().sort((x, y) => keyLess(x.key, y.key) ? -1 : 1);
    const [a, b, c] = t.map(x => x.p);
    const bx = b[0] - a[0], bz = b[1] - a[1], cx = c[0] - a[0], cz = c[1] - a[1];
    const d = 2 * (bx * cz - bz * cx);
    const b2 = bx * bx + bz * bz, c2 = cx * cx + cz * cz;
    return [a[0] + (cz * b2 - bz * c2) / d, a[1] + (bx * c2 - cx * b2) / d];
}

/**
 * The cell made canonically: its neighbours (those whose bisector is an edge, found by clipping), in angular order;
 * each vertex the circumcentre of (the district, two consecutive neighbours). Returns { vertices, neighbours }.
 */
function canonicalCell(seed, jitter, i, j, r) {
    const c = site(seed, jitter, i, j), others = ring(seed, jitter, i, j, r), poly = clipCell(c, others);
    // each clipped edge lies on one neighbour's bisector: the one its midpoint is equidistant to
    const edgeNeighbour = [];
    for (let k = 0; k < poly.length; k++) {
        const a = poly[k], b = poly[(k + 1) % poly.length], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const dc = ((m[0] - c[0]) * (m[0] - c[0]) + (m[1] - c[1]) * (m[1] - c[1]));
        let best = null, bd = Infinity;
        for (const o of others) { const dd = Math.abs((m[0] - o.p[0]) * (m[0] - o.p[0]) + (m[1] - o.p[1]) * (m[1] - o.p[1]) - dc); if (dd < bd) { bd = dd; best = o; } }
        edgeNeighbour.push(bd < 1e-3 * dc ? best : null);
    }
    const self = { key: [i, j], p: c };
    const vertices = [];
    for (let k = 0; k < poly.length; k++) {
        const n0 = edgeNeighbour[(k + poly.length - 1) % poly.length], n1 = edgeNeighbour[k];
        vertices.push(n0 && n1 ? circumcentre([self, n0, n1]) : poly[k]);
    }
    return { clipped: poly, vertices, neighbours: edgeNeighbour.map(n => n && n.key) };
}

// ---------------------------------------------------------------------------------------------------------------
// Part C: one column's records, from scratch

function districtOf(seed, jitter, i, j, cache) {
    const k = `${i},${j}`;
    if (cache && cache.has(k)) return cache.get(k);
    const cell = canonicalCell(seed, jitter, i, j, 2);
    const c = site(seed, jitter, i, j), others = ring(seed, jitter, i, j, 2);
    const d = DIRECTIONS[hash(seed, 0xd3, i, j) % DIRECTIONS.length], e = [-d[1], d[0]], grid = GRIDS[hash(seed, 0xd4, i, j) % GRIDS.length];
    const lines = (g, salt) => { const out = []; for (let n = -Math.ceil(2 * Q / g); n <= Math.ceil(2 * Q / g); n++) out.push(g * (n + grid.jitter * (unit(seed, salt, i, j, n) - 0.5))); return out; };
    const A = lines(grid.gu, 0xa1), B = lines(grid.gv, 0xa2);
    const toW = (u, v) => [c[0] + d[0] * u + e[0] * v, c[1] + d[1] * u + e[1] * v];
    // inside with a margin, by the bisectors in their squared form: (p − m)·n ≤ −margin·|n|, |n| by sqrt (§6.1)
    const inside = (p, margin) => others.every(o => { const nx = o.p[0] - c[0], nz = o.p[1] - c[1]; return (p[0] - (o.p[0] + c[0]) / 2) * nx + (p[1] - (o.p[1] + c[1]) / 2) * nz <= -margin * Math.sqrt(nx * nx + nz * nz); });
    const blocks = [];
    for (let a = 0; a + 1 < A.length; a++) for (let b = 0; b + 1 < B.length; b++) {
        const u0 = A[a] + grid.avenue / 2, u1 = A[a + 1] - grid.avenue / 2, v0 = B[b] + grid.street / 2, v1 = B[b + 1] - grid.street / 2;
        const corners = [toW(u0, v0), toW(u1, v0), toW(u0, v1), toW(u1, v1)];
        if (!corners.some(p => inside(p, 20))) continue;
        blocks.push({ key: [i, j, a, b], mid: toW((u0 + u1) / 2, (v0 + v1) / 2), corners });
    }
    const out = { i, j, cell, axis: d, A, B, blocks };
    if (cache) cache.set(k, out);
    return out;
}

/** Column (x, z)'s records: the districts meeting it, the blocks whose middle it holds, the border edges whose middle it holds. */
function column(seed, jitter, x, z, cache) {
    const x0 = x * L, z0 = z * L;
    // the districts that can meet it: sites within 2 squares of the column's lattice square, by their cells' boxes
    const i0 = Math.floor((x0 + L / 2) / Q), j0 = Math.floor((z0 + L / 2) / Q), ds = [];
    for (let i = i0 - 2; i <= i0 + 2; i++) for (let j = j0 - 2; j <= j0 + 2; j++) {
        if (Math.abs(i) > FIELD || Math.abs(j) > FIELD) continue;
        const d = districtOf(seed, jitter, i, j, cache), vs = d.cell.vertices;
        const lo = [Math.min(...vs.map(v => v[0])), Math.min(...vs.map(v => v[1]))], hi = [Math.max(...vs.map(v => v[0])), Math.max(...vs.map(v => v[1]))];
        // grown by a block's half-diagonal: a block kept by one corner can have its middle outside the cell
        const g = GROW;
        if (hi[0] + g < x0 || lo[0] - g >= x0 + L || hi[1] + g < z0 || lo[1] - g >= z0 + L) continue;
        ds.push(d);
    }
    const own = p => p[0] >= x0 && p[0] < x0 + L && p[1] >= z0 && p[1] < z0 + L;
    const records = { districts: [], blocks: [], edges: [] };
    for (const d of ds) {
        records.districts.push([d.i, d.j, d.cell.vertices, d.axis]);
        for (const b of d.blocks) if (own(b.mid)) records.blocks.push([b.key, b.corners]);
        // a border edge is made by the district with the lesser key, and owned by the column holding its middle
        const vs = d.cell.vertices;
        for (let k = 0; k < vs.length; k++) {
            const n = d.cell.neighbours[k];
            if (!n || !keyLess([d.i, d.j], n)) continue;
            const a = vs[k], b = vs[(k + 1) % vs.length], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
            if (own(m)) records.edges.push([[d.i, d.j], n, a, b]);
        }
    }
    return records;
}

const bits = x => { const b = new Float64Array([x]); return Buffer.from(b.buffer).toString('hex'); };
const serial = v => Array.isArray(v) ? `[${v.map(serial).join(',')}]` : typeof v === 'number' ? bits(v) : String(v);

// ---------------------------------------------------------------------------------------------------------------
export { districtOf, column, FIELD, Q, L };
if (process.env.CS1_LIB) { /* imported for a look */ } else if (!isMainThread) {
    const { seed, jitter, order, warm } = workerData;
    const cache = warm ? new Map() : null;
    const t0 = performance.now(), out = {};
    for (const [x, z] of order) out[`${x},${z}`] = serial(Object.values(column(seed, jitter, x, z, cache)));
    const hashes = Object.fromEntries(Object.entries(out).map(([k, v]) => [k, createHash('sha256').update(v).digest('hex')]));
    // blocks owned, for DP4
    const owned = [];
    for (const [x, z] of order) for (const b of column(seed, jitter, x, z, cache).blocks) owned.push(b[0].join(','));
    parentPort.postMessage({ hashes, owned, ms: performance.now() - t0 });
} else {
    const here = dirname(fileURLToPath(import.meta.url)), argv = process.argv.slice(2);
    const option = (name, fallback) => { const at = argv.indexOf(`--${name}`); return at >= 0 ? argv[at + 1] : fallback; };
    const SEEDS = Number(option('seeds', 20));
    const OUT = resolve(option('out', join(here, 'out', new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19))));
    mkdirSync(OUT, { recursive: true });
    const results = { A: [], B: [], C: [] };
    const near = (p, q) => Math.abs(p[0] - q[0]) < 1e-6 && Math.abs(p[1] - q[1]) < 1e-6;
    const samePoly = (P, R) => P.length === R.length && P.every(p => R.some(q => near(p, q)));

    // A: the neighbourhood
    for (const jitter of [0.3, 0.6, 0.8, 1.0]) for (const r of [1, 2]) {
        let wrong = 0, all = 0;
        for (let s = 0; s < SEEDS; s++) {
            const seed = 0x1000 + s;
            for (let i = -FIELD; i <= FIELD; i++) for (let j = -FIELD; j <= FIELD; j++) {
                const c = site(seed, jitter, i, j);
                const truth = clipCell(c, ring(seed, jitter, i, j, 4).map(o => o));
                const got = clipCell(c, ring(seed, jitter, i, j, r));
                all++; if (!samePoly(truth, got)) wrong++;
            }
        }
        results.A.push({ jitter, r, cells: all, wrong });
        console.log(`A  jitter ${jitter}, ring ${r}: ${wrong} of ${all} cells differ from the true cell`);
    }

    // B: both sides of a border, clipped and canonical
    {
        const jitter = 0.6;
        let edges = 0, clippedDiffer = 0, canonicalDiffer = 0, worst = 0;
        for (let s = 0; s < SEEDS; s++) {
            const seed = 0x2000 + s, cells = new Map();
            for (let i = -FIELD; i <= FIELD; i++) for (let j = -FIELD; j <= FIELD; j++) cells.set(`${i},${j}`, canonicalCell(seed, jitter, i, j, 2));
            for (let i = -FIELD; i <= FIELD; i++) for (let j = -FIELD; j <= FIELD; j++) {
                const me = cells.get(`${i},${j}`);
                me.neighbours.forEach((n, k) => {
                    if (!n || Math.abs(n[0]) > FIELD || Math.abs(n[1]) > FIELD || !keyLess([i, j], n)) return;
                    const other = cells.get(`${n[0]},${n[1]}`), back = other.neighbours.findIndex(m => m && m[0] === i && m[1] === j);
                    if (back < 0) { clippedDiffer++; canonicalDiffer++; edges++; return; }
                    edges++;
                    const ends = (P, q) => [P[q], P[(q + 1) % P.length]];
                    const eq = (e, f) => (bits(e[0][0]) === bits(f[1][0]) && bits(e[0][1]) === bits(f[1][1]) && bits(e[1][0]) === bits(f[0][0]) && bits(e[1][1]) === bits(f[0][1]))
                        || (bits(e[0][0]) === bits(f[0][0]) && bits(e[0][1]) === bits(f[0][1]) && bits(e[1][0]) === bits(f[1][0]) && bits(e[1][1]) === bits(f[1][1]));
                    const e1 = ends(me.clipped, k), f1 = ends(other.clipped, back);
                    if (!eq(e1, f1)) { clippedDiffer++; worst = Math.max(worst, ...[0, 1].map(t => Math.min(Math.abs(e1[t][0] - f1[0][0]) + Math.abs(e1[t][1] - f1[0][1]), Math.abs(e1[t][0] - f1[1][0]) + Math.abs(e1[t][1] - f1[1][1])))); }
                    if (!eq(ends(me.vertices, k), ends(other.vertices, back))) canonicalDiffer++;
                });
            }
        }
        results.B.push({ jitter, edges, clippedDiffer, canonicalDiffer, worstClippedGap: worst });
        console.log(`B  ${edges} shared edges: clipped, ${clippedDiffer} differ in bits (worst ${worst.toExponential(2)} m); canonical, ${canonicalDiffer} differ`);
    }

    // C: columns in any order, two workers
    let failed = 0;
    for (const s of [0, 1, 2]) {
        const seed = 0x3000 + s, jitter = 0.6, cols = [];
        const lo = Math.floor(-FIELD * Q / L) - 1, hi = Math.ceil((FIELD + 1) * Q / L) + 2;
        for (let x = lo; x < hi; x++) for (let z = lo; z < hi; z++) cols.push([x, z]);
        const shuffled = cols.slice();
        for (let k = shuffled.length - 1; k > 0; k--) { const m = hash(seed, 0x5f, k) % (k + 1); [shuffled[k], shuffled[m]] = [shuffled[m], shuffled[k]]; }
        const run = (order, warm) => new Promise((res, rej) => { const w = new Worker(fileURLToPath(import.meta.url), { workerData: { seed, jitter, order, warm } }); w.once('message', res); w.once('error', rej); });
        const [one, two] = await Promise.all([run(cols, false), run(shuffled, true)]);
        const differ = cols.filter(([x, z]) => one.hashes[`${x},${z}`] !== two.hashes[`${x},${z}`]).length;
        // every block of every district once: the union of the columns' blocks against the districts' own lists
        const counts = new Map();
        for (const k of one.owned) counts.set(k, (counts.get(k) ?? 0) + 1);
        let expected = 0;
        for (let i = -FIELD; i <= FIELD; i++) for (let j = -FIELD; j <= FIELD; j++) expected += districtOf(seed, jitter, i, j, null).blocks.length;
        const twice = [...counts.values()].filter(n => n > 1).length, missing = expected - counts.size;
        results.C.push({ seed, columns: cols.length, differ, blocks: expected, ownedTwice: twice, missing, coldMs: Math.round(one.ms), warmMs: Math.round(two.ms) });
        console.log(`C  seed ${s}: ${cols.length} columns, ${differ} differ between the workers; ${expected} blocks, ${twice} owned twice, ${missing} owned by none; cold ${Math.round(one.ms)} ms, warm ${Math.round(two.ms)} ms (each column twice)`);
        if (differ || twice || missing) failed++;
    }
    writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
    console.log(`results: ${OUT}`);
    process.exitCode = failed ? 1 : 0;
}
