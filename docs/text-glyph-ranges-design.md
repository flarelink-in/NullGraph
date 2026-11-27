# Glyph ranges given back (NG-27, for 1.3.2): design

**Draft 1, 2026-11-27.** Asked by the user: "ok could u pick this request to … null-graph-requests.md the gylf-space one
also for the 1.3.2". The request is Axion's NG-27 (`D:/orion-realms/axion-engine/docs/null-graph-requests.md`, §9).
Written before any code. Nothing built.

| | |
|---|---|
| **Parent** | [`text-world-design.md`](./text-world-design.md): §2, the label store both text systems share; §9, cost and limits |
| **Release** | 1.3.2 (`dc29b63`, not tagged): this joins it |
| **Status** | **Decided 2026-11-27 by the user:** G1 A, ranges given back ("Give ranges back (Recommended)"); WT11's size lines 8,950 and 9,650 B ("8,950 / 9,650 B (Recommended)"). **Built** (Results) |

## 1. Purpose

**The request.** `LabelStore.placeGlyphs` (`src/extras/text/labelStore.ts:300`) works this way:
- a label whose new text fits its range is laid out there;
- one whose text does not fit takes a fresh range at `glyphCount`, the end, which only grows;
- the old range is cleared, and never used again.

So text that changes over time runs a face out, however few glyphs it holds at any one moment. Axion's 36 board rows,
rewritten as trains came and went, used up 1,024 glyphs within 9 s, while at most about 900 were ever needed at once.
Axion works around it by reserving each row's longest text, hidden, before writing the row.

**Asked, either of:**
- a cleared range given back: a free list a growing label takes from first (first fit), with neighbours merged; or,
  when the end is reached, the ranges compacted down;
- or a label's range sized by the caller, such as `reserveLabel(index, glyphs)`.

Either way, `maxGlyphs` would then mean "the most the labels hold", not "everything ever written".

## 2. Formal definition

**State:**
- **Slots** are the glyph records `[0, M)`, where M is `maxGlyphs`.
- **Ranges:** label i holds the range `R_i = [s_i, s_i + c_i)`. `c_i` is its capacity, and `n_i ≤ c_i` the glyphs it
  has written.
- **The foreign base** `B` is 0, or the `glyphCount` given to `setRawData`: records the store did not place, so it
  never moves or reuses them.
- **The free set** `F` is the part of `[B, M)` outside every range, kept as maximal blocks (neighbours merged).
- **The high-water mark** is `H = max(B, max over i of s_i + c_i)`. The cull visits `[0, H)`, and `glyphCount` is H.

**Invariants:**
- **G-I1, disjoint:** two labels' ranges never overlap, and every range lies in `[B, M)`.
- **G-I2, content:** the first `n_i` records of `R_i` are label i's glyphs, as `layoutText` wrote them. Every other
  record in `[B, H)` reads `GLYPH_NONE`.
- **G-I3, room:** `setLabel(i, text)` needing m glyphs succeeds if and only if `m ≤ c_i`, or the other labels'
  capacities plus m fit in `M − B`. A refusal changes nothing, as today, and names the room left.
- **G-I4, high-water:** `glyphCount` is H, so the cull's dispatch shrinks when the top range goes.

**Testable properties:**
- **P-G1, the request's case:** labels rewritten thousands of times with texts of varying length never refuse while
  the sum of their capacities fits. Before, they run out.
- **P-G2:** after any sequence of `setLabel`, G-I1, G-I2 and G-I4 hold, checked against a reference model.
- **P-G3:** a refusal comes exactly when G-I3 says, with the message naming the room left.
- **P-G4, on the device:** after rewrites that relocate labels and compact, the picture equals that of a fresh system
  given the same final texts.

## 3. Facts (read 2026-11-27)

- **A glyph record is four words:** the label's index, the glyph's id (`GLYPH_NONE` when cleared), x and y
  (`layout.ts:155`). A label record holds no glyph range, and the cull and draw read each glyph on its own
  (`textShaders.ts:95`, `worldTextShaders.ts:122`). So a record can move to another slot and still mean the same
  glyph.
- **Ranges live on the CPU only:** `[start, count, capacity]` per label (`labelStore.ts:68`). `upload()` writes the
  dirty span of records once.
- **The tests that pin today's behaviour:** WT4 (`test/text-world.test.mjs`, both systems) and S2
  (`test/text.test.mjs`):
  - "grows at the end" (no freed block fits there, so it still holds);
  - a refusal at 8 slots, for ranges of 2 and 4 and a new text of 3. Under G-I3 that case fits (2 + 4 freed, 4 + 3
    ≤ 8), so the test moves to G-I3's boundary.

## 4. Options

| Option | How | For | Against |
|---|---|---|---|
| **A. Ranges given back, compacted when fragmented (recommended)** | A label that outgrows its range gives it back to F, merged with free neighbours. It takes the first block of F that fits, in address order. If none fits but G-I3's sum does, every range slides down in address order (records copied, the moved span uploaded once), and the label takes the end | Transparent: every caller gains without a change, Axion's boards included. `maxGlyphs` bounds the sum of capacities | A compaction copies records, O(H) on the CPU and one upload. It happens only when F is fragmented and nearly full |
| B. A range the caller sizes, `reserveLabel(index, glyphs)` | A label's capacity is set ahead, so `setLabel` never outgrows it | Deterministic; nothing moves | New API. A caller must know each label's longest text, and one who does not still leaks |
| C. Both | A, plus `reserveLabel` to avoid moves | | More API than the request needs |

**Recommended: A.** What stays as it is:
- a text that fits its range stays in place, its tail cleared;
- a label's capacity is the longest text it has held since it last moved, so shrinking text keeps its range and does
  not churn;
- `setLabelHidden` keeps the range;
- `setRawData`'s records are never moved or reused.

The one change in behaviour: a label that outgrows its range may land in a freed block below H, not at H.

## 5. Tests, each seen failing first

| Test | What | Catches |
|---|---|---|
| TG1 | Both systems: 36 labels rewritten 5,000 times with texts of 5–25 glyphs, `maxGlyphs` 36 × 25. No refusal; `glyphCount` never above 900 | P-G1: the leak (today it refuses within a few hundred rewrites) |
| TG2 | Both systems: 3,000 random `setLabel` calls on 16 labels in a tight `maxGlyphs`, checked after each against a model (ranges, records, `glyphCount`, refusals) | P-G2, P-G3: overlap, stale records, a wrong high-water mark, refusing with room or accepting without |
| TG3 | A compaction moves each label's records exactly, and uploads the moved span once | A record lost or mixed in a move |
| WT4, S2 | Kept, with WT4's refusal moved to G-I3's boundary and a case added where a grown label takes a freed block below H | Today's behaviour, where it stays |
| TG4 | On the device (the world-text GPU suite, three hosts): rewrites that relocate and compact, then the picture compared with a fresh system's | P-G4: records moved on the CPU but not uploaded, or uploaded wrong |

## 6. Docs and release

- **`docs/api/text.md`,** "Glyph capacity": ranges are given back, and `maxGlyphs` bounds the sum of each label's
  longest text.
- **`text-world-design.md`'s §9** points here.
- **`release-1.3.2.md`** gains a section for NG-27.

One phase, one commit, validated alone in a temporary worktree.

## 7. Questions, decided

The user chose A. Built, it cost the text bundles about 345 B min+gzip, past WT11's lines; asked, the user raised them
to 8,950 B (`TextSystem` + `FontAtlas`) and 9,650 B (`WorldTextSystem` + `FontAtlas`).


- **G1. The allocator:** A, ranges given back and compacted when fragmented (recommended); B, `reserveLabel`; or C,
  both.

## Results (2026-11-27)

**Built,** in `src/extras/text/labelStore.ts`, for both systems. No API change.
- `release` gives a range back: its records cleared, merged with free neighbours on either side, or into the end,
  which lowers `glyphCount`.
- `take` finds the first free range that fits below `glyphCount`, else uses the end. When the end has no room it
  packs first: every range slides down in address order, the records are copied with `copyWithin`, and the span from
  the foreign base to the old top is marked for one upload.
- **The room is G-I3's:** a refusal names `M − B −` (the other labels' capacities), and changes nothing.
- `setRawData` makes its records the foreign base, which is never moved or reused.

**Tests,** each seen failing first on the old allocator:

| Test | Result |
|---|---|
| WT4, both systems | The refusal at G-I3's boundary (5 glyphs, room 4); the 3-glyph text that was refused now packs. A grown label takes a block merged from the right, and one merged from the left. The top range given back brings the mark down (14 to 12) |
| TG1 | 36 labels, 5,000 rewrites of 5–25 glyphs in 900 records: no refusal. The old allocator refused at rewrite 102, "only 7 of 900 remain" |
| TG2 | 3,000 rewrites of 16 labels in 240 records, against a model after each: 1,194 refusals and 15 packs, every one as the model says |
| TG3 | A pack moves each record word for word and uploads the moved span once. A pack whose moved records lie below every other change still uploads them |
| TG4, on the device | 600 rewrites (37 moves, 6 packs) draw what a fresh system draws, to the pixel. After a pack below every other change, the device draws every moved label |

**Seen failing,** mutants of `dist/text.js`:

| Mutant | Caught by |
|---|---|
| Neighbours never merged (left) | WT4 |
| A range given back is not cleared | WT4, TG2 |
| The mark never comes down | WT4, TG2 |
| Packing moves records but not the label's start | TG2 |
| The room leaves out the label's own range | WT4, TG1, TG2, TG3 |
| Packed records not uploaded | TG3 (only records 6–10 sent), and TG4 on the device (295 pixels) |

Two of these first survived. TG2's first form refused 1,890 of its 3,000 rewrites and never packed. Lengths that grow
through the run fixed that, and the test now requires 10 packs.

**Hosts:** the world-text suite 33/33 and the screen-text suite 9/9 (10/10 in Chrome), under Node/Dawn on the AMD
iGPU and the GTX 1650 and in Chrome on the AMD iGPU, with no WebGPU error.

**Sizes, min+gzip:** `TextSystem` + `FontAtlas` is 8,766 B (line 8,950 B), and `WorldTextSystem` + `FontAtlas` is
9,437 B (line 9,650 B).
