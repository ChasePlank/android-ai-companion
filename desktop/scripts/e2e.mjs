// End-to-end check in real Chromium: the model loads, a (fake) agent reply moves the bones, and it
// returns to rest. Needs a Chrome/Chromium binary: set CHROME_PATH or install Chrome.
import { chromium } from 'playwright-core';
import { startServer } from '../server/server.js';
import { Store } from '../server/store.js';
import path from 'node:path'; import os from 'node:os'; import fs from 'node:fs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chrome = process.env.CHROME_PATH || ['/usr/bin/google-chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const shots = process.env.SHOTS_DIR;
const store = new Store({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'rx-')), assetsDir: path.join(root, 'assets/letta'), env: {} });
store.saveSettings({ web: { enabled: false }, art: { enabled: false } }); // the fake model below is not told about web tools
let reply = 'Hello! [GESTURE: wave] [REMEMBER: e2e test note]';
const { server, port } = await startServer({ store, distDir: path.join(root, 'dist'), modelsDir: path.resolve(root, '..'), llm: { chatOpenAI: async () => reply, completeOpenAI: async ({ messages }) => (messages.at(-1).role === 'tool' ? { content: `Done: ${messages.at(-1).content}` } : { content: null, tool_calls: [{ id: 'c1', function: { name: 'write_file', arguments: JSON.stringify({ path: 'hello.txt', content: 'from the agent' }) } }] }) } });
const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 760 } });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => window.__companion?.viewer?.model, null, { timeout: 90000 });
  const pose = (n) => page.evaluate((n) => window.__companion.viewer.offsets[n], n);
  assert.deepEqual(await pose('Head_jnt_06'), [0, 10, 0], 'rest pose applied');
  assert.equal(await page.evaluate(() => window.__companion.viewer.bones.size > 100), true, 'rig bones found');

  await page.fill('#input', 'hi'); await page.press('#input', 'Enter');
  await page.waitForSelector('.msg.bot');
  assert.equal(await page.textContent('.msg.bot'), 'Hello!', 'tags stripped from shown text');
  await page.waitForFunction(() => window.__companion.viewer.player.owns('R_Elbow_jnt_043'), null, { timeout: 5000 });
  await page.waitForFunction(() => (window.__companion.viewer.offsets.R_Elbow_jnt_043?.[0] ?? 0) >= 25, null, { timeout: 8000 }).catch(() => {});
  const elbow = await pose('R_Elbow_jnt_043');
  assert.ok(elbow[0] >= 25, `elbow raised during wave, got ${elbow}`);
  const bone = await page.evaluate(() => { const b = window.__companion.viewer.bones.get('R_Elbow_jnt_043'); return b.node.quaternion.angleTo(b.base) * 180 / Math.PI; });
  assert.ok(bone >= 25, `bone actually rotated, got ${bone}°`);
  if (shots) await page.screenshot({ path: path.join(shots, 'wave.png') });
  await page.waitForFunction(() => !window.__companion.viewer.player.running(), null, { timeout: 15000 });
  assert.deepEqual(await pose('R_Elbow_jnt_043'), [0, 0, 0], 'returns to rest');
  assert.match(store.memory(), /- e2e test note/, 'memory note saved');

  reply = '[MOVE: head nod=999 turn=999] ok'; // hostile values must be clamped
  await page.fill('#input', 'again'); await page.press('#input', 'Enter');
  await page.waitForFunction(() => document.querySelectorAll('.msg.bot').length === 2);
  await page.waitForTimeout(1200);
  const head = await pose('Head_jnt_06');
  assert.ok(head[1] <= 40 && head[2] <= 30, `head clamped, got ${head}`);

  // Tool approval flow: the agent asks to write a file; nothing happens until the Approve button is clicked.
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rx-work-'));
  store.saveSettings({ tools: { enabled: true, roots: [work] } });
  await page.fill('#input', 'make a file'); await page.press('#input', 'Enter');
  await page.waitForSelector('.appr', { timeout: 10000 });
  assert.match(await page.textContent('.appr pre'), /CREATE .*hello\.txt/);
  assert.equal(fs.existsSync(path.join(work, 'hello.txt')), false, 'not written before approval');
  await page.click('.appr button:has-text("Approve")');
  await page.waitForFunction(() => document.querySelectorAll('.msg.bot').length === 3, null, { timeout: 10000 });
  assert.equal(fs.readFileSync(path.join(work, 'hello.txt'), 'utf8'), 'from the agent');
  assert.equal(await page.locator('.appr').count(), 0, 'approval card cleared');
  assert.deepEqual(errors, [], 'no page errors');
  console.log('e2e OK');
} finally { await browser.close(); server.closeAllConnections(); server.close(); }
