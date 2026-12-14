// HS1 (docs/visibility-hiz-design.md, Results): a CPU model of five Hi-Z pyramids and the test that reads them, to choose
// between them before any engine code changes. No GPU; node test/spikes/hiz/hs1-models.mjs [W H ...].
//
// Depth is standard Z (0 near, 1 far, clear 1). A pyramid stores the MAX of the depth below each texel; an object is
// culled when its nearest depth is greater than the max over the texels the test reads. Each model gives, per level,
// its texel grid, the depth pixels each texel's value really covers (its data), and the test's mapping from a footprint
// in uv to the texels it reads (2 x 2 corner taps at a chosen level, as occludedByHiZ does).
//
//   A   null-graph today: level 0 is W x H yet reads depth at 2 x dst; levels floor-halve; ceil(log2(max)) + 1 levels;
//       the test maps uv with each level's own size and picks the level from max(du, dv) x max(W, H)
//   A1  the smallest fix: level 0 a 1:1 copy, floor(log2(max)) + 1 levels; odd sizes still drop their last row/column
//   B   floor sizes made exact: the last texel of a level also takes the odd row/column; the test maps by pixel
//       (texel = floor(u W / 2^L), clamped) and picks the level in pixels, per axis
//   C   a power-of-two level 0 (prevPow2 of each side) whose texels take the max over every depth pixel they touch
//       (webgpu-virtual-mesh's build_mip0); 2 x 2 reductions drop nothing; the test maps uv with each level's size
//       and picks the level in level-0 texels, per axis
//   C2  C with level 0's sides chosen from prevPow2(side) and half of it, the pair whose texels are nearest square
//       (1920 x 1080 -> 1024 x 512, texels 1.9 x 2.1 px, where C's are 1.9 x 1.05)
//
// Each is checked for: allocation within WebGPU's limit (floor(log2(max)) + 1 levels); taps that miss a depth pixel
// the footprint touches; false culls of truly visible objects; and the share of truly hidden objects culled.

const sizes = process.argv.length > 3
    ? process.argv.slice(2).reduce((a, v, i, all) => (i % 2 ? a : [...a, [Number(v), Number(all[i + 1])]]), [])
    : [[1920, 1080], [1366, 768], [1280, 720], [2560, 1440], [1000, 600], [256, 256], [3840, 2160]];

const prevPow2 = (v) => 2 ** Math.floor(Math.log2(v));
const webgpuMax = (w, h) => Math.floor(Math.log2(Math.max(w, h))) + 1;

/** A model: levels as { w, h, dataX[i] = [lo, hi], dataY[j] = [lo, hi] } (inclusive depth pixels), plus its test. */
function model(kind, W, H) {
    const levels = [];
    const push = (w, h, dataX, dataY) => levels.push({ w, h, dataX, dataY });
    const span = (lo, hi, n) => [Math.min(lo, n - 1), Math.min(hi, n - 1)];
    const floorDim = (n, L) => Math.max(1, Math.floor(n / 2 ** L));
    if (kind === 'A' || kind === 'A1' || kind === 'B') {
        const count = kind === 'A' ? Math.ceil(Math.log2(Math.max(W, H))) + 1 : webgpuMax(W, H);
        for (let L = 0; L < count; L++) {
            const w = floorDim(W, L), h = floorDim(H, L);
            const axis = (n, srcN, prev, total) => Array.from({ length: n }, (_, i) => {
                if (L === 0) {
                    if (kind === 'A') return span(2 * i, 2 * i + 1, total);   // reads depth at 2 x dst
                    return [i, i];                                            // a 1:1 copy
                }
                const a = Math.min(2 * i, srcN - 1);
                const b = kind === 'B' && i === n - 1 ? srcN - 1 : Math.min(2 * i + 1, srcN - 1);
                return [prev[a][0], prev[b][1]];
            });
            const p = levels[L - 1];
            push(w, h, axis(w, p?.w, p?.dataX, W), axis(h, p?.h, p?.dataY, H));
        }
    } else {
        let pw = prevPow2(W), ph = prevPow2(H);
        if (kind === 'C2') {
            let best = null;
            for (const w of [pw, Math.max(1, pw / 2)]) for (const h of [ph, Math.max(1, ph / 2)]) {
                const skew = Math.abs(Math.log2((W / w) / (H / h)));
                if (!best || skew < best.skew - 1e-9 || (Math.abs(skew - best.skew) < 1e-9 && w * h > best.w * best.h)) best = { w, h, skew };
            }
            pw = best.w; ph = best.h;
        }
        const count = Math.log2(Math.max(pw, ph)) + 1;
        for (let L = 0; L < count; L++) {
            const w = Math.max(1, pw >> L), h = Math.max(1, ph >> L);
            const axis = (n, srcN, prev, total, base) => Array.from({ length: n }, (_, i) => {
                if (L === 0) {                                                // every depth pixel the texel touches
                    const lo = Math.floor((i * total) / base);
                    const hi = Math.min(total - 1, Math.ceil(((i + 1) * total) / base) - 1);
                    return [lo, hi];
                }
                return [prev[Math.min(2 * i, srcN - 1)][0], prev[Math.min(2 * i + 1, srcN - 1)][1]];
            });
            const p = levels[L - 1];
            push(w, h, axis(w, p?.w, p?.dataX, W, pw), axis(h, p?.h, p?.dataY, H, ph));
        }
    }
    const maxLevel = levels.length - 1;
    const clamp01 = (u) => Math.min(Math.max(u, 0), 1);
    /** The texel range [t0, t1] per axis the test reads for a footprint [u0, u1] x [v0, v1], and its level. */
    function taps(u0, u1, v0, v1) {
        let L;
        if (kind === 'A' || kind === 'A1') L = Math.ceil(Math.log2(Math.max(Math.max(u1 - u0, v1 - v0) * Math.max(W, H), 1)));
        else if (kind === 'B') L = Math.ceil(Math.log2(Math.max((clamp01(u1) - clamp01(u0)) * W, (clamp01(v1) - clamp01(v0)) * H, 1)));
        else L = Math.ceil(Math.log2(Math.max((clamp01(u1) - clamp01(u0)) * levels[0].w, (clamp01(v1) - clamp01(v0)) * levels[0].h, 1)));
        L = Math.min(Math.max(L, 0), maxLevel);
        const lv = levels[L];
        const map = kind === 'B'
            ? (u, total, n) => Math.min(Math.floor((clamp01(u) * total) / 2 ** L), n - 1)
            : (u, total, n) => Math.min(Math.floor(clamp01(u) * n), n - 1);
        return { L, x: [map(u0, W, lv.w), map(u1, W, lv.w)], y: [map(v0, H, lv.h), map(v1, H, lv.h)] };
    }
    const bytes = levels.reduce((s, l) => s + l.w * l.h * 4, 0);
    return { kind, levels, taps, maxLevel, bytes, count: levels.length };
}

/** The max over each level's data, built from the data intervals (exact by construction, as the GPU's max is). */
function buildPyramid(m, depth, W) {
    // Row maxima per level via separable max over intervals: first along x (per depth row), then along y.
    return m.levels.map((lv) => {
        const rowMax = new Float32Array(lv.w * depth.H);
        for (let y = 0; y < depth.H; y++) {
            for (let i = 0; i < lv.w; i++) {
                const [lo, hi] = lv.dataX[i];
                let v = 0;
                for (let x = lo; x <= hi; x++) v = Math.max(v, depth.d[y * W + x]);
                rowMax[y * lv.w + i] = v;
            }
        }
        const out = new Float32Array(lv.w * lv.h);
        for (let j = 0; j < lv.h; j++) {
            const [lo, hi] = lv.dataY[j];
            for (let i = 0; i < lv.w; i++) {
                let v = 0;
                for (let y = lo; y <= hi; y++) v = Math.max(v, rowMax[y * lv.w + i]);
                out[j * lv.w + i] = v;
            }
        }
        return out;
    });
}

let seed = 12345;
const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);

for (const [W, H] of sizes) {
    const models = ['A', 'A1', 'B', 'C', 'C2'].map((k) => model(k, W, H));
    console.log(`\n=== ${W} x ${H} (WebGPU allows ${webgpuMax(W, H)} levels) ===`);
    for (const m of models) {
        console.log(`  ${m.kind.padEnd(2)}  levels ${String(m.count).padStart(2)}${m.count > webgpuMax(W, H) ? ' (REFUSED by WebGPU)' : ''}` +
            `  level 0 ${m.levels[0].w} x ${m.levels[0].h}  memory ${(m.bytes / 1048576).toFixed(1)} MiB`);
    }

    // Random walls with holes; spheres' footprints as squares in pixels; depth 0.75 sits between wall and sky.
    const scenes = W * H > 4e6 ? 4 : 12, perScene = 3000;
    const stats = Object.fromEntries(models.map((m) => [m.kind, { missTaps: 0, falseCull: 0, hiddenCulled: 0 }]));
    let visible = 0, hidden = 0, footprints = 0;
    for (let s = 0; s < scenes; s++) {
        const d = new Float32Array(W * H).fill(0.4 + 0.2 * rnd());
        for (let k = 0; k < 14; k++) {
            const x0 = Math.floor(rnd() * W), y0 = Math.floor(rnd() * H);
            const w = 6 + Math.floor(rnd() * 0.08 * W), h = 6 + Math.floor(rnd() * 0.08 * H);
            for (let y = y0; y < Math.min(H, y0 + h); y++) for (let x = x0; x < Math.min(W, x0 + w); x++) d[y * W + x] = 1.0;
        }
        const depth = { d, H };
        const pyramids = models.map((m) => buildPyramid(m, depth, W));
        for (let t = 0; t < perScene; t++) {
            const side = 2 + rnd() * 0.06 * W, cx = rnd() * W, cy = rnd() * H;
            const a = cx - side / 2, b = cx + side / 2, c = cy - side / 2, e = cy + side / 2;
            // Depth pixels the footprint touches (closed square), clamped to the screen.
            const px0 = Math.max(0, Math.floor(a)), px1 = Math.min(W - 1, Math.floor(b));
            const py0 = Math.max(0, Math.floor(c)), py1 = Math.min(H - 1, Math.floor(e));
            if (px0 > px1 || py0 > py1) continue;
            footprints++;
            let truth = 0;
            for (let y = py0; y <= py1; y++) for (let x = px0; x <= px1; x++) truth = Math.max(truth, d[y * W + x]);
            const near = 0.75, isVisible = near <= truth;
            if (isVisible) visible++; else hidden++;
            models.forEach((m, k) => {
                const tp = m.taps(a / W, b / W, c / H, e / H), lv = m.levels[tp.L], st = stats[m.kind];
                // Do the taps' data cover every touched pixel? (2 x 2 corners: the union per axis of two intervals.)
                const covers = (data, [t0, t1], lo, hi) => {
                    const [a0, a1] = data[t0], [b0, b1] = data[t1];
                    if (t1 > t0 + 1) return false;                           // a gap the corners never read
                    return Math.min(a0, b0) <= lo && Math.max(a1, b1) >= hi && (a1 + 1 >= b0 || t0 === t1);
                };
                if (!covers(lv.dataX, tp.x, px0, px1) || !covers(lv.dataY, tp.y, py0, py1)) st.missTaps++;
                const P = pyramids[k][tp.L];
                let occ = 0;
                for (const yy of new Set(tp.y)) for (const xx of new Set(tp.x)) occ = Math.max(occ, P[yy * lv.w + xx]);
                const culled = occ > 0 && near > occ;
                if (culled && isVisible) st.falseCull++;
                if (culled && !isVisible) st.hiddenCulled++;
            });
        }
    }
    console.log(`  ${footprints} footprints (2 px to ${Math.round(0.06 * W)} px): ${visible} truly visible, ${hidden} truly hidden`);
    for (const m of models) {
        const st = stats[m.kind];
        console.log(`  ${m.kind.padEnd(2)}  taps missing a touched pixel ${String(st.missTaps).padStart(6)} (${(100 * st.missTaps / footprints).toFixed(1)}%)` +
            `   visible culled ${String(st.falseCull).padStart(5)} (${(100 * st.falseCull / Math.max(visible, 1)).toFixed(2)}%)` +
            `   hidden culled ${(100 * st.hiddenCulled / Math.max(hidden, 1)).toFixed(1)}%`);
    }
}

// --- The footprint: centre ± r at the centre's depth (today) against the exact perspective bounds -----------------
// For a sphere at view-space (cx, cy, cz), camera looking down -z, the x extent of its projection is bounded by the two
// planes through the eye that contain the y axis and touch the sphere (Mara & McGuire 2013); the y extent likewise.
// Today's test offsets the centre by r along view x and y at the centre's depth, which is exact for an orthographic
// projection and too narrow under perspective by sec(theta) along each axis, theta the angle off-axis in that plane.
function exactHalfExtent(c, z, r) {          // c: x or y; z: distance in front (positive); in tan units
    const v = Math.sqrt(c * c + z * z - r * r);
    const lo = (v * c - r * z) / (v * z + r * c), hi = (v * c + r * z) / (v * z - r * c);
    return [lo, hi];
}
console.log('\n=== The footprint, 16:9 at a 60 degree vertical field of view ===');
console.log('  where on screen        x: today / exact   y: today / exact   (a sphere of angular radius 1 degree)');
const tanV = Math.tan(Math.PI / 6), tanH = tanV * 16 / 9;
for (const [name, sx, sy] of [['centre', 0, 0], ['right edge, middle', 0.97, 0], ['top edge, middle', 0, 0.97], ['top-right corner', 0.97, 0.97]]) {
    const z = 10, cx = sx * tanH * z, cy = sy * tanV * z, d = Math.hypot(cx, cy, z), r = d * Math.sin(Math.PI / 180);
    const [x0, x1] = exactHalfExtent(cx, z, r), [y0, y1] = exactHalfExtent(cy, z, r);
    const today = 2 * r / z;
    console.log(`  ${name.padEnd(22)} ${(today / (x1 - x0)).toFixed(3).padStart(8)}           ${(today / (y1 - y0)).toFixed(3).padStart(8)}`);
}

// --- The footprint against brute force (P4) ---------------------------------------------------------------------
// Random spheres in view space under random perspective projections, half with a jitter in P20 and P21, and under
// orthographic ones. Each sphere's surface is sampled at 4,096 points and projected; the design's bounds (§8's WGSL, in
// f64) must hold every point, and today's centre ± r is measured against the same points.
console.log('\n=== The footprint against brute force ===');
seed = 7;

function perspective(fovY, aspect, near, far, jx, jy) {
    const f = 1 / Math.tan(fovY / 2), m = new Float64Array(16);
    m[0] = f / aspect; m[5] = f; m[10] = far / (near - far); m[11] = -1; m[14] = (near * far) / (near - far);
    m[8] = jx; m[9] = jy;                  // column 2, rows 0 and 1: the off-centre (jitter) terms
    return m;
}
function ortho(l, r, b, t, near, far) {
    const m = new Float64Array(16);
    m[0] = 2 / (r - l); m[5] = 2 / (t - b); m[10] = 1 / (near - far); m[12] = -(r + l) / (r - l); m[13] = -(t + b) / (t - b);
    m[14] = near / (near - far); m[15] = 1;
    return m;
}
const ndcOf = (m, x, y, z) => {
    const cx = m[0] * x + m[4] * y + m[8] * z + m[12], cy = m[1] * x + m[5] * y + m[9] * z + m[13];
    const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    return [cx / cw, cy / cw];
};
// The design's bounds (§8's WGSL, in f64).
function bounds(m, c, r) {
    const zv = -c[2];
    if (m[11] === 0) {                       // orthographic
        const [nx, ny] = ndcOf(m, ...c), ex = r * Math.abs(m[0]), ey = r * Math.abs(m[5]);
        return [nx - ex, ny - ey, nx + ex, ny + ey];
    }
    const out = [];
    for (const [k, s, o] of [[0, m[0], m[8]], [1, m[5], m[9]]]) {
        const x = c[k], w = Math.sqrt(x * x + zv * zv - r * r);
        const a = s * (w * x - r * zv) / (w * zv + r * x), b = s * (w * x + r * zv) / (w * zv - r * x);
        out.push(Math.min(a, b) - o, Math.max(a, b) - o);
    }
    return [out[0], out[2], out[1], out[3]];
}
function today(m, c, r) {
    const [nx, ny] = ndcOf(m, ...c), [ex] = ndcOf(m, c[0] + r, c[1], c[2]), [, ey] = ndcOf(m, c[0], c[1] + r, c[2]);
    const rx = Math.abs(ex - nx), ry = Math.abs(ey - ny);
    return [nx - rx, ny - ry, nx + rx, ny + ry];
}

const N = 10000, K = 4096;
let worstOut = 0, worstLoose = 0, todayMisses = 0, todayWorst = 0, kinds = { persp: 0, ortho: 0 };
for (let i = 0; i < N; i++) {
    const persp = i % 4 !== 3;
    const fov = (20 + rnd() * 100) * Math.PI / 180, aspect = 0.5 + rnd() * 2.5;
    const jitter = i % 2 ? (rnd() * 2 - 1) / 512 : 0;           // ±1 px at 1024 px
    const m = persp ? perspective(fov, aspect, 0.1, 1000, jitter, -jitter) : ortho(-30, 30, -20, 20, 0.1, 1000);
    // A sphere in front of the near plane, anywhere in (or near) the view.
    const zv = 1 + rnd() * 60, r = 0.01 + rnd() * Math.min(5, zv - 0.2);
    const tanY = Math.tan(fov / 2), tanX = tanY * aspect;
    const c = persp ? [(rnd() * 2.4 - 1.2) * tanX * zv, (rnd() * 2.4 - 1.2) * tanY * zv, -zv] : [rnd() * 60 - 30, rnd() * 40 - 20, -zv];
    if (zv - r < 0.1) continue;
    kinds[persp ? 'persp' : 'ortho']++;
    // Brute force: K points over the sphere (a Fibonacci lattice), projected.
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let k = 0; k < K; k++) {
        const t = (k + 0.5) / K, phi = Math.acos(1 - 2 * t), th = Math.PI * (1 + Math.sqrt(5)) * k;
        const p = [c[0] + r * Math.sin(phi) * Math.cos(th), c[1] + r * Math.sin(phi) * Math.sin(th), c[2] + r * Math.cos(phi)];
        const [nx, ny] = ndcOf(m, ...p);
        x0 = Math.min(x0, nx); x1 = Math.max(x1, nx); y0 = Math.min(y0, ny); y1 = Math.max(y1, ny);
    }
    const size = Math.max(x1 - x0, y1 - y0);
    const [bx0, by0, bx1, by1] = bounds(m, c, r);
    const out = Math.max(bx0 - x0, by0 - y0, x1 - bx1, y1 - by1) / size;          // > 0: a point outside the bounds
    const loose = Math.max(x0 - bx0, y0 - by0, bx1 - x1, by1 - y1) / size;        // how far the bounds overshoot
    worstOut = Math.max(worstOut, out); worstLoose = Math.max(worstLoose, loose);
    const [tx0, ty0, tx1, ty1] = today(m, c, r);
    const tOut = Math.max(tx0 - x0, ty0 - y0, x1 - tx1, y1 - ty1) / size;
    if (tOut > 1e-6) todayMisses++;
    todayWorst = Math.max(todayWorst, tOut);
}
console.log(`spheres: ${kinds.persp} perspective (half with jitter), ${kinds.ortho} orthographic; ${K} surface points each`);
console.log(`design's bounds: worst point outside = ${worstOut.toExponential(2)} of the footprint; worst overshoot = ${worstLoose.toExponential(2)}`);
console.log(`today's centre ± r: ${todayMisses} spheres with points outside; worst = ${(100 * todayWorst).toFixed(1)} % of the footprint`);
