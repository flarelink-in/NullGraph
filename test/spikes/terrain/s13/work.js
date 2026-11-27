// S13's work (docs/terrain-design.md E0.1; the analysis's §8): the surface query on the finest triangulation.
//
//   check  agreement with independent references (EH6's shape): support against the corners evaluated one point at a
//          time; ray, contact and sweep against brute force over a wider box; sweep also against dense sampling, with
//          a knife-edge ridge for tunnelling, touching spheres for the tolerance, starts already overlapping, and
//          centres below the ground (recovery)
//   cost   ns a call, warm (tiles cached) and cold (a tile made), and the direct path (no tiles); a 60 Hz tick of the
//          walker and 1,000 agents spread over 64 m, 256 m and 1 km, against the cache's size
//   gap    the finest level's drawn triangle (vertices rounded to f32, camera-relative) against the queried one

import { TerrainSurface, newHit, rayTriangle, closestOnTriangle, sweepSphereTriangle } from '../lib/surface.js';
import { heightAt, listSource } from '../lib/terrain.js';
import { mulberry32 } from '../lib/bits.js';
import { recipe, lineStamps, SEED } from '../s11/recipes.js';

const g = globalThis;
const now = () => g.performance.now();
const L = 1024;
export const RECIPE = recipe({ N: 64, K: 5 }, { shifted: true });
const RIDGE = { id: 9, priority: 3, anchor: { x: 0n, z: 0n }, shape: { kind: 'rect', x: 120, z: -300, half: [0.25, 40], axis: [1, 0] }, falloff: 0, op: 'raise', amount: 3 };
export const STAMPS = [...lineStamps(), RIDGE];

const point = (X, Y, Z) => {
    const cx = Math.floor(X / L), cz = Math.floor(Z / L);
    return { cell: { x: BigInt(cx), y: 0n, z: BigInt(cz) }, x: X - cx * L, y: Y, z: Z - cz * L };
};
const round = (x, d = 1) => Math.round(x * 10 ** d) / 10 ** d;
const quantile = (xs, q) => { const s = xs.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

// ----------------------------------------------------------------------------------------------------------------
// References
// ----------------------------------------------------------------------------------------------------------------
function refSupport(src, p) {
    // the triangle's corners evaluated alone (no tile), stored as f32, then the same fixed-order formula
    const s = L / 2048, column = { x: p.cell.x, z: p.cell.z }, st = src(column);
    const qa = Math.floor(p.x / s), qb = Math.floor(p.z / s), u = p.x / s - qa, v = p.z / s - qb;
    const f = (a, b) => { const h = heightAt(RECIPE, SEED, st, column, a * s, b * s); return h === 0 ? 0 : Math.fround(h); };
    const h00 = f(qa, qb), h10 = f(qa + 1, qb), h01 = f(qa, qb + 1), h11 = f(qa + 1, qb + 1);
    return u + v <= 1 ? h00 + (h10 - h00) * u + (h01 - h00) * v : h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v);
}

const less = (qa, qb, k, r) => qb < r[1] || (qb === r[1] && (qa < r[0] || (qa === r[0] && k < r[2])));

function bruteRay(S, o, dx, dy, dz, len, grow) {
    const oy = Number(o.cell.y) * L + o.y, ex = o.x + dx * len, ez = o.z + dz * len;
    let best = Infinity, at = null;
    for (const [qa, qb, k, T] of S.trianglesIn(o.cell.x, o.cell.z, Math.min(o.x, ex) - grow, Math.max(o.x, ex) + grow, Math.min(o.z, ez) - grow, Math.max(o.z, ez) + grow)) {
        const t = rayTriangle(o.x, oy, o.z, dx, dy, dz, T);
        if (t <= len && (t < best || (t === best && less(qa, qb, k, at)))) { best = t; at = [qa, qb, k]; }
    }
    return { t: best, at };
}

function bruteContact(S, c, r, grow) {
    const cy = Number(c.cell.y) * L + c.y, q = new Float64Array(3);
    let best = -1, at = null;
    for (const [qa, qb, k, T] of S.trianglesIn(c.cell.x, c.cell.z, c.x - r - grow, c.x + r + grow, c.z - r - grow, c.z + r + grow)) {
        closestOnTriangle(c.x, cy, c.z, T, q);
        const d = Math.sqrt((c.x - q[0]) ** 2 + (cy - q[1]) ** 2 + (c.z - q[2]) ** 2), depth = r - d;
        if (depth >= 0 && (depth > best || (depth === best && less(qa, qb, k, at)))) { best = depth; at = [qa, qb, k]; }
    }
    return { depth: best, at };
}

/** Dense sampling of a sweep: the first step at which the sphere touches any triangle in the swept box, and the step before. */
function denseSweep(S, a, vx, vy, vz, r, steps) {
    const ay = Number(a.cell.y) * L + a.y, q = new Float64Array(3), tris = [];
    const bx = a.x + vx, bz = a.z + vz;
    for (const [, , , T] of S.trianglesIn(a.cell.x, a.cell.z, Math.min(a.x, bx) - r - 1, Math.max(a.x, bx) + r + 1, Math.min(a.z, bz) - r - 1, Math.max(a.z, bz) + r + 1)) tris.push(Float64Array.from(T));
    for (let n = 0; n <= steps; n++) {
        const t = n / steps, px = a.x + vx * t, py = ay + vy * t, pz = a.z + vz * t;
        for (const T of tris) {
            closestOnTriangle(px, py, pz, T, q);
            if ((px - q[0]) ** 2 + (py - q[1]) ** 2 + (pz - q[2]) ** 2 <= r * r) return { first: t, before: n === 0 ? 0 : (n - 1) / steps };
        }
    }
    return { first: Infinity, before: Infinity };
}

// ----------------------------------------------------------------------------------------------------------------
// Checks
// ----------------------------------------------------------------------------------------------------------------
function check() {
    const S = new TerrainSurface(RECIPE, SEED, STAMPS, { cachedTiles: 4096 }), src = listSource(RECIPE, STAMPS);
    const rnd = mulberry32(0x513), U = () => rnd() / 4294967296, out = newHit(), res = {};
    const sp = 0.5;
    // 1. support: random points, and points exactly on quad edges, quad corners, tile borders and column borders
    let n = 0, differ = 0, normals = 0;
    const examples = [];
    for (let k = 0; k < 6000; k++) {
        let X = -1024 + U() * 3072, Z = -1536 + U() * 3072;
        const kind = k % 6;
        if (kind === 1) X = Math.floor(X / sp) * sp;                       // on a vertical quad edge
        if (kind === 2) { X = Math.floor(X / sp) * sp; Z = Math.floor(Z / sp) * sp; }   // a vertex
        if (kind === 3) X = Math.floor(X / 32) * 32;                       // a tile border
        if (kind === 4) { X = Math.floor(X / 1024) * 1024; Z = Math.floor(Z / 1024) * 1024 + U() * 2; }  // a column border
        if (kind === 5) { const qa = Math.floor(X / sp), qb = Math.floor(Z / sp), t = U(); X = (qa + t) * sp; Z = (qb + 1 - t) * sp; }  // on the diagonal
        const p = point(X, 500, Z);
        S.support(p, 1000, 1000, out);
        const want = refSupport(src, p);
        n++;
        if (!Object.is(out.y, want)) { differ++; if (examples.length < 3) examples.push({ X, Z, got: out.y, want }); }
        if (!(Math.abs(out.nx * out.nx + out.ny * out.ny + out.nz * out.nz - 1) < 1e-12) || !(out.ny > 0)) normals++;
    }
    res.support = { points: n, differ, badNormals: normals, examples };

    // 2. ray: random, grazing, steep, vertical, horizontal; up to 64 m; brute force over a box 2 m wider
    let rays = 0, rayDiffer = 0, rayHits = 0;
    const rayEx = [];
    for (let k = 0; k < 1500; k++) {
        const X = -200 + U() * 400, Z = -1200 + U() * 1400, kind = k % 5;
        const p = point(X, 0, Z);
        S.heightOn(p.cell.x, p.cell.z, p.x, p.z, out);
        p.y = out.y + 0.2 + U() * 20;
        let dx = U() * 2 - 1, dz = U() * 2 - 1, dy;
        if (kind === 0) dy = -U();                         // downward
        else if (kind === 1) dy = -0.01 - U() * 0.05;      // grazing
        else if (kind === 2) { dx *= 0.05; dz *= 0.05; dy = -1; }   // steep
        else if (kind === 3) { dx = 0; dz = 0; dy = -1; }  // vertical
        else dy = 0;                                       // horizontal
        const l = Math.sqrt(dx * dx + dy * dy + dz * dz); dx /= l; dy /= l; dz /= l;
        const len = 1 + U() * 63;
        S.ray(p, dx, dy, dz, len, out);
        const b = bruteRay(S, p, dx, dy, dz, len, 2);
        rays++;
        if (out.hit) rayHits++;
        const same = out.hit ? (b.at && out.distance === b.t && out.quad[0] === b.at[0] && out.quad[1] === b.at[1] && out.tri === b.at[2]) : b.t === Infinity;
        if (!same) { rayDiffer++; if (rayEx.length < 3) rayEx.push({ X, Z, y: p.y, d: [dx, dy, dz], len, got: out.hit ? [out.distance, out.quad, out.tri] : null, want: [b.t, b.at] }); }
    }
    res.ray = { rays, hits: rayHits, differ: rayDiffer, examples: rayEx };

    // 3. contact: clear, touching, penetrating, below ground; radii 0.3 to 8 m
    let contacts = 0, contactDiffer = 0, recoveries = 0;
    const cEx = [];
    for (let k = 0; k < 1500; k++) {
        const r = [0.3, 1, 4, 8][k % 4], X = -200 + U() * 400, Z = -1200 + U() * 1400, p = point(X, 0, Z);
        S.heightOn(p.cell.x, p.cell.z, p.x, p.z, out);
        p.y = out.y + (U() * 2.4 - 0.4) * r;                 // from 0.4·r below the ground to 2·r above
        S.contact(p, r, out);
        contacts++;
        if (out.recovery) { recoveries++; continue; }
        const b = bruteContact(S, p, r, 2);
        const same = out.hit ? (out.distance === b.depth && out.quad[0] === b.at[0] && out.quad[1] === b.at[1] && out.tri === b.at[2]) : b.depth < 0;
        if (!same) { contactDiffer++; if (cEx.length < 3) cEx.push({ X, Z, r, got: out.hit ? [out.distance, out.quad, out.tri] : null, want: b }); }
    }
    res.contact = { spheres: contacts, recoveries, differ: contactDiffer, examples: cEx };

    // 4. tangency: centres placed at distance r along a face normal from a point on a triangle
    const tang = [];
    for (let k = 0; k < 500; k++) {
        const r = [0.3, 1][k % 2], X = -200 + U() * 400, Z = -1200 + U() * 1400, p = point(X, 0, Z);
        S.heightOn(p.cell.x, p.cell.z, p.x, p.z, out);
        const c = { ...p, y: out.y + out.ny * r };
        c.x = p.x + out.nx * r; c.z = p.z + out.nz * r;
        if (c.x < 0 || c.x >= L || c.z < 0 || c.z >= L) continue;
        // the signed gap: the least distance from the centre to any triangle near it, minus r (0 when exactly touching)
        const cy = c.y, q = new Float64Array(3);
        let least = Infinity;
        for (const [, , , Tr] of S.trianglesIn(c.cell.x, c.cell.z, c.x - r - 2, c.x + r + 2, c.z - r - 2, c.z + r + 2)) {
            closestOnTriangle(c.x, cy, c.z, Tr, q);
            least = Math.min(least, Math.sqrt((c.x - q[0]) ** 2 + (cy - q[1]) ** 2 + (c.z - q[2]) ** 2));
        }
        tang.push(least - r);
    }
    const outside = tang.filter(d => d > 0);
    res.tangency = { spheres: tang.length, readAsClear: outside.length, largestGap: outside.length ? Math.max(...outside) : 0,
        penetrating: tang.filter(d => d < -1e-9).length, deepest: -Math.min(...tang) };

    // 5. sweep: against the same test over a wider box, and against dense sampling; the ridge for tunnelling
    let sweeps = 0, sweepDiffer = 0, missed = 0, early = 0, overlapStarts = 0, sweepHits = 0, ridgeHits = 0, ridgeSweeps = 0;
    const sEx = [];
    for (let k = 0; k < 1500; k++) {
        const r = [0.3, 1][k % 2], kind = k % 3;
        let X, Z, vx, vy, vz;
        if (kind === 0) { X = 120 - 3 + U() * 0.5; Z = -300 - 30 + U() * 60; vx = 6; vz = U() - 0.5; vy = 0; }   // across the ridge, fast
        else { X = -200 + U() * 400; Z = -1200 + U() * 1400; vx = (U() - 0.5) * 8; vz = (U() - 0.5) * 8; vy = -U() * 3; }
        const a = point(X, 0, Z);
        S.heightOn(a.cell.x, a.cell.z, a.x, a.z, out);
        a.y = out.y + r + (kind === 0 ? 0.5 : U() * 1.5) - (k % 17 === 0 ? r * 0.5 : 0);   // some start overlapped
        const b = { cell: a.cell, x: a.x + vx, y: a.y + vy, z: a.z + vz };
        if (b.x < 0 || b.x >= L || b.z < 0 || b.z >= L) continue;
        S.sweep(a, b, r, out);
        sweeps++;
        if (out.hit) sweepHits++;
        if (out.hit && out.distance === 0) overlapStarts++;
        if (kind === 0) { ridgeSweeps++; if (out.hit) ridgeHits++; }
        // the same continuous test over a box 2 m wider
        let best = Infinity;
        const ay = a.y, wx = b.x - a.x, wy = b.y - a.y, wz = b.z - a.z;   // the velocity the query itself forms, b − a
        for (const [, , , T] of S.trianglesIn(a.cell.x, a.cell.z, Math.min(a.x, b.x) - r - 2, Math.max(a.x, b.x) + r + 2, Math.min(a.z, b.z) - r - 2, Math.max(a.z, b.z) + r + 2)) {
            const t = sweepSphereTriangle(a.x, ay, a.z, wx, wy, wz, r, T, best);
            if (t < best) best = t;
        }
        if ((out.hit ? out.distance : Infinity) !== best) { sweepDiffer++; if (sEx.length < 3) sEx.push({ k, got: out.hit ? out.distance : null, want: best }); }
        // dense sampling: the sweep's t must lie between the last clear step and the first touching one
        const steps = Math.ceil(Math.sqrt(vx * vx + vy * vy + vz * vz) / (Math.min(r, 0.5) / 32));
        const d = denseSweep(S, a, wx, wy, wz, r, steps);
        const tol = 1e-9;
        if (d.first !== Infinity && !out.hit) missed++;
        else if (out.hit && d.first !== Infinity && (out.distance > d.first + tol || out.distance < d.before - tol)) early++;
        else if (out.hit && d.first === Infinity && out.distance < 1 - 2 / steps) early++;
    }
    res.sweep = { sweeps, hits: sweepHits, startsOverlapped: overlapStarts, differFromWiderBox: sweepDiffer, missedByDense: missed, outsideDenseBracket: early,
        ridge: { sweeps: ridgeSweeps, hits: ridgeHits }, examples: sEx };
    return res;
}

// ----------------------------------------------------------------------------------------------------------------
// Costs
// ----------------------------------------------------------------------------------------------------------------
function cost() {
    const res = {}, rnd = mulberry32(0x1513), U = () => rnd() / 4294967296, out = newHit();
    const time = (calls, fn) => { const t0 = now(); for (let k = 0; k < calls; k++) fn(k); return (now() - t0) * 1e6 / calls; };   // ns a call
    const S = new TerrainSurface(RECIPE, SEED, STAMPS, { cachedTiles: 16 });
    // warm: points within one 32 m tile by the line
    const base = point(0, 0, -100), pts = Array.from({ length: 4096 }, () => ({ ...base, x: base.x + U() * 31.9, z: base.z + U() * 31.9 }));
    pts.forEach(p => { S.heightOn(p.cell.x, p.cell.z, p.x, p.z, out); p.y = out.y + 1; });
    const n = 200000;
    time(n, k => S.support(pts[k & 4095], 0.5, 2, out));
    res.supportWarm = round(time(n, k => S.support(pts[k & 4095], 0.5, 2, out)));
    res.solidWarm = round(time(n, k => S.solid(pts[k & 4095])));
    const dirs = Array.from({ length: 4096 }, () => { const dx = U() - 0.5, dz = U() - 0.5, dy = -0.2 - U() * 0.3, l = Math.sqrt(dx * dx + dy * dy + dz * dz); return [dx / l, dy / l, dz / l]; });
    for (const len of [8, 64]) res[`ray${len}Warm`] = round(time(20000, k => { const d = dirs[k & 4095]; S.ray(pts[k & 4095], d[0], d[1], d[2], len, out); }));
    for (const r of [0.3, 2, 8]) res[`contact${r}Warm`] = round(time(r === 8 ? 200 : 20000, k => S.contact(pts[k & 4095], r, out)));
    const step = (p, d) => ({ cell: p.cell, x: p.x + d[0], y: p.y + d[1], z: p.z + d[2] });
    res.sweepWalkerWarm = round(time(20000, k => { const p = pts[k & 4095]; S.sweep(p, step(p, [0.06, -0.05, 0.08]), 0.3, out); }));
    res.sweep2mWarm = round(time(5000, k => { const p = pts[k & 4095]; S.sweep(p, step(p, [1.2, -0.6, 1.4]), 0.3, out); }));
    // cold: each support lands in a tile not cached
    const cold = new TerrainSurface(RECIPE, SEED, STAMPS, { cachedTiles: 16 }), coldMs = [];
    for (let k = 0; k < 40; k++) { const p = point(-400 + k * 32.5, 0, -900 + (k % 7) * 64); const t0 = now(); cold.support(p, 1000, 1000, out); coldMs.push(now() - t0); }
    res.supportColdMs = { median: round(quantile(coldMs, 0.5), 2), p95: round(quantile(coldMs, 0.95), 2), max: round(Math.max(...coldMs), 2) };
    // direct: the corners evaluated alone, no tile
    const src = listSource(RECIPE, STAMPS);
    res.supportDirectUs = round(time(300, k => refSupport(src, pts[k & 4095])) / 1000, 1);
    // a 60 Hz tick: the walker (a 0.3 m sphere sweeping 0.1 m, a support, an 8 m camera ray) and 1,000 agents' supports
    res.ticks = [];
    for (const area of [64, 256, 1024]) {
        for (const cache of [16, 64, 256, 1024]) {
            const T = new TerrainSurface(RECIPE, SEED, STAMPS, { cachedTiles: cache });
            const agents = Array.from({ length: 1000 }, () => point(-area / 2 + U() * area, 0, -600 + U() * area));
            const walker = point(2, 0, -100);
            const tickMs = [], started = now();
            let ticks = 0;
            for (let tick = 0; tick < 70 && (tick < 3 || now() - started < 8000); tick++) {
                ticks++;
                const t0 = now();
                T.heightOn(walker.cell.x, walker.cell.z, walker.x, walker.z, out); walker.y = out.y + 0.35;
                T.sweep(walker, { cell: walker.cell, x: walker.x + 0.02, y: walker.y - 0.01, z: walker.z - 0.1 }, 0.3, out);
                T.support(walker, 0.5, 2, out);
                T.ray(walker, 0.3, -0.2, 0.93, 8, out);
                for (const a of agents) {
                    a.x = Math.min(L - 0.01, Math.max(0, a.x + (U() - 0.5) * 0.05)); a.z = Math.min(L - 0.01, Math.max(0, a.z + (U() - 0.5) * 0.05));
                    T.support(a, 1000, 1000, out);
                }
                walker.z -= 0.1;
                if (tick >= 2) tickMs.push(now() - t0);        // after the first ticks have filled the cache
            }
            res.ticks.push({ area, cache, ticks, medianMs: round(quantile(tickMs, 0.5), 3), p95Ms: round(quantile(tickMs, 0.95), 3), maxMs: round(Math.max(...tickMs), 2),
                tilesMadePerTick: round(T.work.tilesMade / ticks, 1) });
        }
    }
    return res;
}

// ----------------------------------------------------------------------------------------------------------------
// The drawn triangle against the queried one at the finest level (vertices rounded to f32, camera-relative)
// ----------------------------------------------------------------------------------------------------------------
function gap() {
    const S = new TerrainSurface(RECIPE, SEED, STAMPS, { cachedTiles: 64 }), rnd = mulberry32(0x6a9), U = () => rnd() / 4294967296, out = newHit();
    const T = new Float64Array(9), res = [];
    for (const D of [2, 50, 1000]) {
        let worst = 0;
        for (let k = 0; k < 20000; k++) {
            const p = point(-100 + U() * 200, 0, -600 + U() * 200);
            S.heightOn(p.cell.x, p.cell.z, p.x, p.z, out);
            const cam = { x: p.x + D * (U() - 0.5), y: out.y + 2 + U(), z: p.z + D * (U() - 0.5) };
            S.triangle(p.cell.x, p.cell.z, out.quad[0], out.quad[1], out.tri, T);
            // the vertex stage's positions: f32 offsets from the camera; the plane through them, evaluated at the point
            const v = []; for (let q = 0; q < 3; q++) v.push([Math.fround(T[q * 3] - cam.x), Math.fround(T[q * 3 + 1] - cam.y), Math.fround(T[q * 3 + 2] - cam.z)]);
            const px = p.x - cam.x, pz = p.z - cam.z;
            const e1 = [v[1][0] - v[0][0], v[1][1] - v[0][1], v[1][2] - v[0][2]], e2 = [v[2][0] - v[0][0], v[2][1] - v[0][1], v[2][2] - v[0][2]];
            const nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0];
            const drawn = v[0][1] - (nx * (px - v[0][0]) + nz * (pz - v[0][2])) / ny + cam.y;
            worst = Math.max(worst, Math.abs(drawn - out.y));
        }
        res.push({ cameraWithin: D, worstMetres: worst });
    }
    return res;
}

export function runWork(cfg = {}) {
    const t0 = now(), out = { spike: 'S13', host: g.navigator ? g.navigator.userAgent : 'unknown' };
    if (cfg.check !== false) out.check = check();
    if (!cfg.onlyCheck) out.cost = cost();
    if (cfg.check !== false) out.gap = gap();
    out.ms = Math.round(now() - t0);
    return out;
}
