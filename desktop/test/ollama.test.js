import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listModels, scanDisk } from '../server/ollama.js';

const json = (o) => new Response(JSON.stringify(o));
test('lists models from Ollama /api/tags and drops embedding models', async () => {
  let seen; const fetchImpl = async (u) => { seen = String(u); return json({ models: [{ name: 'qwen3:9b', size: 6e9 }, { name: 'nomic-embed-text:latest', size: 3e8 }] }); };
  const r = await listModels({ baseUrl: 'http://127.0.0.1:11434/v1', fetchImpl });
  assert.equal(seen, 'http://127.0.0.1:11434/api/tags'); assert.equal(r.source, 'ollama'); assert.deepEqual(r.models.map((m) => m.name), ['qwen3:9b']);
});
test('falls back to the OpenAI-compatible list, then to the model folder on disk', async () => {
  const oa = async (u) => (String(u).endsWith('/api/tags') ? new Response('', { status: 404 }) : json({ data: [{ id: 'gemma3:12b' }] }));
  assert.equal((await listModels({ baseUrl: 'http://x:1234/v1', fetchImpl: oa })).models[0].name, 'gemma3:12b');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'oll-'));
  const m = path.join(home, '.ollama/models/manifests/registry.ollama.ai'); fs.mkdirSync(path.join(m, 'library/qwen3'), { recursive: true }); fs.mkdirSync(path.join(m, 'someone/cool'), { recursive: true });
  fs.writeFileSync(path.join(m, 'library/qwen3/9b'), '{}'); fs.writeFileSync(path.join(m, 'someone/cool/latest'), '{}');
  assert.deepEqual(scanDisk({ env: {}, home }).map((x) => x.name).sort(), ['qwen3:9b', 'someone/cool:latest']);
  const down = async () => { throw new Error('refused'); };
  const r = await listModels({ baseUrl: 'http://127.0.0.1:11434/v1', fetchImpl: down, env: {}, home });
  assert.equal(r.source, 'disk'); assert.equal(r.serverUp, false); assert.equal(r.models.length, 2);
  assert.equal((await listModels({ baseUrl: 'http://x/v1', fetchImpl: down, env: {}, home: os.tmpdir() + '/none-' + Date.now() })).source, 'none');
});
