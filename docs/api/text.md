# Text API Usage

`null-graph/text` draws text in a 3D scene at object scale: **hundreds of thousands of labels in one
draw call**, GPU-culled, crisp at any size, fillable from a Worker, and able to follow positions
only the GPU knows. Two systems share one atlas and one layout:

- **`TextSystem`** (§2–§4) draws **screen-space** labels: a constant size in pixels, anchored to a
  world point, optionally depth-tested at that point. Names over units, values over data points.
  Design: [`text-labels-design.md`](../text-labels-design.md).
- **`WorldTextSystem`** (§5) draws text **in the world**: a size in world units, on a plane in the
  scene or facing the camera. Signs, panels, cards. Design:
  [`text-world-design.md`](../text-world-design.md).

UI layout and paragraphs stay in the DOM.

## 1. A font atlas

```ts
import { FontAtlas } from 'null-graph/text';

// Zero setup, browser or Worker: any font the browser can draw, distance-transformed now.
const atlas = FontAtlas.fromCanvas(engine, { fontFamily: 'Inter, sans-serif', fontWeight: 600 });

// Best quality: msdf-atlas-gen output (MSDF / MTSDF / SDF), e.g.
//   msdf-atlas-gen -font Inter.ttf -type msdf -size 48 -pxrange 6 -imageout inter.png -json inter.json
const img = await createImageBitmap(await (await fetch('inter.png')).blob(),
    { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });   // the image is DATA, not colour
const msdf = FontAtlas.fromMSDF(engine, await (await fetch('inter.json')).json(), img);
```

`fromCanvas` needs `OffscreenCanvas`; in Node, load a pre-generated atlas with `fromMSDF` (pass raw
RGBA bytes as `{ data, width, height }`). The module ships no font data.

## 2. Labels

```ts
import { TextSystem } from 'null-graph/text';

const text = new TextSystem(engine, atlas, {
    maxLabels: 50_000,
    maxGlyphs: 500_000,
    depthTest: true,          // hide labels behind closer geometry (compared at the anchor)
    maxDistance: 400,         // cull labels farther than this from the eye
});
const batch = text.createDrawBatch(scenePass);          // put it LAST in its pass

text.setLabel(0, {
    text: 'Base Camp',
    position: [12, 4, -30],
    sizePx: 18,
    color: [1, 1, 1, 1],
    halo: { color: [0, 0, 0, 0.8], width: 2 },          // readable over anything
    offsetPx: [0, 12],                                  // nudge up 12 px on screen
    align: 'center', baseline: 'bottom',
});

// Per frame:
text.upload();                                          // dirty ranges only
engine.render([...vis.getComputeStages(), ...text.getComputeStages(), scenePass]);
```

Cheap updates without re-layout: `setLabelPosition(i, x, y, z)`, `setLabelHidden(i, hidden)`.
Layout options: `align` (`left`/`center`/`right`), `baseline` (`top`/`middle`/`alphabetic`/`bottom`),
`letterSpacing` and `maxWidth` (em, word wrap at spaces), `lineHeight` (multiple), `\n` for lines.

## 3. Labels that follow the GPU

Point labels at positions in any GPU buffer — the cull and draw read them there, so moving 50,000
agents costs the CPU nothing:

```ts
const text = new TextSystem(engine, atlas, {
    maxLabels: 50_000, maxGlyphs: 400_000,
    follow: { buffer: vis.instanceBuffer, strideFloats: 24, positionOffset: 12 },   // model translation
});
text.setLabel(i, { text: `unit ${i}`, follow: i, position: [0, 2.2, 0] });        // position = offset
```

## 4. From a Worker

`layoutText` is pure. Lay out in a Worker into flat records, transfer, adopt:

```ts
// worker
import { layoutText } from 'null-graph/text';
const n = layoutText(font, 'Hello', labelIndex, { align: 'center' }, glyphsU32, glyphsF32, offset).glyphs;

// main thread
text.setRawData(labelsF32, glyphsF32, glyphCount);     // adopted by reference; then text.upload()
```

`font` is anything implementing `LayoutFont` (glyph indices, advances, kerning, metrics) — a
`FontAtlas`, or a plain object built from the same atlas JSON. Records: label 12 floats
(`LABEL_FLOATS`), glyph 4 (`GLYPH_STRIDE`) — layouts in the design doc §4.

## 5. Text in the world

A `TextSystem` label keeps its size in pixels. `WorldTextSystem` draws text that belongs to the
scene: printed on a sign, a panel or a card at a size in world units. It shrinks with distance, is
foreshortened when seen at an angle, and is hidden, pixel by pixel, where something stands in front
of it. The atlas, the layout options and the one draw call are the same.

```ts
import { WorldTextSystem } from 'null-graph/text';

const signs = new WorldTextSystem(engine, atlas, {
    maxLabels: 2_000,
    maxGlyphs: 60_000,
    minPixels: 6,             // drop glyphs whose em would be under 6 px high on screen
});
signs.createDrawBatch(scenePass);                       // after the opaque scene, in the same pass

// Printed on a wall that faces +z.
signs.setLabel(0, {
    text: 'PLATFORM 2',
    position: [4, 2.5, -10],                            // the anchor: here the left end of the baseline
    right: [1, 0, 0], up: [0, 1, 0],                    // the text's +x and +y in the world
    size: 0.4,                                          // em height, world units
    lift: 0.005,                                        // off the wall, toward the reader
    halo: { color: [0, 0, 0, 1], width: 0.05 },         // em
});

// A name over a unit: it turns to face the camera, and still shrinks with distance.
signs.setLabel(1, { text: 'Scout', position: [0, 2.2, 0], size: 0.3, facing: 'camera', align: 'center' });

// Per frame:
signs.upload();                                         // dirty ranges only
engine.render([...signs.getComputeStages(), scenePass]);
```

- **`facing: 'plane'`** (the default) lays the text in the plane of `right` and `up`. They may be
  any length and need not be perpendicular: `right` is made a unit vector, and `up` is made
  perpendicular to it. The text is read from the side `right × up` points to (with the defaults,
  from +z). **From behind it is not drawn**: for a sign read from both sides, add a second label
  with `right` reversed.
- **`facing: 'camera'`** turns the text to face the camera, at its world size. `right` and `up` are
  not used.
- **`size`** is the em height in world units (default 0.25). **`halo.width`** is in em, so a halo
  keeps its proportion as the text nears and recedes, while the text is large enough on screen: see
  Halos in §6.
- **`lift`** moves the text along `right × up`, toward the reader, in world units. Text lying in the
  plane of the surface behind it fights that surface for depth, and how much of it survives depends
  on the GPU. A small lift (a few millimetres on a sign a few metres away) prints it whole.
- **Depth** is tested at every pixel of the text and never written. `depthTest: false` draws the
  text over everything.
- **`maxDistance`** culls labels whose anchor is farther from the eye. **`minPixels`** culls glyphs
  whose em would be smaller than that many pixels on screen (default 0: draw all), in pixels of the
  engine's canvas. The em is measured as the largest it could be where the glyph is, however it is
  turned, so no glyph is dropped while its em is that large; one seen at an angle, or facing the
  camera near the edge of a wide view, is kept a little longer.
- Cheap updates without re-layout: `setLabelPosition(i, x, y, z)`,
  `setLabelOrientation(i, right, up)`, `setLabelHidden(i, hidden)`.
- **`follow`** works as in §3: the label's `position` becomes an offset from the followed position.
- **From a Worker**, as §4: `setRawData(labels, glyphs, glyphCount)`, with 16 floats per label
  (`WORLD_LABEL_FLOATS`; the layout is the design doc's §4). Raw records are used as they are: write
  `right` and `up` as perpendicular unit vectors.

**Sharpness.** Facing the camera, an edge is antialiased over one pixel at any distance. Seen at an
angle, one estimate serves both directions of the text, so an edge is sharper across the
foreshortened direction and softer along the other: at 60° about 0.7–0.9 px and 1.5–1.6 px. The
atlas has one level, so text far smaller than it was rasterised cannot be filtered: once an em is
under `emSize / distanceRange` pixels (6 with `fromCanvas`'s defaults) it keeps its ink but loses its
antialiasing. That is what `minPixels` is for.

## 6. Notes

- **Scripts:** per-codepoint layout with kerning — Latin, Cyrillic, Greek, digits, CJK ideographs.
  No shaping, ligatures or right-to-left (Arabic, Devanagari… need a shaper).
- **Halos** are limited by the atlas's distance range: at most `distanceRange/2 · sizePx/emSize`
  pixels wide (for world text, `distanceRange / (2 · emSize)` em), less half a pixel. Use a larger
  `distanceRange` (or an MTSDF atlas) for wide outlines. For world text that half pixel matters as
  the text recedes: a halo thins once the em is small on screen and is gone where the text loses its
  antialiasing (with `fromCanvas`'s defaults a 0.05 em halo is whole while the em is 15 px or more,
  and none is drawn under 6 px).
- **Glyph capacity:** a label's text goes into a range of glyph records of its own. Text that fits
  the range stays in place. Text that does not gives the range back and takes the first free range
  that fits. When the free space is in pieces, the ranges are packed down and the moved records
  uploaded once (1.3.2). So `maxGlyphs` bounds the sum of each label's longest text since it last
  moved, not everything ever written. When no room is left, `setLabel` throws and the label keeps
  the text it had.
- One draw batch per system (it owns one cull). For a second view, use a second system.
- **Draw order inside a system is undefined.** The cull compacts visible glyphs with atomics, so
  overlapping labels blend in whatever order its threads finished. For labels that must read over
  the rest (a selection's details, a waypoint), give them a second small system with
  `depthTest: false`, created after the first so its batch draws later. Both systems can share
  one atlas and one follow buffer.
- **A `TextSystem` label's depth test uses the anchor's depth across the whole quad.** A label drawn
  below a ground-level anchor (negative `offsetPx` y) sits over nearer ground and is hidden. Raise
  the anchor, offset upward, or use a `depthTest: false` system. (World text is tested at every
  pixel.)
- **On a reversed engine** (1.3.6, [core](./core.md#a-reversed-depth-136)) both systems compare in their pass's convention,
  nearer-or-equal either way, and take the pass's depth format: a `depth32float` pass needs no option.
- **`destroy()`** releases the buffers and takes the batch out of its pass. Drop
  `getComputeStages()` from your sequence too.
- **Not yet:** decluttering (overlap removal), per-glyph colour, picking labels; for world text,
  labels that turn about one axis only, and plane labels drawn from both sides.

Executable reference: `test/text-gpu` (X1–X9 — position to the pixel, constant size, GPU cull = CPU
mirror, follow with zero CPU writes, depth test, halo, antialiasing, 600k glyphs in one draw) and
`test/text-world-gpu` (WX1–WX10 — glyphs on their projected world corners, perspective, GPU cull =
CPU mirror, depth at every pixel, facing, lift, halo in em and behind the fill, antialiasing near,
far and at an angle, follow, 200k glyphs in one draw).
