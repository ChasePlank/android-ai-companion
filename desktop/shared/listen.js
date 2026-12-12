// What the characters learn when the user lets them listen: short, durable details about the user. Audio is never kept, only these lines.
export const MAX_DETAILS = 80;
export const DETAILS_SYSTEM = [
  'You read a short transcript of what a user said aloud near their computer. List only durable facts about the USER that a companion would remember (name, people, pets, work, hobbies, plans, likes, dislikes, routines).',
  'Ignore small talk, TV, films, music, news, podcasts, characters in a show, other people talking to each other, and anything that is not clearly the user speaking about themselves in the first person. When unsure, output NONE. Never record passwords, card or ID numbers, addresses, health conditions, or anything about children.',
  'Output at most 3 lines, each starting with "- " and under 120 characters. If there is nothing worth keeping, output exactly: NONE',
].join(' ');

/** Turns the model's reply into clean detail lines. */
export function parseDetails(text) {
  const out = [];
  for (const line of String(text ?? '').split(/\n+/)) {
    const m = /^\s*[-*•]\s*(.+)$/.exec(line); if (!m) continue;
    const t = m[1].replace(/\s+/g, ' ').trim().slice(0, 120);
    if (t.length >= 6 && !/^none\b/i.test(t) && !/\b(password|passcode|ssn|social security|credit card|\d{9,})\b/i.test(t) && !out.includes(t)) out.push(t);
    if (out.length >= 3) break;
  }
  return out;
}

/** True when a transcript is worth sending to the model at all. */
export const worthKeeping = (t) => String(t ?? '').trim().split(/\s+/).filter(Boolean).length >= 5;

// A TV or a podcast talks about "he", "she", "they" and quotes; a person telling a companion about themselves says "I", "my", "me".
const FIRST = /\b(i|i'm|i've|i'll|i'd|my|me|myself|mine)\b/gi;
/** Cheap first filter: needs first-person speech, and not mostly someone else's story. */
export function looksLikeUser(t) {
  const s = String(t ?? ''); const words = s.split(/\s+/).filter(Boolean).length; const first = (s.match(FIRST) ?? []).length;
  const others = (s.match(/\b(he|she|they|him|her|them|his|their)\b/gi) ?? []).length;
  return first >= 1 && first >= others && words <= 120; // very long runs are usually a show, not a person
}
/** "addressed" mode: only what is said to a character by name. */
export const addressed = (t, names) => names.some((n) => new RegExp(`\\b${String(n).split(' ')[0].replace(/[^\w]/g, '')}\\b`, 'i').test(String(t ?? '')));

// Conversations with other people: both sides are kept for context. Labels: "Me" = the user (matched to their voiceprint), "Other" = a different voice, "Voice" = nobody could tell.
export const DIALOGUE_SYSTEM = [
  'You read a short transcript of speech picked up near a user\'s computer. "Me" is the user (identified by voice), "Other" is a different voice, "Voice" means the speaker is unknown. It is often the user talking with another person, on a call or in the room.',
  'Use the other side only to understand what the user means (for example Other: "how is your sister?" Me: "she moved to Denver" means the user has a sister who moved to Denver). List durable facts about the USER and about the people, pets and places in the user\'s life (names, relationships, work, plans, likes, dislikes, routines).',
  'If the other voice is clearly a TV, film, game, music, podcast or video rather than a person talking with the user, ignore that part. Do not record the other person\'s own private details as facts about the user. Never record passwords, card or ID numbers, addresses, health conditions, or anything about children.',
  'Output at most 4 lines, each starting with "- " and under 140 characters. If there is nothing worth keeping, output exactly: NONE',
].join(' ');
export const LABEL = { me: 'Me', other: 'Other', unknown: 'Voice' };
/** Lines [{ who, text }] -> the labelled dialogue the model reads. */
export const dialogueText = (lines) => lines.map((l) => `${LABEL[l.who] ?? 'Voice'}: ${String(l.text).replace(/\s+/g, ' ').trim()}`).join('\n').slice(-6000);
/** A stretch of dialogue is only worth reading when the user (or an unknown voice) said something real in it. */
export const worthReading = (lines) => lines.some((l) => l.who !== 'other' && String(l.text).trim().split(/\s+/).length >= 4);

export function detailsPrompt(details) {
  const d = String(details ?? '').trim(); if (!d) return '';
  return `Things you have picked up about the user from hearing them talk (you were listening because they allowed it). Use them naturally; do not announce that you were listening unless asked:\n${d.split('\n').slice(-30).join('\n')}`;
}
