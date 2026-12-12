// "Models listen to you" (off by default). The renderer sends short utterances, labelled me / other / unknown by the voiceprint check.
// Each is transcribed. Utterances close together form one conversation, and BOTH sides are read for context, so what the user says to someone else
// is understood. Only short facts are kept; audio, transcripts and the other person's words are thrown away.
import fs from 'node:fs'; import path from 'node:path';
import { DETAILS_SYSTEM, DIALOGUE_SYSTEM, dialogueText, worthReading, parseDetails, worthKeeping, looksLikeUser, addressed, MAX_DETAILS } from '../shared/listen.js';
import { mergeNotes } from '../shared/memory.js';

export const GAP_MS = 90_000, MAX_LINES = 14;
export function createListener({ store, llm, fetchImpl = fetch, names = () => [], now = Date.now }) {
  const file = () => path.join(store.dir, 'listen', 'details.md');
  const cfg = () => { const l = store.settings().listen ?? {}; return { enabled: l.enabled === true && !store.guest, sttUrl: String(l.sttUrl ?? '').trim(), sttModel: String(l.sttModel ?? '').trim() || 'whisper-1', onlyWhenNamed: l.onlyWhenNamed === true, bothSides: l.bothSides !== false }; };
  const read = () => { try { return fs.readFileSync(file(), 'utf8'); } catch { return ''; } };
  const write = (t) => { fs.mkdirSync(path.dirname(file()), { recursive: true }); fs.writeFileSync(file(), t); };
  let session = { lines: [], last: 0 };

  async function transcribe(buf, mime, signal) {
    const s = store.settings(); const c = cfg(); const url = c.sttUrl || `${s.openai.baseUrl.replace(/\/+$/, '')}/audio/transcriptions`;
    const form = new FormData(); form.append('file', new Blob([buf], { type: mime || 'audio/webm' }), 'speech.webm'); form.append('model', c.sttModel);
    const r = await fetchImpl(url, { method: 'POST', headers: { Authorization: `Bearer ${s.openai.apiKey || 'anything'}` }, body: form, signal });
    if (!r.ok) throw new Error(`Speech-to-text server answered ${r.status}. Set a transcription URL in Settings.`);
    const j = await r.json(); return String(j.text ?? '').trim();
  }
  async function keep(system, user, signal) {
    let raw = ''; try { raw = await llm.chatOpenAI({ settings: store.settings(), system, history: [], user, signal }); } catch (e) { if (e.name === 'AbortError') throw e; return []; }
    const found = parseDetails(raw); if (!found.length) return [];
    const { text: merged, added } = mergeNotes(read(), found);
    if (added.length) write(merged.split('\n').filter(Boolean).slice(-MAX_DETAILS).join('\n') + '\n');
    return added;
  }

  /** Reads the conversation gathered so far (both sides) and keeps what it says about the user. */
  async function flush(signal) {
    const lines = session.lines; session = { lines: [], last: 0 };
    if (!cfg().enabled || !worthReading(lines)) return { added: [] };
    return { added: await keep(DIALOGUE_SYSTEM, dialogueText(lines), signal) };
  }
  /** One utterance in. speaker: 'me' | 'other' | 'unknown'. */
  async function hear(buf, mime, signal, speaker = 'unknown') {
    const c = cfg(); if (!c.enabled) return { heard: false, added: [], off: true };
    const who = speaker === 'me' || speaker === 'other' ? speaker : 'unknown';
    if (!c.bothSides) { // single-speaker mode: only the user's own first-person speech
      if (who === 'other') return { heard: false, added: [] };
      const text = await transcribe(buf, mime, signal); if (!worthKeeping(text) || !looksLikeUser(text) || (c.onlyWhenNamed && !addressed(text, names()))) return { heard: false, added: [] };
      return { heard: true, added: await keep(DETAILS_SYSTEM, text.slice(0, 1500), signal) };
    }
    const text = await transcribe(buf, mime, signal); if (text.split(/\s+/).filter(Boolean).length < 2) return { heard: false, added: [] };
    let added = []; if (session.lines.length && now() - session.last > GAP_MS) added = (await flush(signal)).added; // a new conversation begins
    session.lines.push({ who, text: text.slice(0, 600) }); session.last = now();
    if (session.lines.length >= MAX_LINES) added = [...added, ...(await flush(signal)).added];
    return { heard: true, added, buffered: session.lines.length };
  }
  /** Called on a timer: a conversation that has gone quiet is read and forgotten. */
  const idle = async () => (session.lines.length && now() - session.last > GAP_MS ? flush() : { added: [] });
  const timer = setInterval(() => { idle().catch(() => {}); }, 30_000); timer.unref?.();
  const details = () => read();
  const clear = () => { session = { lines: [], last: 0 }; try { fs.rmSync(file(), { force: true }); } catch { /* nothing to clear */ } };
  return { hear, flush, idle, details, clear, cfg, pending: () => session.lines.length };
}
