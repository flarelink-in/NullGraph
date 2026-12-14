// CS0's districts (docs/city-district-design.md §12): a spike-grade district layout, not the library. Plain f64 in one
// world frame (column (0, 0)'s metres), as the slice-1 spikes were; G1 writes the exact one.
//
//   makeCity(options) → { recipe, seed, districts, boxes: Float32Array (12 floats a box), stamps, stats }
//
// What it builds, by the design's levels:
//   2  districts: Voronoi cells of a jittered lattice (Q1), each with a frame from a table of rational unit vectors
//      and a grid chosen by its character; arterials along the borders between built districts (Q2)
//   3  a jittered grid in the district's frame: avenues along u, streets along v; blocks are its cells, shrunk by the
//      streets' half-widths, kept when they lie inside the district (blocks the border cuts are left open: a spike's
//      shortcut for clipping)
//   4  lots along each block's four streets, with corner lots (Q6's `one`)
//   5  massing: a podium, a shaft set back, setbacks every few storeys, a crown; heights from a density field
//   the ground: a `rect` flatten a block (its terrace, Q4) and a `corridor` flatten a street segment, plus `paint`
//   stamps for asphalt and pavement

import * as T from '../../../../dist/terrain.js';

export const L = 1024, STOREY = 3.5;

export const recipe = {
    version: 1, cellSize: L, finestLevel: 5, tileQuads: 64, base: 20,
    layers: [
        { kind: 'value', lattice: 1024, octaves: 3, amplitude: 22, gain: 0.45, salt: 0xc5000001 },
        { kind: 'value', lattice: 128, octaves: 2, amplitude: 1.5, gain: 0.5, salt: 0xc5000002 },
    ],
    // 0 grass, 1 rock; 2 asphalt and 3 pavement only by paint (their height bands hold no ground)
    materials: [
        { slope: [0.85, 1], slopeBlend: 0.05, height: [-1000, 1000], heightBlend: 0 },
        { slope: [0, 0.88], slopeBlend: 0.05, height: [-1000, 1000], heightBlend: 0 },
        { slope: [0, 1], slopeBlend: 0, height: [-99999, -99998], heightBlend: 0 },
        { slope: [0, 1], slopeBlend: 0, height: [-99999, -99998], heightBlend: 0 },
    ],
};

// rational unit vectors from 0° to 90°: a grid is the same under a quarter turn
const DIRECTIONS = [[1, 0], [24 / 25, 7 / 25], [12 / 13, 5 / 13], [4 / 5, 3 / 5], [3 / 5, 4 / 5], [5 / 13, 12 / 13], [7 / 25, 24 / 25]];

// grids by character: g_u (between avenues), g_v (between streets), widths
const GRIDS = [
    { name: 'Manhattan', gu: 250, gv: 80, avenue: 30, street: 18, jitter: 0.08 },
    { name: 'square', gu: 130, gv: 130, avenue: 22, street: 16, jitter: 0.12 },
    { name: 'long', gu: 200, gv: 110, avenue: 26, street: 16, jitter: 0.1 },
];

// ---------------------------------------------------------------------------------------------------------------
// hashes and fields
function mix(a, b) {
    let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ b;
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    h ^= h >>> 16;
    return h >>> 0;
}
const hash = (...xs) => xs.reduce((h, x) => mix(h, x | 0), 0x2545f491);
const unit = (...xs) => hash(...xs) / 4294967296;

/** Smooth value noise in [0, 1), lattice `s` metres. */
function noise(x, z, s, salt) {
    const fx = x / s, fz = z / s, ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz;
    const sx = tx * tx * (3 - 2 * tx), sz = tz * tz * (3 - 2 * tz);
    const v = (i, j) => unit(salt, ix + i, iz + j);
    return (v(0, 0) * (1 - sx) + v(1, 0) * sx) * (1 - sz) + (v(0, 1) * (1 - sx) + v(1, 1) * sx) * sz;
}

/** The ground before any stamp, h₀, at a world point. */
function groundAt(seed, x, z) {
    const cx = Math.floor(x / L), cz = Math.floor(z / L);
    return T.sampleHeight(recipe, seed, () => [], { x: BigInt(cx), z: BigInt(cz) }, x - cx * L, z - cz * L);
}

// ---------------------------------------------------------------------------------------------------------------
// level 2: the lattice's sites and their cells

function site(i, j, q, jitter) {
    return [q * (i + 0.5 + jitter * (unit(0xd1, i, j) - 0.5)), q * (j + 0.5 + jitter * (unit(0xd2, i, j) - 0.5))];
}

/** The convex polygon of points nearer `c` than every other site in `others`: a square clipped by bisectors. */
function voronoiCell(c, others, q) {
    let poly = [[c[0] - 2 * q, c[1] - 2 * q], [c[0] + 2 * q, c[1] - 2 * q], [c[0] + 2 * q, c[1] + 2 * q], [c[0] - 2 * q, c[1] + 2 * q]];
    for (const o of others) {
        // keep p with (p − m)·(o − c) ≤ 0, m the midpoint
        const nx = o[0] - c[0], nz = o[1] - c[1], mx = (o[0] + c[0]) / 2, mz = (o[1] + c[1]) / 2;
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

/** How deep a point lies inside district `c` against its neighbours: the least margin to a bisector, in metres. */
function inside(p, c, others) {
    let m = Infinity;
    for (const o of others) {
        const nx = o[0] - c[0], nz = o[1] - c[1], l = Math.hypot(nx, nz);
        const d = -((p[0] - (o[0] + c[0]) / 2) * nx + (p[1] - (o[1] + c[1]) / 2) * nz) / l;
        if (d < m) m = d;
    }
    return m;
}

// ---------------------------------------------------------------------------------------------------------------

/**
 * The city: districts within `radius` metres of the origin, built where the city field holds.
 * `seed`, `spacing` (q₂), `radius`, `towers` (a scale on heights).
 */
export function makeCity({ seed = 0x5eed0c50, spacing = 1400, radius = 2600, towers = 1 } = {}) {
    const t0 = performance.now();
    const q = spacing, jitter = 0.6, n = Math.ceil(radius / q) + 1;
    const sites = new Map();
    const siteOf = (i, j) => { const k = `${i},${j}`; let s = sites.get(k); if (!s) { s = site(i, j, q, jitter); sites.set(k, s); } return s; };
    const built = (i, j) => { const c = siteOf(i, j); return Math.hypot(c[0], c[1]) < radius; };

    const districts = [], boxes = [], stamps = [];
    let stampId = 1, nBlocks = 0, nLots = 0, nCorners = 0, nOpen = 0, nStreets = 0, nTowers = 0;
    const flatten = (priority, shape, falloff) => stamps.push({ id: stampId++, priority, anchor: { x: 0n, z: 0n }, falloff, op: 'flatten', amount: 0, shape });
    const paint = (material, shape) => stamps.push({ id: stampId++, priority: 9, anchor: { x: 0n, z: 0n }, falloff: 0.75, op: 'paint', amount: material, shape });
    const arterials = new Map();

    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
        if (!built(i, j)) continue;
        const c = siteOf(i, j), others = [];
        for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) if (a || b) others.push(siteOf(i + a, j + b));
        const poly = voronoiCell(c, others, q);
        // the frame and the character: chosen by hash here, by fields in the design
        const d = DIRECTIONS[hash(0xd3, i, j) % DIRECTIONS.length], e = [-d[1], d[0]];
        const grid = GRIDS[hash(0xd4, i, j) % GRIDS.length];
        const district = { i, j, site: c, polygon: poly, axis: d, grid: grid.name, blocks: 0, boxes: 0 };
        districts.push(district);

        // arterials: each edge of the polygon between two built districts, made by the lower pair once
        for (let k = 0; k < poly.length; k++) {
            const a = poly[k], b = poly[(k + 1) % poly.length], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
            // the neighbour across this edge: the site whose bisector it lies on
            let best = null, bd = Infinity;
            for (let u = -2; u <= 2; u++) for (let v = -2; v <= 2; v++) {
                if (!u && !v) continue;
                const o = siteOf(i + u, j + v), dd = Math.abs(Math.hypot(m[0] - o[0], m[1] - o[1]) - Math.hypot(m[0] - c[0], m[1] - c[1]));
                if (dd < bd) { bd = dd; best = [i + u, j + v]; }
            }
            if (!best || bd > 1e-3) continue;               // the bounding square's own edge
            const key = [`${i},${j}`, `${best[0]},${best[1]}`].sort().join('|');
            if (arterials.has(key)) continue;
            const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (len < 1) continue;
            arterials.set(key, true);
            const steps = Math.max(1, Math.ceil(len / 60)), points = [];
            for (let s = 0; s <= steps; s++) {
                const x = a[0] + (b[0] - a[0]) * s / steps, z = a[1] + (b[1] - a[1]) * s / steps;
                points.push({ x, z, y: groundAt(seed, x, z) });
            }
            const shape = { kind: 'corridor', width: 34, points };
            flatten(1, shape, 10);
            paint(2, { ...shape, width: 30 });
        }

        // level 3: the grid's lines in the frame, jittered
        const toW = (u, v) => [c[0] + d[0] * u + e[0] * v, c[1] + d[1] * u + e[1] * v];
        const ext = 2 * q;
        const lines = (g, salt) => {
            const out = [];
            for (let k = -Math.ceil(ext / g); k <= Math.ceil(ext / g); k++) out.push(g * (k + grid.jitter * (unit(salt, i, j, k) - 0.5)));
            return out;
        };
        const A = lines(grid.gu, 0xa1), B = lines(grid.gv, 0xa2);
        district.lines = { A, B, avenue: grid.avenue, street: grid.street };
        // crossings' heights: the ground there, to a quarter metre
        const crossing = new Map();
        const yAt = (k, l) => {
            const key = `${k},${l}`;
            let y = crossing.get(key);
            if (y === undefined) { const w = toW(A[k], B[l]); y = Math.round(groundAt(seed, w[0], w[1]) * 4) / 4; crossing.set(key, y); }
            return y;
        };
        const margin = 17 + 3;                                // the arterial's half-width, and a pavement
        const inD = (u, v) => inside(toW(u, v), c, others) >= margin;
        // streets: segments between crossings, clipped at the district's margin (bisection: a spike's clip); an end
        // cut short meets the arterial, as the design's segments end at the border street
        const depth = (u, v) => inside(toW(u, v), c, others) - margin;
        const clip = (u0, v0, u1, v1) => {
            const d0 = depth(u0, v0), d1 = depth(u1, v1);
            if (d0 < 0 && d1 < 0) return null;
            const cut = (iu, iv, ou, ov) => { let a = 0, b = 1; for (let s = 0; s < 30; s++) { const m = (a + b) / 2; if (depth(iu + (ou - iu) * m, iv + (ov - iv) * m) >= 0) a = m; else b = m; } return [iu + (ou - iu) * a, iv + (ov - iv) * a]; };
            const p = d0 >= 0 ? [u0, v0] : cut(u1, v1, u0, v0), r = d1 >= 0 ? [u1, v1] : cut(u0, v0, u1, v1);
            return Math.hypot(r[0] - p[0], r[1] - p[1]) < 8 ? null : [p, r, d0 >= 0, d1 >= 0];
        };
        const street = (width, ka, la, kb, lb) => {
            const s = clip(A[ka], B[la], A[kb], B[lb]);
            if (!s) return;
            const [p, r, pin, rin] = s, wp = toW(...p), wr = toW(...r);
            const ya = yAt(ka, la), yb = yAt(kb, lb);
            const y0 = pin ? ya : Math.round(groundAt(seed, wp[0], wp[1]) * 4) / 4, y1 = rin ? yb : Math.round(groundAt(seed, wr[0], wr[1]) * 4) / 4;
            const shape = { kind: 'corridor', width, points: [{ x: wp[0], z: wp[1], y: y0 }, { x: wr[0], z: wr[1], y: y1 }] };
            flatten(2, shape, 6); paint(2, { ...shape, width: width - 6 }); nStreets++;
        };
        for (let k = 0; k < A.length; k++) for (let l = 0; l + 1 < B.length; l++) street(grid.avenue, k, l, k, l + 1);
        for (let l = 0; l < B.length; l++) for (let k = 0; k + 1 < A.length; k++) street(grid.street, k, l, k + 1, l);

        // blocks: each cell, shrunk by its streets' half-widths, kept when its corners lie inside
        for (let k = 0; k + 1 < A.length; k++) for (let l = 0; l + 1 < B.length; l++) {
            const u0 = A[k] + grid.avenue / 2, u1 = A[k + 1] - grid.avenue / 2, v0 = B[l] + grid.street / 2, v1 = B[l + 1] - grid.street / 2;
            const corners = [inD(u0, v0), inD(u1, v0), inD(u0, v1), inD(u1, v1)], whole = corners.every(Boolean);
            if (!corners.some(Boolean)) continue;
            const mid = toW((u0 + u1) / 2, (v0 + v1) / 2);
            // the terrace: h₀ at its middle on the storey step, held within its crossings' heights
            const ys = [yAt(k, l), yAt(k + 1, l), yAt(k, l + 1), yAt(k + 1, l + 1)];
            const lo = Math.min(...ys), hi = Math.max(...ys);
            let y = Math.round(groundAt(seed, mid[0], mid[1]) / STOREY) * STOREY;
            y = Math.min(hi + 0.15, Math.max(lo + 0.15, y));
            const half = [(u1 - u0) / 2, (v1 - v0) / 2];
            const shape = { kind: 'rect', x: mid[0], z: mid[1], half, axis: d };
            if (whole) { flatten(3, shape, 3); paint(3, shape); }
            nBlocks++; district.blocks++;
            // a few blocks are open: plazas and parks
            if (whole && unit(0xb0, i, j, k, l) < 0.06) { nOpen++; continue; }
            nLots += lotsOf(u0, u1, v0, v1, y, { i, j, k, l }, whole);
        }

        // level 4 and 5: lots along the block's streets, corners first, then massing
        function lotsOf(u0, u1, v0, v1, y, key, whole) {
            const U = u1 - u0, V = v1 - v0, D = Math.min(30, V / 2, U / 2);
            let count = 0;
            const lot = (a0, a1, b0, b1, face, corner, s) => {
                if (!whole) {
                    // a cut block: the lot only when it lies inside, on a terrace of its own
                    if (!(inD(a0, b0) && inD(a1, b0) && inD(a0, b1) && inD(a1, b1))) return;
                    const m = toW((a0 + a1) / 2, (b0 + b1) / 2), shape = { kind: 'rect', x: m[0], z: m[1], half: [(a1 - a0) / 2, (b1 - b0) / 2], axis: d };
                    flatten(3, shape, 3); paint(3, shape);
                }
                count++; if (corner) nCorners++; mass(a0, a1, b0, b1, y, face, corner, [key.i, key.j, key.k, key.l, s]);
            };
            // the four corner lots, each a D × D square (Q6's `one`)
            lot(u0, u0 + D, v0, v0 + D, 0, true, 0); lot(u1 - D, u1, v0, v0 + D, 0, true, 1);
            lot(u0, u0 + D, v1 - D, v1, 0, true, 2); lot(u1 - D, u1, v1 - D, v1, 0, true, 3);
            // along each edge, between the corners: lots of 16–34 m frontage
            const run = (len, place, side) => {
                if (len < 12) return;
                const m = Math.max(1, Math.round(len / (18 + 14 * unit(0xc1, key.i, key.j, key.k, key.l, side))));
                for (let s = 0; s < m; s++) place(len * s / m, len * (s + 1) / m, side * 100 + s);
            };
            run(U - 2 * D, (a, b, s) => lot(u0 + D + a, u0 + D + b, v0, v0 + D, 1, false, s), 1);
            run(U - 2 * D, (a, b, s) => lot(u0 + D + a, u0 + D + b, v1 - D, v1, 1, false, s), 2);
            run(V - 2 * D, (a, b, s) => lot(u0, u0 + D, v0 + D + a, v0 + D + b, 2, false, s), 3);
            run(V - 2 * D, (a, b, s) => lot(u1 - D, u1, v0 + D + a, v0 + D + b, 2, false, s), 4);
            return count;
        }

        function mass(a0, a1, b0, b1, y, face, corner, key) {
            const gap = 0.4;                                  // between neighbours, so faces read
            a0 += gap; a1 -= gap; b0 += gap; b1 -= gap;
            const mid = toW((a0 + a1) / 2, (b0 + b1) / 2);
            const dens = density(mid[0], mid[1]);
            const h = unit(0xe0, ...key), h2 = unit(0xe1, ...key);
            const style = hash(0xe2, ...key) % 4;
            const seedOf = hash(0xe3, ...key);
            const podium = 2 + Math.floor((3 + 5 * dens) * h);
            const push = (p0, p1, q0, q1, base, storeys, part) => {
                if (p1 - p0 < 4 || q1 - q0 < 4 || storeys < 1) return base;
                const w = toW((p0 + p1) / 2, (q0 + q1) / 2), hh = storeys * STOREY;
                boxes.push(w[0], y + base, w[1], (p1 - p0) / 2, hh, (q1 - q0) / 2, d[0], d[1], style, seedOf % 65536, part, 0);
                district.boxes++;
                return base + hh;
            };
            let top = push(a0, a1, b0, b1, 0, podium, 0);
            // a tower where the density allows: corners more often
            if (h2 < dens * (corner ? 1.4 : 0.9) * towers && dens > 0.18) {
                nTowers++;
                let inset = 2.5, storeys = Math.round((10 + 70 * dens * dens * (0.4 + 0.6 * h)) * towers), part = 1;
                const every = 12 + (seedOf % 10);
                while (storeys > 0) {
                    const s = Math.min(every, storeys);
                    const before = top;
                    top = push(a0 + inset, a1 - inset, b0 + inset, b1 - inset, top, s, part++);
                    if (top === before) break;
                    storeys -= s; inset += 1.5 + (seedOf % 3);
                }
                push(a0 + inset + 2, a1 - inset - 2, b0 + inset + 2, b1 - inset - 2, top, 2, 15);   // the crown
            }
        }
    }

    /** Density in [0, 1]: a downtown at the origin, a second north-east, and noise. */
    function density(x, z) {
        const r1 = Math.hypot(x, z), r2 = Math.hypot(x - 1500, z + 1200);
        const core = Math.max(Math.max(0, 1 - r1 / 2200), 0.85 * Math.max(0, 1 - r2 / 1300));
        return Math.min(1, core * (0.55 + 0.6 * noise(x, z, 400, 0xf1)));
    }

    const ms = performance.now() - t0;
    for (const s of stamps) T.checkStamp(s);
    return {
        recipe, seed, districts, stamps,
        boxes: new Float32Array(boxes),
        stats: { districts: districts.length, blocks: nBlocks, open: nOpen, lots: nLots, corners: nCorners, towers: nTowers, streets: nStreets, arterials: arterials.size, boxes: boxes.length / 12, stamps: stamps.length, ms: +ms.toFixed(1) },
    };
}

/** A source: each column gets only the stamps whose reach meets it and its halo. */
export function stampSource(stamps) {
    const by = new Map();
    for (const s of stamps) {
        const sh = s.shape, f = s.falloff + 2;
        let x0, x1, z0, z1;
        if (sh.kind === 'rect') { const r = Math.hypot(sh.half[0], sh.half[1]); x0 = sh.x - r; x1 = sh.x + r; z0 = sh.z - r; z1 = sh.z + r; }
        else { x0 = Math.min(...sh.points.map(p => p.x)) - sh.width / 2; x1 = Math.max(...sh.points.map(p => p.x)) + sh.width / 2; z0 = Math.min(...sh.points.map(p => p.z)) - sh.width / 2; z1 = Math.max(...sh.points.map(p => p.z)) + sh.width / 2; }
        for (let cx = Math.floor((x0 - f) / L); cx <= Math.floor((x1 + f) / L); cx++) for (let cz = Math.floor((z0 - f) / L); cz <= Math.floor((z1 + f) / L); cz++) {
            const k = `${cx},${cz}`;
            if (!by.has(k)) by.set(k, []);
            by.get(k).push(s);
        }
    }
    const none = [];
    return c => by.get(`${c.x},${c.z}`) ?? none;
}
