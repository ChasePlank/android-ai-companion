// Relationship scoring, per character. Rules follow the owner's spec (docs/RELATIONSHIP_AND_RESET_DECISIONS.md plus the 9 Dec 2026 clarifications):
//  - every message is scored; neutral = +1 (never limited); the score is never locked.
//  - compliments: +5, then -2 per repeat of the same compliment TYPE (5, 3, 1, -1 ...; no floor); the type resets to +5 after 10 min unused.
//  - insults: -10, then an extra -2 each time one builds on another (-10, -12, -14 ...). The streak resets after 10 min without an insult (assumed).
//  - an insult the user CLARIFIES (not denies) is reversed, then the message is scored as it really is.
//  - at the worst level (Hate) negatives double and positives halve until the score is back at the default start (Acquaintance).
// Wording of level messages and the word lists are ours; the numbers are the owner's.
export const LEVELS = [['Hate', 0], ['Dislike', 50], ['Acquaintance', 100], ['Teammate', 200], ['Friend', 300], ['Trusted Companion', 400], ['Close Friend', 500], ['Best Friend', 600], ['Confidant', 700], ['Partner', 800], ['Sweetheart', 900], ['Lover', 1000]];
export const START = 100, MAX = 1099, WINDOW_MS = 10 * 60 * 1000;
export const levelIndex = (score) => { let i = 0; LEVELS.forEach(([, v], k) => { if (score >= v) i = k; }); return i; };
export const levelName = (score) => LEVELS[levelIndex(score)][0];
export const isLover = (score) => score >= 1000 && score <= MAX;

const COMPLIMENT_TYPES = {
  beauty: ['beautiful', 'pretty', 'gorgeous', 'stunning', 'lovely', 'attractive', 'cute', 'handsome', 'good looking', 'good-looking', 'elegant', 'hot'],
  smart: ['smart', 'clever', 'intelligent', 'brilliant', 'genius', 'wise', 'sharp'],
  strong: ['strong', 'powerful', 'tough', 'brave', 'fearless', 'confident', 'badass'],
  funny: ['funny', 'hilarious', 'witty', 'amusing'],
  kind: ['kind', 'sweet', 'caring', 'thoughtful', 'generous', 'nice', 'wonderful'],
  talent: ['talented', 'amazing', 'awesome', 'incredible', 'impressive', 'great at', 'good at', 'the best', 'fantastic', 'perfect'],
};
const INSULTS = ['stupid', 'idiot', 'ugly', 'dumb', 'worthless', 'useless', 'pathetic', 'loser', 'moron', 'trash', 'disgusting', 'annoying', 'hate you', 'shut up', 'shut your', 'fat', 'creep', 'garbage', 'terrible', 'awful', 'bitch', 'bastard', 'jerk', 'freak', 'boring', 'you suck', 'go away'];
const NEGATED = (text, at) => /\b(not|n't|never|no|isn't|aren't|wasn't|don't|ain't)\s+(\w+\s+){0,2}$/.test(text.slice(Math.max(0, at - 24), at));
const wordAt = (text, w) => { const out = []; const re = new RegExp(`(^|[^a-z])${w.replace(/[-]/g, '[- ]')}(?![a-z])`, 'g'); let m; while ((m = re.exec(text))) out.push(m.index + m[1].length); return out; };
const hit = (text, list) => list.find((w) => wordAt(text, w).some((i) => !NEGATED(text, i)));
const CLARIFY = /\b(i meant|what i meant|i was (just )?(joking|teasing|kidding|talking about|referring to|saying)|didn'?t mean (it|that) (as|like|in)|did not mean (it|that) (as|like|in)|(wasn'?t|was not|isn'?t|is not) (meant|an insult|supposed to be an insult)|not meant (as|to be) an? insult|in a good way|as a joke|just kidding|jk|affectionately|playfully)\b/;
const DENIAL = /\b(never said|didn'?t say|did not say|i said no such|that'?s not true|no i didn'?t|you'?re lying|i didn'?t do)\b/;

export function emptyState() { return { score: START, reached: [], compliments: {}, insult: { n: 0, last: 0 }, pending: null, recovering: false }; }

// Classify one message: returns { kind: 'compliment'|'insult'|'neutral', type?, clarifies? }
export function classify(text) {
  const t = ` ${String(text ?? '').toLowerCase()} `;
  const clarifies = CLARIFY.test(t) && !DENIAL.test(t);
  const insult = hit(t, INSULTS);
  if (insult) return { kind: 'insult', clarifies };
  for (const [type, words] of Object.entries(COMPLIMENT_TYPES)) if (hit(t, words)) return { kind: 'compliment', type, clarifies };
  return { kind: 'neutral', clarifies };
}

const apply = (s, raw) => { // recovery from Hate: negatives x2, positives x0.5
  const d = s.recovering ? (raw < 0 ? raw * 2 : raw / 2) : raw;
  s.score = Math.min(MAX, Math.max(0, Math.round((s.score + d) * 100) / 100)); return d;
};

// Score one user message. Pure: returns { state, delta, kind, messages[] }.
export function scoreMessage(prev, text, now = Date.now(), name = 'She') {
  const s = JSON.parse(JSON.stringify(prev ?? emptyState())); s.compliments ??= {}; s.insult ??= { n: 0, last: 0 }; s.reached ??= [];
  const before = s.score, c = classify(text), messages = [];
  let corrected = false;
  if (c.clarifies && s.pending) { // reverse the pending insult first, then score this message on its own merits
    s.score = s.pending.score; s.insult = s.pending.insult; s.recovering = s.pending.recovering; corrected = true;
  }
  s.pending = null;
  let delta = 0;
  if (c.kind === 'insult') {
    const snap = { score: s.score, insult: { ...s.insult }, recovering: s.recovering };
    if (now - (s.insult.last || 0) > WINDOW_MS) s.insult.n = 0;
    delta = apply(s, -(10 + 2 * s.insult.n)); s.insult.n += 1; s.insult.last = now; s.pending = snap;
  } else if (c.kind === 'compliment') {
    const t = s.compliments[c.type] ?? { n: 0, last: 0 };
    if (now - t.last > WINDOW_MS) t.n = 0;
    delta = apply(s, 5 - 2 * t.n); t.n += 1; t.last = now; s.compliments[c.type] = t;
  } else delta = apply(s, 1);
  if (s.recovering && s.score >= START) s.recovering = false;
  if (!s.recovering && s.score < LEVELS[1][1]) s.recovering = true;

  const now_ = levelIndex(s.score);
  if (now_ !== levelIndex(before)) {
    const lv = LEVELS[now_][0];
    if (now_ > levelIndex(before)) { messages.push(s.reached.includes(lv) ? `You're back at ${lv} with ${name}.` : `Your relationship with ${name} has grown: ${lv}.`); if (!s.reached.includes(lv)) s.reached.push(lv); }
    else messages.push(`Warning: your relationship with ${name} has dropped to ${lv}.`);
  }
  if (!s.reached.includes(LEVELS[now_][0]) && now_ >= 2) s.reached.push(LEVELS[now_][0]);
  return { state: s, delta, kind: c.kind, corrected, messages };
}

/** What a character is told about its bond with the user. Every character gets this; the number and level name are only to be revealed in developer mode. */
export function relationshipPrompt({ name, score, dev }) {
  const lv = levelName(score), i = levelIndex(score);
  const tone = i <= 1 ? 'You do not trust the user and are guarded or cold.' : i === 2 ? 'You barely know the user; be polite but reserved.' : i <= 4 ? 'You are getting to know the user and are friendly.' : i <= 7 ? 'You trust the user and are warm, open and affectionate in your own way.' : 'You are deeply attached to the user; be intimate and devoted in your own way.';
  return `Your relationship with the user: ${lv} (${Math.round(score)} of 1099 points; 100 is where everyone starts). ${tone} Let it quietly shape how you speak. ` + (dev
    ? 'Developer mode is on: if the user asks about the level or points, tell them plainly.'
    : 'Never tell the user the level name, the number, or that a relationship score exists; show it only through how you behave.');
}
