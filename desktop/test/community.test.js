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
  assert.equal(sharing(0.9), 'high'); assert.equal(sharing(0.5), 'some'); assert.equal(sharing(0.1), 'little');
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
test('prompt rules: closeness sets how much of the user is shared, but even strangers may mention them', () => {
  const close = conversationPrompt({ a: 'Fredina', b: 'Chiku', c: 0.9, digestA: 'we talked about music', digestB: '', sentA: 'mean' });
  assert.match(close, /know each other very well/); assert.match(close, /fairly openly/); assert.match(close, /we talked about music/); assert.match(close, /unkind to Fredina/);
  const mid = conversationPrompt({ a: 'Roxanne', b: 'Loona', c: 0.4, digestA: 'x' }); assert.match(mid, /without much detail/);
  const far = conversationPrompt({ a: 'Diane Foxington', b: 'Fredina', c: 0.1, digestA: 'the user likes tea', sentA: 'mean' });
  assert.match(far, /only mentions the user in passing/); assert.match(far, /no details/); assert.doesNotMatch(far, /unkind/);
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
test('no cap on chats per away period; can be switched off; a returning user cancels a chat being written', async () => {
  const { c, advance, store, calls } = mk(); advance(61);
  store.saveSettings({ community: { everyMinutes: 1 } }, { internal: true });
  for (let i = 0; i < 25; i++) { await c.tick(); advance(2); } assert.equal(c.status().thisSession, 25);
  c.activity(); advance(61); store.saveSettings({ community: { enabled: false } }, { internal: true }); const n = calls.length; assert.equal(await c.tick(), null); assert.equal(calls.length, n);
  store.saveSettings({ community: { enabled: true } }, { internal: true });
  const { c: c2, advance: adv2 } = mk(); adv2(61); const slow = c2.tick(); c2.activity(); assert.equal(await slow, null); assert.equal(c2.log().length, 0);
});
test('strangers get a short, vague rule and no sentiment; the user is not hidden from them', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-')); const store = new Store({ dataDir: dir, assetsDir: dir, env: {} }); let t = 0; const seen = [];
  const c = createCommunity({ store, llm: { chatOpenAI: async (a) => { seen.push(a.system); return a.system.startsWith('You write one general') ? 'general chat about tea' : 'Diane Foxington: Hello.\nFredina: Hi.'; } }, getAvailable: () => ['Diane Foxington', 'Fredina'], now: () => t, setTimer: () => ({ unref() {} }) });
  t = 61 * 60000; c.noteTreatment('Fredina', 'insult'); store.useCharacter('Fredina'); store.appendHistory('user', 'my secret plan'); const e = await c.tick();
  assert.ok(e); assert.equal(e.closeness, 0.1); const main = seen.at(-1); assert.match(main, /only mentions the user in passing/); assert.match(main, /general chat about tea/); assert.doesNotMatch(main, /unkind|secret plan/);
});

test('hearsay: a close friend\'s report is confirmed when the user is mean to the listener too, and costs points once', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-')); const store = new Store({ dataDir: dir, assetsDir: dir, env: {} }); let t = 0;
  const c = createCommunity({ store, llm: { chatOpenAI: async (a) => (a.system.startsWith('You write one general') ? 'g' : 'Fredina: The user was rude to me.\nChiku: Oh no.\nFredina: Yes.\nChiku: Noted.') }, getAvailable: () => ['Fredina', 'Chiku'], now: () => t, setTimer: () => ({ unref() {} }) });
  c.noteTreatment('Fredina', 'insult'); assert.equal(c.sentimentOf('Fredina'), 'mean'); t = 61 * 60000; await c.tick();
  assert.equal(c.confirm('Chiku', 'neutral'), null); // nothing to confirm on an ordinary message
  const r = c.confirm('Chiku', 'insult'); assert.equal(r.delta, -5); assert.deepEqual(r.from, ['Fredina']); // round(6 * 0.9)
  assert.equal(c.confirm('Chiku', 'insult'), null); // already used
  // kind hearsay and a kind message: positive; kind hearsay but an insult: kept, contrasted, no points
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-')); const s2 = new Store({ dataDir: dir2, assetsDir: dir2, env: {} }); let t2 = 0;
  const c2 = createCommunity({ store: s2, llm: { chatOpenAI: async (a) => (a.system.startsWith('You write one general') ? 'g' : 'Fredina: They were so kind.\nChiku: Nice.') }, getAvailable: () => ['Fredina', 'Chiku'], now: () => t2, setTimer: () => ({ unref() {} }) });
  c2.noteTreatment('Fredina', 'compliment'); c2.noteTreatment('Fredina', 'compliment'); t2 = 61 * 60000; await c2.tick();
  assert.equal(c2.confirm('Chiku', 'insult'), null); assert.equal(c2.confirm('Chiku', 'compliment'), null); // already used, no points
  const kept = JSON.parse(fs.readFileSync(path.join(dir2, 'community', 'heard', 'chiku.json'), 'utf8')); assert.equal(kept[0].sent, 'kind'); assert.equal(kept[0].mine, 'mean'); assert.match(communityPrompt({ name: 'Chiku', heard: kept, familiarity: {}, available: ['Chiku', 'Fredina'] }), /so kind|They were so kind[\s\S]*but with you the user has been unkind/);
  t2 += 4 * 86400000; assert.equal(c2.sentimentOf('Fredina'), null); // old treatment stops counting
});

test('conversationPrompt: a contrasting experience is shared back and both sides are kept', () => {
  const p = conversationPrompt({ a: 'Fredina', b: 'Chiku', c: 0.9, sentA: 'kind', sentB: 'mean', contrastB: { told: 'kind', found: 'mean' } });
  assert.match(p, /Fredina once told Chiku|Chiku once told/); assert.match(p, /both remember both sides/);
});
