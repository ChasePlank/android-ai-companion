import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { emptyProfile, applyOp, transfer, effectiveRig, fromPhone, cleanProfile } from '../shared/calibration.js';
import { ROXANNE_RIG } from '../shared/rig.js';
import { parseControl } from '../shared/control.js';
import { Store } from '../server/store.js';
import { startServer } from '../server/server.js';

const nodes = ['Hips', 'Head', 'Arm_L'];
test('defaults must sit inside saved limits, and limits must contain the default', () => {
  let p = applyOp(emptyProfile(), { op: 'setDefault', node: 'Arm_L', xyz: [-70, 0, 0] }, nodes);
  p = applyOp(p, { op: 'setLimit', node: 'Arm_L', axis: 0, min: -90, max: 20 }, nodes);
  assert.deepEqual(p.limits.Arm_L[0], [-90, 20]);
  assert.throws(() => applyOp(p, { op: 'setDefault', node: 'Arm_L', xyz: [-100, 0, 0] }, nodes), /outside saved limits/);
  assert.throws(() => applyOp(p, { op: 'setLimit', node: 'Arm_L', axis: 0, min: 0, max: 20 }, nodes), /default is outside/);
  assert.throws(() => applyOp(p, { op: 'setLimit', node: 'Arm_L', axis: 0, min: 30, max: 20 }, nodes), /Minimum cannot exceed/);
  assert.throws(() => applyOp(p, { op: 'setDefault', node: 'Nope', xyz: [0, 0, 0] }, nodes), /Unknown node/);
  p = applyOp(p, { op: 'clearLimit', node: 'Arm_L', axis: 0 }, nodes); assert.equal(p.limits.Arm_L, undefined);
});
test('copying between models moves only nodes both share and lists the rest', () => {
  const from = { defaults: { Head: [0, 10, 0], Tail: [-90, 0, 0] }, limits: { Head: [[-5, 5], null, null] }, orientation: [0, 90, 0] };
  const r = transfer(from, ['Head', 'Hips']);
  assert.deepEqual(r.matched, ['Head']); assert.deepEqual(r.unmatched, ['Tail']); assert.deepEqual(r.profile.defaults, { Head: [0, 10, 0] });
});
test('saved defaults replace the rest pose and saved limits bound agent moves', () => {
  const p = { defaults: { Head_jnt_06: [0, 5, 0] }, limits: { Head_jnt_06: [[-10, 10], [0, 12], [-10, 10]] }, orientation: [0, 0, 0] };
  const rig = effectiveRig(ROXANNE_RIG, p, { rigged: true });
  assert.deepEqual(rig.rest.Head_jnt_06, [0, 5, 0]);
  const { actions, warnings } = parseControl('[MOVE: head nod=40]', rig);
  assert.equal(actions[0].frames[0].nodes.Head_jnt_06[1], 12); assert.match(warnings.join(), /clamped/);
  const bare = effectiveRig(ROXANNE_RIG, { defaults: { Hips: [1, 2, 3] }, limits: {}, orientation: [0, 0, 0] }, { rigged: false });
  assert.deepEqual(Object.keys(bare.rest), ['Hips']); assert.deepEqual(bare.limits, {});
});
test("the phone's saved calibration can be imported", () => {
  const out = fromPhone({ 'v1:loona.glb:abc:def': JSON.stringify({ orientation: [0, 90, 0], defaults: { '3:Head': [0, 5, 0] }, limits: { '3:Head:1': [-20, 20] } }) });
  assert.deepEqual(out['loona.glb'].defaults, { Head: [0, 5, 0] }); assert.deepEqual(out['loona.glb'].limits.Head, [null, [-20, 20], null]); assert.deepEqual(out['loona.glb'].orientation, [0, 90, 0]);
  assert.deepEqual(cleanProfile(out['loona.glb'], ['Head']).limits.Head[1], [-20, 20]);
});

function glb(names) {
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, nodes: names.map((name) => ({ name })), meshes: [{}] })); const j = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const h = Buffer.alloc(20); h.write('glTF', 0, 'latin1'); h.writeUInt32LE(2, 4); h.writeUInt32LE(20 + j.length, 8); h.writeUInt32LE(j.length, 12); h.writeUInt32LE(0x4e4f534a, 16); return Buffer.concat([h, j]);
}
test('calibration API: edit, copy, import, and full reset wipes it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cal-')); const models = path.join(dir, 'm'); fs.mkdirSync(models);
  fs.writeFileSync(path.join(models, 'loona.glb'), glb(['Root', 'Head', 'Ear'])); fs.writeFileSync(path.join(models, 'marie_blender.glb'), glb(['Root', 'Head', 'Hand']));
  const store = new Store({ dataDir: path.join(dir, 'd'), assetsDir: dir }); const { server, port } = await startServer({ store, distDir: dir, modelsDir: models, port: 0 });
  const base = `http://127.0.0.1:${port}`; const H = { 'X-Companion': '1', 'Content-Type': 'application/json' };
  const post = (u, o) => fetch(base + u, { method: 'POST', headers: H, body: JSON.stringify(o) });
  try {
    let r = await (await post('/api/calibration', { file: 'loona.glb', op: 'setDefault', node: 'Head', xyz: [0, 8, 0] })).json(); assert.deepEqual(r.profile.defaults.Head, [0, 8, 0]); assert.deepEqual(r.rig.rest.Head, [0, 8, 0]);
    assert.equal((await post('/api/calibration', { file: 'loona.glb', op: 'setLimit', node: 'Head', axis: 1, min: 20, max: 30 })).status, 400);
    r = await (await post('/api/calibration', { file: 'marie_blender.glb', op: 'transfer', from: 'loona.glb' })).json(); assert.equal(r.transfer.matched, 1); assert.deepEqual(r.transfer.unmatched, []);
    assert.equal((await post('/api/calibration', { file: 'marie_blender.glb', op: 'transfer', from: 'none.glb' })).status, 400);
    const imp = await (await fetch(base + '/api/calibration/import', { method: 'POST', headers: H, body: JSON.stringify({ 'v1:loona.glb:x:y': { defaults: { '1:Ear': [5, 0, 0] } }, 'v1:gone.glb:x:y': {} }) })).json(); assert.deepEqual(imp.imported, ['loona.glb']);
    const g = await (await fetch(base + '/api/calibration?file=loona.glb')).json(); assert.deepEqual(g.profile.defaults, { Ear: [5, 0, 0] });
    assert.ok(Object.keys((await (await fetch(base + '/api/calibration/export')).json()).profiles).includes('marie_blender.glb'));
    await post('/api/reset', { confirm: 'RESET' });
    assert.deepEqual((await (await fetch(base + '/api/calibration?file=loona.glb')).json()).profile.defaults, {});
  } finally { server.close(); }
});

test('node names: saved, cleaned, searchable by the agent, copied between models, dropped for nodes that no longer exist', () => {
  const nodes = ['Bone_A', 'Bone_B']; let p = applyOp(emptyProfile(), { op: 'setLabel', node: 'Bone_A', label: '  Left   <b>wrist</b>\n' }, nodes);
  assert.equal(p.labels.Bone_A, 'Left b wrist /b'); assert.throws(() => applyOp(p, { op: 'setLabel', node: 'Nope', label: 'x' }, nodes), /Unknown node/);
  p = applyOp(p, { op: 'setLabel', node: 'Bone_A', label: 'Left wrist' }, nodes); assert.equal(p.labels.Bone_A, 'Left wrist');
  const rig = effectiveRig({ ...ROXANNE_RIG, rest: {}, limits: { Bone_A: [[-9, 9], [-9, 9], [-9, 9]] }, aliases: {} }, p, { rigged: true }); assert.equal(rig.aliases.leftwrist, 'Bone_A');
  assert.deepEqual(cleanProfile(p, ['Bone_B']).labels, {}); assert.equal(transfer(p, ['Bone_A']).profile.labels.Bone_A, 'Left wrist');
  assert.equal(applyOp(p, { op: 'setLabel', node: 'Bone_A', label: '' }, nodes).labels.Bone_A, undefined);
});

test('phone node aliases arrive as labels', async () => {
  const { fromPhone } = await import('../shared/calibration.js');
  const out = fromPhone({ 'v1:m.glb:abc:x': { defaults: {}, limits: {}, orientation: [0, 0, 0], nodeAliases: { '12:Bone_7': 'left ear' } } });
  assert.equal(out['m.glb'].labels.Bone_7, 'left ear');
});
