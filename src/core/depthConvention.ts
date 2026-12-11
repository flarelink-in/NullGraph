// The camera depth's convention (docs/reversed-depth-design.md §2), for code that chooses a compare or a far value.
// A file of its own that imports nothing at run time, so an extra can import it directly ('../../core/depthConvention')
// and carry these few lines, not core.

/** What {@link isReversedDepth} reads of a pass: whether it is the main screen, and its own convention. */
export interface DepthConventionPass {
    readonly isMainScreenPass: boolean;
    readonly reversedDepth?: boolean;
}

/**
 * Whether the depth a pass holds is reversed, 1 at the near plane and 0 at the far: the engine's for a main-screen
 * pass, which draws into the engine's depth texture, else the pass's own `reversedDepth`.
 */
export function isReversedDepth(pass: DepthConventionPass, engine: { readonly reversedDepth: boolean }): boolean {
    return pass.isMainScreenPass ? engine.reversedDepth : pass.reversedDepth === true;
}

/**
 * The compare that keeps the nearer fragment: `'less'` on a standard depth, `'greater'` on a reversed one; with
 * `orEqual`, `'less-equal'` or `'greater-equal'`.
 */
export function nearerCompare(reversed: boolean, orEqual = false): GPUCompareFunction {
    if (reversed) return orEqual ? 'greater-equal' : 'greater';
    return orEqual ? 'less-equal' : 'less';
}
