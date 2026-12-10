// One-click private Python environment for Roxanne's converted voice: finds (or installs) Python, creates a venv in the app's data folder,
// installs the pinned requirements, then runs the engine's one-time model setup. Progress is exposed as a log the UI polls.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const isWin = process.platform === 'win32';
export const venvPython = (dir) => path.join(dir, isWin ? 'Scripts/python.exe' : 'bin/python');

export function createVoiceSetup({ script, requirements, envDir, dataDir, toolsDir, onDone, spawnImpl = spawn }) {
  const state = { running: false, done: false, error: '', log: [] };
  const say = (line) => { for (const l of String(line).split(/\r?\n/)) if (l.trim()) { state.log.push(l.trimEnd().slice(0, 300)); if (state.log.length > 200) state.log.shift(); } };
  const run = (cmd, args, opts = {}) => new Promise((resolve, reject) => {
    say(`$ ${[cmd, ...args].join(' ')}`);
    let p; try { p = spawnImpl(cmd, args, { windowsHide: true, ...opts, env: { ...process.env, ...(opts.env ?? {}), PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' } }); } catch (e) { return reject(e); }
    p.stdout?.on('data', (d) => say(d)); p.stderr?.on('data', (d) => say(d));
    p.on('error', (e) => reject(e)); p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${path.basename(cmd)} exited with code ${code}`))));
  });
  async function probe(cmd, args = []) { try { await run(cmd, [...args, '-c', 'import sys; assert sys.version_info >= (3, 10)']); return [cmd, ...args]; } catch { return null; } }
  async function findPython() {
    for (const c of isWin ? [['py', ['-3']], ['python', []], ['python3', []]] : [['python3', []], ['python', []]]) { const hit = await probe(c[0], c[1]); if (hit) return hit; }
    return null;
  }
  async function start() {
    if (state.running) return;
    Object.assign(state, { running: true, done: false, error: '', log: [] });
    (async () => {
      let py = await findPython();
      if (!py && isWin) { say('Python 3.10+ not found; installing Python 3.11 with winget…'); await run('winget', ['install', '-e', '--id', 'Python.Python.3.11', '--silent', '--accept-package-agreements', '--accept-source-agreements']); py = await findPython(); }
      if (!py) throw new Error('Python 3.10 or newer is required. Install it from python.org, then try again.');
      const vpy = venvPython(envDir);
      if (!fs.existsSync(vpy)) await run(py[0], [...py.slice(1), '-m', 'venv', envDir]);
      await run(vpy, ['-m', 'pip', 'install', '--upgrade', 'pip']);
      await run(vpy, ['-m', 'pip', 'install', '-r', requirements]);
      say('Downloading and converting the voice models (a few minutes)…');
      await run(vpy, [script, 'setup'], { env: { ROXY_VOICE_DIR: dataDir, ROXY_TOOLS_DIR: toolsDir } });
      say('Voice ready.'); state.done = true; await onDone?.(vpy);
    })().catch((e) => { state.error = e.message; say(`Failed: ${e.message}`); }).finally(() => { state.running = false; });
  }
  return { start, status: () => ({ running: state.running, done: state.done, error: state.error, log: state.log.slice(-12) }) };
}
