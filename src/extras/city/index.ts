// null-graph/city: settlements along roads, on the terrain's ground (docs/city-design.md). Pure, deterministic and exact
// as the terrain is: the same records for the same (seed, recipe, sources, column) in every engine, worker and machine
// (K1), each column made from data within the reach alone: roads and along-rules (F1), frontage (F2), settlements and
// lanes (F3). The guide: docs/api/city.md.

export type {
    AlongRule, Band, Building, BuildingKind, Field, FrontageRule, Lane, LaneRule, LayoutCaps, LayoutCell, LayoutNoise,
    LayoutRecipe, LotKey, Polyline, Prop, PropKind, Reserve, ReserveSource, Road, RoadKey, RoadSource, SettlementRule, Site,
    SiteSource,
} from './types';
export { Layout } from './layout';
export { LAYOUT_FORMAT, checkLayoutRecipe } from './validate';
export { checkRoad, roadFromPolyline } from './road';

// Slice 2, G1: districts on a lattice of whole columns, their borders and arterials, grids, streets and blocks; G2: lots,
// buildings as boxes and terraces (docs/city-district-design.md).
export type {
    Arterial, ArterialKey, Block, Box, BoxKey, District, DistrictCaps, DistrictCell, DistrictChoice, DistrictChoices,
    DistrictKey, DistrictLot, DistrictLotKey, DistrictRecipe, DistrictRoad, GridRule, LotRule, MassingRule, Street, StreetKey,
} from './district/types';
export { DistrictLayout } from './district/layout';
export { DISTRICT_FORMAT, checkDistrictRecipe } from './district/validate';
