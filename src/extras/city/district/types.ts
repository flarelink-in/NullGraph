// The district layout's data (docs/city-district-design.md §5 and its schema gates, §6.9 and §6.10). G1 (format 1):
// districts on a lattice of whole columns, their borders and arterials, each district's grid, its streets and blocks.
// G2 (format 2): lots around each block, corners, buildings as boxes, terraces. Positions are metres in a column's
// frame, as null-graph/city's other records. Y1 (format 3, docs/city-deck-design.md §6.11): decks on one lattice of
// planes, a stack a district, street slabs between whole blocks, canyons and bridges, each lot's base through the decks.
// Y2: halls cut through a block's bases, with a floor, a ceiling and pillars; the roof closing the top deck.

import type { Column } from '../../terrain/types';
import type { Band, LayoutNoise, Road } from '../types';

/** A district's key: its lattice square. Its site lies in columns [i·Q, (i + 1)·Q) × [j·Q, (j + 1)·Q). */
export interface DistrictKey { readonly i: bigint; readonly j: bigint }

/** One street grid a district may take: its avenues along u, its streets along v. */
export interface GridRule {
    /** Metres between the lines of constant u (the avenues' and their streets' lines). */
    readonly gu: number;
    /** Metres between the lines of constant v. */
    readonly gv: number;
    /** [0, 1): each line's jitter, as a share of its spacing. */
    readonly jitter: number;
    /** Every `every`-th line of constant u is an avenue, of `width`; the rest are streets. */
    readonly avenue: { readonly every: number; readonly width: number; readonly kind?: number; readonly rank?: number };
    /** A street's width, metres. Kind and rank (u8s) are the roads' (§6.3): avenues 2 and 2, streets 3 and 3 by default. */
    readonly street: { readonly width: number; readonly kind?: number; readonly rank?: number };
    /** [0, 1): the share of the narrow streets' segments dropped, merging the blocks either side into superblocks (0). */
    readonly drop?: number;
    /** Metres: a street clipped shorter than this is no street (0). */
    readonly least?: number;
    /** ≥ 0: its share among the grids, chosen by the `character` field. */
    readonly weight: number;
    /** G2 (format 2): its blocks' lots and buildings. Absent, its blocks hold none, as G1's. */
    readonly lots?: LotRule;
    /** Y1 (format 3): its districts' decks. Absent, they stand on the ground, as G2's. */
    readonly decks?: DeckRule;
}

/** Y1. The recipe's decks: one lattice of planes for every district (K19), y₀ + k·H with H = pitch·storey. */
export interface DeckLattice {
    /** y₀, metres: a multiple of 2^−6 within ±2^17. */
    readonly datum: number;
    /** Storeys from deck to deck: a whole number from 1 to 400. */
    readonly pitch: number;
    /** A slab's thickness t, metres: a multiple of 2^−6, 0 < t < pitch·storey. */
    readonly slab: number;
    /** Metres a slab's underside keeps above the ground under it: a multiple of 2^−6, > 0. */
    readonly clearance: number;
    /** The slabs' style, a u8, for the facade. */
    readonly style: number;
}

/** Y1. A grid's decks (§6.2, §6.3). */
export interface DeckRule {
    /** Decks in a stack, whole numbers 1 ≤ lo ≤ hi ≤ 400, chosen by the depth field at the district's site. */
    readonly count: readonly [number, number];
    /**
     * Q5: avenues open as canyons. Each avenue is one when its hash falls below `share` (1); it keeps its lowest `kept`
     * decks (whole numbers 0 ≤ lo ≤ hi ≤ 400, by hash; 0: open from the ground) and is open above them, its cross
     * streets bridging it at decked crossings.
     */
    readonly canyons?: { readonly share?: number; readonly kept: readonly [number, number] };
    /** Y2 (Q7): halls, each in one block, its bases cut between a floor and a ceiling with pillars between. */
    readonly halls?: HallRule;
}

/** Y2. A grid's halls (docs/city-deck-design.md §6.6). */
export interface HallRule {
    /** The share of whole blocks with lots that hold a hall, by hash: in [0, 1]. */
    readonly share: number;
    /** Decks from its floor to its ceiling, the ground counted as the deck under the stack: whole numbers 1 ≤ lo ≤ hi ≤ the count's hi. */
    readonly levels: readonly [number, number];
    /** Its pillars on a square grid about the block's middle: their spacing and half-width, metres (2·half < spacing), and style, a u8. */
    readonly pillars: { readonly spacing: number; readonly half: number; readonly style: number };
}

/** G2. A grid's lots (§6.10, Q15): each block's corners first, then even runs along each side, keyed by the block. */
export interface LotRule {
    /** Metres a lot reaches back from its street: at most half the block's shorter side. */
    readonly depth: number;
    /** Metres of frontage a lot aims for; each run is divided evenly. */
    readonly width: number;
    /** [0, 1): each run's width varies by this share. */
    readonly jitter: number;
    /** Metres: a run shorter than this holds no lots. */
    readonly least: number;
    /** Metres between buildings: a footprint is its lot inset by half of it on every side. */
    readonly gap: number;
    /** [0, 1): the share of whole blocks left open, as plazas (0). */
    readonly open?: number;
    /** A block's corners: one lot each, facing the street of lower rank (Q6), or none. */
    readonly corners: 'one' | 'skip';
    /** The massing rules its lots take, by weight (Q16): indices into the recipe's `massing`. */
    readonly massing: readonly { readonly rule: number; readonly weight: number }[];
}

/** G2. A building as boxes (§6.10): a podium filling its footprint, a tower in sections that step in, a crown. */
export interface MassingRule {
    /** The podium's storeys, lo to hi by density: integers, 0 ≤ lo ≤ hi ≤ 400. */
    readonly podium: readonly [number, number];
    readonly tower?: {
        /** [0, 1]: the chance of a tower at density 1. */
        readonly share: number;
        /** ≥ 0: the chance's factor on a corner lot (1). */
        readonly corner?: number;
        /** Its storeys, lo to hi by density: integers, 0 ≤ lo ≤ hi ≤ 400. */
        readonly storeys: readonly [number, number];
        /** Storeys a section: an integer from 1 to 400. */
        readonly every: number;
        /** Metres from the footprint to the first section, ≥ 0. */
        readonly inset: number;
        /** Metres each later section steps in more, ≥ 0. */
        readonly setback: number;
    };
    /** Atop the last part built: its storeys (an integer from 1 to 400), inset metres more than that part. */
    readonly crown?: { readonly storeys: number; readonly inset: number };
    /**
     * Metres > 0: a part whose shorter side would be narrower is not built. A narrow podium ends the building; a narrow
     * section ends the tower, and the crown goes on the last part built.
     */
    readonly least: number;
    /** The game's styles (u8s) by weight: one a building. */
    readonly styles: readonly { readonly style: number; readonly weight: number }[];
}

export interface DistrictRecipe {
    /** DISTRICT_FORMAT, 3; 1 is G1's (1.3.6) and 2 G2's (1.3.9), each read as it was, with none of the later fields. */
    readonly format: number;
    /** An i32: the beds take this priority; the game's stamps lie below. */
    readonly priority: number;
    /** Fields noise:0, noise:1, … in [0, 1), as the road layout's. */
    readonly noises?: readonly LayoutNoise[];
    readonly lattice: {
        /** Q: a district square's side, in whole columns, 1–4. */
        readonly columns: number;
        /** [0, 1]: how far a site may stray from its square's middle, as a share of the square. */
        readonly jitter: number;
        /** [0, 1]: the share of sites that hold a built district (1). */
        readonly keep?: number;
        /** Bands read at the site: a district is built only where they hold. */
        readonly where?: readonly Band[];
    };
    /** Unit vectors (x, z): a district's u axis is one of them. 1–16, each unit within 2^−20. */
    readonly directions: readonly (readonly [number, number])[];
    /** The field choosing a district's direction, read at its site; absent, a hash. */
    readonly direction?: string;
    /** 1–16 grids. */
    readonly grids: readonly GridRule[];
    /** The field choosing a district's grid, by the grids' weights; absent, a hash. */
    readonly character?: string;
    /** The roads along district borders. `gap` is kept between them and any block. */
    readonly arterial: { readonly width: number; readonly gap: number; readonly kind: number; readonly rank: number };
    /** The beds' falloff, metres. */
    readonly falloff: number;
    /** A power of two from 2^−6 to 8 m: crossings and beds stand on its multiples. */
    readonly step: number;
    /** G2: the buildings' rules (1–64), named by each grid's `lots`. */
    readonly massing?: readonly MassingRule[];
    /** G2: the field that raises buildings, read at each lot's middle and held to [0, 1); absent, 1. */
    readonly density?: string;
    /** G2: metres a storey, a multiple of 2^−6 from 2^−6 to 64: floors and terraces stand on its multiples. */
    readonly storey?: number;
    /**
     * G2: each terrace's falloff into its streets (metres ≥ 0, at most the narrowest half-street and the arterial's
     * half-width plus its gap), and its curb: metres added to its crossings' heights, between which the terrace is held
     * (a multiple of 2^−6 from 0 to 64).
     */
    readonly terrace?: { readonly falloff: number; readonly curb: number };
    /** Y1: the decks' lattice; required when a grid has decks. */
    readonly decks?: DeckLattice;
    /** Y1: the field choosing a stack's count, read at each decked district's site and held to [0, 1); required with decks. */
    readonly depth?: string;
    /** Y2 (Q8): each stack's top deck closed over the whole blocks it clears; their bases end under it, and no massing stands. */
    readonly roof?: boolean;
    readonly caps?: Partial<DistrictCaps>;
}

/** Defaults: districts 64 a column; streets and blocks 8,192 a district; lots 1,024 a block; boxes 65,536 a column, slabs counted with them. */
export interface DistrictCaps { districts: number; streets: number; blocks: number; lots: number; boxes: number }

/** The game's choice for one lattice site (Q13): any of the three; the rest as the recipe says. */
export interface DistrictChoice {
    readonly built?: boolean;
    /** An index into `directions`. */
    readonly direction?: number;
    /** An index into `grids`. */
    readonly grid?: number;
}
export type DistrictChoices = (key: DistrictKey) => DistrictChoice | undefined;

/** A district, made once a worker. Positions in its anchor column's frame, (i·Q, j·Q). */
export interface District {
    readonly key: DistrictKey;
    readonly anchor: Column;
    readonly built: boolean;
    /** Its site. */
    readonly x: number;
    readonly z: number;
    /** Its u axis; v is (−d_z, d_x). */
    readonly axis: readonly [number, number];
    /** An index into the recipe's grids; −1 when open. */
    readonly grid: number;
    /** Its neighbours in angular order, and its cell's vertices: vertex k between neighbours k and k + 1. */
    readonly neighbours: readonly DistrictKey[];
    readonly vertices: Float64Array;
}

/** A street's key (Q7): its district, its line's axis (0: a line of constant u; 1: of constant v), the line, and the
 *  segment along it between two crossings. */
export interface StreetKey { readonly district: DistrictKey; readonly axis: 0 | 1; readonly line: number; readonly segment: number }

/** An arterial piece's key: its two districts, lesser first, and the piece's place along their border. */
export interface ArterialKey { readonly a: DistrictKey; readonly b: DistrictKey; readonly piece: number }

/** A street or an arterial piece: a straight bed in its owner column's frame. */
export interface Street {
    readonly key: StreetKey;
    readonly avenue: boolean;
    /** x, y, z of its two ends. */
    readonly points: Float64Array;
    readonly width: number;
}
export interface Arterial {
    readonly key: ArterialKey;
    /** x, y, z, 2 to 9 points. */
    readonly points: Float64Array;
    readonly width: number;
}

/** A block: a rectangle in its district's frame, its middle in its owner column's frame. */
export interface Block {
    /** Its district, and the grid cell of its first row: lines n and n + 1 of constant u, l to l + rows of constant v. */
    readonly key: { readonly district: DistrictKey; readonly n: number; readonly l: number };
    /** Cells merged along v by dropped streets: 1 or more. */
    readonly rows: number;
    /** All four corners inside the district (shrunk by its arterials), or one to three (G2 keeps its lots one by one). */
    readonly whole: boolean;
    readonly x: number;
    readonly z: number;
    /** Its district's u axis. */
    readonly axis: readonly [number, number];
    /** Half its extent along u, and along v. */
    readonly half: readonly [number, number];
    /** G2: a whole block's terrace, metres, when its grid has lots: its lots stand on it. */
    readonly y?: number;
    /** G2: a whole block left open, a plaza with no lots. */
    readonly open?: boolean;
}

/**
 * G2. A lot's key: its block's, its place on the block, and its index along its side's run (0 at a corner). Sides 0–3
 * are the runs along the block's edges at u₀, u₁, v₀ and v₁; 4–7 the corners (u₀, v₀), (u₁, v₀), (u₀, v₁), (u₁, v₁).
 */
export interface DistrictLotKey { readonly district: DistrictKey; readonly n: number; readonly l: number; readonly side: number; readonly s: number }

/** G2. A lot: a rectangle in its district's frame, facing one street (K17). */
export interface DistrictLot {
    readonly key: DistrictLotKey;
    /** Its middle, in its owner column's frame. */
    readonly x: number;
    readonly z: number;
    /** The terrace it stands on: its block's when the block is whole, else its own. */
    readonly y: number;
    readonly axis: readonly [number, number];
    /** Half its extent along u, and along v. */
    readonly half: readonly [number, number];
    /** Its block is whole, so it stands on the block's terrace; else its own terrace is stamped. */
    readonly whole: boolean;
    /** The block edge it fronts: 0 toward −u, 1 +u, 2 −v, 3 +v. */
    readonly faces: 0 | 1 | 2 | 3;
    /** The street it fronts. */
    readonly street: StreetKey;
    /** The middle of its front, on its street's edge, in its owner's frame. */
    readonly gate: readonly [number, number];
    /** Its massing rule: an index into the recipe's `massing`. */
    readonly rule: number;
    /** Its building's style (from the rule's styles) and a u32 for the game's variation. */
    readonly style: number;
    readonly seed: number;
}

export interface BoxKey extends DistrictLotKey {
    /** 0 the podium, then the tower's sections from 1, the crown last; Y1: 128 the lot's base through the decks; Y2: 129 its base over its block's hall. */
    readonly part: number;
}

/** G2. One part of a building, as a box (§5). */
export interface Box {
    readonly key: BoxKey;
    /** Its base's middle, in its owner column's frame: its lot's middle, and the terrace plus the storeys below it. */
    readonly x: number;
    readonly y: number;
    readonly z: number;
    /** Half its extent along u, along v, and up. */
    readonly half: readonly [number, number, number];
    /** Its district's u axis. */
    readonly axis: readonly [number, number];
    readonly style: number;
    readonly seed: number;
}

/**
 * Y1. A slab's key: its district, its deck k (its top is the plane Y_k), and the street it spans, a bridge's half
 * included; Y2: or the block it covers, as a hall's floor or ceiling or as the roof.
 */
export interface SlabKey {
    readonly district: DistrictKey;
    readonly deck: number;
    readonly street?: StreetKey;
    readonly block?: { readonly n: number; readonly l: number; readonly as: 'floor' | 'ceiling' | 'roof' };
}

/** Y1. A street slab (§6.3): a box whose top is a deck plane, over its street and half the gap into each block beside. Y2: a block slab, over its block less half the gap. */
export interface Slab {
    readonly key: SlabKey;
    /** Its underside's middle, in its owner column's frame: y = Y_k − t. */
    readonly x: number;
    readonly y: number;
    readonly z: number;
    /** Half its extent along u, along v, and up (t/2). */
    readonly half: readonly [number, number, number];
    /** Its district's u axis. */
    readonly axis: readonly [number, number];
    /** The lattice's style, and a u32 for the game's variation. */
    readonly style: number;
    readonly seed: number;
}

/** A column's records, each owned by the column holding its middle, in key order. */
export interface DistrictCell {
    readonly arterials: readonly Arterial[];
    readonly streets: readonly Street[];
    readonly blocks: readonly Block[];
    /** G2: empty when no grid has lots. */
    readonly lots: readonly DistrictLot[];
    /** G2's buildings; Y1: in a decked district, each lot's base (part 128) after its massing, which stands on the top deck. */
    readonly boxes: readonly Box[];
    /** Y1: empty when no grid has decks. Sorted by district, deck, then street slabs (by street) before block slabs (by block). */
    readonly slabs: readonly Slab[];
    /** Y2: the halls' pillars, empty when no grid has halls. Sorted by district, block, then place. */
    readonly pillars: readonly Pillar[];
}

/** Y2. A hall's pillar's key: its district and block (n, l), and its place (i, j) on the hall's grid about the block's middle. */
export interface PillarKey { readonly district: DistrictKey; readonly n: number; readonly l: number; readonly i: number; readonly j: number }

/** Y2. A hall's pillar: a box from the hall's floor to its ceiling's underside. */
export interface Pillar {
    readonly key: PillarKey;
    /** Its bottom's middle, in its owner column's frame. */
    readonly x: number;
    readonly y: number;
    readonly z: number;
    /** Half its extent along u, along v, and up. */
    readonly half: readonly [number, number, number];
    /** Its district's u axis. */
    readonly axis: readonly [number, number];
    /** The hall rule's style, and a u32 for the game's variation. */
    readonly style: number;
    readonly seed: number;
}

/** Y1. A decked district's stack: the decks lo … hi it uses, each a plane Y_k of the recipe's lattice. */
export interface DeckStack { readonly lo: number; readonly hi: number }

/**
 * A street or arterial piece as 1.3.5's road (§6.3, Q7): its owner column the anchor, `width` its bed's with the falloff
 * both sides. Its `id` is 0xffffffff, no game road's: it is known by its key, and hashed by its five words,
 * `[DSTR hash of (i, j), axis, line, segment, 0xfffffffe]` for a street and `[DSTR hash of a, 2, DSTR hash of b, piece,
 * 0xfffffffe]` for an arterial. G2's frontage reads them.
 */
export interface DistrictRoad extends Road {
    readonly street?: StreetKey;
    readonly arterial?: ArterialKey;
    readonly words: readonly [number, number, number, number, number];
}
