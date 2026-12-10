// Chunked scenery around the track: terrain strips, instanced trees/rocks and horror props.
// Chunks are generated ahead and disposed behind.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash2, mulberry32, noise2 } from '../core/rng';
import { STEP, TRAIL_HALF_WIDTH, Track } from './Track';

export const CHUNK = 100;
const OFFSETS = [-55, -36, -24, -15, -9, -5.5, -3.2, -2.2, -1.5, -0.7, 0, 0.7, 1.5, 2.2, 3.2, 5.5, 9, 15, 24, 36, 55];

function colorGeo(geo: THREE.BufferGeometry, c: THREE.Color): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const shade = 0.85 + ((i * 7919) % 13) / 13 * 0.3;
    arr[i * 3] = c.r * shade;
    arr[i * 3 + 1] = c.g * shade;
    arr[i * 3 + 2] = c.b * shade;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.deleteAttribute('uv');
  return g;
}

function pineGeometry(): THREE.BufferGeometry {
  const trunk = new THREE.CylinderGeometry(0.12, 0.22, 4, 5).translate(0, 2, 0);
  const parts = [colorGeo(trunk, new THREE.Color(0x4a3526))];
  const leaf = new THREE.Color(0x24402c);
  const tiers: [number, number, number][] = [[2.4, 4.2, 3.2], [1.9, 3.6, 5.4], [1.3, 3.0, 7.4], [0.7, 2.4, 9.2]];
  for (const [r, h, y] of tiers) parts.push(colorGeo(new THREE.ConeGeometry(r, h, 6).translate(0, y, 0), leaf));
  return mergeGeometries(parts)!;
}

function deadTreeGeometry(): THREE.BufferGeometry {
  const bark = new THREE.Color(0x5a524a);
  const parts = [colorGeo(new THREE.CylinderGeometry(0.08, 0.25, 9, 5).translate(0, 4.5, 0), bark)];
  const branch = (len: number, y: number, rotZ: number, rotY: number) => {
    const b = new THREE.CylinderGeometry(0.03, 0.07, len, 4).translate(0, len / 2, 0);
    b.rotateZ(rotZ);
    b.rotateY(rotY);
    b.translate(0, y, 0);
    parts.push(colorGeo(b, bark));
  };
  branch(2.5, 5, 1.0, 0.3);
  branch(2.0, 6.2, -0.9, 1.9);
  branch(1.6, 7.4, 0.8, 3.6);
  branch(1.8, 3.8, -1.1, 4.8);
  return mergeGeometries(parts)!;
}

function rockGeometry(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const s = 0.75 + hash2(7, i, 3) * 0.5;
    p.setXYZ(i, p.getX(i) * s, p.getY(i) * s * 0.6, p.getZ(i) * s);
  }
  return colorGeo(g, new THREE.Color(0x4a4a47));
}

/** Small hand-built props for the horror tone: rider remains are hinted by an abandoned bike and torn tents, not gore. */
function propGeometries() {
  const metal = new THREE.Color(0x6a2420);
  const wheel = (z: number) => new THREE.TorusGeometry(0.36, 0.035, 5, 12).translate(0, 0.36, z);
  const bike = mergeGeometries([
    colorGeo(wheel(-0.55), new THREE.Color(0x111111)),
    colorGeo(wheel(0.55), new THREE.Color(0x111111)),
    colorGeo(new THREE.BoxGeometry(0.05, 0.05, 1.0).translate(0, 0.62, 0), metal),
    colorGeo(new THREE.BoxGeometry(0.05, 0.5, 0.05).translate(0, 0.5, -0.15), metal),
  ])!.rotateZ(Math.PI / 2.2);
  const sign = mergeGeometries([
    colorGeo(new THREE.BoxGeometry(0.1, 2.2, 0.1).translate(0, 1.1, 0), new THREE.Color(0x3b2b1e)),
    colorGeo(new THREE.BoxGeometry(1.0, 0.6, 0.05).translate(0, 1.9, 0), new THREE.Color(0x8a7a2a)),
  ])!;
  const tent = colorGeo(new THREE.ConeGeometry(1.6, 1.6, 4, 1, true).translate(0, 0.8, 0).scale(1, 1, 1.4), new THREE.Color(0x4d5a3c));
  return { bike, sign, tent };
}

interface Chunk {
  index: number;
  group: THREE.Group;
  disposables: { dispose(): void }[];
}

export class World {
  readonly root = new THREE.Group();
  private chunks = new Map<number, Chunk>();
  private matTerrain = new THREE.MeshLambertMaterial({ vertexColors: true });
  private matFlat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  private matProp = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, flatShading: true });
  private geoPine = pineGeometry();
  private geoDead = deadTreeGeometry();
  private geoRock = rockGeometry();
  private props = propGeometries();
  private tmpS = Track.newSample();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private sc = new THREE.Vector3();
  private up = new THREE.Vector3(0, 1, 0);

  constructor(public track: Track) {}

  get chunkCount() {
    return this.chunks.size;
  }

  reset(track: Track) {
    for (const c of this.chunks.values()) this.disposeChunk(c);
    this.chunks.clear();
    this.track = track;
  }

  update(s: number) {
    const first = Math.max(0, Math.floor((s - 70) / CHUNK));
    const last = Math.floor((s + 260) / CHUNK);
    for (const [i, c] of this.chunks) if (i < first || i > last) {
      this.disposeChunk(c);
      this.chunks.delete(i);
    }
    // build at most one new chunk per frame to avoid hitches
    for (let i = first; i <= last; i++) if (!this.chunks.has(i)) {
      this.chunks.set(i, this.buildChunk(i));
      break;
    }
  }

  /** Synchronously build everything needed around s (used at run start). */
  prime(s: number) {
    for (let k = 0; k < 6; k++) this.update(s);
  }

  worldPoint(s: number, o: number, out: THREE.Vector3) {
    const t = this.track.sample(s, this.tmpS);
    return out.copy(t.pos).addScaledVector(t.right, o).setY(t.pos.y + this.track.lateralHeight(s, o));
  }

  private disposeChunk(c: Chunk) {
    this.root.remove(c.group);
    for (const d of c.disposables) d.dispose();
  }

  private buildChunk(index: number): Chunk {
    const group = new THREE.Group();
    const disposables: { dispose(): void }[] = [];
    const s0 = index * CHUNK;
    const rows = CHUNK / STEP + 1;
    const cols = OFFSETS.length;
    const seed = this.track.seed;
    this.track.ensure(s0 + CHUNK + STEP);

    // --- terrain strip ---
    const pos = new Float32Array(rows * cols * 3);
    const col = new Float32Array(rows * cols * 3);
    const dirt = new THREE.Color(0x6b4a30);
    const edge = new THREE.Color(0x4a4128);
    const moss = new THREE.Color(0x26361c);
    const far = new THREE.Color(0x141c10);
    const c = new THREE.Color();
    for (let r = 0; r < rows; r++) {
      const s = s0 + r * STEP;
      const t = this.track.sample(s, this.tmpS);
      for (let k = 0; k < cols; k++) {
        const o = OFFSETS[k];
        const ao = Math.abs(o);
        const j = (r * cols + k) * 3;
        pos[j] = t.pos.x + t.right.x * o;
        pos[j + 1] = t.pos.y + this.track.lateralHeight(s, o);
        pos[j + 2] = t.pos.z + t.right.z * o;
        if (ao <= TRAIL_HALF_WIDTH * 0.6) c.copy(dirt);
        else if (ao <= TRAIL_HALF_WIDTH + 0.8) c.copy(dirt).lerp(edge, 0.6);
        else if (ao < 12) c.copy(moss);
        else c.copy(moss).lerp(far, Math.min(1, (ao - 12) / 30));
        const n = 0.8 + noise2(seed + 41, s / 5, o / 3) * 0.4;
        col[j] = c.r * n;
        col[j + 1] = c.g * n;
        col[j + 2] = c.b * n;
      }
    }
    const idx: number[] = [];
    for (let r = 0; r < rows - 1; r++)
      for (let k = 0; k < cols - 1; k++) {
        const a = r * cols + k, b = a + 1, d = a + cols, e = d + 1;
        idx.push(a, b, d, b, e, d);
      }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const terrain = new THREE.Mesh(geo, this.matTerrain);
    group.add(terrain);
    disposables.push(geo);

    // --- scenery placement: dart-throwing Poisson disk with a no-spawn corridor ---
    const rng = mulberry32(seed ^ (index * 2654435761));
    const placed: { s: number; o: number; r: number }[] = [];
    const tryPlace = (minO: number, maxO: number, r: number) => {
      const s = s0 + rng() * CHUNK;
      const side = rng() < 0.5 ? -1 : 1;
      const o = side * (minO + Math.pow(rng(), 1.4) * (maxO - minO));
      for (const p of placed) if ((p.s - s) ** 2 + (p.o - o) ** 2 < (p.r + r) ** 2) return null;
      const p = { s, o, r };
      placed.push(p);
      return p;
    };
    const pines: THREE.Matrix4[] = [];
    const deads: THREE.Matrix4[] = [];
    const rocks: THREE.Matrix4[] = [];
    const deadRatio = Math.min(0.6, 0.1 + index * 0.012); // forest gets sicker with distance
    for (let a = 0; a < 700 && pines.length + deads.length < 210; a++) {
      const p = tryPlace(5.2, 52, 1.6);
      if (!p) continue;
      const m = new THREE.Matrix4();
      this.worldPoint(p.s, p.o, this.v);
      this.v.y -= 0.3;
      const sc = 0.75 + rng() * 0.8;
      this.q.setFromAxisAngle(this.up, rng() * Math.PI * 2);
      const dead = rng() < deadRatio;
      if (dead) {
        const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), (rng() - 0.5) * 0.35);
        this.q.multiply(tilt);
      }
      m.compose(this.v, this.q, this.sc.set(sc, sc * (0.9 + rng() * 0.4), sc));
      (dead ? deads : pines).push(m);
    }
    for (let a = 0; a < 120 && rocks.length < 28; a++) {
      const p = tryPlace(2.6, 30, 0.9);
      if (!p) continue;
      const m = new THREE.Matrix4();
      this.worldPoint(p.s, p.o, this.v);
      const sc = 0.3 + rng() * (Math.abs(p.o) > 6 ? 1.4 : 0.5);
      this.q.setFromEuler(new THREE.Euler(rng() * 0.6, rng() * 6.28, rng() * 0.6));
      m.compose(this.v, this.q, this.sc.set(sc, sc, sc));
      rocks.push(m);
    }
    const inst = (geoIn: THREE.BufferGeometry, mats: THREE.Matrix4[], mat: THREE.Material) => {
      if (!mats.length) return;
      const im = new THREE.InstancedMesh(geoIn, mat, mats.length);
      mats.forEach((m, i) => im.setMatrixAt(i, m));
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      group.add(im);
      disposables.push(im);
    };
    inst(this.geoPine, pines, this.matFlat);
    inst(this.geoDead, deads, this.matFlat);
    inst(this.geoRock, rocks, this.matFlat);

    // --- props ---
    const prop = (geoIn: THREE.BufferGeometry, s: number, o: number, rotY: number) => {
      const mesh = new THREE.Mesh(geoIn, this.matProp);
      const t = this.track.sample(s, this.tmpS);
      this.worldPoint(s, o, mesh.position);
      mesh.rotation.y = Math.atan2(t.fwd.x, t.fwd.z) + rotY;
      group.add(mesh);
    };
    if (index > 0 && rng() < 0.35) prop(this.props.sign, s0 + rng() * CHUNK, (rng() < 0.5 ? -1 : 1) * 2.9, 0.2);
    if (index > 1 && rng() < 0.18) prop(this.props.bike, s0 + rng() * CHUNK, (rng() < 0.5 ? -1 : 1) * (3 + rng() * 2), rng() * 6);
    if (index > 2 && rng() < 0.12) prop(this.props.tent, s0 + rng() * CHUNK, (rng() < 0.5 ? -1 : 1) * (8 + rng() * 6), rng() * 6);

    this.root.add(group);
    return { index, group, disposables };
  }
}
