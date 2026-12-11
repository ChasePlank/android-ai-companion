// Web research for the characters: search (DuckDuckGo with no key, or Google Programmable Search / a SearXNG server if you set one up)
// and reading a page as plain text. Pages are untrusted data, and private or local addresses are refused.
import dns from 'node:dns/promises'; import net from 'node:net';

const UA = 'Mozilla/5.0 (compatible; AlongsideCompanion/1.0)';
const decode = (s) => String(s).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
const strip = (h) => decode(String(h).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

/** Private, loopback, link-local and similar addresses: never fetched, so a page cannot point the app at your own network. */
export function privateAddress(ip) {
  if (net.isIPv4(ip)) { const [a, b] = ip.split('.').map(Number); return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224; }
  if (net.isIPv6(ip)) { const l = ip.toLowerCase(); return l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe8') || l.startsWith('fe9') || l.startsWith('fea') || l.startsWith('feb') || (l.startsWith('::ffff:') && privateAddress(l.slice(7))); }
  return true;
}
export async function checkUrl(u, lookup = (h) => dns.lookup(h, { all: true })) {
  let url; try { url = new URL(u); } catch { throw new Error('Not a valid web address'); }
  if (!/^https?:$/.test(url.protocol)) throw new Error('Only http and https addresses can be opened');
  if (url.username || url.password) throw new Error('Addresses with a login in them are not allowed');
  const host = url.hostname.replace(/^\[|\]$/g, ''); if (!host.includes('.') && !net.isIP(host)) throw new Error('Local or single-word host names are not allowed');
  const addrs = net.isIP(host) ? [{ address: host }] : await lookup(host);
  if (!addrs.length || addrs.some((a) => privateAddress(a.address))) throw new Error('That address is on a private or local network and is blocked');
  return url;
}

/** Parses DuckDuckGo's HTML results page into [{ title, url, snippet }]. */
export function parseDuckDuckGo(html) {
  const out = []; const re = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>([\s\S]*?)(?=<a[^>]*class="[^"]*result__a|$)/g; let m;
  while ((m = re.exec(html)) && out.length < 10) {
    let href = decode(m[1]); const t = /[?&]uddg=([^&]+)/.exec(href); if (t) href = decodeURIComponent(t[1]); if (href.startsWith('//')) href = 'https:' + href;
    if (!/^https?:\/\//.test(href) || /duckduckgo\.com\/y\.js/.test(href)) continue; // skip ads
    const sn = /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|td|div)>/.exec(m[3]); out.push({ title: strip(m[2]), url: href, snippet: sn ? strip(sn[1]) : '' });
  }
  return out;
}
export const formatResults = (rs) => (rs.length ? rs.map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}\n   ${r.snippet}`).join('\n') : 'No results.');

export function createWeb({ store, fetchImpl = fetch, lookup }) {
  const cfg = () => { const w = store.settings().web ?? {}; return { enabled: w.enabled !== false, engine: w.engine || 'duckduckgo', googleKey: w.googleKey || '', googleCx: w.googleCx || '', searxUrl: String(w.searxUrl || '').replace(/\/+$/, '') }; };
  const get = async (url, opts = {}) => { const r = await fetchImpl(url, { ...opts, headers: { 'User-Agent': UA, ...(opts.headers ?? {}) }, signal: opts.signal ?? AbortSignal.timeout(20000) }); return r; };

  async function search(query, signal) {
    const q = String(query ?? '').trim().slice(0, 300); if (!q) throw new Error('Give a search query'); const c = cfg();
    if (c.engine === 'google' && c.googleKey && c.googleCx) {
      const r = await get(`https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(c.googleKey)}&cx=${encodeURIComponent(c.googleCx)}&q=${encodeURIComponent(q)}&num=8`, { signal });
      if (!r.ok) throw new Error(`Google search answered ${r.status}`); const j = await r.json(); return (j.items ?? []).map((i) => ({ title: i.title, url: i.link, snippet: i.snippet ?? '' }));
    }
    if (c.engine === 'searxng' && c.searxUrl) {
      const r = await get(`${c.searxUrl}/search?q=${encodeURIComponent(q)}&format=json`, { signal }); if (!r.ok) throw new Error(`SearXNG answered ${r.status}`);
      return ((await r.json()).results ?? []).slice(0, 8).map((i) => ({ title: i.title, url: i.url, snippet: i.content ?? '' }));
    }
    const r = await get('https://html.duckduckgo.com/html/', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `q=${encodeURIComponent(q)}`, signal });
    if (!r.ok) throw new Error(`Search answered ${r.status}`); return parseDuckDuckGo(await r.text());
  }

  /** Reads a page as plain text (follows up to 4 redirects, re-checking every hop). */
  async function read(u, signal) {
    let url = await checkUrl(u, lookup);
    for (let hop = 0; hop < 5; hop++) {
      const r = await get(url.href, { redirect: 'manual', signal });
      if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { url = await checkUrl(new URL(r.headers.get('location'), url).href, lookup); continue; }
      if (!r.ok) throw new Error(`The page answered ${r.status}`);
      const type = r.headers.get('content-type') ?? ''; if (!/text|json|xml/i.test(type)) throw new Error(`Not a text page (${type || 'unknown type'})`);
      const raw = (await r.text()).slice(0, 600_000);
      const text = /html/i.test(type) ? decode(raw.replace(/<(script|style|noscript|svg|nav|footer|header)[\s\S]*?<\/\1>/gi, ' ').replace(/<\/(p|div|li|h\d|tr|br)>/gi, '\n').replace(/<[^>]*>/g, ' ')).replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n\s*\n+/g, '\n').trim() : raw;
      return `${url.href}\n\n${text}`;
    }
    throw new Error('Too many redirects');
  }
  return { cfg, search, read };
}
