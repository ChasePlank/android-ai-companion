// How normal (non-roleplay) chat should feel: a friend texting, not an assistant. Models love to end every reply with "how can I help?" or
// "what do you want to talk about?"; that is switched off by the prompt AND by a check on the reply, because small local models ignore prompts.
// No message limit exists anywhere: only the model's own context window bounds how much she sees at once.

export const STYLE = 'CONVERSATION STYLE: Talk like a close friend texting, not an assistant. React to what they said, share your own take, a related thought, a short story or something from your own world, tease a little. Most replies are statements and end WITHOUT a question. Never ask "how can I help", "what do you want to talk about", "what\'s on your mind" or "anything else?", never offer help nobody asked for, and never end on a stock check-in. Ask a question only when you are truly curious, and not in most messages. If they send something short ("ok", "lol", "hm"), answer in kind or carry the thread yourself instead of quizzing them. Let replies be as short or long as feels natural.';

const GENERIC = /\b(how (?:can|may|could) i (?:help|assist)|what(?:'s| is) on your mind|what (?:do|would) you (?:want|wanna|like) to (?:talk|chat|discuss)|anything (?:else )?(?:i can|you(?:'d| would)? (?:like|want))|is there anything|what can i do for you|how (?:are|is) you(?:r day)? (?:doing|feeling|going) today|how'?s your day)\b/i;
const strip = (s) => String(s).replace(/[\s"'”’)*_~\u{1F300}-\u{1FAFF}\u2600-\u27BF]+$/gu, '');
export const asks = (text) => strip(text).endsWith('?');
/** Split into sentences, keeping their punctuation. */
const sentences = (t) => String(t).match(/[^.!?\n]+[.!?]*["'”’)*_~]*\s*|\n+/g) ?? [String(t)];

/** Extra prompt text: the style, plus a reminder when she has been asking. `recent` = her last replies, oldest first. */
export function stylePrompt(recent = []) {
  const last = recent.slice(-2);
  return STYLE + (last.some(asks) ? ' You asked a question recently, so do not ask one in this reply.' : '');
}

/** Drop a trailing question that is a stock check-in, or that comes right after she already asked one. Never empties the reply. */
export function tidy(reply, recent = []) {
  const parts = sentences(String(reply).trimEnd()); let i = parts.length - 1;
  while (i >= 0 && !parts[i].trim()) i--;
  if (i < 1 || !asks(parts[i])) return reply;
  const stock = GENERIC.test(parts[i]), repeated = recent.slice(-2).some(asks);
  if (!stock && !repeated) return reply;
  const kept = parts.slice(0, i).join('').trimEnd();
  return kept && /[a-z0-9]/i.test(kept) ? kept : reply;
}
