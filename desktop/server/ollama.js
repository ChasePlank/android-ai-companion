// Finds the models installed on this machine so the user can pick one instead of typing a name.
// 1) Ollama's own list (GET /api/tags) 2) any OpenAI-compatible server (GET /v1/models) 3) Ollama's model folder on disk.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = (baseUrl) => String(baseUrl ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
const EMBED = /embed|bge-|minilm|rerank/i;

export function scanDisk({ env = process.env, home = os.homedir() } = {}) {
  const dir = env.OLLAMA_MODELS || path.join(home, '.ollama', 'models');
  const base = path.join(dir, 'manifests'); const out = [];
  const walk = (d, parts) => {
    let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.isDirectory()) walk(path.join(d, e.name), [...parts, e.name]);
      else if (parts.length >= 2) { // registry/namespace/model/tag
        const [, ns, ...model] = parts; const name = `${ns === 'library' ? '' : `${ns}/`}${model.join('/')}:${e.name}`;
        out.push({ name, size: null });
      }
    }
  };
  walk(base, []);
  return out;
}

/** Returns { source: 'ollama' | 'openai' | 'disk' | 'none', serverUp, models: [{ name, size }] } and never throws. */
export async function listModels({ baseUrl, apiKey, fetchImpl = fetch, env, home } = {}) {
  const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
  const get = async (url) => { const r = await fetchImpl(url, { headers, signal: AbortSignal.timeout(3000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };
  try {
    const j = await get(`${root(baseUrl)}/api/tags`);
    const models = (j.models ?? []).map((m) => ({ name: m.name ?? m.model, size: m.size ?? null })).filter((m) => m.name && !EMBED.test(m.name));
    return { source: 'ollama', serverUp: true, models };
  } catch { /* not Ollama or not running */ }
  try {
    const j = await get(`${String(baseUrl ?? '').replace(/\/+$/, '')}/models`);
    const models = (j.data ?? []).map((m) => ({ name: m.id, size: null })).filter((m) => m.name && !EMBED.test(m.name));
    return { source: 'openai', serverUp: true, models };
  } catch { /* server not reachable */ }
  const models = scanDisk({ env, home }).filter((m) => !EMBED.test(m.name));
  return { source: models.length ? 'disk' : 'none', serverUp: false, models };
}
