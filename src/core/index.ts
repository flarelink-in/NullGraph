
export * from './NullGraph';
export * from './Camera';
export * from './types';
export * from './RenderPass'
// 1.3.1: typed failures (init, compiles), and the camera uniform's WGSL and offsets.
export * from './errors';
export * from './cameraLayout';
// The camera depth's convention (docs/reversed-depth-design.md): which compare keeps the nearer fragment on a pass.
export * from './depthConvention';

// The executor and its two allocators. `NullGraph` drives these for you and most callers never
// name them — they are exported because the execution model (compute-pass batching, the
// compute -> draw barrier, direct vs. indirect dispatch) had no headless test surface otherwise,
// and "which command did the pipeline issue" is exactly the thing a rendered image cannot answer.
export * from './BatchManager';
export * from './BufferManager';
export * from './RenderPipeline';
export * from './WebGPUContext';

// Image sources and mip chains (docs/texture-sources-design.md). The engine imports neither file, so
// an application that names neither class carries none of their code.
export * from './MipmapGenerator';
export * from './SourceTexture';
