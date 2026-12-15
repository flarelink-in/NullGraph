// Item 29's mutants (docs/glb-props-design.md §10): each edits the built library one rule at a time, as
// test/draw-loop-mutants.mjs does, and must turn the checks it names red. Other checks may fail too; the named ones
// must. A baseline runs first with no edit, and every named check must pass there, so a red suite cannot pass for a
// killed mutant. The file is restored after each mutant, whatever happens.
//
//   npm run build:lib
//   NG_DAWN_FLAGS=adapter=AMD node test/props-mutants.mjs          (then adapter=NVIDIA)
//
// A check is named by the start of its name: headless ones (PR…) are test/materials-props.test.mjs's and
// test/loaders-props.test.mjs's tests; GPU ones (PG…) are test/props-gpu/run.js's checks, run under Node/Dawn
// (test/gpu/run-harness.mjs) on the adapter NG_DAWN_FLAGS names. Exits non-zero if a mutant survives, a target text
// is not found once, or the baseline is not green (design-principles §13.2).
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const MATERIALS = join(root, 'dist', 'materials.js');
const LOADERS = join(root, 'dist', 'loaders.js');

const MUTANTS = [
    // §7: the stock normal (TS-12).
    { id: 'N1', why: 'the frame from N removed: T and B as 1.3.6 had them', file: MATERIALS, fails: ['PG1', 'PG3'], edits: [
        ['select(frameT, T, frameOk), select(-cross(N, frameT), B, frameOk)', 'T, B'],
    ] },
    { id: 'N2', why: 'the test inverted: the frame from N where the UVs\' frame is finite', file: MATERIALS, fails: ['PG1', 'PG2'], edits: [
        ['let frameOk = all(', 'let frameOk = !all('],
    ] },
    { id: 'N3', why: 'PBRShaderCode\'s copy of the helper left as 1.3.6 had it', file: MATERIALS, fails: ["PR3, §7: PBRShaderCode's normal helper"], edits: [
        ['let B = -normalize(cross(N, T)); // Gram-Schmidt process\n        ${TANGENT_FRAME_WGSL}',
            'let B = -normalize(cross(N, T)); // Gram-Schmidt process\n        let TBN = mat3x3<f32>(T, B, N);'],
    ] },
    // §8: the builders' layouts (TS-14).
    { id: 'I1', why: 'no builder writes the indirect layout', file: MATERIALS, fails: ['PR3, P8: every builder', 'PG4'], edits: [
        ['return config.indirect ?', 'return false ?'],
    ] },
    { id: 'I2', why: 'Lambert\'s builder alone does not write it', file: MATERIALS, fails: ['PR3, P8: every builder', 'PG4'], edits: [
        ['${config.useSkinning ? CommonChunks.SkinningBindings : ""}\n\n        ${config.lighting ? config.lighting.wgslStructs : ""}\n        ${config.lighting ? config.lighting.wgslLogic : ""}${indirectWGSL(config)}',
            '${config.useSkinning ? CommonChunks.SkinningBindings : ""}\n\n        ${config.lighting ? config.lighting.wgslStructs : ""}\n        ${config.lighting ? config.lighting.wgslLogic : ""}'],
    ] },
    { id: 'I3', why: 'PBR\'s builder writes it after the aerial layout', file: MATERIALS, fails: ["PR3, P8: the layouts in buildMaterialFragment's order"], edits: [
        ['${PBRChunks.PBRMath}\n\n        ${config.lighting ? config.lighting.wgslStructs : ""}\n        ${config.lighting ? config.lighting.wgslLogic : ""}${indirectWGSL(config)}\n\n        ${config.aerial ? config.aerial.wgslStructs : ""}\n        ${config.aerial ? config.aerial.wgslLogic : ""}',
            '${PBRChunks.PBRMath}\n\n        ${config.lighting ? config.lighting.wgslStructs : ""}\n        ${config.lighting ? config.lighting.wgslLogic : ""}\n\n        ${config.aerial ? config.aerial.wgslStructs : ""}\n        ${config.aerial ? config.aerial.wgslLogic : ""}${indirectWGSL(config)}'],
    ] },
    // §9: found beside them.
    { id: 'T1', why: 'Toon\'s flags back at bytes 68 and 72', file: MATERIALS, fails: ['PR4, §9.1: ToonMaterial writes', 'PG6'], edits: [
        ['// offset 60: outlineEnabled (unused)', '// offset 60: outlineEnabled (unused)\n      0,'],
    ] },
    { id: 'T2', why: 'Toon\'s updateUniforms writing white when no base colour is given', file: MATERIALS, fails: ['PR4, §9.1: ToonMaterial.updateUniforms'], edits: [
        ['if (params.baseColor) this.baseColor = params.baseColor;\n    if (params.rampSteps !== void 0)',
            'this.baseColor = params.baseColor || [1, 1, 1, 1];\n    if (params.rampSteps !== void 0)'],
    ] },
    { id: 'U1', why: 'PBR\'s updateUniforms resetting mapFormat', file: MATERIALS, fails: ['PR4, §9.2'], edits: [
        ['this.formatFlag,\n      0\n    ]);', '0,\n      0\n    ]);'],
    ] },
    // §5: a baked node (TS-13).
    { id: 'W1', why: 'the winding not swapped where the node mirrors', file: LOADERS, fails: ['PR1, P1 and P2', 'PR1, P3', 'PG5'], edits: [
        ['if (det < 0 && !singular) {', 'if (false) {'],
    ] },
    { id: 'W2', why: 'the winding swapped where the node does not mirror too', file: LOADERS, fails: ['PR1, P1 and P2', 'PR1, P3', 'PG5'], edits: [
        ['if (det < 0 && !singular) {', 'if (!singular) {'],
    ] },
    { id: 'W3', why: 'a flattened node\'s normals by the inverse transpose', file: LOADERS, fails: ['PR1, P3'], edits: [
        ['const byInverse = !conformal && !singular,', 'const byInverse = !conformal,'],
    ] },
    { id: 'W4', why: 'the inverse transpose not normalized', file: LOADERS, fails: ['PR1, P1 and P2'], edits: [
        ['const scale = sign / (Math.sqrt(dot(n, n)) || 1);', 'const scale = sign;'],
    ] },
    { id: 'W5', why: 'the inverse transpose\'s sign dropped (a mirror\'s normals inward)', file: LOADERS, fails: ['PR1, P1 and P2'], edits: [
        ['const scale = sign / (Math.sqrt(dot(n, n)) || 1);', 'const scale = 1 / (Math.sqrt(dot(n, n)) || 1);'],
    ] },
    { id: 'W6', why: 'the conformal test inverted', file: LOADERS, fails: ['PR1, P1 and P2', 'PR1, P3'], edits: [
        ['const byInverse = !conformal && !singular,', 'const byInverse = conformal && !singular,'],
    ] },
    // §6: a primitive's material (TS-9).
    { id: 'M1', why: 'the materials not read', file: LOADERS, fails: ['PR2, P10', 'PR2, P11: each primitive'], edits: [
        ['materials: (gltf.materials ?? []).map(readMaterial),', ''],
    ] },
    { id: 'M2', why: 'a primitive\'s index not kept', file: LOADERS, fails: ['PR2, P11: each primitive'], edits: [
        ['if (primitive.material !== void 0) geom.material = primitive.material;', ''],
    ] },
    { id: 'M3', why: 'a default not glTF\'s (metallic 0)', file: LOADERS, fails: ['PR2, P10'], edits: [
        ['metallicFactor: pbr.metallicFactor ?? 1,', 'metallicFactor: pbr.metallicFactor ?? 0,'],
    ] },
];

const HEADLESS = ['test/materials-props.test.mjs', 'test/loaders-props.test.mjs'];
const scratch = mkdtempSync(join(tmpdir(), 'ng-props-mutants-'));

/** The named checks that failed: a name counts as passed only if a check of that start ran and every one passed. */
function failedChecks(names) {
    const results = [];
    let broke = '';
    if (names.some(n => n.startsWith('PR'))) {
        for (const file of HEADLESS) {
            const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', file], { encoding: 'utf8', cwd: root });
            const before = results.length;
            for (const m of r.stdout.matchAll(/^(not )?ok \d+ - (.+)$/gm)) results.push({ name: m[2], pass: !m[1] });
            if (results.length === before) broke = `(${file} did not run)`;
        }
    }
    if (names.some(n => n.startsWith('PG'))) {
        const report = join(scratch, 'props.json');
        rmSync(report, { force: true });
        spawnSync(process.execPath, ['test/gpu/run-harness.mjs', 'test/props-gpu/run.js', '__PROPS_RESULTS__', '--json', report],
            { encoding: 'utf8', cwd: root });
        try {
            const r = JSON.parse(readFileSync(report, 'utf8'));
            for (const c of r.results ?? []) results.push({ name: c.name, pass: c.pass });
            if (r.fatal || (r.gpuErrors ?? []).length) broke = '(the GPU suite stopped or raised WebGPU errors)';
        } catch { broke = '(no GPU report)'; }
    }
    const failed = names.filter(n => {
        const mine = results.filter(c => c.name.startsWith(n));
        return !mine.length || mine.some(c => !c.pass);
    });
    return { failed, ran: results.length, broke };
}

const rows = [];
let bad = 0;
const allNames = [...new Set(MUTANTS.flatMap(m => m.fails))];
{
    const { failed, ran, broke } = failedChecks(allNames);
    const green = ran && !failed.length && !broke;
    rows.push(`| — | none (baseline) | every name below | ${ran} checks ran${failed.length ? `; failing: ${failed.join('; ')}` : ''}${broke ? ` ${broke}` : ''} | ${green ? 'green' : '**not green: the mutants below mean nothing**'} |`);
    if (!green) bad++;
}
for (const m of MUTANTS) {
    const original = readFileSync(m.file, 'utf8');
    const missing = m.edits.find(([from]) => original.split(from).length !== 2);
    if (missing) { rows.push(`| ${m.id} | ${m.why} | ${m.fails.join('; ')} | — | the target text is not found once: rebuild, or update the mutant |`); bad++; continue; }
    try {
        writeFileSync(m.file, m.edits.reduce((text, [from, to]) => text.replace(from, () => to), original));
        const { failed, ran } = failedChecks(m.fails);
        const survived = m.fails.filter(n => !failed.includes(n));
        rows.push(`| ${m.id} | ${m.why} | ${m.fails.join('; ')} | ${failed.join('; ') || 'none'} | ${!ran ? 'did not run' : survived.length ? `**survives: ${survived.join('; ')} still pass**` : 'killed'} |`);
        if (!ran || survived.length) bad++;
    } finally {
        writeFileSync(m.file, original);
    }
}
rmSync(scratch, { recursive: true, force: true });
console.log(`\nOn ${process.env.NG_DAWN_FLAGS ?? "Dawn's default adapter (set NG_DAWN_FLAGS=adapter=AMD or adapter=NVIDIA)"}:\n`);
console.log(['| Mutant | Rule broken | Must fail | Failed | Result |', '|---|---|---|---|---|', ...rows].join('\n'));
process.exit(bad ? 1 : 0);
