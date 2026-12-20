// Moods: every character has a baseline temperament (from her personality) and a current mood that drifts. Two numbers carry it:
// valence (-1 unhappy .. +1 happy) and energy (-1 drained .. +1 wound up). The mood moves with how the player talks to her, long silences,
// and the time of day, then eases back toward her baseline. It colours tone only. It never touches the relationship score, and it does not
// move during roleplay (a story insult is not a real one). Labels and the prompt are generated from the two numbers.

export const MOODS = {
  happy: [0.7, 0.3, 'warm, upbeat, quick to laugh'], excited: [0.6, 0.8, 'fast, eager, lots of energy, exclamation-prone'],
  playful: [0.5, 0.5, 'teasing, jokey, mischievous'], affectionate: [0.7, -0.1, 'soft, caring, a little tender'],
  content: [0.4, -0.2, 'relaxed and easy, in no hurry'], calm: [0.1, -0.4, 'quiet, steady, unbothered'],
  curious: [0.2, 0.4, 'interested, wants to hear more'], smug: [0.4, 0.3, 'pleased with herself, a bit boastful'],
  even: [0, 0, 'ordinary, neither up nor down'], tired: [-0.1, -0.8, 'low energy, short replies, a little yawny'],
  bored: [-0.3, -0.4, 'flat, easily distracted, wants something to happen'], lonely: [-0.5, -0.3, 'a bit wistful, glad you are here, misses you'],
  sad: [-0.7, -0.4, 'subdued and quiet, needs gentleness'], anxious: [-0.4, 0.5, 'restless, worries out loud'],
  annoyed: [-0.5, 0.4, 'curt, sarcastic, short patience'], angry: [-0.8, 0.8, 'sharp and heated, but never cruel'],
};
export const DEFAULT_BASE = { v: 0.15, e: 0.1, vol: 1 };
const clamp = (x, lo = -1, hi = 1) => Math.min(hi, Math.max(lo, x));
const HALF_LIFE_H = 3;

/** A baseline as the personality describes it: a mood name, or { valence, energy }, plus volatility (0.3 steady .. 2 dramatic). */
export function resolveBase(b) {
  const base = { ...DEFAULT_BASE };
  if (!b || typeof b !== 'object') return base;
  const named = typeof b.baseline === 'string' ? MOODS[b.baseline.trim().toLowerCase()] : null;
  if (named) { base.v = named[0]; base.e = named[1]; }
  else if (b.baseline && typeof b.baseline === 'object') { if (Number.isFinite(+b.baseline.valence)) base.v = clamp(+b.baseline.valence); if (Number.isFinite(+b.baseline.energy)) base.e = clamp(+b.baseline.energy); }
  if (Number.isFinite(+b.volatility)) base.vol = clamp(+b.volatility, 0.3, 2);
  return base;
}

export function label(v, e) {
  let best = 'even', d = Infinity;
  for (const [name, [mv, me]] of Object.entries(MOODS)) { const x = (mv - v) ** 2 + (me - e) ** 2; if (x < d) { d = x; best = name; } }
  return best;
}
export const strength = (v, e) => { const m = Math.hypot(v, e); return m < 0.35 ? 'slightly' : m < 0.7 ? 'quite' : 'very'; };
export const emptyMood = (base = DEFAULT_BASE, now = Date.now()) => ({ v: base.v, e: base.e, t: now, label: label(base.v, base.e) });

// Time of day nudges the resting energy: sleepy at night, brighter by day.
const hourEnergy = (h) => (h < 6 ? -0.5 : h < 9 ? -0.1 : h < 18 ? 0.1 : h < 22 ? 0 : -0.3);

const has = (t, words) => words.some((w) => t.includes(w));
const STRONG_POS = ['love you', 'miss you', 'proud of you', 'you are amazing', "you're amazing", 'the best', 'beautiful', 'so pretty', 'so cute', 'thank you', 'thanks', 'you rock', 'you are awesome', "you're awesome", 'haha', 'lol', 'lmao', '\u2764', '\u{1F60A}', '\u{1F602}', '\u{1F970}'];
const MILD_POS = ['nice', 'cool', 'great', 'good ', 'glad', 'fun', 'happy', 'awesome', 'congrats'];
const STRONG_NEG = ['hate you', 'stupid', 'idiot', 'shut up', 'ugly', 'worthless', 'useless', 'annoying', 'go away', 'dumb', 'trash', 'loser', 'pathetic'];
const MILD_NEG = ['boring', 'whatever', 'meh', 'ugh', 'sucks', 'bad ', 'wrong', 'disappointed'];
const SAD = ['i am sad', "i'm sad", 'depressed', 'i feel down', 'i cried', 'lonely', 'rough day', 'bad day', 'stressed'];

/** How one player message moves the mood: { dv, de } before volatility. */
export function nudge(text) {
  const raw = String(text ?? ''), t = ` ${raw.toLowerCase()} `; let dv = 0, de = 0;
  const hits = Math.min(2, STRONG_NEG.filter((w) => t.includes(w)).length); // a pile-on hurts more than one word
  if (hits) { dv -= 0.45 * hits; de += 0.2 * hits; }
  if (has(t, MILD_NEG)) { dv -= 0.15; de += 0.05; }
  if (has(t, STRONG_POS)) { dv += 0.25; de += 0.1; }
  if (has(t, MILD_POS)) { dv += 0.1; }
  if (has(t, SAD)) { dv -= 0.1; de -= 0.1; } // she feels for you
  const bang = (raw.match(/!/g) ?? []).length; de += Math.min(0.3, bang * 0.08) + (/\b[A-Z]{4,}\b/.test(raw) ? 0.1 : 0);
  if (/^\s*(ok|k|fine|sure|hm+|idk)\W*$/i.test(raw)) { dv -= 0.05; de -= 0.05; }
  return { dv, de };
}

/**
 * Move a mood forward to `now` and apply one player message. Pure.
 * `base` from resolveBase. `frozen` (roleplay) skips the message and the silence effect but still lets time pass.
 */
export function update(prev, text, now = Date.now(), base = DEFAULT_BASE, frozen = false) {
  const s = { ...emptyMood(base, now), ...(prev ?? {}) };
  const hours = Math.max(0, (now - (s.t || now)) / 3600000);
  const hour = new Date(now).getHours();
  const tv = base.v, te = clamp(base.e + hourEnergy(hour));
  const k = 1 - 0.5 ** (hours / HALF_LIFE_H);       // how far back toward her baseline she has drifted
  let v = s.v + (tv - s.v) * k, e = s.e + (te - s.e) * k;
  if (!frozen && text != null) {
    if (hours > 8) v -= 0.3 * Math.min(1, (hours - 8) / 24) * base.vol; // she noticed you were gone
    const { dv, de } = nudge(text); v += dv * base.vol; e += de * base.vol;
  }
  v = clamp(v); e = clamp(e);
  return { v: Math.round(v * 1000) / 1000, e: Math.round(e * 1000) / 1000, t: now, label: label(v, e) };
}

/** The mood as prompt text for the model. */
export function moodPrompt(m) {
  if (!m) return '';
  const l = label(m.v, m.e), [, , tip] = MOODS[l];
  return `Your current mood: ${strength(m.v, m.e)} ${l} (${tip}). Let it colour your tone, how long you reply and how patient you are, in your own personality's way. Never announce it like a status report; mention it only if it comes up naturally. A bad mood makes you curt or sulky, never cruel, and it eases as the conversation does.`;
}

/** Voice engines only know a few moods. */
export const voiceMood = (l) => (l === 'angry' || l === 'annoyed' ? 'angry' : 'calm');
