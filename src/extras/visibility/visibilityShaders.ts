// src/extras/visibility/visibilityShaders.ts
//
// WGSL generators for the VisibilitySystem (docs/visibility-design.md). Every kernel is a
// complete, self-contained module so it can be parse-validated offline (wgsl_reflect) and so the
// engine's `layout: 'auto'` pipeline creation sees exactly the bindings the body uses.
//
// The cull math mirrors cullMath.ts line-for-line; the two are kept in lockstep by the shared
// test suite (test/visibility-cull.test.mjs), which pins the JS math and parses this WGSL.

// ---------------------------------------------------------------------------
// Shared chunks
// ---------------------------------------------------------------------------
import type { InstanceLodBand, InstanceVertexHook } from './types';

/** Camera uniform — must match core/Camera.ts (108 floats) and materials/CommonChunks.ts. */
export const CAMERA_STRUCT_WGSL = /* wgsl */ `
struct Camera {
    viewProj: mat4x4<f32>,
    view: mat4x4<f32>,
    proj: mat4x4<f32>,
    invViewProj: mat4x4<f32>,
    invView: mat4x4<f32>,
    invProj: mat4x4<f32>,
    eyePos: vec3<f32>,
    simTime: f32,
    zNear: f32,
    zFar: f32,
    fovRads: f32,
    aspect: f32,
    _padEnd: vec4<f32>
};
`;

/**
 * Instance record — 96 bytes, matches cullMath.ts INSTANCE_* layout (design doc §4.1).
 *
 * `sourceIndex` (formerly padding) is 0 in the app's buffer and, in the COMPACTED copies the
 * instance cull writes, the record's index in that buffer — so a draw shader that sees "visible
 * instance #k" can still ask "which of the app's instances am I?" (picking-design.md §5).
 */
export const INSTANCE_STRUCT_WGSL = /* wgsl */ `
struct Instance {
    model: mat4x4<f32>,
    boundsCenter: vec4<f32>,
    meshIndex: u32,
    lodOverride: u32,
    flags: u32,
    sourceIndex: u32,
};
`;

/** Meshlet descriptor — 64 bytes, matches geometry-meshlets-design.md §5.1. */
export const MESHLET_STRUCT_WGSL = /* wgsl */ `
struct Meshlet {
    boundsCenter: vec4<f32>,
    coneApex: vec4<f32>,
    coneAxis: vec4<f32>,
    offsets: vec4<u32>,
};
`;

/** MeshEntry / MeshLOD — the mesh → LOD → meshlet map (geometry doc §5.4). */
export const MESH_TABLE_STRUCT_WGSL = /* wgsl */ `
struct MeshEntry {
    lodOffset: u32,
    lodCount: u32,
    _pad0: u32,
    _pad1: u32,
};
struct MeshLOD {
    meshletOffset: u32,
    meshletCount: u32,
    error: f32,
    _pad: f32,
};
`;

/**
 * Per-draw cull parameters uniform (48 bytes — shadows-atlas-design.md §7.2 grew it from 32).
 * `hizRect` remaps the occlusion test's UVs into a sub-rectangle of the Hi-Z pyramid so a
 * shadow view samples only its own atlas tile; the main view passes the identity (1,1,0,0).
 * `screenSize` sizes the level-of-detail bands only: the Hi-Z level is chosen in the pyramid's
 * own texels (visibility-hiz-design.md §8).
 */
export const CULL_PARAMS_WGSL = /* wgsl */ `
struct CullParams {
    instanceCount: u32,
    meshIndex: u32,
    hizMaxLevel: u32,
    flags: u32,
    screenSize: vec2<f32>,
    lodErrorPx: f32,
    _pad: f32,
    hizRect: vec4<f32>,
};
`;

/** Frustum + sphere + cone math (design doc §6.1–§6.3). No textures, safe everywhere. */
export const CULL_CORE_WGSL = /* wgsl */ `
fn frustumPlanes(vp: mat4x4<f32>) -> array<vec4<f32>, 6> {
    let r0 = vec4<f32>(vp[0][0], vp[1][0], vp[2][0], vp[3][0]);
    let r1 = vec4<f32>(vp[0][1], vp[1][1], vp[2][1], vp[3][1]);
    let r2 = vec4<f32>(vp[0][2], vp[1][2], vp[2][2], vp[3][2]);
    let r3 = vec4<f32>(vp[0][3], vp[1][3], vp[2][3], vp[3][3]);
    // ZO clip volume (WebGPU): the near plane is r2 alone (clip z >= 0), NOT r3 + r2
    // (clip z >= -w, the OpenGL form). See cullMath.ts convention 2.
    var p = array<vec4<f32>, 6>(r3 + r0, r3 - r0, r3 + r1, r3 - r1, r2, r3 - r2);
    for (var i = 0u; i < 6u; i = i + 1u) {
        p[i] = p[i] / length(p[i].xyz);
    }
    return p;
}

fn sphereInFrustum(p: array<vec4<f32>, 6>, c: vec3<f32>, r: f32) -> bool {
    for (var i = 0u; i < 6u; i = i + 1u) {
        if (dot(p[i].xyz, c) + p[i].w < -r) { return false; }
    }
    return true;
}

fn worldSphereFromModel(model: mat4x4<f32>, boundsCenter: vec4<f32>) -> vec4<f32> {
    let c = (model * vec4<f32>(boundsCenter.xyz, 1.0)).xyz;
    let sx = length(model[0].xyz);
    let sy = length(model[1].xyz);
    let sz = length(model[2].xyz);
    return vec4<f32>(c, boundsCenter.w * max(sx, max(sy, sz)));
}

// Normal matrix = inverse-transpose of the upper 3x3. The inverse's ROWS are cross(col)/det,
// which are exactly the normal matrix's COLUMNS, so we build it directly (design doc §6.2).
fn normalMatrixFromModel(model: mat4x4<f32>) -> mat3x3<f32> {
    let c0 = model[0].xyz;
    let c1 = model[1].xyz;
    let c2 = model[2].xyz;
    let invDet = 1.0 / dot(c0, cross(c1, c2));
    return mat3x3<f32>(cross(c1, c2) * invDet, cross(c2, c0) * invDet, cross(c0, c1) * invDet);
}

fn coneIsBackfacing(axisW: vec3<f32>, cutoff: f32, apexW: vec3<f32>, eye: vec3<f32>) -> bool {
    if (cutoff >= 2.0) { return false; }
    let d = normalize(apexW - eye);
    return dot(normalize(axisW), d) >= cutoff;
}
`;

/**
 * Hi-Z occlusion test (docs/visibility-hiz-design.md §8). Only emitted when occlusion is enabled,
 * because it references the pyramid texture binding. Conservative: rejects only when the sphere's
 * nearest point is behind the farthest depth over every texel its footprint touches. In order:
 *  1. the near-plane guard: a sphere that crosses the near plane is drawn;
 *  2. the footprint in the view's uv, clamped to [0, 1]², then remapped by `hizRect` into the
 *     pyramid (shadows-atlas-design.md §7.2; the main view's (1, 1, 0, 0) is the identity). Both
 *     the level and the taps use the remapped footprint;
 *  3. the level whose texels cover it, from its extent in LEVEL-0 TEXELS, in integers
 *     (`hiZLevelForFootprint` is the mirror). `screenSize` does not enter: it sizes LOD only;
 *  4. the four corner texels at that level. If rounding spreads them over three texels on an axis,
 *     one level up, so the corners are every texel the footprint touches;
 *  5. culled iff their max is above zero and below the sphere's nearest depth.
 * The footprint is centre ± r at the centre's depth: exact for an orthographic projection, too
 * narrow under perspective (visibility-hiz-design.md §7, F4).
 *
 * ZERO_IS_NO_HISTORY — a footprint whose max depth is 0 means "no depth history yet", not "a wall
 * at the near plane". The pyramid and a never-rendered depth source both start zeroed (WebGPU
 * zero-initializes), and a REAL max-reduced depth is 0 only if geometry touches the near plane
 * across the whole footprint. Treating zero as occluding made frame 0 — and the first frame after
 * every resize — cull EVERYTHING, the opposite of visibility-design §5.2 ("frame 0 occludes
 * nothing"). Found by test/visibility-gpu V3a (Cycle A, docs/handoff.md). Unknown means draw.
 * (Explained here rather than in the WGSL: comments inside the template ship in the bundle.)
 */
export const HIZ_OCCLUSION_WGSL = /* wgsl */ `
fn occludedByHiZ(c: vec3<f32>, r: f32, cam: Camera, hizMaxLevel: u32, hiz: texture_2d<f32>, hizRect: vec4<f32>) -> bool {
    let vc = (cam.view * vec4<f32>(c, 1.0)).xyz;
    let zView = -vc.z;
    if (zView - r < cam.zNear) { return false; }

    let p = cam.proj;
    let cx = p * vec4<f32>(vc, 1.0);
    let ex = p * vec4<f32>(vc + vec3<f32>(r, 0.0, 0.0), 1.0);
    let ey = p * vec4<f32>(vc + vec3<f32>(0.0, r, 0.0), 1.0);
    let ndcC = cx.xy / cx.w;
    let ext = vec2<f32>(abs(ex.x / ex.w - ndcC.x), abs(ey.y / ey.w - ndcC.y));
    let lo = ndcC - ext;
    let hi = ndcC + ext;
    // NDC to uv (clip +Y up, texture +V down), clamped to the view, then into its rectangle of the pyramid.
    let uvMin = clamp(vec2<f32>(lo.x, -hi.y) * 0.5 + 0.5, vec2<f32>(0.0), vec2<f32>(1.0)) * hizRect.xy + hizRect.zw;
    let uvMax = clamp(vec2<f32>(hi.x, -lo.y) * 0.5 + 0.5, vec2<f32>(0.0), vec2<f32>(1.0)) * hizRect.xy + hizRect.zw;
    // The level whose texels cover the footprint, from its extent in level-0 texels, in integers.
    let e = (uvMax - uvMin) * vec2<f32>(textureDimensions(hiz, 0));
    let n = u32(ceil(max(max(e.x, e.y), 1.0)));
    var level = min(select(firstLeadingBit(n - 1u) + 1u, 0u, n <= 1u), hizMaxLevel);
    var dim = textureDimensions(hiz, level);
    var t0 = min(vec2<u32>(uvMin * vec2<f32>(dim)), dim - 1u);
    var t1 = min(vec2<u32>(uvMax * vec2<f32>(dim)), dim - 1u);
    // Three texels on an axis would leave the middle one unread: one level up, they are two.
    if (any(t1 - t0 > vec2<u32>(1u)) && level < hizMaxLevel) {
        level += 1u;
        dim = textureDimensions(hiz, level);
        t0 = min(vec2<u32>(uvMin * vec2<f32>(dim)), dim - 1u);
        t1 = min(vec2<u32>(uvMax * vec2<f32>(dim)), dim - 1u);
    }
    let occ = max(max(textureLoad(hiz, t0, level).r, textureLoad(hiz, vec2<u32>(t1.x, t0.y), level).r),
                  max(textureLoad(hiz, vec2<u32>(t0.x, t1.y), level).r, textureLoad(hiz, t1, level).r));
    if (occ <= 0.0) { return false; }
    // The sphere's nearest depth, in the projection the depth buffer stores.
    let nearPt = p * vec4<f32>(vc.xy, vc.z + r, 1.0);
    return nearPt.z / nearPt.w > occ;
}
`;

// ---------------------------------------------------------------------------
// Hi-Z pyramid build (design doc §5.1)
// ---------------------------------------------------------------------------

/**
 * Compute kernel that builds one level of the Hi-Z pyramid (docs/visibility-hiz-design.md §6).
 * Both variants write one `r32float` storage level, and store a MAX: depth keeps the NEAREST
 * surface, so the max is the farthest occluder (visibility-design §5).
 *
 * - `fromDepth`, level 0: reads the app's samplable depth as `texture_depth_2d`. Level 0's sides
 *   are powers of two (`hiZBaseSize`), so a texel spans 1 to 4 depth pixels per axis, rarely a
 *   whole number of them. It takes the max over EVERY pixel that meets its span,
 *   `[⌊i·S/D⌋, ⌈(i+1)·S/D⌉ − 1]` in u32 arithmetic, which does not round (S·D < 2²⁶ at 8,192 px).
 *   The source's size comes from the texture, so the mapping stays exact even if the configured
 *   size is not the depth's real one.
 * - Otherwise, levels ≥ 1: reads the level below as `texture_2d<f32>` and takes the max of the
 *   2×2 texels under each texel. Every side is a power of two, so `2x + 1` never passes the edge;
 *   the clamp only re-reads the one texel of a side that has reached 1.
 */
export function buildHiZMipWGSL(fromDepth: boolean): string {
    if (fromDepth) return /* wgsl */ `
@group(0) @binding(0) var srcDepth: texture_depth_2d;
@group(0) @binding(1) var dstMip: texture_storage_2d<r32float, write>;

@compute @workgroup_size(8, 8, 1)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
    let dst = gid.xy;
    let dstDim = textureDimensions(dstMip);
    if (dst.x >= dstDim.x || dst.y >= dstDim.y) { return; }
    let srcDim = textureDimensions(srcDepth);
    let lo = (dst * srcDim) / dstDim;
    let hi = min(((dst + 1u) * srcDim + dstDim - 1u) / dstDim, srcDim) - 1u;
    var m = 0.0;
    for (var y = lo.y; y <= hi.y; y++) {
        for (var x = lo.x; x <= hi.x; x++) {
            m = max(m, textureLoad(srcDepth, vec2<u32>(x, y), 0));
        }
    }
    textureStore(dstMip, dst, vec4<f32>(m, 0.0, 0.0, 0.0));
}
`;
    return /* wgsl */ `
@group(0) @binding(0) var srcMip: texture_2d<f32>;
@group(0) @binding(1) var dstMip: texture_storage_2d<r32float, write>;

@compute @workgroup_size(8, 8, 1)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
    let dst = gid.xy;
    let dstDim = textureDimensions(dstMip);
    if (dst.x >= dstDim.x || dst.y >= dstDim.y) { return; }
    let s = dst * 2u;
    let srcDim = textureDimensions(srcMip);
    let c00 = min(s + vec2<u32>(0u, 0u), srcDim - 1u);
    let c10 = min(s + vec2<u32>(1u, 0u), srcDim - 1u);
    let c01 = min(s + vec2<u32>(0u, 1u), srcDim - 1u);
    let c11 = min(s + vec2<u32>(1u, 1u), srcDim - 1u);
    let d0 = textureLoad(srcMip, c00, 0).r;
    let d1 = textureLoad(srcMip, c10, 0).r;
    let d2 = textureLoad(srcMip, c01, 0).r;
    let d3 = textureLoad(srcMip, c11, 0).r;
    textureStore(dstMip, dst, vec4<f32>(max(max(d0, d1), max(d2, d3)), 0.0, 0.0, 0.0));
}
`;
}


// ---------------------------------------------------------------------------
// Instance tier (design doc §7.1)
// ---------------------------------------------------------------------------

export interface CullShaderOptions {
    /** Include the Hi-Z occlusion test + pyramid binding. Default false. */
    occlusion?: boolean;
    /** Instance tier: keep only the rows whose on-screen size is in this band. */
    lod?: InstanceLodBand;
}

/**
 * WGSL for a band's test, after the frustum test; empty without one, so the shader is unchanged.
 * `fail` is the statement that rejects the instance where the test sits.
 */
function lodBandWGSL(band: InstanceLodBand | undefined, fail = 'return;'): string {
    const tests = [
        band?.minPixels !== undefined ? `px < ${band.minPixels}` : '',
        band?.maxPixels !== undefined ? `px >= ${band.maxPixels}` : '',
    ].filter(Boolean);
    if (!tests.length) return '';
    return `
    let px = ws.w * params.screenSize.y /
        (max(length(ws.xyz - camera.eyePos) - ws.w, camera.zNear) * tan(camera.fovRads * 0.5));
    if (${tests.join(' || ')}) { ${fail} }
`;
}

/**
 * Instances one workgroup of the instance cull and scatter covers (design doc §14.2): eight 32-bit
 * words of visibility bits. 256 is core WebGPU's default `maxComputeInvocationsPerWorkgroup`, and
 * puts the per-draw cap at 65,535 × 256 instances.
 */
export const INSTANCE_CULL_GROUP = 256;

/**
 * Instance-tier cull, the first of three passes (design doc §14): one thread per instance, routed
 * to this batch's mesh by `params.meshIndex`; frustum always, the LOD band and Hi-Z occlusion when
 * set. It writes no survivor: each workgroup records its 256 results as eight words of bits
 * (`visibleBits[group * 8 + k]`, built in workgroup memory; OR commutes) and how many survived
 * (`blockCounts[group]`). The scatter turns the counts into offsets and writes the survivors in
 * source order: the draw order is the same every frame and every run.
 *
 * Bindings (group 0): 0 camera, 1 source instances, 2 visibleBits, 3 blockCounts, 4 params,
 * [5 hiz when occlusion].
 */
export function buildInstanceCullWGSL(opts: CullShaderOptions = {}): string {
    const occlusion = opts.occlusion ?? false;
    return /* wgsl */ `
${CAMERA_STRUCT_WGSL}
${INSTANCE_STRUCT_WGSL}
${CULL_PARAMS_WGSL}
${CULL_CORE_WGSL}
${occlusion ? HIZ_OCCLUSION_WGSL : ''}

@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var<storage, read> instances: array<Instance>;
@group(0) @binding(2) var<storage, read_write> visibleBits: array<u32>;
@group(0) @binding(3) var<storage, read_write> blockCounts: array<u32>;
@group(0) @binding(4) var<uniform> params: CullParams;
${occlusion ? '@group(0) @binding(5) var hiz: texture_2d<f32>;' : ''}

var<workgroup> groupBits: array<atomic<u32>, 8>;

fn survives(i: u32) -> bool {
    let inst = instances[i];
    if (inst.meshIndex != params.meshIndex) { return false; }

    let ws = worldSphereFromModel(inst.model, inst.boundsCenter);
    let planes = frustumPlanes(camera.viewProj);
    if (!sphereInFrustum(planes, ws.xyz, ws.w)) { return false; }
${lodBandWGSL(opts.lod, 'return false;')}
    ${occlusion ? `if ((inst.flags & 1u) == 0u) {
        if (occludedByHiZ(ws.xyz, ws.w, camera, params.hizMaxLevel, hiz, params.hizRect)) { return false; }
    }` : ''}
    return true;
}

@compute @workgroup_size(${INSTANCE_CULL_GROUP}, 1, 1)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(local_invocation_index) lane: u32,
           @builtin(workgroup_id) group: vec3<u32>) {
    if (lane < 8u) { atomicStore(&groupBits[lane], 0u); }
    workgroupBarrier();
    if (gid.x < params.instanceCount && survives(gid.x)) {
        atomicOr(&groupBits[lane / 32u], 1u << (lane % 32u));
    }
    workgroupBarrier();
    if (lane < 8u) { visibleBits[group.x * 8u + lane] = atomicLoad(&groupBits[lane]); }
    if (lane == 0u) {
        var survivors = 0u;
        for (var k = 0u; k < 8u; k++) { survivors += countOneBits(atomicLoad(&groupBits[k])); }
        blockCounts[group.x] = survivors;
    }
}
`;
}

/**
 * Instance-tier scatter, the second pass (design doc §14.2). Each workgroup first finds its block's
 * offset, the survivors of every block before it: its 256 lanes sum `blockCounts` in parallel and
 * reduce the sums in workgroup memory (no prefix-sum pass, so one dispatch fewer per batch). A
 * surviving instance's slot is that offset plus its rank in the block, the set bits before its
 * own; it writes the survivor there with `sourceIndex = i`, so the compacted list is in source order.
 * The last block writes the total into `drawArgs[1]`, the indirect draw's instance count, as a plain
 * store; with no instances, the one workgroup dispatched writes 0, so no frame's count lingers.
 *
 * Bindings (group 0): 0 params, 1 source instances, 2 visibleBits, 3 blockCounts, 4 out instances,
 * 5 drawArgs.
 */
export function buildInstanceScatterWGSL(): string {
    return /* wgsl */ `
${INSTANCE_STRUCT_WGSL}
${CULL_PARAMS_WGSL}
@group(0) @binding(0) var<uniform> params: CullParams;
@group(0) @binding(1) var<storage, read> instances: array<Instance>;
@group(0) @binding(2) var<storage, read> visibleBits: array<u32>;
@group(0) @binding(3) var<storage, read> blockCounts: array<u32>;
@group(0) @binding(4) var<storage, read_write> outInstances: array<Instance>;
@group(0) @binding(5) var<storage, read_write> drawArgs: array<u32>;

var<workgroup> partial: array<u32, ${INSTANCE_CULL_GROUP}>;

@compute @workgroup_size(${INSTANCE_CULL_GROUP}, 1, 1)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>, @builtin(local_invocation_index) lane: u32,
           @builtin(workgroup_id) group: vec3<u32>) {
    var before = 0u;
    for (var b = lane; b < group.x; b += ${INSTANCE_CULL_GROUP}u) { before += blockCounts[b]; }
    partial[lane] = before;
    workgroupBarrier();
    for (var width = ${INSTANCE_CULL_GROUP / 2}u; width > 0u; width = width >> 1u) {
        if (lane < width) { partial[lane] += partial[lane + width]; }
        workgroupBarrier();
    }
    let offset = partial[0];
    let blocks = (params.instanceCount + ${INSTANCE_CULL_GROUP - 1}u) / ${INSTANCE_CULL_GROUP}u;
    if (lane == 0u && group.x + 1u == max(blocks, 1u)) {
        drawArgs[1] = select(offset + blockCounts[group.x], 0u, params.instanceCount == 0u);
    }

    let i = gid.x;
    if (i >= params.instanceCount) { return; }
    let base = group.x * 8u;
    let word = visibleBits[base + lane / 32u];
    let bit = lane % 32u;
    if (((word >> bit) & 1u) == 0u) { return; }
    var rank = countOneBits(word & ((1u << bit) - 1u));
    for (var k = 0u; k < lane / 32u; k++) { rank += countOneBits(visibleBits[base + k]); }
    let slot = offset + rank;
    var survivor = instances[i];
    survivor.sourceIndex = i;
    outInstances[slot] = survivor;
}
`;
}

// ---------------------------------------------------------------------------
// Meshlet tier (design doc §7.2) — two compute passes
// ---------------------------------------------------------------------------

/**
 * Meshlet-tier pass 1: coarse instance cull + LOD selection. Survivors are written to
 * `visibleInstances` as `{instanceId, lodMeshletOffset, lodMeshletCount}`, counted by
 * `counters[0]`. LOD is chosen from the mesh's MeshLOD.error (design doc §8); `lodOverride`
 * (relative level) short-circuits when set.
 *
 * Bindings (group 0): 0 camera, 1 instances, 2 visibleInstances, 3 counters, 4 meshTable,
 * 5 meshLODs, 6 params, [7 hiz when occlusion].
 */
export function buildMeshletInstanceCullWGSL(opts: CullShaderOptions = {}): string {
    const occlusion = opts.occlusion ?? false;
    return /* wgsl */ `
${CAMERA_STRUCT_WGSL}
${INSTANCE_STRUCT_WGSL}
${MESH_TABLE_STRUCT_WGSL}
${CULL_PARAMS_WGSL}
${CULL_CORE_WGSL}
${occlusion ? HIZ_OCCLUSION_WGSL : ''}

struct VisibleInstance {
    instanceId: u32,
    lodMeshletOffset: u32,
    lodMeshletCount: u32,
    _pad: u32,
};

@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var<storage, read> instances: array<Instance>;
@group(0) @binding(2) var<storage, read_write> visibleInstances: array<VisibleInstance>;
@group(0) @binding(3) var<storage, read_write> counters: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read> meshTable: array<MeshEntry>;
@group(0) @binding(5) var<storage, read> meshLODs: array<MeshLOD>;
@group(0) @binding(6) var<uniform> params: CullParams;
${occlusion ? '@group(0) @binding(7) var hiz: texture_2d<f32>;' : ''}

fn selectLodIndex(inst: Instance, mesh: MeshEntry, wc: vec3<f32>, r: f32) -> u32 {
    if (inst.lodOverride != 0xFFFFFFFFu) {
        return mesh.lodOffset + min(inst.lodOverride, mesh.lodCount - 1u);
    }
    let dist = max(length(wc - camera.eyePos) - r, camera.zNear);
    let pxPerUnit = params.screenSize.y / (2.0 * dist * tan(camera.fovRads * 0.5));
    var chosen = mesh.lodOffset;
    for (var k = 0u; k < mesh.lodCount; k = k + 1u) {
        let lod = meshLODs[mesh.lodOffset + k];
        if (lod.error * pxPerUnit <= params.lodErrorPx) { chosen = mesh.lodOffset + k; }
        else { break; }
    }
    return chosen;
}

@compute @workgroup_size(64, 1, 1)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
    let i = gid.x;
    if (i >= params.instanceCount) { return; }
    let inst = instances[i];

    let ws = worldSphereFromModel(inst.model, inst.boundsCenter);
    let planes = frustumPlanes(camera.viewProj);
    if (!sphereInFrustum(planes, ws.xyz, ws.w)) { return; }

    ${occlusion ? `if ((inst.flags & 1u) == 0u) {
        if (occludedByHiZ(ws.xyz, ws.w, camera, params.hizMaxLevel, hiz, params.hizRect)) { return; }
    }` : ''}

    let mesh = meshTable[inst.meshIndex];
    let lodIndex = selectLodIndex(inst, mesh, ws.xyz, ws.w);
    let lod = meshLODs[lodIndex];

    let slot = atomicAdd(&counters[0], 1u);
    visibleInstances[slot] = VisibleInstance(i, lod.meshletOffset, lod.meshletCount, 0u);
}
`;
}

export interface MeshletCullShaderOptions extends CullShaderOptions {
    /** Include the meshlet normal-cone (backface cluster) test. Default true. */
    cone?: boolean;
}

/**
 * Meshlet-tier pass 2: per-meshlet cull + compaction. Dispatched as a 2D grid
 * (visibleInstanceSlot × meshletWithinLod); idle lanes early-out past `counters[0]` /
 * `lodMeshletCount`. Survivors are written as `{instanceId, meshletId}` into the draw batch's
 * storage buffer and counted by `drawArgs[1]`. Cone + frustum + Hi-Z each on the meshlet's own
 * bounds, transformed by the instance model.
 *
 * Bindings (group 0): 0 camera, 1 instances, 2 visibleInstances, 3 meshlets, 4 counters,
 * 5 outMeshlets (batch storage), 6 drawArgs (batch indirect), 7 params, [8 hiz when occlusion].
 */
export function buildMeshletCullWGSL(opts: MeshletCullShaderOptions = {}): string {
    const occlusion = opts.occlusion ?? false;
    const cone = opts.cone ?? true;
    // `params` is only referenced by the occlusion path, so it (and its struct) are declared
    // only when occlusion is on — `layout: 'auto'` prunes an unused binding and the engine's
    // bind-group creation would then throw on the extra entry.
    return /* wgsl */ `
${CAMERA_STRUCT_WGSL}
${INSTANCE_STRUCT_WGSL}
${MESHLET_STRUCT_WGSL}
${occlusion ? CULL_PARAMS_WGSL : ''}
${CULL_CORE_WGSL}
${occlusion ? HIZ_OCCLUSION_WGSL : ''}

struct VisibleInstance {
    instanceId: u32,
    lodMeshletOffset: u32,
    lodMeshletCount: u32,
    _pad: u32,
};

@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var<storage, read> instances: array<Instance>;
@group(0) @binding(2) var<storage, read> visibleInstances: array<VisibleInstance>;
@group(0) @binding(3) var<storage, read> meshlets: array<Meshlet>;
@group(0) @binding(4) var<storage, read_write> counters: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read_write> outMeshlets: array<vec2<u32>>;
@group(0) @binding(6) var<storage, read_write> drawArgs: array<atomic<u32>>;
${occlusion ? '@group(0) @binding(7) var<uniform> params: CullParams;' : ''}
${occlusion ? '@group(0) @binding(8) var hiz: texture_2d<f32>;' : ''}


@compute @workgroup_size(8, 8, 1)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
    let slot = gid.x;
    let j = gid.y;
    let visibleCount = atomicLoad(&counters[0]);
    if (slot >= visibleCount) { return; }
    let vi = visibleInstances[slot];
    if (j >= vi.lodMeshletCount) { return; }

    let meshletIndex = vi.lodMeshletOffset + j;
    let m = meshlets[meshletIndex];
    let inst = instances[vi.instanceId];

    ${cone ? `if ((inst.flags & 2u) == 0u) {
        let apexW = (inst.model * vec4<f32>(m.coneApex.xyz, 1.0)).xyz;
        let axisW = normalMatrixFromModel(inst.model) * m.coneAxis.xyz;
        if (coneIsBackfacing(axisW, m.coneAxis.w, apexW, camera.eyePos)) { return; }
    }` : ''}

    let ws = worldSphereFromModel(inst.model, m.boundsCenter);
    let planes = frustumPlanes(camera.viewProj);
    if (!sphereInFrustum(planes, ws.xyz, ws.w)) { return; }

    ${occlusion ? `if ((inst.flags & 1u) == 0u) {
        if (occludedByHiZ(ws.xyz, ws.w, camera, params.hizMaxLevel, hiz, params.hizRect)) { return; }
    }` : ''}

    let outSlot = atomicAdd(&drawArgs[1], 1u);
    outMeshlets[outSlot] = vec2<u32>(vi.instanceId, meshletIndex);
}
`;
}

// ---------------------------------------------------------------------------
// Draw shaders
// ---------------------------------------------------------------------------

export interface DrawShaderOptions {
    /** Fragment shader body. Receives a `VertexOut` (`in`) and returns `vec4<f32>`. */
    fragmentBody?: string;
    /** Extra group-1+ bindings the fragment needs (e.g. a material). Emitted verbatim. */
    extraBindings?: string;
}

const DEFAULT_FRAGMENT = /* wgsl */ `
@fragment
fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
    let n = normalize(in.worldNormal);
    let hemi = 0.5 + 0.5 * n.y;
    let baseColor = in.uv.x * 0.0 + vec3<f32>(0.7, 0.7, 0.75); // neutral; materials override
    let lit = baseColor * (0.25 + 0.75 * hemi);
    return vec4<f32>(lit, 1.0);
}
`;

/**
 * Field-identical to `materials/CommonChunks.ts` `VertexOut` — deliberately so. A built-in
 * material's fragment shader (`buildLambertShader` et al.) reads `in.worldNormal` / `in.ecsColor`,
 * so matching the field NAMES and locations is what lets a stock material fragment drop into a
 * visibility draw batch unchanged (api/visibility-shader-reference.md §4). Renaming a field here
 * silently breaks every material bridge, so keep the two structs in lockstep.
 *
 * `ecsColor` is the per-instance tint. The visibility `Instance` record carries no color channel
 * (design doc §4.1), so it is filled with white — `material.baseColor * instanceColor` then
 * reduces to `material.baseColor`, which is the correct no-tint behavior.
 */
const VERTEX_OUT_WGSL = /* wgsl */ `
struct VertexOut {
    @builtin(position) clipPos: vec4<f32>,
    @location(0) worldPos: vec3<f32>,
    @location(1) worldNormal: vec3<f32>,
    @location(2) uv: vec2<f32>,
    @location(3) ecsColor: vec3<f32>,
};
`;

/**
 * Instance-tier draw. A standard indexed-instanced draw (drawn via `drawIndexedIndirect`):
 * vertices/indices come from the mega buffers bound by `setBatchGeometry`, and the per-instance
 * transform is read from the compacted survivors in the batch's storage buffer
 * (`@builtin(instance_index)`). The default vertex attributes match `StandardLayout`
 * (position@0, normal@1, uv@2); supply `vertexAttributesWGSL` to match a different layout.
 */
export function buildInstanceDrawWGSL(opts: DrawShaderOptions & {
    vertexAttributesWGSL?: string;
    vertexHook?: Pick<InstanceVertexHook, 'wgsl' | 'bindings' | 'instanceIndex'>;
} = {}): string {
    const hook = opts.vertexHook;
    const attrs = opts.vertexAttributesWGSL ?? `
        @location(0) pos: vec3<f32>,
        @location(1) normal: vec3<f32>,
        @location(2) uv: vec2<f32>,`;
    return /* wgsl */ `
${CAMERA_STRUCT_WGSL}
${INSTANCE_STRUCT_WGSL}
${CULL_CORE_WGSL}
${VERTEX_OUT_WGSL}

@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var<storage, read> instances: array<Instance>;
${opts.extraBindings ?? ''}${hook ? `
struct Deformed { position: vec3<f32>, normal: vec3<f32> };
${hook.bindings}
${hook.wgsl}
` : ''}

@vertex
fn vs_main(${attrs}
    @builtin(instance_index) ii: u32,${hook ? '\n    @builtin(vertex_index) vi: u32,' : ''}
) -> VertexOut {
    let inst = instances[ii];
    ${hook ? `let deformed = deform(pos, normal, vi, inst${hook.instanceIndex ? ', ii' : ''});\n    ` : ''}let world = inst.model * vec4<f32>(${hook ? 'deformed.position' : 'pos'}, 1.0);
    var out: VertexOut;
    out.clipPos = camera.viewProj * world;
    out.worldPos = world.xyz;
    out.worldNormal = normalize(normalMatrixFromModel(inst.model) * ${hook ? 'deformed.normal' : 'normal'});
    out.uv = uv;
    out.ecsColor = vec3<f32>(1.0);   // no per-instance tint; see VERTEX_OUT_WGSL
    return out;
}

${opts.fragmentBody ?? DEFAULT_FRAGMENT}
`;
}

export interface MeshletDrawShaderOptions extends DrawShaderOptions {
    /** Mega vertex stride in floats (from the MegabufferBuilder). Required. */
    strideFloats: number;
    /** Float offset of position within a vertex. Default 0. */
    positionOffsetFloats?: number;
    /** Float offset of normal within a vertex. Default 3. */
    normalOffsetFloats?: number;
    /** Float offset of uv within a vertex. Default 6. */
    uvOffsetFloats?: number;
}

/**
 * Meshlet-tier draw: meshlet-as-instance programmable vertex pulling (design doc §7.3). Drawn
 * with a static index buffer `[0..371]` and `drawIndexedIndirect([372, visibleMeshletCount, ...])`.
 * `@builtin(instance_index)` selects the visible meshlet; `@builtin(vertex_index)` (the fetched
 * index, 0..371) selects the corner within it. Vertices past the meshlet's triangle count emit a
 * degenerate, clipped position.
 *
 * Group 0 is fixed by the engine (camera@0, batch.storageBuffer@1 = the visible list). Group 1 is
 * the read-only geometry + instance data bound via `setRenderPassBindGroup`.
 */
export function buildMeshletDrawWGSL(opts: MeshletDrawShaderOptions): string {
    const stride = opts.strideFloats;
    const pos = opts.positionOffsetFloats ?? 0;
    const nrm = opts.normalOffsetFloats ?? 3;
    const uv = opts.uvOffsetFloats ?? 6;
    return /* wgsl */ `
${CAMERA_STRUCT_WGSL}
${INSTANCE_STRUCT_WGSL}
${MESHLET_STRUCT_WGSL}
${CULL_CORE_WGSL}
${VERTEX_OUT_WGSL}

const MEGA_STRIDE: u32 = ${stride}u;
const POS_OFF: u32 = ${pos}u;
const NRM_OFF: u32 = ${nrm}u;
const UV_OFF: u32 = ${uv}u;

@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var<storage, read> visible: array<vec2<u32>>;

@group(1) @binding(0) var<storage, read> meshlets: array<Meshlet>;
@group(1) @binding(1) var<storage, read> meshletVertices: array<u32>;
@group(1) @binding(2) var<storage, read> meshletTriangles: array<u32>;
@group(1) @binding(3) var<storage, read> megaVertices: array<f32>;
@group(1) @binding(4) var<storage, read> instances: array<Instance>;
${opts.extraBindings ?? ''}

@vertex
fn vs_main(@builtin(instance_index) mi: u32, @builtin(vertex_index) vi: u32) -> VertexOut {
    let entry = visible[mi];
    let inst = instances[entry.x];
    let m = meshlets[entry.y];
    var out: VertexOut;
    let localTri = vi / 3u;
    if (localTri >= m.offsets.w) {
        out.clipPos = vec4<f32>(-2.0, -2.0, -2.0, 1.0);
        out.worldPos = vec3<f32>(0.0);
        out.worldNormal = vec3<f32>(0.0, 1.0, 0.0);
        out.uv = vec2<f32>(0.0);
        out.ecsColor = vec3<f32>(1.0);
        return out;
    }
    let corner = vi % 3u;
    let packed = meshletTriangles[m.offsets.y + localTri];
    let local = (packed >> (corner * 8u)) & 0xFFu;
    let gv = meshletVertices[m.offsets.x + local];
    let base = gv * MEGA_STRIDE;
    let pos = vec3<f32>(megaVertices[base + POS_OFF], megaVertices[base + POS_OFF + 1u], megaVertices[base + POS_OFF + 2u]);
    let nrm = vec3<f32>(megaVertices[base + NRM_OFF], megaVertices[base + NRM_OFF + 1u], megaVertices[base + NRM_OFF + 2u]);
    let uv = vec2<f32>(megaVertices[base + UV_OFF], megaVertices[base + UV_OFF + 1u]);

    let world = inst.model * vec4<f32>(pos, 1.0);
    out.clipPos = camera.viewProj * world;
    out.worldPos = world.xyz;
    out.worldNormal = normalize(normalMatrixFromModel(inst.model) * nrm);
    out.uv = uv;
    out.ecsColor = vec3<f32>(1.0);   // no per-instance tint; see VERTEX_OUT_WGSL
    return out;
}

${opts.fragmentBody ?? DEFAULT_FRAGMENT}
`;
}
