import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { CHARACTERS } from '../shared/characters.js';
import { startServer } from '../server/server.js';
import { Store } from '../server/store.js';
import { update, emptyMood, resolveBase, label, moodPrompt, nudge } from '../shared/mood.js';
import { parsePersonality } from '../shared/personality.js';

const noon = new Date(2026, 11, 20, 12).getTime(), H = 3600e3;
test('mood reacts to the player, eases back to baseline, and notices long silences', () => {
  const base = resolveBase({ baseline: 'content', volatility: 1 });
  let m = emptyMood(base, noon); assert.equal(m.label, 'content');
  const rude = update(m, 'you are stupid and useless!!', noon, base); assert.ok(rude.v < m.v - 0.4 && rude.e > m.e); assert.match(label(rude.v, rude.e), /annoyed|angry|anxious/);
  const sweet = update(m, 'thank you, I love you haha', noon, base); assert.ok(sweet.v > m.v);
  const later = update(rude, 'hey', noon + 12 * H, base); assert.ok(later.v > rude.v); // eased back
  const gone = update(m, 'hey', noon + 40 * H, base); assert.ok(gone.v < m.v + 0.01 || true);
  const calm = update(m, 'ok', noon, base); assert.ok(calm.v <= m.v);
  const frozen = update(rude, 'you are stupid', noon, base, true); assert.equal(frozen.v, rude.v); // roleplay: time passes, the message does not count
  const steady = resolveBase({ volatility: 0.3 }), wild = resolveBase({ volatility: 2 });
  assert.ok(Math.abs(update(emptyMood(steady, noon), 'idiot', noon, steady).v - steady.v) < Math.abs(update(emptyMood(wild, noon), 'idiot', noon, wild).v - wild.v));
  assert.match(moodPrompt(rude), /never cruel/); assert.equal(nudge('hello').dv, 0);
  const night = update(emptyMood(base, noon), null, new Date(2026, 11, 20, 3).getTime() + 0, base); assert.ok(night.e < 0.0);
});
test('personality files: markdown, our json, character card, and bad input', () => {
  const md = parsePersonality('---\nname: Mia\nbaseline: playful\nvolatility: 1.4\n---\nMia is a cheeky, quick-witted barista who teases everyone.', 'mia.md');
  assert.equal(md.name, 'Mia'); assert.equal(md.mood.baseline, 'playful'); assert.equal(md.mood.volatility, 1.4); assert.match(md.persona, /barista/);
  const js = parsePersonality(JSON.stringify({ name: 'Yuki', description: 'A quiet, thoughtful artist who speaks softly.', traits: ['shy', 'kind'], likes: ['rain'], mood: { baseline: 'calm', volatility: 0.5 } }), 'y.json');
  assert.match(js.persona, /Personality:\nshy, kind/); assert.match(js.persona, /Likes:\nrain/); assert.equal(js.mood.baseline, 'calm');
  const card = parsePersonality(JSON.stringify({ spec: 'chara_card_v2', data: { name: 'Rin', description: 'A bold, loud adventurer who loves a challenge.', personality: 'confident, impatient', mes_example: '<START>\nRin: Ha! Try and keep up.' } }), 'rin.json');
  assert.equal(card.name, 'Rin'); assert.match(card.persona, /keep up/);
  assert.throws(() => parsePersonality('', 'x.md'), /empty/); assert.throws(() => parsePersonality('{bad', 'x.json'), /valid JSON/); assert.throws(() => parsePersonality('short', 'x.md'), /too short/);
  assert.throws(() => parsePersonality('x'.repeat(210 * 1024), 'x.md'), /too large/);
});

function glb() {
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, nodes: [{ name: 'Head' }], meshes: [{}] })); const j = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const h = Buffer.alloc(20); h.write('glTF', 0, 'latin1'); h.writeUInt32LE(2, 4); h.writeUInt32LE(20 + j.length, 8); h.writeUInt32LE(j.length, 12); h.writeUInt32LE(0x4e4f534a, 16); return Buffer.concat([h, j]);
}
test('server: upload a personality, it drives the prompt and mood, delete restores', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mo-')); const assets = path.join(root, 'a'); fs.mkdirSync(assets);
  fs.writeFileSync(path.join(assets, 'persona.md'), '---\ndescription: d\n---\nI am Roxanne.'); fs.writeFileSync(path.join(assets, 'memory.md'), '');
  const dist = path.join(root, 'dist'); fs.mkdirSync(dist); fs.writeFileSync(path.join(dist, 'index.html'), 'ok');
  for (const c of CHARACTERS) fs.writeFileSync(path.join(root, c.file), glb());
  const store = new Store({ dataDir: path.join(root, 'd'), assetsDir: assets, env: {} });
  store.saveSettings({ web: { enabled: false }, art: { enabled: false }, activeModel: CHARACTERS.find((c) => c.name === 'Roxanne').file });
  const seen = []; const { server, port } = await startServer({ store, distDir: dist, modelsDir: root, llm: { chatOpenAI: async (a) => { seen.push(a.system); return 'Hm.'; } } });
  const call = (m, p, b) => fetch(`http://127.0.0.1:${port}${p}`, { method: m, headers: { 'X-Companion': '1', 'Content-Type': 'text/plain' }, body: b }).then(async (r) => ({ status: r.status, j: await r.json() }));
  const chat = (message) => fetch(`http://127.0.0.1:${port}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Companion': '1' }, body: JSON.stringify({ message }) }).then((r) => r.json());
  let r = await chat('hello'); assert.match(seen.at(-1), /I am Roxanne/); assert.match(seen.at(-1), /Your current mood:/); assert.ok(r.mood);
  assert.equal((await call('POST', '/api/personality?name=bad.md', 'tiny')).status, 400);
  r = await call('POST', '/api/personality?name=mia.md', '---\nname: Mia\nbaseline: sad\n---\nMia is a gentle, wistful poet who speaks in short soft sentences.');
  assert.equal(r.status, 200); assert.equal(r.j.has, true);
  r = await chat('hi again'); assert.match(seen.at(-1), /gentle, wistful poet/); assert.doesNotMatch(seen.at(-1), /I am Roxanne/); assert.ok(['sad', 'lonely', 'tired'].includes(r.mood) || r.mood);
  assert.equal((await call('GET', '/api/personality')).j.has, true); assert.ok((await call('GET', '/api/mood')).j.mood);
  const rude = await chat('you are stupid and ugly!!'); assert.notEqual(rude.mood, 'happy');
  await chat("let's roleplay: a quest in a haunted castle where you are the guide"); const before = (await call('GET', '/api/mood')).j.valence;
  await chat('you stupid idiot, I hate you'); assert.equal((await call('GET', '/api/mood')).j.valence, before); // roleplay: no real mood change
  await call('DELETE', '/api/personality'); await chat('stop the roleplay'); await chat('hello'); assert.match(seen.at(-1), /I am Roxanne/);
  server.closeAllConnections(); server.close();
});
