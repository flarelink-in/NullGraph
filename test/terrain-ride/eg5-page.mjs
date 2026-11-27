// EG5's page (docs/terrain-ride-design.md §4.3), bundled by run.mjs: the ride's frame times in Chrome at 1920 × 1080.
//
// Tiles are made in the page, outside the timed region, when the cover first wants them (EG4 owns making them on
// time). Timed on the main thread (C): the uploads and evictions that frame, view(), the shadows' update, render().
// Timed on the GPU (G): each pass, summed (the design's G_f); the span between GPUProfiler's two marks is recorded
// beside it. Frames run back to back,
// each after the previous one's GPU work and its read, after a warm-up. Run twice: the terrain alone, and with a
// ShadowSystem (4 cascades of 2,048 texels) that the terrain casts into and receives.

import { NullGraph, Camera } from '../../dist/index.js';
import * as T from '../../dist/terrain.js';
import { TerrainDraw, selectTiles, terrainRanges } from '../../dist/terrain-draw.js';
import { ShadowSystem } from '../../dist/shadows.js';
import { GPUProfiler } from '../../dist/profiler.js';
import * as R from './ride.mjs';

const W = 1920, H = 1080, CAPACITY = 256;
// EG5's mutant (§5): a material with a heavy loop, to see the GPU measure catch a real cost
const HEAVY = 'fn terrainColor(p: vec3f, n: vec3f, w: vec4f) -> vec3f { var a = 0.0; for (var k = 0; k < 3000; k++) { a = fract(a + sin(f32(k) * 0.37 + p.x)); } return vec3f(0.3 + 0.2 * a, 0.5, 0.3) * terrainShadow(p); }';

async function ride(engine, screen, { withShadows, frames, warmup, heavy }) {
    const device = engine.device, DT = 1 / R.FPS;
    const recipe = R.rideRecipe(), src = R.rideSource(), ranges = terrainRanges(R.K);
    const boundsOf = new Map();
    const bounds = c => { const k = `${c.x},${c.z}`; let b = boundsOf.get(k); if (!b) { b = T.columnBounds(recipe, src, c); boundsOf.set(k, b); } return b; };
    const cover = R.makeCover(selectTiles, { ranges, radius: 1, bounds });
    const path = R.makePath();
    let shadows = null;
    if (withShadows) {
        shadows = new ShadowSystem(engine, { cascades: 4, resolution: 2048, shadowDistance: 400 });
        shadows.setLight([-0.5, -0.8, -0.3]);
    }
    const draw = await TerrainDraw.create(engine, screen, { recipe, atlasTiles: CAPACITY, ...(shadows ? { shadows } : {}), ...(heavy ? { material: { wgsl: HEAVY } } : {}) });
    if (shadows) await draw.casters(shadows);
    const camera = new Camera(60, W / H, 0.25, 6000);
    const profiler = new GPUProfiler(device);
    if (!profiler.supported) throw new Error('EG5: this device has no timestamp-query');
    profiler.track(screen, 'terrain');
    const cascades = shadows ? [0, 1, 2, 3].map(k => shadows.getCascade(k).pass) : [];
    cascades.forEach((p, k) => profiler.track(p, `cascade ${k}`));

    const made = new Map(), resident = new Map();      // name → tile; name → last frame wanted
    const G = [], C = [], perPass = cascades.length ? [[], [], [], [], []] : [[]];
    let uploadsMax = 0, uploadsAll = 0, missingGPU = 0;
    const rows = [];                                   // a row a timed frame, for the worst frames
    const S = [];                                      // the span between the profiler's marks, a frame
    for (let f = -warmup; f < frames; f++) {
        const t = Math.max(0, f) * DT, c = path(R.SPEED * t), n = path(R.SPEED * (t + DT));
        const u = [n[0] - c[0], 0, n[2] - c[2]], l = Math.hypot(u[0], u[2]) || 1;
        const { all } = cover(c);
        // untimed: the tiles this frame wants, made (EG4 owns making them in time)
        for (const [name, key] of all) if (!made.has(name)) made.set(name, T.makeTile(recipe, R.SEED, src, key));
        const { cell, local } = R.toCell(c);
        const c0 = performance.now();
        let uploads = 0;
        for (const [name] of all) {
            if (resident.has(name)) { resident.set(name, f); continue; }
            if (resident.size >= CAPACITY) {
                let victim = null;
                for (const [m, w] of resident) if (!all.has(m) && (!victim || w < victim[1])) victim = [m, w];
                if (!victim) throw new Error(`EG5: the atlas's ${CAPACITY} tiles are all wanted at frame ${f}`);
                draw.removeTile(made.get(victim[0]).key); resident.delete(victim[0]);
            }
            draw.setTile(made.get(name)); resident.set(name, f); uploads++;
        }
        draw.view(cell, local);
        camera.updateView(local, [local[0] + u[0] / l, local[1] - Math.tan(8 * Math.PI / 180), local[2] + u[2] / l]);
        engine.updateCamera(camera);
        if (shadows) shadows.update(camera);
        profiler.begin();
        engine.render(shadows ? [...shadows.getPasses(), screen] : [screen]);
        let frameMs = 0;
        const read = new Promise(res => profiler.end(ms => { frameMs = ms; }, timings => res(timings)));
        const cpu = performance.now() - c0;
        const timings = await read;
        if (f < 0) continue;
        // G is the design's G_f: the frame's passes, summed. The span between the profiler's two marks is recorded
        // too: it also holds the uploads' copies and any time the GPU spent on other work (on this laptop the iGPU
        // drives the display; frames of 90–125 ms spans held 7.4 ms of passes)
        let passes = 0;
        timings.forEach((x, i) => { if (x.ms === null) missingGPU++; else { perPass[i].push(x.ms); passes += x.ms; } });
        C.push(cpu); G.push(passes); S.push(frameMs);
        uploadsAll += uploads; uploadsMax = Math.max(uploadsMax, uploads);
        rows.push({ f, gpu: passes, span: frameMs, cpu, uploads, passes: timings.map(x => x.ms) });
    }
    const worst = key => rows.slice().sort((a, b) => b[key] - a[key]).slice(0, 5)
        .map(r => ({ frame: r.f, gpu: +r.gpu.toFixed(2), span: +r.span.toFixed(2), cpu: +r.cpu.toFixed(2), uploads: r.uploads, passes: r.passes.map(x => x === null ? null : +x.toFixed(2)) }));
    profiler.untrack(screen); for (const p of cascades) profiler.untrack(p);
    draw.destroy();
    if (shadows) shadows.destroy();
    const stat = xs => { const s = xs.slice().sort((a, b) => a - b), q = p => s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0;
        return { frames: s.length, mean: s.reduce((a, b) => a + b, 0) / (s.length || 1), p50: q(0.5), p99: q(0.99), max: s[s.length - 1] ?? 0 }; };
    return {
        shadows: !!shadows, frames, warmup, tilesMade: made.size, uploads: { all: uploadsAll, mostInOneFrame: uploadsMax },
        gpu: stat(G), span: stat(S), cpu: stat(C), passes: Object.fromEntries(perPass.map((xs, i) => [i === 0 ? 'terrain' : `cascade ${i - 1}`, stat(xs)])),
        passReadsMissing: missingGPU,
        worstFrames: { gpu: worst('gpu'), cpu: worst('cpu') },
    };
}

export async function runEG5({ frames = R.FRAMES, warmup = 300, runs: which = ['alone', 'shadows'], heavy = false } = {}) {
    const engine = new NullGraph();
    const init = await engine.init(null, { width: W, height: H });
    if (!init.success) throw new Error(init.error);
    const info = engine.device.adapterInfo ?? {};
    const errors = [];
    engine.device.addEventListener('uncapturederror', e => errors.push(String(e.error?.message ?? e.error)));
    const screen = engine.createPass({ name: 'ride', isMainScreenPass: true, clearValue: { r: 0.55, g: 0.7, b: 0.9, a: 1 } });
    const runs = [];
    for (const name of which) runs.push(await ride(engine, screen, { withShadows: name === 'shadows', frames, warmup, heavy }));
    await engine.device.queue.onSubmittedWorkDone();
    return { eg: 'EG5', adapter: [info.vendor, info.architecture].filter(Boolean).join(' '), size: [W, H], runs, gpuErrors: errors, userAgent: navigator.userAgent };
}
