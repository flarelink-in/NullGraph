// HS0 (docs/visibility-hiz-design.md, Results): the over-culling of null-graph/visibility's Hi-Z, reproduced on a GPU.
//
// test/visibility-gpu V3's wall fills the whole view, so every pyramid texel holds the wall's depth and a pyramid that
// samples the wrong place still answers right. Here a wall covers only the RIGHT half of the view (x ≥ 0 at z = −5), and
// spheres stand behind its plane (z = −20) in three groups, each its own mesh index, so each batch's instanceCount
// counts one group:
//   A  far left        nothing in front of it: must be drawn
//   B  left of centre  nothing in front of it: must be drawn
//   C  right half      behind the wall: should be culled
// Same camera as V3 (60°, eye at z = 12). Frustum-only must draw every group (HS0a); the Hi-Z checks follow.
//
//   NG_DAWN_FLAGS=adapter=AMD node test/gpu/run-harness.mjs test/spikes/hiz/hs0-repro.mjs __HIZ_HS0__
//   NG_HS0_W=1920 NG_HS0_H=1080 …   (default 256 × 256; before H1, at 1920 × 1080 the pyramid's texture was refused:
//                                    the design's F2)
//
// A measurement, not a suite: nothing runs it in CI. The design's results quote its output. Before H1 (2026-12-06) it
// drew 33 / 0 / 0 at 256 × 256 on both GPUs; since H1 it passes at every size, and visibility-gpu's V8 and V9 hold it.

import { NullGraph, Camera } from '../../../dist/index.js';
import { VisibilitySystem, InstanceBuffer } from '../../../dist/visibility.js';
import { MegabufferBuilder, Primitives, StandardLayout } from '../../../dist/geometry.js';
import { harnessEnv } from '../../gpu/harness-env.mjs';

const { log, check, fatal, finish } = harnessEnv('__HIZ_HS0__');

const env = globalThis.process?.env ?? {};
const W = Number(env.NG_HS0_W ?? 256), H = Number(env.NG_HS0_H ?? 256);
const engine = new NullGraph();
const init = await engine.init(null, { width: W, height: H });
if (!init.success) { fatal(init.error); throw new Error(init.error); }
const device = engine.device;

/** [indexCount, instanceCount, …] of an indirect batch; its buffer has no COPY_SRC, so via compute (as V3). */
async function readArgs(batch) {
    const dst = device.createBuffer({ size: 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const stage = engine.createComputeStage({
        name: 'HS0 args readback', dispatchCount: [1, 1, 1],
        shaderCode: /* wgsl */ `
            @group(0) @binding(0) var<storage, read> src: array<u32, 5>;
            @group(0) @binding(1) var<storage, read_write> dst: array<u32, 8>;
            @compute @workgroup_size(1) fn cs_main() { for (var i = 0u; i < 5u; i++) { dst[i] = src[i]; } }`,
    });
    engine.setComputePassBindGroup(stage, [
        { binding: 0, resource: { buffer: batch.indirectBuffer } },
        { binding: 1, resource: { buffer: dst } },
    ], 0);
    engine.render([stage]);
    engine.removeComputeStage(stage);
    const read = device.createBuffer({ size: 32, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = device.createCommandEncoder();
    enc.copyBufferToBuffer(dst, 0, read, 0, 32);
    device.queue.submit([enc.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const out = Array.from(new Uint32Array(read.getMappedRange().slice(0)).subarray(0, 5));
    read.unmap(); read.destroy(); dst.destroy();
    return out;
}

function makeTargets(name) {
    const color = device.createTexture({ size: [W, H], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const depth = device.createTexture({ size: [W, H], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    const depthView = depth.createView();
    const pass = engine.createPass({
        name, isMainScreenPass: false,
        colorAttachments: [{ view: color.createView(), clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment: { view: depthView, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
    return { color, depth, depthView, pass };
}

/** Column-major translation × scale (a spike does without gl-matrix). */
const trs = (tx, ty, tz, sx = 1, sy = 1, sz = 1) => new Float32Array([sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, sz, 0, tx, ty, tz, 1]);

const mega = new MegabufferBuilder(StandardLayout.strideFloats);
const sphereGeo = Primitives.createSphere(StandardLayout, 0.5, 12, 8);
for (const name of ['sphereA', 'sphereB', 'sphereC']) mega.addMesh(name, sphereGeo.vertices, sphereGeo.indices);
const cubeGeo = Primitives.createCube(StandardLayout, 1, 1, 1);
mega.addMesh('cube', cubeGeo.vertices, cubeGeo.indices);
const [MA, MB, MC, CUBE] = [0, 1, 2, 3];
const SPH = [0, 0, 0, 0.5], CUB = [0, 0, 0, Math.sqrt(3) / 2];

const rows = [-15, -12, -9, -6, -3, 0, 3, 6, 9, 12, 15];
const colsA = [-16, -14, -12], colsB = [-7, -5, -3], colsC = [3, 5, 7, 9, 12, 15];
const nA = colsA.length * rows.length, nB = colsB.length * rows.length, nC = colsC.length * rows.length;

async function runScene(withHiZ) {
    const t = makeTargets(withHiZ ? 'HS0 scene' : 'HS0 scene (frustum only)');
    const vis = new VisibilitySystem(engine, withHiZ
        ? { maxInstances: 512, hiZ: { depthSource: t.depthView, width: W, height: H } }
        : { maxInstances: 512 });
    vis.setGeometry(mega);
    const bA = vis.createInstanceDrawBatch(t.pass, 'sphereA', MA);
    const bB = vis.createInstanceDrawBatch(t.pass, 'sphereB', MB);
    const bC = vis.createInstanceDrawBatch(t.pass, 'sphereC', MC);
    vis.createInstanceDrawBatch(t.pass, 'cube', CUBE);

    const camera = new Camera(60, W / H, 0.1, 200);
    camera.updateView([0, 0, 12], [0, 0, 0]);
    engine.updateCamera(camera);

    const total = 1 + nA + nB + nC;
    const buf = new InstanceBuffer(total);
    let k = 0;
    buf.write(k++, trs(15, 0, -5, 30, 60, 1), CUB, CUBE);    // the wall: x in [0, 30] at z = −5
    for (const x of colsA) for (const y of rows) buf.write(k++, trs(x, y, -20), SPH, MA);
    for (const x of colsB) for (const y of rows) buf.write(k++, trs(x, y, -20), SPH, MB);
    for (const x of colsC) for (const y of rows) buf.write(k++, trs(x, y, -20), SPH, MC);
    vis.setInstances(buf.data, total);

    const frame = async () => {
        vis.upload();
        engine.render([...vis.getComputeStages(), t.pass]);
        return [(await readArgs(bA))[1], (await readArgs(bB))[1], (await readArgs(bC))[1]];
    };
    const f0 = await frame();   // no depth history: nothing occluded
    const f1 = await frame();   // the pyramid built from frame 0's depth
    const f2 = await frame();   // steady
    vis.destroy();
    t.color.destroy(); t.depth.destroy();
    return { f0, f1, f2 };
}

log(`HS0 at ${W}x${H}: groups A=${nA}, B=${nB} (open), C=${nC} (behind the wall)`);
const plain = await runScene(false);
log(`  frustum only: A/B/C drawn = ${plain.f2.join(' / ')}`);
const hz = await runScene(true);
log(`  with Hi-Z:    frame 0 ${hz.f0.join(' / ')}   frame 1 ${hz.f1.join(' / ')}   frame 2 ${hz.f2.join(' / ')}`);

check('HS0a: every sphere is in the frustum (frustum-only draws every group)',
    plain.f2[0] === nA && plain.f2[1] === nB && plain.f2[2] === nC, `A/B/C = ${plain.f2.join('/')}`);
check('HS0b: Hi-Z keeps group A (open, far left)', hz.f2[0] === nA, `A = ${hz.f2[0]}, want ${nA}`);
check('HS0c: Hi-Z keeps group B (open, left of centre)', hz.f2[1] === nB, `B = ${hz.f2[1]}, want ${nB}`);
check('HS0d: Hi-Z culls group C (behind the wall)', hz.f2[2] === 0, `C = ${hz.f2[2]}, want 0`);

finish();
