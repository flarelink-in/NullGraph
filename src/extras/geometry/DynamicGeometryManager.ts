// src/DynamicGeometryManager.ts


import {MeshOffset} from "./MegaBufferBuilder";

interface MemoryBlock {
    start: number; // The offset where this free block starts
    count: number; // How many items (vertices or indices) it can hold
}

export class DynamicGeometryManager {
    public vbo: GPUBuffer;
    public ibo: GPUBuffer;
    /** The format to bind `ibo` with: 'uint32' when maxVertices > 65,535, else 'uint16'. addMesh takes indices of this width. */
    public readonly indexFormat: GPUIndexFormat;

    private device: GPUDevice;
    private vertexStrideFloats: number;

    private meshRegistry: Map<string, MeshOffset> = new Map();
    private currentMeshID: number = 0;

    // Free lists to track available memory holes
    private freeVertexBlocks: MemoryBlock[];
    private freeIndexBlocks: MemoryBlock[];

    constructor(device: GPUDevice, maxVertices: number, maxIndices: number, vertexStrideFloats: number = 6) {
        this.device = device;
        this.vertexStrideFloats = vertexStrideFloats;
        this.indexFormat = maxVertices > 65535 ? 'uint32' : 'uint16';

        // 1. Create the massive, empty buffers upfront
        this.vbo = device.createBuffer({
            size: maxVertices * vertexStrideFloats * 4, // 4 bytes per float
            usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        });

        this.ibo = device.createBuffer({
            size: maxIndices * (this.indexFormat === 'uint32' ? 4 : 2),
            usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
        });

        // 2. Initially, the entire buffer is one giant free block
        this.freeVertexBlocks = [{ start: 0, count: maxVertices }];
        this.freeIndexBlocks = [{ start: 0, count: maxIndices }];
    }

    /** Helper to allocate space from a free list */
    private allocateSpace(freeList: MemoryBlock[], requiredCount: number): number {
        for (let i = 0; i < freeList.length; i++) {
            const block = freeList[i];
            if (block.count >= requiredCount) {
                const allocatedStart = block.start;

                if (block.count === requiredCount) {
                    // Perfect fit, remove the block from the free list
                    freeList.splice(i, 1);
                } else {
                    // Block is larger, shrink it
                    block.start += requiredCount;
                    block.count -= requiredCount;
                }
                return allocatedStart;
            }
        }
        throw new Error("Out of geometry memory! Buffer fragmentation or capacity reached.");
    }

    /** Helper to return space back to the free list */
    private freeSpace(freeList: MemoryBlock[], start: number, count: number) {
        freeList.push({ start, count });
        // Optional but recommended: Sort and Coalesce adjacent blocks here to prevent fragmentation over time.
        freeList.sort((a, b) => a.start - b.start);
        for(let i = 0; i < freeList.length - 1; i++) {
            if (freeList[i].start + freeList[i].count === freeList[i+1].start) {
                freeList[i].count += freeList[i+1].count;
                freeList.splice(i + 1, 1);
                i--; // Check again in case 3 blocks merged
            }
        }
    }

    /**
     * Uploads a mesh into free room and registers it. Either array may be a view into a larger buffer: only the view's
     * own elements go up. `meshVertices` holds whole vertices of the stride; `meshIndices` has this manager's
     * `indexFormat` width (Uint32Array for 'uint32', Uint16Array for 'uint16'). Throws, and keeps no room, when either
     * array is refused or the room runs out.
     */
    public addMesh(name: string, meshVertices: Float32Array, meshIndices: Uint16Array | Uint32Array): MeshOffset {
        if (this.meshRegistry.has(name)) throw new Error(`Mesh ${name} already exists!`);
        const where = `DynamicGeometryManager.addMesh('${name}')`, wide = this.indexFormat === 'uint32';
        // by tag, not instanceof: a typed array from a worker or another frame is still one
        const kind = Object.prototype.toString.call(meshIndices).slice(8, -1);
        if (kind !== (wide ? 'Uint32Array' : 'Uint16Array')) {
            // the other width would go up byte for byte and be read as twice or half as many indices
            throw new TypeError(`${where}: its indices are ${/^[AEIO]/.test(kind) ? 'an' : 'a'} ${kind}, but this manager's index format is ${this.indexFormat} (maxVertices ${wide ? '>' : '≤'} 65,535).`);
        }
        if (meshVertices.length % this.vertexStrideFloats !== 0) {
            throw new RangeError(`${where}: its vertices hold ${meshVertices.length.toLocaleString('en-US')} floats, not a multiple of the stride, ${this.vertexStrideFloats}.`);
        }

        const numVerts = meshVertices.length / this.vertexStrideFloats;
        const numIndices = meshIndices.length;

        // 1. Find free space; if the indices find none, the vertices' room goes back before the error does
        const baseVertex = this.allocateSpace(this.freeVertexBlocks, numVerts);
        let firstIndex: number;
        try {
            firstIndex = this.allocateSpace(this.freeIndexBlocks, this.indexRoom(numIndices));
        } catch (e) {
            this.freeSpace(this.freeVertexBlocks, baseVertex, numVerts);
            throw e;
        }

        // 2. Stream the data to the GPU. A typed array goes to writeBuffer itself, which reads that view's own elements;
        //    its .buffer would be the whole underlying buffer, from its first byte (NG-46)
        this.device.queue.writeBuffer(this.vbo, baseVertex * this.vertexStrideFloats * 4, meshVertices as BufferSource);
        if (wide) this.device.queue.writeBuffer(this.ibo, firstIndex * 4, meshIndices as BufferSource);
        else {
            // writeBuffer's offset and size are multiples of 4 bytes. uint16 room comes in even counts (indexRoom), so
            // every mesh starts on 4 bytes; an odd count's last index goes up beside a 0 in a write of its own, and the
            // 0's slot, inside the mesh's room, is never drawn
            const even = numIndices - (numIndices & 1);
            if (even > 0) this.device.queue.writeBuffer(this.ibo, firstIndex * 2, meshIndices as BufferSource, 0, even);
            if (even < numIndices) this.device.queue.writeBuffer(this.ibo, (firstIndex + even) * 2, new Uint16Array([meshIndices[even], 0]));
        }

        // 3. Register the mesh
        const offset: MeshOffset = {
            indexCount: numIndices,
            vertexCount: numVerts, // needed to free the vertex block correctly (indices != vertices)
            firstIndex: firstIndex,
            baseVertex: baseVertex,
            meshID: this.currentMeshID++
        };

        this.meshRegistry.set(name, offset);
        return offset;
    }

    public removeMesh(name: string) {
        const offset = this.meshRegistry.get(name);
        if (!offset) return;

        // 1. Return the memory to the free lists — vertices by vertexCount, indices by indexCount.
        //    (Freeing vertices by indexCount pushed a wrong-sized, overlapping block into the free
        //     list, so the next addMesh DMA-wrote over a live mesh — half-faced / flickering geometry.)
        this.freeSpace(this.freeVertexBlocks, offset.baseVertex, offset.vertexCount ?? 0);
        this.freeSpace(this.freeIndexBlocks, offset.firstIndex, this.indexRoom(offset.indexCount));

        // 2. Remove from registry
        this.meshRegistry.delete(name);
    }

    /** The index slots a mesh of `count` indices takes: uint16 room comes in even counts, so each mesh starts on 4 bytes. */
    private indexRoom(count: number): number {
        return this.indexFormat === 'uint16' ? count + (count & 1) : count;
    }

    public getOffset(name: string): MeshOffset {
        const offset = this.meshRegistry.get(name);
        if (!offset) throw new Error(`Mesh '${name}' not found!`);
        return offset;
    }
}