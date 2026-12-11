// FS3, lanes (docs/city-design.md §12): runs work.js in a Node worker thread and writes what it measured and drew.
//
//   node test/spikes/city/fs3/run.mjs [--out <dir>] [--sets <name,name,…>] [--pick <name>] [--windows <n>] [--no-pictures]
//
// Imports the library's dist/terrain.js: run `npm run build:lib` first. Results: <out>/results.json, <out>/summary.md
// and the pictures, by default in the next free out/run-N. `--pick` names the rule for Q7's comparison and the other
// windows' pictures. h₀'s grids for the pictures are kept in out/grids between runs. A measurement: it exits 0 unless
// the worker failed. Time it on AC power with the machine otherwise idle.

import { Worker } from 'node:worker_threads';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const option = (name, fallback) => { const at = argv.indexOf(`--${name}`); return at >= 0 ? argv[at + 1] : fallback; };
let n = 1;
while (existsSync(join(here, 'out', `run-${n}`))) n++;
const OUT = resolve(option('out', join(here, 'out', `run-${n}`)));
mkdirSync(OUT, { recursive: true });

const data = { pictures: !argv.includes('--no-pictures'), pick: option('pick', 'proposed'), cache: join(here, 'out', 'grids') };
if (option('windows')) data.windows = Number(option('windows'));
if (option('sets')) data.sets = option('sets').split(',');
const worker = new Worker(new URL('./worker-entry.mjs', import.meta.url), { workerData: data });
const result = await new Promise((res, rej) => { worker.once('message', res); worker.once('error', rej); });
for (const img of result.images) writeFileSync(join(OUT, img.name), img.png);
delete result.images;
writeFileSync(join(OUT, 'results.json'), JSON.stringify(result, null, 2));
const md = summary(result);
writeFileSync(join(OUT, 'summary.md'), md);
console.log(md);
console.log(`\nwritten: ${OUT}`);

function summary(r) {
    const f1 = (v) => v.toFixed(1), f2 = (v) => v.toFixed(2), f0 = (v) => Math.round(v).toLocaleString('en-GB');
    const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '—');
    const lines = [`# FS3, lanes: ${r.started} (Node ${r.node}), ${(r.ms / 1000).toFixed(1)} s (pictures ${(r.picturesMs / 1000).toFixed(1)} s)`, ''];
    lines.push(`Settlements (L = ${r.L} m): ${r.settlements.map(s => `road ${s.road} at s ${f0(s.s)}, e ${f0(s.e)}${s.generated ? '' : ' (a site)'}`).join('; ')}.`, '');
    lines.push('## The rules compared, over both roads whole', '');
    lines.push('| Rule | What | Walks (of places) | Kept | Steps kept: mean (max) | Metres kept: mean | Reads a lane: mean (max) | Reads a step | ms a lane: median (p90, max) | µs a read | The cut (ms) |');
    lines.push('|---|---|---|---|---|---|---|---|---|---|---|');
    for (const s of r.sets) {
        lines.push(`| ${s.name} | ${s.why} | ${s.walks} (${s.places}) | ${s.kept} | ${f1(s.steps.mean)} (${s.steps.max}) | ${f0(s.metres.mean)} | ${f0(s.readsPerLane.mean)} (${f0(s.readsPerLane.max)}) | ${f2(s.readsPerStep)} | ${f2(s.msPerLane.median)} (${f2(s.msPerLane.p90)}, ${f2(s.msPerLane.max)}) | ${f1(s.usPerRead)} | ${f2(s.cutMs)} |`);
    }
    lines.push('', '## How the kept lanes end, and why lanes were dropped', '');
    lines.push('| Rule | Its length | Blocked | Its own road | Another road | A reserve | A kept lane | In a field: cut by a walk not there | Dropped: walk under 2 steps | Dropped: cut under 2 steps | Kept under 40 m | Alongside another | Least gap between beds (m) | Steepest bed (raw) |');
    lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
    for (const s of r.sets) {
        const e = s.ends, k = s.kept;
        const cell = (v) => `${v} (${pct(v, k)})`;
        const why = Object.entries(s.droppedWalkEnds).map(([a, b]) => `${b} ${a}`).join(', ');
        lines.push(`| ${s.name} | ${cell(e.length)} | ${cell(e.blocked)} | ${cell(e['origin road'])} | ${cell(e.road)} | ${cell(e.reserve)} | ${cell(e.lane)} | ${cell(e.phantom)} | ${s.dropped['walk under 2 steps']}${why ? ` (${why})` : ''} | ${s.dropped['cut under 2 steps']} | ${cell(s.stubs)} | ${pct(s.alongside, 1)} | ${f2(s.bedGap)} | ${f2(s.bedGrade)} (${f2(s.rawGrade)}) |`);
    }
    lines.push('', 'Kept under 40 m: stubs. Alongside another: the share of kept lanes\u2019 points, past their first 25 m, within 25 m of another kept lane.');
    lines.push('', '## A column alone, cold: the lane candidates within 3ℓ + c of its square, walked and cut', '');
    lines.push('| Rule | 3ℓ + c (m) | Columns | Most places | Most walks (`caps.lanes`) | Most ms | Mean ms | Most reads | Own lanes checked | Not as over the whole roads |');
    lines.push('|---|---|---|---|---|---|---|---|---|---|');
    for (const s of r.sets) {
        const C = s.columns, most = (f) => Math.max(...C.map(f));
        lines.push(`| ${s.name} | ${f0(s.reach.far)} | ${C.length} | ${most(c => c.places)} | ${most(c => c.walks)} | ${f0(most(c => c.ms))} | ${f0(C.reduce((a, c) => a + c.ms, 0) / C.length)} | ${f0(most(c => c.reads))} | ${C.reduce((a, c) => a + c.meeting, 0)} | ${C.reduce((a, c) => a + c.mismatches, 0)} |`);
    }
    if (r.q7) {
        const q = r.q7;
        lines.push('', `## Q7: a least-cost path between each kept lane's own two ends (${r.pick})`, '');
        lines.push(`A* on a grid at the lane's step, 16 moves, a move's cost its length × (1 + cost.slope·grade), moves steeper than \`slope\` refused, in the box of the two ends grown by 64 m. ${q.found} of ${q.lanes} found.`, '');
        lines.push('| | Reads a lane: mean (max) | ms a lane: mean (max) | Nodes expanded: mean (max) |', '|---|---|---|---|');
        lines.push(`| The walk | ${f0(q.walkReads.mean)} (${f0(q.walkReads.max)}) | ${f2(q.walkMs.mean)} (${f2(q.walkMs.max)}) | — |`);
        lines.push(`| A least-cost path | ${f0(q.reads.mean)} (${f0(q.reads.max)}) | ${f2(q.ms.mean)} (${f2(q.ms.max)}) | ${f0(q.expanded.mean)} (${f0(q.expanded.max)}) |`);
        lines.push('', `Its cost over the walk's, same weights: mean ${f2(q.ratio.mean)}, median ${f2(q.ratio.median)}, p90 ${f2(q.ratio.p90)}, least ${f2(q.ratio.min)}, most ${f2(q.ratio.max)}.`);
    }
    lines.push('', '## Pictures', '');
    lines.push('1,280 m squares at 2 m a pixel around each settlement, x right and z down; h₀ shaded from the upper left, contours every 2 m and 10 m. Roads grey, warmer with density; settlements: a black dot at s and small dots at s ± e. Kept lanes dark at their width, their ends a disc: blue its length, red blocked, orange its own road, amber another road, magenta a reserve, white a kept lane, yellow a field (cut by a walk not there). Thin white: the uncut walks past a cut, and dropped lanes. Cyan (the q7 picture): the least-cost paths.', '');
    if (r.sheet.length) lines.push(`sheet.png, two by two: ${r.sheet.join('; ')}.`, '');
    for (const p of r.pictures) lines.push(`- ${p}`);
    return lines.join('\n');
}
