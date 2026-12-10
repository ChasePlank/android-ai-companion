import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../server/store.js';
import { startServer } from '../server/server.js';
import { parseControl } from '../shared/control.js';
import { ROXANNE_RIG } from '../shared/rig.js';
import { putAnimation, revertAnimation, listAnimations, describeAnimation } from '../shared/animlib.js';

test('parseControl: ANIMATE, SETDEFAULT, SETLIMIT, BACKGROUND', () => {
  const r = parseControl('Sure [ANIMATE: Hip Sway | Spine_jnt_03 turn=10 move=0.3 hold=0.2 | Spine_jnt_03 turn=-10 Head_jnt_06 tilt=5] [SETLIMIT: head turn=-20..30] [SETDEFAULT: R_Elbow_jnt_043 x=40] [BACKGROUND: night]');
  const save = r.actions.find((a) => a.type === 'save'); assert.equal(save.name, 'hip_sway'); assert.equal(save.frames.length, 2); assert.deepEqual(Object.keys(save.frames[1].nodes).sort(), ['Head_jnt_06', 'Spine_jnt_03']);
  assert.ok(r.actions.some((a) => a.type === 'animation' && a.id === 'gesture:hip_sway'));
  const lim = r.actions.find((a) => a.op === 'setLimit'); assert.equal(lim.axis, 2); assert.ok(lim.min <= lim.max);
  assert.equal(r.actions.find((a) => a.op === 'setDefault').xyz[0], 40);
  assert.equal(r.actions.find((a) => a.type === 'background').value, 'night');
  assert.equal(r.text, 'Sure');
});
test('animation library keeps versions and reverts', () => {
  const lib = {}; const f = (d) => [{ move: 0.3, hold: 0, nodes: { Head_jnt_06: [0, d, 0] } }];
  assert.equal(putAnimation(lib, 'wave', { frames: f(10) }, ROXANNE_RIG.gestures.wave), 'edited');
  assert.equal(putAnimation(lib, 'wave', { frames: f(20) }, null), 'edited'); assert.equal(lib.wave.prev.length, 2);
  assert.ok(revertAnimation(lib, 'wave')); assert.equal(lib.wave.frames[0].nodes.Head_jnt_06[1], 10);
  assert.ok(revertAnimation(lib, 'wave')); assert.equal(lib.wave, undefined); // back to the built-in
  assert.ok(listAnimations(lib, ROXANNE_RIG.gestures).some((a) => a.name === 'wave' && a.origin === 'builtin'));
  assert.match(describeAnimation(ROXANNE_RIG, 'wave', ROXANNE_RIG.gestures.wave), /^\[ANIMATE: wave \| R_Shoulder_jnt_042/);
});
function glb() {
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, nodes: Object.keys(ROXANNE_RIG.limits).map((name) => ({ name })), meshes: [{}] })); const j = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const h = Buffer.alloc(20); h.write('glTF', 0, 'latin1'); h.writeUInt32LE(2, 4); h.writeUInt32LE(20 + j.length, 8); h.writeUInt32LE(j.length, 12); h.writeUInt32LE(0x4e4f534a, 16); return Buffer.concat([h, j]);
}
test('chat: animations saved and announced, limits only when asked, background switches', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'an-')); const models = path.join(dir, 'm'); fs.mkdirSync(models); fs.writeFileSync(path.join(models, 'roxanne_wolf_security_breach.glb'), glb());
  const store = new Store({ dataDir: path.join(dir, 'd'), assetsDir: dir }); let reply = '';
  const llm = { chatOpenAI: async () => reply, completeOpenAI: async () => ({ content: reply }) };
  const { server, port } = await startServer({ store, distDir: dir, modelsDir: models, port: 0, llm, fetchImpl: async () => { throw new Error('offline'); } });
  const base = `http://127.0.0.1:${port}`, H = { 'X-Companion': '1', 'Content-Type': 'application/json' };
  const chat = async (message) => (await fetch(base + '/api/chat', { method: 'POST', headers: H, body: JSON.stringify({ message }) })).json();
  try {
    reply = 'Here [ANIMATE: shimmy | Head_jnt_06 y=10 move=0.3 | Head_jnt_06 y=-10]'; let r = await chat('do a shimmy');
    assert.match(r.announcements[0], /New animation "shimmy"/); assert.ok(r.actions.every((a) => a.type === 'animation'));
    reply = 'ok [ANIMATE: shimmy | Head_jnt_06 y=20]'; r = await chat('make the shimmy bigger'); assert.match(r.announcements[0], /was edited/);
    let a = await (await fetch(base + '/api/animations?file=roxanne_wolf_security_breach.glb')).json(); assert.ok(a.animations.find((x) => x.name === 'shimmy').canRevert);
    a = await (await fetch(base + '/api/animations', { method: 'POST', headers: H, body: JSON.stringify({ file: 'roxanne_wolf_security_breach.glb', op: 'revert', name: 'shimmy' }) })).json();
    assert.equal(a.animations.find((x) => x.name === 'shimmy').frames.length, 2);
    reply = 'ok [SETLIMIT: head turn=-20..30]'; r = await chat('hello there'); assert.deepEqual(r.announcements, []); assert.ok(r.warnings.some((w) => /did not ask/.test(w)));
    reply = 'ok [BACKGROUND: night]'; r = await chat('change the scene'); assert.match(r.announcements[0], /Background changed to Night/); assert.equal(r.background.id, 'night');
    const imp = await fetch(base + '/api/backgrounds?name=beach.png', { method: 'POST', headers: { 'X-Companion': '1' }, body: Buffer.from([137, 80, 78, 71]) }); assert.equal(imp.status, 200);
    assert.equal((await fetch(base + '/backgrounds/beach.png')).status, 200);
    reply = 'ok [BACKGROUND: beach]'; await fetch(base + '/api/backgrounds/select', { method: 'POST', headers: H, body: JSON.stringify({ id: 'night' }) }); r = await chat('beach please'); assert.equal(r.background.id, 'beach');
  } finally { server.close(); }
});
