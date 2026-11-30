// GPU tests for null-graph/terrain/draw (docs/terrain-design.md §9), E3.2 and E3.3:
//   EG1  no cracks: flights at grazing angles over hills, across column borders, tiles streamed in random order 0–20
//        frames after they are first wanted, over a magenta clear: no magenta pixel inside the ground (a magenta pixel
//        that does not reach the top row through magenta ones is a hole);
//   EG2  one surface: a debug variant writes each pixel's position (relative to the camera's cell); at pixels of the
//        unmorphed finest level, the surface query's support at the same (x, z) agrees within 1 mm, near column 0 and
//        at columns 2^40 and -2^62;
//   EG3  the rebase: one pose on a cell border (x, z, a corner, y) drawn from the cells either side: the same tiles,
//        each pixel's ground within 1 mm (plus the raster's sub-pixel snapping), the horizon within 1 pixel, no seam;
//   EG6  shadows (E3.3): a ridge's shadow where the surface query puts it (silhouette agreement), no acne, and the
//        casters' lifecycle (once per cascade, idempotent, removed by destroy, the atlas path refused);
//   EH22 the extraction gate (E3.5): a corridor landscape and a stepped plateau, unlike it in every size, drawn through
//        the same adapter: no hole, and the finest level within 1 mm of the query;
//   EG7  the material's own bindings (NG-28, 1.3.3; docs/terrain-requests-design.md): a caller's uniform drawn and
//        rewritten between frames, an unread binding kept, the receiver beside it, group 3, draw.batch moved;
//   EG8  the atlas past 256 layers on a device init creates (NG-29, 1.3.3), and refused on the baseline device.
//   EG10 an arrival morphs in (NG-35, 1.3.4): the surface stays where it was, no crack through the fade, the levels one at
//        a time, and at the end the positions of a draw without the fade;
//   EG9  the culls change no pixel (NG-34, 1.3.4; docs/terrain-streaming-requests-design.md): the colour batch culled to
//        the camera and each cascade to its volume, the frames equal to those with every tile, byte for byte.
// Two hosts, one file: `npm run test:gpu -- --only terrain`, `npm run test:gpu:browser -- --only terrain`.

import { NullGraph, Camera } from '../../dist/index.js';
import * as TT from '../../dist/terrain.js';
import { TerrainDraw, terrainRanges, selectTiles } from '../../dist/terrain-draw.js';
import { ShadowSystem } from '../../dist/shadows.js';
import { harnessEnv } from '../gpu/harness-env.mjs';
import { readTextureRGBA8 } from '../gpu/readback.mjs';
import { RECIPE, SEED, SRC } from '../fixtures/terrain-fixtures.mjs';
import { adapter } from '../fixtures/terrain-eh22-adapter.mjs';
import { CORRIDOR } from '../fixtures/terrain-eh22-corridor.mjs';
import { PLATEAU } from '../fixtures/terrain-eh22-plateau.mjs';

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
function wanted(cell, local, rs = ranges, recipe = RECIPE) {
    const leaves = selectTiles({ cellSize: L, finestLevel: K, ranges: rs, radius: 1 }, { cell, x: local[0], y: local[1], z: local[2] }, () => true,
        column => TT.columnBounds(recipe, SRC, column));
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
// six views near column 0, then two at columns 2^40 and -2^62 (I8: no large-coordinate cancellation in the cell's frame)
const FAR = [{ x: 1n << 40n, z: -(1n << 40n) }, { x: -(1n << 62n), z: (1n << 62n) - 1n }];
for (let v = 0; v < 8; v++) {
    const X = 300 + U() * 400, Z = 300 + U() * 400, yaw = U() * Math.PI * 2, pitch = -(25 + U() * 30) * Math.PI / 180;
    const dir = [Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch)];
    let cell, local;
    if (v < 6) ({ cell, local } = place(X, groundAt(X, Z) + 4 + U() * 10, Z, ...dir));
    else {
        const col = FAR[v - 6], h = surface.support({ cell: { x: col.x, y: 0n, z: col.z }, x: X, y: 512, z: Z }, 4096, 4096, hit).y + 4 + U() * 10;
        const cy = Math.floor(h / L);
        cell = { x: col.x, y: BigInt(cy), z: col.z };
        local = [X, h - cy * L, Z];
        camera.updateView(local, [local[0] + dir[0], local[1] + dir[1], local[2] + dir[2]]);
        engine.updateCamera(camera);
    }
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
log(`EG2: ${compared} pixels within 40 m in ${views} views (two at columns 2^40 and -2^62); the largest difference from support ${(worstDy * 1000).toFixed(4)} mm`);
check('EG2: the drawn finest level is the queried surface, within 1 mm, near column 0 and at 2^40 and -2^62', compared >= 8000 && worstDy <= 0.001, `${compared} pixels, worst ${worstDy} m`);
check('EG2: draw.stats after a view', posDraw.stats.drawnTiles > 0 && posDraw.stats.residentTiles === resident.size, JSON.stringify(posDraw.stats));

// ---------------------------------------------------------------------------------------------------------------
// EG3: the rebase. One pose on a cell border, drawn from the cell on either side with the same tiles resident: the
// same tiles and edges drawn, the same ground, the same horizon, no seam. Below the border, the pose is 2^-20 m (about
// 1 µm) short of it, which as an f32 is the border itself: the same pose to the uniform's precision, in a valid frame
// (selection takes [0, L) only).
// Its own draws, with ranges of 61.3 m doubling: on a border, a tile's distance is a multiple of a power of two, and
// with the default ranges often exactly one, so 1 µm decides the selection (a tie, not the rebase). No tile distance
// equals 61.3·2^n m. The vertical crossing's recipe lifts the ground to about 1,004 m near the camera, 20 m below cell
// y 1's floor, so that it is seen from close by
// ---------------------------------------------------------------------------------------------------------------
{
    for (const r of resident.values()) { draw.removeTile(r.key); posDraw.removeTile(r.key); }
    resident.clear();
    draw.view({ x: 0n, y: 0n, z: 0n }, [0, 0, 0]); posDraw.view({ x: 0n, y: 0n, z: 0n }, [0, 0, 0]);   // nothing resident: nothing drawn
    const R3 = terrainRanges(K, 61.3), HIGH = { ...RECIPE, base: 1004 - groundAt(500, 500) };
    let d3 = null, p3 = null, drawing = null;
    const held = new Map(), made3 = new Map();
    const tile3 = (recipe, key) => { const n = (recipe === HIGH ? 'high ' : '') + name(key); let tile = made3.get(n); if (!tile) { tile = TT.makeTile(recipe, SEED, SRC, key); made3.set(n, tile); } return tile; };
    // a pixel's footprint at a distance (the camera's 60° by 270 pixels); the rasterizer snaps vertices to 1/256 of a
    // pixel (8 sub-pixel bits, D3D12's minimum and common Vulkan and Metal GPUs'), which moves a far triangle by that
    const footprint = dist => dist * 2 * Math.tan(Math.PI / 6) / H;
    const E = 2 ** -20;
    const borders = [
        { recipe: RECIPE, at: [1024, 0, 300], cross: [1, 0, 0], look: [-0.8, -0.35, 0.5] },
        { recipe: RECIPE, at: [300, 0, 1024], cross: [0, 0, 1], look: [0.5, -0.35, -0.8] },
        { recipe: RECIPE, at: [1024, 0, 1024], cross: [1, 0, 1], look: [-0.6, -0.4, -0.7] },
        { recipe: HIGH, at: [500, 1024, 500], cross: [0, 1, 0], look: [0.3, -0.9, 0.3], absolute: true },
    ];
    const failed = [];
    let seams = 0, crossing = 0;
    for (const b of borders) {
        if (drawing !== b.recipe) {                                       // a recipe's own pair of draws
            d3?.destroy(); p3?.destroy(); held.clear();
            d3 = await TerrainDraw.create(engine, screen, { recipe: b.recipe, atlasTiles: 256, ranges: R3 });
            p3 = await TerrainDraw.create(engine, posPass, { recipe: b.recipe, atlasTiles: 256, ranges: R3, targetFormat: 'rgba32float', debug: 'position' });
            drawing = b.recipe;
        }
        const Y = b.absolute ? b.at[1] : groundAt(b.at[0], b.at[2]) + 20, l = Math.hypot(...b.look), dir = b.look.map(v => v / l);
        const frames = [-E, 0].map(shift => {
            const at = [b.at[0] + shift * b.cross[0], Y + shift * b.cross[1], b.at[2] + shift * b.cross[2]];
            const cell = { x: BigInt(Math.floor(at[0] / L)), y: BigInt(Math.floor(at[1] / L)), z: BigInt(Math.floor(at[2] / L)) };
            return { at, cell, local: [at[0] - Number(cell.x) * L, at[1] - Number(cell.y) * L, at[2] - Number(cell.z) * L] };
        });
        // the same tiles resident for both frames: those of the columns both neighbourhoods hold
        const inBoth = c => frames.every(f => c.x - f.cell.x >= -1n && c.x - f.cell.x <= 1n && c.z - f.cell.z >= -1n && c.z - f.cell.z <= 1n);
        const keep = new Map();
        for (const f of frames) for (const [n, key] of wanted(f.cell, f.local, R3, b.recipe)) if (inBoth(key.column)) keep.set(n, key);
        for (const [n, key] of [...held]) if (!keep.has(n)) { d3.removeTile(key); p3.removeTile(key); held.delete(n); }
        for (const [n, key] of keep) if (!held.has(n)) { const tile = tile3(b.recipe, key); d3.setTile(tile); p3.setTile(tile); held.set(n, key); }
        const shots = [];
        for (const f of frames) {
            place(f.at[0], f.at[1], f.at[2], dir[0], dir[1], dir[2]);
            f.drawn = d3.view(f.cell, f.local).map(d => `${d.column.x},${d.column.z},${d.level},${d.i},${d.j}:${d.edges}`).sort().join(' ');
            p3.view(f.cell, f.local);
            engine.render([screen, posPass]);
            shots.push({ rgba: await readTextureRGBA8(device, engine.screenTexture, W, H, 'rgba8unorm'), P: await readFloats(posTex), cell: f.cell });
        }
        // each pixel's ground in the upper frame's coordinates, where both draw ground and its four neighbours continue it
        // (a silhouette pixel may see either side of an edge: the horizon check covers silhouettes). A rebase error moves
        // the ground. The raster's snapping moves a pixel's sample point along it, by up to the pixel's footprint / 256,
        // and a little across it. So the measure is the distance from A's point to B's surface along B's normal (from
        // its neighbours), within 1 mm plus footprint / 256; the slide along the surface is recorded
        const [A, B] = shots, cam = frames[1].local;
        const at = (s, q) => [s.P[q * 4] + Number(s.cell.x - B.cell.x) * L, s.P[q * 4 + 1] + Number(s.cell.y - B.cell.y) * L, s.P[q * 4 + 2] + Number(s.cell.z - B.cell.z) * L];
        const ground = (s, q) => s.P[q * 4 + 3] === 1;
        let compared = 0, near = 0, worst = 0, worstAt = 0, worstShare = 0, nearWorst = 0, slide = 0, horizon = 0, differ = 0, colour = 0;
        for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
            const q = y * W + x;
            if (!ground(A, q) || !ground(B, q)) continue;
            const pa = at(A, q), pb = at(B, q), dist = Math.hypot(pb[0] - cam[0], pb[1] - cam[1], pb[2] - cam[2]);
            let continuous = true;
            for (const n of [q - 1, q + 1, q - W, q + W]) {
                if (!ground(B, n)) { continuous = false; break; }
                const pn = at(B, n);
                if (Math.hypot(pn[0] - pb[0], pn[1] - pb[1], pn[2] - pb[2]) > Math.max(1, 0.02 * dist)) { continuous = false; break; }   // a pixel's footprint grows with distance
            }
            if (!continuous) continue;
            const e = at(B, q + 1), w = at(B, q - 1), s = at(B, q + W), m = at(B, q - W);
            const u = [e[0] - w[0], e[1] - w[1], e[2] - w[2]], v = [s[0] - m[0], s[1] - m[1], s[2] - m[2]];
            const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], nl = Math.hypot(...n);
            if (!(nl > 0)) continue;
            compared++;
            const d = Math.abs(((pa[0] - pb[0]) * n[0] + (pa[1] - pb[1]) * n[1] + (pa[2] - pb[2]) * n[2]) / nl);
            const share = d / (0.001 + footprint(dist) / 256);
            if (share > worstShare) { worstShare = share; worst = d; worstAt = dist; }
            if (dist < 100) { near++; nearWorst = Math.max(nearWorst, d); }
            slide = Math.max(slide, Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]));
        }
        for (let x = 0; x < W; x++) {
            const top = s => { for (let y = 0; y < H; y++) if (ground(s, y * W + x)) return y; return H; };
            horizon = Math.max(horizon, Math.abs(top(A) - top(B)));
        }
        for (let q = 0; q < W * H; q++) {
            const o = q * 4, c = Math.max(Math.abs(A.rgba[o] - B.rgba[o]), Math.abs(A.rgba[o + 1] - B.rgba[o + 1]), Math.abs(A.rgba[o + 2] - B.rgba[o + 2]));
            if (c > 8) differ++;
            colour = Math.max(colour, c);
        }
        const seam = holes(A.rgba) + holes(B.rgba), sameTiles = frames[0].drawn === frames[1].drawn, tiles = frames[1].drawn.split(' ').length;
        log(`   EG3 crossing ${crossing} (${['x', 'z', 'a corner', 'y'][crossing]}): ${sameTiles ? 'the same' : 'NOT the same'} ${tiles} tiles and edges drawn; ${compared} pixels compared, ${near} within 100 m; the ground within ${(nearWorst * 1000).toFixed(4)} mm within 100 m, and at most ${(worstShare * 100).toFixed(0)}% of the bound (${(worst * 1000).toFixed(3)} mm at ${worstAt.toFixed(0)} m); sample points slid along it up to ${(slide * 1000).toFixed(1)} mm; horizon ${horizon} px; ${seam} hole pixels; colour: ${differ} pixels changed by more than 8, the most by ${colour} (recorded)`);
        if (!(sameTiles && compared >= 20000 && near >= 1000 && worstShare <= 1 && horizon <= 1 && seam === 0)) failed.push(crossing);
        seams += seam;
        crossing++;
    }
    d3.destroy(); p3.destroy();
    check('EG3: one pose on a cell border, drawn from either side: the same tiles, the ground within 1 mm plus the raster\'s 1/256-pixel snapping, the horizon within 1 pixel, no seam (the rebase)', failed.length === 0,
        failed.length ? `crossings ${failed.join(', ')} failed (above)` : `4 crossings; ${seams} hole pixels`);
}

// ---------------------------------------------------------------------------------------------------------------
// EG6: shadows. Flat ground with a 25 m ridge under a sun 31° up from the east. The shadow term is drawn as white (lit)
// or black, and a position pass places each pixel:
// - silhouette agreement: on ground facing the sun, the shadow where the surface query's ray toward the sun says, away
//   from the shadow's edge by a margin of a few of the cascade's texels;
// - no acne: the casters' own bias is the only guard (no receiver bias, no normal offset);
// - lifecycle: one batch per cascade, idempotent when calls overlap, another system and the atlas path refused,
//   removed by destroy() (also during the compile), and then no shadow
// ---------------------------------------------------------------------------------------------------------------
{
    const RIDGE = { ...RECIPE, base: 10, layers: [], materials: [] };
    const ridgeStamp = { id: 40, priority: 0, anchor: { x: 0n, z: 0n }, shape: { kind: 'rect', x: 500, z: 500, half: [3, 60], axis: [1, 0] }, falloff: 20, op: 'raise', amount: 25 };
    const ridgeSrc = () => [ridgeStamp];
    const SHADE = { wgsl: 'fn terrainColor(p: vec3f, n: vec3f, w: vec4f) -> vec3f { return vec3f(terrainShadow(p)); }' };
    // no receiver bias and no normal offset: the caster's own bias (TerrainDraw.casters' default) is the only guard against
    // acne, so EG6 tests it. (The system's default receiver bias, 0.0015 in NDC, is about a metre here, and alone prevents acne.)
    const shadows = new ShadowSystem(engine, { cascades: 2, resolution: 2048, shadowDistance: 400, constantBias: 0, normalOffsetTexels: 0 });
    shadows.setLight([-1, -0.6, 0]);
    const sun = (() => { const s = [1, 0.6, 0], l = Math.hypot(...s); return s.map(v => v / l); })();
    const target = device.createTexture({ size: [W, H], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const depth = device.createTexture({ size: [W, H], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT });
    const lit = engine.createPass({
        name: 'terrain shadows', isMainScreenPass: false,
        colorAttachments: [{ view: target.createView(), clearValue: { r: 1, g: 0, b: 1, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment: { view: depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
    const refusal = async f => { try { await f(); return 'not refused'; } catch (e) { return String(e.message); } };
    const counts = () => [0, 1].map(k => shadows.getCascade(k).pass.batches.length);
    const before = counts();
    const shade = await TerrainDraw.create(engine, lit, { recipe: RIDGE, targetFormat: 'rgba8unorm', shadows, material: SHADE });
    const overlap = await refusal(() => Promise.all([shade.casters(shadows), shade.casters(shadows)]));   // two calls while the pipeline compiles
    await shade.casters(shadows);                                         // and one after: nothing more
    const during = counts();
    const other = new ShadowSystem(engine, { cascades: 1, resolution: 256 }), atlas = new ShadowSystem(engine, { atlasSize: 1024, maxTileSize: 256 });
    const refusedOther = await refusal(() => shade.casters(other));
    const refusedAtlasCast = await refusal(() => shade.casters(atlas));
    const refusedAtlasReceive = await refusal(async () => (await TerrainDraw.create(engine, lit, { recipe: RIDGE, targetFormat: 'rgba8unorm', shadows: atlas })).destroy());
    other.destroy(); atlas.destroy();
    // receiving with a material that never calls terrainShadow, and the positions variant: the receiver bindings must stay
    // in the pipeline's auto layout, or createBindGroup fails ("binding index 3 not present in the bind group layout")
    const quiet = async (pass, opts) => {
        device.pushErrorScope('validation');
        (await TerrainDraw.create(engine, pass, { recipe: RIDGE, shadows, ...opts })).destroy();
        const e = await device.popErrorScope();
        return e ? e.message.split('\n')[0] : '';
    };
    const ignoring = await quiet(lit, { targetFormat: 'rgba8unorm', material: { wgsl: 'fn terrainColor(p: vec3f, n: vec3f, w: vec4f) -> vec3f { return n * 0.5 + 0.5; }' } });
    const positions = await quiet(posPass, { targetFormat: 'rgba32float', debug: 'position' });
    const where = await TerrainDraw.create(engine, posPass, { recipe: RIDGE, atlasTiles: 256, targetFormat: 'rgba32float', debug: 'position' });

    // the surface query's answer: the ground at (x, z) and whether a ray from it toward the sun leaves the terrain;
    // null where the ground faces away from the sun or grazes it (there the shadow is the slope's own, not a cast one)
    const ridgeSurface = new TT.TerrainSurface(RIDGE, SEED, ridgeSrc, { cachedTiles: 1024, maxNewTiles: Infinity }), h = TT.surfaceHit();
    const origin = { x: 0n, y: 0n, z: 0n };
    const sunlit = (x, z) => {
        ridgeSurface.support({ cell: origin, x, y: 100, z }, 0, 200, h);
        if (!h.hit || h.nx * sun[0] + h.ny * sun[1] + h.nz * sun[2] < 0.1) return null;
        ridgeSurface.ray({ cell: origin, x: x + sun[0] * 0.05, y: h.y + sun[1] * 0.05 + 0.01, z: z + sun[2] * 0.05 }, sun[0], sun[1], sun[2], 200, h);
        return !h.hit;
    };
    const MARGIN = 0.5;                                                   // m: a few of the cascades' texels at these distances (estimated from the splits, not measured)
    const views = [[640, 380, 70], [650, 620, 60], [560, 330, 90], [380, 420, 45]];   // the last from the west: the cast shadow
    const shoot = async (colorDraw, v) => {
        const [cx, cz, cy] = v, dir = [500 - cx, 20 - cy, 500 - cz], l = Math.hypot(...dir);
        const { cell, local } = place(cx, cy, cz, dir[0] / l, dir[1] / l, dir[2] / l);
        const want = selectTiles({ cellSize: L, finestLevel: K, ranges, radius: 1 }, { cell, x: local[0], y: local[1], z: local[2] }, () => true, column => TT.columnBounds(RIDGE, ridgeSrc, column));
        const keys = new Map();
        for (const t of want) for (let k = t.level; k >= 0; k--) { const key = { column: t.column, level: k, i: t.i >> (t.level - k), j: t.j >> (t.level - k) }; keys.set(name(key), key); }
        for (const key of keys.values()) { const tile = TT.makeTile(RIDGE, SEED, ridgeSrc, key); colorDraw.setTile(tile); where.setTile(tile); }
        colorDraw.view(cell, local); where.view(cell, local);
        shadows.update(camera);
        engine.render([...shadows.getPasses(), lit, posPass]);
        const rgba = await readTextureRGBA8(device, target, W, H, 'rgba8unorm'), P = await readFloats(posTex);
        for (const key of keys.values()) { colorDraw.removeTile(key); where.removeTile(key); }
        return { rgba, P, cell };
    };
    /** The measure over the four views, for a colour draw that writes terrainShadow as white (lit) or black. */
    const measure = async (colorDraw, tag) => {
        const m = { compared: 0, agree: 0, castShadow: 0, litPixels: 0, litBright: 0 };
        for (const v of views) {
            const { rgba, P, cell } = await shoot(colorDraw, v);
            await saveImage(`${tag}-${v[0]}-${v[1]}`, rgba, W, H);
            for (let q = 0; q < W * H; q++) {
                if (P[q * 4 + 3] !== 1) continue;
                const x = P[q * 4] + Number(cell.x) * L, z = P[q * 4 + 2] + Number(cell.z) * L, gpuLit = rgba[q * 4] > 127;
                if (z < 470 || z > 530 || x < 430 || x > 570) continue;         // the middle of the ridge's length, and beside it
                if ((x > 506 && x < 520) || x > 540) { m.litPixels++; if (rgba[q * 4] > 229) m.litBright++; }   // its east flank, and the ground east of it
                const here = sunlit(x, z);
                if (here === null || sunlit(x - MARGIN, z) !== here || sunlit(x + MARGIN, z) !== here) continue;   // the shadow's edge runs along z
                m.compared++;
                if (here === gpuLit) m.agree++;
                if (!here) m.castShadow++;
            }
        }
        return m;
    };
    const started = performance.now();
    const { compared, agree, castShadow, litPixels, litBright } = await measure(shade, 'eg6-shadow');
    const cpuMs = performance.now() - started;
    log(`EG6: ${compared} pixels against the surface query's sun rays (${castShadow} in the ridge's cast shadow), ${agree} agree; ${litPixels} pixels on the sun-facing flank and ground east, ${litBright} bright; ${cpuMs.toFixed(0)} ms`);
    check('EG6: the ridge\'s shadow is where the surface query puts it, beyond a 0.5 m margin of its edge (silhouette agreement)', compared > 2000 && castShadow > 200 && agree === compared, `${agree} of ${compared}, ${castShadow} in the cast shadow`);
    check('EG6: no acne on the lit slope and ground, with no receiver bias', litPixels > 500 && litBright / litPixels >= 0.99, `${litBright} of ${litPixels}`);

    // lifecycle: a casters() call cut short by destroy() adds nothing; destroy() removes the batches; then no shadow
    const cut = await TerrainDraw.create(engine, lit, { recipe: RIDGE, targetFormat: 'rgba8unorm', shadows, material: SHADE });
    const pending = cut.casters(shadows);
    cut.destroy();
    const refusedCut = await refusal(() => pending);
    shade.destroy();
    const after = counts();
    const bare = await TerrainDraw.create(engine, lit, { recipe: RIDGE, targetFormat: 'rgba8unorm', shadows, material: SHADE });
    const { rgba, P, cell } = await shoot(bare, views[3]);
    let band = 0, bandLit = 0;
    for (let q = 0; q < W * H; q++) {
        if (P[q * 4 + 3] !== 1) continue;
        const x = P[q * 4] + Number(cell.x) * L, z = P[q * 4 + 2] + Number(cell.z) * L;
        if (z >= 470 && z <= 530 && x > 459 && x < 474) { band++; if (rgba[q * 4] > 229) bandLit++; }
    }
    bare.destroy();
    // EG7c (NG-28): the receiver at group 1 beside a material's own uniform at group 2, white: EG6's measure again
    const white = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(white, 0, new Float32Array([1, 1, 1, 1]));
    device.pushErrorScope('validation');
    const tinted = await TerrainDraw.create(engine, lit, { recipe: RIDGE, targetFormat: 'rgba8unorm', shadows, material: {
        bindings: '@group(2) @binding(0) var<uniform> tint: vec4f;',
        wgsl: 'fn terrainColor(p: vec3f, n: vec3f, w: vec4f) -> vec3f { return vec3f(terrainShadow(p)) * tint.rgb; }',
        entries: [{ binding: 0, resource: { buffer: white } }] } });
    await tinted.casters(shadows);
    const t = await measure(tinted, 'eg7c-shadow');
    const tintedError = await device.popErrorScope();
    tinted.destroy(); white.destroy();
    log(`EG7c: ${t.compared} pixels against the sun rays (${t.castShadow} in the cast shadow), ${t.agree} agree; ${t.litBright} of ${t.litPixels} bright`);
    check('EG7c: a material at group 2 beside the receiver at group 1: the ridge\'s shadow where the query puts it, no acne, no WebGPU error (NG-28)',
        !tintedError && t.compared > 2000 && t.castShadow > 200 && t.agree === t.compared && t.litPixels > 500 && t.litBright / t.litPixels >= 0.99,
        `${tintedError ? tintedError.message.split('\n')[0] + '; ' : ''}${t.agree} of ${t.compared}, ${t.castShadow} in the cast shadow; ${t.litBright} of ${t.litPixels} bright`);
    where.destroy(); shadows.destroy();
    log(`EG6 lifecycle: cascade batches ${before} → ${during} → ${after}; refused: ${[refusedOther, refusedAtlasCast, refusedAtlasReceive, refusedCut].map(m => `"${m}"`).join(', ')}; after destroy, ${bandLit} of ${band} pixels where the shadow was are lit`);
    check('EG6: casters() adds one batch per cascade, once, even when calls overlap; destroy() removes them, also during the compile (lifecycle)',
        overlap === 'not refused' && during.every((c, k) => c === before[k] + 1) && after.every((c, k) => c === before[k]) && refusedCut === 'TerrainDraw: it was destroyed.' && band > 200 && bandLit === band,
        `overlapping calls: ${overlap === 'not refused' ? 'both resolved' : overlap}; ${before} → ${during} → ${after}; cut short: ${refusedCut}; ${bandLit} of ${band} lit after destroy`);
    check('EG6: options.shadows works whatever the material: one that ignores terrainShadow, and the positions variant, make no WebGPU error',
        ignoring === '' && positions === '', `a material ignoring it: ${ignoring || 'no error'}; positions: ${positions || 'no error'}`);
    check('EG6: another ShadowSystem, and one in the atlas path (casting or receiving), are refused by name',
        /already casts into another ShadowSystem/.test(refusedOther) && /^TerrainDraw\.casters: this ShadowSystem uses the shadow atlas/.test(refusedAtlasCast) && /^TerrainDraw: options\.shadows uses the shadow atlas/.test(refusedAtlasReceive),
        [refusedOther, refusedAtlasCast, refusedAtlasReceive].join(' | '));
}

// ---------------------------------------------------------------------------------------------------------------
// EG9 (NG-34, 1.3.4; docs/terrain-streaming-requests-design.md §4): the culls change no pixel. The hills, casting and
// receiving a low sun's shadows, from eight poses. Each frame is drawn twice: with view(cell, local), every selected tile
// in the colour batch and in each cascade; then with shadows.update(camera) first and view(cell, local, { camera }),
// the colour batch culled to the camera and each cascade to its volume. The two frames must be equal byte for byte
// (C-I5), and the culls must have left tiles out (or the check is vacuous).
// ---------------------------------------------------------------------------------------------------------------
{
    const shadows = new ShadowSystem(engine, { cascades: 2, resolution: 2048, shadowDistance: 400, constantBias: 0, normalOffsetTexels: 0 });
    shadows.setLight([-1, -0.6, 0.3]);
    const target = device.createTexture({ size: [W, H], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const depth = device.createTexture({ size: [W, H], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT });
    const pass = engine.createPass({
        name: 'terrain culls', isMainScreenPass: false,
        colorAttachments: [{ view: target.createView(), clearValue: { r: 1, g: 0, b: 1, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment: { view: depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
    // the shadow term, the slope and a weight in three channels, so that a tile left out or a shadow lost shows
    const material = { wgsl: 'fn terrainColor(p: vec3f, n: vec3f, w: vec4f) -> vec3f { return vec3f(terrainShadow(p), n.y, w.x); }' };
    const d = await TerrainDraw.create(engine, pass, { recipe: RECIPE, atlasTiles: 512, targetFormat: 'rgba8unorm', shadows, material });
    await d.casters(shadows);
    const mine = new Map();
    const poses = [
        // [x, height above the ground, z, yaw°, pitch°]
        [1024, 12, 1024, 30, -6], [300, 40, 700, 200, -15], [700, 6, 200, 100, -3], [512, 300, 512, 0, -60],
        [900, 25, 900, 260, -10], [150, 80, 150, 45, -25], [600, 3, 950, 300, 2], [1000, 150, 300, 160, -35],
    ];
    let differing = 0, worstPose = -1, drawn = 0, color = 0, cast = [0, 0];
    const read = async () => readTextureRGBA8(device, target, W, H, 'rgba8unorm');
    for (const [p, [X, above, Z, yawDeg, pitchDeg]] of poses.entries()) {
        const yaw = yawDeg * Math.PI / 180, pitch = pitchDeg * Math.PI / 180;
        const { cell, local } = place(X, groundAt(X, Z) + above, Z, Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch));
        const want = wanted(cell, local);
        for (const [n, key] of [...mine]) if (!want.has(n)) { d.removeTile(key); mine.delete(n); }
        for (const [n, key] of want) if (!mine.has(n)) { d.setTile(tileOf(key)); mine.set(n, key); }
        d.view(cell, local);
        shadows.update(camera);
        engine.render([...shadows.getPasses(), pass]);
        const plain = await read();
        shadows.update(camera);
        d.view(cell, local, { camera });
        engine.render([...shadows.getPasses(), pass]);
        const culled = await read();
        let diff = 0;
        for (let q = 0; q < plain.length; q++) if (plain[q] !== culled[q]) diff++;
        if (diff > 0 && worstPose < 0) { worstPose = p; await saveImage(`eg9-plain-${p}`, plain, W, H); await saveImage(`eg9-culled-${p}`, culled, W, H); }
        if (p === 0 || p === 3) await saveImage(`eg9-pose-${p}`, culled, W, H);
        differing += diff;
        drawn += d.stats.drawnTiles; color += d.stats.colorTiles; cast[0] += d.stats.casterTiles[0]; cast[1] += d.stats.casterTiles[1];
    }
    const n = poses.length;
    log(`EG9: ${n} poses, ${(drawn / n).toFixed(1)} tiles selected a frame; drawn in colour ${(color / n).toFixed(1)}, cast ${(cast[0] / n).toFixed(1)} and ${(cast[1] / n).toFixed(1)} (cascades 0, 1)`);
    check('EG9: the culls change no pixel: each frame with them equals the frame without, byte for byte (NG-34)', differing === 0,
        `${differing} bytes differ${worstPose >= 0 ? `, first at pose ${worstPose}` : ''}`);
    check('EG9: the culls left tiles out, in colour and in each cascade (the check above is not vacuous)', color < drawn * 0.8 && cast[0] < drawn * 0.8 && cast[1] < drawn,
        `of ${drawn} selected over the poses: ${color} in colour, ${cast[0]} and ${cast[1]} cast`);
    d.destroy(); shadows.destroy(); target.destroy(); depth.destroy();
}

// ---------------------------------------------------------------------------------------------------------------
// EG10 (NG-35, 1.3.4; docs/terrain-streaming-requests-design.md §5): an arrival morphs in. A still camera over the
// hills; n, the level-3 node under it, drawn whole while its four children are withheld; then they come. With
// arrivalMorph 0.3 s the surface at the arrival is the one before it (A-I2), no frame of the fade has a crack (A-I1),
// one level's fade hands to the next without a jump, and once every fade has ended the positions are those of a draw
// without the fade, bit for bit. Without the fade the same arrival jumps (or the check is vacuous).
// ---------------------------------------------------------------------------------------------------------------
{
    const target = (format) => device.createTexture({ size: [W, H], format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const passOf = (tex, clear) => engine.createPass({
        name: 'terrain fade', isMainScreenPass: false,
        colorAttachments: [{ view: tex.createView(), clearValue: clear, loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment: { view: target('depth24plus').createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
    const colTex = target('rgba8unorm'), fadeTex = target('rgba32float'), plainTex = target('rgba32float');
    const colPass = passOf(colTex, { r: 1, g: 0, b: 1, a: 1 }), fadePass = passOf(fadeTex, { r: 0, g: 0, b: 0, a: 0 }), plainPass = passOf(plainTex, { r: 0, g: 0, b: 0, a: 0 });
    device.pushErrorScope('validation');
    const col = await TerrainDraw.create(engine, colPass, { recipe: RECIPE, atlasTiles: 512, targetFormat: 'rgba8unorm', arrivalMorph: 0.3 });
    const fadePos = await TerrainDraw.create(engine, fadePass, { recipe: RECIPE, atlasTiles: 512, targetFormat: 'rgba32float', debug: 'position', arrivalMorph: 0.3 });
    const plainPos = await TerrainDraw.create(engine, plainPass, { recipe: RECIPE, atlasTiles: 512, targetFormat: 'rgba32float', debug: 'position' });
    const draws = [col, fadePos, plainPos];
    const X = 517.3, Z = 509.1, { cell, local } = place(X, groundAt(X, Z) + 22, Z, 0.55, -0.62, 0.56);
    const want = wanted(cell, local);
    const T3 = L / 8, ni = Math.floor(local[0] / T3), nj = Math.floor(local[2] / T3);
    const kids = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([a, b]) => ({ column: { x: cell.x, z: cell.z }, level: 4, i: 2 * ni + a, j: 2 * nj + b }));
    const withheld = new Set(kids.map(name));
    for (const [n, key] of want) if (!withheld.has(n)) for (const d of draws) d.setTile(tileOf(key));
    const frame = async (t) => {
        for (const d of draws) d.view(cell, local, { time: t });
        engine.render([colPass, fadePass, plainPass]);
        return { rgba: await readTextureRGBA8(device, colTex, W, H, 'rgba8unorm'), fade: await readFloats(fadeTex), plain: await readFloats(plainTex) };
    };
    /**
     * Over the pixels of n's footprint drawn in both, nearer the camera than `within` metres: the largest height
     * difference, and how many differ by more than 1 mm.
     */
    const compare = (P, Q, within = Infinity) => {
        let n = 0, worst = 0, over = 0;
        for (let q = 0; q < W * H; q++) {
            if (P[q * 4 + 3] !== 1 || Q[q * 4 + 3] !== 1) continue;
            const x = P[q * 4], z = P[q * 4 + 2];
            if (x < ni * T3 || x > (ni + 1) * T3 || z < nj * T3 || z > (nj + 1) * T3) continue;
            if (Math.hypot(x - local[0], P[q * 4 + 1] - local[1], z - local[2]) > within) continue;
            const dy = Math.abs(P[q * 4 + 1] - Q[q * 4 + 1]);
            n++; worst = Math.max(worst, dy); if (dy > 0.001) over++;
        }
        return { n, worst, over };
    };
    const before = await frame(0);
    for (const k of kids) for (const d of draws) d.setTile(tileOf(k));
    const times = [1.0, 1.05, 1.1, 1.15, 1.2, 1.25, 1.299, 1.3, 1.35, 1.45, 1.55, 1.599, 1.6, 1.75, 2.5];
    const frames = new Map(), regionsAt = new Map();
    let holeFrames = 0, holePixels = 0;
    for (const t of times) {
        const f = await frame(t);
        frames.set(t, f); regionsAt.set(t, col.stats.fading);
        const h = holes(f.rgba);
        if (h) { holeFrames++; holePixels += h; await saveImage(`eg10-hole-${t}`, f.rgba, W, H); }
        if (t === 1.15) await saveImage('eg10-fading', f.rgba, W, H);
    }
    const gpuError = await device.popErrorScope();
    const arrival = compare(frames.get(1.0).fade, before.fade), snapped = compare(frames.get(1.0).plain, before.plain);
    // A-I2 at a handover: the next level fades in from this level's samples, unmorphed, so the surface holds where this
    // level is not itself in its morph band (level 4's starts at 0.7 × 128 m); beyond, the jump is that level's own morph,
    // as at any split by distance in 1.3.3
    const start4 = ranges[4] * 0.7 - 2;
    const handover = compare(frames.get(1.3).fade, frames.get(1.299).fade, start4), beyond = compare(frames.get(1.3).fade, frames.get(1.299).fade);
    const second = compare(frames.get(1.6).fade, frames.get(1.599).fade);
    const end = frames.get(2.5);
    let endDiff = 0, endDrawn = 0;
    for (let q = 0; q < W * H * 4; q++) { if (end.fade[q] !== end.plain[q]) endDiff++; }
    for (let q = 0; q < W * H; q++) if (end.fade[q * 4 + 3] === 1) endDrawn++;
    log(`EG10: n (${ni}, ${nj}) at level 3; regions over the fade ${times.map(t => regionsAt.get(t)).join(', ')}; at the arrival ${arrival.n} pixels of n compared, ` +
        `${arrival.over} more than 1 mm from before (largest ${(arrival.worst * 1000).toFixed(3)} mm), without the fade ${snapped.over} (largest ${(snapped.worst * 1000).toFixed(1)} mm); ` +
        `handovers ${handover.over} of ${handover.n} within ${start4} m and ${second.over} over 1 mm (largest ${(handover.worst * 1000).toFixed(3)}, ${(second.worst * 1000).toFixed(3)} mm), ` +
        `and beyond ${start4} m ${beyond.over - handover.over} (largest ${(beyond.worst * 1000).toFixed(1)} mm, level 4's own morph); at the end ${endDiff} floats of ${W * H * 4} differ, ${endDrawn} pixels drawn`);
    check('EG10: at an arrival the surface stays where it was, and without the fade it jumps (NG-35, A-I2)',
        !gpuError && arrival.n > 2000 && arrival.over <= arrival.n * 0.01 && snapped.over > 200 && snapped.worst > 0.05,
        `${gpuError ? gpuError.message.split('\n')[0] + '; ' : ''}${arrival.over} of ${arrival.n} pixels moved over 1 mm with the fade, ${snapped.over} without (largest ${(snapped.worst * 1000).toFixed(1)} mm)`);
    check('EG10: no crack in any frame of the fade (A-I1)', holeFrames === 0 && regionsAt.get(1.0) > 0, `${holeFrames} of ${times.length} frames with holes, ${holePixels} pixels; regions at the arrival ${regionsAt.get(1.0)}`);
    check('EG10: a level\'s fade hands to the next without a jump where that level is not itself morphing (A-I2), and the levels come one at a time',
        handover.n > 2000 && handover.over <= handover.n * 0.01 && second.over <= second.n * 0.01 && regionsAt.get(1.3) > 0,
        `${handover.over} of ${handover.n} pixels within ${start4} m and ${second.over} of ${second.n} at the second over 1 mm; regions after the first fade ${regionsAt.get(1.3)}`);
    check('EG10: once every fade has ended, the positions are those of a draw without the fade, bit for bit', endDiff === 0 && endDrawn > 10000 && regionsAt.get(2.5) === 0,
        `${endDiff} floats differ; ${regionsAt.get(2.5)} regions left`);
    for (const d of draws) d.destroy();
    // the casters run the same vertex stage, with the regions bound beside it (A-I5): an arrival with shadows cast and
    // received, through the fade, with no WebGPU error and no crack
    device.pushErrorScope('validation');
    const shadows = new ShadowSystem(engine, { cascades: 2, resolution: 1024, shadowDistance: 300, constantBias: 0, normalOffsetTexels: 0 });
    shadows.setLight([-1, -0.6, 0.3]);
    const shaded = await TerrainDraw.create(engine, colPass, { recipe: RECIPE, atlasTiles: 512, targetFormat: 'rgba8unorm', arrivalMorph: 0.3, shadows,
        material: { wgsl: 'fn terrainColor(p: vec3f, n: vec3f, w: vec4f) -> vec3f { return vec3f(0.2 + 0.8 * terrainShadow(p)); }' } });
    await shaded.casters(shadows);
    for (const [n, key] of want) if (!withheld.has(n)) shaded.setTile(tileOf(key));
    const castFrame = async (t) => {
        shadows.update(camera);
        shaded.view(cell, local, { time: t, camera });
        engine.render([...shadows.getPasses(), colPass]);
        return readTextureRGBA8(device, colTex, W, H, 'rgba8unorm');
    };
    await castFrame(5);
    for (const k of kids) shaded.setTile(tileOf(k));
    let castHoles = 0, castRegions = 0;
    for (const t of [6, 6.1, 6.2, 6.35, 6.5, 7]) { const rgba = await castFrame(t); castHoles += holes(rgba); castRegions = Math.max(castRegions, shaded.stats.fading); }
    const castError = await device.popErrorScope();
    shaded.destroy(); shadows.destroy();
    check('EG10: with shadows cast and received, the casters bind the regions and fade alike: no WebGPU error, no crack (A-I5)',
        !castError && castHoles === 0 && castRegions > 0, `${castError ? castError.message.split('\n')[0] : 'no WebGPU error'}; ${castHoles} hole pixels; up to ${castRegions} regions`);
    for (const tex of [colTex, fadeTex, plainTex]) tex.destroy();
}

// ---------------------------------------------------------------------------------------------------------------
// EG7 (NG-28, 1.3.3; docs/terrain-requests-design.md §5): the material's own bindings. A material returning a caller's
// uniform colour draws it, and a queue write between frames draws the new one with no call to the draw (a); one
// declaring a uniform, a storage buffer, a texture and a sampler, reading only the uniform, binds and draws (b), so the
// references to each kind compile; at group 3, group 2 empty (d); draw.batch moved to the front of its pass draws (e).
// EG7c, beside the receiver, is in EG6's block.
// ---------------------------------------------------------------------------------------------------------------
{
    const target = device.createTexture({ size: [W, H], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const depth = device.createTexture({ size: [W, H], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT });
    const pass = engine.createPass({
        name: 'terrain material', isMainScreenPass: false,
        colorAttachments: [{ view: target.createView(), clearValue: { r: 1, g: 0, b: 1, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment: { view: depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
    const tint = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const spare = device.createBuffer({ size: 64, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const spareTex = device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING });
    const spareSampler = device.createSampler();
    const paint = rgb => device.queue.writeBuffer(tint, 0, new Float32Array([...rgb, 1]));
    // withSpare: a storage buffer, a texture and a sampler too, none of them read (each kept by its own reference)
    const material = (group, withSpare) => ({
        group,
        bindings: `@group(${group}) @binding(0) var<uniform> tint: vec4f;${withSpare ? `
@group(${group}) @binding(1) var<storage, read> spare: array<f32>;
@group(${group}) @binding(2) var spareTex: texture_2d<f32>;
@group(${group}) @binding(3) var spareSampler: sampler;` : ''}`,
        wgsl: 'fn terrainColor(p: vec3f, n: vec3f, w: vec4f) -> vec3f { return tint.rgb; }',
        entries: [{ binding: 0, resource: { buffer: tint } }, ...(withSpare ? [{ binding: 1, resource: { buffer: spare } },
            { binding: 2, resource: spareTex.createView() }, { binding: 3, resource: spareSampler }] : [])],
    });
    const { cell, local } = place(500, groundAt(500, 500) + 60, 500, 0.6, -0.5, 0.62);
    const keys = [...wanted(cell, local).values()];
    /** A frame: its ground's pixels, and those of the colour rgb (0–1) within 1 of 255. `again`: no call to the draw. */
    const frame = async (d, rgb, again = false) => {
        if (!again) { for (const k of keys) d.setTile(tileOf(k)); d.view(cell, local); }
        engine.render([pass]);
        const px = await readTextureRGBA8(device, target, W, H, 'rgba8unorm');
        let ground = 0, match = 0;
        for (let q = 0; q < W * H; q++) {
            if (px[q * 4] === 255 && px[q * 4 + 1] === 0 && px[q * 4 + 2] === 255) continue;
            ground++;
            if (rgb.every((c, i) => Math.abs(px[q * 4 + i] - c * 255) <= 1)) match++;
        }
        return { ground, match };
    };
    const scoped = async f => { device.pushErrorScope('validation'); const out = await f(); const e = await device.popErrorScope(); return { ...out, error: e ? e.message.split('\n')[0] : '' }; };
    const all = r => r.error === '' && r.ground > (W * H) / 4 && r.match === r.ground;
    const said = r => `${r.match} of ${r.ground} ground pixels${r.error ? `; ${r.error}` : ''}`;
    const A = [0.2, 0.6, 0.4], B = [0.9, 0.1, 0.3];

    const a = await scoped(async () => {
        paint(A);
        const d = await TerrainDraw.create(engine, pass, { recipe: RECIPE, targetFormat: 'rgba8unorm', material: material(2, false) });
        const first = await frame(d, A);
        paint(B);
        const second = await frame(d, B, true);
        d.destroy();
        return { first, second };
    });
    const b = await scoped(async () => {
        paint(A);
        const d = await TerrainDraw.create(engine, pass, { recipe: RECIPE, targetFormat: 'rgba8unorm', material: material(2, true) });
        const r = await frame(d, A); d.destroy(); return r;
    });
    const g3 = await scoped(async () => {
        paint(B);
        const d = await TerrainDraw.create(engine, pass, { recipe: RECIPE, targetFormat: 'rgba8unorm', material: material(3, false) });
        const r = await frame(d, B); d.destroy(); return r;
    });
    const e = await scoped(async () => {
        paint(A);
        const empty = await TerrainDraw.create(engine, pass, { recipe: RECIPE, targetFormat: 'rgba8unorm', material: material(2, false) });
        const d = await TerrainDraw.create(engine, pass, { recipe: RECIPE, targetFormat: 'rgba8unorm', material: material(2, false) });
        pass.batches.splice(pass.batches.indexOf(d.batch), 1); pass.batches.unshift(d.batch);   // an engine orders its batches
        const moved = pass.batches[0] === d.batch && pass.batches[1] === empty.batch;
        const r = await frame(d, A); d.destroy(); empty.destroy();
        return { ...r, moved, left: pass.batches.length };
    });
    tint.destroy(); spare.destroy(); spareTex.destroy(); target.destroy(); depth.destroy();
    log(`EG7: (a) ${said({ ...a.first, error: a.error })}, then after one queue write ${said(a.second)}; (b) ${said(b)}; (d) ${said(g3)}; (e) ${said(e)}`);
    check('EG7a: a material reading a caller\'s uniform draws its colour; a queue write between frames draws the new one with no call to the draw (NG-28)',
        all({ ...a.first, error: a.error }) && all({ ...a.second, error: '' }) && a.second.ground === a.first.ground, `${said({ ...a.first, error: a.error })}; then ${said(a.second)}`);
    check('EG7b: a material declaring a uniform, a storage buffer, a texture and a sampler, reading only the uniform, binds and draws', all(b), said(b));
    check('EG7d: a material at group 3, group 2 empty, draws with no WebGPU error', all(g3), said(g3));
    check('EG7e: draw.batch moved to the front of its pass draws, and destroy() removes it', all(e) && e.moved && e.left === 0, `${said(e)}; moved ${e.moved}; ${e.left} batches left`);
}

// ---------------------------------------------------------------------------------------------------------------
// EH22 (the extraction gate), the GPU half: the corridor landscape and the stepped plateau drawn through the same
// adapter (test/fixtures/terrain-eh22-adapter.mjs) and the same TerrainDraw calls: no hole, and the finest level
// within 1 mm of the query (EG2's measure). The fixtures differ in every size the library takes from a recipe
// ---------------------------------------------------------------------------------------------------------------
{
    const failed = [];
    for (const fx of [CORRIDOR, PLATEAU]) {
        const a = adapter(fx), out = TT.surfaceHit();
        const colour = await TerrainDraw.create(engine, screen, { recipe: a.recipe, atlasTiles: 256 });
        const where = await TerrainDraw.create(engine, posPass, { recipe: a.recipe, atlasTiles: 256, targetFormat: 'rgba32float', debug: 'position' });
        const eye = [fx.view.x, a.height(fx.view.x, fx.view.z) + fx.view.above, fx.view.z];
        const keys = a.cover(...eye);
        for (const key of keys.values()) { const tile = a.tile(key); colour.setTile(tile); where.setTile(tile); }
        const p = a.locate(...eye), local = [p.x, p.y, p.z], l = Math.hypot(...fx.view.look);
        camera.updateView(local, [local[0] + fx.view.look[0] / l, local[1] + fx.view.look[1] / l, local[2] + fx.view.look[2] / l]);
        engine.updateCamera(camera);
        colour.view(p.cell, local); where.view(p.cell, local);
        engine.render([screen, posPass]);
        const rgba = await readTextureRGBA8(device, engine.screenTexture, W, H, 'rgba8unorm'), P = await readFloats(posTex);
        await saveImage(`eh22-${fx.name.replace(/[^a-z]+/gi, '-')}`, rgba, W, H);
        const hole = holes(rgba);
        let compared = 0, worst = 0;
        for (let q = 0; q < W * H; q++) {
            if (P[q * 4 + 3] !== 1) continue;
            const x = P[q * 4], y = P[q * 4 + 1], z = P[q * 4 + 2];
            if (Math.hypot(x - local[0], y - local[1], z - local[2]) > 40) continue;          // the unmorphed finest level
            const at = a.locate(Number(p.cell.x) * a.L + x, 200, Number(p.cell.z) * a.L + z);
            a.surface.support(at, 0, 400, out);
            if (!out.hit) continue;
            worst = Math.max(worst, Math.abs((Number(at.cell.y) * a.L + out.y) - (Number(p.cell.y) * a.L + y)));
            compared++;
        }
        log(`EH22 ${fx.name}: ${keys.size} tiles (N = ${a.N}, L = ${a.L} m, K = ${a.K}); ${hole} hole pixels; ${compared} pixels within 40 m, the largest difference from support ${(worst * 1000).toFixed(4)} mm`);
        if (!(hole === 0 && compared >= 1000 && worst <= 0.001)) failed.push(`${fx.name}: ${hole} hole pixels, ${compared} pixels, worst ${worst} m`);
        colour.destroy(); where.destroy();
    }
    check('EH22: the corridor landscape and the stepped plateau drawn through the same adapter: no hole, the finest level within 1 mm of the query',
        failed.length === 0, failed.length ? failed.join('; ') : 'both');
}

// ---------------------------------------------------------------------------------------------------------------
// EG8 (NG-29, 1.3.3): a device init creates has the adapter's texture array layers, so an atlas of 512 tiles holds:
// 512 distinct tiles set, the drawn ones last, in layers 300 and up, and the frame equal, pixel for pixel, to the
// same view from a 256-tile atlas (layers from 0). With autoNegotiate: false, the same atlas is refused by name.
// ---------------------------------------------------------------------------------------------------------------
{
    const adapterLayers = (await navigator.gpu.requestAdapter()).limits.maxTextureArrayLayers, layers = device.limits.maxTextureArrayLayers;
    const target = device.createTexture({ size: [W, H], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const depth = device.createTexture({ size: [W, H], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT });
    const pass = engine.createPass({
        name: 'terrain atlas', isMainScreenPass: false,
        colorAttachments: [{ view: target.createView(), clearValue: { r: 1, g: 0, b: 1, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment: { view: depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
    const { cell, local } = place(500, groundAt(500, 500) + 60, 500, 0.6, -0.5, 0.62);
    const cover = [...wanted(cell, local).values()];
    // other tiles first, to fill the atlas's low layers: level 5 of the camera's column and its east neighbour
    const others = [];
    for (let c = 0; c < 2 && others.length < 512 - cover.length; c++) for (let j = 0; j < 32 && others.length < 512 - cover.length; j++) for (let i = 0; i < 32 && others.length < 512 - cover.length; i++) {
        const key = { column: { x: cell.x + BigInt(c), z: cell.z }, level: 5, i, j };
        if (!cover.some(k => name(k) === name(key))) others.push(key);
    }
    const shot = async (atlasTiles, keys) => {
        device.pushErrorScope('validation');
        const d = await TerrainDraw.create(engine, pass, { recipe: RECIPE, atlasTiles, targetFormat: 'rgba8unorm' });
        for (const k of keys) d.setTile(tileOf(k));
        const resident = d.stats.residentTiles;
        d.view(cell, local);
        const drawn = d.stats.drawnTiles;
        engine.render([pass]);
        const rgba = await readTextureRGBA8(device, target, W, H, 'rgba8unorm');
        d.destroy();
        const e = await device.popErrorScope();
        return { rgba, resident, drawn, error: e ? e.message.split('\n')[0] : '' };
    };
    let big = null, small = null, same = 0;
    if (layers >= 512) {
        big = await shot(512, [...others, ...cover]);
        small = await shot(256, cover);
        for (let q = 0; q < W * H * 4; q++) if (big.rgba[q] === small.rgba[q]) same++;
        await saveImage('eg8-atlas-512', big.rgba, W, H);
    }
    target.destroy(); depth.destroy();
    // the baseline device: WebGPU's 256 layers, and the same atlas refused before anything is made
    const plain = new NullGraph();
    const r = await plain.init(null, { width: 8, height: 8, autoNegotiate: false });
    let refusal = r.success ? 'not refused' : r.error;
    if (r.success) {
        const p = plain.createPass({ name: 'plain', isMainScreenPass: true });
        try { (await TerrainDraw.create(plain, p, { recipe: RECIPE, atlasTiles: 512 })).destroy(); } catch (e) { refusal = e.message; }
        plain.device.destroy();
    }
    log(`EG8: maxTextureArrayLayers ${layers} (the adapter's ${adapterLayers}); ${big ? `512 tiles resident (${big.resident}), ${big.drawn} drawn from layers ${others.length} and up; ${same} of ${W * H * 4} bytes equal to the 256-tile atlas's frame${big.error ? `; ${big.error}` : ''}${small.error ? `; ${small.error}` : ''}` : 'no 512-layer atlas on this adapter'}; autoNegotiate: false: "${refusal}"`);
    check('EG8: a device init creates has the adapter\'s texture array layers; a 512-tile atlas draws from layers above 256 what a 256-tile atlas draws (NG-29)',
        layers === adapterLayers && (adapterLayers < 512 || (big.error === '' && small.error === '' && big.resident === 512 && big.drawn > 50 && others.length >= 300 && same === W * H * 4)),
        big ? `${layers} layers; ${big.resident} resident, ${big.drawn} drawn; ${same} of ${W * H * 4} bytes equal` : `${layers} layers (the adapter's ${adapterLayers})`);
    check('EG8: with autoNegotiate: false the device keeps 256 layers, and a 512-tile atlas is refused by name',
        refusal === 'TerrainDraw: atlasTiles 512 is above this device\'s maxTextureArrayLayers (256). init raises it to the adapter\'s unless autoNegotiate is false; an adopted device must ask for it.', refusal);
}

// refusals by name (§10)
let threw = '';
try { await TerrainDraw.create(engine, screen, { recipe: RECIPE, material: { wgsl: 'fn colour() -> vec3f { return vec3f(1.0); }' } }); } catch (e) { threw = e.message; }
check('a material without terrainColor is refused by name', /material WGSL does not define fn terrainColor\(p: vec3f, n: vec3f, w: vec4f\) -> vec3f/.test(threw), threw);
draw.destroy(); posDraw.destroy();
await finish(`EG1, EG2, EG3, EG6, EG7, EG8, EG9, EG10, EH22: all terrain GPU checks passed.`);
