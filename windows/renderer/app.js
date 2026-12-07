import { Avatar } from './avatar.js';
import { SentenceChunker, speakable } from '../core/text.js';

const $ = (id) => document.getElementById(id);
const api = window.roxy;

let state; let character; let avatar; let busy = false; let requestId = null; let bubble = null; let chunker = null;
let speechGen = 0; let queued = 0;
const CONTEXTS = [8192, 16384, 32768, 65536, 131072, 262144];

function setStatus(text) { $('status').textContent = text; }

function addMessage(role, text) {
  const el = document.createElement('div');
  el.className = `msg ${role}`;
  el.textContent = text;
  $('messages').append(el);
  $('messages').scrollTop = $('messages').scrollHeight;
  return el;
}

function addNote(text) {
  const el = document.createElement('div');
  el.className = 'note';
  el.textContent = text;
  $('messages').append(el);
  $('messages').scrollTop = $('messages').scrollHeight;
}

/* ---------- speech ---------- */
function stopSpeech() {
  speechGen++; queued = 0;
  speechSynthesis.cancel();
  avatar?.setSpeaking(false);
}

function speak(sentences) {
  if (!state.settings.speech) return;
  for (const s of sentences) {
    const text = speakable(s);
    if (!text) continue;
    const u = new SpeechSynthesisUtterance(text);
    const voice = speechSynthesis.getVoices().find((v) => v.name === state.settings.voice);
    if (voice) u.voice = voice;
    u.rate = state.settings.rate;
    const gen = speechGen;
    queued++;
    u.onstart = () => { if (gen === speechGen) avatar.setSpeaking(true); };
    const finish = () => { if (gen !== speechGen) return; if (--queued <= 0) { queued = 0; avatar.setSpeaking(false); } };
    u.onend = finish; u.onerror = finish;
    speechSynthesis.speak(u);
  }
}

/* ---------- chat ---------- */
function setBusy(on) {
  busy = on;
  $('send').disabled = on; $('stop').disabled = !on; $('input').disabled = on;
  if (!on) $('input').focus();
}

async function send() {
  const text = $('input').value.trim();
  if (!text || busy) return;
  if (!state.settings.model) { addNote('Choose a model first: open Settings and pick one from the list.'); return; }
  $('input').value = '';
  addMessage('user', text);
  bubble = addMessage('assistant', '');
  chunker = new SentenceChunker();
  stopSpeech();
  setBusy(true);
  try { ({ requestId } = await api.send(character.id, text)); }
  catch (e) { bubble.textContent = `Could not send: ${e.message}`; setBusy(false); }
}

api.onEvent((ev) => {
  if (ev.type === 'sync') { $('syncStatus').textContent = ev.status; return; }
  if (ev.requestId !== requestId) return;
  if (ev.type === 'start') { if (ev.dropped) addNote(`${ev.dropped} older messages did not fit the context window and were left out of this reply.`); return; }
  if (ev.type === 'chunk') {
    if (ev.text) { bubble.textContent += ev.text; speak(chunker.push(ev.text)); }
    for (const a of ev.actions || []) avatar.perform(a);
    $('messages').scrollTop = $('messages').scrollHeight;
    return;
  }
  if (ev.type === 'done') {
    bubble.textContent = ev.reply; speak(chunker.flush());
    if (ev.remembered?.length) addNote(`Remembered: ${ev.remembered.join(' · ')}`);
  } else if (ev.type === 'stopped') {
    stopSpeech(); if (!bubble.textContent) bubble.remove();
  } else if (ev.type === 'error') {
    bubble.classList.add('error'); bubble.textContent = ev.message; stopSpeech();
  }
  requestId = null; setBusy(false);
});

/* ---------- characters ---------- */
async function showCharacter(id) {
  character = state.characters.find((c) => c.id === id) || state.characters[0];
  localStorage.setItem('character', character.id);
  $('character').value = character.id;
  $('messages').replaceChildren();
  for (const m of await api.getHistory(character.id)) addMessage(m.role, m.content);
  $('orient').value = state.settings.orientation[character.id] ?? 0;
  stopSpeech();
  setStatus(`Loading ${character.name}…`);
  try {
    const info = await avatar.load(character.modelUrl, character.rig, state.settings.orientation[character.id] ?? 0);
    if (!info) return;
    setStatus(info.rigId
      ? `${character.name} · animated rig (${info.found}/${info.expected} joints found${info.found < info.expected ? ' - some animation will be missing' : ''})`
      : `${character.name} · no mapped animation channels yet, so the model stays still`);
  } catch (e) { setStatus(`Could not load ${character.name}: ${e.message}`); }
}

/* ---------- settings ---------- */
function fillContext(value) {
  const sel = $('ctx');
  sel.replaceChildren(...CONTEXTS.map((n) => new Option(`${n.toLocaleString()} tokens`, n)), new Option('Custom…', 'custom'));
  if (CONTEXTS.includes(value)) { sel.value = value; $('ctxCustom').hidden = true; }
  else { sel.value = 'custom'; $('ctxCustom').hidden = false; $('ctxCustom').value = value; }
}

function fillVoices() {
  const sel = $('voice');
  const voices = speechSynthesis.getVoices();
  sel.replaceChildren(new Option('System default', ''), ...voices.map((v) => new Option(`${v.name} (${v.lang})`, v.name)));
  sel.value = state.settings.voice;
}

async function loadModels(keep = true) {
  $('modelNote').textContent = 'Looking for models…';
  const { models, error } = await api.listModels();
  const sel = $('model');
  const current = keep ? state.settings.model : '';
  const list = current && !models.includes(current) ? [current, ...models] : models;
  sel.replaceChildren(new Option(list.length ? 'Choose a model…' : 'No models found', ''), ...list.map((m) => new Option(m, m)));
  sel.value = current;
  $('modelNote').textContent = error || `${models.length} model${models.length === 1 ? '' : 's'} installed on this PC.`;
}

function fillSettings() {
  const s = state.settings;
  $('serverType').value = s.serverType; $('baseUrl').value = s.baseUrl;
  fillContext(s.contextTokens);
  $('maxTokens').value = s.maxTokens; $('temperature').value = s.temperature;
  $('think').checked = s.think; $('speech').checked = s.speech; $('rate').value = s.rate;
  $('memoryRepo').value = s.memoryRepo;
  $('tokenState').textContent = state.hasToken ? 'A token is saved on this PC.' : (state.canStoreToken ? 'No token saved.' : 'Secure storage is unavailable, so a token cannot be saved.');
  $('syncStatus').textContent = state.syncStatus;
  fillVoices();
}

async function saveSettings() {
  const ctx = $('ctx').value === 'custom' ? Number($('ctxCustom').value) : Number($('ctx').value);
  state.settings = await api.saveSettings({
    serverType: $('serverType').value, baseUrl: $('baseUrl').value, model: $('model').value,
    contextTokens: ctx, maxTokens: Number($('maxTokens').value), temperature: Number($('temperature').value),
    think: $('think').checked, speech: $('speech').checked, voice: $('voice').value, rate: Number($('rate').value),
    memoryRepo: $('memoryRepo').value,
  });
  fillSettings();
}

function wireSettings() {
  $('settingsBtn').onclick = async () => { fillSettings(); $('dialog').showModal(); await loadModels(); };
  $('closeSettings').onclick = async () => { await saveSettings(); $('dialog').close(); };
  $('refreshModels').onclick = async () => { await saveSettings(); await loadModels(); };
  $('model').onchange = saveSettings;
  $('serverType').onchange = async () => {
    $('baseUrl').value = $('serverType').value === 'ollama' ? 'http://127.0.0.1:11434' : 'http://127.0.0.1:1234/v1';
    await saveSettings(); await loadModels(false);
  };
  $('ctx').onchange = () => { $('ctxCustom').hidden = $('ctx').value !== 'custom'; if ($('ctx').value !== 'custom') saveSettings(); };
  $('ctxCustom').onchange = saveSettings;
  for (const id of ['maxTokens', 'temperature', 'think', 'speech', 'voice', 'rate', 'memoryRepo']) $(id).onchange = saveSettings;
  $('saveToken').onclick = async () => {
    const r = await api.setToken($('token').value);
    $('token').value = '';
    state = await api.getState(); fillSettings();
    $('syncStatus').textContent = r.message;
  };
  $('clearToken').onclick = async () => { await api.clearToken(); state = await api.getState(); fillSettings(); };
  $('syncNow').onclick = async () => { $('syncStatus').textContent = 'Syncing…'; await api.syncNow(); };
  $('orient').oninput = () => avatar.setOrientation(Number($('orient').value));
  $('orient').onchange = async () => {
    state.settings = await api.saveSettings({ orientation: { [character.id]: Number($('orient').value) } });
  };
}

/* ---------- start ---------- */
async function main() {
  state = await api.getState();
  avatar = new Avatar($('canvas'));
  $('character').replaceChildren(...state.characters.map((c) => new Option(c.name, c.id)));
  $('character').onchange = () => { if (busy) api.stop(requestId); showCharacter($('character').value); };
  $('send').onclick = send;
  $('stop').onclick = () => { if (requestId) api.stop(requestId); stopSpeech(); };
  $('clear').onclick = async () => { await api.clearHistory(character.id); $('messages').replaceChildren(); };
  $('input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  speechSynthesis.onvoiceschanged = fillVoices;
  wireSettings();
  setBusy(false);
  await showCharacter(localStorage.getItem('character') || state.characters[0]?.id);
  if (!state.settings.model) { addNote('Open Settings to pick one of the models installed on this PC.'); }
}

main().catch((e) => setStatus(`Startup failed: ${e.message}`));
