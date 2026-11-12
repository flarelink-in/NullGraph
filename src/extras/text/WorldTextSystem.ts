// src/extras/text/WorldTextSystem.ts
//
// Text that lives IN the world (docs/text-world-design.md): printed on a sign, a panel or a card at a
// size in world units, foreshortened by perspective and hidden where something is in front of it;
// or, facing the camera, a billboard that still shrinks with distance. The same fonts, layout and
// one draw call as the screen-space labels, and the same two ways to fill it:
//   setLabel(i, { text, position, right, up, size, … })  — lays the text out and writes both records
//   setRawData(labels, glyphs, glyphCount)                — adopt buffers a Worker filled
// Per frame: upload() (dirty ranges only) and splice getComputeStages() before the pass that holds
// the batch from createDrawBatch(). Draw it after the opaque scene, in the same pass.
//
// The records, their ranges, the batch and the cull stage live in LabelStore (labelStore.ts), shared
// with TextSystem. What is here is the world label: its 64-byte record and its shaders.
//
// Core is imported as types only (see picking/Picker.ts for why).

import type { NullGraph } from '../../core';
import { FontAtlas } from './FontAtlas';
import { type LayoutOptions } from './layout';
import { LabelStore, packRGBA8, type RGBA } from './labelStore';
import { FOLLOW_NONE, LABEL_FLAG_HIDDEN } from './textShaders';
import {
    buildWorldTextCullWGSL, buildWorldTextDrawWGSL, WORLD_LABEL_FLOATS, WORLD_TEXT_PARAMS_FLOATS, WORLD_LABEL_FLAG_CAMERA,
} from './worldTextShaders';

export interface WorldTextSystemOptions {
    maxLabels: number;
    maxGlyphs: number;
    /**
     * Labels may follow positions in ANY GPU buffer — read on the GPU, so the CPU never touches
     * them. For a VisibilitySystem: `{ buffer: vis.instanceBuffer, strideFloats: 24, positionOffset: 12 }`.
     */
    follow?: { buffer: GPUBuffer; strideFloats: number; positionOffset: number };
    /** Compare each FRAGMENT of the text against the scene's depth, so a branch in front hides the part it covers. Default true. */
    depthTest?: boolean;
    /** Labels whose anchor is farther from the eye than this are culled. World units. Default: no limit. */
    maxDistance?: number;
    /**
     * Glyphs whose em would be smaller than this many pixels on screen are culled. The atlas has one
     * level: once an em is under `atlas.emSize / atlas.distanceRange` pixels, text keeps its ink but
     * loses its antialiasing. This is how to drop it instead. Default 0 (draw all).
     */
    minPixels?: number;
    /** Camera uniform to cull and draw with. Default: the engine's. */
    camera?: GPUBuffer;
}

export interface WorldLabelOptions extends LayoutOptions {
    text: string;
    /** World anchor — or, with `follow`, an offset added to the followed position. Default [0,0,0]. */
    position?: [number, number, number];
    /** Index into the follow buffer. */
    follow?: number;
    /** Em height in world units. Default 0.25. */
    size?: number;
    /**
     * `'plane'` (the default): the text lies in the plane of `right` and `up`, and is read from the
     * side their cross product points to; from behind it is not drawn. `'camera'`: the text always
     * faces the camera, at its world size.
     */
    facing?: 'plane' | 'camera';
    /** The text's +x in the world. Any length; made a unit vector. Default [1, 0, 0]. */
    right?: [number, number, number];
    /** The text's +y in the world. Made perpendicular to `right`, and a unit vector. Default [0, 1, 0]. */
    up?: [number, number, number];
    /** Default opaque white. Components 0..1, unpremultiplied. */
    color?: RGBA;
    /** Outline behind the text, `width` in em (clamped by the atlas's distance range). */
    halo?: { color: RGBA; width: number };
    /** Offset toward the reader, along right × up, in world units: prints text on a surface without depth fighting. Default 0. */
    lift?: number;
    hidden?: boolean;
}

export class WorldTextSystem extends LabelStore {
    constructor(engine: NullGraph, atlas: FontAtlas, options: WorldTextSystemOptions) {
        const minPixels = options.minPixels ?? 0;
        if (!(minPixels >= 0)) throw new Error(`WorldTextSystem: minPixels ${minPixels} must be zero or positive.`);
        // For the store: this class's name, its buffers' prefix, a record's floats and the params' floats.
        super(engine, atlas, options, 'WorldTextSystem', 'NullGraph_WorldText', WORLD_LABEL_FLOATS, WORLD_TEXT_PARAMS_FLOATS);
        this.params[8] = minPixels;                      // the store writes slots 0–7; this one never changes
    }

    /**
     * Lay out and write label `index`. Re-setting a label reuses its glyph range when the new text
     * fits, and otherwise takes a fresh range at the end (the old one is cleared); plan `maxGlyphs`
     * with headroom for labels whose text grows. Nothing is written when the label is refused.
     */
    public setLabel(index: number, o: WorldLabelOptions): void {
        this.assertLabel(index);
        const size = o.size ?? 0.25;
        if (!(size > 0)) throw new Error(`WorldTextSystem: label ${index} size ${size} must be positive (em height in world units).`);
        const right = o.right ?? [1, 0, 0], up = o.up ?? [0, 1, 0];
        this.orient(index, right, up, false);            // refuse a bad orientation before any record changes
        this.placeGlyphs(index, o);

        const f = this.labelsF32, u = this.labelsU32, b = index * WORLD_LABEL_FLOATS;
        const p = o.position ?? [0, 0, 0];
        f[b] = p[0]; f[b + 1] = p[1]; f[b + 2] = p[2];
        f[b + 3] = size;
        this.orient(index, right, up, true);             // floats 4–6 and 8–10
        u[b + 7] = packRGBA8(o.color ?? [1, 1, 1, 1]);
        u[b + 11] = packRGBA8(o.halo?.color ?? [0, 0, 0, 0]);
        f[b + 12] = o.halo ? Math.max(0, o.halo.width) : 0;
        u[b + 13] = o.follow ?? FOLLOW_NONE;
        u[b + 14] = (o.hidden ? LABEL_FLAG_HIDDEN : 0) | (o.facing === 'camera' ? WORLD_LABEL_FLAG_CAMERA : 0);
        f[b + 15] = o.lift ?? 0;
        this.markLabel(index);
    }

    /**
     * Turn a label without re-laying its text out: `right` is made a unit vector, `up` perpendicular
     * to it and a unit vector. A camera-facing label keeps what it is given and does not use it.
     */
    public setLabelOrientation(index: number, right: ArrayLike<number>, up: ArrayLike<number>): void {
        this.assertLabel(index);
        this.orient(index, right, up, true);
        this.markLabel(index);
    }

    protected stages(): [string, string, string, string] {
        return ['world text labels', buildWorldTextDrawWGSL(this.atlas.type), 'World Text Cull', buildWorldTextCullWGSL()];
    }

    /**
     * The record's axes from the two directions given (design §5): right normalized, up made
     * perpendicular to it (Gram–Schmidt) and normalized, so the shader never has to. Throws, naming
     * the label and the vector, for a direction of no length or a pair that spans no plane. With
     * `write` false it only checks. It allocates nothing: a label may be turned every frame.
     */
    private orient(index: number, right: ArrayLike<number>, up: ArrayLike<number>, write: boolean): void {
        const rl = Math.hypot(right[0], right[1], right[2]), ul = Math.hypot(up[0], up[1], up[2]);
        if (!(rl > 0) || !(ul > 0)) {
            const [which, v] = rl > 0 ? ['up', up] : ['right', right];
            throw new Error(`WorldTextSystem: label ${index}'s ${which} [${v[0]}, ${v[1]}, ${v[2]}] is not a direction — ` +
                `give the text's ${which === 'up' ? '+y' : '+x'} in the world.`);
        }
        const rx = right[0] / rl, ry = right[1] / rl, rz = right[2] / rl;
        const along = up[0] * rx + up[1] * ry + up[2] * rz;
        const ux = up[0] - rx * along, uy = up[1] - ry * along, uz = up[2] - rz * along;
        const across = Math.hypot(ux, uy, uz);
        if (!(across > ul * 1e-6)) {
            throw new Error(`WorldTextSystem: label ${index}'s right and up are parallel — give two directions across the text's plane.`);
        }
        if (!write) return;
        const f = this.labelsF32, b = index * WORLD_LABEL_FLOATS;
        f[b + 4] = rx; f[b + 5] = ry; f[b + 6] = rz;
        f[b + 8] = ux / across; f[b + 9] = uy / across; f[b + 10] = uz / across;
    }
}
