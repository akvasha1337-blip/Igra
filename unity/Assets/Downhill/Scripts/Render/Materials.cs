using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace Downhill
{
    /// <summary>Creates materials on the game's own vertex-colour shader.</summary>
    public sealed class Materials
    {
        readonly Shader lit;
        readonly Dictionary<string, Material> cache = new Dictionary<string, Material>();

        public Materials()
        {
            lit = Resources.Load<Shader>("Shaders/DownhillLit");
            if (lit == null) lit = Shader.Find("Downhill/Lit");
            if (lit == null) Debug.LogError("DOWNHILL: shader Downhill/Lit is missing (Assets/Downhill/Resources/Shaders).");
        }

        public Material Make(string name, bool cull = true, Color? tint = null, Color? emission = null, float spec = 0)
        {
            if (cache.TryGetValue(name, out var m)) return m;
            m = new Material(lit) { name = name };
            // SetVector, not SetColor: values are already linear and must not be colour-converted again
            m.SetVector("_Color", (Vector4)(tint ?? Color.white));
            m.SetVector("_Emission", (Vector4)(emission ?? Color.black));
            m.SetFloat("_Spec", spec);
            m.SetFloat("_Cull", cull ? (float)CullMode.Back : (float)CullMode.Off);
            cache[name] = m;
            return m;
        }

        /// <summary>A solid-colour material (hex is sRGB, like Three.js colours).</summary>
        public Material Solid(int hex, int emissiveHex = 0, float spec = 0, bool cull = true)
            => Make($"solid {hex:x6} {emissiveHex:x6} {spec} {cull}", cull, MeshKit.Hex(hex), MeshKit.Hex(emissiveHex), spec);
    }

    /// <summary>
    /// The scene's lights, fed to Downhill/Lit as globals. Values are Three.js light intensities;
    /// the shader's Lambert has no 1/PI, so it is folded in here.
    /// </summary>
    public static class LightRig
    {
        const float InvPi = 1f / Mathf.PI;
        static readonly int Sky = Shader.PropertyToID("_DH_Sky"), Ground = Shader.PropertyToID("_DH_GroundCol");
        static readonly int MoonDir = Shader.PropertyToID("_DH_MoonDir"), MoonCol = Shader.PropertyToID("_DH_MoonCol");
        static readonly int LampPos = Shader.PropertyToID("_DH_LampPos"), LampDir = Shader.PropertyToID("_DH_LampDir");
        static readonly int LampCol = Shader.PropertyToID("_DH_LampCol"), LampParams = Shader.PropertyToID("_DH_LampParams");
        static readonly int FillPos = Shader.PropertyToID("_DH_FillPos"), FillCol = Shader.PropertyToID("_DH_FillCol");
        static readonly int GlowPos = Shader.PropertyToID("_DH_GlowPos"), GlowCol = Shader.PropertyToID("_DH_GlowCol");
        static readonly int Fog = Shader.PropertyToID("_DH_FogCol");

        static Vector4 Mul(Color c, float k) => new Vector4(c.r * k, c.g * k, c.b * k, 1);

        public static void Hemisphere(int skyHex, int groundHex, float intensity)
        {
            Shader.SetGlobalVector(Sky, Mul(MeshKit.Hex(skyHex), intensity * InvPi));
            Shader.SetGlobalVector(Ground, Mul(MeshKit.Hex(groundHex), intensity * InvPi));
        }

        public static void Moon(Vector3 towardMoon, int hex, float intensity)
        {
            Shader.SetGlobalVector(MoonDir, towardMoon.normalized);
            Shader.SetGlobalVector(MoonCol, Mul(MeshKit.Hex(hex), intensity * InvPi));
        }

        /// <summary>Three.js SpotLight(color, intensity, distance, angle, penumbra, decay).</summary>
        public static void Lamp(Vector3 pos, Vector3 dir, int hex, float intensity, float distance, float angle, float penumbra, float decay)
        {
            Shader.SetGlobalVector(LampPos, pos);
            Shader.SetGlobalVector(LampDir, dir.normalized);
            Shader.SetGlobalVector(LampCol, Mul(MeshKit.Hex(hex), intensity * InvPi));
            Shader.SetGlobalVector(LampParams, new Vector4(distance, Mathf.Cos(angle), Mathf.Cos(angle * (1 - penumbra)), decay));
        }

        public static void Fill(Vector3 pos, int hex, float intensity, float range)
        {
            Shader.SetGlobalVector(FillPos, new Vector4(pos.x, pos.y, pos.z, range));
            Shader.SetGlobalVector(FillCol, Mul(MeshKit.Hex(hex), intensity * InvPi));
        }

        public static void Glow(Vector3 pos, int hex, float intensity, float range)
        {
            Shader.SetGlobalVector(GlowPos, new Vector4(pos.x, pos.y, pos.z, range));
            Shader.SetGlobalVector(GlowCol, Mul(MeshKit.Hex(hex), intensity * InvPi));
        }

        /// <summary>Fog colour is linear (already converted).</summary>
        public static void SetFog(Color linear, float density)
        {
            Shader.SetGlobalVector(Fog, new Vector4(linear.r, linear.g, linear.b, density));
        }
    }

    /// <summary>Many tiny glowing specks in one mesh, moved every frame (fireflies, drips).</summary>
    public sealed class Specks
    {
        public readonly GameObject go;
        readonly Mesh mesh;
        readonly Vector3[] verts;
        readonly Vector3[] corners;
        public readonly Vector3[] positions;

        public Specks(string name, int count, float size, Material mat)
        {
            positions = new Vector3[count];
            float s = size * 0.5f;
            corners = new[] { new Vector3(0, s, 0), new Vector3(-s, -s * 0.5f, -s), new Vector3(s, -s * 0.5f, -s), new Vector3(0, -s * 0.5f, s) };
            verts = new Vector3[count * 4];
            var tris = new int[count * 12];
            for (int i = 0; i < count; i++)
            {
                int v = i * 4, t = i * 12;
                int[] f = { 0, 2, 1, 0, 3, 2, 0, 1, 3, 1, 2, 3 };
                for (int k = 0; k < 12; k++) tris[t + k] = v + f[k];
            }
            mesh = new Mesh { name = name };
            mesh.MarkDynamic();
            mesh.vertices = verts;
            mesh.triangles = tris;
            var cols = new Color[verts.Length];
            for (int i = 0; i < cols.Length; i++) cols[i] = Color.white;
            mesh.colors = cols;
            var nrm = new Vector3[verts.Length];
            for (int i = 0; i < nrm.Length; i++) nrm[i] = Vector3.up;
            mesh.normals = nrm;
            go = new GameObject(name);
            go.AddComponent<MeshFilter>().sharedMesh = mesh;
            var mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterial = mat;
            mr.shadowCastingMode = ShadowCastingMode.Off;
        }

        /// <summary>Push positions (local to go) into the mesh.</summary>
        public void Apply()
        {
            for (int i = 0; i < positions.Length; i++)
                for (int k = 0; k < 4; k++) verts[i * 4 + k] = positions[i] + corners[k];
            mesh.vertices = verts;
            mesh.bounds = new Bounds(Vector3.zero, Vector3.one * 10000);
        }
    }
}
