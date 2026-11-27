// A spike-grade evaluator for the ground of docs/terrain-design.md (§6.1–§6.3, §6.5): the bigint lattice, value
// noise with lacunarity exactly 2, stamps as point functions, and tiles with one halo ring. S10 runs it in every
// engine; S11 times it and draws it; S13 queries it. It is not the library: E1 writes `null-graph/terrain`.
//
// The rule it keeps (§6.1): only + − × ÷, comparisons, Math.floor/abs/min/max/sqrt, imul and bitwise operations,
// BigInt, DataView and typed-array stores. Every position it forms is exact (dyadic, far below 2^53 ulps), so the
// same world point gets the same bits from either column, either tile and either path (tile or single point).

import { f64Words, floorDiv, limbs128 } from './bits.js';
import { prefixX, finishZ, latticeValue } from './hash.js';

/** Whether x is a positive power of two (2^−1022 … 2^1023), read from its bits: no Math.log2. */
export function isPowerOfTwo(x) {
    if (!(x > 0) || x === Infinity) return false;
    const [lo, hi] = f64Words(x);
    return lo === 0 && (hi & 0xfffff) === 0 && (hi >>> 20) !== 0;
}

/** Refuses a recipe the evaluator cannot keep exact (a subset of the design's §10). */
export function checkRecipe(r) {
    const fail = m => { throw new RangeError(`TerrainRecipe: ${m}`); };
    if (!isPowerOfTwo(r.cellSize) || r.cellSize < 64 || r.cellSize > 65536) fail(`cellSize ${r.cellSize} is not a power of two between 64 and 65536.`);
    if (![16, 32, 64, 128].includes(r.tileQuads)) fail(`tileQuads ${r.tileQuads} is not 16, 32, 64 or 128.`);
    if (!(r.finestLevel >= 0 && r.finestLevel <= 8 && r.finestLevel === Math.floor(r.finestLevel))) fail(`finestLevel ${r.finestLevel} is not 0 to 8.`);
    if (!Number.isFinite(r.base)) fail('base is not finite.');
    r.layers.forEach((l, i) => {
        if (!isPowerOfTwo(l.lattice) || l.lattice < 1 / 16 || l.lattice > 1048576) fail(`layers[${i}].lattice ${l.lattice} is not a power of two between 2^-4 and 2^20.`);
        if (!(l.octaves >= 1 && l.octaves <= 8 && l.octaves === Math.floor(l.octaves))) fail(`layers[${i}].octaves ${l.octaves} is not 1 to 8.`);
        if (!(l.amplitude >= 0) || !Number.isFinite(l.amplitude)) fail(`layers[${i}].amplitude is not finite and nonnegative.`);
        if (!(l.gain > 0 && l.gain <= 1)) fail(`layers[${i}].gain is not in (0, 1].`);
    });
    return r;
}

/** The fade f²(3 − 2f), in this order. */
function fade(f) {
    return f * f * (3 - 2 * f);
}

/** Bilinear in the fade weights, in this order: the one formula both paths use. */
function blend(v00, v10, v01, v11, ux, uz) {
    const a = v00 + (v10 - v00) * ux;
    const b = v01 + (v11 - v01) * ux;
    return a + (b - a) * uz;
}

/**
 * One axis of one octave for a run of samples at origin + (q − 1)·s, q = 0 … count − 1 (the halo ring included):
 * each sample's lattice cell as an index into `table` (its lower corner; the upper is the next entry), its fraction,
 * and the table of distinct lattice indices as signed 128-bit limbs.
 */
function axisPlan(column, origin, s, count, lambda, L, shift) {
    const fl = new Float64Array(count), fr = new Float64Array(count);
    let base, r = 0;
    if (lambda <= L) {
        base = column * BigInt(L / lambda);
    } else {
        // λ > L: Euclidean division of the column by d = λ/L, then the remainder joins the local offset (§6.2)
        const d = BigInt(lambda / L);
        base = floorDiv(column, d);
        r = Number(column - base * d);
    }
    for (let q = 0; q < count; q++) {
        const x0 = origin + (q - 1) * s, x = shift === 0 ? x0 : x0 + shift;
        const t = (lambda <= L ? x : r * L + x) / lambda;
        const f = Math.floor(t);
        fl[q] = f;
        fr[q] = t - f;
    }
    const lo = new Int32Array(count), entries = [];
    if (s <= lambda) {
        // samples at least as dense as the lattice: one contiguous range of lattice indices
        const first = fl[0], last = fl[count - 1] + 1;
        for (let f = first; f <= last; f++) entries.push(f);
        for (let q = 0; q < count; q++) lo[q] = fl[q] - first;
    } else {
        // a lattice finer than the samples: each sample's own two indices
        for (let q = 0; q < count; q++) { lo[q] = entries.length; entries.push(fl[q], fl[q] + 1); }
    }
    // One BigInt for the tile's base lattice point; the entries add small integers with the carry propagated by hand (§6.2)
    const b = limbs128(base);
    const limbs = entries.map(f => addSmall(b, f));
    return { lo, fr, limbs };
}

const TWO32 = 4294967296;

/** limbs + f for a small signed integer f (|f| < 2^31), modulo 2^128: the same limbs as limbs128(base + f). */
export function addSmall(b, f) {
    let v = b[0] + f, c = Math.floor(v / TWO32);
    const l0 = v - c * TWO32;
    v = b[1] + c; c = Math.floor(v / TWO32);
    const l1 = v - c * TWO32;
    v = b[2] + c; c = Math.floor(v / TWO32);
    const l2 = v - c * TWO32;
    v = b[3] + c; c = Math.floor(v / TWO32);
    return [l0, l1, l2, v - c * TWO32];
}

/** The sample count along a tile's side, its halo ring included. */
export const sideCount = recipe => recipe.tileQuads + 3;

/**
 * A layer with `shift: true` offsets each octave's lattice by its own dyadic fraction of the octave's spacing, one per
 * axis, from a hash of (salt, octave, axis): lacunarity stays exactly 2 and addressing stays global and exact, but no
 * octave's lattice lines fall on another's (S11's question for Q6). Without it, the offset is 0 and nothing changes.
 */
function octaveShift(layer, octave, lambda, axis) {
    if (!layer.shift) return 0;
    const h = finishZ(prefixX(0x5e1f5e1f, layer.salt, octave, axis, 0, 0, 0), 0, 0, 0, 0);
    return lambda * (h >>> 16) / 65536;
}

/**
 * The tile's heights in f64 (before f32 storage), (N + 3)² samples, rows by z then x, the halo ring included.
 * `column` is { x, z } as bigints; `stamps` is this column's candidate list (any order).
 */
export function tileHeights64(recipe, seed, stamps, key) {
    const L = recipe.cellSize, N = recipe.tileQuads, count = N + 3;
    const T = L / (1 << key.level), s = T / N;
    if (!(key.i >= 0 && key.j >= 0 && key.i < (1 << key.level) && key.j < (1 << key.level))) {
        throw new RangeError(`makeTile: tile (${key.i}, ${key.j}) is outside level ${key.level}'s ${1 << key.level} × ${1 << key.level}.`);
    }
    const ox = key.i * T, oz = key.j * T;
    const H = new Float64Array(count * count).fill(recipe.base);
    for (const layer of recipe.layers) {
        let lambda = layer.lattice, amp = layer.amplitude;
        for (let o = 0; o < layer.octaves; o++) {
            const px = axisPlan(key.column.x, ox, s, count, lambda, L, octaveShift(layer, o, lambda, 0));
            const pz = axisPlan(key.column.z, oz, s, count, lambda, L, octaveShift(layer, o, lambda, 1));
            const nx = px.limbs.length, nz = pz.limbs.length;
            // the lattice values this tile touches: each column's prefix once, each point finished once
            const V = new Float64Array(nx * nz);
            for (let ix = 0; ix < nx; ix++) {
                const xl = px.limbs[ix];
                const hx = prefixX(seed, layer.salt, o, xl[0], xl[1], xl[2], xl[3]);
                for (let iz = 0; iz < nz; iz++) {
                    const zl = pz.limbs[iz];
                    V[iz * nx + ix] = latticeValue(finishZ(hx, zl[0], zl[1], zl[2], zl[3]));
                }
            }
            for (let b = 0; b < count; b++) {
                const z0 = pz.lo[b], uz = fade(pz.fr[b]);
                for (let a = 0; a < count; a++) {
                    const x0 = px.lo[a], ux = fade(px.fr[a]);
                    const n = blend(V[z0 * nx + x0], V[z0 * nx + x0 + 1], V[(z0 + 1) * nx + x0], V[(z0 + 1) * nx + x0 + 1], ux, uz);
                    const at = b * count + a;
                    H[at] = H[at] + amp * n;
                }
            }
            lambda = lambda / 2;
            amp = amp * layer.gain;
        }
    }
    const { ordered, segments } = stampsForBox(canonical(stamps), key.column, ox - s, ox + (N + 1) * s, oz - s, oz + (N + 1) * s, L);
    if (ordered.length) {
        for (let b = 0; b < count; b++) {
            const z = oz + (b - 1) * s;
            for (let a = 0; a < count; a++) {
                const x = ox + (a - 1) * s, at = b * count + a;
                H[at] = applyStamps(H[at], key.column, x, z, ordered, L, segments);
            }
        }
    }
    return H;
}

const CULL_MARGIN = 1 / 1024;   // metres: far above any rounding in a reach test, so culling never drops an influence

/**
 * The stamps (in canonical order) that can reach a box of the column, and for each corridor the segments that can:
 * the rest have weight 0 at every sample in the box, so leaving them out changes no bit (S10 checks it against the
 * single-point path, which culls nothing).
 */
export function stampsForBox(ordered, column, x0, x1, z0, z1, L) {
    const kept = [], segments = [];
    for (const st of ordered) {
        const dx = Number(column.x - st.anchor.x) * L, dz = Number(column.z - st.anchor.z) * L;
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
        kept.push(st);
        segments.push(segs);
    }
    return { ordered: kept, segments };
}

/** The height at one point of a column, evaluated alone: the point-function check (EH7) and S13's direct path. */
export function heightAt(recipe, seed, stamps, column, x, z) {
    const L = recipe.cellSize;
    let h = recipe.base;
    for (const layer of recipe.layers) {
        let lambda = layer.lattice, amp = layer.amplitude;
        for (let o = 0; o < layer.octaves; o++) {
            const [bx, fx] = pointAxis(column.x, x, lambda, L, octaveShift(layer, o, lambda, 0));
            const [bz, fz] = pointAxis(column.z, z, lambda, L, octaveShift(layer, o, lambda, 1));
            const x0 = limbs128(bx), x1 = limbs128(bx + 1n), z0 = limbs128(bz), z1 = limbs128(bz + 1n);
            const h0 = prefixX(seed, layer.salt, o, x0[0], x0[1], x0[2], x0[3]);
            const h1 = prefixX(seed, layer.salt, o, x1[0], x1[1], x1[2], x1[3]);
            const v00 = latticeValue(finishZ(h0, z0[0], z0[1], z0[2], z0[3]));
            const v10 = latticeValue(finishZ(h1, z0[0], z0[1], z0[2], z0[3]));
            const v01 = latticeValue(finishZ(h0, z1[0], z1[1], z1[2], z1[3]));
            const v11 = latticeValue(finishZ(h1, z1[0], z1[1], z1[2], z1[3]));
            h = h + amp * blend(v00, v10, v01, v11, fade(fx), fade(fz));
            lambda = lambda / 2;
            amp = amp * layer.gain;
        }
    }
    return applyStamps(h, column, x, z, canonical(stamps), L);
}

function pointAxis(column, x0, lambda, L, shift) {
    const x = shift === 0 ? x0 : x0 + shift;
    if (lambda <= L) {
        const t = x / lambda, f = Math.floor(t);
        return [column * BigInt(L / lambda) + BigInt(f), t - f];
    }
    const d = BigInt(lambda / L), q = floorDiv(column, d), r = Number(column - q * d);
    const t = (r * L + x) / lambda, f = Math.floor(t);
    return [q + BigInt(f), t - f];
}

/**
 * f32 storage of the heights; the slope cosine ny of each of the (N + 1)² own samples, from the halo; and, when the
 * recipe has material rules, four u8 weights a sample that sum to 255.
 */
export function makeTile(recipe, seed, stamps, key) {
    const H = tileHeights64(recipe, seed, stamps, key);
    const N = recipe.tileQuads, count = N + 3;
    const s = recipe.cellSize / (1 << key.level) / N;
    const heights = new Float32Array(count * count);
    for (let q = 0; q < H.length; q++) heights[q] = H[q] === 0 ? 0 : H[q];   // stored zero is +0 (§6.1)
    const ny = new Float32Array((N + 1) * (N + 1));
    let min = Infinity, max = -Infinity;
    for (let b = 1; b <= N + 1; b++) {
        for (let a = 1; a <= N + 1; a++) {
            const at = b * count + a, h = heights[at];
            if (h < min) min = h;
            if (h > max) max = h;
            const gx = (heights[at + 1] - heights[at - 1]) / (2 * s);
            const gz = (heights[at + count] - heights[at - count]) / (2 * s);
            ny[(b - 1) * (N + 1) + (a - 1)] = 1 / Math.sqrt(1 + gx * gx + gz * gz);
        }
    }
    const weights = recipe.materials && recipe.materials.length ? materialWeights(recipe.materials, heights, ny, N) : null;
    return { key, spacing: s, heights64: H, heights, ny, weights, min, max };
}

/** Membership of v in [lo, hi], ramped over `blend` either side (0: a hard edge). */
function band(v, lo, hi, blend) {
    if (!(blend > 0)) return v >= lo && v <= hi ? 1 : 0;
    const m = Math.min(v - lo, hi - v) / blend + 0.5;
    return m <= 0 ? 0 : m >= 1 ? 1 : m;
}

/**
 * Four weights a sample from up to four rules by slope cosine and height, quantized to u8 summing to 255 by largest
 * remainder, ties to the lower index; a sample no rule claims is all material 0. (The design's schema gate, §6.5,
 * fixes these details before E1; this is the spike's version, for its cost.)
 */
export function materialWeights(rules, heights, ny, N) {
    const count = N + 3, side = N + 1, out = new Uint8Array(side * side * 4);
    const w = [0, 0, 0, 0], q = [0, 0, 0, 0], frac = [0, 0, 0, 0];
    for (let b = 0; b < side; b++) {
        for (let a = 0; a < side; a++) {
            const h = heights[(b + 1) * count + a + 1], c = ny[b * side + a];
            let total = 0;
            for (let k = 0; k < 4; k++) {
                const r = rules[k];
                w[k] = r ? band(c, r.slope[0], r.slope[1], r.slopeBlend) * band(h, r.height[0], r.height[1], r.blend) : 0;
                total += w[k];
            }
            const o = (b * side + a) * 4;
            if (!(total > 0)) { out[o] = 255; continue; }
            let used = 0;
            for (let k = 0; k < 4; k++) { const raw = 255 * w[k] / total; q[k] = Math.floor(raw); frac[k] = raw - q[k]; used += q[k]; }
            for (let left = 255 - used; left > 0; left--) {
                let best = 0;
                for (let k = 1; k < 4; k++) if (frac[k] > frac[best]) best = k;
                q[best]++; frac[best] = -1;
            }
            out[o] = q[0]; out[o + 1] = q[1]; out[o + 2] = q[2]; out[o + 3] = q[3];
        }
    }
    return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Stamps (§6.5): point functions, applied in canonical (priority, id) order, each in its anchor column's frame.
// ---------------------------------------------------------------------------------------------------------------

export function canonical(stamps) {
    const out = stamps.slice().sort((p, q) => (p.priority - q.priority) || (p.id - q.id));
    for (let k = 1; k < out.length; k++) {
        if (out[k].id === out[k - 1].id) throw new RangeError(`StampSource: id ${out[k].id} appears twice.`);
    }
    return out;
}

/** The smoothstep weight at distance d outside a shape of reach r with the given falloff: 1 inside, 0 beyond. */
function weight(d, r, falloff) {
    if (d <= r) return 1;
    if (!(falloff > 0) || d >= r + falloff) return 0;
    const t = 1 - (d - r) / falloff;
    return t * t * (3 - 2 * t);
}

/**
 * One sample through every stamp: the sample's offset from each anchor is the bigint column difference times L, plus
 * its local metres. `segments`, when given, holds for each stamp the corridor segments that can reach (stampsForBox).
 */
export function applyStamps(h, column, x, z, ordered, L, segments) {
    for (let si = 0; si < ordered.length; si++) {
        const st = ordered[si];
        const px = Number(column.x - st.anchor.x) * L + x;
        const pz = Number(column.z - st.anchor.z) * L + z;
        const sh = st.shape;
        let w = 0, target = st.amount;
        if (sh.kind === 'disc') {
            const dx = px - sh.x, dz = pz - sh.z;
            w = weight(Math.sqrt(dx * dx + dz * dz), sh.radius, st.falloff);
        } else if (sh.kind === 'rect') {
            const dx = px - sh.x, dz = pz - sh.z;
            const lx = dx * sh.axis[0] + dz * sh.axis[1], lz = dz * sh.axis[0] - dx * sh.axis[1];
            const ex = Math.max(Math.abs(lx) - sh.half[0], 0), ez = Math.max(Math.abs(lz) - sh.half[1], 0);
            w = weight(Math.sqrt(ex * ex + ez * ez), 0, st.falloff);
        } else if (sh.kind === 'corridor') {
            let best = Infinity, y = 0;
            const segs = segments ? segments[si] : null, nseg = segs ? segs.length : sh.points.length - 1;
            for (let m = 0; m < nseg; m++) {
                const k = segs ? segs[m] : m;
                const p0 = sh.points[k], p1 = sh.points[k + 1];
                const ex = p1.x - p0.x, ez = p1.z - p0.z;
                let t = ((px - p0.x) * ex + (pz - p0.z) * ez) / (ex * ex + ez * ez);
                t = t < 0 ? 0 : t > 1 ? 1 : t;
                const qx = px - (p0.x + t * ex), qz = pz - (p0.z + t * ez);
                const d2 = qx * qx + qz * qz;
                if (d2 < best) { best = d2; y = p0.y + t * (p1.y - p0.y); }   // ties keep the lower segment
            }
            w = weight(Math.sqrt(best), sh.width / 2, st.falloff);
            target = y;
        } else if (sh.kind === 'image') {
            const u = (px - sh.x) / sh.spacing, v = (pz - sh.z) / sh.spacing;
            if (u >= 0 && v >= 0 && u <= sh.cols - 1 && v <= sh.rows - 1) {
                const iu = Math.min(Math.floor(u), sh.cols - 2), iv = Math.min(Math.floor(v), sh.rows - 2);
                const fu = u - iu, fv = v - iv, g = sh.heights, c = sh.cols;
                const a = g[iv * c + iu] + (g[iv * c + iu + 1] - g[iv * c + iu]) * fu;
                const b = g[(iv + 1) * c + iu] + (g[(iv + 1) * c + iu + 1] - g[(iv + 1) * c + iu]) * fu;
                target = a + (b - a) * fv;
                w = 1;
            }
        } else {
            throw new RangeError(`Stamp ${st.id}: shape ${sh.kind} is not known.`);
        }
        if (w === 0) continue;
        if (st.op === 'raise') h = h + w * st.amount;
        else if (st.op === 'lower') h = h - w * st.amount;
        else if (st.op === 'set' || st.op === 'flatten') h = h + (target - h) * w;
        else throw new RangeError(`Stamp ${st.id}: op ${st.op} is not in this spike.`);
    }
    return h;
}

/** A stamp's reach in its anchor frame, falloff included: [minX, maxX, minZ, maxZ]. */
export function stampExtent(st) {
    const sh = st.shape, f = st.falloff;
    if (sh.kind === 'disc') return [sh.x - sh.radius - f, sh.x + sh.radius + f, sh.z - sh.radius - f, sh.z + sh.radius + f];
    if (sh.kind === 'rect') {
        const r = Math.sqrt(sh.half[0] * sh.half[0] + sh.half[1] * sh.half[1]) + f;   // conservative: the rectangle's circumcircle
        return [sh.x - r, sh.x + r, sh.z - r, sh.z + r];
    }
    if (sh.kind === 'corridor') {
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (const p of sh.points) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
        const r = sh.width / 2 + f;
        return [x0 - r, x1 + r, z0 - r, z1 + r];
    }
    if (sh.kind === 'image') return [sh.x, sh.x + (sh.cols - 1) * sh.spacing, sh.z, sh.z + (sh.rows - 1) * sh.spacing];
    throw new RangeError(`Stamp ${st.id}: shape ${sh.kind} is not known.`);
}

/**
 * A stamp source over a fixed list: every stamp whose reach meets the closed column square grown by the largest
 * halo (the level-0 spacing, L/N). Bigint column differences are checked before any Number is formed.
 */
export function listSource(recipe, list) {
    const L = recipe.cellSize, halo = L / recipe.tileQuads;
    const extents = list.map(stampExtent);
    return column => list.filter((st, k) => {
        const dxc = column.x - st.anchor.x, dzc = column.z - st.anchor.z;
        if (dxc < -1024n || dxc > 1024n || dzc < -1024n || dzc > 1024n) return false;
        const cx0 = Number(dxc) * L - halo, cx1 = Number(dxc) * L + L + halo;
        const cz0 = Number(dzc) * L - halo, cz1 = Number(dzc) * L + L + halo;
        const e = extents[k];
        return e[1] >= cx0 && e[0] <= cx1 && e[3] >= cz0 && e[2] <= cz1;
    });
}
