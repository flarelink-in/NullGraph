// Diagnostic for run.mjs: where a candidate's ground departs from today's on a line off the centre line, and why: the
// distances (format 1's d, S1's blended D, S2's Dw), weights, targets and the gap at the worst places.
//   ORION_VALLEY=<id> node edge.mjs [offsets] [variant = s2]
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
const h0At = (x, z) => NG.sampleHeight(recipe, G.SEED, () => others, { x: 0n, z: 0n }, x, z);
const offs = (process.argv[2] ?? '13.5,-13.5,20,-20').split(',').map(Number);
const name = process.argv[3] ?? 's2';
const opts = name === 's2rel' ? { rule: 'relative' } : {};
const ds = 0.05, N = Math.floor(T.TRACK_LENGTH / ds);
for (const off of offs) {
    const rows = [];
    for (let i = 0; i < N; i++) {
        const fr = T.sampleTrackAt(i * ds), x = fr.x + fr.lx * off, z = fr.z + fr.lz * off;
        const a = todayCorridor(road, x, z).slice(), b = smoothCorridor(closedRoad, x, z, { m: 'walk' }).slice(), c = smoothCorridorS2(closedRoad, x, z, opts).slice();
        if (a[0] === 0 && b[0] === 0 && c[0] === 0) continue;
        const h0 = h0At(x, z), ht = h0 + (a[1] - h0) * a[0], h1 = h0 + (b[1] - h0) * b[0], h2 = h0 + (c[1] - h0) * c[0];
        rows.push({ s: i * ds, h0, ht, h1, h2, d: a[6], D1: b[6], Dw: c[6], wt: a[0], w1: b[0], w2: c[0], Tt: a[1], T1: b[1], T2: c[1], k: a[7] });
    }
    rows.sort((p, q) => Math.abs(q.h2 - q.ht) - Math.abs(p.h2 - p.ht));
    console.log(`=== ${T.VALLEY_ID} offset ${off}: the 6 places where ${name} moves most from today (and S1 walk beside)`);
    const seen = [];
    for (const r of rows) {
        if (seen.some((s) => Math.abs(s - r.s) < 20)) continue;
        seen.push(r.s);
        const f = (v) => v.toFixed(3);
        console.log(`s ${r.s.toFixed(2)} k ${r.k}  moved ${name} ${f(r.h2 - r.ht)} walk ${f(r.h1 - r.ht)} | gap ${f(r.Tt - r.h0)} | d ${f(r.d)} D1 ${f(r.D1)} Dw ${f(r.Dw)} | w ${f(r.wt)} ${f(r.w1)} ${f(r.w2)} | T ${f(r.Tt)} ${f(r.T1)} ${f(r.T2)}`);
        if (seen.length >= 6) break;
    }
}
