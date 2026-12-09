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

test('locked store hides private settings and refuses private writes', () => {
  const dir = mk(); const open = new Store({ dataDir: dir, assetsDir: dir });
  open.saveSettings({ provider: 'letta', letta: { apiKey: 'k', agentId: 'a' }, tools: { enabled: true, roots: ['/x'], githubToken: 'ghp_x' }, memoryToken: 'mt' });
  fs.writeFileSync(path.join(dir, 'letta', 'persona.md'), 'secret persona');
  const s = new Store({ dataDir: dir, assetsDir: dir, lockToOwner: true });
  const v = s.settings();
  assert.equal(v.provider, 'openai'); assert.equal(v.tools.enabled, false); assert.deepEqual(v.tools.roots, []);
  assert.equal(v.tools.githubToken, ''); assert.equal(v.letta.apiKey, ''); assert.equal(v.memoryToken, '');
  assert.equal(s.persona(), null);
  s.saveSettings({ provider: 'letta', tools: { enabled: true }, speech: { enabled: true } });
  const raw = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
  assert.equal(raw.letta.apiKey, 'k'); assert.equal(raw.tools.roots[0], '/x'); assert.equal(raw.provider, 'letta'); // untouched by the locked save
});
test('owner sign-in unlocks, persists, and a different account stays locked', async () => {
  const dir = mk(); const store = new Store({ dataDir: dir, assetsDir: dir, lockToOwner: true, fetchImpl: async () => new Response('', { status: 404 }) });
  const env = { COMPANION_GH_CLIENT_ID: 'cid' };
  const a = createAuth({ store, fetchImpl: gh('ChasePlank'), env });
  assert.equal(a.status().owner, false);
  const s = await a.start(); assert.equal(s.userCode, 'ABCD-1234');
  assert.equal((await a.poll()).state, 'pending');
  assert.equal((await a.poll()).state, 'ok'); assert.equal(store.locked, false); assert.equal(store.settings().tools.githubToken, 'gho_tok');
  assert.ok(fs.existsSync(path.join(dir, 'auth.json')));
  // restart: a fresh store restores the sign-in; revoked token locks again
  const s2 = new Store({ dataDir: dir, assetsDir: dir, lockToOwner: true }); await createAuth({ store: s2, fetchImpl: gh('ChasePlank'), env }).restore(); assert.equal(s2.locked, false);
  const s3 = new Store({ dataDir: dir, assetsDir: dir, lockToOwner: true }); await createAuth({ store: s3, fetchImpl: async () => new Response('{}', { status: 401 }), env }).restore(); assert.equal(s3.locked, true);
  assert.ok(!fs.existsSync(path.join(dir, 'auth.json')));
  // someone else
  const d2 = mk(); const st = new Store({ dataDir: d2, assetsDir: d2, lockToOwner: true });
  const b = createAuth({ store: st, fetchImpl: gh('stranger', { pendingFirst: false }), env }); await b.start();
  const r = await b.poll(); assert.equal(r.state, 'not-owner'); assert.equal(st.locked, true); assert.ok(!fs.existsSync(path.join(d2, 'auth.json')));
  a.logout(); assert.equal(store.locked, true);
});
test('sign-in without a client id fails clearly', async () => {
  const d = mk(); const a = createAuth({ store: new Store({ dataDir: d, assetsDir: d, lockToOwner: true }), env: {} });
  await assert.rejects(a.start(), /not set up/);
});
