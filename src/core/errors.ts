// Typed failures (docs/axion-requests-design.md §3.1). Both classes set `name`, so a caller can recognise
// them across a second bundled copy of null-graph, where `instanceof` names another class.

/**
 * Why `NullGraph.init` failed. On the result (`EngineInitResult.code`) and on a {@link NullGraphInitError}:
 * - `BAD_OPTIONS`: an option combination init refuses (the message names it and the way out);
 * - `NO_WEBGPU`: no `navigator.gpu` (an old browser, or Node without Dawn);
 * - `NO_ADAPTER`: `requestAdapter` gave no adapter, or threw;
 * - `DEVICE_REQUEST_FAILED`: `adapter.requestDevice` rejected;
 * - `CANVAS_CONTEXT_FAILED`: the canvas gave no `'webgpu'` context, or refused its configuration;
 * - `INIT_FAILED`: anything else.
 */
export type InitFailureCode =
    | 'BAD_OPTIONS' | 'NO_WEBGPU' | 'NO_ADAPTER' | 'DEVICE_REQUEST_FAILED' | 'CANVAS_CONTEXT_FAILED' | 'INIT_FAILED';

/** A thrown value's message, whatever was thrown: an Error, a GPUError (which is not an Error), anything. */
export function messageOf(e: unknown): string {
    const message = (e as { message?: unknown } | null)?.message;
    return typeof message === 'string' ? message : String(e);
}

/** What `init(…, { throwOnFailure: true })` rejects with (1.3.1). */
export class NullGraphInitError extends Error {
    public readonly code: InitFailureCode;

    constructor(code: InitFailureCode, message: string, cause?: unknown) {
        super(message, cause === undefined ? undefined : { cause });
        this.name = 'NullGraphInitError';
        this.code = code;
    }
}

/**
 * A shader that did not compile (1.3.1): what `createBatchAsync`, `createComputeStageAsync`,
 * `compileRenderPipelineAsync` and `compileComputePipelineAsync` reject with. The message is
 * `NullGraph: <kind> "<label>" did not compile: <deviceMessage>`, as before 1.3.1.
 */
export class NullGraphCompileError extends Error {
    constructor(
        public readonly kind: 'batch' | 'compute stage' | 'render pipeline' | 'compute pipeline',
        public readonly label: string,
        /** What the device said, about the WGSL when the module itself was invalid. */
        public readonly deviceMessage: string,
    ) {
        super(`NullGraph: ${kind} "${label}" did not compile: ${deviceMessage}`);
        this.name = 'NullGraphCompileError';
    }
}
