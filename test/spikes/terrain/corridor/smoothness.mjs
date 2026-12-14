// Diagnostic for run.mjs: is a candidate continuous (C0) and smooth (C1) in the plane? Straight world-axis lines (rows
// along x, columns along z, every `gap` metres) through a box about a stretch of Orion Racer's road, sampled at `h` and
// h/2. Per variant: the largest step in the target and the weight between neighbours, and the largest jump of their
// analytic gradients between neighbours, at both spacings. A continuous field's largest step halves with the spacing
// (ratio ≈ 2); a jump's stays (ratio ≈ 1). The same holds one order up for the gradient (C1 against a crease).
// The height a car feels moves by about w·ΔT + |T − h0|·Δw, and its slope by w·|Δ∇T| + |T − h0|·|Δ∇w|: h0 (the ground
// without the road) is sampled on a 0.5 m grid and interpolated, for the gap.
//   ORION_VALLEY=<id> node smoothness.mjs <s0> <s1> [gap = 1] [h = 0.02]
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { smoothCorridor, smoothCorridorS2, todayCorridor } from './prototype.js';

const here = dirname(fileURLToPath(import.meta.url));
const ORION = resolve(process.env.NG_ORION_RACER ?? 'D:/orion-realms/orion-racer');
const G = await import(pathToFileURL(join(ORION, 'src/content/ground.js')).href);
const T = await import(pathToFileURL(join(ORION, 'src/content/track.js')).href);
const NG = await import(pathToFileURL(resolve(here, '../../../../dist/terrain.js')).href);
const { recipe, stamps } = G.GROUND;
const road = stamps.find((s) => s.id === 40), others = stamps.filter((s) => s !== road);
const closedRoad = { ...road, shape: { ...road.shape, closed: true } };
const s0 = +process.argv[2], s1 = +process.argv[3], gap = +(process.argv[4] ?? 1), h = +(process.argv[5] ?? 0.02);
const reach = road.shape.width / 2 + road.falloff;

const fns = {
    today: (x, z) => todayCorridor(road, x, z),
    walk: (x, z) => smoothCorridor(closedRoad, x, z, { m: 'walk' }),
    s2: (x, z) => smoothCorridorS2(closedRoad, x, z, {}),
    s2b15: (x, z) => smoothCorridorS2(closedRoad, x, z, { band: 15 }),
    s2b4: (x, z) => smoothCorridorS2(closedRoad, x, z, { band: 4 }),
    s2rel: (x, z) => smoothCorridorS2(closedRoad, x, z, { rule: 'relative' }),
    s2gate: (x, z) => smoothCorridorS2(closedRoad, x, z, { dist: 'gate' }),
};

// the box: the road's centre line over [s0, s1], grown by the reach and a margin
let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
for (let s = s0; s <= s1; s += 0.5) { const f = T.sampleTrackAt(s); x0 = Math.min(x0, f.x); x1 = Math.max(x1, f.x); z0 = Math.min(z0, f.z); z1 = Math.max(z1, f.z); }
x0 = Math.floor(x0 - reach - 2); x1 = Math.ceil(x1 + reach + 2); z0 = Math.floor(z0 - reach - 2); z1 = Math.ceil(z1 + reach + 2);

// h0 on a 0.5 m grid, for the gap
const GS = 0.5, GX = Math.round((x1 - x0) / GS) + 1, GZ = Math.round((z1 - z0) / GS) + 1, H0 = new Float64Array(GX * GZ);
for (let j = 0; j < GZ; j++) for (let i = 0; i < GX; i++) H0[j * GX + i] = NG.sampleHeight(recipe, G.SEED, () => others, { x: 0n, z: 0n }, x0 + i * GS, z0 + j * GS);
const h0At = (x, z) => {
    const u = (x - x0) / GS, v = (z - z0) / GS, i = Math.min(Math.max(Math.floor(u), 0), GX - 2), j = Math.min(Math.max(Math.floor(v), 0), GZ - 2), fu = u - i, fv = v - j;
    const a = H0[j * GX + i], b = H0[j * GX + i + 1], c = H0[(j + 1) * GX + i], d = H0[(j + 1) * GX + i + 1];
    return (a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + d * fu) * fv;
};
const nearRoad = (x, z) => todayCorridor(road, x, z)[6] < reach + 1;

const res = {};
for (const name of Object.keys(fns)) res[name] = { h: {}, h2: {} };
const keys = ['dT', 'dW', 'gT', 'gW', 'hJ', 'hC'];
for (const name of Object.keys(fns)) for (const sc of ['h', 'h2']) for (const k of keys) res[name][sc][k] = { v: 0, at: null };
const upd = (o, v, x, z) => { if (v > o.v) { o.v = v; o.at = [+x.toFixed(2), +z.toFixed(2)]; } };

const half = h / 2;
let lines = 0, pts = 0;
for (const axis of ['x', 'z']) {
    const [a0, a1, b0, b1] = axis === 'x' ? [z0, z1, x0, x1] : [x0, x1, z0, z1];
    for (let c = a0; c <= a1; c += gap) {
        lines++;
        const M = Math.floor((b1 - b0) / half) + 1;
        // the points of this line near the road, as runs; each point's [T, Tx, Tz, w, wx, wz] per variant
        let run = [];
        const flush = () => {
            if (run.length < 3) { run = []; return; }
            pts += run.length;
            for (const [name, fn] of Object.entries(fns)) {
                const V = run.map(([x, z]) => { const r = fn(x, z); return [r[1], r[4], r[5], r[0], r[2], r[3], h0At(x, z), x, z]; });
                for (const [sc, st] of [['h2', 1], ['h', 2]]) {
                    const o = res[name][sc];
                    for (let i = 0; i + st < V.length; i += 1) {
                        const p = V[i], q = V[i + st];
                        const dT = Math.abs(q[0] - p[0]), dW = Math.abs(q[3] - p[3]);
                        const gT = Math.hypot(q[1] - p[1], q[2] - p[2]), gW = Math.hypot(q[4] - p[4], q[5] - p[5]);
                        const wm = Math.max(p[3], q[3]), gp = Math.max(Math.abs(p[0] - p[6]), Math.abs(q[0] - q[6]));
                        upd(o.dT, dT, p[7], p[8]); upd(o.dW, dW, p[7], p[8]); upd(o.gT, gT, p[7], p[8]); upd(o.gW, gW, p[7], p[8]);
                        upd(o.hJ, wm * dT + gp * dW, p[7], p[8]); upd(o.hC, wm * gT + gp * gW, p[7], p[8]);
                    }
                }
            }
            run = [];
        };
        for (let i = 0; i < M; i++) {
            const b = b0 + i * half, x = axis === 'x' ? b : c, z = axis === 'x' ? c : b;
            if (nearRoad(x, z)) run.push([x, z]); else flush();
        }
        flush();
    }
}
// the ratios: step at h over step at h/2 (≈ 2 continuous, ≈ 1 a jump)
const summary = {};
for (const [name, r] of Object.entries(res)) {
    summary[name] = {};
    for (const k of keys) summary[name][k] = { h: +r.h[k].v.toPrecision(3), h2: +r.h2[k].v.toPrecision(3), ratio: +(r.h[k].v / (r.h2[k].v || 1e-300)).toFixed(2), at: r.h2[k].at };
}
const out = { valley: T.VALLEY_ID, s: [s0, s1], box: [x0, x1, z0, z1], gap, h, lines, pts, summary };
for (const [name, r] of Object.entries(summary)) process.stderr.write(`${T.VALLEY_ID} [${s0},${s1}] ${name.padEnd(6)} ` + keys.map((k) => `${k} ${r[k].h2}(${r[k].ratio})`).join('  ') + '\n');
console.log(JSON.stringify(out));
