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

/** One chat-completions call. Returns the raw assistant message ({ content, tool_calls? }). */
export async function completeOpenAI({ settings, messages, tools, signal, fetchImpl = fetch }) {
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
  openai: { baseUrl: 'http://127.0.0.1:12434/v1', model: 'qwen2.5-0.5b-instruct-q4_k_m', apiKey: '', maxTokens: 400 },
  letta: { baseUrl: 'https://api.letta.com', apiKey: '', agentId: '' },
  memoryToken: '',
  speech: true,
  activeAgent: null,
  sync: { enabled: false, repo: 'ChasePlank/roxanne-memory', auto: true },
  tools: { enabled: false, roots: [], githubToken: '', commands: false },
};
