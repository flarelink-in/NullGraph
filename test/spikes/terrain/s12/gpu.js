// S12, part two: the drawing model of lib/lod.js on a real GPU (WebGPU; Node/Dawn or a page). Flights over S11's ground
// with tiles streaming into a 256-layer height atlas after random delays; each frame the selection (balanced, edges
// flagged) is drawn as one instanced draw of a shared grid over a magenta clear, and every magenta pixel is a hole in
// the ground (the camera looks down far enough that only ground can fill the view). Variants: the full scheme, the
// edge rule off, the edge rule off with skirts, balancing off. Then the frame's GPU time at 1080p.
//
// The vertex stage's function is lod.js's, with one call site: a vertex on a flagged edge only changes which level and
// which indices it is evaluated at, so a coarse tile and its finer neighbour run the same instructions on the same
// numbers for every vertex they share.

import { makeLod, select, bases } from '../lib/lod.js';
import { makeTile, listSource, heightAt } from '../lib/terrain.js';
import { recipe, lineStamps, bounds, SEED } from '../s11/recipes.js';
import { roadX, roadY } from '../lib/portfolio-exact.js';
import { mulberry32, base64 } from '../lib/bits.js';

const g = globalThis;
const now = () => g.performance.now();

const WGSL = `
struct Uniforms {
    viewProj: mat4x4f,
    camY: f32, sK: f32, QK: u32, N: u32,
    K: u32, skirt: f32, pad0: f32, pad1: f32,
    starts: array<vec4f, 2>,
    inv: array<vec4f, 2>,
};
struct Inst { layer: u32, level: u32, i: u32, j: u32, edges: u32, p0: u32, p1: u32, p2: u32, x0: f32, x1: f32, z0: f32, z1: f32 };

@group(0) @binding(0) var<uniform> U: Uniforms;
@group(0) @binding(1) var<storage, read> insts: array<Inst>;
@group(0) @binding(2) var heights: texture_2d_array<f32>;

fn startOf(k: u32) -> f32 { return U.starts[k / 4u][k % 4u]; }
fn invOf(k: u32) -> f32 { return U.inv[k / 4u][k % 4u]; }

// the canonical unmorphed vertex at the drawing tile's own grid indices (a, b), camera-relative
fn canon(t: Inst, a: i32, b: i32) -> vec3f {
    let sh = U.K - t.level;
    let fx = (t.i * U.N + u32(a)) << sh;
    let fz = (t.j * U.N + u32(b)) << sh;
    var x = t.x0 + f32(fx) * U.sK;
    if (fx == U.QK) { x = t.x1; }
    var z = t.z0 + f32(fz) * U.sK;
    if (fz == U.QK) { z = t.z1; }
    let h = textureLoad(heights, vec2i(a + 1, b + 1), i32(t.layer), 0).x;
    return vec3f(x, h - U.camY, z);
}

fn vertexAt(t: Inst, a: i32, b: i32) -> vec3f {
    let N = i32(U.N);
    let e = t.edges;
    let onW = a == 0 && (e & 1u) != 0u;
    let onE = a == N && (e & 2u) != 0u;
    let onS = b == 0 && (e & 4u) != 0u;
    let onN = b == N && (e & 8u) != 0u;
    var aa = a; var bb = b; var stride = 1; var lev = t.level;
    if (t.level > 0u && (onW || onE || onS || onN)) {
        if (onW || onE) { if ((bb & 1) == 1) { bb = bb - 1; } } else { if ((aa & 1) == 1) { aa = aa - 1; } }
        if ((onW || onE) && (onS || onN)) { aa = aa & ~1; bb = bb & ~1; }
        stride = 2; lev = t.level - 1u;
    }
    let sh = t.level - lev;
    let ga = (t.i * U.N + u32(aa)) >> sh;
    let gb = (t.j * U.N + u32(bb)) >> sh;
    let V = canon(t, aa, bb);
    let ox = (ga & 1u) == 1u;
    let oz = (gb & 1u) == 1u;
    if (lev == 0u || (!ox && !oz)) { return V; }
    var A: vec3f; var B: vec3f;
    if (ox && !oz) { A = canon(t, aa - stride, bb); B = canon(t, aa + stride, bb); }
    else if (!ox && oz) { A = canon(t, aa, bb - stride); B = canon(t, aa, bb + stride); }
    else { A = canon(t, aa + stride, bb - stride); B = canon(t, aa - stride, bb + stride); }
    let d = length(V);
    let m = clamp((d - startOf(lev)) * invOf(lev), 0.0, 1.0);
    let T = (A + B) * 0.5;
    return V + (T - V) * m;
}

struct Out { @builtin(position) clip: vec4f, @location(0) p: vec3f };

@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> Out {
    let t = insts[ii];
    let side = U.N + 1u;
    var p: vec3f;
    if (vi < side * side) {
        p = vertexAt(t, i32(vi % side), i32(vi / side));
    } else {
        // a skirt vertex: an edge vertex lowered by the skirt's depth
        let id = vi - side * side;
        let e = id / side;
        let s = i32(id % side);
        let n = i32(U.N);
        var a = s; var b = s;
        if (e == 0u) { a = 0; } else if (e == 1u) { a = n; } else if (e == 2u) { b = 0; } else { b = n; }
        p = vertexAt(t, a, b) - vec3f(0.0, U.skirt, 0.0);
    }
    var o: Out;
    o.clip = U.viewProj * vec4f(p, 1.0);
    o.p = p;
    return o;
}

@fragment fn fs(i: Out) -> @location(0) vec4f {
    let n = normalize(cross(dpdy(i.p), dpdx(i.p)));
    let l = abs(dot(n, normalize(vec3f(-0.5, 0.8, -0.3))));
    return vec4f(vec3f(0.25, 0.45, 0.2) * (0.35 + 0.65 * l), 1.0);
}
`;

function perspective(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, far * nf, -1, 0, 0, far * near * nf, 0];
}
function look(yaw, pitch) {
    const fx = Math.cos(pitch) * Math.sin(yaw), fy = Math.sin(pitch), fz = Math.cos(pitch) * Math.cos(yaw);
    let zx = -fx, zy = -fy, zz = -fz;
    let xx = zz, xy = 0, xz = -zx;
    const xl = Math.hypot(xx, xy, xz); xx /= xl; xy /= xl; xz /= xl;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    return [xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0, 0, 0, 0, 1];
}
function mul(a, b) {
    const o = new Array(16).fill(0);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    return o;
}

export async function runGpu(cfg = {}) {
    const W = cfg.width ?? 960, Hh = cfg.height ?? 540;
    const adapter = await g.navigator.gpu.requestAdapter({ powerPreference: cfg.powerPreference ?? 'high-performance' });
    const hasTs = adapter.features.has('timestamp-query');
    const device = await adapter.requestDevice({ requiredFeatures: hasTs ? ['timestamp-query'] : [] });
    const info = adapter.info ? { vendor: adapter.info.vendor, architecture: adapter.info.architecture, device: adapter.info.device, description: adapter.info.description } : {};
    const errors = [];
    device.addEventListener?.('uncapturederror', e => errors.push(String(e.error?.message ?? e)));

    const N = 64, K = 5, LAYERS = 256;
    const lod = makeLod({ L: 1024, N, K, finestRange: cfg.finestRange ?? 64, morph: 0.3 });
    const R = recipe({ N, K }, { shifted: true, materials: false }), stamps = lineStamps(), src = listSource(R, stamps), hb = bounds(R);

    // --- resources ---------------------------------------------------------------------------------------------
    const module = device.createShaderModule({ code: WGSL });
    const info2 = await module.getCompilationInfo?.();
    if (info2) for (const m of info2.messages) if (m.type === 'error') errors.push(`WGSL: ${m.message} (${m.lineNum}:${m.linePos})`);
    const pipeline = device.createRenderPipeline({
        layout: 'auto',
        vertex: { module, entryPoint: 'vs' },
        fragment: { module, entryPoint: 'fs', targets: [{ format: 'rgba8unorm' }] },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
        depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less-equal' },
    });
    const side = N + 1, gridIdx = new Uint32Array(6 * N * N);
    let q = 0;
    for (let b = 0; b < N; b++) for (let a = 0; a < N; a++) {
        const v00 = b * side + a, v10 = v00 + 1, v01 = v00 + side, v11 = v01 + 1;
        gridIdx.set([v00, v10, v01, v11, v01, v10], q); q += 6;          // §6.3: cut from (a + 1, b) to (a, b + 1)
    }
    const skirtIdx = new Uint32Array(4 * N * 6);
    q = 0;
    for (let e = 0; e < 4; e++) for (let s = 0; s < N; s++) {
        const top = t => (e === 0 ? t * side : e === 1 ? t * side + N : e === 2 ? t : N * side + t);
        const low = t => side * side + e * side + t;
        skirtIdx.set([top(s), top(s + 1), low(s), low(s + 1), low(s), top(s + 1)], q); q += 6;
    }
    const buf = (data, usage) => { const b = device.createBuffer({ size: Math.max(16, data.byteLength), usage: usage | GPUBufferUsage.COPY_DST }); device.queue.writeBuffer(b, 0, data); return b; };
    const gridBuf = buf(gridIdx, GPUBufferUsage.INDEX), skirtBuf = buf(skirtIdx, GPUBufferUsage.INDEX);
    const uniBuf = device.createBuffer({ size: 64 + 32 + 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const instBuf = device.createBuffer({ size: 48 * 1024, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const atlas = device.createTexture({ size: [N + 3, N + 3, LAYERS], format: 'r32float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    const bind = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer: uniBuf } }, { binding: 1, resource: { buffer: instBuf } }, { binding: 2, resource: atlas.createView({ dimension: '2d-array' }) }] });

    // --- the atlas and streaming -------------------------------------------------------------------------------
    const heightsCache = new Map(), layerOf = new Map(), lastUsed = new Map(), freeLayers = [...Array(LAYERS).keys()];
    const pending = new Map();
    let generatedMs = 0, generated = 0, uploads = 0;
    const tkey = (cx, cz, k, i, j) => `${cx},${cz},${k},${i},${j}`;
    function upload(cx, cz, k, i, j, frame) {
        const key = tkey(cx, cz, k, i, j);
        let h = heightsCache.get(key);
        if (!h) {
            const column = { x: BigInt(cx), z: BigInt(cz) }, t0 = now();
            h = makeTile(R, SEED, src(column), { column, level: k, i, j }).heights;
            generatedMs += now() - t0; generated++;
            heightsCache.set(key, h);
        }
        if (!freeLayers.length) {
            // evict the least recently used tile not used this frame or the last
            let victim = null, oldest = Infinity;
            for (const [kk, f] of lastUsed) if (layerOf.has(kk) && f < frame - 1 && f < oldest && !kk.endsWith(',0,0,0')) { oldest = f; victim = kk; }
            if (!victim) return false;
            freeLayers.push(layerOf.get(victim)); layerOf.delete(victim); lastUsed.delete(victim);
        }
        const layer = freeLayers.pop();
        device.queue.writeTexture({ texture: atlas, origin: [0, 0, layer] }, h, { bytesPerRow: (N + 3) * 4, rowsPerImage: N + 3 }, [N + 3, N + 3, 1]);
        layerOf.set(key, layer); lastUsed.set(key, frame); uploads++;
        return true;
    }

    // --- targets -----------------------------------------------------------------------------------------------
    const makeTargets = (w, h) => ({
        color: device.createTexture({ size: [w, h], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC }),
        depth: device.createTexture({ size: [w, h], format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT }),
        w, h,
    });
    const small = makeTargets(W, Hh);
    const readBuf = device.createBuffer({ size: W * Hh * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });

    function writeFrame(cam, yaw, pitch, leaves, skirts, aspect) {
        const u = new ArrayBuffer(64 + 32 + 64), f = new Float32Array(u), i32 = new Uint32Array(u);
        f.set(mul(perspective(Math.PI / 3, aspect, 0.5, 6000), look(yaw, pitch)), 0);
        f[16] = cam.y; f[17] = lod.sK; i32[18] = lod.QK; i32[19] = N; i32[20] = K; f[21] = skirts ? cfg.skirt ?? 4 : 0;
        for (let k = 0; k <= K; k++) { f[24 + k] = lod.starts[k]; f[32 + k] = lod.inv[k]; }
        device.queue.writeBuffer(uniBuf, 0, u);
        const inst = new ArrayBuffer(48 * leaves.length), iu = new Uint32Array(inst), fl = new Float32Array(inst);
        leaves.forEach((v, n) => {
            const b = bases(lod, cam, v.cx, v.cz), o = n * 12;
            iu[o] = layerOf.get(tkey(v.cx, v.cz, v.level, v.i, v.j)); iu[o + 1] = v.level; iu[o + 2] = v.i; iu[o + 3] = v.j;
            iu[o + 4] = (v.edges[0] ? 1 : 0) | (v.edges[1] ? 2 : 0) | (v.edges[2] ? 4 : 0) | (v.edges[3] ? 8 : 0);
            fl[o + 8] = b.x0; fl[o + 9] = b.x1; fl[o + 10] = b.z0; fl[o + 11] = b.z1;
        });
        device.queue.writeBuffer(instBuf, 0, inst);
    }
    function encodeDraw(enc, target, count, skirts, repeat = 1, timestamps = null) {
        const pass = enc.beginRenderPass({
            colorAttachments: [{ view: target.color.createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 1, g: 0, b: 1, a: 1 } }],
            depthStencilAttachment: { view: target.depth.createView(), depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 1 },
            ...(timestamps ? { timestampWrites: timestamps } : {}),
        });
        pass.setPipeline(pipeline); pass.setBindGroup(0, bind);
        for (let r = 0; r < repeat; r++) {
            pass.setIndexBuffer(gridBuf, 'uint32'); pass.drawIndexed(gridIdx.length, count);
            if (skirts) { pass.setIndexBuffer(skirtBuf, 'uint32'); pass.drawIndexed(skirtIdx.length, count); }
        }
        pass.end();
    }
    async function magenta(capture = false) {
        const enc = device.createCommandEncoder();
        enc.copyTextureToBuffer({ texture: small.color }, { buffer: readBuf, bytesPerRow: W * 4 }, [W, Hh]);
        device.queue.submit([enc.finish()]);
        await readBuf.mapAsync(GPUMapMode.READ);
        const px = new Uint8Array(readBuf.getMappedRange());
        // holes: magenta pixels in components that do not reach the top row (that would be sky beyond the ground)
        const mask = new Uint8Array(W * Hh);
        let all = 0;
        for (let k = 0, q = 0; k < px.length; k += 4, q++) if (px[k] === 255 && px[k + 1] === 0 && px[k + 2] === 255) { mask[q] = 1; all++; }
        let n = 0, sky = 0;
        const stack = [];
        for (let q0 = 0; q0 < mask.length; q0++) {
            if (mask[q0] !== 1) continue;
            let size = 0, top = false;
            mask[q0] = 2; stack.push(q0);
            while (stack.length) {
                const q = stack.pop(), x = q % W, y = (q - x) / W;
                size++; if (y === 0) top = true;
                if (x > 0 && mask[q - 1] === 1) { mask[q - 1] = 2; stack.push(q - 1); }
                if (x < W - 1 && mask[q + 1] === 1) { mask[q + 1] = 2; stack.push(q + 1); }
                if (y > 0 && mask[q - W] === 1) { mask[q - W] = 2; stack.push(q - W); }
                if (y < Hh - 1 && mask[q + W] === 1) { mask[q + W] = 2; stack.push(q + W); }
            }
            if (top) sky += size; else n += size;
        }
        const copy = capture ? px.slice() : null;
        readBuf.unmap();
        skyPixels += sky;
        return capture ? { n, px: copy } : n;
    }

    // --- flights -----------------------------------------------------------------------------------------------
    const rnd = mulberry32(cfg.seed ?? 0x512), U = () => rnd() / 4294967296;
    const variants = [
        { name: 'full scheme', opts: {}, skirts: false },
        { name: 'no edge rule', opts: { edgeRule: false }, skirts: false },
        { name: 'no edge rule, skirts', opts: { edgeRule: false }, skirts: true },
        { name: 'no balancing', opts: { balanced: false }, skirts: false },
    ];
    const tally = Object.fromEntries(variants.map(v => [v.name, { frames: 0, framesWithHoles: 0, pixels: 0, worst: 0 }]));
    const t0 = now(), snapshots = {};
    let skyPixels = 0;
    let frame = 0, drawnLeaves = 0, selectMs = 0;
    const flights = cfg.flights ?? 6, framesPerFlight = cfg.frames ?? 120;
    for (let fl = 0; fl < flights; fl++) {
        // even flights over the line, steeply down; odd ones over the hills beside it, low, the view's top 3–15° below the horizon
        const hills = fl % 2 === 1, offside = (U() < 0.5 ? -1 : 1) * (250 + U() * 250);
        let z = 150 - U() * 1800, speed = 20 + U() * 60;
        const h = hills ? 6 + U() * 50 : 12 + U() * 110, pitch = hills ? -(0.58 + U() * 0.2) : -(0.75 + U() * 0.45);
        for (let n = 0; n < framesPerFlight; n++, frame++) {
            z -= speed / 60;
            const x = roadX(z) + (hills ? offside : 0) + Math.sin(fl + n * 0.01) * 30, yaw = Math.PI + Math.sin(n * 0.02 + fl) * 0.6;
            const cx = Math.floor(x / 1024), cz = Math.floor(z / 1024), column = { x: BigInt(cx), z: BigInt(cz) };
            const ground = heightAt(R, SEED, src(column), column, x - cx * 1024, z - cz * 1024);   // keep the camera above the ground
            const cam = { cx, cz, x: x - cx * 1024, y: ground + h, z: z - cz * 1024 };
            // streaming: request what the ideal selection needs; each request arrives after 0–20 frames
            const ideal = select(lod, cam, () => true, { heightBounds: hb });
            for (const v of ideal.values()) {
                for (let k = 0, i = v.i >> v.level, j = v.j >> v.level; k <= v.level; k++, i = v.i >> (v.level - k), j = v.j >> (v.level - k)) {
                    for (const [a, b] of k === 0 ? [[0, 0]] : [[i & ~1, j & ~1], [(i & ~1) + 1, j & ~1], [i & ~1, (j & ~1) + 1], [(i & ~1) + 1, (j & ~1) + 1]]) {
                        const key = tkey(v.cx, v.cz, k, a, b);
                        if (!layerOf.has(key) && !pending.has(key)) pending.set(key, { at: frame + (k === 0 ? 0 : Math.floor(U() * 21)), args: [v.cx, v.cz, k, a, b] });
                    }
                }
            }
            for (const [key, p] of [...pending]) if (p.at <= frame) { if (upload(...p.args, frame)) pending.delete(key); }
            const resident = (ccx, ccz, k, i, j) => layerOf.has(tkey(ccx, ccz, k, i, j));
            for (const v of variants) {
                const s0 = now();
                const leaves = [...select(lod, cam, resident, { heightBounds: hb, ...v.opts }).values()];
                selectMs += now() - s0;
                for (const lf of leaves) lastUsed.set(tkey(lf.cx, lf.cz, lf.level, lf.i, lf.j), frame);
                if (v === variants[0]) drawnLeaves += leaves.length;
                writeFrame(cam, yaw, pitch, leaves, v.skirts, W / Hh);
                const enc = device.createCommandEncoder();
                encodeDraw(enc, small, leaves.length, v.skirts);
                device.queue.submit([enc.finish()]);
                const snap = frame === (cfg.snapshot ?? -1) && (v === variants[0] || v === variants[1]);
                let holes = await magenta(snap);
                if (snap) { snapshots[v.name] = base64(holes.px); holes = holes.n; }
                const t = tally[v.name];
                t.frames++; t.pixels += holes; if (holes) t.framesWithHoles++; t.worst = Math.max(t.worst, holes);
            }
        }
    }
    const crackMs = now() - t0;

    // --- GPU time at 1080p: the full scheme, every tile resident, 8 draws of the frame in one timed pass --------
    let gpuMs = null;
    if (hasTs) {
        const big = makeTargets(1920, 1080), qs = device.createQuerySet({ type: 'timestamp', count: 2 });
        const resolve = device.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
        const rb = device.createBuffer({ size: 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        const samples = [], rounds = cfg.timingRounds ?? 1;
        for (let n = 0; n < 12 * rounds; n++) {
            const warm = n >= 12 * (rounds - 1) || rounds === 1;   // only the last round counts: clocks ramp up under load
            const z = -100 - (n % 12) * 90, x = roadX(z), y = roadY(z) + 40;
            const cx = Math.floor(x / 1024), cz = Math.floor(z / 1024), cam = { cx, cz, x: x - cx * 1024, y, z: z - cz * 1024 };
            const ideal = [...select(lod, cam, () => true, { heightBounds: hb }).values()];
            for (const v of ideal) for (let k = 0; k <= v.level; k++) {
                const s = v.level - k;
                for (const [a, b] of k === 0 ? [[0, 0]] : [[(v.i >> s) & ~1, (v.j >> s) & ~1], [((v.i >> s) & ~1) + 1, (v.j >> s) & ~1], [(v.i >> s) & ~1, ((v.j >> s) & ~1) + 1], [((v.i >> s) & ~1) + 1, ((v.j >> s) & ~1) + 1]]) {
                    if (!layerOf.has(tkey(v.cx, v.cz, k, a, b))) upload(v.cx, v.cz, k, a, b, frame);
                }
                lastUsed.set(tkey(v.cx, v.cz, v.level, v.i, v.j), frame);
            }
            frame += 2;
            const leaves = [...select(lod, cam, (a, b, k, i, j) => layerOf.has(tkey(a, b, k, i, j)), { heightBounds: hb }).values()];
            writeFrame(cam, Math.PI, -0.35, leaves, false, 1920 / 1080);
            const enc = device.createCommandEncoder();
            encodeDraw(enc, big, leaves.length, false, 8, { querySet: qs, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 });
            enc.resolveQuerySet(qs, 0, 2, resolve, 0);
            enc.copyBufferToBuffer(resolve, 0, rb, 0, 16);
            device.queue.submit([enc.finish()]);
            await rb.mapAsync(GPUMapMode.READ);
            const ts = new BigUint64Array(rb.getMappedRange());
            if (warm) samples.push({ leaves: leaves.length, ms: Number(ts[1] - ts[0]) / 1e6 / 8 });
            rb.unmap();
        }
        const ms = samples.map(s => s.ms).sort((a, b) => a - b);
        gpuMs = { median: ms[ms.length >> 1], max: ms[ms.length - 1], leaves: Math.round(samples.reduce((s, x) => s + x.leaves, 0) / samples.length), triangles: Math.round(samples.reduce((s, x) => s + x.leaves, 0) / samples.length) * 2 * N * N };
    }
    await device.queue.onSubmittedWorkDone();
    return { spike: 'S12', adapter: info, timestamps: hasTs, frames: frame, flights, drawnLeavesPerFrame: flights ? Math.round(drawnLeaves / (flights * framesPerFlight)) : 0,
        tilesGenerated: generated, generationMs: Math.round(generatedMs), uploads, selectMsPerCall: flights ? Math.round(selectMs / (flights * framesPerFlight * variants.length) * 1000) / 1000 : 0,
        crackRunMs: Math.round(crackMs), variants: tally, skyPixels, gpuMs, errors, snapshots, size: [W, Hh] };
}
