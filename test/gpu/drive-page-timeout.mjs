// R27 (1.3.1, NG-18): drive-page ends a run whose page stops answering, where before 1.3.1 it waited forever.
//
// A page served with --serve runs one eval step that never returns (a busy loop on the page's main thread),
// so the DevTools call carrying it is never answered. The driver must exit 2 within its --cdp-timeout and name
// the call in its report. Needs Chrome (as `npm run drive` does), no GPU.
//   node test/gpu/drive-page-timeout.mjs [path/to/drive-page.mjs]

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const driver = process.argv[2] ?? 'test/gpu/drive-page.mjs';
const dir = mkdtempSync(join(tmpdir(), 'ng-drive-hang-'));
writeFileSync(join(dir, 'index.html'), '<!doctype html><title>hang</title><p>loaded</p>');
writeFileSync(join(dir, 'steps.json'), JSON.stringify([{ eval: 'for (;;) {}' }]));

const started = Date.now();
const run = spawnSync(process.execPath, [driver, '--serve', dir, 'index.html', '--actions', join(dir, 'steps.json'),
    '--cdp-timeout', '5', '--timeout', '30', '--out', join(dir, 'out')], { encoding: 'utf8', timeout: 60_000 });
const seconds = (Date.now() - started) / 1000;

let report = null;
try { report = JSON.parse(readFileSync(join(dir, 'out', 'report.json'), 'utf8')); } catch { /* not written */ }
const failures = [];
if (run.status !== 2) failures.push(`exit ${run.status === null ? `none (killed after ${seconds.toFixed(0)} s: it hung)` : run.status}, expected 2`);
if (!/DevTools call Runtime\.evaluate did not answer within 5 s/.test(report?.note ?? '')) failures.push(`report note "${report?.note}"`);
if (seconds > 30) failures.push(`it took ${seconds.toFixed(1)} s for a 5 s timeout`);
rmSync(dir, { recursive: true, force: true });

console.log(`drive-page-timeout (${driver}): exit ${run.status}, ${seconds.toFixed(1)} s, note: ${report?.note ?? '(no report)'}`);
if (failures.length) {
    console.log(`  FAIL  ${failures.join('; ')}`);
    process.exit(1);
}
console.log('  ok    R27: a page that stops answering ends the run with exit 2, naming the call');
