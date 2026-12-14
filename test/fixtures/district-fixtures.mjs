// The district layout's test fixtures (docs/city-district-design.md §9, G1): one recipe on the terrain fixture's hills,
// two grids (one dropping streets into superblocks), three directions, a lattice of 2 columns with jitter 0.8; and a
// regular lattice (jitter 0) for the tie rule, where every four sites around a square lie on one circle.

import { C, RECIPE as HILLS, SEED, SRC } from './terrain-fixtures.mjs';

export const SEED_D = SEED;
export const GROUND = { recipe: HILLS, stamps: SRC };

export function districtRecipe(over = {}) {
    return {
        format: 1, priority: 1000,
        lattice: { columns: 2, jitter: 0.8, keep: 0.85 },
        directions: [[1, 0], [0.8, 0.6], [0.6, -0.8]],
        grids: [
            { gu: 120, gv: 80, jitter: 0.2, avenue: { every: 4, width: 24 }, street: { width: 14 }, weight: 2 },
            { gu: 200, gv: 90, jitter: 0.1, avenue: { every: 3, width: 30 }, street: { width: 12 }, drop: 0.5, least: 20, weight: 1 },
        ],
        arterial: { width: 36, gap: 6, kind: 1, rank: 1 },
        falloff: 8, step: 0.25,
        ...over,
    };
}

/** A flat ground in 1,024 m columns: cheap heights, for DH5's thousand districts. */
export const FLAT = { recipe: { ...HILLS, layers: [] }, stamps: () => [] };

/** The fixture's six sites (as the terrain's goldens) and four columns at each: 24 columns to the ends of i64. */
export { C };

/** A regular lattice: jitter 0, so every four sites about a square lie on one circle (the tie rule's case). */
export const regularRecipe = () => districtRecipe({ lattice: { columns: 1, jitter: 0 } });

/** The layout of a recipe on a ground. */
export const makeDistricts = (city, recipe = districtRecipe(), ground = GROUND, extra = {}) =>
    new city.DistrictLayout({ recipe, seed: SEED, ground, ...extra });

/**
 * Everything a column gives, as text with every float written by its bits: its records, roads and stamps, `covers` at
 * 64 points, its bounds, and the district of its own square. Hashed for DH1, DH3 and DH4.
 */
export function columnText(lay, column, L = 1024) {
    const dv = new DataView(new ArrayBuffer(8));
    const f = v => { dv.setFloat64(0, v); return dv.getBigUint64(0).toString(16); };
    const fs = a => Array.from(a, f).join(',');
    const k = q => `${q.i}:${q.j}`;
    const cell = lay.cell(column), out = [];
    for (const a of cell.arterials) out.push(`A ${k(a.key.a)} ${k(a.key.b)} ${a.key.piece} ${f(a.width)} ${fs(a.points)}`);
    for (const s of cell.streets) out.push(`S ${k(s.key.district)} ${s.key.axis} ${s.key.line} ${s.key.segment} ${s.avenue} ${f(s.width)} ${fs(s.points)}`);
    for (const b of cell.blocks) out.push(`B ${k(b.key.district)} ${b.key.n} ${b.key.l} ${b.rows} ${b.whole} ${f(b.x)} ${f(b.z)} ${fs(b.axis)} ${fs(b.half)}`);
    for (const r of lay.roads(column)) out.push(`R ${r.id} ${r.rank} ${r.kind} ${r.anchor.x},${r.anchor.z} ${f(r.from)} ${f(r.step)} ${fs(r.span)} ${f(r.width)} ${r.words.join(',')}`);
    for (const s of lay.stamps(column)) {
        const sh = s.shape;
        out.push(`T ${s.id} ${s.priority} ${s.anchor.x},${s.anchor.z} ${f(s.falloff)} ${s.op} ${f(sh.width)} ${sh.points.map(p => `${f(p.x)}/${f(p.y)}/${f(p.z)}`).join(',')}`);
    }
    const cov = [];
    for (let q = 0; q < 64; q++) cov.push(lay.covers(column, ((q * 37) % 64) * (L / 64) + 3.5, q * (L / 64) + 7.25));
    out.push(`C ${cov.join('')}`);
    out.push(`H ${fs(lay.bounds(column))}`);
    return out.join('\n');
}

/** The district holding a column's square, keyed by Q. */
export const districtOf = (column, Q) => {
    const fd = (a, m) => { const r = ((a % m) + m) % m; return (a - r) / m; };
    return { i: fd(column.x, BigInt(Q)), j: fd(column.z, BigInt(Q)) };
};

/** A district's public fields as text, floats by bits. */
export function districtText(d) {
    const dv = new DataView(new ArrayBuffer(8));
    const f = v => { dv.setFloat64(0, v); return dv.getBigUint64(0).toString(16); };
    return `D ${d.key.i}:${d.key.j} ${d.anchor.x},${d.anchor.z} ${d.built} ${f(d.x)} ${f(d.z)} ${d.axis.map(f)} ${d.grid} `
        + `${d.neighbours.map(q => `${q.i}:${q.j}`).join(',')} ${Array.from(d.vertices, f).join(',')}`;
}

/** DH1's 24 columns: four at each of the terrain's six sites, near 0 to the ends of i64. */
export const COLUMNS = (() => {
    const offsets = [[0n, 0n], [1n, 0n], [1n, -1n], [2n, -1n]];
    return [C.A, C.C, C.E, C.F, C.G, C.M].flatMap(s => offsets.map(([dx, dz]) => ({ x: s.x + dx, z: s.z + dz })));
})();

/** A column's hash: its text and its square's district's, ASCII bytes (no TextEncoder: every engine has this). */
export function columnHash(lay, column, sha256) {
    const t = columnText(lay, column) + '\n' + districtText(lay.district(districtOf(column, 2)));
    const b = new Uint8Array(t.length);
    for (let i = 0; i < t.length; i++) b[i] = t.charCodeAt(i);
    return sha256(b);
}
