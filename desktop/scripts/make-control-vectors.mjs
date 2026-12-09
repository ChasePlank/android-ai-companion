// Regenerates test/control-vectors.json from the JS control + player; the Kotlin port is tested against the same file.
import { parseControl } from '../shared/control.js';
import { AnimationPlayer } from '../shared/player.js';
import { ROXANNE_RIG } from '../shared/rig.js';
import { writeFileSync } from 'node:fs';

const f3 = (v) => v.toFixed(3);
export const canon = (a) => a.type === 'reset' ? 'reset|reset|1.000|' : `${a.type}|${a.id}|${f3(a.speed ?? 1)}|` + a.frames.map((f) => `${f3(f.move)},${f3(f.hold)},` + Object.keys(f.nodes).sort().map((n) => `${n}=` + f.nodes[n].map(f3).join('/')).join(',')).join(';');

const replies = [
  'Hello! [GESTURE: wave] nice to see you',
  'hmm [GESTURE: Flick Ears] ok',
  '[MOVE: head nod=10 turn=-20 hold=2] looking',
  '[MOVE: Left Ear x=15 y=0 z=0]',
  '[MOVE: head nod=999 turn=999]',
  '[MOVE: tail y=20 hold=9] [MOVE: tailtip x=500]',
  '[GAZE: right=15 up=5] [BLINK]',
  '[GAZE: right=100 up=-100 move=1 hold=0.5]',
  '[RESET] done',
  '[GESTURE: backflip] [MOVE: elbow x=3] [MOVE: nose x=1] [MOVE: head sideways=3]',
  'no tags here',
  '[GESTURE: nod][GESTURE: shake][GESTURE: tilt][GESTURE: think][GESTURE: wave][GESTURE: wag_tail][BLINK][RESET]',
  'text   with   spaces [BLINK]  \nnext line [blink]',
  '[MOVE: jaw y=100] [MOVE: leftshoulder x=-100 hold=1.5 move=0.2]',
];
const parse = replies.map((r) => { const p = parseControl(r, ROXANNE_RIG); return { reply: r, text: p.text, actions: p.actions.map(canon), warnings: p.warnings }; });

const player = [];
for (const [name, reply] of [['wave', '[GESTURE: wave]'], ['two', '[GESTURE: nod] [GESTURE: wave] [MOVE: head turn=20]']]) {
  const pl = new AnimationPlayer(ROXANNE_RIG, () => ({}));
  for (const a of parseControl(reply, ROXANNE_RIG).actions) if (a.type === 'animation') pl.request(a);
  const steps = [];
  for (let i = 0; i < 70; i++) { const { pose, released } = pl.tick(0.1); steps.push(Object.keys(pose).sort().map((n) => `${n}=` + pose[n].map(f3).join('/')).join(',') + '|' + released.slice().sort().join(',')); }
  player.push({ name, reply, steps });
}
writeFileSync(new URL('../test/control-vectors.json', import.meta.url), JSON.stringify({ parse, player }, null, 1) + '\n');
console.log(parse.length, 'parse vectors,', player.length, 'player traces');
