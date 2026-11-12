// GPU integration tests for image sources and mip chains (docs/texture-sources-design.md §10, B3.1).
//
//   TG1   a constant colour stays that colour at every level
//   TG2   every level against an independent CPU area average: one pass at a time, the whole chain
//         against a bound that grows with the level, and exactly where the data lets nothing round
//   TG3   linear light: a black/white checker in -srgb mips to 188, not 128
//   TG4   odd footprints: [255, 0, 0] mips to 85 (a two-texel box: 128; one bilinear tap: 0)
//   TG5   the premultiply pass: straight (255, 0, 0, 128) becomes (188, 0, 0, 128)
//   TG6   (browser) the copy as the browser does it, then through SourceTexture: the same canvas,
//         every kind of source, video out of a codec, and a video that has no frame yet
//   TG7   (browser) orientation, flipY, and 11 levels for 1920 × 1080
//   TG8   (browser) update() reaches every level and creates nothing; what the browser refuses is
//         rethrown with its cause, and leaves the texture and its source as they were
//   TG9   chain.encode() in the application's own encoder; partial and one-level chains; refusals
//   TG10  premultiplied compositing over black and white, opacity, transparent texels, filtering
//   TG11  a lost device: nothing throws and nothing is revived; a new device starts again
//   TG12  (browser) in a dedicated worker, with no document
//   TG13  through the engine: its device, its sampler cache, a blended batch, render
//   plus a smoke test of every listed format, I3 for a warm chain, and what is measured rather than
//   gated: where the GPU rounds a float it stores in 8 bits (why TG2's bounds are what they are),
//   and the costs of the design's §9.1.
//
// Two hosts, one file (test/gpu/harness-env.mjs): `npm run test:gpu -- --only textures` (Node/Dawn), or
// `npm run test:gpu:browser -- --only textures` (headless Chrome). What needs a canvas, an image, a
// video or a worker runs in the browser host only: Dawn under Node has queue.copyExternalImageToTexture
// and nothing to hand it. Everything else is driven by bytes written with queue.writeTexture, so both
// hosts check the same numbers. In the browser, a part whose ground the browser does not give (no
// recorder, no codec, a server that sends no cross-origin file) is printed as NOT RUN, never as passed.
//
// The card picture of §10.1 is drawn on request: under Node, NG_GPU_ARTIFACTS=<dir> saves
// textures-card.png; in Chrome, the page opened with ?card shows it (see the end of this file).

import { MipmapGenerator, MipChain, NullGraph, SourceTexture, MIP_FORMATS, mipLevelCountFor } from '../../dist/index.js';
import { mat4 } from 'gl-matrix';
import { harnessEnv } from '../gpu/harness-env.mjs';

const { log, check, fatal, finish, saveImage, inBrowser } = harnessEnv('__TEXTURES_RESULTS__');

const adapter = await navigator.gpu?.requestAdapter();
if (!adapter) {
    fatal('no WebGPU adapter');
    throw new Error('no WebGPU adapter');
}
const device = await adapter.requestDevice();
// The user agent string rounds the browser's version to its major (157.0.0.0): ask for all of it.
const brands = inBrowser ? (await navigator.userAgentData?.getHighEntropyValues(['fullVersionList']).catch(() => null))?.fullVersionList : null;
const browser = brands?.find(b => /Chrome/.test(b.brand)) ?? brands?.find(b => /Chromium/.test(b.brand));
const HOST = !inBrowser ? `Node ${globalThis.process?.versions?.node ?? ''}/Dawn`
    : browser ? `${browser.brand}/${browser.version}` : navigator.userAgent.match(/(Headless)?Chrome\/[\d.]+/)?.[0] ?? 'browser';
{
    const i = adapter.info ?? device.adapterInfo ?? {};
    log(`textures: ${HOST} · ${[i.vendor, i.architecture, i.description].filter(Boolean).join(' ') || 'unknown adapter'}`);
}
const generator = MipmapGenerator.of(device);

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

const TU = GPUTextureUsage;
const READABLE = TU.TEXTURE_BINDING | TU.RENDER_ATTACHMENT | TU.COPY_DST | TU.COPY_SRC;
const levelSize = (texture, level) => [Math.max(1, texture.width >> level), Math.max(1, texture.height >> level)];

/** A texture a test can write, draw into and read back; the full chain unless `mipLevelCount` says otherwise. */
function makeTexture(width, height, format = 'rgba8unorm', mipLevelCount = mipLevelCountFor(width, height), label) {
    return device.createTexture({ label, size: [width, height], format, mipLevelCount, usage: READABLE });
}

/** Write tightly packed texels into one level. */
function write(texture, bytes, bytesPerTexel = 4, level = 0) {
    const [w, h] = levelSize(texture, level);
    device.queue.writeTexture({ texture, mipLevel: level }, bytes, { bytesPerRow: w * bytesPerTexel }, [w, h]);
}

/** A rectangle of one level as tightly packed bytes, top row first. Needs COPY_SRC. `on` is the texture's device. */
async function readRect(texture, level, x, y, w, h, bytesPerTexel = 4, on = device) {
    const bytesPerRow = Math.ceil(w * bytesPerTexel / 256) * 256;
    const buffer = on.createBuffer({ size: bytesPerRow * h, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const encoder = on.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture, mipLevel: level, origin: [x, y] }, { buffer, bytesPerRow }, [w, h]);
    on.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const src = new Uint8Array(buffer.getMappedRange());
    const out = new Uint8Array(w * h * bytesPerTexel);
    for (let row = 0; row < h; row++) out.set(src.subarray(row * bytesPerRow, row * bytesPerRow + w * bytesPerTexel), row * w * bytesPerTexel);
    buffer.unmap();
    buffer.destroy();
    return out;
}
const readLevel = (texture, level = 0, bytesPerTexel = 4, on = device) => readRect(texture, level, 0, 0, ...levelSize(texture, level), bytesPerTexel, on);

const texel = (data, i = 0) => Array.from(data.subarray(i * 4, i * 4 + 4));
const within = (got, want, tol = 1) => got.length === want.length && got.every((v, i) => Math.abs(v - want[i]) <= tol);
/** Whether every texel of an RGBA8 level is `want` ± tol. */
const uniform = (data, want, tol = 1) => { for (let i = 0; i < data.length / 4; i++) if (!within(texel(data, i), want, tol)) return false; return true; };
/** RGBA8 texels from a list of [r, g, b, a]. */
const rgba = (...texels) => new Uint8Array(texels.flat());
/** Run `fn` inside a validation error scope and return the error's first line, or null. */
async function validated(fn) {
    device.pushErrorScope('validation');
    await fn();
    const error = await device.popErrorScope();
    return error ? error.message.split('\n')[0] : null;
}
/** The IEEE half nearest below a number in [0, 1] (exact for the values these tests write), and back. */
function half(v) {
    if (v === 0) return 0;
    const bits = new Uint32Array(new Float32Array([v]).buffer)[0];
    return ((((bits >> 23) & 0xff) - 127 + 15) << 10) | ((bits >> 13) & 0x3ff);
}
const unhalf = (h) => { const e = (h >> 10) & 0x1f, m = h & 0x3ff; return e === 0 ? m / 1024 * 2 ** -14 : (1 + m / 1024) * 2 ** (e - 15); };
/** A fixed-seed generator (mulberry32): the noise is the same on every host and run. */
function random(seed) {
    return () => {
        seed = (seed + 0x6D2B79F5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// ---------------------------------------------------------------------------
// The CPU oracle (design §6, §10 "TG2 refinement"): a second, independent implementation.
//
// It works in doubles and in the footprint's own real coordinates, where the shader works in
// integers scaled by the destination size. The fixtures of TG3 and TG4 pin both against numbers
// worked out by hand; here it is quantised after each pass, as the GPU's chain is.
// ---------------------------------------------------------------------------

const decode = (byte) => { const c = byte / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const encode = (linear) => 255 * (linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055);

/** One level down: each destination texel is the area average of [d·s/t, (d+1)·s/t) on each axis. */
function areaAverage(src, sw, sh, channels = 4) {
    const dw = Math.max(sw >> 1, 1), dh = Math.max(sh >> 1, 1), rx = sw / dw, ry = sh / dh;
    const out = new Float64Array(dw * dh * channels);
    for (let dy = 0; dy < dh; dy++) for (let dx = 0; dx < dw; dx++) {
        const x0 = dx * rx, x1 = x0 + rx, y0 = dy * ry, y1 = y0 + ry, o = (dy * dw + dx) * channels;
        for (let sy = Math.floor(y0); sy < sh && sy < y1; sy++) {
            const wy = Math.min(sy + 1, y1) - Math.max(sy, y0);
            for (let sx = Math.floor(x0); sx < sw && sx < x1; sx++) {
                const weight = Math.max(0, wy) * Math.max(0, Math.min(sx + 1, x1) - Math.max(sx, x0));
                for (let c = 0; c < channels; c++) out[o + c] += src[(sy * sw + sx) * channels + c] * weight;
            }
        }
        for (let c = 0; c < channels; c++) out[o + c] /= rx * ry;
    }
    return out;
}

/** The next level of an RGBA8 level before rounding, on the byte scale: averaged in linear light when `srgb`, alpha always as stored. */
function oracleExact(bytes, width, height, srgb) {
    const values = Float64Array.from(bytes, (b, i) => (srgb && i % 4 !== 3 ? decode(b) : b / 255));
    return areaAverage(values, width, height).map((v, i) => (srgb && i % 4 !== 3 ? encode(v) : v * 255));
}
/** The same, as the bytes a pass should store. */
const oracleStep = (bytes, width, height, srgb) => Uint8Array.from(oracleExact(bytes, width, height, srgb), Math.round);
/** How far a level's bytes are from unrounded values, at worst. */
const distance = (bytes, exact) => bytes.reduce((most, b, i) => Math.max(most, Math.abs(b - exact[i])), 0);

/** Worst difference between two RGBA8 levels: colour in bytes, or in 1/255 of the decoded value when `srgb`; alpha in bytes. */
function worst(a, b, srgb) {
    let colour = 0, alpha = 0;
    for (let i = 0; i < a.length; i++) {
        if (i % 4 === 3) alpha = Math.max(alpha, Math.abs(a[i] - b[i]));
        else colour = Math.max(colour, srgb ? Math.abs(decode(a[i]) - decode(b[i])) * 255 : Math.abs(a[i] - b[i]));
    }
    return { colour, alpha };
}
/** Mean of each channel, in 1/255 of the value a shader reads. */
function means(bytes, srgb) {
    const sum = [0, 0, 0, 0];
    for (let i = 0; i < bytes.length; i++) sum[i % 4] += srgb && i % 4 !== 3 ? decode(bytes[i]) * 255 : bytes[i];
    return sum.map(v => v / (bytes.length / 4));
}

/** Fill level 0, run the chain, and read every level back. */
async function chained(width, height, format, level0) {
    const texture = makeTexture(width, height, format);
    write(texture, level0);
    const chain = generator.createChain(texture);
    chain.generate();
    const levels = [];
    for (let i = 0; i < texture.mipLevelCount; i++) levels.push(await readLevel(texture, i));
    texture.destroy();
    return { chain, levels };
}

// ---------------------------------------------------------------------------
// TG1 — a constant colour: every level equals it. An odd size, a power of two and a strip: a weight
// that does not sum to the footprint's area shows here first.
// ---------------------------------------------------------------------------
{
    const colour = [200, 100, 50, 128];
    const off = [];
    for (const format of ['rgba8unorm', 'rgba8unorm-srgb']) for (const [w, h] of [[37, 23], [64, 64], [1, 9]]) {
        const { levels } = await chained(w, h, format, rgba(...Array(w * h).fill(colour)));
        levels.forEach((data, i) => { if (!uniform(data, colour)) off.push(`${format} ${w}×${h} level ${i}: (${texel(data)})`); });
    }
    check('TG1: a constant colour is that colour at every level (±1), in rgba8unorm and rgba8unorm-srgb, at 37×23, 64×64 and 1×9',
        off.length === 0, off.length ? off.slice(0, 4).join('; ') : `(${colour}) on all levels`);
}

// ---------------------------------------------------------------------------
// TG2 — every texel of every level against the oracle, on fixed-seed noise: 37 × 23 (odd, not a
// power of two), thin odd strips, and 250 × 130 (even and odd levels on both axes).
//
// The design's §10 ("TG2: what decides it") holds these criteria, and nothing else decides TG2:
//
//   one pass     each level within 1 byte of the oracle's area average of the level the GPU itself
//                stored above it;
//   whole chain  level i within i × ρ of the UNROUNDED area average of level 0 over its whole footprint,
//                worked out from level 0 alone. ρ is what storing one level can cost: one byte; in
//                -srgb, the light one byte is worth at most (2.27/255, at the brightest values); in
//                rgba16float, 0.0005, a step of a half below 1;
//   exact        where every average is exactly representable nothing rounds, and every level must
//                BE the average of level 0, bit for bit.
//
// Why the whole-chain bound is i × ρ. Level i is the average of level i − 1, plus what storing it
// changed: at most ρ a value. An average cannot grow the largest error it is given, so the errors of
// i passes add up to i × ρ at most, and reach it only if every pass rounds the same way.
//
// Why nothing tighter holds on every GPU. A GPU does not round a float at one half when it stores
// 8 bits: measured below, the step from byte k to k + 1 falls anywhere from k + 0.40 to k + 0.62, by
// value, vendor and format (D3D allows 0.6), and the way an exact tie goes moves the mean of a level
// by an eighth of a byte. So a second quantised chain run side by side from level 0 parts from the
// GPU's by 2 bytes with every weight right (the design's first wording of this test). That comparison,
// the distance from the unrounded average and the drift of each level's mean are printed, not gated.
// What the LIBRARY adds is held far inside a byte: its shader is the same for every format, and in
// rgba16float it is within 0.0005 a pass, and exact where the data allows.
// ---------------------------------------------------------------------------
/** What a shader reads from RGBA8 bytes: light for -srgb colour, the stored fraction for everything else. */
const asRead = (bytes, srgb) => Float64Array.from(bytes, (b, i) => (srgb && i % 4 !== 3 ? decode(b) : b / 255));
/** The most light one stored byte is worth, in 1/255: the step from 254 to 255. */
const LIGHT_PER_BYTE = (1 - decode(254)) * 255;

const wholeChain = { 'rgba8unorm': [], 'rgba8unorm-srgb': [] };
for (const [w, h] of [[37, 23], [61, 1], [1, 47], [255, 3], [250, 130]]) for (const format of ['rgba8unorm', 'rgba8unorm-srgb']) {
    const srgb = format.endsWith('-srgb'), next = random(w * 1000 + h), rho = srgb ? LIGHT_PER_BYTE : 1;
    const level0 = Uint8Array.from({ length: w * h * 4 }, () => Math.floor(next() * 256));
    const { chain, levels } = await chained(w, h, format, level0);
    const base = means(level0, srgb);
    let ok = chain.levels === mipLevelCountFor(w, h) && levels.length === chain.levels, alongside = level0, lw = w, lh = h;
    let fromExact = 0, fromOracle = 0, chainedColour = 0, chainedAlpha = 0, drift = 0;
    let free = asRead(level0, srgb);                    // the unrounded chain: no GPU level is read into it
    const whole = { size: `${w}×${h}`, ratio: 0, level: 0, colour: 0, alpha: 0, farthest: 0 };
    const perLevel = [];
    for (let i = 1; i < levels.length; i++) {
        const exact = oracleExact(levels[i - 1], lw, lh, srgb);
        alongside = oracleStep(alongside, lw, lh, srgb);
        free = areaAverage(free, lw, lh);
        lw = Math.max(lw >> 1, 1); lh = Math.max(lh >> 1, 1);
        ok &&= levels[i].length === lw * lh * 4;
        const far = distance(levels[i], exact), step = distance(levels[i], exact.map(Math.round));
        fromExact = Math.max(fromExact, far); fromOracle = Math.max(fromOracle, step);
        const side = worst(levels[i], alongside, srgb);
        chainedColour = Math.max(chainedColour, side.colour); chainedAlpha = Math.max(chainedAlpha, side.alpha);
        drift = Math.max(drift, ...means(levels[i], srgb).map((m, c) => Math.abs(m - base[c])));
        perLevel.push(`${lw}×${lh} ${far.toFixed(3)}`);
        // The whole chain: colour in the unit ρ is in (bytes, or light in 1/255), alpha always in bytes.
        const read = asRead(levels[i], srgb);
        let colour = 0, alpha = 0;
        for (let j = 0; j < read.length; j++) {
            const d = Math.abs(read[j] - free[j]) * 255;
            if (j % 4 === 3) alpha = Math.max(alpha, d); else colour = Math.max(colour, d);
        }
        const ratio = Math.max(colour / (i * rho), alpha / i);
        whole.farthest = Math.max(whole.farthest, colour);
        if (ratio > whole.ratio) Object.assign(whole, { ratio, level: i, colour, alpha });
    }
    wholeChain[format].push(whole);
    check(`TG2: ${w}×${h} noise in ${format} — every texel of every level within 1 byte of the area average of the level above it`,
        ok && fromOracle <= 1,
        `${levels.length} levels; worst difference from the oracle: ${fromOracle} byte(s). Not gated — distance from the unrounded average, by level: ${perLevel.join(', ')} ` +
        `(worst ${fromExact.toFixed(3)}); a second chain alongside from level 0: colour ${chainedColour.toFixed(2)}${srgb ? '/255 decoded' : ' byte(s)'}, alpha ${chainedAlpha}; ` +
        `mean drift from level 0: ${drift.toFixed(2)}/255`);
}
for (const [format, cases] of Object.entries(wholeChain)) {
    const srgb = format.endsWith('-srgb'), rho = srgb ? LIGHT_PER_BYTE : 1, unit = srgb ? '/255 of light' : ' byte(s)';
    check(`TG2: the whole chain in ${format} — level i within i × ${srgb ? `${rho.toFixed(2)}/255 of light (one byte at its brightest), alpha within i bytes,` : '1 byte'} of the unrounded area average of level 0`,
        cases.length === 5 && cases.every(c => c.level > 0 && c.ratio <= 1),
        cases.map(c => `${c.size}: nearest its bound at level ${c.level}, ${c.colour.toFixed(2)}${unit} of ${(c.level * rho).toFixed(2)} allowed (alpha ${c.alpha.toFixed(2)} of ${c.level}); farthest anywhere ${c.farthest.toFixed(2)}`).join('; '));
}

// The weights, without 8-bit rounding in the way: the same chain in rgba16float, whose halves hold
// eleven bits. Level 0 is noise in multiples of 1/1024 (exact in a half). Every texel of every level
// must be within 0.0005 of the unrounded area average of the level above: one step of a half near 1,
// a fifth of what 8 bits can show. A weight off by a part in a thousand fails here. And the whole
// chain: level i within i × 0.0005 of the unrounded average of level 0.
{
    const seen = [], through = [];
    let far = 0, worstRatio = 0;
    for (const [w, h] of [[37, 23], [255, 3], [250, 130]]) {
        const next = random(w * 7 + h), texture = makeTexture(w, h, 'rgba16float');
        const halves = Uint16Array.from({ length: w * h * 4 }, () => half(Math.floor(next() * 1025) / 1024));
        write(texture, new Uint8Array(halves.buffer), 8);
        generator.createChain(texture).generate();
        let above = Float64Array.from(halves, unhalf), free = above, lw = w, lh = h, most = 0, ratio = 0, at = 0, farthest = 0;
        for (let i = 1; i < texture.mipLevelCount; i++) {
            const exact = areaAverage(above, lw, lh);
            free = areaAverage(free, lw, lh);
            lw = Math.max(lw >> 1, 1); lh = Math.max(lh >> 1, 1);
            const bytes = await readLevel(texture, i, 8);
            above = Float64Array.from(new Uint16Array(bytes.buffer, bytes.byteOffset, lw * lh * 4), unhalf);
            most = above.reduce((m, v, j) => Math.max(m, Math.abs(v - exact[j])), most);
            const whole = above.reduce((m, v, j) => Math.max(m, Math.abs(v - free[j])), 0);
            farthest = Math.max(farthest, whole);
            if (whole / (i * 5e-4) > ratio) { ratio = whole / (i * 5e-4); at = i; }
        }
        texture.destroy();
        seen.push(`${w}×${h} ${most.toExponential(2)}`);
        through.push(`${w}×${h}: nearest its bound at level ${at}, ${(ratio * at * 5e-4).toExponential(2)} of ${(at * 5e-4).toExponential(2)} allowed; farthest anywhere ${farthest.toExponential(2)}`);
        far = Math.max(far, most);
        worstRatio = Math.max(worstRatio, ratio);
    }
    check('TG2: in rgba16float every texel of every level is within 0.0005 of the unrounded area average of the level above it — the weights are exact',
        far <= 5e-4, `worst distance: ${seen.join(', ')}`);
    check('TG2: the whole chain in rgba16float — level i within i × 0.0005 of the unrounded area average of level 0',
        worstRatio > 0 && worstRatio <= 1, through.join('; '));
}

// Where nothing rounds, nothing may differ. Two 32 × 32 textures whose every average is exactly
// representable, so that no GPU's rounding has a say and the tolerance is none:
//   rgba8unorm   integers built from the top down, each texel the exact mean of the four below it
//                (p + a, p − b, p + b, p − a), so every level holds whole bytes;
//   rgba16float  zeros and ones: five halvings need ten bits, and a half holds eleven.
// A pass that strays by half a step anywhere, on any level, shows as a wrong value here.
{
    const next = random(3232);
    let level = Uint8Array.from({ length: 4 }, () => 64 + Math.floor(next() * 128));       // the 1 × 1 level
    const pyramid = [level];
    for (let n = 1; n < 32; n *= 2) {
        const child = new Uint8Array(2 * n * 2 * n * 4);
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) for (let c = 0; c < 4; c++) {
            const p = level[(y * n + x) * 4 + c], room = Math.min(p, 255 - p);
            const a = Math.floor(next() * (room + 1)), b = Math.floor(next() * (room + 1));
            [p + a, p - b, p + b, p - a].forEach((v, k) => { child[((2 * y + (k >> 1)) * 2 * n + 2 * x + (k & 1)) * 4 + c] = v; });
        }
        pyramid.unshift(level = child);
    }
    const bytes = (await chained(32, 32, 'rgba8unorm', pyramid[0])).levels;
    const off8 = bytes.map((data, i) => distance(data, pyramid[i]));
    const spread = new Set(pyramid[0]).size;                // a level 0 of one value would prove nothing

    const bits = Uint16Array.from({ length: 32 * 32 * 4 }, () => (next() < 0.5 ? 0 : 0x3C00));    // 0.0 or 1.0
    const texture = makeTexture(32, 32, 'rgba16float');
    write(texture, new Uint8Array(bits.buffer), 8);
    generator.createChain(texture).generate();
    let exact = Float64Array.from(bits, unhalf), size = 32;
    const off16 = [];
    for (let i = 1; i < texture.mipLevelCount; i++) {
        exact = areaAverage(exact, size, size);
        size >>= 1;
        const read = await readLevel(texture, i, 8);
        const got = new Uint16Array(read.buffer, read.byteOffset, size * size * 4);
        off16.push(got.reduce((wrong, h, j) => wrong + (unhalf(h) === exact[j] ? 0 : 1), 0));
    }
    texture.destroy();
    check('TG2: where every average is exact the whole chain is exact — a 32×32 rgba8unorm texture of integers with integer means, and a 32×32 rgba16float texture of zeros and ones, are the average of level 0 at every level, bit for bit',
        bytes.length === 6 && spread > 100 && off8.every(d => d === 0) && off16.length === 5 && off16.every(n => n === 0),
        `rgba8unorm: ${spread} different bytes in level 0; largest difference by level ${off8.join(', ')}. rgba16float: values that are not the average, by level ${off16.join(', ')}; the 1×1 level is ${Array.from(exact, v => v.toFixed(6)).join(', ')}`);
}

// Measured, not gated — where this GPU rounds, which is why TG2 gates one pass at a time. One pass per
// format writes a 401 × 10 target from exact f32 values held in an rgba32float texture: row r asks for
// byte K[r], column c for the fraction 0.300 + c / 1000 beyond it, so each row shows the fraction at
// which its stored byte steps from k to k + 1. Exact rounding steps at 0.500 in every row. For -srgb
// the shader is handed linear light whose exact encoding is the value asked for.
{
    const K = [0, 1, 10, 63, 100, 127, 128, 200, 250, 254], STEPS = 401;
    const module = device.createShaderModule({ label: 'rounding probe', code: /* wgsl */ `
        @group(0) @binding(0) var asked: texture_2d<f32>;
        @vertex fn vs_main(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
            return vec4<f32>(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0);
        }
        @fragment fn fs_main(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
            return textureLoad(asked, vec2<u32>(p.xy), 0);
        }` });
    log(`  measured on ${HOST} — the fraction at which a float stored in 8 bits steps from byte k to k + 1 (exact rounding: 0.500 for every k):`);
    for (const format of ['rgba8unorm', 'rgba8unorm-srgb']) {
        const values = new Float32Array(STEPS * K.length * 4).fill(1);
        K.forEach((k, r) => {
            for (let c = 0; c < STEPS; c++) {
                const byte = k + 0.3 + c / 1000;
                values.fill(format.endsWith('-srgb') ? decode(byte) : byte / 255, (r * STEPS + c) * 4, (r * STEPS + c) * 4 + 3);
            }
        });
        const asked = device.createTexture({ size: [STEPS, K.length], format: 'rgba32float', usage: TU.TEXTURE_BINDING | TU.COPY_DST });
        device.queue.writeTexture({ texture: asked }, values, { bytesPerRow: STEPS * 16 }, [STEPS, K.length]);
        const target = device.createTexture({ size: [STEPS, K.length], format, usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
        const pipeline = device.createRenderPipeline({
            label: 'rounding probe', layout: 'auto', vertex: { module, entryPoint: 'vs_main' }, fragment: { module, entryPoint: 'fs_main', targets: [{ format }] },
        });
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginRenderPass({ colorAttachments: [{ view: target.createView(), loadOp: 'clear', storeOp: 'store' }] });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: asked.createView() }] }));
        pass.draw(3);
        pass.end();
        device.queue.submit([encoder.finish()]);
        const stored = await readLevel(target);
        // The first fraction stored as k + 1, by row; NaN when the row does not step once inside the sweep.
        const steps = K.map((k, r) => {
            let c = 0;
            while (c < STEPS && stored[(r * STEPS + c) * 4] === k) c++;
            return c > 0 && c < STEPS && stored[(r * STEPS + c) * 4] === k + 1 ? 0.3 + c / 1000 : NaN;
        });
        const found = steps.filter(Number.isFinite);
        log(`    ${format}: from ${Math.min(...found).toFixed(3)} to ${Math.max(...found).toFixed(3)} — by k: ` +
            K.map((k, r) => `${k} at ${Number.isFinite(steps[r]) ? steps[r].toFixed(3) : 'no single step inside 0.300–0.700'}`).join(', '));
        asked.destroy(); target.destroy();
    }
}

// ---------------------------------------------------------------------------
// TG3 — linear light. A 2 × 2 black/white checker is half the light: 188 in sRGB's encoding. A chain
// that averages the stored bytes gives 128, visibly too dark. In rgba8unorm nothing decodes: 128.
// ---------------------------------------------------------------------------
{
    const K = [0, 0, 0, 255], W = [255, 255, 255, 255];
    const srgb = (await chained(2, 2, 'rgba8unorm-srgb', rgba(K, W, W, K))).levels[1];
    const plain = (await chained(2, 2, 'rgba8unorm', rgba(K, W, W, K))).levels[1];
    check('TG3: a black/white 2×2 checker mips to 188 in rgba8unorm-srgb (linear light) and to 128 in rgba8unorm',
        within(texel(srgb), [188, 188, 188, 255]) && within(texel(plain), [128, 128, 128, 255]),
        `-srgb (${texel(srgb)}), unorm (${texel(plain)}); 128 in -srgb means the bytes were averaged, not the light`);
}

// ---------------------------------------------------------------------------
// TG4 — odd footprints: no source row or column is lost. One white texel in three is a third: 85.
// The usual shortcuts get it wrong in a way no picture shows: a two-texel box reads texels 0 and 1
// (128), and one bilinear tap at the destination's centre reads only the middle texel (0).
// Then two rows where the weights are fractions: 5 → 2 texels (2½ each) and 7 → 3 (2⅓ each).
// ---------------------------------------------------------------------------
{
    const row = (...values) => rgba(...values.map(v => [v, v, v, 255]));
    const reds = (data) => Array.from({ length: data.length / 4 }, (_, i) => data[i * 4]);
    const three = (await chained(3, 1, 'rgba8unorm', row(255, 0, 0))).levels;
    const column = (await chained(1, 3, 'rgba8unorm', row(0, 0, 255))).levels;
    const five = (await chained(5, 1, 'rgba8unorm', row(255, 0, 0, 0, 0))).levels;
    const seven = (await chained(7, 1, 'rgba8unorm', row(0, 0, 255, 0, 0, 0, 0))).levels;
    check('TG4: a 3×1 row [255, 0, 0] mips to 85, and so does the column — the odd texel is not dropped',
        within(reds(three[1]), [85]) && within(reds(column[1]), [85]),
        `row ${reds(three[1])}, column ${reds(column[1])}; 128 is a two-texel box, 0 is one bilinear tap`);
    check('TG4: fractional weights — 5×1 [255, 0, 0, 0, 0] mips to [102, 0] then 51; 7×1 with texel 2 lit mips to [36, 73, 0]',
        within(reds(five[1]), [102, 0]) && within(reds(five[2]), [51]) && within(reds(seven[1]), [36, 73, 0]),
        `5×1: [${reds(five[1])}] then ${reds(five[2])}; 7×1: [${reds(seven[1])}]; a two-texel box gives [128, 0], 64 and [0, 128, 0]`);
}

// ---------------------------------------------------------------------------
// TG5 — the premultiply pass (design §5). Straight bytes go into a staging texture, as the copy
// leaves them; level 0 must hold colour times alpha in LINEAR light, encoded: half-transparent red
// is 188. Red equal to alpha (128) is premultiplication of the encoded value: the dark fringe.
// ---------------------------------------------------------------------------
/** A premultiplied sRGB texture from straight RGBA8 bytes, as SourceTexture builds one after its copy. */
function premultiplied(width, height, straight, mipLevelCount) {
    const staging = device.createTexture({ size: [width, height], format: 'rgba8unorm-srgb', usage: TU.TEXTURE_BINDING | TU.COPY_DST });
    write(staging, straight);
    const texture = makeTexture(width, height, 'rgba8unorm-srgb', mipLevelCount);
    generator.createPremultiplyChain(texture, staging).generate();
    staging.destroy();
    return texture;
}
{
    const texture = premultiplied(2, 2, rgba([255, 0, 0, 128], [255, 255, 255, 128], [128, 128, 128, 255], [255, 255, 255, 0]));
    const got = await readLevel(texture);
    const want = [[188, 0, 0, 128], [188, 188, 188, 128], [128, 128, 128, 255], [0, 0, 0, 0]];
    check('TG5: the premultiply pass turns straight (255, 0, 0, 128) into (188, 0, 0, 128): colour times alpha in linear light',
        want.every((w, i) => within(texel(got, i), w)),
        `half red (${texel(got, 0)}), half white (${texel(got, 1)}), opaque grey (${texel(got, 2)}), transparent white (${texel(got, 3)}); ` +
        'red 128 at half alpha means the encoded value was multiplied');
    // Its chain averages what the pass stored. By hand, in linear light: red (0.503 + 0.503 + 0.216 + 0) / 4
    // = 0.305, which encodes to 150; green and blue (0.503 + 0.216) / 4 = 0.180, to 118; alpha 511 / 4 = 128.
    const top = await readLevel(texture, 1);
    check('TG5: the chain after it averages premultiplied colour — the 1×1 level of those four texels is (150, 118, 118, 128)',
        within(texel(top), [150, 118, 118, 128]) && within(texel(top), texel(oracleStep(got, 2, 2, true))),
        `read (${texel(top)}); the oracle from level 0 as read: (${texel(oracleStep(got, 2, 2, true))})`);
    texture.destroy();
}

// ---------------------------------------------------------------------------
// Every listed format: TG4's fixture, [most, none, none] → a third, written and read in the format's
// own bytes. A smoke test — that each format compiles, attaches and keeps its channels — not a
// second TG2.
// ---------------------------------------------------------------------------
{
    const u8 = (channels) => ({ bytes: channels, put: (v) => Array(channels).fill(Math.round(v * 255)), get: (b) => Array.from(b, x => x / 255), tol: 1.01 / 255 });
    const f16 = (channels) => ({
        bytes: channels * 2, put: (v) => Array(channels).fill([half(v) & 0xff, half(v) >> 8]).flat(),
        get: (b) => Array.from({ length: channels }, (_, c) => unhalf(b[c * 2] | (b[c * 2 + 1] << 8))), tol: 1e-3,
    });
    const CODECS = {
        'rgba8unorm': u8(4), 'bgra8unorm': u8(4), 'rgba8unorm-srgb': { ...u8(4), srgb: true }, 'bgra8unorm-srgb': { ...u8(4), srgb: true },
        'r8unorm': u8(1), 'rg8unorm': u8(2), 'r16float': f16(1), 'rg16float': f16(2), 'rgba16float': f16(4),
        'rgb10a2unorm': {
            bytes: 4,
            put: (v) => { const c = Math.round(v * 1023), u = (c | (c << 10) | (c << 20) | (Math.round(v * 3) << 30)) >>> 0; return [u & 0xff, (u >> 8) & 0xff, (u >> 16) & 0xff, u >>> 24]; },
            get: (b) => { const u = (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0; return [(u & 1023) / 1023, ((u >> 10) & 1023) / 1023, ((u >> 20) & 1023) / 1023, (u >>> 30) / 3]; },
            tol: 1.01 / 1023,                           // its two bits of alpha hold a third exactly: one step of three
        },
    };
    const off = [], seen = [];
    for (const format of MIP_FORMATS) {
        const codec = CODECS[format];
        if (!codec) { off.push(`${format}: the test has no codec for it`); continue; }
        const texture = makeTexture(3, 1, format);
        write(texture, new Uint8Array([...codec.put(1), ...codec.put(0), ...codec.put(0)]), codec.bytes);
        const error = await validated(() => generator.createChain(texture).generate());
        const got = codec.get(await readLevel(texture, 1, codec.bytes));
        texture.destroy();
        // A third of the light. In -srgb the stored byte is its encoding (156); alpha is never encoded.
        const third = codec.srgb ? encode(1 / 3) / 255 : 1 / 3;
        const bad = got.some((v, c) => Math.abs(v - (c === 3 && codec.srgb ? 1 / 3 : third)) > codec.tol);
        seen.push(`${format} ${got.map(v => v.toFixed(3)).join('/')}`);
        if (error || bad) off.push(`${format}: ${error ?? `read ${got.map(v => v.toFixed(4))}, expected ${third.toFixed(4)}`}`);
    }
    check(`formats: all ${MIP_FORMATS.length} listed formats build a chain and mip [1, 0, 0] to a third`, off.length === 0, off.length ? off.join('; ') : seen.join(', '));
}

// ---------------------------------------------------------------------------
// TG9 — chains for textures the application draws into (design §7.2).
// ---------------------------------------------------------------------------
{
    // One encoder, in the order the design gives: the application's pass draws level 0, the chain's
    // passes follow, then a consumer (here a copy of the smallest level). Level 0 held white before,
    // so a chain that ran on stale contents, or not at all, reads 255.
    const texture = makeTexture(16, 16, 'rgba8unorm');
    const chain = generator.createChain(texture);
    write(texture, new Uint8Array(16 * 16 * 4).fill(255));
    chain.generate();
    const buffer = device.createBuffer({ size: 256, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const error = await validated(() => {
        const encoder = device.createCommandEncoder();
        const producer = encoder.beginRenderPass({
            colorAttachments: [{ view: texture.createView({ baseMipLevel: 0, mipLevelCount: 1 }), clearValue: { r: 0.2, g: 0.4, b: 0.6, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
        });
        producer.end();
        chain.encode(encoder);
        encoder.copyTextureToBuffer({ texture, mipLevel: 4 }, { buffer, bytesPerRow: 256 }, [1, 1]);
        device.queue.submit([encoder.finish()]);
    });
    await buffer.mapAsync(GPUMapMode.READ);
    const smallest = Array.from(new Uint8Array(buffer.getMappedRange(), 0, 4));
    buffer.unmap(); buffer.destroy();
    check('TG9: producer pass, chain.encode() and a consumer in one encoder — the 1×1 level holds what the producer drew',
        error === null && chain.levels === 5 && within(smallest, [51, 102, 153, 255]),
        `1×1 level (${smallest}), expected (51,102,153,255); validation: ${error ?? 'none'}`);
    texture.destroy();

    // A partial chain fills the levels that exist; a one-level chain is a plan with nothing in it.
    const partial = makeTexture(16, 16, 'rgba8unorm', 3);
    const next = random(9);
    const level0 = Uint8Array.from({ length: 16 * 16 * 4 }, () => Math.floor(next() * 256));
    write(partial, level0);
    const partialChain = generator.createChain(partial);
    const single = makeTexture(8, 8, 'rgba8unorm', 1);
    write(single, new Uint8Array(8 * 8 * 4).fill(77));
    const singleChain = generator.createChain(single);
    const quiet = await validated(() => { partialChain.generate(); singleChain.generate(); singleChain.encode(device.createCommandEncoder()); });
    const level1 = await readLevel(partial, 1), level2 = await readLevel(partial, 2);
    const far = [distance(level1, oracleExact(level0, 16, 16, false)), distance(level2, oracleExact(level1, 8, 8, false))];
    check('TG9: a 3-level chain over 16×16 fills its 8×8 and 4×4 levels; a one-level chain does nothing, without an error',
        quiet === null && partialChain.levels === 3 && partialChain instanceof MipChain && far.every(d => d <= 0.6) &&
        singleChain.levels === 1 && uniform(await readLevel(single), [77, 77, 77, 77], 0),
        `levels ${partialChain.levels} and ${singleChain.levels}; 8×8 and 4×4 within ${far.map(d => d.toFixed(3)).join(' and ')} of a byte of the unrounded average; validation: ${quiet ?? 'none'}`);
    partial.destroy(); single.destroy();

    // The refusals read a REAL texture's attributes: a mock in the headless suite cannot say whether
    // this host's GPUTexture has them.
    const refusal = (descriptor) => {
        const made = device.createTexture({ size: [8, 8], format: 'rgba8unorm', usage: TU.TEXTURE_BINDING | TU.RENDER_ATTACHMENT, ...descriptor });
        let message = 'accepted';
        try { generator.createChain(made); } catch (err) { message = err.message; }
        made.destroy();
        return message;
    };
    const refusals = [
        [refusal({ label: 'msaa', sampleCount: 4 }), /'msaa' has sampleCount 4/],
        [refusal({ label: 'layers', size: [8, 8, 6] }), /'layers' is 2d with 6 layer\(s\)/],
        [refusal({ label: 'volume', size: [8, 8, 8], dimension: '3d', usage: TU.TEXTURE_BINDING }), /'volume' is 3d with 8 layer\(s\)/],
        [refusal({ label: 'hdr', format: 'rgba32float' }), /'hdr' uses unsupported format rgba32float/],
        [refusal({ label: 'sampled', usage: TU.TEXTURE_BINDING }), /'sampled' lacks GPUTextureUsage\.RENDER_ATTACHMENT/],
        [refusal({ label: 'target', usage: TU.RENDER_ATTACHMENT }), /'target' lacks GPUTextureUsage\.TEXTURE_BINDING/],
        [refusal({ usage: TU.RENDER_ATTACHMENT }), /an unlabelled 8×8 texture lacks/],
    ];
    const wrong = refusals.filter(([message, pattern]) => !pattern.test(message));
    check('TG9: createChain refuses a multisampled, layered, 3D, unsupported-format or unusable texture, read from the real GPUTexture',
        wrong.length === 0, wrong.length ? wrong.map(([message, pattern]) => `expected ${pattern}, got "${message}"`).join('; ') : `${refusals.length} refusals`);
}

// ---------------------------------------------------------------------------
// TG10 — what a consumer gets (design §9.2): sampled premultiplied colour, blended with
// one / one-minus-src-alpha into an -srgb target, composites in linear light. Opacity multiplies
// colour AND alpha. A transparent texel contributes nothing, whatever colour it carried, at level 0,
// in the mips and under the sampler's filter.
//
// The texture: half-transparent red beside fully transparent GREEN. Averaged straight, that green
// bleeds into the edge; premultiplied, it cannot.
// ---------------------------------------------------------------------------
{
    const texture = premultiplied(2, 1, rgba([255, 0, 0, 128], [0, 255, 0, 0]));
    const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'nearest', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    const module = device.createShaderModule({ label: 'TG10 consumer', code: /* wgsl */ `
        struct Params { uv: vec2<f32>, lod: f32, opacity: f32 };
        @group(0) @binding(0) var card: texture_2d<f32>;
        @group(0) @binding(1) var cardSampler: sampler;
        @group(0) @binding(2) var<uniform> params: Params;
        @vertex fn vs_main(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
            return vec4<f32>(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0);
        }
        @fragment fn fs_main() -> @location(0) vec4<f32> {
            return textureSampleLevel(card, cardSampler, params.uv, params.lod) * params.opacity;
        }` });
    const over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' };
    const pipeline = device.createRenderPipeline({
        label: 'TG10 consumer', layout: 'auto',
        vertex: { module, entryPoint: 'vs_main' },
        fragment: { module, entryPoint: 'fs_main', targets: [{ format: 'rgba8unorm-srgb', blend: { color: over, alpha: over } }] },
    });
    const params = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: texture.createView() }, { binding: 1, resource: sampler }, { binding: 2, resource: { buffer: params } }] });
    const screen = device.createTexture({ size: [1, 1], format: 'rgba8unorm-srgb', usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });

    /** Composite one sample of the card over an opaque grey `background` (0 or 1) and read the pixel. */
    async function composite(uv, lod, opacity, background) {
        device.queue.writeBuffer(params, 0, new Float32Array([...uv, lod, opacity]));
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginRenderPass({ colorAttachments: [{
            view: screen.createView(), clearValue: { r: background, g: background, b: background, a: 1 }, loadOp: 'clear', storeOp: 'store' }] });
        pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.draw(3); pass.end();
        device.queue.submit([encoder.finish()]);
        return texel(await readLevel(screen));
    }
    /** The same on paper: premultiplied linear (r, g, b, a) times opacity over the background, encoded. */
    const expected = ([r, g, b, a], opacity, background) => [r, g, b].map(c => Math.round(encode(c * opacity + (1 - a * opacity) * background))).concat(255);

    const A = 128 / 255;
    const RED = [A, 0, 0, A], CLEAR = [0, 0, 0, 0], BOTH = [A / 2, 0, 0, A / 2];     // level 0's two texels, and their mean
    const cases = [
        ['half red over black', [0.25, 0.5], 0, 1, 0, RED],
        ['half red over white', [0.25, 0.5], 0, 1, 1, RED],
        ['half red at opacity ½ over black', [0.25, 0.5], 0, 0.5, 0, RED],
        ['half red at opacity ½ over white', [0.25, 0.5], 0, 0.5, 1, RED],
        ['transparent green over black', [0.75, 0.5], 0, 1, 0, CLEAR],
        ['transparent green over white', [0.75, 0.5], 0, 1, 1, CLEAR],
        ['the 1×1 level over black', [0.5, 0.5], 1, 1, 0, BOTH],
        ['the 1×1 level over white', [0.5, 0.5], 1, 1, 1, BOTH],
        ['filtered halfway between the texels, over black', [0.5, 0.5], 0, 1, 0, BOTH],
        ['filtered halfway between the texels, over white', [0.5, 0.5], 0, 1, 1, BOTH],
    ];
    const off = [], seen = [];
    for (const [name, uv, lod, opacity, background, value] of cases) {
        const got = await composite(uv, lod, opacity, background), want = expected(value, opacity, background);
        seen.push(`${name} (${got.slice(0, 3)}) for (${want.slice(0, 3)})`);
        if (!within(got, want)) off.push(`${name}: read (${got}), expected (${want})`);
    }
    check('TG10: premultiplied colour composites in linear light over black and white, with opacity on colour and alpha; a transparent texel adds nothing at level 0, in the mip or under the filter',
        off.length === 0, off.length ? off.join('; ') : seen.join(', '));
    // The failure this guards against, on paper, so the numbers above can be read against it.
    log(`        (straight-alpha mips would put green in the 1×1 level: over black (${[0.5, 0.5, 0].map(c => Math.round(encode(c * A / 2)))}) where the test reads (${expected(BOTH, 1, 0).slice(0, 3)}))`);
    texture.destroy(); screen.destroy(); params.destroy();
}

// ---------------------------------------------------------------------------
// TG13 — through the engine, the way docs/api/core-reference.md §8 shows it: the engine's device, a
// sampler from engine.textureManager.getSampler with three linear filters and anisotropy, a batch
// whose blend is one / one-minus-src-alpha, engine.createTextureBindGroup, engine.render. Nothing in
// the engine knows these classes (I7); this is the two meeting.
//
// The card is TG10's two texels, half-transparent red beside fully transparent green: in the browser
// a SourceTexture over ImageData (straight bytes, exactly these); under Node, which has no source to
// copy, the same plan over written bytes. A grey backdrop is drawn first and the card over it. The
// headless screen is rgba8unorm, so the bytes read back are the light itself.
//
// Then the card changes and is brought up to date BEFORE engine.render, with the bind group left
// alone; and the engine is destroyed first, the card after: its device was the engine's.
// ---------------------------------------------------------------------------
{
    const engine = new NullGraph();
    const init = await engine.init(null, { width: 8, height: 8 });
    if (!init.success) {
        check('TG13: through the engine — its device, its sampler cache, a blended batch, createTextureBindGroup and render', false, `engine.init failed: ${init.error}`);
    } else {
        const on = engine.device, screenFormat = engine.ctx.format;
        const RED_AND_CLEAR = [255, 0, 0, 128, 0, 255, 0, 0], BLUE = [0, 0, 255, 255, 0, 0, 255, 255];
        let view, refresh, release;
        if (inBrowser) {
            const image = new ImageData(new Uint8ClampedArray(RED_AND_CLEAR), 2, 1);
            const card = new SourceTexture(on, image, { label: 'TG13 card' });
            view = card.view;
            refresh = (bytes) => { image.data.set(bytes); card.update(); };
            release = () => card.destroy();
        } else {
            const staging = on.createTexture({ size: [2, 1], format: 'rgba8unorm-srgb', usage: TU.TEXTURE_BINDING | TU.COPY_DST });
            const texture = on.createTexture({ label: 'TG13 card', size: [2, 1], format: 'rgba8unorm-srgb', mipLevelCount: 2, usage: TU.TEXTURE_BINDING | TU.RENDER_ATTACHMENT });
            const chain = MipmapGenerator.of(on).createPremultiplyChain(texture, staging);
            view = texture.createView();
            refresh = (bytes) => { on.queue.writeTexture({ texture: staging }, new Uint8Array(bytes), { bytesPerRow: 8 }, [2, 1]); chain.generate(); };
            release = () => { texture.destroy(); staging.destroy(); };
            refresh(RED_AND_CLEAR);
        }
        const sampler = engine.textureManager.getSampler({
            magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', maxAnisotropy: 8, addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge',
        });
        // Group 0 is the engine's on every batch (camera, instances): a shader must touch both. Each
        // batch fills the screen at its own depth: the backdrop far, the card in front of it.
        const shared = (depth) => /* wgsl */ `
            @group(0) @binding(0) var<uniform> camera: array<vec4<f32>, 27>;
            @group(0) @binding(1) var<storage, read> instances: array<vec4<f32>>;
            @vertex fn vs_main(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
                let p = vec2<f32>(f32((i << 1u) & 2u), f32(i & 2u));
                return vec4<f32>(p * 2.0 - 1.0 + camera[0].x * 0.0 + instances[0].x * 0.0, ${depth}, 1.0);
            }`;
        const pass = engine.createPass({ name: 'TG13', isMainScreenPass: true });
        const backdrop = engine.createBatch(pass, {
            label: 'TG13 backdrop', strideFloats: 4, maxInstances: 1,
            shaderCode: shared('0.9') + /* wgsl */ `@fragment fn fs_main() -> @location(0) vec4<f32> { return vec4<f32>(0.5, 0.5, 0.5, 1.0); }`,
        });
        const over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' };
        const cardBatch = engine.createBatch(pass, {
            label: 'TG13 card', strideFloats: 4, maxInstances: 1, blend: { color: over, alpha: over }, depthWriteEnabled: false,
            // The left half of the screen samples the centre of the first texel, the right half the second's.
            shaderCode: shared('0.1') + /* wgsl */ `
                @group(1) @binding(0) var cardSampler: sampler;
                @group(1) @binding(1) var card: texture_2d<f32>;
                @fragment fn fs_main(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
                    return textureSampleLevel(card, cardSampler, vec2<f32>(select(0.75, 0.25, p.x < 4.0), 0.5), 0.0);
                }`,
        });
        backdrop.currentInstanceCount = 1;                  // a batch with no instances is skipped
        cardBatch.currentInstanceCount = 1;
        engine.createTextureBindGroup(cardBatch, view, sampler);

        const sides = async () => {
            engine.render([pass]);
            const screen = await readRect(engine.screenTexture, 0, 0, 0, 8, 8, 4, on);
            return [texel(screen, 4 * 8 + 1), texel(screen, 4 * 8 + 6)];
        };
        const A = 128 / 255, grey = Math.round(0.5 * 255);
        const [red, clear] = await sides();
        refresh(BLUE);
        const [left, right] = await sides();
        // On paper: premultiplied light plus what the grey shows through; a transparent texel is the grey alone.
        const wantRed = [Math.round((A + (1 - A) * 0.5) * 255), Math.round((1 - A) * 0.5 * 255), Math.round((1 - A) * 0.5 * 255), 255];
        let teardown = 'no error';
        try { engine.destroy(); release(); } catch (error) { teardown = error.message; }
        check('TG13: through the engine — its device, its sampler cache, a blended batch, createTextureBindGroup and render: the card composites over what was drawn, a transparent texel adds nothing, and a change brought in before render shows with the bind group untouched',
            screenFormat === 'rgba8unorm' && within(red, wantRed) && within(clear, [grey, grey, grey, 255]) &&
            within(left, [0, 0, 255, 255]) && within(right, [0, 0, 255, 255]) && teardown === 'no error',
            `half red over grey (${red}) for (${wantRed}); transparent green over grey (${clear}) for (${[grey, grey, grey, 255]}); after the change (${left} | ${right}); ` +
            `engine.destroy() then the card's: ${teardown}`);
    }
}

// ---------------------------------------------------------------------------
// The browser host: real sources.
// ---------------------------------------------------------------------------

/** Every `create*` call on a device, and `createView` on the given textures, counted while `fn` runs. */
function countCreates(textures, fn, on = device) {
    const counts = {}, restore = [];
    const wrap = (object, name) => {
        const own = Object.getOwnPropertyDescriptor(object, name), original = object[name];
        object[name] = function (...args) { counts[name] = (counts[name] ?? 0) + 1; return original.apply(this, args); };
        restore.push(() => { if (own) Object.defineProperty(object, name, own); else delete object[name]; });
    };
    for (let holder = on; holder && holder !== Object.prototype; holder = Object.getPrototypeOf(holder)) {
        for (const name of Object.getOwnPropertyNames(holder)) if (name.startsWith('create') && !(name in counts)) { counts[name] = 0; wrap(on, name); }
    }
    for (const texture of textures) wrap(texture, 'createView');
    try { fn(); } finally { for (const undo of restore) undo(); }
    return Object.fromEntries(Object.entries(counts).filter(([, n]) => n > 0));
}

if (inBrowser) {
    const SIZE = 4;
    const element = (width, height = width) => Object.assign(document.createElement('canvas'), { width, height });
    const fill = (canvas, style) => {
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = style;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        return canvas;
    };
    const HALF_RED = 'rgba(255, 0, 0, 0.5)';

    // -----------------------------------------------------------------------
    // TG6, first half — the copy as the browser does it (§3's external fact; measured first, in
    // B3.1a, before any of the library existed).
    //
    // A canvas filled with rgba(255, 0, 0, 0.5), copied with premultipliedAlpha: true into an -srgb
    // texture. The WebGPU CTS says the copy premultiplies the ENCODED colour and stores it unchanged:
    // (128, 0, 0, 128). Every read then decodes 128 to 0.216, where linear premultiplied red at half
    // alpha is 0.502: the dark fringe §5 exists to remove. If this reads 188, the browser premultiplies
    // in linear light, the design's §5 is wrong, and the premultiply pass must go.
    // -----------------------------------------------------------------------
    /** Copy a square `source` whole into a new texture, with no help from the library, and read its bytes back. */
    const copied = async (source, format, premultipliedAlpha, size = SIZE) => {
        const texture = device.createTexture({ size: [size, size], format, usage: TU.COPY_DST | TU.RENDER_ATTACHMENT | TU.COPY_SRC });
        device.queue.copyExternalImageToTexture({ source }, { texture, colorSpace: 'srgb', premultipliedAlpha }, [size, size]);
        const data = await readLevel(texture);
        texture.destroy();
        return data;
    };
    const canvas = fill(element(SIZE), HALF_RED);
    const direct = await copied(canvas, 'rgba8unorm-srgb', true);
    check('TG6: a direct premultiplied copy of a half-transparent red canvas into rgba8unorm-srgb stores (128, 0, 0, 128) — the encoded colour times alpha',
        uniform(direct, [128, 0, 0, 128]),
        `read (${texel(direct)}); 188 in red would mean the copy premultiplies in linear light: stop and revise §5`);
    const straight = await copied(canvas, 'rgba8unorm-srgb', false);
    check('TG6: the same canvas copied with premultipliedAlpha: false stores its straight colour (255, 0, 0, 128) — what the staging texture holds',
        uniform(straight, [255, 0, 0, 128]), `read (${texel(straight)})`);

    // For the record (design §10.1), not a gate: the same copy from each kind of source, and one
    // colour at very low alpha (§5, "Precision").
    const pixels = new Uint8ClampedArray(SIZE * SIZE * 4);
    for (let i = 0; i < SIZE * SIZE; i++) pixels.set([255, 0, 0, 128], i * 4);
    log('  measured — half-transparent red, by source, format and premultipliedAlpha:');
    for (const [name, source] of [['HTMLCanvasElement (2d)', canvas], ['OffscreenCanvas (2d)', fill(new OffscreenCanvas(SIZE, SIZE), HALF_RED)],
        ['ImageBitmap of the canvas', await createImageBitmap(canvas)], ['ImageData (255, 0, 0, 128)', new ImageData(pixels, SIZE, SIZE)]]) {
        const cells = [];
        for (const [format, premultiplied] of [['rgba8unorm-srgb', true], ['rgba8unorm-srgb', false], ['rgba8unorm', true], ['rgba8unorm', false]]) {
            cells.push(`${format} ${premultiplied ? 'premultiplied' : 'straight'} (${texel(await copied(source, format, premultiplied))})`);
        }
        log(`    ${name}: ${cells.join(' · ')}`);
    }
    const faint = fill(element(SIZE), 'rgba(200, 100, 50, 0.02)');
    log(`    a canvas filled with rgba(200, 100, 50, 0.02): straight (${texel(await copied(faint, 'rgba8unorm-srgb', false))}) · ` +
        `premultiplied (${texel(await copied(faint, 'rgba8unorm-srgb', true))})`);

    // -----------------------------------------------------------------------
    // TG6, second half — the same canvas through SourceTexture: level 0 holds 188, and at every level
    // the colour a shader reads, divided by alpha, is the canvas's own red (1.0). Through the direct
    // copy that ratio is 0.43 at half alpha.
    // -----------------------------------------------------------------------
    /** Read every level, and the worst |red ÷ alpha − 1| over the texels with alpha ≥ 0.1. */
    const ratios = async (texture) => {
        let worstRatio = 0, counted = 0;
        const levels = [];
        for (let i = 0; i < texture.mipLevelCount; i++) {
            const data = await readLevel(texture, i);
            levels.push(data);
            for (let t = 0; t < data.length / 4; t++) {
                const a = data[t * 4 + 3] / 255;
                if (a < 0.1) continue;
                counted++;
                worstRatio = Math.max(worstRatio, Math.abs(decode(data[t * 4]) / a - 1));
            }
        }
        return { levels, worstRatio, counted };
    };
    {
        const card = new SourceTexture(device, fill(element(64), HALF_RED), { extraUsage: TU.COPY_SRC, label: 'TG6 card' });
        const { levels, worstRatio, counted } = await ratios(card.texture);
        check('TG6: through SourceTexture the same canvas reads (188, 0, 0, 128) at level 0, and red ÷ alpha is 1.0 ± 3% at every level',
            card.format === 'rgba8unorm-srgb' && card.mipLevelCount === 7 && card.premultipliedAlpha && uniform(levels[0], [188, 0, 0, 128]) && worstRatio <= 0.03 && counted === 5461,
            `level 0 (${texel(levels[0])}), 1×1 level (${texel(levels.at(-1))}); worst |red ÷ alpha − 1| over ${counted} texels of ${levels.length} levels: ${(worstRatio * 100).toFixed(2)}% ` +
            `(the direct copy: ${(Math.abs(decode(128) / (128 / 255) - 1) * 100).toFixed(0)}% low)`);
        card.destroy();

        // A soft edge is where it matters: an orange disc whose rim the canvas antialiases, so alpha takes
        // every value. Held to TG2's standard, from the canvas's own straight bytes: level 0 is those
        // bytes premultiplied in linear light, and each level below is the area average of the one above.
        // (A ratio is the wrong measure here: near alpha 0.1 one byte of rounding is several per cent.)
        const disc = element(64);
        const ctx = disc.getContext('2d');
        ctx.fillStyle = 'rgb(255, 140, 20)';
        ctx.beginPath(); ctx.arc(31.3, 32.6, 22.4, 0, Math.PI * 2); ctx.fill();
        const plain = await copied(disc, 'rgba8unorm-srgb', false, 64);
        const level0 = Uint8Array.from(plain, (b, i) => (i % 4 === 3 ? b : Math.round(encode(decode(b) * plain[i - i % 4 + 3] / 255))));
        const soft = new SourceTexture(device, disc, { extraUsage: TU.COPY_SRC, label: 'TG6 disc' });
        const edge = await ratios(soft.texture);
        const partial = Array.from({ length: 64 * 64 }, (_, t) => plain[t * 4 + 3]).filter(a => a > 0 && a < 255).length;
        const off = [distance(edge.levels[0], level0)];
        for (let i = 1, size = 64; i < edge.levels.length; i++, size >>= 1) off.push(distance(edge.levels[i], oracleStep(edge.levels[i - 1], size, size, true)));
        check('TG6: a disc with an antialiased rim, through SourceTexture — level 0 is its straight colour times alpha in linear light, and every level the area average of the one above (±1)',
            partial > 50 && off.every(d => d <= 1),
            `${partial} partly covered texels at level 0; worst difference by level: ${off.join(', ')} byte(s); ` +
            `red ÷ alpha where alpha ≥ 0.1: within ${(edge.worstRatio * 100).toFixed(2)}% of the canvas's`);
        soft.destroy();
    }

    // Each kind of source the copy takes, as the browser's own object: the kind check reads its tag
    // and the size its attributes, which a fake in the headless suite can only imitate.
    {
        const half = fill(element(8, 4), HALF_RED);
        const blob = await new Promise(resolve => half.toBlob(resolve, 'image/png'));
        const image = new Image();
        image.src = URL.createObjectURL(blob);
        await image.decode();
        image.width = 100;                                  // its layout width: not the size the copy reads
        const data = new ImageData(8, 4);
        for (let i = 0; i < 32; i++) data.data.set([255, 0, 0, 128], i * 4);
        const frame = new VideoFrame(half, { timestamp: 0 });
        const sources = [['HTMLCanvasElement', half], ['OffscreenCanvas', fill(new OffscreenCanvas(8, 4), HALF_RED)], ['ImageBitmap', await createImageBitmap(half)],
            ['ImageData', data], ['HTMLImageElement', image], ['VideoFrame', frame]];
        const off = [], seen = [];
        for (const [name, source] of sources) {
            try {
                const t = new SourceTexture(device, source, { extraUsage: TU.COPY_SRC });
                const level0 = await readLevel(t.texture), top = await readLevel(t.texture, t.mipLevelCount - 1);
                seen.push(`${name} ${t.width}×${t.height} (${texel(level0)})`);
                if (t.width !== 8 || t.height !== 4 || t.mipLevelCount !== 4 || !uniform(level0, [188, 0, 0, 128]) || !uniform(top, [188, 0, 0, 128])) {
                    off.push(`${name}: ${t.width}×${t.height}, ${t.mipLevelCount} levels, level 0 (${texel(level0)}), 1×1 (${texel(top)})`);
                }
                t.destroy();
            } catch (error) { off.push(`${name}: ${error.message}`); }
        }
        frame.close();
        URL.revokeObjectURL(image.src);
        // A closed frame is 0×0: refused here, by name, not left to the browser's copy.
        let closed = 'accepted';
        try { new SourceTexture(device, frame); } catch (error) { closed = error.message; }
        check('TG6: every kind of source uploads through SourceTexture — canvas, OffscreenCanvas, ImageBitmap, ImageData, image, VideoFrame — and a closed frame is refused',
            off.length === 0 && /the source is 0×0/.test(closed), off.length ? off.join('; ') : `${seen.join(', ')}; closed: "${closed.slice(0, 60)}…"`);
    }

    // The other plans on a real device (T3 holds them against a mock). Without a staging the copy lands
    // in level 0 of the mipmapped texture itself: premultiplied by the copy on the encoded values, which
    // is right where nothing decodes (sRGB: false), or straight. A constant colour, so every level and a
    // warm update must read the same.
    {
        const half = fill(element(8), HALF_RED);
        const off = [], seen = [];
        for (const [name, options, format, levels, want] of [
            ['sRGB: false', { sRGB: false }, 'rgba8unorm', 4, [128, 0, 0, 128]],
            ['premultipliedAlpha: false', { premultipliedAlpha: false }, 'rgba8unorm-srgb', 4, [255, 0, 0, 128]],
            ['mipmaps: false', { mipmaps: false }, 'rgba8unorm-srgb', 1, [188, 0, 0, 128]],
            ['mipmaps: false with premultipliedAlpha: false', { mipmaps: false, premultipliedAlpha: false }, 'rgba8unorm-srgb', 1, [255, 0, 0, 128]],
        ]) {
            const t = new SourceTexture(device, half, { extraUsage: TU.COPY_SRC, ...options });
            const last = t.mipLevelCount - 1;
            const level0 = await readLevel(t.texture), top = await readLevel(t.texture, last);
            t.update();
            const again = await readLevel(t.texture, last);
            seen.push(`${name}: ${t.format}, ${t.texture.mipLevelCount} level(s), (${texel(level0)})`);
            if (t.format !== format || t.mipLevelCount !== levels || t.texture.mipLevelCount !== levels || !uniform(level0, want) || !uniform(top, want) || !uniform(again, want)) {
                off.push(`${name}: ${t.format}, ${t.texture.mipLevelCount} level(s), level 0 (${texel(level0)}), last level (${texel(top)}), after update() (${texel(again)}); expected (${want})`);
            }
            t.destroy();
        }
        check('TG6: the other plans on a real device — sRGB: false, premultipliedAlpha: false, mipmaps: false — store what their copy gives at every level, and again after update()',
            off.length === 0, off.length ? off.join('; ') : seen.join('; '));
    }

    // A playing video, from a canvas's capture stream: the per-frame use. Its frames are opaque and go
    // through the browser's video path, so only the size and the rough colour are held. Whether a
    // headless browser delivers a frame at all is not ours to promise: without one this is NOT RUN.
    {
        const stage = element(64, 32);
        const paint = (style) => fill(stage, style);
        paint('rgb(255, 0, 0)');
        const video = document.createElement('video');
        video.muted = true;
        video.srcObject = stage.captureStream();
        // A capture stream emits a frame when its canvas is painted: keep painting until one arrives.
        const nextFrame = (style) => new Promise((resolve, reject) => {
            const nudge = setInterval(() => paint(style), 40);
            const limit = setTimeout(() => { clearInterval(nudge); reject(new Error('no video frame within 4 s')); }, 4000);
            video.requestVideoFrameCallback(() => { clearInterval(nudge); clearTimeout(limit); resolve(); });
        });
        let texture = null, started = false, outcome;
        try {
            const first = nextFrame('rgb(255, 0, 0)');
            await Promise.race([video.play(), new Promise((_, reject) => setTimeout(() => reject(new Error('play() did not start within 4 s')), 4000))]);
            await first;
            started = true;
            video.width = 300;                              // its layout width: not the frame's
            texture = new SourceTexture(device, video, { extraUsage: TU.COPY_SRC, label: 'TG6 video' });
            const red = texel(await readLevel(texture.texture, texture.mipLevelCount - 1));
            // The stream lags the canvas by a frame or more: update on each frame until the blue one is in.
            let blue = red, frames = 0;
            while (frames < 30 && !(blue[2] > 200 && blue[0] < 60)) {
                await nextFrame('rgb(0, 0, 255)');
                texture.update();
                blue = texel(await readLevel(texture.texture, texture.mipLevelCount - 1));
                frames++;
            }
            outcome = { ok: texture.width === 64 && texture.height === 32 && texture.mipLevelCount === 7 && red[0] > 200 && red[2] < 60 && blue[2] > 200 && blue[0] < 60,
                detail: `video ${video.videoWidth}×${video.videoHeight} (layout width ${video.width}), texture ${texture.width}×${texture.height}; 1×1 level (${red}), ` +
                    `then (${blue}) ${frames} frame(s) after the canvas turned blue, by update()` };
        } catch (error) {
            // No frame at all is the browser's doing and is reported as not run; anything after the first frame is ours.
            outcome = started ? { ok: false, detail: error.message } : { skipped: error.message };
        }
        if (outcome.skipped) log(`  (TG6 video NOT RUN: ${outcome.skipped})`);
        else check('TG6: a playing HTMLVideoElement uploads at its video size, and update() brings a later frame to every level', outcome.ok, outcome.detail);
        texture?.destroy();
        video.srcObject.getTracks().forEach(track => track.stop());
        video.srcObject = null;
    }

    // -----------------------------------------------------------------------
    // TG7 — orientation and size. A white marker in the canvas's top-left corner lands in row 0 of
    // the texture, and flipY moves it to the last row; 1920 × 1080 has 11 levels.
    // -----------------------------------------------------------------------
    {
        const W = 1920, H = 1080;
        const page = element(W, H);
        const ctx = page.getContext('2d');
        ctx.fillStyle = 'rgb(0, 0, 0)'; ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = 'rgb(255, 255, 255)'; ctx.fillRect(0, 0, 64, 64);
        const corners = async (options) => {
            const t = new SourceTexture(device, page, { extraUsage: TU.COPY_SRC, ...options });
            const result = { levels: t.mipLevelCount, top: texel(await readRect(t.texture, 0, 8, 8, 1, 1)), bottom: texel(await readRect(t.texture, 0, 8, H - 9, 1, 1)),
                last: levelSize(t.texture, t.mipLevelCount - 1).join('×') };
            t.destroy();
            return result;
        };
        const upright = await corners({}), flipped = await corners({ flipY: true });
        check('TG7: the canvas\'s top-left marker lands in row 0; flipY moves it to the last row; 1920×1080 has 11 levels',
            upright.levels === 11 && upright.last === '1×1' && upright.top[0] === 255 && upright.bottom[0] === 0 && flipped.top[0] === 0 && flipped.bottom[0] === 255,
            `levels ${upright.levels} down to ${upright.last}; upright: row 8 (${upright.top}), row ${H - 9} (${upright.bottom}); flipY: row 8 (${flipped.top}), row ${H - 9} (${flipped.bottom})`);
    }

    // -----------------------------------------------------------------------
    // TG8 — update(): the canvas's new content reaches level 0 and the 1 × 1 level, and the call makes
    // no GPU object but its command encoder (I3). The staging texture is found by wrapping createTexture.
    // -----------------------------------------------------------------------
    {
        const page = fill(element(64), 'rgb(255, 0, 0)');
        const textures = [];
        const createTexture = device.createTexture;
        device.createTexture = function (...args) { const t = createTexture.apply(this, args); textures.push(t); return t; };
        const card = new SourceTexture(device, page, { extraUsage: TU.COPY_SRC, label: 'TG8 card' });
        delete device.createTexture;
        const before = [texel(await readLevel(card.texture)), texel(await readLevel(card.texture, 6))];
        fill(page, 'rgb(0, 0, 255)');
        const made = countCreates(textures, () => card.update());
        const after = [texel(await readLevel(card.texture)), texel(await readLevel(card.texture, 6))];
        const view = card.view, texture = card.texture;
        card.update();
        check('TG8: update() brings the canvas\'s new content to level 0 and to the 1×1 level, and creates nothing but a command encoder',
            textures.length === 2 && before.every(p => within(p, [255, 0, 0, 255])) && after.every(p => within(p, [0, 0, 255, 255])) &&
            JSON.stringify(made) === '{"createCommandEncoder":1}' && card.view === view && card.texture === texture,
            `before (${before.join(' | ')}), after (${after.join(' | ')}); created during update(): ${JSON.stringify(made)}`);

        // The refusals a real canvas can provoke: resized under the texture, and gone to 0×0.
        page.width = 32;
        let resized = 'accepted', closed = 'accepted';
        try { card.update(); } catch (error) { resized = error.message; }
        const bitmap = await createImageBitmap(fill(element(64), 'rgb(0, 255, 0)'));
        card.update(bitmap);                                 // a replacement of another kind, the same size
        const green = texel(await readLevel(card.texture, 6));
        bitmap.close();
        try { card.update(); } catch (error) { closed = error.message; }
        check('TG8: a resized canvas and a closed bitmap are refused by name; a same-size bitmap replaces the canvas',
            /the source is now 32×64 but the texture is 64×64/.test(resized) && within(green, [0, 255, 0, 255]) && /the source is 0×0/.test(closed) && /copy before close\(\)/.test(closed),
            `resized: "${resized.slice(0, 70)}…"; replacement 1×1 level (${green}); closed: "${closed.slice(0, 50)}…"`);
        card.destroy();
    }

    // -----------------------------------------------------------------------
    // TG8 — what the BROWSER refuses (design §8, I8). T10 holds this against a mock; here Chrome throws
    // it itself. A refused copy is rethrown saying what was being done, with the browser's own error as
    // its cause and the way out; it is not taken for a source that is not ready; and the object goes on
    // working with the source it had.
    //
    // The image that is not origin-clean comes from a second origin under this suite's control: the
    // same server by its other loopback name, asked for a file other origins may embed
    // (?corp=cross-origin, test/gpu/browser-run.mjs). A server that does not send that header gives a
    // page under COEP no file at all, and these two checks are then NOT RUN (npm run dev:serve).
    // -----------------------------------------------------------------------
    {
        const elsewhere = `${location.protocol}//${location.hostname === 'localhost' ? '127.0.0.1' : 'localhost'}:${location.port}`;
        const path = new URL('./half-red-8x4.png', import.meta.url).pathname;
        const load = async (src) => { const image = new Image(); image.src = src; try { await image.decode(); return image; } catch { return null; } };
        const local = await load(path), foreign = await load(`${elsewhere}${path}?corp=cross-origin`);
        if (!local || !foreign) {
            log(`  (TG8's cross-origin refusals NOT RUN: ${!local ? 'the fixture did not load' : `${elsewhere} served no image this page may embed`})`);
        } else {
            // The same file from this origin uploads: what follows is about the origin, not the picture.
            const clean = new SourceTexture(device, local, { extraUsage: TU.COPY_SRC, label: 'same origin' });
            const cleanTexel = texel(await readLevel(clean.texture));
            clean.destroy();
            let refusal = null;
            try { new SourceTexture(device, foreign, { label: 'elsewhere' }); } catch (error) { refusal = error; }
            check('TG8: an image that is not origin-clean is refused by the browser, and rethrown with what was being done, the browser\'s own error as its cause, and the way out',
                within(cleanTexel, [188, 0, 0, 128]) && refusal !== null && /^SourceTexture 'elsewhere': the copy was refused — SecurityError: /.test(refusal.message) &&
                /not origin-clean: serve it with CORS and set crossOrigin/.test(refusal.message) && refusal.cause?.name === 'SecurityError' && !/0×0|has not loaded/.test(refusal.message),
                `the file from this origin (${cleanTexel}); from ${elsewhere}: "${refusal?.message ?? 'accepted'}"; cause: ${refusal?.cause?.name}`);

            // A replacement the browser refuses: the texture and its source stay as they were.
            const page = fill(element(8, 4), 'rgb(0, 0, 255)');
            const card = new SourceTexture(device, page, { extraUsage: TU.COPY_SRC, label: 'kept' });
            const top = card.mipLevelCount - 1;
            let refused = null, later = 'no error';
            try { card.update(foreign); } catch (error) { refused = error; }
            const untouched = texel(await readLevel(card.texture, top));
            let original = [], replaced = [];
            try {
                fill(page, 'rgb(0, 255, 0)');
                card.update();                               // the canvas again, not the refused image
                original = texel(await readLevel(card.texture, top));
                card.update(local);                          // and a replacement the browser accepts
                replaced = texel(await readLevel(card.texture, top));
            } catch (error) { later = error.message; }       // the refused image was kept: a failure, said as one
            check('TG8: a replacement the browser refuses leaves the texture and its source as they were — update() then uploads the original source, and an accepted replacement after that',
                refused !== null && /^SourceTexture\.update 'kept': the copy was refused — SecurityError: /.test(refused.message) && refused.cause?.name === 'SecurityError' &&
                later === 'no error' && within(untouched, [0, 0, 255, 255]) && within(original, [0, 255, 0, 255]) && within(replaced, [188, 0, 0, 128]),
                `refused: "${refused?.message.slice(0, 80) ?? 'accepted'}…"; the 1×1 level after the refusal (${untouched}), after update() with the canvas repainted (${original}), ` +
                `after update(the image from this origin) (${replaced}); the updates after the refusal: ${later}`);
            card.destroy();
        }
    }

    // -----------------------------------------------------------------------
    // TG6 — video that has met a codec. The capture-stream video above never does. Here the browser
    // records a WebM (MediaRecorder over a canvas's stream) and takes it back through MediaSource, which
    // lets the test hold the element in each state:
    //   - with the file's first bytes alone (all that comes before its first Cluster) the element knows
    //     its size and has no frame: readyState 1. The browser refuses the copy. What Chrome throws was
    //     measured before this gate was written: an OperationError, where the specification says
    //     InvalidStateError (and Chrome prints a console warning beside it, which the runner counts in
    //     its note). Either is rethrown with what was being done, its cause and the way out;
    //   - with the rest appended, and playing, it uploads at its own size, in its colour as far as a
    //     lossy codec keeps it.
    // Then a VideoFrame out of a VideoDecoder: the codec's planar YUV, not a canvas's RGBA.
    // A browser without a recorder, MediaSource or the codec leaves that part NOT RUN.
    // -----------------------------------------------------------------------
    {
        const soon = (promise, what, ms = 4000) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`${what} did not happen within ${ms / 1000} s`)), ms))]);
        const stage = fill(element(64, 32), 'rgb(255, 0, 0)');
        const reddish = (c) => c[0] > 200 && c[1] < 60 && c[2] < 60 && c[3] === 255;

        let recorded = null, video = null, url = null;
        try {
            const RECORD = 'video/webm;codecs=vp8', PLAY = 'video/webm; codecs="vp8"';
            if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported(RECORD)) throw new Error('this browser records no VP8 WebM');
            if (typeof MediaSource === 'undefined' || !MediaSource.isTypeSupported(PLAY)) throw new Error('this browser has no MediaSource for VP8 WebM');
            const stream = stage.captureStream();
            const recorder = new MediaRecorder(stream, { mimeType: RECORD });
            const chunks = [];
            recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
            const stopped = new Promise(resolve => { recorder.onstop = resolve; });
            recorder.start(100);
            // A page's first recorder takes seconds to deliver (measured: 3 s): paint until it has, or give up.
            const began = performance.now();
            while (chunks.reduce((n, chunk) => n + chunk.size, 0) < 1200 && performance.now() - began < 8000) {
                fill(stage, 'rgb(255, 0, 0)');           // a capture stream emits a frame when its canvas is painted
                await new Promise(resolve => setTimeout(resolve, 40));
            }
            recorder.stop();
            await soon(stopped, 'the recorder\'s stop');
            stream.getTracks().forEach(track => track.stop());
            const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
            // The initialisation segment ends where the first Cluster (ID 1F 43 B6 75) begins.
            let cluster = -1;
            for (let i = 0; i + 3 < bytes.length && cluster < 0; i++) {
                if (bytes[i] === 0x1f && bytes[i + 1] === 0x43 && bytes[i + 2] === 0xb6 && bytes[i + 3] === 0x75) cluster = i;
            }
            if (cluster <= 0 || bytes.length - cluster < 200) {
                throw new Error(`the recorder wrote ${bytes.length} B and no frames in ${((performance.now() - began) / 1000).toFixed(1)} s`);
            }
            recorded = { head: bytes.slice(0, cluster), rest: bytes.slice(cluster), size: bytes.length };

            const media = new MediaSource();
            video = document.createElement('video');
            video.muted = true;
            video.src = url = URL.createObjectURL(media);
            await soon(new Promise(resolve => media.addEventListener('sourceopen', resolve, { once: true })), 'sourceopen');
            const buffer = media.addSourceBuffer(PLAY);
            recorded.append = (data) => soon(new Promise((resolve, reject) => {
                buffer.addEventListener('updateend', resolve, { once: true });
                buffer.addEventListener('error', () => reject(new Error('the source buffer refused the bytes')), { once: true });
                buffer.appendBuffer(data);
            }), 'the append');
            const metadata = new Promise(resolve => video.addEventListener('loadedmetadata', resolve, { once: true }));
            await recorded.append(recorded.head);
            await soon(metadata, 'loadedmetadata');
        } catch (error) {
            log(`  (TG6 recorded video NOT RUN: ${error.message})`);
            recorded = null;
        }

        if (recorded) {
            // The element has its size and no frame.
            const state = `readyState ${video.readyState}, ${video.videoWidth}×${video.videoHeight}`;
            let refusal = null, accepted = null;
            try {
                const t = new SourceTexture(device, video, { label: 'no frame yet' });
                accepted = `${t.width}×${t.height}`;
                t.destroy();
            } catch (error) { refusal = error; }
            if (video.readyState !== 1 || video.videoWidth !== 64) {
                log(`  (TG6 video without a frame NOT RUN: with its first ${recorded.head.length} B alone the element is at ${state})`);
            } else {
                check('TG6: a video that has its size and no frame yet is refused by the browser, and rethrown with what was being done, the browser\'s own error as its cause, and the way out',
                    refusal !== null && /^SourceTexture 'no frame yet': the copy was refused — (OperationError|InvalidStateError): /.test(refusal.message) &&
                    /The usual causes: an image or video that has not loaded/.test(refusal.message) && /a video's 'loadeddata'/.test(refusal.message) &&
                    ['OperationError', 'InvalidStateError'].includes(refusal.cause?.name) && !/origin-clean/.test(refusal.message),
                    `${state}: ${refusal ? `"${refusal.message}"; cause: ${refusal.cause?.name}` : `ACCEPTED at ${accepted}`}`);
            }

            // The rest of the file: frames out of the VP8 decoder. Only the browser's part may leave this
            // not run; whatever SourceTexture throws over a playing video is a failure.
            let playing = false;
            try {
                const loaded = new Promise(resolve => video.addEventListener('loadeddata', resolve, { once: true }));
                await recorded.append(recorded.rest);
                await soon(loaded, 'loadeddata');
                const frame = new Promise(resolve => video.requestVideoFrameCallback(resolve));
                await soon(video.play(), 'play()');
                await soon(frame, 'a decoded frame');
                playing = true;
            } catch (error) { log(`  (TG6 decoded video NOT RUN: ${error.message})`); }
            if (playing) {
                let texture = null, colour = [], threw = null;
                try {
                    texture = new SourceTexture(device, video, { extraUsage: TU.COPY_SRC, label: 'recorded video' });
                    colour = texel(await readLevel(texture.texture, texture.mipLevelCount - 1));
                } catch (error) { threw = error.message; }
                check('TG6: a video the browser decodes — VP8 from a WebM it recorded, through MediaSource — uploads at its own size and in its colour',
                    threw === null && texture.width === 64 && texture.height === 32 && texture.mipLevelCount === 7 && reddish(colour),
                    threw ?? `${recorded.size} B recorded, ${recorded.head.length} B of it before the first frame; playing at readyState ${video.readyState}: ` +
                    `texture ${texture.width}×${texture.height}, 1×1 level (${colour})`);
                texture?.destroy();
            }
            video.pause();
            video.removeAttribute('src');
            video.load();
        }
        if (url) URL.revokeObjectURL(url);

        // A frame straight out of a decoder: VideoEncoder to VideoDecoder, with no element and no container.
        // As above: the codec may leave this not run, SourceTexture may not.
        let frame = null;
        const decoded = [];
        try {
            const config = { codec: 'vp8', width: 64, height: 32, bitrate: 500_000, framerate: 30 };
            if (typeof VideoEncoder === 'undefined' || !(await VideoEncoder.isConfigSupported(config)).supported) throw new Error('this browser encodes no VP8');
            const encoded = [], failed = [];
            const encoder = new VideoEncoder({ output: (chunk, metadata) => encoded.push({ chunk, metadata }), error: (error) => failed.push(error.message) });
            encoder.configure(config);
            const input = new VideoFrame(stage, { timestamp: 0 });
            encoder.encode(input, { keyFrame: true });
            input.close();
            await soon(encoder.flush(), 'the encoder\'s flush');
            encoder.close();
            if (encoded.length === 0) throw new Error(failed[0] ?? 'the encoder gave no chunk');
            const decoder = new VideoDecoder({ output: (out) => decoded.push(out), error: (error) => failed.push(error.message) });
            decoder.configure(encoded[0].metadata?.decoderConfig ?? { codec: 'vp8', codedWidth: 64, codedHeight: 32 });
            decoder.decode(encoded[0].chunk);
            await soon(decoder.flush(), 'the decoder\'s flush');
            decoder.close();
            if (decoded.length === 0) throw new Error(failed[0] ?? 'the decoder gave no frame');
            if (/^(RGB|BGR)/.test(decoded[0].format ?? '')) throw new Error(`the decoder gave a ${decoded[0].format} frame, not the codec's YUV`);
            frame = decoded[0];
        } catch (error) { log(`  (TG6 decoded VideoFrame NOT RUN: ${error.message})`); }
        if (frame) {
            let t = null, colour = [], threw = null;
            try {
                t = new SourceTexture(device, frame, { extraUsage: TU.COPY_SRC, label: 'decoded frame' });
                colour = texel(await readLevel(t.texture, t.mipLevelCount - 1));
            } catch (error) { threw = error.message; }
            check('TG6: a VideoFrame out of a VideoDecoder — the codec\'s planar YUV, not a canvas\'s RGBA — uploads at its display size and in its colour',
                threw === null && t.width === 64 && t.height === 32 && t.mipLevelCount === 7 && reddish(colour),
                threw ?? `a ${frame.format} frame, ${frame.codedWidth}×${frame.codedHeight} coded, ${frame.displayWidth}×${frame.displayHeight} shown, matrix ${frame.colorSpace?.matrix}: ` +
                `texture ${t.width}×${t.height}, 1×1 level (${colour})`);
            t?.destroy();
        }
        decoded.forEach(f => f.close());
    }

    // -----------------------------------------------------------------------
    // TG12 — in a worker (design §7.1, §9.2): no document, no HTML elements, a device of the worker's
    // own. The sources a worker has are an OffscreenCanvas, an ImageBitmap, ImageData and a VideoFrame.
    //
    // A module worker has no import map, and the library's entry imports gl-matrix by name: so the page
    // hands the worker the entry with that one import resolved, as a bundler does for an application.
    // test/textures-gpu/worker.js is the other half.
    // -----------------------------------------------------------------------
    {
        const entry = await (await fetch(new URL('../../dist/index.js', import.meta.url))).text();
        const glMatrix = new URL('../../node_modules/gl-matrix/esm/index.js', import.meta.url).href;
        const resolved = entry.replace(/from\s*(["'])gl-matrix\1/g, () => `from "${glMatrix}"`);
        const library = URL.createObjectURL(new Blob([resolved], { type: 'text/javascript' }));
        const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
        const report = await new Promise((resolve) => {
            const limit = setTimeout(() => resolve({ threw: 'no answer from the worker within 30 s' }), 30000);
            worker.onmessage = (event) => { clearTimeout(limit); resolve(event.data); };
            worker.onerror = (event) => { clearTimeout(limit); resolve({ threw: `the worker did not start: ${event.message ?? 'no message'}` }); };
            worker.postMessage({ library });
        });
        worker.terminate();
        URL.revokeObjectURL(library);
        const kinds = ['OffscreenCanvas', 'ImageBitmap', 'ImageData', 'VideoFrame'];
        const sources = report.sources ?? {};
        check('TG12: in a dedicated worker, with no document — SourceTexture over an OffscreenCanvas, an ImageBitmap, ImageData and a VideoFrame, update(), the refusal of what is not a source, and a chain for a drawn texture read as they do on the page',
            resolved !== entry && !report.threw && report.where === 'DedicatedWorkerGlobalScope' && report.dom === false && report.errors?.length === 0 &&
            kinds.every(kind => sources[kind]?.size === '8×4' && sources[kind].levels === 4 && within(sources[kind].level0, [188, 0, 0, 128]) && within(sources[kind].top, [188, 0, 0, 128])) &&
            within(report.updated ?? [], [0, 0, 255, 255]) && /^SourceTexture: Object is not a source/.test(report.refusal ?? '') && within(report.chain ?? [], [85, 85, 85, 255]),
            report.threw ? report.threw : `${report.where}, DOM ${report.dom ? 'present' : 'absent'}; ${kinds.map(kind => `${kind} ${sources[kind]?.size} (${sources[kind]?.level0})`).join(', ')}; ` +
            `after update() (${report.updated}); a plain object: "${String(report.refusal).slice(0, 44)}…"; the chain's 1×1 level of [255, 0, 0]: (${report.chain}); ` +
            `WebGPU errors in the worker: ${report.errors?.length ? report.errors.join(' | ') : 'none'}`);
    }
} else {
    log('  (TG6, TG7, TG8, TG12 not run: they need a canvas, an image, a video or a worker — browser host only)');
}

// ---------------------------------------------------------------------------
// I3 on both hosts, for the half that needs no canvas: a warm chain.generate() makes nothing but
// its command encoder.
// ---------------------------------------------------------------------------
{
    const staging = device.createTexture({ size: [64, 64], format: 'rgba8unorm-srgb', usage: TU.TEXTURE_BINDING | TU.COPY_DST });
    const texture = makeTexture(64, 64, 'rgba8unorm-srgb');
    const chain = generator.createPremultiplyChain(texture, staging);
    chain.generate();
    const made = countCreates([texture, staging], () => { chain.generate(); chain.generate(); });
    check('I3: a warm chain.generate() creates nothing but its command encoder', JSON.stringify(made) === '{"createCommandEncoder":2}', `created by two calls: ${JSON.stringify(made)}`);
    texture.destroy(); staging.destroy();
}

// ---------------------------------------------------------------------------
// TG11 — a lost device (design §8): nothing here brings it back, and nothing pretends. The loss is
// the one an application can cause, device.destroy(); after a driver's reset a device is in the same
// state. What a lost device does with a call is the platform's own, and is MEASURED AND PRINTED: the
// library neither adds a throw of its own nor catches one. Then the way back the design gives: a new
// device has its own generator and compiles its own pipelines, and what is made on it is right.
// ---------------------------------------------------------------------------
{
    const gone = await (await navigator.gpu.requestAdapter()).requestDevice();
    const old = MipmapGenerator.of(gone);
    const texture = gone.createTexture({ label: 'on the device to be lost', size: [8, 8], format: 'rgba8unorm', mipLevelCount: 4, usage: READABLE });
    gone.queue.writeTexture({ texture }, new Uint8Array(8 * 8 * 4).fill(200), { bytesPerRow: 32 }, [8, 8]);
    const chain = old.createChain(texture);
    chain.generate();
    const alive = texel(await readLevel(texture, 3, 4, gone));
    const page = inBrowser ? Object.assign(document.createElement('canvas'), { width: 8, height: 8 }) : null;
    if (page) {
        const ctx = page.getContext('2d');
        ctx.fillStyle = 'rgb(255, 0, 0)';
        ctx.fillRect(0, 0, 8, 8);
    }
    const card = page ? new SourceTexture(gone, page, { label: 'card on the device to be lost' }) : null;
    await gone.queue.onSubmittedWorkDone();

    gone.destroy();
    const lost = await gone.lost;

    const said = [];
    const attempt = (what, fn) => {
        try { fn(); said.push(`${what} returns`); } catch (error) { said.push(`${what} THROWS ${error.name}: ${error.message.split('\n')[0]}`); }
    };
    attempt('chain.generate()', () => chain.generate());
    attempt('chain.encode()', () => chain.encode(gone.createCommandEncoder()));
    attempt('createChain()', () => old.createChain(gone.createTexture({ size: [4, 4], format: 'rgba8unorm', mipLevelCount: 3, usage: READABLE })));
    attempt('generate(texture)', () => old.generate(texture));
    if (card) {
        attempt('update()', () => card.update());
        attempt('new SourceTexture()', () => new SourceTexture(gone, page));
        attempt('SourceTexture.destroy()', () => card.destroy());
    }
    attempt('texture.destroy()', () => texture.destroy());

    // The way back: a new device, and everything made again on it.
    const again = await (await navigator.gpu.requestAdapter()).requestDevice();
    const renewed = MipmapGenerator.of(again);
    const row = again.createTexture({ size: [3, 1], format: 'rgba8unorm', mipLevelCount: 2, usage: READABLE });
    again.queue.writeTexture({ texture: row }, new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255, 0, 0, 0, 255]), { bytesPerRow: 12 }, [3, 1]);
    const made = countCreates([row], () => renewed.createChain(row).generate(), again);
    const third = texel(await readLevel(row, 1, 4, again));
    let recovered = null;
    if (page) {
        const t = new SourceTexture(again, page, { extraUsage: TU.COPY_SRC, label: 'card on the new device' });
        recovered = texel(await readLevel(t.texture, t.mipLevelCount - 1, 4, again));
        t.destroy();
    }
    const threw = said.filter(line => / THROWS /.test(line));
    check('TG11: after its device is lost, no call of these classes throws or revives anything; a new device has its own generator and pipelines, and chains and sources made again on it are right',
        within(alive, [200, 200, 200, 200]) && lost.reason === 'destroyed' && threw.length === 0 &&
        MipmapGenerator.of(gone) === old && renewed !== old && made.createShaderModule === 1 && made.createRenderPipeline === 1 && within(third, [85, 85, 85, 255]) &&
        (recovered === null || within(recovered, [255, 0, 0, 255])),
        `lost: ${lost.reason}; on the lost device: ${said.join('; ')}. On a new device: its own generator (${renewed !== old}), created ${JSON.stringify(made)}, ` +
        `[255, 0, 0] mips to (${third})${recovered ? `, a SourceTexture over the same canvas reads (${recovered})` : ''}`);
    row.destroy();
    await again.queue.onSubmittedWorkDone();
    again.destroy();
}

// ---------------------------------------------------------------------------
// Measurements (design §9.1): what creation and a warm update cost, by size. Printed, not asserted:
// the design sets no time budget until these numbers have been read. CPU time is the time the calls
// take to RETURN (work enqueued); "done" is until the queue reports the submitted work finished.
// A new device, so that the first chain pays for its pipelines as an application's first would.
// ---------------------------------------------------------------------------
{
    const fresh = await (await navigator.gpu.requestAdapter()).requestDevice();    // an adapter gives one device
    const own = MipmapGenerator.of(fresh);
    const ms = (t) => (performance.now() - t).toFixed(2);
    log(`  measured on ${HOST} — the default plan (staging, premultiply pass, full chain) in rgba8unorm-srgb:`);
    for (const [w, h] of [[256, 256], [1920, 1080], [2047, 3]]) {
        const levels = mipLevelCountFor(w, h);
        let texels = 0;
        for (let i = 0; i < levels; i++) texels += Math.max(1, w >> i) * Math.max(1, h >> i);
        const staging = fresh.createTexture({ size: [w, h], format: 'rgba8unorm-srgb', usage: TU.TEXTURE_BINDING | TU.COPY_DST });
        const texture = fresh.createTexture({ size: [w, h], format: 'rgba8unorm-srgb', mipLevelCount: levels, usage: TU.TEXTURE_BINDING | TU.RENDER_ATTACHMENT });
        let t = performance.now();
        const chain = own.createPremultiplyChain(texture, staging);
        chain.generate();
        const coldCpu = ms(t);
        await fresh.queue.onSubmittedWorkDone();
        const coldDone = ms(t);
        const RUNS = 10;
        t = performance.now();
        for (let i = 0; i < RUNS; i++) chain.generate();
        const warmCpu = ((performance.now() - t) / RUNS).toFixed(3);
        await fresh.queue.onSubmittedWorkDone();
        const warmDone = ((performance.now() - t) / RUNS).toFixed(2);
        log(`    ${w}×${h}: ${levels} levels, ${levels} passes; ${texels * 4} B of texture + ${w * h * 4} B of staging; ` +
            `first plan and run ${coldCpu} ms CPU (${coldDone} ms done); warm run ${warmCpu} ms CPU, ${warmDone} ms done (mean of ${RUNS})`);
        texture.destroy(); staging.destroy();
    }
    if (inBrowser) {
        log(`  measured on ${HOST} — SourceTexture over a canvas (the copy included):`);
        for (const [w, h] of [[256, 256], [1920, 1080], [2047, 3]]) {
            const page = Object.assign(document.createElement('canvas'), { width: w, height: h });
            const ctx = page.getContext('2d');
            ctx.fillStyle = 'rgba(40, 120, 200, 0.8)'; ctx.fillRect(0, 0, w, h);
            let t = performance.now();
            const card = new SourceTexture(fresh, page);
            const coldCpu = ms(t);
            await fresh.queue.onSubmittedWorkDone();
            const coldDone = ms(t);
            const RUNS = 10;
            t = performance.now();
            for (let i = 0; i < RUNS; i++) card.update();
            const warmCpu = ((performance.now() - t) / RUNS).toFixed(3);
            await fresh.queue.onSubmittedWorkDone();
            const warmDone = ((performance.now() - t) / RUNS).toFixed(2);
            log(`    ${w}×${h}: ${card.mipLevelCount} levels; constructor ${coldCpu} ms CPU (${coldDone} ms done); update() ${warmCpu} ms CPU, ${warmDone} ms done (mean of ${RUNS})`);
            card.destroy();
        }
    }
    await fresh.queue.onSubmittedWorkDone();
    fresh.destroy();
}

// ---------------------------------------------------------------------------
// The picture (design §10.1): a transparent card on a quad, seen from the front at a distance and at
// a grazing angle. Left column: the card as SourceTexture holds it — premultiplied in linear light,
// every level, sampled with three linear filters and anisotropy 8. Right column: the same pixels as a
// plain upload holds them — one level, premultiplied by the copy on the encoded values.
//
// The card is made of what shows the two faults: a white panel at 92% with a soft white glow, white
// shapes (in Chrome, white text) straight on the transparency, fine print and a 2 px grating.
// What to look for on the right: a dark ring where the glow should fade into the sky, a greyer panel,
// dark rims that thin the white shapes, and fine print and grating that alias into moiré.
//
// Evidence to look at, not a check. Node: NG_GPU_ARTIFACTS=<dir> saves textures-card.png, from a card
// painted on the CPU. Chrome: open the page with ?card for a card painted on a real canvas, shown at
// the top of the page (npm run drive … --actions with a "shot" step saves it).
// ---------------------------------------------------------------------------
const wantCard = inBrowser ? new URLSearchParams(location.search).has('card') : !!globalThis.process?.env?.NG_GPU_ARTIFACTS;
if (wantCard) {
    const CW = 1024, CH = 512;
    let ours, plain;                                        // [texture view, sampler] for each column
    const linear = { magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' };
    const best = device.createSampler({ ...linear, mipmapFilter: 'linear', maxAnisotropy: 8 });
    const single = device.createTexture({ size: [CW, CH], format: 'rgba8unorm-srgb', usage: TU.TEXTURE_BINDING | TU.COPY_DST | TU.RENDER_ATTACHMENT });
    const owned = [single];
    if (inBrowser) {
        const page = Object.assign(document.createElement('canvas'), { width: CW, height: CH });
        const ctx = page.getContext('2d');
        ctx.shadowColor = 'rgba(255, 255, 255, 0.9)'; ctx.shadowBlur = 28;          // the glow: a light, soft edge
        ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
        ctx.beginPath(); ctx.roundRect(40, 32, CW - 80, 372, 36); ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.fillStyle = 'rgb(214, 73, 116)'; ctx.beginPath(); ctx.roundRect(40, 32, CW - 80, 88, [36, 36, 0, 0]); ctx.fill();
        ctx.fillStyle = 'white'; ctx.font = '600 44px sans-serif'; ctx.fillText('Image sources and mipmaps', 72, 92);
        ctx.fillStyle = 'rgb(40, 44, 52)'; ctx.font = '26px sans-serif';
        ['A canvas card keeps its soft edges and its detail as it recedes.', 'Redrawing it takes one update(); the texture stays the same object.',
            'Every level is averaged in linear light, on premultiplied colour.'].forEach((line, i) => ctx.fillText(line, 72, 168 + i * 40));
        ctx.font = '15px sans-serif';
        for (let i = 0; i < 3; i++) ctx.fillText('the quick brown fox jumps over the lazy dog 0123456789 — fine print that a single level turns to noise', 72, 296 + i * 22);
        for (let x = 72; x < CW - 72; x += 4) ctx.fillRect(x, 356, 2, 28);          // a 2 px grating
        // Straight on the transparent canvas, under the panel: white text, which is all edge.
        ctx.fillStyle = 'white'; ctx.font = '600 40px sans-serif'; ctx.fillText('White text on the transparent canvas itself', 72, 482);
        const card = new SourceTexture(device, page, { label: 'evidence card' });
        device.queue.copyExternalImageToTexture({ source: page }, { texture: single, colorSpace: 'srgb', premultipliedAlpha: true }, [CW, CH]);
        ours = [card.view, best];
        owned.push(card);
    } else {
        // The same kind of card without a canvas, as straight RGBA: the panel (the canvas's rectangle,
        // 40…984 by 32…404, corners 36) with its glow fading over 28 px, a header band, bars for text,
        // fine print and the grating; under it, discs with a 3 px soft rim and a line 2 px wide.
        const straight = new Uint8Array(CW * CH * 4);
        const PANEL = [250, 250, 252], INK = [40, 44, 52], clamp01 = (v) => Math.min(1, Math.max(0, v));
        for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) {
            const px = x + 0.5, py = y + 0.5;
            const qx = Math.abs(px - CW / 2) - (CW / 2 - 76), qy = Math.abs(py - 218) - 150;
            const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - 36;      // distance to the rounded panel
            const inner = outside < -8 && x > 72 && x < CW - 72;
            let colour = PANEL, alpha = 0.92 * (outside <= 0 ? 1 : clamp01(1 - outside / 28) ** 2);
            if (outside <= 0 && y < 120) { colour = [214, 73, 116]; alpha = 1; }
            else if (inner && y >= 150 && y < 282 && (y - 150) % 44 < 20 && x < CW - 180) colour = INK;                // bars for text
            else if (inner && y >= 296 && y < 348 && (x * 7 + y * 3) % 11 < 4) colour = INK;                          // fine print
            else if (inner && y >= 356 && y < 384 && x % 4 < 2) colour = INK;                                         // the 2 px grating
            const disc = x < 712 ? clamp01((18 - Math.hypot((px - 72) % 64 - 32, py - 462)) / 3 + 0.5) : 0;
            const line = x >= 744 && x < CW - 72 ? clamp01(1.5 - Math.abs(py - 462)) : 0;
            if (px > 72 && Math.max(disc, line) > 0) { colour = [255, 255, 255]; alpha = Math.max(disc, line); }
            straight.set([...colour, Math.round(alpha * 255)], (y * CW + x) * 4);
        }
        const texture = premultiplied(CW, CH, straight);
        // What the copy stores with premultipliedAlpha: true: the ENCODED colour times alpha (TG6).
        write(single, Uint8Array.from(straight, (b, i) => (i % 4 === 3 ? b : Math.round(b * straight[i - i % 4 + 3] / 255))));
        ours = [texture.createView(), best];
        owned.push(texture);
    }
    plain = [single.createView(), device.createSampler(linear)];

    const module = device.createShaderModule({ label: 'evidence card', code: /* wgsl */ `
        @group(0) @binding(0) var card: texture_2d<f32>;
        @group(0) @binding(1) var cardSampler: sampler;
        @group(0) @binding(2) var<uniform> viewProjection: mat4x4<f32>;
        struct V { @builtin(position) position: vec4<f32>, @location(0) uv: vec2<f32> };
        @vertex fn vs_main(@builtin(vertex_index) i: u32) -> V {
            let corner = vec2<f32>(f32((0x1cu >> i) & 1u), f32((0x32u >> i) & 1u));          // two triangles: 0 1 2, 2 1 3
            var v: V;
            v.position = viewProjection * vec4<f32>((corner.x - 0.5) * 2.0, (0.5 - corner.y) * 1.0, 0.0, 1.0);
            v.uv = corner;
            return v;
        }
        @fragment fn fs_main(v: V) -> @location(0) vec4<f32> { return textureSample(card, cardSampler, v.uv); }` });
    const over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' };
    const pipeline = device.createRenderPipeline({
        label: 'evidence card', layout: 'auto', vertex: { module, entryPoint: 'vs_main' },
        fragment: { module, entryPoint: 'fs_main', targets: [{ format: 'rgba8unorm-srgb', blend: { color: over, alpha: over } }] },
    });
    const VW = 640, VH = 360;
    const screen = device.createTexture({ size: [VW * 2, VH * 2], format: 'rgba8unorm-srgb', usage: TU.RENDER_ATTACHMENT | TU.COPY_SRC });
    const projection = mat4.perspectiveZO(mat4.create(), 40 * Math.PI / 180, VW / VH, 0.05, 50);
    const views = [[[0, 0, 5.2], [0, 0, 0]], [[-2.5, 0.2, 0.9], [0.1, -0.03, 0]]];         // frontal from afar; 19° off the card's plane
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({ colorAttachments: [{ view: screen.createView(), clearValue: { r: 0.62, g: 0.71, b: 0.80, a: 1 }, loadOp: 'clear', storeOp: 'store' }] });
    pass.setPipeline(pipeline);
    views.forEach(([eye, centre], row) => [ours, plain].forEach(([view, sampler], column) => {
        const matrix = mat4.multiply(mat4.create(), projection, mat4.lookAt(mat4.create(), eye, centre, [0, 1, 0]));
        const uniform = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        owned.push(uniform);
        device.queue.writeBuffer(uniform, 0, new Float32Array(matrix));
        pass.setViewport(column * VW, row * VH, VW, VH, 0, 1);
        pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
            { binding: 0, resource: view }, { binding: 1, resource: sampler }, { binding: 2, resource: { buffer: uniform } }] }));
        pass.draw(6);
    }));
    pass.end();
    device.queue.submit([encoder.finish()]);
    const image = await readLevel(screen);
    log(`  card picture ${VW * 2}×${VH * 2}: rows frontal from afar and grazing; left SourceTexture's chain with anisotropy 8, right one level premultiplied by the copy`);
    if (inBrowser) {
        const shown = Object.assign(document.createElement('canvas'), { width: VW * 2, height: VH * 2, id: 'card' });
        shown.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(image.buffer), VW * 2, VH * 2), 0, 0);
        document.body.prepend(shown);
    } else {
        await saveImage('textures-card', image, VW * 2, VH * 2);
    }
    screen.destroy();
    for (const resource of owned) resource.destroy();
}

await finish('All texture GPU tests passed.');
