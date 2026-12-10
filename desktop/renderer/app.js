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
  const bar = $('typingBar'); bar.hidden = !b; bar.textContent = '';
  if (b) { bar.append(`${$('charSel').options[Math.max(0, $('charSel').selectedIndex)]?.textContent || 'She'} is thinking`); for (let k = 0; k < 3; k++) bar.append(document.createElement('i')); }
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
function setSpeaking(on) { viewer?.setSpeaking(on); $('stopVoice').hidden = !on; }
/** Stops whatever is being spoken (converted or system voice), including chunks still queued. */
function stopVoice() { voiceToken++; if (voiceAudio) { voiceAudio.pause(); voiceAudio = null; } try { speechSynthesis?.cancel(); } catch { /* none */ } setSpeaking(false); }
/** Splits a reply into sentence-sized pieces so audio starts after the first one and can be stopped between pieces. */
function speechChunks(text) {
  const out = []; let cur = '';
  for (const part of String(text).replace(/\s+/g, ' ').trim().split(/(?<=[.!?…])\s+/)) {
    if (cur && (cur.length + part.length + 1) > 200) { out.push(cur); cur = part; } else cur = cur ? `${cur} ${part}` : part;
  }
  if (cur) out.push(cur);
  return out.flatMap((c) => (c.length > 260 ? (c.match(/.{1,240}(\s|$)/g) ?? [c]).map((x) => x.trim()).filter(Boolean) : [c]));
}
async function fetchVoice(text) {
  const res = await fetch('/api/speak', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Companion': '1' }, body: JSON.stringify({ text }) });
  if (res.status === 204) return null;
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
  return res.blob();
}
function playBlob(blob) {
  return new Promise((resolve) => { const a = new Audio(URL.createObjectURL(blob)); voiceAudio = a; const done = () => { URL.revokeObjectURL(a.src); resolve(); }; a.onended = a.onerror = done; a.play().catch(done); });
}
function playSystem(text) {
  return new Promise((resolve) => { if (!('speechSynthesis' in window)) return resolve(); const u = new SpeechSynthesisUtterance(text); u.onend = u.onerror = () => resolve(); speechSynthesis.speak(u); });
}
async function speak(text) {
  if (!status?.speech) return;
  stopVoice(); const mine = ++voiceToken; const parts = speechChunks(text); if (!parts.length) return;
  setSpeaking(true);
  let conv = !!status.voice, warned = false, next = null;
  if (conv) { next = fetchVoice(parts[0]); next.catch(() => {}); }
  try {
    for (let i = 0; i < parts.length && mine === voiceToken; i++) {
      let blob = null;
      if (conv) {
        try { blob = await next; } catch (e) { conv = false; if (!warned) { warned = true; add('err', `Roxanne voice unavailable (${e.message}); using the system voice.`); } }
        if (conv && i + 1 < parts.length) { next = fetchVoice(parts[i + 1]); next.catch(() => {}); }
      }
      if (mine !== voiceToken) return;
      if (conv) { if (blob) await playBlob(blob); } else await playSystem(parts[i]);
    }
  } finally { if (mine === voiceToken) setSpeaking(false); }
}

async function send(text) {
  text = text.trim(); if (!text || busy) return;
  stopVoice();
  add('user', text); setBusy(true);
  try {
    const r = await api('/api/chat', { message: text });
    add('bot', r.text);
    for (const m of r.relationshipMessages ?? []) add('sys', m);
    for (const m of r.announcements ?? []) add('sys', m);
    if (r.rigChanged) { const cal = await api(`/api/calibration?file=${encodeURIComponent(status.model.file)}`).catch(() => null); if (cal) { viewer.setRig(cal.rig); viewer.applyDefaults(); } }
    if (r.background) viewer.setBackground(r.background).catch(() => {});
    if (r.animsChanged && $('animDlg').open) animRefresh().catch(() => {});
    if (r.model) { status = { ...status, ...(await api('/api/status')) }; await showModel(r.model); await refreshModels(r.model); }
    viewer.play(r.actions);
    $('debugLog').textContent = JSON.stringify({ actions: r.actions.map((a) => a.id ?? a.type), warnings: r.warnings, memorySaved: r.memorySaved, tools: r.toolLog }, null, 1);
    speak(r.text);
    return r;
  } catch (e) { if (e.message !== 'Stopped') add('err', `Reply failed: ${e.message}`); }
  finally { setBusy(false); }
}

let hiddenParts = {};
function paintParts(file) {
  const box = $('parts'); box.textContent = ''; const hidden = new Set(hiddenParts[file] ?? []);
  for (const m of viewer.meshes()) {
    const l = document.createElement('label'); const c = document.createElement('input'); c.type = 'checkbox'; c.checked = !hidden.has(m.id);
    c.onchange = async () => { viewer.setMeshVisible(m.id, c.checked); const set = new Set(hiddenParts[file] ?? []); if (c.checked) set.delete(m.id); else set.add(m.id); hiddenParts = { ...hiddenParts, [file]: [...set] }; await api('/api/settings', { meshHidden: { [file]: [...set] } }); };
    l.append(c, ` ${m.id}`); box.append(l);
  }
  $('partsBox').hidden = !box.children.length;
}
$('partsAll').onclick = async () => { const file = $('modelSel').value; for (const m of viewer.meshes()) viewer.setMeshVisible(m.id, true); hiddenParts = { ...hiddenParts, [file]: [] }; await api('/api/settings', { meshHidden: { [file]: [] } }); paintParts(file); };
async function showModel(file) {
  try {
    const cal = await api(`/api/calibration?file=${encodeURIComponent(file)}`).catch(() => null);
    const r = await viewer.load(`/models/${encodeURIComponent(file)}`, cal?.rig, cal?.profile?.orientation);
    hiddenParts = (await api('/api/settings')).meshHidden ?? {};
    for (const id of hiddenParts[file] ?? []) viewer.setMeshVisible(id, false);
    paintParts(file);
    $('state').textContent = '';
    if (r.missing.length && status.model && !status.model.rigged) add('err', `“${file}” has no matching Roxanne joints, so body gestures are off for this model.`);
  } catch (e) { add('err', `Could not load model: ${e.message}`); }
}
async function refreshModels(active) {
  const { models, active: cur } = await api('/api/models'); const sel = $('modelSel'); sel.length = 0;
  for (const m of models) sel.append(new Option(`${m.name}${m.builtin ? ' (built in)' : ''}${m.rigged ? '' : ' - no body gestures'}`, m.file));
  sel.value = active ?? cur ?? ''; $('modelDel').disabled = !models.find((m) => m.file === sel.value && !m.builtin);
  await refreshHeader(models, active ?? cur);
  return models;
}
let characters = [];
async function refreshHeader(models, cur) {
  models ??= (await api('/api/models')).models; characters = (await api('/api/characters')).characters;
  const c = characters.find((x) => x.file === cur || x.nude === cur); const baseFile = c ? c.file : cur;
  const sel = $('charSel'); sel.length = 0; for (const m of models) sel.append(new Option(m.name, m.file)); sel.value = baseFile ?? '';
  $('input').placeholder = `Talk to ${(models.find((m) => m.file === baseFile)?.name ?? 'her')}…`;
  $('nudeBox').hidden = !c?.nude; $('nudeChk').checked = !!c && cur === c.nude;
}
$('charSel').onchange = () => useModel($('charSel').value).catch((e) => add('err', e.message));
$('nudeChk').onchange = () => { const c = characters.find((x) => x.file === $('charSel').value); if (c?.nude) useModel($('nudeChk').checked ? c.nude : c.file).catch((e) => add('err', e.message)); };
async function paintDev() {
  const j = await api('/api/characters'); characters = j.characters;
  $('devState').textContent = j.dev ? 'Developer mode is on.' : 'Developer mode is off.'; $('devOn').hidden = j.dev || j.locked; $('devPw').hidden = j.dev || j.locked; if (j.locked) $('devState').textContent = 'Developer mode is locked until the app is fully reset.'; $('devOff').hidden = !j.dev; $('relRow').hidden = !j.dev;
  if (j.dev) { const rc = $('relChar'), rl = $('relLevel'); const prev = rc.value; rc.length = 0; rl.length = 0; for (const c of characters) rc.append(new Option(c.name, c.name)); if (prev) rc.value = prev; for (const l of j.levels) rl.append(new Option(l.name, l.score)); const sc = j.override?.on ? (j.override.scores?.[rc.value] ?? 100) : 100; rl.value = [...rl.options].reverse().find((o) => Number(o.value) <= sc)?.value ?? 100; }
}
$('devOn').onclick = async () => { try { await api('/api/dev', { password: $('devPw').value }); $('devPw').value = ''; await paintDev(); await refreshModels(); } catch (e) { $('devState').textContent = e.message; } };
$('devOff').onclick = async () => { await api('/api/dev', { off: true }); await paintDev(); const cur = status.model?.file; status = { ...status, ...(await api('/api/status')) }; const c = characters.find((x) => x.nude === cur); await refreshModels(c ? c.file : status.model?.file); await useModel(c ? c.file : status.model?.file); };
$('relLevel').onchange = async () => { await api('/api/relationship', { name: $('relChar').value, score: Number($('relLevel').value) }); await refreshModels(status.model?.file); };
$('relChar').onchange = () => paintDev();
$('relOff').onclick = async () => { await api('/api/relationship', { off: true }); await paintDev(); await refreshModels(status.model?.file); };
$('fullReset').onclick = async () => {
  if (!confirm('Full reset wipes chat history, relationship levels, node calibration and developer mode, and disconnects the GitHub sign-in. Her memory is kept. Continue?')) return;
  await api('/api/reset', { confirm: 'RESET' }); location.reload();
};
async function useModel(file) {
  await api('/api/settings', { activeModel: file }); status = { ...status, ...(await api('/api/status')) };
  await showModel(file); await refreshModels(file);
}
async function boot() {
  status = await api('/api/status');
  viewer = new RoxanneViewer($('view'), ROXANNE_RIG);
  $('banner').hidden = status.persona || !status.owner;
  if (!status.persona) $('banner').textContent = 'Roxanne’s persona and memory have not been loaded yet, so a generic prompt is in use. Sign in with GitHub in Settings.';
  await showModel(status.model?.file ?? ROXANNE_RIG.file); await refreshHeader(undefined, status.model?.file).catch(() => {});
  viewer.onError = (m) => add('err', m);
  await applyBackground().catch(() => {});
  window.__companion = { viewer, send };
}

$('form').addEventListener('submit', (e) => { e.preventDefault(); const t = $('input').value; $('input').value = ''; send(t); });
$('input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('form').requestSubmit(); } });
$('stop').onclick = () => { api('/api/chat/stop', {}); stopVoice(); };
$('stopVoice').onclick = () => stopVoice();
$('clear').onclick = async () => { await api('/api/chat/clear', {}); log.textContent = ''; };

const dlg = $('settings'), sf = $('settingsForm'); let activeBefore = null;
const get = (o, p) => p.split('.').reduce((a, k) => a?.[k], o);
async function refreshLlm(current) {
  const sel = $('llmSel'), out = $('llmOut'); out.textContent = 'Looking for models…';
  const base = sf.elements['openai.baseUrl'].value.trim();
  let r; try { r = await api('/api/llm/models' + (base ? `?baseUrl=${encodeURIComponent(base)}` : '')); } catch (e) { r = { models: [], serverUp: false }; }
  const want = current ?? sel.value; sel.length = 0;
  for (const m of r.models) sel.append(new Option(m.size ? `${m.name} (${(m.size / 1e9).toFixed(1)} GB)` : m.name, m.name));
  if (want && !r.models.some((m) => m.name === want)) sel.append(new Option(`${want} (not found)`, want));
  sel.value = r.models.some((m) => m.name === want) ? want : (r.models[0]?.name ?? want ?? '');
  out.textContent = r.models.length ? (r.serverUp ? `${r.models.length} model(s) found.` : 'Server is not running; showing models found on disk. Start Ollama to use one.') : 'No models found. Start Ollama and pull a model, then press Find models.';
  if (r.models.length && sel.value !== want) { out.textContent += ` "${want}" is not installed, so "${sel.value}" is selected.`; }
}
$('llmRefresh').onclick = () => refreshLlm();
$('llmSel').onchange = async () => { await api('/api/settings', { openai: { model: $('llmSel').value } }); $('llmOut').textContent = `Default model set to ${$('llmSel').value}.`; };
$('settingsBtn').onclick = async () => {
  const s = await api('/api/settings'); await refreshLlm(s.openai?.model);
  await refreshAgents(s.activeAgent); activeBefore = s.activeAgent ?? null; await refreshModels(); await refreshAuth(); await paintDev();
  $('roots').value = (s.tools.roots ?? []).join('\n');
  for (const el of sf.elements) if (el.name) { const v = get(s, el.name); if (el.type === 'checkbox') el.checked = !!v; else el.value = v ?? ''; }
  dlg.showModal();
};
async function refreshAgents(active) {
  const { agents } = await api('/api/agents'); const sel = $('agentSel');
  sel.length = 1; for (const a of agents) sel.append(new Option(`${a.name}${a.model ? ` (${a.model})` : ''}`, a.slug));
  sel.value = active ?? '';
}
fetch('/build.json').then((r) => r.json()).then((b) => { $('buildId').textContent = `build ${b.commit} · ${b.built.slice(0, 16).replace('T', ' ')} UTC`; document.title = `Alongside (${b.commit})`; }).catch(() => {});
let authTimer = null;
function paintAuth(a) {
  $('authIn').hidden = a.signedIn; $('authOut').hidden = !a.signedIn;
  $('authState').textContent = a.signedIn ? `Signed in as ${a.login}${a.owner ? ' (owner)' : ''}. Your agents, memory and repos are those of this GitHub account.` : a.pending ? `Enter code ${a.pending.userCode} at ${a.pending.verificationUri}` : (a.error ?? (a.configured ? 'Not signed in. Sign in with GitHub to use Letta agents, memory and repo tools.' : 'Not signed in. This build has no GitHub sign-in set up yet.'));
  $('authIn').disabled = !a.configured;
}
async function refreshAuth() { const a = await api('/api/auth'); paintAuth(a); return a; }
async function afterAuthChange() { status = { ...status, ...(await api('/api/status')) }; await refreshAgents(); await refreshModels(); }
$('authIn').onclick = async () => {
  $('authState').textContent = 'Contacting GitHub…'; $('authIn').disabled = true;
  try {
    const s = await api('/api/auth/start', {}); $('authIn').disabled = false; window.open(s.verificationUri, '_blank');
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
  } catch (e) { $('authState').textContent = e.message; $('authIn').disabled = false; }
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
let voicePoll = null;
async function paintVoiceSetup() {
  const j = await api('/api/voice/setup'); const log = $('voiceLog'); log.hidden = !j.log.length; log.textContent = j.log.join('\n'); log.scrollTop = log.scrollHeight;
  $('voiceSetup').disabled = j.running;
  if (!j.running) { clearInterval(voicePoll); voicePoll = null; if (j.done) { status = { ...status, ...(await api('/api/status')) }; const s = await api('/api/settings'); const py = document.querySelector('[name="voice.python"]'); if (py) py.value = s.voice.python; const en = document.querySelector('[name="voice.enabled"]'); if (en) en.checked = !!s.voice.enabled; $('voiceOut').textContent = 'Roxanne voice is installed and turned on.'; } else if (j.error) $('voiceOut').textContent = j.error; }
}
$('voiceSetup').onclick = async () => { $('voiceOut').textContent = 'Setting up…'; await api('/api/voice/setup', {}); await paintVoiceSetup(); voicePoll ||= setInterval(() => paintVoiceSetup().catch(() => {}), 1500); };
$('voiceTest').onclick = async () => {
  const out = $('voiceOut'); out.textContent = 'Testing…'; $('voiceTest').disabled = true;
  try {
    const on = document.querySelector('[name="voice.enabled"]')?.checked;
    if (on) { await api('/api/settings', { voice: { enabled: true, python: document.querySelector('[name="voice.python"]').value || 'python', port: Number(document.querySelector('[name="voice.port"]').value) || 5200 } }); status = { ...status, ...(await api('/api/status')) }; const w = await fetchVoice('Hello. This is my voice.'); if (w) await playBlob(w); out.textContent = 'Roxanne voice is working.'; }
    else if (!('speechSynthesis' in window) || !speechSynthesis.getVoices().length) out.textContent = 'This system has no speech voices installed (Windows Settings > Time & language > Speech).';
    else { playSystem('Hello. This is the system voice.'); out.textContent = 'Playing the system voice.'; }
  } catch (e) { out.textContent = `Voice failed: ${e.message}`; } finally { $('voiceTest').disabled = false; }
};
$('impBtn').onclick = async () => {
  const out = $('impOut'); out.textContent = 'Importing… this can take a while for long histories.'; $('impBtn').disabled = true;
  try {
    const r = await api('/api/letta/import', { baseUrl: $('impUrl').value.trim(), apiKey: $('impKey').value });
    out.textContent = r.results.length ? r.results.map((x) => `${x.name}: ${x.blocks} memory blocks, ${x.messages} messages${x.agentFile ? ', agent file saved' : ''}${x.note ? ` (${x.note})` : ''}`).join('\n') : 'No agents found on that server.';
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

// ---- Node calibration screen ----
const nd = { file: null, nodes: [], profile: null, rig: null };
const AXN = ['X', 'Y', 'Z'];
const axisI = () => Number($('nodeAxis').value), selNode = () => $('nodeList').value || null;
const limitOf = (n, a) => nd.profile?.limits?.[n]?.[a] ?? null;
function nodeInfo() {
  const n = selNode(); const sl = $('nodeSlider'); sl.disabled = !n; if (!n) { $('nodeInfo').textContent = 'Select a node.'; return; }
  const a = axisI(), cur = viewer.current(n), lim = limitOf(n, a), def = nd.profile.defaults[n] ?? nd.rig.rest[n] ?? [0, 0, 0];
  sl.min = lim ? lim[0] : -180; sl.max = lim ? lim[1] : 180; sl.value = cur[a];
  $('nodeInfo').textContent = `${n}\nX ${cur[0].toFixed(0)}° · Y ${cur[1].toFixed(0)}° · Z ${cur[2].toFixed(0)}°\n${AXN[a]}: default ${def[a]}°, min ${lim ? lim[0] + '°' : 'not set'}, max ${lim ? lim[1] + '°' : 'not set'}`;
}
function fillNodes() {
  const terms = $('nodeFilter').value.toLowerCase().split(/\s+/).filter(Boolean), keep = selNode(); const l = $('nodeList'); l.length = 0;
  for (const n of nd.nodes) if (terms.every((t) => n.toLowerCase().includes(t))) l.append(new Option(n + (nd.profile.defaults[n] || nd.profile.limits[n] ? '  ●' : ''), n));
  if (keep && [...l.options].some((o) => o.value === keep)) l.value = keep; nodeInfo();
}
async function nodeCall(body) {
  try { const r = await api('/api/calibration', { file: nd.file, ...body }); nd.profile = r.profile; nd.rig = r.rig; viewer.setRig(r.rig); fillNodes(); return r; }
  catch (e) { $('nodeInfo').textContent = e.message; return null; }
}
async function openNodes() {
  nd.file = status.model?.file ?? ROXANNE_RIG.file; const r = await api(`/api/calibration?file=${encodeURIComponent(nd.file)}`);
  Object.assign(nd, { nodes: viewer.boneNames().filter((n) => r.nodes.includes(n)), profile: r.profile, rig: r.rig }); viewer.setRig(r.rig);
  const f = $('nodeFrom'); f.length = 0; for (const m of (await api('/api/models')).models) if (m.file !== nd.file) f.append(new Option(m.name, m.file));
  $('oriAxis').value = '0'; $('oriSlider').value = nd.profile.orientation[0]; $('nodeDlg').show(); fillNodes();
}
$('nodesBtn').onclick = () => openNodes().catch((e) => add('err', e.message));
$('nodeClose').onclick = () => { $('nodeDlg').close(); viewer.applyDefaults(); viewer.setOrientation(nd.profile?.orientation); };
$('nodeFilter').oninput = fillNodes; $('nodeList').onchange = nodeInfo; $('nodeAxis').onchange = nodeInfo;
$('nodeSlider').oninput = () => { const n = selNode(); if (!n) return; const c = viewer.current(n); c[axisI()] = Number($('nodeSlider').value); viewer.edit(n, c); nodeInfo(); };
$('nDef').onclick = () => { const n = selNode(); if (n) nodeCall({ op: 'setDefault', node: n, xyz: viewer.current(n) }); };
$('nDefAll').onclick = () => nodeCall({ op: 'setDefaults', pose: Object.fromEntries(nd.nodes.filter((n) => viewer.edited[n]).map((n) => [n, viewer.current(n)])) });
$('nMin').onclick = () => { const n = selNode(); if (n) nodeCall({ op: 'setLimit', node: n, axis: axisI(), min: viewer.current(n)[axisI()] }); };
$('nMax').onclick = () => { const n = selNode(); if (n) nodeCall({ op: 'setLimit', node: n, axis: axisI(), max: viewer.current(n)[axisI()] }); };
$('nClr').onclick = () => { const n = selNode(); if (n) nodeCall({ op: 'clearLimit', node: n, axis: axisI() }); };
$('nRst').onclick = () => { const n = selNode(); if (!n) return; delete viewer.edited[n]; viewer.offsets[n] = [...(nd.profile.defaults[n] ?? nd.rig.rest[n] ?? [0, 0, 0])]; viewer.applyPose(); nodeInfo(); };
$('nRstAll').onclick = () => { viewer.applyDefaults(); nodeInfo(); };
$('nAuth').onclick = () => { viewer.authoredPose(); nodeInfo(); };
$('oriAxis').onchange = () => { $('oriSlider').value = (nd.profile.orientation)[Number($('oriAxis').value)]; };
$('oriSlider').oninput = () => { const o = [...nd.profile.orientation]; o[Number($('oriAxis').value)] = Number($('oriSlider').value); nd.profile.orientation = o; viewer.setOrientation(o); };
$('oriSet').onclick = () => nodeCall({ op: 'setOrientation', xyz: nd.profile.orientation });
$('nCopy').onclick = async () => { const from = $('nodeFrom').value; if (!from) return; const r = await nodeCall({ op: 'transfer', from }); if (r?.transfer) { $('nodeInfo').textContent = `Copied ${r.transfer.matched} nodes. ${r.transfer.unmatched.length} had no match and need setting by hand${r.transfer.unmatched.length ? ': ' + r.transfer.unmatched.slice(0, 12).join(', ') : ''}.`; viewer.applyDefaults(); } };
$('nExp').onclick = async () => { const j = await api('/api/calibration/export'); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(j, null, 2)], { type: 'application/json' })); a.download = 'alongside-calibration.json'; a.click(); };
$('nImp').onclick = () => $('nFile').click();
$('nFile').onchange = async () => { const f = $('nFile').files[0]; $('nFile').value = ''; if (!f) return; const r = await fetch('/api/calibration/import', { method: 'POST', headers: { 'X-Companion': '1', 'Content-Type': 'application/json' }, body: await f.text() }).then((x) => x.json()); await openNodes(); $('nodeInfo').textContent = r.error ?? `Imported ${r.imported.length} model profile(s); ${r.skipped.length} skipped (model not installed).`; };

// ---- Backgrounds ----
async function applyBackground() { const j = await api('/api/backgrounds'); await viewer.setBackground(j.backgrounds.find((b) => b.id === j.active)); }
let bgs = [];
async function bgPaint(active) {
  const j = await api('/api/backgrounds'); bgs = j.backgrounds; const l = $('bgList'); l.length = 0;
  for (const b of bgs) l.append(new Option(`${b.label}${b.id === (active ?? j.active) ? '  (in use)' : ''}${b.imported ? `  [imported ${b.kind === 'glb' ? '3D scene' : 'image'}]` : ''}`, b.id));
  l.value = active ?? j.active;
}
$('bgBtn').onclick = () => { $('bgMsg').textContent = ''; bgPaint().then(() => $('bgDlg').show()).catch((e) => add('err', e.message)); };
$('bgClose').onclick = () => $('bgDlg').close();
$('bgUse').onclick = async () => { const id = $('bgList').value; if (!id) return; try { const r = await api('/api/backgrounds/select', { id }); await viewer.setBackground(r.background); await bgPaint(); } catch (e) { $('bgMsg').textContent = e.message; } };
$('bgList').ondblclick = () => $('bgUse').click();
$('bgImp').onclick = () => $('bgFile').click();
$('bgFile').onchange = async () => {
  const f = $('bgFile').files[0]; $('bgFile').value = ''; if (!f) return; $('bgMsg').textContent = `Importing ${f.name}…`;
  try { const res = await fetch('/api/backgrounds?name=' + encodeURIComponent(f.name), { method: 'POST', headers: { 'X-Companion': '1', 'Content-Type': 'application/octet-stream' }, body: f }); const j = await res.json(); if (!res.ok) throw new Error(j.error); await applyBackground(); await bgPaint(); $('bgMsg').textContent = 'Imported and in use.'; }
  catch (e) { $('bgMsg').textContent = e.message; }
};
$('bgDel').onclick = async () => {
  const b = bgs.find((x) => x.id === $('bgList').value); if (!b?.imported) { $('bgMsg').textContent = 'Only imported backgrounds can be deleted.'; return; }
  const res = await fetch('/api/backgrounds/' + encodeURIComponent(b.file), { method: 'DELETE', headers: { 'X-Companion': '1' } }); if (!res.ok) { $('bgMsg').textContent = (await res.json()).error; return; }
  await applyBackground(); await bgPaint();
};

// ---- Animations ----
const an = { file: null, rows: [], edit: null, nodes: [] };
const selAnim = () => an.rows.find((r) => r.name === $('animList').value) ?? null;
const animFile = () => status.model?.file ?? ROXANNE_RIG.file;
const animPost = (body) => api('/api/animations', { file: an.file, ...body });
function animInfoPaint() {
  const a = selAnim(); $('aPlay').disabled = !a; $('aRev').disabled = !a?.canRevert; $('aRen').disabled = !a || a.origin === 'builtin'; $('aDel').disabled = !a || a.origin === 'builtin';
  $('animInfo').textContent = a ? `${a.frames.length} frame(s), ${a.frames.reduce((s, f) => s + f.move + f.hold, 0).toFixed(1)} s, ${a.origin === 'builtin' ? 'built in' : a.origin === 'auto' ? 'kept automatically from something she did' : 'saved'}${a.edited ? ' (edited)' : ''}${a.versions ? `, ${a.versions} earlier version(s)` : ''}` : '';
  if (a) animEditOpen(a, false);
}
function animPaint(keep) {
  const l = $('animList'); l.length = 0; for (const r of an.rows) l.append(new Option(`${r.name}${r.origin === 'auto' ? '  (recent)' : r.origin === 'builtin' ? '  (built in)' : ''}${r.edited ? '  *' : ''}`, r.name));
  if (keep && an.rows.some((r) => r.name === keep)) l.value = keep; animInfoPaint();
}
async function animRefresh(keep) { an.file = animFile(); const j = await api(`/api/animations?file=${encodeURIComponent(an.file)}`); an.rows = j.animations; animPaint(keep ?? $('animList').value); }
$('animBtn').onclick = async () => {
  try { an.file = animFile(); const cal = await api(`/api/calibration?file=${encodeURIComponent(an.file)}`); an.nodes = viewer.boneNames().filter((n) => cal.nodes.includes(n)); await animRefresh(); $('animDlg').show(); } catch (e) { add('err', e.message); }
};
$('animClose').onclick = () => { $('animDlg').close(); };
$('animList').onchange = animInfoPaint;
$('aPlay').onclick = () => { const a = selAnim(); if (a) viewer.play([{ type: 'animation', id: `gesture:${a.name}`, frames: a.frames, speed: a.speed }]); };
const animDo = async (body, keep) => { try { const j = await animPost(body); an.rows = j.animations; animPaint(keep); } catch (e) { $('animInfo').textContent = e.message; } };
$('aRev').onclick = () => { const a = selAnim(); if (a) animDo({ op: 'revert', name: a.name }, a.name); };
$('aDel').onclick = () => { const a = selAnim(); if (a && confirm(`Delete "${a.name}"?`)) animDo({ op: 'delete', name: a.name }); };
$('aRen').onclick = () => { const a = selAnim(); const to = a && prompt('New name', a.name); if (to) animDo({ op: 'rename', name: a.name, to }, to.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_')); };
$('aNew').onclick = () => animEditOpen({ name: '', frames: [{ move: 0.4, hold: 0.2, nodes: {} }], speed: 1, isNew: true }, true);
function animEditOpen(a, scroll) {
  an.edit = { name: a.name, speed: a.speed ?? 1, frames: JSON.parse(JSON.stringify(a.frames)), frame: 0, isNew: !!a.isNew };
  $('aEdit').hidden = false; $('aEditTitle').textContent = a.isNew ? 'New animation' : `Edit "${a.name}"`; $('aName').value = a.name; $('aName').disabled = !a.isNew;
  const pick = $('aNodePick'); pick.length = 0; for (const n of an.nodes) pick.append(new Option(n, n)); animFramePaint(); void scroll;
}
function animFramePaint() {
  const e = an.edit, s = $('aFrame'); s.length = 0; e.frames.forEach((_, i) => s.append(new Option(`Frame ${i + 1}`, i))); s.value = e.frame;
  const f = e.frames[e.frame]; $('aMove').value = f.move; $('aHold').value = f.hold; const box = $('aRows'); box.textContent = '';
  for (const [n, xyz] of Object.entries(f.nodes)) {
    const row = document.createElement('div'); row.className = 'arow'; const nm = document.createElement('span'); nm.textContent = n; nm.title = n; row.append(nm);
    xyz.forEach((v, i) => { const inp = document.createElement('input'); inp.type = 'number'; inp.step = '1'; inp.value = v; inp.title = 'XYZ'[i]; inp.oninput = () => { f.nodes[n][i] = Number(inp.value) || 0; }; row.append(inp); });
    const x = document.createElement('button'); x.type = 'button'; x.textContent = '×'; x.onclick = () => { delete f.nodes[n]; animFramePaint(); }; row.append(x); box.append(row);
  }
}
$('aFrame').onchange = () => { an.edit.frame = Number($('aFrame').value); animFramePaint(); };
$('aMove').oninput = () => { an.edit.frames[an.edit.frame].move = Number($('aMove').value) || 0.4; };
$('aHold').oninput = () => { an.edit.frames[an.edit.frame].hold = Number($('aHold').value) || 0; };
$('aAddNode').onclick = () => { const n = $('aNodePick').value; if (!n) return; const f = an.edit.frames[an.edit.frame]; f.nodes[n] ??= [...(viewer.rig.rest[n] ?? [0, 0, 0])]; animFramePaint(); };
$('aAddFrame').onclick = () => { const e = an.edit; const f = JSON.parse(JSON.stringify(e.frames[e.frame])); e.frames.splice(e.frame + 1, 0, f); e.frame++; animFramePaint(); };
$('aDelFrame').onclick = () => { const e = an.edit; if (e.frames.length < 2) return; e.frames.splice(e.frame, 1); e.frame = Math.min(e.frame, e.frames.length - 1); animFramePaint(); };
$('aTry').onclick = () => viewer.play([{ type: 'animation', id: 'try', frames: an.edit.frames, speed: an.edit.speed }]);
$('aSave').onclick = async () => { const e = an.edit; const name = e.isNew ? $('aName').value : e.name; await animDo({ op: 'save', name, frames: e.frames, speed: e.speed }, name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_')); };
