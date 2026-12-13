// The scene behind a character: a backdrop plus a few simple props. One format for both apps.
//   The phone and the desktop's 2D editor show it as a flat picture (x across, y up, z only changes the size a little);
//   the desktop's 3D view builds the same props as real objects you can drag around.
export const KINDS = ['box', 'sphere', 'cylinder', 'cone', 'panel'];
export const LIMITS = { props: 40, image: 1_500_000, x: 3, y: 3, z: 3, sMin: 0.1, sMax: 3 };
const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(String(v)) ? String(v).toLowerCase() : d);
const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

export const defaultScene = () => ({ v: 1, bg: { kind: 'gradient', c1: '#1b2a41', c2: '#324a5f', angle: 180, image: null }, floor: { on: true, color: '#22303f' }, props: [] });

export function sanitizeScene(x) {
  const d = defaultScene(); if (!x || typeof x !== 'object') return d;
  const b = x.bg ?? {}; const kind = ['color', 'gradient', 'image'].includes(b.kind) ? b.kind : d.bg.kind;
  const image = typeof b.image === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(b.image) && b.image.length <= LIMITS.image ? b.image : null;
  const out = { v: 1, bg: { kind: kind === 'image' && !image ? 'color' : kind, c1: hex(b.c1, d.bg.c1), c2: hex(b.c2, d.bg.c2), angle: num(b.angle, 0, 360, 180), image }, floor: { on: x.floor?.on !== false, color: hex(x.floor?.color, d.floor.color) }, props: [] };
  const seen = new Set();
  for (const p of Array.isArray(x.props) ? x.props : []) {
    if (out.props.length >= LIMITS.props || !p || !KINDS.includes(p.kind)) continue;
    let id = String(p.id ?? '').replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || `p${out.props.length + 1}`; while (seen.has(id)) id += 'x'; seen.add(id);
    out.props.push({ id, kind: p.kind, color: hex(p.color, '#c0392b'), x: num(p.x, -LIMITS.x, LIMITS.x, 0), y: num(p.y, 0, LIMITS.y, 0), z: num(p.z, -LIMITS.z, LIMITS.z, 0), s: num(p.s, LIMITS.sMin, LIMITS.sMax, 1), r: num(p.r, 0, 360, 0) });
  }
  return out;
}
export const newProp = (scene, kind, color = '#c0392b') => { let n = 1; const ids = new Set(scene.props.map((p) => p.id)); while (ids.has(`p${n}`)) n++; return { id: `p${n}`, kind, color, x: 0, y: 0, z: 0, s: 1, r: 0 }; };

/** CSS for the backdrop (the same on every surface that uses CSS). */
export function backdropCss(s) {
  const b = s.bg;
  if (b.kind === 'image' && b.image) return `background:#000 url(${b.image}) center/cover no-repeat`;
  if (b.kind === 'gradient') return `background:linear-gradient(${b.angle}deg,${b.c1},${b.c2})`;
  return `background:${b.c1}`;
}
/** Flat placement: u,v in 0..1 of the picture and the size as a fraction of its height. Floor line at v = 0.85. */
export const to2d = (p) => ({ u: (p.x + LIMITS.x) / (2 * LIMITS.x), v: 0.85 - p.y * 0.22, size: 0.16 * p.s * (1 + p.z * 0.12) });
export const from2d = (u, v, p) => ({ ...p, x: num((u * 2 - 1) * LIMITS.x, -LIMITS.x, LIMITS.x, p.x), y: num((0.85 - v) / 0.22, 0, LIMITS.y, p.y) });
