import { RenderBatch } from "./types";

export interface RenderPassConfig {
    name: string;
    // Set to true if this pass should draw directly to the HTML Canvas
    isMainScreenPass: boolean;
    // Custom targets for offscreen rendering (G-Buffers, Post-Processing, Shadows)
    colorAttachments?: GPURenderPassColorAttachment[];
    // Custom depth target
    depthStencilAttachment?: GPURenderPassDepthStencilAttachment;
    /**
     * Attachment dimensions in pixels, `[width, height]`. Only needed when this pass mixes
     * viewport-scoped batches with full-pass ones: viewport/scissor state persists across draws
     * within a render pass, so `RenderPipeline` needs the attachment size to restore the full
     * viewport between them. A `GPUTextureView` does not expose its dimensions, hence the config.
     *
     * Omit it when every batch in the pass has a viewport, or none does — `createBatch` throws
     * naming this pass if it ever sees a mix without a size.
     */
    size?: [width: number, height: number];
    /**
     * What a main-screen pass clears its color to (1.3.1). Default (0.05, 0.05, 0.05, 1). Refused on any other
     * pass, which clears through its own color attachments.
     */
    clearValue?: GPUColor;
    /** What a main-screen pass clears its depth to (1.3.1). Default 1. Main-screen passes only, as `clearValue`. */
    depthClearValue?: number;
}

export class RenderPassNode {
    /**
     * What `RenderPipeline.render` dispatches on (1.3.1), where it used `instanceof`: a pass made by a second
     * bundled copy of null-graph draws too.
     */
    public readonly kind = 'render' as const;
    public name: string;
    public isMainScreenPass: boolean;
    public batches: RenderBatch[] = [];

    public colorAttachments: GPURenderPassColorAttachment[];
    public depthStencilAttachment?: GPURenderPassDepthStencilAttachment;
    /** Attachment size in pixels — see {@link RenderPassConfig.size}. */
    public size?: [width: number, height: number];

    /** A main-screen pass's color clear (1.3.1). Mutable: the next frame clears to it. */
    public clearValue: GPUColor = { r: 0.05, g: 0.05, b: 0.05, a: 1.0 };
    /** A main-screen pass's depth clear (1.3.1). Mutable. */
    public depthClearValue: number = 1.0;

    /** Timestamps for this pass (1.3.1), e.g. from `GPUProfiler.track`. Mutable; needs `timestamp-query`. */
    public timestampWrites?: GPURenderPassTimestampWrites;

    constructor(config: RenderPassConfig) {
        if (!config.isMainScreenPass && (config.clearValue !== undefined || config.depthClearValue !== undefined)) {
            throw new Error(`RenderPassNode "${config.name}": clearValue and depthClearValue are for a main-screen pass; set them on this pass's attachments.`);
        }
        this.name = config.name;
        this.isMainScreenPass = config.isMainScreenPass;
        this.colorAttachments = config.colorAttachments || [];
        this.depthStencilAttachment = config.depthStencilAttachment;
        this.size = config.size;
        if (config.clearValue !== undefined) this.clearValue = config.clearValue;
        if (config.depthClearValue !== undefined) this.depthClearValue = config.depthClearValue;
    }

    public addBatch(batch: RenderBatch): void {
        this.batches.push(batch);
    }

    public removeBatch(batch: RenderBatch): void {
        const index = this.batches.indexOf(batch);
        if (index !== -1) {
            this.batches.splice(index, 1);
        }
    }
}