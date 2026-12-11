// One lattice along s (docs/city-design.md §6.3 and its schema gate, §6.11): breakpoints b_k = q·(k + j·(u_k − ½)) and
// places c_k = q·((k + ½) + j·(u_k − ½)), u_k keyed by the rule, the road and k alone. The index for s is O(1): floor,
// then one step either way. No decision travels along the road.

import { NO_SIDE, placeHash, unit, type RoadWords } from './hash';

export class Lattice {
    constructor(
        private readonly seed: number,
        private readonly tag: number,
        private readonly rule: number,
        private readonly road: RoadWords,
        readonly q: number,
        readonly j: number,
    ) {}

    /** u_k, in [0, 1). */
    u(k: number): number {
        return unit(placeHash(this.seed, this.tag, this.rule, this.road, NO_SIDE, k));
    }

    /** The breakpoint b_k. */
    b(k: number): number {
        return this.q * (k + this.j * (this.u(k) - 0.5));
    }

    /** The place c_k. */
    c(k: number): number {
        return this.q * ((k + 0.5) + this.j * (this.u(k) - 0.5));
    }

    /** The k with b_k ≤ s < b_(k+1). */
    index(s: number): number {
        const k0 = Math.floor(s / this.q);
        if (s < this.b(k0)) return k0 - 1;
        if (s >= this.b(k0 + 1)) return k0 + 1;
        return k0;
    }
}
