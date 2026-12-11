// The city spikes' fixtures (docs/city-design.md §12, FS1 and FS2), with the layout recipes a game might write:
//
//   valley  Nekobin's valley, read from its repository (its route, ground, stations, sheds, level crossing and house):
//           one cell of 4,096 m. The route through roadFromPolyline at 4 m (s metres along it, not −z), a crossing road
//           at the level crossing, a settlement at the third stop.
//   hills   S11's hills (docs/terrain-design.md; test/spikes/terrain/s11/recipes.js's layers), cells of 1,024 m: a 6.6 km
//           winding road and a crossing road given as polylines at uneven spacing (roadFromPolyline, exact), their
//           beds as the game's corridors, two settlements.
//
// The numbers of the recipes are the spike's, for the measure; nothing here is Nekobin's policy.

import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { frameAt, keyedUnit, makeRoad, roadFromPolyline } from './city.js';

const ORIGIN = Object.freeze({ x: 0n, z: 0n });

/**
 * The village recipe: houses along roads, fence posts, an avenue, masts or lamps. `checked`: lots that never conflict
 * on a straight stretch (sideGap ≥ margin + falloff + gap). `dense`: lots built nearly everywhere, for Q5's worst case.
 */
export function villageRecipe({ checked = false, dense = false, along = 'valley' } = {}) {
    const pad = { margin: 0.75, falloff: 4, step: 0.0625, drop: 1.5, rise: 2.5 }, gap = 1;
    const frontage = {
        // setback[0] ≥ margin + falloff + gap, else every lot nearer its road fails its own road's test (FS1's finding)
        id: 1, roads: [0, 1], sides: 0, width: 20, jitter: 0.3, merge: 0.2, keep: [0.06, 0.8],
        setback: [6, 10], depth: 40, sideGap: 2, approach: 3, relief: 2.5, gap, pad,
        kinds: [{ kind: 0, weight: 5 }, { kind: 1, weight: 3 }, { kind: 2, weight: 2 }, { kind: 3, weight: 1 }],
    };
    if (checked) Object.assign(frontage, { width: 26, sideGap: pad.margin + pad.falloff + gap });   // sideGap ≥ margin + falloff + gap
    if (dense) frontage.keep = [0.85, 0.95];
    const fences = { id: 1, roads: [0, 1], sides: 0, spacing: 2.5, jitter: 0, keep: 1, offset: [0.3, 0.3], kinds: [{ kind: 0, weight: 1 }] };
    return {
        priority: 1000,
        kinds: [
            { width: 10, depth: 8, height: 7, door: 0 },          // a house
            { width: 8, depth: 7, height: 6.5, door: 1.5 },       // a small house
            { width: 12, depth: 9, height: 8, door: -2 },         // a farmhouse
            { width: 6, depth: 5, height: 4, door: 0 },           // a shed
        ],
        props: [
            { radius: 0.06, height: 1.1 },                        // a fence post
            { radius: 0.5, height: 7 },                           // a cherry
            { radius: 0.25, height: 7.5 },                        // a mast
            { radius: 0.15, height: 5 },                          // a lamp
        ],
        frontage: [frontage],
        along: along === 'valley' ? [
            fences,
            { id: 2, roads: [0], sides: 0, spacing: 12, jitter: 0.15, keep: 0.9, offset: [2, 3], kinds: [{ kind: 1, weight: 1 }] },
            { id: 3, roads: [0], sides: 1, spacing: 50, jitter: 0, keep: 1, offset: [0.5, 0.5], kinds: [{ kind: 2, weight: 1 }] },
        ] : [
            fences,
            { id: 4, roads: [0, 1], sides: 1, spacing: 30, jitter: 0.1, keep: 1, offset: [0.8, 1.2], kinds: [{ kind: 3, weight: 1 }] },
        ],
    };
}

/** A rectangle reserve from a centre, an axis and half-extents. */
const reserve = (id, x, z, ax, az, hx, hz, gap) => ({ id, rect: { cx: x, cz: z, ax, az, hx, hz }, gap });

/** The road's arc length s at the point nearest (x, z): for sites given by place. */
function sNear(road, x, z) {
    let best = Infinity, s = road.span[0];
    for (const pc of road.pieces) {
        for (let i = 0; i < pc.n; i++) {
            const dx = pc.points[3 * i] - x, dz = pc.points[3 * i + 2] - z, d = dx * dx + dz * dz;
            if (d < best) { best = d; s = pc.from + i * pc.step; }
        }
    }
    return s;
}

/** Nekobin's valley, from its repository at `dir` (read only). */
export async function valley(dir, { checked = false } = {}) {
    const mod = (p) => import(pathToFileURL(join(dir, 'src', 'content', p)).href);
    const [{ ROUTE, ROUTE_FROM, ROUTE_STEP }, { GROUND, SEED }, { STOPS, SHEDS }, V, { placePoint }] =
        await Promise.all([mod('route.js'), mod('ground.js'), mod('line.js'), mod('valley.js'), mod('place.js')]);
    const placed = new Float64Array(ROUTE.length), p = new Float64Array(3);
    for (let i = 0; i < ROUTE.length; i += 3) { placePoint([ROUTE[i], ROUTE[i + 1], ROUTE[i + 2]], p); placed[i] = p[0]; placed[i + 1] = p[1]; placed[i + 2] = p[2]; }
    const route = roadFromPolyline({ id: 1, rank: 0, kind: 0, anchor: ORIGIN, points: placed, width: 2 * (Math.max(-V.FORMATION.left, V.FORMATION.right) + 7) }, { resample: 4 });
    const road1 = makeRoad(route.pieces);
    // the level crossing's road, across the line, 300 m either way: an exact polyline of three points
    const at = (z) => placePoint([V.roadX(z), V.roadY(z), z], new Float64Array(3));
    const cz = V.CROSSING.z, cp = at(cz), fr = V.roadFrame(cz), [rx, rz] = fr.right;
    const crossing = roadFromPolyline({ id: 2, rank: 1, kind: 1, anchor: ORIGIN, width: 10,
        points: Float64Array.of(cp[0] - 300 * rx, cp[1], cp[2] - 300 * rz, cp[0], cp[1], cp[2], cp[0] + 300 * rx, cp[1], cp[2] + 300 * rz) });
    const road2 = makeRoad(crossing.pieces);
    // reserves: the six stations (platforms, building and exits), the two sheds, the level crossing, the authored house
    const reserves = [];
    STOPS.forEach((z, i) => { const c = at(z), f = V.roadFrame(z); reserves.push(reserve(10 + i, c[0], c[2], f.along[0], f.along[1], 40, 32, 2)); });
    for (const [i, sh] of [SHEDS.near, SHEDS.far].entries()) {
        const z = (sh.mouth + sh.back) / 2, c = at(z), f = V.roadFrame(z);
        reserves.push(reserve(20 + i, c[0], c[2], f.along[0], f.along[1], Math.abs(sh.back - sh.mouth) / 2 + 5, 15, 2));
    }
    {
        const off = (V.CROSSING.right - V.CROSSING.left) / 2, c = at(cz);
        reserves.push(reserve(30, c[0] + off * rx, c[2] + off * rz, fr.along[0], fr.along[1], V.CROSSING.half + 3, (V.CROSSING.left + V.CROSSING.right) / 2 + 3, 2));
    }
    {
        const h = placePoint([V.houseX(), 0, V.HOUSE.z], new Float64Array(3)), g = V.HOUSE_GROUND;
        reserves.push(reserve(40, h[0], h[2], 1, 0, g.back + g.yard, g.half + 2, 3));
    }
    const third = at(STOPS[2]);
    const sites = [{ id: 1, road: 1, s: sNear(road1, third[0], third[2]), extent: 250 }];
    // the route's own s is −z: how far it stretches against metres along it
    let arc = 0, worst = 1;
    for (let i = 3; i < ROUTE.length; i += 3) {
        const dx = ROUTE[i] - ROUTE[i - 3], dz = ROUTE[i + 2] - ROUTE[i - 1], d = Math.sqrt(dx * dx + dz * dz);
        arc += d;
        worst = Math.max(worst, d / ROUTE_STEP);
    }
    return {
        name: 'valley', L: GROUND.recipe.cellSize, ground: { recipe: GROUND.recipe, seed: SEED, stamps: GROUND.stamps },
        roads: [road1, road2], reserves, sites, recipe: villageRecipe({ checked, along: 'valley' }),
        notes: {
            routePoints: ROUTE.length / 3, routeS: [ROUTE_FROM, ROUTE_FROM + (ROUTE.length / 3 - 1) * ROUTE_STEP], arc,
            stretchMean: arc / ((ROUTE.length / 3 - 1) * ROUTE_STEP), stretchWorst: worst,
            resampled: { points: road1.pieces.reduce((a, pc) => a + pc.n, 0), pieces: road1.pieces.length, step: road1.pieces[0].step, deviation: route.deviation },
            crossingPieces: road2.pieces.length,
        },
        polylines: { route: placed },
    };
}

/** S11's layers in the library's recipe (no materials: the layout reads heights). */
export const HILLS_RECIPE = Object.freeze({
    version: 1, cellSize: 1024, finestLevel: 5, tileQuads: 64, base: 30, materials: [],
    layers: [
        { kind: 'value', lattice: 512, octaves: 3, amplitude: 24, gain: 0.5, salt: 0x5110a001 },
        { kind: 'value', lattice: 256, octaves: 3, amplitude: 10, gain: 0.5, salt: 0x5110a002 },
        { kind: 'value', lattice: 64, octaves: 4, amplitude: 1.75, gain: 0.5, salt: 0x5110a003 },
        { kind: 'value', lattice: 4, octaves: 3, amplitude: 0.06, gain: 0.5, salt: 0x5110a004 },
    ],
});
export const HILLS_SEED = 0x7e11a5ed;

/** The hills: two roads as polylines at uneven spacing, their heights the ground's smoothed, their beds corridors. */
export function hills(terrain, { checked = false } = {}) {
    const R = HILLS_RECIPE, L = R.cellSize, seed = HILLS_SEED;
    const bare = () => [];
    const h = (x, z) => {
        const cx = Math.floor(x / L), cz = Math.floor(z / L);
        return terrain.sampleHeight(R, seed, bare, { x: BigInt(cx), z: BigInt(cz) }, x - cx * L, z - cz * L);
    };
    const smooth = (ys) => { const o = ys.slice(); for (let i = 1; i + 1 < ys.length; i++) o[i] = 0.25 * ys[i - 1] + 0.5 * ys[i] + 0.25 * ys[i + 1]; return o; };
    const polyline = (xz) => {
        let ys = xz.map(([x, z]) => h(x, z));
        ys = smooth(smooth(ys));
        const pts = new Float64Array(3 * xz.length);
        xz.forEach(([x, z], i) => { pts[3 * i] = x; pts[3 * i + 1] = ys[i]; pts[3 * i + 2] = z; });
        return pts;
    };
    // the winding road: z from 300 down to −6300 at steps of 6 to 40 m (the game's data: Math.sin only makes it)
    const xz1 = [];
    for (let z = 300, i = 0; z > -6300; i++) {
        xz1.push([260 * Math.sin(z / 380) + 70 * Math.sin(z / 90 + 1), z]);
        z -= 6 + 34 * keyedUnit(seed, 0x68696c6c, 1, 1, 1, i);
    }
    const xz2 = [];
    for (let i = 0; i <= 14; i++) xz2.push([-700 + 100 * i, -3050 - (300 * i) / 14]);
    const p1 = polyline(xz1), p2 = polyline(xz2);
    const road1 = makeRoad(roadFromPolyline({ id: 1, rank: 0, kind: 0, anchor: ORIGIN, points: p1, width: 8 + 2 * 6 }).pieces);
    const road2 = makeRoad(roadFromPolyline({ id: 2, rank: 1, kind: 1, anchor: ORIGIN, points: p2, width: 6 + 2 * 5 }).pieces);
    const corridor = (pts) => Array.from({ length: pts.length / 3 }, (_, i) => ({ x: pts[3 * i], z: pts[3 * i + 2], y: pts[3 * i + 1] }));
    const stamps = [
        { id: 1, priority: 0, anchor: ORIGIN, shape: { kind: 'corridor', points: corridor(p1), width: 8 }, falloff: 6, op: 'flatten', amount: 0 },
        { id: 2, priority: 1, anchor: ORIGIN, shape: { kind: 'corridor', points: corridor(p2), width: 6 }, falloff: 5, op: 'flatten', amount: 0 },
    ];
    const sites = [{ id: 1, road: 1, s: 1500, extent: 220 }, { id: 2, road: 1, s: 4300, extent: 180 }];
    const f = frameAt(road1, 1560), reserves = [reserve(50, f.x - 30 * f.nx, f.z - 30 * f.nz, f.tx, f.tz, 10, 10, 3)];
    return {
        name: 'hills', L, ground: { recipe: R, seed, stamps }, roads: [road1, road2], reserves, sites,
        recipe: villageRecipe({ checked, along: 'hills' }),
        notes: { road1Pieces: road1.pieces.length, road1Length: road1.span[1], road2Pieces: road2.pieces.length },
    };
}

/** The columns a fixture's roads touch, grown by one column each way: [cx, cz] pairs. */
export function columnsOf(fx) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const r of fx.roads) for (const pc of r.pieces) for (let i = 0; i < pc.n; i++) {
        x0 = Math.min(x0, pc.points[3 * i]); x1 = Math.max(x1, pc.points[3 * i]);
        z0 = Math.min(z0, pc.points[3 * i + 2]); z1 = Math.max(z1, pc.points[3 * i + 2]);
    }
    const L = fx.L, out = [];
    for (let cx = Math.floor(x0 / L); cx <= Math.floor(x1 / L); cx++) for (let cz = Math.floor(z0 / L); cz <= Math.floor(z1 / L); cz++) out.push([cx, cz]);
    return out;
}
