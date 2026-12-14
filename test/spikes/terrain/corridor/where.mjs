// Diagnostic for run.mjs: where along a line `off` metres from Orion Racer's centre line the smooth corridor (and
// today's) jumps, and how the window size changes it. ORION_VALLEY=<id> node where.mjs [off] [step]
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { smoothCorridor, todayCorridor } from './prototype.js';

const here = dirname(fileURLToPath(import.meta.url));
const ORION = resolve(process.env.NG_ORION_RACER ?? 'D:/orion-realms/orion-racer');
const G = await import(pathToFileURL(join(ORION, 'src/content/ground.js')).href);
const T = await import(pathToFileURL(join(ORION, 'src/content/track.js')).href);
const road = G.GROUND.stamps.find((s) => s.id === 40);
const closedRoad = { ...road, shape: { ...road.shape, closed: true } };
const off = +(process.argv[2] ?? 20), step = +(process.argv[3] ?? 0.01);
const M = Math.floor(T.TRACK_LENGTH / step);
const fns = {
    today: (x, z) => todayCorridor(road, x, z),
    m2: (x, z) => smoothCorridor(closedRoad, x, z, { m: 2 }),
    m6: (x, z) => smoothCorridor(closedRoad, x, z, { m: 6 }),
    walk: (x, z) => smoothCorridor(closedRoad, x, z, { m: 'walk' }),
    walk05: (x, z) => smoothCorridor(closedRoad, x, z, { m: 'walk', beta: 0.5 }),
};
for (const [name, fn] of Object.entries(fns)) {
    // target and weight jumps between consecutive steps (a jump in w·(T − h0) is what the height shows)
    const jumps = [];
    let prev = null;
    for (let i = 0; i < M; i++) {
        const fr = T.sampleTrackAt(i * step), x = fr.x + fr.lx * off, z = fr.z + fr.lz * off;
        const a = fn(x, z).slice();
        if (prev) {
            const dT = Math.abs(a[1] - prev[1]), dW = Math.abs(a[0] - prev[0]);
            if (dT > 0.02 || dW > 0.01) jumps.push({ s: +(i * step).toFixed(2), dT: +dT.toFixed(3), dW: +dW.toFixed(3), w: +a[0].toFixed(3), k: a[7], kPrev: prev[7], curv: +fr.curvature.toFixed(4), R: +(1 / Math.abs(fr.curvature)).toFixed(1) });
        }
        prev = a;
    }
    console.log(name, jumps.length, JSON.stringify(jumps.slice(0, 12)));
}
