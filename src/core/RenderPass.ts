import { RenderBatch } from "./types";
import { checkBundle } from "./renderBundle";

/**
 * The targets a bundled pass that is not the main screen records its bundle with (1.3.6; docs/draw-loop-design.md
 * §6.5): its attachments' formats, which a view does not say.
 */
export interface RenderBundleTargets {
    /** A format for each of the pass's color attachments, in order; `[]` for a pass with none. */
    colorFormats: (GPUTextureFormat | null)[];
    /** Its depth attachment's format: required when it has one, refused when it has none. */
    depthStencilFormat?: GPUTextureFormat;
    /** Its attachments' sample count. Default 1. */
    sampleCount?: number;
}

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
    /**
     * What a main-screen pass clears its depth to (1.3.1). Default 1, or 0 on an engine with `reversedDepth`,
     * where any other value is refused. Main-screen passes only, as `clearValue`.
     */
    depthClearValue?: number;
    /**
     * The depth this pass's `depthStencilAttachment` holds is reversed: 1 at the near plane, 0 at the far
     * (docs/reversed-depth-design.md §6.3). Its batches then compare `'greater'` unless they say otherwise,
     * and an attachment that clears must clear to 0. Give it to a pass that holds the camera's depth on an
     * engine made with `reversedDepth: true`. Refused on a main-screen pass, which takes the engine's, and on
     * a pass without a depth attachment.
     */
    reversedDepth?: boolean;
    /**
     * The format of this pass's `depthStencilAttachment` (docs/reversed-depth-design.md §6.3). Its batches
     * then default to it, and a batch that gives another is refused. Refused as `reversedDepth` is.
     */
    depthFormat?: GPUTextureFormat;
    /**
     * Record this pass's draws once into a render bundle and replay it each frame (1.3.6; docs/draw-loop-design.md
     * §6): the frame then costs a comparison of what the draws read, not a call for each. The engine compares every
     * field its loop reads of each batch, and the pass's list, each frame, and records again when any differs, so
     * whatever writes the batches need not say. A pass whose batches change every frame gains nothing; see
     * {@link RenderPassNode.bundleRecords}.
     *
     * `true` on a main-screen pass, whose targets are the engine's; on another pass, its targets. A batch with a
     * viewport cannot be recorded, so a bundled pass refuses one.
     */
    bundle?: true | RenderBundleTargets;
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
    /**
     * A main-screen pass's depth clear (1.3.1). Mutable. On an engine with `reversedDepth` it is 0, and the pass
     * is refused when it is drawn with any other.
     */
    public depthClearValue: number = 1.0;

    /**
     * Whether the depth this pass holds is reversed (docs/reversed-depth-design.md §6.3): its config's, or, for a
     * main-screen pass made by `createPass`, the engine's.
     */
    public reversedDepth: boolean = false;
    /** The format of this pass's depth: its config's, or the engine's for a main-screen pass made by `createPass`. */
    public depthFormat?: GPUTextureFormat;

    /** Timestamps for this pass (1.3.1), e.g. from `GPUProfiler.track`. Mutable; needs `timestamp-query`. */
    public timestampWrites?: GPURenderPassTimestampWrites;

    /**
     * Whether this pass is drawn from a render bundle (1.3.6): see {@link RenderPassConfig.bundle}. Mutable: set it, or
     * set it back to undefined to draw directly. Its targets are checked at each frame the pass is drawn bundled.
     */
    public bundle?: true | RenderBundleTargets;
    /**
     * How many times this pass's bundle was recorded (1.3.6). It grows by one when something the draws read changed
     * since the last frame; a count that grows every frame says the bundle buys nothing here.
     */
    public bundleRecords = 0;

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

        // The depth's convention and format (docs/reversed-depth-design.md §6.3) describe an attachment of the
        // pass's own; a main-screen pass's are the engine's, which createPass stamps.
        if (config.reversedDepth !== undefined || config.depthFormat !== undefined) {
            if (config.isMainScreenPass) {
                throw new Error(`RenderPassNode "${config.name}": a main-screen pass takes the engine's depth; give reversedDepth to init.`);
            }
            if (!config.depthStencilAttachment) {
                throw new Error(`RenderPassNode "${config.name}": reversedDepth and depthFormat describe a depthStencilAttachment; this pass has none.`);
            }
        }
        this.reversedDepth = config.reversedDepth ?? false;
        this.depthFormat = config.depthFormat;
        const depth = config.depthStencilAttachment;
        // A reversed depth cleared to anything but its far plane puts the near plane, or a wall, in front of
        // everything: nothing passes 'greater' (§6.3). A later swap of the attachment is the caller's.
        if (this.reversedDepth && depth?.depthLoadOp === 'clear' && depth.depthClearValue !== 0) {
            throw new Error(`RenderPassNode "${config.name}": a reversed depth clears to 0, its far plane, not ${depth.depthClearValue}.`);
        }
        this.bundle = config.bundle;
        checkBundle(this);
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