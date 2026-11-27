// S12, part one: the drawing model on the CPU (lib/lod.js). Random cameras over a 3 × 3 neighbourhood, random residency
// (each tile uploaded with probability p, roots always, children only under resident parents), and every edge shared by
// two drawn tiles computed from both sides in emulated f32: the same polyline, bit for bit, or a crack.
//
//   node test/spikes/terrain/s12/model.mjs [--trials 300]
//
// Variants: the full scheme (balanced selection and the edge rule); the edge rule off (local morphing alone); balancing
// off (residency may leave a leaf next to leaves two levels finer).

import { makeLod, select, checkWatertight } from '../lib/lod.js';
import { mulberry32 } from '../lib/bits.js';

const argv = process.argv.slice(2);
const TRIALS = Number(argv[argv.indexOf('--trials') + 1] || 300);
const lod = makeLod({ L: 1024, N: 64, K: 5, finestRange: 64, morph: 0.3 });

// stored heights: a fixed f32 value per world vertex (rugged on purpose: it stresses the morph's distances)
const H = (wx, wz) => {
    let h = Math.imul(wx ^ 0x27d4eb2d, 0x165667b1) ^ Math.imul(wz ^ 0x61c88647, 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    return Math.fround(((h ^ (h >>> 13)) >>> 8) / 16777216 * 60 + 20);
};

const variants = { full: {}, 'no edge rule': { edgeRule: false }, 'no balancing': { balanced: false } };
const rows = [];
for (const p of [1, 0.85, 0.6]) {
    for (const [name, opts] of Object.entries(variants)) {
        const rnd = mulberry32(0x5120 + Math.round(p * 100)), U = () => rnd() / 4294967296;
        let pairs = 0, bad = 0, coarseFine = 0, leaves = 0, flagged = 0, jumps2 = 0, trialsWithCrack = 0, tj = 0, gaps = 0, worstGap = 0;
        const levels = new Array(lod.K + 1).fill(0), examples = [];
        for (let t = 0; t < TRIALS; t++) {
            const cam = { cx: 0, cz: 0, x: U() * 1024, z: U() * 1024, y: 20 + U() * 150 * U() };
            const salt = rnd();
            const resident = (cx, cz, k, i, j) => {
                if (k === 0) return true;
                let h = Math.imul(cx * 73856093 ^ cz * 19349663 ^ k * 83492791 ^ i * 2654435761 ^ j * 40503 ^ salt, 0x9e3779b1);
                h ^= h >>> 16;
                return (h >>> 0) / 4294967296 < p;
            };
            const L = select(lod, cam, resident, opts);
            const r = checkWatertight(lod, L, H, cam);
            pairs += r.pairs; bad += r.badPairs; coarseFine += r.coarseFine; leaves += L.size; tj += r.tJunctions; gaps += r.gaps; worstGap = Math.max(worstGap, r.worstGap);
            if (r.badPairs) { trialsWithCrack++; if (examples.length < 2) examples.push(...r.examples.slice(0, 1)); }
            for (const v of L.values()) { levels[v.level]++; flagged += v.edges.filter(Boolean).length; if ((v.jump ?? 0) >= 2) jumps2++; }
        }
        rows.push({ p, variant: name, trials: TRIALS, leavesPerFrame: Math.round(leaves / TRIALS), levels: levels.map(n => Math.round(n / TRIALS)).join('/'),
            flaggedEdgesPerFrame: Math.round(flagged / TRIALS), leavesNextToTwoFiner: jumps2, sharedEdges: pairs, coarseFine, crackedEdges: bad, framesWithCrack: trialsWithCrack,
            tJunctionVertices: tj, gapVertices: gaps, worstGapMetres: worstGap, examples });
        console.log(`p ${p}, ${name}: ${bad} cracked of ${pairs} shared edges (${coarseFine} coarse–fine), in ${trialsWithCrack} of ${TRIALS} frames; ${tj} T-junction vertices, ${gaps} gap vertices (worst ${worstGap.toFixed(3)} m); ` +
            `${Math.round(leaves / TRIALS)} leaves a frame (levels 0–5: ${levels.map(n => Math.round(n / TRIALS)).join('/')}), ${Math.round(flagged / TRIALS)} flagged edges, ${jumps2} leaves beside a two-level jump`);
    }
}
process.stdout.write(`\n${JSON.stringify(rows.map(r => ({ ...r, examples: r.examples.slice(0, 1) })))}\n`);
