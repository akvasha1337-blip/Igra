export interface Settings {
  offsetMs: number; // added to every tap: positive if your taps register late
  assist: boolean; // wider timing windows
  showDistance: boolean;
  beatGuide: boolean; // off = "hardcore" audio-only
  haptics: boolean;
}

const KEY = 'downhill.settings.v1';
const DEFAULTS: Settings = { offsetMs: 0, assist: false, showDistance: false, beatGuide: true, haptics: true };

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
  return Number(localStorage.getItem('downhill.best') || 0);
}
export function saveBest(m: number) {
  try {
    localStorage.setItem('downhill.best', String(Math.floor(m)));
  } catch {
    /* ignore */
  }
}
