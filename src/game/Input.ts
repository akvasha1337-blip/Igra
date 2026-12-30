// One input layer for keyboard, mouse, touch, device tilt and gamepad.
import type { Side } from './Cadence';

export interface InputHandlers {
  pedal(side: Side, perfMs: number): void;
  pause(): void;
  confirm(): void;
  toggleDebug(): void;
  restart(): void;
}

export class Input {
  /** Accumulated mouse-look yaw (radians) since last read: PC steering. */
  private yawDelta = 0;
  private pitchDelta = 0;
  /** -1..1 analogue steering from tilt, touch drag, gamepad or keys. */
  private tiltAxis = 0;
  private dragAxis = 0;
  private padAxis = 0;
  private keyAxis = 0;
  private lastMouse = -1e9;
  private keys = new Set<string>();
  private keyLook = false;
  private touchLook = false;
  private padLook = false;
  private padPrev: boolean[] = [];
  private drag: { id: number; x0: number; active: boolean } | null = null;
  private tiltNeutral: number | null = null;
  tiltActive = false;
  sensitivity = 1;
  locked = false;
  onUnlock: () => void = () => {};

  /** PC mouse-look steering is in charge (captured, or the mouse moved recently). */
  get mouseLook() {
    return this.locked || performance.now() - this.lastMouse < 3000;
  }

  get backHeld() {
    return this.keys.has('KeyX') || this.keys.has('Backspace') || this.touchBack;
  }
  private touchBack = false;
  bindBackButton(el: HTMLElement) {
    const on = (e: Event) => { e.preventDefault(); e.stopPropagation(); this.touchBack = true; };
    const off = (e: Event) => { e.preventDefault(); this.touchBack = false; };
    el.addEventListener('pointerdown', on);
    el.addEventListener('pointerup', off);
    el.addEventListener('pointercancel', off);
    el.addEventListener('pointerleave', off);
  }

  /** Brake: hold Space/Shift, both mouse buttons, two fingers, or gamepad X. */
  get brake() {
    return this.keys.has('Space') || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.mouseButtons === 3 || this.touchIds.size >= 2 || this.padBrake;
  }
  private mouseButtons = 0;
  private touchIds = new Set<number>();
  private padBrake = false;

  get lookBack() {
    return this.keyLook || this.touchLook || this.padLook;
  }

  constructor(private surface: HTMLElement, private h: InputHandlers) {
    window.addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      if (e.repeat) return;
      // a focused button or link handles its own Enter / Space
      if ((e.code === 'Enter' || e.code === 'Space') && (e.target as HTMLElement).closest?.('button, a, input, summary')) return;
      switch (e.code) {
        case 'KeyA': case 'ArrowLeft': h.pedal('L', e.timeStamp); e.preventDefault(); break;
        case 'KeyD': case 'ArrowRight': h.pedal('R', e.timeStamp); e.preventDefault(); break;
        case 'KeyC': case 'ArrowDown': case 'KeyS': this.keyLook = true; e.preventDefault(); break;
        case 'Escape': case 'KeyP': h.pause(); break;
        case 'Enter': case 'Space': h.confirm(); e.preventDefault(); break;
        case 'KeyR': if (!e.ctrlKey && !e.metaKey) h.restart(); break;
        case 'Backquote': case 'F3': h.toggleDebug(); e.preventDefault(); break;
      }
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'KeyC' || e.code === 'ArrowDown' || e.code === 'KeyS') this.keyLook = false;
    });

    const track = (e: PointerEvent, down: boolean) => {
      if (e.pointerType === 'mouse') this.mouseButtons = e.buttons & 3;
      else if (down) this.touchIds.add(e.pointerId);
      else this.touchIds.delete(e.pointerId);
    };
    surface.addEventListener('pointerdown', (e) => { if (!(e.target as HTMLElement).closest('[data-ui]')) track(e, true); });
    window.addEventListener('pointerup', (e) => track(e, false));
    window.addEventListener('pointercancel', (e) => track(e, false));
    surface.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('[data-ui]')) return;
      e.preventDefault();
      if (e.pointerType === 'mouse') {
        // PC: left button = left pedal, right button = right pedal; mouse movement steers.
        if (!this.locked) this.requestLock();
        h.pedal(e.button === 2 ? 'R' : 'L', e.timeStamp);
        return;
      }
      const r = surface.getBoundingClientRect();
      h.pedal(e.clientX - r.left < r.width / 2 ? 'L' : 'R', e.timeStamp);
      if (!this.drag) this.drag = { id: e.pointerId, x0: e.clientX, active: false };
    });
    surface.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse') {
        // relative mouse-look, captured or not: move right = look/steer right
        if (e.movementX === 0 && e.movementY === 0) return; // synthetic layout moves
        this.yawDelta += e.movementX * 0.0028 * this.sensitivity;
        this.pitchDelta += e.movementY * 0.0022 * this.sensitivity;
        this.lastMouse = performance.now();
        return;
      }
      if (!this.drag || e.pointerId !== this.drag.id) return;
      const dx = e.clientX - this.drag.x0;
      if (Math.abs(dx) > 14) this.drag.active = true;
      if (this.drag.active) this.dragAxis = Math.max(-1, Math.min(1, dx / (surface.clientWidth * 0.22)));
    });
    const end = (e: PointerEvent) => {
      if (this.drag && e.pointerId === this.drag.id) {
        this.drag = null;
        this.dragAxis = 0;
      }
    };
    surface.addEventListener('pointerup', end);
    surface.addEventListener('pointercancel', end);
    surface.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === surface;
      if (this.locked && !this.wantLock) document.exitPointerLock(); // granted after we already gave up on it
      if (was && !this.locked) this.onUnlock();
    });

    window.addEventListener('deviceorientation', (e) => this.onTilt(e));
  }

  private wantLock = false;
  requestLock() {
    this.wantLock = true;
    try {
      const p = (this.surface as any).requestPointerLock?.();
      if (p && p.catch) p.catch(() => {});
    } catch {
      /* not allowed here: fall back to mouse-position steering */
    }
  }

  releaseLock() {
    this.wantLock = false;
    if (document.pointerLockElement) document.exitPointerLock();
  }

  /** Must be called from a click/tap: iOS asks permission for motion sensors. */
  async enableTilt() {
    const D = (window as any).DeviceOrientationEvent;
    try {
      if (D && typeof D.requestPermission === 'function') await D.requestPermission();
    } catch {
      /* refused or not available (e.g. inside a sandboxed frame): drag steering still works */
    }
    this.tiltNeutral = null;
  }

  private onTilt(e: DeviceOrientationEvent) {
    if (e.gamma == null || e.beta == null) return;
    const angle = (screen.orientation?.angle ?? (window as any).orientation ?? 0) as number;
    // left/right tilt in the current screen orientation
    let tilt = angle === 90 ? e.beta : angle === -90 || angle === 270 ? -e.beta : e.gamma;
    if (this.tiltNeutral === null) this.tiltNeutral = tilt;
    tilt -= this.tiltNeutral;
    this.tiltActive = true;
    const dead = 3;
    const v = Math.abs(tilt) < dead ? 0 : Math.sign(tilt) * (Math.abs(tilt) - dead);
    this.tiltAxis = Math.max(-1, Math.min(1, (v / 28) * this.sensitivity));
  }

  recentreTilt() {
    this.tiltNeutral = null;
  }

  bindLookBackButton(el: HTMLElement) {
    const on = (e: Event) => { e.preventDefault(); e.stopPropagation(); this.touchLook = true; };
    const off = (e: Event) => { e.preventDefault(); this.touchLook = false; };
    el.addEventListener('pointerdown', on);
    el.addEventListener('pointerup', off);
    el.addEventListener('pointercancel', off);
    el.addEventListener('pointerleave', off);
  }

  /** Read and clear mouse-look deltas. */
  takeMouseLook(): { yaw: number; pitch: number } {
    const r = { yaw: this.yawDelta, pitch: this.pitchDelta };
    this.yawDelta = this.pitchDelta = 0;
    return r;
  }

  /** Analogue steering, -1 (left) .. 1 (right). */
  steerAxis(): number {
    this.keyAxis = (this.keys.has('KeyE') ? 1 : 0) - (this.keys.has('KeyQ') ? 1 : 0);
    const sources = [this.dragAxis, this.padAxis, this.keyAxis];
    const strongest = sources.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0);
    return strongest !== 0 ? strongest : this.tiltAxis;
  }

  /** Gamepads must be polled. LT/RT = pedals, left stick = steer, B/LB hold = look back, Start = pause, A = confirm. */
  pollGamepads() {
    const pads = navigator.getGamepads?.() ?? [];
    let look = false;
    let axis = 0;
    this.padBrake = false;
    for (const gp of pads) {
      if (!gp) continue;
      const pressed = (i: number) => !!gp.buttons[i] && (gp.buttons[i].pressed || gp.buttons[i].value > 0.5);
      const edge = (i: number) => {
        const k = gp.index * 32 + i;
        const p = pressed(i);
        const was = this.padPrev[k];
        this.padPrev[k] = p;
        return p && !was;
      };
      if (pressed(2)) this.padBrake = true;
      const now = performance.now();
      if (edge(6)) this.h.pedal('L', now);
      if (edge(7)) this.h.pedal('R', now);
      if (edge(9)) this.h.pause();
      if (edge(0)) this.h.confirm();
      if (pressed(1) || pressed(4)) look = true;
      const x = gp.axes[0] ?? 0;
      if (Math.abs(x) > 0.15) axis = x;
    }
    this.padLook = look;
    this.padAxis = axis;
  }
}
