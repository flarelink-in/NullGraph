// src/extras/text/TextSystem.ts
//
// Labels in the world (docs/text-labels-design.md): flat label + glyph records, a GPU cull that
// compacts visible glyphs, one indirect draw. Two ways to fill it:
//   setLabel(i, { text, position, … })   — lays the text out and writes both records
//   setRawData(labels, glyphs, glyphCount) — adopt buffers a Worker filled with layoutText
// Per frame: upload() (dirty ranges only) and splice getComputeStages() before the pass that holds
// the batch from createDrawBatch().
//
// The records, their ranges, the batch and the cull stage live in LabelStore (labelStore.ts), which
// WorldTextSystem shares. What is here is the screen-space label: its 48-byte record and its shaders.
//
// Core is imported as types only (see picking/Picker.ts for why).

import type { NullGraph } from '../../core';
import { FontAtlas } from './FontAtlas';
import { type LayoutOptions } from './layout';
import { LabelStore, packRGBA8, type RGBA } from './labelStore';
import {
    buildTextCullWGSL, buildTextDrawWGSL, LABEL_FLOATS, TEXT_PARAMS_FLOATS, FOLLOW_NONE, LABEL_FLAG_HIDDEN,
} from './textShaders';

export { packRGBA8, type RGBA } from './labelStore';

export interface TextSystemOptions {
    maxLabels: number;
    maxGlyphs: number;
    /**
     * Labels may follow positions in ANY GPU buffer — read on the GPU, so the CPU never touches
     * them. For a VisibilitySystem: `{ buffer: vis.instanceBuffer, strideFloats: 24, positionOffset: 12 }`.
     */
    follow?: { buffer: GPUBuffer; strideFloats: number; positionOffset: number };
    /** Compare each label's anchor against the scene's depth (hide behind closer geometry). Default true. */
    depthTest?: boolean;
    /** Labels whose anchor is farther from the eye than this are culled. Default: no limit. */
    maxDistance?: number;
    /** Camera uniform to cull and draw with. Default: the engine's. */
    camera?: GPUBuffer;
}

export interface LabelOptions extends LayoutOptions {
    text: string;
    /** World anchor — or, with `follow`, an offset added to the followed position. Default [0,0,0]. */
    position?: [number, number, number];
    /** Index into the follow buffer. */
    follow?: number;
    /** Em size on screen, pixels. Default 16. */
    sizePx?: number;
    /** Default opaque white. Components 0..1, unpremultiplied. */
    color?: RGBA;
    /** Outline behind the text, `width` in screen pixels (clamped by the atlas's distance range). */
    halo?: { color: RGBA; width: number };
    /** Screen-space offset, pixels, +y up. */
    offsetPx?: [number, number];
    hidden?: boolean;
}

export class TextSystem extends LabelStore {
    constructor(engine: NullGraph, atlas: FontAtlas, options: TextSystemOptions) {
        // For the store: this class's name, its buffers' prefix, a record's floats and the params' floats.
        super(engine, atlas, options, 'TextSystem', 'NullGraph_Text', LABEL_FLOATS, TEXT_PARAMS_FLOATS);
    }

    /**
     * Lay out and write label `index`. Re-setting a label reuses its glyph range when the new text
     * fits, and otherwise takes a fresh range at the end (the old one is cleared); plan `maxGlyphs`
     * with headroom for labels whose text grows.
     */
    public setLabel(index: number, o: LabelOptions): void {
        this.assertLabel(index);
        const size = o.sizePx ?? 16;
        if (!(size > 0)) throw new Error(`TextSystem: label ${index} sizePx ${size} must be positive.`);
        this.placeGlyphs(index, o);

        const f = this.labelsF32, u = this.labelsU32, b = index * LABEL_FLOATS;
        const p = o.position ?? [0, 0, 0];
        f[b] = p[0]; f[b + 1] = p[1]; f[b + 2] = p[2];
        f[b + 3] = size;
        u[b + 4] = packRGBA8(o.color ?? [1, 1, 1, 1]);
        u[b + 5] = packRGBA8(o.halo?.color ?? [0, 0, 0, 0]);
        f[b + 6] = o.halo ? Math.max(0, o.halo.width) : 0;
        u[b + 7] = o.follow ?? FOLLOW_NONE;
        f[b + 8] = o.offsetPx?.[0] ?? 0; f[b + 9] = o.offsetPx?.[1] ?? 0;
        u[b + 10] = o.hidden ? LABEL_FLAG_HIDDEN : 0;
        u[b + 11] = 0;
        this.markLabel(index);
    }

    protected stages(): [string, string, string, string] {
        return ['text labels', buildTextDrawWGSL(this.atlas.type), 'Text Cull', buildTextCullWGSL()];
    }
}
