// Independent geometry for the city's F2 tests (docs/city-design.md §9: FH5–FH7, FH12): polygons clipped by
// Sutherland–Hodgman and closest-point distances, not the entry's separating axes, so a mistake there shows; a
// building's shapes rebuilt from its record and the recipe; and random fixtures (crossing roads, sharp bends, road ends,
// reserves, merged lots). Node only: tests, not data, so plain Math is fine here.

/** A rectangle's corners: centre, unit first axis (ax, az), second (−az, ax), half-extents. */
export function rectPoly(cx, cz, ax, az, hx, hz) {
    const bx = -az, bz = ax;
    return [
        [cx + hx * ax + hz * bx, cz + hx * az + hz * bz], [cx - hx * ax + hz * bx, cz - hx * az + hz * bz],
        [cx - hx * ax - hz * bx, cz - hx * az - hz * bz], [cx + hx * ax - hz * bx, cz + hx * az - hz * bz],
    ];
}

export function area(P) {
    let s = 0;
    for (let i = 0; i < P.length; i++) { const [x0, z0] = P[i], [x1, z1] = P[(i + 1) % P.length]; s += x0 * z1 - x1 * z0; }
    return s / 2;
}
const ccw = P => (area(P) < 0 ? P.slice().reverse() : P);

/** The area two convex polygons share. */
export function clipArea(A, B) {
    let out = ccw(A);
    const C = ccw(B);
    for (let i = 0; i < C.length && out.length; i++) {
        const [ax, az] = C[i], [bx, bz] = C[(i + 1) % C.length];
        const side = p => (bx - ax) * (p[1] - az) - (bz - az) * (p[0] - ax);
        const inp = out;
        out = [];
        for (let k = 0; k < inp.length; k++) {
            const p = inp[k], q = inp[(k + 1) % inp.length], sp = side(p), sq = side(q);
            if (sp >= 0) out.push(p);
            if ((sp >= 0) !== (sq >= 0)) { const t = sp / (sp - sq); out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]); }
        }
    }
    return out.length >= 3 ? Math.abs(area(out)) : 0;
}

export function pointSegDist(px, pz, ax, az, bx, bz) {
    const ex = bx - ax, ez = bz - az, l2 = ex * ex + ez * ez;
    let t = l2 > 0 ? ((px - ax) * ex + (pz - az) * ez) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (ax + t * ex), pz - (az + t * ez));
}

const orient = (ax, az, bx, bz, cx, cz) => Math.sign((bx - ax) * (cz - az) - (bz - az) * (cx - ax));
function segsCross(a, b, c, d) {
    const o1 = orient(a[0], a[1], b[0], b[1], c[0], c[1]), o2 = orient(a[0], a[1], b[0], b[1], d[0], d[1]);
    const o3 = orient(c[0], c[1], d[0], d[1], a[0], a[1]), o4 = orient(c[0], c[1], d[0], d[1], b[0], b[1]);
    return o1 * o2 < 0 && o3 * o4 < 0;
}
export function segSegDist(a, b, c, d) {
    if (segsCross(a, b, c, d)) return 0;
    return Math.min(pointSegDist(a[0], a[1], c[0], c[1], d[0], d[1]), pointSegDist(b[0], b[1], c[0], c[1], d[0], d[1]),
        pointSegDist(c[0], c[1], a[0], a[1], b[0], b[1]), pointSegDist(d[0], d[1], a[0], a[1], b[0], b[1]));
}

/** Strictly inside a convex polygon. */
export function inside(P, x, z) {
    const C = ccw(P);
    for (let i = 0; i < C.length; i++) {
        const [ax, az] = C[i], [bx, bz] = C[(i + 1) % C.length];
        if ((bx - ax) * (z - az) - (bz - az) * (x - ax) <= 0) return false;
    }
    return true;
}
export function pointPolyDist(P, x, z) {
    if (inside(P, x, z)) return 0;
    let d = Infinity;
    for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; d = Math.min(d, pointSegDist(x, z, a[0], a[1], b[0], b[1])); }
    return d;
}
export function segPolyDist(P, a, b) {
    if (inside(P, a[0], a[1]) || inside(P, b[0], b[1])) return 0;
    let d = Infinity;
    for (let i = 0; i < P.length; i++) d = Math.min(d, segSegDist(P[i], P[(i + 1) % P.length], a, b));
    return d;
}
export function polyPolyDist(A, B) {
    if (clipArea(A, B) > 0) return 0;
    let d = Infinity;
    for (let i = 0; i < A.length; i++) d = Math.min(d, segPolyDist(B, A[i], A[(i + 1) % A.length]));
    return d;
}

/**
 * A building's shapes in a frame `origin` columns away, rebuilt from its record and the recipe as §6.11 gives them:
 * its box, pad, reach O⁺, approach Π, door point and gate.
 */
export function shapesOf(fx, b, owner, origin) {
    const L = fx.L, ox = Number(owner.x - origin.x) * L, oz = Number(owner.z - origin.z) * L;
    const rule = fx.recipe.frontage.find(f => f.id === b.key.rule), kind = fx.recipe.kinds[b.kind];
    const g = rule.pad.margin + rule.pad.falloff + rule.gap, side = b.key.side;
    const [fx_, fz_] = b.front, tx = -side * fz_, tz = side * fx_;
    const cx = b.x + ox, cz = b.z + oz, w = kind.width, d = kind.depth, door = kind.door ?? 0;
    const Dx = cx + door * fz_ + (d / 2) * fx_, Dz = cz - door * fx_ + (d / 2) * fz_;
    const Gx = b.gate[0] + ox, Gz = b.gate[1] + oz, l = Math.hypot(Gx - Dx, Gz - Dz);
    return {
        rule, kind, side, cx, cz, tx, tz, door: [Dx, Dz], gate: [Gx, Gz],
        box: rectPoly(cx, cz, tx, tz, w / 2, d / 2),
        pad: rectPoly(cx, cz, tx, tz, w / 2 + rule.pad.margin, d / 2 + rule.pad.margin),
        reach: rectPoly(cx, cz, tx, tz, w / 2 + g, d / 2 + g),
        path: rectPoly((Dx + Gx) / 2, (Dz + Gz) / 2, (Gx - Dx) / l, (Gz - Dz) / l, l / 2, rule.approach / 2),
    };
}

/** Each road segment of a fixture's pieces in a frame `origin` columns away: [a, b, half-width, road id]. */
export function segmentsOf(pieces, L, origin) {
    const out = [];
    for (const p of pieces) {
        const ox = Number(p.anchor.x - origin.x) * L, oz = Number(p.anchor.z - origin.z) * L, P = p.points;
        for (let i = 0; i + 5 < P.length; i += 3) out.push([[P[i] + ox, P[i + 2] + oz], [P[i + 3] + ox, P[i + 5] + oz], p.width / 2, p.id]);
    }
    return out;
}

/** A reserve's distance from a polygon less its gap: negative where they meet. */
export function reserveClearance(r, L, origin, P) {
    const ox = Number(r.anchor.x - origin.x) * L, oz = Number(r.anchor.z - origin.z) * L, sh = r.shape;
    if (sh.kind === 'disc') return pointPolyDist(P, sh.x + ox, sh.z + oz) - sh.radius - r.gap;
    if (sh.kind === 'rect') return polyPolyDist(P, rectPoly(sh.x + ox, sh.z + oz, sh.axis[0], sh.axis[1], sh.half[0], sh.half[1])) - r.gap;
    let d = Infinity;
    for (let i = 0; i + 1 < sh.points.length; i++) {
        d = Math.min(d, segPolyDist(P, [sh.points[i].x + ox, sh.points[i].z + oz], [sh.points[i + 1].x + ox, sh.points[i + 1].z + oz]));
    }
    return d - sh.width / 2 - r.gap;
}

/** A disc's distance from a reserve less the gap (props). */
export function reserveDiscClearance(r, L, origin, x, z, rad) {
    return reserveClearance(r, L, origin, [[x, z], [x, z], [x, z]]) - rad;
}

function lcg(seed) {
    let s = seed >>> 0;
    return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

/**
 * Random fixture n: 64 m cells on a gentle noise, 2 to 4 roads of sharp bends and crossings inside a 256 m square,
 * 0 to 3 reserves, one frontage rule (merges on half of them) and one along-rule. Odd ones (F3) add a settlement rule on
 * kind 0, a site on road 1, and short lanes of kind 2 at the least clearance the check accepts or a little more, which
 * the frontage and along-rules follow too.
 */
export function randomFixture(n) {
    const rnd = lcg(0xf5000000 + Math.imul(n, 7919)), U = (a, b) => a + (b - a) * rnd(), I = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    const L = 64, origin = { x: 0n, z: 0n };
    const groundRecipe = { version: 1, cellSize: L, finestLevel: 2, tileQuads: 16, base: 0, layers: [{ kind: 'value', lattice: 32, octaves: 1, amplitude: 1.5, gain: 0.5, salt: (0x5eed0000 + n) >>> 0 }], materials: [] };
    const kinds = [];
    for (let k = I(1, 3); k > 0; k--) { const w = U(3, 10); const e = rnd(); kinds.push({ width: w, depth: U(3, 9), height: U(4, 10), door: e < 0.3 ? 0 : e < 0.5 ? (rnd() < 0.5 ? -w / 2 : w / 2) : U(-w / 2, w / 2) }); }
    const margin = 1.4143 + 0.001 + U(0, 0.6), falloff = U(0, 2.5), gap = rnd() < 0.5 ? 0 : U(0, 1), g = margin + falloff + gap;
    const sideGap = g + 0.0011 + (rnd() < 0.5 ? 0 : U(0, 1.5)), s0 = g + 0.0011 + (rnd() < 0.5 ? 0 : U(0, 2)), s1 = s0 + U(0, 3);
    const wmax = Math.max(...kinds.map(k => k.width)), dmax = Math.max(...kinds.map(k => k.depth));
    const merge = rnd() < 0.5 ? 0 : U(0.2, 0.7);
    const frontage = [{
        id: I(0, 50), roads: [0, 1], sides: [0, 0, 1, -1][I(0, 3)], width: wmax * U(0.6, 1) + 2 * sideGap + U(0.001, 6), jitter: U(0, 0.4), merge,
        keep: [U(0.6, 1), 1], setback: [s0, s1], depth: s1 + dmax + U(0, 10), sideGap, approach: rnd() < 0.25 ? U(2 * sideGap, 2 * sideGap + 3) : U(1, 4),
        kinds: kinds.map((_, kind) => ({ kind, weight: U(0.2, 1) })), pad: { margin, falloff, step: 0.25, drop: 2, rise: 2 }, relief: 3, gap,
    }];
    const r = U(0.15, 0.6);
    const recipe = {
        format: 1, priority: 100, maxRoadWidth: 10, kinds, props: [{ radius: r, height: 3 }],
        along: [{ id: 99, roads: [0, 1], sides: 0, spacing: 2 * r + 0.01 + U(1, 6), jitter: U(0, 0.3), offset: [r + 0.002, r + 0.002 + U(0, 3)], kinds: [{ kind: 0, weight: 1 }] }],
        frontage,
    };
    const lines = [];
    for (let id = 1, nRoads = I(2, 4); id <= nRoads; id++) {
        let x = U(30, 226), z = U(30, 226), h = U(0, 2 * Math.PI);
        const pts = [x, 0, z];
        for (let s = I(3, 10); s > 0; s--) {
            h += rnd() < 0.35 ? U(-2.6, 2.6) : U(-0.4, 0.4);
            const l = U(10, 50);
            let nx = x + l * Math.cos(h), nz = z + l * Math.sin(h);
            if (nx < 10 || nx > 246 || nz < 10 || nz > 246) { h += Math.PI; nx = x + l * Math.cos(h); nz = z + l * Math.sin(h); }
            if (nx < 10 || nx > 246 || nz < 10 || nz > 246) break;
            x = nx; z = nz; pts.push(x, 0, z);
        }
        if (pts.length < 6) pts.push(x + 20, 0, z);
        lines.push({ line: { id, rank: I(0, 3), kind: I(0, 1), anchor: origin, width: U(4, 10), points: new Float64Array(pts) } });
    }
    const reserves = [];
    for (let i = I(0, 3); i > 0; i--) {
        const t = I(0, 2), x = U(20, 236), z = U(20, 236), gp = U(0, 2), a = U(0, 2 * Math.PI);
        if (t === 0) reserves.push({ id: i, anchor: origin, shape: { kind: 'disc', x, z, radius: U(1, 12) }, gap: gp });
        else if (t === 1) reserves.push({ id: i, anchor: origin, shape: { kind: 'rect', x, z, half: [U(1, 15), U(1, 10)], axis: [Math.cos(a), Math.sin(a)] }, gap: gp });
        else reserves.push({ id: i, anchor: origin, shape: { kind: 'corridor', width: U(1, 5), points: [{ x, z, y: 0 }, { x: x + 60 * Math.cos(a), z: z + 60 * Math.sin(a), y: 0 }] }, gap: gp });
    }
    const places = [];
    if (n % 2 === 1) {
        const width = U(1.5, 3), falloff = U(0, 2.5), a = U(0.05, 0.6), least = (width / 2 + falloff) + falloff + 0.0011;
        recipe.settlements = [{ id: 7, roads: [0], spacing: U(80, 200), jitter: U(0, 0.6), keep: U(0.5, 1), extent: [40, 120], lanes: 0 }];
        recipe.lanes = [{ id: 8, kind: 2, rank: 4, spacing: U(4, 16), jitter: U(0, 0.6), keep: 1, sides: [0, 0, 1, -1][I(0, 3)], width, falloff, step: rnd() < 0.5 ? 2 : 4,
            length: U(12, 44), turn: [Math.cos(a), Math.sin(a)], turns: I(0, 3), spread: U(0.2, 0.9), slope: U(0.05, 0.4),
            cost: { slope: U(0, 10), turn: U(0, 0.2), away: U(0, 1) }, clearance: least }];
        if (rnd() < 0.5) recipe.lanes[0].clearance = least + U(0, 3);
        if (rnd() < 0.7) recipe.lanes[0].paint = I(0, 3);
        recipe.frontage[0].roads = [0, 1, 2];
        recipe.along[0].roads = [0, 1, 2];
        places.push({ anchor: origin, site: { id: 1, road: 1, s: U(0, 60), extent: U(20, 120), rule: 0 } });
        // Q11: a quarter of the rules drop lanes shorter than 2 to 5 steps (no draw from the stream, so the rest holds)
        const L0 = recipe.lanes[0];
        if (n % 4 === 3) L0.least = L0.step * Math.min(Math.floor(L0.length / L0.step), 2 + ((n >> 2) % 4));
    }
    // atLeast: the lanes' clearance is the least the check accepts; FH5 takes it from the entry's check by bisection
    const atLeast = recipe.lanes?.[0].clearance === (recipe.lanes?.[0].width / 2 + recipe.lanes?.[0].falloff) + recipe.lanes?.[0].falloff + 0.0011;
    return { name: `random ${n}`, L, recipe, seed: (0xc17e0000 + n) >>> 0, groundRecipe, groundStamps: () => [], lines, reserves, places, fields: {}, origin, atLeast };
}

/** A road key in words: a game road's id, or a lane's origin, rule, side and j. */
export const keyName = k => (k.lane ? `lane (road ${k.road}, rule ${k.lane.rule}, ${k.lane.side === 1 ? 'right' : 'left'}, j ${k.lane.j})` : `road ${k.road}`);
export const sameKey = (a, b) => a.road === b.road && (!a.lane ? !b.lane : !!b.lane && a.lane.rule === b.lane.rule && a.lane.side === b.lane.side && a.lane.j === b.lane.j);

/** A lane record as the road piece the layout follows (§6.11, F3's "As a road"), its key beside it. */
export function lanePiece(l) {
    const n = l.points.length / 3;
    return { id: l.key.road, key: l.key, rank: l.rank, kind: l.kind, anchor: l.anchor, from: 0, step: l.step, points: l.points, span: [0, (n - 1) * l.step], width: l.width };
}
