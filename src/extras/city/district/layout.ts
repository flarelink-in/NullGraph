// The district layout (docs/city-district-design.md §5–§6.9), G1: districts on a lattice of whole columns, their
// borders (K14) and arterials, each built district's grid, its streets clipped to it and its blocks. A district is made
// once a worker, in its anchor column's frame, from the seed, the recipe and the data at its sites and street ends; a
// column's records are those whose middles it holds, so any column that needs one gets the same bytes (K1, K2).

import type { Column, Stamp, StampSource, TerrainRecipe } from '../../terrain/types';
import { sampleGradient, sampleHeight } from '../../terrain/ground';
import { columnBounds } from '../../terrain/bounds';
import { checkColumn, checkStamp, isCellAxis, stampExtent } from '../../terrain/validate';
import { choose, weightTotal } from '../hash';
import type { Band, Field } from '../types';
import { noiseRecipe } from '../validate';
import { DTAG, NONE, districtHash, unit } from './hash';
import { keyLess, keyStr, neighbours, siteOffset, type Lattice } from './sites';
import type { Arterial, Block, District, DistrictCaps, DistrictCell, DistrictChoices, DistrictKey, DistrictRecipe, DistrictRoad, Street } from './types';
import { DEFAULT_DISTRICT_CAPS, blockHalfDiagonal, checkDistrictRecipe } from './validate';

const IDS = 2147483648 + 9 * 134217728;   // 2^31 + 9·2^27: above the road layout's stamp ids (§6.9)
const ID_BLOCK = 16777216;                 // 2^24 a column
const PIECE = 512;                         // metres: an arterial piece at most
const POINT = 64;                          // metres: an arterial's points at most this far apart
const MM = 0.001;
const UNIT_TOP = 1 - 1 / 16777216;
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
    records?: { readonly arterials: Owned<Arterial>[]; readonly streets: Owned<Street>[]; readonly blocks: Owned<Block>[] };
}
interface Plan { readonly line: (axis: 0 | 1, n: number) => number; readonly n0: number; readonly n1: number; readonly l0: number; readonly l1: number }
interface Owned<T> { readonly owner: Column; readonly rec: T }

export class DistrictLayout {
    /** Metres: a column's records depend on no data farther than this from its square (§6.9). */
    readonly reach: number;
    readonly stats = { districts: 0, heights: 0 };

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
    readonly #offsets = new Map<string, [number, number]>();
    readonly #triangles = new Map<string, boolean>();
    readonly #made = new Map<string, Made>();
    readonly #cells = new Map<string, DistrictCell>();
    readonly #stampCache = new Map<string, readonly Stamp[]>();
    readonly #own = new Map<string, readonly Stamp[]>();
    readonly #bounds = new Map<string, readonly [number, number]>();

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
        this.#gameStamps = inputs.ground.stamps;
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
    }

    // -----------------------------------------------------------------------------------------------------------
    // districts

    /** District `key`, made once: its site, frame, grid, neighbours and cell. */
    district(key: DistrictKey): District {
        if (typeof key?.i !== 'bigint' || typeof key?.j !== 'bigint') throw new RangeError('DistrictLayout.district: a key is { i, j }, two bigints.');
        return this.#district(key).pub;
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

    #records(made: Made): NonNullable<Made['records']> {
        if (made.records) return made.records;
        const r = this.#r, D = made.pub, L = this.#L, key = D.key;
        const arterials: Owned<Arterial>[] = [], streets: Owned<Street>[] = [], blocks: Owned<Block>[] = [];
        made.records = { arterials, streets, blocks };
        if (!made.real) return made.records;
        const sx = D.x, sz = D.z, d0 = D.axis[0], d1 = D.axis[1], e0 = -d1, e1 = d0;
        const toW = (u: number, v: number): [number, number] => [(sx + u * d0) + v * e0, (sz + u * d1) + v * e1];
        const owned = (x: number, z: number): { owner: Column; fx: number; fz: number } => {
            const fx = Math.floor(x / L), fz = Math.floor(z / L);
            return { owner: { x: D.anchor.x + BigInt(fx), z: D.anchor.z + BigInt(fz) }, fx, fz };
        };
        // h₀ rounded to the step; NaN in a column beyond the i64 range, and the record with it is none (§6.9)
        const y = (x: number, z: number): number => {
            const fx = Math.floor(x / L), fz = Math.floor(z / L);
            if (!isCellAxis(D.anchor.x + BigInt(fx)) || !isCellAxis(D.anchor.z + BigInt(fz))) return NaN;
            const h = this.#h0(D.anchor, x, z);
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

        // streets: a segment between two crossings, clipped to the cell shrunk by the arterial's half-width
        const street = (axis: 0 | 1, ln: number, seg: number, pu: number, pv: number, qu: number, qv: number): void => {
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
            const ya = y(a[0], a[1]), yb = y(b[0], b[1]);
            if (Number.isNaN(ya) || Number.isNaN(yb)) return;
            const P = new Float64Array([a[0] - mid.fx * L, ya, a[1] - mid.fz * L, b[0] - mid.fx * L, yb, b[1] - mid.fz * L]);
            streets.push({ owner: mid.owner, rec: { key: { district: key, axis, line: ln, segment: seg }, avenue: axis === 0 && avenue(ln), points: P, width: widthOf(axis, ln) } });
        };
        for (let n = n0; n <= n1; n++) for (let l = l0; l < l1; l++) street(0, n, l, A[n - n0], B[l - l0], A[n - n0], B[l + 1 - l0]);
        for (let l = l0; l <= l1; l++) for (let n = n0; n < n1; n++) if (!dropped(l, n)) street(1, l, n, A[n - n0], B[l - l0], A[n + 1 - n0], B[l - l0]);

        // blocks: each cell, shrunk by its lines' half-widths; two rows merge across a dropped street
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
                blocks.push({ owner: mid.owner, rec: { key: { district: key, n, l }, rows, whole: k === 4, x: c[0] - mid.fx * L, z: c[1] - mid.fz * L, axis: D.axis, half: [(bu1 - bu0) / 2, (bv1 - bv0) / 2] } });
            }
        }
        return made.records;
    }

    // -----------------------------------------------------------------------------------------------------------
    // columns

    /** The column's records: arterial pieces, streets and blocks whose middles it holds, in key order. */
    cell(column: Column): DistrictCell {
        checkColumn('DistrictLayout.cell', column);
        const name = colKey(column);
        const hit = this.#cells.get(name);
        if (hit) return hit;
        const r = this.#r, Q = BigInt(r.lattice.columns), L = this.#L;
        const ci = floorDiv(column.x, Q), cj = floorDiv(column.z, Q);
        let rb = 0;
        for (const g of r.grids) rb = Math.max(rb, blockHalfDiagonal(g));
        const arterials: Arterial[] = [], streets: Street[] = [], blocks: Block[] = [];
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
            {
                const rec = this.#records(made);
                const mine = (o: Column): boolean => o.x === column.x && o.z === column.z;
                for (const a of rec.arterials) if (mine(a.owner)) arterials.push(a.rec);
                for (const s of rec.streets) if (mine(s.owner)) streets.push(s.rec);
                for (const b of rec.blocks) if (mine(b.owner)) blocks.push(b.rec);
            }
        }
        const dk = (a: DistrictKey, b: DistrictKey): number => keyLess(a, b) ? -1 : keyLess(b, a) ? 1 : 0;
        arterials.sort((p, q) => dk(p.key.a, q.key.a) || dk(p.key.b, q.key.b) || p.key.piece - q.key.piece);
        streets.sort((p, q) => dk(p.key.district, q.key.district) || p.key.axis - q.key.axis || p.key.line - q.key.line || p.key.segment - q.key.segment);
        blocks.sort((p, q) => dk(p.key.district, q.key.district) || p.key.n - q.key.n || p.key.l - q.key.l);
        const cell = { arterials, streets, blocks };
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

    /** The column's own beds: its arterial pieces, then its streets, each a corridor flatten, numbered (§6.9). */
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
        if (out.length > ID_BLOCK) throw new RangeError(`DistrictLayout: column (${owner.x}, ${owner.z}) owns ${out.length} beds, above 2^24.`);
        this.#own.set(name, out);
        return out;
    }

    /**
     * The layout's beds that reach the column grown by the terrain's halo, L/N: those of the 3 × 3 columns around it, by
     * owner (z, then x) and place. Join after the game's: `(κ) => [...game(κ), ...layout.stamps(κ)]`.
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

    /** 2 on a street's or arterial's bed (within its half-width), 5 in a whole block, else 0 (§6.9). */
    covers(column: Column, x: number, z: number): number {
        checkColumn('DistrictLayout.covers', column);
        const L = this.#L;
        let block = false;
        for (let dz = -1n; dz <= 1n; dz++) {
            for (let dx = -1n; dx <= 1n; dx++) {
                const owner = { x: column.x + dx, z: column.z + dz };
                if (!isCellAxis(owner.x) || !isCellAxis(owner.z)) continue;
                const px = x - Number(dx) * L, pz = z - Number(dz) * L, cell = this.cell(owner);
                const onBed = (P: Float64Array, w: number): boolean => {
                    for (let k = 0; k + 3 < P.length; k += 3) if (segD2(px, pz, P[k], P[k + 2], P[k + 3], P[k + 5]) < (w / 2) * (w / 2)) return true;
                    return false;
                };
                for (const a of cell.arterials) if (onBed(a.points, a.width)) return 2;
                for (const s of cell.streets) if (onBed(s.points, s.width)) return 2;
                if (!block) {
                    for (const b of cell.blocks) {
                        if (!b.whole) continue;
                        const lx = px - b.x, lz = pz - b.z, u = lx * b.axis[0] + lz * b.axis[1], v = -lx * b.axis[1] + lz * b.axis[0];
                        if (Math.abs(u) <= b.half[0] && Math.abs(v) <= b.half[1]) { block = true; break; }
                    }
                }
            }
        }
        return block ? 5 : 0;
    }

    /** `[lo, hi]`: every bed height that reaches the column lies within it, from the ground's bounds alone (§6.8). */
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
                const b = columnBounds(this.#ground, this.#gameStamps, c);
                lo = Math.min(lo, b[0]); hi = Math.max(hi, b[1]);
            }
        }
        const out = [lo - this.#r.step / 2 - MM, hi + this.#r.step / 2 + MM] as const;
        this.#bounds.set(name, out);
        return out;
    }

    // -----------------------------------------------------------------------------------------------------------
    // fields and the ground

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

/** The squared distance from a point to a segment in x–z (1.3.5's F1 row). */
function segD2(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
    let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    const qx = (ax + t * dx) - px, qz = (az + t * dz) - pz;
    return qx * qx + qz * qz;
}
