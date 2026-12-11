import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { Store } from '../server/store.js';
import { createListener } from '../server/listen.js';
import { parseDetails, worthKeeping, detailsPrompt } from '../shared/listen.js';

test('parseDetails keeps short durable lines and drops secrets and NONE', () => {
  assert.deepEqual(parseDetails('NONE'), []);
  assert.deepEqual(parseDetails('- Has a dog named Biscuit\n- password is hunter2 for the wifi\n- Works nights at a bakery'), ['Has a dog named Biscuit', 'Works nights at a bakery']);
  assert.equal(parseDetails('- a\n- b\n- c\n- d\n- eeeeee\n- ffffff\n- gggggg\n- hhhhhh').length <= 3, true);
  assert.equal(worthKeeping('hi there'), false); assert.equal(worthKeeping('I got a new job at the bakery today'), true);
  assert.match(detailsPrompt('- Has a dog'), /Has a dog/); assert.equal(detailsPrompt(''), '');
});

test('listening is off by default, and only keeps details, never audio or transcript', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-')); const store = new Store({ dataDir: dir, assetsDir: dir, env: {} });
  const fetchImpl = async () => ({ ok: true, json: async () => ({ text: 'I just adopted a dog called Biscuit and I work nights' }) });
  const llm = { chatOpenAI: async () => '- Has a dog named Biscuit\n- Works nights' };
  const l = createListener({ store, llm, fetchImpl });
  assert.equal((await l.hear(Buffer.from('x'), 'audio/webm')).off, true); assert.equal(l.details(), '');
  store.saveSettings({ listen: { enabled: true } }); store.fetch; 
  const r = await l.hear(Buffer.from('x'), 'audio/webm'); assert.equal(r.added.length, 2);
  assert.match(l.details(), /Biscuit/); assert.doesNotMatch(l.details(), /adopted/);
  assert.equal((await l.hear(Buffer.from('x'), 'audio/webm')).added.length, 0); // not stored twice
  l.clear(); assert.equal(l.details(), '');
});

test('TV-style dialogue is filtered out; first-person speech passes; named-only mode', async () => {
  const { looksLikeUser, addressed } = await import('../shared/listen.js');
  assert.equal(looksLikeUser('He told her that they should leave before the police arrive tonight'), false);
  assert.equal(looksLikeUser('I started a new job at the bakery and my shift is at night'), true);
  assert.equal(addressed('hey Fredina I got a dog', ['Fredina', 'Roxanne']), true); assert.equal(addressed('I got a dog', ['Fredina']), false);
});

test('voiceprint settings round-trip and bad prints are rejected', async () => {
  const { validPrint } = await import('../shared/voiceprint.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vp-')); const store = new Store({ dataDir: dir, assetsDir: dir, env: {} });
  const print = { v: 1, c: Array(12).fill(1), sd: Array(12).fill(0.5), p: 6.9, ps: 0.1, n: 8 };
  assert.equal(validPrint(print), true); assert.equal(validPrint({ ...print, c: [1] }), false);
  store.saveSettings({ listen: { voiceprint: print, onlyMyVoice: true } }); store.saveSettings({ listen: { enabled: true } });
  const l = store.settings().listen; assert.equal(l.onlyMyVoice, true); assert.deepEqual(l.voiceprint, print); // saving other listen settings keeps it
  store.saveSettings({ listen: { voiceprint: null, onlyMyVoice: false } }); assert.equal(store.settings().listen.voiceprint, null);
});
