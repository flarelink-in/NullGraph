// src/extras/text/labelStore.ts
//
// What TextSystem and WorldTextSystem share (docs/text-world-design.md §2): label and glyph records
// on the CPU and the GPU, each label's glyph range, dirty ranges, setRawData, the follow buffer, the
// one indirect draw batch and its cull stage. A system adds its label record and its two shaders.
//
// Internal: the module's index does not export this file. TextSystem's public members, messages and
// buffer labels are what they were before the store existed (test/text.test.mjs, and WT8 in
// test/text-world.test.mjs): a system gives its own name, and every message carries it.
//
// Core is imported as types only (see picking/Picker.ts for why).

import type { NullGraph, RenderBatch, RenderPassNode, ComputeStageNode } from '../../core';
import { isReversedDepth, nearerCompare } from '../../core/depthConvention';
import { FontAtlas } from './FontAtlas';
import { layoutText, GLYPH_STRIDE, GLYPH_NONE, type LayoutOptions } from './layout';
import { LABEL_FLAG_HIDDEN } from './textShaders';

export type RGBA = [number, number, number, number];

/** Pack RGBA (0..1) into the u32 the shader unpacks with unpack4x8unorm (R in the low byte). */
export function packRGBA8(c: ArrayLike<number>): number {
    const b = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
    return (b(c[0]) | (b(c[1]) << 8) | (b(c[2]) << 16) | (b(c[3]) << 24)) >>> 0;
}

/** What either system is created with. Each system documents these on its own options. */
export interface LabelStoreOptions {
    maxLabels: number;
    maxGlyphs: number;
    follow?: { buffer: GPUBuffer; strideFloats: number; positionOffset: number };
    depthTest?: boolean;
    maxDistance?: number;
    camera?: GPUBuffer;
}

/** Bytes per glyph record. */
const GLYPH_BYTES = GLYPH_STRIDE * 4;

export abstract class LabelStore {
    public readonly maxLabels: number;
    public readonly maxGlyphs: number;
    /** Label records (CPU): f32 and u32 views over one buffer. */
    public labelsF32: Float32Array;
    public labelsU32: Uint32Array;
    /** Glyph records (CPU) — `GLYPH_STRIDE` per glyph; f32 and u32 views over one buffer. */
    public glyphsF32: Float32Array;
    public glyphsU32: Uint32Array;
    /** Glyph records the cull visits (the high-water mark of the glyph allocator). */
    public glyphCount = 0;

    public readonly labelBuffer: GPUBuffer;
    public readonly glyphBuffer: GPUBuffer;

    protected readonly device: GPUDevice;
    /** The params uniform's CPU copy. upload() writes slots 0–7; a system fills the rest once. */
    protected readonly params: Float32Array<ArrayBuffer>;

    private readonly paramsBuffer: GPUBuffer;
    private readonly followBuffer: GPUBuffer;
    private readonly ownsFollowBuffer: boolean;
    private readonly paramsU32: Uint32Array;
    private readonly camera: GPUBuffer;
    private readonly depthTest: boolean;
    private readonly maxDistance: number;
    private readonly followStride: number;
    private readonly followOffset: number;

    /** Per label: [glyphStart, glyphCount, glyphCapacity]. */
    private readonly ranges: Int32Array;
    /** Ranges given back below glyphCount, as [start, end) pairs in address order, neighbours merged (NG-27). */
    private readonly free: number[] = [];
    /** Every label's capacity, summed; and the records setRawData adopted, which are never moved or reused. */
    private held = 0;
    private base = 0;
    private labelDirty: [number, number] = [Infinity, -1];
    private glyphDirty: [number, number] = [Infinity, -1];
    private paramsDirty = true;

    private batch: RenderBatch | null = null;
    private pass: RenderPassNode | null = null;
    private cull: ComputeStageNode | null = null;
    private quadIndexBuffer: GPUBuffer | null = null;

    /**
     * @param sys          the class's name: the prefix of every message
     * @param buffers      the prefix of its buffers' labels (`NullGraph_Text` gives `NullGraph_TextLabels`)
     * @param per          floats per label record. Both records keep their flags (bit 0: hidden) in the
     *                     last word but one, and their position in the first three floats: the store
     *                     relies on that, and on nothing else of a record's layout
     * @param paramsFloats floats in the params uniform
     */
    protected constructor(
        protected readonly engine: NullGraph, public readonly atlas: FontAtlas, options: LabelStoreOptions,
        private readonly sys: string, buffers: string, private readonly per: number, paramsFloats: number,
    ) {
        const int = (v: number, what: string) => {
            if (!Number.isInteger(v) || v < 1) throw new Error(`${sys}: ${what} ${v} must be a positive integer.`);
            return v;
        };
        this.maxLabels = int(options.maxLabels, 'maxLabels');
        this.maxGlyphs = int(options.maxGlyphs, 'maxGlyphs');
        this.device = engine.device;
        this.depthTest = options.depthTest ?? true;
        this.maxDistance = options.maxDistance ?? 3.0e38;
        this.camera = options.camera ?? engine.ctx.cameraUniformBuffer;
        this.params = new Float32Array(paramsFloats);
        this.paramsU32 = new Uint32Array(this.params.buffer);

        if (options.follow) {
            const f = options.follow;
            if ((f.buffer.usage & GPUBufferUsage.STORAGE) === 0) {
                throw new Error(`${sys}: the follow buffer lacks GPUBufferUsage.STORAGE — the cull and draw read it as storage.`);
            }
            if (!Number.isInteger(f.strideFloats) || f.strideFloats < 3 || !Number.isInteger(f.positionOffset) ||
                f.positionOffset < 0 || f.positionOffset + 3 > f.strideFloats) {
                throw new Error(`${sys}: follow stride ${f.strideFloats} / positionOffset ${f.positionOffset} must ` +
                    `leave room for xyz inside each record.`);
            }
            this.followBuffer = f.buffer;
            this.followStride = f.strideFloats;
            this.followOffset = f.positionOffset;
            this.ownsFollowBuffer = false;
        } else {
            // Bound but never read (followStride 0) — one shader, no variant.
            this.followBuffer = this.device.createBuffer({ label: buffers + 'NoFollow', size: 16, usage: GPUBufferUsage.STORAGE });
            this.followStride = 0;
            this.followOffset = 0;
            this.ownsFollowBuffer = true;
        }

        const labels = new ArrayBuffer(this.maxLabels * per * 4);
        this.labelsF32 = new Float32Array(labels);
        this.labelsU32 = new Uint32Array(labels);
        const glyphs = new ArrayBuffer(this.maxGlyphs * GLYPH_BYTES);
        this.glyphsF32 = new Float32Array(glyphs);
        this.glyphsU32 = new Uint32Array(glyphs);
        this.ranges = new Int32Array(this.maxLabels * 3);

        this.labelBuffer = this.device.createBuffer({ label: buffers + 'Labels', size: labels.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
        this.glyphBuffer = this.device.createBuffer({ label: buffers + 'Glyphs', size: glyphs.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
        this.paramsBuffer = this.device.createBuffer({ label: buffers + 'Params', size: paramsFloats * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    }

    // -----------------------------------------------------------------------------------------
    // Filling
    // -----------------------------------------------------------------------------------------

    /** Move a label without re-laying its text out. */
    public setLabelPosition(index: number, x: number, y: number, z: number): void {
        this.assertLabel(index);
        const o = index * this.per;
        this.labelsF32[o] = x; this.labelsF32[o + 1] = y; this.labelsF32[o + 2] = z;
        this.markLabel(index);
    }

    /** Hide or show a label (its glyphs stay allocated). */
    public setLabelHidden(index: number, hidden: boolean): void {
        this.assertLabel(index);
        const o = (index + 1) * this.per - 2;                  // the record's last word but one
        this.labelsU32[o] = hidden ? this.labelsU32[o] | LABEL_FLAG_HIDDEN : this.labelsU32[o] & ~LABEL_FLAG_HIDDEN;
        this.markLabel(index);
    }

    /**
     * Adopt label and glyph records filled elsewhere (a Worker running layoutText). The arrays are
     * used by reference — call upload() after changing them. Glyph ranges from setLabel are reset.
     */
    public setRawData(labels: Float32Array, glyphs: Float32Array, glyphCount: number): void {
        const per = this.per;
        if (labels.length > this.maxLabels * per || glyphs.length > this.maxGlyphs * GLYPH_STRIDE) {
            throw new Error(`${this.sys}: raw data exceeds capacity (labels ${labels.length / per} / ${this.maxLabels}, ` +
                `glyphs ${glyphs.length / GLYPH_STRIDE} / ${this.maxGlyphs}).`);
        }
        if (!Number.isInteger(glyphCount) || glyphCount < 0 || glyphCount * GLYPH_STRIDE > glyphs.length) {
            throw new Error(`${this.sys}: glyphCount ${glyphCount} does not fit the ${glyphs.length / GLYPH_STRIDE} glyph records supplied.`);
        }
        this.labelsF32 = labels; this.labelsU32 = new Uint32Array(labels.buffer, labels.byteOffset, labels.length);
        this.glyphsF32 = glyphs; this.glyphsU32 = new Uint32Array(glyphs.buffer, glyphs.byteOffset, glyphs.length);
        this.glyphCount = this.base = glyphCount;
        this.ranges.fill(0);
        this.free.length = this.held = 0;
        this.labelDirty = [0, labels.length / per - 1];
        this.glyphDirty = [0, glyphCount - 1];
        this.paramsDirty = true;
    }

    /** Write what changed since the last upload: dirty label/glyph ranges and the params. */
    public upload(): void {
        const q = this.device.queue;
        if (this.labelDirty[1] >= this.labelDirty[0]) {
            const [a, b] = this.labelDirty, bytes = this.per * 4;
            q.writeBuffer(this.labelBuffer, a * bytes, this.labelsF32.buffer, this.labelsF32.byteOffset + a * bytes, (b - a + 1) * bytes);
            this.labelDirty = [Infinity, -1];
        }
        if (this.glyphDirty[1] >= this.glyphDirty[0]) {
            const [a, b] = this.glyphDirty;
            q.writeBuffer(this.glyphBuffer, a * GLYPH_BYTES, this.glyphsF32.buffer, this.glyphsF32.byteOffset + a * GLYPH_BYTES, (b - a + 1) * GLYPH_BYTES);
            this.glyphDirty = [Infinity, -1];
        }
        const w = this.engine.width, h = this.engine.height;
        if (this.paramsDirty || this.params[0] !== w || this.params[1] !== h) {
            this.params[0] = w; this.params[1] = h;
            this.params[2] = this.atlas.distanceRange;
            this.params[3] = this.atlas.emSize;
            this.params[4] = this.maxDistance;
            this.paramsU32[5] = this.glyphCount;
            this.paramsU32[6] = this.followStride;
            this.paramsU32[7] = this.followOffset;
            q.writeBuffer(this.paramsBuffer, 0, this.params);
            this.paramsDirty = false;
        }
    }

    // -----------------------------------------------------------------------------------------
    // Frame graph
    // -----------------------------------------------------------------------------------------

    /**
     * The one draw batch: premultiplied alpha, no depth write, depth-tested when `depthTest` (pass a
     * pass with the scene's depth attachment), drawn by one drawIndexedIndirect whatever the label
     * count. Put it LAST in its pass.
     */
    public createDrawBatch(pass: RenderPassNode, opts: { targetFormat?: GPUTextureFormat } = {}): RenderBatch {
        if (this.batch) throw new Error(`${this.sys}: createDrawBatch() was already called — one batch per system (it owns one cull).`);
        const [label, draw, name, cullCode] = this.stages();
        const over: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' };   // premultiplied
        const batch = this.engine.createBatch(pass, {
            label,
            shaderCode: draw,
            strideFloats: 1,
            maxInstances: this.maxGlyphs,
            isIndirect: true,
            sharedSourceBuffer: this.glyphBuffer,
            vertexLayouts: [],
            targetFormat: opts.targetFormat,
            blend: { color: over, alpha: over },
            depthWriteEnabled: false,
            // The nearer-or-equal compare of the pass's depth, standard or reversed (docs/reversed-depth-design.md §7.2).
            depthCompare: this.depthTest ? nearerCompare(isReversedDepth(pass, this.engine), true) : 'always',
            cameraBuffer: this.camera,               // the same camera the cull projects with
        });
        this.quadIndexBuffer = this.engine.bufferManager.createIndexBuffer(new Uint16Array([0, 1, 2, 2, 1, 3]));
        batch.indexBuffer = this.quadIndexBuffer;
        batch.indexCount = 6;
        batch.indexFormat = 'uint16';
        const at = (binding: number, buffer: GPUBuffer): GPUBindGroupEntry => ({ binding, resource: { buffer } });
        this.engine.setRenderPassBindGroup(batch, [
            { binding: 0, resource: this.atlas.sampler },
            { binding: 1, resource: this.atlas.view },
            at(2, this.glyphBuffer), at(3, this.labelBuffer), at(4, this.atlas.tableBuffer),
            at(5, this.followBuffer), at(6, this.paramsBuffer),
        ], 1);

        const cull = this.engine.createComputeStage({
            name,
            shaderCode: cullCode,
            dispatchCount: () => [Math.ceil(this.glyphCount / 64), 1, 1],
            // [indexCount = 6, instanceCount = 0 (the cull counts), firstIndex, baseVertex, firstInstance]
            preClearBuffers: [{ buffer: batch.indirectBuffer!, offset: 0, data: new Uint32Array([6, 0, 0, 0, 0]) }],
        });
        this.engine.setComputePassBindGroup(cull, [
            at(0, this.camera), at(1, this.glyphBuffer), at(2, this.labelBuffer), at(3, this.atlas.tableBuffer),
            at(4, this.followBuffer), at(5, this.paramsBuffer), at(6, batch.storageBuffer), at(7, batch.indirectBuffer!),
        ], 0);
        this.batch = batch;
        this.pass = pass;
        this.cull = cull;
        return batch;
    }

    /** `[cull]` — splice before the pass holding the batch. */
    public getComputeStages(): ComputeStageNode[] {
        if (!this.cull) throw new Error(`${this.sys}: getComputeStages() before createDrawBatch() — the cull writes into that batch.`);
        return [this.cull];
    }

    /**
     * Release the GPU resources and take the batch out of its pass — a batch left behind would bind
     * these destroyed buffers, and every later frame would be refused at submit. Drop the stages
     * from getComputeStages() from your sequence too.
     */
    public destroy(): void {
        if (this.batch && this.pass) this.engine.clearBatch(this.pass, this.batch);
        this.pass = null;
        this.labelBuffer.destroy();
        this.glyphBuffer.destroy();
        this.paramsBuffer.destroy();
        this.quadIndexBuffer?.destroy();
        if (this.ownsFollowBuffer) this.followBuffer.destroy();
    }

    // -----------------------------------------------------------------------------------------
    // For the systems
    // -----------------------------------------------------------------------------------------

    /**
     * The batch's label and the draw's WGSL (vs_main, fs_main), then the cull stage's name and its
     * WGSL (cs_main): written for the bindings createDrawBatch gives.
     */
    protected abstract stages(): [label: string, draw: string, name: string, cull: string];

    /**
     * Lay `o.text` out into label `index`'s glyph range, after refusing a label that follows when
     * the system has no follow buffer. Text that fits the range stays in place. Text that does not
     * gives the range back and takes the first free range that fits; when the free space is in
     * pieces, the ranges are packed down first (NG-27, docs/text-glyph-ranges-design.md).
     */
    protected placeGlyphs(index: number, o: LayoutOptions & { text: string; follow?: number }): void {
        if (o.follow !== undefined && this.followStride === 0) {
            throw new Error(`${this.sys}: label ${index} sets follow, but the system was created without a follow buffer.`);
        }

        // Measure into scratch first (no records written on failure), then place.
        const r = index * 3, cap = this.ranges[r + 2], need = this.measure(o);
        let at = this.ranges[r];
        if (need > cap) {
            const room = this.maxGlyphs - this.base - this.held + cap;     // its own range given back, the others' kept
            if (need > room) {
                throw new Error(`${this.sys}: label ${index} needs ${need} glyphs but only ${room} of ` +
                    `${this.maxGlyphs} remain — raise maxGlyphs.`);
            }
            // Only now is the old range given up: a label whose new text was refused keeps its old one.
            this.release(at, cap);
            this.ranges[r + 1] = this.ranges[r + 2] = 0;
            at = this.ranges[r] = this.take(need);
            this.ranges[r + 2] = need;
            this.held += need;
        }
        const res = layoutText(this.atlas, o.text, index, o, this.glyphsU32, this.glyphsF32, at, at + Math.max(need, cap));
        this.clearGlyphs(at + res.glyphs, this.ranges[r + 1] - res.glyphs);
        this.ranges[r + 1] = res.glyphs;
        this.markGlyphs(at, Math.max(res.glyphs, this.ranges[r + 2]));
    }

    protected assertLabel(i: number): void {
        if (!Number.isInteger(i) || i < 0 || i >= this.maxLabels) {
            throw new Error(`${this.sys}: label index ${i} is outside [0, ${this.maxLabels}) — raise maxLabels.`);
        }
    }

    protected markLabel(i: number): void {
        this.labelDirty[0] = Math.min(this.labelDirty[0], i);
        this.labelDirty[1] = Math.max(this.labelDirty[1], i);
    }

    // -----------------------------------------------------------------------------------------

    /** Glyph records `text` will need (layout into a throwaway buffer sized generously). */
    private measure(o: LayoutOptions & { text: string }): number {
        let n = 0;
        for (const ch of o.text) if (ch !== ' ' && ch !== '\n') n++;
        const scratch = new ArrayBuffer(Math.max(1, n) * GLYPH_BYTES);
        return layoutText(this.atlas, o.text, 0, o, new Uint32Array(scratch), new Float32Array(scratch), 0).glyphs;
    }

    /** Give a range back: its records cleared, merged with free neighbours, or into the end. */
    private release(s: number, cap: number): void {
        if (cap <= 0) return;
        this.clearGlyphs(s, cap);
        this.held -= cap;
        const f = this.free;
        let e = s + cap, k = 0;
        while (k < f.length && f[k] < s) k += 2;
        if (k && f[k - 1] === s) { k -= 2; s = f[k]; f.splice(k, 2); }
        if (k < f.length && f[k] === e) { e = f[k + 1]; f.splice(k, 2); }
        if (e === this.glyphCount) { this.glyphCount = s; this.paramsDirty = true; } else f.splice(k, 0, s, e);
    }

    /** `need` records: the first free range that fits below glyphCount, else the end, packed first if it must be. */
    private take(need: number): number {
        const f = this.free;
        for (let k = 0; k < f.length; k += 2) {
            if (f[k + 1] - f[k] >= need) {
                const at = f[k];
                if ((f[k] += need) === f[k + 1]) f.splice(k, 2);
                return at;
            }
        }
        if (this.glyphCount + need > this.maxGlyphs) {
            // Pack: every range slides down over the free ones, in address order; the span is uploaded once.
            const R = this.ranges, labels: number[] = [], top = this.glyphCount;
            for (let i = 0; i < this.maxLabels; i++) if (R[i * 3 + 2]) labels.push(i);
            labels.sort((a, b) => R[a * 3] - R[b * 3]);
            let to = this.base;
            for (const i of labels) {
                const s = R[i * 3], c = R[i * 3 + 2];
                if (s !== to) this.glyphsU32.copyWithin(to * GLYPH_STRIDE, s * GLYPH_STRIDE, (s + c) * GLYPH_STRIDE);
                R[i * 3] = to;
                to += c;
            }
            f.length = 0;
            this.glyphCount = to;
            this.clearGlyphs(to, top - to);
            this.markGlyphs(this.base, top - this.base);
        }
        this.paramsDirty = true;
        return (this.glyphCount += need) - need;
    }

    private clearGlyphs(start: number, count: number): void {
        for (let k = 0; k < count; k++) this.glyphsU32[(start + k) * GLYPH_STRIDE + 1] = GLYPH_NONE;
        if (count > 0) this.markGlyphs(start, count);
    }

    private markGlyphs(start: number, count: number): void {
        if (count <= 0) return;
        this.glyphDirty[0] = Math.min(this.glyphDirty[0], start);
        this.glyphDirty[1] = Math.max(this.glyphDirty[1], start + count - 1);
    }
}
