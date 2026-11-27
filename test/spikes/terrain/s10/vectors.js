// S10's inputs, built in every engine from integer seeds with exact operations only (Mulberry32, DataView, BigInt),
// so each engine computes on the same bits; each engine hashes its inputs and the runner checks the hashes agree.
// The runner (Node) builds them again with this same code to compute the exact references (reference.mjs).

import { mulberry32, f64Words, f64FromWords, f64FromParts, f32FromBits, pow2 } from '../lib/bits.js';

const U32 = 4294967296;

export function nextUp(x) {
    if (x !== x || x === Infinity) return x;
    if (x === 0) return Number.MIN_VALUE;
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
export const nextDown = x => -nextUp(-x);

/** A double with a biased exponent in [e0, e1] and a random fraction; a random sign when signed. */
function randomBits(rnd, e0, e1, signed) {
    const e = e0 + (rnd() % (e1 - e0 + 1));
    return f64FromParts(signed ? rnd() & 1 : 0, e, rnd() & 0xfffff, rnd());
}
const uniform = (rnd, a, b) => a + (b - a) * (rnd() / U32);

function bitLength(v) { return v === 0n ? 0 : v.toString(2).length; }

/** The double sig·2^e2 for sig in [2^52, 2^53) (normal range only). */
function doubleFromSig(sig, e2) {
    const frac = sig - (1n << 52n);
    return f64FromParts(0, e2 + 52 + 1023, Number(frac >> 32n), Number(frac & 0xffffffffn));
}

// ------------------------------------------------------------------------------------------------------------------
// W1: the operations the design allows, on the inputs where a wrong implementation would show
// ------------------------------------------------------------------------------------------------------------------

/** sqrt: the doubles just below and just above the square of a midpoint between two doubles (the hardest to round), near squares, everything else. */
export function sqrtInputs() {
    const rnd = mulberry32(0x53510001);
    const xs = [0, -0, 1, 2, 4, 0.25, Infinity, -Infinity, NaN, -1, -Number.MIN_VALUE, Number.MIN_VALUE,
        Number.MAX_VALUE, 2.2250738585072014e-308, nextDown(2.2250738585072014e-308)];
    for (let k = 0; k < 1500; k++) {
        const F = (BigInt(rnd() & 0xfffff) << 32n) | BigInt(rnd());
        const M = (1n << 53n) + 2n * F + 1n;                // the midpoint m = M·2^(E−53), between two doubles
        const S = M * M, shift = bitLength(S) - 53;
        const down = S >> BigInt(shift), E = (rnd() % 1001) - 500, e2 = shift + 2 * (E - 53);
        xs.push(doubleFromSig(down, e2));                   // just below m²: sqrt must round down
        const up = down + 1n;
        xs.push(up === (1n << 53n) ? doubleFromSig(1n << 52n, e2 + 1) : doubleFromSig(up, e2));   // just above: up
    }
    for (let k = 0; k < 500; k++) {
        const r = (rnd() >>> 6) + 1, sq = r * r;              // exact, below 2^52
        xs.push(sq, nextUp(sq), nextDown(sq));
    }
    for (let k = 0; k < 1500; k++) xs.push(randomBits(rnd, 0, 2046, false));
    return Float64Array.from(xs);
}

/** fround: exact ties between f32 neighbours and their f64 neighbours, f32 subnormals, the overflow threshold, everything else. */
export function froundInputs() {
    const rnd = mulberry32(0x53510002);
    const threshold = 3.4028235677973366e38;                // (2 − 2^−24)·2^127: from here up, Infinity
    const xs = [0, -0, Infinity, -Infinity, NaN, 1, -1, 3.4028234663852886e38, threshold, nextDown(threshold),
        nextUp(threshold), -threshold, pow2(-149), pow2(-150), nextUp(pow2(-150)), nextDown(pow2(-150)), pow2(-126),
        nextDown(pow2(-126)), 1 + pow2(-24), 1 + pow2(-23) + pow2(-24), Number.MIN_VALUE];
    for (let k = 0; k < 1500; k++) {
        const e = 1 + (rnd() % 253), v = f32FromBits((e << 23) | (rnd() & 0x7fffff));
        const mid = v + pow2(e - 127 - 24);                 // exact: 25 significant bits
        xs.push(mid, nextUp(mid), nextDown(mid), -mid);
    }
    for (let k = 0; k < 300; k++) {
        const mid = (2 * (rnd() & 0x7fffff) + 1) * pow2(-150);
        xs.push(mid, nextUp(mid), nextDown(mid));
    }
    for (let k = 0; k < 1000; k++) xs.push(randomBits(rnd, 0, 2046, true));
    return Float64Array.from(xs);
}

/** Pairs for + − × ÷ %: moderate, full-range and tiny magnitudes, exact ties for +, cancellations. */
export function pairInputs() {
    const rnd = mulberry32(0x53510003);
    const a = [], b = [];
    const push = (x, y) => { a.push(x); b.push(y); };
    const specials = [0, -0, 1, -1, Infinity, -Infinity, NaN, Number.MIN_VALUE, Number.MAX_VALUE, 0.1, 3];
    for (const x of specials) for (const y of specials) push(x, y);
    for (let k = 0; k < 800; k++) push(randomBits(rnd, 1000, 1046, true), randomBits(rnd, 1000, 1046, true));
    for (let k = 0; k < 400; k++) push(randomBits(rnd, 0, 2046, true), randomBits(rnd, 0, 2046, true));
    for (let k = 0; k < 300; k++) push(randomBits(rnd, 0, 60, true), randomBits(rnd, 900, 1100, true));   // subnormal results
    for (let k = 0; k < 300; k++) {
        const x = randomBits(rnd, 1000, 1100, false), [, hi] = f64Words(x);
        const half = pow2(((hi >>> 20) & 0x7ff) - 1023 - 53);   // half an ulp of x: x + half is an exact tie
        push(x, rnd() & 1 ? half : -half);
    }
    for (let k = 0; k < 300; k++) { const x = randomBits(rnd, 1000, 1100, true); push(x, nextUp(x)); }
    push(9007199254740992, 1); push(9007199254740992, 3); push(1, 1.1102230246251565e-16);
    return [Float64Array.from(a), Float64Array.from(b)];
}

/** floor, ceil, trunc, round: half-integers and their neighbours, the classic round traps, large and tiny values. */
export function roundingInputs() {
    const rnd = mulberry32(0x53510004);
    const xs = [0, -0, 0.5, -0.5, 1.5, -1.5, 2.5, -2.5, 0.49999999999999994, -0.49999999999999994, 4503599627370495.5,
        -4503599627370495.5, 4503599627370496, 9007199254740991, -9007199254740991, Infinity, -Infinity, NaN,
        Number.MIN_VALUE, -Number.MIN_VALUE, 1e300, -1e300, 0.9999999999999999, -0.9999999999999999];
    for (let k = 0; k < 600; k++) {
        const h = Math.floor(uniform(rnd, -1e6, 1e6)) + 0.5;
        xs.push(h, nextUp(h), nextDown(h));
    }
    for (let k = 0; k < 500; k++) xs.push(randomBits(rnd, 0, 2046, true));
    return Float64Array.from(xs);
}

/** Conversions to 32-bit integers (`x | 0`, `x >>> 0`, Math.imul's and clz32's inputs): fractions, negatives, past 2^32 and 2^53. */
export function int32Inputs() {
    const rnd = mulberry32(0x53510005);
    const xs = [0, -0, 0.5, -0.5, -1.5, 2147483647, 2147483648, -2147483648, -2147483649, 4294967295, 4294967296,
        4294967297, 9007199254740993, -9007199254740993, 1e20, -1e20, 1.8446744073709552e19, Infinity, -Infinity, NaN];
    for (let k = 0; k < 400; k++) xs.push(rnd(), rnd() | 0);
    for (let k = 0; k < 400; k++) xs.push(randomBits(rnd, 1023, 1023 + 90, true));
    return Float64Array.from(xs);
}

/** BigInts for Number(bigint), including exact ties at 2^53 and beyond, and values past the double range. */
export function bigintInputs() {
    const rnd = mulberry32(0x53510006);
    const out = [0n, 1n, -1n, (1n << 53n) + 1n, (1n << 54n) + 2n, (1n << 53n) + 3n, -((1n << 53n) + 1n), (1n << 1024n),
        (1n << 1024n) - (1n << 970n), (1n << 1024n) - (1n << 971n), ((1n << 53n) - 1n) << 971n];
    for (let k = 0; k < 400; k++) {
        const words = 1 + (rnd() % 34);
        let v = 0n;
        for (let w = 0; w < words; w++) v = (v << 32n) | BigInt(rnd());
        out.push(rnd() & 1 ? -v : v);
    }
    for (let k = 0; k < 100; k++) {                          // exact ties: (2^53 + odd)·2^s... as a 54-bit odd times a power of two
        const odd = (1n << 53n) + (BigInt(rnd() & 0xfffff) << 33n) + (BigInt(rnd()) << 1n) + 1n;
        out.push(odd << BigInt(rnd() % 900));
    }
    return out;
}

/**
 * Decimal strings of more than 20 significant digits around midpoints between doubles. ECMA-262 lets an engine
 * read only the first 20 digits of such a numeral; these strings round differently if one does.
 */
export function decimalInputs() {
    const rnd = mulberry32(0x53510007);
    const out = [];
    for (let k = 0; k < 120; k++) {
        const F = (BigInt(rnd() & 0xfffff) << 32n) | BigInt(rnd());
        const M = (1n << 53n) + 2n * F + 1n;                // odd: m = M·2^p is a midpoint
        const p = -53 - (rnd() % 60);                          // m between 2^−60 and 1 or so
        const digits = (M * 5n ** BigInt(-p)).toString();     // m·10^(−p) = M·5^(−p): an integer
        const sci = (ds, exp) => `${ds[0]}.${ds.slice(1)}e${exp}`;
        const exp = digits.length - 1 + p;                    // m = 0.d1d2… × 10^(len + p) = d1.d2… × 10^(len − 1 + p)
        out.push(sci(digits, exp));                           // the exact midpoint: ties to even
        out.push(sci(digits + '000000001', exp));             // just above: rounds up
        out.push(sci(digits.slice(0, 22), exp));              // 22 digits, just below: rounds down
    }
    return out;
}

// ------------------------------------------------------------------------------------------------------------------
// W2: the functions ECMA-262 §21.3.2 calls implementation-approximated, and **
// ------------------------------------------------------------------------------------------------------------------

/** Unary inputs by domain: 2,048 each plus specials. */
export function unaryInputs(domain, seed) {
    const rnd = mulberry32(seed);
    const xs = [0, -0, Infinity, -Infinity, NaN, 1, -1, 0.5, -0.5, Number.MIN_VALUE, Number.MAX_VALUE];
    const n = 2048;
    for (let k = 0; k < n; k++) {
        const pick = rnd() % 10;
        switch (domain) {
            case 'trig':
                if (pick < 4) xs.push(uniform(rnd, -6.283185307179586, 6.283185307179586));
                else if (pick < 6) xs.push(uniform(rnd, -1e4, 1e4));
                else if (pick < 7) xs.push(randomBits(rnd, 1050, 2046, true));
                else if (pick < 8) xs.push(randomBits(rnd, 0, 1000, true));
                else {
                    // the portfolio's own arguments: z·0.007, z·0.018 + 1.3, z·0.0085 + 0.4, z·0.021 + 2.0 along its ground
                    const z = uniform(rnd, -4400, 2600), c = rnd() & 3;
                    xs.push(c === 0 ? z * 0.007 : c === 1 ? z * 0.018 + 1.3 : c === 2 ? z * 0.0085 + 0.4 : z * 0.021 + 2.0);
                }
                break;
            case 'unit':
                if (pick < 6) xs.push(uniform(rnd, -1, 1));
                else if (pick < 8) xs.push((rnd() & 1 ? 1 : -1) * (1 - randomBits(rnd, 960, 1020, false)));
                else xs.push(randomBits(rnd, 0, 1020, true));
                break;
            case 'wide':
                if (pick < 6) xs.push(randomBits(rnd, 900, 1150, true));
                else if (pick < 8) xs.push(uniform(rnd, -10, 10));
                else xs.push(randomBits(rnd, 0, 2046, true));
                break;
            case 'hyper':
                if (pick < 6) xs.push(uniform(rnd, -20, 20));
                else if (pick < 9) xs.push(uniform(rnd, -712, 712));
                else xs.push(randomBits(rnd, 0, 1020, true));
                break;
            case 'ge1':
                if (pick < 4) xs.push(1 + randomBits(rnd, 900, 1020, false));
                else if (pick < 8) xs.push(uniform(rnd, 1, 1e6));
                else xs.push(randomBits(rnd, 1023, 2046, false));
                break;
            case 'exp':
                if (pick < 4) xs.push(uniform(rnd, -745, 710));
                else if (pick < 6) xs.push(uniform(rnd, -1, 1));
                else if (pick < 8) { const d = uniform(rnd, 0, 1000); xs.push(-(d * d) / 1152); }   // the portfolio's hill
                else xs.push(randomBits(rnd, 0, 1020, true));
                break;
            case 'pos':
                if (pick < 5) xs.push(randomBits(rnd, 0, 2046, false));
                else if (pick < 8) xs.push(1 + uniform(rnd, -1e-3, 1e-3));
                else xs.push(uniform(rnd, 0, 1e4));
                break;
            case 'gtm1':
                if (pick < 4) xs.push(uniform(rnd, -1, 1e6));
                else if (pick < 7) xs.push(-1 + randomBits(rnd, 900, 1020, false));
                else xs.push(randomBits(rnd, 0, 1020, true));
                break;
            default: throw new RangeError(`unaryInputs: ${domain}`);
        }
    }
    return Float64Array.from(xs);
}

/** Pairs for pow, **, atan2, hypot; triples for hypot(x, y, z). */
export function binaryInputs(kind, seed) {
    const rnd = mulberry32(seed);
    const a = [], b = [], c = [];
    const push = (x, y, z = 0) => { a.push(x); b.push(y); c.push(z); };
    const sp = [0, -0, 1, -1, 2, 0.5, Infinity, -Infinity, NaN];
    for (const x of sp) for (const y of sp) push(x, y, 1);
    for (let k = 0; k < 2048; k++) {
        const pick = rnd() % 8;
        if (kind === 'pow') {
            if (pick < 3) push(uniform(rnd, 0, 1000), uniform(rnd, -50, 50));
            else if (pick < 5) push(randomBits(rnd, 900, 1150, true), (rnd() % 21) - 10);
            else if (pick < 6) push(uniform(rnd, 0, 2000), rnd() & 1 ? 2 : 3);            // the portfolio's ** 2 and ** 3
            else if (pick < 7) push(1 + uniform(rnd, -1e-9, 1e-9), uniform(rnd, -1e9, 1e9));
            else push(uniform(rnd, 0, 1), uniform(rnd, 0, 1) * 3);
        } else if (kind === 'atan2') {
            push(randomBits(rnd, 900, 1150, true), randomBits(rnd, 900, 1150, true));
        } else if (kind === 'hypot') {
            if (pick < 3) push(1, uniform(rnd, -0.4, 0.4), 0);                             // the portfolio's routeSide norm
            else if (pick < 6) push(uniform(rnd, -2, 2), uniform(rnd, -2, 2), uniform(rnd, -2, 2));   // its normals
            else push(randomBits(rnd, 0, 2046, true), randomBits(rnd, 0, 2046, true), randomBits(rnd, 0, 2046, true));
        } else throw new RangeError(`binaryInputs: ${kind}`);
    }
    return [Float64Array.from(a), Float64Array.from(b), Float64Array.from(c)];
}

/** For x ** 2 against x * x and x ** 3 against x * x * x: the portfolio's two uses of **. */
export function powIntInputs() {
    const rnd = mulberry32(0x53510008);
    const xs = [];
    for (let k = 0; k < 4096; k++) xs.push(k & 1 ? uniform(rnd, -1000, 1000) : randomBits(rnd, 700, 1300, true));
    return Float64Array.from(xs);
}

export const W2_UNARY = [
    ['sin', 'trig'], ['cos', 'trig'], ['tan', 'trig'], ['asin', 'unit'], ['acos', 'unit'], ['atan', 'wide'],
    ['sinh', 'hyper'], ['cosh', 'hyper'], ['tanh', 'wide'], ['asinh', 'wide'], ['acosh', 'ge1'], ['atanh', 'unit'],
    ['exp', 'exp'], ['expm1', 'exp'], ['log', 'pos'], ['log1p', 'gtm1'], ['log2', 'pos'], ['log10', 'pos'], ['cbrt', 'wide'],
];

/** Every input of W1 and W2, in one object. */
export function buildInputs() {
    const [pairA, pairB] = pairInputs();
    const unary = {};
    W2_UNARY.forEach(([name, domain], k) => { unary[name] = unaryInputs(domain, 0x53520000 + k); });
    return {
        sqrt: sqrtInputs(), fround: froundInputs(), pairA, pairB, rounding: roundingInputs(), int32: int32Inputs(),
        bigints: bigintInputs(), decimals: decimalInputs(), unary,
        binary: { pow: binaryInputs('pow', 0x53530001), atan2: binaryInputs('atan2', 0x53530002), hypot: binaryInputs('hypot', 0x53530003) },
        powInt: powIntInputs(),
    };
}

/** The inputs as one ASCII text in a fixed order (doubles as little-endian hex), for a hash every engine can make. */
export function inputsText(I, hexOfF64) {
    const parts = [];
    const add = (name, arr) => parts.push(name, hexOfF64(arr));
    add('sqrt', I.sqrt); add('fround', I.fround); add('pairA', I.pairA); add('pairB', I.pairB);
    add('rounding', I.rounding); add('int32', I.int32);
    parts.push('bigints', I.bigints.map(b => b.toString(16)).join(','), 'decimals', I.decimals.join(','));
    for (const [name] of W2_UNARY) add(name, I.unary[name]);
    for (const k of ['pow', 'atan2', 'hypot']) I.binary[k].forEach((arr, q) => add(`${k}${q}`, arr));
    add('powInt', I.powInt);
    return parts.join('|');
}
