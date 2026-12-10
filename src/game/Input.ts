// One input layer: keyboard, touch/mouse and gamepad all map to the same actions.
import type { Side } from './Rhythm';

export interface InputHandlers {
  pedal(side: Side, perfMs: number): void;
  pause(): void;
  confirm(): void;
  toggleDebug(): void;
}

export class Input {
  private keyLook = false;
  private touchLook = false;
  private padLook = false;
  get lookBack() {
    return this.keyLook || this.touchLook || this.padLook;
  }
  private padPrev: boolean[] = [];

  constructor(surface: HTMLElement, private h: InputHandlers) {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      switch (e.code) {
        case 'KeyA': case 'ArrowLeft': h.pedal('L', e.timeStamp); e.preventDefault(); break;
        case 'KeyD': case 'ArrowRight': h.pedal('R', e.timeStamp); e.preventDefault(); break;
        case 'KeyC': case 'ArrowDown': case 'KeyS': this.keyLook = true; e.preventDefault(); break;
        case 'Escape': case 'KeyP': h.pause(); break;
        case 'Enter': case 'Space': h.confirm(); e.preventDefault(); break;
        case 'Backquote': case 'F3': h.toggleDebug(); e.preventDefault(); break;
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'KeyC' || e.code === 'ArrowDown' || e.code === 'KeyS') this.keyLook = false;
    });
    surface.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('[data-ui]')) return;
      e.preventDefault();
      const r = surface.getBoundingClientRect();
      h.pedal(e.clientX - r.left < r.width / 2 ? 'L' : 'R', e.timeStamp);
    });
    surface.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  bindLookBackButton(el: HTMLElement) {
    const on = (e: Event) => { e.preventDefault(); e.stopPropagation(); this.touchLook = true; };
    const off = (e: Event) => { e.preventDefault(); this.touchLook = false; };
    el.addEventListener('pointerdown', on);
    el.addEventListener('pointerup', off);
    el.addEventListener('pointercancel', off);
    el.addEventListener('pointerleave', off);
  }

  /** Gamepads must be polled. LT/RT = pedals, B/LB hold = look back, Start = pause, A = confirm. */
  pollGamepads() {
    const pads = navigator.getGamepads?.() ?? [];
    let look = false;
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
      const now = performance.now();
      if (edge(6)) this.h.pedal('L', now);
      if (edge(7)) this.h.pedal('R', now);
      if (edge(9)) this.h.pause();
      if (edge(0)) this.h.confirm();
      if (pressed(1) || pressed(4)) look = true;
    }
    this.padLook = look;
  }
}
