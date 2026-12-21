// Connects the sync engine to the active agent's files on disk. The repo layout is
//   companion/<agent>/memory.md            (built-in Roxanne)   or   companion/<agent>/blocks/<label>.md  (imported agent)
//   companion/<agent>/history/<yyyy-mm>.jsonl
// Only those exact shapes are ever read from or written to disk, whatever the repo contains.
import fs from 'node:fs';
import path from 'node:path';
import { GitHubRemote, syncAll } from './sync.js';

const MAX_FILE = 1_000_000;
// Every other character's chat: chars/<slug>/history/<yyyy-mm>.jsonl <-> companion/chats/<slug>/history/<yyyy-mm>.jsonl
const CHATS = /^(?!roxanne\/)[a-z0-9][a-z0-9-]*\/(cleared\.json|history\/\d{4}-\d{2}\.jsonl)$/;
const SHARED = /^calibration\/[A-Za-z0-9._%-]+\.json$/;
const PATTERNS = { builtin: /^(memory\.md|cleared\.json|history\/\d{4}-\d{2}\.jsonl)$/, imported: /^(blocks\/[A-Za-z0-9_-][A-Za-z0-9._-]*\.md|cleared\.json|history\/\d{4}-\d{2}\.jsonl)$/ };

/** When a chat was last cleared (the cleared.json next to its history folder); 0 if never. */
export function clearedAt(adapter, p) {
  const m = /^(.*?)history\/[^/]+$/.exec(p); if (!m) return 0;
  try { return Number(JSON.parse(adapter.read(`${m[1]}cleared.json`))?.clearedAt) || 0; } catch { return 0; }
}

function walk(root, rel = '') {
  const dir = path.join(root, rel); const out = [];
  for (const e of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(root, r)); else if (e.isFile()) out.push(r);
  }
  return out;
}

export function diskAdapter(root, pattern) {
  const full = (p) => { if (!pattern.test(p)) throw new Error(`Refusing path ${p}`); return path.join(root, p); };
  return {
    list: () => walk(root).filter((p) => pattern.test(p)),
    read: (p) => { try { return fs.readFileSync(full(p), 'utf8'); } catch { return null; } },
    write: (p, t) => { if (t.length > MAX_FILE) throw new Error(`${p} too large`); const f = full(p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); },
  };
}

export async function runSync(store, { fetchImpl = fetch, device = 'desktop' } = {}) {
  const s = store.settings().sync; const token = store.syncToken();
  if (!s?.repo) throw new Error('Set a sync repo first');
  if (!token) throw new Error('Add a GitHub token with access to the sync repo first');
  const res = { pulled: 0, pushed: 0, merged: 0, conflicts: 0, files: 0 };
  for (const { root, key, imported } of store.syncLayouts()) {
    const pattern = imported ? PATTERNS.imported : PATTERNS.builtin;
    const remote = new GitHubRemote({ repo: s.repo, token, prefix: `companion/${key}/`, fetchImpl });
    const list = remote.list.bind(remote); remote.list = async () => (await list()).filter((p) => pattern.test(p));
    const loc = diskAdapter(root, pattern);
    const r = await syncAll({ cutoff: (p) => clearedAt(loc, p), local: loc, bases: diskAdapter(path.join(root, '.syncbase'), pattern), remote, device });
    for (const k of Object.keys(res)) res[k] += r[k] ?? 0;
  }
  // Chats for every character other than Roxanne (she syncs with her memory above), so a conversation matches on every device.
  const dataRoot0 = store.dataDir(); const chatsRoot = path.join(dataRoot0, 'chars');
  const chats = new GitHubRemote({ repo: s.repo, token, prefix: 'companion/chats/', fetchImpl });
  const cl = chats.list.bind(chats); chats.list = async () => (await cl()).filter((p) => CHATS.test(p));
  const chLoc = diskAdapter(chatsRoot, CHATS);
  const ch = await syncAll({ cutoff: (p) => clearedAt(chLoc, p), local: chLoc, bases: diskAdapter(path.join(dataRoot0, '.syncbase-chats'), CHATS), remote: chats, device });
  for (const k of Object.keys(res)) res[k] += ch[k] ?? 0;
  // Node calibration is shared by every agent and both devices: one file per model, newest edit wins.
  const dataRoot = store.dataDir();
  const shared = new GitHubRemote({ repo: s.repo, token, prefix: 'companion/_shared/', fetchImpl });
  const sl = shared.list.bind(shared); shared.list = async () => (await sl()).filter((p) => SHARED.test(p));
  const cal = await syncAll({ local: diskAdapter(dataRoot, SHARED), bases: diskAdapter(path.join(dataRoot, '.syncbase-shared'), SHARED), remote: shared, device });
  for (const k of ['pulled', 'pushed', 'merged', 'conflicts', 'files']) res[k] += cal[k];
  return { ...res, at: Date.now() };
}
