// "Each test is seen failing first" (docs/city-design.md §9): each mutant below breaks one rule of null-graph/city (F1–F3), in
// the built dist/city.js, its declarations, or the source FH5, FH9 and FH14 read; the test that guards the rule must
// then fail. The file is restored after each, whatever happens.
//
//   node test/city-mutants.mjs            (after npm run build:lib; the tests themselves: npm run test:city)

import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(root, 'dist', 'city.js'), TYPES = join(root, 'dist', 'extras', 'city', 'types.d.ts');
const LATTICE = join(root, 'src', 'extras', 'city', 'lattice.ts'), GEOMETRY = join(root, 'src', 'extras', 'city', 'geometry.ts');
const FRONTAGE = new Set(['FH5', 'FH6', 'FH7', 'FH12', 'FH13']);     // test/city-frontage.test.mjs
const LANES = new Set(['FH15']);                                      // test/city-lanes.test.mjs
const GUIDE = new Set(['FH16']);                                      // test/city-guide.test.mjs; the rest test/city.test.mjs

const MUTANTS = [
    // F1
    { test: 'FH1', why: 'a tag changed', file: DIST, edits: [['tag("ABRK")', 'tag("ABRL")']] },
    { test: 'FH3', why: 'a cache keyed by x alone: a cell leaking into another column', file: DIST, edits: [['var colKey = (c) => `${c.x},${c.z}`;', 'var colKey = (c) => `${c.x}`;']] },
    { test: 'FH4', why: 'every kept prop near the column emitted, not only its own', file: DIST, edits: [['if (o.column.x !== column.x || o.column.z !== column.z) continue;', '']] },
    { test: 'FH8', why: 'bounds without the tallest prop (a layout without frontage)', file: DIST, edits: [['else b = [lo, hi + d.propHeight];', 'else b = [lo, hi];']] },
    { test: 'FH9', why: 'a Math.sin in the source', file: LATTICE, edits: [['    /** u_k, in [0, 1). */', '    readonly wobble = Math.sin(1);\n    /** u_k, in [0, 1). */']] },
    { test: 'FH11', why: 'the props cap not checked', file: DIST, edits: [['if (counted > this.#d.caps.props) {', 'if (false) {']] },
    { test: 'FH14', why: 'the index correction removed', file: LATTICE, edits: [['        if (s < this.b(k0)) return k0 - 1;\n        if (s >= this.b(k0 + 1)) return k0 + 1;\n', '']] },
    { test: 'FH17', why: 'each resampled piece\'s from taken from the line\'s start, not the piece before', file: DIST, edits: [['    froms.push(f);', '    froms.push(from + s * q);']] },
    // F2
    { test: 'FH1', why: 'a frontage tag changed', file: DIST, edits: [['tag("FKND")', 'tag("FKNE")']] },
    { test: 'FH4', why: 'every kept building near the column emitted, not only its own', file: DIST, edits: [['if (owner.x !== column.x || owner.z !== column.z) continue;', '']] },
    { test: 'FH4', why: 'K3\'s limit at L, not L − L/N: the halo fixture\'s pads reach a column two out', file: DIST, edits: [['sK = L / ((1 << ground.finestLevel) * N), halo = L / N, limit = L - halo;', 'sK = L / ((1 << ground.finestLevel) * N), halo = L / N, limit = L;']] },
    { test: 'FH4', why: 'stamps(κ) against the column\'s square, its halo forgotten', file: DIST, edits: [['if (e[0] + sx <= L + h && e[1] + sx >= -h && e[2] + sz <= L + h && e[3] + sz >= -h) out.push(st);', 'if (e[0] + sx <= L && e[1] + sx >= 0 && e[2] + sz <= L && e[3] + sz >= 0) out.push(st);']] },
    { test: 'FH5', why: 'a projection cut short in the separating axes', file: DIST, edits: [['const ra = A.hx * Math.abs(A.ax * ux + A.az * uz) + A.hz * Math.abs(-A.az * ux + A.ax * uz);', 'const ra = A.hx * Math.abs(A.ax * ux + A.az * uz);']] },
    { test: 'FH5', why: 'a separating axis dropped (the source\'s geometry, against clipping)', file: GEOMETRY, edits: [['        || separates(B.ax, B.az, dx, dz, A, B) || separates(-B.az, B.ax, dx, dz, A, B));', '        || separates(B.ax, B.az, dx, dz, A, B));']] },
    { test: 'FH5', why: 'a second round of conflicts: a lot whose blocker fell admitted again', file: DIST, edits: [
        ['if (boxesMeet(e.box, b.box) && lotsMeet(e, b) && ownLot(e)) return false;', 'if (boxesMeet(e.box, b.box) && lotsMeet(e, b) && firstRound(e)) return false;'],
        ['const keptLot = (b) => {', 'const firstRound = (b) => { if (b.r1 !== void 0) return b.r1; b.r1 = false; if (!ownLot(b)) return false; for (const o of lotGrid.inBox(b.box)) { if (o >= b.index) continue; const e = lots[o]; if (boxesMeet(e.box, b.box) && lotsMeet(e, b) && ownLot(e)) return false; } b.r1 = true; return true; };\n    const keptLot = (b) => {'],
    ] },
    { test: 'FH5', why: 'props not tested against the kept buildings (the second round dropped)', file: DIST, edits: [['if (byBuildings && byBuildings(c)) return false;', '']] },
    { test: 'FH6', why: 'the pad margin at s_K + 1 mm, not √2·s_K + 1 mm', file: DIST, edits: [['const least = Math.SQRT2 * sK + MM;', 'const least = sK + MM;']] },
    { test: 'FH6', why: 'pads below the game\'s stamps', file: DIST, edits: [['priority: recipe.priority + 1,', 'priority: -1,']] },
    { test: 'FH6', why: 'props tested against the bare boxes, not their reaches: a prop under a pad\'s margin or falloff', file: DIST, edits: [['pointMeetsRect(c.x, c.z, c.r, moved(b.reach, sx, sz))', 'pointMeetsRect(c.x, c.z, c.r, moved(b.O, sx, sz))']] },
    { test: 'FH7', why: 'the gate at the lot\'s middle, not in front of its door', file: DIST, edits: [['const sg = sc - side * door;', 'const sg = sc;']] },
    { test: 'FH7', why: 'approaches out of the conflicts', file: DIST, edits: [['  if (b.path && rectsOverlap(er, b.path)) return true;\n  if (ep && rectsOverlap(ep, b.reach)) return true;\n  return ep !== null && b.path !== null && rectsOverlap(ep, b.path);', '  return false;']] },
    { test: 'FH8', why: 'bounds without the buildings\' height (a layout with frontage)', file: DIST, edits: [['const H = frontage ? Math.max(d.kindHeight, d.propHeight) : d.propHeight;', 'const H = d.propHeight;']] },
    { test: 'FH11', why: 'the lots cap not checked', file: DIST, edits: [['if (counted > d.caps.lots) {', 'if (false) {']] },
    { test: 'FH11', why: 'K3\'s limit at L, not L − L/N', file: DIST, edits: [['sK = L / ((1 << ground.finestLevel) * N), halo = L / N, limit = L - halo;', 'sK = L / ((1 << ground.finestLevel) * N), halo = L / N, limit = L;']] },
    { test: 'FH12', why: 'a greedy keep along the road, its candidates unculled', file: DIST, edits: [
        ['if (boxesMeet(e.box, b.box) && lotsMeet(e, b) && ownLot(e)) return false;', 'if (boxesMeet(e.box, b.box) && lotsMeet(e, b) && keptLot(e)) return false;'],
        ['if (kx < -eB || kx > L + eB || kz < -eB || kz > L + eB) continue;', ''],
        ['far = hw + rule.depth + eB + 1', 'far = Infinity'],
    ] },
    { test: 'FH13', why: 'a game named in a declaration', file: TYPES, edits: [['/** s from one point to the next, > 0. */', '/** s from one point to the next, > 0 (Nekobin\'s roads). */']] },
    // F3
    { test: 'FH1', why: 'a lane tag changed', file: DIST, edits: [['tag("LKEP")', 'tag("LKEQ")']] },
    { test: 'FH4', why: 'every kept lane near the column emitted, not only its own', file: DIST, edits: [['if (owner.x === column.x && owner.z === column.z) {', 'if (true) {']] },
    { test: 'FH5', why: 'draft 1\'s clearance check, width + falloff: two lanes\' beds can meet', file: DIST, edits: [['const least = l.width / 2 + l.falloff + F + MM;', 'const least = l.width + l.falloff;']] },
    { test: 'FH6', why: 'a lane\'s road width without its bed\'s falloff: props stand on its bed', file: DIST, edits: [['W = rule.width + 2 * rule.falloff', 'W = rule.width']] },
    { test: 'FH7', why: 'a lane started on its road\'s centreline, not its edge', file: DIST, edits: [['const x = F[0] + side * hw * nx, z = F[2] + side * hw * nz', 'const x = F[0] + side * 0 * nx, z = F[2] + side * 0 * nz']] },
    { test: 'FH8', why: 'bounds reading the column\'s own ground for its lanes, not the ring their starts lie in', file: DIST, edits: [['m = BigInt(Math.ceil((d.lane + d.along + d.buildingReach) / L))', 'm = 0n']] },
    { test: 'FH11', why: 'the lanes cap not checked', file: DIST, edits: [['if (counted > d.caps.lanes) {', 'if (false) {']] },
    { test: 'FH11', why: 'the settlements cap not checked', file: DIST, edits: [['if (counted > d.caps.settlements) {', 'if (false) {']] },
    { test: 'FH11', why: 'draft 1\'s clearance check, width + falloff', file: DIST, edits: [['const least = l.width / 2 + l.falloff + F + MM;', 'const least = l.width + l.falloff;']] },
    { test: 'FH15', why: 'lanes cut against earlier lanes\' cut lengths, not their whole walks (the design\'s)', file: DIST, edits: [['for (let n = 0; n < b.walk.steps; n++)', 'for (let n = 0; n < (b.cut ?? b.walk.steps); n++)']] },
    { test: 'FH15', why: 'a tie to the higher turn', file: DIST, edits: [['if (v < bestCost) {', 'if (v <= bestCost) {']] },
    { test: 'FH15', why: 'the origin road never a stop', file: DIST, edits: [['if (!origin && s.piece.id === a.group.id) continue;', 'if (s.piece.id === a.group.id) continue;']] },
    { test: 'FH15', why: 'a lane\'s heights unsmoothed', file: DIST, edits: [['i === 0 || i === m ? A[3 * i + 1] : 0.25 * A[3 * i - 2] + 0.5 * A[3 * i + 1] + 0.25 * A[3 * i + 4]', 'A[3 * i + 1]']] },
    { test: 'FH15', why: 'least ignored (Q11): lanes shorter than it kept', file: DIST, edits: [['m < 2 || m * a.rule.step < (a.rule.least ?? 0)', 'm < 2']] },
    { test: 'FH15', why: 'least as a stop: a lane shorter than it dropped before the cut, so it no longer cuts later walks', file: DIST, edits: [['const own = starts.filter((a) => a.walk.steps >= 2);', 'const own = starts.filter((a) => a.walk.steps >= 2 && a.walk.steps * a.rule.step >= (a.rule.least ?? 0));']] },
    { test: 'FH16', why: 'the API drifts from the guide: a lane rule's least renamed in the declarations', file: TYPES, edits: [['    readonly least?: number;
}', '    readonly shortest?: number;
}']] },
    { test: 'FH11', why: 'least not checked', file: DIST, edits: [['if (l.least !== void 0 && (', 'if (false && (']] },
    { test: 'FH15', why: 'walks kept by a key without the side: the left lane reuses the right one\'s', file: DIST, edits: [['const key = `${a.group.id}:${a.li}:${a.side}:${a.j}`;', 'const key = `${a.group.id}:${a.li}:${a.j}`;']] },
];

const rows = [];
let bad = 0;
for (const m of MUTANTS) {
    const original = readFileSync(m.file, 'utf8');
    const missing = m.edits.find(([from]) => original.split(from).length !== 2);
    if (missing) { rows.push(`| ${m.test} | ${m.why} | the target text is not found once: rebuild, or update the mutant |`); bad++; continue; }
    try {
        writeFileSync(m.file, m.edits.reduce((text, [from, to]) => text.replace(from, () => to), original));
        const file = join(root, 'test', FRONTAGE.has(m.test) ? 'city-frontage.test.mjs' : LANES.has(m.test) ? 'city-lanes.test.mjs' : GUIDE.has(m.test) ? 'city-guide.test.mjs' : 'city.test.mjs');
        const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', '--test-timeout=900000', `--test-name-pattern=^${m.test}:`, file], { encoding: 'utf8', cwd: root });
        const failed = /^# fail [1-9]/m.test(r.stdout);
        const ran = /^# (pass|fail) [1-9]/m.test(r.stdout);
        rows.push(`| ${m.test} | ${m.why} | ${!ran ? 'did not run' : failed ? 'fails, as it should' : '**passes: the mutant survives**'} |`);
        if (!ran || !failed) bad++;
    } finally {
        writeFileSync(m.file, original);
    }
}
console.log(['| Test | Mutant | Result |', '|---|---|---|', ...rows].join('\n'));
process.exit(bad ? 1 : 0);
