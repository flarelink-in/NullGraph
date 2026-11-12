// Headless tests for image sources and mip chains (docs/texture-sources-design.md §10, T1–T12).
//
// A mock device that RECORDS what SourceTexture and MipmapGenerator ask for: which textures, views,
// bind groups and pipelines they build, what the copy is told, which pass draws from which level into
// which. The sources are fakes that carry a tag and a size, as Node has no canvas. What a real device
// does with those commands is the GPU suite's half (test/textures-gpu).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import { WgslReflect } from '../node_modules/wgsl_reflect/wgsl_reflect.module.js';

globalThis.GPUTextureUsage ??= { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16 };
const TU = globalThis.GPUTextureUsage;

const { SourceTexture, MipmapGenerator, MipChain, MIP_FORMATS, mipLevelCountFor } = await import('../dist/index.js');

// T9's size lines, in bytes min+gzip. PROPOSED, not approved: the sizes measured are 3,056 and 1,826
// (the design's Results), and the design asks for an explicit approval before a line counts as a
// budget (§13.1). Never raise one to pass a build.
const SOURCE_TEXTURE_CEILING = 3150, MIPMAP_GENERATOR_CEILING = 1900;

let failures = 0;
async function check(name, fn) {
    try { await fn(); console.log(`  ok    ${name}`); }
    catch (e) { failures++; console.log(`  FAIL  ${name}\n        ${e.message}`); }
}
function assert(v, m) { if (!v) throw new Error(m); }
/** Run `fn`, require an error matching every pattern, and return the error (for its cause). */
function throws(fn, patterns, label) {
    let error = null;
    try { fn(); } catch (e) { error = e; }
    for (const pattern of [patterns].flat()) {
        if (!error || !pattern.test(error.message)) throw new Error(`${label}: expected ${pattern}, got "${error?.message ?? 'no error'}"`);
    }
    return error;
}

/**
 * A device that records what is made on it and what is queued. `made` counts every create call by
 * name, views and bind-group layouts included, so "builds nothing" is one comparison.
 */
function mockDevice({ maxTextureDimension2D = 8192 } = {}) {
    const log = { made: {}, textures: [], views: [], modules: [], pipelines: [], bindGroups: [], encoders: [], copies: [], submits: [], order: [] };
    const made = (what) => { log.made[what] = (log.made[what] ?? 0) + 1; };
    const device = {
        limits: { maxTextureDimension2D },
        createTexture(d) {
            made('createTexture');
            const texture = {
                label: d.label ?? '', width: d.size[0], height: d.size[1] ?? 1, depthOrArrayLayers: d.size[2] ?? 1,
                mipLevelCount: d.mipLevelCount ?? 1, sampleCount: d.sampleCount ?? 1, dimension: d.dimension ?? '2d',
                format: d.format, usage: d.usage, destroys: 0,
                createView(v = {}) { made('createView'); const view = { texture, ...v }; log.views.push(view); return view; },
                destroy() { texture.destroys++; },
            };
            log.textures.push(texture);
            return texture;
        },
        createShaderModule(d) { made('createShaderModule'); const module = { ...d }; log.modules.push(module); return module; },
        createRenderPipeline(d) {
            made('createRenderPipeline');
            const pipeline = { ...d, getBindGroupLayout(index) { made('getBindGroupLayout'); return { pipeline, index }; } };
            log.pipelines.push(pipeline);
            return pipeline;
        },
        createBindGroup(d) { made('createBindGroup'); const group = { ...d }; log.bindGroups.push(group); return group; },
        createCommandEncoder() {
            made('createCommandEncoder');
            const encoder = {
                passes: [], finished: false,
                beginRenderPass(descriptor) {
                    const pass = {
                        descriptor, pipeline: null, bindGroup: null, draws: [], ended: false,
                        setPipeline(p) { pass.pipeline = p; }, setBindGroup(_, g) { pass.bindGroup = g; },
                        draw(n) { pass.draws.push(n); }, end() { pass.ended = true; },
                    };
                    encoder.passes.push(pass);
                    return pass;
                },
                finish() { encoder.finished = true; return { encoder }; },
            };
            log.encoders.push(encoder);
            return encoder;
        },
        queue: {
            // The three arguments as given (for identity) and what they held at the call.
            copyExternalImageToTexture(source, destination, size) {
                log.copies.push({ args: [source, destination, size], source: { ...source }, destination: { ...destination }, size: [...size] });
                log.order.push('copy');
            },
            submit(buffers) { log.submits.push(buffers); log.order.push('submit'); },
        },
    };
    // Everything else a device can make: neither class has any business asking for it.
    for (const name of ['createBuffer', 'createSampler', 'createBindGroupLayout', 'createPipelineLayout',
        'createComputePipeline', 'createRenderPipelineAsync', 'createComputePipelineAsync', 'createQuerySet']) {
        device[name] = () => { made(name); return {}; };
    }
    return { device, log };
}
/** Every GPU object made so far, except command encoders (which a warm update may make). */
const built = (log) => Object.entries(log.made).reduce((n, [what, count]) => n + (what === 'createCommandEncoder' ? 0 : count), 0);
/** The passes of every encoder that was submitted, in order. */
const submitted = (log) => log.submits.flatMap(buffers => buffers.flatMap(b => b.encoder.passes));

// Fake sources: the tag the browser's object would have, and the attributes its size is read from.
// An image and a video also have a layout `width`, and a VideoFrame a coded size: all three are wrong
// answers the size must not come from.
const tagged = (kind, props) => ({ [Symbol.toStringTag]: kind, ...props });
const canvas = (width, height) => tagged('HTMLCanvasElement', { width, height });
const offscreen = (width, height) => tagged('OffscreenCanvas', { width, height });
const bitmap = (width, height) => tagged('ImageBitmap', { width, height });
const imageData = (width, height) => tagged('ImageData', { width, height });
const image = (w, h) => tagged('HTMLImageElement', { naturalWidth: w, naturalHeight: h, width: 10, height: 12 });
const video = (w, h) => tagged('HTMLVideoElement', { videoWidth: w, videoHeight: h, width: 300, height: 150 });
const frame = (w, h) => tagged('VideoFrame', { displayWidth: w, displayHeight: h, codedWidth: w + 16, codedHeight: h + 8 });

const RENDERABLE = TU.TEXTURE_BINDING | TU.RENDER_ATTACHMENT;
/** A texture as an application would make one to draw into. */
const target = (device, d = {}) => device.createTexture({ size: [64, 64], format: 'rgba8unorm', usage: RENDERABLE, mipLevelCount: 7, ...d });

// ---------------------------------------------------------------------------

await check('T1: mipLevelCountFor — every level until both axes are 1', () => {
    for (const [w, h, want] of [[1, 1, 1], [2, 1, 2], [256, 128, 9], [1000, 1, 10], [1920, 1080, 11], [4096, 4096, 13], [1, 3, 2], [8192, 8192, 14]]) {
        assert(mipLevelCountFor(w, h) === want, `${w}×${h}: expected ${want} levels, got ${mipLevelCountFor(w, h)}`);
    }
    // Why halving and not log2: Math.log2(2 ** 53 − 1) rounds to exactly 53, one level too many.
    assert(Math.floor(Math.log2(2 ** 53 - 1)) + 1 === 54, 'the log2 counter-example no longer holds on this engine');
    assert(mipLevelCountFor(2 ** 53 - 1, 1) === 53, `2^53 − 1: ${mipLevelCountFor(2 ** 53 - 1, 1)} levels`);
});

await check('T2: the defaults — an sRGB texture with its chain, a straight-alpha staging, one copy, then one pass per level', () => {
    const { device, log } = mockDevice();
    const source = canvas(1920, 1080);
    const card = new SourceTexture(device, source);
    const [texture, staging] = log.textures;
    assert(log.textures.length === 2, `expected the texture and its staging, got ${log.textures.length} textures`);
    assert(card.texture === texture && card.format === 'rgba8unorm-srgb' && texture.format === 'rgba8unorm-srgb', `format ${texture.format}`);
    assert(card.width === 1920 && card.height === 1080 && texture.width === 1920 && texture.height === 1080, `size ${texture.width}×${texture.height}`);
    assert(card.mipLevelCount === 11 && texture.mipLevelCount === 11, `levels ${texture.mipLevelCount}`);
    assert(texture.usage === (TU.TEXTURE_BINDING | TU.COPY_DST | TU.RENDER_ATTACHMENT), `texture usage ${texture.usage}`);
    assert(card.premultipliedAlpha === true, 'premultipliedAlpha should default to true');
    assert(card.view.texture === texture && card.view.baseMipLevel === undefined, 'view should cover every level of the texture');

    assert(staging.format === 'rgba8unorm-srgb' && staging.mipLevelCount === 1 && staging.width === 1920 && staging.height === 1080,
        `staging ${staging.format} ${staging.width}×${staging.height}, ${staging.mipLevelCount} level(s)`);
    assert(staging.usage === (TU.COPY_DST | TU.TEXTURE_BINDING | TU.RENDER_ATTACHMENT), `staging usage ${staging.usage} — the copy requires RENDER_ATTACHMENT of its destination`);

    assert(log.copies.length === 1, `expected one copy, got ${log.copies.length}`);
    const copy = log.copies[0];
    assert(copy.source.source === source && copy.source.flipY === false, 'the copy does not read the source unflipped');
    assert(copy.destination.texture === staging, 'the copy should go into the staging — a direct premultiplied copy into -srgb is the dark fringe');
    assert(copy.destination.premultipliedAlpha === false, 'the staging must receive STRAIGHT alpha: the pass premultiplies, in linear light');
    assert(copy.destination.colorSpace === 'srgb', `colorSpace ${copy.destination.colorSpace}`);
    assert(copy.size.join() === '1920,1080', `copy size ${copy.size}`);

    assert(log.order.join() === 'copy,submit', `queue order ${log.order} — the copy must come before the passes that read it`);
    const passes = submitted(log);
    assert(passes.length === 11, `expected 11 passes (premultiply + 10 mips), got ${passes.length}`);
    for (const [i, pass] of passes.entries()) {
        const attachment = pass.descriptor.colorAttachments[0], read = pass.bindGroup.entries[0].resource;
        assert(pass.draws.join() === '3' && pass.ended, `pass ${i}: draws ${pass.draws}, ended ${pass.ended}`);
        assert(attachment.loadOp === 'clear' && attachment.storeOp === 'store', `pass ${i}: ${attachment.loadOp}/${attachment.storeOp}`);
        assert(attachment.view.texture === texture && attachment.view.baseMipLevel === i && attachment.view.mipLevelCount === 1,
            `pass ${i} should draw level ${i} alone, drew level ${attachment.view.baseMipLevel}`);
        if (i === 0) {
            assert(read.texture === staging, 'the first pass should read the staging');
            assert(/premultiply/.test(pass.pipeline.label), `the first pass uses '${pass.pipeline.label}'`);
        } else {
            assert(read.texture === texture && read.baseMipLevel === i - 1 && read.mipLevelCount === 1,
                `pass ${i} should read level ${i - 1} alone, read level ${read.baseMipLevel}`);
            assert(/downsample/.test(pass.pipeline.label), `pass ${i} uses '${pass.pipeline.label}'`);
        }
        assert(pass.bindGroup.layout.pipeline === pass.pipeline, `pass ${i}: its bind group was laid out for another pipeline`);
        const colour = pass.pipeline.fragment.targets[0];
        assert(colour.format === 'rgba8unorm-srgb' && colour.blend === undefined, `pass ${i}: target ${colour.format}, blend ${JSON.stringify(colour.blend)}`);
    }
    assert(log.pipelines.length === 2, `expected two pipelines (premultiply, downsample), got ${log.pipelines.length}`);
});

await check('T3: options — sRGB: false and premultipliedAlpha: false copy into level 0; mipmaps: false keeps one level; flipY and extraUsage', () => {
    let { device, log } = mockDevice();
    let card = new SourceTexture(device, canvas(256, 128), { sRGB: false });
    assert(log.textures.length === 1 && card.format === 'rgba8unorm', `sRGB: false made ${log.textures.length} textures in ${card.format}`);
    assert(log.copies[0].destination.texture === card.texture && log.copies[0].destination.premultipliedAlpha === true,
        'sRGB: false should copy into level 0 with the copy\'s own premultiplication');
    assert(submitted(log).length === 8 && card.mipLevelCount === 9, `sRGB: false: ${submitted(log).length} passes for ${card.mipLevelCount} levels`);
    assert(log.pipelines.every(p => /downsample/.test(p.label) && p.fragment.targets[0].format === 'rgba8unorm'), 'sRGB: false needs no premultiply pipeline');

    ({ device, log } = mockDevice());
    card = new SourceTexture(device, canvas(256, 128), { premultipliedAlpha: false });
    assert(log.textures.length === 1 && card.format === 'rgba8unorm-srgb' && card.premultipliedAlpha === false, 'premultipliedAlpha: false needs no staging');
    assert(log.copies[0].destination.texture === card.texture && log.copies[0].destination.premultipliedAlpha === false, 'straight alpha copies straight into level 0');
    assert(submitted(log).length === 8, `straight alpha: ${submitted(log).length} passes`);

    ({ device, log } = mockDevice());
    card = new SourceTexture(device, canvas(256, 128), { mipmaps: false });
    assert(card.mipLevelCount === 1 && card.texture.mipLevelCount === 1, `mipmaps: false allocated ${card.texture.mipLevelCount} levels`);
    const only = submitted(log);
    assert(only.length === 1 && /premultiply/.test(only[0].pipeline.label) && log.pipelines.length === 1, `mipmaps: false should run the premultiply pass alone, ran ${only.length}`);

    ({ device, log } = mockDevice());
    card = new SourceTexture(device, canvas(256, 128), { mipmaps: false, premultipliedAlpha: false });
    assert(log.copies.length === 1 && log.submits.length === 0 && log.made.createCommandEncoder === undefined && log.pipelines.length === 0,
        'one level copied straight needs no pass, no pipeline and no empty submit');

    ({ device, log } = mockDevice());
    card = new SourceTexture(device, canvas(4, 4), { flipY: true, extraUsage: TU.COPY_SRC, label: 'card' });
    assert(log.copies[0].source.flipY === true, 'flipY did not reach the copy');
    assert(card.texture.usage === (TU.TEXTURE_BINDING | TU.COPY_DST | TU.RENDER_ATTACHMENT | TU.COPY_SRC), `extraUsage: usage ${card.texture.usage}`);
    assert(log.textures[1].usage === (TU.TEXTURE_BINDING | TU.COPY_DST | TU.RENDER_ATTACHMENT), 'extraUsage belongs to the texture, not its staging');
    assert(card.texture.label === 'card' && log.textures[1].label === 'card staging', `labels '${card.texture.label}', '${log.textures[1].label}'`);
});

await check('T4: the size is the one the copy reads — natural for an image, video for a video, display for a VideoFrame', () => {
    for (const [name, source, w, h] of [['image', image(640, 480), 640, 480], ['video', video(1280, 720), 1280, 720],
        ['VideoFrame', frame(320, 240), 320, 240], ['canvas', canvas(300, 200), 300, 200], ['OffscreenCanvas', offscreen(31, 17), 31, 17],
        ['ImageBitmap', bitmap(5, 9), 5, 9], ['ImageData', imageData(2, 2), 2, 2]]) {
        const { device, log } = mockDevice();
        const t = new SourceTexture(device, source);
        assert(t.width === w && t.height === h && t.texture.width === w && t.texture.height === h && log.copies[0].size.join() === `${w},${h}`,
            `${name}: expected ${w}×${h}, got ${t.width}×${t.height} (texture ${t.texture.width}×${t.texture.height}, copy ${log.copies[0].size})`);
    }
});

await check('T5: update() builds nothing — the same copy arguments, pass descriptors, pipelines and bind groups, one submit', () => {
    const { device, log } = mockDevice();
    const card = new SourceTexture(device, canvas(1920, 1080));
    const before = built(log), first = submitted(log), firstCopy = log.copies[0];
    card.update();
    card.update();
    assert(built(log) === before, `update() made GPU objects: ${JSON.stringify(log.made)}`);
    assert(log.copies.length === 3 && log.submits.length === 3 && log.made.createCommandEncoder === 3, `copies ${log.copies.length}, submits ${log.submits.length}, encoders ${log.made.createCommandEncoder}`);
    assert(log.order.join() === 'copy,submit,copy,submit,copy,submit', `queue order ${log.order}`);
    const last = log.submits.at(-1)[0].encoder.passes;
    assert(last.length === 11, `a warm update ran ${last.length} passes`);
    for (const [i, pass] of last.entries()) {
        assert(pass.descriptor === first[i].descriptor && pass.pipeline === first[i].pipeline && pass.bindGroup === first[i].bindGroup && pass.draws.join() === '3',
            `pass ${i} of a warm update was rebuilt`);
    }
    for (const [i, arg] of log.copies.at(-1).args.entries()) assert(arg === firstCopy.args[i], `copy argument ${i} was rebuilt`);
});

await check('T6: both pipelines\' WGSL — parses, vs_main and fs_main, the one binding is used, no backtick', () => {
    const { device, log } = mockDevice();
    new SourceTexture(device, canvas(8, 8));
    const kinds = log.modules.map(m => /premultiply|downsample/.exec(m.label)?.[0]).sort().join();
    assert(kinds === 'downsample,premultiply', `modules made: ${log.modules.map(m => m.label)}`);
    for (const { label, code } of log.modules) {
        assert(!code.includes('`'), `${label}: a backtick inside a WGSL template ends the string`);
        assert(!code.includes('//'), `${label}: comments ship in the bundle — they belong in the TypeScript`);
        const shader = new WgslReflect(code);
        assert(shader.entry.vertex.map(f => f.name).join() === 'vs_main', `${label}: vertex entries ${shader.entry.vertex.map(f => f.name)}`);
        assert(shader.entry.fragment.map(f => f.name).join() === 'fs_main', `${label}: fragment entries ${shader.entry.fragment.map(f => f.name)}`);
        const bindings = [...shader.textures, ...shader.samplers, ...shader.uniforms, ...shader.storage];
        assert(bindings.length === 1 && bindings[0].name === 'src' && bindings[0].group === 0 && bindings[0].binding === 0,
            `${label}: bindings ${bindings.map(b => `${b.name}@${b.group},${b.binding}`)}`);
        // layout: 'auto' drops a binding no entry point uses, and the bind group then fails to build.
        assert(shader.entry.fragment[0].resources.map(r => r.name).join() === 'src', `${label}: fs_main does not use its binding`);
    }
    const pipelines = log.pipelines.map(p => [p.layout, p.vertex.entryPoint, p.fragment.entryPoint, p.vertex.module === p.fragment.module].join());
    assert(pipelines.every(p => p === 'auto,vs_main,fs_main,true'), `pipelines ${pipelines.join(' | ')}`);
});

await check('T7: errors — each names what is wrong and the way out', () => {
    const { device } = mockDevice();
    const make = (source, options) => () => new SourceTexture(device, source, options);
    throws(make(canvas(0, 0)), [/^SourceTexture: the source is 0×0 — /, /an image or video that has not loaded/, /img\.decode\(\)/, /'loadeddata'/, /size the canvas/], 'an unsized canvas');
    throws(make(image(0, 0)), [/the source is 0×0/], 'an image that has not loaded');
    throws(make(bitmap(0, 0)), [/the source is 0×0/, /closed ImageBitmap or VideoFrame/, /copy before close\(\)/], 'a closed bitmap');
    throws(make(canvas(9000, 100)), [/^SourceTexture: the source is 9000×100, larger than this device's maxTextureDimension2D \(8192\)\./, /Draw it smaller, or split it across textures\./], 'too large');
    throws(make(canvas(100, 9000)), [/the source is 100×9000, larger/], 'too tall');
    const list = /use an ImageBitmap, ImageData, HTMLImageElement, HTMLVideoElement, VideoFrame, HTMLCanvasElement or OffscreenCanvas\./;
    throws(make({ width: 4, height: 4 }), [/^SourceTexture: Object is not a source copyExternalImageToTexture takes — /, list], 'a plain object');
    throws(make(tagged('HTMLDivElement', { width: 4, height: 4 })), [/HTMLDivElement is not a source/, list], 'an element that is not a source');
    throws(make(null), [/Null is not a source/], 'null');
    throws(make('card.png'), [/String is not a source/], 'a URL');
    throws(make(canvas(0, 4), { label: 'card' }), [/^SourceTexture 'card': the source is 0×4 — /], 'the label names the texture');

    const card = new SourceTexture(device, canvas(256, 128));
    throws(() => card.update(canvas(300, 200)), [/^SourceTexture\.update: the source is now 300×200 but the texture is 256×128\./, /A texture keeps its size: make a new SourceTexture and rebind it\./], 'a resized replacement');
    throws(() => card.update(bitmap(0, 0)), [/^SourceTexture\.update: the source is 0×0 — /, /copy before close\(\)/], 'a closed replacement');
    throws(() => card.update({}), [/^SourceTexture\.update: Object is not a source/], 'a replacement that is not a source');
    card.destroy();
    throws(() => card.update(), [/^SourceTexture\.update: called after destroy\(\)\./], 'update after destroy');
    const named = new SourceTexture(device, canvas(4, 4), { label: 'sign' });
    throws(() => named.update(canvas(8, 4)), [/^SourceTexture\.update 'sign': the source is now 8×4 but the texture is 4×4\./], 'the label names the update');

    const generator = MipmapGenerator.of(device);
    const chain = (d) => () => generator.createChain(target(device, d));
    throws(chain({ label: 'minimap', usage: TU.TEXTURE_BINDING }), [/^MipChain: 'minimap' lacks GPUTextureUsage\.RENDER_ATTACHMENT — every level is drawn into\./], 'no RENDER_ATTACHMENT');
    throws(chain({ label: 'minimap', usage: TU.RENDER_ATTACHMENT }), [/^MipChain: 'minimap' lacks GPUTextureUsage\.TEXTURE_BINDING — every level is read/], 'no TEXTURE_BINDING');
    throws(chain({ label: 'hdr', format: 'rgba32float' }), [/^MipChain: 'hdr' uses unsupported format rgba32float — this generator supports: /, new RegExp(MIP_FORMATS.join(', '))], 'an unsupported format');
    throws(chain({ label: 'cube', size: [64, 64, 6] }), [/^MipChain: 'cube' is 2d with 6 layer\(s\) — chains are built for one 2D layer\./], 'six layers');
    throws(chain({ label: 'volume', size: [64, 64, 64], dimension: '3d' }), [/'volume' is 3d with 64 layer\(s\) — chains are built for one 2D layer\./], '3D');
    throws(chain({ label: 'msaa', sampleCount: 4, mipLevelCount: 1 }), [/^MipChain: 'msaa' has sampleCount 4 — resolve level 0 into a single-sampled texture first\./], 'multisampled');
    throws(chain({ usage: TU.TEXTURE_BINDING }), [/^MipChain: an unlabelled 64×64 texture lacks/], 'an unlabelled texture is named by its size');
    throws(() => mipLevelCountFor(0, 4), [/^mipLevelCountFor: width and height must be positive safe integers; got 0×4\./], 'mipLevelCountFor');
});

await check('T8: destroy() releases the texture and its staging once, is idempotent, and update() throws afterwards', () => {
    const { device, log } = mockDevice();
    const card = new SourceTexture(device, canvas(64, 64));
    const [texture, staging] = log.textures;
    card.destroy();
    assert(texture.destroys === 1 && staging.destroys === 1, `destroys: texture ${texture.destroys}, staging ${staging.destroys}`);
    card.destroy();
    assert(texture.destroys === 1 && staging.destroys === 1, 'a second destroy() released something again');
    const copies = log.copies.length;
    throws(() => card.update(), [/called after destroy/], 'update after destroy');
    assert(log.copies.length === copies, 'update() after destroy() still copied');

    const plain = mockDevice();
    const straight = new SourceTexture(plain.device, canvas(64, 64), { premultipliedAlpha: false });
    straight.destroy();
    assert(plain.log.textures.length === 1 && plain.log.textures[0].destroys === 1, 'a source without a staging has one texture to release');
});

await check('T10: a replacement is retained once its copy is accepted; a refused one leaves the prior source; a failed constructor releases what it made', () => {
    const { device, log } = mockDevice();
    const first = canvas(64, 32), second = bitmap(64, 32);
    const card = new SourceTexture(device, first);
    card.update(second);                                   // another kind, the same size
    assert(log.copies.at(-1).source.source === second, 'the replacement was not copied');
    card.update();
    assert(log.copies.at(-1).source.source === second, 'update() after update(replacement) went back to the creation source');
    assert(log.copies.at(-1).args[0] === log.copies[0].args[0] && log.copies.at(-1).source.flipY === false, 'the replacement rebuilt the copy descriptor or changed its options');

    // Refused before copying: the wrong kind, the wrong size, closed. The retained source is still `second`.
    const made = built(log);
    for (const bad of [{}, canvas(65, 32), bitmap(0, 0)]) {
        const copies = log.copies.length;
        throws(() => card.update(bad), [/SourceTexture\.update/], 'a refused replacement');
        assert(log.copies.length === copies, 'a replacement refused locally was copied anyway (I8)');
    }
    card.update();
    assert(log.copies.at(-1).source.source === second, 'a refused replacement replaced the retained source');

    // Refused BY the copy (a cross-origin image, say): the prior source stays, and the browser's error is the cause.
    const security = Object.assign(new Error('The image is cross-origin.'), { name: 'SecurityError' });
    const copyExternal = device.queue.copyExternalImageToTexture;
    device.queue.copyExternalImageToTexture = () => { throw security; };
    const third = image(64, 32);
    const refused = throws(() => card.update(third), [/^SourceTexture\.update: the copy was refused — SecurityError: The image is cross-origin\./, /origin-clean/, /crossOrigin/], 'a copy the browser refuses');
    assert(refused.cause === security, 'the browser\'s exception is not the error\'s cause');
    assert(!/0×0|has not loaded/.test(refused.message), 'a security error was reported as a source that is not ready');
    device.queue.copyExternalImageToTexture = copyExternal;
    const submits = log.submits.length;
    card.update();
    assert(log.copies.at(-1).source.source === second && log.submits.length === submits + 1, 'a copy the browser refused replaced the retained source');
    assert(built(log) === made, 'refused updates made GPU objects');

    // A source that is not ready, as the browser reports it: the readiness guidance, and still its cause.
    const invalid = Object.assign(new Error('The video has no current frame.'), { name: 'InvalidStateError' });
    device.queue.copyExternalImageToTexture = () => { throw invalid; };
    const notReady = throws(() => card.update(video(64, 32)), [/the copy was refused — InvalidStateError: The video has no current frame\./, /'loadeddata'/], 'a video without a frame');
    assert(notReady.cause === invalid, 'the cause was lost');

    // What Chrome throws for a video that has its size and no frame yet (measured in the GPU suite, TG6):
    // an OperationError, not the specification's InvalidStateError. It gets the same way out.
    const noFrame = Object.assign(new Error('Failed to execute \'copyExternalImageToTexture\' on \'GPUQueue\': Failed to import texture from video element that doesn\'t have back resource.'), { name: 'OperationError' });
    device.queue.copyExternalImageToTexture = () => { throw noFrame; };
    const asChrome = throws(() => card.update(video(64, 32)),
        [/the copy was refused — OperationError: Failed to execute 'copyExternalImageToTexture'/, /The usual causes: an image or video that has not loaded/, /a video's 'loadeddata'/], 'a video without a frame, as Chrome refuses it');
    assert(asChrome.cause === noFrame && !/origin-clean/.test(asChrome.message), 'the cause was lost, or a source that is not ready was taken for one that is not origin-clean');

    // A refusal of any other kind keeps the browser's words and its cause, and is given no guess at a remedy.
    const other = Object.assign(new Error('Something else.'), { name: 'TypeError' });
    device.queue.copyExternalImageToTexture = () => { throw other; };
    const plain = throws(() => card.update(video(64, 32)), [/^SourceTexture\.update: the copy was refused — TypeError: Something else\.$/], 'a refusal of another kind');
    assert(plain.cause === other, 'the cause was lost');

    // The constructor: what it allocated before the copy threw is released, once.
    const fresh = mockDevice();
    fresh.device.queue.copyExternalImageToTexture = () => { throw security; };
    const failed = throws(() => new SourceTexture(fresh.device, image(64, 32), { label: 'photo' }), [/^SourceTexture 'photo': the copy was refused — SecurityError/], 'a constructor whose copy is refused');
    assert(failed.cause === security, 'the constructor lost the cause');
    assert(fresh.log.textures.length === 2 && fresh.log.textures.every(t => t.destroys === 1), `after a failed constructor: destroys ${fresh.log.textures.map(t => t.destroys)}`);
    assert(fresh.log.submits.length === 0, 'a failed constructor submitted passes over a copy that never happened');

    // Refused before allocating: nothing to release, because nothing was made.
    const untouched = mockDevice();
    throws(() => new SourceTexture(untouched.device, canvas(0, 0)), [/0×0/], 'validation before allocation');
    throws(() => new SourceTexture(untouched.device, canvas(9000, 9000)), [/larger than/], 'validation before allocation');
    throws(() => new SourceTexture(untouched.device, {}), [/not a source/], 'validation before allocation');
    assert(built(untouched.log) === 0, `a refused source allocated: ${JSON.stringify(untouched.log.made)}`);
});

await check('T11: chains — refusals before any view, partial chains, a one-level chain does nothing, pipelines by demand', () => {
    for (const bad of [[0, 4], [4, 0], [-1, 4], [1.5, 4], [4, 2.5], [NaN, 4], [4, Infinity], [2 ** 53, 1], ['64', 64], [undefined, 4]]) {
        throws(() => mipLevelCountFor(...bad), [/^mipLevelCountFor: width and height must be positive safe integers; got /], `mipLevelCountFor(${bad.map(String)})`);
    }

    const { device, log } = mockDevice();
    const generator = MipmapGenerator.of(device);
    assert(MipmapGenerator.of(device) === generator, 'of(device) made a second generator for the same device');
    assert(MipmapGenerator.of(mockDevice().device) !== generator, 'two devices share one generator');

    // Refused before building anything: a refused texture must cost no view, bind group or pipeline.
    for (const bad of [{ sampleCount: 4, mipLevelCount: 1 }, { size: [64, 64, 6] }, { format: 'depth24plus' }, { usage: TU.TEXTURE_BINDING }, { usage: TU.RENDER_ATTACHMENT }]) {
        throws(() => generator.createChain(target(device, bad)), [/^MipChain: /], JSON.stringify(bad));
    }
    assert(built(log) === 5, `refused textures cost more than themselves: ${JSON.stringify(log.made)}`);

    // One level: a valid plan with nothing in it. No pipeline is compiled for a chain that draws nothing.
    const single = target(device, { mipLevelCount: 1 });
    const none = generator.createChain(single);
    assert(none instanceof MipChain && none.levels === 1 && none.texture === single, `one level: levels ${none.levels}`);
    none.generate();
    const encoder = device.createCommandEncoder();
    none.encode(encoder);
    assert(encoder.passes.length === 0 && log.submits.length === 0 && log.made.createCommandEncoder === 1, 'a one-level chain encoded or submitted something');
    assert(log.pipelines.length === 0 && log.views.length === 0, 'a one-level chain built a pipeline or a view');

    // A partial chain: every ALLOCATED level below 0, not every level the size could have.
    const partial = target(device, { size: [16, 16], mipLevelCount: 3 });
    const chain = generator.createChain(partial);
    chain.generate();
    const passes = submitted(log);
    assert(chain.levels === 3 && passes.length === 2, `a 3-level chain ran ${passes.length} passes`);
    assert(passes.map(p => `${p.bindGroup.entries[0].resource.baseMipLevel}>${p.descriptor.colorAttachments[0].view.baseMipLevel}`).join() === '0>1,1>2',
        'a partial chain should draw level 1 from 0 and level 2 from 1');
    assert(log.pipelines.length === 1 && log.pipelines[0].fragment.targets[0].format === 'rgba8unorm', 'one pipeline for the one format in use');

    // Pipelines are per format, built when a chain first needs one, and shared by later chains.
    generator.createChain(target(device));
    assert(log.pipelines.length === 1, 'a second chain of the same format compiled a second pipeline');
    generator.createChain(target(device, { format: 'rgba16float' }));
    assert(log.pipelines.length === 2 && log.pipelines[1].fragment.targets[0].format === 'rgba16float', 'a second format needs its own pipeline');
    assert(log.modules.every(m => /downsample/.test(m.label)), 'a plain chain compiled the premultiply pass');
    for (const format of MIP_FORMATS) generator.createChain(target(device, { format }));
    assert(log.pipelines.length === MIP_FORMATS.length, `every listed format builds: ${log.pipelines.length} pipelines for ${MIP_FORMATS.length} formats`);
    // The list itself is the design's §4. Every check above reads MIP_FORMATS, so a format dropped from
    // it would be refused with all of them still green (watched: a mutant without rgb10a2unorm passed).
    assert(MIP_FORMATS.join() === 'rgba8unorm,rgba8unorm-srgb,bgra8unorm,bgra8unorm-srgb,rgba16float,r8unorm,rg8unorm,r16float,rg16float,rgb10a2unorm',
        `MIP_FORMATS is no longer the design's ten formats: ${MIP_FORMATS.join(', ')}`);
});

await check('T12: encode() appends passes and neither finishes nor submits; a chain never destroys the texture it borrows', () => {
    const { device, log } = mockDevice();
    const generator = MipmapGenerator.of(device);
    const texture = target(device, { size: [37, 23], mipLevelCount: 6 });
    const chain = generator.createChain(texture);
    const before = built(log);
    const encoder = device.createCommandEncoder();
    const producer = encoder.beginRenderPass({ label: 'the application draws level 0', colorAttachments: [] });
    producer.end();
    chain.encode(encoder);
    assert(encoder.passes.length === 6 && encoder.passes[0] === producer, `expected the producer then 5 mip passes, got ${encoder.passes.length}`);
    assert(encoder.passes.slice(1).every(p => p.ended && p.draws.join() === '3'), 'a mip pass was left open or drew something else');
    assert(encoder.finished === false && log.submits.length === 0, 'encode() finished or submitted the caller\'s encoder');
    assert(built(log) === before, `encode() made GPU objects: ${JSON.stringify(log.made)}`);

    chain.generate();
    chain.generate();
    assert(log.submits.length === 2 && built(log) === before, 'generate() should submit once per call and build nothing');
    generator.generate(texture);                           // the one-shot form builds its own plan each time
    assert(log.submits.length === 3 && built(log) > before, 'generate(texture) should build a plan and run it');
    assert(texture.destroys === 0, 'a chain destroyed the texture it borrowed');
});

await check('T9: size and tree-shaking — NullGraph alone carries nothing of either file', async () => {
    const root = fileURLToPath(new URL('../', import.meta.url));
    const core = join(root, 'src/core').replaceAll('\\', '/');
    const index = readFileSync(join(core, 'index.ts'), 'utf8');
    // The same entry without this feature's two export lines: the baseline, from this tree and toolchain.
    const without = index.split('\n').filter(line => !/^export \* from '\.\/(MipmapGenerator|SourceTexture)'/.test(line)).join('\n');
    assert(index.split('\n').length - without.split('\n').length === 2, 'expected exactly two export lines for B3.1 in src/core/index.ts');
    const baseline = {
        name: 'core-without-b31',
        setup(b) {
            b.onResolve({ filter: /^core-without-b31$/ }, () => ({ path: 'index', namespace: 'baseline' }));
            b.onLoad({ filter: /.*/, namespace: 'baseline' }, () => ({ contents: without, loader: 'ts', resolveDir: core }));
        },
    };
    const bundle = async (contents, minify = true) => (await build({
        stdin: { contents, loader: 'ts', resolveDir: root }, plugins: [baseline],
        bundle: true, minify, format: 'esm', platform: 'browser', external: ['gl-matrix'], write: false, logLevel: 'silent',
    })).outputFiles[0];
    const entry = `${core}/index.ts`;
    const engine = await bundle(`export { NullGraph } from '${entry}';`);
    const before = await bundle(`export { NullGraph } from 'core-without-b31';`);
    // Unminified, because the minifier hands out short names over the whole module graph: with two more
    // modules in it the same code comes out under other letters (measured: 68 characters of 19,274).
    const engineCode = await bundle(`export { NullGraph } from '${entry}';`, false);
    const beforeCode = await bundle(`export { NullGraph } from 'core-without-b31';`, false);
    const source = await bundle(`export { SourceTexture } from '${entry}';`);
    const generator = await bundle(`export { MipmapGenerator, MipChain, MIP_FORMATS, mipLevelCountFor } from '${entry}';`);
    const whole = await bundle(`export * from '${entry}';`);

    // Text only these two files hold: WGSL of both passes, a message of each class, their names.
    const marks = ['textureDimensions(src)', 'c.rgb * c.a', 'MipChain:', 'mipLevelCountFor', 'SourceTexture', 'is not a source'];
    for (const mark of marks) {
        assert(source.text.includes(mark), `'${mark}' is not in the SourceTexture bundle: the absence check below would prove nothing`);
        assert(!engine.text.includes(mark), `NullGraph alone carries '${mark}'`);
    }
    assert(!generator.text.includes('is not a source') && !generator.text.includes('SourceTexture'), 'the generator alone carries SourceTexture');
    const size = (output) => gzipSync(output.contents).length;
    assert(engineCode.text === beforeCode.text, `the exports changed NullGraph alone: ${beforeCode.contents.length} B of code before, ${engineCode.contents.length} B with them`);
    assert(engineCode.text.length > 10000 && engineCode.text.includes('NullGraph Initialization Failed'), 'the baseline comparison bundled no engine');

    console.log(`        core: NullGraph alone ${engine.contents.length} B min, ${size(engine)} B min+gzip; without B3.1's exports ${before.contents.length} B min, ` +
        `${size(before)} B min+gzip (the same code); the whole entry ${size(whole)} B min+gzip`);
    for (const [name, output, ceiling] of [['SourceTexture (with its generator)', source, SOURCE_TEXTURE_CEILING], ['MipmapGenerator alone', generator, MIPMAP_GENERATOR_CEILING]]) {
        console.log(`        core: ${name} ${output.contents.length} B min, ${size(output)} B min+gzip (line ${ceiling} B)`);
        assert(size(output) <= ceiling, `${name}: ${size(output)} B min+gzip exceeds its line of ${ceiling} B`);
    }
});

console.log(failures === 0 ? '\nAll core texture tests passed.' : `\n${failures} test(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
