// The camera uniform's one description (docs/axion-requests-design.md §3.8): the WGSL struct a shader
// declares for `@group(0) @binding(0)`, and the float offset of each field in `Camera.bufferData`. `Camera`
// writes at these offsets and post's `ShaderComposer` declares this struct, so the two cannot drift apart.

/** Float offsets into `Camera.bufferData` (108 floats, 432 bytes): the matrices are column-major `mat4x4f`. */
export const CAMERA_LAYOUT = {
    viewProj: 0,
    view: 16,
    proj: 32,
    invViewProj: 48,
    invView: 64,
    invProj: 80,
    eye: 96,
    time: 99,
    near: 100,
    far: 101,
    fovRads: 102,
    aspect: 103,
    floats: 108,
} as const;

/** `struct Camera`, matching {@link CAMERA_LAYOUT}. Declare it as `@group(0) @binding(0) var<uniform> camera: Camera;`. */
export const CAMERA_WGSL = `struct Camera {
    viewProj: mat4x4f,
    view: mat4x4f,
    proj: mat4x4f,
    invViewProj: mat4x4f,
    invView: mat4x4f,
    invProj: mat4x4f,
    eye: vec3f,
    time: f32,
    near: f32,
    far: f32,
    fovRads: f32,
    aspect: f32,
    _padEnd: vec4f,
};`;
