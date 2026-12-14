// CS0, a showcase district (docs/city-district-design.md §12): bundles page.mjs and runs it in headless Chrome.
//
//   node test/spikes/city/cs0/run.mjs shots   [--views avenue,street,towers,above,city,border] [--gpu amd|nvidia]
//   node test/spikes/city/cs0/run.mjs measure [--gpus amd,nvidia]
//
// shots: drive-page takes a 1920 × 1080 picture of each named view. measure: frame times along the 42 s flight, the
// city and the ground alone, on each GPU. Run `npm run build:lib` first. Output: cs0/out/<time>/ (git-ignored). A
// measurement: it exits 0 unless a page failed.

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { runPage } from '../../terrain/lib/browser.mjs';

const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, '..', '..', '..', '..');
const argv = process.argv.slice(2), mode = argv[0];
const option = (name, fallback) => { const at = argv.indexOf(`--${name}`); return at >= 0 ? argv[at + 1] : fallback; };
const OUT = resolve(option('out', join(here, 'out', new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19))));
mkdirSync(OUT, { recursive: true });

async function bundle(call) {
    const entry = `import { measure, view } from ${JSON.stringify(join(here, 'page.mjs').replace(/\\/g, '/'))};\n${call}`;
    const code = (await build({ stdin: { contents: entry, resolveDir: here, loader: 'js' }, bundle: true, format: 'esm', target: 'es2022', write: false, logLevel: 'silent' })).outputFiles[0].text;
    writeFileSync(join(OUT, 'cs0.js'), code);
    writeFileSync(join(OUT, 'page.html'), '<!doctype html><meta charset="utf-8"><title>CS0</title><body><script type="module" src="cs0.js"></script></body>');
}

if (mode === 'shots') {
    await bundle(`view().catch(e => console.error('CS0 failed: ' + (e && e.stack || e)));`);
    const views = option('views', 'avenue,street,towers,above,city,border').split(',');
    const steps = [{ waitFor: 'CS0 ready', timeout: 300 }];
    for (const v of views) steps.push({ eval: `cs0.show(${JSON.stringify(v)})` }, { shot: `${v}.png` });
    steps.push({ eval: 'JSON.stringify(cs0.errors)' }, { end: true });
    writeFileSync(join(OUT, 'actions.json'), JSON.stringify(steps, null, 1));
    const gpu = option('gpu', 'amd');
    const code = await new Promise(res => {
        const child = spawn(process.execPath, [join(root, 'test/gpu/drive-page.mjs'), '--serve', OUT, '/page.html', '--actions', join(OUT, 'actions.json'),
            '--out', OUT, '--width', '1920', '--height', '1080', '--timeout', '600', '--cdp-timeout', '600'],
        { cwd: root, stdio: 'inherit', env: { ...process.env, ...(gpu === 'nvidia' ? { NG_CHROME_FLAGS: '--force_high_performance_gpu' } : {}) } });
        child.on('close', res);
    });
    console.log(`shots: ${OUT}`);
    process.exitCode = code;
} else if (mode === 'measure') {
    await bundle(`measure().then(r => fetch('/result', { method: 'POST', body: JSON.stringify(r) }), e => fetch('/error', { method: 'POST', body: String((e && e.stack) || e) }));`);
    const results = {};
    let failed = 0;
    for (const gpu of option('gpus', 'amd,nvidia').split(',')) {
        process.stdout.write(`CS0 in Chrome on ${gpu} … `);
        const res = await runPage(OUT, 'page.html', { flags: ['--enable-unsafe-webgpu', ...(gpu === 'nvidia' ? ['--force_high_performance_gpu'] : [])], timeoutMs: 3600000 });
        if (res.code !== 0) { console.log(`failed: ${res.error}`); results[gpu] = { error: res.error }; failed++; continue; }
        const r = JSON.parse(res.text);
        results[gpu] = r;
        console.log(`${Math.round(res.ms / 1000)} s, on ${r.adapter}; ${r.stats.boxes} boxes, ${r.tiles.made} tiles (${Math.round(r.tiles.ms)} ms to make)`);
        for (const run of r.runs) console.log(`  ${run.run}: GPU ${run.gpu.p50} / ${run.gpu.p99} / ${run.gpu.max} ms (p50 / p99 / max), main thread ${run.cpu.p50} / ${run.cpu.p99} / ${run.cpu.max} ms`);
        if (r.gpuErrors.length) { console.log(`  WebGPU errors: ${r.gpuErrors.join('; ')}`); failed++; }
    }
    writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
    console.log(`results: ${OUT}`);
    process.exitCode = failed ? 1 : 0;
} else {
    console.error('usage: run.mjs shots | measure');
    process.exitCode = 2;
}
