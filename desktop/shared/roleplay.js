// Roleplay mode, driven entirely by conversation (no menu). While it is on, nothing the user says moves the relationship score,
// in either direction. The player either tells the character the story and the start, or asks for one and accepts or turns it down.
// What is talked about is kept in ONE global roleplay memory that every character reads, so each of them leans toward what the player enjoys.
// Phases: off -> setup (waiting for the player's story) | proposing (the model has offered a story, waiting for yes / no) | resume (an earlier roleplay exists: continue or restart?) -> on -> off.
// When a roleplay stops it is kept as `last` (story + a short log) so the next one can continue it, and a recap can be asked for at any time.

export const PHASES = ['off', 'setup', 'proposing', 'resume', 'on'];
export const emptyRoleplay = () => ({ phase: 'off', story: '', proposal: '', since: 0, log: [], last: null });
export const LOG_MAX = 24;

const RP = String.raw`(?:role[- ]?play(?:ing)?|rp)`;
const ENTER = new RegExp(String.raw`\b(?:let'?s|lets|can we|could we|shall we|i want to|i wanna|i'?d like to|want to|wanna|start|begin|enter|turn on|switch to|go into|play)\b[^.!?\n]{0,40}\b${RP}\b`, 'i');
const EXIT = new RegExp(String.raw`\b(?:stop|end|exit|leave|quit|finish|turn off|no more|done with|back to normal|out of)\b[^.!?\n]{0,30}\b${RP}\b|\b${RP}\b[^.!?\n]{0,20}\b(?:over|off|ended|is done)\b|\b(?:end|exit) (?:the )?(?:story|scene)\b`, 'i');
const ASK_FOR_ONE = /\b(make|come up|think of|create|invent|suggest|propose|pick|choose|surprise me|your own|you decide|up to you|you choose|any story|something)\b/i;
const YES = /^\s*(?:yes|yeah|yep|yup|sure|ok(?:ay)?|accept(?:ed)?|sounds (?:good|great|fun|perfect)|that works|i like (?:it|that)|love it|let'?s (?:do|go|start)|go ahead|do it|perfect|great)\b/i;
const NO = /^\s*(?:no|nope|nah|deny|denied|decline|reject|not (?:really|that)|i don'?t (?:like|want)|something else|another|try again|different)\b/i;
const CONTINUE = /\b(?:continue|resume|carry on|keep going|pick (?:it )?up|go on|same (?:one|story)|the last one|where we left)\b/i;
const RESTART = /\b(?:restart|start (?:over|again|fresh|a new|new)|new (?:one|story)|fresh|from scratch|something (?:new|different)|different (?:one|story))\b|^\s*(?:no|nope|nah)\b/i;
const RECAP = /\b(?:recap|re-cap|summar(?:y|ise|ize)|catch me up|remind me|what (?:has|have|had) happened|what happened|where (?:are|were) we|what'?s (?:going on|happened))\b/i;
const MENTIONS_RP = new RegExp(String.raw`\b${RP}\b|\b(?:story|scene)\b`, 'i');
const CANCEL = /\b(?:never ?mind|cancel|forget it|forget the (?:story|roleplay|rp)|don'?t want to (?:role-?play|rp)|no roleplay|stop)\b/i;

/** What the message asks for, ignoring state: 'enter' | 'exit' | null. */
export function command(text) {
  const t = String(text ?? '');
  if (EXIT.test(t)) return 'exit';
  if (ENTER.test(t) || new RegExp(String.raw`^\s*${RP}\b`, 'i').test(t)) return 'enter';
  return null;
}

const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
// The story the player typed next to the request ("let's roleplay: you are a knight and I am ..."), or '' when there is none.
function inlineStory(text) {
  const m = /[:\u2014\u2013]\s*(.{20,})$/s.exec(String(text)) ?? /\b(?:where|in which|about|set in|story is|scenario is)\b\s*(.{20,})$/is.exec(String(text));
  return m ? clip(m[1], 1200) : '';
}

/**
 * Decide what one user message does to the roleplay state. Pure.
 * Returns { state, event, freeze } where `event` is one of
 * 'enter-own' | 'enter-ask' | 'enter-propose' | 'accepted' | 'denied' | 'revise' | 'own-story' | 'exit' | 'cancelled' | null and
 * `freeze` is true when this message must not touch the relationship (any message while roleplay is, or just was, in play).
 */
export function step(prev, text, now = Date.now()) {
  const s = { ...emptyRoleplay(), ...(prev ?? {}) }; const t = String(text ?? '');
  const was = s.phase !== 'off';
  const done = (event, patch = {}) => ({ state: { ...s, ...patch }, event, freeze: was || (patch.phase ?? s.phase) !== 'off' || event === 'exit' || event === 'recap' });
  const begin = (t2) => { // start a fresh story from the message: own story, a proposal, or ask what they want
    const own = inlineStory(t2);
    if (own) return done('enter-own', { phase: 'on', story: own, proposal: '', since: now, log: [] });
    if (ASK_FOR_ONE.test(t2)) return done('enter-propose', { phase: 'proposing', story: '', proposal: '', since: now, log: [] });
    return done('enter-ask', { phase: 'setup', story: '', proposal: '', since: now, log: [] });
  };
  const resumeLast = () => done('resumed', { phase: 'on', story: s.last.story, log: s.last.log ?? [], proposal: '', since: now });
  const recapOk = (s.phase === 'on' || s.phase === 'resume' || (s.last && MENTIONS_RP.test(t))) && RECAP.test(t) && !(s.phase === 'on' && command(t) === 'exit');
  if (s.phase === 'off') {
    if (command(t) === 'exit') return done(null);
    if (recapOk && s.last) return done('recap');
    if (s.last && CONTINUE.test(t) && MENTIONS_RP.test(t)) return resumeLast();
    if (command(t) !== 'enter') return done(null);
    if (s.last && !inlineStory(t)) return done('enter-resume', { phase: 'resume', since: now });
    return begin(t);
  }
  if (command(t) === 'exit' || (s.phase !== 'on' && CANCEL.test(t) && t.length < 80)) {
    if (s.phase === 'on') return done('exit', { phase: 'off', story: '', proposal: '', log: [], last: s.story ? { story: s.story, log: (s.log ?? []).slice(-LOG_MAX) } : s.last });
    return done('cancelled', { phase: 'off', story: '', proposal: '', log: [] });
  }
  if (recapOk) return done('recap');
  if (s.phase === 'resume') {
    if (inlineStory(t) || (command(t) === 'enter' && ASK_FOR_ONE.test(t))) return begin(t);
    if (CONTINUE.test(t) || YES.test(t)) return resumeLast();
    if (RESTART.test(t)) return ASK_FOR_ONE.test(t) ? begin(t) : done('enter-ask', { phase: 'setup', story: '', proposal: '', log: [] });
    return done('resume-ask');
  }
  if (s.phase === 'setup') {
    if (ASK_FOR_ONE.test(t) && t.length < 120) return done('enter-propose', { phase: 'proposing' });
    return done('own-story', { phase: 'on', story: clip(t, 1200), log: [] });
  }
  if (s.phase === 'proposing') {
    if (NO.test(t)) return done('denied', { proposal: '' });
    if (YES.test(t)) return done('accepted', { phase: 'on', story: s.proposal || 'the story the character just proposed', proposal: '', log: [] });
    return done('revise');
  }
  return done(null); // on: just roleplay
}

/** Keep a short log of the exchanges while the story is on, so a recap or a later "continue" has something to go on. */
export function recordTurn(state, user, reply) {
  if (state.phase !== 'on') return state;
  const log = [...(state.log ?? []), { u: clip(user, 160), a: clip(reply, 260) }].slice(-LOG_MAX);
  return { ...state, log };
}
const logText = (log, n = 16) => (log ?? []).slice(-n).map((e) => `User: ${e.u}\nYou: ${e.a}`).join('\n');

/** The reply to a proposal is the proposal: remember it so "yes" can start it. */
export function recordProposal(state, reply) { return state.phase === 'proposing' ? { ...state, proposal: clip(reply, 1200) } : state; }

/** Extra system-prompt text for the current phase and event. */
export function roleplayPrompt(state, event) {
  const lines = [];
  if (state.phase === 'on') {
    lines.push(`ROLEPLAY MODE is ON. You and the user are acting out a story together. The story and its start: ${state.story}`,
      'Stay inside the story and answer as your character in it, in the world of the story. Do not leave the story unless the user asks to stop. Keep your own personality; do not become someone else.',
      'Nothing said or done in the story changes how you really feel about the user: it is play. Do not treat story insults or story affection as real, and do not mention points or a relationship score.');
    if (event === 'enter-own' || event === 'own-story' || event === 'accepted') lines.push('Begin the story now, starting where the user set it. Write the opening scene and leave room for the user to act.');
  } else if (state.phase === 'setup') lines.push('The user just asked to roleplay without giving a story. In one or two warm sentences, ask if they already have a story idea and how it should start, or if they would like you to suggest one. Do not begin the story yet.');
  else if (state.phase === 'resume') {
    const prev = state.last;
    if (event === 'resume-ask') lines.push('The user did not say whether to continue the earlier roleplay or start a new one. Ask again briefly: continue the last one, or restart with a new story?');
    else lines.push(`The user wants to roleplay and you two already have an earlier roleplay that was stopped. Its story: ${prev?.story ?? ''}\nHow it ended up:\n${logText(prev?.log, 4)}\nIn a sentence or two, ask whether they want to continue that one or restart with a new story (they can also ask for a recap first). Do not begin yet.`);
  } else if (state.phase === 'proposing') {
    if (event === 'denied') lines.push('The user turned that story down. Offer a different one, with a clearly different premise, in a short paragraph (setting, who each of you is, how it starts), then ask if they want it.');
    else if (event === 'revise') lines.push('The user wants changes to your proposed story. Offer the revised version in a short paragraph and ask if they want it.');
    else lines.push('The user wants you to come up with a roleplay story. Propose ONE in a short paragraph (setting, who each of you is, how it starts), then ask if they want it or would like a different one. Do not begin the story yet.');
  }
  if (event === 'resumed') lines.push(`The earlier roleplay is being continued. Recent moments, for you to pick up from:\n${logText(state.log, 8)}\nGive a one or two sentence recap of where the story stands, then carry on the scene from where it stopped and leave room for the user to act.`);
  if (event === 'recap') {
    const src = state.phase === 'off' ? state.last : state;
    lines.push(`The user asked for a recap of the roleplay${state.phase === 'off' ? ' you stopped earlier' : ''}. Story: ${src?.story ?? ''}\nWhat happened so far:\n${logText(src?.log)}\nStep out of the scene and summarise it in a short paragraph: how it started, what happened, where things stand now.${state.phase === 'on' ? ' Then ask if they want to carry on, and wait for their answer.' : ' Then ask whether they want to continue it or restart. Do not resume the scene yet.'}`);
  }
  if (event === 'exit') lines.push('The user just ended the roleplay. Step out of the story in a sentence or two, as yourself, and carry on normally.');
  if (event === 'cancelled') lines.push('The user decided not to roleplay after all. Say that is fine in a sentence, and carry on normally.');
  if (state.phase === 'on' || event === 'exit') lines.push('You may save what the player seems to enjoy in roleplay (genres, tone, pace, style of reply, things they asked for or disliked) for every character to use later: add at most 2 tags like [RP-NOTE: prefers slow-burn mystery and short replies]. Keep them about the player\'s taste, not secrets or personal details. Do NOT use [REMEMBER: ...] during roleplay.');
  return lines.join('\n');
}

/** Shown to every character, in and out of roleplay. */
export function roleplayMemoryPrompt(memory) {
  const m = String(memory ?? '').trim(); if (!m) return '';
  return 'Roleplay tastes the player has shown across all characters (shared). Let them quietly shape how you write, especially in stories. Never quote or announce them:\n' + m.split('\n').slice(-40).join('\n').slice(-3000);
}

export const RP_NOTE = /\[RP-NOTE:\s*([^\]\n]{3,240})\]/g;
export function extractRpNotes(reply) { const out = []; for (const m of String(reply).matchAll(RP_NOTE)) { const n = m[1].trim().replace(/\s+/g, ' '); if (!out.includes(n)) out.push(n); } return out.slice(0, 2); }
export function stripRpNotes(reply) { return String(reply).replace(RP_NOTE, '').replace(/[ \t]+\n/g, '\n').trim(); }

/** Lines saved automatically from the player's own choices (the model's tags add to these). */
export function autoNotes(state, event, text) {
  if (event === 'enter-own' || event === 'own-story') return [`Player set their own story: ${clip(state.story, 160)}`];
  if (event === 'accepted') return [`Player accepted a proposed story: ${clip(state.story, 160)}`];
  if (event === 'denied') return ['Player turned down a story the character proposed'];
  if (event === 'revise') return [`Player asked to change the proposed story: ${clip(text, 140)}`];
  return [];
}
