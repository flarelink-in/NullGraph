// Exact references for S10's W1, in BigInt rationals: what ECMA-262 says each allowed operation returns. Nothing
// here calls the operation it checks: a double is taken apart into sign, integer significand and exponent, the
// mathematics is done on integers, and the result is rounded to the nearest representable value (ties to even), so
// an engine's answer is compared with the specification, not with another engine.

const dv = new DataView(new ArrayBuffer(8));
export const bitsOf = x => { dv.setFloat64(0, x); return dv.getBigUint64(0); };
export const fromBits = b => { dv.setBigUint64(0, b); return dv.getFloat64(0); };
const bitLen = v => (v === 0n ? 0 : v.toString(2).length);
const SIGN = 1n << 63n;

/** A finite double as { neg, M, E } with |x| = M·2^E, M an integer. */
export function decompose(x) {
    const b = bitsOf(x), neg = (b & SIGN) !== 0n, be = Number((b >> 52n) & 0x7ffn), f = b & ((1n << 52n) - 1n);
    return be === 0 ? { neg, M: f, E: -1074 } : { neg, M: f | (1n << 52n), E: be - 1075 };
}
const isNeg = x => (bitsOf(x) & SIGN) !== 0n;
const isNaN_ = x => x !== x;
const finite = x => x === x && x !== Infinity && x !== -Infinity;

/** The double q·2^E, which must be exactly representable (or overflow to ±Infinity). */
function makeDouble(neg, q, E) {
    if (q === 0n) return neg ? -0 : 0;
    const shift = 53 - bitLen(q);
    let qq, EE = E - shift;
    if (shift >= 0) qq = q << BigInt(shift);
    else {
        if ((q & ((1n << BigInt(-shift)) - 1n)) !== 0n) throw new Error('makeDouble: inexact');
        qq = q >> BigInt(-shift);
    }
    let be = EE + 1075;
    if (be >= 2047) return neg ? -Infinity : Infinity;
    if (be <= 0) {
        const sh = BigInt(1 - be);
        if ((qq & ((1n << sh) - 1n)) !== 0n) throw new Error('makeDouble: inexact subnormal');
        return fromBits((neg ? SIGN : 0n) | (qq >> sh));
    }
    return fromBits((neg ? SIGN : 0n) | (BigInt(be) << 52n) | (qq - (1n << 52n)));
}

/**
 * neg·num/den (num ≥ 0, den > 0) rounded to p significant bits, least quantum exponent eminQ, largest finite below
 * 2^(emax + 1); ties to even. Binary64: (53, −1074, 1023). Binary32: (24, −149, 127).
 */
export function roundRational(neg, num, den, p = 53, eminQ = -1074, emax = 1023) {
    if (num === 0n) return neg ? -0 : 0;
    const scaled = E => (E >= 0 ? [num, den << BigInt(E)] : [num << BigInt(-E), den]);
    let E = bitLen(num) - bitLen(den) - p;
    let [n, d] = scaled(E), q = n / d;
    while (q >= (1n << BigInt(p))) { E++; [n, d] = scaled(E); q = n / d; }
    while (q < (1n << BigInt(p - 1)) && E > eminQ) { E--; [n, d] = scaled(E); q = n / d; }
    if (E < eminQ) { E = eminQ; [n, d] = scaled(E); q = n / d; }
    const r = n - q * d;
    if (2n * r > d || (2n * r === d && (q & 1n) === 1n)) q += 1n;
    if (q === (1n << BigInt(p))) { q >>= 1n; E++; }
    if (q !== 0n && bitLen(q) + E > emax + 1) return neg ? -Infinity : Infinity;
    return makeDouble(neg, q, E);
}

const ratio = (neg, M, E) => (E >= 0 ? [neg, M << BigInt(E), 1n] : [neg, M, 1n << BigInt(-E)]);

// --- the operations ---------------------------------------------------------------------------------------------

function isqrt(n) {
    if (n < 2n) return n;
    let x = 1n << BigInt((bitLen(n) + 1) >> 1);
    for (;;) {
        const y = (x + n / x) >> 1n;
        if (y >= x) return x;
        x = y;
    }
}

export function sqrt(x) {
    if (isNaN_(x)) return NaN;
    if (x === 0) return x;
    if (x < 0) return NaN;
    if (x === Infinity) return x;
    let { M, E } = decompose(x);
    if (E & 1) { M <<= 1n; E -= 1; }
    const k = Math.max(0, Math.ceil((112 - bitLen(M)) / 2));
    const S = M << BigInt(2 * k), r = isqrt(S), exact = r * r === S;
    const sh = bitLen(r) - 53;                         // ≥ 2 by the choice of k
    let q = r >> BigInt(sh);
    const rem = r - (q << BigInt(sh)), half = 1n << BigInt(sh - 1);
    if (rem > half || (rem === half && (!exact || (q & 1n) === 1n))) q += 1n;
    let e = E / 2 - k + sh;
    if (q === (1n << 53n)) { q >>= 1n; e++; }
    return makeDouble(false, q, e);
}

export function fround(x) {
    if (!finite(x) || x === 0) return x;
    const { neg, M, E } = decompose(x);
    const [s, n, d] = ratio(neg, M, E);
    return roundRational(s, n, d, 24, -149, 127);
}

export function add(a, b) {
    if (isNaN_(a) || isNaN_(b)) return NaN;
    if (!finite(a) || !finite(b)) {
        if (!finite(a) && !finite(b)) return a === b ? a : NaN;
        return finite(a) ? b : a;
    }
    if (a === 0 && b === 0) return isNeg(a) && isNeg(b) ? -0 : 0;
    const A = decompose(a), B = decompose(b), e = Math.min(A.E, B.E);
    const SA = (A.neg ? -A.M : A.M) << BigInt(A.E - e), SB = (B.neg ? -B.M : B.M) << BigInt(B.E - e);
    const S = SA + SB;
    if (S === 0n) return 0;
    const [s, n, d] = ratio(S < 0n, S < 0n ? -S : S, e);
    return roundRational(s, n, d);
}
export const sub = (a, b) => add(a, -b);

export function mul(a, b) {
    if (isNaN_(a) || isNaN_(b)) return NaN;
    const neg = isNeg(a) !== isNeg(b);
    if (!finite(a) || !finite(b)) return a === 0 || b === 0 ? NaN : (neg ? -Infinity : Infinity);
    if (a === 0 || b === 0) return neg ? -0 : 0;
    const A = decompose(a), B = decompose(b);
    const [s, n, d] = ratio(neg, A.M * B.M, A.E + B.E);
    return roundRational(s, n, d);
}

export function div(a, b) {
    if (isNaN_(a) || isNaN_(b)) return NaN;
    const neg = isNeg(a) !== isNeg(b);
    if (!finite(a)) return finite(b) ? (neg ? -Infinity : Infinity) : NaN;
    if (!finite(b)) return neg ? -0 : 0;
    if (b === 0) return a === 0 ? NaN : (neg ? -Infinity : Infinity);
    if (a === 0) return neg ? -0 : 0;
    const A = decompose(a), B = decompose(b), k = A.E - B.E;
    return roundRational(neg, k >= 0 ? A.M << BigInt(k) : A.M, k >= 0 ? B.M : B.M << BigInt(-k));
}

export function mod(n, d) {
    if (isNaN_(n) || isNaN_(d) || !finite(n) || d === 0) return NaN;
    if (!finite(d)) return n;
    if (n === 0) return n;
    const A = decompose(n), B = decompose(d), e = Math.min(A.E, B.E);
    const r = (A.M << BigInt(A.E - e)) % (B.M << BigInt(B.E - e));
    return makeDouble(A.neg, r, e);
}

/** ⌊num/den⌋ for a positive den, num of either sign. */
const floorDiv = (num, den) => { const q = num / den; return num % den < 0n ? q - 1n : q; };

function integral(x, kind) {
    if (!finite(x) || x === 0) return x;
    const { neg, M, E } = decompose(x);
    if (E >= 0) return x;
    const k = BigInt(-E), den = 1n << k, s = neg ? -M : M;
    let q;
    if (kind === 'floor') q = floorDiv(s, den);
    else if (kind === 'ceil') q = -floorDiv(-s, den);
    else if (kind === 'trunc') q = s / den;
    else q = floorDiv(2n * s + den, 2n * den);         // round: ⌊x + 1/2⌋
    if (q === 0n) return neg ? -0 : 0;                 // a zero result keeps x's sign (ceil(−0.5), trunc, round(−0.4))
    return makeDouble(q < 0n, q < 0n ? -q : q, 0);
}
export const floor = x => integral(x, 'floor');
export const ceil = x => integral(x, 'ceil');
export const trunc = x => integral(x, 'trunc');
export const round = x => integral(x, 'round');

export const abs = x => (isNaN_(x) ? NaN : fromBits(bitsOf(x) & ~SIGN));
export const sign = x => (isNaN_(x) || x === 0 ? x : isNeg(x) ? -1 : 1);
export function min(a, b) {
    if (isNaN_(a) || isNaN_(b)) return NaN;
    if (a === 0 && b === 0) return isNeg(a) || isNeg(b) ? -0 : 0;
    return a < b ? a : b;
}
export function max(a, b) {
    if (isNaN_(a) || isNaN_(b)) return NaN;
    if (a === 0 && b === 0) return isNeg(a) && isNeg(b) ? -0 : 0;
    return a > b ? a : b;
}

/** The mathematical integer part of a finite double, as a BigInt (ToInt32's first step). */
function integerPart(x) {
    const { neg, M, E } = decompose(x);
    const m = E >= 0 ? M << BigInt(E) : M >> BigInt(-E);
    return neg ? -m : m;
}
export const toUint32Big = x => (finite(x) ? BigInt.asUintN(32, integerPart(x)) : 0n);
export const toInt32 = x => Number(BigInt.asIntN(32, toUint32Big(x)));
export const toUint32 = x => Number(toUint32Big(x));
export const clz32 = x => 32 - bitLen(toUint32Big(x));
export const imul = (a, b) => Number(BigInt.asIntN(32, toUint32Big(a) * toUint32Big(b)));

export const bigToNumber = b => roundRational(b < 0n, b < 0n ? -b : b, 1n);

/** A numeral "d.ddd…e±N" read exactly, then rounded once. */
export function parseDecimal(s) {
    const m = /^(-?)(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(s);
    if (!m) throw new Error(`parseDecimal: ${s}`);
    const digits = BigInt(m[2] + (m[3] ?? '')), exp = Number(m[4] ?? 0) - (m[3] ?? '').length;
    return exp >= 0 ? roundRational(m[1] === '-', digits * 10n ** BigInt(exp), 1n) : roundRational(m[1] === '-', digits, 10n ** BigInt(-exp));
}

/** Distance in units in the last place between two doubles of the same sign (±0 are 0 apart); Infinity across NaN or signs. */
export function ulps(a, b) {
    if (a !== a || b !== b) return (a !== a) === (b !== b) ? 0n : -1n;
    const ord = x => { const v = bitsOf(x); return (v & SIGN) ? -(v & ~SIGN) : v; };
    const d = ord(a) - ord(b);
    return d < 0n ? -d : d;
}
