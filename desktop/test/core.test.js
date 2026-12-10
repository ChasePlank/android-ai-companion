import test from 'node:test';
import assert from 'node:assert/strict';
import { parseControl, clampOffset, describeControls } from '../shared/control.js';
import { ROXANNE_RIG as rig } from '../shared/rig.js';
import { fitBlock, buildSystemPrompt, FALLBACK_PERSONA } from '../shared/persona.js';
import { extractNotes, stripRemember, mergeNotes } from '../shared/memory.js';
import { AnimationPlayer } from '../shared/player.js';

test('control tags are stripped from text and become actions', () => {
  const r = parseControl('Hi [GESTURE: wave] there [BLINK] [GAZE: right=10 up=5]');
  assert.equal(r.text, 'Hi there');
  assert.deepEqual(r.actions.map((a) => a.id), ['gesture:wave', 'blink', 'gaze']);
});
test('MOVE is relative to rest and uses semantic axes', () => {
  const r = parseControl('[MOVE: head nod=15 turn=-20]');
  assert.deepEqual(r.actions[0].frames[0].nodes.Head_jnt_06, [0, 25, -20]);
});
test('limits can never be exceeded', () => {
  const r = parseControl('[MOVE: head nod=500 turn=500 tilt=500] [MOVE: jaw y=999] [MOVE: right elbow x=9999]');
  for (const a of r.actions) for (const f of a.frames) for (const [n, xyz] of Object.entries(f.nodes))
    xyz.forEach((v, i) => assert.ok(v >= rig.limits[n][i][0] && v <= rig.limits[n][i][1], `${n}[${i}]=${v}`));
  assert.ok(r.warnings.some((w) => /clamped/.test(w)));
});
test('unknown joints, gestures and axes are rejected, not guessed', () => {
  const r = parseControl('[MOVE: pelvis x=5] [MOVE: World_Prop_jnt_073 x=5] [GESTURE: backflip] [MOVE: head sideways=3]');
  assert.equal(r.actions.length, 0);
  assert.ok(r.warnings.length >= 4);
});
test('non-finite values are not applied', () => {
  assert.deepEqual(clampOffset(rig, 'Head_jnt_06', [NaN, Infinity, 0]), [0, 0, 0]);
});
test('action count is capped', () => {
  const r = parseControl('[BLINK]'.repeat(20));
  assert.equal(r.actions.length, 6);
});
test('every named gesture stays inside limits', () => {
  for (const [name, g] of Object.entries(rig.gestures)) for (const f of g.frames) for (const [n, xyz] of Object.entries(f.nodes)) {
    assert.ok(rig.limits[n], `${name}: ${n} has no limits`);
    xyz.forEach((v, i) => assert.ok(v >= rig.limits[n][i][0] && v <= rig.limits[n][i][1], `${name} ${n}[${i}]=${v}`));
  }
});
test('controls prompt lists every gesture', () => {
  for (const g of Object.keys(rig.gestures)) assert.match(describeControls(rig), new RegExp(g));
});

test('persona: strips frontmatter, trims on lines, keeps memory tail', () => {
  assert.equal(fitBlock('---\ndescription: x\n---\nHello\n\n\n\nWorld', 100), 'Hello\n\nWorld');
  assert.equal(fitBlock('', 10), null);
  const long = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n');
  const m = fitBlock(long, 300, true);
  assert.ok(m.includes('line 0') && m.includes('line 199') && m.includes('\n...\n') && m.length <= 320);
  assert.ok(!fitBlock(long, 300).includes('line 199'));
});
test('persona: prompt includes memory rule and controls; falls back without persona', () => {
  const p = buildSystemPrompt({ persona: 'I am Roxanne.', memory: 'Likes tests.', controlHelp: 'CTRL' });
  assert.match(p, /I am Roxanne\./); assert.match(p, /Likes tests\./); assert.match(p, /\[REMEMBER:/); assert.match(p, /CTRL/);
  assert.ok(buildSystemPrompt({ persona: null, memory: 'x' }).startsWith(FALLBACK_PERSONA));
});

test('memory: tags extracted, deduped, capped at 3, stripped from reply', () => {
  const reply = 'Sure.\n[REMEMBER: likes  FNAF] [REMEMBER: likes FNAF] [REMEMBER: a1b] [REMEMBER: c22] [REMEMBER: d33]';
  assert.deepEqual(extractNotes(reply), ['likes FNAF', 'a1b', 'c22']);
  assert.equal(stripRemember(reply), 'Sure.');
});
test('memory: merge appends only new notes', () => {
  const a = mergeNotes('- old', ['new one', 'old']);
  assert.equal(a.text, '- old\n- new one\n'); assert.deepEqual(a.added, ['new one']);
  assert.equal(mergeNotes('- old\n', ['old']).added.length, 0);
});

test('player: owns joints, queues conflicts, returns to rest', () => {
  const p = new AnimationPlayer(rig);
  const nod = parseControl('[GESTURE: nod]').actions[0];
  assert.ok(p.request(nod)); assert.ok(p.request(nod));
  let last, released = [], steps = 0;
  p.tick(0.016); assert.ok(p.owns('Head_jnt_06')); assert.equal(p.queue.length, 1);
  while (p.running() && steps++ < 2000) { const t = p.tick(0.016); last = t; released.push(...t.released); }
  assert.ok(steps < 2000, 'finishes');
  assert.ok(released.includes('Head_jnt_06'));
  assert.deepEqual(last.pose.Head_jnt_06.map(Math.round), [0, 10, 0]);
});
