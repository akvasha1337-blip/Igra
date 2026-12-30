// Plain-language failure screens with a retry, for browsers that refuse WebGL or audio.

export interface FallbackAction {
  label: string;
  run(): void;
}

let current: HTMLElement | null = null;

export function hideFallback() {
  current?.remove();
  current = null;
}

export function showFallback(title: string, lines: string[], actions: FallbackAction[]) {
  hideFallback();
  const el = document.createElement('section');
  el.id = 'fallbackScreen';
  el.className = 'screen';
  el.setAttribute('data-ui', '');
  el.setAttribute('role', 'alert');
  const h = document.createElement('h2');
  h.textContent = title;
  el.append(h);
  for (const line of lines) {
    const p = document.createElement('p');
    p.className = 'tag';
    p.textContent = line;
    el.append(p);
  }
  const btns = document.createElement('div');
  btns.className = 'btns';
  actions.forEach((a, i) => {
    const b = document.createElement('button');
    b.textContent = a.label;
    if (i === 0) b.className = 'primary';
    b.addEventListener('click', () => {
      hideFallback();
      a.run();
    });
    btns.append(b);
  });
  el.append(btns);
  document.getElementById('app')!.append(el);
  current = el;
}

/** Can this browser give us the WebGL 2 context the renderer needs? */
export function webglAvailable(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext(); // browsers cap live contexts: give it back
    return true;
  } catch {
    return false;
  }
}

/** Resolves true if `p` finishes within `ms`, false if it rejects or hangs (a blocked AudioContext never settles). */
export function settles(p: Promise<unknown>, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    const done = (ok: boolean) => {
      clearTimeout(timer);
      resolve(ok);
    };
    p.then(() => done(true), () => done(false));
  });
}
