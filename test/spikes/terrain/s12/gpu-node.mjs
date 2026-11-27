// S12 part two under Node/Dawn: NG_DAWN_FLAGS=adapter=NVIDIA (or AMD) picks the GPU. Prints the result as JSON.
import { installNodeGPU } from '../../../gpu/node-gpu.mjs';

const host = installNodeGPU();
const cfg = JSON.parse(process.argv[2] ?? '{}');
const { runGpu } = await import('./gpu.js');
const r = await runGpu(cfg);
await host.settle();
r.deviceEvents = host.events;
process.stdout.write(JSON.stringify(r));
