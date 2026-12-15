// Optional external-corpus regression: no model files or old implementation enter the repository.
// NG_GLB_COMPAT_DIR: directory searched recursively; NG_GLB_OLD_LOADER: previous ESM loaders build.
//
// Against 1.3.6 or earlier, item 29's changes are expected (docs/glb-props-design.md §5, §6), and each is checked
// against what the file holds, not taken on trust: `materials` and each mesh's `material` are new; a node whose
// determinant is negative has its triangles' last two corners swapped; a node that is not conformal has its normals by
// the inverse transpose, normalize(A⁻ᵀ n) of the file's own normal n (read by parsing the file with every node's
// transform taken out). Everything else is the previous build's to the byte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { GLBParser, MathUtils } from '../dist/loaders.js';

const directory = process.env.NG_GLB_COMPAT_DIR, oldLoader = process.env.NG_GLB_OLD_LOADER;

/** The file with every node's transform taken out: the parser then bakes nothing, and a mesh's normals are the file's. */
function untransformed(buffer) {
    const view = new DataView(buffer), jsonLength = view.getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength)));
    for (const node of json.nodes ?? []) { delete node.matrix; delete node.translation; delete node.rotation; delete node.scale; }
    const text = new TextEncoder().encode(JSON.stringify(json)), padded = Math.ceil(text.length / 4) * 4;
    const rest = new Uint8Array(buffer, 20 + jsonLength);
    const out = new Uint8Array(20 + padded + rest.length), v = new DataView(out.buffer);
    v.setUint32(0, 0x46546c67, true); v.setUint32(4, 2, true); v.setUint32(8, out.length, true);
    v.setUint32(12, padded, true); v.setUint32(16, 0x4e4f534a, true);
    out.fill(0x20, 20, 20 + padded); out.set(text, 20); out.set(rest, 20 + padded);
    return out.buffer;
}

/** A mesh node's world matrix, made as the parser makes it: each parent's times its own, from the scene's root. */
function worldOf(nodes, index) {
    const parent = [];
    nodes.forEach((node, i) => (node.children ?? []).forEach(child => { parent[child] = i; }));
    const chain = [];
    for (let i = index; i !== undefined; i = parent[i]) chain.unshift(i);
    let world = MathUtils.identity();
    for (const i of chain) {
        const n = nodes[i];
        const local = n.matrix ? new Float32Array(n.matrix) : n.translation || n.rotation || n.scale
            ? MathUtils.fromTRS(n.translation || [0, 0, 0], n.rotation || [0, 0, 0, 1], n.scale || [1, 1, 1]) : MathUtils.identity();
        world = MathUtils.multiply(world, local);
    }
    return world;
}

const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
const sameBytes = (a, b) => a.length === b.length && Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;
const swapped = indices => indices.map((v, i, a) => (i % 3 === 1 ? a[i + 1] : i % 3 === 2 ? a[i - 1] : v));

test('GLBParser preserves previous output across an external GLB corpus, but for item 29\'s changes', {
    skip: directory && oldLoader ? false : 'set NG_GLB_COMPAT_DIR and NG_GLB_OLD_LOADER to compare an external corpus',
}, async () => {
    const { GLBParser: Previous } = await import(pathToFileURL(oldLoader).href);
    const filesIn = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e =>
        e.isDirectory() ? filesIn(join(dir, e.name)) : e.name.endsWith('.glb') ? [join(dir, e.name)] : []);
    const files = filesIn(directory);
    assert.ok(files.length > 0, 'the compatibility corpus is not empty');
    const previousShape = data => ({ ...Object.fromEntries(Object.entries(data).filter(([k]) => k !== 'nodes' && k !== 'materials')),
        meshes: data.meshes?.map(mesh => ({
            ...Object.fromEntries(Object.entries(mesh).filter(([k]) => !['node', 'material', 'getWebGPULayout', 'vertices', 'indices'].includes(k))),
            // Function identities differ between builds; compare the descriptors they produce.
            ...(mesh.getWebGPULayout ? { layout: mesh.getWebGPULayout() } : {}),
        })) ?? data.meshes });
    let urls = 0;
    const original = URL.createObjectURL;
    // Embedded image URLs are opaque, fresh on every parse; normalize them by creation order.
    URL.createObjectURL = () => `blob:compat-${urls++}`;
    const count = { meshes: 0, mirrored: 0, inverse: 0, skinned: 0, files: { mirrored: new Set(), inverse: new Set() } };
    try {
        for (const file of files) {
            const bytes = readFileSync(file);
            const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
            urls = 0;
            const old = Previous.parse(buffer.slice(0));
            urls = 0;
            const current = GLBParser.parse(buffer.slice(0));
            urls = 0;
            const plain = Previous.parse(untransformed(buffer.slice(0)));
            assert.deepEqual(previousShape(current), previousShape(old), file);
            assert.deepEqual(current.materials?.length ?? 0, (JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, new DataView(buffer).getUint32(12, true)))).materials ?? []).length, `${file}: every material`);
            for (const [m, now] of (current.meshes ?? []).entries()) {
                const then = old.meshes[m], source = plain.meshes[m], where = `${file}, mesh ${m}`;
                assert.ok(current.nodes?.[now.node], `${where}: mesh node missing`);
                if (now.material !== undefined) assert.ok(current.materials[now.material], `${where}: its material is in materials`);
                count.meshes++;
                if (now.isSkinned) {
                    count.skinned++;
                    assert.ok(sameBytes(now.vertices, then.vertices) && sameBytes(now.indices, then.indices), `${where}: skinned, unchanged`);
                    continue;
                }
                const w = worldOf(current.nodes, now.node);
                const a = [w[0], w[1], w[2]], b = [w[4], w[5], w[6]], c = [w[8], w[9], w[10]];
                const det = dot(a, cross(b, c)), mean = (dot(a, a) + dot(b, b) + dot(c, c)) / 3;
                const flat = Math.abs(det) <= 1e-9 * mean * Math.sqrt(mean);
                for (let i = 0; i < now.vertices.length; i += 8) {
                    for (const k of [0, 1, 2, 6, 7]) assert.ok(Object.is(now.vertices[i + k], then.vertices[i + k]), `${where}: vertex ${i / 8}'s position and uv are the previous build's`);
                }
                const normals = v => v.filter((_, i) => i % 8 >= 3 && i % 8 < 6);
                if (!sameBytes(normals(now.vertices), normals(then.vertices))) {
                    assert.ok(!flat, `${where}: a flattened node keeps the previous build's normals`);
                    const bc = cross(b, c), ca = cross(c, a), ab = cross(a, b), sign = Math.sign(det);
                    for (let i = 0; i < now.vertices.length; i += 8) {
                        const n = [source.vertices[i + 3], source.vertices[i + 4], source.vertices[i + 5]];
                        const x = [0, 1, 2].map(k => bc[k] * n[0] + ca[k] * n[1] + ab[k] * n[2]), length = Math.hypot(...x);
                        const expected = x.map(v => (length ? (v * sign) / length : 0));
                        for (let k = 0; k < 3; k++) {
                            assert.ok(Math.abs(now.vertices[i + 3 + k] - expected[k]) <= 1e-6, `${where}: vertex ${i / 8}'s normal is not normalize(A⁻ᵀ n)`);
                        }
                    }
                    count.inverse++; count.files.inverse.add(file);
                }
                if (!flat) {
                    assert.ok(sameBytes(now.indices, det < 0 ? swapped(then.indices) : then.indices), `${where} (det ${det}): the indices are the previous build's${det < 0 ? ', swapped' : ''}`);
                    if (det < 0) { count.mirrored++; count.files.mirrored.add(file); }
                }
            }
        }
    } finally { URL.createObjectURL = original; }
    console.log(`GLBParser compatibility: ${files.length} GLBs, ${count.meshes} meshes (${count.skinned} skinned): unchanged but for node and ` +
        `material metadata, ${count.mirrored} meshes mirrored in ${count.files.mirrored.size} files (indices swapped), ` +
        `${count.inverse} meshes in ${count.files.inverse.size} files with normals by the inverse transpose`);
    for (const f of count.files.mirrored) console.log(`  mirrored: ${f}`);
    for (const f of count.files.inverse) console.log(`  inverse transpose: ${f}`);
});
