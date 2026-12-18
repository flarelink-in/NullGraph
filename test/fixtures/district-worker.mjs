// DH3's and YH3's worker: the columns given, in the order given, through one district layout (G1's fixture, G2's with
// `recipe: 'lots'`, Y1's with `recipe: 'decks'`, Y2's with `recipe: 'roofed'`); each column's text hashed.
import { parentPort, workerData } from 'node:worker_threads';
import * as city from '../../dist/city.js';
import * as D from './district-fixtures.mjs';
import { sha256 } from './sha256.mjs';

const lay = workerData.recipe === 'lots' ? D.makeDistricts(city, D.lotsRecipe())
    : workerData.recipe === 'decks' ? D.makeDistricts(city, D.decksRecipe())
    : workerData.recipe === 'roofed' ? D.makeDistricts(city, D.roofedRecipe()) : D.makeDistricts(city);
const out = {};
for (const c of workerData.columns) out[`${c.x},${c.z}`] = D.columnHash(lay, { x: BigInt(c.x), z: BigInt(c.z) }, sha256);
parentPort.postMessage(out);
