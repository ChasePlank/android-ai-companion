// Procedural idle animation (blinks, gaze, head) plus avatar actions a character can trigger
// from its own replies. A port of IdleFacialAnimator.kt: same timings, same ranges, same axes.
// update() returns joint offsets in degrees (X, Y, Z) relative to each joint's rest pose; the
// renderer composes them as rest * Rx * Ry * Rz, the same order the Android code uses.

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const unit = (v) => (Number.isFinite(v) ? clamp(v, 0, 1) : 0);
const smooth = (v) => { const t = clamp(v, 0, 1); return t * t * (3 - 2 * t); };
/** Ease in over 0.15 s and out over 0.25 s. */
const envelope = (t, dur) => smooth(Math.min(t / 0.15, (dur - t) / 0.25));

export function blinkPose(rig, closure) {
  const a = unit(closure);
  const { upperClosed, lowerHalf, lowerClosed } = rig.lid;
  const lower = a <= 0.5 ? lowerHalf * (a * 2) : lowerHalf + (lowerClosed - lowerHalf) * ((a - 0.5) * 2);
  return { upper: upperClosed * a, lower };
}

export const ACTION_DURATION = {
  blink: 0.4, wink_left: 0.5, wink_right: 0.5, nod: 1.2, shake: 1.2,
  look_left: 2.5, look_right: 2.5, look_up: 2.5, look_down: 2.5, look_center: 2.5,
  squint: 2.0, sleepy: 3.0,
};

// Gaze targets as [right, up] degrees. Always inside the idle ranges (right -30..20, up -20..20).
const LOOK = { look_left: [-25, 0], look_right: [18, 0], look_up: [0, 18], look_down: [0, -18], look_center: [0, 0] };

export class RigAnimator {
  constructor(rig, random = Math.random) {
    this.rig = rig; this.random = random; this.queue = []; this.act = null;
    this.reset();
  }

  #between(lo, hi) { return lo + this.random() * (hi - lo); }

  reset() {
    this.clock = 0; this.blinkStart = -1; this.nextBlink = this.#between(2.5, 6.5);
    this.closing = 0.09; this.hold = 0.025; this.opening = 0.15; this.second = false;
    this.nextGaze = this.#between(1, 2.5); this.gazeStart = -1; this.gazeDuration = 0.2;
    this.fromRight = 0; this.fromUp = 0; this.targetRight = 0; this.targetUp = 0; this.right = 0; this.up = 0;
    this.head = [0, 0, 0]; this.headFrom = [0, 0, 0]; this.headTarget = [0, 0, 0]; this.headStart = -1; this.headDuration = 0.8;
    this.act = null; this.queue.length = 0;
  }

  /** Queues an action by name. Returns false if this rig does not support it. */
  perform(name) {
    if (!this.rig.actions.includes(name) || !(name in ACTION_DURATION)) return false;
    if (this.queue.length < 3) this.queue.push(name);
    return true;
  }

  #start(name) {
    this.act = { name, t: 0, dur: ACTION_DURATION[name] };
    if (name === 'blink' && this.blinkStart < 0) this.nextBlink = this.clock;
    if (name in LOOK) {
      const [right, up] = LOOK[name];
      this.fromRight = this.right; this.fromUp = this.up;
      this.targetRight = right; this.targetUp = up;
      this.gazeDuration = 0.2; this.gazeStart = this.clock; this.nextGaze = this.clock + 2.7;
      this.#scheduleHead();
    }
  }

  #blink() {
    if (this.blinkStart < 0 && this.clock >= this.nextBlink) {
      this.blinkStart = this.clock;
      this.closing = this.#between(0.08, 0.12); this.hold = this.#between(0.015, 0.035); this.opening = this.#between(0.13, 0.20);
    }
    if (this.blinkStart < 0) return 0;
    const e = this.clock - this.blinkStart;
    if (e < this.closing) return smooth(e / this.closing);
    if (e < this.closing + this.hold) return 1;
    if (e < this.closing + this.hold + this.opening) return 1 - smooth((e - this.closing - this.hold) / this.opening);
    this.blinkStart = -1;
    const dbl = !this.second && this.random() < 0.12;
    this.second = dbl;
    this.nextBlink = this.clock + (dbl ? this.#between(0.14, 0.28) : this.#between(2.5, 6.5));
    return 0;
  }

  #gaze() {
    const lim = this.rig.limits;
    if (this.gazeStart < 0 && this.clock >= this.nextGaze) {
      this.fromRight = this.right; this.fromUp = this.up;
      if (this.random() < 0.45) { this.targetRight = 0; this.targetUp = 0; }
      else { this.targetRight = this.#between(lim.gazeRight[0], lim.gazeRight[1]); this.targetUp = this.#between(lim.gazeUp[0], lim.gazeUp[1]); }
      this.gazeDuration = this.#between(0.14, 0.28); this.gazeStart = this.clock;
      this.#scheduleHead();
    }
    if (this.gazeStart >= 0) {
      const t = clamp((this.clock - this.gazeStart) / this.gazeDuration, 0, 1);
      const a = smooth(t);
      this.right = this.fromRight + (this.targetRight - this.fromRight) * a;
      this.up = this.fromUp + (this.targetUp - this.fromUp) * a;
      if (t >= 1) { this.gazeStart = -1; this.nextGaze = this.clock + this.#between(1.5, 4.5); }
    }
  }

  #scheduleHead() {
    const lim = this.rig.limits.head;
    this.headFrom = [...this.head];
    if (this.targetRight === 0 && this.targetUp === 0) this.headTarget = [0, 0, 0];
    else {
      const larger = this.random() < 0.25;
      const follow = larger ? this.#between(0.9, 1.1) : this.#between(0.55, 0.85);
      const tilt = larger ? 12 : 6;
      this.headTarget = [
        clamp(this.#between(-tilt, tilt), -lim, lim),
        clamp(-this.targetUp * follow, -lim, lim),
        clamp(-this.targetRight * follow, -lim, lim),
      ];
    }
    this.headStart = this.clock + this.#between(0.18, 0.35);
    this.headDuration = this.#between(0.55, 1.2);
  }

  #headStep() {
    const lim = this.rig.limits.head;
    if (this.headStart >= 0 && this.clock >= this.headStart) {
      const t = clamp((this.clock - this.headStart) / this.headDuration, 0, 1);
      const a = smooth(t);
      for (let i = 0; i < 3; i++) this.head[i] = clamp(this.headFrom[i] + (this.headTarget[i] - this.headFrom[i]) * a, -lim, lim);
      if (t >= 1) this.headStart = -1;
    }
  }

  /**
   * Advance by dt seconds. jawOpen (0..1) is how open the speech-driven jaw should be.
   * Returns { jointName: [xDeg, yDeg, zDeg] }.
   */
  update(dt, jawOpen = 0) {
    if (!(dt >= 0) || dt > 0.5) { this.reset(); dt = 0; }
    this.clock += dt;
    if (!this.act && this.queue.length) this.#start(this.queue.shift());

    let lidL = 0; let lidR = 0; const headAdd = [0, 0, 0];
    if (this.act) {
      this.act.t += dt;
      const { name, t, dur } = this.act; const env = envelope(t, dur);
      if (name === 'wink_left') lidL = env;
      else if (name === 'wink_right') lidR = env;
      else if (name === 'squint') lidL = lidR = 0.4 * env;
      else if (name === 'sleepy') lidL = lidR = 0.6 * env;
      else if (name === 'nod') headAdd[1] = 10 * (0.5 - 0.5 * Math.cos(4 * Math.PI * t / dur));
      else if (name === 'shake') headAdd[2] = 15 * Math.sin(4 * Math.PI * t / dur) * env;
      if (t >= dur) this.act = null;
    }

    const closure = this.#blink();
    this.#gaze();
    this.#headStep();

    const n = this.rig.nodes; const lim = this.rig.limits.head;
    const left = blinkPose(this.rig, Math.max(closure, lidL));
    const right = blinkPose(this.rig, Math.max(closure, lidR));
    const poses = {};
    poses[n.upperL] = [left.upper, 0, 0]; poses[n.lowerL] = [left.lower, 0, 0];
    poses[n.upperR] = [right.upper, 0, 0]; poses[n.lowerR] = [right.lower, 0, 0];
    poses[n.eyeL] = [-this.up, -this.right, 0];
    poses[n.eyeR] = [-this.up, this.right, 0]; // the right eye's horizontal axis is reversed
    poses[n.head] = this.head.map((v, i) => clamp(v + headAdd[i], -lim, lim));
    poses[n.jaw] = [0, (this.rig.jaw.open - this.rig.jaw.closed) * unit(jawOpen), 0];
    return poses;
  }
}
