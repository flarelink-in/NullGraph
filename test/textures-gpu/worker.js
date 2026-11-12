// The worker half of TG12 (test/textures-gpu/run.js): SourceTexture and MipmapGenerator inside a
// dedicated worker. No document and no HTML elements exist here, and the device is the worker's own.
//
// The page sends the library's URL (run.js says why it is not imported by name) and gets one report
// back: what each step read, and every WebGPU error the worker's device raised. The page judges it.

self.onmessage = async ({ data }) => {
    const report = {
        where: self.constructor.name,
        dom: typeof document !== 'undefined' || typeof HTMLCanvasElement !== 'undefined' || typeof HTMLImageElement !== 'undefined',
        sources: {}, errors: [],
    };
    try {
        const { SourceTexture, MipmapGenerator } = await import(data.library);
        const adapter = await navigator.gpu.requestAdapter();
        const device = await adapter.requestDevice();
        device.addEventListener('uncapturederror', (event) => report.errors.push(event.error?.message ?? String(event.error)));
        const TU = GPUTextureUsage;

        /** The first texel of one level, as [r, g, b, a]. The texture needs COPY_SRC. */
        const texelOf = async (texture, level) => {
            const buffer = device.createBuffer({ size: 256, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
            const encoder = device.createCommandEncoder();
            encoder.copyTextureToBuffer({ texture, mipLevel: level }, { buffer, bytesPerRow: 256 }, [1, 1]);
            device.queue.submit([encoder.finish()]);
            await buffer.mapAsync(GPUMapMode.READ);
            const out = Array.from(new Uint8Array(buffer.getMappedRange(), 0, 4));
            buffer.unmap();
            buffer.destroy();
            return out;
        };
        const paint = (canvas, style) => {
            const ctx = canvas.getContext('2d');
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.fillStyle = style;
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            return canvas;
        };

        // Each kind of source a worker has, 8 × 4 of half-transparent red.
        const canvas = paint(new OffscreenCanvas(8, 4), 'rgba(255, 0, 0, 0.5)');
        const pixels = new ImageData(8, 4);
        for (let i = 0; i < 32; i++) pixels.data.set([255, 0, 0, 128], i * 4);
        const frame = new VideoFrame(canvas, { timestamp: 0 });
        const kinds = { OffscreenCanvas: canvas, ImageBitmap: await createImageBitmap(canvas), ImageData: pixels, VideoFrame: frame };
        for (const [kind, source] of Object.entries(kinds)) {
            const t = new SourceTexture(device, source, { extraUsage: TU.COPY_SRC, label: `worker ${kind}` });
            report.sources[kind] = {
                size: `${t.width}×${t.height}`, levels: t.mipLevelCount,
                level0: await texelOf(t.texture, 0), top: await texelOf(t.texture, t.mipLevelCount - 1),
            };
            t.destroy();
        }
        frame.close();

        // update() after the canvas is painted again.
        const card = new SourceTexture(device, canvas, { extraUsage: TU.COPY_SRC, label: 'worker card' });
        paint(canvas, 'rgb(0, 0, 255)');
        card.update();
        report.updated = await texelOf(card.texture, card.mipLevelCount - 1);
        card.destroy();

        // The check of a source's kind names no DOM constructor, so it refuses by name here too.
        try {
            new SourceTexture(device, { width: 4, height: 4 });
            report.refusal = 'accepted';
        } catch (error) { report.refusal = error.message; }

        // A chain for a texture the application fills: the suite's TG4 row, [255, 0, 0] to 85.
        const row = device.createTexture({ size: [3, 1], format: 'rgba8unorm', mipLevelCount: 2, usage: TU.TEXTURE_BINDING | TU.RENDER_ATTACHMENT | TU.COPY_DST | TU.COPY_SRC });
        device.queue.writeTexture({ texture: row }, new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255, 0, 0, 0, 255]), { bytesPerRow: 12 }, [3, 1]);
        MipmapGenerator.of(device).createChain(row).generate();
        report.chain = await texelOf(row, 1);
        row.destroy();

        await device.queue.onSubmittedWorkDone();
        await new Promise(resolve => setTimeout(resolve, 50));      // let a late error event arrive
        device.destroy();
    } catch (error) {
        report.threw = String(error?.stack ?? error);
    }
    self.postMessage(report);
};
