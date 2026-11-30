// TerrainDraw (docs/terrain-design.md §5.3, §6.4, §6.7; E3.2): the ground drawn from the data worker's tiles. One
// pipeline compiled once; one shared grid mesh; an atlas of heights and weights in two texture arrays; an instance per
// drawn tile; one indexed, instanced draw. The vertex stage is S12's (test/spikes/terrain/s12/gpu.js): canonical
// positions, the edge rule on flagged edges, the morph toward the coarser level's midpoint, all from one call site.
//
// Frames (§6.7, I8): positions are relative to the camera's CELL, the camera's local position staying in its view
// matrix (Axion's floating origin). A column's base is its cell difference times L, so every vertex position is an
// exact f32 (a dyadic far below 2^24 ulps), and a vertex two tiles share is the same bits from either.

import type { NullGraph, RenderBatch, RenderPassNode } from '../../../core';
import { CAMERA_WGSL } from '../../../core/cameraLayout';
import type { ShadowSystem } from '../../shadows/ShadowSystem';
import { SHADOW_SAMPLING_WGSL, SHADOW_STRUCTS_WGSL, buildShadowBindingsWGSL } from '../../shadows/shadowShaders';
import type { Column, TerrainRecipe, Tile, TileKey } from '../types';
import { checkRecipe } from '../validate';
import { selectTiles, terrainRanges, type DrawnTile, type SelectReport, type TerrainView } from './select';

export interface TerrainDrawOptions {
    /** For N, K and L; the draw generates nothing. */
    readonly recipe: TerrainRecipe;
    /**
     * Atlas capacity in tiles, 64 to 1,024 and within the device's maxTextureArrayLayers (default 256: 4.6 MB of heights,
     * 4.3 MB of weights). A device init creates has the adapter's layers (1.3.3); WebGPU's default is 256.
     */
    readonly atlasTiles?: number;
    /** Metres per level, coarsest first, each the double of the next (§6.4). Default: terrainRanges(K), 64 m finest. */
    readonly ranges?: readonly number[];
    /** The outer share of each range given to the morph, 0.1 to 0.5 (0.3). */
    readonly morph?: number;
    /** Columns around the camera's drawn: (2R + 1)², R 0 to 15 (1, Axion's streaming radius). */
    readonly radius?: number;
    /**
     * Seconds over which a split made by a tile's arrival morphs in from its parent's surface, 0 to 2 (1.3.4, Axion's NG-35;
     * docs/terrain-streaming-requests-design.md §5). 0, the default, keeps 1.3.3's shaders, and such a split snaps. While a
     * split's children fade they are not split further, so a camera that slows refines a level at a time.
     */
    readonly arrivalMorph?: number;
    /** The game's look (Q7): terrainColor, and its own bindings (1.3.3). Default: four colours by the weights, lit by a fixed sun. */
    readonly material?: TerrainMaterial;
    /** The pass's color format, when it is not the engine's screen. */
    readonly targetFormat?: GPUTextureFormat;
    /** As the pass's (default 'depth24plus'). */
    readonly depthFormat?: GPUTextureFormat;
    /** 'position': write each pixel's cell-relative position to an rgba32float target, for EG2's check. */
    readonly debug?: 'position';
    /**
     * Receive this system's cascades (E3.3): the colour shader then defines fn terrainShadow(p: vec3f) -> f32 from
     * them (1 lit, 0 shadowed), which the default material uses and a game's terrainColor may call. Without it,
     * terrainShadow returns 1. The system's update(camera) and passes are the app's, as for any receiver.
     */
    readonly shadows?: ShadowSystem;
}

/**
 * The game's look (Q7; its bindings, Axion's NG-28, in 1.3.3: docs/terrain-requests-design.md). Declarations go at
 * `group`, in `bindings` or `wgsl`; each stays in the pipeline's layout whether terrainColor reads it or not, and
 * `entries` gives each one's resource. They are bound once, at create, and stay the caller's: write them through the
 * queue, and keep them alive while the draw is. The casters run no material.
 */
export interface TerrainMaterial {
    /** WGSL defining fn terrainColor(p: vec3f, n: vec3f, w: vec4f) -> vec3f. It may call fn terrainShadow(p: vec3f) -> f32. */
    readonly wgsl: string;
    /** WGSL emitted as it is before `wgsl`: the declarations at `group`, and their structs. */
    readonly bindings?: string;
    /** A resource for each binding declared at `group`, no more and no fewer. */
    readonly entries?: readonly GPUBindGroupEntry[];
    /** The declarations' bind group, 2 to device.limits.maxBindGroups − 1 (2). Groups 0 and 1 are the draw's. */
    readonly group?: number;
}

/**
 * `drawnTiles` is the selection's count. With a camera given to view() (1.3.4), `colorTiles` is how many of them the colour
 * batch draws and `casterTiles` how many each caster batch casts; without one, both are `drawnTiles`. `reused` (1.3.4)
 * is true when the last view() kept the selection before it, as it would have selected the same.
 */
export interface TerrainDrawStats {
    drawnTiles: number; residentTiles: number; morphingTiles: number; colorTiles: number; casterTiles: number[]; reused: boolean;
    /** With arrivalMorph (1.3.4): the splits fading in now, and those that found no room (256 fade at once) and snapped. */
    fading: number; unfaded: number;
}

/** What view() may also be given (1.3.4). */
export interface TerrainViewOptions {
    /**
     * The Camera the pass draws with this frame: its bufferData's viewProj (float 0), in the tiles' cell-relative frame.
     * Given, the colour batch draws only the tiles whose boxes meet its frustum, and each caster batch only those that
     * meet its cascade's volume as the ShadowSystem last fitted it, so call shadows.update(camera) before view(). Either
     * cull changes no pixel. Left out, every selected tile is drawn and cast, as in 1.3.3 (Axion's NG-34;
     * docs/terrain-streaming-requests-design.md §4).
     */
    readonly camera?: { readonly bufferData: ArrayLike<number> };
    /** Seconds, for the arrival morph (1.3.4): this frame's time. Default performance.now() / 1000; a film or a held instant gives its own. */
    readonly time?: number;
}

const DEFAULT_MATERIAL = `
fn terrainColor(p: vec3f, n: vec3f, w: vec4f) -> vec3f {
    let c = vec3f(0.31, 0.45, 0.20) * w.x + vec3f(0.46, 0.37, 0.26) * w.y + vec3f(0.43, 0.41, 0.39) * w.z + vec3f(0.92, 0.93, 0.95) * w.w;
    let l = max(dot(n, normalize(vec3f(0.4, 0.8, 0.3))), 0.0);
    return c * (0.35 + 0.65 * l * terrainShadow(p));
}`;
const MATERIAL_SIGNATURE = /fn\s+terrainColor\s*\(\s*p\s*:\s*vec3f\s*,\s*n\s*:\s*vec3f\s*,\s*w\s*:\s*vec4f\s*\)\s*->\s*vec3f/;
const STRIDE = 8;                     // words an instance: layer, level, i, j, edges, pad, x0, z0

type Mode = 'color' | 'position' | 'caster';

/** A ShadowSystem in the atlas path (atlasSize) has views, not cascades: the terrain casts and receives cascades only. */
const ATLAS_REFUSED = (who: string) => `${who} uses the shadow atlas (atlasSize); the terrain casts into and receives the cascades only, so give it a ShadowSystem without atlasSize.`;

/**
 * NG-28: a material's own bindings, checked before anything compiles (docs/terrain-requests-design.md §4.3). Comments
 * removed, every @group in its WGSL must be its group, and its entries must bind exactly the bindings it declares.
 * Returns the references that keep each declaration in the auto layout (`&` for a buffer), or null for none.
 */
function materialBindings(m: TerrainMaterial | undefined, maxBindGroups: number): { group: number; entries: readonly GPUBindGroupEntry[]; keep: string } | null {
    const g = m?.group ?? 2, top = maxBindGroups - 1, no = (why: string): never => { throw new RangeError(`TerrainDraw: material${why}`); };
    if (!(Number.isInteger(g) && g >= 2 && g <= top)) no(`.group ${g} must be a whole number from 2 to ${top} (device.limits.maxBindGroups − 1): groups 0 and 1 are the draw's.`);
    const code = `${m?.bindings ?? ''}\n${m?.wgsl ?? ''}`.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ' ');
    // (a group that is not a literal, @group(G), is refused here too: it is not the number g)
    for (const [, n] of code.matchAll(/@group\s*\(\s*([^)]*?)\s*\)/g)) if (+n !== g) no(` declares @group(${n}); its bindings must be at group ${g} (material.group).`);
    const decls = [...code.matchAll(/@(group|binding)\s*\(\s*(\d+)\s*\)\s*@(?:group|binding)\s*\(\s*(\d+)\s*\)\s*var\s*(<[^>]*>)?\s*(\w+)/g)]
        .map(d => ({ binding: +d[d[1] === 'group' ? 3 : 2], ref: (d[4] ? '&' : '') + d[5] }));
    const entries = m?.entries ?? [];
    if (!Array.isArray(entries)) no('.entries must be an array of GPUBindGroupEntry.');
    const want = decls.map(d => d.binding).sort((a, b) => a - b), got = entries.map(e => e.binding).sort((a, b) => a - b);
    if (want.length && !got.length) no(` declares bindings ${want.join(', ')} at group ${g} but gives no entries.`);
    if (got.length && !want.length) no(` gives entries but declares no binding at group ${g}.`);
    if (want.join() !== got.join()) no(`.entries bind ${got.join(', ')}; its declarations at group ${g} are ${want.join(', ')}.`);
    return decls.length ? { group: g, entries, keep: `if (false) { ${decls.map(d => `_ = ${d.ref};`).join(' ')} }` } : null;
}

/** NG-35: the regions fading in (box x0, z0, x1, z1; fading level, floor) and each tile's list of them, at group 1. */
const FADE_BINDINGS = `@group(1) @binding(7) var<storage, read> regions: array<vec4f>;
@group(1) @binding(8) var<storage, read> lists: array<u32>;
`;
/**
 * NG-35: the morph's floor from the regions this tile lists that hold C, at the level the vertex is computed at, their
 * boxes closed: a function of C and that level alone, so a vertex two tiles share gets the same floor from either.
 */
const FADE_MORPH = `var m = clamp((d - startOf(lev)) * invOf(lev), 0.0, 1.0);
for (var q = 0u; q < (t.pad & 255u); q++) { let r = lists[(t.pad >> 8u) + q] * 2u; let b = regions[r]; let f = regions[r + 1u];
if (u32(f.x) == lev && all(C.xz >= b.xy) && all(C.xz <= b.zw)) { m = max(m, f.y); } }
`;

function shader(mode: Mode, material: string, receive: boolean, bindings = '', keep = '', fade = false): string {
    return `${CAMERA_WGSL}
struct Inst { layer: u32, level: u32, i: u32, j: u32, edges: u32, pad: u32, x0: f32, z0: f32 };
struct TerrainU { local: vec3f, baseY: f32, sK: f32, N: u32, K: u32, QK: u32, starts: array<vec4f, 3>, inv: array<vec4f, 3> };
@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var<storage, read> insts: array<Inst>;
@group(1) @binding(0) var<uniform> T: TerrainU;
@group(1) @binding(1) var heights: texture_2d_array<f32>;
${fade ? FADE_BINDINGS : ''}${mode === 'caster' ? '' : '@group(1) @binding(2) var weights: texture_2d_array<f32>;\n'}
fn startOf(k: u32) -> f32 { return T.starts[k / 4u][k % 4u]; }
fn invOf(k: u32) -> f32 { return T.inv[k / 4u][k % 4u]; }
fn heightAt(t: Inst, a: i32, b: i32) -> f32 { return textureLoad(heights, vec2i(a + 1, b + 1), i32(t.layer), 0).x - T.baseY; }

// the canonical unmorphed vertex at the tile's own grid indices (a, b), relative to the camera's cell: exact in f32
fn canon(t: Inst, a: i32, b: i32) -> vec3f {
    let sh = T.K - t.level;
    let fx = (t.i * T.N + u32(a)) << sh;
    let fz = (t.j * T.N + u32(b)) << sh;
    return vec3f(t.x0 + f32(fx) * T.sK, heightAt(t, a, b), t.z0 + f32(fz) * T.sK);
}

struct V { p: vec3f, a: i32, b: i32 };

// §6.4: on a flagged edge the coarser tile's computation (its level, its morph; odd vertices onto the even one below),
// elsewhere the tile's own; an odd vertex morphs toward the midpoint of the coarser edge it splits, along x, along z,
// or along the cut (a + 1, b − 1)–(a − 1, b + 1). One call site, so a vertex on a shared edge runs the same instructions
// on the same numbers from either side.
fn vertexAt(t: Inst, a: i32, b: i32) -> V {
    let N = i32(T.N);
    let e = t.edges;
    let onW = a == 0 && (e & 1u) != 0u;
    let onE = a == N && (e & 2u) != 0u;
    let onS = b == 0 && (e & 4u) != 0u;
    let onN = b == N && (e & 8u) != 0u;
    var aa = a; var bb = b; var stride = 1; var lev = t.level;
    if (t.level > 0u && (onW || onE || onS || onN)) {
        // (a corner on two flagged edges needs nothing more: its indices are 0 or N, both even)
        if (onW || onE) { if ((bb & 1) == 1) { bb = bb - 1; } } else { if ((aa & 1) == 1) { aa = aa - 1; } }
        stride = 2; lev = t.level - 1u;
    }
    let sh = t.level - lev;
    let ga = (t.i * T.N + u32(aa)) >> sh;
    let gb = (t.j * T.N + u32(bb)) >> sh;
    let C = canon(t, aa, bb);
    let ox = (ga & 1u) == 1u;
    let oz = (gb & 1u) == 1u;
    var out: V; out.a = aa; out.b = bb; out.p = C;
    if (lev == 0u || (!ox && !oz)) { return out; }
    var A: vec3f; var B: vec3f;
    if (ox && !oz) { A = canon(t, aa - stride, bb); B = canon(t, aa + stride, bb); }
    else if (!ox && oz) { A = canon(t, aa, bb - stride); B = canon(t, aa, bb + stride); }
    else { A = canon(t, aa + stride, bb - stride); B = canon(t, aa - stride, bb + stride); }
    let d = length(C - T.local);
${fade ? FADE_MORPH : '    let m = clamp((d - startOf(lev)) * invOf(lev), 0.0, 1.0);\n'}    out.p = C + ((A + B) * 0.5 - C) * m;
    return out;
}

${mode === 'caster' ? `
// a cascade's caster: the main view's tiles, flags and morph (T.local is the main camera's), the cascade's camera
@vertex fn vs_main(@location(0) ab: vec2u, @builtin(instance_index) ii: u32) -> @builtin(position) vec4f {
    let v = vertexAt(insts[ii], i32(ab.x), i32(ab.y));
    return camera.viewProj * vec4f(v.p, 1.0);
}` : `
struct Out { @builtin(position) clip: vec4f, @location(0) p: vec3f, @location(1) n: vec3f, @location(2) w: vec4f };

@vertex fn vs_main(@location(0) ab: vec2u, @builtin(instance_index) ii: u32) -> Out {
    let t = insts[ii];
    let v = vertexAt(t, i32(ab.x), i32(ab.y));
    // the normal from the tile's own samples either side (the halo at its border); the weights at the vertex used
    let s = T.sK * f32(1u << (T.K - t.level));
    let n = normalize(vec3f(heightAt(t, v.a - 1, v.b) - heightAt(t, v.a + 1, v.b), 2.0 * s, heightAt(t, v.a, v.b - 1) - heightAt(t, v.a, v.b + 1)));
    var o: Out;
    o.clip = camera.viewProj * vec4f(v.p, 1.0);
    o.p = v.p;
    o.n = n;
    o.w = textureLoad(weights, vec2i(v.a, v.b), i32(t.layer), 0);
    return o;
}
${receive ? SHADOW_STRUCTS_WGSL + buildShadowBindingsWGSL(1, 3) + SHADOW_SAMPLING_WGSL + '\nfn terrainShadow(p: vec3f) -> f32 { return sampleShadow(p); }' : 'fn terrainShadow(p: vec3f) -> f32 { return 1.0; }'}

${bindings ? `${bindings}\n\n` : ''}${material}

@fragment fn fs_main(i: Out) -> @location(0) vec4f {
    ${receive ? '// the receiver bindings stay in the auto layout whatever the material does (a reference is enough; it never runs)\n    if (false) { _ = terrainShadow(i.p); }\n    ' : ''}${keep ? `${keep}\n    ` : ''}${mode === 'position' ? 'return vec4f(i.p, 1.0);' : 'return vec4f(terrainColor(i.p, normalize(i.n), i.w), 1.0);'}
}`}
`;
}

/** The shared grid: (N + 1)² vertices as (a, b), and 6N² indices cut from (a + 1, b) to (a, b + 1) (§6.3), facing up. */
function grid(N: number): { vertices: Uint16Array; indices: Uint16Array } {
    const side = N + 1, vertices = new Uint16Array(side * side * 2), indices = new Uint16Array(6 * N * N);
    for (let b = 0; b < side; b++) for (let a = 0; a < side; a++) { vertices[(b * side + a) * 2] = a; vertices[(b * side + a) * 2 + 1] = b; }
    let q = 0;
    for (let b = 0; b < N; b++) for (let a = 0; a < N; a++) {
        const v00 = b * side + a, v10 = v00 + 1, v01 = v00 + side, v11 = v01 + 1;
        indices[q++] = v00; indices[q++] = v01; indices[q++] = v10;     // the lower triangle, counter-clockwise from above
        indices[q++] = v11; indices[q++] = v10; indices[q++] = v01;     // the upper
    }
    return { vertices, indices };
}

/** NG-35: at most this many regions fade at once (an arrival past it snaps), and a tile lists at most 8 (§5.3). */
const MAX_REGIONS = 256, MAX_LISTED = 8;

/** Codes by column (x, then z: a Map compares bigints by value), the last column looked up remembered. */
class ColumnCodes {
    private readonly map = new Map<bigint, Map<bigint, Set<number>>>();
    private lx: bigint | null = null; private lz: bigint | null = null; private last: Set<number> | undefined;
    private find(x: bigint, z: bigint): Set<number> | undefined {
        if (x !== this.lx || z !== this.lz) { this.lx = x; this.lz = z; this.last = this.map.get(x)?.get(z); }
        return this.last;
    }
    has(c: Column, code: number): boolean { return this.find(c.x, c.z)?.has(code) ?? false; }
    hasColumn(c: Column): boolean { return this.find(c.x, c.z) !== undefined; }
    add(c: Column, code: number): void {
        let set = this.find(c.x, c.z);
        if (!set) {
            let byZ = this.map.get(c.x);
            if (!byZ) this.map.set(c.x, byZ = new Map());
            byZ.set(c.z, set = new Set());
            this.last = set;
        }
        set.add(code);
    }
    forEach(f: (x: bigint, z: bigint, code: number) => void): void { for (const [x, byZ] of this.map) for (const [z, set] of byZ) for (const code of set) f(x, z, code); }
}

/** NG-35: a split fading in: its node (the children fade, at its level + 1) and the time it began. */
interface Region { readonly x: bigint; readonly z: bigint; readonly level: number; readonly i: number; readonly j: number; readonly t0: number }
interface Fade {
    readonly seconds: number; readonly regionsBuffer: GPUBuffer; readonly listsBuffer: GPUBuffer;
    /** In their buffer order, fixed between selections. */
    regions: Region[];
    /** The regions' nodes, and the nodes drawn whole in range at the last selection (SelectReport.waiting). */
    nodes: ColumnCodes; waiting: ColumnCodes;
    /** Each region: its box (cell-relative), its fading level and its floor; and each tile's list, MAX_LISTED words a tile. */
    readonly data: Float32Array; readonly lists: Uint32Array;
    unfaded: number;
}
const nodesOf = (regions: readonly Region[]) => { const c = new ColumnCodes(); for (const g of regions) c.add(g, tileCode(g.level, g.i, g.j)); return c; };

/** A column's resident tiles by tileCode, and the bounds of their heights (NG-36: no string built a lookup). */
interface ResidentColumn { readonly tiles: Map<number, { slot: number; tile: Tile }>; readonly range: [number, number] }
const tileCode = (level: number, i: number, j: number) => (level * 256 + i) * 256 + j;

export class TerrainDraw {
    readonly stats: TerrainDrawStats = { drawnTiles: 0, residentTiles: 0, morphingTiles: 0, colorTiles: 0, casterTiles: [], reused: false, fading: 0, unfaded: 0 };
    /** NG-35, with arrivalMorph: the regions fading in. */
    private fade: Fade | null = null;
    /**
     * The colour batch (1.3.3, NG-28), in its pass's `batches`: an engine may move it within that array to order it
     * among its own. Its pipeline, buffers and bind groups are the draw's, and destroy() removes it.
     */
    readonly batch: RenderBatch;
    /** The resident tiles by column x, then z (a Map compares bigints by value), then tileCode. */
    private readonly byColumn = new Map<bigint, Map<bigint, ResidentColumn>>();
    private residentCount = 0;
    private readonly free: number[] = [];
    /** NG-36: bumped by every change of the resident tiles; a kept selection holds only at the version it was made at. */
    private version = 0;
    /** NG-36: the last selection, its camera, its margin (SelectReport) and its instance count. */
    private last: { x: bigint; y: bigint; z: bigint; lx: number; ly: number; lz: number; margin: number; version: number; tiles: DrawnTile[]; n: number } | null = null;
    /** Whether the last view() wrote every instance to every batch (no camera): then a kept selection writes none. */
    private wroteAll = false;
    /** NG-39: the ranges as scaled (setRangeScale), and their morph starts in f32 as the vertex stage reads them. */
    private scaled: readonly number[];
    private readonly starts = new Float32Array(12);
    private readonly instData: ArrayBuffer;
    private readonly words: Uint32Array; private readonly floats: Float32Array;
    /** NG-34: each written tile's box (x0, x1, y0, y1, z0, z1, cell-relative), and the culled instances, one view at a time. */
    private boxes: Float64Array | null = null;
    private kept: { words: Uint32Array; floats: Float32Array } | null = null;
    private readonly planes = new Float64Array(24);
    private readonly uniform = new ArrayBuffer(128);
    private destroyed = false;
    private casting: { shadows: ShadowSystem; batches: { pass: RenderPassNode; batch: RenderBatch }[]; ready: Promise<void> } | null = null;

    private constructor(private readonly engine: NullGraph, private readonly pass: RenderPassNode, batch: RenderBatch,
        private readonly r: TerrainRecipe, private readonly capacity: number, private readonly baseRanges: readonly number[], private readonly morph: number,
        private readonly radius: number, private readonly heights: GPUTexture, private readonly weightsTex: GPUTexture,
        private readonly ubo: GPUBuffer, private readonly owned: GPUBuffer[],
        private readonly vbo: GPUBuffer, private readonly ibo: GPUBuffer, private readonly indexCount: number) {
        this.batch = batch;
        this.scaled = Object.freeze([...baseRanges]);
        for (let s = capacity - 1; s >= 0; s--) this.free.push(s);
        this.instData = new ArrayBuffer(capacity * STRIDE * 4);
        this.words = new Uint32Array(this.instData); this.floats = new Float32Array(this.instData);
    }

    /** Compiles the pipeline once (1.3.1's compileRenderPipelineAsync) and makes the atlas, the grid and the batch. */
    static async create(engine: NullGraph, pass: RenderPassNode, options: TerrainDrawOptions): Promise<TerrainDraw> {
        const r = checkRecipe(options.recipe), device = engine.device, N = r.tileQuads, K = r.finestLevel, L = r.cellSize;
        const capacity = options.atlasTiles ?? 256, morph = options.morph ?? 0.3, radius = options.radius ?? 1;
        const ranges = options.ranges ?? terrainRanges(K);
        const limit = device.limits.maxTextureArrayLayers;
        if (!(Number.isInteger(capacity) && capacity >= 64 && capacity <= 1024)) throw new RangeError(`TerrainDraw: atlasTiles ${capacity} is not an integer from 64 to 1024.`);
        if (capacity > limit) throw new RangeError(`TerrainDraw: atlasTiles ${capacity} is above this device's maxTextureArrayLayers (${limit}). init raises it to the adapter's unless autoNegotiate is false; an adopted device must ask for it.`);
        if (!(morph >= 0.1 && morph <= 0.5)) throw new RangeError(`TerrainDraw: morph ${morph} is not in [0.1, 0.5].`);
        if (!Array.isArray(ranges) || ranges.length !== K + 1 || ranges.some((x, k) => !(x > 0) || (k > 0 && x * 2 !== ranges[k - 1]))) {
            throw new RangeError(`TerrainDraw: ranges must be ${K + 1} positive numbers, coarsest first, each the double of the next.`);
        }
        if (!(Number.isInteger(radius) && radius >= 0 && radius <= 15)) throw new RangeError(`TerrainDraw: radius ${radius} is not an integer from 0 to 15.`);
        const arrival = options.arrivalMorph ?? 0;
        if (!(arrival >= 0 && arrival <= 2)) throw new RangeError(`TerrainDraw: arrivalMorph ${arrival} is not from 0 to 2 seconds.`);
        const material = options.material?.wgsl ?? DEFAULT_MATERIAL;
        if (!MATERIAL_SIGNATURE.test(material)) throw new RangeError('TerrainDraw: material WGSL does not define fn terrainColor(p: vec3f, n: vec3f, w: vec4f) -> vec3f.');
        const own = materialBindings(options.material, device.limits.maxBindGroups ?? 4);
        if (options.shadows?.isAtlas) throw new RangeError(ATLAS_REFUSED('TerrainDraw: options.shadows'));

        const pipeline = await engine.compileRenderPipelineAsync(pass, {
            label: options.debug ? 'terrain (positions)' : 'terrain', cullMode: 'back',
            shaderCode: shader(options.debug === 'position' ? 'position' : 'color', material, !!options.shadows, options.material?.bindings, own?.keep, arrival > 0),
            vertexLayouts: [{ arrayStride: 4, attributes: [{ shaderLocation: 0, offset: 0, format: 'uint16x2' }] }],
            ...(options.targetFormat ? { targetFormat: options.targetFormat } : {}), ...(options.depthFormat ? { depthFormat: options.depthFormat } : {}),
        });
        const batch = engine.createBatch(pass, { pipeline, label: 'terrain', strideFloats: STRIDE, maxInstances: capacity });
        const g = grid(N);
        const vbo = device.createBuffer({ label: 'terrain grid vertices', size: g.vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
        const ibo = device.createBuffer({ label: 'terrain grid indices', size: g.indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
        device.queue.writeBuffer(vbo, 0, g.vertices as Uint16Array<ArrayBuffer>); device.queue.writeBuffer(ibo, 0, g.indices as Uint16Array<ArrayBuffer>);
        engine.setBatchGeometry(batch, vbo, ibo, g.indices.length, 'uint16');
        const heights = device.createTexture({ label: 'terrain heights', size: [N + 3, N + 3, capacity], format: 'r32float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
        const weights = device.createTexture({ label: 'terrain weights', size: [N + 1, N + 1, capacity], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
        const ubo = device.createBuffer({ label: 'terrain uniforms', size: 128, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        const owned = [vbo, ibo, ubo];
        let fade: Fade | null = null;
        if (arrival > 0) {
            const regionsBuffer = device.createBuffer({ label: 'terrain regions', size: MAX_REGIONS * 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
            const listsBuffer = device.createBuffer({ label: 'terrain region lists', size: capacity * MAX_LISTED * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
            owned.push(regionsBuffer, listsBuffer);
            fade = { seconds: arrival, regionsBuffer, listsBuffer, regions: [], nodes: new ColumnCodes(), waiting: new ColumnCodes(),
                data: new Float32Array(MAX_REGIONS * 8), lists: new Uint32Array(capacity * MAX_LISTED), unfaded: 0 };
        }
        engine.setRenderPassBindGroup(batch, [
            { binding: 0, resource: { buffer: ubo } },
            { binding: 1, resource: heights.createView({ dimension: '2d-array' }) },
            { binding: 2, resource: weights.createView({ dimension: '2d-array' }) },
            ...(options.shadows ? options.shadows.receiverEntries(3) : []),
            ...(fade ? [{ binding: 7, resource: { buffer: fade.regionsBuffer } }, { binding: 8, resource: { buffer: fade.listsBuffer } }] : []),
        ], 1);
        if (own) {
            // an empty group below the material's, so that none is left unset; then the caller's entries, as they are
            for (let k = 2; k < own.group; k++) engine.setRenderPassBindGroup(batch, [], k);
            engine.setRenderPassBindGroup(batch, [...own.entries], own.group);
        }
        const d = new TerrainDraw(engine, pass, batch, r, capacity, ranges, morph, radius, heights, weights, ubo, owned, vbo, ibo, g.indices.length);
        d.fade = fade;
        const dv = new DataView(d.uniform);
        dv.setFloat32(16, L / ((1 << K) * N), true); dv.setUint32(20, N, true); dv.setUint32(24, K, true); dv.setUint32(28, (1 << K) * N, true);
        d.bands();
        engine.updateBatchData(batch, d.floats.subarray(0, 0), 0);
        return d;
    }

    /**
     * The ranges the draw selects with, coarsest first: create's, times the scale (1.3.4). Frozen; a streamer that calls
     * selectTiles itself gives it these, so that the two agree.
     */
    get ranges(): readonly number[] { return this.scaled; }

    /**
     * Scales the ranges and their morph bands (1.3.4, Axion's NG-39; docs/terrain-streaming-requests-design.md §6.3): from
     * 1/8 to 8 times the ranges create was given. The next view() selects with them and writes the bands to the GPU.
     * Every morphing vertex then moves at once, by about Δs / (s · morph) of its half-sample offset, so change it a little
     * a frame (1 to 2%). Finer ranges need finer tiles resident: draw.ranges gives a streamer the ranges to ask for.
     */
    setRangeScale(scale: number): void {
        this.alive();
        if (!(scale >= 0.125 && scale <= 8)) throw new RangeError(`TerrainDraw.setRangeScale: ${scale} is not from 1/8 to 8.`);
        this.scaled = Object.freeze(this.baseRanges.map(range => range * scale));
        this.bands();
        this.version++;
    }

    /** The morph bands in f32, as the vertex stage reads them, into the uniform: start_k = r_k (1 − morph), inv_k = 1 / (r_k − start_k). */
    private bands(): void {
        const f = Math.fround, ranges = this.scaled, dv = new DataView(this.uniform);
        for (let k = 0; k < 12; k++) {
            const start = k < ranges.length ? f(ranges[k] * (1 - this.morph)) : 0, inv = k < ranges.length ? f(1 / f(ranges[k] - start)) : 0;
            this.starts[k] = start;
            dv.setFloat32(32 + k * 4, start, true); dv.setFloat32(80 + k * 4, inv, true);
        }
    }

    /** Copies a finest-or-coarser tile's heights and weights into an atlas layer; the same key again replaces it in place. */
    setTile(tile: Tile): void {
        this.alive();
        const N = this.r.tileQuads, K = this.r.finestLevel, k = tile.key;
        if (!(tile.heights instanceof Float32Array) || tile.heights.length !== (N + 3) * (N + 3) || !(tile.weights instanceof Uint8Array) || tile.weights.length !== (N + 1) * (N + 1) * 4) {
            throw new RangeError(`TerrainDraw.setTile: tile (${k.i}, ${k.j}) at level ${k.level} is not a tile of this recipe (N = ${N}).`);
        }
        if (!(Number.isInteger(k.level) && k.level >= 0 && k.level <= K && k.i >= 0 && k.j >= 0 && k.i < 1 << k.level && k.j < 1 << k.level)) {
            throw new RangeError(`TerrainDraw.setTile: tile (${k.i}, ${k.j}) is outside level ${k.level}'s grid (0 to ${K}).`);
        }
        // (BigInt: a column given in numbers finds the same tiles, as 1.3.3's string keys did)
        const cx = BigInt(k.column.x), cz = BigInt(k.column.z), code = tileCode(k.level, k.i, k.j);
        let byZ = this.byColumn.get(cx), col = byZ?.get(cz), entry = col?.tiles.get(code);
        if (!entry) {
            const slot = this.free.pop();
            if (slot === undefined) throw new RangeError(`TerrainDraw: the atlas holds ${this.capacity} tiles; raise atlasTiles or shorten the ranges.`);
            entry = { slot, tile };
            if (!col) {
                col = { tiles: new Map(), range: [tile.min, tile.max] };
                if (!byZ) this.byColumn.set(cx, byZ = new Map());
                byZ.set(cz, col);
            }
            col.tiles.set(code, entry);
            this.residentCount++;
        } else entry.tile = tile;
        const q = this.engine.device.queue;
        q.writeTexture({ texture: this.heights, origin: [0, 0, entry.slot] }, tile.heights as Float32Array<ArrayBuffer>, { bytesPerRow: (N + 3) * 4, rowsPerImage: N + 3 }, [N + 3, N + 3, 1]);
        q.writeTexture({ texture: this.weightsTex, origin: [0, 0, entry.slot] }, tile.weights as Uint8Array<ArrayBuffer>, { bytesPerRow: (N + 1) * 4, rowsPerImage: N + 1 }, [N + 1, N + 1, 1]);
        // the column's height bounds only widen as tiles come, as in 1.3.3 (a tile replaced in place included)
        col!.range[0] = Math.min(col!.range[0], tile.min); col!.range[1] = Math.max(col!.range[1], tile.max);
        this.stats.residentTiles = this.residentCount;
        this.version++;
    }

    /** Frees a tile's atlas layer. Call view() after the frame's setTile and removeTile calls: it draws only resident tiles. */
    removeTile(key: TileKey): void {
        this.alive();
        const cx = BigInt(key.column.x), cz = BigInt(key.column.z), code = tileCode(key.level, key.i, key.j);
        const byZ = this.byColumn.get(cx), col = byZ?.get(cz), entry = col?.tiles.get(code);
        if (!byZ || !col || !entry) return;
        col.tiles.delete(code);
        this.free.push(entry.slot);
        this.residentCount--;
        if (col.tiles.size === 0) { byZ.delete(cz); if (byZ.size === 0) this.byColumn.delete(cx); }
        else {
            // the column's bounds over the tiles left, as in 1.3.3
            let lo = Infinity, hi = -Infinity;
            for (const e of col.tiles.values()) { lo = Math.min(lo, e.tile.min); hi = Math.max(hi, e.tile.max); }
            col.range[0] = lo; col.range[1] = hi;
        }
        this.stats.residentTiles = this.residentCount;
        this.version++;
    }

    /**
     * Selects, balances and flags this frame's tiles from the camera (§6.4), and writes their instances. With
     * `options.camera` (1.3.4), the colour batch gets the tiles in its frustum and each caster batch those in its cascade.
     * The selection is kept (1.3.4, NG-36) while it would be the same: no tile come or gone since, the same cell, and the
     * camera within its margin (SelectReport). Then the same array is returned, and without a camera no instance is
     * written again.
     */
    view(cameraCell: { readonly x: bigint; readonly y: bigint; readonly z: bigint }, cameraLocal: readonly [number, number, number], options?: TerrainViewOptions): DrawnTile[] {
        this.alive();
        const r = this.r, L = r.cellSize, K = r.finestLevel, view: TerrainView = { cell: cameraCell, x: cameraLocal[0], y: cameraLocal[1], z: cameraLocal[2] };
        const last = this.last, camera = options?.camera, fade = this.fade, now = options?.time ?? performance.now() / 1000;
        // NG-35: a region whose time is up ends; its children may split now, so the selection is made again
        if (fade && fade.regions.some(g => now - g.t0 >= fade.seconds)) {
            fade.regions = fade.regions.filter(g => now - g.t0 < fade.seconds);
            fade.nodes = nodesOf(fade.regions);
            this.version++;
        }
        // distance to a box changes no faster than the camera moves, so within the margin no decision can change (exact)
        const kept = last !== null && last.version === this.version && last.x === cameraCell.x && last.y === cameraCell.y && last.z === cameraCell.z
            && Math.hypot(view.x - last.lx, view.y - last.ly, view.z - last.lz) < last.margin - L * 2 ** -40;
        let tiles: DrawnTile[], n = 0;
        if (kept) { tiles = last.tiles; n = last.n; }
        else {
            // the column last looked up: selectTiles asks column by column, and the tiles come out by column
            let colX: bigint | null = null, colZ: bigint | null = null, col: ResidentColumn | undefined;
            const columnOf = (c: Column) => { if (c.x !== colX || c.z !== colZ) { colX = c.x; colZ = c.z; col = this.byColumn.get(c.x)?.get(c.z); } return col; };
            // NG-35: the nodes drawn whole in range are noted; a child of a fading node, or of a node noted at the last
            // selection (which may split now), is drawn whole, so that a level comes at a time
            const waited = new ColumnCodes();
            const report: SelectReport = fade ? {
                margin: Infinity,
                waiting: (c, level, i, j) => waited.add(c, tileCode(level, i, j)),
                whole: (c, level, i, j) => level > 0 && (fade.nodes.has(c, tileCode(level - 1, i >> 1, j >> 1)) || fade.waiting.has(c, tileCode(level - 1, i >> 1, j >> 1))),
            } : { margin: Infinity };
            tiles = selectTiles({ cellSize: L, finestLevel: K, ranges: this.scaled, radius: this.radius }, view,
                (column, level, i, j) => columnOf(column)?.tiles.has(tileCode(level, i, j)) ?? false,
                column => columnOf(column)?.range ?? [0, 0], report);
            if (fade) this.arrivals(fade, tiles, waited, cameraCell, now);
            let listed = 0;
            // the instances, and each tile's box for the culls, written once a selection
            const w = this.words, f = this.floats, box = (this.boxes ??= new Float64Array(this.capacity * 6)), baseY = Number(cameraCell.y) * L;
            for (const t of tiles) {
                const entry = (columnOf(t.column) as ResidentColumn).tiles.get(tileCode(t.level, t.i, t.j)) as { slot: number; tile: Tile }, o = n * STRIDE;
                const T = L / (1 << t.level), x0 = t.dx * L + t.i * T, z0 = t.dz * L + t.j * T, b = n * 6;
                // NG-35: the regions at this tile's level or the one above (its flagged edges) whose closed boxes meet its own
                let regionList = 0;
                if (fade && fade.regions.length) {
                    const first = listed, data = fade.data;
                    for (let q = 0; q < fade.regions.length && listed - first < MAX_LISTED; q++) {
                        const at = q * 8, level = data[at + 4];
                        if ((level === t.level || level === t.level - 1) && data[at] <= x0 + T && x0 <= data[at + 2] && data[at + 1] <= z0 + T && z0 <= data[at + 3]) fade.lists[listed++] = q;
                    }
                    regionList = (first << 8) | (listed - first);
                }
                w[o] = entry.slot; w[o + 1] = t.level; w[o + 2] = t.i; w[o + 3] = t.j; w[o + 4] = t.edges; w[o + 5] = regionList;
                f[o + 6] = t.dx * L; f[o + 7] = t.dz * L;
                // the heights as the vertex stage makes them (height − baseY in f32); every side padded for the f32 rounding
                // of that and of the clip transform, about 2^-20 of the values (the vertices' x and z are exact)
                const lo = entry.tile.min - baseY, hi = entry.tile.max - baseY;
                const pad = 1e-3 + (Math.abs(x0) + Math.abs(z0) + T + Math.abs(lo) + Math.abs(hi) + Math.abs(baseY)) * 2 ** -20;
                box[b] = x0 - pad; box[b + 1] = x0 + T + pad; box[b + 2] = lo - pad; box[b + 3] = hi + pad; box[b + 4] = z0 - pad; box[b + 5] = z0 + T + pad;
                n++;
            }
            if (fade && listed) this.engine.device.queue.writeBuffer(fade.listsBuffer, 0, fade.lists.buffer, 0, listed * 4);
            this.last = { x: cameraCell.x, y: cameraCell.y, z: cameraCell.z, lx: view.x, ly: view.y, lz: view.z, margin: report.margin, version: this.version, tiles, n };
            this.wroteAll = false;
        }
        if (fade) {
            // each region's floor this frame: 1 at its start, easing to 0 over arrivalMorph seconds
            const count = fade.regions.length;
            for (let q = 0; q < count; q++) {
                const x = Math.min(1, Math.max(0, (now - fade.regions[q].t0) / fade.seconds));
                fade.data[q * 8 + 5] = 1 - x * x * (3 - 2 * x);
            }
            if (count) this.engine.device.queue.writeBuffer(fade.regionsBuffer, 0, fade.data.buffer, 0, count * 32);
            this.stats.fading = count; this.stats.unfaded = fade.unfaded;
        }
        // the camera's cell base in y: exact as an f32 while |cell.y|·L stays below 2^24 m; beyond, the ground is far out of reach
        const dv = new DataView(this.uniform);
        dv.setFloat32(0, view.x, true); dv.setFloat32(4, view.y, true); dv.setFloat32(8, view.z, true);
        dv.setFloat32(12, Number(cameraCell.y) * L, true);
        this.engine.device.queue.writeBuffer(this.ubo, 0, this.uniform);
        // morphing: its farthest corner lies past its level's morph start (a level-0 tile has nothing to morph to)
        let morphing = 0;
        for (const t of tiles) {
            if (t.level === 0) continue;
            const T = L / (1 << t.level), x0 = t.dx * L - view.x + t.i * T, z0 = t.dz * L - view.z + t.j * T;
            const fx = Math.max(Math.abs(x0), Math.abs(x0 + T)), fz = Math.max(Math.abs(z0), Math.abs(z0 + T));
            if (Math.sqrt(fx * fx + fz * fz) > this.starts[t.level]) morphing++;
        }
        const f = this.floats, casters = this.casting?.batches ?? [], counts = this.stats.casterTiles;
        counts.length = casters.length;
        if (!camera) {
            if (!(kept && this.wroteAll)) {
                this.engine.updateBatchData(this.batch, f.subarray(0, n * STRIDE), n);
                for (const c of casters) this.engine.updateBatchData(c.batch, f.subarray(0, n * STRIDE), n);
            }
            counts.fill(n);
            this.stats.colorTiles = n;
            this.wroteAll = true;
        } else {
            // writeBuffer copies at the call, so one scratch array serves each view in turn
            this.stats.colorTiles = this.cull(camera.bufferData, n, this.batch);
            const fitted = this.casting?.shadows.fittedCascades ?? null;
            for (let k = 0; k < casters.length; k++) {
                const cascade = fitted?.[k];
                if (cascade) counts[k] = this.cull(cascade.viewData, n, casters[k].batch);
                else { this.engine.updateBatchData(casters[k].batch, f.subarray(0, n * STRIDE), n); counts[k] = n; }
            }
            this.wroteAll = false;
        }
        this.stats.drawnTiles = n; this.stats.morphingTiles = morphing; this.stats.reused = kept;
        return tiles;
    }

    /**
     * NG-35, after a selection: a region whose node is no longer split ends; a node drawn whole in range at the last
     * selection and split now begins one, at `now`; then each region's box relative to the camera's cell and its fading
     * level, for the lists and the vertex stage.
     */
    private arrivals(fade: Fade, tiles: readonly DrawnTile[], waited: ColumnCodes, cell: { readonly x: bigint; readonly z: bigint }, now: number): void {
        const leaves = new ColumnCodes();
        for (const t of tiles) leaves.add(t.column, tileCode(t.level, t.i, t.j));
        // split: in a column of the selection, and no leaf at the node or above it
        const split = (c: Column, level: number, i: number, j: number): boolean => {
            if (!leaves.hasColumn(c)) return false;
            for (let q = level; q >= 0; q--) if (leaves.has(c, tileCode(q, i >> (level - q), j >> (level - q)))) return false;
            return true;
        };
        const regions = fade.regions.filter(g => split(g, g.level, g.i, g.j)), nodes = nodesOf(regions);
        fade.waiting.forEach((x, z, code) => {
            const level = code >> 16, i = (code >> 8) & 255, j = code & 255, c = { x, z };
            if (!split(c, level, i, j) || nodes.has(c, code)) return;
            if (regions.length >= MAX_REGIONS) { fade.unfaded++; return; }
            regions.push({ x, z, level, i, j, t0: now });
            nodes.add(c, code);
        });
        fade.regions = regions; fade.nodes = nodes; fade.waiting = waited;
        const L = this.r.cellSize, data = fade.data;
        regions.forEach((g, q) => {
            const T = L / (1 << g.level), x0 = Number(g.x - cell.x) * L + g.i * T, z0 = Number(g.z - cell.z) * L + g.j * T;
            data[q * 8] = x0; data[q * 8 + 1] = z0; data[q * 8 + 2] = x0 + T; data[q * 8 + 3] = z0 + T; data[q * 8 + 4] = g.level + 1;
        });
    }

    /**
     * NG-34: writes to `batch` the first `n` instances whose boxes meet the clip volume of the column-major view-projection
     * `m` (WebGPU's: −w ≤ x, y ≤ w and 0 ≤ z ≤ w), in their order; returns how many. A box is out when its corner farthest
     * along a plane's normal is behind that plane, which keeps every box that meets the volume.
     */
    private cull(m: ArrayLike<number>, n: number, batch: RenderBatch): number {
        // the six planes from m's rows r0..r3 (Gribb–Hartmann), coefficient k from column k: r3 ± r0, r3 ± r1, r2, r3 − r2
        const P = this.planes;
        for (let k = 0; k < 4; k++) {
            const r0 = +m[k * 4], r1 = +m[k * 4 + 1], r2 = +m[k * 4 + 2], r3 = +m[k * 4 + 3];
            P[k] = r3 + r0; P[4 + k] = r3 - r0; P[8 + k] = r3 + r1; P[12 + k] = r3 - r1; P[16 + k] = r2; P[20 + k] = r3 - r2;
        }
        const kept = (this.kept ??= (() => { const words = new Uint32Array(this.capacity * STRIDE); return { words, floats: new Float32Array(words.buffer) }; })());
        const box = this.boxes as Float64Array, src = this.words;
        let c = 0;
        outer: for (let q = 0; q < n; q++) {
            const b = q * 6;
            for (let p = 0; p < 24; p += 4) {
                const a = P[p], e = P[p + 1], g = P[p + 2];
                if (a * (a >= 0 ? box[b + 1] : box[b]) + e * (e >= 0 ? box[b + 3] : box[b + 2]) + g * (g >= 0 ? box[b + 5] : box[b + 4]) + P[p + 3] < 0) continue outer;
            }
            kept.words.set(src.subarray(q * STRIDE, q * STRIDE + STRIDE), c * STRIDE);
            c++;
        }
        this.engine.updateBatchData(batch, kept.floats.subarray(0, c * STRIDE), c);
        return c;
    }

    /**
     * Casts into a ShadowSystem's cascades (E3.3, §6.7): one depth-only pipeline compiled once, a batch in each
     * cascade's pass with that cascade's camera, and every frame the main view's tiles, flags and morph, so shadows
     * and colour agree on the ground's shape. Casters are not culled to a cascade: the whole resident cover casts,
     * off-screen tiles included. Against acne, a depth bias (in the depth format's units) and a slope factor: the
     * defaults hold on their own, with no receiver bias (EG6), as a second guard beside the system's own.
     * Once per draw; destroy() removes the batches.
     */
    async casters(shadows: ShadowSystem, depthBias = 8, slopeScale = 3): Promise<void> {
        this.alive();
        if (shadows.isAtlas) throw new RangeError(ATLAS_REFUSED('TerrainDraw.casters: this ShadowSystem'));
        if (this.casting) {
            // idempotent, also while the first call's pipeline compiles
            if (this.casting.shadows === shadows) return this.casting.ready;
            throw new RangeError('TerrainDraw.casters: it already casts into another ShadowSystem; destroy this draw or use a second one.');
        }
        const casting = { shadows, batches: [] as { pass: RenderPassNode; batch: RenderBatch }[], ready: Promise.resolve() };
        this.casting = casting;
        casting.ready = (async () => {
            const pipeline = await this.engine.compileRenderPipelineAsync(shadows.getCascade(0).pass, {
                label: 'terrain caster', shaderCode: shader('caster', '', false, '', '', !!this.fade), depthOnly: true, cullMode: 'none', depthBias, depthBiasSlopeScale: slopeScale,
                vertexLayouts: [{ arrayStride: 4, attributes: [{ shaderLocation: 0, offset: 0, format: 'uint16x2' }] }],
            });
            if (this.casting !== casting) throw new RangeError('TerrainDraw: it was destroyed.');   // destroy() during the compile: no batch
            for (let k = 0; k < 4; k++) {                                            // a system has 1 to 4 cascades
                let cascade;
                try { cascade = shadows.getCascade(k); } catch (e) { if (k > 0 && /does not exist/.test(String((e as Error).message))) break; throw e; }
                const batch = this.engine.createBatch(cascade.pass, { pipeline, label: `terrain caster ${k}`, strideFloats: STRIDE, maxInstances: this.capacity, cameraBuffer: cascade.camera });
                this.engine.setBatchGeometry(batch, this.vbo, this.ibo, this.indexCount, 'uint16');
                this.engine.setRenderPassBindGroup(batch, [
                    { binding: 0, resource: { buffer: this.ubo } },
                    { binding: 1, resource: this.heights.createView({ dimension: '2d-array' }) },
                    ...(this.fade ? [{ binding: 7, resource: { buffer: this.fade.regionsBuffer } }, { binding: 8, resource: { buffer: this.fade.listsBuffer } }] : []),
                ], 1);
                this.engine.updateBatchData(batch, this.floats.subarray(0, this.stats.drawnTiles * STRIDE), this.stats.drawnTiles);
                casting.batches.push({ pass: cascade.pass, batch });
            }
        })();
        try { await casting.ready; } catch (e) { if (this.casting === casting) this.casting = null; throw e; }
    }

    /** Releases the batch, the atlas, the grid and the uniforms. */
    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.engine.clearBatch(this.pass, this.batch);
        if (this.casting) for (const c of this.casting.batches) this.engine.clearBatch(c.pass, c.batch);
        this.casting = null;
        this.heights.destroy(); this.weightsTex.destroy();
        for (const b of this.owned) b.destroy();
        this.byColumn.clear(); this.residentCount = 0; this.last = null;
    }

    private alive(): void { if (this.destroyed) throw new RangeError('TerrainDraw: it was destroyed.'); }
}
