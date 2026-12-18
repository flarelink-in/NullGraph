// null-graph/city/draw: a column's boxes as rows and pages (docs/city-district-design.md §6.11, G3). Pure and free of
// the GPU, so a data worker packs a column and posts the two buffers; CityDraw.setColumn uploads them. Its arithmetic
// is IEEE's own (+, −, ×, /, sqrt, f32 rounding), so every engine packs the same bytes.

import type { Box, Pillar, Slab } from '../district/types';

/** Bytes a row (§6.11): x, y, z, h, hu, hv (f32), the axis (two snorm16), tag (style, part, the seed's low 16 bits). */
export const CITY_ROW_BYTES = 32;
/** Rows a page: one workgroup of the cull. */
export const CITY_PAGE_ROWS = 256;
/** Bytes a page's entry: its box's lo (3 f32), its column's slot (u32), its box's hi (3 f32), its live rows (u32). */
export const CITY_PAGE_BYTES = 32;

/** A column's boxes packed (§6.11), as CityDraw.setColumn takes them. Both buffers can be transferred between threads. */
export interface CityRows {
    /** The terrain's L the boxes were packed for: setColumn refuses rows packed for another. */
    readonly cellSize: number;
    /** The boxes packed, one row each. */
    readonly count: number;
    /** `count` rows of 32 bytes, in the boxes' order. */
    readonly rows: ArrayBuffer;
    /**
     * One 32-byte entry for each 256 rows: the page's box in the column's frame and its live rows. Its slot word is 0;
     * the draw writes its own.
     */
    readonly pages: ArrayBuffer;
}

const P2_10 = 0.0009765625, P2_6 = 0.015625, P2_20 = 1048576, P2_M20 = 9.5367431640625e-7;
const TINY = 1.401298464324817e-45;
const F = /* @__PURE__ */ new Float32Array(1), I = /* @__PURE__ */ new Int32Array(F.buffer);

/** The greatest f32 at or below v (finite). */
function down(v: number): number {
    F[0] = v;
    if (F[0] <= v) return F[0];
    if (F[0] === 0) return -TINY;
    // one step toward −∞: a positive's bits fall, a negative's rise
    I[0] += F[0] > 0 ? -1 : 1;
    return F[0];
}

/** The least f32 at or above v (finite). */
function up(v: number): number {
    F[0] = v;
    if (F[0] >= v) return F[0];
    if (F[0] === 0) return TINY;
    I[0] += F[0] > 0 ? 1 : -1;
    return F[0];
}

/** A component as WGSL's pack2x16snorm writes it: ⌊0.5 + 32767·clamp(a, −1, 1)⌋, a signed 16-bit integer. */
const snorm = (a: number) => Math.floor(0.5 + 32767 * Math.min(1, Math.max(-1, a)));
/** As WGSL's unpack2x16snorm reads it back. */
const unsnorm = (i: number) => Math.max(i / 32767, -1);

/**
 * A box's name in a refusal: its place in the list, and its key when it has one; a slab by its deck and street (Y1), or
 * by its deck and block; a pillar by its block and place (Y2).
 */
function nameOf(b: Box | Slab | Pillar, k: number): string {
    const key = b?.key as Partial<Box['key']> & Partial<Slab['key']> & Partial<Pillar['key']> | undefined;
    if (key && key.district && typeof key.district.i === 'bigint') {
        const d = `district (${key.district.i}, ${key.district.j})`, s = key.street, q = key.block;
        if (typeof key.deck === 'number' && s) return `slab ${k} (${d}, deck ${key.deck}, street ${s.axis} ${s.line} ${s.segment})`;
        if (typeof key.deck === 'number' && q) return `slab ${k} (${d}, deck ${key.deck}, the ${q.as} of block (${q.n}, ${q.l}))`;
        if (typeof key.i === 'number') return `pillar ${k} (${d}, block (${key.n}, ${key.l}), place ${key.i} ${key.j})`;
        return `box ${k} (${d}, block (${key.n}, ${key.l}), side ${key.side}, lot ${key.s}, part ${key.part})`;
    }
    return `box ${k}`;
}

/** The terrain's rule for L: a power of two from 64 to 65,536. */
export const isCellSize = (L: unknown): L is number => typeof L === 'number' && Number.isInteger(L) && L >= 64 && L <= 65536 && (L & (L - 1)) === 0;

/**
 * Packs a column's boxes, in their order, as CityDraw draws them (§6.11's rows): each box's base middle and extents. A
 * decked district's slabs and pillars pack beside its boxes, as boxes of part 0 (docs/city-deck-design.md §8)
 * as f32, its axis as two snorm16, its style, part (at most 255) and the seed's low 16 bits; and for each 256 rows the
 * box that holds them, widened so that the GPU's f32 arithmetic stays inside it. `cellSize` is the terrain's L: a
 * box's x and z must lie within [−L, 2L) of its column's corner (a column owns the boxes whose middles it holds).
 * Refuses, naming the box: a value that is not finite; a half extent below 0, or a width (half[0], half[1]) beyond
 * 2^20 m; an axis not unit within 2^−10; x or z outside [−L, 2L); |y| or |y + 2·half[2]| beyond 2^20 m; a style that
 * is not a u8, a part that is not a whole number ≥ 0, a seed that is not a u32.
 */
export function packBoxes(boxes: readonly (Box | Slab | Pillar)[], cellSize: number): CityRows {
    if (!isCellSize(cellSize)) throw new RangeError(`packBoxes: cellSize ${cellSize} is not a power of two from 64 to 65536 (the terrain's L).`);
    if (!Array.isArray(boxes)) throw new RangeError('packBoxes: boxes must be an array of Box records (null-graph/city).');
    const L = cellSize, n = boxes.length, pageCount = Math.ceil(n / CITY_PAGE_ROWS);
    const rows = new ArrayBuffer(n * CITY_ROW_BYTES), pages = new ArrayBuffer(pageCount * CITY_PAGE_BYTES);
    const rv = new DataView(rows), pv = new DataView(pages), f = Math.fround;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let k = 0; k < n; k++) {
        const b = boxes[k];
        const no = (why: string): never => { throw new RangeError(`packBoxes: ${nameOf(b, k)} ${why}`); };
        if (b === null || typeof b !== 'object') no('is not a Box record.');
        const half = b.half, axis = b.axis;
        if (!half || !axis) no('has no half or axis.');
        for (const [name, v] of [['x', b.x], ['y', b.y], ['z', b.z], ['half[0]', half[0]], ['half[1]', half[1]], ['half[2]', half[2]], ['axis[0]', axis[0]], ['axis[1]', axis[1]]] as const) {
            if (typeof v !== 'number' || !Number.isFinite(v)) no(`has ${name} ${v}; every value must be a finite number.`);
        }
        for (let q = 0; q < 3; q++) if (half[q] < 0) no(`has half[${q}] ${half[q]}; a half extent is metres ≥ 0.`);
        for (let q = 0; q < 2; q++) if (half[q] > P2_20) no(`has half[${q}] ${half[q]}, beyond 2^20 m.`);
        const norm = Math.sqrt(axis[0] * axis[0] + axis[1] * axis[1]);
        if (!(Math.abs(norm - 1) <= P2_10)) no(`has an axis of length ${norm}; it must be a unit vector within 2^-10.`);
        if (!(b.x >= -L && b.x < 2 * L) || !(b.z >= -L && b.z < 2 * L)) no(`lies at (${b.x}, ${b.z}), outside [−L, 2L) = [${-L}, ${2 * L}) of its column's corner; give each box in its own column's frame.`);
        const h2 = 2 * half[2];
        if (!(Math.abs(b.y) <= P2_20) || !(Math.abs(b.y + h2) <= P2_20)) no(`spans y ${b.y} to ${b.y + h2}, beyond ±2^20 m.`);
        if (!(Number.isInteger(b.style) && b.style >= 0 && b.style <= 255)) no(`has style ${b.style}; a style is a u8.`);
        const part = (b.key as Partial<Box['key']> | undefined)?.part ?? 0;
        if (!(Number.isInteger(part) && part >= 0)) no(`has part ${part}; a part is a whole number ≥ 0.`);
        if (!(Number.isInteger(b.seed) && b.seed >= 0 && b.seed <= 0xffffffff)) no(`has seed ${b.seed}; a seed is a u32.`);

        // the row (§6.11): little-endian words
        const x = f(b.x), y = f(b.y), z = f(b.z), h = f(h2), hu = f(half[0]), hv = f(half[1]);
        const au = snorm(axis[0]), av = snorm(axis[1]), at = k * CITY_ROW_BYTES;
        rv.setFloat32(at, x, true); rv.setFloat32(at + 4, y, true); rv.setFloat32(at + 8, z, true);
        rv.setFloat32(at + 12, h, true); rv.setFloat32(at + 16, hu, true); rv.setFloat32(at + 20, hv, true);
        rv.setUint32(at + 24, ((au & 0xffff) | ((av & 0xffff) << 16)) >>> 0, true);
        rv.setUint32(at + 28, ((b.style & 0xff) | (Math.min(part, 255) << 8) | ((b.seed & 0xffff) << 16)) >>> 0, true);

        // the page's box, in f64 from the packed values: each row's box widened by its own δ
        const dx = unsnorm(au), dz = unsnorm(av);
        const ex = Math.abs(dx) * hu + Math.abs(dz) * hv, ez = Math.abs(dz) * hu + Math.abs(dx) * hv;
        const d = P2_6 + P2_M20 * (Math.abs(x) + Math.abs(y) + Math.abs(z) + hu + hv + h);
        x0 = Math.min(x0, x - ex - d); x1 = Math.max(x1, x + ex + d);
        y0 = Math.min(y0, y - d); y1 = Math.max(y1, y + h + d);
        z0 = Math.min(z0, z - ez - d); z1 = Math.max(z1, z + ez + d);
        if ((k + 1) % CITY_PAGE_ROWS === 0 || k === n - 1) {
            const page = Math.floor(k / CITY_PAGE_ROWS), p = page * CITY_PAGE_BYTES;
            pv.setFloat32(p, down(x0), true); pv.setFloat32(p + 4, down(y0), true); pv.setFloat32(p + 8, down(z0), true);
            pv.setUint32(p + 12, 0, true);
            pv.setFloat32(p + 16, up(x1), true); pv.setFloat32(p + 20, up(y1), true); pv.setFloat32(p + 24, up(z1), true);
            pv.setUint32(p + 28, k + 1 - page * CITY_PAGE_ROWS, true);
            x0 = y0 = z0 = Infinity; x1 = y1 = z1 = -Infinity;
        }
    }
    return { cellSize: L, count: n, rows, pages };
}
