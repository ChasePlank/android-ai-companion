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
  assert.equal(nudeUnlocked({}, 'Bonfie'), false);
  assert.equal(nudeUnlocked({ dev: { enabled: true } }, 'Bonfie'), true);
  assert.equal(nudeUnlocked({ relationship: { Bonfie: 1000 } }, 'Bonfie'), true);
  assert.equal(nudeUnlocked({ relationship: { Bonfie: 999 } }, 'Bonfie'), false);
  assert.equal(nudeUnlocked({ relationship: { Bonfie: 1100 } }, 'Bonfie'), false);
});
test('only the base list is shown; nude files are hidden and unserved until unlocked', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ch-')); const models = path.join(dir, 'm'); fs.mkdirSync(models);
  for (const c of CHARACTERS) { fs.writeFileSync(path.join(models, c.file), glb()); if (c.nude) fs.writeFileSync(path.join(models, c.nude), glb()); }
  const store = new Store({ dataDir: path.join(dir, 'd'), assetsDir: dir });
  const { server, port } = await startServer({ store, distDir: dir, modelsDir: models, port: 0 });
  const base = `http://127.0.0.1:${port}`, H = { 'X-Companion': '1', 'Content-Type': 'application/json' };
  try {
    let m = await (await fetch(base + '/api/models')).json();
    assert.deepEqual(m.models.map((x) => x.name), CHARACTERS.map((c) => c.name));
    assert.ok(m.models.every((x) => !/nude|naked|nsfw/i.test(x.file) || x.file === 'fexa_blush_alt_nude.glb'));
    assert.equal((await fetch(base + '/models/' + encodeURIComponent('marie_nsfw.glb'))).status, 404);
    assert.equal((await fetch(base + '/models/' + encodeURIComponent('bonfie (1).glb'))).status, 200);
    let c = await (await fetch(base + '/api/characters')).json(); assert.ok(c.characters.every((x) => x.nude === null));
    assert.equal((await fetch(base + '/api/relationship', { method: 'POST', headers: H, body: JSON.stringify({ name: 'Marie', score: 1000 }) })).status, 403);
    assert.equal((await fetch(base + '/api/dev', { method: 'POST', headers: H, body: JSON.stringify({ password: 'wrong' }) })).status, 403);
    assert.equal((await fetch(base + '/api/settings', { method: 'POST', headers: H, body: JSON.stringify({ dev: { enabled: true } }) })).status, 200);
    c = await (await fetch(base + '/api/characters')).json(); assert.equal(c.dev, false); // the settings route cannot switch dev mode on
    assert.equal((await fetch(base + '/api/dev', { method: 'POST', headers: H, body: JSON.stringify({ password: 'Roxanne' }) })).status, 200);
    c = await (await fetch(base + '/api/characters')).json(); assert.equal(c.characters.find((x) => x.name === 'Marie').nude, 'marie_nsfw.glb');
    assert.equal((await fetch(base + '/models/marie_nsfw.glb')).status, 200);
    await fetch(base + '/api/dev', { method: 'POST', headers: H, body: JSON.stringify({ off: true }) });
    assert.equal((await fetch(base + '/models/marie_nsfw.glb')).status, 404);
    await fetch(base + '/api/dev', { method: 'POST', headers: H, body: JSON.stringify({ password: 'Roxanne' }) });
    await fetch(base + '/api/relationship', { method: 'POST', headers: H, body: JSON.stringify({ name: 'Marie', score: 1000 }) });
    await fetch(base + '/api/dev', { method: 'POST', headers: H, body: JSON.stringify({ off: true }) });
    assert.equal((await fetch(base + '/models/marie_nsfw.glb')).status, 200); // Lover range keeps it unlocked without dev mode
  } finally { server.close(); }
});
