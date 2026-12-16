// null-graph/city/draw: the districts' boxes on the GPU (docs/city-district-design.md §6.11, G3). It imports no layout
// and no terrain generation: null-graph/city makes the boxes (in a worker or not), this entry draws them. packBoxes is
// pure, so a worker can pack a column's rows and post them.

export { CityDraw } from './draw';
export type { CityDrawOptions, CityDrawStats, CityDrawn, CityFacade } from './draw';
export { CITY_PAGE_BYTES, CITY_PAGE_ROWS, CITY_ROW_BYTES, packBoxes } from './pack';
export type { CityRows } from './pack';
