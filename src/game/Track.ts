// Endless seeded downhill trail. The centreline is a smooth curve built by integrating a
// noise-driven curvature and grade every STEP metres (equivalent to a densely sampled spline),
// generated lazily ahead of the rider. Terrain height around it is a pure function of (s, offset)
// so neighbouring chunks stitch without seams.
import * as THREE from 'three';
import { clamp, noise1, noise2 } from '../core/rng';

export const STEP = 2;
export const TRAIL_HALF_WIDTH = 1.5;

export interface TrackSample {
  pos: THREE.Vector3;
  fwd: THREE.Vector3; // horizontal unit forward
  right: THREE.Vector3; // horizontal unit right
  grade: number; // positive = downhill
  curvature: number; // rad/m, positive = turning right
}

export class Track {
  private x: number[] = [0];
  private y: number[] = [0];
  private z: number[] = [0];
  private h: number[] = [0];
  private g: number[] = [];
  private k: number[] = [];

  constructor(readonly seed: number) {}

  curvatureAt(s: number): number {
    const a = (noise1(this.seed + 11, s / 70) - 0.5) * 2;
    const b = (noise1(this.seed + 12, s / 260) - 0.5) * 2;
    // a gentle straight run-in for the first 80 m
    const ease = clamp((s - 40) / 120, 0, 1);
    return (a * 0.026 + b * 0.016) * ease;
  }

  gradeAt(s: number): number {
    const a = (noise1(this.seed + 21, s / 160) - 0.5) * 2;
    const b = (noise1(this.seed + 22, s / 45) - 0.5) * 2;
    const steepen = Math.min(0.04, s / 75000);
    return clamp(0.1 + a * 0.12 + b * 0.035 + steepen, -0.05, 0.3);
  }

  /** Make sure the centreline exists up to distance s. */
  ensure(s: number) {
    const need = Math.ceil(s / STEP) + 2;
    while (this.x.length <= need) {
      const i = this.x.length - 1;
      const si = i * STEP;
      const k = this.curvatureAt(si);
      const g = this.gradeAt(si);
      this.k[i] = k;
      this.g[i] = g;
      const hn = this.h[i] + k * STEP;
      this.h.push(hn);
      const hm = (this.h[i] + hn) / 2;
      this.x.push(this.x[i] + Math.cos(hm) * STEP);
      this.z.push(this.z[i] + Math.sin(hm) * STEP);
      this.y.push(this.y[i] - g * STEP);
    }
  }

  sample(s: number, out: TrackSample): TrackSample {
    s = Math.max(0, s);
    this.ensure(s + STEP);
    const f = s / STEP;
    const i = Math.floor(f);
    const t = f - i;
    out.pos.set(
      this.x[i] + (this.x[i + 1] - this.x[i]) * t,
      this.y[i] + (this.y[i + 1] - this.y[i]) * t,
      this.z[i] + (this.z[i + 1] - this.z[i]) * t,
    );
    const h = this.h[i] + (this.h[i + 1] - this.h[i]) * t;
    out.fwd.set(Math.cos(h), 0, Math.sin(h));
    out.right.set(-Math.sin(h), 0, Math.cos(h));
    out.grade = this.g[i] ?? this.gradeAt(s);
    out.curvature = this.k[i] ?? this.curvatureAt(s);
    return out;
  }

  /** Terrain height relative to the centreline at lateral offset o (metres, + = right). */
  lateralHeight(s: number, o: number): number {
    const ao = Math.abs(o);
    const side = (noise1(this.seed + 31, s / 220) - 0.5) * 0.55; // side-hill slope
    const gully = 0.05 * Math.max(0, ao - TRAIL_HALF_WIDTH);
    const bumpAmt = clamp((ao - 2) / 6, 0, 1);
    const bumps = (noise2(this.seed + 32, s / 9, o / 9) - 0.5) * 2.4 * bumpAmt;
    const trail = (noise2(this.seed + 33, s / 3, o / 2) - 0.5) * 0.08;
    const sideTerm = side * Math.max(0, ao - TRAIL_HALF_WIDTH) * Math.sign(o);
    return sideTerm + gully + bumps + trail;
  }

  static newSample(): TrackSample {
    return { pos: new THREE.Vector3(), fwd: new THREE.Vector3(), right: new THREE.Vector3(), grade: 0, curvature: 0 };
  }
}
