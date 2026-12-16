// Square tiles of terrain + nature around the rider, generated ahead and recycled.
using System.Collections.Generic;
using UnityEngine;
using static Downhill.Rng;

namespace Downhill
{
    public enum ObstacleKind { Tree, Rock, Bush, Log, Mud }

    public struct Obstacle
    {
        public float x, z, r;
        public ObstacleKind kind;
    }

    public sealed class Forest
    {
        public const float Tile = 64;
        const float Res = 2;   // metres between terrain vertices
        const int Radius = 2;  // tiles each side of the rider

        sealed class TileData
        {
            public GameObject go;
            public readonly List<Obstacle> obstacles = new List<Obstacle>();
            public readonly List<Mesh> meshes = new List<Mesh>();
        }

        public readonly Transform root;
        public Terrain terrain;
        readonly Dictionary<long, TileData> tiles = new Dictionary<long, TileData>();
        readonly Material matFlat, matSoft, matMud, matPost;
        readonly Dictionary<string, MeshKit> geo = new Dictionary<string, MeshKit>();
        readonly MeshKit geoPost, geoMud;

        public int TileCount => tiles.Count;

        static long Key(int x, int z) => ((long)x << 32) ^ (uint)z;

        public Forest(Terrain terrain, Materials mats)
        {
            this.terrain = terrain;
            root = new GameObject("Forest").transform;
            matFlat = mats.Make("flat");
            matSoft = mats.Make("soft", cull: false);
            matMud = mats.Make("mud", tint: MeshKit.Hex(0x2a1d12), spec: 0.9f);
            matPost = mats.Make("post", emission: MeshKit.Hex(0x111111));

            geo["pine"] = Pine();
            geo["birch"] = Birch();
            geo["dead"] = DeadTree();
            geo["bush"] = Bush();
            geo["fern"] = Fern();
            geo["grass"] = GrassTuft();
            geo["rock"] = RockGeo();
            geo["log"] = Log();
            geo["bike"] = BikeProp();
            geo["sign"] = SignProp();
            geo["tent"] = TentProp();
            geoPost = MeshKit.Merge(
                MeshKit.Box(0.12f, 1.1f, 0.12f).Translate(0, 0.55f, 0).Paint(MeshKit.Hex(0x6a5a48)),
                MeshKit.Box(0.14f, 0.2f, 0.14f).Translate(0, 1.0f, 0).Paint(MeshKit.Hex(0xe8e2d0), 0),
                MeshKit.Box(0.14f, 0.08f, 0.14f).Translate(0, 0.84f, 0).Paint(MeshKit.Hex(0xd2551e), 0));
            geoMud = MeshKit.Circle(1, 10).RotX(-Mathf.PI / 2).Paint(Color.white, 0);
        }

        // ---------------- geometry ----------------
        static MeshKit Pine()
        {
            var k = MeshKit.Cylinder(0.12f, 0.24f, 4, 5).Translate(0, 2, 0).Paint(MeshKit.Hex(0x4a3526));
            var leaf = MeshKit.Hex(0x27452e);
            float[,] t = { { 2.6f, 4.4f, 3.4f }, { 2.0f, 3.8f, 5.6f }, { 1.4f, 3.2f, 7.6f }, { 0.8f, 2.6f, 9.4f } };
            for (int i = 0; i < 4; i++) k.Add(MeshKit.Cone(t[i, 0], t[i, 1], 7).Translate(0, t[i, 2], 0).Paint(leaf));
            return k;
        }

        static MeshKit Birch()
        {
            var k = MeshKit.Cylinder(0.08f, 0.14f, 7, 5).Translate(0, 3.5f, 0).Paint(MeshKit.Hex(0xc9c4b4));
            var leaf = MeshKit.Hex(0x4f6b2e);
            float[,] t = { { 0, 6.5f, 0, 1.6f }, { 0.7f, 5.6f, 0.3f, 1.1f }, { -0.6f, 5.8f, -0.4f, 1.2f }, { 0.1f, 7.6f, 0.2f, 1.0f } };
            for (int i = 0; i < 4; i++) k.Add(MeshKit.Icosahedron(t[i, 3]).Translate(t[i, 0], t[i, 1], t[i, 2]).Paint(leaf));
            return k;
        }

        static MeshKit DeadTree()
        {
            var bark = MeshKit.Hex(0x5a524a);
            var k = MeshKit.Cylinder(0.08f, 0.26f, 9, 5).Translate(0, 4.5f, 0).Paint(bark);
            float[,] t = { { 2.5f, 5, 1.0f, 0.3f }, { 2.0f, 6.2f, -0.9f, 1.9f }, { 1.6f, 7.4f, 0.8f, 3.6f }, { 1.8f, 3.8f, -1.1f, 4.8f } };
            for (int i = 0; i < 4; i++)
            {
                float len = t[i, 0];
                k.Add(MeshKit.Cylinder(0.03f, 0.07f, len, 4).Translate(0, len / 2, 0).RotZ(t[i, 2]).RotY(t[i, 3]).Translate(0, t[i, 1], 0).Paint(bark));
            }
            return k;
        }

        static MeshKit Bush()
        {
            var k = new MeshKit();
            Color[] c = { MeshKit.Hex(0x2f5226), MeshKit.Hex(0x3c5e2a), MeshKit.Hex(0x24401f) };
            for (int i = 0; i < 5; i++)
            {
                float a = i / 5f * Mathf.PI * 2;
                k.Add(MeshKit.Icosahedron(0.55f + (i % 2) * 0.2f).Translate(Mathf.Cos(a) * 0.5f, 0.45f + (i % 3) * 0.12f, Mathf.Sin(a) * 0.5f).Paint(c[i % 3]));
            }
            k.Add(MeshKit.Icosahedron(0.7f).Translate(0, 0.8f, 0).Paint(c[1]));
            return k;
        }

        static MeshKit Fern()
        {
            var k = new MeshKit();
            for (int i = 0; i < 6; i++)
                k.Add(MeshKit.Plane(0.22f, 0.9f).Translate(0, 0.45f, 0).RotX(-0.9f).RotY(i / 6f * Mathf.PI * 2).Paint(MeshKit.Hex(0x3f6a2c)));
            return k;
        }

        static MeshKit GrassTuft()
        {
            var k = new MeshKit();
            var lo = new Color(0.1f, 0.18f, 0.06f);
            var hi = new Color(0.32f, 0.45f, 0.16f);
            for (int i = 0; i < 7; i++)
            {
                float h = 0.35f + (i % 3) * 0.15f;
                var blade = new MeshKit();
                blade.Tri(new Vector3(-0.03f, 0, 0), new Vector3(0.03f, 0, 0), new Vector3(0.02f * (i % 2 == 1 ? 1 : -1), h, 0.05f), lo, lo, hi);
                blade.RotY(i / 7f * Mathf.PI * 2 + i).Translate(Mathf.Sin(i * 2.3f) * 0.15f, 0, Mathf.Cos(i * 1.7f) * 0.15f);
                k.Add(blade);
            }
            return k;
        }

        static MeshKit RockGeo()
        {
            var k = MeshKit.Icosahedron(1);
            // squash and roughen per original vertex (keyed by position so shared corners match)
            for (int i = 0; i < k.pos.Count; i++)
            {
                var p = k.pos[i];
                int id = Mathf.RoundToInt(p.x * 7 + p.y * 13 + p.z * 29);
                float s = 0.75f + Hash2(7, id, 3) * 0.5f;
                k.pos[i] = new Vector3(p.x * s, p.y * s * 0.65f, p.z * s);
            }
            for (int i = 0; i < k.pos.Count; i += 3)
            {
                var n = Vector3.Cross(k.pos[i + 1] - k.pos[i], k.pos[i + 2] - k.pos[i]).normalized;
                k.nrm[i] = k.nrm[i + 1] = k.nrm[i + 2] = n;
            }
            return k.Paint(MeshKit.Hex(0x5a5a55));
        }

        static MeshKit Log()
        {
            var bark = MeshKit.Hex(0x3e3024);
            return MeshKit.Merge(
                MeshKit.Cylinder(0.3f, 0.35f, 6, 6).RotZ(Mathf.PI / 2).Translate(0, 0.3f, 0).Paint(bark),
                MeshKit.Cylinder(0.05f, 0.08f, 1.2f, 4).RotZ(0.6f).Translate(1.2f, 0.7f, 0).Paint(bark));
        }

        static MeshKit BikeProp()
        {
            var tyre = MeshKit.Hex(0x111111);
            return MeshKit.Merge(
                MeshKit.Torus(0.36f, 0.035f, 5, 12).Translate(0, 0.36f, -0.55f).Paint(tyre),
                MeshKit.Torus(0.36f, 0.035f, 5, 12).Translate(0, 0.36f, 0.55f).Paint(tyre),
                MeshKit.Box(0.05f, 0.05f, 1.0f).Translate(0, 0.62f, 0).Paint(MeshKit.Hex(0x6a2420))).RotZ(Mathf.PI / 2.2f);
        }

        static MeshKit SignProp() => MeshKit.Merge(
            MeshKit.Box(0.1f, 2.2f, 0.1f).Translate(0, 1.1f, 0).Paint(MeshKit.Hex(0x3b2b1e)),
            MeshKit.Box(1.0f, 0.6f, 0.05f).Translate(0, 1.9f, 0).Paint(MeshKit.Hex(0x8a7a2a)));

        static MeshKit TentProp() => MeshKit.Cylinder(0, 1.6f, 1.6f, 4, false).Translate(0, 0.8f, 0).Scale(1, 1, 1.4f).Paint(MeshKit.Hex(0x4d5a3c));

        // ---------------- tiles ----------------
        public void Reset(Terrain t)
        {
            foreach (var tile in tiles.Values) DisposeTile(tile);
            tiles.Clear();
            terrain = t;
        }

        readonly List<(int x, int z, float d)> want = new List<(int, int, float)>();
        readonly List<long> drop = new List<long>();

        /// <summary>Build missing tiles near (x, z) (at most budget per call) and drop far ones.</summary>
        public void Update(float x, float z, int budget = 1)
        {
            int cx = Mathf.FloorToInt(x / Tile), cz = Mathf.FloorToInt(z / Tile);
            drop.Clear();
            foreach (var kv in tiles)
            {
                int tx = (int)(kv.Key >> 32), tz = (int)(uint)(kv.Key & 0xffffffff);
                if (Mathf.Abs(tx - cx) > Radius + 1 || Mathf.Abs(tz - cz) > Radius + 1) drop.Add(kv.Key);
            }
            foreach (var k in drop) { DisposeTile(tiles[k]); tiles.Remove(k); }
            // nearest first, then ahead (downhill) before behind
            want.Clear();
            for (int dz = -Radius; dz <= Radius; dz++)
                for (int dx = -Radius; dx <= Radius; dx++)
                    want.Add((cx + dx, cz + dz, Mathf.Sqrt(dx * dx + dz * dz) - (dz > 0 ? 0.4f : 0)));
            want.Sort((a, b) => a.d.CompareTo(b.d));
            foreach (var w in want)
            {
                if (budget <= 0) break;
                long k = Key(w.x, w.z);
                if (tiles.ContainsKey(k)) continue;
                tiles[k] = BuildTile(w.x, w.z);
                budget--;
            }
        }

        readonly List<Obstacle> nearList = new List<Obstacle>(32);

        /// <summary>Obstacles within ~5 m of (x, z). The list is reused.</summary>
        public List<Obstacle> Nearby(float x, float z)
        {
            nearList.Clear();
            int cx = Mathf.FloorToInt(x / Tile), cz = Mathf.FloorToInt(z / Tile);
            for (int dz = -1; dz <= 1; dz++)
                for (int dx = -1; dx <= 1; dx++)
                {
                    if (!tiles.TryGetValue(Key(cx + dx, cz + dz), out var t)) continue;
                    foreach (var o in t.obstacles)
                        if (Mathf.Abs(o.x - x) < 5 && Mathf.Abs(o.z - z) < 5) nearList.Add(o);
                }
            return nearList;
        }

        void DisposeTile(TileData t)
        {
            foreach (var m in t.meshes) Object.Destroy(m);
            Object.Destroy(t.go);
        }

        void AddMesh(TileData tile, string name, MeshKit k, Material mat)
        {
            if (k.VertexCount == 0) return;
            var go = new GameObject(name);
            go.transform.SetParent(tile.go.transform, false);
            var mesh = k.ToMesh();
            tile.meshes.Add(mesh);
            go.AddComponent<MeshFilter>().sharedMesh = mesh;
            var mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterial = mat;
            mr.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
            mr.receiveShadows = false;
        }

        TileData BuildTile(int tx, int tz)
        {
            var T = terrain;
            var tile = new TileData { go = new GameObject($"Tile {tx},{tz}") };
            tile.go.transform.SetParent(root, false);
            var obstacles = tile.obstacles;
            float x0 = tx * Tile, z0 = tz * Tile;
            int n = (int)(Tile / Res) + 1;
            uint seed = T.seed;

            // ---- terrain ----
            var vp = new Vector3[n * n];
            var vc = new Color[n * n];
            Color dirt = MeshKit.Hex(0x9a7048), grassA = MeshKit.Hex(0x2d4a1f), grassB = MeshKit.Hex(0x4a5a26);
            Color moss = MeshKit.Hex(0x1f3318), stone = MeshKit.Hex(0x55524b);
            for (int j = 0; j < n; j++)
                for (int i = 0; i < n; i++)
                {
                    float x = x0 + i * Res, z = z0 + j * Res;
                    int k = j * n + i;
                    vp[k] = new Vector3(x, T.Height(x, z), z);
                    var tr = T.Trail(x, z);
                    float g = Noise2(seed + 41, x / 14, z / 14);
                    var c = Color.Lerp(grassA, grassB, g);
                    c = Color.Lerp(c, moss, Mathf.Max(0, Noise2(seed + 42, x / 30, z / 30) - 0.4f) * 1.5f);
                    float steep = T.Steepness(x, z);
                    if (steep > 0.55f) c = Color.Lerp(c, stone, Mathf.Min(1, (steep - 0.55f) * 3));
                    float edge = tr.dist - tr.halfWidth;
                    if (edge < 0.6f) c = Color.Lerp(c, dirt, Mathf.Min(1, (0.6f - edge) / 0.9f + 0.35f));
                    float v = 0.85f + Hash2(seed, i + tx * 97, j + tz * 89) * 0.3f;
                    vc[k] = new Color(c.r * v, c.g * v, c.b * v, 1);
                }
            var idx = new int[(n - 1) * (n - 1) * 6];
            int q = 0;
            for (int j = 0; j < n - 1; j++)
                for (int i = 0; i < n - 1; i++)
                {
                    int a = j * n + i, b = a + 1, d = a + n, e = d + 1;
                    idx[q++] = a; idx[q++] = d; idx[q++] = b;
                    idx[q++] = b; idx[q++] = d; idx[q++] = e;
                }
            var tm = new Mesh { name = "terrain" };
            tm.vertices = vp;
            tm.colors = vc;
            tm.triangles = idx;
            tm.RecalculateNormals();
            tm.RecalculateBounds();
            tile.meshes.Add(tm);
            var tgo = new GameObject("terrain");
            tgo.transform.SetParent(tile.go.transform, false);
            tgo.AddComponent<MeshFilter>().sharedMesh = tm;
            var tmr = tgo.AddComponent<MeshRenderer>();
            tmr.sharedMaterial = matFlat;
            tmr.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;

            // ---- nature: dart-throwing Poisson disk, kept off the trails ----
            uint rs; unchecked { rs = seed ^ ((uint)tx * 73856093u) ^ ((uint)tz * 19349663u); }
            var rng = new Mulberry32(rs);
            var placed = new List<Vector3>(); // x, z, r
            bool Sample(float r, float minTrail, out float px, out float pz, float maxTrail = float.PositiveInfinity)
            {
                px = x0 + rng.Next() * Tile;
                pz = z0 + rng.Next() * Tile;
                var tr = T.Trail(px, pz);
                float edge = tr.dist - tr.halfWidth;
                if (edge < minTrail || edge > maxTrail) return false;
                foreach (var p in placed)
                {
                    float ddx = p.x - px, ddz = p.y - pz, rr = p.z + r;
                    if (ddx * ddx + ddz * ddz < rr * rr) return false;
                }
                placed.Add(new Vector3(px, pz, r));
                return true;
            }
            var flat = new MeshKit();
            var soft = new MeshKit();
            void Put(MeshKit into, string kind, float x, float z, Vector3 scale, float yaw, float tilt = 0, float sink = 0, Color? tint = null)
            {
                var m = Matrix4x4.TRS(new Vector3(x, T.Height(x, z) - sink, z), MeshKit.EulerXYZ(tilt, yaw, tilt * 0.5f), scale);
                into.Add(geo[kind], m, tint);
            }
            float deadRatio = Mathf.Min(0.55f, 0.08f + Mathf.Max(0, tz) * 0.02f); // the forest sickens as you descend
            float dens = 0.55f + Noise2(seed + 50, tx * 0.7f, tz * 0.7f) * 0.7f; // clearings and thickets
            for (int a = 0; a < 170 * dens; a++)
            {
                if (!Sample(3.0f, 3.6f, out float px, out float pz)) continue;
                float s = 0.7f + rng.Next() * 0.8f;
                float roll = rng.Next();
                string kind = roll < deadRatio ? "dead" : roll < deadRatio + 0.22f ? "birch" : "pine";
                float sy = s * (0.9f + rng.Next() * 0.3f);
                float yaw = rng.Next() * 6.28f;
                float tilt = kind == "dead" ? (rng.Next() - 0.5f) * 0.3f : 0;
                Put(flat, kind, px, pz, new Vector3(s, sy, s), yaw, tilt, 0.3f);
                obstacles.Add(new Obstacle { x = px, z = pz, r = 0.35f * s + 0.1f, kind = ObstacleKind.Tree });
            }
            for (int a = 0; a < 45; a++)
            {
                if (!Sample(1.1f, 1.4f, out float px, out float pz)) continue;
                float s = 0.7f + rng.Next() * 0.7f;
                float yaw = rng.Next() * 6.28f;
                var tint = MeshKit.Hsl(0.25f + rng.Next() * 0.08f, 0.45f, 0.32f + rng.Next() * 0.15f);
                Put(flat, "bush", px, pz, new Vector3(s, s * 0.8f, s), yaw, 0, 0, tint);
                obstacles.Add(new Obstacle { x = px, z = pz, r = 0.9f * s, kind = ObstacleKind.Bush });
            }
            for (int a = 0; a < 30; a++)
            {
                if (!Sample(1.0f, 0.4f, out float px, out float pz)) continue;
                bool big = rng.Next() < 0.4f;
                float s = big ? 0.8f + rng.Next() * 1.2f : 0.25f + rng.Next() * 0.3f;
                float yaw = rng.Next() * 6.28f, tilt = rng.Next() * 0.5f;
                Put(flat, "rock", px, pz, new Vector3(s, s, s), yaw, tilt, s * 0.2f);
                if (big) obstacles.Add(new Obstacle { x = px, z = pz, r = 0.85f * s, kind = ObstacleKind.Rock });
            }
            for (int a = 0; a < 5; a++)
            {
                if (!Sample(3.2f, 2.5f, out float px, out float pz)) continue;
                float yaw = rng.Next() * 6.28f;
                Put(flat, "log", px, pz, Vector3.one, yaw, 0, 0.1f);
                for (int k = -2; k <= 2; k += 2)
                    obstacles.Add(new Obstacle { x = px + Mathf.Cos(yaw) * k, z = pz - Mathf.Sin(yaw) * k, r = 0.45f, kind = ObstacleKind.Log });
            }
            for (int a = 0; a < 70; a++)
            {
                float x = x0 + rng.Next() * Tile, z = z0 + rng.Next() * Tile;
                var tr = T.Trail(x, z);
                if (tr.dist - tr.halfWidth < 0.8f) continue;
                float s = 0.6f + rng.Next() * 0.8f;
                Put(soft, "fern", x, z, new Vector3(s, s, s), rng.Next() * 6.28f);
            }
            for (int a = 0; a < 650; a++)
            {
                float x = x0 + rng.Next() * Tile, z = z0 + rng.Next() * Tile;
                var tr = T.Trail(x, z);
                if (tr.dist - tr.halfWidth < 0.15f) continue;
                float s = 0.7f + rng.Next() * 1.1f;
                float sy = s * (0.8f + rng.Next() * 0.6f);
                float yaw = rng.Next() * 6.28f;
                var tint = MeshKit.Hsl(0.2f + rng.Next() * 0.1f, 0.5f, 0.55f + rng.Next() * 0.5f);
                Put(soft, "grass", x, z, new Vector3(s, sy, s), yaw, 0, 0, tint);
            }

            // ---- built features: wooden kicker ramps and rock-ledge drops on the trails ----
            var extraPosts = new List<Vector3>();
            var ramps = new MeshKit();
            Color plank = MeshKit.Hex(0x8a6a44), plankDark = MeshKit.Hex(0x5e4428);
            int i0 = Mathf.FloorToInt(x0 / Terrain.TrailSpacing);
            for (int i = i0 - 1; i <= i0 + 3; i++)
                for (int k = Mathf.FloorToInt(z0 / Terrain.FeatureCell) - 1; k <= Mathf.FloorToInt((z0 + Tile) / Terrain.FeatureCell) + 1; k++)
                {
                    var f = T.GetFeature(i, k);
                    if (f == null || f.x < x0 || f.x >= x0 + Tile || f.z < z0 || f.z >= z0 + Tile) continue;
                    float acx = f.dz, acz = -f.dx; // across
                    Vector2 At(float al, float ac) => new Vector2(f.x + f.dx * al + acx * ac, f.z + f.dz * al + acz * ac);
                    if (f.kind == FeatureKind.Ramp)
                    {
                        const int N = 8;
                        Vector3 Pt(float al, float ac, bool top)
                        {
                            var p = At(al, ac);
                            float g = T.Height(p.x, p.y);
                            return new Vector3(p.x, top ? g + Mathf.Max(0.04f, T.RampAt(f, p.x, p.y) + 0.04f) : g - 0.3f, p.y);
                        }
                        for (int s = 0; s < N; s++)
                        {
                            float a0 = -f.len + s / (float)N * f.len, a1 = -f.len + (s + 1) / (float)N * f.len - 0.001f;
                            var c = s % 2 == 1 ? plank : plankDark;
                            ramps.Quad(Pt(a0, -f.w, true), Pt(a0, f.w, true), Pt(a1, f.w, true), Pt(a1, -f.w, true), c);
                            ramps.Quad(Pt(a0, -f.w, false), Pt(a0, -f.w, true), Pt(a1, -f.w, true), Pt(a1, -f.w, false), plankDark);
                            ramps.Quad(Pt(a1, f.w, false), Pt(a1, f.w, true), Pt(a0, f.w, true), Pt(a0, f.w, false), plankDark);
                        }
                        const float e = -0.001f;
                        ramps.Quad(Pt(e, f.w, false), Pt(e, f.w, true), Pt(e, -f.w, true), Pt(e, -f.w, false), plankDark); // lip face
                    }
                    else
                    {
                        // a broken line of rock slabs along the lip
                        for (float c = -f.w - 1.5f; c <= f.w + 1.5f; c += 0.9f)
                        {
                            var p = At(-0.35f, c + (rng.Next() - 0.5f) * 0.3f);
                            float sz = 0.45f + rng.Next() * 0.35f;
                            Put(flat, "rock", p.x, p.y, new Vector3(sz * 1.3f, sz * 0.7f, sz), rng.Next() * 6.28f, 0, 0.15f);
                        }
                    }
                    for (int side = -1; side <= 1; side += 2)
                    {
                        var p = At(-6, side * (f.w + 0.7f));
                        extraPosts.Add(new Vector3(p.x, T.Height(p.x, p.y), p.y));
                    }
                }

            // ---- mud puddles: mostly on or beside trails, where riders churned the ground ----
            var mud = new MeshKit();
            int mudCount = 0;
            for (int a = 0; a < 14; a++)
            {
                float z = z0 + rng.Next() * Tile;
                int i = Mathf.RoundToInt((x0 + Tile / 2) / 40) + Mathf.FloorToInt(rng.Next() * 3) - 1;
                float x = rng.Next() < 0.75f ? T.TrailCentre(i, z) + (rng.Next() - 0.5f) * T.TrailHalfWidth(i) * 2 : x0 + rng.Next() * Tile;
                if (x < x0 || x > x0 + Tile || mudCount >= 6 || z < 50) continue;
                float r = 0.9f + rng.Next() * 1.4f;
                float gx = (T.Height(x + 1, z) - T.Height(x - 1, z)) / 2;
                float gz = (T.Height(x, z + 1) - T.Height(x, z - 1)) / 2;
                var rot = Quaternion.FromToRotation(Vector3.up, new Vector3(-gx, 1, -gz).normalized) * Quaternion.AngleAxis(rng.Next() * 360f, Vector3.up);
                float sx = r * (1 + rng.Next() * 0.6f);
                mud.Add(geoMud, Matrix4x4.TRS(new Vector3(x, T.Height(x, z) + 0.08f, z), rot, new Vector3(sx, 1, r)));
                obstacles.Add(new Obstacle { x = x, z = z, r = r * 1.1f, kind = ObstacleKind.Mud });
                mudCount++;
            }

            // ---- trail markers: pale painted posts along every trail so the routes read at a glance ----
            var posts = new MeshKit();
            int firstTrail = Mathf.FloorToInt(x0 / 40) - 1;
            for (int i = firstTrail; i <= firstTrail + 3; i++)
                for (float zz = Mathf.Ceil(z0 / 18) * 18; zz < z0 + Tile; zz += 18)
                {
                    int side = ((Mathf.FloorToInt(zz / 18) + i) % 2 + 2) % 2 == 1 ? 1 : -1;
                    float px = T.TrailCentre(i, zz) + side * (T.TrailHalfWidth(i) + 0.5f);
                    if (px < x0 || px >= x0 + Tile) continue;
                    posts.Add(geoPost, Matrix4x4.Translate(new Vector3(px, T.Height(px, zz), zz)));
                }
            foreach (var v in extraPosts) posts.Add(geoPost, Matrix4x4.TRS(v, Quaternion.identity, new Vector3(1.3f, 1.6f, 1.3f)));

            // ---- horror props along trails ----
            void TrailProp(string g, float off)
            {
                float z = z0 + rng.Next() * Tile;
                int i = Mathf.RoundToInt((x0 + Tile / 2) / 40) + Mathf.FloorToInt(rng.Next() * 2) - 1;
                float cx = T.TrailCentre(i, z) + (rng.Next() < 0.5f ? -1 : 1) * (T.TrailHalfWidth(i) + off);
                if (cx < x0 || cx > x0 + Tile) return;
                soft.Add(geo[g], Matrix4x4.TRS(new Vector3(cx, T.Height(cx, z), z), Quaternion.AngleAxis(rng.Next() * 360f, Vector3.up), Vector3.one));
            }
            if (tz > 0 && rng.Next() < 0.4f) TrailProp("sign", 0.9f);
            if (tz > 1 && rng.Next() < 0.25f) TrailProp("bike", 1.5f + rng.Next() * 2);
            if (tz > 2 && rng.Next() < 0.15f) TrailProp("tent", 6 + rng.Next() * 5);

            AddMesh(tile, "nature", flat, matFlat);
            AddMesh(tile, "soft", soft, matSoft);
            AddMesh(tile, "ramps", ramps, matSoft);
            AddMesh(tile, "mud", mud, matMud);
            AddMesh(tile, "posts", posts, matPost);
            return tile;
        }
    }
}
