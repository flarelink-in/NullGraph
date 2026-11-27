// Spike S12 of docs/terrain-design.md (E0.1): part one, the model (model.mjs); part two, the GPU (this file).
//
//   node test/spikes/terrain/s12/run.mjs [--hosts node-amd,node-nvidia,chrome] [--flights 6] [--frames 120] [--out <dir>]
//
// Runs gpu.js under Node/Dawn on each named adapter and in headless Chrome (its default adapter), then writes
// <out>/results.json and <out>/summary.md. A measurement: it exits 0 unless nothing could run.

import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { runPage } from '../lib/browser.mjs';
import { encodePNG } from '../lib/png.js';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const option = (name, fallback) => { const at = argv.indexOf(`--${name}`); return at >= 0 ? argv[at + 1] : fallback; };
const OUT = resolve(option('out', join(here, 'out', new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19))));
const HOSTS = option('hosts', 'node-amd,node-nvidia,chrome').split(',');
const cfg = { flights: Number(option('flights', 6)), frames: Number(option('frames', 120)), snapshot: Number(option('snapshot', 300)), timingRounds: Number(option('timing-rounds', 1)) };
mkdirSync(OUT, { recursive: true });

const results = {};
for (const h of HOSTS) {
    process.stdout.write(`s12: ${h} … `);
    const t0 = Date.now();
    try {
        if (h.startsWith('node-')) {
            const adapter = h === 'node-amd' ? 'AMD' : 'NVIDIA';
            const r = spawnSync(process.execPath, [join(here, 'gpu-node.mjs'), JSON.stringify(cfg)], {
                env: { ...process.env, NG_DAWN_FLAGS: `adapter=${adapter}` }, encoding: 'utf8', maxBuffer: 64 << 20, timeout: 3600000 });
            if (r.status !== 0) throw new Error(`exit ${r.status}: ${(r.stderr || '').trim().split('\n').slice(-4).join(' | ')}`);
            results[h] = JSON.parse(r.stdout);
        } else {
            const b = await build({ entryPoints: [join(here, 'gpu.js')], bundle: true, format: 'esm', target: 'es2022', write: false, logLevel: 'silent' });
            writeFileSync(join(OUT, 'gpu.bundle.js'), b.outputFiles[0].text);
            writeFileSync(join(OUT, 'page.html'), `<!doctype html><meta charset="utf-8"><title>S12</title><script type="module">
import { runGpu } from './gpu.bundle.js';
runGpu(${JSON.stringify(cfg)}).then(r => fetch('/result', { method: 'POST', body: JSON.stringify(r) }), e => fetch('/error', { method: 'POST', body: String(e && e.stack || e) }));
</script>`);
            const r = await runPage(OUT, 'page.html', { flags: ['--enable-unsafe-webgpu', ...(h === 'chrome-nvidia' ? ['--force_high_performance_gpu'] : [])], timeoutMs: 3600000 });
            if (r.code !== 0) throw new Error(r.error ?? `exit ${r.code}`);
            results[h] = JSON.parse(r.text);
        }
        console.log(`${Date.now() - t0} ms`);
    } catch (e) { console.log(`failed: ${e.message}`); }
}
for (const [h, r] of Object.entries(results)) {
    for (const [name, b64] of Object.entries(r.snapshots ?? {})) {
        const px = Buffer.from(b64, 'base64'), [w, hh] = r.size, rgb = new Uint8Array(w * hh * 3);
        for (let k = 0; k < w * hh; k++) { rgb[k * 3] = px[k * 4]; rgb[k * 3 + 1] = px[k * 4 + 1]; rgb[k * 3 + 2] = px[k * 4 + 2]; }
        writeFileSync(join(OUT, `snapshot-${h}-${name.replace(/[^a-z]+/g, '-')}.png`), encodePNG(w, hh, rgb));
    }
    delete r.snapshots;
}
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
const hosts = Object.keys(results), L = [];
L.push(`# S12 part two, the GPU — ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`, '');
for (const h of hosts) {
    const r = results[h];
    L.push(`- **${h}:** ${r.adapter.vendor ?? ''} ${r.adapter.architecture ?? ''} ${r.adapter.description ?? r.adapter.device ?? ''}; ${r.frames} frames over ${r.flights} flights; ` +
        `${r.drawnLeavesPerFrame} tiles drawn a frame; ${r.tilesGenerated} tiles made (${r.generationMs} ms), ${r.uploads} uploads; selection ${r.selectMsPerCall} ms a call; ` +
        `sky pixels (magenta reaching the top row, not counted as holes): ${r.skyPixels}; errors: ${r.errors.length + (r.deviceEvents?.length ?? 0)}`);
}
L.push('', '| Variant | ' + hosts.map(h => `${h}: frames with holes / frames, hole pixels (worst frame)`).join(' | ') + ' |', `|---|${hosts.map(() => '---').join('|')}|`);
for (const v of Object.keys(results[hosts[0]]?.variants ?? {})) {
    L.push(`| ${v} | ${hosts.map(h => { const t = results[h].variants[v]; return `${t.framesWithHoles} / ${t.frames}, ${t.pixels} (${t.worst})`; }).join(' | ')} |`);
}
L.push('', '| GPU time at 1080p, the full scheme (8 draws in one timed pass, per draw) | ' + hosts.map(h => h).join(' | ') + ' |', `|---|${hosts.map(() => '---').join('|')}|`);
L.push(`| median / max ms; tiles; triangles | ${hosts.map(h => { const g = results[h].gpuMs; return g ? `${g.median.toFixed(3)} / ${g.max.toFixed(3)} ms; ${g.leaves}; ${g.triangles.toLocaleString('en-US')}` : 'no timestamps'; }).join(' | ')} |`);
const md = L.join('\n');
writeFileSync(join(OUT, 'summary.md'), md);
console.log(`\n${md}\ns12: ${OUT}`);
