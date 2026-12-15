// GPU checks for item 29, a prop as its file says (docs/glb-props-design.md §10). The headless half is
// test/materials-props.test.mjs (PR3, PR4) and test/loaders-props.test.mjs (PR1, PR2).
//
//   PG1 (P5)    TS-12 at its source: each stock normal helper's N painted red where it is NaN or infinite (read from
//               its bits), on a box whose UVs have area, have none, or are absent: PBR with and without a normal map,
//               Toon with a normal map, an albedo map, both. 0 red pixels. Control: 1.3.6's helper paints some
//   PG2 (P6)    where 1.3.6's normal is finite, the frame is 1.3.6's to the byte: each module against itself with
//               1.3.6's helper put back, on the box whose UVs have area, in the fallback light and in Tessel's.
//               Control: on the box whose UVs have none, they differ
//   PG3 (P7)    Tessel's light (a directional light and the environment's image-based light, `indirect` handed to the
//               builder as it is): no black pixel on the box, whatever its UVs; PBR with and without a normal map,
//               Lambert, Toon with a normal map
//   PG4 (P8)    3 builders × the 8 subsets of { lighting, indirect, aerial }: each module compiles and its pipeline
//               builds. Control: a module with `indirect` and without the layout's logic (1.3.6's) does not compile
//   PG5 (P1)    G2: a mirrored box, back faces culled, draws the plain box's frame (the box is its own mirror image).
//               Control: the same box with its winding as 1.3.6 baked it draws another
//   PG6 (§9.1)  a toon albedo map shows; a white one draws the frame of none (no normal-map path); a toon normal map
//               alone changes the frame
//
// Two hosts, one file (test/gpu/harness-env.mjs): `npm run test:gpu -- --only props` (Node/Dawn; name the adapter with
// NG_DAWN_FLAGS=adapter=AMD or adapter=NVIDIA), or `npm run dev:serve` → http://localhost:3000/test/props-gpu/.

import { NullGraph, Camera } from '../../dist/index.js';
import { GLBParser } from '../../dist/loaders.js';
import { LightSystem, DirectionalLightProxy } from '../../dist/lights.js';
import { EnvironmentSystem, buildIndirectStructsWGSL, buildIndirectLogicWGSL, buildHeightFogLayout, resolveAerialConfig } from '../../dist/environment.js';
import { buildPBRShader, buildLambertShader, buildToonShader, StandardPBRMaterial, ToonMaterial, LambertMaterial } from '../../dist/materials.js';
import { glb, box } from '../glb-fixtures/build.mjs';
import { harnessEnv } from '../gpu/harness-env.mjs';

const { log, check, fatal, finish, saveImage } = harnessEnv('__PROPS_RESULTS__');

const S = 256;
const CLEAR = { r: 0.2, g: 0.3, b: 0.4, a: 1 };
const engine = new NullGraph();
const init = await engine.init(null, { width: S, height: S, format: 'rgba8unorm' });
if (!init.success) { fatal(init.error); throw new Error(init.error); }
const device = engine.device;
const info = device.adapterInfo ?? {};
log(`Props (item 29) on ${[info.vendor, info.architecture, info.description].filter(Boolean).join(' ') || 'an unnamed adapter'}`);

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

const IDENTITY = new Float32Array([0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1]);

/** Draw one parsed mesh with a shader and a material, alone, and read the frame back. */
async function draw(name, mesh, shaderCode, material, options = {}) {
    const pass = engine.createPass({
        name, isMainScreenPass: false,
        colorAttachments: [{ view: color.createView(), clearValue: CLEAR, loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment: { view: depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
    const batch = engine.createBatch(pass, {
        shaderCode, strideFloats: 14, maxInstances: 1,
        vertexLayouts: mesh.getWebGPULayout(), depthWriteEnabled: true, targetFormat: 'rgba8unorm', ...options,
    });
    material.applyToBatch(batch);
    engine.setBatchGeometry(batch, upload(mesh.vertices, GPUBufferUsage.VERTEX), upload(mesh.indices, GPUBufferUsage.INDEX),
        mesh.indexCount, mesh.indices instanceof Uint32Array ? 'uint32' : 'uint16');
    engine.updateBatchData(batch, IDENTITY, 1);
    engine.render([pass]);
    const px = await readColor();
    await saveImage(`props-${name}`, px, S, S);
    return px;
}

const CLEAR8 = [CLEAR.r, CLEAR.g, CLEAR.b].map(c => Math.round(c * 255));
/** The box's pixels (those not the clear colour), its black ones (every channel ≤ 3), and their mean colour. */
function stats(px) {
    let covered = 0, black = 0;
    const sum = [0, 0, 0];
    for (let i = 0; i < px.length; i += 4) {
        if (Math.abs(px[i] - CLEAR8[0]) <= 1 && Math.abs(px[i + 1] - CLEAR8[1]) <= 1 && Math.abs(px[i + 2] - CLEAR8[2]) <= 1) continue;
        covered++;
        sum[0] += px[i]; sum[1] += px[i + 1]; sum[2] += px[i + 2];
        if (px[i] <= 3 && px[i + 1] <= 3 && px[i + 2] <= 3) black++;
    }
    return { covered, black, mean: sum.map(x => Math.round(x / Math.max(1, covered))) };
}
/** Pixels that differ between two frames, and by how much at most. */
function diff(a, b) {
    let changed = 0, most = 0;
    for (let i = 0; i < a.length; i += 4) {
        const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
        if (d) { changed++; most = Math.max(most, d); }
    }
    return { changed, most };
}
/** The detector's frame: red pixels (a NaN or infinite normal) and green ones (a finite normal). */
function painted(px) {
    let red = 0, green = 0;
    for (let i = 0; i < px.length; i += 4) {
        if (px[i] === 255 && px[i + 1] === 0 && px[i + 2] === 0) red++;
        else if (px[i] === 0 && px[i + 1] === 255 && px[i + 2] === 0) green++;
    }
    return { red, green };
}

// ---------------------------------------------------------------------------------------------------------------------
// The box, the materials, the shaders
// ---------------------------------------------------------------------------------------------------------------------

const parsed = (primitive, node = {}) => GLBParser.parse(glb({ nodes: [{ mesh: 0, ...node }], meshes: [{ primitives: [primitive] }] })).meshes[0];
const { uvs: _drop, ...noUV } = box();
const MESHES = {
    'uv-area': parsed(box(undefined, undefined, { seam: true })),
    'uv-no-area': parsed(box()),     // v is 0.5 at every corner
    'uv-none': parsed(noUV),         // GLBParser fills (0, 0)
};

const tilted = texel(200, 128, 230);  // a normal map's texel, leaning towards +u
const red = texel(230, 20, 20);       // an albedo map's texel
const white = texel(255, 255, 255);   // an albedo map that multiplies by exactly 1
const pbrMat = (extra = {}) => () => new StandardPBRMaterial(engine, { baseColor: [0.9, 0.9, 0.9, 1], metallicMultiplier: 0, roughnessMultiplier: 0.5, ...extra });
const toonMat = (extra = {}) => () => new ToonMaterial(engine, { baseColor: [0.9, 0.9, 0.9, 1], ...extra });
const lambertMat = (extra = {}) => () => new LambertMaterial(engine, { baseColor: [0.9, 0.9, 0.9, 1], ...extra });

const PBR = buildPBRShader({ useSkinning: false });
const TOON = buildToonShader({ useSkinning: false });

/** The module with 1.3.6's tangent frame put back in its normal helper, and how many times it was. */
const FRAME = /let frameSign[\s\S]*?let TBN = mat3x3<f32>\(select\(frameT, T, frameOk\), select\(-cross\(N, frameT\), B, frameOk\), N\);/g;
function with136Helper(code) {
    return { code: code.replace(FRAME, 'let TBN = mat3x3<f32>(T, B, N);'), n: (code.match(FRAME) ?? []).length };
}

// The detector: the module's own `fs_main` replaced by one that calls the stock normal helper and paints red where any
// of N's components is NaN or infinite (its exponent's bits all set: a bitcast, which no compiler may fold away by
// assuming NaNs absent), green elsewhere. It names every binding the material's group carries, or the 'auto' layout
// would drop them and the group would not fit.
const BAD = /* wgsl */ `
fn badBits(x: f32) -> bool { return (bitcast<u32>(x) & 0x7f800000u) == 0x7f800000u; }
fn painted(N: vec3<f32>, keep: f32) -> vec4<f32> {
    let bad = badBits(N.x) || badBits(N.y) || badBits(N.z);
    return select(vec4<f32>(0.0, 1.0, 0.0, 1.0), vec4<f32>(1.0, 0.0, 0.0, 1.0), bad) + vec4<f32>(keep * 0.0);
}`;
const FS = {
    pbr: /* wgsl */ `
@fragment fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
    let keep = textureSample(texAlbedo, samp, in.uv).r + textureSample(texMRAO, samp, in.uv).r + material.metallic;
    return painted(getNormalFromMap(in.uv, in.worldPos, in.worldNormal), keep);
}`,
    toon: /* wgsl */ `
@fragment fn fs_main(in: VertexOut) -> @location(0) vec4<f32> {
    let keep = textureSample(texAlbedo, samp, in.uv).r;
    return painted(getToonNormal(in.uv, in.worldPos, in.worldNormal), keep);
}`,
};
const detect = (code, family) => code.slice(0, code.lastIndexOf('@fragment')) + BAD + FS[family];

// ---------------------------------------------------------------------------------------------------------------------
// PG1 (P5): no NaN normal
// ---------------------------------------------------------------------------------------------------------------------

const KINDS = {
    'pbr': ['pbr', PBR, pbrMat()],
    'pbr-normalmap': ['pbr', PBR, pbrMat({ normalMap: tilted })],
    'toon-normalmap': ['toon', TOON, toonMat({ normalMap: tilted })],
    'toon-albedo': ['toon', TOON, toonMat({ albedoMap: red })],
    'toon-both': ['toon', TOON, toonMat({ albedoMap: red, normalMap: tilted })],
};
log('\nPG1 (P5): pixels whose normal is NaN or infinite, of the box');
for (const [kind, [family, code, make]] of Object.entries(KINDS)) {
    for (const [uv, mesh] of Object.entries(MESHES)) {
        const { red: bad, green: good } = painted(await draw(`nan-${kind}-${uv}`, mesh, detect(code, family), make()));
        log(`  ${kind.padEnd(15)} ${uv.padEnd(11)} ${String(bad).padStart(6)} of ${String(bad + good).padStart(6)}`);
        check(`PG1 ${kind}, ${uv}: no NaN normal`, bad === 0 && good > 1000, `${bad} of ${bad + good}`);
    }
}
for (const [family, code, make] of [['pbr', PBR, pbrMat()], ['toon', TOON, toonMat({ normalMap: tilted })]]) {
    const old = with136Helper(code);
    const { red: bad, green: good } = painted(await draw(`nan-control-${family}`, MESHES['uv-no-area'], detect(old.code, family), make()));
    check(`PG1 control: ${family} with 1.3.6's helper (put back ${old.n} time) paints NaN on the box whose UVs have no area`,
        old.n === 1 && bad > 0, `${bad} of ${bad + good}`);
}

// ---------------------------------------------------------------------------------------------------------------------
// Tessel's light: a directional light and the environment's image-based light
// ---------------------------------------------------------------------------------------------------------------------

const lights = new LightSystem(engine, { technique: 'standard', capacity: { point: 0, directional: 1, spot: 0 } });
const lighting = lights.getShaderLayout();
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
const indirect = env.getShaderLayout();
lights.upload();
const lit = make => () => {
    const m = make();
    return { applyToBatch(batch) { m.applyToBatch(batch); env.applyToBatch(batch, lights); } };
};
const LIT = {
    pbr: buildPBRShader({ useSkinning: false, lighting, indirect }),
    lambert: buildLambertShader({ useSkinning: false, lighting, indirect }),
    toon: buildToonShader({ useSkinning: false, lighting, indirect }),
};

// ---------------------------------------------------------------------------------------------------------------------
// PG2 (P6): finite frames unchanged
// ---------------------------------------------------------------------------------------------------------------------

log("\nPG2 (P6): the frame against 1.3.6's helper, on the box whose UVs have area");
for (const [name, code, make] of [
    ['pbr', PBR, pbrMat()],
    ['pbr-normalmap', PBR, pbrMat({ normalMap: tilted })],
    ['toon-normalmap', TOON, toonMat({ normalMap: tilted })],
    ['pbr lit + IBL', LIT.pbr, lit(pbrMat())],
    ['pbr-normalmap lit + IBL', LIT.pbr, lit(pbrMat({ normalMap: tilted }))],
]) {
    const old = with136Helper(code);
    const tag = name.replace(/[^a-z0-9]+/gi, '-');
    const a = await draw(`p6-now-${tag}`, MESHES['uv-area'], code, make());
    const b = await draw(`p6-136-${tag}`, MESHES['uv-area'], old.code, make());
    const { changed, most } = diff(a, b);
    log(`  ${name.padEnd(24)} ${changed} pixels differ${changed ? `, by up to ${most} of 255` : ''}`);
    check(`PG2 ${name}: 1.3.6's frame to the byte`, old.n === 1 && changed === 0 && stats(a).covered > 1000,
        `put back ${old.n}; ${changed} px differ, by up to ${most}`);
}
{
    const old = with136Helper(PBR);
    const a = await draw('p6-now-control', MESHES['uv-no-area'], PBR, pbrMat()());
    const b = await draw('p6-136-control', MESHES['uv-no-area'], old.code, pbrMat()());
    const { changed, most } = diff(a, b);
    check("PG2 control: on the box whose UVs have no area, 1.3.6's helper draws another frame", changed > 0, `${changed} px differ, by up to ${most}`);
}

// ---------------------------------------------------------------------------------------------------------------------
// PG3 (P7): no black pixel in Tessel's light
// ---------------------------------------------------------------------------------------------------------------------

log("\nPG3 (P7): black pixels of the box in Tessel's light, each builder given `indirect` as it is");
for (const [name, code, make] of [
    ['pbr', LIT.pbr, lit(pbrMat())],
    ['pbr-normalmap', LIT.pbr, lit(pbrMat({ normalMap: tilted }))],
    // Lambert's and Toon's colours darker than PBR's: at 0.9 the frame is white (255, 255, 255) and says little.
    ['lambert', LIT.lambert, lit(lambertMat({ baseColor: [0.25, 0.25, 0.25, 1] }))],
    ['toon-normalmap', LIT.toon, lit(toonMat({ baseColor: [0.25, 0.25, 0.25, 1], normalMap: tilted }))],
]) {
    for (const [uv, mesh] of Object.entries(MESHES)) {
        const { covered, black, mean } = stats(await draw(`lit-${name}-${uv}`, mesh, code, make()));
        log(`  ${name.padEnd(15)} ${uv.padEnd(11)} ${String(black).padStart(6)} black of ${String(covered).padStart(6)}; mean ${mean.join(', ')}`);
        check(`PG3 ${name}, ${uv}: no black pixel`, black === 0 && covered > 1000, `${black} of ${covered}`);
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// PG4 (P8): 24 modules compile and their pipelines build
// ---------------------------------------------------------------------------------------------------------------------

const INDIRECT = { wgslStructs: buildIndirectStructsWGSL(2), wgslLogic: buildIndirectLogicWGSL() };
const AERIAL = buildHeightFogLayout(resolveAerialConfig({}));
const vertexBuffers = MESHES['uv-area'].getWebGPULayout();

/** Compile a module and build its pipeline ('auto' layout); the first error, or ''. */
async function build(code) {
    device.pushErrorScope('validation');
    const module = device.createShaderModule({ code });
    const messages = (await module.getCompilationInfo()).messages.filter(m => m.type === 'error');
    let failure = messages[0]?.message ?? '';
    if (!failure) {
        try {
            await device.createRenderPipelineAsync({
                layout: 'auto',
                vertex: { module, entryPoint: 'vs_main', buffers: vertexBuffers },
                fragment: { module, entryPoint: 'fs_main', targets: [{ format: 'rgba8unorm' }] },
                primitive: { topology: 'triangle-list' },
                depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
            });
        } catch (e) { failure = e.message; }
    }
    const scoped = await device.popErrorScope();
    return (failure || scoped?.message || '').split('\n')[0];
}

log('\nPG4 (P8): each builder with each subset of { lighting, indirect, aerial }');
for (const [b, builder] of [['buildPBRShader', buildPBRShader], ['buildLambertShader', buildLambertShader], ['buildToonShader', buildToonShader]]) {
    for (let mask = 0; mask < 8; mask++) {
        const config = {}, names = [];
        if (mask & 1) { config.lighting = lighting; names.push('lighting'); }
        if (mask & 2) { config.indirect = INDIRECT; names.push('indirect'); }
        if (mask & 4) { config.aerial = AERIAL; names.push('aerial'); }
        const failure = await build(builder({ useSkinning: false, ...config }));
        check(`PG4 ${b} with ${names.join(' + ') || 'none'}: compiles, and its pipeline builds`, failure === '', failure);
    }
}
{
    const code = buildPBRShader({ useSkinning: false, indirect: INDIRECT });
    const failure = await build(code.replace(INDIRECT.wgslLogic, ''));
    check("PG4 control: with `indirect` and without the layout's logic (1.3.6's module), it does not compile",
        code.includes(INDIRECT.wgslLogic) && failure !== '', failure);
}

// ---------------------------------------------------------------------------------------------------------------------
// PG5 (P1): a mirrored box
// ---------------------------------------------------------------------------------------------------------------------

// Lambert, so that the colour reads the normal alone (no uvs, no tangent frame): the box is its own mirror image, so a
// mirrored box whose front faces stay front draws the plain box's pixels exactly.
log('\nPG5 (P1): a mirrored box, back faces culled, against the plain box');
{
    const LAMBERT = buildLambertShader({ useSkinning: false });
    const cull = { cullMode: 'back' };
    const plain = await draw('mirror-plain', MESHES['uv-area'], LAMBERT, lambertMat()(), cull);
    for (const [name, nodes] of [
        ['scale (-1, 1, 1)', [{ mesh: 0, scale: [-1, 1, 1] }]],
        ["a parent's scale (1, 1, -1)", [{ children: [1], scale: [1, 1, -1] }, { mesh: 0 }]],
    ]) {
        const tag = name.replace(/[^a-z0-9]+/gi, '-');
        const mesh = GLBParser.parse(glb({ nodes, meshes: [{ primitives: [box(undefined, undefined, { seam: true })] }] })).meshes[0];
        const now = diff(plain, await draw(`mirror-${tag}`, mesh, LAMBERT, lambertMat()(), cull));
        check(`PG5 ${name}: the plain box's frame`, now.changed === 0 && stats(plain).covered > 1000, `${now.changed} px differ, by up to ${now.most}`);
        // 1.3.6's winding: the same vertices (P3), each triangle's last two corners back as the file had them.
        const old = { ...mesh, indices: mesh.indices.map((v, i, a) => (i % 3 === 1 ? a[i + 1] : i % 3 === 2 ? a[i - 1] : v)) };
        const then = diff(plain, await draw(`mirror-136-${tag}`, old, LAMBERT, lambertMat()(), cull));
        check(`PG5 control: ${name} with 1.3.6's winding draws another frame`, then.changed > 1000, `${then.changed} px differ`);
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// PG6 (§9.1): Toon's maps
// ---------------------------------------------------------------------------------------------------------------------

log('\nPG6 (§9.1): toon maps, on the box whose UVs have area');
{
    const plain = await draw('toon-plain', MESHES['uv-area'], TOON, toonMat()());
    const redMap = stats(await draw('toon-albedo-red', MESHES['uv-area'], TOON, toonMat({ albedoMap: red })()));
    log(`  albedo map (230, 20, 20): mean ${redMap.mean.join(', ')}; none: mean ${stats(plain).mean.join(', ')}`);
    check('PG6 a toon albedo map shows', redMap.mean[0] > 2 * redMap.mean[1] && redMap.mean[0] > 2 * redMap.mean[2], `mean ${redMap.mean.join(', ')}`);
    const whiteMap = diff(plain, await draw('toon-albedo-white', MESHES['uv-area'], TOON, toonMat({ albedoMap: white })()));
    check('PG6 a white toon albedo map draws the frame of none (no normal-map path)', whiteMap.changed === 0,
        `${whiteMap.changed} px differ, by up to ${whiteMap.most}`);
    const normal = diff(plain, await draw('toon-normalmap', MESHES['uv-area'], TOON, toonMat({ normalMap: tilted })()));
    log(`  normal map alone: ${normal.changed} pixels change, by up to ${normal.most} of 255`);
    check('PG6 a toon normal map alone changes the frame', normal.changed > 100, `${normal.changed} px`);
}

await finish('Props (item 29).');
