// src/core/MipmapGenerator.ts
//
// Mip chains for colour textures (docs/texture-sources-design.md, B3.1). Each level is the exact area
// average of the level above, taken on the values its view reads: an -srgb texture is averaged in
// linear light. One fullscreen triangle per level; the plan (views, bind groups, pass descriptors)
// is built once, and running it builds nothing.
//
// Standalone on purpose. Nothing in the engine imports this file, so an application that never names
// it carries none of it (test/core-textures.test.mjs, T9); for the same reason module scope does no
// work. The texture is always the caller's: a chain borrows it and never destroys it.

/** The formats a chain can be built for: core WebGPU's renderable colour formats that read as floats. */
export const MIP_FORMATS: readonly GPUTextureFormat[] = [
    'rgba8unorm', 'rgba8unorm-srgb', 'bgra8unorm', 'bgra8unorm-srgb', 'rgba16float',
    'r8unorm', 'rg8unorm', 'r16float', 'rg16float', 'rgb10a2unorm',
];

/**
 * How many levels a full chain has: each axis halves, rounding down, until both are 1.
 * `mipLevelCountFor(1920, 1080)` is 11. By integer halving, so no size is misjudged by a rounded log2.
 */
export function mipLevelCountFor(width: number, height: number): number {
    if (!(Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0)) {
        throw new Error(`mipLevelCountFor: width and height must be positive safe integers; got ${width}×${height}.`);
    }
    let levels = 1;
    for (let size = Math.max(width, height); size > 1; size = Math.floor(size / 2)) levels++;
    return levels;
}

// The WGSL below carries no comments: its text ships in the bundle. What it does:
//
// vs_main draws one triangle over the whole target from the vertex index: (-1, -1), (3, -1), (-1, 3).
//
// `src` is the level above as a one-level view, read with textureLoad: exact weights, no sampler, and
// the same code for every format. An -srgb view decodes on load and an -srgb target encodes on store,
// which is all it takes to average in linear light.
//
// The downsample is the area average of each destination texel's exact footprint (design §6), in
// integers so that the weights stay exact at any size. On one axis, with source size s and destination
// size t = max(s / 2, 1), measure lengths in units of 1/t of a source texel: destination texel d covers
// [d·s, d·s + s) and source texel x covers [x·t, x·t + t). Their overlap is x's weight, and one
// footprint's weights sum to s. An even axis touches two texels, each of weight t. An odd one
// (s = 2t + 1) touches three, of weights t − d, t and d + 1: the column the usual two-texel box drops.
// `n` is how many texels the footprint touches, so every weight in the loops is positive and every
// load in range.
const VERTEX_WGSL = /* wgsl */ `
@group(0) @binding(0) var src: texture_2d<f32>;
@vertex fn vs_main(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
    return vec4<f32>(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}`;

const DOWNSAMPLE_WGSL = /* wgsl */ `
@fragment fn fs_main(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
    let s = textureDimensions(src);
    let t = max(s / 2u, vec2<u32>(1u));
    let lo = vec2<u32>(p.xy) * s;
    let hi = lo + s;
    let first = lo / t;
    let n = (hi + t - 1u) / t - first;
    var sum = vec4<f32>(0.0);
    for (var j = 0u; j < n.y; j++) {
        let y = first.y + j;
        var row = vec4<f32>(0.0);
        for (var i = 0u; i < n.x; i++) {
            let x = first.x + i;
            row += textureLoad(src, vec2<u32>(x, y), 0) * f32(min(x * t.x + t.x, hi.x) - max(x * t.x, lo.x));
        }
        sum += row * f32(min(y * t.y + t.y, hi.y) - max(y * t.y, lo.y));
    }
    return sum / f32(s.x * s.y);
}`;

// Level 0 of a premultiplied sRGB source (design §5). `src` is the staging texture: straight alpha, its
// colour decoded to linear light by the -srgb view. The target's -srgb view encodes c·a on store.
const PREMULTIPLY_WGSL = /* wgsl */ `
@fragment fn fs_main(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
    let c = textureLoad(src, vec2<u32>(p.xy), 0);
    return vec4<f32>(c.rgb * c.a, c.a);
}`;

/** One fullscreen draw of a chain: everything it needs, built once. */
interface MipPass {
    descriptor: GPURenderPassDescriptor;
    pipeline: GPURenderPipeline;
    bindGroup: GPUBindGroup;
}

/**
 * The plan that fills a texture's mip levels from its level 0: one pass per level, each reading the
 * level above. Made by {@link MipmapGenerator.createChain}; run it after every change to level 0.
 * Running it creates no GPU resource beyond the encoders themselves.
 */
export class MipChain {
    /** The texture this chain fills. Borrowed: the chain never destroys it. */
    public readonly texture: GPUTexture;
    /** The texture's allocated levels. The chain draws levels 1 to `levels − 1`; with 1 it does nothing. */
    public readonly levels: number;

    private readonly device: GPUDevice;
    private readonly passes: readonly MipPass[];

    /** @internal Made by `MipmapGenerator.createChain`. */
    constructor(device: GPUDevice, texture: GPUTexture, passes: readonly MipPass[]) {
        this.device = device;
        this.texture = texture;
        this.levels = texture.mipLevelCount;
        this.passes = passes;
    }

    /**
     * Append the chain's passes to `encoder`, for work that shares one submission: end the pass that
     * draws level 0, call this, then encode whatever samples the texture. It neither finishes nor
     * submits the encoder, and must not be called while a pass is open on it.
     */
    public encode(encoder: GPUCommandEncoder): void {
        const passes = this.passes;
        for (let i = 0; i < passes.length; i++) {
            const pass = encoder.beginRenderPass(passes[i].descriptor);
            pass.setPipeline(passes[i].pipeline);
            pass.setBindGroup(0, passes[i].bindGroup);
            pass.draw(3);
            pass.end();
        }
    }

    /**
     * Run the chain in an encoder of its own and submit it. Whatever drew level 0 must already be
     * submitted: an encoder still open is not. A chain with nothing to draw submits nothing.
     */
    public generate(): void {
        if (this.passes.length === 0) return;
        const encoder = this.device.createCommandEncoder();
        this.encode(encoder);
        this.device.queue.submit([encoder.finish()]);
    }
}

/** The generators made so far, by device. Created on first use: module scope stays free of work. */
let generators: WeakMap<GPUDevice, MipmapGenerator> | undefined;

/**
 * Builds mip chains on one device, and keeps that device's pipelines: one per target format, each
 * compiled when a chain first needs it.
 *
 * ```ts
 * const chain = MipmapGenerator.of(engine.device).createChain(minimap);   // once
 * // each time the application has drawn into level 0, after submitting that work:
 * chain.generate();
 * ```
 */
export class MipmapGenerator {
    private readonly device: GPUDevice;
    private readonly pipelines = new Map<string, GPURenderPipeline>();

    private constructor(device: GPUDevice) {
        this.device = device;
    }

    /** The generator of `device`, made on first use. It is not kept alive beyond its device. */
    public static of(device: GPUDevice): MipmapGenerator {
        generators ??= new WeakMap();
        let generator = generators.get(device);
        if (!generator) generators.set(device, generator = new MipmapGenerator(device));
        return generator;
    }

    /**
     * The chain of `texture`: its views and bind groups, built once. The texture must be one 2D layer,
     * single-sampled, in one of {@link MIP_FORMATS}, with `TEXTURE_BINDING | RENDER_ATTACHMENT`. Every
     * allocated level below 0 is filled, so a texture with fewer levels than {@link mipLevelCountFor}
     * gives is fine. The values are averaged as the texture's format reads them: the caller supplies
     * level 0 in the alpha convention it means to sample (premultiplied, for colour with soft edges).
     */
    public createChain(texture: GPUTexture): MipChain {
        return this.build(texture);
    }

    /** `createChain(texture).generate()`, for a texture filled once. It builds a new plan on every call. */
    public generate(texture: GPUTexture): void {
        this.build(texture).generate();
    }

    /**
     * @internal `SourceTexture`'s plan, and what the GPU suite drives: the chain of `texture`, preceded
     * by one pass that reads each texel of `staging` (straight alpha, the size of level 0) and stores
     * `(rgb · a, a)` into level 0.
     */
    public createPremultiplyChain(texture: GPUTexture, staging: GPUTexture): MipChain {
        return this.build(texture, staging);
    }

    private build(texture: GPUTexture, staging?: GPUTexture): MipChain {
        const name = texture.label ? `'${texture.label}'` : `an unlabelled ${texture.width}×${texture.height} texture`;
        if (texture.dimension !== '2d' || texture.depthOrArrayLayers !== 1) {
            throw new Error(`MipChain: ${name} is ${texture.dimension} with ${texture.depthOrArrayLayers} layer(s) — chains are built for one 2D layer.`);
        }
        if (texture.sampleCount !== 1) {
            throw new Error(`MipChain: ${name} has sampleCount ${texture.sampleCount} — resolve level 0 into a single-sampled texture first.`);
        }
        if (!MIP_FORMATS.includes(texture.format)) {
            throw new Error(`MipChain: ${name} uses unsupported format ${texture.format} — this generator supports: ${MIP_FORMATS.join(', ')}.`);
        }
        if (!(texture.usage & GPUTextureUsage.RENDER_ATTACHMENT)) {
            throw new Error(`MipChain: ${name} lacks GPUTextureUsage.RENDER_ATTACHMENT — every level is drawn into.`);
        }
        if (!(texture.usage & GPUTextureUsage.TEXTURE_BINDING)) {
            throw new Error(`MipChain: ${name} lacks GPUTextureUsage.TEXTURE_BINDING — every level is read to draw the next.`);
        }

        const passes: MipPass[] = [];
        // The level above the one being drawn. Level i's target view is level i + 1's source view.
        let above: GPUTextureView | undefined;
        const level = (i: number) => texture.createView({ baseMipLevel: i, mipLevelCount: 1 });
        if (staging) {
            above = level(0);
            passes.push(this.pass('premultiply', texture.format, staging.createView(), above));
        }
        for (let i = 1; i < texture.mipLevelCount; i++) {
            const target = level(i);
            passes.push(this.pass('downsample', texture.format, above ?? level(0), target));
            above = target;
        }
        return new MipChain(this.device, texture, passes);
    }

    /** One fullscreen draw from `source` into `target`. No blending, and every target texel is written. */
    private pass(kind: 'downsample' | 'premultiply', format: GPUTextureFormat, source: GPUTextureView, target: GPUTextureView): MipPass {
        const key = kind + format;
        let pipeline = this.pipelines.get(key);
        if (!pipeline) {
            const label = `NullGraph_Mip ${kind} ${format}`;
            const module = this.device.createShaderModule({
                label, code: VERTEX_WGSL + (kind === 'downsample' ? DOWNSAMPLE_WGSL : PREMULTIPLY_WGSL),
            });
            pipeline = this.device.createRenderPipeline({
                label, layout: 'auto',
                vertex: { module, entryPoint: 'vs_main' },
                fragment: { module, entryPoint: 'fs_main', targets: [{ format }] },
            });
            this.pipelines.set(key, pipeline);
        }
        return {
            descriptor: { label: `NullGraph_Mip ${kind}`, colorAttachments: [{ view: target, loadOp: 'clear', storeOp: 'store' }] },
            pipeline,
            bindGroup: this.device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: source }] }),
        };
    }
}
