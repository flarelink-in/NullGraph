// NG-47: the smooth corridor (docs/terrain-corridor-design.md §2.2, S2; Axion's ask from Orion Racer's OR-9). Format 1's
// corridor takes its nearest segment's height, so its target jumps on the inner side of every bend and its weight's
// distance creases there. This one blends the segments near each point: the target and the weight are continuous, and C1,
// everywhere (P1, P2), and mid-segment they are format 1's (P5).
//
// For each segment k (and an open corridor's two virtual end segments, −1 and K):
//   μ_k = λ_k·(1 − λ_{k+1})      membership: λ_j is a smoothstep across joint j's strip, ±b_j about its bisector;
//   g_k = Π_{m≠k} G(ε_k − ε_m)    a gate: 1 for the nearest segment, 0 for any segment c farther than another, with
//                                 ε = √(D² + η²) the distance made smooth on the segment itself;
//   σ = Σ g·μ, N = S(1 − σ/τ)     a fallback where no gated segment's strip claims the point (inside tight bends);
//   ρ_k = g_k·(μ_k + N), φ_k = ρ_k / Σρ;
// then the target T = Σ φ·Y (each segment's line height, unclamped) and the weight's distance D = Σ φ·D_k. Σρ ≥ 0.478.
// Constants: β = 1, τ = 1/2, c = min((r + f)/4, 4r/5) and η = c/8, from the stamp's own size (Q4).
//
// Only §6.1's operations, in an order the code fixes, so every engine gives the same bits. Sums run over the segments in
// index order, and a segment whose gate is 0 adds nothing: a per-box list that leaves it out changes no bit (P8, §5.3).

import type { Stamp, StampShape } from './types';

type Corridor = Extract<StampShape, { kind: 'corridor' }>;

/** A smooth corridor's constants, worked out once a stamp (a stamp is immutable once given). */
interface Prep {
    readonly pts: Corridor['points'];
    /** Segments: K. */
    readonly K: number;
    /** Its last point equals its first: joint 0 is joint K, between segment K − 1 and segment 0. */
    readonly closed: boolean;
    /** Per segment: its x and z vector, their squared length, its rise. */
    readonly ex: Float64Array; readonly ez: Float64Array; readonly L2: Float64Array; readonly dy: Float64Array;
    /** Per joint 0..K: the bisector's unit direction and the strip's half-length. */
    readonly ax: Float64Array; readonly az: Float64Array; readonly b: Float64Array;
    /** The gate's band and its smoothing length, metres. */
    readonly c: number; readonly eta: number;
}

const preps = new WeakMap<Stamp, Prep>();

function prepOf(st: Stamp): Prep {
    let P = preps.get(st);
    if (P) return P;
    const sh = st.shape as Corridor, pts = sh.points, K = pts.length - 1;
    const closed = pts[0].x === pts[K].x && pts[0].z === pts[K].z && pts[0].y === pts[K].y;
    const ex = new Float64Array(K), ez = new Float64Array(K), L2 = new Float64Array(K), dy = new Float64Array(K);
    const len = new Float64Array(K), ux = new Float64Array(K), uz = new Float64Array(K);
    for (let k = 0; k < K; k++) {
        ex[k] = pts[k + 1].x - pts[k].x; ez[k] = pts[k + 1].z - pts[k].z;
        L2[k] = ex[k] * ex[k] + ez[k] * ez[k]; len[k] = Math.sqrt(L2[k]);
        ux[k] = ex[k] / len[k]; uz[k] = ez[k] / len[k];
        dy[k] = pts[k + 1].y - pts[k].y;
    }
    // joint j sits at point j, between segment j − 1 and segment j. Open: joints 0 and K are the ends' strips, straight on
    // (toward the virtual segments). Closed: joints 0 and K are the same joint, from segment K − 1 to segment 0.
    const ax = new Float64Array(K + 1), az = new Float64Array(K + 1), b = new Float64Array(K + 1);
    for (let j = 0; j <= K; j++) {
        let a0x: number, a0z: number, a1x: number, a1z: number, l0: number, l1: number;
        if (j > 0 && j < K) { a0x = ux[j - 1]; a0z = uz[j - 1]; a1x = ux[j]; a1z = uz[j]; l0 = len[j - 1]; l1 = len[j]; }
        else if (closed) { a0x = ux[K - 1]; a0z = uz[K - 1]; a1x = ux[0]; a1z = uz[0]; l0 = len[K - 1]; l1 = len[0]; }
        else if (j === 0) { a0x = ux[0]; a0z = uz[0]; a1x = ux[0]; a1z = uz[0]; l0 = len[0]; l1 = len[0]; }
        else { a0x = ux[K - 1]; a0z = uz[K - 1]; a1x = ux[K - 1]; a1z = uz[K - 1]; l0 = len[K - 1]; l1 = len[K - 1]; }
        const sx = a0x + a1x, sz = a0z + a1z, sl = Math.sqrt(sx * sx + sz * sz);   // ≥ 2^−10: checkStamp refuses sharper turns
        ax[j] = sx / sl; az[j] = sz / sl;
        b[j] = Math.min(l0, l1) / 2;
    }
    const c = smoothBand(sh.width, st.falloff);
    P = { pts, K, closed, ex, ez, L2, dy, ax, az, b, c, eta: c / 8 };
    preps.set(st, P);
    return P;
}

/** The gate's band c of a smooth corridor of this width and falloff: min((r + f)/4, 4r/5), r = width/2 (Q4). */
export function smoothBand(width: number, falloff: number): number {
    const r = width / 2;
    return Math.min((r + falloff) / 4, 0.8 * r);
}

/** How far past a smooth corridor's reach a segment can still weigh at a point within the reach: c + η (§5.3). */
export function smoothMargin(st: Stamp): number {
    const P = prepOf(st);
    return P.c + P.eta;
}

// Scratch, grown to the most candidates one call has needed. Candidate i: its segment (−1 and K: virtual), distance and
// the distance's gradient, smooth distance and gradient, line height and gradient, membership and gradient, gate (then ρ).
let cap = 0;
let Q = new Float64Array(0), C_K = new Int32Array(0);
let C_D = Q, C_DX = Q, C_DZ = Q, C_E = Q, C_EX = Q, C_EZ = Q, C_Y = Q, C_YX = Q, C_YZ = Q, C_M = Q, C_MX = Q, C_MZ = Q, C_G = Q, C_GX = Q, C_GZ = Q;

function grow(n: number): void {
    if (n <= cap) return;
    cap = Math.max(n, 2 * cap, 16);
    const f = () => new Float64Array(cap);
    Q = f(); C_K = new Int32Array(cap);
    C_D = f(); C_DX = f(); C_DZ = f(); C_E = f(); C_EX = f(); C_EZ = f(); C_Y = f(); C_YX = f(); C_YZ = f();
    C_M = f(); C_MX = f(); C_MZ = f(); C_G = f(); C_GX = f(); C_GZ = f();
}

const LJ = [0, 0, 0];

/** λ at joint j: [λ, ∂λ/∂x, ∂λ/∂z]: 0 before the strip, 1 past it, a smoothstep across its 2b. */
function lambdaAt(P: Prep, j: number, px: number, pz: number): number[] {
    const pj = P.pts[j], a = P.ax[j], c = P.az[j], b = P.b[j];
    const s = (px - pj.x) * a + (pz - pj.z) * c;
    const x = (s + b) / (2 * b);
    if (x <= 0) { LJ[0] = 0; LJ[1] = 0; LJ[2] = 0; }
    else if (x >= 1) { LJ[0] = 1; LJ[1] = 0; LJ[2] = 0; }
    else { const g = 6 * x * (1 - x) / (2 * b); LJ[0] = x * x * (3 - 2 * x); LJ[1] = g * a; LJ[2] = g * c; }
    return LJ;
}

/** Candidate n: segment k's distance, smooth distance, line height and membership, with their gradients. */
function candidate(P: Prep, k: number, px: number, pz: number, e2: number, n: number): void {
    const { pts, K, ex, ez, L2, dy } = P, kr = k < 0 ? 0 : k >= K ? K - 1 : k, p0 = pts[kr];
    const t = ((px - p0.x) * ex[kr] + (pz - p0.z) * ez[kr]) / L2[kr];
    const tc = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = px - (p0.x + tc * ex[kr]), qz = pz - (p0.z + tc * ez[kr]);
    const q = qx * qx + qz * qz, d = Math.sqrt(q), e = Math.sqrt(q + e2);
    C_K[n] = k; C_D[n] = d; C_DX[n] = d > 0 ? qx / d : 0; C_DZ[n] = d > 0 ? qz / d : 0;
    C_E[n] = e; C_EX[n] = qx / e; C_EZ[n] = qz / e;
    if (k >= 0 && k < K) { C_Y[n] = p0.y + t * dy[k]; const ky = dy[k] / L2[k]; C_YX[n] = ky * ex[k]; C_YZ[n] = ky * ez[k]; }
    else { C_Y[n] = k < 0 ? pts[0].y : pts[K].y; C_YX[n] = 0; C_YZ[n] = 0; }     // a virtual end: flat at its end's height
    let lb = 1, lbx = 0, lbz = 0, la = 0, lax = 0, laz = 0;                   // no joint before −1, none after K
    if (k >= 0) { const L = lambdaAt(P, k, px, pz); lb = L[0]; lbx = L[1]; lbz = L[2]; }
    if (k + 1 <= K) { const L = lambdaAt(P, k + 1, px, pz); la = L[0]; lax = L[1]; laz = L[2]; }
    C_M[n] = lb * (1 - la); C_MX[n] = lbx * (1 - la) - lb * lax; C_MZ[n] = lbz * (1 - la) - lb * laz;
}

/** Candidate i's gate over the n candidates, into C_G, C_GX, C_GZ: a product of G(ε_i − ε_m), each 1 for a farther m. */
function gate(i: number, n: number, band: number): void {
    let g = 1, gx = 0, gz = 0;
    for (let m = 0; m < n; m++) {
        if (m === i) continue;
        const x = C_E[i] - C_E[m];
        if (x <= 0) continue;
        if (x >= band) { g = 0; gx = 0; gz = 0; break; }
        const t = 1 - x / band, f = t * t * (3 - 2 * t), fp = -6 * t * (1 - t) / band;
        const ax = C_EX[i] - C_EX[m], az = C_EZ[i] - C_EZ[m];
        gx = gx * f + g * fp * ax; gz = gz * f + g * fp * az; g = g * f;
    }
    C_G[i] = g; C_GX[i] = gx; C_GZ[i] = gz;
}

const SC = [0, 0, 0, 0, 0, 0];

/**
 * A smooth corridor at (px, pz) of its anchor frame: [D, ∂D/∂x, ∂D/∂z, T, ∂T/∂x, ∂T/∂z], the weight's distance and the
 * target with their analytic gradients (P9). `segs`: the real segments that can matter here, ascending (a box's list,
 * §5.3), or null for all. `reach`: r plus the falloff (or maxFalloff), beyond which the weight is 0. The array is reused
 * by the next call.
 */
export function smoothCorridor(st: Stamp, px: number, pz: number, segs: readonly number[] | null, reach: number): number[] {
    const P = prepOf(st), { pts, K, closed, ex, ez, L2 } = P, band = P.c, e2 = P.eta * P.eta;
    const nl = segs ? segs.length : K;
    grow(nl + 2);
    // the nearest segment by format 1's rule (clamped distance, ties to the lower), and every segment's distance
    let qmin = Infinity, ks = 0;
    for (let m = 0; m < nl; m++) {
        const k = segs ? segs[m] : m, p0 = pts[k];
        let t = ((px - p0.x) * ex[k] + (pz - p0.z) * ez[k]) / L2[k];
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const qx = px - (p0.x + t * ex[k]), qz = pz - (p0.z + t * ez[k]), q = qx * qx + qz * qz;
        Q[m] = q;
        if (q < qmin) { qmin = q; ks = k; }
    }
    // beyond the reach the weight is 0 whatever the blend, as D ≥ min D_k (P3), and every caller skips a stamp of weight 0:
    // D = min D_k says so, and the rest is left undone. Strictly beyond, so a falloff of 0 keeps its weight 1 at d = r
    const dmin = Math.sqrt(qmin);
    if (dmin > reach) { SC[0] = dmin; SC[1] = 0; SC[2] = 0; SC[3] = 0; SC[4] = 0; SC[5] = 0; return SC; }
    // the candidates: segments within the band of the nearest, in ε (the rest have a gate of 0), in index order, an open
    // corridor's virtual start before segment 0 and its virtual end after segment K − 1
    const elim = Math.sqrt(qmin + e2) + band, qlim = elim * elim - e2;
    let n = 0, iref = 0;
    for (let m = 0; m < nl; m++) {
        if (!(Q[m] < qlim)) continue;
        const k = segs ? segs[m] : m;
        if (!closed && k === 0) candidate(P, -1, px, pz, e2, n++);
        if (k === ks) iref = n;
        candidate(P, k, px, pz, e2, n++);
        if (!closed && k === K - 1) candidate(P, K, px, pz, e2, n++);
    }
    // the gates and σ = Σ g·μ
    let sig = 0, sgx = 0, sgz = 0;
    for (let i = 0; i < n; i++) {
        gate(i, n, band);
        sig = sig + C_G[i] * C_M[i]; sgx = sgx + C_GX[i] * C_M[i] + C_G[i] * C_MX[i]; sgz = sgz + C_GZ[i] * C_M[i] + C_G[i] * C_MZ[i];
    }
    // the fallback, N = S(1 − σ/τ) with τ = 1/2, where σ < τ
    let N = 0, nx = 0, nz = 0;
    if (sig < 0.5) {
        const y = 1 - sig / 0.5, sp = 6 * y * (1 - y);
        N = y * y * (3 - 2 * y); nx = -sp * sgx / 0.5; nz = -sp * sgz / 0.5;
    }
    // ρ = g·(μ + N), in place of g
    let S = 0, Sx = 0, Sz = 0;
    for (let i = 0; i < n; i++) {
        const g = C_G[i];
        const r = g * (C_M[i] + N), rx = C_GX[i] * (C_M[i] + N) + g * (C_MX[i] + nx), rz = C_GZ[i] * (C_M[i] + N) + g * (C_MZ[i] + nz);
        C_G[i] = r; C_GX[i] = rx; C_GZ[i] = rz;
        S = S + r; Sx = Sx + rx; Sz = Sz + rz;
    }
    // T = Σ φ·Y and D = Σ φ·D_k, each summed as differences from the nearest segment's, and their gradients
    const Yref = C_Y[iref], Dref = C_D[iref];
    let T = 0, tgx = 0, tgz = 0, D = 0, dgx = 0, dgz = 0;
    for (let i = 0; i < n; i++) {
        const r = C_G[i];
        if (r === 0 && C_GX[i] === 0 && C_GZ[i] === 0) continue;
        const phi = r / S, px_ = (C_GX[i] - phi * Sx) / S, pz_ = (C_GZ[i] - phi * Sz) / S, yr = C_Y[i] - Yref, dr = C_D[i] - Dref;
        T = T + phi * yr; tgx = tgx + px_ * yr + phi * C_YX[i]; tgz = tgz + pz_ * yr + phi * C_YZ[i];
        D = D + phi * dr; dgx = dgx + px_ * dr + phi * C_DX[i]; dgz = dgz + pz_ * dr + phi * C_DZ[i];
    }
    SC[0] = Dref + D; SC[1] = dgx; SC[2] = dgz; SC[3] = Yref + T; SC[4] = tgx; SC[5] = tgz;
    return SC;
}
