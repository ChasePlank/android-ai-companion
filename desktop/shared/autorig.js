// Automatic body rig for any model. Roxanne's rig (rig.js) is written by hand for her exact joint names; every other character has
// differently named, differently oriented joints, so here the rig is worked out from the model itself:
//   1. find the head, neck, spine, eyes, ears, arms, tail and jaw by name (skin joints only),
//   2. work out which local axis of each joint turns it "up/down", "left/right" and "sideways" in the world, from the joint's
//      world matrix in the authored pose (mirrored bones are handled),
//   3. return the same shape of data as ROXANNE_RIG, so gestures, [MOVE], [GAZE] and the calibration limits all work unchanged.
// A model that has none of these joints simply gets no body control.

const DEG = 180 / Math.PI;
const tokensOf = (name) => String(name).replace(/([a-z])([A-Z])/g, '$1 $2').split(/[^A-Za-z]+/).filter(Boolean).map((t) => t.toLowerCase());
const lettersOf = (name) => String(name).toLowerCase().replace(/[^a-z]/g, '');
const key = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

// ---- 4x4 column-major matrices ----
const ident = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function mul(a, b) { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; }
function trs(n) {
  if (Array.isArray(n.matrix) && n.matrix.length === 16) return n.matrix.map(Number);
  const t = n.translation ?? [0, 0, 0], q = n.rotation ?? [0, 0, 0, 1], s = n.scale ?? [1, 1, 1]; const [x, y, z, w] = q;
  const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
  return [(1 - 2 * (yy + zz)) * s[0], 2 * (xy + wz) * s[0], 2 * (xz - wy) * s[0], 0,
    2 * (xy - wz) * s[1], (1 - 2 * (xx + zz)) * s[1], 2 * (yz + wx) * s[1], 0,
    2 * (xz + wy) * s[2], 2 * (yz - wx) * s[2], (1 - 2 * (xx + yy)) * s[2], 0, t[0], t[1], t[2], 1];
}
const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** raw = glTF `nodes` array (name, children, translation/rotation/scale or matrix); joints = optional set of skin joint indices. */
export function worldInfo(raw) {
  const parent = new Array(raw.length).fill(-1); raw.forEach((n, i) => (n.children ?? []).forEach((c) => { if (c >= 0 && c < raw.length) parent[c] = i; }));
  const world = new Array(raw.length), depth = new Array(raw.length).fill(0);
  const visit = (i, pm, d, guard) => { if (guard > 400) return; world[i] = mul(pm, trs(raw[i])); depth[i] = d; (raw[i].children ?? []).forEach((c) => { if (c >= 0 && c < raw.length) visit(c, world[i], d + 1, guard + 1); }); };
  raw.forEach((_, i) => { if (parent[i] < 0) visit(i, ident(), 0, 0); });
  return { parent, world, depth };
}

/** Local axis (index + sign) of a node whose positive rotation turns the node about the given WORLD axis. */
function axisFor(m, w) {
  const cols = [0, 1, 2].map((i) => norm([m[i * 4], m[i * 4 + 1], m[i * 4 + 2]]));
  const det = dot(cross([m[0], m[1], m[2]], [m[4], m[5], m[6]]), [m[8], m[9], m[10]]);
  let best = 0; for (let i = 1; i < 3; i++) if (Math.abs(dot(cols[i], w)) > Math.abs(dot(cols[best], w))) best = i;
  const d = dot(cols[best], w); return [best, (d < 0 ? -1 : 1) * (det < 0 ? -1 : 1), Math.abs(d)];
}
const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1], nX = [-1, 0, 0], nZ = [0, 0, -1];
const sideOf = (t) => (t.includes('l') || t.includes('left') ? 'L' : t.includes('r') || t.includes('right') ? 'R' : null);

/** Finds the joints. Returns { role: nodeIndex | { L, R } }. */
export function findRoles(raw, joints, info) {
  const idx = raw.map((_, i) => i).filter((i) => raw[i].name && (!joints || joints.size === 0 || joints.has(i)));
  const info_ = idx.map((i) => ({ i, name: raw[i].name, t: tokensOf(raw[i].name), l: lettersOf(raw[i].name), d: info.depth[i] }));
  const bad = (a, words) => words.some((w) => a.t.includes(w) || a.l.includes(w));
  const first = (pred) => info_.filter(pred).sort((a, b) => a.d - b.d || a.i - b.i)[0]?.i ?? null;
  const sided = (pred) => ({ L: first((a) => pred(a) && sideOf(a.t) === 'L'), R: first((a) => pred(a) && sideOf(a.t) === 'R') });
  const notIk = (a) => !bad(a, ['ik', 'ctrl', 'pole', 'twist', 'pad']);
  const roles = {};
  roles.head = first((a) => notIk(a) && a.t.includes('head') && !bad(a, ['hair', 'band', 'top', 'end', 'tip', 'hat']));
  roles.neck = first((a) => notIk(a) && a.t.includes('neck') && !bad(a, ['necklace', 'tie', 'collar']));
  const spines = info_.filter((a) => notIk(a) && a.t.includes('spine')).sort((a, b) => a.d - b.d || a.i - b.i);
  roles.spine = spines[0]?.i ?? null;
  roles.chest = first((a) => notIk(a) && (a.t.includes('chest') || a.l === 'upperchest')) ?? spines[1]?.i ?? null;
  roles.jaw = first((a) => notIk(a) && a.t.includes('jaw'));
  roles.eye = sided((a) => notIk(a) && a.t.includes('eye') && !bad(a, ['eyelid', 'eyebrow', 'eyelash', 'lid', 'brow', 'lash']));
  roles.ear = sided((a) => notIk(a) && a.t.includes('ear') && !bad(a, ['earring', 'root']));
  roles.shoulder = sided((a) => notIk(a) && (a.t.includes('shoulder') || a.t.includes('clavicle')));
  roles.arm = sided((a) => notIk(a) && (a.l.includes('upperarm') || (a.t.includes('arm') && !a.l.includes('forearm') && !bad(a, ['armor', 'armature']))));
  roles.forearm = sided((a) => notIk(a) && (a.l.includes('forearm') || a.t.includes('elbow')));
  const tails = info_.filter((a) => notIk(a) && a.t.includes('tail')).sort((a, b) => a.d - b.d || a.i - b.i).map((a) => a.i);
  roles.tail = tails;
  // Some files have unreadable (non-Latin) names for the main body joints. The jaw's parent is the head, and the spine chain runs up from it.
  if (roles.head === null && roles.jaw !== null) {
    const ok = (i) => i >= 0 && info.depth[i] >= 2 && (!joints || joints.size === 0 || joints.has(i));
    let p = info.parent[roles.jaw]; const chain = [];
    while (ok(p) && chain.length < 4) { chain.push(p); p = info.parent[p]; }
    [roles.head = null, roles.neck = null, roles.chest = null, roles.spine = null] = [chain[0] ?? null, chain[1] ?? null, chain[2] ?? null, chain[3] ?? null];
  }
  for (const s of ['L', 'R']) if (roles.arm[s] === null && roles.shoulder[s] !== null) roles.arm[s] = roles.shoulder[s];
  return roles;
}

/** three.js renames nodes on load (spaces become _, and . : / [ ] are dropped); the rig must use the loaded names. */
export const sanitizeNodeName = (n) => String(n).replace(/\s/g, '_').replace(/[\[\].:/]/g, '');
const nm = (raw, i) => sanitizeNodeName(raw[i].name || `node_${i}`);
const childDir = (raw, info, i) => { // world direction from a joint toward its first child joint
  const p = (k) => [info.world[k][12], info.world[k][13], info.world[k][14]];
  for (const c of raw[i].children ?? []) { const d = p(c).map((v, a) => v - p(i)[a]); if (Math.hypot(...d) > 1e-6) return norm(d); }
  return null;
};

/** The rig for one model. `rest` = the user's saved default pose per node (absolute offsets); gestures are built around it. Returns null when nothing can be controlled. */
export function buildAutoRig(raw, { joints, rest = {} } = {}) {
  const info = worldInfo(raw); const roles = findRoles(raw, joints, info);
  const limits = {}, aliases = {}, semantic = {}, gestures = {};
  const R = (n) => rest[n] ?? [0, 0, 0];
  const lim = (n, a) => { limits[n] = [[-a, a], [-a, a], [-a, a]]; };
  /** semantic axis: name -> [localAxis, sign] from a world axis */
  const sem = (i, table) => { const n = nm(raw, i); semantic[n] ??= {}; for (const [k, w] of Object.entries(table)) { const [ax, sg] = axisFor(info.world[i], w); semantic[n][k] = [ax, sg]; } };
  const delta = (i, name, deg) => { const [ax, sg] = semantic[nm(raw, i)][name]; const v = [...R(nm(raw, i))]; v[ax] += sg * deg; return v; };
  const head = (i, alias, a) => { if (i === null) return; const n = nm(raw, i); aliases[alias] = n; lim(n, a); sem(i, { nod: X, turn: Y, tilt: nZ }); };
  head(roles.head, 'head', 35); head(roles.neck, 'neck', 30); head(roles.spine, 'spine', 12); head(roles.chest, 'chest', 12);
  for (const s of ['L', 'R']) {
    const word = s === 'L' ? 'left' : 'right'; const sign = s === 'L' ? 1 : -1;
    if (roles.ear[s] !== null) { const i = roles.ear[s]; aliases[`${word}ear`] = nm(raw, i); lim(nm(raw, i), 40); sem(i, { nod: X, turn: Y, tilt: nZ }); }
    if (roles.eye[s] !== null) { const i = roles.eye[s]; aliases[`${word}eye`] = nm(raw, i); lim(nm(raw, i), 30); sem(i, { right: Y, up: nX }); }
    if (roles.arm[s] !== null) { const i = roles.arm[s]; aliases[`${word}arm`] = nm(raw, i); lim(nm(raw, i), 100); sem(i, { raise: s === 'L' ? Z : nZ, forward: s === 'L' ? nX : nX }); }
    if (roles.forearm[s] !== null) {
      const i = roles.forearm[s]; aliases[`${word}elbow`] = nm(raw, i); lim(nm(raw, i), 100);
      const d = childDir(raw, info, i) ?? [sign, 0, 0]; const a = Math.abs(d[0]) > Math.abs(d[1]) ? Y : X; const bendAxis = dot(cross(a, d), Z) >= 0 ? a : a.map((v) => -v);
      sem(i, { bend: bendAxis, swing: s === 'L' ? Z : nZ });
    }
    void sign;
  }
  const tail = roles.tail ?? [];
  tail.slice(0, 8).forEach((i) => { lim(nm(raw, i), 40); sem(i, { sway: Y, lift: nX }); });
  if (tail.length) { const pick = (f) => tail[Math.min(tail.length - 1, Math.floor(f * tail.length))]; aliases.tailbase = nm(raw, tail[0]); aliases.tail = nm(raw, pick(0.4)); aliases.tailmid = nm(raw, pick(0.6)); aliases.tailtip = nm(raw, pick(0.9)); }
  if (roles.jaw !== null) { const n = nm(raw, roles.jaw); aliases.jaw = n; limits[n] = [[-5, 30], [-5, 30], [-5, 30]]; sem(roles.jaw, { open: X }); }
  if (!Object.keys(limits).length) return null;

  // ---- gestures (only the ones this body can do) ----
  const has = (i) => i !== null && i !== undefined && !!semantic[nm(raw, i)];
  const N = (i) => nm(raw, i);
  const frame = (move, hold, nodes) => ({ move, ...(hold ? { hold } : {}), nodes });
  const back = (...is) => Object.fromEntries(is.filter(has).map((i) => [N(i), [...R(N(i))]]));
  if (has(roles.head)) {
    const h = roles.head, nk = has(roles.neck) ? roles.neck : null; const pose = (dh, dn = 0) => ({ [N(h)]: delta(h, 'nod', dh), ...(nk !== null ? { [N(nk)]: delta(nk, 'nod', dn) } : {}) });
    gestures.nod = { frames: [frame(0.22, 0, pose(22, 5)), frame(0.22, 0, pose(4)), frame(0.22, 0, pose(22, 5)), frame(0.25, 0.1, back(h, nk))] };
    const turn = (d) => ({ [N(h)]: delta(h, 'turn', d) });
    gestures.shake = { frames: [frame(0.2, 0, turn(18)), frame(0.3, 0, turn(-18)), frame(0.3, 0, turn(14)), frame(0.25, 0, back(h))] };
    gestures.tilt = { frames: [frame(0.4, 1.2, { [N(h)]: delta(h, 'tilt', 16) })] };
    const eyes = ['L', 'R'].map((s) => roles.eye[s]).filter(has);
    gestures.think = { frames: [frame(0.5, 1.6, { [N(h)]: delta(h, 'tilt', 8), ...Object.fromEntries(eyes.map((e) => { const v = delta(e, 'up', 20); const [ax, sg] = semantic[N(e)].right; v[ax] += sg * -12; return [N(e), v]; })) })] };
  }
  const waver = has(roles.arm.R) ? 'R' : has(roles.arm.L) ? 'L' : null;
  if (waver) {
    const a = roles.arm[waver], f = has(roles.forearm[waver]) ? roles.forearm[waver] : null;
    const up = (sw) => ({ [N(a)]: delta(a, 'raise', 65), ...(f !== null ? { [N(f)]: delta(f, 'swing', sw) } : {}) });
    gestures.wave = { frames: [frame(0.5, 0, up(0)), frame(0.22, 0, up(25)), frame(0.22, 0, up(-25)), frame(0.22, 0, up(25)), frame(0.22, 0, up(-25)), frame(0.4, 0, back(a, f))] };
  }
  const ears = ['L', 'R'].map((s) => roles.ear[s]).filter(has);
  if (ears.length) { const p = (d) => Object.fromEntries(ears.map((e) => [N(e), delta(e, 'nod', d)])); gestures.flick_ears = { frames: [frame(0.12, 0, p(18)), frame(0.12, 0, p(0)), frame(0.12, 0, p(18)), frame(0.15, 0, back(...ears))] }; }
  if (tail.length >= 2) {
    const ts = [0, 1, 2].map((k) => tail[Math.min(tail.length - 1, Math.floor((k / 3) * tail.length) + (k ? 1 : 0))]).filter((v, k, arr) => arr.indexOf(v) === k && has(v));
    const p = (d) => Object.fromEntries(ts.map((t, k) => [N(t), delta(t, 'sway', d * (k ? 1 : 0.6))]));
    gestures.wag_tail = { frames: [frame(0.2, 0, p(25)), frame(0.3, 0, p(-25)), frame(0.3, 0, p(25)), frame(0.3, 0, p(-25)), frame(0.3, 0, back(...ts))] };
  }

  // ---- face ----
  const eyesAll = ['L', 'R'].map((s) => roles.eye[s]).filter(has);
  const face = { jaw: null, upperLids: [], lowerLids: [], eyes: eyesAll.map(N), gaze: Object.fromEntries(eyesAll.map((e) => [N(e), { right: semantic[N(e)].right, up: semantic[N(e)].up }])) };
  if (has(roles.jaw)) { const [ax, sg] = semantic[N(roles.jaw)].open; Object.assign(face, { jaw: N(roles.jaw), jawAxis: ax, jawSign: sg, jawClosed: R(N(roles.jaw))[ax], jawOpen: R(N(roles.jaw))[ax] + sg * 18 }); }
  else if (has(roles.head)) face.talk = { node: N(roles.head), axis: semantic[N(roles.head)].nod[0], sign: semantic[N(roles.head)].nod[1], amp: 3 };
  return { file: null, auto: true, rest: { ...rest }, limits, aliases, semantic, gestures, face, roles: Object.fromEntries(Object.entries(roles).filter(([, v]) => v !== null).map(([k, v]) => [k, Array.isArray(v) ? v.map(N) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null).map(([s, x]) => [s, N(x)])) : N(v)])) };
}
export const AUTO_AXIS_DEG = DEG; export const _key = key;
