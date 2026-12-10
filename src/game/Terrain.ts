// Open downhill mountainside. Height is a pure function of (x, z) so tiles stitch seamlessly.
// Downhill is +z. An endless set of meandering trails runs down the slope; neighbours drift
// into each other, so trails fork and merge on their own. You can ride anywhere.
import { clamp, hash2, noise1, noise2 } from '../core/rng';

export const TRAIL_SPACING = 40;

export const FEATURE_CELL = 42;

/** A built feature on a trail: a wooden kicker ramp or a rock-ledge drop. */
export interface Feature {
  kind: 'ramp' | 'drop';
  trail: number;
  x: number; // lip position
  z: number;
  dx: number; // unit direction down the trail
  dz: number;
  h: number; // ramp height / drop depth
  len: number; // ramp run-up length
  w: number; // half width
}

export interface TrailInfo {
  dist: number; // metres from the nearest trail centre (horizontal)
  halfWidth: number;
  index: number;
}

export class Terrain {
  constructor(readonly seed: number) {}
  private featureCache = new Map<string, Feature | null>();

  /** Downhill profile along z: mostly 0.3..0.7 grade, with steep chutes and flatter benches. */
  private profile(z: number): number {
    const s = this.seed;
    return -0.5 * z - 34 * noise1(s + 1, z / 140) - 12 * noise1(s + 2, z / 38) - 4 * noise1(s + 9, z / 14);
  }

  /** The ground the terrain mesh shows: hillside, trail beds and ledge drops. */
  height(x: number, z: number): number {
    let h = this.baseHeight(x, z);
    for (const f of this.featuresNear(x, z)) if (f.kind === 'drop') h -= this.dropAt(f, x, z);
    return h;
  }

  /** What the wheels ride on: the ground plus wooden ramps (ramps are separate meshes). */
  ground(x: number, z: number): number {
    let h = this.baseHeight(x, z);
    for (const f of this.featuresNear(x, z)) h += f.kind === 'drop' ? -this.dropAt(f, x, z) : this.rampAt(f, x, z);
    return h;
  }

  /** Ramp (+) or drop (-) offset at a point, relative to the bare hillside. */
  featureOff(x: number, z: number): number {
    let o = 0;
    for (const f of this.featuresNear(x, z)) o += f.kind === 'drop' ? -this.dropAt(f, x, z) : this.rampAt(f, x, z);
    return o;
  }

  private local(f: Feature, x: number, z: number) {
    const rx = x - f.x;
    const rz = z - f.z;
    return { along: rx * f.dx + rz * f.dz, across: rx * f.dz - rz * f.dx };
  }

  /** Ramp height above the ground: a curved kicker that ends in a sharp lip. */
  rampAt(f: Feature, x: number, z: number): number {
    const { along, across } = this.local(f, x, z);
    if (along > 0 || along < -f.len || Math.abs(across) > f.w) return 0;
    const u = 1 + along / f.len;
    return f.h * u * u;
  }

  /** How far the ground is lowered past a ledge: a sharp step that eases back over ~22 m. */
  dropAt(f: Feature, x: number, z: number): number {
    const { along, across } = this.local(f, x, z);
    if (along < 0 || along > 24) return 0;
    const edge = clamp((f.w + 2 - Math.abs(across)) / 2, 0, 1);
    if (edge <= 0) return 0;
    const step = clamp(along / 0.5, 0, 1);
    const back = along < 4 ? 1 : 1 - (along - 4) / 20;
    return f.h * step * back * edge * edge * (3 - 2 * edge);
  }

  feature(i: number, k: number): Feature | null {
    const key = `${i},${k}`;
    let f = this.featureCache.get(key);
    if (f !== undefined) return f;
    f = null;
    const s = this.seed + 777;
    const r = hash2(s, i, k);
    const z = k * FEATURE_CELL + 8 + hash2(s + 1, i, k) * (FEATURE_CELL - 16);
    if (z > 70 && r < 0.62) {
      const x = this.trailCentre(i, z);
      const slope = (this.trailCentre(i, z + 1) - this.trailCentre(i, z - 1)) / 2;
      const n = Math.hypot(slope, 1);
      const ramp = r < 0.34;
      f = {
        kind: ramp ? 'ramp' : 'drop',
        trail: i,
        x,
        z,
        dx: slope / n,
        dz: 1 / n,
        h: ramp ? 0.9 + hash2(s + 2, i, k) * 0.9 : 1.4 + hash2(s + 2, i, k) * 1.4,
        len: 4.5,
        w: ramp ? 1.1 : this.trailHalfWidth(i),
      };
    }
    this.featureCache.set(key, f);
    if (this.featureCache.size > 4000) this.featureCache.clear();
    return f;
  }

  *featuresNear(x: number, z: number): Generator<Feature> {
    const base = Math.round(x / TRAIL_SPACING);
    const k0 = Math.floor(z / FEATURE_CELL);
    for (let i = base - 2; i <= base + 2; i++)
      for (let k = k0 - 1; k <= k0 + 1; k++) {
        const f = this.feature(i, k);
        if (f && Math.abs(f.x - x) < 30 && Math.abs(f.z - z) < 30) yield f;
      }
  }

  baseHeight(x: number, z: number): number {
    const s = this.seed;
    let h = this.profile(z);
    h += (noise2(s + 3, x / 70, z / 70) - 0.5) * 16; // ridges and gullies
    h += (noise2(s + 4, x / 18, z / 18) - 0.5) * 3.2; // lumps
    h += (noise2(s + 5, x / 5, z / 5) - 0.5) * 0.5; // texture
    const t = this.trail(x, z);
    const bed = clamp(1 - t.dist / (t.halfWidth + 2.5), 0, 1);
    return h - bed * bed * 0.45; // trails are worn into the ground
  }

  trailCentre(i: number, z: number): number {
    const s = this.seed + i * 101;
    return i * TRAIL_SPACING + (noise1(s + 7, z / 85) - 0.5) * 2 * 22 + (noise1(s + 8, z / 24) - 0.5) * 2 * 9 + (noise1(s + 6, z / 9) - 0.5) * 2 * 1.8;
  }

  trailHalfWidth(i: number): number {
    return ((i % 4) + 4) % 4 === 0 ? 3.0 : 1.7; // every 4th is a wide old fire road
  }

  trail(x: number, z: number): TrailInfo {
    const base = Math.round(x / TRAIL_SPACING);
    let best: TrailInfo = { dist: Infinity, halfWidth: 1, index: base };
    for (let i = base - 2; i <= base + 2; i++) {
      const d = Math.abs(x - this.trailCentre(i, z)) - this.trailHalfWidth(i);
      if (d < best.dist - best.halfWidth) best = { dist: Math.abs(x - this.trailCentre(i, z)), halfWidth: this.trailHalfWidth(i), index: i };
    }
    return best;
  }

  onTrail(x: number, z: number): boolean {
    const t = this.trail(x, z);
    return t.dist <= t.halfWidth + 0.3;
  }

  /** Grade along a horizontal direction (dx, dz unit). Positive = downhill. */
  gradeAlong(x: number, z: number, dx: number, dz: number): number {
    const e = 0.6;
    return (this.ground(x - dx * e, z - dz * e) - this.ground(x + dx * e, z + dz * e)) / (2 * e);
  }

  /** Steepest-slope magnitude (for rock/scree colouring). */
  steepness(x: number, z: number): number {
    const e = 1;
    const gx = (this.height(x + e, z) - this.height(x - e, z)) / (2 * e);
    const gz = (this.height(x, z + e) - this.height(x, z - e)) / (2 * e);
    return Math.hypot(gx, gz);
  }
}
