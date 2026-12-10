// The single source of truth for rhythm timing: AudioContext.currentTime.
// A lookahead scheduler (Chris Wilson's "A Tale of Two Clocks" pattern) pushes beats into the
// future; music and judging both read the same beat list. Tempo changes only land on bar lines.
export interface Beat {
  index: number;
  time: number;
  spb: number;
}

export class Conductor {
  bpm = 90;
  targetBpm = 90;
  readonly beatsPerBar = 4;
  readonly beats: Beat[] = [];
  onBeat: (beat: Beat) => void = () => {};

  private nextBeatTime = 0;
  private nextIndex = 0;
  private timer: number | null = null;
  private lookahead = 0.2; // seconds of audio scheduled ahead

  constructor(private ctx: AudioContext) {}

  start(at: number, bpm: number) {
    this.stop();
    this.bpm = this.targetBpm = bpm;
    this.beats.length = 0;
    this.nextBeatTime = at;
    this.nextIndex = 0;
    this.tick();
    this.timer = window.setInterval(() => this.tick(), 25);
  }

  stop() {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
  }

  get running() {
    return this.timer !== null;
  }

  /** Also called every animation frame so a throttled setInterval cannot starve the schedule. */
  tick() {
    const horizon = this.ctx.currentTime + this.lookahead;
    while (this.nextBeatTime < horizon) {
      if (this.nextIndex % this.beatsPerBar === 0) this.bpm = this.targetBpm;
      const spb = 60 / this.bpm;
      const beat: Beat = { index: this.nextIndex, time: this.nextBeatTime, spb };
      this.beats.push(beat);
      this.onBeat(beat);
      this.nextBeatTime += spb;
      this.nextIndex++;
    }
    const cutoff = this.ctx.currentTime - 3;
    while (this.beats.length > 2 && this.beats[0].time < cutoff) this.beats.shift();
  }

  /** The beat at or after time t (first upcoming), or the last known. */
  upcoming(t: number): Beat | null {
    for (const b of this.beats) if (b.time >= t) return b;
    return this.beats[this.beats.length - 1] ?? null;
  }

  previous(t: number): Beat | null {
    let p: Beat | null = null;
    for (const b of this.beats) {
      if (b.time > t) break;
      p = b;
    }
    return p;
  }
}
