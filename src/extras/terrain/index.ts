// null-graph/terrain: the ground on the CPU (docs/terrain-design.md, E1–E2). Pure, deterministic and exact: the same
// bytes for the same (seed, recipe, stamps, tile) in every engine, worker and machine (I1). No WebGPU, nothing of core's
// GPU classes: it runs in Node and in any worker (I10). Drawing is null-graph/terrain/draw's (E3).

export type { Column, MaterialRule, NoiseLayer, Stamp, StampOp, StampShape, StampSource, TerrainRecipe, Tile, TileKey } from './types';
export { TERRAIN_FORMAT, makeTile, sampleGradient, sampleHeight } from './ground';
export { columnBounds, cellMayHoldGround } from './bounds';
export { checkRecipe, checkStamp, stampExtent } from './validate';
export type { SurfaceCell, SurfaceHit, SurfacePoint, SurfaceSource, TerrainSurfaceOptions } from './surface';
export { GROUND_SOURCE, TerrainSurface, surfaceHit } from './surface';
