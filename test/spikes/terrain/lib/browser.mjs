// Run a bundled script in headless Chrome (or Edge) and take back the JSON it posts: S11–S13's way to measure in a
// real page or Web Worker. The page posts its result to /result (or an error to /error) on a local server that serves
// only `dir`. Node only.

import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';

export const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe']
    .find(p => existsSync(p));

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm' };

/**
 * Serves `dir`, loads `/page` in a fresh headless profile, resolves with { code, text, ms } once the page POSTs.
 * `isolated` adds COOP/COEP headers (a finer performance.now() in workers). `flags` are extra browser switches.
 */
export function runPage(dir, page, { exe = CHROME, flags = [], timeoutMs = 600000, isolated = true } = {}) {
    return new Promise(resolveRun => {
        const t0 = Date.now();
        let child = null, done = false;
        const profile = mkdtempSync(join(tmpdir(), 'ng-terrain-'));
        const finish = r => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            if (child) {
                if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
                else child.kill('SIGKILL');
            }
            server.close();
            setTimeout(() => rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 }), 1500);
            resolveRun({ ms: Date.now() - t0, ...r });
        };
        const server = createServer((req, res) => {
            if (req.method === 'POST') {
                const chunks = [];
                req.on('data', c => chunks.push(c));
                req.on('end', () => {
                    res.end('ok');
                    const text = Buffer.concat(chunks).toString('utf8');
                    finish(req.url === '/result' ? { code: 0, text } : { code: 1, text: '', error: text });
                });
                return;
            }
            const path = join(dir, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, ''));
            if (!path.startsWith(dir) || !existsSync(path)) { res.statusCode = 404; res.end(); return; }
            if (isolated) { res.setHeader('Cross-Origin-Opener-Policy', 'same-origin'); res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp'); }
            res.setHeader('Content-Type', TYPES[extname(path)] ?? 'application/octet-stream');
            res.end(readFileSync(path));
        });
        const timer = setTimeout(() => finish({ code: 2, text: '', error: `no result within ${timeoutMs / 1000} s` }), timeoutMs);
        server.listen(0, '127.0.0.1', () => {
            const url = `http://127.0.0.1:${server.address().port}/${page}`;
            child = spawn(exe, ['--headless=new', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
                '--disable-extensions', '--disable-background-networking', '--disable-component-update', '--disable-sync', ...flags, url], { stdio: 'ignore' });
            child.on('error', e => finish({ code: 2, text: '', error: String(e) }));
        });
    });
}

/** A page that runs `worker.js` (a classic script defining onmessage) and posts its reply. */
export function workerPage(cfg) {
    return `<!doctype html><meta charset="utf-8"><title>terrain spike</title>
<script>
const w = new Worker('worker.js');
w.onmessage = async e => { await fetch(e.data.error ? '/error' : '/result', { method: 'POST', body: e.data.error ?? JSON.stringify(e.data) }); };
w.onerror = async e => { await fetch('/error', { method: 'POST', body: String(e.message) }); };
w.postMessage(${JSON.stringify(cfg)});
</script>`;
}
