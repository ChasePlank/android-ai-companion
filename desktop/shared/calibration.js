// Per-model node calibration, mirroring the phone's node screen (ModelNodeActivity.kt): for every node you can store a default
// pose (fixes the generic T-pose most models load in), a minimum and maximum on each axis (so motion stays clear of other
// parts), and a model orientation. Limits differ per node, so nothing is universal; profiles can be copied between models by
// node name, and only nodes both models share transfer.
const AXES = ['x', 'y', 'z'];
const fin = (v) => typeof v === 'number' && Number.isFinite(v);
export const emptyProfile = () => ({ defaults: {}, limits: {}, orientation: [0, 0, 0], labels: {} });
/** A name the user gave a node they did not recognise ("Left wrist"). Plain text, one line, 40 characters. */
export const cleanLabel = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
const triple = (a) => (Array.isArray(a) && a.length === 3 && a.every(fin) ? a.map(Number) : null);

export function cleanProfile(p, nodes) {
  const out = emptyProfile(); const have = nodes ? new Set(nodes) : null;
  for (const [n, v] of Object.entries(p?.defaults ?? {})) { const t = triple(v); if (t && (!have || have.has(n))) out.defaults[n] = t; }
  for (const [n, v] of Object.entries(p?.limits ?? {})) {
    if (have && !have.has(n)) continue; if (!Array.isArray(v) || v.length !== 3) continue;
    const l = v.map((r) => (Array.isArray(r) && r.length === 2 && fin(r[0]) && fin(r[1]) && r[0] <= r[1] ? [r[0], r[1]] : null));
    if (l.some(Boolean)) out.limits[n] = l;
  }
  for (const [n, v] of Object.entries(p?.labels ?? {})) { const l = cleanLabel(v); if (l && (!have || have.has(n))) out.labels[n] = l; }
  out.orientation = triple(p?.orientation) ?? [0, 0, 0]; return out;
}

/** Applies one edit. Throws with a plain-language reason when the edit would break the profile's rules. */
export function applyOp(profile, op, nodes) {
  const p = cleanProfile(profile, null); const have = new Set(nodes);
  const node = () => { if (!have.has(op.node)) throw new Error('Unknown node'); return op.node; };
  const axis = () => { const a = Number(op.axis); if (![0, 1, 2].includes(a)) throw new Error('Axis must be 0, 1 or 2'); return a; };
  const inLimits = (n, xyz) => { const l = p.limits[n]; if (l) xyz.forEach((v, i) => { if (l[i] && (v < l[i][0] || v > l[i][1])) throw new Error(`Default outside saved limits on ${AXES[i].toUpperCase()}; clear that axis's limits first`); }); };
  switch (op.op) {
    case 'setDefault': { const n = node(); const t = triple(op.xyz); if (!t) throw new Error('Bad angles'); inLimits(n, t); p.defaults[n] = t; break; }
    case 'setDefaults': { for (const [n, v] of Object.entries(op.pose ?? {})) { if (!have.has(n)) continue; const t = triple(v); if (!t) throw new Error(`Bad angles for ${n}`); inLimits(n, t); p.defaults[n] = t; } break; }
    case 'setLabel': { const n = node(); const l = cleanLabel(op.label); if (l) p.labels[n] = l; else delete p.labels[n]; break; }
    case 'clearDefault': delete p.defaults[node()]; break;
    case 'setLimit': {
      const n = node(), a = axis(); const l = p.limits[n] ?? [null, null, null]; const cur = l[a] ?? [-90, 90];
      const lo = op.min === undefined ? cur[0] : Number(op.min), hi = op.max === undefined ? cur[1] : Number(op.max);
      if (!fin(lo) || !fin(hi)) throw new Error('Bad limit'); if (lo > hi) throw new Error("Minimum cannot exceed maximum. Clear this axis's limits first.");
      const d = p.defaults[n]?.[a] ?? 0; if (d < lo || d > hi) throw new Error('Saved default is outside that range. Set the node default first.');
      l[a] = [lo, hi]; p.limits[n] = l; break;
    }
    case 'clearLimit': { const n = node(), a = axis(); const l = p.limits[n]; if (l) { l[a] = null; if (!l.some(Boolean)) delete p.limits[n]; } break; }
    case 'setOrientation': { const t = triple(op.xyz); if (!t) throw new Error('Bad angles'); p.orientation = t; break; }
    case 'clear': return emptyProfile();
    default: throw new Error('Unknown edit');
  }
  return p;
}

/** Copies defaults and limits from another model's profile to nodes that exist (by exact name) in this one. */
export function transfer(from, toNodes) {
  const have = new Set(toNodes); const out = emptyProfile(); const moved = new Set();
  for (const [n, v] of Object.entries(from.defaults ?? {})) if (have.has(n)) { out.defaults[n] = [...v]; moved.add(n); }
  for (const [n, v] of Object.entries(from.limits ?? {})) if (have.has(n)) { out.limits[n] = v.map((r) => (r ? [...r] : null)); moved.add(n); }
  for (const [n, l] of Object.entries(from.labels ?? {})) if (have.has(n)) { out.labels[n] = l; moved.add(n); }
  out.orientation = [...(from.orientation ?? [0, 0, 0])];
  const source = new Set([...Object.keys(from.defaults ?? {}), ...Object.keys(from.limits ?? {})]);
  return { profile: out, matched: [...moved], unmatched: [...source].filter((n) => !moved.has(n)) };
}

/** Rig data for one model: its saved defaults become the rest pose and its saved limits bound every gesture and agent move. */
export function effectiveRig(base, profile, { rigged }) {
  const p = cleanProfile(profile, null);
  const rest = { ...(rigged ? base.rest : {}), ...p.defaults };
  const limits = { ...(rigged ? base.limits : {}) };
  for (const [n, l] of Object.entries(p.limits)) { const prev = limits[n]; limits[n] = l.map((r, i) => r ?? prev?.[i] ?? [-90, 90]); }
  const aliases = { ...(rigged ? base.aliases : {}) };
  for (const [n, l] of Object.entries(p.labels)) { const k = l.toLowerCase().replace(/[^a-z0-9]/g, ''); if (k && limits[n] && !aliases[k]) aliases[k] = n; } // the agent can address a node by the name you gave it
  return { ...base, rest, limits, aliases, semantic: rigged ? base.semantic : {}, gestures: rigged ? base.gestures : {} };
}

/** Reads the phone's saved node calibration (SharedPreferences model_node_calibration_v1: profileKey -> JSON). Keys look like
 *  "v1:<file>:<sha>:<layout>" and node keys like "12:Head_jnt_06" or "12:Head_jnt_06:1". Returns { file: profile }. */
export function fromPhone(json) {
  const out = {}; const name = (k) => k.replace(/^\d+:/, '');
  for (const [key, raw] of Object.entries(json ?? {})) {
    const file = key.split(':')[1]; if (!file) continue; let v = raw; if (typeof v === 'string') { try { v = JSON.parse(v); } catch { continue; } }
    const p = emptyProfile();
    for (const [k, a] of Object.entries(v.defaults ?? {})) { const t = triple(a); if (t) p.defaults[name(k)] = t; }
    for (const [k, r] of Object.entries(v.limits ?? {})) {
      const m = /^(.*):([012])$/.exec(k); if (!m || !Array.isArray(r) || !fin(r[0]) || !fin(r[1])) continue;
      const n = name(m[1]); p.limits[n] ??= [null, null, null]; p.limits[n][Number(m[2])] = [r[0], r[1]];
    }
    for (const [k, a] of Object.entries(v.nodeAliases ?? {})) { const l = cleanLabel(a); if (l) p.labels[name(k)] = l; } // the phone's "Name selected node / edit alias"
    p.orientation = triple(v.orientation) ?? [0, 0, 0]; out[file] = p;
  }
  return out;
}
