// Unit tests for DynamicGeometryManager's uploads: GM1 of docs/terrain-corridor-design.md §10 (NG-46, Axion's ask from
// Orion Racer's list). A fake device keeps each buffer's bytes and applies writeBuffer's rules from the WebGPU spec
// (typed arrays by element, ArrayBuffers by byte): a size not a multiple of 4 bytes throws an OperationError, as Dawn
// does; an offset not a multiple of 4, or a range past the buffer's end, is recorded as the validation error a real
// device raises, and that write is dropped as a device drops it.
// GM2 (test/geometry-gpu/run.js) runs the views case on a real GPU.
//
//   npm run build:lib && node test/geometry-dynamic.test.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DynamicGeometryManager } from '../dist/geometry.js';

globalThis.GPUBufferUsage ??= { MAP_READ: 0x1, MAP_WRITE: 0x2, COPY_SRC: 0x4, COPY_DST: 0x8, INDEX: 0x10, VERTEX: 0x20, UNIFORM: 0x40, STORAGE: 0x80, INDIRECT: 0x100 };

let failures = 0;
function check(name, fn) {
    try {
        fn();
        console.log(`  ok    ${name}`);
    } catch (e) {
        failures++;
        console.log(`  FAIL  ${name}\n        ${e.message}`);
    }
}
function assert(cond, what) { if (!cond) throw new Error(what); }
function assertEq(actual, expected, what) {
    if (actual !== expected) throw new Error(`${what}: expected ${expected}, got ${actual}`);
}
function throwsLike(fn, Kind, pattern, what) {
    try { fn(); } catch (e) {
        if (!(e instanceof Kind)) throw new Error(`${what}: threw ${e.constructor.name} (${e.message}), not ${Kind.name}`);
        if (!pattern.test(e.message)) throw new Error(`${what}: the message "${e.message}" does not match ${pattern}`);
        return;
    }
    throw new Error(`${what}: did not throw`);
}

/** A device that keeps buffers' bytes and applies writeBuffer's checks (the WebGPU spec's GPUQueue.writeBuffer). */
function fakeDevice() {
    const errors = [];
    const device = {
        errors,
        createBuffer(desc) { return { size: desc.size, usage: desc.usage, bytes: new Uint8Array(desc.size) }; },
        queue: {
            writeBuffer(buffer, bufferOffset, data, dataOffset = 0, size) {
                let bytes;
                if (data instanceof ArrayBuffer) {
                    const n = size ?? data.byteLength - dataOffset;
                    bytes = new Uint8Array(data, dataOffset, n);
                } else {
                    const per = data.BYTES_PER_ELEMENT ?? 1, n = size ?? (data.byteLength / per) - dataOffset;
                    if (dataOffset + n > data.byteLength / per) throw new RangeError('writeBuffer: the data range overruns the view');
                    bytes = new Uint8Array(data.buffer, data.byteOffset + dataOffset * per, n * per);
                }
                if (bytes.byteLength % 4 !== 0) throw Object.assign(new Error(`size is not a multiple of 4 bytes (${bytes.byteLength})`), { name: 'OperationError' });
                if (bufferOffset % 4 !== 0) { errors.push(`bufferOffset ${bufferOffset} is not a multiple of 4`); return; }
                if (bufferOffset + bytes.byteLength > buffer.size) { errors.push(`a write of ${bytes.byteLength} bytes at ${bufferOffset} overruns a buffer of ${buffer.size}`); return; }
                buffer.bytes.set(bytes, bufferOffset);
            },
        },
    };
    return device;
}

const STRIDE = 6;
const bytesOf = view => new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
function sameBytes(gpuBytes, at, view, what) {
    const want = bytesOf(view);
    for (let k = 0; k < want.length; k++) {
        if (gpuBytes[at + k] !== want[k]) throw new Error(`${what}: byte ${k} of ${want.length} at offset ${at} is ${gpuBytes[at + k]}, not ${want[k]}`);
    }
}
/** count vertices of stride 6 whose floats count up from `from`. */
function verts(count, from) { const v = new Float32Array(count * STRIDE); for (let k = 0; k < v.length; k++) v[k] = from + k; return v; }

console.log('DynamicGeometryManager (GM1, NG-46):');

check('two meshes given as views into one buffer upload their own bytes (uint16)', () => {
    const dev = fakeDevice(), m = new DynamicGeometryManager(dev, 1000, 1000, STRIDE);
    const all = verts(7, 1), va = all.subarray(0, 4 * STRIDE), vb = all.subarray(4 * STRIDE);
    const idx = new Uint16Array([0, 1, 2, 0, 2, 3, 0, 1, 2, 2, 1, 0]), ia = idx.subarray(0, 6), ib = idx.subarray(6);
    const a = m.addMesh('a', va, ia), b = m.addMesh('b', vb, ib);
    assertEq(dev.errors.length, 0, `validation errors (${dev.errors.join('; ')})`);
    sameBytes(m.vbo.bytes, a.baseVertex * STRIDE * 4, va, 'mesh a\'s vertices');
    sameBytes(m.vbo.bytes, b.baseVertex * STRIDE * 4, vb, 'mesh b\'s vertices');
    sameBytes(m.ibo.bytes, a.firstIndex * 2, ia, 'mesh a\'s indices');
    sameBytes(m.ibo.bytes, b.firstIndex * 2, ib, 'mesh b\'s indices');
    assertEq(b.vertexCount, 3, 'mesh b\'s vertex count');
    assertEq(b.indexCount, 6, 'mesh b\'s index count');
});

check('two meshes given as views into one buffer upload their own bytes (uint32)', () => {
    const dev = fakeDevice(), m = new DynamicGeometryManager(dev, 70000, 1000, STRIDE);
    assertEq(m.indexFormat, 'uint32', 'the index format above 65,535 vertices');
    const all = verts(9, 100), va = all.subarray(STRIDE, 5 * STRIDE), vb = all.subarray(5 * STRIDE, 8 * STRIDE);
    const idx = new Uint32Array([9, 9, 0, 1, 2, 2, 1, 0, 9]), ia = idx.subarray(2, 5), ib = idx.subarray(5, 8);
    const a = m.addMesh('a', va, ia), b = m.addMesh('b', vb, ib);
    assertEq(dev.errors.length, 0, `validation errors (${dev.errors.join('; ')})`);
    sameBytes(m.vbo.bytes, a.baseVertex * STRIDE * 4, va, 'mesh a\'s vertices');
    sameBytes(m.vbo.bytes, b.baseVertex * STRIDE * 4, vb, 'mesh b\'s vertices');
    sameBytes(m.ibo.bytes, a.firstIndex * 4, ia, 'mesh a\'s indices');
    sameBytes(m.ibo.bytes, b.firstIndex * 4, ib, 'mesh b\'s indices');
});

check('uint16 meshes with an odd index count: every write keeps the 4-byte rule, and the next mesh lands on a multiple of 4', () => {
    const dev = fakeDevice(), m = new DynamicGeometryManager(dev, 1000, 1000, STRIDE);
    const one = m.addMesh('tri', verts(3, 1), new Uint16Array([0, 1, 2]));
    const two = m.addMesh('quad', verts(4, 50), new Uint16Array([0, 1, 2, 0, 2, 3]));
    const three = m.addMesh('dot', verts(1, 90), new Uint16Array([0]));
    const four = m.addMesh('tri2', verts(3, 99), new Uint16Array([2, 1, 0]));
    assertEq(dev.errors.length, 0, `validation errors (${dev.errors.join('; ')})`);
    assertEq(one.indexCount, 3, 'the odd mesh draws its own 3 indices');
    assertEq(three.indexCount, 1, 'a 1-index mesh draws 1');
    for (const [name, o] of [['quad', two], ['dot', three], ['tri2', four]]) assertEq((o.firstIndex * 2) % 4, 0, `${name}'s byte offset mod 4`);
    sameBytes(m.ibo.bytes, one.firstIndex * 2, new Uint16Array([0, 1, 2]), 'the odd mesh\'s indices');
    sameBytes(m.ibo.bytes, two.firstIndex * 2, new Uint16Array([0, 1, 2, 0, 2, 3]), 'the next mesh\'s indices');
    sameBytes(m.ibo.bytes, three.firstIndex * 2, new Uint16Array([0]), 'the 1-index mesh');
    sameBytes(m.ibo.bytes, four.firstIndex * 2, new Uint16Array([2, 1, 0]), 'the last odd mesh');
});

check('an odd mesh given as a view at an odd element offset still uploads its own indices', () => {
    const dev = fakeDevice(), m = new DynamicGeometryManager(dev, 1000, 1000, STRIDE);
    const idx = new Uint16Array([7, 0, 1, 2, 7, 7]), view = idx.subarray(1, 4);    // byte offset 2: not a multiple of 4
    const o = m.addMesh('tri', verts(3, 1), view);
    assertEq(dev.errors.length, 0, `validation errors (${dev.errors.join('; ')})`);
    sameBytes(m.ibo.bytes, o.firstIndex * 2, view, 'its indices');
});

check('removing an odd mesh frees the padded room it took', () => {
    const dev = fakeDevice(), m = new DynamicGeometryManager(dev, 1000, 8, STRIDE);
    m.addMesh('t1', verts(3, 1), new Uint16Array([0, 1, 2]));
    m.addMesh('t2', verts(3, 1), new Uint16Array([0, 1, 2]));
    throwsLike(() => m.addMesh('t3', verts(3, 1), new Uint16Array([0, 1, 2])), Error, /Out of geometry memory/, 'a third odd mesh in 8 slots');
    m.removeMesh('t1');
    const again = m.addMesh('q', verts(4, 1), new Uint16Array([0, 1, 2, 0]));
    assertEq(again.firstIndex, 0, 'the freed room is reused');
    assertEq(dev.errors.length, 0, `validation errors (${dev.errors.join('; ')})`);
});

check('the index format is public and read-only in the typings', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const dts = readFileSync(join(here, '..', 'dist', 'extras', 'geometry', 'DynamicGeometryManager.d.ts'), 'utf8');
    assert(/^\s*readonly indexFormat: GPUIndexFormat;/m.test(dts), 'the .d.ts does not declare `readonly indexFormat: GPUIndexFormat`');
    assert(!/private indexFormat/.test(dts), 'the .d.ts still declares indexFormat private');
    const m = new DynamicGeometryManager(fakeDevice(), 65535, 6, STRIDE);
    assertEq(m.indexFormat, 'uint16', 'the index format at 65,535 vertices');
});

check('an index array of the other width is refused, naming both', () => {
    const m16 = new DynamicGeometryManager(fakeDevice(), 1000, 100, STRIDE), m32 = new DynamicGeometryManager(fakeDevice(), 70000, 100, STRIDE);
    throwsLike(() => m16.addMesh('car-3', verts(3, 1), new Uint32Array([0, 1, 2])), TypeError,
        /^DynamicGeometryManager\.addMesh\('car-3'\): its indices are a Uint32Array, but this manager's index format is uint16 \(maxVertices ≤ 65,535\)\.$/, 'uint16 given a Uint32Array');
    throwsLike(() => m32.addMesh('car-4', verts(3, 1), new Uint16Array([0, 1, 2])), TypeError,
        /^DynamicGeometryManager\.addMesh\('car-4'\): its indices are a Uint16Array, but this manager's index format is uint32 \(maxVertices > 65,535\)\.$/, 'uint32 given a Uint16Array');
    throwsLike(() => m16.getOffset('car-3'), Error, /not found/, 'a refused mesh is not registered');
});

check('a vertex array whose length is not a multiple of the stride is refused', () => {
    const m = new DynamicGeometryManager(fakeDevice(), 1000, 100, STRIDE);
    throwsLike(() => m.addMesh('car-3', new Float32Array(1001), new Uint16Array([0, 1, 2])), RangeError,
        /^DynamicGeometryManager\.addMesh\('car-3'\): its vertices hold 1,001 floats, not a multiple of the stride, 6\.$/, 'a stray float');
});

check('a failed index allocation frees the vertex room it took', () => {
    const dev = fakeDevice(), m = new DynamicGeometryManager(dev, 8, 6, STRIDE);
    throwsLike(() => m.addMesh('too-many-indices', verts(4, 1), new Uint16Array(12)), Error, /Out of geometry memory/, 'indices beyond the room');
    throwsLike(() => m.getOffset('too-many-indices'), Error, /not found/, 'the failed mesh is not registered');
    const full = m.addMesh('fills-every-vertex', verts(8, 1), new Uint16Array([0, 1, 2, 3, 4, 5]));
    assertEq(full.baseVertex, 0, 'every vertex is free again');
    assertEq(dev.errors.length, 0, `validation errors (${dev.errors.join('; ')})`);
});

if (failures) {
    console.log(`\n${failures} DynamicGeometryManager test(s) failed.`);
    process.exit(1);
}
console.log('\nAll DynamicGeometryManager tests passed.');
