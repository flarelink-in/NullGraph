// null-graph/terrain's test fixtures (docs/terrain-design.md §9): S10's recipe and columns, with materials and a paint
// stamp; the 26 tiles of EH1 and EH2, the point heights and column bounds beside them, and the bytes each is hashed
// as. Plain ESM with no host imports, so EH2 can run it in a SpiderMonkey shell or Bun.

// ---------------------------------------------------------------------------------------------------------------
export const P31 = 1n << 31n, P40 = 1n << 40n, P62 = 1n << 62n, P63 = 1n << 63n;
export const C = {
    A: { x: 0n, z: 0n }, B: { x: -1n, z: 0n }, C: { x: P31 - 1n, z: -(P31 + 1n) }, D: { x: P31, z: -(P31 + 1n) },
    E: { x: P40, z: -P40 }, E1: { x: P40 + 1n, z: -P40 }, F: { x: P62 - 1n, z: -P62 }, H: { x: P62, z: -P62 },
    G: { x: -P62, z: P62 - 1n }, M: { x: -P63, z: P63 - 1n },
};
export const RECIPE = {
    version: 1, cellSize: 1024, finestLevel: 5, tileQuads: 64, base: 0,
    layers: [
        { kind: 'value', lattice: 4096, octaves: 2, amplitude: 90, gain: 0.5, salt: 0x51a70001 },
        { kind: 'value', lattice: 512, octaves: 3, amplitude: 22, gain: 0.5, salt: 0x51a70002 },
        { kind: 'value', lattice: 64, octaves: 4, amplitude: 3.5, gain: 0.5, salt: 0x51a70003 },
        { kind: 'value', lattice: 2, octaves: 4, amplitude: 0.15, gain: 0.5, salt: 0x51a70004 },
    ],
    materials: [
        { slope: [0.9, 1], slopeBlend: 0.05, height: [-1000, 60], heightBlend: 8 },
        { slope: [0, 0.92], slopeBlend: 0.05, height: [-1000, 1000], heightBlend: 0 },
        { slope: [0, 1], slopeBlend: 0, height: [55, 1000], heightBlend: 10 },
    ],
};
export const SEED = 0x2545f491;
const image = new Float32Array(64);
for (let k = 0; k < 64; k++) image[k] = 30 + (k % 8) * 0.25 + Math.floor(k / 8) * 0.5;
export const STAMPS = [
    { id: 1, priority: 0, anchor: C.A, shape: { kind: 'disc', x: 10, z: 240, radius: 15 }, falloff: 20, op: 'raise', amount: 12 },
    { id: 7, priority: -1, anchor: C.A, shape: { kind: 'disc', x: 20, z: 235, radius: 8 }, falloff: 10, op: 'lower', amount: 5 },
    { id: 8, priority: 5, anchor: C.A, shape: { kind: 'disc', x: 4, z: 230, radius: 10 }, falloff: 10, op: 'paint', amount: 3 },
    { id: 3, priority: 0, anchor: C.C, shape: { kind: 'rect', x: 1020, z: 16, half: [10, 6], axis: [0.6, 0.8] }, falloff: 12, op: 'flatten', amount: 50 },
    { id: 4, priority: 2, anchor: C.E, shape: { kind: 'corridor', width: 12, points: [{ x: 150, z: 300, y: 10 }, { x: 500, z: 360, y: 14 }, { x: 1100, z: 350, y: 22 }] }, falloff: 30, op: 'flatten', amount: 0 },
    { id: 5, priority: 1, anchor: C.F, shape: { kind: 'image', x: 996, z: 996, spacing: 2, cols: 8, rows: 8, heights: image }, falloff: 6, op: 'set', amount: 0 },
    { id: 6, priority: 0, anchor: C.H, shape: { kind: 'disc', x: 4, z: 1010, radius: 6 }, falloff: 10, op: 'set', amount: 200 },
];
/** A complete source over the list: every stamp whose reach meets the column square grown by L/N (§6.5). */
export function source(recipe, list) {
    const L = recipe.cellSize, halo = L / recipe.tileQuads;
    return column => list.filter(st => {
        const dx = column.x - st.anchor.x, dz = column.z - st.anchor.z;
        if (dx < -64n || dx > 64n || dz < -64n || dz > 64n) return false;
        const sh = st.shape, f = st.maxFalloff ?? st.falloff;          // NG-48: a grade limit reaches to maxFalloff
        let e;
        if (sh.kind === 'disc') e = [sh.x - sh.radius - f, sh.x + sh.radius + f, sh.z - sh.radius - f, sh.z + sh.radius + f];
        else if (sh.kind === 'rect') { const r = Math.sqrt(sh.half[0] ** 2 + sh.half[1] ** 2) + f; e = [sh.x - r, sh.x + r, sh.z - r, sh.z + r]; }
        else if (sh.kind === 'corridor') { const xs = sh.points.map(p => p.x), zs = sh.points.map(p => p.z), r = sh.width / 2 + f; e = [Math.min(...xs) - r, Math.max(...xs) + r, Math.min(...zs) - r, Math.max(...zs) + r]; }
        else e = [sh.x - f, sh.x + (sh.cols - 1) * sh.spacing + f, sh.z - f, sh.z + (sh.rows - 1) * sh.spacing + f];
        const x0 = Number(dx) * L - halo, x1 = Number(dx) * L + L + halo, z0 = Number(dz) * L - halo, z1 = Number(dz) * L + L + halo;
        return e[1] >= x0 && e[0] <= x1 && e[3] >= z0 && e[2] <= z1;
    });
}
export const SRC = source(RECIPE, STAMPS);
const key = (c, level, i, j) => ({ name: `${c}/${level}/${i},${j}`, column: C[c], level, i, j });
export const TILES = [
    key('A', 0, 0, 0), key('B', 0, 0, 0), key('M', 0, 0, 0), key('G', 1, 1, 0), key('C', 1, 1, 1), key('D', 1, 0, 1),
    key('E', 2, 3, 0), key('A', 2, 0, 2), key('H', 2, 0, 3), key('F', 3, 7, 7), key('A', 3, 2, 2), key('A', 3, 3, 2),
    key('E', 4, 3, 5), key('E', 5, 6, 10), key('E', 4, 15, 5), key('E1', 4, 0, 5), key('A', 5, 0, 7), key('B', 5, 31, 7),
    key('C', 5, 31, 0), key('D', 5, 0, 0), key('F', 5, 31, 31), key('H', 5, 0, 31), key('M', 5, 16, 16), key('G', 5, 0, 0),
    key('A', 4, 0, 3), key('C', 3, 7, 0),
];


// ---------------------------------------------------------------------------------------------------------------
// Item 26 (docs/terrain-corridor-design.md §10, SC8): smooth corridors (NG-47) and grade limits (NG-48), with goldens of
// their own beside format 1's, which they leave as they were (P10). Coordinates are literals, so every engine starts from
// the same bits. In column A: a hairpin tighter than its reach (r + f = 26 m about a 14 m arc, its arms 28 m apart),
// a loop (its last point its first), an open corridor with a 4 m first segment, a peak and a grade limit, a disc
// flattened far above the ground with a grade limit, a smooth paint and a smooth raise, and a zigzag turning 163° at each
// joint, its legs within each other's reach, where the fallback N moves the ground (by up to 4.4 cm); across columns E and
// E1, at 2^40 m, a smooth corridor over the column border.
// ---------------------------------------------------------------------------------------------------------------
const pts = list => list.map(([x, z, y]) => ({ x, z, y }));
export const HAIRPIN = pts([[100, 600, 20], [250, 600, 26], [400, 600, 32], [407, 601.876, 32.3], [412.124, 607, 32.6], [414, 614, 32.9],
    [412.124, 621, 33.2], [407, 626.124, 33.5], [400, 628, 33.8], [250, 628, 39.8], [100, 628, 45.8]]);
export const LOOP = pts([[920, 750, 30], [884.853, 834.853, 33], [800, 870, 36], [715.147, 834.853, 33], [680, 750, 30],
    [715.147, 665.147, 27], [800, 630, 24], [884.853, 665.147, 27], [920, 750, 30]]);
export const OPEN = pts([[556, 120, 11.5], [560, 120, 12], [680, 160, 48], [684, 166, 47], [760, 260, 18]]);
export const ZIGZAG = pts([[400, 700, 20], [440, 706, 22], [400, 712, 24], [440, 718, 26], [400, 724, 28]]);
export const BORDER = pts([[900, 500, 40], [1150, 520, 44], [1300, 600, 41]]);
export const SMOOTH_STAMPS = [
    { id: 31, priority: 0, anchor: C.A, shape: { kind: 'corridor', points: HAIRPIN, width: 12, smooth: true }, falloff: 20, op: 'flatten', amount: 0 },
    { id: 32, priority: 0, anchor: C.A, shape: { kind: 'corridor', points: LOOP, width: 14, smooth: true }, falloff: 16, op: 'flatten', amount: 0 },
    { id: 33, priority: 1, anchor: C.A, shape: { kind: 'corridor', points: OPEN, width: 10, smooth: true }, falloff: 14, op: 'flatten', amount: 0, maxGrade: 0.5, maxFalloff: 40 },
    { id: 34, priority: 2, anchor: C.A, shape: { kind: 'disc', x: 300, z: 300, radius: 30 }, falloff: 10, op: 'flatten', amount: 80, maxGrade: 0.4, maxFalloff: 70 },
    { id: 35, priority: 3, anchor: C.A, shape: { kind: 'corridor', points: LOOP, width: 6, smooth: true }, falloff: 6, op: 'paint', amount: 2 },
    { id: 36, priority: 3, anchor: C.A, shape: { kind: 'corridor', points: HAIRPIN, width: 4, smooth: true }, falloff: 10, op: 'raise', amount: 1.5 },
    { id: 38, priority: 0, anchor: C.A, shape: { kind: 'corridor', points: ZIGZAG, width: 12, smooth: true }, falloff: 20, op: 'flatten', amount: 0 },
    { id: 37, priority: 0, anchor: C.E, shape: { kind: 'corridor', points: BORDER, width: 10, smooth: true }, falloff: 12, op: 'flatten', amount: 0 },
];
export const SMOOTH_SRC = source(RECIPE, SMOOTH_STAMPS);
export const SMOOTH_TILES = [
    key('A', 0, 0, 0), key('A', 2, 0, 2), key('A', 2, 1, 2), key('A', 2, 2, 0), key('A', 2, 3, 2), key('A', 2, 1, 1), key('A', 3, 3, 4),
    key('A', 3, 5, 1), key('A', 4, 6, 9), key('A', 5, 12, 18), key('A', 5, 28, 23), key('A', 4, 6, 11), key('E', 2, 3, 1), key('E1', 2, 0, 1),
];

// ---------------------------------------------------------------------------------------------------------------
// What EH1 and EH2 hash. Little-endian through DataView, never a typed array's native byte order (§6.1).
// ---------------------------------------------------------------------------------------------------------------
/** A tile's bytes: its (N + 3)² f32 heights, then its weights. */
export function tileBytes(tile) {
    const h = tile.heights, out = new Uint8Array(h.length * 4 + tile.weights.length), dv = new DataView(out.buffer);
    for (let k = 0; k < h.length; k++) dv.setFloat32(k * 4, h[k], true);
    out.set(tile.weights, h.length * 4);
    return out;
}

/** f64 values as bytes. */
export function f64Bytes(values) {
    const out = new Uint8Array(values.length * 8), dv = new DataView(out.buffer);
    for (let k = 0; k < values.length; k++) dv.setFloat64(k * 8, values[k], true);
    return out;
}

/** The sample indices, of a tile's N + 3 a side, that POINTS evaluates: both halo rings, both borders, the middle. */
export const POINT_INDICES = [0, 1, 9, 17, 25, 33, 41, 49, 57, 65, 66];

/**
 * f64 heights from the point function at an 11 × 11 subset of every EH1 tile's samples (3,146 values). f32 storage
 * rounds away an f64 difference of k ulps except with a probability of about k·2^−29 (S10, W3), so an engine-dependent
 * operation shows here long before it shows in a tile.
 */
export function pointValues(T) {
    const out = [], N = RECIPE.tileQuads;
    for (const k of TILES) {
        const side = RECIPE.cellSize / (1 << k.level), s = side / N;
        for (const b of POINT_INDICES) for (const a of POINT_INDICES) {
            out.push(T.sampleHeight(RECIPE, SEED, SRC, k.column, k.i * side + (a - 1) * s, k.j * side + (b - 1) * s));
        }
    }
    return out;
}

/**
 * The smooth fixtures' answers as bytes (SC8): every SMOOTH_TILES tile, the f64 point heights at its POINT_INDICES
 * subset, sampleGradient at a 5 × 5 subset, and the column bounds of A, E and E1 and their neighbours.
 */
export function smoothValues(T) {
    const parts = [], N = RECIPE.tileQuads, sub = [1, 17, 33, 49, 65];
    for (const k of SMOOTH_TILES) parts.push(tileBytes(T.makeTile(RECIPE, SEED, SMOOTH_SRC, k)));
    const v = [];
    for (const k of SMOOTH_TILES) {
        const side = RECIPE.cellSize / (1 << k.level), s = side / N;
        for (const b of POINT_INDICES) for (const a of POINT_INDICES) v.push(T.sampleHeight(RECIPE, SEED, SMOOTH_SRC, k.column, k.i * side + (a - 1) * s, k.j * side + (b - 1) * s));
        for (const b of sub) for (const a of sub) v.push(...T.sampleGradient(RECIPE, SEED, SMOOTH_SRC, k.column, k.i * side + (a - 1) * s, k.j * side + (b - 1) * s));
    }
    for (const c of [C.A, C.E, C.E1, { x: 1n, z: 0n }, { x: 0n, z: 1n }, { x: C.E.x, z: C.E.z + 1n }]) v.push(...T.columnBounds(RECIPE, SMOOTH_SRC, c));
    parts.push(f64Bytes(v));
    const out = new Uint8Array(parts.reduce((n, b) => n + b.length, 0));
    let at = 0;
    for (const b of parts) { out.set(b, at); at += b.length; }
    return out;
}

/** [ymin, ymax] of every fixture column, in C's order (20 values). */
export function boundValues(T) {
    const out = [];
    for (const name of Object.keys(C)) { const [lo, hi] = T.columnBounds(RECIPE, SRC, C[name]); out.push(lo, hi); }
    return out;
}

/**
 * The surface query's answers (E2) at a fixed set of queries over a corner of column A, near its stamps: each one's hit,
 * point, normal, distance, material and recovery, as f64 values (2,000). EH1 holds their golden; EH2 compares them in
 * every engine, since a walker's place after many ticks is made of these answers.
 */
export function surfaceValues(T) {
    const L = RECIPE.cellSize, S = new T.TerrainSurface(RECIPE, SEED, SRC, { cachedTiles: 32, maxNewTiles: Infinity }), out = T.surfaceHit(), v = [];
    let seed = 0x5a5a;
    const U = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    const point = (X, Y, Z) => { const cy = Math.floor(Y / L); return { cell: { x: 0n, y: BigInt(cy), z: 0n }, x: X, y: Y - cy * L, z: Z }; };
    const push = h => v.push(h.hit ? 1 : 0, h.x, h.y, h.z, h.nx, h.ny, h.nz, h.distance, h.material, h.recovery ? 1 : 0);
    const ground = (X, Z) => S.support(point(X, 500, Z), 1000, 1000, out).y;      // cell y 0: absolute
    for (let n = 0; n < 40; n++) {
        const X = 3 + U() * 58, Z = 203 + U() * 58, h = ground(X, Z), r = [0.3, 1, 2][n % 3];
        push(out);                                                                // the support above
        S.ray(point(X, h + 2 + U() * 10, Z), 0.6, -0.8, 0, 16, out); push(out);
        let dx = U() - 0.5, dz = U() - 0.5; const l = Math.sqrt(dx * dx + 1 + dz * dz); dx /= l; dz /= l;
        S.ray(point(X, h + 1 + U() * 5, Z), dx, -1 / l, dz, 12, out); push(out);
        S.contact(point(X, h + (U() * 2 - 0.5) * r, Z), r, out); push(out);
        const a = point(X, h + r + U(), Z);
        S.sweep(a, point(X + (U() - 0.5) * 4, h + r + U() - 1, Z + (U() - 0.5) * 4), Math.min(r, 1), out); push(out);
    }
    return v;
}
