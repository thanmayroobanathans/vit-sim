// Headless boot check: serve the game, load it in Chromium (desktop and an emulated phone), fail on any console
// error, page error, failed request or WebGL error; print draw calls and triangles; save screenshots to .snaps/.
//
//   node tools/check.mjs [--spots] [port]
//
// Software WebGL here: frame times are NOT meaningful (judge them on real devices). Draw calls and triangles are.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2), spots = args.includes('--spots'), port = +(args.find(a => /^\d+$/.test(a)) || 5417);
const base = `http://127.0.0.1:${port}/`;
mkdirSync(path.join(root, '.snaps'), { recursive: true });

const server = spawn('python3', [path.join(root, 'tools/serve.py'), String(port)], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));

const runs = [
  { name: 'desktop', context: { viewport: { width: 1280, height: 800 } }, url: '?play&debug&q=high&time=golden' },
  { name: 'phone', context: { ...devices['Pixel 7'] }, url: '?play&debug&q=auto&at=sjt&time=noon' },
  { name: 'title', context: { viewport: { width: 1280, height: 800 } }, url: '?debug&q=low' },
  { name: 'map-phone', context: { ...devices['Pixel 7'] }, url: '?play&debug&time=noon',
    act: async page => { await page.click('#btn-map'); await page.fill('#search', 'food'); } },
];
if (spots) runs.push(
  { name: 'night-hostels', context: { ...devices['Pixel 7'] }, url: '?play&debug&at=mh-k&time=night' },
  { name: 'dusk-tt', context: { viewport: { width: 1280, height: 800 } }, url: '?play&debug&at=tt-technology&time=dusk' },
);

let failed = false;
const browser = await chromium.launch();
for (const run of runs) {
  const ctx = await browser.newContext(run.context), page = await ctx.newPage(), problems = [];
  page.on('console', m => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('pageerror', e => problems.push(`pageerror: ${e.message}`));
  page.on('requestfailed', r => problems.push(`request failed: ${r.url()} ${r.failure()?.errorText}`));
  page.on('response', r => { if (r.status() >= 400) problems.push(`HTTP ${r.status()}: ${r.url()}`); });
  await page.goto(base + run.url);
  try {
    const l = '#loading';
    await page.waitForFunction(s => { const e = document.querySelector(s); return (window.toolkit && e.classList.contains('done')) || e.classList.contains('error'); }, l, { timeout: 120000 });
    if (await page.$eval(l, e => e.classList.contains('error'))) problems.push('loading screen shows: ' + await page.textContent('#status'));
  } catch { problems.push('did not finish loading in 120 s: ' + await page.textContent('#status')); }
  let stats = null;
  if (!problems.length) {
    stats = await page.evaluate(() => { toolkit.step(20); const b = toolkit.bench(10); return { ...b, info: toolkit.info, where: document.getElementById('where').textContent }; });
    if (stats.glError !== 0) problems.push(`WebGL error ${stats.glError}`);
  }
  if (run.act && !problems.length) await run.act(page);
  await page.screenshot({ path: path.join(root, '.snaps', `check-${run.name}.png`) });
  if (problems.length) failed = true;
  console.log(JSON.stringify({ run: run.name, ok: !problems.length, problems,
    stats: stats && { calls: stats.calls, triangles: stats.triangles, px: stats.px, preset: stats.info.preset, where: stats.where,
      buildings: stats.info.buildings, trees: stats.info.trees.trees, places: stats.info.places, softwareMs: stats.ms } }));
  await ctx.close();
}
await browser.close();
server.kill();
process.exit(failed ? 1 : 0);
