# Geometry API Usage

The `null-graph/geometry` module is the math and primitive toolbox. It generates vertex/index data
for common shapes, lets you define custom vertex layouts on the fly, and packs everything into
WebGPU-ready buffers. Because NullGraph has no scene graph, geometry is just raw typed-array data
plus a layout description — no nodes, no hierarchy.

```ts
import {
    Primitives, VertexLayout, StandardLayout, CompleteLayout, PositionOnlyLayout,
    Geometry, GeometryBuilder,
} from 'null-graph/geometry';
```

---

## Vertex layouts

A `VertexLayout` describes the interleaved attributes in a vertex buffer and computes the stride
for you. Three presets cover most cases:

| Preset | Attributes | Stride (floats) |
|---|---|---|
| `PositionOnlyLayout` | Position | 3 |
| `StandardLayout` | Position, Normal, UV | 8 |
| `CompleteLayout` | Position, Normal, UV, Color | 11 |

```ts
// Custom layout
const layout = new VertexLayout([
    VertexAttribute.Position,
    VertexAttribute.Normal,
    VertexAttribute.UV,
]);

layout.strideFloats;                // number of floats per vertex
layout.getWebGPUDescriptor();       // GPUVertexBufferLayout[] for createBatch({ vertexLayouts })
```

## Primitives

`Primitives` is a static factory that returns a `Geometry` for each shape. Every method takes a
layout so the output matches the vertex format your shader expects.

```ts
const cube         = Primitives.createCube(StandardLayout, 2, 2, 2);             // width, height, depth
const plane        = Primitives.createPlane(StandardLayout, 10, 10);             // width, height
const pyramid      = Primitives.createPyramid(StandardLayout, 2, 2, 2);          // width, height, depth
const sphere       = Primitives.createSphere(StandardLayout, 30, 10, 10);        // radius, widthSegments, heightSegments
const torus        = Primitives.createTorus(StandardLayout, 20, 10, 20, 30);     // radius, tubeRadius, radialSegments, tubularSegments
const octahedron   = Primitives.createOctahedron(StandardLayout, 2, 2, 2);       // width, height, depth
const icosahedron  = Primitives.createIcosahedron(StandardLayout, 1);            // radius
const tetrahedron  = Primitives.createTetrahedron(StandardLayout, 1);            // radius
const dodecahedron = Primitives.createDodecahedron(StandardLayout, 1);           // radius
const cylinder     = Primitives.createCylinder(StandardLayout, 5, 5, 10, 16, 1); // radiusTop, radiusBottom, height, radSeg, heightSeg
const cone         = Primitives.createCone(StandardLayout, 5, 10, 16, 1);        // radius, height, radSeg, heightSeg
const capsule      = Primitives.createCapsule(StandardLayout, 5, 10, 8, 16);     // radius, length, capSeg, radSeg
const ring         = Primitives.createRing(StandardLayout, 5, 10, 32);           // innerRadius, outerRadius, thetaSeg
```

Available factories: `createCube`, `createPlane`, `createPyramid`, `createOctahedron`, 
`createIcosahedron`, `createTetrahedron`, `createDodecahedron`, `createSphere`, 
`createTorus`, `createCylinder`, `createCone`, `createCapsule`, `createRing`.

### Which way each shape faces

Every shape is centred on the origin, in its own axes (checked in 1.2.1's sources):

- **`createPlane` stands upright**: a quad in **XY at z = 0**, facing **+Z**, with a back face toward −Z so it shows
  from behind too (as three.js's plane does). It is not a floor. To lay it flat, turn it −90° about X; its `height`
  then runs along Z.
- **`createRing`** lies in XY too, facing ±Z. **`createTorus`** lies flat in **XZ**, around the Y axis.
- **`createCylinder`, `createCone`, `createCapsule` and `createPyramid`** stand along **Y**, the cone's tip and the
  pyramid's apex up.
- `createCube`, `createPyramid` and `createOctahedron` take width, height and depth along X, Y and Z.
- Only the factories that take segment counts have them. The cube, plane, pyramid, octahedron and the three
  polyhedra are a fixed set of faces.

The stock materials' vertex shaders scale each vertex by its instance's scale, then rotate it, then move it
([Materials](./materials.md#things-to-know)). So an instance's scale is in the shape's own axes. A plane laid flat by a
−90° turn about X needs the scale `(width, depth, 1)`, not `(width, 1, depth)`.

## `Geometry`

A `Geometry` holds the CPU-side `vertices` (`Float32Array`) and `indices` (`Uint16Array` or
`Uint32Array`) plus the layout, and uploads them to GPU buffers.

```ts
const geom = Primitives.createCube(StandardLayout, 2, 2, 2);
geom.upload(engine); // creates geom.vertexBuffer and geom.indexBuffer

engine.setBatchGeometry(
    batch,
    geom.vertexBuffer!,
    geom.indexBuffer!,
    geom.indices.length,
);

// Free VRAM when done
geom.destroy();
```

## `GeometryBuilder`

For procedural meshes, `GeometryBuilder` accumulates vertices and indices into growable arrays and
bakes them into flat typed arrays — useful for voxel chunks, marching cubes, extruded paths, or any
mesh you generate at runtime. You add vertices (getting back an index) and stitch them into triangles.

### API

```ts
const builder = new GeometryBuilder(StandardLayout);

// addVertex(data) appends one vertex and returns its index
const i0 = builder.addVertex({ position: [-1, -1, 0], normal: [0, 0, 1], uv: [0, 0] });
const i1 = builder.addVertex({ position: [ 1, -1, 0], normal: [0, 0, 1], uv: [1, 0] });
const i2 = builder.addVertex({ position: [ 1,  1, 0], normal: [0, 0, 1], uv: [1, 1] });
const i3 = builder.addVertex({ position: [-1,  1, 0], normal: [0, 0, 1], uv: [0, 1] });

// addTriangle(a, b, c) references vertices by the indices returned above
builder.addTriangle(i0, i1, i2);
builder.addTriangle(i0, i2, i3);

// build() bakes the accumulated data into typed arrays
const baked = builder.build();
// baked = { v: Float32Array, i: Uint16Array, vertexBuffer, indexBuffer, layout }
// (`v`/`vertexBuffer` and `i`/`indexBuffer` are aliases of the same data)
```

`VertexData` accepted by `addVertex`:

```ts
interface VertexData {
    position: [number, number, number];  // required
    normal?:  [number, number, number];  // defaults to [0, 1, 0] if omitted
    uv?:      [number, number];
    color?:   [number, number, number, number];
}
```

### Uploading a built mesh

`build()` returns **plain typed arrays**, not a `Geometry`. Wrap them in a `Geometry` to reuse its
`upload()`/`destroy()` lifecycle:

```ts
const baked = builder.build();
const geom = new Geometry(baked.layout, baked.v, baked.i);
geom.upload(engine);

engine.setBatchGeometry(batch, geom.vertexBuffer!, geom.indexBuffer!, geom.indices.length);
```

Or create the GPU buffers directly if you don't need the `Geometry` wrapper:

```ts
const vertexBuffer = engine.bufferManager.createVertexBuffer(baked.v);
const indexBuffer  = engine.bufferManager.createIndexBuffer(baked.i);
engine.setBatchGeometry(batch, vertexBuffer, indexBuffer, baked.i.length);
```

### Things to know

- **The builder emits `Position (3) + Normal (3) + UV (2)` — i.e. the `StandardLayout` (8 floats).**
  Always pass `uv` when targeting `StandardLayout`; omitting it writes only 6 floats for that vertex
  and desyncs the whole vertex stride.
- **`color` is accepted by `VertexData` but not written** by `addVertex`, so the builder does not
  currently produce `CompleteLayout` geometry. Use `Primitives`/manual `Float32Array`s for colored
  vertices, or push into `builder.vertices` yourself.
- **Indices are `Uint16Array`**, capping a single builder at 65,536 vertices. Split large meshes into
  multiple builders/batches (or write `Uint32Array` indices manually).
- `builder.vertices` and `builder.indices` are plain `number[]` you can also read or mutate directly
  before calling `build()`.

> For very large, streaming worlds see `DynamicGeometryManager` (below) and `MegabufferBuilder`
> (also exported from this module), which pack many meshes into shared mega-buffers to minimize
> buffer churn and state changes.

---

## `DynamicGeometryManager`

One vertex buffer and one index buffer, made once at their full size. Meshes are added and removed
at runtime in free room, so a streaming world uploads and frees meshes without creating buffers.
Each mesh draws with its own `firstIndex` and `baseVertex`.

```ts
import { DynamicGeometryManager } from 'null-graph/geometry';

const geo = new DynamicGeometryManager(engine.device, 200_000, 600_000, 6);   // vertices, indices, floats per vertex

const car = geo.addMesh('car-3', vertices, indices);    // { indexCount, firstIndex, baseVertex, vertexCount, meshID }
pass.setVertexBuffer(0, geo.vbo);
pass.setIndexBuffer(geo.ibo, geo.indexFormat);
pass.drawIndexed(car.indexCount, 1, car.firstIndex, car.baseVertex);

geo.removeMesh('car-3');                                // its room is free again
```

| Member | |
|---|---|
| `new DynamicGeometryManager(device, maxVertices, maxIndices, vertexStrideFloats = 6)` | Makes both buffers (`VERTEX` or `INDEX`, with `COPY_DST`) |
| `vbo`, `ibo` | The two buffers |
| `indexFormat` | `'uint32'` when `maxVertices > 65,535`, else `'uint16'`. Read-only: bind `ibo` with it |
| `addMesh(name, vertices, indices)` | Uploads a mesh into free room and returns its offsets. Throws if the name is taken or the room runs out |
| `removeMesh(name)` | Frees a mesh's room; an unknown name does nothing |
| `getOffset(name)` | A mesh's offsets; throws for an unknown name |

**Things to know:**
- **Views are fine.** `vertices` and `indices` may be views into larger buffers, at any offset: only
  the view's own elements go up (fixed in 1.3.6, Axion's NG-46; before it, a view uploaded its
  whole underlying buffer).
- **The index width must match `indexFormat`:** a `Uint16Array` for `'uint16'`, a `Uint32Array` for
  `'uint32'`. The other width is refused with a `TypeError`, because its bytes would be read as twice
  or half as many indices.
- **`vertices` holds whole vertices:** its length is a multiple of `vertexStrideFloats`, or a
  `RangeError` says by how much it is not.
- **Odd uint16 index counts work.** `writeBuffer` takes offsets and sizes in multiples of 4 bytes, so
  uint16 room comes in even counts. An odd mesh's spare slot is never drawn, since `indexCount` is
  its own count.
- **A refused or failed `addMesh` keeps no room.** If the indices find no room, the vertices' room is
  freed again before the error is thrown.
- **Room is first-fit**, and freed neighbours merge. Many adds and removes of different sizes can
  still fragment it.

---

## `MeshletBuilder` (v1.0.5)

Partitions each mesh into **meshlets** — small clusters of ≤64 vertices / ≤124 triangles, each
carrying a bounding sphere and a backface normal cone — and packs the result into flat typed arrays
ready to upload as GPU storage buffers. Meshlets are the unit of sub-object culling consumed by the
companion [`VisibilitySystem`](../visibility-design.md). This is a **build-time** module: it never
touches a `GPUDevice`, so it runs in a Web Worker or a Node bake script and costs nothing per frame.
See [`geometry-meshlets-design.md`](../geometry-meshlets-design.md) for the full contract.

`MeshletBuilder` is layered **on top of** `MegabufferBuilder`: meshlet vertex references are global
indices into the shared mega vertex pool, so one vertex allocation backs both the instance tier and
the meshlet tier (design doc §2.1).

```ts
import { MegabufferBuilder, MeshletBuilder } from 'null-graph/geometry';

const mega = new MegabufferBuilder(8);                 // 8 floats/vertex: pos(3) normal(3) uv(2)
const builder = new MeshletBuilder(mega, {
    positionOffsetFloats: 0,
    maxVertices: 64,        // clamp 1..255 (local indices are 8-bit)
    maxTriangles: 124,      // clamp 1..124 (the companion draw expansion)
});

// one LOD:
const rock = builder.addMesh('rock', { vertices: rockVerts, indices: rockIndices });

// or an explicit LOD chain (pre-decimated index arrays you supply):
builder.addMesh('tree', {
    vertices: treeVerts,
    lods: [
        { indices: treeLOD0, error: 0.0  },   // world-space geometric error vs LOD0, in mesh units
        { indices: treeLOD1, error: 0.05 },
        { indices: treeLOD2, error: 0.20 },
    ],
});

const pack = builder.build();
```

`addMesh` returns `{ meshIndex, name }`; `meshIndex` is what an instance stores to reference the
mesh. `build()` returns a `MeshletPack`:

| Field | Type | Upload usage | Contents |
|---|---|---|---|
| `megaVertices` | `Float32Array` | `VERTEX \| STORAGE` | the shared mega vertex pool |
| `meshlets` | `ArrayBuffer` (64 B stride) | `STORAGE` | `boundsCenter`, `coneApex`, `coneAxis`, `{vertexOffset, triangleOffset, vertexCount, triangleCount}` |
| `meshletVertices` | `Uint32Array` | `STORAGE` | flat global vertex indices |
| `meshletTriangles` | `Uint32Array` | `STORAGE` | 3 × 8-bit local indices packed per u32 |
| `meshLODs` | `Float32Array` (16 B stride) | `STORAGE` | `[meshletOffset, meshletCount, error, 0]` per LOD |
| `meshTable` | `Uint32Array` (16 B stride) | `STORAGE` | `[lodOffset, lodCount, 0, 0]` per mesh |
| `report` | `MeshletReport` | — | counts, `vertexReuse` (want < 1.2), `avgVerticesPerMeshlet` (want > 55), `bytes` |

Uploading is the app's job (one `BufferManager.createBuffer` call each), because usage flags differ
per buffer and the builder must not depend on a live device. `build()` also finalizes the shared
`mega`, so `mega.getOffset(name)` stays valid afterward for the meshlet-free instance tier.

Things to know:

- **Deterministic** — the same mesh in produces byte-identical buffers out (property P5), so builds
  are diffable.
- **`meshletTriangles.length` equals the input triangle count exactly** — meshletization partitions
  triangles, never duplicates them.
- Out-of-range indices, non-÷3 index arrays, degenerate LODs, duplicate names, and cap overflows
  (`maxTriangles > 124`, `maxVertices > 255`) all **throw at build time** naming the offending mesh.

