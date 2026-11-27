// S11's pictures (Node): shaded reliefs of the portfolio's ground and of the candidate recipes over the same ground,
// for Q6 (the noise's look) and Q3 (the detail at 0.5 m). Heights come from the finest tiles exactly as E1 would make
// them; the portfolio's from its exact port (its mesh is the portfolio's bit for bit, S10).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeTile, listSource } from '../lib/terrain.js';
import * as PX from '../lib/portfolio-exact.js';
import { relief, encodePNG } from '../lib/png.js';
import { recipe, lineStamps, SEED } from './recipes.js';

/** Heights on a grid at one level's spacing, read from that level's tiles (their own samples, no halo). */
function fromTiles(r, stamps, x0, z0, nx, nz, level) {
    const L = r.cellSize, N = r.tileQuads, T = L / (1 << level), s = T / N, count = N + 3, src = listSource(r, stamps);
    const out = new Float32Array(nx * nz), cache = new Map();
    for (let pz = 0; pz < nz; pz++) {
        const z = z0 + pz * s, cz = Math.floor(z / L), lz = z - cz * L, j = Math.floor(lz / T), b = Math.round((lz - j * T) / s) + 1;
        for (let px = 0; px < nx; px++) {
            const x = x0 + px * s, cx = Math.floor(x / L), lx = x - cx * L, i = Math.floor(lx / T), a = Math.round((lx - i * T) / s) + 1;
            const key = `${cx},${cz},${i},${j}`;
            let t = cache.get(key);
            if (!t) {
                const column = { x: BigInt(cx), z: BigInt(cz) };
                t = makeTile(r, SEED, src(column), { column, level, i, j }).heights;
                cache.set(key, t);
                if (cache.size > 4096) cache.delete(cache.keys().next().value);
            }
            out[pz * nx + px] = t[b * count + a];
        }
    }
    return out;
}

function fromFunction(fn, x0, z0, nx, nz, s) {
    const out = new Float32Array(nx * nz);
    for (let pz = 0; pz < nz; pz++) for (let px = 0; px < nx; px++) out[pz * nx + px] = fn(x0 + px * s, z0 + pz * s);
    return out;
}

/** Bilinear upsampling by an integer factor (a close-up of a 0.5 m grid). */
function upsample(h, nx, nz, f) {
    const mx = (nx - 1) * f, mz = (nz - 1) * f, out = new Float32Array(mx * mz);
    for (let z = 0; z < mz; z++) {
        const gz = Math.floor(z / f), tz = (z % f) / f;
        for (let x = 0; x < mx; x++) {
            const gx = Math.floor(x / f), tx = (x % f) / f;
            const a = h[gz * nx + gx], b = h[gz * nx + gx + 1], c = h[(gz + 1) * nx + gx], d = h[(gz + 1) * nx + gx + 1];
            out[z * mx + x] = (a + (b - a) * tx) + ((c + (d - c) * tx) - (a + (b - a) * tx)) * tz;
        }
    }
    return { h: out, nx: mx, nz: mz };
}

function save(dir, name, h, nx, nz, spacing, opts) {
    const { rgb, lo, hi } = relief(h, nx, nz, spacing, opts);
    writeFileSync(join(dir, `${name}.png`), encodePNG(nx, nz, rgb));
    let mn = Infinity, mx = -Infinity;
    for (const v of h) { if (v < mn) mn = v; if (v > mx) mx = v; }
    return { name: `${name}.png`, width: nx, height: nz, spacing, min: Math.round(mn * 100) / 100, max: Math.round(mx * 100) / 100, lo, hi };
}

export function pictures(dir) {
    mkdirSync(dir, { recursive: true });
    const out = [], t0 = Date.now();
    const C = { N: 64, K: 5 };
    const aligned = recipe(C, { materials: false }), shifted = recipe(C, { shifted: true, materials: false }), stamps = lineStamps();
    const portfolio = (x, z) => PX.height(x, z);

    // 1. The valley: one 1,024 m cell around the line, at the finest spacing (0.5 m), contours every 5 m
    const v = { x0: -512, z0: -1024, n: 2048, s: 0.5, opts: { lo: -10, hi: 90, contour: 5 } };
    out.push(save(dir, '1-valley-portfolio', fromFunction(portfolio, v.x0, v.z0, v.n, v.n, v.s), v.n, v.n, v.s, v.opts));
    out.push(save(dir, '1-valley-candidate-aligned', fromTiles(aligned, stamps, v.x0, v.z0, v.n, v.n, 5), v.n, v.n, v.s, v.opts));
    out.push(save(dir, '1-valley-candidate-shifted', fromTiles(shifted, stamps, v.x0, v.z0, v.n, v.n, 5), v.n, v.n, v.s, v.opts));

    // 2. A close-up by the hero's hill and the formation: 128 m from 0.5 m samples, drawn at 0.125 m, contours every 1 m
    const c = { x0: -20, z0: -82, n: 257, s: 0.5, opts: { lo: -4, hi: 16, contour: 1 } };
    for (const [name, h] of [['portfolio', fromFunction(portfolio, c.x0, c.z0, c.n, c.n, c.s)],
        ['candidate-shifted', fromTiles(shifted, stamps, c.x0, c.z0, c.n, c.n, 5)]]) {
        const u = upsample(h, c.n, c.n, 4);
        out.push(save(dir, `2-closeup-${name}`, u.h, u.nx, u.nz, c.s / 4, c.opts));
    }

    // 3. The overview: 4 km × 4 km at level 3's 2 m, contours every 10 m
    const o = { x0: -2048, z0: -3584, n: 2048, s: 2, opts: { lo: -10, hi: 110, contour: 10 } };
    out.push(save(dir, '3-overview-portfolio', fromFunction(portfolio, o.x0, o.z0, o.n, o.n, o.s), o.n, o.n, o.s, o.opts));
    out.push(save(dir, '3-overview-candidate-shifted', fromTiles(shifted, stamps, o.x0, o.z0, o.n, o.n, 3), o.n, o.n, o.s, o.opts));

    // 4. Noise alone, for the lattice's grid (Q6): the portfolio's wall noise (lacunarity 2.03, offsets) against one
    //    candidate layer of the same scale (λ 256 m, 3 octaves), aligned and shifted. 1 km at 1 m, contours every 2 m
    const n = { x0: -512, z0: -1024, n: 1024, s: 1, opts: { lo: -16, hi: 16, contour: 2 } };
    const one = sh => ({ ...recipe(C, { materials: false }), base: 0, layers: [{ kind: 'value', lattice: 256, octaves: 3, amplitude: 9, gain: 0.5, salt: 0x5110b001, shift: sh }] });
    out.push(save(dir, '4-noise-portfolio', fromFunction((x, z) => 30 * PX.fbm(x * 0.0035 + 3.7, z * 0.0035 + 1.9, 3) - 13, n.x0, n.z0, n.n, n.n, n.s), n.n, n.n, n.s, n.opts));
    out.push(save(dir, '4-noise-candidate-aligned', fromTiles(one(false), [], n.x0, n.z0, n.n, n.n, 4), n.n, n.n, n.s, n.opts));
    out.push(save(dir, '4-noise-candidate-shifted', fromTiles(one(true), [], n.x0, n.z0, n.n, n.n, 4), n.n, n.n, n.s, n.opts));
    return { images: out, ms: Date.now() - t0 };
}
