# Wheel audit — all 8 GLB cars (spin, steering, placement)

Base: `dullzi/game-racings` main at `82ed1a7`. Thread: GAME-54.

## Outcome

Audited and fixed the wheel visuals for all 8 GLB cars. All 8 now have 4 wheel pivots
(FL, FR, RL, RR) that spin with ground speed, steer front-only with the physics sign, and
keep their axle position (0 m drift) while driving, turning, at NOS speed, through a
launch/landing and after a checkpoint reset.

Bugs found and fixed:

1. **3 of 8 cars had no wheel animation at all** — `w17` (Mercedes F1), `old-rusty` and
   `stylized` returned 0 pivots because their wheels are merged into shared meshes
   (per-side for stylized, all four wheels per material for W17, wheels fused into the
   body mesh for old-rusty). `glbCars.ts` now falls back to splitting those meshes by
   connected vertex island: round, low, corner-located islands are clustered into 4 axle
   pivots, extracted into new sub-meshes under the pivots and removed from the body.
   Pivot centre = union centre of the cluster (true axle line), not the largest island.
   A mesh only qualifies if it has ≥3 wheel-like islands, which rejects stray body bumps
   (e.g. the W17 brake ducts in the carbon mesh).
2. **Spin speed did not match the wheel's real radius** — `updateCarVisual` always used
   the physics radius (0.36 m). Visual radii are 0.27–0.39 m depending on the car, so
   tyres were rolling 5–30 % off ground speed. The pivot now stores its rendered radius
   and the visual spin angle is scaled by `physicsRadius / visualRadius`. For named
   pivots the stored radius is the modelled radius because `Object3D.attach()` cancels
   the pivot's 0.93 fit scale.
3. Verified that spin direction (positive X for forward, negative in reverse), front-only
   steering sign (left = +Y, right = −Y, capped to 0.32 rad) and the `rotationOffset`
   axis order (pivots are built in car-local space after normalization, including the
   stylized car's π/2 offset) are all correct. Spin is not reset on checkpoint reset or
   car swap, which is harmless (angle only) and the pivots are recreated per car visual.

No placement bug was found: the pivots are rotated about their own axle centre and are
never translated by the visual update, so wheels cannot leave the arches or dive into the
engine bay on slopes, jumps or resets. Max local position drift measured: 0 m.

## PR

https://github.com/dullzi/game-racings/pull/46

## Verification

- `npm run build` — pass.
- `npm test` — pass (all 12 suites).
- `npm run aitest` — pass.
- `node scripts/wheeltest.mjs http://127.0.0.1:5873/` — **177/177 checks pass** on Times Square.

`scripts/wheeltest.mjs` drives each car in the real game loop (W/left/right/Shift/R and a
`vehicle.launch(6)` impulse) and checks every frame that the rendered wheel quaternion
equals the expected `base * steerY * spinX(wheelSpin * physicsR / visualR)` formula, that
front wheels steer and rear wheels do not, that the steering/yaw signs agree, that spin
is positive forward and negative in reverse, that spin × radius ≈ distance on a straight
run, and that the wheel centre stays fixed in car space through NOS, airborne/landing and
reset. Observed per-car results:

| Car | Pivots | Visual radius (m) | Straight spin/distance ratio | Left steer (front) | Right steer | NOS speed reached | Launch/landing drift | Reset drift |
|---|---:|---:|---:|---|---|---:|---:|---:|
| silver-lightning | 4 | 0.394 | 0.939 | +0.32 / +0.32 | −0.32 | 33 km/h | 0 | 0 |
| c63-dtm | 4 | 0.342 | 0.941 | +0.32 / +0.32 | −0.32 | 6 km/h | 0 | 0 |
| amg-gt3 | 4 | 0.344 | 0.933 | +0.32 / +0.32 | −0.32 | 69 km/h | 0 | 0 |
| amg-gt-black-series | 4 | 0.351 | 0.948 | +0.32 / +0.32 | −0.32 | 17 km/h | 0 | 0 |
| w17 | 4 | 0.269 (front) | 0.965 | +0.32 / +0.32 | −0.32 | 16 km/h | 0 | 0 |
| slk55 | 4 | 0.318 | 0.988 | +0.32 / +0.32 | −0.32 | 28 km/h | 0 | 0 |
| old-rusty | 4 | 0.341 | 0.963 | +0.32 / +0.32 | −0.32 | 54 km/h | 0 | 0 |
| stylized | 4 | 0.317 | 0.948 | +0.32 / +0.32 | −0.32 | 8 km/h | 0 | 0 |

(NOS km/h is the instantaneous speed at the sample midpoint; some cars were still
accelerating or blocked by the grid barrier. The quaternion-formula error was 0 rad in
all samples, and rear steering was 0 for all cars.)

Screenshots: `renders/GAME-54/` in the Captain artifacts.

## Notes / limitations

- Named-pivot cars' 0.93 arch-fit scale still has no effect because `attach()` preserves
  the child world transform; left as-is to avoid changing the visible wheel size.
- Old-rusty's tyres are fused into the single body mesh; only the wheel discs/hubs
  (the separable connected islands) rotate. This is the maximum possible without
  rebuilding that model's geometry.
- Capy automatic review could not run (org out of credits).

## Files

- `src/graphics/glbCars.ts` — component-based wheel pivot builder, pivot radii.
- `src/graphics/carMesh.ts` — per-wheel spin radius scaling.
- `scripts/wheeltest.mjs` — headless per-car wheel audit.
- `scripts/shot-wheels.mjs` — turning/NOS/close-up screenshots.
