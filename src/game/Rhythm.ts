// Pure rhythm judging logic, no DOM or audio, so it is unit-testable.
// All times are seconds on the AudioContext clock, already corrected to "when the player heard it".

export type Side = 'L' | 'R';
export type Judgment = 'perfect' | 'good' | 'miss';
export type MissReason = 'early' | 'late' | 'same-side' | 'double' | 'skipped' | 'off-beat';

export interface Beat {
  index: number;
  time: number;
  spb: number; // seconds per beat at this beat
}

export interface JudgeResult {
  judgment: Judgment;
  reason: 'hit' | MissReason;
  offsetMs: number; // signed: positive = late
  beatIndex: number;
  side: Side | null;
}

export interface JudgeWindows {
  perfect: number; // seconds, half-width
  good: number;
}

export const DEFAULT_WINDOWS: JudgeWindows = { perfect: 0.05, good: 0.1 };
export const ASSIST_WINDOWS: JudgeWindows = { perfect: 0.075, good: 0.15 };

export class RhythmJudge {
  windows: JudgeWindows = { ...DEFAULT_WINDOWS };
  /** Beats with index below this are never judged (count-in). */
  activeFrom = 0;
  lastSide: Side | null = null;
  private consumed = new Set<number>();
  private sweepIndex = 0;

  constructor(private getBeats: () => readonly Beat[]) {}

  reset(activeFrom: number) {
    this.activeFrom = activeFrom;
    this.sweepIndex = activeFrom;
    this.lastSide = null;
    this.consumed.clear();
  }

  /** Which pedal the player should press next. */
  get expectedSide(): Side {
    return this.lastSide === 'L' ? 'R' : 'L';
  }

  tap(side: Side, t: number): JudgeResult {
    const beats = this.getBeats();
    let best: Beat | null = null;
    let bestAbs = Infinity;
    for (const b of beats) {
      if (b.index < this.activeFrom) continue;
      const a = Math.abs(t - b.time);
      if (a < bestAbs) {
        bestAbs = a;
        best = b;
      }
    }
    const prevSide = this.lastSide;
    this.lastSide = side; // the foot moved regardless of the verdict
    if (!best) return { judgment: 'miss', reason: 'off-beat', offsetMs: 0, beatIndex: -1, side };

    const dt = t - best.time;
    const offsetMs = dt * 1000;
    if (bestAbs > this.windows.good) {
      return { judgment: 'miss', reason: dt < 0 ? 'early' : 'late', offsetMs, beatIndex: best.index, side };
    }
    if (this.consumed.has(best.index)) {
      return { judgment: 'miss', reason: 'double', offsetMs, beatIndex: best.index, side };
    }
    this.consumed.add(best.index);
    if (prevSide === side) {
      return { judgment: 'miss', reason: 'same-side', offsetMs, beatIndex: best.index, side };
    }
    return {
      judgment: bestAbs <= this.windows.perfect ? 'perfect' : 'good',
      reason: 'hit',
      offsetMs,
      beatIndex: best.index,
      side,
    };
  }

  /** Returns a 'skipped' miss for every judged beat whose window has fully passed without a tap. */
  update(t: number): JudgeResult[] {
    const out: JudgeResult[] = [];
    for (const b of this.getBeats()) {
      if (b.index < this.sweepIndex) continue;
      if (b.time + this.windows.good >= t) break;
      this.sweepIndex = b.index + 1;
      if (b.index < this.activeFrom || this.consumed.has(b.index)) continue;
      this.consumed.add(b.index);
      out.push({ judgment: 'miss', reason: 'skipped', offsetMs: 0, beatIndex: b.index, side: null });
    }
    // keep the set small
    if (this.consumed.size > 64) {
      for (const i of this.consumed) if (i < this.sweepIndex - 16) this.consumed.delete(i);
    }
    return out;
  }
}
