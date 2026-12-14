// The district layout's data (docs/city-district-design.md §5 and its schema gate, §6.9, format version 1). G1:
// districts on a lattice of whole columns, their borders and arterials, each district's grid, its streets and blocks.
// Positions are metres in a column's frame, as null-graph/city's other records.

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
}

export interface DistrictRecipe {
    /** DISTRICT_FORMAT, 1. */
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
    readonly caps?: Partial<DistrictCaps>;
}

/** Defaults: districts 64 a column; streets and blocks 8,192 a district. */
export interface DistrictCaps { districts: number; streets: number; blocks: number }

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
}

/** A column's records, each owned by the column holding its middle, in key order. */
export interface DistrictCell {
    readonly arterials: readonly Arterial[];
    readonly streets: readonly Street[];
    readonly blocks: readonly Block[];
}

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
