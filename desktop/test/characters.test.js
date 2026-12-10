import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../server/store.js';
import { startServer } from '../server/server.js';
import { CHARACTERS, nudeUnlocked } from '../shared/characters.js';

function glb() {
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, nodes: [{ name: 'Head' }], meshes: [{}] })); const j = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const h = Buffer.alloc(20); h.write('glTF', 0, 'latin1'); h.writeUInt32LE(2, 4); h.writeUInt32LE(20 + j.length, 8); h.writeUInt32LE(j.length, 12); h.writeUInt32LE(0x4e4f534a, 16); return Buffer.concat([h, j]);
}
test('nude variants are locked by default and unlock by dev mode or Lover range', () => {
  const rel = (v) => ({ relationship: { Bonfie: { score: v } } });
  assert.equal(nudeUnlocked({}, 'Bonfie'), false);
  assert.equal(nudeUnlocked({ dev: { enabled: true } }, 'Bonfie'), false); // developer mode alone does not unlock
  assert.equal(nudeUnlocked(rel(1000), 'Bonfie'), true);
  assert.equal(nudeUnlocked(rel(999), 'Bonfie'), false);
  assert.equal(nudeUnlocked(rel(1100), 'Bonfie'), false);
  assert.equal(nudeUnlocked({ ...rel(0), dev: { enabled: true }, devOverride: { on: true, scores: { Bonfie: 1050 } } }, 'Bonfie'), true);
  assert.equal(nudeUnlocked({ ...rel(0), dev: { enabled: false }, devOverride: { on: true, scores: { Bonfie: 1050 } } }, 'Bonfie'), false);
});
test('only the base list is shown; nude files are hidden and unserved until unlocked', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-')); const models = path.join(dir, 'm'); fs.mkdirSync(models);
  for (const c of CHARACTERS) { fs.writeFileSync(path.join(models, c.file), glb()); if (c.nude) fs.writeFileSync(path.join(models, c.nude), glb()); }
  const store = new Store({ dataDir: path.join(dir, 'd'), assetsDir: dir });
  const { server, port } = await startServer({ store, distDir: dir, modelsDir: models, port: 0 });
  const base = `http://127.0.0.1:${port}`, H = { 'X-Companion': '1', 'Content-Type': 'application/json' };
  try {
    let m = await (await fetch(base + '/api/models')).json();
    assert.deepEqual(m.models.map((x) => x.name), CHARACTERS.filter((c) => !c.devOnly).map((c) => c.name)); // Fexa has only a nude model, so she is dev-only
    assert.ok(m.models.every((x) => !/nude|naked|nsfw/i.test(x.file)));
    assert.equal((await fetch(base + '/models/fexa_blush_alt_nude.glb')).status, 404);
    assert.equal((await fetch(base + '/models/' + encodeURIComponent('marie_nsfw.glb'))).status, 404);
    assert.equal((await fetch(base + '/models/' + encodeURIComponent('bonfie (1).glb'))).status, 200);
    let c = await (await fetch(base + '/api/characters')).json(); assert.ok(c.characters.every((x) => x.nude === null));
    const post = (u, o) => fetch(base + u, { method: 'POST', headers: H, body: JSON.stringify(o) });
    assert.equal((await post('/api/relationship', { name: 'Marie', score: 1000 })).status, 403);
    assert.equal((await post('/api/settings', { dev: { enabled: true } })).status, 200);
    c = await (await fetch(base + '/api/characters')).json(); assert.equal(c.dev, false); // the settings route cannot switch dev mode on
    assert.equal((await post('/api/dev', { password: 'roxanne' })).status, 403); // case sensitive
    assert.equal((await post('/api/dev', { password: 'Roxanne' })).status, 200);
    m = await (await fetch(base + '/api/models')).json(); assert.ok(m.models.some((x) => x.name === 'Fexa')); // developer mode reveals Fexa
    // developer mode alone does not reveal the variant; a test level in the Lover range does
    assert.equal((await fetch(base + '/models/marie_nsfw.glb')).status, 404);
    await post('/api/relationship', { name: 'Marie', score: 1000 });
    assert.equal((await fetch(base + '/models/marie_nsfw.glb')).status, 200);
    c = await (await fetch(base + '/api/characters')).json(); assert.equal(c.characters.find((x) => x.name === 'Marie').nude, 'marie_nsfw.glb');
    await post('/api/dev', { off: true }); // override switches off with developer mode
    assert.equal((await fetch(base + '/models/marie_nsfw.glb')).status, 404);
    // five wrong passwords lock developer mode, even for the right password, until a full reset
    for (let i = 0; i < 5; i++) assert.equal((await post('/api/dev', { password: 'nope' })).status, 403);
    assert.equal((await post('/api/dev', { password: 'Roxanne' })).status, 423);
    assert.equal((await post('/api/reset', { confirm: 'no' })).status, 400);
    assert.equal((await post('/api/reset', { confirm: 'RESET' })).status, 200);
    assert.equal((await post('/api/dev', { password: 'Roxanne' })).status, 200);
  } finally { server.close(); }
});
