// The lattice hash S10 proposes for the design's §6.2: MurmurHash3_x86_32 (Appleby, public domain) over a
// fixed sequence of 32-bit words, seeded with the world seed σ:
//
//   [ salt, octave, TAG_X, X0, X1, X2, X3, TAG_Z, Z0, Z1, Z2, Z3 ]      (12 words, 48 bytes)
//
// X0…X3 and Z0…Z3 are the lattice point's axes as signed 128-bit two's complement, four u32 limbs low to
// high (bits.js, limbs128). Every limb is hashed, so a lattice coordinate past 2^64 never wraps onto another
// (the design's Draft 2 correction). Only Math.imul, xor, shifts and `| 0`: exact in every engine.
//
// The sequence is split where tiles can share work: everything up to X3 depends on the lattice column alone
// (prefixX), so a tile hashes each lattice column once and finishes each point with the five Z words (finishZ).

const C1 = 0xcc9e2d51 | 0, C2 = 0x1b873593 | 0;
export const TAG_X = 0x58, TAG_Z = 0x5a;          // 'X', 'Z'
export const WORDS = 12;

function mix(h, k) {
    k = Math.imul(k, C1);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, C2);
    h ^= k;
    h = (h << 13) | (h >>> 19);
    return (Math.imul(h, 5) + 0xe6546b64) | 0;
}

function fmix(h) {
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b | 0);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35 | 0);
    h ^= h >>> 16;
    return h >>> 0;
}

/** The hash state after the column's words. */
export function prefixX(seed, salt, octave, x0, x1, x2, x3) {
    let h = seed | 0;
    h = mix(h, salt | 0);
    h = mix(h, octave | 0);
    h = mix(h, TAG_X);
    h = mix(h, x0 | 0);
    h = mix(h, x1 | 0);
    h = mix(h, x2 | 0);
    return mix(h, x3 | 0);
}

/** The finished u32 for one lattice point, from its column's state and its Z limbs. */
export function finishZ(hx, z0, z1, z2, z3) {
    let h = mix(hx, TAG_Z);
    h = mix(h, z0 | 0);
    h = mix(h, z1 | 0);
    h = mix(h, z2 | 0);
    h = mix(h, z3 | 0);
    return fmix(h ^ (WORDS * 4));
}

/** A lattice value in [−1, 1): the hash's top 24 bits, scaled by 2^−23 (exact). */
export function latticeValue(h) {
    return (h >>> 8) / 8388608 - 1;
}

/** The whole hash in one call, for references and tests. */
export function latticeHash(seed, salt, octave, xl, zl) {
    return finishZ(prefixX(seed, salt, octave, xl[0], xl[1], xl[2], xl[3]), zl[0], zl[1], zl[2], zl[3]);
}

/** MurmurHash3_x86_32 over bytes, as Appleby's reference: to check the word form against published vectors. */
export function murmur3Bytes(bytes, seed) {
    let h = seed | 0;
    const n = bytes.length, blocks = n >> 2;
    for (let i = 0; i < blocks; i++) {
        const o = i * 4;
        h = mix(h, bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24));
    }
    let k = 0;
    const tail = blocks * 4, rem = n & 3;
    if (rem === 3) k ^= bytes[tail + 2] << 16;
    if (rem >= 2) k ^= bytes[tail + 1] << 8;
    if (rem >= 1) {
        k ^= bytes[tail];
        k = Math.imul(k, C1);
        k = (k << 15) | (k >>> 17);
        k = Math.imul(k, C2);
        h ^= k;
    }
    return fmix(h ^ n);
}
