import test from 'node:test';
import assert from 'node:assert/strict';
import { createVoice, guessMood } from '../server/voice.js';

test('mood heuristic: calm by default, angry for shouting', () => {
  assert.equal(guessMood('Hey there. Are you lost?'), 'calm');
  assert.equal(guessMood('I said STOP! Stop it!'), 'angry');
});
test('speak() returns WAV bytes and passes mood; 204 means nothing to say', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push([url, init]);
    if (url.endsWith('/health')) return new Response('ok');
    return JSON.parse(init.body).text === 'quiet' ? new Response(null, { status: 204 }) : new Response(new Uint8Array([82, 73, 70, 70]));
  };
  const v = createVoice({ getSettings: () => ({ voice: { enabled: true, port: 5999 } }), fetchImpl });
  assert.ok(v.enabled());
  const wav = await v.speak('Hello', 'calm');
  assert.equal(wav.toString('latin1'), 'RIFF');
  assert.equal(JSON.parse(calls.at(-1)[1].body).mood, 'calm');
  assert.equal(calls.at(-1)[1].headers['X-Roxy-Voice'], '1');
  assert.equal(await v.speak('quiet'), null);
});
test('a missing engine reports a helpful error instead of hanging', async () => {
  const { EventEmitter } = await import('node:events');
  const spawnImpl = () => { const p = new EventEmitter(); p.stderr = new EventEmitter(); setTimeout(() => { p.stderr.emit('data', 'ModuleNotFoundError: torch'); p.emit('exit'); }, 10); return p; };
  const v = createVoice({ getSettings: () => ({ voice: { enabled: true, port: 5998 } }), fetchImpl: async () => { throw new Error('down'); }, spawnImpl });
  await assert.rejects(v.speak('x'), /torch/);
});
