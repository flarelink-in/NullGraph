// The district recipe's checks (docs/city-district-design.md §6.9, "The recipe's checks (G1)"; §6.10, "Recipe checks
// (G2)"; docs/city-deck-design.md §6.11, "Recipe checks (Y1)"): each refusal names the field and the way out, before any
// work.

import type { TerrainRecipe } from '../../terrain/types';
import type { DistrictCaps, DistrictRecipe, MassingRule } from './types';

/**
 * 3: Y1's decks. A recipe of format 1 is read as 1.3.6 read it, and holds none of G2's fields; one of format 2 as 1.3.9
 * read it, and holds none of Y1's.
 */
export const DISTRICT_FORMAT = 3;
export const DEFAULT_DISTRICT_CAPS: Readonly<DistrictCaps> = { districts: 64, streets: 8192, blocks: 8192, lots: 1024, boxes: 65536 };
const UNIT = 9.5367431640625e-7;           // 2^−20
const MAX_STOREYS = 400;
const MAX_DECKS = 400;
const MM = 0.001;
const HEIGHT_LIMIT = 131072;               // 2^17 m: a deck's plane is an f32 on the 2^−6 grid within it

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const fail = (msg: string): never => { throw new RangeError(`DistrictLayout: recipe ${msg}`); };
/** Exact: halving and doubling by 2 round nothing. */
function isPow2(v: number): boolean {
    if (!(v > 0) || !Number.isFinite(v)) return false;
    let x = v;
    while (x >= 2) x = x / 2;
    while (x < 1) x = x * 2;
    return x === 1;
}

/** The recipe, or a refusal. */
export function checkDistrictRecipe(r: DistrictRecipe, ground: TerrainRecipe): DistrictRecipe {
    if (!r || typeof r !== 'object') fail('is not an object.');
    if (r.format !== 1 && r.format !== 2 && r.format !== DISTRICT_FORMAT) fail(`format ${String(r.format)} is not 1, 2 or 3; this build reads format 1 (districts, streets and blocks), 2 (lots and buildings too) and 3 (decks too).`);
    if (!Number.isInteger(r.priority) || r.priority < -2147483648 || r.priority > 2147483647) fail(`priority ${String(r.priority)} is not an i32.`);
    const lat = r.lattice;
    if (!lat || typeof lat !== 'object') fail('has no lattice.');
    if (!Number.isInteger(lat.columns) || lat.columns < 1 || lat.columns > 4) fail(`lattice.columns ${String(lat.columns)} is not an integer from 1 to 4 (a district square of 1,024–4,096 m at 1,024 m columns).`);
    if (!finite(lat.jitter) || lat.jitter < 0 || lat.jitter > 1) fail(`lattice.jitter ${String(lat.jitter)} is not in [0, 1].`);
    if (lat.keep !== undefined && (!finite(lat.keep) || lat.keep < 0 || lat.keep > 1)) fail(`lattice.keep ${String(lat.keep)} is not in [0, 1].`);
    checkBands('lattice', lat.where);
    if (!Array.isArray(r.directions) || r.directions.length < 1 || r.directions.length > 16) fail('directions must hold 1 to 16 unit vectors.');
    r.directions.forEach((d, i) => {
        if (!Array.isArray(d) || d.length !== 2 || !finite(d[0]) || !finite(d[1])) fail(`directions[${i}] is not two finite numbers.`);
        if (!(Math.abs((d[0] * d[0] + d[1] * d[1]) - 1) <= UNIT)) fail(`directions[${i}] (${d[0]}, ${d[1]}) is not a unit vector within 2^-20.`);
    });
    if (r.direction !== undefined && (typeof r.direction !== 'string' || r.direction.length === 0)) fail('direction names no field.');
    if (r.character !== undefined && (typeof r.character !== 'string' || r.character.length === 0)) fail('character names no field.');
    if (!Array.isArray(r.grids) || r.grids.length < 1 || r.grids.length > 16) fail('grids must hold 1 to 16 grid rules.');
    let total = 0;
    r.grids.forEach((g, i) => {
        const w = `grids[${i}]`;
        if (!finite(g.gu) || !(g.gu > 0) || !finite(g.gv) || !(g.gv > 0)) fail(`${w}: gu and gv must be metres > 0.`);
        if (!finite(g.jitter) || g.jitter < 0 || g.jitter >= 1) fail(`${w}.jitter ${String(g.jitter)} is not in [0, 1).`);
        if (!g.avenue || !Number.isInteger(g.avenue.every) || g.avenue.every < 1) fail(`${w}.avenue.every ${String(g.avenue?.every)} is not an integer ≥ 1.`);
        if (!finite(g.avenue.width) || !(g.avenue.width > 0)) fail(`${w}.avenue.width is not metres > 0.`);
        if (!g.street || !finite(g.street.width) || !(g.street.width > 0)) fail(`${w}.street.width is not metres > 0.`);
        for (const [part, o] of [['avenue', g.avenue], ['street', g.street]] as const) {
            for (const f of ['kind', 'rank'] as const) {
                const v = o[f];
                if (v !== undefined && (!Number.isInteger(v) || v < 0 || v > 255)) fail(`${w}.${part}.${f} ${String(v)} is not a u8.`);
            }
        }
        if (g.drop !== undefined && (!finite(g.drop) || g.drop < 0 || g.drop >= 1)) fail(`${w}.drop ${String(g.drop)} is not in [0, 1).`);
        if (g.least !== undefined && (!finite(g.least) || g.least < 0)) fail(`${w}.least ${String(g.least)} is not metres ≥ 0.`);
        if (!finite(g.weight) || g.weight < 0) fail(`${w}.weight ${String(g.weight)} is not ≥ 0.`);
        total = total + g.weight;
        // a block between two lines keeps at least 1 m: the lines' least spacing exceeds the widest line by that
        const widest = Math.max(g.avenue.width, g.street.width);
        if (!(g.gu * (1 - g.jitter) >= widest + 1) || !(g.gv * (1 - g.jitter) >= g.street.width + 1)) {
            fail(`${w}: lines can come closer than their widths plus 1 m (gu·(1 − jitter) ${g.gu * (1 - g.jitter)} m, gv·(1 − jitter) ${g.gv * (1 - g.jitter)} m); widen the spacing or narrow the streets.`);
        }
        const half = blockHalfDiagonal(g);
        if (!(half < ground.cellSize)) fail(`${w}: a block's half-diagonal, ${half} m, is not below the ground's column, ${ground.cellSize} m (K3); make the grid finer.`);
    });
    if (!(total > 0)) fail('grids\' weights sum to 0; give one a weight > 0.');
    const a = r.arterial;
    if (!a || !finite(a.width) || !(a.width > 0) || !finite(a.gap) || a.gap < 0) fail('arterial needs a width > 0 and a gap ≥ 0, in metres.');
    if (!Number.isInteger(a.kind) || a.kind < 0 || a.kind > 255 || !Number.isInteger(a.rank) || a.rank < 0 || a.rank > 255) fail('arterial.kind and arterial.rank must be u8s.');
    if (!finite(r.falloff) || r.falloff < 0) fail(`falloff ${String(r.falloff)} is not metres ≥ 0.`);
    if (!finite(r.step) || !isPow2(r.step) || r.step < 1 / 64 || r.step > 8) fail(`step ${String(r.step)} is not a power of two from 2^-6 to 8 m.`);
    for (const [name, v] of Object.entries(r.caps ?? {})) {
        if (!(name in DEFAULT_DISTRICT_CAPS)) fail(`caps.${name} is not a cap; the caps are ${Object.keys(DEFAULT_DISTRICT_CAPS).join(', ')}.`);
        if (!Number.isInteger(v) || (v as number) < 1) fail(`caps.${name} ${String(v)} is not a positive integer.`);
    }
    (r.noises ?? []).forEach((n, i) => {
        if (!isPow2(n.lattice) || !Number.isInteger(n.octaves) || n.octaves < 1 || n.octaves > 8 || !finite(n.gain) || !(n.gain > 0) || n.gain > 1 || !Number.isInteger(n.salt) || n.salt < 0 || n.salt > 0xffffffff) {
            fail(`noises[${i}] needs a power-of-two lattice, 1–8 octaves, a gain in (0, 1] and a u32 salt.`);
        }
    });
    checkLots(r, ground);
    checkDecks(r);
    return r;
}

/** Whether the recipe lays lots: some grid has a lot rule (format 2). */
export const hasLots = (r: DistrictRecipe): boolean => r.grids.some(g => g.lots !== undefined);

/** Whether the recipe stacks decks: some grid has a deck rule (format 3, Y1). */
export const hasDecks = (r: DistrictRecipe): boolean => r.format >= 3 && r.grids.some(g => g.decks !== undefined);

/** Y1: the most decks any grid's stack can hold, for the bounds (docs/city-deck-design.md §6.11). */
export function deepestStack(r: DistrictRecipe): number {
    let most = 0;
    for (const g of r.grids) if (g.decks) most = Math.max(most, g.decks.count[1]);
    return most;
}

/** Y1: the widest line, avenue or street, of any grid: how far another district's bed can reach past its border. */
export function widestLine(r: DistrictRecipe): number {
    let most = 0;
    for (const g of r.grids) most = Math.max(most, g.avenue.width, g.street.width);
    return most;
}

/** Y1: a massing rule's last part: its sections, then its crown. Below 128, so a base (128) follows it. */
export function lastPart(m: MassingRule): number {
    return (m.tower ? Math.ceil(m.tower.storeys[1] / m.tower.every) : 0) + (m.crown ? 1 : 0);
}

/** Storeys of the tallest building any massing rule allows: the bounds' term (§6.10, K4). */
export function tallestStoreys(r: DistrictRecipe): number {
    let most = 0;
    for (const m of r.massing ?? []) most = Math.max(most, m.podium[1] + (m.tower ? m.tower.storeys[1] : 0) + (m.crown ? m.crown.storeys : 0));
    return most;
}

/** A multiple of 2^−6 m: its product with 64 is exact, an integer. */
const on64 = (v: number): boolean => Number.isInteger(v * 64);

/**
 * G2's rows (§6.10). Format 1 holds none of them. In format 2, each grid's lots and each massing rule; the storey and the
 * terrace; and the terraces' reach (K3) and their ground's exactness (K18): a terrace's kerb stays within its streets'
 * and the arterials' half-widths, and within half the gap between buildings less the finest triangle's diagonal, so no
 * other terrace reaches a sample beside a footprint.
 */
function checkLots(r: DistrictRecipe, ground: TerrainRecipe): void {
    const lotted = r.grids.findIndex(g => g.lots !== undefined);
    if (r.format === 1) {
        const late = lotted >= 0 ? `grids[${lotted}].lots` : r.massing !== undefined ? 'massing' : r.density !== undefined ? 'density' : r.storey !== undefined ? 'storey' : r.terrace !== undefined ? 'terrace' : undefined;
        if (late !== undefined) fail(`format 1 has no ${late}: lots and buildings are format 2's; set format 2.`);
        return;
    }
    const rules = r.massing;
    if (rules !== undefined) {
        if (!Array.isArray(rules) || rules.length < 1 || rules.length > 64) fail('massing must hold 1 to 64 rules.');
        rules.forEach((m, i) => checkMassing(m, `massing[${i}]`));
    }
    if (r.density !== undefined && (typeof r.density !== 'string' || r.density.length === 0)) fail('density names no field.');
    if (r.storey !== undefined && (!finite(r.storey) || !(r.storey > 0) || r.storey > 64 || !on64(r.storey))) {
        fail(`storey ${String(r.storey)} is not a multiple of 2^-6 m from 2^-6 to 64 m.`);
    }
    const t = r.terrace;
    if (t !== undefined) {
        if (!t || typeof t !== 'object' || !finite(t.falloff) || t.falloff < 0) fail(`terrace.falloff ${String(t?.falloff)} is not metres ≥ 0.`);
        if (!finite(t.curb) || t.curb < 0 || t.curb > 64 || !on64(t.curb)) fail(`terrace.curb ${String(t.curb)} is not a multiple of 2^-6 m from 0 to 64 m.`);
    }
    if (lotted < 0) return;
    if (rules === undefined) return fail(`grids[${lotted}] has lots, but the recipe has no massing rules; give massing.`);
    if (r.storey === undefined) return fail(`grids[${lotted}] has lots, but the recipe has no storey; give one, in metres.`);
    if (t === undefined) return fail(`grids[${lotted}] has lots, but the recipe has no terrace; give its falloff and curb.`);
    if (r.priority > 2147483646) fail(`priority ${r.priority} leaves no i32 for the terraces at priority + 1; lower it.`);
    const R = rules, T = t;
    const L = ground.cellSize, halo = L / ground.tileQuads, sK = L / ((1 << ground.finestLevel) * ground.tileQuads);
    const diagonal = Math.SQRT2 * sK;
    r.grids.forEach((g, i) => {
        const lr = g.lots, w = `grids[${i}].lots`;
        if (lr === undefined) return;
        if (!lr || typeof lr !== 'object') fail(`${w} is not a lot rule.`);
        for (const f of ['depth', 'width', 'least', 'gap'] as const) {
            if (!finite(lr[f]) || !(lr[f] > 0)) fail(`${w}.${f} ${String(lr[f])} is not metres > 0.`);
        }
        if (!finite(lr.jitter) || lr.jitter < 0 || lr.jitter >= 1) fail(`${w}.jitter ${String(lr.jitter)} is not in [0, 1).`);
        if (lr.open !== undefined && (!finite(lr.open) || lr.open < 0 || lr.open >= 1)) fail(`${w}.open ${String(lr.open)} is not in [0, 1).`);
        if (lr.corners !== 'one' && lr.corners !== 'skip') fail(`${w}.corners ${String(lr.corners)} is not 'one' or 'skip'.`);
        if (!Array.isArray(lr.massing) || lr.massing.length < 1 || lr.massing.length > 16) fail(`${w}.massing must name 1 to 16 rules.`);
        let sum = 0;
        lr.massing.forEach((m, k) => {
            if (!Number.isInteger(m?.rule) || m.rule < 0 || m.rule >= R.length) fail(`${w}.massing[${k}].rule ${String(m?.rule)} is not an index into massing (${R.length} rules).`);
            if (!finite(m.weight) || m.weight < 0) fail(`${w}.massing[${k}].weight ${String(m.weight)} is not ≥ 0.`);
            sum = sum + m.weight;
        });
        if (!(sum > 0)) fail(`${w}.massing's weights sum to 0; give one a weight > 0.`);
        // K3: a terrace's stamp reaches no farther than its block, its falloff included, within L − L/N of its owner
        const reach = blockHalfDiagonal(g) + T.falloff;
        if (!(reach < L - halo)) fail(`grids[${i}]: a block's terrace may reach ${reach} m from its middle, not below the ground's column less its halo, ${L - halo} m (K3); make the grid finer or the falloff shorter.`);
        // Q17: a kerb within the narrowest street's half-width, and within the arterial's half-width and gap
        const kerb = Math.min(g.avenue.width / 2, g.street.width / 2, r.arterial.width / 2 + r.arterial.gap);
        if (!(T.falloff <= kerb)) fail(`terrace.falloff ${T.falloff} m is wider than grids[${i}]'s narrowest half-street, or the arterial's half-width and gap, ${kerb} m; a terrace would reach past its street's middle.`);
        // K18: half the gap between buildings holds a neighbour's kerb and the finest triangle's diagonal
        const need = T.falloff + diagonal + MM;
        if (!(lr.gap / 2 >= need)) fail(`${w}.gap ${lr.gap} m is narrower than twice the terrace's falloff and the finest triangle's diagonal, plus 1 mm, ${2 * need} m; a neighbouring lot's terrace would reach under a footprint (K18). Widen the gap.`);
    });
}

/**
 * Y1's rows (docs/city-deck-design.md §6.11). Formats 1 and 2 hold none of them. In format 3, the lattice and the depth
 * field, required when a grid has decks; and each decked grid's lots, its room for the gap between its slabs and its
 * buildings, its count, its canyons, and its massing's parts below 128. Y2's: each grid's halls, and the roof.
 */
function checkDecks(r: DistrictRecipe): void {
    const decked = r.grids.findIndex(g => g.decks !== undefined);
    if (r.format !== DISTRICT_FORMAT) {
        const late = decked >= 0 ? `grids[${decked}].decks` : r.decks !== undefined ? 'decks' : r.depth !== undefined ? 'depth' : r.roof !== undefined ? 'roof' : undefined;
        if (late !== undefined) fail(`format ${r.format} has no ${late}: decks are format 3's; set format 3.`);
        return;
    }
    const d = r.decks;
    if (d !== undefined) {
        if (!d || typeof d !== 'object') fail('decks is not a deck lattice.');
        if (!finite(d.datum) || !on64(d.datum) || !(Math.abs(d.datum) < HEIGHT_LIMIT)) fail(`decks.datum ${String(d.datum)} is not a multiple of 2^-6 m within ±2^17 m.`);
        if (!Number.isInteger(d.pitch) || d.pitch < 1 || d.pitch > MAX_STOREYS) fail(`decks.pitch ${String(d.pitch)} is not a whole number of storeys from 1 to ${MAX_STOREYS}.`);
        if (!finite(d.slab) || !(d.slab > 0) || !on64(d.slab)) fail(`decks.slab ${String(d.slab)} is not a multiple of 2^-6 m above 0.`);
        if (!finite(d.clearance) || !(d.clearance > 0) || !on64(d.clearance) || !(d.clearance < HEIGHT_LIMIT)) fail(`decks.clearance ${String(d.clearance)} is not a multiple of 2^-6 m above 0 and below 2^17 m.`);
        if (!Number.isInteger(d.style) || d.style < 0 || d.style > 255) fail(`decks.style ${String(d.style)} is not a u8.`);
    }
    if (r.depth !== undefined && (typeof r.depth !== 'string' || r.depth.length === 0)) fail('depth names no field.');
    if (r.roof !== undefined && typeof r.roof !== 'boolean') fail(`roof ${String(r.roof)} is not a boolean.`);
    if (decked < 0) return;
    if (d === undefined) return fail(`grids[${decked}] has decks, but the recipe has no decks lattice; give decks: { datum, pitch, slab, clearance, style }.`);
    if (r.depth === undefined) fail(`grids[${decked}] has decks, but the recipe names no depth field; give depth, the field choosing a stack's count.`);
    const D = d;
    r.grids.forEach((g, i) => {
        const dr = g.decks, w = `grids[${i}].decks`;
        if (dr === undefined) return;
        if (!dr || typeof dr !== 'object') fail(`${w} is not a deck rule.`);
        const lr = g.lots;
        if (lr === undefined) return fail(`grids[${i}] has decks but no lots: a decked grid's buildings rise through its decks; give it lots, or no decks.`);
        const c = dr.count as readonly number[];
        if (!Array.isArray(c) || c.length !== 2 || !Number.isInteger(c[0]) || !Number.isInteger(c[1]) || c[0] < 1 || c[0] > c[1] || c[1] > MAX_DECKS) {
            fail(`${w}.count is not decks [lo, hi], whole numbers with 1 ≤ lo ≤ hi ≤ ${MAX_DECKS}.`);
        }
        const cy = dr.canyons;
        if (cy !== undefined) {
            if (!cy || typeof cy !== 'object') fail(`${w}.canyons is not a canyon rule.`);
            if (cy.share !== undefined && (!finite(cy.share) || cy.share < 0 || cy.share > 1)) fail(`${w}.canyons.share ${String(cy.share)} is not in [0, 1].`);
            const k = cy.kept as readonly number[];
            if (!Array.isArray(k) || k.length !== 2 || !Number.isInteger(k[0]) || !Number.isInteger(k[1]) || k[0] < 0 || k[0] > k[1] || k[1] > MAX_DECKS) {
                fail(`${w}.canyons.kept is not decks [lo, hi], whole numbers with 0 ≤ lo ≤ hi ≤ ${MAX_DECKS}.`);
            }
        }
        const hl = dr.halls;
        if (hl !== undefined) {
            const wh = `${w}.halls`;
            if (!hl || typeof hl !== 'object') fail(`${wh} is not a hall rule.`);
            if (!finite(hl.share) || hl.share < 0 || hl.share > 1) fail(`${wh}.share ${String(hl.share)} is not in [0, 1].`);
            const lv = hl.levels as readonly number[];
            if (!Array.isArray(lv) || lv.length !== 2 || !Number.isInteger(lv[0]) || !Number.isInteger(lv[1]) || lv[0] < 1 || lv[0] > lv[1] || lv[1] > c[1]) {
                fail(`${wh}.levels is not decks [lo, hi], whole numbers with 1 ≤ lo ≤ hi ≤ ${c[1]}, the count's hi.`);
            }
            const pl = hl.pillars;
            if (!pl || typeof pl !== 'object') fail(`${wh}.pillars is not a pillar rule.`);
            if (!finite(pl.half) || !(pl.half > 0)) fail(`${wh}.pillars.half ${String(pl.half)} is not metres > 0.`);
            if (!finite(pl.spacing) || !(2 * pl.half < pl.spacing)) fail(`${wh}.pillars.spacing ${String(pl.spacing)} is not wider than a pillar, 2·half = ${2 * pl.half} m; neighbouring pillars would meet.`);
            if (!Number.isInteger(pl.style) || pl.style < 0 || pl.style > 255) fail(`${wh}.pillars.style ${String(pl.style)} is not a u8.`);
        }
        // the gap between slabs and buildings: a slab reaches half of it into each block, so blocks must hold it
        const widest = Math.max(g.avenue.width, g.street.width);
        if (!(g.gu * (1 - g.jitter) >= widest + lr.gap + 1) || !(g.gv * (1 - g.jitter) >= g.street.width + lr.gap + 1)) {
            fail(`grids[${i}]: a decked grid's lines can come closer than their widths plus the lots' gap plus 1 m (gu·(1 − jitter) ${g.gu * (1 - g.jitter)} m, gv·(1 − jitter) ${g.gv * (1 - g.jitter)} m, gap ${lr.gap} m); two slabs could meet inside a block. Widen the spacing or narrow the streets or the gap.`);
        }
        for (const m of lr.massing) {
            const last = lastPart(r.massing![m.rule]);
            if (last > 127) fail(`massing[${m.rule}], named by decked grids[${i}], makes parts up to ${last}; a decked lot's base is part 128, so its massing must stop below it. Lengthen its tower's sections (every) or lower its storeys.`);
        }
    });
    if (!(D.slab < D.pitch * r.storey!)) fail(`decks.slab ${D.slab} m is not thinner than a deck's height, pitch·storey = ${D.pitch * r.storey!} m.`);
}

function checkMassing(m: MassingRule, w: string): void {
    if (!m || typeof m !== 'object') fail(`${w} is not a massing rule.`);
    const storeys = (v: unknown, what: string): void => {
        const a = v as readonly number[];
        if (!Array.isArray(a) || a.length !== 2 || !Number.isInteger(a[0]) || !Number.isInteger(a[1]) || a[0] < 0 || a[0] > a[1] || a[1] > MAX_STOREYS) {
            fail(`${what} is not storeys [lo, hi], integers with 0 ≤ lo ≤ hi ≤ ${MAX_STOREYS}.`);
        }
    };
    storeys(m.podium, `${w}.podium`);
    const t = m.tower;
    if (t !== undefined) {
        if (!t || typeof t !== 'object') fail(`${w}.tower is not a tower.`);
        if (!finite(t.share) || t.share < 0 || t.share > 1) fail(`${w}.tower.share ${String(t.share)} is not in [0, 1].`);
        if (t.corner !== undefined && (!finite(t.corner) || t.corner < 0)) fail(`${w}.tower.corner ${String(t.corner)} is not ≥ 0.`);
        storeys(t.storeys, `${w}.tower.storeys`);
        if (!Number.isInteger(t.every) || t.every < 1 || t.every > MAX_STOREYS) fail(`${w}.tower.every ${String(t.every)} is not an integer from 1 to ${MAX_STOREYS}.`);
        if (!finite(t.inset) || t.inset < 0) fail(`${w}.tower.inset ${String(t.inset)} is not metres ≥ 0.`);
        if (!finite(t.setback) || t.setback < 0) fail(`${w}.tower.setback ${String(t.setback)} is not metres ≥ 0.`);
    }
    const c = m.crown;
    if (c !== undefined) {
        if (!c || typeof c !== 'object' || !Number.isInteger(c.storeys) || c.storeys < 1 || c.storeys > MAX_STOREYS) fail(`${w}.crown.storeys ${String(c?.storeys)} is not an integer from 1 to ${MAX_STOREYS}.`);
        if (!finite(c.inset) || c.inset < 0) fail(`${w}.crown.inset ${String(c.inset)} is not metres ≥ 0.`);
    }
    if (!finite(m.least) || !(m.least > 0)) fail(`${w}.least ${String(m.least)} is not metres > 0.`);
    if (!Array.isArray(m.styles) || m.styles.length < 1 || m.styles.length > 16) fail(`${w}.styles must hold 1 to 16 styles.`);
    let sum = 0;
    m.styles.forEach((s, k) => {
        if (!Number.isInteger(s?.style) || s.style < 0 || s.style > 255) fail(`${w}.styles[${k}].style ${String(s?.style)} is not a u8.`);
        if (!finite(s.weight) || s.weight < 0) fail(`${w}.styles[${k}].weight ${String(s.weight)} is not ≥ 0.`);
        sum = sum + s.weight;
    });
    if (!(sum > 0)) fail(`${w}.styles' weights sum to 0; give one a weight > 0.`);
}

function checkBands(where: string, bands: unknown): void {
    if (bands === undefined) return;
    if (!Array.isArray(bands)) fail(`${where}.where must be a list of bands.`);
    (bands as { field?: unknown; from?: unknown; to?: unknown }[]).forEach((b, i) => {
        if (typeof b?.field !== 'string' || b.field.length === 0) fail(`${where}.where[${i}] names no field.`);
        if (b.from !== undefined && !finite(b.from)) fail(`${where}.where[${i}].from is not finite.`);
        if (b.to !== undefined && !finite(b.to)) fail(`${where}.where[${i}].to is not finite.`);
        if (b.from !== undefined && b.to !== undefined && !((b.from as number) < (b.to as number))) fail(`${where}.where[${i}] holds nothing.`);
    });
}

/** Half a block's diagonal at its largest, two rows when the grid drops streets: ρ_b of §6.9's reach. */
export function blockHalfDiagonal(g: { gu: number; gv: number; jitter: number; drop?: number }): number {
    const rows = (g.drop ?? 0) > 0 ? 2 : 1;
    const u = g.gu * (1 + g.jitter), v = rows * g.gv * (1 + g.jitter);
    return Math.sqrt(u * u + v * v) / 2;
}
