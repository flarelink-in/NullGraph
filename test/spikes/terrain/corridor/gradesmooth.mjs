// Check of NG-48's G1 on Orion Racer's deepest cuts: is the flattened height C1 with a grade-limited falloff? Straight
// lines in x and in z through a box about a stretch of track (out to the reach r + F), every `gap` m. On each, the slope
// change per step, |h(x + s) − 2h(x) + h(x − s)| / s, at s = h and s = h/2: a C1 height's halves as the step halves
// (ratio 2), a crease's stays (ratio 1). On S2's corridor, C1 itself (smoothness.mjs), with the relative constants:
// no limit; G-max; G-hyp with a hard cap; G-hyp with §2.5's knee. T and D do not depend on the falloff, so each sample
// computes the ground and the corridor once, and the four falloffs from them.
//   ORION_VALLEY=<id> node gradesmooth.mjs s0 s1 [gap = 4] [h = 0.02] [G = 0.35] [F = 60]
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gradedFalloff, smoothCorridorS2, weight } from './prototype.js';

const here = dirname(fileURLToPath(import.meta.url));
const ORION = resolve(process.env.NG_ORION_RACER ?? 'D:/orion-realms/orion-racer');
const Gm = await import(pathToFileURL(join(ORION, 'src/content/ground.js')).href);
const T = await import(pathToFileURL(join(ORION, 'src/content/track.js')).href);
const NG = await import(pathToFileURL(resolve(here, '../../../../dist/terrain.js')).href);
const { recipe, stamps } = Gm.GROUND;
const road = stamps.find((s) => s.id === 40);
// the valley floor (stamp 1) is a format-1 corridor with seams of its own (valley.mjs), which would mask the test: left out
const others = stamps.filter((s) => s !== road && s.id !== 1);
const closedRoad = { ...road, shape: { ...road.shape, closed: true } };
const h0At = (x, z) => NG.sampleHeight(recipe, Gm.SEED, () => others, { x: 0n, z: 0n }, x, z);
const [s0, s1] = [Number(process.argv[2]), Number(process.argv[3])];
const gap = Number(process.argv[4] ?? 4), h = Number(process.argv[5] ?? 0.02), G = Number(process.argv[6] ?? 0.35), F = Number(process.argv[7] ?? 60);
const r = road.shape.width / 2, f = road.falloff, reach = r + F;
let bx0 = Infinity, bx1 = -Infinity, bz0 = Infinity, bz1 = -Infinity;
for (let s = s0; s <= s1; s += 1) {
    const fr = T.sampleTrackAt(s);
    bx0 = Math.min(bx0, fr.x - reach); bx1 = Math.max(bx1, fr.x + reach); bz0 = Math.min(bz0, fr.z - reach); bz1 = Math.max(bz1, fr.z + reach);
}
const kinds = { none: null, gmax: 'max', ghyp: 'hyp', ghypk: 'hypk' };
const out = {};
for (const k of Object.keys(kinds)) out[k] = { atH: 0, atH2: 0, whereH: null };
const hh = h / 2;
let lines = 0, pts = 0;
const t0 = performance.now();
for (const along of ['x', 'z']) {
    const [c0, c1, a0, a1] = along === 'x' ? [bz0, bz1, bx0, bx1] : [bx0, bx1, bz0, bz1];
    for (let c = Math.ceil(c0 / gap) * gap; c <= c1; c += gap) {
        const n = Math.floor((a1 - a0) / hh) + 1, H0 = new Float64Array(n), TT = new Float64Array(n), DD = new Float64Array(n);
        let any = false;
        for (let i = 0; i < n; i++) {
            const a = a0 + i * hh, x = along === 'x' ? a : c, z = along === 'x' ? c : a;
            const cr = smoothCorridorS2(closedRoad, x, z, { rule: 'relative' });
            TT[i] = cr[1]; DD[i] = cr[6];
            if (DD[i] < reach) { H0[i] = h0At(x, z); any = true; } else H0[i] = NaN;
        }
        lines++; pts += n;
        if (!any) continue;
        for (const [name, kind] of Object.entries(kinds)) {
            const Hc = new Float64Array(n);
            for (let i = 0; i < n; i++) {
                if (Number.isNaN(H0[i])) { Hc[i] = NaN; continue; }
                const ff = kind ? gradedFalloff(kind, f, G, F, TT[i] - H0[i])[0] : f;
                const w = weight(DD[i], r, ff);
                Hc[i] = H0[i] + (TT[i] - H0[i]) * w;
            }
            const o = out[name];
            for (let i = 2; i + 2 < n; i++) {
                const a = Hc[i - 2], b = Hc[i - 1], m = Hc[i], d = Hc[i + 1], e = Hc[i + 2];
                if (Number.isNaN(a) || Number.isNaN(e)) continue;
                const big = Math.abs(e - 2 * m + a) / h, small = Math.abs(d - 2 * m + b) / hh;
                if (big > o.atH) { o.atH = big; o.whereH = along === 'x' ? [+(a0 + i * hh).toFixed(2), c] : [c, +(a0 + i * hh).toFixed(2)]; }
                if (small > o.atH2) o.atH2 = small;
            }
        }
    }
}
const res = { valley: T.VALLEY_ID, s: [s0, s1], box: [bx0, bx1, bz0, bz1].map((v) => +v.toFixed(1)), gap, h, G, F, lines, pts, seconds: +((performance.now() - t0) / 1000).toFixed(1), slopeChangePerStep: {} };
for (const [name, o] of Object.entries(out)) res.slopeChangePerStep[name] = { atH: +o.atH.toPrecision(3), atH2: +o.atH2.toPrecision(3), ratio: +(o.atH / o.atH2).toFixed(2), where: o.whereH };
console.log(JSON.stringify(res));
