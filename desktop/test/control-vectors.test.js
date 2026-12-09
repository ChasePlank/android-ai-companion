import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseControl } from '../shared/control.js';
import { ROXANNE_RIG } from '../shared/rig.js';
import { generate } from '../scripts/make-rig-kotlin.mjs';

const vectors = JSON.parse(readFileSync(new URL('./control-vectors.json', import.meta.url), 'utf8'));

test('control vectors still describe what parseControl does', () => {
  for (const v of vectors.parse) {
    const p = parseControl(v.reply, ROXANNE_RIG);
    assert.equal(p.text, v.text, v.reply); assert.deepEqual(p.warnings, v.warnings, v.reply); assert.equal(p.actions.length, v.actions.length, v.reply);
  }
});
test('Android rig data is regenerated from rig.js (run node scripts/make-rig-kotlin.mjs if this fails)', () => {
  const file = readFileSync(new URL('../../app/src/main/java/com/chase/companion/RoxanneRigData.kt', import.meta.url), 'utf8');
  assert.equal(file, generate());
});
