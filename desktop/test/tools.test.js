import test from 'node:test';
import assert from 'node:assert/strict';

test('web tools: search parsing, public-only fetch', async () => {
  const { publicUrl, parseSearch, htmlToText } = await import('../server/tools.js');
  assert.throws(() => publicUrl('http://127.0.0.1:8080/x')); assert.throws(() => publicUrl('http://localhost/')); assert.throws(() => publicUrl('http://192.168.1.5/')); assert.throws(() => publicUrl('file:///etc/passwd')); assert.throws(() => publicUrl('http://intranet/'));
  assert.equal(publicUrl('https://example.com/a'), 'https://example.com/a');
  const html = '<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fdance&rut=x">The <b>Floss</b> dance</a><a class="result__snippet" href="x">Arms swing &amp; hips twist</a>';
  const r = parseSearch(html); assert.match(r, /The Floss dance/); assert.match(r, /https:\/\/example\.com\/dance/); assert.match(r, /Arms swing & hips twist/);
  assert.equal(htmlToText('<style>a{}</style><p>Hi <b>there</b></p>'), 'Hi there');
});
