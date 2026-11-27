// EH22's adapter (docs/terrain-design.md §9 and its extraction gate): what a consumer writes to put a recipe's ground
// behind generation, the surface query and selection. Data in (a fixture: recipe, seed, stamps), and nothing in it
// knows which fixture it has. EH22's headless half (test/terrain-eh22.test.mjs) and its GPU half
// (test/terrain-gpu/run.js, which adds TerrainDraw) use it unchanged. Plain ESM: it runs in Node and in a page.

import * as T from '../../dist/terrain.js';
import { selectTiles, terrainRanges } from '../../dist/terrain-draw.js';

export function adapter(fx) {
    const recipe = fx.recipe, seed = fx.seed, L = recipe.cellSize, K = recipe.finestLevel, N = recipe.tileQuads;
    const stamps = fx.stamps, src = () => stamps;                 // a small world: every stamp offered to every column
    const ranges = terrainRanges(K);
    const surface = new T.TerrainSurface(recipe, seed, src, { cachedTiles: 1024, maxNewTiles: Infinity });
    const boundsOf = new Map();
    const bounds = c => { const k = `${c.x},${c.z}`; let b = boundsOf.get(k); if (!b) { b = T.columnBounds(recipe, src, c); boundsOf.set(k, b); } return b; };
    /** World metres, from column (0, 0)'s origin, as a cell and the position in it. */
    const locate = (X, Y, Z) => {
        const cx = Math.floor(X / L), cy = Math.floor(Y / L), cz = Math.floor(Z / L);
        return { cell: { x: BigInt(cx), y: BigInt(cy), z: BigInt(cz) }, x: X - cx * L, y: Y - cy * L, z: Z - cz * L };
    };
    /** The ground's height at world (X, Z), from the point function. */
    const height = (X, Z) => { const p = locate(X, 0, Z); return T.sampleHeight(recipe, seed, src, { x: p.cell.x, z: p.cell.z }, p.x, p.z); };
    /** The tiles a camera at world (X, Y, Z) wants: the full-detail cover's leaves and their ancestors, by name. */
    const cover = (X, Y, Z) => {
        const p = locate(X, Y, Z), out = new Map();
        for (const t of selectTiles({ cellSize: L, finestLevel: K, ranges, radius: 1 }, { cell: p.cell, x: p.x, y: p.y, z: p.z }, () => true, bounds)) {
            for (let k = t.level; k >= 0; k--) {
                const key = { column: t.column, level: k, i: t.i >> (t.level - k), j: t.j >> (t.level - k) };
                out.set(`${key.column.x},${key.column.z},${k},${key.i},${key.j}`, key);
            }
        }
        return out;
    };
    const tile = key => T.makeTile(recipe, seed, src, key);
    return { recipe, seed, L, K, N, src, ranges, surface, locate, height, cover, tile };
}
