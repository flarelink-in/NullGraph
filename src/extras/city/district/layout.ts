// The district layout (docs/city-district-design.md §5–§6.10). G1: districts on a lattice of whole columns, their
// borders (K14) and arterials, each built district's grid, its streets clipped to it and its blocks. G2 (format 2): each
// block's lots, corners first, then even runs along its sides (Q15); a building of boxes on each, massed by its grid's
// rules (Q16); a terrace under each whole block, and under each lot of a cut one (K18, Q17). A district is made once a
// worker, in its anchor column's frame, from the seed, the recipe and the data at its sites, crossings and lots; a
// column's records are those whose middles it holds, so any column that needs one gets the same bytes (K1, K2). Y1
// (format 3, docs/city-deck-design.md §6.11): a decked district's stack on the recipe's lattice of planes, its street
// slabs between whole blocks (canyons, bridges), each lot's base through the decks with its massing on the top deck, and
// the deck graph that keeps only slabs joined to the ground (K19–K24). Y2: halls, a block's bases cut between a floor and
// a ceiling with pillars between; the roof over the top deck, under which no massing stands.

import type { Column, Stamp, StampSource, TerrainRecipe } from '../../terrain/types';
import { sampleGradient, sampleHeight } from '../../terrain/ground';
import { columnBounds } from '../../terrain/bounds';
import { checkColumn, checkStamp, isCellAxis, stampExtent } from '../../terrain/validate';
import { choose, weightTotal } from '../hash';
import type { Band, Field } from '../types';
import { noiseRecipe } from '../validate';
import { DTAG, NONE, districtHash, lotHash, unit } from './hash';
import { keyLess, keyStr, neighbours, siteOffset, type Lattice } from './sites';
import type {
    Arterial, Block, Box, DeckStack, District, DistrictCaps, DistrictCell, DistrictChoices, DistrictKey, DistrictLot,
    DistrictLotKey, DistrictRecipe, DistrictRoad, GridRule, HallRule, LotRule, Pillar, Slab, Street, StreetKey,
} from './types';
import {
    DEFAULT_DISTRICT_CAPS, blockHalfDiagonal, checkDistrictRecipe, deepestStack, hasDecks, hasLots, tallestStoreys, widestLine,
} from './validate';

const IDS = 2147483648 + 9 * 134217728;   // 2^31 + 9·2^27: above the road layout's stamp ids (§6.9)
const ID_BLOCK = 16777216;                 // 2^24 a column
const PIECE = 512;                         // metres: an arterial piece at most
const POINT = 64;                          // metres: an arterial's points at most this far apart
const MM = 0.001;
const UNIT_TOP = 1 - 1 / 16777216;
const HEIGHT_LIMIT = 131072;               // 2^17 m: a terrace's f32 height, and its ground, within it (1.3.5's pads)
const COVER_BUCKET = 16;                   // metres: covers' buckets, as 1.3.5's
const BASE_PART = 128;                     // Y1: a decked lot's base, after its massing's parts (§6.11)
const UPPER_PART = 129;                    // Y2: its base over its block's hall
const NO_STAMPS: StampSource = () => [];

const colKey = (c: Column): string => `${c.x},${c.z}`;
const mod = (a: bigint, m: bigint): bigint => ((a % m) + m) % m;
const floorDiv = (a: bigint, m: bigint): bigint => (a - mod(a, m)) / m;

/** A district's half-plane, in (u, v) about its site: inside when u·wu + v·wv ≤ C. */
interface Half { readonly wu: number; readonly wv: number; readonly ww: number; readonly len: number }

interface Made {
    readonly pub: District;
    /** Valid as a column: its records may be owned. */
    readonly real: boolean;
    readonly halves: readonly Half[];
    plan?: Plan;
    records?: {
        readonly arterials: Owned<Arterial>[]; readonly streets: Owned<Street>[]; readonly blocks: Owned<Block>[];
        readonly lots: Owned<DistrictLot>[]; readonly boxes: Owned<Box>[]; readonly slabs: Owned<Slab>[]; readonly pillars: Owned<Pillar>[];
    };
    /** Y1: its stack once made; null where its grid has no decks. */
    stack?: DeckStack | null;
}
interface Plan { readonly line: (axis: 0 | 1, n: number) => number; readonly n0: number; readonly n1: number; readonly l0: number; readonly l1: number }
interface Owned<T> { readonly owner: Column; readonly rec: T }

/** A block's rectangle in its district's (u, v), before its record (G2 needs it again for its lots). */
interface Rect { readonly n: number; readonly l: number; readonly rows: number; readonly whole: boolean; readonly u0: number; readonly u1: number; readonly v0: number; readonly v1: number; readonly x: number; readonly z: number; readonly owner: Column; readonly fx: number; readonly fz: number }
/** Y1: a terrace's rectangle in its district's (u, v) and its height, and the block it stands in, for h⁺. */
interface Terr { readonly u0: number; readonly u1: number; readonly v0: number; readonly v1: number; readonly y: number; readonly n: number; readonly l: number; readonly rows: number }
/** Y1: a base's doors: its lot's street, and the base's span (Y2: a part 128's or a part 129's). */
interface Door { readonly street: StreetKey; readonly lo: number; readonly hi: number }
/**
 * Y2: a whole block of a stack with a terrace, where it bears the roof or holds a hall: its slab footprint (its record's
 * middle and owner, its halves less g/2), its hall's floor and ceiling decks, and whether a lot of it is built.
 */
interface BlockDeck {
    readonly id: number; readonly n: number; readonly l: number; readonly rows: number; readonly x: number; readonly z: number;
    readonly owner: Column; readonly hu: number; readonly hv: number; readonly roofed: boolean;
    hall?: { readonly a: number; readonly b: number }; built: boolean;
}
/** Y1: what a decked district's slabs read of its records (§6.11). */
interface DeckCtx {
    readonly G: GridRule; readonly LR: LotRule; readonly gi: number; readonly stack: DeckStack;
    readonly A: readonly number[]; readonly B: readonly number[];
    readonly n0: number; readonly n1: number; readonly l0: number; readonly l1: number;
    readonly widthOf: (axis: 0 | 1, n: number) => number;
    readonly avenue: (n: number) => boolean;
    /** Each kept street by `axis,line,segment`: its kept stretch along its line and its two ends' heights. */
    readonly kept: ReadonlyMap<string, readonly [number, number, number, number]>;
    readonly terraces: readonly Terr[];
    readonly doors: readonly Door[];
    readonly decks: readonly BlockDeck[];
    readonly inside: (u: number, v: number, m: number) => boolean;
    readonly toW: (u: number, v: number) => [number, number];
    readonly owned: (x: number, z: number) => { owner: Column; fx: number; fz: number };
    readonly slabs: Owned<Slab>[];
}
/** Y1: a slab before the graph keeps it, in its district's (u, v): `bridge` 1 where its start reaches its line, 2 its end. */
interface SlabCand { readonly axis: 0 | 1; readonly line: number; readonly seg: number; readonly k: number; readonly u0: number; readonly u1: number; readonly v0: number; readonly v1: number; readonly bridge: number }

/** A lot candidate in its district's (u, v). */
interface Cand { readonly side: number; readonly s: number; readonly u0: number; readonly u1: number; readonly v0: number; readonly v1: number; readonly faces: 0 | 1 | 2 | 3; readonly street: StreetKey }

/** One thing `covers` tests, in its owner's frame; `sx`, `sz` the owner's offset from the asking column. */
interface CoverItem {
    readonly kind: 2 | 5 | 6 | 7;
    readonly sx: number; readonly sz: number;
    /** A bed's segment: its two ends and half-width. */
    readonly seg?: readonly [number, number, number, number, number];
    /** A rectangle: middle, axis, half extents. */
    readonly rect?: { readonly x: number; readonly z: number; readonly axis: readonly [number, number]; readonly half: readonly [number, number] };
}
interface CoverIndex { readonly all: readonly CoverItem[]; readonly buckets: Map<number, number[]> }

export class DistrictLayout {
    /** Metres: a column's records depend on no data farther than this from its square (§6.9). */
    readonly reach: number;
    /** What the layout has made: districts, heights read, lots massed (G2); slabs made, and those left out unjoined (Y1). */
    readonly stats = { districts: 0, heights: 0, lots: 0, slabs: 0, unjoined: 0 };

    readonly #r: DistrictRecipe;
    readonly #seed: number;
    readonly #ground: TerrainRecipe;
    readonly #gameStamps: StampSource;
    readonly #choices?: DistrictChoices;
    readonly #fields: Readonly<Record<string, Field>>;
    readonly #noises: readonly { readonly recipe: TerrainRecipe; readonly A: number }[];
    readonly #lat: Lattice;
    readonly #caps: DistrictCaps;
    readonly #total: number;
    readonly #L: number;
    /** G2: some grid lays lots; the totals of each grid's massing weights and each rule's style weights. */
    readonly #lots: boolean;
    /** Y1: some grid stacks decks. */
    readonly #decks: boolean;
    readonly #massTotals: readonly number[];
    readonly #styleTotals: readonly number[];
    readonly #offsets = new Map<string, [number, number]>();
    readonly #triangles = new Map<string, boolean>();
    readonly #made = new Map<string, Made>();
    readonly #cells = new Map<string, DistrictCell>();
    readonly #stampCache = new Map<string, readonly Stamp[]>();
    readonly #own = new Map<string, readonly Stamp[]>();
    readonly #bounds = new Map<string, readonly [number, number]>();
    readonly #groundBounds = new Map<string, readonly [number, number]>();
    readonly #covers = new Map<string, CoverIndex>();

    constructor(inputs: {
        readonly recipe: DistrictRecipe;
        readonly seed: number;
        readonly ground: { readonly recipe: TerrainRecipe; readonly stamps: StampSource };
        readonly choices?: DistrictChoices;
        readonly fields?: Readonly<Record<string, Field>>;
    }) {
        const r = checkDistrictRecipe(inputs.recipe, inputs.ground.recipe);
        if (!Number.isInteger(inputs.seed) || inputs.seed < 0 || inputs.seed > 0xffffffff) throw new RangeError(`DistrictLayout: seed ${String(inputs.seed)} is not a u32.`);
        if (inputs.choices !== undefined && typeof inputs.choices !== 'function') throw new RangeError('DistrictLayout: choices must be a function of a district key.');
        this.#r = r;
        this.#seed = inputs.seed;
        this.#ground = inputs.ground.recipe;
        this.#L = this.#ground.cellSize;
        // format 2 keeps the game's stamps below its band and out of its ids (§6.7), as 1.3.5's layout does; format 1 reads
        // them as 1.3.6 did
        this.#gameStamps = r.format >= 2 ? checkedGameStamps(inputs.ground.stamps, r.priority) : inputs.ground.stamps;
        this.#choices = inputs.choices;
        this.#fields = inputs.fields ?? {};
        this.#noises = (r.noises ?? []).map(n => {
            let A = 0, amp = 1;
            for (let o = 0; o < n.octaves; o++) { A = A + amp; amp = amp * n.gain; }
            return { recipe: noiseRecipe(this.#ground, n), A };
        });
        this.#lat = { seed: inputs.seed, Q: r.lattice.columns, L: this.#L, J: r.lattice.jitter };
        this.#caps = { ...DEFAULT_DISTRICT_CAPS, ...(r.caps ?? {}) };
        this.#total = weightTotal(r.grids);
        this.#lots = hasLots(r);
        this.#decks = hasDecks(r);
        this.#massTotals = r.grids.map(g => g.lots ? weightTotal(g.lots.massing) : 0);
        this.#styleTotals = (r.massing ?? []).map(m => weightTotal(m.styles));
        let rb = 0;
        for (const g of r.grids) rb = Math.max(rb, blockHalfDiagonal(g));
        this.reach = 3 * r.lattice.columns * this.#L + rb;
        // every field the recipe names must exist, before any work
        const own = ['height', 'slope', ...this.#noises.map((_, i) => `noise:${i}`)];
        for (const name of Object.keys(this.#fields)) {
            if (own.includes(name)) throw new RangeError(`DistrictLayout: the game's field '${name}' shadows the layout's own; name it otherwise.`);
            if (typeof this.#fields[name] !== 'function') throw new RangeError(`DistrictLayout: the game's field '${name}' is not a function of a column and a point.`);
        }
        const known = [...own, ...Object.keys(this.#fields)];
        const need = (where: string, name: string | undefined): void => {
            if (name !== undefined && !known.includes(name)) throw new RangeError(`DistrictLayout: ${where} reads field '${name}'; the layout has ${known.join(', ')}.`);
        };
        for (const b of r.lattice.where ?? []) need('lattice.where', b.field);
        need('direction', r.direction);
        need('character', r.character);
        need('density', r.density);
        need('depth', r.depth);
    }

    // -----------------------------------------------------------------------------------------------------------
    // districts

    /** District `key`, made once: its site, frame, grid, neighbours and cell. */
    district(key: DistrictKey): District {
        if (typeof key?.i !== 'bigint' || typeof key?.j !== 'bigint') throw new RangeError('DistrictLayout.district: a key is { i, j }, two bigints.');
        return this.#district(key).pub;
    }

    /**
     * Y1: district `key`'s stack, the decks lo … hi it uses (K19, K20), made on request: it reads the ground at the site,
     * after the district's plan and its caps. Null where the district is open or its grid has no decks.
     */
    stack(key: DistrictKey): DeckStack | null {
        if (typeof key?.i !== 'bigint' || typeof key?.j !== 'bigint') throw new RangeError('DistrictLayout.stack: a key is { i, j }, two bigints.');
        return this.#stack(this.#district(key));
    }

    #district(key: DistrictKey): Made {
        const name = keyStr(key);
        const hit = this.#made.get(name);
        if (hit) return hit;
        this.stats.districts++;
        const r = this.#r, Q = BigInt(r.lattice.columns), L = this.#L;
        const anchor = { x: key.i * Q, z: key.j * Q };
        const real = isCellAxis(anchor.x) && isCellAxis(anchor.z) && isCellAxis(anchor.x + Q - 1n) && isCellAxis(anchor.z + Q - 1n);
        const [sx, sz] = siteOffset(this.#seed, r.lattice.columns, L, r.lattice.jitter, key);
        const choice = real && this.#choices ? this.#choices(key) : undefined;
        // the site's owner column and its place there, for the fields
        const fx = Math.floor(sx / L), fz = Math.floor(sz / L);
        const at = { x: anchor.x + BigInt(fx), z: anchor.z + BigInt(fz) }, ax = sx - fx * L, az = sz - fz * L;
        let built = false;
        if (real) {
            if (choice?.built !== undefined) built = choice.built === true;
            else {
                const keep = r.lattice.keep ?? 1;
                built = keep >= 1 || unit(districtHash(this.#seed, DTAG.KEEP, 0, key.i, key.j, NONE, 0, NONE)) < keep;
                if (built) built = this.#bands(r.lattice.where, at, ax, az);
            }
        }
        const M = r.directions.length;
        let m: number;
        if (choice?.direction !== undefined) {
            if (!Number.isInteger(choice.direction) || choice.direction < 0 || choice.direction >= M) throw new RangeError(`DistrictLayout: the game's choice for district (${key.i}, ${key.j}) names direction ${String(choice.direction)}; the recipe has ${M}.`);
            m = choice.direction;
        } else {
            const v = r.direction !== undefined ? this.#unitField(r.direction, at, ax, az) : unit(districtHash(this.#seed, DTAG.DIRECTION, 0, key.i, key.j, NONE, 0, NONE));
            m = Math.min(M - 1, Math.floor(v * M));
        }
        let g = -1;
        if (built) {
            if (choice?.grid !== undefined) {
                if (!Number.isInteger(choice.grid) || choice.grid < 0 || choice.grid >= r.grids.length) throw new RangeError(`DistrictLayout: the game's choice for district (${key.i}, ${key.j}) names grid ${String(choice.grid)}; the recipe has ${r.grids.length}.`);
                g = choice.grid;
            } else {
                const v = r.character !== undefined ? this.#unitField(r.character, at, ax, az) : unit(districtHash(this.#seed, DTAG.GRID, 0, key.i, key.j, NONE, 0, NONE));
                g = choose(v, r.grids, this.#total);
            }
        }
        const nb = neighbours(this.#lat, key, this.#offsets, this.#triangles);
        const d = r.directions[m], e0 = -d[1], e1 = d[0];
        const QL = r.lattice.columns * L;
        const halves = nb.keys.map(q => {
            const ox = this.#offsets.get(keyStr(q))!;
            const wx = (Number(q.i - key.i) * QL + ox[0]) - sx, wz = (Number(q.j - key.j) * QL + ox[1]) - sz;
            const ww = wx * wx + wz * wz;
            return { wu: d[0] * wx + d[1] * wz, wv: e0 * wx + e1 * wz, ww, len: Math.sqrt(ww) };
        });
        const made: Made = {
            pub: { key, anchor, built, x: sx, z: sz, axis: d, grid: g, neighbours: nb.keys, vertices: nb.vertices },
            real, halves,
        };
        this.#made.set(name, made);
        return made;
    }

    // -----------------------------------------------------------------------------------------------------------
    // a district's records, made once

    /** A built district's grid: its lines and their index range over its cell, and its caps checked, before any height. */
    #plan(made: Made): Plan | undefined {
        if (made.plan !== undefined || !made.real || !made.pub.built) return made.plan;
        const r = this.#r, D = made.pub, key = D.key, G = r.grids[D.grid], gi = D.grid;
        const d0 = D.axis[0], d1 = D.axis[1], e0 = -d1, e1 = d0;
        const line = (axis: 0 | 1, n: number): number => {
            const q = axis === 0 ? G.gu : G.gv;
            return q * (n + G.jitter * (unit(districtHash(this.#seed, DTAG.LINE, gi, key.i, key.j, axis, n, NONE)) - 0.5));
        };
        const index = (axis: 0 | 1, s: number): number => {
            const q = axis === 0 ? G.gu : G.gv, k0 = Math.floor(s / q);
            if (s < line(axis, k0)) return k0 - 1;
            if (s >= line(axis, k0 + 1)) return k0 + 1;
            return k0;
        };
        // the cell's extent in (u, v)
        let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
        for (let k = 0; k < D.vertices.length; k += 2) {
            const px = D.vertices[k] - D.x, pz = D.vertices[k + 1] - D.z, u = d0 * px + d1 * pz, v = e0 * px + e1 * pz;
            u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
        }
        // rows from an even line to an even line, so a dropped street (always at an odd line) never lies on the range's edge
        const n0 = index(0, u0), n1 = index(0, u1) + 1, ll = index(1, v0), lh = index(1, v1) + 1;
        const l0 = ll - (((ll % 2) + 2) % 2), l1 = lh + (((lh % 2) + 2) % 2);
        const candidates = (n1 - n0 + 1) * (l1 - l0) + (l1 - l0 + 1) * (n1 - n0);
        if (candidates > this.#caps.streets) throw new RangeError(`DistrictLayout: district (${key.i}, ${key.j}) has ${candidates} street candidates, above caps.streets ${this.#caps.streets}; raise it or widen the grid.`);
        if ((n1 - n0) * (l1 - l0) > this.#caps.blocks) throw new RangeError(`DistrictLayout: district (${key.i}, ${key.j}) has ${(n1 - n0) * (l1 - l0)} block candidates, above caps.blocks ${this.#caps.blocks}; raise it or widen the grid.`);
        made.plan = { line, n0, n1, l0, l1 };
        return made.plan;
    }

    /** Y1 (§6.11's "A stack"): k_lo the least plane clearing the site's ground by c; the count by the depth field. */
    #stack(made: Made): DeckStack | null {
        if (made.stack !== undefined) return made.stack;
        const r = this.#r, D = made.pub, L = this.#L;
        const G = this.#decks && made.real && D.built ? r.grids[D.grid] : undefined;
        if (G?.decks === undefined) { made.stack = null; return null; }
        this.#plan(made);                                          // the caps before any height (DH11)
        const dk = r.decks!, P = dk.pitch * (64 * r.storey!);
        const h = this.#h0(D.anchor, D.x, D.z), h0 = r.step * Math.round(h / r.step) + 0;
        const N = 64 * (((h0 + dk.clearance) + dk.slab) - dk.datum);
        let lo = Math.ceil(N / P);
        while (lo * P < N) lo++;
        while ((lo - 1) * P >= N) lo--;
        const fx = Math.floor(D.x / L), fz = Math.floor(D.z / L);
        const v = this.#unitField(r.depth!, { x: D.anchor.x + BigInt(fx), z: D.anchor.z + BigInt(fz) }, D.x - fx * L, D.z - fz * L);
        const [c0, c1] = G.decks.count, hi = lo + (c0 + Math.min(c1 - c0, Math.floor((c1 - c0 + 1) * v))) - 1;
        const under = this.#plane(lo) - dk.slab, top = this.#plane(hi);
        if (!(Math.abs(under) < HEIGHT_LIMIT && Math.abs(top) < HEIGHT_LIMIT)) {
            throw new RangeError(`DistrictLayout: district (${D.key.i}, ${D.key.j})'s stack, decks ${lo}–${hi} from ${under} m to ${top} m, passes ±2^17 m; a deck's f32 plane needs it within. Lower decks.datum or the count.`);
        }
        made.stack = { lo, hi };
        return made.stack;
    }

    /** Y1: plane Y_k of the recipe's lattice, (64·y₀ + k·pitch·64·storey)/64: whole numbers over 64, exact (§6.11). */
    #plane(k: number): number {
        const dk = this.#r.decks!;
        return (64 * dk.datum + k * (dk.pitch * (64 * this.#r.storey!))) / 64;
    }

    /** Y1: a base's bottom, its terrace sunk to the storey lattice from y₀, in whole 1/64 m (§6.4). */
    #sunk(T: number): number {
        const y64 = 64 * this.#r.decks!.datum, S64 = 64 * this.#r.storey!, d = 64 * T - y64;
        let q = Math.floor(d / S64);
        if (q * S64 > d) q--;
        else if ((q + 1) * S64 <= d) q++;
        return (y64 + S64 * q) / 64;
    }

    #records(made: Made): NonNullable<Made['records']> {
        if (made.records) return made.records;
        const r = this.#r, D = made.pub, L = this.#L, key = D.key;
        const arterials: Owned<Arterial>[] = [], streets: Owned<Street>[] = [], blocks: Owned<Block>[] = [];
        const lots: Owned<DistrictLot>[] = [], boxes: Owned<Box>[] = [], slabs: Owned<Slab>[] = [], pillars: Owned<Pillar>[] = [];
        made.records = { arterials, streets, blocks, lots, boxes, slabs, pillars };
        if (!made.real) return made.records;
        const sx = D.x, sz = D.z, d0 = D.axis[0], d1 = D.axis[1], e0 = -d1, e1 = d0;
        const toW = (u: number, v: number): [number, number] => [(sx + u * d0) + v * e0, (sz + u * d1) + v * e1];
        const owned = (x: number, z: number): { owner: Column; fx: number; fz: number } => {
            const fx = Math.floor(x / L), fz = Math.floor(z / L);
            return { owner: { x: D.anchor.x + BigInt(fx), z: D.anchor.z + BigInt(fz) }, fx, fz };
        };
        // h₀ at a point of the district's frame; NaN in a column beyond the i64 range, and the record with it is none (§6.9)
        const g0 = (x: number, z: number): number => {
            const fx = Math.floor(x / L), fz = Math.floor(z / L);
            if (!isCellAxis(D.anchor.x + BigInt(fx)) || !isCellAxis(D.anchor.z + BigInt(fz))) return NaN;
            return this.#h0(D.anchor, x, z);
        };
        // h₀ rounded to the step
        const y = (x: number, z: number): number => {
            const h = g0(x, z);
            if (Number.isNaN(h)) return NaN;
            return r.step * Math.round(h / r.step) + 0;
        };

        // arterials: each border with a neighbour of greater key, one of the two built, in pieces
        const W = r.arterial.width;
        D.neighbours.forEach((q, m) => {
            if (!keyLess(key, q)) return;
            if (!D.built && !this.#district(q).pub.built) return;
            const k0 = (m + D.neighbours.length - 1) % D.neighbours.length;
            const Px = D.vertices[2 * k0], Pz = D.vertices[2 * k0 + 1], Rx = D.vertices[2 * m], Rz = D.vertices[2 * m + 1];
            const dx = Rx - Px, dz = Rz - Pz, len = Math.sqrt(dx * dx + dz * dz);
            if (!(len > MM)) return;
            const pieces = Math.ceil(len / PIECE);
            for (let p = 0; p < pieces; p++) {
                const t0 = p / pieces, t1 = (p + 1) / pieces, n = Math.ceil((len * (t1 - t0)) / POINT);
                const pts: number[] = [];
                for (let k = 0; k <= n; k++) {
                    const t = t0 + (t1 - t0) * (k / n);
                    const x = p === pieces - 1 && k === n ? Rx : Px + t * dx, z = p === pieces - 1 && k === n ? Rz : Pz + t * dz;
                    pts.push(x, y(x, z), z);
                }
                const mid = owned((pts[0] + pts[3 * n]) / 2, (pts[2] + pts[3 * n + 2]) / 2);
                if (!isCellAxis(mid.owner.x) || !isCellAxis(mid.owner.z) || pts.some(Number.isNaN)) continue;
                const P = new Float64Array(pts.length);
                for (let k = 0; k < pts.length; k += 3) { P[k] = pts[k] - mid.fx * L; P[k + 1] = pts[k + 1]; P[k + 2] = pts[k + 2] - mid.fz * L; }
                arterials.push({ owner: mid.owner, rec: { key: { a: key, b: q, piece: p }, points: P, width: W } });
            }
        });
        if (!D.built) return made.records;

        const G = r.grids[D.grid], gi = D.grid, { line, n0, n1, l0, l1 } = this.#plan(made)!;
        const A: number[] = [], B: number[] = [];
        for (let n = n0; n <= n1; n++) A.push(line(0, n));
        for (let l = l0; l <= l1; l++) B.push(line(1, l));
        const mS = W / 2, mB = W / 2 + r.arterial.gap;
        const halves = made.halves;
        const C = (h: Half, m: number): number => h.ww / 2 - m * h.len;
        const inside = (u: number, v: number, m: number): boolean => {
            for (const h of halves) if (!(u * h.wu + v * h.wv <= C(h, m))) return false;
            return true;
        };
        const avenue = (n: number): boolean => ((n % G.avenue.every) + G.avenue.every) % G.avenue.every === 0;
        const widthOf = (axis: 0 | 1, n: number): number => axis === 0 && avenue(n) ? G.avenue.width : G.street.width;
        const drop = G.drop ?? 0;
        const dropped = (l: number, n: number): boolean => drop > 0 && ((l % 2) + 2) % 2 === 1
            && unit(districtHash(this.#seed, DTAG.DROP, gi, key.i, key.j, 1, l, n >>> 0)) < drop;
        // a crossing's height, made once: a street's end there and G2's terraces read the same bits (§6.9's "Heights")
        const crossings = new Map<number, number>(), across = l1 - l0 + 1;
        const cross = (n: number, l: number): number => {
            const k = (n - n0) * across + (l - l0);
            let v = crossings.get(k);
            if (v === undefined) { const p = toW(A[n - n0], B[l - l0]); v = y(p[0], p[1]); crossings.set(k, v); }
            return v;
        };

        // streets: a segment between crossings p and q, clipped to the cell shrunk by the arterial's half-width. Its kept
        // stretch along its line (v for a line of constant u, u for one of constant v) is where a lot may front it (G2).
        const kept = new Map<string, readonly [number, number, number, number]>();
        const street = (axis: 0 | 1, ln: number, seg: number, p: readonly [number, number], q: readonly [number, number]): void => {
            const pu = A[p[0] - n0], pv = B[p[1] - l0], qu = A[q[0] - n0], qv = B[q[1] - l0];
            let lo = 0, hi = 1;
            for (const h of halves) {
                const c = C(h, mS), f0 = pu * h.wu + pv * h.wv - c, f1 = qu * h.wu + qv * h.wv - c;
                if (f0 > 0 && f1 > 0) return;
                if (f0 > 0) lo = Math.max(lo, f0 / (f0 - f1));
                else if (f1 > 0) hi = Math.min(hi, f0 / (f0 - f1));
            }
            if (!(lo < hi)) return;
            const a = lo === 0 ? toW(pu, pv) : toW(pu + lo * (qu - pu), pv + lo * (qv - pv));
            const b = hi === 1 ? toW(qu, qv) : toW(pu + hi * (qu - pu), pv + hi * (qv - pv));
            const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.sqrt(dx * dx + dz * dz);
            if (!(len > MM) || len < (G.least ?? 0)) return;
            const mid = owned((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
            if (!isCellAxis(mid.owner.x) || !isCellAxis(mid.owner.z)) return;
            const ya = lo === 0 ? cross(p[0], p[1]) : y(a[0], a[1]), yb = hi === 1 ? cross(q[0], q[1]) : y(b[0], b[1]);
            if (Number.isNaN(ya) || Number.isNaN(yb)) return;
            const P = new Float64Array([a[0] - mid.fx * L, ya, a[1] - mid.fz * L, b[0] - mid.fx * L, yb, b[1] - mid.fz * L]);
            streets.push({ owner: mid.owner, rec: { key: { district: key, axis, line: ln, segment: seg }, avenue: axis === 0 && avenue(ln), points: P, width: widthOf(axis, ln) } });
            const s0 = axis === 0 ? pv : pu, s1 = axis === 0 ? qv : qu;
            kept.set(`${axis},${ln},${seg}`, [lo === 0 ? s0 : s0 + lo * (s1 - s0), hi === 1 ? s1 : s0 + hi * (s1 - s0), ya, yb]);
        };
        for (let n = n0; n <= n1; n++) for (let l = l0; l < l1; l++) street(0, n, l, [n, l], [n, l + 1]);
        for (let l = l0; l <= l1; l++) for (let n = n0; n < n1; n++) if (!dropped(l, n)) street(1, l, n, [n, l], [n + 1, l]);

        // blocks: each cell, shrunk by its lines' half-widths; two rows merge across a dropped street
        const rects: Rect[] = [];
        for (let n = n0; n < n1; n++) {
            for (let l = l0; l < l1; l++) {
                if (dropped(l, n)) continue;                     // merged into the row below (l is odd, l0 even)
                const rows = dropped(l + 1, n) ? 2 : 1;           // l + 1 odd: below l1, which is even
                const bu0 = A[n - n0] + widthOf(0, n) / 2, bu1 = A[n + 1 - n0] - widthOf(0, n + 1) / 2;
                const bv0 = B[l - l0] + G.street.width / 2, bv1 = B[l + rows - l0] - G.street.width / 2;
                if (!(bu1 > bu0) || !(bv1 > bv0)) continue;
                let k = 0;
                if (inside(bu0, bv0, mB)) k++;
                if (inside(bu1, bv0, mB)) k++;
                if (inside(bu0, bv1, mB)) k++;
                if (inside(bu1, bv1, mB)) k++;
                if (k === 0) continue;
                const c = toW((bu0 + bu1) / 2, (bv0 + bv1) / 2), mid = owned(c[0], c[1]);
                if (!isCellAxis(mid.owner.x) || !isCellAxis(mid.owner.z)) continue;
                rects.push({ n, l, rows, whole: k === 4, u0: bu0, u1: bu1, v0: bv0, v1: bv1, x: c[0] - mid.fx * L, z: c[1] - mid.fz * L, owner: mid.owner, fx: mid.fx, fz: mid.fz });
            }
        }
        const record = (b: Rect, extra?: { y?: number; open: boolean }): void => {
            const rec: Block = { key: { district: key, n: b.n, l: b.l }, rows: b.rows, whole: b.whole, x: b.x, z: b.z, axis: D.axis, half: [(b.u1 - b.u0) / 2, (b.v1 - b.v0) / 2] };
            blocks.push({ owner: b.owner, rec: extra === undefined ? rec : extra.y === undefined ? { ...rec, open: extra.open } : { ...rec, y: extra.y, open: extra.open } });
        };
        const LR = G.lots;
        if (LR === undefined) {
            for (const b of rects) record(b);
            return made.records;
        }

        // G2 (§6.10). First every block's lot candidates, counted against caps.lots before any lot is massed.
        const S = r.storey!, T = r.terrace!, seed = this.#seed;
        const rankU = (n: number): number => avenue(n) ? (G.avenue.rank ?? 2) : (G.street.rank ?? 3);
        const rankV = G.street.rank ?? 3;
        const plans: { readonly b: Rect; readonly open: boolean; readonly cands: readonly Cand[] }[] = [];
        for (const b of rects) {
            const open = b.whole && LR.open !== undefined && unit(lotHash(seed, DTAG.OPEN, gi, key.i, key.j, NONE, b.n, b.l, NONE)) < LR.open;
            plans.push({ b, open, cands: open ? [] : this.#candidates(b, LR, gi, key, B[b.l + 1 - l0], rankU, rankV) });
        }
        const segment = (c: Cand): readonly [number, number, number, number] | undefined => kept.get(`${c.street.axis},${c.street.line},${c.street.segment}`);

        // then each block's terrace, its kept lots (a cut block's inside the district, each lot's gate on its street's
        // kept stretch), their terraces, and their buildings
        const terrace = (h: number, b: Rect): number => {
            const c0 = cross(b.n, b.l), c1 = cross(b.n + 1, b.l), c2 = cross(b.n, b.l + b.rows), c3 = cross(b.n + 1, b.l + b.rows);
            const lo = Math.min(Math.min(c0, c1), Math.min(c2, c3)) + T.curb, hi = Math.max(Math.max(c0, c1), Math.max(c2, c3)) + T.curb;
            return Math.min(Math.max(S * Math.round(h / S), lo), hi) + 0;
        };
        // Y1: the stack, after the plan and its caps (K20); a decked lot's massing stands on its top deck, over its base.
        // Y2: a whole block bears the roof, or holds a hall, where its slab clears its terrace (§6.11)
        const stack = G.decks !== undefined ? this.#stack(made) : null;
        const top = stack === null ? undefined : this.#plane(stack.hi);
        const terraces: Terr[] = [], doors: Door[] = [], decks: BlockDeck[] = [];
        const HR = G.decks?.halls, roof = r.roof === true, ts = r.decks?.slab ?? 0, cl = r.decks?.clearance ?? 0;
        for (const { b, open, cands } of plans) {
            let yb: number | undefined, bd: BlockDeck | undefined;
            if (b.whole) {
                const c = toW((b.u0 + b.u1) / 2, (b.v0 + b.v1) / 2), yt = terrace(g0(c[0], c[1]), b);
                if (!Number.isNaN(yt)) {
                    this.#tall(yt, `block (${key.i}, ${key.j}) ${b.n} ${b.l}`, D.anchor, c[0], c[1], (b.u1 - b.u0) / 2, (b.v1 - b.v0) / 2);
                    yb = yt;
                }
                record(b, { y: yb, open });
                if (yb === undefined) continue;
                if (stack !== null) {
                    terraces.push({ u0: b.u0, u1: b.u1, v0: b.v0, v1: b.v1, y: yb, n: b.n, l: b.l, rows: b.rows });
                    const word = (tg: number): number => unit(lotHash(seed, tg, gi, key.i, key.j, NONE, b.n, b.l, NONE));
                    const fu = (b.u1 - b.u0) / 2 - LR.gap / 2, fv = (b.v1 - b.v0) / 2 - LR.gap / 2;
                    let hall: { a: number; b: number } | undefined;
                    // a hall where its slab clears and its block holds a pillar: else its ceiling would stand on nothing
                    if (HR !== undefined && !open && word(DTAG.HALL) < HR.share && HR.pillars.half <= Math.min(fu, fv)) {
                        const [s0, s1] = HR.levels, s = s0 + Math.min(s1 - s0, Math.floor((s1 - s0 + 1) * word(DTAG.SPAN))), room = stack.hi - stack.lo + 1 - s;
                        if (room >= 0) {
                            const a = stack.lo - 1 + Math.min(room, Math.floor((room + 1) * word(DTAG.FLOOR)));
                            if (this.#plane(a >= stack.lo ? a : a + s) - ts >= yb + cl) hall = { a, b: a + s };
                        }
                    }
                    const roofed = roof && top! - ts >= yb + cl;
                    if (hall !== undefined || roofed) {
                        bd = { id: decks.length, n: b.n, l: b.l, rows: b.rows, x: b.x, z: b.z, owner: b.owner, hu: fu, hv: fv, roofed, hall, built: false };
                        decks.push(bd);
                    }
                }
            } else record(b);
            for (const c of cands) {
                if (!b.whole && !(inside(c.u0, c.v0, mB) && inside(c.u1, c.v0, mB) && inside(c.u0, c.v1, mB) && inside(c.u1, c.v1, mB))) continue;
                const run = segment(c), along = c.faces < 2 ? (c.v0 + c.v1) / 2 : (c.u0 + c.u1) / 2;
                if (run === undefined || !(run[0] <= along && along <= run[1])) continue;
                const uc = (c.u0 + c.u1) / 2, vc = (c.v0 + c.v1) / 2, hu = (c.u1 - c.u0) / 2, hv = (c.v1 - c.v0) / 2;
                const w = toW(uc, vc), mid = owned(w[0], w[1]);
                if (!isCellAxis(mid.owner.x) || !isCellAxis(mid.owner.z)) continue;
                let yl = yb;
                if (yl === undefined) {
                    const yt = terrace(g0(w[0], w[1]), b);
                    if (Number.isNaN(yt)) continue;
                    this.#tall(yt, `lot (${key.i}, ${key.j}) ${b.n} ${b.l} ${c.side} ${c.s}`, D.anchor, w[0], w[1], hu, hv);
                    yl = yt;
                    if (stack !== null) terraces.push({ u0: c.u0, u1: c.u1, v0: c.v0, v1: c.v1, y: yl, n: b.n, l: b.l, rows: b.rows });
                }
                const gate = c.faces === 0 ? toW(c.u0, vc) : c.faces === 1 ? toW(c.u1, vc) : c.faces === 2 ? toW(uc, c.v0) : toW(uc, c.v1);
                // in the stack: Y1's terrace below the top deck; under a roof, Y2's block bearing it
                const deck = top !== undefined && b.whole && (roof ? bd?.roofed === true : yl < top) ? { top, lo: stack!.lo, roofed: roof, sunk: this.#sunk(yl), doors, bd } : undefined;
                if (this.#mass(c, b, yl, hu, hv, mid, w, gate, LR, gi, key, D.axis, lots, boxes, deck) && bd !== undefined) bd.built = true;
            }
            // Y2: a hall needs a base under it; it stands on the terrace or its floor, its pillars under its ceiling
            const h = bd?.hall;
            if (h !== undefined && !bd!.built) bd!.hall = undefined;
            else if (h !== undefined) this.#pillars(HR!, b, LR.gap, h.a >= stack!.lo ? this.#plane(h.a) : yb!, this.#plane(h.b) - ts, key, D.axis, toW, owned, pillars);
        }
        if (stack !== null) {
            this.#slabs(made, { G, LR, gi, stack, A, B, n0, n1, l0, l1, widthOf, avenue, kept, terraces, doors, decks, inside, toW, owned, slabs });
        }
        return made.records;
    }

    /**
     * Y1 (§6.11): a decked district's street slabs. Decked crossings, canyons and bridges; each slab clears h⁺ by c and
     * keeps clear of every other district's bed and of the arterials. Then the deck graph (K23): a slab not joined to the
     * ground through slabs and bases is not made. Y2: its block slabs, a hall's floor and ceiling and the roof, in the graph.
     */
    #slabs(made: Made, x: DeckCtx): void {
        const r = this.#r, D = made.pub, key = D.key, dk = r.decks!, G = x.G, L = this.#L, gr = this.#ground;
        const { A, B, n0, n1, l0, l1 } = x, across = l1 - l0 + 1, lo = x.stack.lo, hi = x.stack.hi;
        const t = dk.slab, c = dk.clearance, g = x.LR.gap, wv = G.street.width, f = r.falloff, W = r.arterial.width;
        // ε: the finest triangle's diagonal and 1 mm, so h⁺ bounds every sample of a triangle meeting the footprint
        const eps = Math.SQRT2 * (L / ((1 << gr.finestLevel) * gr.tileQuads)) + MM;
        const mY = Math.max(W / 2 + f, widestLine(r) / 2 + f - W / 2) + eps;
        const a = (n: number): number => A[n - n0], b = (l: number): number => B[l - l0];
        const cellId = (n: number, l: number): number => (n - n0) * across + (l - l0);
        // the cells of whole blocks with terraces, and every terrace by the cells of its block
        const whole = new Set<number>(), byCell = new Map<number, Terr[]>();
        for (const tr of x.terraces) {
            for (let k = 0; k < tr.rows; k++) {
                const id = cellId(tr.n, tr.l + k), list = byCell.get(id);
                if (list) list.push(tr); else byCell.set(id, [tr]);
            }
        }
        for (const { rec } of made.records!.blocks) if (rec.whole && rec.y !== undefined) for (let k = 0; k < rec.rows; k++) whole.add(cellId(rec.key.n, rec.key.l + k));
        const isWhole = (n: number, l: number): boolean => n >= n0 && n < n1 && l >= l0 && l < l1 && whole.has(cellId(n, l));
        const decked = (n: number, l: number): boolean => isWhole(n - 1, l - 1) && isWhole(n, l - 1) && isWhole(n - 1, l) && isWhole(n, l);
        // canyons (Q5): an avenue chosen keeps its lowest κ decks and is open above them
        const canyon = new Map<number, number>(), cy = G.decks!.canyons;
        if (cy !== undefined) {
            for (let n = n0; n <= n1; n++) {
                if (!x.avenue(n) || !(unit(districtHash(this.#seed, DTAG.CANYON, x.gi, key.i, key.j, 0, n, NONE)) < (cy.share ?? 1))) continue;
                const k0 = cy.kept[0], k1 = cy.kept[1];
                canyon.set(n, k0 + Math.min(k1 - k0, Math.floor((k1 - k0 + 1) * unit(districtHash(this.#seed, DTAG.KEPT, x.gi, key.i, key.j, 0, n, NONE)))));
            }
        }
        // Y2: under a roof a canyon is closed at the top deck
        const roof = r.roof === true;
        const open = (n: number, k: number): boolean => { const kk = canyon.get(n); return kk !== undefined && k >= lo + kk && !(roof && k === hi); };
        // the lines and cells near an interval: indices into A (or B) of lines within it, of cells meeting it
        const first = (arr: readonly number[], v: number): number => { let p = 0, q = arr.length; while (p < q) { const m = (p + q) >> 1; if (arr[m] < v) p = m + 1; else q = m; } return p; };
        const past = (arr: readonly number[], v: number): number => { let p = 0, q = arr.length; while (p < q) { const m = (p + q) >> 1; if (arr[m] <= v) p = m + 1; else q = m; } return p; };
        const Ru = Math.max(G.avenue.width, G.street.width) / 2 + f + eps, Rt = this.#r.terrace!.falloff + eps;
        // h⁺: the greatest target of every bed and terrace of the district that reaches the footprint (§6.11)
        const hplus = (u0: number, u1: number, v0: number, v1: number): number => {
            let h = -Infinity;
            // beds of lines of constant u: line n at a(n), its segments along v
            for (let i = first(A, u0 - Ru), ie = past(A, u1 + Ru); i < ie; i++) {
                const n = n0 + i, an = A[i], R = x.widthOf(0, n) / 2 + f + eps, du = Math.max(0, u0 - an, an - u1);
                if (du > R) continue;
                for (let j = Math.max(0, first(B, v0 - R) - 1), je = Math.min(B.length - 1, past(B, v1 + R)); j < je; j++) {
                    const s = x.kept.get(`0,${n},${l0 + j}`);
                    if (s === undefined) continue;
                    const dv = Math.max(0, v0 - s[1], s[0] - v1);
                    if (du * du + dv * dv <= R * R) h = Math.max(h, s[2], s[3]);
                }
            }
            // beds of lines of constant v: line l at b(l), its segments along u
            const Rv = wv / 2 + f + eps;
            for (let j = first(B, v0 - Rv), je = past(B, v1 + Rv); j < je; j++) {
                const l = l0 + j, bl = B[j], dv = Math.max(0, v0 - bl, bl - v1);
                if (dv > Rv) continue;
                for (let i = Math.max(0, first(A, u0 - Rv) - 1), ie = Math.min(A.length - 1, past(A, u1 + Rv)); i < ie; i++) {
                    const s = x.kept.get(`1,${l},${n0 + i}`);
                    if (s === undefined) continue;
                    const du = Math.max(0, u0 - s[1], s[0] - u1);
                    if (du * du + dv * dv <= Rv * Rv) h = Math.max(h, s[2], s[3]);
                }
            }
            // terraces: each block's, and each cut lot's own, grown by its kerb
            for (let i = Math.max(0, first(A, u0 - Rt) - 1), ie = Math.min(A.length - 1, past(A, u1 + Rt)); i < ie; i++) {
                for (let j = Math.max(0, first(B, v0 - Rt) - 1), je = Math.min(B.length - 1, past(B, v1 + Rt)); j < je; j++) {
                    for (const tr of byCell.get(cellId(n0 + i, l0 + j)) ?? []) {
                        if (tr.u0 - Rt <= u1 && tr.u1 + Rt >= u0 && tr.v0 - Rt <= v1 && tr.v1 + Rt >= v0) h = Math.max(h, tr.y);
                    }
                }
            }
            return h;
        };
        // a footprint clear of every other district's bed and of the arterials: its corners inside the cell shrunk by mY
        const clear = (u0: number, u1: number, v0: number, v1: number): boolean =>
            x.inside(u0, v0, mY) && x.inside(u1, v0, mY) && x.inside(u0, v1, mY) && x.inside(u1, v1, mY);
        const Y = (k: number): number => this.#plane(k);
        const stands = (h: number, k: number): boolean => Y(k) - t >= h + c;          // false where h is NaN

        // the candidates, before the graph: each in range of the i64 columns by its middle
        const cand: SlabCand[] = [], at = new Map<string, number>(), owners: { owner: Column; fx: number; fz: number; w: [number, number] }[] = [];
        const add = (s: SlabCand): void => {
            const w = x.toW((s.u0 + s.u1) / 2, (s.v0 + s.v1) / 2), mid = x.owned(w[0], w[1]);
            if (!isCellAxis(mid.owner.x) || !isCellAxis(mid.owner.z)) return;
            at.set(`${s.axis},${s.line},${s.seg},${s.k}`, cand.length);
            cand.push(s);
            owners.push({ ...mid, w });
        };
        // lines of constant u: from a decked crossing's middle, or the facade line before it
        for (let n = n0; n <= n1; n++) {
            const hw = (x.widthOf(0, n) + g) / 2, u0 = a(n) - hw, u1 = a(n) + hw;
            for (let l = l0; l < l1; l++) {
                if (!x.kept.has(`0,${n},${l}`) || !isWhole(n - 1, l) || !isWhole(n, l)) continue;
                const vs = decked(n, l) ? b(l) : b(l) + (wv + g) / 2, ve = decked(n, l + 1) ? b(l + 1) : b(l + 1) - (wv + g) / 2;
                if (!(ve > vs) || !clear(u0, u1, vs, ve)) continue;
                const hp = hplus(u0, u1, vs, ve);
                for (let k = lo; k <= hi; k++) if (!open(n, k) && stands(hp, k)) add({ axis: 0, line: n, seg: l, k, u0, u1, v0: vs, v1: ve, bridge: 0 });
            }
        }
        // lines of constant v: between the planes of the lines of constant u, an end reaching an open canyon's middle as
        // a bridge where both halves stand so (h⁺ of each one-end footprint: hs its start's, he its end's)
        interface VSeg { readonly l: number; readonly n: number; readonly u0: number; readonly u1: number; readonly v0: number; readonly v1: number; readonly hp: number; readonly hs: number; readonly he: number }
        const vsegs = new Map<string, VSeg>();
        for (let l = l0; l <= l1; l++) {
            const v0 = b(l) - (wv + g) / 2, v1 = b(l) + (wv + g) / 2;
            for (let n = n0; n < n1; n++) {
                if (!x.kept.has(`1,${l},${n}`) || !isWhole(n, l - 1) || !isWhole(n, l)) continue;
                const u0 = a(n) + (x.widthOf(0, n) + g) / 2, u1 = a(n + 1) - (x.widthOf(0, n + 1) + g) / 2;
                if (!(u1 > u0) || !clear(u0, u1, v0, v1)) continue;
                const hs = canyon.has(n) && decked(n, l) && clear(a(n), u1, v0, v1) ? hplus(a(n), u1, v0, v1) : NaN;
                const he = canyon.has(n + 1) && decked(n + 1, l) && clear(u0, a(n + 1), v0, v1) ? hplus(u0, a(n + 1), v0, v1) : NaN;
                vsegs.set(`${l},${n}`, { l, n, u0, u1, v0, v1, hp: hplus(u0, u1, v0, v1), hs, he });
            }
        }
        for (const s of vsegs.values()) {
            const left = vsegs.get(`${s.l},${s.n - 1}`), right = vsegs.get(`${s.l},${s.n + 1}`);
            for (let k = lo; k <= hi; k++) {
                if (!stands(s.hp, k)) continue;
                const bs = open(s.n, k) && stands(s.hs, k) && left !== undefined && stands(left.he, k);
                const be = open(s.n + 1, k) && stands(s.he, k) && right !== undefined && stands(right.hs, k);
                add({ axis: 1, line: s.l, seg: s.n, k, u0: bs ? a(s.n) : s.u0, u1: be ? a(s.n + 1) : s.u1, v0: s.v0, v1: s.v1, bridge: (bs ? 1 : 0) | (be ? 2 : 0) });
            }
        }

        // Y2: the block slabs, after the street slabs: a hall's floor, its ceiling (the roof where it reaches the top deck
        // under one), and the roof
        const m = cand.length, bcand: { readonly bd: BlockDeck; readonly k: number; readonly as: 0 | 1 | 2 }[] = [];
        const floorOf: number[] = [], ceilOf: number[] = [], roofOf: number[] = [];
        const block = (bd: BlockDeck, k: number, as: 0 | 1 | 2): number => { bcand.push({ bd, k, as }); return m + bcand.length; };
        for (const bd of x.decks) {
            const h = bd.hall;
            floorOf[bd.id] = h !== undefined && h.a >= lo ? block(bd, h.a, 0) : 0;
            roofOf[bd.id] = bd.roofed ? block(bd, hi, 2) : 0;
            ceilOf[bd.id] = h === undefined ? 0 : bd.roofed && h.b === hi ? roofOf[bd.id] : block(bd, h.b, 1);
        }

        // the deck graph (§6.8, K23): union-find over the ground (0), the street slabs (1 …) and the block slabs (m + 1 …)
        const parent = new Int32Array(m + bcand.length + 1);
        for (let i = 0; i < parent.length; i++) parent[i] = i;
        const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
        const join = (p: number, q: number): void => { const u = find(p), v = find(q); if (u !== v) parent[Math.max(u, v)] = Math.min(u, v); };
        const id = (axis: 0 | 1, line: number, seg: number, k: number): number => { const i = at.get(`${axis},${line},${seg},${k}`); return i === undefined ? -1 : i + 1; };
        cand.forEach((s, i) => {
            const me = i + 1;
            if (s.axis === 0) {
                // the next slab along its line: the two stand only where the four cells about the crossing between them
                // are whole, so it is decked, and they meet at its middle
                const q = id(0, s.line, s.seg + 1, s.k);
                if (q > 0) join(me, q);
                return;
            }
            // the slabs of the line of constant u at each end, at a decked crossing; a bridge's other half
            for (const [n, e] of [[s.seg, 1], [s.seg + 1, 2]] as const) {
                if (decked(n, s.line)) for (const l of [s.line - 1, s.line]) { const q = id(0, n, l, s.k); if (q > 0) join(me, q); }
                if (s.bridge & e) { const q = id(1, s.line, e === 1 ? s.seg - 1 : s.seg + 1, s.k); if (q > 0) join(me, q); }
            }
        });
        // a block slab and the street slabs round its block, at its deck
        bcand.forEach((s, j) => {
            const me = m + 1 + j, bd = s.bd;
            for (let r = 0; r < bd.rows; r++) for (const n of [bd.n, bd.n + 1]) { const q = id(0, n, bd.l + r, s.k); if (q > 0) join(me, q); }
            for (const l of [bd.l, bd.l + bd.rows]) { const q = id(1, l, bd.n, s.k); if (q > 0) join(me, q); }
        });
        // a block with a built lot is joined to the ground by construction (§6.8): a part 128 stands on its terrace, a
        // hall's floor on its part 128s, its ceiling on its pillars, a part 129 on the ceiling, the roof on the bases ending
        // under it. So every base's door joins the ground, and so does each of its block slabs
        for (const d of x.doors) {
            for (let k = lo; k <= hi; k++) {
                if (!(d.lo <= Y(k) && Y(k) <= d.hi)) continue;
                const q = id(d.street.axis, d.street.line, d.street.segment, k);
                if (q > 0) join(0, q);
            }
        }
        for (const bd of x.decks) if (bd.built) for (const q of [floorOf[bd.id], ceilOf[bd.id], roofOf[bd.id]]) join(q, 0);
        cand.forEach((s, i) => {
            if (find(i + 1) !== 0) { this.stats.unjoined++; return; }
            const o = owners[i];
            x.slabs.push({ owner: o.owner, rec: {
                key: { district: key, deck: s.k, street: { district: key, axis: s.axis, line: s.line, segment: s.seg } },
                x: o.w[0] - o.fx * L, y: Y(s.k) - t, z: o.w[1] - o.fz * L, half: [(s.u1 - s.u0) / 2, (s.v1 - s.v0) / 2, t / 2], axis: D.axis,
                style: dk.style, seed: lotHash(this.#seed, DTAG.SLAB, 0, key.i, key.j, s.axis, s.line, s.seg, s.k),
            } });
            this.stats.slabs++;
        });
        bcand.forEach((s, j) => {
            if (find(m + 1 + j) !== 0) { this.stats.unjoined++; return; }
            const bd = s.bd;
            x.slabs.push({ owner: bd.owner, rec: {
                key: { district: key, deck: s.k, block: { n: bd.n, l: bd.l, as: s.as === 0 ? 'floor' : s.as === 1 ? 'ceiling' : 'roof' } },
                x: bd.x, y: Y(s.k) - t, z: bd.z, half: [bd.hu, bd.hv, t / 2], axis: D.axis,
                style: dk.style, seed: lotHash(this.#seed, DTAG.BLOCK, 0, key.i, key.j, s.as, bd.n, bd.l, s.k),
            } });
            this.stats.slabs++;
        });
    }

    /**
     * Y2 (§6.11's "Floor, ceiling and pillars"): a hall's pillars, on a square grid about its block's middle, inside the
     * block less g/2, from `floor` to `ceiling`; counted against caps.boxes before any is made.
     */
    #pillars(HR: HallRule, b: Rect, g: number, floor: number, ceiling: number, key: DistrictKey, axis: readonly [number, number],
        toW: (u: number, v: number) => [number, number], owned: (x: number, z: number) => { owner: Column; fx: number; fz: number }, out: Owned<Pillar>[]): void {
        const sp = HR.pillars.spacing, h = HR.pillars.half, L = this.#L;
        // the most places p with p·σ + h ≤ f: −1 where none fits
        const most = (f: number): number => {
            if (!(h <= f)) return -1;
            let p = Math.floor((f - h) / sp);
            while (p > 0 && p * sp + h > f) p--;
            while ((p + 1) * sp + h <= f) p++;
            return p;
        };
        const mu = most((b.u1 - b.u0) / 2 - g / 2), mv = most((b.v1 - b.v0) / 2 - g / 2);
        if (mu < 0 || mv < 0) return;
        const count = (2 * mu + 1) * (2 * mv + 1);
        if (count > this.#caps.boxes) throw new RangeError(`DistrictLayout: the hall of block (${key.i}, ${key.j}) ${b.n} ${b.l} has ${count} pillars, above caps.boxes ${this.#caps.boxes}; widen its grid's pillars' spacing, or raise the cap.`);
        const uc = (b.u0 + b.u1) / 2, vc = (b.v0 + b.v1) / 2, hz = (ceiling - floor) / 2;
        for (let p = -mu; p <= mu; p++) {
            for (let q = -mv; q <= mv; q++) {
                const w = toW(uc + p * sp, vc + q * sp), mid = owned(w[0], w[1]);
                if (!isCellAxis(mid.owner.x) || !isCellAxis(mid.owner.z)) continue;
                out.push({ owner: mid.owner, rec: { key: { district: key, n: b.n, l: b.l, i: p, j: q }, x: w[0] - mid.fx * L, y: floor, z: w[1] - mid.fz * L,
                    half: [h, h, hz], axis, style: HR.pillars.style, seed: lotHash(this.#seed, DTAG.PILLAR, 0, key.i, key.j, p, b.n, b.l, q) } });
            }
        }
    }

    /**
     * A block's lot candidates (§6.10's rows "Corners" and "Runs"), in key order: the runs along its sides 0–3, then its
     * corners 4–7. Counted against caps.lots before any is made. `mid` is the line a merged block's dropped street held.
     */
    #candidates(b: Rect, LR: LotRule, gi: number, key: DistrictKey, mid: number, rankU: (n: number) => number, rankV: number): Cand[] {
        const seed = this.#seed, D = Math.min(LR.depth, (b.u1 - b.u0) / 2, (b.v1 - b.v0) / 2);
        const ua = b.u0 + D, ub = b.u1 - D, va = b.v0 + D, vb = b.v1 - D;
        const m = [0, 0, 0, 0];
        let count = LR.corners === 'one' ? 4 : 0;
        for (let side = 0; side < 4; side++) {
            const len = side < 2 ? vb - va : ub - ua;
            if (!(len >= LR.least)) continue;
            const w = LR.width * (1 + LR.jitter * (unit(lotHash(seed, DTAG.WIDTH, gi, key.i, key.j, side, b.n, b.l, NONE)) - 0.5));
            m[side] = Math.max(1, Math.round(len / w));
            count = count + m[side];
        }
        if (count > this.#caps.lots) throw new RangeError(`DistrictLayout: block (${key.i}, ${key.j}) ${b.n} ${b.l} has ${count} lot candidates, above caps.lots ${this.#caps.lots}; widen the lots or raise the cap.`);
        const out: Cand[] = [];
        // a lot on a line of constant u fronts the segment its middle lies along: a merged block's sides span two
        const seg = (v: number): number => b.rows === 2 && v >= mid ? b.l + 1 : b.l;
        for (let side = 0; side < 4; side++) {
            const k = m[side];
            if (k === 0) continue;
            const s0 = side < 2 ? va : ua, s1 = side < 2 ? vb : ub, len = s1 - s0;
            const at = (s: number): number => s === k ? s1 : s0 + (len * s) / k;
            for (let s = 0; s < k; s++) {
                const t0 = at(s), t1 = at(s + 1);
                if (side === 0) out.push({ side, s, u0: b.u0, u1: ua, v0: t0, v1: t1, faces: 0, street: { district: key, axis: 0, line: b.n, segment: seg((t0 + t1) / 2) } });
                else if (side === 1) out.push({ side, s, u0: ub, u1: b.u1, v0: t0, v1: t1, faces: 1, street: { district: key, axis: 0, line: b.n + 1, segment: seg((t0 + t1) / 2) } });
                else if (side === 2) out.push({ side, s, u0: t0, u1: t1, v0: b.v0, v1: va, faces: 2, street: { district: key, axis: 1, line: b.l, segment: b.n } });
                else out.push({ side, s, u0: t0, u1: t1, v0: vb, v1: b.v1, faces: 3, street: { district: key, axis: 1, line: b.l + b.rows, segment: b.n } });
            }
        }
        if (LR.corners === 'one') {
            // each corner fronts the street of lower rank; a tie goes to the line of constant u (Q6)
            for (let side = 4; side < 8; side++) {
                const hiU = side === 5 || side === 7, hiV = side >= 6;
                const un = hiU ? b.n + 1 : b.n, vl = hiV ? b.l + b.rows : b.l;
                const u0 = hiU ? ub : b.u0, u1 = hiU ? b.u1 : ua, v0 = hiV ? vb : b.v0, v1 = hiV ? b.v1 : va;
                if (rankU(un) <= rankV) out.push({ side, s: 0, u0, u1, v0, v1, faces: hiU ? 1 : 0, street: { district: key, axis: 0, line: un, segment: seg((v0 + v1) / 2) } });
                else out.push({ side, s: 0, u0, u1, v0, v1, faces: hiV ? 3 : 2, street: { district: key, axis: 1, line: vl, segment: b.n } });
            }
        }
        return out;
    }

    /**
     * A kept lot's record and its building's boxes (§6.10's rows "Density" to "Boxes"); whether it is built. Y1: in a
     * stack, its base too, its massing on the top deck; Y2: no massing under a roof, and its base cut by its block's hall.
     */
    #mass(c: Cand, b: Rect, y: number, hu: number, hv: number, mid: { owner: Column; fx: number; fz: number }, w: readonly [number, number],
        gate: readonly [number, number], LR: LotRule, gi: number, key: DistrictKey, axis: readonly [number, number], lots: Owned<DistrictLot>[], boxes: Owned<Box>[],
        deck?: { readonly top: number; readonly lo: number; readonly roofed: boolean; readonly sunk: number; readonly doors: Door[]; readonly bd?: BlockDeck }): boolean {
        const r = this.#r, L = this.#L, S = r.storey!;
        this.stats.lots++;
        const lx = w[0] - mid.fx * L, lz = w[1] - mid.fz * L;
        const rho = r.density !== undefined ? this.#unitField(r.density, mid.owner, lx, lz) : 1;
        const hash = (tg: number, rule: number): number => lotHash(this.#seed, tg, rule, key.i, key.j, c.side, b.n, b.l, c.s);
        const ri = LR.massing[choose(unit(hash(DTAG.RULE, gi)), LR.massing, this.#massTotals[gi])].rule, M = r.massing![ri];
        const span = M.podium[1] - M.podium[0];
        const np = M.podium[0] + Math.min(span, Math.floor((span + 1) * rho * unit(hash(DTAG.PODIUM, ri))));
        let ns = 0;
        const Tw = M.tower;
        if (Tw !== undefined && unit(hash(DTAG.TOWER, ri)) < Math.min(1, Tw.share * rho * (c.side >= 4 ? (Tw.corner ?? 1) : 1))) {
            const sp = Tw.storeys[1] - Tw.storeys[0];
            ns = Tw.storeys[0] + Math.min(sp, Math.floor((sp + 1) * rho * unit(hash(DTAG.SHAFT, ri))));
        }
        const style = M.styles[choose(unit(hash(DTAG.STYLE, ri)), M.styles, this.#styleTotals[ri])].style;
        const seed = hash(DTAG.SEED, ri);
        const lk: DistrictLotKey = { district: key, n: b.n, l: b.l, side: c.side, s: c.s };
        lots.push({ owner: mid.owner, rec: { key: lk, x: lx, z: lz, y, axis, half: [hu, hv], whole: b.whole, faces: c.faces, street: c.street, gate: [gate[0] - mid.fx * L, gate[1] - mid.fz * L], rule: ri, style, seed } });
        // the parts: the footprint is the lot inset by half the gap; a part narrower than `least` is not built
        const g2 = LR.gap / 2, fu = hu - g2, fv = hv - g2;
        // Y1: a decked lot's massing stands on its top deck (§6.4)
        const stand = deck === undefined ? y : deck.top, before = boxes.length;
        let below = 0, top = undefined as readonly [number, number] | undefined;
        const part = (n: number, pu: number, pv: number, storeys: number): void => {
            boxes.push({ owner: mid.owner, rec: { key: { ...lk, part: n }, x: lx, y: stand + S * below, z: lz, half: [pu, pv, (storeys * S) / 2], axis, style, seed } });
            below = below + storeys;
            top = [pu, pv];
        };
        if (np > 0) {
            if (!(2 * Math.min(fu, fv) >= M.least)) return false;   // a narrow podium ends the building
            part(0, fu, fv, np);
        }
        let sections = 0;
        if (ns > 0) {
            const K = Math.ceil(ns / Tw!.every);
            for (let k = 0; k < K; k++) {
                const ins = Tw!.inset + k * Tw!.setback, su = fu - ins, sv = fv - ins;
                if (!(2 * Math.min(su, sv) >= M.least)) break;      // a narrow section ends the tower
                part(k + 1, su, sv, Math.min(Tw!.every, ns - k * Tw!.every));
                sections++;
            }
        }
        if (M.crown !== undefined && top !== undefined) {
            const cu = top[0] - M.crown.inset, cv = top[1] - M.crown.inset;
            if (2 * Math.min(cu, cv) >= M.least) part(sections + 1, cu, cv, M.crown.storeys);
        }
        // Y1: a built lot's base, from its terrace sunk to the storey lattice up to the top deck; its doors on its street.
        // Y2: under the roof no massing stands, and the base ends under it; a hall cuts it, part 128 ending under its floor
        // (none on the ground) and part 129 starting on its ceiling (none where that leaves nothing)
        const built = boxes.length > before;
        if (deck !== undefined && built) {
            if (deck.roofed) boxes.length = before;
            const t = r.decks!.slab, end = deck.roofed ? deck.top - t : deck.top, h = deck.bd?.hall;
            const base = (y0: number, y1: number, part: number): void => {
                if (!(y1 > y0)) return;
                boxes.push({ owner: mid.owner, rec: { key: { ...lk, part }, x: lx, y: y0, z: lz, half: [fu, fv, (y1 - y0) / 2], axis, style, seed } });
                deck.doors.push({ street: c.street, lo: y0, hi: y1 });
            };
            if (h === undefined) base(deck.sunk, end, BASE_PART);
            else {
                if (h.a >= deck.lo) base(deck.sunk, this.#plane(h.a) - t, BASE_PART);
                base(this.#plane(h.b), end, UPPER_PART);
            }
        }
        return built;
    }

    /** A terrace's f32 height, and the ground under its rectangle, within ±2^17 m (§6.10, K18): else refused. */
    #tall(y: number, what: string, anchor: Column, x: number, z: number, hu: number, hv: number): void {
        if (!(Math.abs(y) < HEIGHT_LIMIT)) throw new RangeError(`DistrictLayout: ${what}'s terrace at ${y} m lies beyond 2^17 m; a terrace's f32 height needs it within.`);
        const L = this.#L, rr = Math.sqrt(hu * hu + hv * hv);
        for (let i = Math.floor((x - rr) / L); i <= Math.floor((x + rr) / L); i++) {
            for (let j = Math.floor((z - rr) / L); j <= Math.floor((z + rr) / L); j++) {
                const col = { x: anchor.x + BigInt(i), z: anchor.z + BigInt(j) };
                if (!isCellAxis(col.x) || !isCellAxis(col.z)) continue;
                const [lo, hi] = this.#ground0(col);
                if (!(lo > -HEIGHT_LIMIT && hi < HEIGHT_LIMIT)) throw new RangeError(`DistrictLayout: ${what}'s terrace meets column (${col.x}, ${col.z}), whose ground spans [${lo}, ${hi}] m, beyond ±2^17 m; a terrace's f32 height needs its ground within it.`);
            }
        }
    }

    // -----------------------------------------------------------------------------------------------------------
    // columns

    /** The column's records: arterial pieces, streets, blocks, lots and boxes whose middles it holds, in key order. */
    cell(column: Column): DistrictCell {
        checkColumn('DistrictLayout.cell', column);
        const name = colKey(column);
        const hit = this.#cells.get(name);
        if (hit) return hit;
        const r = this.#r, Q = BigInt(r.lattice.columns), L = this.#L;
        const ci = floorDiv(column.x, Q), cj = floorDiv(column.z, Q);
        let rb = 0;
        for (const g of r.grids) rb = Math.max(rb, blockHalfDiagonal(g));
        const arterials: Arterial[] = [], streets: Street[] = [], blocks: Block[] = [], lots: DistrictLot[] = [], boxes: Box[] = [], slabs: Slab[] = [], pillars: Pillar[] = [];
        let read = 0;
        const reading: Made[] = [];
        for (let dj = -3n; dj <= 3n; dj++) {
            for (let di = -3n; di <= 3n; di++) {
                const made = this.#district({ i: ci + di, j: cj + dj });
                const D = made.pub;
                // its cell, grown by a block's half-diagonal, in the column's frame, against the column's square
                const ox = Number(D.anchor.x - column.x) * L, oz = Number(D.anchor.z - column.z) * L;
                let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
                for (let k = 0; k < D.vertices.length; k += 2) { x0 = Math.min(x0, D.vertices[k]); x1 = Math.max(x1, D.vertices[k]); z0 = Math.min(z0, D.vertices[k + 1]); z1 = Math.max(z1, D.vertices[k + 1]); }
                const g = rb + r.arterial.width;
                if (x1 + ox + g < 0 || x0 + ox - g > L || z1 + oz + g < 0 || z0 + oz - g > L) continue;
                if (++read > this.#caps.districts) throw new RangeError(`DistrictLayout: column (${column.x}, ${column.z}) reads more than caps.districts ${this.#caps.districts} districts; raise it.`);
                reading.push(made);
            }
        }
        for (const made of reading) this.#plan(made);
        for (const made of reading) {
            const rec = this.#records(made);
            const mine = (o: Column): boolean => o.x === column.x && o.z === column.z;
            for (const a of rec.arterials) if (mine(a.owner)) arterials.push(a.rec);
            for (const s of rec.streets) if (mine(s.owner)) streets.push(s.rec);
            for (const b of rec.blocks) if (mine(b.owner)) blocks.push(b.rec);
            for (const t of rec.lots) if (mine(t.owner)) lots.push(t.rec);
            for (const x of rec.boxes) if (mine(x.owner)) boxes.push(x.rec);
            for (const s of rec.slabs) if (mine(s.owner)) slabs.push(s.rec);
            for (const p of rec.pillars) if (mine(p.owner)) pillars.push(p.rec);
        }
        if (boxes.length + slabs.length + pillars.length > this.#caps.boxes) {
            throw new RangeError(`DistrictLayout: column (${column.x}, ${column.z}) owns ${boxes.length} boxes${slabs.length > 0 ? ` and ${slabs.length} slabs` : ''}${pillars.length > 0 ? ` and ${pillars.length} pillars` : ''}, above caps.boxes ${this.#caps.boxes}; raise it, or thin the massing${slabs.length > 0 ? ' or the decks' : ''}.`);
        }
        const dk = (a: DistrictKey, b: DistrictKey): number => keyLess(a, b) ? -1 : keyLess(b, a) ? 1 : 0;
        const lk = (p: DistrictLotKey, q: DistrictLotKey): number => dk(p.district, q.district) || p.n - q.n || p.l - q.l || p.side - q.side || p.s - q.s;
        arterials.sort((p, q) => dk(p.key.a, q.key.a) || dk(p.key.b, q.key.b) || p.key.piece - q.key.piece);
        streets.sort((p, q) => dk(p.key.district, q.key.district) || p.key.axis - q.key.axis || p.key.line - q.key.line || p.key.segment - q.key.segment);
        blocks.sort((p, q) => dk(p.key.district, q.key.district) || p.key.n - q.key.n || p.key.l - q.key.l);
        lots.sort((p, q) => lk(p.key, q.key));
        boxes.sort((p, q) => lk(p.key, q.key) || p.key.part - q.key.part);
        // Y2: street slabs before block slabs at a deck
        const sk = (p: Slab['key'], q: Slab['key']): number => {
            const a = p.street, b = q.street;
            if (a && b) return a.axis - b.axis || a.line - b.line || a.segment - b.segment;
            return a ? -1 : b ? 1 : p.block!.n - q.block!.n || p.block!.l - q.block!.l;
        };
        slabs.sort((p, q) => dk(p.key.district, q.key.district) || p.key.deck - q.key.deck || sk(p.key, q.key));
        pillars.sort((p, q) => dk(p.key.district, q.key.district) || p.key.n - q.key.n || p.key.l - q.key.l || p.key.i - q.key.i || p.key.j - q.key.j);
        const cell = { arterials, streets, blocks, lots, boxes, slabs, pillars };
        this.#cells.set(name, cell);
        return cell;
    }

    /**
     * The column's arterial pieces and streets as 1.3.5's roads (§6.3, Q7), in key order: arterials first. A road source
     * for a layout joins those of every column within its reach.
     */
    roads(column: Column): readonly DistrictRoad[] {
        const cell = this.cell(column), r = this.#r, out: DistrictRoad[] = [];
        const words = (k: DistrictKey): number => districtHash(this.#seed, DTAG.STREET, 0, k.i, k.j, NONE, 0, NONE);
        const f2 = 2 * r.falloff;
        for (const a of cell.arterials) {
            const P = a.points, n = P.length / 3 - 1;
            let len = 0;
            for (let k = 0; k < n; k++) { const dx = P[3 * k + 3] - P[3 * k], dz = P[3 * k + 5] - P[3 * k + 2]; len = len + Math.sqrt(dx * dx + dz * dz); }
            out.push({ id: NONE, rank: r.arterial.rank, kind: r.arterial.kind, anchor: column, from: 0, step: len / n, points: P, span: [0, Math.max(len, (len / n) * n)], width: a.width + f2,
                arterial: a.key, words: [words(a.key.a), 2, words(a.key.b), a.key.piece >>> 0, 0xfffffffe] });
        }
        for (const s of cell.streets) {
            const P = s.points, dx = P[3] - P[0], dz = P[5] - P[2], len = Math.sqrt(dx * dx + dz * dz);
            const G = r.grids[this.#district(s.key.district).pub.grid], part = s.avenue ? G.avenue : G.street;
            out.push({ id: NONE, rank: part.rank ?? (s.avenue ? 2 : 3), kind: part.kind ?? (s.avenue ? 2 : 3), anchor: column, from: 0, step: len, points: P, span: [0, len], width: s.width + f2,
                street: s.key, words: [words(s.key.district), s.key.axis, s.key.line >>> 0, s.key.segment >>> 0, 0xfffffffe] });
        }
        return out;
    }

    /**
     * The column's own stamps: its arterial pieces' and streets' beds, each a corridor flatten (§6.9), then (G2) its
     * terraces, each a rect flatten at priority + 1: its whole blocks' and its cut blocks' lots', in key order (§6.10).
     */
    #ownStamps(owner: Column): readonly Stamp[] {
        const name = colKey(owner);
        const hit = this.#own.get(name);
        if (hit) return hit;
        const cell = this.cell(owner), r = this.#r;
        const c = Number(3n * mod(owner.x, 3n) + mod(owner.z, 3n));
        const out: Stamp[] = [];
        const bed = (P: Float64Array, width: number): void => {
            const points: { x: number; z: number; y: number }[] = [];
            for (let k = 0; k < P.length; k += 3) points.push({ x: P[k], z: P[k + 2], y: P[k + 1] });
            out.push(checkStamp({ id: IDS + c * ID_BLOCK + out.length, priority: r.priority, anchor: owner, falloff: r.falloff, op: 'flatten', amount: 0, shape: { kind: 'corridor', points, width } }));
        };
        for (const a of cell.arterials) bed(a.points, a.width);
        for (const s of cell.streets) bed(s.points, s.width);
        if (this.#lots) {
            const terraces: { readonly key: DistrictLotKey; readonly x: number; readonly z: number; readonly y: number; readonly axis: readonly [number, number]; readonly half: readonly [number, number] }[] = [];
            for (const b of cell.blocks) if (b.y !== undefined) terraces.push({ key: { ...b.key, side: -1, s: -1 }, x: b.x, z: b.z, y: b.y, axis: b.axis, half: b.half });
            for (const t of cell.lots) if (!t.whole) terraces.push(t);
            const dk = (a: DistrictKey, b: DistrictKey): number => keyLess(a, b) ? -1 : keyLess(b, a) ? 1 : 0;
            terraces.sort((p, q) => dk(p.key.district, q.key.district) || p.key.n - q.key.n || p.key.l - q.key.l || p.key.side - q.key.side || p.key.s - q.key.s);
            const p1 = r.priority + 1, f = r.terrace!.falloff;
            for (const t of terraces) {
                out.push(checkStamp({ id: IDS + c * ID_BLOCK + out.length, priority: p1, anchor: owner, falloff: f, op: 'flatten', amount: t.y,
                    shape: { kind: 'rect', x: t.x, z: t.z, half: [t.half[0], t.half[1]], axis: [t.axis[0], t.axis[1]] } }));
            }
        }
        if (out.length > ID_BLOCK) throw new RangeError(`DistrictLayout: column (${owner.x}, ${owner.z}) owns ${out.length} stamps, above 2^24.`);
        this.#own.set(name, out);
        return out;
    }

    /**
     * The layout's stamps that reach the column grown by the terrain's halo, L/N: those of the 3 × 3 columns around it,
     * by owner (z, then x) and place. Join after the game's: `(κ) => [...game(κ), ...layout.stamps(κ)]`.
     */
    stamps(column: Column): readonly Stamp[] {
        checkColumn('DistrictLayout.stamps', column);
        const name = colKey(column);
        const hit = this.#stampCache.get(name);
        if (hit) return hit;
        const L = this.#L, h = L / this.#ground.tileQuads, out: Stamp[] = [];
        for (let dz = -1n; dz <= 1n; dz++) {
            for (let dx = -1n; dx <= 1n; dx++) {
                const owner = { x: column.x + dx, z: column.z + dz };
                if (!isCellAxis(owner.x) || !isCellAxis(owner.z)) continue;
                const sx = Number(dx) * L, sz = Number(dz) * L;
                for (const st of this.#ownStamps(owner)) {
                    const e = stampExtent(st);
                    if (e[0] + sx <= L + h && e[1] + sx >= -h && e[2] + sz <= L + h && e[3] + sz >= -h) out.push(st);
                }
            }
        }
        this.#stampCache.set(name, out);
        return out;
    }

    /**
     * What stands at a point: 2 on a street's or arterial's bed (within its half-width); 6 under a box; 7 in an open
     * block; 5 elsewhere in a whole block, or in a cut block's lot; else 0 (§6.9, §6.10).
     */
    covers(column: Column, x: number, z: number): number {
        checkColumn('DistrictLayout.covers', column);
        const L = this.#L, idx = this.#coverIndex(column);
        const items = x >= 0 && x < L && z >= 0 && z < L ? (idx.buckets.get(Math.floor(x / COVER_BUCKET) + Math.floor(z / COVER_BUCKET) * (L / COVER_BUCKET)) ?? []).map(i => idx.all[i]) : idx.all;
        let best = 0;          // 3 a box, 2 an open block, 1 a block or lot
        for (const it of items) {
            const px = x - it.sx, pz = z - it.sz;
            if (it.kind === 2) {
                const s = it.seg!;
                if (segD2(px, pz, s[0], s[1], s[2], s[3]) < s[4] * s[4]) return 2;
                continue;
            }
            const score = it.kind === 6 ? 3 : it.kind === 7 ? 2 : 1;
            if (score <= best) continue;
            const b = it.rect!, lx = px - b.x, lz = pz - b.z, u = lx * b.axis[0] + lz * b.axis[1], v = -lx * b.axis[1] + lz * b.axis[0];
            if (Math.abs(u) <= b.half[0] && Math.abs(v) <= b.half[1]) best = score;
        }
        return best === 3 ? 6 : best === 2 ? 7 : best === 1 ? 5 : 0;
    }

    /** Everything `covers` tests for a column, from the 3 × 3 owners about it, bucketed by 16 m over its square. */
    #coverIndex(column: Column): CoverIndex {
        const name = colKey(column);
        const hit = this.#covers.get(name);
        if (hit) return hit;
        const L = this.#L, all: CoverItem[] = [];
        for (let dz = -1n; dz <= 1n; dz++) {
            for (let dx = -1n; dx <= 1n; dx++) {
                const owner = { x: column.x + dx, z: column.z + dz };
                if (!isCellAxis(owner.x) || !isCellAxis(owner.z)) continue;
                const sx = Number(dx) * L, sz = Number(dz) * L, cell = this.cell(owner);
                const beds = (P: Float64Array, w: number): void => {
                    for (let k = 0; k + 3 < P.length; k += 3) all.push({ kind: 2, sx, sz, seg: [P[k], P[k + 2], P[k + 3], P[k + 5], w / 2] });
                };
                for (const a of cell.arterials) beds(a.points, a.width);
                for (const s of cell.streets) beds(s.points, s.width);
                for (const b of cell.blocks) if (b.whole) all.push({ kind: b.open ? 7 : 5, sx, sz, rect: b });
                for (const t of cell.lots) if (!t.whole) all.push({ kind: 5, sx, sz, rect: t });
                // a lot's first box holds every part's footprint: the later ones step in. Y1: a decked lot's base, its last
                // box, holds its footprint whole, where its first may be a section; Y2: its part 129 alike
                let last: DistrictLotKey | undefined;
                for (const x of cell.boxes) {
                    const k = x.key;
                    if (last && last.n === k.n && last.l === k.l && last.side === k.side && last.s === k.s && last.district.i === k.district.i && last.district.j === k.district.j) {
                        if (k.part >= BASE_PART) all[all.length - 1] = { kind: 6, sx, sz, rect: { x: x.x, z: x.z, axis: x.axis, half: [x.half[0], x.half[1]] } };
                        continue;
                    }
                    last = k;
                    all.push({ kind: 6, sx, sz, rect: { x: x.x, z: x.z, axis: x.axis, half: [x.half[0], x.half[1]] } });
                }
            }
        }
        const nb = L / COVER_BUCKET, buckets = new Map<number, number[]>(), slack = 1e-6 * L;
        all.forEach((it, id) => {
            let x0: number, x1: number, z0: number, z1: number;
            if (it.seg) {
                const s = it.seg;
                x0 = Math.min(s[0], s[2]) - s[4]; x1 = Math.max(s[0], s[2]) + s[4]; z0 = Math.min(s[1], s[3]) - s[4]; z1 = Math.max(s[1], s[3]) + s[4];
            } else {
                const b = it.rect!, rr = Math.sqrt(b.half[0] * b.half[0] + b.half[1] * b.half[1]);
                x0 = b.x - rr; x1 = b.x + rr; z0 = b.z - rr; z1 = b.z + rr;
            }
            const i0 = Math.max(0, Math.floor((x0 + it.sx - slack) / COVER_BUCKET)), i1 = Math.min(nb - 1, Math.floor((x1 + it.sx + slack) / COVER_BUCKET));
            const j0 = Math.max(0, Math.floor((z0 + it.sz - slack) / COVER_BUCKET)), j1 = Math.min(nb - 1, Math.floor((z1 + it.sz + slack) / COVER_BUCKET));
            for (let j = j0; j <= j1; j++) {
                for (let i = i0; i <= i1; i++) {
                    const k = i + j * nb, list = buckets.get(k);
                    if (list) list.push(id); else buckets.set(k, [id]);
                }
            }
        });
        const idx = { all, buckets };
        this.#covers.set(name, idx);
        return idx;
    }

    /**
     * `[lo, hi]`: every bed height that reaches the column lies within it and, with lots (G2), every terrace and every
     * box's base and top, from the ground's bounds and the recipe alone (§6.8, §6.10, K4).
     */
    bounds(column: Column): readonly [number, number] {
        checkColumn('DistrictLayout.bounds', column);
        const name = colKey(column);
        const hit = this.#bounds.get(name);
        if (hit) return hit;
        let lo = Infinity, hi = -Infinity;
        for (let dz = -2n; dz <= 2n; dz++) {
            for (let dx = -2n; dx <= 2n; dx++) {
                const c = { x: column.x + dx, z: column.z + dz };
                if (!isCellAxis(c.x) || !isCellAxis(c.z)) continue;
                const b = this.#ground0(c);
                lo = Math.min(lo, b[0]); hi = Math.max(hi, b[1]);
            }
        }
        const r = this.#r;
        let top = this.#lots ? hi + r.step / 2 + r.terrace!.curb + r.storey! * tallestStoreys(r) + MM : hi + r.step / 2 + MM;
        let bottom = lo - r.step / 2 - MM;
        if (this.#decks) {
            // Y1 (§6.11): a base sinks less than a storey below its terrace; a stack tops out by its site's ground
            bottom = bottom - Math.max(0, r.storey! - r.terrace!.curb);
            top = Math.max(top, this.#deckTop(column));
        }
        const out = [bottom, top] as const;
        this.#bounds.set(name, out);
        return out;
    }

    /**
     * Y1: the highest a stack and its massing can reach in the column. Over each district whose cell reaches it (its
     * site and cell are hashes: no field and no height is read), its site column's ground top plus step/2 + c + t, the
     * deepest stack's decks and the tallest massing, plus 1 mm (§6.11's "Bounds"). Y2: under a roof, no massing.
     */
    #deckTop(column: Column): number {
        const r = this.#r, Q = BigInt(r.lattice.columns), L = this.#L, dk = r.decks!, S = r.storey!;
        const ci = floorDiv(column.x, Q), cj = floorDiv(column.z, Q);
        let rb = 0;
        for (const g of r.grids) rb = Math.max(rb, blockHalfDiagonal(g));
        const reach = rb + r.arterial.width;
        const extra = r.step / 2 + dk.clearance + dk.slab + dk.pitch * S * deepestStack(r) + (r.roof === true ? 0 : S * tallestStoreys(r)) + MM;
        let top = -Infinity;
        for (let dj = -3n; dj <= 3n; dj++) {
            for (let di = -3n; di <= 3n; di++) {
                const key = { i: ci + di, j: cj + dj }, anchor = { x: key.i * Q, z: key.j * Q };
                if (!(isCellAxis(anchor.x) && isCellAxis(anchor.z) && isCellAxis(anchor.x + Q - 1n) && isCellAxis(anchor.z + Q - 1n))) continue;
                const nb = neighbours(this.#lat, key, this.#offsets, this.#triangles), V = nb.vertices;
                const ox = Number(anchor.x - column.x) * L, oz = Number(anchor.z - column.z) * L;
                let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
                for (let k = 0; k < V.length; k += 2) { x0 = Math.min(x0, V[k]); x1 = Math.max(x1, V[k]); z0 = Math.min(z0, V[k + 1]); z1 = Math.max(z1, V[k + 1]); }
                if (x1 + ox + reach < 0 || x0 + ox - reach > L || z1 + oz + reach < 0 || z0 + oz - reach > L) continue;
                const [sx, sz] = siteOffset(this.#seed, r.lattice.columns, L, r.lattice.jitter, key);
                top = Math.max(top, this.#ground0({ x: anchor.x + BigInt(Math.floor(sx / L)), z: anchor.z + BigInt(Math.floor(sz / L)) })[1] + extra);
            }
        }
        return top;
    }

    // -----------------------------------------------------------------------------------------------------------
    // fields and the ground

    /** The ground's bounds in a column, with the game's stamps: made once. */
    #ground0(c: Column): readonly [number, number] {
        const name = colKey(c);
        let b = this.#groundBounds.get(name);
        if (!b) { b = columnBounds(this.#ground, this.#gameStamps, c); this.#groundBounds.set(name, b); }
        return b;
    }

    #h0(anchor: Column, x: number, z: number): number {
        const L = this.#L, fx = Math.floor(x / L), fz = Math.floor(z / L);
        this.stats.heights++;
        return sampleHeight(this.#ground, this.#seed, this.#gameStamps, { x: anchor.x + BigInt(fx), z: anchor.z + BigInt(fz) }, x - fx * L, z - fz * L);
    }

    #bands(bands: readonly Band[] | undefined, column: Column, x: number, z: number): boolean {
        for (const b of bands ?? []) {
            const v = this.#fieldAt(b.field, column, x, z);
            if ((b.from !== undefined && !(v >= b.from)) || (b.to !== undefined && !(v < b.to))) return false;
        }
        return true;
    }

    #unitField(name: string, column: Column, x: number, z: number): number {
        return Math.max(0, Math.min(this.#fieldAt(name, column, x, z), UNIT_TOP));
    }

    #fieldAt(name: string, column: Column, x: number, z: number): number {
        if (name === 'height') { this.stats.heights++; return sampleHeight(this.#ground, this.#seed, this.#gameStamps, column, x, z); }
        if (name === 'slope') {
            const g = sampleGradient(this.#ground, this.#seed, this.#gameStamps, column, x, z);
            return 1 / Math.sqrt(1 + g[1] * g[1] + g[2] * g[2]);
        }
        if (name.startsWith('noise:')) {
            const n = this.#noises[Number(name.slice(6))];
            const v = sampleHeight(n.recipe, this.#seed, NO_STAMPS, column, x, z);
            return Math.max(0, Math.min((v + n.A) / (2 * n.A), UNIT_TOP));
        }
        const v = this.#fields[name](column, x, z);
        if (typeof v !== 'number' || !Number.isFinite(v)) throw new RangeError(`DistrictLayout: field '${name}' gave ${String(v)} at (${x}, ${z}) in column (${column.x}, ${column.z}); a field is a finite number.`);
        return v;
    }
}

/**
 * The game's stamps, checked once a column (format 2, §6.7): each below the layout's priority, so no game stamp comes
 * after a bed or a terrace (K18), and none with an id in the layout's range.
 */
function checkedGameStamps(source: StampSource, priority: number): StampSource {
    const seen = new Set<string>();
    return (column: Column): readonly Stamp[] => {
        const list = source(column), name = colKey(column);
        if (!seen.has(name)) {
            for (const st of list) {
                if (!(st.priority < priority)) throw new RangeError(`DistrictLayout: the game's stamp ${st.id} in column (${column.x}, ${column.z}) has priority ${st.priority}, not below the layout's ${priority}; lower it, or raise recipe.priority.`);
                if (st.id >= IDS && st.id < IDS + 9 * ID_BLOCK) throw new RangeError(`DistrictLayout: the game's stamp ${st.id} in column (${column.x}, ${column.z}) has an id in the layout's range, [${IDS}, ${IDS + 9 * ID_BLOCK}); renumber it.`);
            }
            seen.add(name);
        }
        return list;
    };
}

/** The squared distance from a point to a segment in x–z (1.3.5's F1 row). */
function segD2(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
    let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    const qx = (ax + t * dx) - px, qz = (az + t * dz) - pz;
    return qx * qx + qz * qz;
}
