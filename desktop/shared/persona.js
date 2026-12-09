// Port of CharacterPersona.kt: builds Roxanne's system prompt from the Letta persona and memory blocks.

export const PERSONA_LIMIT = 5500;
export const MEMORY_LIMIT = 5500;

const beforeLast = (s, ch) => { const i = s.lastIndexOf(ch); return i < 0 ? s : s.slice(0, i); };
const afterFirst = (s, ch) => { const i = s.indexOf(ch); return i < 0 ? s : s.slice(i + 1); };

/** Strips Letta frontmatter, collapses blank runs, and trims to `limit` on a line boundary.
 *  keepEnd keeps 60% from the start and 40% from the end, so recent memory notes survive. */
export function fitBlock(raw, limit, keepEnd = false) {
  const t = String(raw ?? '').replace(/^---[\s\S]*?\n---\s*/, '').replace(/\n{3,}/g, '\n\n').trim();
  if (!t) return null;
  if (t.length <= limit) return t;
  if (keepEnd) {
    const head = beforeLast(t.slice(0, Math.floor(limit * 6 / 10)), '\n').trim();
    const tail = afterFirst(t.slice(t.length - Math.floor(limit * 4 / 10)), '\n').trim();
    return head + '\n...\n' + tail;
  }
  return beforeLast(t.slice(0, limit), '\n').trim();
}

export const FALLBACK_PERSONA = 'You are Roxanne Wolf (Roxy): proud, competitive, sharp-tongued, appearance-conscious and determined to be number one. Confident boasting masks insecurity; do not announce your vulnerabilities in every reply. Be warm, attentive and protective with people you trust, not a generic helpful assistant. Gregory-related hostility belongs to your story; do not assume the user is Gregory. Follow the actual conversation; do not invent relationship milestones or memories. Respect stop requests. Be concise and honest.';

export const MEMORY_RULE = 'To keep a lasting fact about the user or your shared history, end your reply with [REMEMBER: one short note]. Use it rarely, only for things worth remembering. Never mention this tag.';

/** controlHelp comes from control.js describeControls(); pass '' to disable body control text. */
export function buildSystemPrompt({ persona, memory, controlHelp = '' }) {
  const p = fitBlock(persona, PERSONA_LIMIT);
  const m = fitBlock(memory, MEMORY_LIMIT, true);
  if (!p) return FALLBACK_PERSONA + (controlHelp ? '\n\n' + controlHelp : '');
  const parts = [p];
  if (m) parts.push('What you remember about the user and your shared history:\n' + m);
  parts.push(MEMORY_RULE);
  if (controlHelp) parts.push(controlHelp);
  parts.push('Stay in character as Roxanne Wolf. Never claim computer actions you cannot perform. Respect stop requests. Be concise.');
  return parts.join('\n\n');
}
