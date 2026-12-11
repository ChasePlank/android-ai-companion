// Runs the characters' conversations with each other while the user is away. Starts after `idleMinutes` without any activity, makes
// one short conversation every `everyMinutes`, stops the moment the user is active again (cancelling any in-flight model call so the
// user's own reply is never kept waiting), and does at most `perSession` per away period. Uses the same local model as the chat.
import fs from 'node:fs';
import path from 'node:path';
import { charSlug } from './store.js';
import { closeness, pairKey, pickPair, conversationPrompt, parseScript, communityPrompt, LEARN_STEP } from '../shared/community.js';

const DIGEST_SYSTEM = 'You write one general sentence for a friend. Say, in under 30 words and in general terms only, what topics the user and the character have been talking about lately and the overall mood. No names, no places, no quotes, no specifics, nothing identifying.';
const MAX_HEARD = 12, MAX_LOG = 200, DAY = 86400000, HEARSAY_DAYS = 3;

export function createCommunity({ store, llm, getAvailable, now = () => Date.now(), setTimer = setInterval }) {
  const st = { lastActive: now(), session: 0, last: 0, busy: false, ac: null, lastPair: null, timer: null, digests: new Map() };
  const dir = () => { const d = path.join(store.dataDir(), 'community'); fs.mkdirSync(path.join(d, 'heard'), { recursive: true }); return d; };
  const cfg = () => { const c = store.settings().community ?? {}; return { enabled: c.enabled !== false, idleMs: Math.max(1, Number(c.idleMinutes) || 60) * 60000, everyMs: Math.max(1, Number(c.everyMinutes) || 5) * 60000 }; };
  const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  const state = () => readJson(path.join(dir(), 'state.json'), { familiarity: {}, total: 0 });
  const heardOf = (name) => readJson(path.join(dir(), 'heard', `${charSlug(name)}.json`), []);
  const save = (f, v) => fs.writeFileSync(path.join(dir(), f), JSON.stringify(v, null, 2));

  // How the user has treated each character lately (from their scored messages), so what they tell each other is true to what happened.
  const treatment = () => readJson(path.join(dir(), 'treatment.json'), {});
  function noteTreatment(name, kind) {
    if (store.guest || (kind !== 'insult' && kind !== 'compliment')) return; const all = treatment(); const t = now();
    all[name] = [...(all[name] ?? []).filter((e) => t - e.at < 14 * DAY), { k: kind, at: t }].slice(-40); save('treatment.json', all);
  }
  function sentimentOf(name) {
    const t = now(); const ev = (treatment()[name] ?? []).filter((e) => t - e.at < HEARSAY_DAYS * DAY); const bad = ev.filter((e) => e.k === 'insult').length, good = ev.filter((e) => e.k === 'compliment').length;
    return bad >= 1 && bad >= good ? 'mean' : good >= 2 && good > bad ? 'kind' : null;
  }
  /** The user has just insulted or complimented `name`. Hearsay that said the same thing about the user is now confirmed and moves the score by
   *  up to 6 points, scaled by how much `name` trusts whoever told them. Hearsay that said the opposite is NOT dropped: it stays, with this character's own experience recorded next to it (`mine`), and both sides are shared back
   *  in later chats. Each piece counts once. */
  function confirm(name, kind) {
    if (store.guest || !cfg().enabled || (kind !== 'insult' && kind !== 'compliment')) return null;
    const want = kind === 'insult' ? 'mean' : 'kind'; const list = heardOf(name); const t = now(); let delta = 0; const from = []; let changed = false;
    for (const h of list) {
      if (!h.sent || h.done || t - h.at > HEARSAY_DAYS * DAY) continue;
      if (h.sent === want) { const d = Math.round(6 * h.w); if (d >= 1) { delta += kind === 'insult' ? -d : d; from.push(h.from); } h.done = 'confirmed'; changed = true; }
      else { h.done = 'contrasted'; h.mine = want; changed = true; } // both sides are remembered; no points either way
    }
    if (changed) fs.writeFileSync(path.join(dir(), 'heard', `${charSlug(name)}.json`), JSON.stringify(list, null, 2));
    delta = Math.max(-10, Math.min(10, delta)); return delta ? { delta, from } : null;
  }
  /** Call on any sign the user is here. Pauses the community at once and starts a fresh away period next time. */
  function activity() { st.lastActive = now(); st.session = 0; if (st.busy) st.ac?.abort(); }
  const idleFor = () => now() - st.lastActive;
  const away = () => idleFor() >= cfg().idleMs;

  async function digest(name, signal, settings) {
    const rows = store.recentHistory(10, false, name); if (!rows.length) return '';
    const key = `${name}:${rows.length}:${rows.at(-1).content.length}`; const hit = st.digests.get(name); if (hit?.key === key) return hit.text;
    let text = ''; try { text = await llm.chatOpenAI({ settings, system: DIGEST_SYSTEM, history: [], user: rows.map((r) => `${r.role === 'user' ? 'User' : name}: ${r.content.slice(0, 300)}`).join('\n'), signal }); } catch (e) { if (e.name === 'AbortError') throw e; }
    text = String(text).replace(/\s+/g, ' ').trim().slice(0, 220); st.digests.set(name, { key, text }); return text;
  }

  /** One conversation. Returns the logged entry, or null when nothing ran. */
  async function tick() {
    const c = cfg(); const t = now();
    if (store.guest || !c.enabled || st.busy || !away() || t - st.last < c.everyMs) return null;
    const names = getAvailable(); if (names.length < 2) return null;
    st.busy = true; const ac = new AbortController(); st.ac = ac; const settings = store.settings();
    try {
      const sd = state(); const [a, b] = pickPair(names, sd.familiarity, st.lastPair); const cl = closeness(sd.familiarity, a, b);
      const [dA, dB] = [await digest(a, ac.signal, settings), await digest(b, ac.signal, settings)];
      const sentA = cl >= 0.3 ? sentimentOf(a) : null, sentB = cl >= 0.3 ? sentimentOf(b) : null;
      // What each has heard from the other that does not match their own experience (or that the user's later behaviour contradicted): shared back.
      const contrast = (me, other, mine) => { const h = [...heardOf(me)].reverse().find((x) => x.from === other && x.sent && (x.mine ?? mine) && x.sent !== (x.mine ?? mine)); return h ? { told: h.sent, found: h.mine ?? mine } : null; };
      const contrastA = contrast(a, b, sentA), contrastB = contrast(b, a, sentB);
      const persona = (n) => { try { return store.personaFor(n) ?? ''; } catch { return ''; } };
      const system = conversationPrompt({ a, b, c: cl, digestA: dA, digestB: dB, personaA: persona(a), personaB: persona(b), sentA, sentB, contrastA, contrastB });
      const raw = await llm.chatOpenAI({ settings, system, history: [], user: `Write the chat between ${a} and ${b} now.`, signal: ac.signal });
      if (ac.signal.aborted || !away()) return null; // the user came back while it was being written
      const lines = parseScript(raw, a, b); if (!lines.length) return null;
      // Each learns from the other. The weight a character gives what it hears is how close they are.
      const stamp = now();
      for (const [me, other] of [[a, b], [b, a]]) {
        const said = lines.filter((l) => l.who === other).map((l) => l.text).join(' ').slice(0, 320); if (!said) continue;
        const sent = other === a ? sentA : sentB; const list = heardOf(me); list.push({ from: other, w: Math.round(cl * 100) / 100, text: said, at: stamp, ...(sent ? { sent } : {}), ...(((other === a ? sentB : sentA) ?? null) ? { mine: other === a ? sentB : sentA } : {}) }); fs.writeFileSync(path.join(dir(), 'heard', `${charSlug(me)}.json`), JSON.stringify(list.slice(-MAX_HEARD), null, 2));
      }
      const fresh = state(); const k = pairKey(a, b); fresh.familiarity[k] = Math.round(((fresh.familiarity[k] ?? 0) + LEARN_STEP) * 1000) / 1000; fresh.total = (fresh.total ?? 0) + 1; save('state.json', fresh);
      const entry = { at: stamp, a, b, closeness: Math.round(cl * 100) / 100, lines };
      const lf = path.join(dir(), 'log.jsonl'); fs.appendFileSync(lf, JSON.stringify(entry) + '\n');
      try { const all = fs.readFileSync(lf, 'utf8').split('\n').filter(Boolean); if (all.length > MAX_LOG) fs.writeFileSync(lf, all.slice(-MAX_LOG).join('\n') + '\n'); } catch { /* best effort */ }
      st.last = stamp; st.session++; st.lastPair = k; return entry;
    } catch (e) { if (e.name !== 'AbortError') st.error = String(e.message ?? e).slice(0, 200); return null; }
    finally { st.busy = false; st.ac = null; }
  }

  return {
    activity, tick, away, idleFor, noteTreatment, confirm, sentimentOf,
    start() { if (!st.timer) { st.timer = setTimer(() => { tick().catch(() => {}); }, 30000); st.timer.unref?.(); } },
    stop() { clearInterval(st.timer); st.timer = null; st.ac?.abort(); },
    status() { const c = cfg(); return { enabled: c.enabled, away: away(), busy: st.busy, idleMinutes: Math.round(c.idleMs / 60000), minutesIdle: Math.floor(idleFor() / 60000), thisSession: st.session, total: state().total ?? 0, error: st.error ?? null }; },
    log(n = 10) { try { return fs.readFileSync(path.join(dir(), 'log.jsonl'), 'utf8').split('\n').filter(Boolean).slice(-n).map((l) => JSON.parse(l)).reverse(); } catch { return []; } },
    /** Text for a character's system prompt (empty when it has heard nothing and knows nobody). */
    promptFor(name) { if (store.guest || !cfg().enabled) return ''; return communityPrompt({ name, heard: heardOf(name), familiarity: state().familiarity, available: getAvailable() }); },
    reset() { fs.rmSync(path.join(store.dataDir(), 'community'), { recursive: true, force: true }); st.digests.clear(); st.session = 0; },
  };
}
