// The draw loop's mutants (docs/draw-loop-design.md §10), phases D1 and D2: each edits the built core one rule at a time, as
// test/reversed-depth-mutants.mjs does, and must turn the checks it names red. Other checks may fail too; the named
// ones must. A baseline runs first with no edit, and every named check must pass there, so a red suite cannot pass for
// a killed mutant. The file is restored after each mutant, whatever happens.
//
//   npm run build:lib
//   NG_DAWN_FLAGS=adapter=AMD node test/draw-loop-mutants.mjs          (then adapter=NVIDIA)
//
// Headless checks (DLH…) run test/draw-loop.test.mjs, and DLH5 test/draw-loop-alloc.test.mjs; GPU checks (DLG…) run test/drawloop-gpu/run.js under
// Node/Dawn (test/gpu/run-harness.mjs), on the adapter NG_DAWN_FLAGS names. Exits non-zero if a mutant survives, a
// target text is not found once, or the baseline is not green (design-principles §13.2).
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CORE = join(root, 'dist', 'index.js');

const MUTANTS = [
    // §5: the loop.
    { id: 'L1', why: 'the index format dropped from the index buffer\'s skip', fails: ['DLH1'], edits: [
        ['if (ib && (ib !== indexBuffer || batch.indexFormat !== indexFormat)) {', 'if (ib && ib !== indexBuffer) {'],
    ] },
    { id: 'L2', why: 'the groups held not reset at a pass\'s start', fails: ['DLH1'], edits: [
        ['groups.fill(null);', ''],
    ] },
    { id: 'L3', why: 'the walk stopping at k − 1', fails: ['DLH1'], edits: [
        ['for (let index = 1; index < k; index++) {', 'for (let index = 1; index < k - 1; index++) {'],
    ] },
    { id: 'L4', why: 'a custom group 0 no longer replacing the batch\'s own', fails: ['DLH1', 'DLG1'], edits: [
        ['const group0 = custom0 !== void 0 ? custom0 : batch.bindGroup;', 'const group0 = batch.bindGroup;'],
    ] },
    { id: 'L5', why: 'the pipeline set not kept (every batch sets it again)', fails: ['DLH1'], edits: [
        ['encoder.setPipeline(pipeline = batch.pipeline);', 'encoder.setPipeline(batch.pipeline);'],
    ] },
    { id: 'L6', why: 'a compute stage\'s walk stopping at k − 1', fails: ['DLH1'], edits: [
        ['for (let index = 0; index < this.maxGroups; index++) {', 'for (let index = 0; index < this.maxGroups - 1; index++) {'],
    ] },
    // §7: the draw.
    { id: 'D1', why: 'indirectOffset not passed', fails: ['DLH1', 'DLG3'], edits: [
        ['encoder.drawIndexedIndirect(batch.indirectBuffer, batch.indirectOffset ?? 0);', 'encoder.drawIndexedIndirect(batch.indirectBuffer, 0);'],
    ] },
    { id: 'D2', why: 'firstIndex not passed', fails: ['DLH1', 'DLH8', 'DLG4'], edits: [
        ['batch.currentInstanceCount, batch.firstIndex, batch.baseVertex, batch.firstInstance);', 'batch.currentInstanceCount, 0, batch.baseVertex, batch.firstInstance);'],
    ] },
    { id: 'D3', why: 'baseVertex not passed', fails: ['DLH1', 'DLG4'], edits: [
        ['batch.currentInstanceCount, batch.firstIndex, batch.baseVertex, batch.firstInstance);', 'batch.currentInstanceCount, batch.firstIndex, 0, batch.firstInstance);'],
    ] },
    { id: 'D4', why: 'firstInstance not passed to an indexed draw', fails: ['DLH1', 'DLH8', 'DLG5'], edits: [
        ['batch.currentInstanceCount, batch.firstIndex, batch.baseVertex, batch.firstInstance);', 'batch.currentInstanceCount, batch.firstIndex, batch.baseVertex, 0);'],
    ] },
    { id: 'D5', why: 'firstVertex not passed', fails: ['DLH1', 'DLG4'], edits: [
        ['encoder.draw(batch.vertexCount, batch.currentInstanceCount, batch.firstVertex, batch.firstInstance);', 'encoder.draw(batch.vertexCount, batch.currentInstanceCount, 0, batch.firstInstance);'],
    ] },
    { id: 'D6', why: 'setBatchGeometry\'s range not checked against the index buffer', fails: ['DLH4'], edits: [
        ['if (firstIndex + indexCount > room) {', 'if (false) {'],
    ] },
    // §8: group 0.
    { id: 'G1', why: 'instance storage made for a batch whose group0 is given', fails: ['DLH7'], edits: [
        ['if (!given) {\n      batch.storageBuffer', 'if (true) {\n      batch.storageBuffer'],
    ] },
    { id: 'G2', why: 'group0 entries ignored: the engine\'s camera-and-storage group made instead', fails: ['DLH7', 'DLG5'], edits: [
        ['if (Array.isArray(config.group0)) {\n      batch.bindGroup', 'if (false) {\n      batch.bindGroup'],
    ] },
    { id: 'G3', why: 'a group index past the device\'s limit taken', fails: ['DLH4'], edits: [
        ['if (Number.isInteger(index) && index >= k) throw', 'if (false) throw'],
    ] },
    // §6: the bundle.
    { id: 'B1', why: 'a field dropped from Σ\'s read (firstInstance)', fails: ['DLH2', 'DLH3', 'DLG2'], edits: [
        ['sigma[f + 12] !== b.firstInstance || ', ''],
    ] },
    { id: 'B2', why: 'the custom groups dropped from Σ\'s read', fails: ['DLH2', 'DLH3', 'DLG2'], edits: [
        ['      if (sigma[at + 3 + index] !== (custom ? custom[index] : void 0)) return i;\n', ''],
    ] },
    { id: 'B3', why: 'the targets not compared', fails: ['DLH3', 'DLG6'], edits: [
        ['changed += writeTargets(record.targets, node, this.ctx.format, this.ctx.depthFormat);', 'writeTargets(record.targets, node, this.ctx.format, this.ctx.depthFormat);'],
    ] },
    { id: 'B4', why: 'a refused recording leaving the bundle before it to replay', fails: ['DLH4'], edits: [
        ['record.bundle = void 0;', ''],
    ] },
    { id: 'B5', why: 'the targets compared but not written: a recording every frame', fails: ['DLH3', 'DLH5', 'DLG1'], edits: [
        ['  slots[at] = value;\n', ''],
    ] },
    { id: 'B6', why: 'depthReadOnly not taken from the pass\'s attachment', fails: ['DLH3'], edits: [
        ['depth?.depthReadOnly ?? false', 'false'],
    ] },
    { id: 'B7', why: 'a viewport set by hand not refused at the recording', fails: ['DLH4'], edits: [
        ['if (batches[at].viewport) {', 'if (false) {'],
    ] },
    { id: 'B8', why: 'the targets checked when the pass is made, not at each frame', fails: ['DLH4'], edits: [
        ['    checkBundle(node);\n    let record', '    let record'],
    ] },
    { id: 'B9', why: 'the replayed list not given the new recording', fails: ['DLH3', 'DLG1'], edits: [
        ['record.list[0] = bundle;', ''],
    ] },
    { id: 'B10', why: 'createBatch taking a viewport into a bundled pass', fails: ['DLH4'], edits: [
        ['if (config.viewport !== void 0 && pass.bundle) {', 'if (false) {'],
    ] },
    // DLG2 records once a change and never draws the frame after one, so a store in the wrong slots, mended by the next
    // change's recording, is DLH3's to find (its "again" frame).
    { id: 'B11', why: 'a field dropped from Σ\'s stores (firstInstance): a recording every frame', fails: ['DLH3', 'DLH5', 'DLG1'], edits: [
        ['sigma[at++] = b.firstInstance;', 'at++;'],
    ] },
    { id: 'B12', why: 'Σ read but not stored: a recording every frame', fails: ['DLH3', 'DLH5', 'DLG1'], edits: [
        ['for (let i = from; i < batches.length; i++) {', 'for (let i = from; i < from; i++) {'],
    ] },
    { id: 'B13', why: 'the stores starting at the first batch\'s slots, not the first that differs', fails: ['DLH3'], edits: [
        ['let at = from * (SIGMA_FIELDS + k);', 'let at = 0;'],
    ] },
];

const scratch = mkdtempSync(join(tmpdir(), 'ng-drawloop-mutants-'));

/** A check's id: the leading letters and digits of its name ("DLG1 (P1) T: …" → "DLG1"). */
const idOf = (name) => (name.match(/^[A-Za-z0-9]+/) ?? [name])[0];

/** The checks that failed, by id. A named check counts as passed only if every check of that id ran and passed. */
function failedChecks(ids) {
    const failed = new Set(), passed = new Set();
    let ran = 0;
    const record = (id, ok) => { ran++; (ok ? passed : failed).add(id); };
    if (ids.some(id => id.startsWith('DLH'))) {
        const before = failed.size;
        const r = spawnSync(process.execPath, ['test/draw-loop.test.mjs'], { encoding: 'utf8', cwd: root });
        for (const m of r.stdout.matchAll(/^ {2}(ok|FAIL) {2,4}([A-Za-z0-9]+)/gm)) record(m[2], m[1] === 'ok');
        if (r.status !== 0 && failed.size === before) failed.add('(test/draw-loop.test.mjs did not finish)');
    }
    if (ids.includes('DLH5')) {
        const before = failed.size;
        const r = spawnSync(process.execPath, ['test/draw-loop-alloc.test.mjs'], { encoding: 'utf8', cwd: root });
        for (const m of r.stdout.matchAll(/^ {2}(ok|FAIL) {2,4}([A-Za-z0-9]+)/gm)) record(m[2], m[1] === 'ok');
        if (r.status !== 0 && failed.size === before) failed.add('(test/draw-loop-alloc.test.mjs did not finish)');
    }
    if (ids.some(id => id.startsWith('DLG'))) {
        const report = join(scratch, 'drawloop.json');
        rmSync(report, { force: true });
        spawnSync(process.execPath, ['test/gpu/run-harness.mjs', 'test/drawloop-gpu/run.js', '__DRAWLOOP_RESULTS__', '--json', report],
            { encoding: 'utf8', cwd: root });
        try {
            const r = JSON.parse(readFileSync(report, 'utf8'));
            for (const c of r.results ?? []) record(idOf(c.name), c.pass);
            if (r.fatal || r.threw || (r.gpuErrors ?? []).length) failed.add('(the GPU suite threw or raised WebGPU errors)');
        } catch { failed.add('(no GPU report)'); }
    }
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
    const original = readFileSync(CORE, 'utf8');
    const missing = m.edits.find(([from]) => original.split(from).length !== 2);
    if (missing) { rows.push(`| ${m.id} | ${m.why} | ${m.fails.join(', ')} | — | the target text is not found once: rebuild, or update the mutant |`); bad++; continue; }
    try {
        writeFileSync(CORE, m.edits.reduce((text, [from, to]) => text.replace(from, () => to), original));
        const { failed, ran } = failedChecks(m.fails);
        const survived = m.fails.filter(id => !failed.has(id));
        rows.push(`| ${m.id} | ${m.why} | ${m.fails.join(', ')} | ${[...failed].join(', ') || 'none'} | ${!ran ? 'did not run' : survived.length ? `**survives: ${survived.join(', ')} still pass**` : 'killed'} |`);
        if (!ran || survived.length) bad++;
    } finally {
        writeFileSync(CORE, original);
    }
}
rmSync(scratch, { recursive: true, force: true });
console.log(`\nOn ${process.env.NG_DAWN_FLAGS ?? "Dawn's default adapter (set NG_DAWN_FLAGS=adapter=AMD or adapter=NVIDIA)"}:\n`);
console.log(['| Mutant | Rule broken | Must fail | Failed | Result |', '|---|---|---|---|---|', ...rows].join('\n'));
process.exit(bad ? 1 : 0);
