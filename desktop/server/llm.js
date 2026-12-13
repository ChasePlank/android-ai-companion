// LLM providers. Both return the assistant's plain reply text.
//   openai: any OpenAI-compatible /chat/completions server (Ollama, LM Studio, Docker Model Runner, the
//           same 127.0.0.1:12434 server the Android app uses). Persona and memory go in the system prompt.
//   letta:  a Letta agent over its REST API. The agent keeps its own persona, memory and tools server-side,
//           so only the user's message is sent. Not yet exercised against a live Letta server.

const MAX_REPLY_BYTES = 262144;

async function readJson(res, what) {
  const text = await res.text();
  if (text.length > MAX_REPLY_BYTES) throw new Error(`${what} response too large`);
  if (!res.ok) throw new Error(`${what} HTTP ${res.status}: ${text.slice(0, 300)}`);
  try { return JSON.parse(text); } catch { throw new Error(`${what} returned non-JSON: ${text.slice(0, 120)}`); }
}

const stripThink = (t) => String(t ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();

/** Ollama's OpenAI-compatible /v1 endpoint ignores num_ctx, so it silently keeps its small default window and
 *  drops the start of the prompt (the persona). Talking to Ollama's native /api/chat lets us set num_ctx. */
export function isOllama(o) {
  if (o.ollama === true || o.ollama === 'true') return true;
  if (o.ollama === false || o.ollama === 'false') return false;
  return /:11434(\/|$)/.test(String(o.baseUrl));
}
export function numCtxOf(settings) { const n = Math.floor(Number(settings.openai.numCtx)); return n >= 512 ? n : 0; }

function toOllamaMessages(messages) {
  return messages.map((m) => {
    if (m.role === 'assistant' && m.tool_calls?.length) return { role: 'assistant', content: m.content ?? '', tool_calls: m.tool_calls.map((tc) => { let args = {}; try { args = JSON.parse(tc.function?.arguments || '{}'); } catch { /* bad JSON */ } return { function: { name: tc.function?.name, arguments: args } }; }) };
    return m;
  });
}

export async function completeOllama({ settings, messages, tools, signal, fetchImpl = fetch }) {
  const o = settings.openai;
  const base = o.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
  const options = { temperature: 0.7, num_predict: Number(o.maxTokens) || 400 };
  const ctx = numCtxOf(settings); if (ctx) options.num_ctx = ctx;
  const res = await fetchImpl(`${base}/api/chat`, {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: o.model, messages: toOllamaMessages(messages), stream: false, think: false, options, ...(tools?.length ? { tools } : {}) }),
  });
  const j = await readJson(res, 'Ollama');
  const m = j?.message;
  if (!m) throw new Error('Ollama returned no message');
  const tool_calls = (m.tool_calls ?? []).map((tc, i) => ({ id: tc.id || `call_${i}`, type: 'function', function: { name: tc.function?.name, arguments: typeof tc.function?.arguments === 'string' ? tc.function.arguments : JSON.stringify(tc.function?.arguments ?? {}) } }));
  return { content: m.content ?? '', ...(tool_calls.length ? { tool_calls } : {}) };
}

/** One chat-completions call. Returns the raw assistant message ({ content, tool_calls? }). */
export async function completeOpenAI({ settings, messages, tools, signal, fetchImpl = fetch }) {
  if (isOllama(settings.openai)) return completeOllama({ settings, messages, tools, signal, fetchImpl });
  const base = settings.openai.baseUrl.replace(/\/+$/, '');
  const res = await fetchImpl(`${base}/chat/completions`, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${settings.openai.apiKey || 'anything'}` },
    body: JSON.stringify({ model: settings.openai.model, messages, stream: false, max_tokens: settings.openai.maxTokens, temperature: 0.7, ...(tools?.length ? { tools, tool_choice: 'auto' } : {}) }),
  });
  const j = await readJson(res, 'Model server');
  const msg = j?.choices?.[0]?.message;
  if (!msg) throw new Error('Model server returned no message');
  return msg;
}

export async function chatOpenAI({ settings, system, history, user, signal, fetchImpl = fetch }) {
  const messages = [{ role: 'system', content: system }, ...history, { role: 'user', content: user }];
  const msg = await completeOpenAI({ settings, messages, signal, fetchImpl });
  const content = stripThink(msg.content);
  if (!content) throw new Error('Model server returned an empty reply');
  return content;
}

export function lettaText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((p) => (typeof p === 'string' ? p : p?.text ?? '')).join('');
  return '';
}

export async function chatLetta({ settings, user, preamble, signal, fetchImpl = fetch }) {
  const l = settings.letta;
  if (!l.agentId) throw new Error('Letta agent ID is not set');
  const base = l.baseUrl.replace(/\/+$/, '');
  const res = await fetchImpl(`${base}/v1/agents/${encodeURIComponent(l.agentId)}/messages`, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', ...(l.apiKey ? { Authorization: `Bearer ${l.apiKey}` } : {}) },
    body: JSON.stringify({ messages: [{ role: 'user', content: preamble ? `${preamble}\n\n${user}` : user }], streaming: false }),
  });
  const j = await readJson(res, 'Letta');
  const reply = (j.messages ?? []).filter((m) => m.message_type === 'assistant_message').map((m) => lettaText(m.content)).join('\n').trim();
  if (!reply) throw new Error('Letta agent produced no assistant_message (it may have only called tools)');
  return reply;
}

export { stripThink };
export const DEFAULT_SETTINGS = {
  provider: 'openai',
  openai: { baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen3:9b', apiKey: '', maxTokens: 400, numCtx: 32768, ollama: 'auto' },
  letta: { baseUrl: 'http://localhost:8283', apiKey: '', agentId: '' },
  memoryToken: '',
  activeModel: '',
  meshHidden: {},
  dev: { enabled: false, fails: 0, locked: false },
  devOverride: { on: false, scores: {} },
  relationship: {},
  voice: { enabled: false, python: 'python', port: 5200, share: false, sharePort: 5201, shareToken: '' },
  speech: true,
  activeAgent: null,
  loonaAgent: null,
  community: { enabled: true, idleMinutes: 60, everyMinutes: 5 },
  background: { enabled: true, startAtLogin: true },
  art: { enabled: true, provider: 'pollinations', url: '', model: '', apiKey: '', width: 1024, height: 1024, steps: 30, cfg: 6, sampler: 'DPM++ 2M Karras', hires: true, director: true, negative: 'lowres, blurry, jpeg artifacts, watermark, signature, text, logo, cropped, out of frame, deformed, disfigured, bad anatomy, extra fingers, extra limbs, mutated hands, poorly drawn face, duplicate, ugly' },
  web: { enabled: true, engine: 'duckduckgo', googleKey: '', googleCx: '', searxUrl: '' },
  listen: { enabled: false, sttUrl: '', sttModel: 'whisper-1', onlyWhenNamed: false, bothSides: true, onlyMyVoice: true, voiceThreshold: 1, voiceprint: null, voiceprints: [] },
  sync: { enabled: false, repo: 'ChasePlank/roxanne-memory', auto: true },
  tools: { enabled: false, roots: [], githubToken: '', commands: false },
};
