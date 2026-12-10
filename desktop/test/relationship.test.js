import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreMessage, emptyState, levelName, isLover } from '../shared/relationship.js';

const run = (msgs, start = emptyState()) => { let s = start, t = 0; const out = []; for (const [m, dt = 1000] of msgs) { t += dt; const r = scoreMessage(s, m, t, 'Roxanne'); s = r.state; out.push(r); } return { s, out }; };
test('neutral messages are +1 every time', () => { const { s } = run([['hello'], ['hello'], ['hello']]); assert.equal(s.score, 103); });
test('repeated compliments of one type fall 5,3,1,-1 and variants share the type; resets after 10 minutes', () => {
  const { out } = run([['you are beautiful'], ['so pretty'], ['gorgeous'], ['stunning'], ['you are smart'], ['beautiful', 11 * 60000]]);
  assert.deepEqual(out.map((r) => r.delta), [5, 3, 1, -1, 5, 5]);
});
test('insults build -10, -12, -14', () => { const { out } = run([['you are stupid'], ['you idiot'], ['so ugly']]); assert.deepEqual(out.map((r) => r.delta), [-10, -12, -14]); });
test('negated words are not insults or compliments', () => { assert.equal(run([['you are not stupid']]).out[0].kind, 'neutral'); assert.equal(run([["you aren't pretty"]]).out[0].kind, 'neutral'); });
test('a clarification (not a denial) reverses the insult, then the message is scored', () => {
  const ok = run([['you are stupid'], ['i meant it as a joke']]); assert.equal(ok.s.score, 101); assert.equal(ok.s.insult.n, 0);
  const denied = run([['you are stupid'], ["i never said that, i meant a joke"]]); assert.equal(denied.s.score, 91); // a denial does not reverse it
  const late = run([['you are stupid'], ['hello'], ['i meant it as a joke']]); assert.equal(late.s.score, 90 + 1 + 1);
});
test('at Hate negatives double and positives halve until back at the start level', () => {
  let s = { ...emptyState(), score: 55 }; let r = scoreMessage(s, 'you are stupid', 1, 'X'); assert.equal(r.state.score, 45); assert.equal(r.state.recovering, true);
  r = scoreMessage(r.state, 'hello', 2, 'X'); assert.equal(r.state.score, 45.5);
  r = scoreMessage(r.state, 'you are stupid', 3, 'X'); assert.equal(r.state.score, 45.5 - 24);
  const rec = { ...emptyState(), score: 99, recovering: true }; const up = scoreMessage(rec, 'beautiful', 1, 'X'); assert.equal(up.state.score, 101.5); assert.equal(up.state.recovering, false);
});
test('levels, return message and cap', () => {
  assert.equal(levelName(0), 'Hate'); assert.equal(levelName(400), 'Trusted Companion'); assert.equal(levelName(1099), 'Lover'); assert.ok(isLover(1099) && !isLover(999));
  const up = scoreMessage({ ...emptyState(), score: 199 }, 'hi', 1, 'X'); assert.match(up.messages[0], /Teammate/);
  const down = scoreMessage(up.state, 'you are stupid', 2, 'X'); assert.match(down.messages[0], /Warning/);
  const back = scoreMessage({ ...down.state, score: 199 }, 'hi', 3, 'X'); assert.match(back.messages[0], /back at Teammate/);
  assert.equal(scoreMessage({ ...emptyState(), score: 1099 }, 'hi', 1, 'X').state.score, 1099);
});
