// The reversed depth's mutants (docs/reversed-depth-design.md §10): each edits the built library one rule at a time,
// as test/visibility-hiz-mutants.mjs does, and must turn the checks it names red. Other checks may fail too; the named
// ones must. A baseline runs first with no edit, and every named check must pass there, so a red suite cannot pass for a
// killed mutant. The file is restored after each mutant, whatever happens.
//
//   npm run build:lib
//   NG_DAWN_FLAGS=adapter=AMD node test/reversed-depth-mutants.mjs          (then adapter=NVIDIA)
//
// C1–C13 edit the core (dist/index.js), M1–M8 the modules' bundles (R2). Headless checks run test/reversed-depth.test.mjs
// (RD1–RD5) and test/reversed-depth-modules.test.mjs (RD6, RD7); GPU checks (RZ…) run test/depth-gpu/run.js under
// Node/Dawn (test/gpu/run-harness.mjs), on the adapter NG_DAWN_FLAGS names. Exits non-zero if a mutant survives, a
// target text is not found once, or the baseline is not green (design-principles §13.2).
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CORE = join(root, 'dist', 'index.js');
const [TEXT, ENVIRONMENT, POST, PICKING, VISIBILITY] = ['text', 'environment', 'post', 'picking', 'visibility'].map(n => join(root, 'dist', `${n}.js`));

const MUTANTS = [
    { id: 'C1', why: 'the default compare left less on a reversed target', file: CORE, fails: ['RD4', 'RZ1e'], edits: [
        ['depthCompare: options.depthCompare || (target.reversed ? "greater" : "less"),', 'depthCompare: options.depthCompare || "less",'],
    ] },
    { id: 'C2', why: 'the engine\'s depth texture left depth24plus when reversed', file: CORE, fails: ['RD4'], edits: [
        ['this.depthFormat = this.reversedDepth ? "depth32float" : "depth24plus";', 'this.depthFormat = "depth24plus";'],
    ] },
    { id: 'C3', why: 'proj[14]\'s sign flipped', file: CORE, fails: ['RD1', 'RZ1e'], edits: [
        ['this.projectionMatrix[14] = n * f / (f - n);', 'this.projectionMatrix[14] = -(n * f / (f - n));'],
    ] },
    { id: 'C4', why: 'proj[10] left standard (only [14] reversed)', file: CORE, fails: ['RD1', 'RZ1e'], edits: [
        ['this.projectionMatrix[10] = n / (f - n);', ''],
    ] },
    { id: 'C5', why: 'the camera check skipped', file: CORE, fails: ['RD5'], edits: [
        ['if (this.ctx.reversedDepth && !(camera.bufferData[CAMERA_LAYOUT.proj + 10] > 0)) {', 'if (false) {'],
    ] },
    { id: 'C6', why: 'the pass-convention check skipped (a batch on a forgotten standard scene pass)', file: CORE, fails: ['RD5'], edits: [
        ['if (target.depth && engineCamera && target.reversed !== this.ctx.reversedDepth) {', 'if (false) {'],
    ] },
    { id: 'C7', why: 'a reversed main pass left clearing to 1, and its draw-time check skipped', file: CORE, fails: ['RD4', 'RZ1e'], edits: [
        ['pass.depthClearValue = 0;', ''],
        ['if (this.ctx.reversedDepth && node.depthClearValue !== 0) {', 'if (false) {'],
    ] },
    { id: 'C8', why: 'the draw-time clear check skipped alone', file: CORE, fails: ['RD5'], edits: [
        ['if (this.ctx.reversedDepth && node.depthClearValue !== 0) {', 'if (false) {'],
    ] },
    { id: 'C9', why: 'a main-screen pass\'s depth taken as standard depth24plus whatever the engine', file: CORE, fails: ['RD4', 'RZ1e'], edits: [
        ['if (pass.isMainScreenPass) return { depth: true, main: true, reversed: ctx.reversedDepth, format: ctx.depthFormat };',
            'if (pass.isMainScreenPass) return { depth: true, main: true, reversed: false, format: "depth24plus" };'],
    ] },
    { id: 'C10', why: 'the main-screen format check left at depth24plus', file: CORE, fails: ['RD5'], edits: [
        ['if (target.main && options.depthFormat !== void 0 && options.depthFormat !== target.format) {',
            'if (target.main && options.depthFormat !== void 0 && options.depthFormat !== "depth24plus") {'],
    ] },
    { id: 'C11', why: 'a pass\'s declared depth format not checked', file: CORE, fails: ['RD5'], edits: [
        ['if (!target.main && target.format !== void 0 && options.depthFormat !== void 0 && options.depthFormat !== target.format) {', 'if (false) {'],
    ] },
    { id: 'C12', why: 'a reversed pass of its own allowed to clear to anything', file: CORE, fails: ['RD5'], edits: [
        ['if (this.reversedDepth && depth?.depthLoadOp === "clear" && depth.depthClearValue !== 0) {', 'if (false) {'],
    ] },
    { id: 'C13', why: 'the default format not the target\'s', file: CORE, fails: ['RD4', 'RZ1e'], edits: [
        ['format: options.depthFormat ?? target.format ?? "depth24plus"', 'format: options.depthFormat ?? "depth24plus"'],
    ] },
    // The modules (R2, §7 and §8).
    { id: 'M1', why: 'text\'s compare left less-equal', file: TEXT, fails: ['RD6', 'RZ2'], edits: [
        ['depthCompare: this.depthTest ? nearerCompare(isReversedDepth(pass, this.engine), true) : "always",', 'depthCompare: this.depthTest ? "less-equal" : "always",'],
    ] },
    { id: 'M2', why: 'the sky at 0.999999 when reversed', file: ENVIRONMENT, fails: ['RD6', 'RZ2'], edits: [
        ['const triangleZ = opts.reversedDepth ? "0.0" : "0.999999";', 'const triangleZ = "0.999999";'],
    ] },
    // The near plane's point is on the same ray as the far plane's, so the picture barely changes (the direction loses
    // precision far from the origin): the headless check is the one that must see it.
    { id: 'M3', why: 'the sky\'s ray from z = 1', file: ENVIRONMENT, fails: ['RD6'], edits: [
        ['const farZ = opts.reversedDepth ? "0.0" : "1.0";', 'const farZ = "1.0";'],
    ] },
    { id: 'M4', why: 'NG_DEPTH_FAR left 1', file: POST, fails: ['RD6', 'RZ3'], edits: [
        ['`const NG_DEPTH_FAR: f32 = ${opts.reversedDepth ? "0.0" : "1.0"};`', '`const NG_DEPTH_FAR: f32 = 1.0;`'],
    ] },
    { id: 'M5', why: 'the pick pass left standard on a reversed engine (it picks the farthest)', file: PICKING, fails: ['RD6', 'RZ4'], edits: [
        ['this.reversed = engine.reversedDepth === true;', 'this.reversed = false;'],
    ] },
    // A tie needs two hits at one distance from the pixel: the headless scan orders make one, a picture seldom does.
    { id: 'M6', why: 'the picker\'s tie to the smaller depth', file: PICKING, fails: ['RD6'], edits: [
        ['(reversedDepth ? depth > best.depth : depth < best.depth)', '(depth < best.depth)'],
    ] },
    { id: 'M7', why: 'visibility\'s draws given less back', file: VISIBILITY, fails: ['RD6', 'RZ5'], edits: [
        ['depthWriteEnabled: true,\n      cameraBuffer: camera,\n      // §12.1', 'depthWriteEnabled: true,\n      depthCompare: "less",\n      cameraBuffer: camera,\n      // §12.1'],
        ['depthWriteEnabled: true,\n      cameraBuffer: camera\n    });\n    const staticIndex', 'depthWriteEnabled: true,\n      depthCompare: "less",\n      cameraBuffer: camera\n    });\n    const staticIndex'],
    ] },
    { id: 'M8', why: 'the aerial perspective\'s sky test left standard', file: ENVIRONMENT, fails: ['RD6', 'RZ3'], edits: [
        ['const notSky = reversedDepth ? "tapDepth > 0.0" : "tapDepth < 1.0";', 'const notSky = "tapDepth < 1.0";'],
        ['const isSky = reversedDepth ? "depth <= 0.0" : "depth >= 1.0";', 'const isSky = "depth >= 1.0";'],
    ] },
];

const scratch = mkdtempSync(join(tmpdir(), 'ng-depth-mutants-'));

/** A check's id: the leading letters and digits of its name ("RZ1b (P8): …" → "RZ1b"). */
const idOf = (name) => (name.match(/^[A-Za-z0-9]+/) ?? [name])[0];

/**
 * The checks that failed, by id: headless, GPU, or both, as `ids` needs. A named check counts as passed only if it
 * ran and passed: one the suite never reached (it threw first) is red, as the suite is.
 */
function failedChecks(ids) {
    const failed = new Set(), passed = new Set();
    let ran = 0;
    const record = (id, ok) => { ran++; (ok ? passed : failed).add(id); };
    for (const [file, wanted] of [['test/reversed-depth.test.mjs', /^RD[1-5]$/], ['test/reversed-depth-modules.test.mjs', /^RD[67]$/]]) {
        if (!ids.some(id => wanted.test(id))) continue;
        const before = failed.size;
        const r = spawnSync(process.execPath, [file], { encoding: 'utf8', cwd: root });
        for (const m of r.stdout.matchAll(/^ {2}(ok|FAIL) {2,4}([A-Za-z0-9]+)/gm)) record(m[2], m[1] === 'ok');
        if (r.status !== 0 && failed.size === before) failed.add(`(${file} did not finish)`);
    }
    if (ids.some(id => id.startsWith('RZ'))) {
        const report = join(scratch, 'depth.json');
        rmSync(report, { force: true });
        spawnSync(process.execPath, ['test/gpu/run-harness.mjs', 'test/depth-gpu/run.js', '__DEPTH_RESULTS__', '--json', report],
            { encoding: 'utf8', cwd: root });
        try {
            const r = JSON.parse(readFileSync(report, 'utf8'));
            for (const c of r.results) record(idOf(c.name), c.pass);
            if (r.fatal || r.threw) failed.add('(the GPU suite threw)');
        } catch { failed.add('(no GPU report)'); }
    }
    // A named check that never ran, or that also failed once, is red.
    for (const id of ids) if (!passed.has(id) || failed.has(id)) failed.add(id);
    return { failed, ran };
}

const rows = [];
let bad = 0;
const allIds = [...new Set(MUTANTS.flatMap(m => m.fails))];
{
    const { failed, ran } = failedChecks(allIds);
    const red = allIds.filter(id => failed.has(id));
    rows.push(`| — | none (baseline) | ${allIds.join(', ')} pass | ${ran} checks ran${failed.size ? `; failing: ${[...failed].join(', ')}` : ''} | ${red.length || failed.size || !ran ? '**not green: the mutants below mean nothing**' : 'green'} |`);
    if (red.length || failed.size || !ran) bad++;
}
for (const m of MUTANTS) {
    const original = readFileSync(m.file, 'utf8');
    const missing = m.edits.find(([from]) => original.split(from).length !== 2);
    if (missing) { rows.push(`| ${m.id} | ${m.why} | ${m.fails.join(', ')} | — | the target text is not found once: rebuild, or update the mutant |`); bad++; continue; }
    try {
        writeFileSync(m.file, m.edits.reduce((text, [from, to]) => text.replace(from, () => to), original));
        const { failed, ran } = failedChecks(m.fails);
        const survived = m.fails.filter(id => !failed.has(id));
        rows.push(`| ${m.id} | ${m.why} | ${m.fails.join(', ')} | ${[...failed].join(', ') || 'none'} | ${!ran ? 'did not run' : survived.length ? `**survives: ${survived.join(', ')} still pass**` : 'killed'} |`);
        if (!ran || survived.length) bad++;
    } finally {
        writeFileSync(m.file, original);
    }
}
rmSync(scratch, { recursive: true, force: true });
console.log(`\nOn ${process.env.NG_DAWN_FLAGS ?? "Dawn's default adapter (set NG_DAWN_FLAGS=adapter=AMD or adapter=NVIDIA)"}:\n`);
console.log(['| Mutant | Rule broken | Must fail | Failed | Result |', '|---|---|---|---|---|', ...rows].join('\n'));
process.exit(bad ? 1 : 0);
