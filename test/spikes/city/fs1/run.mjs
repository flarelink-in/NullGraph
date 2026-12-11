// FS1, the making (docs/city-design.md §12): runs work.js in a Node worker thread and writes what it measured.
//
//   node test/spikes/city/fs1/run.mjs [--nekobin <dir>] [--quick] [--out <dir>]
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
const quick = argv.includes('--quick');
const nekobin = resolve(option('nekobin', join(here, '..', '..', '..', '..', '..', 'nekobin')));
const OUT = resolve(option('out', join(here, 'out', new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19))));
mkdirSync(OUT, { recursive: true });

const worker = new Worker(new URL('./worker-entry.mjs', import.meta.url), { workerData: { nekobin, polylines: quick ? 40 : 300, lone: quick ? 200 : 2000 } });
const result = await new Promise((res, rej) => { worker.once('message', res); worker.once('error', rej); });
writeFileSync(join(OUT, 'results.json'), JSON.stringify(result, null, 2));
const md = summary(result);
writeFileSync(join(OUT, 'summary.md'), md);
console.log(md);
console.log(`\nwritten: ${OUT}`);

function summary(r) {
    const f1 = (v) => v.toFixed(1), f2 = (v) => v.toFixed(2), pc = (v) => `${(100 * v).toFixed(1)}%`;
    const lines = [`# FS1, the making: ${r.started} (Node ${r.node}), ${f1(r.ms / 1000)} s`, ''];
    const p = r.polylines;
    lines.push(`## roadFromPolyline (${p.polylines} random polylines; exact, and resampled at ${p.steps.join(', ')} m)`, '');
    lines.push(`- failures: ${Object.entries(p.fails).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    lines.push(`- worst deviation against q′/2: ${f2(p.worstRatio)}; a 22 km line resampled at 4 m: ${p.longPieces} pieces`, '');
    for (const fx of r.fixtures) {
        lines.push(`## ${fx.name} (L = ${fx.L} m, ${fx.gameStamps} game stamps)`, '');
        lines.push(`- notes: ${JSON.stringify(fx.notes)}`);
        lines.push(`- a lone read: sampleHeight ${f1(fx.lone.height.us)} µs, sampleGradient ${f1(fx.lone.gradient.us)} µs, the noise alone (no stamps) ${f1(fx.lone.noise.us)} µs; the same bits: ${fx.lone.sameBits}`, '');
        for (const mode of ['height', 'gradient']) {
            const c = fx.columns[mode];
            lines.push(`### Columns, cold, h₀ by ${mode === 'height' ? 'sampleHeight' : 'sampleGradient (culled)'} (r_b ${f1(c.rb)} m, r_p ${f2(c.rp)} m)`, '');
            lines.push('| Column | ms | Heights | Road pieces | Lots near | Lots tested (with heights) | Props near | Props tested | Buildings | Props | Reach m | Pads ok |', '|---|---|---|---|---|---|---|---|---|---|---|---|');
            for (const row of c.rows) {
                if (!row.lots && !row.props) continue;
                lines.push(`| ${row.column.join(', ')} | ${f1(row.ms)} | ${row.heights} | ${row.pieces} | ${row.lots} | ${row.lotsOwn} (${row.reliefs}) | ${row.props} | ${row.propsOwn} | ${row.buildings} | ${row.keptProps} | ${f1(row.reach)} | ${row.padsOk} |`);
            }
            lines.push('');
            if (c.surface.length) {
                const t = c.surface.reduce((a, x) => ({ samples: a.samples + x.samples, off: a.off + x.off, tiles: a.tiles + x.tiles, props: a.props + x.props, propsOff: a.propsOff + x.propsOff }), { samples: 0, off: 0, tiles: 0, props: 0, propsOff: 0 });
                lines.push(`- K8 on the library's finest tiles, with each column's pads joined: ${t.samples} samples under kept footprints in ${t.tiles} tiles, ${t.off} off their pad's height; ${t.props} kept props, ${t.propsOff} where the pads change h₀`, '');
            }
        }
        for (const [name, w] of Object.entries(fx.whole)) {
            const l = w.lots, a = w.props.againstOneRound, g = w.props.againstGreedy;
            lines.push(`- whole roads, ${name}: lots ${l.candidates} candidates, ${l.own} pass their own tests; kept ${l.oneRound} in one round, ${l.greedy} greedily (one round loses ${pc(l.lost)}); props ${w.props.candidates}: ${a.own} pass, ${a.oneRound} kept (greedy: ${g.greedy} of ${g.own}). Own tests failed by: ${Object.entries(w.why).map(([k, v]) => `${k} ${v}`).join(', ')}`);
        }
        lines.push('');
    }
    return lines.join('\n');
}
