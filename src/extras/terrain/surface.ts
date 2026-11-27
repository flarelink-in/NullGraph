// The surface query, as the terrain answers it (docs/terrain-design.md §7, E2): support, ray, contact, sweep and solid on
// S, the finest level's triangulation of its stored f32 samples, each quad cut from (a + 1, b) to (a, b + 1) (§6.3).
// CPU only, §6.1's operations only; S13 (test/spikes/terrain/lib/surface.js) specified the predicates.
//
// Frames (I8): geometry is formed in the query's frame, x and z from the query column's origin, y from the query cell's
// base, so every Number stays small. Quads of neighbouring columns have indices outside [0, Q) in that frame.

import type { Column, StampSource, TerrainRecipe, Tile, TileKey } from './types';
import { makeTile } from './ground';
import { checkRecipe, isCellAxis } from './validate';
import { grouped } from './exact';

export interface SurfaceCell { readonly x: bigint; readonly y: bigint; readonly z: bigint }

/** Adapter representation: a bigint cell and finite local metres in [0, L) on each axis; not Axion's own type. */
export interface SurfacePoint { readonly cell: SurfaceCell; readonly x: number; readonly y: number; readonly z: number }

/** Stable content identity; never a load-order handle. The ground is rank 0. */
export interface SurfaceSource { readonly rank: number; readonly cell: SurfaceCell; readonly priority: number; readonly id: number }

/** Filled in place by every call: no allocation per call. */
export interface SurfaceHit {
    hit: boolean;
    /** The hit point, in the frame of the query's cell: on the surface, not a sphere's centre. */
    x: number; y: number; z: number;
    /** The unit normal, out of the solid below the ground. */
    nx: number; ny: number; nz: number;
    /** support: p.y − hit.y; ray: the distance along it; contact: the penetration depth (≥ 0); sweep: the fraction of the path. */
    distance: number;
    source: SurfaceSource;
    /** The dominant material at the nearest vertex of the triangle hit. */
    material: number;
    /** contact only: the centre was below the ground, and the answer is the vertical recovery, not a minimum translation. */
    recovery: boolean;
}

export interface TerrainSurfaceOptions {
    /** Finest tiles kept, least recently used out first (Q4): 256, a 512 m square, about 5.7 MB. */
    readonly cachedTiles?: number;
    /** Tiles one call may make (§7.3): 4. Beyond it the call is refused, by name: prewarm the region first. 0: never make. */
    readonly maxNewTiles?: number;
    /** The data worker's tiles, the same bytes (I1); the surface makes a tile only when this gives none. */
    readonly tiles?: (key: TileKey) => Tile | undefined;
}

export const GROUND_SOURCE: SurfaceSource = Object.freeze({ rank: 0, cell: Object.freeze({ x: 0n, y: 0n, z: 0n }), priority: 0, id: 0 });

/** A SurfaceHit to fill: a miss. */
export function surfaceHit(): SurfaceHit {
    return { hit: false, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, distance: Infinity, source: GROUND_SOURCE, material: 0, recovery: false };
}

function miss(out: SurfaceHit): SurfaceHit {
    out.hit = false; out.x = 0; out.y = 0; out.z = 0; out.nx = 0; out.ny = 0; out.nz = 0;
    out.distance = Infinity; out.source = GROUND_SOURCE; out.material = 0; out.recovery = false;
    return out;
}

const RAY_CAP = 512, PATH_CAP = 64, RADIUS_CAP = 8;
const TOUCH = 1e-6;                          // metres: touching counts as contact (§7.1, S13)
const UNIT = 9.5367431640625e-7;             // 2^-20: a direction's |d|² within it of 1
const BLOCK = 8;                             // quads a side of a broad-phase block (§7.2)
const FAST_Y = 2147483648n;                  // |cell.y| ≤ 2^31: cell.y·L is exact as a Number (L ≤ 2^16)

interface Entry {
    heights: Float32Array;                   // (N + 3)², the halo included
    dominant: Uint8Array;                    // (N + 1)²: each own vertex's dominant material
    blocks: Float32Array;                    // (N / BLOCK)² × [min, max] of a block's corner heights
}

// ---------------------------------------------------------------------------------------------------------------
// Predicates (S13): exact operations in a fixed order, so the same inputs give the same bits everywhere
// ---------------------------------------------------------------------------------------------------------------
const NRM = new Float64Array(3), CQ = new Float64Array(3), CQ2 = new Float64Array(3);

/** The unit normal of triangle T (nine Numbers), facing up (ny ≥ 0: out of the solid below S), into NRM. */
function triangleNormal(T: Float64Array): Float64Array {
    const e1x = T[3] - T[0], e1y = T[4] - T[1], e1z = T[5] - T[2], e2x = T[6] - T[0], e2y = T[7] - T[1], e2z = T[8] - T[2];
    let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
    NRM[0] = nx / l; NRM[1] = ny / l; NRM[2] = nz / l;
    return NRM;
}

/** Möller and Trumbore, two-sided, edges and vertices included: the ray parameter t ≥ 0, or Infinity. */
function rayTriangle(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, T: Float64Array): number {
    const e1x = T[3] - T[0], e1y = T[4] - T[1], e1z = T[5] - T[2], e2x = T[6] - T[0], e2y = T[7] - T[1], e2z = T[8] - T[2];
    const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (det === 0) return Infinity;
    const inv = 1 / det, tx = ox - T[0], ty = oy - T[1], tz = oz - T[2];
    const u = (tx * px + ty * py + tz * pz) * inv;
    if (u < 0 || u > 1) return Infinity;
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
    const v = (dx * qx + dy * qy + dz * qz) * inv;
    if (v < 0 || u + v > 1) return Infinity;
    const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
    return t >= 0 ? t : Infinity;
}

/** The closest point of triangle T to p (Ericson, Real-Time Collision Detection §5.1.5), into q. */
function closestOnTriangle(px: number, py: number, pz: number, T: Float64Array, q: Float64Array): Float64Array {
    const ax = T[0], ay = T[1], az = T[2], bx = T[3], by = T[4], bz = T[5], cx = T[6], cy = T[7], cz = T[8];
    const abx = bx - ax, aby = by - ay, abz = bz - az, acx = cx - ax, acy = cy - ay, acz = cz - az;
    const apx = px - ax, apy = py - ay, apz = pz - az;
    const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
    if (d1 <= 0 && d2 <= 0) { q[0] = ax; q[1] = ay; q[2] = az; return q; }
    const bpx = px - bx, bpy = py - by, bpz = pz - bz;
    const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
    if (d3 >= 0 && d4 <= d3) { q[0] = bx; q[1] = by; q[2] = bz; return q; }
    const vc = d1 * d4 - d3 * d2;
    if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); q[0] = ax + v * abx; q[1] = ay + v * aby; q[2] = az + v * abz; return q; }
    const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
    const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
    if (d6 >= 0 && d5 <= d6) { q[0] = cx; q[1] = cy; q[2] = cz; return q; }
    const vb = d5 * d2 - d1 * d6;
    if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); q[0] = ax + w * acx; q[1] = ay + w * acy; q[2] = az + w * acz; return q; }
    const va = d3 * d6 - d5 * d4;
    if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
        const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
        q[0] = bx + w * (cx - bx); q[1] = by + w * (cy - by); q[2] = bz + w * (cz - bz); return q;
    }
    const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
    q[0] = ax + abx * v + acx * w; q[1] = ay + aby * v + acy * w; q[2] = az + abz * v + acz * w;
    return q;
}

/** The smallest root in [0, limit] of a·t² + b·t + c = 0, or Infinity. */
function lowestRoot(a: number, b: number, c: number, limit: number): number {
    if (a === 0) { if (b === 0) return Infinity; const t = -c / b; return t >= 0 && t <= limit ? t : Infinity; }
    const disc = b * b - 4 * a * c;
    if (disc < 0) return Infinity;
    const sq = Math.sqrt(disc);
    let r1 = (-b - sq) / (2 * a), r2 = (-b + sq) / (2 * a);
    if (r1 > r2) { const t = r1; r1 = r2; r2 = t; }
    if (r1 >= 0 && r1 <= limit) return r1;
    if (r2 >= 0 && r2 <= limit) return r2;
    return Infinity;
}

function touchesAt(cx: number, cy: number, cz: number, vx: number, vy: number, vz: number, r: number, T: Float64Array, t: number): boolean {
    closestOnTriangle(cx + vx * t, cy + vy * t, cz + vz * t, T, CQ2);
    const dx = cx + vx * t - CQ2[0], dy = cy + vy * t - CQ2[1], dz = cz + vz * t - CQ2[2];
    return dx * dx + dy * dy + dz * dz <= r * r * (1 + 1e-9);
}

/**
 * The earliest fraction t in [0, 1] (below `limit`) at which a sphere moving from c by v first touches triangle T, or
 * Infinity: an initial overlap gives 0; then the face, by the signed plane distance; then each vertex and each edge by
 * the lowest root of its quadratic (Fauerby, 2003). Continuous: nothing is sampled, so nothing tunnels.
 */
function sweepSphereTriangle(cx: number, cy: number, cz: number, vx: number, vy: number, vz: number, r: number, T: Float64Array, limit: number): number {
    closestOnTriangle(cx, cy, cz, T, CQ2);
    const ix = cx - CQ2[0], iy = cy - CQ2[1], iz = cz - CQ2[2];
    if (ix * ix + iy * iy + iz * iz <= r * r) return 0;
    const cap = Math.min(1, limit);
    let best = cap;
    const n = triangleNormal(T), n0 = n[0], n1 = n[1], n2 = n[2];
    const sd = n0 * (cx - T[0]) + n1 * (cy - T[1]) + n2 * (cz - T[2]), ndv = n0 * vx + n1 * vy + n2 * vz;
    if (ndv !== 0) {
        // the moment the sphere's surface reaches the plane, from the side it starts on
        const side = sd >= 0 ? 1 : -1, t0 = (side * r - sd) / ndv;
        if (t0 >= 0 && t0 <= best) {
            const px = cx + vx * t0 - side * r * n0, py = cy + vy * t0 - side * r * n1, pz = cz + vz * t0 - side * r * n2;
            closestOnTriangle(px, py, pz, T, CQ2);
            const ex = px - CQ2[0], ey = py - CQ2[1], ez = pz - CQ2[2];
            if (ex * ex + ey * ey + ez * ez <= 1e-18 * (1 + r * r)) return t0;   // the contact point lies on the face
        }
    }
    const vv = vx * vx + vy * vy + vz * vz;
    for (let k = 0; k < 3; k++) {                                              // vertices
        const bx = cx - T[k * 3], by = cy - T[k * 3 + 1], bz = cz - T[k * 3 + 2];
        const t = lowestRoot(vv, 2 * (vx * bx + vy * by + vz * bz), bx * bx + by * by + bz * bz - r * r, best);
        if (t < best) best = t;
    }
    for (let k = 0; k < 3; k++) {                                              // edges
        const p1 = k * 3, p2 = ((k + 1) % 3) * 3;
        const ex = T[p2] - T[p1], ey = T[p2 + 1] - T[p1 + 1], ez = T[p2 + 2] - T[p1 + 2];
        const bx = T[p1] - cx, by = T[p1 + 1] - cy, bz = T[p1 + 2] - cz;
        const ee = ex * ex + ey * ey + ez * ez, ev = ex * vx + ey * vy + ez * vz, eb = ex * bx + ey * by + ez * bz;
        const A = ee * -vv + ev * ev, B = ee * (2 * (vx * bx + vy * by + vz * bz)) - 2 * ev * eb;
        const C = ee * (r * r - (bx * bx + by * by + bz * bz)) + eb * eb;
        const t = lowestRoot(A, B, C, best);
        if (t < best) { const f = (ev * t - eb) / ee; if (f >= 0 && f <= 1) best = t; }
    }
    return best < cap || (best === cap && best < limit && touchesAt(cx, cy, cz, vx, vy, vz, r, T, best)) ? best : Infinity;
}

/** The canonical order of triangles (§7.1's tie rule): by quad, z then x, in the query's frame; then the triangle. */
function lessQuad(qa: number, qb: number, k: number, ra: number, rb: number, rk: number): boolean {
    return qb < rb || (qb === rb && (qa < ra || (qa === ra && k < rk)));
}

// ---------------------------------------------------------------------------------------------------------------
export class TerrainSurface {
    /** Work so far, for budgets and diagnostics (§7.3): tiles made and handed over, cache misses, quads read, triangles tested. */
    readonly stats = { tilesMade: 0, tilesProvided: 0, cacheMisses: 0, quads: 0, triangles: 0 };

    private readonly r: TerrainRecipe;
    private readonly L: number; private readonly N: number; private readonly K: number;
    private readonly Q: number; private readonly s: number; private readonly count: number; private readonly nb: number;
    private readonly capacity: number; private readonly maxNew: number;
    private readonly provide: ((key: TileKey) => Tile | undefined) | null;
    private readonly cache = new Map<string, Entry>();
    // the last tile looked up: most lookups stay in it
    private mCx = 0n; private mCz = 0n; private mOx = NaN; private mOz = NaN; private mI = -1; private mJ = -1; private mE: Entry | null = null;
    private la = 0; private lb = 0;           // the quad looked up, within its tile
    private made = 0; private method = '';    // the current call's new tiles, and its name for messages
    private fast = true; private yBase = 0; private cellY = 0n;
    private readonly T = new Float64Array(9); private readonly C4 = new Float64Array(4);

    constructor(recipe: TerrainRecipe, private readonly seed: number, private readonly stamps: StampSource, options: TerrainSurfaceOptions = {}) {
        this.r = checkRecipe(recipe);
        this.L = this.r.cellSize; this.N = this.r.tileQuads; this.K = this.r.finestLevel;
        this.Q = (1 << this.K) * this.N; this.s = this.L / this.Q; this.count = this.N + 3; this.nb = this.N / BLOCK;
        const { cachedTiles = 256, maxNewTiles = 4, tiles } = options;
        if (!(Number.isInteger(cachedTiles) && cachedTiles >= 1 && cachedTiles <= 65536)) throw new RangeError(`TerrainSurface: cachedTiles ${cachedTiles} is not an integer from 1 to 65536.`);
        if (!(maxNewTiles === Infinity || (Number.isInteger(maxNewTiles) && maxNewTiles >= 0))) throw new RangeError(`TerrainSurface: maxNewTiles ${maxNewTiles} is not an integer ≥ 0, or Infinity.`);
        if (tiles !== undefined && typeof tiles !== 'function') throw new RangeError('TerrainSurface: tiles is not a function of a TileKey.');
        this.capacity = cachedTiles; this.maxNew = maxNewTiles; this.provide = tiles ?? null;
    }

    // -----------------------------------------------------------------------------------------------------------
    // Tiles
    // -----------------------------------------------------------------------------------------------------------
    private entryOf(t: Tile, key: TileKey): Entry {
        const N = this.N, side = N + 1, count = this.count, h = t.heights, w = t.weights;
        if (!(h instanceof Float32Array) || h.length !== count * count || !(w instanceof Uint8Array) || w.length !== side * side * 4) {
            throw new RangeError(`TerrainSurface: the tile of column (${key.column.x}, ${key.column.z}) at (${key.i}, ${key.j}) is not a finest tile of this recipe (${grouped(count * count)} heights, ${grouped(side * side * 4)} weights).`);
        }
        const dominant = new Uint8Array(side * side);
        for (let q = 0; q < side * side; q++) {
            let best = 0;
            for (let m = 1; m < 4; m++) if (w[q * 4 + m] > w[q * 4 + best]) best = m;
            dominant[q] = best;
        }
        const nb = this.nb, blocks = new Float32Array(nb * nb * 2);
        for (let bj = 0; bj < nb; bj++) for (let bi = 0; bi < nb; bi++) {
            let lo = Infinity, hi = -Infinity;
            for (let b = bj * BLOCK; b <= bj * BLOCK + BLOCK; b++) for (let a = bi * BLOCK; a <= bi * BLOCK + BLOCK; a++) {
                const v = h[(b + 1) * count + a + 1];
                if (v < lo) lo = v;
                if (v > hi) hi = v;
            }
            blocks[(bj * nb + bi) * 2] = lo; blocks[(bj * nb + bi) * 2 + 1] = hi;
        }
        return { heights: h, dominant, blocks };
    }

    /** A finest tile's entry from the cache, the provider, or made (within this call's budget). */
    private load(column: Column, i: number, j: number, key: string): Entry {
        let e = this.cache.get(key);
        if (e) { this.cache.delete(key); this.cache.set(key, e); return e; }
        this.stats.cacheMisses++;
        const tk: TileKey = { column, level: this.K, i, j };
        let t = this.provide ? this.provide(tk) : undefined;
        if (t) this.stats.tilesProvided++;
        else {
            if (this.made >= this.maxNew) throw new RangeError(`TerrainSurface.${this.method}: it needs a tile not made yet beyond maxNewTiles (${this.maxNew}) in one call; prewarm the region before the tick, or raise maxNewTiles.`);
            this.made++; this.stats.tilesMade++;
            t = makeTile(this.r, this.seed, this.stamps, tk);
        }
        e = this.entryOf(t, tk);
        this.cache.set(key, e);
        if (this.cache.size > this.capacity) this.cache.delete(this.cache.keys().next().value as string);
        return e;
    }

    /** The entry holding quad (qa, qb) of the query frame (column cx, cz); sets la, lb to the quad within its tile. */
    private entryAt(cx: bigint, cz: bigint, qa: number, qb: number): Entry {
        const Q = this.Q, N = this.N;
        const ox = Math.floor(qa / Q), oz = Math.floor(qb / Q), la = qa - ox * Q, lb = qb - oz * Q, i = Math.floor(la / N), j = Math.floor(lb / N);
        this.la = la - i * N; this.lb = lb - j * N;
        if (this.mE !== null && ox === this.mOx && oz === this.mOz && i === this.mI && j === this.mJ && cx === this.mCx && cz === this.mCz) return this.mE;
        const colX = cx + BigInt(ox), colZ = cz + BigInt(oz);
        const e = this.load({ x: colX, z: colZ }, i, j, `${colX},${colZ},${i},${j}`);
        this.mCx = cx; this.mCz = cz; this.mOx = ox; this.mOz = oz; this.mI = i; this.mJ = j; this.mE = e;
        return e;
    }

    /** Tiles of the quads [qa0, qa1] × [qb0, qb1] not cached and not provided: refused before any is made if above budget. */
    private budgetFor(cx: bigint, cz: bigint, qa0: number, qa1: number, qb0: number, qb1: number): void {
        if (this.maxNew === Infinity) return;
        const N = this.N, Q = this.Q;
        let missing = 0;
        for (let tb = Math.floor(qb0 / N); tb <= Math.floor(qb1 / N); tb++) for (let ta = Math.floor(qa0 / N); ta <= Math.floor(qa1 / N); ta++) {
            const ox = Math.floor(ta * N / Q), oz = Math.floor(tb * N / Q), colX = cx + BigInt(ox), colZ = cz + BigInt(oz);
            const i = ta - ox * (Q / N), j = tb - oz * (Q / N), key = `${colX},${colZ},${i},${j}`;
            if (this.cache.has(key)) continue;
            const t = this.provide ? this.provide({ column: { x: colX, z: colZ }, level: this.K, i, j }) : undefined;
            if (t) {
                this.stats.cacheMisses++; this.stats.tilesProvided++;
                this.cache.set(key, this.entryOf(t, { column: { x: colX, z: colZ }, level: this.K, i, j }));
                if (this.cache.size > this.capacity) this.cache.delete(this.cache.keys().next().value as string);
            } else missing++;
        }
        if (missing > this.maxNew - this.made) throw new RangeError(`TerrainSurface.${this.method}: it needs ${missing} tiles not made yet, above maxNewTiles (${this.maxNew}); prewarm the region before the tick, or raise maxNewTiles.`);
    }

    // -----------------------------------------------------------------------------------------------------------
    // Frames and checks
    // -----------------------------------------------------------------------------------------------------------
    private begin(method: string, p: SurfacePoint, what = 'p'): void {
        this.method = method; this.made = 0;
        this.checkPoint(p, what);
        const y = p.cell.y;
        this.cellY = y;
        this.fast = y >= -FAST_Y && y <= FAST_Y;
        this.yBase = this.fast ? Number(y) * this.L : 0;
    }

    private checkPoint(p: SurfacePoint, what: string): void {
        if (!p || !p.cell || !isCellAxis(p.cell.x) || !isCellAxis(p.cell.y) || !isCellAxis(p.cell.z)) {
            throw new RangeError(`TerrainSurface.${this.method}: ${what}.cell is not three bigint axes within the signed 64-bit range.`);
        }
        const L = this.L, x = p.x, y = p.y, z = p.z;                         // no allocation on the way through
        if (typeof x === 'number' && typeof y === 'number' && typeof z === 'number' && x >= 0 && x < L && y >= 0 && y < L && z >= 0 && z < L) return;
        for (const axis of ['x', 'y', 'z'] as const) {
            const v = p[axis];
            if (!(typeof v === 'number' && v >= 0 && v < L)) throw new RangeError(`TerrainSurface.${this.method}: ${what}.${axis} ${v} is not in [0, ${L}); normalize the point into its cell.`);
        }
    }

    /** An absolute f32 height in the query cell's frame, h − cell.y·L, rounded once whatever the cell. */
    private rel(h: number): number {
        if (this.fast) return h - this.yBase;
        const whole = Math.floor(h);
        return Number(BigInt(whole) - this.cellY * BigInt(this.L)) + (h - whole);
    }

    /** Quad (qa, qb)'s corner heights in the query's frame, [h00, h10, h01, h11], into C4; sets la, lb. */
    private corners(cx: bigint, cz: bigint, qa: number, qb: number): Entry {
        const e = this.entryAt(cx, cz, qa, qb), c = this.count, at = (this.lb + 1) * c + (this.la + 1), h = e.heights;
        this.C4[0] = this.rel(h[at]); this.C4[1] = this.rel(h[at + 1]); this.C4[2] = this.rel(h[at + c]); this.C4[3] = this.rel(h[at + c + 1]);
        this.stats.quads++;
        return e;
    }

    /** Triangle k of quad (qa, qb), 0 the lower and 1 the upper, as nine Numbers into T (corners already in C4). */
    private triangle(qa: number, qb: number, k: number): Float64Array {
        const s = this.s, H = this.C4, T = this.T, x0 = qa * s, z0 = qb * s, x1 = x0 + s, z1 = z0 + s;
        if (k === 0) { T[0] = x0; T[1] = H[0]; T[2] = z0; T[3] = x1; T[4] = H[1]; T[5] = z0; T[6] = x0; T[7] = H[2]; T[8] = z1; }
        else { T[0] = x1; T[1] = H[3]; T[2] = z1; T[3] = x0; T[4] = H[2]; T[5] = z1; T[6] = x1; T[7] = H[1]; T[8] = z0; }
        this.stats.triangles++;
        return T;
    }

    /** The dominant material at the triangle's vertex nearest (u, v) in its quad: the largest barycentric weight, ties in vertex order. */
    private material(e: Entry, la: number, lb: number, u: number, v: number, k: number): number {
        let da = 0, db = 0;
        if (k === 0) { const w00 = 1 - u - v; if (u > w00 && u >= v) da = 1; else if (v > w00 && v > u) db = 1; }
        else {
            const w11 = u + v - 1, w01 = 1 - u, w10 = 1 - v;
            if (w10 >= w01 && w10 >= w11) da = 1; else if (w01 >= w11) db = 1; else { da = 1; db = 1; }
        }
        return e.dominant[(lb + db) * (this.N + 1) + (la + da)];
    }

    /** S at (x, z) of the query column (x, z in [0, L)): its height, normal, triangle and material, into out (hit untouched). */
    private onS(cx: bigint, cz: bigint, x: number, z: number, out: SurfaceHit): void {
        const s = this.s, qa = Math.floor(x / s), qb = Math.floor(z / s), u = x / s - qa, v = z / s - qb;
        const e = this.corners(cx, cz, qa, qb), H = this.C4;
        let y, gx, gz, k;
        if (u + v <= 1) { k = 0; gx = H[1] - H[0]; gz = H[2] - H[0]; y = H[0] + gx * u + gz * v; }
        else { k = 1; gx = H[3] - H[2]; gz = H[3] - H[1]; y = H[3] + (H[2] - H[3]) * (1 - u) + (H[1] - H[3]) * (1 - v); }
        const inv = 1 / Math.sqrt(gx * gx + s * s + gz * gz);
        out.x = x; out.y = y; out.z = z; out.nx = -gx * inv; out.ny = s * inv; out.nz = -gz * inv;
        out.material = this.material(e, this.la, this.lb, u, v, k);
    }

    /** The hit's material from its point on triangle k of quad (qa, qb). */
    private materialAt(cx: bigint, cz: bigint, qa: number, qb: number, k: number, x: number, z: number): number {
        const s = this.s, e = this.entryAt(cx, cz, qa, qb);
        const u = Math.min(1, Math.max(0, x / s - qa)), v = Math.min(1, Math.max(0, z / s - qb));
        return this.material(e, this.la, this.lb, u, v, k);
    }

    private checkRadius(radius: number): void {
        if (!(typeof radius === 'number' && radius > 0 && radius <= RADIUS_CAP)) throw new RangeError(`TerrainSurface.${this.method}: radius ${radius} m is not in (0, ${RADIUS_CAP}].`);
    }

    // -----------------------------------------------------------------------------------------------------------
    // The queries (§7.2)
    // -----------------------------------------------------------------------------------------------------------
    /** Makes (or takes) the finest tiles under the square of half-side `radius` around p, beyond any budget; how many were made. */
    prewarm(p: SurfacePoint, radius: number): number {
        this.begin('prewarm', p);
        if (!(typeof radius === 'number' && radius >= 0 && radius < Infinity)) throw new RangeError(`TerrainSurface.prewarm: radius ${radius} m is not a finite number ≥ 0.`);
        const s = this.s, N = this.N, ta0 = Math.floor(Math.floor((p.x - radius) / s) / N), ta1 = Math.floor(Math.floor((p.x + radius) / s) / N);
        const tb0 = Math.floor(Math.floor((p.z - radius) / s) / N), tb1 = Math.floor(Math.floor((p.z + radius) / s) / N);
        const tiles = (ta1 - ta0 + 1) * (tb1 - tb0 + 1);
        if (tiles > this.capacity) throw new RangeError(`TerrainSurface.prewarm: a square of half-side ${radius} m needs ${grouped(tiles)} tiles, above cachedTiles (${this.capacity}); raise cachedTiles or prewarm less.`);
        const before = this.stats.tilesMade;
        this.made = -Infinity;                                  // no budget: making tiles is what prewarm is for
        try {
            for (let tb = tb0; tb <= tb1; tb++) for (let ta = ta0; ta <= ta1; ta++) this.entryAt(p.cell.x, p.cell.z, ta * N, tb * N);
        } finally { this.made = 0; }
        return this.stats.tilesMade - before;
    }

    /** The highest point of S between p.y − down and p.y + up, at p's (x, z): on a heightfield, S's one point there. */
    support(p: SurfacePoint, up: number, down: number, out: SurfaceHit): SurfaceHit {
        this.begin('support', p);
        if (!(typeof up === 'number' && up >= 0 && up < Infinity)) throw new RangeError(`TerrainSurface.support: up ${up} is not a finite number ≥ 0.`);
        if (!(typeof down === 'number' && down >= 0 && down < Infinity)) throw new RangeError(`TerrainSurface.support: down ${down} is not a finite number ≥ 0.`);
        this.onS(p.cell.x, p.cell.z, p.x, p.z, out);
        if (out.y > p.y + up || out.y < p.y - down) return miss(out);
        out.hit = true; out.distance = p.y - out.y; out.source = GROUND_SOURCE; out.recovery = false;
        return out;
    }

    /** p.y minus S's height at p's (x, z), whatever the window: negative below S. A classification, not a distance field. */
    solid(p: SurfacePoint): number {
        this.begin('solid', p);
        const o = this.scratch;
        this.onS(p.cell.x, p.cell.z, p.x, p.z, o);
        return p.y - o.y;
    }
    private readonly scratch = surfaceHit();

    /** The first hit on S along a unit direction, by a 2D DDA over the finest quads (Amanatides and Woo), two triangles a quad. */
    ray(origin: SurfacePoint, dx: number, dy: number, dz: number, length: number, out: SurfaceHit): SurfaceHit {
        this.begin('ray', origin, 'origin');
        if (!(typeof length === 'number' && length >= 0 && length <= RAY_CAP)) throw new RangeError(`TerrainSurface.ray: length ${length} m is ${length > RAY_CAP ? `above ${RAY_CAP} m` : 'not a finite number ≥ 0'}.`);
        const d2 = dx * dx + dy * dy + dz * dz;
        if (!(Math.abs(d2 - 1) <= UNIT)) throw new RangeError(`TerrainSurface.ray: the direction (${dx}, ${dy}, ${dz}) is not a unit vector within 2^-20.`);
        if (length === 0) return miss(out);
        const s = this.s, cx = origin.cell.x, cz = origin.cell.z, ox = origin.x, oy = origin.y, oz = origin.z;
        let qa = Math.floor(ox / s), qb = Math.floor(oz / s);
        const stepA = dx > 0 ? 1 : dx < 0 ? -1 : 0, stepB = dz > 0 ? 1 : dz < 0 ? -1 : 0;
        const tDA = stepA ? s / Math.abs(dx) : Infinity, tDB = stepB ? s / Math.abs(dz) : Infinity;
        let tA = stepA > 0 ? ((qa + 1) * s - ox) / dx : stepA < 0 ? (qa * s - ox) / dx : Infinity;
        let tB = stepB > 0 ? ((qb + 1) * s - oz) / dz : stepB < 0 ? (qb * s - oz) / dz : Infinity;
        const cap = Math.ceil(Math.abs(dx) * length / s) + Math.ceil(Math.abs(dz) * length / s) + 2;
        let best = Infinity, ba = 0, bb = 0, bk = -1, n0 = 0, n1 = 0, n2 = 0;
        for (let n = 0, tEnter = 0; n < cap && tEnter <= length && tEnter <= best; n++) {
            this.corners(cx, cz, qa, qb);
            for (let k = 0; k < 2; k++) {
                const T = this.triangle(qa, qb, k), t = rayTriangle(ox, oy, oz, dx, dy, dz, T);
                if (t <= length && (t < best || (t === best && bk >= 0 && lessQuad(qa, qb, k, ba, bb, bk)))) {
                    best = t; ba = qa; bb = qb; bk = k;
                    const nn = triangleNormal(T); n0 = nn[0]; n1 = nn[1]; n2 = nn[2];
                }
            }
            if (tA < tB) { tEnter = tA; qa += stepA; tA += tDA; } else { tEnter = tB; qb += stepB; tB += tDB; }
            if (tEnter === Infinity) break;
        }
        if (bk < 0) return miss(out);
        out.hit = true; out.distance = best; out.x = ox + dx * best; out.y = oy + dy * best; out.z = oz + dz * best;
        out.nx = n0; out.ny = n1; out.nz = n2; out.source = GROUND_SOURCE; out.recovery = false;
        out.material = this.materialAt(cx, cz, ba, bb, bk, out.x, out.z);
        return out;
    }

    /**
     * Every triangle in the quads [qa0, qa1] × [qb0, qb1] whose block's heights meet [ylo, yhi] (the broad phase:
     * a triangle lies within its corners' heights), handed to `visit` in quad order.
     */
    private eachTriangle(cx: bigint, cz: bigint, qa0: number, qa1: number, qb0: number, qb1: number, ylo: number, yhi: number,
        visit: (qa: number, qb: number, k: number, T: Float64Array) => void): void {
        const nb = this.nb;
        for (let bb = Math.floor(qb0 / BLOCK); bb <= Math.floor(qb1 / BLOCK); bb++) {
            for (let ba = Math.floor(qa0 / BLOCK); ba <= Math.floor(qa1 / BLOCK); ba++) {
                const e = this.entryAt(cx, cz, ba * BLOCK, bb * BLOCK), at = ((this.lb / BLOCK) * nb + this.la / BLOCK) * 2;
                if (this.rel(e.blocks[at]) > yhi + TOUCH || this.rel(e.blocks[at + 1]) < ylo - TOUCH) continue;
                const b0 = Math.max(qb0, bb * BLOCK), b1 = Math.min(qb1, bb * BLOCK + BLOCK - 1);
                const a0 = Math.max(qa0, ba * BLOCK), a1 = Math.min(qa1, ba * BLOCK + BLOCK - 1);
                for (let qb = b0; qb <= b1; qb++) for (let qa = a0; qa <= a1; qa++) {
                    this.corners(cx, cz, qa, qb);
                    visit(qa, qb, 0, this.triangle(qa, qb, 0));
                    visit(qa, qb, 1, this.triangle(qa, qb, 1));
                }
            }
        }
    }

    /**
     * The deepest penetration of a sphere into the solid below S: depth ≥ 0 (touching within 1 µm counts, at 0), the
     * point on S, the push-out normal. A centre below S is answered by vertical recovery, labelled so (§7.2).
     */
    contact(centre: SurfacePoint, radius: number, out: SurfaceHit): SurfaceHit {
        this.begin('contact', centre, 'centre');
        this.checkRadius(radius);
        const s = this.s, cx = centre.cell.x, cz = centre.cell.z, x = centre.x, y = centre.y, z = centre.z;
        const qa0 = Math.floor((x - radius) / s), qa1 = Math.floor((x + radius) / s), qb0 = Math.floor((z - radius) / s), qb1 = Math.floor((z + radius) / s);
        this.budgetFor(cx, cz, qa0, qa1, qb0, qb1);
        const under = this.scratch;
        this.onS(cx, cz, x, z, under);
        if (y < under.y) {
            out.hit = true; out.recovery = true; out.distance = under.y + radius - y;
            out.x = x; out.y = under.y; out.z = z; out.nx = 0; out.ny = 1; out.nz = 0; out.source = GROUND_SOURCE; out.material = under.material;
            return out;
        }
        let best = -Infinity, fa = 0, fb = 0, fk = -1, px = 0, py = 0, pz = 0, n0 = 0, n1 = 0, n2 = 0;
        this.eachTriangle(cx, cz, qa0, qa1, qb0, qb1, y - radius, y + radius, (qa, qb, k, T) => {
            closestOnTriangle(x, y, z, T, CQ);
            const ddx = x - CQ[0], ddy = y - CQ[1], ddz = z - CQ[2], d = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz), depth = radius - d;
            if (depth >= -TOUCH && (depth > best || (depth === best && fk >= 0 && lessQuad(qa, qb, k, fa, fb, fk)))) {
                best = depth; fa = qa; fb = qb; fk = k; px = CQ[0]; py = CQ[1]; pz = CQ[2];
                if (d > 0) { n0 = ddx / d; n1 = ddy / d; n2 = ddz / d; } else { const nn = triangleNormal(T); n0 = nn[0]; n1 = nn[1]; n2 = nn[2]; }
            }
        });
        if (fk < 0) return miss(out);
        out.hit = true; out.recovery = false; out.distance = best > 0 ? best : 0;
        out.x = px; out.y = py; out.z = pz; out.nx = n0; out.ny = n1; out.nz = n2; out.source = GROUND_SOURCE;
        out.material = this.materialAt(cx, cz, fa, fb, fk, px, pz);
        return out;
    }

    /**
     * The first contact of a sphere moving from `from` to `to`: its fraction of the path in [0, 1], the point on S and
     * the normal there. Continuous (no sampling); a sweep that starts overlapped gives 0; a zero-length one is a contact.
     */
    sweep(from: SurfacePoint, to: SurfacePoint, radius: number, out: SurfaceHit): SurfaceHit {
        this.begin('sweep', from, 'from');
        this.checkPoint(to, 'to');
        this.checkRadius(radius);
        const L = this.L, reach = BigInt(Math.ceil(PATH_CAP / L) + 1);
        const ex = to.cell.x - from.cell.x, ey = to.cell.y - from.cell.y, ez = to.cell.z - from.cell.z;
        if (ex < -reach || ex > reach || ey < -reach || ey > reach || ez < -reach || ez > reach) throw new RangeError(`TerrainSurface.sweep: the path crosses more cells than ${PATH_CAP} m can; it is above ${PATH_CAP} m.`);
        const ax = from.x, ay = from.y, az = from.z;
        const bx = Number(ex) * L + to.x, by = Number(ey) * L + to.y, bz = Number(ez) * L + to.z;
        const vx = bx - ax, vy = by - ay, vz = bz - az, len = Math.sqrt(vx * vx + vy * vy + vz * vz);
        if (len > PATH_CAP) throw new RangeError(`TerrainSurface.sweep: the path, ${len.toFixed(1)} m, is above ${PATH_CAP} m.`);
        if (len === 0) {
            this.contact(from, radius, out);
            this.method = 'sweep';
            if (out.hit) out.distance = 0;
            return out;
        }
        const s = this.s, cx = from.cell.x, cz = from.cell.z;
        const qa0 = Math.floor((Math.min(ax, bx) - radius) / s), qa1 = Math.floor((Math.max(ax, bx) + radius) / s);
        const qb0 = Math.floor((Math.min(az, bz) - radius) / s), qb1 = Math.floor((Math.max(az, bz) + radius) / s);
        this.budgetFor(cx, cz, qa0, qa1, qb0, qb1);
        let best = Infinity, fa = 0, fb = 0, fk = -1;
        const BT = this.bestT;
        this.eachTriangle(cx, cz, qa0, qa1, qb0, qb1, Math.min(ay, by) - radius, Math.max(ay, by) + radius, (qa, qb, k, T) => {
            const t = sweepSphereTriangle(ax, ay, az, vx, vy, vz, radius, T, best);
            if (t < best || (t === best && t !== Infinity && fk >= 0 && lessQuad(qa, qb, k, fa, fb, fk))) { best = t; fa = qa; fb = qb; fk = k; BT.set(T); }
        });
        if (fk < 0) return miss(out);
        const px = ax + vx * best, py = ay + vy * best, pz = az + vz * best;
        closestOnTriangle(px, py, pz, BT, CQ);
        const ddx = px - CQ[0], ddy = py - CQ[1], ddz = pz - CQ[2], d = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz);
        out.hit = true; out.recovery = false; out.distance = best; out.x = CQ[0]; out.y = CQ[1]; out.z = CQ[2];
        if (d > 0) { out.nx = ddx / d; out.ny = ddy / d; out.nz = ddz / d; } else { const nn = triangleNormal(BT); out.nx = nn[0]; out.ny = nn[1]; out.nz = nn[2]; }
        out.source = GROUND_SOURCE;
        out.material = this.materialAt(cx, cz, fa, fb, fk, out.x, out.z);
        return out;
    }
    private readonly bestT = new Float64Array(9);
}
