// Game orchestration: first-person free ride down an open mountainside, chased by the creature.
import * as THREE from 'three';
import { AudioEngine } from '../audio/AudioEngine';
import { DEMO_CONFIG } from '../config/demo';
import { hideFallback, settles, showFallback } from '../core/fallback';
import { Retro } from '../core/Retro';
import { clamp, dailySeedString, lerp, randomSeedString, seedFromString } from '../core/rng';
import { MetricsOverlay } from '../analytics/MetricsOverlay';
import { PlaytestMetrics } from '../analytics/playtestMetrics';
import { DemoDirector, Ending } from '../demo/DemoDirector';
import { FinishLights } from '../demo/FinishLights';
import { Cadence, Side } from './Cadence';
import { Forest, Obstacle } from './Forest';
import { Input } from './Input';
import { Cockpit, CreatureModel } from './Models';
import { loadBest, loadSettings, saveBest, saveSettings, Settings } from './Settings';
import { Terrain } from './Terrain';

type State = 'title' | 'playing' | 'paused' | 'dying' | 'dead' | 'respawning' | 'escaping' | 'ended';
type RunMode = 'demo' | 'endless';
type BotMode = 'ride' | 'idle' | null;

// ---- tuning ----
const G_K = 9.8 * 0.55; // share of gravity along the slope that reaches the wheels
const DRAG = 0.0055; // air, v^2
const ROLL_TRAIL = 0.22;
const ROLL_OFFROAD = 0.4; // barely slower off-trail
const TRAIL_BONUS = 0.18; // a little extra flow on packed dirt
const ROLL_MUD = 1.3; // plus extra drag below: slows you hard at speed, never traps you
const ROLL_BUSH = 1.2;
const PUSH = 0.75; // m/s per full pedal stroke
export const MAX_SPEED = 28;
const CREATURE_START = 50;
const CATCH_DIST = 6;
const CATCH_TIME = 1.2;
const RESPAWN_TIME = 1.8; // black screen between a demo death and getting back on
const ESCAPE_TIME = 1.8; // riding into the light
const CRASH_TIME = 2.8; // fall, lie there, get up, look back, pick the bike up, remount

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

interface Crumb {
  x: number;
  z: number;
  arc: number;
}

export class Game {
  private renderer: THREE.WebGLRenderer;
  private retro: Retro;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(92, 1, 0.05, 260);
  private hemi = new THREE.HemisphereLight(0x5a6a88, 0x0b0d08, 0.9);
  private moon = new THREE.DirectionalLight(0x8090b8, 0.45);
  private fog = new THREE.FogExp2(0x121722, 0.03);
  private audio: AudioEngine | null = null;
  private cadence = new Cadence();
  private input: Input;
  private settings: Settings = loadSettings();
  private terrain: Terrain;
  private forest: Forest;
  private cockpit = new Cockpit();
  private blob = new CreatureModel();
  private ghost = new CreatureModel();
  private fireflies: THREE.Points;

  state: State = 'title';
  seedStr = '';
  private bot: BotMode = null;
  private botNext = 0;
  private botSide: Side = 'L';
  private botAxis: number | null = null;
  private debugOn = false;

  // vertical slice
  private director: DemoDirector | null = null;
  private lights = new FinishLights();
  private metrics: PlaytestMetrics;
  private overlay: MetricsOverlay | null = null;
  private readonly capture: boolean;
  private runToken = 0;
  private silentMode = false;
  private stateT = 0;
  private captionT = 0;
  private lookSmooth = { yaw: 0, pitch: 0 };

  // rider
  x = 0;
  z = 0;
  yaw = 0; // heading; 0 = +z = downhill
  private lookYaw = 0; // where the mouse is looking (PC); the bike turns toward it
  private pitch = 0.08;
  private lookBackT = 0;
  v = 0;
  private pendingBoost = 0;
  private turnRate = 0;
  private crashT = 0;
  private braking = false;
  private botBrake = false;
  // airtime off ramps and ledges, measured relative to the bare hillside
  private off = 0;
  private vOff = 0;
  private air = false;
  private airT = 0;
  private landDip = 0;
  private inMud = false;
  private inBush = false;
  private onTrail = true;
  private grade = 0;
  arc = 0; // total path length ridden
  private crumbs: Crumb[] = [];
  private startH = 0;

  // creature
  creatureDist = CREATURE_START;
  creatureSpeed = 0;
  private catchTimer = 0;
  private lungeState: 'none' | 'silent' | 'lunge' = 'none';
  private lungeT = 0;
  private nextLunge = 25;
  private nextGlimpse = 14;
  private glimpseT = 0;
  private nextSnap = 3;
  private nextHeart = 0;
  private nextVoice = 4;
  private nextSlap = 1;

  // feel
  private runTime = 0;
  private flow = 0;
  private adrenalineT = 0;
  private strokes = 0;
  private crashes = 0;
  private shake = 0;
  private dyingT = 0;
  private judgeTimer = 0;
  private fps = 60;
  private lastFrame = performance.now();
  private time = 0;

  private el = {
    hud: $('hud'), dist: $('dist'), speed: $('speed'), cdist: $('cdist'), judge: $('judge'),
    cadence: $('cadence'), backBtn: $('backBtn'), flowBar: $('flowBar'), vignette: $('vignette'), lockHint: $('lockHint'),
    flash: $('flash'), debug: $('debug'), black: $('black'), title: $('titleScreen'), pause: $('pauseScreen'),
    dead: $('deadScreen'), deadStats: $('deadStats'), calib: $('calib'), seedInfo: $('seedInfo'), lookBtn: $('lookBtn'),
    caption: $('caption'), end: $('endScreen'), endTitle: $('endTitle'), endTag: $('endTag'), endStats: $('endStats'), blackText: $('blackText'),
  };

  constructor(canvas: HTMLCanvasElement) {
    const params = new URLSearchParams(location.search);
    this.bot = (params.get('bot') as BotMode) || null;
    this.capture = params.get('capture') === '1';
    const wantMetrics = params.get('debug') === 'metrics' && !this.capture;
    this.debugOn = params.has('debug') && !wantMetrics && !this.capture;
    document.body.classList.toggle('capture', this.capture);
    document.body.classList.toggle('nohud', this.capture && params.get('hud') === '0');
    document.body.classList.toggle('demoOnly', params.get('demo') === '1' || this.capture);
    this.seedStr = params.get('seed') || randomSeedString();

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(1);
    this.renderer.info.autoReset = false;
    this.retro = new Retro(this.renderer);
    this.retro.enabled = this.settings.retro;
    this.ghost.still = true;
    this.scene.fog = this.fog;
    this.scene.background = new THREE.Color(this.fog.color);
    this.moon.position.set(-30, 60, 20);
    this.cockpit.eye.add(this.camera);
    this.scene.add(this.hemi, this.moon, this.cockpit.root, this.blob.root, this.ghost.root);
    this.ghost.root.visible = false;
    this.blob.root.visible = false;
    this.fireflies = this.makeFireflies();
    this.scene.add(this.fireflies, this.lights.root);

    this.terrain = new Terrain(seedFromString(this.seedStr));
    this.forest = new Forest(this.terrain);
    this.scene.add(this.forest.root);
    this.spawn();
    this.forest.update(this.x, this.z, 9);

    this.input = new Input(document.getElementById('app')!, {
      pedal: (side, t) => this.onPedal(side, t),
      pause: () => (this.state === 'playing' ? this.pauseGame() : this.state === 'paused' ? this.resume() : undefined),
      confirm: () => {
        if (this.state === 'title') this.startDemo();
        else if (this.state === 'dead') this.startRun(this.seedStr);
        else if (this.state === 'paused') this.resume();
      },
      toggleDebug: () => {
        if (!this.capture) this.debugOn = !this.debugOn;
      },
      restart: () => {
        if (!this.capture || this.state === 'title') return;
        if (this.director) this.startDemo();
        else this.startRun(this.seedStr);
      },
    });
    this.input.sensitivity = this.settings.sensitivity;
    this.input.onUnlock = () => {
      if (this.state === 'playing' && !this.bot) this.pauseGame();
    };
    this.input.bindLookBackButton(this.el.lookBtn);
    this.input.bindBackButton(this.el.backBtn);
    this.bindUi();
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'playing') this.pauseGame();
      if (document.hidden) this.metrics.hidden();
      else this.metrics.visible();
    });
    window.addEventListener('pagehide', () => this.metrics.hidden());
    window.addEventListener('pageshow', () => this.metrics.visible());
    canvas.addEventListener('webglcontextlost', () => {
      if (this.state === 'playing') this.pauseGame();
      showFallback('GRAPHICS STOPPED', ['Your browser took the graphics card away from the game. This can happen after sleep or when many tabs are open.'], [{ label: 'RELOAD', run: () => location.reload() }]);
    });
    canvas.addEventListener('webglcontextrestored', () => hideFallback());
    this.resize();
    this.metrics = this.makeMetrics();
    if (wantMetrics)
      this.overlay = new MetricsOverlay(this.metrics, { endpoint: DEMO_CONFIG.metricsEndpoint, feedbackUrl: DEMO_CONFIG.feedbackUrl, excluded: !!this.bot });
    for (const type of ['pointerdown', 'keydown'] as const)
      window.addEventListener(type, () => this.metrics.interaction(type === 'keydown' ? 'key' : 'pointer'), { capture: true, once: true });
    (window as any).__game = this; // for automated tests and console tinkering
    requestAnimationFrame(() => this.frame());
  }

  private makeMetrics() {
    const files = [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')] as PerformanceResourceTiming[];
    return new PlaytestMetrics({
      endpoint: DEMO_CONFIG.metricsEndpoint,
      excluded: this.capture || !!this.bot,
      debug: new URLSearchParams(location.search).has('debug'),
      device: matchMedia('(pointer: coarse)').matches ? 'mobile' : 'desktop',
      viewport: () => ({ width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio || 1 }),
      checkpoints: DEMO_CONFIG.checkpoints,
      transferredKb: Math.round(files.reduce((a, f) => a + (f.transferSize || 0), 0) / 1024),
    });
  }

  private makeFireflies(): THREE.Points {
    const n = 140;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n * 3; i++) pos[i] = (Math.random() - 0.5) * 60;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.PointsMaterial({ color: 0xd9ff8a, size: 0.07, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
    const p = new THREE.Points(g, m);
    p.frustumCulled = false;
    return p;
  }

  // ---------------- UI ----------------
  private bindUi() {
    const s = this.settings;
    const chk = (id: string, key: 'retro' | 'showDistance' | 'haptics' | 'invertSteer', after?: () => void) => {
      const el = $<HTMLInputElement>(id);
      el.checked = s[key];
      el.addEventListener('change', () => {
        s[key] = el.checked;
        saveSettings(s);
        after?.();
      });
    };
    chk('optRetro', 'retro', () => this.retro.setEnabled(s.retro));
    chk('optDist', 'showDistance');
    chk('optHaptics', 'haptics');
    chk('optInvert', 'invertSteer');
    const sens = $<HTMLInputElement>('optSens');
    const sensVal = $('optSensVal');
    const sync = () => {
      sens.value = String(s.sensitivity);
      sensVal.textContent = s.sensitivity.toFixed(1);
    };
    sync();
    sens.addEventListener('input', () => {
      s.sensitivity = Number(sens.value);
      this.input.sensitivity = s.sensitivity;
      sync();
      saveSettings(s);
    });

    const demoBtn = $<HTMLButtonElement>('btnDemo');
    demoBtn.addEventListener('click', () => this.startDemo());
    demoBtn.disabled = false; // it reads LOADING until the game can actually start
    demoBtn.textContent = 'PLAY DEMO';
    $('btnReplay').addEventListener('click', () => this.startDemo());
    $('btnEndMenu').addEventListener('click', () => this.toTitle());
    const feedback = $<HTMLAnchorElement>('btnFeedback');
    if (DEMO_CONFIG.feedbackUrl) feedback.href = DEMO_CONFIG.feedbackUrl;
    feedback.classList.toggle('hidden', !DEMO_CONFIG.feedbackUrl || this.capture);
    $('metricsNote').classList.toggle('hidden', !DEMO_CONFIG.metricsEndpoint);
    $('btnRide').addEventListener('click', () => this.startRun(new URLSearchParams(location.search).get('seed') || randomSeedString()));
    $('btnDaily').addEventListener('click', () => this.startRun(dailySeedString()));
    $('btnResume').addEventListener('click', () => this.resume());
    $('btnQuit').addEventListener('click', () => this.toTitle());
    $('btnRetry').addEventListener('click', () => this.startRun(this.seedStr));
    $('btnNew').addEventListener('click', () => this.startRun(randomSeedString()));
    $('btnMenu').addEventListener('click', () => this.toTitle());
    $('pauseBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      this.pauseGame();
    });
    this.el.seedInfo.textContent = `Best: ${loadBest()} m`;
  }

  private show(screen: 'title' | 'pause' | 'dead' | 'end' | null) {
    this.el.end.classList.toggle('hidden', screen !== 'end');
    this.el.title.classList.toggle('hidden', screen !== 'title');
    this.el.pause.classList.toggle('hidden', screen !== 'pause');
    this.el.dead.classList.toggle('hidden', screen !== 'dead');
  }

  private toTitle() {
    this.runToken++;
    this.metrics.abandon('quit_to_menu');
    this.director = null;
    this.lights.hide();
    this.clearDemoUi();
    this.audio?.stopRun();
    this.audio?.cut();
    this.input.releaseLock();
    this.reattachCamera();
    this.state = 'title';
    this.el.hud.classList.add('hidden');
    this.el.black.classList.add('hidden');
    this.el.seedInfo.textContent = `Best: ${loadBest()} m`;
    this.show('title');
  }

  // ---------------- run lifecycle ----------------
  private spawn(trail = 0, z = 8) {
    this.z = z;
    this.x = this.terrain.trailCentre(trail, this.z);
    this.yaw = this.lookYaw = Math.atan2(this.terrain.trailCentre(trail, this.z + 6) - this.x, 6);
    this.startH = this.terrain.height(this.x, this.z);
    this.off = this.vOff = this.airT = this.landDip = 0;
    this.air = false;
    this.crumbs = [];
    this.arc = 0;
    // a short history uphill so the creature has somewhere to be at the start
    for (let k = 70; k > 0; k--) this.crumbs.push({ x: this.terrain.trailCentre(trail, this.z - k), z: this.z - k, arc: -k });
    this.crumbs.push({ x: this.x, z: this.z, arc: 0 });
  }

  startDemo() {
    return this.startRun(DEMO_CONFIG.seed, 'demo');
  }

  /** Must start inside a tap or key press. False if sound cannot start; a retry screen is then showing. */
  private async startAudio(retry: () => void): Promise<boolean> {
    if (this.silentMode && this.audio) return true;
    const retryAction = { label: 'TRY AGAIN', run: retry };
    try {
      this.audio ??= new AudioEngine();
    } catch {
      showFallback('NO SOUND', ['This browser could not start its audio engine, and DOWNHILL needs it to run. Close other tabs or update the browser, then try again.'], [retryAction]);
      return false;
    }
    if (await settles(this.audio.unlock(), 2500)) return true;
    showFallback('SOUND IS BLOCKED', ['The browser did not let the game play sound. Check that the tab is not blocked and that a speaker or headphones are connected.', 'You will hear it before you see it, so sound is worth fixing.'], [
      retryAction,
      {
        label: 'PLAY SILENT',
        run: () => {
          this.silentMode = true;
          this.audio?.silence();
          retry();
        },
      },
    ]);
    return false;
  }

  async startRun(seedStr: string, mode: RunMode = 'endless') {
    const token = ++this.runToken;
    const unlock = this.startAudio(() => void this.startRun(seedStr, mode));
    this.input.enableTilt();
    if (!this.bot && matchMedia('(pointer: fine)').matches) this.input.requestLock();
    const ok = await unlock;
    if (token !== this.runToken) return; // a newer start, or a quit, overtook this one
    if (!ok || !this.audio) {
      this.input.releaseLock();
      return;
    }
    hideFallback();
    this.audio.cut();
    this.audio.fadeIn();
    this.metrics.beginRun(mode);
    this.director = mode === 'demo' ? new DemoDirector(DEMO_CONFIG, this.capture) : null;
    this.lights.hide();
    this.clearDemoUi();
    const buildStart = performance.now();
    this.seedStr = seedStr;
    this.terrain = new Terrain(seedFromString(seedStr));
    this.forest.reset(this.terrain);
    this.spawn();
    this.forest.update(this.x, this.z, 25);
    this.metrics.worldBuilt(performance.now() - buildStart);
    this.strokes = 0;
    this.crashes = 0;
    this.enterRide();
    if (this.director) this.caption(this.controlsHint(), 9);
  }

  /** Put the rider on the bike with a clean slate, wherever spawn() left them. */
  private enterRide() {
    const audio = this.audio!;
    this.input.takeMouseLook(); // drop movement made over the menus
    this.lookSmooth.yaw = this.lookSmooth.pitch = 0;
    this.lookBackT = 0;
    this.v = 3;
    this.pendingBoost = 0;
    this.pitch = 0.08;
    this.turnRate = 0;
    this.crashT = 0;
    this.creatureDist = CREATURE_START;
    this.catchTimer = 0;
    this.runTime = 0;
    this.flow = 0;
    this.adrenalineT = 0;
    this.shake = 0;
    this.nextGlimpse = 14;
    this.nextSnap = 2;
    this.nextLunge = 25;
    this.lungeState = 'none';
    this.blob.reach = 0;
    this.blob.jawOverride = null;
    this.ghost.root.visible = false;
    this.reattachCamera();
    this.cadence.reset();
    this.cockpit.root.visible = true;
    audio.creatureSilenced = false;
    audio.hush = false;
    audio.adrenaline = false;
    audio.conductor.targetBpm = 60;
    audio.startRun(60);
    this.state = 'playing';
    this.show(null);
    this.el.hud.classList.remove('hidden');
    this.el.black.classList.add('hidden');
    this.flashJudge('PEDAL', 'smooth', 1.2);
  }

  // ---------------- vertical slice ----------------
  private controlsHint() {
    return matchMedia('(pointer: coarse)').matches
      ? 'Tap left, right, left, right to pedal. Tilt or drag sideways to steer.'
      : 'Click left, right, left, right to pedal. Move the mouse to steer.';
  }

  private caption(text: string, seconds = 5) {
    this.el.caption.textContent = text;
    this.el.caption.style.opacity = text ? '1' : '0';
    this.captionT = seconds;
  }

  private clearDemoUi() {
    this.caption('', 0);
    this.el.blackText.textContent = '';
    this.el.flash.style.transition = 'none';
    this.el.flash.style.opacity = '0';
  }

  private updateDirector(dt: number, metres: number) {
    const dir = this.director;
    if (!dir) return;
    const audio = this.audio!;
    const act = dir.update(dt, metres);
    if (act) {
      this.metrics.milestone(act.id, act.label, { demoSec: Math.round(dir.time), metres: Math.round(dir.metres), deaths: dir.deaths });
      if (act.caption) this.caption(act.caption);
      if (act.id === 'first_sighting') {
        this.creatureDist = Math.min(this.creatureDist, 60);
        this.nextGlimpse = 0;
      }
      audio.hush = audio.creatureSilenced = !!act.calm;
      this.lungeState = 'none';
      this.nextLunge = 14;
      if (dir.inFinale) {
        this.lights.place(this.z + dir.finale.metres);
        this.creatureDist = 40;
        this.nextLunge = 9;
        this.shake = 0.8;
        audio.scream(1, true);
        audio.roar(1);
      }
    }
    if (!dir.inFinale) return;
    if (this.z >= this.lights.z) this.escape();
    else if (dir.finaleTimedOut) {
      this.creatureDist = Math.min(this.creatureDist, 14); // no more running
      this.die();
    }
  }

  private escape() {
    this.finishMetrics('escaped');
    this.state = 'escaping';
    this.stateT = 0;
    this.caption('', 0);
    this.el.hud.classList.add('hidden');
    this.audio!.creatureSilenced = true;
  }

  private updateEscaping(dt: number) {
    this.stateT += dt;
    this.v = Math.max(4, this.v - dt * 4);
    this.x += Math.sin(this.yaw) * this.v * dt;
    this.z += Math.cos(this.yaw) * this.v * dt;
    this.updateAir(dt);
    this.blob.root.visible = false;
    this.placeRider(dt);
    this.placeCamera(dt, false);
    const f = this.el.flash;
    f.style.transition = 'none';
    f.style.background = '#fff3dc';
    f.style.opacity = String(clamp(this.stateT / (ESCAPE_TIME * 0.7), 0, 1));
    if (this.stateT >= ESCAPE_TIME) this.endDemo('escaped');
  }

  private finishMetrics(ending: Ending) {
    const dir = this.director!;
    this.metrics.complete(ending, { demoSec: Math.round(dir.time), metres: Math.round(dir.metres), deaths: dir.deaths, crashes: this.crashes, strokes: this.strokes });
  }

  private endDemo(ending: Ending) {
    const dir = this.director!;
    const token = this.runToken;
    this.state = 'ended';
    this.audio?.cut();
    this.input.releaseLock();
    this.lights.hide();
    this.clearDemoUi();
    this.el.hud.classList.add('hidden');
    this.el.black.classList.remove('hidden');
    const out = ending === 'escaped';
    const left = Math.max(1, Math.round(this.lights.z - this.z));
    this.el.endTitle.textContent = out ? 'YOU REACHED THE LIGHTS' : 'THE HOLLOW TOOK YOU';
    this.el.endTitle.classList.toggle('red', !out);
    this.el.endTag.textContent = out ? 'They were left on for you. Nobody says by whom.' : `${left} m from the lights.`;
    const s = Math.round(dir.time);
    const row = (k: string, v: string) => {
      const d = document.createElement('div');
      const b = document.createElement('b');
      b.textContent = v;
      d.append(`${k} `, b);
      return d;
    };
    this.el.endStats.replaceChildren(
      row('Demo', `complete, ending ${out ? 1 : 2} of 2`),
      row('Session time', `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`),
      row('Ridden', `${Math.round(dir.metres)} m`),
      row('Caught', `${dir.deaths} ${dir.deaths === 1 ? 'time' : 'times'}`),
    );
    setTimeout(() => this.state === 'ended' && token === this.runToken && this.show('end'), 1000);
  }

  /** Caught before the climax: black, then back on the nearest trail with the slice still running. */
  private updateRespawning(dt: number) {
    this.stateT += dt;
    this.director?.update(dt, 0, false);
    if (this.stateT < RESPAWN_TIME) return;
    this.blackOut('');
    this.el.black.classList.add('hidden');
    this.reattachCamera();
    this.audio!.fadeIn();
    this.spawn(this.terrain.trail(this.x, this.z).index, this.clearSpot());
    this.forest.update(this.x, this.z, 25);
    this.enterRide();
  }

  private blackOut(text: string) {
    this.el.blackText.textContent = text;
  }

  /** The nearest z at or below here where the trail has nothing solid on it. */
  private clearSpot(): number {
    const trail = this.terrain.trail(this.x, this.z).index;
    for (let z = this.z; z < this.z + 30; z += 2) {
      const x = this.terrain.trailCentre(trail, z);
      let clear = true;
      for (const o of this.forest.nearby(x, z)) if (o.kind !== 'mud' && Math.hypot(o.x - x, o.z - z) < o.r + 2.5) clear = false;
      if (clear) return z;
    }
    return this.z;
  }

  private pauseGame() {
    if (this.state !== 'playing' || !this.audio) return;
    this.state = 'paused';
    this.audio.suspend();
    this.input.releaseLock();
    this.show('pause');
  }

  private async resume() {
    if (this.state !== 'paused' || !this.audio) return;
    if (matchMedia('(pointer: fine)').matches) this.input.requestLock();
    this.input.recentreTilt();
    await settles(this.audio.resume(), 1500);
    if (this.state !== 'paused') return;
    this.input.takeMouseLook();
    this.state = 'playing';
    this.show(null);
  }

  private die() {
    if (!this.audio) return;
    this.state = 'dying';
    this.dyingT = 0;
    this.caption('', 0);
    if (this.director) {
      this.director.deaths++;
      if (this.director.inFinale) this.finishMetrics('taken');
    }
    this.el.hud.classList.add('hidden');
    this.audio.scream(1, true);
    const kinds = (['slam', 'devour', 'tear', 'drag'] as const).filter((k) => k !== this.killKind);
    this.killKind = kinds[Math.floor(Math.random() * kinds.length)];
    this.killHits = 0;
  }

  private killKind: 'slam' | 'devour' | 'tear' | 'drag' = 'slam';
  private killHits = 0;
  private camDetached = false;
  private killDir = new THREE.Vector3(); // horizontal, from the victim toward the creature
  private killCam = new THREE.Vector3();
  private kv = new THREE.Vector3();
  private kh = new THREE.Vector3();

  private reattachCamera() {
    if (!this.camDetached) return;
    this.cockpit.eye.add(this.camera);
    this.camera.position.set(0, 0, 0);
    this.camDetached = false;
    this.retro.blood = 0;
    this.retro.split = 0;
    this.blob.jawOverride = null;
  }

  private hitFx(strength: number) {
    this.audio?.thud();
    this.audio?.crunch();
    this.shake = strength;
    this.retro.blood = Math.min(0.9, this.retro.blood + 0.18);
    this.pulse('rgba(150,0,0,0.35)');
    if (this.settings.haptics) navigator.vibrate?.(90);
  }

  /** Death: look over the shoulder, it grabs you, then one of several kills. */
  private updateDying(dt: number) {
    this.director?.update(dt, 0, false);
    this.dyingT += dt;
    const T = this.dyingT;
    const c = this.blob;
    if (T < 0.85) {
      // still rolling, head turned back over the shoulder as it closes the last metres
      this.v = Math.max(0, this.v - dt * 8);
      this.creatureDist = Math.max(3.8, this.creatureDist - dt * 14);
      c.reach = clamp((T - 0.35) * 2.5, 0, 1);
      this.placeRider(dt);
      this.placeBlob(dt);
      this.placeCamera(dt, true);
      this.shake = 0.3 + T * 0.4;
      return;
    }
    if (!this.camDetached) {
      // the grab: take the camera out of the rider's head
      this.scene.attach(this.camera);
      this.camDetached = true;
      this.killCam.copy(this.camera.getWorldPosition(this.kv));
      this.killDir.set(c.root.position.x - this.killCam.x, 0, c.root.position.z - this.killCam.z).normalize();
      this.audio?.scream(1, true);
      this.audio?.roar(1);
      this.hitFx(1);
      c.reach = 1;
      this.cockpit.root.visible = false;
    }
    const k = T - 0.85; // seconds into the kill
    const C = c.root.position;
    const ground = (x: number, z: number) => this.terrain.height(x, z);
    const cam = this.camera;
    const toCam = this.kv.copy(this.killDir).multiplyScalar(-1);
    c.root.rotation.set(0, Math.atan2(toCam.x, toCam.z), 0);
    let roll = 0;
    switch (this.killKind) {
      case 'slam': {
        // lifted overhead and smashed into the ground, again and again
        const period = 0.72;
        const n = Math.floor(k / period);
        const u = (k % period) / period;
        if (n > this.killHits - 1 && u > 0.62 && this.killHits <= n) {
          this.killHits = n + 1;
          this.hitFx(1.2);
          if (Math.random() < 0.6) this.audio?.scream(0.8, true);
        }
        const lift = u < 0.62 ? Math.sin((u / 0.62) * Math.PI * 0.5) : 1 - (u - 0.62) / 0.38;
        const h = lerp(0.25, 3.6, Math.max(0, lift));
        cam.position.set(C.x + toCam.x * 3.4, ground(C.x, C.z) + h * 1.3, C.z + toCam.z * 3.4);
        c.reach = 0.5 + lift * 0.5;
        c.jawOverride = 0.9;
        c.headWorld(this.kh);
        cam.lookAt(this.kh);
        roll = u > 0.62 ? (n % 2 ? 1 : -1) * 0.9 : 0.2;
        break;
      }
      case 'devour': {
        // pulled up to the face, the jaw unhinges, then it chews
        c.headWorld(this.kh);
        const pull = clamp(k / 1.1, 0, 1);
        const dist = lerp(1.4, 0.12, pull * pull);
        cam.position.copy(this.kh).addScaledVector(toCam, dist).add(new THREE.Vector3(0, -0.05, 0));
        cam.lookAt(this.kh.x, this.kh.y - 0.08, this.kh.z);
        if (k < 1.1) c.jawOverride = 0.6 + pull * 0.6;
        else {
          const chew = Math.abs(Math.sin((k - 1.1) * 7));
          c.jawOverride = chew;
          if (chew < 0.15 && this.killHits < Math.floor((k - 1.1) * 7 / Math.PI) + 1) {
            this.killHits++;
            this.hitFx(0.9);
          }
          this.retro.blood = Math.min(0.95, 0.4 + (k - 1.1) * 0.4);
        }
        roll = Math.sin(k * 3) * 0.2;
        break;
      }
      case 'tear': {
        // held in front of the eyeless face, shaken like a doll, then pulled apart
        c.headWorld(this.kh);
        const shake = k < 1.5 ? Math.sin(k * 26) : 0;
        cam.position.copy(this.kh).addScaledVector(toCam, 0.85).add(new THREE.Vector3(shake * 0.35, -0.15 + Math.abs(shake) * 0.1, 0));
        cam.lookAt(this.kh);
        roll = shake * 0.7;
        c.jawOverride = 0.9;
        if (k < 1.5 && Math.floor(k * 26 / Math.PI) > this.killHits * 2) {
          this.killHits++;
          if (this.killHits % 2) this.hitFx(0.6);
        }
        if (k >= 1.5) {
          if (this.retro.split === 0) {
            this.hitFx(1.5);
            this.audio?.scream(1, true);
          }
          this.retro.split = clamp((k - 1.5) / 0.35, 0.01, 1);
          this.retro.blood = 0.7;
        }
        break;
      }
      case 'drag': {
        // grabbed by the leg and dragged back up the mountain, into the dark
        const dragDist = k * 5.5;
        const cx = this.killCam.x + this.killDir.x * (dragDist + 3.6);
        const cz = this.killCam.z + this.killDir.z * (dragDist + 3.6);
        C.set(cx, ground(cx, cz), cz);
        c.root.rotation.set(0, Math.atan2(this.killDir.x, this.killDir.z), 0); // walking away, you in tow
        const px = cx - this.killDir.x * 3.6;
        const pz = cz - this.killDir.z * 3.6;
        cam.position.set(px + Math.sin(k * 9) * 0.15, ground(px, pz) + 0.3 + Math.abs(Math.sin(k * 14)) * 0.15, pz);
        c.headWorld(this.kh);
        cam.lookAt(this.kh);
        roll = Math.sin(k * 5) * 0.5;
        if (Math.floor(k * 3) > this.killHits) {
          this.killHits++;
          this.hitFx(0.5);
        }
        this.fog.density = 0.03 + k * 0.03;
        c.animate(3, dt);
        break;
      }
    }
    cam.rotateZ(roll);
    if (this.shake > 0) {
      cam.rotateX((Math.random() - 0.5) * this.shake * 0.06);
      cam.rotateY((Math.random() - 0.5) * this.shake * 0.06);
    }
    this.shake = Math.max(0, this.shake - dt * 2.5);
    this.retro.blood = Math.max(0, this.retro.blood - dt * 0.15);
    if (this.killKind !== 'drag') c.animate(0, dt * 0.6);
    if (k > 2.8) this.finishDeath();
  }

  private finishDeath() {
    if (!this.audio) return;
    this.audio.cut();
    if (this.director) {
      if (this.director.inFinale) {
        this.endDemo('taken');
        return;
      }
      this.state = 'respawning';
      this.stateT = 0;
      this.el.black.classList.remove('hidden');
      this.blackOut('It is not finished with you. Get up.');
      return;
    }
    this.input.releaseLock();
    this.state = 'dead';
    this.cockpit.root.visible = true;
    this.el.black.classList.remove('hidden');
    this.el.hud.classList.add('hidden');
    const best = loadBest();
    const isBest = this.arc > best;
    if (isBest) saveBest(this.arc);
    const drop = Math.max(0, this.startH - this.terrain.height(this.x, this.z));
    this.el.deadStats.innerHTML =
      `<div><b>${Math.floor(this.arc)} m</b> ridden in ${this.runTime.toFixed(1)} s ${isBest ? '<span class="red">NEW BEST</span>' : `(best ${best} m)`}</div>` +
      `<div>${Math.round(drop)} m of descent &middot; ${this.strokes} pedal strokes &middot; ${this.crashes} crashes</div>` +
      `<div class="small">Seed: ${this.seedStr}</div>`;
    this.el.calib.textContent = '';
    setTimeout(() => this.state === 'dead' && this.show('dead'), 1200);
  }

  // ---------------- pedalling ----------------
  private onPedal(side: Side, perfMs: number) {
    if (this.state !== 'playing' || !this.audio) return;
    if (this.crashT > 0) return;
    const st = this.cadence.stroke(side, perfMs / 1000);
    this.strokes++;
    if (!st.alternated) {
      this.audio.chainClunk();
      this.flow = clamp(this.flow - 0.08, 0, 1);
      return;
    }
    // downhill: easier to spin up; uphill: each stroke does less; very fast: pedals spin out
    const slopeK = clamp(1 + this.grade * 1.6, 0.45, 1.6);
    const spinOut = clamp(1 - this.v / (MAX_SPEED + 4), 0.15, 1);
    const adren = this.adrenalineT > 0 ? 1.3 : 1;
    this.pendingBoost += PUSH * st.power * slopeK * spinOut * adren * (1 + this.flow * 0.25);
    this.flow = clamp(this.flow + (st.smooth ? 0.045 : 0.012), 0, 1);
    this.audio.pedalClick(st.smooth);
    if (this.settings.haptics) navigator.vibrate?.(8);
    if (this.flow >= 1 && this.adrenalineT <= 0) {
      this.adrenalineT = 6;
      this.flow = 0;
      this.audio.adrenaline = true;
      this.flashJudge('ADRENALINE', 'adrenaline', 1.2);
    }
  }

  private flashJudge(text: string, cls: string, dur = 0.5) {
    const j = this.el.judge;
    j.textContent = text;
    j.className = cls;
    j.style.transition = 'none';
    j.style.opacity = '1';
    this.judgeTimer = dur;
  }

  private pulse(color: string) {
    const f = this.el.flash;
    f.style.transition = 'none';
    f.style.background = color;
    f.style.opacity = '1';
    requestAnimationFrame(() => {
      f.style.transition = 'opacity 0.35s';
      f.style.opacity = '0';
    });
  }

  // ---------------- main loop ----------------
  private frame() {
    requestAnimationFrame(() => this.frame());
    const now = performance.now();
    const rawMs = now - this.lastFrame;
    const dt = Math.min(0.05, rawMs / 1000);
    this.lastFrame = now;
    this.time += dt;
    this.fps = lerp(this.fps, 1 / Math.max(dt, 1e-3), 0.05);
    this.input.pollGamepads();
    this.renderer.info.reset();

    if (this.state === 'playing' || this.state === 'dying' || this.state === 'escaping') {
      if (this.perfPrimed) this.metrics.frame(rawMs); // skip the first frame after a load, pause or menu
      this.perfPrimed = true;
    } else this.perfPrimed = false;

    if (this.state === 'playing') this.updatePlaying(dt);
    else if (this.state === 'dying') this.updateDying(dt);
    else if (this.state === 'respawning') this.updateRespawning(dt);
    else if (this.state === 'escaping') this.updateEscaping(dt);
    else if (this.state === 'title') this.updateAttract(dt);

    this.updateFireflies();
    this.lights.update(this.terrain, this.x, this.terrain.height(this.x, this.z), this.z);
    this.updateHud(dt);
    this.overlay?.update(now);
    const active = this.state === 'playing' || this.state === 'dying';
    this.retro.tension = active ? this.audio?.tension ?? 0 : 0;
    this.retro.render(this.scene, this.camera, this.time);
  }

  private perfPrimed = false;

  private updatePlaying(dt: number) {
    const audio = this.audio!;
    audio.conductor.tick();
    this.runTime += dt;
    if (this.bot) this.runBot();

    // ---- steering ----
    const maxTurn = 2.4 / (1 + this.v / 14); // bikes turn slower at speed
    const look = this.capture ? this.smoothLook(this.input.takeMouseLook(), dt) : this.input.takeMouseLook();
    const inv = this.settings.invertSteer ? -1 : 1;
    let turn: number;
    if (this.input.mouseLook && !this.bot) {
      // PC: you look where you want to go; the bike turns toward it
      // yaw grows toward +x, which is the rider's LEFT, so screen-right input must decrease it
      this.lookYaw -= look.yaw * inv;
      const keys = this.input.steerAxis(); // Q/E, stick and tilt still work with the mouse captured
      if (keys) this.lookYaw -= keys * maxTurn * dt * inv;
      this.pitch = clamp(this.pitch - look.pitch, -0.9, 0.5);
      const diff = Math.atan2(Math.sin(this.lookYaw - this.yaw), Math.cos(this.lookYaw - this.yaw));
      turn = clamp(diff * 4, -maxTurn, maxTurn);
    } else {
      const axis = this.botAxis ?? this.input.steerAxis();
      turn = -axis * maxTurn * (this.botAxis === null ? inv : 1);
      this.pitch = lerp(this.pitch, 0.08, dt * 2);
    }
    if (this.crashT > 0) turn = 0;
    if (this.air) turn *= 0.3;
    this.turnRate = lerp(this.turnRate, turn, Math.min(1, dt * 10));
    this.yaw += this.turnRate * dt;
    if (!(this.input.mouseLook && !this.bot)) this.lookYaw = this.yaw;

    // ---- physics ----
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    this.grade = clamp(this.terrain.gradeAlong(this.x, this.z, fx, fz), -1, 1.2);
    this.onTrail = this.terrain.onTrail(this.x, this.z);
    let mud = false;
    let bush = false;
    let hit: Obstacle | null = null;
    for (const o of this.forest.nearby(this.x, this.z)) {
      const d = Math.hypot(o.x - this.x, o.z - this.z);
      if (o.kind === 'mud') {
        if (d < o.r) mud = true;
        continue;
      }
      if (o.kind === 'bush') {
        if (d < o.r) bush = true;
        continue;
      }
      if (d < o.r + 0.32) {
        hit = o;
        const k = (o.r + 0.33 - d) / (d || 1); // push out of the trunk
        this.x -= (o.x - this.x) * k;
        this.z -= (o.z - this.z) * k;
      }
    }
    if (mud && !this.inMud) {
      audio.squelch();
      this.flashJudge('MUD', 'mud', 0.5);
    }
    this.inMud = mud;
    this.inBush = bush;
    if (hit && this.crashT <= 0) {
      if (this.v > 5) this.crash();
      else this.v *= 0.4;
    }

    const release = this.pendingBoost * Math.min(1, dt * 7);
    this.pendingBoost -= release;
    let roll = this.onTrail ? ROLL_TRAIL : ROLL_OFFROAD;
    if (mud) roll += ROLL_MUD;
    if (bush) roll += ROLL_BUSH;
    const bonus = this.onTrail && this.grade > 0 ? TRAIL_BONUS : 0;
    const accel = this.air
      ? -DRAG * this.v * this.v
      : G_K * this.grade + bonus - (this.v > 0.05 ? roll : 0) - (DRAG + (mud ? 0.03 : 0) + (bush ? 0.015 : 0)) * this.v * this.v;
    if (this.crashT > 0) {
      this.crashT -= dt;
      this.v = 0;
      if (this.crashT <= 0) this.flashJudge('GO', 'smooth', 0.4);
    } else if (this.input.backHeld && this.v < 1.5) {
      // walk the bike backwards out of trouble
      this.v = 0;
      this.pendingBoost = 0;
      this.x -= fx * 1.8 * dt;
      this.z -= fz * 1.8 * dt;
      this.creatureDist -= 1.8 * dt;
    } else {
      let a = accel;
      const braking = !this.air && (this.input.brake || this.botBrake);
      if (braking) a -= 7 + this.v * 0.15;
      if (!this.air) a -= Math.abs(this.turnRate) * this.v * 0.12; // hard carving scrubs speed
      this.braking = braking && this.v > 2;
      this.v = clamp(this.v + a * dt + release, 0, MAX_SPEED);
    }
    const step = this.v * dt;
    this.x += fx * step;
    this.z += fz * step;
    this.arc += step;
    this.updateAir(dt);
    const lastCrumb = this.crumbs[this.crumbs.length - 1];
    if (this.arc - lastCrumb.arc > 0.75) {
      this.crumbs.push({ x: this.x, z: this.z, arc: this.arc });
      if (this.crumbs.length > 400) this.crumbs.shift();
    }
    this.forest.update(this.x, this.z, 1);

    if (this.adrenalineT > 0) {
      this.adrenalineT -= dt;
      if (this.adrenalineT <= 0) audio.adrenaline = false;
    }
    const spm = this.cadence.spm(performance.now() / 1000);
    this.flow = Math.max(0, this.flow - dt * (spm > 0 ? 0.01 : 0.08));
    // the music follows your own cadence (tempo changes land on bar lines)
    audio.conductor.targetBpm = spm > 0 ? clamp(Math.round(spm / 4) * 4, 60, 140) : 60;

    // ---- creature: always behind you, on your own path ----
    const dir = this.director;
    const aggression = dir ? dir.creatureSpeed : Math.min(22, lerp(8, 14, clamp(this.runTime / 30, 0, 1)) + this.runTime * 0.05);
    let cs = aggression;
    const leash = dir?.act.leash ?? 45;
    if (this.creatureDist > leash) cs += (this.creatureDist - leash) * 0.25; // never lets you get far
    if (this.adrenalineT > 0) cs -= 4;
    if (!dir || dir.act.lunges || this.lungeState !== 'none') this.updateLunge(dt);
    if (this.lungeState === 'silent') cs = Math.min(cs, this.v);
    if (this.lungeState === 'lunge') cs += 9;
    if (dir && this.crashT > 0) cs = Math.min(cs, 6); // one crash should cost ground, not the run
    if (dir?.act.calm) cs = this.v - 5; // it lets you go
    this.creatureSpeed = cs;
    this.creatureDist = clamp(this.creatureDist + (this.v - cs) * dt, 1, 75);
    if (this.creatureDist < CATCH_DIST) this.catchTimer += dt;
    else this.catchTimer = Math.max(0, this.catchTimer - dt * 0.5);
    if (this.catchTimer > CATCH_TIME) this.die();
    else this.updateDirector(dt, step);
    if (dir && this.state !== 'playing') return;

    const tension = clamp(1 - (this.creatureDist - CATCH_DIST) / 50, 0, 1);
    audio.tension = tension;
    audio.flow = this.flow;
    audio.updateMix(this.creatureDist, Math.sin(this.runTime * 0.8) * 4);
    audio.setWind(this.v);
    this.updateCreatureEvents(dt, tension);

    this.shake = Math.max(0, this.shake - dt * 1.5);
    this.updateLighting();
    this.placeRider(dt);
    this.placeBlob(dt);
    this.placeCamera(dt, this.input.lookBack);
  }

  /** Capture mode: spread mouse movement over a few frames so pans look like a camera move. */
  private smoothLook(d: { yaw: number; pitch: number }, dt: number) {
    const s = this.lookSmooth;
    s.yaw += d.yaw;
    s.pitch += d.pitch;
    const k = 1 - Math.exp(-dt * 11);
    const out = { yaw: s.yaw * k, pitch: s.pitch * k };
    s.yaw -= out.yaw;
    s.pitch -= out.pitch;
    return out;
  }

  /** Ramps and ledges: leave the ground when it falls away faster than gravity can pull you down. */
  private updateAir(dt: number) {
    const GRAV = 9.8 * 2;
    const fo = this.terrain.featureOff(this.x, this.z);
    this.landDip = Math.max(0, this.landDip - dt * 3);
    if (this.crashT > 0) {
      this.air = false;
      this.off = fo;
      this.vOff = 0;
      return;
    }
    if (this.air) {
      this.airT += dt;
      this.vOff -= GRAV * dt;
      this.off += this.vOff * dt;
      if (this.off <= fo) {
        const impact = -this.vOff;
        this.air = false;
        this.off = fo;
        this.vOff = 0;
        if (impact > 13.5) {
          this.flashJudge('CASED IT', 'mud', 0.8);
          this.crash();
          return;
        }
        this.landDip = clamp(impact / 9, 0.2, 1);
        this.audio?.land(clamp(impact / 10, 0.2, 1));
        if (impact > 9) this.v *= 0.8;
        if (this.airT > 0.45) this.flashJudge(`AIR ${this.airT.toFixed(1)}s`, 'smooth', 0.7);
        if (this.settings.haptics) navigator.vibrate?.(Math.round(30 + impact * 6));
      }
      return;
    }
    const ballistic = this.off + this.vOff * dt - 0.5 * GRAV * dt * dt;
    if (this.v > 5 && fo < ballistic - 0.06) {
      this.air = true;
      this.airT = 0;
      this.vOff = Math.min(this.vOff, 7.5);
      this.off = ballistic;
      return;
    }
    this.vOff = dt > 0 ? (fo - this.off) / dt : 0;
    this.off = fo;
  }

  private crashSide = 1;
  private crashLook = 0;
  private crashPitch = 0;
  private crash() {
    this.crashT = CRASH_TIME;
    this.crashSide = Math.random() < 0.5 ? -1 : 1;
    setTimeout(() => this.state === 'playing' && this.audio?.gasp(), 700);
    this.crashes++;
    this.v = 0;
    this.pendingBoost = 0;
    this.shake = 1;
    this.flow = 0;
    this.audio?.thud();
    this.flashJudge('CRASH', 'crash', 1.2);
    this.pulse('rgba(120,0,0,0.5)');
    if (this.settings.haptics) navigator.vibrate?.([80, 40, 120]);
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
        audio.scream(1);
        audio.roar(0.6);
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
    this.nextSnap -= dt;
    if (this.nextSnap <= 0) {
      if (d > 25) audio.woodSnap((Math.random() - 0.5) * 50, d * (0.7 + Math.random() * 0.4));
      this.nextSnap = d > 55 ? 2 + Math.random() * 4 : 3 + Math.random() * 6;
    }
    this.nextGlimpse -= dt;
    if (this.glimpseT > 0) {
      this.glimpseT -= dt;
      if (this.glimpseT <= 0) this.ghost.root.visible = false;
    } else if (this.nextGlimpse <= 0 && d > 20 && d < 65) {
      this.nextGlimpse = 14 + Math.random() * 12;
      const ahead = 40 + Math.random() * 20;
      const side = (Math.random() < 0.5 ? -1 : 1) * (14 + Math.random() * 10);
      const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      const gx = this.x + fx * ahead + fz * side;
      const gz = this.z + fz * ahead - fx * side;
      this.ghost.root.position.set(gx, this.terrain.height(gx, gz), gz);
      this.ghost.root.rotation.set(0, Math.atan2(this.x - gx, this.z - gz), 0);
      this.ghost.root.visible = true;
      this.glimpseT = 1.4;
      audio.whisper(-side, -ahead);
    }
    if (this.ghost.root.visible) this.ghost.animate(3, dt);
    // its voice: groans at range, shrieks and screams as it closes in, wet slaps of hands on the ground
    this.nextVoice -= dt;
    if (this.nextVoice <= 0 && d < 70) {
      if (d < 22 && Math.random() < 0.55) audio.scream(0.6 + tension * 0.4);
      else if (Math.random() < 0.6) audio.groan();
      else audio.scream(0.35);
      this.nextVoice = lerp(6, 2.2, tension) + Math.random() * 2.5;
    }
    this.nextSlap -= dt;
    if (this.nextSlap <= 0 && d < 45 && this.lungeState !== 'silent') {
      audio.slap((Math.random() - 0.5) * 3, d, 0.3 + tension * 0.6);
      this.nextSlap = Math.max(0.18, 0.9 - this.creatureSpeed * 0.035) * (0.7 + Math.random() * 0.6);
    }
    if (tension > 0.45) {
      this.nextHeart -= dt;
      if (this.nextHeart <= 0) {
        audio.heartbeat(0.25 + tension * 0.6);
        this.nextHeart = lerp(1.0, 0.45, tension);
      }
    }
  }

  private updateAttract(dt: number) {
    // title screen: cruise slowly down the first trail
    this.z += dt * 3;
    this.x = lerp(this.x, this.terrain.trailCentre(0, this.z), Math.min(1, dt * 2));
    this.yaw = this.lookYaw = Math.atan2(this.terrain.trailCentre(0, this.z + 8) - this.x, 8);
    this.grade = this.terrain.gradeAlong(this.x, this.z, Math.sin(this.yaw), Math.cos(this.yaw));
    this.v = 3;
    this.strokes = Math.floor(this.time * 1.5);
    this.forest.update(this.x, this.z, 1);
    this.updateLighting();
    this.placeRider(dt);
    this.blob.root.visible = false;
    this.placeCamera(dt, false);
  }

  /** Test autopilot: pedals in its own steady rhythm and follows the nearest trail. */
  private runBot() {
    if (this.bot === 'idle') {
      this.botAxis = 0;
      return;
    }
    const t = performance.now();
    if (t >= this.botNext) {
      this.onPedal(this.botSide, t);
      this.botSide = this.botSide === 'L' ? 'R' : 'L';
      this.botNext = t + 420;
    }
    const tr = this.terrain.trail(this.x, this.z);
    const ahead = 6 + this.v * 0.35;
    const tx = this.terrain.trailCentre(tr.index, this.z + ahead);
    const want = Math.atan2(tx - this.x, ahead);
    this.botAxis = -clamp((want - this.yaw) * 2.5, -1, 1); // axis is screen-space: + = right
    // brake for a corner coming up
    const far = this.terrain.trailCentre(tr.index, this.z + ahead * 2);
    const bend = Math.abs(Math.atan2(far - tx, ahead) - want);
    this.botBrake = this.v > 9 && bend > 0.35;
  }

  // ---------------- placement ----------------
  private updateLighting() {
    const k = this.director ? this.director.darkness : clamp(this.z / 2500, 0, 1);
    const dusk = new THREE.Color(0x1a2130);
    const night = new THREE.Color(0x05070a);
    this.fog.color.copy(dusk).lerp(night, k);
    (this.scene.background as THREE.Color).copy(this.fog.color);
    const tension = this.audio?.tension ?? 0;
    this.fog.density = lerp(0.026, 0.034, k) + tension * 0.01;
    this.hemi.intensity = lerp(1.0, 0.3, k);
    this.moon.intensity = lerp(0.5, 0.08, k);
  }

  private updateFireflies() {
    const p = this.fireflies.geometry.attributes.position as THREE.BufferAttribute;
    const a = p.array as Float32Array;
    const t = this.time;
    for (let i = 0; i < a.length; i += 3) {
      let x = a[i], z = a[i + 2];
      if (x - this.x > 30) x -= 60;
      else if (x - this.x < -30) x += 60;
      if (z - this.z > 30) z -= 60;
      else if (z - this.z < -30) z += 60;
      a[i] = x + Math.sin(t * 0.7 + i) * 0.01;
      a[i + 2] = z + Math.cos(t * 0.6 + i * 1.3) * 0.01;
      a[i + 1] = this.terrain.height(x, z) + 0.8 + ((i * 0.37) % 3) + Math.sin(t + i) * 0.3;
    }
    p.needsUpdate = true;
    (this.fireflies.material as THREE.PointsMaterial).opacity = 0.55 + Math.sin(t * 3) * 0.3;
  }

  private placeRider(dt: number) {
    const c = this.cockpit;
    c.root.position.set(this.x, this.terrain.baseHeight(this.x, this.z) + this.off - this.landDip * 0.22, this.z);
    c.root.rotation.y = this.yaw;
    const pitch = this.air ? clamp(-this.vOff * 0.035, -0.25, 0.35) + Math.atan(this.grade) * 0.3 : Math.atan(this.grade) * 0.8;
    const lean = clamp(-this.turnRate * this.v * 0.035, -0.4, 0.4);
    c.tilt.rotation.x = lerp(c.tilt.rotation.x, pitch + (this.braking ? 0.06 : 0), Math.min(1, dt * 5));
    if (this.crashT > 0) this.crashPose(c);
    else {
      c.eyeOverride = null;
      this.crashLook = this.crashPitch = 0;
      c.tilt.rotation.z = lerp(c.tilt.rotation.z, lean, Math.min(1, dt * 6));
    }
    const target = this.strokes % 2 ? 1 : -1; // body rocks with each stroke
    c.push = lerp(c.push, this.v > 0.5 ? target : 0, Math.min(1, dt * 6));
    c.steer = clamp(this.turnRate / 2, -1, 1);
    c.animate(this.v, dt);
  }

  private cp = new THREE.Vector3();
  private cq = new THREE.Quaternion();
  /** Crash animation, driven by how far through the crash we are. */
  private crashPose(c: Cockpit) {
    const u = 1 - this.crashT / CRASH_TIME;
    const side = this.crashSide;
    const ease = (a: number, b: number) => clamp((u - a) / (b - a), 0, 1);
    const sm = (x: number) => x * x * (3 - 2 * x);
    // the bike: goes down, lies there, gets hauled back up
    const down = sm(ease(0, 0.1)) * (1 - sm(ease(0.62, 0.84)));
    c.tilt.rotation.z = side * 1.45 * down;
    // the rider's head, in bike-root space (+x is the rider's left)
    const riding = new THREE.Vector3(0, 1.42, -0.02);
    const ground = new THREE.Vector3(-side * 1.15, 0.32, 0.35);
    const standing = new THREE.Vector3(-side * 0.75, 1.68, -0.35);
    const p = this.cp;
    let roll = 0;
    if (u < 0.12) {
      const k = sm(ease(0, 0.12));
      p.copy(riding).lerp(ground, k);
      roll = side * 1.3 * k;
    } else if (u < 0.44) {
      p.copy(ground).add(new THREE.Vector3(0, Math.sin(u * 40) * 0.01, 0));
      roll = side * 1.3;
    } else if (u < 0.6) {
      const k = sm(ease(0.44, 0.58));
      p.copy(ground).lerp(standing, k);
      roll = side * 1.3 * (1 - k);
    } else if (u < 0.86) {
      p.copy(standing);
    } else {
      p.copy(standing).lerp(riding, sm(ease(0.86, 1)));
    }
    // nervous glance back over the shoulder while getting up, then down at the bike
    this.crashLook = Math.sin(ease(0.5, 0.66) * Math.PI) * Math.PI * 0.85 * -side + (u > 0.5 && u < 0.66 ? (Math.random() - 0.5) * 0.08 : 0);
    this.crashPitch = u < 0.12 ? 0 : u < 0.44 ? 0.15 : Math.sin(ease(0.62, 0.9) * Math.PI) * -0.75;
    // express the pose in the (rolled, pitched) bike frame
    c.tilt.updateMatrix();
    const inv = this.cq.copy(c.tilt.quaternion).invert();
    const rollQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), roll);
    c.eyeOverride = { pos: p.clone().applyQuaternion(inv), quat: inv.clone().multiply(rollQ) };
    if (u > 0.5 && u < 0.6) this.shake = Math.max(this.shake, 0.25);
  }

  private posOnPath(arc: number, out: THREE.Vector3) {
    const cr = this.crumbs;
    if (arc <= cr[0].arc) return out.set(cr[0].x, 0, cr[0].z);
    let lo = 0, hi = cr.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cr[mid].arc < arc) lo = mid;
      else hi = mid;
    }
    const a = cr[lo], b = cr[hi];
    const t = clamp((arc - a.arc) / (b.arc - a.arc || 1), 0, 1);
    return out.set(lerp(a.x, b.x, t), 0, lerp(a.z, b.z, t));
  }

  private bp = new THREE.Vector3();
  private bp2 = new THREE.Vector3();
  private placeBlob(dt: number) {
    const b = this.blob;
    b.root.visible = true;
    this.posOnPath(this.arc - this.creatureDist, this.bp);
    this.posOnPath(this.arc - this.creatureDist + 2, this.bp2);
    const sway = Math.sin(this.runTime * 0.7) * 1.5;
    const dx = this.bp2.x - this.bp.x, dz = this.bp2.z - this.bp.z;
    const len = Math.hypot(dx, dz) || 1;
    const x = this.bp.x + (dz / len) * sway;
    const z = this.bp.z - (dx / len) * sway;
    b.root.position.set(x, this.terrain.height(x, z), z);
    b.root.rotation.set(0, Math.atan2(dx, dz), 0);
    b.animate(this.creatureSpeed, dt);
  }

  private placeCamera(dt: number, lookBack: boolean) {
    this.lookBackT = lerp(this.lookBackT, lookBack ? 1 : 0, Math.min(1, dt * (this.capture ? 5 : 9)));
    const lookOffset = Math.atan2(Math.sin(this.lookYaw - this.yaw), Math.cos(this.lookYaw - this.yaw));
    const yaw = Math.PI + lookOffset + this.lookBackT * Math.PI * 0.92 + this.crashLook;
    const pitch = lerp(this.pitch, 0.05, this.lookBackT) + this.crashPitch;
    const shake = this.shake * (this.capture ? 0.02 : 0.04);
    // YXZ with yaw PI: forward = (0, sin x, cos x), so positive x looks UP and negative looks down
    this.camera.rotation.set(pitch + (Math.random() - 0.5) * shake, yaw + (Math.random() - 0.5) * shake, 0, 'YXZ');
    const portrait = this.camera.aspect < 1 ? (1 - this.camera.aspect) * 40 : 0; // keep arms in view on tall phones
    const fov = 92 + portrait + clamp(this.v - 5, 0, 20) * 0.5 + (this.adrenalineT > 0 ? 5 : 0);
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov = lerp(this.camera.fov, fov, Math.min(1, dt * 3));
      this.camera.updateProjectionMatrix();
    }
  }

  private resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.retro.resize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // ---------------- HUD ----------------
  private updateHud(dt: number) {
    if (this.judgeTimer > 0) {
      this.judgeTimer -= dt;
      if (this.judgeTimer <= 0) {
        this.el.judge.style.transition = 'opacity .3s';
        this.el.judge.style.opacity = '0';
      }
    }
    if (this.captionT > 0) {
      this.captionT -= dt;
      if (this.captionT <= 0) this.el.caption.style.opacity = '0';
    }
    const tension = this.audio?.tension ?? 0;
    const active = this.state === 'playing' || this.state === 'dying';
    this.el.vignette.style.opacity = active ? String(Math.min(1, tension * 1.1)) : '0';
    this.el.debug.classList.toggle('hidden', !this.debugOn);
    if (!active) {
      this.el.backBtn.classList.add('hidden');
      return;
    }
    const dir = this.director;
    this.el.dist.textContent = dir?.inFinale
      ? `LIGHTS ${Math.max(0, Math.ceil(this.lights.z - this.z))} m`
      : `${Math.floor(dir ? dir.metres : this.arc)} m`;
    this.el.speed.textContent = `${Math.round(this.v * 3.6)} km/h${this.onTrail ? '' : ' · off-trail'}`;
    this.el.cdist.textContent = this.settings.showDistance ? `it: ${Math.floor(this.creatureDist)} m` : '';
    this.el.flowBar.style.width = `${(this.adrenalineT > 0 ? this.adrenalineT / 6 : this.flow) * 100}%`;
    this.el.flowBar.classList.toggle('adrenaline', this.adrenalineT > 0);
    const spm = Math.round(this.cadence.spm(performance.now() / 1000));
    const smooth = spm > 0 && this.cadence.isSmooth();
    this.el.cadence.textContent = spm > 0 ? `${spm} strokes/min${smooth ? ' · SMOOTH' : ''}` : 'tap left / right to pedal';
    this.el.cadence.classList.toggle('smooth', smooth);
    this.el.backBtn.classList.toggle('hidden', !(this.state === 'playing' && this.crashT <= 0 && this.v < 1.5 && this.runTime > 2));
    const wantHint = matchMedia('(pointer: fine)').matches && !this.input.locked && !this.bot && this.state === 'playing';
    this.el.lockHint.classList.toggle('hidden', !wantHint);

    if (this.debugOn) {
      const info = this.renderer.info.render;
      this.el.debug.textContent = [
        `fps ${this.fps.toFixed(0)}  calls ${info.calls}  tris ${(info.triangles / 1000).toFixed(0)}k  tiles ${this.forest.tileCount}`,
        `pos ${this.x.toFixed(0)},${this.z.toFixed(0)}  yaw ${this.yaw.toFixed(2)}  grade ${this.grade.toFixed(2)}  ${this.onTrail ? 'trail' : 'offroad'}${this.inMud ? ' MUD' : ''}${this.inBush ? ' BUSH' : ''}`,
        `v ${this.v.toFixed(1)} m/s  spm ${spm}  bpm ${this.audio?.conductor.bpm}  flow ${this.flow.toFixed(2)}`,
        `creature d ${this.creatureDist.toFixed(1)}  v ${this.creatureSpeed.toFixed(1)}  catch ${this.catchTimer.toFixed(2)}  ${this.lungeState}`,
        `steer: ${this.input.locked ? 'mouse-look' : this.input.tiltActive ? 'tilt/drag' : 'drag/keys'}  seed ${this.seedStr}${this.bot ? '  BOT ' + this.bot : ''}`,
      ].join('\n');
    }
  }
}
