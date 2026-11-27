// The portfolio's ground under the design's arithmetic rule (§6.1): what Axion's D16 would port. Its source is the
// portfolio's src/scene/noise.ts and layout.ts (height, heightsAlong, terrainRows, buildTerrain), expression for
// expression, except where those call what ECMA-262 leaves implementation-approximated:
//
//   Math.sin, Math.cos  →  psin, pcos (poly.js)      Math.exp  →  pexp
//   Math.hypot(a, b…)   →  Math.sqrt(a·a + b·b …)    u ** 2, |u| ** 3  →  u·u, a·a·a
//
// noise.ts uses exact operations already and is copied unchanged. The result is not the portfolio's bytes; it is
// one set of bytes for every engine (S10 checks both claims).

import { psin, pcos, pexp } from './poly.js';

// --- noise.ts, unchanged --------------------------------------------------------------------------------------------
function hash2(x, y) {
    let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
    h = (h ^ (h >>> 16)) >>> 0;
    return (h & 0xffffff) / 16777216;
}
function vnoise(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
    return (a + (b - a) * ux) + ((c + (d - c) * ux) - (a + (b - a) * ux)) * uy;
}
export function fbm(x, y, octaves = 4) {
    let sum = 0, amp = 0.5, px = x, py = y;
    for (let k = 0; k < octaves; k++) {
        sum += amp * vnoise(px, py);
        px = px * 2.03 + 17.1; py = py * 2.03 + 9.2;
        amp *= 0.5;
    }
    return sum;
}
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (e0, e1, x) => {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
};

// --- layout.ts, the ground ------------------------------------------------------------------------------------------
export function roadX(z) { return 28 * psin(z * 0.007) + 9 * psin(z * 0.018 + 1.3); }
export function roadY(z) { return 1.4 * psin(z * 0.0085 + 0.4) + 0.9 * psin(z * 0.021 + 2.0); }

const HERO = { x: roadX(-18) + 40, z: -18 };
const PLATFORM_FAR = 9.6, TRACK_OFFSET_1 = -3.8;          // PLATFORM.far, TRACK_OFFSETS[1]
const FORMATION_LEFT = Math.min(-10.8, TRACK_OFFSET_1 - PLATFORM_FAR - 0.6), FORMATION_RIGHT = PLATFORM_FAR + 0.6;
const PLAIN = { from: -300, to: -540 };
const plainAt = z => smoothstep(PLAIN.from, PLAIN.to, z);

function setRow(row, z) {
    row.z = z; row.rx = roadX(z); row.ry = roadY(z);
    const s = 0.196 * pcos(z * 0.007) + 0.162 * pcos(z * 0.018 + 1.3);
    row.norm = Math.sqrt(1 * 1 + s * s);
    return row;
}

function rawHeight(x, row) {
    const z = row.z, side = Math.abs(x - row.rx);
    const open = plainAt(z);
    const wallK = smoothstep(62, 220, side), farK = smoothstep(260, 760, side), rollK = smoothstep(6, 70, side);
    const wall = wallK === 0 ? 0 : wallK * ((16 + 30 * fbm(x * 0.0035 + 3.7, z * 0.0035 + 1.9, 3)) * (1 - 0.82 * open));
    const far = farK === 0 ? 0 : farK * (26 + 70 * fbm(x * 0.002 + 9, z * 0.002 + 4, 3));
    const roll = rollK === 0 ? 0 : (fbm(x * 0.011 + 0.3, z * 0.011 + 0.8, 4) - 0.5) * 7 * rollK;
    const dx = x - HERO.x, dz = z - HERO.z;
    const hero = 8.5 * pexp(-(dx * dx + dz * dz) / (2 * 24 * 24));
    return row.ry + wall + far + roll + hero - open * 3;
}

function heightIn(x, row) {
    const side = (x - row.rx) / row.norm;
    const beyond = Math.max(FORMATION_LEFT - side, side - FORMATION_RIGHT, 0);
    const t = smoothstep(0, 7, beyond);
    const level = row.ry - 0.02;
    return t === 0 ? level : lerp(level, rawHeight(x, row), t);
}

const ROW = { z: 0, rx: 0, ry: 0, norm: 1 };
export function height(x, z) { return heightIn(x, setRow(ROW, z)); }
export function heightsAlong(z) {
    const row = setRow({ z: 0, rx: 0, ry: 0, norm: 1 }, z);
    return x => heightIn(x, row);
}

// --- layout.ts, the drawn grid --------------------------------------------------------------------------------------
const STOPS = [84, -276, -676, -1056, -1456, -1856];
const LINE_FROM = STOPS[0] + 132, LINE_TO = STOPS[STOPS.length - 1] - 132;
const TERRAIN_ACROSS = { cells: 300, half: 950 };
const TERRAIN_ROWS = { rows: 840, beyond: 30, grow: 1.17 };

export function terrainRows() {
    const { rows, beyond, grow } = TERRAIN_ROWS;
    const Z0 = (LINE_FROM + LINE_TO) / 2, ZR = (LINE_FROM - LINE_TO) / 2 + 240, step = 2 * ZR / rows;
    const zs = new Float64Array(rows + 1 + 2 * beyond);
    for (let j = 0; j <= rows; j++) zs[beyond + j] = Z0 + (j / rows * 2 - 1) * ZR;
    let gap = step;
    for (let k = 1; k <= beyond; k++) {
        gap *= grow;
        zs[beyond - k] = zs[beyond - k + 1] - gap;
        zs[beyond + rows + k] = zs[beyond + rows + k - 1] + gap;
    }
    return zs;
}

export function buildTerrain() {
    const NX = TERRAIN_ACROSS.cells;
    const XR = TERRAIN_ACROSS.half;
    const warp = u => { const a = Math.abs(u); return Math.sign(u) * (0.16 * a + 0.84 * (a * a * a)); };
    const xs = new Float32Array(NX + 1), zs = new Float32Array(terrainRows());
    const NZ = zs.length - 1;
    for (let i = 0; i <= NX; i++) xs[i] = warp(i / NX * 2 - 1) * XR;
    const W = NX + 1;
    const verts = new Float32Array(W * (NZ + 1) * 8);
    for (let j = 0; j <= NZ; j++) {
        const z = zs[j], rx = roadX(z), at = heightsAlong(z);
        for (let i = 0; i <= NX; i++) {
            const x = rx * (1 - smoothstep(120, 400, Math.abs(xs[i]))) + xs[i];
            const o = (j * W + i) * 8;
            verts[o] = x; verts[o + 1] = at(x); verts[o + 2] = z;
        }
    }
    const P = (i, j, k) => verts[(Math.min(NZ, Math.max(0, j)) * W + Math.min(NX, Math.max(0, i))) * 8 + k];
    for (let j = 0; j <= NZ; j++) {
        for (let i = 0; i <= NX; i++) {
            const ax = P(i + 1, j, 0) - P(i - 1, j, 0), ay = P(i + 1, j, 1) - P(i - 1, j, 1), az = P(i + 1, j, 2) - P(i - 1, j, 2);
            const bx = P(i, j + 1, 0) - P(i, j - 1, 0), by = P(i, j + 1, 1) - P(i, j - 1, 1), bz = P(i, j + 1, 2) - P(i, j - 1, 2);
            let nx = by * az - bz * ay, ny = bz * ax - bx * az, nz = bx * ay - by * ax;
            const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
            nx /= l; ny /= l; nz /= l;
            if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
            const o = (j * W + i) * 8;
            verts[o + 3] = nx; verts[o + 4] = ny; verts[o + 5] = nz;
            verts[o + 6] = 0; verts[o + 7] = 0;
        }
    }
    return { vertices: verts, W, rows: NZ + 1 };
}
