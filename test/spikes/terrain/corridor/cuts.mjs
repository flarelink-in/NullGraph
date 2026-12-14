// Diagnostic for the design's facts: the road's steepest segment grade, and how deep the road cuts into the ground
// and how high it fills above it, where its weight is not 0 (format 1's corridor). Every 2 m of track, from the centre
// line to the reach on both sides, every 0.5 m.
//   ORION_VALLEY=<id> node cuts.mjs
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { todayCorridor } from './prototype.js';

const here = dirname(fileURLToPath(import.meta.url));
const ORION = resolve(process.env.NG_ORION_RACER ?? 'D:/orion-realms/orion-racer');
const G = await import(pathToFileURL(join(ORION, 'src/content/ground.js')).href);
const T = await import(pathToFileURL(join(ORION, 'src/content/track.js')).href);
const NG = await import(pathToFileURL(resolve(here, '../../../../dist/terrain.js')).href);
const { recipe, stamps } = G.GROUND;
const road = stamps.find((s) => s.id === 40), others = stamps.filter((s) => s !== road);
const h0At = (x, z) => NG.sampleHeight(recipe, G.SEED, () => others, { x: 0n, z: 0n }, x, z);
const p = road.shape.points;
let maxGrade = 0;
for (let k = 0; k + 1 < p.length; k++) maxGrade = Math.max(maxGrade, Math.abs(p[k + 1].y - p[k].y) / Math.hypot(p[k + 1].x - p[k].x, p[k + 1].z - p[k].z));
const reach = road.shape.width / 2 + road.falloff;
let cut = { m: 0 }, fill = { m: 0 };
for (let s = 0; s < T.TRACK_LENGTH; s += 2) {
    const fr = T.sampleTrackAt(s);
    for (const side of [1, -1]) for (let o = 0; o <= reach; o += 0.5) {
        const x = fr.x + fr.lx * o * side, z = fr.z + fr.lz * o * side, a = todayCorridor(road, x, z);
        if (a[0] === 0) continue;
        const gap = a[1] - h0At(x, z);
        if (-gap > cut.m) cut = { m: -gap, s, off: o * side };
        if (gap > fill.m) fill = { m: gap, s, off: o * side };
    }
}
const r2 = (v) => +v.toFixed(2);
console.log(JSON.stringify({ valley: T.VALLEY_ID, maxSegmentGrade: +maxGrade.toFixed(4), yRange: [r2(Math.min(...p.map((q) => q.y))), r2(Math.max(...p.map((q) => q.y)))], deepestCut: { ...cut, m: r2(cut.m) }, highestFill: { ...fill, m: r2(fill.m) } }));
