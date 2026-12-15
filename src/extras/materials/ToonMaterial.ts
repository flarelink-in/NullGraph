import {NullGraph, RenderBatch} from "../../core";

export interface ToonMaterialOptions {
    albedoMap?: GPUTextureView;        // Optional - for textured toon look
    normalMap?: GPUTextureView;        // Optional - rare in toon shading
    baseColor?: [number, number, number, number];
    rampSteps?: number;
    rimLightColor?: [number, number, number];
    rimLightPower?: number;
    specularThreshold?: number;
}

export class ToonMaterial {
    private engine: NullGraph;

    // Make textures optional/nullable
    public albedoMap: GPUTextureView | null = null;
    public normalMap: GPUTextureView | null = null;

    private uniformBuffer: GPUBuffer;
    private bindGroup: GPUBindGroup | null = null;

    public rampSteps: number;
    public rimLightColor: [number, number, number];
    public rimLightPower: number;
    public specularThreshold: number;

    // Kept so that updateUniforms writes the base colour it was given, not white, when it is not given again
    private baseColor: [number, number, number, number];

    // Track whether we're using textures
    private hasAlbedoTexture: boolean;
    private hasNormalTexture: boolean;

    constructor(engine: NullGraph, options: ToonMaterialOptions) {
        this.engine = engine;

        // Only assign textures if explicitly provided
        this.albedoMap = options.albedoMap || null;
        this.normalMap = options.normalMap || null;
        this.hasAlbedoTexture = !!options.albedoMap;
        this.hasNormalTexture = !!options.normalMap;

        // Toon parameters with sensible defaults
        this.baseColor = options.baseColor || [1.0, 1.0, 1.0, 1.0];
        this.rampSteps = options.rampSteps ?? 3;
        this.rimLightColor = options.rimLightColor || [1.0, 1.0, 1.0];
        this.rimLightPower = options.rimLightPower ?? 2.0;
        this.specularThreshold = options.specularThreshold ?? 0.5;

        const uniformData = this.packUniforms();

        this.uniformBuffer = this.engine.device.createBuffer({
            size: uniformData.byteLength,  // 80 bytes
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });

        this.engine.device.queue.writeBuffer(this.uniformBuffer, 0, uniformData as BufferSource);
    }

    /**
     * The uniform at WGSL's offsets (`ToonMaterialParams`, materialFragments.ts). A f32 after a vec3<f32> packs into
     * the vec3's last 4 bytes, so `outlineEnabled` sits at 60 and the flags at 64 and 68 (glb-props-design.md §9.1:
     * until 1.3.7 they were written at 68 and 72, and a toon albedo map never showed).
     */
    private packUniforms(): Float32Array {
        return new Float32Array([
            ...this.baseColor,                  // offset 0:  baseColor, vec4
            this.rampSteps,                     // offset 16: rampSteps
            this.rimLightPower,                 // offset 20: rimLightPower
            this.specularThreshold,             // offset 24: specularThreshold
            0.0,                                // offset 28: outlineWidth (unused)
            ...this.rimLightColor,              // offset 32: rimLightColor, vec3
            0.0,                                // offset 44: the vec3's padding
            0.0, 0.0, 0.0,                      // offset 48: outlineColor, vec3 (unused)
            0.0,                                // offset 60: outlineEnabled (unused)
            this.hasAlbedoTexture ? 1.0 : 0.0,  // offset 64: hasAlbedoTexture
            this.hasNormalTexture ? 1.0 : 0.0,  // offset 68: hasNormalTexture
            0.0, 0.0,                           // offset 72: padding, vec2
        ]);                                     // 80 bytes
    }

    public applyToBatch(batch: RenderBatch, groupIndex: number = 1): GPUBindGroup {
        // Build texture array - ALWAYS provide all 2 texture slots
        // Use fallback textures when actual textures are null
        const textures: GPUTextureView[] = [
            this.albedoMap || this.engine.textureManager.fallbackWhite,
            this.normalMap || this.engine.textureManager.fallbackNormal
        ];

        const extraUniforms: GPUBindGroupEntry[] = [
            { binding: 3, resource: { buffer: this.uniformBuffer } }
        ];

        this.bindGroup = this.engine.createTextureBindGroup(
            batch,
            textures,  // Always pass exactly 2 textures
            this.engine.textureManager.defaultSampler,
            extraUniforms,
            groupIndex
        );

        return this.bindGroup;
    }

    public updateUniforms(params: {
        baseColor?: [number, number, number, number];
        rampSteps?: number;
        rimLightColor?: [number, number, number];
        rimLightPower?: number;
        specularThreshold?: number;
    }) {
        if (params.baseColor) this.baseColor = params.baseColor;
        if (params.rampSteps !== undefined) this.rampSteps = params.rampSteps;
        if (params.rimLightColor) this.rimLightColor = params.rimLightColor;
        if (params.rimLightPower !== undefined) this.rimLightPower = params.rimLightPower;
        if (params.specularThreshold !== undefined) this.specularThreshold = params.specularThreshold;

        this.engine.device.queue.writeBuffer(this.uniformBuffer, 0, this.packUniforms() as BufferSource);
    }

    public destroy() {
        this.uniformBuffer.destroy();
    }
}