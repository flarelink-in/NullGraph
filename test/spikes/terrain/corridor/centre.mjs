// Check of the design's P2 and P4 on synthetic corridors: on the centre line itself, how far S2's blended distance D
// gets from 0 (P2 needs D < r there, so that the weight is 1 all round and the height C1), and whether the target passes
// through each interior joint (P4). One joint between two straight segments, or two joints a segment apart, over a range
// of turns, segment lengths and widths; the constants by the relative rule (c = min((r + f)/4, 4r/5), η = c/8).
//   node centre.mjs
import { smoothCorridorS2 } from './prototype.js';

const deg = Math.PI / 180;
const rows = [];
let worstDc = 0, worstDr = 0, worstJoint = 0, minW = 1;
for (const [r, f] of [[13.5, 15], [3, 15], [1, 15], [1, 2], [6, 40]]) {
    const c = Math.min((r + f) / 4, 0.8 * r);
    for (const L of [6, 12, 30, 100]) {
        for (const turn of [0.5, 10, 30, 60, 90, 120, 150, 175]) {
            for (const joints of [1, 2]) {
                // points: a lead-in of length L, `joints` turns of `turn` degrees (the same way), segments of length L
                const pts = [{ x: 0, z: 0, y: 0 }];
                let dir = 0, x = 0, z = 0, y = 0;
                const grades = [0.08, -0.05, 0.12];
                for (let k = 0; k <= joints; k++) {
                    x += L * Math.cos(dir); z += L * Math.sin(dir); y += L * grades[k];
                    pts.push({ x, z, y });
                    dir += turn * deg;
                }
                const st = { id: 1, op: 'flatten', falloff: f, shape: { kind: 'corridor', width: 2 * r, points: pts } };
                let dMax = 0, wMin = 1;
                for (let k = 0; k + 1 < pts.length; k++) {
                    for (let i = 0; i <= 1000; i++) {
                        const t = i / 1000, px = pts[k].x + (pts[k + 1].x - pts[k].x) * t, pz = pts[k].z + (pts[k + 1].z - pts[k].z) * t;
                        const a = smoothCorridorS2(st, px, pz, { rule: 'relative' });
                        dMax = Math.max(dMax, a[6]); wMin = Math.min(wMin, a[0]);
                    }
                }
                let jErr = 0;
                for (let j = 1; j < pts.length - 1; j++) {
                    const a = smoothCorridorS2(st, pts[j].x, pts[j].z, { rule: 'relative' });
                    jErr = Math.max(jErr, Math.abs(a[1] - pts[j].y));
                }
                worstDc = Math.max(worstDc, dMax / c); worstDr = Math.max(worstDr, dMax / r); minW = Math.min(minW, wMin);
                if (turn <= 120) worstJoint = Math.max(worstJoint, jErr);
                rows.push({ r, f, c: +c.toFixed(3), L, turn, joints, dOverC: +(dMax / c).toFixed(4), dOverR: +(dMax / r).toFixed(4), wMin: +wMin.toFixed(6), jointErr: +jErr.toExponential(2) });
            }
        }
    }
}
const top = rows.slice().sort((a, b) => b.dOverC - a.dOverC).slice(0, 8);
console.log('largest D/c on the centre line:'); for (const t of top) console.log(JSON.stringify(t));
const topJ = rows.filter((t) => t.turn <= 120).sort((a, b) => b.jointErr - a.jointErr).slice(0, 4);
console.log('largest joint error, turns ≤ 120°:'); for (const t of topJ) console.log(JSON.stringify(t));
const big = rows.filter((t) => t.turn > 120).sort((a, b) => b.jointErr - a.jointErr).slice(0, 3);
console.log('joint error, turns > 120°:'); for (const t of big) console.log(JSON.stringify(t));
console.log(JSON.stringify({ fixtures: rows.length, worstDoverC: +worstDc.toFixed(4), worstDoverR: +worstDr.toFixed(4), minWeightOnCentreLine: minW, worstJointErrorTo120: worstJoint }));
