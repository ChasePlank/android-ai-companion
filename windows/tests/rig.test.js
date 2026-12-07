import test from 'node:test';
import assert from 'node:assert/strict';
import { RigAnimator, ACTION_DURATION } from '../src/core/rig.js';
import { ROXY_RIG as rig } from '../src/core/rigs.js';

// Deterministic pseudo-random source.
const seeded = (seed = 1) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const N = rig.nodes;

function simulate(anim, seconds, jaw = () => 0, each = () => {}) {
  const dt = 1 / 60; let last;
  for (let i = 0; i < seconds * 60; i++) { last = anim.update(dt, jaw(i * dt)); each(last, i * dt); }
  return last;
}

test('idle motion stays inside the calibrated ranges and blinks happen', () => {
  const anim = new RigAnimator(rig, seeded(7));
  let maxUpper = 0; let maxHead = 0;
  simulate(anim, 60, () => 0, (p) => {
    maxUpper = Math.max(maxUpper, p[N.upperL][0]);
    for (const a of p[N.head]) maxHead = Math.max(maxHead, Math.abs(a));
    assert.ok(p[N.upperL][0] >= 0 && p[N.upperL][0] <= 50);
    assert.ok(p[N.lowerL][0] >= -50 && p[N.lowerL][0] <= 0);
    assert.ok(Math.abs(p[N.eyeL][1]) <= 30 && Math.abs(p[N.eyeL][0]) <= 20);
  });
  assert.ok(maxUpper > 45, 'a full blink should occur within a minute');
  assert.ok(maxHead <= 30);
});

test('jaw follows the speech gate', () => {
  const anim = new RigAnimator(rig, seeded(3));
  assert.equal(anim.update(1 / 60, 0)[N.jaw][1], 0);
  assert.equal(anim.update(1 / 60, 1)[N.jaw][1], 28);
  assert.equal(anim.update(1 / 60, 5)[N.jaw][1], 28);
});

test('unsupported actions are rejected', () => {
  const anim = new RigAnimator(rig);
  assert.equal(anim.perform('backflip'), false);
  assert.equal(anim.perform('nod'), true);
});

test('every listed action has a duration', () => {
  for (const a of rig.actions) assert.ok(ACTION_DURATION[a] > 0, a);
});

test('nod moves the head down and returns to rest', () => {
  const anim = new RigAnimator(rig, () => 0.99); // no blinks or gaze changes early on
  anim.update(0.01);
  anim.perform('nod');
  let maxY = 0;
  simulate(anim, 1.1, () => 0, (p) => { maxY = Math.max(maxY, p[N.head][1]); });
  assert.ok(maxY > 8 && maxY <= 10.01, `peak ${maxY}`);
  const end = simulate(anim, 0.5);
  assert.ok(Math.abs(end[N.head][1]) < 0.5);
});

test('shake swings the head left and right', () => {
  const anim = new RigAnimator(rig, () => 0.99);
  anim.perform('shake');
  let lo = 0; let hi = 0;
  simulate(anim, 1.3, () => 0, (p) => { lo = Math.min(lo, p[N.head][2]); hi = Math.max(hi, p[N.head][2]); });
  assert.ok(lo < -5 && hi > 5);
});

test('wink closes only one side', () => {
  const anim = new RigAnimator(rig, () => 0.99);
  anim.perform('wink_left');
  let left = 0; let right = 0;
  simulate(anim, 0.6, () => 0, (p) => { left = Math.max(left, p[N.upperL][0]); right = Math.max(right, p[N.upperR][0]); });
  assert.ok(left > 45);
  assert.ok(right < 1);
});

test('squint half-closes both lids', () => {
  const anim = new RigAnimator(rig, () => 0.99);
  anim.perform('squint');
  let peak = 0;
  simulate(anim, 2, () => 0, (p) => { peak = Math.max(peak, p[N.upperL][0]); assert.equal(p[N.upperL][0], p[N.upperR][0]); });
  assert.ok(peak > 15 && peak < 25, `peak ${peak}`);
});

test('look_left turns the eyes and the head together, then idle resumes', () => {
  const anim = new RigAnimator(rig, seeded(11));
  anim.perform('look_left');
  let eyeY = 0; let headZ = 0;
  simulate(anim, 2, () => 0, (p) => { eyeY = Math.max(eyeY, p[N.eyeL][1]); headZ = Math.max(headZ, p[N.head][2]); });
  assert.ok(eyeY > 20, `eye ${eyeY}`);
  assert.ok(headZ > 5, `head ${headZ}`);
});

test('a huge time gap resets instead of jumping', () => {
  const anim = new RigAnimator(rig, seeded(5));
  anim.perform('nod');
  const p = anim.update(10);
  assert.equal(p[N.head][1], 0);
});
