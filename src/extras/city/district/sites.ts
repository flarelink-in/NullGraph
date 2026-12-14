// Sites and their Delaunay neighbours (docs/city-district-design.md §6.2, §6.9). A site lies in its lattice square,
// anchored at the square's corner column, on multiples of 1/64 m. Two districts border when a Delaunay triangle holds
// both sites; a triangle is tested against the sites of the 7 × 7 squares about its least-keyed site, in that site's
// frame, with exact predicates, so every district that asks gets the same answer. A cell's vertices are the
// triangles' circumcentres, each made in its triangle's least-keyed frame.

import { DTAG, NONE, districtHash, unit } from './hash';
import { SITE_GRID, inCircle, orient } from './predicates';
import type { DistrictKey } from './types';

export const keyLess = (a: DistrictKey, b: DistrictKey): boolean => a.i !== b.i ? a.i < b.i : a.j < b.j;
export const keyEq = (a: DistrictKey, b: DistrictKey): boolean => a.i === b.i && a.j === b.j;
export const keyStr = (k: DistrictKey): string => `${k.i},${k.j}`;

/** A site's offset in its anchor's frame, on each axis: (Q·L)·(½ + J·(u − ½)), to 1/64 m. */
export function siteOffset(seed: number, Q: number, L: number, J: number, k: DistrictKey): [number, number] {
    const QL = Q * L;
    const sx = QL * (0.5 + J * (unit(districtHash(seed, DTAG.SITE_X, 0, k.i, k.j, NONE, 0, NONE)) - 0.5));
    const sz = QL * (0.5 + J * (unit(districtHash(seed, DTAG.SITE_Z, 0, k.i, k.j, NONE, 0, NONE)) - 0.5));
    return [Math.round(sx * SITE_GRID) / SITE_GRID, Math.round(sz * SITE_GRID) / SITE_GRID];
}

export interface Lattice {
    readonly seed: number;
    readonly Q: number;
    readonly L: number;
    readonly J: number;
}

/** Site `k` in the frame of district `frame`'s anchor: the square difference times Q·L, plus its offset. Exact. */
export function siteIn(lat: Lattice, k: DistrictKey, frame: DistrictKey, offsets: Map<string, [number, number]>): [number, number] {
    const s = keyStr(k);
    let o = offsets.get(s);
    if (!o) { o = siteOffset(lat.seed, lat.Q, lat.L, lat.J, k); offsets.set(s, o); }
    const QL = lat.Q * lat.L;
    return [Number(k.i - frame.i) * QL + o[0], Number(k.j - frame.j) * QL + o[1]];
}

/** The keys of the (2r + 1)² squares about k, k included, z then x. */
function ring(k: DistrictKey, r: number): DistrictKey[] {
    const out: DistrictKey[] = [];
    for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) out.push({ i: k.i + BigInt(di), j: k.j + BigInt(dj) });
    return out;
}

/** The ranks by key of four keys, as the order in which their lifts are perturbed: indices into [a, b, c, d], least first. */
function ranks(keys: readonly DistrictKey[]): number[] {
    return [0, 1, 2, 3].sort((x, y) => keyLess(keys[x], keys[y]) ? -1 : keyLess(keys[y], keys[x]) ? 1 : 0);
}

/**
 * Whether the triangle of three distinct keys is Delaunay among the lattice's sites: none of the 7 × 7 squares' sites
 * about its least key lies inside its circumcircle (with the tie rule). Collinear: not a triangle. Cached by its keys.
 */
export function isDelaunay(lat: Lattice, tri: readonly DistrictKey[], offsets: Map<string, [number, number]>, cache: Map<string, boolean>): boolean {
    const t = tri.slice().sort((x, y) => keyLess(x, y) ? -1 : 1);
    const name = `${keyStr(t[0])}|${keyStr(t[1])}|${keyStr(t[2])}`;
    const hit = cache.get(name);
    if (hit !== undefined) return hit;
    const a = t[0], A = siteIn(lat, t[0], a, offsets), B = siteIn(lat, t[1], a, offsets), C = siteIn(lat, t[2], a, offsets);
    let ok = orient(A[0], A[1], B[0], B[1], C[0], C[1]) !== 0;
    if (ok) {
        for (const d of ring(a, 3)) {
            if (keyEq(d, t[0]) || keyEq(d, t[1]) || keyEq(d, t[2])) continue;
            if (inCircle(A, B, C, siteIn(lat, d, a, offsets), ranks([t[0], t[1], t[2], d]))) { ok = false; break; }
        }
    }
    cache.set(name, ok);
    return ok;
}

/** The circumcentre of a Delaunay triangle, its keys in key order, in its least key's frame (§6.9's row). */
export function circumcentre(lat: Lattice, tri: readonly DistrictKey[], offsets: Map<string, [number, number]>): { frame: DistrictKey; x: number; z: number } {
    const t = tri.slice().sort((x, y) => keyLess(x, y) ? -1 : 1);
    const a = siteIn(lat, t[0], t[0], offsets), b = siteIn(lat, t[1], t[0], offsets), c = siteIn(lat, t[2], t[0], offsets);
    const Bx = b[0] - a[0], Bz = b[1] - a[1], Cx = c[0] - a[0], Cz = c[1] - a[1];
    const D = 2 * (Bx * Cz - Bz * Cx), B2 = Bx * Bx + Bz * Bz, C2 = Cx * Cx + Cz * Cz;
    return { frame: t[0], x: a[0] + (Cz * B2 - Bz * C2) / D, z: a[1] + (Bx * C2 - Cx * B2) / D };
}

/** Angular order about the origin, from the +x axis turning towards +z: exact for the small integers-over-64 given. */
function angleLess(ax: number, az: number, bx: number, bz: number): boolean {
    const ha = az < 0 || (az === 0 && ax < 0) ? 1 : 0, hb = bz < 0 || (bz === 0 && bx < 0) ? 1 : 0;
    if (ha !== hb) return ha < hb;
    return orient(0, 0, ax, az, bx, bz) > 0;
}

/**
 * The Delaunay neighbours of `k`, in angular order about its site, among the sites of the 5 × 5 squares about it, and
 * each consecutive pair's circumcentre (vertex m between neighbours m and m + 1), moved into k's frame.
 */
export function neighbours(lat: Lattice, k: DistrictKey, offsets: Map<string, [number, number]>, cache: Map<string, boolean>): { keys: DistrictKey[]; vertices: Float64Array } {
    const near = ring(k, 2).filter(q => !keyEq(q, k));
    const found = new Map<string, DistrictKey>();
    for (let p = 0; p < near.length; p++) {
        for (let q = p + 1; q < near.length; q++) {
            if (found.has(keyStr(near[p])) && found.has(keyStr(near[q]))) continue;
            if (isDelaunay(lat, [k, near[p], near[q]], offsets, cache)) { found.set(keyStr(near[p]), near[p]); found.set(keyStr(near[q]), near[q]); }
        }
    }
    const s = siteIn(lat, k, k, offsets);
    const keys = [...found.values()].sort((x, y) => {
        const X = siteIn(lat, x, k, offsets), Y = siteIn(lat, y, k, offsets);
        return angleLess(X[0] - s[0], X[1] - s[1], Y[0] - s[0], Y[1] - s[1]) ? -1 : angleLess(Y[0] - s[0], Y[1] - s[1], X[0] - s[0], X[1] - s[1]) ? 1 : 0;
    });
    const QL = lat.Q * lat.L, vertices = new Float64Array(2 * keys.length);
    for (let m = 0; m < keys.length; m++) {
        const v = circumcentre(lat, [k, keys[m], keys[(m + 1) % keys.length]], offsets);
        vertices[2 * m] = v.x + Number(v.frame.i - k.i) * QL;
        vertices[2 * m + 1] = v.z + Number(v.frame.j - k.j) * QL;
    }
    return { keys, vertices };
}
