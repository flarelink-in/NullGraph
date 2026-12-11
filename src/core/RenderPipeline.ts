import { ComputeStageNode } from "./types";
import { RenderPassNode } from "./RenderPass";
import { WebGPUContext } from "./WebGPUContext";

export class RenderPipeline {
    /** Sequence entries that are neither kind of node, each warned about once (1.3.1). */
    private warned = new WeakSet<object>();

    constructor(private ctx: WebGPUContext) {}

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

                // Bind all custom data groups mapped to this compute shader
                for (const groupIndexStr in node.customBindGroups) {
                    const index = parseInt(groupIndexStr, 10);
                    activeComputePass.setBindGroup(index, node.customBindGroups[index]);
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

                // Viewport and scissor are PASS state, not per-draw state — once a batch narrows
                // them they stay narrowed for every following batch in this pass. `narrowed`
                // tracks that so a full-pass batch can restore them. `createBatch` guarantees the
                // size is knowable whenever a pass actually mixes the two (BatchManager).
                let narrowed = false;
                const passSize: [number, number] | undefined = node.isMainScreenPass
                    ? [this.ctx.width, this.ctx.height]
                    : (node.size ?? [this.ctx.width, this.ctx.height]);

                // Iterate through the geometric render batches assigned to this pass
                for (const batch of node.batches) {
                    // If it's not indirect and has no instances, bypass it entirely
                    if (!batch.isIndirect && batch.currentInstanceCount === 0) continue;

                    // If a per-batch viewport is suppressed / zero-area, skip drawing to avoid corrupting scissor/rasterizer state
                    if (batch.viewport && (batch.viewport[2] <= 0 || batch.viewport[3] <= 0)) continue;

                    passEncoder.setPipeline(batch.pipeline);
                    passEncoder.setBindGroup(0, batch.bindGroup);

                    // Per-batch viewport (shadows-atlas-design.md §12.1): scope rasterization to
                    // the batch's tile. setScissorRect is belt-and-braces — the viewport
                    // transform already guarantees containment — but it makes the invariant
                    // explicit and costs nothing.
                    if (batch.viewport) {
                        const [vx, vy, vw, vh] = batch.viewport;
                        passEncoder.setViewport(vx, vy, vw, vh, 0, 1);
                        passEncoder.setScissorRect(vx, vy, vw, vh);
                        narrowed = true;
                    } else if (narrowed && passSize) {
                        // Restore the full attachment, or this batch would silently inherit the
                        // previous batch's tile.
                        passEncoder.setViewport(0, 0, passSize[0], passSize[1], 0, 1);
                        passEncoder.setScissorRect(0, 0, passSize[0], passSize[1]);
                        narrowed = false;
                    }

                    if (batch.customBindGroups) {
                        for (const groupIndexStr in batch.customBindGroups) {
                            const index = parseInt(groupIndexStr, 10);
                            passEncoder.setBindGroup(index, batch.customBindGroups[index]);
                        }
                    }

                    if (batch.vertexBuffer) passEncoder.setVertexBuffer(0, batch.vertexBuffer);
                    if (batch.indexBuffer) passEncoder.setIndexBuffer(batch.indexBuffer, batch.indexFormat);

                    if (batch.isIndirect && batch.indirectBuffer) {
                        // The pipeline blindly trusts that a prior ComputeStageNode in the sequence array
                        // filled this indirectBuffer with data.
                        passEncoder.drawIndexedIndirect(batch.indirectBuffer, 0);
                    } else if (batch.vertexBuffer && batch.indexBuffer) {
                        passEncoder.drawIndexed(batch.indexCount, batch.currentInstanceCount, 0, 0, 0);
                    } else {
                        passEncoder.draw(batch.vertexCount, batch.currentInstanceCount, 0, 0);
                    }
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
}
