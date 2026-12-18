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

/** G2's buildings: towers stepping in under a crown; mid-rise blocks with a crown; low houses. */
export const MASSING = [
    { podium: [2, 6], tower: { share: 0.6, corner: 1.5, storeys: [6, 40], every: 8, inset: 3, setback: 2 }, crown: { storeys: 2, inset: 2 }, least: 6, styles: [{ style: 0, weight: 2 }, { style: 1, weight: 1 }] },
    { podium: [3, 10], crown: { storeys: 1, inset: 3 }, least: 4, styles: [{ style: 2, weight: 1 }] },
    { podium: [1, 3], least: 3, styles: [{ style: 3, weight: 1 }, { style: 4, weight: 1 }] },
];

/**
 * G2's fixture (format 2): the same districts and grids with lots in both, the first with corners and plazas, the second
 * (superblocks) skipping corners; three massing rules; density from the layout's own noise.
 */
export function lotsRecipe(over = {}) {
    const base = districtRecipe();
    return {
        ...base, format: 2,
        noises: [{ lattice: 2048, octaves: 2, gain: 0.5, salt: 0x10751 }],
        grids: [
            { ...base.grids[0], lots: { depth: 30, width: 18, jitter: 0.4, least: 10, gap: 5, open: 0.08, corners: 'one', massing: [{ rule: 0, weight: 3 }, { rule: 1, weight: 1 }] } },
            { ...base.grids[1], lots: { depth: 40, width: 24, jitter: 0.3, least: 12, gap: 4.5, corners: 'skip', massing: [{ rule: 1, weight: 1 }, { rule: 2, weight: 1 }] } },
        ],
        massing: MASSING,
        density: 'noise:0',
        storey: 3.5,
        terrace: { falloff: 1.5, curb: 0.25 },
        ...over,
    };
}

/** DH13's first fixture: a flat grid of towers, Manhattan's long blocks on a plain (§1's contrasting fixtures). */
export function towersRecipe() {
    return {
        format: 2, priority: 1000,
        lattice: { columns: 2, jitter: 0.5 },
        directions: [[1, 0], [0.6, 0.8]],
        grids: [{ gu: 260, gv: 80, jitter: 0.05, avenue: { every: 3, width: 30 }, street: { width: 18 }, weight: 1,
            lots: { depth: 30, width: 20, jitter: 0.2, least: 12, gap: 4, open: 0.05, corners: 'one', massing: [{ rule: 0, weight: 1 }] } }],
        arterial: { width: 40, gap: 8, kind: 1, rank: 1 },
        falloff: 6, step: 0.25,
        massing: [{ podium: [3, 8], tower: { share: 0.9, storeys: [20, 80], every: 10, inset: 2, setback: 1.5 }, crown: { storeys: 3, inset: 2 }, least: 8, styles: [{ style: 0, weight: 1 }, { style: 1, weight: 1 }] }],
        storey: 3.75,
        terrace: { falloff: 1, curb: 0.25 },
    };
}

/** DH13's second fixture: a hill town, small blocks of low houses whose terraces step down the hills. */
export function hillTownRecipe() {
    return {
        format: 2, priority: 1000,
        lattice: { columns: 1, jitter: 0.7 },
        directions: [[1, 0], [0.8, 0.6], [0.6, -0.8], [0, 1]],
        grids: [{ gu: 70, gv: 46, jitter: 0.25, avenue: { every: 5, width: 12 }, street: { width: 8 }, weight: 1,
            lots: { depth: 14, width: 11, jitter: 0.5, least: 6, gap: 3.5, corners: 'one', massing: [{ rule: 0, weight: 3 }, { rule: 1, weight: 1 }] } }],
        arterial: { width: 16, gap: 4, kind: 1, rank: 1 },
        falloff: 4, step: 0.25,
        massing: [
            { podium: [1, 2], least: 3, styles: [{ style: 5, weight: 1 }] },
            { podium: [2, 3], crown: { storeys: 1, inset: 1.5 }, least: 3, styles: [{ style: 6, weight: 1 }, { style: 7, weight: 1 }] },
        ],
        storey: 3,
        terrace: { falloff: 1, curb: 0.125 },
    };
}

/** The fixture's six sites (as the terrain's goldens) and four columns at each: 24 columns to the ends of i64. */
export { C };

/** A regular lattice: jitter 0, so every four sites about a square lie on one circle (the tie rule's case). */
export const regularRecipe = () => districtRecipe({ lattice: { columns: 1, jitter: 0 } });

/** The layout of a recipe on a ground. */
export const makeDistricts = (city, recipe = districtRecipe(), ground = GROUND, extra = {}) =>
    new city.DistrictLayout({ recipe, seed: SEED, ground, ...extra });

/**
 * Everything a column gives, as text with every float written by its bits: its records, roads and stamps, `covers` at
 * 64 points, its bounds, and the district of its own square. Hashed for DH1, DH3 and DH4. G1's records print as they
 * did in 1.3.6; G2's (a block's terrace, lots, boxes, terraces' rect stamps) only where a recipe lays lots; Y1's slabs
 * only where it stacks decks; Y2's block slabs and pillars only where it holds halls or a roof.
 */
export function columnText(lay, column, L = 1024) {
    const dv = new DataView(new ArrayBuffer(8));
    const f = v => { dv.setFloat64(0, v); return dv.getBigUint64(0).toString(16); };
    const fs = a => Array.from(a, f).join(',');
    const k = q => `${q.i}:${q.j}`;
    const sk = s => `${k(s.district)}/${s.axis}/${s.line}/${s.segment}`;
    const cell = lay.cell(column), out = [];
    for (const a of cell.arterials) out.push(`A ${k(a.key.a)} ${k(a.key.b)} ${a.key.piece} ${f(a.width)} ${fs(a.points)}`);
    for (const s of cell.streets) out.push(`S ${k(s.key.district)} ${s.key.axis} ${s.key.line} ${s.key.segment} ${s.avenue} ${f(s.width)} ${fs(s.points)}`);
    for (const b of cell.blocks) out.push(`B ${k(b.key.district)} ${b.key.n} ${b.key.l} ${b.rows} ${b.whole} ${f(b.x)} ${f(b.z)} ${fs(b.axis)} ${fs(b.half)}${b.y !== undefined ? ` y${f(b.y)}` : ''}${b.open !== undefined ? ` o${b.open}` : ''}`);
    for (const t of cell.lots ?? []) {
        const q = t.key;
        out.push(`L ${k(q.district)} ${q.n} ${q.l} ${q.side} ${q.s} ${f(t.x)} ${f(t.z)} ${f(t.y)} ${fs(t.axis)} ${fs(t.half)} ${t.whole} ${t.faces} ${sk(t.street)} ${fs(t.gate)} ${t.rule} ${t.style} ${t.seed}`);
    }
    for (const x of cell.boxes ?? []) {
        const q = x.key;
        out.push(`X ${k(q.district)} ${q.n} ${q.l} ${q.side} ${q.s} ${q.part} ${f(x.x)} ${f(x.y)} ${f(x.z)} ${fs(x.half)} ${fs(x.axis)} ${x.style} ${x.seed}`);
    }
    for (const y of cell.slabs ?? []) {
        const q = y.key;
        out.push(`Y ${k(q.district)} ${q.deck} ${q.street ? sk(q.street) : `b/${q.block.n}/${q.block.l}/${q.block.as}`} ${f(y.x)} ${f(y.y)} ${f(y.z)} ${fs(y.half)} ${fs(y.axis)} ${y.style} ${y.seed}`);
    }
    for (const p of cell.pillars ?? []) {
        const q = p.key;
        out.push(`P ${k(q.district)} ${q.n} ${q.l} ${q.i} ${q.j} ${f(p.x)} ${f(p.y)} ${f(p.z)} ${fs(p.half)} ${fs(p.axis)} ${p.style} ${p.seed}`);
    }
    for (const r of lay.roads(column)) out.push(`R ${r.id} ${r.rank} ${r.kind} ${r.anchor.x},${r.anchor.z} ${f(r.from)} ${f(r.step)} ${fs(r.span)} ${f(r.width)} ${r.words.join(',')}`);
    for (const s of lay.stamps(column)) {
        const sh = s.shape;
        if (sh.kind === 'rect') out.push(`T ${s.id} ${s.priority} ${s.anchor.x},${s.anchor.z} ${f(s.falloff)} ${s.op} rect ${f(sh.x)} ${f(sh.z)} ${fs(sh.half)} ${fs(sh.axis)} ${f(s.amount)}`);
        else out.push(`T ${s.id} ${s.priority} ${s.anchor.x},${s.anchor.z} ${f(s.falloff)} ${s.op} ${f(sh.width)} ${sh.points.map(p => `${f(p.x)}/${f(p.y)}/${f(p.z)}`).join(',')}`);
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

/** DH1's columns of G2's fixture (lots, buildings, terraces): two at each of the six sites, near 0 to the ends of i64. */
export const LOTS_COLUMNS = [C.A, C.C, C.E, C.F, C.G, C.M].flatMap(s => [[0n, 0n], [1n, -1n]].map(([dx, dz]) => ({ x: s.x + dx, z: s.z + dz })));

/**
 * A column's hash: its text and its square's district's, ASCII bytes (no TextEncoder: every engine has this). Y1: the
 * district's stack too, where it has one.
 */
export function columnHash(lay, column, sha256) {
    const key = districtOf(column, 2), stack = lay.stack ? lay.stack(key) : null;
    const t = columnText(lay, column) + '\n' + districtText(lay.district(key)) + (stack ? ` S ${stack.lo} ${stack.hi}` : '');
    const b = new Uint8Array(t.length);
    for (let i = 0; i < t.length; i++) b[i] = t.charCodeAt(i);
    return sha256(b);
}

// ---------------------------------------------------------------------------------------------------------------
// Y1 (docs/city-deck-design.md §1's contrasting fixtures, §6.11)

/** Y1's lattice: decks every 3 storeys from 0 m, slabs 1.5 m thick, 4.5 m clear of the ground under them. */
export const DECK_LATTICE = { datum: 0, pitch: 3, slab: 1.5, clearance: 4.5, style: 8 };

/**
 * Y1's fixture on the hills (format 3): G2's lots with stacks on both grids, the first opening three avenues in four as
 * canyons, the depth from the layout's second noise. Its stacks start at their sites' ground, so their lower decks end
 * where the ground rises: the undercity that makes itself (the study's §5.3). Its towers may stand without a podium, so
 * a base is wider than its lot's first box (§6.11's covers row).
 */
export function decksRecipe(over = {}) {
    const base = lotsRecipe();
    return {
        ...base, format: 3,
        massing: [{ ...MASSING[0], podium: [0, 6] }, ...MASSING.slice(1)],
        noises: [...base.noises, { lattice: 4096, octaves: 2, gain: 0.5, salt: 0xdec5 }],
        grids: [
            { ...base.grids[0], decks: { count: [4, 10], canyons: { share: 0.75, kept: [0, 3] } } },
            { ...base.grids[1], decks: { count: [2, 6] } },
        ],
        decks: DECK_LATTICE, depth: 'noise:1',
        ...over,
    };
}

/** Y1's deep stack on flat bedrock: DH13's towers with 12–20 decks and canyons, Coruscant's undercity. */
export function coruscantRecipe(over = {}) {
    const base = towersRecipe();
    return {
        ...base, format: 3,
        noises: [{ lattice: 2048, octaves: 2, gain: 0.5, salt: 0xc0a5 }],
        grids: [{ ...base.grids[0], decks: { count: [12, 20], canyons: { kept: [0, 6] } } }],
        decks: { ...DECK_LATTICE, datum: 1 }, depth: 'noise:0',
        ...over,
    };
}

// ---------------------------------------------------------------------------------------------------------------
// Y2 (docs/city-deck-design.md §6.11's rows for Y2)

/** Y2's halls, one rule a grid: one to four decks tall in the first grid's blocks, two or three in the second's. */
export const HALLS = [
    { share: 0.3, levels: [1, 4], pillars: { spacing: 12, half: 0.75, style: 9 } },
    { share: 0.45, levels: [2, 3], pillars: { spacing: 15, half: 1, style: 10 } },
];

/** Y2's halls on the hills: Y1's decks with a hall rule in each grid, open-topped. */
export function hallsRecipe(over = {}) {
    const base = decksRecipe();
    return { ...base, grids: base.grids.map((g, i) => ({ ...g, decks: { ...g.decks, halls: HALLS[i] } })), ...over };
}

/** Y2's roof on the hills: the halls under a roof, which closes each stack's top deck over the blocks it clears. */
export const roofedRecipe = (over = {}) => hallsRecipe({ roof: true, ...over });

/** Y2's Trantor: Y1's deep stack on flat bedrock under a roof, with halls two to six decks tall. */
export function trantorRecipe(over = {}) {
    const base = coruscantRecipe();
    return {
        ...base, roof: true,
        grids: base.grids.map(g => ({ ...g, decks: { ...g.decks, halls: { share: 0.3, levels: [2, 6], pillars: { spacing: 14, half: 1, style: 9 } } } })),
        ...over,
    };
}
