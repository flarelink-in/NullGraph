// FS1's worker: runs the measure and posts its result (run.mjs).
import { parentPort, workerData } from 'node:worker_threads';
import { runFS1 } from './work.js';

parentPort.postMessage(await runFS1(workerData));
