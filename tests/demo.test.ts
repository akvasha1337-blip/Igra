import { describe, expect, it } from 'vitest';
import { DEMO_CONFIG, httpUrl } from '../src/config/demo';
import { DemoDirector } from '../src/demo/DemoDirector';

const TOP_SPEED = 28; // MAX_SPEED in Game.ts

function ride(d: DemoDirector, speed: number, finaleSpeed = speed) {
  const seen: string[] = [];
  const dt = 1 / 60;
  let left = d.finale.metres;
  for (let i = 0; i < 60 * 60 * 15; i++) {
    const v = d.inFinale ? finaleSpeed : speed;
    const act = d.update(dt, v * dt);
    if (act) seen.push(act.id);
    if (d.inFinale) {
      left -= v * dt;
      if (left <= 0 || d.finaleTimedOut) return { seen, seconds: d.time, escaped: left <= 0 };
    }
  }
  throw new Error('the demo never ended');
}

describe('demo slice', () => {
  it('always ends between 5 and 10 minutes, for any riding speed', () => {
    const b = new DemoDirector(DEMO_CONFIG).bounds(TOP_SPEED);
    expect(b.min).toBeGreaterThanOrEqual(300);
    expect(b.max).toBeLessThanOrEqual(600 - 30); // room for a respawn and the ending itself
    for (const speed of [0, 3, 9, 14, TOP_SPEED]) {
      const r = ride(new DemoDirector(DEMO_CONFIG), speed);
      expect(r.seconds).toBeGreaterThanOrEqual(300);
      expect(r.seconds).toBeLessThanOrEqual(600);
      expect(r.seen).toEqual(DEMO_CONFIG.checkpoints.map((c) => c.id));
    }
  });

  it('fits the capture cut into 60 to 90 seconds', () => {
    for (const speed of [0, 9, TOP_SPEED]) {
      const r = ride(new DemoDirector(DEMO_CONFIG, true), speed);
      expect(r.seconds).toBeGreaterThanOrEqual(60);
      expect(r.seconds).toBeLessThanOrEqual(90);
    }
  });

  it('holds checkpoints back while the rider is down, and keeps the clock running', () => {
    const d = new DemoDirector(DEMO_CONFIG);
    d.update(0.1);
    expect(d.update(100, 0, false)).toBeNull();
    expect(d.time).toBeCloseTo(100.1);
    expect(d.update(0.1)?.id).toBe('first_sighting');
  });

  it('eases off after deaths, but not without limit', () => {
    const d = new DemoDirector(DEMO_CONFIG);
    const base = d.creatureSpeed;
    d.deaths = 2;
    expect(d.creatureSpeed).toBeLessThan(base);
    d.deaths = 50;
    expect(d.creatureSpeed).toBeCloseTo(base * DEMO_CONFIG.easeFloor);
  });

  it('only accepts http(s) links from the environment', () => {
    expect(httpUrl('https://forms.example/x')).toBe('https://forms.example/x');
    for (const bad of ['javascript:alert(1)', 'forms.example', '', undefined]) expect(httpUrl(bad)).toBe('');
  });
});
