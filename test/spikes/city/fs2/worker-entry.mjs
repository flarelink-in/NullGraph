// FS2's worker: runs the measure and posts its result (run.mjs).
import { parentPort, workerData } from 'node:worker_threads';
import { runFS2 } from './work.js';

parentPort.postMessage(await runFS2(workerData));
