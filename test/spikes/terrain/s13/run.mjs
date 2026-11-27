// Spike S13 of docs/terrain-design.md (E0.1; the analysis's §8): the surface query's agreement and cost.
//
//   node test/spikes/terrain/s13/run.mjs [--hosts node,chrome] [--out <dir>]
//
// The checks run once (in the Node worker); the costs run in a Node worker thread and in a Web Worker of headless
// Chrome. Results: <out>/results.json and <out>/summary.md. A measurement: it exits 0 unless nothing could run.

import { Worker } from 'node:worker_threads';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { runPage, workerPage } from '../lib/browser.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const option = (name, fallback) => { const at = argv.indexOf(`--${name}`); return at >= 0 ? argv[at + 1] : fallback; };
const OUT = resolve(option('out', join(here, 'out', new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19))));
const HOSTS = option('hosts', 'node,chrome').split(',');
mkdirSync(OUT, { recursive: true });

const inNode = cfg => new Promise((res, rej) => {
    const w = new Worker(new URL('./worker-node.mjs', import.meta.url), { workerData: cfg });
    w.once('message', res); w.once('error', rej);
});
async function inChrome(cfg) {
    const r = await build({ entryPoints: [join(here, 'worker-entry.js')], bundle: true, format: 'iife', target: 'es2020', write: false, logLevel: 'silent' });
    writeFileSync(join(OUT, 'worker.js'), r.outputFiles[0].text);
    writeFileSync(join(OUT, 'page.html'), workerPage(cfg));
    const res = await runPage(OUT, 'page.html', { timeoutMs: 1800000 });
    if (res.code !== 0) throw new Error(`chrome: ${res.error ?? res.code}`);
    return JSON.parse(res.text);
}

const results = { hosts: {} };
for (const h of HOSTS) {
    process.stdout.write(`s13: ${h} … `);
    const t0 = Date.now();
    try {
        results.hosts[h] = h === 'node' ? await inNode({ check: true }) : await inChrome({ check: false });
        console.log(`${Date.now() - t0} ms`);
    } catch (e) { console.log(`failed: ${e.message}`); }
}
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));

const hosts = Object.keys(results.hosts), L = [], c = results.hosts.node?.check;
L.push(`# S13, the surface query — ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`, '');
for (const h of hosts) L.push(`- **${h}:** ${results.hosts[h].host}, ${results.hosts[h].ms} ms`);
if (c) {
    L.push('', '## Agreement (Node)', '', '| Query | Cases | Result |', '|---|---|---|');
    L.push(`| support, against the corners evaluated alone (edges, vertices, the diagonal, tile and column borders) | ${c.support.points} | ${c.support.differ} differ bit for bit; ${c.support.badNormals} bad normals |`);
    L.push(`| ray, against brute force over a box 2 m wider (random, grazing, steep, vertical, horizontal) | ${c.ray.rays} (${c.ray.hits} hits) | ${c.ray.differ} differ (t and canonical triangle) |`);
    L.push(`| contact, against brute force (clear, touching, penetrating; radii 0.3 to 8 m) | ${c.contact.spheres} (${c.contact.recoveries} below ground: recovery) | ${c.contact.differ} differ (depth and triangle) |`);
    L.push(`| touching spheres (centre at r along a face normal) | ${c.tangency.spheres} | ${c.tangency.readAsClear} read as clear, by at most ${c.tangency.largestGap.toExponential(1)} m; ${c.tangency.penetrating} into a neighbouring triangle, ${c.tangency.deepest.toExponential(1)} m |`);
    L.push(`| sweep, against the same test over a wider box | ${c.sweep.sweeps} (${c.sweep.hits} hits, ${c.sweep.startsOverlapped} starting overlapped) | ${c.sweep.differFromWiderBox} differ |`);
    L.push(`| sweep, against dense sampling (32 steps a radius) | ${c.sweep.sweeps} | ${c.sweep.missedByDense} missed; ${c.sweep.outsideDenseBracket} outside the bracket |`);
    L.push(`| sweep across a 3 m knife-edge ridge, 6 m a call, r = 0.3 and 1 m | ${c.sweep.ridge.sweeps} | ${c.sweep.ridge.hits} hit |`);
    L.push('', `The drawn triangle (f32 vertices, camera-relative) against the queried one: ${results.hosts.node.gap.map(g => `within ${g.worstMetres.toExponential(1)} m for a camera within ${g.cameraWithin} m`).join('; ')}.`);
}
L.push('', '## Cost a call (ns; warm: tiles cached)', '', `| Query | ${hosts.join(' | ')} |`, `|---|${hosts.map(() => '---').join('|')}|`);
const keys = Object.keys(results.hosts[hosts[0]].cost).filter(k => typeof results.hosts[hosts[0]].cost[k] === 'number');
for (const k of keys) L.push(`| ${k} | ${hosts.map(h => results.hosts[h].cost[k]).join(' | ')} |`);
L.push(`| supportColdMs (median / p95 / max) | ${hosts.map(h => { const q = results.hosts[h].cost.supportColdMs; return `${q.median} / ${q.p95} / ${q.max} ms`; }).join(' | ')} |`);
L.push('', '## A 60 Hz tick: the walker and 1,000 agents (ms: median / p95; tiles made a tick)', '', `| Agents over | Cache tiles | ${hosts.join(' | ')} |`, `|---|---|${hosts.map(() => '---').join('|')}|`);
results.hosts[hosts[0]].cost.ticks.forEach((t, k) => L.push(`| ${t.area} m | ${t.cache} | ${hosts.map(h => { const q = results.hosts[h].cost.ticks[k]; return `${q.medianMs} / ${q.p95Ms} ms; ${q.tilesMadePerTick} made (${q.ticks} ticks)`; }).join(' | ')} |`));
const md = L.join('\n');
writeFileSync(join(OUT, 'summary.md'), md);
console.log(`\n${md}\ns13: ${OUT}`);
