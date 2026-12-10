import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readGlb, rigMatch } from '../server/glb.js';
import { ROXANNE_RIG } from '../shared/rig.js';
import { Store } from '../server/store.js';
import { startServer } from '../server/server.js';

function glb(nodeNames, meshes = 1) {
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, nodes: nodeNames.map((name) => ({ name })), meshes: Array.from({ length: meshes }, () => ({})) }));
  const pad = Buffer.alloc((4 - (json.length % 4)) % 4, 0x20); const j = Buffer.concat([json, pad]);
  const h = Buffer.alloc(20); h.write('glTF', 0, 'latin1'); h.writeUInt32LE(2, 4); h.writeUInt32LE(20 + j.length, 8); h.writeUInt32LE(j.length, 12); h.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([h, j]);
}
test('readGlb lists nodes and rejects junk', () => {
  assert.deepEqual(readGlb(glb(['a', 'b'])).nodes, ['a', 'b']);
  assert.throws(() => readGlb(Buffer.from('not a glb at all, sorry....')), /Not a .glb/);
  const cut = glb(['a']).subarray(0, 30); assert.throws(() => readGlb(cut), /length mismatch|no JSON/);
});
test('rigMatch measures overlap with the Roxanne rig', () => {
  assert.equal(rigMatch(['x'], ROXANNE_RIG), 0);
  assert.equal(rigMatch([...Object.keys(ROXANNE_RIG.limits), ...Object.keys(ROXANNE_RIG.rest)], ROXANNE_RIG), 1);
});
test('import, select, serve and delete a model over the API', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdl-')); const builtin = path.join(dir, 'builtin'); fs.mkdirSync(builtin);
  fs.writeFileSync(path.join(builtin, ROXANNE_RIG.file), glb(Object.keys(ROXANNE_RIG.limits)));
  const store = new Store({ dataDir: path.join(dir, 'data'), assetsDir: path.join(dir, 'assets') });
  const { server, port } = await startServer({ store, distDir: dir, modelsDir: builtin, port: 0 }).then((r) => ({ server: r.server ?? r, port: r.port }));
  const base = `http://127.0.0.1:${port}`, H = { 'X-Companion': '1' };
  try {
    let j = await (await fetch(base + '/api/models')).json();
    assert.equal(j.models.length, 1); assert.equal(j.models[0].rigged, true);
    let r = await fetch(base + '/api/models?name=' + encodeURIComponent('Cool Fox.glb'), { method: 'POST', headers: H, body: glb(['Head', 'Tail']) });
    j = await r.json(); assert.equal(r.status, 200); assert.equal(j.active, 'Cool Fox.glb');
    assert.equal(j.models.find((m) => m.file === 'Cool Fox.glb').rigged, false);
    assert.equal((await fetch(base + '/models/' + encodeURIComponent('Cool Fox.glb'))).status, 200);
    assert.equal((await fetch(base + '/api/models?name=bad.txt', { method: 'POST', headers: H, body: glb(['a']) })).status, 400);
    assert.equal((await fetch(base + '/api/models?name=x.glb', { method: 'POST', headers: H, body: Buffer.from('nope') })).status, 400);
    assert.equal((await fetch(base + '/api/models?name=y.glb', { method: 'POST', body: glb(['a']) })).status, 403);
    assert.equal((await fetch(base + '/api/models/' + ROXANNE_RIG.file, { method: 'DELETE', headers: H })).status, 404);
    r = await fetch(base + '/api/models/' + encodeURIComponent('Cool Fox.glb'), { method: 'DELETE', headers: H }); j = await r.json();
    assert.equal(r.status, 200); assert.equal(j.active, ROXANNE_RIG.file);
  } finally { server.close(); }
});
