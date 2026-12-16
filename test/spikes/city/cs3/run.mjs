// CS3, drawing (docs/city-district-design.md §12): bundles page.mjs and times it in headless Chrome on each GPU.
//
//   node test/spikes/city/cs3/run.mjs [--radii 6500,9000] [--gpus amd,nvidia] [--flight 1] [--paths plain,frustum,hiz]
//   (and city: null-graph/city/draw, G3's path, added 2026-12-16: --paths plain,frustum,city)
//
// Each radius is a city of that many metres (CS0's generator): about 120,000 boxes at 6,500 m and 230,000 at 9,000 m.
// Run `npm run build:lib` first. Output: cs3/out/<time>/ (git-ignored). A measurement: exits 0 unless a page failed.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { runPage } from '../../terrain/lib/browser.mjs';
import { encodePNG } from '../../../gpu/png.mjs';

const here = dirname(fileURLToPath(import.meta.url)), argv = process.argv.slice(2);
const option = (name, fallback) => { const at = argv.indexOf(`--${name}`); return at >= 0 ? argv[at + 1] : fallback; };
const OUT = resolve(option('out', join(here, 'out', new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19))));
mkdirSync(OUT, { recursive: true });

const entry = `import { measure } from ${JSON.stringify(join(here, 'page.mjs').replace(/\\/g, '/'))};
const q = new URLSearchParams(location.search);
measure({ radius: Number(q.get('radius')), flight: Number(q.get('flight') ?? 1), paths: (q.get('paths') ?? 'plain,frustum,hiz').split(',') })
    .then(r => fetch('/result', { method: 'POST', body: JSON.stringify(r) }), e => fetch('/error', { method: 'POST', body: String((e && e.stack) || e) }));`;
const code = (await build({ stdin: { contents: entry, resolveDir: here, loader: 'js' }, bundle: true, format: 'esm', target: 'es2022', write: false, logLevel: 'silent' })).outputFiles[0].text;
writeFileSync(join(OUT, 'cs3.js'), code);
writeFileSync(join(OUT, 'page.html'), '<!doctype html><meta charset="utf-8"><title>CS3</title><script type="module" src="cs3.js"></script>');

const results = [];
let failed = 0;
for (const radius of option('radii', '6500,9000').split(',').map(Number)) for (const gpu of option('gpus', 'amd,nvidia').split(',')) {
    process.stdout.write(`CS3 at ${radius} m on ${gpu} … `);
    const res = await runPage(OUT, `page.html?settle=${option('settle', 3)}&w=${option('w', 2048)}&h=${option('h', 1152)}&radius=${radius}&flight=${option('flight', 1)}&paths=${option('paths', 'plain,frustum,hiz')}`,
        { flags: ['--enable-unsafe-webgpu', ...(gpu === 'nvidia' ? ['--force_high_performance_gpu'] : [])], timeoutMs: 3600000 });
    if (res.code !== 0) { console.log(`failed: ${res.error}`); results.push({ radius, gpu, error: res.error }); failed++; continue; }
    const r = JSON.parse(res.text);
    for (const run of r.runs) {
        const p = run.picture;
        writeFileSync(join(OUT, `${radius}-${gpu}-${run.path}.png`), encodePNG(new Uint8Array(Buffer.from(p.rgba, 'base64')), p.width, p.height));
        delete p.rgba;
    }
    results.push({ gpu, ...r });
    console.log(`${Math.round(res.ms / 1000)} s on ${r.adapter}: ${r.boxes} boxes (made in ${r.madeMs} ms), ${r.tiles.made} tiles`);
    for (const run of r.runs) if (run.path === 'city') console.log(`  city: ${run.columns} columns in ${run.draws} draw(s), ${run.pages} pages, set in ${run.setMs} ms; ${run.drawn} boxes drawn in the picture's frame`);
    for (const run of r.runs) console.log(`  ${run.path.padEnd(8)} GPU ${run.gpu.p50} / ${run.gpu.p99} / ${run.gpu.max} ms (boxes pass ${run.boxesPass.p50} / ${run.boxesPass.p99}, culls ${run.culls.p50} / ${run.culls.p99}); main thread ${run.cpu.p50} / ${run.cpu.p99} / ${run.cpu.max}; rebase ${run.rebase.p50} / ${run.rebase.max} ms (${run.rebase.frames}); picture mean ${run.picture.mean}, ${(run.picture.differFromPlain * 100).toFixed(2)} % of pixels differ from plain`);
    if (r.gpuErrors.length) { console.log(`  WebGPU errors: ${r.gpuErrors.slice(0, 3).join(' | ')}`); failed++; }
}
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
console.log(`results: ${OUT}`);
process.exitCode = failed ? 1 : 0;
