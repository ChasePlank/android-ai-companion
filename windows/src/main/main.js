import { app, BrowserWindow, ipcMain, protocol, safeStorage } from 'electron';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { MemoryManager } from '../core/memory.js';
import { GitHubStore } from '../core/github.js';
import { listModels, streamChat } from '../core/llm.js';
import { buildSystemPrompt, fitMessages } from '../core/prompt.js';
import { StreamCleaner, finalizeReply } from '../core/text.js';
import { RIGS } from '../core/rigs.js';

const ROOT = app.getAppPath();
const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.glb': 'model/gltf-binary', '.png': 'image/png', '.svg': 'image/svg+xml',
};

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

const DEFAULTS = {
  serverType: 'ollama',
  baseUrl: 'http://127.0.0.1:11434',
  model: '',
  contextTokens: 32768,
  maxTokens: 1024,
  temperature: 0.7,
  think: false,
  speech: true,
  voice: '',
  rate: 1,
  memoryRepo: 'ChasePlank/roxanne-memory',
  orientation: {},
};

let win = null;
let settings = { ...DEFAULTS };
let token = '';
let memory = null;
const active = new Map();

const dataPath = (...p) => path.join(app.getPath('userData'), ...p);
const emit = (payload) => { if (win && !win.isDestroyed()) win.webContents.send('app:event', payload); };

async function readJson(file, fallback) {
  try { return JSON.parse(await fsp.readFile(file, 'utf8')); } catch { return fallback; }
}
async function writeJson(file, value) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(`${file}.tmp`, JSON.stringify(value, null, 2), 'utf8');
  await fsp.rename(`${file}.tmp`, file);
}

function cleanSettings(input) {
  const s = { ...settings };
  const num = (v, lo, hi, d) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d);
  if (['ollama', 'openai'].includes(input.serverType)) s.serverType = input.serverType;
  if (typeof input.baseUrl === 'string' && /^https?:\/\/[^\s]+$/i.test(input.baseUrl.trim())) s.baseUrl = input.baseUrl.trim().replace(/\/+$/, '');
  if (typeof input.model === 'string') s.model = input.model.slice(0, 200);
  if ('contextTokens' in input) s.contextTokens = Math.round(num(input.contextTokens, 2048, 1048576, s.contextTokens));
  if ('maxTokens' in input) s.maxTokens = Math.round(num(input.maxTokens, 16, 32768, s.maxTokens));
  if ('temperature' in input) s.temperature = num(input.temperature, 0, 2, s.temperature);
  if ('think' in input) s.think = Boolean(input.think);
  if ('speech' in input) s.speech = Boolean(input.speech);
  if (typeof input.voice === 'string') s.voice = input.voice.slice(0, 200);
  if ('rate' in input) s.rate = num(input.rate, 0.5, 2, s.rate);
  if (typeof input.memoryRepo === 'string' && /^[\w.-]+\/[\w.-]+$/.test(input.memoryRepo.trim())) s.memoryRepo = input.memoryRepo.trim();
  if (input.orientation && typeof input.orientation === 'object') {
    s.orientation = { ...s.orientation };
    for (const [k, v] of Object.entries(input.orientation)) if (/^[\w-]{1,40}$/.test(k)) s.orientation[k] = num(v, -180, 180, 0);
  }
  return s;
}

async function loadCharacters() {
  const bundled = (await readJson(path.join(ROOT, 'characters.json'), { characters: [] })).characters;
  const custom = (await readJson(dataPath('characters.json'), { characters: [] })).characters;
  const seen = new Set();
  return [...bundled, ...custom].filter((c) => c && /^[\w-]{1,40}$/.test(c.id) && typeof c.file === 'string' && !seen.has(c.id) && seen.add(c.id)).map((c) => ({
    id: c.id, name: String(c.name || c.id), file: path.basename(c.file), rig: RIGS[c.rig] ? c.rig : null,
    sync: Boolean(c.sync), actions: RIGS[c.rig]?.actions ?? [],
    modelUrl: `app://local/models/${encodeURIComponent(path.basename(c.file))}`,
  }));
}

const getStore = () => (token ? new GitHubStore({ token, repo: settings.memoryRepo }) : null);

async function loadToken() {
  try { return safeStorage.decryptString(await fsp.readFile(dataPath('token.bin'))); } catch { return ''; }
}

async function history(id) { return readJson(dataPath('history', `${id}.json`), []); }
async function saveHistory(id, items) { await writeJson(dataPath('history', `${id}.json`), items.slice(-400)); }

function registerProtocol() {
  protocol.handle('app', async (request) => {
    try {
      const url = new URL(request.url);
      const [area, ...rest] = decodeURIComponent(url.pathname).split('/').filter(Boolean);
      const bases = { ui: [path.join(ROOT, 'renderer')], core: [path.join(ROOT, 'src', 'core')], models: [dataPath('models'), path.join(ROOT, 'models')] };
      for (const base of bases[area] ?? []) {
        const file = path.resolve(base, ...rest);
        if (!file.startsWith(base + path.sep)) return new Response('Forbidden', { status: 403 });
        try {
          const data = await fsp.readFile(file);
          return new Response(data, { headers: { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' } });
        } catch { /* try the next base */ }
      }
      return new Response('Not found', { status: 404 });
    } catch (e) {
      return new Response(String(e.message), { status: 500 });
    }
  });
}

async function runChat(requestId, characterId, text, signal) {
  const send = (p) => emit({ requestId, ...p });
  try {
    const chars = await loadCharacters();
    const ch = chars.find((c) => c.id === characterId);
    if (!ch) throw new Error('Unknown character');
    let persona = ''; let mem = '';
    if (ch.sync) {
      await Promise.race([memory.syncIfStale(60000), new Promise((r) => setTimeout(r, 4000))]).catch(() => {});
      ({ persona, memory: mem } = await memory.load());
    }
    const system = buildSystemPrompt({ character: ch, persona, memory: mem, contextTokens: settings.contextTokens, actions: ch.actions });
    const past = await history(ch.id);
    const { messages, dropped } = fitMessages({ system, history: past, userText: text, contextTokens: settings.contextTokens, maxReplyTokens: settings.maxTokens });
    send({ type: 'start', dropped });

    const cleaner = new StreamCleaner();
    let raw = '';
    const flush = (shown) => {
      const acts = cleaner.drainActions().filter((a) => ch.actions.includes(a));
      if (shown || acts.length) send({ type: 'chunk', text: shown, actions: acts });
    };
    for await (const piece of streamChat({ ...settings, messages, signal })) {
      raw += piece;
      flush(cleaner.push(piece));
    }
    flush(cleaner.finish());

    const { clean, notes } = finalizeReply(raw);
    const reply = clean || '(no reply)';
    await saveHistory(ch.id, [...past, { role: 'user', content: text, time: Date.now() }, { role: 'assistant', content: reply, time: Date.now() }]);
    const remembered = ch.sync && notes.length ? await memory.addNotes(notes) : [];
    send({ type: 'done', reply, remembered });
  } catch (e) {
    if (signal.aborted) send({ type: 'stopped' });
    else send({ type: 'error', message: e.message || String(e) });
  } finally {
    active.delete(requestId);
  }
}

function registerIpc() {
  ipcMain.handle('state:get', async () => ({
    settings, characters: await loadCharacters(), hasToken: Boolean(token),
    canStoreToken: safeStorage.isEncryptionAvailable(), syncStatus: memory.status, version: app.getVersion(),
  }));

  ipcMain.handle('settings:save', async (_e, partial) => {
    settings = cleanSettings(partial || {});
    await writeJson(dataPath('settings.json'), settings);
    return settings;
  });

  ipcMain.handle('token:set', async (_e, value) => {
    const t = String(value || '').trim();
    if (!t) return { ok: false, message: 'Paste a token first.' };
    if (!safeStorage.isEncryptionAvailable()) return { ok: false, message: 'Windows could not provide secure storage, so the token was not saved.' };
    await fsp.mkdir(dataPath(), { recursive: true });
    await fsp.writeFile(dataPath('token.bin'), safeStorage.encryptString(t));
    token = t;
    const r = await memory.sync();
    emit({ type: 'sync', status: memory.status });
    return { ok: r.ok, message: memory.status };
  });

  ipcMain.handle('token:clear', async () => {
    token = '';
    await fsp.rm(dataPath('token.bin'), { force: true });
    memory.status = 'No GitHub token: using the local copy only';
    emit({ type: 'sync', status: memory.status });
    return { ok: true };
  });

  ipcMain.handle('llm:models', async () => {
    try { return { models: await listModels({ ...settings, signal: AbortSignal.timeout(8000) }) }; }
    catch (e) { return { models: [], error: `Could not reach the model server at ${settings.baseUrl}: ${e.message}` }; }
  });

  ipcMain.handle('sync:now', async () => { const r = await memory.sync(); emit({ type: 'sync', status: memory.status }); return r; });
  ipcMain.handle('history:get', (_e, id) => history(String(id)));
  ipcMain.handle('history:clear', async (_e, id) => { await saveHistory(String(id), []); return true; });

  ipcMain.handle('chat:send', (_e, { characterId, text }) => {
    const t = String(text || '').trim();
    if (!t || t.length > 8000) throw new Error('Message must be 1 to 8000 characters');
    const requestId = randomUUID();
    const controller = new AbortController();
    active.set(requestId, controller);
    runChat(requestId, String(characterId), t, controller.signal);
    return { requestId };
  });
  ipcMain.handle('chat:stop', (_e, requestId) => { active.get(requestId)?.abort(); return true; });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 900, minHeight: 600, backgroundColor: '#071e37', title: 'Roxy Companion',
    webPreferences: { preload: path.join(ROOT, 'src', 'main', 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.setMenuBarVisibility(false);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://local/')) e.preventDefault(); });
  win.loadURL('app://local/ui/index.html');
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.whenReady().then(async () => {
    settings = cleanSettings(await readJson(dataPath('settings.json'), {}));
    token = await loadToken();
    memory = new MemoryManager({ dir: dataPath('roxy-sync'), fs: fsp, getStore });
    registerProtocol();
    registerIpc();
    createWindow();
    const sync = () => memory.sync().then(() => emit({ type: 'sync', status: memory.status }));
    sync();
    setInterval(sync, 5 * 60 * 1000).unref();
  });
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on('window-all-closed', () => app.quit());
}
