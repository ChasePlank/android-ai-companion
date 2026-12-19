import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { startServer } from '../server/server.js';
import { Store } from '../server/store.js';
import { CHARACTERS } from '../shared/characters.js';
import { step, command, emptyRoleplay, extractRpNotes } from '../shared/roleplay.js';

test('commands are recognised from plain talk', () => {
  for (const t of ["let's roleplay", 'can we do some role-play?', 'I want to start an rp', 'lets play a roleplay game']) assert.equal(command(t), 'enter', t);
  for (const t of ['stop the roleplay', "let's end roleplay", 'roleplay is over', 'exit rp']) assert.equal(command(t), 'exit', t);
  for (const t of ['hello', 'how was your day', 'I like role models']) assert.equal(command(t), null, t);
});
test('own story, proposal accept and deny, exit', () => {
  let r = step(emptyRoleplay(), "let's roleplay");
  assert.equal(r.event, 'enter-ask'); assert.equal(r.state.phase, 'setup'); assert.ok(r.freeze);
  r = step(r.state, 'We are two knights guarding a bridge at dawn, you start by challenging me.');
  assert.equal(r.event, 'own-story'); assert.equal(r.state.phase, 'on'); assert.match(r.state.story, /knights/);
  assert.equal(step(r.state, 'you are so beautiful').freeze, true);
  r = step(r.state, 'stop the roleplay'); assert.equal(r.event, 'exit'); assert.equal(r.state.phase, 'off'); assert.ok(r.freeze);
  assert.equal(step(r.state, 'you are so beautiful').freeze, false);

  r = step(emptyRoleplay(), 'lets roleplay, you make up a story');
  assert.equal(r.event, 'enter-propose'); assert.equal(r.state.phase, 'proposing');
  const proposing = { ...r.state, proposal: 'A heist in a floating city.' };
  const no = step(proposing, 'nope, something else'); assert.equal(no.event, 'denied'); assert.equal(no.state.phase, 'proposing');
  const rev = step(proposing, 'make it set on a ship'); assert.equal(rev.event, 'revise');
  const yes = step(proposing, 'yes sounds great'); assert.equal(yes.event, 'accepted'); assert.equal(yes.state.phase, 'on'); assert.match(yes.state.story, /heist/);
  assert.equal(step(proposing, 'never mind').event, 'cancelled');
  assert.equal(step(emptyRoleplay(), "let's roleplay: you are a pirate captain and I am your new navigator").event, 'enter-own');
});
test('rp notes parse, limited to 2', () => assert.deepEqual(extractRpNotes('hi [RP-NOTE: likes slow burn] [RP-NOTE: short replies] [RP-NOTE: third]'), ['likes slow burn', 'short replies']));

function glb() {
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, nodes: [{ name: 'Head' }], meshes: [{}] })); const j = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const h = Buffer.alloc(20); h.write('glTF', 0, 'latin1'); h.writeUInt32LE(2, 4); h.writeUInt32LE(20 + j.length, 8); h.writeUInt32LE(j.length, 12); h.writeUInt32LE(0x4e4f534a, 16); return Buffer.concat([h, j]);
}
const mk = async (llm) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-')); const assets = path.join(root, 'assets'); fs.mkdirSync(assets);
  fs.writeFileSync(path.join(assets, 'persona.md'), '---\ndescription: d\n---\nI am Roxanne.'); fs.writeFileSync(path.join(assets, 'memory.md'), '');
  const dist = path.join(root, 'dist'); fs.mkdirSync(dist); fs.writeFileSync(path.join(dist, 'index.html'), 'ok');
  for (const c of CHARACTERS) fs.writeFileSync(path.join(root, c.file), glb());
  const store = new Store({ dataDir: path.join(root, 'data'), assetsDir: assets, env: {} }); store.saveSettings({ web: { enabled: false }, art: { enabled: false }, activeModel: CHARACTERS.find((c) => c.name === 'Roxanne').file });
  return { ...(await startServer({ store, distDir: dist, modelsDir: root, llm })), store };
};
const chat = async (port, message) => (await fetch(`http://127.0.0.1:${port}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Companion': '1' }, body: JSON.stringify({ message }) })).json();

test('server: roleplay never changes the score, saves a shared memory, injects it for others', async () => {
  const prompts = [];
  const { server, port, store } = await mk({ chatOpenAI: async (a) => { prompts.push(a.system); return /ROLEPLAY MODE is ON/.test(a.system) ? 'Okay! [RP-NOTE: likes mystery] [REMEMBER: story death]' : 'Hi.'; } });
  const score = () => store.settings().relationship?.Roxanne?.score;
  await chat(port, 'hello there'); const base = score(); assert.ok(base >= 100);
  await chat(port, "let's roleplay"); assert.equal(score(), base);
  await chat(port, 'A detective story in a rainy city. You are my partner. You start.'); assert.equal(score(), base);
  await chat(port, 'you are so beautiful and stupid'); assert.equal(score(), base);
  assert.match(prompts.at(-1), /ROLEPLAY MODE is ON/);
  assert.doesNotMatch(store.memory(), /story death/); // story events are not real memories
  const mem = store.roleplayMemory(); assert.match(mem, /likes mystery/); assert.match(mem, /own story/);
  const st = await (await fetch(`http://127.0.0.1:${port}/api/roleplay`)).json(); assert.equal(st.phase, 'on');
  await chat(port, 'stop the roleplay'); assert.equal(score(), base);
  await chat(port, 'hello again'); assert.ok(score() > base); // back to normal
  assert.match(prompts.at(-1), /Roleplay tastes the player has shown/); assert.doesNotMatch(prompts.at(-1), /ROLEPLAY MODE is ON/);
  server.closeAllConnections(); server.close();
});
test('server: proposal is remembered, accept starts it, deny asks for another', async () => {
  let n = 0; const { server, port, store } = await mk({ chatOpenAI: async () => `Proposal ${++n}: a lighthouse mystery.` });
  let r = await chat(port, 'lets roleplay, make one up'); assert.equal(r.roleplay, 'proposing');
  assert.equal(store.settings().roleplay.proposal, 'Proposal 1: a lighthouse mystery.');
  r = await chat(port, 'no, something else'); assert.equal(r.roleplay, 'proposing'); assert.match(store.settings().roleplay.proposal, /Proposal 2/);
  r = await chat(port, 'yes'); assert.equal(r.roleplay, 'on'); assert.match(store.settings().roleplay.story, /Proposal 2/);
  assert.match(store.roleplayMemory(), /turned down/); assert.match(store.roleplayMemory(), /accepted/);
  server.closeAllConnections(); server.close();
});

import { roleplayPrompt, recordTurn } from '../shared/roleplay.js';
test('"lets roleplay" alone asks for an idea or offers to suggest one', () => {
  const r = step(emptyRoleplay(), "let's roleplay"); assert.equal(r.event, 'enter-ask');
  assert.match(roleplayPrompt(r.state, r.event), /story idea.*suggest one/s);
});
test('after a stop, starting again asks continue or restart; continue, restart, recap work', () => {
  let r = step(emptyRoleplay(), "let's roleplay: we are two knights guarding a bridge at dawn"); let st = r.state;
  st = recordTurn(st, 'I draw my sword', 'The mist parts and a rider appears.');
  r = step(st, 'stop the roleplay'); assert.equal(r.event, 'exit'); st = r.state;
  assert.equal(st.phase, 'off'); assert.match(st.last.story, /knights/); assert.equal(st.last.log.length, 1);
  // recap while stopped
  r = step(st, 'can you recap the roleplay?'); assert.equal(r.event, 'recap'); assert.ok(r.freeze); assert.equal(r.state.phase, 'off');
  assert.match(roleplayPrompt(r.state, r.event), /rider appears/); assert.match(roleplayPrompt(r.state, r.event), /continue it or restart/);
  assert.equal(step(st, 'what is the weather like').event, null);
  // starting again asks
  r = step(st, "let's roleplay"); assert.equal(r.event, 'enter-resume'); assert.equal(r.state.phase, 'resume');
  assert.match(roleplayPrompt(r.state, r.event), /continue that one or restart/);
  const resumePhase = r.state;
  assert.equal(step(resumePhase, 'recap please').event, 'recap'); assert.equal(step(resumePhase, 'recap please').state.phase, 'resume');
  assert.equal(step(resumePhase, 'hmm not sure').event, 'resume-ask');
  const cont = step(resumePhase, 'continue the last one'); assert.equal(cont.event, 'resumed'); assert.equal(cont.state.phase, 'on'); assert.match(cont.state.story, /knights/);
  assert.match(roleplayPrompt(cont.state, cont.event), /rider appears/);
  const res = step(resumePhase, 'restart'); assert.equal(res.event, 'enter-ask'); assert.equal(res.state.phase, 'setup'); assert.equal(res.state.last.story.includes('knights'), true);
  assert.equal(step(resumePhase, 'start over and make one up').event, 'enter-propose');
  // a new story given up front just starts it; "continue the roleplay" from off goes straight back
  assert.equal(step(st, "let's roleplay: you are a pirate captain and I am your new navigator").event, 'enter-own');
  assert.equal(step(st, 'continue the roleplay').event, 'resumed');
  // recap while on does not leave the story
  const on = step(emptyRoleplay(), 'lets roleplay: a long tale on the high seas, you are captain').state;
  const rc = step(on, 'give me a recap'); assert.equal(rc.event, 'recap'); assert.equal(rc.state.phase, 'on');
  // cancelling a setup keeps the earlier story
  const c = step(step(st, "let's roleplay").state, 'nevermind'); assert.equal(c.state.last.story.includes('knights'), true);
});
test('server: stopped story is offered back, recap prompt carries the log', async () => {
  const seen = []; const { server, port, store } = await mk({ chatOpenAI: async (a) => { seen.push(a.system); return 'Scene reply.'; } });
  await chat(port, "let's roleplay: a ghost ship drifts into harbour and you are the lighthouse keeper");
  await chat(port, 'I climb the stairs');
  await chat(port, 'stop the roleplay');
  assert.match(store.settings().roleplay.last.story, /ghost ship/); assert.equal(store.settings().roleplay.last.log.length, 2);
  await chat(port, "let's roleplay"); assert.match(seen.at(-1), /continue that one or restart/);
  await chat(port, 'recap'); assert.match(seen.at(-1), /I climb the stairs/);
  const r = await chat(port, 'continue'); assert.equal(r.roleplay, 'on'); assert.match(seen.at(-1), /ROLEPLAY MODE is ON/);
  server.closeAllConnections(); server.close();
});
