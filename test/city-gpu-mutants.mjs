// G3's GPU mutants (docs/city-district-design.md §6.11, DH17's device half): each edits the built draw one rule at a
// time, as test/props-mutants.mjs does, and must turn the checks it names red. Other checks may fail too; the named ones
// must. A baseline runs first with no edit, and every named check must pass there, so a red suite cannot pass for a
// killed mutant. The file is restored after each mutant, whatever happens. The headless mutants are
// test/city-draw-mutants.mjs's.
//
//   npm run build:lib
//   NG_DAWN_FLAGS=adapter=AMD node test/city-gpu-mutants.mjs          (then adapter=NVIDIA)
//
// A check is named by the start of its name: test/city-gpu/run.js's checks, run under Node/Dawn (test/gpu/run-harness.mjs)
// on the adapter NG_DAWN_FLAGS names. Exits non-zero if a mutant survives, a target text is not found once, or the
// baseline is not green (design-principles §13.2).
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DRAW = join(root, 'dist', 'city-draw.js');

const MUTANTS = [
    // where the boxes are
    { id: 'P1', why: 'a vertex 2 mm off along x', fails: ['CG1', 'CG3'], edits: [
        ['o.p = vec3f(r.x + col.x, r.y + col.y, r.z + col.z)', 'o.p = vec3f(r.x + col.x + 0.002, r.y + col.y, r.z + col.z)'],
    ] },
    { id: 'P2', why: 'a column\'s offset from each bigint made a Number, not from their difference', fails: ['CG1'], edits: [
        ['const ox = Number(h.column.x - cell.x) * L, oz = Number(h.column.z - cell.z) * L', 'const ox = (Number(h.column.x) - Number(cell.x)) * L, oz = (Number(h.column.z) - Number(cell.z)) * L'],
    ] },
    { id: 'P3', why: 'the rebase\'s y offset with its sign flipped', fails: ['CG3'], edits: [
        ['const oy = Number(-cell.y) * L;', 'const oy = Number(cell.y) * L;'],
    ] },
    // the culls
    { id: 'C1', why: 'a row\'s radius without its hv term', fails: ['CG2: the culls change no pixel'], edits: [
        ['+ r.hv * abs(P.z * d.x - P.x * d.y)', '+ 0.0 * abs(P.z * d.x - P.x * d.y)'],
    ] },
    { id: 'C2', why: 'the culls keep every box', fails: ['CG2: the culls left boxes out'], edits: [
        ['const CULL = ${cull};', 'const CULL = false;'],
    ] },
    { id: 'C3', why: 'every view culled by the main camera\'s planes', fails: ['CG2: the culls change no pixel'], edits: [
        ['resource: { buffer: v === 0 ? camera : cascades[v - 1] ?? camera }', 'resource: { buffer: camera }'],
    ] },
    // the scan (Q20)
    { id: 'Q1', why: 'the scan\'s offsets inclusive: each page starts after its own survivors', fails: ['CG2: the culls change no pixel'], edits: [
        ['var at = sums[lane] - own;', 'var at = sums[lane];'],
    ] },
    { id: 'Q2', why: 'the scan\'s total from the first lane\'s run alone', fails: ['CG2: with cull: false'], edits: [
        ['args[v * 5u + 1u] = sums[255];', 'args[v * 5u + 1u] = sums[0];'],
    ] },
    // columns streamed
    { id: 'S1', why: 'a page let go stays live in the mirror', fails: ['CG4'], edits: [
        ['new Uint8Array(this.mirror, p * CITY_PAGE_BYTES, CITY_PAGE_BYTES).fill(0);', ''],
    ] },
    // the facade
    { id: 'F1', why: 'the style read from the part\'s byte', fails: ['CG5: the facade is given each box\'s style'], edits: [
        ['f.style = i.info.y;', 'f.style = i.info.z;'],
    ] },
    { id: 'F2', why: 'the face one off', fails: ['CG5: the facade is given the face'], edits: [
        ['f.face = i.info.x;', 'f.face = (i.info.x + 1u) % 6u;'],
    ] },
    { id: 'F3', why: 'the facade\'s own group bound empty', fails: ['CG5: the facade\'s own uniform'], edits: [
        ['engine.setRenderPassBindGroup(batch, [...own.entries], own.group);', 'engine.setRenderPassBindGroup(batch, [], own.group);'],
    ] },
    { id: 'F4', why: 'the facade given a storey of 0', fails: ['CG7'], edits: [
        ['f.storey = U.storey;', 'f.storey = 0.0;'],
    ] },
    // shadows
    { id: 'H1', why: 'the casters without their bias', fails: ['CG6: no acne'], edits: [
        ['async casters(shadows, depthBias = 8, slopeScale = 3) {', 'async casters(shadows, depthBias = 0, slopeScale = 0) {'],
    ] },
    { id: 'H2', why: 'every cascade\'s casters drawn with cascade 0\'s camera', fails: ['CG6: the tower\'s shadow lies'], edits: [
        ['group0: [{ binding: 0, resource: { buffer: cascade.camera } }', 'group0: [{ binding: 0, resource: { buffer: cascades[0].camera } }'],
    ] },
    { id: 'H3', why: 'destroy leaves the casters\' batches in the cascades', fails: ['CG6: casters adds one batch a cascade'], edits: [
        ['if (this.casting) for (const c of this.casting.batches) this.engine.clearBatch(c.pass, c.batch);', ''],
    ] },
];

const scratch = mkdtempSync(join(tmpdir(), 'ng-city-gpu-mutants-'));

/** The named checks that failed: a name counts as passed only if a check of that start ran and every one passed. */
function failedChecks(names) {
    const results = [];
    let broke = '';
    const report = join(scratch, 'city.json');
    rmSync(report, { force: true });
    spawnSync(process.execPath, ['test/gpu/run-harness.mjs', 'test/city-gpu/run.js', '__CITY_RESULTS__', '--json', report], { encoding: 'utf8', cwd: root });
    try {
        const r = JSON.parse(readFileSync(report, 'utf8'));
        for (const c of r.results ?? []) results.push({ name: c.name, pass: c.pass });
        if (r.fatal || (r.gpuErrors ?? []).length) broke = '(the GPU suite stopped or raised WebGPU errors)';
    } catch { broke = '(no GPU report)'; }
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
    const original = readFileSync(DRAW, 'utf8');
    const missing = m.edits.find(([from]) => original.split(from).length !== 2);
    if (missing) { rows.push(`| ${m.id} | ${m.why} | ${m.fails.join('; ')} | — | the target text is not found once: rebuild, or update the mutant |`); bad++; continue; }
    try {
        writeFileSync(DRAW, m.edits.reduce((text, [from, to]) => text.replace(from, () => to), original));
        const { failed, ran, broke } = failedChecks(m.fails);
        const survived = m.fails.filter(n => !failed.includes(n));
        rows.push(`| ${m.id} | ${m.why} | ${m.fails.join('; ')} | ${failed.join('; ') || 'none'}${broke ? ` ${broke}` : ''} | ${survived.length ? `**survives: ${survived.join('; ')} still pass**` : 'killed'} |`);
        if (survived.length) bad++;
    } finally {
        writeFileSync(DRAW, original);
    }
}
rmSync(scratch, { recursive: true, force: true });
console.log(`\nOn ${process.env.NG_DAWN_FLAGS ?? "Dawn's default adapter (set NG_DAWN_FLAGS=adapter=AMD or adapter=NVIDIA)"}:\n`);
console.log(['| Mutant | Rule broken | Must fail | Failed | Result |', '|---|---|---|---|---|', ...rows].join('\n'));
process.exit(bad ? 1 : 0);
