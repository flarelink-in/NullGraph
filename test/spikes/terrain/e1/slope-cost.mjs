// E1's measurement of the slope's cost at coarse levels (docs/terrain-design.md §6.5; the work is slope-work.js, the
// analytic prototype analytic.js).
//
//   node test/spikes/terrain/e1/slope-cost.mjs [--hosts node,chrome] [--no-ride] [--no-checks] [--out <dir>]
//
// Bundles slope-work.js (it imports the library's dist/terrain.js, and src/extras/terrain/*.ts for the prototype: run
// `npm run build:lib` first) and runs it in a Node worker thread and in a Web Worker of headless Chrome (cross-origin
// isolated, as S11 did). Results: <out>/results.json and <out>/summary.md. A measurement: it exits 0 unless nothing ran.

import { Worker } from 'node:worker_threads';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { runPage, workerPage } from '../lib/browser.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const option = (name, fallback) => { const at = argv.indexOf(`--${name}`); return at >= 0 ? argv[at + 1] : fallback; };
const OUT = resolve(option('out', join(here, 'out', new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19))));
const HOSTS = option('hosts', 'node,chrome').split(',');
const cfg = { ...(argv.includes('--no-ride') ? { ride: false } : {}), ...(argv.includes('--no-checks') ? { checks: false } : {}) };
mkdirSync(OUT, { recursive: true });

const bundle = async (entry, opts) => (await build({ stdin: { contents: entry, resolveDir: here, loader: 'js' }, bundle: true, target: 'es2022', write: false, logLevel: 'silent', ...opts })).outputFiles[0].text;

async function inNode() {
    const file = join(OUT, 'worker-node.mjs');
    writeFileSync(file, await bundle(`import { parentPort, workerData } from 'node:worker_threads';
import { runSlopeCost } from './slope-work.js';
parentPort.postMessage(runSlopeCost(workerData));`, { format: 'esm', platform: 'node' }));
    return new Promise((res, rej) => {
        const w = new Worker(pathToFileURL(file), { workerData: cfg });
        w.once('message', res);
        w.once('error', rej);
    });
}

async function inChrome() {
    writeFileSync(join(OUT, 'worker.js'), await bundle(`import { runSlopeCost } from './slope-work.js';
self.onmessage = e => { try { self.postMessage(runSlopeCost(e.data)); } catch (err) { self.postMessage({ error: String((err && err.stack) || err) }); } };`, { format: 'iife' }));
    writeFileSync(join(OUT, 'page.html'), workerPage(cfg));
    const res = await runPage(OUT, 'page.html', { timeoutMs: 3600000 });
    if (res.code !== 0) throw new Error(`chrome: ${res.error ?? res.code}`);
    return JSON.parse(res.text);
}

const results = { cfg, hosts: {} };
for (const h of HOSTS) {
    process.stdout.write(`slope cost: ${h} … `);
    const t0 = Date.now();
    try { results.hosts[h] = h === 'node' ? await inNode() : await inChrome(); console.log(`${Date.now() - t0} ms`); }
    catch (e) { console.log(`failed: ${e.message}`); }
}
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));

// ---------------------------------------------------------------------------------------------------------------
const hosts = Object.keys(results.hosts), L = [], pct = x => (x * 100).toFixed(x < 0.1 ? 2 : 1) + '%';
L.push('# E1, the slope\'s cost at coarse levels', '');
for (const h of hosts) L.push(`- **${h}:** ${results.hosts[h].host}, ${results.hosts[h].ms} ms in all`);
const c0 = results.hosts[hosts[0]]?.checks;
if (c0) {
    L.push('', '## Checks of the analytic prototype', '');
    for (const h of hosts) {
        const c = results.hosts[h].checks;
        L.push(`- **${h}:** heights against makeTile: ${c.heights.differ} of ${c.heights.tiles} tiles differ. Weights at vertices shared across levels: ${c.levels.weightsDiffer} of ${c.levels.shared} differ.`);
        for (const g of c.gradient) L.push(`  - gradient against central differences (h = 2^-12 m), ${g.case}: ${g.points} points, relative error median ${g.median.toExponential(1)}, p99 ${g.p99.toExponential(1)}, ${g.above1e5} above 1e-5, of which ${g.kinks} at a kink (the gradient equals a one-sided difference on one side), max ${g.max.toExponential(1)}`);
    }
}
const V = ['slope', 'height', 'none', 'analytic', 'flat'];
L.push('', '## One tile, median ms (up to 12 tiles along the line a level; each variant timed in turn on the same tile)', '');
L.push('slope / height / none: the library with S11\'s rules, the rules\' slope bands opened, no rules. analytic / flat: the prototype with S11\'s rules, and with the bands opened.', '');
L.push(`| Host | Level | ${V.join(' | ')} | slope ÷ height | analytic ÷ flat |`, `|---|---|${V.map(() => '---').join('|')}|---|---|`);
for (const h of hosts) for (const row of results.hosts[h].perTile) {
    const m = row.median;
    L.push(`| ${h} | ${row.level} | ${V.map(v => m[v]).join(' | ')} | ${(m.slope / m.height).toFixed(2)} | ${(m.analytic / m.flat).toFixed(2)} |`);
}
if (results.hosts[hosts[0]]?.ride) {
    L.push('', '## S11\'s ride replayed (6 km at 60 km/h; the same tiles in the same order)', '');
    for (const h of hosts) {
        const r = results.hosts[h].ride;
        L.push(`- **${h}:** ${r.newTiles} new tiles in ${r.seconds} s (per level ${Object.entries(r.newPerLevel).map(([l, n]) => `${l}:${n}`).join(' ')})`);
        for (const v of ['slope', 'height', 'analytic']) if (r[v]) {
            L.push(`  - ${v}: busy ${pct(r[v].busyShare)} mean, ${pct(r[v].p99BusyShare)} p99, ${pct(r[v].maxBusyShare)} worst second; ms per level ${Object.entries(r[v].msPerLevel).map(([l, x]) => `${l}:${x}`).join(' ')}`);
        }
    }
}
writeFileSync(join(OUT, 'summary.md'), L.join('\n') + '\n');
console.log(L.join('\n'));
process.exit(hosts.length ? 0 : 2);
