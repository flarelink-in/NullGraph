// src/extras/post/PostChain.ts
import { NullGraph, RenderPassNode, RenderBatch, RenderPassConfig } from '../../core';
import type { Effect, DeclareContext, PassRequest } from './Effect';
import type { ParamSchema, TargetHandle, PostFormat } from './types';
import { TransientPool, PoolReport } from './TransientPool';
import { ParamArena, layoutFields, FieldLayoutResult, ParamLayoutEntry } from './ParamArena';
import { composePassShader, ComposedShader, PASS_HEADER_FLOATS } from './ShaderComposer';

export interface PostChainConfig {
    /** HDR working format for all intermediates. Default 'rgba16float'. */
    format?: PostFormat;
    /** Internal resolution multiplier vs. canvas. Default 1.0. */
    scale?: number;
    /** What the scene pass emits beyond color. Declared here, not inferred from
     *  the chain, so sceneAttachments() has no ordering dependency on setChain(). */
    gbuffer?: { depth?: GPUTextureFormat };
    /** true (default): the chain owns the final linear->display conversion and
     *  the last pass targets the swapchain. false: the result stays LINEAR in
     *  outputView. */
    outputToScreen?: boolean;
}

/** One pass that did not compile in an asynchronous compile (1.3.1). */
export interface PostPassFailure {
    /** The effect's name. */
    effect: string;
    /** The pass's name, as the effect declared it. */
    pass: string;
    /** What the device said about the pass's WGSL. */
    message: string;
}

/**
 * What `setChainAsync` and `compileAsync` reject with when a pass does not compile (1.3.1): every failing pass,
 * not only the first. The chain on screen is untouched.
 */
export class PostChainCompileError extends Error {
    constructor(public readonly failures: PostPassFailure[]) {
        super(`PostChain: ${failures.length} pass(es) did not compile: ` +
            failures.map(f => `"${f.effect}" (pass "${f.pass}"): ${f.message}`).join('; '));
        this.name = 'PostChainCompileError';
    }
}

const SCREEN = 'screen';

/** Pipelines a chain keeps for reuse (1.3.1, NG-5), oldest first out. */
const PIPELINE_CACHE_LIMIT = 64;

interface LogicalPass {
    /** Global pass index; the user's scene pass is 0, post passes start at 1. */
    index: number;
    name: string;
    effectIndex: number;
    inputs: TargetHandle[];
    output: TargetHandle | typeof SCREEN;
    body: string;
}

/** What declaring a chain's effects on a pool gives (1.3.1: on the chain's pool, or on a scratch one). */
interface Declared {
    sceneColorH: TargetHandle;
    sceneDepthH: TargetHandle | null;
    finalTargetH: TargetHandle;
    schemas: ParamSchema[];
    logicalPasses: LogicalPass[];
}

interface CompiledPass {
    node: RenderPassNode;
    batch: RenderBatch;
    composed: ComposedShader;
    /** null for the screen pass (RenderPipeline substitutes the swapchain). */
    attachment: GPURenderPassColorAttachment | null;
    headerF32: Float32Array;
    headerU32: Uint32Array;
}

/** A pass's shader, composed, and what its pipeline targets. */
interface ComposedPass {
    composed: ComposedShader;
    format: GPUTextureFormat;
    screen: boolean;
}

/**
 * Orchestrates TransientPool, ParamArena, ShaderComposer, and the effects into
 * the engine's flat pass array. Everything expensive happens in compile();
 * the per-frame path is param stores, one writeBuffer, and a cached array.
 */
export class PostChain {
    public readonly format: PostFormat;

    private readonly engine: NullGraph;
    private readonly device: GPUDevice;
    private readonly scale: number;
    private readonly gbufferDepth?: GPUTextureFormat;
    /** The engine's depth convention, which the scene depth holds (docs/reversed-depth-design.md §8.1). */
    private readonly reversed: boolean;
    private readonly outputToScreen: boolean;

    private baseWidth: number;
    private baseHeight: number;

    private pool: TransientPool | null = null;
    private arena: ParamArena | null = null;

    private effects: Effect[] = [];
    private enabledEffects: Effect[] = [];
    private schemas: ParamSchema[] = [];

    private logicalPasses: LogicalPass[] = [];
    private compiledPasses: CompiledPass[] = [];
    /** Passes touching a history:2 target. Their views flip parity every
     *  advanceFrame(), so upload() re-points them each frame. */
    private historyPassIndices: number[] = [];
    /** Single stable array instance — repopulated in place so a captured
     *  reference stays valid across debugView() toggles. */
    private readonly sequence: RenderPassNode[] = [];
    private compiled = false;

    /**
     * Render pipelines by composed code, target format and screen-ness (1.3.1, NG-5): a recompile, a resize
     * that changes the pass count and the debug blit compile only what this chain has not compiled before.
     */
    private readonly pipelines = new Map<string, GPURenderPipeline>();
    /** Bumped by every compile and destroy: an asynchronous compile that finds it moved was superseded (1.3.1). */
    private ticket = 0;

    private sceneColorH: TargetHandle | null = null;
    private sceneDepthH: TargetHandle | null = null;
    private finalTargetH: TargetHandle | null = null;

    /** Handed out by sceneAttachments() and held by reference inside the user's
     *  RenderPassNode; compile()/resize() patch .view in place. */
    private readonly sceneColorAttachment: GPURenderPassColorAttachment;
    private sceneDepthAttachment?: GPURenderPassDepthStencilAttachment;

    private linearSampler: GPUSampler | null = null;
    private nearestSampler: GPUSampler | null = null;

    private debugPassIndex = -1;
    private debugNode: RenderPassNode | null = null;
    private debugBatch: RenderBatch | null = null;
    private debugComposed: ComposedShader | null = null;

    constructor(engine: NullGraph, config: PostChainConfig = {}) {
        this.engine = engine;
        this.device = engine.device;
        this.format = config.format ?? 'rgba16float';
        this.scale = config.scale ?? 1.0;
        this.gbufferDepth = config.gbuffer?.depth;
        this.reversed = engine.reversedDepth === true;
        this.outputToScreen = config.outputToScreen ?? true;
        this.baseWidth = engine.width;
        this.baseHeight = engine.height;

        this.sceneColorAttachment = {
            view: undefined as unknown as GPUTextureView,
            clearValue: { r: 0, g: 0, b: 0, a: 1 },
            loadOp: 'clear',
            storeOp: 'store',
        };
        if (this.gbufferDepth) {
            this.sceneDepthAttachment = {
                view: undefined as unknown as GPUTextureView,
                depthClearValue: this.reversed ? 0 : 1.0,   // the far plane
                depthLoadOp: 'clear',
                depthStoreOp: 'store',
            };
        }
    }

    private get internalWidth(): number {
        const w = Number(this.baseWidth);
        const validW = (isNaN(w) || w <= 0) ? (this.engine.width || 1280) : w;
        return Math.max(1, Math.floor(validW * this.scale));
    }

    private get internalHeight(): number {
        const h = Number(this.baseHeight);
        const validH = (isNaN(h) || h <= 0) ? (this.engine.height || 720) : h;
        return Math.max(1, Math.floor(validH * this.scale));
    }

    // =========================================================
    // Public surface
    // =========================================================

    /** Spread into engine.createPass(). Safe to call before setChain() — the
     *  g-buffer is declared in the constructor, so the attachment objects exist
     *  now and their views are patched at compile. With a depth, the pass also
     *  gets the scene depth's convention (the engine's) and format, so the
     *  batches drawn into it default right: a reversed depth clears to 0, and
     *  `depthClearValue` must then be 0 (docs/reversed-depth-design.md §8.1). */
    public sceneAttachments(opts?: { clearValue?: GPUColor; depthClearValue?: number }):
        Pick<RenderPassConfig, 'colorAttachments' | 'depthStencilAttachment' | 'reversedDepth' | 'depthFormat'> {
        if (opts?.clearValue !== undefined) this.sceneColorAttachment.clearValue = opts.clearValue;
        if (opts?.depthClearValue !== undefined && this.sceneDepthAttachment) {
            if (this.reversed && opts.depthClearValue !== 0) {
                throw new Error(`PostChain: a reversed depth clears to 0, its far plane, not ${opts.depthClearValue}.`);
            }
            this.sceneDepthAttachment.depthClearValue = opts.depthClearValue;
        }
        return {
            colorAttachments: [this.sceneColorAttachment],
            ...(this.sceneDepthAttachment ? {
                depthStencilAttachment: this.sceneDepthAttachment,
                reversedDepth: this.reversed,
                depthFormat: this.gbufferDepth,
            } : {}),
        };
    }

    /** COMPILE. Not per-frame. Invalidates any previously returned sequence contents. */
    public setChain(effects: Effect[]): void {
        checkUnique(effects);
        this.effects = effects.slice();
        this.compile();
    }

    /**
     * setChain, with every pass's pipeline compiled asynchronously first (1.3.1, NG-3). The chain on screen
     * keeps drawing meanwhile. On success the new chain is installed at once, from pipelines already compiled,
     * so its first frame compiles nothing. On failure it rejects with a {@link PostChainCompileError} naming
     * every pass that did not compile, and the chain on screen is untouched. A later setChain, setChainAsync,
     * compile, compileAsync or destroy supersedes it: it then rejects, saying so, and installs nothing.
     */
    public async setChainAsync(effects: Effect[]): Promise<void> {
        checkUnique(effects);
        const list = effects.slice();
        await this.precompile(list, ++this.ticket);
        this.effects = list;
        this.compile();
    }

    public compile(): void {
        this.ticket++;
        if (this.effects.length === 0) {
            throw new Error('PostChain: chain contains no enabled effects.');
        }
        this.enabledEffects = this.effects.filter(e => e.enabled);
        if (this.enabledEffects.length === 0) {
            throw new Error('PostChain: chain contains no enabled effects.');
        }

        this.declareAndResolve();

        // Arena: one padded 256-byte slice per effect. An effect flushes its pending constructor values into
        // its slice on its first bind, and carries the values of the slot it held into the new one on any later
        // bind (1.3.1: a recompile used to zero them).
        if (this.arena) this.arena.destroy();
        this.arena = new ParamArena(
            this.device,
            this.enabledEffects.map((e, i) => ({ name: e.name, schema: this.schemas[i] })),
        );
        this.enabledEffects.forEach((e, i) => e.bind(this.arena!.slotFor(i), true));

        this.instantiate();
        this.compiled = true;
        this.debugPassIndex = -1;
        this.refreshSequence();
    }

    /** compile(), with every pass's pipeline compiled asynchronously first (1.3.1): see {@link setChainAsync}. */
    public async compileAsync(): Promise<void> {
        await this.precompile(this.effects, ++this.ticket);
        this.compile();
    }

    /** Flat and fully expanded — Bloom appears as its individual passes. */
    public getPassSequence(): RenderPassNode[] {
        if (!this.compiled) throw new Error('PostChain: getPassSequence() called before setChain().');
        return this.sequence;
    }

    /** Once per frame. One writeBuffer for the whole arena, plus re-pointing
     *  any history-target passes at the sides advanceFrame() just flipped to. */
    public upload(): void {
        if (!this.compiled) throw new Error('PostChain: upload() called before setChain().');
        this.arena!.upload(this.device.queue);
        this.pool!.advanceFrame();
        for (const i of this.historyPassIndices) {
            const lp = this.logicalPasses[i];
            const cp = this.compiledPasses[i];
            if (cp.attachment && lp.output !== SCREEN && this.pool!.info(lp.output).history === 2) {
                cp.attachment.view = this.pool!.view(lp.output);
            }
            this.bindPassResources(lp, cp);
        }
    }

    /**
     * Adopt a worker-computed arena by reference. Length must equal paramFloatCount. The adopted array holds
     * what its owner writes: an effect writes its constructor values on its first bind only. With
     * `{ seed: true }` (1.3.1), every effect's current values are copied into `data` first, so its owner starts
     * from them and writes only what it changes.
     */
    public setRawParams(data: Float32Array, options: { seed?: boolean } = {}): void {
        if (!this.compiled) throw new Error('PostChain: setRawParams() called before setChain().');
        this.arena!.adopt(data, options.seed === true);
        // Re-point every effect's slot into the adopted array, carrying nothing: the array's values are its
        // owner's (or, seeded, already the effects').
        this.enabledEffects.forEach((e, i) => e.bind(this.arena!.slotFor(i), false));
    }

    /** A copy of the arena as it stands (1.3.1, NG-4): every effect's current values, laid out as describeLayout() says. */
    public paramsSnapshot(): Float32Array {
        if (!this.compiled) throw new Error('PostChain: paramsSnapshot() called before setChain().');
        return this.arena!.snapshot();
    }

    public get paramFloatCount(): number {
        if (!this.compiled) throw new Error('PostChain: paramFloatCount read before setChain().');
        return this.arena!.floatCount;
    }

    /**
     * Each enabled effect's slice of the arena, keyed by its name (`Vignette`, `Vignette#2`), in chain order:
     * its offset and length in floats, its field names, and (1.3.1) its place in the chain and each field's
     * `{ name, type, offsetFloats }`, the offset counted from the arena's start.
     */
    public describeLayout(): Record<string, ParamLayoutEntry> {
        if (!this.compiled) throw new Error('PostChain: describeLayout() called before setChain().');
        return this.arena!.describeLayout();
    }

    /** Only when outputToScreen === false: the final LINEAR result. */
    public get outputView(): GPUTextureView {
        if (this.outputToScreen) {
            throw new Error('PostChain: outputView is only available with outputToScreen: false.');
        }
        if (!this.compiled) throw new Error('PostChain: outputView read before setChain().');
        return this.pool!.view(this.finalTargetH!);
    }

    public describe(): string {
        if (!this.compiled) return 'PostChain: <not compiled>';
        const lines = this.logicalPasses.map(lp => {
            const ins = lp.inputs.map(h => h.debugName).join(', ') || '-';
            const out = lp.output === SCREEN ? 'screen' : lp.output.debugName;
            return `#${lp.index} ${lp.name}: [${ins}] -> ${out}`;
        });
        return lines.join('\n');
    }

    public memoryReport(): PoolReport {
        if (!this.compiled) throw new Error('PostChain: memoryReport() called before setChain().');
        return this.pool!.report();
    }

    /** Truncate the sequence after post pass `passIndex` (0-based into
     *  getPassSequence()) and blit that pass's output to the screen. -1 disables. */
    public debugView(passIndex: number): void {
        if (!this.compiled) throw new Error('PostChain: debugView() called before setChain().');
        if (passIndex >= this.compiledPasses.length) {
            throw new Error(`PostChain: debugView(${passIndex}) out of range (${this.compiledPasses.length} passes).`);
        }
        this.debugPassIndex = passIndex < 0 ? -1 : passIndex;
        this.refreshSequence();
    }

    /** Rebuild pooled targets for a new canvas size. The user's scene pass and
     *  batches stay valid: attachment .view fields are patched in place. */
    public resize(width: number, height: number): void {
        this.baseWidth = width;
        this.baseHeight = height;
        if (!this.compiled) return;

        this.declareAndResolve();

        if (this.logicalPasses.length !== this.compiledPasses.length) {
            // Effect declarations are size-dependent (e.g. Bloom clamps its mip
            // count) and the pass count changed — full re-instantiation, from the
            // pipeline cache wherever a pass's code and format are unchanged (1.3.1).
            this.instantiate();
        } else {
            for (let i = 0; i < this.logicalPasses.length; i++) {
                const lp = this.logicalPasses[i];
                const cp = this.compiledPasses[i];
                if (cp.attachment && lp.output !== SCREEN) {
                    cp.attachment.view = this.pool!.view(lp.output);
                }
                this.bindPassResources(lp, cp);
            }
        }
        this.refreshSequence();
    }

    /**
     * Release everything this chain made: its pooled targets, its parameter arena, and (1.2.1) the
     * engine batches and passes of every compiled pass and of the debug blit, each batch's buffers freed
     * through the engine's clearBatch and each pass forgotten; (1.3.1) its pipeline cache, and any
     * asynchronous compile still pending, which then rejects. Idempotent. Destroy a chain before the
     * engine; a world that replaces its chain leaves nothing of the old one behind.
     */
    public destroy(): void {
        this.ticket++;
        this.releaseEngineNodes();
        this.pool?.destroy();
        this.arena?.destroy();
        this.pool = null;
        this.arena = null;
        this.compiled = false;
        this.sequence.length = 0;
        this.pipelines.clear();
    }

    /**
     * The engine batches and passes this chain made, released (1.2.1): before 1.2.1 a recompile (setChain,
     * or a resize that changes the pass count) and destroy() left them with the engine, each batch's
     * 32-byte header buffer and its pipeline held until the engine's own destroy().
     */
    private releaseEngineNodes(): void {
        // Safe after the engine's own destroy(): it holds no buffer or pass of ours by then, so nothing is
        // released twice.
        for (const cp of this.compiledPasses) {
            this.engine.clearBatch(cp.node, cp.batch);
            this.engine.removePass(cp.node);
        }
        this.compiledPasses = [];
        if (this.debugNode && this.debugBatch) {
            this.engine.clearBatch(this.debugNode, this.debugBatch);
            this.engine.removePass(this.debugNode);
        }
        this.debugNode = null;
        this.debugBatch = null;
        this.debugComposed = null;
    }

    // =========================================================
    // Compile pipeline
    // =========================================================

    /** Steps 1-4 + 8 of the compile pipeline: declare targets, resolve chain
     *  refs, mark lifetimes, pool.resolve(). Pure pool work — re-runnable on
     *  resize because Effect.declare() is required to be deterministic. */
    private declareAndResolve(): void {
        const iw = this.internalWidth;
        const ih = this.internalHeight;

        if (!this.pool) {
            this.pool = new TransientPool(this.device, iw, ih, this.format, this.reversed ? 0 : 1);
        } else {
            this.pool.resize(iw, ih);
        }
        const pool = this.pool;
        const declared = this.declarePasses(pool, this.enabledEffects);
        this.sceneColorH = declared.sceneColorH;
        this.sceneDepthH = declared.sceneDepthH;
        this.schemas = declared.schemas;
        this.logicalPasses = declared.logicalPasses;
        this.finalTargetH = declared.finalTargetH;
        pool.resolve();

        // The pool's textures moved: re-point the scene pass attachments.
        this.sceneColorAttachment.view = pool.view(this.sceneColorH);
        if (this.sceneDepthH && this.sceneDepthAttachment) {
            this.sceneDepthAttachment.view = pool.view(this.sceneDepthH);
        }
    }

    /**
     * Steps 1-4 on `pool`, in its declare phase: the scene targets, each effect's targets and passes, the chain
     * refs resolved and the lifetimes marked. Allocates nothing on the GPU (TransientPool's declare phase), so
     * an asynchronous compile runs it on a scratch pool while the chain on screen keeps its own (1.3.1).
     */
    private declarePasses(pool: TransientPool, effects: Effect[]): Declared {
        const iw = this.internalWidth;
        const ih = this.internalHeight;

        const sceneColorH = pool.alloc({ scale: 1, format: this.format }, 'sceneColor');
        pool.markWrite(sceneColorH, 0, { passName: 'Scene', loadOp: 'clear' });
        let sceneDepthH: TargetHandle | null = null;
        if (this.gbufferDepth) {
            sceneDepthH = pool.alloc({ scale: 1, format: this.gbufferDepth as PostFormat }, 'sceneDepth');
            pool.markWrite(sceneDepthH, 0, { passName: 'Scene', loadOp: 'clear' });
        }

        // Declare: effects record targets and pass requests in order.
        const raw: { effectIndex: number; req: PassRequest }[] = [];
        const schemas: ParamSchema[] = [];
        effects.forEach((effect, ei) => {
            const ctx: DeclareContext = {
                target: (spec, debugName) => pool.alloc(spec, `${effect.name}/${debugName}`),
                pass: (req) => raw.push({ effectIndex: ei, req }),
                has: (resource) => resource === 'depth' ? sceneDepthH !== null : false,
                reversedDepth: this.reversed,
                width: iw,
                height: ih,
            };
            const decl = effect.declare(ctx);
            schemas.push(decl.params);
        });
        if (raw.length === 0) {
            throw new Error('PostChain: enabled effects declared no passes.');
        }

        // Resolve chain refs and mark lifetimes.
        let cursor = sceneColorH;
        let chainCount = 0;
        const logicalPasses: LogicalPass[] = [];

        raw.forEach((r, i) => {
            const index = i + 1; // scene pass is 0
            const isLast = i === raw.length - 1;
            const effect = effects[r.effectIndex];

            const inputs: TargetHandle[] = r.req.inputs.map(ref => {
                if (ref === 'chain') return cursor;
                if (ref === 'scene') return sceneColorH;
                if (ref === 'depth') {
                    if (!sceneDepthH) {
                        throw new Error(`PostChain: effect "${effect.name}" requires gbuffer.depth, which was not declared in the PostChain constructor.`);
                    }
                    return sceneDepthH;
                }
                if (ref === 'velocity') {
                    throw new Error(`PostChain: effect "${effect.name}" requires gbuffer.velocity, which is not supported in v1.`);
                }
                return ref;
            });

            let output: TargetHandle | typeof SCREEN;
            if (r.req.output === 'chain') {
                if (isLast && this.outputToScreen) {
                    output = SCREEN;
                } else {
                    output = pool.alloc({ scale: 1, format: this.format }, `chain_${++chainCount}`);
                }
            } else {
                output = r.req.output;
            }
            if (isLast && this.outputToScreen && output !== SCREEN) {
                throw new Error(`PostChain: with outputToScreen, the final pass ("${r.req.name}") must write to 'chain'.`);
            }

            for (const h of inputs) pool.markRead(h, index, { passName: r.req.name });
            if (output !== SCREEN) pool.markWrite(output, index, { passName: r.req.name, loadOp: 'clear' });
            if (r.req.output === 'chain' && output !== SCREEN) cursor = output;

            logicalPasses.push({
                index,
                name: r.req.name,
                effectIndex: r.effectIndex,
                inputs,
                output,
                body: r.req.shaderCode,
            });
        });

        return { sceneColorH, sceneDepthH, finalTargetH: cursor, schemas, logicalPasses };
    }

    /** One pass's WGSL, composed, and the target its pipeline draws into. Legal in either pool phase. */
    private composePass(lp: LogicalPass, pool: TransientPool, params: FieldLayoutResult): ComposedPass {
        const screen = lp.output === SCREEN;
        const composed = composePassShader({
            body: lp.body,
            paramsWgsl: params.wgsl,
            paramsTouchField: params.touchField,
            inputs: lp.inputs.map(h => ({ depth: pool.info(h).format.startsWith('depth') })),
            encodeToSRGB: screen && !this.engine.ctx.format.endsWith('-srgb'),
            label: lp.name,
            reversedDepth: this.reversed,
        });
        return { composed, screen, format: screen ? this.engine.ctx.format : pool.info(lp.output as TargetHandle).format };
    }

    /** The debug blit's WGSL: the screen pass that shows one pass's output. */
    private composeDebugBlit(): ComposedShader {
        const minimal = layoutFields([], 'Params');
        return composePassShader({
            body: `fn effect(uv: vec2f) -> vec4f { return sampleInput0(uv); }`,
            paramsWgsl: minimal.wgsl,
            paramsTouchField: minimal.touchField,
            inputs: [{ depth: false }],
            encodeToSRGB: !this.engine.ctx.format.endsWith('-srgb'),
            label: 'DebugView blit',
        });
    }

    private static pipelineKey(code: string, format: GPUTextureFormat, screen: boolean): string {
        return `${screen ? 'screen' : 'target'}|${format}|${code}`;
    }

    /** Keep a pipeline for reuse, most recent last; the oldest goes past PIPELINE_CACHE_LIMIT. */
    private remember(key: string, pipeline: GPURenderPipeline): void {
        this.pipelines.delete(key);
        this.pipelines.set(key, pipeline);
        if (this.pipelines.size > PIPELINE_CACHE_LIMIT) this.pipelines.delete(this.pipelines.keys().next().value!);
    }

    /**
     * One pass's batch (1.3.1, NG-5): from the pipeline this chain compiled before for the same code and target,
     * if it did; else compiled now and kept. The screen pass gets ctx.depthTexture force-attached by the
     * pipeline; depthWriteEnabled:false / 'always' keeps the fullscreen triangle from touching it (relying on
     * z=0 vs cleared 1.0 is fragile).
     */
    private passBatch(node: RenderPassNode, code: string, format: GPUTextureFormat, screen: boolean): RenderBatch {
        const key = PostChain.pipelineKey(code, format, screen);
        const cached = this.pipelines.get(key);
        const batch = this.engine.createBatch(node, cached
            ? { pipeline: cached, strideFloats: PASS_HEADER_FLOATS, maxInstances: 1 }
            : { shaderCode: code, strideFloats: PASS_HEADER_FLOATS, maxInstances: 1, targetFormat: format, depthWriteEnabled: false, depthCompare: 'always' });
        this.remember(key, batch.pipeline);
        return batch;
    }

    /**
     * Compile, asynchronously, every pipeline `effects` needs that this chain has not compiled yet (1.3.1,
     * NG-3): their passes declared on a scratch pool, which allocates nothing, so the chain on screen is not
     * touched. Rejects with every pass that did not compile; or, when a later compile or destroy moved the
     * ticket meanwhile, saying it was superseded.
     */
    private async precompile(effects: Effect[], ticket: number): Promise<void> {
        const enabled = effects.filter(e => e.enabled);
        if (enabled.length === 0) {
            throw new Error('PostChain: chain contains no enabled effects.');
        }
        const pool = new TransientPool(this.device, this.internalWidth, this.internalHeight, this.format, this.reversed ? 0 : 1);
        const declared = this.declarePasses(pool, enabled);
        const jobs: { key: string; effect: string; pass: string; compiling: Promise<GPURenderPipeline> }[] = [];
        const want = (effect: string, pass: string, code: string, format: GPUTextureFormat, screen: boolean) => {
            const key = PostChain.pipelineKey(code, format, screen);
            if (this.pipelines.has(key) || jobs.some(j => j.key === key)) return;
            jobs.push({
                key, effect, pass,
                compiling: this.engine.compileRenderPipelineAsync({ depth: screen }, {
                    shaderCode: code, label: `Post/${pass}`, targetFormat: format, depthWriteEnabled: false, depthCompare: 'always',
                    // A screen pass draws with the engine's depth texture attached: its format (§8.1).
                    ...(screen ? { depthFormat: this.engine.depthFormat } : {}),
                }),
            });
        };
        for (const lp of declared.logicalPasses) {
            const { composed, format, screen } = this.composePass(lp, pool, layoutFields(declared.schemas[lp.effectIndex]));
            want(enabled[lp.effectIndex].name, lp.name, composed.code, format, screen);
        }
        want('PostChain', 'DebugView blit', this.composeDebugBlit().code, this.engine.ctx.format, true);

        const settled = await Promise.allSettled(jobs.map(j => j.compiling));
        if (ticket !== this.ticket) {
            throw new Error('PostChain: this asynchronous compile was superseded by a later setChain, compile or destroy; it installed nothing.');
        }
        const failures: PostPassFailure[] = [];
        settled.forEach((result, i) => {
            if (result.status === 'fulfilled') {
                this.remember(jobs[i].key, result.value);
            } else {
                const reason = result.reason as { deviceMessage?: string; message?: string };
                failures.push({ effect: jobs[i].effect, pass: jobs[i].pass, message: reason?.deviceMessage ?? reason?.message ?? String(reason) });
            }
        });
        if (failures.length > 0) throw new PostChainCompileError(failures);
    }

    /** Steps 6-7: compose WGSL, create engine passes/batches, bind, write headers. */
    private instantiate(): void {
        const pool = this.pool!;
        const arena = this.arena!;

        // Two cached samplers, both clamp-to-edge: 'repeat' on a bloom mip
        // wraps the glow around the screen edge, and depth24plus must be
        // sampled with a non-filtering sampler.
        if (!this.linearSampler) {
            this.linearSampler = this.device.createSampler({
                label: 'PostChain_linear',
                magFilter: 'linear', minFilter: 'linear',
                addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge',
            });
            this.nearestSampler = this.device.createSampler({
                label: 'PostChain_nearest',
                magFilter: 'nearest', minFilter: 'nearest',
                addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge',
            });
        }

        // A recompile replaces every pass: the old ones' batches and passes go first.
        this.releaseEngineNodes();

        for (const lp of this.logicalPasses) {
            const { composed, format, screen } = this.composePass(lp, pool, arena.entries[lp.effectIndex].layout);

            let attachment: GPURenderPassColorAttachment | null = null;
            let node: RenderPassNode;
            if (screen) {
                node = this.engine.createPass({ name: `Post/${lp.name}`, isMainScreenPass: true });
            } else {
                attachment = {
                    view: pool.view(lp.output as TargetHandle),
                    clearValue: { r: 0, g: 0, b: 0, a: 0 },
                    loadOp: 'clear',
                    storeOp: 'store',
                };
                node = this.engine.createPass({
                    name: `Post/${lp.name}`,
                    isMainScreenPass: false,
                    colorAttachments: [attachment],
                });
            }

            const batch = this.passBatch(node, composed.code, format, screen);

            const headerBytes = new ArrayBuffer(PASS_HEADER_FLOATS * 4);
            const cp: CompiledPass = {
                node,
                batch,
                composed,
                attachment,
                headerF32: new Float32Array(headerBytes),
                headerU32: new Uint32Array(headerBytes),
            };
            this.bindPassResources(lp, cp);
            this.compiledPasses.push(cp);
        }

        this.historyPassIndices = [];
        this.logicalPasses.forEach((lp, i) => {
            const touchesHistory =
                (lp.output !== SCREEN && pool.info(lp.output).history === 2) ||
                lp.inputs.some(h => pool.info(h).history === 2);
            if (touchesHistory) this.historyPassIndices.push(i);
        });

        this.createDebugBlit();
    }

    /** Group-1 bind group plus the static per-pass header. Re-run on resize:
     *  pool views changed, and updateBatchData also (re)sets
     *  currentInstanceCount = 1, without which the pipeline skips the batch. */
    private bindPassResources(lp: LogicalPass, cp: CompiledPass): void {
        const pool = this.pool!;
        const arena = this.arena!;
        const entry = arena.entries[lp.effectIndex];

        const entries: GPUBindGroupEntry[] = cp.composed.bindings.map(b => {
            switch (b.kind) {
                case 'params':
                    return {
                        binding: b.binding,
                        resource: { buffer: arena.buffer, offset: entry.sliceByteOffset, size: entry.sliceBytes },
                    };
                case 'linear-sampler':
                    return { binding: b.binding, resource: this.linearSampler! };
                case 'nearest-sampler':
                    return { binding: b.binding, resource: this.nearestSampler! };
                case 'texture': {
                    // A history target read by the pass that also WRITES it gets
                    // last frame's side; read anywhere else it is this frame's
                    // side (written earlier in the same frame).
                    const h = lp.inputs[b.inputIndex!];
                    const readsOwnHistory = pool.info(h).history === 2
                        && lp.output !== SCREEN && (lp.output as TargetHandle).id === h.id;
                    return { binding: b.binding, resource: readsOwnHistory ? pool.historyView(h) : pool.view(h) };
                }
            }
        });
        this.engine.setRenderPassBindGroup(cp.batch, entries, 1);

        let w: number, h: number;
        if (lp.output === SCREEN) {
            w = this.baseWidth;
            h = this.baseHeight;
        } else {
            const info = pool.info(lp.output);
            w = info.width;
            h = info.height;
        }
        cp.headerF32[0] = w;
        cp.headerF32[1] = h;
        cp.headerF32[2] = 1 / w;
        cp.headerF32[3] = 1 / h;
        cp.headerU32[4] = lp.index;
        this.engine.updateBatchData(cp.batch, cp.headerF32, 1);
    }

    private createDebugBlit(): void {
        this.debugComposed = this.composeDebugBlit();
        this.debugNode = this.engine.createPass({ name: 'Post/DebugView', isMainScreenPass: true });
        this.debugBatch = this.passBatch(this.debugNode, this.debugComposed.code, this.engine.ctx.format, true);
    }

    private refreshSequence(): void {
        this.sequence.length = 0;
        const di = this.debugPassIndex;

        if (di < 0 || di >= this.compiledPasses.length) {
            for (const cp of this.compiledPasses) this.sequence.push(cp.node);
            return;
        }

        const lp = this.logicalPasses[di];
        for (let i = 0; i <= di; i++) this.sequence.push(this.compiledPasses[i].node);
        if (lp.output === SCREEN) return; // already on screen, nothing to blit

        // Point the blit at the debugged pass's output. Aliasing cannot corrupt
        // it: the sequence is truncated, so no later tenant runs this frame.
        const entries: GPUBindGroupEntry[] = this.debugComposed!.bindings.map(b => {
            switch (b.kind) {
                case 'params':
                    return {
                        binding: b.binding,
                        resource: { buffer: this.arena!.buffer, offset: 0, size: this.arena!.entries[0].sliceBytes },
                    };
                case 'linear-sampler':
                    return { binding: b.binding, resource: this.linearSampler! };
                case 'nearest-sampler':
                    return { binding: b.binding, resource: this.nearestSampler! };
                case 'texture':
                    return { binding: b.binding, resource: this.pool!.view(lp.output as TargetHandle) };
            }
        });
        this.engine.setRenderPassBindGroup(this.debugBatch!, entries, 1);

        const dbgBytes = new ArrayBuffer(PASS_HEADER_FLOATS * 4);
        const f = new Float32Array(dbgBytes);
        const u = new Uint32Array(dbgBytes);
        f[0] = this.baseWidth;
        f[1] = this.baseHeight;
        f[2] = 1 / this.baseWidth;
        f[3] = 1 / this.baseHeight;
        u[4] = this.logicalPasses.length + 1;
        this.engine.updateBatchData(this.debugBatch!, f, 1);

        this.sequence.push(this.debugNode!);
    }
}

/** Each effect instance may occupy one slot. */
function checkUnique(effects: Effect[]): void {
    const seen = new Set<Effect>();
    for (const e of effects) {
        if (seen.has(e)) {
            throw new Error(`PostChain: effect instance "${e.name}" appears twice; each instance may occupy one slot.`);
        }
        seen.add(e);
    }
}
