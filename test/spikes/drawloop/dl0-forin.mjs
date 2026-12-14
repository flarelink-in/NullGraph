// DL0 (docs/draw-loop-design.md, Results): what the render loop's walk of a batch's custom groups costs in V8.
//
// RenderPipeline walks each batch's `customBindGroups` with `for…in` and `parseInt` (src/core/RenderPipeline.ts,
// the pass loop and the compute stage's). Its keys are array indices, so V8 cannot take them from the enum cache.
// This compares that walk with a walk by index, over objects shaped as null-graph and its users fill them:
//   - none: a batch without custom groups ({});
//   - one: a material at group 1 (finishBatch, applyToBatch);
//   - three: Axion's (its group 0 bound as custom group 0, then its shading's groups 1 and 2: RenderCore.ts).
// It measures nanoseconds and bytes allocated per batch walked. Pure JavaScript: no GPU, and the calls the walk
// makes are a counter. Node's V8 is not Chrome's, so read the bytes as the shape of the cost, not Chrome's number.
//
//   node --expose-gc --min-semi-space-size=256 --max-semi-space-size=256 test/spikes/drawloop/dl0-forin.mjs
//
// The bytes are counted only over windows in which no collection ran (checked with a 'gc' observer): a window with
// one is measured again. Timing numbers taken on battery are discarded (docs/work: GPU machine prep).

import { PerformanceObserver, performance } from 'node:perf_hooks';

if (typeof globalThis.gc !== 'function') {
    console.error('Run with --expose-gc (and --min-semi-space-size=256 --max-semi-space-size=256, so a window fits in the young generation).');
    process.exit(2);
}

const BATCHES = 500, WARM = 400, FRAMES = 1000, ROUNDS = 5;
const group = { label: 'a bind group' };

/** A stand-in for RenderBatch: the fields the loop reads, in its order. */
class Batch {
    constructor(groups) {
        this.pipeline = {}; this.storageBuffer = {}; this.bindGroup = {}; this.stride = 16;
        this.vertexBuffer = {}; this.indexBuffer = {}; this.indexCount = 36; this.indexFormat = 'uint32';
        this.vertexCount = 3; this.currentInstanceCount = 1; this.maxInstanceCount = 1;
        this.isIndirect = false; this.indirectBuffer = undefined; this.sourceStorageBuffer = undefined;
        this.viewport = undefined;
        this.customBindGroups = groups;
    }
}

const SHAPES = {
    none: () => ({}),
    one: () => { const g = {}; g[1] = group; return g; },
    three: () => { const g = {}; g[0] = group; g[1] = group; g[2] = group; return g; },
};

let calls = 0;
function setBindGroup(index, bindGroup) { if (bindGroup !== undefined) calls += index + 1; }

/** RenderPipeline's walk, as it is. */
function walkForIn(batches) {
    for (let b = 0; b < batches.length; b++) {
        const batch = batches[b];
        if (batch.customBindGroups) {
            for (const groupIndexStr in batch.customBindGroups) {
                const index = parseInt(groupIndexStr, 10);
                setBindGroup(index, batch.customBindGroups[index]);
            }
        }
    }
}

/** The same calls, by index: 0 up to the device's maxBindGroups (4 here, WebGPU's default). */
function walkByIndex(batches) {
    for (let b = 0; b < batches.length; b++) {
        const groups = batches[b].customBindGroups;
        if (!groups) continue;
        for (let index = 0; index < 4; index++) {
            const bindGroup = groups[index];
            if (bindGroup !== undefined) setBindGroup(index, bindGroup);
        }
    }
}

let collections = 0;
new PerformanceObserver((list) => { collections += list.getEntries().length; }).observe({ entryTypes: ['gc'] });
const settle = () => new Promise((r) => setTimeout(r, 50));

/** Bytes per batch walked, over a window without a collection; null if every try had one. */
async function bytesPerBatch(walk, batches) {
    for (let attempt = 0; attempt < 5; attempt++) {
        globalThis.gc();
        await settle();
        const before = collections, heap0 = process.memoryUsage().heapUsed;
        for (let f = 0; f < FRAMES; f++) walk(batches);
        const heap1 = process.memoryUsage().heapUsed;
        await settle();
        if (collections === before) return (heap1 - heap0) / (FRAMES * batches.length);
    }
    return null;
}

function nsPerBatch(walk, batches) {
    const t0 = performance.now();
    for (let f = 0; f < FRAMES; f++) walk(batches);
    return (performance.now() - t0) * 1e6 / (FRAMES * batches.length);
}

const median = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1];

console.log(`DL0: ${BATCHES} batches a frame, ${FRAMES} frames a window, median of ${ROUNDS} rounds; Node ${process.version}, V8 ${process.versions.v8}`);
console.log('shape  walk      ns/batch  bytes/batch  calls/frame');
for (const [name, make] of Object.entries(SHAPES)) {
    const batches = Array.from({ length: BATCHES }, () => new Batch(make()));
    for (const [label, walk] of [['for…in', walkForIn], ['by index', walkByIndex]]) {
        for (let f = 0; f < WARM; f++) walk(batches);
        const ns = [], bytes = [];
        for (let r = 0; r < ROUNDS; r++) {
            ns.push(nsPerBatch(walk, batches));
            bytes.push(await bytesPerBatch(walk, batches));
        }
        calls = 0;
        walk(batches);
        const b = bytes.filter((x) => x !== null);
        console.log(`${name.padEnd(6)} ${label.padEnd(9)} ${median(ns).toFixed(1).padStart(8)}  ${(b.length ? median(b).toFixed(1) : 'n/a').padStart(11)}  ${String(calls).padStart(11)}`);
    }
}
