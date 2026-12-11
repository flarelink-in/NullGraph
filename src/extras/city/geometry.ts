// Oriented rectangles, segments and their distances (docs/city-design.md §6.11, F2's rows: "Distances"). A rectangle is
// a centre, a unit first axis a, the second b = (−a_z, a_x), and half-extents. Exact operations only: dot products,
// abs, min, max and comparisons, so every engine decides alike.

import { pointSegmentD2 } from './road';

export interface Rect {
    readonly cx: number;
    readonly cz: number;
    /** The first axis, a unit vector. */
    readonly ax: number;
    readonly az: number;
    readonly hx: number;
    readonly hz: number;
}

/** The terrain's outside distance, squared: 0 inside or on the rectangle. */
export function pointRectD2(x: number, z: number, R: Rect): number {
    const dx = x - R.cx, dz = z - R.cz;
    const lx = dx * R.ax + dz * R.az, lz = dz * R.ax - dx * R.az;
    const ex = Math.max(Math.abs(lx) - R.hx, 0), ez = Math.max(Math.abs(lz) - R.hz, 0);
    return ex * ex + ez * ez;
}

/** Whether two rectangles overlap: no axis among their four separates them. Touching is not overlap. */
export function rectsOverlap(A: Rect, B: Rect): boolean {
    const dx = B.cx - A.cx, dz = B.cz - A.cz;
    return !(separates(A.ax, A.az, dx, dz, A, B) || separates(-A.az, A.ax, dx, dz, A, B)
        || separates(B.ax, B.az, dx, dz, A, B) || separates(-B.az, B.ax, dx, dz, A, B));
}

function separates(ux: number, uz: number, dx: number, dz: number, A: Rect, B: Rect): boolean {
    const ra = A.hx * Math.abs(A.ax * ux + A.az * uz) + A.hz * Math.abs(-A.az * ux + A.ax * uz);
    const rb = B.hx * Math.abs(B.ax * ux + B.az * uz) + B.hz * Math.abs(-B.az * ux + B.ax * uz);
    return Math.abs(dx * ux + dz * uz) >= ra + rb;
}

/** The four corners, x then z each: (+, +), (+, −), (−, −), (−, +) along (a, b). */
export function rectCorners(R: Rect): number[] {
    const bx = -R.az, bz = R.ax, out: number[] = [];
    for (const [sa, sb] of CORNERS) out.push((R.cx + (sa * R.hx) * R.ax) + (sb * R.hz) * bx, (R.cz + (sa * R.hx) * R.az) + (sb * R.hz) * bz);
    return out;
}
const CORNERS: readonly (readonly [number, number])[] = [[1, 1], [1, -1], [-1, -1], [-1, 1]];

/** A segment as the rectangle the gate makes of it: its middle, its direction, (its length/2, 0). */
export function segmentAsRect(x0: number, z0: number, x1: number, z1: number): Rect {
    const ex = x1 - x0, ez = z1 - z0, len = Math.sqrt(ex * ex + ez * ez);
    return { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, ax: ex / len, az: ez / len, hx: len / 2, hz: 0 };
}

/** Whether a point grown by ρ meets a rectangle: inside it, or its distance² below ρ² (a disc: its centre and radius). */
export function pointMeetsRect(x: number, z: number, rho: number, R: Rect): boolean {
    if (rho > 0) return pointRectD2(x, z, R) < rho * rho;
    const dx = x - R.cx, dz = z - R.cz;
    return Math.abs(dx * R.ax + dz * R.az) < R.hx && Math.abs(dz * R.ax - dx * R.az) < R.hz;
}

/** Whether a segment grown by ρ meets a rectangle: they overlap, or their distance² is below ρ². */
export function segmentMeetsRect(x0: number, z0: number, x1: number, z1: number, rho: number, R: Rect): boolean {
    if (rectsOverlap(R, segmentAsRect(x0, z0, x1, z1))) return true;
    const rr = rho * rho;
    if (pointRectD2(x0, z0, R) < rr || pointRectD2(x1, z1, R) < rr) return true;
    const c = rectCorners(R);
    for (let k = 0; k < 8; k += 2) if (pointSegmentD2(c[k], c[k + 1], x0, z0, x1, z1) < rr) return true;
    return false;
}

/** Whether a rectangle grown by ρ meets another: they overlap, or their distance² is below ρ². */
export function rectMeetsRect(A: Rect, rho: number, B: Rect): boolean {
    if (rectsOverlap(A, B)) return true;
    const rr = rho * rho;
    if (!(rr > 0)) return false;
    const a = rectCorners(A), b = rectCorners(B);
    for (let k = 0; k < 8; k += 2) if (pointRectD2(a[k], a[k + 1], B) < rr || pointRectD2(b[k], b[k + 1], A) < rr) return true;
    return false;
}

/** The rectangle moved by (sx, sz). */
export function moved(R: Rect, sx: number, sz: number): Rect {
    return sx === 0 && sz === 0 ? R : { cx: R.cx + sx, cz: R.cz + sz, ax: R.ax, az: R.az, hx: R.hx, hz: R.hz };
}

/** Its box [x0, x1, z0, z1], grown by e: culling only. */
export function rectBox(R: Rect, e = 0): [number, number, number, number] {
    const ex = R.hx * Math.abs(R.ax) + R.hz * Math.abs(R.az) + e, ez = R.hx * Math.abs(R.az) + R.hz * Math.abs(R.ax) + e;
    return [R.cx - ex, R.cx + ex, R.cz - ez, R.cz + ez];
}

/** Two segments' distance² in x–z (§6.11, F3): 0 if they cross, else the least of their ends' to the other. */
export function segSegD2(a0x: number, a0z: number, a1x: number, a1z: number, b0x: number, b0z: number, b1x: number, b1z: number): number {
    const rx = a1x - a0x, rz = a1z - a0z, tx = b1x - b0x, tz = b1z - b0z, den = rx * tz - rz * tx;
    if (den !== 0) {
        const wx = b0x - a0x, wz = b0z - a0z, t = (wx * tz - wz * tx) / den, u = (wx * rz - wz * rx) / den;
        if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return 0;
    }
    return Math.min(pointSegmentD2(a0x, a0z, b0x, b0z, b1x, b1z), pointSegmentD2(a1x, a1z, b0x, b0z, b1x, b1z),
        pointSegmentD2(b0x, b0z, a0x, a0z, a1x, a1z), pointSegmentD2(b1x, b1z, a0x, a0z, a1x, a1z));
}
