// null-graph/city's headless test for F3's lanes (docs/city-design.md §9): FH15, the lanes against a slow reference
// written from the schema gate's rows (§6.11, F3's rows), over whole roads, with its own hash, lattice, frames,
// settlements, density, starts, walk, stops and one-round cut. Every lane a column owns must equal the reference's bit
// for bit, and no other lane may appear. Then the reference's own lanes are checked against K10: no lane within its
// clearance of an earlier one, nor of a game road past its start. FH1–FH14 and FH17 are test/city.test.mjs and
// test/city-frontage.test.mjs. Seen failing first (Results).
//
//   npm run test:city

import test from 'node:test';
import assert from 'node:assert/strict';
import * as city from '../dist/city.js';
import * as T from '../dist/terrain.js';
import * as F from './fixtures/city-fixtures.mjs';
import * as S from './fixtures/city-shapes.mjs';

const TWO32 = 4294967296;

// ---------------------------------------------------------------------------------------------------------------
// The reference's hash and lattice, from the gate's rows (independent of the entry)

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
const NONE = 0xffffffff;
/** u under a tag at (rule, a game road's words, side, k). */
const u = (seed, tag, rule, road, side, k) => (refHash(seed, [ascii(tag), rule, road, NONE, NONE, NONE, NONE, side, k >>> 0, Math.floor(k / TWO32)]) >>> 8) / 16777216;
const place = (seed, tag, rule, road, q, j, k) => q * ((k + 0.5) + j * (u(seed, tag, rule, road, NONE, k) - 0.5));

function bump(t) {
    if (t <= 0.5) return 1;
    if (t >= 1) return 0;
    const x = 2 * t - 1;
    return 1 - (x * x) * (3 - 2 * x);
}

// ---------------------------------------------------------------------------------------------------------------
// Distances, from F1's, F2's and F3's rows

function pointSeg2(px, pz, ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az;
    let t = ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz);
    if (t < 0) t = 0; else if (t > 1) t = 1;
    const cx = ax + t * dx - px, cz = az + t * dz - pz;
    return cx * cx + cz * cz;
}
function segSeg2(a0x, a0z, a1x, a1z, b0x, b0z, b1x, b1z) {
    const rx = a1x - a0x, rz = a1z - a0z, tx = b1x - b0x, tz = b1z - b0z, den = rx * tz - rz * tx;
    if (den !== 0) {
        const wx = b0x - a0x, wz = b0z - a0z, t = (wx * tz - wz * tx) / den, v = (wx * rz - wz * rx) / den;
        if (t >= 0 && t <= 1 && v >= 0 && v <= 1) return 0;
    }
    return Math.min(pointSeg2(a0x, a0z, b0x, b0z, b1x, b1z), pointSeg2(a1x, a1z, b0x, b0z, b1x, b1z), pointSeg2(b0x, b0z, a0x, a0z, a1x, a1z), pointSeg2(b1x, b1z, a0x, a0z, a1x, a1z));
}
function pointRect2(x, z, R) {
    const dx = x - R.cx, dz = z - R.cz, lx = dx * R.ax + dz * R.az, lz = dz * R.ax - dx * R.az;
    const ex = Math.max(Math.abs(lx) - R.hx, 0), ez = Math.max(Math.abs(lz) - R.hz, 0);
    return ex * ex + ez * ez;
}
function overlap(A, B) {
    const dx = B.cx - A.cx, dz = B.cz - A.cz;
    const sep = (ux, uz) => Math.abs(dx * ux + dz * uz) >= (A.hx * Math.abs(A.ax * ux + A.az * uz) + A.hz * Math.abs(-A.az * ux + A.ax * uz)) + (B.hx * Math.abs(B.ax * ux + B.az * uz) + B.hz * Math.abs(-B.az * ux + B.ax * uz));
    return !(sep(A.ax, A.az) || sep(-A.az, A.ax) || sep(B.ax, B.az) || sep(-B.az, B.ax));
}
function segMeetsRect(x0, z0, x1, z1, rho, R) {
    const ex = x1 - x0, ez = z1 - z0, len = Math.sqrt(ex * ex + ez * ez);
    if (overlap(R, { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, ax: ex / len, az: ez / len, hx: len / 2, hz: 0 })) return true;
    const rr = rho * rho;
    if (pointRect2(x0, z0, R) < rr || pointRect2(x1, z1, R) < rr) return true;
    for (const [sa, sb] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) {
        const cx = (R.cx + (sa * R.hx) * R.ax) + (sb * R.hz) * -R.az, cz = (R.cz + (sa * R.hx) * R.az) + (sb * R.hz) * R.ax;
        if (pointSeg2(cx, cz, x0, z0, x1, z1) < rr) return true;
    }
    return false;
}

// ---------------------------------------------------------------------------------------------------------------
// The reference: a fixture whose pieces, reserves and sites all lie in one anchor's frame, over whole roads

function reference(fx, origin) {
    const L = fx.L, seed = fx.seed, R = fx.recipe, rules = R.settlements ?? [], laneRules = R.lanes ?? [];
    const pieces = fx.lines.flatMap(({ line, resample }) => city.roadFromPolyline(line, resample === undefined ? undefined : { resample }).pieces)
        .filter(p => p.anchor.x === origin.x && p.anchor.z === origin.z);
    const roads = new Map();
    for (const p of pieces) {
        if (!roads.has(p.id)) roads.set(p.id, { id: p.id, rank: p.rank, kind: p.kind, width: p.width, span: p.span, pieces: [] });
        roads.get(p.id).pieces.push(p);
    }
    for (const r of roads.values()) r.pieces.sort((a, b) => a.from - b.from);
    const pieceFor = (r, s) => {
        let best;
        for (const p of r.pieces) if (p.from <= s) best = p;
        return best && s <= best.from + (best.points.length / 3 - 1) * best.step ? best : undefined;
    };
    const frame = (p, s) => {
        const n = p.points.length / 3, P = p.points, v = (s - p.from) / p.step;
        let i = Math.floor(v);
        if (i > n - 2) i = n - 2;
        if (i < 0) i = 0;
        const f = v - i, a = 3 * i, dx = P[a + 3] - P[a], dz = P[a + 5] - P[a + 2], l = Math.sqrt(dx * dx + dz * dz);
        return { x: P[a] + f * (P[a + 3] - P[a]), z: P[a + 2] + f * (P[a + 5] - P[a + 2]), tx: dx / l, tz: dz / l };
    };
    let reads = 0;
    const colOf = (x, z) => { const fx_ = Math.floor(x / L), fz_ = Math.floor(z / L); return { col: { x: origin.x + BigInt(fx_), z: origin.z + BigInt(fz_) }, x: x - fx_ * L, z: z - fz_ * L }; };
    const h0 = (x, z) => { const o = colOf(x, z); reads++; return T.sampleHeight(fx.groundRecipe, seed, fx.groundStamps, o.col, o.x, o.z); };
    const field = (name, x, z) => {
        const o = colOf(x, z);
        if (name === 'height') return T.sampleHeight(fx.groundRecipe, seed, fx.groundStamps, o.col, o.x, o.z);
        if (name === 'slope') { const g = T.sampleGradient(fx.groundRecipe, seed, fx.groundStamps, o.col, o.x, o.z); return 1 / Math.sqrt(1 + g[1] * g[1] + g[2] * g[2]); }
        return fx.fields[name](o.col, o.x, o.z);
    };
    const sites = (fx.places ?? []).filter(p => p.anchor.x === origin.x && p.anchor.z === origin.z).map(p => p.site);

    // settlements: sites, then each rule's kept places no site suppresses
    const settled = new Map();
    for (const r of roads.values()) {
        const own = sites.filter(s => s.road === r.id).map(s => ({ c: s.s, e: s.extent, rule: s.rule }));
        const list = own.slice();
        rules.forEach((rule, ri) => {
            if (!rule.roads.includes(r.kind)) return;
            for (let k = Math.floor(r.span[0] / rule.spacing) - 2; k <= Math.ceil(r.span[1] / rule.spacing) + 2; k++) {
                const c = place(seed, 'SBRK', rule.id, r.id, rule.spacing, rule.jitter, k);
                if (c < r.span[0] || c > r.span[1]) continue;
                const p = pieceFor(r, c);
                if (!p || !(u(seed, 'SKEP', rule.id, r.id, NONE, k) < rule.keep)) continue;
                const e = rule.extent[0] + u(seed, 'SEXT', rule.id, r.id, NONE, k) * (rule.extent[1] - rule.extent[0]);
                if (own.some(s => Math.abs(c - s.c) < e + s.e)) continue;
                const f = frame(p, c);
                if ((rule.where ?? []).some(b => { const v = field(b.field, f.x, f.z); return (b.from !== undefined && !(v >= b.from)) || (b.to !== undefined && !(v < b.to)); })) continue;
                list.push({ c, e, rule: ri });
            }
        });
        settled.set(r.id, list);
    }
    const D = (list, s, li) => list.reduce((d, st) => (li >= 0 && rules[st.rule].lanes !== li ? d : Math.max(d, bump(Math.abs(s - st.c) / st.e))), 0);

    // starts over whole roads
    const starts = [];
    laneRules.forEach((rule, li) => {
        for (const r of roads.values()) {
            const list = settled.get(r.id);
            if (!list.some(st => rules[st.rule].lanes === li)) continue;
            for (let j = Math.floor(r.span[0] / rule.spacing) - 2; j <= Math.ceil(r.span[1] / rule.spacing) + 2; j++) {
                const c = place(seed, 'LBRK', rule.id, r.id, rule.spacing, rule.jitter, j);
                if (c < r.span[0] || c > r.span[1]) continue;
                const p = pieceFor(r, c);
                if (!p) continue;
                const Dl = D(list, c, li);
                if (!(Dl > 0)) continue;
                const f = frame(p, c), nx = -f.tz, nz = f.tx;
                for (const side of rule.sides === 0 ? [1, -1] : [rule.sides]) {
                    if (!(u(seed, 'LKEP', rule.id, r.id, side === 1 ? 0 : 1, j) < rule.keep * Dl)) continue;
                    starts.push({ r, li, rule, side, j, x: f.x + (side * (r.width / 2)) * nx, z: f.z + (side * (r.width / 2)) * nz, dx: side * nx, dz: side * nz });
                }
            }
        }
    });
    starts.sort((a, b) => a.r.rank - b.r.rank || a.r.id - b.r.id || a.li - b.li || b.side - a.side || a.j - b.j);

    // the walks: every game road segment and every reserve, nothing culled
    const segs = [];
    for (const p of pieces) for (let i = 0; i + 5 < p.points.length; i += 3) segs.push({ id: p.id, half: p.width / 2, a: [p.points[i], p.points[i + 2]], b: [p.points[i + 3], p.points[i + 5]] });
    const reserves = fx.reserves.filter(r => r.anchor.x === origin.x && r.anchor.z === origin.z);
    const stops = (a, originToo, x0, z0, x1, z1) => {
        const c = a.rule.clearance;
        for (const s of segs) {
            if (!originToo && s.id === a.r.id) continue;
            const r = c + s.half;
            if (segSeg2(x0, z0, x1, z1, s.a[0], s.a[1], s.b[0], s.b[1]) < r * r) return true;
        }
        for (const g of reserves) {
            const sh = g.shape;
            if (sh.kind === 'disc') { const r = (sh.radius + g.gap) + c; if (pointSeg2(sh.x, sh.z, x0, z0, x1, z1) < r * r) return true; }
            else if (sh.kind === 'rect') { if (segMeetsRect(x0, z0, x1, z1, g.gap + c, { cx: sh.x, cz: sh.z, ax: sh.axis[0], az: sh.axis[1], hx: sh.half[0], hz: sh.half[1] })) return true; }
            else { const r = (sh.width / 2 + g.gap) + c; for (let i = 0; i + 1 < sh.points.length; i++) if (segSeg2(x0, z0, x1, z1, sh.points[i].x, sh.points[i].z, sh.points[i + 1].x, sh.points[i + 1].z) < r * r) return true; }
        }
        return false;
    };
    for (const a of starts) {
        const rule = a.rule, step = rule.step, T_ = rule.turns, [Rc, Rs] = rule.turn, free = (rule.clearance + rule.width) / rule.spread;
        let x = a.x, z = a.z, dx = a.dx, dz = a.dz, y = h0(x, z);
        const pts = [x, y, z];
        for (let k = 0; k < Math.floor(rule.length / step); k++) {
            const H = new Array(2 * T_ + 1);
            H[T_] = [dx, dz];
            let p = [dx, dz], m = [dx, dz];
            for (let i = 1; i <= T_; i++) {
                const ax = Rc * p[0] - Rs * p[1], az = Rs * p[0] + Rc * p[1], l = Math.sqrt(ax * ax + az * az);
                p = [ax / l, az / l]; H[T_ + i] = p;
                const bx = Rc * m[0] + Rs * m[1], bz = Rc * m[1] - Rs * m[0], n = Math.sqrt(bx * bx + bz * bz);
                m = [bx / n, bz / n]; H[T_ - i] = m;
            }
            let best = null;
            for (let i = -T_; i <= T_; i++) {
                const h = H[T_ + i], ai = h[0] * a.dx + h[1] * a.dz;
                if (ai < rule.spread) continue;
                const qx = x + step * h[0], qz = z + step * h[1], qy = h0(qx, qz), g = Math.abs(qy - y) / step;
                if (g > rule.slope) continue;
                const v = (rule.cost.slope * g + rule.cost.turn * Math.abs(i)) - rule.cost.away * ai;
                if (best === null || v < best.v) best = { v, h, qx, qy, qz };
            }
            if (best === null || stops(a, k * step >= free, x, z, best.qx, best.qz)) break;
            x = best.qx; z = best.qz; y = best.qy; dx = best.h[0]; dz = best.h[1];
            pts.push(x, y, z);
        }
        a.pts = pts;
        a.steps = pts.length / 3 - 1;
    }

    // the one round against earlier own walks, whole
    const own = starts.filter(a => a.steps >= 2);
    let fields = 0;
    own.forEach((a, ia) => {
        let m = a.steps;
        for (let i = 0; i < m; i++) {
            const A = a.pts;
            if (own.slice(0, ia).some(b => {
                const B = b.pts, r = a.rule.clearance + b.rule.width / 2;
                for (let n = 0; n < b.steps; n++) if (segSeg2(A[3 * i], A[3 * i + 2], A[3 * i + 3], A[3 * i + 5], B[3 * n], B[3 * n + 2], B[3 * n + 3], B[3 * n + 5]) < r * r) return true;
                return false;
            })) { m = i; break; }
        }
        a.cut = m;
        a.blockers = [];
    });
    const kept = [];
    for (const a of own) {
        if (a.cut < 2 || a.cut * a.rule.step < (a.rule.least ?? 0)) continue;     // Q11: dropped, but still cuts later walks (own)
        const m = a.cut, fx_ = Math.floor(a.x / L), fz_ = Math.floor(a.z / L), P = new Float64Array(3 * (m + 1)), A = a.pts;
        for (let i = 0; i <= m; i++) {
            P[3 * i] = A[3 * i] - fx_ * L;
            P[3 * i + 2] = A[3 * i + 2] - fz_ * L;
            P[3 * i + 1] = i === 0 || i === m ? A[3 * i + 1] : (0.25 * A[3 * i - 2] + 0.5 * A[3 * i + 1]) + 0.25 * A[3 * i + 4];
        }
        kept.push({ a, owner: { x: origin.x + BigInt(fx_), z: origin.z + BigInt(fz_) }, points: P, key: `${a.r.id}.${a.rule.id}.${a.side}.${a.j}` });
    }
    // a lane ending in a field: cut by a walk that was itself cut before reaching it
    for (const k of kept) {
        if (k.a.cut === k.a.steps) continue;
        const A = k.a.pts, i = k.a.cut;
        const byKept = kept.some(o => o !== k && own.indexOf(o.a) < own.indexOf(k.a) && (() => {
            const B = o.a.pts, r = k.a.rule.clearance + o.a.rule.width / 2;
            for (let n = 0; n < o.a.cut; n++) if (segSeg2(A[3 * i], A[3 * i + 2], A[3 * i + 3], A[3 * i + 5], B[3 * n], B[3 * n + 2], B[3 * n + 3], B[3 * n + 5]) < r * r) return true;
            return false;
        })());
        if (!byKept) fields++;
    }
    return { kept, starts, own, segs, reads, fields };
}

/** Every lane the layout gives a block of columns, by key. */
function laneMap(layout, block) {
    const out = new Map();
    for (const c of block) for (const l of layout.cell(c).lanes) out.set(`${l.key.road}.${l.key.lane.rule}.${l.key.lane.side}.${l.key.lane.j}`, { l, c });
    return out;
}
const columns = (x0, x1, z0, z1) => { const out = []; for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) out.push({ x, z }); return out; };

test('FH15: lanes against a slow reference walk over whole roads, bit for bit, ties among them; truncation only against earlier walks; no lane within its clearance of another, nor of a road past its start', () => {
    const cases = [{ fx: F.windingFixture([F.SITES[0]]), origin: F.SITES[0], block: columns(-1n, 3n, -3n, 1n) }];
    for (let n = 1; n < 200; n += 2) { const fx = S.randomFixture(n); cases.push({ fx, origin: fx.origin, block: columns(-1n, 4n, -1n, 4n) }); }
    // ties: a zero cost leaves every heading the filters pass equal, and the walk takes the lowest i
    for (let n = 1; n < 40; n += 2) {
        const fx = S.randomFixture(n), lanes = fx.recipe.lanes.map(l => ({ ...l, cost: { slope: 0, turn: 0, away: 0 } }));
        cases.push({ fx: { ...fx, name: `${fx.name} with ties`, recipe: { ...fx.recipe, lanes } }, origin: fx.origin, block: columns(-1n, 4n, -1n, 4n) });
    }
    let lanes = 0, cut = 0, fields = 0, walks = 0, points = 0, hills = 0, short = 0;
    for (const { fx, origin, block } of cases) {
        const ref = reference(fx, origin), got = laneMap(F.makeLayout(city, fx), block);
        const want = new Map(ref.kept.map(k => [k.key, k]));
        for (const [key, { l, c }] of got) assert.ok(want.has(key), `${fx.name}: lane ${key} of (${c.x}, ${c.z}) is not the reference's`);
        for (const [key, k] of want) {
            const g = got.get(key);
            assert.ok(g, `${fx.name}: the reference's lane ${key} (${k.a.cut} steps, owner (${k.owner.x}, ${k.owner.z})) is missing`);
            assert.ok(g.c.x === k.owner.x && g.c.z === k.owner.z && g.l.anchor.x === k.owner.x && g.l.anchor.z === k.owner.z, `${fx.name}: lane ${key}'s owner`);
            assert.equal(g.l.points.length, k.points.length, `${fx.name}: lane ${key} holds ${g.l.points.length / 3} points, the reference ${k.points.length / 3}`);
            for (let i = 0; i < k.points.length; i++) assert.ok(Object.is(g.l.points[i], k.points[i]), `${fx.name}: lane ${key}'s coordinate ${i} is ${g.l.points[i]}, the reference's ${k.points[i]}`);
            assert.ok(g.l.step === k.a.rule.step && g.l.width === k.a.rule.width + 2 * k.a.rule.falloff && g.l.rank === k.a.rule.rank && g.l.kind === k.a.rule.kind, `${fx.name}: lane ${key}'s head`);
            points += k.points.length / 3;
        }
        // K10 on the reference's kept lanes: a later lane keeps its clearance from every earlier one's kept part (the
        // cut used the whole walk, so the kept parts are farther still), and from every game road past its start
        const kept = ref.kept;
        for (let q = 0; q < kept.length; q++) {
            const a = kept[q].a, A = a.pts, free = (a.rule.clearance + a.rule.width) / a.rule.spread;
            for (let i = 0; i < a.cut; i++) {
                for (let p = 0; p < q; p++) {
                    const b = kept[p].a, B = b.pts, r = a.rule.clearance + b.rule.width / 2;
                    for (let n = 0; n < b.cut; n++) {
                        assert.ok(!(segSeg2(A[3 * i], A[3 * i + 2], A[3 * i + 3], A[3 * i + 5], B[3 * n], B[3 * n + 2], B[3 * n + 3], B[3 * n + 5]) < r * r), `${fx.name}: lane ${kept[q].key} comes within its clearance of ${kept[p].key}`);
                    }
                }
                for (const s of ref.segs) {
                    if (s.id === a.r.id && i * a.rule.step < free) continue;
                    const r = a.rule.clearance + s.half;
                    assert.ok(!(segSeg2(A[3 * i], A[3 * i + 2], A[3 * i + 3], A[3 * i + 5], s.a[0], s.a[1], s.b[0], s.b[1]) < r * r), `${fx.name}: lane ${kept[q].key}'s segment ${i} comes within its clearance of road ${s.id}`);
                }
            }
        }
        short += ref.own.filter(a => a.cut >= 2 && a.cut * a.rule.step < (a.rule.least ?? 0)).length;
        lanes += kept.length; walks += ref.starts.length; fields += ref.fields; cut += kept.filter(k => k.a.cut < k.a.steps).length;
        if (fx.recipe.lanes === F.WINDING_RECIPE.lanes) hills = kept.length;
    }
    console.log(`        FH15: ${cases.length} fixtures: ${walks} walks, ${lanes} lanes kept (${hills} over the hills; ${cut} cut by an earlier walk, ${fields} of them in a field; ${short} dropped for least), ${points} points, each equal to the reference`);
    assert.ok(lanes > 1000 && hills > 5 && cut > 50 && fields > 5 && short > 20, 'the fixtures exercise too little of the walk and the cut');
});
