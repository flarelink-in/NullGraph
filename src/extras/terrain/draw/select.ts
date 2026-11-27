// Which tiles to draw (docs/terrain-design.md §6.4, Q2): a complete cover of each ready column, chosen by distance from
// the camera; balanced, so that no edge joins levels more than one apart; and the edges where the neighbour is one level
// coarser, flagged for the vertex stage's edge rule. CPU only. S12 specified it (test/spikes/terrain/lib/lod.js) and
// found it watertight, bit for bit, with the edge rule; EH21 checks it here.
//
// Columns are taken relative to the camera's: a (2R + 1)² neighbourhood, offsets dx, dz in [−R, R].

import type { Column } from '../types';

/** The camera: a bigint cell, and local metres in [0, L) on each axis. */
export interface TerrainView {
    readonly cell: { readonly x: bigint; readonly y: bigint; readonly z: bigint };
    readonly x: number; readonly y: number; readonly z: number;
}

export interface SelectOptions {
    /** L, metres: a power of two, 64 to 65,536 (the recipe's). */
    readonly cellSize: number;
    /** K: 0 to 8 (the recipe's). */
    readonly finestLevel: number;
    /** Metres per level, coarsest first, finest last, each the double of the next (§6.4): terrainRanges(K). */
    readonly ranges: readonly number[];
    /** Columns each way around the camera's: (2R + 1)² of them, R from 0 to 15 (Axion streams R = 1). */
    readonly radius: number;
}

export const EDGE_WEST = 1, EDGE_EAST = 2, EDGE_SOUTH = 4, EDGE_NORTH = 8;

/** A tile to draw. `edges` flags the sides where the neighbour is one level coarser (EDGE_*). */
export interface DrawnTile {
    readonly column: Column;
    /** The column's offset from the camera's, in columns. */
    readonly dx: number; readonly dz: number;
    readonly level: number; readonly i: number; readonly j: number;
    edges: number;
}

/** Ranges for levels 0 to K: the finest level's `finest` metres (64 by default), doubling level by level up. */
export function terrainRanges(finestLevel: number, finest = 64): number[] {
    if (!(Number.isInteger(finestLevel) && finestLevel >= 0 && finestLevel <= 8)) throw new RangeError(`terrainRanges: finestLevel ${finestLevel} is not an integer from 0 to 8.`);
    if (!(finest > 0 && finest < Infinity)) throw new RangeError(`terrainRanges: the finest range ${finest} m is not a positive number.`);
    const out: number[] = [];
    for (let k = 0; k <= finestLevel; k++) out.push(finest * (1 << (finestLevel - k)));
    return out;
}

const I64 = 1n << 63n, FAST_Y = 2147483648n;

/**
 * The tiles to draw this frame, in a canonical order (columns by x then z; then level, i, j). A column is drawn only once
 * its root is resident: an unready root is no surface, not a crack. A node splits when its box (with the column's
 * height bounds) lies within the next level's range and all four of its children are resident, so a missing tile is
 * drawn by its ancestor, never left as a hole (I4). Then balancing collapses, across tiles and columns, whatever
 * borders a drawn tile two or more levels finer; it only coarsens, and every node it makes a leaf was resident.
 */
export function selectTiles(options: SelectOptions, view: TerrainView,
    resident: (column: Column, level: number, i: number, j: number) => boolean,
    bounds: (column: Column) => readonly [number, number]): DrawnTile[] {
    const L = options.cellSize, K = options.finestLevel, R = options.radius, ranges = options.ranges;
    if (!(L >= 64 && L <= 65536 && Number.isInteger(Math.log2(L)))) throw new RangeError(`selectTiles: cellSize ${L} is not a power of two between 64 and 65536.`);
    if (!(Number.isInteger(K) && K >= 0 && K <= 8)) throw new RangeError(`selectTiles: finestLevel ${K} is not an integer from 0 to 8.`);
    if (!(Number.isInteger(R) && R >= 0 && R <= 15)) throw new RangeError(`selectTiles: radius ${R} is not an integer from 0 to 15.`);
    if (!Array.isArray(ranges) || ranges.length !== K + 1 || ranges.some((r, k) => !(r > 0) || (k > 0 && r * 2 !== ranges[k - 1]))) {
        throw new RangeError(`selectTiles: ranges must be ${K + 1} positive numbers, coarsest first, each the double of the next (terrainRanges).`);
    }
    const c = view && view.cell;
    if (!c || typeof c.x !== 'bigint' || typeof c.y !== 'bigint' || typeof c.z !== 'bigint' || c.x < -I64 || c.x >= I64 || c.y < -I64 || c.y >= I64 || c.z < -I64 || c.z >= I64) {
        throw new RangeError('selectTiles: view.cell is not three bigint axes within the signed 64-bit range.');
    }
    for (const axis of ['x', 'y', 'z'] as const) {
        const v = view[axis];
        if (!(typeof v === 'number' && v >= 0 && v < L)) throw new RangeError(`selectTiles: view.${axis} ${v} is not in [0, ${L}); normalize the camera into its cell.`);
    }
    // a column's height bounds in the camera's vertical frame: h − (cell.y·L + view.y), one rounding for any cell
    const fast = c.y >= -FAST_Y && c.y <= FAST_Y, yBase = fast ? Number(c.y) * L : 0;
    const rel = (h: number) => {
        if (fast) return h - yBase - view.y;
        const whole = Math.floor(h);
        return Number(BigInt(whole) - c.y * BigInt(L)) + (h - whole) - view.y;
    };

    const side = 2 * R + 1;
    const key = (dx: number, dz: number, k: number, i: number, j: number) => ((((dx + R) * side + (dz + R)) * 16 + k) * 256 + i) * 256 + j;
    const columns: (Column | null)[] = new Array(side * side).fill(null);
    const leaves = new Map<number, DrawnTile>(), split = new Set<number>();
    const leaf = (dx: number, dz: number, k: number, i: number, j: number) =>
        leaves.set(key(dx, dz, k, i, j), { column: columns[(dz + R) * side + dx + R] as Column, dx, dz, level: k, i, j, edges: 0 });

    // 1. selection: the cover of each ready column
    for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) {
        const column: Column = { x: c.x + BigInt(dx), z: c.z + BigInt(dz) };
        if (!resident(column, 0, 0, 0)) continue;
        columns[(dz + R) * side + dx + R] = column;
        const hb = bounds(column), ylo = rel(hb[0]), yhi = rel(hb[1]);
        const dy = ylo > 0 ? ylo : yhi < 0 ? -yhi : 0;
        const visit = (k: number, i: number, j: number): void => {
            if (k < K) {
                const T = L / (1 << k), x0 = dx * L - view.x + i * T, z0 = dz * L - view.z + j * T;
                const ex = x0 > 0 ? x0 : x0 + T < 0 ? -(x0 + T) : 0, ez = z0 > 0 ? z0 : z0 + T < 0 ? -(z0 + T) : 0;
                if (Math.sqrt(ex * ex + dy * dy + ez * ez) < ranges[k + 1]
                    && resident(column, k + 1, 2 * i, 2 * j) && resident(column, k + 1, 2 * i + 1, 2 * j)
                    && resident(column, k + 1, 2 * i, 2 * j + 1) && resident(column, k + 1, 2 * i + 1, 2 * j + 1)) {
                    split.add(key(dx, dz, k, i, j));
                    visit(k + 1, 2 * i, 2 * j); visit(k + 1, 2 * i + 1, 2 * j);
                    visit(k + 1, 2 * i, 2 * j + 1); visit(k + 1, 2 * i + 1, 2 * j + 1);
                    return;
                }
            }
            leaf(dx, dz, k, i, j);
        };
        visit(0, 0, 0);
    }

    // the node across edge e (0 west, 1 east, 2 south, 3 north) at the same level, or null outside the neighbourhood
    const across = (dx: number, dz: number, k: number, i: number, j: number, e: number): [number, number, number, number] | null => {
        const n = 1 << k;
        let ni = i + (e === 1 ? 1 : 0) - (e === 0 ? 1 : 0), nj = j + (e === 3 ? 1 : 0) - (e === 2 ? 1 : 0), ndx = dx, ndz = dz;
        if (ni < 0) { ni += n; ndx--; } else if (ni >= n) { ni -= n; ndx++; }
        if (nj < 0) { nj += n; ndz--; } else if (nj >= n) { nj -= n; ndz++; }
        return ndx < -R || ndx > R || ndz < -R || ndz > R ? null : [ndx, ndz, ni, nj];
    };
    const removeSubtree = (dx: number, dz: number, k: number, i: number, j: number): void => {
        const kk = key(dx, dz, k, i, j);
        if (split.delete(kk)) {
            removeSubtree(dx, dz, k + 1, 2 * i, 2 * j); removeSubtree(dx, dz, k + 1, 2 * i + 1, 2 * j);
            removeSubtree(dx, dz, k + 1, 2 * i, 2 * j + 1); removeSubtree(dx, dz, k + 1, 2 * i + 1, 2 * j + 1);
        } else leaves.delete(kk);
    };

    // 2. balancing: a split neighbour's two children facing a leaf are not split again
    for (let changed = true; changed;) {
        changed = false;
        for (const v of [...leaves.values()]) {
            if (leaves.get(key(v.dx, v.dz, v.level, v.i, v.j)) !== v) continue;          // collapsed away meanwhile
            for (let e = 0; e < 4; e++) {
                const nb = across(v.dx, v.dz, v.level, v.i, v.j, e);
                if (!nb || !split.has(key(nb[0], nb[1], v.level, nb[2], nb[3]))) continue;
                const [ndx, ndz, ni, nj] = nb, k = v.level + 1;
                const kids = e === 0 ? [2 * ni + 1, 2 * nj, 2 * ni + 1, 2 * nj + 1] : e === 1 ? [2 * ni, 2 * nj, 2 * ni, 2 * nj + 1]
                    : e === 2 ? [2 * ni, 2 * nj + 1, 2 * ni + 1, 2 * nj + 1] : [2 * ni, 2 * nj, 2 * ni + 1, 2 * nj];
                for (let q = 0; q < 4; q += 2) {
                    if (!split.has(key(ndx, ndz, k, kids[q], kids[q + 1]))) continue;
                    removeSubtree(ndx, ndz, k, kids[q], kids[q + 1]);
                    leaf(ndx, ndz, k, kids[q], kids[q + 1]);
                    changed = true;
                }
            }
        }
    }

    // 3. the edge rule's flags: the neighbour is drawn one level coarser
    const coveringLevel = (dx: number, dz: number, k: number, i: number, j: number) => {
        for (let q = k; q >= 0; q--) if (leaves.has(key(dx, dz, q, i >> (k - q), j >> (k - q)))) return q;
        return -1;
    };
    const out = [...leaves.entries()].sort((p, q) => p[0] - q[0]).map(e => e[1]);
    for (const v of out) {
        for (let e = 0; e < 4; e++) {
            const nb = across(v.dx, v.dz, v.level, v.i, v.j, e);
            if (!nb || v.level === 0) continue;                                  // a root has no coarser neighbour
            if (coveringLevel(nb[0], nb[1], v.level, nb[2], nb[3]) === v.level - 1) v.edges |= 1 << e;
        }
    }
    return out;
}
