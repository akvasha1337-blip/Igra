// Open downhill mountainside. Height is a pure function of (x, z) so tiles stitch seamlessly.
// Downhill is +z. An endless set of meandering trails runs down the slope; neighbours drift
// into each other, so trails fork and merge on their own. You can ride anywhere.
import { clamp, noise1, noise2 } from '../core/rng';

export const TRAIL_SPACING = 40;

export interface TrailInfo {
  dist: number; // metres from the nearest trail centre (horizontal)
  halfWidth: number;
  index: number;
}

export class Terrain {
  constructor(readonly seed: number) {}

  /** Downhill profile along z: mostly 0.3..0.7 grade, with steep chutes and flatter benches. */
  private profile(z: number): number {
    const s = this.seed;
    return -0.46 * z - 30 * noise1(s + 1, z / 140) - 8 * noise1(s + 2, z / 45);
  }

  height(x: number, z: number): number {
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
    return i * TRAIL_SPACING + (noise1(s + 7, z / 85) - 0.5) * 2 * 28 + (noise1(s + 8, z / 22) - 0.5) * 2 * 4;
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
    return (this.height(x - dx * e, z - dz * e) - this.height(x + dx * e, z + dz * e)) / (2 * e);
  }

  /** Steepest-slope magnitude (for rock/scree colouring). */
  steepness(x: number, z: number): number {
    const e = 1;
    const gx = (this.height(x + e, z) - this.height(x - e, z)) / (2 * e);
    const gz = (this.height(x, z + e) - this.height(x, z - e)) / (2 * e);
    return Math.hypot(gx, gz);
  }
}
