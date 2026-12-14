# The draw loop: what a batch costs a frame, and what its draw can say (TS-10, TS-11, NG-40, NG-42): design

**Draft 1, 2026-12-13.** Asked by the user on 2026-12-13: "could u pickup some request raise by tessel or
axion-engine". Read as the requests from Tessel and Axion that change one place, the render pass's batch loop:
Tessel's TS-11 and TS-10, and Axion's NG-42 and NG-40. Spikes DL0 to DL2 ran the same day (Results). No library code;
nothing committed.

| | |
|---|---|
| **Parents** | Core: the pass loop (`src/core/RenderPipeline.ts`), `finishBatch` (`src/core/BatchManager.ts`), [`api/core.md`](./api/core.md). [`design-principles.md`](./design-principles.md) §2, §8, §11 and §15 |
| **Asked by** | Tessel's TS-11 (P1) and TS-10 (P2), in its [`null-graph-requests.md`](D:/orion-realms/tessel/docs/null-graph-requests.md) §8 and §6, written up 2026-12-13 and not raised. Axion's NG-42 (P2), in its [`null-graph-requests.md`](D:/orion-realms/axion-engine/docs/null-graph-requests.md) §17, raised 2026-12-06 as this plan's item 24; and NG-40 (P2), §15, written up and not raised. Taken up here at the user's word above |
| **Beside them** | Axion's NG-25, its second half (`drawsOf`: a batch that draws another's instances and arguments), served by §8 with no field of its own. Axion's NG-41 (a mesh refused for index room gives its vertex room back) is already built, inside item 26's NG-46 fix (`src/extras/geometry/DynamicGeometryManager.ts:105-112`, uncommitted) |
| **Spike** | [`test/spikes/drawloop/`](../test/spikes/drawloop/): `dl0-forin.mjs` (V8's walk of a batch's groups); `dl1-loop.js` with `index.html` (the loop's cost a frame, by variant, on Dawn and in Chrome); `dl2-rules.js` with `dl2.html` (the WebGPU rules this leans on, checked on a device) |
| **Phase** | DL0, DL1 and DL2 done. **D1, D2 and D3 built 2026-12-13** (Results), uncommitted. Timed on AC the same day: DL0, DL1, and DLG7, which found the library's loop slower than L0 in Chrome and led to a one-line fix (Results, DLG7). The fix timed on all four hosts 2026-12-14: it holds, and V8 keeps the loop in TurboFan. **The bundle's check read first, built and timed 2026-12-14**: a replayed frame costs 27 to 48 % less in Chrome at 500 and 2,000 batches. The lead behind it was V8's status bits, misnamed (Results, "The bundle's check, read first"). **Committed for 1.3.6 on 2026-12-14**, with items 22's G1, 23, 25 and 26 (Q5) |
| **Status** | **Decided 2026-12-13 by the user: Q1–Q5 as recommended** ("ok yes u can accept recommendations and continue"). Q5 superseded 2026-12-14: one 1.3.6 |

---

## 1. Purpose

Four requests, one loop:

- **TS-11 (P1), what a pass costs for each batch, every frame.** Tessel measured `render` at about 1.1 ms of CPU a
  frame, and 43 KB allocated a frame, for its R3's 500 batches (Chrome 158, the AMD iGPU; its `work/k1/2026-12-13-k14-profiles.txt`).
  Its bar is 4 ms of CPU a frame, and its p95 came within 0.4 ms of it. Three asks:
  1. the custom groups walked without `for…in`;
  2. a pass that records its draws in a `GPURenderBundle` and replays it while its batches are unchanged;
  3. a batch whose instance data is a range of a buffer the application owns, so many batches' records go up in one
     write.
- **TS-10 (P2), a first index.** A batch draws its index buffer from 0. A mesh with several materials, drawn as a batch
  for each, needs a copy of each range's indices in a buffer of its own.
- **NG-40 (P2), an indirect offset.** A batch draws its arguments at offset 0, so each list Axion draws needs an
  arguments buffer of its own, each cleared by a queue write that splits the compute pass.
- **NG-42 (P2), group 0 given by the caller.** `finishBatch` makes group 0 from the camera and the batch's storage
  alone. Axion's skinned models bind four buffers there, so it makes each batch from a plain pipeline, swaps in its own
  and binds group 0 as a custom group, relying on the loop's order.

**The single most important pre-existing fact.** The loop makes every call for every batch every frame (the pipeline,
the batch's group 0, each custom group, both buffers, the draw), and nothing on a batch says it changed. Every field of
`RenderBatch` is public and is written directly:
- Axion writes `customBindGroups`, `pipeline` and `indirectBuffer` by hand (its `RenderCore.ts:635`, `:835-844`).
- Tessel writes `currentInstanceCount`, and moves batches out of the pass and back (`NullGraphViewport.ts:708`,
  `:749-750`).

So anything that replays a pass must check what it replays against the batches as they are, each frame. A dirty flag
the engine's setters raise would miss all of these.

**The second fact (DL1).** The cost is the calls, not the GPU. A call costs the page 0.13 to 0.19 µs in Chrome 158 and
0.8 to 4.4 µs on Dawn in Node: the slope of a frame's time over its calls, at 100, 500 and 2,000 batches, in scenes T,
A and S. In Chrome the two GPUs give the same times to within 3 %. There the page only queues each call; Dawn does its
work in the GPU process, which these numbers do not count. At Tessel's 500 batches, the loop before item 28 costs the
page 0.60 ms a frame in Chrome and 7.6 to 8.7 ms on Dawn.

**The third fact (DL0).** The walk allocates. A batch's `customBindGroups` keys are array indices. Walked with `for…in`
a batch costs 152–168 bytes a frame (Node 24's V8 13.6, measured), and 0 walked by index. At 500 batches that is 76–84
KB a frame, the same order as Tessel's 43 KB in Chrome 158. The likely reason, assumed and not traced, is that V8's
enum cache does not serve index keys.

**Non-goals.**
- `multi-draw-indirect`, and NG-10's draw count: without `indirect-first-instance`, many draws from one arguments buffer
  cannot tell their instances apart. A later item detects both.
- Sorting or merging batches; draw order stays the caller's.
- A bundle in a pass with per-batch viewports: a bundle encoder has no `setViewport` (DL2's B2), and the shadow atlas
  needs one per tile.
- Part of a pass bundled and part drawn directly.
- The stock materials' groups shared between batches. Each `applyToBatch` makes a group per batch
  (`MatcapMaterial.ts:65`, `BasicMaterial.ts:64`, `StandardPBRMaterial.ts:65`). Sharing one per pipeline would let §5
  skip Tessel's group 1 too. Not asked; later.
- Picking's pipelines (Tessel's TS-8, item 27), TS-2 and TS-7.

**Principles in play.** §2: refuse at build time, naming the offender. §8: per-pass state. §15: the frame path
allocates nothing, measured. §11 says dirtiness is declared by the caller, not inferred. §6 infers it on purpose, and
§6.3 says why.

---

## 2. Formal definition

### 2.1 Symbols

- **P**, a render pass; **B** = (b₁ … bₙ), its batches in order at a frame.
- **k**, the device's `limits.maxBindGroups` (4 by default).
- For a batch b:
  - **π(b)**, its pipeline;
  - **γ₀(b)**, its custom group 0 when set, else its own group (`bindGroup`);
  - **γᵢ(b)**, its custom group i for 1 ≤ i < k, or ⊥ when unset;
  - **ν(b)**, its vertex buffer or ⊥; **ι(b)**, its index buffer and format, or ⊥;
  - **δ(b)**, its draw:
    - `drawIndexedIndirect(indirectBuffer, indirectOffset)` when indirect;
    - `drawIndexed(indexCount, instances, firstIndex, baseVertex, firstInstance)` when it has both buffers;
    - `draw(vertexCount, instances, firstVertex, firstInstance)` otherwise;
    - none when it is not indirect and has no instances, or its viewport has no area.
- **Sⱼ**, the state the encoder holds when δ(bⱼ) runs: its pipeline, the group at each index, the buffer at vertex slot
  0, the index buffer and format.
- **L0**, today's loop. For each batch it draws, it sets π, the batch's own group, each custom group from 0 up, ν and ι,
  then δ. So in L0's Sⱼ, a group or buffer bⱼ does not set is whatever an earlier batch left.

### 2.2 The invariants

- **I (the loop).** For every batch the new loop draws, its Sⱼ equals L0's, stale entries included, and its draw has
  the same arguments. With firstIndex, baseVertex, firstVertex, firstInstance and indirectOffset at 0, the calls are
  L0's.
- **R (the replay).** A frame that replays a pass's bundle draws what the loop would draw from the batches as they are
  at that frame. So the bundle is replayed only when Σ(B), every field the loop reads from every batch in order, equals
  the Σ it was recorded from; otherwise it is recorded again from B.
  - A bundle starts with no state of the pass's (DL2, B4), and leaves none after it (B1). A pass encoder also starts
    with none, so L0's first batch and the bundle's see the same.

### 2.3 Properties

| | Property | Checked by |
|---|---|---|
| P1 | The new loop draws L0's pictures to the byte, direct or replayed | DLG1; DL1 shows it for L1–L3 |
| P2 | Calls: never more than L0's. Fewer by one for each call that sets what is set already, and by the batch's own group 0 where a custom group 0 replaces it | DLH1 |
| P3 | The loop and the check allocate nothing a frame | DLH5 |
| P4 | Any one field in Σ, changed on any one batch between frames, is drawn the next frame as the direct loop draws it | DLH2, DLH3, DLG2 |
| P5 | The new draw fields at their defaults make L0's calls | DLH6 |
| P6 | Every refusal of §11, naming its pass or batch | DLH4 |
| P7 | Cost, on Tessel's R3 shape in Chrome 158 on the AMD iGPU: a replayed frame and the check, against L0 | DL1; DLG7 after the build |

---

## 3. Integration facts

Every line below is the checkout's (with the uncommitted work past 1.3.5). Each was read for this design.

| # | Fact | Where | So |
|---|---|---|---|
| F1 | The pass loop walks a batch's custom groups with `for…in` and `parseInt`; the compute stage's does the same | `src/core/RenderPipeline.ts:165-170`, `:65-68` | TS-11's first ask; DL0 |
| F2 | Each drawn batch: `setPipeline`, `setBindGroup(0)`, the custom groups, `setVertexBuffer`, `setIndexBuffer`, a draw; nothing is carried from one batch to the next | `RenderPipeline.ts:138-184` | §5 |
| F3 | The draws: `drawIndexedIndirect(buffer, 0)`, `drawIndexed(indexCount, n, 0, 0, 0)`, `draw(vertexCount, n, 0, 0)` | `RenderPipeline.ts:178`, `:180`, `:182` | §7 |
| F4 | Group 0 is the camera at 0 and the batch's storage at 1 (`storage: false`: the camera alone), from the pipeline's layout | `src/core/BatchManager.ts:397-402` | §8 |
| F5 | Every batch gets a storage buffer of `maxInstances × strideFloats × 4` bytes; an indirect batch also an arguments buffer of 20 bytes, and a source buffer of the same size unless given `sharedSourceBuffer` | `BatchManager.ts:366-391` | §8, Q3 |
| F6 | `strideFloats` and `maxInstances` are required | `src/core/types.ts:113-114` | Q3 |
| F7 | `RenderBatch`'s fields are public; `customBindGroups` is an object keyed by group index | `types.ts:152-184`, `:183` | §1's fact |
| F8 | A custom group 0 replaces the batch's own: the loop sets the own one first, then the custom ones from 0 | `RenderPipeline.ts:146`, `:165-170` | Axion relies on it (NG-42); §5 keeps it |
| F9 | A compute stage takes `indirectBuffer` and `indirectOffset`, checked at creation: a multiple of 4, `INDIRECT` usage, room for the arguments | `BatchManager.ts:90-128` | NG-40's model (§7) |
| F10 | Two stock modules read `batch.customBindGroups[g]` by index | `EnvironmentSystem.ts:509`, `ProbeVolume.ts:350` | Unaffected |
| F11 | Each stock material's `applyToBatch` makes a group for each batch | `MatcapMaterial.ts:65`, `BasicMaterial.ts:64`, `StandardPBRMaterial.ts:65` | §5's skipping cannot share them; a non-goal |
| F12 | Axion: `Object.entries` into `customBindGroups`; a pipeline swapped after creation; group 0 bound as custom group 0 over a region of one buffer; an arguments buffer for each list | Axion's `RenderCore.ts:635`, `:695-699`, `:835-844`, `:862-869`, `:890-895` | §1's fact, §8, §9 |
| F13 | Tessel: a batch for each object and material group, one compiled pipeline for all, its own index buffer for each group; `currentInstanceCount` written directly; batches moved out of the pass and back | Tessel's `NullGraphViewport.ts:676-683`, `:708`, `:749-750` | §1's fact, §9 |
| F14 | Tessel already records one pass of its own (the selection outline) in a render bundle | Tessel's `overlay.ts:544`, `:580` | Bundles serve its frame today |
| F15 | A group made from an `'auto'` layout works with its own pipeline alone | WebGPU §8.1, `GPUBindGroupLayout.[[exclusivePipeline]]`: "If not null, GPUBindGroups created with this GPUBindGroupLayout can only be used with the specified GPUPipelineBase." | Batches share a group only when they share the pipeline (§8) |
| F16 | Bundles: no pass state comes in or survives; no viewport; formats, sample count and read-only depth must match; bind groups survive `setPipeline`; a negative `baseVertex` is taken | DL2, B1–B7, on Dawn (both GPUs) and Chrome 158 | §5, §6 |
| F17 | `instance_index` counts from `firstInstance` | DL1's scene S: its pictures equal T's | §8.3 |

---

## 4. Data model

No GPU struct changes. New fields and options, each defaulting to today's behaviour:

| Where | Field | Default | For |
|---|---|---|---|
| `RenderBatch` | `firstIndex`, `baseVertex` | 0 | TS-10 (§7). Mutable; given with the geometry |
| `RenderBatch` | `firstVertex`, `firstInstance` | 0 | §7, §8.3. Mutable |
| `RenderBatch` | `indirectOffset` | 0 | NG-40 (§7). Mutable |
| `PipelineConfig` | `group0?: GPUBindGroupEntry[] \| GPUBindGroup` | unset: the camera and storage | NG-42 (§8) |
| `PipelineConfig` | `indirectBuffer?: GPUBuffer`, `indirectOffset?: number` | unset: a 20-byte buffer of the batch's own, offset 0 | NG-40 (§7) |
| `PipelineConfig` | `firstInstance?: number`, `firstVertex?: number` | 0 | §7, §8.3 |
| `PipelineConfig` | `strideFloats`, `maxInstances` become optional | required without `group0` | Q3 |
| `setBatchGeometry` | a sixth argument, `{ firstIndex?, baseVertex? }` | 0, 0 | TS-10 |
| `RenderPassConfig` | `bundle?: true \| RenderBundleTargets` | unset: drawn directly | TS-11's second ask (§6) |
| `RenderPassNode` | `bundle` (mutable), `bundleRecords` (a count the loop keeps) | unset, 0 | §6 |
| `RenderBatch` | `label` (D1) | its config's label, else `"<pass> #<n>"` | The refusals of §11 name the batch, and nothing on a batch held its name |
| types | `BatchGeometryRange`, `{ firstIndex?, baseVertex? }` (D1) | | `setBatchGeometry`'s sixth argument |

`RenderBundleTargets` is `{ colorFormats: GPUTextureFormat[]; depthStencilFormat?: GPUTextureFormat; sampleCount?: number }`.

**What a bundled pass keeps.** Its bundle and Σ, in a `WeakMap` of `RenderPipeline`'s keyed by the pass, so nothing new
is public and a pass made by another copy of null-graph works too. Σ is one flat array of (17 + k) × n references and
numbers. It is made again only when n changes, so 500 batches keep about 10,500 slots.
- Built (D2): a record of four fields, in `src/core/renderBundle.ts`, which core's index does not export: the bundle;
  `[bundle]`, kept so a replay allocates no array; Σ; and the targets it was recorded with (§6.2).

---

## 5. The loop (TS-11's first ask, and calls that set what is set)

One loop body serves the direct path and the bundle's recording. Its state at the pass's start is a scratch of
`RenderPipeline`'s, reset, never allocated a frame: the pipeline, k groups, the vertex buffer, the index buffer and its
format.

```
for each batch b of the pass:
    skip it as today (no instances and not indirect; a viewport with no area)
    if π(b) is not the pipeline set:            setPipeline
    g0 = custom group 0 if set, else b's own
    if g0 is not group 0 set:                   setBindGroup(0, g0)
    viewport and scissor as today (direct only)
    for i = 1 … k − 1: g = custom group i;
        if g is set and is not group i set:     setBindGroup(i, g)
    if b has a vertex buffer and it is not the one set:                  setVertexBuffer
    if b has an index buffer and it, or its format, is not the one set:  setIndexBuffer
    the draw, with §7's fields
```

- **The walk** (F1) goes by index from 0 to k − 1, in both loops. Indexing works the same on today's object and on an
  array, so `customBindGroups`' type stays as it is. DL0: 0 bytes a batch, against 152–168; 16 to 18 ns a batch with
  custom groups, against 289 to 329.
- **The skips** keep I.
  - Within a pass, state persists across draws. In DL1's scene A, L2's one `setVertexBuffer` served every batch's
    draw, and the picture was L0's.
  - Groups survive `setPipeline` (DL2, B6). With `'auto'` layouts, two batches share a group object only if they share
    the pipeline (F15), so a skipped group is one the same pipeline already holds.
- **A custom group 0** still replaces the batch's own (F8). Its own is no longer set first: no draw could read it.
  Axion's workaround keeps working, one call cheaper a batch.
- **A group index at or past k** is a WebGPU error today, at `setBindGroup`. The walk would leave it unset, so
  `setRenderPassBindGroup`, `createTextureBindGroup` and `attachMaterial` refuse it when it is given (§11). A direct
  write to `customBindGroups` past k is not seen: one silent case, documented.
  - Built (D1): `setComputePassBindGroup` refuses it too, since a compute stage's walk is by index as well; and an
    index that is negative or not an integer is refused in all four, being one the walk never reaches.
  - k is `device.limits.maxBindGroups`. A stand-in device without `limits` (the headless suites' mocks) is taken
    at WebGPU's floor, 4.

---

## 6. The bundle (TS-11's second ask)

### 6.1 Mechanism

A pass opts in with `bundle`. Each frame, for such a pass:

Built (D2), steps 2 and 3 come first, before the pass begins and before the screen's texture is taken, so a refusal
leaves neither: a recording needs no pass. Each frame also checks the targets against the pass (§6.5).

1. The pass begins as today: its attachments, clears and timestamps.
2. If Σ(B) equals the Σ its bundle was recorded from, `executeBundles([bundle])`.
3. Otherwise it records:
   - a `GPURenderBundleEncoder` with the pass's targets: for a main-screen pass the engine's (its format, its depth
     format, one sample); for another, `bundle`'s; depth read-only as the pass's attachment says (DL2, B5);
   - §5's loop into it, from a reset scratch;
   - `finish()`, labelled with the pass's name, so a WebGPU error names the pass;
   - Σ kept, `bundleRecords` counted, then `executeBundles`.
4. The pass ends.

### 6.2 What Σ reads

For each batch in order: the batch itself; `pipeline`; `bindGroup`; `customBindGroups[0 … k−1]`; `vertexBuffer`;
`indexBuffer`; `indexFormat`; `indexCount`; `vertexCount`; `currentInstanceCount`; `isIndirect`; `indirectBuffer`;
`indirectOffset`; `firstIndex`; `baseVertex`; `firstVertex`; `firstInstance`; `viewport`. Then the pass's `bundle`
value.

Built (D2): the pass's part of Σ is the targets the recording used, compared by value, not the `bundle` object: its
sample count, its depth format, the depth attachment's `depthReadOnly` and `stencilReadOnly` (B5), and each colour
format. A format changed in place records again; targets replaced by equal ones do not.

- It is every field §5's loop reads, and nothing else. DLH2 holds the two lists together: a batch whose getters record
  what the loop reads, against Σ's list. A field added to the loop and not to Σ fails it.
- Built (2026-12-14): Σ is read first, each field compared at a site of its own, up to the first batch that differs;
  from that batch on, every slot is stored. A slot stored out of step with the read differs again at the next frame,
  which records again: DLH3 finds it. Compared through one function for every kind of value, and written as it was
  compared, the check had cost twice as much (Results, "The bundle's check, read first").
- Instance data, a buffer's contents and arguments a cull writes are not in Σ: they live in buffers the bundle reads at
  replay. Axion's draws are all indirect, so its counts change without a recording.
- A buffer freed by `clearBatch` leaves the pass in the same call, so Σ differs before a replay could read it.

### 6.3 Why the engine checks, and the caller declares nothing

- **Declared (§11's rule).** The caller calls `pass.invalidate()` after a change. It is cheaper, but §1's fact shows
  callers writing fields directly. One missed call draws last frame's state forever, silently: §2's worst failure.
- **Checked.** The check costs comparisons, no calls and no allocation. In Chrome 158, through the library (DLG7, the
  check read first), the check and `engine.render`'s frame around it cost 0.025 to 0.04 ms at 500 batches and 0.095
  to 0.155 ms at 2,000. For T and A the direct loop costs 0.275 to 0.525 ms and 1.07 to 2.14 ms there. For S, whose
  batches share everything, it costs 0.11 to 0.115 and 0.28 to 0.29 ms, and the bundled frame 0.075 to 0.08 and
  0.14.
  Recording again costs about one direct frame. So a bundled pass that changes every frame costs a little more than a
  direct one, never much more; `bundleRecords` shows when that happens.
- So §11's rule bends here. The structure checked is the pass's own list, and the check is exact, cheap and measured.

### 6.4 Options

| | Option | For | Against |
|---|---|---|---|
| **A** | **Opt-in per pass (`bundle`); the engine checks Σ each frame and records again when it differs** | **Correct whatever writes the batches; one field to try it; the cost of a change is one recording** | **The check's comparisons each frame; a pass whose batches change every frame gains nothing** |
| B | Opt-in; the caller declares changes (`pass.invalidate()`) | No check | A missed call draws stale state, silently (§6.3) |
| C | Every pass, always | Nothing to opt into | Passes that change every frame (counts from `updateBatchData`, viewports, a post chain's resizes) pay a recording a frame, and viewports are refused |

**Recommended: A** (Q2).

### 6.5 Limits

- **Viewports.** A bundle cannot set one (B2). `createBatch` refuses a batch with a viewport in a bundled pass, and a
  pass with such a batch refuses `bundle`. A viewport set later by hand is refused when the pass next records, naming
  the batch.
  - Built (D2): "a pass with such a batch refuses `bundle`" is served at the pass's next frame, by the same check: it
    records, and the recording refuses the batch, by its label or, unlabelled, by its place in the pass.
  - A refused recording leaves nothing to replay. Σ is stored in the frame that finds it changed, so without that
    the next frame would find Σ unchanged and replay the bundle before the change: the viewport ignored, silently.
    So the next frame records again, and refuses again while the viewport stays.
- **Targets.** A view does not say its format (design-principles §8). So a pass that is not the main screen gives its
  targets; `bundle: true` there is refused. Wrong targets are WebGPU's error at the first frame, naming the pass (B3).
  - Built (D2): checked when the pass is made and at each frame it is drawn bundled, so `bundle` or an attachment
    changed by hand is refused too: `true` off screen, targets on screen, a count of formats that is not the color
    attachments', a depth format missing or without a depth attachment, and one that is not the pass's `depthFormat`.
    It allocates nothing unless it refuses.
- **A bundle's state does not come from the pass, nor outlive it** (B1, B4). Nothing in a pass follows its bundle, and
  the recording sets everything its first draw needs.

---

## 7. A batch's draw (TS-10, NG-40)

- **`firstIndex` and `baseVertex`** come with the geometry, as the sixth argument of `setBatchGeometry`. They are
  checked there: integers; `firstIndex` ≥ 0; (firstIndex + indexCount) × the index size within the index buffer;
  `baseVertex` may be negative (B7). They stay mutable fields, as `indexCount` is.
  - Built (D1): checked only when the range is given. A call without one sets both to 0 and checks nothing, as
    before: Axion gives its indirect batches a count past its index buffer when it makes a smaller one, and the
    count of an indirect batch is never drawn.
  - An indirect batch refuses a range, and `firstInstance` and `firstVertex` in its config: its arguments carry
    their own, so each would be ignored (§2 of the principles, as a compiled pipeline refuses the fields it
    would ignore).
- **`firstInstance` and `firstVertex`**: config options and fields, integers ≥ 0. `firstVertex` is `draw`'s, for a batch
  without buffers. `firstInstance` reaches `@builtin(instance_index)` (F17): a batch with its own storage reads its
  instances from there, and §8.3 uses it to share one.
- **`indirectBuffer` and `indirectOffset`** (NG-40), checked as a compute stage's are (F9): `isIndirect` required, the
  offset a multiple of 4, `INDIRECT` usage, and 20 bytes of room past the offset. F9's other rule, `STORAGE` or
  `COPY_DST`, is not taken: a buffer made `mappedAtCreation` holds fixed arguments with neither. An `indirectOffset`
  without an `indirectBuffer` is refused, as a compute stage's is. Given a buffer, the batch allocates
  no arguments buffer of its own, and `clearBatch` never frees the caller's. `indirectOffset` stays a mutable field.
  - An argument record's own `firstInstance` must be 0 unless the device has `indirect-first-instance`. That is the
    writer's affair, not the loop's.

---

## 8. Group 0 given by its caller (NG-42, TS-11's third ask, NG-25's second half)

### 8.1 The form

`group0` takes either:
- **entries**: made into the batch's group 0 from its pipeline's layout, in place of the camera and storage (Axion's ask);
- **a group**: taken as it is, so batches may share one. It must come from the same pipeline's layout (F15); a group
  from another is WebGPU's error at the first draw.

With either:
- `cameraBuffer` and `storage` are refused: they describe the group the engine no longer makes.
- Item 25's check (a batch projected by the engine's camera into a pass of the other depth convention) takes the
  engine's camera to be in use when the entries bind its buffer. A group, or entries binding another camera, are
  the caller's to match, as a `cameraBuffer` of its own is. Built in D1, so that Axion's casters, given a cascade's
  camera, are not refused on a reversed engine.
- The loop's order (F8) still holds, but nothing needs it.
- Axion's alternative, `group0: false` (none made; the caller binds group 0 as a custom group), is not offered. It
  would keep the batch depending on the loop's order, which is what NG-42 asks to remove.

### 8.2 The batch's storage (Q3)

With `group0`, the batch's instances are its caller's. Recommended:
- no storage buffer is made, nor a source buffer for an indirect batch;
- `strideFloats` and `maxInstances` become optional in the type, required at run time without `group0` and refused with
  it;
- `storageBuffer` is left undefined. Its declared type stays `GPUBuffer`, to break no compile in 1.3.x, and the guide
  says so;
- `updateBatchData` refuses such a batch, naming it. The caller writes its instances and sets `currentInstanceCount`,
  as Tessel already does (`NullGraphViewport.ts:708`).

The alternative keeps today's allocation, a buffer no draw reads: Axion passes `maxInstances: 1` to keep it small.
Tessel keeps a batch for each of 500 objects in each shading it has shown, so up to 1,500 such buffers.

### 8.3 Many batches' records in one buffer (TS-11's third ask)

Tessel asked for `storage: { buffer, offset }`: a batch's records as a range of the caller's buffer. Recommended
instead (Q4): one group 0 over the caller's whole buffer, shared by every batch of a pipeline, and each batch's
`firstInstance` its first record. `instance_index` then counts from it (F17), so the stock shaders' `instances[iid]`
reads the batch's own records unchanged. DL1's scene S draws T's picture this way, to the byte.

Against the asked form:
- the range's offset would have to be a multiple of `minStorageBufferOffsetAlignment` (256), so a 112-byte record takes
  256 bytes;
- each batch would get a group of its own, which §5 then sets for every batch. A shared group is set once for each
  pipeline.

### 8.4 NG-25's second half

Axion asked for `drawsOf: batch`: a caster that draws another batch's instances and arguments. With §7 and §8 a caster
is made from the main batch's buffers:

`createBatch(cascade.pass, { pipeline, isIndirect: true, group0: [camera, main's instances], indirectBuffer: main.indirectBuffer, indirectOffset: main.indirectOffset })`

Nothing is allocated, nothing of the main batch's is freed, and no field is set by hand. So no `drawsOf`.

---

## 9. What each user does with it

- **Tessel (R3, 500 objects, a batch each).** Today it makes about 6 calls a batch, and the walk's garbage.
  - With §5 alone: the pipeline is set once, and nothing is allocated. Groups 0 and 1 are still set for each batch,
    each being its own.
  - With its records in one buffer, which its `RecordStore` already keeps (§8.3), and its meshes in one buffer (§7):
    one call a batch, the draw, besides group 1.
  - With `bundle: true` on its scene pass: one `executeBundles` a frame. Modal G changes only buffer contents, so it
    replays every frame; a frame that adds or removes an object, or changes the shading, records once.
- **Axion.**
  - `group0` entries replace each plain-pipeline twin and the custom group 0 (NG-42).
  - One arguments buffer per group, for its levels and casters (`indirectBuffer` with `indirectOffset`), cleared by one
    write. Its culls then need no `preClearBuffers` and run in one compute pass (NG-40's "with it").
  - `bundle` on its scene and cascade passes: every draw is indirect, so a frame replays unless cells stream in or out.

---

## 10. Tests

Each test is seen failing before its code.

| ID | Checks | How |
|---|---|---|
| DLH1 | I, P2: the state at every draw equals L0's, stale entries included; never more calls | A mock pass encoder that tracks state. Random batch lists that share or do not share pipelines, groups and buffers, with custom group 0 set or not; L0's state at each draw against the new loop's |
| DLH2 | Σ reads what the loop reads | A batch whose getters log each field read; the loop's set against Σ's list |
| DLH3 | P4, headless: each field of Σ, changed on one batch, records again; nothing changed, nothing recorded | `bundleRecords` across frames on a mock device |
| DLH4 | P6: each refusal of §11 | Messages matched |
| DLH5 | P3: the direct loop and the replay allocate nothing a frame | Heap over windows without a collection, as DL0, on a mock device |
| DLH6 | P5: the defaults make L0's calls | The mock's call log against L0's |
| DLH7 | §8: entries and a group become `bindGroup`; no storage; `updateBatchData` refuses | Mock device |
| DLG1 | P1 on a device: scenes T, A and S, direct and bundled | DL1's scenes, through the library; Dawn on both GPUs, Chrome |
| DLG2 | P4 on a device: a bundled pass through a sequence of changes, one field a frame | Each frame's picture against the direct loop's |
| DLG3 | NG-40: many batches' arguments in one buffer at offsets | Against a buffer each |
| DLG4 | TS-10 and §7: `firstIndex`, `baseVertex` (negative too), `firstVertex`, `firstInstance` | Pictures against copies of the ranges |
| DLG5 | §8.3: one group 0 and `firstInstance` | DL1's scene S, through the library |
| DLG6 | §6.5: an offscreen bundled pass with its targets; wrong targets are refused, naming the pass | Error scope |
| DLG7 | P7: the cost, through the library | DL1 again, Chrome 158 on both GPUs, on AC: `dl1-loop.js` with `library=1` on item 28's build (L0 by hand, N the library's loop, B its bundle) |

Mutants (each must be caught): a field dropped from Σ's read, or from its stores; Σ read and not stored, or stored at
the wrong batch's slots; the index format dropped from §5's check; the scratch not reset at a pass's start; the walk
stopping at k − 1; `indirectOffset` not passed; a custom group 0 no longer replacing the batch's own.

---

## 11. Errors

New refusals (DLH4 checks each):
- `RenderPassNode "shadow": a bundle needs this pass's targets; give bundle: { colorFormats, depthStencilFormat, sampleCount }.`
- `RenderPassNode "scene": a main-screen pass's targets are the engine's; give bundle: true.`
- `batch "tile 3": a viewport cannot be recorded in a bundle; pass "atlas" has bundle set.`
- `RenderPassNode "atlas": batch "tile 3" has a viewport, which a bundle cannot set; draw this pass without bundle.`
  (At the next recording, when a viewport was set by hand.)
- (D2) `RenderPassNode "gbuffer": bundle.colorFormats gives 1 format for 2 color attachments.` (Either way round.)
- (D2) `RenderPassNode "shadow": bundle.colorFormats is required: a format for each color attachment, [] for none.`
- (D2) `RenderPassNode "x": this pass has a depthStencilAttachment; give bundle.depthStencilFormat.`, `… bundle.depthStencilFormat
  describes a depthStencilAttachment; this pass has none.`, `… this pass's depth is depth32float, not depth24plus.`
- `batch "rocks": cameraBuffer describes the group 0 the engine makes; this batch's group0 is given.` (And `storage`.)
- `batch "rocks": strideFloats sizes the instance storage the engine makes; this batch's group0 is given.` (And
  `maxInstances`.)
- `batch "rocks": strideFloats and maxInstances size its instance storage; give both, or group0.`
- `batch "rocks": its group0 is given, so its instances are its caller's; write them there and set currentInstanceCount.`
  (`updateBatchData`.)
- `batch "rocks": indirectOffset 6 must be a non-negative multiple of 4.` And, after F9's model:
  - `batch "rocks": indirectBuffer lacks GPUBufferUsage.INDIRECT, so the draw cannot read its arguments.`
  - `batch "rocks": indirectBuffer is 32 bytes; five u32 at offset 16 need 36.`
  - `batch "rocks": indirectBuffer and indirectOffset are an indirect batch's; give isIndirect: true.`
  - `batch "rocks": indirectOffset addresses a given indirectBuffer; this batch has none.`
- `batch "rocks": firstInstance -1 must be a non-negative integer.` (And `firstVertex`.)
- `batch "rocks": firstInstance is a direct draw's; an indirect batch's comes from its arguments.` (And `firstVertex`.)
- `setBatchGeometry("rocks"): indices 1,200 to 1,236 run past the index buffer's 1,224 (uint32).`
- `setBatchGeometry("rocks"): firstIndex -3 must be a non-negative integer.`, `… baseVertex 0.5 must be an integer.`
- `setBatchGeometry("cull"): firstIndex and baseVertex are a direct draw's; an indirect batch's come from its arguments.`
- `setRenderPassBindGroup("rocks"): group 4 is past this device's maxBindGroups, 4.` (And `createTextureBindGroup`,
  `attachMaterial`, `setComputePassBindGroup`.) `… group -1 must be an integer from 0 to 3.`

---

## 12. Touchpoints and build order

All in core: `RenderPipeline.ts` (the loop, the bundle), `BatchManager.ts` (`group0`, the indirect buffer, the
checks), `types.ts` (the fields), `RenderPass.ts` (`bundle`), `NullGraph.ts` (the setters' passthrough),
`api/core.md` and the agent guide. These files also hold item 25's uncommitted hunks: each thread is committed alone,
as before.

**Without it** (the zero-change fallback):
- Tessel keeps about 1.1 ms of CPU a frame for 500 batches, and the walk's garbage. It keeps its own id pass,
  `BatchUploads`, and a copy of each material group's indices.
- Axion keeps its plain-pipeline twins, a custom group 0 relying on the loop's order, an arguments buffer for each list,
  and a queue write and compute pass for each cull.

| Phase | Builds | Exit |
|---|---|---|
| D1 | §5 (the walk, the skips); §7 (TS-10, NG-40); §8 (NG-42, TS-11's third ask); `api/core.md` | DLH1, DLH4–DLH7; DLG1 direct, DLG3–DLG5; the mutants of §5 and §7; the core suites |
| D2 | §6 (bundles) | DLH2, DLH3; DLG1 bundled, DLG2, DLG6; Σ's mutants; DLG7 |
| D3 | The guides, the agent guide, release notes | The docs' suites |

**Size.** Core has no size line. Its growth will be reported, as item 25's 686 B was.

**Release (Q5).** 1.3.6 to 1.3.8 are taken (items 25, 23 with NG-46, NG-47 with NG-48), all built and uncommitted.
Recommended: D1 and D2 together, in the release after 1.3.8.

---

## 13. Where this refines the asks

| Ask | Here | Why |
|---|---|---|
| TS-11 (1): `customBindGroups` an array, or a list kept as it changes | Walked by index; the type unchanged | Indexing serves both shapes; no type break |
| TS-11 (2): a pass replayed while its batches are unchanged | As asked, with the engine's check (§6.3) | Batches are written directly |
| TS-11 (3): `storage: { buffer, offset }` | A shared `group0` and `firstInstance` (§8.3) | No 256-byte alignment; one group a pipeline |
| TS-10: `firstIndex` on `PipelineConfig` and `RenderBatch` | On `setBatchGeometry` and `RenderBatch` | Geometry is given there, not in the config |
| NG-40: `RenderBatch.indirectOffset` | Also `indirectBuffer` and `indirectOffset` in the config | The batch then allocates no arguments buffer |
| NG-42: entries, or `group0: false` | Entries, or a group; no `false` | A group can be shared; `false` keeps the order dependence |
| NG-25 (second half): `drawsOf` | Served by `group0` and the indirect buffer (§8.4) | No new concept |
| (D1) the range's check | Only when a range is given (§7) | A count past the buffer is harmless on an indirect batch, and Axion gives one |
| (D1) a group index | Refused in the compute setter too, and when negative or not an integer (§5) | The compute walk is by index as well |
| (D1) a batch's name | `RenderBatch.label` (§4) | The refusals name the batch |
| (D1) item 25's camera check with `group0` | The engine's camera when the entries bind its buffer (§8.1) | Casters given a cascade's camera |
| (D2) Σ's pass part | The targets by value, the attachment's read-only flags included (§6.2) | A format changed in place must record; equal targets need not |
| (D2) the order | The check and any recording before the pass begins (§6.1) | A refusal leaves no pass open and no screen taken |
| (D2) a refused recording | Clears the bundle (§6.5) | Otherwise the frame after replays the bundle before the change |

---

## 14. Open questions

1. **Q1, scope.** One item (28), holding TS-11's three asks, TS-10, NG-40 and NG-42 (item 24 folded in). NG-25's
   second half is served without a field. Out: NG-10's draw count, `multi-draw-indirect`, and the materials' shared
   groups. *Recommended.* **Decided 2026-12-13: as recommended.**
2. **Q2, the bundle.** Option A: opt-in per pass, the engine checking Σ each frame. *Recommended.* **Decided 2026-12-13: as recommended.**
3. **Q3, `group0`'s form and storage.** Entries or a group; no `group0: false`. With it, no instance storage:
   - `strideFloats` and `maxInstances` optional in the type, and refused with `group0`;
   - `storageBuffer` left undefined;
   - `updateBatchData` refusing the batch.

   *Recommended.* **Decided 2026-12-13: as recommended.**
4. **Q4, TS-11's third ask.** A shared `group0` with `firstInstance`, rather than `storage: { buffer, offset }`.
   *Recommended.* **Decided 2026-12-13: as recommended.**
5. **Q5, the release.** D1 and D2 together, after 1.3.8. *Recommended.* **Decided 2026-12-13: as recommended.**
   **Superseded 2026-12-14 by the user:** D1 and D2 in one 1.3.6 with every other item built, 1.3.6 to 1.3.8 among
   them: "prepare for v1.3.6 release so tessel and others could consume".

---

## Results

### DL0: V8's walk of a batch's groups (2026-12-13)

`node --expose-gc --min-semi-space-size=256 --max-semi-space-size=256 test/spikes/drawloop/dl0-forin.mjs`, Node
v24.12.0 (V8 13.6.233.17). 500 batches a frame, 1,000 frames a window, the median of 5 rounds. Bytes are counted only
over windows without a collection. The bytes do not depend on the machine's power. The times are from a run on AC
(2026-12-13, 21:06); the first ones, taken on battery, were discarded.

| Groups on the batch | Walk | Bytes a batch, a frame | ns a batch |
|---|---|---|---|
| none | `for…in` | 0 | 14.7 |
| none | by index | 0 | 13.3 |
| one (a material at 1) | `for…in` | 168 | 288.7 |
| one | by index | 0 | 15.8 |
| three (Axion's 0, 1, 2) | `for…in` | 152 | 329.3 |
| three | by index | 0 | 17.5 |

- **Read:** every batch with a custom group allocates about 160 bytes a frame and takes about 300 ns, walked as today:
  about 80 KB and 0.15 ms a frame at Tessel's 500. By index, nothing and 16 to 18 ns.
- A batch without custom groups allocates nothing either way (measured; why is assumed, as §1 says).

### DL1: the loop's cost a frame, by variant (2026-12-13)

**Pictures** (smoke runs, 50 batches): every variant (L1, L2, L3, L3x) drew L0's picture to the byte in scenes T and A,
and scene S drew T's (36 % of the target covered).
- Dawn on the AMD iGPU: 21 of 21 checks.
- Chrome 158 on the AMD iGPU (`drive-page`): every check, and no WebGPU error.

**Calls a frame, 50 batches** (exact, from the variants' counts):

| Scene | L0 and L1 | L2 | L3 |
|---|---|---|---|
| T | 300 | 251 | 1 |
| A | 350 | 104 | 1 |
| S | (300, L1) | 55 | 1 |

**Timed** on AC, the machine quiet, 2026-12-13, 21:06 to 21:19: 300 frames after 60, at 100, 500 and 2,000 batches,
on all four hosts. A monitor of every process's use of the GPU and the CPU, every 8 s, saw nothing else draw and no
other process above 7.5 % of the CPU. Every picture equalled its reference: 63 of 63 checks on each host. A frame's
time is the page's CPU time from the command encoder to the submit; the GPU's own time is not in it.

Medians, ms a frame, AMD iGPU / GTX 1650. The check is the spike's own (13 fields a batch), timed alone, in µs a frame.

Chrome 158:

| Scene | Batches | L0 | L1 | L2 | L3 | L3x | The check |
|---|---|---|---|---|---|---|---|
| T | 500 | 0.600 / 0.595 | 0.520 / 0.510 | 0.450 / 0.470 | 0.070 / 0.070 | 0.050 / 0.055 | 13.0 / 14.0 |
| T | 2,000 | 2.59 / 2.57 | 2.34 / 2.23 | 2.10 / 2.06 | 0.130 / 0.135 | 0.060 / 0.060 | 55.4 / 55.4 |
| A | 500 | 0.720 / 0.740 | 0.630 / 0.640 | 0.235 / 0.270 | 0.085 / 0.090 | 0.060 / 0.070 | 25.6 / 13.9 |
| A | 2,000 | 3.02 / 2.94 | 2.64 / 2.57 | 1.06 / 1.04 | 0.180 / 0.185 | 0.085 / 0.085 | 61.6 / 56.5 |
| S | 500 | — | 0.425 / 0.435 | 0.110 / 0.120 | 0.060 / 0.055 | 0.045 / 0.045 | 13.1 / 14.0 |
| S | 2,000 | — | 1.58 / 1.57 | 0.295 / 0.280 | 0.095 / 0.100 | 0.040 / 0.045 | 58.0 / 56.5 |

Node with Dawn:

| Scene | Batches | L0 | L1 | L2 | L3 | L3x | The check |
|---|---|---|---|---|---|---|---|
| T | 500 | 7.59 / 8.65 | 7.25 / 8.03 | 6.37 / 7.43 | 1.06 / 0.986 | 1.01 / 0.931 | 13.6 / 15.1 |
| T | 2,000 | 33.2 / 29.5 | 32.4 / 28.3 | 29.6 / 25.0 | 4.79 / 3.29 | 4.58 / 3.09 | 57.2 / 73.9 |
| A | 500 | 17.5 / 17.1 | 15.2 / 16.9 | 10.0 / 10.4 | 6.80 / 7.32 | 6.37 / 7.27 | 14.2 / 12.1 |
| A | 2,000 | 60.7 / 63.7 | 59.5 / 62.5 | 37.9 / 40.7 | 27.6 / 29.6 | 26.2 / 29.2 | 74.5 / 33.6 |
| S | 500 | — | 6.22 / 6.16 | 1.11 / 1.09 | 0.362 / 0.334 | 0.328 / 0.315 | 12.7 / 11.8 |
| S | 2,000 | — | 24.7 / 11.5 | 3.79 / 3.53 | 0.760 / 0.582 | 0.688 / 0.513 | 57.9 / 57.3 |

- **Read:**
  - A call costs the page 0.13 to 0.19 µs in Chrome, and 0.8 to 4.4 µs on Dawn (L1's slope over the three sizes).
  - The walk by index (L1) saves 0.08 to 0.38 ms a frame in Chrome.
  - The skips (L2) gain most where batches share things: in Chrome at 500, A falls from 0.63 ms to 0.24, and S from
    0.43 to 0.11. T shares only its pipeline, and falls 8 to 13 %.
  - The bundle (L3) gains most of all: in Chrome, T at 500 costs 0.070 ms against L0's 0.600, about 9 times less, and
    at 2,000 20 times less. The check is 13 to 26 µs of it at 500.
  - On Dawn a replayed indirect draw still costs the page 13 to 15 µs: A's L3x is 6.4 to 7.3 ms at 500, against T's
    0.93 to 1.0. Why was not traced.
  - S's L1 at 2,000 on Dawn with the GTX 1650 (11.5 ms, against 24.7 on the AMD iGPU) is not explained. Its p95 is
    23.6 ms.
- Every row, the 100-batch ones and the p95s included, is in the appendix at the end of DLG7's results.

### D1: built (2026-12-13)

§5, §7 and §8 in `RenderPipeline.ts`, `BatchManager.ts`, `types.ts` and `NullGraph.ts`; the core guide's 1.3.6
section. Uncommitted. Each test below was seen failing before its code: 15 of the 16 headless checks failed against the
build before D1, and DLH5 measured 157.89 bytes a batch, a frame. DLH8, written after, is seen failing under
mutants D2 and D4. DLG7 later found the loop's compiled code thrown away by V8 in Chrome, and one line of it changed
(DLG7, below).

| | Run | Result |
|---|---|---|
| DLH1, DLH4, DLH6–DLH8 | `node test/draw-loop.test.mjs` | 17 of 17. DLH1: 300 random scenes, 3 frames, 2 passes; 20,669 draws compared with L0's, stale state included; 37,267 calls fewer than L0, none redundant, none overwritten (L0 made 31,633 redundant and 6,109 overwritten on the same batches) |
| DLH5 | `node test/draw-loop-alloc.test.mjs` | −0.10 bytes a batch, a frame (566 bytes a frame at 100 batches, 365 at 2,100: what a frame costs whatever it draws). Before D1: 157.89 |
| DLG1, DLG3–DLG5 | `test/drawloop-gpu/run.js` | 19 of 19 on Dawn with the AMD iGPU and with the GTX 1650, and in Chrome 158 with the AMD iGPU (`drive`, clean). 64 objects; each comparison to the byte, each with a control that differs (28,749 to 91,476 bytes) |
| Mutants | `test/draw-loop-mutants.mjs` | 15 of 15 killed on both GPUs, baselines green (36 checks): L1–L6 the loop, D1–D6 the draw, G1–G3 group 0 |
| The other suites | `test:core`, `test:depth`, `post`, `geometry`, `visibility`, `shadows`, `picking`, `text`, `environment`, `profiler`, `agents`, `loaders`, `film`, `agent-kit`, `physics`, `inference`, `cameras` | All pass. `test:terrain` and `test:city` fail one size line each (EH10, terrain's generation 10,338 B; FH10, the city 36,678 B): CPU-only bundles with no core code, item 26's overages already reported |
| Size | esbuild, minified, gzip 9 | Core 11,898 → 13,060 B min+gzip (+1,162 B; +4,183 B minified). Core has no size line |

The pictures (DLG1's T, A and S, saved with `NG_GPU_ARTIFACTS`) were looked at: 64 tinted cubes of five sizes; A's
with the faces its arguments name.

### D2: built (2026-12-13)

§6 in `RenderPipeline.ts`, `RenderPass.ts`, `BatchManager.ts` (the viewport refusal) and a new internal file,
`renderBundle.ts` (Σ, the targets, their check); the core guide's "A pass drawn from a bundle". Uncommitted. Seen
failing before the code: DLH2, both DLH3 checks and DLH4's bundle check (no bundle recorded, nothing refused), and
DLH5's replay ("recorded  and  times": no `bundleRecords`).

| | Run | Result |
|---|---|---|
| DLH2 | `node test/draw-loop.test.mjs` | Σ reads all 17 fields the loop reads, over an indexed, an indirect and a plain batch |
| DLH3 | the same | Each of 19 batch fields, 3 list changes and 5 target changes records once, and the recording draws L0's state and arguments, with no call redundant or overwritten; nothing changed, nothing recorded; targets replaced by equal ones and `customBindGroups` replaced by an equal object record nothing. The main screen's targets are the engine's |
| DLH4 | the same | The refusals of §6.5 and §11, verbatim; a refused frame begins no pass; the frame after a refusal refuses again |
| DLH5 | `node test/draw-loop-alloc.test.mjs` | The replay: 0.00 bytes a batch, a frame (333 bytes a frame at 100 batches and at 2,100), recorded once. The direct loop: −0.10 |
| DLG1 bundled, DLG2, DLG6 | `test/drawloop-gpu/run.js` | 50 of 50 on Dawn with the AMD iGPU and with the GTX 1650, and in Chrome 158 with the AMD iGPU (`drive`, clean). DLG2: 19 changes, one field each, every one seen in the picture (249 to 1,452 bytes differ from the frame before), every frame the direct loop's to the byte, one recording each. DLG6: rgba16float and depth32float targets draw the direct picture; wrong ones raise "Attachment state of [RenderPipeline "drawloop offscreen S"] is not compatible with [RenderBundleEncoder "drawloop offscreen"]" |
| Mutants | `test/draw-loop-mutants.mjs` | 25 of 25 killed on the AMD iGPU and on the GTX 1650, baselines green (73 checks): D1's 15 and B1–B10, Σ's. With the check read first (2026-12-14), 28 of 28 |
| Size | esbuild, minified, gzip 9 | Core 11,898 → 14,059 B min+gzip with D1 and D2 (+2,161 B; D2's share 999 B). With the check read first (2026-12-14), 14,249 B |

DLG7, the timing through the library (§10), is built into DL1's spike (`library=1`). Its results follow.

### DLG7: the cost through the library, and what V8 made of the loop (2026-12-13; on the fix, 2026-12-14)

`dl1-loop.js` with `library=1`, on item 28's build. L0 is the loop before item 28, by hand; N is `engine.render`; B is
`engine.render` with the pass bundled, its check included; L3x is the spike's replay, with no check. On AC, the machine
quiet, 21:19 to 21:29. On each of the four hosts, 63 of 63 checks, and each scene's bundle recorded once.

**It found a fault.** In Chrome, on Tessel's scene T, N cost more than L0, on both GPUs: 0.675 ms against 0.570 at 500
batches, and 2.84 against 2.63 at 2,000 (AMD; NVIDIA 0.715 against 0.580, and 2.81 against 2.60). DL1's L2 makes the
same calls, and cost less than L0 (0.450 at 500). On Dawn, N cost no more than DL1's L2 (27.2 ms against 29.6, T at
2,000, AMD).

**Why** (the spike's `variants` and `v8` options, its README):
1. NX, the library's loop in the spike's frame, cost what N cost: 0.595 and 0.590 ms, T at 500, against L2's 0.420 in
   the same run. The cost was in the loop, not in `engine.render`'s frame.
2. LX, the loop copied word for word into the spike, cost what NX cost. LP, L2's loop without its count of calls, cost
   what L2 cost.
3. V8's status after each variant (`%GetOptimizationStatus`, with Chrome given `--js-flags=--allow-natives-syntax`):
   L2 and LP read TurboFan every time. LX and NX never did: Sparkplug, Maglev, or marked for Maglev. V8 kept
   discarding their compiled code (point 5), so their frames ran in Sparkplug or in Maglev code soon thrown away, and
   each WebGPU call cost more. Corrected 2026-12-14: the spike named Chrome's status bits by V8 13.6's numbering, one
   bit off in V8 15.8, so it read "Maglev" for TurboFan and "marked for deoptimization" for Sparkplug (Results, "The
   bundle's check, read first").
4. Copies of LX changed one thing each. Still slow: without the viewport's lines (LXa), with LP's draw arguments (LXb),
   with no guard on `customBindGroups` (LXd), and with what is set starting as null (LXe). Fast and compiled: every
   copy that changed how the held groups are kept, as an array of the call's own (LXc, LXh), as the shared array reset
   with `fill(null)` (LXf, LXg), or reset by a loop of stores (LXi).
5. So the trigger is the array of held groups, kept between calls and reset at each with `fill(undefined)`. Traced
   2026-12-14 with V8's own trace, T, A and S at 500 batches in Chrome: V8 compiled LX with Maglev 271 times, and threw
   the code away 270 times, each at the same check, "wrong map", at the read of `groups[0]`. LXg, the fix, was
   compiled four times, and stayed in TurboFan. Node's V8 (13.6) did not reproduce it in a copy in plain JavaScript,
   so no headless test guards it. The spike re-checks it: `library=1&variants=LP,N,NX&v8=1`.

**The fix:** `fill(null)`, in `RenderPipeline.ts` (`boundGroups`). It allocates nothing, and core stays 14,059 B
min+gzip (4 B less minified). DLH1 to DLH8 pass, 23 of 23. After it, in Chrome on the AMD iGPU, N and NX stay compiled,
in TurboFan (read as Maglev then: point 3), and N costs about what LP does. Medians, ms a frame, from one run with the
status option on (it only lets the page ask V8):

| Scene | Batches | L0 | LP | N | B |
|---|---|---|---|---|---|
| T | 500 | 0.635 | 0.390 | 0.370 | 0.125 |
| T | 2,000 | 2.73 | 1.89 | 2.21 | 0.350 |
| A | 500 | 0.770 | 0.290 | 0.290 | 0.145 |
| A | 2,000 | 3.12 | 1.00 | 1.09 | 0.390 |
| S | 500 | — | 0.100 | 0.115 | 0.110 |
| S | 2,000 | — | 0.220 | 0.285 | 0.265 |

**P7**, Tessel's R3 shape (T at 500) in Chrome 158 on the AMD iGPU: a replayed frame, its check included, costs the
page 0.095 ms with the check read first, against L0's 0.57 to 0.64: 6 to 7 times less (0.125 to 0.135 ms before it,
4 to 5 times). The direct loop, fixed, costs 0.37 to 0.555 ms, by what it drew before (the four hosts, below).

**The check**, as B − L3x: what the check and `engine.render`'s frame add to a replay. The fix does not touch it: B runs
the loop only to record. Ms a frame, Chrome 158, AMD iGPU / GTX 1650:

| Scene | 500 batches | 2,000 batches |
|---|---|---|
| T | 0.075 / 0.065 | 0.25 / 0.265 |
| A | 0.065 / 0.065 | 0.435 / 0.38 |
| S | 0.055 / 0.05 | 0.225 / 0.225 |

- 0.10 to 0.22 µs a batch: 3 to 7 times what the spike's own check costs (DL1: 13 to 26 µs at 500, 55 to 62 at
  2,000). Σ holds 21 slots a batch where the spike's holds 13, and writes as it compares. Its cause, and a check of
  half the cost: "The bundle's check, read first", below.
- Where batches share everything (S), the fixed direct loop costs about what the check does (0.115 against 0.110 ms at
  500, 0.285 against 0.265 at 2,000): a bundle gains little there. Where each batch has its own buffers and groups
  (T), it gains 3 times at 500 and 6 times at 2,000. With the check read first, the bundled frame costs 1.4 to 2 times
  less than the direct one on S, and 5 to 11 times less on T (below).
- On Dawn the check is within the frames' noise for A, and 0.45 to 0.48 ms for T at 2,000.

**Before the fix, on all four hosts** (medians, ms a frame, AMD iGPU / GTX 1650). B and L3x stand; N in Chrome is the
fault above.

Chrome 158:

| Scene | Batches | L0 | N | B | L3x |
|---|---|---|---|---|---|
| T | 500 | 0.570 / 0.580 | 0.675 / 0.715 | 0.125 / 0.120 | 0.050 / 0.055 |
| T | 2,000 | 2.63 / 2.60 | 2.84 / 2.81 | 0.320 / 0.335 | 0.070 / 0.070 |
| A | 500 | 0.740 / 0.745 | 0.415 / 0.405 | 0.130 / 0.135 | 0.065 / 0.070 |
| A | 2,000 | 3.33 / 3.13 | 1.63 / 1.60 | 0.515 / 0.465 | 0.080 / 0.085 |
| S | 500 | — | 0.235 / 0.225 | 0.105 / 0.100 | 0.050 / 0.050 |
| S | 2,000 | — | 0.715 / 0.710 | 0.270 / 0.265 | 0.045 / 0.040 |

Node with Dawn:

| Scene | Batches | L0 | N | B | L3x |
|---|---|---|---|---|---|
| T | 500 | 7.24 / 7.07 | 6.01 / 5.99 | 1.08 / 0.973 | 0.998 / 0.854 |
| T | 2,000 | 31.8 / 30.0 | 27.2 / 25.7 | 4.12 / 3.35 | 3.64 / 2.90 |
| A | 500 | 14.2 / 15.5 | 8.68 / 9.89 | 6.37 / 7.30 | 6.28 / 7.18 |
| A | 2,000 | 59.7 / 62.6 | 37.1 / 40.3 | 26.0 / 30.4 | 25.4 / 28.8 |
| S | 500 | — | 1.08 / 1.10 | 0.416 / 0.402 | 0.330 / 0.330 |
| S | 2,000 | — | 3.65 / 1.70 | 0.977 / 0.403 | 0.674 / 0.247 |

**The fix on all four hosts (2026-12-14).** DLG7 again on item 28's build with `fill(null)`, on AC, 09:12 to 09:34,
and the status run below at 09:39. 63 of 63 checks on each host, and each scene's bundle recorded once. Chrome was
still 158.0.8127.108.
- **Two runs were taken again.** Their first logs were set aside:
  - Dawn on the AMD iGPU: free RAM fell by 1.2 GB to 2.0 GB, as when a WSL VM booted at other times that morning.
    Every variant ran 2 to 6 % slower at 2,000 batches, and L0's p95 on T reached 70 ms.
  - Chrome on the AMD iGPU: Windows' idle sleep stopped it for six minutes, and it came back on the GTX 1650.
- **The runs kept were clean.** No other process drew, and none but the run's own took above 2 % of the CPU.
- **L0 is the control:** the same code both days, it came within 8 % of the day before.
- The run of 2026-12-13 was stopped by Claude Code, which stops a background command when free RAM runs low (2.44 GB
  then). These ran in the foreground.

Medians, ms a frame, AMD iGPU / GTX 1650.

Chrome 158:

| Scene | Batches | L0 | N | B | L3x |
|---|---|---|---|---|---|
| T | 500 | 0.590 / 0.600 | 0.555 / 0.515 | 0.135 / 0.130 | 0.060 / 0.065 |
| T | 2,000 | 2.82 / 2.67 | 2.26 / 2.17 | 0.330 / 0.335 | 0.070 / 0.075 |
| A | 500 | 0.765 / 0.755 | 0.280 / 0.300 | 0.150 / 0.155 | 0.070 / 0.075 |
| A | 2,000 | 3.19 / 3.13 | 1.13 / 1.09 | 0.405 / 0.400 | 0.090 / 0.085 |
| S | 500 | — | 0.115 / 0.115 | 0.110 / 0.110 | 0.050 / 0.050 |
| S | 2,000 | — | 0.290 / 0.275 | 0.270 / 0.265 | 0.040 / 0.040 |

Node with Dawn:

| Scene | Batches | L0 | N | B | L3x |
|---|---|---|---|---|---|
| T | 500 | 7.15 / 7.08 | 6.27 / 6.13 | 1.16 / 1.05 | 1.01 / 0.874 |
| T | 2,000 | 31.9 / 31.1 | 28.2 / 26.5 | 4.77 / 3.62 | 3.81 / 2.96 |
| A | 500 | 14.2 / 15.6 | 8.70 / 9.86 | 6.38 / 7.45 | 6.24 / 7.20 |
| A | 2,000 | 59.9 / 64.4 | 37.7 / 42.1 | 26.6 / 31.0 | 25.8 / 29.9 |
| S | 500 | — | 1.08 / 1.10 | 0.410 / 0.423 | 0.329 / 0.338 |
| S | 2,000 | — | 3.69 / 3.53 | 0.982 / 0.858 | 0.673 / 0.532 |

- **The fix holds.** In Chrome, N now costs less than L0 in every scene, on both GPUs. Before the fix it cost more on T
  (0.675 / 0.715 ms at 500 batches, 2.84 / 2.81 at 2,000). Against the day before:
  - T 18 to 28 % less;
  - A 26 to 33 % less;
  - S 49 to 61 % less.

  On Dawn, whose V8 never showed the fault, N is where it was, within 5 %. The exception is S at 2,000 on the GTX 1650,
  below.
- **V8 keeps the loop compiled through every scene.** A third run in Chrome on the AMD iGPU took the same sequence and
  read V8's status after each variant (`v8=1`). N read 0x29 after every scene and size: TurboFan, which the spike then
  named Maglev (point 3 above).
- **What the loop drew before counts.** On T at 500 batches, N cost 0.530 and 0.555 ms in the two full runs on the AMD
  iGPU. On 2026-12-13 it cost 0.370 in a run that drew T at 500 first (`sizes=500,2000`). In the full run, the loop
  draws T, A and S at 100 batches first. Every other scene and size agrees across the two orders within 0.06 ms. Not
  traced.
  - L0 on T at 500 in those two runs: 0.590, and 0.830 in the status run (its p95 1.41). On 2026-12-13: 0.635.
  - So on Tessel's 500 batches the direct loop gains 6 to 42 % on 1.3.5's, by run and by what it drew before. The
    bundle gains 4 to 5 times on L0's usual 0.57 to 0.64.
- **The bundle's check did not have the loop's fault.** In the status run, `bundleFor` (the check, and the recording)
  read 0x4001 after B on T and A at 100 and 500 batches and on S at 500, and 0x19 after the rest. The spike named
  these "marked for deoptimization" and TurboFan, which looked like the loop's fault. They are Sparkplug and Maglev:
  called once a frame, `bundleFor` stays in Sparkplug until it is hot, and the check's loop is compiled on its own.
  What the check cost was its shape: "The bundle's check, read first", below.
- On Dawn with the GTX 1650, S at 2,000 cost twice what it did on 2026-12-13, in every variant: N 3.53 against 1.70, and
  L3x 0.532 against 0.247. It now matches the AMD iGPU's. The day before's figure is the odd one; not traced.

<details>
<summary>Every row of the timed runs: DL1 on the build before item 28, and DLG7 before its fix</summary>

The tables as the runs' logs give them: medians with p95s, ms a frame; the spike's check alone and a recording.
"Marginal cost of a call" is the slope of the median over the calls, across the three sizes.

#### dl1-dawn-amd: DL1 on amd gcn-5 D3D12 driver version 31.0.12002.1002 (Node/Dawn); sizes 100, 500, 2000; 300 timed frames after 60
checks: 63 ok, 0 failed — 63/63 GPU checks passed.

| Scene | N | L0 median (p95), ms | L1 median (p95), ms | L2 median (p95), ms | L3 median (p95), ms | L3x median (p95), ms | the check, µs a frame | recording, ms |
|---|---|---|---|---|---|---|---|---|
| T | 100 | 1.62 (2.00) | 1.54 (1.89) | 1.39 (1.63) | 0.395 (0.498) | 0.383 (0.467) | 2.5 | 1.65 |
| A | 100 | 3.07 (3.60) | 2.97 (3.58) | 1.94 (2.33) | 1.44 (1.73) | 1.44 (1.86) | 2.5 | 0.81 |
| S | 100 | — | 1.40 (1.59) | 0.399 (0.490) | 0.243 (0.306) | 0.237 (0.331) | 2.3 | 0.37 |
| T | 500 | 7.59 (8.66) | 7.25 (8.23) | 6.37 (7.26) | 1.06 (1.30) | 1.01 (1.24) | 13.6 | 5.93 |
| A | 500 | 17.5 (36.2) | 15.2 (17.5) | 10.0 (11.3) | 6.80 (8.33) | 6.37 (6.98) | 14.2 | 3.20 |
| S | 500 | — | 6.22 (6.75) | 1.11 (1.33) | 0.362 (0.442) | 0.328 (0.392) | 12.7 | 0.99 |
| T | 2000 | 33.2 (44.1) | 32.4 (35.4) | 29.6 (33.9) | 4.79 (5.92) | 4.58 (6.25) | 57.2 | 26.29 |
| A | 2000 | 60.7 (64.8) | 59.5 (62.1) | 37.9 (43.1) | 27.6 (32.2) | 26.2 (28.7) | 74.5 | 12.23 |
| S | 2000 | — | 24.7 (28.6) | 3.79 (4.22) | 0.760 (0.976) | 0.688 (0.798) | 57.9 | 3.46 |

Marginal cost of a call (slope over the sizes): T L1 2.73 µs a call; T L2 3.01 µs a call; A L1 4.24 µs a call; A L2 9.41 µs a call; S L1 2.04 µs a call; S L2 1.78 µs a call
At N=2000, µs a batch: T L0 16.59, L1 16.19, L2 14.82, L3 2.40, L3x 2.29; A L0 30.33, L1 29.74, L2 18.94, L3 13.81, L3x 13.12; S L1 12.33, L2 1.89, L3 0.38, L3x 0.34

#### dl1-dawn-nvidia: DL1 on nvidia turing D3D12 driver version 32.0.15.8183 (Node/Dawn); sizes 100, 500, 2000; 300 timed frames after 60
checks: 63 ok, 0 failed — 63/63 GPU checks passed.

| Scene | N | L0 median (p95), ms | L1 median (p95), ms | L2 median (p95), ms | L3 median (p95), ms | L3x median (p95), ms | the check, µs a frame | recording, ms |
|---|---|---|---|---|---|---|---|---|
| T | 100 | 1.99 (4.23) | 3.93 (6.08) | 2.68 (4.65) | 0.486 (0.708) | 0.431 (0.687) | 4.9 | 3.32 |
| A | 100 | 3.85 (5.34) | 3.67 (4.44) | 2.44 (3.34) | 1.99 (3.14) | 1.95 (3.82) | 2.6 | 1.10 |
| S | 100 | — | 1.48 (1.85) | 0.471 (0.620) | 0.322 (0.460) | 0.306 (0.407) | 2.5 | 0.40 |
| T | 500 | 8.65 (13.8) | 8.03 (9.50) | 7.43 (10.5) | 0.986 (1.33) | 0.931 (1.69) | 15.1 | 5.93 |
| A | 500 | 17.1 (23.4) | 16.9 (25.4) | 10.4 (16.3) | 7.32 (8.33) | 7.27 (8.43) | 12.1 | 3.44 |
| S | 500 | — | 6.16 (6.71) | 1.09 (1.30) | 0.334 (0.414) | 0.315 (0.405) | 11.8 | 0.87 |
| T | 2000 | 29.5 (32.0) | 28.3 (30.7) | 25.0 (26.9) | 3.29 (4.24) | 3.09 (4.08) | 73.9 | 22.91 |
| A | 2000 | 63.7 (70.7) | 62.5 (72.4) | 40.7 (44.8) | 29.6 (31.7) | 29.2 (31.3) | 33.6 | 7.80 |
| S | 2000 | — | 11.5 (23.6) | 3.53 (3.84) | 0.582 (0.681) | 0.513 (0.657) | 57.3 | 3.25 |

Marginal cost of a call (slope over the sizes): T L1 2.17 µs a call; T L2 2.35 µs a call; A L1 4.40 µs a call; A L2 10.07 µs a call; S L1 0.80 µs a call; S L2 1.62 µs a call
At N=2000, µs a batch: T L0 14.77, L1 14.14, L2 12.52, L3 1.64, L3x 1.54; A L0 31.87, L1 31.27, L2 20.33, L3 14.80, L3x 14.62; S L1 5.74, L2 1.76, L3 0.29, L3x 0.26

#### dl1-chrome-amd: DL1 on amd gcn-5 (Chrome/158.0.0.0); sizes 100, 500, 2000; 300 timed frames after 60
checks: 63 ok, 0 failed

| Scene | N | L0 median (p95), ms | L1 median (p95), ms | L2 median (p95), ms | L3 median (p95), ms | L3x median (p95), ms | the check, µs a frame | recording, ms |
|---|---|---|---|---|---|---|---|---|
| T | 100 | 0.165 (0.200) | 0.165 (0.305) | 0.125 (0.175) | 0.065 (0.100) | 0.065 (0.090) | 3.0 | 0.21 |
| A | 100 | 0.175 (0.220) | 0.155 (0.200) | 0.080 (0.120) | 0.060 (0.095) | 0.060 (0.100) | 3.3 | 0.21 |
| S | 100 | — | 0.135 (0.225) | 0.065 (0.110) | 0.060 (0.090) | 0.050 (0.080) | 2.7 | 0.11 |
| T | 500 | 0.600 (0.955) | 0.520 (0.755) | 0.450 (0.570) | 0.070 (0.095) | 0.050 (0.085) | 13.0 | 0.76 |
| A | 500 | 0.720 (1.00) | 0.630 (0.925) | 0.235 (0.395) | 0.085 (0.155) | 0.060 (0.120) | 25.6 | 0.61 |
| S | 500 | — | 0.425 (0.535) | 0.110 (0.145) | 0.060 (0.090) | 0.045 (0.070) | 13.1 | 0.15 |
| T | 2000 | 2.59 (2.80) | 2.34 (2.56) | 2.10 (2.35) | 0.130 (0.190) | 0.060 (0.115) | 55.4 | 2.47 |
| A | 2000 | 3.02 (3.38) | 2.64 (2.86) | 1.06 (1.24) | 0.180 (0.235) | 0.085 (0.135) | 61.6 | 1.22 |
| S | 2000 | — | 1.58 (1.83) | 0.295 (0.355) | 0.095 (0.130) | 0.040 (0.075) | 58.0 | 0.48 |

Marginal cost of a call (slope over the sizes): T L1 0.19 µs a call; T L2 0.21 µs a call; A L1 0.19 µs a call; A L2 0.26 µs a call; S L1 0.13 µs a call; S L2 0.12 µs a call
At N=2000, µs a batch: T L0 1.29, L1 1.17, L2 1.05, L3 0.07, L3x 0.03; A L0 1.51, L1 1.32, L2 0.53, L3 0.09, L3x 0.04; S L1 0.79, L2 0.15, L3 0.05, L3x 0.02

#### dl1-chrome-nvidia: DL1 on nvidia turing (Chrome/158.0.0.0); sizes 100, 500, 2000; 300 timed frames after 60
checks: 63 ok, 0 failed

| Scene | N | L0 median (p95), ms | L1 median (p95), ms | L2 median (p95), ms | L3 median (p95), ms | L3x median (p95), ms | the check, µs a frame | recording, ms |
|---|---|---|---|---|---|---|---|---|
| T | 100 | 0.155 (0.205) | 0.155 (0.280) | 0.130 (0.155) | 0.075 (0.095) | 0.065 (0.080) | 3.0 | 0.34 |
| A | 100 | 0.185 (0.230) | 0.155 (0.210) | 0.095 (0.130) | 0.075 (0.105) | 0.060 (0.085) | 3.0 | 0.16 |
| S | 100 | — | 0.130 (0.155) | 0.065 (0.090) | 0.060 (0.090) | 0.055 (0.080) | 2.6 | 0.10 |
| T | 500 | 0.595 (0.795) | 0.510 (0.640) | 0.470 (0.610) | 0.070 (0.100) | 0.055 (0.080) | 14.0 | 1.35 |
| A | 500 | 0.740 (0.905) | 0.640 (0.745) | 0.270 (0.335) | 0.090 (0.135) | 0.070 (0.085) | 13.9 | 0.57 |
| S | 500 | — | 0.435 (0.485) | 0.120 (0.145) | 0.055 (0.085) | 0.045 (0.065) | 14.0 | 0.31 |
| T | 2000 | 2.57 (2.78) | 2.23 (2.46) | 2.06 (2.28) | 0.135 (0.165) | 0.060 (0.095) | 55.4 | 2.33 |
| A | 2000 | 2.94 (3.16) | 2.57 (2.76) | 1.04 (1.16) | 0.185 (0.240) | 0.085 (0.120) | 56.5 | 1.26 |
| S | 2000 | — | 1.57 (1.82) | 0.280 (0.325) | 0.100 (0.125) | 0.045 (0.065) | 56.5 | 0.52 |

Marginal cost of a call (slope over the sizes): T L1 0.18 µs a call; T L2 0.21 µs a call; A L1 0.18 µs a call; A L2 0.25 µs a call; S L1 0.13 µs a call; S L2 0.11 µs a call
At N=2000, µs a batch: T L0 1.28, L1 1.11, L2 1.03, L3 0.07, L3x 0.03; A L0 1.47, L1 1.28, L2 0.52, L3 0.09, L3x 0.04; S L1 0.79, L2 0.14, L3 0.05, L3x 0.02

#### dlg7-dawn-amd: DL1 through the library (DLG7) on amd gcn-5 D3D12 driver version 31.0.12002.1002 (Node/Dawn); sizes 100, 500, 2000; 300 timed frames after 60
checks: 63 ok, 0 failed — 63/63 GPU checks passed.

| Scene | N | L0 median (p95), ms | N median (p95), ms | B median (p95), ms | L3x median (p95), ms | the check, µs a frame | recording, ms |
|---|---|---|---|---|---|---|---|
| T | 100 | 1.59 (1.89) | 1.38 (1.63) | 0.411 (0.480) | 0.384 (0.488) | 8.4 | 1.42 |
| A | 100 | 2.95 (3.37) | 1.90 (2.22) | 1.43 (1.76) | 1.40 (1.67) | 18.2 | 0.83 |
| S | 100 | — | 0.406 (0.497) | 0.267 (0.347) | 0.236 (0.323) | 2.3 | 0.39 |
| T | 500 | 7.24 (8.29) | 6.01 (6.55) | 1.08 (1.31) | 0.998 (1.19) | 14.4 | 5.95 |
| A | 500 | 14.2 (15.4) | 8.68 (9.44) | 6.37 (6.91) | 6.28 (6.91) | 14.2 | 3.41 |
| S | 500 | — | 1.08 (1.26) | 0.416 (0.541) | 0.330 (0.466) | 12.5 | 0.97 |
| T | 2000 | 31.8 (33.8) | 27.2 (28.8) | 4.12 (4.73) | 3.64 (4.13) | 61.3 | 23.65 |
| A | 2000 | 59.7 (61.9) | 37.1 (39.1) | 26.0 (27.8) | 25.4 (27.6) | 64.3 | 12.56 |
| S | 2000 | — | 3.65 (4.02) | 0.977 (1.18) | 0.674 (0.755) | 63.4 | 3.29 |

Marginal cost of a call (slope over the sizes): T L0 2.67 µs a call; A L0 4.29 µs a call
At N=2000, µs a batch: T L0 15.90, N 13.61, B 2.06, L3x 1.82; A L0 29.86, N 18.53, B 12.99, L3x 12.69; S N 1.82, B 0.49, L3x 0.34
B's recordings: T 100: 1, A 100: 1, S 100: 1, T 500: 1, A 500: 1, S 500: 1, T 2000: 1, A 2000: 1, S 2000: 1

#### dlg7-dawn-nvidia: DL1 through the library (DLG7) on nvidia turing D3D12 driver version 32.0.15.8183 (Node/Dawn); sizes 100, 500, 2000; 300 timed frames after 60
checks: 63 ok, 0 failed — 63/63 GPU checks passed.

| Scene | N | L0 median (p95), ms | N median (p95), ms | B median (p95), ms | L3x median (p95), ms | the check, µs a frame | recording, ms |
|---|---|---|---|---|---|---|---|
| T | 100 | 1.60 (1.92) | 1.37 (1.66) | 0.411 (0.558) | 0.383 (0.476) | 8.3 | 1.43 |
| A | 100 | 3.23 (3.85) | 2.17 (2.54) | 1.69 (2.03) | 1.66 (1.97) | 18.4 | 0.78 |
| S | 100 | — | 0.434 (0.490) | 0.290 (0.354) | 0.269 (0.352) | 2.4 | 0.34 |
| T | 500 | 7.07 (8.04) | 5.99 (7.02) | 0.973 (1.48) | 0.854 (1.13) | 14.9 | 6.99 |
| A | 500 | 15.5 (17.0) | 9.89 (10.9) | 7.30 (8.13) | 7.18 (8.01) | 15.1 | 3.30 |
| S | 500 | — | 1.10 (1.36) | 0.402 (0.507) | 0.330 (0.399) | 12.6 | 0.95 |
| T | 2000 | 30.0 (32.0) | 25.7 (27.8) | 3.35 (3.94) | 2.90 (4.04) | 65.1 | 24.16 |
| A | 2000 | 62.6 (64.6) | 40.3 (42.4) | 30.4 (32.6) | 28.8 (30.7) | 35.6 | 6.95 |
| S | 2000 | — | 1.70 (1.90) | 0.403 (0.450) | 0.247 (0.287) | 30.7 | 1.68 |

Marginal cost of a call (slope over the sizes): T L0 2.51 µs a call; A L0 4.47 µs a call
At N=2000, µs a batch: T L0 15.02, N 12.85, B 1.68, L3x 1.45; A L0 31.29, N 20.14, B 15.21, L3x 14.39; S N 0.85, B 0.20, L3x 0.12
B's recordings: T 100: 1, A 100: 1, S 100: 1, T 500: 1, A 500: 1, S 500: 1, T 2000: 1, A 2000: 1, S 2000: 1

#### dlg7-chrome-amd: DL1 through the library (DLG7) on amd gcn-5 (Chrome/158.0.0.0); sizes 100, 500, 2000; 300 timed frames after 60
checks: 63 ok, 0 failed

| Scene | N | L0 median (p95), ms | N median (p95), ms | B median (p95), ms | L3x median (p95), ms | the check, µs a frame | recording, ms |
|---|---|---|---|---|---|---|---|
| T | 100 | 0.155 (0.200) | 0.200 (0.395) | 0.080 (0.115) | 0.050 (0.085) | 9.1 | 0.25 |
| A | 100 | 0.165 (0.225) | 0.120 (0.170) | 0.075 (0.115) | 0.050 (0.085) | 7.6 | 0.15 |
| S | 100 | — | 0.105 (0.165) | 0.070 (0.105) | 0.045 (0.065) | 2.7 | 0.12 |
| T | 500 | 0.570 (0.700) | 0.675 (1.01) | 0.125 (0.195) | 0.050 (0.080) | 15.3 | 0.87 |
| A | 500 | 0.740 (0.935) | 0.415 (0.600) | 0.130 (0.185) | 0.065 (0.090) | 13.1 | 0.43 |
| S | 500 | — | 0.235 (0.280) | 0.105 (0.160) | 0.050 (0.065) | 13.3 | 0.22 |
| T | 2000 | 2.63 (2.90) | 2.84 (3.15) | 0.320 (0.395) | 0.070 (0.140) | 56.2 | 2.62 |
| A | 2000 | 3.33 (3.54) | 1.63 (1.88) | 0.515 (0.620) | 0.080 (0.120) | 73.6 | 1.65 |
| S | 2000 | — | 0.715 (0.845) | 0.270 (0.325) | 0.045 (0.075) | 61.8 | 0.66 |

Marginal cost of a call (slope over the sizes): T L0 0.22 µs a call; A L0 0.24 µs a call
At N=2000, µs a batch: T L0 1.32, N 1.42, B 0.16, L3x 0.04; A L0 1.67, N 0.81, B 0.26, L3x 0.04; S N 0.36, B 0.14, L3x 0.02
B's recordings: T 100: 1, A 100: 1, S 100: 1, T 500: 1, A 500: 1, S 500: 1, T 2000: 1, A 2000: 1, S 2000: 1

#### dlg7-chrome-nvidia: DL1 through the library (DLG7) on nvidia turing (Chrome/158.0.0.0); sizes 100, 500, 2000; 300 timed frames after 60
checks: 63 ok, 0 failed

| Scene | N | L0 median (p95), ms | N median (p95), ms | B median (p95), ms | L3x median (p95), ms | the check, µs a frame | recording, ms |
|---|---|---|---|---|---|---|---|
| T | 100 | 0.165 (0.320) | 0.185 (0.375) | 0.085 (0.115) | 0.070 (0.090) | 9.4 | 0.26 |
| A | 100 | 0.180 (0.225) | 0.125 (0.165) | 0.080 (0.105) | 0.065 (0.085) | 8.0 | 0.16 |
| S | 100 | — | 0.100 (0.165) | 0.065 (0.095) | 0.045 (0.065) | 2.7 | 0.12 |
| T | 500 | 0.580 (0.695) | 0.715 (1.09) | 0.120 (0.190) | 0.055 (0.080) | 12.9 | 0.70 |
| A | 500 | 0.745 (0.890) | 0.405 (0.630) | 0.135 (0.165) | 0.070 (0.095) | 13.3 | 0.37 |
| S | 500 | — | 0.225 (0.280) | 0.100 (0.140) | 0.050 (0.065) | 13.6 | 0.13 |
| T | 2000 | 2.60 (2.98) | 2.81 (3.13) | 0.335 (0.395) | 0.070 (0.095) | 58.7 | 2.33 |
| A | 2000 | 3.13 (3.33) | 1.60 (1.84) | 0.465 (0.555) | 0.085 (0.130) | 65.9 | 1.19 |
| S | 2000 | — | 0.710 (0.835) | 0.265 (0.315) | 0.040 (0.060) | 56.1 | 0.44 |

Marginal cost of a call (slope over the sizes): T L0 0.22 µs a call; A L0 0.22 µs a call
At N=2000, µs a batch: T L0 1.30, N 1.40, B 0.17, L3x 0.04; A L0 1.57, N 0.80, B 0.23, L3x 0.04; S N 0.35, B 0.13, L3x 0.02
B's recordings: T 100: 1, A 100: 1, S 100: 1, T 500: 1, A 500: 1, S 500: 1, T 2000: 1, A 2000: 1, S 2000: 1

</details>

<details>
<summary>Every row of DLG7 on the fix (2026-12-14)</summary>

The four runs kept, as their logs give them: medians with p95s, ms a frame; the spike's check alone and a recording.

#### dlg7-dawn-amd: DL1 through the library (DLG7) on amd gcn-5 D3D12 driver version 31.0.12002.1002 (Node/Dawn); sizes 100, 500, 2000; 300 timed frames after 60
checks: 63 ok, 0 failed — 63/63 GPU checks passed.

| Scene | N | L0 median (p95), ms | N median (p95), ms | B median (p95), ms | L3x median (p95), ms | the check, µs a frame | recording, ms |
|---|---|---|---|---|---|---|---|
| T | 100 | 1.63 (1.83) | 1.42 (1.57) | 0.425 (0.570) | 0.404 (0.488) | 8.0 | 1.48 |
| A | 100 | 3.05 (3.37) | 1.91 (2.23) | 1.43 (1.63) | 1.41 (1.66) | 17.5 | 0.83 |
| S | 100 | — | 0.403 (0.457) | 0.257 (0.337) | 0.236 (0.349) | 2.4 | 0.38 |
| T | 500 | 7.15 (7.95) | 6.27 (7.05) | 1.16 (1.57) | 1.01 (1.27) | 16.5 | 5.88 |
| A | 500 | 14.2 (15.4) | 8.70 (9.56) | 6.38 (6.86) | 6.24 (6.69) | 16.7 | 3.24 |
| S | 500 | — | 1.08 (1.28) | 0.410 (0.476) | 0.329 (0.380) | 12.8 | 0.92 |
| T | 2000 | 31.9 (33.7) | 28.2 (29.7) | 4.77 (5.91) | 3.81 (4.67) | 62.8 | 24.60 |
| A | 2000 | 59.9 (62.5) | 37.7 (40.3) | 26.6 (28.5) | 25.8 (27.5) | 65.6 | 13.20 |
| S | 2000 | — | 3.69 (4.27) | 0.982 (1.14) | 0.673 (0.743) | 65.6 | 3.49 |

Calls a frame: T 100: L0 600, L3x 1; A 100: L0 700, L3x 1; S 100: L3x 1; T 500: L0 3000, L3x 1; A 500: L0 3500, L3x 1; S 500: L3x 1; T 2000: L0 12000, L3x 1; A 2000: L0 14000, L3x 1; S 2000: L3x 1
Marginal cost of a call (slope over the sizes): T L0 2.68 µs a call; A L0 4.30 µs a call
At N=2000, µs a batch: T L0 15.95, N 14.12, B 2.38, L3x 1.91; A L0 29.97, N 18.87, B 13.30, L3x 12.92; S N 1.85, B 0.49, L3x 0.34
B's recordings: T 100: 1, A 100: 1, S 100: 1, T 500: 1, A 500: 1, S 500: 1, T 2000: 1, A 2000: 1, S 2000: 1

#### dlg7-dawn-nvidia: DL1 through the library (DLG7) on nvidia turing D3D12 driver version 32.0.15.8183 (Node/Dawn); sizes 100, 500, 2000; 300 timed frames after 60
checks: 63 ok, 0 failed — 63/63 GPU checks passed.

| Scene | N | L0 median (p95), ms | N median (p95), ms | B median (p95), ms | L3x median (p95), ms | the check, µs a frame | recording, ms |
|---|---|---|---|---|---|---|---|
| T | 100 | 1.61 (1.88) | 1.41 (1.63) | 0.428 (0.502) | 0.470 (0.544) | 7.9 | 1.40 |
| A | 100 | 3.21 (3.64) | 2.20 (2.60) | 1.72 (1.97) | 1.67 (1.87) | 17.9 | 0.83 |
| S | 100 | — | 0.434 (0.504) | 0.309 (0.398) | 0.288 (0.374) | 2.4 | 0.38 |
| T | 500 | 7.08 (7.82) | 6.13 (6.98) | 1.05 (1.24) | 0.874 (1.04) | 14.8 | 6.88 |
| A | 500 | 15.6 (16.6) | 9.86 (10.7) | 7.45 (8.08) | 7.20 (7.87) | 15.1 | 3.71 |
| S | 500 | — | 1.10 (1.28) | 0.423 (0.506) | 0.338 (0.400) | 13.2 | 0.97 |
| T | 2000 | 31.1 (32.7) | 26.5 (27.9) | 3.62 (4.64) | 2.96 (3.60) | 66.1 | 24.38 |
| A | 2000 | 64.4 (66.1) | 42.1 (43.5) | 31.0 (32.3) | 29.9 (31.3) | 65.8 | 12.75 |
| S | 2000 | — | 3.53 (3.87) | 0.858 (1.04) | 0.532 (0.605) | 65.3 | 3.29 |

Calls a frame: T 100: L0 600, L3x 1; A 100: L0 700, L3x 1; S 100: L3x 1; T 500: L0 3000, L3x 1; A 500: L0 3500, L3x 1; S 500: L3x 1; T 2000: L0 12000, L3x 1; A 2000: L0 14000, L3x 1; S 2000: L3x 1
Marginal cost of a call (slope over the sizes): T L0 2.61 µs a call; A L0 4.61 µs a call
At N=2000, µs a batch: T L0 15.53, N 13.27, B 1.81, L3x 1.48; A L0 32.20, N 21.06, B 15.48, L3x 14.95; S N 1.76, B 0.43, L3x 0.27
B's recordings: T 100: 1, A 100: 1, S 100: 1, T 500: 1, A 500: 1, S 500: 1, T 2000: 1, A 2000: 1, S 2000: 1

#### dlg7-chrome-amd: DL1 through the library (DLG7) on amd gcn-5 (Chrome/158.0.0.0); sizes 100, 500, 2000; 300 timed frames after 60
checks: 63 ok, 0 failed

| Scene | N | L0 median (p95), ms | N median (p95), ms | B median (p95), ms | L3x median (p95), ms | the check, µs a frame | recording, ms |
|---|---|---|---|---|---|---|---|
| T | 100 | 0.150 (0.195) | 0.150 (0.290) | 0.080 (0.105) | 0.060 (0.085) | 9.5 | 0.27 |
| A | 100 | 0.180 (0.240) | 0.085 (0.120) | 0.070 (0.120) | 0.055 (0.090) | 7.4 | 0.16 |
| S | 100 | — | 0.075 (0.125) | 0.070 (0.115) | 0.050 (0.065) | 3.4 | 0.18 |
| T | 500 | 0.590 (0.750) | 0.555 (0.960) | 0.135 (0.205) | 0.060 (0.085) | 14.3 | 0.75 |
| A | 500 | 0.765 (0.935) | 0.280 (0.405) | 0.150 (0.205) | 0.070 (0.085) | 15.0 | 0.37 |
| S | 500 | — | 0.115 (0.145) | 0.110 (0.150) | 0.050 (0.065) | 13.1 | 0.21 |
| T | 2000 | 2.82 (3.29) | 2.26 (2.94) | 0.330 (0.520) | 0.070 (0.105) | 54.7 | 2.60 |
| A | 2000 | 3.19 (3.49) | 1.13 (1.25) | 0.405 (0.475) | 0.090 (0.125) | 58.0 | 1.61 |
| S | 2000 | — | 0.290 (0.425) | 0.270 (0.335) | 0.040 (0.070) | 54.8 | 0.51 |

Calls a frame: T 100: L0 600, L3x 1; A 100: L0 700, L3x 1; S 100: L3x 1; T 500: L0 3000, L3x 1; A 500: L0 3500, L3x 1; S 500: L3x 1; T 2000: L0 12000, L3x 1; A 2000: L0 14000, L3x 1; S 2000: L3x 1
Marginal cost of a call (slope over the sizes): T L0 0.24 µs a call; A L0 0.23 µs a call
At N=2000, µs a batch: T L0 1.41, N 1.13, B 0.17, L3x 0.04; A L0 1.59, N 0.56, B 0.20, L3x 0.04; S N 0.14, B 0.14, L3x 0.02
B's recordings: T 100: 1, A 100: 1, S 100: 1, T 500: 1, A 500: 1, S 500: 1, T 2000: 1, A 2000: 1, S 2000: 1

#### dlg7-chrome-nvidia: DL1 through the library (DLG7) on nvidia turing (Chrome/158.0.0.0); sizes 100, 500, 2000; 300 timed frames after 60
checks: 63 ok, 0 failed

| Scene | N | L0 median (p95), ms | N median (p95), ms | B median (p95), ms | L3x median (p95), ms | the check, µs a frame | recording, ms |
|---|---|---|---|---|---|---|---|
| T | 100 | 0.170 (0.325) | 0.140 (0.275) | 0.080 (0.110) | 0.070 (0.085) | 9.4 | 0.26 |
| A | 100 | 0.175 (0.225) | 0.100 (0.135) | 0.075 (0.110) | 0.065 (0.080) | 8.9 | 0.15 |
| S | 100 | — | 0.070 (0.120) | 0.065 (0.110) | 0.045 (0.080) | 2.6 | 0.12 |
| T | 500 | 0.600 (0.715) | 0.515 (0.740) | 0.130 (0.195) | 0.065 (0.095) | 14.8 | 1.11 |
| A | 500 | 0.755 (1.01) | 0.300 (0.400) | 0.155 (0.205) | 0.075 (0.090) | 14.5 | 0.44 |
| S | 500 | — | 0.115 (0.155) | 0.110 (0.140) | 0.050 (0.075) | 15.7 | 0.25 |
| T | 2000 | 2.67 (3.20) | 2.17 (2.56) | 0.335 (0.485) | 0.075 (0.095) | 58.3 | 3.00 |
| A | 2000 | 3.13 (3.34) | 1.09 (1.34) | 0.400 (0.490) | 0.085 (0.130) | 58.5 | 1.32 |
| S | 2000 | — | 0.275 (0.345) | 0.265 (0.315) | 0.040 (0.070) | 54.4 | 0.44 |

Calls a frame: T 100: L0 600, L3x 1; A 100: L0 700, L3x 1; S 100: L3x 1; T 500: L0 3000, L3x 1; A 500: L0 3500, L3x 1; S 500: L3x 1; T 2000: L0 12000, L3x 1; A 2000: L0 14000, L3x 1; S 2000: L3x 1
Marginal cost of a call (slope over the sizes): T L0 0.22 µs a call; A L0 0.22 µs a call
At N=2000, µs a batch: T L0 1.33, N 1.09, B 0.17, L3x 0.04; A L0 1.56, N 0.55, B 0.20, L3x 0.04; S N 0.14, B 0.13, L3x 0.02
B's recordings: T 100: 1, A 100: 1, S 100: 1, T 500: 1, A 500: 1, S 500: 1, T 2000: 1, A 2000: 1, S 2000: 1

</details>

### The bundle's check, read first, and V8's status bits read again (2026-12-14)

DLG7's lead, `bundleFor` "marked for deoptimization", was a misreading: V8 had not thrown its code away. What made the
check cost 3 to 7 times the spike's was its shape. The user's go-ahead: "ok yes u can proceed with recomendations".

**V8's status bits.** V8 dropped `kAlwaysOptimize`, bit 2 of `%GetOptimizationStatus`, between 13.6 (Node 24) and
15.8 (Chrome 158), and every bit above it moved down one (`src/runtime/runtime.h` at both). The spike named Chrome's
bits by 13.6's numbering. A trace (below) confirmed the move: `bundleFor` read 0x4001 before Maglev had
compiled it, and 0x19 once it had; `encodeBatches` read 0x29 once TurboFan had. In Chrome:

| Read | The spike named it | It is |
|---|---|---|
| 0x29 | maybe-deopted, Maglev | optimized, TurboFan |
| 0x19 | maybe-deopted, optimized | optimized, Maglev |
| 0x4001 | marked for deoptimization | Sparkplug |
| 0x400001 | marked for Maglev, no tier | marked for Maglev |
| 0x404001 | marked for deoptimization, and for Maglev | Sparkplug, marked for Maglev |

No reading had the bit for marked for deoptimization (0x2000). Node's readings were named right. The spike now tells
the numbering from a function TurboFan has just compiled, and names all of V8's bits (`dl1-loop.js`, its README). In
a status run on this build, Chrome on the AMD iGPU, the whole sequence, N read TurboFan after every scene and size,
and `bundleFor` Sparkplug (5 times) or Maglev (4).

**The trace.** Chrome on Windows gives V8's trace with `--no-sandbox` and `--js-flags="--trace-opt
--trace-deopt-verbose --redirect-code-traces --redirect-code-traces-to=<file>"`: the renderer's stdout reaches no
file. Markers in the trace were functions named for them, optimized on the spot, which `--trace-opt` names, in a copy
of the spike and the library served from a scratch folder: the check already read first, its stores still through
`put`. On T, A and S at 500 and 2,000 batches, Chrome on the AMD iGPU:
- `bundleFor` ran in Sparkplug until Maglev compiled it, during S at 500. The check is a function of its own, which
  Maglev then TurboFan compiled within T's first frames at 500, some of it in mid-loop (on-stack replacement).
- Twice, as a new scene began, V8 dropped the check's code, and the spike's own check's: at A at 500, and at T at
  2,000, where `bundleFor`'s went too. Each time V8 compiled them again within the scene. In Node's trace the reason
  was "dependent field type constness changed": a batch's field set for the first time. Chrome's trace gave none. It
  settles: at A and S at 2,000, nothing of the check was dropped or compiled.
- The loop before DLG7's fix: point 5, above.

**The check's shape.** Σ compared every slot through one `put(slots, at, value)`, whose one comparison met objects,
numbers, strings, booleans and `undefined`, and it stored as it compared. In Node 24, 500 batches, k = 4, each
variant first checked to count and store what the old one does (scratch `sigma-shapes.mjs`):

| Variant | ns a batch, T / A / S |
|---|---|
| The old check: every slot through one `put` | 105 / 104 / 104 |
| A comparison and a store at each field's own site | 70 / 70 / 70 |
| The same through four `put`s, one a kind of value | 82 / 82 / 81 |
| Read first, a site a field, to the first batch that differs; then stores | 45 / 43 / 43 |
| The spike's own check: 13 fields, read only | 24 / 24 / 22 |

**Built.** `renderBundle.ts` reads Σ first (`firstChanged`), each field at a site of its own, and stops at the first
batch that differs. From that batch on, `writeSigma` stores every slot without comparing, and returns the batches it
stored; `bundleFor` asks only whether there were any. A slot stored out of step with the read differs again at the
next frame, which records again, so DLH3 finds it; with stores that compared, it would only cost a walk a frame. Same
Σ: the same slots, in the same order. `put` now serves the targets alone. Uncommitted.

| | Run | Result |
|---|---|---|
| DLH1 to DLH8 | `npm run test:drawloop` | Pass; the replay allocates nothing (0.00 bytes a batch, a frame) |
| DLG1 bundled, DLG2, DLG6 | `test/drawloop-gpu/run.js` | 50 of 50 on Dawn with the AMD iGPU and with the GTX 1650, and in Chrome 158 with the AMD iGPU |
| Mutants | `test/draw-loop-mutants.mjs` | 28 of 28 killed on both GPUs, baselines green (73 checks). B1 and B2 now drop from the read; B5's `put` is the targets'. New: B11, a field dropped from the stores; B12, Σ read and not stored; B13, the stores at the first batch's slots, which only DLH3 finds (DLG2 never draws twice after a change). L2's text was still `fill(void 0)`, from before DLG7's fix, which no run of the mutants had met since: now `fill(null)` |
| Size | esbuild, minified, gzip 9 | Core 14,059 → 14,249 B min+gzip (+190 B; +561 B minified). Stores that compared cost 3 B more |
| DLG7 | below | 63 of 63 on each host; each scene's bundle recorded once |

**Timed:** DLG7 again on this build, on AC, 10:41 to 10:54, against the morning's runs on the fix. A WSL VM booted
during the first run on Dawn with the AMD iGPU, at another Claude session's turn end: that run was set aside and taken
again. The runs kept were clean: free RAM 3.5 GB or more, nothing else drawing. N and L0, which the change does not
touch, are the control. Medians, ms a frame, AMD iGPU / GTX 1650.

Chrome 158 (N and L0 within 9 % of the morning's at 500 and 2,000):

| Scene | Batches | B, on the fix | B, read first | B − L3x, on the fix | B − L3x, read first |
|---|---|---|---|---|---|
| T | 500 | 0.135 / 0.130 | 0.095 / 0.095 | 0.075 / 0.065 | 0.040 / 0.030 |
| T | 2,000 | 0.330 / 0.335 | 0.195 / 0.200 | 0.260 / 0.260 | 0.120 / 0.125 |
| A | 500 | 0.150 / 0.155 | 0.105 / 0.105 | 0.080 / 0.080 | 0.035 / 0.035 |
| A | 2,000 | 0.405 / 0.400 | 0.240 / 0.240 | 0.315 / 0.315 | 0.155 / 0.155 |
| S | 500 | 0.110 / 0.110 | 0.080 / 0.075 | 0.060 / 0.060 | 0.030 / 0.025 |
| S | 2,000 | 0.270 / 0.265 | 0.140 / 0.140 | 0.230 / 0.225 | 0.095 / 0.100 |

Node with Dawn, at 2,000 batches (N and L0 within 1 %):

| Scene | B, on the fix | B, read first | B − L3x, on the fix | B − L3x, read first |
|---|---|---|---|---|
| T | 4.77 / 3.62 | 4.21 / 3.48 | 0.952 / 0.656 | 0.363 / 0.462 |
| A | 26.6 / 31.0 | 26.5 / 30.7 | 0.767 / 1.07 | 0.517 / 0.942 |
| S | 0.982 / 0.858 | 0.787 / 0.645 | 0.309 / 0.326 | 0.116 / 0.128 |

- **In Chrome a replayed frame costs 27 to 48 % less** at 500 and 2,000 batches, on both GPUs, and the check with the
  frame around a replay (B − L3x) about half. At 100 batches, 6 to 25 % less, where N and L0 moved by up to 11 %.
- **The bundle now gains on S too:** 0.14 ms against the direct loop's 0.28 to 0.29 at 2,000. On T, 0.095 against
  0.475 to 0.525 at 500, and 0.2 against 2.1 at 2,000.
- **On Dawn the check is a small share of a frame:** B is 0 to 25 % less at 2,000. On the GTX 1650 the 100 and 500
  rows agree with the morning's within 4 % in N and L0, and B is 0 to 16 % less. On the AMD iGPU they do not compare:
  S at 100 and T at 500 cost half the morning's in every variant, L0 included (T at 500: L0 3.54 ms against 7.15), and
  N on A at 500 cost 12.6 against 8.70. The run set aside had neither. Not traced.

<details>
<summary>Every row of DLG7 on the check read first (2026-12-14)</summary>

The four runs kept, as their logs give them: medians with p95s, ms a frame; the spike's check alone and a recording.

#### rw-dawn-amd: DL1 through the library (DLG7) on amd gcn-5 D3D12 driver version 31.0.12002.1002 (Node/Dawn); sizes 100, 500, 2000; 300 timed frames after 60
checks: 63 ok, 0 failed — 63/63 GPU checks passed.

| Scene | N | L0 median (p95), ms | N median (p95), ms | B median (p95), ms | L3x median (p95), ms | the check, µs a frame | recording, ms |
|---|---|---|---|---|---|---|---|
| T | 100 | 1.57 (1.94) | 1.36 (1.60) | 0.394 (0.460) | 0.385 (0.456) | 8.1 | 1.43 |
| A | 100 | 2.98 (3.44) | 1.91 (2.33) | 1.43 (1.73) | 1.40 (1.71) | 9.4 | 0.50 |
| S | 100 | — | 0.198 (0.236) | 0.119 (0.132) | 0.113 (0.137) | 1.1 | 0.19 |
| T | 500 | 3.54 (4.41) | 2.96 (3.36) | 0.559 (0.634) | 0.534 (0.645) | 7.2 | 3.66 |
| A | 500 | 14.6 (16.2) | 12.6 (19.0) | 6.63 (10.2) | 6.41 (7.37) | 14.8 | 3.32 |
| S | 500 | — | 1.10 (1.41) | 0.357 (0.442) | 0.323 (0.389) | 14.5 | 1.85 |
| T | 2000 | 32.1 (42.1) | 28.2 (31.6) | 4.21 (5.21) | 3.84 (5.64) | 64.6 | 23.63 |
| A | 2000 | 60.3 (62.5) | 38.0 (39.4) | 26.5 (28.0) | 26.0 (27.5) | 65.8 | 12.50 |
| S | 2000 | — | 3.66 (4.03) | 0.787 (0.929) | 0.671 (0.819) | 65.6 | 3.48 |

Calls a frame: T 100: L0 600, L3x 1; A 100: L0 700, L3x 1; S 100: L3x 1; T 500: L0 3000, L3x 1; A 500: L0 3500, L3x 1; S 500: L3x 1; T 2000: L0 12000, L3x 1; A 2000: L0 14000, L3x 1; S 2000: L3x 1
Marginal cost of a call (slope over the sizes): T L0 2.81 µs a call; A L0 4.32 µs a call
At N=2000, µs a batch: T L0 16.05, N 14.08, B 2.10, L3x 1.92; A L0 30.14, N 19.00, B 13.23, L3x 12.98; S N 1.83, B 0.39, L3x 0.34
B's recordings: T 100: 1, A 100: 1, S 100: 1, T 500: 1, A 500: 1, S 500: 1, T 2000: 1, A 2000: 1, S 2000: 1

#### rw-dawn-nvidia: DL1 through the library (DLG7) on nvidia turing D3D12 driver version 32.0.15.8183 (Node/Dawn); sizes 100, 500, 2000; 300 timed frames after 60
checks: 63 ok, 0 failed — 63/63 GPU checks passed.

| Scene | N | L0 median (p95), ms | N median (p95), ms | B median (p95), ms | L3x median (p95), ms | the check, µs a frame | recording, ms |
|---|---|---|---|---|---|---|---|
| T | 100 | 1.62 (1.92) | 1.38 (1.61) | 0.405 (0.487) | 0.417 (0.545) | 8.2 | 1.62 |
| A | 100 | 3.30 (3.76) | 2.26 (2.60) | 1.72 (2.05) | 1.70 (2.06) | 18.4 | 0.79 |
| S | 100 | — | 0.434 (0.519) | 0.277 (0.353) | 0.265 (0.347) | 2.3 | 0.38 |
| T | 500 | 7.24 (7.93) | 6.08 (6.71) | 1.02 (1.27) | 0.860 (1.09) | 17.4 | 6.53 |
| A | 500 | 15.7 (16.9) | 9.89 (11.0) | 7.45 (8.19) | 7.39 (8.22) | 15.5 | 3.42 |
| S | 500 | — | 1.06 (1.33) | 0.354 (0.437) | 0.316 (0.394) | 13.8 | 0.99 |
| T | 2000 | 31.2 (32.7) | 26.7 (28.3) | 3.48 (4.40) | 3.02 (3.68) | 64.5 | 23.69 |
| A | 2000 | 64.8 (67.0) | 42.2 (44.2) | 30.7 (32.4) | 29.7 (31.0) | 62.9 | 12.70 |
| S | 2000 | — | 3.51 (3.86) | 0.645 (0.793) | 0.517 (0.608) | 65.3 | 3.31 |

Calls a frame: T 100: L0 600, L3x 1; A 100: L0 700, L3x 1; S 100: L3x 1; T 500: L0 3000, L3x 1; A 500: L0 3500, L3x 1; S 500: L3x 1; T 2000: L0 12000, L3x 1; A 2000: L0 14000, L3x 1; S 2000: L3x 1
Marginal cost of a call (slope over the sizes): T L0 2.61 µs a call; A L0 4.64 µs a call
At N=2000, µs a batch: T L0 15.58, N 13.33, B 1.74, L3x 1.51; A L0 32.41, N 21.08, B 15.35, L3x 14.87; S N 1.76, B 0.32, L3x 0.26
B's recordings: T 100: 1, A 100: 1, S 100: 1, T 500: 1, A 500: 1, S 500: 1, T 2000: 1, A 2000: 1, S 2000: 1

#### rw-chrome-amd: DL1 through the library (DLG7) on amd gcn-5 (Chrome/158.0.0.0); sizes 100, 500, 2000; 300 timed frames after 60
checks: 63 ok, 0 failed

| Scene | N | L0 median (p95), ms | N median (p95), ms | B median (p95), ms | L3x median (p95), ms | the check, µs a frame | recording, ms |
|---|---|---|---|---|---|---|---|
| T | 100 | 0.155 (0.220) | 0.155 (0.305) | 0.060 (0.095) | 0.055 (0.095) | 9.6 | 0.29 |
| A | 100 | 0.170 (0.225) | 0.085 (0.125) | 0.060 (0.105) | 0.055 (0.090) | 8.3 | 0.16 |
| S | 100 | — | 0.075 (0.115) | 0.060 (0.105) | 0.050 (0.070) | 2.6 | 0.13 |
| T | 500 | 0.600 (0.745) | 0.525 (0.800) | 0.095 (0.140) | 0.055 (0.075) | 14.8 | 0.75 |
| A | 500 | 0.730 (0.970) | 0.280 (0.400) | 0.105 (0.130) | 0.070 (0.085) | 13.0 | 0.34 |
| S | 500 | — | 0.115 (0.145) | 0.080 (0.115) | 0.050 (0.060) | 14.3 | 0.14 |
| T | 2000 | 2.63 (3.08) | 2.14 (2.48) | 0.195 (0.280) | 0.075 (0.105) | 63.1 | 2.62 |
| A | 2000 | 3.18 (3.48) | 1.10 (1.23) | 0.240 (0.285) | 0.085 (0.125) | 55.4 | 1.58 |
| S | 2000 | — | 0.290 (0.365) | 0.140 (0.195) | 0.045 (0.085) | 56.4 | 0.59 |

Calls a frame: T 100: L0 600, L3x 1; A 100: L0 700, L3x 1; S 100: L3x 1; T 500: L0 3000, L3x 1; A 500: L0 3500, L3x 1; S 500: L3x 1; T 2000: L0 12000, L3x 1; A 2000: L0 14000, L3x 1; S 2000: L3x 1
Marginal cost of a call (slope over the sizes): T L0 0.22 µs a call; A L0 0.23 µs a call
At N=2000, µs a batch: T L0 1.31, N 1.07, B 0.10, L3x 0.04; A L0 1.59, N 0.55, B 0.12, L3x 0.04; S N 0.14, B 0.07, L3x 0.02
B's recordings: T 100: 1, A 100: 1, S 100: 1, T 500: 1, A 500: 1, S 500: 1, T 2000: 1, A 2000: 1, S 2000: 1

#### rw-chrome-nvidia: DL1 through the library (DLG7) on nvidia turing (Chrome/158.0.0.0); sizes 100, 500, 2000; 300 timed frames after 60
checks: 63 ok, 0 failed

| Scene | N | L0 median (p95), ms | N median (p95), ms | B median (p95), ms | L3x median (p95), ms | the check, µs a frame | recording, ms |
|---|---|---|---|---|---|---|---|
| T | 100 | 0.160 (0.205) | 0.155 (0.265) | 0.075 (0.105) | 0.070 (0.090) | 9.6 | 0.27 |
| A | 100 | 0.180 (0.225) | 0.095 (0.130) | 0.070 (0.105) | 0.065 (0.085) | 9.4 | 0.17 |
| S | 100 | — | 0.075 (0.130) | 0.060 (0.100) | 0.050 (0.070) | 2.6 | 0.13 |
| T | 500 | 0.605 (0.785) | 0.475 (0.685) | 0.095 (0.145) | 0.065 (0.095) | 17.2 | 1.10 |
| A | 500 | 0.735 (0.925) | 0.275 (0.380) | 0.105 (0.145) | 0.070 (0.090) | 13.5 | 0.47 |
| S | 500 | — | 0.110 (0.140) | 0.075 (0.110) | 0.050 (0.070) | 13.1 | 0.13 |
| T | 2000 | 2.63 (2.88) | 2.10 (2.38) | 0.200 (0.275) | 0.075 (0.095) | 61.8 | 2.75 |
| A | 2000 | 3.07 (3.29) | 1.07 (1.24) | 0.240 (0.315) | 0.085 (0.125) | 57.6 | 1.27 |
| S | 2000 | — | 0.280 (0.355) | 0.140 (0.175) | 0.040 (0.075) | 57.2 | 0.41 |

Calls a frame: T 100: L0 600, L3x 1; A 100: L0 700, L3x 1; S 100: L3x 1; T 500: L0 3000, L3x 1; A 500: L0 3500, L3x 1; S 500: L3x 1; T 2000: L0 12000, L3x 1; A 2000: L0 14000, L3x 1; S 2000: L3x 1
Marginal cost of a call (slope over the sizes): T L0 0.22 µs a call; A L0 0.22 µs a call
At N=2000, µs a batch: T L0 1.32, N 1.05, B 0.10, L3x 0.04; A L0 1.53, N 0.54, B 0.12, L3x 0.04; S N 0.14, B 0.07, L3x 0.02
B's recordings: T 100: 1, A 100: 1, S 100: 1, T 500: 1, A 500: 1, S 500: 1, T 2000: 1, A 2000: 1, S 2000: 1

</details>

### DL2: the WebGPU rules, on a device (2026-12-13)

`dl2-rules.js`: 11 of 11 on Dawn with the AMD iGPU (`amd gcn-5`, D3D12 31.0.12002.1002) and the GTX 1650
(`nvidia turing`, D3D12 32.0.15.8183), and on Chrome 158 with the AMD iGPU. The device's own words:

| | Rule | Seen |
|---|---|---|
| B1 | After `executeBundles`, the state set before it is gone | "No pipeline set." on a draw relying on it; taken once set again |
| B2 | A bundle encoder has no `setViewport`, `setScissorRect`, `setBlendConstant`, `setStencilReference`, `beginOcclusionQuery`, `executeBundles` | All six absent |
| B3 | A bundle runs only in a pass of its formats | "Attachment state of renderBundles[0] ([RenderBundle]) is not compatible with [RenderPassEncoder (unlabeled)]." for another colour or depth format; taken with its own |
| B4 | A bundle inherits nothing | "No pipeline set." for a bundle drawing on the pass's pipeline |
| B5 | Read-only depth | "DepthReadOnly (0) of renderBundles[0] … is not compatible with DepthReadOnly (1) …" in a read-only pass; a read-only bundle is taken in a writable pass |
| B6 | Groups and buffers survive `setPipeline` | Two pipelines of one explicit layout drew from one `setBindGroup` |
| B7 | A negative `baseVertex` | `drawIndexed(3, 1, 0, -4, 0)` drew the triangle it names |
