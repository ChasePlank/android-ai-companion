// Exports agents from a Letta server to plain local files so they survive the service.
// Runs on YOUR machine with YOUR key; the key is used for the requests and never written to disk.
//
// For each agent, <outDir>/<slug>/ gets:
//   agent.af        full Letta agent file (re-importable into any Letta server)
//   agent.json      id, name, model, tool names, export time
//   blocks/<label>.md + blocks.json   core memory blocks (persona, human, ...) and their metadata
//   messages.jsonl  complete message history, oldest first
// Note: Letta nulls tool secrets in exports, so API keys the agent used must be re-entered.

import fs from 'node:fs';
import path from 'node:path';

const PAGE = 100;
const MAX_PAGES = 1000;

export const slugify = (s, fallback = 'agent') => (String(s ?? '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 60) || fallback);
export const safeLabel = (s) => String(s ?? 'block').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '_').slice(0, 80) || 'block';

export class LettaClient {
  constructor({ baseUrl = 'http://localhost:8283', apiKey = '', fetchImpl = fetch } = {}) {
    this.base = baseUrl.replace(/\/+$/, ''); this.key = apiKey; this.fetch = fetchImpl;
  }
  async get(p, query = {}) {
    const url = new URL(this.base + p);
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) url.searchParams.set(k, v);
    const res = await this.fetch(url, { headers: { Accept: 'application/json', ...(this.key ? { Authorization: `Bearer ${this.key}` } : {}) } });
    const text = await res.text();
    if (!res.ok) throw new Error(`Letta ${p} -> HTTP ${res.status}: ${text.slice(0, 200)}`);
    return text;
  }
  async patchBlock(agentId, label, value) {
    const res = await this.fetch(`${this.base}/v1/agents/${encodeURIComponent(agentId)}/core-memory/blocks/${encodeURIComponent(label)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(this.key ? { Authorization: `Bearer ${this.key}` } : {}) }, body: JSON.stringify({ value }) });
    if (!res.ok) throw new Error(`Letta block ${label} -> HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  async json(p, query) { return JSON.parse(await this.get(p, query)); }
  /** Cursor-paginated list (`after` = last id). Stops on a short page or a repeated cursor. */
  async list(p, query = {}, limit = PAGE) {
    const out = []; let after;
    for (let i = 0; i < MAX_PAGES; i++) {
      const page = await this.json(p, { ...query, limit, after });
      const items = Array.isArray(page) ? page : (page.items ?? []);
      out.push(...items);
      const last = items.at(-1)?.id;
      if (items.length < limit || !last || last === after) break;
      after = last;
    }
    return out;
  }
  listAgents() { return this.list('/v1/agents/', { include: 'agent.blocks' }); }
  listBlocks(id) { return this.list(`/v1/agents/${encodeURIComponent(id)}/core-memory/blocks`); }
  listMessages(id) { return this.list(`/v1/agents/${encodeURIComponent(id)}/messages`, { order: 'asc' }); }
  /** The export endpoint is documented as returning a string; accept raw JSON or a JSON-encoded string. */
  async exportFile(id) {
    const text = await this.get(`/v1/agents/${encodeURIComponent(id)}/export`);
    try { const v = JSON.parse(text); return typeof v === 'string' ? v : JSON.stringify(v, null, 2); } catch { return text; }
  }
}

/** Exports every agent (or only `only` ids/names). Returns [{ slug, id, name, blocks, messages }]. */
export async function exportAll({ client, outDir, only, includeMessages = true, log = () => {} }) {
  fs.mkdirSync(outDir, { recursive: true });
  let agents = await client.listAgents();
  if (only?.length) agents = agents.filter((a) => only.includes(a.id) || only.includes(a.name));
  const used = new Set(); const results = [];
  for (const a of agents) {
    let slug = slugify(a.name, 'agent'); if (used.has(slug)) slug = `${slug}-${a.id.slice(-6)}`; used.add(slug);
    const dir = path.join(outDir, slug); fs.mkdirSync(path.join(dir, 'blocks'), { recursive: true });
    log(`Exporting ${a.name} (${a.id})`);
    const blocks = a.blocks?.length ? a.blocks : await client.listBlocks(a.id);
    const meta = {};
    for (const b of blocks) {
      const label = safeLabel(b.label);
      fs.writeFileSync(path.join(dir, 'blocks', `${label}.md`), b.value ?? '');
      meta[label] = { id: b.id, label: b.label, description: b.description ?? '', limit: b.limit, read_only: !!b.read_only };
    }
    fs.writeFileSync(path.join(dir, 'blocks.json'), JSON.stringify(meta, null, 2));
    let af = null;
    try { af = await client.exportFile(a.id); fs.writeFileSync(path.join(dir, 'agent.af'), af); } catch (e) { log(`  agent file failed: ${e.message}`); }
    let count = 0;
    if (includeMessages) {
      try { const msgs = await client.listMessages(a.id); fs.writeFileSync(path.join(dir, 'messages.jsonl'), msgs.map((m) => JSON.stringify(m)).join('\n') + (msgs.length ? '\n' : '')); count = msgs.length; }
      catch (e) { log(`  messages failed: ${e.message}`); }
    }
    fs.writeFileSync(path.join(dir, 'agent.json'), JSON.stringify({ id: a.id, name: a.name, description: a.description ?? '', model: a.model ?? a.llm_config?.model ?? null, tools: (a.tools ?? []).map((t) => t.name ?? t), exportedAt: new Date().toISOString(), hasAgentFile: !!af }, null, 2));
    results.push({ slug, id: a.id, name: a.name, blocks: blocks.length, messages: count, agentFile: !!af });
  }
  return results;
}

/** Reads an exported Letta agent file (.af). Tolerates the current format (blocks listed at the top level and referenced by id)
 *  and older layouts that keep memory under agent.memory. Returns [{ name, blocks: [{ label, value }], system }]. */
export function parseAgentFile(text) {
  let j; try { j = JSON.parse(text); } catch { throw new Error('That file is not a Letta agent file (.af)'); }
  const str = (v) => (typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v));
  const fromMap = (m) => (m && typeof m === 'object' && !Array.isArray(m) ? Object.entries(m).filter(([, v]) => v != null).map(([label, v]) => ({ label, value: str(typeof v === 'object' ? v.value : v) })) : []);
  const top = Array.isArray(j.blocks) ? j.blocks : [];
  const byId = new Map(top.map((b) => [b.id, b]));
  const agents = Array.isArray(j.agents) ? j.agents : j.agent_state ? [j.agent_state] : j.name || j.memory || j.memory_blocks ? [j] : [];
  const out = [];
  for (const a of agents) {
    let blocks = Array.isArray(a.memory_blocks) ? a.memory_blocks : Array.isArray(a.core_memory) ? a.core_memory : [];
    if (!blocks.length && Array.isArray(a.block_ids)) blocks = a.block_ids.map((id) => byId.get(id)).filter(Boolean);
    if (!blocks.length && a.memory) blocks = fromMap(a.memory.memory ?? a.memory.blocks ?? a.memory);
    if (!blocks.length && agents.length === 1) blocks = top;
    blocks = blocks.filter((b) => b && b.label).map((b) => ({ label: String(b.label), value: str(b.value), description: b.description ?? '', limit: b.limit }));
    if (!blocks.length) continue;
    out.push({ name: str(a.name) || 'Imported agent', blocks, system: str(a.system) });
  }
  if (!out.length) throw new Error('No agent with memory blocks found in that file');
  return out;
}

/** Writes agents from an agent file in the same folder layout as exportAll. */
export function importAgentFile({ text, outDir }) {
  const agents = parseAgentFile(text); fs.mkdirSync(outDir, { recursive: true }); const results = [];
  for (const a of agents) {
    let slug = slugify(a.name, 'agent'); let n = 1; while (fs.existsSync(path.join(outDir, slug))) slug = `${slugify(a.name, 'agent')}-${++n}`;
    const dir = path.join(outDir, slug); fs.mkdirSync(path.join(dir, 'blocks'), { recursive: true }); const meta = {};
    for (const b of a.blocks) { const label = safeLabel(b.label); fs.writeFileSync(path.join(dir, 'blocks', `${label}.md`), b.value); meta[label] = { label: b.label, description: b.description, limit: b.limit }; }
    fs.writeFileSync(path.join(dir, 'blocks.json'), JSON.stringify(meta, null, 2));
    if (agents.length === 1) fs.writeFileSync(path.join(dir, 'agent.af'), text);
    fs.writeFileSync(path.join(dir, 'agent.json'), JSON.stringify({ id: null, name: a.name, description: '', model: null, tools: [], importedFrom: 'file', exportedAt: new Date().toISOString(), hasAgentFile: agents.length === 1 }, null, 2));
    results.push({ slug, name: a.name, blocks: a.blocks.length, messages: 0, agentFile: agents.length === 1 });
  }
  return results;
}
