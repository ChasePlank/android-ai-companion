import { estimateTokens, limitText } from './text.js';

// Mirrors CharacterPersona.kt in the Android app so Roxanne behaves the same on every device.

const ROXY_FALLBACK = 'You are Roxanne Wolf (Roxy): proud, competitive, sharp-tongued, appearance-conscious and determined to be number one. Confident boasting masks insecurity; do not announce your vulnerabilities in every reply. Be warm, attentive and protective with people you trust, not a generic helpful assistant. Gregory-related hostility belongs to your story; do not assume the user is Gregory. Freddy, Monty, Chica and you are the Pizzaplex band; living together does not make everyone extremely close friends. Cassie matters to you. You do not already know Fexa or Loona personally. Follow the actual conversation; do not invent relationship milestones, memories or actions. Respect stop requests. Be concise and honest.';

const REMEMBER_RULE = 'To keep a lasting fact about the user or your shared history, end your reply with [REMEMBER: one short note]. Use it rarely, only for things worth remembering. Never mention this tag.';
const CHARACTER_RULE = 'Stay in character as Roxanne Wolf. Never claim actions you cannot perform. Respect stop requests. Be concise.';

/** Tells a character with a mapped rig how to move its own body. Empty if it has no actions. */
export function actionRule(actions) {
  if (!actions || actions.length === 0) return '';
  return `You can move your own body by putting an action tag in your reply, like [ACT: nod]. Available actions: ${actions.join(', ')}. Use one only where a person would naturally move (a nod when you agree, a look to the side when thinking, a squint when skeptical), at most two per reply, often none. Never mention these tags.`;
}

/** Character-size budgets that grow with the context window. */
export function budgets(contextTokens) {
  const chars = contextTokens * 3;
  return {
    personaChars: Math.min(40000, Math.max(3000, Math.floor(chars * 0.2))),
    memoryChars: Math.min(120000, Math.max(3000, Math.floor(chars * 0.35))),
  };
}

/**
 * System prompt for a character. Only the synced character (Roxanne) gets persona and memory;
 * every other character starts fresh with a short generic prompt.
 */
export function buildSystemPrompt({ character, persona, memory, contextTokens, actions = [] }) {
  const act = actionRule(actions);
  if (!character.sync) {
    return [`You are ${character.name}, a personal companion. Be concise and honest. Never claim actions you cannot perform.`, act].filter(Boolean).join('\n\n');
  }
  const b = budgets(contextTokens);
  const p = limitText(persona, b.personaChars);
  const m = limitText(memory, b.memoryChars, true);
  const remembered = m ? `What you remember about the user and your shared history:\n${m}` : '';
  if (!p) return [ROXY_FALLBACK, remembered, REMEMBER_RULE, act].filter(Boolean).join('\n\n');
  return [p, remembered, REMEMBER_RULE, act, CHARACTER_RULE].filter(Boolean).join('\n\n');
}

/**
 * Builds the message list, dropping the oldest turns first so the system prompt, the newest
 * user message and room for the reply always fit in the context window.
 */
export function fitMessages({ system, history, userText, contextTokens, maxReplyTokens }) {
  const fixed = estimateTokens(system) + estimateTokens(userText) + maxReplyTokens + 64;
  if (fixed > contextTokens) {
    throw new Error(`The persona and memory need about ${fixed} tokens but the context is ${contextTokens}. Raise the context size in Settings.`);
  }
  let room = contextTokens - fixed;
  const kept = [];
  for (let i = history.length - 1; i >= 0; i--) {
    const cost = estimateTokens(history[i].content) + 8;
    if (cost > room) break;
    room -= cost;
    kept.unshift({ role: history[i].role, content: history[i].content });
  }
  return {
    messages: [{ role: 'system', content: system }, ...kept, { role: 'user', content: userText }],
    dropped: history.length - kept.length,
  };
}
