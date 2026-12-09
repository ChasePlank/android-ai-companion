// Animation playback, independent of any renderer. Mirrors NodeAnimationPlayer.kt: each animation owns
// the joints it touches, animations touching owned joints wait in a queue, motion is smoothstep-blended,
// and every animation begins from the current pose and ends back at rest.

import { restOf } from './control.js';

const smooth = (t) => t * t * (3 - 2 * t);
const lerp3 = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

export class AnimationPlayer {
  /** rig: rig data. current(): returns { node: [x,y,z] } of the pose now displayed (for blending start). */
  constructor(rig, current = () => ({})) {
    this.rig = rig; this.current = current; this.active = []; this.queue = []; this.maxQueue = 8;
  }
  running() { return this.active.length > 0 || this.queue.length > 0; }
  owns(node) { return this.active.some((a) => a.nodes.has(node)); }
  request(anim) {
    const nodes = new Set(anim.frames.flatMap((f) => Object.keys(f.nodes)));
    if (!nodes.size) return false;
    if (this.queue.length >= this.maxQueue) return false;
    this.queue.push({ anim, nodes }); return true;
  }
  cancelAll() { const owned = this.active.flatMap((a) => [...a.nodes]); this.active = []; this.queue = []; return owned; }

  /** Advances by dt seconds. Returns { pose, released } where pose maps owned joints to offsets and
   *  released lists joints whose animation just finished (they are at rest and idle may take over). */
  tick(dt) {
    const pose = {}; const released = [];
    for (const run of this.active.slice()) {
      run.elapsed += dt * run.speed;
      let left = run.elapsed; let from = run.start; let out = null;
      for (const f of run.frames) {
        if (left < f.move) { out = this.#blend(run, from, f.pose, smooth(left / f.move)); break; }
        left -= f.move;
        if (left < f.hold) { out = this.#blend(run, f.pose, f.pose, 0); break; }
        left -= f.hold; from = f.pose;
      }
      if (!out) { out = this.#blend(run, from, from, 0); this.active.splice(this.active.indexOf(run), 1); released.push(...run.nodes); }
      Object.assign(pose, out);
    }
    for (const q of this.queue.slice()) {
      if (this.active.some((a) => [...a.nodes].some((n) => q.nodes.has(n)))) continue;
      this.queue.splice(this.queue.indexOf(q), 1);
      const cur = this.current();
      const full = (p) => Object.fromEntries([...q.nodes].map((n) => [n, p[n] ?? restOf(this.rig, n)]));
      const rest = full({});
      const frames = [
        { move: 0.25, hold: 0, pose: rest },
        ...q.anim.frames.map((f) => ({ move: f.move, hold: f.hold, pose: full(f.nodes) })),
        { move: 0.35, hold: 0, pose: rest },
      ];
      this.active.push({ nodes: q.nodes, frames, start: full(cur), elapsed: 0, speed: q.anim.speed ?? 1 });
    }
    return { pose, released };
  }
  #blend(run, a, b, t) {
    const o = {};
    for (const n of run.nodes) o[n] = lerp3(a[n] ?? restOf(this.rig, n), b[n] ?? restOf(this.rig, n), t);
    return o;
  }
}
