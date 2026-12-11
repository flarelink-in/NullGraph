// FH16 (docs/city-design.md §9): the city guide's example, docs/api/city.md's one `village` block, type-checked against
// dist's declarations as an app imports them (`null-graph/city`, `null-graph/terrain`), bundled, and run: the village
// laid out, its houses on their pads in the final ground, its lanes walked. A guide that drifts from the API fails here,
// as EH12 does for the terrain's.
//
//   npm run test:city

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import * as T from '../dist/terrain.js';

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..');

test('FH16: the city guide\'s example type-checks against dist\'s types, bundles, and lays out a village: houses on their pads in the final ground, lanes with cottages, refusals none', async () => {
    const guide = readFileSync(join(root, 'docs/api/city.md'), 'utf8');
    const examples = [...guide.matchAll(/```ts\r?\n([\s\S]*?)```/g)].map(m => m[1]).filter(s => s.includes('export function village('));
    assert.equal(examples.length, 1, `the guide holds ${examples.length} village examples`);
    const dir = mkdtempSync(join(root, 'test/.city-guide-'));
    try {
        // 1. it type-checks, strictly, against the published declarations
        writeFileSync(join(dir, 'example.ts'), examples[0]);
        writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: {
            target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', strict: true, noEmit: true, skipLibCheck: true, types: [], lib: ['ES2022'],
        }, files: ['example.ts'] }));
        try { execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--project', join(dir, 'tsconfig.json')], { cwd: root, stdio: 'pipe' }); }
        catch (error) { throw new Error(`the example does not type-check:\n${error.stdout}\n${error.stderr}`); }

        // 2. it bundles, alone: the city and the terrain's generation, no GPU code
        const output = await build({ stdin: { contents: examples[0], loader: 'ts', resolveDir: root }, bundle: true, format: 'esm', platform: 'neutral', write: false, logLevel: 'silent' });
        const text = output.outputFiles[0].text;
        assert.ok(!/GPUBufferUsage|createRenderPipeline|NullGraph/.test(text), 'the example carries GPU code');
        const module = join(dir, 'example.mjs');
        writeFileSync(module, text);
        const { village, instancesIn, rootTile, ground } = await import(pathToFileURL(module).href);

        // 3. it runs: the village's columns, every house on its pad in the final ground, bit for bit at its middle
        const seed = 0x2545f491, { layout, stamps } = village(seed);
        let houses = 0, cottages = 0, posts = 0, lanes = 0, tiles = 0;
        for (let z = -1n; z <= 1n; z++) {
            for (let x = -1n; x <= 1n; x++) {
                const column = { x, z }, got = instancesIn(layout, column), [lo, hi] = layout.bounds(column);
                for (const [i, h] of got.houses.entries()) {
                    const b = layout.cell(column).buildings[i];
                    assert.equal(layout.covers(column, b.x, b.z), 4, 'a house not on its pad');
                    const y = T.sampleHeight(ground, seed, stamps, column, b.x, b.z);
                    assert.equal(Math.fround(y), h.position[1], `the ground under a house is ${y}, its pad ${h.position[1]}`);
                    assert.ok(h.position[1] >= lo && h.position[1] <= hi, 'a house outside bounds');
                    houses++;
                    if (h.kind === 2) cottages++;
                }
                posts += got.posts.length;
                lanes += got.lanes.length;
                rootTile(seed, stamps, column);
                tiles++;
            }
        }
        assert.ok(houses >= 10 && cottages >= 3 && lanes >= 2 && posts >= 200, `the example lays out too little: ${houses} houses (${cottages} cottages), ${lanes} lanes, ${posts} posts`);
        console.log(`        FH16: the example type-checks and bundles; ${houses} houses (${cottages} cottages on lanes) on their pads, ${lanes} lanes, ${posts} posts, ${tiles} root tiles over the joined stamps; reach ${layout.reach.toFixed(0)} m`);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
