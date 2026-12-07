// Talks to a local model server. "ollama" uses the native API (needed to set the context size
// per request); "openai" works with LM Studio, llama.cpp server and anything OpenAI-compatible.

const trimSlash = (u) => String(u || '').replace(/\/+$/, '');

function openaiBase(baseUrl) {
  const b = trimSlash(baseUrl);
  return /\/v1$/.test(b) ? b : `${b}/v1`;
}

/** Lists every model the server has installed. */
export async function listModels({ serverType, baseUrl, fetchImpl = fetch, signal }) {
  if (serverType === 'ollama') {
    const res = await fetchImpl(`${trimSlash(baseUrl)}/api/tags`, { signal });
    if (!res.ok) throw new Error(`Model server HTTP ${res.status}`);
    const json = await res.json();
    return (json.models || []).map((m) => m.name).filter(Boolean).sort();
  }
  const res = await fetchImpl(`${openaiBase(baseUrl)}/models`, { signal });
  if (!res.ok) throw new Error(`Model server HTTP ${res.status}`);
  const json = await res.json();
  return (json.data || []).map((m) => m.id).filter(Boolean).sort();
}

/** Yields the text of an NDJSON (Ollama) or SSE (OpenAI) response body as it arrives. */
export async function* readStream(body, serverType) {
  const decoder = new TextDecoder();
  let pending = '';
  const reader = body.getReader();
  const handle = function* (line) {
    let t = line.trim();
    if (!t) return;
    if (serverType === 'openai') {
      if (!t.startsWith('data:')) return;
      t = t.slice(5).trim();
      if (t === '[DONE]') return;
    }
    let json;
    try { json = JSON.parse(t); } catch { return; }
    if (json.error) throw new Error(typeof json.error === 'string' ? json.error : (json.error.message || 'Model server error'));
    const piece = serverType === 'openai' ? json.choices?.[0]?.delta?.content : json.message?.content;
    if (piece) yield piece;
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    pending += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = pending.indexOf('\n')) >= 0) {
      const line = pending.slice(0, nl); pending = pending.slice(nl + 1);
      yield* handle(line);
    }
  }
  pending += decoder.decode();
  if (pending) yield* handle(pending);
}

/** Streams a chat completion. Yields strings; throws on server errors. */
export async function* streamChat({ serverType, baseUrl, model, messages, contextTokens, maxTokens, temperature, think = false, fetchImpl = fetch, signal }) {
  if (!model) throw new Error('Choose a model in Settings first.');
  const post = (url, body) => fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  let res;
  if (serverType === 'ollama') {
    const body = { model, messages, stream: true, options: { num_ctx: contextTokens, num_predict: maxTokens, temperature } };
    res = await post(`${trimSlash(baseUrl)}/api/chat`, { ...body, think });
    if (res.status === 400) {
      // Some models reject the "think" field; retry once without it.
      const text = await res.text();
      if (!/think/i.test(text)) throw new Error(`Model server HTTP 400: ${text.slice(0, 300)}`);
      res = await post(`${trimSlash(baseUrl)}/api/chat`, body);
    }
  } else {
    res = await post(`${openaiBase(baseUrl)}/chat/completions`, { model, messages, stream: true, max_tokens: maxTokens, temperature });
  }
  if (!res.ok) throw new Error(`Model server HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  yield* readStream(res.body, serverType);
}
