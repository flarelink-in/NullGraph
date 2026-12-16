// "Each test is seen failing first" (docs/city-district-design.md §9), for G1 and G2: each mutant below breaks one rule of
// the district layout in the built dist/city.js (or, for DH13, a declaration); the test that guards the rule must then
// fail. The file is restored after each, whatever happens.
//
//   node test/city-district-mutants.mjs       (after npm run build:lib; the tests: node --test test/city-district.test.mjs
//                                              test/city-district-lots.test.mjs)

import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(root, 'dist', 'city.js');
const DECLARATIONS = join(root, 'dist', 'extras', 'city', 'district', 'types.d.ts');
const LOTS = 'city-district-lots.test.mjs';       // G2's DH6, DH7, DH8, DH13 and DH15; the rest are in city-district.test.mjs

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
    // G2 (§6.10)
    { test: 'DH1', why: 'a run\'s width hashed under another tag', edits: [['tag2("LWID")', 'tag2("LWIX")']] },
    { test: 'DH1', why: 'a block of a grid without lots given G2\'s fields: format 1\'s bytes changed', edits: [['for (const b of rects) record(b);', 'for (const b of rects) record(b, { open: false });']] },
    { test: 'DH4', why: 'a lot owned by its block\'s owner, not its own middle\'s', edits: [['lots.push({ owner: mid.owner, rec:', 'lots.push({ owner: b.owner, rec:']] },
    { test: 'DH4', why: 'covers\' buckets cut short of an item\'s reach', edits: [['slack = 1e-6 * L;', 'slack = -4;']] },
    { test: 'DH4', why: 'covers forgetting the cut blocks\' lots', edits: [['for (const t of cell.lots) if (!t.whole) all.push({ kind: 5, sx, sz, rect: t });', '']] },
    { test: 'DH4', why: 'terraces at the beds\' priority', edits: [['const p1 = r.priority + 1, f = r.terrace.falloff;', 'const p1 = r.priority, f = r.terrace.falloff;']] },
    { test: 'DH5', why: 'a cut block\'s lots kept across its border', edits: [['if (!b.whole && !(inside(c.u0, c.v0, mB) && inside(c.u1, c.v0, mB) && inside(c.u0, c.v1, mB) && inside(c.u1, c.v1, mB))) continue;', '']] },
    { test: 'DH5', why: 'a building on its lot\'s edge, the gap forgotten', edits: [['const g2 = LR.gap / 2, fu = hu - g2, fv = hv - g2;', 'const g2 = 0, fu = hu - g2, fv = hv - g2;']] },
    { test: 'DH6', file: LOTS, why: 'a terrace not rounded to the storey: off the f32 grid', edits: [['return Math.min(Math.max(S * Math.round(h / S), lo2), hi2) + 0;', 'return Math.min(Math.max(h, lo2), hi2) + 0;']] },
    { test: 'DH6', file: LOTS, why: 'a terrace wider than its lot, into its neighbour\'s footprint', edits: [['half: [t.half[0], t.half[1]], axis: [t.axis[0], t.axis[1]]', 'half: [t.half[0] + 2, t.half[1] + 2], axis: [t.axis[0], t.axis[1]]']] },
    { test: 'DH7', file: LOTS, why: 'a lot kept whose gate lies off its street', edits: [['if (run === void 0 || !(run[0] <= along && along <= run[1])) continue;', '']] },
    { test: 'DH8', file: LOTS, why: 'bounds without the buildings', edits: [['r.storey * tallestStoreys(r) + MM3', '0 + MM3']] },
    { test: 'DH11', why: 'caps.lots not checked', edits: [['if (count > this.#caps.lots)', 'if (count > Infinity)']] },
    { test: 'DH11', why: 'caps.boxes not checked', edits: [['if (boxes.length > this.#caps.boxes)', 'if (boxes.length > Infinity)']] },
    { test: 'DH11', why: 'a game\'s stamp at or above the layout\'s priority let through', edits: [['if (!(st.priority < priority))', 'if (false)']] },
    { test: 'DH12', why: 'density read in the next column', edits: [['this.#unitField(r.density, mid.owner, lx, lz)', 'this.#unitField(r.density, { x: mid.owner.x + 1n, z: mid.owner.z }, lx, lz)']] },
    { test: 'DH13', file: LOTS, target: DECLARATIONS, why: 'a game named in a declaration', edits: [['/** The street it fronts. */', '/** The street it fronts (Orion Racer\'s avenues). */']] },
    { test: 'DH15', file: LOTS, why: 'a corner\'s tie going to the line of constant v', edits: [['if (rankU(un) <= rankV)', 'if (rankU(un) < rankV)']] },
    { test: 'DH15', file: LOTS, why: 'a tower\'s chance blind to density', edits: [['Tw.share * rho * (c.side >= 4', 'Tw.share * (c.side >= 4']] },
    { test: 'DH15', file: LOTS, why: 'sections not stepping back', edits: [['const ins = Tw.inset + k * Tw.setback,', 'const ins = Tw.inset,']] },
    { test: 'DH15', file: LOTS, why: 'the crown on the podium, not the last section', edits: [['      top = [pu, pv];', '      if (n === 0) top = [pu, pv];']] },
];

const rows = [];
let bad = 0;
for (const m of MUTANTS) {
    const target = m.target ?? DIST, original = readFileSync(target, 'utf8');
    const missing = m.edits.find(([from]) => original.split(from).length !== 2);
    if (missing) { rows.push(`| ${m.test} | ${m.why} | the target text is not found once: rebuild, or update the mutant |`); bad++; continue; }
    try {
        writeFileSync(target, m.edits.reduce((text, [from, to]) => text.replace(from, () => to), original));
        const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', '--test-timeout=900000', `--test-name-pattern=^${m.test}:`, join(root, 'test', m.file ?? 'city-district.test.mjs')], { encoding: 'utf8', cwd: root, env: { ...process.env, UPDATE_GOLDENS: '' } });
        const failed = /^# fail [1-9]/m.test(r.stdout);
        const ran = /^# (pass|fail) [1-9]/m.test(r.stdout);
        rows.push(`| ${m.test} | ${m.why} | ${!ran ? 'did not run' : failed ? 'fails, as it should' : '**passes: the mutant survives**'} |`);
        if (!ran || !failed) bad++;
    } finally {
        writeFileSync(target, original);
    }
}
console.log(['| Test | Mutant | Result |', '|---|---|---|', ...rows].join('\n'));
process.exit(bad ? 1 : 0);
