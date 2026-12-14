// Diagnostic for run.mjs: height jumps (metres) along lines off Orion Racer's centre line, today's corridor against the
// smooth one, on the terrain (h0 from the library, then the road stamp by the prototype).
//   ORION_VALLEY=<id> node jumps.mjs [offsets, comma-separated] [step]
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { smoothCorridor, smoothCorridorS2, smoothCorridorS3, todayCorridor } from './prototype.js';

const here = dirname(fileURLToPath(import.meta.url));
const ORION = resolve(process.env.NG_ORION_RACER ?? 'D:/orion-realms/orion-racer');
const G = await import(pathToFileURL(join(ORION, 'src/content/ground.js')).href);
const T = await import(pathToFileURL(join(ORION, 'src/content/track.js')).href);
const NG = await import(pathToFileURL(resolve(here, '../../../../dist/terrain.js')).href);
const { recipe, stamps } = G.GROUND;
const road = stamps.find((s) => s.id === 40), others = stamps.filter((s) => s !== road);
const closedRoad = { ...road, shape: { ...road.shape, closed: true } };
const h0At = (x, z) => NG.sampleHeight(recipe, G.SEED, () => others, { x: 0n, z: 0n }, x, z);
const offs = (process.argv[2] ?? '20,-20,25,-25').split(',').map(Number), step = +(process.argv[3] ?? 0.01);
const M = Math.floor(T.TRACK_LENGTH / step);
const fns = {
    today: (x, z) => todayCorridor(road, x, z),
    walk: (x, z) => smoothCorridor(closedRoad, x, z, { m: 'walk' }),
    s3: (x, z) => smoothCorridorS3(closedRoad, x, z, { Ec: 1 }),
    s2: (x, z) => smoothCorridorS2(closedRoad, x, z, {}),
    s2b15: (x, z) => smoothCorridorS2(closedRoad, x, z, { band: 15 }),
    s2b4: (x, z) => smoothCorridorS2(closedRoad, x, z, { band: 4 }),
    s2rel: (x, z) => smoothCorridorS2(closedRoad, x, z, { rule: 'relative' }),
};
const out = { valley: T.VALLEY_ID };
for (const off of offs) {
    const X = new Float64Array(M), Z = new Float64Array(M), H0 = new Float64Array(M);
    for (let i = 0; i < M; i++) { const fr = T.sampleTrackAt(i * step); X[i] = fr.x + fr.lx * off; Z[i] = fr.z + fr.lz * off; H0[i] = h0At(X[i], Z[i]); }
    // the terrain's own largest step over 1 cm, for scale
    let own = 0;
    for (let i = 0; i + 1 < M; i++) own = Math.max(own, Math.abs(H0[i + 1] - H0[i]));
    const row = { ownMaxStepCm: +(own * 100).toFixed(2) };
    for (const [name, fn] of Object.entries(fns)) {
        let prev = null, worst = 0, at = 0, over = 0;
        for (let i = 0; i < M; i++) {
            const a = fn(X[i], Z[i]), h = a[0] === 0 ? H0[i] : H0[i] + (a[1] - H0[i]) * a[0];
            if (prev !== null) {
                const j = Math.abs(h - prev) - Math.abs(H0[i] - H0[i - 1]);      // beyond the terrain's own change
                if (j > worst) { worst = j; at = i * step; }
                if (j > 0.01) over++;
            }
            prev = h;
        }
        row[name] = { worstJumpCm: +(worst * 100).toFixed(2), atS: +at.toFixed(2), stepsOver1cm: over };
    }
    out[off] = row;
    process.stderr.write(`${T.VALLEY_ID} ${off}: ${JSON.stringify(row)}\n`);
}
console.log(JSON.stringify(out));
