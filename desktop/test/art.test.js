import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { Store } from '../server/store.js';
import { createArt, parseDirector, slug, SAFE_FILE } from '../server/art.js';
import { createTools, ApprovalQueue } from '../server/tools.js';

const PNG = Buffer.alloc(2000, 7);
const mk = (llmReply = 'PROMPT: a red fox in a snowy forest at dawn, soft rim light, 35mm, detailed fur, cinematic, muted palette\nNEGATIVE: extra tails, text') => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'art-')); const store = new Store({ dataDir: dir, assetsDir: dir, env: {} }); const calls = [];
  const fetchImpl = async (url, o) => { calls.push({ url: String(url), body: o?.body && typeof o.body === 'string' ? JSON.parse(o.body) : null });
    if (String(url).includes('/sdapi/v1/txt2img')) return { ok: true, status: 200, json: async () => ({ images: [PNG.toString('base64')] }) };
    if (String(url).includes('/images/generations')) return { ok: true, status: 200, json: async () => ({ data: [{ b64_json: PNG.toString('base64') }] }) };
    return { ok: true, status: 200, headers: new Headers({ 'content-type': 'image/jpeg' }), arrayBuffer: async () => PNG }; };
  const llm = { chatOpenAI: async () => llmReply };
  return { store, calls, art: createArt({ store, llm, fetchImpl, now: () => 1765000000000 }), llm, fetchImpl };
};

test('art director reply is parsed; bad replies fall back to the idea', () => {
  const d = parseDirector('PROMPT: "a fox, snow, dawn light, detailed fur"\nNEGATIVE: text, blur', 'a fox'); assert.match(d.prompt, /^a fox, snow/); assert.equal(d.negative, 'text, blur');
  assert.match(parseDirector('sure!', 'a cat on a roof').prompt, /^a cat on a roof, highly detailed/); assert.equal(slug('A Fox & Moon!'), 'a-fox-moon'); assert.equal(SAFE_FILE.test('1765000000000-a-fox.png'), true); assert.equal(SAFE_FILE.test('../x.png'), false);
});
test('free provider: director prompt goes to the generator and the picture is saved', async () => {
  const { art, calls, store } = mk(); const r = await art.generate({ prompt: 'a fox in snow', width: 900, height: 1500, seed: 5 });
  assert.match(r.file, /^1765000000000-a-fox-in-snow\.jpg$/); assert.ok(fs.existsSync(path.join(store.dir, 'art', r.file)));
  const u = decodeURIComponent(calls[0].url); assert.match(u, /image\.pollinations\.ai\/prompt\/a red fox in a snowy forest/); assert.match(u, /width=896/); assert.match(u, /height=1472/); assert.match(u, /seed=5/);
  assert.deepEqual(art.list(), [r.file]); assert.equal(art.read(r.file).length, 2000); assert.equal(art.read('../../etc/passwd'), null);
});
test('Stable Diffusion WebUI: sends a quality request with negatives and a hires pass; OpenAI-style works too; errors are clear', async () => {
  const a = mk(); a.store.saveSettings({ art: { provider: 'a1111', url: 'http://127.0.0.1:7860/', steps: 28, model: 'sdxl.safetensors' } });
  const r = await a.art.generate({ prompt: 'a fox', negative: 'blurry hands' }); const b = a.calls[0].body;
  assert.equal(a.calls[0].url, 'http://127.0.0.1:7860/sdapi/v1/txt2img'); assert.equal(b.steps, 28); assert.equal(b.enable_hr, true); assert.match(b.negative_prompt, /blurry hands/); assert.match(b.negative_prompt, /extra tails/); assert.match(b.negative_prompt, /bad anatomy/); assert.equal(b.override_settings.sd_model_checkpoint, 'sdxl.safetensors'); assert.match(r.file, /\.png$/);
  const o = mk(); o.store.saveSettings({ art: { provider: 'openai', url: 'https://x.test/v1', model: 'flux', director: false } }); await o.art.generate({ prompt: 'a lighthouse' });
  assert.equal(o.calls[0].url, 'https://x.test/v1/images/generations'); assert.equal(o.calls[0].body.prompt, 'a lighthouse'); assert.equal(o.calls[0].body.size, '1024x1024');
  const n = mk(); n.store.saveSettings({ art: { provider: 'a1111', url: '' } }); await assert.rejects(n.art.generate({ prompt: 'x y' }), /Stable Diffusion address/);
  const off = mk(); off.store.saveSettings({ art: { enabled: false } }); await assert.rejects(off.art.generate({ prompt: 'x y' }), /turned off/); await assert.rejects(mk().art.generate({ prompt: '' }), /Describe/);
});
test('generate_image tool returns an image marker and is hidden when art is off', async () => {
  const { store, art, fetchImpl } = mk(); store.saveSettings({ web: { enabled: false } }); const t = createTools({ store, approvals: new ApprovalQueue(), fetchImpl, art });
  assert.ok(t.definitions().some((d) => d.function.name === 'generate_image'));
  const out = await t.run('generate_image', { prompt: 'a fox in snow' }); assert.match(out, /\[image:1765000000000-a-fox-in-snow\.jpg\]/);
  store.saveSettings({ art: { enabled: false } }); assert.equal(t.definitions().some((d) => d.function.name === 'generate_image'), false);
});
