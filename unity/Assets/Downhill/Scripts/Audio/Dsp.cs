// Small real-time DSP kit for the synthesized soundtrack: biquads, envelopes, voices, reverb.
// Everything here runs on Unity's audio thread inside OnAudioFilterRead; no allocations per sample.
using System;

namespace Downhill.Audio
{
    public enum FilterType { None, Lowpass, Highpass, Bandpass }
    public enum Wave { Sine, Triangle, Saw, Square, Noise }
    public enum Bus { Drums, Bass, Pads, Arp, Horror, Master, Creature }
    public enum EnvKind { Exp, Linear, Hold }

    /// <summary>RBJ cookbook biquad (Web Audio BiquadFilterNode equivalents).</summary>
    public sealed class Biquad
    {
        public FilterType type;
        float b0, b1, b2, a1, a2, x1, x2, y1, y2;
        float lastF = -1, lastQ = -1;
        readonly float sr;

        public Biquad(FilterType type, float sr) { this.type = type; this.sr = sr; }

        public void Set(float freq, float q)
        {
            if (freq == lastF && q == lastQ) return;
            lastF = freq;
            lastQ = q;
            freq = Math.Min(Math.Max(freq, 10), sr * 0.45f);
            double w0 = 2 * Math.PI * freq / sr, cs = Math.Cos(w0), sn = Math.Sin(w0);
            double alpha = sn / (2 * Math.Max(q, 0.0001));
            double B0, B1, B2, A0 = 1 + alpha, A1 = -2 * cs, A2 = 1 - alpha;
            switch (type)
            {
                case FilterType.Lowpass: B0 = (1 - cs) / 2; B1 = 1 - cs; B2 = (1 - cs) / 2; break;
                case FilterType.Highpass: B0 = (1 + cs) / 2; B1 = -(1 + cs); B2 = (1 + cs) / 2; break;
                case FilterType.Bandpass: B0 = alpha; B1 = 0; B2 = -alpha; break; // constant 0 dB peak gain
                default: B0 = 1; B1 = 0; B2 = 0; A1 = 0; A2 = 0; A0 = 1; break;
            }
            b0 = (float)(B0 / A0); b1 = (float)(B1 / A0); b2 = (float)(B2 / A0); a1 = (float)(A1 / A0); a2 = (float)(A2 / A0);
        }

        public float Process(float x)
        {
            if (type == FilterType.None) return x;
            float y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
            x2 = x1; x1 = x; y2 = y1; y1 = y;
            if (float.IsNaN(y) || Math.Abs(y) > 1e6f) { x1 = x2 = y1 = y2 = 0; return 0; }
            return y;
        }
    }

    /// <summary>Shared state the voices read while rendering.</summary>
    public sealed class Mix
    {
        public readonly float sr;
        public readonly float[] noise;
        public readonly Random rnd = new Random();
        // creature position relative to the listener: x = right, z = behind (metres)
        public volatile float creatureX, creatureZ = 40;
        public Mix(float sr)
        {
            this.sr = sr;
            noise = new float[(int)sr * 2];
            for (int i = 0; i < noise.Length; i++) noise[i] = (float)(rnd.NextDouble() * 2 - 1);
        }

        /// <summary>Web Audio 'inverse' distance model with HRTF-ish panning and a darker back.</summary>
        public static void Spatial(float x, float z, float refDist, float rolloff, out float gain, out float pan, out float back)
        {
            float d = (float)Math.Sqrt(x * x + z * z);
            gain = refDist / (refDist + rolloff * (Math.Max(d, refDist) - refDist));
            pan = d > 0.01f ? Math.Max(-1, Math.Min(1, x / Math.Max(d, 1))) : 0;
            back = z > 0 ? Math.Min(1, z / Math.Max(d, 0.01f)) : 0;
        }
    }

    public abstract class Voice
    {
        public Bus bus = Bus.Master;
        public float pan;         // -1..1
        public float reverb;      // send amount
        public float delaySend;
        public int startDelay;    // samples before it starts
        public bool spatial;      // follow the creature, or use fixed (sx, sz)
        public bool followCreature;
        public float sx, sz, refDist = 10, rolloff = 0.6f;
        public bool done;

        /// <summary>Render one sample; return false when finished.</summary>
        public abstract bool Next(Mix m, out float s);
    }

    /// <summary>One oscillator or noise burst through an optional swept filter and an envelope.</summary>
    public sealed class Note : Voice
    {
        public Wave wave = Wave.Sine;
        public float f0 = 440, f1 = -1, glide;      // exponential pitch ramp f0 -> f1 over glide seconds
        public float detuneCents;
        public float peak = 0.5f, attack = 0.005f, decay = 0.2f;
        public EnvKind env = EnvKind.Exp;
        public float hold;                           // Hold env: seconds at peak (then stops)
        public FilterType filter = FilterType.None;
        public float ff0 = 1000, ff1 = -1, fglide, fq = 0.707f;
        public float tremHz, tremDepth;              // amplitude tremolo (Web Audio gain += depth * sin)
        public float lfoHz, lfoDepth;               // pitch vibrato (fraction)

        Biquad bq;
        int n;
        double phase;
        int noisePos = -1;
        float sr;

        float EnvAt(float t)
        {
            switch (env)
            {
                case EnvKind.Exp:
                    if (t < attack) return 0.0001f * (float)Math.Pow(peak / 0.0001f, t / attack);
                    float u = (t - attack) / decay;
                    if (u >= 1) return 0;
                    return peak * (float)Math.Pow(0.0001f / peak, u);
                case EnvKind.Linear: // pad: rise to peak at attack, fall to 0 at attack + decay
                    if (t < attack) return peak * t / attack;
                    float v = 1 - (t - attack) / decay;
                    return v <= 0 ? 0 : peak * v;
                default:
                    return t < hold ? peak : 0;
            }
        }

        float Length => env == EnvKind.Hold ? hold : attack + decay;

        public override bool Next(Mix m, out float s)
        {
            if (bq == null)
            {
                sr = m.sr;
                bq = new Biquad(filter, sr);
                if (wave == Wave.Noise) noisePos = m.rnd.Next(m.noise.Length);
            }
            float t = n / sr;
            n++;
            if (t >= Length) { s = 0; return false; }
            float f = f0;
            if (f1 > 0 && glide > 0) f = f0 * (float)Math.Pow(f1 / f0, Math.Min(1, t / glide));
            f *= (float)Math.Pow(2, detuneCents / 1200f);
            if (lfoHz > 0) f *= 1 + (float)Math.Sin(2 * Math.PI * lfoHz * t) * lfoDepth;
            float x;
            if (wave == Wave.Noise)
            {
                x = m.noise[noisePos];
                if (++noisePos >= m.noise.Length) noisePos = 0;
            }
            else
            {
                phase += f / sr;
                phase -= Math.Floor(phase);
                float p = (float)phase;
                switch (wave)
                {
                    case Wave.Sine: x = (float)Math.Sin(2 * Math.PI * p); break;
                    case Wave.Triangle: x = 1 - 4 * Math.Abs(p - 0.5f); x = -x; break;
                    case Wave.Saw: x = 2 * p - 1; break;
                    default: x = p < 0.5f ? 1 : -1; break;
                }
            }
            if (filter != FilterType.None)
            {
                float ff = ff0;
                if (ff1 > 0 && fglide > 0) ff = ff0 * (float)Math.Pow(ff1 / ff0, Math.Min(1, t / fglide));
                bq.Set(ff, fq);
                x = bq.Process(x);
            }
            float g = EnvAt(t);
            if (tremHz > 0) g *= Math.Max(0, 1 + tremDepth * (float)Math.Sin(2 * Math.PI * tremHz * t));
            s = x * g;
            return true;
        }
    }

    /// <summary>A pre-rendered buffer (the vocal screams), optionally resampled.</summary>
    public sealed class Sample : Voice
    {
        public float[] data;
        public float rate = 1, gain = 1;
        double pos;

        public override bool Next(Mix m, out float s)
        {
            int i = (int)pos;
            if (data == null || i >= data.Length - 1) { s = 0; return false; }
            float fr = (float)(pos - i);
            s = (data[i] + (data[i + 1] - data[i]) * fr) * gain;
            pos += rate;
            return true;
        }
    }

    /// <summary>Freeverb-style reverb: 4 parallel combs into 2 allpasses (mono in, stereo out).</summary>
    public sealed class Reverb
    {
        readonly float[][] combs, aps;
        readonly int[] ci, ai;
        readonly float[] lp;
        const float Feedback = 0.84f, Damp = 0.3f;

        public Reverb(float sr)
        {
            int[] cl = { 1557, 1617, 1491, 1422, 1277, 1356 };
            int[] al = { 225, 556, 441 };
            float k = sr / 44100f;
            combs = new float[cl.Length][];
            for (int i = 0; i < cl.Length; i++) combs[i] = new float[(int)(cl[i] * k * 1.6f)];
            aps = new float[al.Length][];
            for (int i = 0; i < al.Length; i++) aps[i] = new float[(int)(al[i] * k)];
            ci = new int[cl.Length];
            ai = new int[al.Length];
            lp = new float[cl.Length];
        }

        public void Process(float x, out float l, out float r)
        {
            float outL = 0, outR = 0;
            for (int i = 0; i < combs.Length; i++)
            {
                var buf = combs[i];
                float y = buf[ci[i]];
                lp[i] = y * (1 - Damp) + lp[i] * Damp;
                buf[ci[i]] = x + lp[i] * Feedback;
                if (++ci[i] >= buf.Length) ci[i] = 0;
                if ((i & 1) == 0) outL += y; else outR += y;
            }
            float o = (outL + outR) * 0.5f;
            for (int i = 0; i < aps.Length; i++)
            {
                var buf = aps[i];
                float b = buf[ai[i]];
                buf[ai[i]] = o + b * 0.5f;
                o = b - o;
                if (++ai[i] >= buf.Length) ai[i] = 0;
            }
            l = (outL * 0.6f + o * 0.4f) * 0.12f;
            r = (outR * 0.6f + o * 0.4f) * 0.12f;
        }
    }
}
