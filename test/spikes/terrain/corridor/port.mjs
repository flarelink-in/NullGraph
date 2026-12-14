// SC1's port against the prototype (docs/terrain-corridor-design.md, Results: the build): does the library's smooth
// corridor (dist/terrain.js) give prototype.js's bits (S2, the relative constants, D = Σφ·D_k) on Orion Racer's roads and
// valley floors (stamps 40 and 1)? Heights by sampleHeight and gradients by sampleGradient, on a flat base, against
// base + (T − base)·w and tx·w + (T − base)·wx from the prototype. Orion Racer is read from its checkout
// (D:/orion-realms/orion-racer, or NG_ORION_RACER).
//   npm run build:lib && node test/spikes/terrain/corridor/port.mjs [valleys]
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const ORION = resolve(process.env.NG_ORION_RACER ?? 'D:/orion-realms/orion-racer');
if (!process.env.ORION_VALLEY) {
    let bad = false;
    for (const v of (process.argv[2] ?? 'red-rock-v1,caldera-v1,sakura-v1,salt-flats-v1').split(',')) {
        const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, ORION_VALLEY: v }, encoding: 'utf8' });
        process.stdout.write(r.stdout); process.stderr.write(r.stderr);
        if (r.status !== 0) bad = true;
    }
    process.exit(bad ? 1 : 0);
}
const G = await import(pathToFileURL(join(ORION, 'src/content/ground.js')).href);
const NG = await import(pathToFileURL(join(repo, 'dist/terrain.js')).href);
const P = await import(pathToFileURL(join(repo, 'test/spikes/terrain/corridor/prototype.js')).href);
const { recipe, stamps } = G.GROUND;
const B = 300, flat = { ...recipe, layers: [], materials: [], base: B }, column = { x: 0n, z: 0n };
let seed = 12345;
const U = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
let fail = false;
for (const id of [40, 1]) {
    const st0 = stamps.find(s => s.id === id);
    if (!st0 || st0.shape.kind !== 'corridor') { console.log(`${process.env.ORION_VALLEY} stamp ${id}: none`); continue; }
    const lib = { ...st0, shape: { ...st0.shape, smooth: true } }, proto = { ...st0, shape: { ...st0.shape, closed: true } };
    const pts = st0.shape.points, K = pts.length - 1, reach = st0.shape.width / 2 + st0.falloff;
    let n = 0, hBits = 0, gBits = 0, worstG = 0, inside = 0;
    for (let q = 0; q < 6000; q++) {
        let x, z;
        if (q % 5 === 4) { x = U() * 4096; z = U() * 4096; }
        else {
            const k = Math.floor(U() * K), t = U(), a = pts[k], b = pts[k + 1], ex = b.x - a.x, ez = b.z - a.z, l = Math.sqrt(ex * ex + ez * ez);
            const off = (U() * 2 - 1) * (reach + 10);
            x = a.x + t * ex - (ez / l) * off; z = a.z + t * ez + (ex / l) * off;
        }
        if (x < -60 || x > 4150 || z < -60 || z > 4150) continue;
        n++;
        const hl = NG.sampleHeight(flat, G.SEED, () => [lib], column, x, z);
        const gl = NG.sampleGradient(flat, G.SEED, () => [lib], column, x, z);
        const [w, T, wx, wz, tx, tz] = P.smoothCorridorS2(proto, x, z, { rule: 'relative' });
        if (w > 0) inside++;
        const hp = w === 0 ? B : B + (T - B) * w;
        const gpx = w === 0 ? 0 : 0 + (tx - 0) * w + (T - B) * wx, gpz = w === 0 ? 0 : 0 + (tz - 0) * w + (T - B) * wz;
        if (!Object.is(hl, hp)) hBits++;
        if (!Object.is(gl[1], gpx) || !Object.is(gl[2], gpz)) { gBits++; worstG = Math.max(worstG, Math.abs(gl[1] - gpx), Math.abs(gl[2] - gpz)); }
        if (!Object.is(gl[0], hl)) { gBits++; }
    }
    console.log(`${process.env.ORION_VALLEY} stamp ${id} (${K} segments, width ${st0.shape.width}, falloff ${st0.falloff}): ${n} points (${inside} with w > 0); heights differing in bits ${hBits}; gradients ${gBits}${gBits ? ` (worst ${worstG})` : ''}`);
    if (hBits || gBits) fail = true;
}
process.exit(fail ? 1 : 0);
