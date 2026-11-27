// GPU integration tests for world-space text (docs/text-world-design.md §10, WX1–WX10).
//
// The synthetic font's glyphs are exact rectangles with analytic fields (test/gpu/synthetic-font.mjs).
// Every expectation is computed on the CPU from the design's own formulas (§5 placement, §6 cull,
// §7 pixel range): a label's corners are placed in the world, projected with the camera's matrix,
// and compared with what the device drew. Nothing here reads the 64-byte label record or the WGSL.
// The cull's mirror takes each glyph's pen from the system's glyph records (the screen labels'
// layout, tested there) and everything else from the label as the test gave it.
//
// Two hosts, one file (test/gpu/harness-env.mjs): `npm run test:gpu -- --only text-world`, or
// `npm run dev:serve` → http://localhost:3000/test/text-world-gpu/.

import { NullGraph, Camera } from '../../dist/index.js';
import { FontAtlas, TextSystem, WorldTextSystem } from '../../dist/text.js';
import { syntheticFont, SHAPES, KERN_AB } from '../gpu/synthetic-font.mjs';
import { harnessEnv } from '../gpu/harness-env.mjs';

const { check, fatal, finish, saveImage } = harnessEnv('__TEXT_WORLD_RESULTS__');

const W = 400, H = 300, RAD = Math.PI / 180;
const engine = new NullGraph();
const init = await engine.init(null, { width: W, height: H });
if (!init.success) {
    fatal(init.error);
    throw new Error(init.error);
}
const device = engine.device;
const font = syntheticFont();
const atlas = FontAtlas.fromSDF(engine, font);
/** Each atlas glyph's quad in em, [left, bottom, right, top], by the index a glyph record carries. */
const PLANES = [];
for (const g of font.glyphs) {
    if (g.plane) PLANES[atlas.glyphIndex(g.unicode)] = [g.plane.left, g.plane.bottom, g.plane.right, g.plane.top];
}

const camera = new Camera(60, W / H, 0.1, 200);
const EYE = [0, 0, 10];
function look(eye) {
    camera.updateView(eye, [0, 0, 0]);
    engine.updateCamera(camera);
}
look(EYE);

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

function makeTargets() {
    const color = device.createTexture({ size: [W, H], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const depth = device.createTexture({ size: [W, H], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT });
    return { color, depth };
}

function scenePass(t, name) {
    return engine.createPass({
        name, isMainScreenPass: false,
        colorAttachments: [{ view: t.color.createView(), clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment: { view: t.depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
}

async function readRGBA8(texture) {
    const bpr = Math.ceil(W * 4 / 256) * 256;
    const buf = device.createBuffer({ size: bpr * H, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture }, { buffer: buf, bytesPerRow: bpr }, [W, H]);
    device.queue.submit([enc.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const src = new Uint8Array(buf.getMappedRange()), out = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y++) out.set(src.subarray(y * bpr, y * bpr + W * 4), y * W * 4);
    buf.unmap(); buf.destroy();
    return out;
}

/** The first `count` words of a buffer that can be copied from (a batch's storage: the cull's list). */
async function readU32(buffer, count) {
    if (count === 0) return [];
    const read = device.createBuffer({ size: count * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = device.createCommandEncoder();
    enc.copyBufferToBuffer(buffer, 0, read, 0, count * 4);
    device.queue.submit([enc.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const out = Array.from(new Uint32Array(read.getMappedRange().slice(0)));
    read.unmap(); read.destroy();
    return out;
}

/** The batch's indirect arguments ([indexCount, instanceCount, …]); they cannot be copied from, so a stage copies them. */
async function readArgs(batch) {
    const dst = device.createBuffer({ size: 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const stage = engine.createComputeStage({
        name: 'args readback', dispatchCount: [1, 1, 1],
        shaderCode: `@group(0) @binding(0) var<storage, read> src: array<u32, 5>;
                     @group(0) @binding(1) var<storage, read_write> dst: array<u32, 8>;
                     @compute @workgroup_size(1) fn cs_main() { for (var i = 0u; i < 5u; i++) { dst[i] = src[i]; } }`,
    });
    engine.setComputePassBindGroup(stage, [{ binding: 0, resource: { buffer: batch.indirectBuffer } }, { binding: 1, resource: { buffer: dst } }], 0);
    engine.render([stage]);
    const out = await readU32(dst, 5);
    dst.destroy();
    return out;
}

const px = (img, x, y) => Array.from(img.subarray((y * W + x) * 4, (y * W + x) * 4 + 4));
const lum = (img, x, y) => { const p = px(img, x, y); return 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]; };

/** Bounding box of pixels brighter than `t` inside [x0,x1)×[y0,y1) — default the whole frame. */
function bbox(img, t = 128, x0 = 0, y0 = 0, x1 = W, y1 = H) {
    let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1, n = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        if (lum(img, x, y) > t) { n++; minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    }
    return n ? { x0: minX, y0: minY, x1: maxX + 1, y1: maxY + 1, n } : null;
}

/**
 * Coverage summed over a pixel rectangle, in pixels: white text over a surface with no red in it
 * leaves its coverage in the red channel, so the sum is an area to a fraction of a pixel.
 */
function ink(img, r = { x0: 0, y0: 0, x1: W, y1: H }, value = (i) => img[i] / 255) {
    let s = 0;
    for (let y = Math.max(0, Math.floor(r.y0)); y < Math.min(H, Math.ceil(r.y1)); y++) {
        for (let x = Math.max(0, Math.floor(r.x0)); x < Math.min(W, Math.ceil(r.x1)); x++) s += value((y * W + x) * 4);
    }
    return s;
}

const within = (got, want, tol = 1) => !!got && ['x0', 'y0', 'x1', 'y1'].every(k => Math.abs(got[k] - want[k]) <= tol);
const fmt = (r) => r ? `[${['x0', 'y0', 'x1', 'y1'].map(k => (+r[k]).toFixed(1)).join(', ')}]` : 'none';
const pct = (v) => `${(v * 100).toFixed(1)}%`;

/** Render one frame: the label system's cull, then its pass (which may hold batches drawn before the text). */
function frame(text, pass, before = []) {
    text.upload();
    engine.render([...before, ...text.getComputeStages(), pass]);
}

/**
 * An opaque quad in the world, drawn with the engine's camera and written to depth: corners
 * [a, b, c, d] make the triangles (a, b, c) and (c, b, d). Create it before the text's batch.
 */
function solidQuad(pass, corners, rgb) {
    const batch = engine.createBatch(pass, {
        label: 'solid quad', strideFloats: 4, maxInstances: 4, targetFormat: 'rgba8unorm',
        shaderCode: `@group(0) @binding(0) var<uniform> camera: array<vec4<f32>, 27>;
            @group(0) @binding(1) var<storage, read> corners: array<vec4<f32>>;
            @vertex fn vs_main(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> @builtin(position) vec4<f32> {
                let viewProj = mat4x4<f32>(camera[0], camera[1], camera[2], camera[3]);
                var order = array<u32, 6>(0u, 1u, 2u, 2u, 1u, 3u);
                return viewProj * vec4<f32>(corners[order[ii * 3u + vi]].xyz, 1.0);
            }
            @fragment fn fs_main() -> @location(0) vec4<f32> { return vec4<f32>(${rgb.map(v => v.toFixed(3)).join(', ')}, 1.0); }`,
    });
    device.queue.writeBuffer(batch.storageBuffer, 0, new Float32Array(corners.flatMap(p => [...p, 1])));
    batch.currentInstanceCount = 2;                  // two triangles; the engine draws three vertices an instance
    return batch;
}

// ---------------------------------------------------------------------------
// The design's maths, on the CPU
// ---------------------------------------------------------------------------

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => mul(a, 1 / len(a));

/**
 * §5: where a label is and which way its text runs. A plane label's `right` is made a unit vector
 * and its `up` perpendicular to it; a camera-facing label takes the camera's own right and up.
 */
function frameOf(l, cam) {
    let right, up;
    if (l.facing === 'camera') {
        const m = cam.inverseViewMatrix;             // its columns: the camera's right, up and backward
        right = [m[0], m[1], m[2]];
        up = [m[4], m[5], m[6]];
    } else {
        right = unit(l.right ?? [1, 0, 0]);
        const given = l.up ?? [0, 1, 0];
        up = unit(sub(given, mul(right, dot(given, right))));
    }
    return { anchor: l.position ?? [0, 0, 0], right, up, normal: cross(right, up) };
}

/** §5: a point of a label's text, `c` in em from its anchor, in the world. */
function place(F, l, c) {
    const lift = l.lift ?? 0;
    return [0, 1, 2].map(k => F.anchor[k] + (F.right[k] * c[0] + F.up[k] * c[1]) * l.size + F.normal[k] * lift);
}

/** A world point on the frame: x and y in pixels from the top-left corner, and its clip w. */
function project(cam, p) {
    const v = cam.viewProjectionMatrix;
    const cx = v[0] * p[0] + v[4] * p[1] + v[8] * p[2] + v[12];
    const cy = v[1] * p[0] + v[5] * p[1] + v[9] * p[2] + v[13];
    const cw = v[3] * p[0] + v[7] * p[1] + v[11] * p[2] + v[15];
    return { x: (cx / cw * 0.5 + 0.5) * W, y: (-cy / cw * 0.5 + 0.5) * H, w: cw };
}

/** A point of a label's text, in em, on the frame: [x, y] in pixels. */
function emPx(cam, l, c) {
    const p = project(cam, place(frameOf(l, cam), l, c));
    return [p.x, p.y];
}

/** An em box [left, bottom, right, top] of a label's text at `pen`, on the frame: corners lb, rb, rt, lt. */
function boxPx(cam, l, [bl, bb, br, bt], pen = [0, 0]) {
    return [[bl, bb], [br, bb], [br, bt], [bl, bt]].map(c => emPx(cam, l, [c[0] + pen[0], c[1] + pen[1]]));
}

function bounds(points) {
    const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}
const grow = (r, n) => ({ x0: r.x0 - n, y0: r.y0 - n, x1: r.x1 + n, y1: r.y1 + n });

/** Area of a polygon on the frame, pixels. */
function area(points) {
    let s = 0;
    for (let i = 0; i < points.length; i++) {
        const a = points[i], b = points[(i + 1) % points.length];
        s += a[0] * b[1] - b[0] * a[1];
    }
    return Math.abs(s) / 2;
}

/** The pixel a point of a label's text falls in. */
function inkAt(img, cam, l, c) {
    const [x, y] = emPx(cam, l, c);
    return px(img, Math.floor(x), Math.floor(y));
}

/** How many screen pixels one em of a label's text spans along its `right`, at its anchor. */
function pxPerEm(cam, l) {
    const a = emPx(cam, l, [0, 0]), b = emPx(cam, l, [1, 0]);
    return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

/**
 * §6, glyph by glyph: what the cull keeps, and why it drops the rest. `tight` counts the glyphs
 * that sit within one part in 100,000 of a threshold: there a device's 32-bit arithmetic may
 * decide otherwise than this 64-bit mirror, so a scene is only a fair test when it has none.
 */
function cullMirror(cam, eye, models, text, { maxDistance = Infinity, minPixels = 0 } = {}) {
    const TIGHT = 1e-5;
    const v = cam.viewProjectionMatrix;
    const row = (i) => [v[i], v[4 + i], v[8 + i], v[12 + i]];
    const r0 = row(0), r1 = row(1), r2 = row(2), r3 = row(3);
    // Inside the view when, for every plane, plane · (p, 1) ≥ 0. WebGPU's clip volume: −w ≤ x, y ≤ w and 0 ≤ z ≤ w.
    // A plane is the sum or the difference of two rows. `k` is the size of what went into it, not of
    // what came out: the far plane is the difference of two nearly equal rows, so a device's rounding
    // is large beside the plane's own coefficients, and tightness is judged against k.
    const of = (a, b, s) => ({ p: a.map((x, i) => x + s * b[i]), k: Math.hypot(a[0], a[1], a[2]) + Math.abs(s) * Math.hypot(b[0], b[1], b[2]) });
    const planes = [of(r3, r0, 1), of(r3, r0, -1), of(r3, r1, 1), of(r3, r1, -1), of(r2, r2, 0), of(r3, r2, -1)];
    const at = (p, c) => p[0] * c[0] + p[1] * c[1] + p[2] * c[2] + p[3];
    const P = cam.projectionMatrix, p11 = P[5];
    const out = { kept: [], hidden: 0, far: 0, back: 0, behind: 0, off: 0, small: 0, tight: 0 };
    const frames = models.map(l => (l.hidden ? null : frameOf(l, cam)));
    for (let i = 0; i < text.glyphCount; i++) {
        const label = text.glyphsU32[i * 4], glyph = text.glyphsU32[i * 4 + 1];
        if (glyph === 0xFFFFFFFF) continue;
        const l = models[label];
        if (l.hidden) { out.hidden++; continue; }
        const F = frames[label];
        const toEye = sub(eye, F.anchor), distance = len(toEye);
        let tight = Math.abs(distance - maxDistance) < TIGHT * maxDistance;
        if (distance > maxDistance) { out.far++; out.tight += tight; continue; }
        if (l.facing !== 'camera') {
            const facing = dot(F.normal, toEye);     // ≤ 0: the plane is seen from behind
            tight ||= Math.abs(facing) < TIGHT * distance;
            if (facing <= 0) { out.back++; out.tight += tight; continue; }
        }
        const pen = [text.glyphsF32[i * 4 + 2], text.glyphsF32[i * 4 + 3]], [pl, pb, pr, pt] = PLANES[glyph];
        const a = place(F, l, [pen[0] + pl, pen[1] + pb]), b = place(F, l, [pen[0] + pr, pen[1] + pt]);
        const centre = mul(add(a, b), 0.5), radius = len(sub(a, b)) / 2;
        const scale = len(centre) + radius + 1;
        let outside = false;
        for (const { p, k } of planes) {
            const s = at(p, centre) + radius * Math.hypot(p[0], p[1], p[2]);          // < 0: the sphere is wholly outside
            tight ||= Math.abs(s) < TIGHT * k * scale;
            if (s < 0) { outside = true; break; }
        }
        const w = at(r3, centre);
        if (outside) { out[w <= 0 ? 'behind' : 'off']++; out.tight += tight; continue; }
        // The most an em can measure on screen at the sphere's centre, however it is turned, against minPixels:
        // size · proj[1][1] · viewport.y / (2 w), times the stretch a projection gives what is turned toward the
        // eye away from the axis. `lean` is the centre's sideways place in view space; both sides times w · |w|.
        if (minPixels > 0) {
            const lean = [(P[8] * w - at(r0, centre) * P[11]) / P[0], (P[9] * w - at(r1, centre) * P[11]) / P[5]];
            const most = l.size * p11 * H * Math.hypot(lean[0], lean[1], w), least = minPixels * 2 * w * Math.abs(w);
            tight ||= Math.abs(w) < TIGHT * scale || Math.abs(most - least) < TIGHT * Math.abs(least);
            if (most < least) { out.small++; out.tight += tight; continue; }
        }
        out.kept.push(i);
        out.tight += tight;
    }
    return out;
}

/**
 * §7 at one point of a label's text: the pixel range the draw's formula gives there, and from it
 * the width in pixels of the ramp across an upright edge (the text's x changes across it) and
 * across a level one. The formula takes how fast the atlas coordinate changes on screen as
 * |d/dx| + |d/dy| (WGSL's fwidth), one number for both directions of the text.
 */
function rampAt(cam, l, c) {
    const h = 1e-4, o = emPx(cam, l, c), a = emPx(cam, l, [c[0] + h, c[1]]), b = emPx(cam, l, [c[0], c[1] + h]);
    // Pixels per em (the text's x and y against the frame's), and its inverse: em per pixel.
    const j = [(a[0] - o[0]) / h, (b[0] - o[0]) / h, (a[1] - o[1]) / h, (b[1] - o[1]) / h];
    const det = j[0] * j[3] - j[1] * j[2];
    const inv = [j[3] / det, -j[1] / det, -j[2] / det, j[0] / det];
    const perEm = font.emSize / font.distanceRange;  // distance ranges per em
    const pxRange = Math.max(1, 0.5 / perEm * (1 / (Math.abs(inv[0]) + Math.abs(inv[1])) + 1 / (Math.abs(inv[2]) + Math.abs(inv[3]))));
    return {
        pxRange,
        upright: 1 / (Math.hypot(inv[0], inv[1]) * perEm * pxRange),
        level: 1 / (Math.hypot(inv[2], inv[3]) * perEm * pxRange),
    };
}

/** The four edges of a box, in the order of boxPx's corners (lb, rb, rt, lt). The right and the left one are upright. */
const EDGES = ['bottom', 'right', 'top', 'left'];

/**
 * §7's ramp along one edge of a box of a label's text: the mean, over points along the edge, of
 * what the formula gives there. Under perspective the pixel range changes across a glyph, so an
 * edge is compared with the formula on that edge, not at the glyph's middle.
 */
function rampAlong(cam, l, [bl, bb, br, bt], e) {
    let slope = 0;
    const N = 9;
    for (let i = 0; i < N; i++) {
        const k = 0.1 + 0.8 * i / (N - 1), ex = bl + (br - bl) * k, ey = bb + (bt - bb) * k;
        const at = [[ex, bb], [br, ey], [ex, bt], [bl, ey]][e];
        slope += 1 / rampAt(cam, l, at)[e % 2 === 1 ? 'upright' : 'level'] / N;
    }
    return 1 / slope;
}

/**
 * (distance, coverage) beside each edge of a box on the frame: for every pixel within `reach` of an
 * edge and at least `margin` pixels from its ends, how far its centre is inside the box (negative:
 * outside) and how much of it the device covered. `e` is the edge, as in EDGES.
 *
 * An edge must not run along the pixel grid: every pixel beside it would then sit at the same
 * distance, and a line cannot be fitted through one point. The labels measured are turned a few
 * degrees in their plane for that.
 */
function edgeSamples(img, quad, margin, reach = 0.75) {
    const cx = (quad[0][0] + quad[1][0] + quad[2][0] + quad[3][0]) / 4, cy = (quad[0][1] + quad[1][1] + quad[2][1] + quad[3][1]) / 4;
    const out = [];
    for (let e = 0; e < 4; e++) {
        const A = quad[e], B = quad[(e + 1) % 4];
        const length = Math.hypot(B[0] - A[0], B[1] - A[1]), dx = (B[0] - A[0]) / length, dy = (B[1] - A[1]) / length;
        let nx = -dy, ny = dx;
        if ((cx - A[0]) * nx + (cy - A[1]) * ny < 0) { nx = -nx; ny = -ny; }    // the normal points into the box
        const x0 = Math.max(0, Math.floor(Math.min(A[0], B[0]) - 2)), x1 = Math.min(W, Math.ceil(Math.max(A[0], B[0]) + 2));
        const y0 = Math.max(0, Math.floor(Math.min(A[1], B[1]) - 2)), y1 = Math.min(H, Math.ceil(Math.max(A[1], B[1]) + 2));
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
            const rx = x + 0.5 - A[0], ry = y + 0.5 - A[1];
            const along = rx * dx + ry * dy, d = rx * nx + ry * ny;
            if (along < margin || along > length - margin || Math.abs(d) > reach) continue;
            out.push({ d, cov: img[(y * W + x) * 4] / 255, e });
        }
    }
    return out;
}

/**
 * The ramp through those pairs: a straight line fitted through the pixels that are neither empty
 * nor full. Its width is one over the slope; `mid` is the coverage where the edge itself runs (½
 * when the edge is where the CPU put it).
 */
function rampOf(samples) {
    const part = samples.filter(s => s.cov > 0.04 && s.cov < 0.96), n = part.length;
    let sd = 0, sc = 0, sdd = 0, sdc = 0;
    for (const s of part) { sd += s.d; sc += s.cov; sdd += s.d * s.d; sdc += s.d * s.cov; }
    const slope = (n * sdc - sd * sc) / (n * sdd - sd * sd);
    return { width: 1 / slope, mid: (sc - slope * sd) / n, n };
}

const c40 = Math.cos(40 * RAD), s40 = Math.sin(40 * RAD);
const c6 = Math.cos(6 * RAD), s6 = Math.sin(6 * RAD);

// ---------------------------------------------------------------------------
// WX1 — a plane label's glyphs land on their projected world corners
// ---------------------------------------------------------------------------
{
    const t = makeTargets(), pass = scenePass(t, 'WX1');
    const text = new WorldTextSystem(engine, atlas, { maxLabels: 2, maxGlyphs: 8 });
    text.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
    // Flat in the XY plane and off centre; and turned 40° about the vertical, its right edge the farther one.
    const flat = { text: 'AB', position: [-3, 1, 0], size: 2 };
    const turned = { text: 'B', position: [1, -2, 1], size: 4, right: [c40, 0, -s40], up: [0, 1, 0] };
    text.setLabel(0, flat);
    text.setLabel(1, turned);
    frame(text, pass);
    const img = await readRGBA8(t.color);
    await saveImage('text-world-wx1', img, W, H);

    // 'AB': A's box, then B's at the pen the layout gives it (A's advance and the pair's kerning).
    const penB = [SHAPES.A.advance + KERN_AB, 0];
    const want = bounds([...boxPx(camera, flat, SHAPES.A.outer), ...boxPx(camera, flat, SHAPES.B.outer, penB)]);
    const got = bbox(img, 128, 0, 0, W / 2, H);
    const inA = inkAt(img, camera, flat, [0.35, 0.6])[0], inB = inkAt(img, camera, flat, [penB[0] + 0.25, 0.25])[0];
    const aboveB = inkAt(img, camera, flat, [penB[0] + 0.25, 0.6])[0], leftOfA = inkAt(img, camera, flat, [0, 0.35])[0];
    check('WX1: a plane label\'s glyphs land on their projected world corners, each at its pen (±1 px)',
        within(got, want) && inA > 200 && inB > 200 && aboveB < 55 && leftOfA < 55,
        `'AB' 2 units high at (-3, 1, 0): got ${fmt(got)} want ${fmt(want)}; inside A ${inA}, inside B ${inB}, above B ${aboveB}, left of A ${leftOfA}`);

    const quad = boxPx(camera, turned, SHAPES.B.outer);
    const wantTurned = bounds(quad), gotTurned = bbox(img, 128, W / 2, 0, W, H);
    const drawn = ink(img, { ...grow(wantTurned, 3), x0: W / 2 }), expected = area(quad);
    check('WX1: turned 40° about the vertical it is the trapezoid its four corners project to (±1 px, area ±2%)',
        within(gotTurned, wantTurned) && Math.abs(drawn / expected - 1) <= 0.02,
        `got ${fmt(gotTurned)} want ${fmt(wantTurned)}; left edge ${(quad[0][1] - quad[3][1]).toFixed(1)} px high, right edge ` +
        `${(quad[1][1] - quad[2][1]).toFixed(1)} px; area ${drawn.toFixed(1)} px² want ${expected.toFixed(1)}`);
}

// ---------------------------------------------------------------------------
// WX1 — the three atlas types draw the same glyph; a label is moved, turned and hidden in place
// ---------------------------------------------------------------------------
{
    const model = { text: 'O', position: [-1.5, -1, 0], size: 4, right: [c40, 0, -s40] };
    const shots = [];
    for (const type of ['sdf', 'msdf', 'mtsdf']) {
        const t = makeTargets(), pass = scenePass(t, `WX1 ${type}`);
        // The synthetic font stores one field in every channel, and then the red channel alone would
        // do for an MSDF. Here red is emptied: the median of (0, d, d) is still d, and red alone is nothing.
        const description = syntheticFont({ type });
        if (type !== 'sdf') for (let i = 0; i < description.data.length; i += 4) description.data[i] = 0;
        const typed = type === 'sdf' ? atlas : FontAtlas.fromSDF(engine, description);
        const text = new WorldTextSystem(engine, typed, { maxLabels: 1, maxGlyphs: 2 });
        text.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
        text.setLabel(0, model);
        frame(text, pass);
        const img = await readRGBA8(t.color);
        shots.push({ type, box: bbox(img), ink: ink(img), hole: inkAt(img, camera, model, [0.35, 0.35])[0] });
    }
    const want = bounds(boxPx(camera, model, SHAPES.O.outer));
    const ring = area(boxPx(camera, model, SHAPES.O.outer)) - area(boxPx(camera, model, SHAPES.O.inner));
    check('WX1: an SDF, an MSDF and an MTSDF atlas draw the same ring with its hole (each ±1 px, area ±2%; the MSDFs with an empty red channel)',
        shots.every(s => within(s.box, want) && Math.abs(s.ink / ring - 1) <= 0.02 && s.hole < 16),
        shots.map(s => `${s.type} ${fmt(s.box)} ${s.ink.toFixed(1)} px² hole ${s.hole}`).join('; ') + `; want ${fmt(want)} ${ring.toFixed(1)} px²`);
}
{
    const t = makeTargets(), pass = scenePass(t, 'WX1 setters');
    const text = new WorldTextSystem(engine, atlas, { maxLabels: 1, maxGlyphs: 2 });
    text.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
    const first = { text: 'B', position: [-3, 0, 0], size: 3 };
    text.setLabel(0, first);
    frame(text, pass);
    const before = bbox(await readRGBA8(t.color));
    // Moved and turned without its text being laid out again.
    const then = { ...first, position: [1, -1.5, 0.5], right: [0.8, 0.2, -0.5], up: [-0.1, 1, 0.2] };
    text.setLabelPosition(0, ...then.position);
    text.setLabelOrientation(0, then.right, then.up);
    frame(text, pass);
    const after = bbox(await readRGBA8(t.color));
    text.setLabelHidden(0, true);
    frame(text, pass);
    const hidden = bbox(await readRGBA8(t.color));
    text.setLabelHidden(0, false);
    frame(text, pass);
    const shown = bbox(await readRGBA8(t.color));
    const wantBefore = bounds(boxPx(camera, first, SHAPES.B.outer)), wantAfter = bounds(boxPx(camera, then, SHAPES.B.outer));
    check('WX1: setLabelPosition and setLabelOrientation move and turn a drawn label; setLabelHidden hides and shows it',
        within(before, wantBefore) && within(after, wantAfter) && hidden === null && within(shown, wantAfter),
        `first ${fmt(before)} want ${fmt(wantBefore)}; moved and turned ${fmt(after)} want ${fmt(wantAfter)}; hidden ${fmt(hidden)}; shown ${fmt(shown)}`);
}
{
    // The setters above worked on a system's first label, and for index 0 a record of any size starts
    // at the same place: 0. A system that kept records of another size, or stepped through them by the
    // other system's stride, would be right for that label and wrong for every other (a screen system
    // built with 16-float records passed every GPU check of both suites). Here each system has three
    // labels. The first frame draws all six; then only the third of each is moved (the plane label
    // turned as well), hidden and shown again, so that only its record is written and sent.
    const t = makeTargets(), pass = scenePass(t, 'WX1 third');
    const world = new WorldTextSystem(engine, atlas, { maxLabels: 3, maxGlyphs: 3 });
    world.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
    const screen = new TextSystem(engine, atlas, { maxLabels: 3, maxGlyphs: 3 });
    screen.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
    const PX = 40;
    // Plane labels across the frame's upper half and screen labels across its lower half, one to a third of its width.
    const signs = [[-6, 2, 0], [-1, 2, 0], [3.5, 2, 0]].map(position => ({ text: 'B', position, size: 2 }));
    const pins = [[-5, -2.5, 0], [0, -2.5, 0], [4, -2.5, 0]].map(position => ({ text: 'B', position, sizePx: PX }));
    signs.forEach((l, i) => world.setLabel(i, l));
    pins.forEach((l, i) => screen.setLabel(i, l));
    const signBox = (l) => bounds(boxPx(camera, l, SHAPES.B.outer));
    const pinBox = (l) => {
        const a = project(camera, l.position), x = Math.floor(a.x + 0.5), y = Math.floor(a.y + 0.5);   // snapped to a pixel
        const [bl, bb, br, bt] = SHAPES.B.outer;
        return { x0: x + bl * PX, y0: y - bt * PX, x1: x + br * PX, y1: y - bb * PX };
    };
    const region = (k, lower) => ({ x0: Math.round(k * W / 3), y0: lower ? H / 2 : 0, x1: Math.round((k + 1) * W / 3), y1: lower ? H : H / 2 });
    const shoot = async () => {
        world.upload();
        screen.upload();
        engine.render([...world.getComputeStages(), ...screen.getComputeStages(), pass]);
        const img = await readRGBA8(t.color);
        const drawnIn = (r) => bbox(img, 128, r.x0, r.y0, r.x1, r.y1);
        return { signs: [0, 1, 2].map(k => drawnIn(region(k, false))), pins: [0, 1, 2].map(k => drawnIn(region(k, true))) };
    };

    const first = await shoot();
    const movedSign = { ...signs[2], position: [4.2, 3.4, 0.3], right: [0.8, 0.2, -0.5], up: [-0.1, 1, 0.2] };
    const movedPin = { ...pins[2], position: [5, -3.5, 0] };
    world.setLabelPosition(2, ...movedSign.position);
    world.setLabelOrientation(2, movedSign.right, movedSign.up);
    screen.setLabelPosition(2, ...movedPin.position);
    const moved = await shoot();
    world.setLabelHidden(2, true);
    screen.setLabelHidden(2, true);
    const hidden = await shoot();
    world.setLabelHidden(2, false);
    screen.setLabelHidden(2, false);
    const shown = await shoot();

    const wantFirst = { signs: signs.map(signBox), pins: pins.map(pinBox) };
    const wantMoved = { signs: [...wantFirst.signs.slice(0, 2), signBox(movedSign)], pins: [...wantFirst.pins.slice(0, 2), pinBox(movedPin)] };
    const wantHidden = { signs: [...wantFirst.signs.slice(0, 2), null], pins: [...wantFirst.pins.slice(0, 2), null] };
    const same = (got, want) => ['signs', 'pins'].every(kind => got[kind].every((g, k) => (want[kind][k] ? within(g, want[kind][k]) : g === null)));
    // A fair test only if each label, before and after, is alone in the part of the frame it is looked for in.
    const inside = (b, r) => b.x0 >= r.x0 + 2 && b.x1 <= r.x1 - 2 && b.y0 >= r.y0 + 2 && b.y1 <= r.y1 - 2;
    const apart = ['signs', 'pins'].every(kind => [wantFirst, wantMoved].every(w => w[kind].every((b, k) => inside(b, region(k, kind === 'pins')))));
    const third = (s) => `plane ${fmt(s.signs[2])}, screen ${fmt(s.pins[2])}`;
    const others = (s) => [s.signs[0], s.signs[1], s.pins[0], s.pins[1]].map(fmt).join(' ');
    check('WX1: the setters reach a label that is not its system\'s first — the third label of a world system and of a screen system is moved (the plane label turned too), hidden and shown, and the other two stay (±1 px)',
        apart && same(first, wantFirst) && same(moved, wantMoved) && same(hidden, wantHidden) && same(shown, wantMoved),
        `the third labels: first ${third(first)} want ${third(wantFirst)}; moved ${third(moved)} want ${third(wantMoved)}; hidden ${third(hidden)}; ` +
        `shown ${third(shown)}. The other four: first ${others(first)}; after the moves ${others(moved)}; with the third hidden ${others(hidden)}; ` +
        `want ${others(wantFirst)}`);
}

{
    // A label set again with shorter text: the glyph records it no longer uses are marked empty, and
    // the cull must pass over them.
    const t = makeTargets(), pass = scenePass(t, 'WX1 shorter');
    const text = new WorldTextSystem(engine, atlas, { maxLabels: 1, maxGlyphs: 4 });
    const batch = text.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
    const long = { text: 'BBB', position: [-3, 0, 0], size: 3 };
    text.setLabel(0, long);
    frame(text, pass);
    const [, three] = await readArgs(batch);
    const wide = bbox(await readRGBA8(t.color));
    text.setLabel(0, { ...long, text: 'B' });
    frame(text, pass);
    const [, one] = await readArgs(batch);
    const narrow = bbox(await readRGBA8(t.color));
    const wantWide = bounds([...boxPx(camera, long, SHAPES.B.outer), ...boxPx(camera, long, SHAPES.B.outer, [2 * SHAPES.B.advance, 0])]);
    const wantNarrow = bounds(boxPx(camera, long, SHAPES.B.outer));
    check('WX1: a label set again with shorter text draws the shorter text — the glyph records it gave up are not drawn',
        three === 3 && one === 1 && within(wide, wantWide) && within(narrow, wantNarrow),
        `'BBB': ${three} glyphs kept, drawn ${fmt(wide)} want ${fmt(wantWide)}; then 'B': ${one} kept, drawn ${fmt(narrow)} want ${fmt(wantNarrow)}`);
}
{
    // The glyphs used everywhere else are symmetric about both axes, so they cannot show text drawn
    // mirrored or upside down. An L can. Seen from up and to the right, where the camera's axes are none
    // of the world's: on a plane, facing the camera, and beside them the same glyph as a screen label.
    look([6, 3, 8]);
    const t = makeTargets(), pass = scenePass(t, 'WX1 L');
    const lettered = FontAtlas.fromSDF(engine, syntheticFont({ extra: true }));
    const world = new WorldTextSystem(engine, lettered, { maxLabels: 2, maxGlyphs: 2 });
    world.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
    const screen = new TextSystem(engine, lettered, { maxLabels: 1, maxGlyphs: 1 });
    screen.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
    const sign = { text: 'L', position: [-3.5, -1, 0], size: 3 };
    const billboard = { text: 'L', position: [0.5, 0.5, 0], size: 3, facing: 'camera' };
    const pinned = { text: 'L', position: [3, -2, 0], sizePx: 60 };
    world.setLabel(0, sign);
    world.setLabel(1, billboard);
    screen.setLabel(0, pinned);
    world.upload();
    screen.upload();
    engine.render([...world.getComputeStages(), ...screen.getComputeStages(), pass]);
    const img = await readRGBA8(t.color);
    await saveImage('text-world-wx1-l', img, W, H);
    // The stem's top, the foot's end, and the corner an L leaves empty. Mirrored, the first goes dark
    // and the third lights up; upside down, the second goes dark.
    const POINTS = [[0.1, 0.6], [0.5, 0.1], [0.5, 0.6]];
    const read = (at) => POINTS.map(c => { const [x, y] = at(c); return px(img, Math.floor(x), Math.floor(y))[0]; });
    const a = project(camera, pinned.position);
    const anchor = [Math.floor(a.x + 0.5), Math.floor(a.y + 0.5)];       // a screen label's anchor is snapped to a pixel
    const got = {
        plane: read(c => emPx(camera, sign, c)),
        facing: read(c => emPx(camera, billboard, c)),
        screen: read(c => [anchor[0] + c[0] * pinned.sizePx, anchor[1] - c[1] * pinned.sizePx]),
    };
    look(EYE);                                       // the camera is shared: back where the other tests expect it
    const right = (v) => v[0] > 200 && v[1] > 200 && v[2] < 55;
    check('WX1: an L reads the right way round and the right way up — on a plane, facing the camera, and as a screen label',
        right(got.plane) && right(got.facing) && right(got.screen),
        `the stem's top, the foot's end, the empty corner: plane ${got.plane}; camera-facing ${got.facing}; screen label ${got.screen} (want lit, lit, dark)`);
}

// ---------------------------------------------------------------------------
// WX2 — perspective: the same label at 5 and at 10 units
// ---------------------------------------------------------------------------
{
    const t = makeTargets(), pass = scenePass(t, 'WX2');
    const text = new WorldTextSystem(engine, atlas, { maxLabels: 2, maxGlyphs: 4 });
    text.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
    const near = { text: 'B', position: [-3.4, -0.75, 5], size: 3 };
    const far = { text: 'B', position: [2, -0.75, 0], size: 3 };
    text.setLabel(0, near);
    text.setLabel(1, far);
    frame(text, pass);
    const img = await readRGBA8(t.color);
    await saveImage('text-world-wx2', img, W, H);
    // Row 150 runs through the middle of both boxes: coverage summed along it is a width to a fraction of a pixel.
    const row = { y0: 150, y1: 151 };
    const wNear = ink(img, { ...row, x0: 0, x1: W / 2 }), wFar = ink(img, { ...row, x0: W / 2, x1: W });
    const qNear = boxPx(camera, near, SHAPES.B.outer), qFar = boxPx(camera, far, SHAPES.B.outer);
    const wantNear = qNear[1][0] - qNear[0][0], wantFar = qFar[1][0] - qFar[0][0];
    const dNear = project(camera, near.position).w, dFar = project(camera, far.position).w;
    check('WX2: perspective — the same label is twice as wide at 5 units as at 10 (ratio 2.0 ±2%; a screen label\'s is 1)',
        Math.abs(wNear / wFar - 2) <= 0.04 && Math.abs(wNear - wantNear) <= 1 && Math.abs(wFar - wantFar) <= 1,
        `at ${dNear.toFixed(2)} units ${wNear.toFixed(2)} px (want ${wantNear.toFixed(2)}), at ${dFar.toFixed(2)} units ${wFar.toFixed(2)} px ` +
        `(want ${wantFar.toFixed(2)}): ratio ${(wNear / wFar).toFixed(4)}`);
}

// ---------------------------------------------------------------------------
// WX3 — the GPU cull keeps exactly the glyphs the CPU mirror keeps
// ---------------------------------------------------------------------------
{
    const t = makeTargets(), pass = scenePass(t, 'WX3');
    const L = 2000, MAXD = 60, MINPX = 8;
    const text = new WorldTextSystem(engine, atlas, { maxLabels: L, maxGlyphs: L * 2, maxDistance: MAXD, minPixels: MINPX });
    const batch = text.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
    const models = [];
    for (let i = 0; i < L; i++) {
        const m = {
            text: 'AB',
            position: [(rnd() - 0.5) * 90, (rnd() - 0.5) * 60, 25 - rnd() * 80],       // some behind the eye (z > 10)
            size: 0.2 + rnd() * 2.8,
            facing: i % 5 === 0 ? 'camera' : 'plane',
            right: [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5], up: [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5],
            lift: (rnd() - 0.5) * 0.2,
            hidden: i % 13 === 0,
        };
        text.setLabel(i, m);
        models.push(m);
    }
    // And one placed by hand: a camera-facing label has no behind. Its anchor is behind the eye and its
    // lift (negative: away from the reader) carries its text to the front, where it is drawn. The plane
    // labels' test, the normal against the eye, would drop it.
    const through = { text: 'AB', position: [0.05, 0.02, EYE[2] + 0.3], size: 0.1, facing: 'camera', lift: -1 };
    text.setLabel(L - 1, through);
    models[L - 1] = through;
    frame(text, pass);
    const [, count] = await readArgs(batch);
    const gpu = (await readU32(batch.storageBuffer, count)).sort((a, b) => a - b);
    const cpu = cullMirror(camera, EYE, models, text, { maxDistance: MAXD, minPixels: MINPX });
    const same = gpu.length === cpu.kept.length && gpu.every((g, k) => g === cpu.kept[k]);
    const every = cpu.hidden > 0 && cpu.far > 0 && cpu.back > 0 && cpu.behind > 0 && cpu.off > 0 && cpu.small > 0;
    const drawnThrough = gpu.includes(L * 2 - 2) && gpu.includes(L * 2 - 1);
    check('WX3: the GPU cull keeps exactly the glyphs the CPU mirror keeps — the same list, not only the same count (4,000 glyphs)',
        same && every && cpu.tight === 0 && drawnThrough,
        `gpu ${gpu.length} cpu ${cpu.kept.length}, lists ${same ? 'equal' : 'DIFFER'} — dropped: hidden ${cpu.hidden}, beyond maxDistance ${cpu.far}, ` +
        `seen from behind ${cpu.back}, behind the eye ${cpu.behind}, outside the view ${cpu.off}, under minPixels ${cpu.small}; ` +
        `within 1e-5 of a threshold: ${cpu.tight}; the camera-facing label anchored behind the eye: ${drawnThrough ? 'kept' : 'DROPPED'}`);
    text.destroy();
}
{
    // The six planes one at a time: for each, a label inside it and one outside, both well clear of it.
    const t = makeTargets(), pass = scenePass(t, 'WX3 planes');
    const text = new WorldTextSystem(engine, atlas, { maxLabels: 12, maxGlyphs: 12 });
    const batch = text.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
    const tan = Math.tan(30 * RAD), halfH = (w) => w * tan, halfW = (w) => w * tan * W / H;
    const at = (x, y, w, size) => ({ text: 'B', position: [x, y, EYE[2] - w], size });      // w: how far in front of the eye
    const pairs = [
        ['left', at(-halfW(20) + 1, 0, 20, 0.5), at(-halfW(20) - 1.5, 0, 20, 0.5)],
        ['right', at(halfW(20) - 1.5, 0, 20, 0.5), at(halfW(20) + 1, 0, 20, 0.5)],
        ['bottom', at(0, -halfH(20) + 1, 20, 0.5), at(0, -halfH(20) - 1.5, 20, 0.5)],
        ['top', at(0, halfH(20) - 1.5, 20, 0.5), at(0, halfH(20) + 1, 20, 0.5)],
        ['near (0.1)', at(0, 0, 0.3, 0.05), at(0, 0, 0.04, 0.05)],
        ['far (200)', at(0, 0, 180, 2), at(0, 0, 220, 2)],
    ];
    const models = pairs.flatMap(([, inside, outside]) => [inside, outside]);
    models.forEach((m, i) => text.setLabel(i, m));
    frame(text, pass);
    const [, count] = await readArgs(batch);
    const gpu = (await readU32(batch.storageBuffer, count)).sort((a, b) => a - b);
    const cpu = cullMirror(camera, EYE, models, text);
    const wrong = pairs.flatMap(([name], i) => [
        ...(gpu.includes(i * 2) ? [] : [`${name}: the one inside was dropped`]),
        ...(gpu.includes(i * 2 + 1) ? [`${name}: the one outside was kept`] : []),
    ]);
    check('WX3: each of the six planes on its own — a label inside it is kept and one outside it is dropped',
        wrong.length === 0 && count === 6 && cpu.kept.join() === '0,2,4,6,8,10' && cpu.tight === 0,
        `kept glyphs [${gpu}] want [0,2,4,6,8,10] (left, right, bottom, top, near, far)${wrong.length ? ' — ' + wrong.join('; ') : ''}; ` +
        `the mirror keeps [${cpu.kept}], ${cpu.tight} within 1e-5 of a threshold`);
}
{
    // minPixels is in screen pixels of em height: measured here by projecting the em, not by the cull's formula.
    const t = makeTargets(), pass = scenePass(t, 'WX3 minPixels');
    const text = new WorldTextSystem(engine, atlas, { maxLabels: 2, maxGlyphs: 4, minPixels: 8 });
    const batch = text.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
    const perUnit = pxPerEm(camera, { position: [0, 0, 0], size: 1 });               // pixels per world unit, 10 units away
    const big = { text: 'B', position: [-2, 0, 0], size: 9 / perUnit }, small = { text: 'B', position: [2, 0, 0], size: 7 / perUnit };
    text.setLabel(0, big);
    text.setLabel(1, small);
    frame(text, pass);
    const [, count] = await readArgs(batch);
    const kept = await readU32(batch.storageBuffer, count);
    const img = await readRGBA8(t.color);
    const left = bbox(img, 128, 0, 0, W / 2, H), right = bbox(img, 128, W / 2, 0, W, H);
    check('WX3: minPixels 8 draws a label whose em is 9 px high on screen and drops one whose em is 7 px',
        count === 1 && kept[0] === 0 && left !== null && right === null,
        `em heights ${pxPerEm(camera, big).toFixed(2)} and ${pxPerEm(camera, small).toFixed(2)} px; kept glyphs [${kept}]; drawn: ${fmt(left)} and ${fmt(right)}`);
}
{
    // minPixels away from the view's axis, where a perspective projection stretches what is turned toward the
    // eye. Three labels 7 units to a side, 10 in front of the eye (the view's edge is at 7.7), each em measured
    // by projecting it, not by the cull's formula. Two lie on a plane that faces the eye: one with an em of
    // 9 px, which must be drawn (facing the camera at that depth it would be under 8 px, and a cull that measured
    // it so would drop it), one with an em of 7 px, which must not. The third faces the camera with an em of
    // 7 px: it is kept, because the cull allows for a glyph turned any way. That is the direction it errs in.
    const t = makeTargets(), pass = scenePass(t, 'WX3 minPixels off the axis');
    const text = new WorldTextSystem(engine, atlas, { maxLabels: 3, maxGlyphs: 6, minPixels: 8 });
    const batch = text.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
    const toward = (x) => ({ right: [EYE[2], 0, x], up: [0, 1, 0] });                  // a plane whose normal points at the eye
    const sized = (l, want) => {                                                      // the size whose em is `want` px here: perspective is not linear in it
        let size = 0.1;
        for (let k = 0; k < 4; k++) size *= want / pxPerEm(camera, { ...l, size });
        return { ...l, size };
    };
    const seen = sized({ text: 'B', position: [7, 2, 0], ...toward(7) }, 9);
    const small = sized({ text: 'B', position: [7, -2, 0], ...toward(7) }, 7);
    const billboard = sized({ text: 'B', position: [-7, 0, 0], facing: 'camera' }, 7);
    [seen, small, billboard].forEach((l, i) => text.setLabel(i, l));
    frame(text, pass);
    const [, count] = await readArgs(batch);
    const kept = (await readU32(batch.storageBuffer, count)).sort((a, b) => a - b);
    const ems = [seen, small, billboard].map(l => pxPerEm(camera, l));
    const facingIt = pxPerEm(camera, { ...seen, right: [1, 0, 0] });                   // the same em, parallel to the screen
    check('WX3: minPixels 8 away from the axis — a plane label facing the eye is drawn with an em of 9 px (under 8 px if it faced the camera) and dropped with one of 7 px; a camera-facing em of 7 px is kept',
        kept.join() === '0,2' && Math.abs(ems[0] - 9) < 0.05 && Math.abs(ems[1] - 7) < 0.05 && Math.abs(ems[2] - 7) < 0.05 && facingIt < 7.6,
        `em on screen ${ems.map(v => v.toFixed(2)).join(', ')} px; the first, parallel to the screen: ${facingIt.toFixed(2)} px; kept glyphs [${kept}] want [0,2]`);
    text.destroy();
}
{
    // §6: a glyph whose centre is at or behind the camera plane (w ≤ 0) is never dropped for its size. Any
    // minPixels a screen could hold leaves that rule nothing to do (so near the eye an em is enormous), so
    // this one is absurd on purpose: a million pixels. It drops the label in front of the eye, as it must,
    // and still keeps the camera-facing glyph whose centre is 0.2 behind the eye and whose quad reaches in front.
    const t = makeTargets(), pass = scenePass(t, 'WX3 minPixels behind');
    const text = new WorldTextSystem(engine, atlas, { maxLabels: 2, maxGlyphs: 2, minPixels: 1e6 });
    const batch = text.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
    const [pl, pb, pr, pt] = PLANES[atlas.glyphIndex('B'.codePointAt(0))];
    const models = [
        { text: 'B', position: [0, 0, 0], size: 1 },
        { text: 'B', position: [-(pl + pr) / 2, -(pb + pt) / 2, EYE[2] + 0.2], size: 1, facing: 'camera' },
    ];
    models.forEach((m, i) => text.setLabel(i, m));
    frame(text, pass);
    const [, count] = await readArgs(batch);
    const kept = await readU32(batch.storageBuffer, count);
    const cpu = cullMirror(camera, EYE, models, text, { minPixels: 1e6 });
    const w = project(camera, place(frameOf(models[1], camera), models[1], [(pl + pr) / 2, (pb + pt) / 2])).w;
    check('WX3: a glyph whose centre is behind the camera plane is never dropped for its size — kept under a minPixels of a million, which drops the label in front',
        kept.join() === '1' && cpu.kept.join() === '1' && cpu.small === 1 && w < 0,
        `kept glyphs [${kept}] want [1]; the mirror keeps [${cpu.kept}] and drops ${cpu.small} for its size; the kept glyph's centre has w ${w.toFixed(2)}`);
    text.destroy();
}

// ---------------------------------------------------------------------------
// WX4 — depth at every fragment: a label that passes through a wall
// ---------------------------------------------------------------------------
{
    // The label is turned 50° about the vertical: its left edge is the nearer one. A wall stands across
    // it, parallel to the screen, at the depth of the line that halves the box's area on screen.
    const c = Math.cos(50 * RAD), s = Math.sin(50 * RAD);
    const model = { text: 'B', position: [-1.3, -2, 1.6], size: 8, right: [c, 0, -s], up: [0, 1, 0] };
    const [bl, bb, br, bt] = SHAPES.B.outer;
    const whole = boxPx(camera, model, SHAPES.B.outer);
    const part = (k) => boxPx(camera, model, [bl, bb, bl + (br - bl) * k, bt]);
    let lo = 0, hi = 1;
    for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        if (area(part(mid)) < area(whole) / 2) lo = mid; else hi = mid;
    }
    const cut = (lo + hi) / 2;
    const wallZ = place(frameOf(model, camera), model, [bl + (br - bl) * cut, 0])[2];
    const cutX = part(cut)[1][0];
    const shots = [];
    for (const depthTest of [true, false]) {
        const t = makeTargets(), pass = scenePass(t, `WX4 ${depthTest}`);
        solidQuad(pass, [[-9, -7, wallZ], [9, -7, wallZ], [-9, 7, wallZ], [9, 7, wallZ]], [0, 0, 0.25]);
        const text = new WorldTextSystem(engine, atlas, { maxLabels: 1, maxGlyphs: 2, depthTest });
        text.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
        text.setLabel(0, model);
        frame(text, pass);
        const img = await readRGBA8(t.color);
        if (depthTest) await saveImage('text-world-wx4', img, W, H);
        shots.push({ ink: ink(img), box: bbox(img) });
    }
    const [tested, onTop] = shots;
    check('WX4: a label passing through a wall shows the part in front of it — half its area (±3%), up to the line where they meet',
        Math.abs(tested.ink / onTop.ink - 0.5) <= 0.03 && !!tested.box && Math.abs(tested.box.x1 - cutX) <= 1.5 &&
        Math.abs(tested.box.x0 - bounds(whole).x0) <= 1,
        `visible ${pct(tested.ink / onTop.ink)} (${tested.ink.toFixed(1)} of ${onTop.ink.toFixed(1)} px²); drawn ${fmt(tested.box)}, ` +
        `the box starts at x ${bounds(whole).x0.toFixed(1)} and meets the wall at x ${cutX.toFixed(1)} (${pct(cut)} along it, z ${wallZ.toFixed(3)})`);
    check('WX4: depthTest false draws all of it over the wall (100%: its projected area ±3%)',
        Math.abs(onTop.ink / area(whole) - 1) <= 0.03 && within(onTop.box, bounds(whole)),
        `${onTop.ink.toFixed(1)} px² of ${area(whole).toFixed(1)}; drawn ${fmt(onTop.box)} want ${fmt(bounds(whole))}`);
}

// ---------------------------------------------------------------------------
// WX5 — facing: the camera orbits 60° about the labels
// ---------------------------------------------------------------------------
{
    const billboard = { text: 'B', position: [0, 1.2, 0], size: 3, facing: 'camera' };
    const sign = { text: 'B', position: [0, -2.7, 0], size: 3 };                     // in the XY plane, read from +z
    const shots = [];
    for (const deg of [0, 60]) {
        look([10 * Math.sin(deg * RAD), 0, 10 * Math.cos(deg * RAD)]);
        const t = makeTargets(), pass = scenePass(t, `WX5 ${deg}`);
        const text = new WorldTextSystem(engine, atlas, { maxLabels: 2, maxGlyphs: 4 });
        text.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
        text.setLabel(0, billboard);
        text.setLabel(1, sign);
        frame(text, pass);
        const img = await readRGBA8(t.color);
        await saveImage(`text-world-wx5-${deg}`, img, W, H);
        // The billboard is in the frame's upper half and the sign in its lower half, from both places.
        const qb = boxPx(camera, billboard, SHAPES.B.outer), qs = boxPx(camera, sign, SHAPES.B.outer);
        const rowOf = (q) => Math.floor((bounds(q).y0 + bounds(q).y1) / 2);
        shots.push({
            deg,
            billboard: { got: bbox(img, 128, 0, 0, W, H / 2), want: bounds(qb), width: ink(img, { x0: 0, x1: W, y0: rowOf(qb), y1: rowOf(qb) + 1 }) },
            sign: { got: bbox(img, 128, 0, H / 2, W, H), want: bounds(qs), width: ink(img, { x0: 0, x1: W, y0: rowOf(qs), y1: rowOf(qs) + 1 }) },
        });
    }
    look(EYE);                                       // the camera is shared: back where the other tests expect it
    const [front, side] = shots;
    check('WX5: a camera-facing label keeps its width when the camera orbits 60° (±2%), and is where its camera-aligned corners project (±1 px)',
        Math.abs(side.billboard.width / front.billboard.width - 1) <= 0.02 &&
        within(front.billboard.got, front.billboard.want) && within(side.billboard.got, side.billboard.want),
        `width ${front.billboard.width.toFixed(2)} px from the front, ${side.billboard.width.toFixed(2)} px from 60°; ` +
        `at 60° drawn ${fmt(side.billboard.got)} want ${fmt(side.billboard.want)}`);
    check('WX5: a plane label seen from 60° is foreshortened to what its corners project to (±1 px) — about half',
        within(front.sign.got, front.sign.want) && within(side.sign.got, side.sign.want) &&
        side.sign.width / front.sign.width > 0.4 && side.sign.width / front.sign.width < 0.7,
        `from the front ${fmt(front.sign.got)} want ${fmt(front.sign.want)}; from 60° ${fmt(side.sign.got)} want ${fmt(side.sign.want)}; ` +
        `width ${front.sign.width.toFixed(2)} → ${side.sign.width.toFixed(2)} px (${pct(side.sign.width / front.sign.width)}; cos 60° is 50%)`);
}

{
    // The camera option: the cull and the draw both use another camera's uniform. The engine's own
    // camera stays in front; this one looks from 60° round to the right.
    const other = new Camera(60, W / H, 0.1, 200);
    const eye = [10 * Math.sin(60 * RAD), 0, 10 * Math.cos(60 * RAD)];
    other.updateView(eye, [0, 0, 0]);
    const uniform = device.createBuffer({ size: other.bufferData.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(uniform, 0, other.bufferData);
    const t = makeTargets(), pass = scenePass(t, 'WX5 camera');
    const text = new WorldTextSystem(engine, atlas, { maxLabels: 2, maxGlyphs: 2, camera: uniform });
    const batch = text.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
    const sign = { text: 'B', position: [0, -2.7, 0], size: 3 };
    // Two units in front of the second camera, which puts it outside the engine camera's view: only a
    // cull that projects with the camera it was given keeps it.
    const close = { text: 'B', position: [eye[0] - 2 * Math.sin(60 * RAD), 0, eye[2] - 2 * Math.cos(60 * RAD)], size: 0.5, facing: 'camera' };
    text.setLabel(0, sign);
    text.setLabel(1, close);
    frame(text, pass);
    const [, kept] = await readArgs(batch);
    const img = await readRGBA8(t.color);
    const upper = bbox(img, 128, 0, 0, W, H / 2), lower = bbox(img, 128, 0, H / 2, W, H);
    const wantUpper = bounds(boxPx(other, close, SHAPES.B.outer)), wantLower = bounds(boxPx(other, sign, SHAPES.B.outer));
    const fromEngine = project(camera, close.position);
    check('WX5: the camera option — the cull and the draw both use the camera they are given, not the engine\'s',
        kept === 2 && within(upper, wantUpper) && within(lower, wantLower) && (fromEngine.x < 0 || fromEngine.x > W),
        `kept ${kept} of 2; the one close to that camera drawn ${fmt(upper)} want ${fmt(wantUpper)} (the engine's camera would put it at x ` +
        `${fromEngine.x.toFixed(0)}, outside the frame); the sign ${fmt(lower)} want ${fmt(wantLower)}`);
}

// ---------------------------------------------------------------------------
// WX6 — lift prints text on a surface
// ---------------------------------------------------------------------------
{
    // A sign leaning away from the camera, and text in the sign's own plane.
    const model = { text: 'B', position: [-1, -1, 0], size: 4, right: [0.8, 0, -0.6], up: [0, 0.8, 0.6] };
    const F = frameOf(model, camera);
    const on = (a, b) => [0, 1, 2].map(k => F.anchor[k] + F.right[k] * a + F.up[k] * b);
    const surface = [on(-1, -1), on(3, -1), on(-1, 3), on(3, 3)];                    // a unit wider than the glyph all round
    const draw = async (lift, withSurface, save) => {
        const t = makeTargets(), pass = scenePass(t, `WX6 ${lift} ${withSurface}`);
        if (withSurface) solidQuad(pass, surface, [0, 0, 0.25]);
        const text = new WorldTextSystem(engine, atlas, { maxLabels: 1, maxGlyphs: 2 });
        text.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
        text.setLabel(0, { ...model, lift });
        frame(text, pass);
        const img = await readRGBA8(t.color);
        if (save) await saveImage(save, img, W, H);
        return ink(img);
    };
    // The sign is about 10 units from the camera, whose depth runs from 0.1 to 200.
    const alone = await draw(0.005, false);
    const lifted = await draw(0.005, true, 'text-world-wx6'), sunk = await draw(-0.005, true);
    const flush = await draw(0, true), barely = await draw(0.001, true);
    check('WX6: lift 0.005 prints a label on a surface in its own plane (≥ 99% of its coverage); lift −0.005 puts it behind (none)',
        lifted >= alone * 0.99 && sunk <= alone * 0.01 && alone > 1000,
        `alone ${alone.toFixed(1)} px²; lifted ${pct(lifted / alone)}; sunk ${pct(sunk / alone)}. Reported, not judged: with no lift ` +
        `${pct(flush / alone)} (the two surfaces fight for depth, and each GPU settles it its own way), with lift 0.001 ${pct(barely / alone)}`);
}

// ---------------------------------------------------------------------------
// WX7 — the halo is a width in em, at any distance
// ---------------------------------------------------------------------------
{
    const t = makeTargets(), pass = scenePass(t, 'WX7');
    const text = new WorldTextSystem(engine, atlas, { maxLabels: 3, maxGlyphs: 6 });
    text.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
    const EM = 0.08, red = [1, 0, 0, 1];
    const far = { text: 'B', position: [1, -0.5, 0], size: 2, halo: { color: red, width: EM } };
    const near = { ...far, position: [-3, -0.5, 5] };
    // And one asked for a halo eight times wider than the field reaches (the atlas's range is ±1/8 em).
    const wide = { text: 'B', position: [3.5, 2, 0], size: 2, halo: { color: red, width: 1 } };
    text.setLabel(0, far);
    text.setLabel(1, near);
    text.setLabel(2, wide);
    frame(text, pass);
    const img = await readRGBA8(t.color);
    await saveImage('text-world-wx7', img, W, H);
    // Along the row through the box's middle, from clear of the ring to the box's centre: red less green
    // is the halo alone, and its sum is the ring's width to a fraction of a pixel.
    const ring = (l) => {
        const q = boxPx(camera, l, SHAPES.B.outer), per = pxPerEm(camera, l);
        const y = Math.floor((q[0][1] + q[3][1]) / 2);
        const got = ink(img, { x0: q[0][0] - EM * per - 8, x1: (q[0][0] + q[1][0]) / 2, y0: y, y1: y + 1 }, (i) => (img[i] - img[i + 1]) / 255);
        return { got, want: EM * per, per };
    };
    const rFar = ring(far), rNear = ring(near);
    check('WX7: a halo 0.08 em wide is a ring of 0.08 × the pixels per em, at 10 units and at 5 (each ±1 px)',
        Math.abs(rFar.got - rFar.want) <= 1 && Math.abs(rNear.got - rNear.want) <= 1 && rNear.want > rFar.want * 1.9,
        `at ${rFar.per.toFixed(1)} px per em: ring ${rFar.got.toFixed(2)} px want ${rFar.want.toFixed(2)}; ` +
        `at ${rNear.per.toFixed(1)} px per em: ring ${rNear.got.toFixed(2)} px want ${rNear.want.toFixed(2)}`);
    const corner = inkAt(img, camera, wide, [-0.11, -0.11]), inRing = inkAt(img, camera, wide, [-0.06, 0.25]);
    check('WX7: a halo wider than the atlas\'s field reaches stops at the field\'s edge — the quad\'s corner stays clear',
        corner[0] < 32 && inRing[0] > 200 && inRing[1] < 32,
        `asked for 1 em: the quad's corner is ${corner.slice(0, 3)}, the ring 0.06 em outside the box is ${inRing.slice(0, 3)}`);
}
{
    // The halo lies BEHIND the fill, and both lie over the scene. White text cannot show it: where the
    // two overlap, white already holds all the red a halo could add, so a halo drawn over the fill reads
    // the same (a fault put into the shader on a device passed every check above). A green glyph with a
    // red halo over a blue surface keeps the three layers in three channels: at the glyph's middle the
    // fill over the halo over the surface, in the ring the halo over the surface, beyond the ring the
    // surface alone. Once opaque, and once with both colours half transparent. The lines that do this
    // are shared with the screen labels, so a screen label stands beside each plane label.
    const t = makeTargets(), pass = scenePass(t, 'WX7 layers');
    const SURFACE = [0, 0, 0.25];
    solidQuad(pass, [[-9, -7, -1], [9, -7, -1], [-9, 7, -1], [9, 7, -1]], SURFACE);
    const world = new WorldTextSystem(engine, atlas, { maxLabels: 2, maxGlyphs: 2 });
    world.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
    const screen = new TextSystem(engine, atlas, { maxLabels: 2, maxGlyphs: 2 });
    screen.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
    const EM = 0.08, PX = 60;                        // the halo's width in em; a screen label's em in pixels
    const paints = [{ color: [0, 1, 0, 1], halo: [1, 0, 0, 1] }, { color: [0, 1, 0, 0.5], halo: [1, 0, 0, 0.5] }];
    const cases = [];
    paints.forEach((paint, i) => {
        const sign = { text: 'B', position: [-6 + 3.5 * i, 1.5, 0], size: 3, color: paint.color, halo: { color: paint.halo, width: EM } };
        const pinned = { text: 'B', position: [1.5 + 3 * i, 1.5, 0], sizePx: PX, color: paint.color, halo: { color: paint.halo, width: EM * PX } };
        world.setLabel(i, sign);
        screen.setLabel(i, pinned);
        const a = project(camera, pinned.position);
        const anchor = [Math.floor(a.x + 0.5), Math.floor(a.y + 0.5)];   // a screen label's anchor is snapped to a pixel
        cases.push({ name: 'plane label', paint, at: (c) => emPx(camera, sign, c) });
        cases.push({ name: 'screen label', paint, at: (c) => [anchor[0] + c[0] * PX, anchor[1] - c[1] * PX] });
    });
    world.upload();
    screen.upload();
    engine.render([...world.getComputeStages(), ...screen.getComputeStages(), pass]);
    const img = await readRGBA8(t.color);
    await saveImage('text-world-wx7-layers', img, W, H);

    // The box's middle; 0.04 em outside its left edge, in the ring; 0.11 em outside, past the ring and still in the quad.
    const POINTS = { middle: [0.25, 0.25], ring: [-0.04, 0.25], beyond: [-0.11, 0.25] };
    const stored = (v) => Math.round(v * 255) / 255;                     // a colour is kept in 8 bits a channel (§4)
    // One layer over another: its colour by its alpha, and what that alpha leaves of the layer below.
    const over = (top, below) => [0, 1, 2].map(k => top[k] * stored(top[3]) + below[k] * (1 - stored(top[3])));
    for (const c of cases) {
        const ring = over(c.paint.halo, SURFACE);
        c.want = { middle: over(c.paint.color, ring), ring, beyond: SURFACE };
        c.got = {};
        for (const [where, em] of Object.entries(POINTS)) {
            const [x, y] = c.at(em);
            c.got[where] = px(img, Math.floor(x), Math.floor(y)).slice(0, 3);
        }
        c.right = Object.keys(POINTS).every(where => c.got[where].every((v, k) => Math.abs(v - c.want[where][k] * 255) <= 2));
    }
    const say = (list) => list.map(c => `${c.name}: ` + Object.keys(POINTS)
        .map(where => `${where} ${c.got[where]} want ${c.want[where].map(v => Math.round(v * 255))}`).join(', ')).join('; ');
    const opaque = cases.filter(c => c.paint === paints[0]), half = cases.filter(c => c.paint === paints[1]);
    check('WX7: the halo lies behind the fill — a green glyph is green inside its red halo, over a blue surface (each channel ±2 of 255; a plane label and a screen label)',
        opaque.every(c => c.right), say(opaque));
    check('WX7: half transparent, they are three layers — the fill over the halo over the surface behind (each channel ±2 of 255; a plane label and a screen label)',
        half.every(c => c.right), say(half));
}

// ---------------------------------------------------------------------------
// WX8 — antialiasing: an edge's ramp is about one pixel wide, near and far, and what §7's formula gives
// ---------------------------------------------------------------------------
{
    const t = makeTargets(), pass = scenePass(t, 'WX8');
    const text = new WorldTextSystem(engine, atlas, { maxLabels: 32, maxGlyphs: 32 });
    text.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
    // The text is turned 6° in its plane, so an edge crosses the pixel grid at every offset along its length.
    const turn = { right: [c6, s6, 0], up: [-s6, c6, 0] };
    const unitPx = pxPerEm(camera, { position: [0, 0, 0], size: 1 }) * 10;           // pixels per world unit, one unit away
    const zNear = EYE[2] - unitPx / 100, zFar = EYE[2] - unitPx / 12;                // an em of 100 px, and of 12 px
    const near = [{ text: 'B', position: [-0.4, -0.3, zNear], size: 1, ...turn }];
    const far = [];
    for (let i = 0; i < 24; i++) far.push({ text: 'B', position: [3 + 1.2 * (i % 6), 1.5 + 1.2 * Math.floor(i / 6), zFar], size: 1, ...turn });
    [...near, ...far].forEach((l, i) => text.setLabel(i, l));
    frame(text, pass);
    const img = await readRGBA8(t.color);
    await saveImage('text-world-wx8', img, W, H);
    const measure = (labels, margin) => rampOf(labels.flatMap(l => edgeSamples(img, boxPx(camera, l, SHAPES.B.outer), margin)));
    const mNear = measure(near, 7), mFar = measure(far, 1.5);
    const fNear = rampAt(camera, near[0], [0.25, 0.25]), fFar = rampAt(camera, far[0], [0.25, 0.25]);
    const line = (m, f, l) => `at ${pxPerEm(camera, l).toFixed(1)} px per em: ramp ${m.width.toFixed(3)} px over ${m.n} pixels ` +
        `(the formula gives ${f.upright.toFixed(3)}), coverage ${m.mid.toFixed(3)} where the edge runs`;
    check('WX8: an edge\'s ramp is one pixel wide (±0.5) with the em 100 px high and with it 12 px high',
        Math.abs(mNear.width - 1) <= 0.5 && Math.abs(mFar.width - 1) <= 0.5 && mNear.n >= 20 && mFar.n >= 20,
        `${line(mNear, fNear, near[0])}; ${line(mFar, fFar, far[0])}`);
    check('WX8: and it is the width §7\'s formula gives for text turned 6° in its plane (±0.15 px), the edge where the CPU put it',
        Math.abs(mNear.width - fNear.upright) <= 0.15 && Math.abs(mFar.width - fFar.upright) <= 0.15 &&
        Math.abs(mNear.mid - 0.5) <= 0.1 && Math.abs(mFar.mid - 0.5) <= 0.1,
        `near ${mNear.width.toFixed(3)} against ${fNear.upright.toFixed(3)}, far ${mFar.width.toFixed(3)} against ${fFar.upright.toFixed(3)}`);
}
{
    // Seen at an angle the formula's one number serves two directions: the ramp is narrower across the
    // foreshortened direction and wider along the other. Measured edge by edge against the formula, for
    // text turned 60° in front of the camera and text turned 75° off to its left.
    const t = makeTargets(), pass = scenePass(t, 'WX8 turned');
    const text = new WorldTextSystem(engine, atlas, { maxLabels: 2, maxGlyphs: 4 });
    text.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
    const at = (deg, position, size) => {
        const right = [Math.cos(deg * RAD), 0, -Math.sin(deg * RAD)], up = [0, 1, 0];
        // …and 6° in its own plane, as above, so that no edge runs along the pixel grid.
        return { text: 'B', position, size, right: add(mul(right, c6), mul(up, s6)), up: add(mul(right, -s6), mul(up, c6)) };
    };
    const l60 = at(60, [-1, -2, 0.5], 8), l75 = at(75, [-5, -1.5, 0.5], 6);
    text.setLabel(0, l60);
    text.setLabel(1, l75);
    frame(text, pass);
    const img = await readRGBA8(t.color);
    await saveImage('text-world-wx8-turned', img, W, H);
    // Each edge on its own: the nearer upright edge and the farther one are at different scales.
    const measure = (l) => {
        const samples = edgeSamples(img, boxPx(camera, l, SHAPES.B.outer), 7);
        return EDGES.map((name, e) => ({ name, ...rampOf(samples.filter(s => s.e === e)), formula: rampAlong(camera, l, SHAPES.B.outer, e) }));
    };
    const m60 = measure(l60), m75 = measure(l75);
    const say = (m) => m.map(r => `${r.name} ${r.width.toFixed(3)} px (formula ${r.formula.toFixed(3)}, ${r.n} pixels)`).join(', ');
    const asFormula = (m) => m.every(r => r.n >= 8 && Math.abs(r.width - r.formula) <= 0.15);
    // Reported, not judged: which edges are no longer within half a pixel of one. That is the formula's
    // own limit (one range for both directions of the text), and what the design's Results quote.
    const beyond = (m) => m.filter(r => Math.abs(r.width - 1) > 0.5).map(r => r.name).join(', ') || 'none';
    check('WX8: seen at an angle each edge\'s ramp is what §7\'s formula gives on that edge (±0.15 px) — text turned 60° from the camera',
        asFormula(m60), `${say(m60)}; more than half a pixel from one: ${beyond(m60)}`);
    check('WX8: and turned 75°, seen from the side',
        asFormula(m75), `${say(m75)}; more than half a pixel from one: ${beyond(m75)}`);
}
{
    // Far enough that the field's whole range is under one pixel: the range is held at one pixel, so
    // a glyph keeps its ink. Left to shrink, the middle of a glyph would be three quarters covered
    // and its whole quad a quarter covered.
    const t = makeTargets(), pass = scenePass(t, 'WX8 tiny');
    const text = new WorldTextSystem(engine, atlas, { maxLabels: 1, maxGlyphs: 2 });
    text.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
    const unitPx = pxPerEm(camera, { position: [0, 0, 0], size: 1 }) * 10;
    // An em of 2 px, the box's middle (¼ em from its corner: half a pixel) on the centre of pixel (220, 140).
    const tiny = { text: 'B', position: [10, 4.5, EYE[2] - unitPx / 2], size: 1 };
    text.setLabel(0, tiny);
    frame(text, pass);
    const img = await readRGBA8(t.color);
    const mid = emPx(camera, tiny, [0.25, 0.25]), got = px(img, 220, 140)[0];
    check('WX8: with the em 2 px high the pixel range is held at 1 — the pixel at a glyph\'s middle is fully covered (it would be 75%)',
        got >= 250 && Math.abs(mid[0] - 220.5) < 0.05 && Math.abs(mid[1] - 140.5) < 0.05,
        `pixel (220, 140) is ${got} of 255; the box's middle projects to (${mid[0].toFixed(2)}, ${mid[1].toFixed(2)}), ` +
        `${pxPerEm(camera, tiny).toFixed(2)} px per em, the formula's range ${rampAt(camera, tiny, [0.25, 0.25]).pxRange.toFixed(2)}`);
}

// ---------------------------------------------------------------------------
// WX9 — labels follow positions only the GPU writes
// ---------------------------------------------------------------------------
{
    const t = makeTargets(), pass = scenePass(t, 'WX9');
    // A followed record is five floats here, its position the middle three. The floats beside it are
    // not the system's to read: were one taken for part of a position (the offset dropped, or stride
    // and offset mixed up), 9 would carry the label out of the view. This buffer first held four floats
    // a record with the position first, which could not have shown the offset dropped.
    //
    // What it cannot show, on these hosts, is a label that follows nothing being sent to look a record
    // up. Its index, 0xFFFFFFFF, runs far past the buffer's end, and Direct3D 12 answers such a read
    // with zero (measured under Node/Dawn on both adapters and in Chrome), which leaves the label
    // where it is. A device that clamps the read instead would hand it the buffer's last float, the 9.
    // So the shader's test for "follows nothing" is held in its text: WT5, test/text-world.test.mjs.
    const STRIDE = 5, OFFSET = 1, BESIDE = 9;
    const followed = [[-2, 0, 0], [300, 0, 0], [301, 0, 0]];
    const follow = device.createBuffer({ size: followed.length * STRIDE * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(follow, 0, new Float32Array(followed.flatMap(p => [BESIDE, ...p, BESIDE])));
    const text = new WorldTextSystem(engine, atlas, {
        maxLabels: 4, maxGlyphs: 8, maxDistance: 100, follow: { buffer: follow, strideFloats: STRIDE, positionOffset: OFFSET },
    });
    const batch = text.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
    const rider = { text: 'B', follow: 0, position: [0, 0.5, 0], size: 2 };
    text.setLabel(0, rider);
    // The cull must place a label where the draw does. This one's followed position is far outside the view:
    text.setLabel(1, { text: 'BB', follow: 1, size: 2 });
    // and this one's is too (and beyond maxDistance), but its own offset brings it back in.
    text.setLabel(2, { text: 'B', follow: 2, position: [-300, -2, 0], size: 2 });
    // And one that follows nothing, in a system that has a follow buffer: it stays where it is put.
    const still = { text: 'B', position: [-3, -2, 0], size: 2 };
    text.setLabel(3, still);
    frame(text, pass);
    const [, kept] = await readArgs(batch);
    const first = await readRGBA8(t.color);
    const before = bbox(first, 128, 0, 0, W, H / 2), other = bbox(first, 128, W / 2, H / 2, W, H), put = bbox(first, 128, 0, H / 2, W / 2, H);

    // "Simulation": a compute stage moves followed record 0 by +1.5 in x. No CPU label writes after this.
    const move = engine.createComputeStage({
        name: 'move followed', dispatchCount: [1, 1, 1],
        shaderCode: `@group(0) @binding(0) var<storage, read_write> p: array<f32>;
                     @compute @workgroup_size(1) fn cs_main() { p[${OFFSET}] = p[${OFFSET}] + 1.5; }`,   // record 0's x
    });
    engine.setComputePassBindGroup(move, [{ binding: 0, resource: { buffer: follow } }], 0);
    let labelWrites = 0;
    const realWrite = device.queue.writeBuffer.bind(device.queue);
    device.queue.writeBuffer = (buf, ...rest) => { if (buf === text.labelBuffer || buf === text.glyphBuffer) labelWrites++; return realWrite(buf, ...rest); };
    frame(text, pass, [move]);
    device.queue.writeBuffer = realWrite;
    const after = bbox(await readRGBA8(t.color), 128, 0, 0, W, H / 2);
    const wantBefore = bounds(boxPx(camera, { ...rider, position: [-2, 0.5, 0] }, SHAPES.B.outer));
    const wantAfter = bounds(boxPx(camera, { ...rider, position: [-0.5, 0.5, 0] }, SHAPES.B.outer));
    const wantOther = bounds(boxPx(camera, { text: 'B', position: [1, -2, 0], size: 2 }, SHAPES.B.outer));
    const wantPut = bounds(boxPx(camera, still, SHAPES.B.outer));
    check('WX9: a label follows a position the GPU moved, its own position an offset, with zero CPU writes to label data',
        within(before, wantBefore) && within(after, wantAfter) && within(other, wantOther) && labelWrites === 0,
        `before ${fmt(before)} want ${fmt(wantBefore)}; after the GPU moved it ${fmt(after)} want ${fmt(wantAfter)}; ` +
        `the offset one ${fmt(other)} want ${fmt(wantOther)}; label/glyph buffer writes: ${labelWrites}`);
    check('WX9: the cull places a following label where the draw does, and a label that follows nothing stays where it is put',
        kept === 3 && within(put, wantPut),
        `kept ${kept} glyphs of 5: the two followers in view and the one that follows nothing, not the two whose followed position is ` +
        `300 units away; the one that follows nothing drawn ${fmt(put)} want ${fmt(wantPut)}`);
}

// ---------------------------------------------------------------------------
// WX10 — 200,000 glyphs, one draw call
// ---------------------------------------------------------------------------
{
    const t = makeTargets(), pass = scenePass(t, 'WX10');
    const LABELS = 50000;
    const text = new WorldTextSystem(engine, atlas, { maxLabels: LABELS, maxGlyphs: LABELS * 4 });
    const batch = text.createDrawBatch(pass, { targetFormat: 'rgba8unorm' });
    const models = [];
    const t0 = performance.now();
    for (let i = 0; i < LABELS; i++) {
        // A wall of small labels well inside the view; every tenth is hidden.
        const m = { text: 'AB AB', position: [(i % 250 - 124.5) * 0.3, (Math.floor(i / 250) - 99.5) * 0.25, -50 - (i % 7)], size: 0.1, hidden: i % 10 === 0 };
        text.setLabel(i, m);
        models.push(m);
    }
    const layoutMs = performance.now() - t0;
    let draws = 0;
    const real = device.createCommandEncoder.bind(device);
    device.createCommandEncoder = (d) => {
        const enc = real(d);
        const begin = enc.beginRenderPass.bind(enc);
        enc.beginRenderPass = (pd) => {
            const p = begin(pd);
            for (const fn of ['draw', 'drawIndexed', 'drawIndexedIndirect']) {
                const f = p[fn].bind(p);
                p[fn] = (...a) => { draws++; return f(...a); };
            }
            return p;
        };
        return enc;
    };
    frame(text, pass);
    device.createCommandEncoder = real;
    await device.queue.onSubmittedWorkDone();
    const g0 = performance.now();
    frame(text, pass);
    await device.queue.onSubmittedWorkDone();
    const frameMs = performance.now() - g0;
    const [, gpu] = await readArgs(batch);
    const cpu = cullMirror(camera, EYE, models, text);
    check('WX10: 50,000 labels (200,000 glyphs) draw in exactly one draw call, and the cull keeps the CPU\'s count',
        text.glyphCount === LABELS * 4 && draws === 1 && gpu === cpu.kept.length && cpu.kept.length === LABELS * 4 * 0.9 && cpu.tight === 0,
        `glyphs ${text.glyphCount}, draws ${draws}, kept gpu ${gpu} cpu ${cpu.kept.length} (hidden ${cpu.hidden}); ` +
        `layout ${(layoutMs / 1000).toFixed(2)} s once, frame ${frameMs.toFixed(1)} ms (cull + draw, submit to idle)`);
    text.destroy();
}

// ---------------------------------------------------------------------------
// TG4 (NG-27) — glyph ranges given back: labels rewritten until they have moved and the records have been packed
// draw what a fresh system, given the same final texts, draws (docs/text-glyph-ranges-design.md)
// ---------------------------------------------------------------------------
{
    const rows = 8, M = 72, pose = i => ({ position: [-6, 3.5 - i, 0], size: 0.8 });
    let seed = 7;
    const U = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    const t1 = makeTargets(), p1 = scenePass(t1, 'TG4 rewritten');
    const churn = new WorldTextSystem(engine, atlas, { maxLabels: rows, maxGlyphs: M });
    churn.createDrawBatch(p1, { targetFormat: 'rgba8unorm' });
    const firsts = () => {
        const f = new Array(rows).fill(-1);
        for (let q = 0; q < churn.glyphCount; q++) if (churn.glyphsU32[q * 4 + 1] !== 0xFFFFFFFF && f[churn.glyphsU32[q * 4]] < 0) f[churn.glyphsU32[q * 4]] = q;
        return f;
    };
    const final = new Array(rows).fill(null);
    let moves = 0, packs = 0, refused = 0;
    for (let k = 0; k < 600; k++) {
        // lengths that grow through the run, to 12 glyphs: labels keep outgrowing their ranges
        const i = Math.floor(U() * rows), n = 1 + Math.floor(U() * Math.min(12, 2 + k / 40));
        let s = '';
        for (let q = 0; q < n; q++) s += U() < 0.5 ? 'A' : 'B';
        const before = firsts();
        try { churn.setLabel(i, { text: s, ...pose(i) }); } catch { refused++; continue; }
        final[i] = s;
        const after = firsts();
        if (before[i] >= 0 && after[i] !== before[i]) moves++;
        if (after.some((v, l) => l !== i && before[l] >= 0 && v !== before[l])) packs++;
        if (k % 37 === 0) frame(churn, p1);                   // frames between rewrites: uploads among the packs
    }
    frame(churn, p1);
    const a = await readRGBA8(t1.color);
    await saveImage('text-world-tg4-rewritten', a, W, H);
    churn.destroy();

    const t2 = makeTargets(), p2 = scenePass(t2, 'TG4 fresh');
    const fresh = new WorldTextSystem(engine, atlas, { maxLabels: rows, maxGlyphs: M });
    fresh.createDrawBatch(p2, { targetFormat: 'rgba8unorm' });
    for (let i = 0; i < rows; i++) if (final[i] !== null) fresh.setLabel(i, { text: final[i], ...pose(i) });
    frame(fresh, p2);
    const b = await readRGBA8(t2.color);
    fresh.destroy();

    let differ = 0, worst = 0, inked = 0;
    for (let q = 0; q < a.length; q += 4) {
        const d = Math.max(Math.abs(a[q] - b[q]), Math.abs(a[q + 1] - b[q + 1]), Math.abs(a[q + 2] - b[q + 2]));
        if (d > 1) differ++;
        worst = Math.max(worst, d);
        if (b[q] > 128) inked++;
    }
    check('TG4 (NG-27): labels rewritten until they moved and the records were packed draw what a fresh system draws',
        moves >= 10 && packs >= 3 && inked > 500 && differ === 0,
        `600 rewrites: ${moves} moves, ${packs} packs, ${refused} refused; ${inked} inked pixels; ${differ} pixels differ (most by ${worst})`);

    // A pack whose moved records lie below every other change: the hole they fill was drawn and uploaded a frame
    // before. Every record the pack moved must reach the device
    const draw3 = async (steps) => {
        const tt = makeTargets(), pp = scenePass(tt, 'TG4 pack');
        const s = new WorldTextSystem(engine, atlas, { maxLabels: 3, maxGlyphs: 11 });
        s.createDrawBatch(pp, { targetFormat: 'rgba8unorm' });
        for (const step of steps) { for (const [i, text] of step) s.setLabel(i, { text, ...pose(i) }); frame(s, pp); }
        const img = await readRGBA8(tt.color);
        s.destroy();
        return img;
    };
    const packed = await draw3([[[0, 'AB'], [1, 'ABAB'], [2, 'AB']], [[0, 'ABA']], [[0, 'ABAB']]]);
    const plain = await draw3([[[0, 'ABAB'], [1, 'ABAB'], [2, 'AB']]]);
    let off = 0;
    for (let q = 0; q < packed.length; q += 4) if (Math.max(Math.abs(packed[q] - plain[q]), Math.abs(packed[q + 1] - plain[q + 1]), Math.abs(packed[q + 2] - plain[q + 2])) > 1) off++;
    check('TG4 (NG-27): after a pack below every other change, the device draws every moved label', off === 0, `${off} pixels differ from three labels set once`);
}

await finish('All world text GPU tests passed.');
