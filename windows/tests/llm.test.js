import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { listModels, streamChat } from '../src/core/llm.js';

function serve(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` }));
  });
}
const collect = async (gen) => { let s = ''; for await (const p of gen) s += p; return s; };
const body = (req) => new Promise((r) => { let d = ''; req.on('data', (c) => { d += c; }); req.on('end', () => r(d ? JSON.parse(d) : {})); });

test('lists every Ollama model', async () => {
  const { server, url } = await serve((req, res) => { res.end(JSON.stringify({ models: [{ name: 'qwen3:32b' }, { name: 'qwen2.5:7b' }] })); });
  assert.deepEqual(await listModels({ serverType: 'ollama', baseUrl: url }), ['qwen2.5:7b', 'qwen3:32b']);
  server.close();
});

test('lists models from an OpenAI-compatible server, with or without /v1', async () => {
  const { server, url } = await serve((req, res) => { assert.equal(req.url, '/v1/models'); res.end(JSON.stringify({ data: [{ id: 'b' }, { id: 'a' }] })); });
  assert.deepEqual(await listModels({ serverType: 'openai', baseUrl: url }), ['a', 'b']);
  assert.deepEqual(await listModels({ serverType: 'openai', baseUrl: `${url}/v1/` }), ['a', 'b']);
  server.close();
});

test('streams Ollama chat and sends the context size', async () => {
  let seen;
  const { server, url } = await serve(async (req, res) => {
    seen = await body(req);
    res.write(`${JSON.stringify({ message: { content: 'Hel' } })}\n`);
    res.write(`${JSON.stringify({ message: { content: 'lo' } })}\n${JSON.stringify({ message: { content: '!' }, done: true })}\n`);
    res.end();
  });
  const text = await collect(streamChat({ serverType: 'ollama', baseUrl: url, model: 'm', messages: [{ role: 'user', content: 'hi' }], contextTokens: 32768, maxTokens: 512, temperature: 0.7 }));
  assert.equal(text, 'Hello!');
  assert.equal(seen.options.num_ctx, 32768);
  assert.equal(seen.options.num_predict, 512);
  assert.equal(seen.think, false);
  server.close();
});

test('retries without "think" when the model rejects it', async () => {
  const bodies = [];
  const { server, url } = await serve(async (req, res) => {
    const b = await body(req); bodies.push(b);
    if ('think' in b) { res.statusCode = 400; res.end(JSON.stringify({ error: '"m" does not support thinking' })); return; }
    res.end(`${JSON.stringify({ message: { content: 'ok' }, done: true })}\n`);
  });
  const text = await collect(streamChat({ serverType: 'ollama', baseUrl: url, model: 'm', messages: [], contextTokens: 8192, maxTokens: 64, temperature: 0.5 }));
  assert.equal(text, 'ok');
  assert.equal(bodies.length, 2);
  assert.ok(!('think' in bodies[1]));
  server.close();
});

test('streams OpenAI-style server-sent events', async () => {
  const { server, url } = await serve((req, res) => {
    assert.equal(req.url, '/v1/chat/completions');
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'A' } }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'B' } }] })}\n\ndata: [DONE]\n\n`);
    res.end();
  });
  assert.equal(await collect(streamChat({ serverType: 'openai', baseUrl: url, model: 'm', messages: [], contextTokens: 8192, maxTokens: 64, temperature: 0.5 })), 'AB');
  server.close();
});

test('surfaces server errors and requires a model', async () => {
  const { server, url } = await serve((req, res) => { res.statusCode = 500; res.end('boom'); });
  await assert.rejects(() => collect(streamChat({ serverType: 'ollama', baseUrl: url, model: 'm', messages: [], contextTokens: 1, maxTokens: 1, temperature: 0 })), /HTTP 500/);
  await assert.rejects(() => collect(streamChat({ serverType: 'ollama', baseUrl: url, model: '', messages: [], contextTokens: 1, maxTokens: 1, temperature: 0 })), /Choose a model/);
  server.close();
});

test('an error line inside the stream is thrown', async () => {
  const { server, url } = await serve((req, res) => { res.end(`${JSON.stringify({ error: 'model failed to load' })}\n`); });
  await assert.rejects(() => collect(streamChat({ serverType: 'ollama', baseUrl: url, model: 'm', messages: [], contextTokens: 1, maxTokens: 1, temperature: 0 })), /failed to load/);
  server.close();
});
