// Keeps an imported Letta agent's core memory blocks in step between the local copy and the agent on Letta's servers.
// Each agent folder has sync.json { baseline: { label: sha1 } }: the value both sides had at the last sync. With it a
// block that changed on only one side moves automatically; a block changed on BOTH sides is a conflict the user resolves.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { safeLabel } from './letta-export.js';

export const sha = (s) => crypto.createHash('sha1').update(String(s ?? '')).digest('hex');

export function agentDir(store, slug) {
  if (!/^[a-z0-9._-]+$/.test(slug ?? '') || slug.startsWith('.')) throw new Error('Bad agent');
  return path.join(store.agentsDir(), slug);
}
export function agentMeta(store, slug) { try { return JSON.parse(fs.readFileSync(path.join(agentDir(store, slug), 'agent.json'), 'utf8')); } catch { return null; } }
const readBaseline = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'sync.json'), 'utf8')).baseline ?? {}; } catch { return {}; } };
const writeBaseline = (dir, baseline) => fs.writeFileSync(path.join(dir, 'sync.json'), JSON.stringify({ baseline, at: new Date().toISOString() }, null, 2));
const readLocal = (dir, label) => { try { return fs.readFileSync(path.join(dir, 'blocks', `${label}.md`), 'utf8'); } catch { return null; } };
const writeLocal = (dir, label, text) => { fs.mkdirSync(path.join(dir, 'blocks'), { recursive: true }); fs.writeFileSync(path.join(dir, 'blocks', `${label}.md`), text); };

/** Compares both sides. Returns { push, pull, conflicts, remote } without changing anything. */
export async function plan({ store, slug, client }) {
  const meta = agentMeta(store, slug); if (!meta?.id) throw new Error('This agent has no Letta id');
  const dir = agentDir(store, slug); const base = readBaseline(dir);
  const remoteBlocks = await client.listBlocks(meta.id);
  const remote = new Map(remoteBlocks.map((b) => [safeLabel(b.label), b]));
  const out = { push: [], pull: [], conflicts: [], remote, meta, dir };
  for (const [label, b] of remote) {
    const rv = b.value ?? ''; const lv = readLocal(dir, label);
    if (lv === null) { out.pull.push(label); continue; }
    if (lv === rv) continue;
    const bh = base[label];
    const localChanged = bh === undefined ? true : sha(lv) !== bh, remoteChanged = bh === undefined ? true : sha(rv) !== bh;
    if (localChanged && remoteChanged) out.conflicts.push({ label, local: lv, cloud: rv });
    else if (localChanged) out.push.push(label);
    else out.pull.push(label);
  }
  return out;
}

/** Applies a plan. choices = { label: 'local' | 'cloud' } for conflicts. Throws if a conflict has no choice. */
export async function apply({ plan: p, client, choices = {} }) {
  const baseline = readBaseline(p.dir);
  const push = [...p.push], pull = [...p.pull];
  for (const c of p.conflicts) {
    const pick = choices[c.label]; if (pick !== 'local' && pick !== 'cloud') throw Object.assign(new Error(`Choose local or cloud for block "${c.label}"`), { code: 400 });
    (pick === 'local' ? push : pull).push(c.label);
  }
  for (const label of push) { await client.patchBlock(p.meta.id, p.remote.get(label)?.label ?? label, readLocal(p.dir, label) ?? ''); baseline[label] = sha(readLocal(p.dir, label)); }
  for (const label of pull) { const v = p.remote.get(label).value ?? ''; writeLocal(p.dir, label, v); baseline[label] = sha(v); }
  for (const [label, b] of p.remote) if (!(label in baseline) && readLocal(p.dir, label) === (b.value ?? '')) baseline[label] = sha(b.value ?? '');
  writeBaseline(p.dir, baseline);
  return { pushed: push, pulled: pull };
}

/** Cloud mode after each reply: the cloud is the source of truth, so refresh the local copy (no conflicts possible). */
export async function pullAll({ store, slug, client }) {
  const p = await plan({ store, slug, client }); const baseline = readBaseline(p.dir);
  for (const [label, b] of p.remote) { const v = b.value ?? ''; if (readLocal(p.dir, label) !== v) writeLocal(p.dir, label, v); baseline[label] = sha(v); }
  writeBaseline(p.dir, baseline);
}

/** Records the just-imported state as the shared baseline. */
export function recordBaseline(dir) {
  const bdir = path.join(dir, 'blocks'); const baseline = {};
  for (const f of fs.existsSync(bdir) ? fs.readdirSync(bdir) : []) if (f.endsWith('.md')) baseline[f.slice(0, -3)] = sha(fs.readFileSync(path.join(bdir, f), 'utf8'));
  writeBaseline(dir, baseline);
}
