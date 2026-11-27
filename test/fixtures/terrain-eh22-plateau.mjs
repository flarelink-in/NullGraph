// EH22's contrasting fixture (docs/terrain-design.md, the extraction gate): a stepped test plateau with no route. Data
// only: a recipe, a seed and stamps, a camera to draw it from, and heights the data fixes. Plain ESM, no imports.
//
// Three nested terraces set at 8, 14 and 20 m on a rotated axis, crossing the border between columns 0 and 1, and a
// pit across the border between columns 0 and (0, 1). 256 m cells, 16 quads a tile, four levels: unlike the ride in
// every size the library takes from a recipe.

const A = { x: 0n, z: 0n }, AXIS = [0.8, 0.6];

export const PLATEAU = {
    name: 'a stepped test plateau, no route',
    recipe: {
        version: 1, cellSize: 256, finestLevel: 3, tileQuads: 16, base: 2,
        layers: [{ kind: 'value', lattice: 32, octaves: 2, amplitude: 0.4, gain: 0.5, salt: 0x91a70001 }],
        materials: [
            { slope: [0, 1], slopeBlend: 0, height: [-1000, 6], heightBlend: 0.5 },
            { slope: [0, 1], slopeBlend: 0, height: [6, 1000], heightBlend: 0.5 },
        ],
    },
    seed: 0x0b1a7e22,
    stamps: [
        { id: 1, priority: 0, anchor: A, shape: { kind: 'rect', x: 200, z: 140, half: [60, 45], axis: AXIS }, falloff: 3, op: 'set', amount: 8 },
        { id: 2, priority: 1, anchor: A, shape: { kind: 'rect', x: 205, z: 140, half: [35, 25], axis: AXIS }, falloff: 2, op: 'set', amount: 14 },
        { id: 3, priority: 2, anchor: A, shape: { kind: 'rect', x: 210, z: 140, half: [14, 10], axis: AXIS }, falloff: 1.5, op: 'set', amount: 20 },
        { id: 4, priority: 3, anchor: A, shape: { kind: 'disc', x: 120, z: 250, radius: 12 }, falloff: 4, op: 'lower', amount: 3 },
    ],
    // beside the terraces, 10 m above the ground, looking at them and down
    view: { x: 150, z: 70, above: 10, look: [0.6, -0.35, 0.72] },
    // on each terrace, clear of the next one's falloff, the ground is the terrace's height
    expect: [
        { x: 210, z: 140, h: 20, why: 'the top terrace' },
        { x: 225, z: 155, h: 14, why: 'the middle terrace' },
        { x: 240, z: 170, h: 8, why: 'the lowest terrace' },
        { x: 262, z: 149, h: 8, why: 'the lowest terrace, in column 1' },
    ],
};
