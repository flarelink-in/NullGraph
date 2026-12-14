// Check of NG-48's G1 where the kinks are crossed. On Orion Racer's deepest cuts the gap exceeds the cap's over the
// whole shoulder (gradesmooth.mjs), so no kink lies there. Here a straight, level road (y = 0, half-width r, falloff
// f) on a plane rising along it, h0 = s·x: the gap −s·x crosses G-max's lower kink (|Δ| = G·f/1.5) and the cap (G·F/1.5
// for G-max, about the same for G-hyp) along every line parallel to the road. On lines at z = 14 … 72 m (the
// falloff), x in [−200, 200] m: the slope change per step, |h(x + s) − 2h(x) + h(x − s)| / s, at a step of h and of h/2.
// A C1 height's halves (ratio 2); a crease's stays (ratio 1).
//   node gradekinks.mjs [s = 0.1] [G = 0.35] [F = 60] [h = 0.02]
import { gradedFalloff, weight } from './prototype.js';

const slope = Number(process.argv[2] ?? 0.1), G = Number(process.argv[3] ?? 0.35), F = Number(process.argv[4] ?? 60), h = Number(process.argv[5] ?? 0.02);
const r = 13.5, f = 15, hh = h / 2;
const kinds = { none: null, gmax: 'max', ghyp: 'hyp', ghypk: 'hypk' };
const height = (kind, x, z) => {
    const h0 = slope * x, gap = 0 - h0, ff = kind ? gradedFalloff(kind, f, G, F, gap)[0] : f;
    return h0 + gap * weight(Math.abs(z), r, ff);
};
const res = { slope, G, F, h, r, f, kinksAt: { gmaxLower: +(G * f / 1.5 / slope).toFixed(2), gmaxCap: +(G * F / 1.5 / slope).toFixed(2), ghypCap: +((G / 1.5) * Math.sqrt(F * F - f * f) / slope).toFixed(2) }, slopeChangePerStep: {} };
for (const [name, kind] of Object.entries(kinds)) {
    let atH = 0, atH2 = 0, where = null;
    for (let z = 14; z <= 72.0001; z += 2) {
        const n = Math.floor(400 / hh) + 1, H = new Float64Array(n);
        for (let i = 0; i < n; i++) H[i] = height(kind, -200 + i * hh, z);
        for (let i = 2; i + 2 < n; i++) {
            const big = Math.abs(H[i + 2] - 2 * H[i] + H[i - 2]) / h, small = Math.abs(H[i + 1] - 2 * H[i] + H[i - 1]) / hh;
            if (big > atH) { atH = big; where = [+(-200 + i * hh).toFixed(2), z]; }
            if (small > atH2) atH2 = small;
        }
    }
    res.slopeChangePerStep[name] = { atH: +atH.toPrecision(3), atH2: +atH2.toPrecision(3), ratio: +(atH / atH2).toFixed(2), where };
}
console.log(JSON.stringify(res));
