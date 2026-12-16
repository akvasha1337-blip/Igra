// Open downhill mountainside. Height is a pure function of (x, z) so tiles stitch seamlessly.
// Downhill is +z. An endless set of meandering trails runs down the slope; neighbours drift
// into each other, so trails fork and merge on their own. You can ride anywhere.
using System;
using System.Collections.Generic;
using static Downhill.Rng;

namespace Downhill
{
    public enum FeatureKind { Ramp, Drop }

    /// <summary>A built feature on a trail: a wooden kicker ramp or a rock-ledge drop.</summary>
    public sealed class Feature
    {
        public FeatureKind kind;
        public int trail;
        public float x, z;   // lip position
        public float dx, dz; // unit direction down the trail
        public float h;      // ramp height / drop depth
        public float len;    // ramp run-up length
        public float w;      // half width
    }

    public struct TrailInfo
    {
        public float dist;      // metres from the nearest trail centre (horizontal)
        public float halfWidth;
        public int index;
    }

    public sealed class Terrain
    {
        public const float TrailSpacing = 40f;
        public const float FeatureCell = 42f;

        public readonly uint seed;
        readonly Dictionary<long, Feature> featureCache = new Dictionary<long, Feature>();
        readonly List<Feature> near = new List<Feature>(8);

        public Terrain(uint seed) { this.seed = seed; }

        uint S(int k) { unchecked { return seed + (uint)k; } }

        /// <summary>Downhill profile along z: mostly 0.3..0.7 grade, with steep chutes and flatter benches.</summary>
        float Profile(float z)
        {
            return -0.5f * z - 34f * Noise1(S(1), z / 140f) - 12f * Noise1(S(2), z / 38f) - 4f * Noise1(S(9), z / 14f);
        }

        /// <summary>The ground the terrain mesh shows: hillside, trail beds and ledge drops.</summary>
        public float Height(float x, float z)
        {
            float h = BaseHeight(x, z);
            foreach (var f in FeaturesNear(x, z)) if (f.kind == FeatureKind.Drop) h -= DropAt(f, x, z);
            return h;
        }

        /// <summary>What the wheels ride on: the ground plus wooden ramps.</summary>
        public float Ground(float x, float z) => BaseHeight(x, z) + FeatureOff(x, z);

        /// <summary>Ramp (+) or drop (-) offset at a point, relative to the bare hillside.</summary>
        public float FeatureOff(float x, float z)
        {
            float o = 0;
            foreach (var f in FeaturesNear(x, z)) o += f.kind == FeatureKind.Drop ? -DropAt(f, x, z) : RampAt(f, x, z);
            return o;
        }

        static void Local(Feature f, float x, float z, out float along, out float across)
        {
            float rx = x - f.x, rz = z - f.z;
            along = rx * f.dx + rz * f.dz;
            across = rx * f.dz - rz * f.dx;
        }

        /// <summary>Ramp height above the ground: a curved kicker that ends in a sharp lip.</summary>
        public float RampAt(Feature f, float x, float z)
        {
            Local(f, x, z, out float along, out float across);
            if (along > 0 || along < -f.len || Math.Abs(across) > f.w) return 0;
            float u = 1 + along / f.len;
            return f.h * u * u;
        }

        /// <summary>How far the ground is lowered past a ledge: a sharp step that eases back over ~22 m.</summary>
        public float DropAt(Feature f, float x, float z)
        {
            Local(f, x, z, out float along, out float across);
            if (along < 0 || along > 24) return 0;
            float edge = Clamp((f.w + 2 - Math.Abs(across)) / 2, 0, 1);
            if (edge <= 0) return 0;
            float step = Clamp(along / 0.5f, 0, 1);
            float back = along < 4 ? 1 : 1 - (along - 4) / 20;
            return f.h * step * back * edge * edge * (3 - 2 * edge);
        }

        public Feature GetFeature(int i, int k)
        {
            long key = ((long)i << 32) ^ (uint)k;
            if (featureCache.TryGetValue(key, out var cached)) return cached;
            Feature f = null;
            uint s = S(777);
            float r = Hash2(s, i, k);
            float z = k * FeatureCell + 8 + Hash2(s + 1, i, k) * (FeatureCell - 16);
            if (z > 70 && r < 0.62f)
            {
                float x = TrailCentre(i, z);
                float slope = (TrailCentre(i, z + 1) - TrailCentre(i, z - 1)) / 2;
                float n = (float)Math.Sqrt(slope * slope + 1);
                bool ramp = r < 0.34f;
                f = new Feature
                {
                    kind = ramp ? FeatureKind.Ramp : FeatureKind.Drop,
                    trail = i,
                    x = x,
                    z = z,
                    dx = slope / n,
                    dz = 1 / n,
                    h = ramp ? 0.9f + Hash2(s + 2, i, k) * 0.9f : 1.4f + Hash2(s + 2, i, k) * 1.4f,
                    len = 4.5f,
                    w = ramp ? 1.1f : TrailHalfWidth(i),
                };
            }
            if (featureCache.Count > 4000) featureCache.Clear();
            featureCache[key] = f;
            return f;
        }

        /// <summary>Features within 30 m. The returned list is reused: do not keep it.</summary>
        public List<Feature> FeaturesNear(float x, float z)
        {
            near.Clear();
            int b = (int)Math.Round(x / TrailSpacing, MidpointRounding.AwayFromZero);
            int k0 = (int)Math.Floor(z / FeatureCell);
            for (int i = b - 2; i <= b + 2; i++)
                for (int k = k0 - 1; k <= k0 + 1; k++)
                {
                    var f = GetFeature(i, k);
                    if (f != null && Math.Abs(f.x - x) < 30 && Math.Abs(f.z - z) < 30) near.Add(f);
                }
            return near;
        }

        public float BaseHeight(float x, float z)
        {
            float h = Profile(z);
            h += (Noise2(S(3), x / 70f, z / 70f) - 0.5f) * 16f; // ridges and gullies
            h += (Noise2(S(4), x / 18f, z / 18f) - 0.5f) * 3.2f; // lumps
            h += (Noise2(S(5), x / 5f, z / 5f) - 0.5f) * 0.5f; // texture
            var t = Trail(x, z);
            float bed = Clamp(1 - t.dist / (t.halfWidth + 2.5f), 0, 1);
            return h - bed * bed * 0.45f; // trails are worn into the ground
        }

        public float TrailCentre(int i, float z)
        {
            uint s; unchecked { s = seed + (uint)(i * 101); }
            return i * TrailSpacing
                + (Noise1(s + 7, z / 85f) - 0.5f) * 2 * 22
                + (Noise1(s + 8, z / 24f) - 0.5f) * 2 * 9
                + (Noise1(s + 6, z / 9f) - 0.5f) * 2 * 1.8f;
        }

        public float TrailHalfWidth(int i) => ((i % 4) + 4) % 4 == 0 ? 3.0f : 1.7f; // every 4th is a wide old fire road

        public TrailInfo Trail(float x, float z)
        {
            int b = (int)Math.Round(x / TrailSpacing, MidpointRounding.AwayFromZero);
            var best = new TrailInfo { dist = float.PositiveInfinity, halfWidth = 1, index = b };
            for (int i = b - 2; i <= b + 2; i++)
            {
                float c = Math.Abs(x - TrailCentre(i, z));
                float d = c - TrailHalfWidth(i);
                if (d < best.dist - best.halfWidth) best = new TrailInfo { dist = c, halfWidth = TrailHalfWidth(i), index = i };
            }
            return best;
        }

        public bool OnTrail(float x, float z)
        {
            var t = Trail(x, z);
            return t.dist <= t.halfWidth + 0.3f;
        }

        /// <summary>Grade along a horizontal direction (dx, dz unit). Positive = downhill.</summary>
        public float GradeAlong(float x, float z, float dx, float dz)
        {
            const float e = 0.6f;
            return (Ground(x - dx * e, z - dz * e) - Ground(x + dx * e, z + dz * e)) / (2 * e);
        }

        /// <summary>Steepest-slope magnitude (for rock/scree colouring).</summary>
        public float Steepness(float x, float z)
        {
            const float e = 1;
            float gx = (Height(x + e, z) - Height(x - e, z)) / (2 * e);
            float gz = (Height(x, z + e) - Height(x, z - e)) / (2 * e);
            return (float)Math.Sqrt(gx * gx + gz * gz);
        }
    }
}
