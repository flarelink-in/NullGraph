// EH3's worker (test/terrain.test.mjs, docs/terrain-design.md §9): a fresh module instance makes the tiles it is given,
// in the order given, and answers [index, SHA-256 of the tile's bytes] for each, in that order.

import { parentPort, workerData } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import * as T from '../../dist/terrain.js';
import { RECIPE, SEED, SRC, TILES, tileBytes } from './terrain-fixtures.mjs';

parentPort.postMessage(workerData.order.map(q => [q, createHash('sha256').update(tileBytes(T.makeTile(RECIPE, SEED, SRC, TILES[q]))).digest('hex')]));
