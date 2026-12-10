import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { Store } from '../server/store.js';
import { createCommunity } from '../server/community.js';
import { closeness, baseCloseness, sharing, pickPair, parseScript, conversationPrompt, communityPrompt, LEARNED_CAP } from '../shared/community.js';

test('canon: Fredina, Chiku, Bonfie, Marie and Fexa know each other very well; Diane does not know them', () => {
  const five = ['Fredina', 'Chiku', 'Bonfie', 'Marie', 'Fexa'];
  for (const a of five) for (const b of five) if (a !== b) assert.ok(baseCloseness(a, b) >= 0.9);
  for (const f of five) assert.ok(closeness({}, 'Diane Foxington', f) <= 0.1);
  assert.ok(closeness({}, 'Roxanne', 'Glamrock Chica') >= 0.7);
  assert.equal(sharing(0.9), 'high'); assert.equal(sharing(0.5), 'some'); assert.equal(sharing(0.1), 'none');
});
test('strangers learn each other slowly and stop at a ceiling; friends stay close', () => {
  assert.ok(closeness({ 'Diane Foxington|Loona': 3 }, 'Loona', 'Diane Foxington') <= LEARNED_CAP);
  assert.ok(closeness({ 'Diane Foxington|Loona': 0.2 }, 'Loona', 'Diane Foxington') > 0.25);
  assert.ok(closeness({ 'Bonfie|Fredina': 5 }, 'Bonfie', 'Fredina') <= 1);
});
test('pair choice favours friends but strangers still get picked', () => {
  const names = ['Fredina', 'Chiku', 'Bonfie', 'Marie', 'Fexa', 'Diane Foxington']; let diane = 0, friends = 0; let seed = 1; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 2000; i++) { const [a, b] = pickPair(names, {}, null, rnd); if (a === 'Diane Foxington' || b === 'Diane Foxington') diane++; else friends++; }
  assert.ok(friends > diane * 3 && diane > 0);
});
test('prompt rules: close friends may share generally, strangers must not mention the user', () => {
  const close = conversationPrompt({ a: 'Fredina', b: 'Chiku', c: 0.9, digestA: 'we talked about music', digestB: '' });
  assert.match(close, /know each other very well/); assert.match(close, /in general terms only and never in detail/); assert.match(close, /we talked about music/);
  const far = conversationPrompt({ a: 'Diane Foxington', b: 'Fredina', c: 0.1, digestA: 'SECRET DIGEST', digestB: 'OTHER' });
  assert.match(far, /does not talk about the user at all/); assert.doesNotMatch(far, /SECRET DIGEST|OTHER/);
});
test('parseScript keeps only the two speakers, strips tags, caps length', () => {
  const lines = parseScript('Fredina: Hi there [GESTURE: wave] *smiles*\nChiku: Hello!\nSomeone Else: no\nFredina: ' + 'x'.repeat(500), 'Fredina', 'Chiku');
  assert.deepEqual(lines.map((l) => l.who), ['Fredina', 'Chiku', 'Fredina']); assert.equal(lines[0].text, 'Hi there smiles'); assert.equal(lines[2].text.length, 300);
  assert.deepEqual(parseScript('just prose', 'A', 'B'), []);
});
test('communityPrompt weights hearsay by closeness and mentions only known characters', () => {
  const p = communityPrompt({ name: 'Fredina', heard: [{ from: 'Chiku', w: 0.9, text: 'they seem kind' }, { from: 'Diane Foxington', w: 0.1, text: 'ignored' }], familiarity: {}, available: ['Fredina', 'Chiku', 'Diane Foxington'] });
  assert.match(p, /your close friend Chiku said: "they seem kind"/); assert.doesNotMatch(p, /ignored/); assert.match(p, /Chiku \(you know her very well/); assert.doesNotMatch(p, /Diane/);
});

function mk() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-')); const store = new Store({ dataDir: dir, assetsDir: dir, env: {} });
  let t = 1_000_000; const calls = []; let reply = 'Fredina: Hey Chiku.\nChiku: Hi Fredina!\nFredina: The user was kind today.\nChiku: Good to hear.';
  const llm = { chatOpenAI: async (a) => { calls.push(a); return a.system.startsWith('You write one general') ? 'They chatted about music and seemed upbeat.' : reply; } };
  const c = createCommunity({ store, llm, getAvailable: () => ['Fredina', 'Chiku'], now: () => t, setTimer: () => ({ unref() {} }) });
  return { store, c, calls, advance: (m) => { t += m * 60000; }, setReply: (r) => { reply = r; }, dir };
}
test('runs only after an hour away, one chat per interval, and stops when the user returns', async () => {
  const { c, calls, advance, store } = mk();
  assert.equal(await c.tick(), null); advance(59); assert.equal(await c.tick(), null); assert.equal(calls.length, 0); // not away yet
  advance(2); const e1 = await c.tick(); assert.ok(e1 && e1.lines.length === 4); assert.equal(e1.closeness, 0.9);
  assert.equal(await c.tick(), null); advance(5); assert.ok(await c.tick()); // spaced by the interval
  c.activity(); assert.equal(c.away(), false); advance(5); assert.equal(await c.tick(), null); // active again: paused
  advance(61); assert.ok(await c.tick()); // a new away period starts a new session
  assert.equal(c.status().total, 3);
  const heard = JSON.parse(fs.readFileSync(path.join(store.dataDir(), 'community', 'heard', 'chiku.json'), 'utf8')); assert.equal(heard[0].from, 'Fredina'); assert.equal(heard[0].w, 0.9);
  assert.match(c.promptFor('Chiku'), /your close friend Fredina said: "Hey Chiku\. The user was kind today\."/);
});
test('limits chats per away period, can be switched off, and a returning user cancels a chat being written', async () => {
  const { c, advance, store, calls } = mk(); advance(61);
  store.saveSettings({ community: { perSession: 2, everyMinutes: 1 } }, { internal: true });
  for (let i = 0; i < 5; i++) { await c.tick(); advance(2); } assert.equal(c.status().thisSession, 2);
  c.activity(); advance(61); store.saveSettings({ community: { enabled: false } }, { internal: true }); const n = calls.length; assert.equal(await c.tick(), null); assert.equal(calls.length, n);
  store.saveSettings({ community: { enabled: true } }, { internal: true });
  const { c: c2, advance: adv2 } = mk(); adv2(61); const slow = c2.tick(); c2.activity(); assert.equal(await slow, null); assert.equal(c2.log().length, 0);
});
test('strangers learn nothing about the user: no digest is requested and the prompt forbids it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-')); const store = new Store({ dataDir: dir, assetsDir: dir, env: {} }); let t = 0; const seen = [];
  const c = createCommunity({ store, llm: { chatOpenAI: async (a) => { seen.push(a.system); return 'Diane Foxington: Hello.\nFredina: Hi.'; } }, getAvailable: () => ['Diane Foxington', 'Fredina'], now: () => t, setTimer: () => ({ unref() {} }) });
  t = 61 * 60000; store.useCharacter('Fredina'); store.appendHistory('user', 'my secret plan'); const e = await c.tick();
  assert.ok(e); assert.equal(e.closeness, 0.1); assert.equal(seen.length, 1); assert.match(seen[0], /does not talk about the user at all/); assert.doesNotMatch(seen[0], /secret plan/);
});
