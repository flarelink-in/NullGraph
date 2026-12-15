// The tangent frame of the stock normal helpers (glb-props-design.md §7, Tessel's TS-12). Internal: not re-exported
// from the materials entry.
//
// The helpers build T from the UVs' screen derivatives and B from N × T. Where v does not change across the pixel (a
// triangle whose UVs have no area, a strip of zero width, no UVs at all) T is the zero vector normalized: NaN, and so
// is the normal, on every material, with a normal map or without. There, and only there, T and B are built from N
// alone, the branchless orthonormal basis of Duff et al. (2017). "Not finite" is read from the bits (an exponent of all
// ones is NaN or infinity), not from a length: a tolerance would change pixels that are finite today, and a compiler
// may fold `x != x` away (WGSL lets it assume NaNs absent); it cannot fold a bitcast.
//
// No branch, so the helpers' derivatives and sample stay in uniform control flow. Every name is local to the helper:
// the text declares nothing at module scope. It expects N, T and B in scope, and declares TBN.
export const TANGENT_FRAME_WGSL = /* wgsl */ `
        let frameSign = select(-1.0, 1.0, N.z >= 0.0);
        let frameA = -1.0 / (frameSign + N.z);
        let frameT = vec3<f32>(1.0 + frameSign * N.x * N.x * frameA, frameSign * N.x * N.y * frameA, -frameSign * N.x);
        let frameInf = vec3<u32>(0x7f800000u);
        let frameOk = all(((bitcast<vec3<u32>>(T) & frameInf) != frameInf) & ((bitcast<vec3<u32>>(B) & frameInf) != frameInf));
        let TBN = mat3x3<f32>(select(frameT, T, frameOk), select(-cross(N, frameT), B, frameOk), N);`;
