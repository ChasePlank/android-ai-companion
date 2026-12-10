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
/** Character budgets for the persona and memory blocks, scaled to the model's context window.
 *  About 55% of the window goes to the system prompt (~3.3 characters per token); the rest is for history and the reply.
 *  The old fixed 5500 limits remain the floor, so small windows behave as before. */
export function limitsForContext(numCtx) {
  const n = Number(numCtx);
  if (!Number.isFinite(n) || n <= 0) return { persona: PERSONA_LIMIT, memory: MEMORY_LIMIT };
  const total = Math.floor(n * 0.55 * 3.3);
  const persona = Math.max(PERSONA_LIMIT, Math.min(20000, Math.floor(total * 0.2)));
  return { persona, memory: Math.max(MEMORY_LIMIT, total - persona) };
}

export function buildSystemPrompt({ persona, memory, controlHelp = '', numCtx, name = 'Roxanne Wolf', memoryRule = true }) {
  const lim = limitsForContext(numCtx);
  const p = fitBlock(persona, lim.persona);
  const m = fitBlock(memory, lim.memory, true);
  if (!p) return FALLBACK_PERSONA + (controlHelp ? '\n\n' + controlHelp : '');
  const parts = [p];
  if (m) parts.push('What you remember about the user and your shared history:\n' + m);
  if (memoryRule) parts.push(MEMORY_RULE);
  if (controlHelp) parts.push(controlHelp);
  parts.push(`Stay in character as ${name}. Never claim computer actions you cannot perform. Respect stop requests. Be concise.`);
  return parts.join('\n\n');
}
