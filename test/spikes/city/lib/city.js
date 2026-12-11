// The city spikes' layout (docs/city-design.md §6.2–§6.6, F1–F2), spike grade: roads from polylines (Q2's
// roadFromPolyline), the lattice along s, along-rules, frontage lots and their own tests, conflicts in one round over
// candidates and, for Q5's comparison, greedily, and pads as stamps. Not the library (F1 writes null-graph/city): enough
// of it to count and time what a column costs.
//
// Every position is in one world frame, column (0, 0)'s metres, which the fixtures' sizes allow; the library makes
// positions local to each column with bigint differences. §6.1's operations only (+, −, ×, ÷, floor, Math.sqrt).

const TWO32 = 4294967296;
const MAX_PIECE_POINTS = 4096;

// ---------------------------------------------------------------------------------------------------------------
// The hash (§6.1): MurmurHash3_x86_32 over a word list, seeded with σ; a unit value from its top 24 bits
// ---------------------------------------------------------------------------------------------------------------
const C1 = 0xcc9e2d51 | 0, C2 = 0x1b873593 | 0;
function mix(h, k) {
    k = Math.imul(k, C1);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, C2);
    h ^= k;
    h = (h << 13) | (h >>> 19);
    return (Math.imul(h, 5) + 0xe6546b64) | 0;
}
function fmix(h) {
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b | 0);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35 | 0);
    h ^= h >>> 16;
    return h >>> 0;
}
export function hashWords(seed, words) {
    let h = seed | 0;
    for (let i = 0; i < words.length; i++) h = mix(h, words[i] | 0);
    return fmix(h ^ (words.length * 4));
}
const unitOf = (h) => (h >>> 8) / 16777216;

/** Purpose tags (§6.1: each list starts with one). Spike values; F1's schema gate fixes the real ones. */
export const TAG = {
    BREAK: 0x6c627231, MERGE: 0x6c6d6731, KEEP: 0x6c6b7031, KIND: 0x6c6b6e31, SETBACK: 0x6c736231, SEED: 0x6c736431,
    PBREAK: 0x70627231, PKEEP: 0x706b7031, PKIND: 0x706b6e31, POFF: 0x706f6631, PSEED: 0x70736431,
};
const GAME_ROAD = 0xffffffff;
/** A unit value under (tag, rule id, road key, side, k): k as two words, low then high, two's complement. */
export function keyedUnit(seed, tag, rule, road, side, k) {
    return unitOf(hashWords(seed, [tag, rule, road, GAME_ROAD, GAME_ROAD, GAME_ROAD, GAME_ROAD, side > 0 ? 0 : 1, k >>> 0, Math.floor(k / TWO32) | 0]));
}
export function keyedHash(seed, tag, rule, road, side, k) {
    return hashWords(seed, [tag, rule, road, GAME_ROAD, GAME_ROAD, GAME_ROAD, GAME_ROAD, side > 0 ? 0 : 1, k >>> 0, Math.floor(k / TWO32) | 0]);
}

// ---------------------------------------------------------------------------------------------------------------
// Roads: roadFromPolyline (§6.2, Q2's amendment), and a road's frame at s
// ---------------------------------------------------------------------------------------------------------------
/**
 * Any polyline as road pieces. Without `resample`: one piece per segment, s its cumulative x–z length, every point
 * kept. With it: points every q′ = ℓ/ceil(ℓ/q) metres of s, the ends kept, pieces of at most 4,096 points sharing their
 * end points. `deviation` is the farthest a given point lies, in x–z, from the chord that replaces it (0 when exact).
 */
export function roadFromPolyline(line, options = {}) {
    const P = line.points, n = P.length / 3, from = line.from === undefined ? 0 : line.from;
    if (!(n >= 2)) throw new RangeError(`roadFromPolyline: road ${line.id} has ${n} point${n === 1 ? '' : 's'}; a road needs 2.`);
    const S = new Float64Array(n);                  // cumulative x–z length from the first point
    for (let i = 1; i < n; i++) {
        const dx = P[3 * i] - P[3 * i - 3], dz = P[3 * i + 2] - P[3 * i - 1];
        if (dx === 0 && dz === 0) throw new RangeError(`roadFromPolyline: road ${line.id}: points ${i - 1} and ${i} have the same x and z; a road's frame needs a direction.`);
        S[i] = S[i - 1] + Math.sqrt(dx * dx + dz * dz);
    }
    const base = { id: line.id, rank: line.rank, kind: line.kind, anchor: line.anchor, width: line.width };
    const pieces = [];
    if (options.resample === undefined) {
        let f = from;                               // f_(i+1) = f_i + ℓ_i: each piece's end is the next one's from, bit for bit
        for (let i = 0; i + 1 < n; i++) {
            const step = segmentLength(P, i);       // the same sqrt as S's: ℓ_i
            pieces.push({ ...base, from: f, step, points: P.slice(3 * i, 3 * i + 6) });
            f = f + step;
        }
        const span = [from, f];
        for (const pc of pieces) pc.span = span;
        return { pieces, deviation: 0 };
    }
    const q = options.resample;
    if (!(q > 0) || !Number.isFinite(q)) throw new RangeError(`roadFromPolyline: road ${line.id}: resample ${q} is not a positive number of metres.`);
    const len = S[n - 1], M = -Math.floor(-len / q), qp = len / M;
    const out = new Float64Array(3 * (M + 1));
    out[0] = P[0]; out[1] = P[1]; out[2] = P[2];
    out[3 * M] = P[3 * n - 3]; out[3 * M + 1] = P[3 * n - 2]; out[3 * M + 2] = P[3 * n - 1];
    let deviation = 0, j = 0;                       // j: the segment holding the current point
    const A = new Float64Array(M + 1);              // each output point's arc length
    for (let i = 1; i < M; i++) {
        const a = i * qp;
        A[i] = a;
        while (j + 2 < n && S[j + 1] <= a) j++;
        const f = (a - S[j]) / (S[j + 1] - S[j]);
        for (let c = 0; c < 3; c++) out[3 * i + c] = P[3 * j + c] + f * (P[3 * j + 3 + c] - P[3 * j + c]);
    }
    A[M] = len;
    // the deviation: each given point between two output points, against their chord, in x–z
    let i = 0;
    for (let v = 1; v + 1 < n; v++) {
        while (i + 1 < M && A[i + 1] <= S[v]) i++;
        const d = pointSegment(P[3 * v], P[3 * v + 2], out[3 * i], out[3 * i + 2], out[3 * i + 3], out[3 * i + 5]);
        if (d > deviation) deviation = d;
    }
    let f = from;
    for (let start = 0; start < M; start += MAX_PIECE_POINTS - 1) {
        const end = Math.min(start + MAX_PIECE_POINTS - 1, M);
        pieces.push({ ...base, from: f, step: qp, points: out.slice(3 * start, 3 * end + 3) });
        f = f + (end - start) * qp;                 // the expression a reader takes for this piece's end
    }
    const span = [from, f];
    for (const pc of pieces) pc.span = span;
    return { pieces, deviation };
}
function segmentLength(P, i) {
    const dx = P[3 * i + 3] - P[3 * i], dz = P[3 * i + 5] - P[3 * i + 2];
    return Math.sqrt(dx * dx + dz * dz);
}

/** A road: its pieces by s, and what every piece shares. */
export function makeRoad(pieces) {
    const ps = [...pieces].sort((a, b) => a.from - b.from).map(pc => ({ ...pc, n: pc.points.length / 3 }));
    const r = ps[0];
    for (const pc of ps) {
        if (pc.id !== r.id || pc.span[0] !== r.span[0] || pc.span[1] !== r.span[1]) throw new RangeError(`RoadSource: road ${r.id}'s pieces disagree.`);
        if (!(pc.step > 0)) throw new RangeError(`Road ${pc.id}: step ${pc.step} is not a positive number of metres.`);
        if (pc.n < 2 || pc.n > MAX_PIECE_POINTS) throw new RangeError(`Road ${pc.id}: ${pc.n} points; a piece holds 2 to 4,096.`);
    }
    return { id: r.id, rank: r.rank, kind: r.kind, width: r.width, span: r.span, pieces: ps };
}

function pieceFor(road, s) {
    const P = road.pieces;
    let lo = 0, hi = P.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (P[mid].from <= s) lo = mid; else hi = mid - 1; }
    return P[lo];
}
/** The point, height, unit tangent and right normal at s (§6.2): the piece holding s, the later at a shared end. */
export function frameAt(road, s, out = {}) {
    const pc = pieceFor(road, s), p = pc.points;
    const v = (s - pc.from) / pc.step;
    let i = Math.floor(v);
    if (i > pc.n - 2) i = pc.n - 2;
    if (i < 0) i = 0;
    const f = v - i, a = 3 * i, b = a + 3;
    out.x = p[a] + f * (p[b] - p[a]);
    out.y = p[a + 1] + f * (p[b + 1] - p[a + 1]);
    out.z = p[a + 2] + f * (p[b + 2] - p[a + 2]);
    const dx = p[b] - p[a], dz = p[b + 2] - p[a + 2], len = Math.sqrt(dx * dx + dz * dz);
    out.tx = dx / len; out.tz = dz / len;
    out.nx = -out.tz; out.nz = out.tx;
    return out;
}

/** Every segment of every piece: [x0, z0, x1, z1, s0, s1] rows, with a box for culling. */
export function segmentsOf(road) {
    const rows = [];
    for (const pc of road.pieces) {
        for (let i = 0; i + 1 < pc.n; i++) {
            const a = 3 * i, b = a + 3;
            rows.push({ x0: pc.points[a], z0: pc.points[a + 2], x1: pc.points[b], z1: pc.points[b + 2], s0: pc.from + i * pc.step, s1: pc.from + (i + 1) * pc.step });
        }
    }
    return rows;
}

// ---------------------------------------------------------------------------------------------------------------
// Geometry: oriented rectangles { cx, cz, ax, az, hx, hz } (first axis a, second (−az, ax)), discs, segments
// ---------------------------------------------------------------------------------------------------------------
export function rectsOverlap(A, B) {
    const dx = B.cx - A.cx, dz = B.cz - A.cz;
    const axes = [A.ax, A.az, -A.az, A.ax, B.ax, B.az, -B.az, B.ax];
    for (let k = 0; k < 8; k += 2) {
        const ux = axes[k], uz = axes[k + 1];
        const ra = A.hx * Math.abs(A.ax * ux + A.az * uz) + A.hz * Math.abs(-A.az * ux + A.ax * uz);
        const rb = B.hx * Math.abs(B.ax * ux + B.az * uz) + B.hz * Math.abs(-B.az * ux + B.ax * uz);
        if (Math.abs(dx * ux + dz * uz) >= ra + rb) return false;
    }
    return true;
}
export function pointRect(x, z, R) {
    const dx = x - R.cx, dz = z - R.cz, lx = dx * R.ax + dz * R.az, lz = dz * R.ax - dx * R.az;
    const ex = Math.max(Math.abs(lx) - R.hx, 0), ez = Math.max(Math.abs(lz) - R.hz, 0);
    return Math.sqrt(ex * ex + ez * ez);
}
export function pointSegment(x, z, x0, z0, x1, z1) {
    const ex = x1 - x0, ez = z1 - z0, l2 = ex * ex + ez * ez;
    let t = ((x - x0) * ex + (z - z0) * ez) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = x - (x0 + t * ex), qz = z - (z0 + t * ez);
    return Math.sqrt(qx * qx + qz * qz);
}
function corners(R) {
    const bx = -R.az, bz = R.ax, out = [];
    for (const [sa, sb] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) out.push(R.cx + sa * R.hx * R.ax + sb * R.hz * bx, R.cz + sa * R.hx * R.az + sb * R.hz * bz);
    return out;
}
/** The distance between a segment and a rectangle: 0 if they meet; else the least of the vertices' distances. */
export function segmentRect(x0, z0, x1, z1, R) {
    const ex = x1 - x0, ez = z1 - z0, len = Math.sqrt(ex * ex + ez * ez);
    if (rectsOverlap(R, { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, ax: ex / len, az: ez / len, hx: len / 2, hz: 0 })) return 0;
    let d = Math.min(pointRect(x0, z0, R), pointRect(x1, z1, R));
    const c = corners(R);
    for (let k = 0; k < 8; k += 2) d = Math.min(d, pointSegment(c[k], c[k + 1], x0, z0, x1, z1));
    return d;
}
/** A rectangle's bounding box. */
export function rectBox(R) {
    const ex = R.hx * Math.abs(R.ax) + R.hz * Math.abs(R.az), ez = R.hx * Math.abs(R.az) + R.hz * Math.abs(R.ax);
    return [R.cx - ex, R.cx + ex, R.cz - ez, R.cz + ez];
}
const grow = (R, g) => ({ ...R, hx: R.hx + g, hz: R.hz + g });

// ---------------------------------------------------------------------------------------------------------------
// The layout: candidates, their own tests, keep in one round (or greedily), per column or over whole roads
// ---------------------------------------------------------------------------------------------------------------
/** bump(τ): 1 to ½, 1 − smoothstep(2τ − 1) to 1, 0 beyond (§6.8). */
function bump(t) {
    if (t <= 0.5) return 1;
    if (t >= 1) return 0;
    const x = 2 * t - 1;
    return 1 - x * x * (3 - 2 * x);
}
const cmp = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };

/**
 * One layout: the game's roads (made by makeRoad), reserves (rects with a gap), sites, the recipe, and h₀ (a function of
 * world x, z that counts its reads). `variant` toggles the spike's alternatives: `propsVsBox` tests props against a
 * building's box grown by its margin and gap (not its pad's falloff).
 */
export class Layout {
    constructor({ L, seed, recipe, roads, reserves = [], sites = [], h0, variant = {} }) {
        Object.assign(this, { L, seed, recipe, roads, reserves, sites, h0, variant });
        this.segs = new Map(roads.map(r => [r.id, segmentsOf(r).map(sg => ({ ...sg, box: [Math.min(sg.x0, sg.x1), Math.max(sg.x0, sg.x1), Math.min(sg.z0, sg.z1), Math.max(sg.z0, sg.z1)] }))]));
        this.reservesGrown = reserves.map(rv => ({ ...rv, rect: grow(rv.rect, rv.gap) }));
        // r_b: the farthest any building's reach (its O⁺ and its approach) lies from its middle; r_p the largest prop
        const kinds = recipe.kinds;
        let rb = 0;
        for (const fr of recipe.frontage) {
            const g = fr.pad.margin + fr.pad.falloff + fr.gap;
            for (const { kind } of fr.kinds) {
                const k = kinds[kind];
                rb = Math.max(rb, Math.sqrt((k.width / 2 + g) * (k.width / 2 + g) + (k.depth / 2 + g) * (k.depth / 2 + g)));
                const along = Math.abs(k.door || 0) + fr.approach / 2, across = fr.setback[1] + k.depth / 2;
                rb = Math.max(rb, 1.25 * Math.sqrt(along * along + across * across) + 2);   // bends move a gate: a spike's margin
            }
        }
        this.rb = rb;
        this.rp = Math.max(0, ...recipe.props.map(p => p.radius));
        this.maxW = Math.max(...roads.map(r => r.width));
        this.stats = this.freshStats();
    }

    freshStats() { return { heights: 0, lots: 0, lotsOwn: 0, props: 0, propsOwn: 0, reach: 0, square: null, why: { roll: 0, kind: 0, ownRoad: 0, otherRoad: 0, reserve: 0, reliefs: 0, relief: 0, pass: 0 } }; }

    /** h₀ at a world point, counted, and its distance outside the column square being made (the reach a column needs). */
    height(x, z) {
        const st = this.stats;
        st.heights++;
        if (st.square) {
            const [x0, x1, z0, z1] = st.square;
            const d = Math.max(x0 - x, x - x1, z0 - z, z - z1, 0);
            if (d > st.reach) st.reach = d;
        }
        return this.h0(x, z);
    }

    density(road, s) {
        let D = 0;
        for (const site of this.sites) if (site.road === road.id) D = Math.max(D, bump(Math.abs(s - site.s) / site.extent));
        return D;
    }

    // --- the lattice along s (§6.3) ---
    lattice(tag, rule, road, side, q, j) {
        const seed = this.seed, memo = new Map();
        const u = (k) => { let v = memo.get(k); if (v === undefined) { v = keyedUnit(seed, tag, rule, road.id, side, k); memo.set(k, v); } return v; };
        const b = (k) => q * (k + j * (u(k) - 0.5));
        const index = (s) => { const k0 = Math.floor(s / q); if (s < b(k0)) return k0 - 1; if (s >= b(k0 + 1)) return k0 + 1; return k0; };
        return { u, b, index, place: (k) => q * (k + 0.5 + j * (u(k) - 0.5)) };
    }

    /** The ranges of s along a road whose segments come within `reach` (laterally included) of a box; null box: all. */
    sRanges(road, box, reach) {
        if (!box) return [road.span];
        const out = [];
        for (const sg of this.segs.get(road.id)) {
            const b = sg.box;
            if (b[1] + reach < box[0] || b[0] - reach > box[1] || b[3] + reach < box[2] || b[2] - reach > box[3]) continue;
            const last = out[out.length - 1];
            if (last && last[1] >= sg.s0) last[1] = sg.s1; else out.push([sg.s0, sg.s1]);
        }
        return out;
    }

    // --- buildings (§6.4–§6.5) ---
    lotCandidates(box, reach) {
        const out = [], seen = new Set(), R = this.recipe;
        R.frontage.forEach((fr, ri) => {
            for (const road of this.roads) {
                if (!fr.roads.includes(road.kind)) continue;
                const lateral = road.width / 2 + fr.setback[1] + Math.max(...fr.kinds.map(k => R.kinds[k.kind].depth)) / 2;
                for (const side of fr.sides === 0 ? [1, -1] : [fr.sides]) {
                    const lat = this.lattice(TAG.BREAK, fr.id, road, side, fr.width, fr.jitter);
                    for (const [sa, sb] of this.sRanges(road, box, reach + lateral)) {
                        for (let k = lat.index(sa) - 2; k <= lat.index(sb) + 1; k++) {
                            const key = `${ri}:${road.id}:${side}:${k}`;
                            if (seen.has(key)) continue;
                            seen.add(key);
                            const c = this.lot(fr, ri, road, side, k, lat);
                            if (c && (!box || inBox(c.cx, c.cz, box, reach))) out.push(c);
                        }
                    }
                }
            }
        });
        return out;
    }

    lot(fr, ri, road, side, k, lat) {
        const seed = this.seed, merge = fr.merge || 0;
        let k1 = k + 1;
        if (merge > 0) {
            const p = Math.floor(k / 2), merged = keyedUnit(seed, TAG.MERGE, fr.id, road.id, side, p) < merge;
            if (merged) { if (k !== 2 * p) return null; k1 = k + 2; }
        }
        const s0 = lat.b(k), s1 = lat.b(k1);
        if (s0 < road.span[0] || s1 > road.span[1]) return null;
        const sc = (s0 + s1) / 2, f = frameAt(road, sc);
        const c = { type: 'b', fr, ri, road, side, k, s0, s1, sc, cx: f.x, cz: f.z, prec: [road.rank, road.id, side > 0 ? 0 : 1, ri, k], own: undefined, keep: undefined, keepGreedy: undefined };
        // the kept roll and the kind: no heights
        const D = this.density(road, sc);
        c.rolled = keyedUnit(seed, TAG.KEEP, fr.id, road.id, side, k) < fr.keep[0] + (fr.keep[1] - fr.keep[0]) * D;
        const fits = fr.kinds.filter(({ kind }) => { const kd = this.recipe.kinds[kind]; return kd.width <= (s1 - s0) - 2 * fr.sideGap && fr.setback[1] + kd.depth <= fr.depth; });
        if (!fits.length) { c.kind = -1; return c; }
        let total = 0;
        for (const x of fits) total += x.weight;
        let pick = keyedUnit(seed, TAG.KIND, fr.id, road.id, side, k) * total, kind = fits[fits.length - 1].kind;
        for (const x of fits) { if (pick < x.weight) { kind = x.kind; break; } pick -= x.weight; }
        c.kind = kind;
        const kd = this.recipe.kinds[kind], W2 = road.width / 2;
        const setback = fr.setback[0] + keyedUnit(seed, TAG.SETBACK, fr.id, road.id, side, k) * (fr.setback[1] - fr.setback[0]);
        const out = W2 + setback + kd.depth / 2;
        c.cx = f.x + side * out * f.nx; c.cz = f.z + side * out * f.nz;
        c.yr = f.y;
        c.box = { cx: c.cx, cz: c.cz, ax: f.tx, az: f.tz, hx: kd.width / 2, hz: kd.depth / 2 };
        const g = fr.pad.margin + fr.pad.falloff + fr.gap;
        c.reach = grow(c.box, g);
        c.boxGap = grow(c.box, fr.pad.margin + fr.gap);
        // the approach: from the door on the box's front to the gate on the road's edge, `approach` wide
        const door = kd.door || 0;
        const Fx = c.cx - side * (kd.depth / 2) * f.nx + door * f.tx, Fz = c.cz - side * (kd.depth / 2) * f.nz + door * f.tz;
        const g2 = frameAt(road, sc + door), Gx = g2.x + side * W2 * g2.nx, Gz = g2.z + side * W2 * g2.nz;
        const dx = Gx - Fx, dz = Gz - Fz, len = Math.sqrt(dx * dx + dz * dz);
        c.gate = [Gx, Gz];
        c.appr = len > 0 ? { cx: (Fx + Gx) / 2, cz: (Fz + Gz) / 2, ax: dx / len, az: dz / len, hx: len / 2, hz: fr.approach / 2 } : null;
        c.bbox = rectBox(c.reach);
        if (c.appr) { const a = rectBox(c.appr); c.bbox = [Math.min(c.bbox[0], a[0]), Math.max(c.bbox[1], a[1]), Math.min(c.bbox[2], a[2]), Math.max(c.bbox[3], a[3])]; }
        return c;
    }

    /** A building candidate's own tests (§6.4), cheapest first; relief reads h₀ at its box's corners and middle. */
    ownB(c) {
        if (c.own !== undefined) return c.own;
        this.stats.lotsOwn++;
        c.own = false;
        const why = this.stats.why;
        if (!c.rolled) { why.roll++; return false; }
        if (c.kind < 0) { why.kind++; return false; }
        // its reach keeps out of every road's width, its own included
        for (const road of this.roads) {
            const half = road.width / 2;
            for (const sg of this.segs.get(road.id)) {
                const b = sg.box, cb = c.bbox;
                if (b[1] + half < cb[0] || b[0] - half > cb[1] || b[3] + half < cb[2] || b[2] - half > cb[3]) continue;
                if (segmentRect(sg.x0, sg.z0, sg.x1, sg.z1, c.reach) < half) { why[road === c.road ? 'ownRoad' : 'otherRoad']++; return false; }
            }
        }
        // its reach and approach keep out of every reserve, grown by its gap
        for (const rv of this.reservesGrown) {
            if (rectsOverlap(c.reach, rv.rect) || (c.appr && rectsOverlap(c.appr, rv.rect))) { why.reserve++; return false; }
        }
        why.reliefs++;
        // relief, and the pad's height
        const fr = c.fr, cs = corners(c.box);
        const g = this.height(c.cx, c.cz);
        let lo = g, hi = g;
        for (let m = 0; m < 8; m += 2) { const h = this.height(cs[m], cs[m + 1]); if (h < lo) lo = h; if (h > hi) hi = h; }
        if (hi - lo > fr.relief) { why.relief++; return false; }
        why.pass++;
        const st = fr.pad.step, clamped = Math.min(Math.max(g, c.yr - fr.pad.drop), c.yr + fr.pad.rise);
        c.y = st * Math.floor(clamped / st + 0.5);
        c.own = true;
        return true;
    }

    // --- props (§6.3) ---
    propCandidates(box, reach) {
        const out = [], seen = new Set(), R = this.recipe;
        R.along.forEach((ar, ri) => {
            for (const road of this.roads) {
                if (!ar.roads.includes(road.kind)) continue;
                const lateral = road.width / 2 + ar.offset[1];
                for (const side of ar.sides === 0 ? [1, -1] : [ar.sides]) {
                    const lat = this.lattice(TAG.PBREAK, ar.id, road, side, ar.spacing, ar.jitter);
                    for (const [sa, sb] of this.sRanges(road, box, reach + lateral)) {
                        for (let k = lat.index(sa) - 1; k <= lat.index(sb) + 1; k++) {
                            const key = `${ri}:${road.id}:${side}:${k}`;
                            if (seen.has(key)) continue;
                            seen.add(key);
                            const sc = lat.place(k);
                            if (sc < road.span[0] || sc > road.span[1]) continue;
                            const p = this.prop(ar, ri, road, side, k, sc);
                            if (!box || inBox(p.x, p.z, box, reach)) out.push(p);
                        }
                    }
                }
            }
        });
        return out;
    }

    prop(ar, ri, road, side, k, sc) {
        const seed = this.seed, f = frameAt(road, sc);
        const rolled = keyedUnit(seed, TAG.PKEEP, ar.id, road.id, side, k) < (ar.keep === undefined ? 1 : ar.keep);
        let total = 0;
        for (const x of ar.kinds) total += x.weight;
        let pick = keyedUnit(seed, TAG.PKIND, ar.id, road.id, side, k) * total, kind = ar.kinds[ar.kinds.length - 1].kind;
        for (const x of ar.kinds) { if (pick < x.weight) { kind = x.kind; break; } pick -= x.weight; }
        const off = road.width / 2 + ar.offset[0] + keyedUnit(seed, TAG.POFF, ar.id, road.id, side, k) * (ar.offset[1] - ar.offset[0]);
        return { type: 'p', ar, ri, road, side, k, sc, kind, r: this.recipe.props[kind].radius, rolled, x: f.x + side * off * f.nx, z: f.z + side * off * f.nz, prec: [ri, road.rank, road.id, side > 0 ? 0 : 1, k], own: undefined };
    }

    /** A prop's own tests: its disc out of every road's width and every reserve; then out of every kept building's reach. */
    ownP(p, keptNear) {
        if (p.own !== undefined) return p.own;
        this.stats.propsOwn++;
        p.own = false;
        if (!p.rolled) return false;
        for (const road of this.roads) {
            const lim = road.width / 2 + p.r;
            for (const sg of this.segs.get(road.id)) {
                const b = sg.box;
                if (b[1] + lim < p.x || b[0] - lim > p.x || b[3] + lim < p.z || b[2] - lim > p.z) continue;
                if (pointSegment(p.x, p.z, sg.x0, sg.z0, sg.x1, sg.z1) < lim) return false;
            }
        }
        for (const rv of this.reservesGrown) if (pointRect(p.x, p.z, rv.rect) < p.r) return false;
        for (const b of keptNear(p)) {
            const R = this.variant.propsVsBox ? b.boxGap : b.reach;
            if (pointRect(p.x, p.z, R) < p.r || (b.appr && pointRect(p.x, p.z, b.appr) < p.r)) return false;
        }
        p.own = true;
        return true;
    }

    // --- conflicts (§6.6) ---
    static conflictB(a, b) {
        const A = a.bbox, B = b.bbox;
        if (A[1] < B[0] || A[0] > B[1] || A[3] < B[2] || A[2] > B[3]) return false;
        if (rectsOverlap(a.reach, b.reach)) return true;
        if (b.appr && rectsOverlap(a.reach, b.appr)) return true;
        if (a.appr && rectsOverlap(a.appr, b.reach)) return true;
        if (a.appr && b.appr && rectsOverlap(a.appr, b.appr)) return true;
        return false;
    }

    /**
     * Makes column (cx, cz) alone, cold: the buildings and props it owns, kept in one round, and its pads. Counts the
     * candidates whose own tests ran and the heights read, and how far past its square the reads went.
     */
    makeColumn(cx, cz) {
        const L = this.L, sq = [cx * L, (cx + 1) * L, cz * L, (cz + 1) * L];
        this.stats = this.freshStats();
        this.stats.square = sq;
        const rb = this.rb, rp = this.rp;
        const lots = this.lotCandidates(sq, 3 * rp + 3 * rb).filter(c => c.kind >= 0);
        this.stats.lots = lots.length;
        this.stats.pieces = this.piecesNear(sq, 3 * rp + 4 * rb + this.maxW / 2);
        const grid = new Grid(2 * rb, lots);
        const keepB = (c) => {
            if (c.keep !== undefined) return c.keep;
            c.keep = false;
            if (!this.ownB(c)) return false;
            for (const o of grid.near(c.cx, c.cz, 2 * rb)) {
                if (o === c || cmp(o.prec, c.prec) >= 0) continue;
                if (Layout.conflictB(o, c) && this.ownB(o)) return false;
            }
            c.keep = true;
            return true;
        };
        const owns = (x, z) => x >= sq[0] && x < sq[1] && z >= sq[2] && z < sq[3];
        const buildings = lots.filter(c => owns(c.cx, c.cz) && keepB(c));
        // props: the places within 2·r_p of the square, against kept buildings near them; then one round among props
        const props = this.propCandidates(sq, 2 * rp);
        this.stats.props = props.length;
        const keptNear = (p) => grid.near(p.x, p.z, rb + p.r).filter(keepB);
        const pgrid = new Grid(Math.max(4 * rp, 1), props, (p) => [p.x, p.z]);
        const keepP = (p) => {
            if (!this.ownP(p, keptNear)) return false;
            for (const o of pgrid.near(p.x, p.z, 2 * rp)) {
                if (o === p || cmp(o.prec, p.prec) >= 0) continue;
                const dx = o.x - p.x, dz = o.z - p.z, rr = o.r + p.r;
                if (dx * dx + dz * dz < rr * rr && this.ownP(o, keptNear)) return false;
            }
            return true;
        };
        const keptProps = props.filter(p => owns(p.x, p.z) && keepP(p));
        for (const p of keptProps) p.y = this.height(p.x, p.z);
        return { buildings, props: keptProps, stamps: this.padStamps(buildings, cx, cz), stats: this.stats };
    }

    /** How many road pieces have a segment within `reach` of a box: what a column's RoadSource must give (caps.roads). */
    piecesNear(box, reach) {
        let n = 0;
        for (const road of this.roads) {
            for (const pc of road.pieces) {
                for (let i = 0; i + 1 < pc.n; i++) {
                    const x0 = Math.min(pc.points[3 * i], pc.points[3 * i + 3]), x1 = Math.max(pc.points[3 * i], pc.points[3 * i + 3]);
                    const z0 = Math.min(pc.points[3 * i + 2], pc.points[3 * i + 5]), z1 = Math.max(pc.points[3 * i + 2], pc.points[3 * i + 5]);
                    if (x1 + reach < box[0] || x0 - reach > box[1] || z1 + reach < box[2] || z0 - reach > box[3]) continue;
                    n++;
                    break;
                }
            }
        }
        return n;
    }

    /** Pads (§6.5, §6.7): a rect flatten each, after every game stamp, ids 2^31 + c·2^27 + i. */
    padStamps(buildings, cx, cz) {
        const mod3 = (v) => ((v % 3) + 3) % 3, c = 3 * mod3(cx) + mod3(cz);
        return buildings.map((b, i) => {
            const kd = this.recipe.kinds[b.kind], m = b.fr.pad.margin;
            return { id: 2147483648 + c * 134217728 + i, priority: this.recipe.priority + 1, anchor: { x: 0n, z: 0n },
                shape: { kind: 'rect', x: b.cx, z: b.cz, half: [kd.width / 2 + m, kd.depth / 2 + m], axis: [b.box.ax, b.box.az] },
                falloff: b.fr.pad.falloff, op: 'flatten', amount: b.y };
        });
    }

    /**
     * Over whole roads, offline (Q5): every candidate's own tests, then keep in one round and greedily, each in
     * precedence order. Props both ways, each against its way's kept buildings.
     */
    wholeRoads() {
        this.stats = this.freshStats();
        const rb = this.rb, rp = this.rp;
        const lots = this.lotCandidates(null, 0).filter(c => c.kind >= 0).sort((a, b) => cmp(a.prec, b.prec));
        for (const c of lots) this.ownB(c);
        const grid = new Grid(2 * rb, lots);
        let oneRound = 0, greedy = 0;
        for (const c of lots) {
            c.keep = false; c.keepGreedy = false;
            if (!c.own) continue;
            let blocked = false, blockedG = false;
            for (const o of grid.near(c.cx, c.cz, 2 * rb)) {
                if (o === c || cmp(o.prec, c.prec) >= 0 || !o.own || !Layout.conflictB(o, c)) continue;
                blocked = true;
                if (o.keepGreedy) blockedG = true;
            }
            c.keep = !blocked; c.keepGreedy = !blockedG;
            if (c.keep) oneRound++;
            if (c.keepGreedy) greedy++;
        }
        const own = lots.filter(c => c.own).length;
        const conflicted = lots.filter(c => c.own && !c.keepGreedy).length;
        // props: one round against one-round buildings; greedily against greedy buildings
        const props = this.propCandidates(null, 0).sort((a, b) => cmp(a.prec, b.prec));
        const tally = (keptOf) => {
            const kept = lots.filter(keptOf), g = new Grid(2 * rb, kept);
            const near = (p) => g.near(p.x, p.z, rb + p.r);
            for (const p of props) p.own = undefined;
            for (const p of props) this.ownP(p, near);
            const pg = new Grid(Math.max(4 * rp, 1), props, (p) => [p.x, p.z]);
            let one = 0, gr = 0;
            for (const p of props) {
                p.keepGreedy = false;
                if (!p.own) continue;
                let blocked = false, blockedG = false;
                for (const o of pg.near(p.x, p.z, 2 * rp)) {
                    if (o === p || cmp(o.prec, p.prec) >= 0 || !o.own) continue;
                    const dx = o.x - p.x, dz = o.z - p.z, rr = o.r + p.r;
                    if (dx * dx + dz * dz >= rr * rr) continue;
                    blocked = true;
                    if (o.keepGreedy) blockedG = true;
                }
                if (!blocked) one++;
                p.keepGreedy = !blockedG;
                if (p.keepGreedy) gr++;
            }
            return { own: props.filter(p => p.own).length, oneRound: one, greedy: gr };
        };
        const propsOne = tally(c => c.keep), propsGreedy = tally(c => c.keepGreedy);
        return {
            lots: { candidates: lots.length, own, oneRound, greedy, conflicted, lost: greedy ? 1 - oneRound / greedy : 0 },
            props: { candidates: props.length, againstOneRound: propsOne, againstGreedy: propsGreedy },
            heights: this.stats.heights,
            kept: lots.filter(c => c.keep),
        };
    }
}

function inBox(x, z, box, reach) {
    return x >= box[0] - reach && x <= box[1] + reach && z >= box[2] - reach && z <= box[3] + reach;
}

/** A uniform grid of buckets over items' points, for the neighbours within a radius. */
class Grid {
    constructor(size, items, at = (c) => [c.cx, c.cz]) {
        this.size = size; this.at = at; this.cells = new Map();
        for (const it of items) {
            const [x, z] = at(it), key = `${Math.floor(x / size)},${Math.floor(z / size)}`;
            let list = this.cells.get(key);
            if (!list) this.cells.set(key, (list = []));
            list.push(it);
        }
    }
    near(x, z, r) {
        const s = this.size, out = [];
        for (let i = Math.floor((x - r) / s); i <= Math.floor((x + r) / s); i++) {
            for (let j = Math.floor((z - r) / s); j <= Math.floor((z + r) / s); j++) {
                const list = this.cells.get(`${i},${j}`);
                if (!list) continue;
                for (const it of list) { const [ix, iz] = this.at(it), dx = ix - x, dz = iz - z; if (dx * dx + dz * dz <= r * r) out.push(it); }
            }
        }
        return out;
    }
}
