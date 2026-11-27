// EH6's references (test/terrain-surface.test.mjs, docs/terrain-design.md §9): S rebuilt from makeTile's finest tiles
// with a lookup of its own, and a second copy of S13's predicates (test/spikes/terrain/lib/surface.js). Brute force runs
// them over every triangle in reach, where TerrainSurface walks, culls and caches; dense sampling checks the predicates
// themselves. Plain ESM; nothing here reads TerrainSurface.

/** S for one recipe: vertex heights, triangles and heights in a query's frame (column cx, cz; cell y cy). */
export function reference(T, recipe, seed, src) {
    const L = recipe.cellSize, N = recipe.tileQuads, K = recipe.finestLevel, Q = (1 << K) * N, s = L / Q, count = N + 3, side = N + 1;
    const tiles = new Map();
    const tileOf = (cx, cz, i, j) => {
        const key = `${cx},${cz},${i},${j}`;
        let t = tiles.get(key);
        if (!t) { t = T.makeTile(recipe, seed, src, { column: { x: cx, z: cz }, level: K, i, j }); tiles.set(key, t); }
        return t;
    };
    /** The tile and own-sample index of vertex (va, vb) of the frame of column (cx, cz). */
    const at = (cx, cz, va, vb) => {
        const ox = Math.floor(va / Q), oz = Math.floor(vb / Q), la = va - ox * Q, lb = vb - oz * Q;
        const i = Math.min(Math.floor(la / N), (1 << K) - 1), j = Math.min(Math.floor(lb / N), (1 << K) - 1);
        return [tileOf(cx + BigInt(ox), cz + BigInt(oz), i, j), la - i * N, lb - j * N];
    };
    const vertex = (cx, cz, va, vb) => { const [t, a, b] = at(cx, cz, va, vb); return t.heights[(b + 1) * count + a + 1]; };
    const dominant = (cx, cz, va, vb) => {
        const [t, a, b] = at(cx, cz, va, vb), o = (b * side + a) * 4;
        let best = 0;
        for (let m = 1; m < 4; m++) if (t.weights[o + m] > t.weights[o + best]) best = m;
        return best;
    };
    /** An absolute height in the frame of cell y cy: h − cy·L, rounded once, for any cy (exactly as §7 asks). */
    const rel = (h, cy) => {
        if (cy >= -(1n << 31n) && cy <= 1n << 31n) return h - Number(cy) * L;
        const whole = Math.floor(h);
        return Number(BigInt(whole) - cy * BigInt(L)) + (h - whole);
    };
    function triangle(cx, cz, cy, qa, qb, k, out = new Float64Array(9)) {
        const h = (a, b) => rel(vertex(cx, cz, a, b), cy);
        const x0 = qa * s, z0 = qb * s, x1 = x0 + s, z1 = z0 + s;
        if (k === 0) { out[0] = x0; out[1] = h(qa, qb); out[2] = z0; out[3] = x1; out[4] = h(qa + 1, qb); out[5] = z0; out[6] = x0; out[7] = h(qa, qb + 1); out[8] = z1; }
        else { out[0] = x1; out[1] = h(qa + 1, qb + 1); out[2] = z1; out[3] = x0; out[4] = h(qa, qb + 1); out[5] = z1; out[6] = x1; out[7] = h(qa + 1, qb); out[8] = z0; }
        return out;
    }
    function* trianglesIn(cx, cz, cy, x0, x1, z0, z1) {
        for (let qb = Math.floor(z0 / s); qb <= Math.floor(z1 / s); qb++) {
            for (let qa = Math.floor(x0 / s); qa <= Math.floor(x1 / s); qa++) {
                for (let k = 0; k < 2; k++) yield [qa, qb, k, triangle(cx, cz, cy, qa, qb, k)];
            }
        }
    }
    /** S's height at (x, z) of the frame, the canonical quad and triangle: §6.3's cut, half-open quads. */
    function heightAt(cx, cz, cy, x, z) {
        const qa = Math.floor(x / s), qb = Math.floor(z / s), u = x / s - qa, v = z / s - qb;
        const h00 = rel(vertex(cx, cz, qa, qb), cy), h10 = rel(vertex(cx, cz, qa + 1, qb), cy), h01 = rel(vertex(cx, cz, qa, qb + 1), cy), h11 = rel(vertex(cx, cz, qa + 1, qb + 1), cy);
        return u + v <= 1 ? h00 + (h10 - h00) * u + (h01 - h00) * v : h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v);
    }
    return { L, N, Q, s, vertex, dominant, triangle, trianglesIn, heightAt };
}

/** The canonical order of triangles (§7.1): quad z, quad x, then the triangle. */
export const less = (qa, qb, k, r) => qb < r[1] || (qb === r[1] && (qa < r[0] || (qa === r[0] && k < r[2])));

export function triangleNormal(T) {
    const e1x = T[3] - T[0], e1y = T[4] - T[1], e1z = T[5] - T[2], e2x = T[6] - T[0], e2y = T[7] - T[1], e2z = T[8] - T[2];
    let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
    return [nx / l, ny / l, nz / l];
}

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

function touchesAt(cx, cy, cz, vx, vy, vz, r, T, t) {
    const q = new Float64Array(3);
    closestOnTriangle(cx + vx * t, cy + vy * t, cz + vz * t, T, q);
    const dx = cx + vx * t - q[0], dy = cy + vy * t - q[1], dz = cz + vz * t - q[2];
    return dx * dx + dy * dy + dz * dz <= r * r * (1 + 1e-9);
}

export function sweepSphereTriangle(cx, cy, cz, vx, vy, vz, r, T, limit = Infinity) {
    const q = new Float64Array(3);
    closestOnTriangle(cx, cy, cz, T, q);
    const ix = cx - q[0], iy = cy - q[1], iz = cz - q[2];
    if (ix * ix + iy * iy + iz * iz <= r * r) return 0;
    let best = Math.min(1, limit);
    const n = triangleNormal(T);
    const sd = n[0] * (cx - T[0]) + n[1] * (cy - T[1]) + n[2] * (cz - T[2]), ndv = n[0] * vx + n[1] * vy + n[2] * vz;
    if (ndv !== 0) {
        const side = sd >= 0 ? 1 : -1, t0 = (side * r - sd) / ndv;
        if (t0 >= 0 && t0 <= best) {
            const px = cx + vx * t0 - side * r * n[0], py = cy + vy * t0 - side * r * n[1], pz = cz + vz * t0 - side * r * n[2];
            closestOnTriangle(px, py, pz, T, q);
            const ex = px - q[0], ey = py - q[1], ez = pz - q[2];
            if (ex * ex + ey * ey + ez * ez <= 1e-18 * (1 + r * r)) return t0;
        }
    }
    const vv = vx * vx + vy * vy + vz * vz;
    for (let k = 0; k < 3; k++) {
        const bx = cx - T[k * 3], by = cy - T[k * 3 + 1], bz = cz - T[k * 3 + 2];
        const t = lowestRoot(vv, 2 * (vx * bx + vy * by + vz * bz), bx * bx + by * by + bz * bz - r * r, best);
        if (t < best) best = t;
    }
    for (let k = 0; k < 3; k++) {
        const p1 = k * 3, p2 = ((k + 1) % 3) * 3;
        const ex = T[p2] - T[p1], ey = T[p2 + 1] - T[p1 + 1], ez = T[p2 + 2] - T[p1 + 2];
        const bx = T[p1] - cx, by = T[p1 + 1] - cy, bz = T[p1 + 2] - cz;
        const ee = ex * ex + ey * ey + ez * ez, ev = ex * vx + ey * vy + ez * vz, eb = ex * bx + ey * by + ez * bz;
        const A = ee * -vv + ev * ev, B = ee * (2 * (vx * bx + vy * by + vz * bz)) - 2 * ev * eb;
        const C = ee * (r * r - (bx * bx + by * by + bz * bz)) + eb * eb;
        const t = lowestRoot(A, B, C, best);
        if (t < best) { const f = (ev * t - eb) / ee; if (f >= 0 && f <= 1) best = t; }
    }
    return best < Math.min(1, limit) || (best === Math.min(1, limit) && best < limit && touchesAt(cx, cy, cz, vx, vy, vz, r, T, best)) ? best : Infinity;
}
