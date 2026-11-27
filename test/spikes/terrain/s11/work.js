// S11's timed work, run inside one worker (a Node worker thread, or a page's Web Worker in Chrome): what Axion's data
// worker would do for the ground.
//
//   perTile  generation of single tiles along the line, for N = 32, 64, 128 (K = 6, 5, 4: 0.5 m finest), at the finest,
//            a middle and the coarsest level, as noise alone, noise and stamps, and everything (material weights too)
//   fresh    the whole resident set a camera needs at the line's start, made from nothing
//   ride     6 km along the line at 60 km/h, 60 frames a second: each frame the quadtree's needed tiles, the missing ones
//            made at once (timed), an LRU of `capacity` tiles; the work each second, and what stays resident

import { makeTile, listSource } from '../lib/terrain.js';
import { traverse, doublingRanges, nodeKey } from '../lib/cdlod.js';
import { recipe, lineStamps, bounds, ridePath, SEED } from './recipes.js';

const g = globalThis;
const now = () => g.performance.now();
export const CONFIGS = [{ N: 32, K: 6 }, { N: 64, K: 5 }, { N: 128, K: 4 }];
const VARIANTS = {
    noise: c => ({ r: recipe(c, { materials: false }), stamps: [] }),
    stamps: c => ({ r: recipe(c, { materials: false }), stamps: lineStamps() }),
    full: c => ({ r: recipe(c), stamps: lineStamps() }),
};
const tileBytes = N => (N + 3) * (N + 3) * 4 + (N + 1) * (N + 1) * 4;   // f32 heights with the halo, u8×4 weights

const quantile = (xs, q) => { const s = xs.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const round = (x, d = 3) => Math.round(x * 10 ** d) / 10 ** d;

/** The column and local position of a world point (columns of 1,024 m from the world origin). */
function locate(x, z, L) {
    const cx = Math.floor(x / L), cz = Math.floor(z / L);
    return { cx: BigInt(cx), cz: BigInt(cz), x: x - cx * L, z: z - cz * L };
}

/** Tiles at `level` whose square holds a point of the path, every `every` metres along it. */
function tilesAlong(path, L, level, count, every) {
    const T = L / (1 << level), out = [], seen = new Set();
    for (let k = 0; k < path.length && out.length < count; k += Math.max(1, Math.round(every / 2))) {
        const p = locate(path[k].x, path[k].z, L);
        const key = { column: { x: p.cx, z: p.cz }, level, i: Math.floor(p.x / T), j: Math.floor(p.z / T) };
        const s = nodeKey(key);
        if (!seen.has(s)) { seen.add(s); out.push(key); }
    }
    return out;
}

function perTile(path) {
    const rows = [];
    for (const c of CONFIGS) {
        for (const [variant, make] of Object.entries(VARIANTS)) {
            const { r, stamps } = make(c), src = listSource(r, stamps);
            for (const level of [c.K, c.K - 2, 0]) {
                const keys = tilesAlong(path, r.cellSize, level, 12, level === 0 ? 1024 : 160);
                for (const k of keys.slice(0, 2)) makeTile(r, SEED, src(k.column), k);       // warm the JIT on this shape
                const ms = keys.map(k => { const t0 = now(); makeTile(r, SEED, src(k.column), k); return now() - t0; });
                const samples = (c.N + 3) * (c.N + 3);
                rows.push({ N: c.N, K: c.K, variant, level, tiles: keys.length, median: round(quantile(ms, 0.5)), p90: round(quantile(ms, 0.9)),
                    max: round(Math.max(...ms)), usPerSample: round(quantile(ms, 0.5) * 1000 / samples) });
            }
        }
    }
    return rows;
}

function cameraAt(path, s) {
    // the point at arc length s along the path, 4 m above the formation (a train's window)
    let acc = 0;
    for (let k = 0; k + 1 < path.length; k++) {
        const a = path[k], b = path[k + 1], d = Math.sqrt((b.x - a.x) * (b.x - a.x) + (b.z - a.z) * (b.z - a.z));
        if (acc + d >= s) { const t = (s - acc) / d; return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t + 4, z: a.z + (b.z - a.z) * t }; }
        acc += d;
    }
    const e = path[path.length - 1];
    return { x: e.x, y: e.y + 4, z: e.z };
}

/** Walks a path by arc length without rescanning it each frame. */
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

function camera(p, L) { const q = locate(p.x, p.z, L); return { cx: q.cx, cz: q.cz, x: q.x, y: p.y, z: q.z }; }

function fresh(path, ranges) {
    return CONFIGS.map(c => {
        const { r, stamps } = VARIANTS.full(c), src = listSource(r, stamps), b = bounds(r);
        const { visited, selected } = traverse(r, camera(cameraAt(path, 0), r.cellSize), ranges(c), () => b);
        const t0 = now();
        for (const n of visited) makeTile(r, SEED, src(n.column), n);
        const ms = now() - t0;
        const perLevel = {};
        for (const n of visited) perLevel[n.level] = (perLevel[n.level] ?? 0) + 1;
        return { N: c.N, K: c.K, visited: visited.length, selected: selected.length, perLevel, ms: round(ms, 1), bytes: visited.length * tileBytes(c.N) };
    });
}

/** LRU capacity per tile size: about 1.5× the most tiles each needs resident at once (S11's first run: 489, 173, 73). */
const CAPACITY = { 32: 768, 64: 256, 128: 128 };

function ride(path, ranges, { metres = 6000, kmh = 60, fps = 60 } = {}) {
    return CONFIGS.map(c => {
        const capacity = CAPACITY[c.N];
        const { r, stamps } = VARIANTS.full(c), src = listSource(r, stamps), b = bounds(r), L = r.cellSize;
        const speed = kmh / 3.6, frames = Math.floor(metres / speed * fps), at = walker(path);
        const cache = new Map();                      // key → last frame used
        const perSecond = [], newPerLevel = {};
        let windowMs = 0, windowNew = 0, totalMs = 0, totalNew = 0, maxNeeded = 0, maxResident = 0, overflow = 0, maxSelected = 0;
        for (let f = 0; f < frames; f++) {
            const { visited, selected } = traverse(r, camera(at(f * speed / fps), L), ranges(c), () => b);
            maxNeeded = Math.max(maxNeeded, visited.length);
            maxSelected = Math.max(maxSelected, selected.length);
            const needed = new Set();
            for (const n of visited) {
                const k = nodeKey(n);
                needed.add(k);
                if (!cache.has(k)) {
                    const t0 = now();
                    makeTile(r, SEED, src(n.column), n);
                    const ms = now() - t0;
                    windowMs += ms; totalMs += ms; windowNew++; totalNew++;
                    newPerLevel[n.level] = (newPerLevel[n.level] ?? 0) + 1;
                }
                cache.set(k, f);
            }
            if (cache.size > capacity) {
                const old = [...cache.entries()].filter(([k]) => !needed.has(k)).sort((p, q) => p[1] - q[1]);
                for (const [k] of old.slice(0, cache.size - capacity)) cache.delete(k);
                if (cache.size > capacity) overflow++;
            }
            maxResident = Math.max(maxResident, cache.size);
            if ((f + 1) % fps === 0) { perSecond.push({ ms: windowMs, tiles: windowNew }); windowMs = 0; windowNew = 0; }
        }
        const steady = perSecond.slice(2);          // the first seconds fill the neighbourhood
        return {
            N: c.N, K: c.K, seconds: perSecond.length, frames, capacity, newTiles: totalNew, newPerLevel,
            tilesPerSecond: round(totalNew / perSecond.length, 2), maxTilesInASecond: Math.max(...steady.map(s => s.tiles)),
            busyShare: round(totalMs / (perSecond.length * 1000), 4), maxBusyShare: round(Math.max(...steady.map(s => s.ms)) / 1000, 4),
            p99BusyShare: round(quantile(steady.map(s => s.ms), 0.99) / 1000, 4), firstSecondMs: round(perSecond[0].ms, 1),
            maxNeeded, maxSelected, maxResident, overflowFrames: overflow, residentBytes: maxResident * tileBytes(c.N),
        };
    });
}

export function runWork(cfg = {}) {
    const t0 = now();
    const path = ridePath();
    const ranges = c => doublingRanges(c.K, cfg.finestRange ?? 64);
    const out = { spike: 'S11', host: typeof g.navigator !== 'undefined' ? g.navigator.userAgent : 'unknown', finestRange: cfg.finestRange ?? 64 };
    out.perTile = perTile(path);
    out.fresh = fresh(path, ranges);
    out.ride = ride(path, ranges, cfg.ride);
    out.ms = Math.round(now() - t0);
    return out;
}
