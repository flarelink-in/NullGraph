// Fixed polynomials for sin, cos and exp, under the design's arithmetic rule (§6.1): range reduction by constants,
// then Taylor series by Horner's rule, in an order the code fixes. Not correctly rounded, and not meant to be: the
// same bits in every engine, within about 1e-15 of the true value over the arguments a recipe uses.
//
// The coefficients are 1/n! rounded to the nearest double (computed exactly with BigInt) and written with at most 17
// significant digits. ECMA-262 lets a numeric literal of more than 20 significant digits round either way, so every
// constant here is short enough to have one meaning in every engine. ln 2's split is built from its bits.

import { f64FromWords, pow2 } from './bits.js';

const SIN = [1, -0.16666666666666666, 0.008333333333333333, -0.0001984126984126984, 0.0000027557319223985893,
    -2.505210838544172e-8, 1.6059043836821613e-10, -7.647163731819816e-13, 2.8114572543455206e-15, -8.22063524662433e-18,
    1.9572941063391263e-20, -3.868170170630684e-23, 6.446950284384474e-26, -9.183689863795546e-29];
const COS = [1, -0.5, 0.041666666666666664, -0.001388888888888889, 0.0000248015873015873, -2.755731922398589e-7,
    2.08767569878681e-9, -1.1470745597729725e-11, 4.779477332387385e-14, -1.5619206968586225e-16, 4.110317623312165e-19,
    -8.896791392450574e-22, 1.6117375710961184e-24, -2.4795962632247976e-27, 3.279889237069838e-30];
const EXP = [1, 1, 0.5, 0.16666666666666666, 0.041666666666666664, 0.008333333333333333, 0.001388888888888889,
    0.0001984126984126984, 0.0000248015873015873, 0.0000027557319223985893, 2.755731922398589e-7, 2.505210838544172e-8,
    2.08767569878681e-9, 1.6059043836821613e-10, 1.1470745597729725e-11, 7.647163731819816e-13, 4.779477332387385e-14,
    2.8114572543455206e-15];

// 2π as HI + LO: HI keeps 31 significant bits, so k·HI is exact for |k| < 2^22 (Cody and Waite).
const TWO_PI_HI = 6.2831853069365025, TWO_PI_LO = 2.430840202602477e-10, INV_TWO_PI = 0.15915494309189535;
// ln 2 as fdlibm splits it (ln2_hi has 32 significant bits), from the bits themselves.
const LN2_HI = f64FromWords(0xfee00000, 0x3fe62e42), LN2_LO = f64FromWords(0x35793c76, 0x3dea39ef);
const LOG2E = 1.4426950408889634;

/** x reduced to about [−π, π] by a whole number of turns. Arguments beyond ±2^22 turns are refused. */
function turns(x) {
    const k = Math.round(x * INV_TWO_PI);
    if (!(k > -4194304 && k < 4194304)) throw new RangeError(`psin/pcos: |${x}| is beyond the reduction's 2^22 turns`);
    return (x - k * TWO_PI_HI) - k * TWO_PI_LO;
}

/** sin(x) by Taylor to r^27 after reduction. */
export function psin(x) {
    const r = turns(x), s = r * r;
    let p = SIN[13];
    for (let k = 12; k >= 0; k--) p = p * s + SIN[k];
    return r * p;
}

/** cos(x) by Taylor to r^28 after reduction. */
export function pcos(x) {
    const r = turns(x), s = r * r;
    let p = COS[14];
    for (let k = 13; k >= 0; k--) p = p * s + COS[k];
    return p;
}

/** e^x: x = k·ln2 + r with |r| ≤ ln2/2, Taylor to r^17, then the exact scale 2^k. 0 below 2^−1022 (no subnormals). */
export function pexp(x) {
    if (x !== x) return x;
    if (x > 709) return Infinity;
    const k = Math.round(x * LOG2E);
    if (k < -1022) return 0;
    const r = (x - k * LN2_HI) - k * LN2_LO;
    let p = EXP[17];
    for (let j = 16; j >= 0; j--) p = p * r + EXP[j];
    return p * pow2(k);
}
