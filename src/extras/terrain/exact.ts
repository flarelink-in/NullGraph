// Exact helpers for null-graph/terrain (docs/terrain-design.md §6.1). Only what ECMA-262 specifies exactly is used
// here and anywhere in this entry: + − × ÷ % and comparisons; Math.floor/ceil/trunc/round/abs/sign/min/max/imul/
// clz32/fround/sqrt; bitwise operations; BigInt arithmetic; DataView; typed-array stores. EH9 scans for the rest.

const scratch = new DataView(new ArrayBuffer(8));

/** An f64's two 32-bit words, [lo, hi]. */
export function f64Words(x: number): [number, number] {
    scratch.setFloat64(0, x, true);
    return [scratch.getUint32(0, true), scratch.getUint32(4, true)];
}

/** The f64 whose words are (lo, hi). */
export function f64FromWords(lo: number, hi: number): number {
    scratch.setUint32(0, lo >>> 0, true);
    scratch.setUint32(4, hi >>> 0, true);
    return scratch.getFloat64(0, true);
}

/** The next f64 above x (Infinity stays; −0 and +0 step to the least subnormal). */
export function nextUp(x: number): number {
    if (x !== x || x === Infinity) return x;
    if (x === 0) return 5e-324;
    let [lo, hi] = f64Words(x);
    if (x > 0) {
        lo = (lo + 1) >>> 0;
        if (lo === 0) hi = (hi + 1) >>> 0;
    } else {
        if (lo === 0) hi = (hi - 1) >>> 0;
        lo = (lo - 1) >>> 0;
    }
    return f64FromWords(lo, hi);
}

/** The next f64 below x. */
export function nextDown(x: number): number {
    return -nextUp(-x);
}

/** Whether x is a power of two between 2^−1022 and 2^1023, read from its bits. */
export function isPowerOfTwo(x: number): boolean {
    if (!(x > 0) || x === Infinity) return false;
    const [lo, hi] = f64Words(x);
    return lo === 0 && (hi & 0xfffff) === 0 && (hi >>> 20) !== 0;
}

/** ⌊n / d⌋ for a positive d: n = q·d + r with 0 ≤ r < d (Euclidean division, §6.2). */
export function floorDiv(n: bigint, d: bigint): bigint {
    const q = n / d;
    return n % d < 0n ? q - 1n : q;
}

const I128_MIN = -(1n << 127n), I128_END = 1n << 127n, U32 = 0xffffffffn;

/** A signed BigInt as four u32 limbs of its 128-bit two's complement, low to high (§6.2). */
export function limbs128(v: bigint): [number, number, number, number] {
    if (v < I128_MIN || v >= I128_END) throw new RangeError('terrain: a lattice coordinate is outside the signed 128-bit range.');
    const u = BigInt.asUintN(128, v);
    return [Number(u & U32), Number((u >> 32n) & U32), Number((u >> 64n) & U32), Number((u >> 96n) & U32)];
}

const TWO32 = 4294967296;

/** limbs + f for a small signed integer f (|f| < 2^31), modulo 2^128, with the carry propagated by hand. */
export function addSmall(b: readonly number[], f: number): [number, number, number, number] {
    let v = b[0] + f, c = Math.floor(v / TWO32);
    const l0 = v - c * TWO32;
    v = b[1] + c; c = Math.floor(v / TWO32);
    const l1 = v - c * TWO32;
    v = b[2] + c; c = Math.floor(v / TWO32);
    const l2 = v - c * TWO32;
    v = b[3] + c; c = Math.floor(v / TWO32);
    return [l0, l1, l2, v - c * TWO32];
}

/** An integer with thousands separators, for messages (no locale). */
export function grouped(n: number): string {
    const s = String(Math.round(Math.abs(n)));
    let out = '';
    for (let k = 0; k < s.length; k++) out += (k > 0 && (s.length - k) % 3 === 0 ? ',' : '') + s[k];
    return (n < 0 ? '-' : '') + out;
}
