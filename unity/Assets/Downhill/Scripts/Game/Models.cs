// Procedural low-poly models built from primitives: no external assets.
// Ported numerically from the Three.js version (see MeshKit for the coordinate convention).
using System.Collections.Generic;
using UnityEngine;

namespace Downhill
{
    static class Obj
    {
        public static Transform Group(string name, Transform parent)
        {
            var t = new GameObject(name).transform;
            if (parent) t.SetParent(parent, false);
            return t;
        }

        public static Transform MeshObj(string name, MeshKit k, Material mat, Transform parent)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.AddComponent<MeshFilter>().sharedMesh = k.ToMesh();
            var mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterial = mat;
            mr.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
            mr.receiveShadows = false;
            return go.transform;
        }
    }

    /// <summary>A cylinder whose ends can be placed at two arbitrary points (parent space).</summary>
    sealed class Limb
    {
        public readonly Transform t;
        public Limb(string name, float radius, Material mat, Transform parent, float r2 = -1)
        {
            if (r2 < 0) r2 = radius;
            t = Obj.MeshObj(name, MeshKit.Cylinder(r2, radius, 1, 7).Translate(0, 0.5f, 0), mat, parent);
        }

        public void Span(Vector3 a, Vector3 b)
        {
            t.localPosition = a;
            var d = b - a;
            float len = d.magnitude;
            t.localScale = new Vector3(1, len, 1);
            t.localRotation = Quaternion.FromToRotation(Vector3.up, d / (len > 0 ? len : 1));
        }
    }

    /// <summary>
    /// First-person bike + rider: what you see when you look down. Local +Z = forward, origin on the
    /// ground under the bottom bracket. The camera is a child of eye.
    /// </summary>
    public sealed class Cockpit
    {
        public readonly Transform root, tilt, bars, eye, lamp, lampTarget, fill;
        readonly Transform wheel;
        readonly List<(Limb arm, Limb fore, Transform glove, float side)> hands = new List<(Limb, Limb, Transform, float)>();
        public float steer;
        public float push; // -1..1, rocks the body side to side on each stroke
        /// <summary>When set (crash animation), the eye's pose in tilt-local space; otherwise the riding pose.</summary>
        public bool eyeOverride;
        public Vector3 eyePos;
        public Quaternion eyeRot = Quaternion.identity;

        public Cockpit(Materials mats)
        {
            var frame = mats.Solid(0x9a2418);
            var black = mats.Solid(0x141414);
            var metal = mats.Solid(0x8c8c88);
            var sleeve = mats.Solid(0x5d6b47);
            var glove = mats.Solid(0x2b2b2e);
            var skin = mats.Solid(0xa77d62);
            root = Obj.Group("Cockpit", null);
            tilt = Obj.Group("tilt", root);
            bars = Obj.Group("bars", tilt);
            eye = Obj.Group("eye", tilt);
            eye.localPosition = new Vector3(0, 1.42f, -0.02f);

            new Limb("toptube", 0.035f, frame, tilt).Span(new Vector3(0, 0.92f, -0.3f), new Vector3(0, 1.0f, 0.5f));
            new Limb("downtube", 0.045f, frame, tilt).Span(new Vector3(0, 0.4f, 0), new Vector3(0, 0.95f, 0.55f));

            // steering assembly pivots around the head tube
            bars.localPosition = new Vector3(0, 0, 0.56f);
            new Limb("stem", 0.03f, black, bars).Span(new Vector3(0, 0.98f, 0), new Vector3(0, 1.1f, 0.06f));
            new Limb("bar", 0.018f, black, bars).Span(new Vector3(-0.38f, 1.11f, 0.06f), new Vector3(0.38f, 1.11f, 0.06f));
            for (int side = -1; side <= 1; side += 2)
            {
                new Limb("grip", 0.026f, black, bars).Span(new Vector3(side * 0.24f, 1.11f, 0.06f), new Vector3(side * 0.38f, 1.11f, 0.06f));
                new Limb("lever", 0.008f, metal, bars).Span(new Vector3(side * 0.2f, 1.12f, 0.08f), new Vector3(side * 0.3f, 1.1f, 0.16f));
                new Limb("fork", 0.025f, metal, bars).Span(new Vector3(side * 0.06f, 0.98f, 0.02f), new Vector3(side * 0.06f, 0.36f, 0.18f));
            }
            Obj.MeshObj("crown", MeshKit.Box(0.16f, 0.04f, 0.06f), black, bars).localPosition = new Vector3(0, 0.97f, 0.02f);
            wheel = Obj.MeshObj("wheel", MeshKit.Torus(0.34f, 0.065f, 6, 20), black, bars);
            wheel.localPosition = new Vector3(0, 0.36f, 0.18f);
            wheel.localRotation = Quaternion.AngleAxis(90, Vector3.up);
            Obj.MeshObj("knobs", MeshKit.Torus(0.4f, 0.02f, 3, 30), black, wheel);
            var lampBody = Obj.MeshObj("lampBody", MeshKit.Cylinder(0.035f, 0.04f, 0.08f, 8).RotX(Mathf.PI / 2), black, bars);
            lampBody.localPosition = new Vector3(0.1f, 1.15f, 0.1f);
            var lens = Obj.MeshObj("lens", MeshKit.Circle(0.032f, 10), mats.Make("lens", tint: Color.black, emission: MeshKit.Hex(0xfff4d8)), bars);
            lens.localPosition = new Vector3(0.1f, 1.15f, 0.141f);

            // arms reach from behind the camera to the grips
            for (int side = -1; side <= 1; side += 2)
            {
                var arm = new Limb("arm", 0.07f, sleeve, tilt, 0.085f);
                var fore = new Limb("forearm", 0.055f, sleeve, tilt, 0.065f);
                var g = Obj.MeshObj("glove", MeshKit.Box(0.1f, 0.085f, 0.14f), glove, tilt);
                for (int f = 0; f < 4; f++)
                    Obj.MeshObj("knuckle", MeshKit.Box(0.022f, 0.03f, 0.05f), glove, g).localPosition = new Vector3(-0.035f + f * 0.023f, 0.045f, 0.04f);
                var wrist = Obj.MeshObj("wrist", MeshKit.Cylinder(0.035f, 0.035f, 0.04f, 6), skin, g);
                wrist.localRotation = Quaternion.AngleAxis(90, Vector3.right);
                wrist.localPosition = new Vector3(0, 0, -0.08f);
                hands.Add((arm, fore, g, side));
            }

            lamp = Obj.Group("headlamp", tilt);
            lamp.localPosition = new Vector3(0.1f, 1.2f, 0.7f);
            lampTarget = Obj.Group("headlampTarget", tilt);
            lampTarget.localPosition = new Vector3(0, 0, 14);
            fill = Obj.Group("fill", tilt);
            fill.localPosition = new Vector3(0, 1.45f, 0.25f);
        }

        /// <summary>Push the lamp and fill light into the shader globals.</summary>
        public void ApplyLights()
        {
            var p = lamp.position;
            LightRig.Lamp(p, lampTarget.position - p, 0xffefcf, 90, 60, 0.42f, 0.5f, 1.3f);
            LightRig.Fill(fill.position, 0xffe2c0, 2.2f, 2.2f);
        }

        float wheelAngle;

        public void Animate(float speed, float dt)
        {
            wheelAngle -= speed / 0.36f * dt;
            wheel.localRotation = MeshKit.EulerXYZ(wheelAngle, Mathf.PI / 2, 0);
            float barYaw = steer * 0.35f;
            bars.localRotation = Quaternion.AngleAxis(barYaw * Mathf.Rad2Deg, Vector3.up);
            float bob = Mathf.Abs(push) * 0.03f;
            if (eyeOverride)
            {
                eye.localPosition = eyePos;
                eye.localRotation = eyeRot;
            }
            else
            {
                eye.localPosition = new Vector3(push * 0.035f, 1.42f - bob, -0.02f);
                eye.localRotation = Quaternion.identity;
            }
            foreach (var h in hands)
            {
                // grip point in tilt space (follows the bars' yaw)
                var grip = Quaternion.AngleAxis(barYaw * Mathf.Rad2Deg, Vector3.up) * new Vector3(h.side * 0.31f, 1.11f, 0.06f) + bars.localPosition;
                h.glove.localPosition = grip;
                h.glove.localRotation = bars.localRotation;
                var sh = new Vector3(h.side * 0.22f + push * 0.04f, 1.28f - bob, -0.06f);
                var el = new Vector3(h.side * 0.36f, 1.2f - bob * 0.5f, 0.2f);
                h.arm.Span(sh, el);
                h.fore.Span(el, grip);
            }
        }
    }

    /// <summary>
    /// The creature: a six-metre heap of black, wet substance that never holds a shape, hauling
    /// itself along on a dozen long human arms that sprout from everywhere. Pale half-absorbed faces
    /// push out of the front of the mass, mouths stretched open in screams. It drips as it moves.
    /// </summary>
    public sealed class CreatureModel
    {
        sealed class Arm
        {
            public Transform root, upper, fore, hand;
            public float phase;
            public bool front; // faces the victim: these reach for you
        }

        sealed class Face
        {
            public Transform g, mouth;
            public float phase;
        }

        public readonly Transform root; // local +Z = forward, origin on the ground
        readonly Transform massT;
        readonly Mesh massMesh;
        readonly Vector3[] basePos, work;
        readonly Vector3[] normals;
        readonly List<Arm> arms = new List<Arm>();
        readonly List<Face> faces = new List<Face>();
        readonly Transform glowPoint;
        readonly Specks drips;
        readonly float[] dripV;
        float t = Random.value * 10;
        float twitchT, lurch;
        public float reach;          // 0..1 front arms thrown at the camera
        public float? jawOverride;   // 0..1 forced mouth opening (kill animations)
        public bool still;           // standing between the trees, staring

        public CreatureModel(Materials mats, string name)
        {
            var tar = mats.Make("tar", tint: MeshKit.Hex(0x2c1e1b), emission: MeshKit.Hex(0x1e0806), spec: 1);
            var skin = mats.Make("cskin", tint: MeshKit.Hex(0xb0a896), emission: MeshKit.Hex(0x3a3630));
            var black = mats.Make("void", tint: Color.black);
            var bone = mats.Make("bone", tint: MeshKit.Hex(0xd8d0b8), emission: MeshKit.Hex(0x1c1a14));
            root = Obj.Group(name, null);

            var massKit = MeshKit.Icosahedron(1, 4).Paint(Color.white, 0);
            massT = Obj.MeshObj("mass", massKit, tar, root);
            massMesh = massT.GetComponent<MeshFilter>().sharedMesh;
            massMesh.MarkDynamic();
            basePos = massKit.pos.ToArray();
            work = new Vector3[basePos.Length];
            normals = new Vector3[basePos.Length];
            massT.localScale = new Vector3(2.6f, 3.0f, 2.4f);
            massT.localPosition = new Vector3(0, 2.9f, 0);
            // sickly under-glow so the silhouette and pale faces read in the dark
            glowPoint = Obj.Group("glow", root);
            glowPoint.localPosition = new Vector3(0, 2.5f, -3.2f);

            MeshKit Cyl(float len, float r1, float r2) => MeshKit.Cylinder(r2, r1, len, 6).RotX(Mathf.PI / 2).Translate(0, 0, len / 2);

            // a dozen arms: a ring low down that crawls, and more higher up that grope and reach
            var dirs = new List<(float yaw, float elev, bool front)>();
            for (int i = 0; i < 7; i++) dirs.Add((-1.2f + i / 6f * 2.4f, -0.35f + (i % 2) * 0.12f, true));
            for (int i = 0; i < 6; i++) dirs.Add((i / 6f * Mathf.PI * 2 + 0.3f, 0.35f + (i % 3) * 0.2f, i % 3 == 0));
            for (int i = 0; i < dirs.Count; i++)
            {
                var (yaw, elev, front) = dirs[i];
                var armRoot = Obj.Group("arm", root);
                var dir = new Vector3(Mathf.Sin(yaw) * Mathf.Cos(elev), Mathf.Sin(elev), Mathf.Cos(yaw) * Mathf.Cos(elev));
                armRoot.localPosition = new Vector3(dir.x * 2.3f, 2.9f + dir.y * 2.7f, dir.z * 2.1f);
                armRoot.localRotation = Quaternion.LookRotation(dir); // local +Z points out of the mass
                float len = 1.5f + ((i * 7) % 5) * 0.18f;
                var upper = Obj.Group("upper", armRoot);
                Obj.MeshObj("u", Cyl(len, 0.13f, 0.09f), i % 4 == 0 ? tar : skin, upper);
                var fore = Obj.Group("fore", upper);
                fore.localPosition = new Vector3(0, 0, len);
                Obj.MeshObj("elbow", MeshKit.Icosahedron(0.1f), skin, fore);
                Obj.MeshObj("f", Cyl(len * 1.05f, 0.085f, 0.05f), skin, fore);
                var hand = Obj.Group("hand", fore);
                hand.localPosition = new Vector3(0, 0, len * 1.05f);
                Obj.MeshObj("palm", MeshKit.Box(0.2f, 0.06f, 0.22f).Translate(0, 0, 0.1f), skin, hand);
                for (int f = 0; f < 5; f++)
                {
                    var finger = Obj.Group("finger", hand);
                    finger.localPosition = new Vector3(-0.08f + f * 0.04f, 0, 0.2f);
                    finger.localRotation = MeshKit.EulerXYZ(0.35f, (f - 2) * 0.18f, 0);
                    Obj.MeshObj("fi", Cyl(0.34f, 0.02f, 0.012f), skin, finger);
                    Obj.MeshObj("claw", MeshKit.Cone(0.014f, 0.1f, 3).RotX(Mathf.PI / 2).Translate(0, 0, 0.38f), bone, finger);
                }
                arms.Add(new Arm { root = armRoot, upper = upper, fore = fore, hand = hand, phase = i * 1.7f, front = front });
            }

            // half-absorbed screaming faces on the front of the mass
            float[,] fp = { { 0, 3.6f, 1.0f }, { -0.9f, 2.5f, 0.8f }, { 0.95f, 2.9f, 0.75f }, { 0.3f, 4.6f, 0.6f } };
            for (int k = 0; k < 4; k++)
            {
                float x = fp[k, 0], y = fp[k, 1], sc = fp[k, 2];
                var g = Obj.Group("face", root);
                float zz = Mathf.Sqrt(Mathf.Max(0, 1 - (x / 2.6f) * (x / 2.6f) - ((y - 2.9f) / 3) * ((y - 2.9f) / 3))) * 2.4f + 0.05f;
                g.localPosition = new Vector3(x, y, zz);
                g.localScale = Vector3.one * sc;
                Obj.MeshObj("head", MeshKit.Sphere(0.32f, 8, 7), skin, g).localScale = new Vector3(0.85f, 1.25f, 0.6f);
                for (int side = -1; side <= 1; side += 2)
                    Obj.MeshObj("socket", MeshKit.Sphere(0.07f, 6, 5), black, g).localPosition = new Vector3(side * 0.11f, 0.12f, 0.17f);
                var mouth = Obj.MeshObj("mouth", MeshKit.Sphere(0.1f, 8, 6), black, g);
                mouth.localPosition = new Vector3(0, -0.15f, 0.17f);
                mouth.localScale = new Vector3(0.9f, 1.8f, 0.5f);
                for (int i = 0; i < 6; i++)
                {
                    var tooth = Obj.MeshObj("tooth", MeshKit.Cone(0.015f, 0.06f, 3), bone, g);
                    tooth.localPosition = new Vector3(-0.06f + i * 0.024f, -0.02f, 0.2f);
                    tooth.localRotation = Quaternion.AngleAxis(180, Vector3.right);
                }
                faces.Add(new Face { g = g, mouth = mouth, phase = Random.value * 6 });
            }

            // dripping substance
            drips = new Specks("drips", 60, 0.12f, mats.Make("drip", tint: Color.black, emission: MeshKit.Hex(0x1a0606)));
            drips.go.transform.SetParent(root, false);
            dripV = new float[60];
            for (int i = 0; i < 60; i++) RespawnDrip(i);
        }

        void RespawnDrip(int i)
        {
            float a = Random.value * Mathf.PI * 2;
            drips.positions[i] = new Vector3(Mathf.Sin(a) * (1.5f + Random.value), 1 + Random.value * 4, Mathf.Cos(a) * (1.4f + Random.value));
            dripV[i] = 0;
        }

        public bool Visible
        {
            get => root.gameObject.activeSelf;
            set => root.gameObject.SetActive(value);
        }

        public Vector3 GlowWorld => glowPoint.position;

        public void Animate(float speed, float dt)
        {
            bool moving = !still;
            t += dt * (moving ? 1.6f + speed * 0.12f : 0.4f);

            // the mass churns and sags (flat shading: three vertices per face)
            for (int i = 0; i < basePos.Length; i++)
            {
                var b = basePos[i];
                float d = 1 + 0.14f * Mathf.Sin(3.3f * b.x + t * 2.1f) * Mathf.Sin(2.9f * b.y - t * 1.7f) + 0.09f * Mathf.Sin(5.1f * b.z + t * 2.7f) + 0.05f * Mathf.Sin(11 * b.x + 9 * b.y + t * 5);
                if (b.y < -0.4f) d *= 1 + (-0.4f - b.y) * 0.5f; // spreads out where it touches the ground
                work[i] = b * d;
            }
            for (int i = 0; i < work.Length; i += 3)
            {
                var n = Vector3.Cross(work[i + 1] - work[i], work[i + 2] - work[i]).normalized;
                normals[i] = normals[i + 1] = normals[i + 2] = n;
            }
            massMesh.vertices = work;
            massMesh.normals = normals;

            // lurch: the body heaves forward each time the crawling arms pull
            float pull = moving ? Mathf.Max(0, Mathf.Sin(t * 2)) : 0;
            lurch += (pull - lurch) * Mathf.Min(1, dt * 8);
            massT.localScale = new Vector3(2.6f - lurch * 0.15f, 3.0f - lurch * 0.35f, 2.4f + lurch * 0.4f);
            massT.localPosition = new Vector3(0, 2.9f, lurch * 0.4f);

            // arms: crawlers plant and drag, the rest grope; front ones reach for you
            twitchT -= dt;
            bool twitch = twitchT <= 0;
            if (twitch) twitchT = 0.1f + Random.value * 0.3f;
            foreach (var arm in arms)
            {
                float ph = t * 2 + arm.phase;
                float sx, sy, el;
                if (!moving)
                {
                    sx = 0.9f + Mathf.Sin(ph * 0.3f) * 0.1f;
                    sy = Mathf.Sin(ph * 0.2f) * 0.1f;
                    el = 0.4f;
                }
                else if (arm.root.localPosition.y < 2.6f)
                {
                    // crawler: swing out and forward, slam down, pull back
                    sx = 0.5f + Mathf.Sin(ph) * 0.7f;
                    sy = Mathf.Cos(ph) * 0.35f;
                    el = 0.3f + Mathf.Max(0, Mathf.Cos(ph)) * 1.1f;
                }
                else
                {
                    sx = -0.2f + Mathf.Sin(ph * 1.3f) * 0.8f;
                    sy = Mathf.Sin(ph * 0.9f + 1) * 0.7f;
                    el = 0.6f + Mathf.Sin(ph * 1.7f) * 0.6f;
                }
                if (arm.front && reach > 0)
                {
                    sx = Mathf.Lerp(sx, -0.25f, reach);
                    el = Mathf.Lerp(el, 0.1f, reach);
                }
                arm.upper.localRotation = MeshKit.EulerXYZ(sx, sy, 0);
                arm.fore.localRotation = Quaternion.AngleAxis(el * Mathf.Rad2Deg, Vector3.right);
                if (twitch && Random.value < 0.3f)
                    arm.hand.localRotation = MeshKit.EulerXYZ((Random.value - 0.5f) * 1.2f, (Random.value - 0.5f) * 0.8f, (Random.value - 0.5f) * 1.5f);
            }

            // faces scream
            foreach (var f in faces)
            {
                float open = jawOverride ?? 0.5f + 0.5f * Mathf.Abs(Mathf.Sin(t * 0.8f + f.phase));
                f.mouth.localScale = new Vector3(0.7f + open * 0.5f, 1.0f + open * 2.4f, 0.5f);
                if (twitch && Random.value < 0.4f)
                    f.g.localRotation = MeshKit.EulerXYZ((Random.value - 0.5f) * 0.5f, (Random.value - 0.5f) * 0.8f, (Random.value - 0.5f) * 0.9f);
            }

            // drips fall and respawn
            for (int i = 0; i < dripV.Length; i++)
            {
                dripV[i] += 9.8f * dt * 0.5f;
                drips.positions[i].y -= dripV[i] * dt;
                if (drips.positions[i].y < 0) RespawnDrip(i);
            }
            drips.Apply();
        }

        /// <summary>The main (largest) face: kill animations aim the camera at it.</summary>
        public Vector3 HeadWorld() => faces[0].g.position;
    }
}
