// src/extras/text/textChunks.ts
//
// WGSL the screen-space draw (textShaders.ts) and the world-space draw (worldTextShaders.ts) share,
// as a TypeScript fragment rather than a WGSL function (docs/text-world-design.md §13): TextSystem's
// generated text is, byte for byte, what it was before the fragment was shared. WT8 holds the
// fingerprints.
//
// Internal: the module's index does not export this file.

import type { DistanceType } from './FontAtlas';

/**
 * The last lines of a text fragment shader: the fill's and the halo's coverage from the atlas sample
 * `s`, and the premultiplied colour. `n` names what differs between the two draws: the screen pixels
 * per distance unit, the halo's width in screen pixels, and the two packed colours.
 */
export function textCoverageWGSL(type: DistanceType, n: { pxRange: string; haloPx: string; color: string; halo: string }): string {
    // MSDF / MTSDF: the median of RGB is the distance; MTSDF's alpha is a true SDF, which survives
    // the wide offsets a halo asks for. SDF: one channel.
    const fill = type === 'sdf' ? 's.r' : 'max(min(s.r, s.g), min(max(s.r, s.g), s.b))';
    const halo = type === 'mtsdf' ? 's.a' : fill;
    return /* wgsl */ `    let fillD = (${fill} - 0.5) * ${n.pxRange};
    let haloD = (${halo} - 0.5) * ${n.pxRange};
    let fa = clamp(fillD + 0.5, 0.0, 1.0);
    let ha = select(0.0, clamp(haloD + ${n.haloPx} + 0.5, 0.0, 1.0), ${n.haloPx} > 0.0);
    let fc = unpack4x8unorm(${n.color});
    let hc = unpack4x8unorm(${n.halo});
    let f = fc.a * fa;
    let h = hc.a * ha * (1.0 - f);
    return vec4<f32>(fc.rgb * f + hc.rgb * h, f + h);`;
}
