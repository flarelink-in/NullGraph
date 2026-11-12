// D2.4 (offline-films-browser-design.md §4.4, §4.5, §8): what a film is written as and where, checked before
// anything is built, and the storage check. Pure: which codecs this browser can encode is the probe's
// question (probe.ts); this file refuses only what no browser could do.

import { fail, isObject, whole } from './util';

/** `'png'`: a PNG sequence, one exact RGBA8 file a frame, in OPFS (phase F3), not a video. */
export type FilmContainer = 'mp4' | 'webm' | 'png';
export type FilmCodec = 'avc' | 'hevc' | 'vp8' | 'vp9' | 'av1' | 'png';

/** The codecs each container can hold; an app's list is refused for any other. */
export const CONTAINER_CODECS: Readonly<Record<FilmContainer, readonly FilmCodec[]>> = {
    mp4: ['avc', 'hevc', 'vp9', 'av1'],
    webm: ['vp8', 'vp9', 'av1'],
    png: ['png'],
};

/**
 * Q7 (decided 2026-10-25, as recommended): MP4 is H.264 alone unless the app opts into a fallback list,
 * because VP9 or AV1 in MP4 do not play everywhere H.264 does. WebM tries VP9, then AV1.
 */
export const DEFAULT_CODECS: Readonly<Record<FilmContainer, readonly FilmCodec[]>> = {
    mp4: ['avc'],
    webm: ['vp9', 'av1'],
    png: ['png'],
};

/** A container's file type, and the extension its payload gets in OPFS. */
export const CONTAINER_TYPES: Readonly<Record<FilmContainer, { readonly mimeType: string; readonly extension: string }>> = {
    mp4: { mimeType: 'video/mp4', extension: 'mp4' },
    webm: { mimeType: 'video/webm', extension: 'webm' },
    png: { mimeType: 'image/png', extension: 'png' },
};

/** Q3 (decided 2026-10-25): the in-memory fallback's encoded-payload budget, unless the app sets one. */
export const DEFAULT_MEMORY_BUDGET = 256 * 1024 * 1024;

/**
 * Where the file goes (§4.5): `'auto'` prefers writable OPFS and falls back to memory only within the
 * budget; `{ file }` is a handle the app obtained from the save picker in a user gesture. A PNG sequence
 * goes to OPFS only (`'auto'` or `'opfs'`).
 */
export type FilmTarget = 'auto' | 'memory' | 'opfs' | { readonly file: FileSystemFileHandle };

/**
 * WebCodecs' encoder preference (1.2.1). `'no-preference'` lets the browser choose, as before 1.2.1;
 * `'prefer-software'` asks for its software encoder, which honours the bitrate at sizes some hardware
 * encoders do not (a 4K film); `'prefer-hardware'` asks for the GPU's. The probe checks the same preference.
 */
export type FilmHardwareAcceleration = 'no-preference' | 'prefer-hardware' | 'prefer-software';

export const HARDWARE_ACCELERATIONS: readonly FilmHardwareAcceleration[] = ['no-preference', 'prefer-hardware', 'prefer-software'];

export interface FilmOutputOptions {
    readonly container?: FilmContainer;
    /** In preference order; default `DEFAULT_CODECS[container]`. */
    readonly codecs?: readonly FilmCodec[];
    /** Bits a second; default `bitrateFor(width, height, fps)`. Not for a PNG sequence. */
    readonly bitrate?: number;
    /** The encoder preference; default `'no-preference'`. Not for a PNG sequence. */
    readonly hardwareAcceleration?: FilmHardwareAcceleration;
    readonly target?: FilmTarget;
    /** The download name: metadata, never an internal path. Default `film.<container>`, or `film-frames` for PNG. */
    readonly name?: string;
    readonly memoryBudgetBytes?: number;
}

/** The output options, checked and completed. `bitrate` stays undefined until the film's size is known. */
export interface FilmOutput {
    readonly container: FilmContainer;
    readonly codecs: readonly FilmCodec[];
    readonly bitrate: number | undefined;
    readonly hardwareAcceleration: FilmHardwareAcceleration;
    readonly target: FilmTarget;
    readonly name: string;
    readonly memoryBudgetBytes: number;
}

/** The app's `output` option, checked and completed. */
export function readOutput(output: unknown = {}): FilmOutput {
    if (!isObject(output)) fail('output must be an object.');
    const container = output.container ?? 'mp4';
    if (container !== 'mp4' && container !== 'webm' && container !== 'png') fail(`output.container must be "mp4", "webm" or "png"; got ${JSON.stringify(container)}.`);
    const codecs = output.codecs ?? DEFAULT_CODECS[container];
    if (!Array.isArray(codecs) || codecs.length === 0) fail('output.codecs must be a non-empty list, in preference order.');
    for (const codec of codecs) {
        if (!CONTAINER_CODECS[container].includes(codec)) {
            fail(`output.codecs: ${container} cannot hold ${JSON.stringify(codec)}; it holds ${CONTAINER_CODECS[container].join(', ')}.`);
        }
    }
    const bitrate = output.bitrate === undefined ? undefined : whole(output.bitrate, 'output.bitrate (bits a second)');
    if (container === 'png' && bitrate !== undefined) fail('output.bitrate is a video\'s: a PNG sequence is lossless and takes none.');
    const hardwareAcceleration = output.hardwareAcceleration ?? 'no-preference';
    if (!HARDWARE_ACCELERATIONS.includes(hardwareAcceleration as FilmHardwareAcceleration)) {
        fail(`output.hardwareAcceleration must be ${HARDWARE_ACCELERATIONS.map(h => `"${h}"`).join(', ')}; got ${JSON.stringify(hardwareAcceleration)}.`);
    }
    if (container === 'png' && output.hardwareAcceleration !== undefined) {
        fail('output.hardwareAcceleration is a video encoder\'s: a PNG sequence is not encoded by one.');
    }
    const target = output.target ?? 'auto';
    const isFile = isObject(target) && isObject(target.file) && typeof (target.file as { createWritable?: unknown }).createWritable === 'function';
    if (target !== 'auto' && target !== 'memory' && target !== 'opfs' && !isFile) {
        fail('output.target must be "auto", "memory", "opfs" or { file } with a FileSystemFileHandle from the save picker.');
    }
    if (container === 'png' && target !== 'auto' && target !== 'opfs') {
        fail('a PNG sequence is written to OPFS, a file a frame: output.target must be "auto" or "opfs" for container "png".');
    }
    const name = output.name ?? (container === 'png' ? 'film-frames' : `film.${container}`);
    if (typeof name !== 'string' || !name.trim()) fail('output.name must be a non-empty file name.');
    const memoryBudgetBytes = whole(output.memoryBudgetBytes ?? DEFAULT_MEMORY_BUDGET, 'output.memoryBudgetBytes');
    return {
        container, codecs: [...codecs], bitrate, hardwareAcceleration: hardwareAcceleration as FilmHardwareAcceleration, target: target as FilmTarget, name,
        memoryBudgetBytes,
    };
}

/** `navigator.storage.estimate()`'s answer, or a test's. */
export interface StorageEstimateLike {
    readonly quota?: number;
    readonly usage?: number;
}

/**
 * Compare the film's predicted size (predictBytes) with what OPFS reports free, as the Node tool checks
 * free disk. An estimate, not a reservation: quota, eviction and the encoder's real output can still
 * change the outcome, so a write can fail later anyway. Without quota figures nothing is refused.
 */
export function checkStorage(neededBytes: number, estimate: StorageEstimateLike): { readonly needed: number; readonly available: number | null } {
    const needed = whole(neededBytes, 'the predicted size in bytes');
    const { quota, usage } = estimate;
    if (typeof quota !== 'number' || typeof usage !== 'number') return { needed, available: null };
    const available = Math.max(0, quota - usage);
    if (needed > available) {
        fail(`not enough storage in OPFS — ${Math.ceil(needed / 1e6)} MB needed, ${Math.floor(available / 1e6)} MB available.`);
    }
    return { needed, available };
}
