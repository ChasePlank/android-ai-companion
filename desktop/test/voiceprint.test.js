import test from 'node:test';
import assert from 'node:assert/strict';
import { enroll, distance, isUser, validPrint, RATE } from '../shared/voiceprint.js';

// A toy speaker: a pulse train at f0 through a few resonators (formants scaled per speaker), vowels chosen at random.
const VOWELS = [[700, 1200, 2600], [300, 2300, 3000], [350, 800, 2500], [500, 1700, 2500], [600, 1000, 2400]];
function speak({ f0, scale, seconds, seed }) {
  let st = seed; const rnd = () => { st = (st * 1664525 + 1013904223) >>> 0; return st / 2 ** 32; };
  const n = Math.floor(seconds * RATE), out = new Float32Array(n); let phase = 0; let vi = 0, left = 0, f = VOWELS[0]; const state = [[0, 0], [0, 0], [0, 0]];
  for (let i = 0; i < n; i++) {
    if (left-- <= 0) { vi = Math.floor(rnd() * VOWELS.length); f = VOWELS[vi]; left = RATE * (0.12 + rnd() * 0.15); }
    const fi = f0 * (1 + 0.04 * Math.sin(i / 2000)); phase += fi / RATE; let x = 0; if (phase >= 1) { phase -= 1; x = 1; }
    let y = x * 0.3 + (rnd() - 0.5) * 0.002; let sum = 0;
    f.forEach((fr, k) => { const w = (2 * Math.PI * fr * scale) / RATE, r = 0.97 - k * 0.01, a1 = -2 * r * Math.cos(w), a2 = r * r; const o = y - a1 * state[k][0] - a2 * state[k][1]; state[k][1] = state[k][0]; state[k][0] = o; sum += o; });
    out[i] = sum;
  }
  let m = 0; for (const v of out) m = Math.max(m, Math.abs(v)); return out.map((v) => v / (m || 1) * 0.5);
}
const segs = (o, k) => Array.from({ length: k }, (_, i) => speak({ ...o, seconds: 2.5, seed: o.seed + i * 7 }));

test('the enrolled voice is accepted on new speech; different voices are not', () => {
  const me = { f0: 118, scale: 1.0, seed: 3 }; const vp = enroll(segs(me, 8)); assert.ok(validPrint(vp));
  const mine = [11, 12, 13].map((s) => distance(vp, speak({ ...me, seconds: 3, seed: s * 100 })));
  const higher = distance(vp, speak({ f0: 215, scale: 1.18, seconds: 3, seed: 900 }));
  const deeper = distance(vp, speak({ f0: 92, scale: 0.88, seconds: 3, seed: 901 }));
  const mid = distance(vp, speak({ f0: 150, scale: 1.08, seconds: 3, seed: 902 }));
  for (const d of mine) assert.ok(d < 1, `own voice ${d}`);
  for (const d of [higher, deeper, mid]) assert.ok(d > 1, `other voice ${d}`);
  assert.equal(isUser(vp, speak({ ...me, seconds: 3, seed: 5 })), true);
});
test('too little speech gives no voiceprint', () => { assert.equal(enroll(segs({ f0: 120, scale: 1, seed: 1 }, 2)), null); assert.equal(validPrint({}), false); });
