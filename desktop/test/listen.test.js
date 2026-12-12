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
  store.saveSettings({ listen: { enabled: true, bothSides: false } });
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

test('both sides of a conversation are read together; the other voice is context only and never saved', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-')); const store = new Store({ dataDir: dir, assetsDir: dir, env: {} });
  const said = ['How is your sister doing these days?', 'She moved to Denver last month and loves it', 'Nice, my brother Tom hates the cold there', 'Ha yes I know']; let i = 0; const seen = [];
  const fetchImpl = async () => ({ ok: true, json: async () => ({ text: said[i++] }) });
  let t = 1_000_000; const llm = { chatOpenAI: async ({ system, user }) => { seen.push({ system, user }); return '- Has a sister who moved to Denver last month\n- Other person said his brother Tom hates the cold'; } };
  const l = createListener({ store, llm, fetchImpl, now: () => t }); store.saveSettings({ listen: { enabled: true } });
  assert.equal(l.cfg().bothSides, true);
  await l.hear(Buffer.from('x'), 'audio/webm', undefined, 'other'); await l.hear(Buffer.from('x'), 'audio/webm', undefined, 'me'); await l.hear(Buffer.from('x'), 'audio/webm', undefined, 'other'); await l.hear(Buffer.from('x'), 'audio/webm', undefined, 'me');
  assert.equal(seen.length, 0); assert.equal(l.pending(), 4); assert.equal(l.details(), ''); // nothing is read until the conversation pauses
  t += 120_000; const r = await l.idle(); assert.equal(seen.length, 1); assert.equal(r.added.length, 2); assert.equal(l.pending(), 0);
  assert.match(seen[0].user, /^Other: How is your sister doing these days\?\nMe: She moved to Denver/); assert.match(seen[0].system, /Other.*different voice/); assert.match(l.details(), /sister who moved to Denver/);
});
test('a conversation with only other voices is not read at all', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ov-')); const store = new Store({ dataDir: dir, assetsDir: dir, env: {} }); let calls = 0;
  const l = createListener({ store, llm: { chatOpenAI: async () => { calls++; return 'NONE'; } }, fetchImpl: async () => ({ ok: true, json: async () => ({ text: 'the detective walked into the room and said nothing' }) }), now: () => 5 });
  store.saveSettings({ listen: { enabled: true } }); await l.hear(Buffer.from('x'), 'audio/webm', undefined, 'other'); await l.hear(Buffer.from('x'), 'audio/webm', undefined, 'other'); await l.flush(); assert.equal(calls, 0);
});
