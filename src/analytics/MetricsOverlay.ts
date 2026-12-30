// ?debug=metrics: live session numbers plus JSON export. Press M to hide or show it.
import type { PlaytestMetrics } from './playtestMetrics';

const REFRESH_MS = 500;

export class MetricsOverlay {
  private root = document.createElement('aside');
  private body = document.createElement('pre');
  private note = document.createElement('p');
  private last = 0;

  constructor(private metrics: PlaytestMetrics, private info: { endpoint: string; feedbackUrl: string; excluded: boolean }) {
    this.root.id = 'metrics';
    this.root.setAttribute('data-ui', '');
    const bar = document.createElement('div');
    const btn = (label: string, run: () => void) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.addEventListener('click', run);
      bar.append(b);
      return b;
    };
    btn('Export JSON', () => this.download());
    btn('Copy JSON', () => void this.copy());
    let armed = 0;
    const clear = btn('Clear', () => {
      if (performance.now() - armed > 3000) {
        armed = performance.now();
        clear.textContent = 'Sure?';
        setTimeout(() => (clear.textContent = 'Clear'), 3000);
        return;
      }
      armed = 0;
      metrics.clear();
      clear.textContent = 'Clear';
      this.say('Stored sessions cleared.');
    });
    this.root.append(this.body, bar, this.note);
    document.getElementById('app')!.append(this.root);
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyM' && !e.repeat) this.root.classList.toggle('hidden');
    });
    this.say('M hides this panel. Pause (Esc) to free the mouse.');
  }

  private say(text: string) {
    this.note.textContent = text;
  }

  private download() {
    const url = URL.createObjectURL(new Blob([this.metrics.exportJson()], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `downhill-metrics-${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    this.say('Export started. If no file appears, use Copy JSON.');
  }

  private async copy() {
    try {
      await navigator.clipboard.writeText(this.metrics.exportJson());
      this.say('Copied to the clipboard.');
    } catch {
      this.say('The browser refused clipboard access. Use Export JSON.');
    }
  }

  update(now: number) {
    if (now - this.last < REFRESH_MS || this.root.classList.contains('hidden')) return;
    this.last = now;
    const s = this.metrics.live();
    const p = s.perf;
    const sum = this.metrics.summary();
    const sec = (ms: number | null) => (ms === null ? '-' : `${(ms / 1000).toFixed(1)} s`);
    this.body.textContent = [
      `THIS SESSION  ${s.mode} / ${s.status}${this.info.excluded ? '  (not recorded)' : ''}`,
      `time ${sec(s.durationMs)}   first action ${sec(s.firstInteractionMs)}`,
      `checkpoint ${s.lastCheckpoint ?? '-'}   ending ${s.ending ?? '-'}`,
      `fps ${p.avgFps} avg / ${p.low1Fps} 1% low   dropped ${p.droppedFrames} (${p.droppedPct}%)`,
      `ready in ${sec(s.load.readyMs)}   world ${s.load.worldBuildMs ?? '-'} ms   ${s.load.transferredKb} KB`,
      `${s.device} ${s.viewport.width}x${s.viewport.height} @${s.viewport.dpr}`,
      '',
      `THIS BROWSER  ${sum.demoCompleted}/${sum.demoSessions} demos finished (${sum.completionRatePct}%)`,
      ...sum.funnel.map((f) => `  ${f.label.padEnd(15)} ${String(f.reached).padStart(3)}  ${f.pct}%`),
      '',
      `endpoint: ${this.info.endpoint ? 'on' : 'off (localStorage only)'}`,
      `feedback link: ${this.info.feedbackUrl ? 'set' : 'not set'}`,
    ].join('\n');
  }
}
