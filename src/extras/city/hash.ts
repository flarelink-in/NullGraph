// The layout's one hash (docs/city-design.md §6.1 and its schema gate, §6.11): the terrain's MurmurHash3_x86_32,
// seeded with σ, over ten u32 words [tag, rule, road id, lane rule, lane side, j low, j high, side, k low, k high],
// finished with their byte count, 40. Integers of up to 53 bits are two words, low then high, two's complement.

const C1 = 0xcc9e2d51 | 0, C2 = 0x1b873593 | 0;
const WORDS = 10, BYTES = 4 * WORDS;
const TWO32 = 4294967296;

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

/** Four ASCII letters as a u32, the first in the high byte. */
const tag = (s: string): number => ((s.charCodeAt(0) << 24) | (s.charCodeAt(1) << 16) | (s.charCodeAt(2) << 8) | s.charCodeAt(3)) >>> 0;

/** The along-rules' tags (F1), the frontage rules' (F2), the settlements' and lanes' (F3). */
export const TAG = {
    ALONG_BREAK: tag('ABRK'),
    ALONG_KEEP: tag('AKEP'),
    ALONG_KIND: tag('AKND'),
    ALONG_OFFSET: tag('AOFF'),
    ALONG_SEED: tag('ASED'),
    FRONT_BREAK: tag('FBRK'),
    FRONT_MERGE: tag('FMRG'),
    FRONT_KEEP: tag('FKEP'),
    FRONT_KIND: tag('FKND'),
    FRONT_SETBACK: tag('FSET'),
    FRONT_SEED: tag('FSED'),
    SETTLE_BREAK: tag('SBRK'),
    SETTLE_KEEP: tag('SKEP'),
    SETTLE_EXTENT: tag('SEXT'),
    LANE_BREAK: tag('LBRK'),
    LANE_KEEP: tag('LKEP'),
} as const;

/** The side word of a value of the road's lattice, shared by both sides. */
export const NO_SIDE = 0xffffffff;

/** A road key's five words: a game road's id, then four 0xffffffff where a lane's rule, side and start would be. */
export type RoadWords = readonly [number, number, number, number, number];
export const gameRoadWords = (id: number): RoadWords => [id >>> 0, NO_SIDE, NO_SIDE, NO_SIDE, NO_SIDE];
/** A lane's five words (F3): its origin road's id, its rule's id, its side (0 right, 1 left), j low and high. */
export const laneRoadWords = (road: number, rule: number, side: 1 | -1, j: number): RoadWords =>
    [road >>> 0, rule >>> 0, side === 1 ? 0 : 1, j >>> 0, Math.floor(j / TWO32) >>> 0];

/** The u32 for one place: rule `rule`'s value under `tg` at (road, side, k). `side` is 0 right, 1 left, or NO_SIDE. */
export function placeHash(seed: number, tg: number, rule: number, road: RoadWords, side: number, k: number): number {
    let h = seed | 0;
    h = mix(h, tg | 0);
    h = mix(h, rule | 0);
    h = mix(h, road[0] | 0);
    h = mix(h, road[1] | 0);
    h = mix(h, road[2] | 0);
    h = mix(h, road[3] | 0);
    h = mix(h, road[4] | 0);
    h = mix(h, side | 0);
    h = mix(h, k >>> 0);            // ToUint32: k mod 2^32, the low word
    h = mix(h, Math.floor(k / TWO32) | 0);   // the high word, two's complement
    return fmix(h ^ BYTES);
}

/** A unit value in [0, 1): the top 24 bits, exactly. */
export const unit = (h: number): number => (h >>> 8) / 16777216;

/** The index of the first weight whose running sum is above u·W (W the weights summed in order). */
export function choose(u: number, weights: readonly { readonly weight: number }[], total: number): number {
    const t = u * total;
    let run = 0, last = -1;
    for (let i = 0; i < weights.length; i++) {
        const w = weights[i].weight;
        if (!(w > 0)) continue;
        run = run + w;
        last = i;
        if (t < run) return i;
    }
    return last;                    // unreachable for u < 1: u·W < W
}

/** The weights summed in order. */
export function weightTotal(weights: readonly { readonly weight: number }[]): number {
    let total = 0;
    for (const w of weights) total = total + w.weight;
    return total;
}
