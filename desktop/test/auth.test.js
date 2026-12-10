import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../server/store.js';
import { createAuth } from '../server/auth.js';

const mk = () => fs.mkdtempSync(path.join(os.tmpdir(), 'auth-'));
function gh(login, { pendingFirst = true } = {}) {
  let polls = 0;
  return async (url, init) => {
    const u = String(url);
    if (u.endsWith('/login/device/code')) return new Response(JSON.stringify({ device_code: 'dc', user_code: 'ABCD-1234', verification_uri: 'https://github.com/login/device', interval: 5, expires_in: 900 }));
    if (u.endsWith('/login/oauth/access_token')) return new Response(JSON.stringify(pendingFirst && polls++ === 0 ? { error: 'authorization_pending' } : { access_token: 'gho_tok' }));
    if (u.endsWith('/user')) return init.headers.Authorization === 'Bearer gho_tok' ? new Response(JSON.stringify({ login })) : new Response('{}', { status: 401 });
    return new Response('{}', { status: 404 });
  };
}

test('guest (signed out) sees no private settings and cannot write them', () => {
  const dir = mk(); const open = new Store({ dataDir: dir, assetsDir: dir });
  open.saveSettings({ provider: 'letta', letta: { apiKey: 'k', agentId: 'a' }, tools: { enabled: true, roots: ['/x'], githubToken: 'ghp_x' }, memoryToken: 'mt' });
  fs.writeFileSync(path.join(dir, 'letta', 'persona.md'), 'secret persona');
  const s = new Store({ dataDir: dir, assetsDir: dir, lockToOwner: true });
  const v = s.settings();
  assert.equal(v.provider, 'openai'); assert.equal(v.tools.enabled, false); assert.deepEqual(v.tools.roots, []);
  assert.equal(v.tools.githubToken, ''); assert.equal(v.letta.apiKey, ''); assert.equal(v.memoryToken, '');
  assert.equal(s.persona(), null); assert.equal(s.hasPersona(), false);
  s.saveSettings({ provider: 'letta', tools: { enabled: true }, speech: { enabled: true } });
  const raw = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
  assert.equal(raw.letta.apiKey, 'k'); assert.equal(raw.tools.roots[0], '/x'); assert.equal(raw.provider, 'letta');
});
test('owner gets the original data; another account gets its own empty profile and its own token', async () => {
  const dir = mk(); const env = { COMPANION_GH_CLIENT_ID: 'cid' };
  new Store({ dataDir: dir, assetsDir: dir }).saveSettings({ letta: { apiKey: 'owner-key', agentId: 'agent-1' }, memoryToken: 'mt' });
  fs.writeFileSync(path.join(dir, 'letta', 'persona.md'), 'Roxanne persona');
  const store = new Store({ dataDir: dir, assetsDir: dir, lockToOwner: true, fetchImpl: async () => new Response('', { status: 404 }) });
  const a = createAuth({ store, fetchImpl: gh('ChasePlank'), env });
  await a.start(); await a.poll(); assert.equal((await a.poll()).owner, true);
  assert.equal(store.persona(), 'Roxanne persona'); assert.equal(store.settings().letta.agentId, 'agent-1'); assert.equal(store.settings().tools.githubToken, 'gho_tok');
  a.logout(); assert.equal(store.persona(), null);
  const b = createAuth({ store, fetchImpl: gh('Stranger'), env });
  await b.start(); await b.poll(); const r = await b.poll(); assert.equal(r.state, 'ok'); assert.equal(r.owner, false);
  assert.equal(store.persona(), null); assert.equal(store.settings().letta.agentId, ''); assert.equal(store.settings().tools.githubToken, 'gho_tok');
  assert.equal(store.syncToken(), 'gho_tok'); assert.equal(store.settings().memoryToken, '');
  assert.ok(store.dir.includes(path.join('users', 'stranger')));
  store.saveSettings({ letta: { agentId: 'theirs' }, tools: { enabled: true, roots: ['/mine'] } });
  assert.equal(store.settings().letta.agentId, 'theirs');
  b.logout(); // owner data untouched
  const raw = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')); assert.equal(raw.letta.agentId, 'agent-1');
});
test('sign-in persists across restarts; a revoked token locks again', async () => {
  const dir = mk(); const env = { COMPANION_GH_CLIENT_ID: 'cid' };
  const store = new Store({ dataDir: dir, assetsDir: dir, lockToOwner: true });
  const a = createAuth({ store, fetchImpl: gh('ChasePlank'), env }); await a.start(); await a.poll(); await a.poll();
  assert.ok(fs.existsSync(path.join(dir, 'auth.json')));
  const s2 = new Store({ dataDir: dir, assetsDir: dir, lockToOwner: true }); await createAuth({ store: s2, fetchImpl: gh('ChasePlank'), env }).restore(); assert.equal(s2.notOwner, false);
  const offline = new Store({ dataDir: dir, assetsDir: dir, lockToOwner: true }); await createAuth({ store: offline, fetchImpl: async () => { throw new Error('offline'); }, env }).restore(); assert.equal(offline.notOwner, false);
  const s3 = new Store({ dataDir: dir, assetsDir: dir, lockToOwner: true }); await createAuth({ store: s3, fetchImpl: async () => new Response('{}', { status: 401 }), env }).restore(); assert.equal(s3.guest, true);
  assert.ok(!fs.existsSync(path.join(dir, 'auth.json')));
});
test('the build ships a public client id so sign-in is available', () => {
  const d = mk(); const a = createAuth({ store: new Store({ dataDir: d, assetsDir: d, lockToOwner: true }), env: {} });
  assert.equal(a.status().configured, true);
});
