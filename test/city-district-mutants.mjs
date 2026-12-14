// "Each test is seen failing first" (docs/city-district-design.md §9), for G1: each mutant below breaks one rule of the
// district layout in the built dist/city.js; the test that guards the rule must then fail. The file is restored after
// each, whatever happens.
//
//   node test/city-district-mutants.mjs       (after npm run build:lib; the tests: node --test test/city-district.test.mjs)

import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(root, 'dist', 'city.js');

const MUTANTS = [
    { test: 'DH1', why: 'a site\'s tag changed', edits: [['tag2("DSIX")', 'tag2("DSIY")']] },
    { test: 'DH1', why: 'the grid\'s last line dropped from its range', edits: [['const n0 = index(0, u0), n1 = index(0, u1) + 1,', 'const n0 = index(0, u0), n1 = index(0, u1),']] },
    { test: 'DH1', why: 'an arterial beyond the i64 range kept, its heights NaN', edits: [[' || pts.some(Number.isNaN)) continue;', ') continue;']] },
    { test: 'DH1', why: 'a street beyond the i64 range kept, its heights NaN', edits: [['if (Number.isNaN(ya) || Number.isNaN(yb)) return;', '']] },
    { test: 'DH3', why: 'the column cache keyed by x alone: a column leaking into another', edits: [['var colKey2 = (c) => `${c.x},${c.z}`;', 'var colKey2 = (c) => `${c.x}`;']] },
    { test: 'DH4', why: 'every record near the column emitted, not only its own', edits: [['const mine = (o) => o.x === column.x && o.z === column.z;', 'const mine = (o) => true;']] },
    { test: 'DH4', why: 'a street owned by its first end, not its middle', edits: [['const mid = owned((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);', 'const mid = owned(a[0], a[1]);']] },
    { test: 'DH4', why: 'both districts of a border emit its arterial', edits: [['if (!keyLess(key, q)) return;', '']] },
    { test: 'DH5', why: 'blocks kept clear of the arterial\'s half-width only, its gap forgotten', edits: [['const mS = W / 2, mB = W / 2 + r.arterial.gap;', 'const mS = W / 2, mB = W / 2;']] },
    { test: 'DH5', why: 'a block whole with three corners inside', edits: [['whole: k === 4,', 'whole: k >= 3,']] },
    { test: 'DH11', why: 'the districts cap not checked', edits: [['if (++read > this.#caps.districts)', 'if (++read > Infinity)']] },
    { test: 'DH11', why: 'districts planned one at a time with their records: heights read before a later district\'s caps', edits: [['for (const made of reading) this.#plan(made);', '']] },
    { test: 'DH12', why: 'every district reading the game\'s choice for (0, 0)', edits: [['const choice = real && this.#choices ? this.#choices(key) : void 0;', 'const choice = real && this.#choices ? this.#choices({ i: 0n, j: 0n }) : void 0;']] },
    { test: 'DH14', why: 'the tie rule lifting the second-least key, not the least', edits: [['for (let k = 0; D === 0n && k < 4; k++) D = incircleBig(P, order[k]);', 'for (let k = 1; D === 0n && k < 4; k++) D = incircleBig(P, order[k]);']] },
    { test: 'DH14', why: 'a triangle tested against the 3 × 3 squares about its least site, not 7 × 7', edits: [['for (const d of ring(a, 3))', 'for (const d of ring(a, 1))']] },
    { test: 'DH14', why: 'a vertex not by the gate\'s row: a reciprocal for the division', edits: [['x: a[0] + (Cz * B2 - Bz * C24) / D, z: a[1] + (Bx * C24 - Cx * B2) / D', 'x: a[0] + (Cz * B2 - Bz * C24) * (1 / D), z: a[1] + (Bx * C24 - Cx * B2) * (1 / D)']] },
];

const rows = [];
let bad = 0;
for (const m of MUTANTS) {
    const original = readFileSync(DIST, 'utf8');
    const missing = m.edits.find(([from]) => original.split(from).length !== 2);
    if (missing) { rows.push(`| ${m.test} | ${m.why} | the target text is not found once: rebuild, or update the mutant |`); bad++; continue; }
    try {
        writeFileSync(DIST, m.edits.reduce((text, [from, to]) => text.replace(from, () => to), original));
        const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', '--test-timeout=900000', `--test-name-pattern=^${m.test}:`, join(root, 'test', 'city-district.test.mjs')], { encoding: 'utf8', cwd: root, env: { ...process.env, UPDATE_GOLDENS: '' } });
        const failed = /^# fail [1-9]/m.test(r.stdout);
        const ran = /^# (pass|fail) [1-9]/m.test(r.stdout);
        rows.push(`| ${m.test} | ${m.why} | ${!ran ? 'did not run' : failed ? 'fails, as it should' : '**passes: the mutant survives**'} |`);
        if (!ran || !failed) bad++;
    } finally {
        writeFileSync(DIST, original);
    }
}
console.log(['| Test | Mutant | Result |', '|---|---|---|', ...rows].join('\n'));
process.exit(bad ? 1 : 0);
