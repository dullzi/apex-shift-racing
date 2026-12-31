# GAME-35 — In-game car flicker / disappearing frames

## Root causes

1. **Frustum culling of car meshes.** GLB car meshes kept the default `frustumCulled = true`. Three skinned cars (SLK 55, AMG GT3, AMG GT Black Series) have skinned meshes whose culling sphere is computed once from the skeleton pose and can be wrong as wheels/bones move; regular sub-meshes of a car also popped out one by one at the screen edge. A 240-frame headless run on Harbor Terminal (SLK 55) recorded 1–12 meshes culled on an on-screen AI car (`Sentinel`) and 4–10 meshes culled on `Nova`/`Vortex` right at the NDC edge, while the car centre was still on screen — this is the visible "parts/car blink" symptom. The preview path (`carPreview.ts`) already disabled culling on skinned meshes; the race path did not.
2. **Near/far clipping ratio.** The race camera used `near = 0.08`, `far = 900` (ratio 11,250). With tall GLB maps the far plane is also too short for the horizon, and the tiny near plane wastes depth precision, which shows as Z-fighting shimmer on coplanar car glass/trim and road decals at speed.
3. **Transparent car materials writing depth.** Materials that were `transparent` but not `transmission` (glass, light lenses, decals) kept `depthWrite = true`, so they could fight the panel or the road behind them depending on draw order.
4. **Shadow bias too tight.** Directional shadow used `bias = -0.0004`, `normalBias = 0.02`, which on the car body/asphalt can leave acne stripes that shimmer as the light rig follows the player.

## Fixes

- `src/graphics/glbCars.ts`: all meshes in the cached GLB car template (and therefore every cloned player/AI visual) are created with `frustumCulled = false`; transparent materials now force `depthWrite = false`.
- `src/graphics/carMesh.ts`: procedural fallback car meshes also get `frustumCulled = false`.
- `src/graphics/cameraRig.ts`: race/versus camera clip planes changed from `(0.08, 900)` to `(0.25, 3000)`.
- `src/promo/PromoMode.ts`: promo camera clip planes moved to `(0.2, 2500)` for the same depth-ratio reason.
- `src/world/track.ts`: directional shadow `bias = -0.0006`, `normalBias = 0.035` (within the requested safe range; per-map shadow configs are not wired into `createSceneLights` in this build).

No changes to `glbMapScene.ts`, the renderer or preload were made, so this diff stays clear of GAME-31.

## Verification

- `npm run build` — passed.
- `npm test` — exit 0 (sim, track, surface, nitro, landing, glb physics, map tests).
- `npm run aitest` — exit 0.
- Headless Playwright (`scripts` under `.scratch/flicker-verify.mjs`, 800×450, 90 frames driving W after countdown) across:
  - Harbor Terminal + SLK 55: 90 frames, 0 hidden player frames, 0 culled car meshes (player or AI), 0 duplicates, camera near/far 0.25/3000.
  - Kyoto + SLK 55: same result, 0 hidden frames, 0 culled meshes.
  - Harbor Terminal + AMG GT3: 0 hidden frames, 0 culled meshes. The two `Car_amg-gt3` scene groups are the player and one AI rival legitimately sharing the same model (separate racers), not stacked duplicates.
- After screenshots: `.scratch/flicker/after-slk-harbor-after-frame{0,1,2}.png`, `after-slk-kyoto-*`, `after-amggt3-harbor-*`.
- Before run evidence: `.scratch/flicker/base-slk-harbor-frame{0..4}.png` and the 240-frame culling audit that reported 1–12 culled meshes per on-screen car.
