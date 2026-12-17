// CS8's city (docs/city-deck-design.md §12): the city guide's gentle ground and district recipe, its districts given
// more towers, and the decks this spike stacks on them. Shared by run.mjs (Node) and page.mjs (Chrome).

/** The guide's gentle ground: 1,024 m columns, 0.5 m at its finest, 20 ± 8 m. */
export const ground = {
    version: 1, cellSize: 1024, finestLevel: 5, tileQuads: 64, base: 20,
    layers: [{ kind: 'value', lattice: 512, octaves: 2, amplitude: 8, gain: 0.5, salt: 0x51a70021 }],
    materials: [],
};

/** The guide's recipe (docs/api/city.md, "A district at dusk"), its square blocks given towers among the mid-rises. */
export const recipe = {
    format: 2, priority: 1000,
    lattice: { columns: 2, jitter: 0.5 },
    directions: [[1, 0], [0.6, 0.8], [0.8, -0.6]],
    noises: [{ lattice: 2048, octaves: 2, gain: 0.5, salt: 0x2a61 }],
    grids: [
        { gu: 130, gv: 130, jitter: 0.15, avenue: { every: 4, width: 24 }, street: { width: 14 }, drop: 0.3, least: 20, weight: 3,
            lots: { depth: 30, width: 16, jitter: 0.4, least: 10, gap: 4, open: 0.05, corners: 'one', massing: [{ rule: 0, weight: 1 }, { rule: 1, weight: 2 }] } },
        { gu: 240, gv: 80, jitter: 0.05, avenue: { every: 3, width: 30 }, street: { width: 18 }, weight: 1,
            lots: { depth: 30, width: 20, jitter: 0.2, least: 12, gap: 4, corners: 'one', massing: [{ rule: 0, weight: 1 }] } },
    ],
    arterial: { width: 40, gap: 8, kind: 1, rank: 1 },
    falloff: 6, step: 0.25,
    massing: [
        { podium: [3, 8], tower: { share: 0.9, corner: 1.2, storeys: [20, 60], every: 10, inset: 2, setback: 1.5 }, crown: { storeys: 3, inset: 2 },
            least: 8, styles: [{ style: 0, weight: 1 }, { style: 1, weight: 1 }] },
        { podium: [3, 10], crown: { storeys: 1, inset: 3 }, least: 4, styles: [{ style: 2, weight: 1 }] },
        { podium: [1, 3], least: 3, styles: [{ style: 3, weight: 1 }] },
    ],
    density: 'noise:0',
    storey: 3.75,
    terrace: { falloff: 1, curb: 0.25 },
};

/** The guide's game: a downtown of towers on long blocks in the origin's district. */
export const choices = key => (key.i === 0n && key.j === 0n ? { built: true, grid: 1 } : undefined);

/**
 * The decks (§5's DeckLattice and DeckRule, spike numbers): planes every 3 storeys (11.25 m) from 0 m, slabs 1.5 m
 * thick, 4.5 m clear of the ground; 8 to 16 decks a stack; most avenues opened as canyons above their lowest 0–4 decks;
 * a hall in about one block in twelve, 2 to 4 levels high; lamps every 24 m, hung 2 m under the slabs, and on the top deck.
 */
export const decks = {
    datum: 0, pitch: 3, slab: 1.5, clearance: 4.5, style: 8,
    count: [8, 16],
    canyons: { share: 0.75, kept: [0, 4] },
    halls: { share: 0.08, levels: [2, 4], spacing: 18, half: 1.25, style: 9 },
    lamps: { spacing: 24, hang: 2 },
};

export const SEED = 0x2545f491;
