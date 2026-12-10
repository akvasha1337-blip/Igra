import { describe, expect, it } from 'vitest';
import { Cadence } from '../src/game/Cadence';

describe('Cadence', () => {
  it('any steady alternating rhythm becomes smooth and gets a bonus', () => {
    for (const gap of [0.4, 0.7, 1.0]) {
      const c = new Cadence();
      let last;
      for (let i = 0; i < 6; i++) last = c.stroke(i % 2 ? 'R' : 'L', i * gap);
      expect(last!.smooth).toBe(true);
      expect(last!.power).toBeCloseTo(1.3);
      expect(Math.round(c.spm(5 * gap))).toBe(Math.round(60 / gap));
    }
  });

  it('same foot twice is weak', () => {
    const c = new Cadence();
    c.stroke('L', 0);
    const s = c.stroke('L', 0.5);
    expect(s.alternated).toBe(false);
    expect(s.power).toBeLessThan(0.3);
  });

  it('erratic rhythm still pushes but is not smooth', () => {
    const c = new Cadence();
    const times = [0, 0.3, 1.1, 1.3, 2.2, 2.4];
    let last;
    times.forEach((t, i) => (last = c.stroke(i % 2 ? 'R' : 'L', t)));
    expect(last!.smooth).toBe(false);
    expect(last!.power).toBeGreaterThan(0.3);
  });

  it('frantic mashing has diminishing returns', () => {
    const c = new Cadence();
    c.stroke('L', 0);
    expect(c.stroke('R', 0.12).power).toBeLessThan(0.4);
  });

  it('cadence drops to 0 after stopping', () => {
    const c = new Cadence();
    c.stroke('L', 0);
    c.stroke('R', 0.5);
    expect(c.spm(3)).toBe(0);
  });
});
