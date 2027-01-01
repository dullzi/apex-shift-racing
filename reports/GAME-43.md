# GAME-43 — Map hazards: oil/water, logs/barrels, jump ramps

## Outcome

Implemented a data-driven hazard system for all 16 GLB maps. Before, `glbMaps.ts` ignored the `hazards`/`items`/`zones` sections of the map configs and the GLB hazard meshes were visual only, so the car passed through barrels/logs/ramps and oil/water had no effect. Now:

- **Slippery zones** (oil, water/puddle, black ice, electric puddle, bridge slick) override per-wheel grip for player and AI and add mild rolling drag.
- **Solid props** (Pantai barrels/logs) are dynamic Rapier bodies: the car collides, loses speed, and knocks them; their GLB nodes move with the bodies. Other maps' breakable/gate hazards are slow zones (not blocking colliders).
- **Jump ramps** launch the car with a speed-proportional upward impulse and bypass the rise-speed clamp briefly; the car lands and continues.
- **Force zones** (crosswind, water jets, steam vents) apply periodic lateral impulses; slow zones (lava fissure, sand, breakables, meteor rings, etc.) apply speed penalties. Heatwave is documented as scenic/non-physical.
- **GLB fallback detection** by mesh name handles maps with no config hazard data (Rainforest puddles, Kyoto bridge slick).

### Per-map hazard table

| Map | Hazards parsed | Handling |
| --- | --- | --- |
| Pantai Lengkap | 3 ramps, 5 barrels, 2 rolling logs, 2 oil, 6 puddles, 4 sand | ramps launch; barrels/logs dynamic solid; oil grip 0.45; puddle 0.62; sand slow |
| Arctic Outpost | 15 black ice, 4 crosswind, 2 falling icicles, 2 snowbank collapse, 6 breakable gate, 3 retractable pylon | ice grip 0.35; gust lateral impulse; slow zones |
| Quarry Labyrinth | 5 oil slick, 4 steam vent, 3 pendulum, 3 breakables | oil grip 0.42; steam lateral impulse; slow zones |
| Sunken Dam | 4 electric puddle, 4 water jet, 4 flood gate, 44 breakable | puddle grip 0.62; jet impulse; slow zones |
| Isekai Battlefield | 4 meteor ring, 1 golem shockwave, 5 breakables | shockwave periodic grip 0.65; slow zones |
| Dragon's Hoard | 4 lava fissure, 4 crumbling pillar, 1 snore heatwave | fissure/pillar slow; heatwave scenic (non-physical) |
| Harbor Terminal | 38 puddles | grip 0.62 |
| Times Square | 7 puddles | grip 0.75 |
| Rainforest | GLB `WET_Puddle*` meshes | detected by name, grip 0.62 |
| Kyoto | GLB `bx_bridge_stone_slick` | detected by name, grip 0.62 |
| Alpine, Coastal, Desert, Dragon Citadel, Gunung, Skyreach | none marked | unchanged (rocks/water are decorative terrain) |

### Before / after evidence

| Check | Before | After |
| --- | --- | --- |
| Oil/puddle/ice zone at car position | `hazardGrip` did not exist; surface grip unaffected | `hazardtest.ts`: black ice 0.35, oil 0.42–0.45, puddles 0.62–0.75, drag 0.12 |
| Pantai barrel hit at 16 m/s | car passed through (no collider) | car slowed to 11.5 m/s, barrel moved 13.3 m |
| Pantai Ramp_1 crossed at 20 m/s | no launch, ground-hugged | 1 launch, +2.54 m height, max vy 7.33 m/s, landed |
| AI on 8 hazard maps (3 laps, 4 racers) | unchanged test did not run hazards | 4/4 finish on all, 0 resets |

## PR

dullzi/game-racings#34 — branch `capy/map-hazards`.

Validation: `npm run build` ✓, `npm test` ✓ (existing suites + `scripts/hazardtest.ts`), `npm run aitest` ✓, `npx tsx scripts/maptest.ts <8 hazard maps>` ✓.

## Needs

Nothing blocking; PR is ready for review/merge.

## Cost

Moderate: new hazard parser/runtime modules plus Vehicle/Game hooks (~1000 lines including tests). No new dependencies.

## Lesson

The configs already described hazards and GLB node names matched them (`Ramp_1`, `Barrel_1`, `Oil_1`, `WET_Puddle*`); the missing link was parsing into `TrackData` and a runtime that maps hazard zones onto the existing surface-grip pipeline. Reachability of ramps depends on the vehicle's vertical speed clamp — launching requires relaxing it briefly.
