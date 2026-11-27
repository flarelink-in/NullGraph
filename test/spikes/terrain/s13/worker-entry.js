// S13's work in a page's Web Worker (bundled by run.mjs into worker.js).
import { runWork } from './work.js';

self.onmessage = e => {
    try {
        self.postMessage(runWork(e.data));
    } catch (err) {
        self.postMessage({ error: String((err && err.stack) || err) });
    }
};
