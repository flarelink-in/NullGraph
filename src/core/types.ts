import type { InitFailureCode } from './errors';

export interface Material {
    applyToBatch(batch: RenderBatch, groupIndex?: number): GPUBindGroup;
    destroy(): void;
}

// =========================================================
// RENDER PIPELINE CONFIGURATIONS
// =========================================================

/**
 * Everything that shapes a render pipeline (1.3.1): what `compileRenderPipelineAsync` takes, and the part of a
 * {@link PipelineConfig} a batch compiles from when it is given `shaderCode`. A batch given a compiled
 * `pipeline` takes none of these but `label`: they would be ignored, so they are refused by name.
 */
export interface RenderPipelineOptions {
    /** WGSL with `vs_main` and, unless `depthOnly`, `fs_main`. */
    shaderCode: string;

    /**
     * Name for the shader module and pipeline, quoted back by every WebGPU validation and
     * compile error that involves them. Defaults to `"<pass name> #<batch index>"`.
     */
    label?: string;

    // Geometry & Layout
    vertexLayouts?: GPUVertexBufferLayout[];
    topology?: GPUPrimitiveTopology;
    /** Which faces are culled (1.3.1). Default `'none'`, as before. */
    cullMode?: GPUCullMode;
    /** Which winding faces the camera (1.3.1). Default `'ccw'`. */
    frontFace?: GPUFrontFace;

    // Targets & Blending
    targetFormats?: GPUTextureFormat[];
    targetFormat?: GPUTextureFormat; // Fallback for single target
    /** One blend state for every color target. */
    blend?: GPUBlendState;
    /**
     * A blend state per color target, in `targetFormats` order, `undefined` for no blending (1.3.1).
     * Refused together with `blend`, and unless it has one entry per target.
     */
    targetBlends?: (GPUBlendState | undefined)[];

    // Depth State
    depthWriteEnabled?: boolean;
    /**
     * WebGPU's compare, taken literally. Default `'less'`, or `'greater'` on a reversed target (a pass with
     * `reversedDepth`, the main-screen pass of a reversed engine, or `PipelineTargets.reversedDepth`), so the
     * nearer fragment wins either way (docs/reversed-depth-design.md §6.4).
     */
    depthCompare?: GPUCompareFunction;
    /**
     * The depth attachment's format (1.3.1). Default the target's: the engine's on a main-screen pass
     * (`engine.depthFormat`), the pass's own `depthFormat` if it gave one, else `'depth24plus'`. Refused for a
     * target without depth, on a main-screen pass for anything but the engine's, and on a pass that gave a
     * `depthFormat` for anything but that one.
     */
    depthFormat?: GPUTextureFormat;
    /**
     * Depth bias (1.3.1): a constant in the depth format's units, a slope factor, and a clamp. Against shadow
     * acne in a caster's depth-only pipeline. Refused for a target without depth, where it would be ignored.
     */
    depthBias?: number;
    depthBiasSlopeScale?: number;
    depthBiasClamp?: number;

    /**
     * Multisampling (1.3.1), for a pass whose attachments have the same sample count (and a `resolveTarget`).
     * A count above 1 is refused on a main-screen pass, whose screen and depth textures are single-sampled.
     */
    multisample?: GPUMultisampleState;

    /**
     * Depth-only rendering (shadows-design.md §12.1): when set, the pipeline omits the
     * `fragment` stage and all color targets — a fragment-less render pipeline is core WebGPU.
     * The pass it is created into must have zero color attachments (a depth-only
     * `RenderPassNode` needs only its `depthStencilAttachment` set).
     */
    depthOnly?: boolean;
}

/**
 * What `compileRenderPipelineAsync` compiles for when the pass does not exist yet (1.3.1): the pass decides
 * only whether the pipeline has depth state. A main-screen pass, or a pass with a depth attachment, has depth.
 */
export interface PipelineTargets {
    depth: boolean;
    /**
     * The depth is reversed (docs/reversed-depth-design.md §6.4), so the default compare is `'greater'`.
     * Refused without `depth`.
     */
    reversedDepth?: boolean;
}

export interface PipelineConfig extends Omit<RenderPipelineOptions, 'shaderCode'> {
    /**
     * WGSL to compile for this batch. Exactly one of `shaderCode` and {@link pipeline} (1.3.1: before, it was
     * required).
     */
    shaderCode?: string;

    /**
     * A render pipeline compiled once, by `engine.compileRenderPipelineAsync` or elsewhere (1.3.1). The batch
     * compiles nothing: its buffers and group 0 come from this pipeline's layout, and the pipeline-shaping
     * fields of {@link RenderPipelineOptions} are refused. It must suit the pass the batch is drawn in (color
     * formats, depth, sample count): the engine cannot read a pipeline's state, so a mismatch is WebGPU's
     * validation error at the first draw. The pipeline stays the caller's; `clearBatch` never frees it.
     */
    pipeline?: GPURenderPipeline;

    /**
     * Floats per instance record in the batch's instance storage, which the engine makes. With {@link maxInstances},
     * required unless {@link group0} is given, and refused with it (docs/draw-loop-design.md §8.2): optional in the
     * type since item 28, so that a batch with `group0` gives neither.
     */
    strideFloats?: number;
    /** Records the batch's instance storage holds. Required, and refused, as {@link strideFloats} is. */
    maxInstances?: number;

    /**
     * Group 0 given by the caller (Axion's NG-42; docs/draw-loop-design.md §8), in place of the one the engine makes
     * from the camera and the batch's instance storage:
     * - **entries**, made into a group from the pipeline's layout 0 (the batch's own pipeline, or the one given);
     * - **a group**, taken as it is, so batches of one pipeline can share it. It must come from that pipeline's layout
     *   (a group from an `'auto'` layout serves its own pipeline alone); another is WebGPU's error at the first draw.
     *
     * With it the engine makes no instance storage: `storageBuffer` is left undefined (its type stays `GPUBuffer`,
     * to break no compile in 1.3.x), an indirect batch gets no source buffer, `updateBatchData` refuses the batch,
     * and the caller writes its records and sets `currentInstanceCount` itself. `cameraBuffer`, `storage`,
     * `strideFloats` and `maxInstances` describe the group the engine would make, so each is refused.
     *
     * Many batches' records in one buffer of the caller's (Tessel's TS-11): give every batch of a pipeline the same
     * group over the whole buffer, and each its first record as {@link firstInstance}. `instance_index` counts from
     * it, so `instances[instance_index]` reads the batch's own records.
     */
    group0?: GPUBindGroupEntry[] | GPUBindGroup;

    /**
     * The arguments an indirect batch draws from (Axion's NG-40; docs/draw-loop-design.md §7): five `u32` at
     * {@link indirectOffset}, in a buffer of the caller's with `INDIRECT` usage, so many batches' arguments can share
     * one buffer, cleared by one write. Given it, the batch makes no arguments buffer of its own, and `clearBatch`
     * never frees this one. Needs `isIndirect`.
     */
    indirectBuffer?: GPUBuffer;
    /** The byte offset of the arguments in {@link indirectBuffer}: a multiple of 4, with 20 bytes past it. Default 0. */
    indirectOffset?: number;

    /**
     * The first instance a direct draw draws (docs/draw-loop-design.md §7): `@builtin(instance_index)` counts from
     * it, so a batch reads its records from there. A non-negative integer; default 0. Refused on an indirect batch,
     * whose arguments carry their own. The batch's {@link RenderBatch.firstInstance} after.
     */
    firstInstance?: number;
    /**
     * The first vertex of a batch drawn without index and vertex buffers (`draw`). A non-negative integer; default
     * 0. Refused on an indirect batch.
     */
    firstVertex?: number;

    /**
     * Bind the batch's instance storage at group 0, binding 1 (1.3.1). Default `true`. `false` binds the
     * camera alone, for a shader that reads no instances (a sky, a fullscreen pass), which `layout: 'auto'`
     * would otherwise refuse. The storage buffer is still allocated, so `updateBatchData` still sets the
     * instance count. The shader must still use the camera.
     */
    storage?: boolean;

    /** Vertices per instance of a batch with no index and vertex buffers (1.3.1). Default 3. */
    vertexCount?: number;

    /**
     * The group-0 binding-0 camera uniform, defaulting to `ctx.cameraUniformBuffer`
     * (shadows-design.md §12.1). This is what makes "a cascade is a camera" true end-to-end —
     * and it is the enabling change for every future off-main-view render: shadows, reflection
     * probes, IBL capture, editor picking passes.
     */
    cameraBuffer?: GPUBuffer;

    /**
     * Per-batch viewport, in attachment pixels: `[x, y, width, height]`
     * (shadows-atlas-design.md §12.1). When set, the render pass scopes this batch's
     * rasterization to the rectangle via `setViewport` + `setScissorRect` — the change the
     * shadow atlas rests on (§6.2: a clip-space remap bleeds into neighbouring tiles because
     * clipping still happens against the full attachment). Inert when omitted.
     */
    viewport?: [x: number, y: number, width: number, height: number];

    // Extensions
    material?: Material;

    // GPU-Driven Rendering (Strictly visual properties now)
    isIndirect?: boolean;
    sharedSourceBuffer?: GPUBuffer; // External buffer containing instance data (populated by a ComputeStage)
}

/** Where a batch's draw starts in its index and vertex buffers: `setBatchGeometry`'s sixth argument (TS-10). */
export interface BatchGeometryRange {
    /** The first index drawn: a non-negative integer. Default 0. */
    firstIndex?: number;
    /** Added to each index before the vertex is fetched: an integer, negative allowed. Default 0. */
    baseVertex?: number;
}

export class RenderBatch {
    /**
     * The batch's name (item 28): its config's `label`, else `"<pass name> #<index>"`. What the engine's refusals
     * about the batch quote.
     */
    public label: string = '';
    public pipeline!: GPURenderPipeline;
    /** The instance storage the engine made. Undefined for a batch whose `group0` was given (docs/draw-loop-design.md §8.2). */
    public storageBuffer!: GPUBuffer;
    public bindGroup!: GPUBindGroup;
    public stride: number = 0;

    // Geometry
    public vertexBuffer: GPUBuffer | null = null;
    public indexBuffer: GPUBuffer | null = null;
    public indexCount: number = 0;
    public indexFormat: GPUIndexFormat = 'uint16';
    /** Vertices per instance when the batch has no index and vertex buffers (1.3.1). Mutable. */
    public vertexCount: number = 3;
    /**
     * The first index a direct indexed draw reads, and what is added to each index (TS-10; docs/draw-loop-design.md
     * §7), so a mesh can be a range of a buffer shared with others. Set by `setBatchGeometry`'s range, checked there;
     * mutable, as `indexCount` is.
     */
    public firstIndex: number = 0;
    public baseVertex: number = 0;
    /** The first vertex of a draw without index and vertex buffers. Mutable. */
    public firstVertex: number = 0;
    /** The first instance of a direct draw: `@builtin(instance_index)` counts from it (§7, §8.3). Mutable. */
    public firstInstance: number = 0;

    // Instancing
    public currentInstanceCount: number = 0;
    public maxInstanceCount: number = 0;

    // Indirect Drawing
    public isIndirect: boolean = false;
    public indirectBuffer?: GPUBuffer;
    /**
     * The byte offset of the five `u32` an indirect batch draws from in {@link indirectBuffer} (Axion's NG-40). A
     * multiple of 4; mutable, so a batch can be pointed at another record of the same buffer.
     */
    public indirectOffset: number = 0;
    public sourceStorageBuffer?: GPUBuffer;

    /**
     * Per-batch viewport in attachment pixels (shadows-atlas-design.md §12.1). Copied from
     * `PipelineConfig.viewport` at creation; mutable so a system (the shadow atlas) can retarget
     * a batch when its tile moves without rebuilding the pipeline.
     */
    public viewport?: [x: number, y: number, width: number, height: number];

    /**
     * The batch's own groups, by index. The pass walks them by index, from 0 to the device's `maxBindGroups` − 1
     * (docs/draw-loop-design.md §5), so an object or an array serves; an index past that is never set (the engine's
     * setters refuse one). A group at 0 replaces the batch's {@link bindGroup}.
     */
    public customBindGroups: { [groupIndex: number]: GPUBindGroup } = {};
}

// =========================================================
// GLOBAL ENGINE TYPES
// =========================================================

export interface EngineInitResult {
    success: boolean;
    enabledFeatures: ReadonlySet<string>;
    error?: string;
    /** Why init failed (1.3.1), on every failure. See {@link InitFailureCode}. */
    code?: InitFailureCode;
}

/**
 * Options for `NullGraph.init(canvas, options)` / `WebGPUContext.init`.
 *
 * Two of them change *where the engine runs* rather than how it renders
 * (docs/handoff.md, Cycle A):
 *
 * - **`device`** adopts a `GPUDevice` another library already created — ONNX Runtime Web's
 *   `await ort.env.webgpu.device` is the motivating case — so both libraries share buffers with
 *   zero copies. NullGraph never destroys a device it adopted.
 * - **`canvas = null`** renders the main-screen pass into an offscreen texture
 *   (`engine.screenTexture`) instead of a canvas, which is what runs the engine in Node (Dawn) and
 *   in tests. `width` and `height` are then required, because there is no canvas to size from.
 */
export interface EngineInitOptions {
    /** Optional features to request. Missing ones warn rather than fail (they are optional). */
    desiredFeatures?: GPUFeatureName[];
    /** Adapter preference. Refused together with `device` — an adopted device has no adapter request. */
    powerPreference?: 'low-power' | 'high-performance';
    /**
     * Opportunistically enable supported `PROGRESSION_FEATURES` and raise `PROGRESSION_LIMITS` to
     * the adapter's values. Default `true`; `false` gives a device with WebGPU's default limits,
     * the baseline every module must run on. Refused together with `device`: features and limits
     * are fixed when a device is created, so an adopted device's are read, never negotiated.
     */
    autoNegotiate?: boolean;
    /** Render size in pixels. Defaults to the canvas size; required when `canvas` is `null`. */
    width?: number;
    height?: number;
    /**
     * Create the depth texture with `TEXTURE_BINDING` so it can be sampled
     * (environment-aerial-design.md §9.1). Default `false`, because the flag can cost
     * depth-compression fast paths every frame whether or not anything samples it.
     */
    samplableDepth?: boolean;
    /**
     * Reverse the camera's depth: 1 at the near plane, 0 at the far, in a `'depth32float'` texture
     * (docs/reversed-depth-design.md). It holds layers millimetres apart at any distance from the origin.
     * Default `false`: the depth, the texture and every default are as before. When `true`:
     * - make the camera with `new Camera(fov, aspect, near, far, { reversedDepth: true })`; `updateCamera`
     *   refuses a standard one;
     * - the main-screen pass clears to 0, and its batches compare `'greater'` unless they say otherwise;
     * - a pass of your own that holds this camera's depth says so: `{ reversedDepth: true, depthFormat }`.
     */
    reversedDepth?: boolean;
    /**
     * Adopt this device instead of requesting one. Capabilities are read from what the device
     * already has; nothing is negotiated, and NullGraph never calls `device.destroy()` on it.
     */
    device?: GPUDevice;
    /**
     * Main-screen color format. Defaults to `navigator.gpu.getPreferredCanvasFormat()` with a
     * canvas, and to `'rgba8unorm'` without one (byte order a PNG writer can take as-is).
     */
    format?: GPUTextureFormat;
    /**
     * Reject with a {@link NullGraphInitError} (its `code`, its `cause`) when init fails, and log nothing
     * (1.3.1). Default `false`: init resolves `{ success: false, error, code }` and logs the error, as before.
     */
    throwOnFailure?: boolean;
}

// =========================================================
// GPU CAPABILITY NEGOTIATION
// =========================================================

/**
 * A structured, queryable snapshot of the optional WebGPU features (and subgroup
 * sizes) that were successfully negotiated when the device was created. Downstream
 * systems read this instead of re-probing the adapter — e.g. the clustered
 * {@link LightSystem} checks `capabilities.subgroups` to pick a subgroup-accelerated
 * binning kernel over the universal atomic one.
 *
 * Booleans mirror the entries NullGraph opportunistically enables (see
 * `PROGRESSION_FEATURES` in `WebGPUContext`). Detection is deliberately broader than
 * current usage: `shaderF16`, `bgra8unormStorage`, and `dualSourceBlending` are surfaced
 * as groundwork so those features can be adopted later without re-plumbing negotiation.
 */
export interface GPUCapabilities {
    /** The features actually granted on the `GPUDevice`. */
    readonly features: ReadonlySet<GPUFeatureName>;

    /** Subgroup ops (`subgroupAdd`/`subgroupElect`/…, `enable subgroups;`) are available. */
    readonly subgroups: boolean;
    /** 16-bit floats (`enable f16;`) are available in WGSL. */
    readonly shaderF16: boolean;
    /** `bgra8unorm` is usable as a storage texture (`STORAGE_BINDING`). */
    readonly bgra8unormStorage: boolean;
    /** Dual-source blending (`@blend_src(0/1)`) is available. */
    readonly dualSourceBlending: boolean;
    /** Timestamp queries (`GPUProfiler`, a node's `timestampWrites`) are available (1.3.1). */
    readonly timestampQuery: boolean;

    /** Minimum hardware subgroup size; `0` when subgroups are unavailable/unreported. */
    readonly subgroupMinSize: number;
    /** Maximum hardware subgroup size; `0` when subgroups are unavailable/unreported. */
    readonly subgroupMaxSize: number;

    /** Convenience membership test against the enabled feature set. */
    has(feature: GPUFeatureName): boolean;
}

// =========================================================
// COMPUTE STAGE CONFIGURATIONS
// =========================================================

export interface BufferClearConfig {
    buffer: GPUBuffer;
    offset: number;
    data: Uint32Array | Float32Array;
}

export interface ComputeStageConfig {
    name: string;
    /** WGSL with `cs_main`. Exactly one of `shaderCode` and {@link pipeline} (1.3.1: before, it was required). */
    shaderCode?: string;
    /**
     * A compute pipeline compiled once, by `engine.compileComputePipelineAsync` or elsewhere (1.3.1): the stage
     * compiles nothing. The pipeline stays the caller's.
     */
    pipeline?: GPUComputePipeline;

    // Dispatch dimensions or a function for dynamic evaluation (e.g., resizing window)
    dispatchCount?: [number, number, number] | (() => [number, number, number]);

    /**
     * @deprecated Ignored. The WGSL's `@workgroup_size(...)` sets the workgroup size;
     * size `dispatchCount` from that. Retained for compatibility in 1.x; removal planned for 2.0.
     */
    workgroupSize?: [number, number, number];

    // Declarative buffer resets executed exactly before this shader runs
    preClearBuffers?: BufferClearConfig[];

    /**
     * Take the workgroup count from a **GPU buffer** instead of `dispatchCount`
     * (`dispatchWorkgroupsIndirect`). Three `u32` — `[x, y, z]` — at `indirectOffset`.
     *
     * This is what removes over-dispatch. `dispatchCount` can only be built from values the CPU
     * knows, so every stage whose real workload is a GPU-side count currently dispatches against a
     * *cap* and lets idle threads early-out — `VisibilitySystem` dispatches
     * `ceil(instanceCount / 64)` workgroups when the surviving count is a fraction of that, and a
     * broadphase pair list has no CPU-known bound at all. With this, a prior compute stage writes
     * the exact count and the dispatch is exact.
     *
     * The buffer needs `INDIRECT` usage, and almost always `STORAGE` too, since the stage that
     * writes it is a compute shader. `createComputeStage` refuses a buffer missing either
     * (`BufferManager.createDispatchIndirectBuffer` allocates a correct one).
     *
     * **The producing kernel must clamp.** Nothing on the CPU can validate a value the GPU wrote,
     * so a count above `device.limits.maxComputeWorkgroupsPerDimension` is the caller's to prevent
     * — see that helper's note.
     *
     * Core WebGPU. No feature flag, no detection.
     */
    indirectBuffer?: GPUBuffer;

    /** Byte offset of the `[x, y, z]` triple. Must be a multiple of 4. Default 0. */
    indirectOffset?: number;
}

export class ComputeStageNode {
    /**
     * What `RenderPipeline.render` dispatches on (1.3.1), where it used `instanceof`: a stage made by a second
     * bundled copy of null-graph runs too.
     */
    public readonly kind = 'compute' as const;
    public name: string;
    public computePipeline!: GPUComputePipeline;

    /**
     * Timestamps for this stage alone (1.3.1), e.g. from `GPUProfiler.track`. A timed stage runs in a compute
     * pass of its own, so the pass is split before and after it. Mutable; needs `timestamp-query`.
     */
    public timestampWrites?: GPUComputePassTimestampWrites;
    public customBindGroups: { [key: number]: GPUBindGroup } = {};
    public preClearBuffers: BufferClearConfig[];

    /**
     * Set `false` to skip this stage — its `preClearBuffers` **and** its dispatch — for a frame,
     * without splicing it out of the sequence array. Mutable and checked per frame by
     * `RenderPipeline`, so a system that owns many stages can gate them cheaply.
     *
     * The shadow atlas uses this: a cached tile that is not being re-rendered should not pay for
     * its caster cull either (shadows-atlas-design.md §8). Defaults to `true`, so every existing
     * stage runs exactly as before.
     */
    public enabled: boolean = true;

    /**
     * Buffer holding `[x, y, z]` workgroup counts — see {@link ComputeStageConfig.indirectBuffer}.
     * Mutable, so a system can retarget a stage at a different count buffer without rebuilding the
     * pipeline (the same reason `RenderBatch.viewport` is mutable).
     */
    public indirectBuffer?: GPUBuffer;

    /** Byte offset into {@link indirectBuffer}. */
    public indirectOffset: number = 0;

    private _dispatchCount: [number, number, number] | (() => [number, number, number]);

    constructor(config: ComputeStageConfig) {
        this.name = config.name;
        this._dispatchCount = config.dispatchCount || [1, 1, 1];
        this.indirectBuffer = config.indirectBuffer;
        this.indirectOffset = config.indirectOffset ?? 0;

        // Moved into the constructor where config is actively scoped
        this.preClearBuffers = config.preClearBuffers || [];
    }

    /** True when this stage takes its workgroup count from a buffer rather than from the CPU. */
    public get isIndirect(): boolean {
        return this.indirectBuffer !== undefined;
    }

    public get dispatchCount(): [number, number, number] {
        if (typeof this._dispatchCount === 'function') {
            return this._dispatchCount();
        }
        return this._dispatchCount;
    }
}