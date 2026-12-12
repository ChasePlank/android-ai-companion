// Art for the characters: turns an idea into a finished picture with the generator you choose.
//   pollinations - free, no key, works out of the box (the prompt is sent to image.pollinations.ai, a FLUX-based service)
//   a1111        - your own Stable Diffusion WebUI / Forge (local, private; supports a second "hires" pass for more detail)
//   openai       - any OpenAI-compatible /images/generations server (LocalAI, a cloud account, ...)
// An "art director" step first rewrites a short idea into a detailed prompt with a style, lighting and a negative prompt, which is most of what
// separates a good picture from an average one. Pictures are saved under <data>/art and shown in the chat.
import fs from 'node:fs'; import path from 'node:path';

export const DEFAULT_NEGATIVE = 'lowres, blurry, jpeg artifacts, watermark, signature, text, logo, cropped, out of frame, deformed, disfigured, bad anatomy, extra fingers, extra limbs, mutated hands, poorly drawn face, duplicate, ugly';
export const DIRECTOR = [
  'You are an art director writing prompts for an image generator. Turn the idea into ONE rich prompt: subject and action, setting, composition and camera or framing, lighting, colour palette, mood, medium and style, level of detail.',
  'Keep every element the user asked for and add nothing that contradicts it. Use comma-separated phrases, 40 to 90 words, no sentences about yourself. Do not include text, captions or watermarks in the picture unless asked.',
  'Output exactly two lines: "PROMPT: ..." and "NEGATIVE: ..." (things to avoid, tailored to the idea).',
].join(' ');

/** Reads the art director's two lines. Falls back to the original idea. */
export function parseDirector(text, idea) {
  const p = /PROMPT:\s*([\s\S]*?)(?:\n\s*NEGATIVE:|$)/i.exec(String(text ?? '')), n = /NEGATIVE:\s*([\s\S]*)$/i.exec(String(text ?? ''));
  const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
  const prompt = clean(p?.[1]); return { prompt: prompt.length >= 12 ? prompt.slice(0, 1200) : `${clean(idea)}, highly detailed, professional lighting, sharp focus`, negative: clean(n?.[1]).slice(0, 600) };
}
export const slug = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'art';
export const SAFE_FILE = /^\d{10,}-[a-z0-9-]{1,40}\.(png|jpg|webp)$/;
const clampSize = (v, d) => { const n = Math.round(Number(v) / 64) * 64; return n >= 256 && n <= 2048 ? n : d; };

export function createArt({ store, llm, fetchImpl = fetch, now = Date.now }) {
  const cfg = () => { const a = store.settings().art ?? {}; return { enabled: a.enabled !== false, provider: a.provider || 'pollinations', url: String(a.url || '').replace(/\/+$/, ''), model: String(a.model || ''), apiKey: String(a.apiKey || ''), width: clampSize(a.width, 1024), height: clampSize(a.height, 1024), steps: Math.min(60, Math.max(8, Number(a.steps) || 30)), cfg: Math.min(15, Math.max(1, Number(a.cfg) || 6)), sampler: String(a.sampler || 'DPM++ 2M Karras'), hires: a.hires !== false, directorOn: a.director !== false, negative: String(a.negative ?? DEFAULT_NEGATIVE) }; };
  const dir = () => path.join(store.dir, 'art');
  const list = () => { try { return fs.readdirSync(dir()).filter((f) => SAFE_FILE.test(f)).sort().reverse(); } catch { return []; } };
  const read = (f) => (SAFE_FILE.test(f) ? (() => { try { return fs.readFileSync(path.join(dir(), f)); } catch { return null; } })() : null);

  async function direct(idea, signal) {
    let raw = ''; try { raw = await llm.chatOpenAI({ settings: store.settings(), system: DIRECTOR, history: [], user: String(idea).slice(0, 1500), signal }); } catch (e) { if (e.name === 'AbortError') throw e; }
    return parseDirector(raw, idea);
  }
  const bytes = async (r) => Buffer.from(await r.arrayBuffer());

  async function render(c, { prompt, negative, width, height, seed }, signal) {
    if (c.provider === 'a1111') {
      if (!c.url) throw new Error('Set the Stable Diffusion address in Settings → Art');
      const body = { prompt, negative_prompt: negative, width, height, steps: c.steps, cfg_scale: c.cfg, sampler_name: c.sampler, seed, batch_size: 1, ...(c.model ? { override_settings: { sd_model_checkpoint: c.model } } : {}), ...(c.hires ? { enable_hr: true, hr_scale: 1.5, hr_upscaler: 'Latent', denoising_strength: 0.45, hr_second_pass_steps: Math.round(c.steps / 2) } : {}) };
      const r = await fetchImpl(`${c.url}/sdapi/v1/txt2img`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: signal ?? AbortSignal.timeout(600000) });
      if (!r.ok) throw new Error(`Stable Diffusion answered ${r.status}`); const j = await r.json(); if (!j.images?.[0]) throw new Error('Stable Diffusion returned no image'); return { buf: Buffer.from(j.images[0], 'base64'), ext: 'png' };
    }
    if (c.provider === 'openai') {
      if (!c.url) throw new Error('Set the image server address in Settings → Art');
      const r = await fetchImpl(`${c.url}/images/generations`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${c.apiKey || 'anything'}` }, body: JSON.stringify({ model: c.model || undefined, prompt, n: 1, size: `${width}x${height}`, response_format: 'b64_json' }), signal: signal ?? AbortSignal.timeout(300000) });
      if (!r.ok) throw new Error(`The image server answered ${r.status}`); const j = await r.json(); const d = j.data?.[0]; if (d?.b64_json) return { buf: Buffer.from(d.b64_json, 'base64'), ext: 'png' };
      if (d?.url) { const x = await fetchImpl(d.url, { signal }); if (!x.ok) throw new Error('Could not download the image'); return { buf: await bytes(x), ext: 'png' }; }
      throw new Error('The image server returned no image');
    }
    const q = new URLSearchParams({ width: String(width), height: String(height), seed: String(seed), model: c.model || 'flux', nologo: 'true', private: 'true', enhance: 'false', safe: 'true' });
    const r = await fetchImpl(`https://image.pollinations.ai/prompt/${encodeURIComponent(prompt.slice(0, 1500))}?${q}`, { signal: signal ?? AbortSignal.timeout(180000) });
    if (!r.ok) throw new Error(`The image service answered ${r.status}`); const type = r.headers.get('content-type') ?? ''; if (!/image/i.test(type)) throw new Error('The image service did not return a picture');
    return { buf: await bytes(r), ext: /png/i.test(type) ? 'png' : /webp/i.test(type) ? 'webp' : 'jpg' };
  }

  /** Makes one picture. Returns { file, prompt, negative }. */
  async function generate({ prompt, negative, width, height, seed, direct: wantDirector } = {}, signal) {
    const c = cfg(); if (!c.enabled) throw new Error('Art is turned off in Settings'); const idea = String(prompt ?? '').trim(); if (idea.length < 2) throw new Error('Describe what to draw');
    const d = (wantDirector ?? c.directorOn) ? await direct(idea, signal) : { prompt: idea, negative: '' };
    const neg = [negative, d.negative, c.negative].filter(Boolean).join(', ').slice(0, 900);
    const w = clampSize(width, c.width), h = clampSize(height, c.height), sd = Number.isFinite(Number(seed)) && seed !== undefined ? Math.abs(Math.floor(Number(seed))) % 2 ** 31 : Math.floor(Math.random() * 2 ** 31);
    const { buf, ext } = await render(c, { prompt: d.prompt, negative: neg, width: w, height: h, seed: sd }, signal);
    if (buf.length < 500) throw new Error('The generator returned an empty picture');
    fs.mkdirSync(dir(), { recursive: true }); const file = `${now()}-${slug(idea)}.${ext}`; fs.writeFileSync(path.join(dir(), file), buf);
    for (const old of list().slice(200)) { try { fs.rmSync(path.join(dir(), old)); } catch { /* best effort */ } }
    return { file, prompt: d.prompt, negative: neg };
  }
  return { cfg, generate, list, read };
}
