// FH3's worker: the jobs given, in the order given, through one layout a fixture with the cache given.
import { parentPort, workerData } from 'node:worker_threads';
import * as city from '../../dist/city.js';
import * as F from './city-fixtures.mjs';
import { sha256 } from './sha256.mjs';

const fixtures = { winding: F.windingFixture(), street: F.streetFixture() };
const layouts = {};
const out = {};
for (const { fx: name, column } of workerData.jobs) {
    const fx = fixtures[name];
    const layout = layouts[name] ??= F.makeLayout(city, fx, { cachedColumns: workerData.cache });
    const v = F.columnValues(layout, column, fx.L);
    const bytes = new Uint8Array(v.records.length + v.extra.length);
    bytes.set(v.records); bytes.set(v.extra, v.records.length);
    out[`${name}/${column.x},${column.z}`] = sha256(bytes);
}
parentPort.postMessage(out);
