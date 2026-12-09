// Port of RoxanneMemory.process(): only model replies change memory; there is no user editing path.

export const REMEMBER = /\[REMEMBER:\s*([^\]\n]{3,300})\]/g;

/** Returns up to 3 distinct, whitespace-normalised notes from [REMEMBER: ...] tags. */
export function extractNotes(reply) {
  const notes = [];
  for (const m of String(reply).matchAll(REMEMBER)) {
    const n = m[1].trim().replace(/\s+/g, ' ');
    if (!notes.includes(n)) notes.push(n);
  }
  return notes.slice(0, 3);
}

export function stripRemember(reply) {
  return String(reply).replace(REMEMBER, '').replace(/[ \t]+\n/g, '\n').trim();
}

/** Appends notes not already present. Returns { text, added }. */
export function mergeNotes(existing, notes) {
  const fresh = notes.filter((n) => !existing.includes(n));
  if (!fresh.length) return { text: existing, added: [] };
  const sep = existing === '' || existing.endsWith('\n') ? '' : '\n';
  return { text: existing + sep + fresh.map((n) => `- ${n}`).join('\n') + '\n', added: fresh };
}
