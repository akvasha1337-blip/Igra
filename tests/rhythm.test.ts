import { describe, expect, it } from 'vitest';
import { Beat, RhythmJudge } from '../src/game/Rhythm';

const beats: Beat[] = Array.from({ length: 16 }, (_, i) => ({ index: i, time: 1 + i * 0.5, spb: 0.5 }));
const mk = () => {
  const j = new RhythmJudge(() => beats);
  j.reset(0);
  return j;
};

describe('RhythmJudge', () => {
  it('perfect within 100 ms, good within 200 ms, miss beyond', () => {
    const j = mk();
    expect(j.tap('L', 1.08).judgment).toBe('perfect');
    expect(j.tap('R', 1.5 + 0.15).judgment).toBe('good');
    const r = j.tap('L', 2.0 - 0.21);
    expect(r.judgment).toBe('miss');
    expect(r.reason).toBe('early');
  });

  it('same foot twice is a miss even on beat', () => {
    const j = mk();
    j.tap('L', 1.0);
    const r = j.tap('L', 1.5);
    expect(r.judgment).toBe('miss');
    expect(r.reason).toBe('same-side');
    expect(j.expectedSide).toBe('R');
  });

  it('two taps on one beat: second is a double miss', () => {
    const j = mk();
    j.tap('L', 1.0);
    expect(j.tap('R', 1.02).reason).toBe('double');
  });

  it('reports skipped beats once their window passes', () => {
    const j = mk();
    j.tap('L', 1.0);
    const skipped = j.update(2.25); // beats at 1.5 and 2.0 passed (2.0 + 0.2 < 2.25)
    expect(skipped.map((s) => s.beatIndex)).toEqual([1, 2]);
    expect(j.update(2.25)).toEqual([]);
  });

  it('ignores count-in beats', () => {
    const j = new RhythmJudge(() => beats);
    j.reset(4);
    expect(j.update(2.75)).toEqual([]);
    expect(j.tap('L', 3.0).judgment).toBe('perfect'); // beat 4 at t=3.0
  });

  it('signed offset: positive means late', () => {
    const j = mk();
    expect(Math.round(j.tap('L', 1.04).offsetMs)).toBe(40);
  });
});
