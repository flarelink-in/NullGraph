import type { RenderBatch } from "./types";
import type { RenderBundleTargets, RenderPassNode } from "./RenderPass";

// A bundled pass (docs/draw-loop-design.md §6): the record RenderPipeline keeps for it, Σ, and the checks of its
// targets. Internal: core's index does not export this file.

/**
 * What RenderPipeline keeps for a bundled pass, keyed by the pass: its bundle, and what it was recorded from.
 */
export interface BundleRecord {
    /** Undefined until a recording succeeds, and from a refused one on, so the next frame records again. */
    bundle: GPURenderBundle | undefined;
    /** `[bundle]`, kept so a replay allocates no array for `executeBundles`. */
    list: GPURenderBundle[];
    /**
     * Σ (§6.2): {@link SIGMA_FIELDS} + k slots a batch, in the pass's order. Made again only when the pass's length
     * changes.
     */
    sigma: unknown[];
    /** The targets the bundle was recorded with, in the slots {@link writeTargets} lays out. */
    targets: unknown[];
}

/** Σ's slots a batch besides its k groups: the batch itself and the 16 fields of it the loop reads (§6.2). */
export const SIGMA_FIELDS = 17;

/** The slots of {@link BundleRecord.targets}: what `createRenderBundleEncoder` is given, the colour formats last. */
export const SAMPLES = 0, DEPTH_FORMAT = 1, DEPTH_READ_ONLY = 2, STENCIL_READ_ONLY = 3, COLOR_FORMATS = 4;

/** An array of `n` slots, packed, each undefined. */
export function slotsOf(n: number): unknown[] {
    const slots: unknown[] = [];
    for (let at = 0; at < n; at++) slots.push(undefined);
    return slots;
}

/** Writes `value` into slot `at` of `slots`: 1 if the slot held something else, else 0. */
function put(slots: unknown[], at: number, value: unknown): number {
    if (slots[at] === value) return 0;
    slots[at] = value;
    return 1;
}

/**
 * The first batch whose slots in Σ (§6.2) differ from what it holds now, or -1 when none does: Σ read, not written.
 * Each field is compared at a site of its own, so V8 compiles each comparison for the one kind of value it sees; one
 * comparison for every kind made a frame's check slower (docs/draw-loop-design.md, DLG7). The fields are those
 * {@link writeSigma} stores, in its order.
 */
function firstChanged(sigma: unknown[], batches: RenderBatch[], k: number): number {
    const width = SIGMA_FIELDS + k;
    for (let i = 0, at = 0; i < batches.length; i++, at += width) {
        const b = batches[i];
        if (sigma[at] !== b || sigma[at + 1] !== b.pipeline || sigma[at + 2] !== b.bindGroup) return i;
        const custom = b.customBindGroups;
        for (let index = 0; index < k; index++) {
            if (sigma[at + 3 + index] !== (custom ? custom[index] : undefined)) return i;
        }
        const f = at + 3 + k;
        if (sigma[f] !== b.vertexBuffer || sigma[f + 1] !== b.indexBuffer || sigma[f + 2] !== b.indexFormat ||
            sigma[f + 3] !== b.indexCount || sigma[f + 4] !== b.vertexCount || sigma[f + 5] !== b.currentInstanceCount ||
            sigma[f + 6] !== b.isIndirect || sigma[f + 7] !== b.indirectBuffer || sigma[f + 8] !== b.indirectOffset ||
            sigma[f + 9] !== b.firstIndex || sigma[f + 10] !== b.baseVertex || sigma[f + 11] !== b.firstVertex ||
            sigma[f + 12] !== b.firstInstance || sigma[f + 13] !== b.viewport) return i;
    }
    return -1;
}

/**
 * Σ of `batches` (§6.2) written into `sigma`, which has {@link SIGMA_FIELDS} + k slots a batch; the number of batches
 * written, 0 when Σ already held the pass. Every field RenderPipeline's loop reads of a batch, and nothing else: DLH2
 * holds {@link firstChanged}'s list to the loop's reads. Read first; from the first batch that differs, every slot is
 * stored, so Σ is the pass's as it is now whatever the frame does next. A slot stored out of step with the read
 * differs again at the next frame, which records again (DLH3). Nothing here allocates.
 */
export function writeSigma(sigma: unknown[], batches: RenderBatch[], k: number): number {
    const from = firstChanged(sigma, batches, k);
    if (from < 0) return 0;
    let at = from * (SIGMA_FIELDS + k);
    for (let i = from; i < batches.length; i++) {
        const b = batches[i];
        sigma[at++] = b;
        sigma[at++] = b.pipeline;
        sigma[at++] = b.bindGroup;
        const custom = b.customBindGroups;
        for (let index = 0; index < k; index++) sigma[at++] = custom ? custom[index] : undefined;
        sigma[at++] = b.vertexBuffer;
        sigma[at++] = b.indexBuffer;
        sigma[at++] = b.indexFormat;
        sigma[at++] = b.indexCount;
        sigma[at++] = b.vertexCount;
        sigma[at++] = b.currentInstanceCount;
        sigma[at++] = b.isIndirect;
        sigma[at++] = b.indirectBuffer;
        sigma[at++] = b.indirectOffset;
        sigma[at++] = b.firstIndex;
        sigma[at++] = b.baseVertex;
        sigma[at++] = b.firstVertex;
        sigma[at++] = b.firstInstance;
        sigma[at++] = b.viewport;
    }
    return batches.length - from;
}

/**
 * The targets `node`'s bundle records with (§6.1), written into `targets` as Σ is; the number of slots that held
 * something else. A main-screen pass's are the engine's: its screen format, its depth, one sample, the depth written.
 * Another pass's are its `bundle`, with the read-only flags of its depth attachment (DL2's B5), compared by value: a
 * format changed in place records again, and targets replaced by equal ones do not. {@link checkBundle} has run.
 */
export function writeTargets(targets: unknown[], node: RenderPassNode, screenFormat: GPUTextureFormat, depthFormat: GPUTextureFormat): number {
    let changed = 0;
    if (node.isMainScreenPass) {
        if (targets.length !== COLOR_FORMATS + 1) { targets.length = COLOR_FORMATS + 1; changed++; }
        changed += put(targets, SAMPLES, 1);
        changed += put(targets, DEPTH_FORMAT, depthFormat);
        changed += put(targets, DEPTH_READ_ONLY, false);
        changed += put(targets, STENCIL_READ_ONLY, false);
        changed += put(targets, COLOR_FORMATS, screenFormat);
        return changed;
    }
    const given = node.bundle as RenderBundleTargets, depth = node.depthStencilAttachment;
    const formats = given.colorFormats;
    if (targets.length !== COLOR_FORMATS + formats.length) { targets.length = COLOR_FORMATS + formats.length; changed++; }
    changed += put(targets, SAMPLES, given.sampleCount ?? 1);
    changed += put(targets, DEPTH_FORMAT, given.depthStencilFormat);
    changed += put(targets, DEPTH_READ_ONLY, depth?.depthReadOnly ?? false);
    changed += put(targets, STENCIL_READ_ONLY, depth?.stencilReadOnly ?? false);
    for (let at = 0; at < formats.length; at++) changed += put(targets, COLOR_FORMATS + at, formats[at]);
    return changed;
}

/** The descriptor of a recording from the targets {@link writeTargets} wrote. */
export function bundleDescriptor(label: string, targets: unknown[]): GPURenderBundleEncoderDescriptor {
    return {
        label,
        colorFormats: targets.slice(COLOR_FORMATS) as (GPUTextureFormat | null)[],
        depthStencilFormat: targets[DEPTH_FORMAT] as GPUTextureFormat | undefined,
        sampleCount: targets[SAMPLES] as number,
        depthReadOnly: targets[DEPTH_READ_ONLY] as boolean,
        stencilReadOnly: targets[STENCIL_READ_ONLY] as boolean,
    };
}

const counted = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

/**
 * A bundled pass's targets against the pass (§6.5), refused naming it. A main-screen pass's are the engine's, so it
 * gives `true`; another gives its own, since a view does not say its format: a format for each color attachment,
 * and its depth's when it has a depth attachment, which is the pass's `depthFormat` when it says one. Run when the
 * pass is made and at each frame it is drawn bundled, so a field changed by hand is refused too. Allocates nothing
 * unless it refuses.
 */
export function checkBundle(node: RenderPassNode): void {
    const given = node.bundle;
    if (!given) return;
    if (node.isMainScreenPass) {
        if (given !== true) throw new Error(`RenderPassNode "${node.name}": a main-screen pass's targets are the engine's; give bundle: true.`);
        return;
    }
    if (given === true || typeof given !== 'object') {
        throw new Error(`RenderPassNode "${node.name}": a bundle needs this pass's targets; give bundle: { colorFormats, depthStencilFormat, sampleCount }.`);
    }
    const formats = given.colorFormats;
    if (!Array.isArray(formats)) {
        throw new Error(`RenderPassNode "${node.name}": bundle.colorFormats is required: a format for each color attachment, [] for none.`);
    }
    const attachments = node.colorAttachments ? node.colorAttachments.length : 0;
    if (formats.length !== attachments) {
        throw new Error(`RenderPassNode "${node.name}": bundle.colorFormats gives ${counted(formats.length, 'format')} for ${counted(attachments, 'color attachment')}.`);
    }
    const depth = node.depthStencilAttachment, format = given.depthStencilFormat;
    if (depth && format === undefined) {
        throw new Error(`RenderPassNode "${node.name}": this pass has a depthStencilAttachment; give bundle.depthStencilFormat.`);
    }
    if (!depth && format !== undefined) {
        throw new Error(`RenderPassNode "${node.name}": bundle.depthStencilFormat describes a depthStencilAttachment; this pass has none.`);
    }
    if (node.depthFormat !== undefined && format !== undefined && format !== node.depthFormat) {
        throw new Error(`RenderPassNode "${node.name}": this pass's depth is ${node.depthFormat}, not ${format}.`);
    }
}

/** A batch as a refusal names it: by its label, or by its place in the pass. */
export function batchName(batch: RenderBatch, at: number): string {
    return batch.label ? `batch "${batch.label}"` : `batch ${at}`;
}
