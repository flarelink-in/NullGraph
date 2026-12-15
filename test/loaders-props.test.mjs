// Item 29, G2 (docs/glb-props-design.md §10, PR1 and PR2), headless, on dist/:
//   PR1  a baked node (TS-13, §5): P1 each triangle's front agrees with its baked normals, for every invertible node;
//        P2 those normals are perpendicular to their faces; P3 a conformal node bakes to 1.3.6's bytes (a mirror: its
//        indices' second and third swapped, nothing else), a singular one too; P4 skinned primitives and
//        `MathUtils.transformNorm` as they were. The box under P0's eight nodes and 200 seeded random ones
//   PR2  a primitive's material (TS-9, §6): P10 the factors and glTF's defaults; P11 the index; P12 every field 1.3.6
//        returned is unchanged (against hashes of 1.3.6's output, as test/materials-props.test.mjs's P9)
//
//   npm run build:lib && node --test test/loaders-props.test.mjs
//   NG_PROPS_PRINT_REFERENCE=<a loaders build> node test/loaders-props.test.mjs     prints P12's hashes of that build

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { glb, box, quat } from './glb-fixtures/build.mjs';

const REFERENCE_BUILD = process.env.NG_PROPS_PRINT_REFERENCE;
const loaders = await import(REFERENCE_BUILD ? pathToFileURL(REFERENCE_BUILD).href : '../dist/loaders.js');
const { GLBParser, MathUtils } = loaders;

// ---------------------------------------------------------------------------------------------------------------
// P12's fixtures and digest (first, so that the reference can be printed from 1.3.6's build)
// ---------------------------------------------------------------------------------------------------------------

const B = box(undefined, undefined, { seam: true });
const skinnedBox = () => ({ ...box(), joints: Array(24 * 4).fill(0), weights: Array.from({ length: 24 * 4 }, (_, i) => (i % 4 ? 0 : 1)) });
const IDENTITY16 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const MATERIALS = [
    { name: 'painted', pbrMetallicRoughness: { baseColorFactor: [0.8, 0.1, 0.2, 0.5], metallicFactor: 0.3, roughnessFactor: 0.7 },
        emissiveFactor: [0.1, 0.2, 0.3], doubleSided: true, alphaMode: 'MASK', alphaCutoff: 0.25 },
    {},
    { pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicRoughnessTexture: { index: 1 } },
        normalTexture: { index: 1 }, occlusionTexture: { index: 0 }, emissiveTexture: { index: 1 }, alphaMode: 'BLEND' },
];
const FILES = {
    'materials and textures': () => glb({
        nodes: [{ mesh: 0 }],
        meshes: [{ primitives: [{ ...B, material: 0 }, { ...B, material: 1 }, { ...B }, { ...B, material: 2 }, { ...B, material: 0 }] }],
        extra: { materials: MATERIALS, images: [{ uri: PNG }, { uri: `${PNG}#2` }], textures: [{ source: 0 }, { source: 1 }] },
    }),
    'nested conformal nodes': () => glb({
        nodes: [
            { children: [1, 2], translation: [1, 2, 3], rotation: quat([1, 2, 3], 40), scale: [2, 2, 2] },
            { mesh: 0, rotation: quat([0, 1, 0], -75), translation: [0.5, 0, 0] },
            { mesh: 1, matrix: [0, 0, -3, 0, 0, 3, 0, 0, 3, 0, 0, 0, 4, 5, 6, 1] },
        ],
        meshes: [{ primitives: [{ ...B, material: 0 }] }, { primitives: [{ ...box([0, 0, 0], [1, 2, 3]), indexType: 'u32' }] }],
        extra: { materials: [MATERIALS[0]] },
    }),
    'skinned, animated': () => glb({
        nodes: [{ mesh: 0, skin: 0, scale: [-1, 1, 1] }, { name: 'bone', translation: [0, 1, 0] }],
        scene: [0, 1],
        meshes: [{ primitives: [{ ...skinnedBox(), material: 0 }] }],
        skins: [{ joints: [1], inverseBindMatrices: IDENTITY16 }],
        animations: [{ name: 'lift', samplers: [{ times: [0, 1], values: [0, 1, 0, 0, 2, 0] }], channels: [{ sampler: 0, node: 1, path: 'translation' }] }],
        extra: { materials: [{}] },
    }),
};

const sha = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 16);
/** The parse's output as text, its typed arrays hashed and its new fields (`materials`, `material`) left out. */
function digest(data) {
    const seen = value => {
        if (ArrayBuffer.isView(value)) return { [value.constructor.name]: sha(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)) };
        if (typeof value === 'function') return { layout: value() };
        if (Array.isArray(value)) return value.map(seen);
        if (value && typeof value === 'object') {
            return Object.fromEntries(Object.keys(value).filter(k => k !== 'materials' && k !== 'material').sort()
                .map(k => [k, value[k] === undefined ? '(undefined)' : seen(value[k])]));
        }
        return value;
    };
    return sha(JSON.stringify(seen(data)));
}
const digests = () => Object.fromEntries(Object.entries(FILES).map(([name, make]) => [name, digest(GLBParser.parse(make()))]));

if (REFERENCE_BUILD) {
    console.log(JSON.stringify(digests(), null, 4));
    process.exit(0);
}

// P12's reference: 1.3.6's loaders (its dist/loaders.js, npm's, read 2026-12-15 before any change).
const REFERENCE_1_3_6 = {
    'materials and textures': '4cb93087b8419f62',
    'nested conformal nodes': '675eed2d358241ec',
    'skinned, animated': 'c531910124b33cd8',
};

// ---------------------------------------------------------------------------------------------------------------
// PR1: a baked node
// ---------------------------------------------------------------------------------------------------------------

/** A seeded generator (mulberry32), so that the 200 nodes are the same on every run. */
function seeded(seed) {
    return () => {
        seed = (seed + 0x6D2B79F5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
const random = seeded(29);
const between = (a, b) => a + (b - a) * random();
const mul3 = (A, C) => A.map((row, i) => [0, 1, 2].map(j => row[0] * C[0][j] + row[1] * C[1][j] + row[2] * C[2][j]));
const diag = (a, b, c) => [[a, 0, 0], [0, b, 0], [0, 0, c]];
function rotation() {
    let q;
    do q = [between(-1, 1), between(-1, 1), between(-1, 1), between(-1, 1)]; while (Math.hypot(...q) < 0.1);
    const [x, y, z, w] = q.map(v => v / Math.hypot(...q));
    return [
        [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
        [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
        [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
    ];
}
const det3 = A => A[0][0] * (A[1][1] * A[2][2] - A[1][2] * A[2][1]) - A[0][1] * (A[1][0] * A[2][2] - A[1][2] * A[2][0])
    + A[0][2] * (A[1][0] * A[2][1] - A[1][1] * A[2][0]);
/** A node's matrix (glTF's, column-major) from a 3×3 A (rows) and a translation. */
const matrixOf = (A, t) => [A[0][0], A[1][0], A[2][0], 0, A[0][1], A[1][1], A[2][1], 0, A[0][2], A[1][2], A[2][2], 0, ...t, 1];

/** The node chains: P0's eight, then 200 drawn, 40 of each kind. `kind` says what 1.3.6's bytes P3 expects. */
const CASES = [
    { name: 'none', kind: 'conformal', nodes: [{ mesh: 0 }] },
    { name: 'scale (-1, 1, 1)', kind: 'conformal', nodes: [{ mesh: 0, scale: [-1, 1, 1] }] },
    { name: "a parent's scale (1, 1, -1)", kind: 'conformal', nodes: [{ children: [1], scale: [1, 1, -1] }, { mesh: 0 }] },
    { name: 'scale (-1, -1, 1)', kind: 'conformal', nodes: [{ mesh: 0, scale: [-1, -1, 1] }] },
    { name: 'a mirroring matrix', kind: 'conformal', nodes: [{ mesh: 0, matrix: [0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0.2, 0.3, 0.4, 1] }] },
    { name: 'uniform scale 2, turned 30°', kind: 'conformal', nodes: [{ mesh: 0, scale: [2, 2, 2], rotation: quat([0, 1, 0], 30) }] },
    { name: "a parent's scale (1, 4, 1), the child turned 45°", kind: 'uneven', nodes: [{ children: [1], scale: [1, 4, 1] }, { mesh: 0, rotation: quat([0, 0, 1], 45) }] },
    { name: "a parent's scale (1, 4, -1), the child turned 45°", kind: 'uneven', nodes: [{ children: [1], scale: [1, 4, -1] }, { mesh: 0, rotation: quat([0, 0, 1], 45) }] },
];
const translation = () => [between(-5, 5), between(-5, 5), between(-5, 5)];
for (let i = 0; i < 40; i++) {
    const s = between(0.2, 5);
    CASES.push({ name: `drawn ${i}: turned, scaled by ${s.toFixed(3)}`, kind: 'conformal', nodes: [{ mesh: 0, matrix: matrixOf(mul3(rotation(), diag(s, s, s)), translation()) }] });
    CASES.push({ name: `drawn ${i}: turned, mirrored, scaled by ${s.toFixed(3)}`, kind: 'conformal', nodes: [{ mesh: 0, matrix: matrixOf(mul3(rotation(), diag(s, s, -s)), translation()) }] });
    let a, b, c;
    do [a, b, c] = [between(0.25, 4), between(0.25, 4), between(0.25, 4)].map(v => (random() < 0.3 ? -v : v));
    while (Math.min(Math.abs(Math.abs(a) - Math.abs(b)), Math.abs(Math.abs(b) - Math.abs(c)), Math.abs(Math.abs(a) - Math.abs(c))) < 0.05);
    CASES.push({ name: `drawn ${i}: scaled (${[a, b, c].map(v => v.toFixed(2))}) between turns`, kind: 'uneven', nodes: [{ mesh: 0, matrix: matrixOf(mul3(mul3(rotation(), diag(a, b, c)), rotation()), translation()) }] });
    let A;
    do A = [0, 1, 2].map(() => [between(-2, 2), between(-2, 2), between(-2, 2)]); while (Math.abs(det3(A)) < 0.5);
    CASES.push({ name: `drawn ${i}: sheared, det ${det3(A).toFixed(2)}`, kind: 'uneven', nodes: [{ mesh: 0, matrix: matrixOf(A, translation()) }] });
    CASES.push({ name: `drawn ${i}: flattened`, kind: 'singular', nodes: [{ mesh: 0, matrix: matrixOf(mul3(rotation(), diag(between(0.25, 4), between(0.25, 4), 0)), translation()) }] });
}

/** The world matrix of the case's mesh node, as the parser makes it (its parent's times its own, from the root). */
function worldOf(nodes) {
    const local = n => (n.matrix ? new Float32Array(n.matrix) : n.translation || n.rotation || n.scale
        ? MathUtils.fromTRS(n.translation || [0, 0, 0], n.rotation || [0, 0, 0, 1], n.scale || [1, 1, 1]) : MathUtils.identity());
    let world = MathUtils.identity();
    for (let i = 0; ; i = nodes[i].children[0]) {
        world = MathUtils.multiply(world, local(nodes[i]));
        if (nodes[i].mesh !== undefined) return world;
    }
}
const parseCase = (nodes, primitive = B) => GLBParser.parse(glb({ nodes, meshes: [{ primitives: [primitive] }] })).meshes[0];
const SOURCE = parseCase([{ mesh: 0 }]);
/** 1.3.6's bake of the source under a matrix: transformPos and transformNorm, the formula P4 pins. */
function bake136(m) {
    const out = new Float32Array(SOURCE.vertices);
    for (let i = 0; i < out.length; i += 8) {
        const p = MathUtils.transformPos([out[i], out[i + 1], out[i + 2]], m), n = MathUtils.transformNorm([out[i + 3], out[i + 4], out[i + 5]], m);
        out.set(p, i); out.set(n, i + 3);
    }
    return out;
}
const swapped = indices => indices.map((v, i, a) => (i % 3 === 1 ? a[i + 1] : i % 3 === 2 ? a[i - 1] : v));
const sameBytes = (a, b) => a.length === b.length && Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;

/** Each triangle's front against its corners' normals: how many corners face the other way, and the worst lean. */
function faces(mesh) {
    const v = mesh.vertices, idx = mesh.indices;
    const at = (i, o) => [v[i * 8 + o], v[i * 8 + o + 1], v[i * 8 + o + 2]];
    let against = 0, lean = 0;
    for (let t = 0; t < mesh.indexCount; t += 3) {
        const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]].map(i => at(i, 0));
        const e1 = b.map((x, k) => x - a[k]), e2 = c.map((x, k) => x - a[k]);
        const w = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
        for (const i of [idx[t], idx[t + 1], idx[t + 2]]) {
            const n = at(i, 3);
            const cos = (w[0] * n[0] + w[1] * n[1] + w[2] * n[2]) / (Math.hypot(...w) * Math.hypot(...n));
            if (!(cos > 0)) against++;
            lean = Math.max(lean, Math.acos(Math.min(1, Math.abs(cos))) * 180 / Math.PI);
        }
    }
    return { against, lean };
}

test('PR1, P1 and P2: every triangle faces the way its baked normals do, and they are perpendicular to it', () => {
    let checked = 0;
    for (const c of CASES.filter(c => c.kind !== 'singular')) {
        const mesh = parseCase(c.nodes);
        const { against, lean } = faces(mesh);
        assert.equal(against, 0, `${c.name}: ${against} corners face against their triangle`);
        assert.ok(lean <= 0.01, `${c.name}: a normal leans ${lean.toFixed(4)}° off its face`);
        if (c.kind === 'uneven') {
            // normalize(A⁻ᵀ n): unit length, where 1.3.6's product was not (§2.1's N).
            for (let i = 3; i < mesh.vertices.length; i += 8) {
                const length = Math.hypot(mesh.vertices[i], mesh.vertices[i + 1], mesh.vertices[i + 2]);
                assert.ok(Math.abs(length - 1) < 1e-6, `${c.name}: a normal of length ${length}`);
            }
        }
        checked++;
    }
    assert.equal(checked, 8 + 160);
});

test('PR1, P3: a conformal node bakes to 1.3.6\'s bytes (a mirror swaps its indices, nothing else); so does a singular one', () => {
    for (const c of CASES) {
        const m = worldOf(c.nodes), mesh = parseCase(c.nodes);
        const d = m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]);
        const expected = bake136(m);
        if (c.kind === 'uneven') {
            // Positions and uvs are 1.3.6's; normals are not (P1, P2 check them); indices swap where the node mirrors.
            for (let i = 0; i < expected.length; i += 8) {
                for (const k of [0, 1, 2, 6, 7]) assert.ok(Object.is(mesh.vertices[i + k], expected[i + k]), `${c.name}: vertex ${i / 8}, float ${k}`);
            }
        } else {
            assert.ok(sameBytes(mesh.vertices, expected), `${c.name}: the vertices are 1.3.6's`);
        }
        const flip = c.kind !== 'singular' && d < 0;
        assert.ok(sameBytes(mesh.indices, flip ? swapped(SOURCE.indices) : SOURCE.indices), `${c.name} (det ${d.toFixed(3)}): the indices are 1.3.6's${flip ? ', swapped' : ''}`);
    }
});

test('PR1, P4: a skinned primitive is not baked, under any node; MathUtils.transformNorm is the 3×3 product, not normalized', () => {
    const plain = parseCase([{ mesh: 0, skin: 0 }, { name: 'bone' }], skinnedBox());
    for (const node of [{ scale: [-1, 1, 1] }, { scale: [1, 4, 1] }, { matrix: matrixOf(mul3(rotation(), diag(2, 3, -1)), [1, 2, 3]) }]) {
        const mesh = GLBParser.parse(glb({ nodes: [{ mesh: 0, skin: 0, ...node }, { name: 'bone' }], scene: [0, 1],
            meshes: [{ primitives: [skinnedBox()] }], skins: [{ joints: [1], inverseBindMatrices: IDENTITY16 }] })).meshes[0];
        assert.ok(mesh.isSkinned && sameBytes(mesh.vertices, plain.vertices) && sameBytes(mesh.indices, plain.indices), JSON.stringify(node));
    }
    const m = new Float32Array([2, 0.5, 0, 0, 0, 3, 1, 0, 0.25, 0, -4, 0, 7, 8, 9, 1]);
    assert.deepEqual(MathUtils.transformNorm([1, 2, 3], m), [2 * 1 + 0 * 2 + 0.25 * 3, 0.5 * 1 + 3 * 2 + 0 * 3, 0 * 1 + 1 * 2 + -4 * 3]);
});

// ---------------------------------------------------------------------------------------------------------------
// PR2: a primitive's material
// ---------------------------------------------------------------------------------------------------------------

const DEFAULTS = { baseColorFactor: [1, 1, 1, 1], metallicFactor: 1, roughnessFactor: 1, emissiveFactor: [0, 0, 0], doubleSided: false, alphaMode: 'OPAQUE', alphaCutoff: 0.5 };

test('PR2, P10: each material\'s factors as the file has them, glTF\'s defaults where it has none', () => {
    const data = GLBParser.parse(FILES['materials and textures']());
    assert.deepEqual(data.materials, [
        { name: 'painted', baseColorFactor: [0.8, 0.1, 0.2, 0.5], metallicFactor: 0.3, roughnessFactor: 0.7, emissiveFactor: [0.1, 0.2, 0.3],
            doubleSided: true, alphaMode: 'MASK', alphaCutoff: 0.25 },
        DEFAULTS,
        { ...DEFAULTS, alphaMode: 'BLEND' },
    ]);
    assert.deepEqual(GLBParser.parse(glb({ nodes: [{ mesh: 0 }], meshes: [{ primitives: [B] }] })).materials, [], 'a file of no material: none');
    assert.deepEqual(loaders.GLB_DEFAULT_MATERIAL, DEFAULTS, 'GLB_DEFAULT_MATERIAL is glTF\'s default material');
    assert.ok(Object.isFrozen(loaders.GLB_DEFAULT_MATERIAL) && Object.isFrozen(loaders.GLB_DEFAULT_MATERIAL.baseColorFactor)
        && Object.isFrozen(loaders.GLB_DEFAULT_MATERIAL.emissiveFactor), 'and frozen, its colours too');
});

test('PR2, P11: each primitive names its material by index; one without names none', () => {
    const data = GLBParser.parse(FILES['materials and textures']());
    assert.deepEqual(data.meshes.map(m => m.material), [0, 1, undefined, 2, 0]);
    assert.ok(!('material' in data.meshes[2]), 'a primitive without a material has no `material` key');
    assert.ok(data.materials[data.meshes[0].material] === data.materials[data.meshes[4].material], 'two primitives of one material share it');
});

test('PR2, P11: loadMerged keeps no material when it merges; a file of one mesh it returns as parse does', async () => {
    const saved = globalThis.fetch;
    try {
        for (const [name, make, merged] of [['five primitives', FILES['materials and textures'], true], ['one', FILES['skinned, animated'], false]]) {
            const bytes = make();
            globalThis.fetch = async () => ({ arrayBuffer: async () => bytes });
            const data = await GLBParser.loadMerged('memory.glb');
            if (merged) assert.ok(!('materials' in data) && !('material' in data.meshes[0]), `${name}: merged, no materials`);
            else assert.deepEqual([data.materials, data.meshes[0].material], [[DEFAULTS], 0], `${name}: as parse returns it`);
        }
    } finally {
        globalThis.fetch = saved;
    }
});

test('PR2, P12: every field 1.3.6 returned is unchanged', () => {
    assert.equal(Object.keys(REFERENCE_1_3_6).length, Object.keys(FILES).length, 'the reference holds every file');
    const now = digests();
    for (const [name, hash] of Object.entries(REFERENCE_1_3_6)) assert.equal(now[name], hash, name);
});

// ---------------------------------------------------------------------------------------------------------------
// The guide's example (docs/api/loaders.md, Materials)
// ---------------------------------------------------------------------------------------------------------------

test('PR2, the loaders guide\'s materials example type-checks, bundles and runs', async () => {
    const { readFileSync, mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
    const { execFileSync } = await import('node:child_process');
    const { join } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const { build } = await import('esbuild');
    const root = fileURLToPath(new URL('../', import.meta.url));
    const guide = readFileSync(join(root, 'docs/api/loaders.md'), 'utf8');
    const sources = [...guide.matchAll(/```ts\r?\n([\s\S]*?)```/g)].map(m => m[1]).filter(s => s.includes('export function pbrFactorsOf'));
    assert.equal(sources.length, 1, 'the guide holds the example once');
    const dir = mkdtempSync(join(root, 'test/.loaders-props-'));
    try {
        writeFileSync(join(dir, 'example.ts'), sources[0]);
        writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: {
            target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', strict: true,
            noEmit: true, skipLibCheck: true, types: ['@webgpu/types'], lib: ['ES2022', 'DOM', 'DOM.Iterable'],
        }, files: ['example.ts'] }));
        try {
            execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--project', join(dir, 'tsconfig.json')], { cwd: root, stdio: 'pipe' });
        } catch (error) { throw new Error(`The materials example does not type-check:\n${error.stdout}\n${error.stderr}`); }
        const output = await build({ stdin: { contents: sources[0], loader: 'ts', resolveDir: root },
            bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent' });
        const module = join(dir, 'example.mjs');
        writeFileSync(module, output.outputFiles[0].text);
        const { pbrFactorsOf } = await import(pathToFileURL(module).href);
        const data = GLBParser.parse(FILES['materials and textures']());
        assert.deepEqual(pbrFactorsOf(data, data.meshes[0]), { baseColor: [0.8, 0.1, 0.2, 0.5], metallicMultiplier: 0.3, roughnessMultiplier: 0.7 });
        assert.deepEqual(pbrFactorsOf(data, data.meshes[2]), { baseColor: [1, 1, 1, 1], metallicMultiplier: 1, roughnessMultiplier: 1 });
    } finally { rmSync(dir, { recursive: true, force: true }); }
});
