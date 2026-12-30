// Lightweight playtest metrics. Stored in this browser's localStorage; also POSTed to an endpoint if
// one is configured. No cookies, names, IPs, user agents or ids that follow a player between sessions.

export type MetricName =
  | 'session_started'
  | 'first_interaction'
  | 'milestone_reached'
  | 'session_completed'
  | 'early_exit'
  | 'session_resumed';

export type Props = Record<string, string | number | boolean | null>;

export interface MetricEvent {
  name: MetricName;
  /** ISO timestamp. */
  at: string;
  /** Milliseconds since this session started. */
  tMs: number;
  props: Props;
}

export type SessionMode = 'menu' | 'demo' | 'endless';

export interface PerfSummary {
  frames: number;
  seconds: number;
  avgFps: number;
  /** 99% of frames were at least this fast. */
  low1Fps: number;
  p99FrameMs: number;
  worstFrameMs: number;
  /** 60 Hz refreshes missed, and as a share of those available. */
  droppedFrames: number;
  droppedPct: number;
}

export interface LoadStats {
  /** Navigation start to playable title screen. */
  readyMs: number;
  /** Generating the opening forest when Play is pressed. */
  worldBuildMs: number | null;
  /** Bytes over the network for the page and its files; 0 when served from cache. */
  transferredKb: number;
}

export interface SessionRecord {
  schema: 1;
  id: string;
  startedAt: string;
  mode: SessionMode;
  /** True for a second run in the same page visit (its load and first-interaction times are not meaningful). */
  replay: boolean;
  debug: boolean;
  device: 'desktop' | 'mobile';
  viewport: { width: number; height: number; dpr: number };
  load: LoadStats;
  status: 'active' | 'completed' | 'exited';
  lastCheckpoint: string | null;
  ending: string | null;
  durationMs: number;
  firstInteractionMs: number | null;
  perf: PerfSummary;
  events: MetricEvent[];
}

const TARGET_MS = 1000 / 60;
const BUCKET_MS = 0.5;
const BUCKETS = 500; // up to 250 ms; slower frames land in the last bucket

/** Frame pacing during play, kept as a histogram so it costs nothing per frame. */
export class PerfTracker {
  private hist = new Uint32Array(BUCKETS);
  private frames = 0;
  private totalMs = 0;
  private dropped = 0;
  private worst = 0;

  frame(ms: number) {
    if (!(ms > 0)) return;
    this.frames++;
    this.totalMs += ms;
    this.worst = Math.max(this.worst, ms);
    this.dropped += Math.max(0, Math.round(ms / TARGET_MS) - 1);
    this.hist[Math.min(BUCKETS - 1, Math.floor(ms / BUCKET_MS))]++;
  }

  summary(): PerfSummary {
    const r = (n: number) => Math.round(n * 10) / 10;
    let p99 = 0;
    let seen = 0;
    for (let i = 0; i < BUCKETS && this.frames; i++) {
      seen += this.hist[i];
      if (seen >= this.frames * 0.99) {
        p99 = i === BUCKETS - 1 ? this.worst : Math.min(this.worst, (i + 1) * BUCKET_MS);
        break;
      }
    }
    const slots = this.totalMs / TARGET_MS;
    return {
      frames: this.frames,
      seconds: r(this.totalMs / 1000),
      avgFps: this.totalMs ? r((this.frames * 1000) / this.totalMs) : 0,
      low1Fps: p99 ? r(1000 / p99) : 0,
      p99FrameMs: r(p99),
      worstFrameMs: r(this.worst),
      droppedFrames: this.dropped,
      droppedPct: slots ? r(Math.min(100, (this.dropped / slots) * 100)) : 0,
    };
  }
}

export interface MetricsOptions {
  endpoint?: string;
  /** Capture takes and bot runs: shown live, but never stored, sent or counted. */
  excluded?: boolean;
  debug?: boolean;
  device: 'desktop' | 'mobile';
  viewport: () => { width: number; height: number; dpr: number };
  checkpoints: { id: string; label: string }[];
  transferredKb?: number;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  /** Monotonic ms since navigation start. */
  now?: () => number;
  send?: (url: string, body: string) => void;
}

const KEY = 'downhill.metrics.v1';
const MAX_SESSIONS = 200;
const AUTOSAVE_MS = 10_000;

/** text/plain keeps this a "simple" request: no CORS preflight, and sendBeacon survives the tab closing. */
function beacon(url: string, body: string) {
  const blob = new Blob([body], { type: 'text/plain;charset=UTF-8' });
  try {
    if (navigator.sendBeacon?.(url, blob)) return;
  } catch {
    /* fall through */
  }
  void fetch(url, { method: 'POST', body, keepalive: true, mode: 'no-cors', credentials: 'omit' }).catch(() => {});
}

function defaultStorage(): MetricsOptions['storage'] {
  try {
    return localStorage;
  } catch {
    return null; // blocked in some private modes and sandboxes
  }
}

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
};
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : 0);

export class PlaytestMetrics {
  current!: SessionRecord;
  private perf = new PerfTracker();
  private t0 = 0;
  private lastSave = 0;
  private exitedByHide = false;
  private storage: MetricsOptions['storage'];
  private now: () => number;
  private send: (url: string, body: string) => void;

  constructor(private o: MetricsOptions) {
    this.storage = o.storage === undefined ? defaultStorage() : o.storage;
    this.now = o.now ?? (() => performance.now());
    this.send = o.send ?? beacon;
    this.startSession(false);
  }

  private startSession(replay: boolean) {
    this.t0 = this.now();
    this.perf = new PerfTracker();
    this.exitedByHide = false;
    this.current = {
      schema: 1,
      id: Math.random().toString(36).slice(2, 10) + Date.now().toString(36), // random per session, never reused
      startedAt: new Date().toISOString(),
      mode: 'menu',
      replay,
      debug: !!this.o.debug,
      device: this.o.device,
      viewport: this.o.viewport(),
      load: { readyMs: Math.round(replay ? 0 : this.t0), worldBuildMs: null, transferredKb: this.o.transferredKb ?? 0 },
      status: 'active',
      lastCheckpoint: null,
      ending: null,
      durationMs: 0,
      firstInteractionMs: null,
      perf: this.perf.summary(),
      events: [],
    };
    const v = this.current.viewport;
    this.track('session_started', { device: this.o.device, width: v.width, height: v.height, replay, readyMs: this.current.load.readyMs });
  }

  /** Call when a run begins. A second run in the same visit becomes its own session. */
  beginRun(mode: 'demo' | 'endless') {
    if (this.current.mode !== 'menu') {
      this.abandon('restarted');
      this.startSession(true);
    }
    this.current.mode = mode;
    this.save();
  }

  worldBuilt(ms: number) {
    this.current.load.worldBuildMs = Math.round(ms);
  }

  /** First tap, click or key press of the visit. Measured from navigation start, so it includes loading. */
  interaction(kind: string) {
    const s = this.current;
    if (s.firstInteractionMs !== null || s.replay) return;
    s.firstInteractionMs = Math.round(this.now());
    this.track('first_interaction', { kind, sinceNavigationMs: s.firstInteractionMs, sinceReadyMs: Math.round(this.now() - this.t0) });
  }

  milestone(id: string, label: string, props: Props = {}) {
    this.current.lastCheckpoint = id;
    this.track('milestone_reached', { id, label, ...props });
  }

  complete(ending: string, props: Props = {}) {
    const s = this.current;
    if (s.status !== 'active') return;
    s.status = 'completed';
    s.ending = ending;
    this.track('session_completed', { ending, durationMs: this.elapsed(), ...props });
  }

  /** Left a run without finishing it. */
  abandon(reason: string) {
    const s = this.current;
    if (s.status !== 'active') return;
    s.status = 'exited';
    this.track('early_exit', { reason, lastCheckpoint: s.lastCheckpoint });
  }

  /** Tab hidden or closing: browsers give no later chance, so assume they left until they come back. */
  hidden() {
    if (this.current.status !== 'active') return;
    this.abandon('tab_hidden');
    this.exitedByHide = true;
  }

  visible() {
    if (!this.exitedByHide) return;
    this.exitedByHide = false;
    this.current.status = 'active';
    this.track('session_resumed', {});
  }

  frame(ms: number) {
    this.perf.frame(ms);
    if (this.now() - this.lastSave > AUTOSAVE_MS) this.save();
  }

  elapsed() {
    return Math.round(this.now() - this.t0);
  }

  private track(name: MetricName, props: Props) {
    const s = this.current;
    const ev: MetricEvent = { name, at: new Date().toISOString(), tMs: this.elapsed(), props };
    s.events.push(ev);
    this.save();
    if (!this.o.endpoint || this.o.excluded) return;
    const final = name === 'session_completed' || name === 'early_exit';
    const { events: _events, ...rest } = s;
    this.send(this.o.endpoint, JSON.stringify({ game: 'DOWNHILL', sessionId: s.id, mode: s.mode, event: ev, ...(final ? { session: rest } : {}) }));
  }

  /** Latest numbers for the session in progress. */
  live(): SessionRecord {
    if (this.current.status === 'active') {
      this.current.durationMs = this.elapsed();
      this.current.perf = this.perf.summary();
    }
    return this.current;
  }

  private save() {
    this.lastSave = this.now();
    const s = this.current;
    s.durationMs = this.elapsed();
    s.perf = this.perf.summary();
    if (this.o.excluded) return;
    const all = this.sessions().filter((x) => x.id !== s.id); // re-read: another tab may have written
    all.push(s);
    try {
      this.storage?.setItem(KEY, JSON.stringify(all.slice(-MAX_SESSIONS)));
    } catch {
      /* full or blocked: the live session still works */
    }
  }

  /** Every session stored in this browser. */
  sessions(): SessionRecord[] {
    try {
      const raw = JSON.parse(this.storage?.getItem(KEY) || '[]');
      return Array.isArray(raw) ? raw.filter((s) => s?.schema === 1) : [];
    } catch {
      return [];
    }
  }

  clear() {
    try {
      this.storage?.removeItem(KEY);
    } catch {
      /* ignore */
    }
  }

  summary() {
    const all = this.sessions();
    const demo = all.filter((s) => s.mode === 'demo');
    const done = demo.filter((s) => s.status === 'completed');
    const endings: Record<string, number> = {};
    for (const s of done) endings[s.ending ?? 'unknown'] = (endings[s.ending ?? 'unknown'] ?? 0) + 1;
    const exitsAfter: Record<string, number> = {};
    for (const s of demo.filter((x) => x.status === 'exited')) exitsAfter[s.lastCheckpoint ?? 'none'] = (exitsAfter[s.lastCheckpoint ?? 'none'] ?? 0) + 1;
    const reached = (id: string) => demo.filter((s) => s.events.some((e) => e.name === 'milestone_reached' && e.props.id === id)).length;
    const played = demo.filter((s) => s.perf.frames > 0);
    const seconds = played.reduce((a, s) => a + s.perf.seconds, 0);
    const frames = played.reduce((a, s) => a + s.perf.frames, 0);
    const first = demo.filter((s) => !s.replay);
    return {
      loadedButNeverPlayed: all.filter((s) => s.mode === 'menu' && !s.debug).length,
      demoSessions: demo.length,
      demoReplays: demo.filter((s) => s.replay).length,
      demoCompleted: done.length,
      completionRatePct: pct(done.length, demo.length),
      devices: { desktop: demo.filter((s) => s.device === 'desktop').length, mobile: demo.filter((s) => s.device === 'mobile').length },
      endings,
      medianFirstInteractionMs: median(first.flatMap((s) => (s.firstInteractionMs === null ? [] : [s.firstInteractionMs]))),
      medianCompletedDurationMs: median(done.map((s) => s.durationMs)),
      funnel: this.o.checkpoints.map((c) => ({ id: c.id, label: c.label, reached: reached(c.id), pct: pct(reached(c.id), demo.length) })),
      exitsAfter,
      performance: {
        avgFps: seconds ? Math.round((frames / seconds) * 10) / 10 : null,
        medianLow1Fps: median(played.map((s) => s.perf.low1Fps)),
        droppedPct: pct(played.reduce((a, s) => a + s.perf.droppedFrames, 0), seconds * 60),
        medianReadyMs: median(first.map((s) => s.load.readyMs)),
        medianTransferredKb: median(first.map((s) => s.load.transferredKb).filter((k) => k > 0)),
      },
    };
  }

  exportJson(): string {
    this.live();
    return JSON.stringify(
      {
        game: 'DOWNHILL',
        generatedAt: new Date().toISOString(),
        scope: 'Demo sessions recorded in this browser only. Bot runs and capture takes are never recorded.',
        summary: this.summary(),
        sessions: this.sessions(),
      },
      null,
      2,
    );
  }
}
