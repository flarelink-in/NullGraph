// Which tiles to draw (docs/terrain-design.md §6.4, Q2): a complete cover of each ready column, chosen by distance from
// the camera; balanced, so that no edge joins levels more than one apart; and the edges where the neighbour is one level
// coarser, flagged for the vertex stage's edge rule. CPU only. S12 specified it (test/spikes/terrain/lib/lod.js) and
// found it watertight, bit for bit, with the edge rule; EH21 checks it here.
//
// Columns are taken relative to the camera's: a (2R + 1)² neighbourhood, offsets dx, dz in [−R, R].
//
// 1.3.4 (Axion's NG-36; docs/terrain-streaming-requests-design.md §6): the same tiles and flags as 1.3.3's, in less time
// (balancing walks the split nodes, not every leaf; a flag is one lookup), and a report of how far the camera may move
// and select the same. TS5 holds it to 1.3.3's, tile for tile and flag for flag.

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

/**
 * What selectTiles reports, and may be asked, when given (1.3.4). `margin`, metres (Axion's NG-36): the least distance
 * between a node's box and the range its split was decided against, over every decision the camera's position could
 * change (a node in range drawn whole, for a child not resident or for `whole`, stays so wherever the camera is).
 * Distance to a box changes no faster than the camera moves, so a camera that moves less than `margin`, in the same
 * cell, with the same tiles resident and the same answers from `whole`, selects the same tiles. Infinity when no
 * decision depends on the position.
 */
export interface SelectReport {
    margin: number;
    /**
     * Axion's NG-35: told of each node within its split range that is drawn whole, because a child is not resident or
     * because `whole` said so. TerrainDraw's arrival morph starts where such a node splits at a later selection.
     */
    readonly waiting?: (column: Column, level: number, i: number, j: number) => void;
    /** Axion's NG-35: true draws a node whole although it is within range (its children's residency then goes unasked). */
    readonly whole?: (column: Column, level: number, i: number, j: number) => boolean;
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
    bounds: (column: Column) => readonly [number, number], report?: SelectReport): DrawnTile[] {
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
    const below: number[] = [];                                       // split nodes under a root: dx, dz, k, i, j each
    let margin = Infinity;
    // the nodes drawn whole in range, named once balancing is done (a collapse may take one away)
    const waiting = report?.waiting, whole = report?.whole, held = new Set<number>();
    const leaf = (dx: number, dz: number, k: number, i: number, j: number) =>
        leaves.set(key(dx, dz, k, i, j), { column: columns[(dz + R) * side + dx + R] as Column, dx, dz, level: k, i, j, edges: 0 });

    // 1. selection: the cover of each ready column, one visit function for all of them (the column's state beside it)
    let column: Column = { x: 0n, z: 0n }, dx = 0, dz = 0, dy = 0;
    const visit = (k: number, i: number, j: number): void => {
        if (k < K) {
            const T = L / (1 << k), x0 = dx * L - view.x + i * T, z0 = dz * L - view.z + j * T;
            const ex = x0 > 0 ? x0 : x0 + T < 0 ? -(x0 + T) : 0, ez = z0 > 0 ? z0 : z0 + T < 0 ? -(z0 + T) : 0;
            const d = Math.sqrt(ex * ex + dy * dy + ez * ez), r = ranges[k + 1];
            if (d < r) {
                if (!(whole && whole(column, k, i, j)) && resident(column, k + 1, 2 * i, 2 * j) && resident(column, k + 1, 2 * i + 1, 2 * j)
                    && resident(column, k + 1, 2 * i, 2 * j + 1) && resident(column, k + 1, 2 * i + 1, 2 * j + 1)) {
                    if (r - d < margin) margin = r - d;
                    split.add(key(dx, dz, k, i, j));
                    if (k > 0) below.push(dx, dz, k, i, j);
                    visit(k + 1, 2 * i, 2 * j); visit(k + 1, 2 * i + 1, 2 * j);
                    visit(k + 1, 2 * i, 2 * j + 1); visit(k + 1, 2 * i + 1, 2 * j + 1);
                    return;
                }
                if (waiting) held.add(key(dx, dz, k, i, j));
            } else if (d - r < margin) margin = d - r;
        }
        leaf(dx, dz, k, i, j);
    };
    // the columns' bigint axes, once a row and a column rather than once a column: bigint arithmetic allocates
    const xs: bigint[] = [], zs: bigint[] = [];
    for (let o = -R; o <= R; o++) { xs.push(c.x + BigInt(o)); zs.push(c.z + BigInt(o)); }
    for (dz = -R; dz <= R; dz++) for (dx = -R; dx <= R; dx++) {
        column = { x: xs[dx + R], z: zs[dz + R] };
        if (!resident(column, 0, 0, 0)) continue;
        columns[(dz + R) * side + dx + R] = column;
        const hb = bounds(column), ylo = rel(hb[0]), yhi = rel(hb[1]);
        dy = ylo > 0 ? ylo : yhi < 0 ? -yhi : 0;
        visit(0, 0, 0);
    }

    // the node across edge e (0 west, 1 east, 2 south, 3 north) at the same level, into ndx, ndz, ni, nj; false outside
    // the neighbourhood (no array a call: this runs four times a leaf)
    let ndx = 0, ndz = 0, ni = 0, nj = 0;
    const across = (dx: number, dz: number, k: number, i: number, j: number, e: number): boolean => {
        const n = 1 << k;
        ni = i + (e === 1 ? 1 : 0) - (e === 0 ? 1 : 0); nj = j + (e === 3 ? 1 : 0) - (e === 2 ? 1 : 0); ndx = dx; ndz = dz;
        if (ni < 0) { ni += n; ndx--; } else if (ni >= n) { ni -= n; ndx++; }
        if (nj < 0) { nj += n; ndz--; } else if (nj >= n) { nj -= n; ndz++; }
        return ndx >= -R && ndx <= R && ndz >= -R && ndz <= R;
    };
    const leafAcross = (dx: number, dz: number, k: number, i: number, j: number, e: number) => across(dx, dz, k, i, j, e) && leaves.has(key(ndx, ndz, k, ni, nj));
    const removeSubtree = (dx: number, dz: number, k: number, i: number, j: number): void => {
        const kk = key(dx, dz, k, i, j);
        if (split.delete(kk)) {
            removeSubtree(dx, dz, k + 1, 2 * i, 2 * j); removeSubtree(dx, dz, k + 1, 2 * i + 1, 2 * j);
            removeSubtree(dx, dz, k + 1, 2 * i, 2 * j + 1); removeSubtree(dx, dz, k + 1, 2 * i + 1, 2 * j + 1);
        } else leaves.delete(kk);
    };

    // 2. balancing: a split node whose parent borders a leaf of the parent's level, on a side the node shares with its
    //    parent, is collapsed (1.3.3's "a split neighbour's two children facing a leaf are not split again", walked from
    //    the split nodes). Every such collapse is forced in any balanced cover, so the order of the walk does not matter:
    //    it ends at the one largest balanced cover, as 1.3.3's did.
    for (let changed = true; changed;) {
        changed = false;
        for (let s = 0; s < below.length; s += 5) {
            const dx = below[s], dz = below[s + 1], k = below[s + 2], i = below[s + 3], j = below[s + 4];
            if (!split.has(key(dx, dz, k, i, j))) continue;                 // collapsed meanwhile
            if (leafAcross(dx, dz, k - 1, i >> 1, j >> 1, i & 1) || leafAcross(dx, dz, k - 1, i >> 1, j >> 1, 2 + (j & 1))) {
                removeSubtree(dx, dz, k, i, j);
                leaf(dx, dz, k, i, j);
                // in range and its children resident, but drawn whole for the balance: waiting too (NG-35)
                if (waiting) held.add(key(dx, dz, k, i, j));
                changed = true;
            }
        }
    }

    // 3. the edge rule's flags: the neighbour is drawn one level coarser, which, leaves being disjoint, is a leaf there
    const keys = new Uint32Array(leaves.size);                        // below 2^31 at R 15; filled by a loop, not from(iterator)
    let at = 0;
    for (const k of leaves.keys()) keys[at++] = k;
    keys.sort();
    const out: DrawnTile[] = new Array(keys.length);
    for (let q = 0; q < keys.length; q++) {
        const v = leaves.get(keys[q]) as DrawnTile;
        out[q] = v;
        if (waiting && held.has(keys[q])) waiting(v.column, v.level, v.i, v.j);
        if (v.level === 0) continue;                                      // a root has no coarser neighbour
        for (let e = 0; e < 4; e++) {
            if (across(v.dx, v.dz, v.level, v.i, v.j, e) && leaves.has(key(ndx, ndz, v.level - 1, ni >> 1, nj >> 1))) v.edges |= 1 << e;
        }
    }
    if (report) report.margin = margin;
    return out;
}
