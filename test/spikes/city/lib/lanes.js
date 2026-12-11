// The city spikes' settlements and lanes (docs/city-design.md §6.8, F3), spike grade: settlements along a road, the
// density D_ℓ(s), lane starts on a lane rule's lattice, the greedy walk over h₀ with turns as unit vectors, its stops
// (roads, reserves), the one-round cut against earlier walks, and kept lanes' heights and beds. For Q7's other side, a
// least-cost path between a lane's own two ends, in a search box. Not the library (F3 writes it): enough of it to see
// and time what the walk makes.
//
// One world frame, column (0, 0)'s metres, as lib/city.js. The walk uses §6.1's operations; the recipe's turn vector is
// the game's data.

import { keyedUnit, frameAt, pointSegment, segmentRect, segmentsOf } from './city.js';

const ORIGIN = Object.freeze({ x: 0n, z: 0n });

/** Spike tags (F3's schema gate fixes the real ones): settlements' lattice, keep and extent; lanes' lattice and keep. */
export const LTAG = { SBRK: 0x73627231, SKEP: 0x736b7031, SEXT: 0x73657831, LBRK: 0x6e627231, LKEP: 0x6e6b7031 };

/** bump(τ): 1 to ½, 1 − smoothstep(2τ − 1) to 1, 0 beyond (§6.8). */
export function bump(t) {
    if (t <= 0.5) return 1;
    if (t >= 1) return 0;
    const x = 2 * t - 1;
    return 1 - x * x * (3 - 2 * x);
}

// ---------------------------------------------------------------------------------------------------------------
// Settlements and density
// ---------------------------------------------------------------------------------------------------------------
/**
 * Settlements along one road: each rule naming the road's kind places candidates on its lattice, keeps them by `keep`
 * and draws a half-length from `extent`; the game's sites on the road suppress every generated one they overlap.
 */
export function settlementsOn(seed, road, rules, sites) {
    const generated = [];
    rules.forEach((rule, ri) => {
        if (!rule.roads.includes(road.kind)) return;
        const q = rule.spacing, j = rule.jitter;
        for (let k = Math.floor(road.span[0] / q) - 1; k <= Math.ceil(road.span[1] / q) + 1; k++) {
            const s = q * ((k + 0.5) + j * (keyedUnit(seed, LTAG.SBRK, rule.id, road.id, 1, k) - 0.5));
            if (s < road.span[0] || s > road.span[1]) continue;
            if (!(keyedUnit(seed, LTAG.SKEP, rule.id, road.id, 1, k) < rule.keep)) continue;
            const e = rule.extent[0] + keyedUnit(seed, LTAG.SEXT, rule.id, road.id, 1, k) * (rule.extent[1] - rule.extent[0]);
            generated.push({ s, e, rule: ri, generated: true, k });
        }
    });
    const own = sites.filter(st => st.road === road.id).map(st => ({ s: st.s, e: st.extent, rule: st.rule, generated: false, id: st.id }));
    const kept = generated.filter(g => !own.some(st => Math.abs(g.s - st.s) < g.e + st.e));
    return { list: [...own, ...kept].sort((a, b) => a.s - b.s), suppressed: generated.length - kept.length };
}

/** D_ℓ(s): the largest bump over the settlements whose rule names lane rule `li`. */
export function density(list, rules, li, s) {
    let d = 0;
    for (const st of list) if (rules[st.rule].lanes === li) d = Math.max(d, bump(Math.abs(s - st.s) / st.e));
    return d;
}

// ---------------------------------------------------------------------------------------------------------------
// Lane starts
// ---------------------------------------------------------------------------------------------------------------
/**
 * A lane rule's candidate starts along a road: its lattice places c_j along the whole road, on its sides, where the
 * density is above 0. Each is kept with probability keep·D_ℓ(c_j). A start is the road's edge at c_j, heading ς·n.
 */
export function laneStarts(seed, road, rule, li, list, rules) {
    const q = rule.spacing, j = rule.jitter, sides = rule.sides === 0 ? [1, -1] : [rule.sides], out = [];
    const f = {};
    for (let k = Math.floor(road.span[0] / q) - 1; k <= Math.ceil(road.span[1] / q) + 1; k++) {
        const s = q * ((k + 0.5) + j * (keyedUnit(seed, LTAG.LBRK, rule.id, road.id, 1, k) - 0.5));
        if (s < road.span[0] || s > road.span[1]) continue;
        const D = density(list, rules, li, s);
        if (!(D > 0)) continue;
        frameAt(road, s, f);
        for (const side of sides) {
            out.push({
                road, rule, li, side, j: k, s, D,
                x: f.x + side * (road.width / 2) * f.nx, z: f.z + side * (road.width / 2) * f.nz, dx: side * f.nx, dz: side * f.nz,
                kept: keyedUnit(seed, LTAG.LKEP, rule.id, road.id, side, k) < rule.keep * D,
            });
        }
    }
    return out;
}

/** Lanes' precedence (§6.6): origin road's rank, its id, the lane rule's place, side (right first), j. */
export function byPrecedence(a, b) {
    return a.road.rank - b.road.rank || a.road.id - b.road.id || a.li - b.li || (a.side === b.side ? 0 : a.side === 1 ? -1 : 1) || a.j - b.j;
}

// ---------------------------------------------------------------------------------------------------------------
// The walk
// ---------------------------------------------------------------------------------------------------------------
/** The 2·turns + 1 headings R^i·d, i from −turns to turns: each product renormalized by a square root, outward. */
export function headings(dx, dz, R, turns) {
    const out = new Array(2 * turns + 1);
    out[turns] = [dx, dz];
    let px = dx, pz = dz, nx = dx, nz = dz;
    for (let i = 1; i <= turns; i++) {
        const ax = R[0] * px - R[1] * pz, az = R[1] * px + R[0] * pz, l = Math.sqrt(ax * ax + az * az);
        px = ax / l; pz = az / l; out[turns + i] = [px, pz];
        const bx = R[0] * nx + R[1] * nz, bz = R[0] * nz - R[1] * nx, m = Math.sqrt(bx * bx + bz * bz);
        nx = bx / m; nz = bz / m; out[turns - i] = [nx, nz];
    }
    return out;
}

/** The distance between two segments in x–z: 0 if they cross. */
export function segSeg(a0x, a0z, a1x, a1z, b0x, b0z, b1x, b1z) {
    const rx = a1x - a0x, rz = a1z - a0z, sx = b1x - b0x, sz = b1z - b0z, den = rx * sz - rz * sx;
    if (den !== 0) {
        const qx = b0x - a0x, qz = b0z - a0z, t = (qx * sz - qz * sx) / den, u = (qx * rz - qz * rx) / den;
        if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return 0;
    }
    return Math.min(pointSegment(a0x, a0z, b0x, b0z, b1x, b1z), pointSegment(a1x, a1z, b0x, b0z, b1x, b1z),
        pointSegment(b0x, b0z, a0x, a0z, a1x, a1z), pointSegment(b1x, b1z, a0x, a0z, a1x, a1z));
}

/**
 * The walk's stops other than earlier lanes: a game road within clearance plus its half-width (the origin road once
 * the walk has gone (clearance + width)/spread metres), a reserve within clearance plus its gap.
 */
export function stopsFor(roads, reserves, rule) {
    const segs = [];
    for (const r of roads) for (const g of segmentsOf(r)) segs.push({ ...g, road: r.id, half: r.width / 2 });
    const free = (rule.clearance + rule.width) / rule.spread;
    return (x0, z0, x1, z1, travelled, start) => {
        const minx = Math.min(x0, x1), maxx = Math.max(x0, x1), minz = Math.min(z0, z1), maxz = Math.max(z0, z1);
        for (const g of segs) {
            const reach = rule.clearance + g.half;
            if (Math.max(g.x0, g.x1) < minx - reach || Math.min(g.x0, g.x1) > maxx + reach || Math.max(g.z0, g.z1) < minz - reach || Math.min(g.z0, g.z1) > maxz + reach) continue;
            if (g.road === start.road.id && travelled < free) continue;
            if (segSeg(x0, z0, x1, z1, g.x0, g.z0, g.x1, g.z1) < reach) return g.road === start.road.id ? 'origin road' : 'road';
        }
        for (const r of reserves) if (segmentRect(x0, z0, x1, z1, r.rect) < rule.clearance + r.gap) return 'reserve';
        return null;
    };
}

/**
 * One lane's walk, uncut by other lanes (§6.8): up to length/step steps; at each, the candidates' grades read from h₀,
 * those turning past `spread` from the first heading or steeper than `slope` discarded, the least cost chosen (ties to
 * the lower i). It ends with no candidate left, or before a segment that comes too near a road or a reserve.
 * The cost weighs `cost.slope·grade` as §6.8 has it, or, with the spike's `squared`, `cost.slope·grade²`: FS3 compares.
 */
export function walk(start, rule, h0, stops) {
    const { step, length, turns, spread, slope, cost } = rule, R = rule.turn, n = Math.floor(length / step);
    let x = start.x, z = start.z, dx = start.dx, dz = start.dz, hx = h0(x, z), travelled = 0, end = 'length';
    const pts = [x, hx, z];
    for (let k = 0; k < n; k++) {
        const H = headings(dx, dz, R, turns);
        let best = -1, bestCost = Infinity, bestH = 0;
        for (let c = 0; c < H.length; c++) {
            const cx = H[c][0], cz = H[c][1], away = cx * start.dx + cz * start.dz;
            if (away < spread) continue;
            const nh = h0(x + step * cx, z + step * cz), grade = Math.abs(nh - hx) / step;
            if (grade > slope) continue;
            const v = cost.slope * (rule.squared ? grade * grade : grade) + cost.turn * Math.abs(c - turns) - cost.away * away;
            if (v < bestCost) { bestCost = v; best = c; bestH = nh; }
        }
        if (best < 0) { end = 'blocked'; break; }
        const x1 = x + step * H[best][0], z1 = z + step * H[best][1];
        const hit = stops(x, z, x1, z1, travelled, start);
        if (hit) { end = hit; break; }
        x = x1; z = z1; dx = H[best][0]; dz = H[best][1]; hx = bestH; travelled += step;
        pts.push(x, hx, z);
    }
    return { pts, steps: pts.length / 3 - 1, end };
}

/** A walk's box, for culling. */
function boxOf(pts, steps) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i <= steps; i++) { x0 = Math.min(x0, pts[3 * i]); x1 = Math.max(x1, pts[3 * i]); z0 = Math.min(z0, pts[3 * i + 2]); z1 = Math.max(z1, pts[3 * i + 2]); }
    return [x0, x1, z0, z1];
}

/** Whether segment m of `a` comes within `reach` of any of b's first `steps` segments. */
function nearWalk(a, m, b, steps, reach) {
    const P = a.pts, ax0 = P[3 * m], az0 = P[3 * m + 2], ax1 = P[3 * m + 3], az1 = P[3 * m + 5];
    const bb = b.box;
    if (Math.max(ax0, ax1) < bb[0] - reach || Math.min(ax0, ax1) > bb[1] + reach || Math.max(az0, az1) < bb[2] - reach || Math.min(az0, az1) > bb[3] + reach) return false;
    const Q = b.pts;
    for (let n = 0; n < steps; n++) if (segSeg(ax0, az0, ax1, az1, Q[3 * n], Q[3 * n + 2], Q[3 * n + 3], Q[3 * n + 5]) < reach) return true;
    return false;
}

/**
 * The one-round cut (§6.8, as §6.6): in precedence order, each lane ends before its first segment that comes within
 * its clearance plus half the other's width of an earlier lane's uncut walk, whether or not that lane was cut itself.
 * An earlier lane counts if it passed its own tests: its walk, uncut, took at least two steps (own(c′) of §6.6). A lane
 * is kept with at least two steps. Its end is then classed: `lane` when some earlier lane's kept part is that near,
 * `phantom` when only uncut walks were (the lane ends in a field), else the walk's own end.
 */
export function cutInOneRound(lanes) {
    for (const a of lanes) a.box = boxOf(a.pts, a.steps);
    lanes.forEach((a, k) => {
        a.kept = a.steps;
        a.by = [];
        for (let m = 0; m < a.steps && a.by.length === 0; m++) {
            for (let j = 0; j < k; j++) {
                const b = lanes[j];
                if (b.steps >= 2 && nearWalk(a, m, b, b.steps, a.rule.clearance + b.rule.width / 2)) { a.kept = m; a.by.push(j); }
            }
        }
    });
    for (const a of lanes) a.ok = a.kept >= 2;
    for (const a of lanes) {
        if (a.by.length === 0) { a.ends = a.end; continue; }
        a.ends = a.by.some(j => lanes[j].ok && nearWalk(a, a.kept, lanes[j], lanes[j].kept, a.rule.clearance + lanes[j].rule.width / 2)) ? 'lane' : 'phantom';
    }
}

/** A kept lane's heights, h₀ smoothed once with (¼, ½, ¼), its ends as they are; and its bed, a corridor flatten. */
export function bedOf(a, id, priority) {
    const n = a.kept + 1, ys = [];
    for (let i = 0; i < n; i++) ys.push(a.pts[3 * i + 1]);
    const points = [];
    for (let i = 0; i < n; i++) points.push({ x: a.pts[3 * i], z: a.pts[3 * i + 2], y: i === 0 || i === n - 1 ? ys[i] : 0.25 * ys[i - 1] + 0.5 * ys[i] + 0.25 * ys[i + 1] });
    return { id, priority, anchor: ORIGIN, shape: { kind: 'corridor', points, width: a.rule.width }, falloff: a.rule.falloff, op: 'flatten', amount: 0 };
}

// ---------------------------------------------------------------------------------------------------------------
// Q7's other side: a least-cost path between two given ends, in a search box
// ---------------------------------------------------------------------------------------------------------------
const MOVES = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1], [2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2]];

/**
 * A* over a grid at the rule's step, anchored at the start, in the box of the two ends grown by `margin`: 16 moves,
 * a move's cost its length times (1 + cost.slope·grade), moves steeper than `slope` refused, the goal the node nearest
 * the given end. Heights read once a node.
 */
export function leastCost(h0, rule, sx, sz, ex, ez, margin) {
    const q = rule.step, w = rule.cost.slope, slope = rule.slope;
    const i0 = Math.floor((Math.min(sx, ex) - margin - sx) / q), i1 = Math.ceil((Math.max(sx, ex) + margin - sx) / q);
    const j0 = Math.floor((Math.min(sz, ez) - margin - sz) / q), j1 = Math.ceil((Math.max(sz, ez) + margin - sz) / q);
    const W = i1 - i0 + 1, H = j1 - j0 + 1, N = W * H;
    const heights = new Float64Array(N).fill(NaN), g = new Float64Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
    let reads = 0, expanded = 0;
    const id = (i, j) => (j - j0) * W + (i - i0);
    const hAt = (i, j) => { const k = id(i, j); if (Number.isNaN(heights[k])) { heights[k] = h0(sx + i * q, sz + j * q); reads++; } return heights[k]; };
    const gi = Math.round((ex - sx) / q), gj = Math.round((ez - sz) / q), goal = id(gi, gj);
    const heur = (i, j) => q * Math.sqrt((i - gi) * (i - gi) + (j - gj) * (j - gj));
    // a binary heap of node ids by f
    const heap = [], f = new Float64Array(N);
    const push = (k) => { heap.push(k); let c = heap.length - 1; while (c > 0) { const p = (c - 1) >> 1; if (f[heap[p]] <= f[heap[c]]) break; [heap[p], heap[c]] = [heap[c], heap[p]]; c = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let c = 0; for (;;) { const l = 2 * c + 1, r = l + 1; let m = c; if (l < heap.length && f[heap[l]] < f[heap[m]]) m = l; if (r < heap.length && f[heap[r]] < f[heap[m]]) m = r; if (m === c) break; [heap[m], heap[c]] = [heap[c], heap[m]]; c = m; } } return top; };
    const start = id(0, 0);
    g[start] = 0; f[start] = heur(0, 0); push(start);
    while (heap.length) {
        const k = pop();
        if (closed[k]) continue;
        closed[k] = 1; expanded++;
        if (k === goal) break;
        const i = (k % W) + i0, j = Math.floor(k / W) + j0, hk = hAt(i, j);
        for (const [di, dj] of MOVES) {
            const ni = i + di, nj = j + dj;
            if (ni < i0 || ni > i1 || nj < j0 || nj > j1) continue;
            const nk = id(ni, nj);
            if (closed[nk]) continue;
            const len = q * Math.sqrt(di * di + dj * dj), grade = Math.abs(hAt(ni, nj) - hk) / len;
            if (grade > slope) continue;
            const ng = g[k] + len * (1 + w * grade);
            if (ng < g[nk]) { g[nk] = ng; from[nk] = k; f[nk] = ng + heur(ni, nj); push(nk); }
        }
    }
    const path = [];
    if (from[goal] >= 0 || goal === start) for (let k = goal; k >= 0; k = from[k]) path.unshift(sx + ((k % W) + i0) * q, sz + (Math.floor(k / W) + j0) * q);
    return { path, found: path.length > 0, reads, expanded, nodes: N, cost: g[goal] };
}
