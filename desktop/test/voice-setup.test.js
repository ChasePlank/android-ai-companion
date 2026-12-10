import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createVoiceSetup } from '../server/voice-setup.js';

const fake = (fail = () => false) => { const calls = []; const spawnImpl = (cmd, args) => { calls.push([cmd, ...args]); const p = new EventEmitter(); p.stdout = new EventEmitter(); p.stderr = new EventEmitter(); setImmediate(() => { p.stdout.emit('data', 'ok\n'); p.emit('exit', fail(cmd, args) ? 1 : 0); }); return p; }; return { calls, spawnImpl }; };
const wait = async (s) => { for (let i = 0; i < 200 && (s.status().running || (!s.status().done && !s.status().error)); i++) await new Promise((r) => setTimeout(r, 5)); };

test('voice setup: finds Python, makes a private venv, installs, runs engine setup, then reports the venv python', async () => {
  const { calls, spawnImpl } = fake(); let got = null;
  const s = createVoiceSetup({ script: '/r/voice/roxy_voice.py', requirements: '/r/voice/requirements.txt', envDir: '/tmp/never-exists-venv', dataDir: '/d', toolsDir: '/t', onDone: (py) => { got = py; }, spawnImpl });
  s.start(); await wait(s); const st = s.status();
  assert.equal(st.done, true, st.error); assert.ok(got && /python/.test(got));
  assert.ok(calls.some((c) => c.includes('venv')) && calls.some((c) => c.includes('-r')) && calls.some((c) => c.at(-1) === 'setup'));
});
test('voice setup: reports a clear error when no Python is available', async () => {
  const { spawnImpl } = fake((cmd) => cmd !== 'winget' || true);
  const s = createVoiceSetup({ script: 's', requirements: 'r', envDir: '/tmp/never-exists-venv2', dataDir: '/d', toolsDir: '/t', spawnImpl });
  s.start(); await wait(s); assert.equal(s.status().done, false); assert.ok(s.status().error.length > 0);
});
