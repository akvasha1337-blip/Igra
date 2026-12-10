// Procedural low-poly models built from primitives: no external assets.
import * as THREE from 'three';

const Y = new THREE.Vector3(0, 1, 0);

/** A cylinder whose ends can be placed at two arbitrary points every frame. */
class Limb extends THREE.Mesh {
  constructor(radius: number, mat: THREE.Material, r2 = radius) {
    super(new THREE.CylinderGeometry(r2, radius, 1, 6).translate(0, 0.5, 0), mat);
  }
  span(a: THREE.Vector3, b: THREE.Vector3) {
    this.position.copy(a);
    const d = _v.subVectors(b, a);
    const len = d.length();
    this.scale.set(1, len, 1);
    this.quaternion.setFromUnitVectors(Y, d.multiplyScalar(1 / (len || 1)));
  }
}
const _v = new THREE.Vector3();

/** Two-bone IK: knee position for hip->foot with given bone lengths, bending toward `bend`. */
function knee(hip: THREE.Vector3, foot: THREE.Vector3, l1: number, l2: number, bend: THREE.Vector3, out: THREE.Vector3) {
  const d = hip.distanceTo(foot);
  const dd = Math.min(d, l1 + l2 - 1e-3);
  const a = (l1 * l1 - l2 * l2 + dd * dd) / (2 * dd);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const dir = _v.subVectors(foot, hip).normalize();
  const perp = bend.clone().addScaledVector(dir, -bend.dot(dir)).normalize();
  return out.copy(hip).addScaledVector(dir, a).addScaledVector(perp, h);
}

export class RiderModel {
  readonly root = new THREE.Group(); // positioned/oriented by the game; local +Z = forward, +Y = up
  readonly lean = new THREE.Group(); // roll for leaning/wobble
  readonly headlamp: THREE.SpotLight;
  private wheels: THREE.Mesh[] = [];
  private legs: { thigh: Limb; shin: Limb; side: number }[] = [];
  private crankArms: THREE.Mesh[] = [];
  crank = 0;

  constructor() {
    const frameMat = new THREE.MeshLambertMaterial({ color: 0x8a1c14 });
    const dark = new THREE.MeshLambertMaterial({ color: 0x151515 });
    const jacket = new THREE.MeshLambertMaterial({ color: 0x2f4a3a });
    const pants = new THREE.MeshLambertMaterial({ color: 0x23262b });
    const skin = new THREE.MeshLambertMaterial({ color: 0xb08a70 });
    const helmet = new THREE.MeshLambertMaterial({ color: 0xd8d2c0 });
    this.root.add(this.lean);
    const add = (m: THREE.Object3D) => (this.lean.add(m), m);

    for (const z of [-0.56, 0.56]) {
      const w = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.06, 6, 16), dark);
      w.rotation.y = Math.PI / 2;
      w.position.set(0, 0.36, z);
      const spokes = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.62, 0.03), frameMat);
      w.add(spokes);
      this.wheels.push(w);
      add(w);
    }
    const tube = (a: number[], b: number[], r = 0.03) => {
      const l = new Limb(r, frameMat);
      l.span(new THREE.Vector3(...a), new THREE.Vector3(...b));
      add(l);
    };
    tube([0, 0.32, 0], [0, 0.95, -0.22]); // seat tube
    tube([0, 0.32, 0], [0, 0.88, 0.42], 0.04); // down tube
    tube([0, 0.95, -0.22], [0, 0.9, 0.42]); // top tube
    tube([0, 0.36, -0.56], [0, 0.32, 0]); // chainstay
    tube([0, 0.36, -0.56], [0, 0.95, -0.22]); // seatstay
    tube([0, 0.36, 0.56], [0, 1.0, 0.44], 0.035); // fork
    tube([-0.36, 1.05, 0.42], [0.36, 1.05, 0.42], 0.02); // bar
    tube([0, 0.95, -0.22], [0, 1.02, -0.28], 0.02);
    const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.05, 0.26), dark);
    saddle.position.set(0, 1.04, -0.28);
    add(saddle);

    for (const side of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.17, 0.03).translate(0, -0.085, 0), dark);
      arm.position.set(side * 0.09, 0.32, 0);
      add(arm);
      this.crankArms.push(arm);
      const thigh = new Limb(0.07, pants, 0.09);
      const shin = new Limb(0.055, pants, 0.065);
      add(thigh);
      add(shin);
      this.legs.push({ thigh, shin, side });
    }

    // torso / head / arms (static pose, rider leans over the bars)
    const hip = new THREE.Vector3(0, 1.08, -0.24);
    const shoulder = new THREE.Vector3(0, 1.48, 0.12);
    const torso = new Limb(0.16, jacket, 0.19);
    torso.span(hip, shoulder);
    add(torso);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), skin);
    head.position.set(0, 1.66, 0.22);
    add(head);
    const lid = new THREE.Mesh(new THREE.SphereGeometry(0.145, 8, 6, 0, Math.PI * 2, 0, Math.PI / 1.8), helmet);
    lid.position.set(0, 1.68, 0.21);
    lid.rotation.x = 0.3;
    add(lid);
    for (const side of [-1, 1]) {
      const sh = new THREE.Vector3(side * 0.2, 1.44, 0.1);
      const hand = new THREE.Vector3(side * 0.3, 1.06, 0.42);
      const el = knee(sh, hand, 0.3, 0.3, new THREE.Vector3(side * 0.6, -0.2, -1), new THREE.Vector3());
      const up = new Limb(0.05, jacket);
      up.span(sh, el);
      const lo = new Limb(0.04, jacket);
      lo.span(el, hand);
      add(up);
      add(lo);
    }

    this.headlamp = new THREE.SpotLight(0xfff1d6, 60, 55, 0.5, 0.55, 1.2);
    this.headlamp.position.set(0, 1.75, 0.3);
    this.headlamp.target.position.set(0, 0.2, 12);
    add(this.headlamp);
    add(this.headlamp.target);
  }

  private hip = new THREE.Vector3();
  private foot = new THREE.Vector3();
  private kn = new THREE.Vector3();
  private bend = new THREE.Vector3(0, 0.3, 1);

  animate(speed: number, dt: number) {
    for (const w of this.wheels) w.rotation.x -= (speed / 0.36) * dt;
    this.legs.forEach((l, i) => {
      const a = this.crank + (i ? Math.PI : 0);
      this.crankArms[i].rotation.x = a;
      this.hip.set(l.side * 0.11, 1.05, -0.25);
      this.foot.set(l.side * 0.15, 0.32 - Math.cos(a) * 0.17, Math.sin(a) * 0.17);
      knee(this.hip, this.foot, 0.46, 0.46, this.bend, this.kn);
      l.thigh.span(this.hip, this.kn);
      l.shin.span(this.kn, this.foot);
    });
  }
}

/**
 * "The Hollow": an original creature. Towering (~7 m), emaciated, bark-and-bone body with too many
 * joints and an eyeless head split by a vertical seam.
 */
export class CreatureModel {
  readonly root = new THREE.Group(); // local +Z = forward
  private body = new THREE.Group();
  private legs: THREE.Group[] = [];
  private shins: THREE.Group[] = [];
  private arms: THREE.Group[] = [];
  private forearms: THREE.Group[] = [];
  private headPivot = new THREE.Group();
  phase = 0;
  reach = 0; // 0..1 arms thrown forward (lunge / grab)

  constructor() {
    const skin = new THREE.MeshLambertMaterial({ color: 0x8f877a });
    const bark = new THREE.MeshLambertMaterial({ color: 0x2a221b, flatShading: true });
    const black = new THREE.MeshBasicMaterial({ color: 0x000000 });
    this.root.add(this.body);
    this.body.position.y = 3.7;

    const seg = (len: number, r1: number, r2: number, mat: THREE.Material) =>
      new THREE.Mesh(new THREE.CylinderGeometry(r2, r1, len, 5).translate(0, -len / 2, 0), mat);

    for (const side of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(side * 0.45, 0, 0);
      hip.add(seg(2.1, 0.2, 0.12, bark));
      const kneeG = new THREE.Group();
      kneeG.position.y = -2.1;
      kneeG.add(seg(2.0, 0.12, 0.05, skin));
      const toe = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.7, 4).rotateX(Math.PI / 2).translate(0, -2.0, 0.3), bark);
      kneeG.add(toe);
      hip.add(kneeG);
      this.body.add(hip);
      this.legs.push(hip);
      this.shins.push(kneeG);
    }
    // torso: long, hunched, ribbed
    const torso = new THREE.Group();
    torso.rotation.x = 0.55;
    this.body.add(torso);
    const spine = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.42, 2.8, 6).translate(0, 1.4, 0), skin);
    torso.add(spine);
    for (let i = 0; i < 6; i++) {
      const rib = new THREE.Mesh(new THREE.TorusGeometry(0.46 - i * 0.02, 0.035, 4, 8, Math.PI * 1.3), bark);
      rib.position.y = 0.7 + i * 0.32;
      rib.rotation.set(Math.PI / 2, 0, Math.PI * 0.85);
      torso.add(rib);
    }
    for (let i = 0; i < 5; i++) {
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.6 + (i % 2) * 0.4, 4), bark);
      spike.position.set((i % 2 ? 1 : -1) * 0.15, 0.6 + i * 0.45, -0.32);
      spike.rotation.x = -1.0;
      torso.add(spike);
    }
    const shoulders = new THREE.Group();
    shoulders.position.y = 2.75;
    torso.add(shoulders);
    for (const side of [-1, 1]) {
      const sh = new THREE.Group();
      sh.position.x = side * 0.55;
      sh.add(seg(2.3, 0.13, 0.09, skin));
      const el = new THREE.Group();
      el.position.y = -2.3;
      el.add(seg(2.5, 0.09, 0.05, bark));
      for (let f = -1; f <= 1; f++) {
        const finger = new THREE.Mesh(new THREE.ConeGeometry(0.035, 1.0, 3).translate(0, -0.5, 0), skin);
        finger.position.set(f * 0.08, -2.5, 0);
        finger.rotation.z = f * 0.25;
        finger.rotation.x = 0.3;
        el.add(finger);
      }
      sh.add(el);
      shoulders.add(sh);
      this.arms.push(sh);
      this.forearms.push(el);
    }
    this.headPivot.position.set(0, 3.0, 0.2);
    torso.add(this.headPivot);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 0.7, 5).translate(0, 0.35, 0), skin);
    this.headPivot.add(neck);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.42, 7, 6), skin);
    head.scale.set(0.7, 1.55, 0.85);
    head.position.set(0, 0.95, 0.15);
    this.headPivot.add(head);
    const slit = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.95, 0.05), black);
    slit.position.set(0, 0.9, 0.5);
    this.headPivot.add(slit);
    const antler = (side: number) => {
      const a = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.06, 1.3, 4).translate(0, 0.65, 0), bark);
      a.position.set(side * 0.18, 1.5, 0);
      a.rotation.z = -side * 0.6;
      this.headPivot.add(a);
    };
    antler(-1);
    antler(1);
    this.headPivot.rotation.x = -0.5;
  }

  animate(speed: number, dt: number) {
    this.phase += dt * (1.4 + speed * 0.12);
    const p = this.phase;
    const swing = 0.65;
    this.legs[0].rotation.x = Math.sin(p) * swing;
    this.legs[1].rotation.x = -Math.sin(p) * swing;
    this.shins[0].rotation.x = -0.4 - Math.max(0, Math.cos(p)) * 0.9;
    this.shins[1].rotation.x = -0.4 - Math.max(0, -Math.cos(p)) * 0.9;
    const r = this.reach;
    this.arms[0].rotation.x = -0.4 - Math.sin(p) * 0.5 * (1 - r) - r * 1.9;
    this.arms[1].rotation.x = -0.4 + Math.sin(p) * 0.5 * (1 - r) - r * 1.9;
    this.forearms[0].rotation.x = -0.5 + r * 0.4;
    this.forearms[1].rotation.x = -0.5 + r * 0.4;
    this.body.position.y = 3.7 + Math.abs(Math.sin(p)) * 0.25;
    this.body.rotation.z = Math.sin(p * 0.5) * 0.06;
    this.headPivot.rotation.z = Math.sin(p * 0.37) * 0.25; // unnatural head tilt
  }
}
