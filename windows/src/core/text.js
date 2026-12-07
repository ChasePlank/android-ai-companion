// Text helpers shared by the main process, the renderer and the tests. No Node or DOM APIs here.

/** Conservative token estimate (about 3 characters per token). */
export const estimateTokens = (s) => Math.ceil((s ? s.length : 0) / 3);

const beforeLast = (s, ch) => { const i = s.lastIndexOf(ch); return i < 0 ? s : s.slice(0, i); };
const afterFirst = (s, ch) => { const i = s.indexOf(ch); return i < 0 ? s : s.slice(i + 1); };

/** Same cleanup the Android app applies to Roxanne's persona and memory files. */
export function stripFrontmatter(raw) {
  return String(raw ?? '').replace(/^---[\s\S]*?\n---\s*/, '').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Fit text into a character budget. keepEnd keeps 60% from the start and 40% from the end
 * (so recently appended memory notes survive); otherwise only the start is kept.
 */
export function limitText(text, limit, keepEnd = false) {
  if (!text) return '';
  if (text.length <= limit) return text;
  if (keepEnd) {
    const head = beforeLast(text.slice(0, Math.floor(limit * 6 / 10)), '\n').trim();
    const tail = afterFirst(text.slice(text.length - Math.floor(limit * 4 / 10)), '\n').trim();
    return `${head}\n...\n${tail}`;
  }
  return beforeLast(text.slice(0, limit), '\n').trim();
}

const REMEMBER = /\[REMEMBER:\s*([^\]\n]{3,300})\]/gi;

/** Pulls [REMEMBER: ...] notes out of a finished reply. Returns the clean reply and up to 3 notes. */
export function extractRemember(reply) {
  const notes = [...new Set([...reply.matchAll(REMEMBER)].map((m) => m[1].trim().replace(/\s+/g, ' ')))].slice(0, 3);
  const clean = reply.replace(REMEMBER, '').replace(/[ \t]+\n/g, '\n').trim();
  return { clean: clean || reply.trim(), notes };
}

/** Removes <think>...</think> blocks (and an unterminated trailing one) from a finished reply. */
export function stripThink(text) {
  return text.replace(/<think>[\s\S]*?<\/think>\s*/gi, '').replace(/<think>[\s\S]*$/i, '').trim();
}

const ACT = /\[ACT:\s*([A-Za-z_]{3,20})\s*\]/gi;

/** Pulls [ACT: name] avatar actions out of a reply. Returns the clean reply and up to 3 names. */
export function extractActions(reply) {
  const actions = [...reply.matchAll(ACT)].map((m) => m[1].toLowerCase()).slice(0, 3);
  return { clean: reply.replace(ACT, '').replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+\n/g, '\n').trim(), actions };
}

/** Final form of a model reply: no thinking, no action or memory tags. */
export function finalizeReply(raw) {
  const { clean: noActions, actions } = extractActions(stripThink(raw));
  const { clean, notes } = extractRemember(noActions);
  return { clean, notes, actions };
}

const OPENERS = ['<think>', '[remember:', '[act:'];

/**
 * Streaming filter. Feed it raw model text; it returns only what is safe to show or speak,
 * hiding <think> blocks and [REMEMBER: ...] tags even when they are split across chunks.
 */
export class StreamCleaner {
  constructor() { this.buf = ''; this.mode = 'text'; this.trimLead = false; this.actions = []; }

  /** Action names found since the last call, in order. */
  drainActions() { const a = this.actions; this.actions = []; return a; }

  push(chunk) {
    this.buf += chunk;
    let out = '';
    for (;;) {
      if (this.mode === 'think') {
        const i = this.buf.toLowerCase().indexOf('</think>');
        if (i < 0) { this.buf = this.buf.slice(-7); break; }
        this.buf = this.buf.slice(i + 8); this.mode = 'text'; this.trimLead = true;
        continue;
      }
      if (this.mode === 'tag') {
        const close = this.buf.indexOf(']');
        const nl = this.buf.indexOf('\n');
        if (close >= 0 && (nl < 0 || close < nl)) {
          const act = /^\[act:\s*([A-Za-z_]{3,20})\s*\]$/i.exec(this.buf.slice(0, close + 1));
          if (act) this.actions.push(act[1].toLowerCase());
          this.buf = this.buf.slice(close + 1); this.mode = 'text'; continue;
        }
        if ((nl >= 0 && (close < 0 || nl < close)) || this.buf.length > 320) { out += this.buf; this.buf = ''; this.mode = 'text'; continue; }
        break;
      }
      if (this.trimLead) {
        this.buf = this.buf.replace(/^\s+/, '');
        if (!this.buf) break;
        this.trimLead = false;
      }
      const lower = this.buf.toLowerCase();
      let at = -1; let which = '';
      for (const o of OPENERS) { const i = lower.indexOf(o); if (i >= 0 && (at < 0 || i < at)) { at = i; which = o; } }
      if (at >= 0) {
        out += this.buf.slice(0, at);
        if (which === '<think>') { this.buf = this.buf.slice(at + 7); this.mode = 'think'; }
        else { this.buf = this.buf.slice(at); this.mode = 'tag'; }
        continue;
      }
      // Hold back a suffix that could still become an opener.
      let hold = 0;
      for (const o of OPENERS) {
        for (let n = Math.min(o.length - 1, lower.length); n > hold; n--) {
          if (lower.endsWith(o.slice(0, n))) { hold = n; break; }
        }
      }
      out += this.buf.slice(0, this.buf.length - hold);
      this.buf = this.buf.slice(this.buf.length - hold);
      break;
    }
    return out;
  }

  /** Call once when the stream ends. */
  finish() {
    const rest = this.mode === 'think' ? '' : this.buf;
    this.buf = ''; this.mode = 'text';
    return rest;
  }
}

/** Splits streamed text into speakable sentences. */
export class SentenceChunker {
  constructor(minLength = 12) { this.buf = ''; this.min = minLength; }

  push(text) {
    this.buf += text;
    const out = [];
    const boundary = /[.!?…]+["')\]]*(\s+)|\n+/g;
    let start = 0; let m;
    while ((m = boundary.exec(this.buf)) !== null) {
      const end = m.index + m[0].length;
      const piece = this.buf.slice(start, end).trim();
      if (piece.length >= this.min) { out.push(piece); start = end; }
    }
    this.buf = this.buf.slice(start);
    return out;
  }

  flush() { const rest = this.buf.trim(); this.buf = ''; return rest ? [rest] : []; }
}

/** Plain text suitable for a speech engine. */
export function speakable(text) {
  return text.replace(/\*[^*\n]+\*/g, ' ').replace(/[`#>_~]+/g, '').replace(/\s+/g, ' ').trim();
}
