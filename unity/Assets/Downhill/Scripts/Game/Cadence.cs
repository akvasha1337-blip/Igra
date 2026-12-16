// Free-rhythm pedalling. No beat judging: any steady alternating L/R cadence accelerates.
// Pure logic (no engine calls) so it is unit-testable.
using System;
using System.Collections.Generic;

namespace Downhill
{
    public enum Side { L, R }

    public struct Stroke
    {
        public float power;     // 0..~1.3, multiplies the per-stroke push
        public bool alternated;
        public bool smooth;     // the last few intervals were consistent: your own rhythm
        public double interval; // seconds since previous stroke
    }

    public sealed class Cadence
    {
        Side? lastSide;
        double lastTime = double.NegativeInfinity;
        readonly List<double> intervals = new List<double>();

        public void Reset()
        {
            lastSide = null;
            lastTime = double.NegativeInfinity;
            intervals.Clear();
        }

        public Stroke DoStroke(Side side, double t)
        {
            double interval = t - lastTime;
            bool alternated = lastSide != side;
            lastSide = side;
            lastTime = t;
            if (!alternated) return new Stroke { power = 0.15f, alternated = false, smooth = false, interval = interval };
            if (interval > 2)
            {
                intervals.Clear(); // restarting after a pause: full push, no rhythm yet
                return new Stroke { power = 1, alternated = true, smooth = false, interval = interval };
            }
            intervals.Add(interval);
            if (intervals.Count > 5) intervals.RemoveAt(0);
            // mashing faster than ~4 strokes/s gives diminishing returns
            float power = interval < 0.25 ? (float)Math.Max(0.35, (interval - 0.1) / 0.15) : 1f;
            bool smooth = IsSmooth();
            if (smooth) power *= 1.3f;
            return new Stroke { power = power, alternated = true, smooth = smooth, interval = interval };
        }

        double Median()
        {
            var s = new List<double>(intervals);
            s.Sort();
            return s[s.Count / 2];
        }

        public bool IsSmooth()
        {
            if (intervals.Count < 3) return false;
            double m = Median();
            for (int i = intervals.Count - 3; i < intervals.Count; i++)
                if (Math.Abs(intervals[i] - m) > m * 0.25) return false;
            return true;
        }

        /// <summary>Strokes per minute, 0 if you stopped pedalling.</summary>
        public float Spm(double t)
        {
            if (t - lastTime > 1.6 || intervals.Count == 0) return 0;
            return (float)(60 / Median());
        }
    }
}
