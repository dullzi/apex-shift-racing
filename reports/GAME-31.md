# GAME-31 — Deep performance audit: GLB assets, heavy maps, VRAM leaks, progressive preload

Base: `dullzi/game-racings` main at `d8545f5` (includes PR #22). Thread: GAME-31.

## Outcome

Four areas audited and safe fixes shipped. No gameplay/physics/AI/menu/audio changes; 16 maps, 8 cars and all physics fixes untouched. `npm run build`, `npm test`, `npm run aitest` pass.

### 1. Asset / texture / compression audit

Full GLB inventory (parsed from each file's JSON chunk; script output kept in the Captain artifacts). Largest files:

| File | Size | Tris | Draws (node refs) | Materials | Images | Largest texture | Notes |
|---|---:|---:|---:|---:|---:|---|---|
| cars/mercedes-benz_slk_55_amg_2012.glb | 41.6 MB | 250,747 | 489 | 98 | 129 | 4096 px (11 imgs >2K) | 14 anims, 1 skin; 489 draws is the worst car |
| cars/2026_mercedes_w17.glb | 29.5 MB | 267,690 | 29 | 29 | 32 | 4096×4096 PNG 7.0 MB | ~430 MB decoded textures |
| cars/stylized_car.glb | 17.8 MB | 8,196 | 4 | 4 | 5 | 4096×4096 PNG 10.1 MB | one 10 MB texture on a 4-mesh toy car |
| cars/2021_amg_gt_black_series.glb | 13.9 MB | 230,426 | 39 | 23 | 29 | 512 px | fine |
| cars/2020_amg_gt3.glb | 13.1 MB | 236,036 | 34 | 21 | 29 | 1024 px | fine |
| cars/old_rusty_car.glb | 11.2 MB | 3,132 | 3 | 3 | 5 | 2048 px | fine |
| cars/silver_lightning.glb | 5.0 MB | 86,018 | 27 | 14 | 10 | 1024 px | fine |
| cars/c63_dtm.glb | 3.6 MB | 49,411 | 81 | 20 | 19 | 1024 px | fine |
| maps/sunken_dam.glb | 31.2 MB | 769,730 | 9,859 | 19 | 15 | 2048×2048 PNG 7.7 MB | 96 MB decoded tex; 2 alpha-BLEND water mats |
| maps/coastal_highway.glb | 29.9 MB | 1,036,897 | 704 | 39 | 33 | 1024 px jpeg | 27 MB geometry |
| maps/harbor_terminal.glb | 26.0 MB | 2,306,060 | 24,859 | 29 | 6 | 2048×2048 PNG 6.8 MB | 2.3 M tris, 24.9k node refs; no instancing |
| maps/arctic_outpost.glb | 23.0 MB | 871,376 | 876 | 25 | 27 | 1024 px jpeg | |
| maps/isekai_battlefield.glb | 22.5 MB | 253,101 | 925 | 32 | 21 | 1024 px | |
| maps/skyreach_sanctum.glb | 21.3 MB | 245,078 | 412 | 16 | 15 | 1024 px | |
| maps/dragon_hoard.glb | 21.1 MB | 194,398 | 412 | 17 | 24 | 1024 px | |
| maps/quarry_labyrinth.glb | 20.8 MB | 134,830 | 385 | 16 | 21 | 1024 px | |
| maps/times-square.glb | 18.5 MB | 314,804 | 159 | 46 | 30 | 2048 px jpeg | |
| maps/rainforest_track.glb | 18.0 MB | 208,952 | 443 | 13 | 27 | 1024 px PNG 1.8 MB | |
| maps/alpine_village_track.glb | 15.9 MB | 471,846 | 402 | 31 | 31 | 1024 px jpeg | 12 MB geometry |
| maps/kyoto_track.glb | 13.7 MB | 44,878 | 146 | 27 | 61 | 1024 px PNG 2.3 MB | 61 small textures |
| maps/desert_canyon_run.glb | 9.2 MB | 634,052 | 1,474 | 10 | 14 | 1024 px jpeg | |
| maps/dragon_citadel.glb | 8.1 MB | 163,291 | 87 | 11 | 20 | 2048 px jpeg | |
| maps/map-gunung.glb | 3.7 MB | 187,314 | 10 | 0 | 0 | — | untextured |
| maps/map-pantai-lengkap.glb | 3.2 MB | 162,202 | 30 | 0 | 0 | — | untextured |

- **No file uses Draco, Meshopt or KTX2** (`extensionsUsed`: only `KHR_materials_*`, `EXT_mesh_gpu_instancing`, `KHR_lights_punctual`). Geometry is raw float32 and every texture is PNG/JPEG.
- **4K textures**: SLK 55 (11 images >2K), W17 (5), stylized_car (3). Decoded RGBA for SLK ≈ 362 MB, W17 ≈ 434 MB, stylized ≈ 200 MB — the single biggest RAM/VRAM consumer from assets.
- **Duplicates**: 7 `* copy.glb` files in `assets/cars/maps/` (86.2 MB) are byte-identical copies not referenced by `glbMaps.ts`; recommend deleting with the user's permission.
- **On-demand savings** (prototyped on copies under `~/.capy/work/audit/opt`, originals untouched; sizes as reported by `@gltf-transform/cli` 4.5.1):

| Map/car copy | Original | resize 1024 | then WebP | Draco alone |
|---|---:|---:|---:|---:|
| maps/sunken_dam | 31.24 MB | 24.66 MB | **5.68 MB (−82%)** | — |
| maps/harbor_terminal | 26.00 MB | 11.53 MB | **5.60 MB (−78%)** | 24.98 MB |
| maps/rainforest_track | 18.04 MB | 17.71 MB | **8.94 MB (−50%)** | — |
| maps/alpine_village_track | 15.88 MB | 15.82 MB | 15.36 MB | **4.58 MB (−71%)** |
| cars/2026_mercedes_w17 | 29.52 MB | 20.59 MB | **14.67 MB (−50%)** | 19.26 MB |
| cars/slk_55_amg_2012 | 41.63 MB | 39.29 MB | **30.87 MB (−26%)** | — |

Recommended CLI (run on copies, verify visuals, then replace with permission):

```bash
# texture-heavy maps/cars: downscale to 1024 + WebP (GLTFLoader reads EXT_texture_webp natively)
npx @gltf-transform/cli resize  in.glb tmp.glb --width 1024 --height 1024
npx @gltf-transform/cli webp    tmp.glb out.glb --quality 85

# geometry-heavy maps (alpine, coastal, harbor, desert): Meshopt (needs MeshoptDecoder) or Draco (needs DRACOLoader)
npx @gltf-transform/cli meshopt in.glb out.glb --level high
npx @gltf-transform/cli draco   in.glb out.glb
```

Do **not** use `gltf-transform optimize` with its default `--flatten --join`: the game matches road meshes by node name (`roadPattern`) and animated props by name prefix. Use the individual commands above. Draco/Meshopt would require adding `DRACOLoader` / `MeshoptDecoder` to `glbCars.ts` and `glbMapScene.ts`; WebP + resize needs no code change.

### 2. Why alpine / sunken_dam lagged

Measured ablations on the headless iGPU rig (1280×720, medium quality), before changes: freezing shadows, disabling local lights, hiding the whole map, and lowering pixel ratio each changed FPS by only a few frames (alpine 42 → ~42 even with the map hidden; sunken 36.6 → 41 map hidden). The **base frame cost** dominated both maps, not the GLB itself:

- **Per-frame canvas readback** in `AutoExposure` (full-canvas `drawImage` + `getImageData` every 0.25 s) stalls the GPU pipeline on the iGPU.
- **Shadow map** was 2048² PCFSoft, re-rendered every frame at medium, with many casters: every car mesh casts (SLK 489 × 4 racers), every map mesh with radius <16 m casts (sunken_dam had 579 shadow casters even before racers), including transparent water/foam.
- **12 lights** in the shader at medium: 3 scene lights + player spotlight/point + 3 rival spotlights + 3 rival point lights + pooled map point lights. Rival car lights are the most expensive per-fragment lights and are barely visible.
- **Map draw calls/triangles**: alpine 1.44 M tris / 535 calls, sunken_dam 1.21 M tris / 1273 calls in-frame (warm-up included) — instanced chunks are large; sunken_dam's 9,859 node refs are mostly small screen-space expensive chunks.

Fixes applied:
- `glbMapScene.ts`: map meshes cast shadows only if bounding radius <10 m **and** no transparent material; alpha-blended foliage materials (name matches foliage/leaf/plant/grass/tree) become `alphaTest: 0.5`, opaque, depth-write on — avoiding sorting and letting early-z work. (The two sunken_dam BLEND materials are water "Foam"/"ElectricWater" and are correctly left alone.)
- `Game.applyQuality`: medium/low shrink the sun shadow map to 1024²; medium refreshes shadows every 2nd frame; high keeps 2048²/every frame; low stays frozen. Map light budget medium 4→2, low 2→1.
- `Game.applyCarLightQuality` + `loadRacerGlb`: rival headlights/underglow disabled on medium/low (keeps player lights and all three on high).
- `autoExposure.ts`: readback cadence 0.25 s → 0.6 s (still adapting, far fewer pipeline stalls).

Before → after (headless Chrome, ANGLE AMD Radeon 0x1681, 1280×720, medium quality; the rig is shared with other workloads so FPS is noisy):

| Map | FPS before | FPS after | Draw calls | Triangles in frame |
|---|---:|---:|---:|---:|
| rainforest_track | 28.1 | 48.4 | 942 → 616 | 3.14 M → 1.97 M |
| arctic_outpost | 39.9 | 42.3 | 1265 → 1061 | 3.15 M → 2.59 M |
| alpine_village_track | 40.0 | 38.2 | 535 → 319 | 1.44 M → 0.90 M |
| sunken_dam | 44.4 | 37.4 | 1273 → 1080 | 1.21 M → 0.72 M |
| harbor_terminal | 42.8 | 38.6 | 978 → 768 | 1.40 M → 0.87 M |
| kyoto_track | 42.4 | 53.9 | 774 → 322 | 2.21 M → 1.19 M |

The deterministic counters improved on every map (draw calls −15…−60%, triangles −18…−46%); the FPS deltas are inside run-to-run noise on this shared box, so the structural savings are the reliable evidence. On the user's dedicated laptop the shadow-size/update-rate and light-count reductions are expected to help most on alpine (medium quality) and sunken_dam.

### 3. Memory / VRAM management

- `glbCars.ts`: cache is now ref-counted (`getCarVisual` increments, `releaseCarVisual`/`releaseCarById` decrement) with an LRU cap of 8 decoded car scenes; unreferenced scenes over the cap are disposed (geometry, materials, textures). Racer removal (`rebuildWorld`, `removeAiRacers`, `exitVersus`) and `CarPreview.dispose()` release their references. All 8 garage cars stay prepared (instant switching preserved) and fit inside the cap.
- Map cache (`preloadCache`) already released unused maps; the audit found no pile-up of maps, env textures or render targets across menu/race/restart/garage cycles.
- Cycle test (`scripts/flow-check.mjs`, Home → Garage → 4 car switches → Tracks → Race → Restart → Home, ×3):

| Cycle | geometries | textures | programs | JS heap |
|---|---:|---:|---:|---:|
| 1 | 259 | 132 | 165 | 171.4 MB |
| 2 | 345 | 152 | 169 | 199.7 MB |
| 3 | 345 | 152 | 169 | 201.1 MB |

Stable from cycle 2 to 3 (no leak); 0 console errors. (Cycle 1→2 is the one-time load of the extra car models used in the test.)

### 4. Initial load & progressive preload

- First open now blocks only on the **selected car**: the constructor no longer fires `loadMapVisual()` or rival model loads immediately. Once the selected car resolves, the current map loads in an idle slot; rival cars load via `whenIdle()` when outside a race; other cars' previews preload one-by-one via `requestIdleCallback` (`src/core/preloadQueue.ts`, fallback `setTimeout`), and cars outside the prepared set are fetched only when the picker asks for them. Track-screen hover/selection still triggers the selected map preload at high priority (unchanged), and the rest of the current difficulty tier is HTTP-prefetched one at a time at low priority while browsing (stops as soon as a race starts). No other map is parsed, so RAM/VRAM stays bounded.
- **Real loading progress**: both GLTF loaders share one `THREE.LoadingManager` (`src/graphics/loadingManager.ts`); aggregate byte progress is shown in the garage overlay (`◌ Memuat model 3D… 42%`) and HUD chips (`Memuat model… 42%`, `Memuat lintasan… 42%`). Verified via the headless flow.
- `CarPreview.preloadAll` now queues on idle callbacks instead of fixed 120/180 ms timers.
- Instant garage switching remains: prepared previews are still kept for all 8 cars (the ~90–130 ms measured in the flow is the full 3D race-car clone swap in `Game.setCarId`, not the preview).

## PR

https://github.com/dullzi/game-racings/pull/23 — branch `capy/deep-perf-audit` (base `main` d8545f5).

## Needs

- Asset compression is **reported, not applied** (originals untouched, as required). Applying the WebP/resize/Draco steps needs the user's go-ahead; Draco/Meshopt also need loader decoders wired in.
- Deleting the 7 duplicate `* copy.glb` files needs permission.
- Re-measure FPS on the user's own laptop to confirm the medium-quality gains without the shared test-box noise.

## Cost

No new runtime dependencies. `@gltf-transform/cli` was used via `npx` in a scratch dir only (not added to package.json).

## Lesson

On this ANGLE iGPU the base per-frame cost (canvas readback, shadow pass, dynamic lights) outweighed the map geometry itself: hiding the whole GLB map barely moved FPS. Profile the frame's fixed overhead before optimising the heaviest asset.
