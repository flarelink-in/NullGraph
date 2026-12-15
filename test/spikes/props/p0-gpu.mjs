// P0 on the GPU (docs/glb-props-design.md, Results): Tessel's TS-12 and TS-14 as the device sees them, on 1.3.6's
// dist/, before any library change. The headless half is p0-faults.mjs.
//
//   NG_DAWN_FLAGS=adapter=AMD    node test/gpu/run-harness.mjs test/spikes/props/p0-gpu.mjs __PROPS_P0__
//   NG_DAWN_FLAGS=adapter=NVIDIA node test/gpu/run-harness.mjs test/spikes/props/p0-gpu.mjs __PROPS_P0__
//   NG_GPU_ARTIFACTS=<dir>       also save each frame as a PNG
//
// TS-12: a box drawn through the stock builders and materials, its UVs of three kinds: with area on every face
// (`box(…, { seam: true })`), of no area (`box()`: v is 0.5 at every corner), and none at all (GLBParser fills 0, 0).
// Four measures:
//   1. with the fallback light: of the pixels the box covers (those not the clear colour), the black ones (every
//      channel ≤ 3), and their mean colour. A lit face is never black here: the PBR ambient alone is 0.3 of the albedo;
//   2. at its source: each fragment replaced by one that paints red where the stock normal function's N is NaN or
//      infinite (read from its bits), green elsewhere;
//   3. in Tessel's light: a directional light and the environment's image-based light (TS-14's workaround: the
//      environment's WGSL handed in through `lighting`), black pixels;
//   4. TS-12's first ask, a flag (N the vertex normal without a normal map), against 1.3.6 on the box with UVs of area.
// Toon's albedo-map case reads ToonMaterial's flags (docs/glb-props-design.md §9.1).
//
// TS-14: each builder's module, with and without `indirect` and `lighting`, compiled inside an error scope (so a
// failure is counted, not reported as an uncaptured error); the first line of each error kept.
//
// A measurement, not a suite: its checks record what 1.3.6 does, so the faults show as checks that hold.

import { NullGraph, Camera } from '../../../dist/index.js';
import { GLBParser } from '../../../dist/loaders.js';
import { LightSystem, DirectionalLightProxy } from '../../../dist/lights.js';
import { EnvironmentSystem, buildIndirectStructsWGSL, buildIndirectLogicWGSL } from '../../../dist/environment.js';
import { buildPBRShader, buildLambertShader, buildToonShader, StandardPBRMaterial, ToonMaterial } from '../../../dist/materials.js';
import { glb, box } from '../../glb-fixtures/build.mjs';
import { harnessEnv } from '../../gpu/harness-env.mjs';

const { log, check, fatal, finish, saveImage } = harnessEnv('__PROPS_P0__');

const S = 256;
const CLEAR = { r: 0.2, g: 0.3, b: 0.4, a: 1 };
const engine = new NullGraph();
const init = await engine.init(null, { width: S, height: S, format: 'rgba8unorm' });
if (!init.success) { fatal(init.error); throw new Error(init.error); }
const device = engine.device;
const info = device.adapterInfo ?? {};
log(`adapter: ${info.vendor ?? '?'} ${info.architecture ?? ''} ${info.description ?? ''}`.trim());

const camera = new Camera(45, 1, 0.1, 100);
camera.updateView([2.2, 1.7, 2.8], [0, 0, 0]);
engine.updateCamera(camera);

const color = device.createTexture({ size: [S, S], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
const depth = device.createTexture({ size: [S, S], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT });

/** A 1×1 rgba8unorm texture of one texel. */
function texel(r, g, b, a = 255) {
    const t = device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    device.queue.writeTexture({ texture: t }, new Uint8Array([r, g, b, a]), { bytesPerRow: 4 }, [1, 1]);
    return t.createView();
}

function upload(data, usage) {
    const size = Math.ceil(data.byteLength / 4) * 4;
    const buffer = device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST });
    const bytes = new Uint8Array(size); bytes.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    device.queue.writeBuffer(buffer, 0, bytes);
    return buffer;
}

async function readColor() {
    const b = device.createBuffer({ size: S * S * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const e = device.createCommandEncoder();
    e.copyTextureToBuffer({ texture: color }, { buffer: b, bytesPerRow: S * 4 }, [S, S]);
    device.queue.submit([e.finish()]);
    await b.mapAsync(GPUMapMode.READ);
    const out = new Uint8Array(b.getMappedRange().slice(0)); b.unmap(); b.destroy();
    return out;
}

/** Draw one parsed mesh with a shader and a material, alone; count the box's pixels and its black ones. */
async function draw(name, mesh, shaderCode, material) {
    const pass = engine.createPass({
        name, isMainScreenPass: false,
        colorAttachments: [{ view: color.createView(), clearValue: CLEAR, loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment: { view: depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
    const batch = engine.createBatch(pass, {
        shaderCode, strideFloats: 14, maxInstances: 1,
        vertexLayouts: mesh.getWebGPULayout(), depthWriteEnabled: true, targetFormat: 'rgba8unorm',
    });
    material.applyToBatch(batch);
    engine.setBatchGeometry(batch, upload(mesh.vertices, GPUBufferUsage.VERTEX), upload(mesh.indices, GPUBufferUsage.INDEX),
        mesh.indexCount, mesh.indices instanceof Uint32Array ? 'uint32' : 'uint16');
    engine.updateBatchData(batch, new Float32Array([0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1]), 1);
    engine.render([pass]);
    const px = await readColor();
    const clear = [CLEAR.r, CLEAR.g, CLEAR.b].map(c => Math.round(c * 255));
    let covered = 0, black = 0;
    const sum = [0, 0, 0];
    for (let i = 0; i < px.length; i += 4) {
        if (Math.abs(px[i] - clear[0]) <= 1 && Math.abs(px[i + 1] - clear[1]) <= 1 && Math.abs(px[i + 2] - clear[2]) <= 1) continue;
        covered++;
        sum[0] += px[i]; sum[1] += px[i + 1]; sum[2] += px[i + 2];
        if (px[i] <= 3 && px[i + 1] <= 3 && px[i + 2] <= 3) black++;
    }
    await saveImage(`props-p0-${name}`, px, S, S);
    return { covered, black, mean: sum.map(x => Math.round(x / Math.max(1, covered))) };
}

const parsed = primitive => GLBParser.parse(glb({ nodes: [{ mesh: 0 }], meshes: [{ primitives: [primitive] }] })).meshes[0];
const { uvs: _drop, ...noUV } = box();
const MESHES = {
    'uv-area': parsed(box(undefined, undefined, { seam: true })),
    'uv-no-area': parsed(box()),
    'uv-none': parsed(noUV),
};

const tilted = texel(200, 128, 230);  // a normal map's texel: leaning towards +u
const red = texel(230, 20, 20);       // an albedo map's texel
const pbr = buildPBRShader({ useSkinning: false }), toon = buildToonShader({ useSkinning: false });
const KINDS = [
    ['pbr', pbr, () => new StandardPBRMaterial(engine, { baseColor: [0.9, 0.9, 0.9, 1], metallicMultiplier: 0, roughnessMultiplier: 0.5 })],
    ['pbr-normalmap', pbr, () => new StandardPBRMaterial(engine, { baseColor: [0.9, 0.9, 0.9, 1], metallicMultiplier: 0, roughnessMultiplier: 0.5, normalMap: tilted })],
    ['toon', toon, () => new ToonMaterial(engine, { baseColor: [0.9, 0.9, 0.9, 1] })],
    ['toon-normalmap', toon, () => new ToonMaterial(engine, { baseColor: [0.9, 0.9, 0.9, 1], normalMap: tilted })],
    ['toon-albedo', toon, () => new ToonMaterial(engine, { baseColor: [0.9, 0.9, 0.9, 1], albedoMap: red })],
    ['pbr-albedo', pbr, () => new StandardPBRMaterial(engine, { baseColor: [0.9, 0.9, 0.9, 1], metallicMultiplier: 0, roughnessMultiplier: 0.5, albedoMap: red })],
];

log('\nTS-12: black pixels of the box (each kind of material, each kind of UVs)');
for (const [kind, code, make] of KINDS) {
    for (const [uv, mesh] of Object.entries(MESHES)) {
        const { covered, black, mean } = await draw(`${kind}-${uv}`, mesh, code, make());
        log(`  ${kind.padEnd(15)} ${uv.padEnd(11)} ${String(black).padStart(6)} black of ${String(covered).padStart(6)} covered` +
            ` (${(100 * black / Math.max(1, covered)).toFixed(1)} %); mean colour ${mean.join(', ')}`);
        check(`P0 ${kind} ${uv}: the box is drawn`, covered > 1000, `${covered} px`);
    }
}

// The same normal, read at its source: each builder's module with `fs_main` replaced by one that calls the stock
// normal function and paints red where any of N's components is NaN or infinite (its exponent's bits all set: a
// bitcast, which no compiler may fold away by assuming NaNs absent), green elsewhere. It names every binding the
// material's bind group carries, or the 'auto' layout would drop them and the group would not fit.
const BAD = /* wgsl */ `
fn badBits(x: f32) -> bool { return (bitcast<u32>(x) & 0x7f800000u) == 0x7f800000u; }
fn painted(N: vec3<f32>, keep: f32) -> vec4<f32> {
    let bad = badBits(N.x) || badBits(N.y) || badBits(N.z);
    return select(vec4<f32>(0.0, 1.0, 0.0, 1.0), vec4<f32>(1.0, 0.0, 0.0, 1.0), bad) + vec4<f32>(keep * 0.0);
}`;
const detector = {
    pbr: pbr.slice(0, pbr.lastIndexOf('@fragment')) + BAD + /* wgsl */ `
@fragment fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
    let keep = textureSample(texAlbedo, samp, in.uv).r + textureSample(texMRAO, samp, in.uv).r + material.metallic;
    return painted(getNormalFromMap(in.uv, in.worldPos, in.worldNormal), keep);
}`,
    toon: toon.slice(0, toon.lastIndexOf('@fragment')) + BAD + /* wgsl */ `
@fragment fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
    let keep = textureSample(texAlbedo, samp, in.uv).r;
    return painted(getToonNormal(in.uv, in.worldPos, in.worldNormal), keep);
}`,
};
log('\nTS-12 at its source: pixels whose normal N is NaN or infinite (red), of the box');
for (const [kind, , make] of KINDS) {
    for (const [uv, mesh] of Object.entries(MESHES)) {
        const name = `nan-${kind}-${uv}`;
        await draw(name, mesh, detector[kind.startsWith('pbr') ? 'pbr' : 'toon'], make());
        const px = await readColor();
        let red = 0, green = 0;
        for (let i = 0; i < px.length; i += 4) {
            if (px[i] === 255 && px[i + 1] === 0 && px[i + 2] === 0) red++;
            else if (px[i] === 0 && px[i + 1] === 255 && px[i + 2] === 0) green++;
        }
        log(`  ${kind.padEnd(15)} ${uv.padEnd(11)} ${String(red).padStart(6)} with a NaN normal of ${String(red + green).padStart(6)}` +
            ` (${(100 * red / Math.max(1, red + green)).toFixed(1)} %)`);
    }
}

// Tessel's own configuration (its plain page, plain.ts, as 1.3.6 allows it): the PBR builder lit by a directional
// light and the environment's image-based light, the environment's WGSL handed in through `lighting` (TS-14's
// workaround). Here the NaN reaches the picture: the image-based light reads N with no max() to absorb it.
const lights = new LightSystem(engine, { technique: 'standard', capacity: { point: 0, directional: 1, spot: 0 } });
const lighting = lights.getShaderLayout();
{
    const lightData = new Float32Array(LightSystem.FLOATS_PER_LIGHT);
    const sun = new DirectionalLightProxy();
    sun.wrap(lightData); sun.seek(0);
    sun.direction = [-0.4, -1, -0.3]; sun.color = [1, 0.97, 0.92]; sun.intensity = 2.5;
    lights.setRawData(lightData);
    const env = new EnvironmentSystem(engine, { sourceSize: 64, prefilterMips: 5, prefilterSamples: 32, intensity: 1 });
    env.setProceduralSky({ zenith: [0.25, 0.4, 0.75], horizon: [0.75, 0.8, 0.85], ground: [0.3, 0.27, 0.25],
        sunDir: [0.4, 1, 0.3], sunIntensity: 20, sunCos: 0.9995 });
    engine.render([...env.getBakeStages()]);
    env.copySHToParams();
    const envLayout = env.getShaderLayout();
    const code = buildPBRShader({ useSkinning: false, indirect: envLayout,
        lighting: { wgslStructs: lighting.wgslStructs + envLayout.wgslStructs, wgslLogic: lighting.wgslLogic + envLayout.wgslLogic } });
    lights.upload();
    log('\nTS-12 as Tessel draws it: buildPBRShader with a directional light and the image-based light; black pixels of the box');
    for (const [uv, mesh] of Object.entries(MESHES)) {
        const material = new StandardPBRMaterial(engine, { baseColor: [0.9, 0.9, 0.9, 1], metallicMultiplier: 0, roughnessMultiplier: 0.5 });
        const { covered, black } = await draw(`lit-ibl-${uv}`, mesh, code, {
            applyToBatch(batch) { material.applyToBatch(batch); env.applyToBatch(batch, lights); },
        });
        log(`  pbr, lit + IBL   ${uv.padEnd(11)} ${String(black).padStart(6)} black of ${String(covered).padStart(6)} covered` +
            ` (${(100 * black / Math.max(1, covered)).toFixed(1)} %)`);
    }

    // TS-12's first ask, a flag: N the vertex normal wherever the material has no normal map. Without a NaN in the
    // frame (UVs of area), against 1.3.6: the fallback normal texel is (128, 128, 255), so 1.3.6's N leans
    // atan(√2 / 255) ≈ 0.32° off the vertex normal on every pixel, and the flag would take that lean away.
    const LINE = 'let N = getNormalFromMap(in.uv, in.worldPos, in.worldNormal);';
    // texNormal stays named (its sample times zero), or the 'auto' layout drops binding 2 and the material's group fails.
    const flag = c => c.replace(LINE, 'let N = normalize(in.worldNormal) + vec3<f32>(textureSample(texNormal, samp, in.uv).x * 0.0);');
    log("\nTS-12's flag (N = the vertex normal without a normal map) against 1.3.6, UVs of area: pixels that change");
    for (const [label, base, apply] of [
        ['fallback light', pbr, m => m],
        ['lit + IBL', code, m => ({ applyToBatch(batch) { m.applyToBatch(batch); env.applyToBatch(batch, lights); } })],
    ]) {
        const make = () => apply(new StandardPBRMaterial(engine, { baseColor: [0.9, 0.9, 0.9, 1], metallicMultiplier: 0, roughnessMultiplier: 0.5 }));
        if (flag(base) === base) { log(`  ${label}: the line to replace was not found`); continue; }
        await draw(`flag-off-${label}`, MESHES['uv-area'], base, make()); const a = await readColor();
        await draw(`flag-on-${label}`, MESHES['uv-area'], flag(base), make()); const b = await readColor();
        let changed = 0, most = 0;
        for (let i = 0; i < a.length; i += 4) {
            const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
            if (d) { changed++; most = Math.max(most, d); }
        }
        log(`  ${label.padEnd(15)} ${changed} of 10486 pixels change, by up to ${most} of 255`);
    }
}

log('\nTS-14: each builder compiled, with and without `indirect` (environment, group 2) and `lighting` (one directional)');
const indirect = { wgslStructs: buildIndirectStructsWGSL(2), wgslLogic: buildIndirectLogicWGSL() };
for (const [name, build] of [['buildPBRShader', buildPBRShader], ['buildLambertShader', buildLambertShader], ['buildToonShader', buildToonShader]]) {
    for (const [label, config] of [
        ['plain', {}], ['lighting', { lighting }], ['indirect', { indirect }], ['lighting + indirect', { lighting, indirect }],
    ]) {
        device.pushErrorScope('validation');
        const module = device.createShaderModule({ code: build({ useSkinning: false, ...config }) });
        const messages = (await module.getCompilationInfo()).messages.filter(m => m.type === 'error');
        const scoped = await device.popErrorScope();
        const first = messages[0]?.message.split('\n')[0] ?? scoped?.message.split('\n')[0] ?? '';
        log(`  ${name.padEnd(19)} ${label.padEnd(20)} ${messages.length ? `${messages.length} error(s): ${first}` : 'compiles'}`);
    }
}

await finish('P0 on the GPU: recorded.');
