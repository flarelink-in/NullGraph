// Diagnostic for run.mjs: a candidate's analytic gradients (target and weight) against central differences, at random
// points within the reach of Orion Racer's road, and in a box about its tightest bend.
//   ORION_VALLEY=<id> node gradcheck.mjs [count]
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { smoothCorridor, smoothCorridorS2 } from './prototype.js';

const ORION = resolve(process.env.NG_ORION_RACER ?? 'D:/orion-realms/orion-racer');
const G = await import(pathToFileURL(join(ORION, 'src/content/ground.js')).href);
const T = await import(pathToFileURL(join(ORION, 'src/content/track.js')).href);
const road = G.GROUND.stamps.find((s) => s.id === 40);
const closedRoad = { ...road, shape: { ...road.shape, closed: true } };
const count = +(process.argv[2] ?? 4000);

// a fixed sequence, so runs compare
let seed = 12345;
const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296; };

const fns = {
    s1walk: (x, z) => smoothCorridor(closedRoad, x, z, { m: 'walk' }),
    s2: (x, z) => smoothCorridorS2(closedRoad, x, z, {}),
    s2b15: (x, z) => smoothCorridorS2(closedRoad, x, z, { band: 15 }),
    s2b4: (x, z) => smoothCorridorS2(closedRoad, x, z, { band: 4 }),
    s2rel: (x, z) => smoothCorridorS2(closedRoad, x, z, { rule: 'relative' }),
};
const h = 1e-5;
const reach = road.shape.width / 2 + road.falloff;
const out = {};
for (const [name, fn] of Object.entries(fns)) {
    let worstT = 0, worstW = 0, atT = null, atW = null;
    for (let i = 0; i < count; i++) {
        const s = rnd() * T.TRACK_LENGTH, off = (rnd() * 2 - 1) * reach, fr = T.sampleTrackAt(s);
        const x = fr.x + fr.lx * off, z = fr.z + fr.lz * off;
        const a = fn(x, z).slice();
        const xp = fn(x + h, z).slice(), xm = fn(x - h, z).slice(), zp = fn(x, z + h).slice(), zm = fn(x, z - h).slice();
        const fdTx = (xp[1] - xm[1]) / (2 * h), fdTz = (zp[1] - zm[1]) / (2 * h);
        const fdWx = (xp[0] - xm[0]) / (2 * h), fdWz = (zp[0] - zm[0]) / (2 * h);
        const eT = Math.max(Math.abs(fdTx - a[4]), Math.abs(fdTz - a[5])), eW = Math.max(Math.abs(fdWx - a[2]), Math.abs(fdWz - a[3]));
        if (eT > worstT) { worstT = eT; atT = { s: +s.toFixed(2), off: +off.toFixed(2), an: [a[4], a[5]], fd: [fdTx, fdTz] }; }
        if (eW > worstW) { worstW = eW; atW = { s: +s.toFixed(2), off: +off.toFixed(2), an: [a[2], a[3]], fd: [fdWx, fdWz] }; }
    }
    out[name] = { worstTargetSlopeErr: worstT, worstWeightSlopeErr: worstW, atT, atW };
    process.stderr.write(`${name}: T ${worstT.toExponential(2)}  w ${worstW.toExponential(2)}\n`);
}
console.log(JSON.stringify(out, null, 1));
