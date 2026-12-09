"""Roxanne Wolf voice engine: Piper baseline -> RVC conversion (pinned, reviewed pipeline), fully local.

Recipe (from the repo's voice experiments; every asset is hash-pinned there and re-checked here):
  1. Baseline speech: Piper en_US-lessac-medium. Calm delivery is slow (length_scale 1.5, the user-selected pace).
  2. Conversion: same preprocessing, HuBERT content features, Parselmouth pitch, SineGen excitation and the exported
     RoxanneWolf ONNX synthesizer as tools/test_roxy_sentence.py. Speaker 0, pitch shift 0, no retrieval index.
  3. Question endings: the final pitch rise is compressed (default 50%) in the F0 track before synthesis.

Usage:  python roxy_voice.py setup            # one-time download/export (several hundred MB, a few minutes)
        python roxy_voice.py speak "text" out.wav [--mood calm]
        python roxy_voice.py serve [--port 5200]
"""
import argparse, json, math, os, re, subprocess, sys, tempfile, threading, time, urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
TOOLS = Path(os.environ.get('ROXY_TOOLS_DIR', HERE.parent.parent / 'tools'))
DATA = Path(os.environ.get('ROXY_VOICE_DIR', HERE / 'data'))
sys.path.insert(0, str(TOOLS))

UPSTREAM_REPO = 'https://github.com/RVC-Project/Retrieval-based-Voice-Conversion-WebUI'
UPSTREAM = '81eed5e8f68b6bed1789f682fe78cdd324495afc'
MODEL_SHA = 'a35a143a9314f80252163581eab9b643987e35ff982027f11e609e3daeb55889'
# Delivery by mood: Roxanne speaks slowly when calm and faster when angry. Calm is the measured value; the others are starting points.
LENGTH_SCALE = {'calm': 1.5, 'neutral': 1.35, 'angry': 1.0}
SETTINGS = {'speaker_id': 0, 'pitch_shift': 0, 'question_rise_keep': 0.5, 'max_chunk_seconds': 6.0}


def _run(cmd, **kw):
    subprocess.run(cmd, check=True, **kw)


def setup():
    """Idempotent. Verifies pinned assets, fetches HuBERT + Piper voice, exports the synthesizer."""
    import generate_roxy_baseline as gb, test_roxy_sentence as ts
    DATA.mkdir(parents=True, exist_ok=True)
    piper_dir = DATA / 'piper'; piper_dir.mkdir(exist_ok=True)
    if not (piper_dir / 'en_US-lessac-medium.onnx').is_file():
        print('Fetching Piper voice (63 MB, checksum-pinned)...'); gb.acquire(piper_dir)
    hubert = DATA / 'hubert'; hubert.mkdir(exist_ok=True)
    if not (hubert / 'pytorch_model.bin').is_file():
        print('Fetching HuBERT content encoder (checksum-pinned)...'); ts.download_assets(hubert)
    up = DATA / 'vendor-rvc'
    if not up.is_dir():
        print('Fetching pinned RVC model code...')
        _run(['git', 'clone', '-q', '--filter=blob:none', '--no-checkout', UPSTREAM_REPO, str(up)])
        _run(['git', '-C', str(up), 'sparse-checkout', 'set', 'infer/module', 'LICENSE'])
        _run(['git', '-C', str(up), 'checkout', '-q', UPSTREAM])
    onnx = DATA / 'voice-export' / 'roxanne-synthesizer.onnx'
    if not onnx.is_file():
        print('Exporting Roxanne synthesizer (checkpoint hash-pinned; a few minutes)...')
        env = dict(os.environ, TORCH_FORCE_WEIGHTS_ONLY_LOAD='1')
        _run([sys.executable, str(TOOLS / 'export_roxy_with_attention_fix.py'), '--upstream', str(up)], cwd=DATA, env=env)
    if ts.digest(onnx) != MODEL_SHA:
        raise SystemExit('Exported synthesizer hash differs from the approved export; refusing to use it.')
    print('Voice ready:', DATA)


class RoxyVoice:
    def __init__(self):
        import numpy as np, onnxruntime as ort, torch
        from torch import nn
        from transformers import HubertConfig, HubertModel
        import test_roxy_sentence as ts
        self.np, self.torch, self.ts = np, torch, ts
        torch.set_num_threads(max(2, (os.cpu_count() or 4) // 2)); torch.manual_seed(2026)
        sys.path.insert(0, str(DATA / 'vendor-rvc'))
        from infer.module.models import SineGen
        self.SineGen = SineGen
        onnx = DATA / 'voice-export' / 'roxanne-synthesizer.onnx'
        if ts.digest(onnx) != MODEL_SHA: raise RuntimeError('Synthesizer hash mismatch')
        opts = ort.SessionOptions(); opts.intra_op_num_threads = max(2, (os.cpu_count() or 4) // 2)
        self.session = ort.InferenceSession(str(onnx), sess_options=opts, providers=['CPUExecutionProvider'])
        h = DATA / 'hubert'
        cfg = HubertConfig.from_json_file(str(h / 'config.json')); cfg._attn_implementation = 'eager'
        class Encoder(HubertModel):
            def __init__(self, c):
                super().__init__(c); self.final_proj = nn.Linear(c.hidden_size, c.classifier_proj_size)
        enc = Encoder(cfg).float().eval()
        enc.load_state_dict(torch.load(h / 'pytorch_model.bin', map_location='cpu', weights_only=True), strict=True)
        self.encoder = enc
        from piper import PiperVoice
        self.piper = PiperVoice.load(str(DATA / 'piper' / 'en_US-lessac-medium.onnx'))
        self.lock = threading.Lock()

    # ---- baseline ----
    def baseline(self, text, length_scale):
        from piper import SynthesisConfig
        np = self.np
        parts = [c.audio_int16_array for c in self.piper.synthesize(text, SynthesisConfig(length_scale=length_scale))]
        pcm = np.concatenate(parts) if parts else np.zeros(0, np.int16)
        return pcm, self.piper.config.sample_rate

    # ---- conversion (mirrors tools/test_roxy_sentence.py) ----
    def convert(self, pcm, sr, question=False):
        np, torch, ts = self.np, self.torch, self.ts
        import parselmouth
        from scipy import signal
        from torch.nn import functional as F
        audio = pcm.astype(np.float32) / 32768
        g = math.gcd(int(sr), 16000)
        audio = signal.resample_poly(audio, 16000 // g, int(sr) // g).astype(np.float32)
        audio /= max(1., float(np.max(np.abs(audio))) / 0.95)
        b, a = signal.butter(5, 48, btype='high', fs=16000)
        audio = signal.filtfilt(b, a, audio).astype(np.float32)
        padded = np.pad(audio, (16000, 16000), mode='reflect')
        with torch.no_grad():
            feats = self.encoder(torch.from_numpy(padded)[None], output_hidden_states=False, return_dict=True).last_hidden_state
            feats = F.interpolate(feats.transpose(1, 2), scale_factor=2, mode='nearest').transpose(1, 2)
        frames = min(len(padded) // 160, int(feats.shape[1]))
        phone = feats[:, :frames].contiguous().numpy().astype(np.float32)
        p_len = len(padded) // 160
        raw = parselmouth.Sound(padded, 16000).to_pitch_ac(time_step=0.01, voicing_threshold=0.6, pitch_floor=50, pitch_ceiling=1100).selected_array['frequency']
        left = (p_len - len(raw) + 1) // 2
        raw = np.pad(raw, (left, p_len - len(raw) - left))[:frames]
        voiced = raw > 0
        if not voiced.any(): return None
        f0 = raw.copy(); f0[~voiced] = np.interp(np.flatnonzero(~voiced), np.flatnonzero(voiced), f0[voiced])
        if question: f0 = self._compress_rise(f0, voiced, SETTINGS['question_rise_keep'])
        f0 *= 2 ** (SETTINGS['pitch_shift'] / 12)
        with torch.no_grad():
            exc = self.SineGen(40000)(torch.from_numpy(f0.astype(np.float32))[None], 400)[0].numpy()
        rng = np.random.default_rng(2026)
        feed = {'phone': phone, 'lengths': np.array([frames], np.int64), 'pitch': ts.coarse_pitch(f0)[None], 'speaker': np.array([SETTINGS['speaker_id']], np.int64),
                'latent_noise': rng.standard_normal((1, 192, frames)).astype(np.float32), 'excitation': exc.astype(np.float32)}
        out = self.session.run(['audio'], feed)[0][0, 0, 40000:-40000]
        if len(out) < 8000 or not np.isfinite(out).all(): return None
        return out

    def _compress_rise(self, f0, voiced, keep):
        """Compress the positive pitch excursion in the final voiced stretch to `keep` of its size (3-semitone cut cap)."""
        np = self.np
        idx = np.flatnonzero(voiced)
        if len(idx) < 12: return f0
        end = idx[-1]; start = max(idx[0], end - 60)           # last ~0.6 s
        seg = np.flatnonzero(voiced[start:end + 1]) + start
        if len(seg) < 8: return f0
        anchor = float(np.median(f0[seg[:3]]))
        st = 12 * np.log2(f0[start:end + 1] / anchor)
        up = np.maximum(st, 0); cut = np.minimum(up * (1 - keep), 3.0)
        ramp = np.minimum(1.0, np.arange(len(st)) / 3.0)        # ~30 ms boundary transition
        out = f0.copy(); out[start:end + 1] = f0[start:end + 1] * 2 ** (-(cut * ramp) / 12)
        return out

    # ---- public ----
    @staticmethod
    def split(text, max_chars=140):
        text = re.sub(r'\s+', ' ', re.sub(r'\*[^*]*\*|\[[^\]]*\]', ' ', text)).strip()
        out = []
        for s in re.findall(r'[^.!?…]+[.!?…]*', text):
            s = s.strip()
            while len(s) > max_chars:
                cut = max(s.rfind(',', 0, max_chars), s.rfind(' ', 0, max_chars)); cut = cut if cut > 20 else max_chars
                out.append(s[:cut + 1].strip()); s = s[cut + 1:].strip()
            if re.search(r'\w', s): out.append(s)
        return out

    def speak(self, text, mood='calm'):
        """Returns (int16 numpy samples at 40 kHz) or None if nothing speakable."""
        np = self.np
        scale = LENGTH_SCALE.get(mood, LENGTH_SCALE['calm'])
        pieces = []
        with self.lock:
            for sentence in self.split(text):
                pcm, sr = self.baseline(sentence, scale)
                if len(pcm) / sr > SETTINGS['max_chunk_seconds'] + 1.5: continue
                if len(pcm) / sr < 0.3: continue
                y = self.convert(pcm, sr, question=sentence.rstrip().endswith('?'))
                if y is None: continue
                y = y * min(1., 0.99 / max(float(np.max(np.abs(y))), 1e-12))
                pieces += [np.rint(np.clip(y, -1, 1) * 32767).astype(np.int16), np.zeros(int(0.18 * 40000), np.int16)]
        return np.concatenate(pieces) if pieces else None


def wav_bytes(samples, rate=40000):
    import io, wave
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate); w.writeframes(samples.tobytes())
    return buf.getvalue()


def serve(port):
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    voice = RoxyVoice()
    class H(BaseHTTPRequestHandler):
        def _ok(self): return self.headers.get('Host', '').split(':')[0] in ('127.0.0.1', 'localhost') and self.headers.get('X-Roxy-Voice') == '1'
        def log_message(self, *a): pass
        def do_GET(self):
            if self.path == '/health' and self._ok(): self.send_response(200); self.end_headers(); self.wfile.write(b'ok')
            else: self.send_response(403); self.end_headers()
        def do_POST(self):
            if self.path != '/speak' or not self._ok(): self.send_response(403); self.end_headers(); return
            try:
                n = int(self.headers.get('Content-Length', 0))
                if not 0 < n < 20000: raise ValueError('bad size')
                body = json.loads(self.rfile.read(n)); text = str(body.get('text', ''))[:1500]
                samples = voice.speak(text, body.get('mood', 'calm'))
                if samples is None: self.send_response(204); self.end_headers(); return
                data = wav_bytes(samples)
                self.send_response(200); self.send_header('Content-Type', 'audio/wav'); self.send_header('Content-Length', str(len(data))); self.end_headers(); self.wfile.write(data)
            except Exception as e:
                self.send_response(500); self.end_headers(); self.wfile.write(str(e)[:200].encode())
    srv = ThreadingHTTPServer(('127.0.0.1', port), H)
    print('READY', port, flush=True); srv.serve_forever()


if __name__ == '__main__':
    p = argparse.ArgumentParser(); sub = p.add_subparsers(dest='cmd', required=True)
    sub.add_parser('setup')
    s = sub.add_parser('speak'); s.add_argument('text'); s.add_argument('out'); s.add_argument('--mood', default='calm')
    v = sub.add_parser('serve'); v.add_argument('--port', type=int, default=5200)
    a = p.parse_args()
    if a.cmd == 'setup': setup()
    elif a.cmd == 'serve': serve(a.port)
    else:
        t0 = time.time(); r = RoxyVoice(); t1 = time.time(); y = r.speak(a.text, a.mood); t2 = time.time()
        if y is None: sys.exit('Nothing speakable')
        Path(a.out).write_bytes(wav_bytes(y)); print(f'load {t1-t0:.1f}s  speak {t2-t1:.1f}s  audio {len(y)/40000:.1f}s -> {a.out}')
