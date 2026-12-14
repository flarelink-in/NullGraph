// DL2 (docs/draw-loop-design.md, Results): the WebGPU rules the draw loop's design leans on, checked on a device
// rather than quoted: Dawn in Node, and Chrome.
//
//   NG_DAWN_FLAGS=adapter=AMD node test/gpu/run-harness.mjs test/spikes/drawloop/dl2-rules.js __DL2__   (then NVIDIA)
//   npm run drive -- --serve . /test/spikes/drawloop/dl2.html --wait-for "DL2 (done|FATAL)" --timeout 300
//
// Each probe encodes a little inside a validation error scope and reads back whether the device refused it:
//   B1  after executeBundles the pass has no pipeline, bind group or buffers: a draw that relies on them is refused;
//   B2  a bundle encoder has no setViewport, setScissorRect, setBlendConstant, setStencilReference,
//       beginOcclusionQuery or executeBundles;
//   B3  a bundle runs only in a pass of its own colour formats, depth format and sample count;
//   B4  a bundle starts with no state of the pass's: a draw in it without its own pipeline is refused;
//   B5  a pass whose depth is read-only refuses a bundle that is not; a pass with a writable depth takes a bundle that
//       declared its depth read-only;
//   B6  setPipeline leaves the bind groups set: two pipelines of one explicit layout draw from one setBindGroup;
//   B7  drawIndexed takes a negative baseVertex.
// (That instance_index counts from firstInstance is DL1's scene S: its pictures equal T's.)

import { harnessEnv } from '../../gpu/harness-env.mjs';

const { log, check, fatal, finish, inBrowser } = harnessEnv('__DL2__');

const adapter = await navigator.gpu?.requestAdapter();
if (!adapter) { fatal('no WebGPU adapter'); throw new Error('no adapter'); }
const device = await adapter.requestDevice();
const info = device.adapterInfo ?? adapter.info ?? {};
log(`DL2 on ${[info.vendor, info.architecture, info.description].filter(Boolean).join(' ') || 'unknown adapter'}` +
    `${inBrowser ? ` (${navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0] ?? 'browser'})` : ' (Node/Dawn)'}`);

const W = 8, H = 8;
const target = (format) => device.createTexture({ size: [W, H], format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
const color = target('rgba8unorm'), colorB = target('bgra8unorm');
const depth = device.createTexture({ size: [W, H], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT });

// A full-target triangle; its colour from group 0 binding 0.
const code = /* wgsl */ `
@group(0) @binding(0) var<uniform> tint: vec4f;
@vertex fn vs(@location(0) p: vec2f) -> @builtin(position) vec4f { return vec4f(p, 0.5, 1.0); }
@fragment fn fs() -> @location(0) vec4f { return tint; }`;
const module = device.createShaderModule({ code });
const layout0 = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }] });
const explicit = device.createPipelineLayout({ bindGroupLayouts: [layout0] });
const vertexLayout = { arrayStride: 8, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }] };
function pipeline(format, { depthFormat = 'depth24plus', depthWrite = true, layout = explicit } = {}) {
    return device.createRenderPipeline({
        layout, vertex: { module, entryPoint: 'vs', buffers: [vertexLayout] },
        fragment: { module, entryPoint: 'fs', targets: [{ format }] },
        depthStencil: depthFormat ? { format: depthFormat, depthWriteEnabled: depthWrite, depthCompare: 'always' } : undefined,
    });
}
const P = pipeline('rgba8unorm'), P2 = pipeline('rgba8unorm'), PB = pipeline('bgra8unorm'), PRO = pipeline('rgba8unorm', { depthWrite: false });

const tint = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
device.queue.writeBuffer(tint, 0, new Float32Array([0, 1, 0, 1]));
const group = device.createBindGroup({ layout: layout0, entries: [{ binding: 0, resource: { buffer: tint } }] });
// Three vertices of a triangle that covers the target, stored after four unused ones (for B7's negative baseVertex).
const verts = new Float32Array([9, 9, 9, 9, 9, 9, 9, 9, -1, -1, 3, -1, -1, 3]);
const vbo = device.createBuffer({ size: verts.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
device.queue.writeBuffer(vbo, 0, verts);
const indices = new Uint32Array([4, 5, 6, 0]);   // the triangle at 4..6; B7 adds 4 to 0..2 and subtracts it back
const ibo = device.createBuffer({ size: indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
device.queue.writeBuffer(ibo, 0, indices);
const ibo7 = device.createBuffer({ size: 16, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
device.queue.writeBuffer(ibo7, 0, new Uint32Array([8, 9, 10, 0]));   // 8 + (-4) = 4: the triangle

/** Run `encode(encoder)` and submit inside a validation scope: the error's message, or null. */
async function refused(encode) {
    device.pushErrorScope('validation');
    try {
        const encoder = device.createCommandEncoder();
        encode(encoder);
        device.queue.submit([encoder.finish()]);
    } catch (e) {
        // Chrome and Dawn report encoding errors through the scope; a throw is a refusal too.
        await device.popErrorScope();
        return String(e.message ?? e);
    }
    const error = await device.popErrorScope();
    return error ? error.message : null;
}

function bundle({ colorFormats = ['rgba8unorm'], depthStencilFormat = 'depth24plus', sampleCount = 1, depthReadOnly = false, pipe = P, setState = true } = {}) {
    const enc = device.createRenderBundleEncoder({ colorFormats, depthStencilFormat, sampleCount, depthReadOnly });
    if (setState) {
        enc.setPipeline(pipe);
        enc.setBindGroup(0, group);
        enc.setVertexBuffer(0, vbo);
        enc.setIndexBuffer(ibo, 'uint32');
    }
    enc.drawIndexed(3);
    return enc.finish();
}

function beginPass(encoder, { view = color.createView(), depthReadOnly = false } = {}) {
    return encoder.beginRenderPass({
        colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }],
        depthStencilAttachment: depthReadOnly
            ? { view: depth.createView(), depthReadOnly: true }
            : { view: depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
}

// B1: state set before executeBundles is gone after it.
const b1 = await refused((encoder) => {
    const pass = beginPass(encoder);
    pass.setPipeline(P); pass.setBindGroup(0, group); pass.setVertexBuffer(0, vbo); pass.setIndexBuffer(ibo, 'uint32');
    pass.executeBundles([bundle()]);
    pass.drawIndexed(3);
    pass.end();
});
const b1ok = await refused((encoder) => {
    const pass = beginPass(encoder);
    pass.executeBundles([bundle()]);
    pass.setPipeline(P); pass.setBindGroup(0, group); pass.setVertexBuffer(0, vbo); pass.setIndexBuffer(ibo, 'uint32');
    pass.drawIndexed(3);
    pass.end();
});
check('B1 after executeBundles, a draw on the state set before it is refused', b1 !== null, b1?.split('\n')[0] ?? 'accepted');
check('B1 the same draw with its state set again after executeBundles is taken', b1ok === null, b1ok?.split('\n')[0] ?? '');

// B2: what a bundle encoder lacks.
const probe = device.createRenderBundleEncoder({ colorFormats: ['rgba8unorm'] });
const missing = ['setViewport', 'setScissorRect', 'setBlendConstant', 'setStencilReference', 'beginOcclusionQuery', 'executeBundles']
    .filter((name) => typeof probe[name] !== 'function');
check('B2 a bundle encoder has none of the six pass-only methods', missing.length === 6, `missing: ${missing.join(', ')}`);
probe.finish();

// B3: formats and sample count must match the pass.
const b3color = await refused((encoder) => { const pass = beginPass(encoder); pass.executeBundles([bundle({ colorFormats: ['bgra8unorm'], pipe: PB })]); pass.end(); });
const b3depth = await refused((encoder) => {
    const pass = beginPass(encoder);
    pass.executeBundles([bundle({ depthStencilFormat: 'depth32float', pipe: pipeline('rgba8unorm', { depthFormat: 'depth32float' }) })]);
    pass.end();
});
const b3match = await refused((encoder) => { const pass = beginPass(encoder); pass.executeBundles([bundle()]); pass.end(); });
const b3other = await refused((encoder) => { const pass = beginPass(encoder, { view: colorB.createView() }); pass.executeBundles([bundle({ colorFormats: ['bgra8unorm'], pipe: PB })]); pass.end(); });
check('B3 a bundle of another colour format is refused', b3color !== null, b3color?.split('\n')[0] ?? 'accepted');
check('B3 a bundle of another depth format is refused', b3depth !== null, b3depth?.split('\n')[0] ?? 'accepted');
check('B3 a bundle of the pass\'s formats is taken, in either pass', b3match === null && b3other === null, `${b3match ?? ''} ${b3other ?? ''}`.trim());

// B4: a bundle does not inherit the pass's pipeline.
const b4 = await refused((encoder) => {
    const pass = beginPass(encoder);
    pass.setPipeline(P); pass.setBindGroup(0, group); pass.setVertexBuffer(0, vbo); pass.setIndexBuffer(ibo, 'uint32');
    pass.executeBundles([bundle({ setState: false })]);
    pass.end();
});
check('B4 a bundle that draws without its own pipeline is refused, whatever the pass had set', b4 !== null, b4?.split('\n')[0] ?? 'accepted');

// B5: read-only depth.
const b5strict = await refused((encoder) => { const pass = beginPass(encoder, { depthReadOnly: true }); pass.executeBundles([bundle({ pipe: PRO })]); pass.end(); });
const b5loose = await refused((encoder) => { const pass = beginPass(encoder); pass.executeBundles([bundle({ depthReadOnly: true, pipe: PRO })]); pass.end(); });
check('B5 a read-only depth pass refuses a bundle whose depth is not read-only', b5strict !== null, b5strict?.split('\n')[0] ?? 'accepted');
check('B5 a writable depth pass takes a bundle that declared its depth read-only', b5loose === null, b5loose?.split('\n')[0] ?? '');

// B6: bind groups survive setPipeline (two pipelines of one explicit layout).
const b6 = await refused((encoder) => {
    const pass = beginPass(encoder);
    pass.setBindGroup(0, group); pass.setVertexBuffer(0, vbo); pass.setIndexBuffer(ibo, 'uint32');
    pass.setPipeline(P); pass.drawIndexed(3);
    pass.setPipeline(P2); pass.drawIndexed(3);
    pass.end();
});
check('B6 after setPipeline, the bind group and buffers set before it still serve a draw', b6 === null, b6?.split('\n')[0] ?? '');

// B7: a negative baseVertex.
async function centre() {
    const out = device.createBuffer({ size: 256 * H, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: color }, { buffer: out, bytesPerRow: 256 }, [W, H]);
    device.queue.submit([enc.finish()]);
    await out.mapAsync(GPUMapMode.READ);
    const at = 3 * 256 + 3 * 4;   // pixel (3, 3): rows of 256 bytes
    const px = new Uint8Array(out.getMappedRange()).slice(at, at + 4);
    out.unmap(); out.destroy();
    return [...px];
}
const b7 = await refused((encoder) => {
    const pass = beginPass(encoder);
    pass.setPipeline(P); pass.setBindGroup(0, group); pass.setVertexBuffer(0, vbo); pass.setIndexBuffer(ibo7, 'uint32');
    pass.drawIndexed(3, 1, 0, -4, 0);
    pass.end();
});
const px = await centre();
check('B7 drawIndexed takes a negative baseVertex, and draws the triangle it names', b7 === null && px[1] === 255, `${b7?.split('\n')[0] ?? 'taken'}; pixel ${px.join(',')}`);

log('DL2 done');
await finish('DL2: every rule held.');
