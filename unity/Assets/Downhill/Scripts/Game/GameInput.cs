// One input layer for keyboard, mouse, touch, device tilt and gamepad.
// Works with either Unity input backend (Project Settings > Player > Active Input Handling).
using System;
using System.Collections.Generic;
using UnityEngine;
#if ENABLE_INPUT_SYSTEM
using UnityEngine.InputSystem;
using UnityEngine.InputSystem.EnhancedTouch;
using ETouch = UnityEngine.InputSystem.EnhancedTouch.Touch;
#endif

namespace Downhill
{
    public sealed class GameInput
    {
        public Action<Side, double> pedal = delegate { };
        public Action pause = delegate { };
        public Action confirm = delegate { };
        public Action toggleDebug = delegate { };

        public float sensitivity = 1;
        /// <summary>Mouse-look is in charge (cursor captured, or the mouse moved recently).</summary>
        public bool MouseLook => Locked || Time.unscaledTime - lastMouse < 3f;
        public bool Locked => Cursor.lockState == CursorLockMode.Locked;
        public bool BackHeld { get; private set; }
        public bool Brake { get; private set; }
        public bool LookBack { get; private set; }
        public bool TiltActive { get; private set; }

        /// <summary>On-screen buttons, in GUI coordinates (origin top-left). Set by the HUD.</summary>
        public Rect lookBtn, backBtn, pauseBtn;
        public bool hudButtons;

        float yawDelta, pitchDelta, lastMouse = -1e9f;
        float tiltAxis, dragAxis, padAxis, keyAxis;
        float? tiltNeutral;
        int dragId = -1;
        float dragX0;
        bool dragActive;

        public GameInput()
        {
#if ENABLE_INPUT_SYSTEM
            EnhancedTouchSupport.Enable();
            if (Accelerometer.current != null) InputSystem.EnableDevice(Accelerometer.current);
#else
            Input.multiTouchEnabled = true;
#endif
        }

        public void RequestLock()
        {
            if (Application.isMobilePlatform) return;
            Cursor.lockState = CursorLockMode.Locked;
            Cursor.visible = false;
        }

        public void ReleaseLock()
        {
            Cursor.lockState = CursorLockMode.None;
            Cursor.visible = true;
        }

        public void RecentreTilt() => tiltNeutral = null;

        /// <summary>Read and clear mouse-look deltas.</summary>
        public Vector2 TakeMouseLook()
        {
            var r = new Vector2(yawDelta, pitchDelta);
            yawDelta = pitchDelta = 0;
            return r;
        }

        /// <summary>Analogue steering, -1 (left) .. 1 (right).</summary>
        public float SteerAxis()
        {
            float strongest = 0;
            foreach (var a in new[] { dragAxis, padAxis, keyAxis })
                if (Mathf.Abs(a) > Mathf.Abs(strongest)) strongest = a;
            return strongest != 0 ? strongest : tiltAxis;
        }

        static Vector2 ToGui(Vector2 screen) => new Vector2(screen.x, Screen.height - screen.y);

        bool OnButton(Vector2 screen, out int which)
        {
            which = 0;
            if (!hudButtons) return false;
            var g = ToGui(screen);
            if (lookBtn.Contains(g)) which = 1;
            else if (backBtn.Contains(g)) which = 2;
            else if (pauseBtn.Contains(g)) which = 3;
            return which != 0;
        }

        void Tilt(float x)
        {
            // accelerometer x is left/right tilt in landscape; ~1 g at 90 degrees
            float deg = Mathf.Asin(Mathf.Clamp(x, -1, 1)) * Mathf.Rad2Deg;
            if (tiltNeutral == null) tiltNeutral = deg;
            deg -= tiltNeutral.Value;
            TiltActive = true;
            const float dead = 3;
            float v = Mathf.Abs(deg) < dead ? 0 : Mathf.Sign(deg) * (Mathf.Abs(deg) - dead);
            tiltAxis = Mathf.Clamp(v / 28 * sensitivity, -1, 1);
        }

        /// <summary>Poll every frame, before the game update.</summary>
        public void Poll(bool uiOpen)
        {
            double now = Time.realtimeSinceStartupAsDouble;
            bool look = false, back = false, brake = false;
            keyAxis = 0;
            padAxis = 0;
#if ENABLE_INPUT_SYSTEM
            var kb = Keyboard.current;
            if (kb != null)
            {
                if (kb.aKey.wasPressedThisFrame || kb.leftArrowKey.wasPressedThisFrame) pedal(Side.L, now);
                if (kb.dKey.wasPressedThisFrame || kb.rightArrowKey.wasPressedThisFrame) pedal(Side.R, now);
                if (kb.escapeKey.wasPressedThisFrame || kb.pKey.wasPressedThisFrame) pause();
                if (kb.enterKey.wasPressedThisFrame || kb.spaceKey.wasPressedThisFrame) confirm();
                if (kb.backquoteKey.wasPressedThisFrame || kb.f3Key.wasPressedThisFrame) toggleDebug();
                look |= kb.cKey.isPressed || kb.downArrowKey.isPressed || kb.sKey.isPressed;
                back |= kb.xKey.isPressed || kb.backspaceKey.isPressed;
                brake |= kb.spaceKey.isPressed || kb.leftShiftKey.isPressed || kb.rightShiftKey.isPressed;
                keyAxis = (kb.eKey.isPressed ? 1 : 0) - (kb.qKey.isPressed ? 1 : 0);
            }
            var mouse = Mouse.current;
            if (mouse != null && !uiOpen)
            {
                // PC: left button = left pedal, right button = right pedal; mouse movement steers.
                if (mouse.leftButton.wasPressedThisFrame) { if (!Locked) RequestLock(); pedal(Side.L, now); }
                if (mouse.rightButton.wasPressedThisFrame) { if (!Locked) RequestLock(); pedal(Side.R, now); }
                brake |= mouse.leftButton.isPressed && mouse.rightButton.isPressed;
                var d = mouse.delta.ReadValue();
                if (d != Vector2.zero && (Locked || Application.isFocused))
                {
                    // relative mouse-look: move right = look/steer right
                    yawDelta += d.x * 0.0028f * sensitivity;
                    pitchDelta -= d.y * 0.0022f * sensitivity;
                    lastMouse = Time.unscaledTime;
                }
            }
            if (!uiOpen)
            {
                int fingers = 0;
                foreach (var t in ETouch.activeTouches)
                {
                    var p = t.screenPosition;
                    bool btn = OnButton(p, out int which);
                    if (btn)
                    {
                        if (which == 1) look = true;
                        if (which == 2) back = true;
                        if (which == 3 && t.phase == UnityEngine.InputSystem.TouchPhase.Began) pause();
                        continue;
                    }
                    fingers++;
                    if (t.phase == UnityEngine.InputSystem.TouchPhase.Began)
                    {
                        pedal(p.x < Screen.width / 2f ? Side.L : Side.R, now);
                        if (dragId < 0) { dragId = t.touchId; dragX0 = p.x; dragActive = false; }
                    }
                    if (t.touchId == dragId)
                    {
                        if (t.phase == UnityEngine.InputSystem.TouchPhase.Ended || t.phase == UnityEngine.InputSystem.TouchPhase.Canceled)
                        {
                            dragId = -1;
                            dragAxis = 0;
                        }
                        else
                        {
                            float dx = p.x - dragX0;
                            if (Mathf.Abs(dx) > 14) dragActive = true;
                            if (dragActive) dragAxis = Mathf.Clamp(dx / (Screen.width * 0.22f), -1, 1);
                        }
                    }
                }
                if (fingers == 0) { dragId = -1; dragAxis = 0; }
                brake |= fingers >= 2;
            }
            foreach (var gp in Gamepad.all)
            {
                // LT/RT = pedals, left stick = steer, B/LB = look back, X = brake, Start = pause, A = confirm
                if (gp.leftTrigger.wasPressedThisFrame) pedal(Side.L, now);
                if (gp.rightTrigger.wasPressedThisFrame) pedal(Side.R, now);
                if (gp.startButton.wasPressedThisFrame) pause();
                if (gp.buttonSouth.wasPressedThisFrame) confirm();
                look |= gp.buttonEast.isPressed || gp.leftShoulder.isPressed;
                brake |= gp.buttonWest.isPressed;
                float x = gp.leftStick.ReadValue().x;
                if (Mathf.Abs(x) > 0.15f) padAxis = x;
            }
            var acc = Accelerometer.current;
            if (acc != null && acc.enabled && Application.isMobilePlatform) Tilt(acc.acceleration.ReadValue().x);
#else
            if (Input.GetKeyDown(KeyCode.A) || Input.GetKeyDown(KeyCode.LeftArrow)) pedal(Side.L, now);
            if (Input.GetKeyDown(KeyCode.D) || Input.GetKeyDown(KeyCode.RightArrow)) pedal(Side.R, now);
            if (Input.GetKeyDown(KeyCode.Escape) || Input.GetKeyDown(KeyCode.P)) pause();
            if (Input.GetKeyDown(KeyCode.Return) || Input.GetKeyDown(KeyCode.Space)) confirm();
            if (Input.GetKeyDown(KeyCode.BackQuote) || Input.GetKeyDown(KeyCode.F3)) toggleDebug();
            look |= Input.GetKey(KeyCode.C) || Input.GetKey(KeyCode.DownArrow) || Input.GetKey(KeyCode.S);
            back |= Input.GetKey(KeyCode.X) || Input.GetKey(KeyCode.Backspace);
            brake |= Input.GetKey(KeyCode.Space) || Input.GetKey(KeyCode.LeftShift) || Input.GetKey(KeyCode.RightShift);
            keyAxis = (Input.GetKey(KeyCode.E) ? 1 : 0) - (Input.GetKey(KeyCode.Q) ? 1 : 0);
            if (!uiOpen && Input.touchCount == 0)
            {
                if (Input.GetMouseButtonDown(0)) { if (!Locked) RequestLock(); pedal(Side.L, now); }
                if (Input.GetMouseButtonDown(1)) { if (!Locked) RequestLock(); pedal(Side.R, now); }
                brake |= Input.GetMouseButton(0) && Input.GetMouseButton(1);
                float mx = Input.GetAxisRaw("Mouse X"), my = Input.GetAxisRaw("Mouse Y");
                if (mx != 0 || my != 0)
                {
                    yawDelta += mx * 0.0028f * 20 * sensitivity;
                    pitchDelta -= my * 0.0022f * 20 * sensitivity;
                    lastMouse = Time.unscaledTime;
                }
            }
            if (!uiOpen)
            {
                int fingers = 0;
                for (int i = 0; i < Input.touchCount; i++)
                {
                    var t = Input.GetTouch(i);
                    if (OnButton(t.position, out int which))
                    {
                        if (which == 1) look = true;
                        if (which == 2) back = true;
                        if (which == 3 && t.phase == UnityEngine.TouchPhase.Began) pause();
                        continue;
                    }
                    fingers++;
                    if (t.phase == UnityEngine.TouchPhase.Began)
                    {
                        pedal(t.position.x < Screen.width / 2f ? Side.L : Side.R, now);
                        if (dragId < 0) { dragId = t.fingerId; dragX0 = t.position.x; dragActive = false; }
                    }
                    if (t.fingerId == dragId)
                    {
                        if (t.phase == UnityEngine.TouchPhase.Ended || t.phase == UnityEngine.TouchPhase.Canceled) { dragId = -1; dragAxis = 0; }
                        else
                        {
                            float dx = t.position.x - dragX0;
                            if (Mathf.Abs(dx) > 14) dragActive = true;
                            if (dragActive) dragAxis = Mathf.Clamp(dx / (Screen.width * 0.22f), -1, 1);
                        }
                    }
                }
                if (fingers == 0) { dragId = -1; dragAxis = 0; }
                brake |= fingers >= 2;
            }
            if (Application.isMobilePlatform && SystemInfo.supportsAccelerometer) Tilt(Input.acceleration.x);
#endif
            LookBack = look;
            BackHeld = back;
            Brake = brake;
        }
    }
}
