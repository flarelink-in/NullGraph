// The `indirect` layout's WGSL, for the builders (glb-props-design.md §8, Tessel's TS-14). Internal: not re-exported
// from the materials entry.
//
// buildMaterialFragment writes the layouts in the order lighting, indirect, aerial; the builders write the same. Each
// builder puts this on the end of its lighting line, so that a module without `indirect` keeps its text to the byte.
import type { ShaderConfig } from './types';

export function indirectWGSL(config: ShaderConfig): string {
    return config.indirect ? `\n${config.indirect.wgslStructs}\n${config.indirect.wgslLogic}` : '';
}
