// SC1's cost, on the library itself (docs/terrain-corridor-design.md, Results: the build). On Orion Racer's four valleys,
// read from its checkout (D:/orion-realms/orion-racer, or NG_ORION_RACER), with each valley's stamps as they are and with
// corridors made smooth:
//   - the road's tiles: 64 of the finest tiles the road's segment lists reach (r + f + c + η about each segment's box),
//     spread over that set, the road smooth;
//   - under the road: 32 finest tiles under the road, spread along it, the road and the valley floor smooth;
//   - points: sampleHeight at 20,000 points within 28 m of the road's centre line, the road smooth.
// Best of 5 rounds, one process per valley; run it on a quiet machine.
//   npm run build:lib && node test/spikes/terrain/corridor/libcost.mjs
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const ORION = resolve(process.env.NG_ORION_RACER ?? 'D:/orion-realms/orion-racer');
if (!process.env.ORION_VALLEY) {
    for (const v of ['red-rock-v1', 'caldera-v1', 'sakura-v1', 'salt-flats-v1']) {
        const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, ORION_VALLEY: v }, encoding: 'utf8' });
        process.stdout.write(r.stdout + r.stderr);
    }
    process.exit(0);
}
const G = await import(pathToFileURL(join(ORION, 'src/content/ground.js')).href);
const T = await import(pathToFileURL(resolve(here, '../../../../dist/terrain.js')).href);
const { recipe, stamps } = G.GROUND, seed = G.SEED, A = { x: 0n, z: 0n };
const smoothen = test => stamps.map(s => s.shape.kind === 'corridor' && test(s) ? { ...s, shape: { ...s.shape, smooth: true } } : s);
const roadSmooth = smoothen(s => s.id === 40), allSmooth = smoothen(() => true);
const road = stamps.find(s => s.id === 40), pts = road.shape.points, K = pts.length - 1;
const Ts = recipe.cellSize / (1 << recipe.finestLevel), side = 1 << recipe.finestLevel;
const key = (i, j) => ({ column: A, level: recipe.finestLevel, i, j });

// the road's tiles
const r = road.shape.width / 2, f = road.falloff, c = Math.min((r + f) / 4, 0.8 * r), reach = r + f + c + c / 8, seen = new Map();
for (let k = 0; k < K; k++) {
    const x0 = Math.min(pts[k].x, pts[k + 1].x) - reach, x1 = Math.max(pts[k].x, pts[k + 1].x) + reach;
    const z0 = Math.min(pts[k].z, pts[k + 1].z) - reach, z1 = Math.max(pts[k].z, pts[k + 1].z) + reach;
    for (let i = Math.floor(x0 / Ts); i <= Math.floor(x1 / Ts); i++) for (let j = Math.floor(z0 / Ts); j <= Math.floor(z1 / Ts); j++) {
        if (i >= 0 && j >= 0 && i < side && j < side) seen.set(i + ',' + j, key(i, j));
    }
}
const reached = [...seen.values()], roadTiles = [];
for (let q = 0; q < 64; q++) roadTiles.push(reached[Math.floor((q + 0.5) * reached.length / 64)]);
// under the road
const under = [];
for (let q = 0; q < 32; q++) { const p = pts[Math.floor((q + 0.5) * K / 32)]; under.push(key(Math.floor(p.x / Ts), Math.floor(p.z / Ts))); }
// points within 28 m of the centre line
let s0 = 7;
const U = () => (s0 = (Math.imul(s0, 1664525) + 1013904223) >>> 0) / 4294967296;
const P = [];
while (P.length < 20000) {
    const k = Math.floor(U() * K), t = U(), a = pts[k], b = pts[k + 1], ex = b.x - a.x, ez = b.z - a.z, l = Math.sqrt(ex * ex + ez * ez), o = (U() * 2 - 1) * 28;
    const x = a.x + t * ex - (ez / l) * o, z = a.z + t * ez + (ex / l) * o;
    if (x >= 0 && x < recipe.cellSize && z >= 0 && z < recipe.cellSize) P.push([x, z]);
}

const best = fn => { fn(); let m = Infinity; for (let round = 0; round < 5; round++) { const t0 = performance.now(); fn(); m = Math.min(m, performance.now() - t0); } return m; };
const tiles = (list, keys) => best(() => { for (const k of keys) T.makeTile(recipe, seed, () => list, k); }) / keys.length;
const points = list => best(() => { for (const [x, z] of P) T.sampleHeight(recipe, seed, () => list, A, x, z); }) * 1000 / P.length;
const pct = (a, b) => `${b > a ? '+' : ''}${((b / a - 1) * 100).toFixed(0)} %`;
const [t0, t1] = [tiles(stamps, roadTiles), tiles(roadSmooth, roadTiles)];
const [u0, u1] = [tiles(stamps, under), tiles(allSmooth, under)];
const [p0, p1] = [points(stamps), points(roadSmooth)];
const floor = stamps.some(s => s.id !== 40 && s.shape.kind === 'corridor') ? 'the road and the floor smooth' : 'the road smooth (no corridor floor)';
console.log(`${process.env.ORION_VALLEY}: the road's ${reached.length} tiles ${t0.toFixed(2)} / ${t1.toFixed(2)} ms (${pct(t0, t1)}); `
    + `under the road, ${floor}, ${u0.toFixed(2)} / ${u1.toFixed(2)} ms (${pct(u0, u1)}); a point ${p0.toFixed(2)} / ${p1.toFixed(2)} µs (+${(p1 - p0).toFixed(2)} µs)`);
