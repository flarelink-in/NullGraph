// The layout (docs/city-design.md §5–§6.11). F1: roads and along-rules. F2: frontage lots, their buildings, the pads
// under them and their conflicts. F3: settlements along game roads, their density, lanes walked from them over h₀ and
// cut in one round, the lanes' beds, and lanes followed as roads. A column's records come from data within the reach
// alone: no decision travels along a road (K1, K12), and every candidate is computed in its own road's frame, so any
// column that computes it gets the same bytes.

import type { Column, Stamp, StampShape, StampSource, TerrainRecipe } from '../terrain/types';
import { sampleGradient, sampleHeight } from '../terrain/ground';
import { columnBounds } from '../terrain/bounds';
import { checkColumn, checkStamp, isCellAxis, stampExtent } from '../terrain/validate';
import { grouped } from '../terrain/exact';
import { moved, pointMeetsRect, pointRectD2, rectBox, rectMeetsRect, rectsOverlap, segSegD2, segmentMeetsRect, type Rect } from './geometry';
import { NO_SIDE, TAG, choose, gameRoadWords, laneRoadWords, placeHash, unit, weightTotal, type RoadWords } from './hash';
import { Lattice } from './lattice';
import { checkRoad, frameAt, pieceEnd, pieceFor, pointCount, pointSegmentD2 } from './road';
import type { AlongRule, Band, Building, Field, FrontageRule, Lane, LaneRule, LayoutCell, LayoutRecipe, Prop, Reserve, ReserveSource, Road, RoadKey, RoadSource, Site, SiteSource } from './types';
import { MM, checkLayoutRecipe, derive, growth, noiseRecipe, type Derived } from './validate';

const LAYOUT_IDS = 2147483648;          // 2^31: the layout's own stamp ids lie at and above it (§6.7)
const ID_BLOCK = 134217728;             // 2^27: a column's own stamps are numbered below it
const HEIGHT_LIMIT = 131072;            // 2^17 m: a pad's height, and the ground where it goes (§6.5)
const UNIT_TOP = 1 - 1 / 16777216;      // 1 − 2^−24
const SLACK = 0.01;                     // metres: culling only, never a decision
const COVER_BUCKET = 16;
const NO_STAMPS: StampSource = () => [];
const CORNERS: readonly (readonly [number, number])[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

type Box = readonly [number, number, number, number];

const colKey = (c: Column): string => `${c.x},${c.z}`;
const boxesMeet = (a: Box, b: Box): boolean => a[0] <= b[1] + SLACK && b[0] <= a[1] + SLACK && a[2] <= b[3] + SLACK && b[2] <= a[3] + SLACK;
const shift = (b: Box, sx: number, sz: number): Box => [b[0] + sx, b[1] + sx, b[2] + sz, b[3] + sz];

interface RoadGroup {
    readonly id: number;
    readonly rank: number;
    readonly kind: number;
    readonly width: number;
    readonly span: readonly [number, number];
    readonly words: RoadWords;
    /** Sorted by from. */
    readonly pieces: Road[];
    /** Its key, and its place in the road keys' order: (a game road 0 or a lane 1, the lane rule's index, side, j). */
    readonly key: RoadKey;
    readonly order: readonly [number, number, number, number];
    /** D(s): a game road's settlements' density; a lane's, D at its start on its origin road (F3). */
    dens: (s: number) => number;
}

/** A settlement on a game road (F3): its place along s, its half-length, its rule's index. */
interface Settlement { readonly c: number; readonly e: number; readonly rule: number }

/** A lane's start and its walk (F3), every point in its origin piece's anchor frame. */
interface Start {
    readonly li: number;
    readonly rule: LaneRule;
    readonly group: RoadGroup;
    readonly side: 1 | -1;
    readonly j: number;
    readonly piece: Road;
    /** The piece's anchor less the column's, times L. */
    readonly ox: number;
    readonly oz: number;
    readonly x: number;
    readonly z: number;
    readonly dx: number;
    readonly dz: number;
    /** D at c_j over every settlement of its road, for its lots. */
    readonly dens: number;
    walk?: Walk;
    cut?: number;
}
interface Walk {
    /** x, y, z a point, y the walked h₀. */
    readonly pts: Float64Array;
    readonly steps: number;
    /** Its box in its piece's frame. */
    readonly box: Box;
}

const keyOrder = (a: RoadGroup, b: RoadGroup): number =>
    a.id - b.id || a.order[0] - b.order[0] || a.order[1] - b.order[1] || a.order[2] - b.order[2] || a.order[3] - b.order[3];

/** bump(τ) (§6.11, F3): 1 to ½, 1 − smoothstep(2τ − 1) to 1, 0 beyond. */
function bump(t: number): number {
    if (t <= 0.5) return 1;
    if (t >= 1) return 0;
    const x = 2 * t - 1;
    return 1 - (x * x) * (3 - 2 * x);
}

interface Seg {
    readonly piece: Road;
    readonly i: number;
    /** The piece's anchor less the column's, times L: exact. */
    readonly ox: number;
    readonly oz: number;
    readonly half: number;
    /** Its box in the column's frame, for culling. */
    readonly box: Box;
}

interface GivenReserve {
    readonly r: Reserve;
    readonly ox: number;
    readonly oz: number;
    readonly box: Box;
}

/** A prop's place (F1). */
interface Cand {
    readonly index: number;
    readonly ri: number;
    readonly rule: AlongRule;
    readonly group: RoadGroup;
    readonly side: 1 | -1;
    readonly k: number;
    readonly piece: Road;
    readonly ox: number;
    readonly oz: number;
    /** In its piece's anchor frame. */
    readonly x: number;
    readonly z: number;
    /** In the column's frame: regions and grids only. */
    readonly kx: number;
    readonly kz: number;
    readonly kind: number;
    readonly r: number;
    readonly nx: number;
    readonly nz: number;
    own?: boolean;
    height?: number;
}

/** A lot and its building (F2): every shape in its piece's anchor frame (the piece that holds s_c). */
interface Lot {
    index: number;
    readonly fi: number;
    readonly rule: FrontageRule;
    readonly group: RoadGroup;
    readonly side: 1 | -1;
    /** Its key: k, or 2p for a merged pair. */
    readonly k: number;
    readonly s0: number;
    readonly s1: number;
    readonly piece: Road;
    readonly ox: number;
    readonly oz: number;
    /** p(s_c): x, the road's own height y_r, z; and t(s_c). */
    readonly px: number;
    readonly py: number;
    readonly pz: number;
    readonly tx: number;
    readonly tz: number;
    readonly kind: number;
    /** The box O, its reach O⁺, its approach Π (null when its door stands on its gate), its yard. */
    readonly O: Rect;
    readonly reach: Rect;
    readonly path: Rect | null;
    readonly yard: Rect;
    readonly gx: number;
    readonly gz: number;
    readonly fx: number;
    readonly fz: number;
    /** O⁺, Π and the yard, boxed in the column's frame: culling only. */
    readonly box: Box;
    own?: boolean;
    kept?: boolean;
    /** h₀ at its middle, read by its relief test, kept for its pad. */
    h0?: number;
}

/** A kept building reaching a column, in the column's frame: for covers. */
interface Near {
    readonly pad: Rect;
    readonly falloff: number;
    readonly yard: Rect;
    readonly path: Rect;
    readonly box: Box;
}

interface CellData {
    readonly cell: LayoutCell;
    readonly segs: readonly Seg[];
    /** Kept props whose discs reach the column: x, z in its frame, r. */
    readonly near: readonly (readonly [number, number, number])[];
    /** Kept buildings whose pad, yard or approach reaches the column. */
    readonly nearB: readonly Near[];
    /** Its own stamps: its lanes' beds and paints, then its buildings' pads (§6.7). */
    readonly pads: readonly Stamp[];
    buckets?: Map<number, number[]>;
}

/** A grid of indices by cell, for culling. */
class Grid {
    private readonly cells = new Map<string, number[]>();
    constructor(private readonly size: number) {}
    add(box: Box, id: number): void {
        const g = this.size;
        for (let i = Math.floor(box[0] / g); i <= Math.floor(box[1] / g); i++) {
            for (let j = Math.floor(box[2] / g); j <= Math.floor(box[3] / g); j++) {
                const key = `${i},${j}`;
                const list = this.cells.get(key);
                if (list) list.push(id); else this.cells.set(key, [id]);
            }
        }
    }
    at(x: number, z: number): readonly number[] {
        return this.atCell(Math.floor(x / this.size), Math.floor(z / this.size));
    }
    atCell(i: number, j: number): readonly number[] {
        return this.cells.get(`${i},${j}`) ?? [];
    }
    /** Every id in the cells a box meets, once each. */
    inBox(box: Box): number[] {
        const g = this.size, out = new Set<number>();
        for (let i = Math.floor((box[0] - SLACK) / g); i <= Math.floor((box[1] + SLACK) / g); i++) {
            for (let j = Math.floor((box[2] - SLACK) / g); j <= Math.floor((box[3] + SLACK) / g); j++) {
                for (const id of this.atCell(i, j)) out.add(id);
            }
        }
        return [...out];
    }
}

export class Layout {
    /** ϱ, metres (§6.9): every source answers for this distance around a column. */
    readonly reach: number;
    readonly stats = { columns: 0, candidates: 0, lots: 0, heights: 0, lanes: 0, steps: 0 };

    readonly #recipe: LayoutRecipe;
    readonly #seed: number;
    readonly #ground: TerrainRecipe;
    readonly #gameStamps: StampSource;
    readonly #roads: RoadSource;
    readonly #reserves?: ReserveSource;
    readonly #sites?: SiteSource;
    readonly #walks = new Map<string, Walk>();
    readonly #fields: Readonly<Record<string, Field>>;
    readonly #d: Derived;
    readonly #L: number;
    readonly #noises: readonly { readonly recipe: TerrainRecipe; readonly A: number }[];
    readonly #totals: readonly number[];
    readonly #cache = new Map<string, CellData>();
    readonly #cacheSize: number;
    readonly #checked = new Map<string, readonly Stamp[]>();
    readonly #bounds = new Map<string, readonly [number, number]>();
    readonly #groundBounds = new Map<string, readonly [number, number]>();
    readonly #stamps = new Map<string, readonly Stamp[]>();

    constructor(inputs: {
        readonly recipe: LayoutRecipe;
        readonly seed: number;
        readonly ground: { readonly recipe: TerrainRecipe; readonly stamps: StampSource };
        readonly roads: RoadSource;
        readonly reserves?: ReserveSource;
        readonly sites?: SiteSource;
        readonly fields?: Readonly<Record<string, Field>>;
    }, options?: { readonly cachedColumns?: number }) {
        const recipe = checkLayoutRecipe(inputs.recipe, inputs.ground.recipe);
        if (!Number.isInteger(inputs.seed) || inputs.seed < 0 || inputs.seed > 0xffffffff) throw new RangeError(`Layout: seed ${String(inputs.seed)} is not a u32.`);
        if (typeof inputs.roads !== 'function') throw new RangeError('Layout: roads must be a RoadSource, a function of a column.');
        this.#recipe = recipe;
        this.#seed = inputs.seed;
        this.#ground = inputs.ground.recipe;
        this.#L = inputs.ground.recipe.cellSize;
        this.#roads = inputs.roads;
        this.#reserves = inputs.reserves;
        this.#sites = inputs.sites;
        if (inputs.sites !== undefined && typeof inputs.sites !== 'function') throw new RangeError('Layout: sites must be a SiteSource, a function of a column.');
        this.#fields = inputs.fields ?? {};
        this.#d = derive(recipe);
        this.reach = this.#d.reach;
        this.#totals = recipe.along.map(a => weightTotal(a.kinds));
        this.#noises = (recipe.noises ?? []).map(n => {
            let A = 0, amp = 1;
            for (let o = 0; o < n.octaves; o++) { A = A + amp; amp = amp * n.gain; }
            return { recipe: noiseRecipe(inputs.ground.recipe, n), A };
        });
        const cached = options?.cachedColumns ?? 64;
        if (!Number.isInteger(cached) || cached < 1) throw new RangeError(`Layout: cachedColumns ${String(cached)} is not a positive integer.`);
        this.#cacheSize = cached;
        // a rule that names a field the layout lacks is refused here, before any work
        const own = ['height', 'slope', ...this.#noises.map((_, i) => `noise:${i}`)];
        for (const name of Object.keys(this.#fields)) {
            if (own.includes(name)) throw new RangeError(`Layout: the game's field '${name}' shadows the layout's own; name it otherwise.`);
            if (typeof this.#fields[name] !== 'function') throw new RangeError(`Layout: the game's field '${name}' is not a function of a column and a point.`);
        }
        const known = [...own, ...Object.keys(this.#fields)];
        const bands = (where: string, list: readonly Band[] | undefined): void => {
            for (const b of list ?? []) {
                if (!known.includes(b.field)) {
                    const game = Object.keys(this.#fields);
                    throw new RangeError(`Layout: ${where} bands on field '${b.field}'; the layout has ${own.join(', ')}`
                        + (game.length ? ` and the game's ${game.join(', ')}.` : ', and no game fields.'));
                }
            }
        };
        recipe.along.forEach((a, i) => bands(`along[${i}]`, a.where));
        recipe.frontage.forEach((f, i) => bands(`frontage[${i}]`, f.where));
        (recipe.settlements ?? []).forEach((s, i) => bands(`settlements[${i}]`, s.where));
        const stamps = inputs.ground.stamps;
        this.#gameStamps = (column: Column) => this.#checkedStamps(stamps, column);
    }

    /** The column's records: buildings (F2), props (F1) and the lanes that start in it (F3), each in precedence order. */
    cell(column: Column): LayoutCell {
        return this.#data(column).cell;
    }

    /**
     * The layout's stamps whose reach meets the column grown by the terrain's halo, L/N: the lanes' beds and the pads of
     * the 3 × 3 columns around it, by owner (z, then x) and place (§6.7). The game's own source for the column is read for its checks.
     * Join the two for the terrain: `(κ) => [...game(κ), ...layout.stamps(κ)]`.
     */
    stamps(column: Column): readonly Stamp[] {
        checkColumn('Layout.stamps', column);
        const key = colKey(column);
        const hit = this.#stamps.get(key);
        if (hit) return hit;
        this.#gameStamps(column);
        const L = this.#L, h = L / this.#ground.tileQuads, out: Stamp[] = [];
        if (this.#recipe.frontage.length > 0 || (this.#recipe.lanes?.length ?? 0) > 0) {
            for (let dz = -1n; dz <= 1n; dz++) {
                for (let dx = -1n; dx <= 1n; dx++) {
                    const owner = { x: column.x + dx, z: column.z + dz };
                    if (!isCellAxis(owner.x) || !isCellAxis(owner.z)) continue;
                    const sx = Number(dx) * L, sz = Number(dz) * L;
                    for (const st of this.#data(owner).pads) {
                        const e = stampExtent(st);
                        if (e[0] + sx <= L + h && e[1] + sx >= -h && e[2] + sz <= L + h && e[3] + sz >= -h) out.push(st);
                    }
                }
            }
        }
        if (this.#stamps.size >= 4 * this.#cacheSize) this.#stamps.delete(this.#stamps.keys().next().value as string);
        this.#stamps.set(key, out);
        return out;
    }

    /** 4 a pad, 2 a road, 3 a prop, 1 a yard or approach, 0 open (§6.10). A field for scatter's bands. */
    covers(column: Column, x: number, z: number): number {
        const data = this.#data(column), L = this.#L;
        if (!Number.isFinite(x) || !Number.isFinite(z)) throw new RangeError(`Layout.covers: (${x}, ${z}) is not a finite point.`);
        const nSeg = data.segs.length, nNear = data.near.length, nb = nSeg + nNear;
        let ids: readonly number[];
        if (x >= 0 && x < L && z >= 0 && z < L) {
            const B = L / COVER_BUCKET;
            data.buckets ??= this.#coverBuckets(data);
            ids = data.buckets.get(Math.floor(x / COVER_BUCKET) + Math.floor(z / COVER_BUCKET) * B) ?? [];
        } else {
            ids = [...data.segs.map((_, i) => i), ...data.near.map((_, i) => nSeg + i), ...data.nearB.map((_, i) => nb + i)];
        }
        const buildings = ids.filter(i => i >= nb).map(i => data.nearB[i - nb]);
        for (const b of buildings) {
            const d2 = pointRectD2(x, z, b.pad);
            if (d2 === 0 || d2 < b.falloff * b.falloff) return 4;
        }
        for (const i of ids) {
            if (i >= nSeg) continue;
            const s = data.segs[i], P = s.piece.points, a = 3 * s.i;
            if (pointSegmentD2(x, z, P[a] + s.ox, P[a + 2] + s.oz, P[a + 3] + s.ox, P[a + 5] + s.oz) < s.half * s.half) return 2;
        }
        for (const i of ids) {
            if (i < nSeg || i >= nb) continue;
            const [px, pz, r] = data.near[i - nSeg];
            const dx = x - px, dz = z - pz;
            if (dx * dx + dz * dz < r * r) return 3;
        }
        for (const b of buildings) if (pointRectD2(x, z, b.yard) === 0 || pointRectD2(x, z, b.path) === 0) return 1;
        return 0;
    }

    /** [lo, hi] over every record's vertical extent in the column (K4), made without a candidate (§6.11). */
    bounds(column: Column): readonly [number, number] {
        checkColumn('Layout.bounds', column);
        const key = colKey(column);
        let b = this.#bounds.get(key);
        if (!b) {
            const [lo, hi] = this.#ground0(column), d = this.#d;
            const lanes = (this.#recipe.lanes?.length ?? 0) > 0, frontage = this.#recipe.frontage.length > 0;
            let lo1 = lo, hi1 = hi;
            if (frontage) {
                let rlo = Infinity, rhi = -Infinity;
                for (const p of this.#roads(column)) {
                    checkRoad(p);
                    for (let i = 1; i < p.points.length; i += 3) { rlo = Math.min(rlo, p.points[i]); rhi = Math.max(rhi, p.points[i]); }
                }
                lo1 = Math.min(lo, rlo - d.drop); hi1 = Math.max(hi, rhi + d.rise);
            }
            const H = frontage ? Math.max(d.kindHeight, d.propHeight) : d.propHeight;
            if (lanes) {
                // F3: every lane, and every lot on a lane, reaching κ starts within ℓ + a + r_b of it, and a lane's
                // heights lie within σ = slope·length of h₀ at its start (§6.11)
                const L = this.#L, m = BigInt(Math.ceil((d.lane + d.along + d.buildingReach) / L));
                let glo = Infinity, ghi = -Infinity;
                for (let dz = -m; dz <= m; dz++) {
                    for (let dx = -m; dx <= m; dx++) {
                        const c = { x: column.x + dx, z: column.z + dz };
                        if (!isCellAxis(c.x) || !isCellAxis(c.z)) continue;
                        const g = this.#ground0(c);
                        glo = Math.min(glo, g[0]); ghi = Math.max(ghi, g[1]);
                    }
                }
                b = [Math.min(lo1, glo - d.climb - d.drop) - d.step / 2 - MM, Math.max(hi1, ghi + d.climb + d.rise) + d.step / 2 + H + MM];
            } else if (frontage) b = [lo1 - d.step / 2 - MM, hi1 + d.step / 2 + H + MM];
            else b = [lo, hi + d.propHeight];
            if (this.#bounds.size >= 4 * this.#cacheSize) this.#bounds.delete(this.#bounds.keys().next().value as string);
            this.#bounds.set(key, b);
        }
        return b;
    }

    /** Whether the layout's records may pass through cell (column, y): false where no road is given. */
    cellMayHoldLayout(column: Column, y: bigint): boolean {
        checkColumn('Layout.cellMayHoldLayout', column);
        if (typeof y !== 'bigint' || !isCellAxis(y)) throw new RangeError(`Layout.cellMayHoldLayout: y ${String(y)} is not a cell's vertical axis (a bigint in the signed 64-bit range).`);
        if (this.#roads(column).length === 0) return false;
        const [lo, hi] = this.bounds(column), L = this.#L;
        return y >= BigInt(Math.floor(lo / L)) && y <= BigInt(Math.floor(hi / L));
    }

    // -----------------------------------------------------------------------------------------------------------

    #checkedStamps(source: StampSource, column: Column): readonly Stamp[] {
        const key = colKey(column);
        const hit = this.#checked.get(key);
        if (hit) return hit;
        const list = source(column), p = this.#recipe.priority;
        for (const st of list) {
            if (st.priority >= p) {
                throw new RangeError(`Layout: the game's stamp ${st.id} in column (${column.x}, ${column.z}) has priority ${grouped(st.priority)}, not below the layout's ${grouped(p)}; lower it, or raise recipe.priority.`);
            }
            if (st.id >= LAYOUT_IDS) throw new RangeError(`Layout: the game's stamp ${st.id} in column (${column.x}, ${column.z}) uses the layout's ids, 2^31 and above.`);
        }
        if (this.#checked.size >= 4 * this.#cacheSize) this.#checked.delete(this.#checked.keys().next().value as string);
        this.#checked.set(key, list);
        return list;
    }

    /** The ground's own columnBounds, the game's stamps included (h₀'s). */
    #ground0(column: Column): readonly [number, number] {
        const key = colKey(column);
        let b = this.#groundBounds.get(key);
        if (!b) {
            b = columnBounds(this.#ground, this.#gameStamps, column);
            if (this.#groundBounds.size >= 4 * this.#cacheSize) this.#groundBounds.delete(this.#groundBounds.keys().next().value as string);
            this.#groundBounds.set(key, b);
        }
        return b;
    }

    #data(column: Column): CellData {
        checkColumn('Layout.cell', column);
        const key = colKey(column);
        const hit = this.#cache.get(key);
        if (hit) { this.#cache.delete(key); this.#cache.set(key, hit); return hit; }
        const data = this.#make(column);
        if (this.#cache.size >= this.#cacheSize) this.#cache.delete(this.#cache.keys().next().value as string);
        this.#cache.set(key, data);
        return data;
    }

    /** The pieces given a column, checked and grouped by road. */
    #given(column: Column): { groups: RoadGroup[]; segs: Seg[] } {
        const L = this.#L, W = this.#recipe.maxRoadWidth;
        const byId = new Map<number, Road[]>();
        let points = 0;
        for (const p of this.#roads(column)) {
            checkRoad(p);
            if (p.width > W) throw new RangeError(`Road ${p.id}: width ${p.width} m is above the recipe's maxRoadWidth, ${W} m.`);
            const list = byId.get(p.id);
            if (list) list.push(p); else byId.set(p.id, [p]);
            points += pointCount(p);
        }
        if (points > this.#d.caps.roads) {
            throw new RangeError(`Layout.cell: column (${column.x}, ${column.z}) is given ${grouped(points)} road points, above caps.roads (${grouped(this.#d.caps.roads)}); give fewer pieces or raise the cap.`);
        }
        const groups: RoadGroup[] = [];
        const segs: Seg[] = [];
        for (const id of [...byId.keys()].sort((a, b) => a - b)) {
            const all = byId.get(id)!.slice().sort((a, b) => a.from - b.from);
            const pieces: Road[] = [];
            for (const p of all) {
                const q = pieces[pieces.length - 1];
                if (q && samePiece(p, q)) continue;     // the same piece given twice: a superset, harmless
                if (q) {
                    for (const [name, a, b] of [['span', `[${q.span[0]}, ${q.span[1]}]`, `[${p.span[0]}, ${p.span[1]}]`], ['rank', q.rank, p.rank], ['kind', q.kind, p.kind], ['width', q.width, p.width]] as const) {
                        if (a !== b) throw new RangeError(`RoadSource: road ${id}'s pieces give two ${name}s, ${a} and ${b}.`);
                    }
                    if (p.from < pieceEnd(q)) throw new RangeError(`RoadSource: road ${id}'s pieces overlap in s: [${q.from}, ${pieceEnd(q)}] and [${p.from}, ${pieceEnd(p)}].`);
                }
                pieces.push(p);
            }
            const head = pieces[0];
            const group: RoadGroup = { id, rank: head.rank, kind: head.kind, width: head.width, span: head.span, words: gameRoadWords(id), pieces,
                key: { road: id }, order: [0, 0, 0, 0], dens: () => 0 };
            groups.push(group);
            for (const p of pieces) {
                const ox = Number(p.anchor.x - column.x) * L, oz = Number(p.anchor.z - column.z) * L, P = p.points, half = p.width / 2;
                for (let i = 0; i + 1 < pointCount(p); i++) {
                    const a = 3 * i;
                    const x0 = Math.min(P[a], P[a + 3]) + ox, x1 = Math.max(P[a], P[a + 3]) + ox;
                    const z0 = Math.min(P[a + 2], P[a + 5]) + oz, z1 = Math.max(P[a + 2], P[a + 5]) + oz;
                    segs.push({ piece: p, i, ox, oz, half, box: [x0 - half, x1 + half, z0 - half, z1 + half] });
                }
            }
        }
        return { groups, segs };
    }

    #givenReserves(column: Column): GivenReserve[] {
        if (!this.#reserves) return [];
        const L = this.#L, out: GivenReserve[] = [];
        for (const r of this.#reserves(column)) {
            if (r?.shape?.kind !== 'disc' && r?.shape?.kind !== 'rect' && r?.shape?.kind !== 'corridor') {
                throw new RangeError(`ReserveSource: reserve ${String(r?.id)}'s shape is not a disc, a rect or a corridor.`);
            }
            if (!Number.isFinite(r.gap) || r.gap < 0) throw new RangeError(`ReserveSource: reserve ${r.id}: gap ${String(r.gap)} is not a number of metres ≥ 0.`);
            try { checkStamp({ id: r.id, priority: 0, anchor: r.anchor, shape: r.shape, falloff: 0, op: 'set', amount: 0 }); }
            catch (e) { throw new RangeError(`ReserveSource: reserve ${String(r.id)}: ${(e as Error).message}`); }
            const ox = Number(r.anchor.x - column.x) * L, oz = Number(r.anchor.z - column.z) * L;
            out.push({ r, ox, oz, box: shapeBox(r.shape, r.gap, ox, oz) });
        }
        return out;
    }

    #make(column: Column): CellData {
        const L = this.#L, recipe = this.#recipe, seed = this.#seed, rp = this.#d.propRadius;
        const given = this.#given(column);
        const reserves = this.#givenReserves(column);

        // F3 first: settlements give the game roads their density; lanes, walked over h₀ and cut in one round, join
        // the roads that lots and props follow and keep clear of
        const settled = this.#settle(column, given.groups, given.segs);
        const lanes = this.#lanes(column, given.groups, given.segs, reserves, settled);
        const groups = [...given.groups, ...lanes.groups];
        const segs = [...given.segs, ...lanes.segs];

        // F2 first: the lots, their buildings' own tests and their one round; props then read the kept buildings
        const lots = this.#lots(column, groups);
        const segBoxes = new Grid(32);
        if (lots.length) segs.forEach((s, i) => segBoxes.add(s.box, i));
        const lotGrid = new Grid(Math.max(2 * this.#d.buildingReach, 16));
        lots.forEach((b, i) => lotGrid.add(b.box, i));
        const ownLot = (b: Lot): boolean => this.#ownLot(b, segs, segBoxes, reserves);
        const keptLot = (b: Lot): boolean => {
            if (b.kept !== undefined) return b.kept;
            b.kept = false;
            if (!ownLot(b)) return false;
            for (const o of lotGrid.inBox(b.box)) {
                if (o >= b.index) continue;
                const e = lots[o];
                if (boxesMeet(e.box, b.box) && lotsMeet(e, b) && ownLot(e)) return false;
            }
            b.kept = true;
            return true;
        };
        // a prop's disc against kept buildings' reaches and approaches, in the prop's road frame
        const byBuildings = lots.length === 0 ? null : (c: Cand): boolean => {
            const pb: Box = [c.kx - c.r, c.kx + c.r, c.kz - c.r, c.kz + c.r];
            for (const o of lotGrid.inBox(pb)) {
                const b = lots[o];
                if (!boxesMeet(b.box, pb)) continue;
                const sx = b.ox - c.ox, sz = b.oz - c.oz;
                if ((pointMeetsRect(c.x, c.z, c.r, moved(b.reach, sx, sz)) || (b.path !== null && pointMeetsRect(c.x, c.z, c.r, moved(b.path, sx, sz)))) && keptLot(b)) return true;
            }
            return false;
        };

        const segGrid = new Grid(32);
        segs.forEach((s, i) => segGrid.add([s.box[0] - rp - SLACK, s.box[1] + rp + SLACK, s.box[2] - rp - SLACK, s.box[3] + rp + SLACK], i));

        // the candidates: every place whose prop stands within the column grown by 3·r_p (its keep needs the props
        // within 2·r_p of those within r_p, for covers); the cap counts those within 2·r_p, before any read
        const e3 = 3 * rp, e2 = 2 * rp;
        const cands: Cand[] = [];
        let counted = 0;
        const F = new Float64Array(5);
        recipe.along.forEach((rule, ri) => {
            const sides: (1 | -1)[] = rule.sides === 0 ? [1, -1] : [rule.sides];
            const total = this.#totals[ri];
            for (const g of groups) {
                if (!rule.roads.includes(g.kind)) continue;
                const lat = new Lattice(seed, TAG.ALONG_BREAK, rule.id, g.words, rule.spacing, rule.jitter);
                const rho0 = g.width / 2 + rule.offset[0], rho1 = g.width / 2 + rule.offset[1];
                const seen = new Set<string>();
                for (const p of g.pieces) {
                    const ox = Number(p.anchor.x - column.x) * L, oz = Number(p.anchor.z - column.z) * L, P = p.points;
                    for (let i = 0; i + 1 < pointCount(p); i++) {
                        const a = 3 * i;
                        const ax = P[a] + ox, az = P[a + 2] + oz, bx = P[a + 3] + ox, bz = P[a + 5] + oz;
                        const dx = bx - ax, dz = bz - az, l = Math.sqrt(dx * dx + dz * dz), nx = -dz / l, nz = dx / l;
                        for (const side of sides) {
                            const xs = [ax + side * rho0 * nx, ax + side * rho1 * nx, bx + side * rho0 * nx, bx + side * rho1 * nx];
                            const zs = [az + side * rho0 * nz, az + side * rho1 * nz, bz + side * rho0 * nz, bz + side * rho1 * nz];
                            if (Math.max(...xs) + 1 < -e3 || Math.min(...xs) - 1 > L + e3 || Math.max(...zs) + 1 < -e3 || Math.min(...zs) - 1 > L + e3) continue;
                            const s0 = p.from + i * p.step, s1 = p.from + (i + 1) * p.step;
                            for (let k = lat.index(s0) - 1, kEnd = lat.index(s1) + 1; k <= kEnd; k++) {
                                const key = `${side}:${k}`;
                                if (seen.has(key)) continue;
                                seen.add(key);
                                const c = lat.c(k);
                                if (c < g.span[0] || c > g.span[1]) continue;
                                const pc = pieceFor(g.pieces, c);
                                if (!pc) continue;
                                frameAt(pc, c, F);
                                const sw = side === 1 ? 0 : 1;
                                const kind = rule.kinds[choose(unit(placeHash(seed, TAG.ALONG_KIND, rule.id, g.words, sw, k)), rule.kinds, total)].kind;
                                const off = (g.width / 2 + rule.offset[0]) + unit(placeHash(seed, TAG.ALONG_OFFSET, rule.id, g.words, sw, k)) * (rule.offset[1] - rule.offset[0]);
                                const fnx = -F[4], fnz = F[3];
                                const x = F[0] + (side * off) * fnx, z = F[2] + (side * off) * fnz;
                                // a place whose owner column lies outside the signed 64-bit range is no candidate (§6.11)
                                if (!isCellAxis(pc.anchor.x + BigInt(Math.floor(x / L))) || !isCellAxis(pc.anchor.z + BigInt(Math.floor(z / L)))) continue;
                                const pox = Number(pc.anchor.x - column.x) * L, poz = Number(pc.anchor.z - column.z) * L;
                                const kx = x + pox, kz = z + poz;
                                if (kx < -e3 || kx > L + e3 || kz < -e3 || kz > L + e3) continue;
                                if (kx >= -e2 && kx <= L + e2 && kz >= -e2 && kz <= L + e2) counted++;
                                cands.push({ index: 0, ri, rule, group: g, side, k, piece: pc, ox: pox, oz: poz, x, z, kx, kz, kind, r: recipe.props[kind].radius, nx: fnx, nz: fnz });
                            }
                        }
                    }
                }
            }
        });
        if (counted > this.#d.caps.props) {
            throw new RangeError(`Layout.cell: column (${column.x}, ${column.z}) has ${grouped(counted)} prop candidates, above caps.props (${grouped(this.#d.caps.props)}); thin the rules or raise the cap.`);
        }
        this.stats.columns++;
        this.stats.candidates += counted;

        // precedence: (the rule's index, road rank, road key, side: right first, k)
        cands.sort((a, b) => a.ri - b.ri || a.group.rank - b.group.rank || keyOrder(a.group, b.group) || b.side - a.side || a.k - b.k);
        cands.forEach((c, i) => { (c as { index: number }).index = i; });
        const gs = Math.max(2 * rp + SLACK, 1);
        const grid = new Grid(gs);
        cands.forEach((c, i) => grid.add([c.kx, c.kx, c.kz, c.kz], i));

        const own = (c: Cand): boolean => this.#own(c, segs, segGrid, reserves, byBuildings);
        const kept = (c: Cand): boolean => {
            if (!own(c)) return false;
            const ci = Math.floor(c.kx / gs), cj = Math.floor(c.kz / gs);
            for (let i = ci - 1; i <= ci + 1; i++) {
                for (let j = cj - 1; j <= cj + 1; j++) {
                    for (const o of grid.atCell(i, j)) {
                        if (o >= c.index) continue;
                        const e = cands[o];
                        // in the later one's road frame
                        const ex = e.x + (e.ox - c.ox), ez = e.z + (e.oz - c.oz);
                        const dx = ex - c.x, dz = ez - c.z, rr = e.r + c.r;
                        if (dx * dx + dz * dz < rr * rr && own(e)) return false;
                    }
                }
            }
            return true;
        };

        // buildings: the column's own kept ones, its records and pads; and every kept one reaching it, for covers
        const buildings: Building[] = [];
        const code = 3 * Number(((column.x % 3n) + 3n) % 3n) + Number(((column.z % 3n) + 3n) % 3n);
        const pads: Stamp[] = [];
        for (const lane of lanes.own) {
            const rule = lane.rule, P = lane.record.points, points: { x: number; z: number; y: number }[] = [];
            for (let i = 0; i < P.length; i += 3) points.push({ x: P[i], z: P[i + 2], y: P[i + 1] });
            const shape: StampShape = { kind: 'corridor', points, width: rule.width };
            pads.push({ id: LAYOUT_IDS + code * ID_BLOCK + pads.length, priority: recipe.priority, anchor: lane.record.anchor, shape, falloff: rule.falloff, op: 'flatten', amount: 0 });
            if (rule.paint !== undefined) pads.push({ id: LAYOUT_IDS + code * ID_BLOCK + pads.length, priority: recipe.priority, anchor: lane.record.anchor, shape, falloff: rule.falloff, op: 'paint', amount: rule.paint });
        }
        const nearB: Near[] = [];
        const square: Box = [0, L, 0, L];
        for (const b of lots) {
            if (!boxesMeet(b.box, square) || !keptLot(b)) continue;
            const pad = b.rule.pad, sx = b.ox, sz = b.oz;
            const pr: Rect = { cx: b.O.cx + sx, cz: b.O.cz + sz, ax: b.tx, az: b.tz, hx: b.O.hx + pad.margin, hz: b.O.hz + pad.margin };
            nearB.push({ pad: pr, falloff: pad.falloff, yard: moved(b.yard, sx, sz), path: moved(b.path!, sx, sz), box: b.box });
            const fx = Math.floor(b.O.cx / L), fz = Math.floor(b.O.cz / L);
            const owner = { x: b.piece.anchor.x + BigInt(fx), z: b.piece.anchor.z + BigInt(fz) };
            if (owner.x !== column.x || owner.z !== column.z) continue;
            const x = b.O.cx - fx * L, z = b.O.cz - fz * L;
            const y = this.#padHeight(b, owner, x, z);
            const sw = b.side === 1 ? 0 : 1;
            const qy = (b.fx < 0 ? -1 : 1) * Math.sqrt(Math.max(0, (1 - b.fz) / 2)), qw = Math.sqrt(Math.max(0, (1 + b.fz) / 2));
            buildings.push({
                key: { road: b.group.key, side: b.side, rule: b.rule.id, k: b.k },
                kind: b.kind, x, y, z, front: [b.fx, b.fz], yaw: [qy, qw],
                seed: placeHash(seed, TAG.FRONT_SEED, b.rule.id, b.group.words, sw, b.k),
                s: [b.s0, b.s1], gate: [b.gx - fx * L, b.gz - fz * L],
            });
            pads.push({
                id: LAYOUT_IDS + code * ID_BLOCK + pads.length, priority: recipe.priority + 1, anchor: owner,
                shape: { kind: 'rect', x, z, half: [b.O.hx + pad.margin, b.O.hz + pad.margin], axis: [b.tx, b.tz] },
                falloff: pad.falloff, op: 'flatten', amount: y,
            });
        }

        const props: Prop[] = [];
        const near: (readonly [number, number, number])[] = [];
        for (const c of cands) {
            const inNear = c.kx > -c.r && c.kx < L + c.r && c.kz > -c.r && c.kz < L + c.r;
            if (!inNear || !kept(c)) continue;
            near.push([c.kx, c.kz, c.r]);
            const o = this.#owner(c);
            if (o.column.x !== column.x || o.column.z !== column.z) continue;
            const sw = c.side === 1 ? 0 : 1;
            const y = c.height ?? (c.height = this.#height(o.column, o.x, o.z));
            const fx = -c.side * c.nx, fz = -c.side * c.nz;
            const qy = (fx < 0 ? -1 : 1) * Math.sqrt(Math.max(0, (1 - fz) / 2)), qw = Math.sqrt(Math.max(0, (1 + fz) / 2));
            props.push({
                key: { road: c.group.key, side: c.side, rule: c.rule.id, k: c.k },
                kind: c.kind, x: o.x, y, z: o.z, front: [fx, fz], yaw: [qy, qw],
                seed: placeHash(seed, TAG.ALONG_SEED, c.rule.id, c.group.words, sw, c.k),
            });
        }
        return { cell: { column, buildings, props, lanes: lanes.own.map(l => l.record) }, segs, near, nearB, pads };
    }

    /** The region a column's lanes matter in, E₁ (§6.11, F3's "What a column walks"). */
    #e1(): number {
        const d = this.#d;
        return (4 * d.propRadius + 3 * d.buildingReach) + Math.max(d.buildingReach, d.along) + this.#recipe.maxRoadWidth / 2;
    }

    /** The game's sites given the column, checked (§6.11, F3). */
    #siteList(column: Column): Site[] {
        if (!this.#sites) return [];
        const rules = this.#recipe.settlements ?? [], E = this.#d.extent, byId = new Map<number, Site>();
        for (const s of this.#sites(column)) {
            const where = `SiteSource: site ${String(s?.id)}`;
            if (!Number.isInteger(s?.id) || s.id < 0 || s.id > 0xffffffff) throw new RangeError(`${where}: id is not a u32.`);
            if (!Number.isInteger(s.road) || s.road < 0 || s.road > 0xffffffff) throw new RangeError(`${where}: road ${String(s.road)} is not a u32.`);
            if (!Number.isFinite(s.s)) throw new RangeError(`${where}: s ${String(s.s)} is not finite.`);
            if (!Number.isInteger(s.rule) || s.rule < 0 || s.rule >= rules.length) throw new RangeError(`${where}: rule ${String(s.rule)} names no settlement rule; the recipe has ${rules.length}.`);
            if (!Number.isFinite(s.extent) || !(s.extent > 0 && s.extent <= E)) {
                throw new RangeError(`${where}: extent ${String(s.extent)} m is not in (0, ${E}], the settlement rules' largest half-length, which the reach counts.`);
            }
            const seen = byId.get(s.id);
            if (seen && (seen.road !== s.road || seen.s !== s.s || seen.rule !== s.rule || seen.extent !== s.extent)) throw new RangeError(`SiteSource: site ${s.id} is given with two sets of data.`);
            byId.set(s.id, s);
        }
        return [...byId.values()];
    }

    /**
     * Each game road's settlements: its sites, and the generated ones no site suppresses (§6.11, F3). The places
     * evaluated are those of the given segments within E₁ + 3·ℓ + c + 3·e of the column; the cap counts them first.
     */
    #settle(column: Column, groups: readonly RoadGroup[], segs: readonly Seg[]): Map<RoadGroup, Settlement[]> {
        const out = new Map<RoadGroup, Settlement[]>();
        const rules = this.#recipe.settlements ?? [];
        if (rules.length === 0) return out;
        const L = this.#L, d = this.#d, seed = this.#seed, E = this.#e1() + 3 * d.lane + d.clearance + 3 * d.extent;
        const sites = this.#siteList(column);
        const work: { ri: number; g: RoadGroup; lat: Lattice; ks: Set<number> }[] = [];
        let counted = 0;
        rules.forEach((rule, ri) => {
            for (const g of groups) {
                if (!rule.roads.includes(g.kind)) continue;
                const lat = new Lattice(seed, TAG.SETTLE_BREAK, rule.id, g.words, rule.spacing, rule.jitter), ks = new Set<number>();
                for (const s of segs) {
                    if (s.piece.id !== g.id || s.box[1] + s.half < -E || s.box[0] - s.half > L + E || s.box[3] + s.half < -E || s.box[2] - s.half > L + E) continue;
                    const s0 = s.piece.from + s.i * s.piece.step, s1 = s.piece.from + (s.i + 1) * s.piece.step;
                    for (let k = lat.index(s0) - 1, kEnd = lat.index(s1) + 1; k <= kEnd; k++) ks.add(k);
                }
                counted += ks.size;
                work.push({ ri, g, lat, ks });
            }
        });
        if (counted > d.caps.settlements) {
            throw new RangeError(`Layout.cell: column (${column.x}, ${column.z}) has ${grouped(counted)} settlement candidates, above caps.settlements (${grouped(d.caps.settlements)}); thin the rules or raise the cap.`);
        }
        const F = new Float64Array(5);
        for (const g of groups) {
            const own = sites.filter(s => s.road === g.id).map(s => ({ c: s.s, e: s.extent, rule: s.rule }));
            out.set(g, own);
        }
        for (const { ri, g, lat, ks } of work) {
            const rule = rules[ri], list = out.get(g)!, own = sites.filter(s => s.road === g.id).map(s => ({ c: s.s, e: s.extent }));
            for (const k of [...ks].sort((a, b) => a - b)) {
                const c = lat.c(k);
                if (c < g.span[0] || c > g.span[1]) continue;
                const pc = pieceFor(g.pieces, c);
                if (!pc) continue;
                if (!(unit(placeHash(seed, TAG.SETTLE_KEEP, rule.id, g.words, NO_SIDE, k)) < rule.keep)) continue;
                const e = rule.extent[0] + unit(placeHash(seed, TAG.SETTLE_EXTENT, rule.id, g.words, NO_SIDE, k)) * (rule.extent[1] - rule.extent[0]);
                if (own.some(s => Math.abs(c - s.c) < e + s.e)) continue;
                if (rule.where?.length) {
                    frameAt(pc, c, F);
                    const fx = Math.floor(F[0] / L), fz = Math.floor(F[2] / L);
                    const col = { x: pc.anchor.x + BigInt(fx), z: pc.anchor.z + BigInt(fz) };
                    if (!isCellAxis(col.x) || !isCellAxis(col.z)) continue;
                    let ok = true;
                    for (const band of rule.where) {
                        const v = this.#fieldAt(band.field, col, F[0] - fx * L, F[2] - fz * L);
                        if ((band.from !== undefined && !(v >= band.from)) || (band.to !== undefined && !(v < band.to))) { ok = false; break; }
                    }
                    if (!ok) continue;
                }
                list.push({ c, e, rule: ri });
            }
        }
        for (const g of groups) {
            const list = out.get(g)!;
            if (list.length) g.dens = (s: number) => density(list, s, -1, rules);
        }
        return out;
    }

    /**
     * The lanes (§6.8, §6.11): starts within E₁ + 3·ℓ + c of the column walked, those within E₁ + ℓ cut in one round
     * against earlier walks, the kept ones that reach E₁ returned as roads, and the column's own as records.
     */
    #lanes(column: Column, groups: readonly RoadGroup[], gameSegs: readonly Seg[], reserves: readonly GivenReserve[], settled: Map<RoadGroup, Settlement[]>):
        { groups: RoadGroup[]; segs: Seg[]; own: { record: Lane; rule: LaneRule }[] } {
        const lanes = this.#recipe.lanes ?? [], rules = this.#recipe.settlements ?? [];
        const out = { groups: [] as RoadGroup[], segs: [] as Seg[], own: [] as { record: Lane; rule: LaneRule }[] };
        if (lanes.length === 0 || settled.size === 0) return out;
        const L = this.#L, d = this.#d, seed = this.#seed, E1 = this.#e1(), ell = d.lane, c = d.clearance;
        const eWalk = E1 + 3 * ell + c, eCut = E1 + ell, eCap = 3 * ell + c;
        const starts: Start[] = [];
        let counted = 0;
        const F = new Float64Array(5);
        lanes.forEach((rule, li) => {
            const sides: (1 | -1)[] = rule.sides === 0 ? [1, -1] : [rule.sides];
            for (const g of groups) {
                const list = settled.get(g);
                const named = list?.filter(s => rules[s.rule].lanes === li) ?? [];
                if (named.length === 0) continue;
                const lat = new Lattice(seed, TAG.LANE_BREAK, rule.id, g.words, rule.spacing, rule.jitter), js = new Set<number>();
                for (const s of named) for (let j = lat.index(s.c - s.e) - 1, jEnd = lat.index(s.c + s.e) + 1; j <= jEnd; j++) js.add(j);
                for (const j of [...js].sort((a, b) => a - b)) {
                    const cj = lat.c(j);
                    if (cj < g.span[0] || cj > g.span[1]) continue;
                    const pc = pieceFor(g.pieces, cj);
                    if (!pc) continue;
                    const Dl = density(named, cj, li, rules);
                    if (!(Dl > 0)) continue;
                    frameAt(pc, cj, F);
                    const nx = -F[4], nz = F[3], hw = g.width / 2;
                    const pox = Number(pc.anchor.x - column.x) * L, poz = Number(pc.anchor.z - column.z) * L;
                    for (const side of sides) {
                        const x = F[0] + (side * hw) * nx, z = F[2] + (side * hw) * nz, kx = x + pox, kz = z + poz;
                        if (kx < -eWalk || kx > L + eWalk || kz < -eWalk || kz > L + eWalk) continue;
                        if (!isCellAxis(pc.anchor.x + BigInt(Math.floor(x / L))) || !isCellAxis(pc.anchor.z + BigInt(Math.floor(z / L)))) continue;
                        if (!(unit(placeHash(seed, TAG.LANE_KEEP, rule.id, g.words, side === 1 ? 0 : 1, j)) < rule.keep * Dl)) continue;
                        if (kx >= -eCap && kx <= L + eCap && kz >= -eCap && kz <= L + eCap) counted++;
                        starts.push({ li, rule, group: g, side, j, piece: pc, ox: pox, oz: poz, x, z, dx: side * nx, dz: side * nz, dens: g.dens(cj) });
                    }
                }
            }
        });
        if (counted > d.caps.lanes) {
            throw new RangeError(`Layout.cell: column (${column.x}, ${column.z}) has ${grouped(counted)} lane starts, above caps.lanes (${grouped(d.caps.lanes)}); thin the rules or raise the cap.`);
        }
        // precedence: (origin road rank, origin road id, the lane rule's index, side: right first, j)
        starts.sort((a, b) => a.group.rank - b.group.rank || a.group.id - b.group.id || a.li - b.li || b.side - a.side || a.j - b.j);

        // the walks, each a function of data within the reach: kept between columns
        const stopGrid = new Grid(64), cw = c + this.#recipe.maxRoadWidth / 2;
        gameSegs.forEach((s, i) => stopGrid.add([s.box[0] - cw, s.box[1] + cw, s.box[2] - cw, s.box[3] + cw], i));
        for (const a of starts) a.walk = this.#walk(a, gameSegs, stopGrid, reserves);

        // the one round: a lane ends before its first segment within its clearance of an earlier own lane's whole walk
        const own = starts.filter(a => a.walk!.steps >= 2);
        const wgrid = new Grid(Math.max(64, 2 * ell));
        own.forEach((a, i) => wgrid.add(shift(a.walk!.box, a.ox, a.oz), i));
        const rank = new Map<Start, number>(starts.map((a, i) => [a, i]));
        for (const a of own) {
            const kb = shift(a.walk!.box, a.ox, a.oz);
            if (kb[1] < -eCut || kb[0] > L + eCut || kb[3] < -eCut || kb[2] > L + eCut) continue;
            const ia = rank.get(a)!, A = a.walk!.pts;
            const grown: Box = [kb[0] - cw, kb[1] + cw, kb[2] - cw, kb[3] + cw];
            const earlier = wgrid.inBox(grown).map(i => own[i]).filter(b => rank.get(b)! < ia && boxesMeet(shift(b.walk!.box, b.ox, b.oz), grown)).sort((p, q) => rank.get(p)! - rank.get(q)!);
            let m = a.walk!.steps;
            for (let i = 0; i < m; i++) {
                const ax0 = A[3 * i], az0 = A[3 * i + 2], ax1 = A[3 * i + 3], az1 = A[3 * i + 5];
                let hit = false;
                for (const b of earlier) {
                    const B = b.walk!.pts, sx = b.ox - a.ox, sz = b.oz - a.oz, r = a.rule.clearance + b.rule.width / 2, rr = r * r;
                    const bb = b.walk!.box;
                    if (Math.max(ax0, ax1) < bb[0] + sx - r || Math.min(ax0, ax1) > bb[1] + sx + r || Math.max(az0, az1) < bb[2] + sz - r || Math.min(az0, az1) > bb[3] + sz + r) continue;
                    for (let n = 0; n < b.walk!.steps; n++) {
                        if (segSegD2(ax0, az0, ax1, az1, B[3 * n] + sx, B[3 * n + 2] + sz, B[3 * n + 3] + sx, B[3 * n + 5] + sz) < rr) { hit = true; break; }
                    }
                    if (hit) break;
                }
                if (hit) { m = i; break; }
            }
            a.cut = m;
        }

        // the kept lanes: roads where they reach E₁, records where they start in the column
        for (const a of own) {
            const m = a.cut;
            if (m === undefined || m < 2 || m * a.rule.step < (a.rule.least ?? 0)) continue;     // its least length (Q11)
            const rule = a.rule, W = (rule.width + 2 * rule.falloff), A = a.walk!.pts;
            const fx = Math.floor(a.x / L), fz = Math.floor(a.z / L), owner = { x: a.piece.anchor.x + BigInt(fx), z: a.piece.anchor.z + BigInt(fz) };
            const P = new Float64Array(3 * (m + 1));
            for (let i = 0; i <= m; i++) {
                P[3 * i] = A[3 * i] - fx * L;
                P[3 * i + 2] = A[3 * i + 2] - fz * L;
                P[3 * i + 1] = i === 0 || i === m ? A[3 * i + 1] : (0.25 * A[3 * i - 2] + 0.5 * A[3 * i + 1]) + 0.25 * A[3 * i + 4];
            }
            const key: RoadKey = { road: a.group.id, lane: { rule: rule.id, side: a.side, j: a.j } };
            const span: [number, number] = [0, m * rule.step];
            const piece: Road = { id: a.group.id, rank: rule.rank, kind: rule.kind, anchor: owner, from: 0, step: rule.step, points: P, span, width: W };
            const ox = Number(owner.x - column.x) * L, oz = Number(owner.z - column.z) * L, half = W / 2;
            if (owner.x === column.x && owner.z === column.z) {
                out.own.push({ rule, record: { key, rank: rule.rank, kind: rule.kind, anchor: owner, step: rule.step, points: P, width: W } });
            }
            let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
            for (let i = 0; i <= m; i++) { x0 = Math.min(x0, P[3 * i]); x1 = Math.max(x1, P[3 * i]); z0 = Math.min(z0, P[3 * i + 2]); z1 = Math.max(z1, P[3 * i + 2]); }
            if (x1 + ox + half < -E1 || x0 + ox - half > L + E1 || z1 + oz + half < -E1 || z0 + oz - half > L + E1) continue;
            const dens = a.dens;
            out.groups.push({ id: a.group.id, rank: rule.rank, kind: rule.kind, width: W, span, words: laneRoadWords(a.group.id, rule.id, a.side, a.j), pieces: [piece],
                key, order: [1, a.li, a.side === 1 ? 0 : 1, a.j], dens: () => dens });
            for (let i = 0; i < m; i++) {
                const b = 3 * i;
                const sx0 = Math.min(P[b], P[b + 3]) + ox, sx1 = Math.max(P[b], P[b + 3]) + ox, sz0 = Math.min(P[b + 2], P[b + 5]) + oz, sz1 = Math.max(P[b + 2], P[b + 5]) + oz;
                out.segs.push({ piece, i, ox, oz, half, box: [sx0 - half, sx1 + half, sz0 - half, sz1 + half] });
            }
        }
        return out;
    }

    /** A start's walk over h₀, uncut by other lanes (§6.11, F3's "The walk"), in its piece's frame; cached by its key. */
    #walk(a: Start, gameSegs: readonly Seg[], stopGrid: Grid, reserves: readonly GivenReserve[]): Walk {
        const key = `${a.group.id}:${a.li}:${a.side}:${a.j}`;
        const hit = this.#walks.get(key);
        if (hit) return hit;
        const rule = a.rule, L = this.#L, step = rule.step, n = Math.floor(rule.length / step), T = rule.turns;
        const free = (rule.clearance + rule.width) / rule.spread, Rc = rule.turn[0], Rs = rule.turn[1], cost = rule.cost;
        const H = new Float64Array(2 * (2 * T + 1));
        let x = a.x, z = a.z, dx = a.dx, dz = a.dz, y = this.#heightIn(a.piece, x, z);
        const pts: number[] = [x, y, z];
        this.stats.lanes++;
        for (let k = 0; k < n; k++) {
            // the headings, outward from d, each product renormalized
            H[2 * T] = dx; H[2 * T + 1] = dz;
            let px = dx, pz = dz, mx = dx, mz = dz;
            for (let i = 1; i <= T; i++) {
                const ax = Rc * px - Rs * pz, az = Rs * px + Rc * pz, l = Math.sqrt(ax * ax + az * az);
                px = ax / l; pz = az / l; H[2 * (T + i)] = px; H[2 * (T + i) + 1] = pz;
                const bx = Rc * mx + Rs * mz, bz = Rc * mz - Rs * mx, q = Math.sqrt(bx * bx + bz * bz);
                mx = bx / q; mz = bz / q; H[2 * (T - i)] = mx; H[2 * (T - i) + 1] = mz;
            }
            let best = -1, bestCost = Infinity, bx = 0, bz = 0, by = 0;
            for (let c = 0; c <= 2 * T; c++) {
                const hx = H[2 * c], hz = H[2 * c + 1], away = hx * a.dx + hz * a.dz;
                if (away < rule.spread) continue;
                const qx = x + step * hx, qz = z + step * hz;
                if (!isCellAxis(a.piece.anchor.x + BigInt(Math.floor(qx / L))) || !isCellAxis(a.piece.anchor.z + BigInt(Math.floor(qz / L)))) continue;
                const qy = this.#heightIn(a.piece, qx, qz), g = Math.abs(qy - y) / step;
                if (g > rule.slope) continue;
                const v = (cost.slope * g + cost.turn * Math.abs(c - T)) - cost.away * away;
                if (v < bestCost) { bestCost = v; best = c; bx = qx; bz = qz; by = qy; }
            }
            if (best < 0) break;
            if (this.#stops(a, k * step >= free, x, z, bx, bz, gameSegs, stopGrid, reserves)) break;
            x = bx; z = bz; y = by; dx = H[2 * best]; dz = H[2 * best + 1];
            pts.push(x, y, z);
            this.stats.steps++;
        }
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (let i = 0; i < pts.length; i += 3) { x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); z0 = Math.min(z0, pts[i + 2]); z1 = Math.max(z1, pts[i + 2]); }
        const w: Walk = { pts: new Float64Array(pts), steps: pts.length / 3 - 1, box: [x0, x1, z0, z1] };
        if (this.#walks.size >= 64 * this.#cacheSize) this.#walks.delete(this.#walks.keys().next().value as string);
        this.#walks.set(key, w);
        return w;
    }

    /** Whether a walk's next segment meets a game road (its origin road once `origin`) or a reserve (§6.11, F3's stops). */
    #stops(a: Start, origin: boolean, x0: number, z0: number, x1: number, z1: number, gameSegs: readonly Seg[], stopGrid: Grid, reserves: readonly GivenReserve[]): boolean {
        const c = a.rule.clearance;
        const box: Box = [Math.min(x0, x1) + a.ox, Math.max(x0, x1) + a.ox, Math.min(z0, z1) + a.oz, Math.max(z0, z1) + a.oz];
        for (const i of stopGrid.inBox(box)) {
            const s = gameSegs[i];
            if (!origin && s.piece.id === a.group.id) continue;
            const r = c + s.half;
            if (s.box[1] + c < box[0] - SLACK || s.box[0] - c > box[1] + SLACK || s.box[3] + c < box[2] - SLACK || s.box[2] - c > box[3] + SLACK) continue;
            const P = s.piece.points, b = 3 * s.i, sx = s.ox - a.ox, sz = s.oz - a.oz;
            if (segSegD2(x0, z0, x1, z1, P[b] + sx, P[b + 2] + sz, P[b + 3] + sx, P[b + 5] + sz) < r * r) return true;
        }
        for (const g of reserves) {
            if (g.box[1] + c < box[0] - SLACK || g.box[0] - c > box[1] + SLACK || g.box[3] + c < box[2] - SLACK || g.box[2] - c > box[3] + SLACK) continue;
            const sh = g.r.shape, sx = g.ox - a.ox, sz = g.oz - a.oz, gap = g.r.gap + c;
            if (sh.kind === 'disc') {
                const r = (sh.radius + g.r.gap) + c;
                if (pointSegmentD2(sh.x + sx, sh.z + sz, x0, z0, x1, z1) < r * r) return true;
            } else if (sh.kind === 'rect') {
                if (segmentMeetsRect(x0, z0, x1, z1, gap, { cx: sh.x + sx, cz: sh.z + sz, ax: sh.axis[0], az: sh.axis[1], hx: sh.half[0], hz: sh.half[1] })) return true;
            } else if (sh.kind === 'corridor') {
                const r = (sh.width / 2 + g.r.gap) + c, p = sh.points;
                for (let i = 0; i + 1 < p.length; i++) if (segSegD2(x0, z0, x1, z1, p[i].x + sx, p[i].z + sz, p[i + 1].x + sx, p[i + 1].z + sz) < r * r) return true;
            }
        }
        return false;
    }

    /**
     * The lots of the frontage rules whose buildings' middles stand within the column grown by 4·r_p + 3·r_b: a prop
     * within 3·r_p reads the kept buildings within r_p + r_b of it, and their keep reads 2·r_b further. The cap counts
     * those within 2·r_b, before any read (§6.11).
     */
    #lots(column: Column, groups: readonly RoadGroup[]): Lot[] {
        const L = this.#L, recipe = this.#recipe, seed = this.#seed, d = this.#d;
        if (recipe.frontage.length === 0) return [];
        const rb = d.buildingReach, eB = 4 * d.propRadius + 3 * rb, e2 = 2 * rb;
        const lots: Lot[] = [];
        let counted = 0;
        const F = new Float64Array(5), G = new Float64Array(5);
        recipe.frontage.forEach((rule, fi) => {
            const sides: (1 | -1)[] = rule.sides === 0 ? [1, -1] : [rule.sides];
            const g = growth(rule), merge = rule.merge ?? 0;
            for (const grp of groups) {
                if (!rule.roads.includes(grp.kind)) continue;
                const lat = new Lattice(seed, TAG.FRONT_BREAK, rule.id, grp.words, rule.width, rule.jitter);
                const hw = grp.width / 2, far = hw + rule.depth + eB + 1;
                const seen = new Set<string>();
                for (const p of grp.pieces) {
                    const ox = Number(p.anchor.x - column.x) * L, oz = Number(p.anchor.z - column.z) * L, P = p.points;
                    for (let i = 0; i + 1 < pointCount(p); i++) {
                        const a = 3 * i;
                        if (Math.max(P[a], P[a + 3]) + ox < -far || Math.min(P[a], P[a + 3]) + ox > L + far
                            || Math.max(P[a + 2], P[a + 5]) + oz < -far || Math.min(P[a + 2], P[a + 5]) + oz > L + far) continue;
                        const s0 = p.from + i * p.step, s1 = p.from + (i + 1) * p.step;
                        for (let k = lat.index(s0) - 2, kEnd = lat.index(s1) + 2; k <= kEnd; k++) {
                            for (const side of sides) {
                                const sw = side === 1 ? 0 : 1, pair = Math.floor(k / 2);
                                const merged = merge > 0 && unit(placeHash(seed, TAG.FRONT_MERGE, rule.id, grp.words, sw, pair)) < merge;
                                const key = merged ? 2 * pair : k;
                                const id = `${side}:${key}`;
                                if (seen.has(id)) continue;
                                seen.add(id);
                                const lo = lat.b(key), hi = lat.b(merged ? key + 2 : key + 1);
                                if (!(grp.span[0] <= lo && hi <= grp.span[1])) continue;
                                const f = hi - lo, sc = (lo + hi) / 2;
                                const pc = pieceFor(grp.pieces, sc);
                                if (!pc) continue;
                                const fit = rule.kinds.filter(kk => recipe.kinds[kk.kind].width <= f - 2 * rule.sideGap && rule.setback[1] + recipe.kinds[kk.kind].depth <= rule.depth);
                                const W = weightTotal(fit);
                                if (!(W > 0)) continue;
                                const kind = fit[choose(unit(placeHash(seed, TAG.FRONT_KIND, rule.id, grp.words, sw, key)), fit, W)].kind;
                                const kd = recipe.kinds[kind], w = kd.width, dd = kd.depth, door = kd.door ?? 0;
                                frameAt(pc, sc, F);
                                const sb = rule.setback[0] + unit(placeHash(seed, TAG.FRONT_SETBACK, rule.id, grp.words, sw, key)) * (rule.setback[1] - rule.setback[0]);
                                const o = (hw + sb) + dd / 2;
                                const tx = F[3], tz = F[4], nx = -tz, nz = tx;
                                const cx = F[0] + (side * o) * nx, cz = F[2] + (side * o) * nz;
                                // a lot whose owner column lies outside the signed 64-bit range is no candidate (§6.11)
                                if (!isCellAxis(pc.anchor.x + BigInt(Math.floor(cx / L))) || !isCellAxis(pc.anchor.z + BigInt(Math.floor(cz / L)))) continue;
                                const pox = Number(pc.anchor.x - column.x) * L, poz = Number(pc.anchor.z - column.z) * L;
                                const kx = cx + pox, kz = cz + poz;
                                if (kx < -eB || kx > L + eB || kz < -eB || kz > L + eB) continue;
                                if (kx >= -e2 && kx <= L + e2 && kz >= -e2 && kz <= L + e2) counted++;
                                // the gate: the road's edge at s_c − ς·door, framed by the piece that holds it
                                const sg = sc - side * door;
                                const pg = pieceFor(grp.pieces, sg);
                                if (!pg) continue;
                                frameAt(pg, sg, G);
                                const gx = (G[0] + (side * hw) * -G[4]) + Number(pg.anchor.x - pc.anchor.x) * L;
                                const gz = (G[2] + (side * hw) * G[3]) + Number(pg.anchor.z - pc.anchor.z) * L;
                                const fx = -side * nx, fz = -side * nz, ux = fz, uz = -fx;
                                const Dx = (cx + door * ux) + (dd / 2) * fx, Dz = (cz + door * uz) + (dd / 2) * fz;
                                const vx = gx - Dx, vz = gz - Dz, l = Math.sqrt(vx * vx + vz * vz);
                                const path: Rect | null = l > 0 ? { cx: (Dx + gx) / 2, cz: (Dz + gz) / 2, ax: vx / l, az: vz / l, hx: l / 2, hz: rule.approach / 2 } : null;
                                const O: Rect = { cx, cz, ax: tx, az: tz, hx: w / 2, hz: dd / 2 };
                                const reach: Rect = { cx, cz, ax: tx, az: tz, hx: w / 2 + g, hz: dd / 2 + g };
                                const ym = hw + rule.depth / 2;
                                const yard: Rect = { cx: F[0] + (side * ym) * nx, cz: F[2] + (side * ym) * nz, ax: tx, az: tz, hx: f / 2, hz: rule.depth / 2 };
                                const r1 = rectBox(reach), r2 = path ? rectBox(path) : r1, r3 = rectBox(yard);
                                const box: Box = shift([Math.min(r1[0], r2[0], r3[0]), Math.max(r1[1], r2[1], r3[1]), Math.min(r1[2], r2[2], r3[2]), Math.max(r1[3], r2[3], r3[3])], pox, poz);
                                lots.push({ index: 0, fi, rule, group: grp, side, k: key, s0: lo, s1: hi, piece: pc, ox: pox, oz: poz, px: F[0], py: F[1], pz: F[2], tx, tz, kind, O, reach, path, yard, gx, gz, fx, fz, box });
                            }
                        }
                    }
                }
            }
        });
        if (counted > d.caps.lots) {
            throw new RangeError(`Layout.cell: column (${column.x}, ${column.z}) has ${grouped(counted)} lot candidates, above caps.lots (${grouped(d.caps.lots)}); thin the rules or raise the cap.`);
        }
        this.stats.lots += counted;
        // precedence: (road rank, road key, side: right first, the rule's index, k)
        lots.sort((a, b) => a.group.rank - b.group.rank || keyOrder(a.group, b.group) || b.side - a.side || a.fi - b.fi || a.k - b.k);
        lots.forEach((b, i) => { b.index = i; });
        return lots;
    }

    /** A building's own tests, each from data alone, in its road's frame: kept, roads, reserves, bands, relief (§6.11). */
    #ownLot(b: Lot, segs: readonly Seg[], segBoxes: Grid, reserves: readonly GivenReserve[]): boolean {
        if (b.own !== undefined) return b.own;
        b.own = false;
        const rule = b.rule, sw = b.side === 1 ? 0 : 1, L = this.#L;
        if (b.path === null) return false;
        const share = rule.keep[0] + (rule.keep[1] - rule.keep[0]) * b.group.dens((b.s0 + b.s1) / 2);      // D(s_c) (F3)
        if (!(unit(placeHash(this.#seed, TAG.FRONT_KEEP, rule.id, b.group.words, sw, b.k)) < share)) return false;
        const rb = shift(rectBox(b.reach), b.ox, b.oz);
        for (const i of segBoxes.inBox(rb)) {
            const s = segs[i];
            if (!boxesMeet(s.box, rb)) continue;
            const P = s.piece.points, a = 3 * s.i, sx = s.ox - b.ox, sz = s.oz - b.oz;
            if (segmentMeetsRect(P[a] + sx, P[a + 2] + sz, P[a + 3] + sx, P[a + 5] + sz, s.half, b.reach)) return false;
        }
        for (const g of reserves) {
            if (!boxesMeet(g.box, b.box)) continue;
            const sx = g.ox - b.ox, sz = g.oz - b.oz;
            if (rectInReserve(b.reach, g.r, sx, sz) || rectInReserve(b.path, g.r, sx, sz)) return false;
        }
        if (rule.where?.length) {
            const fx = Math.floor(b.px / L), fz = Math.floor(b.pz / L);
            const col = { x: b.piece.anchor.x + BigInt(fx), z: b.piece.anchor.z + BigInt(fz) }, x = b.px - fx * L, z = b.pz - fz * L;
            for (const band of rule.where) {
                const v = this.#fieldAt(band.field, col, x, z);
                if ((band.from !== undefined && !(v >= band.from)) || (band.to !== undefined && !(v < band.to))) return false;
            }
        }
        const O = b.O, nx = -O.az, nz = O.ax;
        const hc = this.#heightIn(b.piece, O.cx, O.cz);
        b.h0 = hc;
        let lo = hc, hi = hc;
        for (const [sa, sb] of CORNERS) {
            const h = this.#heightIn(b.piece, (O.cx + (sa * O.hx) * O.ax) + (sb * O.hz) * nx, (O.cz + (sa * O.hx) * O.az) + (sb * O.hz) * nz);
            lo = Math.min(lo, h); hi = Math.max(hi, h);
        }
        if (!(hi - lo <= rule.relief)) return false;
        b.own = true;
        return true;
    }

    /** y = step·round(clamp(h₀(c), y_r − drop, y_r + rise)/step), never −0; refused beyond 2^17 m, or over such ground (§6.5). */
    #padHeight(b: Lot, owner: Column, x: number, z: number): number {
        const pad = b.rule.pad, L = this.#L;
        const h = b.h0 ?? this.#height(owner, x, z);
        const y = pad.step * Math.round(Math.min(Math.max(h, b.py - pad.drop), b.py + pad.rise) / pad.step) + 0;
        const name = `lot (road ${b.group.id}, ${b.side === 1 ? 'right' : 'left'}, rule ${b.rule.id}, k ${b.k})`;
        if (!(Math.abs(y) < HEIGHT_LIMIT)) throw new RangeError(`Layout: ${name} needs a pad at ${grouped(y)} m, beyond 2^17 m.`);
        const e = rectBox({ cx: x, cz: z, ax: b.tx, az: b.tz, hx: b.O.hx + pad.margin, hz: b.O.hz + pad.margin });
        for (let i = Math.floor(e[0] / L); i <= Math.floor(e[1] / L); i++) {
            for (let j = Math.floor(e[2] / L); j <= Math.floor(e[3] / L); j++) {
                const col = { x: owner.x + BigInt(i), z: owner.z + BigInt(j) };
                if (!isCellAxis(col.x) || !isCellAxis(col.z)) continue;
                const [lo, hi] = this.#ground0(col);
                if (!(lo > -HEIGHT_LIMIT && hi < HEIGHT_LIMIT)) {
                    throw new RangeError(`Layout: ${name}'s pad meets column (${col.x}, ${col.z}), whose ground spans [${grouped(lo)}, ${grouped(hi)}] m, beyond ±2^17 m; a pad's f32 height needs its ground within it.`);
                }
            }
        }
        return y;
    }

    /** Its owner column, and its position there: exact (§6.11). */
    #owner(c: Cand): { column: Column; x: number; z: number } {
        const L = this.#L, fx = Math.floor(c.x / L), fz = Math.floor(c.z / L);
        return { column: { x: c.piece.anchor.x + BigInt(fx), z: c.piece.anchor.z + BigInt(fz) }, x: c.x - fx * L, z: c.z - fz * L };
    }

    #height(column: Column, x: number, z: number): number {
        this.stats.heights++;
        return sampleHeight(this.#ground, this.#seed, this.#gameStamps, column, x, z);
    }

    /** h₀ at a point of a piece's frame, read in the point's own owner column. */
    #heightIn(piece: Road, x: number, z: number): number {
        const L = this.#L, fx = Math.floor(x / L), fz = Math.floor(z / L);
        return this.#height({ x: piece.anchor.x + BigInt(fx), z: piece.anchor.z + BigInt(fz) }, x - fx * L, z - fz * L);
    }

    #field(name: string, c: Cand): number {
        const o = this.#owner(c);
        if (name === 'height') return c.height ?? (c.height = this.#height(o.column, o.x, o.z));
        return this.#fieldAt(name, o.column, o.x, o.z);
    }

    #fieldAt(name: string, column: Column, x: number, z: number): number {
        if (name === 'height') return this.#height(column, x, z);
        if (name === 'slope') {
            this.stats.heights++;
            const g = sampleGradient(this.#ground, this.#seed, this.#gameStamps, column, x, z);
            return 1 / Math.sqrt(1 + g[1] * g[1] + g[2] * g[2]);
        }
        if (name.startsWith('noise:')) {
            const n = this.#noises[Number(name.slice(6))];
            const v = sampleHeight(n.recipe, this.#seed, NO_STAMPS, column, x, z);
            return Math.max(0, Math.min((v + n.A) / (2 * n.A), UNIT_TOP));
        }
        const v = this.#fields[name](column, x, z);
        if (typeof v !== 'number' || !Number.isFinite(v)) throw new RangeError(`Layout: field '${name}' gave ${String(v)} at (${x}, ${z}) in column (${column.x}, ${column.z}); a field is a finite number.`);
        return v;
    }

    /** A prop's own tests, each from data alone: kept, roads, reserves, its bands (§6.3), then kept buildings (F2). */
    #own(c: Cand, segs: readonly Seg[], segGrid: Grid, reserves: readonly GivenReserve[], byBuildings: ((c: Cand) => boolean) | null): boolean {
        if (c.own !== undefined) return c.own;
        c.own = false;
        const rule = c.rule, sw = c.side === 1 ? 0 : 1;
        if (rule.keep !== undefined && rule.keep < 1 && !(unit(placeHash(this.#seed, TAG.ALONG_KEEP, rule.id, c.group.words, sw, c.k)) < rule.keep)) return false;
        for (const i of segGrid.at(c.kx, c.kz)) {
            const s = segs[i], P = s.piece.points, a = 3 * s.i, sx = s.ox - c.ox, sz = s.oz - c.oz, rr = s.half + c.r;
            if (pointSegmentD2(c.x, c.z, P[a] + sx, P[a + 2] + sz, P[a + 3] + sx, P[a + 5] + sz) < rr * rr) return false;
        }
        for (const g of reserves) {
            if (c.kx < g.box[0] - c.r - SLACK || c.kx > g.box[1] + c.r + SLACK || c.kz < g.box[2] - c.r - SLACK || c.kz > g.box[3] + c.r + SLACK) continue;
            if (inReserve(c.x, c.z, c.r, g.r, g.ox - c.ox, g.oz - c.oz)) return false;
        }
        for (const b of rule.where ?? []) {
            const v = this.#field(b.field, c);
            if ((b.from !== undefined && !(v >= b.from)) || (b.to !== undefined && !(v < b.to))) return false;
        }
        if (byBuildings && byBuildings(c)) return false;
        c.own = true;
        return true;
    }

    #coverBuckets(data: CellData): Map<number, number[]> {
        const L = this.#L, B = L / COVER_BUCKET, map = new Map<number, number[]>();
        const add = (box: Box, id: number): void => {
            const i0 = Math.max(0, Math.floor((box[0] - SLACK) / COVER_BUCKET)), i1 = Math.min(B - 1, Math.floor((box[1] + SLACK) / COVER_BUCKET));
            const j0 = Math.max(0, Math.floor((box[2] - SLACK) / COVER_BUCKET)), j1 = Math.min(B - 1, Math.floor((box[3] + SLACK) / COVER_BUCKET));
            for (let i = i0; i <= i1; i++) {
                for (let j = j0; j <= j1; j++) {
                    const key = i + j * B, list = map.get(key);
                    if (list) list.push(id); else map.set(key, [id]);
                }
            }
        };
        data.segs.forEach((s, i) => add(s.box, i));
        data.near.forEach(([x, z, r], i) => add([x - r, x + r, z - r, z + r], data.segs.length + i));
        data.nearB.forEach((b, i) => {
            const p = rectBox(b.pad, b.falloff), y = rectBox(b.yard), q = rectBox(b.path);
            add([Math.min(p[0], y[0], q[0]), Math.max(p[1], y[1], q[1]), Math.min(p[2], y[2], q[2]), Math.max(p[3], y[3], q[3])], data.segs.length + data.near.length + i);
        });
        return map;
    }
}

/** D(s) over a road's settlements, or D_ℓ(s) with `li` ≥ 0: those whose rule names lane rule li (§6.11, F3). */
function density(list: readonly Settlement[], s: number, li: number, rules: readonly { readonly lanes?: number }[]): number {
    let d = 0;
    for (const st of list) {
        if (li >= 0 && rules[st.rule].lanes !== li) continue;
        const v = bump(Math.abs(s - st.c) / st.e);
        if (v > d) d = v;
    }
    return d;
}

/** Whether two buildings conflict: a rectangle of one's reach (O⁺, Π) overlaps one of the other's, in b's frame. */
function lotsMeet(e: Lot, b: Lot): boolean {
    const sx = e.ox - b.ox, sz = e.oz - b.oz, er = moved(e.reach, sx, sz), ep = e.path && moved(e.path, sx, sz);
    if (rectsOverlap(er, b.reach)) return true;
    if (b.path && rectsOverlap(er, b.path)) return true;
    if (ep && rectsOverlap(ep, b.reach)) return true;
    return ep !== null && b.path !== null && rectsOverlap(ep, b.path);
}

function samePiece(a: Road, b: Road): boolean {
    if (a.from !== b.from || a.step !== b.step || a.anchor.x !== b.anchor.x || a.anchor.z !== b.anchor.z || a.points.length !== b.points.length) return false;
    for (let i = 0; i < a.points.length; i++) if (a.points[i] !== b.points[i]) return false;
    return true;
}

/** A shape's box grown by its gap, moved into a column's frame: culling only. */
function shapeBox(sh: StampShape, gap: number, ox: number, oz: number): [number, number, number, number] {
    if (sh.kind === 'disc') return [sh.x + ox - sh.radius - gap, sh.x + ox + sh.radius + gap, sh.z + oz - sh.radius - gap, sh.z + oz + sh.radius + gap];
    if (sh.kind === 'rect') {
        const e = Math.abs(sh.half[0]) + Math.abs(sh.half[1]) + gap;
        return [sh.x + ox - e, sh.x + ox + e, sh.z + oz - e, sh.z + oz + e];
    }
    if (sh.kind === 'corridor') {
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (const p of sh.points) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
        const e = sh.width / 2 + gap;
        return [x0 + ox - e, x1 + ox + e, z0 + oz - e, z1 + oz + e];
    }
    throw new RangeError('unreachable');
}

/** Whether a disc at (x, z) of radius r meets a reserve grown by its gap; the reserve moved by (sx, sz) (§6.11). */
function inReserve(x: number, z: number, r: number, rv: Reserve, sx: number, sz: number): boolean {
    const sh = rv.shape;
    if (sh.kind === 'disc') {
        const dx = x - (sh.x + sx), dz = z - (sh.z + sz), rr = sh.radius + rv.gap + r;
        return dx * dx + dz * dz < rr * rr;
    }
    if (sh.kind === 'rect') {
        const dx = x - (sh.x + sx), dz = z - (sh.z + sz), ax = sh.axis[0], az = sh.axis[1];
        const lx = dx * ax + dz * az, lz = dz * ax - dx * az;
        const ex = Math.max(Math.abs(lx) - sh.half[0], 0), ez = Math.max(Math.abs(lz) - sh.half[1], 0), rr = rv.gap + r;
        return ex * ex + ez * ez < rr * rr;
    }
    if (sh.kind === 'corridor') {
        const rr = sh.width / 2 + rv.gap + r, pts = sh.points;
        for (let i = 0; i + 1 < pts.length; i++) {
            if (pointSegmentD2(x, z, pts[i].x + sx, pts[i].z + sz, pts[i + 1].x + sx, pts[i + 1].z + sz) < rr * rr) return true;
        }
        return false;
    }
    return false;
}

/** Whether a rectangle meets a reserve grown by its gap; the reserve moved by (sx, sz) (§6.11, F2). */
function rectInReserve(R: Rect, rv: Reserve, sx: number, sz: number): boolean {
    const sh = rv.shape;
    if (sh.kind === 'disc') return pointMeetsRect(sh.x + sx, sh.z + sz, sh.radius + rv.gap, R);
    if (sh.kind === 'rect') return rectMeetsRect({ cx: sh.x + sx, cz: sh.z + sz, ax: sh.axis[0], az: sh.axis[1], hx: sh.half[0], hz: sh.half[1] }, rv.gap, R);
    if (sh.kind === 'corridor') {
        const rr = sh.width / 2 + rv.gap, pts = sh.points;
        for (let i = 0; i + 1 < pts.length; i++) {
            if (segmentMeetsRect(pts[i].x + sx, pts[i].z + sz, pts[i + 1].x + sx, pts[i + 1].z + sz, rr, R)) return true;
        }
        return false;
    }
    return false;
}
