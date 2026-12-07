import path from 'node:path';
import { ConflictError } from './github.js';
import { stripFrontmatter } from './text.js';

/**
 * Union merge for the append-only memory file. Remote text wins on order; any local bullet
 * ("- note") the remote does not have yet is appended. Nothing is ever deleted, so two devices
 * adding notes at the same time both keep their notes.
 */
export function mergeMemory(remoteText, localText) {
  const have = new Set(remoteText.split('\n').map((l) => l.trim()));
  const extra = [];
  for (const line of localText.split('\n')) {
    const t = line.trim();
    if (t.startsWith('- ') && !have.has(t)) { extra.push(line.trimEnd()); have.add(t); }
  }
  if (extra.length === 0) return remoteText;
  return `${remoteText.replace(/\n+$/, '')}\n${extra.join('\n')}\n`;
}

const MEMORY = 'memory.md';
const PERSONA = 'persona.md';

/**
 * Local copy of Roxanne's persona and memory, kept in step with the private repository.
 * `store` is a GitHubStore or null when no token is set; `fs` is node:fs/promises.
 */
export class MemoryManager {
  constructor({ dir, fs, getStore, now = () => Date.now() }) {
    this.dir = dir; this.fs = fs; this.getStore = getStore; this.now = now;
    this.lastSync = 0; this.status = 'Not synced yet'; this.running = null;
  }

  #file(name) { return path.join(this.dir, name); }

  async #read(name) { try { return await this.fs.readFile(this.#file(name), 'utf8'); } catch { return ''; } }

  async #write(name, text) {
    await this.fs.mkdir(this.dir, { recursive: true });
    const tmp = `${this.#file(name)}.tmp`;
    await this.fs.writeFile(tmp, text, 'utf8');
    await this.fs.rename(tmp, this.#file(name));
  }

  async #state() { try { return JSON.parse(await this.#read('state.json') || '{}'); } catch { return {}; } }
  async #saveState(s) { await this.#write('state.json', JSON.stringify(s)); }

  /** Persona and memory text with front matter removed. Empty strings if nothing is stored yet. */
  async load() {
    return { persona: stripFrontmatter(await this.#read(PERSONA)), memory: stripFrontmatter(await this.#read(MEMORY)) };
  }

  /** Adds new notes locally right away, then tries to push them. Returns the notes that were new. */
  async addNotes(notes) {
    const existing = await this.#read(MEMORY);
    const fresh = notes.filter((n) => !existing.includes(n));
    if (fresh.length === 0) return [];
    const sep = existing === '' || existing.endsWith('\n') ? '' : '\n';
    await this.#write(MEMORY, `${existing}${sep}${fresh.map((n) => `- ${n}`).join('\n')}\n`);
    await this.#saveState({ ...(await this.#state()), dirty: true });
    this.sync().catch(() => {});
    return fresh;
  }

  /** Runs a sync unless one is already in flight. */
  sync() {
    if (!this.running) this.running = this.#sync().finally(() => { this.running = null; });
    return this.running;
  }

  /** Syncs only if the last attempt is older than maxAgeMs. */
  async syncIfStale(maxAgeMs) {
    if (this.now() - this.lastSync >= maxAgeMs) return this.sync();
    return { ok: true, status: this.status };
  }

  async #sync() {
    const store = this.getStore();
    if (!store) { this.status = 'No GitHub token: using the local copy only'; return { ok: false, status: this.status }; }
    try {
      let remote = await store.get(MEMORY);
      let merged = remote ? mergeMemory(remote.text, await this.#read(MEMORY)) : await this.#read(MEMORY);
      await this.#write(MEMORY, merged);
      let pushed = false;
      for (let attempt = 0; merged.trim() && merged !== (remote ? remote.text : ''); attempt++) {
        try {
          const res = await store.put(MEMORY, merged, remote ? remote.sha : undefined, 'Roxanne memory update (Windows)');
          pushed = true; remote = { text: merged, sha: res.sha };
          break;
        } catch (e) {
          if (!(e instanceof ConflictError) || attempt >= 2) throw e;
          remote = await store.get(MEMORY);
          merged = remote ? mergeMemory(remote.text, merged) : merged;
          await this.#write(MEMORY, merged);
        }
      }
      const persona = await store.get(PERSONA);
      if (persona) await this.#write(PERSONA, persona.text);
      await this.#saveState({ sha: remote ? remote.sha : null, dirty: false, lastSync: this.now() });
      this.lastSync = this.now();
      this.status = `Synced${pushed ? ' (sent new notes)' : ''} at ${new Date(this.lastSync).toLocaleTimeString()}`;
      return { ok: true, status: this.status, pushed };
    } catch (e) {
      this.status = `Sync failed: ${e.message}. Using the local copy.`;
      return { ok: false, status: this.status };
    }
  }
}
