// Diagnostic for run.mjs: the cost per sample near the road, on a quiet machine (run.mjs's own figure is taken while
// other valleys run beside it). As run.mjs: "all" considers every segment of the lap; "box64" gives each sample the
// list of segments that can reach the 64 m tile it lies in, as the library's stampsForBox does. Five rounds; the best.
//   ORION_VALLEY=<id> node cost.mjs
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
const r = road.shape.width / 2, f = road.falloff;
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
const relBand = Math.min((r + f) / 4, 2 * r), relEps = relBand / 8;
const L1 = xs.map((x, i) => listFor(x, zs[i], r + f)), L2 = xs.map((x, i) => listFor(x, zs[i], r + f + 8 + 1)), L3 = xs.map((x, i) => listFor(x, zs[i], r + f + relBand + relEps));
const best = (fn) => {
    let acc = 0, b = Infinity;
    for (let i = 0; i < 2000; i++) acc += fn(i)[0];
    for (let round = 0; round < 5; round++) {
        const t0 = performance.now();
        for (let i = 0; i < xs.length; i++) acc += fn(i)[0];
        b = Math.min(b, (performance.now() - t0) / xs.length);
    }
    return +(b * 1000).toFixed(2) + (acc > Infinity ? 1 : 0);
};
const meanLen = (L) => +(L.reduce((a, l) => a + l.length, 0) / L.length).toFixed(1);
const out = {
    valley: T.VALLEY_ID,
    allUs: { today: best((i) => todayCorridor(road, xs[i], zs[i])), walk: best((i) => smoothCorridor(closedRoad, xs[i], zs[i], { m: 'walk' })), s2: best((i) => smoothCorridorS2(closedRoad, xs[i], zs[i])) },
    box64Us: {
        today: best((i) => todayCorridor(road, xs[i], zs[i], L1[i])),
        s2: best((i) => smoothCorridorS2(closedRoad, xs[i], zs[i], { segs: L2[i] })),
        s2rel: best((i) => smoothCorridorS2(closedRoad, xs[i], zs[i], { segs: L3[i], rule: 'relative' })),
        meanSegments: { today: meanLen(L1), s2: meanLen(L2), s2rel: meanLen(L3) },
    },
    h0SampleHeightUs: best((i) => [NG.sampleHeight(recipe, G.SEED, () => others, { x: 0n, z: 0n }, xs[i % 4000], zs[i % 4000])]),
};
console.log(JSON.stringify(out));
