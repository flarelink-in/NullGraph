// null-graph/post/layout (1.3.1, docs/axion-requests-design.md §5.5): the parameter layout alone.
//
// For a host that lays out a post chain's parameters without running the chain: a worker that owns the
// arena, a tool that checks its offsets. `null-graph/post` is one bundle whose top-level statements a
// bundler cannot drop, so importing `layoutFields` from it carried about 7 KB minified. This entry has
// nothing at its top level but constants; `null-graph/post` exports the same functions.

export { layoutFields, SLICE_BYTES, SLICE_FLOATS } from './ParamArena';
export type { FieldLayoutResult, ParamFieldLayout, ParamLayoutEntry } from './ParamArena';
export type { ParamField, ParamSchema, ParamType } from './types';
