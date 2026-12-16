// Seeded randomness and smooth noise. Everything procedural derives from these so a seed fully
// reproduces a run. Bit-for-bit ports of the web version's rng.ts (uint arithmetic = JS imul / >>> 0).
using System;

namespace Downhill
{
    public sealed class Mulberry32
    {
        uint a;
        public Mulberry32(uint seed) { a = seed; }

        /// <summary>Next value in [0, 1).</summary>
        public float Next()
        {
            unchecked
            {
                a += 0x6d2b79f5u;
                uint t = a;
                t = (t ^ (t >> 15)) * (t | 1u);
                t ^= t + (t ^ (t >> 7)) * (t | 61u);
                return (float)((t ^ (t >> 14)) / 4294967296.0);
            }
        }
    }

    public static class Rng
    {
        /// <summary>Deterministic hash of (seed, x, y) to [0, 1).</summary>
        public static float Hash2(uint seed, int x, int y)
        {
            unchecked
            {
                uint h = seed ^ ((uint)x * 374761393u) ^ ((uint)y * 668265263u);
                h = (h ^ (h >> 13)) * 1274126177u;
                h ^= h >> 16;
                h *= 0x85ebca6bu;
                h ^= h >> 13;
                return (float)(h / 4294967296.0);
            }
        }

        static float Smooth(float f) => f * f * (3f - 2f * f);

        /// <summary>1D value noise in [0, 1].</summary>
        public static float Noise1(uint seed, float x)
        {
            int i = (int)Math.Floor(x);
            float u = Smooth(x - i);
            float a = Hash2(seed, i, 0);
            float b = Hash2(seed, i + 1, 0);
            return a + (b - a) * u;
        }

        /// <summary>2D value noise in [0, 1].</summary>
        public static float Noise2(uint seed, float x, float y)
        {
            int ix = (int)Math.Floor(x);
            int iy = (int)Math.Floor(y);
            float ux = Smooth(x - ix);
            float uy = Smooth(y - iy);
            float a = Hash2(seed, ix, iy);
            float b = Hash2(seed, ix + 1, iy);
            float c = Hash2(seed, ix, iy + 1);
            float d = Hash2(seed, ix + 1, iy + 1);
            return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
        }

        /// <summary>FNV-1a string hash, used to turn shareable seed strings into numbers.</summary>
        public static uint SeedFromString(string s)
        {
            unchecked
            {
                uint h = 0x811c9dc5u;
                foreach (char ch in s)
                {
                    h ^= ch;
                    h *= 0x01000193u;
                }
                return h;
            }
        }

        public static string DailySeedString()
        {
            var d = DateTime.Now;
            return $"daily-{d.Year}-{d.Month:00}-{d.Day:00}";
        }

        static readonly string[] Words = { "ash", "bone", "pine", "fog", "moss", "root", "hollow", "creek", "ridge", "ember", "birch", "gully" };
        static readonly Random Sys = new Random();

        public static string RandomSeedString()
        {
            string W() => Words[Sys.Next(Words.Length)];
            return $"{W()}-{W()}-{Sys.Next(1000)}";
        }

        public static float Clamp(float v, float lo, float hi) => v < lo ? lo : v > hi ? hi : v;
        public static float Lerp(float a, float b, float t) => a + (b - a) * t;
        public static float Rand() => (float)Sys.NextDouble();
    }
}
