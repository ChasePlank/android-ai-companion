// A small voiceprint, made only from the user's own enrolment, used to ignore other voices (TV, other people).
// It is classical signal processing (12 MFCCs per frame plus pitch), not a neural speaker model: good at telling a different person
// or a TV apart most of the time, but weaker than a neural model, so it works alongside the other listening filters. No audio is kept, only these numbers.
export const RATE = 16000; const FRAME = 400, HOP = 160, NFFT = 512, NMEL = 24, NCEP = 12;

export function resample(x, from, to = RATE) {
  if (from === to) return x; const r = from / to, n = Math.floor(x.length / r), out = new Float32Array(n);
  for (let i = 0; i < n; i++) { const a = Math.floor(i * r), b = Math.max(a + 1, Math.floor((i + 1) * r)); let s = 0; for (let j = a; j < b && j < x.length; j++) s += x[j]; out[i] = s / (b - a); }
  return out;
}
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) { let cr = 1, ci = 0; for (let k = 0; k < len / 2; k++) {
      const a = i + k, b = i + k + len / 2, tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
      re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; } }
  }
}
const mel = (f) => 2595 * Math.log10(1 + f / 700), imel = (m) => 700 * (10 ** (m / 2595) - 1);
const bank = (() => { const lo = mel(80), hi = mel(4000), pts = Array.from({ length: NMEL + 2 }, (_, i) => Math.floor(((NFFT + 1) * imel(lo + ((hi - lo) * i) / (NMEL + 1))) / RATE));
  return Array.from({ length: NMEL }, (_, m) => { const w = new Float32Array(NFFT / 2 + 1); for (let k = pts[m]; k < pts[m + 1]; k++) w[k] = (k - pts[m]) / Math.max(1, pts[m + 1] - pts[m]); for (let k = pts[m + 1]; k < pts[m + 2]; k++) w[k] = (pts[m + 2] - k) / Math.max(1, pts[m + 2] - pts[m + 1]); return w; }); })();
const ham = Float32Array.from({ length: FRAME }, (_, i) => 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (FRAME - 1)));
const dct = Array.from({ length: NCEP }, (_, c) => Float32Array.from({ length: NMEL }, (_, m) => Math.cos((Math.PI * (c + 1) * (m + 0.5)) / NMEL)));

/** Pitch of one frame by autocorrelation, in Hz, or 0 when it is not clearly voiced. */
function pitch(fr) {
  const lo = Math.floor(RATE / 400), hi = Math.floor(RATE / 70); let e = 0; for (const v of fr) e += v * v; if (e < 1e-9) return 0;
  let best = 0, bi = 0; for (let l = lo; l <= hi; l++) { let s = 0; for (let i = 0; i + l < fr.length; i++) s += fr[i] * fr[i + l]; if (s > best) { best = s; bi = l; } }
  return best / e > 0.45 ? RATE / bi : 0;
}

/** Features of the voiced frames: { ceps: [frames][12], f0: [Hz] }. */
export function features(pcm, rate = RATE) {
  const x = resample(pcm, rate); const frames = [], energies = [];
  for (let s = 0; s + FRAME <= x.length; s += HOP) { const fr = x.subarray(s, s + FRAME); let e = 0; for (const v of fr) e += v * v; frames.push(s); energies.push(e / FRAME); }
  if (!frames.length) return { ceps: [], f0: [] };
  const thr = [...energies].sort((a, b) => a - b)[Math.floor(energies.length * 0.9)] * 0.15 + 1e-8; const ceps = [], f0 = []; // threshold: clearly above the background
  const re = new Float32Array(NFFT), im = new Float32Array(NFFT);
  frames.forEach((s, i) => {
    if (energies[i] < thr) return; const fr = x.subarray(s, s + FRAME); const p = pitch(fr); if (!p) return; // voiced speech only
    re.fill(0); im.fill(0); for (let j = 0; j < FRAME; j++) re[j] = (fr[j] - (j ? fr[j - 1] * 0.97 : 0)) * ham[j]; fft(re, im);
    const pw = new Float32Array(NFFT / 2 + 1); for (let k = 0; k <= NFFT / 2; k++) pw[k] = re[k] * re[k] + im[k] * im[k];
    const lm = bank.map((w) => { let a = 0; for (let k = 0; k < w.length; k++) a += w[k] * pw[k]; return Math.log(a + 1e-10); });
    ceps.push(Array.from(dct, (row) => { let a = 0; for (let m = 0; m < NMEL; m++) a += row[m] * lm[m]; return a / NMEL; })); f0.push(p);
  });
  return { ceps, f0 };
}
const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
/** Summary of one stretch of speech: mean cepstrum and mean log-pitch. Null when there is too little voiced speech. */
export function summary(pcm, rate = RATE, minFrames = 40) {
  const { ceps, f0 } = features(pcm, rate); if (ceps.length < minFrames) return null;
  return { c: Array.from({ length: NCEP }, (_, k) => mean(ceps.map((v) => v[k]))), p: mean(f0.map(Math.log2)) };
}

/** Builds a voiceprint from several segments of the user's speech (each a Float32Array at `rate`). */
export function enroll(segments, rate = RATE) {
  const sums = segments.map((s) => summary(s, rate)).filter(Boolean); if (sums.length < 4) return null;
  const c = Array.from({ length: NCEP }, (_, k) => mean(sums.map((s) => s.c[k]))), p = mean(sums.map((s) => s.p));
  const sd = c.map((m, k) => Math.max(0.35, Math.sqrt(mean(sums.map((s) => (s.c[k] - m) ** 2))))); const ps = Math.max(0.05, Math.sqrt(mean(sums.map((s) => (s.p - p) ** 2))));
  return { v: 1, c, sd, p, ps, n: sums.length };
}
/** Distance between an utterance and a voiceprint; smaller is more alike. Around 1 or less is the same voice. */
export function distance(vp, pcm, rate = RATE) {
  const s = summary(pcm, rate, 25); if (!s || !vp?.c) return Infinity;
  const cd = Math.sqrt(mean(s.c.map((v, k) => ((v - vp.c[k]) / (vp.sd[k] * 1.5)) ** 2))); const pd = Math.abs(s.p - vp.p) / (Math.max(vp.ps, 0.08) * 2.5);
  return Math.sqrt((cd * cd * 2 + pd * pd) / 3);
}
export const isUser = (vp, pcm, rate = RATE, threshold = 1) => distance(vp, pcm, rate) <= threshold;
export const validPrint = (v) => !!v && v.v === 1 && Array.isArray(v.c) && v.c.length === NCEP && Array.isArray(v.sd) && v.sd.length === NCEP && [v.p, v.ps].every(Number.isFinite) && v.c.every(Number.isFinite) && v.sd.every(Number.isFinite);
