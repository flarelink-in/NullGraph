// EG4 (docs/terrain-ride-design.md): a 6 km ride at 60 km/h, its tiles made by one worker ahead of need, drawn by
// TerrainDraw on Dawn.
//
// Ride time (§4.2, V): the worker is a real thread and measures each tile; the schedule is computed in ride time from
// those measures (a tile starts when it is asked for or when the worker is free, whichever is later), and the loop
// waits for the worker's result only when the schedule says the tile could already be usable.
//
//   node test/terrain-ride/eg4.mjs --json <file> [--delta 1] [--delay 0] [--capacity 256] [--evict lru|blind]
//   NG_DAWN_FLAGS=adapter=AMD (or NVIDIA) picks the GPU. --delay, --evict blind, --delta 0 and --capacity 200 are the
//   mutants of §5.

import { Worker } from 'node:worker_threads';
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { installNodeGPU, describeDevice } from '../gpu/node-gpu.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => { const at = args.indexOf(`--${name}`); return at >= 0 ? args[at + 1] : fallback; };
const JSON_OUT = opt('json', null);
const DELTA = Number(opt('delta', 1)), DELAY = Number(opt('delay', 0)), CAPACITY = Number(opt('capacity', 256));
const EVICT = opt('evict', 'lru'), DRAW_EVERY = Number(opt('draw-every', 60)), FRAME_LIMIT = Number(opt('frames', Infinity));

const host = installNodeGPU();
// the library after the WebGPU globals exist
const { NullGraph, Camera } = await import('../../dist/index.js');
const T = await import('../../dist/terrain.js');
const { TerrainDraw, selectTiles, terrainRanges } = await import('../../dist/terrain-draw.js');
const { readTextureRGBA8 } = await import('../gpu/readback.mjs');
const R = await import('./ride.mjs');

const t0 = performance.now();
const W = 480, H = 270, DT = 1 / R.FPS;
const engine = new NullGraph();
const init = await engine.init(null, { width: W, height: H });
if (!init.success) throw new Error(init.error);
const device = engine.device;
const recipe = R.rideRecipe(), src = R.rideSource(), ranges = terrainRanges(R.K);
const boundsOf = new Map();
const bounds = c => { const k = `${c.x},${c.z}`; let b = boundsOf.get(k); if (!b) { b = T.columnBounds(recipe, src, c); boundsOf.set(k, b); } return b; };
const cover = R.makeCover(selectTiles, { ranges, radius: 1, bounds });
const path = R.makePath();
const screen = engine.createPass({ name: 'ride', isMainScreenPass: true, clearValue: { r: 1, g: 0, b: 1, a: 1 } });
const draw = await TerrainDraw.create(engine, screen, { recipe, atlasTiles: CAPACITY });
const camera = new Camera(60, W / H, 0.25, 6000);

// ---------------------------------------------------------------------------------------------------------------
// the worker: requests in order, each answered with its tile and its own time
const worker = new Worker(new URL('./worker.mjs', import.meta.url), { workerData: { delayMs: DELAY } });
const answers = new Map();
let nextId = 0;
worker.on('message', m => { const a = answers.get(m.id); a.resolve(m); });
worker.on('error', e => { throw e; });
const queue = [];                       // in flight, in order: { id, name, key, q, s?, e?, answer }
let head = 0, freeAt = -Infinity;       // the worker's schedule in ride time: the end of the last tile it started
const inFlight = new Set();
function ask(key, name, q) {
    const id = nextId++;
    let resolve;
    const answer = new Promise(r => { resolve = r; });
    answers.set(id, { resolve });
    worker.postMessage({ id, key });
    queue.push({ id, name, key, q, answer });
    inFlight.add(name);
}

// ---------------------------------------------------------------------------------------------------------------
// the atlas: resident tiles and when each was last wanted
const resident = new Map();             // name → { key, wanted (frame), since (frame) }
const made = new Map();                 // name → times made (rework when above 1)
const perLevel = [0, 0, 0, 0, 0, 0];
const busy = new Map();                 // ride second → the worker's busy seconds in it
let prewarm = { tiles: 0, ms: 0 }, evictions = 0, overflows = 0, residentMax = 0, wasted = 0;
const uploadErrors = [];
const need = new Map();                 // name → { usable } while resident and not yet wanted by the cover
const slacks = [];

const startedIn = new Map();             // ride second → tiles started in it, by level
const busyCpu = new Map();              // the same with the worker thread's own CPU time, laid from each start
function spread(into, s, e) {
    for (let j = Math.max(0, Math.floor(s)); j <= Math.floor(e); j++) {
        const lo = Math.max(s, j), hi = Math.min(e, j + 1);
        if (hi > lo) into.set(j, (into.get(j) ?? 0) + (hi - lo));
    }
}
function account(s, e, ms, level, cpuMs) {
    if (e <= 0) { prewarm.tiles++; prewarm.ms += ms; return; }
    { const j = Math.max(0, Math.floor(s)), a = startedIn.get(j) ?? [0, 0, 0, 0, 0, 0]; a[level]++; startedIn.set(j, a); }
    spread(busy, s, e);
    spread(busyCpu, s, s + cpuMs / 1000);
}

/** A tile became usable at frame f: upload it, making room by the least recently wanted tile outside `wantedNow`. */
function upload(r, tile, f, wantedNow) {
    if (resident.size >= CAPACITY) {
        let victim = null;
        if (EVICT === 'blind') {                                        // the mutant: the oldest upload, wanted or not
            for (const [n, x] of resident) if (!victim || x.since < victim[1].since) victim = [n, x];
        } else {
            for (const [n, x] of resident) if (!wantedNow.has(n) && (!victim || x.wanted < victim[1].wanted)) victim = [n, x];
        }
        if (!victim) {
            if (wantedNow.has(r.name)) overflows++;                     // R-I2: everything resident is wanted
            else wasted++;
            return;                                                     // dropped: asked again when wanted
        }
        draw.removeTile(victim[1].key); resident.delete(victim[0]); need.delete(victim[0]); evictions++;
    }
    try { draw.setTile(tile); } catch (e) { uploadErrors.push(String(e.message)); overflows++; return; }   // the library refused: R-I2
    resident.set(r.name, { key: r.key, wanted: wantedNow.has(r.name) ? f : -1, since: f });
    if (r.e > 0) need.set(r.name, { usable: r.e + DT });              // a loading-screen tile has no slack to speak of
    residentMax = Math.max(residentMax, resident.size);
}

/** Every tile whose schedule makes it usable by frame f, in order; waits for the worker only when it could be. */
async function receive(f, wantedNow) {
    const t = f * DT;
    while (head < queue.length) {
        const r = queue[head];
        if (r.s === undefined) {
            const s = Math.max(r.q, freeAt);
            if (s + DT > t) return;                                     // cannot be usable yet, whatever it costs
            const m = await r.answer;
            r.s = s; r.e = s + m.ms / 1000; r.tile = m.tile; r.ms = m.ms;
            freeAt = r.e;
            account(r.s, r.e, m.ms, r.key.level, m.cpuMs);
        }
        if (r.e + DT > t) return;
        head++;
        inFlight.delete(r.name);
        answers.delete(r.id);
        made.set(r.name, (made.get(r.name) ?? 0) + 1);
        perLevel[r.key.level]++;
        upload(r, r.tile, f, wantedNow);
        r.tile = null;
    }
}

/** Magenta pixels that do not reach the top row through magenta ones: holes in the ground (EG1's count). */
function holes(rgba) {
    const magenta = q => rgba[q * 4] === 255 && rgba[q * 4 + 1] === 0 && rgba[q * 4 + 2] === 255;
    const seen = new Uint8Array(W * H), stack = [];
    for (let x = 0; x < W; x++) if (magenta(x)) { seen[x] = 1; stack.push(x); }
    while (stack.length) {
        const q = stack.pop(), x = q % W, y = (q - x) / W;
        for (const n of [x > 0 ? q - 1 : -1, x < W - 1 ? q + 1 : -1, y > 0 ? q - W : -1, y < H - 1 ? q + W : -1]) {
            if (n >= 0 && !seen[n] && magenta(n)) { seen[n] = 1; stack.push(n); }
        }
    }
    let count = 0;
    for (let q = 0; q < W * H; q++) if (magenta(q) && !seen[q]) count++;
    return count;
}

// ---------------------------------------------------------------------------------------------------------------
// the ride
const frames = Math.min(R.FRAMES, FRAME_LIMIT);
const wantedAt = (c, u) => {
    const now = cover(c), sets = [now];
    if (DELTA > 0) for (const d of [DELTA / 2, DELTA]) sets.push(cover([c[0] + u[0] * d, c[1] + u[1] * d, c[2] + u[2] * d]));
    return { now, sets };
};
const askFor = (sets, q) => {
    for (const set of sets) {
        const missing = [...set.all].filter(([n]) => !resident.has(n) && !inFlight.has(n)).sort((a, b) => a[1].level - b[1].level);
        for (const [n, key] of missing) ask(key, n, q);
    }
};
// a loading screen: the first frame's wanted tiles, made before the ride starts
let prev = path(0), next = path(R.SPEED * DT);
{
    const u = [(next[0] - prev[0]) * R.FPS, (next[1] - prev[1]) * R.FPS, (next[2] - prev[2]) * R.FPS];
    askFor(wantedAt(prev, u).sets, -60);
}
let lateFrames = 0, lateTiles = 0, outside = 0, drawn = 0, withHoles = 0, worstHoles = 0;
const lateFirst = [];
const selectMs = [];
for (let f = 0; f < frames; f++) {
    const t = f * DT, c = path(R.SPEED * t);
    const u = f === 0 ? [(next[0] - prev[0]) * R.FPS, (next[1] - prev[1]) * R.FPS, (next[2] - prev[2]) * R.FPS]
        : [(c[0] - prev[0]) * R.FPS, (c[1] - prev[1]) * R.FPS, (c[2] - prev[2]) * R.FPS];
    prev = c;
    const s0 = performance.now();
    const { now, sets } = wantedAt(c, u);
    const wantedNow = new Map();
    for (const set of sets) for (const [n, key] of set.all) wantedNow.set(n, key);
    selectMs.push(performance.now() - s0);
    for (const n of wantedNow.keys()) { const x = resident.get(n); if (x) x.wanted = f; }
    askFor(sets, t);
    await receive(f, wantedNow);
    // R-I1: the cover now is resident
    let late = 0;
    for (const n of now.all.keys()) {
        if (resident.has(n)) {
            const w = need.get(n);
            if (w) { slacks.push(t - w.usable); need.delete(n); }       // first wanted since it was uploaded
        } else { late++; if (lateFirst.length < 8) lateFirst.push(`frame ${f}: ${n}`); }
    }
    if (late) { lateFrames++; lateTiles += late; }
    // the draw: every tile it selects lies in the cover (so R-I1 means it never falls back)
    const { cell, local } = R.toCell(c);
    const tiles = draw.view(cell, local);
    for (const d of tiles) if (!now.all.has(R.tileName(d))) outside++;
    if (f % DRAW_EVERY === 0) {
        const l = Math.hypot(u[0], u[2]) || 1, pitch = Math.tan(8 * Math.PI / 180);
        camera.updateView(local, [local[0] + u[0] / l, local[1] - pitch, local[2] + u[2] / l]);
        engine.updateCamera(camera);
        engine.render([screen]);
        const h = holes(await readTextureRGBA8(device, engine.screenTexture, W, H, 'rgba8unorm'));
        drawn++;
        if (h) { withHoles++; worstHoles = Math.max(worstHoles, h); }
    }
}
await worker.terminate();
draw.destroy();
await host.settle();

// ---------------------------------------------------------------------------------------------------------------
const seconds = Math.floor(frames / R.FPS);
const share = [...Array(seconds).keys()].map(j => busy.get(j) ?? 0);
const steady = share.slice(2).sort((a, b) => a - b);
const columnAt = j => { const c = path(R.SPEED * j); return `${Math.floor(c[0] / R.L)},${Math.floor(c[2] / R.L)}`; };
const worstSeconds = share.map((b, j) => ({ j, b })).filter(x => x.j >= 2).sort((x, y) => y.b - x.b).slice(0, 5)
    .map(({ j, b }) => ({ second: j, share: b, startedByLevel: startedIn.get(j) ?? [], column: `${columnAt(j - 1)} → ${columnAt(j + 2)}` }));
const totalBusy = share.reduce((a, b) => a + b, 0);
const shareCpu = [...Array(seconds).keys()].map(j => busyCpu.get(j) ?? 0), steadyCpu = shareCpu.slice(2).sort((a, b) => a - b);
const q = (xs, p) => xs.length ? xs[Math.min(xs.length - 1, Math.floor(p * xs.length))] : 0;
slacks.sort((a, b) => a - b);
let rework = 0;
for (const n of made.values()) rework += n - 1;
const result = {
    eg: 'EG4', device: describeDevice(device), options: { delta: DELTA, delayMs: DELAY, capacity: CAPACITY, evict: EVICT, frames },
    late: { frames: lateFrames, tiles: lateTiles, first: lateFirst },
    drawnOutsideCover: outside,
    atlas: { capacity: CAPACITY, residentMax, evictions, overflows, droppedUnwanted: wasted, uploadErrors: uploadErrors.length, firstUploadError: uploadErrors[0] ?? null },
    tiles: { made: [...made.values()].reduce((a, b) => a + b, 0), distinct: made.size, rework, perLevel, prewarm: { tiles: prewarm.tiles, ms: Math.round(prewarm.ms) } },
    slack: { tiles: slacks.length, min: slacks[0] ?? null, p01: q(slacks, 0.01), median: q(slacks, 0.5) },
    busy: { seconds, mean: totalBusy / seconds, p99: q(steady, 0.99), max: steady[steady.length - 1] ?? 0, worstSeconds },
    busyCpu: { mean: shareCpu.reduce((a, b) => a + b, 0) / seconds, p99: q(steadyCpu, 0.99), max: steadyCpu[steadyCpu.length - 1] ?? 0 },
    selectionMsPerFrame: { median: q(selectMs.sort((a, b) => a - b), 0.5), p99: q(selectMs, 0.99) },
    holes: { framesDrawn: drawn, withHoles, worst: worstHoles },
    gpuErrors: host.events,
    ms: Math.round(performance.now() - t0),
};
result.checks = {
    'P-R1 no tile late: the cover is resident at every frame, and the draw selects only tiles of it': lateFrames === 0 && outside === 0,
    'P-R2 no overflow: the atlas always has room for a wanted tile': overflows === 0,
    // R2, revisited by the user (2026-11-27): the worst second, a column crossing, measured 23–33% over eight rides
    'P-R3 one worker keeps up: busy mean ≤ 4%, worst second ≤ 50%': result.busy.mean <= 0.04 && result.busy.max <= 0.50,
    'P-R4 no hole in the drawn frames, no WebGPU error': withHoles === 0 && host.events.length === 0 && drawn > 0,
};
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify(result, null, 2));
const pct = x => (x * 100).toFixed(2) + '%';
console.log(`EG4 on ${result.device}: ${frames} frames, ${result.tiles.made} tiles made (${result.tiles.distinct} distinct, ${rework} again after eviction; ${prewarm.tiles} before the start), the most resident ${residentMax} of ${CAPACITY}, ${evictions} evictions`);
console.log(`  late: ${lateFrames} frames (${lateTiles} tiles)${lateFirst.length ? ' — ' + lateFirst.slice(0, 3).join('; ') : ''}; drawn outside the cover: ${outside}; overflows: ${overflows}${uploadErrors.length ? ` (${uploadErrors.length} refused by setTile: "${uploadErrors[0]}")` : ''}`);
console.log(`  slack (first wanted − usable): min ${slacks.length ? slacks[0].toFixed(3) : '-'} s, p1 ${q(slacks, 0.01).toFixed(3)} s, median ${q(slacks, 0.5).toFixed(3)} s, over ${slacks.length} tiles`);
console.log(`  the worker: busy ${pct(result.busy.mean)} mean, ${pct(result.busy.p99)} p99, ${pct(result.busy.max)} worst second; selection ${result.selectionMsPerFrame.median.toFixed(2)} ms a frame (median)`);
console.log(`  the worker's own CPU time: ${pct(result.busyCpu.mean)} mean, ${pct(result.busyCpu.p99)} p99, ${pct(result.busyCpu.max)} worst second`);
console.log(`  worst seconds: ${worstSeconds.map(w => `${w.second} s ${pct(w.share)} [${w.startedByLevel.join(' ')}] ${w.column}`).join('; ')}`);
console.log(`  drawn: ${drawn} frames, ${withHoles} with holes; WebGPU errors: ${host.events.length}; ${result.ms} ms`);
for (const [name, ok] of Object.entries(result.checks)) console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}`);
process.exitCode = Object.values(result.checks).every(Boolean) ? 0 : 1;
