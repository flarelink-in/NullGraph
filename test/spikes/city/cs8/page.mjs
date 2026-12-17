// CS8's page (docs/city-deck-design.md §12, Y0.1): the decks at night, drawn by null-graph/city/draw, flown through at
// 1920 × 1080 in Chrome. Bundled by run.mjs. CS9 runs the same page with a depth pre-pass.
//
// The city is the guide's district recipe (recipe.mjs) with towers among the square blocks; DeckWorld (decks.mjs)
// stacks decks on each district a column needs, the first time it needs it. The page does what a game would:
// - the 5 × 5 columns about the camera's cell in one CityDraw, its boxes cast into a ShadowSystem lit by the moon;
// - a night facade: windows lit in the towers, shopfronts in the storey above each deck plane on the bases (parts 128,
//   129), slabs with a road on top, a strip of light along each edge and a lit underside, pillars; fog by depth, thick
//   and warm down in the stack, thin and cold above it;
// - lamps as clustered point lights, through the facade and the ground's material: the lights' WGSL at group 2 beside
//   the facade's own uniform, the nearest `LAMPS` within `REACH` metres chosen each time the eye moves 4 m, placed in
//   the camera cell's frame;
// - the ground, its tiles made over the layout's stamps and streamed into a TerrainDraw, lit as the facade is.
//
// The lights' WGSL needs two changes to compile in a facade, and its binning one to light the screen's sides; the page
// makes them, and reports them (lightsWGSL, `binning`).
//
// Options (run.mjs passes them): binning 'fixed' | 'engine' (the stock kernel, as 1.3.9 ships it); prepass (CS9): the
// boxes drawn depth-only first, their depth copied a hair farther, then drawn in colour against it, so each pixel is
// shaded once.
//
// Two modes:
//   view     a canvas; window.cs8.show(name) draws a named view ('name#count': the lamps reaching each pixel), logging
//            "shown <name>" (run.mjs shots)
//   measure  frame times along each flight: the GPU's by pass, the main thread's, the columns crossed; posts JSON to
//            /result (run.mjs measure)

import { NullGraph, Camera } from 'null-graph';
import { DistrictLayout } from 'null-graph/city';
import { CityDraw, packBoxes } from 'null-graph/city/draw';
import { columnBounds, makeTile, sampleHeight } from 'null-graph/terrain';
import { TerrainDraw, selectTiles, terrainRanges } from 'null-graph/terrain/draw';
import { ShadowSystem } from 'null-graph/shadows';
import { LightSystem } from 'null-graph/lights';
import { GPUProfiler } from 'null-graph/profiler';
import { ground, recipe, choices, decks, SEED } from './recipe.mjs';
import { DeckWorld } from './decks.mjs';

export const W = 1920, H = 1080;
const L = ground.cellSize, K = ground.finestLevel;
/** Toward the moon; the night sky; the ground's draw (5 × 5 columns, 48 m its finest range, as the showcase's). */
const MOON = [0.35, 0.8, -0.3], SKY_NIGHT = [0.02, 0.025, 0.05];
const ATLAS = 256, RADIUS = 2, FINEST = 48;
/** Lamps lit a frame: the nearest LAMPS within REACH metres. Each reaches RANGE metres. */
const LAMPS = 2048, REACH = 600, RANGE = 26, INTENSITY = 40;
/** CS9: how much farther the pre-pass's depth is copied, in depth32float's units near 1 (about 7 ulps). */
const EPS = 4e-7;
const f3 = v => v.map(x => x.toFixed(3)).join(', ');

/**
 * The lights' WGSL, as a facade or a ground material can hold it. The clustered logic reads `camera.zNear` and
 * `camera.zFar`, the names of the materials' own camera struct (and of the reference's); the draws declare the
 * engine's, which names them `near` and `far`. Renamed here (finding L1).
 */
function lightsWGSL(lights) {
    const l = lights.getShaderLayout();
    const logic = l.wgslLogic.replaceAll('camera.zNear', 'camera.near').replaceAll('camera.zFar', 'camera.far');
    return `${l.wgslStructs}\n${logic}`;
}

/** The lamps' sum: through the lights' contract (`stock`: getIncidentLight finds the pixel's cluster again for each
 *  light), or (`once`) the cluster found once and its point lights walked directly, with the same attenuation. */
const LOOPS = {
    stock: /* wgsl */`
fn lampsAt(p: vec3f, n: vec3f) -> vec3f {
    var sum = vec3f(0.0);
    let count = getVisibleLightCount(p);
    for (var i = 0u; i < count; i = i + 1u) {
        let l = getIncidentLight(i, p);
        sum += l.color * l.attenuation * max(dot(n, l.direction), 0.0);
    }
    return sum;
}`,
    once: /* wgsl */`
fn lampsAt(p: vec3f, n: vec3f) -> vec3f {
    var sum = vec3f(0.0);
    let cl = getClusterData(p);
    for (var i = 0u; i < cl.light_count; i = i + 1u) {
        let light = globalLights[lightIndices[cl.start_offset + i]];
        let d = light.pos_type.xyz - p;
        let dist = length(d);
        let fall = clamp(1.0 - pow(dist / light.dir_rad.w, 4.0), 0.0, 1.0);
        sum += light.col_int.xyz * light.col_int.w * (fall * fall / (dist * dist + 1.0)) * max(dot(n, d / dist), 0.0);
    }
    return sum;
}`,
};

/** What the facade and the ground share: the night's uniform, the fog, the light. */
const NIGHT = /* wgsl */`
struct Night { a: vec4f, b: vec4f };
// a: how dark (1 night), the near stack's top (m), lamps on (1), the view (0 the look, 1 the lamps reaching each pixel)
// b: the decks' datum (m), their pitch H (m), a slab's thickness (m), the camera cell's height (m)
@group(2) @binding(3) var<uniform> night: Night;
fn openness(y: f32) -> f32 { return smoothstep(night.a.y - 40.0, night.a.y + 10.0, y); }
fn nightFog(c: vec3f, p: vec3f, y: f32) -> vec3f {
    let eyeY = camera.eye.y + night.b.w;
    let mid = 0.5 * (y + eyeY);                                    // the ray's height, roughly
    let reach = mix(110.0, 1600.0, smoothstep(night.b.x, night.a.y + 20.0, mid));
    let fog = 1.0 - exp(-distance(p, camera.eye) / reach);
    let haze = mix(vec3f(0.12, 0.075, 0.05), vec3f(${f3(SKY_NIGHT)}), openness(mid));
    if (night.a.w > 0.5) { return vec3f(min(f32(getVisibleLightCount(p)) / 60.0, 1.0), 0.08, 0.0) + c * 0.25; }
    return mix(c, haze, fog);
}
fn nightLight(p: vec3f, n: vec3f, y: f32, shade: f32) -> vec3f {
    let moon = vec3f(0.30, 0.36, 0.52) * max(dot(n, normalize(vec3f(${f3(MOON)}))), 0.0) * shade;
    var light = moon + mix(vec3f(0.035, 0.03, 0.03), vec3f(0.06, 0.07, 0.10), openness(y));
    if (night.a.z > 0.5) { light += lampsAt(p, n); }
    return light;
}`;

/** The facade: towers' windows, the bases' shopfronts at each deck, slabs (style 8) and pillars (style 9). */
const FACADE = /* wgsl */`
fn cityFacade(f: CityFacadeIn) -> vec3f {
    let y = f.p.y + night.b.w;
    var c: vec3f;
    var glow = vec3f(0.0);
    if (f.style == 8u) {                                           // a deck's slab
        if (f.face == 1u) {                                        // its road, a dashed line down its long side
            c = vec3f(0.10, 0.10, 0.11) * (0.9 + 0.2 * cityHash(f.seed, 11u, 5u));
            let longX = f.half.x >= f.half.z;
            let across = select(f.local.x, f.local.z, longX);
            let along = select(f.local.z, f.local.x, longX);
            if (abs(across) < 0.12 && fract(along / 6.0) < 0.5) { c = vec3f(0.55, 0.52, 0.40); }
        } else if (f.face == 4u) {                                 // its underside
            c = vec3f(0.30, 0.29, 0.28);
        } else {                                                   // its edge, a strip of light along it
            c = vec3f(0.36, 0.35, 0.33);
            if (abs(f.local.y - f.half.y) < 0.12) {
                glow = mix(vec3f(0.2, 0.75, 0.95), vec3f(1.0, 0.55, 0.2), step(0.5, cityHash(f.seed, 3u, 1u))) * 0.9;
            }
        }
    } else if (f.style == 9u) {                                    // a hall's pillar, a ring of light at head height
        c = vec3f(0.42, 0.40, 0.37);
        if (abs(f.local.y - 3.0) < 0.1) { glow = vec3f(1.0, 0.8, 0.5) * 0.6; }
    } else {
        var walls = array<vec3f, 4>(vec3f(0.50, 0.48, 0.45), vec3f(0.42, 0.24, 0.17), vec3f(0.16, 0.20, 0.26), vec3f(0.66, 0.61, 0.52));
        c = walls[f.style % 4u] * (0.85 + 0.3 * cityHash(f.seed, 7u, 3u));
        let base = f.part >= 128u;
        if (f.face == 1u || f.face == 4u) {
            c = vec3f(0.17, 0.17, 0.18);
        } else {
            let along = select(f.local.x, f.local.z, f.face == 0u || f.face == 3u);
            let bay = u32(i32(floor(along / 3.2)) + 4096);
            let level = u32(floor(f.local.y / f.storey));
            let fs = fract(along / 3.2);
            let fy = fract(f.local.y / f.storey);
            let k = floor((y - night.b.x) / night.b.y);
            let above = y - (night.b.x + k * night.b.y);           // metres above the deck plane under the pixel
            if (base && above > 0.15 && above < f.storey) {        // a shopfront, most of them lit
                c = vec3f(0.06, 0.07, 0.08);
                if (fs > 0.05 && fs < 0.95 && above < f.storey - 0.6) {
                    let s = cityHash(f.seed + f.face * 131u, bay, u32(k + 64.0));
                    if (s < 0.8) {
                        glow = mix(vec3f(1.0, 0.45, 0.25), vec3f(0.35, 0.85, 1.0), cityHash(f.seed, bay, u32(k + 64.0) + 7u)) * (0.6 + 0.8 * s);
                    }
                }
            } else if (fs > 0.16 && fs < 0.84 && fy > 0.28 && fy < 0.86) {
                c = vec3f(0.07, 0.085, 0.11);
                if (cityHash(f.seed + f.face * 131u, bay, level) < select(0.35, 0.55, base) * night.a.x) {
                    glow = mix(vec3f(1.0, 0.74, 0.42), vec3f(0.85, 0.9, 1.0), cityHash(f.seed, bay, level + 99u));
                }
            }
        }
    }
    return nightFog(c * nightLight(f.p, f.n, y, cityShadow(f.p)) + glow, f.p, y);
}`;

const GROUND = /* wgsl */`
fn terrainColor(p: vec3f, n: vec3f, w: vec4f) -> vec3f {
    let y = p.y + night.b.w;
    return nightFog(vec3f(0.13, 0.13, 0.14) * nightLight(p, n, y, terrainShadow(p)), p, y);
}`;

const CAMERA = /* wgsl */`struct Camera { viewProj: mat4x4f, view: mat4x4f, proj: mat4x4f, invViewProj: mat4x4f, invView: mat4x4f,
    invProj: mat4x4f, eye: vec3f, time: f32, near: f32, far: f32, fovRads: f32, aspect: f32, _padEnd: vec4f };`;

/** The night sky: one triangle on the far plane, a faint glow of the city along the horizon. */
const SKY = /* wgsl */`${CAMERA}
@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var<storage, read> ecs: array<f32>;
struct Out { @builtin(position) pos: vec4f, @location(0) ndc: vec2f };
@vertex fn vs_main(@builtin(vertex_index) v: u32) -> Out {
    let xy = vec2f(f32((v << 1u) & 2u), f32(v & 2u)) * 2.0 - 1.0;
    var o: Out;
    o.pos = vec4f(xy, 1.0, 1.0);
    o.ndc = xy;
    return o;
}
@fragment fn fs_main(o: Out) -> @location(0) vec4f {
    let far = camera.invViewProj * vec4f(o.ndc, 1.0, 1.0);
    let d = normalize(far.xyz / far.w - camera.eye);
    let up = max(d.y, 0.0);
    let c = mix(vec3f(0.09, 0.06, 0.07), vec3f(${f3(SKY_NIGHT)}), smoothstep(0.0, 0.35, up)) * (1.0 + 0.0 * ecs[0]);
    return vec4f(c, 1.0);
}`;

/** CS9's copy: the pre-pass's depth, a hair farther, into the depth the colour pass tests against. */
const COPY = /* wgsl */`${CAMERA}
@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var<storage, read> ecs: array<f32>;
@group(1) @binding(0) var pre: texture_depth_2d;
struct Out { @builtin(position) pos: vec4f };
@vertex fn vs_main(@builtin(vertex_index) v: u32) -> Out {
    let xy = vec2f(f32((v << 1u) & 2u), f32(v & 2u)) * 2.0 - 1.0;
    var o: Out;
    o.pos = vec4f(xy, 0.5, 1.0);
    return o;
}
struct Frag { @location(0) c: vec4f, @builtin(frag_depth) d: f32 };
@fragment fn fs_main(o: Out) -> Frag {
    var f: Frag;
    f.c = vec4f(camera.near * 0.0 + ecs[0] * 0.0);
    f.d = min(textureLoad(pre, vec2i(o.pos.xy), 0) + ${EPS.toExponential()}, 1.0);
    return f;
}`;

/** A point in the world (column (0, 0)'s metres): its cell, its place in that cell, and the cell's origin. */
function toCell(p) {
    const cx = Math.floor(p[0] / L), cy = Math.floor(p[1] / L), cz = Math.floor(p[2] / L);
    return { cell: { x: BigInt(cx), y: BigInt(cy), z: BigInt(cz) }, local: [p[0] - cx * L, p[1] - cy * L, p[2] - cz * L], o: [cx * L, cy * L, cz * L] };
}
const tileName = k => `${k.column.x},${k.column.z},${k.level},${k.i},${k.j}`;

/** The lamps of every district made so far, by 64 m square, and the nearest chosen for a frame. */
function lampIndex(world) {
    let all = new Float32Array(0), buckets = new Map(), seen = -1;
    const B = 64;
    function refresh() {
        const ds = [...world.districts.values()].filter(Boolean);
        if (ds.length === seen) return;
        seen = ds.length;
        let n = 0;
        for (const d of ds) n += d.lamps.length;
        all = new Float32Array(n);
        let o = 0;
        for (const d of ds) { all.set(d.lamps, o); o += d.lamps.length; }
        buckets = new Map();
        for (let i = 0; i < n / 4; i++) {
            const k = `${Math.floor(all[4 * i] / B)},${Math.floor(all[4 * i + 2] / B)}`;
            let a = buckets.get(k);
            if (!a) { a = []; buckets.set(k, a); }
            a.push(i);
        }
    }
    const d2s = new Float64Array(1 << 20), ids = new Int32Array(1 << 20), hist = new Int32Array(64);
    /** Writes the nearest lamps to `data`, in the frame whose origin is `o`; returns how many were in reach, and lit. */
    function choose(eye, o, data, used) {
        refresh();
        let m = 0;
        const r2 = REACH * REACH;
        for (let bx = Math.floor((eye[0] - REACH) / B); bx <= Math.floor((eye[0] + REACH) / B); bx++) {
            for (let bz = Math.floor((eye[2] - REACH) / B); bz <= Math.floor((eye[2] + REACH) / B); bz++) {
                const a = buckets.get(`${bx},${bz}`);
                if (!a) continue;
                for (const i of a) {
                    const dx = all[4 * i] - eye[0], dy = all[4 * i + 1] - eye[1], dz = all[4 * i + 2] - eye[2], d2 = dx * dx + dy * dy + dz * dz;
                    if (d2 < r2 && m < d2s.length) { d2s[m] = d2; ids[m] = i; m++; }
                }
            }
        }
        // the nearest LAMPS: a histogram over d² finds the bin the LAMPS-th falls in
        let cut = r2;
        if (m > LAMPS) {
            hist.fill(0);
            for (let k = 0; k < m; k++) hist[Math.min(63, Math.floor((d2s[k] / r2) * 64))]++;
            let acc = 0, b = 0;
            while (b < 64 && acc + hist[b] <= LAMPS) acc += hist[b++];
            cut = (b / 64) * r2;
        }
        let lit = 0;
        for (let k = 0; k < m && lit < LAMPS; k++) {
            if (d2s[k] >= cut && m > LAMPS) continue;
            write(data, lit++, ids[k], o);
        }
        for (let k = 0; k < m && lit < LAMPS && m > LAMPS; k++) if (d2s[k] >= cut) write(data, lit++, ids[k], o);
        for (let k = lit; k < used; k++) { data.fill(0, k * 16, k * 16 + 16); data[k * 16 + 1] = -1e6; data[k * 16 + 3] = 1; }
        return { reach: m, lit };
    }
    function write(data, k, i, o) {
        const t = all[4 * i + 3], at = k * 16;
        const col = t < 0.6 ? [1.0, 0.62, 0.3] : t < 0.85 ? [0.75, 0.85, 1.0] : t < 0.93 ? [0.2, 0.9, 1.0] : [1.0, 0.3, 0.75];
        data[at] = all[4 * i] - o[0]; data[at + 1] = all[4 * i + 1] - o[1]; data[at + 2] = all[4 * i + 2] - o[2]; data[at + 3] = 1;
        data[at + 4] = col[0]; data[at + 5] = col[1]; data[at + 6] = col[2]; data[at + 7] = INTENSITY;
        data[at + 8] = 0; data[at + 9] = -1; data[at + 10] = 0; data[at + 11] = RANGE;
        data[at + 12] = 0; data[at + 13] = 0; data[at + 14] = 0; data[at + 15] = 0;
    }
    return { choose, count: () => all.length / 4 };
}

/** The scene: the decked city, the ground, the shadows, the lamps, the sky, and the flights. */
async function scene(engine, screen, { binning = 'fixed', prepass = false, lamps: lampsOn = true, loop = 'stock' } = {}) {
    const device = engine.device;
    const t0 = performance.now();
    const layout = new DistrictLayout({ recipe, seed: SEED, ground: { recipe: ground, stamps: () => [] }, choices });
    const stamps = column => layout.stamps(column);
    const world = new DeckWorld({ layout, recipe, ground, seed: SEED, decks });
    const town = world.district({ i: 0n, j: 0n });
    if (!town) throw new Error('cs8: the downtown has no decks');
    const camera = new Camera(55, W / H, 0.5, 12000);

    // CS9: the pre-pass, the copy, and the colour pass against the copied depth (a pass that is not the screen's)
    let pass = screen, prePass = null, copyPass = null;
    const fmt = prepass ? { depthFormat: 'depth32float' } : {};
    if (prepass) {
        const tex = (format, usage, label) => device.createTexture({ label, size: [W, H], format, usage });
        const RA = GPUTextureUsage.RENDER_ATTACHMENT, TB = GPUTextureUsage.TEXTURE_BINDING;
        const D1 = tex('depth32float', RA | TB, 'cs9 pre-pass depth'), D2 = tex('depth32float', RA, 'cs9 copied depth');
        const R1 = tex('r8unorm', RA, 'cs9 pre-pass colour'), R2 = tex('r8unorm', RA, 'cs9 copy colour');
        const clear = { r: 0, g: 0, b: 0, a: 0 };
        prePass = engine.createPass({ name: 'cs9 pre-pass', isMainScreenPass: false, size: [W, H], depthFormat: 'depth32float',
            colorAttachments: [{ view: R1.createView(), loadOp: 'clear', storeOp: 'discard', clearValue: clear }],
            depthStencilAttachment: { view: D1.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } });
        copyPass = engine.createPass({ name: 'cs9 copy', isMainScreenPass: false, size: [W, H], depthFormat: 'depth32float',
            colorAttachments: [{ view: R2.createView(), loadOp: 'clear', storeOp: 'discard', clearValue: clear }],
            depthStencilAttachment: { view: D2.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } });
        const copy = engine.createBatch(copyPass, { shaderCode: COPY, strideFloats: 4, maxInstances: 1, vertexCount: 3, depthCompare: 'always',
            depthWriteEnabled: true, cullMode: 'none', targetFormat: 'r8unorm', label: 'cs9 copy' });
        engine.updateBatchData(copy, new Float32Array(4), 1);
        engine.setRenderPassBindGroup(copy, [{ binding: 0, resource: D1.createView() }], 1);
        pass = engine.createPass({ name: 'cs9 colour', isMainScreenPass: false, size: [W, H], depthFormat: 'depth32float',
            colorAttachments: [{ view: engine.ctx.getScreenView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: SKY_NIGHT[0], g: SKY_NIGHT[1], b: SKY_NIGHT[2], a: 1 } }],
            depthStencilAttachment: { view: D2.createView(), depthLoadOp: 'load', depthStoreOp: 'store' } });
    }

    const nightBuf = device.createBuffer({ label: 'cs8 night', size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const lights = new LightSystem(engine, { capacity: { point: LAMPS, directional: 0, spot: 0 }, technique: 'clustered-forward', clusterConfig: { grid: [16, 9, 24], maxLightsPerTile: 100 } });
    if (binning === 'fixed') {
        // the stock kernel's cluster is 1/GRID_Y as wide as it should be, and its middle as far from the screen's (L2)
        const kernel = lights.getComputeShaderWGSL.bind(lights), from = 'let xExtent = yExtent * camera.aspect / f32(GRID_X);';
        lights.getComputeShaderWGSL = () => {
            const s = kernel();
            if (!s.includes(from)) throw new Error('cs8: the binning kernel has changed; its fix no longer applies');
            return s.replace(from, 'let xExtent = yExtent * camera.aspect * f32(GRID_Y) / f32(GRID_X);');
        };
    }
    const binningStage = lights.getComputeStage(camera);
    const lightData = new Float32Array(LAMPS * 16);
    for (let k = 0; k < LAMPS; k++) { lightData[k * 16 + 1] = -1e6; lightData[k * 16 + 3] = 1; }
    if (!LOOPS[loop]) throw new Error(`cs8: no lamps' loop '${loop}'`);
    const lit = `${lightsWGSL(lights)}\n${LOOPS[loop]}`;
    const groupEntries = () => [...lights.getBindGroupEntries(), { binding: 3, resource: { buffer: nightBuf } }];

    const shadows = new ShadowSystem(engine, { cascades: 4, resolution: 2048, shadowDistance: 2400, fadeDistance: 400, casterExtrusion: 1500 });
    shadows.setLight(MOON.map(v => -v));
    const sky = engine.createBatch(pass, { shaderCode: SKY, strideFloats: 4, maxInstances: 1, vertexCount: 3, depthWriteEnabled: false, depthCompare: 'less-equal', cullMode: 'none', label: 'cs8 sky', ...fmt });
    engine.updateBatchData(sky, new Float32Array(4), 1);
    const ranges = terrainRanges(K, FINEST);
    const terrain = await TerrainDraw.create(engine, pass, { recipe: ground, atlasTiles: ATLAS, ranges, radius: RADIUS, shadows, ...fmt,
        material: { wgsl: `${lit}\n${NIGHT}\n${GROUND}`, entries: groupEntries() } });
    const draw = await CityDraw.create(engine, pass, { cellSize: L, storey: recipe.storey, shadows, ...fmt,
        facade: { wgsl: `${lit}\n${NIGHT}\n${FACADE}`, entries: groupEntries() } });
    await draw.casters(shadows);
    const preDraw = prepass ? await CityDraw.create(engine, prePass, { cellSize: L, storey: recipe.storey, targetFormat: 'r8unorm', depthFormat: 'depth32float',
        facade: { wgsl: 'fn cityFacade(f: CityFacadeIn) -> vec3f { return vec3f(0.0); }' } }) : null;
    const setup_ms = performance.now() - t0;

    const boundsOf = new Map();
    const bounds = c => { const k = `${c.x},${c.z}`; let b = boundsOf.get(k); if (!b) { b = columnBounds(ground, stamps, c); boundsOf.set(k, b); } return b; };
    const height = (x, z) => { const cx = Math.floor(x / L), cz = Math.floor(z / L); return sampleHeight(ground, SEED, stamps, { x: BigInt(cx), z: BigInt(cz) }, x - cx * L, z - cz * L); };

    // the flights, in the downtown's frame: u across its avenues, v along them
    const Y = k => town.datum + k * town.H;
    const P = (u, v, y) => { const [x, z] = town.toW(u, v); return [x, y, z]; };
    const G = (u, v, up) => { const [x, z] = town.toW(u, v); return [x, height(x, z) + up, z]; };
    const lineU = n => town.A.find(([m]) => m === n)?.[1];
    const canyons = town.canyons.map(([n, kept]) => ({ n, kept, u: lineU(n) })).filter(c => c.u !== undefined)
        .sort((p, q) => (q.kept > 0) - (p.kept > 0) || Math.abs(p.u) - Math.abs(q.u));
    if (!canyons.length) throw new Error('cs8: the downtown has no canyon');
    const cy = canyons[0], a = cy.u, Ytop = town.Ytop;
    const floor = cy.kept > 0 ? Y(town.kLo + cy.kept - 1) : height(...town.toW(a, 0)) ;
    const vLine = town.B.reduce((p, q) => (Math.abs(q[1] - 40) < Math.abs(p[1] - 40) ? q : p))[1];
    const kDeck = town.kLo + Math.min(2, town.kHi - town.kLo - 1);
    const hall = town.halls.find(h => h.a >= town.kLo) ?? town.halls[0];
    const flights = {
        above: [
            { t: 0, eye: P(a + 600, -700, Ytop + 380), look: P(a, 0, Ytop - 80) },
            { t: 6, eye: P(a + 760, -260, Ytop + 380), look: P(a, 60, Ytop - 80) },
        ],
        descent: [
            { t: 0, eye: P(a + 320, -520, Ytop + 300), look: P(a, -60, Ytop - 60) },
            { t: 8, eye: P(a, -330, Ytop + 70), look: P(a, -80, Ytop - 40) },
            { t: 16, eye: P(a, -220, floor + 30), look: P(a, 40, floor + 12) },
            { t: 24, eye: P(a, -40, floor + 7), look: P(a, 220, floor + 6) },
            { t: 30, eye: P(a, 160, floor + 7), look: P(a, 420, floor + 6) },
        ],
        deck: [
            { t: 0, eye: P(a + 30, vLine, Y(kDeck) + 3.5), look: P(a + 130, vLine, Y(kDeck) + 3) },
            { t: 8, eye: P(a + 260, vLine, Y(kDeck) + 3.5), look: P(a + 360, vLine, Y(kDeck) + 3) },
        ],
        under: [
            { t: 0, eye: G(a + 30, vLine, 2.5), look: G(a + 130, vLine, 6) },
            { t: 8, eye: G(a + 260, vLine, 2.5), look: G(a + 360, vLine, 6) },
        ],
        hall: hall ? [
            { t: 0, eye: P(hall.uc - hall.hu + 6, hall.vc - 0.3 * hall.hv, hall.floorTop + 4), look: P(hall.uc + hall.hu, hall.vc + 0.2 * hall.hv, hall.floorTop + 5) },
            { t: 6, eye: P(hall.uc, hall.vc - 0.1 * hall.hv, hall.floorTop + 4), look: P(hall.uc + hall.hu, hall.vc + 0.3 * hall.hv, hall.floorTop + 6) },
        ] : null,
    };
    const pose = (keys, t) => {
        let k = 0;
        while (k + 2 < keys.length && t > keys[k + 1].t) k++;
        const p = keys[k], q = keys[k + 1], s0 = Math.min(1, Math.max(0, (t - p.t) / (q.t - p.t))), s = s0 * s0 * (3 - 2 * s0);
        const lerp = (x, y) => x.map((v, i) => v + (y[i] - v) * s);
        return { eye: lerp(p.eye, q.eye), look: lerp(p.look, q.look) };
    };
    const views = {
        above: pose(flights.above, 0), canyon: pose(flights.descent, 12), floor: pose(flights.descent, 22),
        deck: pose(flights.deck, 2), under: pose(flights.under, 2), ...(flights.hall ? { hall: pose(flights.hall, 2) } : {}),
    };

    // the columns about the camera: made by the world (its districts once), packed, held by the draw (and the pre-pass's)
    const held = new Map();
    const split = { decks: 0, pack: 0, set: 0, setBoxes: 0, remove: 0 };
    function hold(cell) {
        const wanted = new Map();
        for (let dz = -2n; dz <= 2n; dz++) for (let dx = -2n; dx <= 2n; dx++) wanted.set(`${cell.x + dx},${cell.z + dz}`, { x: cell.x + dx, z: cell.z + dz });
        for (const [name, column] of held) {
            if (wanted.has(name)) continue;
            const r0 = performance.now();
            draw.removeColumn(column); preDraw?.removeColumn(column); held.delete(name);
            split.remove += performance.now() - r0;
        }
        for (const [name, column] of wanted) {
            if (held.has(name)) continue;
            const d0 = performance.now(), { boxes } = world.column(column), d1 = performance.now(), rows = packBoxes(boxes, L), d2 = performance.now();
            draw.setColumn(column, rows); preDraw?.setColumn(column, rows);
            split.decks += d1 - d0; split.pack += d2 - d1; split.set += performance.now() - d2; split.setBoxes += boxes.length;
            held.set(name, column);
        }
        draw.view(cell); preDraw?.view(cell);
    }

    const lamps = lampIndex(world);
    const made = new Map(), resident = new Map();
    let tileMs = 0, lastCell = null, lastLampEye = null, lampsUsed = LAMPS, lampStat = { reach: 0, lit: 0 }, nightView = 0;
    const night = new Float32Array(8);
    /** One frame's main-thread work but the render; `making` the tiles made in it (a game's worker's). */
    function frame(eye, look, n) {
        const f0 = performance.now();
        const v = toCell(eye);
        const leaves = selectTiles({ cellSize: L, finestLevel: K, ranges, radius: RADIUS }, { cell: v.cell, x: v.local[0], y: v.local[1], z: v.local[2] }, () => true, bounds);
        const all = new Map();
        for (const t of leaves) for (let k = t.level; k >= 0; k--) { const key = { column: t.column, level: k, i: t.i >> (t.level - k), j: t.j >> (t.level - k) }; all.set(tileName(key), key); }
        const m0 = performance.now();
        for (const [name, key] of all) if (!made.has(name)) made.set(name, makeTile(ground, SEED, stamps, key));
        const making = performance.now() - m0;
        tileMs += making;
        split.decks = split.pack = split.set = split.setBoxes = split.remove = 0;
        const u0 = performance.now();
        hold(v.cell);
        const update = performance.now() - u0;
        const cellName = `${v.cell.x},${v.cell.y},${v.cell.z}`, crossed = lastCell !== null && cellName !== lastCell;
        lastCell = cellName;
        for (const [name] of all) {
            if (resident.has(name)) { resident.set(name, n); continue; }
            if (resident.size >= ATLAS) {
                let victim = null;
                for (const [m, w] of resident) if (!all.has(m) && (!victim || w < victim[1])) victim = [m, w];
                if (!victim) throw new Error(`cs8: the atlas's ${ATLAS} tiles are all wanted`);
                terrain.removeTile(made.get(victim[0]).key); resident.delete(victim[0]);
            }
            terrain.setTile(made.get(name)); resident.set(name, n);
        }
        // the lamps: chosen again when the eye has moved 4 m, or the cell changed (their frame did)
        const l0 = performance.now();
        if (crossed || !lastLampEye || Math.hypot(eye[0] - lastLampEye[0], eye[1] - lastLampEye[1], eye[2] - lastLampEye[2]) > 4) {
            lampStat = lamps.choose(eye, v.o, lightData, lampsUsed);
            lampsUsed = Math.max(lampStat.lit, 1);
            lights.setRawData(lightData);
            lastLampEye = eye;
        }
        lights.upload();
        const lampMs = performance.now() - l0;
        camera.updateView(v.local, look.map((x, i) => x - v.o[i]));
        engine.updateCamera(camera);
        shadows.update(camera);
        terrain.view(v.cell, v.local, { camera });
        // the stack under the eye: its top, for the fog and the light (the game's choice: the downtown's)
        night.set([1, Ytop, lampsOn ? 1 : 0, nightView, town.datum, town.H, town.t, v.o[1]]);
        device.queue.writeBuffer(nightBuf, 0, night);
        if (prepass) pass.colorAttachments[0].view = engine.ctx.getScreenView();
        return { f0, making, update, crossed, lampMs, split: { ...split }, lamps: lampStat };
    }
    const order = () => [...(preDraw ? preDraw.stages : []), ...draw.stages, binningStage, ...shadows.getPasses(), ...(prepass ? [prePass, copyPass] : []), pass];
    const render = () => engine.render(order());
    const info = { town: town.name, site: town.site.map(x => +x.toFixed(1)), kLo: town.kLo, kHi: town.kHi, Ytop, canyon: { n: cy.n, kept: cy.kept, u: +a.toFixed(1), floor: +floor.toFixed(2) },
        vLine: +vLine.toFixed(1), kDeck, hall: hall ? { a: hall.a, b: hall.b, n: hall.n, l: hall.l } : null, binning, prepass, lamps: lampsOn, loop, setup_ms: Math.round(setup_ms) };
    return { info, frame, render, flights, pose, views, draw, preDraw, binningStage, shadows, terrain, pass, prePass, copyPass, world, lamps,
        setView: x => { nightView = x; }, tiles: () => ({ made: made.size, resident: resident.size, ms: Math.round(tileMs) }) };
}

async function start(canvas, options) {
    const engine = new NullGraph();
    const init = await engine.init(canvas, { width: W, height: H });
    if (!init.success) throw new Error(init.error);
    const errors = [];
    engine.device.addEventListener('uncapturederror', e => errors.push(String(e.error?.message ?? e.error)));
    const screen = engine.createPass({ name: 'cs8', isMainScreenPass: true, clearValue: { r: SKY_NIGHT[0], g: SKY_NIGHT[1], b: SKY_NIGHT[2], a: 1 } });
    const s = await scene(engine, screen, options);
    const info = engine.device.adapterInfo ?? {};
    return { engine, s, errors, adapter: [info.vendor, info.architecture].filter(Boolean).join(' ') };
}

const stat = xs => { const s = xs.slice().sort((a, b) => a - b), q = p => s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0;
    return { frames: s.length, mean: +(s.reduce((a, b) => a + b, 0) / (s.length || 1)).toFixed(3), p50: +q(0.5).toFixed(3), p99: +q(0.99).toFixed(3), max: +(s[s.length - 1] ?? 0).toFixed(3) }; };

/** Frame times along each flight: the GPU's by pass and the main thread's. Each flight is flown once untimed first, so
 *  every tile, district and column it meets is made; then timed, after `warmup` frames at its start. */
export async function measure({ fps = 60, warmup = 60, flight = 'all', ...options } = {}) {
    const { engine, s, errors, adapter } = await start(null, options);
    const profiler = new GPUProfiler(engine.device);
    if (!profiler.supported) throw new Error('cs8: no timestamp-query');
    const names = flight === 'all' ? Object.keys(s.flights).filter(k => s.flights[k]) : flight === 'cs9' ? ['above', 'deck', 'under'] : flight.split(',');
    const t0 = performance.now();
    for (const name of names) {
        const keys = s.flights[name], frames = Math.round(keys[keys.length - 1].t * fps);
        for (let n = 0; n <= frames; n += 6) { const p = s.pose(keys, n / fps); s.frame(p.eye, p.look, n); s.render(); }
        await engine.device.queue.onSubmittedWorkDone();
    }
    const made_ms = Math.round(performance.now() - t0);
    const [cull, scan, scatter] = s.draw.stages, cascades = s.shadows.getPasses();
    profiler.track(cull, 'cull'); profiler.track(scan, 'scan'); profiler.track(scatter, 'scatter');
    profiler.track(s.binningStage, 'lamps');
    cascades.forEach((c, k) => profiler.track(c, `cascade ${k}`));
    if (s.preDraw) {
        const [pc, ps, pt] = s.preDraw.stages;
        profiler.track(pc, 'pre cull'); profiler.track(ps, 'pre scan'); profiler.track(pt, 'pre scatter');
        profiler.track(s.prePass, 'pre-pass'); profiler.track(s.copyPass, 'copy');
    }
    profiler.track(s.pass, 'screen');
    const segments = {}, C = [], crossings = [];
    let n0 = 0;
    for (const name of names) {
        const keys = s.flights[name], frames = Math.round(keys[keys.length - 1].t * fps);
        const G = [], parts = new Map(), lampsLit = [], reach = [];
        for (let n = -warmup; n <= frames; n++) {
            const p = s.pose(keys, Math.max(0, n) / fps);
            const { f0, making, update, crossed, lampMs, split, lamps } = s.frame(p.eye, p.look, n0 + n + 100000);
            profiler.begin();
            s.render();
            const read = new Promise(res => profiler.end(() => {}, t => res(t)));
            const cpu = performance.now() - f0 - making;
            const timings = await read;
            if (n < 0) continue;
            let g = 0;
            for (const x of timings) { g += x.ms ?? 0; if (!parts.has(x.label)) parts.set(x.label, []); parts.get(x.label).push(x.ms ?? 0); }
            G.push(g); C.push(cpu); lampsLit.push(lamps.lit); reach.push(lamps.reach);
            if (crossed) crossings.push({ flight: name, t: +(n / fps).toFixed(2), cpu: +cpu.toFixed(2), update: +update.toFixed(2), lampMs: +lampMs.toFixed(2),
                decks: +split.decks.toFixed(2), pack: +split.pack.toFixed(2), set: +split.set.toFixed(2), setBoxes: split.setBoxes, remove: +split.remove.toFixed(2) });
        }
        n0 += frames + warmup + 1;
        await engine.device.queue.onSubmittedWorkDone();
        const drawn = await s.draw.drawn();
        segments[name] = { gpu: stat(G), parts: Object.fromEntries([...parts].map(([k, xs]) => [k, stat(xs)])), drawn,
            lamps: { lit: stat(lampsLit).p50, reach: stat(reach).p50 }, stats: { ...s.draw.stats } };
    }
    return { cs: 'cs8', adapter, size: [W, H], info: s.info, made_ms, stats: { ...s.draw.stats }, lampsMade: s.lamps.count(), districts: [...s.world.districts.values()].filter(Boolean).length,
        world_ms: { cells: Math.round(s.world.ms.cells), decks: Math.round(s.world.ms.decks) }, tiles: s.tiles(), segments, cpu: stat(C), crossings,
        gpuErrors: errors, userAgent: navigator.userAgent };
}

export async function view(options = {}) {
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    canvas.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh';
    document.body.style.margin = '0';
    document.body.appendChild(canvas);
    const { engine, s, errors, adapter } = await start(canvas, options);
    let n = 0;
    window.cs8 = {
        info: s.info, adapter, errors,
        async show(name) {
            const [base, mode] = name.split('#');
            const v = s.views[base] ?? (() => { const [f, t] = base.split('@'); return s.pose(s.flights[f], Number(t)); })();
            s.setView(mode === 'count' ? 1 : 0);
            let last;
            for (let k = 0; k < 4; k++) { last = s.frame(v.eye, v.look, n++); s.render(); await engine.device.queue.onSubmittedWorkDone(); }
            const st = s.draw.stats, drawn = await s.draw.drawn();
            console.log(`shown ${name}: ${st.columns} columns, ${st.boxes} boxes, drawn ${JSON.stringify(drawn)}; lamps ${last.lamps.lit} of ${last.lamps.reach} in reach; errors ${errors.length}`);
        },
    };
    console.log(`cs8 ready: ${JSON.stringify(s.info)} on ${adapter}`);
}

/**
 * CS8's joins: one deck's slabs alone (a level two above its stack's lowest), their tops and undersides white and
 * their sides black, on magenta, no ground, no sky, no fog, about the site of `district`. Where two slabs meet, a gap
 * shows the next slab's black end face, or the magenta behind; run.mjs counts it. `grow`
 * widens every slab by that many metres at each end when it is packed, as a draw's remedy would in its vertex shader.
 * A district on the axis (1, 0) packs its axis exactly; one on (0.6, 0.8) or (0.8, −0.6) does not (snorm16), a hair
 * long. `direction` puts the downtown (district 0,0) on another axis, added to the recipe's.
 */
/**
 * CS8's joins, a remedy tried: a row's axis word carrying the direction to f32. Bits 0–28 the smaller component's
 * magnitude, a fraction of √½; bit 29 set when x is the larger; bits 30 and 31 the signs of x and z. The larger
 * component is √(1 − s²). run.mjs --precise reads it so in the draw's two shaders.
 */
function preciseAxis(a0, a1) {
    const x = Math.abs(a0), z = Math.abs(a1), M = 536870911;
    const q = Math.min(M, Math.round(Math.min(x, z) / Math.SQRT1_2 * M));
    return ((q | (x > z ? 1 << 29 : 0) | (a0 < 0 ? 1 << 30 : 0) | (a1 < 0 ? 1 << 31 : 0)) >>> 0);
}

export async function cracks({ district = '0,0', grow = 0, direction = null, reversed = false, near = 0.05, snap = false, precise = false } = {}) {
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    canvas.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh';
    document.body.style.margin = '0';
    document.body.appendChild(canvas);
    const engine = new NullGraph();
    const init = await engine.init(canvas, { width: W, height: H, reversedDepth: reversed });
    if (!init.success) throw new Error(init.error);
    const errors = [];
    engine.device.addEventListener('uncapturederror', e => errors.push(String(e.error?.message ?? e.error)));
    const pass = engine.createPass({ name: 'cs8 joins', isMainScreenPass: true, clearValue: { r: 1, g: 0, b: 1, a: 1 } });
    const r = direction ? { ...recipe, directions: [...recipe.directions, direction] } : recipe;
    const chosen = direction ? (key => (key.i === 0n && key.j === 0n ? { built: true, grid: 1, direction: recipe.directions.length } : undefined)) : choices;
    const layout = new DistrictLayout({ recipe: r, seed: SEED, ground: { recipe: ground, stamps: () => [] }, choices: chosen });
    const world = new DeckWorld({ layout, recipe: r, ground, seed: SEED, decks });
    const [di, dj] = district.split(',').map(x => BigInt(x));
    const d = world.district({ i: di, j: dj });
    if (!d) throw new Error(`cs8: district ${district} has no decks`);
    const k = d.kLo + 2, yb = d.datum + k * d.H - d.t;
    // 'snap': each slab placed again with the axis as its row holds it (two snorm16, normalized), so that the district
    // turns as one with the draw's (normalized) axis
    const sn = a => Math.floor(0.5 + 32767 * Math.min(1, Math.max(-1, a)));
    const q = [Math.max(sn(d.axis[0]) / 32767, -1), Math.max(sn(d.axis[1]) / 32767, -1)], ql = Math.hypot(q[0], q[1]);
    const [sx, sz] = d.toW(0, 0), sa = [q[0] / ql, q[1] / ql];
    const placed = (b, cx, cz) => {
        if (!snap) return b;
        const [u, v] = d.toUV(b.x + cx * L, b.z + cz * L);
        return { ...b, x: sx + u * sa[0] - v * sa[1] - cx * L, z: sz + u * sa[1] + v * sa[0] - cz * L };
    };
    // tops and undersides white, sides near black, each tinted by its face (+u black, +v blue, −u red, −v green): through
    // a slit between two slabs shows the next one's end face
    const draw = await CityDraw.create(engine, pass, { cellSize: L, storey: recipe.storey,
        facade: { wgsl: 'fn cityFacade(f: CityFacadeIn) -> vec3f { var side = array<vec3f, 6>(vec3f(0.0), vec3f(1.0), vec3f(0.0, 0.0, 0.16), vec3f(0.16, 0.0, 0.0), vec3f(1.0), vec3f(0.0, 0.16, 0.0)); return side[f.face]; }' } });
    const camera = new Camera(55, W / H, near, 12000, { reversedDepth: reversed });
    const P = (u, v, y) => { const [x, z] = d.toW(u, v); return [x, y, z]; };
    const open = new Set(d.canyons.filter(([, kept]) => k >= d.kLo + kept).map(([n]) => n));
    const a = d.A.filter(([n]) => !open.has(n)).reduce((p, q) => (Math.abs(q[1]) < Math.abs(p[1]) ? q : p))[1];
    const b = d.B.reduce((p, q) => (Math.abs(q[1]) < Math.abs(p[1]) ? q : p))[1];
    const views = {
        up: { eye: P(a + 20, b - 30, yb - 20), look: P(a + 30, b - 10, yb) },
        crossing: { eye: P(a + 3, b + 3, yb - 12), look: P(a + 9, b + 9, yb) },
        'under-u': { eye: P(a, b + 30, yb - 0.6), look: P(a, b + 300, yb - 0.1) },
        'under-v': { eye: P(a + 30, b, yb - 0.6), look: P(a + 300, b, yb - 0.1) },
        'over-u': { eye: P(a, b + 30, yb + d.t + 0.6), look: P(a, b + 300, yb + d.t + 0.1) },
        'over-v': { eye: P(a + 30, b, yb + d.t + 0.6), look: P(a + 300, b, yb + d.t + 0.1) },
    };
    // a seam of each kind on this deck, the nearest the site, looked at from 1.6 m below and above: a pixel there is
    // about 1.5 mm, so a gap of a millimetre or two shows
    for (const kind of ['end', 'tee']) {
        const m = d.seams.filter(x => x.kind === kind && x.k === k).reduce((p, q) => (!p || Math.hypot(q.u, q.v) < Math.hypot(p.u, p.v) ? q : p), null);
        if (!m) continue;
        const across = kind === 'end' ? [-1.2, -0.6] : [0.6, -1.2];
        views[`${kind}-below`] = { eye: P(m.u + across[0], m.v + across[1], yb - 1.0), look: P(m.u, m.v, yb) };
        views[`${kind}-above`] = { eye: P(m.u + across[0], m.v + across[1], yb + d.t + 1.0), look: P(m.u, m.v, yb + d.t) };
    }
    const held = new Map();
    let boxesHeld = 0;
    function frame(eye, look) {
        const v = toCell(eye);
        const wanted = new Map();
        for (let dz = -2n; dz <= 2n; dz++) for (let dx = -2n; dx <= 2n; dx++) wanted.set(`${v.cell.x + dx},${v.cell.z + dz}`, { x: v.cell.x + dx, z: v.cell.z + dz });
        for (const [name, column] of held) if (!wanted.has(name)) { draw.removeColumn(column); held.delete(name); }
        for (const [name, column] of wanted) {
            if (held.has(name)) continue;
            const slabs = world.column(column).boxes.filter(x => x.style === decks.style && Math.abs(x.y - yb) < 1e-6)
                .map(x => placed(x, Number(column.x), Number(column.z)))
                .map(x => (grow ? { ...x, half: [x.half[0] + grow, x.half[1] + grow, x.half[2]] } : x));
            if (precise) {
                const rows = packBoxes(slabs, L), dv = new DataView(rows.rows);
                slabs.forEach((b, i) => dv.setUint32(i * 32 + 24, preciseAxis(b.axis[0], b.axis[1]), true));
                draw.setColumn(column, rows);
            } else draw.setColumn(column, slabs);
            boxesHeld += slabs.length;
            held.set(name, column);
        }
        draw.view(v.cell);
        camera.updateView(v.local, look.map((x, i) => x - v.o[i]));
        engine.updateCamera(camera);
    }
    window.cs8 = {
        errors,
        async show(name) {
            const v = views[name];
            for (let n = 0; n < 3; n++) { frame(v.eye, v.look); engine.render([...draw.stages, pass]); await engine.device.queue.onSubmittedWorkDone(); }
            console.log(`shown ${name}: district ${district} on (${d.axis.map(x => x.toFixed(6)).join(', ')}), deck ${k} at ${yb.toFixed(2)} m, grow ${grow} m, depth ${reversed ? 'reversed' : 'standard'}, near ${near} m${snap ? ', snapped' : ''}${precise ? ', precise axis' : ''}; ${draw.stats.boxes} slabs held; errors ${errors.length}`);
        },
    };
    console.log(`cs8 joins ready: district ${district}, crossing (${a.toFixed(2)}, ${b.toFixed(2)})`);
}
