// The data of null-graph/terrain (docs/terrain-design.md §5.1, format version 1). Every number enters arithmetic only
// through §6.1's operations; numbers in recipes and stamps carry at most 17 significant digits (§6.1, Q5).

/** A column: a cell's x and z axes, bigint like Axion's CellAxis (signed 64-bit range). */
export interface Column { readonly x: bigint; readonly z: bigint }

/** The game's recipe: data only. Its `version` is part of every tile's identity. */
export interface TerrainRecipe {
    /** A u32; bump it when the evaluation's meaning changes for the game. */
    readonly version: number;
    /** L, metres: a power of two, 64 to 65,536 (Axion: 1,024). */
    readonly cellSize: number;
    /** K: 0 to 8 (decided: 5). */
    readonly finestLevel: number;
    /** N: 16, 32, 64 or 128 (decided: 64). */
    readonly tileQuads: number;
    /** Metres. */
    readonly base: number;
    /** Summed in order, 0 to 8. */
    readonly layers: readonly NoiseLayer[];
    /** 0 to 4 rules; a sample no rule claims is material 0. */
    readonly materials: readonly MaterialRule[];
}

export interface NoiseLayer {
    readonly kind: 'value';
    /** Metres between lattice points: a power of two, 2^−4 to 2^20. Octaves halve it (lacunarity 2). */
    readonly lattice: number;
    /** 1 to 8. */
    readonly octaves: number;
    /** Metres, first octave: its noise spans [−amplitude, amplitude). ≥ 0. */
    readonly amplitude: number;
    /** Amplitude factor per octave, in (0, 1]. */
    readonly gain: number;
    /** A u32 mixed with the seed and the octave. */
    readonly salt: number;
}

/** A material's band by slope (the normal's y, a cosine) and by height (metres), each ramped over its blend. */
export interface MaterialRule {
    readonly slope: readonly [number, number];
    readonly slopeBlend: number;
    readonly height: readonly [number, number];
    readonly heightBlend: number;
}

export type StampOp = 'raise' | 'lower' | 'set' | 'flatten' | 'paint' | 'hole';

export type StampShape =
    | { readonly kind: 'disc'; readonly x: number; readonly z: number; readonly radius: number }
    | { readonly kind: 'rect'; readonly x: number; readonly z: number; readonly half: readonly [number, number];
        /** A unit vector given as data (|a|² within 2^−20 of 1): no angle function. */
        readonly axis: readonly [number, number] }
    | { readonly kind: 'corridor'; readonly points: readonly { readonly x: number; readonly z: number; readonly y: number }[];
        /** The full width: weight 1 within width/2 of the polyline. */
        readonly width: number;
        /**
         * NG-47 (docs/terrain-corridor-design.md §2.2): blend the segments near each point, so that the target, the weight
         * and their slopes are continuous everywhere, bends and hairpins included. Default false: format 1's nearest
         * segment, whose target jumps on the inner side of every bend. Needs a width > 0 and no joint turning back on
         * itself (a turn under about 179.9°). A smooth corridor whose last point equals its first (x, z and y) is a loop.
         */
        readonly smooth?: boolean }
    | { readonly kind: 'image'; readonly x: number; readonly z: number; readonly spacing: number;
        readonly cols: number; readonly rows: number; readonly heights: Float32Array };

/** An edit as data (§6.5). Positions are metres from `anchor`'s origin. Treat a stamp as immutable once given. */
export interface Stamp {
    /** A u32, unique among the stamps of a column; the canonical order is (priority, id). */
    readonly id: number;
    /** An i32. */
    readonly priority: number;
    readonly anchor: Column;
    readonly shape: StampShape;
    /** Metres, ≥ 0: the smoothstep falloff outside the shape. */
    readonly falloff: number;
    readonly op: StampOp;
    /** Metres; for `paint`, a material index 0–3. */
    readonly amount: number;
    /**
     * NG-48 (docs/terrain-corridor-design.md §2.5), flatten only: the steepest shoulder, a rise over run > 0. Where the
     * target stands far from the ground, the falloff widens to keep the shoulder near this grade, up to `maxFalloff`.
     * Needs maxFalloff.
     */
    readonly maxGrade?: number;
    /** NG-48: the widest the falloff grows, metres, above `falloff`. Needs maxGrade. The stamp reaches this far past its shape. */
    readonly maxFalloff?: number;
}

/**
 * Every stamp that can reach a column: the closed column square grown by the level-0 spacing (L/N), falloff included.
 * The producer guarantees completeness and the same data for an id wherever it is returned (§6.5).
 */
export type StampSource = (column: Column) => readonly Stamp[];

export interface TileKey { readonly column: Column; readonly level: number; readonly i: number; readonly j: number }

export interface Tile {
    readonly key: TileKey;
    /** s_k, dyadic metres. */
    readonly spacing: number;
    /** (N + 3)² f32 heights, the halo ring included, rows by z then x. */
    readonly heights: Float32Array;
    /** Four u8 a sample over the (N + 1)² own samples, each four summing to 255. */
    readonly weights: Uint8Array;
    /** Reserved for the companion's holes (E5): null until a 'hole' stamp touches the tile. */
    readonly holes: Uint8Array | null;
    /** Over the tile's own (N + 1)² samples. */
    readonly min: number;
    readonly max: number;
}
