// null-graph/terrain, E2 (docs/terrain-design.md §7, §9): EH6, the surface query on S against references that never read
// TerrainSurface; EH11, every cap and budget refused by name, the work counters at the caps, and S13's costs kept as a
// budget. Every check here was seen failing first (the design's Results, E2).
//
//   npm run test:terrain

import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../dist/terrain.js';
import { C, P62, RECIPE, SEED, STAMPS, source } from './fixtures/terrain-fixtures.mjs';
import * as R from './fixtures/terrain-surface-ref.mjs';

// a knife-edge ridge one sample wide, 3 m high, for tunnelling (as S13's)
const RIDGE = { id: 30, priority: 9, anchor: C.A, shape: { kind: 'rect', x: 600, z: 600, half: [0.25, 40], axis: [1, 0] }, falloff: 0, op: 'raise', amount: 3 };
const SRC = source(RECIPE, [...STAMPS, RIDGE]);
const ref = R.reference(T, RECIPE, SEED, SRC);
const { L, s } = ref;
let seed = 0x5eed;
const U = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
/** A query point at world metres (X, Y, Z), its column row shifted by `row`: cells from the floors, local metres in [0, L). */
const point = (X, Y, Z, row = 0n) => {
    const cx = Math.floor(X / L), cy = Math.floor(Y / L), cz = Math.floor(Z / L);
    return { cell: { x: BigInt(cx), y: BigInt(cy), z: BigInt(cz) + row }, x: X - cx * L, y: Y - cy * L, z: Z - cz * L };
};
/** S's absolute height at world (X, Z) of row 0. */
const ground = (X, Z) => { const p = point(X, 0, Z); return ref.heightAt(p.cell.x, p.cell.z, 0n, p.x, p.z); };
const same = (a, b) => Object.is(a, b);

// ---------------------------------------------------------------------------------------------------------------
test('EH6: support, ray, contact and sweep agree with the references; no tunnelling; touching counts; far frames hold', () => {
    const S = new T.TerrainSurface(RECIPE, SEED, SRC, { cachedTiles: 4096, maxNewTiles: Infinity }), out = T.surfaceHit();
    const res = {};
    // 1. support: S's height bit for bit against corners from the point function (stored as f32), the same fixed-order
    //    formula; on quad edges, vertices, the diagonal, tile and column borders; in columns near 0 and at -2^62
    {
        let n = 0;
        for (let k = 0; k < 3000; k++) {
            let X = -1024 + U() * 3072, Z = -1024 + U() * 2048;
            const kind = k % 6, row = k % 7 === 0 ? -P62 : 0n;
            if (kind === 1) X = Math.floor(X / s) * s;
            if (kind === 2) { X = Math.floor(X / s) * s; Z = Math.floor(Z / s) * s; }
            if (kind === 3) X = Math.floor(X / 32) * 32;
            if (kind === 4) { X = Math.floor(X / 1024) * 1024; Z = Math.floor(Z / 1024) * 1024 + U() * 2; }
            if (kind === 5) { const qa = Math.floor(X / s), qb = Math.floor(Z / s), t = U(); X = (qa + t) * s; Z = (qb + 1 - t) * s; }
            const p = point(X, 500 + U(), Z, row), column = { x: p.cell.x, z: p.cell.z };
            S.support(p, 1000, 1000, out);
            const qa = Math.floor(p.x / s), qb = Math.floor(p.z / s), u = p.x / s - qa, v = p.z / s - qb;
            const f = (a, b) => { const h = Math.fround(T.sampleHeight(RECIPE, SEED, SRC, column, a * s, b * s)); return h === 0 ? 0 : h; };
            const h00 = f(qa, qb), h10 = f(qa + 1, qb), h01 = f(qa, qb + 1), h11 = f(qa + 1, qb + 1);
            const want = u + v <= 1 ? h00 + (h10 - h00) * u + (h01 - h00) * v : h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v);
            assert.ok(out.hit && same(out.y, want), `support at (${p.cell.x}, ${p.cell.z}) (${p.x}, ${p.z}): ${out.y}, the reference ${want}`);
            assert.ok(same(out.distance, p.y - out.y) && same(out.x, p.x) && same(out.z, p.z) && out.source === T.GROUND_SOURCE && !out.recovery);
            assert.ok(Math.abs(out.nx * out.nx + out.ny * out.ny + out.nz * out.nz - 1) < 1e-12 && out.ny > 0, 'a unit normal, up');
            // the material: the dominant one at the triangle's vertex of largest barycentric weight, ties in vertex order
            const w = u + v <= 1 ? [[1 - u - v, 0, 0], [u, 1, 0], [v, 0, 1]] : [[1 - v, 1, 0], [1 - u, 0, 1], [u + v - 1, 1, 1]];
            const [, da, db] = w.reduce((m, c) => (c[0] > m[0] ? c : m));
            assert.equal(out.material, ref.dominant(p.cell.x, p.cell.z, qa + da, qb + db), `material at (${p.x}, ${p.z})`);
            n++;
        }
        res.support = n;
    }
    // 2. ray: random, grazing, steep, vertical, horizontal, up to 64 m, a third across a column border: brute force over
    //    every triangle in a box 2 m wider, the same t, point and normal bit for bit; a dense walk finds no earlier crossing
    {
        let rays = 0, hits = 0;
        for (let k = 0; k < 1200; k++) {
            const kind = k % 5, X = (k % 3 === 0 ? 1024 - 20 + U() * 40 : -200 + U() * 400), Z = -300 + U() * 800;
            const o = point(X, ground(X, Z) + 0.2 + U() * 20, Z);
            let dx = U() * 2 - 1, dz = U() * 2 - 1, dy;
            if (kind === 0) dy = -U(); else if (kind === 1) dy = -0.01 - U() * 0.05; else if (kind === 2) { dx *= 0.05; dz *= 0.05; dy = -1; }
            else if (kind === 3) { dx = 0; dz = 0; dy = -1; } else dy = 0;
            const l = Math.sqrt(dx * dx + dy * dy + dz * dz); dx /= l; dy /= l; dz /= l;
            const len = 1 + U() * 63;
            S.ray(o, dx, dy, dz, len, out);
            let best = Infinity, at = null, bn = null;
            const ex = o.x + dx * len, ez = o.z + dz * len;
            for (const [qa, qb, kk, Tr] of ref.trianglesIn(o.cell.x, o.cell.z, o.cell.y, Math.min(o.x, ex) - 2, Math.max(o.x, ex) + 2, Math.min(o.z, ez) - 2, Math.max(o.z, ez) + 2)) {
                const t = R.rayTriangle(o.x, o.y, o.z, dx, dy, dz, Tr);
                if (t <= len && (t < best || (t === best && R.less(qa, qb, kk, at)))) { best = t; at = [qa, qb, kk]; bn = R.triangleNormal(Tr); }
            }
            rays++;
            if (best === Infinity) { assert.ok(!out.hit, `ray ${k}: a hit at ${out.distance} where brute force has none`); continue; }
            hits++;
            assert.ok(out.hit && same(out.distance, best), `ray ${k}: t ${out.hit ? out.distance : 'miss'}, brute force ${best}`);
            assert.ok(same(out.x, o.x + dx * best) && same(out.y, o.y + dy * best) && same(out.z, o.z + dz * best), `ray ${k}: the point`);
            assert.ok(same(out.nx, bn[0]) && same(out.ny, bn[1]) && same(out.nz, bn[2]), `ray ${k}: the normal`);
            for (let t = 0; t < best - 1e-9; t += s / 8) {
                assert.ok(o.y + dy * t > ref.heightAt(o.cell.x, o.cell.z, o.cell.y, o.x + dx * t, o.z + dz * t) - 1e-9, `ray ${k}: below S at t = ${t}, before its hit at ${best}`);
            }
        }
        assert.ok(hits > 300, `only ${hits} of ${rays} rays hit`);
        res.ray = [rays, hits];
    }
    // 3. contact: clear, touching, penetrating, below ground; radii 0.3 to 8 m; brute force over a box 2 m wider (the
    //    deepest, touching within 1 µm at depth 0, ties canonical); a centre below S takes the labelled vertical recovery
    {
        let spheres = 0, recoveries = 0, hits = 0;
        const q = new Float64Array(3);
        for (let k = 0; k < 1200; k++) {
            const r = [0.3, 1, 4, 8][k % 4], X = (k % 3 === 0 ? -6 + U() * 12 : -200 + U() * 400), Z = -300 + U() * 800;
            const c = point(X, ground(X, Z) + (U() * 2.4 - 0.4) * r, Z), h = ref.heightAt(c.cell.x, c.cell.z, c.cell.y, c.x, c.z);
            S.contact(c, r, out);
            spheres++;
            if (c.y < h) {
                recoveries++;
                assert.ok(out.hit && out.recovery && same(out.distance, h + r - c.y) && out.ny === 1 && same(out.y, h), `contact ${k}: recovery`);
                continue;
            }
            let best = -Infinity, at = null, want = null;
            for (const [qa, qb, kk, Tr] of ref.trianglesIn(c.cell.x, c.cell.z, c.cell.y, c.x - r - 2, c.x + r + 2, c.z - r - 2, c.z + r + 2)) {
                R.closestOnTriangle(c.x, c.y, c.z, Tr, q);
                const ddx = c.x - q[0], ddy = c.y - q[1], ddz = c.z - q[2], d = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz), depth = r - d;
                if (depth >= -1e-6 && (depth > best || (depth === best && R.less(qa, qb, kk, at)))) {
                    best = depth; at = [qa, qb, kk];
                    want = { x: q[0], y: q[1], z: q[2], n: d > 0 ? [ddx / d, ddy / d, ddz / d] : R.triangleNormal(Tr) };
                }
            }
            if (!want) { assert.ok(!out.hit, `contact ${k}: a hit where brute force has none`); continue; }
            hits++;
            assert.ok(out.hit && !out.recovery && same(out.distance, best > 0 ? best : 0), `contact ${k}: depth ${out.distance}, brute force ${best}`);
            assert.ok(same(out.x, want.x) && same(out.y, want.y) && same(out.z, want.z) && same(out.nx, want.n[0]) && same(out.ny, want.n[1]) && same(out.nz, want.n[2]), `contact ${k}: point or normal`);
        }
        assert.ok(recoveries > 50 && hits > 300, `recoveries ${recoveries}, hits ${hits}`);
        res.contact = [spheres, hits, recoveries];
    }
    // 4. touching: a sphere placed r along a face's normal reads as contact at depth 0, also when rounding leaves it just
    //    clear (S13: 227 of 500 read as clear without the 1 µm tolerance). In a concave spot it also cuts a neighbouring
    //    triangle: geometry, not touching, so those are left to part 3
    {
        let n = 0, clear = 0, concave = 0;
        const q = new Float64Array(3);
        for (let k = 0; k < 600; k++) {
            const r = [0.3, 1][k % 2], X = -200 + U() * 400, Z = -300 + U() * 800;
            S.support(point(X, 500, Z), 1000, 1000, out);                    // cell y 0: out.y is absolute
            const c = point(X + out.nx * r, out.y + out.ny * r, Z + out.nz * r);
            let least = Infinity;
            for (const [, , , Tr] of ref.trianglesIn(c.cell.x, c.cell.z, c.cell.y, c.x - r - 2, c.x + r + 2, c.z - r - 2, c.z + r + 2)) {
                R.closestOnTriangle(c.x, c.y, c.z, Tr, q);
                least = Math.min(least, Math.sqrt((c.x - q[0]) ** 2 + (c.y - q[1]) ** 2 + (c.z - q[2]) ** 2));
            }
            if (least < r - 1e-9) { concave++; continue; }
            S.contact(c, r, out);
            assert.ok(out.hit && !out.recovery && out.distance <= 1e-9, `touching sphere ${k}: hit ${out.hit}, depth ${out.distance}, its gap ${least - r}`);
            if (least > r) clear++;
            n++;
        }
        assert.ok(n > 150 && clear > 0, `${n} touching spheres, ${clear} of them clear by rounding`);
        res.touching = [n, clear, concave];
    }
    // 5. sweep: the same continuous test over a box 2 m wider; dense sampling (the first touching step brackets t); the
    //    ridge crossed fast (no tunnelling); some starts overlapped (0); some paths across a column border
    {
        let sweeps = 0, hits = 0, ridge = 0, ridgeHits = 0, overlapped = 0;
        const q = new Float64Array(3);
        for (let k = 0; k < 1200; k++) {
            const r = [0.3, 1][k % 2], kind = k % 3;
            let X, Z, vx, vy, vz;
            if (kind === 0) { X = 600 - 3 + U() * 0.5; Z = 600 - 30 + U() * 60; vx = 6; vz = U() - 0.5; vy = 0; }
            else { X = (k % 4 === 1 ? 1024 - 4 + U() * 8 : -200 + U() * 400); Z = -300 + U() * 800; vx = (U() - 0.5) * 8; vz = (U() - 0.5) * 8; vy = -U() * 3; }
            const Y = ground(X, Z) + r + (kind === 0 ? 0.5 : U() * 1.5) - (k % 17 === 0 ? r * 0.5 : 0);
            const a = point(X, Y, Z), b = point(X + vx, Y + vy, Z + vz);
            S.sweep(a, b, r, out);
            const wx = (Number(b.cell.x - a.cell.x) * L + b.x) - a.x, wy = (Number(b.cell.y - a.cell.y) * L + b.y) - a.y, wz = (Number(b.cell.z - a.cell.z) * L + b.z) - a.z;
            let best = Infinity;
            const tris = [];
            for (const [, , , Tr] of ref.trianglesIn(a.cell.x, a.cell.z, a.cell.y, Math.min(a.x, a.x + wx) - r - 2, Math.max(a.x, a.x + wx) + r + 2, Math.min(a.z, a.z + wz) - r - 2, Math.max(a.z, a.z + wz) + r + 2)) {
                tris.push(Float64Array.from(Tr));
                const t = R.sweepSphereTriangle(a.x, a.y, a.z, wx, wy, wz, r, Tr, best);
                if (t < best) best = t;
            }
            sweeps++;
            assert.ok(same(out.hit ? out.distance : Infinity, best), `sweep ${k}: ${out.hit ? out.distance : 'miss'}, the wider box ${best}`);
            if (out.hit) hits++;
            if (out.hit && out.distance === 0) overlapped++;
            if (kind === 0) { ridge++; if (out.hit) ridgeHits++; }
            // dense: the first step (a 64th of the radius at most) at which the sphere touches brackets t
            const len = Math.sqrt(wx * wx + wy * wy + wz * wz), steps = Math.ceil(len / (Math.min(r, 0.5) / 32));
            let first = Infinity, before = Infinity;
            for (let n = 0; n <= steps && first === Infinity; n++) {
                const t = n / steps, px = a.x + wx * t, py = a.y + wy * t, pz = a.z + wz * t;
                for (const Tr of tris) {
                    R.closestOnTriangle(px, py, pz, Tr, q);
                    if ((px - q[0]) ** 2 + (py - q[1]) ** 2 + (pz - q[2]) ** 2 <= r * r) { first = t; before = n === 0 ? 0 : (n - 1) / steps; break; }
                }
            }
            if (first !== Infinity) assert.ok(out.hit && out.distance <= first + 1e-9 && out.distance >= before - 1e-9, `sweep ${k}: t ${out.distance} outside the dense bracket [${before}, ${first}]`);
        }
        assert.equal(ridgeHits, ridge, `${ridge - ridgeHits} of ${ridge} sweeps tunnelled through the ridge`);
        assert.ok(overlapped > 10 && hits > 400, `overlapped ${overlapped}, hits ${hits}`);
        res.sweep = [sweeps, hits, overlapped, ridge];
    }
    // 6. far frames: from a cell 2^40 above the ground, heights convert exactly (I8), and support reaches down; a ray
    //    of 512 m reaches nothing; solid is the signed height difference
    {
        let n = 0;
        for (let k = 0; k < 200; k++) {
            const X = -200 + U() * 400, Z = -300 + U() * 800, p0 = point(X, 0, Z), far = { ...p0, cell: { ...p0.cell, y: 1n << 40n }, y: 512 };
            const down = 2 ** 50 + 1e6;
            S.support(far, 0, down, out);
            const want = ref.heightAt(far.cell.x, far.cell.z, far.cell.y, far.x, far.z);
            assert.ok(out.hit && same(out.y, want) && same(out.distance, far.y - want), `support from 2^40 at ${k}: ${out.y}, the reference ${want}`);
            assert.ok(same(S.solid(far), far.y - want) && S.solid(far) > 0);
            assert.equal(S.ray(far, 0, -1, 0, 512, out).hit, false);
            n++;
        }
        res.frames = n;
    }
    console.log(`        EH6: ${res.support} supports; rays ${res.ray[0]} (${res.ray[1]} hits); contacts ${res.contact[0]} (${res.contact[1]} hits, ${res.contact[2]} recoveries); ${res.touching[0]} touching (${res.touching[1]} just clear by rounding; ${res.touching[2]} concave, left to contact's check); sweeps ${res.sweep[0]} (${res.sweep[1]} hits, ${res.sweep[2]} overlapped, ${res.sweep[3]} across the ridge); ${res.frames} from 2^40`);
});

// ---------------------------------------------------------------------------------------------------------------
test('EH11: every cap and budget is refused by name; the work at the caps stays within §7.2\'s bounds; S13\'s costs as a budget', () => {
    const S = new T.TerrainSurface(RECIPE, SEED, SRC, { maxNewTiles: Infinity }), out = T.surfaceHit();
    const X0 = 100.25, Z0 = 200.5, H0 = ground(X0, Z0), above = point(X0, H0 + 2, Z0);
    // the caps (§7.2, §10)
    assert.throws(() => S.ray(above, 0, -1, 0, 512.5, out), /TerrainSurface\.ray: length 512\.5 m is above 512 m\./);
    assert.throws(() => S.ray(above, 0, -1, 0, -1, out), /TerrainSurface\.ray: length -1 m is not a finite number ≥ 0/);
    assert.throws(() => S.ray(above, 0.6, -0.6, 0, 8, out), /the direction \(0\.6, -0\.6, 0\) is not a unit vector within 2\^-20/);
    assert.throws(() => S.contact(above, 8.5, out), /TerrainSurface\.contact: radius 8\.5 m is not in \(0, 8\]/);
    assert.throws(() => S.contact(above, 0, out), /radius 0 m is not in \(0, 8\]/);
    assert.throws(() => S.sweep(above, point(X0, H0 + 2, Z0 + 64.5), 0.3, out), /TerrainSurface\.sweep: the path, 64\.5 m, is above 64 m\./);
    assert.throws(() => S.sweep(above, { ...above, cell: { ...above.cell, x: above.cell.x + 5n } }, 0.3, out), /the path crosses more cells than 64 m can/);
    assert.throws(() => S.support(above, -1, 10, out), /TerrainSurface\.support: up -1 is not a finite number ≥ 0/);
    assert.throws(() => S.support(above, 1, NaN, out), /down NaN is not a finite number ≥ 0/);
    assert.throws(() => S.support({ ...above, x: 1024 }, 1, 1, out), /TerrainSurface\.support: p\.x 1024 is not in \[0, 1024\); normalize the point into its cell/);
    assert.throws(() => S.solid({ ...above, cell: { x: 0, y: 0n, z: 0n } }), /TerrainSurface\.solid: p\.cell is not three bigint axes/);
    assert.throws(() => new T.TerrainSurface(RECIPE, SEED, SRC, { cachedTiles: 0 }), /cachedTiles 0 is not an integer from 1 to 65536/);
    assert.throws(() => new T.TerrainSurface(RECIPE, SEED, SRC, { maxNewTiles: -1 }), /maxNewTiles -1 is not an integer ≥ 0, or Infinity/);
    // zero-length: a ray misses and overwrites everything; a sweep is a contact at fraction 0
    S.support(above, 10, 10, out);
    assert.equal(S.ray(above, 0, -1, 0, 0, out).hit, false);
    assert.ok(out.distance === Infinity && out.source === T.GROUND_SOURCE && out.material === 0 && out.x === 0 && out.ny === 0, 'a miss overwrites everything');
    const low = point(X0, H0 + 0.1, Z0);
    S.sweep(low, low, 0.3, out);
    assert.ok(out.hit && out.distance === 0, 'a zero-length sweep at an overlap is a contact at 0');
    // the budget (§7.3): refused by name, before any tile is made; the provider's tiles and prewarm's are free
    const cold = new T.TerrainSurface(RECIPE, SEED, SRC, { maxNewTiles: 0 });
    assert.throws(() => cold.support(above, 10, 10, out), /TerrainSurface\.support: it needs a tile not made yet beyond maxNewTiles \(0\)/);
    const XC = 1024 - 0.1, ZC = 1024 - 0.1, atCorner = point(XC, ground(XC, ZC) + 1, ZC);
    const one = new T.TerrainSurface(RECIPE, SEED, SRC, { maxNewTiles: 1 });
    assert.throws(() => one.contact(atCorner, 4, out), /TerrainSurface\.contact: it needs 4 tiles not made yet, above maxNewTiles \(1\)/);
    assert.equal(one.stats.tilesMade, 0, 'refused before any tile was made');
    assert.equal(cold.prewarm(atCorner, 8), 4, 'prewarm makes the four tiles at a column corner');
    cold.contact(atCorner, 4, out);
    assert.equal(cold.stats.tilesMade, 4, 'then the contact needs none');
    const given = new Map();
    const provided = new T.TerrainSurface(RECIPE, SEED, SRC, { maxNewTiles: 0, tiles: key => { const t = T.makeTile(RECIPE, SEED, SRC, key); given.set(`${key.column.x},${key.column.z},${key.i},${key.j}`, t); return t; } });
    provided.contact(atCorner, 4, out);
    assert.ok(provided.stats.tilesMade === 0 && provided.stats.tilesProvided === 4 && given.size === 4, 'the provider\'s four tiles, none made');
    assert.throws(() => new T.TerrainSurface(RECIPE, SEED, SRC, { cachedTiles: 4 }).prewarm(above, 100), /TerrainSurface\.prewarm: a square of half-side 100 m needs 49 tiles, above cachedTiles \(4\)/);
    // the work at the caps: quads read and triangles tested within §7.2's bounds
    const work = f => { const q0 = S.stats.quads, t0 = S.stats.triangles; f(); return [S.stats.quads - q0, S.stats.triangles - t0]; };
    const d = Math.SQRT1_2 * 0.6, dd = Math.sqrt(1 - 2 * d * d);
    let [q, t] = work(() => S.ray(point(X0, H0 + 300, Z0), d, -dd, d, 512, out));
    assert.ok(q <= 2 * Math.ceil(512 / s) + 2 && t <= 2 * q, `a 512 m ray read ${q} quads and tested ${t} triangles`);
    [q, t] = work(() => S.contact(point(X0, H0 + 7, Z0), 8, out));
    assert.ok(q <= (Math.ceil(16 / s) + 2) ** 2 + 1 && t <= 2 * q, `an 8 m contact read ${q} quads and tested ${t} triangles`);
    [q, t] = work(() => S.sweep(point(X0, H0 + 9, Z0), point(X0 + 38, H0 + 9, Z0 + 50), 8, out));
    assert.ok(q <= (Math.ceil((38 + 16) / s) + 2) * (Math.ceil((50 + 16) / s) + 2) && t <= 2 * q, `a 63 m sweep read ${q} quads and tested ${t} triangles`);
    // S13's costs, warm, kept as a budget with ten times their margin (S13 under Node: 0.34 µs, 4.0 µs, 7.4 µs, 3.3 µs, ~1 ms)
    const time = (n, f) => { for (let k = 0; k < Math.min(200, n); k++) f(k); const t0 = process.hrtime.bigint(); for (let k = 0; k < n; k++) f(k); return Number(process.hrtime.bigint() - t0) / 1000 / n; };
    const walkers = Array.from({ length: 64 }, (_, k) => point(100 + k * 0.125, ground(100 + k * 0.125, Z0) + 0.31, Z0));
    const steps = walkers.map(a => point(100 + 0.1 + (a.x - 100), 0, Z0)).map((b, k) => ({ ...b, cell: walkers[k].cell, y: walkers[k].y }));
    const us = {
        support: time(20000, k => S.support(walkers[k % 64], 2, 2, out)),
        contact: time(5000, k => S.contact(walkers[k % 64], 0.3, out)),
        sweep: time(5000, k => S.sweep(walkers[k % 64], steps[k % 64], 0.3, out)),
        ray: time(5000, k => S.ray(point(100 + (k % 64) * 0.125, ground(100, Z0) + 2, Z0), 0.6, -0.8, 0, 8, out)),
    };
    const agents = Array.from({ length: 1000 }, () => point(100 + U() * 64, 300, 200 + U() * 64));
    for (const a of agents) S.support(a, 1000, 1000, out);                        // warm the agents' area
    const tick = time(20, () => { for (const a of agents) S.support(a, 1000, 1000, out); S.sweep(walkers[0], steps[0], 0.3, out); });
    console.log(`        EH11: warm µs a call: support ${us.support.toFixed(2)}, contact ${us.contact.toFixed(2)}, sweep ${us.sweep.toFixed(2)}, 8 m ray ${us.ray.toFixed(2)}; 1,000 agents' supports and the walker's sweep ${(tick / 1000).toFixed(2)} ms`);
    assert.ok(us.support < 3.4 && us.contact < 40 && us.sweep < 74 && us.ray < 33 && tick < 10000, JSON.stringify(us));
});
