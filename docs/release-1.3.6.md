# null-graph 1.3.6: a reversed depth

**2026-12-07. Status: built and checked, headless and on three GPU hosts (Chrome's full sweep cut short by low
memory); not committed, not tagged, not published.**

1.3.6 makes a reversed depth an option of the engine. It is Axion's NG-9 remainder, the request its C19.2 and
Nekobin's AX-35 wait on, and it brings two of Axion's small requests with it: NG-25's first half and NG-30.
- **The design:** [`reversed-depth-design.md`](./reversed-depth-design.md) (plan item 25).
- **The guide:** [`api/core.md`](./api/core.md#a-reversed-depth-136), and a paragraph in each module's guide.

**The user's decisions** (2026-12-07, "ok yes u can accept recommendation and continue"; the design's §15):
- **Q1, where the convention lives (B):** on the engine and the pass. Every stock module follows its pass, and a
  mismatch is refused.
- **Q2:** opt-in, `init({ reversedDepth: true })`.
- **Q3 (A):** its own release, built next. Whichever of this and Hi-Z's fix was ready first would take 1.3.6: this
  one was, and Hi-Z's fix ships in the release after it.
- **Q4 (A):** Hi-Z refused on a reversed engine for now.
- **Q5 (A):** NG-25's first half and NG-30 in this release. NG-25's second half goes with NG-42, and NG-26 later.

## 1. What is new

### A reversed depth

**Why:** far from the origin, a standard depth loses the order of surfaces close together, because the projection's
depth row cancels in f32. Take AX-35's scene: a board 3.7 km from the origin, seen from 12 m. Square on, a layer
0.5 mm over it lost 24 to 40 % of its pixels to the board at each near plane from 0.05 to 0.5 m, and up to 69 % at
70°, on both GPUs (RZ0, and RZ1a through the library). Reversed, in `depth32float`, no layer of 1 mm or more loses over
0.1 % from 3 to 100 m, and 0.5 mm holds to 30 m (RZ1b, RZ1c).

- **The engine:** `init(canvas, { reversedDepth: true })` makes the depth texture `depth32float`. The engine reports
  `engine.reversedDepth` and `engine.depthFormat`. A main-screen pass clears its depth to 0, the far plane.
- **The camera:** `new Camera(fov, aspect, near, far, { reversedDepth: true })`, with a finite far plane. The camera
  block is unchanged: `proj` carries the convention, and no GPU struct changes.
- **Passes:** a pass of one's own says what its depth holds, with `reversedDepth` and `depthFormat`.
- **Batches:** given no compare or format, a batch takes `'greater'` in a reversed pass, and the pass's depth format.
- **Refusals, each naming the fix:**
  - a standard camera on a reversed engine, and a reversed camera without a finite far plane;
  - a reversed depth cleared to anything but 0;
  - a batch drawn through the engine's camera into a depth pass of the other convention;
  - a pipeline of another format than its pass declared.
- **Every stock module follows its pass:** text (both systems), the sky and the stars, the debug drawings, visibility's
  draws, the terrain, picking, the post chain and its depth readers (SSAO, Outline, Bokeh), and the aerial perspective.
  Light views (cascades, probes) stay standard.
- **For modules of one's own:** `isReversedDepth(pass, engine)` and `nearerCompare(reversed, orEqual?)` in core. In
  post, the composer gives every pass with a depth input `NG_DEPTH_FAR` and `ngViewDistance(d)`, and `DeclareContext`
  gains `reversedDepth`. `chain.sceneAttachments()` carries the convention and format.
- **A standard engine is unchanged:** every pipeline descriptor, pass attachment and clear is 1.3.5's, key for key
  (RD3), and every suite passes unchanged. The core guide's reverse-Z by hand still works: a reversed camera on a
  standard engine is not refused.

### Two of Axion's requests

- **NG-25, its first half:** `ShadowConfig.visibility` is optional in the types, as it was at run time, and the shadows
  guide's §2 says so.
- **NG-30:** `VisibilitySystem.destroy()` takes its draw batches out of their passes and its stages out of the engine.
  Before, it freed the buffers only, and a pass that outlived it drew freed buffers.

### Not yet

- Hi-Z occlusion on a reversed depth: refused, with its message.
- An infinite far plane, a reversed depth by default, and a `depth32float` standard engine (the design's §12).

### Sizes

Measured on the production build of 1.3.4's commit with item 25's changes alone. Against npm's 1.3.5, whose bundles
here are 1.3.4's, byte for byte:

| Entry | 1.3.5, min+gzip | 1.3.6, min+gzip | Change |
|---|---|---|---|
| core (`dist/index.js`) | 11,225 B | 11,911 B | +686 B |
| `null-graph/environment` | 49,945 B | 50,203 B | +258 B |
| `null-graph/post` | 19,813 B | 20,000 B | +187 B |
| `null-graph/picking` | 4,195 B | 4,322 B | +127 B |
| `null-graph/visibility` | 15,101 B | 15,226 B | +125 B |
| `null-graph/text` | 10,421 B | 10,500 B | +79 B |
| `null-graph/debug-ui` | 5,876 B | 5,952 B | +76 B |

- **`null-graph/shadows` and `null-graph/terrain/draw` are 1.3.5's, byte for byte.** The first changes only in its
  types; the second follows its pass through core's defaults.
- **Core's 686 B are the option's:** the camera's projection, the engine's texture and getters, and the passes' and
  batches' defaults and refusals. They sit in code every engine runs (the camera, `init`, the passes and batches), so
  a standard engine carries them too.

## 2. How it was checked

**Headless:** the nineteen suites exit 0 on the development build: 1.3.5's eighteen, and `test:depth`.
- **`test:depth`:** 28 checks over two files. `test:core` runs the first file's 14 too.
  - RD1, RD2: the projection, its inverses and its six planes, against f64, for 100 eyes up to 4 km out.
  - RD3: without the option, the depth texture and every descriptor, clear and default are 1.3.5's, key for key.
  - RD4, RD5: a reversed engine's texture, clears and compares, and every refusal.
  - RD6: each stock module on a reversed engine, its descriptors and WGSL seen through a recording device. Light
    views stay standard. Also Hi-Z's refusal and NG-30.
  - RD7: `ngViewDistance` in f32 against f64. Reversed, it is within 1.4·10⁻⁷ of the distance; standard, no worse
    than the formula it replaces.
- **Item 25 alone:** its changes on 1.3.4's commit, in a temporary worktree, without the districts' or Hi-Z's
  uncommitted work. The eighteen suites there exit 0, `tsc` passes, and its production build gives the sizes above.
- **The agent kit:** 4 of 4.

**On a GPU:** the suite `depth` (`test/depth-gpu/`, in `npm run test:gpu`), 32 checks, passes on Node/Dawn with AMD
(gcn-5) and with NVIDIA (turing), and in Chrome on AMD:
- **RZ1:** AX-35's layers through the option. The standard control loses up to 69.3 % (69.4 % on NVIDIA). Reversed,
  nothing is lost, through the main pass, a pass of one's own and a chain's scene pass alike.
- **RZ2:** the terrain, the grid, world text, the sky and the stars, 3 km out. The reversed picture is the standard's:
  no pixel more than 1/255 apart.
- **RZ3:** SSAO, Outline and Bokeh, and the aerial perspective.
  - At the origin, the reversed picture is the standard's: no pixel more than 2/255 apart.
  - 2.5 km out, the reversed engine still draws the standard picture of the origin: 0.007 % of pixels apart. The
    standard engine there is 0.07 % (AMD) to 0.2 % (NVIDIA) apart.
- **RZ4:** picking over two cubes. The nearer wins on both engines. 2.5 km out, the reversed hit is 9.7·10⁻⁶ of its
  distance off the cube, and the standard's 1.4·10⁻³.
- **RZ5:** shadows. The cascades are the same bit for bit on both engines, and the receivers' picture is the
  standard's.

**Every other GPU suite, on a standard engine** (the same tree):
- **Node/AMD:** all 21 pass.
- **Node/NVIDIA:** 20 pass. `inference` fails two of A29's checks with ONNX Runtime 1.29's graph-capture fault,
  `Cannot set properties of undefined (setting 'Symbol(gpuBufferMetadata)')`
  ([`agents-ort-design.md`](./agents-ort-design.md) §14, decision 5). A29 asks for capture on purpose, and nothing a
  standard engine sends to the GPU changed (RD3).
- **Chrome/AMD:** shadows, sky, visibility, loaders, core, depth and onnx pass. The run was stopped for low system
  memory during `inference`, so Chrome's other suites are still to run.

**Seen failing:** 21 mutants (`npm run test:depth:mutants`): C1–C13 in core, M1–M8 in the modules. Each breaks one
rule, and on both GPUs each is killed, from a green baseline of 60 checks.

**Found, not changed:** `Primitives.createPlane` builds both faces of its quad, and a batch culls none by default.
So in a pass with a depth the two faces fight. It is older than this release.

## 3. For Axion

- **AX-35, Axion's C19.2,** as its `depth-and-motion-design.md` §4.2 plans it, with less written by hand:
  - `init(canvas, { reversedDepth: true })`: the main screen pass is then `depth32float` and clears to 0 by itself.
  - Every camera made with `{ reversedDepth: true }`; its 8,000 m far plane stays.
  - With a chain, the scene pass from `chain.sceneAttachments()`, the chain made with
    `{ gbuffer: { depth: engine.depthFormat } }`. The convention and the format come with the attachments.
  - Its own pipelines leave the compare out or write `'greater'`, and the skies at z = 0 `'greater-equal'`. Their
    format follows the pass.
  - The ground, the text and the stock Outline follow their pass, with nothing to pass them. The casters stay as they
    are: light views keep the standard depth.
- **What it measured here, 2.5 km from the origin:**
  - a pick lands 1.4·10⁻³ of its distance off the surface on a standard engine, and 1.0·10⁻⁵ on a reversed one (RZ4);
  - against the standard picture at the origin, the post chain's picture differs on 0.07 % (AMD) to 0.2 % (NVIDIA)
    of pixels on a standard engine, and on 0.007 % on a reversed one (RZ3).
- **Pin:** 1.3.6, once it is published.
