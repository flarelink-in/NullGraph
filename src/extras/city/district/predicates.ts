// Exact predicates over sites (docs/city-district-design.md §6.9): orientation and in-circle, decided in f64 when the
// value is clear of its rounding, else in BigInt over the coordinates scaled to integers. Sites lie on multiples of
// 2^−6 m (SITE_GRID) within 2^16 m of the frame, so the scaled coordinates are exact integers below 2^22.
// Ties (four sites on one circle) are broken by symbolic perturbation of the sites' lifts, least key first: the same
// diagonal from every side.

export const SITE_GRID = 64;            // sites lie on multiples of 1/64 m
const FILTER = 1 / 1099511627776;      // 2^−40: an f64 value smaller than this share of its terms' sum is decided in BigInt

const big = (x: number): bigint => BigInt(Math.round(x * SITE_GRID));   // exact: x is a multiple of 1/64 below 2^16

/** The sign of orient(a, b, c): positive when a, b, c turn counter-clockwise (x right, z down the page: z × x). */
export function orient(ax: number, az: number, bx: number, bz: number, cx: number, cz: number): number {
    const l = (bx - ax) * (cz - az), r = (bz - az) * (cx - ax), d = l - r;
    if (Math.abs(d) > (Math.abs(l) + Math.abs(r)) * FILTER) return d > 0 ? 1 : -1;
    const D = (big(bx) - big(ax)) * (big(cz) - big(az)) - (big(bz) - big(az)) * (big(cx) - big(ax));
    return D > 0n ? 1 : D < 0n ? -1 : 0;
}

/** The 3 × 3 in-circle determinant of a, b, c about d, BigInt, with column 3 optionally replaced (the perturbation). */
function incircleBig(P: readonly number[], replace: number): bigint {
    const dx = big(P[6]), dz = big(P[7]);
    const r: bigint[][] = [];
    for (let k = 0; k < 3; k++) {
        const x = big(P[2 * k]) - dx, z = big(P[2 * k + 1]) - dz;
        let w: bigint;
        if (replace < 0) w = x * x + z * z;
        else if (replace === 3) w = -1n;              // d lifted: every row's lift difference falls
        else w = k === replace ? 1n : 0n;
        r.push([x, z, w]);
    }
    return r[0][0] * (r[1][1] * r[2][2] - r[2][1] * r[1][2])
        - r[0][1] * (r[1][0] * r[2][2] - r[2][0] * r[1][2])
        + r[0][2] * (r[1][0] * r[2][1] - r[2][0] * r[1][1]);
}

/**
 * Whether d lies inside the circle through a, b, c (which must not be collinear). `order` gives the four sites' ranks by
 * key, least first, as indices 0 (a), 1 (b), 2 (c), 3 (d): on a tie the least-keyed site's lift is perturbed first.
 */
export function inCircle(a: readonly [number, number], b: readonly [number, number], c: readonly [number, number], d: readonly [number, number], order: readonly number[]): boolean {
    const o = orient(a[0], a[1], b[0], b[1], c[0], c[1]);
    const adx = a[0] - d[0], adz = a[1] - d[1], bdx = b[0] - d[0], bdz = b[1] - d[1], cdx = c[0] - d[0], cdz = c[1] - d[1];
    const ad = adx * adx + adz * adz, bd = bdx * bdx + bdz * bdz, cd = cdx * cdx + cdz * cdz;
    const t1 = adx * (bdz * cd - cdz * bd), t2 = adz * (bdx * cd - cdx * bd), t3 = ad * (bdx * cdz - cdx * bdz);
    const det = (t1 - t2) + t3;
    const mag = Math.abs(adx) * (Math.abs(bdz * cd) + Math.abs(cdz * bd)) + Math.abs(adz) * (Math.abs(bdx * cd) + Math.abs(cdx * bd)) + ad * (Math.abs(bdx * cdz) + Math.abs(cdx * bdz));
    if (Math.abs(det) > mag * FILTER) return det * o > 0;
    const P = [a[0], a[1], b[0], b[1], c[0], c[1], d[0], d[1]];
    let D = incircleBig(P, -1);
    for (let k = 0; D === 0n && k < 4; k++) D = incircleBig(P, order[k]);
    return (D > 0n ? 1 : D < 0n ? -1 : 0) * o > 0;
}
