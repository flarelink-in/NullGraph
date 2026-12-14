// The district layout's hash (docs/city-district-design.md §6.9): 1.3.5's MurmurHash3_x86_32, seeded with σ, over ten u32
// words [tag, rule, i low, i high, j low, j high, axis, n low, n high, side], finished with 40. i and j are the whole
// i64 range, two's complement; n is within ±2^53.

const C1 = 0xcc9e2d51 | 0, C2 = 0x1b873593 | 0, BYTES = 40, TWO32 = 4294967296;
const M32 = 0xffffffffn;

function mix(h: number, k: number): number {
    k = Math.imul(k, C1);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, C2);
    h ^= k;
    h = (h << 13) | (h >>> 19);
    return (Math.imul(h, 5) + 0xe6546b64) | 0;
}

function fmix(h: number): number {
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b | 0);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35 | 0);
    h ^= h >>> 16;
    return h >>> 0;
}

const tag = (s: string): number => ((s.charCodeAt(0) << 24) | (s.charCodeAt(1) << 16) | (s.charCodeAt(2) << 8) | s.charCodeAt(3)) >>> 0;

export const DTAG = {
    SITE_X: tag('DSIX'),
    SITE_Z: tag('DSIZ'),
    KEEP: tag('DKEP'),
    DIRECTION: tag('DDIR'),
    GRID: tag('DGRD'),
    LINE: tag('GBRK'),
    DROP: tag('GDRP'),
    STREET: tag('DSTR'),
} as const;

export const NONE = 0xffffffff;

/** The low and high words of an i64, two's complement. */
const lo = (v: bigint): number => Number(BigInt.asUintN(64, v) & M32) | 0;
const hi = (v: bigint): number => Number(BigInt.asUintN(64, v) >> 32n) | 0;

/** The u32 under `tg` for district (i, j), its rule, axis, n and side. */
export function districtHash(seed: number, tg: number, rule: number, i: bigint, j: bigint, axis: number, n: number, side: number): number {
    let h = seed | 0;
    h = mix(h, tg | 0);
    h = mix(h, rule | 0);
    h = mix(h, lo(i));
    h = mix(h, hi(i));
    h = mix(h, lo(j));
    h = mix(h, hi(j));
    h = mix(h, axis | 0);
    h = mix(h, n >>> 0);
    h = mix(h, Math.floor(n / TWO32) | 0);
    h = mix(h, side | 0);
    return fmix(h ^ BYTES);
}

/** A unit value in [0, 1): the top 24 bits. */
export const unit = (h: number): number => (h >>> 8) / 16777216;
