import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { Store } from '../server/store.js';
import { createVoiceShare, tokenOk } from '../server/voice-share.js';

test('the phone voice link needs the token, speaks, and is off until enabled', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-')); const store = new Store({ dataDir: dir, assetsDir: dir, env: {} });
  const spoken = []; const voice = { speak: async (t, m) => { spoken.push([t, m]); return Buffer.from('RIFFwav'); } };
  const share = createVoiceShare({ store, voice, host: '127.0.0.1' }); share.reconcile(); assert.equal(share.info().enabled, false);
  store.saveSettings({ voice: { enabled: true, share: true, sharePort: 5391 } }); share.reconcile(); const { token } = share.info(); assert.equal(token.length, 48);
  await new Promise((r) => setTimeout(r, 100)); const base = 'http://127.0.0.1:5391';
  assert.equal((await fetch(`${base}/speak`, { method: 'POST', body: '{"text":"hi"}' })).status, 401);
  assert.equal((await fetch(`${base}/speak`, { method: 'POST', headers: { Authorization: 'Bearer wrong' }, body: '{"text":"hi"}' })).status, 401);
  const ok = await fetch(`${base}/speak`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ text: 'hello there', mood: 'calm' }) });
  assert.equal(ok.status, 200); assert.equal(ok.headers.get('content-type'), 'audio/wav'); assert.equal(Buffer.from(await ok.arrayBuffer()).toString(), 'RIFFwav'); assert.deepEqual(spoken[0], ['hello there', 'calm']);
  assert.equal((await fetch(`${base}/anything`, { headers: { Authorization: `Bearer ${token}` } })).status, 404); // nothing else is exposed
  assert.equal((await fetch(`${base}/speak`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: 'x'.repeat(30000) }).catch(() => ({ status: 413 }))).status, 413);
  store.saveSettings({ voice: { share: false } }); share.reconcile(); await new Promise((r) => setTimeout(r, 100)); await assert.rejects(fetch(`${base}/health`));
  assert.equal(tokenOk('abc', 'abc'), false); assert.equal(tokenOk(token, token), true); share.close();
});
