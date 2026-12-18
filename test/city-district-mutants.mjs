// "Each test is seen failing first" (docs/city-district-design.md §9, docs/city-deck-design.md §9), for G1, G2, Y1 and Y2: each
// mutant below breaks one rule of the district layout in the built dist/city.js (or, for DH13, a declaration); the test
// that guards the rule must then fail. The file is restored after each, whatever happens.
//
//   node test/city-district-mutants.mjs [<test> [<why>]]   (after npm run build:lib; <test>, a pattern such as YH or DH5,
//                                                   runs the mutants of the tests it matches, and <why> those of them
//                                                   whose description it matches; the tests: node --test
//                                                   test/city-district.test.mjs test/city-district-lots.test.mjs
//                                                   test/city-deck.test.mjs). Each row prints as its mutant ends, so a
//                                                   run stopped part way keeps what it found.

import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(root, 'dist', 'city.js');
const DECLARATIONS = join(root, 'dist', 'extras', 'city', 'district', 'types.d.ts');
const LOTS = 'city-district-lots.test.mjs';       // G2's DH6, DH7, DH8, DH13 and DH15; the rest are in city-district.test.mjs
const DECKS = 'city-deck.test.mjs';               // Y1's and Y2's YH3–YH12; YH1 is in DH1

const MUTANTS = [
    { test: 'DH1', why: 'a site\'s tag changed', edits: [['tag2("DSIX")', 'tag2("DSIY")']] },
    { test: 'DH1', why: 'the grid\'s last line dropped from its range', edits: [['const n0 = index(0, u0), n1 = index(0, u1) + 1,', 'const n0 = index(0, u0), n1 = index(0, u1),']] },
    { test: 'DH1', why: 'an arterial beyond the i64 range kept, its heights NaN', edits: [[' || pts.some(Number.isNaN)) continue;', ') continue;']] },
    { test: 'DH1', why: 'a street beyond the i64 range kept, its heights NaN', edits: [['if (Number.isNaN(ya) || Number.isNaN(yb)) return;', '']] },
    { test: 'DH3', why: 'the column cache keyed by x alone: a column leaking into another', edits: [['var colKey2 = (c) => `${c.x},${c.z}`;', 'var colKey2 = (c) => `${c.x}`;']] },
    { test: 'DH4', why: 'every record near the column emitted, not only its own', edits: [['const mine = (o) => o.x === column.x && o.z === column.z;', 'const mine = (o) => true;']] },
    { test: 'DH4', why: 'a street owned by its first end, not its middle', edits: [['const mid = owned((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);', 'const mid = owned(a[0], a[1]);']] },
    { test: 'DH4', why: 'both districts of a border emit its arterial', edits: [['if (!keyLess(key, q)) return;', '']] },
    { test: 'DH5', why: 'blocks kept clear of the arterial\'s half-width only, its gap forgotten', edits: [['const mS = W / 2, mB = W / 2 + r.arterial.gap;', 'const mS = W / 2, mB = W / 2;']] },
    { test: 'DH5', why: 'a block whole with three corners inside', edits: [['whole: k === 4,', 'whole: k >= 3,']] },
    { test: 'DH11', why: 'the districts cap not checked', edits: [['if (++read > this.#caps.districts)', 'if (++read > Infinity)']] },
    { test: 'DH11', why: 'districts planned one at a time with their records: heights read before a later district\'s caps', edits: [['for (const made of reading) this.#plan(made);', '']] },
    { test: 'DH12', why: 'every district reading the game\'s choice for (0, 0)', edits: [['const choice = real && this.#choices ? this.#choices(key) : void 0;', 'const choice = real && this.#choices ? this.#choices({ i: 0n, j: 0n }) : void 0;']] },
    { test: 'DH14', why: 'the tie rule lifting the second-least key, not the least', edits: [['for (let k = 0; D === 0n && k < 4; k++) D = incircleBig(P, order[k]);', 'for (let k = 1; D === 0n && k < 4; k++) D = incircleBig(P, order[k]);']] },
    { test: 'DH14', why: 'a triangle tested against the 3 × 3 squares about its least site, not 7 × 7', edits: [['for (const d of ring(a, 3))', 'for (const d of ring(a, 1))']] },
    { test: 'DH14', why: 'a vertex not by the gate\'s row: a reciprocal for the division', edits: [['x: a[0] + (Cz * B2 - Bz * C24) / D, z: a[1] + (Bx * C24 - Cx * B2) / D', 'x: a[0] + (Cz * B2 - Bz * C24) * (1 / D), z: a[1] + (Bx * C24 - Cx * B2) * (1 / D)']] },
    // G2 (§6.10)
    { test: 'DH1', why: 'a run\'s width hashed under another tag', edits: [['tag2("LWID")', 'tag2("LWIX")']] },
    { test: 'DH1', why: 'a block of a grid without lots given G2\'s fields: format 1\'s bytes changed', edits: [['for (const b of rects) record(b);', 'for (const b of rects) record(b, { open: false });']] },
    { test: 'DH4', why: 'a lot owned by its block\'s owner, not its own middle\'s', edits: [['lots.push({ owner: mid.owner, rec:', 'lots.push({ owner: b.owner, rec:']] },
    { test: 'DH4', why: 'covers\' buckets cut short of an item\'s reach', edits: [['slack = 1e-6 * L;', 'slack = -4;']] },
    { test: 'DH4', why: 'covers forgetting the cut blocks\' lots', edits: [['for (const t of cell.lots) if (!t.whole) all.push({ kind: 5, sx, sz, rect: t });', '']] },
    { test: 'DH4', why: 'terraces at the beds\' priority', edits: [['const p1 = r.priority + 1, f = r.terrace.falloff;', 'const p1 = r.priority, f = r.terrace.falloff;']] },
    { test: 'DH5', why: 'a cut block\'s lots kept across its border', edits: [['if (!b.whole && !(inside(c.u0, c.v0, mB) && inside(c.u1, c.v0, mB) && inside(c.u0, c.v1, mB) && inside(c.u1, c.v1, mB))) continue;', '']] },
    { test: 'DH5', why: 'a building on its lot\'s edge, the gap forgotten', edits: [['const g2 = LR.gap / 2, fu = hu - g2, fv = hv - g2;', 'const g2 = 0, fu = hu - g2, fv = hv - g2;']] },
    { test: 'DH6', file: LOTS, why: 'a terrace not rounded to the storey: off the f32 grid', edits: [['return Math.min(Math.max(S * Math.round(h / S), lo2), hi2) + 0;', 'return Math.min(Math.max(h, lo2), hi2) + 0;']] },
    { test: 'DH6', file: LOTS, why: 'a terrace wider than its lot, into its neighbour\'s footprint', edits: [['half: [t.half[0], t.half[1]], axis: [t.axis[0], t.axis[1]]', 'half: [t.half[0] + 2, t.half[1] + 2], axis: [t.axis[0], t.axis[1]]']] },
    { test: 'DH7', file: LOTS, why: 'a lot kept whose gate lies off its street', edits: [['if (run === void 0 || !(run[0] <= along && along <= run[1])) continue;', '']] },
    { test: 'DH8', file: LOTS, why: 'bounds without the buildings', edits: [['r.storey * tallestStoreys(r) + MM3', '0 + MM3']] },
    { test: 'DH11', why: 'caps.lots not checked', edits: [['if (count > this.#caps.lots)', 'if (count > Infinity)']] },
    { test: 'DH11', why: 'caps.boxes not checked', edits: [['if (boxes.length + slabs.length + pillars.length > this.#caps.boxes)', 'if (boxes.length + slabs.length + pillars.length > Infinity)']] },
    { test: 'DH11', why: 'a game\'s stamp at or above the layout\'s priority let through', edits: [['if (!(st.priority < priority))', 'if (false)']] },
    { test: 'DH12', why: 'density read in the next column', edits: [['this.#unitField(r.density, mid.owner, lx, lz)', 'this.#unitField(r.density, { x: mid.owner.x + 1n, z: mid.owner.z }, lx, lz)']] },
    { test: 'DH13', file: LOTS, target: DECLARATIONS, why: 'a game named in a declaration', edits: [['/** The street it fronts. */', '/** The street it fronts (Orion Racer\'s avenues). */']] },
    { test: 'DH15', file: LOTS, why: 'a corner\'s tie going to the line of constant v', edits: [['if (rankU(un) <= rankV)', 'if (rankU(un) < rankV)']] },
    { test: 'DH15', file: LOTS, why: 'a tower\'s chance blind to density', edits: [['Tw.share * rho * (c.side >= 4', 'Tw.share * (c.side >= 4']] },
    { test: 'DH15', file: LOTS, why: 'sections not stepping back', edits: [['const ins = Tw.inset + k * Tw.setback,', 'const ins = Tw.inset,']] },
    { test: 'DH15', file: LOTS, why: 'the crown on the podium, not the last section', edits: [['      top = [pu, pv];', '      if (n === 0) top = [pu, pv];']] },
    // Y1 (docs/city-deck-design.md §6.11)
    { test: 'DH1', why: 'Y1: a canyon chosen under another tag', edits: [['tag2("YCAN")', 'tag2("YCAX")']] },
    { test: 'DH1', why: 'Y1: a slab\'s seed hashed under another tag', edits: [['tag2("YSED")', 'tag2("YSEX")']] },
    { test: 'DH11', why: 'Y1: lots in a format 1 recipe refused as format 3\'s', edits: [["lots and buildings are format 2's; set format 2.", "lots and buildings are format 3's; set format 3."]] },
    { test: 'YH3', file: DECKS, why: 'a slab\'s seed counted in the order slabs are made', edits: [['seed: lotHash(this.#seed, DTAG.SLAB, 0, key.i, key.j, s.axis, s.line, s.seg, s.k)', 'seed: this.stats.slabs']] },
    { test: 'YH4', file: DECKS, why: 'a slab owned by a point 40 m from its middle', edits: [['const w = x.toW((s.u0 + s.u1) / 2, (s.v0 + s.v1) / 2), mid = x.owned(w[0], w[1]);', 'const w = x.toW((s.u0 + s.u1) / 2, (s.v0 + s.v1) / 2), mid = x.owned(w[0] - 40, w[1]);']] },
    { test: 'YH4', file: DECKS, why: 'a base from its terrace, not sunk to the storey lattice', edits: [['return (y64 + S64 * q) / 64;', 'return T;']] },
    { test: 'YH4', file: DECKS, why: 'covers forgetting a base wider than its lot\'s first box', edits: [['if (k.part >= BASE_PART) all[all.length - 1] =', 'if (false) all[all.length - 1] =']] },
    { test: 'YH5', file: DECKS, why: 'the stack\'s lowest plane clearing the site\'s ground without c', edits: [['const N = 64 * (h0 + dk.clearance + dk.slab - dk.datum);', 'const N = 64 * (h0 + dk.slab - dk.datum);']] },
    { test: 'YH5', file: DECKS, why: 'a plane 2^-6 m off the lattice', edits: [['return (64 * dk.datum + k * (dk.pitch * (64 * this.#r.storey))) / 64;', 'return (64 * dk.datum + k * (dk.pitch * (64 * this.#r.storey)) + 1) / 64;']] },
    { test: 'YH6', file: DECKS, why: 'a decked lot\'s massing on its terrace, inside its base', edits: [['const stand = deck === void 0 ? y : deck.top,', 'const stand = y,']] },
    { test: 'YH6', file: DECKS, why: 'a slab of a line of constant v 1 m into the slabs it abuts', edits: [['u0: bs ? a(s.n) : s.u0,', 'u0: bs ? a(s.n) : s.u0 - 1,']] },
    { test: 'YH6', file: DECKS, why: 'slabs half a metre wider than the gap allows, into the lots\' footprints', edits: [['const hw = (x.widthOf(0, n) + g) / 2,', 'const hw = (x.widthOf(0, n) + g) / 2 + 0.5,']] },
    { test: 'YH7', file: DECKS, why: 'h⁺ forgetting the terraces', edits: [['h = Math.max(h, tr.y);', 'h = h;']] },
    { test: 'YH7', file: DECKS, why: 'slabs standing on h⁺, c forgotten', edits: [['const stands = (h, k) => Y(k) - t >= h + c;', 'const stands = (h, k) => Y(k) - t >= h;']] },
    { test: 'YH7', file: DECKS, why: 'slabs kept clear of the arterial\'s half-width only: its falloff and other districts\' beds forgotten', edits: [['const mY = Math.max(W / 2 + f, widestLine(r) / 2 + f - W / 2) + eps;', 'const mY = W / 2;']] },
    { test: 'YH8', file: DECKS, why: 'a slab kept outside the ground\'s component', edits: [['if (find(i + 1) !== 0) {', 'if (false) {']] },
    { test: 'YH8', file: DECKS, why: 'a slab of a line of constant v joined to one of constant u at a crossing not decked, where they meet at a corner alone', edits: [['if (decked(n, s.line)) for (const l of [s.line - 1, s.line])', 'if (true) for (const l of [s.line - 1, s.line])']] },
    { test: 'YH9', file: DECKS, why: 'bounds without the decks\' top', edits: [['top = Math.max(top, this.#deckTop(column));', '']] },
    { test: 'YH9', file: DECKS, why: 'bounds without a base sinking under its terrace', edits: [['bottom = bottom - Math.max(0, r.storey - r.terrace.curb);', '']] },
    { test: 'YH11', file: DECKS, why: 'decks in a format 2 recipe let through', edits: [['if (late !== void 0) fail2(`format ${r.format} has no ${late}: decks', 'if (false) fail2(`format ${r.format} has no ${late}: decks']] },
    { test: 'YH11', file: DECKS, why: 'caps.boxes blind to slabs', edits: [['if (boxes.length + slabs.length + pillars.length > this.#caps.boxes) {', 'if (boxes.length + pillars.length > this.#caps.boxes) {']] },
    { test: 'YH11', file: DECKS, why: 'a stack made before its district\'s caps', edits: [['    this.#plan(made);\n    const dk = r.decks', '    const dk = r.decks']] },
    { test: 'YH12', file: DECKS, why: 'the depth read in the next column', edits: [['const v = this.#unitField(r.depth, { x: D.anchor.x + BigInt(fx),', 'const v = this.#unitField(r.depth, { x: D.anchor.x + BigInt(fx) + 1n,']] },
    // Y2 (docs/city-deck-design.md §6.11's rows for Y2)
    { test: 'DH1', why: 'Y2: a hall chosen under another tag', edits: [['tag2("YHAL")', 'tag2("YHAX")']] },
    { test: 'DH1', why: 'Y2: block slabs sorted before street slabs', edits: [['return a ? -1 : b ? 1 :', 'return a ? 1 : b ? -1 :']] },
    { test: 'DH1', why: 'Y2: pillars sorted by place before block', edits: [['p.key.n - q.key.n || p.key.l - q.key.l || p.key.i - q.key.i || p.key.j - q.key.j);', 'p.key.i - q.key.i || p.key.j - q.key.j || p.key.n - q.key.n || p.key.l - q.key.l);']] },
    { test: 'YH4', file: DECKS, why: 'a part 128 up to its hall\'s floor\'s top, t forgotten', edits: [['base(deck.sunk, this.#plane(h.a) - t, BASE_PART);', 'base(deck.sunk, this.#plane(h.a), BASE_PART);']] },
    { test: 'YH4', file: DECKS, why: 'a part 129 from its hall\'s ceiling\'s underside', edits: [['base(this.#plane(h.b), end, UPPER_PART);', 'base(this.#plane(h.b) - t, end, UPPER_PART);']] },
    { test: 'YH4', file: DECKS, why: 'an empty part 129 made where its hall reaches the top deck', edits: [['if (!(y1 > y0)) return;', 'if (!(y1 >= y0)) return;']] },
    { test: 'YH4', file: DECKS, why: 'a base under the roof up to the top deck, into the roof', edits: [['end = deck.roofed ? deck.top - t : deck.top,', 'end = deck.top,']] },
    { test: 'YH4', file: DECKS, why: 'massing kept under the roof', edits: [['if (deck.roofed) boxes.length = before;', 'if (false) boxes.length = before;']] },
    { test: 'YH4', file: DECKS, why: 'under a roof, a lot in the stack by its terrace, its block bearing no roof', edits: [['(roof ? bd?.roofed === true : yl < top)', '(yl < top)']] },
    { test: 'YH4', file: DECKS, why: 'covers blind to a part 129, answering its lot\'s first box', edits: [['if (k.part >= BASE_PART) all[all.length - 1] =', 'if (k.part === BASE_PART) all[all.length - 1] =']] },
    { test: 'YH5', file: DECKS, why: 'the roof a deck under the top', edits: [['roofOf[bd.id] = bd.roofed ? block(bd, hi2, 2) : 0;', 'roofOf[bd.id] = bd.roofed ? block(bd, hi2 - 1, 2) : 0;']] },
    { test: 'YH5', file: DECKS, why: 'a block slab half a metre over its plane', edits: [['        y: Y(s.k) - t,\n        z: bd.z,', '        y: Y(s.k) - t + 0.5,\n        z: bd.z,']] },
    { test: 'YH6', file: DECKS, why: 'a block slab its block\'s width, into the street slabs round it', edits: [['owner: b.owner, hu: fu, hv: fv, roofed,', 'owner: b.owner, hu: fu + LR.gap / 2, hv: fv + LR.gap / 2, roofed,']] },
    { test: 'YH7', file: DECKS, why: 'a hall\'s slab clearing its terrace without c', edits: [['this.#plane(a >= stack.lo ? a : a + s) - ts >= yb + cl)', 'this.#plane(a >= stack.lo ? a : a + s) - ts >= yb)']] },
    { test: 'YH7', file: DECKS, why: 'a hall\'s clearance strict: a slab exactly c over its terrace refused', edits: [['this.#plane(a >= stack.lo ? a : a + s) - ts >= yb + cl)', 'this.#plane(a >= stack.lo ? a : a + s) - ts > yb + cl)']] },
    { test: 'YH7', file: DECKS, why: 'the roof clearing its terrace without t', edits: [['const roofed = roof && top - ts >= yb + cl;', 'const roofed = roof && top >= yb + cl;']] },
    { test: 'YH7', file: DECKS, why: 'the roof\'s clearance strict: a roof exactly c over its terrace refused', edits: [['const roofed = roof && top - ts >= yb + cl;', 'const roofed = roof && top - ts > yb + cl;']] },
    { test: 'YH8', file: DECKS, why: 'block slabs never joined to the street slabs round them', edits: [['      const me = m + 1 + j, bd = s.bd;\n', '      const me = m + 1 + j, bd = s.bd;\n      return;\n']] },
    { test: 'YH8', file: DECKS, why: 'a built block\'s slabs left to the street slabs to join', edits: [['for (const bd of x.decks) if (bd.built) for', 'for (const bd of x.decks) if (false) for']] },
    { test: 'YH8', file: DECKS, why: 'every block\'s slabs joined to the ground, its lots built or not', edits: [['for (const bd of x.decks) if (bd.built) for', 'for (const bd of x.decks) if (true) for']] },
    { test: 'YH9', file: DECKS, why: 'bounds under a roof keeping the tallest massing', edits: [['(r.roof === true ? 0 : S * tallestStoreys(r))', 'S * tallestStoreys(r)']] },
    { test: 'YH10', file: DECKS, why: 'a block slab\'s seed hashed under another tag', edits: [['tag2("YBSD")', 'tag2("YBSX")']] },
    { test: 'YH10', file: DECKS, why: 'a pillar\'s seed hashed under another tag', edits: [['tag2("YPSD")', 'tag2("YPSX")']] },
    { test: 'YH10', file: DECKS, why: 'a hall where the word is at or above the share', edits: [['word(DTAG.HALL) < HR.share', 'word(DTAG.HALL) >= HR.share']] },
    { test: 'YH10', file: DECKS, why: 'a hall\'s span one short of its levels\' top', edits: [['Math.floor((s1 - s0 + 1) * word(DTAG.SPAN))', 'Math.floor((s1 - s0) * word(DTAG.SPAN))']] },
    { test: 'YH10', file: DECKS, why: 'a hall\'s room counted without the top deck', edits: [['room = stack.hi - stack.lo + 1 - s;', 'room = stack.hi - stack.lo - s;']] },
    { test: 'YH10', file: DECKS, why: 'a hall\'s floor one short of its room\'s top', edits: [['Math.floor((room + 1) * word(DTAG.FLOOR))', 'Math.floor(room * word(DTAG.FLOOR))']] },
    { test: 'YH10', file: DECKS, why: 'a hall where its block holds no pillar', edits: [[' && HR.pillars.half <= Math.min(fu, fv)) {', ') {']] },
    { test: 'YH10', file: DECKS, why: 'a hall over a block whose lots build nothing', edits: [['if (h !== void 0 && !bd.built) bd.hall = void 0;', 'if (false) bd.hall = void 0;']] },
    { test: 'YH10', file: DECKS, why: 'the top deck\'s canyons open under a roof: bridges beside the roofs', edits: [['return kk !== void 0 && k >= lo2 + kk && !(roof && k === hi2);', 'return kk !== void 0 && k >= lo2 + kk;']] },
    { test: 'YH10', file: DECKS, why: 'pillars to the block\'s edge, g/2 forgotten', edits: [['const mu = most((b.u1 - b.u0) / 2 - g / 2), mv = most((b.v1 - b.v0) / 2 - g / 2);', 'const mu = most((b.u1 - b.u0) / 2), mv = most((b.v1 - b.v0) / 2);']] },
    { test: 'YH10', file: DECKS, why: 'a ground hall\'s pillars from a metre under its terrace', edits: [['h.a >= stack.lo ? this.#plane(h.a) : yb, this.#plane(h.b) - ts', 'h.a >= stack.lo ? this.#plane(h.a) : yb - 1, this.#plane(h.b) - ts']] },
    { test: 'YH10', file: DECKS, why: 'a ceiling at the top deck under a roof made beside the roof', edits: [['ceilOf[bd.id] = h === void 0 ? 0 : bd.roofed && h.b === hi2 ? roofOf[bd.id] : block(bd, h.b, 1);', 'ceilOf[bd.id] = h === void 0 ? 0 : block(bd, h.b, 1);']] },
    { test: 'YH10', file: DECKS, why: 'a hall on the ground given a floor slab', edits: [['floorOf[bd.id] = h !== void 0 && h.a >= lo2 ? block(bd, h.a, 0) : 0;', 'floorOf[bd.id] = h !== void 0 ? block(bd, h.a, 0) : 0;']] },
    { test: 'YH11', file: DECKS, why: 'a roof in a format 2 recipe let through', edits: [[': r.roof !== void 0 ? "roof" : void 0;', ': void 0;']] },
    { test: 'YH11', file: DECKS, why: 'a roof not a boolean let through', edits: [['if (r.roof !== void 0 && typeof r.roof !== "boolean") fail2', 'if (false) fail2']] },
    { test: 'YH11', file: DECKS, why: 'halls taller than the grid\'s deepest stack let through', edits: [['lv[0] > lv[1] || lv[1] > c[1]) {', 'lv[0] > lv[1]) {']] },
    { test: 'YH11', file: DECKS, why: 'pillars that meet their neighbours let through', edits: [['!(2 * pl.half < pl.spacing)', '!(pl.half < pl.spacing)']] },
    { test: 'YH11', file: DECKS, why: 'caps.boxes blind to pillars', edits: [['if (boxes.length + slabs.length + pillars.length > this.#caps.boxes) {', 'if (boxes.length + slabs.length > this.#caps.boxes) {']] },
    { test: 'YH11', file: DECKS, why: 'a hall\'s pillars not counted before they are made', edits: [['if (count > this.#caps.boxes) throw', 'if (count > Infinity) throw']] },
];

const only = process.argv[2] ? new RegExp(`^${process.argv[2]}`) : null, which = process.argv[3] ? new RegExp(process.argv[3]) : null;
const rows = [], row = r => { rows.push(r); console.log(r); };
let bad = 0;
console.log('| Test | Mutant | Result |\n|---|---|---|');
for (const m of MUTANTS.filter(m => (!only || only.test(m.test)) && (!which || which.test(m.why)))) {
    const target = m.target ?? DIST, original = readFileSync(target, 'utf8');
    const missing = m.edits.find(([from]) => original.split(from).length !== 2);
    if (missing) { row(`| ${m.test} | ${m.why} | the target text is not found once: rebuild, or update the mutant |`); bad++; continue; }
    try {
        writeFileSync(target, m.edits.reduce((text, [from, to]) => text.replace(from, () => to), original));
        const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', '--test-timeout=900000', `--test-name-pattern=^${m.test}:`, join(root, 'test', m.file ?? 'city-district.test.mjs')], { encoding: 'utf8', cwd: root, env: { ...process.env, UPDATE_GOLDENS: '' } });
        const failed = /^# fail [1-9]/m.test(r.stdout);
        const ran = /^# (pass|fail) [1-9]/m.test(r.stdout);
        row(`| ${m.test} | ${m.why} | ${!ran ? 'did not run' : failed ? 'fails, as it should' : '**passes: the mutant survives**'} |`);
        if (!ran || !failed) bad++;
    } finally {
        writeFileSync(target, original);
    }
}
console.log(`${rows.length} mutants, ${bad} of them not caught.`);
process.exit(bad ? 1 : 0);
