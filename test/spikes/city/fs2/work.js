// FS2, stamps in the ground (docs/city-design.md §12): what a column's pads and lanes' beds cost the terrain's makeTile,
// level by level, and what they do to columnBounds. 0, 50, 200 and 800 pads a column, with and without 10 lanes; the
// pads on a jittered grid at village density (one per 20 m × 40 m), the lanes 300 m corridors at 8 m steps, half of
// them painted. Decides whether pads need a batched stamp kind (the cities study's CS4) at village density.
//
// Runs in a worker thread (run.mjs). Imports the library's dist/terrain.js: run `npm run build:lib` first.

import * as terrain from '../../../../dist/terrain.js';
import { keyedUnit } from '../lib/city.js';
import { HILLS_RECIPE, HILLS_SEED, hills, valley } from '../lib/fixtures.js';

const now = () => performance.now();
const ORIGIN = Object.freeze({ x: 0n, z: 0n });

/** The layout's stamps for one column: `pads` rect flattens and `lanes` corridor flattens (half painted), world frame. */
function layoutStamps(h, centre, pads, lanes, salt) {
    const out = [], side = Math.sqrt(pads * 800), cols = Math.max(1, Math.round(side / 20)), rows = Math.max(1, Math.ceil(pads / cols));
    const u = (k, i) => keyedUnit(salt, 0x66733201, k, i, 1, 0);
    for (let i = 0; i < pads; i++) {
        const a = i % cols, b = Math.floor(i / cols);
        const x = centre[0] - (cols * 20) / 2 + 20 * a + 10 + 4 * (u(1, i) - 0.5), z = centre[1] - (rows * 40) / 2 + 40 * b + 20 + 8 * (u(2, i) - 0.5);
        const c = 0.8 + 0.2 * u(3, i), s = Math.sqrt(1 - c * c);                  // a unit axis, |a|² = 1 up to rounding
        const y = 0.0625 * Math.floor(h(x, z) / 0.0625 + 0.5);
        out.push({ id: 2147483648 + i, priority: 1001, anchor: ORIGIN, shape: { kind: 'rect', x, z, half: [5.75, 4.75], axis: [c, s] }, falloff: 4, op: 'flatten', amount: y });
    }
    for (let j = 0; j < lanes; j++) {
        const pts = [], ang = (2 * Math.PI * j) / lanes, dx = Math.cos(ang), dz = Math.sin(ang);
        for (let k = 0; k <= 37; k++) {
            const x = centre[0] + (60 + 8 * k) * dx + 6 * (u(10 + j, k) - 0.5), z = centre[1] + (60 + 8 * k) * dz + 6 * (u(20 + j, k) - 0.5);
            pts.push({ x, z, y: h(x, z) });
        }
        const id = 2147483648 + 134217728 + 2 * j;
        out.push({ id, priority: 1000, anchor: ORIGIN, shape: { kind: 'corridor', points: pts, width: 4 }, falloff: 3, op: 'flatten', amount: 0 });
        if (j % 2 === 0) out.push({ id: id + 1, priority: 1000, anchor: ORIGIN, shape: { kind: 'corridor', points: pts, width: 4 }, falloff: 1, op: 'paint', amount: 1 });
    }
    return out;
}

/** The tiles of each level that meet a square (world metres) of one column, up to `cap` of them, spread evenly. */
function tilesOver(recipe, column, square, cap) {
    const L = recipe.cellSize, out = [];
    for (let level = 0; level <= recipe.finestLevel; level++) {
        const n = 1 << level, T = L / n, ox = Number(column.x) * L, oz = Number(column.z) * L, list = [];
        const i0 = Math.max(0, Math.floor((square[0] - ox) / T)), i1 = Math.min(n - 1, Math.floor((square[1] - ox) / T));
        const j0 = Math.max(0, Math.floor((square[2] - oz) / T)), j1 = Math.min(n - 1, Math.floor((square[3] - oz) / T));
        for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) list.push({ column, level, i, j });
        const step = Math.max(1, list.length / cap);
        for (let k = 0; k < list.length && out.filter(t => t.level === level).length < cap; k = Math.floor(k + step)) out.push(list[Math.floor(k)]);
    }
    return out;
}

function measure(fx, column, centre, area, cap) {
    const R = fx.ground.recipe, seed = fx.ground.seed, L = R.cellSize, game = fx.ground.stamps;
    const src0 = () => game;
    const h = (x, z) => terrain.sampleHeight(R, seed, src0, column, x - Number(column.x) * L, z - Number(column.z) * L);
    const rows = [];
    {   // warm: every tile of the busiest configuration once, so the first measured row is not the JIT's
        const all = [...game, ...layoutStamps(h, centre, 800, 10, 1)], src = () => all;
        const half = Math.min(Math.sqrt(800 * 800) / 2 + 360, area);
        for (const t of tilesOver(R, column, [centre[0] - half, centre[0] + half, centre[1] - half, centre[1] + half], cap)) terrain.makeTile(R, seed, src, t);
    }
    for (const lanes of [0, 10]) {
        for (const pads of [0, 50, 200, 800]) {
            const mine = layoutStamps(h, centre, pads, lanes, 0x5eed + pads + lanes);
            const all = [...game, ...mine], src = () => all;
            const half = Math.sqrt(Math.max(pads, 50) * 800) / 2 + 360;                  // the pads' square and the lanes' reach
            const square = [centre[0] - Math.min(half, area), centre[0] + Math.min(half, area), centre[1] - Math.min(half, area), centre[1] + Math.min(half, area)];
            const tiles = tilesOver(R, column, square, cap);
            for (const t of tiles.slice(0, 3)) terrain.makeTile(R, seed, src, t);      // warm
            const perLevel = new Map();
            for (const t of tiles) {
                const t0 = now();
                terrain.makeTile(R, seed, src, t);
                const ms = now() - t0;
                const e = perLevel.get(t.level) || { n: 0, sum: 0, max: 0 };
                e.n++; e.sum += ms; e.max = Math.max(e.max, ms);
                perLevel.set(t.level, e);
            }
            const tb = now(), b = terrain.columnBounds(R, src, column), bMs = now() - tb;
            const b0 = terrain.columnBounds(R, src0, column);
            rows.push({ pads, lanes, stamps: all.length, bounds: b, boundsGame: b0, boundsMs: bMs,
                levels: [...perLevel.entries()].sort((p, q) => p[0] - q[0]).map(([level, e]) => ({ level, tiles: e.n, mean: e.sum / e.n, max: e.max })) });
        }
    }
    return rows;
}

export async function runFS2({ nekobin, cap = 24 }) {
    const result = { started: new Date().toISOString(), node: process.version, grounds: [] };
    const t0 = now();
    // the hills: column (−1, −4), which the winding road crosses, the village at its middle
    const fh = hills(terrain);
    result.grounds.push({ name: 'hills', L: fh.L, K: HILLS_RECIPE.finestLevel, seed: HILLS_SEED, rows: measure(fh, { x: -1n, z: -4n }, [-512, -3584], 500, cap) });
    // the valley: its one column, the village at the third stop
    const fv = await valley(nekobin);
    const s = fv.sites[0].s, pc = fv.roads[0].pieces[0], i = Math.round((s - pc.from) / pc.step);
    const centre = [pc.points[3 * i] - 120, pc.points[3 * i + 2]];
    result.grounds.push({ name: 'valley', L: fv.L, K: fv.ground.recipe.finestLevel, rows: measure(fv, { x: 0n, z: 0n }, centre, 1000, cap) });
    result.ms = now() - t0;
    return result;
}
