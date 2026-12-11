// The data of null-graph/city (docs/city-design.md §5, format version 1; its schema gate, §6.11). Positions are metres
// in a column's frame: x and z from its corner, y as the ground's heights. Every number enters arithmetic only through
// the terrain's §6.1 operations. F1 built roads and along-rules; F2 frontage; F3 settlements and lanes.

import type { Column, StampShape } from '../terrain/types';

/** Any curve the layout follows: a road, a lane, a path, a railway's route, a river's bank. A road may come in pieces:
 *  the same id, s running on from piece to piece, each piece with the whole road's span. */
export interface Road {
    /** A u32, unique among the game's roads. */
    readonly id: number;
    /** A u8, precedence (§6.6): lower first. */
    readonly rank: number;
    /** A u8, the game's class; rules name the kinds they follow. */
    readonly kind: number;
    readonly anchor: Column;
    /** s at the first point. */
    readonly from: number;
    /** s from one point to the next, > 0. */
    readonly step: number;
    /** x, y, z a point, anchor-local: 2 to 4,096 points. */
    readonly points: Float64Array;
    /** The whole road's first and last s. */
    readonly span: readonly [number, number];
    /** Metres kept clear, its bed's falloff included. */
    readonly width: number;
}

/** Every road piece that comes within `layout.reach` of the column's square. Supersets are harmless. */
export type RoadSource = (column: Column) => readonly Road[];

/** A shape the layout keeps clear, in the terrain's stamp shapes (disc, rect, corridor). */
export interface Reserve { readonly id: number; readonly anchor: Column; readonly shape: StampShape; readonly gap: number }
export type ReserveSource = (column: Column) => readonly Reserve[];

/** The game's number at a point: a pure function, as scatter's fields are. */
export type Field = (column: Column, x: number, z: number) => number;
/** A value in [from, to). */
export interface Band { readonly field: string; readonly from?: number; readonly to?: number }

/** What the layout knows of a building: the game's meshes and collider are its own. Its front is its local +z. */
export interface BuildingKind {
    /** Metres along its front. */
    readonly width: number;
    /** Metres back from its front. */
    readonly depth: number;
    /** Metres above its floor, for the bounds. */
    readonly height: number;
    /** Metres from the front's middle, along it (0). */
    readonly door?: number;
}
export interface PropKind { readonly radius: number; readonly height: number }

/** F1. Things at a spacing beside roads: masts, fence posts, an avenue, lamps. */
export interface AlongRule {
    /** A u32, unique among the recipe's along-rules: it salts their hashes. */
    readonly id: number;
    /** The road kinds it follows. */
    readonly roads: readonly number[];
    /** Right, left, or both. */
    readonly sides: 1 | -1 | 0;
    /** q, metres of s. */
    readonly spacing: number;
    /** [0, 1). */
    readonly jitter: number;
    /** (0, 1], the share of places that hold one (1). */
    readonly keep?: number;
    readonly where?: readonly Band[];
    /** Metres out from the road's edge; [0] ≥ its kinds' largest radius + 1 mm. */
    readonly offset: readonly [number, number];
    /** Into `props`. */
    readonly kinds: readonly { readonly kind: number; readonly weight: number }[];
}

/** F2. Lots along roads, a building kept in each one that passes its tests. */
export interface FrontageRule {
    /** A u32, unique among the recipe's frontage rules: it salts their hashes. */
    readonly id: number;
    /** The road kinds it follows; a lane rule's `kind` puts lots on lanes (F3). */
    readonly roads: readonly number[];
    /** Right, left, or both. */
    readonly sides: 1 | -1 | 0;
    /** q, a lot's frontage: metres of s. */
    readonly width: number;
    /** [0, 1). */
    readonly jitter: number;
    /** [0, 1): the share of lot pairs made one wide lot (0). */
    readonly merge?: number;
    /** The share of lots built: away from settlements, and at their core (F3's density between). */
    readonly keep: readonly [number, number];
    readonly where?: readonly Band[];
    /** Metres from the road's edge to the building's front. */
    readonly setback: readonly [number, number];
    /** Metres from the road's edge to the lot's back, its yard. */
    readonly depth: number;
    /** Metres kept free at each end of the frontage. */
    readonly sideGap: number;
    /** Metres: the width of the strip from door to gate, kept clear. */
    readonly approach: number;
    /** Into `kinds`. */
    readonly kinds: readonly { readonly kind: number; readonly weight: number }[];
    /** The flattened ground each building stands on, served as a terrain stamp. */
    readonly pad: {
        /** Metres around the footprint, at least √2 times the ground's finest spacing plus 1 mm. */
        readonly margin: number;
        /** Metres. */
        readonly falloff: number;
        /** A power of two from 2^-6 to 8 m: pads stand on its multiples. */
        readonly step: number;
        /** Metres the pad may lie below its road. */
        readonly drop: number;
        /** Metres it may stand above it. */
        readonly rise: number;
    };
    /** Metres the ground may vary under a footprint. */
    readonly relief: number;
    /** Metres kept between this rule's reaches and any other. */
    readonly gap: number;
}

/** F3. Settlements strung along roads: where lots grow dense, and where lanes leave the road. */
export interface SettlementRule {
    /** A u32, unique among the recipe's settlement rules. */
    readonly id: number;
    /** The road kinds it places settlements along. */
    readonly roads: readonly number[];
    /** Metres of s between candidate places. */
    readonly spacing: number;
    /** [0, 1). */
    readonly jitter: number;
    /** [0, 1]: the share of candidates that are settlements. */
    readonly keep: number;
    readonly where?: readonly Band[];
    /** Half a settlement's length along s, metres: 0 < extent[0] ≤ extent[1]. */
    readonly extent: readonly [number, number];
    /** Its lane rule, an index into `lanes`; none, no lanes. */
    readonly lanes?: number;
}

/** F3. Lanes leaving a road at a settlement, walked over the ground. */
export interface LaneRule {
    /** A u32, unique among the recipe's lane rules. */
    readonly id: number;
    /** A u8: the lanes' road kind, which frontage and along-rules may follow. */
    readonly kind: number;
    /** A u8: their precedence, after the game's roads. */
    readonly rank: number;
    /** Metres of s between candidate starts along a road. */
    readonly spacing: number;
    /** [0, 1). */
    readonly jitter: number;
    /** [0, 1]: the share of starts kept at a settlement's core, scaled by its density. */
    readonly keep: number;
    /** Right, left, or both. */
    readonly sides: 1 | -1 | 0;
    /** Metres of lane. */
    readonly width: number;
    /** Metres of its bed's falloff beyond the width: width + 2·falloff ≤ maxRoadWidth. */
    readonly falloff: number;
    /** A material painted on its bed, 0 to 3. */
    readonly paint?: number;
    /** Metres a step: a power of two, 2 to 32. */
    readonly step: number;
    /** Metres at most, up to 4,095 steps. */
    readonly length: number;
    /** One turn, a unit vector (cos, sin) within 2^-20. */
    readonly turn: readonly [number, number];
    /** 0 to 3 turns either way, tried each step. */
    readonly turns: number;
    /** (0, 1]: the least cosine between a step and the lane's first heading. */
    readonly spread: number;
    /** The steepest grade a step may take. */
    readonly slope: number;
    /** A step's cost: slope·grade + turn·|turns| − away·(cosine to the first heading); the least is taken. */
    readonly cost: { readonly slope: number; readonly turn: number; readonly away: number };
    /** Metres kept from other roads and lanes: at least width/2 + falloff + the rules' largest falloff + 1 mm. */
    readonly clearance: number;
    /** Metres: a lane cut shorter is dropped; from 2·step (the default) to the longest walk, floor(length/step)·step. */
    readonly least?: number;
}

/** F3. A settlement the game places itself: at a station, a crossing, a shrine. */
export interface Site {
    /** A u32, unique among the game's sites. */
    readonly id: number;
    /** The road it lies along. */
    readonly road: number;
    /** Its middle, in s. */
    readonly s: number;
    /** Half its length along s, metres: no more than the settlement rules' largest extent[1]. */
    readonly extent: number;
    /** Its settlement rule, an index into `settlements`, for its lanes. */
    readonly rule: number;
}
export type SiteSource = (column: Column) => readonly Site[];

/** The layout's own seeded value noise, read as the field `noise:<i>` in [0, 1). */
export interface LayoutNoise { readonly lattice: number; readonly octaves: number; readonly gain: number; readonly salt: number }

export interface LayoutRecipe {
    /** LAYOUT_FORMAT, 1: a recipe of another format is refused. */
    readonly format: number;
    /** An i32: the layout's stamps take this and the next; the game's lie below. */
    readonly priority: number;
    /** Metres, for the reach. */
    readonly maxRoadWidth: number;
    /** Fields noise:0, noise:1, … (§6.1). */
    readonly noises?: readonly LayoutNoise[];
    readonly kinds: readonly BuildingKind[];
    readonly props: readonly PropKind[];
    /** F1. */
    readonly along: readonly AlongRule[];
    /** F2. */
    readonly frontage: readonly FrontageRule[];
    /** F3. */
    readonly settlements?: readonly SettlementRule[];
    /** F3. */
    readonly lanes?: readonly LaneRule[];
    readonly caps?: Partial<LayoutCaps>;
}

/** Each a column: road points given, lot and prop candidates, settlements, lane candidates. Defaults (decided
 *  2026-12-05 from FS1): roads 65,536, lots 4,096, props 32,768, settlements 256, lanes 1,024. */
export interface LayoutCaps { roads: number; lots: number; props: number; settlements: number; lanes: number }

/** A game road's key is its id. A lane's is its origin road's id and its start's place along it (§6.8, F3). */
export interface RoadKey {
    readonly road: number;
    readonly lane?: { readonly rule: number; readonly side: 1 | -1; readonly j: number };
}
export interface LotKey { readonly road: RoadKey; readonly side: 1 | -1; readonly rule: number; readonly k: number }

/** F2. A building on its lot: the game's meshes and collider are its own. */
export interface Building {
    /** Its address: its road, side, rule and lot. */
    readonly key: LotKey;
    /** Into `kinds`. */
    readonly kind: number;
    /** Its footprint's middle on its pad, in its owner column's frame. */
    readonly x: number; readonly y: number; readonly z: number;
    /** The unit vector its front faces: toward its road. */
    readonly front: readonly [number, number];
    /** Its quaternion's y and w (x = z = 0): it turns a kind whose front is local +z onto `front`. */
    readonly yaw: readonly [number, number];
    /** A u32, for the game's variation (a roof's colour). */
    readonly seed: number;
    /** Its lot's frontage along its road, in s. */
    readonly s: readonly [number, number];
    /** x and z on its road's edge in front of its door, in its owner's frame. */
    readonly gate: readonly [number, number];
}

export interface Prop {
    /** Its rule's place along its road. */
    readonly key: LotKey;
    readonly kind: number;
    /** On the ground, in its owner column's frame. */
    readonly x: number; readonly y: number; readonly z: number;
    /** The unit vector its front faces: toward its road. */
    readonly front: readonly [number, number];
    /** Its quaternion's y and w (x = z = 0): it turns a kind whose front is local +z onto `front`. */
    readonly yaw: readonly [number, number];
    /** A u32, for the game's variation. */
    readonly seed: number;
}

/** F3. A lane, followed as a road is: anchored at its start's column, s from 0. */
export interface Lane {
    readonly key: RoadKey;
    readonly rank: number;
    readonly kind: number;
    readonly anchor: Column;
    readonly step: number;
    readonly points: Float64Array;
    readonly width: number;
}

export interface LayoutCell {
    readonly column: Column;
    /** In precedence order (F2). */
    readonly buildings: readonly Building[];
    /** In precedence order. */
    readonly props: readonly Prop[];
    /** The lanes that start in this column (F3). */
    readonly lanes: readonly Lane[];
}

/** Q2: any polyline as a road, in pieces of the form above (§6.2). */
export interface Polyline {
    readonly id: number;
    readonly rank: number;
    readonly kind: number;
    readonly anchor: Column;
    /** x, y, z a point, anchor-local: 2 or more, at any spacing. */
    readonly points: Float64Array;
    readonly width: number;
    /** s at the first point (0). */
    readonly from?: number;
}
