// The recipe's checks (docs/city-design.md §10 and the schema gate's rows on them, §6.11), and what the layout derives
// from a recipe: its reach ϱ (§6.9), its largest prop and building extents. Each refusal names what is wrong and the
// way out.

import type { TerrainRecipe } from '../terrain/types';
import { checkRecipe } from '../terrain/validate';
import { grouped, isPowerOfTwo } from '../terrain/exact';
import type { AlongRule, Band, FrontageRule, LaneRule, LayoutCaps, LayoutRecipe } from './types';

export const LAYOUT_FORMAT = 1;
export const DEFAULT_CAPS: Readonly<LayoutCaps> = { roads: 65536, lots: 4096, props: 32768, settlements: 256, lanes: 1024 };
/** The gate's margin, 1 mm (§6.11). */
export const MM = 0.001;
const U32 = 4294967296;
/** A column's stamps are numbered below 2^27 (§6.7). */
const STAMPS_A_COLUMN = 134217728;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isU32 = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < U32;
const isU8 = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 256;
const fail = (msg: string): never => { throw new RangeError(`LayoutRecipe: ${msg}`); };
/** Metres to the millimetre, thousands grouped: 1,008.001 m. */
function mm(v: number): string {
    const r = Math.round(v * 1000) / 1000;
    if (!(Math.abs(r) >= 1000)) return `${r} m`;
    const whole = Math.trunc(r), part = String(Math.abs(r - whole).toFixed(3)).slice(1).replace(/\.?0+$/, '');
    return `${r < 0 && whole === 0 ? '-' : ''}${grouped(whole)}${part} m`;
}

/** The ground recipe a noise field is read through: base 0 and the one layer, in the ground's cells. */
export function noiseRecipe(ground: TerrainRecipe, n: { lattice: number; octaves: number; gain: number; salt: number }): TerrainRecipe {
    return { version: ground.version, cellSize: ground.cellSize, finestLevel: ground.finestLevel, tileQuads: ground.tileQuads,
        base: 0, layers: [{ kind: 'value', lattice: n.lattice, octaves: n.octaves, amplitude: 1, gain: n.gain, salt: n.salt }], materials: [] };
}

function checkBands(where: string, bands: readonly Band[] | undefined): void {
    if (bands === undefined) return;
    if (!Array.isArray(bands)) fail(`${where}.where must be a list of bands.`);
    bands.forEach((b, i) => {
        if (typeof b?.field !== 'string' || b.field.length === 0) fail(`${where}.where[${i}] names no field.`);
        if (b.from !== undefined && !finite(b.from)) fail(`${where}.where[${i}].from is not finite.`);
        if (b.to !== undefined && !finite(b.to)) fail(`${where}.where[${i}].to is not finite.`);
        if (b.from !== undefined && b.to !== undefined && !(b.from < b.to)) fail(`${where}.where[${i}] holds nothing: from ${b.from} is not below to ${b.to}.`);
    });
}

/** The largest radius among the prop kinds a rule names. */
export function ruleRadius(recipe: LayoutRecipe, rule: AlongRule): number {
    let r = 0;
    for (const k of rule.kinds) r = Math.max(r, recipe.props[k.kind].radius);
    return r;
}

/** g: the growth from a building's box to its reach, margin + falloff + gap (§6.4). */
export const growth = (f: FrontageRule): number => (f.pad.margin + f.pad.falloff) + f.gap;

function checkAlong(recipe: LayoutRecipe): void {
    if (!Array.isArray(recipe.along)) fail('along must be a list of along-rules.');
    const ids = new Map<number, number>();
    recipe.along.forEach((a, i) => {
        const where = `along[${i}]`;
        if (!isU32(a?.id)) fail(`${where}.id ${String(a?.id)} is not a u32.`);
        if (ids.has(a.id)) fail(`${where}.id ${a.id} repeats along[${ids.get(a.id)}]'s; ids salt the hashes.`);
        ids.set(a.id, i);
        if (!Array.isArray(a.roads) || a.roads.length === 0 || !a.roads.every(isU8)) fail(`${where}.roads must list the road kinds it follows, each a u8.`);
        if (a.sides !== 1 && a.sides !== -1 && a.sides !== 0) fail(`${where}.sides ${String(a.sides)} is not 1 (right), -1 (left) or 0 (both).`);
        if (!finite(a.spacing) || !(a.spacing > 0)) fail(`${where}.spacing ${String(a.spacing)} is not a positive number of metres.`);
        if (!finite(a.jitter) || !(a.jitter >= 0 && a.jitter < 1)) fail(`${where}.jitter ${String(a.jitter)} is not in [0, 1).`);
        if (a.keep !== undefined && (!finite(a.keep) || !(a.keep > 0 && a.keep <= 1))) fail(`${where}.keep ${String(a.keep)} is not in (0, 1].`);
        checkBands(where, a.where);
        if (!Array.isArray(a.kinds) || a.kinds.length === 0) fail(`${where} names no prop kinds.`);
        let total = 0;
        a.kinds.forEach((k, j) => {
            if (!Number.isInteger(k?.kind) || k.kind < 0 || k.kind >= recipe.props.length) fail(`${where} names prop kind ${String(k?.kind)}; the recipe has ${recipe.props.length} props.`);
            if (!finite(k.weight) || k.weight < 0) fail(`${where}.kinds[${j}].weight ${String(k.weight)} is not a number ≥ 0.`);
            total = total + k.weight;
        });
        if (!(total > 0)) fail(`${where}'s kinds weigh nothing.`);
        const o = a.offset;
        if (!Array.isArray(o) || o.length !== 2 || !finite(o[0]) || !finite(o[1]) || !(o[0] <= o[1])) fail(`${where}.offset must be two metres out from the road's edge, in order.`);
        const r = ruleRadius(recipe, a);
        if (!(o[0] >= r + MM)) fail(`${where}.offset[0] ${mm(o[0])} is below its kinds' largest radius plus 1 mm, ${mm(r + MM)}.`);
        if (!(a.spacing * (1 - a.jitter) >= 2 * r + MM)) {
            fail(`${where}: spacing·(1 − jitter), ${mm(a.spacing * (1 - a.jitter))}, is below twice its kinds' largest radius plus 1 mm, ${mm(2 * r + MM)}; its places could meet.`);
        }
    });
}

function checkFrontage(recipe: LayoutRecipe, ground: TerrainRecipe): void {
    if (!Array.isArray(recipe.frontage)) fail('frontage must be a list of frontage rules.');
    const L = ground.cellSize, N = ground.tileQuads, sK = L / ((1 << ground.finestLevel) * N), halo = L / N, limit = L - halo;
    const ids = new Map<number, number>();
    recipe.frontage.forEach((f, i) => {
        const where = `frontage[${i}]`;
        if (!isU32(f?.id)) fail(`${where}.id ${String(f?.id)} is not a u32.`);
        if (ids.has(f.id)) fail(`${where}.id ${f.id} repeats frontage[${ids.get(f.id)}]'s; ids salt the hashes.`);
        ids.set(f.id, i);
        if (!Array.isArray(f.roads) || f.roads.length === 0 || !f.roads.every(isU8)) fail(`${where}.roads must list the road kinds it follows, each a u8.`);
        if (f.sides !== 1 && f.sides !== -1 && f.sides !== 0) fail(`${where}.sides ${String(f.sides)} is not 1 (right), -1 (left) or 0 (both).`);
        if (!finite(f.width) || !(f.width > 0)) fail(`${where}.width ${String(f.width)} is not a positive number of metres.`);
        if (!finite(f.jitter) || !(f.jitter >= 0 && f.jitter < 1)) fail(`${where}.jitter ${String(f.jitter)} is not in [0, 1).`);
        if (f.merge !== undefined && (!finite(f.merge) || !(f.merge >= 0 && f.merge < 1))) fail(`${where}.merge ${String(f.merge)} is not in [0, 1).`);
        const k = f.keep;
        if (!Array.isArray(k) || k.length !== 2 || !k.every(v => finite(v) && v >= 0 && v <= 1)) fail(`${where}.keep must be two shares in [0, 1]: away from settlements, and at their core.`);
        checkBands(where, f.where);
        const sb = f.setback;
        if (!Array.isArray(sb) || sb.length !== 2 || !finite(sb[0]) || !finite(sb[1]) || !(sb[0] <= sb[1])) fail(`${where}.setback must be two metres from the road's edge, in order.`);
        if (!finite(f.depth) || !(f.depth > 0)) fail(`${where}.depth ${String(f.depth)} is not a positive number of metres.`);
        if (!finite(f.approach) || !(f.approach > 0)) fail(`${where}.approach ${String(f.approach)} is not a positive number of metres.`);
        if (!finite(f.sideGap)) fail(`${where}.sideGap is not finite.`);
        if (!finite(f.relief) || f.relief < 0) fail(`${where}.relief ${String(f.relief)} is not a number of metres ≥ 0.`);
        if (!finite(f.gap) || f.gap < 0) fail(`${where}.gap ${String(f.gap)} is not a number of metres ≥ 0.`);
        const p = f.pad;
        if (p === null || typeof p !== 'object') fail(`${where}.pad must give margin, falloff, step, drop and rise.`);
        if (!finite(p.margin)) fail(`${where}.pad.margin is not finite.`);
        for (const name of ['falloff', 'drop', 'rise'] as const) {
            if (!finite(p[name]) || p[name] < 0) fail(`${where}.pad.${name} ${String(p[name])} is not a number of metres ≥ 0.`);
        }
        if (!finite(p.step) || !isPowerOfTwo(p.step) || p.step < 0.015625 || p.step > 8) fail(`${where}.pad.step ${String(p.step)} is not a power of two from 2^-6 to 8 m.`);
        const least = Math.SQRT2 * sK + MM;
        if (!(p.margin >= least)) fail(`${where}.pad.margin ${mm(p.margin)} is below √2·s_K + 1 mm, ${mm(least)}, for the ground's finest spacing of ${mm(sK)}.`);
        if (!Array.isArray(f.kinds) || f.kinds.length === 0) fail(`${where} names no building kinds.`);
        let total = 0, fits = false;
        f.kinds.forEach((kk, j) => {
            if (!Number.isInteger(kk?.kind) || kk.kind < 0 || kk.kind >= recipe.kinds.length) fail(`${where} names kind ${String(kk?.kind)}; the recipe has ${recipe.kinds.length} kinds.`);
            if (!finite(kk.weight) || kk.weight < 0) fail(`${where}.kinds[${j}].weight ${String(kk.weight)} is not a number ≥ 0.`);
            total = total + kk.weight;
            if (sb[1] + recipe.kinds[kk.kind].depth <= f.depth) fits = true;
        });
        if (!(total > 0)) fail(`${where}'s kinds weigh nothing.`);
        if (!fits) fail(`${where}: none of its kinds fits its depth, ${mm(f.depth)}, behind setback[1], ${mm(sb[1])}.`);
        const g = growth(f);
        if (!(f.sideGap >= g + MM)) fail(`${where}.sideGap ${mm(f.sideGap)} is below margin + falloff + gap plus 1 mm, ${mm(g + MM)}; neighbouring lots' reaches would meet along the road.`);
        if (!(sb[0] >= g + MM)) fail(`${where}.setback[0] ${mm(sb[0])} is below margin + falloff + gap plus 1 mm, ${mm(g + MM)}; its pad would reach into its road.`);
        for (const kk of f.kinds) {
            const kd = recipe.kinds[kk.kind], hx = kd.width / 2 + p.margin, hz = kd.depth / 2 + p.margin;
            const reach = Math.sqrt(hx * hx + hz * hz) + p.falloff;
            if (!(reach < limit)) {
                fail(`${where}'s pad for kind ${kk.kind} may reach ${mm(reach)} past the column it stands in; a layout stamp must stay within ${mm(limit)} of its owner's column (L less the ground's halo, ${mm(halo)}); shrink the kind, its margin or its falloff.`);
            }
        }
    });
}

function checkSettlements(recipe: LayoutRecipe): void {
    const list = recipe.settlements ?? [];
    if (!Array.isArray(list)) fail('settlements must be a list of settlement rules.');
    const ids = new Map<number, number>(), lanes = recipe.lanes ?? [];
    list.forEach((s, i) => {
        const where = `settlements[${i}]`;
        if (!isU32(s?.id)) fail(`${where}.id ${String(s?.id)} is not a u32.`);
        if (ids.has(s.id)) fail(`${where}.id ${s.id} repeats settlements[${ids.get(s.id)}]'s; ids salt the hashes.`);
        ids.set(s.id, i);
        if (!Array.isArray(s.roads) || s.roads.length === 0 || !s.roads.every(isU8)) fail(`${where}.roads must list the road kinds it follows, each a u8.`);
        if (!finite(s.spacing) || !(s.spacing > 0)) fail(`${where}.spacing ${String(s.spacing)} is not a positive number of metres.`);
        if (!finite(s.jitter) || !(s.jitter >= 0 && s.jitter < 1)) fail(`${where}.jitter ${String(s.jitter)} is not in [0, 1).`);
        if (!finite(s.keep) || !(s.keep >= 0 && s.keep <= 1)) fail(`${where}.keep ${String(s.keep)} is not in [0, 1].`);
        checkBands(where, s.where);
        const e = s.extent;
        if (!Array.isArray(e) || e.length !== 2 || !finite(e[0]) || !finite(e[1]) || !(e[0] > 0 && e[0] <= e[1])) fail(`${where}.extent must be two half-lengths in metres, 0 < extent[0] ≤ extent[1].`);
        if (s.lanes !== undefined && !(Number.isInteger(s.lanes) && s.lanes >= 0 && s.lanes < lanes.length)) fail(`${where}.lanes ${String(s.lanes)} names no lane rule; the recipe has ${lanes.length}.`);
    });
}

/** F: the largest falloff among the lane rules (§6.8). */
const largestFalloff = (lanes: readonly LaneRule[]): number => lanes.reduce((m, l) => Math.max(m, finite(l?.falloff) ? l.falloff : 0), 0);

function checkLanes(recipe: LayoutRecipe, ground: TerrainRecipe): void {
    const list = recipe.lanes ?? [];
    if (!Array.isArray(list)) fail('lanes must be a list of lane rules.');
    const L = ground.cellSize, N = ground.tileQuads, halo = L / N, limit = L - halo;
    const ids = new Map<number, number>(), F = largestFalloff(list);
    list.forEach((l, i) => {
        const where = `lanes[${i}]`;
        if (!isU32(l?.id)) fail(`${where}.id ${String(l?.id)} is not a u32.`);
        if (ids.has(l.id)) fail(`${where}.id ${l.id} repeats lanes[${ids.get(l.id)}]'s; ids salt the hashes.`);
        ids.set(l.id, i);
        if (!isU8(l.kind)) fail(`${where}.kind ${String(l.kind)} is not a u8.`);
        if (!isU8(l.rank)) fail(`${where}.rank ${String(l.rank)} is not a u8.`);
        if (!finite(l.spacing) || !(l.spacing > 0)) fail(`${where}.spacing ${String(l.spacing)} is not a positive number of metres.`);
        if (!finite(l.jitter) || !(l.jitter >= 0 && l.jitter < 1)) fail(`${where}.jitter ${String(l.jitter)} is not in [0, 1).`);
        if (!finite(l.keep) || !(l.keep >= 0 && l.keep <= 1)) fail(`${where}.keep ${String(l.keep)} is not in [0, 1].`);
        if (l.sides !== 1 && l.sides !== -1 && l.sides !== 0) fail(`${where}.sides ${String(l.sides)} is not 1 (right), -1 (left) or 0 (both).`);
        if (!finite(l.width) || !(l.width > 0)) fail(`${where}.width ${String(l.width)} is not a positive number of metres.`);
        if (!finite(l.falloff) || l.falloff < 0) fail(`${where}.falloff ${String(l.falloff)} is not a number of metres ≥ 0.`);
        if (!(l.width + 2 * l.falloff <= recipe.maxRoadWidth)) fail(`${where}: width + 2·falloff, ${mm(l.width + 2 * l.falloff)}, is above the recipe's maxRoadWidth, ${mm(recipe.maxRoadWidth)}; a lane is a road, its bed included.`);
        if (l.paint !== undefined && !(Number.isInteger(l.paint) && l.paint >= 0 && l.paint <= 3)) fail(`${where}.paint ${String(l.paint)} is not a material index 0–3.`);
        if (!finite(l.step) || !isPowerOfTwo(l.step) || l.step < 2 || l.step > 32) fail(`${where}.step ${String(l.step)} is not a power of two from 2 to 32 m.`);
        if (!finite(l.length) || !(l.length > 0)) fail(`${where}.length ${String(l.length)} is not a positive number of metres.`);
        if (Math.floor(l.length / l.step) > 4095) fail(`${where}: length ${mm(l.length)} takes ${grouped(Math.floor(l.length / l.step))} steps of ${mm(l.step)}; a lane holds at most 4,095.`);
        const r = l.turn;
        if (!Array.isArray(r) || r.length !== 2 || !finite(r[0]) || !finite(r[1]) || !(Math.abs(r[0] * r[0] + r[1] * r[1] - 1) <= 9.5367431640625e-7)) fail(`${where}.turn must be a unit vector (cos, sin) within 2^-20.`);
        if (!Number.isInteger(l.turns) || l.turns < 0 || l.turns > 3) fail(`${where}.turns ${String(l.turns)} is not 0 to 3.`);
        if (!finite(l.spread) || !(l.spread > 0 && l.spread <= 1)) fail(`${where}.spread ${String(l.spread)} is not in (0, 1].`);
        if (!finite(l.slope) || !(l.slope > 0)) fail(`${where}.slope ${String(l.slope)} is not a positive grade.`);
        const c = l.cost;
        if (c === null || typeof c !== 'object' || ![c.slope, c.turn, c.away].every(v => finite(v) && v >= 0)) fail(`${where}.cost must give slope, turn and away, each ≥ 0.`);
        const least = (l.width / 2 + l.falloff) + F + MM;
        if (!finite(l.clearance) || !(l.clearance >= least)) {
            fail(`${where}.clearance ${mm(l.clearance)} is below width/2 + falloff + the lane rules' largest falloff plus 1 mm, ${mm(least)}; two lanes' beds could meet.`);
        }
        if (l.least !== undefined && (!finite(l.least) || !(l.least >= 2 * l.step && l.least <= Math.floor(l.length / l.step) * l.step))) {
            fail(`${where}.least ${String(l.least)} is not from 2·step, ${mm(2 * l.step)}, to the longest walk, ${mm(Math.floor(l.length / l.step) * l.step)}.`);
        }
        const reach = (l.length + l.width / 2) + l.falloff;
        if (!(reach < limit)) {
            fail(`${where}'s bed may reach ${mm(reach)} past the column it starts in; a layout stamp must stay within ${mm(limit)} of its owner's column (L less the ground's halo, ${mm(halo)}); shorten it.`);
        }
    });
}

/** Validation alone, with §10's refusals; returns its argument. */
export function checkLayoutRecipe(recipe: LayoutRecipe, ground: TerrainRecipe): LayoutRecipe {
    checkRecipe(ground);
    if (recipe === null || typeof recipe !== 'object') fail('the recipe must be an object.');
    if (recipe.format !== LAYOUT_FORMAT) fail(`format ${String(recipe.format)} is not ${LAYOUT_FORMAT}; this build reads format ${LAYOUT_FORMAT}.`);
    if (!Number.isInteger(recipe.priority) || recipe.priority < -2147483648 || recipe.priority > 2147483646) {
        fail(`priority ${String(recipe.priority)} is not an i32 below 2^31 − 1 (the layout's stamps take it and the next).`);
    }
    if (!finite(recipe.maxRoadWidth) || !(recipe.maxRoadWidth > 0)) fail(`maxRoadWidth ${String(recipe.maxRoadWidth)} is not a positive number of metres.`);
    (recipe.noises ?? []).forEach((n, i) => {
        try { checkRecipe(noiseRecipe(ground, n)); } catch (e) { fail(`noises[${i}]: ${(e as Error).message}`); }
    });
    if (!Array.isArray(recipe.kinds)) fail('kinds must be a list of building kinds.');
    recipe.kinds.forEach((k, i) => {
        if (!finite(k?.width) || !(k.width > 0) || !finite(k.depth) || !(k.depth > 0)) fail(`kinds[${i}] needs a width and a depth above 0 m.`);
        if (!finite(k.height) || k.height < 0) fail(`kinds[${i}].height ${String(k.height)} is not a number of metres ≥ 0.`);
        if (k.door !== undefined && !finite(k.door)) fail(`kinds[${i}].door is not finite.`);
        if (k.door !== undefined && !(Math.abs(k.door) <= k.width / 2)) fail(`kinds[${i}].door ${mm(k.door)} lies beyond its front's half-width, ${mm(k.width / 2)}.`);
    });
    if (!Array.isArray(recipe.props)) fail('props must be a list of prop kinds.');
    recipe.props.forEach((p, i) => {
        if (!finite(p?.radius) || !(p.radius > 0)) fail(`props[${i}].radius ${String(p?.radius)} is not a positive number of metres.`);
        if (!finite(p.height) || p.height < 0) fail(`props[${i}].height ${String(p.height)} is not a number of metres ≥ 0.`);
    });
    checkAlong(recipe);
    checkFrontage(recipe, ground);
    checkLanes(recipe, ground);
    checkSettlements(recipe);
    for (const [name, v] of Object.entries(recipe.caps ?? {})) {
        if (!(name in DEFAULT_CAPS)) fail(`caps.${name} is not a cap; the caps are roads, lots, props, settlements and lanes.`);
        if (!Number.isInteger(v) || !(v > 0) || v > 2147483647) fail(`caps.${name} ${String(v)} is not a positive integer.`);
    }
    if ((recipe.caps?.lots ?? DEFAULT_CAPS.lots) > STAMPS_A_COLUMN) fail(`caps.lots ${grouped(recipe.caps!.lots!)} is above 2^27, the stamps a column can number.`);
    return recipe;
}

/** What the layout derives from a checked recipe. */
export interface Derived {
    /** ϱ, metres (§6.9): a + 4·r_b + 4·r_p + 2·e + 4·ℓ + 2·c + W/2, an absent feature's term 0. */
    readonly reach: number;
    /** r_p, the largest radius an along-rule names. */
    readonly propRadius: number;
    /** The tallest prop kind an along-rule names. */
    readonly propHeight: number;
    /** r_b, the largest distance from a building's middle to its reach, approach or yard (0 without frontage). */
    readonly buildingReach: number;
    /** The tallest kind a frontage rule names, and the frontage rules' largest drop, rise and pad step. */
    readonly kindHeight: number;
    readonly drop: number;
    readonly rise: number;
    readonly step: number;
    /** e, the largest settlement half-length (0 without settlements). */
    readonly extent: number;
    /** ℓ, the longest lane plus half its width and its falloff; c, the largest clearance; σ, the largest slope·length. */
    readonly lane: number;
    readonly clearance: number;
    readonly climb: number;
    /** a, the farthest a record stands from its road's centreline. */
    readonly along: number;
    readonly caps: Readonly<LayoutCaps>;
}

export function derive(recipe: LayoutRecipe): Derived {
    const W = recipe.maxRoadWidth;
    let a = 0, rp = 0, hp = 0, rb = 0, hk = 0, drop = 0, rise = 0, step = 0;
    for (const rule of recipe.along) {
        a = Math.max(a, W / 2 + rule.offset[1]);
        for (const k of rule.kinds) {
            rp = Math.max(rp, recipe.props[k.kind].radius);
            hp = Math.max(hp, recipe.props[k.kind].height);
        }
    }
    for (const f of recipe.frontage) {
        const g = growth(f), q = f.width, fmax = (f.merge ?? 0) > 0 ? q * (2 + f.jitter) : q * (1 + f.jitter);
        const yard = Math.sqrt((fmax / 2) * (fmax / 2) + f.depth * f.depth);
        drop = Math.max(drop, f.pad.drop); rise = Math.max(rise, f.pad.rise); step = Math.max(step, f.pad.step);
        for (const kk of f.kinds) {
            const kd = recipe.kinds[kk.kind], door = Math.abs(kd.door ?? 0);
            const ox = kd.width / 2 + g, oz = kd.depth / 2 + g;
            a = Math.max(a, (W / 2 + f.depth) + door);
            rb = Math.max(rb, Math.sqrt(ox * ox + oz * oz), (((W + door) + f.setback[1]) + kd.depth / 2) + f.approach / 2, yard);
            hk = Math.max(hk, kd.height);
        }
    }
    let e = 0, l = 0, c = 0, climb = 0;
    for (const s of recipe.settlements ?? []) e = Math.max(e, s.extent[1]);
    for (const r of recipe.lanes ?? []) {
        l = Math.max(l, (r.length + r.width / 2) + r.falloff);
        c = Math.max(c, r.clearance);
        climb = Math.max(climb, r.slope * r.length);
    }
    // §6.11, F3's rows: 3·e and W (F2's had 2·e and W/2)
    const reach = a + 4 * rb + 4 * rp + 3 * e + 4 * l + 2 * c + W;
    return { reach, propRadius: rp, propHeight: hp, buildingReach: rb, kindHeight: hk, drop, rise, step, extent: e, lane: l, clearance: c, climb, along: a,
        caps: { ...DEFAULT_CAPS, ...(recipe.caps ?? {}) } };
}
