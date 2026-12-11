// The map tool's drawing: an RGB image over the x–z plane at `px` metres a pixel (x right, z down), the ground shaded
// with contours, then lines, discs and filled polygons blended over it, written as a PNG with node:zlib alone.
// FS3's pictures (test/spikes/city/fs3/picture.js) drew the same way.

import { crc32, deflateSync } from 'node:zlib';

/** A w × h image whose top-left pixel's corner is (x0, z0). */
export const image = (w, h, x0, z0, px) => ({ w, h, x0, z0, px, rgb: new Uint8Array(3 * w * h) });

/** The ground: a tint by height, times the light on the slope (from the upper left), contours every `minor` and `major` metres. */
export function shade(img, heights, { minor = 2, major = 10 } = {}) {
    const { w, h, px, rgb } = img, g = heights;
    let lo = Infinity, hi = -Infinity;
    for (const v of g) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const at = (r, c) => g[Math.min(h - 1, Math.max(0, r)) * w + Math.min(w - 1, Math.max(0, c))];
    for (let r = 0; r < h; r++) {
        for (let c = 0; c < w; c++) {
            const dx = (at(r, c + 1) - at(r, c - 1)) / (2 * px), dz = (at(r + 1, c) - at(r - 1, c)) / (2 * px);
            const len = Math.sqrt(dx * dx + 1 + dz * dz), light = Math.max(0, (0.5 * dx + 0.7071 + 0.5 * dz) / len);
            const v = g[r * w + c], t = (v - lo) / Math.max(1e-9, hi - lo), k = 0.3 + 0.85 * light;
            let R = (104 + 76 * t) * k, G = (136 + 22 * t) * k, B = (82 + 36 * t) * k;
            const vr = at(r, c + 1), vd = at(r + 1, c), band = s => Math.floor(v / s) !== Math.floor(vr / s) || Math.floor(v / s) !== Math.floor(vd / s);
            if (band(major)) { R *= 0.6; G *= 0.6; B *= 0.6; } else if (band(minor)) { R *= 0.86; G *= 0.86; B *= 0.86; }
            const o = 3 * (r * w + c);
            rgb[o] = Math.min(255, R); rgb[o + 1] = Math.min(255, G); rgb[o + 2] = Math.min(255, B);
        }
    }
    return { lo, hi };
}

function blend(img, col, row, colour, alpha) {
    if (col < 0 || row < 0 || col >= img.w || row >= img.h) return;
    const o = 3 * (row * img.w + col);
    for (let k = 0; k < 3; k++) img.rgb[o + k] = img.rgb[o + k] + alpha * (colour[k] - img.rgb[o + k]);
}

/** A filled convex or concave polygon of x–z pairs, each pixel whose middle lies inside. */
export function polygon(img, xz, colour, alpha = 1) {
    const { x0, z0, px } = img, n = xz.length / 2;
    let c0 = Infinity, c1 = -Infinity, r0 = Infinity, r1 = -Infinity;
    for (let i = 0; i < n; i++) { const c = (xz[2 * i] - x0) / px, r = (xz[2 * i + 1] - z0) / px; c0 = Math.min(c0, c); c1 = Math.max(c1, c); r0 = Math.min(r0, r); r1 = Math.max(r1, r); }
    for (let row = Math.max(0, Math.floor(r0)); row <= Math.min(img.h - 1, Math.ceil(r1)); row++) {
        const z = z0 + (row + 0.5) * px;
        for (let col = Math.max(0, Math.floor(c0)); col <= Math.min(img.w - 1, Math.ceil(c1)); col++) {
            const x = x0 + (col + 0.5) * px;
            let inside = false;
            for (let i = 0, j = n - 1; i < n; j = i++) {
                const xi = xz[2 * i], zi = xz[2 * i + 1], xj = xz[2 * j], zj = xz[2 * j + 1];
                if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
            }
            if (inside) blend(img, col, row, colour, alpha);
        }
    }
}

/** A disc of radius r metres (at least half a pixel) at (x, z). */
export function disc(img, x, z, r, colour, alpha = 1) {
    const { x0, z0, px } = img, cx = (x - x0) / px, cz = (z - z0) / px, rr = Math.max(r / px, 0.5);
    for (let row = Math.floor(cz - rr); row <= Math.ceil(cz + rr); row++) {
        for (let col = Math.floor(cx - rr); col <= Math.ceil(cx + rr); col++) {
            const ex = col + 0.5 - cx, ez = row + 0.5 - cz;
            if (ex * ex + ez * ez <= rr * rr) blend(img, col, row, colour, alpha);
        }
    }
}

/** A polyline of half-width r metres through x–z pairs, as quads and round joins, each pixel once a segment. */
export function line(img, xz, r, colour, alpha = 1) {
    const hw = Math.max(r, img.px / 2);
    for (let i = 0; i + 3 < xz.length; i += 2) {
        const ax = xz[i], az = xz[i + 1], bx = xz[i + 2], bz = xz[i + 3], len = Math.hypot(bx - ax, bz - az);
        if (len === 0) continue;
        const nx = (-(bz - az) / len) * hw, nz = ((bx - ax) / len) * hw;
        polygon(img, [ax + nx, az + nz, bx + nx, bz + nz, bx - nx, bz - nz, ax - nx, az - nz], colour, alpha);
    }
    if (alpha === 1) for (let i = 0; i < xz.length; i += 2) disc(img, xz[i], xz[i + 1], hw, colour, 1);
}

/** A closed outline of x–z pairs. */
export const outline = (img, xz, colour, width = img.px / 2) => line(img, [...xz, xz[0], xz[1]], width, colour);

/** The image as PNG bytes (RGB, 8 bits, no filter). */
export function png(img) {
    const { w, h, rgb } = img, raw = Buffer.alloc((3 * w + 1) * h);
    for (let r = 0; r < h; r++) Buffer.from(rgb.buffer, rgb.byteOffset + 3 * w * r, 3 * w).copy(raw, r * (3 * w + 1) + 1);
    const chunk = (type, data) => {
        const len = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type, 'ascii'), data]), crc = Buffer.alloc(4);
        len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(body) >>> 0);
        return Buffer.concat([len, body, crc]);
    };
    const head = Buffer.alloc(13);
    head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}
