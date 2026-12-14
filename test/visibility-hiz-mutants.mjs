// The Hi-Z mutants (docs/visibility-hiz-design.md §10): each edits dist/visibility.js one rule at a time, as
// test/city-mutants.mjs does, and must turn the checks it names red. Other checks may fail too; the named ones must.
// A baseline runs first with no edit, and every named check must pass there, so a red suite cannot pass for a killed
// mutant. The file is restored after each mutant, whatever happens.
//
//   npm run build:lib
//   NG_DAWN_FLAGS=adapter=AMD node test/visibility-hiz-mutants.mjs          (then adapter=NVIDIA)
//
// Headless checks (HZ…) run test/visibility-cull.test.mjs; GPU checks (V…) run test/visibility-gpu/run.js under
// Node/Dawn (test/gpu/run-harness.mjs), on the adapter NG_DAWN_FLAGS names. Exits non-zero if a mutant survives, a
// target text is not found once, or the baseline is not green (design-principles §13.2).
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(root, 'dist', 'visibility.js');

const MUTANTS = [
    { id: 'M1', why: 'level 0 reads the depth at 2·dst again (F1)', fails: ['V8', 'V10'], edits: [
        ['let lo = (dst * srcDim) / dstDim;', 'let lo = min(dst * 2u, srcDim - 1u);'],
        ['let hi = min(((dst + 1u) * srcDim + dstDim - 1u) / dstDim, srcDim) - 1u;', 'let hi = min(dst * 2u + 1u, srcDim - 1u);'],
    ] },
    { id: 'M2', why: 'level 0 drops the last pixel a texel touches (⌈⌉ → ⌊⌋ in hi)', fails: ['V10'], edits: [
        ['let hi = min(((dst + 1u) * srcDim + dstDim - 1u) / dstDim, srcDim) - 1u;', 'let hi = min(((dst + 1u) * srcDim) / dstDim, srcDim) - 1u;'],
    ] },
    { id: 'M4', why: 'the level and taps from the un-remapped uv (F5)', fails: ['V11'], edits: [
        ['let uvMin = clamp(vec2<f32>(lo.x, -hi.y) * 0.5 + 0.5, vec2<f32>(0.0), vec2<f32>(1.0)) * hizRect.xy + hizRect.zw;',
            'let uvMin = clamp(vec2<f32>(lo.x, -hi.y) * 0.5 + 0.5, vec2<f32>(0.0), vec2<f32>(1.0));'],
        ['let uvMax = clamp(vec2<f32>(hi.x, -lo.y) * 0.5 + 0.5, vec2<f32>(0.0), vec2<f32>(1.0)) * hizRect.xy + hizRect.zw;',
            'let uvMax = clamp(vec2<f32>(hi.x, -lo.y) * 0.5 + 0.5, vec2<f32>(0.0), vec2<f32>(1.0));'],
    ] },
    { id: 'M5', why: 'hiZMipCount back to ⌈log2 max(w, h)⌉ + 1 (F2)', fails: ['HZ1', 'V9'], edits: [
        ['return 32 - Math.clz32(Math.max(bw, bh));', 'return Math.ceil(Math.log2(Math.max(width, height))) + 1;'],
    ] },
    { id: 'M6', why: 'never cull', fails: ['V8'], edits: [
        ['return nearPt.z / nearPt.w > occ;', 'return false;'],
    ] },
    { id: 'M7', why: 'the comparison flipped', fails: ['V3b', 'V8'], edits: [
        ['return nearPt.z / nearPt.w > occ;', 'return nearPt.z / nearPt.w < occ;'],
    ] },
    { id: 'M8', why: 'hiZLevelForFootprint back to a float ⌈log2⌉ (not in §10\'s list: HZ5 seen failing)', fails: ['HZ5'], edits: [
        ['const n = Math.min(Math.ceil(Math.max(size, 1)), 2 ** 31);\n  const level = n <= 1 ? 0 : 32 - Math.clz32(n - 1);',
            'const level = Math.ceil(Math.log2(Math.max(size, 1)));'],
    ] },
];

const scratch = mkdtempSync(join(tmpdir(), 'ng-hiz-mutants-'));

/** The checks that failed, by id (the text before the first colon): headless, GPU, or both, as `ids` needs. */
function failedChecks(ids) {
    const failed = new Set();
    let ran = 0;
    if (ids.some(id => id.startsWith('HZ'))) {
        const r = spawnSync(process.execPath, ['test/visibility-cull.test.mjs'], { encoding: 'utf8', cwd: root });
        for (const m of r.stdout.matchAll(/^ {2}(ok|FAIL) {2,4}([A-Za-z0-9]+):/gm)) { ran++; if (m[1] === 'FAIL') failed.add(m[2]); }
    }
    if (ids.some(id => id.startsWith('V'))) {
        const report = join(scratch, 'visibility.json');
        rmSync(report, { force: true });
        spawnSync(process.execPath, ['test/gpu/run-harness.mjs', 'test/visibility-gpu/run.js', '__VISIBILITY_RESULTS__', '--json', report],
            { encoding: 'utf8', cwd: root });
        try {
            const r = JSON.parse(readFileSync(report, 'utf8'));
            for (const c of r.results) { ran++; if (!c.pass) failed.add(c.name.split(':')[0]); }
            if (r.fatal || (r.threw && !r.results.length)) failed.add('(the GPU suite did not run)');
        } catch { failed.add('(no GPU report)'); }
    }
    return { failed, ran };
}

const rows = [];
let bad = 0;
const allIds = [...new Set(MUTANTS.flatMap(m => m.fails))];
{
    const { failed, ran } = failedChecks(allIds);
    const red = allIds.filter(id => failed.has(id));
    rows.push(`| — | none (baseline) | ${allIds.join(', ')} pass | ${ran} checks ran${failed.size ? `; failing: ${[...failed].join(', ')}` : ''} | ${red.length || !ran ? '**not green: the mutants below mean nothing**' : 'green'} |`);
    if (red.length || !ran) bad++;
}
for (const m of MUTANTS) {
    const original = readFileSync(DIST, 'utf8');
    const missing = m.edits.find(([from]) => original.split(from).length !== 2);
    if (missing) { rows.push(`| ${m.id} | ${m.why} | ${m.fails.join(', ')} | — | the target text is not found once: rebuild, or update the mutant |`); bad++; continue; }
    try {
        writeFileSync(DIST, m.edits.reduce((text, [from, to]) => text.replace(from, () => to), original));
        const { failed, ran } = failedChecks(m.fails);
        const survived = m.fails.filter(id => !failed.has(id));
        rows.push(`| ${m.id} | ${m.why} | ${m.fails.join(', ')} | ${[...failed].join(', ') || 'none'} | ${!ran ? 'did not run' : survived.length ? `**survives: ${survived.join(', ')} still pass**` : 'killed'} |`);
        if (!ran || survived.length) bad++;
    } finally {
        writeFileSync(DIST, original);
    }
}
rmSync(scratch, { recursive: true, force: true });
console.log(`\nOn ${process.env.NG_DAWN_FLAGS ?? "Dawn's default adapter (set NG_DAWN_FLAGS=adapter=AMD or adapter=NVIDIA)"}:\n`);
console.log(['| Mutant | Rule broken | Must fail | Failed | Result |', '|---|---|---|---|---|', ...rows].join('\n'));
process.exit(bad ? 1 : 0);
