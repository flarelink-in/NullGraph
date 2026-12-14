// CS4, stamps (docs/city-district-design.md §12): what do a district's terraces and streets cost makeTile, level by level,
// and would a batched stamp kind pay (Q4)?
//
//   node test/spikes/city/cs4/run.mjs [--columns 0,0;1,0;-1,-1] [--per 12] [--out <dir>]
//
// CS0's city (test/spikes/city/cs0/district.mjs). For each column, tiles at each level (all at levels 0–2, `per` of them
// spread over the column at levels 3–5), made with:
//   none       the ground alone
//   all        every stamp: terraces, beds, arterials, paint (CS0's)
//   heights    the height stamps only (no paint)
//   terraces   the rects only;  beds  the corridors only
//   image      one `image` flatten a column, 2 m spacing, holding the heights the height stamps give: a stand-in for a
//              batched kind, whose cost per sample does not grow with the stamps' count
// Also: how many stamps reach each tile (by their boxes). Time it on AC power with the machine otherwise idle.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as T from '../../../../dist/terrain.js';
import { makeCity, stampSource, L } from '../cs0/district.mjs';

const here = dirname(fileURLToPath(import.meta.url)), argv = process.argv.slice(2);
const option = (name, fallback) => { const at = argv.indexOf(`--${name}`); return at >= 0 ? argv[at + 1] : fallback; };
const COLUMNS = option('columns', '0,0;1,0;-1,-1').split(';').map(s => s.split(',').map(Number));
const PER = Number(option('per', 12));
const OUT = resolve(option('out', join(here, 'out', new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19))));
mkdirSync(OUT, { recursive: true });

const city = makeCity(), { recipe, seed } = city, K = recipe.finestLevel;
const isPaint = s => s.op === 'paint';
const variants = {
    none: [],
    all: city.stamps,
    heights: city.stamps.filter(s => !isPaint(s)),
    terraces: city.stamps.filter(s => !isPaint(s) && s.shape.kind === 'rect'),
    beds: city.stamps.filter(s => !isPaint(s) && s.shape.kind === 'corridor'),
};
const sources = Object.fromEntries(Object.entries(variants).map(([k, v]) => [k, stampSource(v)]));

/** One image a column: the heights stamps' result at 2 m, from level-3 tiles (2 m spacing at N = 64, K = 5). */
function imageStamp(cx, cz, id) {
    const S = 2, n = L / S + 1, heights = new Float32Array(n * n), N = recipe.tileQuads, per = 1 << 3;
    for (let i = 0; i < per; i++) for (let j = 0; j < per; j++) {
        const t = T.makeTile(recipe, seed, sources.heights, { column: { x: BigInt(cx), z: BigInt(cz) }, level: 3, i, j });
        for (let b = 0; b <= N; b++) for (let a = 0; a <= N; a++) {
            const col = i * N + a, row = j * N + b;
            if (col < n && row < n) heights[row * n + col] = t.heights[(b + 1) * (N + 3) + (a + 1)];
        }
    }
    return { id, priority: 2, anchor: { x: BigInt(cx), z: BigInt(cz) }, falloff: 0, op: 'flatten', amount: 0, shape: { kind: 'image', x: 0, z: 0, spacing: S, cols: n, rows: n, heights } };
}

const keysAt = (cx, cz, level) => {
    const side = 1 << level, all = [];
    for (let i = 0; i < side; i++) for (let j = 0; j < side; j++) all.push({ column: { x: BigInt(cx), z: BigInt(cz) }, level, i, j });
    if (all.length <= PER) return all;
    const out = [];
    for (let k = 0; k < PER; k++) out.push(all[Math.floor((k + 0.5) * all.length / PER)]);
    return out;
};

const time = (source, keys) => {
    T.makeTile(recipe, seed, source, keys[0]);            // warm the JIT on this source
    const t0 = performance.now();
    for (const k of keys) T.makeTile(recipe, seed, source, k);
    return (performance.now() - t0) / keys.length;
};

/** Stamps whose box meets a tile's box, grown by their falloff. */
function reaching(list, key) {
    const side = L / (1 << key.level), x0 = Number(key.column.x) * L + key.i * side, z0 = Number(key.column.z) * L + key.j * side;
    let n = 0;
    for (const s of list) {
        const sh = s.shape, f = s.falloff;
        let a, b, c, d;
        if (sh.kind === 'rect') { const r = Math.sqrt(sh.half[0] * sh.half[0] + sh.half[1] * sh.half[1]); a = sh.x - r; b = sh.x + r; c = sh.z - r; d = sh.z + r; }
        else if (sh.kind === 'corridor') { a = Math.min(...sh.points.map(p => p.x)) - sh.width / 2; b = Math.max(...sh.points.map(p => p.x)) + sh.width / 2; c = Math.min(...sh.points.map(p => p.z)) - sh.width / 2; d = Math.max(...sh.points.map(p => p.z)) + sh.width / 2; }
        else continue;
        if (b + f >= x0 && a - f <= x0 + side && d + f >= z0 && c - f <= z0 + side) n++;
    }
    return n;
}

const results = { stats: city.stats, columns: [] };
for (const [cx, cz] of COLUMNS) {
    const t0 = performance.now(), img = imageStamp(cx, cz, 900000 + cx * 100 + cz), imgMs = performance.now() - t0;
    const imageSource = c => (c.x === BigInt(cx) && c.z === BigInt(cz) ? [img] : []);
    const col = { column: [cx, cz], stamps: sources.all({ x: BigInt(cx), z: BigInt(cz) }).length, imageMadeMs: Math.round(imgMs), levels: [] };
    for (let level = 0; level <= K; level++) {
        const keys = keysAt(cx, cz, level), row = { level, tiles: keys.length, ms: {} };
        for (const [name, source] of Object.entries(sources)) row.ms[name] = +time(source, keys).toFixed(2);
        row.ms.image = +time(imageSource, keys).toFixed(2);
        row.reach = { all: Math.max(...keys.map(k => reaching(variants.all, k))), heights: Math.max(...keys.map(k => reaching(variants.heights, k))) };
        col.levels.push(row);
        console.log(`column (${cx}, ${cz}) level ${level}: ${Object.entries(row.ms).map(([k, v]) => `${k} ${v}`).join(', ')} ms a tile; at most ${row.reach.all} stamps reach a tile (${row.reach.heights} height stamps)`);
    }
    // the cost of a column's whole quadtree, made once: levels 0–5, each tile once (the CDLOD ride makes a subset)
    col.quadtreeSeconds = Object.fromEntries(Object.keys(col.levels[0].ms).map(name => [name, +(col.levels.reduce((a, r) => a + r.ms[name] * (1 << (2 * r.level)), 0) / 1000).toFixed(1)]));
    console.log(`  a whole quadtree (1,365 tiles): ${Object.entries(col.quadtreeSeconds).map(([k, v]) => `${k} ${v} s`).join(', ')}; ${col.stamps} stamps; the image made in ${col.imageMadeMs} ms`);
    results.columns.push(col);
}
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
console.log(`results: ${OUT}`);
