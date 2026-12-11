// Roads, their pieces and their frames (docs/city-design.md §6.2 and its schema gate, §6.11): equal steps of s as
// Axion's rail Curve, and roadFromPolyline (Q2, decided 2026-12-05) for any polyline. Exact operations only.

import type { Column } from '../terrain/types';
import { checkColumn } from '../terrain/validate';
import { grouped } from '../terrain/exact';
import type { Polyline, Road } from './types';

export const MAX_POINTS = 4096;
/** Coordinates stay within 2^20 m of their anchor, as stamps' reach does. */
export const EXTENT = 1048576;
const U32 = 4294967296;

const isU32 = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < U32;
const isU8 = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 256;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The number of points a piece holds. */
export const pointCount = (p: { readonly points: Float64Array }): number => p.points.length / 3;

/** The last s a piece holds: from + (n − 1)·step, the expression every reader takes. */
export const pieceEnd = (p: Road): number => p.from + (pointCount(p) - 1) * p.step;

/** A segment's length in x–z: √(dx·dx + dz·dz). */
export function segmentLength(P: Float64Array, i: number): number {
    const dx = P[3 * i + 3] - P[3 * i], dz = P[3 * i + 5] - P[3 * i + 2];
    return Math.sqrt(dx * dx + dz * dz);
}

function checkPoints(where: string, P: unknown, min: number, max: number): Float64Array {
    if (!(P instanceof Float64Array) || P.length % 3 !== 0) throw new RangeError(`${where}: points must be a Float64Array of x, y, z a point.`);
    const n = P.length / 3;
    if (n < min) throw new RangeError(`${where} has ${n} point${n === 1 ? '' : 's'}; a road needs ${min}.`);
    if (n > max) throw new RangeError(`${where}: ${grouped(n)} points; a piece holds 2 to ${grouped(MAX_POINTS)}; give it as pieces that share its id, its s and its span.`);
    for (let i = 0; i < P.length; i++) {
        if (!finite(P[i])) throw new RangeError(`${where}: point ${Math.floor(i / 3)} is not finite.`);
        if (i % 3 !== 1 && !(P[i] >= -EXTENT && P[i] <= EXTENT)) throw new RangeError(`${where}: point ${Math.floor(i / 3)} lies beyond 2^20 m of its anchor.`);
    }
    for (let i = 0; i + 1 < n; i++) {
        if (P[3 * i] === P[3 * i + 3] && P[3 * i + 2] === P[3 * i + 5]) throw new RangeError(`${where}: points ${i} and ${i + 1} have the same x and z; a road's frame needs a direction.`);
    }
    return P;
}

function checkHead(where: string, r: { id: unknown; rank: unknown; kind: unknown; anchor: Column; width: unknown }): void {
    if (!isU32(r.id)) throw new RangeError(`${where}: id ${String(r.id)} is not a u32.`);
    if (!isU8(r.rank)) throw new RangeError(`${where}: rank ${String(r.rank)} is not a u8.`);
    if (!isU8(r.kind)) throw new RangeError(`${where}: kind ${String(r.kind)} is not a u8.`);
    checkColumn(where, r.anchor);
    if (!finite(r.width) || r.width < 0) throw new RangeError(`${where}: width ${String(r.width)} is not a number of metres ≥ 0.`);
}

/** Validation alone, with §10's refusals; returns its argument. */
export function checkRoad(road: Road): Road {
    const where = `Road ${String(road?.id)}`;
    checkHead(where, road);
    if (!finite(road.step) || !(road.step > 0)) throw new RangeError(`${where}: step ${String(road.step)} is not a positive number of metres.`);
    if (!finite(road.from)) throw new RangeError(`${where}: from ${String(road.from)} is not finite.`);
    checkPoints(where, road.points, 2, MAX_POINTS);
    const span = road.span;
    if (!Array.isArray(span) || span.length !== 2 || !finite(span[0]) || !finite(span[1]) || !(span[0] <= span[1])) {
        throw new RangeError(`${where}: span must be its first and last s, in order.`);
    }
    if (!(road.from >= span[0]) || !(pieceEnd(road) <= span[1])) {
        throw new RangeError(`${where}: its s, [${road.from}, ${pieceEnd(road)}], leaves its span, [${span[0]}, ${span[1]}].`);
    }
    if (Math.abs(road.from) > 1099511627776 || Math.abs(span[1]) > 1099511627776) throw new RangeError(`${where}: s beyond ±2^40 m.`);
    return road;
}

/**
 * Q2: any polyline as a road (§6.2). Without `resample`, exact: one piece per segment, every point kept bit for bit,
 * s the cumulative x–z length. With it: points every `resample` metres along the line or a little less, the ends kept,
 * at most 4,096 a piece; `deviation` bounds the distance between the two lines both ways, in x–z.
 */
export function roadFromPolyline(line: Polyline, options?: { readonly resample?: number }): { readonly pieces: readonly Road[]; readonly deviation: number } {
    const where = `roadFromPolyline: road ${String(line?.id)}`;
    checkHead(where, line);
    const from = line.from ?? 0;
    if (!finite(from)) throw new RangeError(`${where}: from ${String(from)} is not finite.`);
    const P = checkPoints(where, line.points, 2, Infinity);
    const n = P.length / 3;
    const resample = options?.resample;
    const head = { id: line.id, rank: line.rank, kind: line.kind, anchor: line.anchor, width: line.width };

    if (resample === undefined) {
        const f = new Float64Array(n);
        f[0] = from;
        for (let i = 0; i + 1 < n; i++) f[i + 1] = f[i] + segmentLength(P, i);
        const span: [number, number] = [f[0], f[n - 1]];
        const pieces: Road[] = [];
        for (let i = 0; i + 1 < n; i++) {
            pieces.push({ ...head, from: f[i], step: segmentLength(P, i), points: P.slice(3 * i, 3 * i + 6), span });
        }
        return { pieces, deviation: 0 };
    }

    if (!finite(resample) || !(resample > 0)) throw new RangeError(`${where}: resample ${String(resample)} is not a positive number of metres.`);
    const A = new Float64Array(n), len = new Float64Array(n - 1);
    for (let i = 0; i + 1 < n; i++) { len[i] = segmentLength(P, i); A[i + 1] = A[i] + len[i]; }
    const total = A[n - 1];
    const M = Math.ceil(total / resample);
    if (M > 16777216) throw new RangeError(`${where}: resample ${resample} m makes ${grouped(M + 1)} points, above 2^24; take a larger step.`);
    const q = total / M;
    const R = new Float64Array(3 * (M + 1));
    R[0] = P[0]; R[1] = P[1]; R[2] = P[2];
    for (let m = 1, i = 0; m < M; m++) {
        const a = m * q;
        while (i + 2 < n && A[i + 1] <= a) i++;
        const t = (a - A[i]) / len[i], b = 3 * i;
        R[3 * m] = P[b] + t * (P[b + 3] - P[b]);
        R[3 * m + 1] = P[b + 1] + t * (P[b + 4] - P[b + 1]);
        R[3 * m + 2] = P[b + 2] + t * (P[b + 5] - P[b + 2]);
    }
    R[3 * M] = P[3 * n - 3]; R[3 * M + 1] = P[3 * n - 2]; R[3 * M + 2] = P[3 * n - 1];
    for (let m = 0; m < M; m++) {
        if (R[3 * m] === R[3 * m + 3] && R[3 * m + 2] === R[3 * m + 5]) throw new RangeError(`${where}: resample ${resample} m makes two points with the same x and z; take a larger step.`);
    }

    // the deviation: each given point between the ends, against the resampled segment that replaces it
    let deviation = 0;
    for (let i = 1; i + 1 < n; i++) {
        let m = Math.floor(A[i] / q);
        if (m > M - 1) m = M - 1;
        if (m < 0) m = 0;
        if (m * q > A[i] && m > 0) m--;
        else if ((m + 1) * q < A[i] && m < M - 1) m++;
        const d = Math.sqrt(pointSegmentD2(P[3 * i], P[3 * i + 2], R[3 * m], R[3 * m + 2], R[3 * m + 3], R[3 * m + 5]));
        if (d > deviation) deviation = d;
    }

    const pieces: Road[] = [];
    const starts: number[] = [];
    for (let s = 0; s < M; s += MAX_POINTS - 1) starts.push(s);
    let f = from;
    const froms: number[] = [];
    for (const s of starts) { froms.push(f); f = f + (Math.min(s + MAX_POINTS - 1, M) - s) * q; }
    const span: [number, number] = [from, f];
    starts.forEach((s, p) => {
        const e = Math.min(s + MAX_POINTS - 1, M);
        pieces.push({ ...head, from: froms[p], step: q, points: R.slice(3 * s, 3 * e + 3), span });
    });
    return { pieces, deviation };
}

/** The squared x–z distance from a point to a segment, its parameter clamped to [0, 1]. */
export function pointSegmentD2(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
    const dx = bx - ax, dz = bz - az;
    let t = ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz);
    if (t < 0) t = 0; else if (t > 1) t = 1;
    const cx = ax + t * dx - px, cz = az + t * dz - pz;
    return cx * cx + cz * cz;
}

/** The point and frame at s on a piece that holds it: out = [x, y, z, tx, tz]; the right normal is (−tz, tx). */
export function frameAt(p: Road, s: number, out: Float64Array): Float64Array {
    const n = pointCount(p), P = p.points;
    const v = (s - p.from) / p.step;
    let i = Math.floor(v);
    if (i > n - 2) i = n - 2;
    if (i < 0) i = 0;
    const f = v - i, a = 3 * i;
    out[0] = P[a] + f * (P[a + 3] - P[a]);
    out[1] = P[a + 1] + f * (P[a + 4] - P[a + 1]);
    out[2] = P[a + 2] + f * (P[a + 5] - P[a + 2]);
    const dx = P[a + 3] - P[a], dz = P[a + 5] - P[a + 2], l = Math.sqrt(dx * dx + dz * dz);
    out[3] = dx / l;
    out[4] = dz / l;
    return out;
}

/** The given piece whose range holds s: the largest `from ≤ s` (pieces sorted by from), or undefined. */
export function pieceFor(pieces: readonly Road[], s: number): Road | undefined {
    let lo = 0, hi = pieces.length - 1, best = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (pieces[mid].from <= s) { best = mid; lo = mid + 1; } else hi = mid - 1;
    }
    if (best < 0) return undefined;
    const p = pieces[best];
    return s <= pieceEnd(p) ? p : undefined;
}
