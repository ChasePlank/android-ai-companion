// "Let the characters listen" (Settings, off by default). Cuts the microphone into short utterances by voice activity and sends each one to the
// local server, which transcribes it and keeps only a few facts about the user. Nothing is recorded to disk here.
import { isUser, enroll, RATE } from '../shared/voiceprint.js';
const api = async (url, opts) => (await fetch(url, opts)).json();
let vp = null; // { print, threshold } when only-my-voice is on
export async function refreshVoice() { const r = await api('/api/voiceprint').catch(() => null); vp = r?.has && r.onlyMyVoice ? { prints: r.prints, threshold: r.threshold, bothSides: r.bothSides !== false } : null; return r; }
const pcmOf = async (blob) => { const c = new AudioContext(); try { const b = await c.decodeAudioData(await blob.arrayBuffer()); return { pcm: b.getChannelData(0), rate: b.sampleRate }; } finally { c.close(); } };

/** Records `seconds` of the user talking, cuts it into short stretches and stores a voiceprint (numbers only). Returns an error string or ''. */
export async function enrollVoice(seconds, onTick) {
  const st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); const rec = new MediaRecorder(st, { mimeType: 'audio/webm' }); const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data); const done = new Promise((ok) => { rec.onstop = ok; }); rec.start();
  for (let t = seconds; t > 0; t--) { onTick?.(t); await new Promise((r) => setTimeout(r, 1000)); } rec.stop(); await done; st.getTracks().forEach((x) => x.stop());
  const { pcm, rate } = await pcmOf(new Blob(chunks, { type: 'audio/webm' })); const seg = Math.floor(rate * 2.5), parts = []; for (let s = 0; s + seg <= pcm.length; s += seg) parts.push(pcm.slice(s, s + seg));
  const print = enroll(parts, rate); if (!print) return 'Not enough clear speech was heard. Talk continuously for the whole time, close to the microphone, and try again.';
  const r = await api('/api/voiceprint', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Companion': '1' }, body: JSON.stringify({ print }) }); await refreshVoice(); return r.error ?? '';
}
let stream = null, ctx = null, timer = null, on = false;

export async function setListening(enabled) {
  if (enabled === on) return; on = enabled;
  if (!enabled) { clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()); ctx?.close(); stream = ctx = timer = null; return; }
  const r0 = await refreshVoice(); if (r0 && r0.onlyMyVoice && !r0.has) { on = false; return; } // "only my voice" is on but no voiceprint yet: listen to nobody rather than everybody
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); } catch { on = false; return; }
  ctx = new AudioContext(); const an = ctx.createAnalyser(); an.fftSize = 1024; ctx.createMediaStreamSource(stream).connect(an); const buf = new Float32Array(an.fftSize);
  let rec = null, chunks = [], quiet = 0, started = 0;
  const stop = () => { if (rec && rec.state !== 'inactive') rec.stop(); };
  timer = setInterval(() => {
    an.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; const level = Math.sqrt(s / buf.length);
    if (level > 0.02) { quiet = 0; if (!rec) {
      chunks = []; started = Date.now(); rec = new MediaRecorder(stream, { mimeType: 'audio/webm' });
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = async () => { const blob = new Blob(chunks, { type: 'audio/webm' }); rec = null; if (blob.size > 6000 && Date.now() - started > 1200) { try { let who = 'unknown'; if (vp) { const { pcm, rate } = await pcmOf(blob); who = vp.prints.some((p) => isUser(p, pcm, rate, vp.threshold)) ? 'me' : 'other'; /* matching any one recording is enough */ if (who === 'other' && !vp.bothSides) return; } await api('/api/listen', { method: 'POST', headers: { 'Content-Type': 'audio/webm', 'X-Speaker': who, 'X-Companion': '1' }, body: blob }); } catch { /* server busy */ } } };
      rec.start(); } }
    else if (rec && ++quiet > 12) stop(); // about 1.2 s of silence ends an utterance
    if (rec && Date.now() - started > 25000) stop();
  }, 100);
}
