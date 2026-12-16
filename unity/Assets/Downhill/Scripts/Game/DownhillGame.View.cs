// The retro screen pass, HUD and menus (immediate-mode GUI: no UI assets or packages needed).
using UnityEngine;
using static Downhill.Rng;

namespace Downhill
{
    public sealed partial class DownhillGame
    {
        enum JudgeStyle { Smooth, Mud, Crash, Adrenaline }

        RenderTexture rt;
        Material retroMat;
        float retroTension, retroBlood, retroSplit;
        const int PixelHeight = 300;
        int rtW, rtH;
        bool rtRetro;

        string judgeText = "";
        JudgeStyle judgeStyle;
        float judgeAlpha;
        Color flashColor;
        float flashAlpha;
        bool blackScreen;
        int bestCache;
        bool showSettings;
        Texture2D white, vignetteTex;

        void SetupRetro()
        {
            var sh = Resources.Load<Shader>("Shaders/DownhillRetro");
            if (sh == null) sh = Shader.Find("Downhill/Retro");
            retroMat = new Material(sh);
            white = Texture2D.whiteTexture;
            // radial red vignette that rises with tension (the web version's CSS overlay)
            const int N = 64;
            vignetteTex = new Texture2D(N, N, TextureFormat.RGBA32, false) { wrapMode = TextureWrapMode.Clamp };
            for (int j = 0; j < N; j++)
                for (int i = 0; i < N; i++)
                {
                    float dx = (i + 0.5f) / N - 0.5f, dy = (j + 0.5f) / N - 0.5f;
                    float d = Mathf.Sqrt(dx * dx + dy * dy) / 0.7071f;
                    float a = Mathf.Clamp01((d - 0.45f) / 0.55f);
                    vignetteTex.SetPixel(i, j, new Color(0.35f, 0, 0, a * a * 0.85f));
                }
            vignetteTex.Apply();
            EnsureTarget();
        }

        void EnsureTarget()
        {
            int h = settings.retro ? Mathf.Min(PixelHeight, Screen.height) : Screen.height;
            int w = Mathf.Max(1, Mathf.RoundToInt((float)Screen.width / Mathf.Max(1, Screen.height) * h));
            if (rt != null && w == rtW && h == rtH && rtRetro == settings.retro) return;
            if (rt != null) { cam.targetTexture = null; rt.Release(); Destroy(rt); }
            var fmt = SystemInfo.SupportsRenderTextureFormat(RenderTextureFormat.ARGBHalf) ? RenderTextureFormat.ARGBHalf : RenderTextureFormat.ARGB32;
            rt = new RenderTexture(w, h, 24, fmt, RenderTextureReadWrite.Linear)
            {
                filterMode = FilterMode.Point,
                antiAliasing = 1,
                name = "DOWNHILL eye",
            };
            rt.Create();
            cam.targetTexture = rt;
            rtW = w;
            rtH = h;
            rtRetro = settings.retro;
        }

        void LateUpdate() => EnsureTarget();

        void FlashJudge(string text, JudgeStyle style, float dur = 0.5f)
        {
            judgeText = text;
            judgeStyle = style;
            judgeAlpha = 1;
            judgeTimer = dur;
        }

        void Pulse(Color c)
        {
            flashColor = c;
            flashAlpha = 1;
        }

        void UpdateHud(float dt)
        {
            if (judgeTimer > 0) judgeTimer -= dt;
            else judgeAlpha = Mathf.Max(0, judgeAlpha - dt / 0.3f);
            flashAlpha = Mathf.Max(0, flashAlpha - dt / 0.35f);
        }

        // ---------------- drawing ----------------
        GUIStyle label, big, title, button, small;
        float uiScale = 1;

        void Styles()
        {
            uiScale = Mathf.Max(0.6f, Screen.height / 720f);
            if (label == null)
            {
                label = new GUIStyle(GUI.skin.label) { richText = true, wordWrap = true };
                big = new GUIStyle(label) { alignment = TextAnchor.MiddleCenter, fontStyle = FontStyle.Bold };
                title = new GUIStyle(big);
                small = new GUIStyle(label);
                button = new GUIStyle(GUI.skin.button) { fontStyle = FontStyle.Bold };
            }
            label.fontSize = Mathf.RoundToInt(18 * uiScale);
            small.fontSize = Mathf.RoundToInt(14 * uiScale);
            big.fontSize = Mathf.RoundToInt(34 * uiScale);
            title.fontSize = Mathf.RoundToInt(72 * uiScale);
            button.fontSize = Mathf.RoundToInt(20 * uiScale);
            label.normal.textColor = new Color(0.85f, 0.83f, 0.78f);
            small.normal.textColor = new Color(0.65f, 0.63f, 0.6f);
            title.normal.textColor = new Color(0.86f, 0.12f, 0.08f);
        }

        void OnGUI()
        {
            Styles();
            float W = Screen.width, H = Screen.height;
            if (Event.current.type == EventType.Repaint && rt != null)
            {
                retroMat.SetVector("_Res", new Vector4(rtW, rtH, 0, 0));
                retroMat.SetFloat("_Levels", 14);
                retroMat.SetFloat("_Tension", retroTension);
                retroMat.SetFloat("_TimeS", time);
                retroMat.SetFloat("_Fisheye", 0.45f);
                retroMat.SetFloat("_RetroOn", settings.retro ? 1 : 0);
                retroMat.SetFloat("_Blood", retroBlood);
                retroMat.SetFloat("_Split", retroSplit);
                retroMat.SetFloat("_Aspect", W / Mathf.Max(1, H));
                // only pre-linearise if the target really re-encodes to sRGB on write: in Linear projects
                // the IMGUI pass can still draw to a non-sRGB back buffer, which made the frame far too dark
                retroMat.SetFloat("_OutLinear", QualitySettings.activeColorSpace == ColorSpace.Linear && GL.sRGBWrite ? 1 : 0);
                Graphics.DrawTexture(new Rect(0, 0, W, H), rt, retroMat);
                bool active = state == GameState.Playing || state == GameState.Dying;
                if (active && retroTension > 0.01f)
                {
                    GUI.color = new Color(1, 1, 1, Mathf.Min(1, retroTension * 1.1f));
                    GUI.DrawTexture(new Rect(0, 0, W, H), vignetteTex);
                }
                if (flashAlpha > 0)
                {
                    GUI.color = new Color(flashColor.r, flashColor.g, flashColor.b, flashColor.a * flashAlpha);
                    GUI.DrawTexture(new Rect(0, 0, W, H), white);
                }
                if (blackScreen)
                {
                    GUI.color = new Color(0, 0, 0, Mathf.Clamp01((time - deadAt) / 0.4f) * 0.92f);
                    GUI.DrawTexture(new Rect(0, 0, W, H), white);
                }
                GUI.color = Color.white;
            }

            input.hudButtons = false;
            switch (state)
            {
                case GameState.Title: DrawTitle(W, H); break;
                case GameState.Paused: DrawPause(W, H); break;
                case GameState.Dead: if (time - deadAt > 1.2f) DrawDead(W, H); break;
                case GameState.Playing: DrawHud(W, H); break;
            }
            if (debugOn) DrawDebug();
        }

        bool Button(Rect r, string text) => GUI.Button(r, text, button);

        void DrawTitle(float W, float H)
        {
            float u = uiScale, cw = Mathf.Min(W - 40, 760 * u), cx = (W - cw) / 2;
            GUI.color = new Color(0, 0, 0, 0.55f);
            GUI.DrawTexture(new Rect(0, 0, W, H), white);
            GUI.color = Color.white;
            float y = H * 0.08f;
            GUI.Label(new Rect(0, y, W, 90 * u), "DOWNHILL", title);
            y += 90 * u;
            GUI.Label(new Rect(cx, y, cw, 30 * u), "<i>Something huge is dragging itself down the mountain after you. Pedal.</i>", new GUIStyle(label) { alignment = TextAnchor.MiddleCenter });
            y += 50 * u;
            float bw = 200 * u, bh = 54 * u;
            if (Button(new Rect(W / 2 - bw - 10 * u, y, bw, bh), "RIDE")) StartRun(RandomSeedString());
            if (Button(new Rect(W / 2 + 10 * u, y, bw, bh), "DAILY RUN")) StartRun(DailySeedString());
            y += bh + 24 * u;
            const string how =
                "<b>Pedal</b>: alternate left / right at any steady rhythm. Find your own beat: a smooth cadence pushes harder.\n" +
                "<b>Phone</b>: tap left / right half of the screen to pedal. Tilt the phone to steer (or drag a finger sideways).\n" +
                "<b>PC</b>: left / right mouse button (or A / D) to pedal, move the mouse to look and steer. Q / E also steer.\n" +
                "Follow the marker posts: trails are faster, mud and bushes slow you, trees knock you off. <b>Brake</b> for sharp turns: hold Space, both mouse buttons, or two fingers. " +
                "Ramps and ledges send you flying; land hard and you go down. Stuck? Hold X or BACK UP to roll backwards. Hold C or LOOK BACK to see it. Esc pauses.";
            float hh = label.CalcHeight(new GUIContent(how), cw);
            GUI.Label(new Rect(cx, y, cw, hh), how, label);
            y += hh + 16 * u;
            if (Button(new Rect(cx, y, 200 * u, 36 * u), showSettings ? "Settings ▲" : "Settings ▼")) showSettings = !showSettings;
            y += 44 * u;
            if (showSettings)
            {
                bool changed = false;
                var tg = new GUIStyle(GUI.skin.toggle) { fontSize = label.fontSize };
                tg.normal.textColor = label.normal.textColor;
                bool b;
                b = GUI.Toggle(new Rect(cx, y, cw, 28 * u), settings.retro, " Retro pixel look", tg); changed |= b != settings.retro; settings.retro = b; y += 30 * u;
                b = GUI.Toggle(new Rect(cx, y, cw, 28 * u), settings.showDistance, " Show creature distance as a number", tg); changed |= b != settings.showDistance; settings.showDistance = b; y += 30 * u;
                b = GUI.Toggle(new Rect(cx, y, cw, 28 * u), settings.haptics, " Vibration (phones)", tg); changed |= b != settings.haptics; settings.haptics = b; y += 30 * u;
                b = GUI.Toggle(new Rect(cx, y, cw, 28 * u), settings.invertSteer, " Invert steering", tg); changed |= b != settings.invertSteer; settings.invertSteer = b; y += 34 * u;
                GUI.Label(new Rect(cx, y, 260 * u, 28 * u), $"Steering sensitivity {settings.sensitivity:0.0}", label);
                float s = GUI.HorizontalSlider(new Rect(cx + 270 * u, y + 10 * u, 220 * u, 20 * u), settings.sensitivity, 0.4f, 2);
                s = Mathf.Round(s * 10) / 10;
                if (s != settings.sensitivity) { settings.sensitivity = s; input.sensitivity = s; changed = true; }
                y += 36 * u;
                if (changed) settings.Save();
            }
            GUI.Label(new Rect(cx, H - 40 * u, cw, 30 * u), $"Best: {bestCache} m", small);
        }

        void DrawPause(float W, float H)
        {
            float u = uiScale;
            GUI.color = new Color(0, 0, 0, 0.6f);
            GUI.DrawTexture(new Rect(0, 0, W, H), white);
            GUI.color = Color.white;
            GUI.Label(new Rect(0, H * 0.3f, W, 60 * u), "PAUSED", big);
            float bw = 220 * u, bh = 54 * u, y = H * 0.3f + 90 * u;
            if (Button(new Rect(W / 2 - bw - 10 * u, y, bw, bh), "RESUME")) Resume();
            if (Button(new Rect(W / 2 + 10 * u, y, bw, bh), "QUIT TO MENU")) ToTitle();
        }

        void DrawDead(float W, float H)
        {
            float u = uiScale;
            var red = new GUIStyle(big);
            red.normal.textColor = new Color(0.86f, 0.12f, 0.08f);
            GUI.Label(new Rect(0, H * 0.22f, W, 60 * u), "THE HOLLOW TOOK YOU", red);
            GUI.Label(new Rect(W * 0.15f, H * 0.22f + 80 * u, W * 0.7f, 120 * u), deadText, new GUIStyle(label) { alignment = TextAnchor.UpperCenter });
            float bw = 190 * u, bh = 54 * u, y = H * 0.22f + 220 * u;
            if (Button(new Rect(W / 2 - bw * 1.5f - 15 * u, y, bw, bh), "RETRY SEED")) StartRun(seedStr);
            if (Button(new Rect(W / 2 - bw / 2, y, bw, bh), "NEW RUN")) StartRun(RandomSeedString());
            if (Button(new Rect(W / 2 + bw / 2 + 15 * u, y, bw, bh), "MENU")) ToTitle();
        }

        void DrawHud(float W, float H)
        {
            float u = uiScale;
            string stats = $"<b>{Mathf.FloorToInt(arc)} m</b>    {Mathf.RoundToInt(v * 3.6f)} km/h{(onTrail ? "" : " · off-trail")}";
            if (settings.showDistance) stats += $"    it: {Mathf.FloorToInt(creatureDist)} m";
            GUI.Label(new Rect(16 * u, 12 * u, W, 30 * u), stats, label);

            // judge flash
            if (judgeAlpha > 0)
            {
                var col = judgeStyle == JudgeStyle.Crash ? new Color(0.9f, 0.15f, 0.1f) : judgeStyle == JudgeStyle.Mud ? new Color(0.75f, 0.55f, 0.3f) : judgeStyle == JudgeStyle.Adrenaline ? new Color(1f, 0.85f, 0.2f) : new Color(0.8f, 0.95f, 0.75f);
                col.a = judgeAlpha;
                var st = new GUIStyle(big);
                st.normal.textColor = col;
                GUI.Label(new Rect(0, H * 0.3f, W, 60 * u), judgeText, st);
            }

            // cadence + flow bar
            float spm = Mathf.Round(cadence.Spm(Time.realtimeSinceStartupAsDouble));
            bool smooth = spm > 0 && cadence.IsSmooth();
            string cad = spm > 0 ? $"{spm} strokes/min{(smooth ? " · SMOOTH" : "")}" : "tap left / right to pedal";
            var cs = new GUIStyle(label) { alignment = TextAnchor.MiddleCenter };
            if (smooth) cs.normal.textColor = new Color(0.7f, 1f, 0.6f);
            GUI.Label(new Rect(0, H - 90 * u, W, 30 * u), cad, cs);
            float bw = Mathf.Min(360 * u, W * 0.6f);
            var bar = new Rect((W - bw) / 2, H - 52 * u, bw, 10 * u);
            GUI.color = new Color(1, 1, 1, 0.15f);
            GUI.DrawTexture(bar, white);
            float fill = adrenalineT > 0 ? adrenalineT / 6 : flow;
            GUI.color = adrenalineT > 0 ? new Color(1f, 0.8f, 0.2f, 0.9f) : new Color(0.6f, 0.9f, 0.5f, 0.85f);
            GUI.DrawTexture(new Rect(bar.x, bar.y, bar.width * fill, bar.height), white);
            GUI.color = Color.white;

            // touch buttons (drawn always; only meaningful on phones)
            bool touch = Application.isMobilePlatform;
            input.lookBtn = new Rect(W - 170 * u, H - 170 * u, 150 * u, 60 * u);
            input.backBtn = new Rect(20 * u, H - 170 * u, 190 * u, 60 * u);
            input.pauseBtn = new Rect(W - 70 * u, 12 * u, 56 * u, 44 * u);
            input.hudButtons = touch;
            if (touch)
            {
                GUI.Box(input.lookBtn, "LOOK BACK", button);
                GUI.Box(input.pauseBtn, "II", button);
                if (crashT <= 0 && v < 1.5f && runTime > 2) GUI.Box(input.backBtn, "HOLD TO BACK UP", button);
            }
            else
            {
                if (!input.Locked && !bot) GUI.Label(new Rect(0, H * 0.45f, W, 30 * u), "Click to steer with the mouse", cs);
                if (crashT <= 0 && v < 1.5f && runTime > 2) GUI.Label(new Rect(20 * u, H - 130 * u, 400 * u, 30 * u), "Hold X to back up", small);
            }
        }

        void DrawDebug()
        {
            float spm = cadence.Spm(Time.realtimeSinceStartupAsDouble);
            string s =
                $"fps {fps:0}  tiles {forest.TileCount}\n" +
                $"pos {x:0},{z:0}  yaw {yaw:0.00}  grade {grade:0.00}  {(onTrail ? "trail" : "offroad")}{(inMud ? " MUD" : "")}{(inBush ? " BUSH" : "")}\n" +
                $"v {v:0.0} m/s  spm {spm:0}  bpm {synth.currentBpm}  flow {flow:0.00}\n" +
                $"creature d {creatureDist:0.0}  v {creatureSpeed:0.0}  catch {catchTimer:0.00}  {lungeState}\n" +
                $"steer: {(input.Locked ? "mouse-look" : input.TiltActive ? "tilt/drag" : "drag/keys")}  seed {seedStr}{(bot ? "  BOT" : "")}";
            GUI.color = new Color(0, 0, 0, 0.6f);
            GUI.DrawTexture(new Rect(8, 60, 560 * uiScale, 120 * uiScale), white);
            GUI.color = Color.white;
            GUI.Label(new Rect(14, 64, 560 * uiScale, 120 * uiScale), s, small);
        }
    }
}
