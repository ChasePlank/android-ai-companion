// Windows (and macOS/Linux) shell. Runs the same local server as `npm run web` and shows it in a
// locked-down window: no Node in the page, no navigation away from the local server.
import { app, BrowserWindow, shell } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../server/store.js';
import { startServer } from '../server/server.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const packaged = app.isPackaged;

if (!app.requestSingleInstanceLock()) app.quit();

let win;
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

// The app is now called Alongside; keep reading the data folder earlier builds created.
app.setPath('userData', path.join(app.getPath('appData'), 'Roxanne Companion'));

if (packaged) { // the voice engine ships as plain files next to the app; its downloaded models live in the data folder
  process.env.ROXY_VOICE_SCRIPT ||= path.join(process.resourcesPath, 'voice', 'roxy_voice.py');
  process.env.ROXY_TOOLS_DIR ||= path.join(process.resourcesPath, 'voice', 'tools');
  process.env.ROXY_VOICE_DIR ||= path.join(app.getPath('appData'), 'Roxanne Companion', 'voice-data');
}

app.whenReady().then(async () => {
  const store = new Store({
    dataDir: app.getPath('userData'),
    assetsDir: packaged ? path.join(process.resourcesPath, 'letta') : path.join(root, 'assets/letta'),
    lockToOwner: true,
  });
  const { port } = await startServer({
    store,
    distDir: path.join(root, 'dist'),
    modelsDir: packaged ? path.join(process.resourcesPath, 'models') : path.resolve(root, '..'),
  });
  const origin = `http://127.0.0.1:${port}`;
  win = new BrowserWindow({
    width: 1200, height: 800, backgroundColor: '#14121a', title: 'Alongside',
    icon: packaged ? path.join(process.resourcesPath, 'icon.png') : path.join(root, 'icons/icon.png'),
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  win.setMenuBarVisibility(false);
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(origin)) e.preventDefault(); });
  await win.loadURL(origin);
});

app.on('window-all-closed', () => app.quit());
