// S10's work in one engine (docs/terrain-design.md E0.1; the analysis's §8): bundled by run.mjs into one classic
// script that Node, Bun, a SpiderMonkey shell and a page all run unchanged. `run()` returns plain JSON: hashes, and
// for the first repetition the raw little-endian bytes as base64, so the runner can count differing samples.
//
//   W1  the operations the design allows, on adversarial inputs: the runner checks them against exact BigInt references
//   W2  the functions ECMA-262 §21.3.2 calls implementation-approximated, and **: compared between engines
//   W3  the portfolio's ground as it is (its layout.ts bundled from its repository): tiles, and the mesh it draws
//   W4  the exact candidate: the design's lattice noise and stamps over 26 tiles; and the portfolio's ground ported
//       to exact operations (lib/portfolio-exact.js)
//
// W3 and W4 run `reps` times in one process: the first mostly in an engine's interpreter and baseline tiers, later
// ones optimized. Every repetition must give the same bytes.

import * as V from './vectors.js';
import { f32Bits, f32FromBits, packF32, packF64, packU32, base64, limbs128 } from '../lib/bits.js';
import { sha256 } from '../lib/sha256.js';
import { murmur3Bytes, latticeHash } from '../lib/hash.js';
import { makeTile, tileHeights64, heightAt, canonical, listSource, checkRecipe } from '../lib/terrain.js';
import * as PX from '../lib/portfolio-exact.js';
import * as PA from '@portfolio/layout';
import { S10_RECIPE, S10_SEED, S10_STAMPS, S10_TILES, PORTFOLIO_FRAME, PORTFOLIO_TILES, LATTICE_POINTS } from './fixtures.js';

const g = globalThis;
const now = typeof g.performance !== 'undefined' && typeof g.performance.now === 'function'
    ? () => g.performance.now()
    : typeof g.dateNow === 'function' ? () => g.dateNow() : () => Date.now();

const HEX = '0123456789abcdef';
function hex(bytes) {
    const parts = [];
    let s = '';
    for (let i = 0; i < bytes.length; i++) {
        s += HEX[bytes[i] >>> 4] + HEX[bytes[i] & 15];
        if (s.length >= 65536) { parts.push(s); s = ''; }
    }
    parts.push(s);
    return parts.join('');
}
function ascii(s) {
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
    return out;
}
const enc = arr => base64(packF64(arr));
const digest = H => ({ f64: sha256(packF64(H)), f32: sha256(packF32(H)) });

function describeHost() {
    const h = {};
    try { if (g.navigator && g.navigator.userAgent) h.userAgent = g.navigator.userAgent; } catch (e) { /* none */ }
    try { if (typeof g.Bun !== 'undefined') { h.bun = g.Bun.version; h.bunRevision = g.Bun.revision; } } catch (e) { /* none */ }
    try {
        if (typeof g.process !== 'undefined' && g.process.versions) {
            const v = g.process.versions;
            h.versions = { node: v.node, v8: v.v8, bun: v.bun, webkit: v.webkit };
            h.execArgv = g.process.execArgv;
        }
    } catch (e) { /* none */ }
    try {
        if (typeof g.buildConfiguration === 'function') {
            const b = g.buildConfiguration();
            h.spidermonkey = { debug: b.debug, 'x64': b.x64, 'arm64': b.arm64, 'windows': b.windows };
        }
    } catch (e) { /* none */ }
    return h;
}

// ----------------------------------------------------------------------------------------------------------------
// W1: the allowed operations
// ----------------------------------------------------------------------------------------------------------------
function w1(I) {
    const o = {}, A = I.pairA, B = I.pairB, n = A.length;
    const pair = f => { const out = new Float64Array(n); for (let k = 0; k < n; k++) out[k] = f(A[k], B[k]); return out; };
    o.sqrt = enc(I.sqrt.map(x => Math.sqrt(x)));
    o.fround = enc(I.fround.map(x => Math.fround(x)));
    o.dataviewF32 = enc(I.fround.map(x => f32FromBits(f32Bits(x))));
    o.f32array = enc(Float64Array.from(new Float32Array(I.fround)));
    o.add = enc(pair((a, b) => a + b));
    o.sub = enc(pair((a, b) => a - b));
    o.mul = enc(pair((a, b) => a * b));
    o.div = enc(pair((a, b) => a / b));
    o.mod = enc(pair((a, b) => a % b));
    o.min = enc(pair((a, b) => Math.min(a, b)));
    o.max = enc(pair((a, b) => Math.max(a, b)));
    const R = I.rounding;
    o.floor = enc(R.map(x => Math.floor(x)));
    o.ceil = enc(R.map(x => Math.ceil(x)));
    o.trunc = enc(R.map(x => Math.trunc(x)));
    o.round = enc(R.map(x => Math.round(x)));
    o.abs = enc(R.map(x => Math.abs(x)));
    o.sign = enc(R.map(x => Math.sign(x)));
    const Z = I.int32, m = Z.length;
    o.toInt32 = enc(Z.map(x => x | 0));
    o.toUint32 = enc(Z.map(x => x >>> 0));
    o.clz32 = enc(Z.map(x => Math.clz32(x)));
    const im = new Float64Array(m);
    for (let k = 0; k < m; k++) im[k] = Math.imul(Z[k], Z[(k * 7 + 3) % m]);
    o.imul = enc(im);
    o.bigToNumber = enc(Float64Array.from(I.bigints, b => Number(b)));
    o.numberOfString = enc(Float64Array.from(I.decimals, s => Number(s)));
    o.parseFloat = enc(Float64Array.from(I.decimals, s => parseFloat(s)));
    o.jsonParse = enc(Float64Array.from(I.decimals, s => JSON.parse(s)));
    // BigInt operations the evaluator relies on: two's complement, floor shifts, truncating division, remainders
    const big = [];
    for (const b of I.bigints) {
        big.push(BigInt.asUintN(128, b).toString(16), BigInt.asIntN(64, b).toString(16), (b >> 7n).toString(16),
            (b / 12345n).toString(16), (b % 12345n).toString(16), (-b >> 3n).toString(16), (b * b - 3n * b).toString(16));
    }
    o.bigOps = sha256(ascii(big.join(',')));
    return o;
}

// ----------------------------------------------------------------------------------------------------------------
// W2: the approximated functions
// ----------------------------------------------------------------------------------------------------------------
const UNARY = {
    sin: x => Math.sin(x), cos: x => Math.cos(x), tan: x => Math.tan(x), asin: x => Math.asin(x), acos: x => Math.acos(x),
    atan: x => Math.atan(x), sinh: x => Math.sinh(x), cosh: x => Math.cosh(x), tanh: x => Math.tanh(x),
    asinh: x => Math.asinh(x), acosh: x => Math.acosh(x), atanh: x => Math.atanh(x), exp: x => Math.exp(x),
    expm1: x => Math.expm1(x), log: x => Math.log(x), log1p: x => Math.log1p(x), log2: x => Math.log2(x),
    log10: x => Math.log10(x), cbrt: x => Math.cbrt(x),
};
function w2(I) {
    const o = {};
    for (const [name] of V.W2_UNARY) o[name] = enc(I.unary[name].map(UNARY[name]));
    const [pa, pb] = I.binary.pow;
    o.pow = enc(pa.map((x, k) => Math.pow(x, pb[k])));
    o.powOperator = enc(pa.map((x, k) => x ** pb[k]));
    const [ta, tb] = I.binary.atan2;
    o.atan2 = enc(ta.map((y, k) => Math.atan2(y, tb[k])));
    const [ha, hb, hc] = I.binary.hypot;
    o.hypot2 = enc(ha.map((x, k) => Math.hypot(x, hb[k])));
    o.hypot3 = enc(ha.map((x, k) => Math.hypot(x, hb[k], hc[k])));
    const P = I.powInt;
    o.square = enc(P.map(x => x ** 2));
    o.squareMul = enc(P.map(x => x * x));
    o.cube = enc(P.map(x => Math.abs(x) ** 3));
    o.cubeMul = enc(P.map(x => { const a = Math.abs(x); return a * a * a; }));
    o.sqrtOfSum = enc(ha.map((x, k) => Math.sqrt(x * x + hb[k] * hb[k])));     // what the port uses for hypot2
    return o;
}

// ----------------------------------------------------------------------------------------------------------------
// W3 and W4: ground
// ----------------------------------------------------------------------------------------------------------------
function portfolioTile(fn, [level, i, j]) {
    const T = PORTFOLIO_FRAME.size / (1 << level), s = T / PORTFOLIO_FRAME.quads, count = PORTFOLIO_FRAME.quads + 3;
    const H = new Float64Array(count * count);
    for (let b = 0; b < count; b++) {
        const z = PORTFOLIO_FRAME.z0 + j * T + (b - 1) * s;
        for (let a = 0; a < count; a++) H[b * count + a] = fn(PORTFOLIO_FRAME.x0 + i * T + (a - 1) * s, z);
    }
    return H;
}

function rowHashes(vertices, W) {
    const rows = vertices.length / 8 / W, out = new Array(rows);
    for (let j = 0; j < rows; j++) out[j] = murmur3Bytes(packF32(vertices.subarray(j * W * 8, (j + 1) * W * 8)), 0);
    return out;
}

function w3(dump) {
    const tiles = PORTFOLIO_TILES.map(k => portfolioTile(PA.height, k));
    const t = PA.buildTerrain(), W = 301;
    const bytes = packF32(t.vertices);
    return {
        tiles: tiles.map(digest),
        tilesF64: dump ? tiles.map(H => base64(packF64(H))) : null,
        terrain: sha256(bytes), terrainVertices: t.vertices.length / 8,
        terrainRows: base64(packU32(rowHashes(t.vertices, W))),
        terrainF32: dump ? base64(bytes) : null,
    };
}

const tileKey = k => ({ column: k.column, level: k.level, i: k.i, j: k.j });

function w4(dump) {
    checkRecipe(S10_RECIPE);
    const src = listSource(S10_RECIPE, S10_STAMPS);
    const tiles = S10_TILES.map(k => makeTile(S10_RECIPE, S10_SEED, src(k.column), tileKey(k)));
    const pex = PORTFOLIO_TILES.map(k => portfolioTile(PX.height, k));
    const pt = PX.buildTerrain();
    const pbytes = packF32(pt.vertices);
    return {
        tiles: tiles.map((t, q) => ({ name: S10_TILES[q].name, stamps: src(S10_TILES[q].column).length,
            f64: sha256(packF64(t.heights64)), f32: sha256(packF32(t.heights)), ny: sha256(packF32(t.ny)), min: t.min, max: t.max })),
        tilesF64: dump ? tiles.map(t => base64(packF64(t.heights64))) : null,
        pexact: pex.map(digest),
        pexactF64: dump ? pex.map(H => base64(packF64(H))) : null,
        pexactTerrain: sha256(pbytes),
        pexactTerrainF32: dump ? base64(pbytes) : null,
    };
}

function checks() {
    const R = S10_RECIPE, src = listSource(R, S10_STAMPS);
    const N = R.tileQuads, count = N + 3;
    // the point-function property (EH7): every sample of two tiles evaluated alone equals the tile's
    const pointFunction = [16, 2, 18].map(q => {
        const k = S10_TILES[q], key = tileKey(k), stamps = src(k.column);
        const H = tileHeights64(R, S10_SEED, stamps, key);
        const T = R.cellSize / (1 << k.level), s = T / N;
        let differ = 0;
        for (let b = 0; b < count; b++) {
            for (let a = 0; a < count; a++) {
                const v = heightAt(R, S10_SEED, stamps, k.column, k.i * T + (a - 1) * s, k.j * T + (b - 1) * s);
                const w = H[b * count + a];
                if (!(v === w && 1 / v === 1 / w)) differ++;
            }
        }
        return { tile: k.name, samples: count * count, differ };
    });
    // canonical order and harmless supersets (EH7): the source reversed, and every stamp of the world, give the same bytes
    const k = S10_TILES[16], key = tileKey(k), own = src(k.column);
    const order = {
        tile: k.name, stamps: own.length,
        given: sha256(packF64(tileHeights64(R, S10_SEED, own, key))),
        reversed: sha256(packF64(tileHeights64(R, S10_SEED, own.slice().reverse(), key))),
        everyStamp: sha256(packF64(tileHeights64(R, S10_SEED, S10_STAMPS.slice().reverse(), key))),
    };
    let duplicateRefused = false;
    try { canonical([S10_STAMPS[0], S10_STAMPS[0]]); } catch (e) { duplicateRefused = true; }
    const bytes = a => Uint8Array.from(a);
    const murmur3 = [
        murmur3Bytes(bytes([]), 0), murmur3Bytes(bytes([]), 1), murmur3Bytes(bytes([]), 0xffffffff),
        murmur3Bytes(bytes([0xff, 0xff, 0xff, 0xff]), 0), murmur3Bytes(bytes([0x21, 0x43, 0x65, 0x87]), 0),
        murmur3Bytes(bytes([0x21, 0x43, 0x65, 0x87]), 0x5082edee), murmur3Bytes(bytes([0x21, 0x43, 0x65]), 0),
        murmur3Bytes(bytes([0x21, 0x43]), 0), murmur3Bytes(bytes([0x21]), 0), murmur3Bytes(bytes([0, 0, 0, 0]), 0),
        murmur3Bytes(bytes([0, 0, 0]), 0), murmur3Bytes(bytes([0, 0]), 0), murmur3Bytes(bytes([0]), 0),
        murmur3Bytes(ascii('Hello, world!'), 1234), murmur3Bytes(ascii('The quick brown fox jumps over the lazy dog'), 0x9747b28c),
    ];
    const lattice = [];
    for (const [X, Zc] of LATTICE_POINTS) {
        for (const [salt, octave] of [[0, 0], [0x51a70001, 3]]) {
            lattice.push({ X: X.toString(), Z: Zc.toString(), salt, octave, seed: S10_SEED,
                hash: latticeHash(S10_SEED, salt, octave, limbs128(X), limbs128(Zc)) });
        }
    }
    return { pointFunction, order, duplicateRefused, murmur3, lattice };
}

/** Everything, as one JSON-ready object. */
export function run(cfg) {
    const reps = (cfg && cfg.reps) || 2;
    const out = { spike: 'S10', format: 1, host: describeHost(), reps, timings: {}, w3: { reps: [] }, w4: { reps: [] } };
    let t = now();
    const lap = name => { const t1 = now(); out.timings[name] = Math.round((t1 - t) * 10) / 10; t = t1; };
    const I = V.buildInputs();
    out.inputs = sha256(ascii(V.inputsText(I, arr => hex(packF64(arr)))));
    lap('inputs');
    out.w1 = w1(I); lap('w1');
    out.w2 = w2(I); lap('w2');
    for (let r = 0; r < reps; r++) {
        out.w3.reps.push(w3(r === 0)); lap(`w3.${r}`);
        out.w4.reps.push(w4(r === 0)); lap(`w4.${r}`);
    }
    out.checks = checks(); lap('checks');
    return out;
}
