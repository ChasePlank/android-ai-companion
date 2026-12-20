import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { startServer } from '../server/server.js';
import { Store } from '../server/store.js';
import { tidy, stylePrompt, asks } from '../shared/chatstyle.js';

test('tidy drops stock check-ins and back-to-back questions, never empties a reply', () => {
  assert.equal(tidy('That sounds like a great weekend. How can I help you today?'), 'That sounds like a great weekend.');
  assert.equal(tidy("Ha, same here. What do you want to talk about?"), 'Ha, same here.');
  assert.equal(tidy('I saw a dog in a hat today. Do you like dogs?', []), 'I saw a dog in a hat today. Do you like dogs?'); // an occasional question is fine
  assert.equal(tidy('I saw a dog in a hat today. Do you like dogs?', ['What did you eat?']), 'I saw a dog in a hat today.');
  assert.equal(tidy('How can I help?'), 'How can I help?'); // only a question: kept
  assert.equal(tidy('Nice one.'), 'Nice one.');
  assert.ok(asks('really?!') === false && asks('really? ') === true);
  assert.match(stylePrompt(['What did you eat?']), /do not ask one in this reply/); assert.doesNotMatch(stylePrompt(['Fine.']), /do not ask one/);
  assert.match(stylePrompt([]), /Never ask "how can I help"/);
});
test('server: normal chat gets the style and stock questions are stripped; roleplay keeps its questions', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-')); const assets = path.join(root, 'a'); fs.mkdirSync(assets);
  fs.writeFileSync(path.join(assets, 'persona.md'), '---\ndescription: d\n---\nI am Roxanne.'); fs.writeFileSync(path.join(assets, 'memory.md'), '');
  const dist = path.join(root, 'dist'); fs.mkdirSync(dist); fs.writeFileSync(path.join(dist, 'index.html'), 'ok');
  const store = new Store({ dataDir: path.join(root, 'd'), assetsDir: assets, env: {} }); store.saveSettings({ web: { enabled: false }, art: { enabled: false } });
  const seen = []; let reply = 'Ha, nice. How can I help you?';
  const { server, port } = await startServer({ store, distDir: dist, modelsDir: root, llm: { chatOpenAI: async (a) => { seen.push(a.system); return reply; } } });
  const chat = async (message) => (await fetch(`http://127.0.0.1:${port}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Companion': '1' }, body: JSON.stringify({ message }) })).json();
  let r = await chat('i got a new job'); assert.equal(r.text, 'Ha, nice.'); assert.match(seen.at(-1), /CONVERSATION STYLE/);
  reply = 'Congrats! What is it?'; r = await chat('yeah'); assert.equal(r.text, 'Congrats! What is it?'); // first real question is allowed
  reply = 'Cool. Where is it?'; r = await chat('lol'); assert.equal(r.text, 'Cool.'); assert.match(seen.at(-1), /do not ask one in this reply/);
  reply = 'Sure. Want a story? What kind?'; await chat("let's roleplay"); // roleplay setup may ask
  assert.doesNotMatch(seen.at(-1), /CONVERSATION STYLE/);
  server.closeAllConnections(); server.close();
});
