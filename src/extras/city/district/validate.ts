// The district recipe's checks (docs/city-district-design.md §6.9, "The recipe's checks (G1)"; §6.10, "Recipe checks
// (G2)"): each refusal names the field and the way out, before any work.

import type { TerrainRecipe } from '../../terrain/types';
import type { DistrictCaps, DistrictRecipe, MassingRule } from './types';

/** 2: G2's lots and buildings. A recipe of format 1 is read as 1.3.6 read it, and holds none of G2's fields. */
export const DISTRICT_FORMAT = 2;
export const DEFAULT_DISTRICT_CAPS: Readonly<DistrictCaps> = { districts: 64, streets: 8192, blocks: 8192, lots: 1024, boxes: 65536 };
const UNIT = 9.5367431640625e-7;           // 2^−20
const MAX_STOREYS = 400;
const MM = 0.001;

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
    if (r.format !== 1 && r.format !== DISTRICT_FORMAT) fail(`format ${String(r.format)} is not 1 or ${DISTRICT_FORMAT}; this build reads format 1 (districts, streets and blocks) and ${DISTRICT_FORMAT} (lots and buildings too).`);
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
    return r;
}

/** Whether the recipe lays lots: some grid has a lot rule (format 2). */
export const hasLots = (r: DistrictRecipe): boolean => r.grids.some(g => g.lots !== undefined);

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
        if (late !== undefined) fail(`format 1 has no ${late}: lots and buildings are format ${DISTRICT_FORMAT}'s; set format ${DISTRICT_FORMAT}.`);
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
