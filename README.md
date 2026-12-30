# DOWNHILL (working title)

First-person survival horror on a mountain bike. You ride down an endless, seeded, open forest mountainside while a huge blob of flesh hauls itself after you. Pedal by tapping **left / right in your own rhythm**; steer by **tilting the phone** or **looking with the mouse**.

Web-first: Three.js + TypeScript + Vite. All music and sound are synthesized at runtime (Web Audio), no asset files.

## Run

```bash
npm install
npm run dev      # http://localhost:5173 (also on your LAN for phone testing)
npm run build    # typecheck + production build into dist/
npm test         # unit tests (cadence model, terrain generator)
```

## Demo (vertical slice)

**PLAY DEMO** runs a 5 to 10 minute slice with a fixed seed: trailhead, first sighting, the hunt, deep forest, false calm, final descent. It has two endings: reach the lights, or get caught in the final descent. Being caught earlier puts you back on the trail. Endless Ride and Daily Run keep their own rules.

| URL parameter | Effect |
|---|---|
| `?demo=1` | Title screen shows only the demo. Use this for links you send to playtesters and funders. |
| `?debug=metrics` | Live metrics panel with JSON export. `M` hides it. |
| `?capture=1` | Recording mode: the same arc in 60 to 90 s, smoothed camera, no debug, buttons, stats or feedback link. `R` restarts. |
| `?capture=1&hud=0` | As above, with no HUD or captions at all. |
| `?seed=text` | Seed for Endless Ride. |
| `?debug` | Engine debug overlay. |
| `?bot=ride` or `?bot=idle` | Autopilot for testing. |

| Build variable | Effect |
|---|---|
| `VITE_METRICS_ENDPOINT` | URL that receives events. Unset: data stays in each player's own browser. |
| `VITE_FEEDBACK_URL` | Feedback form on the end screen. Unset: the button is hidden. |

Set them in `.env.local` (see `.env.example`), or for GitHub Pages as repository **variables**. Both end up in the public bundle, so never put a secret in them.

Checkpoints, act timings, creature speeds and the demo seed are in `src/config/demo.ts`. `tests/demo.test.ts` fails if a change pushes the slice outside 5 to 10 minutes or the capture cut outside 60 to 90 seconds.

### Metrics

Events: `session_started`, `first_interaction`, `milestone_reached`, `session_completed`, `early_exit`, `session_resumed` (a player who left the tab came back, which cancels the early exit).

- Sessions live in `localStorage`, so the panel and export cover **only the browser you open them in**. To collect remote playtests, set an endpoint.
- The endpoint gets one POST per event: `{ game, sessionId, mode, event, session? }`, JSON sent as `text/plain` so no CORS setup is needed. `session` (totals and frame rate) comes with `session_completed` and `early_exit`.
- No names, IPs, user agents, cookies or ids that link sessions are collected by the game. A receiving server may still log IP addresses.
- Bot and capture runs are never stored or sent. Sessions opened with `?debug` are recorded and marked `debug: true`.
- Dropped frames are counted against 60 Hz.

## Controls

| Action | Phone | PC | Gamepad |
|---|---|---|---|
| Pedal (alternate L/R, any steady rhythm) | tap left / right half | left / right mouse button, or A / D | LT / RT |
| Steer | tilt the phone, or drag a finger sideways | move the mouse (click to capture it), or Q / E | left stick |
| Look back (hold) | LOOK BACK button | C | B / LB |
| Pause | II button | Esc | Start |

## What's in this build

- **Free-rhythm pedalling**: no beat judging. Alternating strokes push; a consistent cadence (whatever tempo) counts as SMOOTH and pushes 30% harder; same foot twice clunks; frantic mashing has diminishing returns. The music tempo follows your cadence.
- **Physics**: gravity along the slope (uphill slows you, downhill builds momentum and makes pedalling more effective), trails slightly faster than off-road, mud and bushes slow you, trees/rocks/logs crash you for 1.6 s.
- **Open terrain**: steep mountainside (grade ~0.2 to 0.5) with an endless set of meandering trails that fork and merge, plus wider fire roads. Ride anywhere.
- **Nature**: pines, birches, dead trees, bushes, ferns, grass, rocks, fallen logs, mud puddles, fireflies, abandoned bikes / signs / tents. Gets darker and deader as you descend.
- **First person**: handlebars, gloves, forearms, fork, front wheel, bar-mounted lamp; body rocks with each stroke; lean into turns.
- **The creature**: a towering starved human shape with grey skin over bone, arms past its knees, clawed fingers, hollow eye sockets and an unhinged jaw full of teeth. It sprints wrong and its head snaps between angles. It follows your exact path.
- **Death**: you look back over your shoulder, it grabs you, and one of four kills plays (slammed into the ground, eaten, shaken and torn apart, dragged back up the mountain into the dark), never the same one twice in a row. Heard far away, glimpsed in the fog, heartbeat and colour drain up close, silence before it lunges.
- **Lens**: wide fisheye first-person view, wider still on tall phone screens so your arms stay in frame.
- **Retro look**: low internal resolution, hard pixels, ordered dithering, posterised colour (toggle in settings).

## Known limits

- Tilt steering does not work inside the claude.ai artifact viewer (the sandbox blocks motion sensors); drag-to-steer works there. Tilt works when hosted normally (e.g. GitHub Pages, `npm run dev`).
- URL parameters and the metrics endpoint do not work inside the claude.ai artifact viewer either. Use normal hosting for playtests and capture.
- Not yet profiled on a real mid-range phone.

## Hosting (GitHub Pages)

`.github/workflows/pages.yml` builds and deploys `dist/` on every push to `main`. One-time setup: repo **Settings > Pages > Build and deployment > Source: GitHub Actions**. The game is then at `https://akvasha1337-blip.github.io/Igra/`.
