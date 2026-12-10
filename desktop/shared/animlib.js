// Per-model animation library. Every animation she performs is kept so it can be fixed later: ones she authors with [ANIMATE],
// built-in gestures she or the user edits (stored as an override, with the original kept for revert), and ad-hoc moves
// (kept as "recent_N", newest 20). An edit always keeps up to five earlier versions.
import { restOf } from './control.js';

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const num = (v, lo, hi, d) => (fin(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d);
export const MAX_FRAMES = 40, KEEP_VERSIONS = 5, KEEP_AUTO = 20;

/** Validates frames from the UI or the model: known nodes only, finite angles, bounded timing. Returns [] when nothing usable. */
export function cleanFrames(frames, nodes) {
  const have = nodes ? new Set(nodes) : null; const out = [];
  for (const f of Array.isArray(frames) ? frames.slice(0, MAX_FRAMES) : []) {
    const n = {};
    for (const [k, v] of Object.entries(f?.nodes ?? {})) if ((!have || have.has(k)) && Array.isArray(v) && v.length === 3 && v.every((x) => fin(Number(x)))) n[k] = v.map((x) => num(x, -180, 180, 0));
    if (Object.keys(n).length) out.push({ move: num(f.move, 0.1, 4, 0.4), hold: num(f.hold, 0, 4, 0), nodes: n });
  }
  return out;
}

const snap = (a) => ({ frames: a.frames, speed: a.speed ?? 1, at: a.at ?? 0, ...(a.builtin ? { builtin: true } : {}) });

/** Adds or replaces an animation and returns what happened: 'new', or 'edited' (earlier version kept). */
export function putAnimation(lib, name, { frames, speed = 1 }, builtin, origin = 'custom', now = Date.now()) {
  const had = lib[name]; let prev = [];
  if (had) prev = [snap(had), ...(had.prev ?? [])].slice(0, KEEP_VERSIONS);
  else if (builtin) prev = [{ frames: builtin.frames, speed: builtin.speed ?? 1, at: 0, builtin: true }];
  lib[name] = { frames, speed: num(speed, 0.25, 4, 1), origin: had?.origin ?? (builtin ? 'builtin' : origin), at: now, prev };
  return had || builtin ? 'edited' : 'new';
}

/** Goes back one version. For a built-in's first override that means dropping the override. */
export function revertAnimation(lib, name) {
  const a = lib[name]; if (!a) return false; const p = (a.prev ?? [])[0]; if (!p) return false;
  if (p.builtin) delete lib[name]; else lib[name] = { ...a, frames: p.frames, speed: p.speed, at: Date.now(), prev: a.prev.slice(1) };
  return true;
}

export function trimAuto(lib) {
  const autos = Object.entries(lib).filter(([, a]) => a.origin === 'auto').sort((x, y) => y[1].at - x[1].at);
  for (const [n] of autos.slice(KEEP_AUTO)) delete lib[n];
}
export function nextAutoName(lib) { let i = 1; while (lib[`recent_${i}`]) i++; return `recent_${i}`; }

/** Everything shown in the Animations tab: library entries plus untouched built-in gestures. */
export function listAnimations(lib, builtinGestures) {
  const rows = Object.entries(lib).map(([name, a]) => ({ name, origin: a.origin ?? 'custom', frames: a.frames, speed: a.speed ?? 1, at: a.at ?? 0, versions: (a.prev ?? []).length, edited: !!builtinGestures[name], canRevert: (a.prev ?? []).length > 0 }));
  for (const [name, g] of Object.entries(builtinGestures)) if (!lib[name]) rows.push({ name, origin: 'builtin', frames: g.frames.map((f) => ({ move: f.move ?? 0.4, hold: f.hold ?? 0, nodes: f.nodes })), speed: g.speed ?? 1, at: 0, versions: 0, edited: false, canRevert: false });
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

/** The animation written in the same [ANIMATE ...] syntax the model uses, so it can read and edit what exists. */
export function describeAnimation(rig, name, a) {
  const frames = a.frames.map((f) => {
    const joints = Object.entries(f.nodes).map(([n, xyz]) => { const r = restOf(rig, n); return `${n} ${['x', 'y', 'z'].map((ax, i) => `${ax}=${+(xyz[i] - r[i]).toFixed(1)}`).join(' ')}`; });
    return `${joints.join(' ')} move=${f.move ?? 0.4} hold=${f.hold ?? 0}`;
  });
  return `[ANIMATE: ${name} | ${frames.join(' | ')}]`;
}
