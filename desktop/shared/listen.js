// What the characters learn when the user lets them listen: short, durable details about the user. Audio is never kept, only these lines.
export const MAX_DETAILS = 80;
export const DETAILS_SYSTEM = [
  'You read a short transcript of what a user said aloud near their computer. List only durable facts about the USER that a companion would remember (name, people, pets, work, hobbies, plans, likes, dislikes, routines).',
  'Ignore small talk, TV or music, other people talking to each other, and anything that is not clearly the user speaking about themselves. Never record passwords, card or ID numbers, addresses, health conditions, or anything about children.',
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

export function detailsPrompt(details) {
  const d = String(details ?? '').trim(); if (!d) return '';
  return `Things you have picked up about the user from hearing them talk (you were listening because they allowed it). Use them naturally; do not announce that you were listening unless asked:\n${d.split('\n').slice(-30).join('\n')}`;
}
