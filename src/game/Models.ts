// Procedural low-poly models built from primitives: no external assets.
import * as THREE from 'three';

const Y = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3();

/** A cylinder whose ends can be placed at two arbitrary points. */
class Limb extends THREE.Mesh {
  constructor(radius: number, mat: THREE.Material, r2 = radius) {
    super(new THREE.CylinderGeometry(r2, radius, 1, 7).translate(0, 0.5, 0), mat);
  }
  span(a: THREE.Vector3, b: THREE.Vector3) {
    this.position.copy(a);
    const d = _v.subVectors(b, a);
    const len = d.length();
    this.scale.set(1, len, 1);
    this.quaternion.setFromUnitVectors(Y, d.multiplyScalar(1 / (len || 1)));
  }
}

/**
 * First-person bike + rider: what you see when you look down. Local +Z = forward, origin on the
 * ground under the bottom bracket. The camera is a child placed at eye height.
 */
export class Cockpit {
  readonly root = new THREE.Group();
  readonly tilt = new THREE.Group(); // terrain pitch + lean roll
  readonly bars = new THREE.Group(); // steering
  readonly headlamp: THREE.SpotLight;
  readonly eye = new THREE.Object3D();
  private wheel: THREE.Mesh;
  private hands: { arm: Limb; fore: Limb; glove: THREE.Mesh; side: number }[] = [];
  steer = 0;
  push = 0; // -1..1, rocks the body side to side on each stroke

  constructor() {
    const frame = new THREE.MeshLambertMaterial({ color: 0x9a2418 });
    const black = new THREE.MeshLambertMaterial({ color: 0x141414 });
    const metal = new THREE.MeshLambertMaterial({ color: 0x8c8c88 });
    const sleeve = new THREE.MeshLambertMaterial({ color: 0x3a4a36 });
    const glove = new THREE.MeshLambertMaterial({ color: 0x1d1d1f });
    const skin = new THREE.MeshLambertMaterial({ color: 0xa77d62 });
    this.root.add(this.tilt);
    this.tilt.add(this.bars, this.eye);
    this.eye.position.set(0, 1.5, -0.08);

    // headtube / top tube from below the view
    const top = new Limb(0.035, frame);
    top.span(new THREE.Vector3(0, 0.92, -0.3), new THREE.Vector3(0, 1.0, 0.5));
    this.tilt.add(top);
    const down = new Limb(0.045, frame);
    down.span(new THREE.Vector3(0, 0.4, 0), new THREE.Vector3(0, 0.95, 0.55));
    this.tilt.add(down);

    // steering assembly pivots around the head tube
    this.bars.position.set(0, 0, 0.56);
    const add = (m: THREE.Object3D) => (this.bars.add(m), m);
    const stem = new Limb(0.03, black);
    stem.span(new THREE.Vector3(0, 0.98, 0), new THREE.Vector3(0, 1.1, 0.06));
    add(stem);
    const bar = new Limb(0.018, black);
    bar.span(new THREE.Vector3(-0.38, 1.11, 0.06), new THREE.Vector3(0.38, 1.11, 0.06));
    add(bar);
    for (const side of [-1, 1]) {
      const grip = new Limb(0.026, black);
      grip.span(new THREE.Vector3(side * 0.24, 1.11, 0.06), new THREE.Vector3(side * 0.38, 1.11, 0.06));
      add(grip);
      const lever = new Limb(0.008, metal);
      lever.span(new THREE.Vector3(side * 0.2, 1.12, 0.08), new THREE.Vector3(side * 0.3, 1.1, 0.16));
      add(lever);
      const leg = new Limb(0.025, metal);
      leg.span(new THREE.Vector3(side * 0.06, 0.98, 0.02), new THREE.Vector3(side * 0.06, 0.36, 0.18));
      add(leg);
    }
    const crown = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.04, 0.06), black);
    crown.position.set(0, 0.97, 0.02);
    add(crown);
    this.wheel = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.065, 6, 20), black);
    this.wheel.rotation.y = Math.PI / 2;
    this.wheel.position.set(0, 0.36, 0.18);
    const knobs = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.02, 3, 30), black);
    this.wheel.add(knobs);
    add(this.wheel);
    // lamp body on the bars
    const lampBody = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.08, 8).rotateX(Math.PI / 2), black);
    lampBody.position.set(0.1, 1.15, 0.1);
    add(lampBody);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.032, 10), new THREE.MeshBasicMaterial({ color: 0xfff4d8 }));
    lens.position.set(0.1, 1.15, 0.141);
    add(lens);

    // arms reach from behind the camera to the grips
    for (const side of [-1, 1]) {
      const arm = new Limb(0.055, sleeve, 0.065);
      const fore = new Limb(0.045, sleeve, 0.05);
      const g = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.075, 0.12), glove);
      const wrist = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.04, 6), skin);
      wrist.rotation.x = Math.PI / 2;
      wrist.position.z = -0.08;
      g.add(wrist);
      this.tilt.add(arm, fore, g);
      this.hands.push({ arm, fore, glove: g, side });
    }

    this.headlamp = new THREE.SpotLight(0xffefcf, 90, 60, 0.42, 0.5, 1.3);
    this.headlamp.position.set(0.1, 1.2, 0.7);
    this.headlamp.target.position.set(0, 0, 14);
    this.tilt.add(this.headlamp, this.headlamp.target);
  }

  private sh = new THREE.Vector3();
  private el = new THREE.Vector3();
  private grip = new THREE.Vector3();

  animate(speed: number, dt: number) {
    this.wheel.rotation.x -= (speed / 0.36) * dt;
    this.bars.rotation.y = this.steer * 0.35;
    this.tilt.updateMatrixWorld();
    const bob = Math.abs(this.push) * 0.03;
    this.eye.position.y = 1.5 - bob;
    this.eye.position.x = this.push * 0.035;
    for (const h of this.hands) {
      // grip point in tilt space (follows the bars' yaw)
      this.grip.set(h.side * 0.31, 1.11, 0.06).applyAxisAngle(Y, this.bars.rotation.y).add(this.bars.position);
      h.glove.position.copy(this.grip);
      h.glove.rotation.set(0, this.bars.rotation.y, 0);
      this.sh.set(h.side * 0.24 + this.push * 0.04, 1.3 - bob, -0.2);
      this.el.set(h.side * 0.34, 1.12 - bob * 0.5, 0.15);
      h.arm.span(this.sh, this.el);
      h.fore.span(this.el, this.grip);
    }
  }
}

/**
 * The creature: a huge, bloated mass of dark wet flesh that heaves itself after you.
 * A ring of pale teeth around a gaping hole, clusters of blind milky eyes, reaching pseudopods.
 * Vertices are displaced every frame so it never holds a shape.
 */
export class BlobModel {
  readonly root = new THREE.Group(); // local +Z = forward, origin at ground
  private body: THREE.Mesh;
  private base: Float32Array;
  private maw = new THREE.Group();
  private pods: THREE.Mesh[] = [];
  private t = Math.random() * 10;
  reach = 0; // 0..1 lunge/grab
  size = 3.4;

  constructor() {
    const flesh = new THREE.MeshPhongMaterial({ color: 0x3a1f22, emissive: 0x2a080c, shininess: 70, specular: 0x8a6a6a, flatShading: true });
    const geo = new THREE.IcosahedronGeometry(1, 4);
    this.base = (geo.attributes.position.array as Float32Array).slice();
    this.body = new THREE.Mesh(geo, flesh);
    this.root.add(this.body);

    const bone = new THREE.MeshLambertMaterial({ color: 0xd8cfb8 });
    const hole = new THREE.Mesh(new THREE.CircleGeometry(0.42, 14), new THREE.MeshBasicMaterial({ color: 0x050000 }));
    this.maw.add(hole);
    for (let ring = 0; ring < 2; ring++)
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * Math.PI * 2 + ring * 0.2;
        const r = 0.45 + ring * 0.12;
        const tooth = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.22 - ring * 0.05, 4), bone);
        tooth.position.set(Math.cos(a) * r, Math.sin(a) * r, 0.03);
        tooth.rotation.z = a + Math.PI / 2;
        tooth.rotation.x = 0.5;
        this.maw.add(tooth);
      }
    this.maw.position.set(0, -0.05, 0.98);
    this.root.add(this.maw);

    const eyeMat = new THREE.MeshPhongMaterial({ color: 0xcfc8a0, emissive: 0x8a8040, shininess: 120 });
    for (let i = 0; i < 17; i++) {
      const a = (i * 2.399) % (Math.PI * 2);
      const r = 0.55 + (i % 5) * 0.08;
      const dir = new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r * 0.8 + 0.25, 0).setZ(1).normalize();
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.04 + (i % 3) * 0.025, 6, 5), eyeMat);
      eye.position.copy(dir.multiplyScalar(1.02));
      this.root.add(eye);
    }
    const podMat = flesh;
    for (let i = 0; i < 5; i++) {
      const pod = new THREE.Mesh(new THREE.SphereGeometry(0.3, 7, 6).translate(0, 0, 0.5).scale(1, 1, 2.4), podMat);
      const a = -0.9 + i * 0.45;
      pod.position.set(Math.sin(a) * 0.8, -0.55, Math.cos(a) * 0.6);
      pod.rotation.y = a * 0.6;
      this.root.add(pod);
      this.pods.push(pod);
    }
  }

  animate(speed: number, dt: number) {
    this.t += dt * (1 + speed * 0.06);
    const t = this.t;
    const p = this.body.geometry.attributes.position as THREE.BufferAttribute;
    const a = p.array as Float32Array;
    const b = this.base;
    for (let i = 0; i < a.length; i += 3) {
      const x = b[i], y = b[i + 1], z = b[i + 2];
      const d = 1 + 0.16 * Math.sin(3.1 * x + t * 2.3) * Math.sin(2.7 * y + t * 1.9) + 0.1 * Math.sin(5.3 * z - t * 3.1) + 0.06 * Math.sin(9 * x + 7 * y + t * 4);
      a[i] = x * d;
      a[i + 1] = y * d;
      a[i + 2] = z * d;
    }
    p.needsUpdate = true;
    this.body.geometry.computeVertexNormals();
    // heave: squash and stretch as it hauls itself forward
    const heave = Math.sin(t * 2.2);
    const s = this.size;
    this.root.scale.set(s * (1.05 - heave * 0.06), s * (0.82 + heave * 0.1), s * (1.1 + heave * 0.05 + this.reach * 0.25));
    const open = 0.8 + 0.35 * Math.sin(t * 1.3) + this.reach * 0.9;
    this.maw.scale.set(open, open * 0.9, 1);
    this.pods.forEach((pod, i) => {
      pod.rotation.x = -0.3 + Math.sin(t * 2 + i) * 0.35 - this.reach * 0.8;
      pod.scale.z = 1 + Math.sin(t * 2.6 + i * 1.3) * 0.25 + this.reach * 0.6;
    });
  }
}
