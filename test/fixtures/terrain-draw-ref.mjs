// EH21's reference (test/terrain-draw.test.mjs, docs/terrain-design.md §6.4): the vertex stage's function, as S12's model
// computes it (test/spikes/terrain/lib/lod.js), in f32 arithmetic emulated one operation at a time (Math.fround after
// each, no fused multiply-add), and the watertight check over every edge two drawn tiles share. Tiles are the library's
// DrawnTile: { dx, dz (columns from the camera's), level, i, j, edges (1 west, 2 east, 4 south, 8 north) }.

const f = Math.fround;

export function makeLod({ L = 1024, N = 64, K = 5, finestRange = 64, morph = 0.3 } = {}) {
    const QK = (1 << K) * N, sK = L / QK, ranges = [], starts = [], inv = [];
    for (let k = 0; k <= K; k++) ranges[k] = finestRange * (1 << (K - k));
    for (let k = 0; k <= K; k++) { starts[k] = f(ranges[k] * (1 - morph)); inv[k] = f(1 / f(ranges[k] - starts[k])); }
    return { L, N, K, QK, sK, ranges, starts, inv, morph };
}

/** A column's f32 bases from the camera (view.x, view.z local; dx, dz its offset in columns), and the next column's. */
export function bases(lod, view, dx, dz) {
    const L = lod.L;
    return { dx, dz, x0: f(dx * L - view.x), x1: f((dx + 1) * L - view.x), z0: f(dz * L - view.z), z1: f((dz + 1) * L - view.z) };
}

function canonical(lod, b, fx, fz, H, camY) {
    const x = fx === lod.QK ? b.x1 : f(b.x0 + f(fx * lod.sK));
    const z = fz === lod.QK ? b.z1 : f(b.z0 + f(fz * lod.sK));
    return [x, f(H(b.dx * lod.QK + fx, b.dz * lod.QK + fz) - camY), z];
}

export function levelVertex(lod, k, b, gx, gz, H, camY) {
    const sh = lod.K - k, fx = gx << sh, fz = gz << sh;
    const V = canonical(lod, b, fx, fz, H, camY);
    if (k === 0) return V;
    const ox = gx & 1, oz = gz & 1;
    if (!ox && !oz) return V;
    const step = 1 << sh;
    let A, B;
    if (ox && !oz) { A = canonical(lod, b, fx - step, fz, H, camY); B = canonical(lod, b, fx + step, fz, H, camY); }
    else if (!ox && oz) { A = canonical(lod, b, fx, fz - step, H, camY); B = canonical(lod, b, fx, fz + step, H, camY); }
    else { A = canonical(lod, b, fx + step, fz - step, H, camY); B = canonical(lod, b, fx - step, fz + step, H, camY); }
    const d = f(Math.sqrt(f(f(f(V[0] * V[0]) + f(V[1] * V[1])) + f(V[2] * V[2]))));
    const m = Math.min(1, Math.max(0, f(f(d - lod.starts[k]) * lod.inv[k])));
    const out = [0, 0, 0];
    for (let c = 0; c < 3; c++) { const T = f(f(A[c] + B[c]) * 0.5); out[c] = f(V[c] + f(f(T - V[c]) * m)); }
    return out;
}

/** Vertex (a, b) of a drawn tile: on a flagged edge, the coarser tile's computation; elsewhere its own. */
export function tileVertex(lod, tile, bs, a, b, H, camY) {
    const k = tile.level, N = lod.N, gx = tile.i * N + a, gz = tile.j * N + b, e = tile.edges;
    const onW = a === 0 && (e & 1), onE = a === N && (e & 2), onS = b === 0 && (e & 4), onN = b === N && (e & 8);
    if (k > 0 && (onW || onE || onS || onN)) {
        let cgx = gx, cgz = gz;
        if (onW || onE) { if (cgz & 1) cgz -= 1; } else if (cgx & 1) cgx -= 1;
        if ((onW || onE) && (onS || onN)) { cgx &= ~1; cgz &= ~1; }
        return levelVertex(lod, k - 1, bs, cgx >> 1, cgz >> 1, H, camY);
    }
    return levelVertex(lod, k, bs, gx, gz, H, camY);
}

const segmentDistance = (p, a, b) => {
    const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2], l2 = abx * abx + aby * aby + abz * abz;
    let t = l2 > 0 ? ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby + (p[2] - a[2]) * abz) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    return Math.hypot(p[0] - (a[0] + t * abx), p[1] - (a[1] + t * aby), p[2] - (a[2] + t * abz));
};

/**
 * Every edge shared by two drawn tiles, computed from both sides: the same polyline, each finer side's vertex equal, bit
 * for bit, to a vertex of the coarser side. Returns counts: pairs, crackedPairs, tJunctions, gaps, worstGap.
 */
export function checkWatertight(lod, tiles, view, H) {
    const R = 32, key = (dx, dz, k, i, j) => `${dx},${dz},${k},${i},${j}`, byKey = new Map(tiles.map(t => [key(t.dx, t.dz, t.level, t.i, t.j), t]));
    const across = (t, e) => {
        const n = 1 << t.level;
        let ni = t.i + (e === 1) - (e === 0), nj = t.j + (e === 3) - (e === 2), dx = t.dx, dz = t.dz;
        if (ni < 0) { ni += n; dx--; } else if (ni >= n) { ni -= n; dx++; }
        if (nj < 0) { nj += n; dz--; } else if (nj >= n) { nj -= n; dz++; }
        return [dx, dz, ni, nj];
    };
    const covering = (dx, dz, k, i, j) => { for (let q = k; q >= 0; q--) if (byKey.has(key(dx, dz, q, i >> (k - q), j >> (k - q)))) return q; return -1; };
    const baseCache = new Map(), bs = (dx, dz) => { const k = `${dx},${dz}`; if (!baseCache.has(k)) baseCache.set(k, bases(lod, view, dx, dz)); return baseCache.get(k); };
    const edge = (t, e) => {
        const N = lod.N, sh = lod.K - t.level, out = [];
        for (let s = 0; s <= N; s++) {
            const a = e === 0 ? 0 : e === 1 ? N : s, b = e === 2 ? 0 : e === 3 ? N : s;
            const along = ((e < 2 ? t.j * N + b : t.i * N + a) << sh) + (e < 2 ? t.dz : t.dx) * lod.QK;
            out.push({ along, p: tileVertex(lod, t, bs(t.dx, t.dz), a, b, H, view.y) });
        }
        return out;
    };
    const same3 = (p, q) => Object.is(p[0], q[0]) && Object.is(p[1], q[1]) && Object.is(p[2], q[2]);
    let pairs = 0, crackedPairs = 0, tJunctions = 0, gaps = 0, worstGap = 0;
    void R;
    for (const v of tiles) {
        for (const e of [1, 3]) {
            const [dx, dz, ni, nj] = across(v, e), c = covering(dx, dz, v.level, ni, nj), others = [];
            if (c >= 0) others.push(byKey.get(key(dx, dz, c, ni >> (v.level - c), nj >> (v.level - c))));
            else for (const [a, b] of e === 1 ? [[2 * ni, 2 * nj], [2 * ni, 2 * nj + 1]] : [[2 * ni, 2 * nj], [2 * ni + 1, 2 * nj]]) {
                const w = byKey.get(key(dx, dz, v.level + 1, a, b));
                if (w) others.push(w);
            }
            for (const w of others) {
                pairs++;
                const mine = edge(v, e), theirs = edge(w, e === 1 ? 0 : 2);
                const lo = Math.max(mine[0].along, theirs[0].along), hi = Math.min(mine[mine.length - 1].along, theirs[theirs.length - 1].along);
                const A = mine.filter(q => q.along >= lo && q.along <= hi), B = theirs.filter(q => q.along >= lo && q.along <= hi);
                const [fine, coarse] = A.length >= B.length ? [A, B] : [B, A];
                let ok = true;
                for (const q of fine) {
                    if (coarse.some(r => same3(q.p, r.p))) continue;
                    ok = false;
                    let best = Infinity;
                    for (let n = 0; n + 1 < coarse.length; n++) best = Math.min(best, segmentDistance(q.p, coarse[n].p, coarse[n + 1].p));
                    if (best <= 1e-5) tJunctions++; else { gaps++; worstGap = Math.max(worstGap, best); }
                }
                if (ok) for (const r of coarse) if (!fine.some(q => same3(q.p, r.p))) { ok = false; break; }
                if (!ok) crackedPairs++;
            }
        }
    }
    return { pairs, crackedPairs, tJunctions, gaps, worstGap };
}
