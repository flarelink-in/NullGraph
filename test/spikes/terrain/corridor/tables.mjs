// Prints the tables of terrain-corridor-design.md's Results from one out/ folder of run.mjs and smoothness.mjs runs:
//   node tables.mjs out/<date>-<tag>
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const runs = [];
for (const sub of ['rr', 'ca', 'sa', 'sf']) {
    const d = join(dir, sub);
    if (!existsSync(d)) continue;
    for (const f of readdirSync(d)) if (f.endsWith('-v1.json')) runs.push(JSON.parse(readFileSync(join(d, f), 'utf8')));
}
const pct = (v) => (v === null || v === undefined ? '–' : (v * 100).toFixed(2));
const row = (cells) => console.log(`| ${cells.join(' | ')} |`);

console.log('\n## The roads');
row(['Valley', 'Points', 'Segment m', 'Turn p50 / max °', 'Tightest radius m', 'Reach m', 'Harness (heights, slopes)', 'Slope check', 'Tile lists']);
for (const j of runs) {
    const r = j.road;
    row([j.valley, r.points, `${r.shortest.toFixed(1)}–${r.longest.toFixed(1)}`, `${r.turnDegP50} / ${r.turnDegMax}`, r.minRadiusM, r.reachM,
        `${j.harness.points}: ${j.harness.heightMismatches}, ${j.harness.slopeMismatches}`, j.slopeAgrees.maxAbsError, `${j.boxListSameBits.mismatches} of ${j.boxListSameBits.samples}`]);
}

const offs = ['0', '6', '-6', '8.5', '-8.5', '11', '-11', '13.5', '-13.5', '20', '-20'];
for (const j of runs) {
    console.log(`\n## OR-9, ${j.valley}: largest slope step, %, over ±0.5 m (p99 in brackets)`);
    const names = ['today', 's1', 'walk', 's2', 's2_rel', 's2_gate', 's2_band4', 's2_band15', 's2_b05', 's2_open'].filter((n) => j.or9[n]);
    row(['Offset m', ...names]);
    for (const o of offs) row([o, ...names.map((n) => `${pct(j.or9[n][o].max)} (${pct(j.or9[n][o].p99)})`)]);
    row(['m > 1 % at ±13.5', ...names.map((n) => `${j.or9[n]['13.5'].metresOver1pct} / ${j.or9[n]['-13.5'].metresOver1pct}`)]);
    row(['moved m, ±13.5', '–', ...names.slice(1).map((n) => `${j.moved[n]['13.5']} / ${j.moved[n]['-13.5']}`)]);
    row(['moved m, within ±11', '–', ...names.slice(1).map((n) => Math.max(...['0', '3', '-3', '6', '-6', '8.5', '-8.5', '11', '-11'].map((o) => j.moved[n][o])).toFixed(3))]);
    row(['moved m, ±20', '–', ...names.slice(1).map((n) => `${j.moved[n]['20']} / ${j.moved[n]['-20']}`)]);
    row(['overshoot m', ...names.map((n) => j.overshootM[n])]);
}

console.log('\n## Fine lines (1 cm): the largest slope change per cm, %');
for (const j of runs) {
    for (const n of Object.keys(j.fine)) row([j.valley, n, ...Object.entries(j.fine[n]).map(([o, v]) => `${o}: ${v.maxSlopeChangePerCm}`)]);
}

console.log('\n## OR-10: shoulder grades from 9 to 32 m, every 2 m of track (p50 / p99 / max, %)');
const or10names = Object.keys(runs[0].or10);
row(['Variant', ...runs.map((j) => j.valley)]);
for (const n of or10names) row([n, ...runs.map((j) => { const v = j.or10[n]; return v ? `${pct(v.p50)} / ${pct(v.p99)} / ${pct(v.max)}` : '–'; })]);
console.log('\n## OR-10: the most the ground moves from today, m, at 13.5 / 20 / 28.5 / 40 / 60 m off the centre line');
row(['Variant', ...runs.map((j) => j.valley)]);
for (const n of Object.keys(runs[0].or10moved)) row([n, ...runs.map((j) => { const v = j.or10moved[n]; return v ? ['13.5', '20', '28.5', '40', '60'].map((k) => v[k]).join(' / ') : '–'; })]);

console.log('\n## Cost, µs per sample (contended: four valleys at once)');
for (const j of runs) console.log(j.valley, JSON.stringify(j.costUs));

console.log('\n## Smoothness: the largest step at h, and h/(step at h/2) in brackets');
for (const f of readdirSync(dir).filter((f) => f.startsWith('sm-') && f.endsWith('.json')).sort()) {
    const j = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    console.log(`\n${j.valley} s ${j.s.join('–')} every ${j.gap} m, h ${j.h}: ${j.lines} lines, ${j.pts} points`);
    row(['Variant', 'dT', 'dW', 'gT', 'gW', 'hJ', 'hC']);
    for (const [n, m] of Object.entries(j.summary)) row([n, ...['dT', 'dW', 'gT', 'gW', 'hJ', 'hC'].map((k) => `${m[k].h2} (${m[k].ratio})`)]);
}
