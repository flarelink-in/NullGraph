// The ground (docs/terrain-design.md §6.2–§6.5, format version 1): value noise over the bigint lattice, lacunarity
// exactly 2, a salt and a dyadic offset per octave; stamps as point functions in canonical order; tiles with one halo
// ring; material weights from the rules, the slope as the gradient of h carried beside it (Q17), and paint.
//
// Every position formed here is exact (dyadic, far below 2^53 ulps), so the same world point gets the same bits from
// either column, either tile, any level and either path (a tile's grid or one point alone).

import type { Column, MaterialRule, Stamp, StampSource, TerrainRecipe, Tile, TileKey } from './types';
import { addSmall, floorDiv, limbs128 } from './exact';
import { finishZ, latticeValue, octaveOffset, prefixX } from './hash';
import { canonicalStamps, checkColumn, checkRecipe, EXTENT_CAP, stampExtent } from './validate';
import { smoothCorridor, smoothMargin } from './corridor';

/** The evaluation's own format version (§6.1), distinct from the game's recipe.version. */
export const TERRAIN_FORMAT = 1;

function fade(f: number): number {
    return f * f * (3 - 2 * f);
}

function blend(v00: number, v10: number, v01: number, v11: number, ux: number, uz: number): number {
    const a = v00 + (v10 - v00) * ux;
    const b = v01 + (v11 - v01) * ux;
    return a + (b - a) * uz;
}

interface AxisPlan { lo: Int32Array; fr: Float64Array; limbs: number[][] }

/** One axis of one octave over `count` samples at origin + q·s: each sample's lower lattice entry, its fraction, the entries' limbs. */
function axisPlan(column: bigint, origin: number, s: number, count: number, lambda: number, L: number, shift: number): AxisPlan {
    const fl = new Float64Array(count), fr = new Float64Array(count);
    let base: bigint, r = 0;
    if (lambda <= L) base = column * BigInt(L / lambda);
    else {
        const d = BigInt(lambda / L);
        base = floorDiv(column, d);                  // λ > L: Euclidean division; the remainder joins the local offset
        r = Number(column - base * d);
    }
    for (let q = 0; q < count; q++) {
        const x0 = origin + q * s, x = shift === 0 ? x0 : x0 + shift;
        const t = (lambda <= L ? x : r * L + x) / lambda, f = Math.floor(t);
        fl[q] = f;
        fr[q] = t - f;
    }
    const lo = new Int32Array(count), entries: number[] = [];
    if (s <= lambda) {
        const first = fl[0], last = fl[count - 1] + 1;
        for (let f = first; f <= last; f++) entries.push(f);
        for (let q = 0; q < count; q++) lo[q] = fl[q] - first;
    } else {
        for (let q = 0; q < count; q++) { lo[q] = entries.length; entries.push(fl[q], fl[q] + 1); }
    }
    const b = limbs128(base);                        // one BigInt per axis, octave and grid (§6.2)
    return { lo, fr, limbs: entries.map(f => addSmall(b, f)) };
}

// ---------------------------------------------------------------------------------------------------------------
// Stamps
// ---------------------------------------------------------------------------------------------------------------
const CULL_MARGIN = 1 / 1024;      // metres: far above any rounding in a reach test, so culling never drops an influence

/** The smoothstep weight at distance d outside a shape of reach r: 1 inside, 0 at r + falloff and beyond. */
function weight(d: number, r: number, falloff: number): number {
    if (d <= r) return 1;
    if (!(falloff > 0) || d >= r + falloff) return 0;
    const t = 1 - (d - r) / falloff;
    return t * t * (3 - 2 * t);
}

/** The stamps that can reach a box of the column, and for each corridor the segments that can; the rest weigh 0 there. */
function stampsForBox(ordered: readonly Stamp[], column: Column, x0: number, x1: number, z0: number, z1: number, L: number) {
    const kept: Stamp[] = [], segments: (number[] | null)[] = [];
    const far = BigInt(Math.ceil(EXTENT_CAP / L) + 2);       // no stamp reaches farther (its extent is at most 2^20 m)
    for (const st of ordered) {
        const dxc = column.x - st.anchor.x, dzc = column.z - st.anchor.z;
        if (dxc < -far || dxc > far || dzc < -far || dzc > far) continue;
        const dx = Number(dxc) * L, dz = Number(dzc) * L;
        const bx0 = x0 + dx - CULL_MARGIN, bx1 = x1 + dx + CULL_MARGIN, bz0 = z0 + dz - CULL_MARGIN, bz1 = z1 + dz + CULL_MARGIN;
        const e = stampExtent(st);
        if (e[1] < bx0 || e[0] > bx1 || e[3] < bz0 || e[2] > bz1) continue;
        let segs: number[] | null = null;
        if (st.shape.kind === 'corridor') {
            // a smooth corridor's segment can weigh up to c + η beyond the reach, where another is nearer (§5.3, P8)
            const sh = st.shape, p = sh.points, reach = sh.width / 2 + (st.maxFalloff ?? st.falloff) + (sh.smooth === true ? smoothMargin(st) : 0);
            segs = [];
            for (let k = 0; k + 1 < p.length; k++) {
                const sx0 = Math.min(p[k].x, p[k + 1].x) - reach, sx1 = Math.max(p[k].x, p[k + 1].x) + reach;
                const sz0 = Math.min(p[k].z, p[k + 1].z) - reach, sz1 = Math.max(p[k].z, p[k + 1].z) + reach;
                if (!(sx1 < bx0 || sx0 > bx1 || sz1 < bz0 || sz0 > bz1)) segs.push(k);
            }
            if (!segs.length) continue;
        }
        kept.push(st);
        segments.push(segs);
    }
    return { ordered: kept, segments };
}

/** dw/dd at distance d: the smoothstep's slope inside the falloff, −6τ(1 − τ)/falloff; 0 elsewhere, where w is flat. */
function weightSlope(d: number, r: number, falloff: number): number {
    if (d <= r || !(falloff > 0) || d >= r + falloff) return 0;
    const t = 1 - (d - r) / falloff;
    return -6 * t * (1 - t) / falloff;
}

const WT = [0, 0, 0, 0, 0, 0];   // a stamp's [w, target, ∂w/∂x, ∂w/∂z, ∂target/∂x, ∂target/∂z] at one point, reused

/**
 * A stamp's weight and target at a point of its anchor frame (§6.5's shapes, format version 1), and their gradients
 * (Q17). ∇w is dw/dd times the distance's gradient, a unit vector wherever dw/dd is not 0 (d > 0 there). A corridor's
 * target slopes along its nearest segment, an image's bilinearly; clamped at an end or an edge, a target is flat. On a
 * crease, the tie rules that pick the height pick the slope's side too. A smooth corridor (NG-47) is corridor.ts's.
 * h, hx, hz: the height so far and its gradient (0, 0 where no slope is carried), which only a grade limit reads (NG-48).
 */
function weighAt(st: Stamp, px: number, pz: number, segs: readonly number[] | null, h: number, hx: number, hz: number): number[] {
    const sh = st.shape, graded = st.maxGrade !== undefined;
    let w = 0, target = st.amount, wx = 0, wz = 0, tx = 0, tz = 0;
    let gd = 0, gr = 0, gdx = 0, gdz = 0;            // a grade limit's inputs: the weight's distance, the shape's reach, ∇d
    if (sh.kind === 'disc') {
        const dx = px - sh.x, dz = pz - sh.z, d = Math.sqrt(dx * dx + dz * dz);
        w = weight(d, sh.radius, st.falloff);
        const k = weightSlope(d, sh.radius, st.falloff);
        if (k !== 0) { wx = k * (dx / d); wz = k * (dz / d); }
        if (graded) { gd = d; gr = sh.radius; if (d > 0) { gdx = dx / d; gdz = dz / d; } }
    } else if (sh.kind === 'rect') {
        const dx = px - sh.x, dz = pz - sh.z, ax = sh.axis[0], az = sh.axis[1];
        const lx = dx * ax + dz * az, lz = dz * ax - dx * az;
        const ex = Math.max(Math.abs(lx) - sh.half[0], 0), ez = Math.max(Math.abs(lz) - sh.half[1], 0), d = Math.sqrt(ex * ex + ez * ez);
        w = weight(d, 0, st.falloff);
        const k = weightSlope(d, 0, st.falloff);
        if (k !== 0) {
            const gl = ex > 0 ? (lx > 0 ? ex : -ex) / d : 0, gm = ez > 0 ? (lz > 0 ? ez : -ez) / d : 0;   // ∂d/∂lx, ∂d/∂lz
            wx = k * (gl * ax - gm * az); wz = k * (gl * az + gm * ax);
        }
        if (graded) {
            gd = d;
            if (d > 0) { const gl = ex > 0 ? (lx > 0 ? ex : -ex) / d : 0, gm = ez > 0 ? (lz > 0 ? ez : -ez) / d : 0; gdx = gl * ax - gm * az; gdz = gl * az + gm * ax; }
        }
    } else if (sh.kind === 'corridor' && sh.smooth === true) {
        // NG-47: D and T blend the segments near the point, continuous and C1 (corridor.ts); the rest is format 1's
        const r = sh.width / 2, sc = smoothCorridor(st, px, pz, segs, r + (st.maxFalloff ?? st.falloff)), d = sc[0];
        w = weight(d, r, st.falloff);
        const k = weightSlope(d, r, st.falloff);
        if (k !== 0) { wx = k * sc[1]; wz = k * sc[2]; }
        if (st.op === 'flatten') { target = sc[3]; tx = sc[4]; tz = sc[5]; }
        if (graded) { gd = d; gr = r; gdx = sc[1]; gdz = sc[2]; }
    } else if (sh.kind === 'corridor') {
        let best = Infinity, y = 0, bt = 0, bqx = 0, bqz = 0, bk = 0;
        const pts = sh.points, n = segs ? segs.length : pts.length - 1;
        for (let m = 0; m < n; m++) {
            const k = segs ? segs[m] : m, p0 = pts[k], p1 = pts[k + 1];
            const ex = p1.x - p0.x, ez = p1.z - p0.z;
            let t = ((px - p0.x) * ex + (pz - p0.z) * ez) / (ex * ex + ez * ez);
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            const qx = px - (p0.x + t * ex), qz = pz - (p0.z + t * ez), d2 = qx * qx + qz * qz;
            if (d2 < best) { best = d2; y = p0.y + t * (p1.y - p0.y); bt = t; bqx = qx; bqz = qz; bk = k; }   // ties keep the lower segment
        }
        const d = Math.sqrt(best);
        w = weight(d, sh.width / 2, st.falloff);
        const k = weightSlope(d, sh.width / 2, st.falloff);
        if (k !== 0) { wx = k * (bqx / d); wz = k * (bqz / d); }
        if (graded) { gd = d; gr = sh.width / 2; if (d > 0) { gdx = bqx / d; gdz = bqz / d; } }
        if (st.op === 'flatten') {
            target = y;
            if (bt > 0 && bt < 1) {
                const p0 = pts[bk], p1 = pts[bk + 1], ex = p1.x - p0.x, ez = p1.z - p0.z, ky = (p1.y - p0.y) / (ex * ex + ez * ez);
                tx = ky * ex; tz = ky * ez;
            }
        }
    } else {
        const sp = sh.spacing, u = (px - sh.x) / sp, v = (pz - sh.z) / sp, cm = sh.cols - 1, rm = sh.rows - 1;
        const cu = u < 0 ? 0 : u > cm ? cm : u, cv = v < 0 ? 0 : v > rm ? rm : v;
        if (cu === u && cv === v) w = 1;
        else {
            const ex = Math.max(sh.x - px, 0, px - (sh.x + cm * sp)), ez = Math.max(sh.z - pz, 0, pz - (sh.z + rm * sp)), d = Math.sqrt(ex * ex + ez * ez);
            w = weight(d, 0, st.falloff);
            const k = weightSlope(d, 0, st.falloff);
            if (k !== 0) { wx = k * (ex > 0 ? (px < sh.x ? -ex : ex) / d : 0); wz = k * (ez > 0 ? (pz < sh.z ? -ez : ez) / d : 0); }
            if (graded) { gd = d; if (d > 0) { gdx = ex > 0 ? (px < sh.x ? -ex : ex) / d : 0; gdz = ez > 0 ? (pz < sh.z ? -ez : ez) / d : 0; } }
        }
        if (w > 0 || graded) {
            const iu = Math.min(Math.floor(cu), cm - 1), iv = Math.min(Math.floor(cv), rm - 1), fu = cu - iu, fv = cv - iv;
            const g = sh.heights, c = sh.cols;
            const g00 = g[iv * c + iu], g10 = g[iv * c + iu + 1], g01 = g[(iv + 1) * c + iu], g11 = g[(iv + 1) * c + iu + 1];
            const a = g00 + (g10 - g00) * fu, b = g01 + (g11 - g01) * fu;
            target = a + (b - a) * fv;
            if (cu === u && u > 0 && u < cm) tx = ((g10 - g00) + ((g11 - g01) - (g10 - g00)) * fv) / sp;
            if (cv === v && v > 0 && v < rm) tz = (b - a) / sp;
        }
    }
    if (graded) {
        // NG-48 (§2.5): the falloff widened by the gap Δ = target − h, f′ = √(f² + (1.5Δ/G)²), capped at F by a C1 knee of
        // half-width κ = (F − f)/4; then w = W(d) with f′, and ∇w = W_d·∇d + W_f·(df′/dΔ)·(∇target − ∇h), where
        // W_f = ∂W/∂f′ = −W_d·(d − r)/f′
        const f = st.falloff, G = st.maxGrade as number, F = st.maxFalloff as number, kn = (F - f) / 4;
        const need = 1.5 * (target - h) / G, fh = Math.sqrt(f * f + need * need), dfh = fh > 0 ? (1.5 / G) * (need / fh) : 0;
        let ff = fh, dff = dfh;
        if (fh >= F + kn) { ff = F; dff = 0; }
        else if (fh > F - kn) { const u = F + kn - fh; ff = F - u * u / (4 * kn); dff = (u / (2 * kn)) * dfh; }
        w = weight(gd, gr, ff);
        const wd = weightSlope(gd, gr, ff);
        wx = 0; wz = 0;
        if (wd !== 0) { const wf = -wd * ((gd - gr) / ff) * dff; wx = wd * gdx + wf * (tx - hx); wz = wd * gdz + wf * (tz - hz); }
    }
    WT[0] = w; WT[1] = target; WT[2] = wx; WT[3] = wz; WT[4] = tx; WT[5] = tz;
    return WT;
}

/** One sample's height through every height stamp (paint is skipped), each in its anchor frame. */
function stampHeight(h: number, column: Column, x: number, z: number, ordered: readonly Stamp[], L: number, segments?: readonly (number[] | null)[]): number {
    for (let si = 0; si < ordered.length; si++) {
        const st = ordered[si];
        if (st.op === 'paint') continue;
        const px = Number(column.x - st.anchor.x) * L + x, pz = Number(column.z - st.anchor.z) * L + z;
        const [w, target] = weighAt(st, px, pz, segments ? segments[si] : null, h, 0, 0);
        if (w === 0) continue;
        if (st.op === 'raise') h = h + w * st.amount;
        else if (st.op === 'lower') h = h - w * st.amount;
        else h = h + (target - h) * w;               // set and flatten
    }
    return h;
}

// ---------------------------------------------------------------------------------------------------------------
// Heights on a grid and at a point
// ---------------------------------------------------------------------------------------------------------------
interface Grid { H: Float64Array; GX: Float64Array | null; GZ: Float64Array | null }

/**
 * f64 heights on a count × count grid at (x0 + a·s, z0 + b·s) of a column, rows by z: the noise, then the stamps. With
 * `grad`, their gradient (∂h/∂x, ∂h/∂z) too, carried beside them by the chain rule (Q17): for an octave,
 * (amp/λ)·fade'(f)·(the blend's slope along that axis), fade'(f) = 6f(1 − f); through a stamp, raise and lower add
 * ±amount·∇w, set and flatten give g + (∇target − g)·w + (target − h)·∇w. A point function, like the height.
 */
function gridHeights(r: TerrainRecipe, seed: number, ordered: readonly Stamp[], column: Column, x0: number, z0: number, s: number, count: number, grad: boolean): Grid {
    const L = r.cellSize, n = count * count, H = new Float64Array(n).fill(r.base);
    const GX = grad ? new Float64Array(n) : null, GZ = grad ? new Float64Array(n) : null;
    for (const layer of r.layers) {
        let lambda = layer.lattice, amp = layer.amplitude;
        for (let o = 0; o < layer.octaves; o++) {
            const px = axisPlan(column.x, x0, s, count, lambda, L, octaveOffset(layer.salt, o, lambda, 0));
            const pz = axisPlan(column.z, z0, s, count, lambda, L, octaveOffset(layer.salt, o, lambda, 1));
            const nx = px.limbs.length, nz = pz.limbs.length, V = new Float64Array(nx * nz);
            for (let ix = 0; ix < nx; ix++) {
                const xl = px.limbs[ix], hx = prefixX(seed, layer.salt, o, xl[0], xl[1], xl[2], xl[3]);
                for (let iz = 0; iz < nz; iz++) { const zl = pz.limbs[iz]; V[iz * nx + ix] = latticeValue(finishZ(hx, zl[0], zl[1], zl[2], zl[3])); }
            }
            const k = amp / lambda;
            for (let b = 0; b < count; b++) {
                const zr = pz.lo[b], fz = pz.fr[b], uz = fade(fz), dz = 6 * fz * (1 - fz);
                for (let a = 0; a < count; a++) {
                    const xr = px.lo[a], fx = px.fr[a], ux = fade(fx), at = b * count + a;
                    const v00 = V[zr * nx + xr], v10 = V[zr * nx + xr + 1], v01 = V[(zr + 1) * nx + xr], v11 = V[(zr + 1) * nx + xr + 1];
                    const A = v00 + (v10 - v00) * ux, B = v01 + (v11 - v01) * ux;           // blend()'s operations, in its order
                    H[at] = H[at] + amp * (A + (B - A) * uz);
                    if (GX && GZ) {
                        GX[at] = GX[at] + k * (((v10 - v00) + ((v11 - v01) - (v10 - v00)) * uz) * (6 * fx * (1 - fx)));
                        GZ[at] = GZ[at] + k * ((B - A) * dz);
                    }
                }
            }
            lambda = lambda / 2;
            amp = amp * layer.gain;
        }
    }
    // each sample takes the stamps in canonical order; a stamp's anchor offset is converted once, not once a sample
    // (the same operations as stampHeight's, so the same bits)
    const { ordered: kept, segments } = stampsForBox(ordered, column, x0, x0 + (count - 1) * s, z0, z0 + (count - 1) * s, L);
    for (let si = 0; si < kept.length; si++) {
        const st = kept[si], segs = segments[si];
        if (st.op === 'paint') continue;
        const offX = Number(column.x - st.anchor.x) * L, offZ = Number(column.z - st.anchor.z) * L;
        for (let b = 0; b < count; b++) {
            const pz = offZ + (z0 + b * s);
            for (let a = 0; a < count; a++) {
                const at = b * count + a, h = H[at];
                const [w, target, wx, wz, tx, tz] = weighAt(st, offX + (x0 + a * s), pz, segs, h, GX ? GX[at] : 0, GZ ? GZ[at] : 0);
                if (w === 0) continue;
                if (st.op === 'raise') {
                    H[at] = h + w * st.amount;
                    if (GX && GZ) { GX[at] = GX[at] + st.amount * wx; GZ[at] = GZ[at] + st.amount * wz; }
                } else if (st.op === 'lower') {
                    H[at] = h - w * st.amount;
                    if (GX && GZ) { GX[at] = GX[at] - st.amount * wx; GZ[at] = GZ[at] - st.amount * wz; }
                } else {                                                                 // set and flatten
                    const d = target - h;
                    H[at] = h + d * w;
                    if (GX && GZ) { GX[at] = GX[at] + (tx - GX[at]) * w + d * wx; GZ[at] = GZ[at] + (tz - GZ[at]) * w + d * wz; }
                }
            }
        }
    }
    return { H, GX, GZ };
}

function pointAxis(column: bigint, x0: number, lambda: number, L: number, shift: number): [bigint, number] {
    const x = shift === 0 ? x0 : x0 + shift;
    if (lambda <= L) { const t = x / lambda, f = Math.floor(t); return [column * BigInt(L / lambda) + BigInt(f), t - f]; }
    const d = BigInt(lambda / L), q = floorDiv(column, d), r = Number(column - q * d);
    const t = (r * L + x) / lambda, f = Math.floor(t);
    return [q + BigInt(f), t - f];
}

/**
 * The height (f64, before f32 storage) at local metres (x, z) of a column, evaluated alone: the same bits a tile holds
 * for that point, whichever tile and level (EH7's point-function property). Slower than a tile: for queries before
 * tiles exist, and for checks. (x, z) lie within the column grown by its largest halo, L/N: the source owes no
 * stamps beyond that (§6.5), so a farther point is refused rather than answered without them.
 */
export function sampleHeight(recipe: TerrainRecipe, seed: number, stamps: StampSource, column: Column, x: number, z: number): number {
    const r = checkPoint('sampleHeight', recipe, column, x, z), L = r.cellSize;
    let h = r.base;
    for (const layer of r.layers) {
        let lambda = layer.lattice, amp = layer.amplitude;
        for (let o = 0; o < layer.octaves; o++) {
            const [bx, fx] = pointAxis(column.x, x, lambda, L, octaveOffset(layer.salt, o, lambda, 0));
            const [bz, fz] = pointAxis(column.z, z, lambda, L, octaveOffset(layer.salt, o, lambda, 1));
            const x0 = limbs128(bx), x1 = limbs128(bx + 1n), z0 = limbs128(bz), z1 = limbs128(bz + 1n);
            const h0 = prefixX(seed, layer.salt, o, x0[0], x0[1], x0[2], x0[3]), h1 = prefixX(seed, layer.salt, o, x1[0], x1[1], x1[2], x1[3]);
            h = h + amp * blend(latticeValue(finishZ(h0, z0[0], z0[1], z0[2], z0[3])), latticeValue(finishZ(h1, z0[0], z0[1], z0[2], z0[3])),
                latticeValue(finishZ(h0, z1[0], z1[1], z1[2], z1[3])), latticeValue(finishZ(h1, z1[0], z1[1], z1[2], z1[3])), fade(fx), fade(fz));
            lambda = lambda / 2;
            amp = amp * layer.gain;
        }
    }
    return stampHeight(h, column, x, z, canonicalStamps(stamps(column), column), L);
}

/** A point's checks: a valid recipe and column, and (x, z) finite within the column grown by its largest halo, L/N. */
function checkPoint(where: string, recipe: TerrainRecipe, column: Column, x: number, z: number): TerrainRecipe {
    const r = checkRecipe(recipe), L = r.cellSize, halo = L / r.tileQuads;
    checkColumn(where, column);
    for (const [name, v] of [['x', x], ['z', z]] as const) {
        if (!Number.isFinite(v)) throw new RangeError(`${where}: ${name} ${v} is not finite.`);
        if (v < -halo || v > L + halo) throw new RangeError(`${where}: ${name} ${v} is outside [${-halo}, ${L + halo}], the column and its halo; ask the column that holds the point.`);
    }
    return r;
}

/**
 * The height at local (x, z) of a column (the bits sampleHeight gives) and its gradient: [h, ∂h/∂x, ∂h/∂z], the slope
 * every tile's materials read there, at any level (Q17). Its cosine is 1/√(1 + gx² + gz²). The same checks as
 * sampleHeight; a tile's grid of one sample, so it shares the tiles' code.
 */
export function sampleGradient(recipe: TerrainRecipe, seed: number, stamps: StampSource, column: Column, x: number, z: number): [number, number, number] {
    const r = checkPoint('sampleGradient', recipe, column, x, z);
    const g = gridHeights(r, seed, canonicalStamps(stamps(column), column), column, x, z, 1, 1, true);
    return [g.H[0], (g.GX as Float64Array)[0], (g.GZ as Float64Array)[0]];
}

// ---------------------------------------------------------------------------------------------------------------
// Material weights
// ---------------------------------------------------------------------------------------------------------------
function band(v: number, lo: number, hi: number, b: number): number {
    if (!(b > 0)) return v >= lo && v <= hi ? 1 : 0;
    const m = Math.min(v - lo, hi - v) / b + 0.5;
    return m <= 0 ? 0 : m >= 1 ? 1 : m;
}

/** Whether any rule's weight can change with the slope (its band is narrower than every cosine in [0, 1]). */
function slopeMatters(rules: readonly MaterialRule[]): boolean {
    return rules.some(m => (m.slopeBlend > 0 ? !(m.slope[0] + m.slopeBlend / 2 <= 0 && m.slope[1] - m.slopeBlend / 2 >= 1) : !(m.slope[0] <= 0 && m.slope[1] >= 1)));
}

// ---------------------------------------------------------------------------------------------------------------
// Tiles
// ---------------------------------------------------------------------------------------------------------------
/** A tile (§5.1): f32 heights with the halo ring, u8 weights, its own samples' range. */
export function makeTile(recipe: TerrainRecipe, seed: number, stamps: StampSource, key: TileKey): Tile {
    const r = checkRecipe(recipe), L = r.cellSize, N = r.tileQuads, K = r.finestLevel, count = N + 3, side = N + 1;
    checkColumn('makeTile', key.column);
    if (!(Number.isInteger(key.level) && key.level >= 0 && key.level <= K)) throw new RangeError(`makeTile: level ${key.level} is outside 0 to ${K}.`);
    const n = 1 << key.level;
    if (!(Number.isInteger(key.i) && Number.isInteger(key.j) && key.i >= 0 && key.j >= 0 && key.i < n && key.j < n)) {
        throw new RangeError(`makeTile: tile (${key.i}, ${key.j}) is outside level ${key.level}'s ${n} × ${n}.`);
    }
    const ordered = canonicalStamps(stamps(key.column), key.column);
    const T = L / n, s = T / N, ox = key.i * T, oz = key.j * T;
    // the gradient only when a rule's slope band can change a weight; otherwise every slope weighs alike (cosine 1)
    const grid = gridHeights(r, seed, ordered, key.column, ox - s, oz - s, s, count, r.materials.length > 0 && slopeMatters(r.materials));
    const H = grid.H;
    const heights = new Float32Array(count * count);
    for (let q = 0; q < H.length; q++) {
        heights[q] = H[q] === 0 ? 0 : H[q];                                    // stored zero is +0 (§6.1)
        if (!Number.isFinite(heights[q])) throw new RangeError(`makeTile: a height of tile (${key.i}, ${key.j}) at level ${key.level} leaves the f32 range; lower the recipe's amplitudes or stamps.`);
    }
    let min = Infinity, max = -Infinity;
    for (let b = 1; b <= side; b++) for (let a = 1; a <= side; a++) { const h = heights[b * count + a]; if (h < min) min = h; if (h > max) max = h; }
    return { key, spacing: s, heights, weights: weightsOf(r, ordered, key, heights, grid, s, ox, oz), holes: null, min, max };
}

/**
 * Four u8 weights an own sample (§6.5's schema): each rule's slope and height memberships multiplied, normalized (no
 * rule: material 0), paint in canonical order, then largest remainders to 255. The slope is the gradient of h at the
 * sample (Q17), so it is the same at a vertex in every tile and level; the height is the stored f32 sample.
 */
function weightsOf(r: TerrainRecipe, ordered: readonly Stamp[], key: TileKey, heights: Float32Array, grid: Grid, s: number, ox: number, oz: number): Uint8Array {
    const N = r.tileQuads, side = N + 1, count = N + 3, out = new Uint8Array(side * side * 4), rules = r.materials, L = r.cellSize;
    const paints = ordered.filter(st => st.op === 'paint');
    if (!rules.length && !paints.length) { for (let q = 0; q < out.length; q += 4) out[q] = 255; return out; }
    const GX = grid.GX, GZ = grid.GZ;
    const { ordered: paintKept, segments } = stampsForBox(paints, key.column, ox, ox + N * s, oz, oz + N * s, L);
    const offX = paintKept.map(st => Number(key.column.x - st.anchor.x) * L), offZ = paintKept.map(st => Number(key.column.z - st.anchor.z) * L);
    const W = [0, 0, 0, 0], q4 = [0, 0, 0, 0], frac = [0, 0, 0, 0];
    for (let b = 0; b < side; b++) {
        for (let a = 0; a < side; a++) {
            const at = (b + 1) * count + (a + 1), h = heights[at];
            const c = GX && GZ ? 1 / Math.sqrt(1 + GX[at] * GX[at] + GZ[at] * GZ[at]) : 1;
            let total = 0;
            for (let m = 0; m < 4; m++) {
                const rule = rules[m];
                W[m] = rule ? band(c, rule.slope[0], rule.slope[1], rule.slopeBlend) * band(h, rule.height[0], rule.height[1], rule.heightBlend) : 0;
                total += W[m];
            }
            if (total > 0) { for (let m = 0; m < 4; m++) W[m] = W[m] / total; }
            else { W[0] = 1; W[1] = 0; W[2] = 0; W[3] = 0; }               // the no-rule material
            if (paintKept.length) {
                const x = ox + a * s, z = oz + b * s;
                for (let si = 0; si < paintKept.length; si++) {
                    const st = paintKept[si];
                    const [w] = weighAt(st, offX[si] + x, offZ[si] + z, segments[si], 0, 0, 0);
                    if (w === 0) continue;
                    for (let m = 0; m < 4; m++) W[m] = W[m] * (1 - w) + (m === st.amount ? w : 0);
                }
            }
            // largest remainder to 255, ties to the lower index
            let used = 0;
            for (let m = 0; m < 4; m++) { const raw = 255 * W[m]; q4[m] = Math.floor(raw); frac[m] = raw - q4[m]; used += q4[m]; }
            for (let left = 255 - used; left > 0; left--) {
                let best = 0;
                for (let m = 1; m < 4; m++) if (frac[m] > frac[best]) best = m;
                q4[best]++; frac[best] = -1;
            }
            const o = (b * side + a) * 4;
            out[o] = q4[0]; out[o + 1] = q4[1]; out[o + 2] = q4[2]; out[o + 3] = q4[3];
        }
    }
    return out;
}
