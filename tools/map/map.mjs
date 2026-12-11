// Maps of a city fixture's layout, from above: the final ground (the game's stamps, the pads and the lanes' beds),
// shaded with contours, then reserves, roads, lanes, buildings with their pads and approaches, props and sites. One
// overview, then one close map for each village (a cluster of lanes and their buildings). CPU only; the heights are
// read with the terrain's public sampleHeight, split over workers. Output: tools/map/out/<name>/ (ignored by git).
//
//   npm run map -- winding|street|random:<n> [--site <0-5>] [--px <m>] [--zoom <m>] [--out <dir>] [--workers <n>]
//
// See tools/map/README.md.

import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { mkdirSync, statSync, readdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { disc, image, line, outline, png, polygon, shade } from './raster.mjs';

const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, '..', '..');
const imp = p => import(pathToFileURL(join(root, p)).href);
const city = await imp('dist/city.js'), T = await imp('dist/terrain.js');
const F = await imp('test/fixtures/city-fixtures.mjs'), S = await imp('test/fixtures/city-shapes.mjs');

/** A fixture by name, and the anchor whose frame the map is drawn in. */
function fixtureOf(spec, site) {
    const m = /^random:(\d+)$/.exec(spec);
    if (m) { const fx = S.randomFixture(Number(m[1])); return { fx, origin: fx.origin }; }
    if (spec === 'winding' || spec === 'street') {
        const origin = F.SITES[site];
        if (!origin) throw new Error(`--site ${site}: the fixtures have sites 0 to ${F.SITES.length - 1}`);
        return { fx: spec === 'winding' ? F.windingFixture([origin]) : F.streetFixture([origin]), origin };
    }
    throw new Error(`unknown fixture '${spec}': winding, street or random:<n>`);
}

/** The final ground's height at (x, z) metres in the origin's frame. */
function heightAt(fx, origin, stamps) {
    const L = fx.L;
    return (x, z) => {
        const cx = Math.floor(x / L), cz = Math.floor(z / L);
        return T.sampleHeight(fx.groundRecipe, fx.seed, stamps, { x: origin.x + BigInt(cx), z: origin.z + BigInt(cz) }, x - cx * L, z - cz * L);
    };
}

// ---------------------------------------------------------------------------------------------------------------
// workers: each builds the fixture and its layout, and reads the heights of the rows it is given

function work() {
    const { spec, site, view, rows } = workerData;
    const { fx, origin } = fixtureOf(spec, site), layout = F.makeLayout(city, fx), h = heightAt(fx, origin, F.joinedStamps(fx, layout));
    const out = new Float64Array((rows[1] - rows[0]) * view.w);
    for (let r = rows[0]; r < rows[1]; r++) for (let c = 0; c < view.w; c++) out[(r - rows[0]) * view.w + c] = h(view.x0 + (c + 0.5) * view.px, view.z0 + (r + 0.5) * view.px);
    parentPort.postMessage(out, [out.buffer]);
}

async function heights(spec, site, view, workers) {
    const parts = Math.min(workers, view.h), out = new Float64Array(view.w * view.h), jobs = [];
    for (let k = 0; k < parts; k++) {
        const rows = [Math.floor((k * view.h) / parts), Math.floor(((k + 1) * view.h) / parts)];
        jobs.push(new Promise((ok, fail) => {
            const w = new Worker(fileURLToPath(import.meta.url), { workerData: { spec, site, view: { w: view.w, x0: view.x0, z0: view.z0, px: view.px }, rows } });
            w.once('message', a => { out.set(a, rows[0] * view.w); ok(); w.terminate(); });
            w.once('error', fail);
        }));
    }
    await Promise.all(jobs);
    return out;
}

// ---------------------------------------------------------------------------------------------------------------
// the records, in the origin's frame

function gather(fx, origin, layout, box) {
    const L = fx.L, cols = [];
    for (let z = Math.floor(box[1] / L) - 1; z <= Math.floor(box[3] / L) + 1; z++) for (let x = Math.floor(box[0] / L) - 1; x <= Math.floor(box[2] / L) + 1; x++) cols.push({ x: origin.x + BigInt(x), z: origin.z + BigInt(z) });
    const buildings = [], props = [], lanes = [];
    for (const c of cols) {
        const cell = layout.cell(c), ox = Number(c.x - origin.x) * L, oz = Number(c.z - origin.z) * L;
        for (const b of cell.buildings) buildings.push({ b, s: S.shapesOf(fx, b, c, origin) });
        for (const p of cell.props) props.push({ x: p.x + ox, z: p.z + oz, kind: p.kind });
        for (const l of cell.lanes) {
            const xz = [];
            for (let i = 0; i < l.points.length; i += 3) xz.push(l.points[i] + ox, l.points[i + 2] + oz);
            const rule = fx.recipe.lanes.find(r => r.id === l.key.lane.rule);
            lanes.push({ l, xz, width: rule.width, bed: l.width });
        }
    }
    return { cols, buildings, props, lanes };
}

/** A point at s along a road, in the origin's frame. */
function along(pieces, L, origin, s) {
    for (const p of pieces) {
        const n = p.points.length / 3, v = (s - p.from) / p.step;
        if (v < 0 || v > n - 1) continue;
        const i = Math.min(Math.floor(v), n - 2), f = v - i, P = p.points, ox = Number(p.anchor.x - origin.x) * L, oz = Number(p.anchor.z - origin.z) * L;
        return [P[3 * i] + f * (P[3 * i + 3] - P[3 * i]) + ox, P[3 * i + 2] + f * (P[3 * i + 5] - P[3 * i + 2]) + oz];
    }
    return null;
}

/** Villages: lanes whose starts lie within `link` metres of each other, with the box of their points. */
function villages(lanes, link) {
    const groups = [];
    for (const ln of lanes) {
        const near = groups.filter(g => g.lanes.some(o => Math.hypot(o.xz[0] - ln.xz[0], o.xz[1] - ln.xz[1]) < link));
        const g = near.length ? near[0] : { lanes: [] };
        if (!near.length) groups.push(g);
        for (const o of near.slice(1)) { g.lanes.push(...o.lanes); groups.splice(groups.indexOf(o), 1); }
        g.lanes.push(ln);
    }
    return groups.map(g => {
        const b = [Infinity, Infinity, -Infinity, -Infinity];
        for (const ln of g.lanes) for (let i = 0; i < ln.xz.length; i += 2) { b[0] = Math.min(b[0], ln.xz[i]); b[1] = Math.min(b[1], ln.xz[i + 1]); b[2] = Math.max(b[2], ln.xz[i]); b[3] = Math.max(b[3], ln.xz[i + 1]); }
        return { lanes: g.lanes, box: b };
    }).sort((a, b) => a.box[0] - b.box[0] || a.box[1] - b.box[1]);
}

// ---------------------------------------------------------------------------------------------------------------
// drawing

const KIND = [[181, 82, 59], [122, 46, 46], [224, 160, 64], [96, 112, 168], [150, 90, 160], [70, 140, 140]];
const PROP = [[40, 40, 40], [34, 84, 40], [90, 90, 120], [20, 60, 20], [120, 70, 40]];
const ROAD = [82, 82, 82], LANE = [196, 168, 118], BED = [214, 196, 160], RESERVE = [200, 40, 40], PAD = [232, 226, 210], PATH = [210, 206, 196], SITE = [255, 255, 255];

function draw(img, fx, origin, pieces, rec, closeUp) {
    const L = fx.L;
    for (const r of fx.reserves.filter(r => r.anchor.x === origin.x && r.anchor.z === origin.z)) {
        const sh = r.shape;
        if (sh.kind === 'disc') { disc(img, sh.x, sh.z, sh.radius + r.gap, RESERVE, 0.25); disc(img, sh.x, sh.z, sh.radius, RESERVE, 0.45); }
        else if (sh.kind === 'rect') { const P = S.rectPoly(sh.x, sh.z, sh.axis[0], sh.axis[1], sh.half[0], sh.half[1]).flat(); polygon(img, P, RESERVE, 0.45); outline(img, P, RESERVE); }
        else line(img, sh.points.flatMap(p => [p.x, p.z]), sh.width / 2 + r.gap, RESERVE, 0.4);
    }
    for (const ln of rec.lanes) line(img, ln.xz, ln.bed / 2, BED);
    for (const p of pieces) {
        const ox = Number(p.anchor.x - origin.x) * L, oz = Number(p.anchor.z - origin.z) * L, xz = [];
        for (let i = 0; i < p.points.length; i += 3) xz.push(p.points[i] + ox, p.points[i + 2] + oz);
        line(img, xz, p.width / 2, ROAD);
    }
    for (const ln of rec.lanes) line(img, ln.xz, ln.width / 2, LANE);
    for (const { b, s } of rec.buildings) {
        if (closeUp) { polygon(img, s.pad.flat(), PAD, 0.5); polygon(img, s.path.flat(), PATH, 0.9); }
        polygon(img, s.box.flat(), KIND[b.kind % KIND.length]);
        if (closeUp) outline(img, s.box.flat(), [40, 30, 25], img.px * 0.5);
    }
    for (const p of rec.props) {
        const r = fx.recipe.props[p.kind].radius;
        if (closeUp || r >= img.px / 2) disc(img, p.x, p.z, Math.max(r, img.px * 0.6), PROP[p.kind % PROP.length], closeUp ? 1 : 0.5);
    }
    for (const ln of rec.lanes) disc(img, ln.xz[0], ln.xz[1], Math.max(1.5, img.px * 1.5), [250, 240, 200]);
    for (const pl of (fx.places ?? []).filter(p => p.anchor.x === origin.x && p.anchor.z === origin.z)) {
        const at = along(pieces.filter(p => p.id === pl.site.road), L, origin, pl.site.s);
        if (at) { disc(img, at[0], at[1], Math.max(6, 5 * img.px), SITE, 0.9); disc(img, at[0], at[1], Math.max(3, 2.5 * img.px), [30, 30, 30]); }
    }
}

async function render(name, spec, site, fx, origin, layout, pieces, box, px, workers, closeUp) {
    const w = Math.ceil((box[2] - box[0]) / px), h = Math.ceil((box[3] - box[1]) / px);
    const img = image(w, h, box[0], box[1], px), t0 = performance.now();
    const g = await heights(spec, site, img, workers), t1 = performance.now();
    const range = shade(img, g);
    const rec = gather(fx, origin, layout, box);
    const inBox = (x, z) => x >= box[0] && x <= box[2] && z >= box[1] && z <= box[3];
    draw(img, fx, origin, pieces, rec, closeUp);
    return {
        name, png: png(img), size: [w, h], px, box, ground: [range.lo, range.hi], readMs: Math.round(t1 - t0),
        counts: {
            buildings: rec.buildings.filter(x => inBox(x.s.cx, x.s.cz)).length,
            onLanes: rec.buildings.filter(x => x.b.key.road.lane && inBox(x.s.cx, x.s.cz)).length,
            props: rec.props.filter(p => inBox(p.x, p.z)).length,
            lanes: rec.lanes.filter(l => inBox(l.xz[0], l.xz[1])).length,
        },
    };
}

// ---------------------------------------------------------------------------------------------------------------

function args(argv) {
    const o = { spec: undefined, site: 0, px: undefined, zoom: undefined, out: undefined, workers: Math.max(1, availableParallelism() - 1) };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i], v = () => { if (i + 1 >= argv.length) throw new Error(`${a} needs a value`); return argv[++i]; };
        if (a === '--site') o.site = Number(v());
        else if (a === '--px') o.px = Number(v());
        else if (a === '--zoom') o.zoom = Number(v());
        else if (a === '--out') o.out = v();
        else if (a === '--workers') o.workers = Number(v());
        else if (a.startsWith('--')) throw new Error(`unknown option ${a}`);
        else o.spec = a;
    }
    if (!o.spec) throw new Error('usage: npm run map -- winding|street|random:<n> [--site <0-5>] [--px <m>] [--zoom <m>] [--out <dir>] [--workers <n>]');
    return o;
}

/** The newest file time under a folder. */
const newest = d => readdirSync(d, { withFileTypes: true }).reduce((t, e) => Math.max(t, e.isDirectory() ? newest(join(d, e.name)) : statSync(join(d, e.name)).mtimeMs), 0);

async function main() {
    const o = args(process.argv.slice(2));
    if (newest(join(root, 'src', 'extras', 'city')) > statSync(join(root, 'dist', 'city.js')).mtimeMs) throw new Error('dist/city.js is older than src/extras/city: npm run build:lib');
    const { fx, origin } = fixtureOf(o.spec, o.site), L = fx.L, t0 = performance.now();
    const layout = F.makeLayout(city, fx);
    const pieces = fx.lines.flatMap(({ line: ln, resample }) => city.roadFromPolyline(ln, resample === undefined ? undefined : { resample }).pieces).filter(p => p.anchor.x === origin.x && p.anchor.z === origin.z);
    // the overview: every road of the anchor, with a margin
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of pieces) for (let i = 0; i < p.points.length; i += 3) { box[0] = Math.min(box[0], p.points[i]); box[1] = Math.min(box[1], p.points[i + 2]); box[2] = Math.max(box[2], p.points[i]); box[3] = Math.max(box[3], p.points[i + 2]); }
    const margin = Math.min(150, L / 2);
    box[0] -= margin; box[1] -= margin; box[2] += margin; box[3] += margin;
    const px = o.px ?? Math.max(0.25, Math.ceil((Math.max(box[2] - box[0], box[3] - box[1]) / 1400) * 4) / 4);
    const name = o.spec.replace(':', '-') + (o.spec.startsWith('random') ? '' : `-site${o.site}`);
    const out = resolve(o.out ?? join(here, 'out', name));
    mkdirSync(out, { recursive: true });
    const maps = [await render('overview', o.spec, o.site, fx, origin, layout, pieces, box, px, o.workers, false)];
    // a close map for each village; or, with no lanes, the overview's middle
    const all = gather(fx, origin, layout, box), groups = villages(all.lanes, Math.max(150, fx.recipe.lanes?.[0]?.length ?? 0));
    // with no lanes, the 400 m square round the building with the most others within 200 m
    const dense = () => {
        const B = all.buildings.map(x => [x.s.cx, x.s.cz]);
        let best = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], most = -1;
        for (const [x, z] of B) { const k = B.filter(([u, v]) => Math.abs(u - x) < 200 && Math.abs(v - z) < 200).length; if (k > most) { most = k; best = [x, z]; } }
        return [best[0] - 200, best[1] - 200, best[0] + 200, best[1] + 200];
    };
    const close = groups.length ? groups.map(g => [g.box[0] - 60, g.box[1] - 60, g.box[2] + 60, g.box[3] + 60]) : [dense()];
    for (let i = 0; i < close.length; i++) {
        const b = close[i], zpx = o.zoom ?? Math.max(0.25, Math.ceil((Math.max(b[2] - b[0], b[3] - b[1]) / 1400) * 8) / 8);
        maps.push(await render(groups.length ? `village-${i + 1}` : 'close', o.spec, o.site, fx, origin, layout, pieces, b, zpx, o.workers, true));
    }
    for (const m of maps) writeFileSync(join(out, `${m.name}.png`), m.png);
    const report = {
        fixture: fx.name, spec: o.spec, origin: { x: String(origin.x), z: String(origin.z) }, cellSize: L, seed: fx.seed,
        ms: Math.round(performance.now() - t0), heights: layout.stats.heights, villages: groups.length,
        maps: maps.map(({ png: _, ...m }) => m),
    };
    writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    writeFileSync(join(out, 'index.html'), page(report));
    for (const m of report.maps) console.log(`${m.name}: ${m.size[0]} × ${m.size[1]} px at ${m.px} m, ground ${m.ground[0].toFixed(1)}–${m.ground[1].toFixed(1)} m; ${m.counts.buildings} buildings (${m.counts.onLanes} on lanes), ${m.counts.lanes} lanes, ${m.counts.props} props; heights ${(m.readMs / 1000).toFixed(1)} s`);
    console.log(`${out} (${(report.ms / 1000).toFixed(1)} s)`);
}

function page(r) {
    const sw = c => `<span style="display:inline-block;width:12px;height:12px;background:rgb(${c});vertical-align:middle;margin:0 4px 0 12px"></span>`;
    const legend = [[ROAD, 'game road'], [LANE, 'lane'], [BED, "lane's bed"], ...KIND.slice(0, r.fixture === 'street' ? 2 : 3).map((c, i) => [c, `building, kind ${i}`]), [PAD, 'pad'], [PATH, 'approach'], [RESERVE, 'reserve'], [SITE, 'site'], [[250, 240, 200], "lane's start"]];
    return `<!DOCTYPE html><meta charset="utf-8"><title>${r.fixture}: city map</title>
<style>body{font:14px system-ui,sans-serif;margin:24px;background:#f4f2ee;color:#222}img{max-width:100%;border:1px solid #bbb;image-rendering:pixelated}figure{margin:0 0 28px}</style>
<h1>${r.fixture} at (${r.origin.x}, ${r.origin.z})</h1>
<p>Cells of ${r.cellSize} m. x runs right and z down. The ground is the final ground: the game's stamps, the pads and the lanes' beds; contours every 2 m and 10 m. ${r.villages} villages.</p>
<p>${legend.map(([c, t]) => sw(c) + t).join('')}</p>
${r.maps.map(m => `<figure><img src="${m.name}.png"><figcaption><b>${m.name}</b>: ${m.size[0]} × ${m.size[1]} px at ${m.px} m a pixel; ${m.counts.buildings} buildings (${m.counts.onLanes} on lanes), ${m.counts.lanes} lanes, ${m.counts.props} props; ground ${m.ground[0].toFixed(1)}–${m.ground[1].toFixed(1)} m</figcaption></figure>`).join('\n')}
`;
}

if (isMainThread) await main();
else work();
