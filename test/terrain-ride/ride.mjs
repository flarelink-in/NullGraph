// The ride (docs/terrain-ride-design.md §2), shared by EG4 (Node) and EG5 (Chrome): S11's recipe in the library's
// terms, its line, the camera on it, and the full-detail cover a camera wants.
//
// The recipe, the stamps and the path are S11's (test/spikes/terrain/s11/recipes.js), as E1's ride replay used them:
// four noise layers (13 octaves), the four material rules with their slope bands, N = 64, K = 5; the valley and the
// formation as corridors along the portfolio's road stretched to 6 km, and the hero's hill.

import { recipe as s11Recipe, lineStamps, ridePath, SEED, MATERIALS } from '../spikes/terrain/s11/recipes.js';

export { SEED };
export const N = 64, K = 5, L = 1024;
export const SPEED = 50 / 3;                 // 60 km/h in m/s
export const FPS = 60;
export const METRES = 6000;
export const FRAMES = Math.round(METRES / SPEED * FPS);     // 21,600
export const EYE = 4;                        // the camera rides 4 m above the line (S11)

/** S11's recipe in the library's terms (format version 1), with its four material rules. */
export function rideRecipe() {
    const r = s11Recipe({ N, K }, { materials: false });
    return {
        version: 1, cellSize: r.cellSize, finestLevel: r.finestLevel, tileQuads: r.tileQuads, base: r.base,
        layers: r.layers.map(({ shift, ...l }) => l),
        materials: MATERIALS.map(m => ({ slope: m.slope, slopeBlend: m.slopeBlend, height: m.height, heightBlend: m.blend })),
    };
}

/** The line's stamps, anchored at column (0, 0), and the source that gives them to every column. */
export function rideSource() {
    const stamps = lineStamps();
    return () => stamps;
}

/** The camera at ride distance s (metres): on the line, EYE metres above it, in world metres. */
export function makePath() {
    const path = ridePath();
    const cum = new Float64Array(path.length);
    for (let k = 1; k < path.length; k++) cum[k] = cum[k - 1] + Math.hypot(path[k].x - path[k - 1].x, path[k].z - path[k - 1].z);
    return s => {
        s = Math.max(0, Math.min(cum[cum.length - 1], s));
        let lo = 0, hi = cum.length - 1;
        while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid; }
        const a = path[lo], b = path[hi], t = cum[hi] > cum[lo] ? (s - cum[lo]) / (cum[hi] - cum[lo]) : 0;
        return [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t + EYE, a.z + (b.z - a.z) * t];
    };
}

/** A world position as the camera's cell and its local position in it. */
export function toCell(p) {
    const cx = Math.floor(p[0] / L), cy = Math.floor(p[1] / L), cz = Math.floor(p[2] / L);
    return { cell: { x: BigInt(cx), y: BigInt(cy), z: BigInt(cz) }, local: [p[0] - cx * L, p[1] - cy * L, p[2] - cz * L] };
}

export const tileName = k => `${k.column.x},${k.column.z},${k.level},${k.i},${k.j}`;

/**
 * The full-detail cover a camera wants: selectTiles with every tile resident, the given ranges and radius, its leaves
 * and their ancestors. `select` is the library's selectTiles; `bounds(column)` the column's height range.
 */
export function makeCover(select, { ranges, radius = 1, bounds }) {
    return p => {
        const { cell, local } = toCell(p);
        const leaves = select({ cellSize: L, finestLevel: K, ranges, radius }, { cell, x: local[0], y: local[1], z: local[2] }, () => true, bounds);
        const all = new Map();
        for (const t of leaves) for (let k = t.level; k >= 0; k--) {
            const key = { column: t.column, level: k, i: t.i >> (t.level - k), j: t.j >> (t.level - k) };
            all.set(tileName(key), key);
        }
        return { leaves, all };
    };
}
