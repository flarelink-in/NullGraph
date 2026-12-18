// The district tests' slow references, apart from the layout's code: MurmurHash3_x86_32 from its definition over bytes
// with BigInt products, G2's lot words (docs/city-district-design.md §6.10), the choice by weight, and a lot's massing from
// the gate's rows. DH15's (test/city-district-lots.test.mjs) and YH10's (test/city-deck.test.mjs, Y2's halls and roof).

import { SEED_D as SEED } from './district-fixtures.mjs';

// MurmurHash3_x86_32 from its definition, over bytes, with BigInt products: DH15's own, apart from the layout's
const M32 = 0xffffffffn;
const mul = (a, b) => Number((BigInt(a >>> 0) * BigInt(b >>> 0)) & M32);
const rotl = (x, r) => ((x << r) | (x >>> (32 - r))) >>> 0;
export function murmur3(bytes, seed) {
    let h = seed >>> 0;
    const blocks = bytes.length >> 2;
    for (let i = 0; i < blocks; i++) {
        let k = (bytes[4 * i] | (bytes[4 * i + 1] << 8) | (bytes[4 * i + 2] << 16) | (bytes[4 * i + 3] << 24)) >>> 0;
        k = mul(rotl(mul(k, 0xcc9e2d51), 15), 0x1b873593);
        h = (mul(rotl((h ^ k) >>> 0, 13), 5) + 0xe6546b64) >>> 0;
    }
    let k = 0;
    const tail = bytes.length & 3, o = 4 * blocks;
    if (tail >= 3) k ^= bytes[o + 2] << 16;
    if (tail >= 2) k ^= bytes[o + 1] << 8;
    if (tail >= 1) { k ^= bytes[o]; h = (h ^ mul(rotl(mul(k >>> 0, 0xcc9e2d51), 15), 0x1b873593)) >>> 0; }
    h = (h ^ bytes.length) >>> 0;
    h = mul((h ^ (h >>> 16)) >>> 0, 0x85ebca6b);
    h = mul((h ^ (h >>> 13)) >>> 0, 0xc2b2ae35);
    return (h ^ (h >>> 16)) >>> 0;
}
export const NONE = 0xffffffff;
const u32 = v => Number(BigInt.asUintN(32, BigInt(v)));
const tagWord = s => ((s.charCodeAt(0) << 24) | (s.charCodeAt(1) << 16) | (s.charCodeAt(2) << 8) | s.charCodeAt(3)) >>> 0;
/** §6.10's lot words: [tag, rule, i low, i high, j low, j high, side, n, l, s], each a u32 little-endian. */
export function lotHash(tag, rule, district, side, n, l, s) {
    const i = BigInt.asUintN(64, district.i), j = BigInt.asUintN(64, district.j);
    const words = [tagWord(tag), u32(rule), Number(i & M32), Number(i >> 32n), Number(j & M32), Number(j >> 32n), u32(side), u32(n), u32(l), u32(s)];
    const bytes = new Uint8Array(40);
    words.forEach((w, k) => { bytes[4 * k] = w & 255; bytes[4 * k + 1] = (w >>> 8) & 255; bytes[4 * k + 2] = (w >>> 16) & 255; bytes[4 * k + 3] = w >>> 24; });
    return murmur3(bytes, SEED);
}
export const unitOf = h => Math.floor(h / 256) / 16777216;
/** 1.3.5's choice by weight: the first index whose running sum of weights is above u times their total. */
export function pick(u, list) {
    const total = list.reduce((a, x) => a + x.weight, 0);
    let run = 0, last = -1;
    for (let i = 0; i < list.length; i++) {
        if (!(list[i].weight > 0)) continue;
        run += list[i].weight; last = i;
        if (u * total < run) return i;
    }
    return last;
}

/** §6.10's rows "Density" to "Boxes" for a lot: its rule, style and seed, and its parts with their storeys below. */
export function referenceMassing(recipe, lay, t, rho) {
    const k = t.key, gi = lay.district(k.district).grid, LR = recipe.grids[gi].lots;
    const h = (tag, rule) => lotHash(tag, rule, k.district, k.side, k.n, k.l, k.s);
    const ri = LR.massing[pick(unitOf(h('MRUL', gi)), LR.massing)].rule, M = recipe.massing[ri];
    const style = M.styles[pick(unitOf(h('MSTY', ri)), M.styles)].style, seed = h('MSED', ri);
    const storeys = (range, tag) => range[0] + Math.min(range[1] - range[0], Math.floor((range[1] - range[0] + 1) * rho * unitOf(h(tag, ri))));
    const np = storeys(M.podium, 'MPOD');
    const tw = M.tower, ns = tw && unitOf(h('MTWR', ri)) < Math.min(1, tw.share * rho * (k.side >= 4 ? (tw.corner ?? 1) : 1)) ? storeys(tw.storeys, 'MSHF') : 0;
    const fu = t.half[0] - LR.gap / 2, fv = t.half[1] - LR.gap / 2, parts = [];
    let below = 0, last;
    const narrow = (a, b) => 2 * Math.min(a, b) < M.least;
    if (np > 0) {
        if (narrow(fu, fv)) return { rule: ri, style, seed, parts, sections: 0, crowned: false };
        parts.push({ part: 0, hu: fu, hv: fv, n: np, below }); below += np; last = [fu, fv];
    }
    let sections = 0;
    for (let s = 0; s * (tw?.every ?? 1) < ns; s++) {
        const inset = tw.inset + s * tw.setback, hu = fu - inset, hv = fv - inset;
        if (narrow(hu, hv)) break;
        const n = Math.min(tw.every, ns - s * tw.every);
        parts.push({ part: s + 1, hu, hv, n, below }); below += n; last = [hu, hv]; sections++;
    }
    const crowned = M.crown !== undefined && last !== undefined && !narrow(last[0] - M.crown.inset, last[1] - M.crown.inset);
    if (crowned) parts.push({ part: sections + 1, hu: last[0] - M.crown.inset, hv: last[1] - M.crown.inset, n: M.crown.storeys, below });
    return { rule: ri, style, seed, parts, sections, crowned };
}
