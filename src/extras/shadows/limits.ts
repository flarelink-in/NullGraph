// The shadows' fixed limits, in a module of their own with no imports and no work at load: the shader modules read
// them, and a bundle that takes only shader text (null-graph/terrain/draw's receiver) then carries none of
// shadowMath's gl-matrix scratch.

/**
 * Maximum cascades. Sizes the `ShadowData` uniform's `array<ShadowCascade, MAX_CASCADES>`
 * (design doc §4.2) — a fixed-size uniform array, so this is a hard cap, not a hint.
 */
export const MAX_CASCADES = 4;
