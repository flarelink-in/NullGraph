// FS3, lanes (docs/city-design.md §12), before F3: walks over S11's hills. Settlements along its two roads (its two
// sites and the generated ones), lane starts kept by density, each lane walked greedily over h₀ (§6.8) and cut in one
// round, under several lane rules. Measures a lane's time and heights read, its steps, how lanes end (the share ending
// in a field), the lane candidates a column is given (the cap) and a column's cold cost, that a column's own lanes come
// out the same from its lanes alone, and, for Q7, a least-cost path between each lane's own two ends. Draws pictures
// from above with the ground's shading.
//
// Runs in a worker thread (run.mjs). Imports the library's dist/terrain.js (through FS1's ground reader): run
// `npm run build:lib` first.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { frameAt, pointSegment, segmentsOf } from '../lib/city.js';
import { columnsOf, hills } from '../lib/fixtures.js';
import { byPrecedence, bedOf, cutInOneRound, density, laneStarts, leastCost, segSeg, settlementsOn, stopsFor, walk } from '../lib/lanes.js';
import { groundReader } from '../fs1/work.js';
import * as terrain from '../../../../dist/terrain.js';
import { copy, disc, heightGrid, line, png, rect, shaded } from './picture.js';

const now = () => performance.now();
/** A turn as the game gives it: a unit vector (cos, sin). The game's data, so Math.cos is the fixture's. */
const deg = (a) => [Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180)];

/** One settlement rule on both roads' kinds, its lanes the rule below; the fixture's two sites take it too. */
const SETTLEMENTS = [{ id: 1, roads: [0, 1], spacing: 1800, jitter: 0.5, keep: 0.6, extent: [150, 250], lanes: 0 }];

/** The draft lane: §8's numbers (300 m at 8 m steps, five headings a step), a rural track's width and bed. */
const BASE = Object.freeze({
    id: 1, kind: 2, rank: 2, spacing: 50, jitter: 0.6, keep: 0.9, sides: 0, width: 4, falloff: 3, paint: 1,
    step: 8, length: 300, turn: deg(10), turns: 2, spread: 0.4, slope: 0.15, cost: { slope: 8, turn: 0.05, away: 0.4 }, clearance: 9,
});

/** The rules compared: each a change to the proposed one. */
export const SETS = [
    { name: 'draft', why: "§8's: 300 m at 8 m steps, turns 2 of 10°, spread 0.4, slope 0.15, spacing 50, clearance 9", rule: {} },
    { name: 'straight', why: 'no turns: each lane runs straight out, the grade limit only', rule: { turns: 0, cost: { slope: 0, turn: 0, away: 1 } } },
    { name: 'gentle', why: 'one turn of 10° either way, spread 0.5', rule: { turns: 1, spread: 0.5, cost: { slope: 6, turn: 0.05, away: 0.5 } } },
    { name: 'winding', why: 'three turns of 15°, spread 0.2, slope weighed more', rule: { turns: 3, turn: deg(15), spread: 0.2, cost: { slope: 12, turn: 0.03, away: 0.2 } } },
    { name: 'level', why: 'the draft with slope 0.08', rule: { slope: 0.08 } },
    { name: 'step 4', why: 'the draft at 4 m steps', rule: { step: 4 } },
    { name: 'step 16', why: 'the draft at 16 m steps', rule: { step: 16 } },
    { name: 'dense', why: 'the draft with spacing 25 and keep 1', rule: { spacing: 25, keep: 1 } },
    { name: 'fine turns', why: 'the draft with turns 3 of 5°', rule: { turns: 3, turn: deg(5) } },
    { name: 'clearance 7', why: "the draft at the least clearance §6.8's check accepts, width + falloff", rule: { clearance: 7 } },
    { name: 'spacing 100', why: 'the draft with spacing 100 alone', rule: { spacing: 100 } },
    { name: 'proposed', why: 'the draft with spacing 100, clearance 12, spread 0.5, turn 0.1, away 0.5', rule: { spacing: 100, clearance: 12, spread: 0.5, cost: { slope: 8, turn: 0.1, away: 0.5 } } },
    { name: 'squared', why: 'the draft weighing grade² (cost.slope 35), turn 0.1, away 0.5', rule: { squared: true, cost: { slope: 35, turn: 0.1, away: 0.5 } } },
    { name: 'squared spaced', why: 'squared, with the proposed spacing 100 and clearance 12', rule: { squared: true, spacing: 100, clearance: 12, cost: { slope: 35, turn: 0.1, away: 0.5 } } },
];

/**
 * The least gap between two kept lanes' beds: their centrelines' least distance less both beds' reach from their own
 * (width/2 + falloff each). Below 0 the beds overlap. Lanes' segments by pairs, culled by box.
 */
function bedGap(ok) {
    let least = Infinity;
    for (let p = 0; p < ok.length; p++) {
        for (let q = p + 1; q < ok.length; q++) {
            const a = ok[p], b = ok[q], reach = a.rule.width / 2 + a.rule.falloff + b.rule.width / 2 + b.rule.falloff;
            const A = a.box, B = b.box, d0 = least + reach;
            if (A[1] < B[0] - d0 || B[1] < A[0] - d0 || A[3] < B[2] - d0 || B[3] < A[2] - d0) continue;
            for (let i = 0; i < a.kept; i++) {
                for (let k = 0; k < b.kept; k++) {
                    const d = segSeg(a.pts[3 * i], a.pts[3 * i + 2], a.pts[3 * i + 3], a.pts[3 * i + 5], b.pts[3 * k], b.pts[3 * k + 2], b.pts[3 * k + 3], b.pts[3 * k + 5]);
                    least = Math.min(least, d - reach);
                }
            }
        }
    }
    return least;
}

/** The share of kept lanes' points, past their first `d` metres, within `d` of another kept lane: lanes alongside. */
function alongside(ok, d = 25) {
    let near = 0, all = 0;
    for (const a of ok) {
        for (let i = 0; i <= a.kept; i++) {
            if (i * a.rule.step < d) continue;
            all++;
            const x = a.pts[3 * i], z = a.pts[3 * i + 2];
            let found = false;
            for (const b of ok) {
                if (b === a || found) continue;
                const bb = b.box;
                if (x < bb[0] - d || x > bb[1] + d || z < bb[2] - d || z > bb[3] + d) continue;
                for (let k = 0; k < b.kept && !found; k++) found = pointSegment(x, z, b.pts[3 * k], b.pts[3 * k + 2], b.pts[3 * k + 3], b.pts[3 * k + 5]) < d;
            }
            if (found) near++;
        }
    }
    return all ? near / all : 0;
}

const ENDS = ['length', 'blocked', 'origin road', 'road', 'reserve', 'lane', 'phantom'];
const END_COLOUR = {
    length: [40, 90, 230], blocked: [225, 35, 35], 'origin road': [245, 140, 20], road: [245, 200, 30],
    reserve: [205, 40, 205], lane: [250, 250, 250], phantom: [255, 240, 0],
};

const stats = (xs) => {
    if (xs.length === 0) return { n: 0, min: 0, mean: 0, median: 0, p90: 0, max: 0 };
    const s = [...xs].sort((a, b) => a - b);
    return { n: s.length, min: s[0], mean: s.reduce((a, b) => a + b, 0) / s.length, median: s[Math.floor(s.length / 2)], p90: s[Math.floor(0.9 * (s.length - 1))], max: s[s.length - 1] };
};
const key = (st) => `${st.road.id}/${st.side}/${st.j}`;

/** Walk every start (in precedence order), timing each and counting its reads; then the one-round cut. */
function walkAll(starts, rule, h, counter, stops) {
    const lanes = [];
    for (const st of starts) {
        const r0 = counter.reads, t0 = now();
        const w = walk(st, rule, h, stops);
        lanes.push({ ...w, start: st, rule, key: key(st), ms: now() - t0, reads: counter.reads - r0 });
    }
    const t0 = now();
    cutInOneRound(lanes);
    return { lanes, cutMs: now() - t0 };
}

/** The distance from a point to a column's square. */
function toSquare(x, z, cx, cz, L) {
    const ex = Math.max(cx * L - x, 0, x - (cx + 1) * L), ez = Math.max(cz * L - z, 0, z - (cz + 1) * L);
    return Math.sqrt(ex * ex + ez * ez);
}

/** A walk's own cost along its first `n` steps, as the least-cost path weighs a move: length × (1 + w·grade). */
function walkCost(a, n, w) {
    let c = 0;
    for (let i = 0; i < n; i++) {
        const P = a.pts, dx = P[3 * i + 3] - P[3 * i], dz = P[3 * i + 5] - P[3 * i + 2], len = Math.sqrt(dx * dx + dz * dz);
        c += len * (1 + (w * Math.abs(P[3 * i + 4] - P[3 * i + 1])) / len);
    }
    return c;
}

export async function runFS3({ pictures = true, sets = SETS.map(s => s.name), pick = 'proposed', windows: windowCount = Infinity, cache = null } = {}) {
    const started = new Date().toISOString(), t0 = now();
    const fx = hills(terrain);
    const L = fx.L, seed = fx.ground.seed;
    const h0 = groundReader(fx.ground, L, 'height');
    const counter = { reads: 0 };
    const h = (x, z) => { counter.reads++; return h0(x, z); };
    const roads = [...fx.roads].sort((a, b) => a.rank - b.rank || a.id - b.id);
    const sites = fx.sites.map(s => ({ ...s, rule: 0 }));

    // settlements, once: they do not depend on the lane rule
    const settlements = new Map();
    for (const road of roads) settlements.set(road.id, settlementsOn(seed, road, SETTLEMENTS, sites));
    const settlementRows = [];
    for (const road of roads) for (const st of settlements.get(road.id).list) settlementRows.push({ road: road.id, s: st.s, e: st.e, generated: st.generated });

    // a warm-up, untimed: the proposed rule over the whole roads
    {
        const rule = { ...BASE };
        const starts = roads.flatMap(road => laneStarts(seed, road, rule, 0, settlements.get(road.id).list, SETTLEMENTS)).filter(s => s.kept).sort(byPrecedence);
        walkAll(starts, rule, h, counter, stopsFor(fx.roads, fx.reserves, rule));
    }

    const results = [], byName = new Map();
    for (const set of SETS.filter(s => sets.includes(s.name))) {
        const rule = { ...BASE, ...set.rule, cost: { ...BASE.cost, ...(set.rule.cost ?? {}) } };
        const places = roads.flatMap(road => laneStarts(seed, road, rule, 0, settlements.get(road.id).list, SETTLEMENTS));
        const starts = places.filter(s => s.kept).sort(byPrecedence);
        const stops = stopsFor(fx.roads, fx.reserves, rule);
        const r0 = counter.reads, tw = now();
        const { lanes, cutMs } = walkAll(starts, rule, h, counter, stops);
        const wholeMs = now() - tw, wholeReads = counter.reads - r0;
        const ok = lanes.filter(a => a.ok);

        // how lanes end, and why the dropped ones were
        const ends = Object.fromEntries(ENDS.map(e => [e, ok.filter(a => a.ends === e).length]));
        const dropped = { 'walk under 2 steps': lanes.filter(a => !a.ok && a.steps < 2).length, 'cut under 2 steps': lanes.filter(a => !a.ok && a.steps >= 2).length };
        const droppedWalkEnds = Object.fromEntries(ENDS.map(e => [e, lanes.filter(a => !a.ok && a.steps < 2 && a.end === e).length]).filter(([, v]) => v > 0));

        // the beds' grades, after the smoothing
        let bedGrade = 0, rawGrade = 0;
        for (const a of ok) {
            const bed = bedOf(a, 0, 0), P = bed.shape.points;
            for (let i = 0; i + 1 < P.length; i++) {
                const len = Math.sqrt((P[i + 1].x - P[i].x) ** 2 + (P[i + 1].z - P[i].z) ** 2);
                bedGrade = Math.max(bedGrade, Math.abs(P[i + 1].y - P[i].y) / len);
                rawGrade = Math.max(rawGrade, Math.abs(a.pts[3 * i + 4] - a.pts[3 * i + 1]) / len);
            }
        }

        // per column: the lane candidates and walks within 3ℓ + c of its square, walked cold; its own lanes compared
        const ell = rule.length + rule.width / 2 + rule.falloff, c = rule.clearance, far = 3 * ell + c;
        const whole = new Map(lanes.map(a => [a.key, a]));
        const columns = [];
        for (const [cx, cz] of columnsOf(fx)) {
            const placesNear = places.filter(st => toSquare(st.x, st.z, cx, cz, L) <= far).length;
            const near = starts.filter(st => toSquare(st.x, st.z, cx, cz, L) <= far);
            const q0 = counter.reads, tc = now();
            const own = walkAll(near, rule, h, counter, stops);
            const ms = now() - tc, reads = counter.reads - q0;
            let meeting = 0, mismatches = 0;
            for (const a of own.lanes) {
                if (toSquare(a.start.x, a.start.z, cx, cz, L) > ell) continue;
                meeting++;
                const b = whole.get(a.key);
                let same = b && b.kept === a.kept && b.ok === a.ok;
                for (let i = 0; same && i < 3 * (a.kept + 1); i++) same = Object.is(a.pts[i], b.pts[i]);
                if (!same) mismatches++;
            }
            columns.push({ column: [cx, cz], places: placesNear, walks: near.length, ms, reads, meeting, mismatches });
        }

        const row = {
            name: set.name, why: set.why, rule,
            places: places.length, walks: starts.length, kept: ok.length,
            steps: stats(ok.map(a => a.kept)), uncutSteps: stats(lanes.map(a => a.steps)), metres: stats(ok.map(a => a.kept * rule.step)),
            readsPerLane: stats(lanes.map(a => a.reads)), readsPerStep: lanes.reduce((s, a) => s + a.reads, 0) / Math.max(1, lanes.reduce((s, a) => s + Math.max(1, a.steps), 0)),
            msPerLane: stats(lanes.map(a => a.ms)), usPerRead: (1000 * lanes.reduce((s, a) => s + a.ms, 0)) / Math.max(1, lanes.reduce((s, a) => s + a.reads, 0)),
            cutMs, wholeMs, wholeReads,
            ends, dropped, droppedWalkEnds, bedGrade, rawGrade,
            stubs: ok.filter(a => a.kept * rule.step < 40).length, alongside: alongside(ok), bedGap: bedGap(ok),
            columns, reach: { ell, c, far },
        };
        results.push(row);
        byName.set(set.name, { rule, lanes });
    }

    // Q7: a least-cost path between each kept lane's own two ends (the picked rule), in their box grown by 64 m
    let q7 = null;
    if (byName.has(pick)) {
        const { rule, lanes } = byName.get(pick);
        const rows = [];
        for (const a of lanes.filter(x => x.ok)) {
            const sx = a.pts[0], sz = a.pts[2], ex = a.pts[3 * a.kept], ez = a.pts[3 * a.kept + 2];
            const r0 = counter.reads, t = now();
            const p = leastCost(h, rule, sx, sz, ex, ez, 64);
            rows.push({ key: a.key, ms: now() - t, reads: counter.reads - r0, expanded: p.expanded, nodes: p.nodes, found: p.found, path: p.path,
                cost: p.cost, walk: walkCost(a, a.kept, rule.cost.slope), walkReads: a.reads, walkMs: a.ms });
        }
        const found = rows.filter(r => r.found);
        q7 = {
            lanes: rows.length, found: found.length,
            ms: stats(rows.map(r => r.ms)), reads: stats(rows.map(r => r.reads)), expanded: stats(rows.map(r => r.expanded)),
            ratio: stats(found.map(r => r.cost / r.walk)),
            walkReads: stats(rows.map(r => r.walkReads)), walkMs: stats(rows.map(r => r.walkMs)),
            paths: rows.map(r => ({ key: r.key, found: r.found, path: r.path })),
        };
    }

    // pictures: 1,280 m squares at 2 m a pixel around each settlement, h₀ read once a window
    const images = [];
    if (pictures) {
        const windows = [];
        for (const road of roads) for (const [i, st] of settlements.get(road.id).list.entries()) windows.push({ name: `${road.id === 1 ? 'road1' : 'road2'}-${st.generated ? 'gen' : 'site'}-${Math.round(st.s)}`, road, s: st.s, first: road.id === roads[0].id && i === 0 });
        const tp = now(), drawn = new Map();
        for (const win of windows.slice(0, windowCount)) {
            const f = frameAt(win.road, win.s), size = 1280, px = 2;
            const base = shaded(gridFor(cache, `${win.name}-${size}-${px}`, () => heightGrid(h0, f.x - size / 2, f.z - size / 2, size, px)));
            const names = win.first ? [...byName.keys()] : [...new Set([pick, 'draft'])].filter(n => byName.has(n));
            for (const name of names) {
                const { rule, lanes } = byName.get(name);
                const img = draw(base, fx, roads, settlements, lanes, rule, null);
                drawn.set(`${win.name}/${name}`, img);
                images.push({ name: `${win.name}-${name.replace(/\s+/g, '')}.png`, png: png(img) });
            }
            if (win.first && q7) images.push({ name: `${win.name}-q7.png`, png: png(draw(base, fx, roads, settlements, byName.get(pick).lanes, byName.get(pick).rule, q7.paths)) });
        }
        // the contact sheet: the first window under the draft and the pick; the pick at the second and the last window
        const used = windows.slice(0, windowCount), cells = [];
        if (used.length) cells.push(`${used[0].name}/draft`, `${used[0].name}/${pick}`);
        if (used.length > 1) cells.push(`${used[1].name}/${pick}`, `${used[used.length - 1].name}/${pick}`);
        const tiles = cells.map(c => drawn.get(c)).filter(Boolean);
        if (tiles.length === 4) images.push({ name: 'sheet.png', png: png(sheet(tiles)), cells });
        images.picturesMs = now() - tp;
    }
    if (q7) delete q7.paths;

    const sheetCells = images.find(i => i.name === 'sheet.png')?.cells ?? [];
    return { started, node: process.version, pick, sheet: sheetCells, ms: now() - t0, L, settlements: settlementRows, sets: results, q7, pictures: images.map(i => i.name), images, picturesMs: images.picturesMs ?? 0 };
}

/** One rule's lanes over a window's shaded ground. */
function draw(base, fx, roads, settlements, lanes, rule, paths) {
    const img = copy(base);
    for (const road of roads) {
        const list = settlements.get(road.id).list;
        for (const g of segmentsOf(road)) {
            const D = density(list, SETTLEMENTS, 0, (g.s0 + g.s1) / 2), grey = [186, 184, 176], warm = [236, 198, 142];
            line(img, [g.x0, g.z0, g.x1, g.z1], road.width / 2, grey.map((v, k) => v + D * (warm[k] - v)), 0.92);
        }
        for (const st of list) {
            const f = frameAt(road, st.s);
            disc(img, f.x, f.z, 7, [20, 20, 20]);
            for (const s of [st.s - st.e, st.s + st.e]) if (s > road.span[0] && s < road.span[1]) { const e = frameAt(road, s); disc(img, e.x, e.z, 4, [20, 20, 20]); }
        }
    }
    for (const r of fx.reserves) rect(img, r.rect, END_COLOUR.reserve);
    for (const a of lanes) {
        const xz = [];
        for (let i = a.ok ? a.kept : 0; i <= a.steps; i++) xz.push(a.pts[3 * i], a.pts[3 * i + 2]);
        if (xz.length >= 4) line(img, xz, 0.5 * img.px, [255, 255, 255], a.ok ? 0.6 : 0.35);
    }
    for (const a of lanes) {
        if (!a.ok) continue;
        const xz = [];
        for (let i = 0; i <= a.kept; i++) xz.push(a.pts[3 * i], a.pts[3 * i + 2]);
        line(img, xz, rule.width / 2 + 0.5 * img.px, [28, 22, 16]);
    }
    if (paths) for (const p of paths) if (p.found) line(img, p.path, 0.5 * img.px, [0, 225, 245]);
    for (const a of lanes) if (a.ok) disc(img, a.pts[3 * a.kept], a.pts[3 * a.kept + 2], 6, END_COLOUR[a.ends]);
    return img;
}

/** A window's h₀ grid, from the cache when it holds one: h₀ does not change between runs. */
function gridFor(cache, name, make) {
    const file = cache && join(cache, `${name}.json`);
    if (file && existsSync(file)) { const j = JSON.parse(readFileSync(file, 'utf8')); return { ...j, g: Float64Array.from(j.g) }; }
    const grid = make();
    if (file) { mkdirSync(cache, { recursive: true }); writeFileSync(file, JSON.stringify({ ...grid, g: Array.from(grid.g) })); }
    return grid;
}

/** Four pictures of one size, two by two, 8 white pixels between. */
function sheet(tiles) {
    const m = tiles[0].n, gap = 8, n = 2 * m + gap, rgb = new Uint8Array(3 * n * n).fill(255);
    tiles.forEach((t, k) => {
        const ox = (k % 2) * (m + gap), oz = Math.floor(k / 2) * (m + gap);
        for (let r = 0; r < m; r++) rgb.set(t.rgb.subarray(3 * r * m, 3 * (r + 1) * m), 3 * ((oz + r) * n + ox));
    });
    return { n, rgb };
}
