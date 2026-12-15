// P0 (docs/glb-props-design.md, Results): Tessel's TS-9, TS-13 and TS-14 found headless on 1.3.6's dist/, before any
// library change. TS-12, and TS-14 as the GPU's compiler sees it, are in p0-gpu.mjs.
//
//   node test/spikes/props/p0-faults.mjs
//
// A measurement, not a suite: it prints what it finds and exits 0 either way. The GLBs are written in memory
// (test/glb-fixtures/build.mjs): a box of 12 triangles, each face's normal its own, wound counter-clockwise outside.

import { GLBParser } from '../../../dist/loaders.js';
import { buildPBRShader, buildLambertShader, buildToonShader, buildMaterialFragment } from '../../../dist/materials.js';
import { buildIndirectStructsWGSL, buildIndirectLogicWGSL } from '../../../dist/environment.js';
import { glb, box, quat } from '../../glb-fixtures/build.mjs';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);

// ---------------------------------------------------------------------------------------------------------------
// TS-13: a baked triangle's front (its winding, counter-clockwise) against its corners' normals
// ---------------------------------------------------------------------------------------------------------------

/** Per triangle: is it inside out (its winding's front against its normals), and how far its normals lean off it. */
function faces(mesh) {
    const v = mesh.vertices, ix = mesh.indices, s = 8;
    const p = k => [v[k * s], v[k * s + 1], v[k * s + 2]];
    const n = k => [v[k * s + 3], v[k * s + 4], v[k * s + 5]];
    let inside = 0, lean = 0, minLen = Infinity, maxLen = 0;
    for (let t = 0; t < ix.length; t += 3) {
        const [a, b, c] = [ix[t], ix[t + 1], ix[t + 2]];
        const front = cross(sub(p(b), p(a)), sub(p(c), p(a)));
        let against = 0;
        for (const k of [a, b, c]) {
            const cos = dot(front, n(k)) / (len(front) * len(n(k)));
            if (cos < 0) against++;
            lean = Math.max(lean, Math.acos(Math.min(1, Math.abs(cos))) * 180 / Math.PI);
            minLen = Math.min(minLen, len(n(k))); maxLen = Math.max(maxLen, len(n(k)));
        }
        if (against === 3) inside++;
    }
    return { triangles: ix.length / 3, inside, lean, minLen, maxLen };
}

const det3 = m => m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
const CASES = [
    ['plain', [{ mesh: 0 }], 'none'],
    ['mirrored, scale (-1, 1, 1)', [{ mesh: 0, scale: [-1, 1, 1] }], '-1'],
    ['mirrored by its parent, (1, 1, -1)', [{ children: [1], scale: [1, 1, -1] }, { mesh: 0 }], '-1'],
    ['mirrored twice, (-1, -1, 1)', [{ mesh: 0, scale: [-1, -1, 1] }], '+1'],
    ['mirrored by a matrix', [{ mesh: 0, matrix: [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.5, 0, 0, 1] }], '-1'],
    ['uniform scale 2, turned 30°', [{ mesh: 0, rotation: quat([1, 1, 0], 30), scale: [2, 2, 2] }], '+8'],
    ['scale (1, 4, 1) over a child turned 45°', [{ children: [1], scale: [1, 4, 1] }, { mesh: 0, rotation: quat([0, 0, 1], 45) }], '+4'],
    ['scale (1, 4, -1) over a child turned 45°', [{ children: [1], scale: [1, 4, -1] }, { mesh: 0, rotation: quat([0, 0, 1], 45) }], '-4'],
];

console.log('TS-13: GLBParser.parse on 1.3.6, a box of 12 triangles under each node');
console.log('  case                                         det   inside out   normals lean off the face   normal length');
for (const [name, nodes, det] of CASES) {
    const data = GLBParser.parse(glb({ nodes, meshes: [{ primitives: [box()] }] }));
    const f = faces(data.meshes[0]);
    console.log(`  ${name.padEnd(44)} ${det.padStart(4)}   ${String(f.inside).padStart(3)} of ${f.triangles}    ` +
        `${f.lean.toFixed(2).padStart(8)}°                   ${f.minLen.toFixed(4)}–${f.maxLen.toFixed(4)}`);
}

// ---------------------------------------------------------------------------------------------------------------
// TS-9: what a primitive's RawGeometryData says of its material
// ---------------------------------------------------------------------------------------------------------------

const materials = GLBParser.parse(glb({
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ ...box(), material: 0 }, { ...box([1, 1, 1], [2, 2, 2]), material: 1 }, box([3, 3, 3], [4, 4, 4])] }],
    extra: { materials: [
        { name: 'red', pbrMetallicRoughness: { baseColorFactor: [0.8, 0.1, 0.1, 1], metallicFactor: 0, roughnessFactor: 0.4 }, emissiveFactor: [1, 0.5, 0] },
        { name: 'defaults' },
    ] },
}));
console.log('\nTS-9: three primitives, of materials 0 (red: factors set), 1 (glTF defaults) and none');
console.log(`  GLBData's keys: ${Object.keys(materials).join(', ')}`);
materials.meshes.forEach((m, i) => {
    const keys = Object.keys(m).filter(k => !['vertices', 'indices', 'getWebGPULayout'].includes(k));
    const said = keys.filter(k => !k.endsWith('Url') && /material|factor|color|colour|metal|rough|emissive/i.test(k));
    console.log(`  primitive ${i}: ${keys.join(', ')}  →  of its material: ${said.length ? said.join(', ') : 'nothing'}`);
});

// ---------------------------------------------------------------------------------------------------------------
// TS-14: the functions a builder's fragment calls with `indirect`, and those its module defines
// ---------------------------------------------------------------------------------------------------------------

const indirect = { wgslStructs: buildIndirectStructsWGSL(2), wgslLogic: buildIndirectLogicWGSL() };
const INDIRECT_FNS = ['fresnelSchlickRoughness', 'getIndirectDiffuse', 'getIndirectSpecular'];
const callsAndDefs = code => {
    const called = INDIRECT_FNS.filter(f => new RegExp(`(?<!fn\\s+)\\b${f}\\s*\\(`).test(code));
    return { called, missing: called.filter(f => !new RegExp(`fn\\s+${f}\\s*\\(`).test(code)) };
};
console.log("\nTS-14: each builder's module with `indirect` (the environment's layout, group 2), no `lighting`");
for (const [name, build] of [['buildPBRShader', buildPBRShader], ['buildLambertShader', buildLambertShader], ['buildToonShader', buildToonShader]]) {
    const without = build({ useSkinning: false }), withIt = build({ useSkinning: false, indirect });
    const { called, missing } = callsAndDefs(withIt);
    console.log(`  ${name.padEnd(19)} calls ${called.join(', ') || 'none'}; undefined: ${missing.join(', ') || 'none'}; ` +
        `the layout's WGSL written out: ${withIt.includes(indirect.wgslLogic) ? 'yes' : 'no'}; ` +
        `module ${without.length} → ${withIt.length} chars`);
}
for (const kind of ['pbr', 'lambert', 'toon']) {
    const { bindings, fragment } = buildMaterialFragment({ kind, indirect });
    const { called, missing } = callsAndDefs(`${bindings}\n${fragment}`);
    console.log(`  buildMaterialFragment('${kind}') calls ${called.join(', ')}; undefined: ${missing.join(', ') || 'none'} (the control)`);
}

// ---------------------------------------------------------------------------------------------------------------
// Seen beside TS-12: where each stock material's uniform members sit in WGSL (wgsl_reflect), against the floats its
// material class writes. Read here for the flags the fragments branch on.
// ---------------------------------------------------------------------------------------------------------------

const { WgslReflect } = await import('../../../node_modules/wgsl_reflect/wgsl_reflect.module.js');
const { MaterialBindings } = await import('../../../dist/materials.js');
console.log("\nThe stock materials' uniform structs as WGSL lays them out (offset in bytes, and the float index a writer must use)");
for (const kind of ['basic', 'lambert', 'emissive', 'matcap', 'toon', 'pbr']) {
    const reflect = new WgslReflect(MaterialBindings[kind](1));
    const u = reflect.uniforms.find(x => x.name === 'material');
    const members = u.type.members.map(m => `${m.name}@${m.offset}[${m.offset / 4}]`);
    console.log(`  ${kind.padEnd(8)} size ${u.type.size}: ${members.join(' ')}`);
}
console.log('  ToonMaterial writes (src/extras/materials/ToonMaterial.ts): hasAlbedoTexture at float 17 (byte 68), ' +
    'hasNormalTexture at float 18 (byte 72), 21 floats (84 B)');
