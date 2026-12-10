import { describe, expect, it } from 'vitest';
import { Track } from '../src/game/Track';

describe('Track', () => {
  it('is deterministic per seed', () => {
    const a = new Track(123), b = new Track(123), c = new Track(124);
    const sa = a.sample(1500, Track.newSample()).pos.clone();
    const sb = b.sample(1500, Track.newSample()).pos.clone();
    const sc = c.sample(1500, Track.newSample()).pos.clone();
    expect(sa.distanceTo(sb)).toBe(0);
    expect(sa.distanceTo(sc)).toBeGreaterThan(1);
  });

  it('goes downhill overall and never turns tighter than ~20 m radius', () => {
    const t = new Track(99);
    const s = Track.newSample();
    let maxK = 0;
    for (let d = 0; d < 5000; d += 2) maxK = Math.max(maxK, Math.abs(t.sample(d, s).curvature));
    expect(t.sample(5000, s).pos.y).toBeLessThan(-200);
    expect(maxK).toBeLessThan(0.05);
  });
});
