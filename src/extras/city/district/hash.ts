// The district layout's hash (docs/city-district-design.md §6.9): 1.3.5's MurmurHash3_x86_32, seeded with σ, over ten u32
// words [tag, rule, i low, i high, j low, j high, axis, n low, n high, side], finished with 40. i and j are the whole
// i64 range, two's complement; n is within ±2^53. G2's lots reuse the ten words as [tag, rule, i low, i high, j low,
// j high, side, n, l, s] (§6.10); Y1's slabs as [tag, 0, i low, i high, j low, j high, axis, line, segment, deck]
// (docs/city-deck-design.md §6.11).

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

// pure: an app that never makes a district carries none of its tags
export const DTAG = {
    SITE_X: /* @__PURE__ */ tag('DSIX'),
    SITE_Z: /* @__PURE__ */ tag('DSIZ'),
    KEEP: /* @__PURE__ */ tag('DKEP'),
    DIRECTION: /* @__PURE__ */ tag('DDIR'),
    GRID: /* @__PURE__ */ tag('DGRD'),
    LINE: /* @__PURE__ */ tag('GBRK'),
    DROP: /* @__PURE__ */ tag('GDRP'),
    STREET: /* @__PURE__ */ tag('DSTR'),
    // G2 (§6.10): a block left open; a run's width; a lot's massing rule, podium, tower or not, shaft, style and seed
    OPEN: /* @__PURE__ */ tag('LOPN'),
    WIDTH: /* @__PURE__ */ tag('LWID'),
    RULE: /* @__PURE__ */ tag('MRUL'),
    PODIUM: /* @__PURE__ */ tag('MPOD'),
    TOWER: /* @__PURE__ */ tag('MTWR'),
    SHAFT: /* @__PURE__ */ tag('MSHF'),
    STYLE: /* @__PURE__ */ tag('MSTY'),
    SEED: /* @__PURE__ */ tag('MSED'),
    // Y1 (docs/city-deck-design.md §6.11): an avenue opened as a canyon, the decks it keeps; a slab's seed
    CANYON: /* @__PURE__ */ tag('YCAN'),
    KEPT: /* @__PURE__ */ tag('YKPT'),
    SLAB: /* @__PURE__ */ tag('YSED'),
    // Y2: a block's hall, its span and its floor; a block slab's seed, a pillar's
    HALL: /* @__PURE__ */ tag('YHAL'),
    SPAN: /* @__PURE__ */ tag('YHSP'),
    FLOOR: /* @__PURE__ */ tag('YHFL'),
    BLOCK: /* @__PURE__ */ tag('YBSD'),
    PILLAR: /* @__PURE__ */ tag('YPSD'),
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

/**
 * G2's u32 under `tg` for a lot's place (§6.10): district (i, j), its rule, and the words side, n, l and s, each a u32
 * (two's complement for the block's line indices n and l; NONE where a value is a block's or a run's).
 */
export function lotHash(seed: number, tg: number, rule: number, i: bigint, j: bigint, side: number, n: number, l: number, s: number): number {
    let h = seed | 0;
    h = mix(h, tg | 0);
    h = mix(h, rule | 0);
    h = mix(h, lo(i));
    h = mix(h, hi(i));
    h = mix(h, lo(j));
    h = mix(h, hi(j));
    h = mix(h, side | 0);
    h = mix(h, n | 0);
    h = mix(h, l | 0);
    h = mix(h, s | 0);
    return fmix(h ^ BYTES);
}

/** A unit value in [0, 1): the top 24 bits. */
export const unit = (h: number): number => (h >>> 8) / 16777216;
