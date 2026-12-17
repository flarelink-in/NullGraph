// CS8's decks: docs/city-deck-design.md §6 at spike grade, over 1.3.9's district records (Y0.1).
//
// A DeckWorld stacks decks on each built district with lots, lazily, the first time a column needs it, and keeps it:
// - its frame, its lines A[n] (constant u) and B[l] (constant v), its whole blocks by grid cell, and its crossings'
//   heights, all read back from the records (blocks, streets) of every column its cell reaches;
// - its stack (§6.2): h₀ at the site from the ground without the layout's stamps, rounded to the step; k_lo the least
//   plane clearing it by c; the count by a hash (the depth field's stand-in);
// - its street slabs (§6.3): decked crossings, slabs between whole blocks widened by g/2, canyons on avenues, bridges at
//   decked crossings, each slab standing where its underside clears h⁺ (the terraces and crossings that reach it) by c;
// - its halls (§6.6): floor, ceiling, pillars; and every built lot's base (§6.4), its massing moved onto the top deck;
// - lamps (the game's, not the layout's): under every slab and over the top deck's, every `lamps.spacing` metres, and
//   under each hall's ceiling.
// Not here: the deck graph's pruning (K23, §6.8) and the roof (§6.7); both are Y1's and Y2's.
//
// Positions: one world frame, column (0, 0)'s metres (the spikes' convention); a column's boxes are returned in its own
// frame, as the draw takes them.

import { sampleHeight } from 'null-graph/terrain';

export const BASE_PART = 128, UPPER_PART = 129;
const NONE = () => [];
const colKey = c => `${c.x},${c.z}`;
const dName = k => `${k.i},${k.j}`;
const lotName = k => `${k.district.i},${k.district.j},${k.n},${k.l},${k.side},${k.s}`;
const sameD = (a, b) => a.i === b.i && a.j === b.j;

/** A value in [0, 1) from small integers (FNV-1a over 32-bit words, then a finaliser): the spike's choices. */
export function hash01(...words) {
    let h = 0x811c9dc5 | 0;
    for (const w of words) {
        let x = (typeof w === 'bigint' ? Number(BigInt.asIntN(32, w)) : w) | 0;
        for (let k = 0; k < 4; k++) { h ^= x & 0xff; h = Math.imul(h, 0x01000193); x >>>= 8; }
    }
    h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
}
const seedOf = (...w) => Math.floor(hash01(...w) * 4294967296) >>> 0;
const top = (...xs) => { let m = -Infinity; for (const x of xs) if (x !== undefined && x > m) m = x; return m; };

export class DeckWorld {
    constructor({ layout, recipe, ground, seed, decks }) {
        Object.assign(this, { layout, recipe, ground, seed, decks });
        this.cells = new Map();         // column → the layout's DistrictCell
        this.districts = new Map();     // district → its decks, or null when it has none
        this.ms = { cells: 0, decks: 0 };
    }

    cell(col) {
        const k = colKey(col);
        let x = this.cells.get(k);
        if (!x) { const t = performance.now(); x = this.layout.cell(col); this.ms.cells += performance.now() - t; this.cells.set(k, x); }
        return x;
    }

    /** The districts whose records lie in a column or its eight neighbours: every district that can own a box in it. */
    near(col) {
        const keys = new Map();
        for (let dz = -1n; dz <= 1n; dz++) {
            for (let dx = -1n; dx <= 1n; dx++) {
                const cell = this.cell({ x: col.x + dx, z: col.z + dz });
                for (const r of cell.blocks) keys.set(dName(r.key.district), r.key.district);
                for (const r of cell.streets) keys.set(dName(r.key.district), r.key.district);
            }
        }
        return [...keys.values()];
    }

    /** A column's boxes in its frame: slice 2's, the decked lots' massing raised, then the bases, slabs and pillars it
     *  owns (each by its middle). */
    column(col) {
        const name = colKey(col);
        const ds = this.near(col).map(k => this.district(k)).filter(Boolean);
        const boxes = [], counts = { massing: 0, bases: 0, slabs: 0, pillars: 0 };
        const shiftOf = new Map(ds.map(d => [d.name, d.shift]));
        for (const b of this.cell(col).boxes) {
            const dy = shiftOf.get(dName(b.key.district))?.get(lotName(b.key)) ?? 0;
            boxes.push(dy === 0 ? b : { ...b, y: b.y + dy });
            counts.massing++;
        }
        for (const d of ds) {
            const own = d.byColumn.get(name);
            if (!own) continue;
            for (const kind of ['bases', 'slabs', 'pillars']) for (const b of own[kind]) { boxes.push(b); counts[kind]++; }
        }
        return { column: col, boxes, counts };
    }

    /** A district's decks, made once: null when it is open or has no lots. */
    district(key) {
        const name = dName(key);
        if (this.districts.has(name)) return this.districts.get(name);
        const D = this.layout.district(key), G = D.grid >= 0 ? this.recipe.grids[D.grid] : undefined;
        if (!D.built || !G || !G.lots) { this.districts.set(name, null); return null; }
        const c0 = this.ms.cells, t0 = performance.now();
        const made = this.#make(D, G);
        this.ms.decks += performance.now() - t0 - (this.ms.cells - c0);
        this.districts.set(name, made);
        return made;
    }

    #make(D, G) {
        const { recipe, ground, seed, decks } = this, L = ground.cellSize, S = recipe.storey;
        const H = decks.pitch * S, t = decks.slab, c = decks.clearance, y0 = decks.datum, Y = k => y0 + k * H;
        const di = Number(D.key.i), dj = Number(D.key.j), dk = dName(D.key);
        const g = G.lots.gap, every = G.avenue.every, ws = G.street.width;
        const avenue = n => ((n % every) + every) % every === 0;
        const w = n => (avenue(n) ? G.avenue.width : ws);
        const sx = Number(D.anchor.x) * L + D.x, sz = Number(D.anchor.z) * L + D.z, d0 = D.axis[0], d1 = D.axis[1], e0 = -d1, e1 = d0;
        const toUV = (x, z) => { const px = x - sx, pz = z - sz; return [d0 * px + d1 * pz, e0 * px + e1 * pz]; };
        const toW = (u, v) => [sx + u * d0 + v * e0, sz + u * d1 + v * e1];
        const W = (owner, x, z) => [Number(owner.x) * L + x, Number(owner.z) * L + z];

        // its records, from every column its cell reaches
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (let k = 0; k < D.vertices.length; k += 2) {
            x0 = Math.min(x0, D.vertices[k]); x1 = Math.max(x1, D.vertices[k]); z0 = Math.min(z0, D.vertices[k + 1]); z1 = Math.max(z1, D.vertices[k + 1]);
        }
        const R = { blocks: [], streets: [], lots: [], boxes: [] };
        for (let cx = Math.floor((x0 - 64) / L); cx <= Math.floor((x1 + 64) / L); cx++) {
            for (let cz = Math.floor((z0 - 64) / L); cz <= Math.floor((z1 + 64) / L); cz++) {
                const owner = { x: D.anchor.x + BigInt(cx), z: D.anchor.z + BigInt(cz) }, cell = this.cell(owner);
                for (const rec of cell.blocks) if (sameD(rec.key.district, D.key)) R.blocks.push({ rec, owner });
                for (const rec of cell.streets) if (sameD(rec.key.district, D.key)) R.streets.push({ rec, owner });
                for (const rec of cell.lots) if (sameD(rec.key.district, D.key)) R.lots.push({ rec, owner });
                for (const rec of cell.boxes) if (sameD(rec.key.district, D.key)) R.boxes.push({ rec, owner });
            }
        }

        // the lines: A from the streets of constant u and the blocks, B from the streets of constant v and the blocks
        const A = new Map(), B = new Map();
        for (const { rec, owner } of R.streets) {
            const [x, z] = W(owner, rec.points[0], rec.points[2]), [u, v] = toUV(x, z);
            if (rec.key.axis === 0) A.set(rec.key.line, u); else B.set(rec.key.line, v);
        }
        const cellBlock = new Map(), blocks = [];
        for (const { rec, owner } of R.blocks) {
            const [x, z] = W(owner, rec.x, rec.z), [uc, vc] = toUV(x, z);
            const b = { n: rec.key.n, l: rec.key.l, rows: rec.rows, whole: rec.whole, open: !!rec.open, T: rec.y, uc, vc, hu: rec.half[0], hv: rec.half[1] };
            blocks.push(b);
            for (let r = 0; r < b.rows; r++) cellBlock.set(`${b.n},${b.l + r}`, b);
            if (!A.has(b.n)) A.set(b.n, uc - b.hu - w(b.n) / 2);
            if (!A.has(b.n + 1)) A.set(b.n + 1, uc + b.hu + w(b.n + 1) / 2);
            if (!B.has(b.l)) B.set(b.l, vc - b.hv - ws / 2);
            if (!B.has(b.l + b.rows)) B.set(b.l + b.rows, vc + b.hv + ws / 2);
        }
        const blockAt = (n, l) => cellBlock.get(`${n},${l}`);
        const whole = (n, l) => { const b = blockAt(n, l); return b !== undefined && b.whole && b.T !== undefined; };
        const Tb = (n, l) => blockAt(n, l)?.T;
        const decked = (n, l) => whole(n - 1, l - 1) && whole(n, l - 1) && whole(n - 1, l) && whole(n, l);
        const cross = new Map();
        for (const { rec, owner } of R.streets) {
            for (const e of [0, 1]) {
                const [x, z] = W(owner, rec.points[3 * e], rec.points[3 * e + 2]), [u, v] = toUV(x, z), y = rec.points[3 * e + 1];
                const n = rec.key.axis === 0 ? rec.key.line : rec.key.segment + e, l = rec.key.axis === 0 ? rec.key.segment + e : rec.key.line;
                const a = A.get(n), b = B.get(l);
                if (a !== undefined && b !== undefined && Math.abs(u - a) < 1e-3 && Math.abs(v - b) < 1e-3) cross.set(`${n},${l}`, y);
            }
        }
        const crossAt = (n, l) => cross.get(`${n},${l}`);

        // the stack (§6.2)
        const fx = Math.floor(D.x / L), fz = Math.floor(D.z / L);
        const h0 = sampleHeight(ground, seed, NONE, { x: D.anchor.x + BigInt(fx), z: D.anchor.z + BigInt(fz) }, D.x - fx * L, D.z - fz * L);
        const hr = recipe.step * Math.round(h0 / recipe.step);
        const kLo = Math.ceil((hr + c + t - y0) / H);
        const [c0, c1] = decks.count, count = c0 + Math.min(c1 - c0, Math.floor((c1 - c0 + 1) * hash01(1, di, dj)));
        const kHi = kLo + count - 1, Ytop = Y(kHi);

        // canyons (Q5): each avenue chosen keeps its lowest `kept` decks and is open above
        const kept = new Map();
        for (const n of A.keys()) {
            if (!avenue(n) || hash01(2, di, dj, n) >= decks.canyons.share) continue;
            const [a, b] = decks.canyons.kept;
            kept.set(n, a + Math.min(b - a, Math.floor((b - a + 1) * hash01(3, di, dj, n))));
        }
        const open = (n, k) => kept.has(n) && k >= kLo + kept.get(n);

        // seams (CS8's joins): where a slab meets another end to end at a decked crossing's middle ('end'), or where a
        // cross street's slab meets an avenue's side ('tee'), in the district's frame
        const slabs = [], pillars = [], bases = [], lamps = [], shift = new Map(), seams = [];
        const box = (list, u, v, hu, hv, yb, hh, style, s) => {
            const [x, z] = toW(u, v);
            list.push({ x, z, y: yb, half: [hu, hv, hh], axis: D.axis, style, seed: s });
        };
        const lampsAlong = (u0, v0, u1, v1, y, k) => {
            if (!decks.lamps) return;
            const len = Math.hypot(u1 - u0, v1 - v0), m = Math.max(1, Math.floor(len / decks.lamps.spacing));
            for (let i = 0; i < m; i++) {
                const f = (i + 0.5) / m, [x, z] = toW(u0 + (u1 - u0) * f, v0 + (v1 - v0) * f);
                lamps.push(x, y, z, hash01(9, di, dj, Math.round(x), Math.round(z), k));
            }
        };
        // a slab's lamps: along its middle, under it, and over it on the top deck
        const slabLamps = (u, v, hu, hv, along, k) => {
            if (!decks.lamps) return;
            const ends = along === 'v' ? [u, v - hv, u, v + hv] : [u - hu, v, u + hu, v];
            lampsAlong(...ends, Y(k) - t - decks.lamps.hang, k);
            if (k === kHi) lampsAlong(...ends, Ytop + 5, k + 1);
        };

        // streets in the air (§6.3): lines of constant u, from their segments' records
        let skipped = 0;
        for (const { rec } of R.streets) {
            if (rec.key.axis !== 0) continue;
            const n = rec.key.line, l = rec.key.segment, an = A.get(n), bl = B.get(l), bl1 = B.get(l + 1);
            if (!whole(n - 1, l) || !whole(n, l)) continue;
            if (an === undefined || bl === undefined || bl1 === undefined) { skipped++; continue; }
            const dS = decked(n, l), dE = decked(n, l + 1);
            const vs = dS ? bl : bl + (ws + g) / 2, ve = dE ? bl1 : bl1 - (ws + g) / 2;
            if (!(ve > vs)) continue;
            const hp = top(Tb(n - 1, l), Tb(n, l), crossAt(n, l), crossAt(n, l + 1),
                ...(dS ? [Tb(n - 1, l - 1), Tb(n, l - 1), crossAt(n - 1, l), crossAt(n + 1, l)] : []),
                ...(dE ? [Tb(n - 1, l + 1), Tb(n, l + 1), crossAt(n - 1, l + 1), crossAt(n + 1, l + 1)] : []));
            for (let k = kLo; k <= kHi; k++) {
                if (open(n, k) || Y(k) - t < hp + c) continue;
                const hu = (w(n) + g) / 2, hv = (ve - vs) / 2, vm = (vs + ve) / 2;
                box(slabs, an, vm, hu, hv, Y(k) - t, t / 2, decks.style, seedOf(10, di, dj, 0, n, l, k));
                if (dS) seams.push({ kind: 'end', u: an, v: bl, k });
                slabLamps(an, vm, hu, hv, 'v', k);
            }
        }
        // lines of constant v: between the u-lines' slab planes, reaching across an open canyon as a bridge
        const vSeg = new Map();
        for (const { rec } of R.streets) {
            if (rec.key.axis !== 1) continue;
            const l = rec.key.line, n = rec.key.segment;
            if (!whole(n, l - 1) || !whole(n, l) || blockAt(n, l - 1) === blockAt(n, l)) continue;
            const an = A.get(n), an1 = A.get(n + 1), bl = B.get(l);
            if (an === undefined || an1 === undefined || bl === undefined) { skipped++; continue; }
            vSeg.set(`${l},${n}`, { l, n, an, an1, bl, hp: top(Tb(n, l - 1), Tb(n, l), crossAt(n, l), crossAt(n + 1, l)) });
        }
        const stands = (l, n, k, extra) => { const s = vSeg.get(`${l},${n}`); return s !== undefined && Y(k) - t >= top(s.hp, ...extra) + c; };
        let bridges = 0;
        for (const s of vSeg.values()) {
            const { l, n, an, an1, bl } = s;
            for (let k = kLo; k <= kHi; k++) {
                if (!stands(l, n, k, [])) continue;
                let us = an + (w(n) + g) / 2, ue = an1 - (w(n + 1) + g) / 2, bridge = 0;
                const near = m => [crossAt(m, l - 1), crossAt(m, l + 1)];
                if (open(n, k) && decked(n, l) && stands(l, n, k, near(n)) && stands(l, n - 1, k, near(n))) { us = an; bridges++; bridge |= 1; }
                if (open(n + 1, k) && decked(n + 1, l) && stands(l, n, k, near(n + 1)) && stands(l, n + 1, k, near(n + 1))) { ue = an1; bridges++; bridge |= 2; }
                if (!(ue > us)) continue;
                const hu = (ue - us) / 2, hv = (ws + g) / 2, um = (us + ue) / 2;
                box(slabs, um, bl, hu, hv, Y(k) - t, t / 2, decks.style, seedOf(10, di, dj, 1, l, n, k));
                if (!(bridge & 1)) seams.push({ kind: 'tee', u: us, v: bl, k });
                slabLamps(um, bl, hu, hv, 'u', k);
            }
        }
        const streetSlabs = slabs.length;

        // halls (§6.6): a floor and a ceiling over the block shrunk by g/2, pillars between, its bases cut
        const halls = new Map(), hallList = [];
        for (const b of blocks) {
            if (!b.whole || b.open || b.T === undefined || hash01(4, di, dj, b.n, b.l) >= decks.halls.share) continue;
            const [la, lb] = decks.halls.levels, span = la + Math.min(lb - la, Math.floor((lb - la + 1) * hash01(5, di, dj, b.n, b.l)));
            const room = kHi - (kLo - 1) - span;
            if (room < 0) continue;
            const a = kLo - 1 + Math.min(room, Math.floor((room + 1) * hash01(6, di, dj, b.n, b.l))), bb = a + span;
            if (a >= kLo ? Y(a) - t < b.T + c : Y(bb) - t < b.T + c) continue;
            const floorTop = a >= kLo ? Y(a) : b.T, hu = b.hu - g / 2, hv = b.hv - g / 2;
            const h = { a, b: bb, floorTop, ceiling: Y(bb) - t, n: b.n, l: b.l, uc: b.uc, vc: b.vc, hu, hv };
            halls.set(b, h); hallList.push(h);
            if (a >= kLo) box(slabs, b.uc, b.vc, hu, hv, Y(a) - t, t / 2, decks.style, seedOf(11, di, dj, b.n, b.l, a));
            box(slabs, b.uc, b.vc, hu, hv, Y(bb) - t, t / 2, decks.style, seedOf(11, di, dj, b.n, b.l, bb));
            const sp = decks.halls.spacing, ph = decks.halls.half;
            const mu = Math.floor((hu - ph) / sp), mv = Math.floor((hv - ph) / sp);
            for (let i = -mu; i <= mu; i++) {
                for (let j = -mv; j <= mv; j++) {
                    box(pillars, b.uc + i * sp, b.vc + j * sp, ph, ph, floorTop, (Y(bb) - t - floorTop) / 2, decks.halls.style, seedOf(12, di, dj, b.n, b.l, i, j));
                }
            }
            if (decks.lamps) for (let i = -mu; i < mu; i++) lampsAlong(b.uc + (i + 0.5) * sp, b.vc - hv + 6, b.uc + (i + 0.5) * sp, b.vc + hv - 6, Y(bb) - t - decks.lamps.hang, bb);
        }

        // buildings through the decks (§6.4): each built lot of a whole block below the top deck gets a base
        const built = new Set();
        for (const { rec } of R.boxes) built.add(lotName(rec.key));
        for (const { rec: lot, owner } of R.lots) {
            const name = lotName(lot.key);
            if (!lot.whole || !built.has(name) || !(lot.y < Ytop)) continue;
            const sunk = y0 + S * Math.floor((lot.y - y0) / S);
            const [x, z] = W(owner, lot.x, lot.z);
            const fu = lot.half[0] - g / 2, fv = lot.half[1] - g / 2;
            const hall = halls.get(blockAt(lot.key.n, lot.key.l));
            const piece = (yb, yt, part) => {
                if (yt > yb) bases.push({ x, z, y: yb, half: [fu, fv, (yt - yb) / 2], axis: lot.axis, style: lot.style, seed: lot.seed, key: { ...lot.key, part } });
            };
            if (!hall) piece(sunk, Ytop, BASE_PART);
            else { if (hall.a >= kLo) piece(sunk, Y(hall.a) - t, BASE_PART); if (hall.b < kHi) piece(Y(hall.b), Ytop, UPPER_PART); }
            shift.set(name, Ytop - lot.y);
        }

        // each new box to the column holding its middle, in that column's frame
        const byColumn = new Map();
        const place = (list, kind) => {
            for (const b of list) {
                const cx = Math.floor(b.x / L), cz = Math.floor(b.z / L), k = `${cx},${cz}`;
                let o = byColumn.get(k);
                if (!o) { o = { bases: [], slabs: [], pillars: [] }; byColumn.set(k, o); }
                o[kind].push({ ...b, x: b.x - cx * L, z: b.z - cz * L });
            }
        };
        place(bases, 'bases'); place(slabs, 'slabs'); place(pillars, 'pillars');
        return {
            key: D.key, name: dk, site: [sx, sz], axis: D.axis, grid: D.grid, h0, kLo, kHi, Ytop, H, t, g, ws, datum: y0,
            A: [...A].sort((p, q) => p[0] - q[0]), B: [...B].sort((p, q) => p[0] - q[0]), avenueEvery: every, avenueWidth: G.avenue.width,
            canyons: [...kept].sort((p, q) => p[0] - q[0]), halls: hallList, blocks: blocks.length, crossings: cross.size, skipped, bridges,
            counts: { slabs: slabs.length, streetSlabs, bases: bases.length, pillars: pillars.length, lamps: lamps.length / 4 },
            shift, byColumn, lamps: Float32Array.from(lamps), toW, toUV, seams,
        };
    }
}
