// GPU tests for null-graph/terrain/draw (docs/terrain-design.md §9), E3.2:
//   EG1  no cracks: flights at grazing angles over hills, across column borders, tiles streamed in random order 0–20
//        frames after they are first wanted, over a magenta clear: no magenta pixel inside the ground (a magenta pixel
//        that does not reach the top row through magenta ones is a hole);
//   EG2  one surface: a debug variant writes each pixel's position (relative to the camera's cell); at pixels of the
//        unmorphed finest level, the surface query's support at the same (x, z) agrees within 1 mm.
// Two hosts, one file: `npm run test:gpu -- --only terrain`, `npm run test:gpu:browser -- --only terrain`.

import { NullGraph, Camera } from '../../dist/index.js';
import * as TT from '../../dist/terrain.js';
import { TerrainDraw, terrainRanges, selectTiles } from '../../dist/terrain-draw.js';
import { harnessEnv } from '../gpu/harness-env.mjs';
import { readTextureRGBA8 } from '../gpu/readback.mjs';
import { RECIPE, SEED, SRC } from '../fixtures/terrain-fixtures.mjs';

const { log, check, fatal, finish, saveImage } = harnessEnv('__TERRAIN_RESULTS__');
const W = 480, H = 270, L = RECIPE.cellSize, K = RECIPE.finestLevel, ranges = terrainRanges(K);
const engine = new NullGraph();
const init = await engine.init(null, { width: W, height: H });
if (!init.success) { fatal(init.error); throw new Error(init.error); }
const device = engine.device;

const screen = engine.createPass({ name: 'terrain', isMainScreenPass: true, clearValue: { r: 1, g: 0, b: 1, a: 1 } });
const draw = await TerrainDraw.create(engine, screen, { recipe: RECIPE, atlasTiles: 256 });
// EG2's debug variant: positions into an rgba32float target, cleared to alpha 0 where nothing is drawn
const posTex = device.createTexture({ size: [W, H], format: 'rgba32float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
const posDepth = device.createTexture({ size: [W, H], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT });
const posPass = engine.createPass({
    name: 'terrain positions', isMainScreenPass: false,
    colorAttachments: [{ view: posTex.createView(), clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' }],
    depthStencilAttachment: { view: posDepth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
});
const posDraw = await TerrainDraw.create(engine, posPass, { recipe: RECIPE, atlasTiles: 256, targetFormat: 'rgba32float', debug: 'position' });
const camera = new Camera(60, W / H, 0.25, 6000);
const surface = new TT.TerrainSurface(RECIPE, SEED, SRC, { cachedTiles: 1024, maxNewTiles: Infinity }), hit = TT.surfaceHit();

// ---------------------------------------------------------------------------------------------------------------
const made = new Map();
const name = k => `${k.column.x},${k.column.z},${k.level},${k.i},${k.j}`;
const tileOf = k => { const n = name(k); let t = made.get(n); if (!t) { t = TT.makeTile(RECIPE, SEED, SRC, k); made.set(n, t); } return t; };
/** The ground's absolute height at world metres (X, Z), cell y 0's frame. */
function groundAt(X, Z) {
    const cx = Math.floor(X / L), cz = Math.floor(Z / L);
    return surface.support({ cell: { x: BigInt(cx), y: 0n, z: BigInt(cz) }, x: X - cx * L, y: 512, z: Z - cz * L }, 4096, 4096, hit).y;
}
/** The camera at world (X, Y, Z): its cell and local position, the engine camera looking along (dx, dy, dz). */
function place(X, Y, Z, dx, dy, dz) {
    const cell = { x: BigInt(Math.floor(X / L)), y: BigInt(Math.floor(Y / L)), z: BigInt(Math.floor(Z / L)) };
    const local = [X - Number(cell.x) * L, Y - Number(cell.y) * L, Z - Number(cell.z) * L];
    camera.updateView(local, [local[0] + dx, local[1] + dy, local[2] + dz]);
    engine.updateCamera(camera);
    return { cell, local };
}
/** Every tile the full-detail cover needs (all its leaves and their ancestors), for a camera. */
function wanted(cell, local) {
    const leaves = selectTiles({ cellSize: L, finestLevel: K, ranges, radius: 1 }, { cell, x: local[0], y: local[1], z: local[2] }, () => true,
        column => TT.columnBounds(RECIPE, SRC, column));
    const out = new Map();
    for (const t of leaves) for (let k = t.level; k >= 0; k--) {
        const key = { column: t.column, level: k, i: t.i >> (t.level - k), j: t.j >> (t.level - k) };
        out.set(name(key), key);
    }
    return out;
}
/** Magenta pixels that do not reach the top row through magenta ones: holes in the ground. */
function holes(rgba) {
    const magenta = q => rgba[q * 4] === 255 && rgba[q * 4 + 1] === 0 && rgba[q * 4 + 2] === 255;
    const seen = new Uint8Array(W * H), stack = [];
    for (let x = 0; x < W; x++) if (magenta(x)) { seen[x] = 1; stack.push(x); }
    while (stack.length) {
        const q = stack.pop(), x = q % W, y = (q - x) / W;
        for (const n of [x > 0 ? q - 1 : -1, x < W - 1 ? q + 1 : -1, y > 0 ? q - W : -1, y < H - 1 ? q + W : -1]) {
            if (n >= 0 && !seen[n] && magenta(n)) { seen[n] = 1; stack.push(n); }
        }
    }
    let n = 0;
    for (let q = 0; q < W * H; q++) if (!seen[q] && magenta(q)) n++;
    return n;
}

// ---------------------------------------------------------------------------------------------------------------
// EG1: four flights of 60 frames at grazing angles, 3 m a frame, across column borders, tiles streaming
// ---------------------------------------------------------------------------------------------------------------
let seed = 0x9e1;
const U = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
const resident = new Map(), pending = new Map();
let frames = 0, framesWithHoles = 0, holePixels = 0, worst = 0, drawnSum = 0, coarseFineSum = 0, uploads = 0, evictions = 0;
for (let flight = 0; flight < 4; flight++) {
    const yaw = U() * Math.PI * 2, above = 6 + U() * 50, pitch = -(3 + U() * 12) * Math.PI / 180;
    const dx = Math.cos(yaw), dz = Math.sin(yaw);
    let X = 1024 - dx * 90 + (U() - 0.5) * 40, Z = 1024 - dz * 90 + (U() - 0.5) * 40;     // through a column corner
    for (let f = 0; f < 60; f++, frames++) {
        X += dx * 3; Z += dz * 3;
        const { cell, local } = place(X, groundAt(X, Z) + above, Z, dx * Math.cos(pitch), Math.sin(pitch), dz * Math.cos(pitch));
        const want = wanted(cell, local);
        for (const [n, key] of want) {
            if (resident.has(n)) { resident.get(n).last = frames; continue; }
            if (!pending.has(n)) pending.set(n, { key, at: frames + (key.level === 0 ? 0 : Math.floor(U() * 21)) });
        }
        for (const [n, p] of [...pending]) {
            if (p.at > frames) continue;
            pending.delete(n);
            if (!want.has(n)) continue;
            const t = tileOf(p.key);
            draw.setTile(t); posDraw.setTile(t); uploads++;
            resident.set(n, { key: p.key, last: frames });
        }
        // the least recently wanted out once the atlas is nearly full, never a tile wanted now
        if (resident.size > 220) {
            const old = [...resident].filter(([n]) => !want.has(n)).sort((a, b) => a[1].last - b[1].last).slice(0, resident.size - 200);
            for (const [n, r] of old) { draw.removeTile(r.key); posDraw.removeTile(r.key); resident.delete(n); evictions++; }
        }
        const drawn = draw.view(cell, local);
        drawnSum += drawn.length;
        coarseFineSum += drawn.reduce((s, t) => s + ((t.edges & 1) + ((t.edges >> 1) & 1) + ((t.edges >> 2) & 1) + ((t.edges >> 3) & 1)), 0);
        engine.render([screen]);
        const rgba = await readTextureRGBA8(device, engine.screenTexture, W, H, 'rgba8unorm');
        const h = holes(rgba);
        if (h > 0) { framesWithHoles++; holePixels += h; if (h > worst) { worst = h; await saveImage(`eg1-hole-flight${flight}-frame${f}`, rgba, W, H); } }
        if (flight === 0 && f === 30) await saveImage('eg1-flight0-frame30', rgba, W, H);
    }
}
log(`EG1: ${frames} frames, ${(drawnSum / frames).toFixed(1)} tiles drawn a frame, ${coarseFineSum} flagged edges in all; ${uploads} uploads, ${evictions} evictions`);
check('EG1: no hole in the ground in any frame, while tiles stream in and out', framesWithHoles === 0,
    `${framesWithHoles} of ${frames} frames with holes, ${holePixels} hole pixels, worst frame ${worst}`);
check('EG1: the flights crossed coarse-to-fine edges (the edge rule was exercised)', coarseFineSum > frames * 4, `${coarseFineSum} flagged edges`);

// ---------------------------------------------------------------------------------------------------------------
// EG2: one surface. Every tile near the camera resident; positions read back; support at the same (x, z)
// ---------------------------------------------------------------------------------------------------------------
async function readFloats(tex) {
    const bpr = W * 16, buf = device.createBuffer({ size: bpr * H, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const enc = device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: bpr }, [W, H]);
    device.queue.submit([enc.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const out = new Float32Array(buf.getMappedRange().slice(0));
    buf.unmap(); buf.destroy();
    return out;
}
let compared = 0, worstDy = 0, views = 0;
for (let v = 0; v < 6; v++) {
    const X = 300 + U() * 400, Z = 300 + U() * 400, yaw = U() * Math.PI * 2, pitch = -(25 + U() * 30) * Math.PI / 180;
    const { cell, local } = place(X, groundAt(X, Z) + 4 + U() * 10, Z, Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch));
    // every tile this view needs resident: the ones already there marked first, so that only others make room
    const want = wanted(cell, local);
    for (const [n] of want) if (resident.has(n)) resident.get(n).last = frames + v + 1000;
    for (const [n, key] of want) {
        if (resident.has(n)) continue;
        if (resident.size >= 250) {
            const old = [...resident].filter(([m]) => !want.has(m)).sort((a, b) => a[1].last - b[1].last)[0];
            draw.removeTile(old[1].key); posDraw.removeTile(old[1].key); resident.delete(old[0]);
        }
        const t = tileOf(key);
        draw.setTile(t); posDraw.setTile(t); resident.set(n, { key, last: frames + v + 1000 });
    }
    posDraw.view(cell, local);
    engine.render([posPass]);
    const P = await readFloats(posTex);
    views++;
    for (let q = 0; q < W * H && compared < 1000 * views; q += 7) {
        if (P[q * 4 + 3] !== 1) continue;
        const x = P[q * 4], y = P[q * 4 + 1], z = P[q * 4 + 2];
        if (Math.hypot(x - local[0], y - local[1], z - local[2]) > 40) continue;     // the unmorphed finest level (§6.4: 44.8 m)
        const ox = Math.floor(x / L), oz = Math.floor(z / L);
        surface.support({ cell: { x: cell.x + BigInt(ox), y: cell.y, z: cell.z + BigInt(oz) }, x: x - ox * L, y: 512, z: z - oz * L }, 4096, 4096, hit);
        const dy = Math.abs(hit.y - y);
        if (dy > worstDy) worstDy = dy;
        compared++;
    }
}
log(`EG2: ${compared} pixels within 40 m in ${views} views; the largest difference from support ${(worstDy * 1000).toFixed(4)} mm`);
check('EG2: the drawn finest level is the queried surface, within 1 mm', compared >= 1000 && worstDy <= 0.001, `${compared} pixels, worst ${worstDy} m`);
check('EG2: draw.stats after a view', posDraw.stats.drawnTiles > 0 && posDraw.stats.residentTiles === resident.size, JSON.stringify(posDraw.stats));

// refusals by name (§10)
let threw = '';
try { await TerrainDraw.create(engine, screen, { recipe: RECIPE, material: { wgsl: 'fn colour() -> vec3f { return vec3f(1.0); }' } }); } catch (e) { threw = e.message; }
check('a material without terrainColor is refused by name', /material WGSL does not define fn terrainColor\(p: vec3f, n: vec3f, w: vec4f\) -> vec3f/.test(threw), threw);
draw.destroy(); posDraw.destroy();
await finish(`EG1, EG2: all terrain GPU checks passed.`);
