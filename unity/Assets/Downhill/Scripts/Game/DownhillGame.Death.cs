// Death: look over the shoulder, it grabs you, then one of several kills.
using UnityEngine;
using static Downhill.Rng;

namespace Downhill
{
    public sealed partial class DownhillGame
    {
        enum Kill { Slam, Devour, Tear, Drag }
        Kill killKind = Kill.Slam;
        int killHits;
        bool camDetached;
        Vector3 killDir;  // horizontal, from the victim toward the creature
        Vector3 killCam;

        void Die()
        {
            state = GameState.Dying;
            dyingT = 0;
            synth.Scream(1, true);
            var kinds = new System.Collections.Generic.List<Kill> { Kill.Slam, Kill.Devour, Kill.Tear, Kill.Drag };
            kinds.Remove(killKind);
            killKind = kinds[Mathf.Min(kinds.Count - 1, (int)(Rand() * kinds.Count))];
            killHits = 0;
        }

        void ReattachCamera()
        {
            if (!camDetached) return;
            cam.transform.SetParent(cockpit.eye, false);
            cam.transform.localPosition = Vector3.zero;
            cam.transform.localRotation = Quaternion.identity;
            camDetached = false;
            retroBlood = 0;
            retroSplit = 0;
            blob.jawOverride = null;
            cockpit.root.gameObject.SetActive(true);
        }

        void HitFx(float strength)
        {
            synth.Thud();
            synth.Crunch();
            shake = strength;
            retroBlood = Mathf.Min(0.9f, retroBlood + 0.18f);
            Pulse(new Color(0.59f, 0, 0, 0.35f));
            Vibrate();
        }

        void UpdateDying(float dt)
        {
            dyingT += dt;
            float T = dyingT;
            var c = blob;
            if (T < 0.85f)
            {
                // still rolling, head turned back over the shoulder as it closes the last metres
                v = Mathf.Max(0, v - dt * 8);
                creatureDist = Mathf.Max(3.8f, creatureDist - dt * 14);
                c.reach = Clamp((T - 0.35f) * 2.5f, 0, 1);
                PlaceRider(dt);
                PlaceBlob(dt);
                PlaceCamera(dt, true);
                shake = 0.3f + T * 0.4f;
                return;
            }
            var camT = cam.transform;
            if (!camDetached)
            {
                // the grab: take the camera out of the rider's head
                camT.SetParent(null, true);
                camDetached = true;
                killCam = camT.position;
                var cp = c.root.position;
                killDir = new Vector3(cp.x - killCam.x, 0, cp.z - killCam.z).normalized;
                synth.Scream(1, true);
                synth.Roar(1);
                HitFx(1);
                c.reach = 1;
                cockpit.root.gameObject.SetActive(false);
            }
            float k = T - 0.85f; // seconds into the kill
            var C = c.root.position;
            float Ground(float gx, float gz) => terrain.Height(gx, gz);
            var toCam = -killDir;
            c.root.rotation = Quaternion.AngleAxis(Mathf.Atan2(toCam.x, toCam.z) * Mathf.Rad2Deg, Vector3.up);
            float roll = 0;
            Vector3 head;
            switch (killKind)
            {
                case Kill.Slam:
                {
                    // lifted overhead and smashed into the ground, again and again
                    const float period = 0.72f;
                    int n = Mathf.FloorToInt(k / period);
                    float u = (k % period) / period;
                    if (n > killHits - 1 && u > 0.62f && killHits <= n)
                    {
                        killHits = n + 1;
                        HitFx(1.2f);
                        if (Rand() < 0.6f) synth.Scream(0.8f, true);
                    }
                    float lift = u < 0.62f ? Mathf.Sin(u / 0.62f * Mathf.PI * 0.5f) : 1 - (u - 0.62f) / 0.38f;
                    float h = Mathf.Lerp(0.25f, 3.6f, Mathf.Max(0, lift));
                    camT.position = new Vector3(C.x + toCam.x * 3.4f, Ground(C.x, C.z) + h * 1.3f, C.z + toCam.z * 3.4f);
                    c.reach = 0.5f + lift * 0.5f;
                    c.jawOverride = 0.9f;
                    camT.LookAt(c.HeadWorld());
                    roll = u > 0.62f ? (n % 2 == 1 ? 1 : -1) * 0.9f : 0.2f;
                    break;
                }
                case Kill.Devour:
                {
                    // pulled up to the face, the jaw unhinges, then it chews
                    head = c.HeadWorld();
                    float pull = Clamp(k / 1.1f, 0, 1);
                    float dist = Mathf.Lerp(1.4f, 0.12f, pull * pull);
                    camT.position = head + toCam * dist + new Vector3(0, -0.05f, 0);
                    camT.LookAt(new Vector3(head.x, head.y - 0.08f, head.z));
                    if (k < 1.1f) c.jawOverride = 0.6f + pull * 0.6f;
                    else
                    {
                        float chew = Mathf.Abs(Mathf.Sin((k - 1.1f) * 7));
                        c.jawOverride = chew;
                        if (chew < 0.15f && killHits < Mathf.FloorToInt((k - 1.1f) * 7 / Mathf.PI) + 1)
                        {
                            killHits++;
                            HitFx(0.9f);
                        }
                        retroBlood = Mathf.Min(0.95f, 0.4f + (k - 1.1f) * 0.4f);
                    }
                    roll = Mathf.Sin(k * 3) * 0.2f;
                    break;
                }
                case Kill.Tear:
                {
                    // held in front of the eyeless face, shaken like a doll, then pulled apart
                    head = c.HeadWorld();
                    float sh = k < 1.5f ? Mathf.Sin(k * 26) : 0;
                    camT.position = head + toCam * 0.85f + new Vector3(sh * 0.35f, -0.15f + Mathf.Abs(sh) * 0.1f, 0);
                    camT.LookAt(head);
                    roll = sh * 0.7f;
                    c.jawOverride = 0.9f;
                    if (k < 1.5f && Mathf.FloorToInt(k * 26 / Mathf.PI) > killHits * 2)
                    {
                        killHits++;
                        if (killHits % 2 == 1) HitFx(0.6f);
                    }
                    if (k >= 1.5f)
                    {
                        if (retroSplit == 0)
                        {
                            HitFx(1.5f);
                            synth.Scream(1, true);
                        }
                        retroSplit = Clamp((k - 1.5f) / 0.35f, 0.01f, 1);
                        retroBlood = 0.7f;
                    }
                    break;
                }
                case Kill.Drag:
                {
                    // grabbed by the leg and dragged back up the mountain, into the dark
                    float dragDist = k * 5.5f;
                    float cx = killCam.x + killDir.x * (dragDist + 3.6f);
                    float cz = killCam.z + killDir.z * (dragDist + 3.6f);
                    c.root.position = new Vector3(cx, Ground(cx, cz), cz);
                    c.root.rotation = Quaternion.AngleAxis(Mathf.Atan2(killDir.x, killDir.z) * Mathf.Rad2Deg, Vector3.up); // walking away, you in tow
                    float px = cx - killDir.x * 3.6f, pz = cz - killDir.z * 3.6f;
                    camT.position = new Vector3(px + Mathf.Sin(k * 9) * 0.15f, Ground(px, pz) + 0.3f + Mathf.Abs(Mathf.Sin(k * 14)) * 0.15f, pz);
                    camT.LookAt(c.HeadWorld());
                    roll = Mathf.Sin(k * 5) * 0.5f;
                    if (Mathf.FloorToInt(k * 3) > killHits)
                    {
                        killHits++;
                        HitFx(0.5f);
                    }
                    fogDensity = 0.03f + k * 0.03f;
                    c.Animate(3, dt);
                    break;
                }
            }
            camT.Rotate(0, 0, roll * Mathf.Rad2Deg, Space.Self);
            if (shake > 0)
                camT.Rotate((Rand() - 0.5f) * shake * 0.06f * Mathf.Rad2Deg, (Rand() - 0.5f) * shake * 0.06f * Mathf.Rad2Deg, 0, Space.Self);
            shake = Mathf.Max(0, shake - dt * 2.5f);
            retroBlood = Mathf.Max(0, retroBlood - dt * 0.15f);
            if (killKind != Kill.Drag) c.Animate(0, dt * 0.6f);
            if (k > 2.8f) FinishDeath();
        }

        float deadAt;
        string deadText = "";

        void FinishDeath()
        {
            synth.Cut();
            input.ReleaseLock();
            state = GameState.Dead;
            deadAt = time;
            blackScreen = true;
            int best = Settings.LoadBest();
            bool isBest = arc > best;
            if (isBest) Settings.SaveBest(arc);
            float drop = Mathf.Max(0, startH - terrain.Height(x, z));
            deadText = $"{Mathf.FloorToInt(arc)} m ridden in {runTime:0.0} s  " + (isBest ? "NEW BEST" : $"(best {best} m)") +
                       $"\n{Mathf.RoundToInt(drop)} m of descent  ·  {strokes} pedal strokes  ·  {crashes} crashes\nSeed: {seedStr}";
            if (bot) Debug.Log($"DOWNHILL bot run over: {deadText.Replace('\n', ' ')}");
        }
    }
}
