// "Each test is seen failing first" (docs/city-district-design.md §9), for G3's headless half: each mutant below breaks one
// rule of null-graph/city/draw in the built dist/city-draw.js (or, for DH9, its source); the test that guards the rule
// must then fail. The file is restored after each, whatever happens. The GPU half's mutants are test/city-gpu's.
//
//   node test/city-draw-mutants.mjs       (after npm run build:lib; the tests: node --test test/city-draw.test.mjs, and
//                                          test/city-guide.test.mjs for DH16, the guide's districts example)

import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(root, 'dist', 'city-draw.js');
const INDEX = join(root, 'src', 'extras', 'city', 'draw', 'index.ts');
// DH16, the guide's districts example (test/city-guide.test.mjs): the declarations it is checked against, and the layout
const DRAW_TYPES = join(root, 'dist', 'extras', 'city', 'draw', 'draw.d.ts');
const CITY = join(root, 'dist', 'city.js');
const GUIDE = new Set(['DH16']);

const MUTANTS = [
    // DH9, DH10: what the entry carries
    { test: 'DH9', target: INDEX, why: 'the draw re-exporting the district layout', edits: [["export { CityDraw } from './draw';", "export { CityDraw } from './draw';\nexport { DistrictLayout } from '../district/layout';"]] },
    { test: 'DH10', why: 'the draw bundling the layout\'s entry', edits: [['// src/extras/city/draw/pack.ts', 'import "./city.js";\n// src/extras/city/draw/pack.ts']] },
    { test: 'DH10', why: 'packBoxes reaching the facade\'s WGSL', edits: [['return { cellSize: L, count: n, rows, pages };', 'return { cellSize: L, count: n, rows, pages, look: DEFAULT_FACADE };']] },
    // PK1, PK2: the packer
    { test: 'PK1', why: 'the axis packed on 32,766 steps, not pack2x16snorm\'s 32,767', edits: [['var snorm = (a) => Math.floor(0.5 + 32767 *', 'var snorm = (a) => Math.floor(0.5 + 32766 *']] },
    { test: 'PK1', why: 'a part above 255 wrapped, not held at 255', edits: [['Math.min(part, 255) << 8', '(part & 255) << 8']] },
    { test: 'PK1', why: 'a page\'s box without δ', edits: [['const d = P2_6 + P2_M20 * (Math.abs(x) + Math.abs(y) + Math.abs(z) + hu + hv + h);', 'const d = 0;']] },
    { test: 'PK1', why: 'a page\'s box forgetting the extent along v', edits: [['const ex = Math.abs(dx) * hu + Math.abs(dz) * hv,', 'const ex = Math.abs(dx) * hu,']] },
    { test: 'PK1', why: 'a page\'s box rounded to nearest, not outward', edits: [['pv.setFloat32(p, down(x0), true);', 'pv.setFloat32(p, Math.fround(x0), true);']] },
    { test: 'PK1', why: 'Y1: a slab, whose key has no part, packed as part 7', edits: [['const part = b.key?.part ?? 0;', 'const part = b.key?.part ?? 7;']] },
    { test: 'PK2', why: 'Y1: a slab named as a box', edits: [['if (typeof key.deck === "number" && s) return', 'if (false) return']] },
    { test: 'PK2', why: 'Y2: a block slab named as a box', edits: [['if (typeof key.deck === "number" && q) return', 'if (false) return']] },
    { test: 'PK2', why: 'Y2: a pillar named as a box', edits: [['if (typeof key.i === "number") return', 'if (false) return']] },
    { test: 'PK2', why: 'an axis 1% off unit let through', edits: [['if (!(Math.abs(norm - 1) <= P2_10))', 'if (!(Math.abs(norm - 1) <= 0.01))']] },
    { test: 'PK2', why: 'a box at x = 2L let through', edits: [['if (!(b.x >= -L && b.x < 2 * L) || !(b.z >= -L && b.z < 2 * L))', 'if (!(b.x >= -L && b.x < 2 * L) || !(b.z >= -L && b.z <= 2 * L))']] },
    // DH17a, DH17b: pipelines, groups, arguments, dispatches
    { test: 'DH17a', why: 'casters not idempotent for the same system', edits: [['if (this.casting.shadows === shadows) return this.casting.ready;', '']] },
    { test: 'DH17b', why: 'the cull bound to the camera alone when casting', edits: [['resource: { buffer: v === 0 ? camera : cascades[v - 1] ?? camera }', 'resource: { buffer: camera }']] },
    { test: 'DH17b', why: 'cascade k drawing from cascade k − 1\'s arguments', edits: [['indirectOffset: ARGS * (k + 1),', 'indirectOffset: ARGS * k,']] },
    { test: 'DH17b', why: 'the scatter run for the camera alone', edits: [['draw?.views ?? 1, 1]', '1, 1]']] },
    { test: 'DH17b', why: 'the scan run for the camera alone', edits: [['dispatchCount: () => [draw?.views ?? 1, 1, 1]', 'dispatchCount: () => [1, 1, 1]']] },
    { test: 'DH17b', why: 'the scan given the bits for the counts', edits: [['{ binding: 1, resource: { buffer: parts.counts } },', '{ binding: 1, resource: { buffer: parts.bits } },']] },
    { test: 'DH17b', why: 'the arguments drawing six indices, a face', edits: [['record[v * 5] = 36;', 'record[v * 5] = 6;']] },
    // DH17c: the device's rows, pages and uniform
    { test: 'DH17c', why: 'pages taken highest first', edits: [['for (let p = 0; pages.length < need; p++) if (!this.used[p]) {', 'for (let p = this.used.length - 1; pages.length < need; p--) if (!this.used[p]) {']] },
    { test: 'DH17c', why: 'a column\'s rows written at its own page numbers, not the pages it was given', edits: [['q.writeBuffer(this.parts.rows, pages[i] * CITY_PAGE_ROWS * CITY_ROW_BYTES,', 'q.writeBuffer(this.parts.rows, i * CITY_PAGE_ROWS * CITY_ROW_BYTES,']] },
    { test: 'DH17c', why: 'a page entry without its column\'s slot', edits: [['dv.setUint32(p * CITY_PAGE_BYTES + 12, slot, true);', '']] },
    { test: 'DH17c', why: 'a freed page left live', edits: [['new Uint8Array(this.mirror, p * CITY_PAGE_BYTES, CITY_PAGE_BYTES).fill(0);', '']] },
    { test: 'DH17c', why: 'the high water mark never falling', edits: [['while (h > 0 && !this.used[h - 1]) h--;', '']] },
    { test: 'DH17c', why: 'a replaced column\'s own pages never freed', edits: [['      for (const p of held.pages) {\n        lo = Math.min(lo, p);\n        hi = Math.max(hi, p + 1);\n        this.release(p);\n      }\n      this.held.delete(key);', '      this.held.delete(key);\n      queueMicrotask(() => 0);']] },
    { test: 'DH17c', why: 'the camera\'s cell y added, not taken away', edits: [['const oy = Number(-cell.y) * L;', 'const oy = Number(cell.y) * L;']] },
    { test: 'DH17c', why: 'a column 2^24 m away drawn', edits: [['if (!(Math.abs(ox) <= FAR && Math.abs(oy) <= FAR && Math.abs(oz) <= FAR)) continue;', '']] },
    { test: 'DH17c', why: 'the same cell rewriting the uniform', edits: [['if (c.x === this.cell.x && c.y === this.cell.y && c.z === this.cell.z) return;', '']] },
    // DH17d: refusals, before anything
    { test: 'DH17d', why: 'a column past the free pages let through', edits: [['    if (need > free) {', '    if (false) {']] },
    { test: 'DH17d', why: 'a column past maxColumns let through', edits: [['if (need > 0 && !held && this.freeSlots.length === 0) {', 'if (false) {']] },
    { test: 'DH17d', why: 'rows packed for another cellSize let through', edits: [['if (r.cellSize !== L) no(', 'if (false) no(']] },
    { test: 'DH17d', why: 'a page\'s live count not checked', edits: [['if (live !== want) no(', 'if (false) no(']] },
    { test: 'DH17d', why: 'a facade without cityFacade compiled', edits: [['if (typeof facade !== "string" || !FACADE_SIGNATURE.test(facade)) no(', 'if (false) no(']] },
    // DH17e: destroy
    { test: 'DH17e', why: 'destroy leaving the stages with the engine', edits: [['      this.engine.removeComputeStage(s);', '']] },
    { test: 'DH17e', why: 'a cascade\'s list not the draw\'s to free', edits: [['parts.owned.push(list);', '']] },
    { test: 'DH17e', why: 'casters adding batches after destroy', edits: [['if (this.casting !== casting) throw new RangeError("CityDraw: it was destroyed.");', '']] },
    // DH17f: the facade's bindings
    { test: 'DH17f', why: 'the facade\'s declarations not kept in the layout', edits: [['keep: `if (false) { ${decls.map((d) => `_ = ${d.ref};`).join(" ")} }`', 'keep: ""']] },
    { test: 'DH17f', why: 'no empty group below the facade\'s', edits: [['for (let k = 2; k < own.group; k++) engine.setRenderPassBindGroup(batch, [], k);', '']] },
    { test: 'DH17f', why: 'the receiver not kept when the facade ignores it', edits: [['${receiver ? "if (false) { _ = cityShadow(i.p); }\\n    " : ""}', '']] },
    { test: 'DH17f', why: 'a facade\'s @group at another group let through', edits: [['if (+n !== g) no(` declares @group(', 'if (false) no(` declares @group(']] },
    // DH17g: the structs
    { test: 'DH17g', why: 'a page\'s slot after its hi', edits: [['var PAGE_WGSL = "struct Page { lo: vec3f, slot: u32, hi: vec3f, live: u32 };";', 'var PAGE_WGSL = "struct Page { lo: vec3f, hi: vec3f, slot: u32, live: u32 };";']] },
    { test: 'DH17g', why: 'a row\'s hu and hv swapped', edits: [['h: f32, hu: f32, hv: f32, axis: u32', 'h: f32, hv: f32, hu: f32, axis: u32']] },
    // DH16: the guide's districts example
    { test: 'DH16', target: DRAW_TYPES, why: 'the API drifts from the guide: the draw\'s storey renamed in its declarations', edits: [['readonly storey?: number;', 'readonly floor?: number;']] },
    { test: 'DH16', target: CITY, why: 'every terrace stamped 0.25 m above its blocks\' lots', edits: [['amount: t.y,', 'amount: t.y + 0.25,']] },
    { test: 'DH16', why: 'a column let go still counted in the boxes held', edits: [['this.freeSlots.push(held.slot);\n    this.stats.columns--;\n    this.stats.boxes -= held.count;', 'this.freeSlots.push(held.slot);\n    this.stats.columns--;']] },
    { test: 'DH16', why: 'the game\'s facade emitted with its comments stripped, as its bindings are checked', edits: [['shaderCode: colorWGSL(maxColumns, facade, receiver,', 'shaderCode: colorWGSL(maxColumns, facade.replace(/\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*/g, " "), receiver,']] },
];

const rows = [];
let bad = 0;
for (const m of MUTANTS) {
    const target = m.target ?? DIST, original = readFileSync(target, 'utf8');
    const missing = m.edits.find(([from]) => original.split(from).length !== 2);
    if (missing) { rows.push(`| ${m.test} | ${m.why} | the target text is not found once: rebuild, or update the mutant |`); bad++; continue; }
    try {
        writeFileSync(target, m.edits.reduce((text, [from, to]) => text.replace(from, () => to), original));
        const file = GUIDE.has(m.test) ? 'city-guide.test.mjs' : 'city-draw.test.mjs';
        const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', '--test-timeout=900000', `--test-name-pattern=^${m.test}:`, join(root, 'test', file)], { encoding: 'utf8', cwd: root });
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
