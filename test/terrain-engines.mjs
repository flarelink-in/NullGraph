// EH2 of docs/terrain-design.md §9: null-graph/terrain in every engine the runtime promise covers (§6.1, Q5), with and
// without its JIT, as spike S10 ran them. With --suite city, FH2 of docs/city-design.md §9: null-graph/city's FH1 answers
// (records, stamps, bounds and covers over both fixtures' 24 columns) against test/fixtures/city-goldens.json, the same way.
// With --suite district, DH2 of docs/city-district-design.md §9: the district layout's DH1 answers over its 24 columns,
// and G2's lots, buildings and terraces over 12 of them; and YH2 of docs/city-deck-design.md §9, Y1's decks and Y2's halls,
// open-topped and roofed, over the same 12.
//
//   node test/terrain-engines.mjs [--suite terrain|city|district] [--engines node,node-jitless,chrome,chrome-jitless,edge,sm,sm-interp,bun,bun-nojit,firefox]
//        [--reps 2] [--out <dir>] [--timeout 900] [--sm <js.exe>] [--bun <bun.exe>] [--chrome <path>] [--edge <path>]
//        [--firefox <path>]
//
// One classic script, bundled from dist/terrain.js and test/fixtures/terrain-fixtures.mjs, runs unchanged in each engine,
// `reps` times over (a JIT may tier up between repetitions). Each repetition returns, per EH1 tile, the SHA-256 of its
// bytes (f32 heights little-endian, then weights), and the SHA-256 of the f64 point heights, of the column bounds and of
// the surface query's answers (E2):
// f32 storage would hide a 1-ulp difference that the f64 values show. Every engine's answers must equal the committed
// goldens (test/fixtures/terrain-goldens.json, EH1's), so runs made apart (Claude's, the user's) compare without being
// merged. Hashes are taken in the engine by test/fixtures/sha256.mjs, checked first against Node's crypto.
//
// Engines: Node from this process; Chrome and Edge where installed; the SpiderMonkey shell and Bun (JavaScriptCore) from
// ../js-engines/ beside this repository (the newest spidermonkey-* and bun-* folders), or --sm and --bun. An engine not
// found is reported as not run; when it was asked for by name, that fails the run.
// Exit 0: every engine that ran equals the goldens. 1: one differed, failed or was not found when asked for. 2: nothing
// ran, or a self-test failed. Results: <out>/results.json and <out>/summary.md (default out: test/out/terrain-engines/).

import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { sha256 } from './fixtures/sha256.mjs';
import { RECIPE, SEED, SRC, TILES, tileBytes } from './fixtures/terrain-fixtures.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');
const argv = process.argv.slice(2);
const option = (name, fallback) => { const at = argv.indexOf(`--${name}`); return at >= 0 ? argv[at + 1] : fallback; };
const firstExisting = (...paths) => paths.filter(Boolean).find(p => existsSync(p));
const enginesDir = resolve(repo, '..', 'js-engines');
const findIn = (prefix, rel) => {
    if (!existsSync(enginesDir)) return null;
    const d = readdirSync(enginesDir).filter(n => n.startsWith(prefix)).sort().reverse().find(n => existsSync(join(enginesDir, n, rel)));
    return d ? join(enginesDir, d, rel) : null;
};

const PATHS = {
    sm: firstExisting(option('sm'), process.env.NG_SM, findIn('spidermonkey-', 'js.exe')),
    bun: firstExisting(option('bun'), process.env.NG_BUN, findIn('bun-', 'bun-windows-x64/bun.exe')),
    chrome: firstExisting(option('chrome'), process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'),
    edge: firstExisting(option('edge'), 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'),
    firefox: firstExisting(option('firefox'), process.env.FIREFOX_PATH, 'C:/Program Files/Mozilla Firefox/firefox.exe'),
};
const ENGINES = {
    'node': { exe: process.execPath, shell: 'node', args: [] },
    'node-jitless': { exe: process.execPath, shell: 'node', args: ['--jitless'] },
    'chrome': { exe: PATHS.chrome, browser: 'chromium', args: [] },
    'chrome-jitless': { exe: PATHS.chrome, browser: 'chromium', args: ['--js-flags=--jitless'] },
    'edge': { exe: PATHS.edge, browser: 'chromium', args: [] },
    'sm': { exe: PATHS.sm, shell: 'sm', args: [] },
    'sm-interp': { exe: PATHS.sm, shell: 'sm', args: ['--no-blinterp', '--no-baseline', '--no-ion'] },
    'bun': { exe: PATHS.bun, shell: 'node', args: [] },
    'bun-nojit': { exe: PATHS.bun, shell: 'node', args: [], env: { BUN_JSC_useJIT: '0' } },
    'firefox': { exe: PATHS.firefox, browser: 'firefox', args: [] },
};

const named = option('engines');
const wanted = named ? named.split(',').map(s => s.trim()).filter(Boolean) : Object.keys(ENGINES);
for (const e of wanted) if (!ENGINES[e]) { console.error(`terrain-engines: unknown engine ${e}; known: ${Object.keys(ENGINES).join(', ')}.`); process.exit(2); }
const REPS = Number(option('reps', 2));
const TIMEOUT_MS = Number(option('timeout', 900)) * 1000;
const SUITE = option('suite', 'terrain');
if (SUITE !== 'terrain' && SUITE !== 'city' && SUITE !== 'district') { console.error(`terrain-engines: unknown suite ${SUITE}; known: terrain, city, district.`); process.exit(2); }
const TEST = SUITE === 'city' ? 'FH2' : SUITE === 'district' ? 'DH2' : 'EH2';
const GOLDEN_FILE = SUITE === 'city' ? 'test/fixtures/city-goldens.json' : SUITE === 'district' ? 'test/fixtures/district-goldens.json' : 'test/fixtures/terrain-goldens.json';
const OUT = resolve(option('out', join(repo, 'test', 'out', `${SUITE}-engines`, new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19))));
const GOLDENS = JSON.parse(readFileSync(join(repo, GOLDEN_FILE), 'utf8'));
mkdirSync(OUT, { recursive: true });

// ---------------------------------------------------------------------------------------------------------------
// Self-tests: the in-engine SHA-256 against Node's, on random bytes and on a tile's own bytes
// ---------------------------------------------------------------------------------------------------------------
async function selfTests() {
    const fails = [], node = b => createHash('sha256').update(b).digest('hex');
    for (const n of [0, 1, 3, 55, 56, 63, 64, 65, 119, 1000, 100003]) {
        const b = new Uint8Array(randomBytes(n));
        if (sha256(b) !== node(b)) fails.push(`sha256 of ${n} random bytes`);
    }
    const T = await import('../dist/terrain.js');
    const bytes = tileBytes(T.makeTile(RECIPE, SEED, SRC, TILES[0]));
    if (sha256(bytes) !== node(bytes)) fails.push(`sha256 of tile ${TILES[0].name}'s bytes`);
    return fails;
}

// ---------------------------------------------------------------------------------------------------------------
// The bundle and its hosts
// ---------------------------------------------------------------------------------------------------------------
const TERRAIN_ENTRY = `
import * as T from '../dist/terrain.js';
import { RECIPE, SEED, SRC, TILES, boundValues, f64Bytes, pointValues, smoothValues, surfaceValues, tileBytes } from './fixtures/terrain-fixtures.mjs';
import { sha256 } from './fixtures/sha256.mjs';
function engineName() {
    const g = globalThis;                        // process before navigator: Node 21+ has a navigator too
    if (g.process && g.process.versions && g.process.versions.node) {
        const v = g.process.versions;
        return v.bun ? 'Bun ' + v.bun + ' (JavaScriptCore' + (v.webkit ? ', WebKit ' + v.webkit : '') + ')' : 'Node ' + g.process.version + ', V8 ' + v.v8;
    }
    if (g.navigator && g.navigator.userAgent) return g.navigator.userAgent;
    if (typeof g.getBuildConfiguration === 'function') return 'SpiderMonkey shell';
    return 'unknown';
}
export function run(reps) {
    const out = [];
    for (let r = 0; r < reps; r++) {
        const t0 = Date.now(), tiles = {};
        for (const k of TILES) tiles[k.name] = sha256(tileBytes(T.makeTile(RECIPE, SEED, SRC, k)));
        const t1 = Date.now(), points = sha256(f64Bytes(pointValues(T))), bounds = sha256(f64Bytes(boundValues(T)));
        const t2 = Date.now(), surface = sha256(f64Bytes(surfaceValues(T))), smooth = sha256(smoothValues(T));   // SC8: NG-47 and NG-48
        out.push({ tiles, points, bounds, surface, smooth, ms: { tiles: t1 - t0, points: t2 - t1, surface: Date.now() - t2 } });
    }
    return { format: T.TERRAIN_FORMAT, engine: engineName(), reps: out };
}
`;

const CITY_ENTRY = `
import * as city from '../dist/city.js';
import * as F from './fixtures/city-fixtures.mjs';
import { sha256 } from './fixtures/sha256.mjs';
${TERRAIN_ENTRY.slice(TERRAIN_ENTRY.indexOf('function engineName()'), TERRAIN_ENTRY.indexOf('export function run'))}
export function run(reps) {
    const out = [];
    for (let r = 0; r < reps; r++) {
        const t0 = Date.now(), columns = {};
        for (const fx of [F.windingFixture(), F.streetFixture()]) {
            const layout = F.makeLayout(city, fx);
            for (const c of F.columnsOf(F.SITES)) {
                const v = F.columnValues(layout, c, fx.L), b = new Uint8Array(v.records.length + v.extra.length);
                b.set(v.records); b.set(v.extra, v.records.length);
                columns[fx.name + '/' + c.x + ',' + c.z] = sha256(b);
            }
        }
        out.push({ columns, ms: { columns: Date.now() - t0 } });
    }
    return { format: city.LAYOUT_FORMAT, engine: engineName(), reps: out };
}
`;
// DH2 of docs/city-district-design.md §9: the district layout's DH1 answers over its 24 columns, and G2's lots, buildings
// and terraces over 12 of them, the same way; and YH2 of docs/city-deck-design.md §9: Y1's decks and Y2's halls,
// open-topped and roofed, over the same 12. A layout at a time, let go once read: each keeps every district it makes.
const DISTRICT_ENTRY = `
import * as city from '../dist/city.js';
import * as D from './fixtures/district-fixtures.mjs';
import { sha256 } from './fixtures/sha256.mjs';
${TERRAIN_ENTRY.slice(TERRAIN_ENTRY.indexOf('function engineName()'), TERRAIN_ENTRY.indexOf('export function run'))}
export function run(reps) {
    const out = [];
    for (let r = 0; r < reps; r++) {
        const t0 = Date.now(), columns = {};
        const each = (prefix, cols, ...recipe) => { const l = D.makeDistricts(city, ...recipe); for (const c of cols) columns[prefix + c.x + ',' + c.z] = D.columnHash(l, c, sha256); };
        each('', D.COLUMNS);
        each('lots/', D.LOTS_COLUMNS, D.lotsRecipe());
        each('decks/', D.LOTS_COLUMNS, D.decksRecipe());
        each('halls/', D.LOTS_COLUMNS, D.hallsRecipe());
        each('roofed/', D.LOTS_COLUMNS, D.roofedRecipe());
        out.push({ columns, ms: { columns: Date.now() - t0 } });
    }
    return { format: city.DISTRICT_FORMAT, engine: engineName(), reps: out };
}
`;
const ENTRY = SUITE === 'city' ? CITY_ENTRY : SUITE === 'district' ? DISTRICT_ENTRY : TERRAIN_ENTRY;

async function bundle() {
    const r = await build({
        stdin: { contents: ENTRY, resolveDir: here, sourcefile: 'eh2-entry.js', loader: 'js' }, bundle: true, format: 'iife',
        globalName: '__EH2__', target: 'es2020', platform: 'neutral', write: false, logLevel: 'silent', charset: 'utf8',
    });
    const text = r.outputFiles[0].text;
    return { text, sha: createHash('sha256').update(text).digest('hex') };
}

function writeHosts(text) {
    writeFileSync(join(OUT, 'payload.js'), text);
    writeFileSync(join(OUT, 'host-node.js'), `${text}\nprocess.stdout.write(JSON.stringify(__EH2__.run(${REPS})));\n`);
    writeFileSync(join(OUT, 'host-sm.js'), `${text}\nprint(JSON.stringify(__EH2__.run(${REPS})));\n`);
    writeFileSync(join(OUT, 'page.html'), `<!doctype html><meta charset="utf-8"><title>EH2</title>
<script src="payload.js"></script>
<script>
setTimeout(async () => {
    let body, path = '/result';
    try { body = JSON.stringify(__EH2__.run(${REPS})); } catch (e) { body = String((e && e.stack) || e); path = '/error'; }
    await fetch(path, { method: 'POST', body });
}, 0);
</script>`);
}

// ---------------------------------------------------------------------------------------------------------------
// Running engines
// ---------------------------------------------------------------------------------------------------------------
function runShell(name, spec) {
    return new Promise(done => {
        const outPath = join(OUT, `${name}.raw`), fd = openSync(outPath, 'w'), t0 = Date.now();
        const child = spawn(spec.exe, [...spec.args, join(OUT, spec.shell === 'sm' ? 'host-sm.js' : 'host-node.js')],
            { cwd: OUT, env: { ...process.env, ...(spec.env ?? {}) }, stdio: ['ignore', fd, 'pipe'] });
        let stderr = '', finished = false;
        child.stderr.on('data', d => { stderr = (stderr + d).slice(-4000); });
        const timer = setTimeout(() => kill(child), TIMEOUT_MS);
        const finish = (code, extra = '') => {
            if (finished) return;                    // 'error' and 'close' can both arrive
            finished = true;
            clearTimeout(timer);
            closeSync(fd);
            const text = readFileSync(outPath, 'utf8');
            rmSync(outPath, { force: true });
            done({ code, ms: Date.now() - t0, stderr: stderr + extra, text });
        };
        child.on('error', e => finish(2, String(e)));
        child.on('close', code => finish(code));
    });
}

function kill(child) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else child.kill('SIGKILL');
}

function runBrowser(name, spec) {
    return new Promise(done => {
        const t0 = Date.now(), profile = mkdtempSync(join(tmpdir(), `eh2-${name}-`));
        let child = null, finished = false;
        const finish = r => {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            if (child) kill(child);
            server.close();
            setTimeout(() => rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 }), 1500);
            done({ ms: Date.now() - t0, ...r });
        };
        const server = createServer((req, res) => {
            if (req.method === 'POST') {
                const chunks = [];
                req.on('data', c => chunks.push(c));
                req.on('end', () => {
                    res.end('ok');
                    const text = Buffer.concat(chunks).toString('utf8');
                    finish(req.url === '/result' ? { code: 0, text, stderr: '' } : { code: 1, text: '', stderr: text });
                });
                return;
            }
            const path = join(OUT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, ''));
            if (!path.startsWith(OUT) || !existsSync(path)) { res.statusCode = 404; res.end(); return; }
            res.setHeader('Content-Type', { '.html': 'text/html', '.js': 'text/javascript' }[extname(path)] ?? 'application/octet-stream');
            res.end(readFileSync(path));
        });
        const timer = setTimeout(() => finish({ code: 2, text: '', stderr: `no result within ${TIMEOUT_MS / 1000} s` }), TIMEOUT_MS);
        server.listen(0, '127.0.0.1', () => {
            const url = `http://127.0.0.1:${server.address().port}/page.html`;
            const args = spec.browser === 'firefox'
                ? ['-headless', '-no-remote', '-profile', profile, url]
                : ['--headless=new', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions',
                    '--disable-background-networking', '--disable-component-update', '--disable-sync',
                    '--disable-features=Translate,OptimizationHints', ...spec.args, url];
            child = spawn(spec.exe, args, { stdio: 'ignore' });
            child.on('error', e => finish({ code: 2, text: '', stderr: String(e) }));
        });
    });
}

// ---------------------------------------------------------------------------------------------------------------
// Comparing with the goldens
// ---------------------------------------------------------------------------------------------------------------
function judge(result) {
    const problems = [];
    if (SUITE !== 'terrain') {
        if (result.format !== GOLDENS.format) problems.push(`format ${result.format}, the goldens' ${GOLDENS.format}`);
        if (!Array.isArray(result.reps) || result.reps.length !== REPS) problems.push(`${result.reps?.length ?? 0} repetitions of ${REPS}`);
        const names = Object.keys(GOLDENS.columns);
        (result.reps ?? []).forEach((rep, r) => {
            const differ = names.filter(n => rep.columns?.[n] !== GOLDENS.columns[n]);
            if (differ.length) problems.push(`repetition ${r + 1}: ${differ.length} of ${names.length} columns differ (${differ.slice(0, 4).join(', ')}${differ.length > 4 ? ', …' : ''})`);
        });
        return problems;
    }
    if (result.format !== GOLDENS.format) problems.push(`format ${result.format}, the goldens' ${GOLDENS.format}`);
    if (!Array.isArray(result.reps) || result.reps.length !== REPS) problems.push(`${result.reps?.length ?? 0} repetitions of ${REPS}`);
    (result.reps ?? []).forEach((rep, r) => {
        const differ = TILES.filter(k => rep.tiles[k.name] !== GOLDENS.tiles[k.name]).map(k => k.name);
        if (differ.length) problems.push(`repetition ${r + 1}: ${differ.length} of ${TILES.length} tiles differ (${differ.slice(0, 4).join(', ')}${differ.length > 4 ? ', …' : ''})`);
        if (rep.points !== GOLDENS.points) problems.push(`repetition ${r + 1}: the f64 point heights differ`);
        if (rep.bounds !== GOLDENS.bounds) problems.push(`repetition ${r + 1}: the column bounds differ`);
        if (rep.surface !== GOLDENS.surface) problems.push(`repetition ${r + 1}: the surface query's answers differ`);
        if (rep.smooth !== GOLDENS.smooth) problems.push(`repetition ${r + 1}: the smooth fixtures differ (SC8)`);
    });
    return problems;
}

// ---------------------------------------------------------------------------------------------------------------
const selfFails = await selfTests();
if (selfFails.length) { console.error(`terrain-engines: self-tests failed: ${selfFails.join('; ')}`); process.exit(2); }
const b = await bundle();
writeHosts(b.text);
console.log(`${TEST}: bundle ${b.text.length} B (sha256 ${b.sha.slice(0, 16)}), ${REPS} repetitions an engine, out ${OUT}`);

const runs = {};
for (const name of wanted) {
    const spec = ENGINES[name];
    if (!spec.exe) {
        runs[name] = { status: 'not found', asked: Boolean(named) };
        console.log(`  ${name.padEnd(15)} not found${named ? ' (asked for: fails the run)' : ''}`);
        continue;
    }
    process.stdout.write(`  ${name.padEnd(15)} `);
    const r = spec.browser ? await runBrowser(name, spec) : await runShell(name, spec);
    let result = null, problems;
    try { result = JSON.parse(r.text); problems = judge(result); } catch { problems = [`no result (exit ${r.code}): ${(r.stderr || r.text || '').trim().slice(-600)}`]; }
    runs[name] = { status: problems.length ? 'differs' : 'equal', exe: spec.exe, args: [...spec.args, ...Object.entries(spec.env ?? {}).map(([k, v]) => `${k}=${v}`)],
        engine: result?.engine, ms: r.ms, timings: result?.reps?.map(rep => rep.ms), problems };
    if (result) writeFileSync(join(OUT, `${name}.json`), JSON.stringify(result, null, 2));
    const warm = result?.reps?.at(-1)?.ms;
    console.log(problems.length ? `DIFFERS: ${problems.join('; ')}` : `equal  (${result.engine}; ${(r.ms / 1000).toFixed(1)} s; warm: ${SUITE !== 'terrain' ? `columns ${warm.columns} ms` : `tiles ${warm.tiles} ms, points ${warm.points} ms, surface ${warm.surface} ms`})`);
}

const ran = Object.values(runs).filter(r => r.status === 'equal' || r.status === 'differs');
const bad = Object.entries(runs).filter(([, r]) => r.status === 'differs' || (r.status === 'not found' && r.asked));
writeFileSync(join(OUT, 'results.json'), JSON.stringify({ suite: SUITE, bundleSha: b.sha, reps: REPS, goldens: GOLDEN_FILE, runs }, null, 2));
const rows = Object.entries(runs).map(([name, r]) => `| ${name} | ${r.engine ?? ''} | ${r.status}${r.problems?.length ? ': ' + r.problems.join('; ') : ''} | ${r.ms ? (r.ms / 1000).toFixed(1) + ' s' : ''} |`);
writeFileSync(join(OUT, 'summary.md'), [`# ${TEST}, null-graph/${SUITE} in each engine`, '', `Bundle sha256 \`${b.sha}\`, ${REPS} repetitions an engine, against \`${GOLDEN_FILE}\` (${SUITE === 'city' ? 'records, stamps, bounds and covers over both fixtures\' 24 columns' : SUITE === 'district' ? 'the district layout\'s records, roads, stamps, covers, bounds and districts over 24 columns, G2\'s lots, buildings and terraces over 12 of them, and Y1\'s decks and Y2\'s halls, open-topped and roofed, over the same 12' : '26 tiles, the f64 point heights, the column bounds, the surface answers'}).`, '',
    '| Run | Engine | Against the goldens | Time |', '|---|---|---|---|', ...rows, ''].join('\n'));
if (!ran.length) { console.log(`${TEST}: no engine ran.`); process.exit(2); }
console.log(bad.length ? `${TEST}: FAILED (${bad.map(([n]) => n).join(', ')}).` : `${TEST}: ${ran.length} of ${wanted.length} runs equal the goldens${ran.length < wanted.length ? '; the rest were not found' : ''}.`);
process.exit(bad.length ? 1 : 0);
