// Free-rhythm pedalling. No beat judging: any steady alternating L/R cadence accelerates.
// Pure logic (no DOM/audio) so it is unit-testable.

export type Side = 'L' | 'R';

export interface Stroke {
  power: number; // 0..~1.3, multiplies the per-stroke push
  alternated: boolean;
  smooth: boolean; // the last few intervals were consistent: your own rhythm
  interval: number; // seconds since previous stroke
}

export class Cadence {
  lastSide: Side | null = null;
  lastTime = -Infinity;
  private intervals: number[] = [];

  reset() {
    this.lastSide = null;
    this.lastTime = -Infinity;
    this.intervals = [];
  }

  stroke(side: Side, t: number): Stroke {
    const interval = t - this.lastTime;
    const alternated = this.lastSide !== side;
    this.lastSide = side;
    this.lastTime = t;
    if (!alternated) return { power: 0.15, alternated, smooth: false, interval };
    if (interval > 2) {
      this.intervals = []; // restarting after a pause: full push, no rhythm yet
      return { power: 1, alternated, smooth: false, interval };
    }
    this.intervals.push(interval);
    if (this.intervals.length > 5) this.intervals.shift();
    // mashing faster than ~4 strokes/s gives diminishing returns
    let power = interval < 0.25 ? Math.max(0.35, (interval - 0.1) / 0.15) : 1;
    const smooth = this.isSmooth();
    if (smooth) power *= 1.3;
    return { power, alternated, smooth, interval };
  }

  private median(): number {
    const s = [...this.intervals].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  }

  isSmooth(): boolean {
    if (this.intervals.length < 3) return false;
    const m = this.median();
    return this.intervals.slice(-3).every((i) => Math.abs(i - m) <= m * 0.25);
  }

  /** Strokes per minute, 0 if you stopped pedalling. */
  spm(t: number): number {
    if (t - this.lastTime > 1.6 || !this.intervals.length) return 0;
    return 60 / this.median();
  }
}
