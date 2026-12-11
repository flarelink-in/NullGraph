// The city's test fixtures (docs/city-design.md §9; F1–F3): two unrelated layouts, each repeated at six sites from 0 to
// the ends of i64, so the goldens span every column range the terrain's do. Generated with exact operations only (no
// Math.sin, no Math.random), so every engine builds the same data (FH2).
//
//   winding: the terrain fixture's hills; an 8 km winding road at uneven spacing (exact pieces), a crossing road, a long
//            road resampled at 0.5 m into two pieces; farmsteads along the first two where the slope allows, on pads
//            that follow the ground; fence posts, an avenue thinned by noise and a game field, masts where the slope
//            allows; a shrine, a platform and a stream kept clear. F3: settlements along the first two roads where the
//            ground is gentle, two sites on the winding road, lanes walked from them over the hills (FS3's proposed
//            rule, decided 2026-12-06; none shorter than 48 m, Q11) with cottages and fence posts along
//            them.
//   street:  a flat plateau in 512 m cells; a grid of streets; row houses both sides of the rows, pairs of lots merged
//            for wider houses, their pads held near the street's height (so those on the plateau cut into it); lamps
//            both sides, bollards, trees on the plateau only; a square, a well and a footpath kept clear.

import { C, RECIPE as HILLS, SEED as HILLS_SEED, STAMPS as HILLS_STAMPS, source as stampSource } from './terrain-fixtures.mjs';

/** The six sites, as the terrain's goldens: near 0, ±(2^31 ± 1), ±2^40, ±2^62 and the ends of i64. */
export const SITES = [C.A, C.C, C.E, C.F, C.G, C.M];
/** Four columns a site: 24 in all. Roads keep x ≥ 0 and z < L of the site, so site M's records stay inside i64. */
const OFFSETS = [[0n, 0n], [1n, 0n], [1n, -1n], [2n, -1n]];
export const columnsOf = sites => sites.flatMap(s => OFFSETS.map(([dx, dz]) => ({ x: s.x + dx, z: s.z + dz })));

/** A deterministic u32 stream (a 32-bit LCG); u in [0, 1) exactly. */
function lcg(seed) {
    let s = seed >>> 0;
    return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

/** A winding polyline: steps of 6 to 40 m, turns by multiples of 0.1 rad through a literal unit vector. */
function winding(seed, n, x0, z0, box) {
    const rnd = lcg(seed), c = 0.9950041652780258, s = 0.09983341664682815;
    let x = x0, z = z0, hx = 1, hz = 0;
    const pts = [x, 10 + 0.01 * x, z];
    for (let i = 0; i < n; i++) {
        const u = rnd();
        let turn = u < 0.2 ? -2 : u < 0.4 ? -1 : u < 0.6 ? 0 : u < 0.8 ? 1 : 2;
        // steer back inside the box
        if (z > box[3] - 150 && hz > -0.3) turn = hx > 0 ? -2 : 2;
        else if (z < box[2] + 150 && hz < 0.3) turn = hx > 0 ? 2 : -2;
        else if (x > box[1] - 150 && hx > -0.3) turn = hz > 0 ? 2 : -2;
        else if (x < box[0] + 150 && hx < 0.3) turn = hz > 0 ? -2 : 2;
        for (let t = 0; t < Math.abs(turn); t++) {
            const sg = turn > 0 ? 1 : -1;
            const nx = hx * c - sg * hz * s, nz = sg * hx * s + hz * c;
            hx = nx; hz = nz;
        }
        const l = 6 + 34 * rnd();
        x = x + l * hx; z = z + l * hz;
        pts.push(x, 10 + 0.01 * x, z);
    }
    return new Float64Array(pts);
}

/** Every piece whose box, grown by `reach`, meets the column's square: a complete source (supersets are harmless). */
export function roadSource(pieces, L, reach) {
    const boxes = pieces.map(p => {
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (let i = 0; i < p.points.length; i += 3) {
            x0 = Math.min(x0, p.points[i]); x1 = Math.max(x1, p.points[i]);
            z0 = Math.min(z0, p.points[i + 2]); z1 = Math.max(z1, p.points[i + 2]);
        }
        return [x0 - reach, x1 + reach, z0 - reach, z1 + reach];
    });
    return column => pieces.filter((p, i) => meets(boxes[i], p.anchor, column, L));
}

export function reserveSource(reserves, L, reach) {
    const boxes = reserves.map(r => {
        const sh = r.shape, e = reach + r.gap;
        if (sh.kind === 'disc') return [sh.x - sh.radius - e, sh.x + sh.radius + e, sh.z - sh.radius - e, sh.z + sh.radius + e];
        if (sh.kind === 'rect') { const h = sh.half[0] + sh.half[1] + e; return [sh.x - h, sh.x + h, sh.z - h, sh.z + h]; }
        const xs = sh.points.map(p => p.x), zs = sh.points.map(p => p.z), w = sh.width / 2 + e;
        return [Math.min(...xs) - w, Math.max(...xs) + w, Math.min(...zs) - w, Math.max(...zs) + w];
    });
    return column => reserves.filter((r, i) => meets(boxes[i], r.anchor, column, L));
}

/** Sites given near their world's anchor: within the reach of the 8 km box their roads lie in. */
export function siteSource(places, L, reach) {
    const box = [-reach, 3000 + reach, -2000 - reach, 1000 + reach];
    return column => places.filter(p => meets(box, p.anchor, column, L)).map(p => p.site);
}

function meets(box, anchor, column, L) {
    const dx = column.x - anchor.x, dz = column.z - anchor.z;
    if (dx < -64n || dx > 64n || dz < -64n || dz > 64n) return false;
    const x0 = Number(dx) * L, z0 = Number(dz) * L;
    return box[1] >= x0 && box[0] <= x0 + L && box[3] >= z0 && box[2] <= z0 + L;
}

// ---------------------------------------------------------------------------------------------------------------
// winding

export const WINDING_RECIPE = {
    format: 1, priority: 1000, maxRoadWidth: 20,
    noises: [{ lattice: 128, octaves: 2, gain: 0.5, salt: 0xa7e00001 }],
    // a farmhouse, a barn, a cottage
    kinds: [{ width: 14, depth: 11, height: 9, door: 2 }, { width: 22, depth: 14, height: 11, door: -5 }, { width: 9, depth: 8, height: 6 }],
    props: [{ radius: 0.06, height: 1.2 }, { radius: 0.5, height: 6 }, { radius: 0.15, height: 5 }, { radius: 0.25, height: 9 }],
    along: [
        { id: 1, roads: [0, 1], sides: 0, spacing: 2.5, jitter: 0.3, offset: [0.3, 0.6], kinds: [{ kind: 0, weight: 1 }] },
        { id: 2, roads: [0], sides: 0, spacing: 12, jitter: 0.2, keep: 0.9, offset: [2, 3], kinds: [{ kind: 1, weight: 3 }, { kind: 2, weight: 1 }],
            where: [{ field: 'noise:0', to: 0.75 }, { field: 'wet', to: 0.8 }] },
        { id: 3, roads: [0, 2], sides: 1, spacing: 50, jitter: 0, offset: [3.5, 3.5], kinds: [{ kind: 3, weight: 1 }], where: [{ field: 'slope', from: 0.8 }] },
        { id: 4, roads: [5], sides: 0, spacing: 6, jitter: 0.2, keep: 0.8, offset: [0.3, 0.5], kinds: [{ kind: 0, weight: 1 }] },
    ],
    frontage: [
        { id: 11, roads: [0, 1], sides: 0, width: 70, jitter: 0.3, keep: [0.45, 1], where: [{ field: 'slope', from: 0.85 }],
            setback: [8, 16], depth: 60, sideGap: 6, approach: 3.5, kinds: [{ kind: 0, weight: 3 }, { kind: 1, weight: 1 }, { kind: 2, weight: 2 }],
            pad: { margin: 0.75, falloff: 4, step: 0.25, drop: 30, rise: 30 }, relief: 4, gap: 1 },
        // cottages along the lanes
        { id: 13, roads: [5], sides: 0, width: 45, jitter: 0.3, keep: [0.2, 0.9], setback: [6, 10], depth: 30, sideGap: 6, approach: 3, kinds: [{ kind: 2, weight: 1 }],
            pad: { margin: 0.75, falloff: 3, step: 0.25, drop: 6, rise: 6 }, relief: 3, gap: 1 },
    ],
    settlements: [{ id: 31, roads: [0, 1], spacing: 1800, jitter: 0.5, keep: 0.6, extent: [150, 250], lanes: 0, where: [{ field: 'slope', from: 0.7 }] }],
    // FS3's proposed rule (docs/city-design.md Results, decided 2026-12-06); the turn is 10° as a literal unit vector
    lanes: [{ id: 41, kind: 5, rank: 3, spacing: 100, jitter: 0.6, keep: 0.9, sides: 0, width: 4, falloff: 3, paint: 1, step: 8, length: 300,
        turn: [0.984807753012208, 0.17364817766693033], turns: 2, spread: 0.5, slope: 0.15, cost: { slope: 8, turn: 0.1, away: 0.5 }, clearance: 12,
        least: 48 }],                                   // Q11, decided 2026-12-06: no lane shorter than a cottage's lot or so
};

export function windingFixture(sites = SITES) {
    const L = HILLS.cellSize;
    const lines = [], reserves = [], stamps = [...HILLS_STAMPS], places = [];
    sites.forEach((site, n) => {
        places.push({ anchor: site, site: { id: 10 * n + 1, road: 100 + n, s: 1500, extent: 200, rule: 0 } }, { anchor: site, site: { id: 10 * n + 2, road: 100 + n, s: 4300, extent: 180, rule: 0 } });
        lines.push({ line: { id: 100 + n, rank: 0, kind: 0, anchor: site, width: 14, points: winding(0x5eed0001, 240, 60, 300, [20, 2950, -1900, 950]) } });
        lines.push({ line: { id: 200 + n, rank: 1, kind: 1, anchor: site, width: 8, points: new Float64Array([1250, 12, -1500, 1300, 13, -300, 1420, 15, 900]) } });
        const bend = [];
        for (let i = 0; i <= 12; i++) { const x = 60 + 240 * i, d = x - 1500; bend.push(x, 20, -1750 + d * d / 4000); }
        lines.push({ line: { id: 300 + n, rank: 2, kind: 2, anchor: site, width: 10, points: new Float64Array(bend), from: 1000 }, resample: 0.5 });
        reserves.push({ id: 1, anchor: site, shape: { kind: 'disc', x: 700, z: 120, radius: 25 }, gap: 2 });
        reserves.push({ id: 2, anchor: site, shape: { kind: 'rect', x: 1600, z: -900, half: [60, 8], axis: [0.6, 0.8] }, gap: 1.5 });
        reserves.push({ id: 3, anchor: site, shape: { kind: 'corridor', width: 6, points: [{ x: 300, z: -1900, y: 0 }, { x: 900, z: -400, y: 0 }, { x: 1000, z: 940, y: 0 }] }, gap: 1 });
    });
    return { name: 'winding', L, recipe: WINDING_RECIPE, seed: HILLS_SEED, groundRecipe: HILLS, groundStamps: stampSource(HILLS, stamps), lines, reserves, places,
        fields: { wet: (column, x, z) => x / L } };
}

// ---------------------------------------------------------------------------------------------------------------
// street

export const STREET_GROUND = { version: 1, cellSize: 512, finestLevel: 4, tileQuads: 32, base: 50, layers: [], materials: [] };
export const STREET_SEED = 0x51ee7001;

export const STREET_RECIPE = {
    format: 1, priority: 1000, maxRoadWidth: 16,
    // a row house; a wide house, which only a merged pair's frontage fits
    kinds: [{ width: 4.8, depth: 9, height: 9, door: 1.2 }, { width: 12, depth: 10, height: 10, door: -3 }],
    props: [{ radius: 0.15, height: 5 }, { radius: 0.1, height: 0.9 }, { radius: 0.6, height: 8 }],
    along: [
        { id: 7, roads: [0, 1], sides: 0, spacing: 30, jitter: 0, offset: [0.5, 0.5], kinds: [{ kind: 0, weight: 1 }] },
        { id: 8, roads: [0], sides: 1, spacing: 4, jitter: 0.1, offset: [0.25, 0.4], kinds: [{ kind: 1, weight: 1 }] },
        { id: 9, roads: [0], sides: -1, spacing: 9, jitter: 0.3, keep: 0.7, offset: [1.5, 2.5], kinds: [{ kind: 2, weight: 1 }], where: [{ field: 'height', from: 51 }] },
    ],
    frontage: [
        { id: 20, roads: [0], sides: 0, width: 11, jitter: 0.1, merge: 0.3, keep: [0.9, 1],
            setback: [3.5, 4.5], depth: 18, sideGap: 2.45, approach: 2, kinds: [{ kind: 0, weight: 3 }, { kind: 1, weight: 1 }],
            pad: { margin: 1.42, falloff: 1, step: 0.5, drop: 1, rise: 1.5 }, relief: 0.75, gap: 0 },
    ],
};

export function streetFixture(sites = SITES) {
    const L = STREET_GROUND.cellSize;
    const lines = [], reserves = [], stamps = [];
    const row = (x0, x1, z, step) => { const p = []; for (let x = x0; x <= x1; x += step) p.push(x, 50, z); return new Float64Array(p); };
    const col = (x, z0, z1, step) => { const p = []; for (let z = z0; z <= z1; z += step) p.push(x, 50, z); return new Float64Array(p); };
    sites.forEach((site, n) => {
        lines.push({ line: { id: 10 + n, rank: 0, kind: 0, anchor: site, width: 12, points: row(30, 1430, 100, 100) } });
        lines.push({ line: { id: 20 + n, rank: 0, kind: 0, anchor: site, width: 12, points: row(30, 1430, 260, 140) } });
        lines.push({ line: { id: 30 + n, rank: 1, kind: 1, anchor: site, width: 10, points: col(400, -500, 470, 97) } });
        lines.push({ line: { id: 40 + n, rank: 1, kind: 1, anchor: site, width: 10, points: col(900, -500, 470, 97) } });
        reserves.push({ id: 1, anchor: site, shape: { kind: 'rect', x: 650, z: 180, half: [30, 20], axis: [1, 0] }, gap: 1 });
        reserves.push({ id: 2, anchor: site, shape: { kind: 'disc', x: 1110, z: 116, radius: 5 }, gap: 1 });
        reserves.push({ id: 3, anchor: site, shape: { kind: 'corridor', width: 3, points: [{ x: 1210, z: 40, y: 0 }, { x: 1260, z: 330, y: 0 }] }, gap: 0.5 });
        stamps.push({ id: 1, priority: 0, anchor: site, shape: { kind: 'rect', x: 650, z: 180, half: [240, 120], axis: [1, 0] }, falloff: 20, op: 'flatten', amount: 52 });
    });
    return { name: 'street', L, recipe: STREET_RECIPE, seed: STREET_SEED, groundRecipe: STREET_GROUND, groundStamps: stampSource(STREET_GROUND, stamps), lines, reserves, fields: {} };
}

/** A fixture's layout, through the given entry (dist/city.js or a mutant's bundle). */
export function makeLayout(city, fx, options) {
    const pieces = fx.lines.flatMap(({ line, resample }) => city.roadFromPolyline(line, resample === undefined ? undefined : { resample }).pieces);
    const probe = new city.Layout({ recipe: fx.recipe, seed: fx.seed, ground: { recipe: fx.groundRecipe, stamps: fx.groundStamps }, roads: () => [], fields: fx.fields });
    const reach = probe.reach;
    return new city.Layout({
        recipe: fx.recipe, seed: fx.seed, ground: { recipe: fx.groundRecipe, stamps: fx.groundStamps },
        roads: roadSource(pieces, fx.L, reach), reserves: reserveSource(fx.reserves, fx.L, reach), fields: fx.fields,
        sites: siteSource(fx.places ?? [], fx.L, reach),
    }, options);
}

// ---------------------------------------------------------------------------------------------------------------
// bytes: little-endian, as the terrain's goldens

export function cellBytes(cell) {
    const out = [];
    const dv = new DataView(new ArrayBuffer(8));
    const f64 = v => { dv.setFloat64(0, v, true); for (let i = 0; i < 8; i++) out.push(dv.getUint8(i)); };
    const u32 = v => { dv.setUint32(0, v >>> 0, true); for (let i = 0; i < 4; i++) out.push(dv.getUint8(i)); };
    const i64 = v => { dv.setBigInt64(0, v, true); for (let i = 0; i < 8; i++) out.push(dv.getUint8(i)); };
    const road = k => { u32(k.road); if (k.lane) { u32(1); u32(k.lane.rule); u32(k.lane.side === 1 ? 0 : 1); f64(k.lane.j); } else u32(0); };
    u32(cell.buildings.length);
    for (const b of cell.buildings) {
        road(b.key.road); u32(b.key.side === 1 ? 0 : 1); u32(b.key.rule); f64(b.key.k);
        u32(b.kind); f64(b.x); f64(b.y); f64(b.z); f64(b.front[0]); f64(b.front[1]); f64(b.yaw[0]); f64(b.yaw[1]); u32(b.seed);
        f64(b.s[0]); f64(b.s[1]); f64(b.gate[0]); f64(b.gate[1]);
    }
    u32(cell.props.length);
    for (const p of cell.props) {
        road(p.key.road); u32(p.key.side === 1 ? 0 : 1); u32(p.key.rule); f64(p.key.k);
        u32(p.kind); f64(p.x); f64(p.y); f64(p.z); f64(p.front[0]); f64(p.front[1]); f64(p.yaw[0]); f64(p.yaw[1]); u32(p.seed);
    }
    u32(cell.lanes.length);
    for (const l of cell.lanes) {
        road(l.key); u32(l.rank); u32(l.kind); i64(l.anchor.x); i64(l.anchor.z); f64(l.step); f64(l.width);
        u32(l.points.length / 3);
        for (const v of l.points) f64(v);
    }
    return new Uint8Array(out);
}

/** A column's layout stamps (F2's pads, F3's lanes' beds and paints), every field. */
export function stampBytes(stamps) {
    const out = [];
    const dv = new DataView(new ArrayBuffer(8));
    const f64 = v => { dv.setFloat64(0, v, true); for (let i = 0; i < 8; i++) out.push(dv.getUint8(i)); };
    const u32 = v => { dv.setUint32(0, v >>> 0, true); for (let i = 0; i < 4; i++) out.push(dv.getUint8(i)); };
    const i64 = v => { dv.setBigInt64(0, v, true); for (let i = 0; i < 8; i++) out.push(dv.getUint8(i)); };
    u32(stamps.length);
    for (const s of stamps) {
        const sh = s.shape;
        u32(s.id); u32(s.priority); i64(s.anchor.x); i64(s.anchor.z);
        if (sh.kind === 'rect' && s.op === 'flatten') {
            u32(0);
            f64(sh.x); f64(sh.z); f64(sh.half[0]); f64(sh.half[1]); f64(sh.axis[0]); f64(sh.axis[1]);
        } else if (sh.kind === 'corridor' && (s.op === 'flatten' || s.op === 'paint')) {
            u32(s.op === 'flatten' ? 1 : 2); u32(sh.points.length); f64(sh.width);
            for (const p of sh.points) { f64(p.x); f64(p.z); f64(p.y); }
        } else throw new Error(`stampBytes: a ${sh.kind} ${s.op} stamp; the layout makes rect flattens and corridor flattens and paints`);
        f64(s.falloff); f64(s.amount);
    }
    return new Uint8Array(out);
}

/** The terrain's source for a fixture with its layout: the game's stamps, then the layout's (§6.7). */
export const joinedStamps = (fx, layout) => column => [...fx.groundStamps(column), ...layout.stamps(column)];

export function valueBytes(values) {
    const dv = new DataView(new ArrayBuffer(8 * values.length));
    values.forEach((v, i) => dv.setFloat64(8 * i, v, true));
    return new Uint8Array(dv.buffer);
}

/** Each column's records and stamps, bounds and covers on a 16 × 16 grid: what FH1 hashes and FH2 compares in every engine. */
export function columnValues(layout, column, L) {
    const cell = layout.cell(column);
    const [lo, hi] = layout.bounds(column);
    const covers = [];
    for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) covers.push(layout.covers(column, (i + 0.5) * L / 16, (j + 0.5) * L / 16));
    const a = cellBytes(cell), b = stampBytes(layout.stamps(column)), records = new Uint8Array(a.length + b.length);
    records.set(a); records.set(b, a.length);
    return { records, extra: valueBytes([lo, hi, ...covers]), count: cell.props.length, buildings: cell.buildings.length };
}
