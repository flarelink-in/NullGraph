// CS8's joins, in numbers: every seam between two deck slabs in a district, measured as the draw's vertex shader would
// place the slabs' corners: rows in f32 from their column's corner, the axis as two snorm16 (pack.ts), the column's
// offset from the camera's cell, then shaders.ts's boxVertex term by term in f32. A seam's gap is how far the second
// slab's edge stands off the first one's, across the joint: > 0 a crack, < 0 an overlap.
//
//   node test/spikes/city/cs8/seams.mjs [--district 0,1] [--direction x,z] [--grow metres] [--remedy normalize|snap|scaled]
//
// Remedies: 'normalize', the shader normalizes the unpacked axis; 'snap', that and every slab placed with the axis as
// the row holds it (the snorm16 pair, normalized in f64), so a district turns as one; 'scaled', each box grown in the
// shader by 2.2e-5 of its longer half plus 0.25 mm (snorm16's worst turn is 2.16e-5 rad); 'precise', the row's axis
// word carrying the direction to f32 (e.g. the smaller component in 29 bits, the larger from a square root).
// 'wall': a slab's side against a base's wall (a lot's building under the decks), where they meet.
//
// 'end': two slabs of one u-line end to end at a decked crossing's middle; 'tee': a v-line slab's end at a u-line
// slab's side. The camera's cell is the district site's.
import { DistrictLayout } from 'null-graph/city';
import { DeckWorld } from './decks.mjs';
import { ground, recipe, choices, SEED, decks } from './recipe.mjs';

const L = 1024, f = Math.fround;
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const district = arg('district', '0,0'), grow = Number(arg('grow', '0')), remedy = arg('remedy', 'none');
const direction = arg('direction', null)?.split(',').map(Number) ?? null;
const r = direction ? { ...recipe, directions: [...recipe.directions, direction] } : recipe;
const chosen = direction ? (key => (key.i === 0n && key.j === 0n ? { built: true, grid: 1, direction: recipe.directions.length } : undefined)) : choices;
const layout = new DistrictLayout({ recipe: r, seed: SEED, ground: { recipe: ground, stamps: () => [] }, choices: chosen });
const world = new DeckWorld({ layout, recipe: r, ground, seed: SEED, decks });
const [di, dj] = district.split(',').map(x => BigInt(x));
const d = world.district({ i: di, j: dj });
if (!d) throw new Error(`district ${district} has no decks`);

// pack.ts's axis, and unpack2x16snorm
const snorm = a => Math.floor(0.5 + 32767 * Math.min(1, Math.max(-1, a)));
const unsnorm = i => f(Math.max(i / 32767, -1));
const [ax, az] = d.toW(0, 0), cell = { x: Math.floor(ax / L), z: Math.floor(az / L) };
// the axis as the row holds it, normalized in f64: 'snap' places every slab with it
const q0 = Math.max(snorm(d.axis[0]) / 32767, -1), q1 = Math.max(snorm(d.axis[1]) / 32767, -1), ql = Math.hypot(q0, q1);
const sa = [q0 / ql, q1 / ql];
const snapW = (u, v) => [ax + u * sa[0] - v * sa[1], az + u * sa[1] + v * sa[0]];

// every slab, with its row as packed and its place in the district's frame
const slabs = [];
for (const [name, o] of d.byColumn) {
    const [cx, cz] = name.split(',').map(Number);
    for (const b of o.slabs) {
        const e = grow + (remedy === 'scaled' ? 2.2e-5 * Math.max(b.half[0], b.half[1]) + 0.25e-3 : 0);
        const half = e ? [b.half[0] + e, b.half[1] + e, b.half[2]] : b.half;
        const [u, v] = d.toUV(b.x + cx * L, b.z + cz * L);
        const [wx, wz] = remedy === 'snap' ? snapW(u, v) : [b.x + cx * L, b.z + cz * L];
        let du = unsnorm(snorm(b.axis[0])), dz = unsnorm(snorm(b.axis[1]));
        if (remedy === 'precise') { du = f(b.axis[0]); dz = f(b.axis[1]); }
        if (remedy === 'normalize' || remedy === 'snap') { const n = f(Math.sqrt(f(f(du * du) + f(dz * dz)))); du = f(du / n); dz = f(dz / n); }
        const row = { x: f(wx - cx * L), z: f(wz - cz * L), hu: f(half[0]), hv: f(half[1]), du, dz };
        const col = { x: f((cx - cell.x) * L), z: f((cz - cell.z) * L) };
        const k = Math.round((b.y + d.t - d.datum) / d.H);
        slabs.push({ row, col, u, v, hu: b.half[0], hv: b.half[1], k });
    }
}
// boxVertex's corner (su, sv) = (±1, ±1), x and z, in the camera cell's frame, f32 throughout
function corner(s, qu, qv) {
    const { row, col } = s, su = f(qu * row.hu), sv = f(qv * row.hv);
    const bx = f(row.x + col.x), bz = f(row.z + col.z);
    const x = f(f(bx + f(row.du * su)) + f(-row.dz * sv));
    const z = f(f(bz + f(row.dz * su)) + f(row.du * sv));
    return [x, z];
}
// signed distance of p from the line a→b, positive on the side `out` points to
function off(p, a, b, out) {
    const ex = b[0] - a[0], ez = b[1] - a[1], len = Math.hypot(ex, ez);
    let nx = -ez / len, nz = ex / len;
    if (nx * out[0] + nz * out[1] < 0) { nx = -nx; nz = -nz; }
    return (p[0] - a[0]) * nx + (p[1] - a[1]) * nz;
}
// the bases, as packed, for 'wall'
const bases = [];
for (const [name, o] of d.byColumn) {
    const [cx, cz] = name.split(',').map(Number);
    for (const b of o.bases) {
        const e = grow + (remedy === 'scaled' ? 2.2e-5 * Math.max(b.half[0], b.half[1]) + 0.25e-3 : 0);
        const [u, v] = d.toUV(b.x + cx * L, b.z + cz * L);
        const [wx, wz] = remedy === 'snap' ? snapW(u, v) : [b.x + cx * L, b.z + cz * L];
        let du = unsnorm(snorm(b.axis[0])), dz = unsnorm(snorm(b.axis[1]));
        if (remedy === 'precise') { du = f(b.axis[0]); dz = f(b.axis[1]); }
        if (remedy === 'normalize' || remedy === 'snap') { const n = f(Math.sqrt(f(f(du * du) + f(dz * dz)))); du = f(du / n); dz = f(dz / n); }
        // the base's own axis in the district's frame: along u (0) or along v (1)
        const along = Math.abs(b.axis[0] * d.axis[0] + b.axis[1] * d.axis[1]) > 0.5 ? 0 : 1;
        const [eu, ev] = along === 0 ? [b.half[0], b.half[1]] : [b.half[1], b.half[0]];
        bases.push({ row: { x: f(wx - cx * L), z: f(wz - cz * L), hu: f(b.half[0] + e), hv: f(b.half[1] + e), du, dz }, col: { x: f((cx - cell.x) * L), z: f((cz - cell.z) * L) },
            u, v, eu, ev, along, y0: b.y, y1: b.y + 2 * b.half[2], axis: b.axis });
    }
}
const byK = new Map();
for (const s of slabs) { if (!byK.has(s.k)) byK.set(s.k, []); byK.get(s.k).push(s); }
const near = (a, b) => Math.abs(a - b) < 1e-6;
const U = [d.axis[0], d.axis[1]], V = [-d.axis[1], d.axis[0]];
const found = { end: [], tee: [] };
let missing = 0;
for (const m of d.seams) {
    const level = byK.get(m.k) ?? [];
    if (m.kind === 'end') {
        const a = level.find(s => near(s.u, m.u) && near(s.v + s.hv, m.v)), b = level.find(s => near(s.u, m.u) && near(s.v - s.hv, m.v));
        if (!a || !b) { missing++; continue; }
        // a's +v end, b's −v end: b's corners off a's end line, out along +v
        const a1 = corner(a, -1, 1), a2 = corner(a, 1, 1);
        found.end.push(Math.min(-off(corner(b, -1, -1), a1, a2, V), -off(corner(b, 1, -1), a1, a2, V)) * -1);
    } else {
        // t's −u end against every u-line slab whose +u side it meets: two, end to end, at a decked crossing
        const t = level.find(s => near(s.v, m.v) && near(s.u - s.hu, m.u));
        const as = t ? level.filter(s => near(s.u + s.hu, m.u) && s.v - s.hv < m.v + t.hv - 1e-6 && s.v + s.hv > m.v - t.hv + 1e-6) : [];
        if (!t || !as.length) { missing++; continue; }
        // a's +u side, t's −u end: t's corners off a's side line, out along +u, where they meet it
        let worst = -Infinity;
        for (const a of as) {
            const a1 = corner(a, 1, -1), a2 = corner(a, 1, 1);
            for (const qv of [-1, 1]) if (t.v + qv * t.hv >= a.v - a.hv - 1e-6 && t.v + qv * t.hv <= a.v + a.hv + 1e-6) worst = Math.max(worst, off(corner(t, -1, qv), a1, a2, U));
            // t's corner beyond a's end: the end of a's side line within t's width instead
            for (const qa of [-1, 1]) if (a.v + qa * a.hv > t.v - t.hv + 1e-6 && a.v + qa * a.hv < t.v + t.hv - 1e-6) {
                const t1 = corner(t, -1, -1), t2 = corner(t, -1, 1);
                worst = Math.max(worst, -off(corner(a, 1, qa), t1, t2, U));
            }
        }
        found.tee.push(worst);
    }
}
// a slab's side against a base's wall: every u-line slab's ±u side, every v-line slab's ±v side, where a base's wall
// lies on the same line over part of its length and the base spans the slab's height
found.wall = [];
const wallsAt = new Map();      // the line's rounded coordinate → walls on it
for (const b of bases) {
    for (const [dir, sgn] of [[0, -1], [0, 1], [1, -1], [1, 1]]) {
        const at = dir === 0 ? b.u + sgn * b.eu : b.v + sgn * b.ev, key = `${dir},${Math.round(at * 100)}`;
        if (!wallsAt.has(key)) wallsAt.set(key, []);
        wallsAt.get(key).push({ b, dir, sgn, at });
    }
}
// the corner of base b's wall (dir, sgn) at its end t = ±1 along the wall, as the shader places it
function wallCorner(b, dir, sgn, t) {
    // in the base's own frame: its +u face is (1, ·); the district's u is the base's u when along === 0
    const [qu, qv] = b.along === 0 ? (dir === 0 ? [sgn, t] : [t, sgn]) : (dir === 0 ? [t, -sgn * Math.sign(b.axis[0] * -d.axis[1] + b.axis[1] * d.axis[0])] : [sgn * Math.sign(b.axis[0] * -d.axis[1] + b.axis[1] * d.axis[0]), t]);
    return corner(b, qu, qv);
}
let wallPairs = 0;
for (const s of slabs) {
    const along = s.hv > s.hu ? 'v' : 'u';      // a u-line slab runs along v
    for (const sgn of [-1, 1]) {
        const dir = along === 'v' ? 0 : 1, at = dir === 0 ? s.u + sgn * s.hu : s.v + sgn * s.hv;
        for (const k2 of [Math.round(at * 100) - 1, Math.round(at * 100), Math.round(at * 100) + 1]) {
            for (const w of wallsAt.get(`${dir},${k2}`) ?? []) {
                if (w.sgn === sgn || Math.abs(w.at - at) > 1e-6) continue;
                const b = w.b, sy0 = s.k * d.H + d.datum - d.t, sy1 = sy0 + d.t;
                if (!(b.y0 <= sy0 + 1e-6 && b.y1 >= sy1 - 1e-6)) continue;
                const [s0, s1] = dir === 0 ? [s.v - s.hv, s.v + s.hv] : [s.u - s.hu, s.u + s.hu];
                const [b0, b1] = dir === 0 ? [b.v - b.ev, b.v + b.ev] : [b.u - b.eu, b.u + b.eu];
                if (Math.min(s1, b1) - Math.max(s0, b0) < 1e-6) continue;
                // the slab's side line, from its two corners; the wall's two corners off it, out from the slab
                const qs = sgn;
                const a1 = dir === 0 ? corner(s, qs, -1) : corner(s, -1, qs), a2 = dir === 0 ? corner(s, qs, 1) : corner(s, 1, qs);
                const out = dir === 0 ? [U[0] * qs, U[1] * qs] : [V[0] * qs, V[1] * qs];
                let worst = -Infinity;
                for (const t of [-1, 1]) {
                    const c = wallCorner(b, dir, w.sgn, t), along2 = dir === 0 ? d.toUV(...[c[0] + cell.x * L, c[1] + cell.z * L])[1] : d.toUV(...[c[0] + cell.x * L, c[1] + cell.z * L])[0];
                    // only where the wall's end lies along the slab; else the slab's end against the wall
                    if (along2 >= s0 - 1e-3 && along2 <= s1 + 1e-3) worst = Math.max(worst, off(c, a1, a2, out));
                }
                for (const t of [-1, 1]) {
                    const along2 = t < 0 ? s0 : s1;
                    if (!(along2 > b0 + 1e-6 && along2 < b1 - 1e-6)) continue;
                    const c = dir === 0 ? corner(s, qs, t) : corner(s, t, qs), w1 = wallCorner(b, dir, w.sgn, -1), w2 = wallCorner(b, dir, w.sgn, 1);
                    worst = Math.max(worst, -off(c, w1, w2, out));
                }
                if (worst > -Infinity) { found.wall.push(worst); wallPairs++; }
            }
        }
    }
}
const mm = x => (1000 * x).toFixed(2);
console.log(`district ${district} on (${d.axis.map(x => x.toFixed(6)).join(', ')}), remedy ${remedy}; snorm16 axis (${unsnorm(snorm(d.axis[0]))}, ${unsnorm(snorm(d.axis[1]))}), length − 1 = ${(Math.hypot(unsnorm(snorm(d.axis[0])), unsnorm(snorm(d.axis[1]))) - 1).toExponential(2)}; grow ${grow} m; ${slabs.length} slabs, ${d.seams.length} seams (${missing} without both slabs)`);
for (const kind of ['end', 'tee', 'wall']) {
    const g = found[kind].sort((p, q) => p - q), n = g.length;
    if (!n) { console.log(`  ${kind}: none`); continue; }
    const q = p => g[Math.min(n - 1, Math.floor(p * n))];
    const open = g.filter(x => x > 0).length, wide = g.filter(x => x > 0.5e-3).length;
    console.log(`  ${kind}: ${n} seams; gap mm min ${mm(g[0])}, p50 ${mm(q(0.5))}, p99 ${mm(q(0.99))}, max ${mm(g[n - 1])}; ${open} open (> 0), ${wide} over 0.5 mm`);
}
const lengths = slabs.map(s => 2 * Math.max(s.hu, s.hv)).sort((p, q) => p - q);
console.log(`  slab lengths m: p50 ${lengths[lengths.length >> 1].toFixed(1)}, max ${lengths[lengths.length - 1].toFixed(1)}`);
