// Exact helpers for the terrain spikes (docs/terrain-design.md, E0.1: S10–S13).
//
// Everything here uses only what the design's §6.1 allows: Number's + − × ÷ % and comparisons,
// Math.floor/ceil/trunc/round/abs/sign/min/max/imul/clz32/fround/sqrt, bitwise operations, BigInt,
// DataView, and typed-array stores. It runs unchanged in Node, Bun, a SpiderMonkey shell and a page:
// no imports from a host, no console, no performance.

const scratch = new DataView(new ArrayBuffer(8));

/** An f64's two 32-bit words, [lo, hi], read little-endian. */
export function f64Words(x) {
    scratch.setFloat64(0, x, true);
    return [scratch.getUint32(0, true), scratch.getUint32(4, true)];
}

/** The f64 whose words are (lo, hi). */
export function f64FromWords(lo, hi) {
    scratch.setUint32(0, lo >>> 0, true);
    scratch.setUint32(4, hi >>> 0, true);
    return scratch.getFloat64(0, true);
}

/** The f64 built from a sign, a biased exponent (0–2047) and a 52-bit fraction given as hi 20 bits and lo 32 bits. */
export function f64FromParts(sign, biasedExp, fracHi, fracLo) {
    return f64FromWords(fracLo >>> 0, ((sign ? 0x80000000 : 0) | ((biasedExp & 0x7ff) << 20) | (fracHi & 0xfffff)) >>> 0);
}

/** The f32 bits of x after the conversion DataView applies (round to nearest, ties to even). */
export function f32Bits(x) {
    scratch.setFloat32(0, x, true);
    return scratch.getUint32(0, true);
}

/** The f32 whose bits are b, as a Number. */
export function f32FromBits(b) {
    scratch.setUint32(0, b >>> 0, true);
    return scratch.getFloat32(0, true);
}

/** 2^k as an f64, built from its bits: no `**`, no Math.pow. Normal range only (−1022 ≤ k ≤ 1023). */
export function pow2(k) {
    if (!(k >= -1022 && k <= 1023) || k !== Math.floor(k)) throw new RangeError(`pow2: ${k} is outside −1022…1023`);
    return f64FromParts(0, k + 1023, 0, 0);
}

/**
 * Doubles packed little-endian through DataView (the design's byte rule, §6.1). A NaN is written as the one
 * canonical quiet NaN: DataView may write any NaN encoding (ECMA-262 NumericToRawBytes), so raw NaN bits would
 * differ between engines for no reason that matters.
 */
export function packF64(values, out = new Uint8Array(values.length * 8), at = 0) {
    const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
    for (let i = 0; i < values.length; i++) {
        const v = values[i], o = at + i * 8;
        if (v !== v) { dv.setUint32(o, 0, true); dv.setUint32(o + 4, 0x7ff80000, true); } else dv.setFloat64(o, v, true);
    }
    return out;
}

/** Floats packed little-endian as f32 (each value rounded as Float32Array stores round it). NaN canonical. */
export function packF32(values, out = new Uint8Array(values.length * 4), at = 0) {
    const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
    for (let i = 0; i < values.length; i++) {
        const v = values[i], o = at + i * 4;
        if (v !== v) dv.setUint32(o, 0x7fc00000, true); else dv.setFloat32(o, v, true);
    }
    return out;
}

/** u32 values packed little-endian. */
export function packU32(values, out = new Uint8Array(values.length * 4)) {
    const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
    for (let i = 0; i < values.length; i++) dv.setUint32(i * 4, values[i] >>> 0, true);
    return out;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Standard base64 (RFC 4648, with padding). Shells have no btoa. */
export function base64(bytes) {
    const parts = [];
    let s = '', i = 0;
    const n = bytes.length;
    for (; i + 2 < n; i += 3) {
        const v = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
        s += B64[v >>> 18] + B64[(v >>> 12) & 63] + B64[(v >>> 6) & 63] + B64[v & 63];
        if (s.length >= 65536) { parts.push(s); s = ''; }
    }
    if (i < n) {
        const v = (bytes[i] << 16) | (i + 1 < n ? bytes[i + 1] << 8 : 0);
        s += B64[v >>> 18] + B64[(v >>> 12) & 63] + (i + 1 < n ? B64[(v >>> 6) & 63] : '=') + '=';
    }
    parts.push(s);
    return parts.join('');
}

/** Mulberry32 as u32s: the portfolio's generator (noise.ts, rng), returning the raw word instead of a fraction. */
export function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return (t ^ (t >>> 14)) >>> 0;
    };
}

/** BigInt floor division for a positive divisor: q = ⌊n / d⌋, so that n = q·d + r with 0 ≤ r < d (Euclidean). */
export function floorDiv(n, d) {
    if (d <= 0n) throw new RangeError('floorDiv: the divisor must be positive');
    const q = n / d;                 // truncates toward zero
    return (n % d < 0n) ? q - 1n : q;
}

/** A signed BigInt as four u32 limbs of its 128-bit two's complement, low to high (the design's §6.2 encoding). */
export function limbs128(v) {
    if (v < -(1n << 127n) || v >= (1n << 127n)) throw new RangeError('limbs128: outside the signed 128-bit range');
    const u = BigInt.asUintN(128, v);
    return [
        Number(u & 0xffffffffn),
        Number((u >> 32n) & 0xffffffffn),
        Number((u >> 64n) & 0xffffffffn),
        Number((u >> 96n) & 0xffffffffn),
    ];
}
