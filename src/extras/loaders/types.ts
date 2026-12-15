// GLTF Constants
export const GLB_MAGIC = 0x46546C67; // "glTF"

// types.ts
export interface RawGeometryData {
    vertices: Float32Array;
    indices: Uint16Array | Uint32Array;
    vertexCount: number;
    indexCount: number;
    isSkinned: boolean;
    getWebGPULayout: () => GPUVertexBufferLayout[];

    // The Full PBR Suite!
    albedoUrl?: string;
    normalUrl?: string;
    metallicRoughnessUrl?: string;
    occlusionUrl?: string;
    emissiveUrl?: string;

    /**
     * The node this mesh was found under, an index into `GLBData.nodes`. Unless skinned, its
     * vertices are baked at that node's rest transform. Set by `GLBParser.parse` and `load`, not by
     * `loadMerged`, which merges the meshes.
     */
    node?: number;
    /**
     * The primitive's material, an index into `GLBData.materials`; absent when the file names none, and then glTF's
     * default material applies (`GLB_DEFAULT_MATERIAL`). Set by `GLBParser.parse` and `load`, not by `loadMerged`
     * when it merges meshes.
     */
    material?: number;
    /** Additional joint/weight sets were present; the crowd bake refuses to drop them. */
    hasAdditionalInfluences?: boolean;
}

/** A glTF node as the file holds it: the fields NullGraph reads. */
export interface GLBNode {
    name?: string;
    children?: number[];
    mesh?: number;
    skin?: number;
    /** Column-major 4×4; a node has either this or translation, rotation and scale. */
    matrix?: number[];
    translation?: number[];
    /** A quaternion, [x, y, z, w]. */
    rotation?: number[];
    scale?: number[];
}

export interface GLBSkin {
    joints: number[]; // Array of node indices representing bones
    inverseBindMatrices: Float32Array; // Flat array of mat4s
    nodes: any[]; // The actual node hierarchy data from the glTF
}

export interface GLBAnimation {
    name: string;
    channels: { targetNode: number, path: 'translation' | 'rotation' | 'scale', samplerIndex: number }[];
    samplers: { input: Float32Array, output: Float32Array, interpolation: string }[];
    maxTime: number;
}

/**
 * A glTF material's factors, glTF's defaults filled in where the file leaves them out. Its textures stay where they
 * were: each mesh's `albedoUrl`, `normalUrl` and the rest.
 */
export interface GLBMaterial {
    name?: string;
    /** Linear RGBA. */
    baseColorFactor: [number, number, number, number];
    metallicFactor: number;
    roughnessFactor: number;
    /** Linear RGB. */
    emissiveFactor: [number, number, number];
    doubleSided: boolean;
    alphaMode: 'OPAQUE' | 'MASK' | 'BLEND';
    /** Read where `alphaMode` is `'MASK'`. */
    alphaCutoff: number;
}

/**
 * glTF's default material: what a primitive without `material` is drawn with. Frozen, its colours too. The freezes
 * are marked pure, so that a bundle which does not read it carries none of it (loaders-api's size lines).
 */
export const GLB_DEFAULT_MATERIAL: Readonly<GLBMaterial> = /* @__PURE__ */ Object.freeze({
    baseColorFactor: /* @__PURE__ */ Object.freeze([1, 1, 1, 1]) as [number, number, number, number],
    metallicFactor: 1,
    roughnessFactor: 1,
    emissiveFactor: /* @__PURE__ */ Object.freeze([0, 0, 0]) as [number, number, number],
    doubleSided: false,
    alphaMode: 'OPAQUE',
    alphaCutoff: 0.5,
});

export interface GLBData{
    meshes:RawGeometryData[] | null,
    skin:GLBSkin | null,
    animations:GLBAnimation[] | null,
    imageUrls?: string[];
    /** Every node of the file, in its order: the parts and parents an animation moves. */
    nodes?: GLBNode[];
    /**
     * The file's materials, in its order (`RawGeometryData.material` indexes it); empty when it has none. Set by
     * `GLBParser.parse` and `load`; `loadMerged` keeps them only for a file of one mesh, which it returns as it is.
     */
    materials?: GLBMaterial[];
    /** Recorded when more than one skin is present; the crowd bake supports one skin only. */
    skinCount?: number;
}