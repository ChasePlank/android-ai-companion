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

async function showModel(file) {
  try {
    const r = await viewer.load(`/models/${encodeURIComponent(file)}`);
    $('state').textContent = '';
    if (r.missing.length && status.model && !status.model.rigged) add('err', `“${file}” has no matching Roxanne joints, so body gestures are off for this model.`);
  } catch (e) { add('err', `Could not load model: ${e.message}`); }
}
async function refreshModels(active) {
  const { models, active: cur } = await api('/api/models'); const sel = $('modelSel'); sel.length = 0;
  for (const m of models) sel.append(new Option(`${m.name}${m.builtin ? ' (built in)' : ''}${m.rigged ? '' : ' - no body gestures'}`, m.file));
  sel.value = active ?? cur ?? ''; $('modelDel').disabled = !models.find((m) => m.file === sel.value && !m.builtin);
  return models;
}
async function useModel(file) {
  await api('/api/settings', { activeModel: file }); status = { ...status, ...(await api('/api/status')) };
  await showModel(file); await refreshModels(file);
}
async function boot() {
  status = await api('/api/status');
  viewer = new RoxanneViewer($('view'), ROXANNE_RIG);
  $('banner').hidden = status.persona;
  if (!status.persona) $('banner').textContent = 'Roxanne’s Letta persona files are not bundled in this build, so a generic Roxanne prompt is in use. Run tools/fetch_roxanne_files.py desktop/assets/letta with ROXANNE_MEMORY_TOKEN set.';
  await showModel(status.model?.file ?? ROXANNE_RIG.file);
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
  await refreshAgents(s.activeAgent); activeBefore = s.activeAgent ?? null; await refreshModels(); await refreshAuth();
  $('roots').value = (s.tools.roots ?? []).join('\n');
  for (const el of sf.elements) if (el.name) { const v = get(s, el.name); if (el.type === 'checkbox') el.checked = !!v; else el.value = v ?? ''; }
  dlg.showModal();
};
async function refreshAgents(active) {
  const { agents } = await api('/api/agents'); const sel = $('agentSel');
  sel.length = 1; for (const a of agents) sel.append(new Option(`${a.name}${a.model ? ` (${a.model})` : ''}`, a.slug));
  sel.value = active ?? '';
}
let authTimer = null;
function paintAuth(a) {
  $('authIn').hidden = a.signedIn; $('authOut').hidden = !a.signedIn;
  $('authState').textContent = a.signedIn ? `Signed in as ${a.login}${a.owner ? ' (owner)' : ''}. Your agents, memory and repos are those of this GitHub account.` : a.pending ? `Enter code ${a.pending.userCode} at ${a.pending.verificationUri}` : (a.error ?? (a.configured ? 'Not signed in. Sign in with GitHub to use Letta agents, memory and repo tools.' : 'Not signed in. This build has no GitHub sign-in set up yet.'));
  $('authIn').disabled = !a.configured;
}
async function refreshAuth() { const a = await api('/api/auth'); paintAuth(a); return a; }
async function afterAuthChange() { status = { ...status, ...(await api('/api/status')) }; await refreshAgents(); await refreshModels(); }
$('authIn').onclick = async () => {
  try {
    const s = await api('/api/auth/start', {}); window.open(s.verificationUri, '_blank');
    $('authState').textContent = `Enter code ${s.userCode} at ${s.verificationUri}`; let wait = (s.interval || 5) * 1000;
    clearTimeout(authTimer);
    const tick = async () => {
      try {
        const r = await api('/api/auth/poll', {});
        if (r.state === 'pending') { if (r.interval) wait = r.interval * 1000; authTimer = setTimeout(tick, wait); return; }
        paintAuth(r); if (r.state === 'ok') await afterAuthChange(); else if (r.state === 'denied') $('authState').textContent = 'Sign-in was cancelled.'; else if (r.state === 'expired') $('authState').textContent = 'The code expired. Try again.';
      } catch (e) { $('authState').textContent = e.message; }
    };
    authTimer = setTimeout(tick, wait);
  } catch (e) { $('authState').textContent = e.message; }
};
$('authOut').onclick = async () => { clearTimeout(authTimer); paintAuth(await api('/api/auth/logout', {})); await afterAuthChange(); };
$('modelSel').onchange = () => useModel($('modelSel').value).catch((e) => { $('modelOut').textContent = e.message; });
$('modelImp').onclick = () => $('modelFile').click();
$('modelFile').onchange = async () => {
  const f = $('modelFile').files[0]; $('modelFile').value = ''; if (!f) return;
  const out = $('modelOut'); out.textContent = `Uploading ${f.name} (${(f.size / 1048576).toFixed(1)} MB)…`; $('modelImp').disabled = true;
  try {
    const res = await fetch('/api/models?name=' + encodeURIComponent(f.name), { method: 'POST', headers: { 'X-Companion': '1', 'Content-Type': 'application/octet-stream' }, body: f });
    const j = await res.json(); if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
    status = { ...status, ...(await api('/api/status')) }; await showModel(j.active); await refreshModels(j.active);
    out.textContent = `Imported ${f.name}: ${j.nodes} joints.`;
  } catch (e) { out.textContent = `Import failed: ${e.message}`; } finally { $('modelImp').disabled = false; }
};
$('modelDel').onclick = async () => {
  const file = $('modelSel').value; if (!file || !confirm(`Remove “${file}” from this app?`)) return;
  try { const res = await fetch('/api/models/' + encodeURIComponent(file), { method: 'DELETE', headers: { 'X-Companion': '1' } }); if (!res.ok) throw new Error((await res.json()).error);
    status = { ...status, ...(await api('/api/status')) }; await showModel(status.model?.file ?? ROXANNE_RIG.file); await refreshModels(status.model?.file); $('modelOut').textContent = 'Removed.'; }
  catch (e) { $('modelOut').textContent = `Remove failed: ${e.message}`; }
};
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
