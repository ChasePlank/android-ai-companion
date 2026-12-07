import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mergeMemory, MemoryManager } from '../src/core/memory.js';
import { GitHubStore, ConflictError } from '../src/core/github.js';

const tmp = () => fsp.mkdtemp(path.join(os.tmpdir(), 'roxy-test-'));

test('merge appends only the local notes the remote lacks', () => {
  const merged = mergeMemory('intro\n- a\n- b\n', 'intro\n- a\n- c\n- d\n');
  assert.equal(merged, 'intro\n- a\n- b\n- c\n- d\n');
});

test('merge returns the remote text unchanged when nothing is new', () => {
  assert.equal(mergeMemory('x\n- a\n', '- a\n'), 'x\n- a\n');
});

test('merge never deletes remote lines', () => {
  assert.ok(mergeMemory('- keep\n- also\n', '').includes('- also'));
});

// In-memory stand-in for the private repository.
class FakeStore {
  constructor(files = {}) { this.files = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, { text: v, sha: 's1' }])); this.n = 1; this.puts = 0; this.conflictOnce = false; }
  async get(p) { const f = this.files[p]; return f ? { ...f } : null; }
  async put(p, text, sha) {
    this.puts++;
    if (this.conflictOnce) { this.conflictOnce = false; this.files[p] = { text: `${this.files[p].text.replace(/\n$/, '')}\n- from other device\n`, sha: `s${++this.n}` }; throw new ConflictError(); }
    if (this.files[p] && sha !== this.files[p].sha) throw new ConflictError();
    this.files[p] = { text, sha: `s${++this.n}` };
    return { sha: this.files[p].sha };
  }
}

async function manager(store) {
  const dir = await tmp();
  return { dir, m: new MemoryManager({ dir, fs: fsp, getStore: () => store }) };
}

test('first sync downloads persona and memory', async () => {
  const store = new FakeStore({ 'persona.md': '---\nd: x\n---\nI am Roxanne.', 'memory.md': '---\nd: y\n---\n- likes games\n' });
  const { m } = await manager(store);
  const r = await m.sync();
  assert.equal(r.ok, true);
  const { persona, memory } = await m.load();
  assert.equal(persona, 'I am Roxanne.');
  assert.equal(memory, '- likes games');
});

test('a new note is saved locally and pushed', async () => {
  const store = new FakeStore({ 'memory.md': '- old\n' });
  const { m } = await manager(store);
  await m.sync();
  const fresh = await m.addNotes(['new fact']);
  assert.deepEqual(fresh, ['new fact']);
  await m.sync();
  assert.ok(store.files['memory.md'].text.includes('- new fact'));
  assert.ok(store.files['memory.md'].text.includes('- old'));
});

test('duplicate notes are ignored', async () => {
  const store = new FakeStore({ 'memory.md': '- same\n' });
  const { m } = await manager(store);
  await m.sync();
  assert.deepEqual(await m.addNotes(['same']), []);
});

test('notes from two devices both survive a conflict', async () => {
  const store = new FakeStore({ 'memory.md': '- base\n' });
  const { m } = await manager(store);
  await m.sync();
  await m.addNotes(['windows note']);
  store.conflictOnce = true;
  const r = await m.sync();
  assert.equal(r.ok, true);
  const text = store.files['memory.md'].text;
  assert.ok(text.includes('- windows note') && text.includes('- from other device') && text.includes('- base'));
});

test('another device\'s notes arrive on the next sync', async () => {
  const store = new FakeStore({ 'memory.md': '- base\n' });
  const { m } = await manager(store);
  await m.sync();
  store.files['memory.md'] = { text: '- base\n- phone note\n', sha: 's9' };
  await m.sync();
  assert.ok((await m.load()).memory.includes('phone note'));
});

test('without a token the local copy is used and nothing breaks', async () => {
  const { m } = await manager(null);
  const r = await m.sync();
  assert.equal(r.ok, false);
  await m.addNotes(['offline note']);
  assert.ok((await m.load()).memory.includes('offline note'));
});

test('a failed remote read never overwrites the remote', async () => {
  const store = new FakeStore({ 'memory.md': '- precious\n' });
  store.get = async () => { throw new Error('network down'); };
  const { m } = await manager(store);
  await m.addNotes(['local only']);
  const r = await m.sync();
  assert.equal(r.ok, false);
  assert.equal(store.puts, 0);
  assert.equal(store.files['memory.md'].text, '- precious\n');
});

test('GitHubStore encodes, decodes and reports conflicts', async () => {
  const calls = [];
  const fakeFetch = async (url, opts = {}) => {
    calls.push({ url, opts });
    if (!opts.method) return { status: 200, ok: true, json: async () => ({ content: Buffer.from('héllo\n- x').toString('base64'), encoding: 'base64', sha: 'abc' }) };
    if (JSON.parse(opts.body).sha === 'stale') return { status: 409, ok: false };
    return { status: 200, ok: true, json: async () => ({ content: { sha: 'def' } }) };
  };
  const s = new GitHubStore({ token: 't', repo: 'ChasePlank/roxanne-memory', fetchImpl: fakeFetch });
  assert.deepEqual(await s.get('memory.md'), { text: 'héllo\n- x', sha: 'abc' });
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer t');
  assert.equal((await s.put('memory.md', 'new', 'abc', 'm')).sha, 'def');
  await assert.rejects(() => s.put('memory.md', 'new', 'stale', 'm'), ConflictError);
  assert.throws(() => new GitHubStore({ token: '', repo: 'a/b' }), /token/);
  assert.throws(() => new GitHubStore({ token: 't', repo: 'bad repo' }), /owner\/name/);
});
