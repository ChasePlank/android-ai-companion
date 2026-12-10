// Persistent state: settings, Roxanne's Letta persona/memory files, and private GitHub memory sync
// (same repo/path/behaviour as RoxanneMemory.kt: model replies append notes, the file is pushed to
// ChasePlank/roxanne-memory memory.md, and a missing local file is restored from there).

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DEFAULT_SETTINGS } from './llm.js';
import { mergeNotes } from '../shared/memory.js';

const REPO = 'ChasePlank/roxanne-memory';
const REMOTE_PATH = 'memory.md';

export function defaultDataDir() {
  if (process.env.ROXANNE_DATA_DIR) return process.env.ROXANNE_DATA_DIR;
  if (process.platform === 'win32' && process.env.APPDATA) return path.join(process.env.APPDATA, 'Roxanne Companion');
  return path.join(os.homedir(), '.roxanne-companion');
}

const merge = (base, over) => {
  const out = { ...base };
  for (const [k, v] of Object.entries(over ?? {})) out[k] = v && typeof v === 'object' && !Array.isArray(v) && typeof base[k] === 'object' ? merge(base[k], v) : v;
  return out;
};

export class Store {
  /** assetsDir holds bundled letta/persona.md, memory.md, sync_token.txt (gitignored, filled by tools/fetch_roxanne_files.py). */
  constructor({ dataDir = defaultDataDir(), assetsDir, fetchImpl = fetch, env = process.env, lockToOwner = false } = {}) {
    this.lockToOwner = lockToOwner; this.session = null; // { login, token, owner }
    this.root = dataDir; this.dir = dataDir; this.assets = assetsDir; this.fetch = fetchImpl; this.env = env;
    fs.mkdirSync(path.join(this.dir, 'letta'), { recursive: true });
    this.useProfile();
    this.chain = Promise.resolve();
  }
  /** Called by the sign-in module. While locked and not signed in as the owner, private data is invisible and unwritable. */
  // Each GitHub account gets its own data folder, so one person's agents, memory, history and keys are never visible to another.
  // The owner uses the original folder (existing data stays put); other accounts use users/<login>; signed-out use guest.
  setSession(session) { this.session = session ? { login: session.login, token: session.token, owner: !!session.owner } : null; this.useProfile(); }
  useProfile() {
    const s = this.session;
    this.dir = !this.lockToOwner || s?.owner ? this.root : path.join(this.root, s ? path.join('users', s.login.toLowerCase().replace(/[^a-z0-9-]/g, '_')) : 'guest');
    fs.mkdirSync(path.join(this.dir, 'letta'), { recursive: true });
  }
  get guest() { return this.lockToOwner && !this.session; }
  /** True when Roxanne's private files and her memory repo are off limits (anyone but the owner). */
  get notOwner() { return this.lockToOwner && !this.session?.owner; }
  get sessionToken() { return this.session?.token ?? null; }
  #p(...a) { return path.join(this.dir, ...a); }
  modelsDir() { const d = this.#p('models'); fs.mkdirSync(d, { recursive: true }); return d; }
  userModels() { return fs.readdirSync(this.modelsDir()).filter((f) => /\.glb$/i.test(f)).sort(); }
  // ---- imported backgrounds (2D images, 3D scene .glb) and saved animations (one JSON file per model) ----
  backgroundsDir() { const d = this.#p('backgrounds'); fs.mkdirSync(d, { recursive: true }); return d; }
  userBackgrounds() { return fs.readdirSync(this.backgroundsDir()).filter((f) => /\.(png|jpe?g|webp|gif|glb)$/i.test(f)).sort(); }
  animations(file) { try { const o = JSON.parse(fs.readFileSync(path.join(this.#p('animations'), `${encodeURIComponent(file)}.json`), 'utf8')); return o && typeof o === 'object' ? o : {}; } catch { return {}; } }
  saveAnimations(file, lib) { fs.mkdirSync(this.#p('animations'), { recursive: true }); fs.writeFileSync(path.join(this.#p('animations'), `${encodeURIComponent(file)}.json`), JSON.stringify(lib, null, 2)); }
  #asset(name) { if (this.notOwner) return null; try { return fs.readFileSync(path.join(this.assets, name), 'utf8'); } catch { return null; } }

  #rawSettings() {
    let saved = {};
    try { saved = JSON.parse(fs.readFileSync(this.#p('settings.json'), 'utf8')); } catch { /* first run */ }
    return merge(DEFAULT_SETTINGS, saved);
  }
  settings() {
    const s = this.#rawSettings();
    if (this.guest) { // not signed in: no Letta, no repo/code tools, no memory sync, no saved agents
      return { ...s, provider: 'openai', activeAgent: '', memoryToken: '', letta: { ...s.letta, apiKey: '', agentId: '' }, tools: { ...s.tools, enabled: false, roots: [], githubToken: '', commands: false }, sync: { ...s.sync, enabled: false } };
    }
    if (this.sessionToken && !s.tools.githubToken) s.tools = { ...s.tools, githubToken: this.sessionToken };
    return s;
  }
  saveSettings(patch, { internal = false } = {}) {
    const allowed = [...(internal ? ['dev', 'relationship', 'devOverride'] : []), 'provider', 'openai', 'letta', 'memoryToken', 'speech', 'activeAgent', 'tools', 'sync', 'voice', 'activeModel', 'agentModes', 'meshHidden', 'background'];
    const ownerOnly = ['letta', 'memoryToken', 'activeAgent', 'tools', 'sync'];
    const clean = Object.fromEntries(Object.entries(patch ?? {}).filter(([k]) => allowed.includes(k) && !(this.guest && ownerOnly.includes(k))));
    if (this.guest && clean.provider === 'letta') delete clean.provider;
    if (clean.provider && !['openai', 'letta'].includes(clean.provider)) throw new Error('Unknown provider');
    if (clean.tools?.githubToken && clean.tools.githubToken === this.sessionToken) delete clean.tools.githubToken; // never persist the sign-in token as a setting
    const next = merge(this.#rawSettings(), clean);
    fs.writeFileSync(this.#p('settings.json'), JSON.stringify(next, null, 2));
    return next;
  }

  // ---- imported agents (see letta-export.js). Each lives in <data>/agents/<slug>/ with blocks/*.md. ----
  agentsDir() { return this.#p('agents'); }
  agents() {
    const out = [];
    for (const d of fs.existsSync(this.agentsDir()) ? fs.readdirSync(this.agentsDir()) : []) {
      try { const m = JSON.parse(fs.readFileSync(path.join(this.agentsDir(), d, 'agent.json'), 'utf8')); out.push({ slug: d, id: m.id, name: m.name, model: m.model }); } catch { /* not an agent folder */ }
    }
    return out;
  }
  active() { const a = this.settings().activeAgent; return a && this.agents().some((x) => x.slug === a) ? a : null; }
  #block(slug, label) { return path.join(this.agentsDir(), slug, 'blocks', `${label}.md`); }
  blocks() {
    const a = this.active(); if (!a) return [];
    const dir = path.join(this.agentsDir(), a, 'blocks');
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)) : [];
  }
  readBlock(label) { const a = this.active(); try { return a ? fs.readFileSync(this.#block(a, label), 'utf8') : null; } catch { return null; } }
  writeBlock(label, text) {
    const a = this.active(); if (!a) throw new Error('No imported agent is active');
    if (!/^[A-Za-z0-9._-]+$/.test(label) || label.startsWith('.')) throw new Error('Bad block label');
    fs.mkdirSync(path.dirname(this.#block(a, label)), { recursive: true });
    fs.writeFileSync(this.#block(a, label), text);
  }

  persona() {
    if (this.active()) return this.readBlock('persona');
    try { return fs.readFileSync(this.#p('letta/persona.md'), 'utf8'); } catch { return this.#asset('persona.md'); }
  }
  memory() {
    if (this.active()) {
      const labels = this.blocks().filter((l) => l !== 'persona').sort((a, b) => (a === 'human' ? -1 : b === 'human' ? 1 : a.localeCompare(b)));
      return labels.map((l) => (l === 'human' ? this.readBlock(l) : `## ${l}\n${this.readBlock(l)}`)).join('\n\n') || null;
    }
    try { return fs.readFileSync(this.#p('letta/memory.md'), 'utf8'); } catch { return this.#asset('memory.md'); }
  }
  hasPersona() { return !!this.persona(); }

  // ---- cross-device sync layout + persisted chat history (see agent-sync.js) ----
  syncToken() { return this.notOwner ? (this.sessionToken ?? null) : this.#token(); }
  agentLayout() { const a = this.active(); return a ? { root: path.join(this.agentsDir(), a), key: a, imported: true } : { root: this.#p('letta'), key: 'roxanne', imported: false }; }
  appendHistory(role, content) {
    const { root } = this.agentLayout(); const ts = Date.now(); const d = new Date(ts);
    const f = path.join(root, 'history', `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}.jsonl`);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.appendFileSync(f, JSON.stringify({ id: `${ts.toString(36)}-${Math.random().toString(36).slice(2, 8)}`, ts, role, content: String(content).slice(0, 8000) }) + '\n');
  }
  /** Last `n` chat messages across devices, oldest first. */
  recentHistory(n = 12) {
    const dir = path.join(this.agentLayout().root, 'history'); const rows = [];
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}\.jsonl$/.test(f)).sort().slice(-2) : [];
    for (const f of files) for (const l of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) { try { const o = JSON.parse(l); if ((o.role === 'user' || o.role === 'assistant') && typeof o.content === 'string') rows.push({ role: o.role, content: o.content }); } catch { /* skip */ } }
    return rows.slice(-n);
  }

  // ---- node calibration, one JSON file per model (see shared/calibration.js) ----
  calibration(file) { try { return JSON.parse(fs.readFileSync(path.join(this.#p('calibration'), `${encodeURIComponent(file)}.json`), 'utf8')); } catch { return null; } }
  saveCalibration(file, profile) { fs.mkdirSync(this.#p('calibration'), { recursive: true }); fs.writeFileSync(path.join(this.#p('calibration'), `${encodeURIComponent(file)}.json`), JSON.stringify(profile, null, 2)); }
  allCalibration() { const d = this.#p('calibration'); const out = {}; if (fs.existsSync(d)) for (const f of fs.readdirSync(d)) { try { out[decodeURIComponent(f.replace(/\.json$/, ''))] = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')); } catch { /* skip */ } } return out; }

  /** Full reset (the lockout punishment): chat history, relationship, dev state, calibration. Memory is kept; agents are disconnected, never deleted. */
  fullReset() {
    const hist = [path.join(this.#p('letta'), 'history')];
    if (fs.existsSync(this.agentsDir())) for (const d of fs.readdirSync(this.agentsDir())) hist.push(path.join(this.agentsDir(), d, 'history'));
    for (const h of hist) fs.rmSync(h, { recursive: true, force: true });
    fs.rmSync(this.#p('calibration'), { recursive: true, force: true }); fs.rmSync(this.#p('animations'), { recursive: true, force: true });
    const cur = this.#rawSettings();
    const next = { ...cur, relationship: {}, dev: { enabled: false, fails: 0, locked: false }, devOverride: { on: false, scores: {} }, meshHidden: {}, background: 'default', activeModel: '', provider: 'openai', activeAgent: '', agentModes: {},
      letta: { ...cur.letta, apiKey: '', agentId: '' }, tools: { ...cur.tools, githubToken: '', enabled: false } };
    fs.writeFileSync(this.#p('settings.json'), JSON.stringify(next, null, 2));
  }

  #token() { if (this.notOwner) return null; return (this.env.ROXANNE_MEMORY_TOKEN || this.settings().memoryToken || this.#asset('sync_token.txt') || this.sessionToken || '').trim() || null; }
  async #remote(p = REMOTE_PATH) {
    const t = this.#token(); if (!t) return null;
    const res = await this.fetch(`https://api.github.com/repos/${REPO}/contents/${p}`, { headers: { Authorization: `Bearer ${t}`, Accept: 'application/vnd.github+json' }, redirect: 'error' });
    if (res.status !== 200) return null;
    const j = await res.json();
    return { text: Buffer.from(j.content.replace(/\n/g, ''), 'base64').toString('utf8'), sha: j.sha };
  }
  async #push() {
    const t = this.#token(); if (!t) return;
    const remote = await this.#remote();
    const body = { message: 'Roxanne memory update', content: Buffer.from(fs.readFileSync(this.#p('letta/memory.md'), 'utf8')).toString('base64') };
    if (remote) body.sha = remote.sha;
    const res = await this.fetch(`https://api.github.com/repos/${REPO}/contents/${REMOTE_PATH}`, { method: 'PUT', headers: { Authorization: `Bearer ${t}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' }, body: JSON.stringify(body), redirect: 'error' });
    if (res.ok) fs.rmSync(this.#p('letta/memory.dirty'), { force: true });
  }

  /** Startup: restore a missing local memory from GitHub; retry any unsent change. Never throws. */
  async startup() {
    try {
      if (this.notOwner) return;
      if (!fs.existsSync(this.#p('letta/persona.md')) && !this.#asset('persona.md')) {
        for (const p of ['persona.md', '.github/workflows/persona.md']) { const r = await this.#remote(p); if (r) { fs.writeFileSync(this.#p('letta/persona.md'), r.text); break; } }
      }
      if (!fs.existsSync(this.#p('letta/memory.md'))) {
        const r = (await this.#remote()) ?? (await this.#remote('.github/workflows/human.md'));
        if (r) fs.writeFileSync(this.#p('letta/memory.md'), r.text);
      } else if (fs.existsSync(this.#p('letta/memory.dirty'))) await this.#push();
    } catch { /* best effort */ }
  }

  /** Appends model-written notes. Serialised so concurrent replies cannot interleave. Returns the notes actually added. */
  addNotes(notes) {
    if (this.guest) return Promise.resolve([]);
    const job = this.chain.then(async () => {
      if (this.active()) { // imported agents keep memory in their own human block; never synced to the Roxanne repo
        const { text, added } = mergeNotes(this.readBlock('human') ?? '', notes);
        if (added.length) this.writeBlock('human', text);
        return added;
      }
      let existing = this.memory() ?? '';
      const { text, added } = mergeNotes(existing, notes);
      if (!added.length) return [];
      fs.writeFileSync(this.#p('letta/memory.md'), text);
      fs.writeFileSync(this.#p('letta/memory.dirty'), '1');
      try { await this.#push(); } catch { /* stays dirty; retried at next startup */ }
      return added;
    });
    this.chain = job.catch(() => {});
    return job;
  }
}
