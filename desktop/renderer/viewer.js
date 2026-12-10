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
    this.controls.update(); this.#buildBackdrop();
    return { missing, bones: this.bones.size };
  }

  // ---- backgrounds: 2D colour / gradient / image on the stage, or a 3D scene (built-in or imported .glb) around her ----
  async setBackground(b) {
    this.bg = b ?? null; const stage = this.canvas.parentElement; stage.style.backgroundColor = ''; stage.style.backgroundImage = '';
    this.#dropBackdrop();
    if (!b || b.id === 'default') return;
    if (b.kind === 'css') { if (/gradient/.test(b.css)) stage.style.backgroundImage = b.css; else stage.style.backgroundColor = b.css; }
    else if (b.kind === 'image') stage.style.backgroundImage = `url("${b.url}")`;
    else await this.#buildBackdrop();
  }
  #dropBackdrop() {
    if (this.backdrop) { this.scene.remove(this.backdrop); this.backdrop.traverse((o) => { o.geometry?.dispose?.(); [].concat(o.material ?? []).forEach((m) => m.dispose?.()); }); this.backdrop = null; }
    this.scene.background = null; this.scene.fog = null;
  }
  async #buildBackdrop() {
    const b = this.bg; if (!b || !this.model || (b.kind !== 'scene' && b.kind !== 'glb')) return;
    this.#dropBackdrop(); const mine = (this.bgToken = (this.bgToken ?? 0) + 1);
    const box = new THREE.Box3().setFromObject(this.model); const H = Math.max(box.getSize(new THREE.Vector3()).y, 0.1); const c = box.getCenter(new THREE.Vector3()); const floor = box.min.y;
    const g = new THREE.Group(); const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, ...o });
    const add = (geo, m, x, y, z) => { const mesh = new THREE.Mesh(geo, m); mesh.position.set(c.x + x, floor + y, c.z + z); g.add(mesh); return mesh; };
    if (b.kind === 'glb') {
      try {
        const gltf = await new GLTFLoader().loadAsync(b.url); if (mine !== this.bgToken) return;
        const sc = gltf.scene; const sb = new THREE.Box3().setFromObject(sc); const size = sb.getSize(new THREE.Vector3()); const k = (H * 6) / Math.max(size.x, size.y, size.z, 0.001); sc.scale.setScalar(k);
        const nb = new THREE.Box3().setFromObject(sc); const nc = nb.getCenter(new THREE.Vector3()); sc.position.set(c.x - nc.x, floor - nb.min.y, c.z - nc.z); g.add(sc);
      } catch (e) { this.onError?.(`Could not load the scene: ${e.message}`); return; }
    } else if (b.id === 'room') {
      const room = add(new THREE.BoxGeometry(H * 6, H * 3, H * 6), mat(0x8fa3b8, { side: THREE.BackSide }), 0, H * 1.5, 0);
      add(new THREE.PlaneGeometry(H * 6, H * 6).rotateX(-Math.PI / 2), mat(0x7a5a3a), 0, 0.001, 0);
      add(new THREE.CircleGeometry(H * 0.9, 48).rotateX(-Math.PI / 2), mat(0xa23b4a), 0, 0.004, 0);
      add(new THREE.PlaneGeometry(H * 1.6, H * 1.1), new THREE.MeshBasicMaterial({ color: 0xdff1ff }), -H * 1.4, H * 1.5, -H * 2.98);
      const lamp = new THREE.PointLight(0xffe2b0, H * 4, H * 8); lamp.position.set(c.x + H, floor + H * 2.4, c.z + H); g.add(lamp); void room;
    } else if (b.id === 'stage') {
      add(new THREE.BoxGeometry(H * 8, H * 3.5, H * 8), mat(0x111118, { side: THREE.BackSide }), 0, H * 1.7, 0);
      add(new THREE.CylinderGeometry(H * 1.3, H * 1.35, H * 0.06, 48), mat(0x2c2c3a, { roughness: 0.4 }), 0, -H * 0.03, 0);
      add(new THREE.PlaneGeometry(H * 5, H * 2.8), mat(0x7a1020), 0, H * 1.4, -H * 2.5);
      [[0xff4060, -1.5], [0x40a0ff, 0], [0xffd040, 1.5]].forEach(([col, dx]) => { const s = new THREE.SpotLight(col, H * 30, H * 9, 0.35, 0.5); s.position.set(c.x + dx * H, floor + H * 3.2, c.z + H * 1.5); s.target.position.set(c.x, floor + H * 0.6, c.z); g.add(s, s.target); });
    } else if (b.id === 'park') {
      this.scene.background = new THREE.Color(0x9fd3ff); this.scene.fog = new THREE.Fog(0x9fd3ff, H * 6, H * 22);
      add(new THREE.CircleGeometry(H * 30, 48).rotateX(-Math.PI / 2), mat(0x4f8f3a), 0, 0.001, 0);
      add(new THREE.PlaneGeometry(H * 1.2, H * 30).rotateX(-Math.PI / 2), mat(0xc9b68a), 0, 0.004, 0);
      for (let i = 0; i < 14; i++) { const a = i * 2.4, r = H * (3 + (i % 5) * 1.4); const x = Math.cos(a) * r, z = -Math.abs(Math.sin(a)) * r - H; add(new THREE.CylinderGeometry(H * 0.06, H * 0.09, H * 0.7, 8), mat(0x6b4a2a), x, H * 0.35, z); add(new THREE.ConeGeometry(H * 0.45, H * 1.3, 10), mat(0x2f7a3a), x, H * 1.3, z); }
    }
    if (mine !== this.bgToken) return; this.backdrop = g; this.scene.add(g);
    this.camera.far = Math.max(this.camera.far, H * 60); this.camera.updateProjectionMatrix();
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
    for (const n of f.upperLids) set(n, [f.upperClosed * blink, 0, 0]);
    for (const n of f.lowerLids) set(n, [(blink <= 0.5 ? f.lowerHalf * blink * 2 : f.lowerHalf + (f.lowerClosed - f.lowerHalf) * (blink - 0.5) * 2), 0, 0]);
    // Stylised talking motion during speech (not phoneme lip-sync), same as SpeechJawState.kt.
    let jaw = 0;
    if (this.speaking) { const s = this.t - this.speechStart; jaw = (0.5 - 0.5 * Math.cos(s * 2 * Math.PI * 4.2)) * (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(s * 2 * Math.PI * 1.3))); }
    const jawDeg = f.jawClosed + (f.jawOpen - f.jawClosed) * jaw;
    const r = restOf(this.rig, f.jaw);
    set(f.jaw, r.map((v, i) => (i === f.jawAxis ? jawDeg : v)));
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
