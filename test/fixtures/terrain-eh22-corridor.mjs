// EH22's source fixture (docs/terrain-design.md, the extraction gate): a corridor-stamped landscape. Data only: a
// recipe, a seed and stamps, a camera to draw it from, and heights the data fixes. Plain ESM, no imports.
//
// A winding route flattened to its own level across the border between columns 0 and 1, its verge painted, and a
// hill beside it. 1,024 m cells, 64 quads a tile, six levels: the ride's geometry.

const A = { x: 0n, z: 0n };
const ROUTE = [{ x: 600, z: 200, y: 22 }, { x: 900, z: 380, y: 26 }, { x: 1150, z: 420, y: 30 }, { x: 1400, z: 600, y: 28 }];

export const CORRIDOR = {
    name: 'a corridor-stamped landscape',
    recipe: {
        version: 1, cellSize: 1024, finestLevel: 5, tileQuads: 64, base: 20,
        layers: [
            { kind: 'value', lattice: 1024, octaves: 3, amplitude: 30, gain: 0.5, salt: 0x22c00001 },
            { kind: 'value', lattice: 64, octaves: 3, amplitude: 2, gain: 0.5, salt: 0x22c00002 },
        ],
        materials: [
            { slope: [0.9, 1], slopeBlend: 0.05, height: [-1000, 1000], heightBlend: 0 },
            { slope: [0, 0.92], slopeBlend: 0.05, height: [-1000, 1000], heightBlend: 0 },
        ],
    },
    seed: 0x5eed0022,
    stamps: [
        { id: 1, priority: 0, anchor: A, shape: { kind: 'corridor', width: 10, points: ROUTE }, falloff: 25, op: 'flatten', amount: 0 },
        { id: 2, priority: 1, anchor: A, shape: { kind: 'corridor', width: 16, points: ROUTE }, falloff: 4, op: 'paint', amount: 1 },
        { id: 3, priority: 0, anchor: A, shape: { kind: 'disc', x: 820, z: 520, radius: 20 }, falloff: 60, op: 'raise', amount: 18 },
    ],
    // on the route, 3 m up, looking along it and a little down (world metres; the height is the ground's plus `above`)
    view: { x: 880, z: 368, above: 3, look: [0.857, -0.25, 0.514] },
    // on the route's centreline the ground is the route's own level, interpolated along its segment
    expect: [
        { x: 900, z: 380, h: 26, why: 'the route\'s second point' },
        { x: 750, z: 290, h: 24, why: 'halfway along its first segment' },
        { x: 1275, z: 510, h: 29, why: 'halfway along its last segment, in column 1' },
    ],
};
