// null-graph/terrain/draw: drawing the ground (docs/terrain-design.md §6.4, §6.7; E3). E3.1, the CPU half: which tiles
// to draw, balanced, with the edge rule's flags. The GPU half (TerrainDraw) follows in E3.2.

export type { DrawnTile, SelectOptions, SelectReport, TerrainView } from './select';
export { EDGE_EAST, EDGE_NORTH, EDGE_SOUTH, EDGE_WEST, selectTiles, terrainRanges } from './select';
export type { TerrainDrawOptions, TerrainDrawStats, TerrainMaterial, TerrainViewOptions } from './draw';
export { TerrainDraw } from './draw';
