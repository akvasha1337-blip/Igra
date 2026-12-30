// Drives the vertical slice: which act we are in, how the creature behaves, when it ends.
// Pure logic (no DOM, audio or rendering) so the 5-10 minute guarantee is unit-testable.
import type { Checkpoint, DemoConfig, FinaleConfig } from '../config/demo';

export type Ending = 'escaped' | 'taken';

export class DemoDirector {
  /** Session clock in seconds: runs through crashes, deaths and respawns, stops while paused. */
  time = 0;
  /** Metres ridden, carried across respawns. */
  metres = 0;
  deaths = 0;
  readonly checkpoints: Checkpoint[];
  readonly finale: FinaleConfig;
  private index = -1;
  private finaleStart = 0;

  constructor(private cfg: DemoConfig, capture = false) {
    const k = cfg.capture.timeScale;
    this.checkpoints = capture
      ? cfg.checkpoints.map((c) => ({ ...c, atMetres: 0, minSec: c.minSec * k, maxSec: c.minSec * k }))
      : cfg.checkpoints;
    this.finale = capture ? cfg.capture.finale : cfg.finale;
  }

  /** Advance the clock. While `riding`, returns the act that just began, if any (one per call). */
  update(dt: number, metres = 0, riding = true): Checkpoint | null {
    this.time += dt;
    this.metres += metres;
    const next = this.checkpoints[this.index + 1];
    if (!riding || !next) return null;
    const due = (this.metres >= next.atMetres && this.time >= next.minSec) || this.time >= next.maxSec;
    if (!due) return null;
    this.index++;
    if (this.inFinale) this.finaleStart = this.time;
    return next;
  }

  get act(): Checkpoint {
    return this.checkpoints[Math.max(0, this.index)];
  }

  get inFinale() {
    return this.index === this.checkpoints.length - 1;
  }

  get finaleTimedOut() {
    return this.inFinale && this.time - this.finaleStart >= this.finale.maxSec;
  }

  get creatureSpeed() {
    return this.act.creatureSpeed * Math.max(this.cfg.easeFloor, 1 - this.deaths * this.cfg.easePerDeath);
  }

  /** 0 at the trailhead, 1 once the climax is due: night falls over the slice. */
  get darkness() {
    const last = this.checkpoints[this.checkpoints.length - 1];
    return Math.min(1, this.time / Math.max(1, last.minSec));
  }

  /** Shortest and longest possible slice in seconds, given the rider's top speed. */
  bounds(topSpeed: number): { min: number; max: number } {
    const last = this.checkpoints[this.checkpoints.length - 1];
    return { min: last.minSec + this.finale.metres / topSpeed, max: last.maxSec + this.finale.maxSec };
  }
}
