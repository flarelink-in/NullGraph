// null-graph/terrain/draw, E3.1 (docs/terrain-design.md §6.4, §9): EH21, the selection over a streamed forest: delayed
// roots and children, random residency each frame (evictions), cameras across column borders and corners. Every frame:
// a complete cover of each ready column; every drawn tile and its ancestors resident; no edge joining levels more than
// one apart; the edge rule's flags where the neighbour is one level coarser; and, through the vertex stage's function
// (S12's model, emulated f32), every shared edge the same polyline from both sides. Each check was seen failing first.
//
//   npm run test:terrain

import test from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../dist/terrain-draw.js';
import * as R from './fixtures/terrain-draw-ref.mjs';

const L = 1024, N = 64, K = 5, ranges = D.terrainRanges(K), lod = R.makeLod({ L, N, K, finestRange: 64, morph: 0.3 });
const OPT = { cellSize: L, finestLevel: K, ranges, radius: 1 };
const mix = (...xs) => { let h = 0x9e3779b9 | 0; for (const x of xs) { h = Math.imul(h ^ (x | 0), 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; } return h >>> 0; };
const unit = h => h / 4294967296;
/** Rugged heights, a random value per world vertex (finest indices), so that any crack shows. */
const H = (gx, gz) => Math.fround(10 + unit(mix(gx, gz, 77)) * 40);
const BOUNDS = () => [0, 60];
const key = t => `${t.dx},${t.dz},${t.level},${t.i},${t.j}`;

/** Residency for one frame: roots with probability pRoot, other tiles with p, independently (S12's harsh model). */
const residency = (frame, p, pRoot) => (column, k, i, j) =>
    unit(mix(frame, Number(column.x), Number(column.z), k, i, j, k === 0 ? 1 : 2)) < (k === 0 ? pRoot : p);

function checkFrame(tiles, view, resident, label) {
    const byKey = new Map(tiles.map(t => [key(t), t]));
    // order: canonical, and no tile twice
    assert.equal(byKey.size, tiles.length, `${label}: a tile drawn twice`);
    // 1. the cover: each ready column's 2^K × 2^K finest squares covered exactly once; an unready column not at all
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const column = { x: view.cell.x + BigInt(dx), z: view.cell.z + BigInt(dz) }, mine = tiles.filter(t => t.dx === dx && t.dz === dz);
        if (!resident(column, 0, 0, 0)) { assert.equal(mine.length, 0, `${label}: column (${dx}, ${dz}) drawn before its root`); continue; }
        const n = 1 << K, marks = new Uint8Array(n * n);
        for (const t of mine) {
            assert.ok(t.column.x === column.x && t.column.z === column.z, `${label}: a tile's column`);
            const s = 1 << (K - t.level);
            for (let b = t.j * s; b < (t.j + 1) * s; b++) for (let a = t.i * s; a < (t.i + 1) * s; a++) marks[b * n + a]++;
        }
        assert.ok(marks.every(m => m === 1), `${label}: column (${dx}, ${dz}) not covered exactly once`);
    }
    // 2. every drawn tile and its ancestors resident (pinned fallbacks)
    for (const t of tiles) for (let k = t.level; k >= 0; k--) {
        const s = t.level - k;
        assert.ok(resident(t.column, k, t.i >> s, t.j >> s), `${label}: tile ${key(t)} or its ancestor at level ${k} is not resident`);
    }
    // 3, 4. balanced, and flagged where the neighbour is one level coarser
    let coarseFine = 0;
    for (const t of tiles) for (let e = 0; e < 4; e++) {
        const n = 1 << t.level;
        let ni = t.i + (e === 1) - (e === 0), nj = t.j + (e === 3) - (e === 2), dx = t.dx, dz = t.dz;
        if (ni < 0) { ni += n; dx--; } else if (ni >= n) { ni -= n; dx++; }
        if (nj < 0) { nj += n; dz--; } else if (nj >= n) { nj -= n; dz++; }
        let c = -1;
        for (let q = t.level; q >= 0; q--) if (byKey.has(`${dx},${dz},${q},${ni >> (t.level - q)},${nj >> (t.level - q)}`)) { c = q; break; }
        if (c >= 0) assert.ok(t.level - c <= 1, `${label}: tile ${key(t)} borders level ${c} across edge ${e}`);
        const coarser = c >= 0 && c === t.level - 1;                         // c = -1: nothing coarser there
        assert.equal(Boolean(t.edges & (1 << e)), coarser, `${label}: tile ${key(t)}'s flag on edge ${e}`);
        if (coarser) coarseFine++;
    }
    // 5. watertight through the vertex stage's function
    const w = R.checkWatertight(lod, tiles, view, H);
    assert.ok(w.crackedPairs === 0, `${label}: ${w.crackedPairs} of ${w.pairs} shared edges crack (${w.gaps} gap vertices, worst ${w.worstGap} m; ${w.tJunctions} T-junctions)`);
    return { tiles: tiles.length, pairs: w.pairs, coarseFine };
}

test('EH21: the selection over a streamed forest covers, pins, balances, flags, and is watertight through the vertex stage', () => {
    let seed = 2112, frames = 0, tilesSum = 0, pairsSum = 0, coarseFineSum = 0;
    const U = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (const [p, pRoot, count] of [[1, 1, 60], [0.85, 0.9, 120], [0.6, 0.75, 120]]) {
        for (let k = 0; k < count; k++, frames++) {
            // cameras anywhere in the middle column, some near its borders and corners, low and high
            const near = k % 4 === 0 ? () => (U() < 0.5 ? U() * 4 : L - U() * 4) : () => U() * L;
            const view = { cell: { x: 0n, y: 0n, z: 0n }, x: near(), y: 15 + U() * (k % 3 === 0 ? 900 : 60), z: near() };
            const resident = residency(frames, p, pRoot);
            const tiles = D.selectTiles(OPT, view, resident, BOUNDS);
            const r = checkFrame(tiles, view, resident, `p ${p}, frame ${k}`);
            tilesSum += r.tiles; pairsSum += r.pairs; coarseFineSum += r.coarseFine;
            if (p === 1) {
                // with everything resident, balancing never had to act: the cover is the pure distance selection
                const want = [];
                for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
                    const visit = (lv, i, j) => {
                        const T = L / (1 << lv), x0 = dx * L - view.x + i * T, z0 = dz * L - view.z + j * T;
                        const ex = x0 > 0 ? x0 : x0 + T < 0 ? -(x0 + T) : 0, ez = z0 > 0 ? z0 : z0 + T < 0 ? -(z0 + T) : 0, ey = view.y > 60 ? view.y - 60 : 0;
                        if (lv < K && Math.sqrt(ex * ex + ey * ey + ez * ez) < ranges[lv + 1]) { visit(lv + 1, 2 * i, 2 * j); visit(lv + 1, 2 * i + 1, 2 * j); visit(lv + 1, 2 * i, 2 * j + 1); visit(lv + 1, 2 * i + 1, 2 * j + 1); }
                        else want.push(`${dx},${dz},${lv},${i},${j}`);
                    };
                    visit(0, 0, 0);
                }
                assert.deepEqual(tiles.map(key).sort(), want.sort(), `frame ${k}: the cover with everything resident`);
            }
            assert.deepEqual(tiles.map(key), [...tiles].sort((a, b) => (a.dx - b.dx) || (a.dz - b.dz) || (a.level - b.level) || (a.i - b.i) || (a.j - b.j)).map(key), 'canonical order');
        }
    }
    // a camera far up (2^40 cells): every column at its root; and the refusals
    const far = D.selectTiles(OPT, { cell: { x: 5n, y: 1n << 40n, z: -3n }, x: 1, y: 2, z: 3 }, () => true, BOUNDS);
    assert.ok(far.length === 9 && far.every(t => t.level === 0 && t.edges === 0), 'far above, every column at its root');
    assert.throws(() => D.selectTiles({ ...OPT, radius: 16 }, { cell: { x: 0n, y: 0n, z: 0n }, x: 0, y: 0, z: 0 }, () => true, BOUNDS), /selectTiles: radius 16 is not an integer from 0 to 15/);
    assert.throws(() => D.selectTiles({ ...OPT, ranges: [1, 2, 3, 4, 5, 6] }, { cell: { x: 0n, y: 0n, z: 0n }, x: 0, y: 0, z: 0 }, () => true, BOUNDS), /ranges must be 6 positive numbers, coarsest first/);
    assert.throws(() => D.selectTiles(OPT, { cell: { x: 0n, y: 0n, z: 0n }, x: L, y: 0, z: 0 }, () => true, BOUNDS), /selectTiles: view\.x 1024 is not in \[0, 1024\)/);
    assert.throws(() => D.selectTiles(OPT, { cell: { x: 0, y: 0n, z: 0n }, x: 0, y: 0, z: 0 }, () => true, BOUNDS), /view\.cell is not three bigint axes/);
    console.log(`        EH21: ${frames} frames, ${tilesSum} tiles drawn (${(tilesSum / frames).toFixed(1)} a frame), ${pairsSum} shared edges watertight, ${coarseFineSum} of them coarse to fine`);
});
