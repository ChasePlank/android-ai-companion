import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSystemPrompt, fitMessages, budgets, actionRule } from '../src/core/prompt.js';
import { ROXY_RIG } from '../src/core/rigs.js';

const roxy = { id: 'roxanne', name: 'Roxanne', sync: true };
const loona = { id: 'loona', name: 'Loona', sync: false };

test('non-synced characters start fresh with no persona or memory', () => {
  const p = buildSystemPrompt({ character: loona, persona: 'SECRET PERSONA', memory: 'SECRET MEMORY', contextTokens: 32768 });
  assert.ok(p.includes('You are Loona'));
  assert.ok(!p.includes('SECRET'));
  assert.ok(!p.includes('[ACT'));
});

test('roxanne gets persona, memory, memory rule and action rule', () => {
  const p = buildSystemPrompt({ character: roxy, persona: 'PERSONA', memory: '- fact one', contextTokens: 32768, actions: ROXY_RIG.actions });
  assert.ok(p.startsWith('PERSONA'));
  assert.ok(p.includes('- fact one'));
  assert.ok(p.includes('[REMEMBER:'));
  assert.ok(p.includes('[ACT: nod]'));
  assert.ok(p.includes('look_left'));
});

test('roxanne falls back when the persona has not synced yet', () => {
  const p = buildSystemPrompt({ character: roxy, persona: '', memory: '', contextTokens: 32768 });
  assert.ok(p.includes('Roxanne Wolf'));
});

test('budgets grow with context', () => {
  assert.ok(budgets(32768).memoryChars > budgets(4096).memoryChars);
});

test('no action rule without actions', () => {
  assert.equal(actionRule([]), '');
});

const turns = (n) => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `message ${i} `.repeat(30) }));

test('fitMessages drops the oldest turns first and keeps the newest user message', () => {
  const r = fitMessages({ system: 'sys', history: turns(60), userText: 'latest', contextTokens: 2000, maxReplyTokens: 300 });
  assert.equal(r.messages[0].role, 'system');
  assert.equal(r.messages.at(-1).content, 'latest');
  assert.ok(r.dropped > 0);
  const kept = r.messages.slice(1, -1);
  assert.ok(kept.at(-1).content.startsWith('message 59'));
});

test('fitMessages keeps everything when it fits', () => {
  const r = fitMessages({ system: 'sys', history: turns(4), userText: 'x', contextTokens: 32768, maxReplyTokens: 1024 });
  assert.equal(r.dropped, 0);
  assert.equal(r.messages.length, 6);
});

test('fitMessages explains an impossible budget', () => {
  assert.throws(() => fitMessages({ system: 'x'.repeat(30000), history: [], userText: 'hi', contextTokens: 4096, maxReplyTokens: 1024 }), /Raise the context size/);
});
