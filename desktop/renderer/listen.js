// "Let the characters listen" (Settings, off by default). Cuts the microphone into short utterances by voice activity and sends each one to the
// local server, which transcribes it and keeps only a few facts about the user. Nothing is recorded to disk here.
const api = async (url, opts) => (await fetch(url, opts)).json();
let stream = null, ctx = null, timer = null, on = false;

export async function setListening(enabled) {
  if (enabled === on) return; on = enabled;
  if (!enabled) { clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()); ctx?.close(); stream = ctx = timer = null; return; }
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); } catch { on = false; return; }
  ctx = new AudioContext(); const an = ctx.createAnalyser(); an.fftSize = 1024; ctx.createMediaStreamSource(stream).connect(an); const buf = new Float32Array(an.fftSize);
  let rec = null, chunks = [], quiet = 0, started = 0;
  const stop = () => { if (rec && rec.state !== 'inactive') rec.stop(); };
  timer = setInterval(() => {
    an.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; const level = Math.sqrt(s / buf.length);
    if (level > 0.02) { quiet = 0; if (!rec) {
      chunks = []; started = Date.now(); rec = new MediaRecorder(stream, { mimeType: 'audio/webm' });
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = async () => { const blob = new Blob(chunks, { type: 'audio/webm' }); rec = null; if (blob.size > 6000 && Date.now() - started > 1200) { try { await api('/api/listen', { method: 'POST', headers: { 'Content-Type': 'audio/webm' }, body: blob }); } catch { /* server busy */ } } };
      rec.start(); } }
    else if (rec && ++quiet > 12) stop(); // about 1.2 s of silence ends an utterance
    if (rec && Date.now() - started > 25000) stop();
  }, 100);
}
