import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { startServer } from '../server/server.js';
import { Store } from '../server/store.js';
import { chatLetta, lettaText } from '../server/llm.js';

const mk = (llm, fetchImpl) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rx-'));
  const assets = path.join(root, 'assets'); fs.mkdirSync(assets);
  fs.writeFileSync(path.join(assets, 'persona.md'), '---\ndescription: d\n---\nI am Roxanne.');
  fs.writeFileSync(path.join(assets, 'memory.md'), 'Chase likes FNAF.\n');
  const dist = path.join(root, 'dist'); fs.mkdirSync(dist); fs.writeFileSync(path.join(dist, 'index.html'), 'ok');
  const store = new Store({ dataDir: path.join(root, 'data'), assetsDir: assets, fetchImpl, env: {} }); store.saveSettings({ web: { enabled: false }, art: { enabled: false } });
  return startServer({ store, distDir: dist, modelsDir: root, llm }).then((s) => ({ ...s, store, root }));
};
const post = (port, p, body, headers = { 'X-Companion': '1' }) => fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('turn: persona+memory in prompt, tags parsed, memory saved', async () => {
  let seen;
  const { server, port, store } = await mk({ chatOpenAI: async (a) => { seen = a; return 'Hey. [GESTURE: nod] [REMEMBER: Chase has a CR-10]'; } });
  const r = await (await post(port, '/api/chat', { message: 'hi' })).json();
  assert.equal(r.text, 'Hey.'); assert.equal(r.actions[0].id, 'gesture:nod'); assert.equal(r.memorySaved, 1);
  assert.match(seen.system, /I am Roxanne\./); assert.match(seen.system, /Chase likes FNAF/); assert.match(seen.system, /GESTURE/);
  assert.match(store.memory(), /- Chase has a CR-10/);
  await (await post(port, '/api/chat', { message: 'again' })).text();
  assert.equal(seen.history.length, 2);
  server.closeAllConnections(); server.close();
});
test('api rejects requests without header and bad hosts', async () => {
  const { server, port } = await mk({ chatOpenAI: async () => 'x' });
  const nr = await post(port, '/api/chat', { message: 'hi' }, {}); await nr.text(); assert.equal(nr.status, 403);
  const bad = await new Promise((ok) => { import('node:http').then(({ default: http }) => http.get({ host: '127.0.0.1', port, path: '/', headers: { Host: 'evil.example' } }, (res) => ok(res.statusCode))); });
  assert.equal(bad, 403);
  server.closeAllConnections(); server.close();
});
test('static serving blocks traversal and non-glb models', async () => {
  const { server, port } = await mk({});
  for (const [u, code] of [['/', 200], ['/models/secret.md', 404], ['/%2e%2e/%2e%2e/etc/passwd', 404]]) { const r = await fetch(`http://127.0.0.1:${port}${u}`); await r.text(); assert.equal(r.status, code, u); }
  server.closeAllConnections(); server.close();
});
test('settings mask secrets and do not overwrite them with the mask', async () => {
  const { server, port, store } = await mk({});
  await (await post(port, '/api/settings', { openai: { apiKey: 'sk-real' } })).text();
  const got = await (await fetch(`http://127.0.0.1:${port}/api/settings`)).json();
  assert.equal(got.openai.apiKey, '••••');
  await (await post(port, '/api/settings', { openai: { apiKey: '••••', model: 'm' } })).text();
  assert.equal(store.settings().openai.apiKey, 'sk-real'); assert.equal(store.settings().openai.model, 'm');
  server.closeAllConnections(); server.close();
});
test('letta provider: sends only the user message, reads assistant_message', async () => {
  let req;
  const fetchImpl = async (url, init) => { req = { url, body: JSON.parse(init.body) }; return new Response(JSON.stringify({ messages: [{ message_type: 'reasoning_message', reasoning: 'x' }, { message_type: 'assistant_message', content: [{ type: 'text', text: 'Hello [BLINK]' }] }] })); };
  const out = await chatLetta({ settings: { letta: { baseUrl: 'https://l.example/', agentId: 'agent-1', apiKey: 'k' } }, user: 'hi', preamble: 'NOTE', fetchImpl });
  assert.equal(out, 'Hello [BLINK]');
  assert.equal(req.url, 'https://l.example/v1/agents/agent-1/messages');
  assert.equal(req.body.messages[0].content, 'NOTE\n\nhi');
  assert.equal(lettaText('s'), 's');
});
test('memory sync: pushes to GitHub with sha, restores when local file is missing', async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => { calls.push({ url, method: init.method ?? 'GET', body: init.body }); return init.method === 'PUT' ? new Response('{}', { status: 200 }) : new Response(JSON.stringify({ sha: 's1', content: Buffer.from('remote text').toString('base64') })); };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rx-')); fs.mkdirSync(path.join(root, 'a'));
  const store = new Store({ dataDir: path.join(root, 'd'), assetsDir: path.join(root, 'a'), fetchImpl, env: { ROXANNE_MEMORY_TOKEN: 't' } });
  await store.startup();
  assert.equal(store.memory(), 'remote text');
  await store.addNotes(['fact one']);
  const put = calls.find((c) => c.method === 'PUT'); assert.equal(JSON.parse(put.body).sha, 's1');
  assert.equal(fs.existsSync(path.join(root, 'd/letta/memory.dirty')), false);
});
