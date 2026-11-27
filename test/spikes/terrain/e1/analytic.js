// E1's prototype of an analytic slope (a spike, not the library): the gradient of h carried beside it through every
// octave and every stamp by the chain rule, from the same lattice values and stamp geometry the height uses. It is a
// point function like the height, so it is the same at a vertex in every tile and level, and it needs no evaluation
// beyond the sample's own: no extra grids at coarse levels, and no halo reads at the finest. §6.1's operations only.
//
// The heights are formed exactly as src/extras/terrain/ground.ts forms them, in the same order, so they equal
// makeTile's bit for bit (slope-work.js checks this before it times anything).
//
//   noise   amp · blend(v00, v10, v01, v11, fade(fx), fade(fz)): ∂/∂x = (amp/λ) · fade'(fx) · ((v10 − v00) + ((v11 − v01)
//           − (v10 − v00)) · fade(fz)), ∂/∂z = (amp/λ) · fade'(fz) · (b − a), with fade'(f) = 6 f (1 − f)
//   stamps  raise/lower: g ± amount · ∇w; set/flatten: g + (∇t − g) · w + (t − h) · ∇w, h the height before the stamp;
//           ∇w = −6 τ (1 − τ) / falloff · ∇d inside the falloff (τ = 1 − (d − r)/falloff), 0 elsewhere

import { addSmall, floorDiv, limbs128 } from '../../../../src/extras/terrain/exact';
import { finishZ, latticeValue, octaveOffset, prefixX } from '../../../../src/extras/terrain/hash';
import { canonicalStamps, checkRecipe, EXTENT_CAP, stampExtent } from '../../../../src/extras/terrain/validate';

const fade = f => f * f * (3 - 2 * f);

function axisPlan(column, origin, s, count, lambda, L, shift) {            // ground.ts's, unchanged
    const fl = new Float64Array(count), fr = new Float64Array(count);
    let base, r = 0;
    if (lambda <= L) base = column * BigInt(L / lambda);
    else { const d = BigInt(lambda / L); base = floorDiv(column, d); r = Number(column - base * d); }
    for (let q = 0; q < count; q++) {
        const x0 = origin + q * s, x = shift === 0 ? x0 : x0 + shift;
        const t = (lambda <= L ? x : r * L + x) / lambda, f = Math.floor(t);
        fl[q] = f; fr[q] = t - f;
    }
    const lo = new Int32Array(count), entries = [];
    if (s <= lambda) {
        const first = fl[0], last = fl[count - 1] + 1;
        for (let f = first; f <= last; f++) entries.push(f);
        for (let q = 0; q < count; q++) lo[q] = fl[q] - first;
    } else {
        for (let q = 0; q < count; q++) { lo[q] = entries.length; entries.push(fl[q], fl[q] + 1); }
    }
    const b = limbs128(base);
    return { lo, fr, limbs: entries.map(f => addSmall(b, f)) };
}

const CULL_MARGIN = 1 / 1024;
function stampsForBox(ordered, column, x0, x1, z0, z1, L) {                  // ground.ts's, unchanged
    const kept = [], segments = [];
    const far = BigInt(Math.ceil(EXTENT_CAP / L) + 2);
    for (const st of ordered) {
        const dxc = column.x - st.anchor.x, dzc = column.z - st.anchor.z;
        if (dxc < -far || dxc > far || dzc < -far || dzc > far) continue;
        const dx = Number(dxc) * L, dz = Number(dzc) * L;
        const bx0 = x0 + dx - CULL_MARGIN, bx1 = x1 + dx + CULL_MARGIN, bz0 = z0 + dz - CULL_MARGIN, bz1 = z1 + dz + CULL_MARGIN;
        const e = stampExtent(st);
        if (e[1] < bx0 || e[0] > bx1 || e[3] < bz0 || e[2] > bz1) continue;
        let segs = null;
        if (st.shape.kind === 'corridor') {
            const reach = st.shape.width / 2 + st.falloff, p = st.shape.points;
            segs = [];
            for (let k = 0; k + 1 < p.length; k++) {
                const sx0 = Math.min(p[k].x, p[k + 1].x) - reach, sx1 = Math.max(p[k].x, p[k + 1].x) + reach;
                const sz0 = Math.min(p[k].z, p[k + 1].z) - reach, sz1 = Math.max(p[k].z, p[k + 1].z) + reach;
                if (!(sx1 < bx0 || sx0 > bx1 || sz1 < bz0 || sz0 > bz1)) segs.push(k);
            }
            if (!segs.length) continue;
        }
        kept.push(st); segments.push(segs);
    }
    return { ordered: kept, segments };
}

/** The weight at distance d (ground.ts's), and dw/dd. */
function weightD(d, r, falloff, out) {
    if (d <= r) { out[0] = 1; out[1] = 0; return; }
    if (!(falloff > 0) || d >= r + falloff) { out[0] = 0; out[1] = 0; return; }
    const t = 1 - (d - r) / falloff;
    out[0] = t * t * (3 - 2 * t);
    out[1] = -6 * t * (1 - t) / falloff;
}

const WD = [0, 0], S = [0, 0, 0, 0, 0, 0];   // [w, target, ∂w/∂x, ∂w/∂z, ∂t/∂x, ∂t/∂z]

function weighGrad(st, px, pz, segs) {
    const sh = st.shape;
    let w = 0, target = st.amount, wx = 0, wz = 0, tx = 0, tz = 0;
    if (sh.kind === 'disc') {
        const dx = px - sh.x, dz = pz - sh.z, d = Math.sqrt(dx * dx + dz * dz);
        weightD(d, sh.radius, st.falloff, WD);
        w = WD[0];
        if (WD[1] !== 0) { wx = WD[1] * (dx / d); wz = WD[1] * (dz / d); }
    } else if (sh.kind === 'rect') {
        const dx = px - sh.x, dz = pz - sh.z, ax = sh.axis[0], az = sh.axis[1];
        const lx = dx * ax + dz * az, lz = dz * ax - dx * az;
        const ex = Math.max(Math.abs(lx) - sh.half[0], 0), ez = Math.max(Math.abs(lz) - sh.half[1], 0), d = Math.sqrt(ex * ex + ez * ez);
        weightD(d, 0, st.falloff, WD);
        w = WD[0];
        if (WD[1] !== 0) {
            const dlx = ex > 0 ? (lx > 0 ? ex : -ex) / d : 0, dlz = ez > 0 ? (lz > 0 ? ez : -ez) / d : 0;
            wx = WD[1] * (dlx * ax - dlz * az); wz = WD[1] * (dlx * az + dlz * ax);
        }
    } else if (sh.kind === 'corridor') {
        let best = Infinity, y = 0, bt = 0, bqx = 0, bqz = 0, bk = 0;
        const pts = sh.points, n = segs ? segs.length : pts.length - 1;
        for (let m = 0; m < n; m++) {
            const k = segs ? segs[m] : m, p0 = pts[k], p1 = pts[k + 1];
            const ex = p1.x - p0.x, ez = p1.z - p0.z;
            let t = ((px - p0.x) * ex + (pz - p0.z) * ez) / (ex * ex + ez * ez);
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            const qx = px - (p0.x + t * ex), qz = pz - (p0.z + t * ez), d2 = qx * qx + qz * qz;
            if (d2 < best) { best = d2; y = p0.y + t * (p1.y - p0.y); bt = t; bqx = qx; bqz = qz; bk = k; }
        }
        const d = Math.sqrt(best);
        weightD(d, sh.width / 2, st.falloff, WD);
        w = WD[0];
        if (WD[1] !== 0) { wx = WD[1] * (bqx / d); wz = WD[1] * (bqz / d); }
        if (st.op === 'flatten') {
            target = y;
            if (bt > 0 && bt < 1) {
                const p0 = pts[bk], p1 = pts[bk + 1], ex = p1.x - p0.x, ez = p1.z - p0.z, k = (p1.y - p0.y) / (ex * ex + ez * ez);
                tx = k * ex; tz = k * ez;
            }
        }
    } else {
        const sp = sh.spacing, u = (px - sh.x) / sp, v = (pz - sh.z) / sp, cm = sh.cols - 1, rm = sh.rows - 1;
        const cu = u < 0 ? 0 : u > cm ? cm : u, cv = v < 0 ? 0 : v > rm ? rm : v;
        if (cu === u && cv === v) w = 1;
        else {
            const x1 = sh.x + cm * sp, z1 = sh.z + rm * sp;
            const ex = Math.max(sh.x - px, 0, px - x1), ez = Math.max(sh.z - pz, 0, pz - z1), d = Math.sqrt(ex * ex + ez * ez);
            weightD(d, 0, st.falloff, WD);
            w = WD[0];
            if (WD[1] !== 0) {
                const ddx = ex > 0 ? (px < sh.x ? -ex : ex) / d : 0, ddz = ez > 0 ? (pz < sh.z ? -ez : ez) / d : 0;
                wx = WD[1] * ddx; wz = WD[1] * ddz;
            }
        }
        if (w > 0) {
            const iu = Math.min(Math.floor(cu), cm - 1), iv = Math.min(Math.floor(cv), rm - 1), fu = cu - iu, fv = cv - iv;
            const g = sh.heights, c = sh.cols;
            const g00 = g[iv * c + iu], g10 = g[iv * c + iu + 1], g01 = g[(iv + 1) * c + iu], g11 = g[(iv + 1) * c + iu + 1];
            const a = g00 + (g10 - g00) * fu, b = g01 + (g11 - g01) * fu;
            target = a + (b - a) * fv;
            if (cu === u && u > 0 && u < cm) tx = ((g10 - g00) + ((g11 - g01) - (g10 - g00)) * fv) / sp;
            if (cv === v && v > 0 && v < rm) tz = (b - a) / sp;
        }
    }
    S[0] = w; S[1] = target; S[2] = wx; S[3] = wz; S[4] = tx; S[5] = tz;
    return S;
}

/** Heights (as ground.ts's gridHeights) and, when `grad`, their gradient, on a count × count grid of a column. */
export function gridWithGradient(r, seed, ordered, column, x0, z0, s, count, grad) {
    const L = r.cellSize, n = count * count, H = new Float64Array(n).fill(r.base);
    const GX = grad ? new Float64Array(n) : null, GZ = grad ? new Float64Array(n) : null;
    for (const layer of r.layers) {
        let lambda = layer.lattice, amp = layer.amplitude;
        for (let o = 0; o < layer.octaves; o++) {
            const px = axisPlan(column.x, x0, s, count, lambda, L, octaveOffset(layer.salt, o, lambda, 0));
            const pz = axisPlan(column.z, z0, s, count, lambda, L, octaveOffset(layer.salt, o, lambda, 1));
            const nx = px.limbs.length, nz = pz.limbs.length, V = new Float64Array(nx * nz);
            for (let ix = 0; ix < nx; ix++) {
                const xl = px.limbs[ix], hx = prefixX(seed, layer.salt, o, xl[0], xl[1], xl[2], xl[3]);
                for (let iz = 0; iz < nz; iz++) { const zl = pz.limbs[iz]; V[iz * nx + ix] = latticeValue(finishZ(hx, zl[0], zl[1], zl[2], zl[3])); }
            }
            const k = amp / lambda;
            for (let b = 0; b < count; b++) {
                const zr = pz.lo[b], fz = pz.fr[b], uz = fade(fz), dz = 6 * fz * (1 - fz);
                for (let a = 0; a < count; a++) {
                    const xr = px.lo[a], fx = px.fr[a], ux = fade(fx), at = b * count + a;
                    const v00 = V[zr * nx + xr], v10 = V[zr * nx + xr + 1], v01 = V[(zr + 1) * nx + xr], v11 = V[(zr + 1) * nx + xr + 1];
                    const A = v00 + (v10 - v00) * ux, B = v01 + (v11 - v01) * ux;
                    H[at] = H[at] + amp * (A + (B - A) * uz);
                    if (grad) {
                        const dx = 6 * fx * (1 - fx);
                        GX[at] = GX[at] + k * (((v10 - v00) + ((v11 - v01) - (v10 - v00)) * uz) * dx);
                        GZ[at] = GZ[at] + k * ((B - A) * dz);
                    }
                }
            }
            lambda = lambda / 2;
            amp = amp * layer.gain;
        }
    }
    const { ordered: kept, segments } = stampsForBox(ordered, column, x0, x0 + (count - 1) * s, z0, z0 + (count - 1) * s, L);
    for (let si = 0; si < kept.length; si++) {
        const st = kept[si];
        if (st.op === 'paint') continue;
        const ox = Number(column.x - st.anchor.x) * L, oz = Number(column.z - st.anchor.z) * L;
        for (let b = 0; b < count; b++) {
            const pz = oz + (z0 + b * s);
            for (let a = 0; a < count; a++) {
                const at = b * count + a, h = H[at];
                const [w, target, wx, wz, tx, tz] = weighGrad(st, ox + (x0 + a * s), pz, segments[si]);
                if (w === 0) continue;
                if (st.op === 'raise') {
                    H[at] = h + w * st.amount;
                    if (grad) { GX[at] = GX[at] + st.amount * wx; GZ[at] = GZ[at] + st.amount * wz; }
                } else if (st.op === 'lower') {
                    H[at] = h - w * st.amount;
                    if (grad) { GX[at] = GX[at] - st.amount * wx; GZ[at] = GZ[at] - st.amount * wz; }
                } else {
                    const d = target - h;
                    H[at] = h + d * w;
                    if (grad) { GX[at] = GX[at] + (tx - GX[at]) * w + d * wx; GZ[at] = GZ[at] + (tz - GZ[at]) * w + d * wz; }
                }
            }
        }
    }
    return { H, GX, GZ };
}

function band(v, lo, hi, b) {
    if (!(b > 0)) return v >= lo && v <= hi ? 1 : 0;
    const m = Math.min(v - lo, hi - v) / b + 0.5;
    return m <= 0 ? 0 : m >= 1 ? 1 : m;
}
const slopeMatters = rules => rules.some(m => (m.slopeBlend > 0 ? !(m.slope[0] + m.slopeBlend / 2 <= 0 && m.slope[1] - m.slopeBlend / 2 >= 1) : !(m.slope[0] <= 0 && m.slope[1] >= 1)));

/** A tile as makeTile makes it, with weights from the analytic slope (paint stamps left out: not in the measured recipe). */
export function makeTileAnalytic(recipe, seed, stamps, key) {
    const r = checkRecipe(recipe), L = r.cellSize, N = r.tileQuads, count = N + 3, side = N + 1;
    const ordered = canonicalStamps(stamps(key.column), key.column);
    const T = L / (1 << key.level), s = T / N, rules = r.materials;
    const needSlope = rules.length > 0 && slopeMatters(rules);
    const { H, GX, GZ } = gridWithGradient(r, seed, ordered, key.column, key.i * T - s, key.j * T - s, s, count, needSlope);
    const heights = new Float32Array(count * count);
    for (let q = 0; q < H.length; q++) heights[q] = H[q] === 0 ? 0 : H[q];
    const out = new Uint8Array(side * side * 4), W = [0, 0, 0, 0], q4 = [0, 0, 0, 0], frac = [0, 0, 0, 0];
    for (let b = 0; b < side; b++) for (let a = 0; a < side; a++) {
        const at = (b + 1) * count + (a + 1), h = heights[at];
        const c = needSlope ? 1 / Math.sqrt(1 + GX[at] * GX[at] + GZ[at] * GZ[at]) : 1;
        let total = 0;
        for (let m = 0; m < 4; m++) { const rule = rules[m]; W[m] = rule ? band(c, rule.slope[0], rule.slope[1], rule.slopeBlend) * band(h, rule.height[0], rule.height[1], rule.heightBlend) : 0; total += W[m]; }
        if (total > 0) { for (let m = 0; m < 4; m++) W[m] = W[m] / total; } else { W[0] = 1; W[1] = 0; W[2] = 0; W[3] = 0; }
        let used = 0;
        for (let m = 0; m < 4; m++) { const raw = 255 * W[m]; q4[m] = Math.floor(raw); frac[m] = raw - q4[m]; used += q4[m]; }
        for (let left = 255 - used; left > 0; left--) { let best = 0; for (let m = 1; m < 4; m++) if (frac[m] > frac[best]) best = m; q4[best]++; frac[best] = -1; }
        const o = (b * side + a) * 4;
        out[o] = q4[0]; out[o + 1] = q4[1]; out[o + 2] = q4[2]; out[o + 3] = q4[3];
    }
    return { key, spacing: s, heights, weights: out };
}

/** The height and gradient at one point of a column (a 1 × 1 grid): for the finite-difference and level checks. */
export function pointGradient(recipe, seed, stamps, column, x, z) {
    const r = checkRecipe(recipe), ordered = canonicalStamps(stamps(column), column);
    const { H, GX, GZ } = gridWithGradient(r, seed, ordered, column, x, z, 1, 1, true);
    return [H[0], GX[0], GZ[0]];
}
