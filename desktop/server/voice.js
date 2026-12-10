// Roxanne's converted voice: talks to the local Python engine in desktop/voice/roxy_voice.py (Piper -> RVC).
// The engine is started on demand when Settings > "Roxanne voice" is on, and stays bound to 127.0.0.1.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = process.env.ROXY_VOICE_SCRIPT || path.join(here, '..', 'voice', 'roxy_voice.py');
const HEADERS = { 'X-Roxy-Voice': '1', 'Content-Type': 'application/json' };

/** Calm is Roxanne's default pace; raised voices speak faster. A cheap text heuristic until replies carry a mood tag. */
export function guessMood(text) {
  const t = String(text);
  if ((t.match(/!/g) ?? []).length >= 2 || /\b[A-Z]{4,}\b/.test(t)) return 'angry';
  return 'calm';
}

export function createVoice({ getSettings, fetchImpl = fetch, spawnImpl = spawn }) {
  let proc = null, starting = null, port = 0;
  const cfg = () => ({ enabled: false, python: 'python', port: 5200, ...(getSettings().voice ?? {}) });

  async function healthy(p) {
    try { return (await fetchImpl(`http://127.0.0.1:${p}/health`, { headers: HEADERS, signal: AbortSignal.timeout(1500) })).ok; } catch { return false; }
  }
  async function ensure() {
    const c = cfg(); port = Number(c.port) || 5200;
    if (await healthy(port)) return port;
    if (!starting) starting = (async () => {
      proc = spawnImpl(c.python, [SCRIPT, 'serve', '--port', String(port)], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      let err = ''; proc.stderr?.on('data', (d) => { err = (err + d).slice(-500); });
      proc.on('error', (e) => { err = e.code === 'ENOENT' ? `Python was not found (“${c.python}”). Install Python 3.10+ or set its full path in Settings.` : e.message; proc = null; });
      proc.on('exit', () => { proc = null; });
      for (let i = 0; i < 120; i++) {           // model load can take a while on first start
        if (!proc) throw new Error(/^Python was not found/.test(err) ? err : 'Voice engine exited: ' + (err.trim().split('\n').pop() || 'run the one-time voice setup first'));
        if (await healthy(port)) return port;
        await new Promise((r) => setTimeout(r, 1000));
      }
      throw new Error('Voice engine did not become ready');
    })().finally(() => { starting = null; });
    return starting;
  }
  return {
    enabled: () => !!cfg().enabled,
    /** Returns a WAV Buffer, or null when there is nothing to say. Throws if the engine is unavailable. */
    async speak(text, mood, signal) {
      const p = await ensure();
      const res = await fetchImpl(`http://127.0.0.1:${p}/speak`, { method: 'POST', headers: HEADERS, body: JSON.stringify({ text, mood: mood || guessMood(text) }), signal });
      if (res.status === 204) return null;
      if (!res.ok) throw new Error('Voice engine error: ' + (await res.text()).slice(0, 200));
      return Buffer.from(await res.arrayBuffer());
    },
    stop() { try { proc?.kill(); } catch { /* already gone */ } proc = null; },
  };
}
