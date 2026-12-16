# DOWNHILL (Unity port)

Unity 6 (6000.0 LTS) port of the Three.js web game in the repository root. Same design:
first person, free-rhythm pedalling (alternate left/right), mouse-look / tilt / drag steering,
an open procedural mountainside with many trails, ramps and ledge drops, the creature, and
all audio synthesized at runtime (no audio files). Everything is generated in code, so the
project has no art assets.

## Open and run

1. Unity Hub > Add > Add project from disk > pick this `unity` folder. Open it with **6000.0 LTS**.
2. Menu **DOWNHILL > Set Up Project** (creates a URP asset, sets Linear colour, makes
   `Assets/Downhill/Scenes/Main.unity` and adds it to Build Settings).
3. Open `Main.unity` and press Play. (Play in any scene also works: a bootstrap builds the game.)

## Build

- Menu **DOWNHILL > Build Windows** (or Android / WebGL), output in `Builds/`.
- Command line:
  `Unity.exe -batchmode -quit -projectPath <path>/unity -executeMethod Downhill.EditorTools.DownhillSetup.BuildWindows -logFile build.log`

Command-line flags for the built game: `-bot` (autopilot ride, for testing), `-debug`, `-seed=<text>`.

## Controls

- PC: left / right mouse button or A / D to pedal, mouse to look and steer, Q / E steer,
  Space or both buttons brake, C look back, X back up, Esc pause, F3 debug.
- Phone: tap left / right half to pedal, tilt (or drag) to steer, two fingers brake, on-screen LOOK BACK / BACK UP.
- Gamepad: LT / RT pedal, left stick steer, X brake, B / LB look back, Start pause.

## Layout

- `Scripts/Core/Rng.cs`: seeded hashing and value noise (bit-identical to the web version).
- `Scripts/Game/Terrain.cs`, `Forest.cs`: heightfield, trails, ramps/drops, tiled nature.
- `Scripts/Game/Models.cs`: first-person bike and arms, the creature.
- `Scripts/Game/DownhillGame*.cs`: ride physics, creature chase, crash and kill animations, HUD/menus.
- `Scripts/Audio/`: real-time synth on the audio thread (music that follows your cadence, screams, SFX).
- `Resources/Shaders/`: vertex-colour lighting with the headlamp, and the retro screen pass
  (fisheye, low-res pixels, Bayer dither, tension colour drain, blood).

The shaders do not use URP's lighting, so the look is identical in URP or the built-in pipeline.
The world is a mirror image of the web version (Unity is left-handed); seeds give the same layout, mirrored.
