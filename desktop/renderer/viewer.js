import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { AnimationPlayer } from '../shared/player.js';
import { restOf } from '../shared/control.js';

const AX = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
const RAD = Math.PI / 180;

export class RoxanneViewer {
  constructor(canvas, rig) {
    this.rig = rig; this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.01, 100);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(2, 3, 4); this.scene.add(key);
    this.controls = new OrbitControls(this.camera, canvas); this.controls.enableDamping = true; this.controls.enablePan = false;
    this.bones = new Map();            // joint name -> { node, base: Quaternion }
    this.offsets = {};                 // joint name -> [x,y,z] currently applied
    this.player = new AnimationPlayer(rig, () => this.offsets);
    this.edited = {}; this.speaking = false; this.model = null; this.clock = new THREE.Clock(); this.t = 0;
    this.nextBlink = 2; this.blinkT = -1;
    addEventListener('resize', () => this.resize()); this.resize();
    this.renderer.setAnimationLoop(() => this.frame());
  }
  resize() {
    const w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1;
    this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }
  unload() {
    if (!this.model) return;
    this.scene.remove(this.model); this.model.traverse((o) => { o.geometry?.dispose?.(); [].concat(o.material ?? []).forEach((m) => m.dispose?.()); });
    this.model = null; this.bones.clear(); for (const k of Object.keys(this.offsets)) delete this.offsets[k];
  }
  /** Every mesh in the model with a stable id, so parts (clothes, accessories, ...) can be shown or hidden. */
  meshes() {
    const out = []; const seen = new Map();
    this.model?.traverse((o) => { if (!o.isMesh) return; const base = o.name || o.parent?.name || 'mesh'; const n = (seen.get(base) ?? 0) + 1; seen.set(base, n); o.userData.partId = n > 1 ? `${base}#${n}` : base; out.push({ id: o.userData.partId, visible: o.visible }); });
    return out;
  }
  setMeshVisible(id, on) { this.model?.traverse((o) => { if (o.isMesh && o.userData.partId === id) o.visible = !!on; }); }
  async load(url, rigData, orientation) {
    this.unload(); if (rigData) this.setRig(rigData); this.edited = {};
    const gltf = await new GLTFLoader().loadAsync(url);
    this.model = gltf.scene; this.scene.add(this.model); this.meshes(); this.setOrientation(orientation); // assigns part ids
    this.model.traverse((o) => { if (o.name && !this.bones.has(o.name)) this.bones.set(o.name, { node: o, base: o.quaternion.clone() }); });
    const missing = [...Object.keys(this.rig.rest), ...Object.keys(this.rig.limits)].filter((n) => !this.bones.has(n));
    this.applyDefaults();
    this.model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.model); const size = box.getSize(new THREE.Vector3()); const c = box.getCenter(new THREE.Vector3());
    const dist = (Math.max(size.x, size.y, size.z) / 2) / Math.tan((this.camera.fov / 2) * RAD) * 1.25;
    this.controls.target.copy(c); this.camera.position.set(c.x, c.y, c.z + dist); this.camera.near = dist / 100; this.camera.far = dist * 20; this.camera.updateProjectionMatrix();
    this.controls.update();
    return { missing, bones: this.bones.size };
  }
  setRig(rig) { this.rig = rig; this.player.rig = rig; }
  setOrientation(xyz) { if (this.model) this.model.rotation.set(...(xyz ?? [0, 0, 0]).map((d) => d * RAD)); }
  boneNames() { return [...this.bones.keys()].sort(); }
  /** Every node to its saved default (the rig's rest), the rest of the model untouched. */
  applyDefaults() { for (const n of this.bones.keys()) this.offsets[n] = [...(this.rig.rest[n] ?? [0, 0, 0])]; this.edited = {}; this.applyPose(); }
  /** Every node to the pose the file was authored in, ignoring saved defaults (for inspection). */
  authoredPose() { for (const n of this.bones.keys()) this.offsets[n] = [0, 0, 0]; this.edited = {}; this.applyPose(); }
  edit(node, xyz) { this.edited[node] = [...xyz]; this.offsets[node] = [...xyz]; this.applyPose(); }
  current(node) { return [...(this.edited[node] ?? this.offsets[node] ?? this.rig.rest[node] ?? [0, 0, 0])]; }
  #apply(name, xyz) {
    const b = this.bones.get(name); if (!b) return;
    const q = b.base.clone();
    for (let i = 0; i < 3; i++) if (xyz[i]) q.multiply(new THREE.Quaternion().setFromAxisAngle(AX[i], xyz[i] * RAD));
    b.node.quaternion.copy(q);
  }
  applyPose() { for (const [n, xyz] of Object.entries(this.offsets)) this.#apply(n, xyz); }
  /** Idle motion that fills in for joints the agent is not currently driving. */
  #idle(dt) {
    const f = this.rig.face; this.t += dt;
    if (this.blinkT < 0 && this.t > this.nextBlink) { this.blinkT = 0; }
    let blink = 0;
    if (this.blinkT >= 0) { this.blinkT += dt; blink = Math.sin(Math.min(this.blinkT / 0.28, 1) * Math.PI); if (this.blinkT >= 0.28) { this.blinkT = -1; this.nextBlink = this.t + 3 + Math.random() * 3; } }
    const set = (n, xyz) => { if (!this.player.owns(n)) this.offsets[n] = xyz; };
    for (const n of f.upperLids ?? []) set(n, [f.upperClosed * blink, 0, 0]);
    for (const n of f.lowerLids ?? []) set(n, [(blink <= 0.5 ? f.lowerHalf * blink * 2 : f.lowerHalf + (f.lowerClosed - f.lowerHalf) * (blink - 0.5) * 2), 0, 0]);
    // Stylised talking motion during speech (not phoneme lip-sync), same as SpeechJawState.kt.
    let jaw = 0;
    if (this.speaking) { const s = this.t - this.speechStart; jaw = (0.5 - 0.5 * Math.cos(s * 2 * Math.PI * 4.2)) * (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(s * 2 * Math.PI * 1.3))); }
    if (f.jaw) {
      const jawDeg = f.jawClosed + (f.jawOpen - f.jawClosed) * jaw;
      const r = restOf(this.rig, f.jaw);
      set(f.jaw, r.map((v, i) => (i === f.jawAxis ? jawDeg : v)));
    } else if (f.talk) { // no jaw joint on this body: a small head bob while it speaks
      const r = restOf(this.rig, f.talk.node); set(f.talk.node, r.map((v, i) => (i === f.talk.axis ? v + f.talk.sign * f.talk.amp * jaw : v)));
    }
  }
  setSpeaking(on) { this.speaking = on; if (on) this.speechStart = this.t; }
  play(actions) {
    for (const a of actions) { if (a.type === 'reset') this.reset(); else this.player.request(a); }
  }
  reset() { const owned = this.player.cancelAll(); for (const n of owned) this.offsets[n] = [...restOf(this.rig, n)]; }
  frame() {
    const dt = Math.min(this.clock.getDelta(), 0.1);
    if (this.model) {
      const { pose, released } = this.player.tick(dt);
      for (const n of released) this.offsets[n] = [...restOf(this.rig, n)];
      Object.assign(this.offsets, pose);
      this.#idle(dt);
      for (const [n, xyz] of Object.entries(this.edited)) this.offsets[n] = xyz;
      this.applyPose();
    }
    this.controls.update(); this.renderer.render(this.scene, this.camera);
  }
}
