// FS2, stamps in the ground (docs/city-design.md §12): runs work.js in a Node worker thread and writes what it measured.
//
//   node test/spikes/city/fs2/run.mjs [--nekobin <dir>] [--cap <tiles a level>] [--out <dir>]
//
// Reads Nekobin's repository (read only) from --nekobin, by default ../nekobin beside this one. Imports the library's
// dist/terrain.js: run `npm run build:lib` first. Results: <out>/results.json and <out>/summary.md. A measurement: it
// exits 0 unless the worker failed. Time it on AC power with the machine otherwise idle.

import { Worker } from 'node:worker_threads';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const option = (name, fallback) => { const at = argv.indexOf(`--${name}`); return at >= 0 ? argv[at + 1] : fallback; };
const nekobin = resolve(option('nekobin', join(here, '..', '..', '..', '..', '..', 'nekobin')));
const OUT = resolve(option('out', join(here, 'out', new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19))));
mkdirSync(OUT, { recursive: true });

const worker = new Worker(new URL('./worker-entry.mjs', import.meta.url), { workerData: { nekobin, cap: Number(option('cap', 24)) } });
const result = await new Promise((res, rej) => { worker.once('message', res); worker.once('error', rej); });
writeFileSync(join(OUT, 'results.json'), JSON.stringify(result, null, 2));
const md = summary(result);
writeFileSync(join(OUT, 'summary.md'), md);
console.log(md);
console.log(`\nwritten: ${OUT}`);

function summary(r) {
    const f2 = (v) => v.toFixed(2);
    const lines = [`# FS2, stamps in the ground: ${r.started} (Node ${r.node}), ${(r.ms / 1000).toFixed(1)} s`, ''];
    for (const g of r.grounds) {
        lines.push(`## ${g.name} (L = ${g.L} m, K = ${g.K}): makeTile, mean ms a tile over the village (max), by level`, '');
        const levels = g.rows[0].levels.map(l => l.level);
        lines.push(`| Lanes | Pads | Stamps | ${levels.map(l => `Level ${l}`).join(' | ')} | Bounds (ms) |`, `|---|---|---|${levels.map(() => '---').join('|')}|---|`);
        for (const row of g.rows) {
            const base = g.rows.find(x => x.lanes === row.lanes && x.pads === 0);
            const cells = row.levels.map((l, k) => { const b = base.levels[k].mean; return `${f2(l.mean)} (${f2(l.max)})${row.pads ? ` ×${(l.mean / b).toFixed(2)}` : ''}`; });
            lines.push(`| ${row.lanes} | ${row.pads} | ${row.stamps} | ${cells.join(' | ')} | [${f2(row.bounds[0])}, ${f2(row.bounds[1])}] (${f2(row.boundsMs)}) |`);
        }
        lines.push('', `Tiles a level: ${g.rows[0].levels.map(l => `${l.level}: ${l.tiles}`).join(', ')}. The game's bounds alone: [${f2(g.rows[0].boundsGame[0])}, ${f2(g.rows[0].boundsGame[1])}].`, '');
    }
    return lines.join('\n');
}
