// All sound in the game is synthesized here with raw Web Audio: no asset downloads.
// Stems (drums, bass, pads, arp, horror) have their own gain so composed OGG/Opus stems can later
// replace the synth voices behind the same buses.
import { Conductor } from './Conductor';
import type { Beat } from './Conductor';

const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12);

// D minor with a Neapolitan Eb and a harmonic-minor A major: uneasy but still "musical".
const CHORDS: number[][] = [
  [50, 53, 57], // Dm
  [46, 50, 53], // Bb
  [51, 55, 58], // Eb
  [45, 49, 52], // A
];

export class AudioEngine {
  readonly ctx: AudioContext;
  readonly conductor: Conductor;
  private master: GainNode;
  private musicBus: GainNode;
  private musicFilter: BiquadFilterNode;
  private stems: Record<'drums' | 'bass' | 'pads' | 'arp' | 'horror', GainNode>;
  private reverb: ConvolverNode;
  private reverbSend: GainNode;
  private delay: DelayNode;
  private noise: AudioBuffer;
  private creaturePanner: PannerNode;
  private creatureGain: GainNode;
  private breathGain: GainNode;
  private horrorVoices: OscillatorNode[] = [];
  private droneOsc: OscillatorNode[] = [];
  private droneGain: GainNode;
  private started = false;
  readonly analyser: AnalyserNode;

  /** 0 = safe, 1 = about to be caught. Drives the mix. */
  tension = 0;
  flow = 0;
  adrenaline = false;
  creatureSilenced = false;

  constructor() {
    const AC: typeof AudioContext = (window as any).AudioContext || (window as any).webkitAudioContext;
    this.ctx = new AC({ latencyHint: 'interactive' });
    const ctx = this.ctx;
    this.conductor = new Conductor(ctx);

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(comp).connect(ctx.destination);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    comp.connect(this.analyser);

    this.musicFilter = ctx.createBiquadFilter();
    this.musicFilter.type = 'lowpass';
    this.musicFilter.frequency.value = 12000;
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = 0.8;
    this.musicBus.connect(this.musicFilter).connect(this.master);

    const mk = (v: number) => {
      const g = ctx.createGain();
      g.gain.value = v;
      g.connect(this.musicBus);
      return g;
    };
    this.stems = { drums: mk(1.0), bass: mk(0.45), pads: mk(0.18), arp: mk(0.22), horror: mk(0) };

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this.makeImpulse(2.8);
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 0.5;
    this.reverbSend.connect(this.reverb).connect(this.master);

    this.delay = ctx.createDelay(2);
    const fb = ctx.createGain();
    fb.gain.value = 0.38;
    const delayLp = ctx.createBiquadFilter();
    delayLp.frequency.value = 2500;
    this.delay.connect(delayLp).connect(fb).connect(this.delay);
    delayLp.connect(this.stems.arp);

    // Creature: positional audio behind the listener.
    const L = ctx.listener as any;
    if (L.forwardX) {
      L.forwardX.value = 0; L.forwardY.value = 0; L.forwardZ.value = -1;
      L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
    } else if (L.setOrientation) L.setOrientation(0, 0, -1, 0, 1, 0);
    this.creaturePanner = new PannerNode(ctx, {
      panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 10, rolloffFactor: 0.6, positionZ: 40,
    });
    this.creatureGain = ctx.createGain();
    this.creatureGain.gain.value = 1;
    this.creaturePanner.connect(this.creatureGain).connect(this.master);
    this.creatureGain.connect(this.reverbSend);

    this.breathGain = ctx.createGain();
    this.breathGain.gain.value = 0;
    this.droneGain = ctx.createGain();
    this.droneGain.gain.value = 0;
  }

  private makeImpulse(seconds: number): AudioBuffer {
    const len = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(2, len, this.ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const ch = buf.getChannelData(c);
      for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    }
    return buf;
  }

  async unlock() {
    // iOS: play through the ringer/silent switch like a music app
    try { const as = (navigator as any).audioSession; if (as) as.type = 'playback'; } catch { /* ignore */ }
    if (this.ctx.state !== 'running') await this.ctx.resume();
    // iOS needs a sound started inside the gesture.
    const s = this.ctx.createBufferSource();
    s.buffer = this.ctx.createBuffer(1, 1, 22050);
    s.connect(this.ctx.destination);
    s.start();
  }

  /** Context time at which the player HEARS audio scheduled for that time, mapped from a performance.now() timestamp. */
  heardTime(perfMs: number): number {
    const ctx = this.ctx as any;
    const ts = ctx.getOutputTimestamp?.();
    if (ts && ts.performanceTime > 0 && ts.contextTime > 0) {
      return ts.contextTime + (perfMs - ts.performanceTime) / 1000;
    }
    const lat = (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
    return this.ctx.currentTime - (performance.now() - perfMs) / 1000 - lat;
  }

  startRun(bpm: number) {
    const ctx = this.ctx;
    this.master.gain.cancelScheduledValues(ctx.currentTime);
    this.master.gain.setValueAtTime(0.9, ctx.currentTime);
    this.tension = 0;
    this.flow = 0;
    if (!this.started) {
      this.started = true;
      this.startBeds();
    }
    this.conductor.onBeat = (b) => this.scheduleBeat(b);
    this.conductor.start(ctx.currentTime + 0.35, bpm);
  }

  stopRun() {
    this.conductor.stop();
  }

  /** Abrupt cut to silence (death). */
  cut() {
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setValueAtTime(0, t);
    this.conductor.stop();
  }

  fadeIn() {
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setValueAtTime(0, t);
    this.master.gain.linearRampToValueAtTime(0.9, t + 0.5);
  }

  private startBeds() {
    const ctx = this.ctx;
    // Drone: low D + A, slowly beating.
    this.droneGain.connect(this.stems.pads);
    for (const [n, det] of [[38, -4], [45, 5], [26, 0]] as const) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = midi(n);
      o.detune.value = det;
      const lp = ctx.createBiquadFilter();
      lp.frequency.value = 220;
      o.connect(lp).connect(this.droneGain);
      o.start();
      this.droneOsc.push(o);
    }
    this.droneGain.gain.value = 0.35;

    // Horror cluster: high, detuned, tremolo. Only audible with tension.
    const trem = ctx.createOscillator();
    trem.frequency.value = 5.3;
    const tremDepth = ctx.createGain();
    tremDepth.gain.value = 0.4;
    const clusterGain = ctx.createGain();
    clusterGain.gain.value = 0.6;
    trem.connect(tremDepth).connect(clusterGain.gain);
    trem.start();
    for (const n of [86, 87, 93, 74]) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = midi(n);
      o.connect(clusterGain);
      o.start();
      this.horrorVoices.push(o);
    }
    clusterGain.connect(this.stems.horror);
    this.stems.horror.connect(this.reverbSend);

    // Creature breathing: looped noise through a resonant band, amplitude-modulated.
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 420;
    bp.Q.value = 3;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.7;
    const lfoAmt = ctx.createGain();
    lfoAmt.gain.value = 0.5;
    const breathAmp = ctx.createGain();
    breathAmp.gain.value = 0.5;
    lfo.connect(lfoAmt).connect(breathAmp.gain);
    lfo.start();
    src.connect(bp).connect(breathAmp).connect(this.breathGain).connect(this.creaturePanner);
    src.start();
  }

  // ---------- music sequencing ----------
  private scheduleBeat(b: Beat) {
    const { time: t, spb, index } = b;
    const bib = index % 4;
    const bar = Math.floor(index / 4);
    const chord = CHORDS[bar % CHORDS.length];
    const detune = (this.tension * 35) * (index % 2 ? 1 : -1);

    // Drums: a kick on every beat is the pedal pulse. Heavier taiko on the downbeat.
    this.kick(t, bib === 0 ? 1 : 0.8);
    this.knock(t, bib === 0);
    if (bib === 0) this.taiko(t, 0.5);
    if (bib === 2 && bar % 2 === 1) this.taiko(t + spb * 0.5, 0.3);
    this.hat(t + spb / 2, 0.11 + this.flow * 0.08);
    if (this.tension > 0.5 || this.adrenaline) {
      this.hat(t + spb / 4, 0.05);
      this.hat(t + (3 * spb) / 4, 0.05);
    }
    if (bib === 1 || bib === 3) this.rim(t, 0.16);

    // Bass: root pulse with an octave jump.
    const root = chord[0] - 12;
    this.bass(t, root + (bib === 3 ? 12 : 0), spb * 0.85, detune);

    // Pads on the bar line.
    if (bib === 0) for (const n of chord) this.pad(t, n + 12, spb * 4, detune);

    // Sparse eerie bells on 8ths.
    for (let k = 0; k < 2; k++) {
      if (Math.random() < 0.22 + this.flow * 0.15) {
        const n = chord[Math.floor(Math.random() * 3)] + 24 + (Math.random() < 0.3 ? 12 : 0);
        this.bell(t + k * spb * 0.5, n, detune);
      }
    }
    this.delay.delayTime.setValueAtTime(spb * 0.75, t);
  }

  private env(g: GainNode, t: number, peak: number, attack: number, decay: number) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  /** The pedal cue: a dry, mid-range knock that small phone/laptop speakers reproduce. */
  private knock(t: number, accent: boolean) {
    const o = this.ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(accent ? 1100 : 800, t);
    o.frequency.exponentialRampToValueAtTime(accent ? 700 : 520, t + 0.06);
    const g = this.ctx.createGain();
    this.env(g, t, accent ? 0.55 : 0.42, 0.001, 0.09);
    o.connect(g).connect(this.stems.drums);
    o.start(t);
    o.stop(t + 0.12);
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2400;
    bp.Q.value = 2;
    const ng = this.ctx.createGain();
    this.env(ng, t, 0.5, 0.001, 0.03);
    s.connect(bp).connect(ng).connect(this.stems.drums);
    s.start(t, Math.random());
    s.stop(t + 0.05);
  }

  private kick(t: number, v: number) {
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.frequency.setValueAtTime(190, t);
    o.frequency.exponentialRampToValueAtTime(48, t + 0.14);
    this.env(g, t, v, 0.003, 0.35);
    o.connect(g).connect(this.stems.drums);
    o.start(t);
    o.stop(t + 0.4);
  }

  private taiko(t: number, v: number) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    const lp = this.ctx.createBiquadFilter();
    lp.frequency.value = 260;
    lp.Q.value = 4;
    const g = this.ctx.createGain();
    this.env(g, t, v * 1.6, 0.004, 0.5);
    s.connect(lp).connect(g).connect(this.stems.drums);
    g.connect(this.reverbSend);
    s.start(t, Math.random());
    s.stop(t + 0.6);
  }

  private hat(t: number, v: number) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 7000;
    const g = this.ctx.createGain();
    this.env(g, t, v, 0.002, 0.05);
    s.connect(hp).connect(g).connect(this.stems.drums);
    s.start(t, Math.random());
    s.stop(t + 0.08);
  }

  private rim(t: number, v: number) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1700;
    bp.Q.value = 6;
    const g = this.ctx.createGain();
    this.env(g, t, v * 2, 0.002, 0.09);
    s.connect(bp).connect(g).connect(this.stems.drums);
    s.start(t, Math.random());
    s.stop(t + 0.12);
  }

  private bass(t: number, n: number, len: number, detune: number) {
    const o = this.ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = midi(n);
    o.detune.value = detune * 0.3;
    const lp = this.ctx.createBiquadFilter();
    lp.frequency.setValueAtTime(600, t);
    lp.frequency.exponentialRampToValueAtTime(120, t + len);
    const g = this.ctx.createGain();
    this.env(g, t, 0.6, 0.01, len);
    o.connect(lp).connect(g).connect(this.stems.bass);
    o.start(t);
    o.stop(t + len + 0.05);
  }

  private pad(t: number, n: number, len: number, detune: number) {
    for (const d of [-9, 9]) {
      const o = this.ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = midi(n);
      o.detune.value = d + detune;
      const lp = this.ctx.createBiquadFilter();
      lp.frequency.value = 700 + this.flow * 1200;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.18, t + len * 0.4);
      g.gain.linearRampToValueAtTime(0.0001, t + len * 1.05);
      o.connect(lp).connect(g).connect(this.stems.pads);
      g.connect(this.reverbSend);
      o.start(t);
      o.stop(t + len * 1.1);
    }
  }

  private bell(t: number, n: number, detune: number) {
    const o = this.ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = midi(n);
    o.detune.value = detune * 1.5;
    const g = this.ctx.createGain();
    this.env(g, t, 0.25, 0.005, 1.4);
    o.connect(g);
    g.connect(this.stems.arp);
    g.connect(this.delay);
    g.connect(this.reverbSend);
    o.start(t);
    o.stop(t + 1.5);
  }

  // ---------- gameplay SFX ----------
  pedalClick(perfect: boolean) {
    // freewheel/chain tick on each stroke; 'perfect' = smooth rhythm
    const t = this.ctx.currentTime;
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = perfect ? 5200 : 3800;
    bp.Q.value = 8;
    const g = this.ctx.createGain();
    this.env(g, t, perfect ? 0.5 : 0.35, 0.001, 0.04);
    s.connect(bp).connect(g).connect(this.master);
    s.start(t, Math.random());
    s.stop(t + 0.06);
    if (perfect) {
      // wheel hum: a soft pitched shimmer tied to the chord
      const o = this.ctx.createOscillator();
      o.frequency.value = midi(74 + (Math.random() < 0.5 ? 0 : 7));
      const og = this.ctx.createGain();
      this.env(og, t, 0.05, 0.005, 0.25);
      o.connect(og).connect(this.master);
      o.start(t);
      o.stop(t + 0.3);
    }
  }

  chainClunk() {
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'square';
    o.frequency.setValueAtTime(110, t);
    o.frequency.exponentialRampToValueAtTime(55, t + 0.15);
    const g = this.ctx.createGain();
    this.env(g, t, 0.3, 0.002, 0.18);
    const lp = this.ctx.createBiquadFilter();
    lp.frequency.value = 900;
    o.connect(lp).connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.22);
    // music stutters: dip the music filter briefly
    this.musicFilter.frequency.cancelScheduledValues(t);
    this.musicFilter.frequency.setValueAtTime(500, t);
    this.musicFilter.frequency.exponentialRampToValueAtTime(this.baseCutoff(), t + 0.35);
  }

  private baseCutoff() {
    return this.adrenaline ? 16000 : 12000 - this.tension * 9000;
  }

  roar(intensity: number) {
    if (this.creatureSilenced) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const dur = 1.1 + intensity * 0.8;
    const s = ctx.createBufferSource();
    s.buffer = this.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2.5;
    bp.frequency.setValueAtTime(520, t);
    bp.frequency.exponentialRampToValueAtTime(140, t + dur);
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(70, t);
    o.frequency.exponentialRampToValueAtTime(38, t + dur);
    const trem = ctx.createOscillator();
    trem.frequency.value = 23;
    const tremG = ctx.createGain();
    tremG.gain.value = 0.5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.6 + intensity * 0.9, t + 0.15);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    trem.connect(tremG).connect(g.gain);
    s.connect(bp).connect(g);
    o.connect(g);
    g.connect(this.creaturePanner);
    s.start(t, Math.random());
    o.start(t);
    trem.start(t);
    s.stop(t + dur);
    o.stop(t + dur);
    trem.stop(t + dur);
  }

  /** Distant tree snap, panned somewhere behind. */
  woodSnap(x: number, z: number) {
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const p = new PannerNode(ctx, { panningModel: 'HRTF', refDistance: 10, rolloffFactor: 0.5, positionX: x, positionZ: z });
    p.connect(this.master);
    p.connect(this.reverbSend);
    for (let k = 0; k < 3; k++) {
      const tt = t + k * (0.03 + Math.random() * 0.06);
      const s = ctx.createBufferSource();
      s.buffer = this.noise;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 1500 + Math.random() * 1500;
      const g = ctx.createGain();
      this.env(g, tt, 0.5, 0.001, 0.08 + Math.random() * 0.1);
      s.connect(hp).connect(g).connect(p);
      s.start(tt, Math.random());
      s.stop(tt + 0.25);
    }
  }

  whisper(x: number, z: number) {
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const p = new PannerNode(ctx, { panningModel: 'HRTF', refDistance: 8, rolloffFactor: 0.4, positionX: x, positionZ: z });
    p.connect(this.master);
    p.connect(this.reverbSend);
    const s = ctx.createBufferSource();
    s.buffer = this.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(900, t);
    bp.frequency.linearRampToValueAtTime(2600, t + 1.4);
    bp.Q.value = 9;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.7, t + 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
    s.connect(bp).connect(g).connect(p);
    s.start(t, Math.random());
    s.stop(t + 1.7);
  }

  heartbeat(v: number) {
    const ctx = this.ctx;
    const t = ctx.currentTime;
    for (const [dt, a] of [[0, 1], [0.22, 0.7]] as const) {
      const o = ctx.createOscillator();
      o.frequency.setValueAtTime(65, t + dt);
      o.frequency.exponentialRampToValueAtTime(38, t + dt + 0.12);
      const g = ctx.createGain();
      this.env(g, t + dt, v * a, 0.004, 0.18);
      o.connect(g).connect(this.master);
      o.start(t + dt);
      o.stop(t + dt + 0.25);
    }
  }

  private wind: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  /** Rushing air that grows with speed. */
  setWind(speed: number) {
    const ctx = this.ctx;
    if (!this.wind) {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      this.windFilter = ctx.createBiquadFilter();
      this.windFilter.type = 'bandpass';
      this.windFilter.Q.value = 0.6;
      this.wind = ctx.createGain();
      this.wind.gain.value = 0;
      src.connect(this.windFilter).connect(this.wind).connect(this.master);
      src.start();
    }
    const t = ctx.currentTime;
    const k = Math.min(1, speed / 25);
    this.wind.gain.setTargetAtTime(k * k * 0.35, t, 0.2);
    this.windFilter!.frequency.setTargetAtTime(300 + k * 1500, t, 0.2);
  }

  /** Crash into a tree / rock. */
  thud() {
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.frequency.setValueAtTime(140, t);
    o.frequency.exponentialRampToValueAtTime(35, t + 0.3);
    const g = this.ctx.createGain();
    this.env(g, t, 1.0, 0.002, 0.45);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.5);
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    const lp = this.ctx.createBiquadFilter();
    lp.frequency.value = 1800;
    const ng = this.ctx.createGain();
    this.env(ng, t, 0.8, 0.002, 0.3);
    s.connect(lp).connect(ng).connect(this.master);
    s.start(t, Math.random());
    s.stop(t + 0.4);
  }

  private distCurve: Float32Array | null = null;
  private distortion(): WaveShaperNode {
    if (!this.distCurve) {
      const n = 1024;
      this.distCurve = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * 2 - 1;
        this.distCurve[i] = Math.tanh(x * 4) * 0.9;
      }
    }
    const w = this.ctx.createWaveShaper();
    w.curve = this.distCurve as Float32Array<ArrayBuffer>;
    w.oversample = '2x';
    return w;
  }

  /**
   * The creature's scream: a choir of torn, detuned voices sliding up then collapsing,
   * pushed through vocal formants and distortion, positioned on the creature.
   */
  scream(intensity = 1, near = false) {
    if (this.creatureSilenced && !near) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const dur = 1.2 + Math.random() * 0.9;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, t);
    out.gain.exponentialRampToValueAtTime(0.5 + intensity * 0.6, t + 0.08);
    out.gain.setValueAtTime(0.5 + intensity * 0.6, t + dur * 0.6);
    out.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const dist = this.distortion();
    dist.connect(out);
    out.connect(near ? this.master : this.creaturePanner);
    out.connect(this.reverbSend);
    const voices = 4;
    for (let v = 0; v < voices; v++) {
      const base = 380 + Math.random() * 320;
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(base * 0.7, t);
      o.frequency.exponentialRampToValueAtTime(base * (1.5 + Math.random() * 0.6), t + dur * 0.35);
      o.frequency.exponentialRampToValueAtTime(base * 0.45, t + dur);
      const vib = ctx.createOscillator();
      vib.frequency.value = 6 + Math.random() * 9;
      const vibAmt = ctx.createGain();
      vibAmt.gain.value = base * 0.06;
      vib.connect(vibAmt).connect(o.frequency);
      // two vowel formants ("aah" sliding to "eee")
      for (const [f0, f1, q] of [[800, 400, 6], [1200, 2600, 8]] as const) {
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = q;
        bp.frequency.setValueAtTime(f0, t);
        bp.frequency.linearRampToValueAtTime(f1, t + dur);
        const g = ctx.createGain();
        g.gain.value = 0.5 / voices;
        o.connect(bp).connect(g).connect(dist);
      }
      o.start(t);
      vib.start(t);
      o.stop(t + dur);
      vib.stop(t + dur);
    }
    // breath noise riding the scream
    const s = ctx.createBufferSource();
    s.buffer = this.noise;
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.value = 2200;
    hp.Q.value = 1;
    const ng = ctx.createGain();
    ng.gain.value = 0.25;
    s.connect(hp).connect(ng).connect(dist);
    s.start(t, Math.random());
    s.stop(t + dur);
  }

  /** A low, wet, many-throated groan. */
  groan() {
    if (this.creatureSilenced) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const dur = 1.8 + Math.random() * 1.2;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, t);
    out.gain.exponentialRampToValueAtTime(0.9, t + 0.4);
    out.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const dist = this.distortion();
    dist.connect(out);
    out.connect(this.creaturePanner);
    out.connect(this.reverbSend);
    for (let v = 0; v < 3; v++) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      const f = 55 + v * 23 + Math.random() * 10;
      o.frequency.setValueAtTime(f, t);
      o.frequency.linearRampToValueAtTime(f * (0.7 + Math.random() * 0.2), t + dur);
      const trem = ctx.createOscillator();
      trem.frequency.value = 9 + Math.random() * 14; // vocal-fry rattle
      const tg = ctx.createGain();
      tg.gain.value = 0.5;
      const amp = ctx.createGain();
      amp.gain.value = 0.5;
      trem.connect(tg).connect(amp.gain);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(500, t);
      bp.frequency.linearRampToValueAtTime(300, t + dur);
      bp.Q.value = 3;
      o.connect(bp).connect(amp).connect(dist);
      o.start(t);
      trem.start(t);
      o.stop(t + dur);
      trem.stop(t + dur);
    }
  }

  /** Wet slap of a hand hitting the ground as it crawls. */
  slap(x: number, z: number, v = 0.6) {
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const p = new PannerNode(ctx, { panningModel: 'HRTF', refDistance: 8, rolloffFactor: 0.7, positionX: x, positionZ: z });
    p.connect(this.master);
    const s = ctx.createBufferSource();
    s.buffer = this.noise;
    const lp = ctx.createBiquadFilter();
    lp.frequency.value = 700 + Math.random() * 600;
    const g = ctx.createGain();
    this.env(g, t, v, 0.002, 0.12);
    s.connect(lp).connect(g).connect(p);
    s.start(t, Math.random());
    s.stop(t + 0.2);
  }

  /** Ragged panicked breath (after a crash). */
  gasp() {
    const t = this.ctx.currentTime;
    for (let k = 0; k < 3; k++) {
      const tt = t + k * 0.42;
      const s = this.ctx.createBufferSource();
      s.buffer = this.noise;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 2;
      bp.frequency.setValueAtTime(k % 2 ? 900 : 1400, tt);
      bp.frequency.linearRampToValueAtTime(k % 2 ? 700 : 1900, tt + 0.3);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, tt);
      g.gain.exponentialRampToValueAtTime(0.35, tt + 0.08);
      g.gain.exponentialRampToValueAtTime(0.0001, tt + 0.35);
      s.connect(bp).connect(g).connect(this.master);
      s.start(tt, Math.random());
      s.stop(tt + 0.4);
    }
  }

  /** Bone crunch for the kill animations. */
  crunch() {
    const t = this.ctx.currentTime;
    for (let k = 0; k < 4; k++) {
      const tt = t + k * (0.015 + Math.random() * 0.03);
      const s = this.ctx.createBufferSource();
      s.buffer = this.noise;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 900 + Math.random() * 1800;
      bp.Q.value = 3;
      const g = this.ctx.createGain();
      this.env(g, tt, 0.9, 0.001, 0.05 + Math.random() * 0.06);
      s.connect(bp).connect(g).connect(this.master);
      s.start(tt, Math.random());
      s.stop(tt + 0.15);
    }
  }

  /** Wet squelch when rolling into mud. */
  squelch() {
    const t = this.ctx.currentTime;
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 5;
    bp.frequency.setValueAtTime(300, t);
    bp.frequency.exponentialRampToValueAtTime(900, t + 0.25);
    const g = this.ctx.createGain();
    this.env(g, t, 0.9, 0.01, 0.3);
    s.connect(bp).connect(g).connect(this.master);
    s.start(t, Math.random());
    s.stop(t + 0.4);
  }

  /** Per-frame mix update from gameplay state. */
  updateMix(creatureDist: number, sway: number) {
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const ten = this.tension;
    const p = this.creaturePanner;
    p.positionX.setTargetAtTime(sway, t, 0.1);
    p.positionZ.setTargetAtTime(Math.max(3, creatureDist), t, 0.1);
    const breath = this.creatureSilenced ? 0 : Math.max(0, 1 - creatureDist / 45) * 0.9;
    this.breathGain.gain.setTargetAtTime(breath, t, this.creatureSilenced ? 0.05 : 0.3);
    this.stems.horror.gain.setTargetAtTime(ten * ten * 0.07, t, 0.4);
    this.droneGain.gain.setTargetAtTime(0.25 + ten * 0.5, t, 0.5);
    this.stems.drums.gain.setTargetAtTime(1.0 + ten * 0.2, t, 0.4);
    this.stems.pads.gain.setTargetAtTime(this.creatureSilenced ? 0.05 : 0.22, t, 0.3);
    for (const o of this.horrorVoices) o.detune.setTargetAtTime(Math.sin(t * 0.7) * 40 * ten, t, 0.3);
    for (const o of this.droneOsc) o.detune.setTargetAtTime(Math.sin(t * 0.31) * 25 * ten, t, 0.5);
    if (this.musicFilter.frequency.value > 400) this.musicFilter.frequency.setTargetAtTime(this.baseCutoff(), t, 0.5);
  }
}
