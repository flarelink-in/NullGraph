// Headless tests for world-space text (docs/text-world-design.md §10, WT1–WT11): the 64-byte label
// record, orientation, the store WorldTextSystem shares with TextSystem, the generated WGSL, the
// wiring on a mock device adopted through init(null, { device }), and what the shared store cost
// TextSystem: nothing in its generated WGSL (WT8), and a bounded number of bytes (WT11).
//
// The mock device and the font are test/text.test.mjs's (that file is left as it was; the mock is
// repeated here, with shader modules recorded). What a real device does is test/text-world-gpu's half.

import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import { WgslReflect } from '../node_modules/wgsl_reflect/wgsl_reflect.module.js';

globalThis.GPUBufferUsage ??= {
    MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16,
    VERTEX: 32, UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512,
};
globalThis.GPUTextureUsage ??= { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16 };

const { NullGraph } = await import('../dist/index.js');
const T = await import('../dist/text.js');
const { syntheticFont } = await import('./gpu/synthetic-font.mjs');

const log = console.log;
console.log = (...a) => { if (!/^NullGraph: (Using GPU|Adopted)/.test(String(a[0]))) log(...a); };

// WT11's lines, in bytes min+gzip.
// TextSystem with FontAtlas measured 8,262 B before the shared store (master at eff44ba); the design
// allowed the store 2% of that, 8,427 B. The world system's line was 9,300 B, from its built size of
// 9,047 B. NG-27's glyph ranges given back (1.3.2, docs/text-glyph-ranges-design.md) cost both about
// 345 B, 8,766 and 9,437 B measured. The user approved 8,950 and 9,650 B on 2026-11-27 ("8,950 /
// 9,650 B (Recommended)"), about 2% above them. Never raise one to pass a build.
const TEXT_SYSTEM_BEFORE = 8262, TEXT_SYSTEM_CEILING = 8950;
const WORLD_TEXT_CEILING = 9650;

let failures = 0;
async function check(name, fn) {
    try { await fn(); console.log(`  ok    ${name}`); }
    catch (e) { failures++; console.log(`  FAIL  ${name}\n        ${e.message}`); }
}
function assert(v, m) { if (!v) throw new Error(m); }
function near(a, b, eps, m) { if (!(Math.abs(a - b) <= eps)) throw new Error(`${m}: expected ~${b}, got ${a}`); }
function throws(fn, pattern, label) {
    let msg = '';
    try { fn(); } catch (e) { msg = e.message; }
    if (!pattern.test(msg)) throw new Error(`${label}: expected ${pattern}, got "${msg}"`);
    return msg;
}

function mockDevice() {
    const state = { writes: [], textures: [], modules: [] };
    const res = (extra = {}) => ({ ...extra, destroy() { this.destroyed = true; } });
    const pipeline = (d) => ({ desc: d, getBindGroupLayout: () => ({}) });
    const device = {
        features: new Set(), adapterInfo: { vendor: 'mock' },
        // `mapped` keeps what a buffer mapped at creation was filled with (the quad's index buffer).
        createBuffer: (d) => { const mapped = new ArrayBuffer(d.size); return res({ ...d, mapped, getMappedRange: () => mapped, unmap() {} }); },
        createTexture: (d) => { const t = res({ ...d, createView: () => ({}) }); state.textures.push(t); return t; },
        createSampler: () => ({}), createShaderModule: (d) => { state.modules.push(d); return {}; },
        createRenderPipeline: pipeline, createComputePipeline: pipeline,
        createBindGroup: (d) => ({ entries: d.entries }),
        createCommandEncoder: () => ({}),
        queue: { writeBuffer: (b, o, d, dOff = 0, size) => state.writes.push({ b, o, d, dOff, size }), writeTexture: (...a) => state.writes.push({ texture: a }), submit() {} },
    };
    return { device, state };
}

/** An engine on a mock device, the synthetic font, and one system: a world system unless `System` says otherwise. */
async function rig(opts = {}, System = T.WorldTextSystem, type = 'sdf') {
    const m = mockDevice();
    const engine = new NullGraph();
    const r = await engine.init(null, { device: m.device, width: 800, height: 600 });
    if (!r.success) throw new Error(r.error);
    const atlas = T.FontAtlas.fromSDF(engine, syntheticFont({ type }));
    const text = new System(engine, atlas, { maxLabels: 8, maxGlyphs: 32, ...opts });
    return { ...m, engine, atlas, text };
}

/** A label record read by BYTE offset, as the design's §4 gives it: not through the code's own indices. */
function record(text, index) {
    const v = new DataView(text.labelsF32.buffer, text.labelsF32.byteOffset + index * 64, 64);
    const f = (o) => v.getFloat32(o, true), u = (o) => v.getUint32(o, true), v3 = (o) => [f(o), f(o + 4), f(o + 8)];
    return { pos: v3(0), size: f(12), right: v3(16), color: u(28), up: v3(32), halo: u(44), haloEm: f(48), follow: u(52), flags: u(56), lift: f(60) };
}
const about = (a, b, eps = 1e-6) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= eps);

/** Count every typed array and ArrayBuffer constructed while `fn` runs. */
function constructed(fn) {
    const names = ['ArrayBuffer', 'Float32Array', 'Float64Array', 'Uint32Array', 'Int32Array', 'Uint16Array', 'Int16Array', 'Uint8Array', 'Int8Array', 'Uint8ClampedArray', 'DataView'];
    const originals = names.map(name => globalThis[name]);
    let count = 0;
    names.forEach((name, i) => {
        globalThis[name] = new Proxy(originals[i], { construct(target, args, newTarget) { count++; return Reflect.construct(target, args, newTarget === globalThis[name] ? target : newTarget); } });
    });
    try { fn(); } finally { names.forEach((name, i) => { globalThis[name] = originals[i]; }); }
    return count;
}

// ---------------------------------------------------------------------------

await check('WT1: setLabel writes the 64-byte record at the design\'s offsets; colour R in the low byte; facing: \'camera\' sets bit 1', async () => {
    const { text, atlas } = await rig({ follow: { buffer: { usage: GPUBufferUsage.STORAGE, size: 960 }, strideFloats: 24, positionOffset: 12 } });
    assert(T.WORLD_LABEL_FLOATS === 16 && T.WORLD_TEXT_PARAMS_FLOATS === 12 && T.WORLD_LABEL_FLAG_CAMERA === 2, 'the exported sizes and flag');
    assert(text.labelsF32.length === 8 * 16 && text.labelBuffer.size === 8 * 64 && text.labelBuffer.label === 'NullGraph_WorldTextLabels', `label storage: ${text.labelsF32.length} floats, ${text.labelBuffer.size} B, '${text.labelBuffer.label}'`);

    text.setLabel(2, { text: 'AB', position: [1, 2, 3], size: 0.5, right: [0, 0, -1], up: [0, 1, 0], color: [1, 0.5, 0, 1], halo: { color: [0, 0, 0, 0.5], width: 0.125 }, lift: 0.01, follow: 5 });
    let r = record(text, 2);
    assert(about(r.pos, [1, 2, 3]) && r.size === 0.5, `pos (${r.pos}), size ${r.size}`);
    assert(about(r.right, [0, 0, -1]) && about(r.up, [0, 1, 0]), `right (${r.right}), up (${r.up})`);
    assert(r.color === T.packRGBA8([1, 0.5, 0, 1]) && (r.color & 0xFF) === 0xFF && ((r.color >>> 8) & 0xFF) === 128, `colour 0x${r.color.toString(16)}: R belongs in the low byte`);
    assert(r.halo === T.packRGBA8([0, 0, 0, 0.5]) && r.haloEm === 0.125, `halo 0x${r.halo.toString(16)}, ${r.haloEm} em`);
    assert(r.follow === 5 && r.flags === 0 && Math.abs(r.lift - 0.01) < 1e-9, `follow ${r.follow}, flags ${r.flags}, lift ${r.lift}`);
    assert(text.glyphCount === 2 && text.glyphsU32[0] === 2 && text.glyphsU32[1] === atlas.glyphIndex(65), 'glyph records: the label\'s index, then the glyph');

    // The defaults: a quarter of a unit, in the XY plane, opaque white, no halo, no follow, no lift.
    text.setLabel(0, { text: 'A' });
    r = record(text, 0);
    assert(about(r.pos, [0, 0, 0]) && r.size === 0.25 && about(r.right, [1, 0, 0]) && about(r.up, [0, 1, 0]) && r.color === 0xFFFFFFFF &&
        r.halo === 0 && r.haloEm === 0 && r.follow === T.FOLLOW_NONE && r.flags === 0 && r.lift === 0, `defaults: ${JSON.stringify(r)}`);

    text.setLabel(1, { text: 'A', halo: { color: [1, 0, 0, 1], width: -0.2 } });
    assert(record(text, 1).haloEm === 0 && record(text, 1).halo === T.packRGBA8([1, 0, 0, 1]), `a negative halo width is no halo: ${record(text, 1).haloEm} em`);

    text.setLabel(1, { text: 'A', facing: 'camera' });
    assert(record(text, 1).flags === 2, `facing: 'camera' should set bit 1 alone, flags ${record(text, 1).flags}`);
    text.setLabel(1, { text: 'A', facing: 'camera', hidden: true });
    assert(record(text, 1).flags === 3, `hidden and facing the camera: flags ${record(text, 1).flags}`);
    text.setLabel(1, { text: 'A', facing: 'plane', hidden: true });
    assert(record(text, 1).flags === 1, `hidden on a plane: flags ${record(text, 1).flags}`);
});

await check('WT2: orientation — right is normalized; up is made perpendicular to it, then normalized', async () => {
    const { text } = await rig();
    text.setLabel(0, { text: 'A', right: [3, 0, 0], up: [0, 2, 1] });
    let r = record(text, 0);
    assert(about(r.right, [1, 0, 0]) && about(r.up, [0, 2 / Math.sqrt(5), 1 / Math.sqrt(5)]), `right (${r.right}), up (${r.up})`);
    near(r.up[1], 0.894, 5e-4, 'up.y'); near(r.up[2], 0.447, 5e-4, 'up.z');

    // Neither unit nor perpendicular: Gram–Schmidt keeps right's direction and bends up.
    text.setLabel(1, { text: 'A', right: [2, 2, 0], up: [0, 5, 0] });
    r = record(text, 1);
    const s = Math.SQRT1_2;
    assert(about(r.right, [s, s, 0]) && about(r.up, [-s, s, 0]), `right (${r.right}), up (${r.up})`);
    for (const k of [0, 1]) {
        const { right: a, up: b } = record(text, k);
        near(Math.hypot(...a), 1, 1e-6, `label ${k}: |right|`); near(Math.hypot(...b), 1, 1e-6, `label ${k}: |up|`);
        near(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], 0, 1e-6, `label ${k}: right · up`);
    }
    // A camera-facing label keeps what it is given (the shader takes the camera's axes instead).
    text.setLabel(2, { text: 'A', facing: 'camera', right: [0, 0, 4], up: [0, 1, 0] });
    assert(about(record(text, 2).right, [0, 0, 1]), `a camera-facing label's right (${record(text, 2).right})`);
    // Two vectors are judged by the angle between them, not by their length: short ones are as good as long ones.
    text.setLabel(3, { text: 'A', right: [1e-8, 0, 0], up: [0, 2e-8, 0] });
    r = record(text, 3);
    assert(about(r.right, [1, 0, 0]) && about(r.up, [0, 1, 0]), `two short perpendicular vectors: right (${r.right}), up (${r.up})`);
});

await check('WT3: setLabelOrientation, setLabelPosition and setLabelHidden touch the record alone — no layout, no glyph write, no allocation', async () => {
    const { text, state } = await rig();
    text.setLabel(0, { text: 'AB' });
    text.setLabel(3, { text: 'ABA', facing: 'camera', position: [9, 9, 9] });
    text.upload();
    const glyphs = text.glyphsU32.slice(), before = record(text, 3), writes = state.writes.length;

    const made = constructed(() => {
        text.setLabelOrientation(3, [0, 0, 2], [0, 3, 3]);
        text.setLabelPosition(3, 4, 5, 6);
        text.setLabelHidden(3, true);
    });
    const r = record(text, 3);
    assert(made === 0, `${made} typed array(s) constructed: a label may be moved or turned every frame`);
    assert(about(r.right, [0, 0, 1]) && about(r.up, [0, 1, 0]), `orientation: right (${r.right}), up (${r.up})`);
    assert(about(r.pos, [4, 5, 6]) && r.flags === 3, `position (${r.pos}); hidden must keep bit 1: flags ${r.flags}`);
    assert(r.size === before.size && r.color === before.color && r.follow === before.follow && r.lift === before.lift, 'another field of the record changed');
    assert(text.glyphsU32.every((v, i) => v === glyphs[i]) && text.glyphCount === 5, 'glyph records changed');
    assert(about(record(text, 0).pos, [0, 0, 0]) && record(text, 0).flags === 0, 'another label changed');
    text.setLabelHidden(3, false);
    assert(record(text, 3).flags === 2, `shown again: flags ${record(text, 3).flags}`);

    text.upload();
    const after = state.writes.slice(writes);
    assert(after.length === 1 && after[0].b === text.labelBuffer && after[0].o === 3 * 64 && after[0].size === 64,
        `upload after them wrote ${after.map(w => `${w.b.label}@${w.o}+${w.size}`).join(', ') || 'nothing'}: expected label 3's 64 bytes alone`);

    // Each of the three on its own leaves its record to upload: a label that is turned and never moved must still reach the GPU.
    for (const [name, change] of [
        ['setLabelOrientation', () => text.setLabelOrientation(3, [1, 0, 0], [0, 1, 0])],
        ['setLabelPosition', () => text.setLabelPosition(3, 1, 2, 3)],
        ['setLabelHidden', () => text.setLabelHidden(3, true)],
    ]) {
        const at = state.writes.length;
        change();
        text.upload();
        const wrote = state.writes.slice(at);
        assert(wrote.length === 1 && wrote[0].b === text.labelBuffer && wrote[0].o === 3 * 64 && wrote[0].size === 64,
            `${name} alone: upload wrote ${wrote.map(w => `${w.b.label}@${w.o}+${w.size}`).join(', ') || 'nothing'}, expected label 3's 64 bytes`);
    }
});

await check('WT4: the shared store — re-setting a label reuses its range when it fits, clears the tail, and grows at the end', async () => {
    const { text } = await rig();
    text.setLabel(0, { text: 'ABAB' });                     // range [0, 4)
    text.setLabel(1, { text: 'B' });                        // range [4, 5)
    text.setLabel(0, { text: 'A' });                        // fits: reuse, clear 3 tail records
    assert(text.glyphsU32[1] === text.atlas.glyphIndex(65), 'reused in place');
    for (const k of [1, 2, 3]) assert(text.glyphsU32[k * 4 + 1] === T.GLYPH_NONE, `tail record ${k} not cleared`);
    text.setLabel(0, { text: 'ABABAB' });                   // too big for 4: new range at 5, old cleared
    assert(text.glyphCount === 11, `glyphCount ${text.glyphCount}`);
    assert(text.glyphsU32[0 * 4 + 1] === T.GLYPH_NONE && text.glyphsU32[5 * 4] === 0, 'old range cleared, new range at the end');

    // A replacement that does not fit is refused before the old range is given up: the label keeps its
    // text. Until B3.2 the range was cleared first, in TextSystem too, and a refused setLabel emptied
    // the label: both systems are held to it here, since both sit on the one store. Since NG-27 (1.3.2)
    // the room is G-I3's: the label's own range given back, the others' kept (docs/text-glyph-ranges-design.md).
    for (const System of [T.WorldTextSystem, T.TextSystem]) {
        const full = (await rig({ maxGlyphs: 8 }, System)).text;
        full.setLabel(0, { text: 'AB' });                   // range [0, 2)
        full.setLabel(1, { text: 'ABAB' });                 // range [2, 6): 2 records are left
        const kept = full.glyphsU32.slice();
        throws(() => full.setLabel(0, { text: 'ABABA' }), new RegExp(`^${System.name}: label 0 needs 5 glyphs but only 4 of 8 remain`), `${System.name}: a replacement that does not fit`);
        assert(full.glyphsU32.every((v, i) => v === kept[i]) && full.glyphCount === 6, `${System.name}: a refused replacement cleared the label's old glyphs`);
        full.setLabel(0, { text: 'B' });                    // one that fits still reuses the range
        assert(full.glyphsU32[1] === full.atlas.glyphIndex(66) && full.glyphsU32[1 * 4 + 1] === T.GLYPH_NONE && full.glyphCount === 6, `${System.name}: the kept range was not reused`);
        // 3 glyphs: refused before NG-27 (only the 2 records at the end counted); now label 1 packs down to [0, 4)
        full.setLabel(0, { text: 'ABA' });
        const A = full.atlas.glyphIndex(65), B = full.atlas.glyphIndex(66), ids = k => full.glyphsU32[k * 4 + 1], who = k => full.glyphsU32[k * 4];
        assert(full.glyphCount === 7 && [0, 1, 2, 3].every(k => who(k) === 1) && [ids(0), ids(1), ids(2), ids(3)].join() === [A, B, A, B].join() &&
            [4, 5, 6].every(k => who(k) === 0) && [ids(4), ids(5), ids(6)].join() === [A, B, A].join(),
            `${System.name}: after packing, label 1 at [0, 4) and label 0 at [4, 7): glyphCount ${full.glyphCount}`);
    }

    // A label that outgrows its range takes the first freed block that fits below the high-water mark, its own
    // old range merged with a free neighbour (NG-27): the mark does not move
    for (const System of [T.WorldTextSystem, T.TextSystem]) {
        const s = (await rig({}, System)).text, who = k => s.glyphsU32[k * 4];
        s.setLabel(0, { text: 'ABAB' });                    // [0, 4)
        s.setLabel(1, { text: 'AB' });                      // [4, 6)
        s.setLabel(2, { text: 'A' });                       // [6, 7)
        s.setLabel(1, { text: 'ABA' });                     // 3 > 2: [4, 6) freed, no hole fits, so [7, 10)
        assert(s.glyphCount === 10 && [7, 8, 9].every(k => who(k) === 1), `${System.name}: label 1 at [7, 10), glyphCount ${s.glyphCount}`);
        s.setLabel(0, { text: 'ABABAB' });                  // 6 > 4: [0, 4) and [4, 6) merge into [0, 6): first fit
        assert(s.glyphCount === 10 && [0, 1, 2, 3, 4, 5].every(k => who(k) === 0 && s.glyphsU32[k * 4 + 1] !== T.GLYPH_NONE),
            `${System.name}: label 0 did not take the merged block [0, 6): glyphCount ${s.glyphCount}`);

        // merged from the left: a range given back next to a free block before it makes one block, where only the
        // whole fits
        const m = (await rig({}, System)).text, mw = k => m.glyphsU32[k * 4];
        m.setLabel(0, { text: 'ABAB' });                    // [0, 4)
        m.setLabel(1, { text: 'AB' });                      // [4, 6)
        m.setLabel(2, { text: 'A' });                       // [6, 7)
        m.setLabel(0, { text: 'ABABAB' });                  // [0, 4) freed; 6 fits nowhere below: [7, 13)
        m.setLabel(1, { text: 'ABABA' });                   // [4, 6) freed, merged with [0, 4): 5 fits at 0
        assert(m.glyphCount === 13 && [0, 1, 2, 3, 4].every(k => mw(k) === 1), `${System.name}: label 1 not in the block merged from the left: glyphCount ${m.glyphCount}`);

        // the high-water mark comes down when the top range is given back
        const h = (await rig({}, System)).text;
        h.setLabel(0, { text: 'ABABAB' });                  // [0, 6)
        h.setLabel(1, { text: 'A' });                       // [6, 7), the top
        h.setLabel(0, { text: 'ABABABA' });                 // [0, 6) freed; 7 at the end: [7, 14)
        h.setLabel(1, { text: 'ABAB' });                    // [6, 7) freed, merged into [0, 7): 4 at 0, [4, 7) left
        h.setLabel(0, { text: 'ABABABAB' });                // [7, 14) freed, merged with [4, 7) into the end: the mark at 4, then 8 there
        assert(h.glyphCount === 12, `${System.name}: glyphCount ${h.glyphCount}: the top range given back did not bring the mark down to 4 before label 0 took [4, 12)`);
    }

    // Text of the same length goes back into the same records: a counter that changes every frame
    // must not use up the glyph capacity.
    for (const System of [T.WorldTextSystem, T.TextSystem]) {
        const counter = (await rig({}, System)).text, B = text.atlas.glyphIndex(66);
        counter.setLabel(0, { text: 'AB' });
        counter.setLabel(1, { text: 'B' });
        for (const next of ['BA', 'AA', 'BB']) counter.setLabel(0, { text: next });
        assert(counter.glyphCount === 3 && counter.glyphsU32[0 * 4 + 1] === B && counter.glyphsU32[1 * 4 + 1] === B && counter.glyphsU32[1 * 4] === 0,
            `${System.name}: text of the same length took new records: glyphCount ${counter.glyphCount}`);
    }

    // setRawData adopts records a worker filled, by reference, and resets the ranges.
    const labels = new Float32Array(2 * 16), glyphRecords = new Float32Array(3 * 4);
    text.setRawData(labels, glyphRecords, 3);
    assert(text.labelsF32 === labels && text.glyphsF32 === glyphRecords && text.glyphCount === 3 && text.labelsU32.buffer === labels.buffer, 'raw data was copied, not adopted');
    text.setLabel(0, { text: 'A' });
    assert(text.glyphCount === 4, `after setRawData a label takes a fresh range at the end: glyphCount ${text.glyphCount}`);

    // What upload() then sends is exactly the records given, wherever the views start in their buffers.
    for (const [System, per] of [[T.WorldTextSystem, 16], [T.TextSystem, 12]]) {
        const { text: raw, state } = await rig({}, System);
        const labelBytes = new ArrayBuffer(8 + 2 * per * 4), glyphBytes = new ArrayBuffer(16 + 3 * 16);
        raw.setRawData(new Float32Array(labelBytes, 8, 2 * per), new Float32Array(glyphBytes, 16, 3 * 4), 3);
        raw.upload();
        const sent = (buffer) => { const w = state.writes.find(x => x.b === buffer); return w && { at: w.o, from: w.d, offset: w.dOff, size: w.size }; };
        const l = sent(raw.labelBuffer), g = sent(raw.glyphBuffer);
        assert(l && l.at === 0 && l.from === labelBytes && l.offset === 8 && l.size === 2 * per * 4,
            `${System.name}: 2 raw labels in a view 8 bytes into its buffer were sent from byte ${l?.offset}, ${l?.size} bytes`);
        assert(g && g.at === 0 && g.from === glyphBytes && g.offset === 16 && g.size === 3 * 16,
            `${System.name}: 3 raw glyphs in a view 16 bytes into its buffer were sent from byte ${g?.offset}, ${g?.size} bytes`);
    }
});

// NG-27 (docs/text-glyph-ranges-design.md): glyph ranges given back. Texts of A and B only, so a text's glyphs are
// its length.
const rand = seed => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
const ab = (U, n) => { let s = ''; for (let k = 0; k < n; k++) s += U() < 0.5 ? 'A' : 'B'; return s; };

await check('TG1 (NG-27): 36 labels rewritten 5,000 times with 5 to 25 glyphs fit in 900 records: no refusal, glyphCount never above 900', async () => {
    for (const System of [T.WorldTextSystem, T.TextSystem]) {
        const s = (await rig({ maxLabels: 36, maxGlyphs: 900 }, System)).text, U = rand(27);
        let most = 0;
        for (let k = 0; k < 5000; k++) {
            const i = Math.floor(U() * 36), n = 5 + Math.floor(U() * 21);
            try { s.setLabel(i, { text: ab(U, n) }); }
            catch (e) { throw new Error(`${System.name}: rewrite ${k} (label ${i}, ${n} glyphs) refused: ${e.message}`); }
            most = Math.max(most, s.glyphCount);
        }
        assert(most <= 900, `${System.name}: glyphCount reached ${most}`);
    }
});

await check('TG2 (NG-27): 3,000 random rewrites of 16 labels in 240 records, against a model: ranges, records, glyphCount, refusals, packs', async () => {
    for (const System of [T.WorldTextSystem, T.TextSystem]) {
        // lengths that grow through the run (up to 40), so labels keep outgrowing their ranges and the store packs
        const M = 240, s = (await rig({ maxLabels: 16, maxGlyphs: M }, System)).text, U = rand(2711);
        let packs = 0, before = new Array(16).fill(-1);
        const A = s.atlas.glyphIndex(65), B = s.atlas.glyphIndex(66);
        const cap = new Array(16).fill(0), text = new Array(16).fill('');
        let refused = 0;
        for (let k = 0; k < 3000; k++) {
            const i = Math.floor(U() * 16), n = 1 + Math.floor(U() * Math.min(40, 2 + k / 50)), t = ab(U, n);
            const held = cap.reduce((a, b) => a + b, 0), fits = n <= cap[i] || held - cap[i] + n <= M;
            let threw = '';
            try { s.setLabel(i, { text: t }); } catch (e) { threw = e.message; }
            if (fits !== !threw) throw new Error(`${System.name}: op ${k}: label ${i}, ${n} glyphs, held ${held}, its capacity ${cap[i]}: ${fits ? `refused: ${threw}` : 'accepted'}`);
            if (threw) {
                refused++;
                const room = M - (held - cap[i]);
                assert(threw.includes(`needs ${n} glyphs but only ${room} of ${M} remain`), `${System.name}: op ${k}: the message "${threw}", room ${room}`);
            } else { text[i] = t; if (n > cap[i]) cap[i] = n; }
            // the records the cull visits, [0, glyphCount): each label's glyphs contiguous and in its text's order, and
            // every other record cleared. One stranded at or above glyphCount leaves its label short of its text
            const H = s.glyphCount, first = new Array(16).fill(-1), seen = new Array(16).fill(0);
            assert(H <= M, `${System.name}: op ${k}: glyphCount ${H} above ${M}`);
            for (let q = 0; q < H; q++) {
                const g = s.glyphsU32[q * 4 + 1];
                if (g === T.GLYPH_NONE) continue;
                const l = s.glyphsU32[q * 4];
                if (first[l] < 0) first[l] = q;
                if (q !== first[l] + seen[l]) throw new Error(`${System.name}: op ${k}: label ${l}'s glyphs are not contiguous (${q})`);
                if (g !== (text[l][seen[l]] === 'A' ? A : B)) throw new Error(`${System.name}: op ${k}: label ${l}'s glyph ${seen[l]} is wrong`);
                seen[l]++;
            }
            let top = 0;
            for (let l = 0; l < 16; l++) {
                if (seen[l] !== text[l].length) throw new Error(`${System.name}: op ${k}: label ${l} has ${seen[l]} glyphs, its text ${text[l].length}`);
                if (first[l] >= 0) top = Math.max(top, first[l] + cap[l]);
            }
            assert(H === top, `${System.name}: op ${k}: glyphCount ${H}, the top of the ranges ${top}`);
            // a pack moves labels other than the one set
            if (first.some((q, l) => l !== i && before[l] >= 0 && q !== before[l])) packs++;
            before = first;
        }
        assert(refused > 50 && refused < 2900 && packs >= 10, `${System.name}: ${refused} refusals, ${packs} packs: the model was not exercised`);
    }
});

await check('TG3 (NG-27): a compaction moves each record exactly, and the next upload sends the moved span once', async () => {
    for (const System of [T.WorldTextSystem, T.TextSystem]) {
        const { text: s, state } = await rig({ maxGlyphs: 12 }, System);
        s.setLabel(0, { text: 'ABAB' });                    // [0, 4)
        s.setLabel(1, { text: 'BBBA' });                    // [4, 8)
        s.setLabel(2, { text: 'AB' });                      // [8, 10)
        s.upload();
        const before = s.glyphsU32.slice(), writes = state.writes.length;
        s.setLabel(0, { text: 'AABBAA' });                  // 6: [0, 4) freed, nothing fits, 6 + 6 = 12 fits: pack down
        const moved = (from, to, n) => { for (let w = 0; w < n * 4; w++) if (s.glyphsU32[to * 4 + w] !== before[from * 4 + w]) return false; return true; };
        assert(moved(4, 0, 4) && moved(8, 4, 2), `${System.name}: labels 1 and 2 were not moved word for word to [0, 4) and [4, 6)`);
        const who = k => s.glyphsU32[k * 4];
        assert(s.glyphCount === 12 && [6, 7, 8, 9, 10, 11].every(k => who(k) === 0), `${System.name}: label 0 at [6, 12): glyphCount ${s.glyphCount}`);
        s.upload();
        const glyphWrites = state.writes.slice(writes).filter(w => w.b === s.glyphBuffer);
        assert(glyphWrites.length === 1 && glyphWrites[0].o === 0 && glyphWrites[0].size === 12 * 16,
            `${System.name}: the moved span went in ${glyphWrites.length} writes (${glyphWrites.map(w => `${w.o}+${w.size}`).join(', ')})`);

        // A pack whose moved records lie below every other mark: the hole they fill was uploaded a frame before
        const { text: u, state: us } = await rig({ maxGlyphs: 11 }, System);
        u.setLabel(0, { text: 'AB' });                      // [0, 2)
        u.setLabel(1, { text: 'ABAB' });                    // [2, 6)
        u.setLabel(2, { text: 'AB' });                      // [6, 8)
        u.upload();
        u.setLabel(0, { text: 'ABA' });                     // [0, 2) freed; 3 at the end: [8, 11)
        u.upload();
        const from = us.writes.length;
        u.setLabel(0, { text: 'ABAB' });                    // the top given back; 4 fits only packed: 1 to [0, 4), 2 to [4, 6), 0 to [6, 10)
        u.upload();
        const sent = us.writes.slice(from).filter(w => w.b === u.glyphBuffer);
        const covered = q => sent.some(w => w.o <= q * 16 && q * 16 + 16 <= w.o + w.size);
        assert([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].every(covered), `${System.name}: a pack's moved records were not all uploaded (${sent.map(w => `${w.o / 16}+${w.size / 16}`).join(', ')})`);
    }
});

await check('WT5: the WGSL — entry points, every binding used, no backtick or comment, the decode per atlas type, the sample and the derivative before any branch, the follow buffer read only for a label that follows', () => {
    const cull = T.buildWorldTextCullWGSL();
    const draws = Object.fromEntries(['sdf', 'msdf', 'mtsdf'].map(type => [type, T.buildWorldTextDrawWGSL(type)]));
    for (const [name, code] of [['cull', cull], ...Object.entries(draws)]) {
        assert(!code.includes('`'), `${name}: a backtick inside a WGSL template ends the string`);
        assert(!/\/\/|\/\*/.test(code), `${name}: comments ship in the bundle — they belong in the TypeScript`);

        // A label that follows nothing carries 0xFFFFFFFF where a follower carries a record's index, and
        // the follow buffer may be read only behind the test for it: without the test that index runs far
        // past the buffer's end. What such a read returns is the device's choice. On Direct3D 12 it is
        // zero (measured under Node/Dawn on AMD and NVIDIA, and in Chrome), the label stays where it is,
        // and no check on such a device can see the test missing (it passed test/text-world-gpu with the
        // test taken out). A device that clamps the read would hand the label the buffer's last float for
        // its place. So the test is held here, in the text: all three reads inside its block.
        const guard = code.indexOf('if (params.followStride > 0u && L.follow != 0xFFFFFFFFu) {');
        const reads = [...code.matchAll(/\bfollow\[/g)].map(m => m.index);
        assert(guard > 0 && reads.length === 3 && reads.every(at => at > guard && at < code.indexOf('}', guard)),
            `${name}: the follow buffer is read ${reads.length} time(s), and not only for a label that follows something`);
    }

    const c = new WgslReflect(cull);
    assert(c.entry.compute.map(f => f.name).join() === 'cs_main' && c.entry.vertex.length === 0 && c.entry.fragment.length === 0, 'cull: one compute entry, cs_main');
    const bound = (shader) => [...shader.uniforms, ...shader.storage, ...shader.textures, ...shader.samplers].map(b => `${b.group}.${b.binding} ${b.name}`).sort();
    assert(bound(c).join() === ['0.0 camera', '0.1 glyphs', '0.2 labels', '0.3 atlasGlyphs', '0.4 follow', '0.5 params', '0.6 visible', '0.7 drawArgs'].join(),
        `cull bindings: ${bound(c).join(', ')}`);
    // layout: 'auto' drops a binding no entry point uses, and the bind group then fails to build.
    const used = (fn) => fn.resources.map(r => r.name);
    assert(bound(c).every(b => used(c.entry.compute[0]).includes(b.split(' ')[1])), `cull: cs_main uses only ${used(c.entry.compute[0]).join(', ')}`);
    assert(/atomicAdd\(&drawArgs\[1\]/.test(cull), 'cull: the count goes into drawArgs[1], the instance count');

    for (const [type, code] of Object.entries(draws)) {
        const d = new WgslReflect(code);
        assert(d.entry.vertex.map(f => f.name).join() === 'vs_main' && d.entry.fragment.map(f => f.name).join() === 'fs_main', `${type}: entry points`);
        assert(bound(d).join() === ['0.0 camera', '0.1 visible', '1.0 atlasSampler', '1.1 atlasTex', '1.2 glyphs', '1.3 labels', '1.4 atlasGlyphs', '1.5 follow', '1.6 params'].join(),
            `${type} bindings: ${bound(d).join(', ')}`);
        const both = new Set([...used(d.entry.vertex[0]), ...used(d.entry.fragment[0])]);
        assert(bound(d).every(b => both.has(b.split(' ')[1])), `${type}: the entry points use only ${[...both].join(', ')}`);

        const median = /max\(min\(s\.r, s\.g\), min\(max\(s\.r, s\.g\), s\.b\)\)/.test(code);
        assert(type === 'sdf' ? !median && /let fillD = \(s\.r - 0\.5\) \* pxRange;/.test(code) : median, `${type}: wrong distance decode`);
        assert(/let haloD = \(s\.a/.test(code) === (type === 'mtsdf'), `${type}: halo distance source`);

        // WGSL's uniformity rule: a sample or a derivative after a branch is refused by every device,
        // and the headless parser does not check it. Both must come before the first branch of fs_main.
        const body = code.slice(code.indexOf('fn fs_main('));
        const sample = body.indexOf('textureSample('), derivative = body.indexOf('fwidth(');
        const branch = body.search(/\b(if|switch|for|while|loop|discard|return)\b/);
        assert(sample > 0 && derivative > 0 && branch > Math.max(sample, derivative),
            `${type}: fs_main samples at ${sample} and differentiates at ${derivative}, and its first branch or return is at ${branch}`);
        assert((body.match(/textureSample\(|fwidth\(|dpdx\(|dpdy\(/g) ?? []).length === 2, `${type}: fs_main should sample once and differentiate once`);
    }
    assert(draws.sdf !== draws.msdf && draws.msdf !== draws.mtsdf, 'the three atlas types should give three draws');
});

await check('WT6: createDrawBatch — premultiplied blend, less-equal or always, no depth write, one indirect draw of 6 indices; 7 bindings to the draw and 8 to the cull', async () => {
    const follow = { usage: GPUBufferUsage.STORAGE, size: 960 };
    const { engine, text, atlas, state } = await rig({ follow: { buffer: follow, strideFloats: 24, positionOffset: 12 } });
    const pass = engine.createPass({ name: 'scene', isMainScreenPass: true });
    text.setLabel(0, { text: 'ABA' });
    const batch = text.createDrawBatch(pass);
    const desc = batch.pipeline.desc, blend = desc.fragment.targets[0].blend;
    for (const part of [blend.color, blend.alpha]) assert(part.srcFactor === 'one' && part.dstFactor === 'one-minus-src-alpha' && part.operation === 'add', `not premultiplied: ${JSON.stringify(blend)}`);
    assert(desc.depthStencil.depthWriteEnabled === false && desc.depthStencil.depthCompare === 'less-equal', `depth state ${JSON.stringify(desc.depthStencil)}`);
    assert(batch.isIndirect && batch.indexCount === 6 && batch.indexFormat === 'uint16' && batch.vertexBuffer === null && batch.sourceStorageBuffer === text.glyphBuffer,
        'indirect, a vertex-pulled quad of 6 indices, sharing the glyph buffer');
    const indices = Array.from(new Uint16Array(batch.indexBuffer.mapped, 0, 6));
    assert(indices.join() === '0,1,2,2,1,3', `the quad's two triangles are [0,1,2, 2,1,3], not [${indices}]`);

    const drawn = batch.customBindGroups[1].entries;
    assert(drawn.map(e => e.binding).join() === '0,1,2,3,4,5,6', `the draw's bindings: ${drawn.map(e => e.binding)}`);
    assert(drawn[0].resource === atlas.sampler && drawn[1].resource === atlas.view && drawn[2].resource.buffer === text.glyphBuffer && drawn[3].resource.buffer === text.labelBuffer &&
        drawn[4].resource.buffer === atlas.tableBuffer && drawn[5].resource.buffer === follow && drawn[6].resource.buffer.label === 'NullGraph_WorldTextParams', 'the draw is bound to something else');

    const [cull] = text.getComputeStages();
    const culled = cull.customBindGroups[0].entries;
    assert(culled.map(e => e.binding).join() === '0,1,2,3,4,5,6,7', `the cull's bindings: ${culled.map(e => e.binding)}`);
    assert(culled[0].resource.buffer === engine.ctx.cameraUniformBuffer && culled[1].resource.buffer === text.glyphBuffer && culled[2].resource.buffer === text.labelBuffer &&
        culled[3].resource.buffer === atlas.tableBuffer && culled[4].resource.buffer === follow && culled[5].resource.buffer === drawn[6].resource.buffer &&
        culled[6].resource.buffer === batch.storageBuffer && culled[7].resource.buffer === batch.indirectBuffer, 'the cull is bound to something else');
    assert(JSON.stringify(cull.dispatchCount) === '[1,1,1]', `dispatch ${JSON.stringify(cull.dispatchCount)} for 3 glyphs`);
    assert(Array.from(cull.preClearBuffers[0].data).join() === '6,0,0,0,0' && cull.preClearBuffers[0].buffer === batch.indirectBuffer, 'the args must reset to [6, 0, …] every frame');

    // Its own shaders, under its own names.
    const module = (label) => state.modules.find(m => m.label === label)?.code;
    assert(module('world text labels') === T.buildWorldTextDrawWGSL('sdf') && module('World Text Cull') === T.buildWorldTextCullWGSL(),
        `shader modules: ${state.modules.map(m => m.label).join(', ')}`);

    // depthTest: false draws on top; an msdf atlas gets the msdf draw.
    const other = await rig({ depthTest: false }, T.WorldTextSystem, 'msdf');
    const top = other.text.createDrawBatch(other.engine.createPass({ name: 'scene', isMainScreenPass: true }));
    assert(top.pipeline.desc.depthStencil.depthCompare === 'always' && top.pipeline.desc.depthStencil.depthWriteEnabled === false, 'depthTest false must compare always, and still not write');
    assert(other.state.modules.find(m => m.label === 'world text labels').code === T.buildWorldTextDrawWGSL('msdf'), 'the draw does not follow the atlas\'s type');

    // The camera option: the batch draws with it, and the cull projects with the same one.
    const camera = { usage: GPUBufferUsage.UNIFORM, size: 432, label: 'another camera' };
    const viewed = await rig({ camera });
    const seen = viewed.text.createDrawBatch(viewed.engine.createPass({ name: 'scene', isMainScreenPass: true }));
    const drawsWith = seen.bindGroup.entries[0].resource.buffer, cullsWith = viewed.text.getComputeStages()[0].customBindGroups[0].entries[0].resource.buffer;
    assert(drawsWith === camera && cullsWith === camera,
        `the camera option: the draw uses ${drawsWith === camera ? 'it' : 'another camera'} and the cull ${cullsWith === camera ? 'it' : 'another camera'}`);
});

await check('WT7: upload() — the params at the design\'s offsets; with nothing dirty it writes nothing; it never constructs a typed array', async () => {
    const follow = { usage: GPUBufferUsage.STORAGE, size: 960 };
    const { text, state } = await rig({ maxDistance: 75, minPixels: 6, follow: { buffer: follow, strideFloats: 24, positionOffset: 12 } });
    text.setLabel(0, { text: 'ABA' });
    text.setLabel(1, { text: 'B' });
    const first = constructed(() => text.upload());
    const params = state.writes.find(w => w.b?.label === 'NullGraph_WorldTextParams');
    assert(params && params.o === 0 && params.d.byteLength === 48 && params.b.size === 48, `the params write: ${params?.d?.byteLength} B into a ${params?.b?.size} B buffer`);
    const v = new DataView(params.d.buffer, params.d.byteOffset, 48);
    const got = { viewport: [v.getFloat32(0, true), v.getFloat32(4, true)], distanceRange: v.getFloat32(8, true), emSize: v.getFloat32(12, true), maxDistance: v.getFloat32(16, true),
        glyphCount: v.getUint32(20, true), followStride: v.getUint32(24, true), followOffset: v.getUint32(28, true), minPixels: v.getFloat32(32, true),
        pad: [v.getUint32(36, true), v.getUint32(40, true), v.getUint32(44, true)] };
    assert(JSON.stringify(got) === JSON.stringify({ viewport: [800, 600], distanceRange: 8, emSize: 32, maxDistance: 75, glyphCount: 4, followStride: 24, followOffset: 12, minPixels: 6, pad: [0, 0, 0] }),
        `params ${JSON.stringify(got)}`);
    const dirty = state.writes.filter(w => w.b === text.labelBuffer || w.b === text.glyphBuffer);
    assert(dirty.length === 2 && dirty[0].o === 0 && dirty[0].size === 2 * 64 && dirty[1].o === 0 && dirty[1].size === 4 * 16, `dirty ranges written: ${dirty.map(w => `${w.b.label}@${w.o}+${w.size}`).join(', ')}`);
    assert(first === 0, `the first upload() constructed ${first} typed array(s)`);

    const before = state.writes.length;
    const again = constructed(() => { text.upload(); text.upload(); });
    assert(state.writes.length === before && again === 0, `with nothing dirty, upload() wrote ${state.writes.length - before} time(s) and constructed ${again} typed array(s)`);

    // The defaults: no distance limit, and minPixels 0 (draw everything).
    const plain = await rig();
    plain.text.upload();
    const d = plain.state.writes.find(w => w.b?.label === 'NullGraph_WorldTextParams').d;
    assert(d[8] === 0 && d[4] > 1e38 && new Uint32Array(d.buffer)[6] === 0, `defaults: minPixels ${d[8]}, maxDistance ${d[4]}, followStride ${new Uint32Array(d.buffer)[6]}`);
});

await check('WT8: TextSystem is unchanged by the shared store — its four WGSL fingerprints, its buffers\' labels, its record, its fields and its exports', async () => {
    const print = (code) => createHash('sha256').update(code).digest('hex').slice(0, 16);
    // sha-256, first 16 hex digits, of what dist/text.js generated on master at eff44ba, before B3.2.
    const recorded = { cull: 'b21f8a892a8d0abb', sdf: '5bfe7db555fea98f', msdf: 'af055425271efc45', mtsdf: '102250c20917f0fe' };
    const now = { cull: print(T.buildTextCullWGSL()), sdf: print(T.buildTextDrawWGSL('sdf')), msdf: print(T.buildTextDrawWGSL('msdf')), mtsdf: print(T.buildTextDrawWGSL('mtsdf')) };
    assert(JSON.stringify(now) === JSON.stringify(recorded), `TextSystem's WGSL changed: ${JSON.stringify(now)} (recorded ${JSON.stringify(recorded)})`);

    const { text, state } = await rig({}, T.TextSystem);
    assert([text.labelBuffer.label, text.glyphBuffer.label].join() === 'NullGraph_TextLabels,NullGraph_TextGlyphs' && text.labelBuffer.size === 8 * 48 && text.labelsF32.length === 8 * T.LABEL_FLOATS,
        `label storage: '${text.labelBuffer.label}', '${text.glyphBuffer.label}', ${text.labelBuffer.size} B`);
    // Its public fields are plain fields of the object: read, and assigned to, as before.
    for (const field of ['maxLabels', 'maxGlyphs', 'labelsF32', 'labelsU32', 'glyphsF32', 'glyphsU32', 'glyphCount', 'labelBuffer', 'glyphBuffer', 'atlas']) {
        assert(Object.hasOwn(text, field), `'${field}' is no longer a plain field of a TextSystem`);
    }
    // The flags word of its 48-byte record is where it was: word 10. setLabelHidden goes through the store.
    text.setLabel(1, { text: 'A', sizePx: 20, offsetPx: [3, 4] });
    text.setLabelHidden(1, true);
    assert(text.labelsU32[1 * 12 + 10] === 1 && text.labelsF32[1 * 12 + 8] === 3 && text.labelsF32[1 * 12 + 9] === 4 && text.labelsU32[1 * 12 + 11] === 0, 'setLabelHidden wrote outside the flags word (10) of a screen label');
    text.setLabelHidden(1, false);
    assert(text.labelsU32[1 * 12 + 10] === 0, 'setLabelHidden(false) did not clear the flag');
    text.setLabel(2, { text: 'A', hidden: true });
    assert(text.labelsU32[2 * 12 + 10] === 1 && text.labelsU32[2 * 12 + 11] === 0, 'a screen label set with hidden: true must carry the flag in word 10');
    // Its draw is the one built for its atlas's type, and both modules keep their names.
    for (const type of ['sdf', 'msdf', 'mtsdf']) {
        const typed = await rig({}, T.TextSystem, type);
        typed.text.createDrawBatch(typed.engine.createPass({ name: 'scene', isMainScreenPass: true }));
        const module = (label) => typed.state.modules.find(m => m.label === label)?.code;
        assert(module('text labels') === T.buildTextDrawWGSL(type) && module('Text Cull') === T.buildTextCullWGSL(),
            `a TextSystem on an ${type} atlas: its shader modules are ${typed.state.modules.map(m => m.label).join(', ')}`);
    }
    text.upload();
    const params = state.writes.find(w => w.b?.label === 'NullGraph_TextParams');
    assert(params && params.d.byteLength === 32 && params.b.size === 32, `the screen labels' params are ${params?.d?.byteLength} B`);
    throws(() => text.setLabel(9, { text: 'A' }), /^TextSystem: label index 9 is outside \[0, 8\)/, 'a TextSystem\'s messages keep its name');
    throws(() => text.getComputeStages(), /^TextSystem: getComputeStages\(\) before createDrawBatch\(\)/, 'a TextSystem\'s messages keep its name');

    // Everything the module exported before is still exported; five names are new.
    const before = ['ATLAS_GLYPH_FLOATS', 'FOLLOW_NONE', 'FontAtlas', 'GLYPH_NONE', 'GLYPH_STRIDE', 'LABEL_FLAG_HIDDEN', 'LABEL_FLOATS', 'TEXT_PARAMS_FLOATS', 'TextSystem', 'buildGlyphTable',
        'buildTextCullWGSL', 'buildTextDrawWGSL', 'computeSDF', 'encodeSDF', 'layoutText', 'packRGBA8', 'parseMSDFJson', 'shelfPack', 'squaredEDT'];
    const added = ['WORLD_LABEL_FLAG_CAMERA', 'WORLD_LABEL_FLOATS', 'WORLD_TEXT_PARAMS_FLOATS', 'WorldTextSystem', 'buildWorldTextCullWGSL', 'buildWorldTextDrawWGSL'];
    assert(Object.keys(T).sort().join() === [...before, ...added].sort().join(), `null-graph/text exports: ${Object.keys(T).sort().join(', ')}`);
});

await check('WT9: errors — each names what is wrong and the way out, and a refused label writes nothing', async () => {
    const { text, engine, state } = await rig();
    throws(() => text.setLabel(3, { text: 'A', size: 0 }), /^WorldTextSystem: label 3 size 0 must be positive \(em height in world units\)\.$/, 'size 0');
    throws(() => text.setLabel(3, { text: 'A', size: -1 }), /label 3 size -1 must be positive/, 'a negative size');
    throws(() => text.setLabel(3, { text: 'A', size: NaN }), /label 3 size NaN must be positive/, 'a size that is not a number');
    throws(() => text.setLabel(3, { text: 'A', right: [0, 0, 0] }), /^WorldTextSystem: label 3's right \[0, 0, 0\] is not a direction — give the text's \+x in the world\.$/, 'right of no length');
    throws(() => text.setLabel(3, { text: 'A', up: [0, 0, 0] }), /^WorldTextSystem: label 3's up \[0, 0, 0\] is not a direction — give the text's \+y in the world\.$/, 'up of no length');
    throws(() => text.setLabel(3, { text: 'A', right: [NaN, 0, 0] }), /label 3's right \[NaN, 0, 0\] is not a direction/, 'right that is not a number');
    throws(() => text.setLabel(3, { text: 'A', right: [1, 0, 0], up: [-2, 0, 0] }), /^WorldTextSystem: label 3's right and up are parallel — give two directions across the text's plane\.$/, 'parallel');
    throws(() => text.setLabelOrientation(3, [0, 1, 0], [0, 5, 0]), /label 3's right and up are parallel/, 'setLabelOrientation, parallel');
    throws(() => text.setLabelOrientation(3, [0, 1, 0], [0, 0, 0]), /label 3's up \[0, 0, 0\] is not a direction/, 'setLabelOrientation, no up');

    // The store's refusals, under this system's name.
    throws(() => text.setLabel(8, { text: 'A' }), /^WorldTextSystem: label index 8 is outside \[0, 8\) — raise maxLabels\.$/, 'index');
    for (const call of [() => text.setLabelPosition(-1, 0, 0, 0), () => text.setLabelHidden(8, true), () => text.setLabelOrientation(1.5, [1, 0, 0], [0, 1, 0])]) {
        throws(call, /^WorldTextSystem: label index \S+ is outside \[0, 8\)/, 'index, by another method');
    }
    throws(() => text.setLabel(0, { text: 'A', follow: 1 }), /^WorldTextSystem: label 0 sets follow, but the system was created without a follow buffer\.$/, 'follow without a buffer');
    throws(() => text.setLabel(0, { text: 'AB'.repeat(17) }), /^WorldTextSystem: label 0 needs 34 glyphs but only 32 of 32 remain — raise maxGlyphs\.$/, 'glyph capacity');
    throws(() => text.setRawData(new Float32Array(9 * 16), new Float32Array(4), 1), /^WorldTextSystem: raw data exceeds capacity \(labels 9 \/ 8, glyphs 1 \/ 32\)\.$/, 'raw data over capacity');
    throws(() => text.setRawData(new Float32Array(16), new Float32Array(8), 3), /^WorldTextSystem: glyphCount 3 does not fit the 2 glyph records supplied\.$/, 'raw glyph count');
    throws(() => text.getComputeStages(), /^WorldTextSystem: getComputeStages\(\) before createDrawBatch\(\) — the cull writes into that batch\.$/, 'stages before the batch');

    // Nothing of a refused label was written: not its record, not a glyph, and nothing is waiting to upload.
    assert(text.labelsU32.every(v => v === 0) && text.glyphsU32.every(v => v === 0) && text.glyphCount === 0, 'a refused label left something in the records');
    state.writes.length = 0;
    text.upload();
    assert(state.writes.every(w => w.b !== text.labelBuffer && w.b !== text.glyphBuffer), 'a refused label left a range to upload');
    // A label that was good stays as it was when its replacement is refused.
    text.setLabel(2, { text: 'AB', position: [1, 1, 1] });
    const kept = [record(text, 2), text.glyphsU32.slice()];
    for (const bad of [{ text: 'B', size: 0 }, { text: 'B', up: [5, 0, 0] }, { text: 'AB'.repeat(17) }]) {
        throws(() => text.setLabel(2, bad), /^WorldTextSystem: /, 'a refused replacement');
        assert(JSON.stringify(record(text, 2)) === JSON.stringify(kept[0]) && text.glyphsU32.every((v, i) => v === kept[1][i]), `a refused replacement (${JSON.stringify(bad).slice(0, 30)}) changed the label it replaces`);
    }

    const pass = engine.createPass({ name: 'scene', isMainScreenPass: true });
    text.createDrawBatch(pass);
    throws(() => text.createDrawBatch(pass), /^WorldTextSystem: createDrawBatch\(\) was already called — one batch per system \(it owns one cull\)\.$/, 'a second batch');

    const make = (o) => () => new T.WorldTextSystem(engine, text.atlas, { maxLabels: 1, maxGlyphs: 1, ...o });
    throws(make({ minPixels: -1 }), /^WorldTextSystem: minPixels -1 must be zero or positive\.$/, 'minPixels');
    throws(make({ minPixels: NaN }), /minPixels NaN must be zero or positive/, 'minPixels that is not a number');
    throws(make({ maxLabels: 0 }), /^WorldTextSystem: maxLabels 0 must be a positive integer\.$/, 'maxLabels');
    throws(make({ maxGlyphs: 1.5 }), /^WorldTextSystem: maxGlyphs 1\.5 must be a positive integer\.$/, 'maxGlyphs');
    throws(make({ follow: { buffer: { usage: 8 }, strideFloats: 24, positionOffset: 12 } }), /^WorldTextSystem: the follow buffer lacks GPUBufferUsage\.STORAGE/, 'follow usage');
    throws(make({ follow: { buffer: { usage: GPUBufferUsage.STORAGE }, strideFloats: 4, positionOffset: 2 } }), /^WorldTextSystem: follow stride 4 \/ positionOffset 2 must leave room for xyz/, 'follow stride');
});

await check('WT10: destroy() takes the batch out of its pass and releases its buffers; a second call is harmless', async () => {
    const { engine, text, state } = await rig();
    const pass = engine.createPass({ name: 'scene', isMainScreenPass: true });
    text.setLabel(0, { text: 'AB' });
    const batch = text.createDrawBatch(pass);
    text.upload();
    const params = state.writes.find(w => w.b?.label === 'NullGraph_WorldTextParams').b, noFollow = batch.customBindGroups[1].entries[5].resource.buffer;
    assert(pass.batches.includes(batch) && noFollow.label === 'NullGraph_WorldTextNoFollow', 'precondition: the batch is in its pass, over the system\'s own stand-in follow buffer');
    text.destroy();
    assert(!pass.batches.includes(batch), 'the batch is still in its pass after destroy()');
    assert(batch.indirectBuffer.destroyed && batch.storageBuffer.destroyed && text.glyphBuffer.destroyed && text.labelBuffer.destroyed && params.destroyed && noFollow.destroyed && batch.indexBuffer.destroyed,
        'a buffer was not released');
    text.destroy();                                         // a second call is harmless

    // A follow buffer is the application's: it is not released with the system.
    const follow = { usage: GPUBufferUsage.STORAGE, size: 960, destroy() { this.destroyed = true; } };
    const other = await rig({ follow: { buffer: follow, strideFloats: 24, positionOffset: 12 } });
    other.text.destroy();
    assert(!follow.destroyed, 'destroy() released a follow buffer it was lent');
});

await check('WT11: size and tree-shaking — what the shared store cost TextSystem, and what the world system weighs', async () => {
    const root = fileURLToPath(new URL('../', import.meta.url));
    const entry = join(root, 'src/extras/text/index.ts').replaceAll('\\', '/');
    const bundle = async (names) => {
        const out = (await build({
            stdin: { contents: `export { ${names} } from '${entry}';`, loader: 'ts', resolveDir: root },
            bundle: true, minify: true, format: 'esm', platform: 'browser', external: ['gl-matrix'], write: false, logLevel: 'silent',
        })).outputFiles[0];
        return { text: out.text, min: out.contents.length, gz: gzipSync(out.contents).length };
    };
    const screen = await bundle('TextSystem, FontAtlas'), world = await bundle('WorldTextSystem, FontAtlas'), alone = await bundle('WorldTextSystem');
    const both = await bundle('TextSystem, WorldTextSystem, FontAtlas');

    // Text only the world system's two files hold, and text only the screen labels' shaders hold.
    const worldMarks = ['WorldLabel', 'WorldTextParams', 'labelFrame', 'cornerWorld', 'minPixels', 'World Text Cull', 'WorldTextSystem'];
    const screenMarks = ['snappedPixel', 'cornerPixel', 'offsetPx', 'Text Cull"', 'TextSystem: label'];
    for (const mark of worldMarks) {
        assert(world.text.includes(mark), `'${mark}' is not in the WorldTextSystem bundle: the absence check below would prove nothing`);
        assert(!screen.text.includes(mark), `a bundle of TextSystem alone carries '${mark}'`);
    }
    for (const mark of screenMarks.slice(0, 3)) {
        assert(screen.text.includes(mark), `'${mark}' is not in the TextSystem bundle: the absence check below would prove nothing`);
        assert(!world.text.includes(mark), `a bundle of WorldTextSystem alone carries '${mark}'`);
    }

    console.log(`        text: TextSystem + FontAtlas ${screen.min} B min, ${screen.gz} B min+gzip (${TEXT_SYSTEM_BEFORE} B before the shared store; line ${TEXT_SYSTEM_CEILING} B, with NG-27)`);
    console.log(`        text: WorldTextSystem + FontAtlas ${world.min} B min, ${world.gz} B min+gzip (line ${WORLD_TEXT_CEILING} B); alone ${alone.gz} B; both systems + FontAtlas ${both.gz} B min+gzip`);
    assert(screen.gz <= TEXT_SYSTEM_CEILING, `TextSystem + FontAtlas is ${screen.gz} B min+gzip, over its line of ${TEXT_SYSTEM_CEILING} B`);
    assert(world.gz <= WORLD_TEXT_CEILING, `WorldTextSystem + FontAtlas is ${world.gz} B min+gzip, over its line of ${WORLD_TEXT_CEILING} B`);
    assert(both.gz < screen.gz + world.gz - 4000, `the two systems together (${both.gz} B) should share the store, the layout and the atlas`);
});

console.log(failures === 0 ? '\nAll world text tests passed.' : `\n${failures} test(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
