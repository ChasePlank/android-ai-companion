import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RigAnimator } from '../core/rig.js';
import { RIGS } from '../core/rigs.js';

const AXES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
const _q = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()];

/** target = base * Rx * Ry * Rz, the same composition order the Android animator uses. */
function compose(target, base, [x, y, z]) {
  target.copy(base);
  [x, y, z].forEach((deg, i) => {
    if (deg !== 0) target.multiply(_q[i].setFromAxisAngle(AXES[i], THREE.MathUtils.degToRad(deg)));
  });
}

export class Avatar {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.01, 200);
    this.camera.position.set(0, 0, 4);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x223344, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(2, 3, 4);
    this.scene.add(key);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.group = new THREE.Group();
    this.scene.add(this.group);

    this.joints = {};
    this.animator = null;
    this.rig = null;
    this.speaking = false;
    this.jaw = 0;
    this.generation = 0;
    this.clock = new THREE.Clock();
    this.time = 0;

    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.resize();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas.parentElement;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  #dispose() {
    this.group.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry?.dispose();
      for (const m of [].concat(o.material || [])) {
        for (const v of Object.values(m)) if (v && v.isTexture) v.dispose();
        m.dispose();
      }
    });
    this.group.clear();
    this.joints = {};
    this.animator = null;
    this.rig = null;
  }

  /**
   * Loads a GLB. Returns { rigId, found, expected } where found/expected count the animated
   * joints that exist in the model (0/0 when the character has no mapped rig).
   */
  async load(url, rigId, orientationDeg = 0) {
    const ticket = ++this.generation;
    const gltf = await new GLTFLoader().loadAsync(url);
    if (ticket !== this.generation) return null;
    this.#dispose();

    const root = gltf.scene;
    root.traverse((o) => { if (o.isMesh) o.frustumCulled = false; }); // skinned bounds are unreliable after posing

    const rig = rigId ? RIGS[rigId] : null;
    let found = 0; let expected = 0;
    if (rig) {
      this.rig = rig;
      for (const [name, offset] of Object.entries(rig.rest)) {
        const obj = root.getObjectByName(name);
        if (obj) compose(obj.quaternion, obj.quaternion.clone(), offset);
      }
      for (const name of Object.values(rig.nodes)) {
        expected++;
        const obj = root.getObjectByName(name);
        if (obj) { found++; this.joints[name] = { obj, base: obj.quaternion.clone() }; }
      }
      this.animator = new RigAnimator(rig);
    }

    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    root.position.sub(center);
    this.group.add(root);
    this.setOrientation(orientationDeg);

    const fit = (Math.max(size.x, size.y, size.z) / 2) / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * 1.25;
    this.camera.near = fit / 100; this.camera.far = fit * 100; this.camera.updateProjectionMatrix();
    this.camera.position.set(0, size.y * 0.05, fit);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
    return { rigId: rig ? rig.id : null, found, expected };
  }

  setOrientation(deg) { this.group.rotation.y = THREE.MathUtils.degToRad(deg || 0); }
  setSpeaking(on) { this.speaking = on; }
  perform(name) { return this.animator ? this.animator.perform(name) : false; }

  frame() {
    const dt = Math.min(this.clock.getDelta(), 0.1);
    this.time += dt;
    if (this.animator) {
      const target = this.speaking ? 0.2 + 0.65 * Math.abs(Math.sin(this.time * 13)) : 0;
      this.jaw += (target - this.jaw) * (1 - Math.exp(-dt * 25));
      const poses = this.animator.update(dt, this.jaw);
      for (const [name, offset] of Object.entries(poses)) {
        const j = this.joints[name];
        if (j) compose(j.obj.quaternion, j.base, offset);
      }
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
