import { Camera } from './Camera';
import { BufferManager } from './BufferManager';
import { RenderPassConfig, RenderPassNode } from "./RenderPass";
import { EngineInitOptions, EngineInitResult, PipelineConfig, RenderBatch, ComputeStageConfig, ComputeStageNode, GPUCapabilities, RenderPipelineOptions, PipelineTargets, BatchGeometryRange } from "./types";
import { NullGraphInitError, messageOf } from './errors';
import { CAMERA_LAYOUT } from './cameraLayout';
export * from "./types";

// Internal Modules
import { WebGPUContext } from './WebGPUContext';
import { BatchManager } from './BatchManager';
import { RenderPipeline } from './RenderPipeline';
import { TextureManager } from "./TextureManager";

export class NullGraph {
    // Public API Contracts
    public device!: GPUDevice;
    public bufferManager!: BufferManager;
    public textureManager!: TextureManager;

    // We expose the raw context as readonly so users can access core buffers
    // like ctx.cameraUniformBuffer for their custom compute stages.
    public readonly ctx = new WebGPUContext();

    private batchManager!: BatchManager;
    private renderPipeline!: RenderPipeline;

    // Legacy tracking arrays (Optional in DOD, but kept for memory management / fallback)
    private passes: RenderPassNode[] = [];
    private batches: RenderBatch[] = [];
    private computeStages: ComputeStageNode[] = [];

    /** The canvas being presented to, or `null` when the engine renders headless. */
    public canvas: HTMLCanvasElement | OffscreenCanvas | null = null;

    // Engine State
    public isDestroyed: boolean = false;

    /**
     * Acquire (or adopt) a device and set up the main-screen target.
     *
     * @param canvas The canvas to present to, or `null` to render headless — the main-screen pass
     *   then draws into {@link screenTexture}, which is how the engine runs in Node (Dawn), in
     *   tests, and in render-to-PNG tooling. `null` needs `options.width` and `options.height`.
     * @param options See {@link EngineInitOptions}. `{ device }` adopts an existing device (e.g.
     *   ONNX Runtime Web's `await ort.env.webgpu.device`) so the two share buffers with no copy.
     *   `samplableDepth` is required by `AerialPerspective.getApplyPass()` when it uses the
     *   engine's own depth buffer. `throwOnFailure` (1.3.1) makes a failure reject with a
     *   {@link NullGraphInitError} instead of resolving `{ success: false }`.
     * @returns On failure, `{ success: false, error, code }` (1.3.1: `code`), with the error logged.
     */
    public async init(
        canvas: HTMLCanvasElement | OffscreenCanvas | null,
        options: EngineInitOptions = {},
    ): Promise<EngineInitResult> {
        try {
            this.canvas = canvas;

            await this.ctx.init(canvas, options);

            this.device = this.ctx.device;
            this.bufferManager = new BufferManager(this.device);
            this.batchManager = new BatchManager(this.ctx);
            this.renderPipeline = new RenderPipeline(this.ctx);
            this.textureManager = new TextureManager(this.device);

            this.isDestroyed = false;

            return {
                success: true,
                enabledFeatures: this.device.features
            };
        } catch (e) {
            const failure = e instanceof NullGraphInitError ? e : new NullGraphInitError('INIT_FAILED', messageOf(e), e);
            if (options.throwOnFailure) throw failure;
            console.error("NullGraph Initialization Failed:", e);
            return {
                success: false,
                enabledFeatures: new Set(),
                error: failure.message,
                code: failure.code,
            };
        }
    }

    public resize(width: number, height: number): void {
        this.ctx.resize(width, height);
    }

    public get width(): number {
        return this.ctx.width;
    }

    public get height(): number {
        return this.ctx.height;
    }

    /**
     * The negotiated optional-feature snapshot (subgroups, shader-f16, storage formats,
     * dual-source blending, subgroup sizes). Valid only after a successful {@link init}.
     * See {@link GPUCapabilities}.
     */
    public get capabilities(): GPUCapabilities {
        return this.ctx.capabilities;
    }

    /**
     * Whether the camera's depth is reversed: 1 at the near plane, 0 at the far (`init`'s `reversedDepth`;
     * docs/reversed-depth-design.md). Fixed at init.
     */
    public get reversedDepth(): boolean {
        return this.ctx.reversedDepth;
    }

    /** The format of the engine's depth texture: `'depth32float'` when {@link reversedDepth}, else `'depth24plus'`. */
    public get depthFormat(): GPUTextureFormat {
        return this.ctx.depthFormat;
    }

    /**
     * The offscreen texture the main-screen pass renders into when the engine was initialised
     * without a canvas (`init(null, …)`); `undefined` with a canvas. `RENDER_ATTACHMENT |
     * COPY_SRC`, in `engine.ctx.format` (`'rgba8unorm'` unless `options.format` said otherwise),
     * so a test can `copyTextureToBuffer` the finished frame.
     */
    public get screenTexture(): GPUTexture | undefined {
        return this.ctx.screenTexture;
    }

    /**
     * Release everything this engine created on the GPU, and stop rendering
     * (offline-films-browser-design.md §12):
     * - the buffers its batches allocated — never a `sharedSourceBuffer`, geometry or a camera buffer
     *   the caller passed in;
     * - the textures its texture manager made;
     * - the screen and depth targets, the camera uniform, and the canvas's configuration;
     * - the device, only if the engine requested it: an adopted device is its owner's.
     *
     * Passes and stages are forgotten, and `render()` does nothing afterwards. Extras own their own
     * resources (PostChain, LightSystem, …): destroy them first. Idempotent, and safe after an init that
     * failed part-way; every release is attempted, and failures are thrown together afterwards.
     */
    public destroy(): void {
        if (this.isDestroyed) return;
        this.isDestroyed = true;
        const errors: unknown[] = [];
        const attempt = (release: () => void) => { try { release(); } catch (e) { errors.push(e); } };
        attempt(() => this.batchManager?.destroy());
        attempt(() => this.textureManager?.destroy());
        attempt(() => this.ctx.destroy());
        this.passes = [];
        this.batches = [];
        this.computeStages = [];
        if (errors.length === 1) throw errors[0];
        if (errors.length > 1) throw new AggregateError(errors, `NullGraph.destroy: ${errors.length} releases failed.`);
    }

    public clearPasses(): void {
        this.passes = [];
    }

    public clearBatches(): void {
        this.batches = [];
    }

    // =========================================================
    // PIPELINE NODE CREATION
    // =========================================================

    public createPass(config: RenderPassConfig): RenderPassNode {
        const pass = new RenderPassNode(config);
        // A main-screen pass draws into the engine's depth texture, so its depth is the engine's
        // (docs/reversed-depth-design.md §6.3): reversed, it clears to 0, its far plane, and to nothing else.
        if (pass.isMainScreenPass) {
            pass.reversedDepth = this.ctx.reversedDepth;
            pass.depthFormat = this.ctx.depthFormat;
            if (this.ctx.reversedDepth) {
                if (config.depthClearValue !== undefined && config.depthClearValue !== 0) {
                    throw new Error(`RenderPassNode "${config.name}": a reversed depth clears to 0, its far plane, not ${config.depthClearValue}.`);
                }
                pass.depthClearValue = 0;
            }
        }
        this.passes.push(pass);
        return pass;
    }

    /**
     * Forget a pass made by {@link createPass} (1.2.1): `render()` without a sequence stops drawing it,
     * and the engine no longer holds it. Its batches are not touched: clear them first
     * ({@link clearBatch}) to free their buffers. True when the engine was holding it.
     */
    public removePass(pass: RenderPassNode): boolean {
        const index = this.passes.indexOf(pass);
        if (index === -1) return false;
        this.passes.splice(index, 1);
        return true;
    }

    public createComputeStage(config: ComputeStageConfig): ComputeStageNode {
        const stage = this.batchManager.createComputeStage(config);
        this.computeStages.push(stage);
        return stage;
    }

    /**
     * The same stage as createComputeStage, compiled with createComputePipelineAsync: frames can go
     * on while it compiles. A shader that does not compile rejects with an error naming the stage.
     */
    public async createComputeStageAsync(config: ComputeStageConfig): Promise<ComputeStageNode> {
        const stage = await this.batchManager.createComputeStageAsync(config);
        this.computeStages.push(stage);
        return stage;
    }

    /**
     * Forget a stage made by {@link createComputeStage} or {@link createComputeStageAsync} (1.2.1). The
     * engine holds every stage it makes until {@link destroy}; a world that replaces its stages removes
     * the old ones, so their pipelines and bind groups can be collected once nothing else holds them. A
     * sequence that still lists the stage still runs it: drop it from the sequence too. True when the
     * engine was holding it.
     */
    public removeComputeStage(stage: ComputeStageNode): boolean {
        const index = this.computeStages.indexOf(stage);
        if (index === -1) return false;
        this.computeStages.splice(index, 1);
        return true;
    }

    /**
     * Compile a render pipeline once, for any number of batches (1.3.1): `createBatch(pass, { pipeline, … })`
     * then compiles nothing. Compiled with createRenderPipelineAsync, so frames go on meanwhile.
     *
     * @param target The pass its batches will draw in, or `{ depth }` before that pass exists: a main-screen
     *   pass, or one with a depth attachment, gives the pipeline depth state.
     * @param options The shader and everything that shapes the pipeline (`RenderPipelineOptions`), checked as
     *   `createBatch` checks them.
     * @returns The pipeline, which stays the caller's. A shader that does not compile rejects with a
     *   `NullGraphCompileError` (kind `'render pipeline'`) carrying what the device said about its WGSL.
     */
    public compileRenderPipelineAsync(target: RenderPassNode | PipelineTargets, options: RenderPipelineOptions): Promise<GPURenderPipeline> {
        return this.batchManager.compileRenderPipelineAsync(target, options);
    }

    /**
     * Compile a compute pipeline once, for any number of stages (1.3.1): `createComputeStage({ pipeline, … })`
     * then compiles nothing. A shader that does not compile rejects with a `NullGraphCompileError` (kind
     * `'compute pipeline'`).
     */
    public compileComputePipelineAsync(options: { name: string; shaderCode: string }): Promise<GPUComputePipeline> {
        return this.batchManager.compileComputePipelineAsync(options);
    }

    public createBatch(pass: RenderPassNode, config: PipelineConfig): RenderBatch {
        const batch = this.batchManager.createBatch(pass, config);
        this.batches.push(batch);
        return batch;
    }

    /**
     * The same batch as {@link createBatch}, its render pipeline compiled with
     * createRenderPipelineAsync (1.2.1): frames go on while it compiles, so a world can be rebuilt
     * without freezing the one on screen. Nothing is allocated and the pass is untouched until the
     * pipeline exists. A shader that does not compile rejects with an error naming the batch and what
     * the device said about its WGSL; so does an engine destroyed before the batch is returned. The
     * config is read once, at the call: changing or reusing it meanwhile changes nothing about this batch.
     * Given a compiled `pipeline` (1.3.1), it compiles nothing.
     */
    public async createBatchAsync(pass: RenderPassNode, config: PipelineConfig): Promise<RenderBatch> {
        // Named as BatchManager names it, from the config as it is now.
        const label = config.label ?? `${pass.name} #${pass.batches.length}`;
        const batch = await this.batchManager.createBatchAsync(pass, config, () => !this.isDestroyed);
        // destroy() may run between the batch's allocation and this continuation (the 1.2.1 review): it freed
        // the batch's buffers with every other's. Such a batch is never tracked again, nor returned.
        if (this.isDestroyed) {
            throw new Error(`NullGraph: batch "${label}" was finished as the engine was destroyed; its buffers went with the engine.`);
        }
        this.batches.push(batch);
        return batch;
    }

    public clearBatch(pass: RenderPassNode, batch: RenderBatch): void {
        if (typeof this.batchManager.clearBatch === 'function') {
            this.batchManager.clearBatch(pass, batch);
        }

        const globalIndex = this.batches.indexOf(batch);
        if (globalIndex !== -1) {
            this.batches.splice(globalIndex, 1);
        }
    }

    // =========================================================
    // DATA & RESOURCE BINDING
    // =========================================================

    /**
     * A batch's index and vertex buffers. Given `range` (item 28, TS-10), a direct draw reads its `indexCount`
     * indices from `range.firstIndex`, each added to `range.baseVertex` (negative allowed): many meshes in one
     * buffer. The range must fit the index buffer, and an indirect batch, whose arguments carry their own, refuses
     * one. Without it both are 0.
     */
    public setBatchGeometry(batch: RenderBatch, vertexBuffer: GPUBuffer, indexBuffer: GPUBuffer, indexCount: number, format: GPUIndexFormat = 'uint16', range?: BatchGeometryRange): void {
        this.batchManager.setBatchGeometry(batch, vertexBuffer, indexBuffer, indexCount, format, range);
    }

    public updateBatchData(batch: RenderBatch, rawData: Float32Array, instanceCount: number): void {
        this.batchManager.updateBatchData(batch, rawData, instanceCount);
    }

    public createTextureBindGroup(
        batch: RenderBatch,
        textureView: GPUTextureView | GPUTextureView[],
        sampler: GPUSampler,
        extraEntries: GPUBindGroupEntry[] = [],
        groupIndex: number = 1
    ): GPUBindGroup {
        return this.batchManager.createTextureBindGroup(batch, textureView, sampler, extraEntries, groupIndex);
    }

    /**
     * Binds custom data exclusively to a RenderBatch's graphics pipeline.
     */
    public setRenderPassBindGroup(batch: RenderBatch, entries: GPUBindGroupEntry[], groupIndex: number = 1): void {
        return this.batchManager.setRenderPassBindGroup(batch, entries, groupIndex);
    }

    /**
     * NEW: Binds custom data exclusively to a standalone ComputeStageNode.
     */
    public setComputePassBindGroup(stage: ComputeStageNode, entries: GPUBindGroupEntry[], groupIndex: number = 0): void {
        return this.batchManager.setComputePassBindGroup(stage, entries, groupIndex);
    }

    public updateCamera(camera: Camera): void {
        // A standard camera on a reversed engine draws nothing through 'greater' (docs/reversed-depth-design.md
        // §6.5). Judged by the projection uploaded, whose [10] is negative standard and positive reversed. The
        // other way round, a reversed camera on a standard engine, is 1.3.1's reverse-Z by hand (core guide),
        // which stays allowed.
        if (this.ctx.reversedDepth && !(camera.bufferData[CAMERA_LAYOUT.proj + 10] > 0)) {
            throw new Error('NullGraph.updateCamera: this engine\'s depth is reversed; make the camera with { reversedDepth: true }.');
        }
        this.device.queue.writeBuffer(
            this.ctx.cameraUniformBuffer,
            0,
            camera.bufferData.buffer,
            camera.bufferData.byteOffset,
            camera.bufferData.byteLength // <--- USE THIS INSTEAD OF 20 * 4
        );
    }

    //----------


    // =========================================================
    // EXECUTION
    // =========================================================

    /**
     * Executes the WebGPU render loop.
     * @param pipelineSequence An explicit, linear array of compute and render stages.
     */
    public render(pipelineSequence?: (ComputeStageNode | RenderPassNode)[]): void {
        if (this.isDestroyed) return;

        // If the user provides an explicit pipeline array, use it (The Modern DOD Way)
        // If not, fallback to rendering the tracked passes (The Legacy Way)
        const sequenceToRender = pipelineSequence || this.passes;

        this.renderPipeline.render(sequenceToRender);
    }
}