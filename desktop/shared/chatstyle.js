// How normal (non-roleplay) chat should feel: a friend texting, not an assistant. Models love to end every reply with "how can I help?" or
// "what do you want to talk about?"; that is switched off by the prompt AND by a check on the reply, because small local models ignore prompts.
// No message limit exists anywhere: only the model's own context window bounds how much she sees at once.

export const STYLE = 'CONVERSATION STYLE: Talk like a close friend texting, not an assistant. React to what they said, share your own take, a related thought, a short story or something from your own world, tease a little. Most replies are statements and end WITHOUT a question. Never ask "how can I help", "what do you want to talk about", "what\'s on your mind" or "anything else?", never offer help nobody asked for, and never end on a stock check-in. Ask a question only when you are truly curious, and not in most messages. If they send something short ("ok", "lol", "hm"), answer in kind or carry the thread yourself instead of quizzing them. Never ask something they have already answered, and never restate their answer back to them before moving on: take it as known and respond to it with something new. Let replies be as short or long as feels natural.';

const GENERIC = /\b(how (?:can|may|could) i (?:help|assist)|what(?:'s| is) on your mind|what (?:do|would) you (?:want|wanna|like) to (?:talk|chat|discuss)|anything (?:else )?(?:i can|you(?:'d| would)? (?:like|want))|is there anything|what can i do for you|how (?:are|is) you(?:r day)? (?:doing|feeling|going) today|how'?s your day)\b/i;
const strip = (s) => String(s).replace(/[\s"'”’)*_~\u{1F300}-\u{1FAFF}\u2600-\u27BF]+$/gu, '');
export const asks = (text) => strip(text).endsWith('?');
/** Split into sentences, keeping their punctuation. */
const sentences = (t) => String(t).match(/[^.!?\n]+[.!?]*["'”’)*_~]*\s*|\n+/g) ?? [String(t)];

const STOP = new Set('the and you your are was were for with that this have has had not but what when where who how why can could would should did does about just like get got its it\'s you\'re i\'m dont don\'t really very been into from they them then than there here out all any some one'.split(' '));
const words = (t) => new Set(String(t).toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)));
export function similarity(a, b) { const x = words(a), y = words(b); if (!x.size || !y.size) return 0; let n = 0; for (const w of x) if (y.has(w)) n++; return n / (x.size + y.size - n); }
const questionsIn = (t) => sentences(t).map((q) => q.trim()).filter((q) => asks(q));
export const COMPLAINT = /\b(?:i(?:'ve| have)?\s+(?:(?:just|already)\s+(?:answered|told you|said|mentioned)|answered (?:that|it|this)|told you (?:that|already))|you(?:'ve| have)?\s+already\s+(?:asked|said|told)|(?:stop|quit)\s+(?:asking|repeating)|you(?:'re| are)\s+(?:repeating|looping)|same question|asked (?:me )?that (?:already|before))\b/i;
const NUDGE = 'Your draft repeats a question or an earlier reply, and the user has already answered. Do not repeat or rephrase their answer. Take it as known, react to it in your own words in a sentence or two, then add something new (a thought, a story, another topic). Do not end with a question.';
export const LOOP_NUDGE = NUDGE;
const FALLBACKS = ['Right, you already told me. Got it.', 'Okay, noted. I will stop going in circles.', 'Yep, you said that. Moving on.'];

/** True when the reply asks a question she already asked (even reworded), or is nearly the same as one of her last replies. */
export function repeats(reply, recent = []) {
  const qs = questionsIn(reply).slice(-1);
  return recent.slice(-4).some((r) => similarity(reply, r) >= 0.7 || qs.some((q) => questionsIn(r).some((o) => similarity(q, o) >= 0.5)));
}

/** Extra prompt text: the style, a reminder when she has been asking, her recent questions (never to be asked again) and what to do when the user says they already answered. */
export function stylePrompt(recent = [], user = '') {
  let out = STYLE + (recent.slice(-2).some(asks) ? ' You asked a question recently, so do not ask one in this reply.' : '');
  const asked = recent.slice(-4).flatMap(questionsIn).slice(-4);
  if (asked.length) out += ` Questions you already asked, which must not come back even reworded: ${asked.map((q) => `"${q.slice(0, 120)}"`).join(' ')}`;
  if (COMPLAINT.test(user)) out += ' The user is telling you they already answered, or that you are repeating yourself. Believe them: do not ask it again, do not repeat or rephrase their answer back to them, at most a two-word sorry, then say something new.';
  return out;
}

/** Drop a trailing question that is a stock check-in, that comes right after she already asked one, or that she already asked. Never empties the reply;
 *  a reply that is only a repeated question becomes a short acknowledgement. */
export function tidy(reply, recent = []) {
  const parts = sentences(String(reply).trimEnd()); let i = parts.length - 1;
  while (i >= 0 && !parts[i].trim()) i--;
  if (i < 0 || !asks(parts[i])) return reply;
  const stock = GENERIC.test(parts[i]), consecutive = recent.slice(-2).some(asks), again = recent.slice(-4).some((r) => questionsIn(r).some((o) => similarity(parts[i], o) >= 0.5));
  if (i < 1) return again ? FALLBACKS[String(reply).length % FALLBACKS.length] : reply;
  if (!stock && !consecutive && !again) return reply;
  const kept = parts.slice(0, i).join('').trimEnd();
  return kept && /[a-z0-9]/i.test(kept) ? kept : reply;
}
