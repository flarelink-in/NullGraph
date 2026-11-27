// E3.4's runner (docs/terrain-ride-design.md §4.4): the ride's budget.
//   EG4  under Node/Dawn, one child process a GPU (eg4.mjs): one worker keeps every tile ready before it is selected;
//   EG5  in headless Chrome on each GPU (eg5-page.mjs, bundled here): the ride's frame times at 1920 × 1080 within
//        D17, the terrain alone and with its shadows. Chrome picks the GTX 1650 only under --force_high_performance_gpu.
//
//   npm run test:terrain:ride [-- --only eg4|eg5] [--gpus amd,nvidia] [--frames N] [--out <dir>]
//   EG4's mutant knobs pass through (§5): --delta, --delay, --capacity, --evict.
//
// Long, and a timing run: AC power and closed apps first (docs/work/gotchas.md). Results go to
// test/out/terrain-ride/<time>/ (git-ignored). Exits 1 when a property fails.

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { runPage } from '../spikes/terrain/lib/browser.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const option = (name, fallback) => { const at = argv.indexOf(`--${name}`); return at >= 0 ? argv[at + 1] : fallback; };
const ONLY = option('only', null), GPUS = option('gpus', 'amd,nvidia').split(','), FRAMES = option('frames', null);
const EG5_RUNS = option('eg5-runs', null);                // 'alone', 'shadows' or both (the default)
// EG5's mutants (§5): --budget <ms> replaces D17 in the check (a check of the check); --heavy gives the terrain a
// material with a heavy loop
const BUDGET = option('budget', null), HEAVY = argv.includes('--heavy');
const OUT = resolve(option('out', join(here, '..', 'out', 'terrain-ride', new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19))));
const KNOBS = ['delta', 'delay', 'capacity', 'evict'].flatMap(k => option(k, null) === null ? [] : [`--${k}`, option(k, null)]);
const D17 = { amd: 33, nvidia: 16.7 };                       // ms a frame at 1080p in Chrome (Nekobin's D17, still open)
mkdirSync(OUT, { recursive: true });

const results = { started: new Date().toISOString(), eg4: {}, eg5: {} };
const failures = [];

// ---------------------------------------------------------------------------------------------------------------
async function eg4(gpu) {
    const json = join(OUT, `eg4-${gpu}.json`);
    const args = [join(here, 'eg4.mjs'), '--json', json, ...KNOBS, ...(FRAMES ? ['--frames', FRAMES] : [])];
    const code = await new Promise(res => {
        const child = spawn(process.execPath, args, { env: { ...process.env, NG_DAWN_FLAGS: `adapter=${gpu.toUpperCase()}` }, stdio: ['ignore', 'pipe', 'pipe'] });
        child.stdout.on('data', d => process.stdout.write(d));
        child.stderr.on('data', d => process.stderr.write(d));
        child.on('close', res);
    });
    let r = null;
    try { r = JSON.parse(readFileSync(json, 'utf8')); } catch { /* it failed before writing */ }
    results.eg4[gpu] = r ?? { error: `exit ${code}, no result` };
    if (!r) failures.push(`EG4 on ${gpu}: no result (exit ${code})`);
    else for (const [name, ok] of Object.entries(r.checks)) if (!ok) failures.push(`EG4 on ${gpu}: ${name}`);
}

async function eg5(gpu) {
    const dir = join(OUT, 'eg5');
    mkdirSync(dir, { recursive: true });
    const entry = `import { runEG5 } from ${JSON.stringify(join(here, 'eg5-page.mjs').replace(/\\/g, '/'))};
const q = new URLSearchParams(location.search), frames = q.has('frames') ? Number(q.get('frames')) : undefined;
runEG5({ ...(frames ? { frames } : {}), ...(q.has('runs') ? { runs: q.get('runs').split(',') } : {}), heavy: q.has('heavy') }).then(r => fetch('/result', { method: 'POST', body: JSON.stringify(r) }),
    e => fetch('/error', { method: 'POST', body: String((e && e.stack) || e) }));`;
    const code = (await build({ stdin: { contents: entry, resolveDir: here, loader: 'js' }, bundle: true, format: 'esm', target: 'es2022', write: false, logLevel: 'silent' })).outputFiles[0].text;
    writeFileSync(join(dir, 'eg5.js'), code);
    writeFileSync(join(dir, 'page.html'), '<!doctype html><meta charset="utf-8"><title>EG5</title><script type="module" src="eg5.js"></script>');
    const flags = ['--enable-unsafe-webgpu', ...(gpu === 'nvidia' ? ['--force_high_performance_gpu'] : [])];
    process.stdout.write(`EG5 in Chrome on ${gpu} … `);
    const query = [FRAMES ? `frames=${FRAMES}` : '', EG5_RUNS ? `runs=${EG5_RUNS}` : '', HEAVY ? 'heavy=1' : ''].filter(Boolean).join('&');
    const res = await runPage(dir, `page.html${query ? `?${query}` : ''}`, { flags, timeoutMs: 3600000 });
    if (res.code !== 0) { console.log(`failed: ${res.error}`); results.eg5[gpu] = { error: res.error }; failures.push(`EG5 on ${gpu}: ${res.error}`); return; }
    const r = JSON.parse(res.text);
    console.log(`${Math.round(res.ms / 1000)} s, on ${r.adapter}`);
    const want = gpu === 'nvidia' ? 'nvidia' : 'amd';
    r.checks = {};
    r.checks[`the page ran on the ${want} GPU`] = r.adapter.startsWith(want);
    for (const run of r.runs) {
        const name = run.shadows ? 'with shadows' : 'alone';
        const limit = BUDGET ? Number(BUDGET) : D17[gpu];
        r.checks[`P-R5 ${name}: p99 GPU ${run.gpu.p99.toFixed(2)} ms and main thread ${run.cpu.p99.toFixed(2)} ms within ${BUDGET ? 'the budget given' : 'D17'} (${limit} ms)`] = run.gpu.p99 <= limit && run.cpu.p99 <= limit && run.passReadsMissing === 0;
        console.log(`  ${name}: GPU passes ${run.gpu.p50.toFixed(2)} / ${run.gpu.p99.toFixed(2)} / ${run.gpu.max.toFixed(2)} ms (p50 / p99 / max), span ${run.span.p50.toFixed(2)} / ${run.span.p99.toFixed(2)} / ${run.span.max.toFixed(2)} ms, main thread ${run.cpu.p50.toFixed(2)} / ${run.cpu.p99.toFixed(2)} / ${run.cpu.max.toFixed(2)} ms; ${run.uploads.all} uploads, at most ${run.uploads.mostInOneFrame} in a frame`);
        console.log(`    worst GPU frames: ${run.worstFrames.gpu.map(w => `#${w.frame} ${w.gpu} ms (span ${w.span}; ${w.uploads} uploads; passes ${w.passes.join('/')})`).join(', ')}`);
        console.log(`    worst main-thread frames: ${run.worstFrames.cpu.map(w => `#${w.frame} ${w.cpu} ms (${w.uploads} uploads)`).join(', ')}`);
    }
    r.checks['no WebGPU error'] = r.gpuErrors.length === 0;
    for (const [name, ok] of Object.entries(r.checks)) { console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}`); if (!ok) failures.push(`EG5 on ${gpu}: ${name}`); }
    results.eg5[gpu] = r;
}

for (const gpu of GPUS) if (ONLY !== 'eg5') await eg4(gpu);
for (const gpu of GPUS) if (ONLY !== 'eg4') await eg5(gpu);

// ---------------------------------------------------------------------------------------------------------------
results.failures = failures;
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
const pct = x => (x * 100).toFixed(2) + '%', ms = x => x.toFixed(2);
const L = ['# E3.4, the ride\'s budget', '', `Run ${results.started}. ${failures.length ? `**${failures.length} failed**` : '**Every property holds.**'}`, ''];
if (Object.keys(results.eg4).length) {
    L.push('## EG4: one worker, every tile ready before it is selected', '', '| GPU | Late frames | Overflows | Tiles made (again) | Most resident | Least slack | Busy: mean / p99 / worst second | Holes, errors |', '|---|---|---|---|---|---|---|---|');
    for (const [gpu, r] of Object.entries(results.eg4)) {
        if (r.error) { L.push(`| ${gpu} | ${r.error} | | | | | | |`); continue; }
        L.push(`| ${gpu} | ${r.late.frames} | ${r.atlas.overflows} | ${r.tiles.made} (${r.tiles.rework}) | ${r.atlas.residentMax} of ${r.atlas.capacity} | ${r.slack.min?.toFixed(3)} s | ${pct(r.busy.mean)} / ${pct(r.busy.p99)} / ${pct(r.busy.max)} | ${r.holes.withHoles} of ${r.holes.framesDrawn}, ${r.gpuErrors.length} |`);
    }
    L.push('');
}
if (Object.keys(results.eg5).length) {
    L.push('## EG5: frame times at 1920 × 1080 in Chrome', '', 'GPU: the passes, summed (the design\'s G_f). Span: between the profiler\'s two marks, uploads and any other GPU work included.', '',
        '| GPU | Run | GPU passes ms: p50 / p99 / max | Span ms: p50 / p99 / max | Main thread ms: p50 / p99 / max | Share of D17 (p99) | Uploads (most in a frame) |', '|---|---|---|---|---|---|---|');
    for (const [gpu, r] of Object.entries(results.eg5)) {
        if (r.error) { L.push(`| ${gpu} | ${r.error} | | | | | |`); continue; }
        for (const run of r.runs) L.push(`| ${gpu} (${r.adapter}) | ${run.shadows ? 'with shadows' : 'alone'} | ${ms(run.gpu.p50)} / ${ms(run.gpu.p99)} / ${ms(run.gpu.max)} | ${ms(run.span.p50)} / ${ms(run.span.p99)} / ${ms(run.span.max)} | ${ms(run.cpu.p50)} / ${ms(run.cpu.p99)} / ${ms(run.cpu.max)} | ${pct(Math.max(run.gpu.p99, run.cpu.p99) / D17[gpu])} of ${D17[gpu]} ms | ${run.uploads.all} (${run.uploads.mostInOneFrame}) |`);
    }
    L.push('');
}
if (failures.length) L.push('## Failed', '', ...failures.map(f => `- ${f}`), '');
writeFileSync(join(OUT, 'summary.md'), L.join('\n'));
console.log(`\n${failures.length ? `${failures.length} failed:\n  ${failures.join('\n  ')}` : 'E3.4: every property holds.'}\nResults: ${OUT}`);
process.exitCode = failures.length ? 1 : 0;
