// Personality upload: a file that says who a character is. Accepted: markdown or plain text (optional front matter: name, baseline, volatility),
// our own JSON, and common character cards (name / description / personality / scenario / mes_example, also under "data").
// The result is one persona text for the prompt plus a mood baseline. Pure, no I/O.

import { MOODS, resolveBase } from './mood.js';

export const MAX_PERSONALITY_BYTES = 200 * 1024, MAX_PERSONA_CHARS = 12000;
const str = (x) => (typeof x === 'string' ? x.trim() : '');
const list = (x) => (Array.isArray(x) ? x.map(str).filter(Boolean) : str(x) ? [str(x)] : []);
const clip = (s, n) => (s.length > n ? s.slice(0, n).trimEnd() : s);

function fromJson(o) {
  const d = o?.data && typeof o.data === 'object' ? { ...o, ...o.data } : o; // character card v2 nests the fields
  const name = str(d.name ?? d.char_name);
  const parts = [];
  const add = (title, body) => { if (body) parts.push(title ? `${title}:\n${body}` : body); };
  add('', str(d.persona ?? d.system_prompt ?? d.description ?? d.char_persona));
  add('Personality', list(d.personality ?? d.traits).join(', ') || str(d.personality));
  add('Backstory', str(d.backstory ?? d.scenario ?? d.char_context));
  add('How you speak', str(d.speech_style ?? d.speech ?? d.speaking_style));
  add('Likes', list(d.likes).join(', ')); add('Dislikes', list(d.dislikes).join(', '));
  add('Opinions', list(d.opinions).join('; ')); add('Boundaries', list(d.boundaries).join('; '));
  add('Example of how you talk', str(d.mes_example ?? d.example_dialogue ?? d.examples));
  const m = d.mood ?? d.mood_profile ?? {};
  return { name, persona: parts.join('\n\n'), mood: { baseline: m.baseline ?? d.baseline, volatility: m.volatility ?? d.volatility } };
}

function fromText(text) {
  let body = text, fm = {};
  const m = /^---\s*\n([\s\S]*?)\n---\s*\n?/.exec(text);
  if (m) { body = text.slice(m[0].length); for (const line of m[1].split('\n')) { const kv = /^\s*([A-Za-z_-]+)\s*:\s*(.+?)\s*$/.exec(line); if (kv) fm[kv[1].toLowerCase()] = kv[2].replace(/^["']|["']$/g, ''); } }
  return { name: fm.name ?? '', persona: body.trim(), mood: { baseline: fm.baseline ?? fm['mood-baseline'], volatility: fm.volatility } };
}

/** Throws an Error with a readable message when the file is unusable. */
export function parsePersonality(raw, filename = '') {
  const text = String(raw ?? '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!text.trim()) throw new Error('The file is empty');
  if (Buffer.byteLength(text) > MAX_PERSONALITY_BYTES) throw new Error('Personality file too large (200 KB max)');
  let r;
  if (/\.json$/i.test(filename) || /^\s*[{\[]/.test(text)) {
    let o; try { o = JSON.parse(text); } catch { throw new Error('That is not valid JSON'); }
    if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('Expected a JSON object');
    r = fromJson(o);
  } else r = fromText(text);
  const persona = clip(r.persona.replace(/\n{3,}/g, '\n\n').trim(), MAX_PERSONA_CHARS);
  if (persona.length < 20) throw new Error('The personality is too short to use (describe who she is in at least a sentence)');
  const mood = { ...resolveBase(r.mood) };
  const named = typeof r.mood.baseline === 'string' && MOODS[r.mood.baseline.trim().toLowerCase()] ? r.mood.baseline.trim().toLowerCase() : null;
  return { name: clip(r.name, 60), persona, mood: { baseline: named ?? { valence: mood.v, energy: mood.e }, volatility: mood.vol } };
}

/** A short line for the UI. */
export const summary = (p) => `${p.name || 'Unnamed'} · ${p.persona.length} characters · baseline ${typeof p.mood.baseline === 'string' ? p.mood.baseline : 'custom'}, volatility ${p.mood.volatility}`;
