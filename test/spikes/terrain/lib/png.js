// A minimal PNG writer for the spikes' pictures (Node only): 8-bit RGB, one IDAT, zlib from node:zlib.

import { deflateSync } from 'node:zlib';

const CRC = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    CRC[n] = c >>> 0;
}
function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'ascii');
    Buffer.from(data).copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
}

/** PNG bytes of a width × height RGB image (rgb: Uint8Array of width·height·3). */
export function encodePNG(width, height, rgb) {
    const raw = Buffer.alloc((width * 3 + 1) * height);
    for (let y = 0; y < height; y++) {
        raw[y * (width * 3 + 1)] = 0;
        Buffer.from(rgb.buffer, rgb.byteOffset + y * width * 3, width * 3).copy(raw, y * (width * 3 + 1) + 1);
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr),
        chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * A shaded relief of a height grid (w × h samples, `spacing` metres apart, rows by z): hypsometric tint times a
 * hillshade lit from the north-west at 40°, with contour lines every `contour` metres (0: none).
 */
export function relief(heights, w, h, spacing, { lo, hi, contour = 0 } = {}) {
    let mn = Infinity, mx = -Infinity;
    for (let k = 0; k < heights.length; k++) { if (heights[k] < mn) mn = heights[k]; if (heights[k] > mx) mx = heights[k]; }
    lo = lo ?? mn; hi = hi ?? mx;
    const lx = -0.5417, ly = 0.6428, lz = -0.5417;      // unit vector, 40° above the north-west horizon (−x, −z)
    const stops = [[0, [52, 92, 54]], [0.25, [96, 136, 70]], [0.5, [150, 150, 92]], [0.75, [140, 110, 82]], [1, [235, 235, 235]]];
    const rgb = new Uint8Array(w * h * 3);
    const at = (x, y) => heights[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const v = at(x, y);
            const gx = (at(x + 1, y) - at(x - 1, y)) / (2 * spacing), gz = (at(x, y + 1) - at(x, y - 1)) / (2 * spacing);
            const inv = 1 / Math.sqrt(gx * gx + 1 + gz * gz);
            const shade = Math.max(0, (-gx * lx + ly - gz * lz) * inv);
            const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo || 1)));
            let k = 0;
            while (k < stops.length - 2 && t > stops[k + 1][0]) k++;
            const u = (t - stops[k][0]) / (stops[k + 1][0] - stops[k][0]);
            let line = 1;
            if (contour > 0 && Math.floor(v / contour) !== Math.floor(at(x + 1, y) / contour)) line = 0.55;
            if (contour > 0 && Math.floor(v / contour) !== Math.floor(at(x, y + 1) / contour)) line = 0.55;
            for (let c = 0; c < 3; c++) {
                const tint = stops[k][1][c] + (stops[k + 1][1][c] - stops[k][1][c]) * u;
                rgb[(y * w + x) * 3 + c] = Math.min(255, Math.round(tint * (0.3 + 0.85 * shade) * line));
            }
        }
    }
    return { rgb, lo, hi };
}
