// Agent -> model control. The model writes bracketed commands in its reply; this module parses them,
// validates every value against the rig limits, and returns animations for player.js. Commands are
// removed from the text that is shown and spoken. Anything unknown or out of range is dropped with a
// warning; nothing here can move a joint that rig.limits does not list or exceed its range.
//
//   [GESTURE: nod]                      named gesture (see rig.gestures)
//   [MOVE: head turn=20 hold=1.5]       joint + semantic axes, degrees relative to rest
//   [MOVE: left ear x=15 y=0 z=0]       raw local axes also accepted
//   [GAZE: right=15 up=5]               both eyes, degrees from rest
//   [BLINK]   [RESET]
//   [ANIMATE: name | joint axis=deg joint axis=deg move=0.4 hold=1 | ...]   author, play and SAVE an animation (re-using a name edits it)
//   [SETDEFAULT: joint x=.. y=.. z=..]   [SETLIMIT: joint x=min..max]   [CLEARLIMIT: joint x]   node defaults and ranges
//   [BACKGROUND: name]   switch the scene behind her

import { ROXANNE_RIG } from './rig.js';

const TAG = /\[(GESTURE|PLAY|MOVE|GAZE|BLINK|RESET|ANIMATE|SETDEFAULT|SETLIMIT|CLEARLIMIT|BACKGROUND)\b:?\s*([^\]\n]*)\]/gi;
export const MAX_FRAME_SECONDS = 4;
export const MAX_ACTIONS = 6;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const key = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

export function restOf(rig, node) { return rig.rest[node] ?? [0, 0, 0]; }

/** Clamps an absolute offset triple to the joint's limits. Returns null for a joint with no limits. */
export function clampOffset(rig, node, xyz) {
  const lim = rig.limits[node];
  if (!lim) return null;
  return xyz.map((v, i) => clamp(Number.isFinite(v) ? v : 0, lim[i][0], lim[i][1]));
}

export function resolveNode(rig, name) {
  const k = key(name);
  if (rig.aliases[k]) return rig.aliases[k];
  return Object.keys(rig.limits).find((n) => key(n) === k) ?? null;
}

function parseArgs(arg) {
  // "left ear x=15 hold=1" -> { words: 'left ear', kv: { x: 15, hold: 1 } }
  const kv = {};
  const words = [];
  for (const tok of arg.trim().split(/\s+/).filter(Boolean)) {
    const m = /^([a-z]+)=(-?\d+(?:\.\d+)?)$/i.exec(tok);
    if (m) kv[m[1].toLowerCase()] = Number(m[2]);
    else if (!Object.keys(kv).length) words.push(tok);
  }
  return { words: words.join(' '), kv };
}

// Semantic axes -> [axisIndex, sign], per joint, from rig.semantic (the joints are Maya-oriented, so e.g.
// the head's pitch axis is local Y). Joints without an entry accept raw x / y / z only.
function semanticAxes(rig, node) { return (rig.semantic && rig.semantic[node]) || {}; }

function moveAction(rig, arg, warnings) {
  const { words, kv } = parseArgs(arg);
  const node = resolveNode(rig, words);
  if (!node) { warnings.push(`MOVE: unknown or uncontrollable joint "${words}"`); return null; }
  const rest = restOf(rig, node);
  const delta = [0, 0, 0];
  const sem = semanticAxes(rig, node);
  let any = false;
  for (const [name, value] of Object.entries(kv)) {
    if (name === 'hold' || name === 'move') continue;
    if (name in sem) { const [axis, sign] = sem[name]; delta[axis] += sign * value; any = true; }
    else if (name === 'x' || name === 'y' || name === 'z') { delta['xyz'.indexOf(name)] += value; any = true; }
    else warnings.push(`MOVE ${node}: unknown axis "${name}"`);
  }
  if (!any) { warnings.push(`MOVE ${node}: no usable axis values`); return null; }
  const target = clampOffset(rig, node, rest.map((r, i) => r + delta[i]));
  const asked = rest.map((r, i) => r + delta[i]);
  if (target.some((v, i) => v !== asked[i])) warnings.push(`MOVE ${node}: clamped to limits`);
  const move = clamp(kv.move ?? 0.6, 0.1, MAX_FRAME_SECONDS);
  const hold = clamp(kv.hold ?? 1, 0, MAX_FRAME_SECONDS);
  return { type: 'animation', id: `move:${node}`, frames: [{ move, hold, nodes: { [node]: target } }] };
}

function gazeAction(rig, arg, warnings) {
  const { kv } = parseArgs(arg);
  // Same mapping as FacialCalibration.gazePose: avatar-right is -Y, up is -X, on top of rest.
  const right = Number.isFinite(kv.right) ? kv.right : 0;
  const up = Number.isFinite(kv.up) ? kv.up : 0;
  const nodes = {};
  for (const eye of rig.face.eyes) {
    const rest = restOf(rig, eye);
    const t = clampOffset(rig, eye, [rest[0] - up, rest[1] - right, rest[2]]);
    nodes[eye] = t;
  }
  return { type: 'animation', id: 'gaze', frames: [{ move: clamp(kv.move ?? 0.25, 0.1, MAX_FRAME_SECONDS), hold: clamp(kv.hold ?? 1.5, 0, MAX_FRAME_SECONDS), nodes }] };
}

function blinkAction(rig) {
  const f = rig.face; const nodes = {};
  for (const n of f.upperLids) nodes[n] = [f.upperClosed, 0, 0];
  for (const n of f.lowerLids) nodes[n] = [f.lowerClosed, 0, 0];
  return { type: 'animation', id: 'blink', frames: [{ move: 0.1, hold: 0.05, nodes }] };
}

function gestureAction(rig, arg, warnings) {
  const name = key(arg);
  const g = Object.entries(rig.gestures).find(([n]) => key(n) === name);
  if (!g) { warnings.push(`GESTURE: unknown gesture "${arg.trim()}"`); return null; }
  const frames = g[1].frames.map((f) => {
    const nodes = {};
    for (const [n, xyz] of Object.entries(f.nodes)) {
      const c = clampOffset(rig, n, xyz);
      if (c) nodes[n] = c;
    }
    return { move: clamp(f.move ?? 0.4, 0.1, MAX_FRAME_SECONDS), hold: clamp(f.hold ?? 0, 0, MAX_FRAME_SECONDS), nodes };
  });
  return { type: 'animation', id: `gesture:${g[0]}`, frames, speed: g[1].speed ?? 1 };
}


const KV = /^([a-z]+)=(-?\d+(?:\.\d+)?)$/i;
const RANGE = /^([a-z]+)=(-?\d+(?:\.\d+)?)\.\.(-?\d+(?:\.\d+)?)$/i;
export const MAX_ANIM_FRAMES = 12;
/** Animation names are stored lower case with underscores, e.g. "Hip Sway" -> hip_sway. */
export const animName = (s) => String(s ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);

/** "head nod=10 turn=5 L ear y=20 hold=1" -> several joints, each with its own axes, plus shared move/hold. Each joint becomes an absolute, clamped pose. */
function parseFrame(rig, text, warnings, tag) {
  const groups = []; let words = []; let cur = null; const shared = {};
  for (const tok of text.trim().split(/\s+/).filter(Boolean)) {
    const m = KV.exec(tok);
    if (m) { const k = m[1].toLowerCase(); if (k === 'move' || k === 'hold') shared[k] = Number(m[2]); else { if (!cur) { cur = { words: words.join(' '), kv: {} }; groups.push(cur); words = []; } cur.kv[k] = Number(m[2]); } }
    else { if (cur) { cur = null; words = []; } words.push(tok); }
  }
  const nodes = {};
  for (const g of groups) {
    const node = resolveNode(rig, g.words); if (!node) { warnings.push(`${tag}: unknown or uncontrollable joint "${g.words}"`); continue; }
    const rest = restOf(rig, node); const delta = [0, 0, 0]; const sem = semanticAxes(rig, node); let any = false;
    for (const [k, v] of Object.entries(g.kv)) {
      if (k in sem) { const [a, s] = sem[k]; delta[a] += s * v; any = true; } else if ('xyz'.includes(k) && k.length === 1) { delta['xyz'.indexOf(k)] += v; any = true; } else warnings.push(`${tag} ${node}: unknown axis "${k}"`);
    }
    if (!any) continue; const want = rest.map((r, i) => r + delta[i]); const got = clampOffset(rig, node, want);
    if (got.some((v, i) => v !== want[i])) warnings.push(`${tag} ${node}: clamped to limits`); nodes[node] = got;
  }
  return { move: clamp(shared.move ?? 0.4, 0.1, MAX_FRAME_SECONDS), hold: clamp(shared.hold ?? 0.2, 0, MAX_FRAME_SECONDS), nodes };
}

function animateAction(rig, arg, warnings) {
  const parts = arg.split('|').map((s) => s.trim()).filter(Boolean); const name = animName(parts.shift());
  if (!name) { warnings.push('ANIMATE: missing a name'); return []; }
  const frames = parts.slice(0, MAX_ANIM_FRAMES).map((f) => parseFrame(rig, f, warnings, 'ANIMATE')).filter((f) => Object.keys(f.nodes).length);
  if (!frames.length) { warnings.push(`ANIMATE ${name}: no usable frames`); return []; }
  return [{ type: 'save', name, frames, speed: 1 }, { type: 'animation', id: `gesture:${name}`, frames, speed: 1 }];
}

function defaultAction(rig, arg, warnings) {
  const { words, kv } = parseArgs(arg); const node = resolveNode(rig, words); if (!node) { warnings.push(`SETDEFAULT: unknown joint "${words}"`); return null; }
  const rest = restOf(rig, node); const xyz = [...rest]; const sem = semanticAxes(rig, node); let any = false;
  for (const [k, v] of Object.entries(kv)) { if (k in sem) { const [a, s] = sem[k]; xyz[a] = rest[a] + s * v; any = true; } else if (k.length === 1 && 'xyz'.includes(k)) { xyz['xyz'.indexOf(k)] = v; any = true; } }
  if (!any) { warnings.push(`SETDEFAULT ${node}: no usable axis values`); return null; }
  return { type: 'calib', op: 'setDefault', node, xyz: xyz.map((v) => clamp(v, -180, 180)) };
}

function limitActions(rig, arg, warnings) {
  const toks = arg.trim().split(/\s+/).filter(Boolean); const words = []; const ranges = [];
  for (const tok of toks) { const m = RANGE.exec(tok); if (m) ranges.push([m[1].toLowerCase(), Number(m[2]), Number(m[3])]); else if (!ranges.length) words.push(tok); }
  const node = resolveNode(rig, words.join(' ')); if (!node) { warnings.push(`SETLIMIT: unknown joint "${words.join(' ')}"`); return []; }
  const rest = restOf(rig, node); const sem = semanticAxes(rig, node); const out = [];
  for (const [k, a, b] of ranges) {
    let axis, lo = Math.min(a, b), hi = Math.max(a, b);
    if (k in sem) { const [ax, s] = sem[k]; axis = ax; const x = rest[ax] + s * a, y = rest[ax] + s * b; lo = Math.min(x, y); hi = Math.max(x, y); } else if (k.length === 1 && 'xyz'.includes(k)) axis = 'xyz'.indexOf(k); else { warnings.push(`SETLIMIT ${node}: unknown axis "${k}"`); continue; }
    out.push({ type: 'calib', op: 'setLimit', node, axis, min: clamp(lo, -180, 180), max: clamp(hi, -180, 180) });
  }
  if (!out.length) warnings.push(`SETLIMIT ${node}: no usable ranges (write x=-30..30)`);
  return out;
}

function clearLimitActions(rig, arg, warnings) {
  const toks = arg.trim().split(/\s+/).filter(Boolean); const axes = toks.filter((x) => /^[xyz]$/i.test(x)).map((x) => 'xyz'.indexOf(x.toLowerCase()));
  const node = resolveNode(rig, toks.filter((x) => !/^[xyz]$/i.test(x)).join(' ')); if (!node) { warnings.push(`CLEARLIMIT: unknown joint "${arg.trim()}"`); return []; }
  return (axes.length ? axes : [0, 1, 2]).map((axis) => ({ type: 'calib', op: 'clearLimit', node, axis }));
}

/** Parses a model reply. Returns { text, actions, warnings }; `text` has all control tags removed. */
export function parseControl(reply, rig = ROXANNE_RIG) {
  const actions = [];
  const warnings = [];
  const text = String(reply).replace(TAG, (_, cmd, arg) => {
    if (actions.length >= MAX_ACTIONS) { warnings.push(`dropped ${cmd}: more than ${MAX_ACTIONS} actions in one reply`); return ''; }
    const c = cmd.toUpperCase();
    if (c === 'ANIMATE') { actions.push(...animateAction(rig, arg, warnings)); return ''; }
    if (c === 'SETLIMIT') { actions.push(...limitActions(rig, arg, warnings)); return ''; }
    if (c === 'CLEARLIMIT') { actions.push(...clearLimitActions(rig, arg, warnings)); return ''; }
    const a = c === 'MOVE' ? moveAction(rig, arg, warnings)
      : c === 'GAZE' ? gazeAction(rig, arg, warnings)
      : c === 'BLINK' ? blinkAction(rig)
      : c === 'GESTURE' || c === 'PLAY' ? gestureAction(rig, arg, warnings)
      : c === 'SETDEFAULT' ? defaultAction(rig, arg, warnings)
      : c === 'BACKGROUND' ? (arg.trim() ? { type: 'background', value: arg.trim().slice(0, 60) } : null)
      : { type: 'reset' };
    if (a) actions.push(a);
    return '';
  }).replace(/[ \t]+\n/g, '\n').replace(/ {2,}/g, ' ').trim();
  return { text, actions, warnings };
}

/** Prompt text telling the model what it can do. Generated from the rig so it never drifts. */
export function describeControls(rig = ROXANNE_RIG, { backgrounds = [], background = '' } = {}) {
  const gestures = Object.keys(rig.gestures).join(', ') || '(none)';
  const joints = Object.keys(rig.aliases).join(', ');
  return [
    'You can move your own body. Put commands in square brackets anywhere in your reply; they are never shown or spoken. Use them sparingly and only when they fit what you are saying.',
    `[GESTURE: name] — one of: ${gestures}.`,
    `[MOVE: joint axis=degrees hold=seconds] — joints: ${joints}. For neck, head, spine and chest use nod (+ is down), turn (+ is toward the viewer's right) and tilt (+ is toward the viewer's right); other joints take raw x, y, z. Use small values; the body enforces limits.`,
    '[GAZE: right=degrees up=degrees] looks somewhere; [BLINK] blinks; [RESET] returns to neutral.',
    '[ANIMATE: name | joint axis=deg joint axis=deg move=seconds hold=seconds | next frame ...] creates (or, if the name already exists, edits) an animation, plays it and saves it for next time. Up to 12 frames, angles are relative to rest like MOVE. When you are asked to do a dance or pose you do not know, look it up with the web tools first, then build it with ANIMATE. Saved animations can be played with [GESTURE: name]. Say in your reply what you created or changed.',
    'Only when the user explicitly asks you to set, change or clear a default pose or a movement range: [SETDEFAULT: joint x=deg y=deg z=deg] (raw x y z are absolute; nod/turn/tilt are relative to the current default), [SETLIMIT: joint x=min..max] (x y z absolute; nod/turn/tilt relative to the default) and [CLEARLIMIT: joint x]. Never change defaults or limits on your own.',
  ...(backgrounds.length ? [`The scene behind you is "${background || 'default'}". You can change it with [BACKGROUND: name] when it fits the mood or the user asks: ${backgrounds.join(', ')}.`] : []),
  ].join('\n');
}
