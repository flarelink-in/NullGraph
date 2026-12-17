// The showcase page (docs/city-district-design.md, Q8): bundles page.mjs with the city guide's district example, taken
// from docs/api/city.md as DH16 takes it, and runs it in headless Chrome.
//
//   node test/spikes/city/showcase/run.mjs shots   [--views avenue,street,towers,among,skyline,above,city] [--gpu amd|nvidia]
//   node test/spikes/city/showcase/run.mjs measure [--gpus amd,nvidia]
//   node test/spikes/city/showcase/run.mjs bundle  (the page alone, to serve elsewhere)
//
// shots: drive-page takes a 1920 × 1080 picture of each named view; `name@1` draws it that dark (0 day, 1 night; the
// views default to 0.65, dusk). measure: frame times along the 42 s flight on each GPU, the GPU's by pass and the main
// thread's (the guide's update and the cells crossed among them). Run `npm run build:lib`
// first: the page imports dist/ through the package's own name, as a game imports null-graph. Output:
// showcase/out/<time>/ (git-ignored). A look and a measurement: it exits 0 unless a page failed.

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { runPage } from '../../terrain/lib/browser.mjs';

const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, '..', '..', '..', '..');
const argv = process.argv.slice(2), mode = argv[0];
const option = (name, fallback) => { const at = argv.indexOf(`--${name}`); return at >= 0 ? argv[at + 1] : fallback; };
const OUT = resolve(option('out', join(here, 'out', new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19))));
mkdirSync(OUT, { recursive: true });

/** `guide:district`: the guide's one block holding cityInScene, as written (DH16 type-checks and runs the same). */
const guide = {
    name: 'guide',
    setup(b) {
        b.onResolve({ filter: /^guide:district$/ }, () => ({ path: 'district.ts', namespace: 'guide' }));
        b.onLoad({ filter: /.*/, namespace: 'guide' }, () => {
            const text = readFileSync(join(root, 'docs', 'api', 'city.md'), 'utf8');
            const found = [...text.matchAll(/```ts\r?\n([\s\S]*?)```/g)].map(m => m[1]).filter(s => s.includes('export async function cityInScene('));
            if (found.length !== 1) throw new Error(`docs/api/city.md holds ${found.length} cityInScene examples; the showcase draws the one`);
            writeFileSync(join(OUT, 'guide-district.ts'), found[0]);
            return { contents: found[0], loader: 'ts', resolveDir: root };
        });
    },
};

async function bundle(call) {
    const entry = `import { measure, view } from ${JSON.stringify(join(here, 'page.mjs').replace(/\\/g, '/'))};\n${call}`;
    const code = (await build({ stdin: { contents: entry, resolveDir: here, loader: 'js' }, bundle: true, format: 'esm', target: 'es2022', write: false, logLevel: 'silent', plugins: [guide] })).outputFiles[0].text;
    writeFileSync(join(OUT, 'showcase.js'), code);
    writeFileSync(join(OUT, 'page.html'), '<!doctype html><meta charset="utf-8"><title>null-graph: a district at dusk</title><body><script type="module" src="showcase.js"></script></body>');
}

if (mode === 'bundle') {
    await bundle(`view().catch(e => console.error('showcase failed: ' + (e && e.stack || e)));`);
    console.log(`bundled: ${OUT} (serve it and open page.html)`);
} else if (mode === 'shots') {
    await bundle(`view().catch(e => console.error('showcase failed: ' + (e && e.stack || e)));`);
    const views = option('views', 'avenue,street,towers,among,skyline,above,city').split(',');
    const steps = [{ waitFor: 'showcase ready', timeout: 300 }];
    for (const v of views) {
        const [name, dark] = v.split('@');
        steps.push({ eval: `showcase.show(${JSON.stringify(name)}${dark ? `, ${Number(dark)}` : ''})` }, { shot: `${v.replace('@', '-')}.png` });
    }
    steps.push({ eval: 'JSON.stringify(showcase.errors)' }, { end: true });
    writeFileSync(join(OUT, 'actions.json'), JSON.stringify(steps, null, 1));
    const gpu = option('gpu', 'amd');
    const code = await new Promise(res => {
        const child = spawn(process.execPath, [join(root, 'test/gpu/drive-page.mjs'), '--serve', OUT, '/page.html', '--actions', join(OUT, 'actions.json'),
            '--out', OUT, '--width', '1920', '--height', '1080', '--timeout', '900', '--cdp-timeout', '900'],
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
        process.stdout.write(`the showcase in Chrome on ${gpu} … `);
        const res = await runPage(OUT, 'page.html', { flags: ['--enable-unsafe-webgpu', '--enable-precise-memory-info', ...(gpu === 'nvidia' ? ['--force_high_performance_gpu'] : [])], timeoutMs: 3600000 });
        if (res.code !== 0) { console.log(`failed: ${res.error}`); results[gpu] = { error: res.error }; failed++; continue; }
        const r = JSON.parse(res.text);
        results[gpu] = r;
        console.log(`${Math.round(res.ms / 1000)} s, on ${r.adapter}; ${r.stats.columns} columns, ${r.stats.boxes} boxes; ${r.tiles.made} tiles (${r.tiles.ms} ms to make); columns laid out in ${r.lay_ms} ms`);
        console.log(`  GPU ${r.gpu.p50} / ${r.gpu.p99} / ${r.gpu.max} ms (p50 / p99 / max), main thread ${r.cpu.p50} / ${r.cpu.p99} / ${r.cpu.max} ms, the guide's update in it ${r.update.p50} / ${r.update.p99} / ${r.update.max} ms`);
        for (const [part, s] of Object.entries(r.parts)) console.log(`    ${part.padEnd(10)} ${s.p50} / ${s.p99} / ${s.max} ms`);
        console.log(`  ${r.crossings.length} cells crossed: ${r.crossings.map(c => `${c.t} s main ${c.cpu} ms (update ${c.update}: packBoxes ${c.pack} and setColumn ${c.set} for ${c.setBoxes} boxes, removeColumn ${c.remove}; heap ${c.heapMB} MB, shrunk ${c.heapShrunkMB} MB in a packing)`).join('; ')}`);
        if (r.gpuErrors.length) { console.log(`  WebGPU errors: ${r.gpuErrors.join('; ')}`); failed++; }
    }
    writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
    console.log(`results: ${OUT}`);
    process.exitCode = failed ? 1 : 0;
} else {
    console.error('usage: run.mjs shots | measure | bundle');
    process.exitCode = 2;
}
