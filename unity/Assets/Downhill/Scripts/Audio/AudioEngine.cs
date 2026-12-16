// All sound in the game is synthesized here, sample by sample, on Unity's audio thread:
// no audio assets. Ported from the Web Audio version. Stems (drums, bass, pads, arp, horror)
// have their own gain so composed stems could later replace the synth voices.
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Threading.Tasks;
using UnityEngine;
using Random = System.Random;

namespace Downhill.Audio
{
    [RequireComponent(typeof(AudioSource))]
    public sealed class AudioEngine : MonoBehaviour
    {
        static float Midi(float n) => 440f * Mathf.Pow(2, (n - 69) / 12f);

        // D minor with a Neapolitan Eb and a harmonic-minor A major: uneasy but still "musical".
        static readonly int[] droneNotes = { 38, 45, 26 };
        static readonly float[] droneDet = { -4, 5, 0 };
        static readonly int[] horrorNotes = { 86, 87, 93, 74 };
        static readonly int[][] Chords = { new[] { 50, 53, 57 }, new[] { 46, 50, 53 }, new[] { 51, 55, 58 }, new[] { 45, 49, 52 } };

        // ---- state shared with the game (written on the main thread) ----
        public volatile float tension;      // 0 = safe, 1 = about to be caught
        public volatile float flow;
        public volatile bool adrenaline;
        public volatile bool creatureSilenced;
        public volatile float targetBpm = 60;
        public volatile int currentBpm = 60;
        public volatile bool paused;
        volatile float windTarget, windFreqTarget = 300, creatureDist = 40, sway;
        volatile bool running, beds;
        volatile float masterTarget = 0.9f;
        volatile bool masterCut;
        volatile int musicDip; // chain clunk: dip the music filter

        Mix mix;
        float sr;
        readonly ConcurrentQueue<Voice> incoming = new ConcurrentQueue<Voice>();
        readonly List<Voice> voices = new List<Voice>(128);
        Reverb reverb;
        readonly Random rnd = new Random();      // main thread (locked)
        readonly Random beatRnd = new Random();  // audio thread only

        // smoothed params (audio thread)
        float master = 0, masterFade = 1, droneG, horrorG, breathG, windG, windF = 300, drumsG = 1, padsG = 0.22f, musicCut = 12000, musicCutTarget = 12000;
        Biquad musicLpL, musicLpR, windBp, breathBp, delayLp;
        Biquad[] droneLp;
        double[] dronePh = new double[3], horrorPh = new double[4];
        double tremPh, breathPh, bedTime;
        int windNoise, breathNoise;
        float[] delayBuf;
        int delayPos, delaySamples;
        long clock, nextBeat;
        int beatIndex;
        float bpm = 60;
        float creatureXs, creatureZs = 40;

        void Awake()
        {
            sr = AudioSettings.outputSampleRate;
            mix = new Mix(sr);
            reverb = new Reverb(sr);
            musicLpL = new Biquad(FilterType.Lowpass, sr);
            musicLpR = new Biquad(FilterType.Lowpass, sr);
            windBp = new Biquad(FilterType.Bandpass, sr);
            breathBp = new Biquad(FilterType.Bandpass, sr);
            breathBp.Set(420, 3);
            delayLp = new Biquad(FilterType.Lowpass, sr);
            delayLp.Set(2500, 0.707f);
            droneLp = new[] { new Biquad(FilterType.Lowpass, sr), new Biquad(FilterType.Lowpass, sr), new Biquad(FilterType.Lowpass, sr) };
            foreach (var b in droneLp) b.Set(220, 0.707f);
            delayBuf = new float[(int)(sr * 2)];
            delaySamples = (int)(sr * 0.5f);
            var src = GetComponent<AudioSource>();
            src.playOnAwake = false;
            src.spatialBlend = 0;
            src.loop = true;
            src.clip = null;
            src.Play();
        }

        // ---------------- lifecycle ----------------
        public void StartRun(float startBpm)
        {
            masterCut = false;
            masterTarget = 0.9f;
            tension = 0;
            flow = 0;
            beds = true;
            targetBpm = startBpm;
            pendingStart = startBpm;
        }

        volatile float pendingStart = -1;

        public void StopRun() => running = false;

        /// <summary>Abrupt cut to silence (death).</summary>
        public void Cut()
        {
            masterCut = true;
            running = false;
        }

        public void FadeIn()
        {
            masterCut = false;
            masterTarget = 0.9f;
            fadeReq = true;
        }

        volatile bool fadeReq;

        void Play(Voice v) => incoming.Enqueue(v);

        // ---------------- the render loop ----------------
        void OnAudioFilterRead(float[] data, int channels)
        {
            int frames = data.Length / channels;
            if (paused)
            {
                Array.Clear(data, 0, data.Length);
                return;
            }
            while (incoming.TryDequeue(out var v)) voices.Add(v);
            if (pendingStart > 0)
            {
                bpm = pendingStart;
                pendingStart = -1;
                running = true;
                beatIndex = 0;
                nextBeat = clock + (long)(sr * 0.35f);
            }
            if (fadeReq) { fadeReq = false; master = 0; }

            float dt = 1f / sr;
            float ten = tension;
            // per-block smoothing targets (setTargetAtTime equivalents)
            float kFast = 1 - Mathf.Exp(-frames / (sr * 0.1f));
            float kMid = 1 - Mathf.Exp(-frames / (sr * 0.3f));
            float kSlow = 1 - Mathf.Exp(-frames / (sr * 0.5f));
            creatureXs += (sway - creatureXs) * kFast;
            creatureZs += (Mathf.Max(3, creatureDist) - creatureZs) * kFast;
            mix.creatureX = creatureXs;
            mix.creatureZ = creatureZs;
            float breathT = creatureSilenced ? 0 : Mathf.Max(0, 1 - creatureDist / 45f) * 0.9f;
            breathG += (breathT - breathG) * (creatureSilenced ? 1 - Mathf.Exp(-frames / (sr * 0.05f)) : kMid);
            horrorG += (ten * ten * 0.07f - horrorG) * (1 - Mathf.Exp(-frames / (sr * 0.4f)));
            droneG += ((beds ? 0.25f + ten * 0.5f : 0) - droneG) * kSlow;
            drumsG += (1.0f + ten * 0.2f - drumsG) * (1 - Mathf.Exp(-frames / (sr * 0.4f)));
            padsG += ((creatureSilenced ? 0.05f : 0.22f) - padsG) * kMid;
            float kWind = 1 - Mathf.Exp(-frames / (sr * 0.2f));
            windG += (windTarget - windG) * kWind;
            windF += (windFreqTarget - windF) * kWind;
            windBp.Set(windF, 0.6f);
            float baseCut = adrenaline ? 16000 : 12000 - ten * 9000;
            if (musicDip > 0) { musicDip = 0; musicCut = 500; }
            musicCutTarget = baseCut;
            if (musicCut < musicCutTarget) musicCut = Mathf.Min(musicCutTarget, musicCut * Mathf.Pow(musicCutTarget / 500f, frames / (sr * 0.35f)));
            else musicCut += (musicCutTarget - musicCut) * kSlow;
            musicLpL.Set(musicCut, 0.707f);
            musicLpR.Set(musicCut, 0.707f);
            float horrorDetune = (float)Math.Sin(bedTime * 0.7) * 40 * ten;
            float droneDetune = (float)Math.Sin(bedTime * 0.31) * 25 * ten;
            Mix.Spatial(creatureXs, creatureZs, 10, 0.6f, out float cg, out float cpan, out float cback);

            long blockEnd = clock + frames;
            // conductor: schedule beats that start inside this block (tempo changes on bar lines)
            while (running && nextBeat < blockEnd)
            {
                if (beatIndex % 4 == 0) bpm = targetBpm;
                float spb = 60f / bpm;
                currentBpm = Mathf.RoundToInt(bpm);
                ScheduleBeat(beatIndex, (int)Math.Max(0, nextBeat - clock), spb);
                nextBeat += (long)(spb * sr);
                beatIndex++;
            }

            float masterStep = 1f / (sr * 0.5f);

            for (int i = 0; i < frames; i++)
            {
                float drums = 0, bass = 0, pads = 0, arp = 0, horror = 0;
                float mL = 0, mR = 0, rv = 0, dl = 0;
                for (int k = voices.Count - 1; k >= 0; k--)
                {
                    var v = voices[k];
                    if (v.startDelay > 0) { v.startDelay--; continue; }
                    if (!v.Next(mix, out float s)) { voices.RemoveAt(k); continue; }
                    float pan = v.pan, g = 1;
                    if (v.bus == Bus.Creature || v.spatial)
                    {
                        float x = v.followCreature || v.bus == Bus.Creature ? creatureXs : v.sx;
                        float z = v.followCreature || v.bus == Bus.Creature ? creatureZs : v.sz;
                        Mix.Spatial(x, z, v.refDist, v.rolloff, out g, out pan, out _);
                    }
                    s *= g;
                    rv += s * v.reverb;
                    dl += s * v.delaySend;
                    switch (v.bus)
                    {
                        case Bus.Drums: drums += s; break;
                        case Bus.Bass: bass += s; break;
                        case Bus.Pads: pads += s; break;
                        case Bus.Arp: arp += s; break;
                        case Bus.Horror: horror += s; break;
                        default:
                            mL += s * Mathf.Sqrt(0.5f * (1 - pan));
                            mR += s * Mathf.Sqrt(0.5f * (1 + pan));
                            break;
                    }
                }

                if (beds)
                {
                    bedTime += dt;
                    // drone: low D + A, slowly beating
                    float drone = 0;
                    for (int d = 0; d < 3; d++)
                    {
                        dronePh[d] += Midi(droneNotes[d]) * Mathf.Pow(2, (droneDet[d] + droneDetune) / 1200f) / sr;
                        dronePh[d] -= Math.Floor(dronePh[d]);
                        drone += droneLp[d].Process((float)(2 * dronePh[d] - 1));
                    }
                    pads += drone * droneG;
                    // horror cluster: high, detuned, tremolo
                    tremPh += 5.3 / sr;
                    float cluster = 0;
                    for (int h = 0; h < 4; h++)
                    {
                        horrorPh[h] += Midi(horrorNotes[h]) * Mathf.Pow(2, horrorDetune / 1200f) / sr;
                        horrorPh[h] -= Math.Floor(horrorPh[h]);
                        cluster += (float)Math.Sin(2 * Math.PI * horrorPh[h]);
                    }
                    float hs = cluster * (0.6f + 0.4f * (float)Math.Sin(2 * Math.PI * tremPh)) * horrorG;
                    horror += hs;
                    rv += hs * 0.5f;
                    // creature breathing: noise through a resonant band, amplitude-modulated
                    breathPh += 0.7 / sr;
                    float br = breathBp.Process(mix.noise[breathNoise]) * (0.5f + 0.5f * (float)Math.Sin(2 * Math.PI * breathPh)) * breathG * cg;
                    if (++breathNoise >= mix.noise.Length) breathNoise = 0;
                    mL += br * Mathf.Sqrt(0.5f * (1 - cpan));
                    mR += br * Mathf.Sqrt(0.5f * (1 + cpan));
                    rv += br * 0.5f;
                    // wind
                    float w = windBp.Process(mix.noise[(windNoise + 7919) % mix.noise.Length]) * windG;
                    if (++windNoise >= mix.noise.Length) windNoise = 0;
                    mL += w;
                    mR += w;
                }

                // bell echo: feedback delay, low-passed, into the arp stem
                int rp = delayPos - delaySamples;
                if (rp < 0) rp += delayBuf.Length;
                float echo = delayLp.Process(delayBuf[rp]);
                delayBuf[delayPos] = dl + echo * 0.38f;
                if (++delayPos >= delayBuf.Length) delayPos = 0;
                arp += echo;

                float music = (drums * drumsG + bass * 0.45f + pads * padsG + arp * 0.22f + horror) * 0.8f;
                float musL = musicLpL.Process(music), musR = musicLpR.Process(music);
                reverb.Process(rv * 0.5f, out float revL, out float revR);
                float l = musL + mL + revL, r = musR + mR + revR;

                // master gain (fade in over 0.5 s, cut instantly) and a soft compressor
                float target = masterCut ? 0 : masterTarget;
                if (masterCut) master = 0;
                else if (master < target) master = Mathf.Min(target, master + masterStep);
                else master = target;
                l = SoftClip(l * master);
                r = SoftClip(r * master);
                for (int c = 0; c < channels; c++) data[i * channels + c] = c % 2 == 0 ? l : r;
            }
            clock = blockEnd;
            if (voices.Count > 400) voices.RemoveRange(0, voices.Count - 400);
        }

        static float SoftClip(float x)
        {
            // gentle knee from about -14 dBFS, like the Web Audio compressor + headroom
            float a = Mathf.Abs(x);
            if (a < 0.2f) return x;
            float y = 0.2f + (float)Math.Tanh((a - 0.2f) * 1.25f) * 0.75f;
            return x < 0 ? -y : y;
        }

        // ---------------- music sequencing (audio thread) ----------------
        Note N(Bus bus, int start) => new Note { bus = bus, startDelay = start };

        void ScheduleBeat(int index, int at, float spb)
        {
            int bib = index % 4;
            int bar = index / 4;
            var chord = Chords[bar % Chords.Length];
            float ten = tension, fl = flow;
            float detune = ten * 35 * (index % 2 == 1 ? 1 : -1);
            int S(float sec) => at + (int)(sec * sr);

            // Drums: a kick on every beat is the pedal pulse. Heavier taiko on the downbeat.
            Kick(at, bib == 0 ? 1 : 0.8f);
            Knock(at, bib == 0);
            if (bib == 0) Taiko(at, 0.5f);
            if (bib == 2 && bar % 2 == 1) Taiko(S(spb * 0.5f), 0.3f);
            Hat(S(spb / 2), 0.11f + fl * 0.08f);
            if (ten > 0.5f || adrenaline)
            {
                Hat(S(spb / 4), 0.05f);
                Hat(S(3 * spb / 4), 0.05f);
            }
            if (bib == 1 || bib == 3) Rim(at, 0.16f);

            // Bass: root pulse with an octave jump.
            int root = chord[0] - 12;
            float len = spb * 0.85f;
            voices.Add(new Note
            {
                bus = Bus.Bass, startDelay = at, wave = Wave.Saw, f0 = Midi(root + (bib == 3 ? 12 : 0)), detuneCents = detune * 0.3f,
                filter = FilterType.Lowpass, ff0 = 600, ff1 = 120, fglide = len, peak = 0.6f, attack = 0.01f, decay = len,
            });

            // Pads on the bar line.
            if (bib == 0)
                foreach (int n in chord)
                    for (int d = -9; d <= 9; d += 18)
                        voices.Add(new Note
                        {
                            bus = Bus.Pads, startDelay = at, wave = Wave.Saw, f0 = Midi(n + 12), detuneCents = d + detune,
                            filter = FilterType.Lowpass, ff0 = 700 + fl * 1200, env = EnvKind.Linear, peak = 0.18f,
                            attack = spb * 4 * 0.4f, decay = spb * 4 * 0.65f, reverb = 1,
                        });

            // Sparse eerie bells on 8ths.
            for (int k = 0; k < 2; k++)
                if (beatRnd.NextDouble() < 0.22 + fl * 0.15)
                {
                    int n = chord[beatRnd.Next(3)] + 24 + (beatRnd.NextDouble() < 0.3 ? 12 : 0);
                    voices.Add(new Note
                    {
                        bus = Bus.Arp, startDelay = S(k * spb * 0.5f), wave = Wave.Triangle, f0 = Midi(n), detuneCents = detune * 1.5f,
                        peak = 0.25f, attack = 0.005f, decay = 1.4f, delaySend = 1, reverb = 1,
                    });
                }
            delaySamples = Mathf.Clamp((int)(spb * 0.75f * sr), 1, delayBuf.Length - 1);
        }

        void Kick(int at, float v) => voices.Add(new Note { bus = Bus.Drums, startDelay = at, f0 = 190, f1 = 48, glide = 0.14f, peak = v, attack = 0.003f, decay = 0.35f });

        /// <summary>The pedal cue: a dry, mid-range knock that small phone/laptop speakers reproduce.</summary>
        void Knock(int at, bool accent)
        {
            voices.Add(new Note
            {
                bus = Bus.Drums, startDelay = at, wave = Wave.Triangle, f0 = accent ? 1100 : 800, f1 = accent ? 700 : 520, glide = 0.06f,
                peak = accent ? 0.55f : 0.42f, attack = 0.001f, decay = 0.09f,
            });
            voices.Add(new Note { bus = Bus.Drums, startDelay = at, wave = Wave.Noise, filter = FilterType.Bandpass, ff0 = 2400, fq = 2, peak = 0.5f, attack = 0.001f, decay = 0.03f });
        }

        void Taiko(int at, float v) => voices.Add(new Note
        {
            bus = Bus.Drums, startDelay = at, wave = Wave.Noise, filter = FilterType.Lowpass, ff0 = 260, fq = 4,
            peak = v * 1.6f, attack = 0.004f, decay = 0.5f, reverb = 1,
        });

        void Hat(int at, float v) => voices.Add(new Note { bus = Bus.Drums, startDelay = at, wave = Wave.Noise, filter = FilterType.Highpass, ff0 = 7000, peak = v, attack = 0.002f, decay = 0.05f });

        void Rim(int at, float v) => voices.Add(new Note { bus = Bus.Drums, startDelay = at, wave = Wave.Noise, filter = FilterType.Bandpass, ff0 = 1700, fq = 6, peak = v * 2, attack = 0.002f, decay = 0.09f });

        // ---------------- gameplay SFX (main thread) ----------------
        float R() { lock (rnd) return (float)rnd.NextDouble(); }

        public void PedalClick(bool perfect)
        {
            // freewheel/chain tick on each stroke; 'perfect' = smooth rhythm
            Play(new Note { wave = Wave.Noise, filter = FilterType.Bandpass, ff0 = perfect ? 5200 : 3800, fq = 8, peak = perfect ? 0.5f : 0.35f, attack = 0.001f, decay = 0.04f });
            if (perfect) Play(new Note { f0 = Midi(74 + (R() < 0.5f ? 0 : 7)), peak = 0.05f, attack = 0.005f, decay = 0.25f });
        }

        public void ChainClunk()
        {
            Play(new Note { wave = Wave.Square, f0 = 110, f1 = 55, glide = 0.15f, filter = FilterType.Lowpass, ff0 = 900, peak = 0.3f, attack = 0.002f, decay = 0.18f });
            musicDip = 1; // music stutters
        }

        public void Roar(float intensity)
        {
            if (creatureSilenced) return;
            float dur = 1.1f + intensity * 0.8f;
            float pk = 0.6f + intensity * 0.9f;
            Play(new Note { bus = Bus.Creature, wave = Wave.Noise, filter = FilterType.Bandpass, ff0 = 520, ff1 = 140, fglide = dur, fq = 2.5f, peak = pk, attack = 0.15f, decay = dur - 0.15f, tremHz = 23, tremDepth = 0.5f, reverb = 1 });
            Play(new Note { bus = Bus.Creature, wave = Wave.Saw, f0 = 70, f1 = 38, glide = dur, peak = pk, attack = 0.15f, decay = dur - 0.15f, tremHz = 23, tremDepth = 0.5f, reverb = 1 });
        }

        /// <summary>Distant tree snap, somewhere behind. x = right, z = behind.</summary>
        public void WoodSnap(float x, float z)
        {
            float at = 0;
            for (int k = 0; k < 3; k++)
            {
                at += k == 0 ? 0 : 0.03f + R() * 0.06f;
                Play(new Note
                {
                    spatial = true, sx = x, sz = z, refDist = 10, rolloff = 0.5f, startDelay = (int)(at * sr), reverb = 1,
                    wave = Wave.Noise, filter = FilterType.Highpass, ff0 = 1500 + R() * 1500, peak = 0.5f, attack = 0.001f, decay = 0.08f + R() * 0.1f,
                });
            }
        }

        public void Whisper(float x, float z)
        {
            Play(new Note
            {
                spatial = true, sx = x, sz = z, refDist = 8, rolloff = 0.4f, reverb = 1,
                wave = Wave.Noise, filter = FilterType.Bandpass, ff0 = 900, ff1 = 2600, fglide = 1.4f, fq = 9, peak = 0.7f, attack = 0.7f, decay = 0.9f,
            });
        }

        public void Heartbeat(float v)
        {
            Play(new Note { f0 = 65, f1 = 38, glide = 0.12f, peak = v, attack = 0.004f, decay = 0.18f });
            Play(new Note { startDelay = (int)(0.22f * sr), f0 = 65, f1 = 38, glide = 0.12f, peak = v * 0.7f, attack = 0.004f, decay = 0.18f });
        }

        /// <summary>Rushing air that grows with speed.</summary>
        public void SetWind(float speed)
        {
            float k = Mathf.Min(1, speed / 25);
            windTarget = k * k * 0.35f * 3; // bandpass at Q 0.6 is quieter here than Web Audio's
            windFreqTarget = 300 + k * 1500;
        }

        /// <summary>Tyres and fork bottoming out on a landing.</summary>
        public void Land(float k)
        {
            Play(new Note { f0 = 110, f1 = 40, glide = 0.18f, peak = 0.5f * k, attack = 0.002f, decay = 0.22f });
            Play(new Note { wave = Wave.Noise, filter = FilterType.Bandpass, ff0 = 900, peak = 0.35f * k, attack = 0.002f, decay = 0.12f });
            ChainClunk();
        }

        /// <summary>Crash into a tree / rock.</summary>
        public void Thud()
        {
            Play(new Note { f0 = 140, f1 = 35, glide = 0.3f, peak = 1.0f, attack = 0.002f, decay = 0.45f });
            Play(new Note { wave = Wave.Noise, filter = FilterType.Lowpass, ff0 = 1800, peak = 0.8f, attack = 0.002f, decay = 0.3f });
        }

        /// <summary>Wet slap of a hand hitting the ground as it crawls.</summary>
        public void Slap(float x, float z, float v = 0.6f)
        {
            Play(new Note { spatial = true, sx = x, sz = z, refDist = 8, rolloff = 0.7f, wave = Wave.Noise, filter = FilterType.Lowpass, ff0 = 700 + R() * 600, peak = v, attack = 0.002f, decay = 0.12f });
        }

        /// <summary>Ragged panicked breath (after a crash).</summary>
        public void Gasp()
        {
            for (int k = 0; k < 3; k++)
            {
                bool odd = k % 2 == 1;
                Play(new Note
                {
                    startDelay = (int)(k * 0.42f * sr), wave = Wave.Noise, filter = FilterType.Bandpass, fq = 2,
                    ff0 = odd ? 900 : 1400, ff1 = odd ? 700 : 1900, fglide = 0.3f, peak = 0.35f, attack = 0.08f, decay = 0.27f,
                });
            }
        }

        /// <summary>Bone crunch for the kill animations.</summary>
        public void Crunch()
        {
            float at = 0;
            for (int k = 0; k < 4; k++)
            {
                at += 0.015f + R() * 0.03f;
                Play(new Note { startDelay = (int)(at * sr), wave = Wave.Noise, filter = FilterType.Bandpass, ff0 = 900 + R() * 1800, fq = 3, peak = 0.9f, attack = 0.001f, decay = 0.05f + R() * 0.06f });
            }
        }

        /// <summary>Wet squelch when rolling into mud.</summary>
        public void Squelch()
        {
            Play(new Note { wave = Wave.Noise, filter = FilterType.Bandpass, fq = 5, ff0 = 300, ff1 = 900, fglide = 0.25f, peak = 0.9f, attack = 0.01f, decay = 0.3f });
        }

        /// <summary>Per-frame mix update from gameplay state. sway = sideways offset (right +).</summary>
        public void UpdateMix(float dist, float swayMetres)
        {
            creatureDist = dist;
            sway = swayMetres;
        }

        // ---------------- voices: screams, wails, groans ----------------
        struct Formant { public float f, q, g; public Formant(float f, float q, float g) { this.f = f; this.q = q; this.g = g; } }

        sealed class VoiceSpec
        {
            public float dur;
            public Func<float, float> f0;
            public float rough, sub, jitter, breath;
            public Func<float, float> env;
            public bool fry;
        }

        /// <summary>
        /// A vocal source rendered sample by sample: a glottal pulse train with jitter, shimmer,
        /// roughness (fast amplitude flutter, the acoustic signature of a real scream) and
        /// period-doubling breaks, plus breath. Then a vowel (formant) bank and grit.
        /// </summary>
        float[] RenderVoice(VoiceSpec o, Formant[] formants, Random rr)
        {
            int n = (int)(o.dur * sr);
            var d = new float[n];
            double ph = 0;
            float prev = 0, amp = 1, walk = 0, fryK = 1;
            int cyc = 0;
            bool subOn = false;
            float fr = 45 + (float)rr.NextDouble() * 35;
            const float oq = 0.55f;
            float peak = 0;
            for (int i = 0; i < n; i++)
            {
                float u = i / (float)n;
                if ((i & 63) == 0) walk = walk * 0.97f + ((float)rr.NextDouble() - 0.5f) * o.jitter * 0.5f;
                float f = o.f0(u) * (1 + walk) * fryK;
                ph += f / sr;
                if (ph >= 1)
                {
                    ph -= 1;
                    cyc++;
                    if (cyc % 12 == 0) subOn = rr.NextDouble() < o.sub;
                    amp = (0.85f + (float)rr.NextDouble() * 0.3f) * (subOn && cyc % 2 == 1 ? 0.4f : 1);
                    if (o.fry) fryK = 0.8f + (float)rr.NextDouble() * 0.4f;
                }
                float tp = oq * 0.7f;
                float p = (float)ph;
                float flw = p < tp ? 0.5f * (1 - Mathf.Cos(Mathf.PI * p / tp)) : p < oq ? Mathf.Cos(Mathf.PI / 2 * ((p - tp) / (oq - tp))) : 0;
                float t = i / sr;
                float flutter = 1 - o.rough * 0.5f * (1 + Mathf.Sin(2 * Mathf.PI * fr * t + Mathf.Sin(t * 7) * 2));
                float g = (flw - prev) * sr / Mathf.Max(40, f) / 3 * amp * flutter;
                prev = flw;
                float x = (g + ((float)rr.NextDouble() * 2 - 1) * o.breath * (0.3f + flw)) * o.env(u);
                d[i] = x;
                peak = Mathf.Max(peak, Mathf.Abs(x));
            }
            if (peak > 0) for (int i = 0; i < n; i++) d[i] *= 0.9f / peak;

            // throat (thinned) + formant bank -> soft clip
            var outp = new float[n];
            var hp = new Biquad(FilterType.Highpass, sr);
            hp.Set(700, 0.707f);
            var bps = new Biquad[formants.Length];
            for (int k = 0; k < formants.Length; k++) { bps[k] = new Biquad(FilterType.Bandpass, sr); bps[k].Set(formants[k].f, formants[k].q); }
            for (int i = 0; i < n; i++)
            {
                float s = hp.Process(d[i]) * 0.35f;
                for (int k = 0; k < bps.Length; k++) s += bps[k].Process(d[i]) * formants[k].g;
                outp[i] = (float)Math.Tanh(s * 2.2f);
            }
            return outp;
        }

        void Sing(VoiceSpec spec, Formant[] formants, float gain, bool near, float when = 0, float rate = 1)
        {
            int seed;
            lock (rnd) seed = rnd.Next();
            Task.Run(() =>
            {
                try
                {
                    var buf = RenderVoice(spec, formants, new Random(seed));
                    var v = new Sample { data = buf, gain = gain, rate = rate, startDelay = (int)(when * sr), reverb = 1 };
                    v.bus = near ? Bus.Master : Bus.Creature;
                    incoming.Enqueue(v);
                }
                catch (Exception e) { Debug.LogException(e); }
            });
        }

        static readonly Formant[] AH = { new Formant(950, 3, 1.2f), new Formant(1500, 4, 0.9f), new Formant(2800, 5, 0.6f), new Formant(3900, 6, 0.3f) };
        static readonly Formant[] OH = { new Formant(650, 3, 1.3f), new Formant(1050, 4, 0.8f), new Formant(2500, 5, 0.5f) };
        static readonly Formant[] EE = { new Formant(1100, 3, 1.0f), new Formant(2300, 4, 1.0f), new Formant(3400, 5, 0.6f) };
        static readonly Formant[] GROWL = { new Formant(480, 3, 1.4f), new Formant(850, 4, 0.9f), new Formant(2400, 5, 0.4f) };

        /// <summary>
        /// The creature's scream. Three kinds, picked at random: a human shriek of terror,
        /// a torn agonised wail, and an animal squeal in bursts. Close up, two throats at once.
        /// </summary>
        public void Scream(float intensity = 1, bool near = false)
        {
            if (creatureSilenced && !near) return;
            float r = R();
            float g = (0.5f + intensity * 0.6f) * (near ? 1.1f : 1);
            VoiceSpec Shriek()
            {
                float top = 850 + R() * 350;
                float crack = 0.55f + R() * 0.25f;
                return new VoiceSpec
                {
                    dur = 1.4f + R() * 0.9f,
                    f0 = u =>
                    {
                        float rise = Mathf.Min(1, u / 0.12f);
                        float f = 420 + (top - 420) * rise * rise * (3 - 2 * rise);
                        f *= 1 + Mathf.Sin(u * 40) * 0.025f;
                        if (u > crack && u < crack + 0.06f) f *= 1.35f; // the voice breaks
                        if (u > 0.8f) f *= 1 - (u - 0.8f) * 1.6f;
                        return f;
                    },
                    rough = 0.35f, sub = 0.3f, jitter = 0.04f, breath = 0.1f,
                    env = u => Mathf.Min(1, u / 0.04f) * (u > 0.75f ? Mathf.Max(0, 1 - (u - 0.75f) / 0.25f) : 1),
                };
            }
            VoiceSpec Wail() => new VoiceSpec
            {
                dur = 1.8f + R() * 0.8f,
                f0 = u => (u < 0.2f ? 180 + u * 1300 : 440 - (u - 0.2f) * 260) * (1 + Mathf.Sin(u * 25) * 0.04f),
                rough = 0.55f, sub = 0.5f, jitter = 0.06f, breath = 0.12f,
                env = u => Mathf.Min(1, u / 0.08f) * (u > 0.7f ? Mathf.Max(0, 1 - (u - 0.7f) / 0.3f) : 1),
            };
            if (near || r < 0.4f)
            {
                Sing(Shriek(), AH, g, near);
                if (near || intensity > 0.8f) Sing(Wail(), OH, g * 0.7f, near, 0.07f, 0.9f + R() * 0.1f);
            }
            else if (r < 0.7f) Sing(Wail(), OH, g, false);
            else
            {
                // animal: three or four short ragged squeals
                int k = 3 + (R() < 0.5f ? 0 : 1);
                float at = 0;
                for (int i = 0; i < k; i++)
                {
                    float dur = 0.22f + R() * 0.25f;
                    float top = 1000 + R() * 700;
                    Sing(new VoiceSpec
                    {
                        dur = dur,
                        f0 = u => top * (0.7f + Mathf.Sin(Mathf.PI * u) * 0.4f),
                        rough = 0.65f, sub = 0.6f, jitter = 0.08f, breath = 0.12f,
                        env = u => Mathf.Sin(Mathf.PI * Mathf.Min(1, u * 1.1f)),
                    }, EE, g * 0.9f, false, at);
                    at += dur + 0.04f + R() * 0.12f;
                }
            }
        }

        /// <summary>A low, rattling, many-throated growl.</summary>
        public void Groan()
        {
            if (creatureSilenced) return;
            for (int v = 0; v < 2; v++)
            {
                float b = 65 + v * 30 + R() * 15;
                Sing(new VoiceSpec
                {
                    dur = 1.8f + R() * 1.2f,
                    f0 = u => b * (1 + Mathf.Sin(u * 3) * 0.15f) * (u > 0.6f ? 1 - (u - 0.6f) * 0.5f : 1),
                    rough = 0.8f, sub = 0.7f, jitter = 0.1f, breath = 0.2f,
                    env = u => Mathf.Min(1, u / 0.2f) * (u > 0.6f ? Mathf.Max(0, 1 - (u - 0.6f) / 0.4f) : 1),
                    fry = true,
                }, GROWL, 1.1f, false, v * 0.15f);
            }
        }
    }
}
