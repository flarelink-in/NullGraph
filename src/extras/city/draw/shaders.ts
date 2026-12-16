// null-graph/city/draw's WGSL (docs/city-district-design.md §6.11, G3): the cull, the scan and the scatter (three
// compute stages over pages of 256 rows, for the camera and up to four cascades at once), the boxes' vertex stage (one unit cube from
// the vertex index, as CS0's), the colour stage around the game's cityFacade, and the casters' depth-only stage.
// Comments that matter to a reader are here, outside the WGSL, which ships as it is written.

import { CAMERA_WGSL } from '../../../core/cameraLayout';

/** A row, 32 bytes (pack.ts writes it): scalars only, so no member is moved by a vec3's alignment. */
const ROW_WGSL = 'struct Row { x: f32, y: f32, z: f32, h: f32, hu: f32, hv: f32, axis: u32, tag: u32 };';
/** A page's entry, 32 bytes: the slot sits in the 4 bytes after `lo`, as WGSL places a scalar after a vec3. */
const PAGE_WGSL = 'struct Page { lo: vec3f, slot: u32, hi: vec3f, live: u32 };';

/**
 * The draw's uniform: `storey`; the views the cull runs (1, or 1 + the cascades); the high water mark of pages; a
 * spare word; then each column slot's offset from the camera's cell (x, y, z) and 1 when it is shown this frame.
 */
export const uniformWGSL = (columns: number) =>
    `struct CityU { storey: f32, views: u32, pages: u32, spare: u32, cols: array<vec4f, ${columns}> };`;

/** Bytes of CityU for `columns` slots. */
export const uniformBytes = (columns: number) => 16 + 16 * columns;

/**
 * The cull (stage 1): one workgroup a page. Lanes 0–29 make the views' planes and lanes 0–4 test the page's box, then
 * every live row is tested against each view that sees its page. A view's survivors in the page are eight words of bits
 * and a count, written for every page below the high water mark, so the scan and the scatter read no stale word.
 * - The planes: a view's viewProj rows r0…r3 (Gribb–Hartmann) for WebGPU's 0 ≤ z ≤ w: r3 ± r0, r3 ± r1, r2, r3 − r2,
 *   unnormalized. A box is out of a view when it lies wholly behind one of them.
 * - The page's box is offset by its column and padded by 2^−20 of its middle's size (its own δ, from pack.ts, does
 *   not know the column's offset); a row's radius along a plane is hu·|P·d| + hv·|P·e| + (h/2)·|P_y|, padded by δ.
 * - `cull` false keeps every live row of a shown column, in every view.
 * Bindings (group 0): 0–4 the views' cameras (the main camera stands in for a cascade not cast), 5 rows, 6 pages,
 * 7 the uniform, 8 bits, 9 counts.
 */
export function cullWGSL(columns: number, maxPages: number, cull: boolean): string {
    return `${CAMERA_WGSL}
${ROW_WGSL}
${PAGE_WGSL}
${uniformWGSL(columns)}
@group(0) @binding(0) var<uniform> cam0: Camera;
@group(0) @binding(1) var<uniform> cam1: Camera;
@group(0) @binding(2) var<uniform> cam2: Camera;
@group(0) @binding(3) var<uniform> cam3: Camera;
@group(0) @binding(4) var<uniform> cam4: Camera;
@group(0) @binding(5) var<storage, read> rows: array<Row>;
@group(0) @binding(6) var<storage, read> pages: array<Page>;
@group(0) @binding(7) var<uniform> U: CityU;
@group(0) @binding(8) var<storage, read_write> bits: array<u32>;
@group(0) @binding(9) var<storage, read_write> counts: array<u32>;

const PAGES = ${maxPages}u;
const CULL = ${cull};
var<workgroup> wbits: array<atomic<u32>, 40>;
var<workgroup> planes: array<vec4f, 30>;
var<workgroup> seen: array<u32, 5>;

fn viewProj(v: u32) -> mat4x4f {
    switch v {
        case 0u: { return cam0.viewProj; }
        case 1u: { return cam1.viewProj; }
        case 2u: { return cam2.viewProj; }
        case 3u: { return cam3.viewProj; }
        default: { return cam4.viewProj; }
    }
}

fn plane(m: mat4x4f, k: u32) -> vec4f {
    let r0 = vec4f(m[0][0], m[1][0], m[2][0], m[3][0]);
    let r1 = vec4f(m[0][1], m[1][1], m[2][1], m[3][1]);
    let r2 = vec4f(m[0][2], m[1][2], m[2][2], m[3][2]);
    let r3 = vec4f(m[0][3], m[1][3], m[2][3], m[3][3]);
    switch k {
        case 0u: { return r3 + r0; }
        case 1u: { return r3 - r0; }
        case 2u: { return r3 + r1; }
        case 3u: { return r3 - r1; }
        case 4u: { return r2; }
        default: { return r3 - r2; }
    }
}

@compute @workgroup_size(256, 1, 1)
fn cs_main(@builtin(local_invocation_index) lane: u32, @builtin(workgroup_id) wg: vec3u) {
    let page = wg.x;
    let views = min(U.views, 5u);
    if (lane < 40u) { atomicStore(&wbits[lane], 0u); }
    if (lane < views * 6u) { planes[lane] = plane(viewProj(lane / 6u), lane % 6u); }
    let pg = pages[page];
    let col = U.cols[min(pg.slot, ${columns - 1}u)];
    let shown = page < U.pages && pg.live > 0u && col.w > 0.0;
    workgroupBarrier();
    if (lane < 5u) {
        var s = 0u;
        if (shown && lane < views) {
            s = 1u;
            if (CULL) {
                let c = (pg.lo + pg.hi) * 0.5 + col.xyz;
                let e = (pg.hi - pg.lo) * 0.5 + vec3f((abs(c.x) + abs(c.y) + abs(c.z)) * ${2 ** -20});
                for (var k = 0u; k < 6u; k++) {
                    let P = planes[lane * 6u + k];
                    if (dot(P.xyz, c) + P.w < -dot(e, abs(P.xyz))) { s = 0u; }
                }
            }
        }
        seen[lane] = s;
    }
    workgroupBarrier();
    let anyView = seen[0] | seen[1] | seen[2] | seen[3] | seen[4];
    if (anyView != 0u && lane < pg.live) {
        let r = rows[page * 256u + lane];
        let d = unpack2x16snorm(r.axis);
        let c = vec3f(r.x + col.x, r.y + col.y + r.h * 0.5, r.z + col.z);
        let delta = ${2 ** -6} + (abs(c.x) + abs(c.y) + abs(c.z) + r.hu + r.hv + r.h) * ${2 ** -20};
        for (var v = 0u; v < views; v++) {
            if (seen[v] == 0u) { continue; }
            var keep = true;
            if (CULL) {
                for (var k = 0u; k < 6u; k++) {
                    let P = planes[v * 6u + k];
                    let rad = r.hu * abs(P.x * d.x + P.z * d.y) + r.hv * abs(P.z * d.x - P.x * d.y) + r.h * 0.5 * abs(P.y)
                        + delta * (abs(P.x) + abs(P.y) + abs(P.z));
                    if (dot(P.xyz, c) + P.w < -rad) { keep = false; break; }
                }
            }
            if (keep) { atomicOr(&wbits[v * 8u + lane / 32u], 1u << (lane % 32u)); }
        }
    }
    workgroupBarrier();
    if (lane < views * 8u) { bits[((lane / 8u) * PAGES + page) * 8u + lane % 8u] = atomicLoad(&wbits[lane]); }
    if (lane < views) {
        var n = 0u;
        for (var k = 0u; k < 8u; k++) { n += countOneBits(atomicLoad(&wbits[lane * 8u + k])); }
        counts[lane * PAGES + page] = n;
    }
}
`;
}

/**
 * The scan (stage 2, Q20): one workgroup for each view. Each of its 256 lanes takes a run of the pages below the high
 * water mark, sums their counts, and the lanes' sums are scanned in workgroup memory; each lane then rewrites its run's
 * counts, in place, as offsets: the survivors of the view's pages before each. Lane 255 writes the view's total into
 * its indirect arguments (0 with no page). Its work grows with the pages alone.
 * Bindings (group 0): 0 the uniform, 1 counts (offsets after it), 2 the arguments.
 */
export function scanWGSL(columns: number, maxPages: number): string {
    return `${uniformWGSL(columns)}
@group(0) @binding(0) var<uniform> U: CityU;
@group(0) @binding(1) var<storage, read_write> counts: array<u32>;
@group(0) @binding(2) var<storage, read_write> args: array<u32>;

const PAGES = ${maxPages}u;
var<workgroup> sums: array<u32, 256>;

@compute @workgroup_size(256, 1, 1)
fn cs_main(@builtin(local_invocation_index) lane: u32, @builtin(workgroup_id) wg: vec3u) {
    let v = min(wg.x, 4u);
    let n = min(U.pages, PAGES);
    let per = (n + 255u) / 256u;
    let first = min(lane * per, n);
    let last = min(first + per, n);
    var own = 0u;
    for (var p = first; p < last; p++) { own += counts[v * PAGES + p]; }
    sums[lane] = own;
    workgroupBarrier();
    for (var w = 1u; w < 256u; w = w << 1u) {
        var add = 0u;
        if (lane >= w) { add = sums[lane - w]; }
        workgroupBarrier();
        sums[lane] += add;
        workgroupBarrier();
    }
    var at = sums[lane] - own;
    for (var p = first; p < last; p++) {
        let c = counts[v * PAGES + p];
        counts[v * PAGES + p] = at;
        at += c;
    }
    if (lane == 255u) { args[v * 5u + 1u] = sums[255]; }
}
`;
}

/**
 * The scatter (stage 3): one workgroup for each page and view. Each survivor writes its row's index at its page's
 * offset (the scan's) plus its rank among the page's survivors, so a view's list is in row order. Lists 1–4 are the
 * cascades'; one not cast is a small buffer of its own that nothing writes.
 * Bindings (group 0): 0 the uniform, 1 bits, 2 the offsets, 3–7 the views' lists.
 */
export function scatterWGSL(columns: number, maxPages: number): string {
    return `${uniformWGSL(columns)}
@group(0) @binding(0) var<uniform> U: CityU;
@group(0) @binding(1) var<storage, read> bits: array<u32>;
@group(0) @binding(2) var<storage, read> offsets: array<u32>;
@group(0) @binding(3) var<storage, read_write> list0: array<u32>;
@group(0) @binding(4) var<storage, read_write> list1: array<u32>;
@group(0) @binding(5) var<storage, read_write> list2: array<u32>;
@group(0) @binding(6) var<storage, read_write> list3: array<u32>;
@group(0) @binding(7) var<storage, read_write> list4: array<u32>;

const PAGES = ${maxPages}u;

fn put(v: u32, at: u32, row: u32) {
    switch v {
        case 0u: { list0[at] = row; }
        case 1u: { list1[at] = row; }
        case 2u: { list2[at] = row; }
        case 3u: { list3[at] = row; }
        default: { list4[at] = row; }
    }
}

@compute @workgroup_size(256, 1, 1)
fn cs_main(@builtin(local_invocation_index) lane: u32, @builtin(workgroup_id) wg: vec3u) {
    let page = wg.x;
    let v = min(wg.y, 4u);
    if (page >= U.pages) { return; }
    let base = (v * PAGES + page) * 8u;
    let word = bits[base + lane / 32u];
    let bit = lane % 32u;
    if (((word >> bit) & 1u) == 0u) { return; }
    var rank = countOneBits(word & ((1u << bit) - 1u));
    for (var k = 0u; k < lane / 32u; k++) { rank += countOneBits(bits[base + k]); }
    put(v, offsets[v * PAGES + page] + rank, page * 256u + lane);
}
`;
}

/**
 * The boxes' bindings and vertex function, shared by the colour and caster stages. `boxVertex(i, vi)` places corner
 * `vi` (0–35) of row `i`: face vi / 6 (0 +u, 1 up, 2 +v, 3 −u, 4 down, 5 −v), counter-clockwise from outside, as
 * CS0's corner(); the box's frame (u, up, v) has u × up = v, as the world's x × y = z. A row past its page's live count
 * is put outside the clip volume (z = 2w), so a list left stale by a frame without the stages draws nothing of it.
 */
function boxesWGSL(columns: number): string {
    return `${CAMERA_WGSL}
${ROW_WGSL}
${PAGE_WGSL}
${uniformWGSL(columns)}
@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var<storage, read> rows: array<Row>;
@group(0) @binding(2) var<storage, read> pages: array<Page>;
@group(0) @binding(3) var<storage, read> list: array<u32>;
@group(1) @binding(0) var<uniform> U: CityU;

struct BoxVertex { live: bool, p: vec3f, local: vec3f, half: vec3f, n: vec3f, info: vec4u };

fn boxVertex(i: u32, vi: u32) -> BoxVertex {
    var o: BoxVertex;
    let pg = pages[i / 256u];
    o.live = (i % 256u) < pg.live;
    if (!o.live) { return o; }
    let r = rows[i];
    let col = U.cols[min(pg.slot, ${columns - 1}u)];
    let d = unpack2x16snorm(r.axis);
    let face = vi / 6u;
    var ab = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0));
    let axis = face % 3u;
    var e = vec3f(0.0, 0.0, 1.0);
    if (axis == 0u) { e = vec3f(1.0, 0.0, 0.0); } else if (axis == 1u) { e = vec3f(0.0, 1.0, 0.0); }
    var s = e.zxy;
    var t = e.yzx;
    var n = e;
    if (face >= 3u) { n = -e; s = e.yzx; t = e.zxy; }
    let q = n + s * ab[vi % 6u].x + t * ab[vi % 6u].y;
    let su = q.x * r.hu;
    let up = (q.y * 0.5 + 0.5) * r.h;
    let sv = q.z * r.hv;
    let du = vec3f(d.x, 0.0, d.y);
    let dv = vec3f(-d.y, 0.0, d.x);
    o.p = vec3f(r.x + col.x, r.y + col.y, r.z + col.z) + du * su + vec3f(0.0, up, 0.0) + dv * sv;
    o.local = vec3f(su, up, sv);
    o.half = vec3f(r.hu, r.h * 0.5, r.hv);
    o.n = du * n.x + vec3f(0.0, n.y, 0.0) + dv * n.z;
    o.info = vec4u(face, r.tag & 255u, (r.tag >> 8u) & 255u, r.tag >> 16u);
    return o;
}
`;
}

/** What the game's facade is given: one struct, so that a later release can add a member without breaking it. */
export const FACADE_IN_WGSL = `struct CityFacadeIn {
    p: vec3f,
    n: vec3f,
    local: vec3f,
    half: vec3f,
    face: u32,
    style: u32,
    part: u32,
    seed: u32,
    storey: f32,
};
fn cityHash(a: u32, b: u32, c: u32) -> f32 {
    var h = a * 747796405u + b * 2891336453u + c * 277803737u;
    h = (h ^ (h >> 16u)) * 2246822519u;
    h = h ^ (h >> 13u);
    return f32(h & 0xffffffu) / 16777216.0;
}`;

/**
 * The default facade (Q18): walls by style and seed; windows in bays about 3 m wide, fitted to each wall, and in floors
 * a storey apart from the box's base, as dark glass tinted by the sky; grey roofs; lit by a fixed sun and the shadows.
 */
export const DEFAULT_FACADE = `
fn cityFacade(f: CityFacadeIn) -> vec3f {
    var walls = array<vec3f, 4>(vec3f(0.62, 0.60, 0.56), vec3f(0.56, 0.38, 0.30), vec3f(0.44, 0.48, 0.52), vec3f(0.74, 0.70, 0.62));
    let tone = 0.9 + 0.2 * cityHash(f.seed, f.style, 7u);
    var c = walls[f.style % 4u] * tone;
    if (f.face == 1u || f.face == 4u) {
        c = vec3f(0.36, 0.36, 0.38) * tone;
    } else {
        let alongV = f.face == 0u || f.face == 3u;
        let across = select(f.local.x + f.half.x, f.local.z + f.half.z, alongV);
        let width = select(2.0 * f.half.x, 2.0 * f.half.z, alongV);
        let bays = max(1.0, round(width / 3.0));
        let fs = fract(across / max(width, 1e-3) * bays);
        let fy = fract(f.local.y / f.storey);
        if (fs > 0.18 && fs < 0.82 && fy > 0.3 && fy < 0.85) {
            c = mix(c, mix(vec3f(0.10, 0.12, 0.15), vec3f(0.26, 0.32, 0.42), 0.5 + 0.5 * f.n.y), 0.85);
        }
    }
    let lit = max(dot(f.n, normalize(vec3f(0.4, 0.8, 0.3))), 0.0);
    return c * (0.35 + 0.65 * lit * cityShadow(f.p));
}`;

/** The signature a facade must define. */
export const FACADE_SIGNATURE = /fn\s+cityFacade\s*\(\s*\w+\s*:\s*CityFacadeIn\s*\)\s*->\s*vec3f/;

/**
 * The colour stage: the boxes' vertex stage, the receiver (or a cityShadow of 1), the game's bindings and facade.
 * `position` writes each pixel's position relative to the camera's cell and its row plus 1 (0 where no box is drawn)
 * to an rgba32float target, for the GPU suite's checks. `receiver` is the shadow chunks, bound at group 1 from 3.
 */
export function colorWGSL(columns: number, facade: string, receiver: string, bindings: string, keep: string, position: boolean): string {
    return `${boxesWGSL(columns)}
${FACADE_IN_WGSL}
${receiver || 'fn cityShadow(p: vec3f) -> f32 { return 1.0; }'}
${bindings ? `${bindings}\n` : ''}${facade}

struct Out {
    @builtin(position) clip: vec4f,
    @location(0) p: vec3f,
    @location(1) local: vec3f,
    @location(2) @interpolate(flat) half: vec3f,
    @location(3) @interpolate(flat) n: vec3f,
    @location(4) @interpolate(flat) info: vec4u,
    @location(5) @interpolate(flat) row: u32,
};

@vertex fn vs_main(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> Out {
    var o: Out;
    let i = list[ii];
    let b = boxVertex(i, vi);
    if (!b.live) { o.clip = vec4f(0.0, 0.0, 2.0, 1.0); return o; }
    o.clip = camera.viewProj * vec4f(b.p, 1.0);
    o.p = b.p;
    o.local = b.local;
    o.half = b.half;
    o.n = b.n;
    o.info = b.info;
    o.row = i;
    return o;
}

@fragment fn fs_main(i: Out) -> @location(0) vec4f {
    ${receiver ? 'if (false) { _ = cityShadow(i.p); }\n    ' : ''}${keep ? `${keep}\n    ` : ''}${position ? 'return vec4f(i.p, f32(i.row) + 1.0);' : `var f: CityFacadeIn;
    f.p = i.p;
    f.n = i.n;
    f.local = i.local;
    f.half = i.half;
    f.face = i.info.x;
    f.style = i.info.y;
    f.part = i.info.z;
    f.seed = i.info.w;
    f.storey = U.storey;
    return vec4f(cityFacade(f), 1.0);`}
}
`;
}

/** A cascade's caster: the boxes' vertex stage alone, with the cascade's camera at group 0. */
export function casterWGSL(columns: number): string {
    return `${boxesWGSL(columns)}
@vertex fn vs_main(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> @builtin(position) vec4f {
    let b = boxVertex(list[ii], vi);
    if (!b.live) { return vec4f(0.0, 0.0, 2.0, 1.0); }
    return camera.viewProj * vec4f(b.p, 1.0);
}
`;
}
