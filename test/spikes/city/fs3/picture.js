// FS3's pictures: a top view of h₀ with the ground's shading (light from the upper left, contours every 2 m and 10 m),
// with roads, lanes and their ends drawn over it, written as an RGB PNG (zlib's deflate and CRC-32). x runs right,
// z down, at `px` metres a pixel.

import { crc32, deflateSync } from 'node:zlib';

/** h₀ at every pixel's middle of a square `size` metres wide from (x0, z0). */
export function heightGrid(h0, x0, z0, size, px) {
    const n = Math.round(size / px), g = new Float64Array(n * n);
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) g[r * n + c] = h0(x0 + (c + 0.5) * px, z0 + (r + 0.5) * px);
    return { n, g, x0, z0, px };
}

/** The shaded ground: a tint by height, times the light on the slope, with contour lines. */
export function shaded(grid) {
    const { n, g, px } = grid, rgb = new Uint8Array(3 * n * n);
    let lo = Infinity, hi = -Infinity;
    for (const v of g) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const L = [-0.5, 0.7071, -0.5];
    const at = (r, c) => g[Math.min(n - 1, Math.max(0, r)) * n + Math.min(n - 1, Math.max(0, c))];
    for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
            const dx = (at(r, c + 1) - at(r, c - 1)) / (2 * px), dz = (at(r + 1, c) - at(r - 1, c)) / (2 * px);
            const len = Math.sqrt(dx * dx + 1 + dz * dz), shade = Math.max(0, (-dx * L[0] + L[1] - dz * L[2]) / len);
            const t = (g[r * n + c] - lo) / Math.max(1e-9, hi - lo);
            let R = 104 + 76 * t, G = 136 + 22 * t, B = 82 + 36 * t;
            const k = 0.3 + 0.85 * shade;
            R *= k; G *= k; B *= k;
            const h = g[r * n + c], hr = at(r, c + 1), hd = at(r + 1, c);
            if (Math.floor(h / 10) !== Math.floor(hr / 10) || Math.floor(h / 10) !== Math.floor(hd / 10)) { R *= 0.55; G *= 0.55; B *= 0.55; }
            else if (Math.floor(h / 2) !== Math.floor(hr / 2) || Math.floor(h / 2) !== Math.floor(hd / 2)) { R *= 0.84; G *= 0.84; B *= 0.84; }
            const o = 3 * (r * n + c);
            rgb[o] = Math.min(255, R); rgb[o + 1] = Math.min(255, G); rgb[o + 2] = Math.min(255, B);
        }
    }
    return { n, rgb, x0: grid.x0, z0: grid.z0, px };
}

/** A copy of an image, to draw on. */
export const copy = (img) => ({ ...img, rgb: img.rgb.slice() });

/** A disc of radius r metres at (x, z), blended with `alpha`. */
export function disc(img, x, z, r, colour, alpha = 1) {
    const { n, rgb, x0, z0, px } = img, cx = (x - x0) / px, cz = (z - z0) / px, rr = Math.max(r / px, 0.5);
    for (let row = Math.floor(cz - rr); row <= Math.ceil(cz + rr); row++) {
        if (row < 0 || row >= n) continue;
        for (let col = Math.floor(cx - rr); col <= Math.ceil(cx + rr); col++) {
            if (col < 0 || col >= n) continue;
            const ex = col + 0.5 - cx, ez = row + 0.5 - cz;
            if (ex * ex + ez * ez > rr * rr) continue;
            const o = 3 * (row * n + col);
            for (let k = 0; k < 3; k++) rgb[o + k] = rgb[o + k] + alpha * (colour[k] - rgb[o + k]);
        }
    }
}

/** A polyline of half-width r metres through x–z pairs: discs every third of a pixel. */
export function line(img, xz, r, colour, alpha = 1) {
    const stepM = img.px / 3;
    for (let i = 0; i + 3 < xz.length; i += 2) {
        const x0 = xz[i], z0 = xz[i + 1], x1 = xz[i + 2], z1 = xz[i + 3], len = Math.sqrt((x1 - x0) ** 2 + (z1 - z0) ** 2);
        const k = Math.max(1, Math.ceil(len / stepM));
        for (let j = 0; j <= k; j++) disc(img, x0 + ((x1 - x0) * j) / k, z0 + ((z1 - z0) * j) / k, r, colour, alpha);
    }
}

/** An oriented rectangle's outline. */
export function rect(img, R, colour) {
    const bx = -R.az, bz = R.ax, c = [];
    for (const [sa, sb] of [[1, 1], [1, -1], [-1, -1], [-1, 1], [1, 1]]) c.push(R.cx + sa * R.hx * R.ax + sb * R.hz * bx, R.cz + sa * R.hx * R.az + sb * R.hz * bz);
    line(img, c, 0.6 * img.px, colour);
}

/** The image as PNG bytes. */
export function png(img) {
    const { n, rgb } = img, raw = Buffer.alloc((3 * n + 1) * n);
    for (let r = 0; r < n; r++) { raw[r * (3 * n + 1)] = 0; Buffer.from(rgb.buffer, rgb.byteOffset + 3 * n * r, 3 * n).copy(raw, r * (3 * n + 1) + 1); }
    const chunk = (type, data) => {
        const head = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type, 'ascii'), data]), tail = Buffer.alloc(4);
        head.writeUInt32BE(data.length); tail.writeUInt32BE(crc32(body) >>> 0);
        return Buffer.concat([head, body, tail]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(n, 0); ihdr.writeUInt32BE(n, 4); ihdr[8] = 8; ihdr[9] = 2;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
