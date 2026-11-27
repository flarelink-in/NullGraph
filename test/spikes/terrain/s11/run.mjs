// Spike S11 of docs/terrain-design.md (E0.1; the analysis's §8): the heightfield's cost in one worker, and its look.
//
//   node test/spikes/terrain/s11/run.mjs [--hosts node,chrome] [--no-pictures] [--out <dir>] [--finest-range 64]
//
// It runs work.js in a Node worker thread and in a Web Worker of headless Chrome (a cross-origin-isolated page, so
// performance.now() is fine-grained), then draws the pictures in Node. Results: <out>/results.json, <out>/summary.md
// and the PNGs. A measurement: it exits 0 unless nothing could run.

import { Worker } from 'node:worker_threads';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { runPage, workerPage, CHROME } from '../lib/browser.mjs';
import { pictures } from './pictures.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const option = (name, fallback) => { const at = argv.indexOf(`--${name}`); return at >= 0 ? argv[at + 1] : fallback; };
const OUT = resolve(option('out', join(here, 'out', new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19))));
const HOSTS = option('hosts', 'node,chrome').split(',');
const cfg = { finestRange: Number(option('finest-range', 64)) };
mkdirSync(OUT, { recursive: true });

function inNodeWorker() {
    return new Promise((res, rej) => {
        const w = new Worker(new URL('./worker-node.mjs', import.meta.url), { workerData: cfg });
        w.once('message', res);
        w.once('error', rej);
    });
}

async function inChromeWorker() {
    const r = await build({ entryPoints: [join(here, 'worker-entry.js')], bundle: true, format: 'iife', target: 'es2020', write: false, logLevel: 'silent' });
    writeFileSync(join(OUT, 'worker.js'), r.outputFiles[0].text);
    writeFileSync(join(OUT, 'page.html'), workerPage(cfg));
    const res = await runPage(OUT, 'page.html', { timeoutMs: 1800000 });
    if (res.code !== 0) throw new Error(`chrome: ${res.error ?? res.code}`);
    return JSON.parse(res.text);
}

const results = { cfg, hosts: {} };
for (const h of HOSTS) {
    process.stdout.write(`s11: ${h} … `);
    const t0 = Date.now();
    try {
        results.hosts[h] = h === 'node' ? await inNodeWorker() : await inChromeWorker();
        console.log(`${Date.now() - t0} ms`);
    } catch (e) {
        console.log(`failed: ${e.message}`);
    }
}
if (!argv.includes('--no-pictures')) {
    process.stdout.write('s11: pictures … ');
    results.pictures = pictures(OUT);
    console.log(`${results.pictures.ms} ms`);
}
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));

// ---------------------------------------------------------------------------------------------------------------
const L = [], hosts = Object.keys(results.hosts), fmt = (x, d = 2) => (x == null ? '–' : Number(x).toFixed(d));
const MB = b => (b / 1048576).toFixed(1);
L.push(`# S11, the heightfield's cost and look — ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`, '');
for (const h of hosts) L.push(`- **${h}:** ${results.hosts[h].host}, ${results.hosts[h].ms} ms in all`);
L.push(`- Finest range r_K = ${cfg.finestRange} m, doubling per level; a 3 × 3 neighbourhood of 1,024 m columns; the camera 4 m above the line.`, '');

L.push('## One tile (median ms over up to 12 tiles along the line, after 2 warm-ups; µs a sample, the halo included)', '');
L.push(`| N, K | Variant | Level | ${hosts.map(h => `${h} median | ${h} p90 | ${h} µs/sample`).join(' | ')} |`, `|---|---|---|${hosts.map(() => '---|---|---').join('|')}|`);
const rows = results.hosts[hosts[0]]?.perTile ?? [];
rows.forEach((r, k) => {
    L.push(`| ${r.N}, ${r.K} | ${r.variant} | ${r.level} | ${hosts.map(h => { const q = results.hosts[h].perTile[k]; return `${fmt(q.median)} | ${fmt(q.p90)} | ${fmt(q.usPerSample, 3)}`; }).join(' | ')} |`);
});
L.push('');

L.push('## A fresh neighbourhood (everything the camera needs at the line\'s start, made from nothing)', '');
L.push(`| N, K | Resident tiles | Drawn | Per level | MB | ${hosts.map(h => `${h} ms`).join(' | ')} |`, `|---|---|---|---|---|${hosts.map(() => '---').join('|')}|`);
(results.hosts[hosts[0]]?.fresh ?? []).forEach((f, k) => {
    L.push(`| ${f.N}, ${f.K} | ${f.visited} | ${f.selected} | ${Object.entries(f.perLevel).map(([l, n]) => `${l}:${n}`).join(' ')} | ${MB(f.bytes)} | ${hosts.map(h => fmt(results.hosts[h].fresh[k].ms, 1)).join(' | ')} |`);
});
L.push('');

L.push('## The ride: 6 km at 60 km/h, 60 frames a second, an LRU of about 1.5× the most tiles needed (768, 256, 128)', '');
L.push(`| N, K | New tiles a second (max in one) | Needed at most | Resident at most | Resident MB | ${hosts.map(h => `${h} busy share: mean / p99 / max`).join(' | ')} |`,
    `|---|---|---|---|---|${hosts.map(() => '---').join('|')}|`);
(results.hosts[hosts[0]]?.ride ?? []).forEach((r, k) => {
    L.push(`| ${r.N}, ${r.K} | ${fmt(r.tilesPerSecond, 1)} (${r.maxTilesInASecond}) | ${r.maxNeeded} | ${r.maxResident}${r.overflowFrames ? ` (over capacity in ${r.overflowFrames} frames)` : ''} | ${MB(r.residentBytes)} | ${hosts.map(h => { const q = results.hosts[h].ride[k]; return `${(q.busyShare * 100).toFixed(2)}% / ${(q.p99BusyShare * 100).toFixed(1)}% / ${(q.maxBusyShare * 100).toFixed(1)}%`; }).join(' | ')} |`);
});
(results.hosts[hosts[0]]?.ride ?? []).forEach(r => L.push(`- N ${r.N}: new tiles by level over the ride ${Object.entries(r.newPerLevel).map(([l, n]) => `${l}:${n}`).join(', ')}; the first second's work ${r.firstSecondMs} ms (${hosts[0]}).`));
L.push('');
if (results.pictures) {
    L.push('## Pictures', '', '| File | Size | Spacing m | Heights m |', '|---|---|---|---|');
    for (const p of results.pictures.images) L.push(`| ${p.name} | ${p.width} × ${p.height} | ${p.spacing} | ${p.min} to ${p.max} |`);
}
const md = L.join('\n');
writeFileSync(join(OUT, 'summary.md'), md);
console.log(`\n${md}\ns11: ${OUT}`);
