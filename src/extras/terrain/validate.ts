// Refusals (docs/terrain-design.md §10): each names what is wrong and the way out. Validated objects are remembered by
// identity, so a tile does not re-check the stamps and recipe it was given before.

import type { Column, Stamp, TerrainRecipe } from './types';
import { grouped, isPowerOfTwo } from './exact';

const recipesSeen = new WeakSet<object>(), stampsSeen = new WeakSet<object>();
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isU32 = (v: number) => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
const isI32 = (v: number) => Number.isInteger(v) && v >= -2147483648 && v <= 2147483647;
export const EXTENT_CAP = 1048576;              // 2^20 m
export const MAX_CORRIDOR_POINTS = 4096;
export const MAX_IMAGE_SIDE = 1024;
const I64_MIN = -(1n << 63n), I64_MAX = (1n << 63n) - 1n;

/** Whether an axis is a bigint within the signed 64-bit range of cell axes (§6.2). */
export const isCellAxis = (v: unknown): v is bigint => typeof v === 'bigint' && v >= I64_MIN && v <= I64_MAX;

/** A column of bigint axes within the signed 64-bit range (§6.2), or a refusal that names the caller. */
export function checkColumn(where: string, c: Column): void {
    if (!c || typeof c.x !== 'bigint' || typeof c.z !== 'bigint') throw new RangeError(`${where}: a column is { x: bigint, z: bigint }.`);
    if (!isCellAxis(c.x) || !isCellAxis(c.z)) throw new RangeError(`${where}: column (${c.x}, ${c.z}) is outside the signed 64-bit range of cell axes.`);
}

export function checkRecipe(r: TerrainRecipe): TerrainRecipe {
    if (recipesSeen.has(r)) return r;
    const fail = (m: string): never => { throw new RangeError(`TerrainRecipe: ${m}`); };
    if (!isU32(r.version)) fail(`version ${r.version} is not a u32.`);
    if (!isPowerOfTwo(r.cellSize) || r.cellSize < 64 || r.cellSize > 65536) fail(`cellSize ${r.cellSize} is not a power of two between 64 and 65536.`);
    if (![16, 32, 64, 128].includes(r.tileQuads)) fail(`tileQuads ${r.tileQuads} is not 16, 32, 64 or 128.`);
    if (!Number.isInteger(r.finestLevel) || r.finestLevel < 0 || r.finestLevel > 8) fail(`finestLevel ${r.finestLevel} is not an integer from 0 to 8.`);
    if (!finite(r.base)) fail('base is not finite.');
    if (!Array.isArray(r.layers) || r.layers.length > 8) fail('layers must be an array of at most 8.');
    r.layers.forEach((l, i) => {
        if (l.kind !== 'value') fail(`layers[${i}].kind ${String(l.kind)} is not 'value'.`);
        if (!isPowerOfTwo(l.lattice) || l.lattice < 0.0625 || l.lattice > 1048576) fail(`layers[${i}].lattice ${l.lattice} is not a power of two between 2^-4 and 2^20.`);
        if (!Number.isInteger(l.octaves) || l.octaves < 1) fail(`layers[${i}].octaves ${l.octaves} is not an integer from 1 to 8.`);
        if (l.octaves > 8) fail(`layers[${i}].octaves ${l.octaves} is above 8.`);
        if (!finite(l.amplitude)) fail(`layers[${i}].amplitude is not finite.`);
        if (l.amplitude < 0) fail(`layers[${i}].amplitude ${l.amplitude} is negative.`);
        if (!finite(l.gain) || !(l.gain > 0 && l.gain <= 1)) fail(`layers[${i}].gain ${l.gain} is not in (0, 1].`);
        if (!isU32(l.salt)) fail(`layers[${i}].salt ${l.salt} is not a u32.`);
    });
    if (!Array.isArray(r.materials) || r.materials.length > 4) fail('materials must be an array of at most 4 rules.');
    r.materials.forEach((m, i) => {
        if (!m.slope || !finite(m.slope[0]) || !finite(m.slope[1])) fail(`materials[${i}].slope is not two finite cosines.`);
        if (!m.height || !finite(m.height[0]) || !finite(m.height[1])) fail(`materials[${i}].height is not two finite heights.`);
        if (!finite(m.slopeBlend) || m.slopeBlend < 0) fail(`materials[${i}].slopeBlend ${m.slopeBlend} is not a finite number ≥ 0 (cosine units).`);
        if (!finite(m.heightBlend) || m.heightBlend < 0) fail(`materials[${i}].heightBlend ${m.heightBlend} is not a finite number ≥ 0 (metres).`);
    });
    recipesSeen.add(r);
    return r;
}

/**
 * A stamp's reach in its anchor frame, falloff included: [minX, maxX, minZ, maxZ]. Conservative. With maxFalloff (NG-48),
 * that in place of the falloff. A smooth corridor reaches as far as format 1's (P3).
 */
export function stampExtent(st: Stamp): [number, number, number, number] {
    const sh = st.shape, f = st.maxFalloff ?? st.falloff;
    if (sh.kind === 'disc') return [sh.x - sh.radius - f, sh.x + sh.radius + f, sh.z - sh.radius - f, sh.z + sh.radius + f];
    if (sh.kind === 'rect') {
        const r = Math.sqrt(sh.half[0] * sh.half[0] + sh.half[1] * sh.half[1]) + f;   // the circumcircle, falloff added
        return [sh.x - r, sh.x + r, sh.z - r, sh.z + r];
    }
    if (sh.kind === 'corridor') {
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (const p of sh.points) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
        const r = sh.width / 2 + f;
        return [x0 - r, x1 + r, z0 - r, z1 + r];
    }
    const w = (sh.cols - 1) * sh.spacing, h = (sh.rows - 1) * sh.spacing;
    return [sh.x - f, sh.x + w + f, sh.z - f, sh.z + h + f];
}

// Q3 (decided 2026-12-11): a key format 1 does not know is refused, so a later field, or a typo, fails loudly here
// rather than being ignored
const STAMP_KEYS = new Set(['id', 'priority', 'anchor', 'shape', 'falloff', 'op', 'amount', 'maxGrade', 'maxFalloff']);
const SHAPE_KEYS: Record<string, ReadonlySet<string>> = {
    disc: new Set(['kind', 'x', 'z', 'radius']),
    rect: new Set(['kind', 'x', 'z', 'half', 'axis']),
    corridor: new Set(['kind', 'points', 'width', 'smooth']),
    image: new Set(['kind', 'x', 'z', 'spacing', 'cols', 'rows', 'heights']),
};
/** |u_{j−1} + u_j| below this is a joint turning back on itself, about 179.9°: no bisector for a smooth corridor (§4.2). */
const MIN_BISECTOR = 0.0009765625;              // 2^−10

const PAIRS: Record<string, readonly string[]> = {
    disc: ['raise', 'lower', 'set', 'flatten', 'paint'],
    rect: ['raise', 'lower', 'set', 'flatten', 'paint'],
    corridor: ['raise', 'lower', 'set', 'flatten', 'paint'],
    image: ['set', 'flatten'],
};

export function checkStamp(st: Stamp): Stamp {
    if (stampsSeen.has(st)) return st;
    const fail = (m: string): never => { throw new RangeError(`Stamp ${st.id}: ${m}`); };
    if (!isU32(st.id)) throw new RangeError(`Stamp: id ${st.id} is not a u32.`);
    for (const key of Object.keys(st)) if (!STAMP_KEYS.has(key)) fail(`key '${key}' is not part of format 1.`);
    if (!isI32(st.priority)) fail(`priority ${st.priority} is not an i32.`);
    if (!st.anchor || typeof st.anchor.x !== 'bigint' || typeof st.anchor.z !== 'bigint') fail('anchor is not a column of bigints.');
    if (!isCellAxis(st.anchor.x) || !isCellAxis(st.anchor.z)) fail(`anchor (${st.anchor.x}, ${st.anchor.z}) is outside the signed 64-bit range of cell axes.`);
    if (!finite(st.falloff) || st.falloff < 0) fail(`falloff ${st.falloff} is not a finite number ≥ 0.`);
    if (!finite(st.amount)) fail('amount is not finite.');
    const sh = st.shape;
    if (st.op === 'hole') fail("'hole' is the terrain pieces' phase E5, not built.");
    if (!sh || !PAIRS[sh.kind]) fail(`shape ${String(sh && sh.kind)} is not disc, rect, corridor or image.`);
    for (const key of Object.keys(sh)) {
        if (key === 'smooth' && sh.kind !== 'corridor') fail('smooth applies to corridors only.');
        if (!SHAPE_KEYS[sh.kind].has(key)) fail(`key '${key}' of its ${sh.kind} shape is not part of format 1.`);
    }
    if (!PAIRS[sh.kind].includes(st.op)) fail(`op '${st.op}' does not apply to the ${sh.kind} shape (${PAIRS[sh.kind].join(', ')}).`);
    // NG-48: a grade limit on a flatten, both fields or neither (Q6)
    const G = st.maxGrade, F = st.maxFalloff;
    if (G !== undefined && F === undefined) fail('maxGrade needs maxFalloff.');
    if (F !== undefined && G === undefined) fail('maxFalloff needs maxGrade.');
    if (G !== undefined && F !== undefined) {
        if (st.op !== 'flatten') fail(`maxGrade applies to flatten only, not '${st.op}'.`);
        if (!finite(G) || !(G > 0)) fail(`maxGrade ${G} is not a finite number > 0.`);
        if (!finite(F)) fail(`maxFalloff ${F} is not a finite number.`);
        if (!(F > st.falloff)) fail(`maxFalloff ${F} is not above the falloff, ${st.falloff}.`);
    }
    if ((st.op === 'raise' || st.op === 'lower') && st.amount < 0) fail(`a ${st.op} amount, ${st.amount}, is negative; use the other op.`);
    if (st.op === 'paint' && !(Number.isInteger(st.amount) && st.amount >= 0 && st.amount <= 3)) fail(`a paint amount is a material index 0–3, not ${st.amount}.`);
    if (sh.kind === 'disc') {
        if (!finite(sh.x) || !finite(sh.z) || !finite(sh.radius) || sh.radius < 0) fail('a disc needs a finite centre and a radius ≥ 0.');
    } else if (sh.kind === 'rect') {
        if (!finite(sh.x) || !finite(sh.z) || !finite(sh.half[0]) || !finite(sh.half[1]) || sh.half[0] < 0 || sh.half[1] < 0) fail('a rect needs a finite centre and half-extents ≥ 0.');
        const a2 = sh.axis[0] * sh.axis[0] + sh.axis[1] * sh.axis[1];
        if (!(Math.abs(a2 - 1) <= 9.5367431640625e-7)) fail(`its axis (${sh.axis[0]}, ${sh.axis[1]}) is not a unit vector within 2^-20.`);
    } else if (sh.kind === 'corridor') {
        const p = sh.points;
        if (!Array.isArray(p) || p.length < 2) fail('a corridor needs at least 2 points.');
        if (p.length > MAX_CORRIDOR_POINTS) fail(`a corridor has ${grouped(p.length)} points, above ${grouped(MAX_CORRIDOR_POINTS)}; split it.`);
        if (!finite(sh.width) || sh.width < 0) fail(`a corridor's width ${sh.width} is not a finite number ≥ 0.`);
        for (let k = 0; k < p.length; k++) {
            if (!finite(p[k].x) || !finite(p[k].z) || !finite(p[k].y)) fail(`corridor point ${k} is not finite.`);
            if (k > 0 && p[k].x === p[k - 1].x && p[k].z === p[k - 1].z) fail(`corridor points ${k - 1} and ${k} are the same; remove one.`);
        }
        if (sh.smooth !== undefined && typeof sh.smooth !== 'boolean') fail(`smooth ${String(sh.smooth)} is not a boolean.`);
        if (sh.smooth === true) checkSmooth(sh.points, sh.width, fail);
    } else {
        if (!finite(sh.x) || !finite(sh.z) || !finite(sh.spacing) || !(sh.spacing > 0)) fail('an image needs a finite origin and a spacing > 0.');
        if (!Number.isInteger(sh.cols) || !Number.isInteger(sh.rows) || sh.cols < 2 || sh.rows < 2 || sh.cols > MAX_IMAGE_SIDE || sh.rows > MAX_IMAGE_SIDE) {
            fail(`an image's cols and rows must be integers from 2 to ${MAX_IMAGE_SIDE}.`);
        }
        if (!(sh.heights instanceof Float32Array) || sh.heights.length !== sh.cols * sh.rows) fail('an image needs a Float32Array of cols · rows heights.');
        for (let k = 0; k < sh.heights.length; k++) if (!Number.isFinite(sh.heights[k])) fail(`image height ${k} is not finite.`);
    }
    const e = stampExtent(st);
    const extent = Math.max(e[1] - e[0], e[3] - e[2]);
    if (!(extent <= EXTENT_CAP)) fail(`its extent, ${grouped(extent)} m, is above 2^20 m; split it.`);
    // the reach, not only the size, stays within 2^20 m of the anchor's origin: tiles cull stamps by bigint column
    // distance on that promise (§6.5), and the point function does not, so a farther stamp would split them
    const reach = Math.max(-e[0], e[1], -e[2], e[3]);
    if (!(reach <= EXTENT_CAP)) fail(`it reaches ${grouped(reach)} m from its anchor's origin, beyond 2^20 m; anchor it at a column under its shape.`);
    stampsSeen.add(st);
    return st;
}

/**
 * A smooth corridor's own rules (§4.2): a width > 0, and a bisector at every joint, |u_{j−1} + u_j| ≥ 2^−10 (a turn under
 * about 179.9°), the loop's seam included when the last point equals the first.
 */
function checkSmooth(p: readonly { readonly x: number; readonly z: number; readonly y: number }[], width: number, fail: (m: string) => never): void {
    if (!(width > 0)) fail('a smooth corridor needs a width > 0.');
    const K = p.length - 1, closed = p[0].x === p[K].x && p[0].z === p[K].z && p[0].y === p[K].y;
    const unit = (k: number): [number, number] => {
        const ex = p[k + 1].x - p[k].x, ez = p[k + 1].z - p[k].z, l = Math.sqrt(ex * ex + ez * ez);
        return [ex / l, ez / l];
    };
    for (let j = closed ? 0 : 1; j < K; j++) {
        const [ax, az] = unit(j === 0 ? K - 1 : j - 1), [bx, bz] = unit(j), sx = ax + bx, sz = az + bz;
        if (!(Math.sqrt(sx * sx + sz * sz) >= MIN_BISECTOR)) {
            fail(`corridor points ${j === 0 ? K - 1 : j - 1}, ${j} and ${j + 1} turn back on themselves; a smooth corridor's joints turn by less than 179.9°.`);
        }
    }
}

/** The column's stamps in canonical (priority, id) order; an id given twice, whatever its priorities, is refused. */
export function canonicalStamps(list: readonly Stamp[], column: Column): Stamp[] {
    const out = list.map(checkStamp).sort((p, q) => (p.priority - q.priority) || (p.id - q.id));
    const ids = new Set<number>();
    for (const st of out) {
        if (ids.has(st.id)) throw new RangeError(`StampSource: id ${st.id} appears twice for column (${column.x}, ${column.z}).`);
        ids.add(st.id);
    }
    return out;
}
