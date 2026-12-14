// The district recipe's checks (docs/city-district-design.md §6.9, "The recipe's checks (G1)"): each refusal names the
// field and the way out, before any work.

import type { TerrainRecipe } from '../../terrain/types';
import type { DistrictCaps, DistrictRecipe } from './types';

export const DISTRICT_FORMAT = 1;
export const DEFAULT_DISTRICT_CAPS: Readonly<DistrictCaps> = { districts: 64, streets: 8192, blocks: 8192 };
const UNIT = 9.5367431640625e-7;           // 2^−20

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
    if (r.format !== DISTRICT_FORMAT) fail(`format ${String(r.format)} is not ${DISTRICT_FORMAT}; this build reads format ${DISTRICT_FORMAT}.`);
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
    return r;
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
