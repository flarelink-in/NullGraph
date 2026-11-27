// Spike S10 of docs/terrain-design.md (E0.1; the analysis's §8): determinism across JavaScript engines.
//
//   node test/spikes/terrain/s10/run.mjs [--engines node,node-jitless,chrome,chrome-jitless,edge,sm,sm-interp,bun,bun-nojit,firefox]
//        [--reps 2] [--portfolio <dir>] [--out <dir> | --into <dir>] [--analyze <dir>] [--timeout 900]
//        [--sm <js.exe>] [--bun <bun.exe>] [--chrome <path>] [--edge <path>] [--firefox <path>]
//
// It bundles payload.js (with the portfolio's src/scene/layout.ts, as it is) into one classic script, runs it in each
// engine, and compares:
//   W1  every allowed operation against an exact BigInt reference (reference.mjs): correct rounding, not agreement
//   W2  each implementation-approximated function and ** between engines: how many results differ, by how many ulps
//   W3  the portfolio's ground as it is between engines: tiles (f64 and f32) and the mesh it draws
//   W4  the exact candidate and the portfolio's exact port: every engine and every repetition must give the same bytes;
//       shared samples of tile pairs (I3); the port's distance from the portfolio's ground
// Engines: the shells write their JSON to stdout; the pages POST it to a local server. Every engine is optional: one
// that is not found is reported as not run. `--into <dir>` adds engines to an earlier run (the bundle must match);
// `--analyze <dir>` only compares what a directory holds. A measurement: it exits 0 unless it could not run at all.
//
// Results: <out>/results.json (no raw bytes), <out>/summary.md, and <out>/<engine>.json (each engine's raw output).

import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import * as REF from './reference.mjs';
import * as V from './vectors.js';
import { S10_RECIPE, S10_TILES, S10_PAIRS, PORTFOLIO_TILES } from './fixtures.js';
import { sha256 } from '../lib/sha256.js';
import { murmur3Bytes } from '../lib/hash.js';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../../..');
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
    'bun': { exe: PATHS.bun, shell: 'node', args: [] },
    'bun-nojit': { exe: PATHS.bun, shell: 'node', args: [], env: { BUN_JSC_useJIT: '0' } },
    'sm': { exe: PATHS.sm, shell: 'sm', args: [] },
    'sm-interp': { exe: PATHS.sm, shell: 'sm', args: ['--no-blinterp', '--no-baseline', '--no-ion'] },
    'chrome': { exe: PATHS.chrome, browser: 'chromium', args: [] },
    'chrome-jitless': { exe: PATHS.chrome, browser: 'chromium', args: ['--js-flags=--jitless'] },
    'edge': { exe: PATHS.edge, browser: 'chromium', args: [] },
    'firefox': { exe: PATHS.firefox, browser: 'firefox', args: [] },
};

const ANALYZE = option('analyze');
const INTO = option('into');
const OUT = resolve(ANALYZE ?? INTO ?? option('out', join(here, 'out', new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19))));
const REPS = Number(option('reps', 2));
const TIMEOUT_MS = Number(option('timeout', 900)) * 1000;
const PORTFOLIO = resolve(option('portfolio', resolve(repo, '..', 'vikaskumarsingh.com')));
const wanted = option('engines') ? option('engines').split(',').map(s => s.trim()).filter(Boolean) : Object.keys(ENGINES);
for (const e of wanted) if (!ENGINES[e]) { console.error(`s10: unknown engine ${e}; known: ${Object.keys(ENGINES).join(', ')}.`); process.exit(2); }
mkdirSync(OUT, { recursive: true });

// ---------------------------------------------------------------------------------------------------------------
// Self-tests: the pieces the comparison trusts
// ---------------------------------------------------------------------------------------------------------------
function selfTests() {
    const fails = [];
    for (const n of [0, 1, 3, 55, 56, 63, 64, 65, 119, 1000, 100003]) {
        const b = randomBytes(n);
        if (sha256(new Uint8Array(b)) !== createHash('sha256').update(b).digest('hex')) fails.push(`sha256 of ${n} bytes`);
    }
    const known = [
        [REF.sqrt(2), 1.4142135623730951], [REF.fround(0.1), 0.10000000149011612], [REF.add(0.1, 0.2), 0.30000000000000004],
        [REF.round(0.49999999999999994), 0], [REF.round(-0.5), -0], [REF.round(2.5), 3], [REF.round(-2.5), -2],
        [REF.parseDecimal('0.1'), 0.1], [REF.mul(1e308, 10), Infinity], [REF.div(1, 3), 0.3333333333333333],
        [REF.mod(5.5, 2), 1.5], [REF.mod(-5.5, 2), -1.5], [REF.fround(3.4028235677973366e38), Infinity],
        [REF.fround(3.4028235677973362e38), 3.4028234663852886e38], [REF.bigToNumber((1n << 53n) + 1n), 9007199254740992],
        [REF.toInt32(4294967297), 1], [REF.toInt32(-1.5), -1], [REF.imul(0xffffffff, 5), -5], [REF.clz32(1), 31],
        [REF.floor(-0.5), -1], [REF.ceil(-0.5), -0], [REF.trunc(-0.5), -0], [REF.sqrt(-0), -0],
        [REF.fround(REF.fromBits(873n << 52n)), 0],     // 2^−150, half the least f32 subnormal: a tie, to even (0)
    ];
    known.forEach(([got, want], k) => { if (!Object.is(got, want)) fails.push(`reference fact ${k}: got ${got}, want ${want}`); });
    selfTestCount = known.length;
    return fails;
}
let selfTestCount = 0;

// ---------------------------------------------------------------------------------------------------------------
// The bundle and its hosts
// ---------------------------------------------------------------------------------------------------------------
async function bundle() {
    const layout = join(PORTFOLIO, 'src/scene/layout.ts');
    if (!existsSync(layout)) throw new Error(`s10: the portfolio's layout.ts is not at ${layout} (pass --portfolio <dir>).`);
    const r = await build({
        entryPoints: [join(here, 'payload.js')], bundle: true, format: 'iife', globalName: '__S10__', target: 'es2020',
        platform: 'neutral', write: false, alias: { '@portfolio/layout': layout }, logLevel: 'silent', charset: 'utf8',
    });
    const text = r.outputFiles[0].text;
    const git = spawnSync('git', ['-C', PORTFOLIO, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
    const dirty = spawnSync('git', ['-C', PORTFOLIO, 'status', '--porcelain', '--', 'src/scene/layout.ts', 'src/scene/noise.ts'], { encoding: 'utf8' });
    return { text, sha: createHash('sha256').update(text).digest('hex'), portfolio: { dir: PORTFOLIO, head: git.stdout.trim(), dirty: dirty.stdout.trim() } };
}

function writeHosts(b) {
    const cfg = JSON.stringify({ reps: REPS });
    writeFileSync(join(OUT, 'payload.js'), b.text);
    writeFileSync(join(OUT, 'host-node.js'), `${b.text}\nprocess.stdout.write(JSON.stringify(__S10__.run(${cfg})));\n`);
    writeFileSync(join(OUT, 'host-sm.js'), `${b.text}\nprint(JSON.stringify(__S10__.run(${cfg})));\n`);
    writeFileSync(join(OUT, 'page.html'), `<!doctype html><meta charset="utf-8"><title>S10</title>
<script src="payload.js"></script>
<script>
setTimeout(async () => {
    let body, path = '/result';
    try { body = JSON.stringify(__S10__.run(${cfg})); } catch (e) { body = String((e && e.stack) || e); path = '/error'; }
    await fetch(path, { method: 'POST', body });
}, 0);
</script>`);
}

// ---------------------------------------------------------------------------------------------------------------
// Running engines
// ---------------------------------------------------------------------------------------------------------------
function runShell(name, spec) {
    return new Promise(resolveRun => {
        const file = join(OUT, spec.shell === 'sm' ? 'host-sm.js' : 'host-node.js');
        const outPath = join(OUT, `${name}.raw`);
        const fd = openSync(outPath, 'w');
        const t0 = Date.now();
        const child = spawn(spec.exe, [...spec.args, file], { cwd: OUT, env: { ...process.env, ...(spec.env ?? {}) }, stdio: ['ignore', fd, 'pipe'] });
        let stderr = '';
        child.stderr.on('data', d => { stderr = (stderr + d).slice(-4000); });
        const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
        child.on('close', code => {
            clearTimeout(timer);
            closeSync(fd);
            resolveRun({ code, ms: Date.now() - t0, stderr, text: readFileSync(outPath, 'utf8') });
            rmSync(outPath, { force: true });
        });
    });
}

function kill(child) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else child.kill('SIGKILL');
}

function runBrowser(name, spec) {
    return new Promise(resolveRun => {
        const t0 = Date.now();
        let child = null, done = false;
        const profile = mkdtempSync(join(tmpdir(), `s10-${name}-`));
        const finish = r => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            if (child) kill(child);
            server.close();
            setTimeout(() => rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 }), 1500);
            resolveRun({ ms: Date.now() - t0, ...r });
        };
        const server = createServer((req, res) => {
            if (req.method === 'POST') {
                const chunks = [];
                req.on('data', c => chunks.push(c));
                req.on('end', () => {
                    res.end('ok');
                    const text = Buffer.concat(chunks).toString('utf8');
                    finish(req.url === '/result' ? { code: 0, text } : { code: 1, text: '', stderr: text });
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
            let args;
            if (spec.browser === 'firefox') {
                writeFileSync(join(profile, 'user.js'), ['browser.shell.checkDefaultBrowser', 'datareporting.policy.dataSubmissionEnabled',
                    'toolkit.telemetry.reportingpolicy.firstRun', 'browser.aboutwelcome.enabled']
                    .map(p => `user_pref("${p}", false);`).join('\n'));
                args = ['-headless', '-no-remote', '-profile', profile, url];
            } else {
                args = ['--headless=new', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
                    '--disable-extensions', '--disable-background-networking', '--disable-component-update', '--disable-sync',
                    '--disable-features=Translate,OptimizationHints', ...spec.args, url];
            }
            child = spawn(spec.exe, args, { stdio: 'ignore' });
            child.on('error', e => finish({ code: 2, text: '', stderr: String(e) }));
        });
    });
}

// ---------------------------------------------------------------------------------------------------------------
// Comparing
// ---------------------------------------------------------------------------------------------------------------
const f64s = b64 => { const buf = Buffer.from(b64, 'base64'); const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength); return Float64Array.from({ length: buf.length / 8 }, (_, k) => dv.getFloat64(k * 8, true)); };
const f32s = b64 => { const buf = Buffer.from(b64, 'base64'); const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength); return Float64Array.from({ length: buf.length / 4 }, (_, k) => dv.getFloat32(k * 4, true)); };
const u32s = b64 => { const buf = Buffer.from(b64, 'base64'); const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength); return Array.from({ length: buf.length / 4 }, (_, k) => dv.getUint32(k * 4, true)); };
const same = (a, b) => (a !== a && b !== b) || Object.is(a, b);
const f32ulps = (a, b) => {
    const dv = new DataView(new ArrayBuffer(4));
    const ord = x => { dv.setFloat32(0, x); const v = dv.getUint32(0); return v & 0x80000000 ? -(v & 0x7fffffff) : v; };
    return Math.abs(ord(a) - ord(b));
};

/** Elementwise comparison of two arrays: how many differ, the largest distance in ulps, and the first few. */
function diff(a, b, inputs, ulpsOf = (x, y) => Number(REF.ulps(x, y))) {
    let n = 0, worst = 0;
    const examples = [];
    for (let k = 0; k < a.length; k++) {
        if (same(a[k], b[k])) continue;
        n++;
        const u = ulpsOf(a[k], b[k]);
        if (u < 0 || u > worst) worst = u < 0 ? Infinity : Math.max(worst, u);
        if (examples.length < 4) examples.push({ k, input: inputs ? inputs(k) : undefined, a: a[k], b: b[k], ulps: u });
    }
    return { n, worst, examples };
}

/** Groups engines whose arrays are identical; then the differences between each group and the first. */
function agreement(names, arrays, inputs, ulpsOf) {
    const groups = [];
    for (const e of names) {
        const g = groups.find(gr => diff(arrays[gr[0]], arrays[e], null, ulpsOf).n === 0);
        if (g) g.push(e); else groups.push([e]);
    }
    const versus = groups.slice(1).map(gr => ({ group: gr, ...diff(arrays[groups[0][0]], arrays[gr[0]], inputs, ulpsOf) }));
    return { groups, versus };
}

const W1_REF = {
    sqrt: I => I.sqrt.map(REF.sqrt), fround: I => I.fround.map(REF.fround), dataviewF32: I => I.fround.map(REF.fround),
    f32array: I => I.fround.map(REF.fround),
    add: I => I.pairA.map((a, k) => REF.add(a, I.pairB[k])), sub: I => I.pairA.map((a, k) => REF.sub(a, I.pairB[k])),
    mul: I => I.pairA.map((a, k) => REF.mul(a, I.pairB[k])), div: I => I.pairA.map((a, k) => REF.div(a, I.pairB[k])),
    mod: I => I.pairA.map((a, k) => REF.mod(a, I.pairB[k])), min: I => I.pairA.map((a, k) => REF.min(a, I.pairB[k])),
    max: I => I.pairA.map((a, k) => REF.max(a, I.pairB[k])),
    floor: I => I.rounding.map(REF.floor), ceil: I => I.rounding.map(REF.ceil), trunc: I => I.rounding.map(REF.trunc),
    round: I => I.rounding.map(REF.round), abs: I => I.rounding.map(REF.abs), sign: I => I.rounding.map(REF.sign),
    toInt32: I => I.int32.map(REF.toInt32), toUint32: I => I.int32.map(REF.toUint32), clz32: I => I.int32.map(REF.clz32),
    imul: I => I.int32.map((x, k) => REF.imul(x, I.int32[(k * 7 + 3) % I.int32.length])),
    bigToNumber: I => Float64Array.from(I.bigints, REF.bigToNumber),
    numberOfString: I => Float64Array.from(I.decimals, REF.parseDecimal), parseFloat: I => Float64Array.from(I.decimals, REF.parseDecimal),
    jsonParse: I => Float64Array.from(I.decimals, REF.parseDecimal),
};
const W1_INPUT = {
    sqrt: I => k => I.sqrt[k], fround: I => k => I.fround[k], dataviewF32: I => k => I.fround[k], f32array: I => k => I.fround[k],
    add: I => k => [I.pairA[k], I.pairB[k]], sub: I => k => [I.pairA[k], I.pairB[k]], mul: I => k => [I.pairA[k], I.pairB[k]],
    div: I => k => [I.pairA[k], I.pairB[k]], mod: I => k => [I.pairA[k], I.pairB[k]], min: I => k => [I.pairA[k], I.pairB[k]],
    max: I => k => [I.pairA[k], I.pairB[k]], floor: I => k => I.rounding[k], ceil: I => k => I.rounding[k],
    trunc: I => k => I.rounding[k], round: I => k => I.rounding[k], abs: I => k => I.rounding[k], sign: I => k => I.rounding[k],
    toInt32: I => k => I.int32[k], toUint32: I => k => I.int32[k], clz32: I => k => I.int32[k],
    imul: I => k => [I.int32[k], I.int32[(k * 7 + 3) % I.int32.length]], bigToNumber: I => k => String(I.bigints[k]).slice(0, 40),
    numberOfString: I => k => I.decimals[k].slice(0, 48), parseFloat: I => k => I.decimals[k].slice(0, 48), jsonParse: I => k => I.decimals[k].slice(0, 48),
};
const MURMUR3_PUBLISHED = [0x00000000, 0x514e28b7, 0x81f16f39, 0x76293b50, 0xf55b516b, 0x2362f9de, 0x7e4a8634, 0xa0f7b07a,
    0x72661cf4, 0x2362f9de, 0x85f0b427, 0x30f4c306, 0x514e28b7, 0xfaf6cdb3, 0x2fa826cd];

function analyze(raw, bundleInfo, selfFails) {
    const names = Object.keys(raw);
    const I = V.buildInputs();
    const inputsSha = sha256(asciiBytes(V.inputsText(I, arr => Buffer.from(packLE(arr)).toString('hex'))));
    const res = { names, inputsSha, inputsAgree: Object.fromEntries(names.map(e => [e, raw[e].inputs === inputsSha])), selfTests: selfFails };

    // W1
    res.w1 = {};
    for (const op of Object.keys(W1_REF)) {
        const want = W1_REF[op](I), inputs = W1_INPUT[op](I);
        res.w1[op] = { vectors: want.length, engines: Object.fromEntries(names.map(e => [e, diff(want, f64s(raw[e].w1[op]), inputs)])) };
    }
    res.w1.bigOps = { engines: Object.fromEntries(names.map(e => [e, raw[e].w1.bigOps])) };
    const big = [];
    for (const b of I.bigints) big.push(BigInt.asUintN(128, b).toString(16), BigInt.asIntN(64, b).toString(16), (b >> 7n).toString(16),
        (b / 12345n).toString(16), (b % 12345n).toString(16), (-b >> 3n).toString(16), (b * b - 3n * b).toString(16));
    res.w1.bigOps.node = sha256(asciiBytes(big.join(',')));

    // W2
    res.w2 = {};
    const w2Inputs = {
        ...Object.fromEntries(V.W2_UNARY.map(([f]) => [f, k => I.unary[f][k]])),
        pow: k => [I.binary.pow[0][k], I.binary.pow[1][k]], powOperator: k => [I.binary.pow[0][k], I.binary.pow[1][k]],
        atan2: k => [I.binary.atan2[0][k], I.binary.atan2[1][k]], hypot2: k => [I.binary.hypot[0][k], I.binary.hypot[1][k]],
        hypot3: k => [I.binary.hypot[0][k], I.binary.hypot[1][k], I.binary.hypot[2][k]], sqrtOfSum: k => [I.binary.hypot[0][k], I.binary.hypot[1][k]],
        square: k => I.powInt[k], squareMul: k => I.powInt[k], cube: k => I.powInt[k], cubeMul: k => I.powInt[k],
    };
    for (const f of Object.keys(w2Inputs)) {
        const arrays = Object.fromEntries(names.map(e => [e, f64s(raw[e].w2[f])]));
        res.w2[f] = { inputs: arrays[names[0]].length, ...agreement(names, arrays, w2Inputs[f]) };
    }
    // within each engine: ** against Math.pow, x ** 2 against x * x, |x| ** 3 against a·a·a
    res.w2within = Object.fromEntries(names.map(e => {
        const w = raw[e].w2, d = (p, q) => diff(f64s(w[p]), f64s(w[q]), k => I.powInt[k]).n;
        return [e, { powOperatorVsPow: diff(f64s(w.pow), f64s(w.powOperator)).n, squareVsMul: d('square', 'squareMul'), cubeVsMul: d('cube', 'cubeMul'), hypot2VsSqrt: diff(f64s(w.hypot2), f64s(w.sqrtOfSum)).n }];
    }));

    // W3: the portfolio as it is
    const rep0 = e => raw[e].w3.reps[0];
    res.w3 = { tiles: PORTFOLIO_TILES.map((t, q) => {
        const a64 = Object.fromEntries(names.map(e => [e, f64s(rep0(e).tilesF64[q])]));
        const a32 = Object.fromEntries(names.map(e => [e, a64[e].map(Math.fround)]));
        return { tile: t.join('/'), samples: a64[names[0]].length, f64: agreement(names, a64), f32: agreement(names, a32, null, f32ulps) };
    }) };
    const terr = Object.fromEntries(names.map(e => [e, f32s(rep0(e).terrainF32)]));
    res.w3.terrain = { floats: terr[names[0]].length, vertices: rep0(names[0]).terrainVertices, sha: Object.fromEntries(names.map(e => [e, rep0(e).terrain])), ...agreement(names, terr, k => ['x', 'y', 'z', 'nx', 'ny', 'nz', 'u', 'v'][k % 8] + `@${k >> 3}`, f32ulps) };
    res.w3.terrainByAttribute = res.w3.terrain.versus.map(v => {
        const a = terr[names[0]], b = terr[v.group[0]], by = {};
        for (let k = 0; k < a.length; k++) if (!same(a[k], b[k])) { const at = ['x', 'y', 'z', 'nx', 'ny', 'nz', 'u', 'v'][k % 8]; by[at] = (by[at] ?? 0) + 1; }
        return { group: v.group, by };
    });

    // W4: the exact candidate and the port
    res.w4 = {};
    const r4 = e => raw[e].w4.reps[0];
    res.w4.tiles = S10_TILES.map((t, q) => ({ tile: t.name, stamps: r4(names[0]).tiles[q].stamps, f64: [...new Set(names.map(e => r4(e).tiles[q].f64))].length === 1,
        f32: [...new Set(names.map(e => r4(e).tiles[q].f32))].length === 1, ny: [...new Set(names.map(e => r4(e).tiles[q].ny))].length === 1,
        min: r4(names[0]).tiles[q].min, max: r4(names[0]).tiles[q].max }));
    res.w4.allTilesIdentical = res.w4.tiles.every(t => t.f64 && t.f32 && t.ny);
    res.w4.pexactIdentical = PORTFOLIO_TILES.every((_, q) => new Set(names.map(e => r4(e).pexact[q].f64)).size === 1);
    res.w4.pexactTerrainIdentical = new Set(names.map(e => r4(e).pexactTerrain)).size === 1;
    res.w4.tileSha = S10_TILES.map((t, q) => ({ tile: t.name, f32: r4(names[0]).tiles[q].f32 }));
    // repetitions within each engine
    res.reps = Object.fromEntries(names.map(e => {
        const w3r = raw[e].w3.reps, w4r = raw[e].w4.reps;
        const key3 = r => JSON.stringify([r.tiles, r.terrain]), key4 = r => JSON.stringify([r.tiles.map(t => [t.f64, t.f32, t.ny]), r.pexact, r.pexactTerrain]);
        return [e, { count: w3r.length, w3: new Set(w3r.map(key3)).size === 1, w4: new Set(w4r.map(key4)).size === 1 }];
    }));
    // shared samples (I3), in each engine's dump
    res.pairs = S10_PAIRS.map(([p, q, what]) => ({ what, a: S10_TILES[p].name, b: S10_TILES[q].name,
        engines: Object.fromEntries(names.map(e => [e, shared(S10_TILES[p], S10_TILES[q], f64s(r4(e).tilesF64[p]), f64s(r4(e).tilesF64[q]))])) }));
    // the port against the portfolio as it is (heights in metres; the mesh in f32)
    res.port = Object.fromEntries(names.map(e => {
        let worst = 0, worstAt = null;
        PORTFOLIO_TILES.forEach((t, q) => {
            const a = f64s(rep0(e).tilesF64[q]), b = f64s(r4(e).pexactF64[q]);
            for (let k = 0; k < a.length; k++) { const d = Math.abs(a[k] - b[k]); if (d > worst) { worst = d; worstAt = `${t.join('/')}#${k}`; } }
        });
        const ta = f32s(rep0(e).terrainF32), tb = f32s(r4(e).pexactTerrainF32);
        let tWorstPos = 0, tWorstN = 0, tDiffer = 0;
        for (let k = 0; k < ta.length; k++) {
            if (!same(ta[k], tb[k])) tDiffer++;
            const d = Math.abs(ta[k] - tb[k]), at = k % 8;
            if (at < 3) tWorstPos = Math.max(tWorstPos, d); else if (at < 6) tWorstN = Math.max(tWorstN, d);
        }
        return [e, { tilesMaxMetres: worst, tilesWorstAt: worstAt, terrainFloatsDiffer: tDiffer, terrainMaxPositionMetres: tWorstPos, terrainMaxNormal: tWorstN }];
    }));
    // checks
    res.checks = Object.fromEntries(names.map(e => {
        const c = raw[e].checks;
        return [e, { pointFunction: c.pointFunction, orderSame: c.order.given === c.order.reversed && c.order.given === c.order.everyStamp,
            duplicateRefused: c.duplicateRefused, murmur3Published: c.murmur3.every((h, k) => h === MURMUR3_PUBLISHED[k]),
            murmur3: c.murmur3.map(h => h.toString(16)), lattice: c.lattice }];
    }));
    res.latticeAgree = new Set(names.map(e => JSON.stringify(raw[e].checks.lattice))).size === 1;
    res.hosts = Object.fromEntries(names.map(e => [e, { host: raw[e].host, timings: raw[e].timings, run: raw[e].run }]));
    res.bundle = bundleInfo;
    return res;
}

function asciiBytes(s) { return Uint8Array.from(s, c => c.charCodeAt(0) & 0xff); }
function packLE(arr) { const out = new Uint8Array(arr.length * 8), dv = new DataView(out.buffer); arr.forEach((v, k) => { if (v !== v) { dv.setUint32(k * 8, 0, true); dv.setUint32(k * 8 + 4, 0x7ff80000, true); } else dv.setFloat64(k * 8, v, true); }); return out; }

/** Every sample two tiles share (their halo rings included), compared bit for bit. Positions in units of L/(256·N). */
function shared(ta, tb, ha, hb) {
    const N = S10_RECIPE.tileQuads, count = N + 3, per = BigInt(256 * N);
    const origin = t => [t.column.x * per + BigInt(t.i * ((256 * N) >> t.level)), t.column.z * per + BigInt(t.j * ((256 * N) >> t.level))];
    const [ax, az] = origin(ta), [bx, bz] = origin(tb), sa = BigInt(256 >> ta.level), sb = BigInt(256 >> tb.level);
    let n = 0, differ = 0;
    for (let b = 0; b < count; b++) {
        for (let a = 0; a < count; a++) {
            const X = ax + BigInt(a - 1) * sa - bx, Z = az + BigInt(b - 1) * sa - bz;
            if (X % sb !== 0n || Z % sb !== 0n) continue;
            const a2 = Number(X / sb) + 1, b2 = Number(Z / sb) + 1;
            if (a2 < 0 || b2 < 0 || a2 >= count || b2 >= count) continue;
            n++;
            if (!Object.is(ha[b * count + a], hb[b2 * count + a2])) differ++;
        }
    }
    return { shared: n, differ };
}

// ---------------------------------------------------------------------------------------------------------------
// The summary
// ---------------------------------------------------------------------------------------------------------------
function summary(res, skipped) {
    const L = [], names = res.names, fmt = n => n.toLocaleString('en-US');
    const cell = d => (d.n === 0 ? '0' : `**${fmt(d.n)}** (≤ ${d.worst === Infinity ? '∞' : fmt(d.worst)} ulp)`);
    L.push(`# S10, determinism across engines — ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`, '');
    L.push('| Engine | Host | Payload ms (inputs, w1, w2, w3.0, w4.0, w3.1, w4.1) | Wall ms |', '|---|---|---|---|');
    for (const e of names) {
        const h = res.hosts[e], t = h.timings;
        const v = h.host.versions;
        const host = h.host.bun ? `Bun ${h.host.bun} (${h.host.bunRevision?.slice(0, 9) ?? ''}, WebKit ${v?.webkit ?? '?'})`
            : v?.node ? `Node ${v.node}, V8 ${v.v8}`
            : h.host.spidermonkey || /spidermonkey-/.test(h.run?.exe ?? '') ? `SpiderMonkey shell of Firefox ${h.run?.exe?.match(/spidermonkey-([\d.]+)/)?.[1] ?? '?'}`
            : h.host.userAgent ?? JSON.stringify(h.host);
        L.push(`| ${e} | ${host}${h.run?.args?.length ? ` (${h.run.args.join(' ')})` : ''} | ${['inputs', 'w1', 'w2', 'w3.0', 'w4.0', 'w3.1', 'w4.1'].map(k => t[k] ?? '–').join(', ')} | ${h.run?.ms ?? '–'} |`);
    }
    if (skipped.length) L.push('', `Not run: ${skipped.map(s => `${s.engine} (${s.why})`).join('; ')}.`);
    L.push('', `Self-tests: ${res.selfTests.length ? res.selfTests.join('; ') : 'all pass'} (SHA-256 against Node's crypto on 11 lengths; ${selfTestCount} facts the BigInt reference must reproduce).`);
    L.push(`Inputs: ${names.every(e => res.inputsAgree[e]) ? 'the same bits in every engine' : 'DIFFER: ' + names.filter(e => !res.inputsAgree[e]).join(', ')} (\`${res.inputsSha.slice(0, 16)}…\`).`);
    L.push(`Bundle: \`${res.bundle.sha.slice(0, 16)}…\`; the portfolio at \`${res.bundle.portfolio.head.slice(0, 12)}\`${res.bundle.portfolio.dirty ? ' (layout.ts or noise.ts modified)' : ''}.`, '');

    L.push('## W1, allowed operations against the exact reference (results that differ from ECMA-262)', '');
    L.push(`| Operation | Vectors | ${names.join(' | ')} |`, `|---|---|${names.map(() => '---').join('|')}|`);
    for (const [op, r] of Object.entries(res.w1)) {
        if (op === 'bigOps') continue;
        L.push(`| ${op} | ${fmt(r.vectors)} | ${names.map(e => cell(r.engines[e])).join(' | ')} |`);
    }
    L.push(`| BigInt operations (asUintN, asIntN, >>, /, %, ×), hash vs Node | — | ${names.map(e => (res.w1.bigOps.engines[e] === res.w1.bigOps.node ? '0' : '**differ**')).join(' | ')} |`, '');

    L.push('## W2, implementation-approximated functions and `**` between engines', '');
    L.push('| Function | Inputs | Engines with identical results | Results that differ from the first group |', '|---|---|---|---|');
    for (const [f, r] of Object.entries(res.w2)) {
        L.push(`| ${f} | ${fmt(r.inputs)} | ${r.groups.map(g => g.join(' = ')).join(' ≠ ')} | ${r.versus.length ? r.versus.map(v => `${v.group[0]}: ${cell(v)}`).join('; ') : '—'} |`);
    }
    L.push('', '| Within one engine | ' + names.join(' | ') + ' |', `|---|${names.map(() => '---').join('|')}|`);
    for (const k of ['powOperatorVsPow', 'squareVsMul', 'cubeVsMul', 'hypot2VsSqrt']) {
        L.push(`| ${{ powOperatorVsPow: '`x ** y` ≠ `Math.pow(x, y)`', squareVsMul: '`x ** 2` ≠ `x * x`', cubeVsMul: '`Math.abs(x) ** 3` ≠ `a * a * a`', hypot2VsSqrt: '`Math.hypot(x, y)` ≠ `Math.sqrt(x*x + y*y)`' }[k]} (of ${fmt(k === 'powOperatorVsPow' || k === 'hypot2VsSqrt' ? res.w2.pow.inputs : res.w2.square.inputs)}) | ${names.map(e => fmt(res.w2within[e][k])).join(' | ')} |`);
    }
    L.push('');

    L.push('## W3, the portfolio\'s ground as it is, between engines', '');
    L.push('| Item | Samples | f64: engines with identical results | f32 (stored) |', '|---|---|---|---|');
    for (const t of res.w3.tiles) {
        L.push(`| tile ${t.tile} | ${fmt(t.samples)} | ${t.f64.groups.map(g => g.join(' = ')).join(' ≠ ')}${t.f64.versus.map(v => ` (${cell(v)})`).join('')} | ${t.f32.groups.map(g => g.join(' = ')).join(' ≠ ')}${t.f32.versus.map(v => ` (${cell(v)})`).join('')} |`);
    }
    const tr = res.w3.terrain;
    L.push(`| the drawn mesh (buildTerrain), ${fmt(tr.vertices)} vertices | ${fmt(tr.floats)} floats | — | ${tr.groups.map(g => g.join(' = ')).join(' ≠ ')}${tr.versus.map(v => ` (${cell(v)})`).join('')} |`, '');
    for (const v of res.w3.terrainByAttribute) L.push(`Mesh floats that differ, ${names[0]} against ${v.group[0]}: ${Object.entries(v.by).map(([k, n]) => `${k} ${fmt(n)}`).join(', ')}.`);
    L.push('');

    L.push('## W4, the exact candidate and the portfolio\'s exact port', '');
    L.push(`- **The candidate's 26 tiles** (13 octaves, six stamps, columns to ±2^63): ${res.w4.allTilesIdentical ? 'the same bytes in every engine' : '**DIFFER**: ' + res.w4.tiles.filter(t => !(t.f64 && t.f32 && t.ny)).map(t => t.tile).join(', ')} (f64 heights, f32 heights, slope cosines).`);
    L.push(`- **The port's tiles:** ${res.w4.pexactIdentical ? 'the same bytes in every engine' : '**DIFFER**'}; **its mesh:** ${res.w4.pexactTerrainIdentical ? 'the same bytes in every engine' : '**DIFFER**'}.`);
    L.push(`- **Repetitions** (${REPS} in each process): ${names.map(e => `${e} ${res.reps[e].w3 && res.reps[e].w4 ? 'same' : '**differ**'}`).join(', ')}.`);
    L.push(`- **The port against the portfolio as it is** (${names[0]}): heights within ${res.port[names[0]].tilesMaxMetres.toExponential(2)} m over the tiles; the mesh's positions within ${res.port[names[0]].terrainMaxPositionMetres.toExponential(2)} m and normals within ${res.port[names[0]].terrainMaxNormal.toExponential(2)}, ${fmt(res.port[names[0]].terrainFloatsDiffer)} of ${fmt(tr.floats)} floats not bit-equal.`, '');
    L.push('| Shared samples (I3) | Tiles | Shared | ' + names.join(' | ') + ' |', `|---|---|---|${names.map(() => '---').join('|')}|`);
    for (const p of res.pairs) L.push(`| ${p.what} | ${p.a} · ${p.b} | ${fmt(p.engines[names[0]].shared)} | ${names.map(e => (p.engines[e].differ ? `**${p.engines[e].differ} differ**` : '0 differ')).join(' | ')} |`);
    L.push('');
    L.push('| Check | ' + names.join(' | ') + ' |', `|---|${names.map(() => '---').join('|')}|`);
    L.push(`| Point function: a tile equals its samples evaluated alone (3 tiles) | ${names.map(e => res.checks[e].pointFunction.map(p => p.differ).join(', ')).join(' | ')} |`);
    L.push(`| Canonical order: reversed source, and every stamp in the world, give the same bytes | ${names.map(e => (res.checks[e].orderSame ? 'yes' : '**no**')).join(' | ')} |`);
    L.push(`| A duplicate stamp id is refused | ${names.map(e => (res.checks[e].duplicateRefused ? 'yes' : '**no**')).join(' | ')} |`);
    L.push(`| MurmurHash3_x86_32 matches 15 published vectors | ${names.map(e => (res.checks[e].murmur3Published ? 'yes' : '**no**')).join(' | ')} |`);
    L.push(`| The lattice hash's reference vectors agree | ${res.latticeAgree ? 'yes, in every engine' : '**no**'} |`, '');
    return L.join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------------------------------------------
const selfFails = selfTests();
if (selfFails.length) console.error(`s10: self-tests failed: ${selfFails.join('; ')}`);

let bundleInfo;
const skipped = [];
if (!ANALYZE) {
    bundleInfo = await bundle();
    const prior = existsSync(join(OUT, 'bundle.json')) ? JSON.parse(readFileSync(join(OUT, 'bundle.json'), 'utf8')) : null;
    if (prior && prior.sha !== bundleInfo.sha) { console.error(`s10: ${OUT} holds a run of another bundle (${prior.sha.slice(0, 12)}); use a new --out.`); process.exit(2); }
    writeFileSync(join(OUT, 'bundle.json'), JSON.stringify({ sha: bundleInfo.sha, portfolio: bundleInfo.portfolio }, null, 2));
    writeHosts(bundleInfo);
    for (const name of wanted) {
        const spec = ENGINES[name];
        if (!spec.exe) { skipped.push({ engine: name, why: 'not found' }); continue; }
        process.stdout.write(`s10: ${name} … `);
        const r = spec.browser ? await runBrowser(name, spec) : await runShell(name, spec);
        let parsed = null;
        try { parsed = r.text ? JSON.parse(r.text) : null; } catch (e) { /* reported below */ }
        if (!parsed || r.code !== 0) {
            console.log(`failed (exit ${r.code}, ${r.ms} ms)${r.stderr ? `\n${r.stderr.trim().split('\n').slice(-6).join('\n')}` : ''}`);
            skipped.push({ engine: name, why: `failed, exit ${r.code}` });
            continue;
        }
        parsed.run = { exe: spec.exe, args: spec.args, env: spec.env ?? null, ms: r.ms, bundle: bundleInfo.sha };
        writeFileSync(join(OUT, `${name}.json`), JSON.stringify(parsed));
        console.log(`${r.ms} ms`);
    }
} else {
    bundleInfo = JSON.parse(readFileSync(join(OUT, 'bundle.json'), 'utf8'));
}

const raw = {};
for (const f of readdirSync(OUT).filter(f => f.endsWith('.json') && !['results.json', 'bundle.json'].includes(f))) {
    const r = JSON.parse(readFileSync(join(OUT, f), 'utf8'));
    if (r.spike !== 'S10') continue;
    if (r.run?.bundle && r.run.bundle !== bundleInfo.sha) { console.error(`s10: ${f} is from another bundle; left out.`); continue; }
    raw[f.slice(0, -5)] = r;
}
const order = Object.keys(ENGINES);
const sorted = Object.fromEntries(Object.keys(raw).sort((a, b) => order.indexOf(a) - order.indexOf(b)).map(k => [k, raw[k]]));
if (!Object.keys(sorted).length) { console.error('s10: no engine produced a result.'); process.exit(1); }
const res = analyze(sorted, bundleInfo, selfFails);
for (const name of Object.keys(ENGINES)) if (!sorted[name] && !skipped.find(s => s.engine === name)) skipped.push({ engine: name, why: 'not in this run' });
writeFileSync(join(OUT, 'results.json'), JSON.stringify({ ...res, skipped }, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2));
const md = summary(res, skipped);
writeFileSync(join(OUT, 'summary.md'), md);
console.log(`\n${md}\ns10: ${OUT}`);
