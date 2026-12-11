// "Models listen to you" (off by default). The renderer sends short utterances; each is transcribed, reduced to a few durable details about the user, and the audio and transcript are thrown away.
import fs from 'node:fs'; import path from 'node:path';
import { DETAILS_SYSTEM, parseDetails, worthKeeping, looksLikeUser, addressed, MAX_DETAILS } from '../shared/listen.js';
import { mergeNotes } from '../shared/memory.js';

export function createListener({ store, llm, fetchImpl = fetch, names = () => [] }) {
  const file = () => path.join(store.dir, 'listen', 'details.md');
  const cfg = () => { const l = store.settings().listen ?? {}; return { enabled: l.enabled === true && !store.guest, sttUrl: String(l.sttUrl ?? '').trim(), sttModel: String(l.sttModel ?? '').trim() || 'whisper-1', onlyWhenNamed: l.onlyWhenNamed === true };  };
  const read = () => { try { return fs.readFileSync(file(), 'utf8'); } catch { return ''; } };
  const write = (t) => { fs.mkdirSync(path.dirname(file()), { recursive: true }); fs.writeFileSync(file(), t); };

  async function transcribe(buf, mime, signal) {
    const s = store.settings(); const c = cfg(); const url = c.sttUrl || `${s.openai.baseUrl.replace(/\/+$/, '')}/audio/transcriptions`;
    const form = new FormData(); form.append('file', new Blob([buf], { type: mime || 'audio/webm' }), 'speech.webm'); form.append('model', c.sttModel);
    const r = await fetchImpl(url, { method: 'POST', headers: { Authorization: `Bearer ${s.openai.apiKey || 'anything'}` }, body: form, signal });
    if (!r.ok) throw new Error(`Speech-to-text server answered ${r.status}. Set a transcription URL in Settings.`);
    const j = await r.json(); return String(j.text ?? '').trim();
  }

  /** One utterance in, details out. Returns { heard: bool, added: [...] }. */
  async function hear(buf, mime, signal) {
    if (!cfg().enabled) return { heard: false, added: [], off: true };
    const text = await transcribe(buf, mime, signal); if (!worthKeeping(text) || !looksLikeUser(text) || (cfg().onlyWhenNamed && !addressed(text, names()))) return { heard: false, added: [] };
    let raw = ''; try { raw = await llm.chatOpenAI({ settings: store.settings(), system: DETAILS_SYSTEM, history: [], user: text.slice(0, 1500), signal }); } catch (e) { if (e.name === 'AbortError') throw e; return { heard: true, added: [] }; }
    const found = parseDetails(raw); if (!found.length) return { heard: true, added: [] };
    const { text: merged, added } = mergeNotes(read(), found);
    if (added.length) write(merged.split('\n').filter(Boolean).slice(-MAX_DETAILS).join('\n') + '\n');
    return { heard: true, added };
  }
  const details = () => read();
  const clear = () => { try { fs.rmSync(file(), { force: true }); } catch { /* nothing to clear */ } };
  return { hear, details, clear, cfg };
}
