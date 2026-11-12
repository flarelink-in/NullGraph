// src/core/SourceTexture.ts
//
// What the browser can draw, as a sampled texture with a full mip chain (docs/texture-sources-design.md,
// B3.1): a canvas the application painted, an ImageBitmap, an image, a video frame. One update() brings
// the texture up to date in place, so every view and bind group made over it stays valid.
//
// The texture, its optional staging texture and the mip plan are built once, in the constructor.
// update() builds nothing: one copy, then one fullscreen pass per level.
//
// Standalone, as MipmapGenerator is: the engine does not import this file (T9), and its owner
// destroys it, as for TextSystem. engine.destroy() does not know it exists.

import { MipChain, MipmapGenerator, mipLevelCountFor } from './MipmapGenerator';

/** Anything `GPUQueue.copyExternalImageToTexture` takes. */
export type TextureSource = GPUCopyExternalImageSource;

export interface SourceTextureOptions {
    /**
     * `true` (the default) for colour: the format is `rgba8unorm-srgb`, and reads, filtering and mips
     * are in linear light. `false` gives `rgba8unorm`: the source's sRGB-encoded numbers as they are,
     * never decoded. It does not make a canvas linear, and it is not a raw upload of data bytes
     * (use `queue.writeTexture` for those).
     */
    sRGB?: boolean;
    /** `true` (the default) allocates and fills the full chain; `false` keeps one level. */
    mipmaps?: boolean;
    /**
     * `true` (the default): the texture holds colour multiplied by alpha, in linear light when `sRGB`.
     * Blend it with `one`, `one-minus-src-alpha`, and never multiply the sampled colour by alpha again.
     * `false` keeps straight alpha, whose mips bleed the colour of transparent texels into the edges:
     * for opaque sources, and for applications that composite straight alpha themselves.
     */
    premultipliedAlpha?: boolean;
    /** Copy the source bottom row first. Default `false`: the source's top row is the texture's row 0. */
    flipY?: boolean;
    /** Usages beyond `TEXTURE_BINDING | COPY_DST | RENDER_ATTACHMENT`, e.g. `COPY_SRC` to read it back. */
    extraUsage?: GPUTextureUsageFlags;
    /** Names the texture in GPU errors and in this class's own. */
    label?: string;
}

/** What a source with nothing to copy is, and the way out: shared by the size check and a refused copy. */
const UNREADY = 'an image or video that has not loaded, a canvas that was never sized, or a closed ImageBitmap or ' +
    'VideoFrame. Wait for it (img.decode(), a video\'s \'loadeddata\'), size the canvas, or copy before close().';

/**
 * Refuse what the copy does not take. Only for a source this object has not seen: reading the tag makes
 * a string. By tag rather than `instanceof`, so that a canvas from another frame is accepted and no DOM
 * constructor is named where there is none (Node, a worker).
 */
function checkKind(source: unknown, where: string): void {
    const kind = Object.prototype.toString.call(source).slice(8, -1);
    if (!/^(ImageBitmap|ImageData|HTML(Image|Video|Canvas)Element|VideoFrame|OffscreenCanvas)$/.test(kind)) {
        throw new Error(`${where}: ${kind} is not a source copyExternalImageToTexture takes — use an ImageBitmap, ` +
            'ImageData, HTMLImageElement, HTMLVideoElement, VideoFrame, HTMLCanvasElement or OffscreenCanvas.');
    }
}

/**
 * The attributes holding the size the copy reads. An image's and a video's `width` are their layout's,
 * and a VideoFrame has none: the first three pairs come first, and every other source has the last.
 */
interface SizedSource {
    naturalWidth?: number; naturalHeight?: number;
    videoWidth?: number; videoHeight?: number;
    displayWidth?: number; displayHeight?: number;
    width?: number; height?: number;
}
function widthOf(source: SizedSource): number {
    return source.naturalWidth ?? source.videoWidth ?? source.displayWidth ?? source.width ?? 0;
}
function heightOf(source: SizedSource): number {
    return source.naturalHeight ?? source.videoHeight ?? source.displayHeight ?? source.height ?? 0;
}

/**
 * A texture kept equal to a canvas, bitmap, image or video frame, with its mips.
 *
 * ```ts
 * const card = new SourceTexture(engine.device, canvas);      // once: uploads and fills every level
 * // … draw into the canvas again …
 * card.update();                                               // in place, before engine.render
 * // bind card.view with a sampler whose three filters are 'linear'
 * ```
 *
 * A successful return means the work is queued, not finished; anything submitted later on the same
 * device sees every level. The source stays the application's: this class never decodes, closes or
 * watches it. The size is fixed for the texture's life.
 */
export class SourceTexture {
    public readonly texture: GPUTexture;
    /** All levels of {@link texture}. It never changes, so a bind group over it stays valid. */
    public readonly view: GPUTextureView;
    public readonly width: number;
    public readonly height: number;
    public readonly mipLevelCount: number;
    /** `rgba8unorm-srgb`, or `rgba8unorm` with `sRGB: false`. */
    public readonly format: GPUTextureFormat;
    /** Whether the texture holds premultiplied colour: it decides the consumer's blend factors. */
    public readonly premultipliedAlpha: boolean;

    private readonly device: GPUDevice;
    /** ` 'label'` for this object's error messages, or nothing. */
    private readonly tag: string;
    /** The straight-alpha copy target of a premultiplied sRGB source (design §5); otherwise absent. */
    private readonly staging?: GPUTexture;
    /** The premultiply pass (with a staging) and the mip passes. */
    private chain: MipChain | null = null;
    /** The copy's arguments, reused by every update. `copySource.source` is the retained source. */
    private copySource: GPUCopyExternalImageSourceInfo | null = null;
    private readonly copyDestination: GPUCopyExternalImageDestInfo;
    private readonly copySize: [number, number];
    private destroyed = false;

    constructor(device: GPUDevice, source: TextureSource, options: SourceTextureOptions = {}) {
        this.device = device;
        this.tag = options.label ? ` '${options.label}'` : '';
        const where = `SourceTexture${this.tag}`;
        checkKind(source, where);
        const width = this.width = widthOf(source);
        const height = this.height = heightOf(source);
        if (!(width > 0 && height > 0)) throw new Error(`${where}: the source is ${width}×${height} — ${UNREADY}`);
        const max = device.limits.maxTextureDimension2D;
        if (width > max || height > max) {
            throw new Error(`${where}: the source is ${width}×${height}, larger than this device's maxTextureDimension2D ` +
                `(${max}). Draw it smaller, or split it across textures.`);
        }

        const sRGB = options.sRGB ?? true;
        this.premultipliedAlpha = options.premultipliedAlpha ?? true;
        this.format = sRGB ? 'rgba8unorm-srgb' : 'rgba8unorm';
        this.mipLevelCount = (options.mipmaps ?? true) ? mipLevelCountFor(width, height) : 1;
        // The copy premultiplies the ENCODED colour (measured: TG6). Read through an -srgb view, that is
        // not linear premultiplied colour, so such a source is copied straight into a staging texture
        // and premultiplied by a pass. Without -srgb nothing decodes, and the copy's own is right.
        const staged = sRGB && this.premultipliedAlpha;

        const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT;
        const label = options.label ?? 'NullGraph_SourceTexture';
        const size: [number, number] = this.copySize = [width, height];
        this.texture = device.createTexture({
            label, size, format: this.format, mipLevelCount: this.mipLevelCount, usage: usage | (options.extraUsage ?? 0),
        });
        try {
            // The staging needs RENDER_ATTACHMENT too: the copy requires it of its destination.
            if (staged) this.staging = device.createTexture({ label: `${label} staging`, size, format: this.format, usage });
            this.view = this.texture.createView();
            const generator = MipmapGenerator.of(device);
            this.chain = this.staging ? generator.createPremultiplyChain(this.texture, this.staging) : generator.createChain(this.texture);
            this.copySource = { source, flipY: options.flipY ?? false };
            this.copyDestination = {
                texture: this.staging ?? this.texture, colorSpace: 'srgb',
                premultipliedAlpha: staged ? false : this.premultipliedAlpha,
            };
            this.upload(where);
        } catch (error) {
            this.destroy();
            throw error;
        }
    }

    /**
     * Bring the texture up to date with its source, or with `source` instead: one copy and one pass
     * per level, queued before this returns. Call it only when the content changed.
     *
     * A replacement of the same size, of any kind the copy takes, is kept for later calls without an
     * argument once its copy was accepted; a refused one leaves the previous source in place. A source
     * of another size is refused, because views and bind groups made over the texture would go stale:
     * make a new SourceTexture and rebind it.
     */
    public update(source?: TextureSource): void {
        const where = `SourceTexture.update${this.tag}`;
        const copy = this.copySource;
        if (!copy) throw new Error(`${where}: called after destroy().`);
        const previous = copy.source;
        const next = source ?? previous;
        if (next !== previous) checkKind(next, where);
        const width = widthOf(next), height = heightOf(next);
        if (!(width > 0 && height > 0)) throw new Error(`${where}: the source is ${width}×${height} — ${UNREADY}`);
        if (width !== this.width || height !== this.height) {
            throw new Error(`${where}: the source is now ${width}×${height} but the texture is ${this.width}×${this.height}. ` +
                'A texture keeps its size: make a new SourceTexture and rebind it.');
        }
        copy.source = next;
        try {
            this.upload(where);
        } catch (error) {
            copy.source = previous;
            throw error;
        }
    }

    /** Release the texture and its staging, and let go of the source. Idempotent; `update()` throws afterwards. */
    public destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.chain = null;
        this.copySource = null;
        this.texture.destroy();
        this.staging?.destroy();
    }

    /**
     * The copy, then the passes. What the browser refuses is rethrown saying what was being done, as its
     * cause. A source with nothing to give is an InvalidStateError by the specification and, for a video
     * that has its size and no frame yet, an OperationError in Chrome (measured: TG6): both name the way out.
     */
    private upload(where: string): void {
        try {
            this.device.queue.copyExternalImageToTexture(this.copySource!, this.copyDestination, this.copySize);
        } catch (error) {
            const { name, message } = error as Error;
            throw new Error(`${where}: the copy was refused — ${name}: ${message}` +
                (name === 'SecurityError' ? ' The source is not origin-clean: serve it with CORS and set crossOrigin before loading it.'
                    : name === 'InvalidStateError' || name === 'OperationError' ? ` The usual causes: ${UNREADY}` : ''), { cause: error });
        }
        this.chain!.generate();
    }
}
