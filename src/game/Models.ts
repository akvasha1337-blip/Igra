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
  /** When set (crash animation), the eye's pose in tilt-local space; otherwise the riding pose. */
  eyeOverride: { pos: THREE.Vector3; quat: THREE.Quaternion } | null = null;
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
    if (this.eyeOverride) {
      this.eye.position.copy(this.eyeOverride.pos);
      this.eye.quaternion.copy(this.eyeOverride.quat);
    } else {
      this.eye.position.set(this.push * 0.035, 1.42 - bob, -0.02);
      this.eye.quaternion.identity();
    }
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

interface Arm {
  root: THREE.Group;
  upper: THREE.Group;
  fore: THREE.Group;
  hand: THREE.Group;
  phase: number;
  front: boolean; // faces the victim: these reach for you
  len: number;
}

/**
 * The creature: a six-metre heap of black, wet substance that never holds a shape, hauling
 * itself along on a dozen long human arms that sprout from everywhere. Pale half-absorbed faces
 * push out of the front of the mass, mouths stretched open in screams. It drips as it moves.
 */
export class CreatureModel {
  readonly root = new THREE.Group(); // local +Z = forward, origin on the ground
  private mass: THREE.Mesh;
  private base: Float32Array;
  private arms: Arm[] = [];
  private faces: { g: THREE.Group; mouth: THREE.Mesh; phase: number }[] = [];
  private drips: THREE.Points;
  private dripV: Float32Array;
  private t = Math.random() * 10;
  private twitchT = 0;
  private lurch = 0;
  reach = 0; // 0..1 front arms thrown at the camera
  jawOverride: number | null = null; // 0..1 forced mouth opening (kill animations)
  still = false; // standing between the trees, staring

  constructor() {
    const tar = new THREE.MeshPhongMaterial({ color: 0x2c1e1b, emissive: 0x1e0806, specular: 0x9a8a80, shininess: 60, flatShading: true });
    const skin = new THREE.MeshLambertMaterial({ color: 0xb0a896, emissive: 0x3a3630, flatShading: true });
    const black = new THREE.MeshBasicMaterial({ color: 0x000000 });
    const bone = new THREE.MeshLambertMaterial({ color: 0xd8d0b8, emissive: 0x1c1a14 });

    const geo = new THREE.IcosahedronGeometry(1, 4);
    this.base = (geo.attributes.position.array as Float32Array).slice();
    this.mass = new THREE.Mesh(geo, tar);
    this.mass.scale.set(2.6, 3.0, 2.4);
    this.mass.position.y = 2.9;
    this.root.add(this.mass);
    // sickly under-glow so the silhouette and pale faces read in the dark
    const glow = new THREE.PointLight(0xff5a3a, 6, 14, 1.4);
    glow.position.set(0, 2.5, -3.2);
    this.root.add(glow);

    const cyl = (len: number, r1: number, r2: number, mat: THREE.Material) =>
      new THREE.Mesh(new THREE.CylinderGeometry(r2, r1, len, 6).rotateX(Math.PI / 2).translate(0, 0, len / 2), mat);

    // a dozen arms: a ring low down that crawls, and more higher up that grope and reach
    const dirs: [number, number, boolean][] = [];
    for (let i = 0; i < 7; i++) dirs.push([-1.2 + (i / 6) * 2.4, -0.35 + (i % 2) * 0.12, true]); // front/low crawlers
    for (let i = 0; i < 6; i++) dirs.push([(i / 6) * Math.PI * 2 + 0.3, 0.35 + (i % 3) * 0.2, i % 3 === 0]);
    dirs.forEach(([yaw, elev, front], i) => {
      const root = new THREE.Group();
      const dir = new THREE.Vector3(Math.sin(yaw) * Math.cos(elev), Math.sin(elev), Math.cos(yaw) * Math.cos(elev));
      root.position.set(dir.x * 2.3, 2.9 + dir.y * 2.7, dir.z * 2.1);
      root.lookAt(root.position.clone().add(dir)); // local +Z points out of the mass
      const len = 1.5 + ((i * 7) % 5) * 0.18;
      const upper = new THREE.Group();
      upper.add(cyl(len, 0.13, 0.09, i % 4 === 0 ? tar : skin));
      const fore = new THREE.Group();
      fore.position.z = len;
      fore.add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.1, 0), skin), cyl(len * 1.05, 0.085, 0.05, skin));
      const hand = new THREE.Group();
      hand.position.z = len * 1.05;
      hand.add(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.06, 0.22).translate(0, 0, 0.1), skin));
      for (let f = 0; f < 5; f++) {
        const finger = new THREE.Group();
        finger.position.set(-0.08 + f * 0.04, 0, 0.2);
        finger.rotation.set(0.35, (f - 2) * 0.18, 0);
        finger.add(cyl(0.34, 0.02, 0.012, skin));
        const claw = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.1, 3).rotateX(Math.PI / 2).translate(0, 0, 0.38), bone);
        finger.add(claw);
        hand.add(finger);
      }
      fore.add(hand);
      upper.add(fore);
      root.add(upper);
      this.root.add(root);
      this.arms.push({ root, upper, fore, hand, phase: i * 1.7, front, len });
    });

    // half-absorbed screaming faces on the front of the mass
    for (const [x, y, sc] of [[0, 3.6, 1.0], [-0.9, 2.5, 0.8], [0.95, 2.9, 0.75], [0.3, 4.6, 0.6]] as const) {
      const g = new THREE.Group();
      g.position.set(x, y, Math.sqrt(Math.max(0, 1 - (x / 2.6) ** 2 - ((y - 2.9) / 3) ** 2)) * 2.4 + 0.05);
      g.scale.setScalar(sc);
      const face = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 7), skin);
      face.scale.set(0.85, 1.25, 0.6);
      g.add(face);
      for (const side of [-1, 1]) {
        const socket = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 5), black);
        socket.position.set(side * 0.11, 0.12, 0.17);
        g.add(socket);
      }
      const mouth = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), black);
      mouth.position.set(0, -0.15, 0.17);
      mouth.scale.set(0.9, 1.8, 0.5);
      g.add(mouth);
      for (let k = 0; k < 6; k++) {
        const tooth = new THREE.Mesh(new THREE.ConeGeometry(0.015, 0.06, 3), bone);
        tooth.position.set(-0.06 + k * 0.024, -0.02, 0.2);
        tooth.rotation.x = Math.PI;
        g.add(tooth);
      }
      this.root.add(g);
      this.faces.push({ g, mouth, phase: Math.random() * 6 });
    }

    // dripping substance
    const n = 60;
    const pos = new Float32Array(n * 3);
    this.dripV = new Float32Array(n);
    for (let i = 0; i < n; i++) this.respawnDrip(pos, i);
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.drips = new THREE.Points(dg, new THREE.PointsMaterial({ color: 0x1a0606, size: 0.12 }));
    this.drips.frustumCulled = false;
    this.root.add(this.drips);
  }

  private respawnDrip(pos: Float32Array, i: number) {
    const a = Math.random() * Math.PI * 2;
    pos[i * 3] = Math.sin(a) * (1.5 + Math.random());
    pos[i * 3 + 1] = 1 + Math.random() * 4;
    pos[i * 3 + 2] = Math.cos(a) * (1.4 + Math.random());
    this.dripV[i] = 0;
  }

  animate(speed: number, dt: number) {
    const moving = !this.still;
    this.t += dt * (moving ? 1.6 + speed * 0.12 : 0.4);
    const t = this.t;

    // the mass churns and sags
    const p = this.mass.geometry.attributes.position as THREE.BufferAttribute;
    const a = p.array as Float32Array;
    const b = this.base;
    for (let i = 0; i < a.length; i += 3) {
      const x = b[i], y = b[i + 1], z = b[i + 2];
      let d = 1 + 0.14 * Math.sin(3.3 * x + t * 2.1) * Math.sin(2.9 * y - t * 1.7) + 0.09 * Math.sin(5.1 * z + t * 2.7) + 0.05 * Math.sin(11 * x + 9 * y + t * 5);
      if (y < -0.4) d *= 1 + (-0.4 - y) * 0.5; // spreads out where it touches the ground
      a[i] = x * d;
      a[i + 1] = y * d;
      a[i + 2] = z * d;
    }
    p.needsUpdate = true;
    this.mass.geometry.computeVertexNormals();

    // lurch: the body heaves forward each time the crawling arms pull
    const pull = moving ? Math.max(0, Math.sin(t * 2)) : 0;
    this.lurch += (pull - this.lurch) * Math.min(1, dt * 8);
    this.mass.scale.set(2.6 - this.lurch * 0.15, 3.0 - this.lurch * 0.35, 2.4 + this.lurch * 0.4);
    this.mass.position.z = this.lurch * 0.4;

    // arms: crawlers plant and drag, the rest grope; front ones reach for you
    this.twitchT -= dt;
    const twitch = this.twitchT <= 0;
    if (twitch) this.twitchT = 0.1 + Math.random() * 0.3;
    for (const arm of this.arms) {
      const ph = t * 2 + arm.phase;
      let sx: number, sy: number, el: number;
      if (!moving) {
        sx = 0.9 + Math.sin(ph * 0.3) * 0.1;
        sy = Math.sin(ph * 0.2) * 0.1;
        el = 0.4;
      } else if (arm.root.position.y < 2.6) {
        // crawler: swing out and forward, slam down, pull back
        sx = 0.5 + Math.sin(ph) * 0.7;
        sy = Math.cos(ph) * 0.35;
        el = 0.3 + Math.max(0, Math.cos(ph)) * 1.1;
      } else {
        sx = -0.2 + Math.sin(ph * 1.3) * 0.8;
        sy = Math.sin(ph * 0.9 + 1) * 0.7;
        el = 0.6 + Math.sin(ph * 1.7) * 0.6;
      }
      if (arm.front && this.reach > 0) {
        sx = THREE.MathUtils.lerp(sx, -0.25, this.reach);
        el = THREE.MathUtils.lerp(el, 0.1, this.reach);
      }
      arm.upper.rotation.set(sx, sy, 0);
      arm.fore.rotation.x = el;
      if (twitch && Math.random() < 0.3) arm.hand.rotation.set((Math.random() - 0.5) * 1.2, (Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 1.5);
    }

    // faces scream
    for (const f of this.faces) {
      const open = this.jawOverride ?? 0.5 + 0.5 * Math.abs(Math.sin(t * 0.8 + f.phase));
      f.mouth.scale.set(0.7 + open * 0.5, 1.0 + open * 2.4, 0.5);
      if (twitch && Math.random() < 0.4) f.g.rotation.set((Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.9);
    }

    // drips fall and respawn
    const dp = this.drips.geometry.attributes.position as THREE.BufferAttribute;
    const da = dp.array as Float32Array;
    for (let i = 0; i < this.dripV.length; i++) {
      this.dripV[i] += 9.8 * dt * 0.5;
      da[i * 3 + 1] -= this.dripV[i] * dt;
      if (da[i * 3 + 1] < 0) this.respawnDrip(da, i);
    }
    dp.needsUpdate = true;
  }

  /** The main (largest) face: kill animations aim the camera at it. */
  headWorld(out: THREE.Vector3) {
    return this.faces[0].g.getWorldPosition(out);
  }
  handWorld(out: THREE.Vector3) {
    return this.arms[3].hand.getWorldPosition(out);
  }
}
