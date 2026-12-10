// Renders a character in real Chromium and saves one screenshot per gesture, to check an auto-built rig moves the right way.
//   CHROME_PATH=... node scripts/verify-autorig.mjs "Fredina" out-dir [gesture ...]
import { chromium } from 'playwright-core';
import { startServer } from '../server/server.js';
import { Store } from '../server/store.js';
import { CHARACTERS } from '../shared/characters.js';
import path from 'node:path'; import os from 'node:os'; import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [name, out, ...wanted] = process.argv.slice(2); fs.mkdirSync(out, { recursive: true });
const chrome = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => fs.existsSync(p));
const store = new Store({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'va-')), assetsDir: path.join(root, 'assets/letta'), env: {} });
let reply = 'hi';
const { server, port } = await startServer({ store, distDir: path.join(root, 'dist'), modelsDir: path.resolve(root, '..'), llm: { chatOpenAI: async () => reply } });
store.saveSettings({ activeModel: CHARACTERS.find((c) => c.name === name).file });
const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`http://127.0.0.1:${port}/`); await page.waitForFunction(() => window.__companion?.viewer?.model, null, { timeout: 90000 });
  await page.waitForTimeout(800); await page.locator('#view').screenshot({ path: path.join(out, 'rest.png') });
  const rig = await (await fetch(`http://127.0.0.1:${port}/api/calibration?file=${encodeURIComponent(CHARACTERS.find((c) => c.name === name).file)}`)).json();
  if (!rig.rig) { console.log('no rig', JSON.stringify(rig).slice(0, 200)); }
  console.log('gestures:', Object.keys(rig.rig.gestures).join(','), 'aliases:', Object.keys(rig.rig.aliases).join(','));
  // Deterministic: pose the model with the gesture's own frames (every frame is shown, strongest saved) instead of timing a live animation.
  const gestures = wanted.length ? wanted : Object.keys(rig.rig.gestures);
  for (const g of gestures) {
    const frames = rig.rig.gestures[g].frames; let k = 0;
    for (const f of frames) {
      await page.evaluate((nodes) => { const v = window.__companion.viewer; v.applyDefaults(); for (const [n, xyz] of Object.entries(nodes)) v.edit(n, xyz); }, f.nodes);
      await page.waitForTimeout(250); await page.locator('#view').screenshot({ path: path.join(out, `${g}-${k++}.png`) });
    }
    console.log(g, frames.length, 'frames', Object.keys(frames[0].nodes).join(','));
  }
} finally { await browser.close(); server.close(); }
