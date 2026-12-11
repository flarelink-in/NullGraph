// FS1, the making (docs/city-design.md §12): what a column of the road-following layout costs, cold, in a worker; a
// lone height read's cost; how far a column's reads reach; and Q5's measure, the lots one round loses against a greedy
// pass over whole roads. Also checks roadFromPolyline's claims (§6.2, Q2's amendment) on random polylines.
//
// Runs in a worker thread (run.mjs). Imports the library's dist/terrain.js: run `npm run build:lib` first.

import * as terrain from '../../../../dist/terrain.js';
import { Layout, frameAt, keyedUnit, pointSegment, roadFromPolyline } from '../lib/city.js';
import { columnsOf, hills, valley, villageRecipe } from '../lib/fixtures.js';

const now = () => performance.now();

/** h₀ at world (x, z): the column holding the point, by sampleHeight or (the culled point path) sampleGradient. */
export function groundReader(ground, L, mode) {
    const cols = new Map(), src = () => ground.stamps;
    const col = (cx, cz) => { const k = `${cx},${cz}`; let c = cols.get(k); if (!c) cols.set(k, (c = { x: BigInt(cx), z: BigInt(cz) })); return c; };
    if (mode === 'height') {
        return (x, z) => { const cx = Math.floor(x / L), cz = Math.floor(z / L); return terrain.sampleHeight(ground.recipe, ground.seed, src, col(cx, cz), x - cx * L, z - cz * L); };
    }
    return (x, z) => { const cx = Math.floor(x / L), cz = Math.floor(z / L); return terrain.sampleGradient(ground.recipe, ground.seed, src, col(cx, cz), x - cx * L, z - cz * L)[0]; };
}

/** A lone read's cost: `count` points along the roads, a little off them, each way; and that both ways give the same bits. */
function loneReads(fx, count) {
    const pts = [];
    const r = fx.roads[0], [s0, s1] = r.span;
    for (let i = 0; i < count; i++) {
        const s = s0 + ((s1 - s0) * (i + 0.5)) / count;
        const f = frameAt(r, s), off = 40 * (keyedUnit(7, 1, 1, 1, 1, i) - 0.5);
        pts.push([f.x + off * f.nx, f.z + off * f.nz]);
    }
    const out = {};
    for (const mode of ['height', 'gradient', 'noise']) {
        const read = mode === 'noise' ? groundReader({ ...fx.ground, stamps: [] }, fx.L, 'height') : groundReader(fx.ground, fx.L, mode);
        for (let i = 0; i < 50; i++) read(pts[i][0], pts[i][1]);   // warm
        const t = now();
        let sum = 0;
        for (const [x, z] of pts) sum += read(x, z);
        out[mode] = { us: (1000 * (now() - t)) / count, sum };
    }
    const a = groundReader(fx.ground, fx.L, 'height'), b = groundReader(fx.ground, fx.L, 'gradient');
    out.sameBits = pts.every(([x, z]) => Object.is(a(x, z), b(x, z)));
    return out;
}

/**
 * The column's ground with its pads joined (§6.5, K8): every finest-tile sample under each kept building's box is its
 * pad's height, bit for bit; and each kept prop stands where the pads leave h₀ unchanged, bit for bit.
 */
function checkSurface(fx, made, cx, cz) {
    const R = fx.ground.recipe, L = fx.L, N = R.tileQuads, K = R.finestLevel, T = L / (1 << K), s = T / N, count = N + 3;
    const joined = [...fx.ground.stamps, ...made.stamps], src = () => joined, bare = () => fx.ground.stamps;
    const column = { x: BigInt(cx), z: BigInt(cz) }, tiles = new Map();
    let samples = 0, off = 0;
    for (const b of made.buildings) {
        const box = b.box, ex = box.hx * Math.abs(box.ax) + box.hz * Math.abs(box.az), ez = box.hx * Math.abs(box.az) + box.hz * Math.abs(box.ax);
        const lx0 = box.cx - ex - cx * L, lx1 = box.cx + ex - cx * L, lz0 = box.cz - ez - cz * L, lz1 = box.cz + ez - cz * L;
        for (let i = Math.max(0, Math.floor(lx0 / T)); i <= Math.min((1 << K) - 1, Math.floor(lx1 / T)); i++) {
            for (let j = Math.max(0, Math.floor(lz0 / T)); j <= Math.min((1 << K) - 1, Math.floor(lz1 / T)); j++) {
                const key = `${i},${j}`;
                let tile = tiles.get(key);
                if (!tile) tiles.set(key, (tile = terrain.makeTile(R, fx.ground.seed, src, { column, level: K, i, j })));
                for (let bb = 0; bb <= N; bb++) for (let a = 0; a <= N; a++) {
                    const x = cx * L + i * T + a * s, z = cz * L + j * T + bb * s;
                    const dx = x - box.cx, dz = z - box.cz, u = dx * box.ax + dz * box.az, v = dz * box.ax - dx * box.az;
                    if (Math.abs(u) > box.hx || Math.abs(v) > box.hz) continue;
                    samples++;
                    if (!Object.is(tile.heights[(bb + 1) * count + (a + 1)], b.y)) off++;
                }
            }
        }
    }
    let propsOff = 0;
    for (const p of made.props) {
        const lx = p.x - cx * L, lz = p.z - cz * L;
        if (!Object.is(terrain.sampleHeight(R, fx.ground.seed, src, column, lx, lz), terrain.sampleHeight(R, fx.ground.seed, bare, column, lx, lz))) propsOff++;
    }
    return { samples, off, tiles: tiles.size, props: made.props.length, propsOff };
}

/** Every column the roads touch, made alone and cold, timed. */
function columns(fx, mode) {
    const layout = new Layout({ L: fx.L, seed: fx.ground.seed, recipe: fx.recipe, roads: fx.roads, reserves: fx.reserves, sites: fx.sites, h0: groundReader(fx.ground, fx.L, mode) });
    const rows = [];
    for (const [cx, cz] of columnsOf(fx)) {
        const t = now();
        const made = layout.makeColumn(cx, cz);
        const ms = now() - t;
        const st = made.stats;
        if (mode === 'height') rows.surface = (rows.surface || []).concat([{ column: [cx, cz], ...checkSurface(fx, made, cx, cz) }]);
        rows.push({ column: [cx, cz], ms, heights: st.heights, pieces: st.pieces, lots: st.lots, lotsOwn: st.lotsOwn, reliefs: st.why.reliefs, props: st.props, propsOwn: st.propsOwn,
            buildings: made.buildings.length, keptProps: made.props.length, stamps: made.stamps.length, reach: st.reach,
            padsOk: checkPads(made, fx) });
    }
    return { rb: layout.rb, rp: layout.rp, rows, surface: rows.surface || [] };
}

/** The pads: f32 heights on their step, ids in the layout's range and unique, priorities above the game's. */
function checkPads(made, fx) {
    const ids = new Set();
    for (const st of made.stamps) {
        if (Math.fround(st.amount) !== st.amount || st.id < 2147483648 || ids.has(st.id) || st.priority <= Math.max(...fx.ground.stamps.map(g => g.priority))) return false;
        ids.add(st.id);
    }
    return true;
}

function wholeRoads(fx, recipe, variant = {}) {
    const layout = new Layout({ L: fx.L, seed: fx.ground.seed, recipe, roads: fx.roads, reserves: fx.reserves, sites: fx.sites, h0: groundReader(fx.ground, fx.L, 'height'), variant });
    const r = layout.wholeRoads();
    delete r.kept;
    r.why = layout.stats.why;
    return r;
}

// ---------------------------------------------------------------------------------------------------------------
// roadFromPolyline's claims (FH17, early): exact and resampled, on random polylines
// ---------------------------------------------------------------------------------------------------------------
function randomPolyline(seed, i) {
    const u = (k) => keyedUnit(seed, 0x706c7931, i, k, 1, 0);
    const n = 3 + Math.floor(57 * u(0)), pts = new Float64Array(3 * n);
    let x = 1000 * (u(1) - 0.5), z = 1000 * (u(2) - 0.5), hx = 1, hz = 0;
    for (let k = 0; k < n; k++) {
        pts[3 * k] = x; pts[3 * k + 1] = 50 * u(10 + k); pts[3 * k + 2] = z;
        const turn = u(100 + k) < 0.1 ? 2.9 : 1.6 * (u(200 + k) - 0.5);       // a hairpin now and then
        const c = Math.cos(turn), s = Math.sin(turn), nhx = c * hx - s * hz, nhz = s * hx + c * hz;
        hx = nhx; hz = nhz;
        const len = u(300 + k) < 0.2 ? 0.5 + 2 * u(400 + k) : 5 + 75 * u(500 + k);
        x += len * hx; z += len * hz;
    }
    return pts;
}
function nearestOn(pts, x, z) {
    let d = Infinity;
    for (let k = 0; k + 1 < pts.length / 3; k++) d = Math.min(d, pointSegment(x, z, pts[3 * k], pts[3 * k + 2], pts[3 * k + 3], pts[3 * k + 5]));
    return d;
}
function sampleLine(pts, per) {
    const out = [];
    for (let k = 0; k + 1 < pts.length / 3; k++) for (let m = 0; m <= per; m++) {
        const f = m / per;
        out.push([pts[3 * k] + f * (pts[3 * k + 3] - pts[3 * k]), pts[3 * k + 2] + f * (pts[3 * k + 5] - pts[3 * k + 2])]);
    }
    return out;
}
function joinPieces(pieces) {
    const all = [];
    pieces.forEach((pc, i) => { const from = i === 0 ? 0 : 3; for (let k = from; k < pc.points.length; k++) all.push(pc.points[k]); });
    return Float64Array.from(all);
}
export function checkPolylines(count) {
    const fails = { exactPoints: 0, exactS: 0, resampleEnds: 0, resampleJoin: 0, onLine: 0, deviationLow: 0, deviationHigh: 0 };
    let worstRatio = 0, longPieces = 0;
    const steps = [0.5, 2, 4, 16];
    for (let i = 0; i < count; i++) {
        const P = randomPolyline(0x51c17e5, i), n = P.length / 3;
        const ex = roadFromPolyline({ id: 1, rank: 0, kind: 0, anchor: { x: 0n, z: 0n }, points: P, width: 8, from: 100 * i });
        for (let k = 0; k + 1 < n; k++) {
            const pc = ex.pieces[k];
            for (let c = 0; c < 6; c++) if (!Object.is(pc.points[c], P[3 * k + c])) fails.exactPoints++;
            if (k + 1 < ex.pieces.length && !Object.is(pc.from + (pc.points.length / 3 - 1) * pc.step, ex.pieces[k + 1].from)) fails.exactS++;
        }
        for (const q of steps) {
            const rs = roadFromPolyline({ id: 1, rank: 0, kind: 0, anchor: { x: 0n, z: 0n }, points: P, width: 8 }, { resample: q });
            const first = rs.pieces[0], last = rs.pieces[rs.pieces.length - 1], m = last.points.length;
            for (let c = 0; c < 3; c++) if (!Object.is(first.points[c], P[c]) || !Object.is(last.points[m - 3 + c], P[3 * n - 3 + c])) fails.resampleEnds++;
            for (let k = 0; k + 1 < rs.pieces.length; k++) {
                const a = rs.pieces[k], b = rs.pieces[k + 1], na = a.points.length;
                if (!Object.is(a.from + (na / 3 - 1) * a.step, b.from)) fails.resampleJoin++;
                for (let c = 0; c < 3; c++) if (!Object.is(a.points[na - 3 + c], b.points[c])) fails.resampleJoin++;
            }
            const out = joinPieces(rs.pieces), qp = first.step;
            for (let k = 0; k < out.length; k += 3) if (nearestOn(P, out[k], out[k + 2]) > 1e-6) fails.onLine++;
            // brute force, both ways: every sampled point of each line against the other line
            let far = 0;
            for (const [x, z] of sampleLine(P, 20)) far = Math.max(far, nearestOn(out, x, z));
            for (const [x, z] of sampleLine(out, 4)) far = Math.max(far, nearestOn(P, x, z));
            if (far > rs.deviation + 1e-9) fails.deviationLow++;
            if (rs.deviation > qp / 2 + 1e-9) fails.deviationHigh++;
            if (qp > 0) worstRatio = Math.max(worstRatio, rs.deviation / (qp / 2));
        }
    }
    // a long line: more than 4,096 points resampled, so pieces must join
    {
        const n = 600, P = new Float64Array(3 * n);
        for (let k = 0; k < n; k++) { P[3 * k] = 37 * k; P[3 * k + 1] = 0; P[3 * k + 2] = 200 * Math.sin(k / 9); }
        const rs = roadFromPolyline({ id: 9, rank: 0, kind: 0, anchor: { x: 0n, z: 0n }, points: P, width: 8 }, { resample: 4 });
        longPieces = rs.pieces.length;
        for (let k = 0; k + 1 < rs.pieces.length; k++) {
            const a = rs.pieces[k], b = rs.pieces[k + 1], na = a.points.length;
            if (!Object.is(a.from + (na / 3 - 1) * a.step, b.from)) fails.resampleJoin++;
        }
    }
    return { polylines: count, steps, fails, worstRatio, longPieces };
}

export async function runFS1({ nekobin, polylines = 300, lone = 2000 }) {
    const result = { started: new Date().toISOString(), node: process.version, fixtures: [] };
    const t0 = now();
    result.polylines = checkPolylines(polylines);
    result.polylines.ms = now() - t0;
    const fixtures = [await valley(nekobin), hills(terrain)];
    for (const fx of fixtures) {
        const entry = { name: fx.name, L: fx.L, notes: fx.notes, gameStamps: fx.ground.stamps.length };
        entry.lone = loneReads(fx, lone);
        entry.columns = { height: columns(fx, 'height'), gradient: columns(fx, 'gradient') };
        const along = fx.name;
        entry.whole = {
            natural: wholeRoads(fx, villageRecipe({ along })),
            checked: wholeRoads(fx, villageRecipe({ along, checked: true })),
            dense: wholeRoads(fx, villageRecipe({ along, dense: true })),
            denseChecked: wholeRoads(fx, villageRecipe({ along, dense: true, checked: true })),
            propsVsBox: wholeRoads(fx, villageRecipe({ along }), { propsVsBox: true }),
        };
        result.fixtures.push(entry);
    }
    result.ms = now() - t0;
    return result;
}
