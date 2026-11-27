// EH22 (docs/terrain-design.md §9 and its extraction gate), the headless half: two unrelated fixtures through one
// adapter (test/fixtures/terrain-eh22-adapter.mjs). The source fixture is a corridor-stamped landscape; the
// contrasting one, a stepped plateau with no route, unlike it in every size the library takes from a recipe. Each
// supplies data only.
//   - generation, the surface query and the heights each fixture's data fixes, the same code for both;
//   - a consumer's bundle carries what it uses: generation and the query bring no draw entry and no core, and
//     selection alone (a data worker choosing tiles) brings no draw, no shader text and no gl-matrix;
//   - a guard, the gate's "noun scan" (not a generality test): the terrain's declarations name no game.
// The GPU half, the same adapter drawn, is in test/terrain-gpu/run.js.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import * as T from '../dist/terrain.js';
import { adapter } from './fixtures/terrain-eh22-adapter.mjs';
import { CORRIDOR } from './fixtures/terrain-eh22-corridor.mjs';
import { PLATEAU } from './fixtures/terrain-eh22-plateau.mjs';

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..');
const FIXTURES = [CORRIDOR, PLATEAU];
const fr = h => { const f = Math.fround(h); return f === 0 ? 0 : f; };

test('EH22: the corridor landscape and the stepped plateau through one adapter: generation, the query, the heights the data fixes', () => {
    for (const fx of FIXTURES) {
        const a = adapter(fx), { L, K, N } = a, s = L / ((1 << K) * N), count = N + 3;
        const eye = [fx.view.x, a.height(fx.view.x, fx.view.z) + fx.view.above, fx.view.z];

        // generation: the camera's cover, every tile against the point function at every third sample, halo included
        const keys = a.cover(...eye);
        let tiles = 0, samples = 0, differ = 0;
        for (const key of keys.values()) {
            const t = a.tile(key), Ts = L / (1 << key.level), st = Ts / N;
            tiles++;
            for (let b = 0; b < count; b += 3) for (let i = 0; i < count; i += 3) {
                samples++;
                const h = T.sampleHeight(a.recipe, a.seed, a.src, key.column, key.i * Ts + (i - 1) * st, key.j * Ts + (b - 1) * st);
                if (!Object.is(fr(h), t.heights[b * count + i])) differ++;
            }
        }
        assert.ok(tiles >= 20 && differ === 0, `${fx.name}: ${differ} of ${samples} samples in ${tiles} tiles differ from the point function`);

        // the query: support bit for bit against the finest grid's triangle from the point function's corners (EH6's
        // formula, §6.3's cut), across the camera's 3 × 3 columns; a ray straight down meets the same height
        let seed = 0x9e3779b9;
        const U = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
        const out = T.surfaceHit();
        for (let k = 0; k < 2000; k++) {
            const X = eye[0] + (U() * 2 - 1) * 1.4 * L, Z = eye[2] + (U() * 2 - 1) * 1.4 * L;
            const p = a.locate(X, 200, Z), column = { x: p.cell.x, z: p.cell.z };
            a.surface.support(p, 0, 400, out);
            const qa = Math.floor(p.x / s), qb = Math.floor(p.z / s), u = p.x / s - qa, v = p.z / s - qb;
            const f = (i, j) => fr(T.sampleHeight(a.recipe, a.seed, a.src, column, i * s, j * s));
            const h00 = f(qa, qb), h10 = f(qa + 1, qb), h01 = f(qa, qb + 1), h11 = f(qa + 1, qb + 1);
            const want = u + v <= 1 ? h00 + (h10 - h00) * u + (h01 - h00) * v : h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v);
            assert.ok(out.hit && Object.is(out.y, want), `${fx.name}: support at world (${X}, ${Z}): ${out.y}, the triangle ${want}`);
            a.surface.ray(p, 0, -1, 0, 400, out);
            assert.ok(out.hit && Math.abs(out.y - want) <= 1e-6, `${fx.name}: a ray down at world (${X}, ${Z}) meets ${out.y}, support ${want}`);
        }

        // the heights the fixture's data fixes: the point function exactly (to a nanometre), the query within 1 mm
        for (const e of fx.expect) {
            const h = a.height(e.x, e.z);
            assert.ok(Math.abs(h - e.h) <= 1e-9, `${fx.name}, ${e.why}: the point function gives ${h}, the data ${e.h}`);
            a.surface.support(a.locate(e.x, 200, e.z), 0, 400, out);
            assert.ok(out.hit && Math.abs(out.y - e.h) <= 1e-3, `${fx.name}, ${e.why}: support gives ${out.y}, the data ${e.h}`);
        }
        console.log(`        EH22 ${fx.name}: ${tiles} tiles of the camera's cover, ${samples} samples equal to the point function; 2,000 supports and rays; ${fx.expect.length} heights from its data`);
    }
});

test('EH22: a consumer carries what it uses: generation and the query no draw entry and no core; selection alone no draw, no shader text, no gl-matrix', async () => {
    const bundle = async contents => {
        const r = await build({ stdin: { contents, resolveDir: root, loader: 'js' }, bundle: true, minify: true, write: false, format: 'esm', logLevel: 'silent', metafile: true });
        const inputs = Object.entries(r.metafile.outputs[Object.keys(r.metafile.outputs)[0]].inputs).filter(([, i]) => i.bytesInOutput > 0).map(([f]) => f.replace(/\\/g, '/'));
        return { text: r.outputFiles[0].text, bytes: r.outputFiles[0].contents.length, inputs };
    };
    // the plateau's consumer: generation and the query, nothing drawn
    const gq = await bundle(`import * as T from './dist/terrain.js'; import { PLATEAU } from './test/fixtures/terrain-eh22-plateau.mjs';
const src = () => PLATEAU.stamps, q = new T.TerrainSurface(PLATEAU.recipe, PLATEAU.seed, src);
console.log(T.makeTile(PLATEAU.recipe, PLATEAU.seed, src, { column: { x: 0n, z: 0n }, level: 0, i: 0, j: 0 }), q.support);`);
    const gqOthers = gq.inputs.filter(f => !/^(dist\/terrain\.js|test\/fixtures\/terrain-eh22-plateau\.mjs|<stdin>)$/.test(f));
    assert.deepEqual(gqOthers, [], `generation and the query bring more: ${gqOthers.join(', ')}`);
    assert.ok(!/@vertex|@fragment/.test(gq.text), 'shader text in a consumer that draws nothing');
    // selection alone, as a data worker choosing tiles would take it from null-graph/terrain/draw
    const sel = await bundle(`import { selectTiles, terrainRanges } from './dist/terrain-draw.js'; console.log(selectTiles, terrainRanges);`);
    const selOthers = sel.inputs.filter(f => !/^(dist\/terrain-draw\.js|<stdin>)$/.test(f));
    assert.deepEqual(selOthers, [], `selection alone brings more: ${selOthers.join(', ')}`);
    assert.ok(!/@vertex|@fragment|TerrainDraw:/.test(sel.text), 'the draw or its shader text in a consumer of selection alone');
    assert.ok(sel.bytes < 6000, `selection alone is ${sel.bytes} B min`);
    // a check of the check: the draw itself does bring its shader text
    const draw = await bundle(`import { TerrainDraw } from './dist/terrain-draw.js'; console.log(TerrainDraw);`);
    assert.ok(/@vertex/.test(draw.text) && /TerrainDraw:/.test(draw.text), 'the detector does not see the draw where it is');
    console.log(`        EH22: generation and the query ${gq.bytes} B min (the library and the fixture only); selection alone ${sel.bytes} B min; the draw ${draw.bytes} B min`);
});

test('EH22\'s guard: the terrain\'s declarations name no game (the gate\'s noun scan; a guard, not a generality test)', () => {
    const NOUNS = /\b(roads?|rail(way)?s?|tracks?|trains?|routes?|passengers?|boarding|stations?|valleys?|nekobin|portfolio|wexy|hero|cats?|grazing|seats?)\b/i;
    const files = [];
    const walk = d => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.d.ts')) files.push(p); } };
    walk(join(root, 'dist', 'extras', 'terrain'));
    assert.ok(files.length >= 8, `only ${files.length} declaration files: build first`);
    const found = [];
    for (const f of files) {
        const code = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
        const m = code.match(NOUNS);
        if (m) found.push(`${relative(root, f)}: "${m[0]}"`);
    }
    assert.deepEqual(found, [], `game nouns in the terrain's API: ${found.join('; ')}`);
});
