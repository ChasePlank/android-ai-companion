import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { Store } from '../server/store.js';
import { runSync } from '../server/agent-sync.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ras-'));

// Minimal fake of the GitHub endpoints GitHubRemote uses.
function fakeGitHub() {
  const files = new Map(); let n = 0;
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url); const m = init.method ?? 'GET'; const dec = decodeURIComponent(u.pathname);
    if (dec === '/repos/o/r') return new Response(JSON.stringify({ default_branch: 'main' }));
    if (dec.startsWith('/repos/o/r/git/trees/')) return new Response(JSON.stringify({ tree: [...files.keys()].map((p) => ({ type: 'blob', path: p })) }));
    const c = /^\/repos\/o\/r\/contents\/(.+)$/.exec(dec); if (!c) return new Response('{}', { status: 404 });
    const p = c[1];
    if (m === 'GET') { const f = files.get(p); return f ? new Response(JSON.stringify({ sha: f.sha, content: Buffer.from(f.text).toString('base64') })) : new Response('{}', { status: 404 }); }
    const b = JSON.parse(init.body); const f = files.get(p);
    if (f && b.sha !== f.sha) return new Response('{}', { status: 409 });
    if (!f && b.sha) return new Response('{}', { status: 422 });
    const sha = `s${++n}`; files.set(p, { sha, text: Buffer.from(b.content, 'base64').toString('utf8') });
    return new Response(JSON.stringify({ content: { sha } }), { status: 201 });
  };
  return { files, fetchImpl };
}
const mk = () => new Store({ dataDir: tmp(), assetsDir: tmp(), env: { ROXANNE_MEMORY_TOKEN: 'tok' } });

test('two Stores (phone + desktop stand-ins) sync memory and history', async () => {
  const gh = fakeGitHub(); const a = mk(), b = mk();
  for (const s of [a, b]) s.saveSettings({ sync: { enabled: true, repo: 'o/r', auto: true } });
  await a.addNotes(['likes tea']); a.appendHistory('user', 'hi'); a.appendHistory('assistant', 'hello');
  await runSync(a, { fetchImpl: gh.fetchImpl });
  assert.ok(gh.files.has('companion/roxanne/memory.md'));
  await runSync(b, { fetchImpl: gh.fetchImpl });
  assert.match(b.memory(), /likes tea/);
  assert.deepEqual(b.recentHistory().map((m) => m.content), ['hi', 'hello']);
  await a.addNotes(['a note']); await b.addNotes(['b note']);
  await runSync(a, { fetchImpl: gh.fetchImpl }); await runSync(b, { fetchImpl: gh.fetchImpl }); await runSync(a, { fetchImpl: gh.fetchImpl });
  assert.equal(a.memory(), b.memory());
  assert.match(a.memory(), /a note/); assert.match(a.memory(), /b note/);
});
test('hostile remote paths are never written to disk', async () => {
  const gh = fakeGitHub(); gh.files.set('companion/roxanne/../../evil.md', { sha: 'x', text: 'pwn' }); gh.files.set('companion/roxanne/history/..%2f..%2fx.jsonl', { sha: 'y', text: 'pwn' });
  const s = mk(); s.saveSettings({ sync: { enabled: true, repo: 'o/r' } });
  await runSync(s, { fetchImpl: gh.fetchImpl });
  assert.ok(!fs.existsSync(path.join(s.dir, '..', 'evil.md')));
});
test('errors are clear without token or repo', async () => {
  const s = new Store({ dataDir: tmp(), assetsDir: tmp(), env: {} });
  await assert.rejects(runSync(s), /token/);
});

test('calibration profiles are shared between devices, newest edit wins', async () => {
  const gh = fakeGitHub(); const a = mk(), b = mk();
  for (const s of [a, b]) s.saveSettings({ sync: { enabled: true, repo: 'o/r', auto: true } });
  a.saveCalibration('roxanne_wolf_security_breach.glb', { defaults: { Head_jnt_06: [0, 10, 0] }, limits: {}, orientation: [0, 0, 0] });
  await runSync(a, { fetchImpl: gh.fetchImpl }); await runSync(b, { fetchImpl: gh.fetchImpl });
  assert.deepEqual(b.calibration('roxanne_wolf_security_breach.glb').defaults.Head_jnt_06, [0, 10, 0]);
  await new Promise((r) => setTimeout(r, 5));
  b.saveCalibration('roxanne_wolf_security_breach.glb', { defaults: { Head_jnt_06: [0, 20, 0] }, limits: { Head_jnt_06: [null, [-5, 5], null] }, orientation: [0, 0, 0] });
  await runSync(b, { fetchImpl: gh.fetchImpl }); await runSync(a, { fetchImpl: gh.fetchImpl });
  assert.deepEqual(a.calibration('roxanne_wolf_security_breach.glb').defaults.Head_jnt_06, [0, 20, 0]);
  assert.ok(gh.files.has('companion/_shared/calibration/roxanne_wolf_security_breach.glb.json'));
});

test('every character\'s chat matches across devices, both directions, and Roxanne\'s still uses her own folder', async () => {
  const gh = fakeGitHub(); const a = mk(), b = mk();
  for (const s of [a, b]) s.saveSettings({ sync: { enabled: true, repo: 'o/r', auto: true } });
  a.useCharacter('Fexa'); a.appendHistory('user', 'hi fexa'); await new Promise((r) => setTimeout(r, 5)); a.appendHistory('assistant', 'hey'); await new Promise((r) => setTimeout(r, 5));
  a.useCharacter('Roxanne'); a.appendHistory('user', 'hi rox');
  await runSync(a, { fetchImpl: gh.fetchImpl });
  assert.ok([...gh.files.keys()].some((p) => /^companion\/chats\/fexa\/history\/\d{4}-\d{2}\.jsonl$/.test(p)));
  assert.ok(![...gh.files.keys()].some((p) => p.startsWith('companion/chats/roxanne')));
  await runSync(b, { fetchImpl: gh.fetchImpl });
  assert.deepEqual(b.recentHistory(12, false, 'Fexa').map((m) => m.content), ['hi fexa', 'hey']);
  assert.deepEqual(b.recentHistory(12, false, 'Roxanne').map((m) => m.content), ['hi rox']);
  b.useCharacter('Fexa'); await new Promise((r) => setTimeout(r, 5)); b.appendHistory('user', 'from pc');
  await runSync(b, { fetchImpl: gh.fetchImpl }); await runSync(a, { fetchImpl: gh.fetchImpl });
  assert.deepEqual(a.recentHistory(12, false, 'Fexa').map((m) => m.content), ['hi fexa', 'hey', 'from pc']);
});

test('clearing a chat on one device clears it on every device and old messages never come back', async () => {
  const gh = fakeGitHub(); const a = mk(), b = mk();
  for (const s of [a, b]) s.saveSettings({ sync: { enabled: true, repo: 'o/r', auto: true } });
  const wait = () => new Promise((r) => setTimeout(r, 5));
  for (const ch of ['Fexa', 'Roxanne']) { a.useCharacter(ch); a.appendHistory('user', `old ${ch}`); await wait(); }
  await runSync(a, { fetchImpl: gh.fetchImpl }); await runSync(b, { fetchImpl: gh.fetchImpl });
  assert.equal(b.recentHistory(5, false, 'Fexa').length, 1);
  b.clearHistory('Fexa'); b.clearHistory('Roxanne'); await wait();
  await runSync(b, { fetchImpl: gh.fetchImpl }); await runSync(a, { fetchImpl: gh.fetchImpl });
  for (const ch of ['Fexa', 'Roxanne']) { assert.deepEqual(a.recentHistory(5, false, ch), []); assert.deepEqual(b.recentHistory(5, false, ch), []); }
  a.useCharacter('Fexa'); a.appendHistory('user', 'new'); await wait();
  await runSync(a, { fetchImpl: gh.fetchImpl }); await runSync(b, { fetchImpl: gh.fetchImpl });
  assert.deepEqual(b.recentHistory(5, false, 'Fexa').map((m) => m.content), ['new']);
});
