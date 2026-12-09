import test from 'node:test';
import assert from 'node:assert/strict';
import { limitsForContext, buildSystemPrompt } from '../shared/persona.js';
import { completeOpenAI, isOllama } from '../server/llm.js';

test('small or unknown windows keep the old 5500 limits', () => {
  assert.deepEqual(limitsForContext(undefined), { persona: 5500, memory: 5500 });
  assert.deepEqual(limitsForContext(4096), { persona: 5500, memory: 5500 });
});
test('a 32768-token window fits a 35 KB memory in full', () => {
  const lim = limitsForContext(32768);
  assert.ok(lim.memory >= 35700, String(lim.memory));
  const memory = ('- note line\n').repeat(3000);
  const p = buildSystemPrompt({ persona: 'I am Roxanne.', memory, numCtx: 32768 });
  assert.ok(p.includes(memory.trim()));
});
test('Ollama is detected by port and uses native /api/chat with num_ctx', async () => {
  assert.ok(isOllama({ baseUrl: 'http://127.0.0.1:11434/v1' }));
  assert.ok(!isOllama({ baseUrl: 'http://127.0.0.1:12434/v1' }));
  let seen;
  const fetchImpl = async (url, init) => { seen = { url, body: JSON.parse(init.body) }; return new Response(JSON.stringify({ message: { content: 'hi', tool_calls: [{ function: { name: 'x', arguments: { a: 1 } } }] } })); };
  const msg = await completeOpenAI({ settings: { openai: { baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen3:9b', maxTokens: '400', numCtx: '32768', ollama: 'auto' } }, messages: [{ role: 'user', content: 'yo' }], fetchImpl });
  assert.equal(seen.url, 'http://127.0.0.1:11434/api/chat');
  assert.equal(seen.body.options.num_ctx, 32768);
  assert.equal(seen.body.think, false);
  assert.equal(msg.tool_calls[0].function.arguments, '{"a":1}');
});
