// Procedural low-poly geometry with baked vertex colours: no external assets.
// Everything is built as flat-shaded (unshared-vertex) triangles, like the web version.
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace Downhill
{
    /// <summary>Accumulates coloured triangles, with an optional transform applied to each part.</summary>
    public sealed class MeshKit
    {
        public readonly List<Vector3> pos = new List<Vector3>();
        public readonly List<Color> col = new List<Color>();
        public readonly List<Vector3> nrm = new List<Vector3>();
        public bool smooth; // when true, normals come from RecalculateNormals on an indexed copy

        public int VertexCount => pos.Count;

        public void Tri(Vector3 a, Vector3 b, Vector3 c, Color ca, Color cb, Color cc)
        {
            // Coordinates are ported numerically from Three.js (the world is a mirror image of the web
            // version). A triangle that is counter-clockwise in right-handed space is clockwise in
            // Unity's left-handed space, so the same vertex order is front-facing here too.
            Vector3 n = Vector3.Cross(b - a, c - a).normalized;
            pos.Add(a); pos.Add(b); pos.Add(c);
            col.Add(ca); col.Add(cb); col.Add(cc);
            nrm.Add(n); nrm.Add(n); nrm.Add(n);
        }

        public void Tri(Vector3 a, Vector3 b, Vector3 c, Color k) => Tri(a, b, c, k, k, k);

        public void Quad(Vector3 a, Vector3 b, Vector3 c, Vector3 d, Color k)
        {
            Tri(a, b, c, k);
            Tri(a, c, d, k);
        }

        /// <summary>Append another kit's triangles through a matrix.</summary>
        public void Add(MeshKit other, Matrix4x4 m, Color? tint = null)
        {
            var nm = m.inverse.transpose;
            for (int i = 0; i < other.pos.Count; i++)
            {
                pos.Add(m.MultiplyPoint3x4(other.pos[i]));
                nrm.Add(nm.MultiplyVector(other.nrm[i]).normalized);
                var c = other.col[i];
                if (tint.HasValue) c = new Color(c.r * tint.Value.r, c.g * tint.Value.g, c.b * tint.Value.b, c.a);
                col.Add(c);
            }
        }

        public void Add(MeshKit other) => Add(other, Matrix4x4.identity);

        public Mesh ToMesh(Mesh into = null)
        {
            var m = into ?? new Mesh();
            m.Clear();
            m.indexFormat = pos.Count > 65000 ? IndexFormat.UInt32 : IndexFormat.UInt16;
            m.SetVertices(pos);
            m.SetNormals(nrm);
            m.SetColors(col);
            var idx = new int[pos.Count];
            for (int i = 0; i < idx.Length; i++) idx[i] = i;
            m.SetIndices(idx, MeshTopology.Triangles, 0);
            m.RecalculateBounds();
            return m;
        }

        // ---------------- colour helpers ----------------

        /// <summary>A 0xRRGGBB hex colour, converted to linear like Three.js colour management does.</summary>
        public static Color Hex(int hex)
        {
            var c = new Color(((hex >> 16) & 255) / 255f, ((hex >> 8) & 255) / 255f, (hex & 255) / 255f, 1);
            return c.linear;
        }

        /// <summary>Three.js Color.setHSL: an sRGB colour from HSL (lightness clamped), returned linear.</summary>
        public static Color Hsl(float h, float s, float l)
        {
            h = ((h % 1) + 1) % 1;
            s = Mathf.Clamp01(s);
            l = Mathf.Clamp01(l);
            float Hue(float p, float q, float t)
            {
                if (t < 0) t += 1;
                if (t > 1) t -= 1;
                if (t < 1f / 6) return p + (q - p) * 6 * t;
                if (t < 0.5f) return q;
                if (t < 2f / 3) return p + (q - p) * 6 * (2f / 3 - t);
                return p;
            }
            float qq = l <= 0.5f ? l * (1 + s) : l + s - l * s;
            float pp = 2 * l - qq;
            return new Color(Hue(pp, qq, h + 1f / 3), Hue(pp, qq, h), Hue(pp, qq, h - 1f / 3), 1).linear;
        }

        static Color Shade(Color c, int i, float jitter)
        {
            float s = 1 - jitter / 2 + ((i * 7919) % 13) / 13f * jitter;
            return new Color(c.r * s, c.g * s, c.b * s, 1);
        }

        /// <summary>Three.js-style Euler 'XYZ' (radians): matrix = Rx * Ry * Rz.</summary>
        public static Quaternion EulerXYZ(float x, float y, float z) =>
            Quaternion.AngleAxis(x * Mathf.Rad2Deg, Vector3.right) * Quaternion.AngleAxis(y * Mathf.Rad2Deg, Vector3.up) * Quaternion.AngleAxis(z * Mathf.Rad2Deg, Vector3.forward);

        /// <summary>Recolour every vertex with per-face jitter (the web version's colorGeo).</summary>
        public MeshKit Paint(Color c, float jitter = 0.3f)
        {
            for (int i = 0; i < col.Count; i++) col[i] = Shade(c, i, jitter);
            return this;
        }

        public MeshKit Transform(Matrix4x4 m)
        {
            var nm = m.inverse.transpose;
            for (int i = 0; i < pos.Count; i++)
            {
                pos[i] = m.MultiplyPoint3x4(pos[i]);
                nrm[i] = nm.MultiplyVector(nrm[i]).normalized;
            }
            return this;
        }

        public MeshKit Translate(float x, float y, float z) => Transform(Matrix4x4.Translate(new Vector3(x, y, z)));
        public MeshKit Scale(float x, float y, float z) => Transform(Matrix4x4.Scale(new Vector3(x, y, z)));
        public MeshKit RotX(float rad) => Transform(Matrix4x4.Rotate(Quaternion.AngleAxis(rad * Mathf.Rad2Deg, Vector3.right)));
        public MeshKit RotY(float rad) => Transform(Matrix4x4.Rotate(Quaternion.AngleAxis(rad * Mathf.Rad2Deg, Vector3.up)));
        public MeshKit RotZ(float rad) => Transform(Matrix4x4.Rotate(Quaternion.AngleAxis(rad * Mathf.Rad2Deg, Vector3.forward)));

        public static MeshKit Merge(params MeshKit[] parts)
        {
            var k = new MeshKit();
            foreach (var p in parts) k.Add(p);
            return k;
        }

        // ---------------- primitives (Three.js-shaped, Y up, centred) ----------------

        /// <summary>Cylinder/cone frustum along Y from -h/2 to h/2. rTop may be 0 (cone).</summary>
        public static MeshKit Cylinder(float rTop, float rBottom, float h, int seg, bool caps = true)
        {
            var k = new MeshKit();
            var w = Color.white;
            float y0 = -h / 2, y1 = h / 2;
            for (int i = 0; i < seg; i++)
            {
                float a0 = i / (float)seg * Mathf.PI * 2, a1 = (i + 1) / (float)seg * Mathf.PI * 2;
                var b0 = new Vector3(Mathf.Sin(a0) * rBottom, y0, Mathf.Cos(a0) * rBottom);
                var b1 = new Vector3(Mathf.Sin(a1) * rBottom, y0, Mathf.Cos(a1) * rBottom);
                var t0 = new Vector3(Mathf.Sin(a0) * rTop, y1, Mathf.Cos(a0) * rTop);
                var t1 = new Vector3(Mathf.Sin(a1) * rTop, y1, Mathf.Cos(a1) * rTop);
                if (rTop > 0) { k.Tri(t0, b0, b1, w); k.Tri(t0, b1, t1, w); }
                else k.Tri(t0, b0, b1, w);
                if (caps)
                {
                    if (rTop > 0) k.Tri(new Vector3(0, y1, 0), t0, t1, w);
                    k.Tri(new Vector3(0, y0, 0), b1, b0, w);
                }
            }
            return k;
        }

        public static MeshKit Cone(float r, float h, int seg) => Cylinder(0, r, h, seg);

        public static MeshKit Box(float w, float h, float d)
        {
            var k = new MeshKit();
            float x = w / 2, y = h / 2, z = d / 2;
            var c = Color.white;
            Vector3 P(float a, float b, float e) => new Vector3(a * x, b * y, e * z);
            k.Quad(P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1), c);    // +z
            k.Quad(P(1, -1, -1), P(-1, -1, -1), P(-1, 1, -1), P(1, 1, -1), c); // -z
            k.Quad(P(1, -1, 1), P(1, -1, -1), P(1, 1, -1), P(1, 1, 1), c);     // +x
            k.Quad(P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1), P(-1, 1, -1), c); // -x
            k.Quad(P(-1, 1, 1), P(1, 1, 1), P(1, 1, -1), P(-1, 1, -1), c);     // +y
            k.Quad(P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1), c); // -y
            return k;
        }

        static readonly Vector3[] IcoV;
        static readonly int[] IcoF =
        {
            0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8,
            3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1,
        };

        static MeshKit()
        {
            float t = (1 + Mathf.Sqrt(5)) / 2;
            IcoV = new[]
            {
                new Vector3(-1, t, 0), new Vector3(1, t, 0), new Vector3(-1, -t, 0), new Vector3(1, -t, 0),
                new Vector3(0, -1, t), new Vector3(0, 1, t), new Vector3(0, -1, -t), new Vector3(0, 1, -t),
                new Vector3(t, 0, -1), new Vector3(t, 0, 1), new Vector3(-t, 0, -1), new Vector3(-t, 0, 1),
            };
            for (int i = 0; i < IcoV.Length; i++) IcoV[i] = IcoV[i].normalized;
        }

        /// <summary>Icosphere of the given radius; detail = subdivisions per edge (Three.js style).</summary>
        public static MeshKit Icosahedron(float r, int detail = 0)
        {
            var k = new MeshKit();
            int n = detail + 1;
            var w = Color.white;
            for (int f = 0; f < IcoF.Length; f += 3)
            {
                Vector3 a = IcoV[IcoF[f]], b = IcoV[IcoF[f + 1]], c = IcoV[IcoF[f + 2]];
                Vector3 P(int i, int j) => (a + (b - a) * (i / (float)n) + (c - a) * (j / (float)n)).normalized * r;
                for (int i = 0; i < n; i++)
                    for (int j = 0; j < n - i; j++)
                    {
                        k.Tri(P(i, j), P(i + 1, j), P(i, j + 1), w);
                        if (i + j < n - 1) k.Tri(P(i + 1, j), P(i + 1, j + 1), P(i, j + 1), w);
                    }
            }
            return k.OrientOutward();
        }

        /// <summary>For shapes around the origin: flip any triangle that faces inward.</summary>
        public MeshKit OrientOutward()
        {
            for (int i = 0; i < pos.Count; i += 3)
            {
                var centre = (pos[i] + pos[i + 1] + pos[i + 2]) / 3f;
                if (Vector3.Dot(nrm[i], centre) >= 0) continue;
                (pos[i + 1], pos[i + 2]) = (pos[i + 2], pos[i + 1]);
                (col[i + 1], col[i + 2]) = (col[i + 2], col[i + 1]);
                nrm[i] = nrm[i + 1] = nrm[i + 2] = -nrm[i];
            }
            return this;
        }

        public static MeshKit Sphere(float r, int wSeg, int hSeg)
        {
            var k = new MeshKit();
            var w = Color.white;
            Vector3 P(int i, int j)
            {
                float th = j / (float)hSeg * Mathf.PI, ph = i / (float)wSeg * Mathf.PI * 2;
                return new Vector3(Mathf.Sin(th) * Mathf.Sin(ph), Mathf.Cos(th), Mathf.Sin(th) * Mathf.Cos(ph)) * r;
            }
            for (int j = 0; j < hSeg; j++)
                for (int i = 0; i < wSeg; i++)
                {
                    if (j > 0) k.Tri(P(i, j), P(i, j + 1), P(i + 1, j), w);
                    if (j < hSeg - 1) k.Tri(P(i + 1, j), P(i, j + 1), P(i + 1, j + 1), w);
                }
            return k.OrientOutward();
        }

        /// <summary>Torus in the XY plane (like Three.js), ring radius R, tube radius r.</summary>
        public static MeshKit Torus(float R, float r, int radial, int tubular)
        {
            var k = new MeshKit();
            var w = Color.white;
            Vector3 P(int i, int j)
            {
                float u = j / (float)tubular * Mathf.PI * 2, v = i / (float)radial * Mathf.PI * 2;
                return new Vector3((R + r * Mathf.Cos(v)) * Mathf.Cos(u), (R + r * Mathf.Cos(v)) * Mathf.Sin(u), r * Mathf.Sin(v));
            }
            for (int i = 0; i < radial; i++)
                for (int j = 0; j < tubular; j++)
                {
                    k.Tri(P(i, j), P(i + 1, j + 1), P(i + 1, j), w);
                    k.Tri(P(i, j), P(i, j + 1), P(i + 1, j + 1), w);
                }
            return k;
        }

        /// <summary>Plane in XY facing +Z (Three.js PlaneGeometry).</summary>
        public static MeshKit Plane(float w, float h)
        {
            var k = new MeshKit();
            var c = Color.white;
            k.Quad(new Vector3(-w / 2, -h / 2, 0), new Vector3(w / 2, -h / 2, 0), new Vector3(w / 2, h / 2, 0), new Vector3(-w / 2, h / 2, 0), c);
            return k;
        }

        /// <summary>Disc in XY facing +Z (Three.js CircleGeometry).</summary>
        public static MeshKit Circle(float r, int seg)
        {
            var k = new MeshKit();
            var c = Color.white;
            for (int i = 0; i < seg; i++)
            {
                float a0 = i / (float)seg * Mathf.PI * 2, a1 = (i + 1) / (float)seg * Mathf.PI * 2;
                k.Tri(Vector3.zero, new Vector3(Mathf.Cos(a0) * r, Mathf.Sin(a0) * r, 0), new Vector3(Mathf.Cos(a1) * r, Mathf.Sin(a1) * r, 0), c);
            }
            return k;
        }
    }
}
