// src/extras/text/worldTextShaders.ts
//
// World-space text: the cull and the draw (docs/text-world-design.md §5–§7). Text printed on a plane
// in the world, or facing the camera at a size in world units. As for the screen-space labels, the
// two stages share the functions that place a glyph (labelFrame, cornerWorld), so the cull rejects
// exactly what the draw would have put out of sight.
//
// Records (byte layouts mirror WorldTextSystem's CPU views):
//   Glyph            16 B  { label, glyph, pen.xy }                                    (the screen labels')
//   WorldLabel       64 B  { pos.xyz, size, right.xyz, color, up.xyz, halo, haloEm, follow, flags, lift }
//   AtlasGlyph       32 B  { uv (uLeft, vBottom, uRight, vTop), plane (l, b, r, t) }    (the screen labels')
//   WorldTextParams  48 B  { viewport.xy, distanceRange, emSize, maxDistance, glyphCount, followStride,
//                            followOffset, minPixels, 3 × pad }
//
// Explanations stay in TS comments: text inside a WGSL template ships in the bundle. And WGSL
// reserves many ordinary words (target, filter, meta, …) that the headless parser does not know:
// every module here is also compiled on a device (test/text-world-gpu).

import type { DistanceType } from './FontAtlas';
import { textCoverageWGSL } from './textChunks';
import { CAMERA_STRUCT_WGSL } from '../visibility/visibilityShaders';

/** Floats per world label record. */
export const WORLD_LABEL_FLOATS = 16;
/** Floats in the world params uniform. */
export const WORLD_TEXT_PARAMS_FLOATS = 12;
/** `WorldLabel.flags` bit 1 — the label faces the camera (bit 0, hidden, is the screen labels'). */
export const WORLD_LABEL_FLAG_CAMERA = 2;

const RECORDS_WGSL = /* wgsl */ `
struct Glyph { label: u32, glyph: u32, pen: vec2<f32> };
struct WorldLabel {
    pos: vec3<f32>, size: f32,
    right: vec3<f32>, color: u32,
    up: vec3<f32>, halo: u32,
    haloEm: f32, follow: u32, flags: u32, lift: f32,
};
struct AtlasGlyph { uv: vec4<f32>, plane: vec4<f32> };
struct WorldTextParams {
    viewport: vec2<f32>, distanceRange: f32, emSize: f32,
    maxDistance: f32, glyphCount: u32, followStride: u32, followOffset: u32,
    minPixels: f32, _pad0: f32, _pad1: f32, _pad2: f32,
};
`;

// Where a label is and which way its text runs (design §5). The anchor is the followed position plus
// the label's offset, or the label's own position. A plane label carries its axes, made orthonormal on
// the CPU when it was set; a camera-facing one takes the camera's own from invView, whose columns are
// the camera's right, up and backward in the world. The normal, right × up, points at the reader.
//
// A glyph corner, in em from the atlas plane with the pen applied, lands at
//   anchor + (right · c.x + up · c.y) · size + normal · lift.
const PLACE_WGSL = /* wgsl */ `
struct Frame { anchor: vec3<f32>, right: vec3<f32>, up: vec3<f32>, normal: vec3<f32> };

fn labelFrame(L: WorldLabel) -> Frame {
    var F: Frame;
    F.anchor = L.pos;
    if (params.followStride > 0u && L.follow != 0xFFFFFFFFu) {
        let b = L.follow * params.followStride + params.followOffset;
        F.anchor = vec3<f32>(follow[b], follow[b + 1u], follow[b + 2u]) + L.pos;
    }
    F.right = L.right;
    F.up = L.up;
    if ((L.flags & 2u) != 0u) {
        F.right = camera.invView[0].xyz;
        F.up = camera.invView[1].xyz;
    }
    F.normal = cross(F.right, F.up);
    return F;
}

fn cornerWorld(F: Frame, L: WorldLabel, G: Glyph, corner: vec2<f32>) -> vec3<f32> {
    let c = (G.pen + corner) * L.size;
    return F.anchor + F.right * c.x + F.up * c.y + F.normal * L.lift;
}
`;

/** Bindings shared by the cull (group 0) and the draw (group 1), numbered from `first`. */
function dataBindings(group: number, first: number): string {
    return /* wgsl */ `
@group(${group}) @binding(${first}) var<storage, read> glyphs: array<Glyph>;
@group(${group}) @binding(${first + 1}) var<storage, read> labels: array<WorldLabel>;
@group(${group}) @binding(${first + 2}) var<storage, read> atlasGlyphs: array<AtlasGlyph>;
@group(${group}) @binding(${first + 3}) var<storage, read> follow: array<f32>;
@group(${group}) @binding(${first + 4}) var<uniform> params: WorldTextParams;
`;
}

/**
 * The cull (design §6): one thread per glyph record. Group 0: 0 camera, 1 glyphs, 2 labels,
 * 3 atlasGlyphs, 4 follow, 5 params, 6 visible (out), 7 drawArgs (out).
 *
 * A glyph is dropped when it has no shape, its label is hidden, its anchor is beyond maxDistance, or
 * its plane is seen from behind (a camera-facing label has no behind). Then its quad's bounding
 * sphere, the two opposite corners being a diameter, is tested against the six frustum planes: the
 * rows of viewProj, with WebGPU's depth range 0 ≤ z ≤ w. Last, the most an em can measure on screen
 * at the sphere's centre, however the glyph is turned, against minPixels. Facing the camera that is
 * size · proj[1][1] · viewport.y / (2w). A perspective projection stretches what is turned toward
 * the eye away from the view's axis, by the eye's distance over w: `lean` is the centre's sideways
 * place in view space (nothing, for an orthographic camera), so length(lean, w) / |w| is that
 * stretch, and 1 on the axis. The two sides are compared multiplied through by w · |w|: a centre at
 * or behind the camera plane (w ≤ 0), where that height has no meaning, leaves nothing positive on
 * the right, and is kept. Every approximation errs toward drawing (design §6's table).
 */
export function buildWorldTextCullWGSL(): string {
    return /* wgsl */ `
${CAMERA_STRUCT_WGSL}
${RECORDS_WGSL}
@group(0) @binding(0) var<uniform> camera: Camera;
${dataBindings(0, 1)}
@group(0) @binding(6) var<storage, read_write> visible: array<u32>;
@group(0) @binding(7) var<storage, read_write> drawArgs: array<atomic<u32>, 5>;
${PLACE_WGSL}

@compute @workgroup_size(64, 1, 1)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
    let i = gid.x;
    if (i >= params.glyphCount) { return; }
    let G = glyphs[i];
    if (G.glyph == 0xFFFFFFFFu) { return; }
    let L = labels[G.label];
    if ((L.flags & 1u) != 0u) { return; }
    let F = labelFrame(L);
    let toEye = camera.eyePos - F.anchor;
    if (length(toEye) > params.maxDistance) { return; }
    if ((L.flags & 2u) == 0u && dot(F.normal, toEye) <= 0.0) { return; }
    let A = atlasGlyphs[G.glyph];
    let a = cornerWorld(F, L, G, A.plane.xy);
    let b = cornerWorld(F, L, G, A.plane.zw);
    let centre = vec4<f32>((a + b) * 0.5, 1.0);
    let radius = distance(a, b) * 0.5;
    let rows = transpose(camera.viewProj);
    var planes = array<vec4<f32>, 6>(rows[3] + rows[0], rows[3] - rows[0], rows[3] + rows[1], rows[3] - rows[1], rows[2], rows[3] - rows[2]);
    for (var k = 0u; k < 6u; k++) {
        if (dot(planes[k], centre) < -radius * length(planes[k].xyz)) { return; }
    }
    let clip = camera.viewProj * centre;
    let lean = (camera.proj[2].xy * clip.w - clip.xy * camera.proj[2].w) / vec2<f32>(camera.proj[0][0], camera.proj[1][1]);
    if (L.size * camera.proj[1][1] * params.viewport.y * length(vec3<f32>(lean, clip.w)) < params.minPixels * 2.0 * clip.w * abs(clip.w)) { return; }
    let slot = atomicAdd(&drawArgs[1], 1u);
    visible[slot] = i;
}
`;
}

/**
 * The draw (design §7): vertex pulling over one quad per visible glyph, each corner at its own place
 * in the world, so depth is the quad's own at every fragment. Group 0: 0 camera, 1 visible (the
 * batch's own storage — the cull's output). Group 1: 0 sampler, 1 atlas, 2.. the data bindings.
 *
 * The fragment takes its sample and its derivatives first, before anything that could branch: a
 * device refuses a derivative in non-uniform control flow. pxRange, the screen pixels the field's
 * whole range spans, comes from how fast uv changes on screen (the msdfgen formula): facing the
 * camera, an edge's ramp is one pixel wide at any distance. It is one number for both directions
 * of the text, so seen at an angle the ramp is narrower across the foreshortened direction and
 * wider along the other (measured: test/text-world-gpu, WX8). Under 1 the formula would fade a
 * glyph into its quad; held at 1, the glyph keeps its ink and loses its antialiasing (minPixels
 * drops such text instead). The halo's width is in em, turned into pixels by pxRange.
 */
export function buildWorldTextDrawWGSL(type: DistanceType): string {
    return /* wgsl */ `
${CAMERA_STRUCT_WGSL}
${RECORDS_WGSL}
@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var<storage, read> visible: array<u32>;
@group(1) @binding(0) var atlasSampler: sampler;
@group(1) @binding(1) var atlasTex: texture_2d<f32>;
${dataBindings(1, 2)}
${PLACE_WGSL}

struct WorldTextOut {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) @interpolate(flat) color: u32,
    @location(2) @interpolate(flat) halo: u32,
    @location(3) @interpolate(flat) haloEm: f32,
};

@vertex
fn vs_main(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> WorldTextOut {
    let G = glyphs[visible[ii]];
    let L = labels[G.label];
    let A = atlasGlyphs[G.glyph];
    let atRight = (vi & 1u) == 1u;
    let atTop = (vi & 2u) == 2u;
    let corner = vec2<f32>(select(A.plane.x, A.plane.z, atRight), select(A.plane.y, A.plane.w, atTop));
    var o: WorldTextOut;
    o.position = camera.viewProj * vec4<f32>(cornerWorld(labelFrame(L), L, G, corner), 1.0);
    o.uv = vec2<f32>(select(A.uv.x, A.uv.z, atRight), select(A.uv.y, A.uv.w, atTop));
    o.color = L.color;
    o.halo = L.halo;
    o.haloEm = L.haloEm;
    return o;
}

@fragment
fn fs_main(v: WorldTextOut) -> @location(0) vec4<f32> {
    let s = textureSample(atlasTex, atlasSampler, v.uv);
    let perPixel = max(fwidth(v.uv), vec2<f32>(1e-8));
    let pxRange = max(0.5 * dot(vec2<f32>(params.distanceRange) / vec2<f32>(textureDimensions(atlasTex)), 1.0 / perPixel), 1.0);
    let haloPx = min(v.haloEm * pxRange * params.emSize / params.distanceRange, 0.5 * pxRange - 0.5);
${textCoverageWGSL(type, { pxRange: 'pxRange', haloPx: 'haloPx', color: 'v.color', halo: 'v.halo' })}
}
`;
}
