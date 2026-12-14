// Diagnostic: Orion Racer's valley floor (stamp 1, a format-1 corridor 116 m wide) has seams of its own. At each
// interior joint, along its bisector on the inner side, from the centre line out to the reach: the flattened height
// just either side of the bisector (±1 mm), on the ground before the stamp (the noise alone; stamp 1 comes first).
// The largest jump over the joints, and where.
//   ORION_VALLEY=<id> node valley.mjs
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { todayCorridor } from './prototype.js';

const here = dirname(fileURLToPath(import.meta.url));
const ORION = resolve(process.env.NG_ORION_RACER ?? 'D:/orion-realms/orion-racer');
const G = await import(pathToFileURL(join(ORION, 'src/content/ground.js')).href);
const T = await import(pathToFileURL(join(ORION, 'src/content/track.js')).href);
const NG = await import(pathToFileURL(resolve(here, '../../../../dist/terrain.js')).href);
const { recipe, stamps } = G.GROUND;
const v = stamps.find((s) => s.id === 1 && s.shape.kind === 'corridor');
if (!v) { console.log(JSON.stringify({ valley: T.VALLEY_ID, stamp: 1, note: 'no valley corridor' })); process.exit(0); }
const p = v.shape.points, r = v.shape.width / 2, reach = r + v.falloff;
const base = (x, z) => NG.sampleHeight(recipe, G.SEED, () => [], { x: 0n, z: 0n }, x, z);
const flat = (x, z) => { const a = todayCorridor(v, x, z), h0 = base(x, z); return h0 + (a[1] - h0) * a[0]; };
let worst = { m: 0 }, over10cm = 0;
for (let j = 1; j + 1 < p.length; j++) {
    const ux0 = p[j].x - p[j - 1].x, uz0 = p[j].z - p[j - 1].z, l0 = Math.hypot(ux0, uz0);
    const ux1 = p[j + 1].x - p[j].x, uz1 = p[j + 1].z - p[j].z, l1 = Math.hypot(ux1, uz1);
    const ax = ux0 / l0 + ux1 / l1, az = uz0 / l0 + uz1 / l1, al = Math.hypot(ax, az);
    // the bisector's normal (across the joint), and the inner side: toward the turn
    const nx = -az / al, nz = ax / al, cross = (ux0 / l0) * (uz1 / l1) - (uz0 / l0) * (ux1 / l1), side = cross > 0 ? 1 : -1;
    let jointWorst = 0;
    for (let d = 0.5; d < reach; d += 0.5) {
        const x = p[j].x + nx * side * d, z = p[j].z + nz * side * d, ex = (ax / al) * 0.001, ez = (az / al) * 0.001;
        const jump = Math.abs(flat(x + ex, z + ez) - flat(x - ex, z - ez));
        if (jump > jointWorst) jointWorst = jump;
        if (jump > worst.m) worst = { m: jump, joint: j, d, turnDeg: +(Math.acos(Math.max(-1, Math.min(1, (ux0 * ux1 + uz0 * uz1) / (l0 * l1)))) * 180 / Math.PI).toFixed(2) };
    }
    if (jointWorst > 0.1) over10cm++;
}
console.log(JSON.stringify({ valley: T.VALLEY_ID, stamp: 1, points: p.length, width: v.shape.width, falloff: v.falloff, largestJump: { ...worst, m: +worst.m.toFixed(3) }, jointsOver10cm: over10cm }));
