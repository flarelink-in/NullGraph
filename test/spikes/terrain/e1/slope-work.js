// E1's measurement of the slope's cost at coarse levels (docs/terrain-design.md §6.5, schema gate "The slope"), run in
// one worker. Format version 1 takes a sample's slope at the finest spacing whatever the tile's level, so that
// materials do not change across a level's edge: at the finest level from the tile's own samples and halo, at coarser
// levels from four more grids one finest step away, made only when a rule's slope band is narrower than [0, 1].
// S11 took the slope at each tile's own spacing (lib/terrain.js), so its costs do not hold those grids.
//
// The library itself (dist/terrain.js) on S11's recipe (N = 64, K = 5, the line's corridors and the hero's hill), with
// its materials three ways, and the analytic prototype (analytic.js) two ways:
//   slope     the library, S11's four rules (grass, earth, rock, the tops): until Q17's build coarse tiles made the four
//             grids (out/run-1, run-2); since it (2026-11-27), the library carries the gradient as the prototype does
//   height    the library, the same rules with their slope bands opened to every cosine: the same work, no grids
//   none      the library, no rules
//   analytic  the prototype, S11's rules, the slope from the gradient carried beside the height
//   flat      the prototype, the open bands (its own baseline: no gradient)
//
//   checks   the prototype's heights against makeTile's (bit for bit); its gradient against central differences of
//            sampleHeight; weights at vertices shared across levels (they must be equal)
//   perTile  tiles along the line at each level, each variant timed in turn on the same tile
//   ride     S11's ride replayed (its traversal, ranges, bounds and 256-tile LRU: the same tiles in the same order),
//            each new tile made under 'slope', 'height' and 'analytic': the worker's busy share each way

import * as T from '../../../../dist/terrain.js';
import { traverse, doublingRanges, nodeKey } from '../lib/cdlod.js';
import { recipe as s11Recipe, lineStamps, bounds, ridePath, SEED, MATERIALS } from '../s11/recipes.js';
import { makeTileAnalytic, pointGradient } from './analytic.js';
import * as FX from '../../../fixtures/terrain-fixtures.mjs';

const g = globalThis;
const now = () => g.performance.now();
const N = 64, K = 5;
const quantile = (xs, q) => { const s = xs.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const round = (x, d = 3) => Math.round(x * 10 ** d) / 10 ** d;

/** S11's recipe in the library's terms (§5.1, format version 1). */
function libraryRecipe(rules) {
    const r = s11Recipe({ N, K }, { materials: false });
    const materials = rules === 'none' ? [] : MATERIALS.map(m => ({
        slope: rules === 'slope' ? m.slope : [0, 1], slopeBlend: rules === 'slope' ? m.slopeBlend : 0,
        height: m.height, heightBlend: m.blend,
    }));
    return { version: 1, cellSize: r.cellSize, finestLevel: r.finestLevel, tileQuads: r.tileQuads, base: r.base,
        layers: r.layers.map(({ shift, ...l }) => l), materials };
}
const RECIPES = { slope: libraryRecipe('slope'), height: libraryRecipe('open'), none: libraryRecipe('none') };
const MAKE = {
    slope: (k, src) => T.makeTile(RECIPES.slope, SEED, src, k),
    height: (k, src) => T.makeTile(RECIPES.height, SEED, src, k),
    none: (k, src) => T.makeTile(RECIPES.none, SEED, src, k),
    analytic: (k, src) => makeTileAnalytic(RECIPES.slope, SEED, src, k),
    flat: (k, src) => makeTileAnalytic(RECIPES.height, SEED, src, k),
};
const VARIANTS = Object.keys(MAKE);

function locate(x, z, L) {
    const cx = Math.floor(x / L), cz = Math.floor(z / L);
    return { cx: BigInt(cx), cz: BigInt(cz), x: x - cx * L, z: z - cz * L };
}

/** Tiles at `level` whose square holds a point of the path, every `every` metres along it (S11's tilesAlong). */
function tilesAlong(path, L, level, count, every) {
    const side = L / (1 << level), out = [], seen = new Set();
    for (let k = 0; k < path.length && out.length < count; k += Math.max(1, Math.round(every / 2))) {
        const p = locate(path[k].x, path[k].z, L);
        const key = { column: { x: p.cx, z: p.cz }, level, i: Math.floor(p.x / side), j: Math.floor(p.z / side) };
        const s = nodeKey(key);
        if (!seen.has(s)) { seen.add(s); out.push(key); }
    }
    return out;
}

// ---------------------------------------------------------------------------------------------------------------
function checks(path, src) {
    const out = {};
    // 1. heights: the prototype's against makeTile's, bit for bit (S11's recipe along the line; the 26 fixture tiles)
    let tiles = 0, differ = 0;
    const same = (a, b) => { tiles++; for (let q = 0; q < a.length; q++) if (!Object.is(a[q], b[q])) { differ++; return; } };
    for (const level of [5, 3, 0]) for (const k of tilesAlong(path, 1024, level, 4, 400)) same(makeTileAnalytic(RECIPES.slope, SEED, src, k).heights, T.makeTile(RECIPES.slope, SEED, src, k).heights);
    for (const k of FX.TILES) same(makeTileAnalytic(FX.RECIPE, FX.SEED, FX.SRC, k).heights, T.makeTile(FX.RECIPE, FX.SEED, FX.SRC, k).heights);
    out.heights = { tiles, differ };

    // 2. the gradient against central differences of sampleHeight, h = 2^-12 m (a kink inside ±h is an outlier)
    let seed = 12345;
    const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    const fd = (recipe, sd, s, column, x, z) => {
        const h = 1 / 4096;
        const gx = (T.sampleHeight(recipe, sd, s, column, x + h, z) - T.sampleHeight(recipe, sd, s, column, x - h, z)) / (2 * h);
        const gz = (T.sampleHeight(recipe, sd, s, column, x, z + h) - T.sampleHeight(recipe, sd, s, column, x, z - h)) / (2 * h);
        return [gx, gz];
    };
    const cases = [
        ['S11 along the line', RECIPES.slope, SEED, src, () => { const p = path[Math.floor(rnd() * path.length)], q = locate(p.x + (rnd() - 0.5) * 300, p.z, 1024); return [{ x: q.cx, z: q.cz }, q.x, q.z]; }],
        ['fixtures near every stamp', FX.RECIPE, FX.SEED, FX.SRC, () => {
            const st = FX.STAMPS[Math.floor(rnd() * FX.STAMPS.length)], sh = st.shape;
            const cx = sh.kind === 'corridor' ? sh.points[1].x : sh.x, cz = sh.kind === 'corridor' ? sh.points[1].z : sh.z;
            const x = cx + (rnd() - 0.5) * 120, z = cz + (rnd() - 0.5) * 120, L = 1024;
            const dx = Math.floor(x / L), dz = Math.floor(z / L);
            return [{ x: st.anchor.x + BigInt(dx), z: st.anchor.z + BigInt(dz) }, x - dx * L, z - dz * L];
        }],
    ];
    // an outlier is a kink when the gradient matches a one-sided difference (h = 2^-20 m) on one side, along each axis
    const oneSided = (recipe, sd, s, column, x, z, gx, gz) => {
        const h = 1 / 1048576, H0 = T.sampleHeight(recipe, sd, s, column, x, z), rel = (a, b) => Math.abs(a - b) / Math.max(1, Math.abs(a));
        const sides = [[(T.sampleHeight(recipe, sd, s, column, x + h, z) - H0) / h, (H0 - T.sampleHeight(recipe, sd, s, column, x - h, z)) / h, gx],
            [(T.sampleHeight(recipe, sd, s, column, x, z + h) - H0) / h, (H0 - T.sampleHeight(recipe, sd, s, column, x, z - h)) / h, gz]];
        return sides.every(([right, left, g]) => Math.min(rel(g, right), rel(g, left)) < 1e-4);
    };
    out.gradient = cases.map(([name, recipe, sd, s, pick]) => {
        const errs = [], outliers = [];
        for (let n = 0; n < 2000; n++) {
            const [column, x, z] = pick();
            const [, gx, gz] = pointGradient(recipe, sd, s, column, x, z), [fx, fz] = fd(recipe, sd, s, column, x, z);
            const e = Math.max(Math.abs(gx - fx), Math.abs(gz - fz)) / Math.max(1, Math.abs(gx), Math.abs(gz));
            errs.push(e);
            if (e > 1e-5) outliers.push({ column: `${column.x},${column.z}`, x, z, gx, gz, fx, fz, kink: oneSided(recipe, sd, s, column, x, z, gx, gz) });
        }
        return { case: name, points: errs.length, median: quantile(errs, 0.5), p99: quantile(errs, 0.99), above1e5: outliers.length,
            kinks: outliers.filter(o => o.kink).length, max: Math.max(...errs), outliers };
    });

    // 3. level independence: weights at every vertex a tile shares with its ancestors, prototype against prototype
    let shared = 0, weightsDiffer = 0;
    const side = N + 1;
    for (const k5 of tilesAlong(path, 1024, 5, 24, 200)) {
        const fine = makeTileAnalytic(RECIPES.slope, SEED, src, k5);
        for (let up = 1; up <= 5; up++) {
            const level = 5 - up, f = 1 << up, k = { column: k5.column, level, i: k5.i >> up, j: k5.j >> up };
            const coarse = makeTileAnalytic(RECIPES.slope, SEED, src, k);
            // a fine vertex (a, b) is coarse vertex ((k5.i·N + a) / f − k.i·N) when the division is exact
            for (let b = 0; b < side; b++) for (let a = 0; a < side; a++) {
                const X = k5.i * N + a, Z = k5.j * N + b;
                if (X % f || Z % f) continue;
                const ca = X / f - k.i * N, cb = Z / f - k.j * N;
                if (ca < 0 || cb < 0 || ca > N || cb > N) continue;
                shared++;
                const p = (b * side + a) * 4, q = (cb * side + ca) * 4;
                for (let c = 0; c < 4; c++) if (fine.weights[p + c] !== coarse.weights[q + c]) { weightsDiffer++; break; }
            }
        }
    }
    out.levels = { shared, weightsDiffer };
    return out;
}

function perTile(path, src) {
    const rows = [];
    for (let level = K; level >= 0; level--) {
        const keys = tilesAlong(path, 1024, level, 12, level === 0 ? 1024 : 160);
        for (const v of VARIANTS) for (const k of keys.slice(0, 2)) MAKE[v](k, src);       // warm the JIT
        const ms = Object.fromEntries(VARIANTS.map(v => [v, []]));
        keys.forEach((k, q) => {
            for (let t = 0; t < VARIANTS.length; t++) {
                const v = VARIANTS[(q + t) % VARIANTS.length];          // each variant first in turn
                const t0 = now();
                MAKE[v](k, src);
                ms[v].push(now() - t0);
            }
        });
        const median = Object.fromEntries(VARIANTS.map(v => [v, round(quantile(ms[v], 0.5))]));
        rows.push({ level, tiles: keys.length, median, p90: Object.fromEntries(VARIANTS.map(v => [v, round(quantile(ms[v], 0.9))])) });
    }
    return rows;
}

function walker(path) {
    let k = 0, acc = 0;
    return s => {
        for (;;) {
            const a = path[k], b = path[k + 1];
            if (!b) return { x: a.x, y: a.y + 4, z: a.z };
            const d = Math.sqrt((b.x - a.x) * (b.x - a.x) + (b.z - a.z) * (b.z - a.z));
            if (acc + d >= s) { const t = (s - acc) / d; return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t + 4, z: a.z + (b.z - a.z) * t }; }
            acc += d; k++;
        }
    };
}

/** S11's ride (work.js), each new tile made under each of `variants` in turn. */
function ride(path, src, { metres = 6000, kmh = 60, fps = 60, capacity = 256, finestRange = 64, variants = ['slope', 'height', 'analytic'] } = {}) {
    const r0 = s11Recipe({ N, K }), b = bounds(r0), L = 1024, ranges = doublingRanges(K, finestRange);
    const speed = kmh / 3.6, frames = Math.floor(metres / speed * fps), at = walker(path);
    const cache = new Map(), newPerLevel = {}, seconds = [];
    const total = Object.fromEntries(variants.map(v => [v, 0])), perLevelMs = Object.fromEntries(variants.map(v => [v, {}]));
    let win = Object.fromEntries(variants.map(v => [v, 0])), made = 0;
    for (let f = 0; f < frames; f++) {
        const p = at(f * speed / fps), q = locate(p.x, p.z, L);
        const { visited } = traverse(r0, { cx: q.cx, cz: q.cz, x: q.x, y: p.y, z: q.z }, ranges, () => b);
        const needed = new Set();
        for (const n of visited) {
            const k = nodeKey(n);
            needed.add(k);
            if (!cache.has(k)) {
                for (let t = 0; t < variants.length; t++) {
                    const v = variants[(made + t) % variants.length];
                    const t0 = now();
                    MAKE[v](n, src);
                    const d = now() - t0;
                    win[v] += d; total[v] += d; perLevelMs[v][n.level] = (perLevelMs[v][n.level] ?? 0) + d;
                }
                made++;
                newPerLevel[n.level] = (newPerLevel[n.level] ?? 0) + 1;
            }
            cache.set(k, f);
        }
        if (cache.size > capacity) {
            const old = [...cache.entries()].filter(([k]) => !needed.has(k)).sort((p1, p2) => p1[1] - p2[1]);
            for (const [k] of old.slice(0, cache.size - capacity)) cache.delete(k);
        }
        if ((f + 1) % fps === 0) { seconds.push(win); win = Object.fromEntries(variants.map(v => [v, 0])); }
    }
    const steady = seconds.slice(2);
    const out = { seconds: seconds.length, newTiles: made, newPerLevel };
    for (const v of variants) out[v] = {
        busyShare: round(total[v] / (seconds.length * 1000), 4),
        p99BusyShare: round(quantile(steady.map(s => s[v]), 0.99) / 1000, 4),
        maxBusyShare: round(Math.max(...steady.map(s => s[v])) / 1000, 4),
        msPerLevel: Object.fromEntries(Object.entries(perLevelMs[v]).map(([l, x]) => [l, round(x, 1)])),
    };
    return out;
}

export function runSlopeCost(cfg = {}) {
    const t0 = now();
    const path = ridePath(), stamps = lineStamps(), src = () => stamps;
    const host = g.process?.versions?.node ? `Node ${g.process.version}` : (g.navigator?.userAgent ?? 'unknown');
    const out = { measurement: 'E1 slope cost', host, format: T.TERRAIN_FORMAT };
    if (cfg.checks !== false) out.checks = checks(path, src);
    out.perTile = perTile(path, src);
    if (cfg.ride !== false) out.ride = ride(path, src, cfg.ride ?? {});
    out.ms = Math.round(now() - t0);
    return out;
}
