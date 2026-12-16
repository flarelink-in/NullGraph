// GPU tests for null-graph/city/draw (docs/city-district-design.md §6.11; DH17's device half), G3:
//   CG1  positions on the boxes: a debug variant writes each pixel's position (relative to the camera's cell) and its row;
//        every covered pixel lies on a face of a box of the columns held, within 1 mm, near column 0 and at columns 2^40
//        and −2^62;
//   CG2  the culls change no pixel: each frame drawn with the culls equals the frame drawn with cull: false, byte for byte,
//        shadows cast and received; and the culls left boxes out, in colour and in each cascade (not vacuous);
//   CG3  a rebase moves no box: one pose on a cell border (x, z, a corner, y) drawn from the cells either side: at each
//        pixel the same row, its world position within 1 mm, the coverage within the raster's snapping;
//   CG4  columns streamed in and out: a flight over 5 × 5 columns, each arriving 0–10 frames after it is wanted, in random
//        order, some replaced, those left behind removed: each frame's coverage equals a draw holding the same columns
//        set afresh, and every covered pixel lies on a box of a column held;
//   CG5  the facade: what it is given (style, part, seed, face, normal, height in the box) is each box's; its own bindings
//        (a uniform rewritten between frames, an unread binding kept, the receiver beside them, group 3); two draws in a
//        pass, their batches reordered;
//   CG6  shadows: a tower's shadow on a slab where a ray toward the sun says, beyond a margin of its edge, with no receiver
//        bias; no acne; the casters' lifecycle (a batch a cascade, once however calls overlap, removed by destroy, also
//        during the compile; another system and the atlas refused);
//   CG7  the guide's facade (DH16's device half): docs/api/city.md's DUSK, read from the guide, compiles and draws here,
//        receiving the shadows, its own uniform read: windows lit at dusk and none by day.
// Two hosts, one file: `npm run test:gpu -- --only city`, `npm run test:gpu:browser -- --only city`.

import { NullGraph, Camera } from '../../dist/index.js';
import * as city from '../../dist/city.js';
import { CityDraw } from '../../dist/city-draw.js';
import { ShadowSystem } from '../../dist/shadows.js';
import { harnessEnv } from '../gpu/harness-env.mjs';
import { readTextureRGBA8 } from '../gpu/readback.mjs';
import * as F from '../fixtures/district-fixtures.mjs';
import { duskFromGuide, guideText } from './guide.mjs';

const { log, check, fatal, finish, saveImage } = harnessEnv('__CITY_RESULTS__');
const W = 480, H = 270, L = 1024, MM = 0.001;
const engine = new NullGraph();
const init = await engine.init(null, { width: W, height: H });
if (!init.success) { fatal(init.error); throw new Error(init.error); }
const device = engine.device;
const camera = new Camera(60, W / H, 0.5, 8000);

// ---------------------------------------------------------------------------------------------------------------
// Targets, cameras, readback
// ---------------------------------------------------------------------------------------------------------------

/** An offscreen colour (cleared magenta, or 0 for positions) and depth, and a pass drawing into them. */
function target(name, format = 'rgba8unorm') {
    const color = device.createTexture({ size: [W, H], format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const depth = device.createTexture({ size: [W, H], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT });
    const clearValue = format === 'rgba32float' ? { r: 0, g: 0, b: 0, a: 0 } : { r: 1, g: 0, b: 1, a: 1 };
    const pass = engine.createPass({
        name, isMainScreenPass: false,
        colorAttachments: [{ view: color.createView(), clearValue, loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment: { view: depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
    return { color, depth, pass, format, destroy() { color.destroy(); depth.destroy(); } };
}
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
const readColor = t => readTextureRGBA8(device, t.color, W, H, 'rgba8unorm');
/**
 * The camera at an eye and a target given as (cell, local) pairs' world metres relative to `origin` (a column, bigints):
 * the eye's cell, its local position, the engine's camera looking at the target.
 */
function place(origin, eye, at) {
    const cell = { x: origin.x + BigInt(Math.floor(eye[0] / L)), y: BigInt(Math.floor(eye[1] / L)), z: origin.z + BigInt(Math.floor(eye[2] / L)) };
    const shift = [Number(cell.x - origin.x) * L, Number(cell.y) * L, Number(cell.z - origin.z) * L];
    const local = eye.map((v, i) => v - shift[i]), look = at.map((v, i) => v - shift[i]);
    camera.updateView(local, look);
    engine.updateCamera(camera);
    return { cell, local };
}
/** The same, with the eye's cell given (for a rebase: an eye on a border, from either cell). */
function placeIn(origin, cell, eye, at) {
    const shift = [Number(cell.x - origin.x) * L, Number(cell.y) * L, Number(cell.z - origin.z) * L];
    camera.updateView(eye.map((v, i) => v - shift[i]), at.map((v, i) => v - shift[i]));
    engine.updateCamera(camera);
}

// ---------------------------------------------------------------------------------------------------------------
// The boxes, and where a point lies against them
// ---------------------------------------------------------------------------------------------------------------

const towers = F.makeDistricts(city, F.towersRecipe(), F.FLAT), lots = F.makeDistricts(city, F.lotsRecipe(), F.GROUND);
const made = new Map();
/** A column's boxes from a layout, made once. */
function boxesOf(lay, c) {
    const key = `${lay === towers ? 't' : 'l'}${c.x},${c.z}`;
    if (!made.has(key)) made.set(key, lay.cell(c).boxes);
    return made.get(key);
}
const G = 32;
/** A column's boxes in buckets of G metres by their footprints, for the point tests. */
function indexOf(boxes) {
    const grid = new Map();
    boxes.forEach((b, k) => {
        const ex = Math.abs(b.axis[0]) * b.half[0] + Math.abs(b.axis[1]) * b.half[1], ez = Math.abs(b.axis[1]) * b.half[0] + Math.abs(b.axis[0]) * b.half[1];
        for (let gx = Math.floor((b.x - ex - 0.5) / G); gx <= Math.floor((b.x + ex + 0.5) / G); gx++) {
            for (let gz = Math.floor((b.z - ez - 0.5) / G); gz <= Math.floor((b.z + ez + 0.5) / G); gz++) {
                const at = `${gx},${gz}`;
                if (!grid.has(at)) grid.set(at, []);
                grid.get(at).push(k);
            }
        }
    });
    return { boxes, grid };
}
/** How far (x, y, z), in a box's column frame, is from lying on its surface: outside it, or inside short of a face. */
function offSurface(b, x, y, z) {
    const dx = x - b.x, dz = z - b.z, up = y - b.y, hu = b.half[0], hv = b.half[1], h = 2 * b.half[2];
    const u = dx * b.axis[0] + dz * b.axis[1], v = -dx * b.axis[1] + dz * b.axis[0];
    const outside = Math.max(Math.abs(u) - hu, Math.abs(v) - hv, -up, up - h, 0);
    return Math.max(outside, Math.min(Math.abs(Math.abs(u) - hu), Math.abs(Math.abs(v) - hv), Math.abs(up), Math.abs(up - h)));
}
/** A point relative to the camera's cell, in a column's frame (y absolute). */
const inFrame = (column, cell, p) => [p[0] - Number(column.x - cell.x) * L, p[1] + Number(cell.y) * L, p[2] - Number(column.z - cell.z) * L];
/** The box of the columns held (each given with its index) nearest a point relative to the camera's cell; null where none is near. */
function nearestHeld(held, cell, p) {
    let best = null;
    for (const { column, index } of held) {
        const [x, y, z] = inFrame(column, cell, p);
        if (x < -300 || x > L + 300 || z < -300 || z > L + 300) continue;
        for (const k of index.grid.get(`${Math.floor(x / G)},${Math.floor(z / G)}`) ?? []) {
            const off = offSurface(index.boxes[k], x, y, z);
            if (!best || off < best.off) best = { off, box: index.boxes[k], column };
        }
    }
    return best;
}
const footprint = dist => dist * 2 * Math.tan(Math.PI / 6) / H;          // a pixel's size at a distance (60° over 270 pixels)
// The raster snaps each vertex to 1/256 of a pixel (8 sub-pixel bits: D3D12's minimum, and common Vulkan and Metal GPUs'),
// and a pixel is sampled at its centre inside the snapped triangle. So by a face's edge the sample may lie past the edge,
// on the face's plane: by the snapping (a vertex's, and the barycentrics' shift it makes, each up to √2/512 of a pixel per
// vertex) carried onto the face by its foreshortening, over |n · v|. SNAP allows four 1/256 steps; what a frame needed is
// recorded
const SNAP = 4 / 256;
/**
 * How a point stands against a box, seen from an eye (both in the box's column frame): the nearest face's plane distance,
 * how far past that face's extent the point lies (0 inside it), |n · v| for that face and the view ray, and the distance.
 */
function standing(b, p, eye) {
    const dx = p[0] - b.x, dz = p[2] - b.z, up = p[1] - b.y, hu = b.half[0], hv = b.half[1], h = 2 * b.half[2], a = b.axis;
    const u = dx * a[0] + dz * a[1], v = -dx * a[1] + dz * a[0];
    const ray = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]], dist = Math.hypot(...ray);
    const sides = Math.max(-up, up - h, 0), across = Math.max(Math.abs(u) - hu, Math.abs(v) - hv, 0);
    const faces = [                                                       // [plane distance, past the extent, normal]
        [Math.abs(Math.abs(u) - hu), Math.max(Math.abs(v) - hv, sides), [a[0], 0, a[1]]],
        [Math.abs(Math.abs(v) - hv), Math.max(Math.abs(u) - hu, sides), [-a[1], 0, a[0]]],
        [Math.min(Math.abs(up), Math.abs(up - h)), across, [0, 1, 0]],
    ];
    let f = faces[0];
    for (const g of faces) if (g[0] < f[0]) f = g;
    return { plane: f[0], past: f[1], cos: Math.abs(f[2][0] * ray[0] + f[2][1] * ray[1] + f[2][2] * ray[2]) / dist, dist };
}
// A face seen within 1° of edge-on is a sliver on screen, where the GPU's attribute interpolation is ill-conditioned (its
// gradients grow as 1 / |n · v|: a camera in a face's plane put points 5 mm off it, the same in a draw made afresh). Its
// pixels are counted, and held to 10 cm: a check that they are their box's, as a wrong box is metres away
const EDGE_ON = Math.sin(Math.PI / 180), SLIVER = 0.1;
/** On the box: on a face's plane within 1 mm, and past its extent by at most 1 mm plus the raster's snapping (a sliver: 10 cm). */
const onBox = s => s.cos < EDGE_ON ? s.plane <= SLIVER && s.past <= SLIVER : s.plane <= MM && s.past <= MM + SNAP * footprint(s.dist) / s.cos;
/** The snapping a point needed beyond 1 mm, in 1/256 of a pixel. */
const snapped = s => Math.max(0, s.past - MM) * s.cos / footprint(s.dist) * 256;
/** A record of how points stood against their boxes. */
const tally = () => ({
    n: 0, on: 0, plane: 0, past: 0, snap: 0, slivers: 0, sliver: 0,
    add(s) {
        this.n++;
        if (!s) return;
        if (onBox(s)) this.on++;
        if (s.cos < EDGE_ON) { this.slivers++; this.sliver = Math.max(this.sliver, s.plane, s.past); return; }
        this.plane = Math.max(this.plane, s.plane); this.past = Math.max(this.past, s.past); this.snap = Math.max(this.snap, snapped(s));
    },
    text() {
        return `${this.on} of ${this.n} on their boxes; the worst ${(this.plane * 1000).toFixed(3)} mm off a face's plane, ${(this.past * 1000).toFixed(3)} mm past a face's edge, the most snapping ${this.snap.toFixed(2)}/256 px (allowed ${SNAP * 256}); `
            + `${this.slivers} on faces seen within 1° of edge-on${this.slivers ? `, at most ${(this.sliver * 1000).toFixed(2)} mm off (allowed ${SLIVER * 1000})` : ''}`;
    },
});
/** Each row's box in a draw whose columns were set in this order into fresh pages: column k's rows follow column k − 1's pages. */
function rowMap(columns) {
    const starts = [];
    let page = 0;
    for (const c of columns) { starts.push(page); page += Math.ceil(c.boxes.length / 256); }
    return row => {
        const p = row >> 8;
        for (let k = columns.length - 1; k >= 0; k--) {
            if (p >= starts[k]) { const i = (p - starts[k]) * 256 + (row & 255); return i < columns[k].boxes.length ? { column: columns[k], box: columns[k].boxes[i] } : null; }
        }
        return null;
    };
}
const around = (o, r) => { const out = []; for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) out.push({ x: o.x + BigInt(dx), z: o.z + BigInt(dz) }); return out; };

// ---------------------------------------------------------------------------------------------------------------
// CG1: positions on the boxes, near column 0 and at columns 2^40 and −2^62
// ---------------------------------------------------------------------------------------------------------------
{
    const pos = target('city positions', 'rgba32float');
    const draw = await CityDraw.create(engine, pos.pass, { cellSize: L, targetFormat: 'rgba32float', debug: 'position', maxBoxes: 131072 });
    // [origin column, eye, target] in metres of the origin column's frame; towers on a plain, then lots on the hills
    const views = [
        [{ x: 0n, z: 0n }, towers, [512, 60, -150], [512, 30, 400]], [{ x: 0n, z: 0n }, towers, [1100, 300, 1100], [600, 0, 600]],
        [{ x: 0n, z: 0n }, towers, [200, 25, 900], [900, 40, 300]], [{ x: 0n, z: 0n }, lots, [-100, 120, 500], [700, 20, 520]],
        [{ x: 2n, z: 1n }, lots, [300, 400, 300], [500, 0, 700]],
        [{ x: 1n << 40n, z: 3n }, towers, [512, 60, -150], [512, 30, 400]], [{ x: -(1n << 62n), z: -7n }, towers, [1100, 300, 1100], [600, 0, 600]],
    ];
    const all = tally(), far = tally();
    let frames = 0;
    for (const [v, [origin, lay, eye, at]] of views.entries()) {
        const held = around(origin, 1).map(column => ({ column, boxes: boxesOf(lay, column) }));
        for (const h of held) draw.setColumn(h.column, h.boxes);
        const rowOf = rowMap(held), { cell, local } = place(origin, eye, at);
        draw.view(cell);
        engine.render([...draw.stages, pos.pass]);
        const P = await readFloats(pos.color);
        frames++;
        for (let q = 0; q < W * H; q++) {
            const row = P[q * 4 + 3];
            if (row === 0) continue;
            const hit = rowOf(row - 1), c = hit?.column.column;
            const s = hit ? standing(hit.box, inFrame(c, cell, [P[q * 4], P[q * 4 + 1], P[q * 4 + 2]]), inFrame(c, cell, local)) : null;
            all.add(s); if (v >= 5) far.add(s);
        }
        for (const h of held) draw.removeColumn(h.column);
        if (v === 0) log(`CG1: view 0 holds ${held.reduce((n, h) => n + h.boxes.length, 0)} boxes in 9 columns`);
    }
    log(`CG1: ${frames} views: ${all.text()}`);
    log(`CG1: at columns 2^40 and −2^62: ${far.text()}`);
    check('CG1: every covered pixel lies on its row\'s box: on a face\'s plane within 1 mm, inside the face within 1 mm and the raster\'s snapping; near column 0 and at columns 2^40 and −2^62',
        all.n > 50000 && far.n > 10000 && all.on === all.n, all.text());
    draw.destroy(); pos.destroy();
}

// ---------------------------------------------------------------------------------------------------------------
// CG2: the culls change no pixel (shadows cast and received); the culls leave boxes out
// ---------------------------------------------------------------------------------------------------------------
{
    const sun = [-1, -0.8, 0.3];
    const sides = [true, false].map(cull => {
        const shadows = new ShadowSystem(engine, { cascades: 2, resolution: 2048, shadowDistance: 700 });
        shadows.setLight(sun);
        return { cull, shadows, t: target(`city culls ${cull}`) };
    });
    for (const s of sides) {
        s.draw = await CityDraw.create(engine, s.t.pass, { cellSize: L, cull: s.cull, shadows: s.shadows, targetFormat: 'rgba8unorm', maxBoxes: 65536 });
        await s.draw.casters(s.shadows);
    }
    const origin = { x: 0n, z: 0n }, held = around(origin, 1).map(column => ({ column, boxes: boxesOf(towers, column) }));
    for (const s of sides) for (const h of held) s.draw.setColumn(h.column, h.boxes);
    const total = held.reduce((n, h) => n + h.boxes.length, 0);
    const poses = [
        [[512, 40, -200], [512, 20, 500]], [[1300, 200, 1300], [400, 0, 400]], [[100, 15, 100], [900, 60, 700]], [[512, 900, 512], [512, 0, 530]],
        [[900, 30, 300], [200, 50, 800]], [[-400, 300, 512], [700, 0, 512]], [[600, 8, 950], [600, 40, 0]], [[0, 120, 0], [1024, 0, 1024]],
    ];
    const unculled = [];
    let differing = 0, firstPose = -1, color = 0, cast = [0, 0];
    for (const [p, [eye, at]] of poses.entries()) {
        const shots = [];
        for (const s of sides) {
            const { cell } = place(origin, eye, at);
            s.draw.view(cell);
            s.shadows.update(camera);
            engine.render([...s.draw.stages, ...s.shadows.getPasses(), s.t.pass]);
            shots.push(await readColor(s.t));
            const d = await s.draw.drawn();
            if (s.cull) { color += d.color; cast[0] += d.casters[0]; cast[1] += d.casters[1]; }
            else if (d.color !== total || d.casters.some(c => c !== total)) unculled.push(`pose ${p}: ${d.color}; ${d.casters.join(', ')}`);
        }
        let diff = 0;
        for (let q = 0; q < shots[0].length; q++) if (shots[0][q] !== shots[1][q]) diff++;
        if (diff > 0 && firstPose < 0) { firstPose = p; await saveImage(`cg2-culled-${p}`, shots[0], W, H); await saveImage(`cg2-all-${p}`, shots[1], W, H); }
        if (p === 0 || p === 3) await saveImage(`cg2-pose-${p}`, shots[0], W, H);
        differing += diff;
    }
    const n = poses.length;
    log(`CG2: ${n} poses over ${total} boxes; drawn in colour ${(color / n).toFixed(0)}, cast ${(cast[0] / n).toFixed(0)} and ${(cast[1] / n).toFixed(0)} a frame (cascades 0, 1)`);
    check('CG2: the culls change no pixel: each frame with them equals the frame with cull: false, byte for byte, shadows cast and received', differing === 0,
        `${differing} bytes differ${firstPose >= 0 ? `, first at pose ${firstPose}` : ''}`);
    check('CG2: with cull: false, every box held is counted in colour and in each cascade (the scan\'s totals)', unculled.length === 0,
        unculled.length ? `of ${total}: ${unculled.slice(0, 3).join(' | ')}` : `${total} in every view at each pose`);
    check('CG2: the culls left boxes out, in colour and in each cascade (the check above is not vacuous)', color < total * n * 0.7 && cast[0] < total * n * 0.7 && cast[1] < total * n,
        `of ${total * n} over the poses: ${color} in colour, ${cast[0]} and ${cast[1]} cast`);
    for (const s of sides) { s.draw.destroy(); s.shadows.destroy(); s.t.destroy(); }
}

// ---------------------------------------------------------------------------------------------------------------
// CG3: a rebase moves no box
// ---------------------------------------------------------------------------------------------------------------
{
    const pos = target('city rebase', 'rgba32float');
    const draw = await CityDraw.create(engine, pos.pass, { cellSize: L, targetFormat: 'rgba32float', debug: 'position', maxBoxes: 131072 });
    const origin = { x: 5n, z: -9n };
    for (const column of around(origin, 1)) draw.setColumn(column, boxesOf(towers, column));
    // an eye on a border: x, z, a corner, y; each drawn from the cells on either side
    const cases = [
        ['x', [1024, 70, 300], [600, 20, 700], [{ x: 0n, y: 0n, z: 0n }, { x: 1n, y: 0n, z: 0n }]],
        ['z', [400, 90, 1024], [800, 10, 300], [{ x: 0n, y: 0n, z: 0n }, { x: 0n, y: 0n, z: 1n }]],
        ['corner', [1024, 50, 1024], [300, 30, 300], [{ x: 0n, y: 0n, z: 0n }, { x: 1n, y: 0n, z: 1n }]],
        ['y', [500, 1024, 500], [520, 0, 560], [{ x: 0n, y: 0n, z: 0n }, { x: 0n, y: 1n, z: 0n }]],
    ];
    const rowOf = rowMap(around(origin, 1).map(column => ({ column, boxes: boxesOf(towers, column) })));
    const stood = tally();
    let rowsDiffer = 0, coverDiffer = 0, covered = 0, slide = 0;
    for (const [name, eye, at, cells] of cases) {
        const frames = [];
        for (const c of cells) {
            const cell = { x: origin.x + c.x, y: c.y, z: origin.z + c.z };
            placeIn(origin, cell, eye, at);
            draw.view(cell);
            engine.render([...draw.stages, pos.pass]);
            frames.push({ P: await readFloats(pos.color), cell });
        }
        // each frame's points on their rows' boxes (the origin's frame), and the two frames' rows pixel by pixel
        const [a, b] = frames, world = (f, q) => [f.P[q * 4] + Number(f.cell.x - origin.x) * L, f.P[q * 4 + 1] + Number(f.cell.y) * L, f.P[q * 4 + 2] + Number(f.cell.z - origin.z) * L];
        for (let q = 0; q < W * H; q++) {
            const ra = a.P[q * 4 + 3], rb = b.P[q * 4 + 3];
            if (ra === 0 && rb === 0) continue;
            covered++;
            if ((ra === 0) !== (rb === 0)) { coverDiffer++; continue; }
            if (ra !== rb) rowsDiffer++;
            for (const [f, r] of [[a, ra], [b, rb]]) {
                const hit = rowOf(r - 1), p = world(f, q);
                if (!hit) { stood.add(null); continue; }
                const shift = [Number(hit.column.column.x - origin.x) * L, 0, Number(hit.column.column.z - origin.z) * L];
                stood.add(standing(hit.box, p.map((w, i) => w - shift[i]), eye.map((w, i) => w - shift[i])));
            }
            if (ra === rb) { const pa = world(a, q), pb = world(b, q); slide = Math.max(slide, Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2])); }
        }
        log(`CG3 ${name}: drawn from cells (${cells.map(c => `${c.x}, ${c.y}, ${c.z}`).join(') and (')})`);
    }
    log(`CG3: ${covered} pixels covered over 4 borders, from either side: ${stood.text()}; ${rowsDiffer} pixels with another row, ${coverDiffer} covered from one cell only; a pixel's point slid along its face at most ${(slide * 1000).toFixed(1)} mm (recorded: the raster's snapping at a grazing face)`);
    check('CG3: a rebase moves no box: from either cell each pixel\'s point lies on its row\'s box (as CG1), and the rows and coverage differ only at the raster\'s snapping (under 0.2 %)',
        stood.n > 100000 && stood.on === stood.n && rowsDiffer + coverDiffer <= covered * 0.002, `${stood.text()}; ${rowsDiffer} rows and ${coverDiffer} coverage of ${covered}`);
    draw.destroy(); pos.destroy();
}

// ---------------------------------------------------------------------------------------------------------------
// CG4: columns streamed in and out over a flight
// ---------------------------------------------------------------------------------------------------------------
{
    const a = target('city streamed', 'rgba32float'), b = target('city afresh', 'rgba32float');
    const streamed = await CityDraw.create(engine, a.pass, { cellSize: L, targetFormat: 'rgba32float', debug: 'position', maxBoxes: 262144, maxColumns: 25 });
    const afresh = await CityDraw.create(engine, b.pass, { cellSize: L, targetFormat: 'rgba32float', debug: 'position', maxBoxes: 262144, maxColumns: 25 });
    let seed = 0x5eed;
    const U = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    const origin = { x: 0n, z: 0n }, name = c => `${c.x},${c.z}`;
    const held = new Map(), pending = new Map();                             // name → { column, boxes, index } ; name → { column, at, lay }
    const offs = [], stood = tally();
    let frames = 0, maskDiffer = 0, offPixels = 0, covered = 0, arrivals = 0, removals = 0, replaced = 0, worst = 0, highest = 0;
    // 60 frames from the south-west corner of 5 × 5 columns to the north-east, low, looking ahead
    for (let f = 0; f < 60; f++, frames++) {
        const t = f / 59, X = -1024 + 4096 * t, Z = -1024 + 4096 * t, eye = [X, 90 + 40 * Math.sin(t * 6), Z];
        const { cell, local: eyeLocal } = place(origin, eye, [X + 400, 20, Z + 300]);
        const here = { x: BigInt(Math.floor(X / L)), z: BigInt(Math.floor(Z / L)) };
        const want = new Map(around(here, 1).filter(c => c.x >= -1n && c.x <= 3n && c.z >= -1n && c.z <= 3n).map(c => [name(c), c]));
        for (const [n, c] of want) if (!held.has(n) && !pending.has(n)) pending.set(n, { column: c, at: f + Math.floor(U() * 11) });
        for (const [n, p] of [...pending]) {
            if (p.at > f) continue;
            pending.delete(n);
            if (!want.has(n)) continue;
            const lay = U() < 0.3 ? lots : towers, boxes = boxesOf(lay, p.column);
            streamed.setColumn(p.column, boxes); arrivals++;
            held.set(n, { column: p.column, boxes, index: indexOf(boxes) });
        }
        // a held column now and then replaced by the other layout's boxes; those left behind removed
        if (f % 7 === 3 && held.size) {
            const h = [...held.values()][Math.floor(U() * held.size)], lay = U() < 0.5 ? lots : towers, boxes = boxesOf(lay, h.column);
            streamed.setColumn(h.column, boxes); replaced++;
            held.set(name(h.column), { column: h.column, boxes, index: indexOf(boxes) });
        }
        for (const [n, h] of [...held]) if (!want.has(n)) { streamed.removeColumn(h.column); held.delete(n); removals++; }
        for (const [n] of [...pending]) if (!want.has(n)) pending.delete(n);
        highest = Math.max(highest, streamed.stats.highWater);
        // the draw afresh: every column let go, the held ones set again in name order
        for (const c of around({ x: 1n, z: 1n }, 2)) afresh.removeColumn(c);
        for (const h of [...held.values()].sort((p, q) => (name(p.column) < name(q.column) ? -1 : 1))) afresh.setColumn(h.column, h.boxes);
        streamed.view(cell); afresh.view(cell);
        engine.render([...streamed.stages, ...afresh.stages, a.pass, b.pass]);
        const PA = await readFloats(a.color), PB = await readFloats(b.color), list = [...held.values()];
        for (let q = 0; q < W * H; q++) {
            const ca = PA[q * 4 + 3] !== 0, cb = PB[q * 4 + 3] !== 0;
            if (ca !== cb) { maskDiffer++; continue; }
            if (!ca) continue;
            covered++;
            const p = [PA[q * 4], PA[q * 4 + 1], PA[q * 4 + 2]], near = nearestHeld(list, cell, p);
            const s = near ? standing(near.box, inFrame(near.column, cell, p), inFrame(near.column, cell, eyeLocal)) : null;
            stood.add(s);
            if (!s || !onBox(s)) {
                offPixels++;
                if (offs.length < 12) {
                    const d = Math.hypot(PA[q * 4] - PB[q * 4], PA[q * 4 + 1] - PB[q * 4 + 1], PA[q * 4 + 2] - PB[q * 4 + 2]);
                    offs.push(s ? `frame ${f}: ${(s.plane * 1000).toFixed(2)} mm off a plane, ${(s.past * 1000).toFixed(2)} mm past an edge at ${s.dist.toFixed(0)} m, |n · v| ${s.cos.toFixed(3)}, the draw afresh ${(d * 1000).toFixed(2)} mm away` : `frame ${f}: no box near`);
                }
            }
        }
    }
    log(`CG4: ${frames} frames, ${arrivals} arrivals, ${replaced} replacements, ${removals} removals, the high water mark at most ${highest} pages; ${covered} pixels covered, ${stood.text()}${offs.length ? `; off: ${offs.join(', ')}` : ''}`);
    check('CG4: columns streamed in and out: each frame\'s coverage equals a draw holding the same columns set afresh', frames === 60 && maskDiffer === 0 && covered > 100000, `${maskDiffer} pixels differ in coverage`);
    check('CG4: every covered pixel lies on a box of a column held (no box of a column removed or replaced), as CG1', offPixels === 0 && arrivals >= 15 && removals >= 10 && replaced >= 5,
        `${offPixels} pixels off; ${arrivals} arrivals, ${removals} removals, ${replaced} replacements`);
    streamed.destroy(); afresh.destroy(); a.destroy(); b.destroy();
}

// ---------------------------------------------------------------------------------------------------------------
// CG5: what the facade is given, and its own bindings
// ---------------------------------------------------------------------------------------------------------------
{
    const origin = { x: 0n, z: 0n }, columns = around(origin, 1).map(column => ({ column, boxes: boxesOf(towers, column) }));
    const rowOf = rowMap(columns);
    const pos = target('city facade positions', 'rgba32float'), col = target('city facade');
    const where = await CityDraw.create(engine, pos.pass, { cellSize: L, targetFormat: 'rgba32float', debug: 'position', maxBoxes: 65536 });
    for (const c of columns) where.setColumn(c.column, c.boxes);
    const probes = {
        // style, part and the seed's low byte, exactly in 8 bits
        ids: 'fn cityFacade(f: CityFacadeIn) -> vec3f { return vec3f(f32(f.style), f32(f.part), f32(f.seed & 255u)) / 255.0; }',
        // the face, the normal's y, the height in the box over its height
        frame: 'fn cityFacade(f: CityFacadeIn) -> vec3f { return vec3f(f32(f.face) / 5.0, f.n.y * 0.5 + 0.5, clamp(f.local.y / (2.0 * f.half.y), 0.0, 1.0)); }',
    };
    const poses = [[[512, 50, -200], [512, 30, 500]], [[1200, 260, 1150], [500, 0, 500]], [[150, 20, 700], [800, 50, 400]]];
    let idsCompared = 0, idsAgree = 0, frameCompared = 0, frameAgree = 0, mismatched = 0;
    for (const [kind, wgsl] of Object.entries(probes)) {
        const draw = await CityDraw.create(engine, col.pass, { cellSize: L, targetFormat: 'rgba8unorm', maxBoxes: 65536, facade: { wgsl } });
        for (const c of columns) draw.setColumn(c.column, c.boxes);
        for (const [eye, at] of poses) {
            const { cell } = place(origin, eye, at);
            draw.view(cell); where.view(cell);
            engine.render([...draw.stages, ...where.stages, col.pass, pos.pass]);
            const rgba = await readColor(col), P = await readFloats(pos.color);
            for (let q = 0; q < W * H; q++) {
                const row = P[q * 4 + 3];
                if (row === 0) continue;
                const hit = rowOf(row - 1);
                const magenta = rgba[q * 4] === 255 && rgba[q * 4 + 1] === 0 && rgba[q * 4 + 2] === 255;
                if (!hit || magenta) { mismatched++; continue; }
                const { column, box: b } = hit;
                const x = P[q * 4] - Number(column.column.x - cell.x) * L, y = P[q * 4 + 1] + Number(cell.y) * L, z = P[q * 4 + 2] - Number(column.column.z - cell.z) * L;
                if (kind === 'ids') {
                    idsCompared++;
                    if (rgba[q * 4] === b.style && rgba[q * 4 + 1] === Math.min(b.key.part, 255) && rgba[q * 4 + 2] === (b.seed & 255)) idsAgree++;
                    continue;
                }
                // the face the point lies on, away from the box's edges (2 cm)
                const dx = x - b.x, dz = z - b.z, up = y - b.y, hu = b.half[0], hv = b.half[1], h = 2 * b.half[2];
                const u = dx * b.axis[0] + dz * b.axis[1], v = -dx * b.axis[1] + dz * b.axis[0];
                const near = [hu - Math.abs(u), hv - Math.abs(v), up, h - up].map(Math.abs);
                const sorted = [...near].sort((p, r) => p - r);
                if (sorted[1] < 0.02) continue;
                const k = near.indexOf(sorted[0]);
                const face = k === 0 ? (u > 0 ? 0 : 3) : k === 1 ? (v > 0 ? 2 : 5) : k === 2 ? 4 : 1;
                const ny = face === 1 ? 1 : face === 4 ? -1 : 0;
                frameCompared++;
                if (rgba[q * 4] === face * 51 && Math.abs(rgba[q * 4 + 1] - (ny * 0.5 + 0.5) * 255) <= 1 && Math.abs(rgba[q * 4 + 2] - Math.min(Math.max(up / h, 0), 1) * 255) <= 2) frameAgree++;
            }
        }
        draw.destroy();
    }
    log(`CG5: style, part and seed at ${idsAgree} of ${idsCompared} pixels; face, normal and height at ${frameAgree} of ${frameCompared}; ${mismatched} pixels whose row the colour frame does not show`);
    check('CG5: the facade is given each box\'s style, part (held at 255) and seed', idsCompared > 50000 && idsAgree === idsCompared && mismatched <= (idsCompared + frameCompared) * 0.001,
        `${idsAgree} of ${idsCompared}; ${mismatched} mismatched`);
    check('CG5: the facade is given the face, the outward normal and the height in the box of each pixel', frameCompared > 50000 && frameAgree === frameCompared, `${frameAgree} of ${frameCompared}`);

    // its own bindings: a tint at group 2 rewritten between frames, an unread storage binding, the receiver beside them;
    // then the same at group 3; then two draws in one pass, their batches reordered
    const shadows = new ShadowSystem(engine, { cascades: 2, resolution: 1024, shadowDistance: 500 });
    shadows.setLight([-1, -0.8, 0.3]);
    const tint = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const unread = device.createBuffer({ size: 64, usage: GPUBufferUsage.STORAGE });
    const bindingsAt = g => `@group(${g}) @binding(0) var<uniform> tint: vec4f;\n@group(${g}) @binding(1) var<storage, read> unread: array<f32>;`;
    const flat = 'fn cityFacade(f: CityFacadeIn) -> vec3f { return tint.rgb; }';
    const tints = [[51, 102, 153], [204, 0, 255]];
    let bound = [];
    for (const g of [2, 3]) {
        device.pushErrorScope('validation');
        const draw = await CityDraw.create(engine, col.pass, { cellSize: L, targetFormat: 'rgba8unorm', maxBoxes: 65536, shadows,
            facade: { bindings: bindingsAt(g), wgsl: flat, group: g, entries: [{ binding: 0, resource: { buffer: tint } }, { binding: 1, resource: { buffer: unread } }] } });
        await draw.casters(shadows);
        for (const c of columns) draw.setColumn(c.column, c.boxes);
        const { cell } = place(origin, ...poses[1]);
        draw.view(cell);
        const seen = [];
        for (const t of tints) {
            device.queue.writeBuffer(tint, 0, new Float32Array([...t.map(v => v / 255), 1]));
            shadows.update(camera);
            engine.render([...draw.stages, ...shadows.getPasses(), col.pass]);
            const rgba = await readColor(col);
            let n = 0, right = 0;
            for (let q = 0; q < W * H; q++) {
                if (rgba[q * 4] === 255 && rgba[q * 4 + 1] === 0 && rgba[q * 4 + 2] === 255) continue;
                n++; if (rgba[q * 4] === t[0] && rgba[q * 4 + 1] === t[1] && rgba[q * 4 + 2] === t[2]) right++;
            }
            seen.push([n, right]);
        }
        const e = await device.popErrorScope();
        bound.push({ g, seen, error: e ? e.message.split('\n')[0] : '' });
        draw.destroy();
    }
    log(`CG5 bindings: ${bound.map(b => `group ${b.g}: ${b.seen.map(([n, r]) => `${r} of ${n}`).join(', then ')}${b.error ? `; ${b.error}` : ''}`).join('; ')}`);
    check('CG5: the facade\'s own uniform, rewritten between frames, beside an unread binding and the receiver, at group 2 and at group 3; no WebGPU error',
        bound.every(b => !b.error && b.seen.every(([n, r]) => n > 10000 && r === n)), JSON.stringify(bound));
    // two draws in one pass, a column each, red and green; their batches swapped in the pass
    const solid = rgb => ({ wgsl: `fn cityFacade(f: CityFacadeIn) -> vec3f { return vec3f(${rgb.join(', ')}); }` });
    const red = await CityDraw.create(engine, col.pass, { cellSize: L, targetFormat: 'rgba8unorm', maxBoxes: 16384, facade: solid([1, 0, 0]) });
    const green = await CityDraw.create(engine, col.pass, { cellSize: L, targetFormat: 'rgba8unorm', maxBoxes: 16384, facade: solid([0, 1, 0]) });
    red.setColumn(origin, boxesOf(towers, origin)); green.setColumn({ x: 1n, z: 0n }, boxesOf(towers, { x: 1n, z: 0n }));
    const counts = async draws => {
        const { cell } = place(origin, [1024, 500, -700], [1024, 0, 500]);
        for (const d of draws) d.view(cell);
        engine.render([...draws.flatMap(d => d.stages), col.pass]);
        const rgba = await readColor(col);
        let r = 0, g2 = 0;
        for (let q = 0; q < W * H; q++) { if (rgba[q * 4] === 255 && rgba[q * 4 + 1] === 0 && rgba[q * 4 + 2] === 0) r++; if (rgba[q * 4] === 0 && rgba[q * 4 + 1] === 255 && rgba[q * 4 + 2] === 0) g2++; }
        return [r, g2];
    };
    const before = await counts([red, green]);
    const list = col.pass.batches, i = list.indexOf(red.batch), j = list.indexOf(green.batch);
    [list[i], list[j]] = [list[j], list[i]];
    const after = await counts([red, green]);
    red.destroy();
    const alone = await counts([green]);
    log(`CG5 two draws: red and green pixels ${before} → batches swapped ${after} → red destroyed ${alone}`);
    check('CG5: two draws in one pass both draw, in either order; destroy removes one wherever its batch was moved', before[0] > 1000 && before[1] > 1000 && after[0] === before[0] && after[1] === before[1] && alone[0] === 0 && alone[1] >= before[1],
        `${before} → ${after} → ${alone}`);
    green.destroy(); where.destroy(); shadows.destroy(); tint.destroy(); unread.destroy(); pos.destroy(); col.destroy();
}

// ---------------------------------------------------------------------------------------------------------------
// CG6: shadows where a ray says, no acne, and the casters' lifecycle
// ---------------------------------------------------------------------------------------------------------------
{
    const key = s => ({ district: { i: 0n, j: 0n }, n: 0, l: 0, side: 0, s, part: 0 });
    const slab = { key: key(0), x: 512, y: -1, z: 512, half: [450, 450, 0.5], axis: [1, 0], style: 0, seed: 1 };
    const tower = { key: key(1), x: 512, y: 0, z: 512, half: [10, 14, 40], axis: [0.8, 0.6], style: 1, seed: 2 };
    const scene = [slab, tower];
    const travel = [-1, -0.6, 0.2], sunLen = Math.hypot(...travel), toSun = travel.map(v => -v / sunLen);
    const PCF = 1, BLEND = 4;
    const shadows = new ShadowSystem(engine, { cascades: 2, resolution: 2048, shadowDistance: 400, constantBias: 0, normalOffsetTexels: 0, pcfRadius: PCF, blendTexels: BLEND });
    shadows.setLight(travel);
    const lit = target('city shadows'), pos = target('city shadow positions', 'rgba32float');
    const refusal = async f => { try { await f(); return 'not refused'; } catch (e) { return String(e.message); } };
    const cascadeBatches = () => [0, 1].map(k => shadows.getCascade(k).pass.batches.length);
    const before = cascadeBatches();
    const SHADE = { wgsl: 'fn cityFacade(f: CityFacadeIn) -> vec3f { return vec3f(cityShadow(f.p)); }' };
    const shade = await CityDraw.create(engine, lit.pass, { cellSize: L, targetFormat: 'rgba8unorm', shadows, facade: SHADE, maxBoxes: 256 });
    const overlap = await refusal(() => Promise.all([shade.casters(shadows), shade.casters(shadows)]));
    await shade.casters(shadows);
    const during = cascadeBatches();
    const other = new ShadowSystem(engine, { cascades: 1, resolution: 256 }), atlas = new ShadowSystem(engine, { atlasSize: 1024, maxTileSize: 256 });
    const refusedOther = await refusal(() => shade.casters(other));
    const refusedAtlasCast = await refusal(() => shade.casters(atlas));
    const refusedAtlasReceive = await refusal(async () => (await CityDraw.create(engine, lit.pass, { cellSize: L, targetFormat: 'rgba8unorm', shadows: atlas })).destroy());
    other.destroy(); atlas.destroy();
    const where = await CityDraw.create(engine, pos.pass, { cellSize: L, targetFormat: 'rgba32float', debug: 'position', maxBoxes: 256 });
    shade.setColumn({ x: 0n, z: 0n }, scene); where.setColumn({ x: 0n, z: 0n }, scene);

    /** Whether a ray from (x, y, z) toward the sun meets the tower (slab-frame metres), by its box's slabs. */
    const shadowed = (x, y, z) => {
        const o = [x - tower.x, y - tower.y, z - tower.z], a = tower.axis;
        const lo = [o[0] * a[0] + o[2] * a[1], o[1], -o[0] * a[1] + o[2] * a[0]];
        const d = [toSun[0] * a[0] + toSun[2] * a[1], toSun[1], -toSun[0] * a[1] + toSun[2] * a[0]];
        const min = [-tower.half[0], 0, -tower.half[1]], max = [tower.half[0], 2 * tower.half[2], tower.half[1]];
        let t0 = 0, t1 = Infinity;
        for (let i = 0; i < 3; i++) {
            if (Math.abs(d[i]) < 1e-12) { if (lo[i] < min[i] || lo[i] > max[i]) return false; continue; }
            let ta = (min[i] - lo[i]) / d[i], tb = (max[i] - lo[i]) / d[i];
            if (ta > tb) [ta, tb] = [tb, ta];
            t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
        }
        return t0 <= t1;
    };
    // the shadow on the slab's top: the tower's corners carried along the light onto y = 0, and their convex hull
    const hull = (() => {
        const a = tower.axis, pts = [];
        for (const su of [-1, 1]) for (const sv of [-1, 1]) for (const up of [0, 2 * tower.half[2]]) {
            const u = su * tower.half[0], v = sv * tower.half[1], t = -up / travel[1];
            pts.push([tower.x + u * a[0] - v * a[1] + t * travel[0], tower.z + u * a[1] + v * a[0] + t * travel[2]]);
        }
        pts.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
        const cross = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]), chain = list => {
            const out = [];
            for (const p of list) { while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop(); out.push(p); }
            return out.slice(0, -1);
        };
        return [...chain(pts), ...chain([...pts].reverse())];
    })();
    const edgeDistance = (x, z) => Math.min(...hull.map((p, i) => {
        const q = hull[(i + 1) % hull.length], dx = q[0] - p[0], dz = q[1] - p[1], t = Math.max(0, Math.min(1, ((x - p[0]) * dx + (z - p[1]) * dz) / (dx * dx + dz * dz)));
        return Math.hypot(x - p[0] - t * dx, z - p[1] - t * dz);
    }));
    // a pixel's margin: the cascade's taps reach pcfRadius + 1/2 texels (the comparison's bilinear footprint), the tower's
    // silhouette is rasterized at texel centres (half a texel), and half a texel spare: pcfRadius + 1.5 texels of the cascade
    // its view depth selects (the coarser of two in the blend band), stretched along the slab by 1 / sin(the sun's elevation).
    // Null past the shadows' end: not compared
    const margin = depth => {
        const cs = shadows.fittedCascades, c = cs.findIndex(k => depth < k.splitFar);
        if (c < 0 || depth > cs[cs.length - 1].splitFar - BLEND) return null;
        const texel = c + 1 < cs.length && depth > cs[c].splitFar - BLEND ? Math.max(cs[c].texelWorld, cs[c + 1].texelWorld) : cs[c].texelWorld;
        return (PCF + 1.5) * texel / toSun[1];
    };
    let marginLeast = Infinity, marginMost = 0;
    const shoot = async (colorDraw, eye, at) => {
        const { cell } = place({ x: 0n, z: 0n }, eye, at);
        colorDraw.view(cell); where.view(cell);
        shadows.update(camera);
        engine.render([...colorDraw.stages, ...where.stages, ...shadows.getPasses(), lit.pass, pos.pass]);
        return { rgba: await readColor(lit), P: await readFloats(pos.color), cell };
    };
    const views = [[[300, 120, 380], [420, 0, 512]], [[700, 160, 200], [420, 0, 560]], [[250, 60, 760], [450, 0, 480]]];
    let compared = 0, agree = 0, inShadow = 0, litSlab = 0, litSlabBright = 0, faces = 0, facesBright = 0;
    for (const [v, [eye, at]] of views.entries()) {
        const { rgba, P } = await shoot(shade, eye, at);
        const l = Math.hypot(at[0] - eye[0], at[1] - eye[1], at[2] - eye[2]), fwd = [0, 1, 2].map(i => (at[i] - eye[i]) / l);
        await saveImage(`cg6-shadow-${v}`, rgba, W, H);
        for (let q = 0; q < W * H; q++) {
            const row = P[q * 4 + 3];
            if (row === 0) continue;
            const x = P[q * 4], y = P[q * 4 + 1], z = P[q * 4 + 2], bright = rgba[q * 4];
            if (row === 2) {
                // the tower's faces toward the sun: lit, no acne
                const dx = x - tower.x, dz = z - tower.z, u = dx * tower.axis[0] + dz * tower.axis[1], w = -dx * tower.axis[1] + dz * tower.axis[0];
                const n = Math.abs(Math.abs(u) - tower.half[0]) < 0.01 ? [Math.sign(u) * tower.axis[0], 0, Math.sign(u) * tower.axis[1]]
                    : Math.abs(Math.abs(w) - tower.half[1]) < 0.01 ? [-Math.sign(w) * tower.axis[1], 0, Math.sign(w) * tower.axis[0]] : [0, 1, 0];
                if (n[0] * toSun[0] + n[1] * toSun[1] + n[2] * toSun[2] > 0.2) { faces++; if (bright > 229) facesBright++; }
                continue;
            }
            if (Math.abs(y) > 0.01) continue;                                  // the slab's top
            const m = margin((x - eye[0]) * fwd[0] + (y - eye[1]) * fwd[1] + (z - eye[2]) * fwd[2]);
            if (m === null || edgeDistance(x, z) < m) continue;
            marginLeast = Math.min(marginLeast, m); marginMost = Math.max(marginMost, m);
            const here = shadowed(x, y, z);
            compared++;
            if (here === bright < 128) agree++;
            if (here) inShadow++; else { litSlab++; if (bright > 229) litSlabBright++; }
        }
    }
    log(`CG6: ${compared} slab pixels against rays toward the sun (${inShadow} in the tower's shadow), beyond margins of ${marginLeast.toFixed(2)} to ${marginMost.toFixed(2)} m from the shadow's edge (cascade texels ${shadows.fittedCascades.map(k => k.texelWorld.toFixed(3)).join(', ')} m, splits ${shadows.fittedCascades.map(k => k.splitFar.toFixed(0)).join(', ')} m), ${agree} agree; ${litSlabBright} of ${litSlab} lit slab pixels bright; ${facesBright} of ${faces} on the tower's sunward faces bright`);
    check('CG6: the tower\'s shadow lies where a ray toward the sun says, beyond pcfRadius + 1.5 of the cascade\'s texels of its edge, with no receiver bias', compared > 5000 && inShadow > 500 && agree === compared, `${agree} of ${compared}, ${inShadow} in the shadow`);
    check('CG6: no acne: the lit slab and the tower\'s sunward faces bright', litSlab > 3000 && litSlabBright / litSlab >= 0.99 && faces > 200 && facesBright / faces >= 0.99, `${litSlabBright} of ${litSlab}; ${facesBright} of ${faces}`);
    // the lifecycle: a call cut short by destroy adds nothing; destroy removes the batches; after, no shadow
    const cut = await CityDraw.create(engine, lit.pass, { cellSize: L, targetFormat: 'rgba8unorm', shadows, facade: SHADE, maxBoxes: 256 });
    const pending = cut.casters(shadows);
    cut.destroy();
    const refusedCut = await refusal(() => pending);
    shade.destroy();
    const after = cascadeBatches();
    const bare = await CityDraw.create(engine, lit.pass, { cellSize: L, targetFormat: 'rgba8unorm', shadows, facade: SHADE, maxBoxes: 256 });
    bare.setColumn({ x: 0n, z: 0n }, scene);
    const { rgba, P } = await shoot(bare, ...views[0]);
    let band = 0, bandLit = 0;
    for (let q = 0; q < W * H; q++) {
        if (P[q * 4 + 3] !== 1 || Math.abs(P[q * 4 + 1]) > 0.01) continue;
        if (shadowed(P[q * 4], 0, P[q * 4 + 2])) { band++; if (rgba[q * 4] > 229) bandLit++; }
    }
    bare.destroy(); where.destroy(); shadows.destroy(); lit.destroy(); pos.destroy();
    log(`CG6 lifecycle: cascade batches ${before} → ${during} → ${after}; refused: ${[refusedOther, refusedAtlasCast, refusedAtlasReceive, refusedCut].map(m => `"${m}"`).join(', ')}; after destroy, ${bandLit} of ${band} pixels where the shadow was are lit`);
    check('CG6: casters adds one batch a cascade, once, however calls overlap; destroy removes them, also during the compile; after, no shadow',
        overlap === 'not refused' && during.every((c, k) => c === before[k] + 1) && after.every((c, k) => c === before[k]) && refusedCut === 'CityDraw: it was destroyed.' && band > 500 && bandLit === band,
        `overlapping calls: ${overlap === 'not refused' ? 'both resolved' : overlap}; ${before} → ${during} → ${after}; cut short: ${refusedCut}; ${bandLit} of ${band} lit after destroy`);
    check('CG6: another ShadowSystem, and one in the atlas path (casting or receiving), are refused by name',
        /already casts into another ShadowSystem/.test(refusedOther) && /^CityDraw\.casters: this ShadowSystem uses the shadow atlas/.test(refusedAtlasCast) && /^CityDraw: options\.shadows uses the shadow atlas/.test(refusedAtlasReceive),
        [refusedOther, refusedAtlasCast, refusedAtlasReceive].join(' | '));
}

// ---------------------------------------------------------------------------------------------------------------
// CG7: the guide's facade, as the guide writes it
// ---------------------------------------------------------------------------------------------------------------
{
    const DUSK = duskFromGuide(await guideText());
    const origin = { x: 0n, z: 0n }, col = target('city guide');
    const shadows = new ShadowSystem(engine, { cascades: 2, resolution: 1024, shadowDistance: 500 });
    shadows.setLight([0.6, -0.25, -0.4]);                                    // the facade's sun, low in the west
    const evening = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    device.pushErrorScope('validation');
    const draw = await CityDraw.create(engine, col.pass, { cellSize: L, targetFormat: 'rgba8unorm', storey: 3.75, shadows, facade: { wgsl: DUSK, entries: [{ binding: 0, resource: { buffer: evening } }] } });
    await draw.casters(shadows);
    for (const column of around(origin, 1)) draw.setColumn(column, boxesOf(towers, column));
    const { cell } = place(origin, [512, 50, -200], [512, 60, 500]);
    draw.view(cell);
    const shoot = async dark => {
        device.queue.writeBuffer(evening, 0, new Float32Array([dark, 0, 0, 0]));
        shadows.update(camera);
        engine.render([...draw.stages, ...shadows.getPasses(), col.pass]);
        return readColor(col);
    };
    const day = await shoot(0), dusk = await shoot(0.8);
    const error = await device.popErrorScope();
    let covered = 0, lit = 0;
    for (let q = 0; q < W * H; q++) {
        if (dusk[q * 4] === 255 && dusk[q * 4 + 1] === 0 && dusk[q * 4 + 2] === 255) continue;
        covered++;
        if (dusk[q * 4] + dusk[q * 4 + 1] + dusk[q * 4 + 2] > day[q * 4] + day[q * 4 + 1] + day[q * 4 + 2] + 60) lit++;
    }
    await saveImage('city-guide-dusk', dusk, W, H);
    await saveImage('city-guide-day', day, W, H);
    draw.destroy(); shadows.destroy(); evening.destroy(); col.destroy();
    log(`CG7: the guide's facade (${DUSK.split('\n').length} lines) over ${covered} pixels; ${lit} brighter at dusk than by day, the lit windows${error ? `; ${error.message.split('\n')[0]}` : ''}`);
    check('CG7: the guide\'s dusk facade, read from docs/api/city.md, compiles and draws, receiving the shadows; its uniform read: windows lit at dusk, none by day; no WebGPU error',
        !error && covered > 20000 && lit > 300, `${lit} lit of ${covered}${error ? `; ${error.message}` : ''}`);
}

finish();
