# GAME-51 — Checkpoint reset spawns the car floating above the road

## Outcome

Two linked bugs made a checkpoint reset leave the car hovering high over the terrain:

1. **Stale ground-probe state.** `probeGround` in `src/vehicle/groundClamp.ts` rejected any
   road hit more than 3 m below `state.lastGroundY`. `resetToCheckpoint` /
   `resetRacerToCheckpoint` teleport the car without refreshing `r.ground`, so after a reset
   from a high part of a map to a lower checkpoint every real road hit was discarded as a
   "seam", `groundY` stayed at the old high value, and `clampVehicleToGround` snapped the
   chassis up to the old floor height (up to 43 m above the road).
2. **Terrain slab above sunken roads.** On quarry_labyrinth the giant flat terrain collider
   sits at y = -0.08 while the road descends to -18 m. The probe took the highest ground hit,
   so it could catch that slab (or start a ray inside it) and lift the car onto the invisible
   plane above the rock field.

Fix:
- `probeGround` now rejects ground above the chassis (`hitY > p.y + 0.5`) and rejects far
  drops relative to the body's current height instead of the cached `lastGroundY`, so a
  teleport can never leave the floor clamp at a stale height.
- New `sampleGroundHeightAt` raycasts the drivable surface near the checkpoint's measured
  road height (asymmetric tolerance, ignoring overpasses/slab/tunnel roofs).
- `Game.respawnRacerAtCheckpoint` places the racer at `groundY + 0.75`, zeros velocity via
  `Vehicle.reset`, faces the checkpoint tangent, and refreshes `r.ground`. Both manual R and
  automatic recovery (`resetToCheckpoint`, `resetRacerToCheckpoint`) use it; AI resets also
  benefit from the teleport-safe probe.

### Before / after per map (worst hover above road after a reset from a high point)

| Map | Before (max hover) | After (max hover over 45 frames) | After drift |
| --- | --- | --- | --- |
| alpine_village_track | 13.55 m | 0.85 m | 0.19 m |
| arctic_outpost | 34.14 m | 0.80 m | 0.07 m |
| coastal_highway | 26.15 m | 0.83 m | 0.15 m |
| desert_canyon_run | 22.31 m | 0.89 m | 0.28 m |
| dragon_citadel | 0.76 m | 0.76 m | 0.08 m |
| dragon_hoard | 6.91 m | 1.21 m | 0.27 m |
| harbor_terminal | 0.75 m | 0.75 m | 0.00 m |
| isekai_battlefield | 7.11 m | 0.79 m | 0.04 m |
| kyoto_track | 5.66 m | 0.83 m | 0.22 m |
| map-gunung | 43.18 m | 0.88 m | 0.43 m |
| map-pantai-lengkap | 0.75 m | 0.77 m | 0.04 m |
| quarry_labyrinth | 18.33 m | 0.79 m | 0.05 m |
| rainforest_track | 19.79 m | 0.87 m | 0.12 m |
| skyreach_sanctum | 11.46 m | 0.80 m | 0.08 m |
| sunken_dam | 42.34 m | 0.76 m | 0.11 m |
| times-square | 0.75 m | 0.75 m | 0.00 m |

"Before" = car grounded at the start checkpoint, then teleported to each checkpoint with the
old clamp/probe; "after" = new reset helper, simulated for 45 frames idle plus 1 s throttle
wheels grounded, no upward launch (max vy = 0.00 m/s), car drives forward from every reset
spot (`scripts/resettest.ts`).

## PR

dullzi/game-racings#43 — branch `fix/checkpoint-reset-height`.

Validation: `npm run build` ✓, `npm test` ✓ (includes new `scripts/resettest.ts` over all 16
maps), `npm run aitest` ✓.

## Needs

Nothing blocking; PR ready for review/merge.

## Cost

Small: ~45 lines changed in `src/core/Game.ts` and `src/vehicle/groundClamp.ts`, plus a new
regression script `scripts/resettest.ts`.

## Lesson

A per-frame ground probe cache keyed to "the last ground height" is not safe across
teleports; ground validity checks should be relative to the current body position, and
ground colliders above the chassis must never be treated as the driving surface.
