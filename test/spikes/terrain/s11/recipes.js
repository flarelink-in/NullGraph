// S11's recipes: the portfolio's valley said in the design's terms (§5.1), noise layers and stamps only, so that its
// cost and its look can be judged against the portfolio's own ground. The line is the portfolio's road (roadX, roadY,
// from the exact port) stretched to 6 km; as game data would, the corridors carry it as points.
//
//   layers    far hills (λ 512 m), valley walls (256 m), rolling ground (64 m), fine grain (4 m): 13 octaves
//   stamps    the valley (a wide corridor flattened toward the line's level), the formation (a narrow one, flat),
//             the hero's hill (a disc raised)
//   variants  'aligned': lacunarity 2, a salt per octave (the design's Q6 as written)
//             'shifted': the same, each octave's lattice offset by its own dyadic fraction (terrain.js, octaveShift)

import { roadX, roadY } from '../lib/portfolio-exact.js';

const LAYERS = [
    { kind: 'value', lattice: 512, octaves: 3, amplitude: 24, gain: 0.5, salt: 0x5110a001 },
    { kind: 'value', lattice: 256, octaves: 3, amplitude: 10, gain: 0.5, salt: 0x5110a002 },
    { kind: 'value', lattice: 64, octaves: 4, amplitude: 1.75, gain: 0.5, salt: 0x5110a003 },
    { kind: 'value', lattice: 4, octaves: 3, amplitude: 0.06, gain: 0.5, salt: 0x5110a004 },
];

export const MATERIALS = [
    { slope: [0.86, 1], slopeBlend: 0.04, height: [-1000, 64], blend: 6 },     // grass
    { slope: [0.74, 0.9], slopeBlend: 0.04, height: [-1000, 1000], blend: 0 }, // earth on the steeper slopes
    { slope: [0, 0.78], slopeBlend: 0.04, height: [-1000, 1000], blend: 0 },   // rock on the steepest
    { slope: [0.8, 1], slopeBlend: 0.04, height: [70, 1000], blend: 6 },       // the high tops
];

export const SEED = 0x7e11a5ed;
export const Z_FROM = 600, Z_TO = -6400;          // the line's points reach past the ride at both ends

function linePoints(step, dy) {
    const pts = [];
    for (let z = Z_FROM; z >= Z_TO; z -= step) pts.push({ x: roadX(z), z, y: roadY(z) + dy });
    return pts;
}

/** The stamps, anchored at column (0, 0): their positions are world metres. */
export function lineStamps() {
    const anchor = { x: 0n, z: 0n };
    return [
        { id: 1, priority: 0, anchor, shape: { kind: 'corridor', points: linePoints(32, 0), width: 124 }, falloff: 158, op: 'flatten', amount: 0 },
        { id: 2, priority: 1, anchor, shape: { kind: 'disc', x: roadX(-18) + 40, z: -18, radius: 0 }, falloff: 60, op: 'raise', amount: 8.5 },
        { id: 3, priority: 2, anchor, shape: { kind: 'corridor', points: linePoints(8, -0.02), width: 24.4 }, falloff: 7, op: 'flatten', amount: 0 },
    ];
}

/** One tile geometry (N, K at 0.5 m finest for L = 1,024) and variant as a recipe. */
export function recipe({ N, K }, { shifted = false, materials = true } = {}) {
    return {
        version: 1, cellSize: 1024, finestLevel: K, tileQuads: N, base: 30,
        layers: LAYERS.map(l => ({ ...l, shift: shifted })),
        materials: materials ? MATERIALS : [],
    };
}

/** A conservative height range for every column: base ± the layers' amplitudes, widened by the stamps' targets. */
export function bounds(r) {
    let A = 0;
    for (const l of r.layers) { let a = l.amplitude; for (let o = 0; o < l.octaves; o++) { A += a; a *= l.gain; } }
    return [Math.min(r.base - A, -3), Math.max(r.base + A, 3) + 8.5];
}

/** The ride: the formation's centre line from z = +200 to −5,800 (6 km), as a polyline to walk at constant speed. */
export function ridePath() {
    const pts = [];
    for (let z = 200; z >= -5800; z -= 2) pts.push({ x: roadX(z), z, y: roadY(z) });
    return pts;
}
