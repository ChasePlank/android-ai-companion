import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { buildAutoRig, sanitizeNodeName } from '../shared/autorig.js';
import { ROXANNE_RIG } from '../shared/rig.js';
import { parseControl, describeControls } from '../shared/control.js';
import { effectiveRig } from '../shared/calibration.js';
import { CHARACTERS } from '../shared/characters.js';
import { readGlb } from '../server/glb.js';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const load = (file) => { const p = path.join(dir, file); return fs.existsSync(p) ? readGlb(fs.readFileSync(p)) : null; };
const rigOf = (file, rest) => { const g = load(file); return g && buildAutoRig(g.raw, { joints: new Set(g.joints), rest }); };

// A tiny hand-made skeleton: root > spine > neck > head (+ two ears), facing +Z, Y up.
const mini = () => [
  { name: 'Root', children: [1] }, { name: 'Spine', children: [2], translation: [0, 1, 0] }, { name: 'Neck', children: [3], translation: [0, 0.5, 0] },
  { name: 'Head', children: [4, 5], translation: [0, 0.2, 0] }, { name: 'Ear.L', translation: [0.1, 0.2, 0] }, { name: 'Ear.R', translation: [-0.1, 0.2, 0] },
];
test('names are sanitized the way three.js renames nodes', () => { assert.equal(sanitizeNodeName('Eye.R Joint[1]:a/b'), 'EyeR_Joint1ab'); });
test('a minimal skeleton gets head, neck, spine and ears with world-axis semantics', () => {
  const r = buildAutoRig(mini()); assert.ok(r.auto);
  assert.deepEqual(Object.keys(r.aliases).sort(), ['chest', 'head', 'leftear', 'neck', 'rightear', 'spine'].filter((k) => k !== 'chest').sort());
  assert.deepEqual(r.semantic.Head.nod, [0, 1]); assert.deepEqual(r.semantic.Head.turn, [1, 1]); assert.deepEqual(r.semantic.Head.tilt, [2, -1]);
  assert.ok(r.gestures.nod && r.gestures.shake && r.gestures.flick_ears); assert.equal(r.gestures.wave, undefined); assert.equal(r.gestures.wag_tail, undefined);
  assert.ok(r.face.talk, 'no jaw: head bobs while speaking');
});
test('a skeleton with no recognisable body joints is not controllable', () => { assert.equal(buildAutoRig([{ name: 'a', children: [1] }, { name: 'b' }]), null); });
test('the axes it works out for Roxanne match her hand-tuned rig', () => {
  const g = load('roxanne_wolf_security_breach.glb'); if (!g) return;
  const r = buildAutoRig(g.raw, { joints: new Set(g.joints) });
  for (const k of ['nod', 'turn', 'tilt']) assert.deepEqual(r.semantic.Head_jnt_06[k], ROXANNE_RIG.semantic.Head_jnt_06[k], k);
  assert.deepEqual(r.semantic.Neck_jnt_05.turn, ROXANNE_RIG.semantic.Neck_jnt_05.turn);
});
test('every built-in character other than Roxanne can be moved, with gestures that stay in limits', () => {
  let checked = 0;
  for (const c of CHARACTERS) {
    const r = rigOf(c.file); if (!r) { assert.ok(!load(c.file), `${c.name} has a file but no rig`); continue; } checked++;
    assert.ok(Object.keys(r.gestures).length >= 2, `${c.name} gestures`); assert.ok(r.aliases.head || r.aliases.lefteye || r.aliases.tail, `${c.name} has a main joint`);
    const full = effectiveRig(r, null, { rigged: true });
    for (const name of Object.keys(r.gestures)) { const { actions, warnings } = parseControl(`[GESTURE: ${name}]`, full); assert.equal(actions.length, 1, `${c.name} ${name}`); assert.deepEqual(warnings, []); }
    if (r.aliases.head) { const { actions } = parseControl('[MOVE: head nod=999 turn=999]', full); const n = Object.values(actions[0].frames[0].nodes)[0]; assert.ok(n.every((v) => Math.abs(v) <= 35), `${c.name} clamp`); }
    assert.match(describeControls(full), /You can move your own body/);
  }
  if (load('fredina_cally3d.glb')) assert.ok(checked >= 7);
});
test('Fredina (no jaw, no eyelids) can gesture, gaze and ignore blink', () => {
  const r = rigOf('fredina_cally3d.glb'); if (!r) return; const full = effectiveRig(r, null, { rigged: true });
  assert.ok(r.face.eyes.length === 2 && !r.face.jaw && r.face.talk);
  const { actions } = parseControl('[GAZE: right=10 up=5] [BLINK] [GESTURE: wave]', full); assert.deepEqual(actions.map((a) => a.id), ['gaze', 'gesture:wave']);
  assert.doesNotMatch(describeControls(full), /BLINK/);
});
test('saved default poses are the rest the gestures are built around', () => {
  const r0 = buildAutoRig(mini()); const head = r0.aliases.head; const ax = r0.semantic[head].nod[0];
  const r1 = buildAutoRig(mini(), { rest: { [head]: [0, 0, 7] } }); const f = r1.gestures.nod.frames[0].nodes[head];
  assert.equal(f[2], 7 + (ax === 2 ? 22 * r1.semantic[head].nod[1] : 0));
});
