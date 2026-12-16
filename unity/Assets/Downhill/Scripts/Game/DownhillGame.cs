// Game orchestration: first-person free ride down an open mountainside, chased by the creature.
// A straight port of the web version's Game.ts. The world is built entirely in code at start-up,
// so this component is all a scene needs (Bootstrap adds it automatically).
using System.Collections.Generic;
using Downhill.Audio;
using UnityEngine;
using static Downhill.Rng;

namespace Downhill
{
    public enum GameState { Title, Playing, Paused, Dying, Dead }

    public sealed partial class DownhillGame : MonoBehaviour
    {
        // ---- tuning ----
        const float G_K = 9.8f * 0.55f;   // share of gravity along the slope that reaches the wheels
        const float DRAG = 0.0055f;       // air, v^2
        const float ROLL_TRAIL = 0.22f;
        const float ROLL_OFFROAD = 0.4f;  // barely slower off-trail
        const float TRAIL_BONUS = 0.18f;  // a little extra flow on packed dirt
        const float ROLL_MUD = 1.3f;      // plus extra drag below: slows you hard at speed, never traps you
        const float ROLL_BUSH = 1.2f;
        const float PUSH = 0.75f;         // m/s per full pedal stroke
        const float MAX_SPEED = 28;
        const float CREATURE_START = 50;
        const float CATCH_DIST = 6;
        const float CATCH_TIME = 1.2f;
        const float CRASH_TIME = 2.8f;    // fall, lie there, get up, look back, pick the bike up, remount

        struct Crumb { public float x, z, arc; }

        public GameState state = GameState.Title;
        public string seedStr = "";
        public bool bot;             // test autopilot (-bot on the command line)
        bool debugOn;

        Camera cam;
        Materials mats;
        AudioEngine synth;
        readonly Cadence cadence = new Cadence();
        GameInput input;
        Settings settings;
        Terrain terrain;
        Forest forest;
        Cockpit cockpit;
        CreatureModel blob, ghost;
        Specks fireflies;
        Color fogColor;
        float fogDensity = 0.03f;
        float hemiIntensity = 0.9f, moonIntensity = 0.45f;

        // rider
        public float x, z, yaw; // heading; 0 = +z = downhill, + = toward +x (right)
        float lookYaw;          // where the mouse is looking (PC); the bike turns toward it
        float pitch = 0.08f, lookBackT;
        public float v;
        float pendingBoost, turnRate, crashT;
        bool braking, botBrake;
        // airtime off ramps and ledges, measured relative to the bare hillside
        float off, vOff, airT, landDip;
        bool air, inMud, inBush, onTrail = true;
        float grade;
        public float arc; // total path length ridden
        readonly List<Crumb> crumbs = new List<Crumb>();
        float startH;

        // creature
        public float creatureDist = CREATURE_START, creatureSpeed;
        float catchTimer;
        enum Lunge { None, Silent, Go }
        Lunge lungeState;
        float lungeT, nextLunge = 25, nextGlimpse = 14, glimpseT, nextSnap = 3, nextHeart, nextVoice = 4, nextSlap = 1;

        // feel
        float runTime, flow, adrenalineT, shake, dyingT, judgeTimer, fps = 60, time;
        int strokes, crashes;
        float botNext;
        Side botSide = Side.L;
        float? botAxis;
        float pendingGasp = -1;

        void Awake()
        {
            Application.targetFrameRate = 60;
            QualitySettings.vSyncCount = 0;
            Screen.sleepTimeout = SleepTimeout.NeverSleep;
            var args = System.Environment.GetCommandLineArgs();
            foreach (var a in args)
            {
                if (a == "-bot") bot = true;
                if (a == "-debug") debugOn = true;
                if (a.StartsWith("-seed=")) seedStr = a.Substring(6);
            }
            if (string.IsNullOrEmpty(seedStr)) seedStr = RandomSeedString();
            settings = Settings.Load();
            mats = new Materials();

            // camera rendering into the low-res retro target; a display camera just clears the screen
            var camGo = new GameObject("Eye Camera");
            cam = camGo.AddComponent<Camera>();
            cam.fieldOfView = 92;
            cam.nearClipPlane = 0.05f;
            cam.farClipPlane = 260;
            cam.clearFlags = CameraClearFlags.SolidColor;
            cam.allowMSAA = false;
            cam.allowHDR = false;
            camGo.AddComponent<AudioListener>();
            var display = new GameObject("Display Camera").AddComponent<Camera>();
            display.cullingMask = 0;
            display.clearFlags = CameraClearFlags.SolidColor;
            display.backgroundColor = Color.black;
            display.depth = -10;
            foreach (var l in FindObjectsByType<AudioListener>(FindObjectsSortMode.None))
                if (l.gameObject != camGo) l.enabled = false;
            SetupRetro();

            var audioGo = new GameObject("Synth");
            audioGo.AddComponent<AudioSource>();
            synth = audioGo.AddComponent<AudioEngine>();

            cockpit = new Cockpit(mats);
            blob = new CreatureModel(mats, "Creature");
            ghost = new CreatureModel(mats, "Glimpse") { still = true };
            ghost.Visible = false;
            blob.Visible = false;
            cam.transform.SetParent(cockpit.eye, false);
            fireflies = new Specks("Fireflies", 140, 0.07f, mats.Make("firefly", tint: Color.black, emission: MeshKit.Hex(0xd9ff8a)));
            for (int i = 0; i < 140; i++) fireflies.positions[i] = new Vector3((Rand() - 0.5f) * 60, 0, (Rand() - 0.5f) * 60);

            terrain = new Terrain(SeedFromString(seedStr));
            forest = new Forest(terrain, mats);
            Spawn();
            forest.Update(x, z, 9);

            input = new GameInput { sensitivity = settings.sensitivity };
            input.pedal = OnPedal;
            input.pause = () =>
            {
                if (state == GameState.Playing) PauseGame();
                else if (state == GameState.Paused) Resume();
            };
            input.confirm = () =>
            {
                if (state == GameState.Title || state == GameState.Dead) StartRun(seedStr);
                else if (state == GameState.Paused) Resume();
            };
            input.toggleDebug = () => debugOn = !debugOn;
            bestCache = Settings.LoadBest();
            if (bot) StartRun(seedStr);
        }

        void OnApplicationFocus(bool focus)
        {
            if (!focus && state == GameState.Playing && !bot) PauseGame();
        }

        void OnApplicationPause(bool paused)
        {
            if (paused && state == GameState.Playing) PauseGame();
        }

        void ToTitle()
        {
            synth.StopRun();
            synth.Cut();
            input.ReleaseLock();
            ReattachCamera();
            state = GameState.Title;
            blackScreen = false;
            bestCache = Settings.LoadBest();
        }

        // ---------------- run lifecycle ----------------
        void Spawn()
        {
            z = 8;
            x = terrain.TrailCentre(0, z);
            yaw = lookYaw = Mathf.Atan2(terrain.TrailCentre(0, z + 6) - x, 6);
            startH = terrain.Height(x, z);
            off = vOff = airT = landDip = 0;
            air = false;
            crumbs.Clear();
            arc = 0;
            // a short history uphill so the creature has somewhere to be at the start
            for (int k = 70; k > 0; k--) crumbs.Add(new Crumb { x = terrain.TrailCentre(0, z - k), z = z - k, arc = -k });
            crumbs.Add(new Crumb { x = x, z = z, arc = 0 });
        }

        void StartRun(string seed)
        {
            if (!bot && !Application.isMobilePlatform) input.RequestLock();
            input.RecentreTilt();
            synth.FadeIn();
            seedStr = seed;
            terrain = new Terrain(SeedFromString(seed));
            forest.Reset(terrain);
            Spawn();
            forest.Update(x, z, 25);
            v = 3;
            pendingBoost = 0;
            pitch = 0.08f;
            turnRate = 0;
            crashT = 0;
            crashes = 0;
            creatureDist = CREATURE_START;
            catchTimer = 0;
            runTime = 0;
            flow = 0;
            adrenalineT = 0;
            strokes = 0;
            shake = 0;
            nextGlimpse = 14;
            nextSnap = 2;
            nextLunge = 25;
            lungeState = Lunge.None;
            blob.reach = 0;
            blob.jawOverride = null;
            ghost.Visible = false;
            ReattachCamera();
            cadence.Reset();
            synth.creatureSilenced = false;
            synth.adrenaline = false;
            synth.targetBpm = 60;
            synth.StartRun(60);
            synth.paused = false;
            state = GameState.Playing;
            blackScreen = false;
            FlashJudge("PEDAL", JudgeStyle.Smooth, 1.2f);
        }

        void PauseGame()
        {
            if (state != GameState.Playing) return;
            state = GameState.Paused;
            synth.paused = true;
            input.ReleaseLock();
        }

        void Resume()
        {
            if (state != GameState.Paused) return;
            if (!Application.isMobilePlatform) input.RequestLock();
            input.RecentreTilt();
            synth.paused = false;
            state = GameState.Playing;
        }

        // ---------------- pedalling ----------------
        void OnPedal(Side side, double t)
        {
            if (state != GameState.Playing || crashT > 0) return;
            var st = cadence.DoStroke(side, t);
            strokes++;
            if (!st.alternated)
            {
                synth.ChainClunk();
                flow = Clamp(flow - 0.08f, 0, 1);
                return;
            }
            // downhill: easier to spin up; uphill: each stroke does less; very fast: pedals spin out
            float slopeK = Clamp(1 + grade * 1.6f, 0.45f, 1.6f);
            float spinOut = Clamp(1 - v / (MAX_SPEED + 4), 0.15f, 1);
            float adren = adrenalineT > 0 ? 1.3f : 1;
            pendingBoost += PUSH * st.power * slopeK * spinOut * adren * (1 + flow * 0.25f);
            flow = Clamp(flow + (st.smooth ? 0.045f : 0.012f), 0, 1);
            synth.PedalClick(st.smooth);
            Vibrate();
            if (flow >= 1 && adrenalineT <= 0)
            {
                adrenalineT = 6;
                flow = 0;
                synth.adrenaline = true;
                FlashJudge("ADRENALINE", JudgeStyle.Adrenaline, 1.2f);
            }
        }

        void Vibrate()
        {
#if UNITY_ANDROID || UNITY_IOS
            if (settings.haptics) Handheld.Vibrate();
#endif
        }

        // ---------------- main loop ----------------
        void Update()
        {
            float dt = Mathf.Min(0.05f, Time.unscaledDeltaTime);
            time += dt;
            fps = Mathf.Lerp(fps, 1 / Mathf.Max(dt, 1e-3f), 0.05f);
            input.Poll(state != GameState.Playing);

            if (state == GameState.Playing) UpdatePlaying(dt);
            else if (state == GameState.Dying) UpdateDying(dt);
            else if (state == GameState.Title) UpdateAttract(dt);

            if (pendingGasp > 0)
            {
                pendingGasp -= dt;
                if (pendingGasp <= 0 && state == GameState.Playing) synth.Gasp();
            }
            UpdateFireflies();
            UpdateHud(dt);
            bool active = state == GameState.Playing || state == GameState.Dying;
            retroTension = active ? synth.tension : 0;
            cockpit.ApplyLights();
            LightRig.Glow(blob.Visible ? blob.GlowWorld : new Vector3(0, -1000, 0), 0xff5a3a, 6, 14);
            ApplyFog();
        }

        void UpdatePlaying(float dt)
        {
            runTime += dt;
            if (bot) RunBot();

            // ---- steering ----
            float maxTurn = 2.4f / (1 + v / 14); // bikes turn slower at speed
            var look = input.TakeMouseLook();
            float inv = settings.invertSteer ? -1 : 1;
            float turn;
            bool mouseSteer = input.MouseLook && !bot;
            if (mouseSteer)
            {
                // PC: you look where you want to go; the bike turns toward it
                lookYaw += look.x * inv;
                float keys = input.SteerAxis(); // Q/E, stick and tilt still work with the mouse captured
                if (keys != 0) lookYaw += keys * maxTurn * dt * inv;
                pitch = Clamp(pitch - look.y, -0.9f, 0.5f);
                float diff = Mathf.Atan2(Mathf.Sin(lookYaw - yaw), Mathf.Cos(lookYaw - yaw));
                turn = Clamp(diff * 4, -maxTurn, maxTurn);
            }
            else
            {
                float axis = botAxis ?? input.SteerAxis();
                turn = axis * maxTurn * (botAxis == null ? inv : 1);
                pitch = Mathf.Lerp(pitch, 0.08f, dt * 2);
            }
            if (crashT > 0) turn = 0;
            if (air) turn *= 0.3f;
            turnRate = Mathf.Lerp(turnRate, turn, Mathf.Min(1, dt * 10));
            yaw += turnRate * dt;
            if (!mouseSteer) lookYaw = yaw;

            // ---- physics ----
            float fx = Mathf.Sin(yaw), fz = Mathf.Cos(yaw);
            grade = Clamp(terrain.GradeAlong(x, z, fx, fz), -1, 1.2f);
            onTrail = terrain.OnTrail(x, z);
            bool mud = false, bush = false, hit = false;
            foreach (var o in forest.Nearby(x, z))
            {
                float d = Mathf.Sqrt((o.x - x) * (o.x - x) + (o.z - z) * (o.z - z));
                if (o.kind == ObstacleKind.Mud) { if (d < o.r) mud = true; continue; }
                if (o.kind == ObstacleKind.Bush) { if (d < o.r) bush = true; continue; }
                if (d < o.r + 0.32f)
                {
                    hit = true;
                    float k = (o.r + 0.33f - d) / (d > 0 ? d : 1); // push out of the trunk
                    x -= (o.x - x) * k;
                    z -= (o.z - z) * k;
                }
            }
            if (mud && !inMud)
            {
                synth.Squelch();
                FlashJudge("MUD", JudgeStyle.Mud, 0.5f);
            }
            inMud = mud;
            inBush = bush;
            if (hit && crashT <= 0)
            {
                if (v > 5) Crash();
                else v *= 0.4f;
            }

            float release = pendingBoost * Mathf.Min(1, dt * 7);
            pendingBoost -= release;
            float roll = onTrail ? ROLL_TRAIL : ROLL_OFFROAD;
            if (mud) roll += ROLL_MUD;
            if (bush) roll += ROLL_BUSH;
            float bonus = onTrail && grade > 0 ? TRAIL_BONUS : 0;
            float accel = air
                ? -DRAG * v * v
                : G_K * grade + bonus - (v > 0.05f ? roll : 0) - (DRAG + (mud ? 0.03f : 0) + (bush ? 0.015f : 0)) * v * v;
            if (crashT > 0)
            {
                crashT -= dt;
                v = 0;
                if (crashT <= 0) FlashJudge("GO", JudgeStyle.Smooth, 0.4f);
            }
            else if (input.BackHeld && v < 1.5f)
            {
                // walk the bike backwards out of trouble
                v = 0;
                pendingBoost = 0;
                x -= fx * 1.8f * dt;
                z -= fz * 1.8f * dt;
                creatureDist -= 1.8f * dt;
            }
            else
            {
                float a = accel;
                bool brk = !air && (input.Brake || botBrake);
                if (brk) a -= 7 + v * 0.15f;
                if (!air) a -= Mathf.Abs(turnRate) * v * 0.12f; // hard carving scrubs speed
                braking = brk && v > 2;
                v = Clamp(v + a * dt + release, 0, MAX_SPEED);
            }
            float step = v * dt;
            x += fx * step;
            z += fz * step;
            arc += step;
            UpdateAir(dt);
            if (arc - crumbs[crumbs.Count - 1].arc > 0.75f)
            {
                crumbs.Add(new Crumb { x = x, z = z, arc = arc });
                if (crumbs.Count > 400) crumbs.RemoveAt(0);
            }
            forest.Update(x, z, 1);

            if (adrenalineT > 0)
            {
                adrenalineT -= dt;
                if (adrenalineT <= 0) synth.adrenaline = false;
            }
            float spm = cadence.Spm(Time.realtimeSinceStartupAsDouble);
            flow = Mathf.Max(0, flow - dt * (spm > 0 ? 0.01f : 0.08f));
            // the music follows your own cadence (tempo changes land on bar lines)
            synth.targetBpm = spm > 0 ? Clamp(Mathf.Round(spm / 4) * 4, 60, 140) : 60;

            // ---- creature: always behind you, on your own path ----
            float aggression = Mathf.Min(22, Mathf.Lerp(8, 14, Clamp(runTime / 30, 0, 1)) + runTime * 0.05f);
            float cs = aggression;
            if (creatureDist > 45) cs += (creatureDist - 45) * 0.25f; // never lets you get far
            if (adrenalineT > 0) cs -= 4;
            UpdateLunge(dt);
            if (lungeState == Lunge.Silent) cs = Mathf.Min(cs, v);
            if (lungeState == Lunge.Go) cs += 9;
            creatureSpeed = cs;
            creatureDist = Clamp(creatureDist + (v - cs) * dt, 1, 75);
            if (creatureDist < CATCH_DIST) catchTimer += dt;
            else catchTimer = Mathf.Max(0, catchTimer - dt * 0.5f);
            if (catchTimer > CATCH_TIME) { Die(); return; }

            float tension = Clamp(1 - (creatureDist - CATCH_DIST) / 50, 0, 1);
            synth.tension = tension;
            synth.flow = flow;
            synth.UpdateMix(creatureDist, Mathf.Sin(runTime * 0.8f) * 4);
            synth.SetWind(v);
            UpdateCreatureEvents(dt, tension);

            shake = Mathf.Max(0, shake - dt * 1.5f);
            UpdateLighting();
            PlaceRider(dt);
            PlaceBlob(dt);
            PlaceCamera(dt, input.LookBack);
        }

        /// <summary>Ramps and ledges: leave the ground when it falls away faster than gravity can pull you down.</summary>
        void UpdateAir(float dt)
        {
            const float GRAV = 9.8f * 2;
            float fo = terrain.FeatureOff(x, z);
            landDip = Mathf.Max(0, landDip - dt * 3);
            if (crashT > 0)
            {
                air = false;
                off = fo;
                vOff = 0;
                return;
            }
            if (air)
            {
                airT += dt;
                vOff -= GRAV * dt;
                off += vOff * dt;
                if (off <= fo)
                {
                    float impact = -vOff;
                    air = false;
                    off = fo;
                    vOff = 0;
                    if (impact > 13.5f)
                    {
                        FlashJudge("CASED IT", JudgeStyle.Mud, 0.8f);
                        Crash();
                        return;
                    }
                    landDip = Clamp(impact / 9, 0.2f, 1);
                    synth.Land(Clamp(impact / 10, 0.2f, 1));
                    if (impact > 9) v *= 0.8f;
                    if (airT > 0.45f) FlashJudge($"AIR {airT:0.0}s", JudgeStyle.Smooth, 0.7f);
                    Vibrate();
                }
                return;
            }
            float ballistic = off + vOff * dt - 0.5f * GRAV * dt * dt;
            if (v > 5 && fo < ballistic - 0.06f)
            {
                air = true;
                airT = 0;
                vOff = Mathf.Min(vOff, 7.5f);
                off = ballistic;
                return;
            }
            vOff = dt > 0 ? (fo - off) / dt : 0;
            off = fo;
        }

        float crashSide = 1, crashLook, crashPitch;

        void Crash()
        {
            crashT = CRASH_TIME;
            crashSide = Rand() < 0.5f ? -1 : 1;
            pendingGasp = 0.7f;
            crashes++;
            v = 0;
            pendingBoost = 0;
            shake = 1;
            flow = 0;
            synth.Thud();
            FlashJudge("CRASH", JudgeStyle.Crash, 1.2f);
            Pulse(new Color(0.47f, 0, 0, 0.5f));
            Vibrate();
        }

        void UpdateLunge(float dt)
        {
            if (lungeState == Lunge.None)
            {
                nextLunge -= dt;
                if (nextLunge <= 0 && creatureDist < 35)
                {
                    lungeState = Lunge.Silent; // silence is the warning
                    lungeT = 2.2f;
                    synth.creatureSilenced = true;
                }
                else if (nextLunge <= 0) nextLunge = 5;
            }
            else
            {
                lungeT -= dt;
                if (lungeState == Lunge.Silent && lungeT <= 0)
                {
                    lungeState = Lunge.Go;
                    lungeT = 0.9f;
                    synth.creatureSilenced = false;
                    synth.Scream(1);
                    synth.Roar(0.6f);
                    shake = 0.8f;
                }
                else if (lungeState == Lunge.Go && lungeT <= 0)
                {
                    lungeState = Lunge.None;
                    nextLunge = 18 + Rand() * 14;
                }
            }
        }

        void UpdateCreatureEvents(float dt, float tension)
        {
            float d = creatureDist;
            nextSnap -= dt;
            if (nextSnap <= 0)
            {
                if (d > 25) synth.WoodSnap((Rand() - 0.5f) * 50, d * (0.7f + Rand() * 0.4f));
                nextSnap = d > 55 ? 2 + Rand() * 4 : 3 + Rand() * 6;
            }
            nextGlimpse -= dt;
            if (glimpseT > 0)
            {
                glimpseT -= dt;
                if (glimpseT <= 0) ghost.Visible = false;
            }
            else if (nextGlimpse <= 0 && d > 20 && d < 65)
            {
                nextGlimpse = 14 + Rand() * 12;
                float ahead = 40 + Rand() * 20;
                float side = (Rand() < 0.5f ? -1 : 1) * (14 + Rand() * 10);
                float fx = Mathf.Sin(yaw), fz = Mathf.Cos(yaw);
                float gx = x + fx * ahead + fz * side;
                float gz = z + fz * ahead - fx * side;
                ghost.root.position = new Vector3(gx, terrain.Height(gx, gz), gz);
                ghost.root.rotation = Quaternion.AngleAxis(Mathf.Atan2(x - gx, z - gz) * Mathf.Rad2Deg, Vector3.up);
                ghost.Visible = true;
                glimpseT = 1.4f;
                synth.Whisper(-side, -ahead);
            }
            if (ghost.Visible) ghost.Animate(3, dt);
            // its voice: groans at range, shrieks and screams as it closes in, wet slaps of hands on the ground
            nextVoice -= dt;
            if (nextVoice <= 0 && d < 70)
            {
                if (d < 22 && Rand() < 0.55f) synth.Scream(0.6f + tension * 0.4f);
                else if (Rand() < 0.6f) synth.Groan();
                else synth.Scream(0.35f);
                nextVoice = Mathf.Lerp(6, 2.2f, tension) + Rand() * 2.5f;
            }
            nextSlap -= dt;
            if (nextSlap <= 0 && d < 45 && lungeState != Lunge.Silent)
            {
                synth.Slap((Rand() - 0.5f) * 3, d, 0.3f + tension * 0.6f);
                nextSlap = Mathf.Max(0.18f, 0.9f - creatureSpeed * 0.035f) * (0.7f + Rand() * 0.6f);
            }
            if (tension > 0.45f)
            {
                nextHeart -= dt;
                if (nextHeart <= 0)
                {
                    synth.Heartbeat(0.25f + tension * 0.6f);
                    nextHeart = Mathf.Lerp(1.0f, 0.45f, tension);
                }
            }
        }

        void UpdateAttract(float dt)
        {
            // title screen: cruise slowly down the first trail
            z += dt * 3;
            x = Mathf.Lerp(x, terrain.TrailCentre(0, z), Mathf.Min(1, dt * 2));
            yaw = lookYaw = Mathf.Atan2(terrain.TrailCentre(0, z + 8) - x, 8);
            grade = terrain.GradeAlong(x, z, Mathf.Sin(yaw), Mathf.Cos(yaw));
            v = 3;
            strokes = Mathf.FloorToInt(time * 1.5f);
            forest.Update(x, z, 1);
            UpdateLighting();
            PlaceRider(dt);
            blob.Visible = false;
            PlaceCamera(dt, false);
        }

        /// <summary>Test autopilot: pedals in its own steady rhythm and follows the nearest trail.</summary>
        void RunBot()
        {
            float t = Time.realtimeSinceStartup;
            if (t >= botNext)
            {
                OnPedal(botSide, t);
                botSide = botSide == Side.L ? Side.R : Side.L;
                botNext = t + 0.42f;
            }
            var tr = terrain.Trail(x, z);
            float ahead = 6 + v * 0.35f;
            float tx = terrain.TrailCentre(tr.index, z + ahead);
            float want = Mathf.Atan2(tx - x, ahead);
            botAxis = Clamp((want - yaw) * 2.5f, -1, 1);
            // brake for a corner coming up
            float far = terrain.TrailCentre(tr.index, z + ahead * 2);
            float bend = Mathf.Abs(Mathf.Atan2(far - tx, ahead) - want);
            botBrake = v > 9 && bend > 0.35f;
        }

        // ---------------- placement ----------------
        void UpdateLighting()
        {
            float k = Clamp(z / 2500, 0, 1);
            fogColor = Color.Lerp(MeshKit.Hex(0x1a2130), MeshKit.Hex(0x05070a), k);
            fogDensity = Mathf.Lerp(0.026f, 0.034f, k) + synth.tension * 0.01f;
            hemiIntensity = Mathf.Lerp(1.0f, 0.3f, k);
            moonIntensity = Mathf.Lerp(0.5f, 0.08f, k);
        }

        void ApplyFog()
        {
            LightRig.SetFog(fogColor, fogDensity);
            LightRig.Hemisphere(0x5a6a88, 0x0b0d08, hemiIntensity);
            LightRig.Moon(new Vector3(-30, 60, 20), 0x8090b8, moonIntensity);
            cam.backgroundColor = QualitySettings.activeColorSpace == ColorSpace.Linear ? fogColor.gamma : fogColor;
        }

        void UpdateFireflies()
        {
            var a = fireflies.positions;
            float t = time;
            for (int i = 0; i < a.Length; i++)
            {
                float px = a[i].x, pz = a[i].z;
                if (px - x > 30) px -= 60; else if (px - x < -30) px += 60;
                if (pz - z > 30) pz -= 60; else if (pz - z < -30) pz += 60;
                px += Mathf.Sin(t * 0.7f + i) * 0.01f;
                pz += Mathf.Cos(t * 0.6f + i * 1.3f) * 0.01f;
                float py = terrain.Height(px, pz) + 0.8f + (i * 3 * 0.37f) % 3 + Mathf.Sin(t + i) * 0.3f;
                a[i] = new Vector3(px, py, pz);
            }
            fireflies.Apply();
        }

        void PlaceRider(float dt)
        {
            var c = cockpit;
            c.root.position = new Vector3(x, terrain.BaseHeight(x, z) + off - landDip * 0.22f, z);
            c.root.rotation = Quaternion.AngleAxis(yaw * Mathf.Rad2Deg, Vector3.up);
            float p = air ? Clamp(-vOff * 0.035f, -0.25f, 0.35f) + Mathf.Atan(grade) * 0.3f : Mathf.Atan(grade) * 0.8f;
            float lean = Clamp(-turnRate * v * 0.035f, -0.4f, 0.4f);
            tiltX = Mathf.Lerp(tiltX, p + (braking ? 0.06f : 0), Mathf.Min(1, dt * 5));
            if (crashT > 0) CrashPose(c);
            else
            {
                c.eyeOverride = false;
                crashLook = crashPitch = 0;
                tiltZ = Mathf.Lerp(tiltZ, lean, Mathf.Min(1, dt * 6));
            }
            c.tilt.localRotation = MeshKit.EulerXYZ(tiltX, 0, tiltZ);
            float target = strokes % 2 == 1 ? 1 : -1; // body rocks with each stroke
            c.push = Mathf.Lerp(c.push, v > 0.5f ? target : 0, Mathf.Min(1, dt * 6));
            c.steer = Clamp(turnRate / 2, -1, 1);
            c.Animate(v, dt);
        }

        float tiltX, tiltZ;

        /// <summary>Crash animation, driven by how far through the crash we are.</summary>
        void CrashPose(Cockpit c)
        {
            float u = 1 - crashT / CRASH_TIME;
            float side = crashSide;
            float Ease(float a, float b) => Clamp((u - a) / (b - a), 0, 1);
            float Sm(float q) => q * q * (3 - 2 * q);
            // the bike: goes down, lies there, gets hauled back up
            float down = Sm(Ease(0, 0.1f)) * (1 - Sm(Ease(0.62f, 0.84f)));
            tiltZ = side * 1.45f * down;
            // the rider's head, in bike-root space
            var riding = new Vector3(0, 1.42f, -0.02f);
            var ground = new Vector3(-side * 1.15f, 0.32f, 0.35f);
            var standing = new Vector3(-side * 0.75f, 1.68f, -0.35f);
            Vector3 p;
            float roll = 0;
            if (u < 0.12f)
            {
                float k = Sm(Ease(0, 0.12f));
                p = Vector3.Lerp(riding, ground, k);
                roll = side * 1.3f * k;
            }
            else if (u < 0.44f)
            {
                p = ground + new Vector3(0, Mathf.Sin(u * 40) * 0.01f, 0);
                roll = side * 1.3f;
            }
            else if (u < 0.6f)
            {
                float k = Sm(Ease(0.44f, 0.58f));
                p = Vector3.Lerp(ground, standing, k);
                roll = side * 1.3f * (1 - k);
            }
            else if (u < 0.86f) p = standing;
            else p = Vector3.Lerp(standing, riding, Sm(Ease(0.86f, 1)));
            // nervous glance back over the shoulder while getting up, then down at the bike
            crashLook = Mathf.Sin(Ease(0.5f, 0.66f) * Mathf.PI) * Mathf.PI * 0.85f * -side + (u > 0.5f && u < 0.66f ? (Rand() - 0.5f) * 0.08f : 0);
            crashPitch = u < 0.12f ? 0 : u < 0.44f ? 0.15f : Mathf.Sin(Ease(0.62f, 0.9f) * Mathf.PI) * -0.75f;
            // express the pose in the (rolled, pitched) bike frame
            var inv = Quaternion.Inverse(MeshKit.EulerXYZ(tiltX, 0, tiltZ));
            var rollQ = Quaternion.AngleAxis(roll * Mathf.Rad2Deg, Vector3.forward);
            c.eyeOverride = true;
            c.eyePos = inv * p;
            c.eyeRot = inv * rollQ;
            if (u > 0.5f && u < 0.6f) shake = Mathf.Max(shake, 0.25f);
        }

        Vector3 PosOnPath(float a)
        {
            var cr = crumbs;
            if (a <= cr[0].arc) return new Vector3(cr[0].x, 0, cr[0].z);
            int lo = 0, hi = cr.Count - 1;
            while (hi - lo > 1)
            {
                int mid = (lo + hi) >> 1;
                if (cr[mid].arc < a) lo = mid; else hi = mid;
            }
            var A = cr[lo];
            var B = cr[hi];
            float span = B.arc - A.arc;
            float t = Clamp((a - A.arc) / (span != 0 ? span : 1), 0, 1);
            return new Vector3(Mathf.Lerp(A.x, B.x, t), 0, Mathf.Lerp(A.z, B.z, t));
        }

        void PlaceBlob(float dt)
        {
            blob.Visible = true;
            var bp = PosOnPath(arc - creatureDist);
            var bp2 = PosOnPath(arc - creatureDist + 2);
            float sway = Mathf.Sin(runTime * 0.7f) * 1.5f;
            float dx = bp2.x - bp.x, dz = bp2.z - bp.z;
            float len = Mathf.Sqrt(dx * dx + dz * dz);
            if (len == 0) len = 1;
            float bx = bp.x + dz / len * sway;
            float bz = bp.z - dx / len * sway;
            blob.root.position = new Vector3(bx, terrain.Height(bx, bz), bz);
            blob.root.rotation = Quaternion.AngleAxis(Mathf.Atan2(dx, dz) * Mathf.Rad2Deg, Vector3.up);
            blob.Animate(creatureSpeed, dt);
        }

        void PlaceCamera(float dt, bool lookBack)
        {
            lookBackT = Mathf.Lerp(lookBackT, lookBack ? 1 : 0, Mathf.Min(1, dt * 9));
            float lookOffset = Mathf.Atan2(Mathf.Sin(lookYaw - yaw), Mathf.Cos(lookYaw - yaw));
            float cy = lookOffset + lookBackT * Mathf.PI * 0.92f + crashLook;
            float cp = Mathf.Lerp(pitch, 0.05f, lookBackT) + crashPitch;
            float sh = shake * 0.04f;
            cy += (Rand() - 0.5f) * sh;
            cp += (Rand() - 0.5f) * sh;
            // yaw then pitch (Three.js 'YXZ'); Unity's +X rotation looks down, so pitch is negated
            cam.transform.localRotation = Quaternion.AngleAxis(cy * Mathf.Rad2Deg, Vector3.up) * Quaternion.AngleAxis(-cp * Mathf.Rad2Deg, Vector3.right);
            cam.transform.localPosition = Vector3.zero;
            float aspect = (float)Screen.width / Mathf.Max(1, Screen.height);
            float portrait = aspect < 1 ? (1 - aspect) * 40 : 0; // keep arms in view on tall phones
            float fov = 92 + portrait + Clamp(v - 5, 0, 20) * 0.5f + (adrenalineT > 0 ? 5 : 0);
            cam.fieldOfView = Mathf.Lerp(cam.fieldOfView, fov, Mathf.Min(1, dt * 3));
        }
    }
}
