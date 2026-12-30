import { describe, expect, it } from 'vitest';
import { MetricsOptions, PerfTracker, PlaytestMetrics } from '../src/analytics/playtestMetrics';

function setup(over: Partial<MetricsOptions> = {}) {
  const store = new Map<string, string>();
  const sent: any[] = [];
  const clock = { t: 800 };
  const m = new PlaytestMetrics({
    device: 'desktop',
    viewport: () => ({ width: 1280, height: 720, dpr: 1 }),
    checkpoints: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
    endpoint: 'https://example.test/m',
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) },
    now: () => clock.t,
    send: (_u, body) => sent.push(JSON.parse(body)),
    ...over,
  });
  return { m, store, sent, clock, names: () => m.current.events.map((e) => e.name) };
}

describe('playtest metrics', () => {
  it('records a finished session from load to ending', () => {
    const { m, sent, clock, names } = setup();
    clock.t = 3000;
    m.interaction('pointer');
    m.interaction('pointer');
    m.beginRun('demo');
    m.milestone('a', 'A');
    m.milestone('b', 'B');
    clock.t = 400_800;
    m.complete('escaped', { deaths: 1 });
    m.hidden(); // leaving after the end is not an early exit
    expect(names()).toEqual(['session_started', 'first_interaction', 'milestone_reached', 'milestone_reached', 'session_completed']);
    const s = m.summary();
    expect(s).toMatchObject({ demoSessions: 1, demoCompleted: 1, completionRatePct: 100, endings: { escaped: 1 }, medianFirstInteractionMs: 3000, medianCompletedDurationMs: 400_000 });
    expect(sent.at(-1).session).toMatchObject({ status: 'completed', ending: 'escaped', durationMs: 400_000 });
  });

  it('reports the last checkpoint on an early exit, and undoes it if the player returns', () => {
    const { m, sent } = setup();
    m.beginRun('demo');
    m.milestone('a', 'A');
    m.hidden();
    m.hidden(); // visibilitychange and pagehide both fire on close
    expect(sent.filter((e) => e.event.name === 'early_exit')).toHaveLength(1);
    expect(sent.at(-1).event.props).toEqual({ reason: 'tab_hidden', lastCheckpoint: 'a' });
    expect(m.summary().exitsAfter).toEqual({ a: 1 });
    m.visible();
    expect(m.current.status).toBe('active');
    m.complete('taken');
    expect(m.summary()).toMatchObject({ demoCompleted: 1, exitsAfter: {} });
  });

  it('counts a replay as its own session without skewing first-interaction times', () => {
    const { m } = setup();
    m.interaction('key');
    m.beginRun('demo');
    m.complete('taken');
    m.beginRun('demo');
    m.interaction('key');
    expect(m.summary()).toMatchObject({ demoSessions: 2, demoReplays: 1, demoCompleted: 1, medianFirstInteractionMs: 800 });
  });

  it('never stores or sends bot runs and capture takes', () => {
    const { m, store, sent } = setup({ excluded: true });
    m.beginRun('demo');
    m.complete('escaped');
    expect(store.size).toBe(0);
    expect(sent).toHaveLength(0);
    expect(m.live().ending).toBe('escaped');
  });

  it('survives missing, broken or full storage', () => {
    const { m } = setup({ storage: null });
    m.beginRun('demo');
    expect(m.sessions()).toEqual([]);
    const boom = () => { throw new Error('quota'); };
    const b = setup({ storage: { getItem: () => '{oops', setItem: boom, removeItem: boom } });
    expect(() => { b.m.beginRun('demo'); b.m.clear(); b.m.exportJson(); }).not.toThrow();
  });
});

describe('frame pacing', () => {
  it('reads a steady 60 fps as clean', () => {
    const p = new PerfTracker();
    for (let i = 0; i < 600; i++) p.frame(1000 / 60);
    expect(p.summary()).toMatchObject({ avgFps: 60, droppedFrames: 0, droppedPct: 0 });
  });

  it('counts missed refreshes and exposes stutter that the average hides', () => {
    const p = new PerfTracker();
    for (let i = 0; i < 980; i++) p.frame(1000 / 60);
    for (let i = 0; i < 20; i++) p.frame(100);
    const s = p.summary();
    expect(s.droppedFrames).toBe(20 * 5);
    expect(s.worstFrameMs).toBe(100);
    expect(s.avgFps).toBeGreaterThan(50);
    expect(s.low1Fps).toBeLessThan(11);
  });
});
