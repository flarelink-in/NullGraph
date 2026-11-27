// S12's model of drawing (docs/terrain-design.md §6.4 and §6.7), on the CPU, in f32 arithmetic emulated one operation
// at a time (Math.fround after each, no fused multiply-add): what the vertex stage is meant to compute. It settles the
// four points §6.4 asks S12 to specify and demonstrate:
//
//   1. a complete cover per ready column: the quadtree selected by node-box distance, a node split only when its four
//      children are resident (ancestors are pinned), roots always drawn;
//   2. a balancing pass across tiles and columns: wherever a leaf borders leaves two or more levels finer, those are
//      collapsed into their ancestor one level finer than the leaf, until no edge joins levels more than one apart;
//   3. the shared edge transition: a leaf records, for each edge, whether its neighbour there is one level coarser; its
//      vertices on such an edge are computed exactly as the coarser tile computes them (its level, its morph), and
//      its odd vertices there collapse onto the even one below, so the edge is the coarser tile's edge, with no
//      T-junction;
//   4. morphing compatible with the diagonal rule: an odd vertex moves toward the midpoint of the coarser edge it
//      splits — along x, along z, or, for an odd-odd vertex, along the cut from (a + 1, b − 1) to (a − 1, b + 1) — so
//      a fully morphed tile lies exactly on its parent's triangles (§6.3's cut is the same at every level).
//
// Positions are camera-relative. A vertex's x is its column's base plus its finest-level index times the finest
// spacing, or the next column's base on the column's far edge: every tile that holds a vertex forms it from the same
// inputs in the same order, so shared vertices are bit-identical without any tolerance.

const f = Math.fround;

export function makeLod({ L = 1024, N = 64, K = 5, finestRange = 64, morph = 0.3 } = {}) {
    const QK = (1 << K) * N, sK = L / QK;
    const ranges = [], starts = [], inv = [];
    for (let k = 0; k <= K; k++) ranges[k] = finestRange * (1 << (K - k));
    for (let k = 0; k <= K; k++) { starts[k] = f(ranges[k] * (1 - morph)); inv[k] = f(1 / f(ranges[k] - starts[k])); }
    return { L, N, K, QK, sK, ranges, starts, inv, morph };
}

/** Column bases for a camera at (camCol + local): f32 offsets of each column's origin, and of the next column's. */
export function bases(lod, cam, cx, cz) {
    const L = lod.L;
    return {
        cx, cz,
        x0: f((cx - cam.cx) * L - cam.x), x1: f((cx + 1 - cam.cx) * L - cam.x),
        z0: f((cz - cam.cz) * L - cam.z), z1: f((cz + 1 - cam.cz) * L - cam.z),
    };
}

/** The canonical unmorphed vertex at finest-level indices (fx, fz) of a column: [x, y, z] in f32, camera-relative. */
function canonical(lod, b, fx, fz, H, camY) {
    const x = fx === lod.QK ? b.x1 : f(b.x0 + f(fx * lod.sK));
    const z = fz === lod.QK ? b.z1 : f(b.z0 + f(fz * lod.sK));
    return [x, f(H(b.cx * lod.QK + fx, b.cz * lod.QK + fz) - camY), z];   // the stored height of the world vertex
}

/**
 * The vertex at level-k global indices (gx, gz) of a column, as a tile of level k computes it: canonical position,
 * then the level's morph toward the midpoint of the coarser edge it splits. `H(fx, fz)` gives the stored height at
 * finest indices (the same for every tile: I3).
 */
export function levelVertex(lod, k, b, gx, gz, H, cam) {
    const sh = lod.K - k, fx = gx << sh, fz = gz << sh;
    const V = canonical(lod, b, fx, fz, H, cam.y);
    if (k === 0) return V;
    const ox = gx & 1, oz = gz & 1;
    if (!ox && !oz) return V;
    const step = 1 << sh;
    let A, B;
    if (ox && !oz) { A = canonical(lod, b, fx - step, fz, H, cam.y); B = canonical(lod, b, fx + step, fz, H, cam.y); }
    else if (!ox && oz) { A = canonical(lod, b, fx, fz - step, H, cam.y); B = canonical(lod, b, fx, fz + step, H, cam.y); }
    else { A = canonical(lod, b, fx + step, fz - step, H, cam.y); B = canonical(lod, b, fx - step, fz + step, H, cam.y); }
    const d = f(Math.sqrt(f(f(f(V[0] * V[0]) + f(V[1] * V[1])) + f(V[2] * V[2]))));
    const m = Math.min(1, Math.max(0, f(f(d - lod.starts[k]) * lod.inv[k])));
    const out = [0, 0, 0];
    for (let c = 0; c < 3; c++) { const T = f(f(A[c] + B[c]) * 0.5); out[c] = f(V[c] + f(f(T - V[c]) * m)); }
    return out;
}

/**
 * The vertex (a, b) of a drawn tile { level k, i, j, edges: [west, east, south, north] true where the neighbour is one
 * level coarser }: on a flagged edge, the coarser tile's computation; elsewhere its own.
 */
export function tileVertex(lod, tile, bs, a, b, H, cam) {
    const k = tile.level, N = lod.N, gx = tile.i * N + a, gz = tile.j * N + b;
    const e = tile.edges;
    const onW = a === 0 && e[0], onE = a === N && e[1], onS = b === 0 && e[2], onN = b === N && e[3];
    if (k > 0 && (onW || onE || onS || onN)) {
        // along the flagged edge: even vertices are the coarser tile's, odd ones collapse onto the even one below
        let cgx = gx, cgz = gz;
        if (onW || onE) { if (cgz & 1) cgz -= 1; } else if (cgx & 1) cgx -= 1;
        if ((onW || onE) && (onS || onN)) { cgx &= ~1; cgz &= ~1; }     // a corner on two flagged edges: even both ways
        return levelVertex(lod, k - 1, bs, cgx >> 1, cgz >> 1, H, cam);
    }
    return levelVertex(lod, k, bs, gx, gz, H, cam);
}

// ---------------------------------------------------------------------------------------------------------------
// Selection, residency and balancing over a (2R + 1)² neighbourhood of columns (relative indices)
// ---------------------------------------------------------------------------------------------------------------
const key = (cx, cz, k, i, j) => `${cx},${cz},${k},${i},${j}`;

/** Distance from the camera to a node's box (camera-relative x and z; the column's height bounds). */
function nodeDistance(lod, cam, cx, cz, k, i, j, hb) {
    const T = lod.L / (1 << k), x0 = (cx - cam.cx) * lod.L - cam.x + i * T, z0 = (cz - cam.cz) * lod.L - cam.z + j * T;
    const dx = x0 > 0 ? x0 : x0 + T < 0 ? -(x0 + T) : 0, dz = z0 > 0 ? z0 : z0 + T < 0 ? -(z0 + T) : 0;
    const dy = hb[0] - cam.y > 0 ? hb[0] - cam.y : hb[1] - cam.y < 0 ? cam.y - hb[1] : 0;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * The drawn leaves: { leaves: Map key → { cx, cz, level, i, j, edges } }, after selection (split when wanted and all four
 * children are resident) and balancing. `resident(cx, cz, k, i, j)` says whether a tile is uploaded.
 */
export function select(lod, cam, resident, { R = 1, heightBounds = [0, 100], balanced = true, edgeRule = true } = {}) {
    const leaves = new Map();
    const split = new Set();                 // nodes whose four children are drawn (or split further)
    for (let cz = cam.cz - R; cz <= cam.cz + R; cz++) {
        for (let cx = cam.cx - R; cx <= cam.cx + R; cx++) {
            if (!resident(cx, cz, 0, 0, 0)) continue;            // an unready root: no surface there, not a crack
            const visit = (k, i, j) => {
                const wants = k < lod.K && nodeDistance(lod, cam, cx, cz, k, i, j, heightBounds) < lod.ranges[k + 1];
                const kids = [[2 * i, 2 * j], [2 * i + 1, 2 * j], [2 * i, 2 * j + 1], [2 * i + 1, 2 * j + 1]];
                if (wants && kids.every(([a, b]) => resident(cx, cz, k + 1, a, b))) {
                    split.add(key(cx, cz, k, i, j));
                    for (const [a, b] of kids) visit(k + 1, a, b);
                } else leaves.set(key(cx, cz, k, i, j), { cx, cz, level: k, i, j, edges: [false, false, false, false] });
            };
            visit(0, 0, 0);
        }
    }
    if (balanced) balance(lod, leaves, split);
    flagEdges(lod, leaves, edgeRule);
    return leaves;
}

/** The node adjacent to (cx, cz, k, i, j) across edge e (0 west, 1 east, 2 south, 3 north), at the same level. */
function across(lod, cx, cz, k, i, j, e) {
    const n = 1 << k;
    let ni = i + (e === 1) - (e === 0), nj = j + (e === 3) - (e === 2), ncx = cx, ncz = cz;
    if (ni < 0) { ni += n; ncx--; } else if (ni >= n) { ni -= n; ncx++; }
    if (nj < 0) { nj += n; ncz--; } else if (nj >= n) { nj -= n; ncz++; }
    return [ncx, ncz, ni, nj];
}

/** The drawn level covering a node: its own, an ancestor's (coarser), or −1 if it is split (finer) or not drawn. */
function coveringLevel(leaves, cx, cz, k, i, j) {
    for (let q = k; q >= 0; q--) {
        const s = k - q;
        if (leaves.has(key(cx, cz, q, i >> s, j >> s))) return q;
    }
    return -1;
}

function collapse(leaves, split, cx, cz, k, i, j) {
    // make (k, i, j) a leaf: drop every leaf and split mark beneath it
    const prefixes = [];
    for (const [kk, v] of leaves) if (v.cx === cx && v.cz === cz && v.level > k && (v.i >> (v.level - k)) === i && (v.j >> (v.level - k)) === j) prefixes.push(kk);
    for (const kk of prefixes) leaves.delete(kk);
    for (const s of [...split]) {
        const [scx, scz, sk, si, sj] = s.split(',').map(Number);
        if (scx === cx && scz === cz && sk >= k && (si >> (sk - k)) === i && (sj >> (sk - k)) === j) split.delete(s);
    }
    leaves.set(key(cx, cz, k, i, j), { cx, cz, level: k, i, j, edges: [false, false, false, false] });
}

function balance(lod, leaves, split) {
    for (let changed = true; changed;) {
        changed = false;
        for (const v of [...leaves.values()]) {
            if (!leaves.has(key(v.cx, v.cz, v.level, v.i, v.j))) continue;
            for (let e = 0; e < 4; e++) {
                const [ncx, ncz, ni, nj] = across(lod, v.cx, v.cz, v.level, v.i, v.j, e);
                if (!split.has(key(ncx, ncz, v.level, ni, nj))) continue;     // the neighbour is as coarse or coarser
                // the neighbour is split: its two children along the shared edge must not be split again
                const side = [[1, 0], [0, 1], [1, 0], [0, 1]][e];            // which children face this leaf
                const kids = e === 0 ? [[2 * ni + 1, 2 * nj], [2 * ni + 1, 2 * nj + 1]] : e === 1 ? [[2 * ni, 2 * nj], [2 * ni, 2 * nj + 1]]
                    : e === 2 ? [[2 * ni, 2 * nj + 1], [2 * ni + 1, 2 * nj + 1]] : [[2 * ni, 2 * nj], [2 * ni + 1, 2 * nj]];
                void side;
                for (const [a, b] of kids) {
                    if (split.has(key(ncx, ncz, v.level + 1, a, b))) { collapse(leaves, split, ncx, ncz, v.level + 1, a, b); changed = true; }
                }
            }
        }
    }
}

function flagEdges(lod, leaves, edgeRule) {
    for (const v of leaves.values()) {
        for (let e = 0; e < 4; e++) {
            const [ncx, ncz, ni, nj] = across(lod, v.cx, v.cz, v.level, v.i, v.j, e);
            const c = coveringLevel(leaves, ncx, ncz, v.level, ni, nj);
            v.edges[e] = edgeRule && c === v.level - 1;
            v.jump = Math.max(v.jump ?? 0, c >= 0 ? v.level - c : 0);
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------
// The check: every edge shared by two drawn leaves, computed from both sides
// ---------------------------------------------------------------------------------------------------------------
/** Vertex positions along one edge of a tile (a fixed, b varying, or the reverse), with their finest-level coordinate. */
function edgeVertices(lod, tile, e, H, cam, cache) {
    const bs = cache.bases(tile.cx, tile.cz), N = lod.N, out = [];
    const sh = lod.K - tile.level;
    for (let t = 0; t <= N; t++) {
        const a = e === 0 ? 0 : e === 1 ? N : t, b = e === 2 ? 0 : e === 3 ? N : t;
        const along = ((e < 2 ? tile.j * N + b : tile.i * N + a) << sh) + (e < 2 ? tile.cz : tile.cx) * lod.QK;   // world finest coordinate along the edge
        out.push({ along, p: tileVertex(lod, tile, bs, a, b, H, cam) });
    }
    return out;
}

/**
 * For every pair of drawn leaves sharing (part of) an edge: the positions along the shared stretch must be the same
 * polyline from both sides — the same set of distinct points, each fine-side vertex equal, bit for bit, to a vertex of
 * the coarser side. Returns counts.
 */
export function checkWatertight(lod, leaves, H, cam) {
    const cache = { b: new Map(), bases(cx, cz) { const k = `${cx},${cz}`; if (!this.b.has(k)) this.b.set(k, bases(lod, cam, cx, cz)); return this.b.get(k); } };
    let pairs = 0, badPairs = 0, sameLevel = 0, coarseFine = 0, tJunctions = 0, gaps = 0, worstGap = 0;
    const same3 = (p, q) => Object.is(p[0], q[0]) && Object.is(p[1], q[1]) && Object.is(p[2], q[2]);
    const examples = [];
    for (const v of leaves.values()) {
        for (const e of [1, 3]) {                                  // east and north: each shared edge once from the west/south tile…
            const [ncx, ncz, ni, nj] = across(lod, v.cx, v.cz, v.level, v.i, v.j, e);
            const c = coveringLevel(leaves, ncx, ncz, v.level, ni, nj);
            const neighbours = [];
            if (c >= 0) { const s = v.level - c; neighbours.push(leaves.get(key(ncx, ncz, c, ni >> s, nj >> s))); }
            else {                                                   // …and finer neighbours across it
                const kids = e === 1 ? [[2 * ni, 2 * nj], [2 * ni, 2 * nj + 1]] : [[2 * ni, 2 * nj], [2 * ni + 1, 2 * nj]];
                for (const [a, b] of kids) { const t = leaves.get(key(ncx, ncz, v.level + 1, a, b)); if (t) neighbours.push(t); }
            }
            for (const w of neighbours) {
                if (!w) continue;
                pairs++;
                const mine = edgeVertices(lod, v, e, H, cam, cache), theirs = edgeVertices(lod, w, e === 1 ? 0 : 2, H, cam, cache);
                // the shared stretch: the overlap of the two edges' finest coordinates
                const lo = Math.max(mine[0].along, theirs[0].along), hi = Math.min(mine[mine.length - 1].along, theirs[theirs.length - 1].along);
                const A = mine.filter(q => q.along >= lo && q.along <= hi), B = theirs.filter(q => q.along >= lo && q.along <= hi);
                const [fine, coarse] = A.length >= B.length ? [A, B] : [B, A];
                if (w.level === v.level) sameLevel++; else coarseFine++;
                let ok = true;
                for (const q of fine) {
                    if (coarse.some(r => same3(q.p, r.p))) continue;   // a vertex of the coarser side's polyline
                    ok = false;
                    // off the coarse vertices: how far from the coarse polyline (a T-junction lies on it; a gap does not)
                    let best = Infinity;
                    for (let n = 0; n + 1 < coarse.length; n++) best = Math.min(best, segmentDistance(q.p, coarse[n].p, coarse[n + 1].p));
                    if (best <= 1e-5) tJunctions++; else { gaps++; worstGap = Math.max(worstGap, best); }
                }
                if (ok) for (const r of coarse) if (!fine.some(q => same3(q.p, r.p))) { ok = false; break; }   // and every coarse vertex present
                if (!ok) { badPairs++; if (examples.length < 3) examples.push({ v: [v.cx, v.cz, v.level, v.i, v.j, v.edges.join('')], w: [w.cx, w.cz, w.level, w.i, w.j, w.edges.join('')], e }); }
            }
        }
    }
    return { pairs, badPairs, sameLevel, coarseFine, tJunctions, gaps, worstGap, examples };
}

function segmentDistance(p, a, b) {
    const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
    const l2 = abx * abx + aby * aby + abz * abz;
    let t = l2 > 0 ? ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby + (p[2] - a[2]) * abz) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = p[0] - (a[0] + t * abx), dy = p[1] - (a[1] + t * aby), dz = p[2] - (a[2] + t * abz);
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
}
