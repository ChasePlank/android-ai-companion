import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../server/store.js';
import { LettaClient } from '../server/letta-export.js';
import { plan, apply, recordBaseline, pullAll } from '../server/agent-cloud.js';

function setup(local, remote) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-')); const store = new Store({ dataDir: dir, assetsDir: dir });
  const a = path.join(store.agentsDir(), 'roxy'); fs.mkdirSync(path.join(a, 'blocks'), { recursive: true });
  fs.writeFileSync(path.join(a, 'agent.json'), JSON.stringify({ id: 'agent-1', name: 'Roxy' }));
  for (const [k, v] of Object.entries(local.base)) fs.writeFileSync(path.join(a, 'blocks', `${k}.md`), v);
  recordBaseline(a);
  for (const [k, v] of Object.entries(local.now)) fs.writeFileSync(path.join(a, 'blocks', `${k}.md`), v);
  const patches = []; const blocks = Object.entries(remote).map(([label, value]) => ({ id: `b-${label}`, label, value }));
  const fetchImpl = async (url, init = {}) => {
    if (init.method === 'PATCH') { patches.push({ url: String(url), body: JSON.parse(init.body) }); return new Response('{}'); }
    return new Response(JSON.stringify(blocks));
  };
  return { store, a, patches, client: new LettaClient({ baseUrl: 'http://x', apiKey: 'k', fetchImpl }) };
}
const read = (a, l) => fs.readFileSync(path.join(a, 'blocks', `${l}.md`), 'utf8');

test('one-sided changes move automatically in the right direction', async () => {
  const { store, a, patches, client } = setup({ base: { human: 'h0', persona: 'p0' }, now: { human: 'h-local', persona: 'p0' } }, { human: 'h0', persona: 'p-cloud' });
  const p = await plan({ store, slug: 'roxy', client }); assert.deepEqual(p.push, ['human']); assert.deepEqual(p.pull, ['persona']); assert.equal(p.conflicts.length, 0);
  await apply({ plan: p, client });
  assert.equal(patches.length, 1); assert.match(patches[0].url, /core-memory\/blocks\/human$/); assert.equal(patches[0].body.value, 'h-local');
  assert.equal(read(a, 'persona'), 'p-cloud');
  assert.equal((await plan({ store, slug: 'roxy', client: setup({ base: {}, now: {} }, {}).client })).conflicts.length, 0);
});
test('a block changed on both sides needs a choice, and the choice is honoured', async () => {
  const { store, a, patches, client } = setup({ base: { human: 'h0' }, now: { human: 'h-local' } }, { human: 'h-cloud' });
  const p = await plan({ store, slug: 'roxy', client });
  assert.equal(p.conflicts.length, 1); assert.deepEqual(p.conflicts[0], { label: 'human', local: 'h-local', cloud: 'h-cloud' });
  await assert.rejects(apply({ plan: p, client }), /Choose local or cloud/);
  assert.equal(patches.length, 0); assert.equal(read(a, 'human'), 'h-local');
  await apply({ plan: p, client, choices: { human: 'cloud' } }); assert.equal(read(a, 'human'), 'h-cloud'); assert.equal(patches.length, 0);
  const second = setup({ base: { human: 'h0' }, now: { human: 'h-local' } }, { human: 'h-cloud' });
  await apply({ plan: await plan({ store: second.store, slug: 'roxy', client: second.client }), client: second.client, choices: { human: 'local' } });
  assert.equal(second.patches[0].body.value, 'h-local');
});
test('after a sync the baseline matches, so the next plan is empty; cloud pullAll refreshes local', async () => {
  const s = setup({ base: { human: 'h0' }, now: { human: 'h0' } }, { human: 'h1' });
  await pullAll({ store: s.store, slug: 'roxy', client: s.client }); assert.equal(read(s.a, 'human'), 'h1');
  const p = await plan({ store: s.store, slug: 'roxy', client: s.client }); assert.equal(p.push.length + p.pull.length + p.conflicts.length, 0);
});
