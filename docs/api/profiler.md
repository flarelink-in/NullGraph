# Profiler API Usage

The `null-graph/profiler` module wraps WebGPU **timestamp queries** so you can measure how long the
GPU actually spent on your work — not just how long the CPU took to submit it. It resolves the
device-side timestamps and hands you the elapsed milliseconds through a callback, which you can pipe
straight into a [debug-ui widget](./debug-ui.md). Since 1.3.1 it also times the passes and compute
stages you name, one by one.

```ts
import { GPUProfiler } from 'null-graph/profiler';
```

> **Requirement:** timestamp queries are an optional WebGPU feature. Since 1.3.1 `engine.init`
> enables `timestamp-query` wherever the adapter has it (`PROGRESSION_FEATURES`), and
> `engine.capabilities.timestampQuery` says whether it did. Before 1.3.1 you asked for it with
> `desiredFeatures: ['timestamp-query']`, which still works. On an adopted device, the device's owner
> decides.
>
> **Without the feature the profiler does nothing** (1.3.1): it creates no query set, `begin`, `end`
> and `track` return at once, and `profiler.supported` is `false`. Before 1.3.1 its constructor
> raised a validation error there.

---

## `GPUProfiler`

```ts
const profiler = new GPUProfiler(engine.device);

function frame() {
    profiler.begin(); // opens a timestamp-writing scope for this frame

    engine.render();

    // Resolve last frame's timestamps; the callback gets elapsed GPU time in ms
    profiler.end((gpuTimeMs) => {
        perfWidget.updateMetrics(cpuMs, gpuTimeMs);
    });

    requestAnimationFrame(frame);
}
```

| Member | Description |
|---|---|
| `new GPUProfiler(device, { maxTracked? })` | Allocates the timestamp query set and resolve buffers: two queries for the frame and (1.3.1) two for each of up to `maxTracked` nodes (default 16). Nothing without `timestamp-query`. |
| `supported` | (1.3.1) Whether the device has `timestamp-query`. When `false`, every method does nothing. |
| `begin()` | Marks the start of a measured scope for the current frame. |
| `track(node, label)` | (1.3.1) Time a `RenderPassNode` or a `ComputeStageNode`: its `timestampWrites` get a pair of this profiler's queries. Refused for a node tracked already, and past `maxTracked`. |
| `untrack(node)` | (1.3.1) Stop timing a node; its `timestampWrites` are cleared. True when it was tracked. |
| `end(onUpdate, onTracked?)` | Resolves the timestamps and invokes `onUpdate(gpuTimeMs)` when the GPU results are ready, and (1.3.1) `onTracked(timings)` with each tracked node's time. |

Because GPU results are read back asynchronously, the value delivered to `onUpdate` typically
reflects a frame or two earlier — which is exactly what you want for a smooth, non-blocking HUD.
While a read is pending, `begin()` and `end()` do nothing.
If the device is destroyed or lost while a read is pending, that read is dropped: `onUpdate` is
not called for it, and nothing is thrown.
Combine `gpuTimeMs` with a CPU-side `performance.now()` delta around your submission code to see
both halves of the frame budget at once.

## Timing passes and stages (1.3.1)

```ts
profiler.track(scenePass, 'scene');
profiler.track(cullStage, 'cull');

function frame() {
    profiler.begin();
    engine.render([cullStage, scenePass, ...post.getPassSequence()]);
    profiler.end(
        (frameMs) => hud.set('GPU', frameMs),
        (timings) => { for (const { label, ms } of timings) hud.set(label, ms ?? '—'); },
    );
    requestAnimationFrame(frame);
}
```

- **`timings`** lists every tracked node in track order, `{ label, ms }`. `ms` is `null` for a node
  that did not run in the frame read: a disabled stage, a pass left out of the sequence. Its queries
  then hold an earlier frame's timestamps, or none, and a pair outside the frame's own pair is not
  reported as this frame's.
- **A timed compute stage runs in a compute pass of its own.** Consecutive stages otherwise share
  one compute pass, and timestamps time a whole pass; the engine splits the pass before and after a
  timed stage, so its time is its alone. That split costs a pass boundary, so track the stages you
  are measuring, not every stage.
- **The nodes are yours.** `track` writes the node's public `timestampWrites`; you may set them
  yourself instead, from a query set of your own (`RenderPassNode.timestampWrites`,
  `ComputeStageNode.timestampWrites`), and the engine passes them to the pass that runs the node.
- **Precision is the implementation's.** Timestamps may be rounded, so a small pass can read 0 ms.
  Measured here: Dawn under Node rounds to 65.536 µs (a stage read 0.720896 ms, 11 steps); Chrome
  has been measured at 100 µs steps, and with `--enable-unsafe-webgpu`, as the repository's GPU
  checks run it, finer than a microsecond (a one-triangle pass read 0.24 µs). Time work that lasts
  a few milliseconds, or repeat it inside one pass.
