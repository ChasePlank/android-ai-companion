// Two-way sync of an agent's files (memory blocks, history) between devices through a private GitHub repo.
// Design: every file is merged three ways (last-synced copy = base, this device = local, repo = remote), so
// edits made on the phone and the desktop at the same time are combined instead of one overwriting the other.
// Nothing is ever deleted by a sync; when both sides changed the same lines, BOTH versions are kept.
// The Kotlin port (app/.../AgentSyncCore.kt) must behave identically; both are tested on test/sync-vectors.json.

const lines = (t) => { if (t === '') return []; const a = t.split('\n'); if (a.at(-1) === '') a.pop(); return a; };
const unlines = (a, nl) => (a.length ? a.join('\n') + (nl ? '\n' : '') : '');

/** Hunks that turn `base` into `side`: [{ s, e, lines }] meaning base[s..e) is replaced by `lines`. */
export function hunks(base, side) {
  let p = 0; while (p < base.length && p < side.length && base[p] === side[p]) p++;
  let q = 0; while (q < base.length - p && q < side.length - p && base[base.length - 1 - q] === side[side.length - 1 - q]) q++;
  const b = base.slice(p, base.length - q), t = side.slice(p, side.length - q);
  if (!b.length && !t.length) return [];
  const n = b.length, m = t.length;
  if (n * m > 25_000_000) return [{ s: p, e: p + n, lines: t }]; // too big to diff: treat as one replacement
  const w = m + 1; const L = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    L[i * w + j] = b[i] === t[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
  const out = []; let i = 0, j = 0, cur = null;
  const close = () => { if (cur) { out.push(cur); cur = null; } };
  while (i < n || j < m) {
    if (i < n && j < m && b[i] === t[j]) { close(); i++; j++; continue; }
    cur ??= { s: p + i, e: p + i, lines: [] };
    if (j < m && (i >= n || L[i * w + j + 1] >= L[(i + 1) * w + j])) { cur.lines.push(t[j]); j++; }
    else { cur.e++; i++; }
  }
  close(); return out;
}

function applyIn(base, s, e, hs) {
  const out = []; let c = s;
  for (const h of hs) { out.push(...base.slice(c, h.s), ...h.lines); c = h.e; }
  out.push(...base.slice(c, e)); return out;
}

/** Three-way line merge of `a` (remote) and `b` (local) against `base`. Returns { text, conflicts }. */
export function merge3(baseText, aText, bText) {
  const nl = [baseText, aText, bText].some((t) => t.endsWith('\n'));
  const base = lines(baseText), A = lines(aText), B = lines(bText);
  const ha = hunks(base, A), hb = hunks(base, B);
  const out = []; let pos = 0, i = 0, j = 0, conflicts = 0;
  while (i < ha.length || j < hb.length) {
    const x = ha[i], y = hb[j];
    const first = !y || (x && x.s <= y.s) ? 'a' : 'b';
    const seed = first === 'a' ? ha[i++] : hb[j++];
    const reg = { s: seed.s, e: seed.e, a: [], b: [] }; (first === 'a' ? reg.a : reg.b).push(seed);
    for (;;) {
      const nx = ha[i], ny = hb[j];
      const joins = (h) => h && (h.s < reg.e || (h.s === reg.e && (h.e === h.s || reg.s === reg.e)));
      if (joins(nx) && (!joins(ny) || nx.s <= ny.s)) { reg.a.push(nx); reg.e = Math.max(reg.e, nx.e); i++; }
      else if (joins(ny)) { reg.b.push(ny); reg.e = Math.max(reg.e, ny.e); j++; }
      else break;
    }
    out.push(...base.slice(pos, reg.s)); pos = reg.e;
    const at = applyIn(base, reg.s, reg.e, reg.a), bt = applyIn(base, reg.s, reg.e, reg.b);
    if (!reg.b.length) out.push(...at);
    else if (!reg.a.length) out.push(...bt);
    else if (at.length === bt.length && at.every((l, k) => l === bt[k])) out.push(...at);
    else {
      if (reg.a.some((h) => h.e > h.s) && reg.b.some((h) => h.e > h.s)) conflicts++;
      else if (reg.s !== reg.e || reg.a.some((h) => h.e > h.s) || reg.b.some((h) => h.e > h.s)) conflicts++;
      const seen = new Set(at.filter((l) => l.trim()));
      out.push(...at, ...bt.filter((l) => !l.trim() || !seen.has(l)));
    }
  }
  out.push(...base.slice(pos));
  return { text: unlines(out, nl), conflicts };
}

/** JSONL history: union by `id` (else by whole line), oldest first. */
export function mergeJsonl(aText, bText) {
  const seen = new Set(); const rows = [];
  for (const raw of [...lines(aText), ...lines(bText)]) {
    let key = raw, ts = 0, id = '';
    try { const o = JSON.parse(raw); if (o && typeof o === 'object') { id = String(o.id ?? ''); ts = Number(o.ts) || 0; if (id) key = `id:${id}`; } } catch { /* keep as opaque line */ }
    if (seen.has(key)) continue; seen.add(key); rows.push({ raw, ts, id, n: rows.length });
  }
  rows.sort((x, y) => x.ts - y.ts || (x.id < y.id ? -1 : x.id > y.id ? 1 : x.n - y.n));
  return rows.length ? rows.map((r) => r.raw).join('\n') + '\n' : '';
}

/** Removes JSONL rows whose ts is at or before `cut`. */
export function dropOld(text, cut) {
  return lines(text).filter((l) => { try { return !(Number(JSON.parse(l)?.ts) <= cut); } catch { return true; } }).map((l) => l + '\n').join('');
}
const stamp = (t) => { const m = /"updatedAt"\s*:\s*(\d+)/.exec(t ?? ''); return m ? Number(m[1]) : 0; };
/** Whole-file "newest edit wins" for small JSON files such as calibration profiles (they carry updatedAt). Ties keep the remote copy. */
export function newestWins(local, remote) { return { text: stamp(local) > stamp(remote) ? local : remote, conflicts: 0 }; }

/** Decides the merged content of one file. Missing files are null. */
export function resolve({ base, local, remote, jsonl = false, newest = false }) {
  if (local === remote) return { text: local, conflicts: 0 };
  if (local == null) return { text: remote, conflicts: 0 };
  if (remote == null) return { text: local, conflicts: 0 };
  if (jsonl) return { text: mergeJsonl(remote, local), conflicts: 0 };
  if (newest) return newestWins(local, remote);
  if (local === base) return { text: remote, conflicts: 0 };
  if (remote === base) return { text: local, conflicts: 0 };
  return merge3(base ?? '', remote, local);
}

export class Conflict extends Error {}

/** GitHub contents-API remote. All paths are relative to `prefix` (e.g. "agents/zed/"). */
export class GitHubRemote {
  constructor({ repo, token, prefix, fetchImpl = fetch }) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Bad sync repo');
    this.repo = repo; this.token = token; this.prefix = prefix; this.fetch = fetchImpl; this.shas = new Map();
  }
  async #req(method, url, body) {
    const res = await this.fetch(`https://api.github.com${url}`, { method, headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/vnd.github+json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    if (res.status === 409 || (res.status === 422 && method === 'PUT')) throw new Conflict(`HTTP ${res.status}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GitHub ${method} ${url} -> ${res.status}: ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : {};
  }
  async list() {
    const info = await this.#req('GET', `/repos/${this.repo}`); if (!info) throw new Error('Sync repo not found or token lacks access');
    const tree = await this.#req('GET', `/repos/${this.repo}/git/trees/${encodeURIComponent(info.default_branch)}?recursive=1`);
    return (tree?.tree ?? []).filter((e) => e.type === 'blob' && e.path.startsWith(this.prefix)).map((e) => e.path.slice(this.prefix.length));
  }
  async get(path) {
    const j = await this.#req('GET', `/repos/${this.repo}/contents/${(this.prefix + path).split('/').map(encodeURIComponent).join('/')}`);
    if (!j || Array.isArray(j)) { this.shas.delete(path); return null; }
    this.shas.set(path, j.sha);
    return Buffer.from(j.content ?? '', 'base64').toString('utf8');
  }
  async put(path, text, message) {
    const body = { message, content: Buffer.from(text, 'utf8').toString('base64'), ...(this.shas.get(path) ? { sha: this.shas.get(path) } : {}) };
    const r = await this.#req('PUT', `/repos/${this.repo}/contents/${(this.prefix + path).split('/').map(encodeURIComponent).join('/')}`, body);
    this.shas.set(path, r?.content?.sha);
  }
}

/**
 * Syncs every tracked path. `local` = { list(): string[], read(p): string|null, write(p, text) },
 * `bases` = { read(p), write(p, text) } holding the last-synced copies, `remote` = GitHubRemote-like.
 * Returns { pulled, pushed, merged, conflicts, files }.
 */
export async function syncAll({ local, bases, remote, device = 'device', tries = 3, cutoff = null }) {
  const remotePaths = await remote.list();
  const paths = [...new Set([...local.list(), ...remotePaths])].sort();
  const res = { pulled: 0, pushed: 0, merged: 0, conflicts: 0, files: paths.length };
  for (const p of paths) {
    const jsonl = p.endsWith('.jsonl');
    for (let attempt = 0; ; attempt++) {
      const rem = remotePaths.includes(p) || attempt > 0 ? await remote.get(p) : null;
      const loc = local.read(p), base = bases.read(p);
      // A cleared chat drops every message at or before the clear time, on both sides, so old rows can't come back through the merge.
      const cut = jsonl && cutoff ? cutoff(p) : 0; const f = (t) => (t != null && cut ? dropOld(t, cut) : t);
      const { text, conflicts } = resolve({ base, local: f(loc), remote: f(rem), jsonl, newest: p.endsWith('.json') });
      if (text == null) break;
      try {
        if (text !== rem) await remote.put(p, text, `sync ${p} from ${device}`);
        if (text !== loc) { local.write(p, text); if (loc == null || rem == null || loc === base) res.pulled += text !== loc ? 1 : 0; }
        if (text !== rem) res.pushed++;
        if (loc != null && rem != null && text !== loc && text !== rem) res.merged++;
        res.conflicts += conflicts; bases.write(p, text);
        break;
      } catch (e) { if (!(e instanceof Conflict) || attempt + 1 >= tries) throw e; }
    }
  }
  return res;
}
