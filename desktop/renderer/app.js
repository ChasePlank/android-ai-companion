import { RoxanneViewer } from './viewer.js';
import { ROXANNE_RIG } from '../shared/rig.js';

const $ = (id) => document.getElementById(id);
const api = async (path, body) => {
  const res = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Companion': '1' }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
  return j;
};

let viewer, status, busy = false;
const log = $('log');
function add(kind, text) { const d = document.createElement('div'); d.className = `msg ${kind}`; d.textContent = text; log.append(d); log.scrollTop = log.scrollHeight; return d; }
let poll = null;
function setBusy(b) {
  busy = b; $('send').disabled = b; $('stop').hidden = !b; $('state').textContent = b ? 'thinking…' : '';
  clearInterval(poll); if (!b) renderApprovals([]); else poll = setInterval(async () => { try { renderApprovals((await api('/api/approvals')).pending); } catch { /* ignore */ } }, 700);
}
function renderApprovals(list) {
  const box = $('approvals'); const key = list.map((a) => a.id).join();
  if (box.dataset.key === key) return; box.dataset.key = key; box.textContent = '';
  for (const a of list) {
    const d = document.createElement('div'); d.className = 'appr';
    const t = document.createElement('b'); t.textContent = `Approve ${a.tool}?`;
    const pre = document.createElement('pre'); pre.textContent = a.summary;
    const row = document.createElement('div'); row.className = 'row';
    for (const [label, allow] of [['Approve', true], ['Deny', false]]) { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.onclick = () => { b.parentElement.querySelectorAll('button').forEach((x) => { x.disabled = true; }); api('/api/approvals', { id: a.id, allow }); }; row.append(b); }
    d.append(t, pre, row); box.append(d);
  }
}

let voiceAudio = null, voiceToken = 0;
function stopVoice() { voiceToken++; if (voiceAudio) { voiceAudio.pause(); voiceAudio = null; } }
async function speakConverted(text) {
  const mine = ++voiceToken;
  const res = await fetch('/api/speak', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Companion': '1' }, body: JSON.stringify({ text }) });
  if (res.status === 204) return true;
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
  const blob = await res.blob();
  if (mine !== voiceToken) return true;           // superseded or stopped while converting
  const a = new Audio(URL.createObjectURL(blob)); voiceAudio = a;
  a.onplay = () => viewer.setSpeaking(true);
  a.onended = a.onerror = () => { viewer.setSpeaking(false); URL.revokeObjectURL(a.src); };
  await a.play();
  return true;
}
function speak(text) {
  if (!status?.speech) return;
  stopVoice();
  if (status.voice) {
    speakConverted(text).catch((e) => { add('err', `Roxanne voice unavailable (${e.message}); using the system voice.`); speakSystem(text); });
    return;
  }
  speakSystem(text);
}
function speakSystem(text) {
  if (!('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.onstart = () => viewer.setSpeaking(true);
  u.onend = u.onerror = () => viewer.setSpeaking(false);
  speechSynthesis.speak(u);
}

async function send(text) {
  text = text.trim(); if (!text || busy) return;
  speechSynthesis?.cancel(); stopVoice(); viewer.setSpeaking(false);
  add('user', text); setBusy(true);
  try {
    const r = await api('/api/chat', { message: text });
    add('bot', r.text);
    viewer.play(r.actions);
    $('debugLog').textContent = JSON.stringify({ actions: r.actions.map((a) => a.id ?? a.type), warnings: r.warnings, memorySaved: r.memorySaved, tools: r.toolLog }, null, 1);
    speak(r.text);
    return r;
  } catch (e) { if (e.message !== 'Stopped') add('err', `Reply failed: ${e.message}`); }
  finally { setBusy(false); }
}

async function boot() {
  status = await api('/api/status');
  viewer = new RoxanneViewer($('view'), ROXANNE_RIG);
  $('banner').hidden = status.persona;
  if (!status.persona) $('banner').textContent = 'Roxanne’s Letta persona files are not bundled in this build, so a generic Roxanne prompt is in use. Run tools/fetch_roxanne_files.py desktop/assets/letta with ROXANNE_MEMORY_TOKEN set.';
  try { const r = await viewer.load(`/models/${ROXANNE_RIG.file}`); if (r.missing.length) console.warn('Rig joints missing from model:', r.missing); $('state').textContent = ''; }
  catch (e) { add('err', `Could not load model: ${e.message}`); }
  window.__companion = { viewer, send };
}

$('form').addEventListener('submit', (e) => { e.preventDefault(); const t = $('input').value; $('input').value = ''; send(t); });
$('input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('form').requestSubmit(); } });
$('stop').onclick = () => { api('/api/chat/stop', {}); speechSynthesis?.cancel(); stopVoice(); viewer.setSpeaking(false); };
$('clear').onclick = async () => { await api('/api/chat/clear', {}); log.textContent = ''; };

const dlg = $('settings'), sf = $('settingsForm'); let activeBefore = null;
const get = (o, p) => p.split('.').reduce((a, k) => a?.[k], o);
$('settingsBtn').onclick = async () => {
  const s = await api('/api/settings');
  await refreshAgents(s.activeAgent); activeBefore = s.activeAgent ?? null;
  $('roots').value = (s.tools.roots ?? []).join('\n');
  for (const el of sf.elements) if (el.name) { const v = get(s, el.name); if (el.type === 'checkbox') el.checked = !!v; else el.value = v ?? ''; }
  dlg.showModal();
};
async function refreshAgents(active) {
  const { agents } = await api('/api/agents'); const sel = $('agentSel');
  sel.length = 1; for (const a of agents) sel.append(new Option(`${a.name}${a.model ? ` (${a.model})` : ''}`, a.slug));
  sel.value = active ?? '';
}
$('impBtn').onclick = async () => {
  const out = $('impOut'); out.textContent = 'Importing… this can take a while for long histories.'; $('impBtn').disabled = true;
  try {
    const r = await api('/api/letta/import', { baseUrl: $('impUrl').value.trim(), apiKey: $('impKey').value });
    out.textContent = r.results.length ? r.results.map((x) => `${x.name}: ${x.blocks} memory blocks, ${x.messages} messages${x.agentFile ? ', agent file saved' : ''}`).join('\n') : 'No agents found on that server.';
    $('impKey').value = ''; await refreshAgents($('agentSel').value);
  } catch (e) { out.textContent = `Import failed: ${e.message}`; } finally { $('impBtn').disabled = false; }
};
$('syncBtn').onclick = async () => {
  const out = $('syncOut'); out.textContent = 'Syncing…'; $('syncBtn').disabled = true;
  try {
    await api('/api/settings', { sync: { repo: sf.elements['sync.repo'].value.trim(), enabled: true }, ...(sf.elements.memoryToken.value ? { memoryToken: sf.elements.memoryToken.value } : {}) });
    const r = await api('/api/sync', {});
    out.textContent = r.error ? `Sync failed: ${r.error}` : `Synced ${r.last.files} files (${r.last.pushed} sent, ${r.last.pulled} received${r.last.conflicts ? `, ${r.last.conflicts} overlapping edits kept both ways` : ''}).`;
  } catch (e) { out.textContent = `Sync failed: ${e.message}`; } finally { $('syncBtn').disabled = false; }
};
sf.addEventListener('submit', async (e) => {
  if (e.submitter?.value !== 'save') return;
  const patch = {};
  for (const el of sf.elements) if (el.name) {
    const keys = el.name.split('.'); let o = patch; keys.slice(0, -1).forEach((k) => { o = o[k] ??= {}; });
    o[keys.at(-1)] = el.type === 'checkbox' ? el.checked : el.value;
  }
  patch.activeAgent = patch.activeAgent || null;
  patch.tools = { ...(patch.tools ?? {}), roots: $('roots').value.split('\n').map((x) => x.trim()).filter(Boolean) };
  status = { ...status, ...(await api('/api/settings', patch)) };
  if (patch.activeAgent !== activeBefore) { log.textContent = ''; }
  status.persona = (await api('/api/status')).persona;
});
boot();
