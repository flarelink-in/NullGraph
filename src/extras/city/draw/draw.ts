// CityDraw (docs/city-district-design.md §6.11, G3): the districts' boxes drawn on the GPU. A column's boxes are rows in
// pages of 256, relative to the column's corner; each frame three compute stages cull the pages and rows against the
// camera (and the shadow cascades), scan each view's counts, and write each view's list of survivors and its indirect
// arguments; one unit cube
// is drawn once a survivor, its corners from the vertex index, its look from the game's facade. A rebase writes one
// uniform: the columns' offsets from the camera's cell. Rows are never rewritten (CS3's finding 5).

import type { ComputeStageNode, NullGraph, RenderBatch, RenderPassNode } from '../../../core';
import type { ShadowSystem } from '../../shadows/ShadowSystem';
import { SHADOW_SAMPLING_WGSL, SHADOW_STRUCTS_WGSL, buildShadowBindingsWGSL } from '../../shadows/shadowShaders';
import type { Column } from '../../terrain/types';
import type { Box, Pillar, Slab } from '../district/types';
import { CITY_PAGE_BYTES, CITY_PAGE_ROWS, CITY_ROW_BYTES, isCellSize, packBoxes, type CityRows } from './pack';
import { DEFAULT_FACADE, FACADE_SIGNATURE, casterWGSL, colorWGSL, cullWGSL, scanWGSL, scatterWGSL, uniformBytes } from './shaders';

export interface CityDrawOptions {
    /** The terrain's L, metres: a power of two from 64 to 65,536. A column's boxes are given in its frame. */
    readonly cellSize: number;
    /**
     * Rows the draw holds: a multiple of 256 from 256 to 4,194,304 (262,144: 8 MiB of rows, 1 MiB for each view's
     * list). A column takes whole pages of 256, so the last page of each is partly empty.
     */
    readonly maxBoxes?: number;
    /** Columns held at once, 1 to 256 (64). A column with no boxes holds nothing. */
    readonly maxColumns?: number;
    /** Metres a storey, for the facade's floors: above 0, at most 100 (3.5). */
    readonly storey?: number;
    /** The game's look (§6.11): cityFacade, and its own bindings. Default: daylight walls, windows and roofs (Q18). */
    readonly facade?: CityFacade;
    /**
     * Receive this system's cascades: the colour shader then defines fn cityShadow(p: vec3f) -> f32 from them (1 lit,
     * 0 shadowed), which the default facade uses and a game's may call. Without it, cityShadow returns 1. The system's
     * update(camera) and passes are the app's, as for any receiver. Casting is casters()'s.
     */
    readonly shadows?: ShadowSystem;
    /** false: the stages keep every live row of a shown column, in every view; for checks (true). */
    readonly cull?: boolean;
    /** The pass's color format, when it is not the engine's screen. */
    readonly targetFormat?: GPUTextureFormat;
    /** As the pass's. */
    readonly depthFormat?: GPUTextureFormat;
    /**
     * 'position': write each pixel's position relative to the camera's cell, and its row plus 1, to an rgba32float
     * target, for the GPU suite's check.
     */
    readonly debug?: 'position';
}

/**
 * The game's look (§6.11), as TerrainDraw's material (NG-28): declarations go at `group`, in `bindings` or `wgsl`; each
 * stays in the pipeline's layout whether cityFacade reads it or not, and `entries` gives each one's resource. They are
 * bound once, at create, and stay the caller's. The casters run no facade. Names the draw's WGSL takes: Camera, camera,
 * Row, Page, CityU, U, rows, pages, list, BoxVertex, boxVertex, Out, vs_main, fs_main, and the shadow chunks'.
 */
export interface CityFacade {
    /**
     * WGSL defining fn cityFacade(f: CityFacadeIn) -> vec3f. CityFacadeIn's members: p (the position, relative to the
     * camera's cell), n (the outward normal), local (metres in the box: along u from its middle, up from its base,
     * along v from its middle), half (its half extents along u, up and v), face (0 +u, 1 up, 2 +v, 3 −u, 4 down, 5 −v),
     * style, part, seed (its low 16 bits), storey. It may call fn cityShadow(p: vec3f) -> f32 and
     * fn cityHash(a: u32, b: u32, c: u32) -> f32 (in [0, 1)).
     */
    readonly wgsl: string;
    /** WGSL emitted as it is before `wgsl`: the declarations at `group`, and their structs. */
    readonly bindings?: string;
    /** A resource for each binding declared at `group`, no more and no fewer. */
    readonly entries?: readonly GPUBindGroupEntry[];
    /** The declarations' bind group, 2 to device.limits.maxBindGroups − 1 (2). Groups 0 and 1 are the draw's. */
    readonly group?: number;
}

/** What the draw holds: columns and their boxes, pages in use, and the high water mark the stages cover. */
export interface CityDrawStats { columns: number; boxes: number; pages: number; highWater: number }

/** The survivors each view drew at the last frame the stages ran: the camera's, then each cascade's. */
export interface CityDrawn { readonly color: number; readonly casters: readonly number[] }

/** Views the cull serves: the camera and up to four cascades. */
const VIEWS = 5;
/** Bytes of a drawIndexedIndirect record. */
const ARGS = 20;
/** A column whose offset from the camera's cell passes this, metres, is not drawn that frame. */
const FAR = 16777216;

const ATLAS_REFUSED = (who: string) => `${who} uses the shadow atlas (atlasSize); the city casts into and receives the cascades only, so give it a ShadowSystem without atlasSize.`;

/**
 * A facade's own bindings, checked before anything compiles, as TerrainDraw's material's (NG-28): comments removed,
 * every @group in its WGSL must be its group, and its entries must bind exactly the bindings it declares. Returns the
 * references that keep each declaration in the auto layout (`&` for a buffer), or null for none.
 */
function facadeBindings(m: CityFacade | undefined, maxBindGroups: number): { group: number; entries: readonly GPUBindGroupEntry[]; keep: string } | null {
    const g = m?.group ?? 2, top = maxBindGroups - 1, no = (why: string): never => { throw new RangeError(`CityDraw: facade${why}`); };
    if (!(Number.isInteger(g) && g >= 2 && g <= top)) no(`.group ${g} must be a whole number from 2 to ${top} (device.limits.maxBindGroups − 1): groups 0 and 1 are the draw's.`);
    const code = `${m?.bindings ?? ''}\n${m?.wgsl ?? ''}`.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ' ');
    for (const [, n] of code.matchAll(/@group\s*\(\s*([^)]*?)\s*\)/g)) if (+n !== g) no(` declares @group(${n}); its bindings must be at group ${g} (facade.group).`);
    const decls = [...code.matchAll(/@(group|binding)\s*\(\s*(\d+)\s*\)\s*@(?:group|binding)\s*\(\s*(\d+)\s*\)\s*var\s*(<[^>]*>)?\s*(\w+)/g)]
        .map(d => ({ binding: +d[d[1] === 'group' ? 3 : 2], ref: (d[4] ? '&' : '') + d[5] }));
    const entries = m?.entries ?? [];
    if (!Array.isArray(entries)) no('.entries must be an array of GPUBindGroupEntry.');
    const want = decls.map(d => d.binding).sort((a, b) => a - b), got = entries.map(e => e.binding).sort((a, b) => a - b);
    if (want.length && !got.length) no(` declares bindings ${want.join(', ')} at group ${g} but gives no entries.`);
    if (got.length && !want.length) no(` gives entries but declares no binding at group ${g}.`);
    if (want.join() !== got.join()) no(`.entries bind ${got.join(', ')}; its declarations at group ${g} are ${want.join(', ')}.`);
    return decls.length ? { group: g, entries, keep: `if (false) { ${decls.map(d => `_ = ${d.ref};`).join(' ')} }` } : null;
}

const isColumn = (c: unknown): c is Column => c !== null && typeof c === 'object' && typeof (c as Column).x === 'bigint' && typeof (c as Column).z === 'bigint';

/** Rows given packed (a worker's packBoxes), checked for their shape and their pages' live counts. */
function checkRows(r: CityRows, L: number): CityRows {
    const no = (why: string): never => { throw new RangeError(`CityDraw.setColumn: ${why}`); };
    if (r === null || typeof r !== 'object') no('boxes must be an array of Box records, or packBoxes\' CityRows.');
    if (r.cellSize !== L) no(`the rows were packed for cellSize ${r.cellSize}; this draw's is ${L}.`);
    if (!(Number.isInteger(r.count) && r.count >= 0)) no(`the rows' count ${r.count} is not a whole number.`);
    const pages = Math.ceil(r.count / CITY_PAGE_ROWS);
    if (!(r.rows instanceof ArrayBuffer) || r.rows.byteLength !== r.count * CITY_ROW_BYTES) no(`rows must be an ArrayBuffer of count × ${CITY_ROW_BYTES} = ${r.count * CITY_ROW_BYTES} bytes.`);
    if (!(r.pages instanceof ArrayBuffer) || r.pages.byteLength !== pages * CITY_PAGE_BYTES) no(`pages must be an ArrayBuffer of ${pages} × ${CITY_PAGE_BYTES} = ${pages * CITY_PAGE_BYTES} bytes.`);
    const pv = new DataView(r.pages);
    for (let p = 0; p < pages; p++) {
        const live = pv.getUint32(p * CITY_PAGE_BYTES + 28, true), want = Math.min(CITY_PAGE_ROWS, r.count - p * CITY_PAGE_ROWS);
        if (live !== want) no(`page ${p} holds ${live} rows; a count of ${r.count} gives it ${want}.`);
    }
    return r;
}

/** A held column: its slot in the uniform, its pages in its rows' order, and its boxes. */
interface Held { readonly column: Column; readonly slot: number; readonly pages: readonly number[]; readonly count: number }

/** The draw's GPU objects, made in create once every check has passed. */
interface Parts {
    readonly rows: GPUBuffer; readonly pages: GPUBuffer; readonly ubo: GPUBuffer; readonly bits: GPUBuffer; readonly counts: GPUBuffer;
    readonly lists: GPUBuffer[]; readonly args: GPUBuffer; readonly cube: GPUBuffer; readonly owned: GPUBuffer[];
}

export class CityDraw {
    /**
     * The colour batch, in its pass's `batches`: an engine may move it within that array to order it among its own. Its
     * pipeline, buffers and bind groups are the draw's, and destroy() removes it.
     */
    readonly batch: RenderBatch;
    /**
     * The cull, the scan and the scatter. The app runs them every frame before the passes that draw the city, after the
     * cameras are written (shadows.update(camera) included): `engine.render([...draw.stages, ...passes])`. destroy()
     * disables them.
     */
    readonly stages: readonly ComputeStageNode[];
    readonly stats: CityDrawStats = { columns: 0, boxes: 0, pages: 0, highWater: 0 };
    private readonly held = new Map<string, Held>();
    private readonly used: Uint8Array;
    private readonly freeSlots: number[] = [];
    /** The pages buffer as the GPU has it, and the uniform. */
    private readonly mirror: ArrayBuffer;
    private readonly uniform: ArrayBuffer;
    private cell = { x: 0n, y: 0n, z: 0n };
    private views = 1;
    private destroyed = false;
    private casting: { shadows: ShadowSystem; batches: { pass: RenderPassNode; batch: RenderBatch }[]; ready: Promise<void> } | null = null;

    private constructor(private readonly engine: NullGraph, private readonly pass: RenderPassNode, batch: RenderBatch,
        private readonly cullStage: ComputeStageNode, private readonly scanStage: ComputeStageNode, private readonly scatterStage: ComputeStageNode, private readonly parts: Parts,
        private readonly L: number, private readonly maxBoxes: number, private readonly maxColumns: number, private readonly storey: number) {
        this.batch = batch;
        this.stages = Object.freeze([cullStage, scanStage, scatterStage]);
        this.used = new Uint8Array(maxBoxes / CITY_PAGE_ROWS);
        for (let s = maxColumns - 1; s >= 0; s--) this.freeSlots.push(s);
        this.mirror = new ArrayBuffer((maxBoxes / CITY_PAGE_ROWS) * CITY_PAGE_BYTES);
        this.uniform = new ArrayBuffer(uniformBytes(maxColumns));
    }

    /**
     * Checks every option, compiles the stages' and the colour pipelines once, and makes the draw's buffers, its three
     * stages and its colour batch in `pass`. Refusals name the option, before anything is compiled or allocated.
     */
    static async create(engine: NullGraph, pass: RenderPassNode, options: CityDrawOptions): Promise<CityDraw> {
        const no = (why: string): never => { throw new RangeError(`CityDraw: ${why}`); };
        if (options === null || typeof options !== 'object') no('options must be an object with cellSize.');
        const device = engine.device, L = options.cellSize;
        if (!isCellSize(L)) no(`cellSize ${L} is not a power of two from 64 to 65536 (the terrain's L).`);
        const maxBoxes = options.maxBoxes ?? 262144, maxColumns = options.maxColumns ?? 64, storey = options.storey ?? 3.5;
        if (!(Number.isInteger(maxBoxes) && maxBoxes >= 256 && maxBoxes <= 4194304 && maxBoxes % CITY_PAGE_ROWS === 0)) no(`maxBoxes ${maxBoxes} is not a multiple of 256 from 256 to 4,194,304.`);
        if (!(Number.isInteger(maxColumns) && maxColumns >= 1 && maxColumns <= 256)) no(`maxColumns ${maxColumns} is not a whole number from 1 to 256.`);
        if (!(typeof storey === 'number' && storey > 0 && storey <= 100)) no(`storey ${storey} is not metres above 0 and at most 100.`);
        if (options.cull !== undefined && typeof options.cull !== 'boolean') no(`cull ${options.cull} is not true or false.`);
        if (options.debug !== undefined && options.debug !== 'position') no(`debug ${options.debug} is not 'position'.`);
        const rowBytes = maxBoxes * CITY_ROW_BYTES, limits = device.limits;
        if (rowBytes > limits.maxStorageBufferBindingSize) no(`maxBoxes ${maxBoxes} needs ${rowBytes} bytes of rows, above this device's maxStorageBufferBindingSize (${limits.maxStorageBufferBindingSize}).`);
        if (rowBytes > limits.maxBufferSize) no(`maxBoxes ${maxBoxes} needs ${rowBytes} bytes of rows, above this device's maxBufferSize (${limits.maxBufferSize}).`);
        const facade = options.facade?.wgsl ?? DEFAULT_FACADE;
        if (typeof facade !== 'string' || !FACADE_SIGNATURE.test(facade)) no('facade WGSL does not define fn cityFacade(f: CityFacadeIn) -> vec3f.');
        const own = facadeBindings(options.facade, limits.maxBindGroups ?? 4);
        const shadows = options.shadows;
        if (shadows?.isAtlas) no(ATLAS_REFUSED('options.shadows'));
        const maxPages = maxBoxes / CITY_PAGE_ROWS, cull = options.cull ?? true, debug = options.debug === 'position';
        const receiver = shadows ? `${SHADOW_STRUCTS_WGSL}${buildShadowBindingsWGSL(1, 3)}${SHADOW_SAMPLING_WGSL}\nfn cityShadow(p: vec3f) -> f32 { return sampleShadow(p); }` : '';

        const [cullPipeline, scanPipeline, scatterPipeline, pipeline] = await Promise.all([
            engine.compileComputePipelineAsync({ name: 'city cull', shaderCode: cullWGSL(maxColumns, maxPages, cull) }),
            engine.compileComputePipelineAsync({ name: 'city scan', shaderCode: scanWGSL(maxColumns, maxPages) }),
            engine.compileComputePipelineAsync({ name: 'city scatter', shaderCode: scatterWGSL(maxColumns, maxPages) }),
            engine.compileRenderPipelineAsync(pass, {
                label: debug ? 'city (positions)' : 'city', cullMode: 'back',
                shaderCode: colorWGSL(maxColumns, facade, receiver, options.facade?.bindings ?? '', own?.keep ?? '', debug),
                ...(options.targetFormat ? { targetFormat: options.targetFormat } : {}), ...(options.depthFormat ? { depthFormat: options.depthFormat } : {}),
            }),
        ]);

        const S = GPUBufferUsage.STORAGE, D = GPUBufferUsage.COPY_DST;
        const buffer = (label: string, size: number, usage: number) => device.createBuffer({ label, size, usage });
        const rows = buffer('city rows', rowBytes, S | D);
        const pages = buffer('city pages', maxPages * CITY_PAGE_BYTES, S | D);
        const ubo = buffer('city uniform', uniformBytes(maxColumns), GPUBufferUsage.UNIFORM | D);
        const bits = buffer('city bits', VIEWS * maxPages * 32, S);
        const counts = buffer('city counts', VIEWS * maxPages * 4, S);
        // the camera's list; a cascade's is a small buffer of its own until casters() makes it
        const lists = [buffer('city list 0', maxBoxes * 4, S), ...[1, 2, 3, 4].map(v => buffer(`city list ${v} (unused)`, 16, S))];
        const args = buffer('city arguments', VIEWS * ARGS, GPUBufferUsage.INDIRECT | S | D | GPUBufferUsage.COPY_SRC);
        const cube = buffer('city cube', 72, GPUBufferUsage.INDEX | GPUBufferUsage.VERTEX | D);
        const owned = [rows, pages, ubo, bits, counts, ...lists, args, cube];
        const parts: Parts = { rows, pages, ubo, bits, counts, lists, args, cube, owned };
        const record = new Uint32Array(VIEWS * 5);
        for (let v = 0; v < VIEWS; v++) record[v * 5] = 36;
        device.queue.writeBuffer(args, 0, record);
        device.queue.writeBuffer(cube, 0, Uint16Array.from({ length: 36 }, (_, i) => i));

        // the stages: the cull and the scatter a workgroup a page below the high water mark (one at least), the scan one a view
        let draw: CityDraw | null = null;
        const cullStage = engine.createComputeStage({ name: 'city cull', pipeline: cullPipeline, dispatchCount: () => [Math.max(draw?.stats.highWater ?? 0, 1), 1, 1] });
        const scanStage = engine.createComputeStage({ name: 'city scan', pipeline: scanPipeline, dispatchCount: () => [draw?.views ?? 1, 1, 1] });
        const scatterStage = engine.createComputeStage({ name: 'city scatter', pipeline: scatterPipeline, dispatchCount: () => [Math.max(draw?.stats.highWater ?? 0, 1), draw?.views ?? 1, 1] });
        const camera = engine.ctx.cameraUniformBuffer;
        const batch = engine.createBatch(pass, {
            pipeline, label: 'city', isIndirect: true, indirectBuffer: args, indirectOffset: 0,
            group0: [{ binding: 0, resource: { buffer: camera } }, { binding: 1, resource: { buffer: rows } }, { binding: 2, resource: { buffer: pages } }, { binding: 3, resource: { buffer: lists[0] } }],
        });
        engine.setBatchGeometry(batch, cube, cube, 36, 'uint16');
        engine.setRenderPassBindGroup(batch, [{ binding: 0, resource: { buffer: ubo } }, ...(shadows ? shadows.receiverEntries(3) : [])], 1);
        if (own) {
            // an empty group below the facade's, so that none is left unset; then the caller's entries, as they are
            for (let k = 2; k < own.group; k++) engine.setRenderPassBindGroup(batch, [], k);
            engine.setRenderPassBindGroup(batch, [...own.entries], own.group);
        }
        draw = new CityDraw(engine, pass, batch, cullStage, scanStage, scatterStage, parts, L, maxBoxes, maxColumns, storey);
        draw.bindStages([]);
        draw.writeUniform();
        return draw;
    }

    /**
     * Holds a column's boxes, given in its frame (§6.11): Box records (null-graph/city's cell(column).boxes), and a decked
     * district's Slab and Pillar records beside them (cell(column).slabs, .pillars), packed here; or packBoxes' rows from a
     * worker. A held column's boxes are replaced; a column with no boxes holds nothing.
     * Refused, changing nothing: a column that is not two bigints; a box packBoxes refuses; rows packed for another
     * cellSize or of the wrong shape; more pages than are free (maxBoxes) or more columns than maxColumns.
     */
    setColumn(column: Column, boxes: readonly (Box | Slab | Pillar)[] | CityRows): void {
        this.alive();
        if (!isColumn(column)) throw new RangeError('CityDraw.setColumn: column must be { x: bigint, z: bigint }.');
        const packed = Array.isArray(boxes) ? packBoxes(boxes, this.L) : checkRows(boxes as CityRows, this.L);
        const key = `${column.x},${column.z}`, held = this.held.get(key), need = Math.ceil(packed.count / CITY_PAGE_ROWS);
        const maxPages = this.used.length, free = maxPages - this.stats.pages + (held ? held.pages.length : 0);
        if (need > free) {
            throw new RangeError(`CityDraw.setColumn: column (${column.x}, ${column.z}) needs ${need} pages for ${packed.count} boxes and ${free} of ${maxPages} are free (maxBoxes ${this.maxBoxes}); raise maxBoxes, or removeColumn others first.`);
        }
        if (need > 0 && !held && this.freeSlots.length === 0) {
            throw new RangeError(`CityDraw.setColumn: column (${column.x}, ${column.z}) would be one more than maxColumns (${this.maxColumns}); raise maxColumns, or removeColumn one first.`);
        }
        let lo = maxPages, hi = 0;
        let slot = -1;
        if (held) {
            slot = held.slot;
            for (const p of held.pages) { lo = Math.min(lo, p); hi = Math.max(hi, p + 1); this.release(p); }
            this.held.delete(key);
            this.stats.columns--; this.stats.boxes -= held.count;
        }
        if (need === 0) {
            if (held) this.freeSlots.push(slot);
        } else {
            if (slot < 0) slot = this.freeSlots.pop() as number;
            const pages: number[] = [];
            for (let p = 0; pages.length < need; p++) if (!this.used[p]) { this.used[p] = 1; pages.push(p); }
            const src = new Uint8Array(packed.pages), dst = new Uint8Array(this.mirror), dv = new DataView(this.mirror), q = this.engine.device.queue;
            for (let i = 0; i < need; i++) {
                const p = pages[i];
                dst.set(src.subarray(i * CITY_PAGE_BYTES, (i + 1) * CITY_PAGE_BYTES), p * CITY_PAGE_BYTES);
                dv.setUint32(p * CITY_PAGE_BYTES + 12, slot, true);
                lo = Math.min(lo, p); hi = Math.max(hi, p + 1);
            }
            // the rows: a write for each run of pages that follow one another
            for (let i = 0; i < need;) {
                let j = i + 1;
                while (j < need && pages[j] === pages[j - 1] + 1) j++;
                const first = i * CITY_PAGE_ROWS, count = Math.min(packed.count, j * CITY_PAGE_ROWS) - first;
                q.writeBuffer(this.parts.rows, pages[i] * CITY_PAGE_ROWS * CITY_ROW_BYTES, packed.rows, first * CITY_ROW_BYTES, count * CITY_ROW_BYTES);
                i = j;
            }
            this.held.set(key, { column: { x: column.x, z: column.z }, slot, pages, count: packed.count });
            this.stats.columns++; this.stats.boxes += packed.count; this.stats.pages += need;
            this.stats.highWater = Math.max(this.stats.highWater, pages[need - 1] + 1);
        }
        this.settle();
        if (hi > lo) this.engine.device.queue.writeBuffer(this.parts.pages, lo * CITY_PAGE_BYTES, this.mirror, lo * CITY_PAGE_BYTES, (hi - lo) * CITY_PAGE_BYTES);
        this.writeUniform();
    }

    /** Lets a column go: its pages are free for others, its slot too. False when it was not held. */
    removeColumn(column: Column): boolean {
        this.alive();
        if (!isColumn(column)) throw new RangeError('CityDraw.removeColumn: column must be { x: bigint, z: bigint }.');
        const key = `${column.x},${column.z}`, held = this.held.get(key);
        if (!held) return false;
        let lo = this.used.length, hi = 0;
        for (const p of held.pages) { lo = Math.min(lo, p); hi = Math.max(hi, p + 1); this.release(p); }
        this.held.delete(key);
        this.freeSlots.push(held.slot);
        this.stats.columns--; this.stats.boxes -= held.count;
        this.settle();
        this.engine.device.queue.writeBuffer(this.parts.pages, lo * CITY_PAGE_BYTES, this.mirror, lo * CITY_PAGE_BYTES, (hi - lo) * CITY_PAGE_BYTES);
        this.writeUniform();
        return true;
    }

    /**
     * The camera's cell (as TerrainDraw.view's): every column's offset from it, ((c.x − cell.x)·L, −cell.y·L,
     * (c.z − cell.z)·L), goes to the uniform, and nothing else is written. A column more than 2^24 m away on an axis is
     * not drawn until the camera comes nearer. Until the first call, the cell is (0, 0, 0).
     */
    view(cameraCell: { readonly x: bigint; readonly y: bigint; readonly z: bigint }): void {
        this.alive();
        const c = cameraCell;
        if (c === null || typeof c !== 'object' || typeof c.x !== 'bigint' || typeof c.y !== 'bigint' || typeof c.z !== 'bigint') {
            throw new RangeError('CityDraw.view: cameraCell must be { x: bigint, y: bigint, z: bigint }.');
        }
        if (c.x === this.cell.x && c.y === this.cell.y && c.z === this.cell.z) return;
        this.cell = { x: c.x, y: c.y, z: c.z };
        this.writeUniform();
    }

    /**
     * Casts into a ShadowSystem's cascades (§6.11): one depth-only pipeline compiled once, and a batch in each cascade's
     * pass with that cascade's camera, drawing the rows the cull keeps for that cascade's volume. Against acne, a depth
     * bias (in the depth format's units) and a slope factor, as TerrainDraw's. Once per draw (idempotent for the same
     * system); the atlas path and a second system are refused. destroy() removes the batches.
     */
    async casters(shadows: ShadowSystem, depthBias = 8, slopeScale = 3): Promise<void> {
        this.alive();
        if (shadows.isAtlas) throw new RangeError(`CityDraw.casters: ${ATLAS_REFUSED('this ShadowSystem')}`);
        if (this.casting) {
            if (this.casting.shadows === shadows) return this.casting.ready;
            throw new RangeError('CityDraw.casters: it already casts into another ShadowSystem; destroy this draw or use a second one.');
        }
        const casting = { shadows, batches: [] as { pass: RenderPassNode; batch: RenderBatch }[], ready: Promise.resolve() };
        this.casting = casting;
        casting.ready = (async () => {
            const pipeline = await this.engine.compileRenderPipelineAsync(shadows.getCascade(0).pass, {
                label: 'city caster', shaderCode: casterWGSL(this.maxColumns), depthOnly: true, cullMode: 'none', depthBias, depthBiasSlopeScale: slopeScale,
            });
            if (this.casting !== casting) throw new RangeError('CityDraw: it was destroyed.');   // destroy() during the compile: no batch
            const cascades: { pass: RenderPassNode; camera: GPUBuffer }[] = [];
            for (let k = 0; k < 4; k++) {                                            // a system has 1 to 4 cascades
                try { cascades.push(shadows.getCascade(k)); } catch (e) { if (k > 0 && /does not exist/.test(String((e as Error).message))) break; throw e; }
            }
            const { parts, engine } = this;
            cascades.forEach((_, k) => {
                const list = engine.device.createBuffer({ label: `city list ${k + 1}`, size: this.maxBoxes * 4, usage: GPUBufferUsage.STORAGE });
                parts.owned.push(list);
                parts.lists[k + 1] = list;
            });
            this.views = 1 + cascades.length;
            this.bindStages(cascades.map(c => c.camera));
            this.writeUniform();
            cascades.forEach((cascade, k) => {
                const batch = engine.createBatch(cascade.pass, {
                    pipeline, label: `city caster ${k}`, isIndirect: true, indirectBuffer: parts.args, indirectOffset: ARGS * (k + 1),
                    group0: [{ binding: 0, resource: { buffer: cascade.camera } }, { binding: 1, resource: { buffer: parts.rows } }, { binding: 2, resource: { buffer: parts.pages } }, { binding: 3, resource: { buffer: parts.lists[k + 1] } }],
                });
                engine.setBatchGeometry(batch, parts.cube, parts.cube, 36, 'uint16');
                engine.setRenderPassBindGroup(batch, [{ binding: 0, resource: { buffer: parts.ubo } }], 1);
                casting.batches.push({ pass: cascade.pass, batch });
            });
        })();
        try { await casting.ready; } catch (e) { if (this.casting === casting) this.casting = null; throw e; }
    }

    /**
     * The survivors each view drew at the last frame the stages ran, read back from the arguments: for checks and
     * statistics, not every frame (it waits for the GPU).
     */
    async drawn(): Promise<CityDrawn> {
        this.alive();
        const device = this.engine.device, views = this.views, size = views * ARGS;
        const staging = device.createBuffer({ label: 'city arguments read', size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        try {
            const encoder = device.createCommandEncoder({ label: 'city arguments read' });
            encoder.copyBufferToBuffer(this.parts.args, 0, staging, 0, size);
            device.queue.submit([encoder.finish()]);
            await staging.mapAsync(GPUMapMode.READ);
            const a = new Uint32Array(staging.getMappedRange().slice(0));
            staging.unmap();
            return { color: a[1], casters: Array.from({ length: views - 1 }, (_, k) => a[(k + 1) * 5 + 1]) };
        } finally {
            staging.destroy();
        }
    }

    /** Releases the batches, the stages (disabled, and forgotten by the engine) and every buffer the draw made. */
    destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.engine.clearBatch(this.pass, this.batch);
        if (this.casting) for (const c of this.casting.batches) this.engine.clearBatch(c.pass, c.batch);
        this.casting = null;
        for (const s of this.stages) { s.enabled = false; this.engine.removeComputeStage(s); }
        for (const b of this.parts.owned) b.destroy();
        this.held.clear();
    }

    /** The stages' groups: the cull's cameras (the camera's where no cascade casts) and buffers, the scan's, the scatter's lists. */
    private bindStages(cascades: readonly GPUBuffer[]): void {
        const { parts, engine } = this, camera = engine.ctx.cameraUniformBuffer;
        engine.setComputePassBindGroup(this.cullStage, [
            ...[0, 1, 2, 3, 4].map(v => ({ binding: v, resource: { buffer: v === 0 ? camera : cascades[v - 1] ?? camera } })),
            { binding: 5, resource: { buffer: parts.rows } }, { binding: 6, resource: { buffer: parts.pages } }, { binding: 7, resource: { buffer: parts.ubo } },
            { binding: 8, resource: { buffer: parts.bits } }, { binding: 9, resource: { buffer: parts.counts } },
        ], 0);
        engine.setComputePassBindGroup(this.scanStage, [
            { binding: 0, resource: { buffer: parts.ubo } }, { binding: 1, resource: { buffer: parts.counts } }, { binding: 2, resource: { buffer: parts.args } },
        ], 0);
        engine.setComputePassBindGroup(this.scatterStage, [
            { binding: 0, resource: { buffer: parts.ubo } }, { binding: 1, resource: { buffer: parts.bits } }, { binding: 2, resource: { buffer: parts.counts } },
            ...parts.lists.map((list, v) => ({ binding: 3 + v, resource: { buffer: list } })),
        ], 0);
    }

    /** A page let go: free, and dead in the mirror (live 0, its box empty). */
    private release(p: number): void {
        this.used[p] = 0;
        new Uint8Array(this.mirror, p * CITY_PAGE_BYTES, CITY_PAGE_BYTES).fill(0);
        this.stats.pages--;
    }

    /** The high water mark after pages are let go. */
    private settle(): void {
        let h = this.stats.highWater;
        while (h > 0 && !this.used[h - 1]) h--;
        this.stats.highWater = h;
    }

    /** The uniform: the storey, the views, the high water mark, and each slot's offset from the camera's cell. */
    private writeUniform(): void {
        const dv = new DataView(this.uniform), L = this.L, cell = this.cell;
        new Uint8Array(this.uniform).fill(0);
        dv.setFloat32(0, this.storey, true); dv.setUint32(4, this.views, true); dv.setUint32(8, this.stats.highWater, true);
        const oy = Number(-cell.y) * L;
        for (const h of this.held.values()) {
            const ox = Number(h.column.x - cell.x) * L, oz = Number(h.column.z - cell.z) * L, at = 16 + 16 * h.slot;
            if (!(Math.abs(ox) <= FAR && Math.abs(oy) <= FAR && Math.abs(oz) <= FAR)) continue;
            dv.setFloat32(at, ox, true); dv.setFloat32(at + 4, oy, true); dv.setFloat32(at + 8, oz, true); dv.setFloat32(at + 12, 1, true);
        }
        this.engine.device.queue.writeBuffer(this.parts.ubo, 0, this.uniform);
    }

    private alive(): void { if (this.destroyed) throw new RangeError('CityDraw: it was destroyed.'); }
}
