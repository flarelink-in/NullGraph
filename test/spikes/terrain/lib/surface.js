// A spike-grade TerrainSurface (docs/terrain-design.md §7): the surface query on S, the finest level's triangulation
// of its stored f32 samples, cut from (a + 1, b) to (a, b + 1) (§6.3). For S13: costs, cache behaviour, and agreement
// with brute force. Not the library: E2 writes it, with S13's predicates and budgets.
//
// Frames. A query point is { cell: { x, y, z } (bigint), x, y, z (local metres) }. Geometry is formed relative to the
// query column's origin, so every coordinate is a small Number; quads in neighbouring columns have indices outside
// [0, Q) in that frame, Q = 2^K·N. Heights are absolute metres; a point's height is cell.y·L + y (small cells only).
//
// Every call fills `out` completely and returns it. Work counters record tiles made, quads visited and triangles tested.

import { makeTile, listSource } from './terrain.js';

export function newHit() {
    return { hit: false, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, distance: Infinity, quad: null, tri: -1, recovery: false };
}
function miss(out) {
    out.hit = false; out.x = out.y = out.z = out.nx = out.ny = out.nz = 0; out.distance = Infinity; out.quad = null; out.tri = -1; out.recovery = false;
    return out;
}

const floorDiv = (a, b) => Math.floor(a / b);

export class TerrainSurface {
    constructor(recipe, seed, stamps, { cachedTiles = 16 } = {}) {
        this.r = recipe; this.seed = seed; this.src = listSource(recipe, stamps);
        this.L = recipe.cellSize; this.N = recipe.tileQuads; this.K = recipe.finestLevel;
        this.Q = (1 << this.K) * this.N; this.s = this.L / this.Q; this.count = this.N + 3;
        this.capacity = cachedTiles; this.cache = new Map();
        this.work = { tilesMade: 0, quads: 0, triangles: 0 };
    }

    /** The finest tile (heights, f32 with the halo) holding quad (qa, qb) of the column cx + floor(qa/Q), cz + …. */
    tile(cx, cz, qa, qb) {
        const Q = this.Q, N = this.N;
        const ox = floorDiv(qa, Q), oz = floorDiv(qb, Q);
        const la = qa - ox * Q, lb = qb - oz * Q, i = Math.floor(la / N), j = Math.floor(lb / N);
        const m = this._memo;
        if (m && m.cx === cx && m.cz === cz && m.ox === ox && m.oz === oz && m.i === i && m.j === j) return { h: m.t, a: la - i * N, b: lb - j * N };
        const colX = cx + BigInt(ox), colZ = cz + BigInt(oz);
        const key = `${colX},${colZ},${i},${j}`;
        let t = this.cache.get(key);
        if (t) { this.cache.delete(key); this.cache.set(key, t); }
        else {
            const column = { x: colX, z: colZ };
            t = makeTile(this.r, this.seed, this.src(column), { column, level: this.K, i, j }).heights;
            this.work.tilesMade++;
            this.cache.set(key, t);
            if (this.cache.size > this.capacity) this.cache.delete(this.cache.keys().next().value);
        }
        this._memo = { cx, cz, ox, oz, i, j, t };            // most queries stay in the tile of the one before
        return { h: t, a: la - i * N, b: lb - j * N };
    }

    /** The four corner heights of quad (qa, qb), as [h00, h10, h01, h11]. */
    corners(cx, cz, qa, qb, into) {
        const { h, a, b } = this.tile(cx, cz, qa, qb), c = this.count, at = (b + 1) * c + (a + 1);
        into[0] = h[at]; into[1] = h[at + 1]; into[2] = h[at + c]; into[3] = h[at + c + 1];
        this.work.quads++;
        return into;
    }

    /** Triangle k (0 lower, 1 upper) of quad (qa, qb) as nine Numbers, x and z relative to the column origin. */
    triangle(cx, cz, qa, qb, k, into) {
        const s = this.s, H = this.corners(cx, cz, qa, qb, this._c ?? (this._c = new Float64Array(4)));
        const x0 = qa * s, z0 = qb * s, x1 = x0 + s, z1 = z0 + s;
        if (k === 0) { into[0] = x0; into[1] = H[0]; into[2] = z0; into[3] = x1; into[4] = H[1]; into[5] = z0; into[6] = x0; into[7] = H[2]; into[8] = z1; }
        else { into[0] = x1; into[1] = H[3]; into[2] = z1; into[3] = x0; into[4] = H[2]; into[5] = z1; into[6] = x1; into[7] = H[1]; into[8] = z0; }
        this.work.triangles++;
        return into;
    }

    /** Height of S at local (x, z), and its triangle: the canonical owner is the half-open quad [a, a + 1) × [b, b + 1). */
    heightOn(cx, cz, x, z, out) {
        const s = this.s, qa = Math.floor(x / s), qb = Math.floor(z / s);
        const u = x / s - qa, v = z / s - qb, H = this.corners(cx, cz, qa, qb, this._h ?? (this._h = new Float64Array(4)));
        let y, gx, gz, k;
        if (u + v <= 1) { k = 0; gx = H[1] - H[0]; gz = H[2] - H[0]; y = H[0] + gx * u + gz * v; }
        else { k = 1; gx = H[3] - H[2]; gz = H[3] - H[1]; y = H[3] + (H[2] - H[3]) * (1 - u) + (H[1] - H[3]) * (1 - v); }
        const inv = 1 / Math.sqrt(gx * gx + s * s + gz * gz);
        out.y = y; out.nx = -gx * inv; out.ny = s * inv; out.nz = -gz * inv; out.quad = [qa, qb]; out.tri = k;
        return out;
    }

    support(p, up, down, out) {
        const py = Number(p.cell.y) * this.L + p.y;
        this.heightOn(p.cell.x, p.cell.z, p.x, p.z, out);
        if (out.y > py + up || out.y < py - down) return miss(out);
        out.hit = true; out.x = p.x; out.z = p.z; out.distance = py - out.y; out.recovery = false;
        return out;
    }

    solid(p) {
        const o = this._solid ?? (this._solid = newHit());
        return Number(p.cell.y) * this.L + p.y - this.heightOn(p.cell.x, p.cell.z, p.x, p.z, o).y;
    }

    /** First hit along a unit direction, by a 2D DDA over the finest quads (Amanatides and Woo), two triangles a quad. */
    ray(o, dx, dy, dz, length, out) {
        if (!(length >= 0 && length <= 512)) throw new RangeError(`TerrainSurface.ray: length ${length} m is above 512 m.`);
        if (length === 0) return miss(out);
        const s = this.s, cx = o.cell.x, cz = o.cell.z, oy = Number(o.cell.y) * this.L + o.y;
        let qa = Math.floor(o.x / s), qb = Math.floor(o.z / s);
        const stepA = dx > 0 ? 1 : dx < 0 ? -1 : 0, stepB = dz > 0 ? 1 : dz < 0 ? -1 : 0;
        const tDA = stepA ? s / Math.abs(dx) : Infinity, tDB = stepB ? s / Math.abs(dz) : Infinity;
        let tA = stepA > 0 ? ((qa + 1) * s - o.x) / dx : stepA < 0 ? (qa * s - o.x) / dx : Infinity;
        let tB = stepB > 0 ? ((qb + 1) * s - o.z) / dz : stepB < 0 ? (qb * s - o.z) / dz : Infinity;
        const cap = Math.ceil(Math.abs(dx) * length / s) + Math.ceil(Math.abs(dz) * length / s) + 2;
        const T = this._t ?? (this._t = new Float64Array(9));
        let best = Infinity, bq = null, bk = -1, bn = null;
        for (let n = 0, tEnter = 0; n < cap && tEnter <= length && tEnter <= best; n++) {
            for (let k = 0; k < 2; k++) {
                const t = rayTriangle(o.x, oy, o.z, dx, dy, dz, this.triangle(cx, cz, qa, qb, k, T));
                if (t <= length && (t < best || (t === best && (bq === null || lessQuad(qa, qb, k, bq[0], bq[1], bk))))) {
                    best = t; bq = [qa, qb]; bk = k; bn = triangleNormal(T);
                }
            }
            if (tA < tB) { tEnter = tA; qa += stepA; tA += tDA; } else { tEnter = tB; qb += stepB; tB += tDB; }
            if (tEnter === Infinity) break;
        }
        if (!bq) return miss(out);
        out.hit = true; out.distance = best; out.x = o.x + dx * best; out.y = oy + dy * best; out.z = o.z + dz * best;
        out.nx = bn[0]; out.ny = bn[1]; out.nz = bn[2]; out.quad = bq; out.tri = bk; out.recovery = false;
        return out;
    }

    /** Every triangle whose quad meets the box [x0, x1] × [z0, z1] (column-relative), in quad order. */
    *trianglesIn(cx, cz, x0, x1, z0, z1) {
        const s = this.s, T = this._b ?? (this._b = new Float64Array(9));
        for (let qb = Math.floor(z0 / s); qb <= Math.floor(z1 / s); qb++) {
            for (let qa = Math.floor(x0 / s); qa <= Math.floor(x1 / s); qa++) {
                for (let k = 0; k < 2; k++) { this.triangle(cx, cz, qa, qb, k, T); yield [qa, qb, k, T]; }
            }
        }
    }

    /** The deepest penetration of a sphere into the solid below S; vertical recovery when the centre is below S. */
    contact(c, radius, out) {
        if (!(radius > 0 && radius <= 8)) throw new RangeError(`TerrainSurface.contact: radius ${radius} m is not in (0, 8].`);
        const cy = Number(c.cell.y) * this.L + c.y;
        const under = this.heightOn(c.cell.x, c.cell.z, c.x, c.z, this._u ?? (this._u = newHit()));
        if (cy < under.y) {
            out.hit = true; out.recovery = true; out.distance = under.y + radius - cy;
            out.x = c.x; out.y = under.y; out.z = c.z; out.nx = 0; out.ny = 1; out.nz = 0; out.quad = under.quad; out.tri = under.tri;
            return out;
        }
        let best = -1, found = null;
        const q = this._q ?? (this._q = new Float64Array(3));
        for (const [qa, qb, k, T] of this.trianglesIn(c.cell.x, c.cell.z, c.x - radius, c.x + radius, c.z - radius, c.z + radius)) {
            closestOnTriangle(c.x, cy, c.z, T, q);
            const ddx = c.x - q[0], ddy = cy - q[1], ddz = c.z - q[2], d = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz);
            const depth = radius - d;
            if (depth >= 0 && (depth > best || (depth === best && lessQuad(qa, qb, k, found.qa, found.qb, found.k)))) {
                best = depth;
                const n = d > 0 ? [ddx / d, ddy / d, ddz / d] : triangleNormal(T);
                found = { qa, qb, k, x: q[0], y: q[1], z: q[2], n };
            }
        }
        if (!found) return miss(out);
        out.hit = true; out.recovery = false; out.distance = best; out.x = found.x; out.y = found.y; out.z = found.z;
        out.nx = found.n[0]; out.ny = found.n[1]; out.nz = found.n[2]; out.quad = [found.qa, found.qb]; out.tri = found.k;
        return out;
    }

    /** The first contact of a sphere moving from a to b (same column frame): its fraction of the path, point and normal. */
    sweep(a, b, radius, out) {
        if (!(radius > 0 && radius <= 8)) throw new RangeError(`TerrainSurface.sweep: radius ${radius} m is not in (0, 8].`);
        const L = this.L, ay = Number(a.cell.y) * L + a.y;
        const bx = Number(b.cell.x - a.cell.x) * L + b.x, by = Number(b.cell.y) * L + b.y, bz = Number(b.cell.z - a.cell.z) * L + b.z;
        const vx = bx - a.x, vy = by - ay, vz = bz - a.z, len = Math.sqrt(vx * vx + vy * vy + vz * vz);
        if (len > 64) throw new RangeError(`TerrainSurface.sweep: the path, ${len.toFixed(1)} m, is above 64 m.`);
        if (len === 0) { this.contact(a, radius, out); if (out.hit) out.distance = 0; return out; }
        let best = Infinity, found = null;
        const q = this._q ?? (this._q = new Float64Array(3));
        for (const [qa, qb, k, T] of this.trianglesIn(a.cell.x, a.cell.z, Math.min(a.x, bx) - radius, Math.max(a.x, bx) + radius,
            Math.min(a.z, bz) - radius, Math.max(a.z, bz) + radius)) {
            const t = sweepSphereTriangle(a.x, ay, a.z, vx, vy, vz, radius, T, best);
            if (t < best || (t === best && t !== Infinity && lessQuad(qa, qb, k, found.qa, found.qb, found.k))) {
                best = t;
                const px = a.x + vx * t, py = ay + vy * t, pz = a.z + vz * t;
                closestOnTriangle(px, py, pz, T, q);
                const ddx = px - q[0], ddy = py - q[1], ddz = pz - q[2], d = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz);
                found = { qa, qb, k, x: q[0], y: q[1], z: q[2], n: d > 0 ? [ddx / d, ddy / d, ddz / d] : triangleNormal(T) };
            }
        }
        if (!found) return miss(out);
        out.hit = true; out.recovery = false; out.distance = best; out.x = found.x; out.y = found.y; out.z = found.z;
        out.nx = found.n[0]; out.ny = found.n[1]; out.nz = found.n[2]; out.quad = [found.qa, found.qb]; out.tri = found.k;
        return out;
    }
}

/** The canonical order of triangles: by quad (z, then x), then triangle index (§7.1's tie rule). */
function lessQuad(qa, qb, k, ra, rb, rk) {
    return qb < rb || (qb === rb && (qa < ra || (qa === ra && k < rk)));
}

export function triangleNormal(T) {
    const e1x = T[3] - T[0], e1y = T[4] - T[1], e1z = T[5] - T[2], e2x = T[6] - T[0], e2y = T[7] - T[1], e2z = T[8] - T[2];
    let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
    return [nx / l, ny / l, nz / l];
}

/** Möller and Trumbore, two-sided, edges and vertices included: the ray parameter t ≥ 0, or Infinity. */
export function rayTriangle(ox, oy, oz, dx, dy, dz, T) {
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

/** The closest point of a triangle to p (Ericson, Real-Time Collision Detection §5.1.5), into q. */
export function closestOnTriangle(px, py, pz, T, q) {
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
function lowestRoot(a, b, c, limit) {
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

/**
 * The earliest fraction t in [0, 1] (and below `limit`) at which a sphere moving from c by v first touches the triangle,
 * or Infinity: an initial overlap gives 0; then the face, by the signed plane distance; then each vertex and each edge by
 * its quadratic (Fauerby, Improved Collision Detection and Response, 2003). Continuous: nothing is sampled.
 */
export function sweepSphereTriangle(cx, cy, cz, vx, vy, vz, r, T, limit = Infinity) {
    const q = sweepSphereTriangle.q ?? (sweepSphereTriangle.q = new Float64Array(3));
    closestOnTriangle(cx, cy, cz, T, q);
    const ix = cx - q[0], iy = cy - q[1], iz = cz - q[2];
    if (ix * ix + iy * iy + iz * iz <= r * r) return 0;
    let best = Math.min(1, limit);
    const n = triangleNormal(T);
    const sd = n[0] * (cx - T[0]) + n[1] * (cy - T[1]) + n[2] * (cz - T[2]), ndv = n[0] * vx + n[1] * vy + n[2] * vz;
    if (ndv !== 0) {
        // the moment the sphere's surface reaches the plane, from the side it starts on
        const side = sd >= 0 ? 1 : -1, t0 = (side * r - sd) / ndv;
        if (t0 >= 0 && t0 <= best) {
            const px = cx + vx * t0 - side * r * n[0], py = cy + vy * t0 - side * r * n[1], pz = cz + vz * t0 - side * r * n[2];
            closestOnTriangle(px, py, pz, T, q);
            const ex = px - q[0], ey = py - q[1], ez = pz - q[2];
            if (ex * ex + ey * ey + ez * ez <= 1e-18 * (1 + r * r)) return t0;   // the contact point lies on the face
        }
    }
    const vv = vx * vx + vy * vy + vz * vz;
    for (let k = 0; k < 3; k++) {                       // vertices
        const px = T[k * 3], py = T[k * 3 + 1], pz = T[k * 3 + 2];
        const bx = cx - px, by = cy - py, bz = cz - pz;
        const t = lowestRoot(vv, 2 * (vx * bx + vy * by + vz * bz), bx * bx + by * by + bz * bz - r * r, best);
        if (t < best) best = t;
    }
    for (let k = 0; k < 3; k++) {                       // edges
        const p1 = k * 3, p2 = ((k + 1) % 3) * 3;
        const ex = T[p2] - T[p1], ey = T[p2 + 1] - T[p1 + 1], ez = T[p2 + 2] - T[p1 + 2];
        const bx = T[p1] - cx, by = T[p1 + 1] - cy, bz = T[p1 + 2] - cz;
        const ee = ex * ex + ey * ey + ez * ez, ev = ex * vx + ey * vy + ez * vz, eb = ex * bx + ey * by + ez * bz;
        const A = ee * -vv + ev * ev, B = ee * (2 * (vx * bx + vy * by + vz * bz)) - 2 * ev * eb;
        const C = ee * (r * r - (bx * bx + by * by + bz * bz)) + eb * eb;
        const t = lowestRoot(A, B, C, best);
        if (t < best) {
            const f = (ev * t - eb) / ee;
            if (f >= 0 && f <= 1) best = t;
        }
    }
    return best < Math.min(1, limit) || (best === Math.min(1, limit) && best < limit && touchesAt(cx, cy, cz, vx, vy, vz, r, T, best)) ? best : Infinity;
}

function touchesAt(cx, cy, cz, vx, vy, vz, r, T, t) {
    const q = new Float64Array(3);
    closestOnTriangle(cx + vx * t, cy + vy * t, cz + vz * t, T, q);
    const dx = cx + vx * t - q[0], dy = cy + vy * t - q[1], dz = cz + vz * t - q[2];
    return dx * dx + dy * dy + dz * dz <= r * r * (1 + 1e-9);
}
