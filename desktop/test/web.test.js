import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { Store } from '../server/store.js';
import { createWeb, parseDuckDuckGo, privateAddress, checkUrl, formatResults } from '../server/web.js';
import { createTools, ApprovalQueue } from '../server/tools.js';

const DDG = `<div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa%3Fx%3D1&amp;rut=abc">Example &amp; <b>One</b></a><a class="result__snippet" href="#">First <b>snippet</b> here</a></div>
<div class="result"><a class="result__a" href="https://duckduckgo.com/y.js?ad=1">Ad</a></div>
<div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2F">Two</a><a class="result__snippet" href="#">Second</a></div>`;

test('DuckDuckGo results are parsed, ads skipped, redirect links unwrapped', () => {
  const r = parseDuckDuckGo(DDG); assert.equal(r.length, 2);
  assert.deepEqual(r[0], { title: 'Example & One', url: 'https://example.com/a?x=1', snippet: 'First snippet here' }); assert.equal(r[1].url, 'https://example.org/');
  assert.match(formatResults(r), /1\. Example & One/); assert.equal(formatResults([]), 'No results.');
});
test('private and local addresses are blocked', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.5', '172.20.0.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:127.0.0.1']) assert.equal(privateAddress(ip), true, ip);
  assert.equal(privateAddress('93.184.216.34'), false);
  const pub = async () => [{ address: '93.184.216.34' }], priv = async () => [{ address: '10.0.0.8' }];
  await assert.rejects(checkUrl('file:///etc/passwd', pub)); await assert.rejects(checkUrl('http://localhost/x', pub)); await assert.rejects(checkUrl('http://127.0.0.1/', pub)); await assert.rejects(checkUrl('http://user:pw@example.com/', pub)); await assert.rejects(checkUrl('http://internal.example.com/', priv));
  assert.equal((await checkUrl('https://example.com/p', pub)).hostname, 'example.com');
});
test('web_search and web_read tools work, follow redirects safely, and can be turned off', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'web-')); const store = new Store({ dataDir: dir, assetsDir: dir, env: {} });
  const calls = [];
  const fetchImpl = async (url, o) => { calls.push(String(url)); const u = String(url);
    if (u.startsWith('https://html.duckduckgo.com')) return { ok: true, status: 200, headers: new Headers(), text: async () => DDG };
    if (u === 'https://example.com/a') return { ok: false, status: 302, headers: new Headers({ location: 'http://127.0.0.1/secret' }), text: async () => '' };
    if (u === 'https://example.org/') return { ok: true, status: 200, headers: new Headers({ 'content-type': 'text/html' }), text: async () => '<html><script>bad()</script><h1>Hello</h1><p>World &amp; more</p></html>' };
    return { ok: false, status: 404, headers: new Headers(), text: async () => '' }; };
  const lookup = async (h) => [{ address: h === 'example.com' || h === 'example.org' ? '93.184.216.34' : '127.0.0.1' }];
  const tools = createTools({ store, approvals: new ApprovalQueue(), fetchImpl, lookup });
  assert.ok(tools.definitions().some((d) => d.function.name === 'web_search')); // on by default
  assert.match(await tools.run('web_search', { query: 'cats' }), /example\.com\/a\?x=1/);
  assert.match(await tools.run('web_read', { url: 'https://example.org/' }), /Hello\nWorld & more/);
  assert.doesNotMatch(await tools.run('web_read', { url: 'https://example.org/' }), /bad\(\)/);
  assert.match(await tools.run('web_read', { url: 'https://example.com/a' }), /private or local network/); // redirect to localhost refused
  store.saveSettings({ web: { enabled: false } }); assert.equal(tools.definitions().some((d) => d.function.name === 'web_search'), false);
  assert.match(await tools.run('web_search', { query: 'x' }), /not available/);
});
