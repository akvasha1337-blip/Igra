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
    const sleeve = new THREE.MeshLambertMaterial({ color: 0x5d6b47 });
    const glove = new THREE.MeshLambertMaterial({ color: 0x2b2b2e });
    const skin = new THREE.MeshLambertMaterial({ color: 0xa77d62 });
    this.root.add(this.tilt);
    this.tilt.add(this.bars, this.eye);
    this.eye.position.set(0, 1.42, -0.02);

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
      const arm = new Limb(0.07, sleeve, 0.085);
      const fore = new Limb(0.055, sleeve, 0.065);
      const g = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.085, 0.14), glove);
      for (let f = 0; f < 4; f++) {
        const knuckle = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.03, 0.05), glove);
        knuckle.position.set(-0.035 + f * 0.023, 0.045, 0.04);
        g.add(knuckle);
      }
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
    // spill from the lamp so you can see your own hands and bars
    const fill = new THREE.PointLight(0xffe2c0, 2.2, 2.2, 1.5);
    fill.position.set(0, 1.45, 0.25);
    this.tilt.add(fill);
  }

  private sh = new THREE.Vector3();
  private el = new THREE.Vector3();
  private grip = new THREE.Vector3();

  animate(speed: number, dt: number) {
    this.wheel.rotation.x -= (speed / 0.36) * dt;
    this.bars.rotation.y = this.steer * 0.35;
    this.tilt.updateMatrixWorld();
    const bob = Math.abs(this.push) * 0.03;
    this.eye.position.y = 1.42 - bob;
    this.eye.position.x = this.push * 0.035;
    for (const h of this.hands) {
      // grip point in tilt space (follows the bars' yaw)
      this.grip.set(h.side * 0.31, 1.11, 0.06).applyAxisAngle(Y, this.bars.rotation.y).add(this.bars.position);
      h.glove.position.copy(this.grip);
      h.glove.rotation.set(0, this.bars.rotation.y, 0);
      this.sh.set(h.side * 0.22 + this.push * 0.04, 1.28 - bob, -0.06);
      this.el.set(h.side * 0.36, 1.2 - bob * 0.5, 0.2);
      h.arm.span(this.sh, this.el);
      h.fore.span(this.el, this.grip);
    }
  }
}

/**
 * The creature: a towering, starved human shape (~3.4 m) with grey-white skin stretched over
 * bone, arms that reach past its knees, long clawed fingers, no eyes (only hollow sockets) and a
 * jaw that hangs unhinged down to its chest, packed with teeth. It sprints with jerky, wrong
 * movements and its head snaps between positions.
 */
export class CreatureModel {
  readonly root = new THREE.Group(); // local +Z = forward, origin at the feet
  private hips = new THREE.Group();
  private chest = new THREE.Group();
  private neck = new THREE.Group();
  private head = new THREE.Group();
  private jaw = new THREE.Group();
  private legs: { thigh: THREE.Group; shin: THREE.Group }[] = [];
  private arms: { upper: THREE.Group; fore: THREE.Group; hand: THREE.Group }[] = [];
  private t = Math.random() * 10;
  private twitchT = 0;
  private headTarget = new THREE.Euler();
  reach = 0; // 0..1 arms thrown forward to grab
  jawOverride: number | null = null; // 0..1 forced jaw opening (kill animations)
  still = false; // standing and staring (glimpses between the trees)

  constructor() {
    const skin = new THREE.MeshLambertMaterial({ color: 0xa8a196, emissive: 0x1a1714, flatShading: true });
    const dark = new THREE.MeshLambertMaterial({ color: 0x3a2a26, flatShading: true });
    const black = new THREE.MeshBasicMaterial({ color: 0x000000 });
    const gum = new THREE.MeshLambertMaterial({ color: 0x4a0d10, emissive: 0x200003 });
    const bone = new THREE.MeshLambertMaterial({ color: 0xe2dcc6, emissive: 0x24221a });
    const seg = (len: number, r1: number, r2: number, mat: THREE.Material = skin) =>
      new THREE.Mesh(new THREE.CylinderGeometry(r2, r1, len, 6).translate(0, -len / 2, 0), mat);
    const joint = (r: number) => new THREE.Mesh(new THREE.IcosahedronGeometry(r, 0), skin);

    this.root.add(this.hips);
    this.hips.position.y = 1.85;
    const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.24), skin);
    this.hips.add(pelvis);
    for (const side of [-1, 1]) {
      const thigh = new THREE.Group();
      thigh.position.set(side * 0.17, -0.05, 0);
      thigh.add(seg(0.95, 0.11, 0.07));
      const shin = new THREE.Group();
      shin.position.y = -0.95;
      shin.add(joint(0.08), seg(0.9, 0.065, 0.04));
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.34).translate(0, -0.9, 0.12), skin);
      shin.add(foot);
      thigh.add(shin);
      this.hips.add(thigh);
      this.legs.push({ thigh, shin });
    }
    // spine and ribs, hunched forward
    this.chest.position.y = 0.08;
    this.hips.add(this.chest);
    const spine = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.13, 0.95, 6).translate(0, 0.47, 0), skin);
    this.chest.add(spine);
    const cage = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.18, 0.55, 7).translate(0, 0.72, 0.04), skin);
    cage.scale.z = 0.8;
    this.chest.add(cage);
    for (let i = 0; i < 6; i++) {
      const rib = new THREE.Mesh(new THREE.TorusGeometry(0.24 - i * 0.012, 0.012, 3, 10, Math.PI), dark);
      rib.rotation.set(Math.PI / 2, 0, Math.PI);
      rib.position.set(0, 0.5 + i * 0.07, 0.04);
      rib.scale.y = 0.75;
      this.chest.add(rib);
    }
    // vertebrae ridge down the back
    for (let i = 0; i < 7; i++) {
      const v = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.1, 4), skin);
      v.rotation.x = -1.3;
      v.position.set(0, 0.15 + i * 0.13, -0.15);
      this.chest.add(v);
    }
    for (const side of [-1, 1]) {
      const upper = new THREE.Group();
      upper.position.set(side * 0.3, 0.92, 0);
      upper.add(joint(0.08), seg(1.05, 0.07, 0.05));
      const fore = new THREE.Group();
      fore.position.y = -1.05;
      fore.add(joint(0.06), seg(1.1, 0.05, 0.035));
      const hand = new THREE.Group();
      hand.position.y = -1.1;
      const palm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.16, 0.05).translate(0, -0.08, 0), skin);
      hand.add(palm);
      for (let f = 0; f < 4; f++) {
        const finger = new THREE.Group();
        finger.position.set(-0.045 + f * 0.03, -0.15, 0);
        finger.rotation.set(0.25, 0, (f - 1.5) * 0.12);
        finger.add(seg(0.38, 0.014, 0.01));
        const claw = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.1, 3).rotateX(Math.PI).translate(0, -0.43, 0), bone);
        finger.add(claw);
        hand.add(finger);
      }
      fore.add(hand);
      upper.add(fore);
      this.chest.add(upper);
      this.arms.push({ upper, fore, hand });
    }
    // long neck and the head
    this.neck.position.set(0, 1.0, 0.05);
    this.chest.add(this.neck);
    this.neck.add(new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.42, 5).translate(0, 0.21, 0), skin));
    this.head.position.y = 0.4;
    this.neck.add(this.head);
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.17, 8, 7), skin);
    skull.scale.set(0.85, 1.35, 1.0);
    skull.position.set(0, 0.12, 0);
    this.head.add(skull);
    for (const side of [-1, 1]) {
      const socket = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 5), black);
      socket.scale.set(1, 1.3, 0.6);
      socket.position.set(side * 0.065, 0.16, 0.14);
      this.head.add(socket);
    }
    // upper teeth in the skull, lower teeth on the unhinged jaw
    const teeth = (parent: THREE.Object3D, y: number, down: boolean) => {
      for (let i = 0; i < 11; i++) {
        const a = (i / 10 - 0.5) * 2.2;
        const tooth = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.07 + (i % 3) * 0.02, 3), bone);
        tooth.position.set(Math.sin(a) * 0.12, y, Math.cos(a) * 0.12);
        if (down) tooth.rotation.x = Math.PI;
        parent.add(tooth);
      }
    };
    teeth(this.head, -0.02, true);
    const mouth = new THREE.Mesh(new THREE.SphereGeometry(0.12, 7, 5, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), gum);
    mouth.position.y = 0.0;
    this.head.add(mouth);
    this.jaw.position.set(0, -0.02, -0.04);
    this.head.add(this.jaw);
    const jawBone = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.06, 0.24).translate(0, -0.03, 0.12), skin);
    this.jaw.add(jawBone);
    const tongue = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.03, 0.2).translate(0, 0.01, 0.12), gum);
    this.jaw.add(tongue);
    teeth(this.jaw, 0.03, false);
  }

  private twitch(dt: number) {
    this.twitchT -= dt;
    if (this.twitchT <= 0) {
      // snap the head to a new wrong angle
      this.twitchT = 0.15 + Math.random() * 0.7;
      this.headTarget.set((Math.random() - 0.3) * 0.7, (Math.random() - 0.5) * 0.9, (Math.random() - 0.5) * 1.4);
    }
    const k = Math.min(1, dt * 30); // snappy, not smooth
    this.head.rotation.x += (this.headTarget.x - this.head.rotation.x) * k;
    this.head.rotation.y += (this.headTarget.y - this.head.rotation.y) * k;
    this.head.rotation.z += (this.headTarget.z - this.head.rotation.z) * k;
  }

  animate(speed: number, dt: number) {
    this.t += dt * (this.still ? 0.3 : 2.2 + speed * 0.16);
    const p = this.t;
    this.twitch(dt);
    const r = this.reach;
    if (this.still) {
      for (const l of this.legs) { l.thigh.rotation.x = 0; l.shin.rotation.x = 0; }
      this.chest.rotation.x = 0.25;
      this.arms.forEach((a, i) => {
        a.upper.rotation.set(0.05, 0, (i ? -1 : 1) * 0.08);
        a.fore.rotation.x = -0.1;
      });
      this.hips.position.y = 1.85;
      this.neck.rotation.x = 0.4;
    } else {
      const swing = 0.9;
      this.legs[0].thigh.rotation.x = Math.sin(p) * swing;
      this.legs[1].thigh.rotation.x = -Math.sin(p) * swing;
      this.legs[0].shin.rotation.x = -Math.max(0, -Math.cos(p)) * 1.4 - 0.15;
      this.legs[1].shin.rotation.x = -Math.max(0, Math.cos(p)) * 1.4 - 0.15;
      this.hips.position.y = 1.8 + Math.abs(Math.cos(p)) * 0.12;
      this.chest.rotation.x = 0.55 - r * 0.25;
      this.chest.rotation.y = Math.sin(p) * 0.25;
      this.neck.rotation.x = -0.35 - r * 0.2;
      // arms flail forward, out of sync with the legs: it moves wrong
      this.arms.forEach((a, i) => {
        const s = i ? 1 : -1;
        const flail = Math.sin(p * 1.3 + i * 2.1) * 0.9 * (1 - r);
        a.upper.rotation.set(-0.6 + flail - r * 1.5, 0, s * (0.25 + r * 0.15));
        a.fore.rotation.x = -0.6 - Math.max(0, Math.sin(p * 1.3 + i)) * 0.6 + r * 0.5;
        a.hand.rotation.x = -0.3 + r * 0.4;
      });
    }
    const jawOpen = this.jawOverride ?? 0.45 + 0.25 * Math.sin(p * 0.7) + r * 0.3;
    this.jaw.rotation.x = 0.15 + jawOpen * 1.15;
  }

  headWorld(out: THREE.Vector3) {
    return this.head.getWorldPosition(out);
  }
  handWorld(out: THREE.Vector3) {
    return this.arms[1].hand.getWorldPosition(out);
  }
}
