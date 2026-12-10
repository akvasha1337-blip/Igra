// Square tiles of terrain + nature around the rider, generated ahead and recycled.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash2, mulberry32, noise2 } from '../core/rng';
import { FEATURE_CELL, Terrain, TRAIL_SPACING } from './Terrain';

export const TILE = 64;
const RES = 2; // metres between terrain vertices
const RADIUS = 2; // tiles each side of the rider

export interface Obstacle {
  x: number;
  z: number;
  r: number;
  kind: 'tree' | 'rock' | 'bush' | 'log' | 'mud';
}

function colorGeo(geo: THREE.BufferGeometry, c: THREE.Color, jitter = 0.3): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const shade = 1 - jitter / 2 + (((i * 7919) % 13) / 13) * jitter;
    arr[i * 3] = c.r * shade;
    arr[i * 3 + 1] = c.g * shade;
    arr[i * 3 + 2] = c.b * shade;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.deleteAttribute('uv');
  return g;
}

function pine(): THREE.BufferGeometry {
  const parts = [colorGeo(new THREE.CylinderGeometry(0.12, 0.24, 4, 5).translate(0, 2, 0), new THREE.Color(0x4a3526))];
  const leaf = new THREE.Color(0x27452e);
  for (const [r, h, y] of [[2.6, 4.4, 3.4], [2.0, 3.8, 5.6], [1.4, 3.2, 7.6], [0.8, 2.6, 9.4]] as const)
    parts.push(colorGeo(new THREE.ConeGeometry(r, h, 7).translate(0, y, 0), leaf));
  return mergeGeometries(parts)!;
}

function birch(): THREE.BufferGeometry {
  const parts = [colorGeo(new THREE.CylinderGeometry(0.08, 0.14, 7, 5).translate(0, 3.5, 0), new THREE.Color(0xc9c4b4))];
  const leaf = new THREE.Color(0x4f6b2e);
  for (const [x, y, z, r] of [[0, 6.5, 0, 1.6], [0.7, 5.6, 0.3, 1.1], [-0.6, 5.8, -0.4, 1.2], [0.1, 7.6, 0.2, 1.0]] as const)
    parts.push(colorGeo(new THREE.IcosahedronGeometry(r, 0).translate(x, y, z), leaf));
  return mergeGeometries(parts)!;
}

function deadTree(): THREE.BufferGeometry {
  const bark = new THREE.Color(0x5a524a);
  const parts = [colorGeo(new THREE.CylinderGeometry(0.08, 0.26, 9, 5).translate(0, 4.5, 0), bark)];
  for (const [len, y, rz, ry] of [[2.5, 5, 1.0, 0.3], [2.0, 6.2, -0.9, 1.9], [1.6, 7.4, 0.8, 3.6], [1.8, 3.8, -1.1, 4.8]] as const) {
    const b = new THREE.CylinderGeometry(0.03, 0.07, len, 4).translate(0, len / 2, 0);
    b.rotateZ(rz).rotateY(ry).translate(0, y, 0);
    parts.push(colorGeo(b, bark));
  }
  return mergeGeometries(parts)!;
}

function bush(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const c = [new THREE.Color(0x2f5226), new THREE.Color(0x3c5e2a), new THREE.Color(0x24401f)];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    parts.push(colorGeo(new THREE.IcosahedronGeometry(0.55 + (i % 2) * 0.2, 0).translate(Math.cos(a) * 0.5, 0.45 + (i % 3) * 0.12, Math.sin(a) * 0.5), c[i % 3]));
  }
  parts.push(colorGeo(new THREE.IcosahedronGeometry(0.7, 0).translate(0, 0.8, 0), c[1]));
  return mergeGeometries(parts)!;
}

function fern(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) {
    const leaf = new THREE.PlaneGeometry(0.22, 0.9).translate(0, 0.45, 0).rotateX(-0.9).rotateY((i / 6) * Math.PI * 2);
    parts.push(colorGeo(leaf, new THREE.Color(0x3f6a2c)));
  }
  return mergeGeometries(parts)!;
}

function grassTuft(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 7; i++) {
    const h = 0.35 + (i % 3) * 0.15;
    const blade = new THREE.BufferGeometry();
    blade.setAttribute('position', new THREE.Float32BufferAttribute([-0.03, 0, 0, 0.03, 0, 0, 0.02 * (i % 2 ? 1 : -1), h, 0.05], 3));
    blade.rotateY((i / 7) * Math.PI * 2 + i).translate(Math.sin(i * 2.3) * 0.15, 0, Math.cos(i * 1.7) * 0.15);
    const col = new Float32Array([0.1, 0.18, 0.06, 0.1, 0.18, 0.06, 0.32, 0.45, 0.16]);
    blade.setAttribute('color', new THREE.BufferAttribute(col, 3));
    parts.push(blade);
  }
  const g = mergeGeometries(parts)!;
  g.computeVertexNormals();
  return g;
}

function rock(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const s = 0.75 + hash2(7, i, 3) * 0.5;
    p.setXYZ(i, p.getX(i) * s, p.getY(i) * s * 0.65, p.getZ(i) * s);
  }
  return colorGeo(g, new THREE.Color(0x5a5a55));
}

function log(): THREE.BufferGeometry {
  return mergeGeometries([
    colorGeo(new THREE.CylinderGeometry(0.3, 0.35, 6, 6).rotateZ(Math.PI / 2).translate(0, 0.3, 0), new THREE.Color(0x3e3024)),
    colorGeo(new THREE.CylinderGeometry(0.05, 0.08, 1.2, 4).rotateZ(0.6).translate(1.2, 0.7, 0), new THREE.Color(0x3e3024)),
  ])!;
}

function props() {
  const metal = new THREE.Color(0x6a2420);
  const wheel = (z: number) => new THREE.TorusGeometry(0.36, 0.035, 5, 12).translate(0, 0.36, z);
  return {
    bike: mergeGeometries([
      colorGeo(wheel(-0.55), new THREE.Color(0x111111)),
      colorGeo(wheel(0.55), new THREE.Color(0x111111)),
      colorGeo(new THREE.BoxGeometry(0.05, 0.05, 1.0).translate(0, 0.62, 0), metal),
    ])!.rotateZ(Math.PI / 2.2),
    sign: mergeGeometries([
      colorGeo(new THREE.BoxGeometry(0.1, 2.2, 0.1).translate(0, 1.1, 0), new THREE.Color(0x3b2b1e)),
      colorGeo(new THREE.BoxGeometry(1.0, 0.6, 0.05).translate(0, 1.9, 0), new THREE.Color(0x8a7a2a)),
    ])!,
    tent: colorGeo(new THREE.ConeGeometry(1.6, 1.6, 4, 1, true).translate(0, 0.8, 0).scale(1, 1, 1.4), new THREE.Color(0x4d5a3c)),
  };
}

interface Tile {
  key: string;
  group: THREE.Group;
  obstacles: Obstacle[];
  disposables: { dispose(): void }[];
}

export class Forest {
  readonly root = new THREE.Group();
  private tiles = new Map<string, Tile>();
  private matTerrain = new THREE.MeshLambertMaterial({ vertexColors: true });
  private matFlat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  private matMud = new THREE.MeshPhongMaterial({ color: 0x2a1d12, shininess: 90, specular: 0x6a6050 });
  private geoMud = new THREE.CircleGeometry(1, 10).rotateX(-Math.PI / 2);
  private matPost = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x111111 });
  private geoPost = mergeGeometries([
    colorGeo(new THREE.BoxGeometry(0.12, 1.1, 0.12).translate(0, 0.55, 0), new THREE.Color(0x6a5a48)),
    colorGeo(new THREE.BoxGeometry(0.14, 0.2, 0.14).translate(0, 1.0, 0), new THREE.Color(0xe8e2d0), 0),
    colorGeo(new THREE.BoxGeometry(0.14, 0.08, 0.14).translate(0, 0.84, 0), new THREE.Color(0xd2551e), 0),
  ])!;
  private matSoft = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  private geo = { pine: pine(), birch: birch(), dead: deadTree(), bush: bush(), fern: fern(), grass: grassTuft(), rock: rock(), log: log(), ...props() };
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private v = new THREE.Vector3();
  private sc = new THREE.Vector3();

  constructor(public terrain: Terrain) {}

  get tileCount() {
    return this.tiles.size;
  }

  reset(terrain: Terrain) {
    for (const t of this.tiles.values()) this.disposeTile(t);
    this.tiles.clear();
    this.terrain = terrain;
  }

  /** Build missing tiles near (x, z) (at most `budget` per call) and drop far ones. */
  update(x: number, z: number, budget = 1) {
    const cx = Math.floor(x / TILE);
    const cz = Math.floor(z / TILE);
    for (const [k, t] of this.tiles) {
      const [tx, tz] = k.split(',').map(Number);
      if (Math.abs(tx - cx) > RADIUS + 1 || Math.abs(tz - cz) > RADIUS + 1) {
        this.disposeTile(t);
        this.tiles.delete(k);
      }
    }
    // nearest first, then ahead (downhill) before behind
    const want: [number, number, number][] = [];
    for (let dz = -RADIUS; dz <= RADIUS; dz++)
      for (let dx = -RADIUS; dx <= RADIUS; dx++) want.push([cx + dx, cz + dz, Math.hypot(dx, dz) - (dz > 0 ? 0.4 : 0)]);
    want.sort((a, b) => a[2] - b[2]);
    for (const [tx, tz] of want) {
      if (budget <= 0) break;
      const k = `${tx},${tz}`;
      if (this.tiles.has(k)) continue;
      this.tiles.set(k, this.buildTile(tx, tz));
      budget--;
    }
  }

  /** Obstacles within ~reach of (x, z). */
  *nearby(x: number, z: number): Generator<Obstacle> {
    const cx = Math.floor(x / TILE);
    const cz = Math.floor(z / TILE);
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const t = this.tiles.get(`${cx + dx},${cz + dz}`);
        if (!t) continue;
        for (const o of t.obstacles) if (Math.abs(o.x - x) < 5 && Math.abs(o.z - z) < 5) yield o;
      }
  }

  private disposeTile(t: Tile) {
    this.root.remove(t.group);
    for (const d of t.disposables) d.dispose();
  }

  private buildTile(tx: number, tz: number): Tile {
    const T = this.terrain;
    const group = new THREE.Group();
    const disposables: { dispose(): void }[] = [];
    const obstacles: Obstacle[] = [];
    const x0 = tx * TILE;
    const z0 = tz * TILE;
    const n = TILE / RES + 1;
    const seed = T.seed;

    // ---- terrain ----
    const pos = new Float32Array(n * n * 3);
    const col = new Float32Array(n * n * 3);
    const dirt = new THREE.Color(0x9a7048);
    const grassA = new THREE.Color(0x2d4a1f);
    const grassB = new THREE.Color(0x4a5a26);
    const moss = new THREE.Color(0x1f3318);
    const stone = new THREE.Color(0x55524b);
    const c = new THREE.Color();
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const x = x0 + i * RES;
        const z = z0 + j * RES;
        const k = (j * n + i) * 3;
        pos[k] = x;
        pos[k + 1] = T.height(x, z);
        pos[k + 2] = z;
        const tr = T.trail(x, z);
        const g = noise2(seed + 41, x / 14, z / 14);
        c.copy(grassA).lerp(grassB, g).lerp(moss, Math.max(0, noise2(seed + 42, x / 30, z / 30) - 0.4) * 1.5);
        const steep = T.steepness(x, z);
        if (steep > 0.55) c.lerp(stone, Math.min(1, (steep - 0.55) * 3));
        const edge = tr.dist - tr.halfWidth;
        if (edge < 0.6) c.lerp(dirt, Math.min(1, (0.6 - edge) / 0.9 + 0.35));
        const v = 0.85 + hash2(seed, i + tx * 97, j + tz * 89) * 0.3;
        col[k] = c.r * v;
        col[k + 1] = c.g * v;
        col[k + 2] = c.b * v;
      }
    const idx: number[] = [];
    for (let j = 0; j < n - 1; j++)
      for (let i = 0; i < n - 1; i++) {
        const a = j * n + i, b = a + 1, d = a + n, e = d + 1;
        idx.push(a, d, b, b, d, e);
      }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    group.add(new THREE.Mesh(geo, this.matTerrain));
    disposables.push(geo);

    // ---- nature: dart-throwing Poisson disk, kept off the trails ----
    const rng = mulberry32(seed ^ Math.imul(tx, 73856093) ^ Math.imul(tz, 19349663));
    const placed: { x: number; z: number; r: number }[] = [];
    const sample = (r: number, minTrail: number, maxTrail = Infinity) => {
      const x = x0 + rng() * TILE;
      const z = z0 + rng() * TILE;
      const tr = T.trail(x, z);
      const edge = tr.dist - tr.halfWidth;
      if (edge < minTrail || edge > maxTrail) return null;
      for (const p of placed) if ((p.x - x) ** 2 + (p.z - z) ** 2 < (p.r + r) ** 2) return null;
      const p = { x, z, r };
      placed.push(p);
      return p;
    };
    const lists: Record<string, THREE.Matrix4[]> = { pine: [], birch: [], dead: [], bush: [], fern: [], grass: [], rock: [], log: [] };
    const tint: Record<string, THREE.Color[]> = { grass: [], bush: [] };
    const put = (kind: string, x: number, z: number, scale: THREE.Vector3, yaw: number, tilt = 0, sink = 0) => {
      this.v.set(x, T.height(x, z) - sink, z);
      this.q.setFromEuler(this.e.set(tilt, yaw, tilt * 0.5));
      lists[kind].push(new THREE.Matrix4().compose(this.v, this.q, scale.clone()));
    };
    const deadRatio = Math.min(0.55, 0.08 + Math.max(0, tz) * 0.02); // the forest sickens as you descend
    // density varies: clearings and thickets
    const dens = 0.55 + noise2(seed + 50, tx * 0.7, tz * 0.7) * 0.7;
    for (let a = 0; a < 170 * dens; a++) {
      const p = sample(3.0, 3.6);
      if (!p) continue;
      const s = 0.7 + rng() * 0.8;
      const roll = rng();
      const kind = roll < deadRatio ? 'dead' : roll < deadRatio + 0.22 ? 'birch' : 'pine';
      put(kind, p.x, p.z, this.sc.set(s, s * (0.9 + rng() * 0.3), s), rng() * 6.28, kind === 'dead' ? (rng() - 0.5) * 0.3 : 0, 0.3);
      obstacles.push({ x: p.x, z: p.z, r: 0.35 * s + 0.1, kind: 'tree' });
    }
    for (let a = 0; a < 45; a++) {
      const p = sample(1.1, 1.4);
      if (!p) continue;
      const s = 0.7 + rng() * 0.7;
      put('bush', p.x, p.z, this.sc.set(s, s * 0.8, s), rng() * 6.28);
      tint.bush.push(new THREE.Color().setHSL(0.25 + rng() * 0.08, 0.45, 0.32 + rng() * 0.15));
      obstacles.push({ x: p.x, z: p.z, r: 0.9 * s, kind: 'bush' });
    }
    for (let a = 0; a < 30; a++) {
      const p = sample(1.0, 0.4);
      if (!p) continue;
      const big = rng() < 0.4;
      const s = big ? 0.8 + rng() * 1.2 : 0.25 + rng() * 0.3;
      put('rock', p.x, p.z, this.sc.set(s, s, s), rng() * 6.28, rng() * 0.5, s * 0.2);
      if (big) obstacles.push({ x: p.x, z: p.z, r: 0.85 * s, kind: 'rock' });
    }
    for (let a = 0; a < 5; a++) {
      const p = sample(3.2, 2.5);
      if (!p) continue;
      const yaw = rng() * 6.28;
      put('log', p.x, p.z, this.sc.set(1, 1, 1), yaw, 0, 0.1);
      for (const k of [-2, 0, 2]) obstacles.push({ x: p.x + Math.cos(yaw) * k, z: p.z - Math.sin(yaw) * k, r: 0.45, kind: 'log' });
    }
    for (let a = 0; a < 70; a++) {
      const x = x0 + rng() * TILE, z = z0 + rng() * TILE;
      const tr = T.trail(x, z);
      if (tr.dist - tr.halfWidth < 0.8) continue;
      const s = 0.6 + rng() * 0.8;
      put('fern', x, z, this.sc.set(s, s, s), rng() * 6.28);
    }
    for (let a = 0; a < 650; a++) {
      const x = x0 + rng() * TILE, z = z0 + rng() * TILE;
      const tr = T.trail(x, z);
      if (tr.dist - tr.halfWidth < 0.15) continue;
      const s = 0.7 + rng() * 1.1;
      put('grass', x, z, this.sc.set(s, s * (0.8 + rng() * 0.6), s), rng() * 6.28);
      tint.grass.push(new THREE.Color().setHSL(0.2 + rng() * 0.1, 0.5, 0.55 + rng() * 0.5));
    }
    // ---- built features: wooden kicker ramps and rock-ledge drops on the trails ----
    const extraPosts: THREE.Vector3[] = [];
    const rampPos: number[] = [];
    const rampCol: number[] = [];
    const plank = new THREE.Color(0x8a6a44);
    const plankDark = new THREE.Color(0x5e4428);
    for (let i = Math.floor(x0 / TRAIL_SPACING) - 1; i <= Math.floor(x0 / TRAIL_SPACING) + 3; i++)
      for (let k = Math.floor(z0 / FEATURE_CELL) - 1; k <= Math.floor((z0 + TILE) / FEATURE_CELL) + 1; k++) {
        const f = T.feature(i, k);
        if (!f || f.x < x0 || f.x >= x0 + TILE || f.z < z0 || f.z >= z0 + TILE) continue;
        const px = f.dz, pz = -f.dx; // across
        const at = (a: number, c: number) => [f.x + f.dx * a + px * c, f.z + f.dz * a + pz * c] as const;
        if (f.kind === 'ramp') {
          const N = 8;
          const quad = (a: number[], b: number[], c: number[], d: number[], col: THREE.Color) => {
            rampPos.push(...a, ...b, ...c, ...a, ...c, ...d);
            for (let q = 0; q < 6; q++) rampCol.push(col.r, col.g, col.b);
          };
          const pt = (a: number, c: number, top: boolean) => {
            const [x, z] = at(a, c);
            const g = T.height(x, z);
            return [x, top ? g + Math.max(0.04, T.rampAt(f, x, z) + 0.04) : g - 0.3, z];
          };
          for (let q = 0; q < N; q++) {
            const a0 = -f.len + (q / N) * f.len, a1 = -f.len + ((q + 1) / N) * f.len - 0.001;
            const col = q % 2 ? plank : plankDark;
            quad(pt(a0, -f.w, true), pt(a0, f.w, true), pt(a1, f.w, true), pt(a1, -f.w, true), col);
            quad(pt(a0, -f.w, false), pt(a0, -f.w, true), pt(a1, -f.w, true), pt(a1, -f.w, false), plankDark);
            quad(pt(a1, f.w, false), pt(a1, f.w, true), pt(a0, f.w, true), pt(a0, f.w, false), plankDark);
          }
          const e = -0.001;
          quad(pt(e, f.w, false), pt(e, f.w, true), pt(e, -f.w, true), pt(e, -f.w, false), plankDark); // lip face
        } else {
          // a broken line of rock slabs along the lip, and scree below it
          for (let c = -f.w - 1.5; c <= f.w + 1.5; c += 0.9) {
            const [x, z] = at(-0.35, c + (rng() - 0.5) * 0.3);
            const sz = 0.45 + rng() * 0.35;
            put('rock', x, z, this.sc.set(sz * 1.3, sz * 0.7, sz), rng() * 6.28, 0, 0.15);
          }
        }
        for (const side of [-1, 1]) {
          const [x, z] = at(-6, side * (f.w + 0.7));
          extraPosts.push(new THREE.Vector3(x, T.height(x, z), z));
        }
      }
    if (rampPos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(rampPos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(rampCol, 3));
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, this.matSoft);
      group.add(m);
      disposables.push(g);
    }

    const inst = (kind: string, mat: THREE.Material) => {
      const m = lists[kind];
      if (!m.length) return;
      const g = this.geo[kind as keyof typeof this.geo];
      const im = new THREE.InstancedMesh(g, mat, m.length);
      m.forEach((mm, i) => {
        im.setMatrixAt(i, mm);
        if (tint[kind]) im.setColorAt(i, tint[kind][i]);
      });
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      group.add(im);
      disposables.push(im);
    };
    inst('pine', this.matFlat);
    inst('birch', this.matFlat);
    inst('dead', this.matFlat);
    inst('bush', this.matFlat);
    inst('rock', this.matFlat);
    inst('log', this.matFlat);
    inst('fern', this.matSoft);
    inst('grass', this.matSoft);

    // ---- mud puddles: mostly on or beside trails, where riders churned the ground ----
    const muds: THREE.Matrix4[] = [];
    for (let a = 0; a < 14; a++) {
      const z = z0 + rng() * TILE;
      const i = Math.round((x0 + TILE / 2) / 40) + Math.floor(rng() * 3) - 1;
      const x = rng() < 0.75 ? T.trailCentre(i, z) + (rng() - 0.5) * T.trailHalfWidth(i) * 2 : x0 + rng() * TILE;
      if (x < x0 || x > x0 + TILE || muds.length >= 6 || z < 50) continue;
      const r = 0.9 + rng() * 1.4;
      this.v.set(x, T.height(x, z) + 0.08, z);
      const gx = (T.height(x + 1, z) - T.height(x - 1, z)) / 2;
      const gz = (T.height(x, z + 1) - T.height(x, z - 1)) / 2;
      this.q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(-gx, 1, -gz).normalize());
      this.q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng() * 6.28));
      muds.push(new THREE.Matrix4().compose(this.v, this.q, this.sc.set(r * (1 + rng() * 0.6), 1, r)));
      obstacles.push({ x, z, r: r * 1.1, kind: 'mud' });
    }
    if (muds.length) {
      const im = new THREE.InstancedMesh(this.geoMud, this.matMud, muds.length);
      muds.forEach((m, i) => im.setMatrixAt(i, m));
      im.computeBoundingSphere();
      group.add(im);
      disposables.push(im);
    }

    // ---- trail markers: pale painted posts along every trail so the routes read at a glance ----
    const posts: THREE.Matrix4[] = [];
    const firstTrail = Math.floor(x0 / 40) - 1;
    for (let i = firstTrail; i <= firstTrail + 3; i++) {
      for (let zz = Math.ceil(z0 / 18) * 18; zz < z0 + TILE; zz += 18) {
        const side = (Math.floor(zz / 18) + i) % 2 ? 1 : -1;
        const px = T.trailCentre(i, zz) + side * (T.trailHalfWidth(i) + 0.5);
        if (px < x0 || px >= x0 + TILE) continue;
        this.v.set(px, T.height(px, zz), zz);
        this.q.identity();
        posts.push(new THREE.Matrix4().compose(this.v, this.q, this.sc.set(1, 1, 1)));
      }
    }
    for (const v of extraPosts) posts.push(new THREE.Matrix4().compose(v, this.q.identity(), this.sc.set(1.3, 1.6, 1.3)));
    if (posts.length) {
      const im = new THREE.InstancedMesh(this.geoPost, this.matPost, posts.length);
      posts.forEach((m, i) => im.setMatrixAt(i, m));
      im.computeBoundingSphere();
      group.add(im);
      disposables.push(im);
    }

    // ---- horror props along trails ----
    const trailProp = (g: THREE.BufferGeometry, off: number) => {
      const z = z0 + rng() * TILE;
      const i = Math.round((x0 + TILE / 2) / 40) + Math.floor(rng() * 2) - 1;
      const cx = T.trailCentre(i, z) + (rng() < 0.5 ? -1 : 1) * (T.trailHalfWidth(i) + off);
      if (cx < x0 || cx > x0 + TILE) return;
      const mesh = new THREE.Mesh(g, this.matSoft);
      mesh.position.set(cx, T.height(cx, z), z);
      mesh.rotation.y = rng() * 6.28;
      group.add(mesh);
    };
    if (tz > 0 && rng() < 0.4) trailProp(this.geo.sign, 0.9);
    if (tz > 1 && rng() < 0.25) trailProp(this.geo.bike, 1.5 + rng() * 2);
    if (tz > 2 && rng() < 0.15) trailProp(this.geo.tent, 6 + rng() * 5);

    this.root.add(group);
    return { key: `${tx},${tz}`, group, obstacles, disposables };
  }
}
