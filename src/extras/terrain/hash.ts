// The lattice hash of docs/terrain-design.md §6.2, format version 1 (fixed by spike S10): MurmurHash3_x86_32, seeded with
// the world seed, over the 12 words [salt, octave, 0x58, X0, X1, X2, X3, 0x5a, Z0, Z1, Z2, Z3], X and Z the lattice
// point as signed 128-bit two's complement in u32 limbs, low to high. Split where tiles share work: a lattice column's
// prefix once, each point's Z words once.

const C1 = 0xcc9e2d51 | 0, C2 = 0x1b873593 | 0;
const TAG_X = 0x58, TAG_Z = 0x5a, BYTES = 48;

function mix(h: number, k: number): number {
    k = Math.imul(k, C1);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, C2);
    h ^= k;
    h = (h << 13) | (h >>> 19);
    return (Math.imul(h, 5) + 0xe6546b64) | 0;
}

function fmix(h: number): number {
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b | 0);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35 | 0);
    h ^= h >>> 16;
    return h >>> 0;
}

/** The hash state after a lattice column's words. */
export function prefixX(seed: number, salt: number, octave: number, x0: number, x1: number, x2: number, x3: number): number {
    let h = seed | 0;
    h = mix(h, salt | 0);
    h = mix(h, octave | 0);
    h = mix(h, TAG_X);
    h = mix(h, x0 | 0);
    h = mix(h, x1 | 0);
    h = mix(h, x2 | 0);
    return mix(h, x3 | 0);
}

/** The finished u32 for one lattice point. */
export function finishZ(hx: number, z0: number, z1: number, z2: number, z3: number): number {
    let h = mix(hx, TAG_Z);
    h = mix(h, z0 | 0);
    h = mix(h, z1 | 0);
    h = mix(h, z2 | 0);
    h = mix(h, z3 | 0);
    return fmix(h ^ BYTES);
}

/** A lattice value in [−1, 1): the top 24 bits, scaled by 2^−23 (exact). */
export function latticeValue(h: number): number {
    return (h >>> 8) / 8388608 - 1;
}

/** The whole hash of one lattice point, from its limbs. */
export function latticeHash(seed: number, salt: number, octave: number, x: readonly number[], z: readonly number[]): number {
    return finishZ(prefixX(seed, salt, octave, x[0], x[1], x[2], x[3]), z[0], z[1], z[2], z[3]);
}

const SHIFT_SEED = 0x5e1f5e1f;

/**
 * The octave's lattice offset along one axis (0: x, 1: z), §6.2 and Q6: λ·u/65,536 with u the top 16 bits of the
 * lattice hash under seed 0x5e1f5e1f of [salt, octave, 0x58, axis, 0, 0, 0, 0x5a, 0, 0, 0, 0]. Exact: a dyadic multiple
 * of λ/65,536.
 */
export function octaveOffset(salt: number, octave: number, lambda: number, axis: number): number {
    const h = finishZ(prefixX(SHIFT_SEED, salt, octave, axis, 0, 0, 0), 0, 0, 0, 0);
    return lambda * (h >>> 16) / 65536;
}
