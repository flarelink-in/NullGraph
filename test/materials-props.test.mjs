// Item 29, G1 (docs/glb-props-design.md §10, PR3 and PR4), headless, on dist/:
//   PR3  the builders' layouts (TS-14): with every subset of { lighting, indirect, aerial } each module defines every
//        layout function its fragment calls (P8), and without `indirect` its text is 1.3.6's but for the normal
//        helpers of §7 and WGSL's comments (P9, against hashes of 1.3.6's output; §9.1 corrects the toon struct's);
//   PR4  every stock material's uniform, as its class writes it, against where WGSL reads each member (wgsl_reflect),
//        in its constructor and after its update method (§9: Toon's flags; PBR's mapFormat).
//
//   npm run build:lib && node --test test/materials-props.test.mjs
//   NG_PROPS_PRINT_REFERENCE=1 node test/materials-props.test.mjs     prints P9's hashes of the dist/ it reads (run on 1.3.6)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { WgslReflect } from '../node_modules/wgsl_reflect/wgsl_reflect.module.js';
import {
    buildPBRShader, buildLambertShader, buildToonShader, MaterialBindings, PBR_MATH_WGSL, PBRShaderCode,
    BasicMaterial, LambertMaterial, EmissiveMaterial, MatcapMaterial, ToonMaterial, StandardPBRMaterial,
} from '../dist/materials.js';
import { LightSystem } from '../dist/lights.js';
import { buildIndirectStructsWGSL, buildIndirectLogicWGSL, buildHeightFogLayout, resolveAerialConfig } from '../dist/environment.js';

globalThis.GPUBufferUsage ??= { MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32, UNIFORM: 64, STORAGE: 128, INDIRECT: 256 };

/** A stand-in engine whose queue keeps the last bytes written to each buffer. */
function recorder() {
    const device = {
        limits: { maxStorageBufferBindingSize: 1 << 27, maxBufferSize: 1 << 28 },
        createBuffer(o) { return { ...o, bytes: new Uint8Array(o.size), destroy() {} }; },
        createTexture(o) { return { ...o, createView: () => ({}), destroy() {} }; },
        createSampler: () => ({}),
        queue: {
            writeBuffer(buffer, offset, data, dataOffset = 0, size) {
                const src = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
                const bytes = src.subarray(dataOffset, size === undefined ? undefined : dataOffset + size);
                if (offset + bytes.length > buffer.size) throw new Error(`writeBuffer past the end: ${offset + bytes.length} > ${buffer.size}`);
                buffer.bytes.set(bytes, offset);
            },
            writeTexture() {}, submit() {},
        },
    };
    return { device, textureManager: { fallbackWhite: { white: true }, fallbackNormal: { normal: true }, defaultSampler: {} } };
}

const LIGHTING = new LightSystem(recorder(), { technique: 'standard', capacity: { point: 1, directional: 1, spot: 1 } }).getShaderLayout();
const INDIRECT = { wgslStructs: buildIndirectStructsWGSL(2), wgslLogic: buildIndirectLogicWGSL() };
const AERIAL = buildHeightFogLayout(resolveAerialConfig({}));
const BUILDERS = { buildPBRShader, buildLambertShader, buildToonShader };
const LAYOUT_FNS = ['getVisibleLightCount', 'getIncidentLight', 'fresnelSchlickRoughness', 'getIndirectDiffuse', 'getIndirectSpecular', 'applyAerialAt'];

/** Every subset of the three layouts, named. */
const SUBSETS = [];
for (let mask = 0; mask < 8; mask++) {
    const config = {}, names = [];
    if (mask & 1) { config.lighting = LIGHTING; names.push('lighting'); }
    if (mask & 2) { config.indirect = INDIRECT; names.push('indirect'); }
    if (mask & 4) { config.aerial = AERIAL; names.push('aerial'); }
    SUBSETS.push({ name: names.join(' + ') || 'none', config });
}

/** The module with one function's whole text replaced by its name (braces matched). */
function cutFunction(code, name) {
    const at = code.indexOf(`fn ${name}(`);
    if (at < 0) return code;
    let i = code.indexOf('{', at), depth = 0;
    for (; i < code.length; i++) {
        if (code[i] === '{') depth++;
        else if (code[i] === '}' && --depth === 0) break;
    }
    return `${code.slice(0, at)}/* ${name} */${code.slice(i + 1)}`;
}
/** WGSL's comments removed (WGSL has no strings, so `//` always starts one): they compile to nothing. */
const withoutComments = code => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const withoutNormalHelpers = code => withoutComments(cutFunction(cutFunction(code, 'getNormalFromMap'), 'getToonNormal'));
const sha = text => createHash('sha256').update(text).digest('hex').slice(0, 16);

/** P9's subjects: each builder, skinned or not, with each subset that has no `indirect`. */
function p9Hashes() {
    const out = {};
    for (const [b, build] of Object.entries(BUILDERS)) {
        for (const skin of [false, true]) {
            for (const { name, config } of SUBSETS.filter(s => !s.config.indirect)) {
                out[`${b} ${skin ? 'skinned' : 'static'} ${name}`] = sha(withoutNormalHelpers(build({ useSkinning: skin, ...config })));
            }
        }
    }
    return out;
}

if (process.env.NG_PROPS_PRINT_REFERENCE) {
    console.log(JSON.stringify(p9Hashes(), null, 4));
    process.exit(0);
}

// P9's reference: 1.3.6's builders (its dist/, read 2026-12-15 before any change), the normal helpers cut out and
// WGSL's comments removed.
const REFERENCE_1_3_6 = {
    'buildPBRShader static none': 'cb2c4fed43508074',
    'buildPBRShader static lighting': '53eda82830693c64',
    'buildPBRShader static aerial': '06e098fe351e3b9a',
    'buildPBRShader static lighting + aerial': 'c73f998dae102b13',
    'buildPBRShader skinned none': '7cb6f939fca5d18d',
    'buildPBRShader skinned lighting': 'ed9f682976f9740c',
    'buildPBRShader skinned aerial': 'b230793f1240f114',
    'buildPBRShader skinned lighting + aerial': 'f972a8f18e093574',
    'buildLambertShader static none': 'de66773e9ccef41c',
    'buildLambertShader static lighting': 'a60cb5fd28b73c9c',
    'buildLambertShader static aerial': 'e586cda909f85ce8',
    'buildLambertShader static lighting + aerial': 'c699d02232fb0e8c',
    'buildLambertShader skinned none': '3244125f05fcae87',
    'buildLambertShader skinned lighting': '9b3e9ef2603344f5',
    'buildLambertShader skinned aerial': '1e2bf93b54cd66be',
    'buildLambertShader skinned lighting + aerial': '2c1b60bda74cb2d3',
    'buildToonShader static none': '01049157bd590dbc',
    'buildToonShader static lighting': '1b9593709196bb20',
    'buildToonShader static aerial': '154bf9b7bacf850f',
    'buildToonShader static lighting + aerial': '62483f059c49d8fb',
    'buildToonShader skinned none': 'c009f6253e12d14d',
    'buildToonShader skinned lighting': '105f5080a5150f1b',
    'buildToonShader skinned aerial': '0f7ad26f1fe3617e',
    'buildToonShader skinned lighting + aerial': 'd725c9fa2d0bf7cc',
};

test('PR3, P8: every builder, with every subset of the layouts, defines every layout function its fragment calls', () => {
    for (const [b, build] of Object.entries(BUILDERS)) {
        for (const { name, config } of SUBSETS) {
            const code = build({ useSkinning: false, ...config });
            for (const fn of LAYOUT_FNS) {
                const called = new RegExp(`(?<!fn\\s+)\\b${fn}\\s*\\(`).test(code);
                const defined = (code.match(new RegExp(`\\bfn\\s+${fn}\\s*\\(`, 'g')) ?? []).length;
                if (called) assert.equal(defined, 1, `${b} with ${name}: ${fn} is called and defined ${defined} times`);
            }
            if (config.indirect) {
                assert.equal(code.split(INDIRECT.wgslLogic).length - 1, 1, `${b} with ${name}: the indirect layout's logic once`);
                assert.equal(code.split(INDIRECT.wgslStructs).length - 1, 1, `${b} with ${name}: the indirect layout's structs once`);
            }
            assert.doesNotThrow(() => new WgslReflect(code), `${b} with ${name}: parses`);
        }
    }
});

test('PR3, P8: the layouts in buildMaterialFragment\'s order: lighting, indirect, aerial', () => {
    for (const [b, build] of Object.entries(BUILDERS)) {
        const code = build({ useSkinning: false, lighting: LIGHTING, indirect: INDIRECT, aerial: AERIAL });
        const at = [LIGHTING.wgslLogic, INDIRECT.wgslStructs, INDIRECT.wgslLogic, AERIAL.wgslLogic].map(t => code.indexOf(t));
        assert.ok(at.every((x, i) => x >= 0 && (i === 0 || x > at[i - 1])), `${b}: ${at.join(' < ')}`);
    }
});

test('PR3, P9: without `indirect`, each builder\'s module is 1.3.6\'s but for the normal helpers', () => {
    const now = p9Hashes();
    assert.equal(Object.keys(REFERENCE_1_3_6).length, 24, 'the reference holds 24 modules');
    for (const [key, hash] of Object.entries(REFERENCE_1_3_6)) assert.equal(now[key], hash, key);
});

// ---------------------------------------------------------------------------------------------------------------
// PR4: the uniforms
// ---------------------------------------------------------------------------------------------------------------

/** WGSL's offset of each member of the `material` uniform of a kind. */
function layoutOf(kind) {
    const u = new WgslReflect(MaterialBindings[kind](1)).uniforms.find(x => x.name === 'material');
    return { size: u.type.size, at: Object.fromEntries(u.type.members.map(m => [m.name, m.offset])) };
}

/** The floats a material wrote to its uniform buffer, read at WGSL's offsets. */
function readAs(kind, buffer, members) {
    const { size, at } = layoutOf(kind);
    assert.ok(buffer.size >= size, `${kind}: the buffer (${buffer.size} B) holds the struct (${size} B)`);
    const f = new Float32Array(buffer.bytes.buffer, 0, buffer.size / 4);
    return Object.fromEntries(Object.entries(members).map(([name, length]) => {
        assert.ok(name in at, `${kind}: WGSL has a member ${name}`);
        const i = at[name] / 4;
        return [name, length === 1 ? f[i] : Array.from(f.subarray(i, i + length))];
    }));
}
const near = (a, b) => (Array.isArray(a) ? a.every((x, i) => Math.abs(x - b[i]) < 1e-6) : Math.abs(a - b) < 1e-6);
const expectAll = (kind, got, want) => {
    for (const [k, v] of Object.entries(want)) assert.ok(near(got[k], v), `${kind}.${k}: WGSL reads ${got[k]}, the material set ${v}`);
};
const view = {};

test('PR4: Basic, Lambert, Emissive and Matcap write where WGSL reads', () => {
    let m = new BasicMaterial(recorder(), { albedoMap: view, baseColor: [0.1, 0.2, 0.3, 0.4], uvTiling: [2, 3] });
    expectAll('basic', readAs('basic', m.uniformBuffer, { baseColor: 4, uvTiling: 2, hasAlbedoTexture: 1 }),
        { baseColor: [0.1, 0.2, 0.3, 0.4], uvTiling: [2, 3], hasAlbedoTexture: 1 });
    m = new LambertMaterial(recorder(), { albedoMap: view, baseColor: [0.1, 0.2, 0.3, 0.4], ambient: 0.25 });
    expectAll('lambert', readAs('lambert', m.uniformBuffer, { baseColor: 4, ambient: 1, hasAlbedoTexture: 1 }),
        { baseColor: [0.1, 0.2, 0.3, 0.4], ambient: 0.25, hasAlbedoTexture: 1 });
    m = new EmissiveMaterial(recorder(), { albedoMap: view, emissiveMap: view, baseColor: [0.1, 0.2, 0.3, 0.4],
        emissiveColor: [0.5, 0.6, 0.7], emissiveIntensity: 3, pulseSpeed: 2, pulseAmount: 0.5 });
    expectAll('emissive', readAs('emissive', m.uniformBuffer, { baseColor: 4, emissiveColor: 3, emissiveIntensity: 1,
        pulseSpeed: 1, pulseAmount: 1, hasAlbedoTexture: 1, hasEmissiveMap: 1 }),
    { baseColor: [0.1, 0.2, 0.3, 0.4], emissiveColor: [0.5, 0.6, 0.7], emissiveIntensity: 3, pulseSpeed: 2, pulseAmount: 0.5,
        hasAlbedoTexture: 1, hasEmissiveMap: 1 });
    m = new MatcapMaterial(recorder(), { matcapMap: view, albedoMap: view, baseColor: [0.1, 0.2, 0.3, 0.4] });
    expectAll('matcap', readAs('matcap', m.uniformBuffer, { baseColor: 4, hasAlbedoTexture: 1 }),
        { baseColor: [0.1, 0.2, 0.3, 0.4], hasAlbedoTexture: 1 });
});

const TOON_MEMBERS = { baseColor: 4, rampSteps: 1, rimLightPower: 1, specularThreshold: 1, rimLightColor: 3, hasAlbedoTexture: 1, hasNormalTexture: 1 };

test('PR4, §9.1: ToonMaterial writes its flags where WGSL reads them, for each pair of maps', () => {
    for (const [albedoMap, normalMap] of [[undefined, undefined], [view, undefined], [undefined, view], [view, view]]) {
        const m = new ToonMaterial(recorder(), { albedoMap, normalMap, baseColor: [0.1, 0.2, 0.3, 0.4], rampSteps: 4,
            rimLightColor: [0.5, 0.6, 0.7], rimLightPower: 3, specularThreshold: 0.25 });
        expectAll(`toon (albedo ${!!albedoMap}, normal ${!!normalMap})`, readAs('toon', m.uniformBuffer, TOON_MEMBERS), {
            baseColor: [0.1, 0.2, 0.3, 0.4], rampSteps: 4, rimLightPower: 3, specularThreshold: 0.25, rimLightColor: [0.5, 0.6, 0.7],
            hasAlbedoTexture: albedoMap ? 1 : 0, hasNormalTexture: normalMap ? 1 : 0,
        });
    }
});

test('PR4, §9.1: ToonMaterial.updateUniforms keeps the flags, and the base colour when none is given', () => {
    const m = new ToonMaterial(recorder(), { albedoMap: view, baseColor: [0.1, 0.2, 0.3, 0.4] });
    m.updateUniforms({ rampSteps: 5, rimLightPower: 1.5 });
    expectAll('toon after updateUniforms', readAs('toon', m.uniformBuffer, TOON_MEMBERS),
        { baseColor: [0.1, 0.2, 0.3, 0.4], rampSteps: 5, rimLightPower: 1.5, hasAlbedoTexture: 1, hasNormalTexture: 0 });
    m.updateUniforms({ baseColor: [0.9, 0.8, 0.7, 1] });
    expectAll('toon after a new base colour', readAs('toon', m.uniformBuffer, TOON_MEMBERS),
        { baseColor: [0.9, 0.8, 0.7, 1], rampSteps: 5, hasAlbedoTexture: 1, hasNormalTexture: 0 });
});

test('PR4, §9.2: StandardPBRMaterial writes where WGSL reads, and updateUniforms keeps mapFormat', () => {
    for (const packedMapFormat of ['ARM', 'MRAO']) {
        const m = new StandardPBRMaterial(recorder(), { baseColor: [0.1, 0.2, 0.3, 0.4], metallicMultiplier: 0.25,
            roughnessMultiplier: 0.75, packedMapFormat });
        const flag = packedMapFormat === 'MRAO' ? 1 : 0;
        const members = { baseColor: 4, metallic: 1, roughness: 1, mapFormat: 1 };
        expectAll(`pbr ${packedMapFormat}`, readAs('pbr', m.uniformBuffer, members),
            { baseColor: [0.1, 0.2, 0.3, 0.4], metallic: 0.25, roughness: 0.75, mapFormat: flag });
        m.updateUniforms([0.5, 0.5, 0.5, 1], 0.5, 0.5);
        expectAll(`pbr ${packedMapFormat} after updateUniforms`, readAs('pbr', m.uniformBuffer, members),
            { baseColor: [0.5, 0.5, 0.5, 1], metallic: 0.5, roughness: 0.5, mapFormat: flag });
    }
});

// ---------------------------------------------------------------------------------------------------------------
// §7: the third copy
// ---------------------------------------------------------------------------------------------------------------

/** A WGSL function's text, braces matched, its comments removed and its whitespace collapsed. */
function fnText(code, name) {
    const at = code.indexOf(`fn ${name}(`);
    assert.ok(at >= 0, `fn ${name} is in the module`);
    let i = code.indexOf('{', at), depth = 0;
    for (; i < code.length; i++) {
        if (code[i] === '{') depth++;
        else if (code[i] === '}' && --depth === 0) break;
    }
    return withoutComments(code.slice(at, i + 1)).replace(/\s+/g, ' ');
}

test('PR3, §7: PBRShaderCode\'s normal helper is the stock one, with the frame from N', () => {
    const stock = fnText(PBR_MATH_WGSL, 'getNormalFromMap');
    assert.ok(stock.includes('frameOk'), 'the stock helper has the frame from N');
    assert.equal(fnText(PBRShaderCode, 'getNormalFromMap'), stock);
});
