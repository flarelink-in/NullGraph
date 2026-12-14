// The CPU mirror of the Hi-Z pyramid and of the texels the occlusion test reads (docs/visibility-hiz-design.md §6, §8).
// visibility-cull.test.mjs checks it headless (HZ2, HZ3, HZ3b), and test/visibility-gpu/run.js compares the GPU's
// pyramid with it, bit for bit (V10). It follows the WGSL in src/extras/visibility/visibilityShaders.ts operation for
// operation: level 0's u32 spans, the 2 × 2 max above it, and the taps' f32 arithmetic (Math.fround after each
// operation the shader rounds; a double then rounded to f32 is the f32 result, since 53 ≥ 2 · 24 + 2).
// Both hosts: Node and the browser page of the GPU suite.
import { hiZMipCount, hiZMipSize, hiZLevelForFootprint } from '../../dist/visibility.js';

const f32 = Math.fround;
/** u32 division, exact: the WGSL's `/` on integers. */
const idiv = (a, b) => (a - (a % b)) / b;

/**
 * The depth pixels texel `i` of level 0 takes the max of, on an axis of `S` pixels and `D` texels: `[lo, hi]`, as the
 * WGSL computes them, `lo = (i·S)/D` and `hi = min(((i+1)·S + D − 1)/D, S) − 1` in u32.
 */
export function level0Span(i, S, D) {
    return [idiv(i * S, D), Math.min(idiv((i + 1) * S + D - 1, D), S) - 1];
}

/** The pyramid over a `W`×`H` depth image (row-major, f32), as the GPU builds it: levels of `{ w, h, data }`. */
export function buildPyramid(depth, W, H, span = level0Span) {
    const levels = [];
    for (let L = 0; L < hiZMipCount(W, H); L++) {
        const [w, h] = hiZMipSize(W, H, L);
        const data = new Float32Array(w * h);
        if (L === 0) {
            for (let j = 0; j < h; j++) {
                const [y0, y1] = span(j, H, h);
                for (let i = 0; i < w; i++) {
                    const [x0, x1] = span(i, W, w);
                    let m = 0;
                    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) m = Math.max(m, depth[y * W + x]);
                    data[j * w + i] = m;
                }
            }
        } else {
            const p = levels[L - 1];
            for (let j = 0; j < h; j++) {
                const ya = Math.min(2 * j, p.h - 1) * p.w, yb = Math.min(2 * j + 1, p.h - 1) * p.w;
                for (let i = 0; i < w; i++) {
                    const xa = Math.min(2 * i, p.w - 1), xb = Math.min(2 * i + 1, p.w - 1);
                    data[j * w + i] = Math.max(p.data[ya + xa], p.data[ya + xb], p.data[yb + xa], p.data[yb + xb]);
                }
            }
        }
        levels.push({ w, h, data });
    }
    return levels;
}

/**
 * The depth pixels each texel's value is the max of, per level and axis: `x[L][i] = [lo, hi]`, `y[L][j]` likewise. The
 * same structure as {@link buildPyramid}, as intervals: level 0's spans, then each texel the union of its two children.
 */
export function pyramidData(W, H, span = level0Span) {
    const x = [], y = [];
    for (let L = 0; L < hiZMipCount(W, H); L++) {
        const [w, h] = hiZMipSize(W, H, L);
        const axis = (n, S, prev) => Array.from({ length: n }, (_, i) => L === 0
            ? span(i, S, n)
            : [prev[Math.min(2 * i, prev.length - 1)][0], prev[Math.min(2 * i + 1, prev.length - 1)][1]]);
        x.push(axis(w, W, x[L - 1]));
        y.push(axis(h, H, y[L - 1]));
    }
    return { x, y };
}

/**
 * The texels the occlusion test reads for a footprint already clamped to the view and remapped into the pyramid
 * (§8, steps 3 and 4), in the shader's arithmetic: `{ level, dim, t0, t1 }`, the four corners of `[t0, t1]` being read.
 * `base` is level 0's size, `[Pw, Ph]`. `gapCheck: false` leaves out step 4's level up, for HZ3b's inverted case.
 */
export function hizTaps(uvMin, uvMax, base, maxLevel, { gapCheck = true } = {}) {
    const e = Math.max(f32(f32(uvMax[0] - uvMin[0]) * base[0]), f32(f32(uvMax[1] - uvMin[1]) * base[1]));
    const at = (level) => {
        const dim = [Math.max(1, base[0] >> level), Math.max(1, base[1] >> level)];
        const texel = (uv) => [0, 1].map(k => Math.min(Math.floor(f32(uv[k] * dim[k])), dim[k] - 1));
        return { level, dim, t0: texel(uvMin), t1: texel(uvMax) };
    };
    const first = at(hiZLevelForFootprint(e, maxLevel));
    const gap = first.t1[0] - first.t0[0] > 1 || first.t1[1] - first.t0[1] > 1;
    return gapCheck && gap && first.level < maxLevel ? at(first.level + 1) : first;
}

/** The max over the four corner texels the test reads, and its verdict for an object whose nearest depth is `near`. */
export function hizVerdict(levels, tap, near) {
    const { w, data } = levels[tap.level];
    const occ = Math.max(data[tap.t0[1] * w + tap.t0[0]], data[tap.t0[1] * w + tap.t1[0]],
        data[tap.t1[1] * w + tap.t0[0]], data[tap.t1[1] * w + tap.t1[0]]);
    return { occ, culled: occ > 0 && near > occ };
}
