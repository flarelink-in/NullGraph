// Bounds and empty cells (docs/terrain-design.md §6.6): a conservative interval for every evaluated height and every
// stored f32 sample of a column — the halo rings included, since they are evaluated with the column's own stamps.
// Outward at every step: amplitudes rounded up, a margin for each rounding of the evaluation, then f32 storage.
// Not a tight extremum; EH5 checks that nothing escapes it.

import type { Column, Stamp, StampSource, TerrainRecipe } from './types';
import { nextDown, nextUp } from './exact';
import { canonicalStamps, checkColumn, checkRecipe, isCellAxis } from './validate';
import { smoothMargin } from './corridor';

const REL = 9.094947017729282e-13;        // 2^−40: far above the evaluation's accumulated rounding (≤ about 2^−45 relative)

/** The widest a margin needs to be around an interval of magnitude m. */
const margin = (m: number) => m * REL + 1e-300;

/** [ymin, ymax] covering every height of the column, evaluated (f64) and stored (f32). */
export function columnBounds(recipe: TerrainRecipe, stamps: StampSource, column: Column): readonly [number, number] {
    const r = checkRecipe(recipe);
    checkColumn('columnBounds', column);
    const ordered = canonicalStamps(stamps(column), column);
    // the noise: each octave's blend of corner values in [−1, 1) stays within ±1 up to a few ulps
    let A = 0;
    for (const l of r.layers) {
        let a = l.amplitude;
        for (let o = 0; o < l.octaves; o++) {
            A = nextUp(A + nextUp(a * (1 + REL)));
            a = nextUp(a * l.gain);
        }
    }
    let lo = nextDown(r.base - A), hi = nextUp(r.base + A);
    let m = margin(Math.max(Math.abs(lo), Math.abs(hi)));
    lo = nextDown(lo - m); hi = nextUp(hi + m);
    for (const st of ordered) widen(st);
    function widen(st: Stamp) {
        const sh = st.shape;
        if (st.op === 'raise') hi = nextUp(hi + st.amount);
        else if (st.op === 'lower') lo = nextDown(lo - st.amount);
        else if (st.op === 'set' || st.op === 'flatten') {
            let tlo = st.amount, thi = st.amount;
            if (sh.kind === 'corridor' && st.op === 'flatten') {
                tlo = Infinity; thi = -Infinity; for (const p of sh.points) { tlo = Math.min(tlo, p.y); thi = Math.max(thi, p.y); }
                if (sh.smooth === true) { const o = overshoot(st); tlo = nextDown(tlo - o); thi = nextUp(thi + o); }
            }
            if (sh.kind === 'image') { tlo = Infinity; thi = -Infinity; for (let k = 0; k < sh.heights.length; k++) { tlo = Math.min(tlo, sh.heights[k]); thi = Math.max(thi, sh.heights[k]); } }
            lo = Math.min(lo, tlo); hi = Math.max(hi, thi);
        } else return;                           // paint moves weights, not heights
        m = margin(Math.max(Math.abs(lo), Math.abs(hi)));
        lo = nextDown(lo - m); hi = nextUp(hi + m);
    }
    // f32 storage rounds monotonically, so stored values lie within [fround(lo), fround(hi)]
    const flo = Math.fround(lo), fhi = Math.fround(hi);
    const out: [number, number] = [nextDown(Math.min(lo, flo)), nextUp(Math.max(hi, fhi))];
    if (!Number.isFinite(out[0]) || !Number.isFinite(out[1]) || !Number.isFinite(flo) || !Number.isFinite(fhi)) {
        throw new RangeError(`columnBounds: column (${column.x}, ${column.z})'s heights can leave the f32 range; lower the recipe's amplitudes or stamps.`);
    }
    return out;
}

/**
 * P7 of docs/terrain-corridor-design.md: where its weight is above 0, a smooth corridor's target lies within
 * O = (r + F + c + η)·max|γ_k| of its points' heights (F: maxFalloff, else the falloff; γ_k: segment k's grade). A
 * segment the gates admit lies within the reach plus c + η, and its line, unclamped, climbs at most its grade times that
 * distance past its ends. Rounded up, and widened by 2^−20 against the rounding of the grades themselves.
 */
function overshoot(st: Stamp): number {
    const sh = st.shape as Extract<Stamp['shape'], { kind: 'corridor' }>, p = sh.points;
    let g = 0;
    for (let k = 0; k + 1 < p.length; k++) {
        const ex = p[k + 1].x - p[k].x, ez = p[k + 1].z - p[k].z;
        g = Math.max(g, Math.abs(p[k + 1].y - p[k].y) / Math.sqrt(ex * ex + ez * ez));
    }
    const reach = nextUp(nextUp(sh.width / 2 + (st.maxFalloff ?? st.falloff)) + smoothMargin(st));
    return nextUp(nextUp(reach * nextUp(g * (1 + 9.5367431640625e-7))));
}

/**
 * Whether the ground surface may pass through cell (column, y): ground occupancy only, never a declaration that the
 * whole cell or other sources are empty (§6.6). A value on a face belongs to the cell above it (half-open cells).
 */
export function cellMayHoldGround(recipe: TerrainRecipe, stamps: StampSource, column: Column, y: bigint): boolean {
    const L = checkRecipe(recipe).cellSize;
    checkColumn('cellMayHoldGround', column);
    if (typeof y !== 'bigint') throw new RangeError(`cellMayHoldGround: y ${String(y)} is not a bigint (a cell's vertical axis).`);
    if (!isCellAxis(y)) throw new RangeError(`cellMayHoldGround: y ${y} is outside the signed 64-bit range of cell axes.`);
    const [lo, hi] = columnBounds(recipe, stamps, column);
    return y >= BigInt(Math.floor(lo / L)) && y <= BigInt(Math.floor(hi / L));
}
