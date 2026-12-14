import { ComputeStageNode, RenderBatch } from "./types";
import { RenderPassNode } from "./RenderPass";
import { WebGPUContext } from "./WebGPUContext";
import { BundleRecord, SIGMA_FIELDS, batchName, bundleDescriptor, checkBundle, slotsOf, writeSigma, writeTargets } from "./renderBundle";

export class RenderPipeline {
    /** Sequence entries that are neither kind of node, each warned about once (1.3.1). */
    private warned = new WeakSet<object>();

    /**
     * The groups walked on each batch and stage: 0 to the device's `maxBindGroups` − 1 (docs/draw-loop-design.md
     * §5). A device always says; a stand-in device that does not is taken at WebGPU's floor, 4.
     */
    private readonly maxGroups: number;

    /**
     * The group at each index of the pass encoder being filled (§5), so a call that sets what it holds is not made.
     * Reset at each pass, whose encoder starts with none; kept between frames, so drawing allocates nothing for it.
     * None is null, not undefined: in Chrome 158, an array kept between calls and filled with undefined at each one
     * kept V8 from keeping the loop compiled, and every draw call cost about twice as much (docs/draw-loop-design.md,
     * Results: DLG7). Filled with null, the loop stays compiled.
     */
    private readonly boundGroups: (GPUBindGroup | null | undefined)[];

    /**
     * Each bundled pass's bundle and what it was recorded from (docs/draw-loop-design.md §6), keyed by the pass: nothing
     * on the pass holds them, so a pass made by another copy of null-graph is bundled too, and they go with the pass.
     */
    private readonly bundles = new WeakMap<RenderPassNode, BundleRecord>();

    constructor(private ctx: WebGPUContext) {
        this.maxGroups = ctx.device?.limits?.maxBindGroups ?? 4;
        this.boundGroups = new Array(this.maxGroups).fill(null);
    }

    /**
     * Executes a clean sequence of compute stages and render passes linearly.
     *
     * Nodes are told apart by their `kind` tag (1.3.1), not `instanceof`, so a node made by another bundled copy
     * of null-graph runs too. An entry that is not an object (`null`, `undefined`, the `false` of `cond && pass`)
     * is skipped, as before; an object of neither kind is skipped with one warning per object (a node from a copy
     * of null-graph before 1.3.1 has no tag).
     */
    public render(pipelineSequence: (ComputeStageNode | RenderPassNode)[]) {
        if (pipelineSequence.length === 0) return;

        const commandEncoder = this.ctx.device.createCommandEncoder();
        let activeComputePass: GPUComputePassEncoder | null = null;

        for (let at = 0; at < pipelineSequence.length; at++) {
            const node = pipelineSequence[at] as ComputeStageNode | RenderPassNode | null | undefined;
            if (!node || typeof node !== 'object') continue;

            // =========================================================
            // 1. PROCESS STANDALONE COMPUTE STAGE
            // =========================================================
            if (node.kind === 'compute') {

                // A disabled stage costs nothing this frame — no buffer clears, no dispatch.
                // Lets a system gate stages it owns without rebuilding the sequence array.
                if (!node.enabled) continue;

                // A timed stage (1.3.1) runs in a compute pass of its own, so its timestamps are its alone.
                const timed = node.timestampWrites !== undefined;

                if (activeComputePass && (node.preClearBuffers.length > 0 || timed)) {
                    // If a compute pass is already open, we MUST close it to issue a queue command
                    activeComputePass.end();
                    activeComputePass = null;
                }
                if (node.preClearBuffers.length > 0) {
                    for (const clear of node.preClearBuffers) {
                        this.ctx.device.queue.writeBuffer(
                            clear.buffer,
                            clear.offset,
                            clear.data as BufferSource
                        );
                    }
                }
                // Batch multiple consecutive compute stages into one WebGPU pass
                if (!activeComputePass) {
                    activeComputePass = timed
                        ? commandEncoder.beginComputePass({ timestampWrites: node.timestampWrites })
                        : commandEncoder.beginComputePass();
                }

                activeComputePass.setPipeline(node.computePipeline);

                // Bind all custom data groups mapped to this compute shader, walked by index: `for…in` over index
                // keys allocates for every walk (docs/draw-loop-design.md §5, DL0).
                const stageGroups = node.customBindGroups;
                if (stageGroups) {
                    for (let index = 0; index < this.maxGroups; index++) {
                        const group = stageGroups[index];
                        if (group !== undefined) activeComputePass.setBindGroup(index, group);
                    }
                }

                // Indirect: the workgroup count comes from a buffer a PRIOR stage wrote, so the
                // dispatch is exact instead of sized against a CPU-known cap. Dispatches within a
                // compute pass are ordered and a storage write is visible to the next dispatch's
                // indirect read, which is why this needs no explicit barrier — the same property
                // consecutive-stage batching already relies on.
                if (node.indirectBuffer) {
                    activeComputePass.dispatchWorkgroupsIndirect(node.indirectBuffer, node.indirectOffset);
                } else {
                    const counts = node.dispatchCount;
                    activeComputePass.dispatchWorkgroups(counts[0], counts[1], counts[2]);
                }

                // The timed stage's pass ends with it: the next stage opens its own.
                if (timed) {
                    activeComputePass.end();
                    activeComputePass = null;
                }
            }

                // =========================================================
                // 2. PROCESS RENDER PASS NODE (Offscreen or Onscreen)
            // =========================================================
            else if (node.kind === 'render') {
                // If a compute pass was active before this render pass, close it out
                if (activeComputePass) {
                    activeComputePass.end();
                    activeComputePass = null;
                }

                // A bundled pass's bundle, recorded again if what its draws read has changed (1.3.6): before the
                // pass begins and the screen is taken, so a refusal leaves neither.
                const bundles = node.bundle ? this.bundleFor(node) : undefined;

                let colorAttachments = node.colorAttachments;
                let depthStencilAttachment = node.depthStencilAttachment;

                // Handle the main presentation swapchain fallback. The screen is the canvas's
                // current texture, or the offscreen screen texture when there is no canvas. Its clears
                // are the pass's own (1.3.1), (0.05, 0.05, 0.05, 1) and 1 unless it was given others.
                if (node.isMainScreenPass) {
                    // depthClearValue is mutable, and a node need not come from createPass: a reversed depth
                    // cleared to anything but 0 would hide everything (docs/reversed-depth-design.md §6.3).
                    if (this.ctx.reversedDepth && node.depthClearValue !== 0) {
                        throw new Error(`RenderPassNode "${node.name}": a reversed depth clears to 0, its far plane, not ${node.depthClearValue}.`);
                    }
                    colorAttachments = [{
                        view: this.ctx.getScreenView(),
                        clearValue: node.clearValue,
                        loadOp: 'clear', storeOp: 'store',
                    }];
                    depthStencilAttachment = {
                        view: this.ctx.depthTexture.createView(),
                        depthClearValue: node.depthClearValue, depthLoadOp: 'clear', depthStoreOp: 'store',
                    };
                }

                const passEncoder = commandEncoder.beginRenderPass({
                    colorAttachments: colorAttachments,
                    ...(depthStencilAttachment ? { depthStencilAttachment } : {}),
                    ...(node.timestampWrites ? { timestampWrites: node.timestampWrites } : {}),
                });

                if (bundles) {
                    passEncoder.executeBundles(bundles);
                } else {
                    const passSize: [number, number] | undefined = node.isMainScreenPass
                        ? [this.ctx.width, this.ctx.height]
                        : (node.size ?? [this.ctx.width, this.ctx.height]);
                    this.encodeBatches(passEncoder, node.batches, passSize);
                }

                passEncoder.end();
            }
            else if (!this.warned.has(node)) {
                this.warned.add(node);
                console.warn(`NullGraph: render() skipped entry ${at} (${(node as object).constructor?.name}): neither a pass nor a stage ` +
                    `(a node of a null-graph before 1.3.1 has no kind).`);
            }
        }

        // Close out any lingering compute encoder allocations
        if (activeComputePass) {
            activeComputePass.end();
        }

        // Submit everything to the GPU queue in a single command buffer submission
        this.ctx.device.queue.submit([commandEncoder.finish()]);
    }

    /**
     * A bundled pass's bundle (docs/draw-loop-design.md §6), as `[bundle]`, kept, so a replay allocates nothing. It is
     * recorded again only when Σ, every field the loop reads of the pass's batches in order, or the pass's targets
     * differ from the last recording's. The engine compares; whatever writes the batches need not say. A refused
     * recording leaves nothing to replay, so the next frame records again, and refuses again while the cause stays.
     */
    private bundleFor(node: RenderPassNode): GPURenderBundle[] {
        checkBundle(node);
        let record = this.bundles.get(node);
        if (record === undefined) {
            record = { bundle: undefined, list: [], sigma: [], targets: [] };
            this.bundles.set(node, record);
        }
        const batches = node.batches, k = this.maxGroups;
        const slots = (SIGMA_FIELDS + k) * batches.length;
        let changed = record.bundle === undefined ? 1 : 0;
        if (record.sigma.length !== slots) {
            record.sigma = slotsOf(slots);
            changed++;
        }
        // Both are written whatever the other found, so they are always the pass's as it is now.
        changed += writeSigma(record.sigma, batches, k);
        changed += writeTargets(record.targets, node, this.ctx.format, this.ctx.depthFormat);
        if (changed === 0) return record.list;

        record.bundle = undefined;
        // A bundle cannot set a viewport (DL2's B2). createBatch refuses one; this is one set by hand.
        for (let at = 0; at < batches.length; at++) {
            if (batches[at].viewport) {
                throw new Error(`RenderPassNode "${node.name}": ${batchName(batches[at], at)} has a viewport, which a bundle cannot set; draw this pass without bundle.`);
            }
        }
        // Labelled with the pass's name, so a WebGPU error about the bundle, wrong targets among them, names the pass.
        const encoder = this.ctx.device.createRenderBundleEncoder(bundleDescriptor(node.name, record.targets));
        this.encodeBatches(encoder, batches, undefined);
        const bundle = encoder.finish({ label: node.name });
        record.bundle = bundle;
        record.list[0] = bundle;
        node.bundleRecords = (node.bundleRecords ?? 0) + 1;
        return record.list;
    }

    /**
     * A pass's batches, in order, into its encoder (docs/draw-loop-design.md §5), or into a bundle's (§6), which starts
     * with nothing set, as a pass does, and has no viewport: a bundled pass has no batch with one. The encoder keeps its pipeline,
     * groups and buffers from one draw to the next, so a call that sets what it already holds is not made, and a
     * custom group 0 replaces the batch's own before any draw could read it, so only the one drawn is set. At every
     * draw the encoder holds what the loop before item 28 left there, which made every call for every batch.
     * Nothing here allocates.
     */
    private encodeBatches(encoder: GPURenderPassEncoder | GPURenderBundleEncoder, batches: RenderBatch[], passSize: [number, number] | undefined): void {
        const k = this.maxGroups, groups = this.boundGroups;
        groups.fill(null);   // null, not undefined: see boundGroups
        let pipeline: GPURenderPipeline | undefined;
        let vertexBuffer: GPUBuffer | undefined, indexBuffer: GPUBuffer | undefined, indexFormat: GPUIndexFormat | undefined;

        // Viewport and scissor are PASS state, not per-draw state — once a batch narrows
        // them they stay narrowed for every following batch in this pass. `narrowed`
        // tracks that so a full-pass batch can restore them. `createBatch` guarantees the
        // size is knowable whenever a pass actually mixes the two (BatchManager).
        let narrowed = false;

        for (let at = 0; at < batches.length; at++) {
            const batch = batches[at];
            // If it's not indirect and has no instances, bypass it entirely
            if (!batch.isIndirect && batch.currentInstanceCount === 0) continue;

            // If a per-batch viewport is suppressed / zero-area, skip drawing to avoid corrupting scissor/rasterizer state
            const viewport = batch.viewport;
            if (viewport && (viewport[2] <= 0 || viewport[3] <= 0)) continue;

            if (batch.pipeline !== pipeline) encoder.setPipeline(pipeline = batch.pipeline);

            const custom = batch.customBindGroups;
            const custom0 = custom ? custom[0] : undefined;
            const group0 = custom0 !== undefined ? custom0 : batch.bindGroup;
            if (group0 !== groups[0]) encoder.setBindGroup(0, groups[0] = group0);

            // Per-batch viewport (shadows-atlas-design.md §12.1): scope rasterization to
            // the batch's tile. setScissorRect is belt-and-braces — the viewport
            // transform already guarantees containment — but it makes the invariant
            // explicit and costs nothing.
            // Only a pass's encoder gets here: a bundled pass has no batch with a viewport.
            if (viewport) {
                const pass = encoder as GPURenderPassEncoder;
                pass.setViewport(viewport[0], viewport[1], viewport[2], viewport[3], 0, 1);
                pass.setScissorRect(viewport[0], viewport[1], viewport[2], viewport[3]);
                narrowed = true;
            } else if (narrowed && passSize) {
                // Restore the full attachment, or this batch would silently inherit the
                // previous batch's tile.
                const pass = encoder as GPURenderPassEncoder;
                pass.setViewport(0, 0, passSize[0], passSize[1], 0, 1);
                pass.setScissorRect(0, 0, passSize[0], passSize[1]);
                narrowed = false;
            }

            // The batch's other groups, by index: `for…in` over index keys allocates for every batch (DL0).
            if (custom) {
                for (let index = 1; index < k; index++) {
                    const group = custom[index];
                    if (group !== undefined && group !== groups[index]) encoder.setBindGroup(index, groups[index] = group);
                }
            }

            const vb = batch.vertexBuffer, ib = batch.indexBuffer;
            if (vb && vb !== vertexBuffer) encoder.setVertexBuffer(0, vertexBuffer = vb);
            if (ib && (ib !== indexBuffer || batch.indexFormat !== indexFormat)) {
                encoder.setIndexBuffer(indexBuffer = ib, indexFormat = batch.indexFormat);
            }

            if (batch.isIndirect && batch.indirectBuffer) {
                // The pipeline blindly trusts that a prior ComputeStageNode in the sequence array
                // filled this indirectBuffer with data. A batch of a null-graph before item 28 has no offset.
                encoder.drawIndexedIndirect(batch.indirectBuffer, batch.indirectOffset ?? 0);
            } else if (vb && ib) {
                encoder.drawIndexed(batch.indexCount, batch.currentInstanceCount, batch.firstIndex, batch.baseVertex, batch.firstInstance);
            } else {
                encoder.draw(batch.vertexCount, batch.currentInstanceCount, batch.firstVertex, batch.firstInstance);
            }
        }
    }
}
