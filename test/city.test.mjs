// null-graph/city's headless tests for F1–F3 (docs/city-design.md §9): FH1 goldens over 24 columns to the ends of
// i64, FH3 workers and orders, FH4 one owner, equal bytes and every column's stamps over a 7 × 7 block, FH8 bounds, FH9
// the forbidden-name scan, FH10 bundles and the size line, FH11 refusals before work, FH14 the lattice against an
// independent reference, FH17 roadFromPolyline. FH5–FH7, FH12 and FH13 are test/city-frontage.test.mjs; FH15
// test/city-lanes.test.mjs; FH2 (every engine) test/terrain-engines.mjs --suite city. Each was seen failing first.
//
//   npm run test:city                         UPDATE_GOLDENS=1 writes test/fixtures/city-goldens.json

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { build } from 'esbuild';
import * as city from '../dist/city.js';
import * as T from '../dist/terrain.js';
import * as F from './fixtures/city-fixtures.mjs';
import { sha256 } from './fixtures/sha256.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const GOLDENS = join(here, 'fixtures', 'city-goldens.json');
const FIXTURES = [F.windingFixture(), F.streetFixture()];
const COLUMNS = F.columnsOf(F.SITES);
const concat = (a, b) => { const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; };
const key = (fx, c) => `${fx.name}/${c.x},${c.z}`;

function digests(cityModule, fixtures = FIXTURES, columns = COLUMNS, options) {
    const out = {};
    for (const fx of fixtures) {
        const layout = F.makeLayout(cityModule, fx, options);
        for (const c of columns) { const v = F.columnValues(layout, c, fx.L); out[key(fx, c)] = sha256(concat(v.records, v.extra)); }
    }
    return out;
}

// independent of the entry: MurmurHash3_x86_32 over u32 words, from its specification
function refHash(seed, words) {
    let h = seed | 0;
    for (const w of words) {
        let k = Math.imul(w | 0, 0xcc9e2d51 | 0);
        k = (k << 15) | (k >>> 17);
        k = Math.imul(k, 0x1b873593);
        h ^= k;
        h = (h << 13) | (h >>> 19);
        h = (Math.imul(h, 5) + 0xe6546b64) | 0;
    }
    h ^= 4 * words.length;
    h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b | 0); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35 | 0); h ^= h >>> 16;
    return h >>> 0;
}
const ascii = s => ((s.charCodeAt(0) << 24) | (s.charCodeAt(1) << 16) | (s.charCodeAt(2) << 8) | s.charCodeAt(3)) >>> 0;
const refUnit = (seed, tag, rule, road, side, k) => (refHash(seed, [ascii(tag), rule, road, -1, -1, -1, -1, side, k >>> 0, Math.floor(k / 4294967296)]) >>> 8) / 16777216;

const dv = new DataView(new ArrayBuffer(8));
function nextUp(x) { if (x === 0) return Number.MIN_VALUE; dv.setFloat64(0, x); const b = dv.getBigUint64(0); dv.setBigUint64(0, x > 0 ? b + 1n : b - 1n); return dv.getFloat64(0); }
function nextDown(x) { return -nextUp(-x); }

/** The entry's internal modules, bundled from source: for FH14's index at the breakpoints. */
async function internals() {
    const out = await build({ stdin: { contents: `export { Lattice } from './src/extras/city/lattice.ts'; export { TAG, gameRoadWords } from './src/extras/city/hash.ts';`, resolveDir: root, loader: 'ts' },
        bundle: true, write: false, format: 'esm', logLevel: 'silent' });
    return import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
}

// ---------------------------------------------------------------------------------------------------------------
test('FH1: two fixtures over 24 columns, near 0 to the ends of i64: records, stamps, bounds and covers equal the committed goldens', () => {
    const node = b => createHash('sha256').update(b).digest('hex');
    const probe = F.columnValues(F.makeLayout(city, FIXTURES[0]), COLUMNS[0], FIXTURES[0].L);
    assert.equal(sha256(probe.records), node(probe.records), 'the engine-side sha256 disagrees with Node\'s');
    const got = digests(city);
    const counts = FIXTURES.map(fx => {
        const l = F.makeLayout(city, fx);
        return COLUMNS.reduce((n, c) => { const cell = l.cell(c); return { props: n.props + cell.props.length, buildings: n.buildings + cell.buildings.length, stamps: n.stamps + l.stamps(c).length, lanes: n.lanes + cell.lanes.length }; }, { props: 0, buildings: 0, stamps: 0, lanes: 0 });
    });
    console.log(`        FH1: ${Object.keys(got).length} columns; winding ${JSON.stringify(counts[0])}, street ${JSON.stringify(counts[1])}`);
    assert.ok(counts.every(n => n.props > 1000 && n.buildings > 100), 'a fixture places too few props or buildings to test anything');
    assert.ok(counts[0].lanes > 10, 'the hills walk too few lanes to test anything');
    if (process.env.UPDATE_GOLDENS) {
        writeFileSync(GOLDENS, JSON.stringify({ format: city.LAYOUT_FORMAT, fixtures: 'test/fixtures/city-fixtures.mjs', counts, columns: got }, null, 2) + '\n');
        return;
    }
    assert.ok(existsSync(GOLDENS), 'no goldens: run with UPDATE_GOLDENS=1 once, and commit them');
    const want = JSON.parse(readFileSync(GOLDENS, 'utf8'));
    assert.equal(want.format, city.LAYOUT_FORMAT);
    assert.deepEqual(got, want.columns);
});

test('FH3: the columns in three random orders, and split over two workers, give the golden bytes', async () => {
    const want = digests(city);
    const jobs = FIXTURES.flatMap(fx => COLUMNS.map(c => ({ fx: fx.name, column: c })));
    let s = 0x9e3779b9;
    const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    const shuffle = a => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
    const run = (list, cache) => new Promise((ok, no) => {
        const w = new Worker(new URL('./fixtures/city-worker.mjs', import.meta.url), { workerData: { jobs: list, cache } });
        w.once('message', ok); w.once('error', no);
    });
    for (let r = 0; r < 3; r++) {
        const order = shuffle(jobs), half = order.length >> 1;
        const [a, b] = await Promise.all([run(order.slice(0, half), r === 0 ? 1 : 64), run(order.slice(half), 3)]);
        assert.deepEqual({ ...a, ...b }, want, `order ${r}`);
    }
});

/**
 * FH4's halo fixture: 64 m cells and pads as large as the recipe check accepts, the largest falloff found by bisection,
 * so a pad reaches just short of L − L/N past its owner's square, into its neighbours' halos.
 */
function reachFixture() {
    const L = 64, origin = { x: 0n, z: 0n };
    const groundRecipe = { version: 1, cellSize: L, finestLevel: 2, tileQuads: 16, base: 0, layers: [], materials: [] };
    // thin, deep houses: their pads reach far by their length while their reaches pack closely along the road
    const W = 8, D = 114;
    const recipeFor = falloff => {
        const g = 1.42 + falloff, sideGap = g + 0.0011, jitter = 0.2;
        return { format: 1, priority: 10, maxRoadWidth: 6, kinds: [{ width: W, depth: D, height: 6, door: 1 }], props: [], along: [],
            frontage: [{ id: 3, roads: [0], sides: 0, width: (W + 2 * sideGap) / (1 - jitter) + 1, jitter, keep: [1, 1], setback: [sideGap, sideGap], depth: sideGap + D, sideGap, approach: 2,
                kinds: [{ kind: 0, weight: 1 }], pad: { margin: 1.42, falloff, step: 0.25, drop: 1, rise: 1 }, relief: 1, gap: 0 }] };
    };
    const accepts = f => { try { city.checkLayoutRecipe(recipeFor(f), groundRecipe); return true; } catch (e) { if (/may reach/.test(e.message)) return false; throw e; } };
    let lo = 0, hi = 2 * L;
    for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (accepts(m)) lo = m; else hi = m; }
    // two streets 256 m apart, their facing houses' reaches 11 m short of each other; a diagonal crossing both
    const lines = [-136, 120].map((z, i) => ({ line: { id: i + 1, rank: 0, kind: 0, anchor: origin, width: 6, points: new Float64Array([-120, 0, z, 310, 0, z]) } }));
    lines.push({ line: { id: 4, rank: 1, kind: 0, anchor: origin, width: 6, points: new Float64Array([-100, 0, -240, 300, 0, 150]) } });
    return { name: `halo (falloff ${lo.toFixed(3)} m)`, halo: true, L, recipe: recipeFor(lo), seed: 0x4eac0001, groundRecipe, groundStamps: () => [], lines, reserves: [], fields: {} };
}

const rk = k => (k.lane ? `${k.road}.${k.lane.rule}.${k.lane.side}.${k.lane.j}` : `${k.road}`);

/**
 * Each column's stamps as §6.11 gives them, rebuilt from its records: the test's own reading of the ids and shapes. Its
 * lanes' beds and paints first (F3), then its pads.
 */
function padsFrom(fx, cells) {
    const out = [];
    for (const [k, cell] of cells) {
        const [cx, cz] = k.split(',').map(BigInt);
        const code = 3 * Number(((cx % 3n) + 3n) % 3n) + Number(((cz % 3n) + 3n) % 3n);
        let i0 = 0;
        for (const l of cell.lanes) {
            const rule = fx.recipe.lanes.find(r => r.id === l.key.lane.rule), P = l.points, rr = rule.width / 2 + rule.falloff;
            const xs = [], zs = [];
            for (let i = 0; i < P.length; i += 3) { xs.push(P[i]); zs.push(P[i + 2]); }
            const box = [Math.min(...xs) - rr, Math.max(...xs) + rr, Math.min(...zs) - rr, Math.max(...zs) + rr];
            for (const op of rule.paint === undefined ? ['flatten'] : ['flatten', 'paint']) {
                out.push({ id: 2 ** 31 + code * 2 ** 27 + i0++, priority: fx.recipe.priority, owner: { x: cx, z: cz }, lane: l, op, width: rule.width, falloff: rule.falloff, amount: op === 'paint' ? rule.paint : 0, box });
            }
        }
        cell.buildings.forEach((b, i) => {
            i = i + i0;
            const rule = fx.recipe.frontage.find(f => f.id === b.key.rule), kind = fx.recipe.kinds[b.kind];
            const hx = kind.width / 2 + rule.pad.margin, hz = kind.depth / 2 + rule.pad.margin;
            const r = Math.sqrt(hx * hx + hz * hz) + rule.pad.falloff;
            out.push({ id: 2 ** 31 + code * 2 ** 27 + i, priority: fx.recipe.priority + 1, owner: { x: cx, z: cz }, x: b.x, z: b.z, hx, hz,
                axis: [-b.key.side * b.front[1], b.key.side * b.front[0]], falloff: rule.pad.falloff, amount: b.y, box: [b.x - r, b.x + r, b.z - r, b.z + r], b });
        });
    }
    return out;
}

test('FH4: a 7 × 7 block: one owner each, equal bytes wherever and however computed; neighbours agree on props and pads near their borders; each column\'s stamps exactly the pads reaching it or its halo; makeTile over the joined stamps refuses no id', () => {
    for (const fx of [...FIXTURES, reachFixture()]) {
        const L = fx.L, block = [], h = L / fx.groundRecipe.tileQuads;
        for (let dz = -4n; dz <= 2n; dz++) for (let dx = -2n; dx <= 4n; dx++) block.push({ x: dx, z: dz });
        const walked = F.makeLayout(city, fx, { cachedColumns: 4 });
        const cells = new Map(block.map(c => [`${c.x},${c.z}`, walked.cell(c)]));
        const seen = new Set();
        let props = 0, buildings = 0, lanes = 0;
        for (const [k, cell] of cells) {
            for (const l of cell.lanes) {
                const id = `l/${rk(l.key)}`;
                assert.ok(!seen.has(id), `${fx.name}: lane ${id} emitted twice`);
                seen.add(id);
                assert.ok(l.points[0] >= 0 && l.points[0] < L && l.points[2] >= 0 && l.points[2] < L, `${fx.name}: lane ${id} starts outside its owner ${k}`);
                lanes++;
            }
            for (const p of cell.props) {
                const id = `p/${rk(p.key.road)}/${p.key.side}/${p.key.rule}/${p.key.k}`;
                assert.ok(!seen.has(id), `${fx.name}: prop ${id} emitted twice`);
                seen.add(id);
                assert.ok(p.x >= 0 && p.x < L && p.z >= 0 && p.z < L, `${fx.name}: prop ${id} outside its owner ${k}`);
                props++;
            }
            for (const b of cell.buildings) {
                const id = `b/${rk(b.key.road)}/${b.key.side}/${b.key.rule}/${b.key.k}`;
                assert.ok(!seen.has(id), `${fx.name}: building ${id} emitted twice`);
                seen.add(id);
                assert.ok(b.x >= 0 && b.x < L && b.z >= 0 && b.z < L, `${fx.name}: building ${id} outside its owner ${k}`);
                buildings++;
            }
        }
        if (fx.recipe.along.length) assert.ok(props > 500, `${fx.name}: too few props in the block`);
        assert.ok(buildings > 10, `${fx.name}: too few buildings in the block`);
        if (fx.recipe.lanes?.length) assert.ok(lanes > 10, `${fx.name}: too few lanes in the block`);
        // the same bytes from a fresh layout per column, and from one walking the block backwards with a cache of 1
        const back = F.makeLayout(city, fx, { cachedColumns: 1 });
        for (const c of block.slice().reverse()) {
            const want = F.cellBytes(cells.get(`${c.x},${c.z}`));
            assert.deepEqual(F.cellBytes(back.cell(c)), want, `${fx.name}: column (${c.x}, ${c.z}) walked back`);
            assert.deepEqual(F.cellBytes(F.makeLayout(city, fx).cell(c)), want, `${fx.name}: column (${c.x}, ${c.z}) alone`);
        }
        // its own column's covers sees each prop and each pad; a prop or a pad reaching a neighbour shows there too,
        // from the neighbour's own keep of it
        let across = 0;
        for (const [k, cell] of cells) {
            const [cx, cz] = k.split(',').map(BigInt);
            for (const p of cell.props) assert.equal(walked.covers({ x: cx, z: cz }, p.x, p.z), 3, `${fx.name}: covers misses prop at (${p.x}, ${p.z}) in (${k})`);
            for (const b of cell.buildings) assert.equal(walked.covers({ x: cx, z: cz }, b.x, b.z), 4, `${fx.name}: covers misses the pad of building ${b.key.k} in (${k})`);
            for (const l of cell.lanes) {
                for (let i = 0; i < l.points.length; i += 3) {
                    const x = l.points[i], z = l.points[i + 2], fa = Math.floor(x / L), fb = Math.floor(z / L), col = { x: cx + BigInt(fa), z: cz + BigInt(fb) };
                    if (!cells.has(`${col.x},${col.z}`)) continue;
                    assert.equal(walked.covers(col, x - fa * L, z - fb * L), 2, `${fx.name}: covers misses lane ${rk(l.key)}'s point ${i / 3} in (${col.x}, ${col.z})`);
                    if (fa !== 0 || fb !== 0) across++;
                }
            }
        }
        for (const [k, cell] of cells) {
            const [cx, cz] = k.split(',').map(BigInt);
            for (const p of cell.props) {
                const r = fx.recipe.props[p.kind].radius;
                const probes = [];
                if (p.x < r - 1e-6) probes.push([{ x: cx - 1n, z: cz }, L - (r - p.x) / 2, p.z]);
                if (p.x > L - r + 1e-6) probes.push([{ x: cx + 1n, z: cz }, (p.x + r - L) / 2, p.z]);
                if (p.z < r - 1e-6) probes.push([{ x: cx, z: cz - 1n }, p.x, L - (r - p.z) / 2]);
                if (p.z > L - r + 1e-6) probes.push([{ x: cx, z: cz + 1n }, p.x, (p.z + r - L) / 2]);
                for (const [col, x, z] of probes) {
                    const dx = x + Number(col.x - cx) * L - p.x, dz = z + Number(col.z - cz) * L - p.z;
                    if (dx * dx + dz * dz >= r * r) continue;
                    assert.equal(walked.covers(col, x, z), 3, `${fx.name}: neighbour (${col.x}, ${col.z}) misses prop ${p.key.k} of (${k})`);
                    across++;
                }
            }
            for (const b of cell.buildings) {
                // the pad's flat corners, 1 mm in: those in another column must read 4 there
                const rule = fx.recipe.frontage.find(f => f.id === b.key.rule), kind = fx.recipe.kinds[b.kind];
                const tx = -b.key.side * b.front[1], tz = b.key.side * b.front[0], hx = kind.width / 2 + rule.pad.margin - 0.001, hz = kind.depth / 2 + rule.pad.margin - 0.001;
                for (const [sa, sb] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) {
                    const x = b.x + sa * hx * tx - sb * hz * tz, z = b.z + sa * hx * tz + sb * hz * tx;
                    const fa = Math.floor(x / L), fb = Math.floor(z / L);
                    if (fa === 0 && fb === 0) continue;
                    const col = { x: cx + BigInt(fa), z: cz + BigInt(fb) };
                    if (!cells.has(`${col.x},${col.z}`)) continue;
                    assert.equal(walked.covers(col, x - fa * L, z - fb * L), 4, `${fx.name}: neighbour (${col.x}, ${col.z}) misses the pad of building ${b.key.k} of (${k})`);
                    across++;
                }
            }
        }
        // every column's stamps: exactly the pads whose terrain extent meets its square grown by L/N, owners within two
        // columns of it included, each with the same id and data wherever returned
        const pads = padsFrom(fx, cells);
        let served = 0, borders = 0, corners = 0;
        const reached = new Map();
        for (const c of block.filter(c => c.x >= 0n && c.x <= 2n && c.z >= -2n && c.z <= 0n)) {
            const want = pads.filter(p => {
                const sx = Number(p.owner.x - c.x) * L, sz = Number(p.owner.z - c.z) * L;
                return p.box[0] + sx <= L + h && p.box[1] + sx >= -h && p.box[2] + sz <= L + h && p.box[3] + sz >= -h;
            });
            const got = walked.stamps(c);
            assert.deepEqual(got.map(s => s.id).sort((a, b) => a - b), want.map(p => p.id).sort((a, b) => a - b), `${fx.name}: column (${c.x}, ${c.z}) is served other stamps than the pads reaching it`);
            for (const s of got) {
                const p = want.find(q => q.id === s.id), sh = s.shape;
                const head = s.priority === p.priority && s.anchor.x === p.owner.x && s.anchor.z === p.owner.z && s.falloff === p.falloff && s.amount === p.amount;
                const same = head && (p.lane
                    ? sh.kind === 'corridor' && s.op === p.op && sh.width === p.width && sh.points.length === p.lane.points.length / 3
                        && sh.points.every((q, i) => q.x === p.lane.points[3 * i] && q.y === p.lane.points[3 * i + 1] && q.z === p.lane.points[3 * i + 2])
                    : sh.kind === 'rect' && s.op === 'flatten' && sh.x === p.x && sh.z === p.z && sh.half[0] === p.hx && sh.half[1] === p.hz && sh.axis[0] === p.axis[0] && sh.axis[1] === p.axis[1]);
                assert.ok(same, `${fx.name}: stamp ${s.id} served to (${c.x}, ${c.z}) differs from its owner's pad`);
                reached.set(s.id, (reached.get(s.id) ?? 0) + 1);
            }
            served += got.length;
        }
        for (const n of reached.values()) { if (n >= 2) borders++; if (n >= 4) corners++; }
        // the halo fixture is the one made to serve pads past a border and a corner; the others may by chance
        if (fx.halo) assert.ok(borders > 0 && corners > 0, `${fx.name}: no pad served across a border and a corner`);
        // the same stamps from a fresh layout, for the inner columns
        for (const c of block.filter(c => c.x >= 0n && c.x <= 2n && c.z >= -2n && c.z <= 0n)) {
            assert.deepEqual(F.stampBytes(F.makeLayout(city, fx).stamps(c)), F.stampBytes(walked.stamps(c)), `${fx.name}: column (${c.x}, ${c.z})'s stamps alone`);
        }
        // makeTile over every column of the block with the joined stamps: no id refused
        const joined = F.joinedStamps(fx, walked);
        for (const c of block) T.makeTile(fx.groundRecipe, fx.seed, joined, { column: c, level: 0, i: 0, j: 0 });
        console.log(`        FH4: ${fx.name}: ${props} props, ${buildings} buildings and ${lanes} lanes over 49 columns, ${across} probes across borders; ${served} stamps served to the inner 9, ${borders} pads across a border, ${corners} at a corner`);
    }
});

test('FH8: every record, and the ground with its pads and lanes\' beds, within bounds(κ); cellMayHoldLayout; bounds made without a candidate', () => {
    // both fixtures without their frontage and lanes too: F1's bounds, which such a layout still uses; and the hills
    // with lanes but no frontage, F3's row alone
    const plain = FIXTURES.map(fx => ({ ...fx, name: `${fx.name} without frontage`, recipe: { ...fx.recipe, frontage: [], settlements: [], lanes: [] } }));
    const lanesOnly = { ...FIXTURES[0], name: 'winding with lanes and no frontage', recipe: { ...FIXTURES[0].recipe, frontage: [] } };
    for (const fx of [...FIXTURES, ...plain, lanesOnly]) {
        const L = fx.L, layout = F.makeLayout(city, fx);
        const fresh = F.makeLayout(city, fx);
        for (const c of COLUMNS) fresh.bounds(c);
        assert.equal(fresh.stats.candidates + fresh.stats.lots + fresh.stats.lanes, 0, 'bounds made candidates');
        assert.equal(fresh.cellMayHoldLayout({ x: 77n, z: 77n }, 0n), false, 'a column without roads may hold layout');
        assert.equal(fresh.stats.candidates + fresh.stats.lots, 0);
        const joined = F.joinedStamps(fx, layout);
        let buildings = 0, lanes = 0;
        for (const c of COLUMNS) {
            const [lo, hi] = layout.bounds(c), cell = layout.cell(c);
            for (const p of cell.props) {
                const h = fx.recipe.props[p.kind].height;
                assert.ok(p.y >= lo && p.y + h <= hi, `${fx.name}: a prop at y ${p.y} (+${h}) leaves bounds [${lo}, ${hi}] of (${c.x}, ${c.z})`);
                assert.ok(layout.cellMayHoldLayout(c, BigInt(Math.floor(p.y / L))), 'cellMayHoldLayout denies a cell holding a prop');
            }
            for (const b of cell.buildings) {
                const h = fx.recipe.kinds[b.kind].height;
                assert.ok(b.y >= lo && b.y + h <= hi, `${fx.name}: a building at y ${b.y} (+${h}) leaves bounds [${lo}, ${hi}] of (${c.x}, ${c.z})`);
                assert.ok(layout.cellMayHoldLayout(c, BigInt(Math.floor(b.y / L))) && layout.cellMayHoldLayout(c, BigInt(Math.floor((b.y + h) / L))), 'cellMayHoldLayout denies a cell holding a building');
                buildings++;
            }
            for (const l of cell.lanes) {
                for (let i = 1; i < l.points.length; i += 3) assert.ok(l.points[i] >= lo && l.points[i] <= hi, `${fx.name}: a lane's point at y ${l.points[i]} leaves bounds [${lo}, ${hi}] of (${c.x}, ${c.z})`);
                lanes++;
            }
            // the terrain's own bounds over the joined stamps: the ground its pads cut and fill stays inside too
            const [glo, ghi] = T.columnBounds(fx.groundRecipe, joined, c);
            assert.ok(glo >= lo && ghi <= hi, `${fx.name}: the ground with its pads, [${glo}, ${ghi}], leaves bounds [${lo}, ${hi}] of (${c.x}, ${c.z})`);
            assert.equal(layout.cellMayHoldLayout(c, BigInt(Math.floor(hi / L)) + 1n), false, 'a cell above the bounds may hold layout');
        }
        assert.ok(plain.includes(fx) || fx === lanesOnly ? buildings === 0 : buildings > 100, `${fx.name}: too few buildings, or some without frontage`);
        if (fx.recipe.lanes?.length) assert.ok(lanes > 10, `${fx.name}: too few lanes`);
    }    // F3's ring: lanes walk east in a hollow 200 m deep that ends 0.1 m short of column 1's halo, so column 1 is not
    // served the game's stamp that cut it; their beds reach that halo, and column 1's bounds must hold their depth
    const hollow = hollowFixture(), hl = F.makeLayout(city, hollow), hj = F.joinedStamps(hollow, hl);
    let deep = 0;
    for (let z = -1n; z <= 3n; z++) for (let x = -1n; x <= 2n; x++) {
        const c = { x, z }, [lo, hi] = hl.bounds(c), [glo, ghi] = T.columnBounds(hollow.groundRecipe, hj, c);
        assert.ok(glo >= lo && ghi <= hi, `${hollow.name}: the ground with its lanes' beds, [${glo}, ${ghi}], leaves bounds [${lo}, ${hi}] of (${x}, ${z})`);
        if (x === 1n) deep += hl.stamps(c).filter(s => s.shape.kind === 'corridor' && s.shape.points.some(p => p.y < -150)).length;
    }
    assert.ok(deep > 0, `${hollow.name}: no lane's bed from the hollow reaches column 1`);
    console.log(`        FH8: ${hollow.name}: ${deep} beds from 200 m down served to the column beside it`);
});

/** FH8's hollow (F3): 256 m cells, flat at 0; a game stamp lowers x 100–238.9 m by 200 m (falloff 1 m) in column 0. */
function hollowFixture() {
    const L = 256, origin = { x: 0n, z: 0n };
    const groundRecipe = { version: 1, cellSize: L, finestLevel: 2, tileQuads: 16, base: 0, layers: [], materials: [] };
    const cut = { id: 1, priority: 0, anchor: origin, shape: { kind: 'rect', x: 169.45, z: 384, axis: [1, 0], half: [69.45, 384] }, falloff: 1, op: 'lower', amount: 200 };
    const recipe = {
        format: 1, priority: 10, maxRoadWidth: 10, kinds: [{ width: 4, depth: 4, height: 4 }], props: [], along: [], frontage: [],
        settlements: [{ id: 1, roads: [0], spacing: 400, jitter: 0, keep: 1, extent: [200, 250], lanes: 0 }],
        lanes: [{ id: 2, kind: 1, rank: 1, spacing: 20, jitter: 0, keep: 1, sides: 0, width: 4, falloff: 3, step: 8, length: 100,
            turn: [0.984807753012208, 0.17364817766693033], turns: 2, spread: 0.5, slope: 0.15, cost: { slope: 8, turn: 0.1, away: 0.5 }, clearance: 9 }],
    };
    const road = [];
    for (let z = 50; z <= 718; z += 16) road.push(202, 0, z);
    const lines = [{ line: { id: 1, rank: 0, kind: 0, anchor: origin, width: 6, points: new Float64Array(road) } }];
    return { name: 'hollow', L, recipe, seed: 0x401104, groundRecipe, groundStamps: c => (c.x === 0n && c.z >= -1n && c.z <= 3n ? [cut] : []), lines, reserves: [], places: [], fields: {}, origin };
}

test('FH9: the entry\'s source holds no forbidden name and imports nothing of the GPU', () => {
    const dir = join(root, 'src', 'extras', 'city');
    const forbidden = /Math\.(sin|cos|tan|asin|acos|atan2?|sinh|cosh|tanh|asinh|acosh|atanh|exp|expm1|log|log1p|log2|log10|pow|hypot|cbrt|random)\b|\*\*|\bDate\b|\bperformance\b|navigator\.gpu|\bGPU[A-Z]\w*|from '(?:\.\.\/)+core|webgpu|terrain\/draw/;
    const found = [];
    // every folder: the district layout (docs/city-district-design.md DH9) lies in district/; but draw/, the GPU half
    // (null-graph/city/draw, G3), whose own DH9 is in city-draw.test.mjs
    for (const f of readdirSync(dir, { recursive: true }).filter(f => f.endsWith('.ts') && !/^draw[\\/]/.test(f))) {
        const text = readFileSync(join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '));
        text.split('\n').forEach((line, k) => { if (forbidden.test(line.replace(/\/\/.*$/, ''))) found.push(`${f}:${k + 1}: ${line.trim()}`); });
    }
    assert.deepEqual(found, []);
});

test('FH10: the entry bundles alone with the terrain\'s generation and no GPU or draw code; an app importing neither carries none; the size line', async () => {
    const bundle = async contents => (await build({ stdin: { contents, resolveDir: root, loader: 'js' }, bundle: true, minify: true, write: false, format: 'esm', logLevel: 'silent' })).outputFiles[0];
    const alone = await bundle(`export * from './dist/city.js';`);
    assert.ok(!/navigator\.gpu|GPUBufferUsage|createRenderPipeline|requestAdapter/.test(alone.text), 'GPU code in null-graph/city');
    assert.ok(!/selectTiles|terrainRanges|TerrainDraw/.test(alone.text), 'the terrain\'s draw in null-graph/city');
    // the point functions and bounds, by the names their refusals carry; not the tiles' maker, which the layout never calls
    assert.ok(/sampleHeight/.test(alone.text) && /sampleGradient/.test(alone.text) && /columnBounds/.test(alone.text), 'the terrain\'s generation is not in null-graph/city');
    assert.ok(!/makeTile|TerrainSurface/.test(alone.text), 'tiles or the surface query in null-graph/city');
    const app = await bundle(`import { NullGraph } from './dist/index.js'; console.log(NullGraph);`);
    assert.ok(!/ABRK|roadFromPolyline|caps\.props/.test(app.text), 'city code in an app that does not import it');
    const gz = gzipSync(alone.contents).length;
    console.log(`        FH10: null-graph/city ${alone.contents.length} B min, ${gz} B min+gzip`);
    // the line: proposed at F1 (Q10: measured at F1 and approved by the user, as the terrain's were); raised at G1
    // (docs/city-district-design.md) to 35,000 B, to 38,000 B for the terrain's NG-47 and NG-48 it bundles, and to
    // 44,000 B at G2, to 48,000 B at slice 3's Y1, and to 49,000 B at Y2 (docs/city-deck-design.md's Q13). An app importing Layout alone
    // carries 27,822 B at Y1 (G2: 27,821 B; 1.3.6: 27,897 B), and none of the decks
    assert.ok(gz <= CITY_LINE, `null-graph/city is ${gz} B min+gzip, above its ${CITY_LINE} B line`);
});
// F3's line, approved by the user on 2026-12-06 (Q10: "ok yes i approve recommendation u can proceed"): 25,687 B
// measured at F3's build, the line about 7% above, as F1's and F2's lines were set. F2's, approved 2026-12-05, was 22,000 B (20,366 B measured); F1's 16,000 B (14,884 B measured)
// 27,500 B at 1.3.5's F3; 35,000 B at slice 2's G1, the district layout in the entry (approved 2026-12-06); 38,000 B
// for the terrain's NG-47 and NG-48, which the entry bundles (36,678 B measured; set by the user on 2026-12-14); 44,000 B
// at slice 2's G2, lots, buildings and terraces in the district layout (42,192 B measured; set by the user on 2026-12-16:
// "yes"); 48,000 B at slice 3's Y1, decks in the district layout (46,516 B measured; set by the user on 2026-12-17:
// "yes set 48000"); 49,000 B at slice 3's Y2, halls and the roof (48,104 B measured; set by the user on 2026-12-18:
// "raise the line to 49000 and commit Y2")
const CITY_LINE = Number(process.env.CITY_LINE ?? 49000);

test('FH11: every cap, a game stamp in the layout\'s band or ids, a band on a missing field, stamps reaching L − L/N, a pad too high: refused by name, before work', () => {
    const fx = F.streetFixture();
    const c0 = { x: 0n, z: 0n };
    const lay = (recipe, extra = {}) => F.makeLayout(city, { ...fx, recipe: { ...fx.recipe, ...recipe }, ...extra });
    const roadsCapped = lay({ caps: { roads: 10 } });
    assert.throws(() => roadsCapped.cell(c0), /column \(0, 0\) is given \d+ road points, above caps\.roads \(10\); give fewer pieces or raise the cap/);
    assert.equal(roadsCapped.stats.heights, 0);
    const propsCapped = lay({ caps: { props: 5 } });
    assert.throws(() => propsCapped.cell(c0), /column \(0, 0\) has \d+ prop candidates, above caps\.props \(5\); thin the rules or raise the cap/);
    assert.equal(propsCapped.stats.heights, 0);
    const stampAt = (priority, id) => lay({}, { groundStamps: () => [{ id, priority, anchor: c0, shape: { kind: 'disc', x: 650, z: 180, radius: 50 }, falloff: 5, op: 'flatten', amount: 52 }] });
    assert.throws(() => stampAt(1000, 1).cell(c0), /the game's stamp 1 in column \(0, 0\) has priority 1,000, not below the layout's 1,000; lower it, or raise recipe\.priority/);
    assert.throws(() => stampAt(0, 2147483650).cell(c0), /the game's stamp 2147483650 in column \(0, 0\) uses the layout's ids, 2\^31 and above/);
    assert.throws(() => lay({ along: [{ ...fx.recipe.along[0], where: [{ field: 'wetland', to: 1 }] }] }), /along\[0\] bands on field 'wetland'; the layout has height, slope, and no game fields/);
    // the recipe's own checks (§6.11's last row)
    const bad = (recipe, re) => assert.throws(() => city.checkLayoutRecipe({ ...fx.recipe, ...recipe }, fx.groundRecipe), re);
    bad({ format: 2 }, /format 2 is not 1/);
    bad({ along: [{ ...fx.recipe.along[1], offset: [0.1, 0.4] }] }, /along\[0\]\.offset\[0\] 0\.1 m is below its kinds' largest radius plus 1 mm, 0\.101 m/);
    bad({ along: [{ ...fx.recipe.along[1], spacing: 0.2, jitter: 0 }] }, /spacing·\(1 − jitter\), 0\.2 m, is below twice its kinds' largest radius plus 1 mm, 0\.201 m/);
    bad({ along: [fx.recipe.along[0], { ...fx.recipe.along[1], id: 7 }] }, /along\[1\]\.id 7 repeats along\[0\]'s/);
    bad({ along: [{ ...fx.recipe.along[0], kinds: [{ kind: 9, weight: 1 }] }] }, /names prop kind 9; the recipe has 3 props/);
    bad({ caps: { houses: 3 } }, /caps\.houses is not a cap/);
    // frontage (F2): its recipe checks, each by name (§10)
    const f0 = fx.recipe.frontage[0], front = f => ({ frontage: [{ ...f0, ...f }] });
    bad({ frontage: [{}] }, /frontage\[0\]\.id undefined is not a u32/);
    bad(front({ pad: { ...f0.pad, step: 0.3 } }), /LayoutRecipe: frontage\[0\]\.pad\.step 0\.3 is not a power of two from 2\^-6 to 8 m\./);
    bad(front({ pad: { ...f0.pad, margin: 0.5 } }), /LayoutRecipe: frontage\[0\]\.pad\.margin 0\.5 m is below √2·s_K \+ 1 mm, 1\.415 m, for the ground's finest spacing of 1 m\./);
    bad(front({ pad: { ...f0.pad, falloff: 600 }, sideGap: 602, setback: [602, 602], depth: 612 }),
        /LayoutRecipe: frontage\[0\]'s pad for kind 0 may reach 607\.045 m past the column it stands in; a layout stamp must stay within 496 m of its owner's column \(L less the ground's halo, 16 m\); shrink the kind, its margin or its falloff\./);
    // K3's limit at its boundary, L − L/N by the test's own reckoning: a pad reaching 1 mm short of it past its column is
    // accepted, 1 mm past it refused
    const limit = fx.groundRecipe.cellSize - fx.groundRecipe.cellSize / fx.groundRecipe.tileQuads, c = Math.sqrt((4.8 / 2 + 1.42) ** 2 + (9 / 2 + 1.42) ** 2);
    const reaching = r => { const falloff = r - c, s = 1.42 + falloff + 0.002; return front({ kinds: [{ kind: 0, weight: 1 }], pad: { ...f0.pad, falloff }, sideGap: s, setback: [s, s], depth: s + 9 }); };
    assert.doesNotThrow(() => city.checkLayoutRecipe({ ...fx.recipe, ...reaching(limit - 0.001) }, fx.groundRecipe), 'a pad 1 mm short of L − L/N refused');
    bad(reaching(limit + 0.001), new RegExp(`may reach ${limit}\\.001 m past the column it stands in; a layout stamp must stay within ${limit} m of its owner's column`));
    bad(front({ kinds: [{ kind: 9, weight: 1 }] }), /LayoutRecipe: frontage\[0\] names kind 9; the recipe has 2 kinds\./);
    bad(front({ sideGap: 2 }), /LayoutRecipe: frontage\[0\]\.sideGap 2 m is below margin \+ falloff \+ gap plus 1 mm, 2\.421 m; neighbouring lots' reaches would meet along the road\./);
    bad(front({ setback: [2, 4.5] }), /LayoutRecipe: frontage\[0\]\.setback\[0\] 2 m is below margin \+ falloff \+ gap plus 1 mm, 2\.421 m; its pad would reach into its road\./);
    bad({ kinds: [{ ...fx.recipe.kinds[0], door: 3 }, fx.recipe.kinds[1]] }, /LayoutRecipe: kinds\[0\]\.door 3 m lies beyond its front's half-width, 2\.4 m\./);
    bad({ caps: { lots: 134217729 } }, /caps\.lots 134,217,729 is above 2\^27, the stamps a column can number/);
    assert.throws(() => lay(front({ where: [{ field: 'wetland', to: 1 }] })), /Layout: frontage\[0\] bands on field 'wetland'; the layout has height, slope, and no game fields/);
    const lotsCapped = lay({ caps: { lots: 10 } });
    assert.throws(() => lotsCapped.cell(c0), /Layout\.cell: column \(0, 0\) has [\d,]+ lot candidates, above caps\.lots \(10\); thin the rules or raise the cap\./);
    assert.equal(lotsCapped.stats.heights, 0);
    // a pad too high, and ground beyond 2^17 m under a pad: refused with the record that needs them
    const high = lay({}, { lines: [{ line: { id: 5, rank: 0, kind: 0, anchor: c0, width: 12, points: new Float64Array([30, 200000, 100, 1430, 200000, 100]) } }] });
    assert.throws(() => high.cell(c0), /Layout: lot \(road 5, (right|left), rule 20, k -?\d+\) needs a pad at 199,999 m, beyond 2\^17 m\./);
    const deep = lay({}, { groundRecipe: { ...fx.groundRecipe, base: 140000 }, groundStamps: () => [] });
    assert.throws(() => deep.cell(c0), /Layout: lot \(road \d+, (right|left), rule 20, k -?\d+\)'s pad meets column \(-?\d+, -?\d+\), whose ground spans \[140,000, 140,000\] m, beyond ±2\^17 m/);
    // roads (§10)
    const A = { x: 0n, z: 0n }, P = new Float64Array([0, 0, 0, 10, 0, 0]);
    const road = { id: 12, rank: 0, kind: 0, anchor: A, from: 0, step: 10, points: P, span: [0, 10], width: 8 };
    assert.throws(() => city.checkRoad({ ...road, step: 0 }), /Road 12: step 0 is not a positive number of metres\./);
    assert.throws(() => city.checkRoad({ ...road, points: new Float64Array(15000) }), /Road 12: 5,000 points; a piece holds 2 to 4,096; give it as pieces that share its id, its s and its span\./);
    assert.throws(() => city.checkRoad({ ...road, points: new Float64Array([0, 0, 0, 0, 1, 0]) }), /Road 12: points 0 and 1 have the same x and z; a road's frame needs a direction\./);
    assert.throws(() => city.roadFromPolyline({ ...road, points: new Float64Array([1, 2, 3]) }), /roadFromPolyline: road 12 has 1 point; a road needs 2\./);
    assert.throws(() => city.roadFromPolyline({ ...road }, { resample: 0 }), /roadFromPolyline: road 12: resample 0 is not a positive number of metres\./);
    const wide = lay({}, { lines: [{ line: { id: 5, rank: 0, kind: 0, anchor: A, width: 30, points: P } }] });
    assert.throws(() => wide.cell(A), /Road 5: width 30 m is above the recipe's maxRoadWidth, 16 m\./);
    const twoSpans = new city.Layout({ recipe: fx.recipe, seed: fx.seed, ground: { recipe: fx.groundRecipe, stamps: fx.groundStamps },
        roads: () => [{ ...road, id: 4 }, { ...road, id: 4, from: 10, span: [0, 30] }] });
    assert.throws(() => twoSpans.cell(A), /RoadSource: road 4's pieces give two spans, \[0, 10\] and \[0, 30\]\./);
    // settlements and lanes (F3): their recipe checks by name (§10), the clearance as decided on 2026-12-06
    const W = F.windingFixture([F.SITES[0]]), l0 = W.recipe.lanes[0], s0 = W.recipe.settlements[0];
    const wbad = (recipe, re) => assert.throws(() => city.checkLayoutRecipe({ ...W.recipe, ...recipe }, W.groundRecipe), re);
    const lane = l => ({ lanes: [{ ...l0, ...l }] }), settle = s => ({ settlements: [{ ...s0, ...s }] });
    wbad(lane({ clearance: 7 }), /LayoutRecipe: lanes\[0\]\.clearance 7 m is below width\/2 \+ falloff \+ the lane rules' largest falloff plus 1 mm, 8\.001 m; two lanes' beds could meet\./);
    assert.doesNotThrow(() => city.checkLayoutRecipe({ ...W.recipe, ...lane({ clearance: 8.001 }) }, W.groundRecipe), 'the least clearance refused');
    // least (Q11): from 2·step (16 m) to the longest walk, floor(300/8)·8 = 296 m
    wbad(lane({ least: 15.999 }), /LayoutRecipe: lanes\[0\]\.least 15\.999 is not from 2·step, 16 m, to the longest walk, 296 m\./);
    wbad(lane({ least: 296.001 }), /LayoutRecipe: lanes\[0\]\.least 296\.001 is not from 2·step, 16 m, to the longest walk, 296 m\./);
    wbad(lane({ least: NaN }), /lanes\[0\]\.least NaN is not/);
    for (const least of [16, 296, undefined]) assert.doesNotThrow(() => city.checkLayoutRecipe({ ...W.recipe, ...lane({ least }) }, W.groundRecipe), `least ${least} refused`);
    // draft 1's check, width + falloff (7 m), accepted clearance 7: FS3 saw two beds overlap by 0.79 m there
    // F is the largest falloff among the rules: a second rule with a 5 m falloff raises the first's least clearance
    assert.doesNotThrow(() => city.checkLayoutRecipe({ ...W.recipe, ...lane({ clearance: 9 }) }, W.groundRecipe));
    wbad({ lanes: [{ ...l0, clearance: 9 }, { ...l0, id: 42, falloff: 5, clearance: 20 }] }, /LayoutRecipe: lanes\[0\]\.clearance 9 m is below width\/2 \+ falloff \+ the lane rules' largest falloff plus 1 mm, 10\.001 m/);
    wbad(lane({ step: 3 }), /LayoutRecipe: lanes\[0\]\.step 3 is not a power of two from 2 to 32 m\./);
    wbad(lane({ width: 16 }), /LayoutRecipe: lanes\[0\]: width \+ 2·falloff, 22 m, is above the recipe's maxRoadWidth, 20 m; a lane is a road, its bed included\./);
    wbad(lane({ turn: [1, 0.1] }), /LayoutRecipe: lanes\[0\]\.turn must be a unit vector \(cos, sin\) within 2\^-20\./);
    wbad(lane({ turns: 4 }), /LayoutRecipe: lanes\[0\]\.turns 4 is not 0 to 3\./);
    wbad(lane({ spread: 0 }), /LayoutRecipe: lanes\[0\]\.spread 0 is not in \(0, 1\]\./);
    wbad(lane({ paint: 4 }), /LayoutRecipe: lanes\[0\]\.paint 4 is not a material index 0–3\./);
    wbad(lane({ length: 40000, step: 8 }), /LayoutRecipe: lanes\[0\]: length 40,000 m takes 5,000 steps of 8 m; a lane holds at most 4,095\./);
    // K3 for a lane's bed: length + width/2 + falloff against L − L/N (1,008 m at 1,024 m cells), at its boundary
    const bedLimit = W.groundRecipe.cellSize - W.groundRecipe.cellSize / W.groundRecipe.tileQuads;
    assert.doesNotThrow(() => city.checkLayoutRecipe({ ...W.recipe, ...lane({ length: bedLimit - 5 - 0.001 }) }, W.groundRecipe), 'a bed 1 mm short of L − L/N refused');
    wbad(lane({ length: bedLimit - 5 + 0.001 }), /LayoutRecipe: lanes\[0\]'s bed may reach 1,008\.001 m past the column it starts in; a layout stamp must stay within 1,008 m of its owner's column \(L less the ground's halo, 16 m\); shorten it\./);
    wbad(settle({ extent: [300, 200] }), /LayoutRecipe: settlements\[0\]\.extent must be two half-lengths in metres, 0 < extent\[0\] ≤ extent\[1\]\./);
    wbad(settle({ lanes: 3 }), /LayoutRecipe: settlements\[0\]\.lanes 3 names no lane rule; the recipe has 1\./);
    wbad({ settlements: [s0, { ...s0 }] }, /LayoutRecipe: settlements\[1\]\.id 31 repeats settlements\[0\]'s; ids salt the hashes\./);
    assert.throws(() => F.makeLayout(city, { ...W, recipe: { ...W.recipe, ...settle({ where: [{ field: 'wetland', to: 1 }] }) } }), /Layout: settlements\[0\] bands on field 'wetland'/);
    // a site beyond the rules' half-lengths, which the reach counts; a site naming no rule
    const sited = site => F.makeLayout(city, { ...W, places: [{ anchor: F.SITES[0], site: { id: 1, road: 100, s: 1500, extent: 200, rule: 0, ...site } }] });
    assert.throws(() => sited({ extent: 400 }).cell(c0), /SiteSource: site 1: extent 400 m is not in \(0, 250\], the settlement rules' largest half-length, which the reach counts\./);
    assert.throws(() => sited({ rule: 2 }).cell(c0), /SiteSource: site 1: rule 2 names no settlement rule; the recipe has 1\./);
    // the caps, before any walk or band
    const wlay = recipe => F.makeLayout(city, { ...W, recipe: { ...W.recipe, ...recipe } });
    const near = { x: 1n, z: -1n };
    const lanesCapped = wlay({ caps: { lanes: 2 } });
    assert.throws(() => lanesCapped.cell(near), /Layout\.cell: column \(1, -1\) has \d+ lane starts, above caps\.lanes \(2\); thin the rules or raise the cap\./);
    assert.equal(lanesCapped.stats.steps + lanesCapped.stats.lanes, 0, 'lanes walked before the lanes cap');
    const settleCapped = wlay({ caps: { settlements: 1 } });
    assert.throws(() => settleCapped.cell(near), /Layout\.cell: column \(1, -1\) has \d+ settlement candidates, above caps\.settlements \(1\); thin the rules or raise the cap\./);
    assert.equal(settleCapped.stats.heights, 0, 'heights read before the settlements cap');
});

test('FH14: the lattice against an independent reference: the index at every breakpoint and one ulp either side; each place\'s prop where the formula puts it', async () => {
    const I = await internals();
    let checked = 0;
    for (const q of [0.25, 2.5, 4, 50]) {
        for (const j of [0, 0.3, 0.99]) {
            const lat = new I.Lattice(0x2545f491, I.TAG.ALONG_BREAK, 3, I.gameRoadWords(17), q, j);
            const far = Math.floor(1099511627776 / q);
            for (const base of [0, far - 200, -far]) {
                for (let k = base - 100; k <= base + 100; k++) {
                    const b = lat.b(k);
                    assert.ok(b < lat.b(k + 1), `b_k not increasing at k ${k}, q ${q}, j ${j}`);
                    assert.equal(b, q * (k + j * (refUnit(0x2545f491, 'ABRK', 3, 17, -1, k) - 0.5)), `b_k off the reference at k ${k}`);
                    assert.equal(lat.index(b), k, `index(b_k) at k ${k}, q ${q}, j ${j}`);
                    assert.equal(lat.index(nextDown(b)), k - 1, `index one ulp below b_k at k ${k}, q ${q}, j ${j}`);
                    assert.equal(lat.index(nextUp(b)), k, `index one ulp above b_k at k ${k}, q ${q}, j ${j}`);
                    checked++;
                }
            }
        }
    }
    // the street's bollards on road 10 (site A, a straight street along x from x = 30 at z = 100, in exact pieces of 100 m):
    // rule 8, spacing 4, jitter 0.1, right side, offset [0.25, 0.4] beyond the edge of a 12 m street
    const fx = F.streetFixture(), seed = fx.seed, L = fx.L;
    const layout = F.makeLayout(city, fx);
    let bollards = 0;
    for (const cx of [0n, 1n, 2n]) {
        for (const p of layout.cell({ x: cx, z: 0n }).props) {
            if (p.key.road.road !== 10 || p.key.rule !== 8) continue;
            const k = p.key.k, c = 4 * ((k + 0.5) + 0.1 * (refUnit(seed, 'ABRK', 8, 10, -1, k) - 0.5));
            let f = 0, i = 0;
            while (f + 100 <= c && i < 13) { f = f + 100; i++; }    // the piece of the largest from ≤ c: exact cumulative 100s
            const v = (c - f) / 100, px = (30 + 100 * i) + v * 100;
            const off = (6 + 0.25) + refUnit(seed, 'AOFF', 8, 10, 0, k) * (0.4 - 0.25);
            const x = px + (1 * off) * -0, z = 100 + (1 * off) * 1;
            const fx0 = Math.floor(x / L);
            assert.equal(BigInt(fx0), cx, `bollard ${k}'s owner`);
            assert.equal(p.x, x - fx0 * L, `bollard ${k}'s x`);
            assert.equal(p.z, z, `bollard ${k}'s z`);
            assert.deepEqual(p.front, [0, -1], `bollard ${k}'s front`);
            assert.equal(p.seed, refHash(seed, [ascii('ASED'), 8, 10, -1, -1, -1, -1, 0, k >>> 0, Math.floor(k / 4294967296)]), `bollard ${k}'s seed`);
            bollards++;
        }
    }
    assert.ok(bollards > 200, `only ${bollards} bollards checked`);
    console.log(`        FH14: ${checked} breakpoints, ${bollards} bollards against the reference`);
});

test('FH17: roadFromPolyline on 1,000 random polylines, exact and resampled at four steps; a 23 km line in 2, 3 and 6 pieces', () => {
    const fails = { exactPoints: 0, exactS: 0, resampleEnds: 0, resampleJoin: 0, onLine: 0, deviationLow: 0, deviationHigh: 0 };
    let worst = 0;
    const A = { x: 0n, z: 0n };
    const u = (i, k) => refHash(0x51c17e5, [i, k]) / 4294967296;
    const near = (pts, x, z) => { let d = Infinity; for (let k = 0; k + 1 < pts.length / 3; k++) d = Math.min(d, segDist(x, z, pts[3 * k], pts[3 * k + 2], pts[3 * k + 3], pts[3 * k + 5])); return d; };
    const sample = (pts, per) => { const o = []; for (let k = 0; k + 1 < pts.length / 3; k++) for (let m = 0; m <= per; m++) { const t = m / per; o.push([pts[3 * k] + t * (pts[3 * k + 3] - pts[3 * k]), pts[3 * k + 2] + t * (pts[3 * k + 5] - pts[3 * k + 2])]); } return o; };
    const joined = pieces => { const all = []; pieces.forEach((pc, i) => { for (let k = i === 0 ? 0 : 3; k < pc.points.length; k++) all.push(pc.points[k]); }); return Float64Array.from(all); };
    const check = (P, from) => {
        const n = P.length / 3;
        const ex = city.roadFromPolyline({ id: 1, rank: 0, kind: 0, anchor: A, points: P, width: 8, from });
        let f = from;
        for (let k = 0; k + 1 < n; k++) {
            const pc = ex.pieces[k];
            for (let c = 0; c < 6; c++) if (!Object.is(pc.points[c], P[3 * k + c])) fails.exactPoints++;
            const dx = P[3 * k + 3] - P[3 * k], dz = P[3 * k + 5] - P[3 * k + 2];
            if (!Object.is(pc.from, f)) fails.exactS++;
            f = f + Math.sqrt(dx * dx + dz * dz);
            if (k + 1 < ex.pieces.length && !Object.is(pc.from + (pc.points.length / 3 - 1) * pc.step, ex.pieces[k + 1].from)) fails.exactS++;
        }
        for (const q of [0.5, 2, 4, 16]) {
            const rs = city.roadFromPolyline({ id: 1, rank: 0, kind: 0, anchor: A, points: P, width: 8 }, { resample: q });
            const first = rs.pieces[0], last = rs.pieces[rs.pieces.length - 1], m = last.points.length;
            for (let c = 0; c < 3; c++) if (!Object.is(first.points[c], P[c]) || !Object.is(last.points[m - 3 + c], P[3 * n - 3 + c])) fails.resampleEnds++;
            for (let k = 0; k + 1 < rs.pieces.length; k++) {
                const a = rs.pieces[k], b = rs.pieces[k + 1], na = a.points.length;
                if (!Object.is(a.from + (na / 3 - 1) * a.step, b.from)) fails.resampleJoin++;
                for (let c = 0; c < 3; c++) if (!Object.is(a.points[na - 3 + c], b.points[c])) fails.resampleJoin++;
            }
            const out = joined(rs.pieces), qp = first.step;
            for (let k = 0; k < out.length; k += 3) if (near(P, out[k], out[k + 2]) > 1e-6) fails.onLine++;
            let far = 0;
            for (const [x, z] of sample(P, 100)) far = Math.max(far, near(out, x, z));
            for (const [x, z] of sample(out, 4)) far = Math.max(far, near(P, x, z));
            if (far > rs.deviation + 1e-9) fails.deviationLow++;
            if (rs.deviation > qp / 2 + 1e-9) fails.deviationHigh++;
            worst = Math.max(worst, rs.deviation / (qp / 2));
        }
    };
    for (let i = 0; i < 1000; i++) {
        // uneven segments, sharp corners and a hairpin now and then; turns through literal rotations (exact operations)
        const n = 3 + Math.floor(20 * u(i, 0)), P = new Float64Array(3 * n);
        let x = 1000 * (u(i, 1) - 0.5), z = 1000 * (u(i, 2) - 0.5), hx = 1, hz = 0;
        for (let k = 0; k < n; k++) {
            P[3 * k] = x; P[3 * k + 1] = 50 * u(i, 10 + k); P[3 * k + 2] = z;
            const turns = u(i, 100 + k) < 0.1 ? 29 : Math.floor(16 * u(i, 200 + k)) - 8;      // 2.9 rad: a hairpin
            for (let t = 0; t < Math.abs(turns); t++) { const sg = turns > 0 ? 1 : -1, c = 0.9950041652780258, s = 0.09983341664682815 * sg; [hx, hz] = [hx * c - hz * s, hx * s + hz * c]; }
            const len = u(i, 300 + k) < 0.2 ? 0.5 + 2 * u(i, 400 + k) : 5 + 75 * u(i, 500 + k);
            x = x + len * hx; z = z + len * hz;
        }
        check(P, 100 * i);
    }
    // a 23.4 km line (22.2 km across): more than 4,096 points resampled at 4 m, so pieces must join
    const n = 600, P = new Float64Array(3 * n);
    for (let k = 0; k < n; k++) { P[3 * k] = 37 * k; P[3 * k + 2] = 200 * (((k % 36) - 18) * ((k % 36) - 18)) / 324; }
    const long = city.roadFromPolyline({ id: 9, rank: 0, kind: 0, anchor: A, points: P, width: 8 }, { resample: 4 });
    assert.ok(long.pieces.length >= 2, 'the long line made one piece');
    // and at 2 m and 1 m: 3 and 6 pieces, where a `from` taken from the line's start, not the piece before, would drift
    const lines = [long, ...[2, 1].map(q => city.roadFromPolyline({ id: 9, rank: 0, kind: 0, anchor: A, points: P, width: 8, from: 1234.5 }, { resample: q }))];
    assert.deepEqual(lines.map(rs => rs.pieces.length), [2, 3, 6], 'the long line\'s pieces at 4, 2 and 1 m');
    for (const rs of lines) {
        for (let k = 0; k + 1 < rs.pieces.length; k++) {
            const a = rs.pieces[k], b = rs.pieces[k + 1];
            if (!Object.is(a.from + (a.points.length / 3 - 1) * a.step, b.from)) fails.resampleJoin++;
        }
        const z = rs.pieces[rs.pieces.length - 1];
        if (!Object.is(z.from + (z.points.length / 3 - 1) * z.step, z.span[1])) fails.resampleJoin++;
    }
    // Nekobin's route is not read here: the library's tests read no other repository. FS1's spike resampled it at 4 m
    // (test/spikes/city/fs1; its deviation 8.6 mm).
    console.log(`        FH17: 1,000 polylines, worst deviation ${worst.toFixed(3)} of q′/2; a ${(lineLength(P) / 1000).toFixed(1)} km line in ${long.pieces.length} pieces at 4 m`);
    assert.deepEqual(fails, { exactPoints: 0, exactS: 0, resampleEnds: 0, resampleJoin: 0, onLine: 0, deviationLow: 0, deviationHigh: 0 });
});

function lineLength(P) {
    let l = 0;
    for (let k = 3; k < P.length; k += 3) l += Math.hypot(P[k] - P[k - 3], P[k + 2] - P[k - 1]);
    return l;
}

function segDist(px, pz, ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
    let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    const cx = ax + t * dx - px, cz = az + t * dz - pz;
    return Math.sqrt(cx * cx + cz * cz);
}
