// Headless GPUProfiler tests (null-graph/profiler), on a mock device whose read the test settles.
//
// The questions: what end() reports, and what happens when its read fails. A read fails when the
// device is destroyed while it is pending, as a worker that remakes its engine on another device
// does (step 10's device switch). The real-device half is C8 in test/core-gpu/run.js.

globalThis.GPUBufferUsage = globalThis.GPUBufferUsage ?? {
    MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32,
    UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512,
};
globalThis.GPUMapMode = globalThis.GPUMapMode ?? { READ: 1, WRITE: 2 };

const { GPUProfiler } = await import('../dist/profiler.js');

let failures = 0;
async function check(name, fn) {
    try { await fn(); console.log(`  ok    ${name}`); }
    catch (e) { failures++; console.log(`  FAIL  ${name}\n        ${e.message}`); }
}
function assert(v, m) { if (!v) throw new Error(m); }

// Every unhandled rejection, kept for the check that is running.
const unhandled = [];
process.on('unhandledRejection', (reason) => unhandled.push(reason));
const settle = () => new Promise((done) => setTimeout(done, 10));

/**
 * A device whose readback buffer's mapAsync returns a promise the test settles: `reads`. It has
 * `timestamp-query` unless told otherwise (1.3.1: the profiler checks), and records what it was asked for.
 */
function mockDevice({ features = ['timestamp-query'] } = {}) {
    const reads = [];
    const rec = { querySets: [], buffers: [], resolves: [], passes: [] };
    const device = {
        features: new Set(features),
        times: new BigInt64Array(2),
        createQuerySet: (d) => { rec.querySets.push(d); return { ...d }; },
        createBuffer: (d) => {
            rec.buffers.push(d);
            return {
                ...d,
                mapAsync: () => new Promise((resolve, reject) => reads.push({ resolve, reject })),
                getMappedRange: () => device.times.slice().buffer,
                unmap() {},
            };
        },
        createCommandEncoder: () => ({
            beginComputePass: (d) => { rec.passes.push(d); return { end() {} }; },
            resolveQuerySet: (...a) => rec.resolves.push(a), copyBufferToBuffer() {},
            finish: () => ({}),
        }),
        queue: { submit() {} },
    };
    return { device, reads, rec };
}

await check('end() reports the time between its two timestamps, in milliseconds', async () => {
    const { device, reads } = mockDevice();
    const profiler = new GPUProfiler(device);
    const got = [];
    profiler.begin();
    profiler.end((ms) => got.push(ms));
    device.times = BigInt64Array.of(1_000_000n, 3_500_000n);
    reads[0].resolve();
    await settle();
    assert(got.length === 1 && got[0] === 2.5, `onUpdate got [${got}], expected [2.5]`);
});

await check('a read that fails is dropped: nothing thrown, onUpdate not called, the next end() reads', async () => {
    unhandled.length = 0;
    const { device, reads } = mockDevice();
    const profiler = new GPUProfiler(device);
    let updates = 0;
    profiler.begin();
    profiler.end(() => updates++);
    // What Chrome raised when the worker destroyed the device during the read (phase 10.0).
    reads[0].reject(new DOMException('Device is destroyed.', 'AbortError'));
    await settle();
    assert(unhandled.length === 0, `unhandled rejection: ${unhandled.map(String).join('; ')}`);
    assert(updates === 0, `onUpdate called ${updates} times`);
    profiler.begin();
    profiler.end(() => updates++);
    assert(reads.length === 2, `the next end() started ${reads.length - 1} reads, expected 1`);
});

await check('an error thrown by onUpdate still surfaces', async () => {
    unhandled.length = 0;
    const { device, reads } = mockDevice();
    const profiler = new GPUProfiler(device);
    profiler.begin();
    profiler.end(() => { throw new Error('the app’s own error'); });
    device.times = BigInt64Array.of(0n, 1_000_000n);
    reads[0].resolve();
    await settle();
    assert(unhandled.length === 1 && /the app’s own error/.test(unhandled[0]?.message),
        `expected the app's error as one unhandled rejection, got [${unhandled.map(String).join('; ')}]`);
});

await check('R21 (1.3.1): without timestamp-query the profiler creates nothing and every method does nothing', async () => {
    const { device, reads, rec } = mockDevice({ features: [] });
    const profiler = new GPUProfiler(device);
    assert(profiler.supported === false, 'supported is not false');
    assert(rec.querySets.length === 0 && rec.buffers.length === 0, `it made ${rec.querySets.length} query sets and ${rec.buffers.length} buffers`);
    const node = {};
    profiler.track(node, 'scene');
    profiler.begin();
    let called = 0;
    profiler.end(() => called++, () => called++);
    await settle();
    assert(node.timestampWrites === undefined && rec.passes.length === 0 && reads.length === 0 && called === 0, 'a method did something');
});

await check('R22 (1.3.1): tracked passes and stages get a pair of queries each, and end() reports them, null when they did not run', async () => {
    const { device, reads, rec } = mockDevice();
    const profiler = new GPUProfiler(device, { maxTracked: 2 });
    assert(profiler.supported && rec.querySets[0].count === 6, `query set of ${rec.querySets[0]?.count}`);
    const scene = {}, cull = {};
    profiler.track(scene, 'scene');
    profiler.track(cull, 'cull');
    const tw = scene.timestampWrites, cw = cull.timestampWrites;
    assert(tw.beginningOfPassWriteIndex === 2 && tw.endOfPassWriteIndex === 3 && cw.beginningOfPassWriteIndex === 4 && tw.querySet === cw.querySet, 'query indices');
    let error = null;
    try { profiler.track({}, 'third'); } catch (e) { error = e; }
    assert(error && /would time 3 nodes; maxTracked is 2/.test(error.message), `over capacity: ${error?.message}`);
    error = null;
    try { profiler.track(scene, 'again'); } catch (e) { error = e; }
    assert(error && /is tracked already/.test(error.message), 'tracking twice');

    let frame = null, tracked = null;
    profiler.begin();
    profiler.end((ms) => { frame = ms; }, (t) => { tracked = t; });
    assert(rec.resolves.at(-1)[2] === 6, `resolved ${rec.resolves.at(-1)[2]} queries`);
    // The frame runs from 1 ms to 10 ms; the scene pass from 2 ms to 5 ms; the cull's pair is left from an earlier frame.
    device.times = BigInt64Array.of(1_000_000n, 10_000_000n, 2_000_000n, 5_000_000n, 200_000n, 400_000n);
    reads[0].resolve();
    await settle();
    assert(frame === 9, `frame ${frame} ms`);
    assert(JSON.stringify(tracked) === JSON.stringify([{ label: 'scene', ms: 3 }, { label: 'cull', ms: null }]), `tracked ${JSON.stringify(tracked)}`);

    assert(profiler.untrack(scene) === true && scene.timestampWrites === undefined, 'untrack');
    assert(cull.timestampWrites.beginningOfPassWriteIndex === 2, 'the remaining node was not moved to the first pair');
    assert(profiler.untrack(scene) === false, 'untracking twice');
    error = null;
    try { new GPUProfiler(device, { maxTracked: -1 }); } catch (e) { error = e; }
    assert(error && /maxTracked -1/.test(error.message), 'a negative capacity');
});

if (failures) {
    console.log(`\n${failures} profiler test(s) failed.`);
    process.exit(1);
}
console.log('\nAll profiler headless tests passed.');
