// CS8 (docs/city-deck-design.md §12, Y0.1): a deep stack of decks, built at spike grade from 1.3.9's district records
// by §6's rules (decks.mjs), drawn with null-graph/city/draw at night with fog and clustered lamps (page.mjs).
//
//   node test/spikes/city/cs8/run.mjs count   [--cells 0,0;1,1] (Node: boxes a column, the making's extra cost)
//   node test/spikes/city/cs8/run.mjs shots   [--views above,canyon,floor,deck,under,hall] [--gpu amd|nvidia] [--binning fixed|engine] [--prepass]
//   node test/spikes/city/cs8/run.mjs measure [--gpus amd,nvidia] [--flight all|cs9|above,deck] [--binning fixed|engine] [--prepass]
//                                             [--lamps on|off] [--loop stock|once]
//   node test/spikes/city/cs8/run.mjs joins   [--district 0,1] [--grow 0.0005] [--direction x,z] [--reversed] [--near m] [--snap] [--gpu amd|nvidia] (the slabs' joins, counted;
//                                             --snap: the shader normalizes the axis, the slabs placed with the axis as packed;
//                                             --precise: the row's axis word to f32, the smaller component in 29 bits)
//   node test/spikes/city/cs8/run.mjs bundle  (the page alone, to serve elsewhere)
//
// count lays out the 5 × 5 columns about each camera cell named and stacks the decks on them, cold, three times; it
// prints the boxes by kind, the decks' stacks, and what laying out and stacking cost. shots and measure bundle page.mjs
// and run it in Chrome as the showcase does. Run `npm run build:lib` first: everything imports dist/ through the
// package's own name. Output: cs8/out/<time>/ (git-ignored). A measurement: it exits 0 unless something failed.

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, '..', '..', '..', '..');
const argv = process.argv.slice(2), mode = argv[0];
const option = (name, fallback) => { const at = argv.indexOf(`--${name}`); return at >= 0 ? argv[at + 1] : fallback; };
const pageOptions = { binning: option('binning', 'fixed'), prepass: argv.includes('--prepass'), lamps: option('lamps', 'on') !== 'off', loop: option('loop', 'stock') };
const OUT = resolve(option('out', join(here, 'out', new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19))));
mkdirSync(OUT, { recursive: true });

async function count() {
    const { DistrictLayout } = await import('null-graph/city');
    const { packBoxes } = await import('null-graph/city/draw');
    const { ground, recipe, choices, decks, SEED } = await import('./recipe.mjs');
    const { DeckWorld } = await import('./decks.mjs');
    const L = ground.cellSize;
    const cells = option('cells', '0,0;1,1;-1,0').split(';').map(s => s.split(',').map(Number));
    const make = () => new DistrictLayout({ recipe, seed: SEED, ground: { recipe: ground, stamps: () => [] }, choices });
    const results = [];
    for (const [cx, cz] of cells) {
        const columns = [];
        for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) columns.push({ x: BigInt(cx + dx), z: BigInt(cz + dz) });
        // four cold runs: slice 2's 25 columns alone, then the same columns from a fresh layout with the decks, with the
        // lamps (runs 0, 1) and without (2, 3); the least of each pair is reported
        const runs = [];
        let world, made, lamps = 0;
        for (let r = 0; r < 4; r++) {
            const layout = make();
            const t0 = performance.now();
            let plain = 0;
            for (const c of columns) plain += layout.cell(c).boxes.length;
            const t1 = performance.now();
            world = new DeckWorld({ layout: make(), recipe, ground, seed: SEED, decks: { ...decks, lamps: r < 2 ? decks.lamps : null } });
            const t2 = performance.now();
            made = columns.map(c => world.column(c));
            if (r === 0) for (const d of world.districts.values()) if (d) lamps += d.counts.lamps;
            const t3 = performance.now();
            let packMs = 0, rows = 0;
            for (const o of made) { const p0 = performance.now(); packBoxes(o.boxes, L); packMs += performance.now() - p0; rows += o.boxes.length; }
            runs.push({ plainMs: t1 - t0, plain, worldMs: t3 - t2, cellsMs: world.ms.cells, decksMs: world.ms.decks, cellsRead: world.cells.size, packMs, rows });
        }
        const least = (k, rs) => +Math.min(...rs.map(r => r[k])).toFixed(1);
        const lit = runs.slice(0, 2), dark = runs.slice(2);
        const by = { massing: 0, bases: 0, slabs: 0, pillars: 0 };
        let most = 0, mostAt = '';
        for (const o of made) {
            for (const k in by) by[k] += o.counts[k];
            if (o.boxes.length > most) { most = o.boxes.length; mostAt = `${o.column.x},${o.column.z}`; }
        }
        const ds = [...world.districts.values()].filter(Boolean);
        const r = { cell: [cx, cz], columns: columns.length, plain: runs[0].plain, rows: runs[0].rows, by, most, mostAt,
            plainMs: least('plainMs', runs), cellsRead: runs[0].cellsRead, cellsMs: least('cellsMs', runs), packMs: least('packMs', runs),
            decksMs: least('decksMs', lit), decksMsNoLamps: least('decksMs', dark), worldMs: least('worldMs', lit), decked: ds.length,
            lamps,
            districts: ds.map(d => ({ d: d.name, grid: d.grid, h0: +d.h0.toFixed(2), kLo: d.kLo, kHi: d.kHi, Ytop: +d.Ytop.toFixed(2),
                lines: [d.A.length, d.B.length], crossings: d.crossings, blocks: d.blocks, canyons: d.canyons.length, halls: d.halls.length,
                bridges: d.bridges, skipped: d.skipped, ...d.counts })) };
        results.push(r);
        console.log(`cell (${cx}, ${cz}), ${r.columns} columns: ${r.plain} boxes in slice 2's layout, ${r.rows} with the decks ` +
            `(massing ${by.massing}, bases ${by.bases}, slabs ${by.slabs}, pillars ${by.pillars}); most in a column ${most} (${mostAt})`);
        console.log(`  slice 2 alone, cold: ${r.plainMs} ms. With the decks: ${r.cellsRead} columns laid out (each decked district reads every column ` +
            `its cell reaches) in ${r.cellsMs} ms; ${r.decked} districts stacked in ${r.decksMs} ms with the lamps (${r.lamps} of them), ` +
            `${r.decksMsNoLamps} ms without; packed ${r.packMs} ms`);
        for (const d of r.districts) {
            console.log(`  district ${d.d} grid ${d.grid}: h0 ${d.h0} m, decks ${d.kLo}–${d.kHi} (top ${d.Ytop} m), lines ${d.lines.join(' × ')}, ` +
                `${d.crossings} crossings' heights, ${d.blocks} blocks, ${d.canyons} canyons, ${d.bridges} bridge ends, ${d.halls} halls; ` +
                `${d.streetSlabs} street slabs, ${d.slabs - d.streetSlabs} hall slabs, ${d.pillars} pillars, ${d.bases} bases; ${d.skipped} segments without a line`);
        }
    }
    writeFileSync(join(OUT, 'count.json'), JSON.stringify(results, null, 2));
    console.log(`count: ${OUT}`);
}

async function bundle(call, { normalize = false, precise = false } = {}) {
    const { build } = await import('esbuild');
    const entry = `import { measure, view, cracks } from ${JSON.stringify(join(here, 'page.mjs').replace(/\\/g, '/'))};\n${call}`;
    let code = (await build({ stdin: { contents: entry, resolveDir: here, loader: 'js' }, bundle: true, format: 'esm', target: 'es2022', write: false, logLevel: 'silent' })).outputFiles[0].text;
    // CS8's joins: the draw's vertex shader with the unpacked axis normalized, a remedy tried (the library's is not)
    if (normalize) {
        const from = 'let d = unpack2x16snorm(r.axis);\n    let face = vi / 6u;';
        if (code.split(from).length !== 2) throw new Error('cs8: the box vertex shader\'s axis line is not where it was');
        code = code.replace(from, 'let d = normalize(unpack2x16snorm(r.axis));\n    let face = vi / 6u;');
    }
    // CS8's joins: the axis word read as page.mjs's preciseAxis writes it, in the cull and in the box's vertices
    if (precise) {
        const from = 'let d = unpack2x16snorm(r.axis);';
        if (code.split(from).length !== 3) throw new Error('cs8: the draw\'s two axis reads are not where they were');
        code = code.split(from).join('let cs8w = r.axis; let cs8s = f32(cs8w & 0x1fffffffu) * (0.7071067811865476 / 536870911.0); '
            + 'let cs8l = sqrt(max(1.0 - cs8s * cs8s, 0.0)); var d = select(vec2f(cs8s, cs8l), vec2f(cs8l, cs8s), (cs8w & 0x20000000u) != 0u); '
            + 'd = d * vec2f(select(1.0, -1.0, (cs8w & 0x40000000u) != 0u), select(1.0, -1.0, (cs8w & 0x80000000u) != 0u));');
    }
    writeFileSync(join(OUT, 'cs8.js'), code);
    writeFileSync(join(OUT, 'page.html'), '<!doctype html><meta charset="utf-8"><title>null-graph: CS8, the decks</title><body><script type="module" src="cs8.js"></script></body>');
}

if (mode === 'count') {
    await count();
} else if (mode === 'joins') {
    const district = option('district', '0,0'), grow = Number(option('grow', '0'));
    const direction = option('direction', null)?.split(',').map(Number) ?? null;
    const reversed = process.argv.includes('--reversed'), near = Number(option('near', '0.05')), snap = process.argv.includes('--snap');
    const precise = process.argv.includes('--precise');
    await bundle(`cracks(${JSON.stringify({ district, grow, direction, reversed, near, snap, precise })}).catch(e => console.error('cs8 failed: ' + (e && e.stack || e)));`, { normalize: snap, precise });
    const views = option('views', 'up,crossing,under-u,under-v,over-u,over-v,end-below,end-above,tee-below,tee-above').split(',');
    const steps = [{ waitFor: 'cs8 joins ready', timeout: 600 }];
    for (const v of views) steps.push({ eval: `cs8.show(${JSON.stringify(v)})` }, { waitFor: `shown ${v}`, timeout: 300 }, { shot: `${v}.png` });
    steps.push({ eval: 'JSON.stringify(cs8.errors)' }, { end: true });
    writeFileSync(join(OUT, 'actions.json'), JSON.stringify(steps, null, 1));
    const gpu = option('gpu', 'amd');
    const code = await new Promise(res => {
        const child = spawn(process.execPath, [join(root, 'test/gpu/drive-page.mjs'), '--serve', OUT, '/page.html', '--actions', join(OUT, 'actions.json'),
            '--out', OUT, '--width', '1920', '--height', '1080', '--timeout', '900', '--cdp-timeout', '900'],
        { cwd: root, stdio: 'inherit', env: { ...process.env, ...(gpu === 'nvidia' ? { NG_CHROME_FLAGS: '--force_high_performance_gpu' } : {}) } });
        child.on('close', res);
    });
    // a join's gap: a magenta pixel with a slab's white within 2 pixels on both sides, across or up and down
    const { execFileSync } = await import('node:child_process');
    console.log(execFileSync('python', [join(here, 'joins.py'), OUT, ...views], { encoding: 'utf8' }).trim());
    process.exitCode = code;
} else if (mode === 'bundle') {
    await bundle(`view(${JSON.stringify(pageOptions)}).catch(e => console.error('cs8 failed: ' + (e && e.stack || e)));`);
    console.log(`bundled: ${OUT} (serve it and open page.html)`);
} else if (mode === 'shots') {
    await bundle(`view(${JSON.stringify(pageOptions)}).catch(e => console.error('cs8 failed: ' + (e && e.stack || e)));`);
    const views = option('views', 'above,canyon,floor,deck,under,hall').split(',');
    const steps = [{ waitFor: 'cs8 ready', timeout: 600 }];
    for (const v of views) steps.push({ eval: `cs8.show(${JSON.stringify(v)})` }, { waitFor: `shown ${v}`, timeout: 300 }, { shot: `${v.replace(/[#@]/g, '-')}.png` });
    steps.push({ eval: 'JSON.stringify(cs8.errors)' }, { end: true });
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
    const { runPage } = await import('../../terrain/lib/browser.mjs');
    const flight = option('flight', 'all');
    await bundle(`measure(${JSON.stringify({ flight, ...pageOptions })}).then(r => fetch('/result', { method: 'POST', body: JSON.stringify(r) }), e => fetch('/error', { method: 'POST', body: String((e && e.stack) || e) }));`);
    const results = {};
    let failed = 0;
    for (const gpu of option('gpus', 'amd,nvidia').split(',')) {
        process.stdout.write(`CS8 (${flight}; binning ${pageOptions.binning}, lamps ${pageOptions.lamps ? pageOptions.loop : 'off'}${pageOptions.prepass ? ', pre-pass' : ''}) in Chrome on ${gpu} … `);
        const res = await runPage(OUT, 'page.html', { flags: ['--enable-unsafe-webgpu', '--enable-precise-memory-info', ...(gpu === 'nvidia' ? ['--force_high_performance_gpu'] : [])], timeoutMs: 3600000 });
        if (res.code !== 0) { console.log(`failed: ${res.error}`); results[gpu] = { error: res.error }; failed++; continue; }
        const r = JSON.parse(res.text);
        results[gpu] = r;
        console.log(`${Math.round(res.ms / 1000)} s, on ${r.adapter}; ${r.districts} districts decked, ${r.lampsMade} lamps; made in ${r.made_ms} ms (world ${JSON.stringify(r.world_ms)}, tiles ${JSON.stringify(r.tiles)})`);
        for (const [name, seg] of Object.entries(r.segments)) {
            console.log(`  ${name.padEnd(8)} GPU ${seg.gpu.p50} / ${seg.gpu.p99} / ${seg.gpu.max} ms (p50 / p99 / max); ${seg.stats.boxes} boxes held, drawn ${JSON.stringify(seg.drawn)}; lamps ${seg.lamps.lit} of ${seg.lamps.reach}`);
            console.log(`           ` + Object.entries(seg.parts).map(([k, s]) => `${k} ${s.p50}`).join(', '));
        }
        console.log(`  main thread ${r.cpu.p50} / ${r.cpu.p99} / ${r.cpu.max} ms; ${r.crossings.length} cells crossed: ` +
            r.crossings.map(c => `${c.t} s: update ${c.update} ms (decks ${c.decks}, pack ${c.pack}, set ${c.set} for ${c.setBoxes} boxes)`).join('; '));
        if (r.gpuErrors.length) { console.log(`  WebGPU errors: ${r.gpuErrors.join('; ')}`); failed++; }
    }
    writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
    console.log(`results: ${OUT}`);
    process.exitCode = failed ? 1 : 0;
} else {
    console.error('usage: run.mjs count | shots | measure | bundle');
    process.exitCode = 2;
}
