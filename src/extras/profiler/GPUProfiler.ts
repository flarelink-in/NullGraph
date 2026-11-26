/** Options for {@link GPUProfiler} (1.3.1). */
export interface GPUProfilerOptions {
    /** How many passes and stages {@link GPUProfiler.track} can time at once. Default 16. */
    maxTracked?: number;
}

/** One tracked pass or stage, as {@link GPUProfiler.end} reports it (1.3.1). */
export interface TrackedTiming {
    label: string;
    /** Its GPU time in the frame read, or `null` when it did not run in that frame (disabled, left out). */
    ms: number | null;
}

/** What {@link GPUProfiler.track} times: a `RenderPassNode` or a `ComputeStageNode`. */
export interface TimedNode {
    timestampWrites?: GPURenderPassTimestampWrites | GPUComputePassTimestampWrites;
}

/**
 * GPU time of a frame, and (1.3.1) of the passes and stages tracked in it, from timestamp queries.
 *
 * Without `timestamp-query` on the device, it creates nothing and every method does nothing: `supported`
 * says which (1.3.1; before, its constructor raised a validation error). NullGraph negotiates the feature
 * where the adapter has it (`PROGRESSION_FEATURES`, 1.3.1).
 */
export class GPUProfiler {
    /** Whether the device has `timestamp-query`. When false the profiler does nothing (1.3.1). */
    public readonly supported: boolean;

    private device: GPUDevice;
    private querySet?: GPUQuerySet;
    private resolveBuf?: GPUBuffer;
    private readbackBuf?: GPUBuffer;
    private isMapping = false;
    private readonly capacity: number;
    private tracked: { node: TimedNode; label: string }[] = [];

    constructor(device: GPUDevice, options: GPUProfilerOptions = {}) {
        this.device = device;
        this.capacity = options.maxTracked ?? 16;
        if (!Number.isInteger(this.capacity) || this.capacity < 0) {
            throw new Error(`GPUProfiler: maxTracked ${options.maxTracked} must be a non-negative integer.`);
        }
        this.supported = device.features?.has('timestamp-query') ?? false;
        if (!this.supported) return;

        // Queries 0 and 1 time the frame; each tracked node has the next pair.
        const count = 2 + 2 * this.capacity;
        this.querySet = device.createQuerySet({ type: "timestamp", count });

        this.resolveBuf = device.createBuffer({
            size: count * 8,
            usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
        });

        this.readbackBuf = device.createBuffer({
            size: count * 8,
            usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
        });
    }

    /**
     * Time a render pass or a compute stage (1.3.1): its `timestampWrites` get a pair of this profiler's
     * queries, and {@link end} reports it under `label`. A timed compute stage runs in a compute pass of its
     * own. Does nothing when unsupported.
     */
    public track(node: TimedNode, label: string): void {
        if (!this.supported) return;
        if (this.tracked.some(t => t.node === node)) {
            throw new Error(`GPUProfiler: "${label}" is tracked already.`);
        }
        if (this.tracked.length >= this.capacity) {
            throw new Error(`GPUProfiler: track("${label}") would time ${this.tracked.length + 1} nodes; maxTracked is ${this.capacity}.`);
        }
        this.tracked.push({ node, label });
        this.assignQueries();
    }

    /** Stop timing a node (1.3.1): its `timestampWrites` are cleared. True when it was tracked. */
    public untrack(node: TimedNode): boolean {
        const at = this.tracked.findIndex(t => t.node === node);
        if (at === -1) return false;
        this.tracked.splice(at, 1);
        node.timestampWrites = undefined;
        this.assignQueries();
        return true;
    }

    /** Each tracked node's pair of queries, in track order. */
    private assignQueries(): void {
        this.tracked.forEach((t, i) => {
            t.node.timestampWrites = { querySet: this.querySet!, beginningOfPassWriteIndex: 2 + 2 * i, endOfPassWriteIndex: 3 + 2 * i };
        });
    }

    public begin() {
        if (!this.supported || this.isMapping) return;

        const enc = this.device.createCommandEncoder();

        // MODERN WEBGPU: Use a dummy compute pass to write the START timestamp
        const pass = enc.beginComputePass({
            timestampWrites: {
                querySet: this.querySet!,
                beginningOfPassWriteIndex: 0 // Record time at index 0
            }
        });
        pass.end();

        this.device.queue.submit([enc.finish()]);
    }

    /**
     * Resolve the frame's timestamps, and every tracked node's. `onUpdate` gets the frame's GPU time;
     * `onTracked` (1.3.1) gets each tracked node's, in track order, `ms: null` for a node whose timestamps lie
     * outside the frame's (it did not run in it, and they are left from an earlier one). The results arrive a
     * frame or two later; while one read is pending, begin() and end() do nothing.
     */
    public end(onUpdate: (gpuTimeMs: number) => void, onTracked?: (timings: TrackedTiming[]) => void) {
        if (!this.supported || this.isMapping) return;

        const enc = this.device.createCommandEncoder();

        // MODERN WEBGPU: Use a dummy compute pass to write the END timestamp
        const pass = enc.beginComputePass({
            timestampWrites: {
                querySet: this.querySet!,
                endOfPassWriteIndex: 1 // Record time at index 1
            }
        });
        pass.end();

        // Resolve the queries to the GPU buffer: the frame's pair and every tracked pair.
        const count = 2 + 2 * this.tracked.length;
        enc.resolveQuerySet(this.querySet!, 0, count, this.resolveBuf!, 0);

        // Copy to the CPU-readable buffer
        enc.copyBufferToBuffer(this.resolveBuf!, 0, this.readbackBuf!, 0, count * 8);

        this.device.queue.submit([enc.finish()]);

        // ==========================================
        // ASYNCHRONOUS NON-BLOCKING READ
        // ==========================================
        this.isMapping = true;
        const labels = this.tracked.map(t => t.label);

        this.readbackBuf!.mapAsync(GPUMapMode.READ).then(() => {
            const times = new BigInt64Array(this.readbackBuf!.getMappedRange().slice(0, count * 8));

            // Calculate duration in nanoseconds, then convert to milliseconds
            const durationNs = Number(times[1] - times[0]);
            const durationMs = durationNs / 1_000_000;

            this.readbackBuf!.unmap();
            this.isMapping = false;

            const timings: TrackedTiming[] = labels.map((label, i) => {
                const b = times[2 + 2 * i], e = times[3 + 2 * i];
                const ran = b >= times[0] && e >= b && e <= times[1];
                return { label, ms: ran ? Number(e - b) / 1_000_000 : null };
            });

            if (durationMs > 0) {
                onUpdate(durationMs);
            }
            onTracked?.(timings);
        }, () => {
            // The read failed: the device was destroyed or lost while it was pending. Drop it.
            // (A second argument, not a catch: an error thrown by onUpdate still surfaces.)
            this.isMapping = false;
        });
    }
}
