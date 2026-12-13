import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { Store } from '../server/store.js';
import { startServer } from '../server/server.js';
import { CHARACTERS } from '../shared/characters.js';
import { relationshipPrompt } from '../shared/relationship.js';

function glb() {
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, nodes: [{ name: 'Head' }], meshes: [{}] })); const j = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const h = Buffer.alloc(20); h.write('glTF', 0, 'latin1'); h.writeUInt32LE(2, 4); h.writeUInt32LE(20 + j.length, 8); h.writeUInt32LE(j.length, 12); h.writeUInt32LE(0x4e4f534a, 16); return Buffer.concat([h, j]);
}
async function mk(llm) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-')); const models = path.join(dir, 'm'); fs.mkdirSync(models); const assets = path.join(dir, 'a'); fs.mkdirSync(assets);
  fs.writeFileSync(path.join(assets, 'persona.md'), 'I am Roxanne, proud wolf.'); fs.writeFileSync(path.join(assets, 'memory.md'), 'Chase likes FNAF.\n');
  for (const c of CHARACTERS) fs.writeFileSync(path.join(models, c.file), glb());
  const store = new Store({ dataDir: path.join(dir, 'd'), assetsDir: assets, env: {} }); store.saveSettings({ web: { enabled: false }, art: { enabled: false } }); // these tests are about prompts, not web tools
  const { server, port } = await startServer({ store, distDir: dir, modelsDir: models, port: 0, llm });
  const base = `http://127.0.0.1:${port}`, H = { 'X-Companion': '1', 'Content-Type': 'application/json' };
  const post = (u, o) => fetch(base + u, { method: 'POST', headers: H, body: JSON.stringify(o) });
  const get = (u) => fetch(base + u).then((r) => r.json());
  const use = (name) => post('/api/settings', { activeModel: CHARACTERS.find((c) => c.name === name).file });
  return { server, store, post, get, use, dir };
}

test('each character has its own conversation, and switching back brings it back', async () => {
  const seen = []; const { server, post, get, use } = await mk({ chatOpenAI: async (a) => { seen.push(a); return 'ok'; } });
  try {
    await use('Fredina'); await (await post('/api/chat', { message: 'hello fredina' })).json();
    await use('Marie'); assert.deepEqual((await get('/api/history')).messages, []);
    await (await post('/api/chat', { message: 'hello marie' })).json();
    assert.equal(seen.at(-1).history.length, 0); // Marie's prompt carries nothing said to Fredina
    assert.deepEqual((await get('/api/history')).messages.map((m) => m.content), ['hello marie', 'ok']);
    await use('Fredina');
    const h = await get('/api/history'); assert.equal(h.character, 'Fredina'); assert.deepEqual(h.messages.map((m) => m.content), ['hello fredina', 'ok']);
    await (await post('/api/chat', { message: 'again' })).json(); assert.equal(seen.at(-1).history.length, 2);
  } finally { server.close(); }
});

test('only Roxanne and Loona can have agents; everyone else is plain and never gets Roxanne\'s persona or memory', async () => {
  const seen = []; const { server, store, post, use } = await mk({ chatOpenAI: async (a) => { seen.push(a); return 'ok'; }, completeOpenAI: async (a) => { seen.push({ system: a.messages[0].content }); return { content: 'ok' }; } });
  try {
    fs.mkdirSync(path.join(store.agentsDir(), 'zed', 'blocks'), { recursive: true }); fs.writeFileSync(path.join(store.agentsDir(), 'zed', 'agent.json'), JSON.stringify({ id: 'a', name: 'Zed' }));
    fs.writeFileSync(path.join(store.agentsDir(), 'zed', 'blocks', 'persona.md'), 'I am Zed the agent.');
    await post('/api/settings', { activeAgent: 'zed', provider: 'letta' }); // a global agent selection must not leak to other characters
    await use('Fredina'); await post('/api/chat', { message: 'hi' });
    assert.doesNotMatch(seen.at(-1).system, /Zed|Roxanne|FNAF/); assert.match(seen.at(-1).system, /You are Fredina/); assert.match(seen.at(-1).system, /Stay in character as Fredina/); assert.doesNotMatch(seen.at(-1).system, /REMEMBER/);
    await use('Loona'); await post('/api/chat', { message: 'hi' });
    assert.doesNotMatch(seen.at(-1).system, /Zed/); assert.match(seen.at(-1).system, /You are Loona/); // Loona has no agent assigned
    await post('/api/settings', { loonaAgent: 'zed' }); await (await post('/api/chat', { message: 'hi' })).text();
    assert.match(seen.at(-1).system, /I am Zed the agent/);
    await use('Roxanne'); // Roxanne's own selection is separate
    assert.equal(store.active('Roxanne'), 'zed'); assert.equal(store.active('Fredina'), null); assert.equal(store.active('Diane Foxington'), null);
    // history lives apart: plain characters under chars/, agent-backed ones with their agent
    assert.ok(fs.existsSync(path.join(store.dataDir(), 'chars', 'fredina', 'history')));
    assert.ok(fs.existsSync(path.join(store.agentsDir(), 'zed', 'history'))); // Loona's chat after her agent was assigned
  } finally { server.close(); }
});

test('every character is told the relationship, but only developer mode may reveal it', async () => {
  const seen = []; const { server, post, get, use } = await mk({ chatOpenAI: async (a) => { seen.push(a); return 'ok'; } });
  try {
    await use('Fredina'); let r = await (await post('/api/chat', { message: 'you are so smart' })).json();
    assert.match(seen.at(-1).system, /Your relationship with the user: Acquaintance/); assert.match(seen.at(-1).system, /Never tell the user the level name/);
    assert.equal(r.rel, undefined); assert.equal((await get('/api/history')).rel, undefined); assert.equal((await get('/api/history')).messages[0].rel, undefined);
    assert.equal((await post('/api/dev', { password: 'Roxanne' })).status, 200);
    r = await (await post('/api/chat', { message: 'you are so smart' })).json();
    assert.match(seen.at(-1).system, /Developer mode is on/); assert.equal(r.rel.name, 'Fredina'); assert.equal(typeof r.rel.delta, 'number'); assert.ok(r.rel.score > 100);
    const h = await get('/api/history'); assert.equal(h.rel.name, 'Fredina'); assert.equal(h.messages.filter((m) => m.rel).length, 1); assert.equal(h.messages.find((m) => m.rel).role, 'user');
  } finally { server.close(); }
});

test('relationshipPrompt scales warmth with the level', () => {
  assert.match(relationshipPrompt({ name: 'X', score: 20, dev: false }), /guarded or cold/);
  assert.match(relationshipPrompt({ name: 'X', score: 650, dev: false }), /Best Friend/);
  assert.match(relationshipPrompt({ name: 'X', score: 950, dev: true }), /Sweetheart/);
});

test('server: confirmed hearsay changes the listener\'s score, shown only in developer mode', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hs-')); const models = path.join(dir, 'm'); fs.mkdirSync(models);
  for (const c of CHARACTERS.filter((x) => ['Fredina', 'Chiku'].includes(x.name))) fs.writeFileSync(path.join(models, c.file), glb()); // only these two exist, so they are the pair
  const store = new Store({ dataDir: path.join(dir, 'd'), assetsDir: dir, env: {} }); store.saveSettings({ web: { enabled: false }, art: { enabled: false } });
  const { server, port, state } = await startServer({ store, distDir: dir, modelsDir: models, port: 0, llm: { chatOpenAI: async (a) => (a.system.startsWith('You write one general') ? 'g' : 'Fredina: The user was rude.\nChiku: Ugh.') } });
  const H = { 'X-Companion': '1', 'Content-Type': 'application/json' }; const post = (u, o) => fetch(`http://127.0.0.1:${port}${u}`, { method: 'POST', headers: H, body: JSON.stringify(o) });
  const use = (n) => post('/api/settings', { activeModel: CHARACTERS.find((c) => c.name === n).file });
  try {
    await post('/api/dev', { password: 'Roxanne' }); await use('Fredina'); await (await post('/api/chat', { message: 'you are stupid' })).json();
    const com = state.community; com.stopForTest?.(); // the real timer is not running in tests; drive one chat by hand
    await store.saveSettings({ community: { idleMinutes: 1 } }, { internal: true });
    const real = Date.now; Date.now = () => real() + 2 * 3600 * 1000; try { assert.ok(await com.tick()); } finally { Date.now = real; }
    await use('Chiku'); const r = await (await post('/api/chat', { message: 'you are stupid' })).json();
    assert.equal(r.rel.extra, -5); assert.deepEqual(r.rel.from, ['Fredina']); assert.ok(r.rel.score < 100 - 10);
    const h = await (await fetch(`http://127.0.0.1:${port}/api/history`)).json(); assert.equal(h.messages.find((m) => m.rel)?.rel.extra, -5);
  } finally { server.close(); }
});

test('voice: each recording is kept, up to a limit, and settings saves cannot overwrite them or leak the key', async () => {
  const { server, post, get, store } = await mk({ chatOpenAI: async () => 'ok' });
  try {
    const print = (p) => ({ v: 1, c: Array(12).fill(1), sd: Array(12).fill(0.5), p, ps: 0.1, n: 8 });
    assert.equal((await get('/api/voiceprint')).count, 0);
    for (let i = 0; i < 14; i++) assert.equal((await post('/api/voiceprint', { print: print(6 + i / 10) })).status, 200);
    assert.equal((await post('/api/voiceprint', { print: { v: 1 } })).status, 400);
    const v = await get('/api/voiceprint'); assert.equal(v.count, 12); assert.equal(v.prints.at(-1).p, 6 + 13 / 10); assert.equal(v.onlyMyVoice, true);
    await post('/api/settings', { listen: { enabled: true, voiceThreshold: '1.3', voiceprints: [] }, web: { googleKey: 'secret-key' } });
    assert.equal((await get('/api/voiceprint')).count, 12); // the form cannot wipe them
    const s = await get('/api/settings'); assert.equal(s.web.googleKey, '••••'); assert.equal(s.listen.voiceprints, undefined);
    await post('/api/settings', { web: { googleKey: '••••' } }); assert.equal(store.settings().web.googleKey, 'secret-key'); // the mask never overwrites it
    await fetch(server.address ? `http://127.0.0.1:${server.address().port}/api/voiceprint` : '', { method: 'DELETE', headers: { 'X-Companion': '1' } });
    assert.equal((await get('/api/voiceprint')).count, 0);
  } finally { server.close(); }
});

test('scene is saved per character, cleaned, and survives a restart of the request', async () => {
  const { server, post, get } = await mk({});
  try {
    assert.equal((await get('/api/scene?name=Roxanne')).saved, false);
    const r = await (await post('/api/scene?name=Roxanne', { scene: { bg: { kind: 'color', c1: '#112233' }, props: [{ kind: 'box', x: 99, color: '#ff0000' }, { kind: 'bad' }] } })).json();
    assert.equal(r.scene.props.length, 1); assert.equal(r.scene.props[0].x, 3);
    assert.equal((await get('/api/scene?name=Roxanne')).scene.bg.c1, '#112233'); assert.equal((await get('/api/scene?name=Loona')).saved, false);
    assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/api/scene?name=Roxanne`, { method: 'POST', body: '{}' })).status, 403);
  } finally { server.close(); }
});
