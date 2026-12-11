// Windows (and macOS/Linux) shell. Runs the same local server as `npm run web` and shows it in a
// locked-down window: no Node in the page, no navigation away from the local server.
import { app, BrowserWindow, shell, screen, Tray, Menu, nativeImage } from 'electron';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../server/store.js';
import { startServer } from '../server/server.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const packaged = app.isPackaged;

if (!app.requestSingleInstanceLock()) app.quit();

let win, tray, quitting = false, appState = null, store = null;
const startHidden = process.argv.includes('--hidden');

// A small round tray icon drawn here, so no image file has to ship with the app.
function trayIcon() {
  const n = 32, raw = Buffer.alloc((n * 4 + 1) * n); for (let y = 0; y < n; y++) { raw[y * (n * 4 + 1)] = 0; for (let x = 0; x < n; x++) { const d = Math.hypot(x - 15.5, y - 15.5), o = y * (n * 4 + 1) + 1 + x * 4; if (d <= 14) { raw[o] = 0xe0; raw[o + 1] = 0x8a; raw[o + 2] = 0x3c; raw[o + 3] = 255; } } }
  const crcT = new Int32Array(256).map((_, i) => { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = (b) => { let c = -1; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]); const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(b)); return Buffer.concat([l, b, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(n, 0); ihdr.writeUInt32BE(n, 4); ihdr[8] = 8; ihdr[9] = 6;
  return nativeImage.createFromBuffer(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
const background = () => store?.settings().background ?? { enabled: true, startAtLogin: true };
function showWindow() { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); appState?.community?.activity(); }
app.on('second-instance', () => showWindow());

// The app is now called Alongside; keep reading the data folder earlier builds created.
app.setPath('userData', path.join(app.getPath('appData'), 'Roxanne Companion'));

app.whenReady().then(async () => {
  store = new Store({
    dataDir: app.getPath('userData'),
    assetsDir: packaged ? path.join(process.resourcesPath, 'letta') : path.join(root, 'assets/letta'),
    lockToOwner: true,
  });
  const started = await startServer({
    store,
    distDir: path.join(root, 'dist'),
    modelsDir: packaged ? path.join(process.resourcesPath, 'models') : path.resolve(root, '..'),
  });
  const port = started.port; appState = started.state;
  const origin = `http://127.0.0.1:${port}`;
  // Never taller or wider than the usable screen (taskbar excluded), so the bottom of the window is always visible.
  const area = screen.getPrimaryDisplay().workArea;
  win = new BrowserWindow({
    width: Math.min(1200, area.width), height: Math.min(800, area.height), x: area.x + Math.max(0, Math.floor((area.width - Math.min(1200, area.width)) / 2)), y: area.y + Math.max(0, Math.floor((area.height - Math.min(800, area.height)) / 2)),
    minWidth: 640, minHeight: 480, useContentSize: false, show: !startHidden, backgroundColor: '#14121a', title: 'Alongside',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  win.setMenuBarVisibility(false);
  // Closing the window hides it in the tray so the characters can keep talking while you are away. "Quit" in the tray menu really quits.
  win.on('close', (e) => { if (!quitting && background().enabled !== false) { e.preventDefault(); win.hide(); } });
  win.on('focus', () => appState?.community?.activity());
  // The microphone is only for the "let the characters listen" setting, which is off by default; nothing else may ask for it.
  win.webContents.session.setPermissionRequestHandler((wc, permission, cb) => cb(permission === 'media' && store?.settings().listen?.enabled === true));
  tray = new Tray(trayIcon()); tray.setToolTip('Alongside'); tray.on('click', showWindow);
  tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Open Alongside', click: showWindow }, { type: 'separator' }, { label: 'Quit', click: () => { quitting = true; app.quit(); } }]));
  // Start with the system (hidden) when the setting says so. Checked now and then, so changing it in Settings takes effect.
  let lastLogin = null; const applyLogin = () => { if (!app.isPackaged) return; const want = background().startAtLogin !== false && background().enabled !== false; if (want !== lastLogin) { lastLogin = want; try { app.setLoginItemSettings({ openAtLogin: want, args: ['--hidden'] }); } catch { /* not supported here */ } } };
  applyLogin(); setInterval(applyLogin, 5000).unref();
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(origin)) e.preventDefault(); });
  await win.loadURL(origin);
});

app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { if (quitting || background().enabled === false) app.quit(); });
