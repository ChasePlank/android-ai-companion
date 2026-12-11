// The small community the characters form. Pure data and rules; server/community.js runs the conversations.
//   closeness (0..1) is how well two characters know each other. Characters who know each other in their own stories start high;
//   strangers start low and grow familiar a little with every conversation they have, up to a ceiling.
//   closeness decides (a) how much a character will say about the user to the other, and (b) how much weight the other gives it.

export const ROSTER = {
  Roxanne: { story: 'Five Nights at Freddy\'s: Security Breach', about: 'a proud, competitive, sharp-tongued wolf animatronic who wants to be number one' },
  'Glamrock Chica': { story: 'Five Nights at Freddy\'s: Security Breach', about: 'a cheerful, warm, food-loving chicken animatronic and performer' },
  Fredina: { story: 'the Five Nights in Anime style cast', about: 'the bear, the leader of her group of friends: confident and protective' },
  Chiku: { story: 'the Five Nights in Anime style cast', about: 'the chicken of the group: bubbly and fond of food' },
  Bonfie: { story: 'the Five Nights in Anime style cast', about: 'the bunny of the group: shy but talented with music' },
  Marie: { story: 'the Five Nights in Anime style cast', about: 'the puppet of the group: quiet, watchful and caring' },
  Fexa: { story: 'the Five Nights in Anime style cast', about: 'the fox of the group: bold, energetic and a little reckless' },
  Loona: { story: 'Helluva Boss', about: 'a sarcastic, guarded hellhound who hides how much she cares' },
  'Diane Foxington': { story: 'The Bad Guys', about: 'a poised, elegant fox, a retired master thief who now does good' },
};

// Groups who know each other well in their own stories.
export const KNOWN_GROUPS = [
  { members: ['Fredina', 'Chiku', 'Bonfie', 'Marie', 'Fexa'], closeness: 0.9 },
  { members: ['Roxanne', 'Glamrock Chica'], closeness: 0.75 },
];
export const STRANGER = 0.1, LEARNED_CAP = 0.45, LEARN_STEP = 0.03;

export const pairKey = (a, b) => [a, b].sort().join('|');
export const baseCloseness = (a, b) => { let c = STRANGER; for (const g of KNOWN_GROUPS) if (g.members.includes(a) && g.members.includes(b)) c = Math.max(c, g.closeness); return a === b ? 1 : c; };
/** Canon closeness, plus whatever they have learned of each other since (strangers stop at LEARNED_CAP; friends can grow to 1). */
export function closeness(familiarity, a, b) {
  const base = baseCloseness(a, b); const learned = Number(familiarity?.[pairKey(a, b)] ?? 0);
  return base >= 0.7 ? Math.min(1, base + learned * 0.2) : Math.min(LEARNED_CAP, base + learned);
}
export const sharing = (c) => (c >= 0.7 ? 'high' : c >= 0.3 ? 'some' : 'little');
export const weightWord = (c) => (c >= 0.7 ? 'your close friend' : c >= 0.3 ? 'your friend' : 'someone you barely know');

/** Picks two characters to talk, favouring those who know each other (squared) but never excluding strangers. */
export function pickPair(names, familiarity, last, rnd = Math.random) {
  const pairs = []; for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) pairs.push([names[i], names[j]]);
  const ws = pairs.map(([a, b]) => (pairKey(a, b) === last ? 0.05 : 0.05 + closeness(familiarity, a, b) ** 2));
  let r = rnd() * ws.reduce((x, y) => x + y, 0); for (let i = 0; i < pairs.length; i++) { r -= ws[i]; if (r <= 0) return pairs[i]; }
  return pairs.at(-1) ?? null;
}

const treated = (n, sent) => (sent === 'mean' ? ` Lately the user has been unkind to ${n}.` : sent === 'kind' ? ` Lately the user has been kind to ${n}.` : '');
// Everyone may mention the user; how much they say depends on how well they know each other.
const rule = (a, b, c, sent) => ({
  high: `${a} knows ${b} well and tells ${b} fairly openly what the user and ${a} have been talking about lately, how ${a} feels about the user and how the user has treated ${a}. Keep exact words, names and addresses private.${treated(a, sent)}`,
  some: `${a} knows ${b} a little and shares the general topics ${a} and the user talk about and a hint of how things are going, without much detail.${treated(a, sent)}`,
  little: `${a} hardly knows ${b}, so ${a} only mentions the user in passing, in one vague phrase (for example the general mood), with no details.`,
}[sharing(c)]);

// When what one was told differs from their own experience, nothing is thrown away: they say so, and both keep both sides.
const both = (me, other, x) => (x ? `${other} once told ${me} the user had been ${x.told === 'mean' ? 'unkind' : 'kind'}, but ${me} has found the user ${x.found === 'mean' ? 'unkind' : 'kind'}. ${me} says so to ${other} and tells ${other} how it really went; neither takes back what they said, and both remember both sides.` : '');

export function conversationPrompt({ a, b, c, digestA, digestB, personaA, personaB, sentA = null, sentB = null, contrastA = null, contrastB = null }) {
  const info = (n) => `${n} (${ROSTER[n]?.story ?? 'unknown'}): ${ROSTER[n]?.about ?? 'a companion character'}.`;
  const know = c >= 0.7 ? `${a} and ${b} know each other very well from their own story` : c >= 0.3 ? `${a} and ${b} have gotten to know each other a bit` : `${a} and ${b} barely know each other`;
  return [
    `You write a short private chat between two characters of a companion app while the user is away. Both are companions of the same user. ${know}.`,
    info(a), personaA ? `More about ${a}: ${personaA.replace(/\s+/g, ' ').slice(0, 700)}` : '', info(b), personaB ? `More about ${b}: ${personaB.replace(/\s+/g, ' ').slice(0, 700)}` : '',
    rule(a, b, c, sentA), rule(b, a, c, sentB), both(a, b, contrastA), both(b, a, contrastB),
    digestA ? `What ${a} knows about the user (general): ${digestA}` : '', digestB ? `What ${b} knows about the user (general): ${digestB}` : '',
    `Write exactly 4 lines, alternating, starting with ${a}, each in the form "Name: what they say". One or two sentences per line, in each character's own voice. They may react to and influence each other's opinions. No narration, no tags, no emojis.`,
  ].filter(Boolean).join('\n');
}

/** Turns the model's script into [{ who, text }]. Only the two named speakers; lines are cleaned and capped. */
export function parseScript(text, a, b) {
  const out = [];
  for (const line of String(text ?? '').split(/\n+/)) {
    const m = /^\s*[*_]*([A-Za-z][A-Za-z .'-]{1,30}?)[*_]*\s*:\s*(.+)$/.exec(line); if (!m) continue;
    const who = [a, b].find((n) => n.toLowerCase() === m[1].trim().toLowerCase() || n.split(' ')[0].toLowerCase() === m[1].trim().toLowerCase()); if (!who) continue;
    const t = m[2].replace(/\[[^\]]*\]/g, '').replace(/\*+/g, '').replace(/\s+/g, ' ').trim().slice(0, 300); if (t) out.push({ who, text: t });
    if (out.length >= 6) break;
  }
  return out.length >= 2 ? out : [];
}

/** What a character is told about the community, to add to its system prompt. */
export function communityPrompt({ name, heard = [], familiarity = {}, available = [] }) {
  const known = available.filter((n) => n !== name && closeness(familiarity, name, n) >= 0.3).map((n) => ({ n, c: closeness(familiarity, name, n) }));
  const lines = [];
  if (known.length) lines.push('The other characters in this app, whom you know: ' + known.map(({ n, c }) => `${n} (${c >= 0.7 ? 'you know her very well' : 'you have gotten to know her'}; ${ROSTER[n]?.about ?? 'a companion'})`).join('; ') + '.');
  const recent = heard.filter((h) => h.w >= 0.15).slice(-5);
  if (recent.length) lines.push('Things the others have told you when the user was away. This is hearsay: let it quietly colour how you see the user, never quote it, and never reveal it as a secret: ' + recent.map((h) => `${weightWord(h.w)} ${h.from} said: "${h.text}"${h.sent && h.mine && h.sent !== h.mine ? ` (but with you the user has been ${h.mine === 'mean' ? 'unkind' : 'kind'}; keep both in mind)` : ''}`).join(' | '));
  return lines.join('\n');
}
