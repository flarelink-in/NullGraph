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
        const sh = st.shape, f = st.falloff;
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
