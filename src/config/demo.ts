// Everything you are likely to tune for a playtest lives in this file.

/** One act of the vertical slice. Reaching it is also a `milestone_reached` metric. */
export interface Checkpoint {
  /** Stable id used in the metrics. Renaming it splits your funnel data. */
  id: string;
  label: string;
  /** Reached after this many metres AND minSec, or at maxSec whatever the distance. */
  atMetres: number;
  minSec: number;
  maxSec: number;
  /** Line shown to the player when the act starts. */
  caption: string;
  /** Creature's base speed during this act (m/s). */
  creatureSpeed: number;
  /** The creature speeds up once it falls further behind than this (metres). */
  leash: number;
  /** Silent-then-sprint attacks allowed. */
  lunges: boolean;
  /** False calm: the creature goes quiet and drops back. */
  calm?: boolean;
}

export interface FinaleConfig {
  /** Metres downhill from where the last act starts to the lights. */
  metres: number;
  /** Not there by now: it catches you. */
  maxSec: number;
}

export interface DemoConfig {
  seed: string;
  feedbackUrl: string;
  metricsEndpoint: string;
  /** The last one is the climax. */
  checkpoints: Checkpoint[];
  finale: FinaleConfig;
  /** Each death makes the creature this much slower, down to a floor, so nobody gets stuck. */
  easePerDeath: number;
  easeFloor: number;
  /** ?capture=1: the same arc compressed for a 60-90 s clip. Acts then start on time alone. */
  capture: { timeScale: number; finale: FinaleConfig };
}

/** Accepts only http(s) URLs, so a typo cannot turn into a broken or unsafe link. */
export function httpUrl(raw: string | undefined): string {
  try {
    const u = new URL((raw ?? '').trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
  } catch {
    return '';
  }
}

export const DEMO_CONFIG: DemoConfig = {
  seed: 'first-descent',
  // Paste a form link in place of '' (or set VITE_FEEDBACK_URL). Empty hides the button.
  feedbackUrl: httpUrl(import.meta.env.VITE_FEEDBACK_URL || ''),
  metricsEndpoint: httpUrl(import.meta.env.VITE_METRICS_ENDPOINT || ''),
  checkpoints: [
    { id: 'trailhead', label: 'Trailhead', atMetres: 0, minSec: 0, maxSec: 0, caption: '', creatureSpeed: 5, leash: 62, lunges: false },
    { id: 'first_sighting', label: 'First sighting', atMetres: 200, minSec: 25, maxSec: 60, caption: 'Something is standing between the trees.', creatureSpeed: 7, leash: 42, lunges: false },
    { id: 'the_hunt', label: 'The hunt', atMetres: 500, minSec: 55, maxSec: 110, caption: 'It has your trail. Hold LOOK BACK if you dare.', creatureSpeed: 9, leash: 24, lunges: true },
    { id: 'deep_forest', label: 'Deep forest', atMetres: 1600, minSec: 160, maxSec: 270, caption: 'When it goes quiet, pedal.', creatureSpeed: 10, leash: 19, lunges: true },
    { id: 'false_calm', label: 'False calm', atMetres: 2700, minSec: 275, maxSec: 430, caption: 'It stopped.', creatureSpeed: 0, leash: 75, lunges: false, calm: true },
    { id: 'final_descent', label: 'Final descent', atMetres: 2950, minSec: 295, maxSec: 455, caption: 'LIGHTS BELOW. GO.', creatureSpeed: 11.5, leash: 20, lunges: true },
  ],
  finale: { metres: 600, maxSec: 75 },
  easePerDeath: 0.1,
  easeFloor: 0.5,
  capture: { timeScale: 0.185, finale: { metres: 250, maxSec: 28 } },
};
