# DOWNHILL (working title)

Rhythm-pedal survival horror on a mountain bike. You flee downhill through an endless, seeded, foggy forest while **The Hollow**, a towering bark-and-bone thing, crashes through the trees behind you. Pedal by tapping **left / right in time with the music**: on beat you speed up, off beat you slow down and it closes in.

Web-first: Three.js + TypeScript + Vite. All music and sound are synthesized at runtime with the Web Audio API (no assets yet), so the build is ~150 KB gzipped.

## Run

```bash
npm install
npm run dev      # http://localhost:5173 (also on your LAN for phone testing)
npm run build    # typecheck + production build into dist/
npm test         # unit tests (rhythm judge, track generator)
```

URL params: `?seed=any-text` (shareable run), `?debug` (overlay), `?bot=perfect|sloppy|idle` (autopilot for testing).

## Controls

| Action | Keyboard | Touch | Gamepad |
|---|---|---|---|
| Pedal left / right (alternate, on the beat) | A / D or ← / → | tap left / right half | LT / RT |
| Look back (hold) | C or ↓ | LOOK BACK button | B / LB |
| Pause | Esc / P | II button | Start |
| Debug overlay | ` | | |

## What's in this build (Milestones 1 + 2)

- **Conductor** on `AudioContext.currentTime` with a lookahead scheduler; tempo changes only on bar lines. BPM starts at 60 (one stroke per second) and rises to 100 with distance.
- **Rhythm judge** (pure, unit-tested): Perfect ±100 ms, Good ±200 ms (assist ±140/±280), same-foot = miss, skipped beats = miss, 3 misses in a row = stall. Taps are timestamped from the input event and mapped to the audio clock via `getOutputTimestamp()`, plus a learned offset: the game adapts to your device latency within a few strokes and saves it after each run.
- **Flow meter → Adrenaline** (6 s: bigger boosts, half-time pedalling allowed, creature drops back).
- **Procedural music**: kick/taiko/hats/rim, bass, detuned pads, eerie bells with delay, drone, horror cluster. Stems crossfade with tension (creature distance) and flow.
- **Track**: seeded endless trail from integrated noise-driven curvature and grade, chunked 100 m terrain strips with vertex colours, Poisson-disk instanced pines, dead trees, rocks, and props (abandoned bikes, signs, tents). The forest gets darker and deader with distance.
- **The Hollow**: distance-driven pursuit, rubber-banded so a perfect streak always gains ground. Far = tree snaps; mid = glimpses in the fog + whispers; close = heartbeat, red vignette, detuned music, positional HRTF breathing. Lunge event warns with silence first. Caught < 8 m for 1.5 s = grab, cut to black, silence.
- Keyboard, touch and gamepad through one input layer; pause on tab blur with clock-safe resume.

## Not built yet (next milestones)

Steering and obstacles, jumps / bunny hop, crashes, trail forks, biomes with distinct scenery, headlamp battery, composed music stems, PWA install + Electron/Capacitor packaging, settings for steering modes, performance profiling on real mid-range Android.
