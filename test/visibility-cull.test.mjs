// Unit tests for the VisibilitySystem cull math + WGSL generation
// (docs/visibility-design.md §10). The cull math is pure logic — no GPU — so U1–U4 run in Node.
// The GPU integration tests (§10 T1–T7) require a browser/WebGPU harness and are not run here;
// instead the generated WGSL is validated structurally (delimiters, entry points, and the
// binding-usage invariant that `layout: 'auto'` relies on).
//   npm run build:lib && node test/visibility-cull.test.mjs
import { mat4 } from 'gl-matrix';
import { WgslReflect } from '../node_modules/wgsl_reflect/wgsl_reflect.module.js';
import { level0Span, buildPyramid, pyramidData, hizTaps, hizVerdict } from './fixtures/hiz-mirror.mjs';
import {
    extractFrustumPlanes, sphereInFrustum, worldSphereFromModel, coneIsBackfacing,
    hiZBaseSize, hiZLevelForFootprint, hiZMipCount, hiZMipSize, selectLod, projectedErrorPx,
    InstanceBuffer, INSTANCE_FLOATS, LOD_AUTO,
    buildHiZMipWGSL, buildInstanceCullWGSL, buildMeshletInstanceCullWGSL,
    buildMeshletCullWGSL, buildInstanceDrawWGSL, buildMeshletDrawWGSL,
    VisibilitySystem,
} from '../dist/visibility.js';
import { MegabufferBuilder, MeshletBuilder } from '../dist/geometry.js';

// WebGPU usage-flag enums are browser globals, absent in Node. The VisibilitySystem reads them
// at construction time (not import time), so polyfill them before any constructor runs.
globalThis.GPUBufferUsage ??= {
    MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16,
    VERTEX: 32, UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512,
};
globalThis.GPUTextureUsage ??= {
    COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16,
};

let failures = 0;

function check(name, fn) {
    try { fn(); console.log(`  ok    ${name}`); }
    catch (e) { failures++; console.log(`  FAIL  ${name}\n        ${e.message}`); }
}
function assert(cond, what) { if (!cond) throw new Error(what); }
function assertEq(actual, expected, what) {
    if (actual !== expected) throw new Error(`${what}: expected ${expected}, got ${actual}`);
}
function near(a, b, eps, what) {
    if (Math.abs(a - b) > eps) throw new Error(`${what}: expected ~${b}, got ${a}`);
}

// A known view-projection: eye at origin looking down -Z, 75° fov, aspect 1, near 0.1, far 1000.
// perspectiveZO — WebGPU's [0,1] clip z, matching core/Camera.ts.
function knownViewProj() {
    const view = mat4.create();
    mat4.lookAt(view, [0, 0, 0], [0, 0, -1], [0, 1, 0]);
    const proj = mat4.create();
    mat4.perspectiveZO(proj, 75 * Math.PI / 180, 1, 0.1, 1000);
    const vp = mat4.create();
    mat4.multiply(vp, proj, view);
    return vp;
}

// === U1: frustum plane extraction ==========================================
check('U1: extractFrustumPlanes yields 6 correct planes', () => {
    const p = extractFrustumPlanes(knownViewProj());
    assertEq(p.length, 24, '24 floats (6 planes)');
    // All normals unit length.
    for (let i = 0; i < 6; i++) {
        const l = Math.hypot(p[i * 4], p[i * 4 + 1], p[i * 4 + 2]);
        near(l, 1, 1e-6, `plane ${i} normal length`);
    }
    // Near plane (index 4): normal (0,0,-1), passes through z=-0.1.
    near(p[16], 0, 1e-5, 'N nx'); near(p[17], 0, 1e-5, 'N ny'); near(p[18], -1, 1e-5, 'N nz');
    near(p[16] * 0 + p[17] * 0 + p[18] * -0.1 + p[19], 0, 1e-4, 'N plane through z=-0.1');
    // Far plane (index 5): normal (0,0,+1).
    near(p[20], 0, 1e-4, 'F nx'); near(p[22], 1, 1e-4, 'F nz');
    // Left plane (index 0) normal points +X-ish and into the frustum (-Z): (+cos, 0, -sin).
    assert(p[0] > 0.7 && p[2] < 0, `L normal into frustum, got ${p[0]},${p[2]}`);
    // Right plane (index 1) is the mirror: (-cos, 0, -sin).
    assert(p[4] < -0.7 && p[6] < 0, `R normal into frustum, got ${p[4]},${p[6]}`);
});

// === U2: sphere vs frustum =================================================
check('U2: sphereInFrustum classification', () => {
    const p = extractFrustumPlanes(knownViewProj());
    assert(sphereInFrustum(p, 0, 0, -10, 1) === true, 'center sphere inside');
    assert(sphereInFrustum(p, 0, 0, 10, 1) === false, 'behind camera culled');
    assert(sphereInFrustum(p, 100, 0, -10, 1) === false, 'far right culled');
    assert(sphereInFrustum(p, 0, 0, -0.1, 1) === true, 'straddling near plane kept');
    // A sphere just outside the left plane by more than its radius is culled; by less, kept.
    // At z=-10 the left half-extent is tan(37.5°)*10 ≈ 7.67.
    assert(sphereInFrustum(p, -9.5, 0, -10, 1) === false, 'fully outside left culled');
    assert(sphereInFrustum(p, -7.5, 0, -10, 1) === true, 'straddling left plane kept');
});

// === U2b: worldSphereFromModel (conservative radius under scale) ===========
check('U2b: worldSphereFromModel transforms center and scales radius conservatively', () => {
    const m = mat4.create();
    mat4.translate(m, m, [10, 0, 0]);
    mat4.scale(m, m, [2, 3, 1]); // non-uniform: max scale 3
    const out = worldSphereFromModel(m, [0, 0, 0, 2]);
    near(out[0], 10, 1e-5, 'cx'); near(out[1], 0, 1e-5, 'cy'); near(out[2], 0, 1e-5, 'cz');
    near(out[3], 6, 1e-5, 'radius × max scale (3)');
});

// === U3: Hi-Z level selection ==============================================
check('U3: hiZLevelForFootprint picks ceil(log2(sizePx)), clamped', () => {
    assertEq(hiZLevelForFootprint(1, 10), 0, 'sizePx 1');
    assertEq(hiZLevelForFootprint(2, 10), 1, 'sizePx 2');
    assertEq(hiZLevelForFootprint(3, 10), 2, 'sizePx 3');
    assertEq(hiZLevelForFootprint(256, 16), 8, 'sizePx 256');
    assertEq(hiZLevelForFootprint(10000, 10), 10, 'clamped to maxLevel');
    assertEq(hiZLevelForFootprint(0, 10), 0, 'sizePx 0 → level 0');
});
// Re-pinned 2026-12-06 (docs/visibility-hiz-design.md H1): the pyramid over 1920 × 1080 is 1024 × 512 with 11 levels.
// It was 1920 × 1080 with 12, one level more than WebGPU allows for that size, so it was never allocated (F2).
check('U3b: hiZMipCount / hiZMipSize', () => {
    assertEq(hiZMipCount(1920, 1080), 11, '1920×1080 mip count (1024 × 512: log2 1024 + 1)');
    assertEq(hiZMipCount(8, 8), 4, '8×8 mip count');
    const [w1, h1] = hiZMipSize(1920, 1080, 1);
    assertEq(w1, 512, 'mip1 w'); assertEq(h1, 256, 'mip1 h');
    const [w4, h4] = hiZMipSize(1920, 1080, 4);
    assertEq(w4, 64, 'mip4 w'); assertEq(h4, 32, 'mip4 h');
});

// === HZ: the Hi-Z pyramid made conservative (docs/visibility-hiz-design.md §10, H1) ==========================
// HZ2, HZ3 and HZ3b run on the mirror (test/fixtures/hiz-mirror.mjs); visibility-gpu's V10 pins the GPU's pyramid to it,
// bit for bit. Each check also runs the broken version it guards against, and requires it to fail.
const isPow2 = (v) => Number.isInteger(v) && v >= 1 && (v & (v - 1)) === 0;
/** WebGPU's most levels for a texture of side `m`: halvings down to 1, plus one (the spec's maximum mipLevelCount). */
const webgpuLevels = (m) => { let n = 1; for (; m > 1; m = Math.floor(m / 2)) n++; return n; };

check('HZ1: every size gets power-of-two sides, at most 4 pixels a texel, and WebGPU\'s own level count (P1)', () => {
    for (const [W, H, pw, ph, n] of [[1920, 1080, 1024, 512, 11], [1366, 768, 1024, 512, 11], [1280, 720, 1024, 512, 11],
        [2560, 1440, 2048, 1024, 12], [3840, 2160, 2048, 1024, 12], [1000, 600, 512, 256, 10], [1080, 1920, 512, 1024, 11],
        [4096, 4096, 4096, 4096, 13], [8, 8, 8, 8, 4], [1, 1, 1, 1, 1]]) {
        const [bw, bh] = hiZBaseSize(W, H);
        assert(bw === pw && bh === ph && hiZMipCount(W, H) === n,
            `${W}×${H}: ${bw}×${bh} with ${hiZMipCount(W, H)} levels, want ${pw}×${ph} with ${n} (§6.2's table)`);
    }
    let sizes = 0;
    const bad = [];
    for (const side of [1, 2, 3, 600, 1080, 2160, 4095, 4096]) {
        for (let other = 1; other <= 4096; other++) {
            for (const [W, H] of [[other, side], [side, other]]) {
                sizes++;
                const [bw, bh] = hiZBaseSize(W, H), n = hiZMipCount(W, H);
                let halves = true;
                for (let L = 0; L < n; L++) {
                    const [w, h] = hiZMipSize(W, H, L);
                    if (w !== Math.max(1, bw / 2 ** L) || h !== Math.max(1, bh / 2 ** L)) halves = false;
                }
                const last = hiZMipSize(W, H, n - 1);
                if (!(isPow2(bw) && isPow2(bh) && bw <= W && bh <= H && W / bw < 4 && H / bh < 4 &&
                    n === webgpuLevels(Math.max(bw, bh)) && halves && last[0] === 1 && last[1] === 1)) {
                    bad.push(`${W}×${H}: ${bw}×${bh}, ${n} levels (WebGPU allows ${webgpuLevels(Math.max(bw, bh))})`);
                }
            }
        }
    }
    assert(bad.length === 0, `${bad.length} of ${sizes} sizes break P1, e.g. ${bad.slice(0, 4).join('; ')}`);
});

check('HZ2: every texel holds exactly the depth pixels its span meets, at every level (P2, §6.3)', () => {
    // A pixel x meets texel t's span [t/D, (t+1)/D) of a side of S pixels iff x·D < (t+1)·S and (x+1)·D > t·S: integers,
    // independent of the kernel's formula. `missing` breaks P2 (a visible object can be culled); `extra` would only cost
    // culling, and §6.3 claims there is none.
    const compare = (W, H, span) => {
        const data = pyramidData(W, H, span);
        let missing = 0, extra = 0;
        for (const [axis, S] of [[data.x, W], [data.y, H]]) {
            for (const level of axis) {
                const D = level.length;
                level.forEach(([lo, hi], t) => {
                    const from = Math.max(0, Math.min(lo, Math.floor((t * S) / D)) - 2);
                    const to = Math.min(S - 1, Math.max(hi, Math.ceil(((t + 1) * S) / D)) + 2);
                    for (let x = from; x <= to; x++) {
                        const meets = x * D < (t + 1) * S && (x + 1) * D > t * S, held = x >= lo && x <= hi;
                        if (meets && !held) missing++;
                        if (held && !meets) extra++;
                    }
                });
            }
        }
        return { missing, extra };
    };
    for (const [W, H] of [[1920, 1080], [1366, 768], [1280, 720], [1000, 600], [1080, 1920], [37, 23], [1, 1], [1, 4096]]) {
        const r = compare(W, H, level0Span);
        assert(r.missing === 0 && r.extra === 0, `${W}×${H}: ${r.missing} pixels missing from texels whose span they meet, ${r.extra} extra`);
    }
    // The inverted case (M2 in the mirror): hi rounded down drops the last pixel a texel only partly covers.
    const floorHi = (i, S, D) => [Math.floor((i * S) / D), Math.min(Math.floor(((i + 1) * S) / D), S) - 1];
    const m2 = compare(1920, 1080, floorHi);
    assert(m2.missing > 0, `with hi rounded down, P2 must break at 1920×1080, and nothing went missing: the check is vacuous`);
});

/** HS1's model of today's pyramid with only F1 and F2 fixed (A1): level 0 a 1:1 copy, sides floor-halved (F3 kept), the
 * level from the footprint in pixels across max(W, H), and each level's texels mapped with its own size. */
function todayFixedA1(W, H) {
    const count = webgpuLevels(Math.max(W, H)), side = (n, L) => Math.max(1, Math.floor(n / 2 ** L));
    return {
        build(depth) {
            const levels = [{ w: W, h: H, data: Float32Array.from(depth) }];
            for (let L = 1; L < count; L++) {
                const p = levels[L - 1], w = side(W, L), h = side(H, L), data = new Float32Array(w * h);
                for (let j = 0; j < h; j++) {
                    for (let i = 0; i < w; i++) {
                        const xa = Math.min(2 * i, p.w - 1), xb = Math.min(2 * i + 1, p.w - 1);
                        const ya = Math.min(2 * j, p.h - 1) * p.w, yb = Math.min(2 * j + 1, p.h - 1) * p.w;
                        data[j * w + i] = Math.max(p.data[ya + xa], p.data[ya + xb], p.data[yb + xa], p.data[yb + xb]);
                    }
                }
                levels.push({ w, h, data });
            }
            return levels;
        },
        taps(uvMin, uvMax) {
            const px = Math.max(uvMax[0] - uvMin[0], uvMax[1] - uvMin[1]) * Math.max(W, H);
            const level = Math.min(Math.max(Math.ceil(Math.log2(Math.max(px, 1))), 0), count - 1);
            const w = side(W, level), h = side(H, level);
            const texel = (uv) => [Math.min(Math.floor(uv[0] * w), w - 1), Math.min(Math.floor(uv[1] * h), h - 1)];
            return { level, t0: texel(uvMin), t1: texel(uvMax) };
        },
    };
}

/** The mirror of the H1 pyramid and test, as a model for {@link sweepHiZ}. */
function mirrorModel(W, H) {
    const base = hiZBaseSize(W, H), maxLevel = hiZMipCount(W, H) - 1;
    return { build: (depth) => buildPyramid(depth, W, H), taps: (uvMin, uvMax) => hizTaps(uvMin, uvMax, base, maxLevel), data: pyramidData(W, H) };
}

/**
 * HS1's sweep (docs/visibility-hiz-design.md, Results): 12 scenes of a wall at depth 0.4–0.6 with 14 holes (depth 1, the
 * sky) of 6 px to 8 % of the view, and 3,000 square footprints each, 2 px to 6 % of the width, of objects whose nearest
 * depth is 0.75. A footprint is clamped to the view and rounded to f32 as the shader's is; the pixels it touches are
 * counted exactly from those values. An object is possibly visible iff a touched pixel is at least as far as it.
 */
function sweepHiZ(W, H, model) {
    let seed = 12345;
    const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
    const clamp01 = (u) => Math.fround(Math.min(Math.max(u, 0), 1));
    const st = { footprints: 0, visible: 0, hidden: 0, missing: 0, visibleCulled: 0, hiddenCulled: 0 };
    const near = 0.75;
    for (let s = 0; s < 12; s++) {
        const d = new Float32Array(W * H).fill(0.4 + 0.2 * rnd());
        for (let k = 0; k < 14; k++) {
            const x0 = Math.floor(rnd() * W), y0 = Math.floor(rnd() * H);
            const w = 6 + Math.floor(rnd() * 0.08 * W), h = 6 + Math.floor(rnd() * 0.08 * H);
            for (let y = y0; y < Math.min(H, y0 + h); y++) d.fill(1, y * W + x0, y * W + Math.min(W, x0 + w));
        }
        const levels = model.build(d);
        for (let t = 0; t < 3000; t++) {
            const side = 2 + rnd() * 0.06 * W, cx = rnd() * W, cy = rnd() * H;
            const uvMin = [clamp01((cx - side / 2) / W), clamp01((cy - side / 2) / H)];
            const uvMax = [clamp01((cx + side / 2) / W), clamp01((cy + side / 2) / H)];
            const px = [Math.floor(uvMin[0] * W), Math.min(W - 1, Math.floor(uvMax[0] * W))];
            const py = [Math.floor(uvMin[1] * H), Math.min(H - 1, Math.floor(uvMax[1] * H))];
            let truth = 0;
            for (let y = py[0]; y <= py[1]; y++) for (let x = px[0]; x <= px[1]; x++) truth = Math.max(truth, d[y * W + x]);
            const visible = near <= truth;
            st.footprints++;
            if (visible) st.visible++; else st.hidden++;
            const tap = model.taps(uvMin, uvMax);
            if (model.data) {
                // The four corners read every texel of [t0, t1] when it spans at most two per axis; their data must hold
                // every touched pixel.
                const holds = (axis, t0, t1, [lo, hi]) => t1 - t0 <= 1 && axis[t0][0] <= lo && axis[t1][1] >= hi;
                if (!holds(model.data.x[tap.level], tap.t0[0], tap.t1[0], px) || !holds(model.data.y[tap.level], tap.t0[1], tap.t1[1], py)) st.missing++;
            }
            const { culled } = hizVerdict(levels, tap, near);
            if (culled && visible) st.visibleCulled++;
            if (culled && !visible) st.hiddenCulled++;
        }
    }
    return st;
}

check('HZ3: the mirror reads every touched pixel, culls no visible object and at least 80 % of hidden ones (§2\'s invariant)', () => {
    for (const [W, H] of [[1920, 1080], [1366, 768]]) {
        const r = sweepHiZ(W, H, mirrorModel(W, H)), share = r.hiddenCulled / r.hidden;
        assert(r.missing === 0 && r.visibleCulled === 0 && share >= 0.8,
            `${W}×${H}, ${r.footprints} footprints: ${r.missing} with a touched pixel unread, ${r.visibleCulled} of ` +
            `${r.visible} visible culled, ${(100 * share).toFixed(1)} % of ${r.hidden} hidden culled (want 0, 0, ≥ 80 %)`);
        // The inverted case: today's pyramid with only the level count and the 2·dst read fixed still culls visible objects.
        const a1 = sweepHiZ(W, H, todayFixedA1(W, H));
        assert(a1.visibleCulled > 0, `${W}×${H}: the A1 pyramid culled no visible object, so this sweep cannot see F3: it is vacuous`);
        console.log(`        ${W}×${H}: ${r.footprints} footprints; ${r.visible} visible, none culled; ` +
            `${(100 * share).toFixed(1)} % of ${r.hidden} hidden culled. A1: ${a1.visibleCulled} visible culled`);
    }
});

check('HZ3b: a footprint rounded across a texel edge is read one level up, so the pixel between is not missed (§8, step 4)', () => {
    // At 1920 × 1080, level 0 is 1024 × 512. u runs from (1 − 2⁻²⁴)/256 to 2/256: in level-2 texels, from just under 1 to
    // exactly 2. Its extent, 2⁻⁸·(1 + 2⁻²⁴), rounds in f32 to 2⁻⁸, which is 4 level-0 texels: level 2 is chosen, where it
    // touches texels 0, 1 and 2, and the corners would read only 0 and 2.
    const W = 1920, H = 1080, base = hiZBaseSize(W, H), maxLevel = hiZMipCount(W, H) - 1;
    const uvMin = [(1 - 2 ** -24) / 256, 0.5], uvMax = [2 / 256, 0.5];
    const without = hizTaps(uvMin, uvMax, base, maxLevel, { gapCheck: false });
    const checked = hizTaps(uvMin, uvMax, base, maxLevel);
    assert(without.level === 2 && without.t0[0] === 0 && without.t1[0] === 2,
        `without the check: level ${without.level}, texels ${without.t0[0]}…${without.t1[0]} (want level 2, texels 0…2)`);
    assert(checked.level === 3 && checked.t0[0] === 0 && checked.t1[0] === 1,
        `with it: level ${checked.level}, texels ${checked.t0[0]}…${checked.t1[0]} (want level 3, texels 0…1)`);
    // Level 2's texel 1 alone holds pixels 8–14 (texel 0 holds 0–7, texel 2 holds 15–22), and the footprint touches 7–15.
    // A hole there makes the object visible: kept with the check, culled without it.
    const depth = new Float32Array(W * H).fill(0.5);
    for (let y = 0; y < H; y++) depth.fill(1, y * W + 8, y * W + 15);
    const levels = buildPyramid(depth, W, H);
    const kept = hizVerdict(levels, checked, 0.75), lost = hizVerdict(levels, without, 0.75);
    assert(!kept.culled && lost.culled, `with the check culled=${kept.culled} (occ ${kept.occ}); without it culled=${lost.culled} (occ ${lost.occ})`);
});

check('HZ5: hiZLevelForFootprint is ⌈log2 e⌉ exactly, at and around every power of two', () => {
    for (const [e, want] of [[0, 0], [1, 0], [2, 1], [3, 2]]) assertEq(hiZLevelForFootprint(e, 20), want, `e = ${e}`);
    for (let k = 0; k <= 12; k++) {
        const p = 2 ** k;
        assertEq(hiZLevelForFootprint(p, 20), k, `e = 2^${k}`);
        assertEq(hiZLevelForFootprint(p + 2 ** -20, 20), k + 1, `e = 2^${k} + 2^-20`);
        assertEq(hiZLevelForFootprint(p - 2 ** -20, 20), k, `e = 2^${k} − 2^-20`);
        // The next double above 2^k: a float ⌈log2⌉ gives k from k = 4 on, since log2 rounds back to the integer.
        assertEq(hiZLevelForFootprint(p * (1 + Number.EPSILON), 20), k + 1, `e = the next double above 2^${k}`);
    }
    assertEq(hiZLevelForFootprint(5000, 12), 12, 'clamped to maxLevel');
});

// === U4: cone sign (real cone from MeshletBuilder) =========================
check('U4: coneIsBackfacing culls the back face, keeps the front (sign is load-bearing)', () => {
    // Build a +Z-facing quad as a meshlet and read its computed cone.
    const STRIDE = 8;
    const verts = new Float32Array([
        -0.5, -0.5, 0.5, 0, 0, 1, 0, 0,
        0.5, -0.5, 0.5, 0, 0, 1, 0, 0,
        0.5, 0.5, 0.5, 0, 0, 1, 0, 0,
        -0.5, 0.5, 0.5, 0, 0, 1, 0, 0,
    ]);
    const mega = new MegabufferBuilder(STRIDE);
    const builder = new MeshletBuilder(mega, { positionOffsetFloats: 0 });
    builder.addMesh('face', { vertices: verts, indices: [0, 1, 2, 0, 2, 3] });
    const pack = builder.build();
    const f = new Float32Array(pack.meshlets);
    const axis = [f[8], f[9], f[10]];           // coneAxis.xyz ≈ +Z
    const cutoff = f[11];                        // flat cluster → 0
    const apex = [f[4], f[5], f[6]];            // coneApex = sphere center (0,0,0.5)
    near(axis[2], 1, 1e-4, 'cone axis +Z');
    near(cutoff, 0, 1e-4, 'flat cluster cutoff 0');

    // Camera in FRONT of the +Z face (eye at +Z): the face is visible → NOT backfacing.
    assert(coneIsBackfacing(axis, cutoff, apex, [0, 0, 5]) === false, 'front camera keeps the face');
    // Camera BEHIND (eye at -Z, looking at the face's back): every triangle faces away → culled.
    assert(coneIsBackfacing(axis, cutoff, apex, [0, 0, -5]) === true, 'back camera culls the face');
    // The 2.0 sentinel never culls, regardless of viewpoint.
    assert(coneIsBackfacing(axis, 2.0, apex, [0, 0, -5]) === false, 'sentinel cutoff 2.0 never culls');
});

// === LOD selection (§8) ====================================================
check('LOD: selectLod coarsens while under the error budget', () => {
    const errors = [0.0, 0.1, 0.4];
    const fov = 75 * Math.PI / 180, screenH = 1080;
    // Near: even LOD2 error is over budget → LOD0.
    assertEq(selectLod(errors, 5, screenH, fov, 1.0), 0, 'near → LOD0');
    // Far enough that all pass → coarsest (LOD2).
    assertEq(selectLod(errors, 10000, screenH, fov, 1.0), 2, 'very far → LOD2');
    // Single-LOD mesh never LODs.
    assertEq(selectLod([0.0], 10000, screenH, fov, 1.0), 0, 'single LOD → 0');
    // projectedErrorPx monotonic in error and inverse in distance.
    assert(projectedErrorPx(0.4, 100, screenH, fov) > projectedErrorPx(0.1, 100, screenH, fov), 'error monotonic');
    assert(projectedErrorPx(0.1, 10, screenH, fov) > projectedErrorPx(0.1, 100, screenH, fov), 'distance inverse');
});

// === InstanceBuffer packing (§4.1) =========================================
check('InstanceBuffer: 24-float layout, integer fields as raw bits', () => {
    const buf = new InstanceBuffer(4);
    const model = mat4.create();
    mat4.translate(model, model, [1, 2, 3]);
    buf.write(0, model, [5, 6, 7, 2.5], 3, LOD_AUTO, 1);
    assertEq(buf.count, 1, 'count');
    const d = buf.data;
    near(d[12], 1, 1e-5, 'model tx'); near(d[13], 2, 1e-5, 'model ty'); near(d[14], 3, 1e-5, 'model tz');
    near(d[16], 5, 1e-5, 'bounds x'); near(d[19], 2.5, 1e-5, 'bounds r');
    const u32 = new Uint32Array(d.buffer);
    assertEq(u32[20], 3, 'meshIndex as u32 bits');
    assertEq(u32[21], LOD_AUTO, 'lodOverride as u32 bits');
    assertEq(u32[22], 1, 'flags as u32 bits');
    assertEq(INSTANCE_FLOATS, 24, 'INSTANCE_FLOATS');
    // Second instance lands at offset 24.
    buf.write(1, mat4.create(), [0, 0, 0, 1], 0);
    assertEq(buf.count, 2, 'count after second write');
    assertEq(new Uint32Array(d.buffer)[24 + 20], 0, 'second instance meshIndex at offset 24+20');
    // Out of range throws.
    let threw = false;
    try { buf.write(4, mat4.create(), [0, 0, 0, 1], 0); } catch (e) { threw = true; }
    assert(threw, 'out-of-range write throws');
});

// === VisibilitySystem constructor validation (mock engine, no GPU) =========
check('VisibilitySystem: constructor + setInstances validation', () => {
    const mockDevice = {
        createBuffer: () => ({ destroy() {}, getMappedRange: () => new ArrayBuffer(256), unmap() {} }),
        createTexture: () => ({ destroy() {}, createView: () => ({}) }),
        queue: { writeBuffer() {} },
    };
    const mockEngine = { device: mockDevice, width: 1920, height: 1080, ctx: { cameraUniformBuffer: {} } };

    const vis = new VisibilitySystem(mockEngine, { maxInstances: 100 });
    assert(vis !== undefined, 'constructs with maxInstances');

    let threw = false;
    try { new VisibilitySystem(mockEngine, { maxInstances: 0 }); } catch (e) { threw = true; }
    assert(threw, 'maxInstances 0 throws');

    threw = false;
    try { new VisibilitySystem(mockEngine, { maxInstances: 10, mode: 'two-phase' }); } catch (e) {
        threw = /two-phase/.test(e.message);
    }
    assert(threw, 'two-phase throws a named reserved error');

    threw = false;
    try { vis.setInstances(new Float32Array(101 * 24), 101); } catch (e) { threw = /exceeding maxInstances/.test(e.message); }
    assert(threw, 'setInstances overflow throws');

    threw = false;
    try { vis.getComputeStages(); } catch (e) { threw = /before any draw batch/.test(e.message); }
    assert(threw, 'getComputeStages before any batch throws');
});

// === WGSL structural validation ============================================

function checkBalanced(code, label) {
    const pairs = { '{': '}', '(': ')', '[': ']' };
    const stack = [];
    // Strip line comments so `// {` doesn't unbalance the count.
    for (const ch of code.replace(/\/\/[^\n]*/g, '')) {
        if (pairs[ch]) stack.push(pairs[ch]);
        else if (ch === '}' || ch === ')' || ch === ']') {
            if (stack.pop() !== ch) throw new Error(`${label}: unbalanced '${ch}'`);
        }
    }
    if (stack.length !== 0) throw new Error(`${label}: ${stack.length} unclosed delimiter(s)`);
}

function checkBindingsUsed(code, label) {
    // Every declared @binding variable must be referenced again (layout:'auto' prunes unused
    // bindings, and the engine throws when it then supplies an entry for the pruned binding).
    const declRe = /@binding\(\d+\)\s+var(?:<[^>]*>)?\s+(\w+)\s*:/g;
    let m;
    while ((m = declRe.exec(code)) !== null) {
        const name = m[1];
        const uses = code.match(new RegExp('\\b' + name + '\\b', 'g')) || [];
        if (uses.length < 2) throw new Error(`${label}: binding var '${name}' declared but never used`);
    }
}

function validateWGSL(label, code, entries) {
    checkBalanced(code, label);
    for (const e of entries) {
        if (!new RegExp('fn\\s+' + e + '\\b').test(code)) throw new Error(`${label}: missing entry '${e}'`);
    }
    checkBindingsUsed(code, label);
    console.log(`  ok    WGSL ${label}`);
}

check('WGSL: all generated modules are structurally valid', () => {
    validateWGSL('HiZ mip0 (from depth)', buildHiZMipWGSL(true), ['cs_main']);
    validateWGSL('HiZ mipL (from mip)', buildHiZMipWGSL(false), ['cs_main']);
    validateWGSL('instance cull (no occ)', buildInstanceCullWGSL({ occlusion: false }), ['cs_main']);
    validateWGSL('instance cull (occ)', buildInstanceCullWGSL({ occlusion: true }), ['cs_main']);
    validateWGSL('meshlet instance cull (no occ)', buildMeshletInstanceCullWGSL({ occlusion: false }), ['cs_main']);
    validateWGSL('meshlet instance cull (occ)', buildMeshletInstanceCullWGSL({ occlusion: true }), ['cs_main']);
    validateWGSL('meshlet cull (no occ)', buildMeshletCullWGSL({ occlusion: false }), ['cs_main']);
    validateWGSL('meshlet cull (occ)', buildMeshletCullWGSL({ occlusion: true }), ['cs_main']);
    validateWGSL('meshlet cull (no cone)', buildMeshletCullWGSL({ cone: false }), ['cs_main']);
    validateWGSL('instance draw', buildInstanceDrawWGSL(), ['vs_main', 'fs_main']);
    validateWGSL('meshlet draw', buildMeshletDrawWGSL({ strideFloats: 8 }), ['vs_main', 'fs_main']);
});

check('HZ6: the pyramid\'s two kernels and the three occlusion culls parse, with their bindings unchanged', () => {
    const at = (code, name) => {
        const r = new WgslReflect(code), v = [...r.textures, ...r.storage, ...r.uniforms].find(b => b.name === name);
        return v ? `@group(${v.group}) @binding(${v.binding})` : 'absent';
    };
    for (const [label, code, name, want] of [
        ['level 0', buildHiZMipWGSL(true), 'srcDepth', '@group(0) @binding(0)'],
        ['level 0', buildHiZMipWGSL(true), 'dstMip', '@group(0) @binding(1)'],
        ['levels ≥ 1', buildHiZMipWGSL(false), 'srcMip', '@group(0) @binding(0)'],
        ['levels ≥ 1', buildHiZMipWGSL(false), 'dstMip', '@group(0) @binding(1)'],
        ['instance cull', buildInstanceCullWGSL({ occlusion: true }), 'hiz', '@group(0) @binding(5)'],
        ['meshlet cull', buildMeshletCullWGSL({ occlusion: true }), 'hiz', '@group(0) @binding(8)'],
        ['meshlet instance cull', buildMeshletInstanceCullWGSL({ occlusion: true }), 'hiz', '@group(0) @binding(7)'],
    ]) assertEq(at(code, name), want, `${label}: ${name}`);
    for (const code of [buildInstanceCullWGSL({ occlusion: true }), buildMeshletCullWGSL({ occlusion: true }), buildMeshletInstanceCullWGSL({ occlusion: true })]) {
        assert(/occludedByHiZ\(ws\.xyz, ws\.w, camera, params\.hizMaxLevel, hiz, params\.hizRect\)/.test(code),
            'each cull calls occludedByHiZ without screenSize, which no longer chooses the level');
    }
});

console.log(failures === 0 ? '\nAll visibility cull tests passed.' : `\n${failures} test(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
