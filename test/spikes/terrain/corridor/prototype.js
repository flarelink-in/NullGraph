// Item 26's spike (docs/terrain-corridor-design.md): prototypes of NG-47's smooth corridor and NG-48's grade-limited
// falloff, beside a copy of format 1's corridor. Not the library: the library is src/extras/terrain/ground.ts.
//
// Every operation is one §6.1 allows (+ − × ÷, Math.sqrt, min, max, abs, floor), in an order the code fixes, so the
// prototype's numbers are the ones the library would give if it took this form.
//
// Each weigh function returns a stamp's [w, target, ∂w/∂x, ∂w/∂z, ∂target/∂x, ∂target/∂z] at a point of its anchor frame,
// as ground.ts's weighAt does.

/** The smoothstep weight at distance d outside a shape of reach r: 1 inside, 0 at r + falloff and beyond (ground.ts). */
export function weight(d, r, falloff) {
    if (d <= r) return 1;
    if (!(falloff > 0) || d >= r + falloff) return 0;
    const t = 1 - (d - r) / falloff;
    return t * t * (3 - 2 * t);
}

/** dw/dd (ground.ts's weightSlope). */
export function weightSlope(d, r, falloff) {
    if (d <= r || !(falloff > 0) || d >= r + falloff) return 0;
    const t = 1 - (d - r) / falloff;
    return -6 * t * (1 - t) / falloff;
}

// ---------------------------------------------------------------------------------------------------------------
// Format 1's corridor, copied from ground.ts's weighAt (every segment considered; ties keep the lower segment)
// ---------------------------------------------------------------------------------------------------------------
export function todayCorridor(st, px, pz, segs = null) {
    const sh = st.shape, pts = sh.points, nl = segs ? segs.length : pts.length - 1;
    let best = Infinity, y = 0, bt = 0, bqx = 0, bqz = 0, bk = 0;
    for (let m = 0; m < nl; m++) {
        const k = segs ? segs[m] : m, p0 = pts[k], p1 = pts[k + 1];
        const ex = p1.x - p0.x, ez = p1.z - p0.z;
        let t = ((px - p0.x) * ex + (pz - p0.z) * ez) / (ex * ex + ez * ez);
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const qx = px - (p0.x + t * ex), qz = pz - (p0.z + t * ez), d2 = qx * qx + qz * qz;
        if (d2 < best) { best = d2; y = p0.y + t * (p1.y - p0.y); bt = t; bqx = qx; bqz = qz; bk = k; }
    }
    const d = Math.sqrt(best);
    const w = weight(d, sh.width / 2, st.falloff);
    const k = weightSlope(d, sh.width / 2, st.falloff);
    let wx = 0, wz = 0, tx = 0, tz = 0;
    if (k !== 0) { wx = k * (bqx / d); wz = k * (bqz / d); }
    let target = st.amount;
    if (st.op === 'flatten') {
        target = y;
        if (bt > 0 && bt < 1) {
            const p0 = pts[bk], p1 = pts[bk + 1], ex = p1.x - p0.x, ez = p1.z - p0.z, ky = (p1.y - p0.y) / (ex * ex + ez * ez);
            tx = ky * ex; tz = ky * ez;
        }
    }
    return [w, target, wx, wz, tx, tz, d, bk];
}

// ---------------------------------------------------------------------------------------------------------------
// NG-47: the smooth corridor (candidate S1)
//
// Each segment k has two fields over the plane, both C1 away from its own line:
//   Y_k(P), its line's height: p_k.y + t·(p_{k+1}.y − p_k.y), t unclamped (affine in P);
//   D_k(P), the distance to the segment, t clamped (format 1's distance; C1 off the segment).
// At each joint j (point p_j) a smoothstep λ_j rises from 0 to 1 across a strip of half-length b_j about the joint's
// bisector line, b_j = β · min(ℓ_{j−1}, ℓ_j)/2. Segment k weighs ρ_k = λ_k (1 − λ_{k+1}), normalized: a partition of
// unity, C1 wherever the λ are. The target is Σ φ_k Y_k and the weight's distance Σ φ_k D_k.
//
// Only a window of segments about the nearest one (format 1's rule) takes part: k* − m to k* + m, with the joints between
// them; the joint before the first is taken as passed (λ = 1) and the one after the last as not reached (λ = 0).
// An open corridor's ends join a virtual flat segment (its height the end point's, its distance the end segment's), so
// the target eases to flat across the end over b. A closed corridor (first point = last) joins there like any point.
// ---------------------------------------------------------------------------------------------------------------
const prepared = new WeakMap();

function prepare(st, beta) {
    const key = `${beta}`;
    let byBeta = prepared.get(st);
    if (!byBeta) { byBeta = new Map(); prepared.set(st, byBeta); }
    let P = byBeta.get(key);
    if (P) return P;
    const pts = st.shape.points, n = pts.length, K = n - 1, closed = st.shape.closed === true;
    if (closed && !(pts[0].x === pts[K].x && pts[0].z === pts[K].z && pts[0].y === pts[K].y)) throw new RangeError('closed: the first and last points differ');
    const ex = new Float64Array(K), ez = new Float64Array(K), L2 = new Float64Array(K), len = new Float64Array(K);
    const ux = new Float64Array(K), uz = new Float64Array(K), dy = new Float64Array(K);
    for (let k = 0; k < K; k++) {
        ex[k] = pts[k + 1].x - pts[k].x; ez[k] = pts[k + 1].z - pts[k].z;
        L2[k] = ex[k] * ex[k] + ez[k] * ez[k]; len[k] = Math.sqrt(L2[k]);
        ux[k] = ex[k] / len[k]; uz[k] = ez[k] / len[k];
        dy[k] = pts[k + 1].y - pts[k].y;
    }
    // joints 0..K at points 0..K: joint j sits between segment j − 1 and segment j. Open: joints 0 and K are the ends
    // (toward virtual segments −1 and K, straight on). Closed: joint 0 (= joint K) joins segment K − 1 to segment 0.
    const ax = new Float64Array(K + 1), az = new Float64Array(K + 1), b = new Float64Array(K + 1), cosHalf = new Float64Array(K + 1);
    let worstTurn = 1;
    for (let j = 0; j <= K; j++) {
        let a0x, a0z, a1x, a1z, l0, l1;
        if (j > 0 && j < K) { a0x = ux[j - 1]; a0z = uz[j - 1]; a1x = ux[j]; a1z = uz[j]; l0 = len[j - 1]; l1 = len[j]; }
        else if (closed) { a0x = ux[K - 1]; a0z = uz[K - 1]; a1x = ux[0]; a1z = uz[0]; l0 = len[K - 1]; l1 = len[0]; }
        else if (j === 0) { a0x = ux[0]; a0z = uz[0]; a1x = ux[0]; a1z = uz[0]; l0 = len[0]; l1 = len[0]; }
        else { a0x = ux[K - 1]; a0z = uz[K - 1]; a1x = ux[K - 1]; a1z = uz[K - 1]; l0 = len[K - 1]; l1 = len[K - 1]; }
        const sx = a0x + a1x, sz = a0z + a1z, sl = Math.sqrt(sx * sx + sz * sz);
        ax[j] = sx / sl; az[j] = sz / sl;
        cosHalf[j] = sl / 2;
        if (cosHalf[j] < worstTurn) worstTurn = cosHalf[j];
        b[j] = beta * Math.min(l0, l1) / 2;
    }
    P = { pts, n, K, closed, ex, ez, L2, len, ux, uz, dy, ax, az, b, cosHalf, worstTurn };
    byBeta.set(key, P);
    return P;
}

/** The nearest real segment by format 1's rule (clamped distance, ties keep the lower). */
function nearestSegment(P, px, pz) {
    const { pts, K, ex, ez, L2 } = P;
    let best = Infinity, bk = 0;
    for (let k = 0; k < K; k++) {
        const p0 = pts[k];
        let t = ((px - p0.x) * ex[k] + (pz - p0.z) * ez[k]) / L2[k];
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const qx = px - (p0.x + t * ex[k]), qz = pz - (p0.z + t * ez[k]), d2 = qx * qx + qz * qz;
        if (d2 < best) { best = d2; bk = k; }
    }
    return bk;
}

const OUT = [0, 0, 0, 0, 0, 0, 0, 0];
const CAP = 64;                                   // the most segments a window holds (scratch sizes)
const SEGS = new Int32Array(CAP), LAM = new Float64Array(CAP + 1), LGX = new Float64Array(CAP + 1), LGZ = new Float64Array(CAP + 1);
const RHO = new Float64Array(CAP), RGX = new Float64Array(CAP), RGZ = new Float64Array(CAP);
const LJ = [0, 0, 0];

/** λ at joint jj: [λ, ∂λ/∂x, ∂λ/∂z]. */
function lambdaAt(P, jj, px, pz) {
    const pj = P.pts[jj], a = P.ax[jj], c = P.az[jj], b = P.b[jj];
    const s = (px - pj.x) * a + (pz - pj.z) * c;
    const x = (s + b) / (2 * b);
    if (x <= 0) { LJ[0] = 0; LJ[1] = 0; LJ[2] = 0; }
    else if (x >= 1) { LJ[0] = 1; LJ[1] = 0; LJ[2] = 0; }
    else { const g = 6 * x * (1 - x) / (2 * b); LJ[0] = x * x * (3 - 2 * x); LJ[1] = g * a; LJ[2] = g * c; }
    return LJ;
}

/**
 * The smooth corridor at (px, pz): [w, target, wx, wz, tx, tz, d, k*]. `opts.m` (window half-width in segments, default
 * 2; `'walk'` walks out from the nearest segment until a joint is fully passed behind and fully unreached ahead, at most
 * `opts.cap` segments each way), `opts.beta` (strip half-length as a share of half the shorter segment, default 1),
 * `opts.falloff` (a falloff in place of the stamp's, for NG-48's prototype; default the stamp's).
 */
export function smoothCorridor(st, px, pz, opts = {}) {
    const m = opts.m ?? 2, beta = opts.beta ?? 1;
    const P = prepare(st, beta), { pts, K, closed, ex, ez, L2, dy } = P;
    const ks = nearestSegment(P, px, pz);
    const wrap = (k) => (closed ? ((k % K) + K) % K : k);
    const segs = SEGS, lam = LAM, lgx = LGX, lgz = LGZ;
    let W = 0;
    if (m === 'walk') {
        // the joint before segment k is joint k (point k); after it, joint k + 1. Back from ks while the joint before the
        // window's first segment is not fully passed (λ < 1); forward while the joint after its last is reached (λ > 0).
        const cap = opts.cap ?? 16;
        let lo = ks, n = 0;
        while (n < cap && !(!closed && lo === -1) && lambdaAt(P, wrap(lo), px, pz)[0] < 1) { lo--; n++; }
        let hi = ks; n = 0;
        while (n < cap && !(!closed && hi === K) && lambdaAt(P, wrap(hi + 1), px, pz)[0] > 0) { hi++; n++; }
        for (let k = lo; k <= hi; k++) segs[W++] = wrap(k);
        lam[0] = 1; lgx[0] = 0; lgz[0] = 0; lam[W] = 0; lgx[W] = 0; lgz[W] = 0;
        for (let i = 1; i < W; i++) {
            const l = lambdaAt(P, wrap(segs[i]), px, pz);
            lam[i] = l[0]; lgx[i] = l[1]; lgz[i] = l[2];
        }
    } else {
        // the window's segments, in order: real ones 0..K−1, virtual −1 and K at an open corridor's ends
        for (let i = -m; i <= m; i++) {
            let k = ks + i;
            if (closed) k = wrap(k);
            else if (k < -1 || k > K) continue;
            segs[W++] = k;
        }
        lam[0] = 1; lgx[0] = 0; lgz[0] = 0; lam[W] = 0; lgx[W] = 0; lgz[W] = 0;
        for (let i = 1; i < W; i++) {
            const jj = wrap(segs[i]);                       // joint j sits at point j, before segment j
            const l = lambdaAt(P, jj, px, pz);
            lam[i] = l[0]; lgx[i] = l[1]; lgz[i] = l[2];
        }
    }
    // ρ and its gradient, then φ = ρ / Σρ
    const rho = RHO, rgx = RGX, rgz = RGZ;
    let sum = 0, sgx = 0, sgz = 0;
    for (let i = 0; i < W; i++) {
        const l0 = lam[i], l1 = lam[i + 1];
        rho[i] = l0 * (1 - l1);
        rgx[i] = lgx[i] * (1 - l1) - l0 * lgx[i + 1];
        rgz[i] = lgz[i] * (1 - l1) - l0 * lgz[i + 1];
        sum = sum + rho[i]; sgx = sgx + rgx[i]; sgz = sgz + rgz[i];
    }
    // the fields of each window segment, relative to the nearest segment's (for precision): Y − Yref, D − Dref
    let T = 0, tgx = 0, tgz = 0, D = 0, dgx = 0, dgz = 0;
    let Yref = 0, Dref = 0, first = true;
    for (let i = 0; i < W; i++) {
        const phi = rho[i] / sum;
        const pgx = (rgx[i] - phi * sgx) / sum, pgz = (rgz[i] - phi * sgz) / sum;
        if (phi === 0 && pgx === 0 && pgz === 0) continue;
        const k = segs[i];
        let Y, Ygx, Ygz, Dk, Dgx, Dgz;
        const real = k >= 0 && k < K, kr = real ? k : (k < 0 ? 0 : K - 1);
        {
            const p0 = pts[kr];
            const t = ((px - p0.x) * ex[kr] + (pz - p0.z) * ez[kr]) / L2[kr];
            const tc = t < 0 ? 0 : t > 1 ? 1 : t;
            const qx = px - (p0.x + tc * ex[kr]), qz = pz - (p0.z + tc * ez[kr]);
            Dk = Math.sqrt(qx * qx + qz * qz);
            if (Dk > 0) { Dgx = qx / Dk; Dgz = qz / Dk; } else { Dgx = 0; Dgz = 0; }
            if (real) {
                Y = p0.y + t * dy[kr];
                const ky = dy[kr] / L2[kr];
                Ygx = ky * ex[kr]; Ygz = ky * ez[kr];
            } else {
                Y = k < 0 ? pts[0].y : pts[K].y;
                Ygx = 0; Ygz = 0;
            }
        }
        if (first) { Yref = Y; Dref = Dk; first = false; }
        const yr = Y - Yref, dr = Dk - Dref;
        T = T + phi * yr; tgx = tgx + pgx * yr + phi * Ygx; tgz = tgz + pgz * yr + phi * Ygz;
        D = D + phi * dr; dgx = dgx + pgx * dr + phi * Dgx; dgz = dgz + pgz * dr + phi * Dgz;
    }
    T = Yref + T; D = Dref + D;
    const sh = st.shape, r = sh.width / 2, f = opts.falloff ?? st.falloff;
    const w = weight(D, r, f), kw = weightSlope(D, r, f);
    OUT[0] = w; OUT[1] = st.op === 'flatten' ? T : st.amount; OUT[2] = kw * dgx; OUT[3] = kw * dgz;
    OUT[4] = st.op === 'flatten' ? tgx : 0; OUT[5] = st.op === 'flatten' ? tgz : 0; OUT[6] = D; OUT[7] = ks;
    return OUT;
}

// ---------------------------------------------------------------------------------------------------------------
// NG-47, candidate S3: the strips gated by distance, with a distance-weighted fallback. No window.
//
// Every segment k (and an open corridor's virtual end segments, which share their end segment's distance) has:
//   g_k = S(1 − (D_k² − D²min)/E), a gate by squared distance: 1 for the nearest, 0 past E; C1 everywhere, because D_k²
//         is C1 (on the segment too) and S′(1) = 0 hides D²min's kinks;
//   μ_k = λ_k (1 − λ_{k+1}), S1's strip membership.
// Where the gated strips cover the point (Σ g μ ≥ τ), ρ_k = g_k μ_k: S1 itself wherever the gates are 1. Where they do
// not (inside a bend tighter than the reach, past where its bisector strips cross), a need N = S(1 − Σ g μ / τ) fades
// in pure distance weighting: ρ_k = g_k (μ_k + N). Σρ ≥ min(τ, ...) > 0 everywhere, so it is continuous and C1
// wherever the D_k² are, which is everywhere.
// ---------------------------------------------------------------------------------------------------------------
const G2 = new Float64Array(4096 + 2), MU = new Float64Array(4096 + 2), DK = new Float64Array(4096 + 2), YK = new Float64Array(4096 + 2);

export function smoothCorridorS3(st, px, pz, opts = {}) {
    const beta = opts.beta ?? 1, tau = opts.tau ?? 0.5;
    const P = prepare(st, beta), { pts, K, closed, ex, ez, L2, dy, len } = P;
    let lmin = Infinity;
    for (let k = 0; k < K; k++) lmin = Math.min(lmin, len[k]);
    const E = opts.E ?? lmin * lmin * (opts.Ec ?? 1);
    // distances (squared) and line targets of every real segment; the nearest by format 1's rule
    let d2min = Infinity, ks = 0;
    for (let k = 0; k < K; k++) {
        const p0 = pts[k];
        const t = ((px - p0.x) * ex[k] + (pz - p0.z) * ez[k]) / L2[k];
        const tc = t < 0 ? 0 : t > 1 ? 1 : t;
        const qx = px - (p0.x + tc * ex[k]), qz = pz - (p0.z + tc * ez[k]), d2 = qx * qx + qz * qz;
        DK[k] = d2;
        YK[k] = p0.y + t * dy[k];
        if (d2 < d2min) { d2min = d2; ks = k; }
    }
    // the gated segments: real k at index k + 1; virtual −1 at 0 and K at K + 1 (open only)
    const lo = closed ? 1 : 0, hi = closed ? K : K + 1;
    let sumMu = 0;
    for (let i = lo; i <= hi; i++) {
        const k = i - 1, kr = k < 0 ? 0 : k >= K ? K - 1 : k;
        const x = 1 - (DK[kr] - d2min) / E;
        const g = x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
        G2[i] = g;
        if (g === 0) { MU[i] = 0; continue; }
        // the joints before and after segment k: joint k and joint k + 1 (wrapped when closed); virtual ends have none
        let lb = 1, la = 0;
        if (closed) { lb = lambdaAt(P, k, px, pz)[0]; la = lambdaAt(P, (k + 1) % K, px, pz)[0]; }
        else {
            if (k >= 0) lb = lambdaAt(P, k, px, pz)[0];          // joint 0 is the start's virtual joint
            if (k + 1 <= K && k < K) la = lambdaAt(P, k + 1, px, pz)[0];
            if (k === -1) { lb = 1; la = lambdaAt(P, 0, px, pz)[0]; }
            if (k === K) { lb = lambdaAt(P, K, px, pz)[0]; la = 0; }
        }
        MU[i] = lb * (1 - la);
        sumMu = sumMu + g * MU[i];
    }
    const xn = 1 - sumMu / tau;
    const N = xn <= 0 ? 0 : xn >= 1 ? 1 : xn * xn * (3 - 2 * xn);
    let sum = 0, T = 0, D = 0;
    const Yref = YK[ks], Dref = Math.sqrt(d2min);
    for (let i = lo; i <= hi; i++) {
        const g = G2[i];
        if (g === 0) continue;
        const rho = g * (MU[i] + N);
        if (rho === 0) continue;
        const k = i - 1, kr = k < 0 ? 0 : k >= K ? K - 1 : k;
        const Y = k < 0 ? pts[0].y : k >= K ? pts[K].y : YK[k];
        sum = sum + rho;
        T = T + rho * (Y - Yref);
        D = D + rho * (Math.sqrt(DK[kr]) - Dref);
    }
    T = Yref + T / sum; D = Dref + D / sum;
    const sh = st.shape, r = sh.width / 2, f = opts.falloff ?? st.falloff;
    const w = weight(D, r, f);
    OUT[0] = w; OUT[1] = st.op === 'flatten' ? T : st.amount; OUT[2] = 0; OUT[3] = 0; OUT[4] = 0; OUT[5] = 0; OUT[6] = D; OUT[7] = ks;
    return OUT;
}

// ---------------------------------------------------------------------------------------------------------------
// NG-47, candidate S2: S1's strips, gated by distance with a product of pairwise gates, and a fallback; no window, no
// minimum, C1 everywhere. The weight's distance is a separate, narrow distance blend.
//
// Per segment k (real, and an open corridor's virtual ends, which share their end segment's distance):
//   D_k   the clamped distance (format 1's), ε_k = √(D_k² + eps²) a smooth stand-in for it (C1 on the segment too);
//   Y_k   the line's height, t unclamped (affine);
//   μ_k = λ_k (1 − λ_{k+1}), S1's strip membership (no λ before a virtual start or after a virtual end);
//   g_k = Π_{m≠k} G(ε_k − ε_m; band), G(x) = 1 for x ≤ 0, S(1 − x/band) up to band, 0 beyond: 1 for the nearest, 0 for
//         any segment band farther than another; C1, symmetric, and a factor is exactly 1 for every farther m.
// σ = Σ g μ;  N = S(1 − σ/τ) where σ < τ (inside bends tighter than the reach), else 0;  ρ_k = g_k (μ_k + N);
// T = Σ ρ Y / Σ ρ.  Σρ ≥ 0.478 everywhere (τ = 1/2), so T is C1 wherever the parts are: everywhere.
// The weight's distance Dw = Σ h D / Σ h over real segments, h_k as g_k with bandD: within bandD (metres) of the
// nearest distance, so the road stays flat to r, Dw ≥ min D (the reach is format 1's), and C1 off the centre line.
// ---------------------------------------------------------------------------------------------------------------
const NC = 4096 + 2;
const C_K = new Int32Array(NC), C_D = new Float64Array(NC), C_DX = new Float64Array(NC), C_DZ = new Float64Array(NC);
const C_E = new Float64Array(NC), C_EX = new Float64Array(NC), C_EZ = new Float64Array(NC);
const C_Y = new Float64Array(NC), C_YX = new Float64Array(NC), C_YZ = new Float64Array(NC);
const C_M = new Float64Array(NC), C_MX = new Float64Array(NC), C_MZ = new Float64Array(NC);
const C_G = new Float64Array(NC), C_GX = new Float64Array(NC), C_GZ = new Float64Array(NC);
const C_H = new Float64Array(NC), C_HX = new Float64Array(NC), C_HZ = new Float64Array(NC);
const Q1 = new Float64Array(4096);

/** The product gate of candidate i over candidates m (skipping virtual ones when `realOnly`), into g, gx, gz. */
function gateOf(i, n, band, realOnly, K, g3) {
    let g = 1, gx = 0, gz = 0;
    for (let m = 0; m < n; m++) {
        if (m === i) continue;
        if (realOnly && (C_K[m] < 0 || C_K[m] >= K)) continue;
        const x = C_E[i] - C_E[m];
        if (x <= 0) continue;
        if (x >= band) { g = 0; gx = 0; gz = 0; break; }
        const t = 1 - x / band, f = t * t * (3 - 2 * t), fp = -6 * t * (1 - t) / band;
        const ax = C_EX[i] - C_EX[m], az = C_EZ[i] - C_EZ[m];
        gx = gx * f + g * fp * ax; gz = gz * f + g * fp * az; g = g * f;
    }
    g3[0] = g; g3[1] = gx; g3[2] = gz;
}
const G3 = [0, 0, 0];

/** Candidate n: segment k's (−1 and K: an open corridor's virtual ends) distance, smooth distance, line height and μ. */
function addCandidate(P, k, px, pz, e2, n) {
    const { pts, K, ex, ez, L2, dy } = P, kr = k < 0 ? 0 : k >= K ? K - 1 : k, p0 = pts[kr];
    const t = ((px - p0.x) * ex[kr] + (pz - p0.z) * ez[kr]) / L2[kr];
    const tc = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = px - (p0.x + tc * ex[kr]), qz = pz - (p0.z + tc * ez[kr]);
    const q = qx * qx + qz * qz, d = Math.sqrt(q), e = Math.sqrt(q + e2);
    C_K[n] = k; C_D[n] = d; C_DX[n] = d > 0 ? qx / d : 0; C_DZ[n] = d > 0 ? qz / d : 0;
    C_E[n] = e; C_EX[n] = qx / e; C_EZ[n] = qz / e;
    if (k >= 0 && k < K) { C_Y[n] = p0.y + t * dy[k]; const ky = dy[k] / L2[k]; C_YX[n] = ky * ex[k]; C_YZ[n] = ky * ez[k]; }
    else { C_Y[n] = k < 0 ? pts[0].y : pts[K].y; C_YX[n] = 0; C_YZ[n] = 0; }
    let lb = 1, lbx = 0, lbz = 0, la = 0, lax = 0, laz = 0;
    if (k >= 0) { const L = lambdaAt(P, k, px, pz); lb = L[0]; lbx = L[1]; lbz = L[2]; }
    if (k + 1 <= K) { const L = lambdaAt(P, k + 1, px, pz); la = L[0]; lax = L[1]; laz = L[2]; }
    C_M[n] = lb * (1 - la); C_MX[n] = lbx * (1 - la) - lb * lax; C_MZ[n] = lbz * (1 - la) - lb * laz;
}

/**
 * Candidate S2 at (px, pz): [w, target, wx, wz, tx, tz, Dw, k*]. opts: beta (strip, default 1), band (the target's gate,
 * metres, default 8), bandD (the distance's gate, metres, default 2), eps (metres, default 1), tau (default 0.5),
 * falloff (in place of the stamp's).
 */
export function smoothCorridorS2(st, px, pz, opts = {}) {
    // `opts.rule === 'relative'`: the constants from the stamp's own size (the design's proposal): band = min((r + f)/4, 4r/5),
    // eps = band/8, bandD = f/8
    // `opts.dist`: 'phi' (default) weighs the distance by the target's partition, Dw = Σ φ D (S1's way, made continuous
    // by S2's partition); 'gate' by its own narrow gate (bandD), the first form, kept to compare. The relative rule
    // caps the band at 4r/5: at a centre-line point only segments within √(c² + 2cη) = √1.25·c ≤ 0.9r pass the gates,
    // so D < r there and the weight is 1 all along the centre line.
    const rel = opts.rule === 'relative', r0 = st.shape.width / 2, rf = r0 + st.falloff, byPhi = (opts.dist ?? 'phi') === 'phi';
    const beta = opts.beta ?? 1, tau = opts.tau ?? 0.5;
    const band = rel ? Math.min(rf / 4, 0.8 * r0) : opts.band ?? 8, bandD = rel ? st.falloff / 8 : opts.bandD ?? 2, eps = rel ? band / 8 : opts.eps ?? 1;
    const P = prepare(st, beta), { pts, K, closed, ex, ez, L2, dy } = P;
    // `opts.segs`: the real segments that can matter here, ascending (as the library's per-box list); default all
    const segs = opts.segs ?? null, nl = segs ? segs.length : K;
    let qmin = Infinity, ks = 0;
    for (let m = 0; m < nl; m++) {
        const k = segs ? segs[m] : m, p0 = pts[k];
        let t = ((px - p0.x) * ex[k] + (pz - p0.z) * ez[k]) / L2[k];
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const qx = px - (p0.x + t * ex[k]), qz = pz - (p0.z + t * ez[k]), q = qx * qx + qz * qz;
        Q1[k] = q;
        if (q < qmin) { qmin = q; ks = k; }
    }
    const e2 = eps * eps, elim = Math.sqrt(qmin + e2) + (byPhi ? band : Math.max(band, bandD)), qlim = elim * elim - e2;
    let n = 0, iref = -1;
    for (let m = 0; m < nl; m++) {
        const kr = segs ? segs[m] : m;
        if (!(Q1[kr] < qlim)) continue;
        // an open corridor's virtual start comes before segment 0 and its virtual end after segment K − 1
        if (!closed && kr === 0) addCandidate(P, -1, px, pz, e2, n++);
        if (kr === ks) iref = n;
        addCandidate(P, kr, px, pz, e2, n++);
        if (!closed && kr === K - 1) addCandidate(P, K, px, pz, e2, n++);
    }
    let sig = 0, sgx = 0, sgz = 0;
    for (let i = 0; i < n; i++) {
        gateOf(i, n, band, false, K, G3); C_G[i] = G3[0]; C_GX[i] = G3[1]; C_GZ[i] = G3[2];
        const real = C_K[i] >= 0 && C_K[i] < K;
        if (real && !byPhi) { gateOf(i, n, bandD, true, K, G3); C_H[i] = G3[0]; C_HX[i] = G3[1]; C_HZ[i] = G3[2]; }
        else { C_H[i] = 0; C_HX[i] = 0; C_HZ[i] = 0; }
        sig = sig + C_G[i] * C_M[i]; sgx = sgx + C_GX[i] * C_M[i] + C_G[i] * C_MX[i]; sgz = sgz + C_GZ[i] * C_M[i] + C_G[i] * C_MZ[i];
    }
    let N = 0, nx = 0, nz = 0;
    if (sig < tau) {
        const y = 1 - sig / tau, sp = 6 * y * (1 - y);
        N = y * y * (3 - 2 * y); nx = -sp * sgx / tau; nz = -sp * sgz / tau;
    }
    // ρ = g (μ + N), the target's partition
    let S = 0, Sx = 0, Sz = 0;
    for (let i = 0; i < n; i++) {
        const g = C_G[i];
        const r = g * (C_M[i] + N), rx = C_GX[i] * (C_M[i] + N) + g * (C_MX[i] + nx), rz = C_GZ[i] * (C_M[i] + N) + g * (C_MZ[i] + nz);
        C_G[i] = r; C_GX[i] = rx; C_GZ[i] = rz;          // reuse: ρ in place of g
        S = S + r; Sx = Sx + rx; Sz = Sz + rz;
    }
    const Yref = C_Y[iref], Dref = C_D[iref];
    let T = 0, tgx = 0, tgz = 0, D = 0, dgx = 0, dgz = 0;
    for (let i = 0; i < n; i++) {
        const r = C_G[i];
        if (r === 0 && C_GX[i] === 0 && C_GZ[i] === 0) continue;
        const phi = r / S, px_ = (C_GX[i] - phi * Sx) / S, pz_ = (C_GZ[i] - phi * Sz) / S, yr = C_Y[i] - Yref;
        T = T + phi * yr; tgx = tgx + px_ * yr + phi * C_YX[i]; tgz = tgz + pz_ * yr + phi * C_YZ[i];
        if (byPhi) { const dr = C_D[i] - Dref; D = D + phi * dr; dgx = dgx + px_ * dr + phi * C_DX[i]; dgz = dgz + pz_ * dr + phi * C_DZ[i]; }
    }
    T = Yref + T;
    if (!byPhi) {
        let H = 0, Hx = 0, Hz = 0;
        for (let i = 0; i < n; i++) { H = H + C_H[i]; Hx = Hx + C_HX[i]; Hz = Hz + C_HZ[i]; }
        for (let i = 0; i < n; i++) {
            const h = C_H[i];
            if (h === 0 && C_HX[i] === 0 && C_HZ[i] === 0) continue;
            const psi = h / H, qx_ = (C_HX[i] - psi * Hx) / H, qz_ = (C_HZ[i] - psi * Hz) / H, dr = C_D[i] - Dref;
            D = D + psi * dr; dgx = dgx + qx_ * dr + psi * C_DX[i]; dgz = dgz + qz_ * dr + psi * C_DZ[i];
        }
    }
    D = Dref + D;
    const sh = st.shape, rr = sh.width / 2, f = opts.falloff ?? st.falloff;
    const w = weight(D, rr, f), kw = weightSlope(D, rr, f);
    OUT[0] = w; OUT[1] = st.op === 'flatten' ? T : st.amount; OUT[2] = kw * dgx; OUT[3] = kw * dgz;
    OUT[4] = st.op === 'flatten' ? tgx : 0; OUT[5] = st.op === 'flatten' ? tgz : 0; OUT[6] = D; OUT[7] = ks;
    return OUT;
}

/** The corridor's worst turn at a joint, as cos(θ/2), and its shortest segment: for the report. */
export function corridorFacts(st) {
    const P = prepare(st, 1);
    let shortest = Infinity, longest = 0;
    for (let k = 0; k < P.K; k++) { shortest = Math.min(shortest, P.len[k]); longest = Math.max(longest, P.len[k]); }
    return { points: P.n, closed: P.closed, worstCosHalf: P.worstTurn, shortest, longest };
}

// ---------------------------------------------------------------------------------------------------------------
// NG-48: a falloff widened where the gap is large (candidates G-max and G-hyp)
//
// gap = target − h, the height so far. The smoothstep's steepest grade is 1.5·|gap|/f, so the falloff it needs for a
// grade G is 1.5·|gap|/G. G-max takes max(f, that); G-hyp takes √(f² + that²), smooth in gap; both are capped at F.
// Returns the falloff and its derivative with respect to the gap.
// ---------------------------------------------------------------------------------------------------------------
export function gradedFalloff(kind, f, G, F, gap) {
    const need = 1.5 * gap / G;
    if (kind === 'max') {
        const a = need < 0 ? -need : need;
        if (a <= f) return [f, 0];
        if (a >= F) return [F, 0];
        return [a, gap < 0 ? -1.5 / G : 1.5 / G];
    }
    const h = Math.sqrt(f * f + need * need), dh = (1.5 / G) * (need / h);
    // 'hypk': the design's §2.5, G-hyp with a C1 knee into the cap, κ = (F − f)/4. 'hyp': G-hyp with a hard cap
    if (kind === 'hypk') {
        const k = (F - f) / 4;
        if (h <= F - k) return [h, dh];
        if (h >= F + k) return [F, 0];
        const u = F + k - h;
        return [F - u * u / (4 * k), (u / (2 * k)) * dh];
    }
    if (h >= F) return [F, 0];
    return [h, dh];
}
