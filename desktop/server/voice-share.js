// Lets the phone use Roxanne's converted voice. Off by default. When switched on, a second small listener on your home network answers only
// POST /speak with the secret token (shown in Settings), turns the text into a WAV with the same engine as the desktop, and sends it back.
// The phone falls back to its own voice when the desktop is off or out of reach. Nothing else of the app is exposed on that port.
import http from 'node:http'; import os from 'node:os'; import crypto from 'node:crypto';

export const lanAddresses = () => Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
export const tokenOk = (given, token) => { const a = Buffer.from(String(given ?? '')), b = Buffer.from(String(token ?? '')); return b.length >= 16 && a.length === b.length && crypto.timingSafeEqual(a, b); };

export function createVoiceShare({ store, voice, host = '0.0.0.0' }) {
  let srv = null, port = 0, busy = false;
  const cfg = () => { const v = store.settings().voice ?? {}; return { enabled: v.share === true && v.enabled === true, port: Number(v.sharePort) || 5201, token: String(v.shareToken ?? '') }; };
  const handler = async (req, res) => {
    const fail = (c, m) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: m })); };
    const c = cfg(); if (!c.enabled) return fail(503, 'Sharing is off');
    if (!tokenOk(String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, ''), c.token)) return fail(401, 'Wrong token');
    if (req.method === 'GET' && req.url === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"ok":true}'); }
    if (req.method !== 'POST' || req.url !== '/speak') return fail(404, 'Not found');
    if (busy) return fail(429, 'Busy');
    let n = 0; const parts = []; for await (const d of req) { n += d.length; if (n > 20_000) return fail(413, 'Too large'); parts.push(d); }
    busy = true;
    try {
      const { text, mood } = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}'); const t = String(text ?? '').slice(0, 1500); if (!t.trim()) { res.writeHead(204); return res.end(); }
      const wav = await voice.speak(t, mood); if (!wav) { res.writeHead(204); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store', 'Content-Length': wav.length }); res.end(wav);
    } catch (e) { fail(502, String(e.message ?? e).slice(0, 200)); } finally { busy = false; }
  };
  /** Starts, stops or moves the listener to match the settings. Makes the secret token the first time. */
  function reconcile() {
    const v = store.settings().voice ?? {};
    if (v.share === true && !v.shareToken) store.saveSettings({ voice: { shareToken: crypto.randomBytes(24).toString('hex') } });
    const c = cfg();
    if (srv && (!c.enabled || port !== c.port)) { srv.close(); srv.closeAllConnections?.(); srv = null; }
    if (!srv && c.enabled) { port = c.port; srv = http.createServer(handler); srv.on('error', () => { srv = null; }); srv.listen(port, host); }
  }
  const info = () => { const c = cfg(); return { enabled: c.enabled, port: c.port, token: c.token, addresses: lanAddresses().map((a) => `http://${a}:${c.port}`) }; };
  return { reconcile, info, close: () => { srv?.close(); srv?.closeAllConnections?.(); srv = null; } };
}
