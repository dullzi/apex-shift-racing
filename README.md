# Neon Apex

A 3D arcade racing game that runs in the browser: **Vite + TypeScript + Three.js + Rapier**.
Race against 3 AI cars (or a second player in 1 VS 1 mode) across 16 GLB circuits with
time-of-day variations (day / dusk / night), full vehicle physics, nitro, drifting, a cockpit
camera, and a complete HUD.

All code, track designs, names, and UI are made by the project author. The car models are
third-party GLB assets — see [Licenses & asset disclaimer](#licenses--asset-disclaimer).

## Screenshots

| Main menu | Garage |
|---|---|
| ![Main menu](docs/screenshots/menu.jpg) | ![Garage](docs/screenshots/garage.jpg) |

| Track select | Race (Harbor Terminal, night) |
|---|---|
| ![Track select](docs/screenshots/tracks.jpg) | ![Race](docs/screenshots/race.jpg) |

![Nitro boost](docs/screenshots/race-nitro.jpg)

## Features

- **Vehicle physics** — `DynamicRayCastVehicleController` (Rapier): speed-sensitive steering,
  handbrake drift, downforce, drag, anti-rollover, nitro, suspension, and ramp jumps.
- **8 GLB cars** — Silver Lightning Concept, C 63 AMG DTM, AMG GT3, AMG GT Black Series, W17,
  SLK 55 AMG, Old Rusty, Stylized Street. Wheels spin and steer according to speed and each
  tire's real radius.
- **16 circuits** — Alpine Village, Arctic Outpost, Coastal Highway, Desert Canyon, Dragon
  Citadel, Dragon's Hoard, Harbor Terminal, Isekai Battlefield, Kyoto Old Town, Gunung Pass,
  Pantai Lengkap, Quarry Labyrinth, Rainforest Circuit, Skyreach Sanctum, Sunken Dam, Times
  Square. Each has its own checkpoints, hazards, lap count, and lighting preset.
- **Modes** — Race against AI (3 difficulty tiers, optional rubber band), Time Trial, and
  1 VS 1 Versus (split screen, P1 and P2 controls can be rebound).
- **Cameras** — 4 modes: Chase (dynamic, follows speed/nitro), Close Chase, Hood, and Driver
  Cockpit; hold `B` to look back. The top-right HUD panel shows the nearest rival behind you.
- **Graphics** — bloom, per-theme environment maps, fog, street lights, tire smoke particles,
  tire marks, nitro flames, speed effects, and surface-dependent camera shake.
- **Audio** — music and engine SFX, toggleable from the pause menu or with `M`.

## Running

Requires Node.js 20 or newer and npm.

```bash
npm install
npm run dev      # open http://127.0.0.1:5173
npm run build    # typecheck (tsc --noEmit) + production bundle to dist/
npm run preview  # serve the build output
```

The GLB assets are served from the `assets/` folder via `publicDir: 'assets'` in
`vite.config.ts`, so that folder must be present when building/deploying. For a static host,
upload the contents of `dist/` together with the `assets/` folder.

## Controls

Controls can be rebound in the **✎ Customize Kontrol** menu (saved automatically in the
browser). In 1 VS 1 mode you must set up P1 and P2 controls before picking a car.

| Key | Action |
|---|---|
| `↑` / `↓` / `←` / `→` | Throttle / brake and reverse / steer left / steer right (default scheme) |
| `W` `A` `S` `D` | Throttle / left / brake / right (P1 scheme in 1 VS 1 mode) |
| `Space` | Handbrake / drift (P2: `/`) |
| `Shift` | Nitro — charges from drifting (P2: right `Shift`) |
| `R` | Reset to the last checkpoint (P2: right `Ctrl`) |
| `C` | Cycle camera: Chase → Close Chase → Hood → Driver Cockpit (P2: `V`) |
| `B` (hold) | Look back from the active camera |
| `N` | Switch map during a race |
| `M` | Sound on / off |
| `P` | Promo mode |
| `Esc` | Pause — resume, restart, main menu, change mode/difficulty/car, rubber band |
| `F3` | Diagnostics panel (GPU, draw calls, per-wheel surface, FPS) |

In menus: `←` `→` select, `Enter` confirm, `1`–`8` pick a car, `Esc` back.

## Game flow

Main menu → pick mode → pick car → pick map → pick difficulty → 3-2-1-GO countdown → race for
the set number of laps → results screen (position, total time, best lap, Retry button). A
**SALAH ARAH** (wrong way) warning appears when driving against the track direction, and the
car is returned to the last checkpoint ("Kembali ke lintasan") if it leaves the circuit for too
long.

### Surfaces & physics

Surface values live in `src/world/surfaces.ts` (the single source of truth): asphalt (grip
1.00), concrete (0.95), wet asphalt (0.65), gravel (0.55), grass (0.45). Grip is applied per
wheel with exponential smoothing, and each surface has its own rolling resistance and camera
shake.

### AI opponents

`src/ai/AiDriver.ts` uses the same `Vehicle` as the player, with no teleporting: racing lines
from track curvature, target speeds based on surface grip and measured braking deceleration,
overtaking/avoidance, and three styles (aggressive, steady, cautious).

## Project structure

```
index.html            game page
maps-demo.html        map environment demo (3D showcase)
assets/cars/          8 GLB car models
assets/cars/maps/     16 map GLBs + supporting json_py configs/generators
src/core/             Game loop, input, controls, race state
src/vehicle/          Vehicle physics (Vehicle.ts, config.ts)
src/world/            Track, surfaces, GLB maps, themes, hazards
src/graphics/         Car models, camera, effects, bloom, cockpit
src/ai/               AI drivers, braking, standings
src/ui/               Menus, HUD, garage, preview
src/audio/            Music & SFX
scripts/              Headless tests (tsx) and browser smoke tests (playwright-core)
docs/screenshots/     Screenshots used in this README
```

## Tests

```bash
npm test                # headless test suite: physics, track, surfaces, nitro,
                        # ramps, gains, hazards, checkpoints, jumps, regression
npm run simtest         # car physics on asphalt
npm run tracktest       # lap logic + autopilot
npm run aitest          # 20-race AI simulation
npm run build           # typecheck + production build
```

Browser smoke tests (require a local Chrome and a running dev server):

```bash
node scripts/smoke-race.mjs
node scripts/smoke-ai.mjs
node scripts/smoke-surface.mjs
```

## Licenses & asset disclaimer

- **Game code** in this repository is original work by the project author.
- **Maps / tracks** — the track GLB files (`assets/cars/maps/*.glb`) and their configs and
  generator scripts (`assets/cars/maps/json_py/`) are **original work made for this project**
  by the author (built with the help of AI agents). They are not third-party assets and are not
  subject to the car-model asset restrictions below.
- **Car models** — the GLB files in `assets/cars/cars/` are **third-party, license-free assets**
  downloaded from public sources and are used **for non-commercial purposes only**
  (hobby/demo/research project). Each asset remains the property of its original creator and is
  subject to its own license. Do not sell or use them commercially.
- Brand names, logos, and car designs shown (Mercedes-Benz, AMG, Skyline/Silver Lightning, and
  others) are trademarks of their respective owners, and this project is **not affiliated with,
  sponsored by, or endorsed by** them. Their use here is purely as visual reference for a
  non-commercial demo.
- If you want to use this project commercially, **replace** the car models with assets whose
  licenses allow commercial use, or obtain permission from the asset owners.
- If you are an asset owner and want your asset removed, open an issue in this repository and
  it will be taken down.

This game is not affiliated with any existing racing game.
