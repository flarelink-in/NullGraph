// S10's fixed data: the candidate recipe, its seed and stamps, the tiles each engine makes, and the portfolio tiles.
// Shared by the payload (every engine) and the runner (Node), which checks shared samples between the tile pairs.

const P31 = 1n << 31n, P40 = 1n << 40n, P62 = 1n << 62n, P63 = 1n << 63n;

/** Columns near 0, at ±(2^31 ± 1), ±2^40, ±2^62 and i64's ends: where 32- and 64-bit shortcuts break. */
export const COLUMNS = {
    A: { x: 0n, z: 0n }, B: { x: -1n, z: 0n },
    C: { x: P31 - 1n, z: -(P31 + 1n) }, D: { x: P31, z: -(P31 + 1n) },
    E: { x: P40, z: -P40 }, E1: { x: P40 + 1n, z: -P40 },
    F: { x: P62 - 1n, z: -P62 }, H: { x: P62, z: -P62 },
    G: { x: -P62, z: P62 - 1n }, M: { x: -P63, z: P63 - 1n },
};

/** Four layers, 13 octaves: a lattice above the cell size (Euclidean division), and one finer than the finest spacing. */
export const S10_RECIPE = {
    version: 1, cellSize: 1024, finestLevel: 5, tileQuads: 64, base: 0, materials: [],
    layers: [
        { kind: 'value', lattice: 4096, octaves: 2, amplitude: 90, gain: 0.5, salt: 0x51a70001 },
        { kind: 'value', lattice: 512, octaves: 3, amplitude: 22, gain: 0.5, salt: 0x51a70002 },
        { kind: 'value', lattice: 64, octaves: 4, amplitude: 3.5, gain: 0.5, salt: 0x51a70003 },
        { kind: 'value', lattice: 2, octaves: 4, amplitude: 0.15, gain: 0.5, salt: 0x51a70004 },
    ],
};
export const S10_SEED = 0x2545f491;

const image = new Float32Array(64);
for (let k = 0; k < 64; k++) image[k] = 30 + (k % 8) * 0.25 + Math.floor(k / 8) * 0.5;

/** One stamp of each shape, each across a column border the tile pairs below test; two overlap, in priority order. */
export const S10_STAMPS = [
    { id: 1, priority: 0, anchor: COLUMNS.A, shape: { kind: 'disc', x: 10, z: 240, radius: 15 }, falloff: 20, op: 'raise', amount: 12 },
    { id: 7, priority: -1, anchor: COLUMNS.A, shape: { kind: 'disc', x: 20, z: 235, radius: 8 }, falloff: 10, op: 'lower', amount: 5 },
    { id: 3, priority: 0, anchor: COLUMNS.C, shape: { kind: 'rect', x: 1020, z: 16, half: [10, 6], axis: [0.6, 0.8] }, falloff: 12, op: 'flatten', amount: 50 },
    { id: 4, priority: 2, anchor: COLUMNS.E, shape: { kind: 'corridor', width: 12, points: [{ x: 150, z: 300, y: 10 }, { x: 500, z: 360, y: 14 }, { x: 1100, z: 350, y: 22 }] }, falloff: 30, op: 'flatten', amount: 0 },
    { id: 5, priority: 1, anchor: COLUMNS.F, shape: { kind: 'image', x: 996, z: 996, spacing: 2, cols: 8, rows: 8, heights: image }, falloff: 0, op: 'set', amount: 0 },
    { id: 6, priority: 0, anchor: COLUMNS.H, shape: { kind: 'disc', x: 4, z: 1010, radius: 6 }, falloff: 10, op: 'set', amount: 200 },
];

const T = (c, level, i, j) => ({ name: `${c}/${level}/${i},${j}`, columnName: c, column: COLUMNS[c], level, i, j });

/** 26 tiles, every level; the pairs below share samples. */
export const S10_TILES = [
    T('A', 0, 0, 0), T('B', 0, 0, 0), T('M', 0, 0, 0), T('G', 1, 1, 0), T('C', 1, 1, 1), T('D', 1, 0, 1),
    T('E', 2, 3, 0), T('A', 2, 0, 2), T('H', 2, 0, 3), T('F', 3, 7, 7), T('A', 3, 2, 2), T('A', 3, 3, 2),
    T('E', 4, 3, 5), T('E', 5, 6, 10), T('E', 4, 15, 5), T('E1', 4, 0, 5), T('A', 5, 0, 7), T('B', 5, 31, 7),
    T('C', 5, 31, 0), T('D', 5, 0, 0), T('F', 5, 31, 31), T('H', 5, 0, 31), T('M', 5, 16, 16), T('G', 5, 0, 0),
    T('A', 4, 0, 3), T('C', 3, 7, 0),
];

/** Tile pairs (indices into S10_TILES) whose shared samples, halo included, must be bit-identical (I3). */
export const S10_PAIRS = [
    [1, 0, 'level 0, across columns B and A'],
    [10, 11, 'level 3, neighbours in one column'],
    [17, 16, 'level 5, across columns B and A (a stamp on the border)'],
    [18, 19, 'level 5, across x = 2^31 (a stamp on the border)'],
    [20, 21, 'level 5, across x = 2^62 (two stamps on the border)'],
    [14, 15, 'level 4, across 2^40 and 2^40 + 1 (a corridor across)'],
    [12, 13, 'level 4 over its child at level 5'],
    [24, 16, 'level 4 over its child at level 5, A'],
    [25, 18, 'level 3 over a grandchild at level 5, C'],
];

/** Tiles of the portfolio's ground in its own frame: one 1,024 m cell, x from −512, z from −1,024, around the line. */
export const PORTFOLIO_FRAME = { x0: -512, z0: -1024, size: 1024, quads: 64 };
export const PORTFOLIO_TILES = [[0, 0, 0], [1, 0, 1], [1, 1, 1], [2, 1, 2], [2, 2, 3], [3, 3, 3], [3, 4, 6], [4, 7, 9],
    [4, 8, 3], [5, 15, 0], [5, 16, 8], [5, 15, 20], [5, 16, 31], [5, 10, 12], [5, 20, 25], [5, 16, 30]];

/** Lattice points for the hash's reference vectors: zero, the 32-, 64- and 128-bit edges, both signs. */
export const LATTICE_POINTS = [
    [0n, 0n], [1n, 0n], [0n, 1n], [-1n, -1n], [P31, -(P31 + 1n)], [(1n << 32n), -(1n << 32n)], [(1n << 64n) + 7n, -(1n << 64n) - 1n],
    [P63 * 16384n, -(P63 * 16384n)], [(1n << 100n) + 12345n, -(1n << 100n)], [(1n << 126n), -(1n << 127n)],
];
