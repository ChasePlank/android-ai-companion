import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { merge3, mergeJsonl, resolve, syncAll, hunks } from '../server/sync.js';

const vectors = JSON.parse(readFileSync(new URL('./sync-vectors.json', import.meta.url), 'utf8'));

test('golden merge3 vectors', () => {
  for (const v of vectors.merge3) assert.deepEqual(merge3(v.base, v.remote, v.local), { text: v.text, conflicts: v.conflicts }, v.name);
});
test('golden jsonl vectors', () => {
  for (const v of vectors.jsonl) assert.equal(mergeJsonl(v.a, v.b), v.out, v.name);
});
test('merge never loses either side\'s lines', () => {
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let n = 0; n < 300; n++) {
    const base = Array.from({ length: 1 + Math.floor(rnd() * 8) }, (_, i) => `b${i}`);
    const edit = (tag) => { const a = [...base]; for (let k = 0; k < 3; k++) { const r = rnd(); const i = Math.floor(rnd() * (a.length + 1)); if (r < 0.4) a.splice(i, 0, `${tag}${k}`); else if (r < 0.7 && a.length) a[Math.min(i, a.length - 1)] = `${tag}${k}`; } return a; };
    const L = edit('L'), R = edit('R');
    const { text } = merge3(base.join('\n') + '\n', R.join('\n') + '\n', L.join('\n') + '\n');
    const out = new Set(text.split('\n'));
    for (const l of [...L, ...R]) if (/^[LR]\d$/.test(l)) assert.ok(out.has(l), `lost ${l}: base=${base} L=${L} R=${R} -> ${text}`);
  }
});
test('hunks round-trip', () => {
  const b = ['a', 'b', 'c', 'd'], s = ['a', 'X', 'c', 'd', 'e'];
  const hs = hunks(b, s); let out = [], c = 0;
  for (const h of hs) { out.push(...b.slice(c, h.s), ...h.lines); c = h.e; } out.push(...b.slice(c));
  assert.deepEqual(out, s);
});
test('resolve fast paths', () => {
  assert.equal(resolve({ base: 'a\n', local: 'a\n', remote: 'b\n' }).text, 'b\n');
  assert.equal(resolve({ base: 'a\n', local: 'c\n', remote: 'a\n' }).text, 'c\n');
  assert.equal(resolve({ base: null, local: null, remote: 'r\n' }).text, 'r\n');
  assert.equal(resolve({ base: null, local: 'l\n', remote: null }).text, 'l\n');
});

function fakeRemote(files = {}) {
  const sha = {}; let v = 0;
  return { files, list: async () => Object.keys(files), get: async (p) => { sha[p] = sha[p] ?? 0; return p in files ? files[p] : null; }, put: async (p, t) => { files[p] = t; sha[p] = ++v; } };
}
const mem = (files = {}) => ({ files, list: () => Object.keys(files), read: (p) => (p in files ? files[p] : null), write: (p, t) => { files[p] = t; } });

test('two devices converge through the remote', async () => {
  const remote = fakeRemote(); const phone = mem({ 'memory.md': 'likes tea\n' }), phoneBase = mem();
  const desk = mem(), deskBase = mem();
  await syncAll({ local: phone, bases: phoneBase, remote, device: 'phone' });
  await syncAll({ local: desk, bases: deskBase, remote, device: 'desk' });
  assert.equal(desk.files['memory.md'], 'likes tea\n');
  phone.files['memory.md'] += 'phone note\n'; desk.files['memory.md'] += 'desk note\n';
  desk.files['history/2026-12.jsonl'] = '{"id":"d1","ts":5}\n'; phone.files['history/2026-12.jsonl'] = '{"id":"p1","ts":4}\n';
  await syncAll({ local: phone, bases: phoneBase, remote, device: 'phone' });
  await syncAll({ local: desk, bases: deskBase, remote, device: 'desk' });
  await syncAll({ local: phone, bases: phoneBase, remote, device: 'phone' });
  assert.deepEqual(phone.files, desk.files);
  assert.match(phone.files['memory.md'], /phone note/); assert.match(phone.files['memory.md'], /desk note/);
  assert.equal(phone.files['history/2026-12.jsonl'], '{"id":"p1","ts":4}\n{"id":"d1","ts":5}\n');
});
test('retries on remote conflict', async () => {
  const remote = fakeRemote({ 'a.md': 'x\n' }); const real = remote.put; let n = 0;
  const { Conflict } = await import('../server/sync.js');
  remote.put = async (...a) => { if (n++ === 0) throw new Conflict('409'); return real(...a); };
  await syncAll({ local: mem({ 'a.md': 'x\ny\n' }), bases: mem({ 'a.md': 'x\n' }), remote });
  assert.equal(remote.files['a.md'], 'x\ny\n');
});

import { newestWins } from '../server/sync.js';
test('golden newest-wins vectors', () => { for (const v of vectors.newest) assert.equal(newestWins(v.local, v.remote).text, v.out, v.name); });
