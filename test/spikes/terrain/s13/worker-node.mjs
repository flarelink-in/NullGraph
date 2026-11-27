// S13's work in a Node worker thread.
import { parentPort, workerData } from 'node:worker_threads';
import { runWork } from './work.js';

parentPort.postMessage(runWork(workerData));
