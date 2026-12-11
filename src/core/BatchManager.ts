import { RenderPassNode } from "./RenderPass";
import { Material, PipelineConfig, RenderBatch, ComputeStageConfig, ComputeStageNode, RenderPipelineOptions, PipelineTargets } from "./types";
import { WebGPUContext } from "./WebGPUContext";
import { NullGraphCompileError, messageOf } from "./errors";

/**
 * What a render pipeline is compiled for: whether its pass has depth, whether it is the main screen, and its
 * depth's convention and format (docs/reversed-depth-design.md §6.4). A main-screen pass's are the engine's,
 * read here and not from the node, which need not come from createPass.
 */
interface TargetInfo { depth: boolean; main: boolean; reversed: boolean; format?: GPUTextureFormat; }

function targetInfo(target: RenderPassNode | PipelineTargets, ctx: WebGPUContext): TargetInfo {
    if ((target as RenderPassNode).kind === 'render') {
        const pass = target as RenderPassNode;
        if (pass.isMainScreenPass) return { depth: true, main: true, reversed: ctx.reversedDepth, format: ctx.depthFormat };
        return { depth: pass.depthStencilAttachment !== undefined, main: false, reversed: pass.reversedDepth ?? false, format: pass.depthFormat };
    }
    const targets = target as PipelineTargets;
    return { depth: !!targets.depth, main: false, reversed: !!targets.reversedDepth };
}

/**
 * The fields that shape a render pipeline (1.3.1). A batch given a compiled `pipeline` refuses each one by
 * name: it could only be ignored.
 */
const PIPELINE_SHAPE: readonly (keyof RenderPipelineOptions)[] = [
    'vertexLayouts', 'topology', 'cullMode', 'frontFace', 'targetFormats', 'targetFormat', 'blend', 'targetBlends',
    'depthWriteEnabled', 'depthCompare', 'depthFormat', 'depthBias', 'depthBiasSlopeScale', 'depthBiasClamp',
    'multisample', 'depthOnly',
];

/** Exactly one of `shaderCode` and `pipeline`, and nothing a given pipeline would ignore (1.3.1). */
function checkSource(what: string, config: { shaderCode?: string; pipeline?: unknown }, shape: readonly string[] = []): void {
    const code = config.shaderCode !== undefined, given = config.pipeline !== undefined;
    if (code === given) {
        throw new Error(`${what}: give exactly one of shaderCode and pipeline (got ${code ? 'both' : 'neither'}).`);
    }
    if (!given) return;
    for (const field of shape) {
        if ((config as Record<string, unknown>)[field] !== undefined) {
            throw new Error(`${what}: ${field} shapes a pipeline, and this one is compiled; give it to compileRenderPipelineAsync.`);
        }
    }
}

/**
 * Refuse pipeline state that would be ignored or cannot match its target (1.3.1): depth state without depth,
 * a depth format or a sample count the main screen does not have, blends that do not match the targets.
 */
function checkPipelineState(what: string, options: Omit<RenderPipelineOptions, 'shaderCode'>, target: TargetInfo, targets: number): void {
    if (!target.depth) {
        for (const field of ['depthFormat', 'depthBias', 'depthBiasSlopeScale', 'depthBiasClamp'] as const) {
            if (options[field] !== undefined) {
                throw new Error(`${what}: ${field} needs a depth attachment; this pass has none.`);
            }
        }
        if (target.reversed) throw new Error(`${what}: reversedDepth describes a depth target; this one has none.`);
    }
    if (target.main && options.depthFormat !== undefined && options.depthFormat !== target.format) {
        throw new Error(`${what}: a main-screen pass draws into the engine's ${target.format} texture, not ${options.depthFormat}.`);
    }
    // A pass that declared its depth's format (docs/reversed-depth-design.md §6.4): another is a validation
    // error at the first draw, so say so here.
    if (!target.main && target.format !== undefined && options.depthFormat !== undefined && options.depthFormat !== target.format) {
        throw new Error(`${what}: this pass's depth is ${target.format}, not ${options.depthFormat}.`);
    }
    if (target.main && (options.multisample?.count ?? 1) > 1) {
        throw new Error(`${what}: a main-screen pass is single-sampled; multisample needs a pass of its own.`);
    }
    if (options.targetBlends) {
        if (options.blend) throw new Error(`${what}: give blend or targetBlends, not both.`);
        if (options.targetBlends.length !== targets) {
            throw new Error(`${what}: targetBlends has ${options.targetBlends.length} entries for ${targets} color target(s).`);
        }
    }
}

/** Bytes in a `dispatchWorkgroupsIndirect` argument triple: three `u32`. */
export const DISPATCH_INDIRECT_BYTES = 12;

/**
 * Refuse an indirect dispatch that cannot work, at stage creation, naming the offender.
 *
 * Every condition here fails the same silent way at runtime — the dispatch is dropped, the buffer
 * the kernel was supposed to fill stays at whatever it was, and the symptom appears in whatever
 * *reads* that buffer, one or two subsystems downstream. "Nothing is drawn" does not point at a
 * missing usage flag on a dispatch-args buffer.
 */
function validateIndirectDispatch(config: ComputeStageConfig): void {
    const buffer = config.indirectBuffer;
    if (!buffer) {
        if (config.indirectOffset !== undefined) {
            throw new Error(
                `ComputeStage "${config.name}": indirectOffset was set without an indirectBuffer. ` +
                `The offset addresses a buffer that does not exist; the stage would dispatch from ` +
                `dispatchCount and silently ignore it.`);
        }
        return;
    }

    const offset = config.indirectOffset ?? 0;
    if (!Number.isInteger(offset) || offset < 0 || offset % 4 !== 0) {
        throw new Error(
            `ComputeStage "${config.name}": indirectOffset ${offset} must be a non-negative ` +
            `multiple of 4 — the dispatch arguments are three u32.`);
    }
    if ((buffer.usage & GPUBufferUsage.INDIRECT) === 0) {
        throw new Error(
            `ComputeStage "${config.name}": indirectBuffer lacks GPUBufferUsage.INDIRECT, so the ` +
            `dispatch cannot read its workgroup count. Allocate it with ` +
            `bufferManager.createDispatchIndirectBuffer(), or add INDIRECT | STORAGE to its usage.`);
    }
    // Not fatal on its own — a caller may fill the triple with writeBuffer — but a stage taking its
    // count from a buffer no shader can write is almost always a wiring mistake, and saying so
    // costs nothing.
    if ((buffer.usage & GPUBufferUsage.STORAGE) === 0 && (buffer.usage & GPUBufferUsage.COPY_DST) === 0) {
        throw new Error(
            `ComputeStage "${config.name}": indirectBuffer has neither STORAGE nor COPY_DST usage, ` +
            `so nothing can ever write its workgroup count and the dispatch is permanently zero. ` +
            `Add STORAGE for a compute stage to fill it, or COPY_DST to write it from the CPU.`);
    }
    if (buffer.size < offset + DISPATCH_INDIRECT_BYTES) {
        throw new Error(
            `ComputeStage "${config.name}": indirectBuffer is ${buffer.size} bytes; reading three ` +
            `u32 at offset ${offset} needs ${offset + DISPATCH_INDIRECT_BYTES}.`);
    }
}

/**
 * Viewport/scissor persist across draws within a render pass, so a full-pass batch that follows a
 * viewport-scoped one silently inherits its tile. RenderPipeline restores the full viewport between
 * them, but only if it knows the attachment size. Refuse the combination it cannot fix, naming the
 * pass, rather than rendering into the wrong rect.
 */
function refuseViewportMix(pass: RenderPassNode, config: PipelineConfig): void {
    if (!pass.isMainScreenPass && !pass.size && pass.batches.length > 0) {
        const scoped = config.viewport !== undefined;
        if (pass.batches.some(b => (b.viewport !== undefined) !== scoped)) {
            throw new Error(
                `BatchManager: pass "${pass.name}" mixes viewport-scoped and full-pass batches ` +
                `but has no size, so the full viewport cannot be restored between them ` +
                `(viewport state persists across draws in a pass). Give the pass a ` +
                `size: [width, height], or give every batch in it an explicit viewport.`);
        }
    }
}

/**
 * Labels are free and are what a WebGPU error message quotes back: "[RenderPipeline "scene #2"]"
 * points at a batch, an unlabelled one points at nothing.
 */
function batchLabel(pass: RenderPassNode, config: PipelineConfig): string {
    return config.label ?? `${pass.name} #${pass.batches.length}`;
}

/**
 * A batch config as it is now (the 1.2.1 review): a caller may change or reuse its config while
 * createBatchAsync compiles, so the checks, the pipeline and the allocation all read this one copy.
 * Its plain data is copied, nested arrays and blend states included; GPU buffers and a material are
 * kept by reference, as createBatch keeps them.
 */
function snapshotConfig(config: PipelineConfig): PipelineConfig {
    const blend = (b: GPUBlendState | undefined) => b ? { color: { ...b.color }, alpha: { ...b.alpha } } : undefined;
    return {
        ...config,
        vertexLayouts: config.vertexLayouts?.map(layout => ({ ...layout, attributes: [...layout.attributes].map(a => ({ ...a })) })),
        targetFormats: config.targetFormats ? [...config.targetFormats] : undefined,
        blend: blend(config.blend),
        targetBlends: config.targetBlends?.map(blend),
        multisample: config.multisample ? { ...config.multisample } : undefined,
        viewport: config.viewport ? [...config.viewport] : undefined,
    };
}

/** A compute stage's pipeline: `cs_main`, `layout: 'auto'`, labelled with its name. */
function computeDescriptor(label: string, module: GPUShaderModule): GPUComputePipelineDescriptor {
    return { label, layout: 'auto', compute: { module, entryPoint: 'cs_main' } };
}

/** The color formats a pipeline's options give: none when depth-only, else the targets or the screen's. */
function colorFormats(options: Omit<RenderPipelineOptions, 'shaderCode'>, screen: GPUTextureFormat): GPUTextureFormat[] {
    return options.depthOnly ? [] : (options.targetFormats || [options.targetFormat || screen]);
}

export class BatchManager {
    /**
     * The buffers this manager allocated for each live batch (offline-films-browser-design.md §12). A
     * batch's own instance, indirect and source buffers are listed; a `sharedSourceBuffer`, geometry
     * and a camera buffer are the caller's and never are, so clearing or destroying never frees them.
     */
    private owned = new Map<RenderBatch, GPUBuffer[]>();

    constructor(private ctx: WebGPUContext) {}

    /**
     * Creates a pure rendering batch. No hidden compute execution. Given a compiled `pipeline` (1.3.1), it
     * compiles nothing.
     */
    public createBatch(pass: RenderPassNode, config: PipelineConfig): RenderBatch {
        refuseViewportMix(pass, config);
        const label = batchLabel(pass, config);
        this.checkBatch(pass, config, label);
        if (config.pipeline) return this.finishBatch(pass, config, config.pipeline);
        const shaderModule = this.ctx.device.createShaderModule({ label, code: config.shaderCode! });
        const pipeline = this.ctx.device.createRenderPipeline(this.pipelineDescriptor(targetInfo(pass, this.ctx), config, label, shaderModule));
        return this.finishBatch(pass, config, pipeline);
    }

    /** A batch config's source (1.3.1: shader or pipeline), its pipeline state, and its vertex count, checked. */
    private checkBatch(pass: RenderPassNode, config: PipelineConfig, label: string): void {
        const what = `batch "${label}"`;
        checkSource(what, config, PIPELINE_SHAPE);
        const target = targetInfo(pass, this.ctx);
        if (!config.pipeline) checkPipelineState(what, config, target, colorFormats(config, this.ctx.format).length);
        // Projected by the engine's camera into a depth of the other convention (docs/reversed-depth-design.md
        // §6.4): the commonest mistake, a scene pass of the caller's own left standard on a reversed engine. A
        // compiled pipeline too, whose compare came from the pass it was compiled for. A batch through another
        // camera (a cascade's, a probe's, the picker's) is its caller's to match.
        const engineCamera = !config.cameraBuffer || config.cameraBuffer === this.ctx.cameraUniformBuffer;
        if (target.depth && engineCamera && target.reversed !== this.ctx.reversedDepth) {
            const [camera, passDepth] = this.ctx.reversedDepth ? ['reversed', 'standard'] : ['standard', 'reversed'];
            throw new Error(`${what}: it projects with the engine's ${camera} camera into a ${passDepth} pass; give the pass reversedDepth: ${this.ctx.reversedDepth}.`);
        }
        if (config.vertexCount !== undefined && !(Number.isInteger(config.vertexCount) && config.vertexCount > 0)) {
            throw new Error(`${what}: vertexCount ${config.vertexCount} must be a positive integer.`);
        }
    }

    /**
     * Make a module and compile its pipeline inside a validation error scope (1.2.1; one helper since 1.3.1).
     * The scope catches the module's own error, which says what in the WGSL is wrong; the pipeline's rejection
     * only says the module is invalid. A failure rejects with a NullGraphCompileError, nothing raised uncaptured;
     * the scope is popped even when making the module throws.
     */
    private async compiled<T>(kind: NullGraphCompileError['kind'], label: string, code: string, compile: (module: GPUShaderModule) => Promise<T>): Promise<T> {
        const device = this.ctx.device;
        let compiling: Promise<T>, scope: Promise<GPUError | null>;
        device.pushErrorScope('validation');
        try {
            compiling = compile(device.createShaderModule({ label, code }));
        } finally {
            scope = device.popErrorScope();
        }
        try {
            return await compiling;
        } catch (error) {
            throw new NullGraphCompileError(kind, label, messageOf((await scope) ?? error));
        }
    }

    /**
     * Compile a render pipeline for `target` (1.3.1), as createBatch would for the same options, with
     * createRenderPipelineAsync.
     */
    public async compileRenderPipelineAsync(target: RenderPassNode | PipelineTargets, options: RenderPipelineOptions): Promise<GPURenderPipeline> {
        const info = targetInfo(target, this.ctx);
        const label = options.label ?? `${(target as RenderPassNode).name ?? 'render'} pipeline`;
        checkPipelineState(`render pipeline "${label}"`, options, info, colorFormats(options, this.ctx.format).length);
        return this.compiled('render pipeline', label, options.shaderCode,
            module => this.ctx.device.createRenderPipelineAsync(this.pipelineDescriptor(info, options, label, module)));
    }

    /** Compile a compute pipeline (1.3.1), as createComputeStage would, with createComputePipelineAsync. */
    public compileComputePipelineAsync(options: { name: string; shaderCode: string }): Promise<GPUComputePipeline> {
        return this.compiled('compute pipeline', options.name, options.shaderCode,
            module => this.ctx.device.createComputePipelineAsync(computeDescriptor(options.name, module)));
    }

    /**
     * As createBatch, but the pipeline comes from createRenderPipelineAsync, so its compile does not
     * hold the caller and frames go on (1.2.1). Nothing is allocated, and the pass is not touched,
     * until the pipeline exists: a shader that does not compile rejects, naming the batch, with what
     * the device said about the WGSL, caught in an error scope rather than raised uncaptured.
     *
     * The config is read once, as it is at the call: changing or reusing it while the batch compiles
     * changes nothing about this batch.
     *
     * @param alive Asked once the pipeline is compiled: false (the engine was destroyed meanwhile)
     *   rejects, and nothing is allocated.
     */
    public async createBatchAsync(pass: RenderPassNode, given: PipelineConfig, alive: () => boolean = () => true): Promise<RenderBatch> {
        const config = snapshotConfig(given);
        refuseViewportMix(pass, config);
        const label = batchLabel(pass, config), device = this.ctx.device;
        this.checkBatch(pass, config, label);
        // Given a compiled pipeline (1.3.1), there is nothing to wait for.
        if (config.pipeline) return this.finishBatch(pass, config, config.pipeline);
        const pipeline = await this.compiled('batch', label, config.shaderCode!,
            module => device.createRenderPipelineAsync(this.pipelineDescriptor(targetInfo(pass, this.ctx), config, label, module)));
        if (!alive()) {
            throw new Error(`NullGraph: batch "${label}" compiled after the engine was destroyed; nothing was allocated.`);
        }
        // Another batch may have joined the pass while this one compiled.
        refuseViewportMix(pass, config);
        return this.finishBatch(pass, config, pipeline);
    }

    /**
     * The render pipeline a batch's options ask for, its module already made. A field left unset adds no key, so
     * a config of 1.3.0 builds the descriptor it built then.
     */
    private pipelineDescriptor(target: TargetInfo, options: Omit<RenderPipelineOptions, 'shaderCode'>, label: string, shaderModule: GPUShaderModule): GPURenderPipelineDescriptor {
        // depthOnly (shadows-design.md §12.1): no color targets at all — a fragment-less render
        // pipeline is core WebGPU, and a pipeline whose color-target count disagrees with the
        // pass is a validation error.
        const formats = colorFormats(options, this.ctx.format);

        const colorTargets: GPUColorTargetState[] = formats.map((fmt, i) => {
            const target: GPUColorTargetState = { format: fmt };
            // One blend for every target, or one per target (1.3.1).
            const blend = options.targetBlends ? options.targetBlends[i] : options.blend;
            if (blend) {
                target.blend = blend;
            }
            return target;
        });

        const primitive: GPUPrimitiveState = { topology: options.topology || 'triangle-list' };
        if (options.cullMode !== undefined) primitive.cullMode = options.cullMode;
        if (options.frontFace !== undefined) primitive.frontFace = options.frontFace;

        // The nearer fragment wins by default on either convention, and the format is the target's unless given
        // (docs/reversed-depth-design.md §6.4). A standard target without a declared format builds what 1.3.5 did.
        const depthStencil: GPUDepthStencilState = {
            depthWriteEnabled: options.depthWriteEnabled !== undefined ? options.depthWriteEnabled : true,
            depthCompare: options.depthCompare || (target.reversed ? 'greater' : 'less'),
            format: options.depthFormat ?? target.format ?? 'depth24plus',
        };
        if (options.depthBias !== undefined) depthStencil.depthBias = options.depthBias;
        if (options.depthBiasSlopeScale !== undefined) depthStencil.depthBiasSlopeScale = options.depthBiasSlopeScale;
        if (options.depthBiasClamp !== undefined) depthStencil.depthBiasClamp = options.depthBiasClamp;

        return {
            label,
            layout: 'auto',
            vertex: {
                module: shaderModule,
                entryPoint: 'vs_main',
                buffers: options.vertexLayouts || []
            },
            ...(options.depthOnly ? {} : {
                fragment: {
                    module: shaderModule,
                    entryPoint: 'fs_main',
                    targets: colorTargets
                }
            }),
            primitive,
            ...(target.depth ? { depthStencil } : {}),
            ...(options.multisample ? { multisample: options.multisample } : {}),
        };
    }

    /** A compiled batch's buffers and bind group, then the batch added to its pass. */
    private finishBatch(pass: RenderPassNode, config: PipelineConfig, pipeline: GPURenderPipeline): RenderBatch {
        const batch = new RenderBatch();
        batch.stride = config.strideFloats;
        batch.vertexCount = config.vertexCount ?? 3;
        batch.isIndirect = config.isIndirect || false;
        // Per-batch viewport (shadows-atlas-design.md §12.1) — undefined for every existing batch.
        batch.viewport = config.viewport;
        batch.pipeline = pipeline;

        // Allocate the standard instance storage buffer
        batch.storageBuffer = this.ctx.device.createBuffer({
            size: config.maxInstances * config.strideFloats * 4,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
        });

        const owned = [batch.storageBuffer];
        this.owned.set(batch, owned);

        // INDIRECT BREAKING CHANGE: We only create the buffers. No compute pipelines attached here.
        if (batch.isIndirect) {
            batch.indirectBuffer = this.ctx.device.createBuffer({
                size: 5 * 4,
                usage: GPUBufferUsage.INDIRECT | GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
            });
            owned.push(batch.indirectBuffer);

            if (config.sharedSourceBuffer) {
                batch.sourceStorageBuffer = config.sharedSourceBuffer;
            } else {
                batch.sourceStorageBuffer = this.ctx.device.createBuffer({
                    size: config.maxInstances * config.strideFloats * 4,
                    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
                });
                owned.push(batch.sourceStorageBuffer);
            }
        }

        // Render Bind Group (Group 0). The camera buffer is overridable per batch
        // (shadows-design.md §12.1) — a shadow cascade IS a camera, and this is the line that
        // makes pointing the cull+draw chain at it possible. `storage: false` (1.3.1) binds the camera
        // alone, for a shader that reads no instances.
        const group0: GPUBindGroupEntry[] = [{ binding: 0, resource: { buffer: config.cameraBuffer || this.ctx.cameraUniformBuffer } }];
        if (config.storage !== false) group0.push({ binding: 1, resource: { buffer: batch.storageBuffer } });
        batch.bindGroup = this.ctx.device.createBindGroup({
            layout: batch.pipeline.getBindGroupLayout(0),
            entries: group0,
        });

        batch.maxInstanceCount = config.maxInstances;
        if (config.material) {
            batch.customBindGroups[1] = config.material.applyToBatch(batch);
        }

        pass.addBatch(batch);
        return batch;
    }

    /**
     * NEW: Explicitly create a separate, global compute execution stage.
     */
    public createComputeStage(config: ComputeStageConfig): ComputeStageNode {
        validateIndirectDispatch(config);
        checkSource(`ComputeStage "${config.name}"`, config);
        const stage = new ComputeStageNode(config), device = this.ctx.device;
        // Given a compiled pipeline (1.3.1), nothing is compiled. Labelled with the stage name so a WebGPU
        // validation or compile error names the stage.
        stage.computePipeline = config.pipeline ??
            device.createComputePipeline(computeDescriptor(config.name, device.createShaderModule({ label: config.name, code: config.shaderCode! })));
        return stage;
    }

    /**
     * As createComputeStage, but the pipeline comes from createComputePipelineAsync: its compile
     * does not hold the caller (agents-ort-design.md §12.1). A shader that does not compile rejects,
     * naming the stage, with the device's message; it raises no uncaptured error. Given a compiled
     * `pipeline` (1.3.1), it compiles nothing.
     */
    public async createComputeStageAsync(config: ComputeStageConfig): Promise<ComputeStageNode> {
        validateIndirectDispatch(config);
        checkSource(`ComputeStage "${config.name}"`, config);
        const stage = new ComputeStageNode(config);
        stage.computePipeline = config.pipeline ?? await this.compiled('compute stage', config.name, config.shaderCode!,
            module => this.ctx.device.createComputePipelineAsync(computeDescriptor(config.name, module)));
        return stage;
    }

    /**
     * NEW: Attaches a bind group to a standalone compute stage.
     */
    public setComputePassBindGroup(stage: ComputeStageNode, entries: GPUBindGroupEntry[], groupIndex: number = 0): void {
        stage.customBindGroups[groupIndex] = this.ctx.device.createBindGroup({
            layout: stage.computePipeline.getBindGroupLayout(groupIndex),
            entries: entries
        });
    }

    /** Remove the batch from its pass and destroy the buffers this manager allocated for it, and only those. */
    public clearBatch(pass: RenderPassNode, batch: RenderBatch): void {
        pass.removeBatch(batch);
        for (const buffer of this.owned.get(batch) ?? []) buffer.destroy();
        this.owned.delete(batch);
    }

    /**
     * Destroy every buffer this manager allocated, for the batches still live (engine teardown). Every
     * release is attempted; failures are thrown together afterwards.
     */
    public destroy(): void {
        const errors: unknown[] = [];
        for (const buffers of this.owned.values()) {
            for (const buffer of buffers) {
                try { buffer.destroy(); } catch (e) { errors.push(e); }
            }
        }
        this.owned.clear();
        if (errors.length === 1) throw errors[0];
        if (errors.length > 1) throw new AggregateError(errors, `BatchManager.destroy: ${errors.length} releases failed.`);
    }

    public setBatchGeometry(batch: RenderBatch, vertexBuffer: GPUBuffer, indexBuffer: GPUBuffer, indexCount: number, format: GPUIndexFormat = 'uint16') {
        batch.vertexBuffer = vertexBuffer;
        batch.indexBuffer = indexBuffer;
        batch.indexCount = indexCount;
        batch.indexFormat = format;
    }

    public updateBatchData(batch: RenderBatch, rawData: Float32Array, instanceCount: number) {
        batch.currentInstanceCount = instanceCount;
        const targetBuffer = (batch.isIndirect && batch.sourceStorageBuffer) ? batch.sourceStorageBuffer : batch.storageBuffer;
        this.ctx.device.queue.writeBuffer(targetBuffer, 0, rawData.buffer, rawData.byteOffset, instanceCount * batch.stride * 4);
    }

    public createTextureBindGroup(batch: RenderBatch, textureView: GPUTextureView | GPUTextureView[], sampler: GPUSampler, extraEntries: GPUBindGroupEntry[] = [], groupIndex: number = 1): GPUBindGroup {
        const views = Array.isArray(textureView) ? textureView : [textureView];
        const entries: GPUBindGroupEntry[] = [{ binding: 0, resource: sampler }];
        views.forEach((view, i) => { entries.push({ binding: i + 1, resource: view }); });
        if (extraEntries.length > 0) entries.push(...extraEntries);

        const bindGroup = this.ctx.device.createBindGroup({
            layout: batch.pipeline.getBindGroupLayout(groupIndex),
            entries: entries
        });
        batch.customBindGroups[groupIndex] = bindGroup;
        return bindGroup;
    }

    public setRenderPassBindGroup(batch: RenderBatch, entries: GPUBindGroupEntry[], groupIndex: number = 1): void {
        if (batch.pipeline) {
            batch.customBindGroups[groupIndex] = this.ctx.device.createBindGroup({
                layout: batch.pipeline.getBindGroupLayout(groupIndex),
                entries: entries
            });
        }
    }

    public attachMaterial(batch: RenderBatch, material: Material, groupIndex: number = 1): GPUBindGroup {
        const bindGroup = material.applyToBatch(batch);
        batch.customBindGroups[groupIndex] = bindGroup;
        return bindGroup;
    }
}