// Game orchestration: run state, rhythm -> speed, creature pursuit, camera, HUD.
import * as THREE from 'three';
import { AudioEngine } from '../audio/AudioEngine';
import { clamp, dailySeedString, lerp, randomSeedString, seedFromString } from '../core/rng';
import { Input } from './Input';
import { CreatureModel, RiderModel } from './Models';
import { ASSIST_WINDOWS, DEFAULT_WINDOWS, JudgeResult, RhythmJudge, Side } from './Rhythm';
import { loadBest, loadSettings, saveBest, saveSettings, Settings } from './Settings';
import { Track } from './Track';
import { World } from './World';

type State = 'title' | 'playing' | 'paused' | 'dying' | 'dead';
type BotMode = 'perfect' | 'sloppy' | 'idle' | 'laggy' | null;

// ---- tuning ----
const START_BPM = 60; // one pedal stroke per second
const MAX_BPM = 100;
const BPM_STEP_EVERY_M = 400; // +4 BPM per 400 m
const DRAG = 0.008; // quadratic air/rolling drag
const ROLL = 0.3; // constant rolling resistance (m/s^2)
const GRAVITY_K = 9.8 * 0.5; // fraction of gravity that converts to forward accel on the grade
const IMPULSE = { perfect: 1.5, good: 1.1, miss: -0.9, skipped: -0.2, stall: -2.0 };
const CREATURE_START = 50;
const CATCH_DIST = 8;
const CATCH_TIME = 1.5;
const COUNT_IN_BEATS = 4;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export class Game {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(65, 1, 0.1, 400);
  private hemi = new THREE.HemisphereLight(0x3a4660, 0x0b0d08, 1.2);
  private moon = new THREE.DirectionalLight(0x8090b0, 0.5);
  private fog = new THREE.FogExp2(0x1c222b, 0.03);
  private audio: AudioEngine | null = null;
  private judge: RhythmJudge;
  private input: Input;
  private settings: Settings = loadSettings();
  private track: Track;
  private world: World;
  private rider = new RiderModel();
  private creature = new CreatureModel();
  private ghost = new CreatureModel(); // glimpses in the fog ahead / to the side
  private sample = Track.newSample();
  private sample2 = Track.newSample();

  state: State = 'title';
  seedStr = '';
  private bot: BotMode = null;
  private botLastBeat = -1;
  private debugOn = false;

  // run state
  s = 0;
  v = 6;
  private pendingBoost = 0;
  creatureDist = CREATURE_START;
  creatureSpeed = 0;
  private catchTimer = 0;
  private runTime = 0;
  private flow = 0;
  private adrenalineT = 0;
  private combo = 0;
  private missStreak = 0;
  private counts = { perfect: 0, good: 0, miss: 0 };
  private offsets: number[] = [];
  private lastOffset = 0;
  /** Learned latency (s): drifts toward the player's average early/late so device lag is compensated automatically. */
  private autoOffset = 0;
  private totalOffset() {
    return this.settings.offsetMs / 1000 + this.autoOffset;
  }
  private shake = 0;
  private wobble = 0;
  private strokes = 0;
  private dyingT = 0;
  private nextGlimpse = 12;
  private glimpseT = 0;
  private nextSnap = 3;
  private nextHeart = 0;
  private lungeState: 'none' | 'silent' | 'lunge' = 'none';
  private lungeT = 0;
  private nextLunge = 25;
  private judgeTimer = 0;
  private stutter = 0;
  private fps = 60;
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private basis = new THREE.Matrix4();
  private lastFrame = performance.now();

  private el = {
    hud: $('hud'), dist: $('dist'), speed: $('speed'), cdist: $('cdist'), judge: $('judge'), countdown: $('countdown'),
    markerL: $('markerL'), markerR: $('markerR'), flowBar: $('flowBar'), combo: $('combo'), vignette: $('vignette'),
    flash: $('flash'), debug: $('debug'), black: $('black'), title: $('titleScreen'), pause: $('pauseScreen'),
    dead: $('deadScreen'), deadStats: $('deadStats'), calib: $('calib'), seedInfo: $('seedInfo'), lookBtn: $('lookBtn'),
  };

  constructor(canvas: HTMLCanvasElement) {
    const params = new URLSearchParams(location.search);
    this.bot = (params.get('bot') as BotMode) || null;
    this.debugOn = params.has('debug');
    this.seedStr = params.get('seed') || randomSeedString();

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: window.devicePixelRatio < 2, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.scene.fog = this.fog;
    this.scene.background = new THREE.Color(this.fog.color);
    this.scene.add(this.hemi, this.moon, this.rider.root, this.creature.root, this.ghost.root);
    this.moon.position.set(-30, 60, -20);
    this.ghost.root.visible = false;

    this.track = new Track(seedFromString(this.seedStr));
    this.world = new World(this.track);
    this.scene.add(this.world.root);
    this.world.prime(0);

    this.judge = new RhythmJudge(() => this.audio?.conductor.beats ?? []);
    this.input = new Input(document.getElementById('app')!, {
      pedal: (side, t) => this.onPedal(side, t),
      pause: () => (this.state === 'playing' ? this.pauseGame() : this.state === 'paused' ? this.resume() : undefined),
      confirm: () => {
        if (this.state === 'title') this.startRun(this.seedStr);
        else if (this.state === 'dead') this.startRun(this.seedStr);
        else if (this.state === 'paused') this.resume();
      },
      toggleDebug: () => (this.debugOn = !this.debugOn),
    });
    this.input.bindLookBackButton(this.el.lookBtn);
    this.bindUi();
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'playing') this.pauseGame();
    });
    this.resize();
    this.placeIdleCamera();
    (window as any).__game = this; // for automated tests and console tinkering
    requestAnimationFrame(() => this.frame());
  }

  // ---------------- UI ----------------
  private bindUi() {
    const s = this.settings;
    const chk = (id: string, key: 'assist' | 'beatGuide' | 'showDistance' | 'haptics') => {
      const el = $<HTMLInputElement>(id);
      el.checked = s[key];
      el.addEventListener('change', () => { s[key] = el.checked; saveSettings(s); });
    };
    chk('optAssist', 'assist');
    chk('optGuide', 'beatGuide');
    chk('optDist', 'showDistance');
    chk('optHaptics', 'haptics');
    const off = $<HTMLInputElement>('optOffset');
    const offVal = $('optOffsetVal');
    const syncOff = () => { off.value = String(s.offsetMs); offVal.textContent = String(s.offsetMs); };
    syncOff();
    off.addEventListener('input', () => { s.offsetMs = Number(off.value); syncOff(); saveSettings(s); });
    this.syncOffsetUi = syncOff;

    $('btnRide').addEventListener('click', () => this.startRun(new URLSearchParams(location.search).get('seed') || randomSeedString()));
    $('btnDaily').addEventListener('click', () => this.startRun(dailySeedString()));
    $('btnResume').addEventListener('click', () => this.resume());
    $('btnQuit').addEventListener('click', () => this.toTitle());
    $('btnRetry').addEventListener('click', () => this.startRun(this.seedStr));
    $('btnNew').addEventListener('click', () => this.startRun(randomSeedString()));
    $('btnMenu').addEventListener('click', () => this.toTitle());
    $('pauseBtn').addEventListener('click', (e) => { e.stopPropagation(); this.pauseGame(); });
    this.el.seedInfo.textContent = `Best: ${loadBest()} m`;
  }
  private syncOffsetUi = () => {};

  private show(screen: 'title' | 'pause' | 'dead' | null) {
    this.el.title.classList.toggle('hidden', screen !== 'title');
    this.el.pause.classList.toggle('hidden', screen !== 'pause');
    this.el.dead.classList.toggle('hidden', screen !== 'dead');
  }

  private toTitle() {
    this.audio?.stopRun();
    this.audio?.cut();
    this.state = 'title';
    this.el.hud.classList.add('hidden');
    this.el.black.classList.add('hidden');
    this.el.seedInfo.textContent = `Best: ${loadBest()} m`;
    this.show('title');
  }

  // ---------------- run lifecycle ----------------
  async startRun(seedStr: string) {
    if (!this.audio) this.audio = new AudioEngine();
    await this.audio.unlock();
    this.audio.fadeIn();
    this.seedStr = seedStr;
    this.track = new Track(seedFromString(seedStr));
    this.world.reset(this.track);
    this.world.prime(0);
    this.s = 0;
    this.v = 6;
    this.pendingBoost = 0;
    this.creatureDist = CREATURE_START;
    this.catchTimer = 0;
    this.runTime = 0;
    this.flow = 0;
    this.adrenalineT = 0;
    this.combo = 0;
    this.missStreak = 0;
    this.counts = { perfect: 0, good: 0, miss: 0 };
    this.offsets = [];
    this.shake = 0;
    this.wobble = 0;
    this.strokes = 0;
    this.nextGlimpse = 14;
    this.nextSnap = 2;
    this.nextLunge = 25;
    this.lungeState = 'none';
    this.botLastBeat = -1;
    this.creature.reach = 0;
    this.ghost.root.visible = false;
    this.judge.windows = this.settings.assist ? { ...ASSIST_WINDOWS } : { ...DEFAULT_WINDOWS };
    this.judge.reset(COUNT_IN_BEATS);
    this.audio.creatureSilenced = false;
    this.audio.adrenaline = false;
    this.audio.conductor.targetBpm = START_BPM;
    this.audio.startRun(START_BPM);
    this.state = 'playing';
    this.show(null);
    this.el.hud.classList.remove('hidden');
    this.el.black.classList.add('hidden');
    this.snapCamera();
  }

  private pauseGame() {
    if (this.state !== 'playing' || !this.audio) return;
    this.state = 'paused';
    this.audio.ctx.suspend(); // freezes the audio clock, so beats stay in sync on resume
    this.show('pause');
  }

  private async resume() {
    if (this.state !== 'paused' || !this.audio) return;
    await this.audio.ctx.resume();
    this.state = 'playing';
    this.show(null);
  }

  private die() {
    if (!this.audio) return;
    this.state = 'dying';
    this.dyingT = 0;
    this.audio.roar(1);
    this.creature.reach = 1;
  }

  private finishDeath() {
    if (!this.audio) return;
    this.audio.cut();
    this.state = 'dead';
    this.el.black.classList.remove('hidden');
    this.el.hud.classList.add('hidden');
    if (Math.abs(this.autoOffset) > 0.005) {
      this.settings.offsetMs = clamp(Math.round(this.settings.offsetMs + this.autoOffset * 1000), -300, 300);
      this.autoOffset = 0;
      saveSettings(this.settings);
      this.syncOffsetUi();
    }
    const best = loadBest();
    const isBest = this.s > best;
    if (isBest) saveBest(this.s);
    const hits = this.counts.perfect + this.counts.good + this.counts.miss;
    const pct = hits ? Math.round((this.counts.perfect / hits) * 100) : 0;
    this.el.deadStats.innerHTML =
      `<div><b>${Math.floor(this.s)} m</b> in ${this.runTime.toFixed(1)} s ${isBest ? '<span class="red">NEW BEST</span>' : `(best ${best} m)`}</div>` +
      `<div>Perfect ${this.counts.perfect} &middot; Good ${this.counts.good} &middot; Miss ${this.counts.miss} &middot; ${pct}% perfect</div>` +
      `<div class="small">Seed: ${this.seedStr}</div>`;
    const recent = this.offsets.slice(-40);
    this.el.calib.innerHTML = '';
    if (recent.length >= 12) {
      const sorted = [...recent].sort((a, b) => a - b);
      const med = Math.round(sorted[Math.floor(sorted.length / 2)]);
      if (Math.abs(med) >= 10) {
        this.el.calib.innerHTML = `Your hits were on average ${Math.abs(med)} ms ${med > 0 ? 'late' : 'early'}. <button data-ui id="btnCal">Calibrate</button>`;
        $('btnCal').addEventListener('click', () => {
          this.settings.offsetMs = clamp(this.settings.offsetMs - med, -200, 200);
          saveSettings(this.settings);
          this.syncOffsetUi();
          this.el.calib.textContent = `Offset set to ${this.settings.offsetMs} ms.`;
        });
      } else this.el.calib.textContent = `Timing looks calibrated (median ${med} ms).`;
    }
    setTimeout(() => this.state === 'dead' && this.show('dead'), 1200);
  }

  // ---------------- rhythm ----------------
  private onPedal(side: Side, perfMs: number) {
    if (this.state === 'title' || this.state === 'dead') return;
    if (this.state !== 'playing' || !this.audio) return;
    const t = this.audio.heardTime(perfMs) - this.settings.offsetMs / 1000;
    this.applyJudgment(this.judge.tap(side, t));
  }

  private applyJudgment(r: JudgeResult) {
    if (!this.audio) return;
    const adren = this.adrenalineT > 0;
    if ((r.reason === 'hit' || r.reason === 'early' || r.reason === 'late') && Math.abs(r.offsetMs) < 400) {
      this.autoOffset = clamp(this.autoOffset + (r.offsetMs / 1000) * 0.3, -0.4, 0.4);
    }
    const marker = r.side === 'L' ? this.el.markerL : r.side === 'R' ? this.el.markerR : null;
    if (r.judgment === 'miss' && adren && r.reason === 'skipped' && r.beatIndex % 2 === 1) {
      return; // Adrenaline allows half-time pedalling: odd skipped beats are free
    }
    if (r.judgment !== 'miss') {
      this.strokes++;
      this.combo++;
      this.missStreak = 0;
      this.offsets.push(r.offsetMs);
      this.lastOffset = r.offsetMs;
      const perfect = r.judgment === 'perfect';
      this.counts[r.judgment]++;
      this.pendingBoost += perfect ? IMPULSE.perfect * (1 + 0.3 * this.flow) * (adren ? 1.25 : 1) : IMPULSE.good;
      this.flow = clamp(this.flow + (perfect ? 0.07 : 0.02), 0, 1);
      this.audio.pedalClick(perfect);
      this.flashJudge(perfect ? 'PERFECT' : 'GOOD', r.judgment);
      if (perfect) this.pulse('rgba(190,230,255,0.10)');
      marker?.classList.add('hit');
      if (this.settings.haptics) navigator.vibrate?.(perfect ? 12 : 6);
      if (this.flow >= 1 && !adren) this.triggerAdrenaline();
    } else {
      this.counts.miss++;
      this.combo = 0;
      this.missStreak++;
      this.flow = clamp(this.flow - (r.reason === 'skipped' ? 0.12 : 0.25), 0, 1);
      this.pendingBoost += r.reason === 'skipped' ? IMPULSE.skipped : IMPULSE.miss;
      if (r.reason !== 'skipped') {
        this.strokes++;
        this.wobble = 1;
        this.shake = Math.max(this.shake, 0.35);
        this.audio.chainClunk();
        if (this.settings.haptics) navigator.vibrate?.(50);
        marker?.classList.add('bad');
      }
      this.stutter = 0.3;
      if (this.missStreak === 3) {
        this.pendingBoost += IMPULSE.stall;
        this.flashJudge('STALL', 'stall');
        this.audio.roar(0.6 + this.audio.tension * 0.4);
        this.shake = 0.6;
      } else {
        this.flashJudge(r.reason === 'same-side' ? 'SAME FOOT' : r.reason === 'skipped' ? 'MISS' : r.reason === 'early' ? 'EARLY' : r.reason === 'late' ? 'LATE' : 'MISS', 'miss');
        if (r.reason !== 'skipped' && this.audio.tension > 0.3 && Math.random() < 0.5) this.audio.roar(this.audio.tension * 0.6);
      }
      this.pulse('rgba(160,10,0,0.22)');
    }
    if (marker) setTimeout(() => marker.classList.remove('hit', 'bad'), 120);
  }

  private triggerAdrenaline() {
    this.adrenalineT = 6;
    this.flow = 0;
    this.flashJudge('ADRENALINE', 'adrenaline');
    if (this.audio) this.audio.adrenaline = true;
  }

  private flashJudge(text: string, cls: string) {
    const j = this.el.judge;
    j.textContent = text;
    j.className = cls;
    j.style.transition = 'none';
    j.style.opacity = '1';
    this.judgeTimer = cls === 'adrenaline' || cls === 'stall' ? 1.0 : 0.35;
  }

  private pulse(color: string) {
    const f = this.el.flash;
    f.style.transition = 'none';
    f.style.background = color;
    f.style.opacity = '1';
    requestAnimationFrame(() => { f.style.transition = 'opacity 0.25s'; f.style.opacity = '0'; });
  }

  // ---------------- main loop ----------------
  private frame() {
    requestAnimationFrame(() => this.frame());
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.fps = lerp(this.fps, 1 / Math.max(dt, 1e-3), 0.05);
    this.input.pollGamepads();

    if (this.state === 'playing') this.updatePlaying(dt);
    else if (this.state === 'dying') this.updateDying(dt);
    else if (this.state === 'title') this.updateAttract(dt);

    this.updateHud(dt);
    this.renderer.render(this.scene, this.camera);
  }

  private updatePlaying(dt: number) {
    const audio = this.audio!;
    audio.conductor.tick();
    const tNow = audio.heardTime(performance.now());
    this.runTime += dt;

    if (this.bot) this.runBot(tNow);
    for (const r of this.judge.update(tNow - this.totalOffset())) this.applyJudgment(r);

    // difficulty: tempo rises with distance (applied on the next bar line by the conductor)
    audio.conductor.targetBpm = Math.min(MAX_BPM, START_BPM + Math.floor(this.s / BPM_STEP_EVERY_M) * 4);

    // --- bike physics (arcade, along the spline) ---
    const tr = this.track.sample(this.s, this.sample);
    const release = this.pendingBoost * Math.min(1, dt * 8);
    this.pendingBoost -= release;
    const accel = GRAVITY_K * tr.grade - (ROLL + DRAG * this.v * this.v);
    this.v = Math.max(0, this.v + accel * dt + release);
    this.s += this.v * dt;
    this.world.update(this.s);

    // --- adrenaline ---
    if (this.adrenalineT > 0) {
      this.adrenalineT -= dt;
      if (this.adrenalineT <= 0) audio.adrenaline = false;
    }

    // --- creature pursuit (distance model, rubber-banded but always beatable by perfect play) ---
    const bpm = audio.conductor.bpm;
    const perfectCruise = Math.sqrt(Math.max(0, (IMPULSE.perfect * 1.15 * (bpm / 60) + GRAVITY_K * 0.1 - ROLL) / DRAG));
    const aggression = lerp(7, 10, clamp(this.runTime / 20, 0, 1)) + this.runTime * 0.012;
    let cs = Math.min(aggression, perfectCruise * 0.92);
    if (this.creatureDist > 70) cs += (this.creatureDist - 70) * 0.15;
    if (this.adrenalineT > 0) cs -= 4;
    this.updateLunge(dt);
    if (this.lungeState === 'silent') cs = Math.min(cs, this.v);
    if (this.lungeState === 'lunge') cs += 9;
    this.creatureSpeed = cs;
    this.creatureDist = clamp(this.creatureDist + (this.v - cs) * dt, 1, 95);

    if (this.creatureDist < CATCH_DIST) this.catchTimer += dt;
    else this.catchTimer = Math.max(0, this.catchTimer - dt * 0.5);
    if (this.catchTimer > CATCH_TIME) this.die();

    // --- audio mix ---
    const tension = clamp(1 - (this.creatureDist - CATCH_DIST) / 52, 0, 1);
    audio.tension = tension;
    audio.flow = this.flow;
    audio.updateMix(this.creatureDist, Math.sin(this.runTime * 0.8) * 4);
    this.updateCreatureEvents(dt, tension);

    // feedback decay
    this.shake = Math.max(0, this.shake - dt * 1.5);
    this.wobble = Math.max(0, this.wobble - dt * 2.5);
    this.stutter = Math.max(0, this.stutter - dt);

    this.updateLighting();
    this.placeRider(dt);
    this.placeCreature(dt);
    this.placeCamera(dt, this.input.lookBack);
  }

  private updateLunge(dt: number) {
    const audio = this.audio!;
    if (this.lungeState === 'none') {
      this.nextLunge -= dt;
      if (this.nextLunge <= 0 && this.creatureDist < 35) {
        this.lungeState = 'silent'; // silence is the warning
        this.lungeT = 2.2;
        audio.creatureSilenced = true;
      } else if (this.nextLunge <= 0) this.nextLunge = 5;
    } else {
      this.lungeT -= dt;
      if (this.lungeState === 'silent' && this.lungeT <= 0) {
        this.lungeState = 'lunge';
        this.lungeT = 0.9;
        audio.creatureSilenced = false;
        audio.roar(1);
        this.shake = 0.8;
      } else if (this.lungeState === 'lunge' && this.lungeT <= 0) {
        this.lungeState = 'none';
        this.nextLunge = 18 + Math.random() * 14;
      }
    }
  }

  private updateCreatureEvents(dt: number, tension: number) {
    const audio = this.audio!;
    const d = this.creatureDist;
    // far: only heard
    this.nextSnap -= dt;
    if (this.nextSnap <= 0) {
      if (d > 25) audio.woodSnap((Math.random() - 0.5) * 50, d * (0.7 + Math.random() * 0.4));
      this.nextSnap = d > 60 ? 2 + Math.random() * 4 : 3 + Math.random() * 6;
    }
    // mid: glimpses in the fog ahead or to the side
    this.nextGlimpse -= dt;
    if (this.glimpseT > 0) {
      this.glimpseT -= dt;
      if (this.glimpseT <= 0) this.ghost.root.visible = false;
    } else if (this.nextGlimpse <= 0 && d > 22 && d < 65) {
      this.nextGlimpse = 14 + Math.random() * 12;
      const ahead = 35 + Math.random() * 25;
      const side = (Math.random() < 0.5 ? -1 : 1) * (11 + Math.random() * 10);
      const gs = this.s + ahead;
      this.world.worldPoint(gs, side, this.ghost.root.position);
      const t = this.track.sample(gs, this.sample2);
      this.ghost.root.rotation.set(0, Math.atan2(-side * t.right.x, -side * t.right.z), 0);
      this.ghost.root.visible = true;
      this.glimpseT = 1.3;
      audio.whisper(side, -ahead);
    }
    if (this.ghost.root.visible) this.ghost.animate(4, dt);
    // close: heartbeat
    if (tension > 0.45) {
      this.nextHeart -= dt;
      if (this.nextHeart <= 0) {
        audio.heartbeat(0.25 + tension * 0.6);
        this.nextHeart = lerp(1.0, 0.45, tension);
      }
    }
  }

  private updateDying(dt: number) {
    this.dyingT += dt;
    this.creatureDist = Math.max(1.2, this.creatureDist - dt * 20);
    this.placeRider(dt);
    this.placeCreature(dt);
    this.placeCamera(dt, true);
    this.shake = 0.5;
    if (this.dyingT > 0.85) this.finishDeath();
  }

  private updateAttract(dt: number) {
    // title screen: slow drift down the trail
    this.s += dt * 4;
    this.v = 4;
    this.world.update(this.s);
    this.updateLighting();
    this.placeRider(dt);
    this.creature.root.visible = false;
    this.placeCamera(dt, false);
  }

  /** Test helper: taps every beat with a chosen accuracy. Lets CI verify the loop without a human. */
  private runBot(tNow: number) {
    if (this.bot === 'idle' || !this.audio) return;
    const b = this.audio.conductor.upcoming(tNow - 0.02);
    if (!b || b.index < COUNT_IN_BEATS || b.index === this.botLastBeat) return;
    if (tNow >= b.time - 0.004) {
      this.botLastBeat = b.index;
      if (this.bot === 'sloppy' && Math.random() < 0.45) return; // skip almost half the beats
      const err = this.bot === 'laggy' ? 0.17 + this.totalOffset() * -1 + (Math.random() - 0.5) * 0.03 : this.bot === 'sloppy' ? (Math.random() - 0.5) * 0.18 : (Math.random() - 0.5) * 0.02;
      this.applyJudgment(this.judge.tap(this.judge.expectedSide, b.time + err));
    }
  }

  // ---------------- placement ----------------
  private updateLighting() {
    // biome-lite progression: dusk -> fog -> night as distance grows
    const k = clamp(this.s / 3000, 0, 1);
    const dusk = new THREE.Color(0x26303d);
    const night = new THREE.Color(0x06080b);
    this.fog.color.copy(dusk).lerp(night, k);
    (this.scene.background as THREE.Color).copy(this.fog.color);
    const tension = this.audio?.tension ?? 0;
    this.fog.density = lerp(0.028, 0.036, k) + tension * 0.008;
    this.hemi.intensity = lerp(1.4, 0.35, k);
    this.moon.intensity = lerp(0.6, 0.1, k);
  }

  private placeRider(dt: number) {
    const tr = this.track.sample(this.s, this.sample);
    const sway = Math.sin(this.s * 0.05) * 0.35 + Math.sin(this.wobble * 20) * this.wobble * 0.3;
    const p = this.tmp.copy(tr.pos).addScaledVector(tr.right, sway);
    p.y = tr.pos.y + this.track.lateralHeight(this.s, sway);
    this.rider.root.position.copy(p);
    const fwd = this.tmp2.set(tr.fwd.x, -tr.grade, tr.fwd.z).normalize();
    const up = new THREE.Vector3(0, 1, 0);
    const x = new THREE.Vector3().crossVectors(up, fwd).normalize();
    const y = new THREE.Vector3().crossVectors(fwd, x);
    this.basis.makeBasis(x, y, fwd);
    this.rider.root.quaternion.setFromRotationMatrix(this.basis);
    const lean = clamp(Math.atan((this.v * this.v * tr.curvature) / 9.8) * 0.8, -0.6, 0.6);
    this.rider.lean.rotation.z = lerp(this.rider.lean.rotation.z, lean + Math.sin(this.runTime * 25) * this.wobble * 0.15, Math.min(1, dt * 6));
    const target = this.strokes * Math.PI;
    this.rider.crank = lerp(this.rider.crank, target, Math.min(1, dt * 10));
    if (this.state === 'title') this.rider.crank += dt * 3;
    this.rider.animate(this.v, dt);
  }

  private placeCreature(dt: number) {
    const cs = this.s - this.creatureDist;
    const tr = this.track.sample(cs, this.sample2);
    const sway = Math.sin(this.runTime * 0.8) * 2.5;
    this.world.worldPoint(cs, sway, this.creature.root.position);
    this.creature.root.rotation.set(0, Math.atan2(tr.fwd.x, tr.fwd.z), 0);
    this.creature.root.visible = true;
    this.creature.animate(this.creatureSpeed, dt);
  }

  private snapCamera() {
    this.placeRider(0);
    this.placeCamera(1, false, true);
  }

  private placeIdleCamera() {
    this.placeRider(0);
    this.placeCamera(1, false, true);
  }

  private placeCamera(dt: number, lookBack: boolean, snap = false) {
    const tr = this.track.sample(this.s, this.sample);
    const r = this.rider.root.position;
    const desired = new THREE.Vector3();
    const look = new THREE.Vector3();
    if (lookBack) {
      desired.copy(r).addScaledVector(tr.fwd, 6.5).add(new THREE.Vector3(0, 4.2, 0));
      look.copy(r).addScaledVector(tr.fwd, -18).add(new THREE.Vector3(0, 2.5, 0));
    } else {
      const ahead = this.track.sample(this.s + 8, this.sample2);
      desired.copy(r).addScaledVector(tr.fwd, -5.2).add(new THREE.Vector3(0, 2.4, 0));
      look.copy(ahead.pos).add(new THREE.Vector3(0, 0.9, 0));
    }
    const k = snap ? 1 : 1 - Math.exp(-dt * (lookBack ? 12 : 6));
    this.camPos.lerp(desired, k);
    this.camLook.lerp(look, k);
    // keep the camera above ground
    const minY = tr.pos.y + 1.2;
    if (this.camPos.y < minY) this.camPos.y = minY;
    this.camera.position.copy(this.camPos);
    if (this.shake > 0) {
      const a = this.shake * 0.25;
      this.camera.position.x += (Math.random() - 0.5) * a;
      this.camera.position.y += (Math.random() - 0.5) * a;
    }
    this.camera.lookAt(this.camLook);
    const fov = 62 + clamp(this.v - 6, 0, 14) * 0.8 + (this.adrenalineT > 0 ? 4 : 0);
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov = lerp(this.camera.fov, fov, Math.min(1, dt * 3));
      this.camera.updateProjectionMatrix();
    }
  }

  private resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // ---------------- HUD ----------------
  private updateHud(dt: number) {
    if (this.judgeTimer > 0) {
      this.judgeTimer -= dt;
      if (this.judgeTimer <= 0) {
        this.el.judge.style.transition = 'opacity .25s';
        this.el.judge.style.opacity = '0';
      }
    }
    const tension = this.audio?.tension ?? 0;
    this.el.vignette.style.opacity = this.state === 'playing' || this.state === 'dying' ? String(Math.min(1, tension * 1.1)) : '0';
    if (this.state !== 'playing' && this.state !== 'dying') {
      this.el.debug.classList.toggle('hidden', !this.debugOn);
      return;
    }
    this.el.dist.textContent = `${Math.floor(this.s)} m`;
    this.el.speed.textContent = `${Math.round(this.v * 3.6)} km/h`;
    this.el.cdist.textContent = this.settings.showDistance ? `it: ${Math.floor(this.creatureDist)} m` : '';
    this.el.flowBar.style.width = `${(this.adrenalineT > 0 ? this.adrenalineT / 6 : this.flow) * 100}%`;
    this.el.flowBar.classList.toggle('adrenaline', this.adrenalineT > 0);
    this.el.combo.textContent = this.combo >= 4 ? `x${this.combo}` : '';

    const audio = this.audio!;
    const tNow = audio.heardTime(performance.now()) - this.totalOffset();
    const next = audio.conductor.upcoming(tNow);
    // count-in
    if (next && next.index <= COUNT_IN_BEATS) {
      const n = COUNT_IN_BEATS - next.index;
      this.el.countdown.textContent = n > 0 ? String(n) : 'PEDAL';
    } else this.el.countdown.textContent = '';
    // beat guide: approach ring on the expected side
    const guide = this.settings.beatGuide;
    for (const m of [this.el.markerL, this.el.markerR]) m.classList.toggle('hidden', !guide);
    if (guide && next) {
      const side = this.judge.expectedSide;
      const phase = clamp(1 - (next.time - tNow) / next.spb, 0, 1);
      const jitter = this.stutter > 0 ? (Math.random() - 0.5) * 14 : 0;
      for (const [m, s] of [[this.el.markerL, 'L'], [this.el.markerR, 'R']] as const) {
        const ring = m.firstElementChild as HTMLElement;
        const isNext = s === side && next.index >= COUNT_IN_BEATS;
        m.classList.toggle('next', isNext);
        ring.style.transform = `translateX(${jitter}px) scale(${isNext ? 2.2 - 1.2 * phase : 1})`;
        ring.style.opacity = isNext ? String(0.25 + 0.75 * phase) : '0';
      }
    }
    this.el.lookBtn.classList.toggle('pressed', this.input.lookBack);

    this.el.debug.classList.toggle('hidden', !this.debugOn);
    if (this.debugOn) {
      const ctx = audio.ctx as any;
      const info = this.renderer.info.render;
      this.el.debug.textContent = [
        `fps ${this.fps.toFixed(0)}  calls ${info.calls}  tris ${(info.triangles / 1000).toFixed(0)}k  chunks ${this.world.chunkCount}`,
        `bpm ${audio.conductor.bpm} (target ${audio.conductor.targetBpm})  audioT ${audio.ctx.currentTime.toFixed(2)}`,
        `latency out ${((ctx.outputLatency || 0) * 1000).toFixed(0)}ms base ${((ctx.baseLatency || 0) * 1000).toFixed(0)}ms  user offset ${this.settings.offsetMs}ms auto ${(this.autoOffset*1000).toFixed(0)}ms`,
        `last hit ${this.lastOffset.toFixed(0)}ms  expected ${this.judge.expectedSide}  combo ${this.combo}  flow ${this.flow.toFixed(2)}`,
        `speed ${this.v.toFixed(1)} m/s  s ${this.s.toFixed(0)}  grade ${this.sample.grade.toFixed(3)}`,
        `creature d ${this.creatureDist.toFixed(1)}m  v ${this.creatureSpeed.toFixed(1)}  catch ${this.catchTimer.toFixed(2)}  lunge ${this.lungeState}`,
        `P ${this.counts.perfect} G ${this.counts.good} M ${this.counts.miss}  seed ${this.seedStr}${this.bot ? '  BOT ' + this.bot : ''}`,
      ].join('\n');
    }
  }
}
