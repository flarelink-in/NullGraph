// EG4's data worker (docs/terrain-ride-design.md §2): makes the ride's tiles one at a time, in the order asked, and
// posts each back with its own time, the tile's buffers transferred. `workerData.delayMs` slows it (a mutant, §5).

import { parentPort, workerData } from 'node:worker_threads';
import { performance } from 'node:perf_hooks';
import * as T from '../../dist/terrain.js';
import { rideRecipe, rideSource, SEED } from './ride.mjs';

const recipe = rideRecipe(), src = rideSource(), delayMs = workerData?.delayMs ?? 0;

parentPort.on('message', ({ id, key }) => {
    const t0 = performance.now(), c0 = process.threadCpuUsage();
    const tile = T.makeTile(recipe, SEED, src, key);
    if (delayMs > 0) { const until = performance.now() + delayMs; while (performance.now() < until) { /* the mutant's cost */ } }
    const ms = performance.now() - t0, c = process.threadCpuUsage(c0);
    // wall time (what the schedule uses: a preempted worker makes nothing) and this thread's own CPU time
    parentPort.postMessage({ id, ms, cpuMs: (c.user + c.system) / 1000, tile }, [tile.heights.buffer, tile.weights.buffer]);
});
