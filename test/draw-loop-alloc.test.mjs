// DLH5 (P3, docs/draw-loop-design.md §10): the render pass loop, and a bundle's replay, allocate nothing for a batch,
// a frame.
//
// A frame allocates a little whatever it draws (the pass's descriptor, the submit's array). What must not grow is
// the cost of each batch: the walk of a batch's custom groups by `for…in` allocated 152–168 bytes a batch a frame
// (DL0). So the bytes a frame are measured at two pass sizes, and their difference over the batches between them
// is the cost of a batch. Over a device whose encoders allocate nothing, so every byte counted is the engine's.
// Bytes are counted only over windows in which no collection ran, as DL0 counts them. A bundled pass whose batches
// do not change is recorded once and replayed: its frame is Σ's comparison (§6.2) and one executeBundles.
//
//   npm run build:lib && node test/draw-loop-alloc.test.mjs     (it runs itself again with --expose-gc)

import { PerformanceObserver } from 'node:perf_hooks';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (typeof globalThis.gc !== 'function') {
    const flags = ['--expose-gc', '--min-semi-space-size=64', '--max-semi-space-size=64'];
    const run = spawnSync(process.execPath, [...flags, fileURLToPath(import.meta.url)], { stdio: 'inherit' });
    process.exit(run.status ?? 1);
}

const { RenderPipeline, RenderPassNode, RenderBatch } = await import('../dist/index.js');

let failures = 0;
function check(name, ok, detail) {
    if (!ok) failures++;
    console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

// A device whose every call returns what it returned before: nothing it does allocates.
const noop = () => {};
const passEncoder = {
    setPipeline: noop, setBindGroup: noop, setVertexBuffer: noop, setIndexBuffer: noop, setViewport: noop,
    setScissorRect: noop, draw: noop, drawIndexed: noop, drawIndexedIndirect: noop, executeBundles: noop, end: noop,
};
const commandBuffer = {};
const commandEncoder = { beginRenderPass: () => passEncoder, beginComputePass: () => passEncoder, finish: () => commandBuffer };
const bundleEncoder = { ...passEncoder, finish: () => ({}) };
const device = {
    limits: { maxBindGroups: 4 }, createCommandEncoder: () => commandEncoder, createRenderBundleEncoder: () => bundleEncoder,
    queue: { writeBuffer: noop, submit: noop },
};
const view = {};
const ctx = { device, reversedDepth: false, width: 64, height: 64, getScreenView: () => view, depthTexture: { createView: () => view } };
const loop = new RenderPipeline(ctx);

/**
 * A pass of `n` batches shaped as the engine's users fill them: Tessel's (its own group 0, a material's group 1) and
 * Axion's (custom groups 0, 1 and 2, indirect), alternating, each with groups and buffers of its own.
 */
function passOf(n, bundled = false) {
    const pass = new RenderPassNode({
        name: `n ${n}`, isMainScreenPass: false, colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }],
        ...(bundled ? { bundle: { colorFormats: ['rgba8unorm'] } } : {}),
    });
    const shared = { pipeline: {}, group: {} };
    for (let i = 0; i < n; i++) {
        const b = new RenderBatch();
        b.pipeline = shared.pipeline;
        b.bindGroup = {};
        b.vertexBuffer = {}; b.indexBuffer = {}; b.indexCount = 36; b.indexFormat = 'uint32';
        b.currentInstanceCount = 1;
        if (i % 2 === 0) {
            b.customBindGroups[1] = {};
        } else {
            b.isIndirect = true; b.indirectBuffer = {};
            b.customBindGroups[0] = {}; b.customBindGroups[1] = shared.group; b.customBindGroups[2] = {};
        }
        pass.addBatch(b);
    }
    return pass;
}

let collections = 0;
new PerformanceObserver((list) => { collections += list.getEntries().length; }).observe({ entryTypes: ['gc'] });
const settle = () => new Promise((r) => setTimeout(r, 50));
const FRAMES = 20;

/** Bytes a frame drawing `pass`, the median of windows without a collection; null if every try had one. */
async function bytesPerFrame(pass) {
    for (let f = 0; f < 200; f++) loop.render([pass]);
    const got = [];
    for (let attempt = 0; attempt < 12 && got.length < 5; attempt++) {
        globalThis.gc();
        await settle();
        const before = collections, heap0 = process.memoryUsage().heapUsed;
        for (let f = 0; f < FRAMES; f++) loop.render([pass]);
        const heap1 = process.memoryUsage().heapUsed;
        await settle();
        if (collections === before) got.push((heap1 - heap0) / FRAMES);
    }
    return got.length ? got.sort((a, b) => a - b)[got.length >> 1] : null;
}

const SMALL = 100, LARGE = 2100;
const small = await bytesPerFrame(passOf(SMALL));
const large = await bytesPerFrame(passOf(LARGE));
const perBatch = small === null || large === null ? null : (large - small) / (LARGE - SMALL);
console.log(`DLH5: ${small?.toFixed(0)} bytes a frame at ${SMALL} batches, ${large?.toFixed(0)} at ${LARGE}; Node ${process.version}, V8 ${process.versions.v8}`);
check('DLH5 (P3) the direct loop allocates nothing for a batch, a frame', perBatch !== null && perBatch < 1,
    perBatch === null ? 'no window without a collection' : `${perBatch.toFixed(2)} bytes a batch, a frame`);

const bundledSmall = passOf(SMALL, true), bundledLarge = passOf(LARGE, true);
const replaySmall = await bytesPerFrame(bundledSmall);
const replayLarge = await bytesPerFrame(bundledLarge);
const replayPerBatch = replaySmall === null || replayLarge === null ? null : (replayLarge - replaySmall) / (LARGE - SMALL);
const recorded = [bundledSmall.bundleRecords, bundledLarge.bundleRecords];
console.log(`DLH5: replayed, ${replaySmall?.toFixed(0)} bytes a frame at ${SMALL} batches, ${replayLarge?.toFixed(0)} at ${LARGE}; recorded ${recorded.join(' and ')} times`);
check('DLH5 (P3) a bundled pass, recorded once, replays allocating nothing for a batch, a frame',
    recorded[0] === 1 && recorded[1] === 1 && replayPerBatch !== null && replayPerBatch < 1,
    recorded[0] !== 1 || recorded[1] !== 1 ? `recorded ${recorded.join(' and ')} times, not once`
        : replayPerBatch === null ? 'no window without a collection' : `${replayPerBatch.toFixed(2)} bytes a batch, a frame`);

console.log(failures === 0 ? '\nThe draw loop\'s allocation: every check passed.' : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
