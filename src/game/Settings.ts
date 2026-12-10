export interface Settings {
  sensitivity: number; // steering sensitivity (tilt / mouse)
  retro: boolean; // pixelated, dithered look
  showDistance: boolean;
  haptics: boolean;
  invertSteer: boolean;
}

const KEY = 'downhill.settings.v2';
const DEFAULTS: Settings = { sensitivity: 1, retro: true, showDistance: false, haptics: true, invertSteer: false };

export function loadSettings(): Settings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* private mode */
  }
}

export function loadBest(): number {
  try {
    return Number(localStorage.getItem('downhill.best2') || 0);
  } catch {
    return 0;
  }
}
export function saveBest(m: number) {
  try {
    localStorage.setItem('downhill.best2', String(Math.floor(m)));
  } catch {
    /* ignore */
  }
}
