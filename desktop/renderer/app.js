import { RoxanneViewer } from './viewer.js';
import { initScene } from './scene.js';
import { ROXANNE_RIG } from '../shared/rig.js';
import { setListening, enrollVoice, refreshVoice } from './listen.js';

const $ = (id) => document.getElementById(id);
const api = async (path, body) => {
  const res = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Companion': '1' }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
  return j;
};

let viewer, status, busy = false, sceneEditor;
const log = $('log');
const IMG = /\n?\[image:(\d{10,}-[a-z0-9-]{1,40}\.(?:png|jpg|webp))\]/g;
function add(kind, text, rel) { const d = document.createElement('div'); d.className = `msg ${kind}`; const pics = [...String(text).matchAll(IMG)].map((m) => m[1]); d.textContent = String(text).replace(IMG, ''); for (const f of pics) { const a = document.createElement('a'); a.href = `/api/art/${f}`; a.target = '_blank'; a.rel = 'noopener'; const i = document.createElement('img'); i.src = `/api/art/${f}`; i.alt = 'Generated picture'; i.className = 'art'; i.loading = 'lazy'; a.append(i); d.append(a); } log.append(d); if (rel) tagRel(d, rel); log.scrollTop = log.scrollHeight; return d; }
/** Developer mode only: shows how many points a message added or took. */
function tagRel(el, rel) {
  if (!Number.isFinite(rel?.delta)) return; el.querySelector('.rel')?.remove();
  const d = Math.round(rel.delta * 100) / 100; const t = document.createElement('span'); t.className = `rel${d < 0 ? ' neg' : ''}`;
  const x = Number.isFinite(rel.extra) && rel.extra ? ` ${rel.extra > 0 ? '+' : ''}${rel.extra} from hearsay${rel.from?.length ? ` (${rel.from.join(', ')})` : ''}` : '';
  t.textContent = `${d > 0 ? '+' : ''}${d} points${x}${Number.isFinite(rel.score) ? ` → ${Math.round(rel.score)}${rel.level ? ` (${rel.level})` : ''}` : ''}`; el.append(t);
}
function paintRel(rel, who) { const b = $('relBar'); if (!rel) { b.hidden = true; return; } b.hidden = false; b.textContent = `Developer: ${rel.name ?? who} · ${rel.level} · ${Math.round(rel.score)} points`; }
/** Each character keeps its own conversation: switching characters shows only what was said with that character. */
let histSig = '';
async function loadHistory() {
  const j = await api('/api/history'); log.textContent = ''; histSig = j.sig ?? '';
  for (const m of j.messages) add(m.role === 'user' ? 'user' : 'bot', m.content, m.rel);
  paintRel(j.rel, j.character);
}
// Chats sync across devices: while idle, look for messages that arrived from another device and repaint when there are some.
setInterval(async () => {
  if (busy || document.hidden) return;
  try { const j = await api('/api/history'); if (j.sig && j.sig !== histSig && !busy) await loadHistory(); } catch { /* offline */ }
}, 6000);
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
  const um = add('user', text); setBusy(true);
  try {
    const r = await api('/api/chat', { message: text });
    add('bot', r.text); if (r.rel) { tagRel(um, r.rel); paintRel(r.rel); }
    for (const m of r.relationshipMessages ?? []) add('sys', m);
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
    paintParts(file); sceneEditor?.load?.();
    $('state').textContent = '';
    if (status.model && status.model.controllable === false) add('err', `“${file}” has no head, arm or tail joints the app could find, so body gestures are off for this model.`);
  } catch (e) { add('err', `Could not load model: ${e.message}`); }
}
async function refreshModels(active) {
  const { models, active: cur } = await api('/api/models'); const sel = $('modelSel'); sel.length = 0;
  for (const m of models) sel.append(new Option(`${m.name}${m.builtin ? ' (built in)' : ''}${m.controllable === false ? ' - no body gestures' : ''}`, m.file));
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
$('devOn').onclick = async () => { try { await api('/api/dev', { password: $('devPw').value }); $('devPw').value = ''; await paintDev(); await refreshModels(); await loadHistory(); } catch (e) { $('devState').textContent = e.message; } };
$('devOff').onclick = async () => { await api('/api/dev', { off: true }); await paintDev(); const cur = status.model?.file; await useModel(characters.find((c) => c.nude === cur)?.file ?? cur); };
$('relLevel').onchange = async () => { await api('/api/relationship', { name: $('relChar').value, score: Number($('relLevel').value) }); await refreshModels(status.model?.file); await loadHistory(); };
$('relChar').onchange = () => paintDev();
$('relOff').onclick = async () => { await api('/api/relationship', { off: true }); await paintDev(); await refreshModels(status.model?.file); await loadHistory(); };
$('fullReset').onclick = async () => {
  if (!confirm('Full reset wipes chat history, relationship levels, node calibration and developer mode, and disconnects Letta agents and the GitHub sign-in. Letta agents themselves are not deleted. Continue?')) return;
  await api('/api/reset', { confirm: 'RESET' }); location.reload();
};
async function useModel(file) {
  await api('/api/settings', { activeModel: file }); status = { ...status, ...(await api('/api/status')) };
  await showModel(file); await refreshModels(file); await loadHistory().catch(() => {});
}
async function boot() {
  status = await api('/api/status');
  viewer = new RoxanneViewer($('view'), ROXANNE_RIG);
  $('banner').hidden = status.persona || !status.owner;
  if (!status.persona) $('banner').textContent = 'Roxanne’s persona and memory have not been loaded yet, so a generic prompt is in use. Sign in with GitHub, or import her Letta agent in Settings.';
  await showModel(status.model?.file ?? ROXANNE_RIG.file); await refreshHeader(undefined, status.model?.file).catch(() => {}); await loadHistory().catch(() => {});
  sceneEditor = initScene({ viewer, $, api, getName: () => characters.find((c) => c.file === ($('charSel').value) || c.nude === status.model?.file)?.name ?? $('charSel').selectedOptions[0]?.textContent ?? '' });
  sceneEditor.load();
  window.__companion = { viewer, send, sceneEditor };
}

$('form').addEventListener('submit', (e) => { e.preventDefault(); const t = $('input').value; $('input').value = ''; send(t); });
$('input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('form').requestSubmit(); } });
$('stop').onclick = () => { api('/api/chat/stop', {}); speechSynthesis?.cancel(); stopVoice(); viewer.setSpeaking(false); };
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
  await refreshAgents(s.activeAgent, s.loonaAgent); activeBefore = `${s.activeAgent ?? ''}|${s.loonaAgent ?? ''}`; await refreshModels(); await refreshAuth(); await paintDev(); await paintCommunity().catch(() => {}); paintArt().catch(() => {});
  $('roots').value = (s.tools.roots ?? []).join('\n');
  for (const el of sf.elements) if (el.name) { const v = get(s, el.name); if (el.type === 'checkbox') el.checked = !!v; else el.value = v ?? ''; }
  dlg.showModal();
};
async function refreshAgents(active, loona) {
  const { agents } = await api('/api/agents');
  for (const [sel, v] of [[$('agentSel'), active], [$('loonaSel'), loona]]) { sel.length = 1; for (const a of agents) sel.append(new Option(`${a.name}${a.model ? ` (${a.model})` : ''}`, a.slug)); sel.value = v ?? ''; }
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
    status = { ...status, ...(await api('/api/status')) }; await showModel(j.active); await refreshModels(j.active); refreshPersonality();
    out.textContent = `Imported ${f.name}: ${j.nodes} joints.`;
  } catch (e) { out.textContent = `Import failed: ${e.message}`; } finally { $('modelImp').disabled = false; }
};
$('modelDel').onclick = async () => {
  const file = $('modelSel').value; if (!file || !confirm(`Remove “${file}” from this app?`)) return;
  try { const res = await fetch('/api/models/' + encodeURIComponent(file), { method: 'DELETE', headers: { 'X-Companion': '1' } }); if (!res.ok) throw new Error((await res.json()).error);
    status = { ...status, ...(await api('/api/status')) }; await showModel(status.model?.file ?? ROXANNE_RIG.file); await refreshModels(status.model?.file); $('modelOut').textContent = 'Removed.'; }
  catch (e) { $('modelOut').textContent = `Remove failed: ${e.message}`; }
};
async function refreshPersonality() {
  try {
    const p = await api('/api/personality'), m = await api('/api/mood');
    $('persDel').disabled = !p.has;
    $('persOut').textContent = p.has ? `Using your uploaded personality for ${p.char}: ${p.summary}` : `No uploaded personality for ${p.char}. Upload a .md / .txt file, or a .json character card. Optional front matter: name, baseline (a mood such as playful, calm, smug, tired), volatility (0.3 steady to 2 dramatic).`;
    $('moodOut').textContent = `${p.char} feels ${m.mood} right now.`;
  } catch { /* settings page only */ }
}
$('persImp').onclick = () => $('persFile').click();
$('persFile').onchange = async () => {
  const f = $('persFile').files[0]; $('persFile').value = ''; if (!f) return;
  try {
    const res = await fetch('/api/personality?name=' + encodeURIComponent(f.name), { method: 'POST', headers: { 'X-Companion': '1', 'Content-Type': 'text/plain' }, body: f });
    const j = await res.json(); if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
    await refreshPersonality(); $('persOut').textContent = `Uploaded for ${j.char}: ${j.summary}`;
  } catch (e) { $('persOut').textContent = `Upload failed: ${e.message}`; }
};
// ---- research review: every fact with its source and the exact quote, so nothing hallucinated gets in unseen ----
const STATUS_TEXT = { verified: 'verified by 2+ sites', single: 'single source', player: 'from you' };
function renderReport(r) {
  const box = $('resReview'), list = $('resList'); list.textContent = '';
  if (!r) { box.hidden = true; $('resDiscard').disabled = true; return; }
  box.hidden = false; $('resDiscard').disabled = false;
  const head = document.createElement('p'); head.textContent = `${r.char}: ${r.variant === 'canon' ? `canon (${r.franchise || 'player description'})` : r.variant.replace(/^fan:/, 'fan-made version: ')}${r.applied ? ' — applied' : ''}. ${r.items.length} facts found, ${r.skipped.length} sources skipped.`; list.append(head);
  for (const cat of ['personality', 'speech', 'likes', 'dislikes', 'backstory', 'relationships', 'abilities', 'appearance', 'memory']) {
    const items = r.items.filter((i) => i.category === cat); if (!items.length) continue;
    const h = document.createElement('h5'); h.textContent = cat[0].toUpperCase() + cat.slice(1); list.append(h);
    for (const i of items) {
      const row = document.createElement('div'), cb = document.createElement('input'); cb.type = 'checkbox'; cb.dataset.id = i.id; cb.checked = r.applied ? (r.appliedIds ?? []).includes(i.id) : i.status !== 'single';
      const lab = document.createElement('label'); lab.append(cb, ` ${i.claim} `); const badge = document.createElement('small'); badge.textContent = `[${STATUS_TEXT[i.status] ?? i.status}]`; lab.append(badge); row.append(lab);
      const det = document.createElement('details'), sum = document.createElement('summary'); sum.textContent = `${i.sources.length} source${i.sources.length === 1 ? '' : 's'}`; det.append(sum);
      for (const src of i.sources) { const p = document.createElement('div'); const q = document.createElement('q'); q.textContent = src.quote; p.append(q, ' — '); if (/^https?:/.test(src.url)) { const a = document.createElement('a'); a.href = src.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = src.domain; p.append(a); } else p.append(src.title || src.domain); det.append(p); }
      row.append(det); list.append(row);
    }
  }
  if (r.skipped.length) { const det = document.createElement('details'), sum = document.createElement('summary'); sum.textContent = `${r.skipped.length} sources skipped`; det.append(sum); for (const s of r.skipped) { const p = document.createElement('div'); p.textContent = `${s.url}: ${s.reason}`; det.append(p); } list.append(det); }
}
let resTimer = 0;
async function refreshResearch() {
  try {
    const r = await api('/api/research'); renderReport(r.report);
    const j = r.job; $('resStatus').textContent = j ? (j.error ? `Research failed: ${j.error}` : j.done ? 'Research ready: check each fact, then apply.' : `Researching… ${j.step}`) : '';
    clearTimeout(resTimer); if (j && !j.done) resTimer = setTimeout(refreshResearch, 1500);
  } catch { /* settings page only */ }
}
$('resGo').onclick = async () => {
  const fan = [$('resFanLabel'), $('resFanDesc'), $('resFanLink'), $('resFanWhere')].some((e) => e.value.trim()) ? { label: $('resFanLabel').value, description: $('resFanDesc').value, link: $('resFanLink').value, where: $('resFanWhere').value } : null;
  try { const r = await api('/api/research', { hint: $('resHint').value, fan }); $('resStatus').textContent = r.message ?? 'Researching…'; if (r.started) refreshResearch(); }
  catch (e) { $('resStatus').textContent = `Could not start: ${e.message}`; }
};
$('resApply').onclick = async () => {
  const ids = [...$('resList').querySelectorAll('input[type=checkbox]:checked')].map((c) => c.dataset.id);
  try { const r = await api('/api/research/apply', { ids, baseline: $('resBase').value, volatility: Number($('resVol').value) }); $('resStatus').textContent = `Applied ${r.facts} facts from ${r.sources} sources.`; await refreshPersonality(); await refreshResearch(); }
  catch (e) { $('resStatus').textContent = `Apply failed: ${e.message}`; }
};
$('resDiscard').onclick = async () => { if (!confirm('Discard this research?')) return; await fetch('/api/research', { method: 'DELETE', headers: { 'X-Companion': '1' } }); await refreshResearch(); };
refreshResearch();
$('persDel').onclick = async () => {
  if (!confirm('Remove the uploaded personality for this character?')) return;
  await fetch('/api/personality', { method: 'DELETE', headers: { 'X-Companion': '1' } }); await refreshPersonality();
};
refreshPersonality();
$('impBtn').onclick = async () => {
  const out = $('impOut'); out.textContent = 'Importing… this can take a while for long histories.'; $('impBtn').disabled = true;
  try {
    const r = await api('/api/letta/import', { baseUrl: $('impUrl').value.trim(), apiKey: $('impKey').value });
    out.textContent = r.results.length ? r.results.map((x) => `${x.name}: ${x.blocks} memory blocks, ${x.messages} messages${x.agentFile ? ', agent file saved' : ''}`).join('\n') : 'No agents found on that server.';
    $('impKey').value = ''; await refreshAgents($('agentSel').value);
  } catch (e) { out.textContent = `Import failed: ${e.message}`; } finally { $('impBtn').disabled = false; }
};
$('impFileBtn').onclick = async () => {
  const out = $('impOut'); const f = $('impFile').files[0]; if (!f) { out.textContent = 'Choose a file first.'; return; }
  try { const r = await api('/api/letta/import-file', { text: await f.text() }); out.textContent = r.results.map((x) => `${x.name}: ${x.blocks} memory blocks`).join('\n'); await refreshAgents($('agentSel').value); }
  catch (e) { out.textContent = `Import failed: ${e.message}`; }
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
  patch.activeAgent = patch.activeAgent || null; patch.loonaAgent = patch.loonaAgent || null;
  patch.tools = { ...(patch.tools ?? {}), roots: $('roots').value.split('\n').map((x) => x.trim()).filter(Boolean) };
  status = { ...status, ...(await api('/api/settings', patch)) };
  if (`${patch.activeAgent ?? ''}|${patch.loonaAgent ?? ''}` !== activeBefore) await loadHistory().catch(() => {});
  status.persona = (await api('/api/status')).persona;
  setListening(!!patch.listen?.enabled);
});
boot().then(() => api('/api/settings')).then((s) => setListening(!!s.listen?.enabled)).catch(() => {});
$('vpEnroll').onclick = async () => { $('vpEnroll').disabled = true; try { const e = await enrollVoice(20, (t) => { $('vpOut').textContent = `Keep talking normally… ${t}s`; }); const n = (await refreshVoice())?.count ?? 0; $('vpOut').textContent = e || `Saved (${n} recording${n === 1 ? '' : 's'}). Add more for a wider range of your voice.`; } catch (e) { $('vpOut').textContent = `Could not use the microphone: ${e.message}`; } finally { $('vpEnroll').disabled = false; } };
$('vpClear').onclick = async () => { await fetch('/api/voiceprint', { method: 'DELETE', headers: { 'X-Companion': '1' } }); await refreshVoice(); $('vpOut').textContent = 'Voiceprint removed.'; };
const paintArt = async () => { const r = await api('/api/art').catch(() => ({ files: [] })); $('artGallery').replaceChildren(...(r.files ?? []).slice(0, 8).map((f) => { const a = document.createElement('a'); a.href = `/api/art/${f}`; a.target = '_blank'; const i = document.createElement('img'); i.src = `/api/art/${f}`; i.alt = ''; a.append(i); return a; })); };
$('artGo').onclick = async () => { const p = $('artTry').value.trim(); if (!p) return; $('artGo').disabled = true; $('artOut').textContent = 'Drawing… this can take a minute.'; try { const r = await api('/api/art', { prompt: p }); $('artOut').textContent = r.error ? `Failed: ${r.error}` : `Done. Prompt used: ${r.prompt}`; await paintArt(); } catch (e) { $('artOut').textContent = `Failed: ${e.message}`; } finally { $('artGo').disabled = false; } };
$('vsShow').onclick = async () => { const r = await api('/api/voice-share'); $('vsOut').textContent = r.enabled ? `Address: ${r.addresses.join('  or  ') || '(no network found)'}\nToken: ${r.token}` : 'Turn on sharing and save settings first (and turn on the Roxanne voice).'; };
$('lisShow').onclick = async () => { const r = await api('/api/listen'); $('lisOut').textContent = r.details || 'Nothing yet.'; };
$('lisClear').onclick = async () => { await fetch('/api/listen', { method: 'DELETE', headers: { 'X-Companion': '1' } }); $('lisOut').textContent = 'Forgotten.'; };
// ---- character community ----
let lastPing = 0; const ping = () => { const t = Date.now(); if (t - lastPing > 30000) { lastPing = t; api('/api/active', {}).catch(() => {}); } };
for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(ev, ping, { passive: true });
async function paintCommunity(showLog) {
  const c = await api('/api/community'); $('comEnabled').checked = c.enabled; $('comIdle').value = c.idleMinutes;
  $('comState').textContent = c.enabled ? (c.away ? (c.busy ? 'They are chatting right now.' : `You have been away ${c.minutesIdle} min; they chat every few minutes (${c.thisSession} chats this time).`) : `Waiting until you have been away ${c.idleMinutes} min (${c.minutesIdle} so far).`) + (c.error ? ` Last problem: ${c.error}` : '') : 'Off.';
  if (showLog) { const box = $('comLog'); box.textContent = ''; for (const e of c.log) { const d = document.createElement('details'); const s = document.createElement('summary'); s.textContent = `${e.a} & ${e.b} · ${new Date(e.at).toLocaleString()} · closeness ${e.closeness}`; const p = document.createElement('div'); p.style.whiteSpace = 'pre-wrap'; p.textContent = e.lines.map((l) => `${l.who}: ${l.text}`).join('\n'); d.append(s, p); box.append(d); } if (!c.log.length) box.textContent = 'No conversations yet.'; }
}
$('comSave').onclick = async () => { await api('/api/community', { enabled: $('comEnabled').checked, idleMinutes: Number($('comIdle').value) || 60 }); await paintCommunity(); };
$('comShow').onclick = () => paintCommunity(true);

// ---- Node calibration screen ----
const nd = { file: null, nodes: [], profile: null, rig: null };
const AXN = ['X', 'Y', 'Z'];
const axisI = () => Number($('nodeAxis').value), selNode = () => $('nodeList').value || null;
const limitOf = (n, a) => nd.profile?.limits?.[n]?.[a] ?? null;
function nodeInfo() {
  const n = selNode(); const sl = $('nodeSlider'); sl.disabled = !n; if (!n) { $('nodeInfo').textContent = 'Select a node.'; return; }
  $('nodeLabel').value = nd.profile.labels?.[n] ?? '';
  const a = axisI(), cur = viewer.current(n), lim = limitOf(n, a), def = nd.profile.defaults[n] ?? nd.rig.rest[n] ?? [0, 0, 0];
  sl.min = lim ? lim[0] : -180; sl.max = lim ? lim[1] : 180; sl.value = cur[a];
  $('nodeInfo').textContent = `${n}\nX ${cur[0].toFixed(0)}° · Y ${cur[1].toFixed(0)}° · Z ${cur[2].toFixed(0)}°\n${AXN[a]}: default ${def[a]}°, min ${lim ? lim[0] + '°' : 'not set'}, max ${lim ? lim[1] + '°' : 'not set'}`;
}
function fillNodes() {
  const terms = $('nodeFilter').value.toLowerCase().split(/\s+/).filter(Boolean), keep = selNode(); const l = $('nodeList'); l.length = 0;
  for (const n of nd.nodes) { const lab = nd.profile.labels?.[n]; if (terms.every((t) => n.toLowerCase().includes(t) || (lab ?? '').toLowerCase().includes(t))) l.append(new Option((lab ? `${lab} — ` : '') + n + (nd.profile.defaults[n] || nd.profile.limits[n] ? '  ●' : ''), n)); }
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
$('nLabel').onclick = () => { const n = selNode(); if (n) nodeCall({ op: 'setLabel', node: n, label: $('nodeLabel').value }); };
$('nRescan').onclick = async () => {
  try {
    const r = await api('/api/rescan', { file: nd.file }); await showModel(nd.file); viewer.setRig(r.rig);
    Object.assign(nd, { nodes: viewer.boneNames().filter((n) => r.nodes.includes(n)), profile: r.profile, rig: r.rig }); fillNodes();
    const bits = [`${nd.nodes.length} nodes found`]; if (r.added.length) bits.push(`${r.added.length} new`); if (r.removed.length) bits.push(`${r.removed.length} gone`); if (r.unmatched.length) bits.push(`${r.unmatched.length} saved setting(s) match no node now: ${r.unmatched.slice(0, 6).join(', ')}`);
    $('nodeInfo').textContent = `Rescanned: ${bits.join(', ')}.`;
  } catch (e) { $('nodeInfo').textContent = e.message; }
};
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
