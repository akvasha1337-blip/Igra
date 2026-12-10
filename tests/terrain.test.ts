import { describe, expect, it } from 'vitest';
import { Terrain, TRAIL_SPACING } from '../src/game/Terrain';

describe('Terrain', () => {
  it('is deterministic per seed', () => {
    expect(new Terrain(5).height(123, 456)).toBe(new Terrain(5).height(123, 456));
    expect(new Terrain(5).height(123, 456)).not.toBe(new Terrain(6).height(123, 456));
  });

  it('goes steeply downhill on average', () => {
    const t = new Terrain(9);
    const drop = t.height(0, 0) - t.height(0, 1000);
    expect(drop / 1000).toBeGreaterThan(0.25);
  });

  it('has many trails across a 400 m wide band', () => {
    const t = new Terrain(9);
    const seen = new Set<number>();
    for (let x = -200; x <= 200; x += 1) {
      const tr = t.trail(x, 300);
      if (tr.dist <= tr.halfWidth) seen.add(tr.index);
    }
    expect(seen.size).toBeGreaterThanOrEqual(400 / TRAIL_SPACING - 3);
  });
});
