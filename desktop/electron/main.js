// Windows (and macOS/Linux) shell. Runs the same local server as `npm run web` and shows it in a
// locked-down window: no Node in the page, no navigation away from the local server.
import { app, BrowserWindow, shell, screen } from 'electron';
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
  // Never taller or wider than the usable screen (taskbar excluded), so the bottom of the window is always visible.
  const area = screen.getPrimaryDisplay().workArea;
  win = new BrowserWindow({
    width: Math.min(1200, area.width), height: Math.min(800, area.height), x: area.x + Math.max(0, Math.floor((area.width - Math.min(1200, area.width)) / 2)), y: area.y + Math.max(0, Math.floor((area.height - Math.min(800, area.height)) / 2)),
    minWidth: 640, minHeight: 480, useContentSize: false, backgroundColor: '#14121a', title: 'Alongside',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  win.setMenuBarVisibility(false);
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(origin)) e.preventDefault(); });
  await win.loadURL(origin);
});

app.on('window-all-closed', () => app.quit());
