// SC1 and GL1's tests against mutants (docs/terrain-corridor-design.md, Results: the build). SC2, SC3, SC5 and SC6 check
// properties format 1 already has, so the committed code cannot show them failing; each mutant below breaks one thing in
// a copy of src/extras/terrain, which is bundled and given to test/terrain-corridor.test.mjs (NG_TERRAIN_DIST) and to the
// smooth golden (EH1's smooth half). Each must fail where its last column says.
//   node test/spikes/terrain/corridor/mutants.mjs
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const { build } = createRequire(join(repo, 'package.json'))('esbuild');
const F = await import(pathToFileURL(join(repo, 'test/fixtures/terrain-fixtures.mjs')).href);
const golden = JSON.parse(readFileSync(join(repo, 'test/fixtures/terrain-goldens.json'), 'utf8')).smooth;
const MUTANTS = [
    ['no c + η margin in the cull', 'ground.ts', '(sh.smooth === true ? smoothMargin(st) : 0)', '0', 'SC5'],
    ['no overshoot O in the bounds', 'bounds.ts', 'const o = overshoot(st);', 'const o = 0;', 'SC4'],
    ['the segment list reaches the falloff, not maxFalloff', 'ground.ts', 'reach = sh.width / 2 + (st.maxFalloff ?? st.falloff)', 'reach = sh.width / 2 + st.falloff', 'GL2'],
    ['a hard cap in place of the knee', 'ground.ts', 'else if (fh > F - kn) {', 'else if (false) {', 'GL1'],
    ['the gap term dropped from ∇w', 'ground.ts', 'wx = wd * gdx + wf * (tx - hx); wz = wd * gdz + wf * (tz - hz);', 'wx = wd * gdx; wz = wd * gdz;', 'SC6'],
    ['the fallback N dropped', 'corridor.ts', 'if (sig < 0.5) {', 'if (false) {', 'golden'],
    ['D from the unclamped line', 'corridor.ts', 'const qx = px - (p0.x + tc * ex[kr]), qz = pz - (p0.z + tc * ez[kr]);', 'const qx = px - (p0.x + t * ex[kr]), qz = pz - (p0.z + t * ez[kr]);', 'SC2'],
    ['the virtual ends sloped', 'corridor.ts', 'else { C_Y[n] = k < 0 ? pts[0].y : pts[K].y; C_YX[n] = 0; C_YZ[n] = 0; }', 'else { C_Y[n] = p0.y + t * dy[kr]; C_YX[n] = 0; C_YZ[n] = 0; }', 'SC3'],
    ['the shortcut 2 m inside the reach', 'corridor.ts', 'if (dmin > reach) {', 'if (dmin > reach - 2) {', 'SC1'],
];
let missed = 0;
for (const [name, file, from, to, want] of MUTANTS) {
    const dir = mkdtempSync(join(tmpdir(), 'ng-terrain-mutant-'));
    try {
        cpSync(join(repo, 'src/extras/terrain'), join(dir, 'src'), { recursive: true });
        const p = join(dir, 'src', file), s = readFileSync(p, 'utf8');
        if (s.split(from).length !== 2) { console.log(`STALE   ${name}: the text to change is not in ${file} once`); missed++; continue; }
        writeFileSync(p, s.replace(from, to));
        const out = join(dir, 'terrain.js');
        await build({ entryPoints: [join(dir, 'src/index.ts')], bundle: true, format: 'esm', outfile: out, logLevel: 'error' });
        const r = spawnSync(process.execPath, ['--test', '--test-timeout=900000', 'test/terrain-corridor.test.mjs'], { cwd: repo, env: { ...process.env, NG_TERRAIN_DIST: out }, encoding: 'utf8' });
        const failed = [...new Set([...r.stdout.matchAll(/^✖ (\S+):/gm)].map(m => m[1]))];
        let digest = 'threw';
        try { digest = createHash('sha256').update(F.smoothValues(await import(pathToFileURL(out).href))).digest('hex'); } catch { /* a throw differs too */ }
        if (digest !== golden) failed.push('golden');
        const caught = failed.includes(want);
        if (!caught) missed++;
        console.log(`${caught ? 'caught' : 'MISSED'}  ${name}: fails ${failed.join(', ') || 'nothing'} (expected ${want})`);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}
process.exit(missed ? 1 : 0);
