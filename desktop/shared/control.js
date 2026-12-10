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

import { ROXANNE_RIG } from './rig.js';

const TAG = /\[(GESTURE|MOVE|GAZE|BLINK|RESET)\b:?\s*([^\]\n]*)\]/gi;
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
  for (const eye of rig.face.eyes ?? []) {
    const rest = restOf(rig, eye); const g = rig.face.gaze?.[eye]; let t;
    if (g) { const v = [...rest]; v[g.right[0]] += g.right[1] * right; v[g.up[0]] += g.up[1] * up; t = clampOffset(rig, eye, v); } // auto rigs know each eye's own axes
    else t = clampOffset(rig, eye, [rest[0] - up, rest[1] - right, rest[2]]);
    if (t) nodes[eye] = t;
  }
  if (!Object.keys(nodes).length) { warnings.push('GAZE: this body has no controllable eyes'); return null; }
  return { type: 'animation', id: 'gaze', frames: [{ move: clamp(kv.move ?? 0.25, 0.1, MAX_FRAME_SECONDS), hold: clamp(kv.hold ?? 1.5, 0, MAX_FRAME_SECONDS), nodes }] };
}

function blinkAction(rig) {
  const f = rig.face; const nodes = {};
  if (!(f.upperLids?.length)) return null; // no eyelid joints on this body
  for (const n of f.upperLids) nodes[n] = [f.upperClosed, 0, 0];
  for (const n of f.lowerLids ?? []) nodes[n] = [f.lowerClosed, 0, 0];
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

/** Parses a model reply. Returns { text, actions, warnings }; `text` has all control tags removed. */
export function parseControl(reply, rig = ROXANNE_RIG) {
  const actions = [];
  const warnings = [];
  const text = String(reply).replace(TAG, (_, cmd, arg) => {
    if (actions.length >= MAX_ACTIONS) { warnings.push(`dropped ${cmd}: more than ${MAX_ACTIONS} actions in one reply`); return ''; }
    const c = cmd.toUpperCase();
    const a = c === 'MOVE' ? moveAction(rig, arg, warnings)
      : c === 'GAZE' ? gazeAction(rig, arg, warnings)
      : c === 'BLINK' ? blinkAction(rig)
      : c === 'GESTURE' ? gestureAction(rig, arg, warnings)
      : { type: 'reset' };
    if (a) actions.push(a);
    return '';
  }).replace(/[ \t]+\n/g, '\n').replace(/ {2,}/g, ' ').trim();
  return { text, actions, warnings };
}

/** Prompt text telling the model what it can do. Generated from the rig so it never drifts. */
export function describeControls(rig = ROXANNE_RIG) {
  if (rig.auto) return describeAuto(rig);
  const gestures = Object.keys(rig.gestures).join(', ') || '(none)';
  const joints = Object.keys(rig.aliases).join(', ');
  return [
    'You can move your own body. Put commands in square brackets anywhere in your reply; they are never shown or spoken. Use them sparingly and only when they fit what you are saying.',
    `[GESTURE: name] — one of: ${gestures}.`,
    `[MOVE: joint axis=degrees hold=seconds] — joints: ${joints}. For neck, head, spine and chest use nod (+ is down), turn (+ is toward the viewer's right) and tilt (+ is toward the viewer's right); other joints take raw x, y, z. Use small values; the body enforces limits.`,
    '[GAZE: right=degrees up=degrees] looks somewhere; [BLINK] blinks; [RESET] returns to neutral.',
  ].join('\n');
}

/** Prompt text for an automatically built rig: lists only what this body can actually do. */
function describeAuto(rig) {
  const gestures = Object.keys(rig.gestures).join(', ') || '(none)';
  const joints = Object.entries(rig.aliases).map(([a, n]) => { const sem = Object.keys(rig.semantic?.[n] ?? {}); return sem.length ? `${a} (${sem.join('/')})` : a; }).join(', ');
  const lines = ['You can move your own body. Put commands in square brackets anywhere in your reply; they are never shown or spoken. Use them sparingly and only when they fit what you are saying.'];
  if (Object.keys(rig.gestures).length) lines.push(`[GESTURE: name] — one of: ${gestures}.`);
  lines.push(`[MOVE: joint axis=degrees hold=seconds] — joints: ${joints}. Positive nod is down, turn is toward the viewer's right, tilt is toward the viewer's right, raise lifts an arm outward, bend flexes an elbow, sway swings a tail sideways. Use small values; the body enforces limits.`);
  const tail = [];
  if (rig.face?.eyes?.length) tail.push('[GAZE: right=degrees up=degrees] looks somewhere');
  if (rig.face?.upperLids?.length) tail.push('[BLINK] blinks');
  tail.push('[RESET] returns to neutral.');
  lines.push(tail.join('; ').replace(/; \[RESET\]/, '; [RESET]'));
  return lines.join('\n');
}
