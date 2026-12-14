// HS2 (docs/visibility-hiz-design.md, Results): the Hi-Z pyramid's build time on a GPU, H1's exit measurement (§12).
//
// The new build (dist's HiZPyramid: level 0's exact kernel over a power-of-two level 0, then 2 × 2 levels) against
// 1.3.5's (its kernels rebuilt below from their WGSL: level 0 the size of the depth, read at 2 · dst; ⌈log2⌉ + 1 levels).
// 1.3.5's texture is refused at any side that is not a power of two (F2), so it is timed at 2048 × 1152 and 4096 × 2304,
// the nearest 16:9 sizes where it allocates. Each sample is one compute pass of R builds between two timestamps; a row
// is the median of N samples, divided by R, after 3 warm-up passes. Dawn quantizes timestamps to 65.536 µs (2¹⁶ ns) on
// both GPUs here, so a value is a multiple of 65.536 / R µs: that is why a sample holds R builds. The depth is a hash
// written through frag_depth: the work does not depend on it.
//
//   NG_DAWN_FLAGS=adapter=AMD node test/gpu/run-harness.mjs test/spikes/hiz/hs2-build-time.mjs __HIZ_HS2__
//   NG_HS2_N=5 NG_HS2_R=5 …   (a smoke test; the defaults are N = 31, R = 20)
//
// A measurement, not a suite: nothing runs it in CI. Before a run that counts, check free RAM and AC power, and close
// what else draws on the GPU (a browser composites on it): background work lands inside the timestamps.

import { NullGraph } from '../../../dist/index.js';
import { HiZPyramid, hiZMipCount } from '../../../dist/visibility.js';
import { harnessEnv } from '../../gpu/harness-env.mjs';

const { log, check, fatal, finish } = harnessEnv('__HIZ_HS2__');
const env = globalThis.process?.env ?? {};
const N = Number(env.NG_HS2_N ?? 31), R = Number(env.NG_HS2_R ?? 20);

const engine = new NullGraph();
const init = await engine.init(null, { width: 8, height: 8, desiredFeatures: ['timestamp-query'] });
if (!init.success) { fatal(init.error); throw new Error(init.error); }
const device = engine.device;
if (!device.features.has('timestamp-query')) { fatal('timestamp-query is not available on this adapter'); throw new Error('no timestamp-query'); }

/** A depth32float texture of `W`×`H`, filled with a hash through frag_depth. */
function depthTexture(W, H) {
    const texture = device.createTexture({ size: [W, H], format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    const module = device.createShaderModule({ code: /* wgsl */ `
        @vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
            return vec4<f32>(vec2<f32>(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0, 0.5, 1.0);
        }
        @fragment fn fs(@builtin(position) pos: vec4<f32>) -> @builtin(frag_depth) f32 {
            let v = vec2<u32>(pos.xy);
            var h = (v.x * 0x9E3779B1u) ^ (v.y * 0x85EBCA77u);
            h = (h ^ (h >> 15u)) * 0x2C1B3C6Du;
            return f32((h ^ (h >> 13u)) >> 8u) / 16777216.0;
        }` });
    const pipeline = device.createRenderPipeline({
        layout: 'auto', vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint: 'fs', targets: [] },
        depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'always' },
    });
    const enc = device.createCommandEncoder();
    const pass = enc.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view: texture.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } });
    pass.setPipeline(pipeline); pass.draw(3); pass.end();
    device.queue.submit([enc.finish()]);
    return texture;
}

/** 1.3.5's buildHiZMipWGSL, as it was: both variants read their source at 2 · dst, clamped, and store the max of four. */
function oldMipWGSL(fromDepth) {
    const src = fromDepth ? 'srcDepth' : 'srcMip';
    const load = (c) => (fromDepth ? `textureLoad(srcDepth, ${c}, 0)` : `textureLoad(srcMip, ${c}, 0).r`);
    return /* wgsl */ `
${fromDepth ? '@group(0) @binding(0) var srcDepth: texture_depth_2d;' : '@group(0) @binding(0) var srcMip: texture_2d<f32>;'}
@group(0) @binding(1) var dstMip: texture_storage_2d<r32float, write>;

@compute @workgroup_size(8, 8, 1)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
    let dst = gid.xy;
    let dstDim = textureDimensions(dstMip);
    if (dst.x >= dstDim.x || dst.y >= dstDim.y) { return; }
    let s = dst * 2u;
    let srcDim = textureDimensions(${src});
    let c00 = min(s + vec2<u32>(0u, 0u), srcDim - 1u);
    let c10 = min(s + vec2<u32>(1u, 0u), srcDim - 1u);
    let c01 = min(s + vec2<u32>(0u, 1u), srcDim - 1u);
    let c11 = min(s + vec2<u32>(1u, 1u), srcDim - 1u);
    let d0 = ${load('c00')};
    let d1 = ${load('c10')};
    let d2 = ${load('c01')};
    let d3 = ${load('c11')};
    textureStore(dstMip, dst, vec4<f32>(max(max(d0, d1), max(d2, d3)), 0.0, 0.0, 0.0));
}
`;
}

/** 1.3.5's pyramid over a `W`×`H` depth, as dispatches: `{ size, levels, dispatches, destroy }`. */
function oldBuild(depthView, W, H) {
    const levels = Math.ceil(Math.log2(Math.max(W, H))) + 1;
    const texture = device.createTexture({ size: [W, H], format: 'r32float', mipLevelCount: levels, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING });
    const pipes = [true, false].map(fromDepth => device.createComputePipeline({ layout: 'auto', compute: { module: device.createShaderModule({ code: oldMipWGSL(fromDepth) }), entryPoint: 'cs_main' } }));
    const dispatches = [];
    for (let L = 0; L < levels; L++) {
        const w = Math.max(1, Math.floor(W / 2 ** L)), h = Math.max(1, Math.floor(H / 2 ** L)), pipeline = pipes[L === 0 ? 0 : 1];
        const bindGroup = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
            { binding: 0, resource: L === 0 ? depthView : texture.createView({ baseMipLevel: L - 1, mipLevelCount: 1 }) },
            { binding: 1, resource: texture.createView({ baseMipLevel: L, mipLevelCount: 1 }) },
        ] });
        dispatches.push({ pipeline, groups: [[0, bindGroup]], count: [Math.ceil(w / 8), Math.ceil(h / 8), 1] });
    }
    return { size: `${W}×${H}`, levels, dispatches, destroy: () => texture.destroy() };
}

/** The new pyramid, from dist's HiZPyramid, as dispatches. */
function newBuild(depthView, W, H) {
    const pyramid = new HiZPyramid(engine);
    pyramid.configure(depthView, W, H);
    const dispatches = pyramid.getBuildStages().map(s => ({
        pipeline: s.computePipeline, groups: Object.entries(s.customBindGroups).map(([g, b]) => [Number(g), b]), count: s.dispatchCount,
    }));
    return { size: `${pyramid.texture.width}×${pyramid.texture.height}`, levels: hiZMipCount(W, H), dispatches, destroy: () => pyramid.destroy() };
}

/** µs per build of `dispatches`: the median, min and max of N samples of R builds in one timestamped compute pass. */
async function time(dispatches) {
    const queries = device.createQuerySet({ type: 'timestamp', count: 2 });
    const resolved = device.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    const read = device.createBuffer({ size: 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const samples = [];
    for (let s = 0; s < N + 3; s++) {
        const enc = device.createCommandEncoder();
        const pass = enc.beginComputePass({ timestampWrites: { querySet: queries, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } });
        for (let r = 0; r < R; r++) {
            for (const d of dispatches) {
                pass.setPipeline(d.pipeline);
                for (const [g, b] of d.groups) pass.setBindGroup(g, b);
                pass.dispatchWorkgroups(...d.count);
            }
        }
        pass.end();
        enc.resolveQuerySet(queries, 0, 2, resolved, 0);
        enc.copyBufferToBuffer(resolved, 0, read, 0, 16);
        device.queue.submit([enc.finish()]);
        await read.mapAsync(GPUMapMode.READ);
        const t = new BigUint64Array(read.getMappedRange().slice(0));
        read.unmap();
        if (s >= 3) samples.push(Number(t[1] - t[0]) / 1e3 / R);
    }
    queries.destroy(); resolved.destroy(); read.destroy();
    samples.sort((a, b) => a - b);
    return { median: samples[samples.length >> 1], min: samples[0], max: samples[samples.length - 1] };
}

const rows = [];
for (const [kind, W, H] of [['1.3.5', 2048, 1152], ['H1', 1920, 1080], ['H1', 2048, 1152], ['H1', 2560, 1440],
    ['1.3.5', 4096, 2304], ['H1', 3840, 2160]]) {
    device.pushErrorScope('validation');
    const depth = depthTexture(W, H);
    const build = (kind === 'H1' ? newBuild : oldBuild)(depth.createView(), W, H);
    const all = await time(build.dispatches), level0 = await time(build.dispatches.slice(0, 1));
    const error = await device.popErrorScope();
    rows.push({ kind, depth: `${W}×${H}`, pyramid: build.size, levels: build.levels, all, level0, error: error?.message.split('\n')[0] });
    build.destroy(); depth.destroy();
}
const us = (t) => `${t.median.toFixed(1)} (${t.min.toFixed(1)}–${t.max.toFixed(1)})`;
log(`\nHS2 on ${JSON.stringify(device.adapterInfo?.description || device.adapterInfo?.architecture || '')}, N = ${N}, R = ${R}; µs per build, median (min–max):`);
log('| Build | Depth | Pyramid | Levels | Whole build | Level 0 alone |');
log('|---|---|---|---|---|---|');
for (const r of rows) log(`| ${r.kind} | ${r.depth} | ${r.pyramid} | ${r.levels} | ${us(r.all)} | ${us(r.level0)} |${r.error ? ` WebGPU: ${r.error}` : ''}`);
check('HS2: every build ran with no WebGPU error', rows.every(r => !r.error), rows.filter(r => r.error).map(r => `${r.kind} ${r.depth}: ${r.error}`).join('; '));
await finish('HS2 done.');
