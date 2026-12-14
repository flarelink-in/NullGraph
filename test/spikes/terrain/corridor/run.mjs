// Item 26's spike (docs/terrain-corridor-design.md, "Spike SC0 and GL0"): NG-47's smooth corridor and NG-48's
// grade-limited falloff, prototyped (prototype.js) and measured on Orion Racer's own roads, by Orion Racer's own
// measures (its tools/physics-analysis/road-profile.mjs and its OR-10 table), on the terrain alone (no game lifts).
//
//   node test/spikes/terrain/corridor/run.mjs [--valleys red-rock-v1,caldera-v1,sakura-v1,salt-flats-v1] [--out <dir>]
//
// Reads Orion Racer's checkout (NG_ORION_RACER, default D:/orion-realms/orion-racer; read only) and this repository's
// dist/terrain.js (run `npm run build:lib` after changing src/extras/terrain/). A measurement: it changes nothing, and
// exits 0 unless the harness's own check fails (today's corridor, rebuilt by the prototype, must equal the library's
// heights and slopes to the bit).

import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { corridorFacts, gradedFalloff, smoothCorridor, smoothCorridorS2, todayCorridor, weight } from './prototype.js';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const option = (name, fallback) => { const at = argv.indexOf(`--${name}`); return at >= 0 ? argv[at + 1] : fallback; };
const ORION = resolve(process.env.NG_ORION_RACER ?? 'D:/orion-realms/orion-racer');

if (!argv.includes('--child')) {
    const valleys = option('valleys', 'red-rock-v1,caldera-v1,sakura-v1,salt-flats-v1').split(',');
    const out = resolve(option('out', join(here, 'out', new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19))));
    mkdirSync(out, { recursive: true });
    let failed = false;
    const all = [];
    for (const v of valleys) {
        const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--child'], {
            env: { ...process.env, ORION_VALLEY: v }, encoding: 'utf8', maxBuffer: 1 << 28,
        });
        process.stderr.write(r.stderr);
        if (r.status !== 0) { failed = true; console.log(`${v}: child exited ${r.status}`); continue; }
        const res = JSON.parse(r.stdout.trim().split('\n').pop());
        all.push(res);
        writeFileSync(join(out, `${v}.json`), JSON.stringify(res, null, 2));
        console.log(JSON.stringify(res));
        if (!res.harness.ok) failed = true;
    }
    writeFileSync(join(out, 'all.json'), JSON.stringify(all, null, 2));
    console.log(`written to ${out}`);
    process.exit(failed ? 1 : 0);
}

// ------------------------------------------------------------------------------------------------- one valley
const log = (...a) => process.stderr.write(a.join(' ') + '\n');
const G = await import(pathToFileURL(join(ORION, 'src/content/ground.js')).href);
const T = await import(pathToFileURL(join(ORION, 'src/content/track.js')).href);
const NG = await import(pathToFileURL(resolve(here, '../../../../dist/terrain.js')).href);
const { recipe, stamps } = G.GROUND;
const road = stamps.find((s) => s.id === 40);
const others = stamps.filter((s) => s !== road);
const before = (a, b) => a.priority < b.priority || (a.priority === b.priority && a.id < b.id);
if (!road || road.shape.kind !== 'corridor' || road.op !== 'flatten') throw new Error('no road corridor (stamp 40)');
if (!others.every((s) => before(s, road))) throw new Error('stamp 40 is not last in canonical order: h0 would not be the height before it');
if (recipe.cellSize !== 4096 || road.anchor.x !== 0n || road.anchor.z !== 0n) throw new Error('expected one 4,096 m cell anchored at (0, 0)');
const column = { x: 0n, z: 0n };
const srcOthers = () => others, srcAll = () => stamps;
const h0At = (x, z) => NG.sampleHeight(recipe, G.SEED, srcOthers, column, x, z);
const g0At = (x, z) => NG.sampleGradient(recipe, G.SEED, srcOthers, column, x, z);
const closedRoad = { ...road, shape: { ...road.shape, closed: true } };
const facts = corridorFacts(closedRoad);
const r = road.shape.width / 2, f = road.falloff;
const res = { valley: T.VALLEY_ID, trackLengthM: +T.TRACK_LENGTH.toFixed(1), road: { ...facts, width: road.shape.width, falloff: f }, };
// each joint's turn and the radius its two half-segments imply: R ≈ (min ℓ / 2) / tan(θ/2)
{
    const p = road.shape.points, K = p.length - 1;
    let minR = Infinity, turns = [];
    for (let j = 0; j < K; j++) {
        const a = j === 0 ? K - 1 : j - 1;
        const ax = p[a + 1].x - p[a].x, az = p[a + 1].z - p[a].z, bx = p[j + 1].x - p[j].x, bz = p[j + 1].z - p[j].z;
        const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
        const c = (ax * bx + az * bz) / (la * lb), th = Math.acos(Math.min(1, c));
        turns.push(th * 180 / Math.PI);
        if (th > 0) minR = Math.min(minR, (Math.min(la, lb) / 2) / Math.tan(th / 2));
    }
    turns.sort((x, y) => x - y);
    res.road.turnDegP50 = +turns[Math.floor(turns.length / 2)].toFixed(2);
    res.road.turnDegMax = +turns[turns.length - 1].toFixed(2);
    res.road.minRadiusM = +minR.toFixed(1);
    res.road.reachM = r + f;
}

// ------------------------------------------------------------------------------------------------- the harness check
// Today's corridor rebuilt from h0 (the height before the road) must equal the library's sampleHeight and sampleGradient.
{
    let rng = 0x2545f491;
    const rand = () => { rng ^= rng << 13; rng ^= rng >>> 17; rng ^= rng << 5; return (rng >>> 0) / 4294967296; };
    let hMis = 0, gMis = 0, n = 0;
    for (let i = 0; i < 1500; i++) {
        const fr = T.sampleTrackAt(rand() * T.TRACK_LENGTH), off = (rand() * 2 - 1) * (r + f + 6);
        const x = fr.x + fr.lx * off, z = fr.z + fr.lz * off;
        const [w, tg, wx, wz, tx, tz] = todayCorridor(road, x, z);
        const h0 = h0At(x, z);
        const h = w === 0 ? h0 : h0 + (tg - h0) * w;
        if (h !== NG.sampleHeight(recipe, G.SEED, srcAll, column, x, z)) hMis++;
        if (i < 400) {
            const [, gx0, gz0] = g0At(x, z);
            const d = tg - h0;
            const gx = w === 0 ? gx0 : gx0 + (tx - gx0) * w + d * wx, gz = w === 0 ? gz0 : gz0 + (tz - gz0) * w + d * wz;
            const [, GX, GZ] = NG.sampleGradient(recipe, G.SEED, srcAll, column, x, z);
            if (gx !== GX || gz !== GZ) gMis++;
        }
        n++;
    }
    res.harness = { points: n, heightMismatches: hMis, slopeMismatches: gMis, ok: hMis === 0 && gMis === 0 };
    log(`${res.valley}: harness ${JSON.stringify(res.harness)}`);
}

// ------------------------------------------------------------------------------------------------- the variants
// S1 (window m = 2) and its walking window, kept for reference; S2, the candidate, with its constants varied; S2 without
// `closed` (the lap's seam treated as two ends)
const V = {
    today: (x, z) => todayCorridor(road, x, z),
    s1: (x, z) => smoothCorridor(closedRoad, x, z, { m: 2, beta: 1 }),
    walk: (x, z) => smoothCorridor(closedRoad, x, z, { m: 'walk', beta: 1 }),
    s2: (x, z) => smoothCorridorS2(closedRoad, x, z, {}),
    s2_band4: (x, z) => smoothCorridorS2(closedRoad, x, z, { band: 4 }),
    s2_band15: (x, z) => smoothCorridorS2(closedRoad, x, z, { band: 15 }),
    s2_rel: (x, z) => smoothCorridorS2(closedRoad, x, z, { rule: 'relative' }),
    s2_gate: (x, z) => smoothCorridorS2(closedRoad, x, z, { dist: 'gate' }),
    s2_b05: (x, z) => smoothCorridorS2(closedRoad, x, z, { beta: 0.5 }),
    s2_open: (x, z) => smoothCorridorS2(road, x, z, {}),
};
const yMax = Math.max(...road.shape.points.map((p) => p.y)), yMin = Math.min(...road.shape.points.map((p) => p.y));
const flat = (wt, h0) => (wt[0] === 0 ? h0 : h0 + (wt[1] - h0) * wt[0]);
const quant = (a, p) => { if (!a.length) return null; const b = Float64Array.from(a).sort(); return b[Math.min(b.length - 1, Math.floor(b.length * p))]; };
const r4 = (v) => (v === null ? null : +v.toFixed(4));

// OR-9's measure: on a line `off` metres from the centre line, sampled every ds of track, the change of slope across
// ±0.5 m (Orion Racer's road-profile.mjs, slopeSteps), here on the terrain alone.
const ds = 0.05, N = Math.floor(T.TRACK_LENGTH / ds), Wn = Math.round(0.5 / ds);
const offsets = [0, 3, -3, 6, -6, 8.5, -8.5, 11, -11, 13.5, -13.5, 20, -20];
const lines = {};
{
    const t0 = performance.now();
    for (const off of offsets) {
        const X = new Float64Array(N), Z = new Float64Array(N), H0 = new Float64Array(N);
        for (let i = 0; i < N; i++) {
            const fr = T.sampleTrackAt(i * ds);
            X[i] = fr.x + fr.lx * off; Z[i] = fr.z + fr.lz * off; H0[i] = h0At(X[i], Z[i]);
        }
        lines[off] = { X, Z, H0 };
    }
    log(`${res.valley}: h0 on ${offsets.length} lines of ${N} samples, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
}
function steps(X, Z, H) {
    const at = (i) => ((i % N) + N) % N, out = [];
    for (let i = 0; i < N; i++) {
        const a = at(i - Wn), c = at(i + Wn);
        const l1 = Math.hypot(X[i] - X[a], Z[i] - Z[a]), l2 = Math.hypot(X[c] - X[i], Z[c] - Z[i]);
        if (l1 < 1e-6 || l2 < 1e-6) continue;
        out.push(Math.abs((H[c] - H[i]) / l2 - (H[i] - H[a]) / l1));
    }
    return out;
}
res.or9 = {};
res.moved = {};
res.overshootM = {};
const heightsOf = {};
for (const [name, fn] of Object.entries(V)) {
    res.or9[name] = {};
    let over = 0;
    for (const off of offsets) {
        const { X, Z, H0 } = lines[off], H = new Float64Array(N);
        for (let i = 0; i < N; i++) {
            const a = fn(X[i], Z[i]);
            H[i] = flat(a, H0[i]);
            if (a[0] > 0) over = Math.max(over, a[1] - yMax, yMin - a[1]);
        }
        (heightsOf[name] ??= {})[off] = H;
        const st = steps(X, Z, H);
        res.or9[name][off] = { p99: r4(quant(st, 0.99)), max: r4(quant(st, 1)), metresOver1pct: +(st.filter((v) => v > 0.01).length * ds).toFixed(1) };
    }
    res.overshootM[name] = r4(over);         // the target beyond the points' heights, where the weight is not 0
}
for (const name of Object.keys(V)) {
    if (name === 'today') continue;
    res.moved[name] = {};
    for (const off of offsets) {
        let mx = 0; const A = heightsOf[name][off], B = heightsOf.today[off];
        for (let i = 0; i < N; i++) mx = Math.max(mx, Math.abs(A[i] - B[i]));
        res.moved[name][off] = +mx.toFixed(3);
    }
}
log(`${res.valley}: OR-9 lines done`);

// ------------------------------------------------------------------------------------------------- C1, finely
// Over the whole lap at 1 cm on two lines: the largest change of slope between consecutive 1 cm steps, and the largest
// step of height (a jump shows as a slope of metres per centimetre).
res.fine = {};
{
    const step = 0.01, M = Math.floor(T.TRACK_LENGTH / step);
    for (const off of [8.5, -8.5, 20, 25]) {
        const X = new Float64Array(M), Z = new Float64Array(M), H0 = new Float64Array(M);
        for (let i = 0; i < M; i++) { const fr = T.sampleTrackAt(i * step); X[i] = fr.x + fr.lx * off; Z[i] = fr.z + fr.lz * off; H0[i] = h0At(X[i], Z[i]); }
        for (const name of ['today', 'walk', 's2']) {
            const H = new Float64Array(M);
            for (let i = 0; i < M; i++) H[i] = flat(V[name](X[i], Z[i]), H0[i]);
            let maxSlopeChange = 0, maxSlope = 0, prev = null;
            for (let i = 0; i + 1 < M; i++) {
                const l = Math.hypot(X[i + 1] - X[i], Z[i + 1] - Z[i]), s = (H[i + 1] - H[i]) / l;
                maxSlope = Math.max(maxSlope, Math.abs(s));
                if (prev !== null) maxSlopeChange = Math.max(maxSlopeChange, Math.abs(s - prev));
                prev = s;
            }
            (res.fine[name] ??= {})[off] = { maxSlope: r4(maxSlope), maxSlopeChangePerCm: r4(maxSlopeChange) };
        }
        log(`${res.valley}: fine line ${off} done`);
    }
}

// ------------------------------------------------------------------------------------------------- the slope agrees
// The prototype's analytic gradient against central differences (h = 0.1 mm) at points near the road, for S2.
{
    let rng = 0x9e3779b9;
    const rand = () => { rng ^= rng << 13; rng ^= rng >>> 17; rng ^= rng << 5; return (rng >>> 0) / 4294967296; };
    const e = 1e-4; let worst = 0, worstAt = null;
    const tg = (x, z) => smoothCorridorS2(closedRoad, x, z, {}).slice(0, 6);
    for (let i = 0; i < 3000; i++) {
        const fr = T.sampleTrackAt(rand() * T.TRACK_LENGTH), off = (rand() * 2 - 1) * (r + f);
        const x = fr.x + fr.lx * off, z = fr.z + fr.lz * off;
        const [, , wx, wz, tx, tz] = tg(x, z);
        const fd = (dx, dz) => { const a = tg(x + dx, z + dz), b = tg(x - dx, z - dz); return [(a[0] - b[0]) / (2 * e), (a[1] - b[1]) / (2 * e)]; };
        const [wxn, txn] = fd(e, 0), [wzn, tzn] = fd(0, e);
        const err = Math.max(Math.abs(wxn - wx), Math.abs(wzn - wz), Math.abs(txn - tx), Math.abs(tzn - tz));
        if (err > worst) { worst = err; worstAt = { off: +off.toFixed(2), s: +fr.s.toFixed(1) }; }
    }
    res.slopeAgrees = { candidate: 's2', points: 3000, maxAbsError: +worst.toExponential(2), at: worstAt };
}

// ------------------------------------------------------------------------------------------------- OR-10: the shoulders
// Every 2 m of track, across the road from 9 to 32 m off the centre line on both sides, the grade over each 0.5 m
// (OR-10's table). Variants: today; S2; each with a grade-limited falloff (G-max; G-hyp, hard cap; G-hyp, C1 knee) at G and F.
res.or10 = {};
res.or10moved = {};
{
    const stations = Math.floor(T.TRACK_LENGTH / 2), outs = [];
    for (let o = 9; o <= 60.0001; o += 0.5) outs.push(o);
    const pts = [];
    for (let s = 0; s < stations; s++) {
        const fr = T.sampleTrackAt(s * 2);
        for (const side of [1, -1]) for (const o of outs) { const x = fr.x + fr.lx * o * side, z = fr.z + fr.lz * o * side; pts.push(x, z); }
    }
    const P = pts.length / 2, H0 = new Float64Array(P);
    const t0 = performance.now();
    for (let i = 0; i < P; i++) H0[i] = h0At(pts[2 * i], pts[2 * i + 1]);
    log(`${res.valley}: OR-10 h0 at ${P} points, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    const variants = {
        today: (x, z, h0) => flat(todayCorridor(road, x, z), h0),
        s2: (x, z, h0) => flat(smoothCorridorS2(closedRoad, x, z), h0),
    };
    // NG-48 alone (on format 1's corridor) and with NG-47 (on S2): the falloff for this point's gap, then the weight with
    // it (neither target nor distance depends on the falloff)
    for (const [base, fn] of [['today', (x, z) => todayCorridor(road, x, z)], ['s2', (x, z) => smoothCorridorS2(closedRoad, x, z)]]) {
        for (const kind of ['max', 'hyp', 'hypk']) {
            for (const [Gv, Fv] of [[0.35, 60], [0.35, 100], [0.5, 60]]) {
                variants[`${base}_g${kind}_${Gv}_${Fv}`] = (x, z, h0) => {
                    const a = fn(x, z), tgt = a[1], d = a[6];
                    const [ff] = gradedFalloff(kind, f, Gv, Fv, tgt - h0);
                    const w = weight(d, r, ff);
                    return w === 0 ? h0 : h0 + (tgt - h0) * w;
                };
            }
        }
    }
    const per = outs.length, Hs = {};
    for (const [name, fn] of Object.entries(variants)) {
        const H = new Float64Array(P);
        for (let i = 0; i < P; i++) H[i] = fn(pts[2 * i], pts[2 * i + 1], H0[i]);
        Hs[name] = H;
        const grades = [];
        for (let q = 0; q < P; q += per) {
            for (let k = 0; k + 1 < per && outs[k + 1] <= 32; k++) grades.push(Math.abs(H[q + k + 1] - H[q + k]) / 0.5);
        }
        res.or10[name] = { p50: r4(quant(grades, 0.5)), p99: r4(quant(grades, 0.99)), max: r4(quant(grades, 1)) };
        if (name !== 'today') {
            const mv = {};
            for (const at of [13.5, 20, 28.5, 40, 60]) {
                const k = outs.findIndex((o) => Math.abs(o - at) < 1e-9);
                let mx = 0, mxBelow = 0;
                for (let q = 0; q < P; q += per) {
                    const dd = Hs[name][q + k] - Hs.today[q + k];
                    if (Math.abs(dd) > Math.abs(mx)) mx = dd;
                }
                mv[at] = +mx.toFixed(2);
            }
            res.or10moved[name] = mv;
        }
    }
}

// ------------------------------------------------------------------------------------------------- cost
// Per sample, near the road. "all": every segment of the lap considered (220-ish); "box64": the library's way, each
// sample with the list of segments whose box, grown by the reach (S2: and its band and eps), meets the 64 m tile the
// sample lies in.
{
    const xs = [], zs = [];
    for (let i = 0; i < 20000; i++) { const fr = T.sampleTrackAt((i * 7.31) % T.TRACK_LENGTH), off = ((i * 0.618) % 1) * 56 - 28; xs.push(fr.x + fr.lx * off); zs.push(fr.z + fr.lz * off); }
    const p = road.shape.points, Kn = p.length - 1, TILE = 64;
    const listFor = (x, z, margin) => {
        const bx0 = Math.floor(x / TILE) * TILE, bz0 = Math.floor(z / TILE) * TILE, bx1 = bx0 + TILE, bz1 = bz0 + TILE, out = [];
        for (let k = 0; k < Kn; k++) {
            const sx0 = Math.min(p[k].x, p[k + 1].x) - margin, sx1 = Math.max(p[k].x, p[k + 1].x) + margin;
            const sz0 = Math.min(p[k].z, p[k + 1].z) - margin, sz1 = Math.max(p[k].z, p[k + 1].z) + margin;
            if (!(sx1 < bx0 || sx0 > bx1 || sz1 < bz0 || sz0 > bz1)) out.push(k);
        }
        return out;
    };
    const L1 = xs.map((x, i) => listFor(x, zs[i], r + f)), L2 = xs.map((x, i) => listFor(x, zs[i], r + f + 8 + 1));
    const time = (fn) => { let acc = 0; for (let i = 0; i < 2000; i++) acc += fn(i)[0]; const t0 = performance.now(); for (let k = 0; k < 3; k++) for (let i = 0; i < xs.length; i++) acc += fn(i)[0]; return +(((performance.now() - t0) / (3 * xs.length)) * 1000).toFixed(2) + (acc > Infinity ? 1 : 0); };
    const meanLen = (L) => +(L.reduce((a, l) => a + l.length, 0) / L.length).toFixed(1);
    res.costUs = {
        all: { today: time((i) => todayCorridor(road, xs[i], zs[i])), s1: time((i) => V.s1(xs[i], zs[i])), walk: time((i) => V.walk(xs[i], zs[i])), s2: time((i) => V.s2(xs[i], zs[i])) },
        box64: { today: time((i) => todayCorridor(road, xs[i], zs[i], L1[i])), s2: time((i) => smoothCorridorS2(closedRoad, xs[i], zs[i], { segs: L2[i] })), meanSegmentsToday: meanLen(L1), meanSegmentsS2: meanLen(L2) },
        h0SampleHeight: +(((() => { const t0 = performance.now(); for (let i = 0; i < 2000; i++) h0At(xs[i], zs[i]); return (performance.now() - t0) / 2000; })()) * 1000).toFixed(1),
    };
    // the per-box list must not change S2's numbers (EH7's premise): every sample, both ways
    let mis = 0;
    for (let i = 0; i < xs.length; i++) {
        const a = smoothCorridorS2(closedRoad, xs[i], zs[i]).slice(), b = smoothCorridorS2(closedRoad, xs[i], zs[i], { segs: L2[i] });
        for (let k = 0; k < 7; k++) if (a[k] !== b[k] && !(a[0] === 0 && b[0] === 0)) { mis++; break; }
    }
    res.boxListSameBits = { samples: xs.length, mismatches: mis };
}

process.stdout.write(JSON.stringify(res) + '\n');
