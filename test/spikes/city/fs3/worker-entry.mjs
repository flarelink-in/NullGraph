// FS3's worker: runs the measure and posts its result (run.mjs).
import { parentPort, workerData } from 'node:worker_threads';
import { runFS3 } from './work.js';

parentPort.postMessage(await runFS3(workerData));
