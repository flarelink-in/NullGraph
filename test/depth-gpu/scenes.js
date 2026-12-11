// RZ2–RZ5 of the reversed depth's GPU suite (docs/reversed-depth-design.md §10), run by ./run.js after RZ1.
//
// Each builds one scene twice, on a standard engine and on one made with { reversedDepth: true } (its camera too),
// and compares what the two drew. The modules choose their compares, far planes and formats from the pass; nothing
// here names a compare, so a module that forgot the convention draws a different picture, or nothing.
//
//   RZ2 (P3, P5)  terrain, world text, the debug grid, the sky and the stars, 3 km from the origin: the two pictures
//                 equal within 2/255 on 99.9% of pixels; and each layer drawn on both engines
//   RZ3 (P5)      the post chain's depth readers (SSAO, Outline, Bokeh) over a chain's scene pass, and the aerial
//                 perspective's apply over a scene of its own: at the origin the same equality, and without the
//                 readers the same picture bit for bit; 2.5 km out, where the standard depth's own error is AX-35's,
//                 the reversed engine held to the standard's picture at the origin
//   RZ4 (§7.6)    picking two overlapping cubes, at the origin and 2.5 km out: the nearer on both engines; at the
//                 origin where the ray meets it (1e-3 of its distance) at depths that are each other's complement,
//                 and 2.5 km out the reversed engine's hit within 1e-4 of its distance (the standard's is logged)
//   RZ5 (P6)      the shadow suite's scene, its receivers drawn into a depth of the engine's convention: the cascades'
//                 depths bit for bit, and the pictures equal

import { NullGraph, Camera, CAMERA_WGSL } from '../../dist/index.js';
import { columnBounds, makeTile, surfaceHit, TerrainSurface } from '../../dist/terrain.js';
import { selectTiles, TerrainDraw, terrainRanges } from '../../dist/terrain-draw.js';
import { FontAtlas, WorldTextSystem } from '../../dist/text.js';
import { groundGrid } from '../../dist/debug-ui.js';
import { EnvironmentSystem, GradientSky, StarField, AerialPerspective } from '../../dist/environment.js';
import { PostChain, SSAO, Outline, Bokeh, Tonemap } from '../../dist/post.js';
import { VisibilitySystem, InstanceBuffer } from '../../dist/visibility.js';
import { MegabufferBuilder, Primitives, StandardLayout } from '../../dist/geometry.js';
import { Picker } from '../../dist/picking.js';
import { LightSystem } from '../../dist/lights.js';
import { ShadowSystem } from '../../dist/shadows.js';
import { LambertMaterial } from '../../dist/materials.js';
import { mat4 } from 'gl-matrix';
import { readTextureRGBA8 } from '../gpu/readback.mjs';
import { syntheticFont } from '../gpu/synthetic-font.mjs';

const WAYS = [false, true];
const way = (reversed) => (reversed ? 'reversed' : 'standard');

/** An engine of one convention, its picture format rgba8unorm. */
async function engineOf(reversed, width, height, env) {
    const engine = new NullGraph();
    const init = await engine.init(null, { width, height, format: 'rgba8unorm', reversedDepth: reversed });
    if (!init.success) { env.fatal(init.error); throw new Error(init.error); }
    return engine;
}

/** A colour target and a depth target of the engine's convention, and the attachments of a pass that clears them. */
function targets(engine, width, height, { colorFormat = 'rgba8unorm', samplable = false } = {}) {
    const device = engine.device, reversed = engine.reversedDepth;
    const color = device.createTexture({ size: [width, height], format: colorFormat,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC | GPUTextureUsage.TEXTURE_BINDING });
    // The engine's format: depth32float when reversed, 1.3.5's depth24plus when not.
    const depthFormat = engine.depthFormat;
    const depth = device.createTexture({ size: [width, height], format: depthFormat,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | (samplable ? GPUTextureUsage.TEXTURE_BINDING : 0) });
    const colorView = color.createView(), depthView = depth.createView();
    return {
        color, depth, colorView, depthView, depthFormat,
        /** A scene pass's config: it clears both, to the far plane, and says the depth's convention. */
        scene: (name, clearValue = { r: 0, g: 0, b: 0, a: 1 }) => ({
            name, isMainScreenPass: false,
            colorAttachments: [{ view: colorView, clearValue, loadOp: 'clear', storeOp: 'store' }],
            depthStencilAttachment: { view: depthView, depthClearValue: reversed ? 0 : 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
            ...(reversed ? { reversedDepth: true, depthFormat } : {}),
        }),
        destroy() { color.destroy(); depth.destroy(); },
    };
}

/** Of two RGBA8 pictures, the share of pixels where a channel differs by more than `tolerance` (/255). */
function differing(a, b, tolerance = 2) {
    let off = 0;
    for (let p = 0; p < a.length; p += 4) {
        if (Math.abs(a[p] - b[p]) > tolerance || Math.abs(a[p + 1] - b[p + 1]) > tolerance || Math.abs(a[p + 2] - b[p + 2]) > tolerance) off++;
    }
    return off / (a.length / 4);
}
const pct = (share) => `${(100 * share).toFixed(3)}%`;

/**
 * Save both pictures and their difference (red: the difference × 32; green: over 2/255), when NG_GPU_ARTIFACTS is
 * set; and say how the differing pixels are spread.
 */
async function saveDiff(env, name, a, b, width, height) {
    await env.saveImage(`${name}-standard`, a, width, height);
    await env.saveImage(`${name}-reversed`, b, width, height);
    const d = new Uint8Array(a.length);
    const histogram = new Uint32Array(9);
    for (let p = 0; p < a.length; p += 4) {
        const m = Math.max(Math.abs(a[p] - b[p]), Math.abs(a[p + 1] - b[p + 1]), Math.abs(a[p + 2] - b[p + 2]));
        d[p] = Math.min(255, m * 32); d[p + 1] = m > 2 ? 255 : 0; d[p + 3] = 255;
        histogram[Math.min(8, Math.ceil(Math.log2(m + 1)))]++;
    }
    await env.saveImage(`${name}-diff`, d, width, height);
    env.log(`        ${name}: pixels by difference, 0 | 1 | 2-3 | 4-7 | 8-15 | 16-31 | 32-63 | 64-127 | 128+: ${[...histogram].join(' | ')}`);
}

/** Draw `pass` with only `keep` of its batches, then put them back. */
function only(pass, keep) {
    const saved = pass.batches.slice();
    pass.batches.length = 0;
    pass.batches.push(...saved.filter(b => keep.includes(b)));
    return () => { pass.batches.length = 0; pass.batches.push(...saved); };
}

// ---------------------------------------------------------------------------
// Boxes with normals, for RZ3: the position, the normal, and the position from the set's centre `o` (made in f64, so
// the same numbers wherever the set is), 9 floats a vertex, a non-indexed triangle list.
// ---------------------------------------------------------------------------

function boxVertices(out, [cx, cy, cz], [hx, hy, hz], o) {
    const faces = [
        [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, -1]],
        [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [0, 0, -1], [1, 0, 0]],
        [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
    ];
    const h = [hx, hy, hz];
    for (const [n, u, v] of faces) {
        const c = (su, sv) => [0, 1, 2].map(k => [cx, cy, cz][k] + h[k] * (n[k] + su * u[k] + sv * v[k]));
        for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) {
            const p = c(su, sv);
            out.push(...p, ...n, ...p.map((x, k) => x - o[k]));
        }
    }
}

const BOX_SHADER = /* wgsl */ `
${CAMERA_WGSL}
@group(0) @binding(0) var<uniform> camera: Camera;
struct O { @builtin(position) p: vec4f, @location(0) n: vec3f, @location(1) l: vec3f };
@vertex fn vs_main(@location(0) pos: vec3f, @location(1) nrm: vec3f, @location(2) local: vec3f) -> O {
    var o: O;
    o.p = camera.viewProj * vec4f(pos, 1.0);
    o.n = nrm;
    o.l = local;
    return o;
}
@fragment fn fs_main(i: O) -> @location(0) vec4f {
    let lit = 0.3 + 0.7 * max(dot(normalize(i.n), normalize(vec3f(0.4, 0.8, 0.3))), 0.0);
    // A checker of 2 m squares, box-filtered over the pixel: a square smaller than a pixel fades to the mean, so a
    // shift far below a pixel changes a pixel by far below a step. From the local position: shaded from the world one,
    // the far ground 2.5 km out came out a few 255ths off on one GPU, which interpolates large values more coarsely.
    let uv = i.l.xz * 0.5;
    let fw = max(abs(dpdx(uv)), abs(dpdy(uv))) + vec2f(0.001);
    let t = 2.0 * (abs(fract((uv - 0.5 * fw) * 0.5) - 0.5) - abs(fract((uv + 0.5 * fw) * 0.5) - 0.5)) / fw;
    let k = 0.5 - 0.5 * t.x * t.y;
    let base = mix(vec3f(0.80, 0.74, 0.66), vec3f(0.52, 0.60, 0.68), k);
    return vec4f(base * lit, 1.0);
}`;
const BOX_LAYOUT = [{ arrayStride: 36, attributes: [
    { shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'float32x3' },
    { shaderLocation: 2, offset: 24, format: 'float32x3' },
] }];

/**
 * RZ3's set: boxes 8 to 70 m from the eye, around `o`, on a ground of strips from 2 to 900 m ahead of the eye, each
 * wide enough to fill the view. Every vertex is in front of the near plane and nearer than the far one: clipping
 * against those two planes is the one step of drawing that differs between the conventions (z is tested against
 * 0 and w, which swap), and a ground that crossed them was interpolated a little differently on each engine.
 * x, y and w are the same on both, and so is every value interpolated from them.
 */
function boxScene(o, eye) {
    const v = [];
    const at = (ahead, side) => [eye[0] + side * (ahead * 0.9 + 5), o[1], eye[2] - ahead];
    const edges = [2, 4, 8, 16, 32, 64, 128, 256, 512, 900];
    for (let k = 0; k + 1 < edges.length; k++) {
        const a = at(edges[k], -1), b = at(edges[k], 1), c = at(edges[k + 1], 1), d = at(edges[k + 1], -1);
        for (const p of [a, b, c, a, c, d]) v.push(...p, 0, 1, 0, ...p.map((x, k) => x - o[k]));
    }
    const boxes = [[0, 1, 0, 1, 1, 1], [-3, 0.75, -4, 0.75, 0.75, 0.75], [2.5, 1.5, -7, 1, 1.5, 1], [-1, 0.5, 3, 0.5, 0.5, 0.5],
        [6, 2, -16, 2, 2, 2], [-8, 3, -30, 3, 3, 2], [3, 4, -55, 4, 4, 4], [-2, 0.25, -1.5, 0.6, 0.25, 0.6]];
    // 5 cm off the ground. Resting on it, each box's base meets the ground at equal depth, and which wins the pixels
    // along that line is rounding's choice, made differently in each convention. The gap puts about a hundredth of the
    // distance between them along the ray, where the standard depth's error here (RZ4) is 1.4e-3 of it.
    for (const [x, y, z, hx, hy, hz] of boxes) boxVertices(v, [o[0] + x, o[1] + y + 0.05, o[2] + z], [hx, hy, hz], o);
    return new Float32Array(v);
}

/** A batch drawing `vertices` (boxScene's) into `pass`, with no compare and no format: the pass's. */
function boxBatch(engine, pass, vertices, targetFormat) {
    const device = engine.device;
    const vbo = device.createBuffer({ size: vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(vbo, 0, vertices);
    const count = vertices.length / 9;
    const ibo = device.createBuffer({ size: count * 4, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(ibo, 0, Uint32Array.from({ length: count }, (_, i) => i));
    const batch = engine.createBatch(pass, {
        label: 'boxes', shaderCode: BOX_SHADER, strideFloats: 4, maxInstances: 1, storage: false,
        // Every face is counter-clockwise from outside. Unculled, a back face meets its front face along the
        // silhouette at equal depth, and rounding picks a different winner in each convention.
        vertexLayouts: BOX_LAYOUT, targetFormat, depthWriteEnabled: true, cullMode: 'back',
    });
    engine.setBatchGeometry(batch, vbo, ibo, count, 'uint32');
    batch.currentInstanceCount = 1;
    return { batch, destroy() { vbo.destroy(); ibo.destroy(); } };
}

// ---------------------------------------------------------------------------
// RZ2: the writers in one scene.
// ---------------------------------------------------------------------------

/** Rolling ground in 4,096 m cells, so the eye can be 3 km from the origin inside one: the terrain guide's recipe. */
const RECIPE = {
    version: 1, cellSize: 4096, finestLevel: 6, tileQuads: 64, base: 20,
    layers: [
        { kind: 'value', lattice: 512, octaves: 3, amplitude: 24, gain: 0.5, salt: 0x51a70001 },
        { kind: 'value', lattice: 64, octaves: 3, amplitude: 2, gain: 0.5, salt: 0x51a70002 },
    ],
    materials: [
        { slope: [0.9, 1], slopeBlend: 0.05, height: [-1000, 1000], heightBlend: 0 },
        { slope: [0, 0.92], slopeBlend: 0.05, height: [-1000, 1000], heightBlend: 0 },
    ],
};
const SEED = 0x2545f491;
const CELL = { x: 0n, y: 0n, z: 0n };
const NIGHT_SKY = { zenith: [0.02, 0.03, 0.07], horizon: [0.12, 0.12, 0.16], ground: [0.05, 0.04, 0.03], sunDir: [-0.4, -1.0, -0.35], sunIntensity: 0 };

/** The tiles the eye's cover needs, each leaf with its ancestors: made once, set into both engines' draws. */
function coverTiles(eye) {
    const source = () => [], L = RECIPE.cellSize, K = RECIPE.finestLevel;
    const bounds = new Map();
    const boundsOf = (c) => {
        const k = `${c.x},${c.z}`;
        if (!bounds.has(k)) bounds.set(k, columnBounds(RECIPE, source, c));
        return bounds.get(k);
    };
    const keys = new Map();
    for (const t of selectTiles({ cellSize: L, finestLevel: K, ranges: terrainRanges(K), radius: 1 }, { cell: CELL, x: eye[0], y: eye[1], z: eye[2] }, () => true, boundsOf)) {
        for (let k = t.level; k >= 0; k--) {
            const key = { column: t.column, level: k, i: t.i >> (t.level - k), j: t.j >> (t.level - k) };
            keys.set(`${key.column.x},${key.column.z},${k},${key.i},${key.j}`, key);
        }
    }
    return [...keys.values()].map(key => makeTile(RECIPE, SEED, source, key));
}

export async function rz2(env) {
    const { log, check } = env;
    const W = 384, H = 256;
    const surface = new TerrainSurface(RECIPE, SEED, () => []);
    const hit = surfaceHit();
    const ground = (x, z) => { surface.support({ cell: CELL, x, y: 400, z }, 0, 800, hit); return hit.y; };
    const eye = [2400, ground(2400, 1800) + 10, 1800];
    const at = [2400, ground(2400, 1745) + 1.5, 1745];
    log(`RZ2: the eye ${Math.hypot(...eye).toFixed(0)} m from the origin, ${(eye[1] - ground(2400, 1800)).toFixed(1)} m over the ground`);
    let gridY = -Infinity;
    for (let x = 2380; x <= 2420; x += 2) for (let z = 1760; z <= 1792; z += 2) gridY = Math.max(gridY, ground(x, z));
    gridY += 1;
    const t0 = performance.now();
    const tiles = coverTiles(eye);
    log(`RZ2: ${tiles.length} tiles made in ${((performance.now() - t0) / 1000).toFixed(1)} s`);

    const pictures = {};
    for (const reversed of WAYS) {
        const engine = await engineOf(reversed, W, H, env);
        const device = engine.device;
        const t = targets(engine, W, H);
        const scene = engine.createPass(t.scene(`RZ2 scene ${way(reversed)}`));
        const draw = await TerrainDraw.create(engine, scene, { recipe: RECIPE, atlasTiles: Math.max(256, Math.ceil(tiles.length / 64) * 64) });
        for (const tile of tiles) draw.setTile(tile);
        const grid = groundGrid(engine, scene, { min: [2380, 1760], max: [2420, 1792], height: gridY, minorSpacing: 1, majorSpacing: 5 });
        const atlas = FontAtlas.fromSDF(engine, syntheticFont());
        const text = new WorldTextSystem(engine, atlas, { maxLabels: 3, maxGlyphs: 8 });
        const textBatch = text.createDrawBatch(scene, { targetFormat: 'rgba8unorm' });
        [2392, 2400, 2408].forEach((x, i) => text.setLabel(i, { text: 'AB', position: [x, ground(x, 1765) + 3, 1765], size: 3, facing: 'camera' }));
        const sky = new EnvironmentSystem(engine, { sourceSize: 32 });
        sky.setSky(new GradientSky(NIGHT_SKY));
        const skyTarget = {
            colorAttachments: [{ view: t.colorView, loadOp: 'load', storeOp: 'store' }],
            depthStencilAttachment: { view: t.depthView, depthLoadOp: 'load', depthStoreOp: 'store' },
            size: [W, H], targetFormat: 'rgba8unorm', ...(reversed ? { depthFormat: t.depthFormat } : {}),
        };
        const skyPass = sky.getSkyPass(skyTarget);
        const skyBatch = skyPass.batches[0];
        const stars = new StarField(engine, { twinkle: 0, intensity: 0.8, radiusPx: 2 });
        const starBatch = stars.attach(sky, skyTarget);
        const camera = new Camera(60, W / H, 0.2, 3000, { reversedDepth: reversed });
        camera.updateView(eye, at);
        engine.updateCamera(camera);
        draw.view(CELL, eye);
        text.upload();
        stars.upload();
        const frame = async (scenes = [draw.batch, grid.batch, textBatch], skies = [skyBatch, starBatch]) => {
            const back = [only(scene, scenes), only(skyPass, skies)];
            engine.render([...text.getComputeStages(), scene, skyPass]);
            back.forEach(b => b());
            return readTextureRGBA8(device, t.color, W, H, 'rgba8unorm');
        };
        const full = await frame();
        const parts = {
            ground: differing(full, await frame([], [skyBatch, starBatch]), 8),
            grid: differing(full, await frame([draw.batch, textBatch]), 8),
            text: differing(full, await frame([draw.batch, grid.batch]), 8),
            sky: differing(full, await frame(undefined, [starBatch]), 2),
            stars: differing(full, await frame(undefined, [skyBatch]), 8),
        };
        pictures[way(reversed)] = full;
        log(`RZ2 ${way(reversed)}: ${draw.stats.drawnTiles} tiles drawn; each layer's share of the picture: ${Object.entries(parts).map(([k, v]) => `${k} ${pct(v)}`).join(', ')}`);
        check(`RZ2: on the ${way(reversed)} engine each layer is drawn (terrain, grid, text, sky, stars)`,
            parts.ground > 0.25 && parts.grid > 0.005 && parts.text > 0.0005 && parts.sky > 0.1 && parts.stars > 0.00005,
            Object.entries(parts).map(([k, v]) => `${k} ${pct(v)}`).join(', '));
        // The stars' batch is the sky pass's, and goes with the engine.
        text.destroy(); sky.destroy(); draw.destroy(); grid.destroy(); t.destroy();
        engine.destroy();
    }
    await saveDiff(env, 'rz2', pictures.standard, pictures.reversed, W, H);
    const off = differing(pictures.standard, pictures.reversed, 2);
    check('RZ2 (P3, P5): terrain, text, grid, sky and stars 3 km out: the reversed picture is the standard\'s, within 2/255 on 99.9% of pixels',
        off <= 0.001, `${pct(off)} of pixels differ by more than 2/255`);
}

// ---------------------------------------------------------------------------
// RZ3: the readers.
// ---------------------------------------------------------------------------

const RZ3_W = 320, RZ3_H = 240;
/** At the origin the standard engine is exact, and is the oracle. 2.5 km out, a multiple of 4 m away: the same checker. */
const RZ3_HOME = [0, 30, 0], RZ3_FAR = [1800, 30, 1700];
const RZ3_SKY = { r: 0.35, g: 0.45, b: 0.6, a: 1 };
const RZ3_FOG = { scattering: [3e-3, 3e-3, 3e-3], absorption: [1e-4, 1e-4, 1e-4], referenceHeight: 0.03, scaleHeight: 1, g: 0.6 };

/** RZ3's camera and set around `o`. */
function rz3Set(o, reversed) {
    const eye = [o[0] + 1.5, o[1] + 5, o[2] + 12], at = [o[0], o[1] + 1, o[2] - 6];
    const camera = new Camera(60, RZ3_W / RZ3_H, 0.1, 1000, { reversedDepth: reversed });
    camera.updateView(eye, at);
    return { camera, vertices: boxScene(o, eye) };
}

/** The set through SSAO, Outline, Bokeh and Tonemap (`full`), and through Tonemap alone, which reads no depth (`plain`). */
async function drawChain(env, reversed, o) {
    const engine = await engineOf(reversed, RZ3_W, RZ3_H, env);
    const { camera, vertices } = rz3Set(o, reversed);
    const chain = new PostChain(engine, { gbuffer: { depth: engine.depthFormat } });
    const scene = engine.createPass({ name: 'RZ3 chain scene', isMainScreenPass: false, ...chain.sceneAttachments({ clearValue: RZ3_SKY }) });
    const boxes = boxBatch(engine, scene, vertices, 'rgba16float');
    engine.updateCamera(camera);
    const frame = async (effects) => {
        chain.setChain(effects);
        chain.upload();
        engine.render([scene, ...chain.getPassSequence()]);
        return readTextureRGBA8(engine.device, engine.screenTexture, RZ3_W, RZ3_H, engine.ctx.format);
    };
    const full = await frame([new SSAO(), new Outline(), new Bokeh(), new Tonemap()]);
    const plain = await frame([new Tonemap()]);
    chain.destroy(); boxes.destroy(); engine.destroy();
    return { full, plain };
}

/** The set fogged by the aerial perspective's apply (`full`), and with the apply disabled, a copy of the scene (`plain`). */
async function drawAerial(env, reversed, o) {
    const engine = await engineOf(reversed, RZ3_W, RZ3_H, env);
    const { camera, vertices } = rz3Set(o, reversed);
    const t = targets(engine, RZ3_W, RZ3_H, { colorFormat: 'rgba16float', samplable: true });
    const scene = engine.createPass(t.scene('RZ3 aerial scene', RZ3_SKY));
    const boxes = boxBatch(engine, scene, vertices, 'rgba16float');
    const out = engine.device.createTexture({ size: [RZ3_W, RZ3_H], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const aerial = new AerialPerspective(engine, { fog: RZ3_FOG, maxDistance: 2000, groundLevel: 0 });
    aerial.setSunDirection([-0.4, -1.0, -0.35]);
    engine.updateCamera(camera);
    const stages = aerial.getStages();
    const apply = aerial.getApplyPass({
        source: t.colorView, depth: t.depthView, size: [RZ3_W, RZ3_H], targetFormat: 'rgba8unorm',
        colorAttachments: [{ view: out.createView(), clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
    });
    const frame = async (enabled) => {
        aerial.setApplyParams({ enabled });
        engine.render([...stages, scene, apply]);
        return readTextureRGBA8(engine.device, out, RZ3_W, RZ3_H, 'rgba8unorm');
    };
    const full = await frame(true);
    const plain = await frame(false);
    aerial.destroy(); boxes.destroy(); out.destroy(); t.destroy(); engine.destroy();
    return { full, plain };
}

export async function rz3(env) {
    const { log, check } = env;
    const within = (share) => share <= 0.001;
    const said = (share) => `${pct(share)} of pixels differ by more than 2/255`;
    for (const [name, readers, draw, change] of [
        ['chain', 'SSAO, Outline and Bokeh', drawChain, 8],
        ['aerial', 'the aerial perspective', drawAerial, 4],
    ]) {
        // At the origin: the standard engine against the reversed one.
        const home = { standard: await draw(env, false, RZ3_HOME), reversed: await draw(env, true, RZ3_HOME) };
        for (const w of ['standard', 'reversed']) {
            const share = differing(home[w].full, home[w].plain, change);
            log(`RZ3 ${name}, ${w}: ${readers} change ${pct(share)} of the picture`);
            check(`RZ3: on the ${w} engine ${readers} change the picture (over 10% of it)`, share > 0.1, pct(share));
        }
        const offPlain = differing(home.standard.plain, home.reversed.plain, 0);
        check(`RZ3 control: without ${readers}, the two engines draw the same picture at the origin, bit for bit`, offPlain === 0,
            `${pct(offPlain)} of pixels differ`);
        await saveDiff(env, `rz3-${name}`, home.standard.full, home.reversed.full, RZ3_W, RZ3_H);
        const off = differing(home.standard.full, home.reversed.full, 2);
        check(`RZ3 (P5): ${readers} at the origin: the reversed picture is the standard's, within 2/255 on 99.9% of pixels`, within(off), said(off));

        // 2.5 km out the standard depth's own error (RZ4: 1.4e-3 of the distance) is AX-35's, not a reader's, so there
        // the reversed engine is held to the standard one at the origin, where that is exact.
        const far = { reversed: await draw(env, true, RZ3_FAR), standard: await draw(env, false, RZ3_FAR) };
        const offFarPlain = differing(home.standard.plain, far.reversed.plain, 2);
        check(`RZ3 control: without ${readers}, the reversed engine 2.5 km out draws the standard's picture at the origin (2/255 on 99.9%)`,
            within(offFarPlain), said(offFarPlain));
        await saveDiff(env, `rz3-${name}-far`, home.standard.full, far.reversed.full, RZ3_W, RZ3_H);
        const offFar = differing(home.standard.full, far.reversed.full, 2);
        check(`RZ3 (P5): ${readers} 2.5 km out on the reversed engine: the standard's picture at the origin, within 2/255 on 99.9% of pixels`,
            within(offFar), said(offFar));
        const drift = differing(home.standard.full, far.standard.full, 2);
        log(`RZ3 ${name} 2.5 km out, against the standard picture at the origin: the standard engine's differs on ${pct(drift)} of pixels, the reversed's on ${pct(offFar)} (by more than 2/255)`);
    }
}

// ---------------------------------------------------------------------------
// RZ4: picking.
// ---------------------------------------------------------------------------

export async function rz4(env) {
    const { log, check } = env;
    const W = 256, H = 256;
    const FRONT = 0, BACK = 1;
    // At the origin both engines must put the hit where the ray meets the cube. 2.5 km out is AX-35's ground: the
    // standard engine's pick drifts there (its depth row rounds in f32), which is logged; the reversed one must not.
    for (const { place, o } of [{ place: 'at the origin', o: [0, 0, 0] }, { place: '2.5 km out', o: [1800, 30, 1700] }]) {
        const eye = [o[0] + 0.3, o[1] + 0.4, o[2] + 10];
        const cubes = [{ centre: o, half: 0.5 }, { centre: [o[0], o[1], o[2] - 3], half: 1.5 }];
        /** Where the ray from the eye through `p` first meets a cube (slab test), in f64, and how far it is. */
        const meet = (p, { centre, half }) => {
            const d = p.map((v, k) => v - eye[k]), len = Math.hypot(...d), u = d.map(v => v / len);
            let t0 = -Infinity, t1 = Infinity;
            for (let k = 0; k < 3; k++) {
                const a = (centre[k] - half - eye[k]) / u[k], b = (centre[k] + half - eye[k]) / u[k];
                t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
            }
            return t0 <= t1 ? { at: eye.map((v, k) => v + u[k] * t0), dist: t0 } : null;
        };
        const hits = {};
        for (const reversed of WAYS) {
            const engine = await engineOf(reversed, W, H, env);
            const mega = new MegabufferBuilder(StandardLayout.strideFloats);
            const geo = Primitives.createCube(StandardLayout, 1, 1, 1);
            mega.addMesh('cube', geo.vertices, geo.indices);
            const vis = new VisibilitySystem(engine, { maxInstances: 2 });
            vis.setGeometry(mega);
            const instances = new InstanceBuffer(2), m = mat4.create();
            cubes.forEach(({ centre, half }, i) => {
                mat4.fromTranslation(m, centre);
                mat4.scale(m, m, [half * 2, half * 2, half * 2]);
                instances.write(i, m, [0, 0, 0, half * Math.sqrt(3)], 0);
            });
            vis.setInstances(instances.data, 2);
            vis.upload();
            const camera = new Camera(50, W / H, 0.1, 500, { reversedDepth: reversed });
            camera.updateView(eye, o);
            engine.updateCamera(camera);
            const picker = new Picker(engine, { maxRadius: 2 });
            picker.addInstances(vis, 'cube', 0, { label: 'cubes' });
            // The centre: the front cube, over the back one (±15 px on screen). 25 px up and right: the back one alone
            // (±38 px).
            const centre = await picker.pick(W / 2, H / 2, camera);
            const edge = await picker.pick(W / 2 + 25, H / 2 - 25, camera);
            hits[way(reversed)] = centre;
            check(`RZ4 (§7.6): ${place}, the ${way(reversed)} engine picks the nearer of two overlapping cubes, and the farther where it is alone`,
                centre?.index === FRONT && edge?.index === BACK, `centre ${centre?.index} (want ${FRONT}), off it ${edge?.index} (want ${BACK})`);
            if (centre) {
                const want = meet(centre.position, cubes[FRONT]);
                const err = want ? Math.hypot(...want.at.map((v, k) => v - centre.position[k])) / want.dist : Infinity;
                hits[`${way(reversed)} error`] = err;
                log(`RZ4 ${place}, ${way(reversed)}: depth ${centre.depth.toFixed(7)}, the hit ${err.toExponential(2)} of its distance off the cube`);
                if (reversed || place === 'at the origin') {
                    const limit = reversed ? 1e-4 : 1e-3;
                    check(`RZ4: ${place}, the ${way(reversed)} engine's hit is where the ray meets the front cube (within ${limit} of its distance)`,
                        err <= limit, `${err.toExponential(2)} of its distance off`);
                }
            }
            picker.destroy(); vis.destroy(); engine.destroy();
        }
        const s = hits.standard, r = hits.reversed;
        if (s && r) {
            const dist = Math.hypot(...s.position.map((v, k) => v - eye[k]));
            const apart = Math.hypot(...s.position.map((v, k) => v - r.position[k])) / dist;
            const sum = s.depth + r.depth;
            if (place === 'at the origin') {
                check('RZ4: at the origin the two engines put the hit at the same place (1e-3 of its distance), at depths that sum to 1 (1e-4)',
                    apart <= 1e-3 && Math.abs(sum - 1) <= 1e-4, `${apart.toExponential(2)} of its distance apart; depths sum to ${sum.toFixed(6)}`);
            } else {
                log(`RZ4 ${place}: the standard hit ${hits['standard error'].toExponential(2)} of its distance off, the reversed ${hits['reversed error'].toExponential(2)}: AX-35`);
            }
        }
    }
}

// ---------------------------------------------------------------------------
// RZ5: shadows.
// ---------------------------------------------------------------------------

/** One cascade layer of the shadow map, through a compute pass (a depth24plus texture is not copyable). */
async function readCascade(engine, shadows, layer, resolution) {
    const device = engine.device;
    const out = device.createBuffer({ size: resolution * resolution * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const stage = engine.createComputeStage({
        name: 'RZ5 cascade readback',
        shaderCode: /* wgsl */ `
            @group(0) @binding(0) var srcDepth: texture_depth_2d_array;
            @group(0) @binding(1) var<storage, read_write> outDepth: array<f32>;
            @compute @workgroup_size(8, 8, 1)
            fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
                let dim = textureDimensions(srcDepth).xy;
                if (gid.x >= dim.x || gid.y >= dim.y) { return; }
                outDepth[gid.y * dim.x + gid.x] = textureLoad(srcDepth, vec2<i32>(gid.xy), ${layer}, 0);
            }`,
        dispatchCount: [Math.ceil(resolution / 8), Math.ceil(resolution / 8), 1],
    });
    engine.setComputePassBindGroup(stage, [{ binding: 0, resource: shadows.shadowMapView }, { binding: 1, resource: { buffer: out } }], 0);
    engine.render([stage]);
    engine.removeComputeStage(stage);
    const read = device.createBuffer({ size: resolution * resolution * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = device.createCommandEncoder();
    enc.copyBufferToBuffer(out, 0, read, 0, resolution * resolution * 4);
    device.queue.submit([enc.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const data = new Float32Array(read.getMappedRange().slice(0));
    read.unmap(); out.destroy(); read.destroy();
    return data;
}

export async function rz5(env) {
    const { log, check } = env;
    const N = 256, RES = 1024, CASCADES = 4;
    const result = {};
    for (const reversed of WAYS) {
        const engine = await engineOf(reversed, N, N, env);
        const mega = new MegabufferBuilder(StandardLayout.strideFloats);
        const groundGeo = Primitives.createPlane(StandardLayout, 40, 40);
        {
            const v = groundGeo.vertices, s = StandardLayout.strideFloats;
            for (let i = 0; i < v.length; i += s) {
                const y = v[i + 1], z = v[i + 2]; v[i + 1] = -z; v[i + 2] = y;
                const ny = v[i + 4], nz = v[i + 5]; v[i + 4] = -nz; v[i + 5] = ny;
            }
        }
        // The up face alone: the quad's back face (indices 6 to 11), which the turn above points up. createPlane builds
        // both faces for back-face culling to choose between, and a batch culls none by default: in a pass with a
        // depth the two coplanar faces fight, and where the down face wins the ground is unlit (the suite's scene
        // pass has no depth, so there the face drawn last shows, the up one).
        mega.addMesh('ground', groundGeo.vertices, groundGeo.indices.subarray(6, 12));
        const sphereGeo = Primitives.createSphere(StandardLayout, 1, 24, 16);
        mega.addMesh('sphere', sphereGeo.vertices, sphereGeo.indices);
        const vis = new VisibilitySystem(engine, { maxInstances: 16 });
        vis.setGeometry(mega);
        const shadows = new ShadowSystem(engine, {
            cascades: CASCADES, resolution: RES, shadowDistance: 60, casterExtrusion: 60,
            constantBias: 0.0015, normalOffsetTexels: 1.5, pcfRadius: 1, blendTexels: 4.0, visibility: vis,
        });
        shadows.registerCaster('sphere', 1);
        shadows.registerCaster('ground', 0);
        const instances = new InstanceBuffer(4);
        instances.write(0, mat4.create(), [0, 0, 0, 20], 0);
        const sphereModel = mat4.create(); mat4.translate(sphereModel, sphereModel, [0, 3, 0]);
        instances.write(1, sphereModel, [0, 0, 0, 1], 1);
        vis.setInstances(instances.data, 2);
        const camera = new Camera(75, 1, 0.1, 200, { reversedDepth: reversed });
        camera.updateView([0, 8, 14], [0, 0, 0]);
        engine.updateCamera(camera);
        shadows.setLight([0, -1, 0]);
        shadows.update(camera);
        vis.upload();

        const t = targets(engine, N, N);
        const scene = engine.createPass(t.scene(`RZ5 scene ${way(reversed)}`));
        const lights = new LightSystem(engine, { technique: 'standard', capacity: { point: 0, directional: 1, spot: 0 } });
        const lightData = new Float32Array(16);
        lightData.set([0, 0, 0, 2, 1, 1, 1, 1, 0, -1, 0, 0, 0, 0, 0, 0]);
        lights.setRawData(lightData); lights.upload();
        const lighting = shadows.wrapLighting(lights);
        for (const [mesh, index] of [['ground', 0], ['sphere', 1]]) {
            const batch = vis.createInstanceDrawBatch(scene, mesh, index, { material: { kind: 'lambert', instance: new LambertMaterial(engine), lighting } });
            lights.applyToBatch(batch);
            shadows.applyToBatch(batch);
        }
        engine.render([...vis.getComputeStages(), ...shadows.getComputeStages(), ...shadows.getPasses(), scene]);
        const px = await readTextureRGBA8(engine.device, t.color, N, N, 'rgba8unorm');
        const cascades = [];
        for (let k = 0; k < CASCADES; k++) cascades.push(await readCascade(engine, shadows, k, RES));
        const lum = (x, y) => { const i = (y * N + x) * 4; return 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]; };
        const under = lum(128, 128), beside = lum(180, 150);
        check(`RZ5: on the ${way(reversed)} engine the sphere's shadow is drawn (the suite's T1)`, under < beside * 0.4, `under ${under.toFixed(1)}, beside ${beside.toFixed(1)}`);
        result[way(reversed)] = { px, cascades };
        shadows.destroy(); vis.destroy(); t.destroy(); engine.destroy();
    }
    let worst = 0, written = 0;
    for (let k = 0; k < CASCADES; k++) {
        const a = result.standard.cascades[k], b = result.reversed.cascades[k];
        for (let i = 0; i < a.length; i++) {
            worst = Math.max(worst, Math.abs(a[i] - b[i]));
            if (a[i] < 1) written++;
        }
    }
    log(`RZ5: ${written} cascade texels written by casters; the worst difference ${worst}`);
    check('RZ5 (P6): the cascades\' depths are the same on both engines, bit for bit (the casters drew)', written > 1000 && worst === 0,
        `worst ${worst} over ${CASCADES} layers of ${RES}²; ${written} texels written`);
    await saveDiff(env, 'rz5', result.standard.px, result.reversed.px, N, N);
    const off = differing(result.standard.px, result.reversed.px, 2);
    check('RZ5 (P6): the receivers\' picture on a reversed depth is the standard\'s, within 2/255 on 99.9% of pixels', off <= 0.001,
        `${pct(off)} of pixels differ by more than 2/255`);
}
