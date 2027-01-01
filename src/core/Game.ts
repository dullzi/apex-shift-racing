import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { Vehicle, NEUTRAL_INPUT, type VehicleInput } from '../vehicle/Vehicle';
import { VEHICLE_CONFIG } from '../vehicle/config';
import { clampVehicleToGround, type GroundProbeState } from '../vehicle/groundClamp';
import {
  buildTrackData,
  addTrackColliders,
  createSceneLights,
  progressAt,
  nearestSampleIndex,
  barrierOffsetAt,
  distanceToShortcut,
  roadHeightAt,
  CHECKPOINT_COUNT,
  type TrackData,
  type SceneLights,
} from '../world/track';
import { createCheckpoints, type CheckpointSystem } from '../world/checkpoints';
import { createNightEnvironmentTexture } from '../world/environment';
import { AutoExposure } from '../graphics/autoExposure';
import {
  GLB_MAP_ORDER,
  glbMapDef,
  glbMapTheme,
  applyGlbRoadMetrics,
  getGlbRoadSurface,
  getMapHazards,
  registerGlbHazardMeshes,
  type GlbMapDef,
  type MapAtmosphere,
} from '../world/glbMaps';
import { loadGlbMap, preloadGlbMap, type LoadedGlbMap } from '../world/glbMapScene';
import { computeGlbRoadMetrics } from '../world/glbRoad';
import { SurfaceRegistry, SURFACES } from '../world/surfaces';
import { HazardManager } from '../world/hazardPhysics';
import { createCarMesh, disposeCarMesh, updateCarVisual, type CarVisual } from '../graphics/carMesh';
import type { CarType } from '../graphics/carModels';
import { CHASSIS_FLOOR_MARGIN, preventVehicleClimb, sampleGroundHeightAt } from '../vehicle/groundClamp';
import { CAR_CONFIGS, CAR_CONFIG_BY_ID, getCarVisual, isCarCached, preloadAllCars, releaseCarVisual, visualBox } from '../graphics/glbCars';
import { scheduleIdle, whenIdle } from './preloadQueue';
import { trackTiers } from '../ui/trackTiers';
import { DriveEffects } from '../graphics/effects';
import { NosVfx } from '../graphics/nosVfx';
import { CameraRig, CAMERA_MODE_LABELS } from '../graphics/cameraRig';
import { SpeedFeel, speedFeelTarget } from '../graphics/speedFeel';
import { RaceState } from './raceState';
import { Input } from './input';
import { Controls } from './controls';
import { Hud, type RaceView, type RearCarInfo } from '../ui/hud';
import { AudioEngine } from '../audio/audio';
import { MenuAudio } from '../audio/menuAudio';
import { AiDriver, type AiStyle, type Difficulty } from '../ai/AiDriver';
import { measureBrakeDecel } from '../ai/braking';
import { computeRaceDistance, rankRacers, rubberBandFactor } from '../ai/standings';
import { GarageUI } from '../ui/garage';
import { CelebrationFx } from '../ui/celebration';
import { MenuFlow, saveBestLap, type LobbyState, type MenuScreen } from '../ui/menuFlow';
import { vehicleConfigForCar } from '../game/carPerformance';
import { PromoMode } from '../promo/PromoMode';

const FIXED_DT = 1 / 60;
const MAX_STEPS_PER_FRAME = 5;
const MAX_PIXEL_RATIO = 2;
const TOTAL_LAPS = 3;

export type QualityLevel = 'high' | 'medium' | 'low';
export type QualitySetting = 'auto' | QualityLevel;
const QUALITY_KEY = 'neon-apex:quality';
const QUALITY_ORDER: QualitySetting[] = ['auto', 'high', 'medium', 'low'];
const QUALITY_LABEL: Record<QualitySetting, string> = { auto: 'Otomatis', high: 'Tinggi', medium: 'Sedang', low: 'Rendah' };
const QUALITY_LEVELS: QualityLevel[] = ['low', 'medium', 'high'];

function loadQualitySetting(): QualitySetting {
  try {
    const saved = localStorage.getItem(QUALITY_KEY) as QualitySetting | null;
    return saved && QUALITY_ORDER.includes(saved) ? saved : 'auto';
  } catch {
    return 'auto';
  }
}

export type RaceMode = 'race' | 'timetrial';

interface AiSetup {
  name: string;
  style: AiStyle;
  color: number;
  seed: number;
}

/** One aggressive, one stable and one cautious rival (grid slots 0-2; the player starts last). */
export const AI_LINEUP: AiSetup[] = [
  { name: 'Vortex', style: 'aggressive', color: 0xff3355, seed: 1101 },
  { name: 'Nova', style: 'stable', color: 0x3ddc84, seed: 2202 },
  { name: 'Sentinel', style: 'cautious', color: 0xff9f1c, seed: 3303 },
];

const PLAYER_SLOT = 3;
/** Max height above the probed ground a car body may reach — keeps ramp jumps below the barrier tops. */
const MAX_CAR_ALTITUDE = 3.0;

function loadLobby(): LobbyState {
  const fallback: LobbyState = {
    carId: CAR_CONFIGS[0].id,
    trackId: GLB_MAP_ORDER[0],
    mode: 'race',
    difficulty: 'normal',
    rubberBand: true,
  };
  try {
    const raw = JSON.parse(localStorage.getItem('neonapex.lobby') || '{}');
    return {
      carId: CAR_CONFIGS.some((c) => c.id === raw.carId) ? raw.carId : fallback.carId,
      trackId: GLB_MAP_ORDER.includes(raw.trackId) ? raw.trackId : fallback.trackId,
      mode: raw.mode === 'timetrial' ? 'timetrial' : 'race',
      difficulty: raw.difficulty === 'easy' || raw.difficulty === 'hard' ? raw.difficulty : 'normal',
      rubberBand: raw.rubberBand !== false,
    };
  } catch {
    return fallback;
  }
}

function saveLobby(state: LobbyState) {
  try {
    localStorage.setItem('neonapex.lobby', JSON.stringify(state));
  } catch {
    /* storage unavailable */
  }
}

interface Racer {
  name: string;
  color: number;
  isPlayer: boolean;
  vehicle: Vehicle;
  race: RaceState;
  ai: AiDriver | null;
  visual: CarVisual;
  hintIndex: number;
  progressS: number;
  distance: number;
  braking: boolean;
  brakeLightsOn: boolean;
  prevPos: THREE.Vector3;
  curPos: THREE.Vector3;
  prevQuat: THREE.Quaternion;
  curQuat: THREE.Quaternion;
  renderPos: THREE.Vector3;
  renderQuat: THREE.Quaternion;
  forward: THREE.Vector3;
  lastFrameSpeed: number;
  /** Ground probe state (last valid ground height + latest hit) for this car. */
  ground: GroundProbeState;
  outOfBoundsTime: number;
}

export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  world: RAPIER.World;
  track: TrackData;
  checkpoints: CheckpointSystem;
  surfaces: SurfaceRegistry;
  private mapVisual: LoadedGlbMap | null = null;
  private mapLoadSeq = 0;
  race!: RaceState;
  vehicle!: Vehicle;
  readonly racers: Racer[] = [];
  mode: RaceMode = 'race';
  difficulty: Difficulty = 'normal';
  rubberBand = true;
  readonly brakeDecel: number;
  private carId: string = CAR_CONFIGS[0].id;
  private carLoadSeq = 0;
  private envTexture: THREE.Texture;
  private skyTexture: THREE.Texture | null = null;
  private mapId: string = GLB_MAP_ORDER[0];
  private garage!: GarageUI;
  private menu!: MenuFlow;
  screen: MenuScreen | 'race' = 'home';
  private menuTime = 0;
  private showcaseBox = new THREE.Box3();
  private showcaseVisual: CarVisual | null = null;
  /** Reusable player visual per car id so garage switching never re-clones or re-warms. */
  private carVisuals = new Map<string, CarVisual>();
  private showcaseBoxT = 2;
  versus = false;
  private player2: Racer | null = null;
  private cameraRig2: CameraRig | null = null;
  private versusDone = false;
  private p2LastSpeed = 0;
  private celebration: { t: number; duration: number; kind: 'solo-win' | 'solo-lose' | 'versus'; winner: Racer; versusWinner: 1 | 2; position: number } | null = null;
  private celebrationDone = false;
  private celebrationFx: CelebrationFx | null = null;
  readonly effects: DriveEffects;
  readonly nosVfx: NosVfx;
  readonly cameraRig: CameraRig;
  readonly controls = new Controls();
  readonly input = new Input(this.controls);
  readonly hud: Hud;
  readonly audio: AudioEngine;
  readonly menuAudio = new MenuAudio();
  readonly promo: PromoMode;
  private promoReturn: { screen: MenuScreen | 'race'; paused: boolean } | null = null;

  private player!: Racer;
  private order: number[] = [0];
  private carType: CarType = 'hypercar';
  private readonly lights: SceneLights;
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly speedFeel: SpeedFeel;
  private readonly autoExposure: AutoExposure;
  private readonly stepFrom = new THREE.Vector3();
  private readonly stepTo = new THREE.Vector3();

  private paused = false;
  home = false;
  private accumulator = 0;
  private lastTime = 0;
  private hazards: HazardManager | null = null;
  private hazardTime = 0;

  private fpsFrames = 0;
  private fpsTime = 0;
  private diagTime = 0;
  private qualitySetting: QualitySetting = loadQualitySetting();
  private quality: QualityLevel = 'high';
  private perfTime = 0;
  private perfFrames = 0;
  private perfGood = 0;
  private perfUpgradeAt = 0;
  private baseExposure = 0.95;
  private mapPreloadId = '';
  private mapVisualCache = new Map<string, LoadedGlbMap>();
  private builtMapId = '';
  private mapDebounce = 0;
  private mapLoadError = '';
  private mapVisualTask: Promise<void> = Promise.resolve();
  private raceReady = true;
  private raceStarting = false;
  /** True while shaders compile asynchronously; the render loop pauses so it never stalls. */
  private compiling = false;
  private compileDepth = 0;
  /** Marks the race-loading overlay as active so it is only updated from one flow. */
  private loadingOverlayTask = 0;
  private readonly pendingLoads = new Set<Promise<void>>();
  private warmed = new WeakSet<THREE.Object3D>();
  private shadowFrame = 0;
  private prefetching = false;
  private prefetchStop = false;
  private carBodySaved = new WeakMap<CarVisual, Map<THREE.Object3D, boolean>>();
  private contextLost = false;
  private pausedBeforeContextLoss = false;
  private lastFrameErrorAt = 0;
  private frameErrorCount = 0;

  constructor(canvas: HTMLCanvasElement) {
    const lobby = loadLobby();
    this.carId = lobby.carId;
    this.mapId = lobby.trackId;
    this.mode = lobby.mode as RaceMode;
    this.difficulty = lobby.difficulty as Difficulty;
    this.rubberBand = lobby.rubberBand;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    // 2x on a 1080p display means a 4K buffer (measured 41 FPS on this GPU); 1.5x keeps 60.
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    // PCFSoftShadowMap was removed in three r188 (it silently falls back to PCFShadowMap
    // on the first render); set the real type up front so shaders compile against it.
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.info.autoReset = false;

    const gl = this.renderer.getContext();
    const gpuInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const gpuName = String(gpuInfo ? gl.getParameter(gpuInfo.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x14162a);
    this.scene.fog = new THREE.FogExp2(0x151627, 0.0078);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const nightSky = createNightEnvironmentTexture(glbMapTheme(this.mapId));
    nightSky.mapping = THREE.EquirectangularReflectionMapping;
    this.envTexture = pmrem.fromEquirectangular(nightSky).texture;
    this.scene.environment = this.envTexture;
    this.scene.environmentIntensity = 0.6;
    this.scene.background = nightSky;
    pmrem.dispose();
    this.skyTexture = nightSky;

    this.lights = createSceneLights(this.scene);
    this.effects = new DriveEffects(this.scene);
    this.nosVfx = new NosVfx(this.scene);

    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = FIXED_DT;

    this.surfaces = new SurfaceRegistry();
    this.track = buildTrackData(this.mapId);
    addTrackColliders(this.world, this.track, this.surfaces, getGlbRoadSurface(this.mapId));
    this.hazards = new HazardManager(this.world, this.track.hazards, this.mapVisual);
    this.hazardTime = 0;
    this.checkpoints = createCheckpoints(this.track);
    this.mapVisualTask = this.loadMapVisual();

    this.brakeDecel = measureBrakeDecel(VEHICLE_CONFIG);

    const playerRace = new RaceState({ totalLaps: glbMapDef(this.mapId)?.laps ?? TOTAL_LAPS, checkpointCount: CHECKPOINT_COUNT });
    this.race = playerRace;
    this.player = this.createRacer('Kamu', 0xffffff, true, PLAYER_SLOT, playerRace, this.carId);
    this.racers.push(this.player);
    this.vehicle = this.player.vehicle;

    this.cameraRig = new CameraRig(window.innerWidth / window.innerHeight);
    this.scene.add(this.cameraRig.camera);
    // MSAA render target: EffectComposer's default target has no multisampling,
    // which drops the context's antialias and leaves neon lines stair-stepped.
    const msaaTarget = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    this.composer = new EffectComposer(this.renderer, msaaTarget);
    this.composer.addPass(new RenderPass(this.scene, this.cameraRig.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth * 0.6, window.innerHeight * 0.6), 0.24, 0.36, 1.0);
    this.composer.addPass(this.bloom);
    this.speedFeel = new SpeedFeel();
    this.composer.addPass(this.speedFeel.pass);
    this.composer.addPass(new OutputPass());
    this.composer.addPass(new SMAAPass());
    this.autoExposure = new AutoExposure(this.renderer);

    this.hud = new Hud(this.track);
    this.hud.initPauseRebind(this.controls, () => this.input.clear());
    this.audio = new AudioEngine();
    this.hud.setGpu(gpuName);
    this.hud.setCamera(CAMERA_MODE_LABELS[this.cameraRig.mode], this.cameraRig.mode);
    this.garage = new GarageUI();
    this.garage.onSelect = (id) => {
      void this.setCarId(id);
    };
    this.hud.setCarName(this.carHudLabel(this.carId));
    this.hud.setRetryHandler(() => this.restartRace());
    this.hud.setPauseHandlers({
      onResume: () => this.setPaused(false),
      onRestart: () => this.restartRace(),
      onHome: () => this.goHome(),
    });
    document.getElementById('pause-quality')?.addEventListener('click', () => this.cycleQuality());
    this.applyQuality(this.qualitySetting === 'auto' ? 'high' : this.qualitySetting);
    this.applyMapAtmosphere(glbMapTheme(this.mapId));
    this.trackLoad(this.setCarId(this.carId));
    this.trackLoad(preloadAllCars().catch(() => {}));

    this.spawnAiRacers();
    this.readAllTransforms(true);
    this.updateStandings();

    this.hud.setControlHints(this.controls.get('solo'));
    this.hud.setVersusKeys(this.controls.get('p1'), this.controls.get('p2'));
    this.controls.onChange = () => {
      this.hud.setControlHints(this.controls.get('solo'));
      this.hud.setVersusKeys(this.controls.get('p1'), this.controls.get('p2'));
    };
    this.menu = new MenuFlow(lobby, {
      onStart: () => this.startRaceFromMenu(),
      onStartVersus: (car1, car2) => {
        void this.startVersus(car1, car2);
      },
      onCar: (id) => {
        void this.setCarId(id);
        const idx = CAR_CONFIGS.findIndex((c) => c.id === id);
        this.menuAudio.setCar(Math.max(0, idx));
      },
      onTrack: (id) => this.setMap(id),
      onPreloadTrack: (id) => this.preloadMap(id),
      onScreen: (screen) => this.menuAudio.setScreen(screen),
      onUiSound: (kind) => {
        if (kind === 'tick') this.menuAudio.tick();
        else if (kind === 'back') this.menuAudio.back();
        else this.menuAudio.confirm();
      },
      onToggleAudio: () => this.toggleAudioMute(),
      onMode: (m) => this.setMode(m),
      onDifficulty: (d) => this.setDifficulty(d),
      onRubberBand: (on) => this.setRubberBand(on),
      onPromo: () => {
        void this.enterPromo();
      },
      onUiClick: () => {
        this.audio.uiClick();
        this.menuAudio.confirm();
      },
      onCaptureKey: () => this.input.clear(),
    }, this.controls);
    this.menuAudio.onMuteChange = (muted) => {
      const el = document.getElementById('audio-indicator');
      if (el) el.textContent = muted ? 'AUDIO: OFF' : 'AUDIO: ON';
    };
    this.menuAudio.setMuted(this.audio.muted);
    this.promo = new PromoMode(this.renderer);
    this.promo.onFinished = () => this.exitPromo();
    document.getElementById('res-home')?.addEventListener('click', () => this.goHome());
    window.addEventListener(
      'keydown',
      (e) => {
        if (!this.celebration) return;
        if (e.code === 'Enter' || e.code === 'Escape' || e.code === 'Space') {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.endCelebration();
        }
      },
      true,
    );
    document.getElementById('vs-sound')?.addEventListener('click', () => {
      this.toggleAudioMute();
    });
    document.getElementById('versus-retry')?.addEventListener('click', () => this.restartRace());
    document.getElementById('versus-home')?.addEventListener('click', () => this.goHome());
    document.getElementById('race-loading-retry')?.addEventListener('click', () => {
      if (this.screen === 'race') {
        this.raceStarting = false;
        this.mapVisualTask = this.loadMapVisual();
        void this.prepareAndStartRace();
      }
    });
    document.getElementById('race-loading-back')?.addEventListener('click', () => {
      this.loadingOverlayTask++;
      this.raceStarting = false;
      this.raceReady = true;
      this.hideRaceLoading();
      this.goHome();
    });
    this.enterMenu('home');
    this.audio.setPaused(true);

    window.addEventListener('resize', () => this.onResize());
    this.installContextHandlers();
  }

  private installContextHandlers() {
    const canvas = this.renderer.domElement;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.onContextLost();
    });
    canvas.addEventListener('webglcontextrestored', () => this.onContextRestored());
  }

  private onContextLost() {
    if (this.contextLost) return;
    this.contextLost = true;
    console.warn('Konteks WebGL hilang; game dijeda menunggu pemulihan');
    this.pausedBeforeContextLoss = this.paused;
    this.renderer.setAnimationLoop(null);
    if (this.screen === 'race' && !this.paused) this.setPaused(true);
    this.hud.flashNotice('Konteks grafis hilang — memulihkan…');
  }

  private onContextRestored() {
    this.contextLost = false;
    console.warn('Konteks WebGL dipulihkan');
    this.renderer.shadowMap.needsUpdate = true;
    this.lights.sun.shadow.needsUpdate = true;
    this.hud.flashNotice('Konteks grafis pulih');
    if (!this.pausedBeforeContextLoss && this.paused) this.setPaused(false);
    this.start();
  }

  private createRacer(name: string, color: number, isPlayer: boolean, slotIndex: number, race: RaceState, carId: string): Racer {
    const slot = this.track.grid[slotIndex];
    const vehicle = new Vehicle(
      this.world,
      { x: slot.pos.x, y: slot.pos.y, z: slot.pos.z, yaw: slot.yaw },
      vehicleConfigForCar(carId, VEHICLE_CONFIG),
      (handle) => this.surfaces.get(handle),
    );
    const visual = createCarMesh(this.carType, isPlayer ? undefined : color);
    this.scene.add(visual.group);
    this.nosVfx.ensure(visual);
    return {
      name,
      color,
      isPlayer,
      vehicle,
      race,
      ai: null,
      visual,
      hintIndex: nearestSampleIndex(this.track, slot.pos.x, slot.pos.z),
      progressS: 0,
      distance: 0,
      braking: false,
      brakeLightsOn: false,
      prevPos: new THREE.Vector3(),
      curPos: new THREE.Vector3(),
      prevQuat: new THREE.Quaternion(),
      curQuat: new THREE.Quaternion(),
      renderPos: new THREE.Vector3(),
      renderQuat: new THREE.Quaternion(),
      forward: new THREE.Vector3(0, 0, 1),
      lastFrameSpeed: 0,
      ground: { lastGroundY: slot.pos.y, groundY: slot.pos.y, hit: false },
      outOfBoundsTime: 0,
    };
  }

  /** AI rivals drive other cars from the roster (never the player's own model). */
  private aiCarId(index: number): string {
    const start = Math.max(0, CAR_CONFIGS.findIndex((c) => c.id === this.carId));
    const n = CAR_CONFIGS.length;
    let offset = 1 + index;
    if (start + offset >= n) offset += 1;
    return CAR_CONFIGS[(start + offset) % n].id;
  }

  private spawnAiRacers() {
    if (this.racers.length > 1) return;
    for (let i = 0; i < AI_LINEUP.length; i++) {
      const setup = AI_LINEUP[i];
      const race = new RaceState({ totalLaps: glbMapDef(this.mapId)?.laps ?? TOTAL_LAPS, checkpointCount: CHECKPOINT_COUNT });
      const carId = this.aiCarId(i);
      const racer = this.createRacer(setup.name, setup.color, false, i, race, carId);
      racer.ai = new AiDriver(
        racer.vehicle,
        this.track,
        race,
        { style: setup.style, difficulty: this.difficulty, seed: setup.seed },
        this.brakeDecel,
      );
      this.racers.push(racer);
      this.trackLoad(this.loadRacerGlb(racer, carId));
    }
  }

  private trackLoad(task: Promise<void>) {
    this.pendingLoads.add(task);
    void task.finally(() => this.pendingLoads.delete(task));
  }

  /**
   * Startup preparation driven by the boot loading screen: every garage car model and
   * the map scenes for the current tier are parsed, uploaded and cached up front so
   * the Garage and Pilih Trek screens switch instantly with no loading gate.
   */
  async bootPrepare(onProgress?: (done: number, total: number, label: string) => void): Promise<void> {
    const ids = CAR_CONFIGS.map((c) => c.id);
    const tierIds = [...new Set([this.mapId, ...(trackTiers()[this.difficulty] ?? GLB_MAP_ORDER)])].filter((id) => glbMapDef(id));
    const total = ids.length + tierIds.length;
    onProgress?.(0, total, 'model mobil');
    await this.menu.prepareGarageForBoot((done) => onProgress?.(Math.min(ids.length, done), total, 'model mobil'));
    let done = ids.length;
    onProgress?.(done, total, 'lintasan');
    for (const id of tierIds) {
      const def = glbMapDef(id);
      if (def) {
        try {
          await this.acquireMapVisual(def);
        } catch {
          // A failed map retries lazily when selected.
        }
      }
      done++;
      onProgress?.(done, total, 'lintasan');
    }
    onProgress?.(total, total, 'model mobil');
  }

  /**
   * Warm every garage car in the gameplay renderer behind the boot screen, once
   * the menu render loop is live so the exact on-screen shader state is compiled.
   */
  async warmGarageCars(onProgress?: (done: number, total: number) => void): Promise<void> {
    const ids = CAR_CONFIGS.map((c) => c.id);
    for (let pass = 0; pass < 6 && this.pendingLoads.size; pass++) {
      await Promise.allSettled([...this.pendingLoads]);
    }
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await this.prepareGameplayCars(ids, onProgress);
  }

  /**
   * Clone every selectable car into the gameplay scene cache and compile its
   * materials once in the gameplay renderer. Runs behind the boot loading screen.
   */
  private async prepareGameplayCars(ids: string[], onProgress?: (done: number, total: number) => void): Promise<void> {
    const total = ids.length;
    const steps = total + 1;
    for (let i = 0; i < ids.length; i++) {
      try {
        if (!this.carVisuals.has(ids[i])) {
          this.carVisuals.set(ids[i], await getCarVisual(ids[i]));
        }
      } catch {
        // A failed car falls back to its lazy load when selected.
      }
      onProgress?.(i + 1, steps);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    // Compile the selected showcase car (and the menu backdrop map) asynchronously so
    // the first home frame never stalls on shader linking. Race-time variants are
    // compiled in prepareAndStartRace. frameMenu renders straight to the canvas, so
    // warm the screen (null target) variant.
    // Match the exact menu scene state: rivals hidden (only the player's car lights
    // are live) and the map's pooled lights settled onto the showcase position.
    for (const r of this.racers) r.visual.group.visible = r.isPlayer && this.visualUsable(r.visual);
    if (this.mapVisual) {
      this.mapVisual.update(0.2, performance.now() / 1000, this.player.renderPos);
    }
    await this.compileGroupsAsync([this.scene], this.cameraRig.camera, true);
    // Render one menu frame behind the boot screen so any remaining shader variant is
    // linked before the loading bar reaches 100%, never after it.
    this.frameMenu(0.016);
    onProgress?.(steps, steps);
  }

  /** Render target the current quality path draws the scene into (null = canvas). */
  private sceneRenderTarget(): THREE.WebGLRenderTarget | null {
    return this.quality === 'high' ? this.composer.readBuffer : null;
  }

  /**
   * Compile the shader variants for the given objects (using the real scene's lights)
   * off the critical path. `compileAsync` uses KHR_parallel_shader_compile so linking
   * never blocks the main thread (the old synchronous render stalled for seconds and
   * froze the menu / the first race frame while audio kept playing).
   */
  private async compileGroupsAsync(groups: THREE.Object3D[], camera: THREE.Camera, screenTarget = false): Promise<void> {
    const list = groups.filter((g) => !!g);
    if (!list.length) return;
    this.holdCompile();
    const prev = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(screenTarget ? null : this.sceneRenderTarget());
    try {
      for (const group of list) {
        await this.renderer.compileAsync(group, camera, this.scene);
      }
    } catch (err) {
      console.warn('Kompilasi shader gagal', err);
    } finally {
      this.renderer.setRenderTarget(prev);
      this.releaseCompileHold();
    }
  }

  /** Keep the render loop paused while shaders compile (re-entrant). */
  private holdCompile(): void {
    this.compileDepth++;
    this.compiling = true;
  }

  private releaseCompileHold(): void {
    this.compileDepth = Math.max(0, this.compileDepth - 1);
    if (this.compileDepth === 0) this.compiling = false;
  }

  /**
   * Build a throwaway group holding one quad per post-processing pass material so the
   * regular scene compile picks them up with the exact race light state. Returns null
   * when the composer has no extra materials.
   */
  private createPostWarmGroup(): { group: THREE.Group; dispose: () => void } | null {
    const mats = new Set<THREE.Material>();
    const add = (v: unknown) => {
      if (!v) return;
      if (Array.isArray(v)) {
        for (const item of v) add(item);
      } else if (typeof v === 'object') {
        const m = v as THREE.Material & { isMaterial?: boolean; material?: THREE.Material };
        if (m.isMaterial) mats.add(m);
        else if (m.material) add(m.material);
      }
    };
    for (const pass of this.composer.passes as unknown as Array<Record<string, unknown>>) {
      add(pass.material);
      add(pass.materialHighPassFilter);
      add(pass.separableBlurMaterials);
      add(pass.compositeMaterial);
      add(pass.blendMaterial);
      add(pass._materialEdges);
      add(pass._materialWeights);
      add(pass._materialBlend);
      add(pass._fsQuad);
    }
    if (!mats.size) return null;
    const group = new THREE.Group();
    const geometry = new THREE.PlaneGeometry(1, 1);
    for (const mat of mats) group.add(new THREE.Mesh(geometry, mat));
    return {
      group,
      dispose: () => {
        group.removeFromParent();
        geometry.dispose();
      },
    };
  }

  /** Resolves once the first car, rivals and map finish loading (or fail). */
  async waitForAssets(): Promise<void> {
    for (let pass = 0; pass < 6 && this.pendingLoads.size; pass++) {
      await Promise.allSettled([...this.pendingLoads]);
    }
    if (this.menu) await Promise.allSettled([this.menu.waitForGarageReady()]);
  }

  private async loadRacerGlb(racer: Racer, carId: string) {
    try {
      // Outside a race the rivals are hidden, so let the selected car load first.
      if (this.screen !== 'race') await whenIdle();
      const visual = await getCarVisual(carId);
      if (!this.racers.includes(racer)) return;
      this.scene.remove(racer.visual.group);
      this.nosVfx.release(racer.visual);
      disposeCarMesh(racer.visual);
      if (!racer.isPlayer && this.quality !== 'high') {
        visual.headlight.intensity = 0;
        visual.underglow.intensity = 0;
      }
      racer.visual = visual;
      this.scene.add(visual.group);
      this.nosVfx.ensure(visual);
      this.scene.environment = this.envTexture;
      if (this.screen !== 'race') this.warmUpRacers();
    } catch (err) {
      racer.visual.fallback = true;
      this.setCarVisible(racer.visual, true);
      console.error(`Gagal memuat model rival ${carId}`, err);
    }
  }

  private removeAiRacers() {
    if (this.racers.length <= 1) return;
    for (const racer of this.racers.slice(1)) {
      this.scene.remove(racer.visual.group);
      this.nosVfx.release(racer.visual);
      disposeCarMesh(racer.visual);
      releaseCarVisual(racer.visual);
      this.world.removeRigidBody(racer.vehicle.body);
    }
    this.racers.length = 1;
  }

  private readAllTransforms(snap = false) {
    for (const r of this.racers) {
      this.readRacerTransform(r);
      if (snap) {
        r.prevPos.copy(r.curPos);
        r.prevQuat.copy(r.curQuat);
        r.renderPos.copy(r.curPos);
        r.renderQuat.copy(r.curQuat);
      }
    }
  }

  private readRacerTransform(r: Racer) {
    const t = r.vehicle.body.translation();
    const q = r.vehicle.body.rotation();
    r.curPos.set(t.x, t.y, t.z);
    r.curQuat.set(q.x, q.y, q.z, q.w);
  }

  start() {
    this.lastTime = performance.now();
    this.renderer.setAnimationLoop((now) => this.frame(now));
  }

  /**
   * Called as the boot screen lifts: always land on the home screen and only then
   * enable menu input, so a key buffered during loading can never skip to the garage.
   */
  finishBoot() {
    this.enterMenu('home');
    document.body.classList.add('boot-done');
  }

  private onResize() {
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.composer.setSize(window.innerWidth, window.innerHeight);
    this.cameraRig.resize(window.innerWidth / window.innerHeight);
    this.cameraRig2?.resize(window.innerWidth / 2 / window.innerHeight);
  }

  private persistLobby() {
    const state: LobbyState = {
      carId: this.carId,
      trackId: this.mapId,
      mode: this.mode,
      difficulty: this.difficulty,
      rubberBand: this.rubberBand,
    };
    saveLobby(state);
    this.menu?.setState(state);
  }

  setMode(mode: RaceMode) {
    if (mode === this.mode) return;
    this.mode = mode;
    if (mode === 'race') this.spawnAiRacers();
    else this.removeAiRacers();
    this.refreshPauseMeta();
    this.persistLobby();
    if (this.screen === 'race') this.restartRace();
  }

  setDifficulty(difficulty: Difficulty) {
    if (difficulty === this.difficulty) return;
    this.difficulty = difficulty;
    for (const r of this.racers) r.ai?.setDifficulty(difficulty);
    this.refreshPauseMeta();
    this.hud.setResultsNote(`Kesulitan ${difficulty === 'easy' ? 'Mudah' : difficulty === 'normal' ? 'Normal' : 'Sulit'} · balapan dimulai ulang`);
    this.persistLobby();
    if (this.screen === 'race') this.restartRace();
  }

  setRubberBand(on: boolean) {
    this.rubberBand = on;
    this.refreshPauseMeta();
    this.persistLobby();
  }

  private refreshPauseMeta() {
    const mode = this.mode === 'race' ? 'Balapan' : 'Time Trial';
    const diff = this.difficulty === 'easy' ? 'Mudah' : this.difficulty === 'normal' ? 'Normal' : 'Sulit';
    const track = glbMapTheme(this.mapId).label;
    this.hud.setPauseMeta(this.mode === 'timetrial' ? `${mode} · ${track}` : `${mode} · ${diff} · ${track}`);
    this.hud.setPositionVisible(this.mode === 'race');
  }

  private setPaused(paused: boolean) {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) this.hud.setPauseRebindSchemes(this.versus ? ['p1', 'p2'] : ['solo']);
    this.hud.setPaused(paused);
    this.audio.setPaused(paused);
    this.audio.uiClick();
    if (!paused) this.lastTime = performance.now();
    this.accumulator = 0;
  }

  private exitVersus() {
    if (!this.versus) return;
    this.versus = false;
    this.versusDone = false;
    this.audio.setVersus(false);
    if (this.player2) {
      this.scene.remove(this.player2.visual.group);
      this.nosVfx.release(this.player2.visual);
      disposeCarMesh(this.player2.visual);
      releaseCarVisual(this.player2.visual);
      this.world.removeRigidBody(this.player2.vehicle.body);
      const idx = this.racers.indexOf(this.player2);
      if (idx >= 0) this.racers.splice(idx, 1);
      this.player2 = null;
    }
    document.getElementById('versus-hud')?.classList.add('hidden');
    document.getElementById('versus-result')?.classList.add('hidden');
    document.getElementById('hud')?.classList.remove('versus-on');
    if (this.screen !== 'race' || !this.menu) this.cameraRig.resize(window.innerWidth / window.innerHeight);
  }

  private enterMenu(screen: MenuScreen) {
    this.menuAudio.enterMenu();
    this.menuAudio.setScreen(screen);
    this.exitVersus();
    this.prefetchStop = false;
    this.screen = screen;
    this.home = true;
    this.paused = false;
    this.menuTime = 0;
    this.hud.setPaused(false);
    document.getElementById('hud')?.classList.add('menu-open');
    this.menu.setState({
      carId: this.carId,
      trackId: this.mapId,
      mode: this.mode,
      difficulty: this.difficulty,
      rubberBand: this.rubberBand,
    });
    this.menu.show(screen);
    this.menu.setHidden(false);
    this.audio.setPaused(true);
    this.applyMenuRender();
    for (const r of this.racers) this.setCarVisible(r.visual, r.isPlayer && this.visualUsable(r.visual));
  }

  private visualUsable(visual: CarVisual): boolean {
    return !visual.placeholder || !!visual.fallback;
  }

  /**
   * Hide/show a car's meshes without toggling the group itself: the group holds
   * its headlight + underglow, and removing those lights from the scene changes
   * the light count, forcing three.js to recompile every material.
   */
  private setCarVisible(visual: CarVisual, visible: boolean) {
    const group = visual.group;
    group.visible = true;
    if (visible) {
      const saved = this.carBodySaved.get(visual);
      if (saved) {
        for (const [o, v] of saved) o.visible = v;
        this.carBodySaved.delete(visual);
      }
      return;
    }
    if (this.carBodySaved.has(visual)) return;
    const saved = new Map<THREE.Object3D, boolean>();
    group.traverse((o) => {
      if (o === group || (o as THREE.Light).isLight) return;
      saved.set(o, o.visible);
      o.visible = false;
    });
    this.carBodySaved.set(visual, saved);
  }

  /** Menus render the light direct path so the turntable stays at 60 FPS. */
  private applyMenuRender() {
    const pr = Math.min(window.devicePixelRatio || 1, 1);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.autoUpdate = false;
    this.mapVisual?.setLightBudget(4);
    this.autoExposure.setBase(this.baseExposure);
  }

  private restoreRaceRender() {
    this.applyQuality(this.qualitySetting === 'auto' ? this.quality : this.qualitySetting);
    this.autoExposure.setBase(this.baseExposure);
  }

  private goHome() {
    this.enterMenu('home');
  }

  private startRaceFromMenu() {
    if (this.screen === 'race' || this.raceStarting) return;
    this.exitVersus();
    this.screen = 'race';
    this.home = false;
    this.prefetchStop = true;
    this.menu.setHidden(true);
    this.menuAudio.startRace();
    document.getElementById('hud')?.classList.remove('menu-open');
    this.restoreRaceRender();
    this.audio.setPaused(false);
    for (const r of this.racers) this.setCarVisible(r.visual, this.visualUsable(r.visual));
    this.refreshPauseMeta();
    this.raceReady = false;
    this.restartRace();
    this.lastTime = performance.now();
    void this.prepareAndStartRace();
  }

  /**
   * Show a clear loading state while the GLB map, cars and shaders finish, and only
   * start the countdown once the scene has rendered at least one real race frame.
   */
  private async prepareAndStartRace() {
    if (this.raceStarting) return;
    this.raceStarting = true;
    this.raceReady = false;
    // Pause the render loop while the race scene loads and compiles: rendering it before
    // its shaders are ready is what froze the first race frame while audio kept going.
    this.holdCompile();
    const task = ++this.loadingOverlayTask;
    const def = glbMapDef(this.mapId);
    const mapName = def?.name ?? this.mapId;
    const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    try {
      this.setRaceLoading('Menyiapkan balapan', `Memuat lintasan ${mapName}…`, 10, task);
      await nextFrame();
      this.setRaceLoading('Menyiapkan balapan', 'Menyusun lintasan & lawan…', 25, task);
      await nextFrame();
      this.ensureRaceWorld();
      if (!this.mapVisual || this.mapVisual.id !== this.mapId) {
        this.mapLoadError = '';
        await Promise.race([this.mapVisualTask, new Promise<void>((resolve) => setTimeout(resolve, 20000))]);
      }
      if (this.mapLoadError) throw new Error(this.mapLoadError);
      if (!this.mapVisual || this.mapVisual.id !== this.mapId) {
        throw new Error(`Lintasan ${mapName} gagal dimuat. Periksa koneksi lalu coba lagi.`);
      }
      this.setRaceLoading('Menyiapkan balapan', 'Memuat model mobil…', 55, task);
      await Promise.race([this.waitForAssets(), new Promise<void>((resolve) => setTimeout(resolve, 12000))]);
      this.setRaceLoading('Menyiapkan balapan', 'Menyusun lintasan & kompilasi shader…', 80, task);
      // Reset onto the grid after the map's own world rebuild has finished.
      this.raceReady = false;
      this.restartRace();
      this.cameraRig.snap();
      await nextFrame();
      await nextFrame();
      if (task !== this.loadingOverlayTask) {
        this.releaseCompileHold();
        return;
      }
      this.setRaceLoading('Menyiapkan balapan', 'Mengompilasi shader…', 90, task);
      // Settle the map's pooled street lights on the grid position and make sure every
      // racer (with its headlights) is in the scene, so the compiled programs match the
      // exact light set the race frame will render with.
      for (const r of this.racers) {
        if (!r.visual.group.parent) this.scene.add(r.visual.group);
        r.visual.group.visible = true;
      }
      this.mapVisual?.update(0.2, performance.now() / 1000, this.player.renderPos);
      const postWarm = this.createPostWarmGroup();
      if (postWarm) this.scene.add(postWarm.group);
      // The cockpit interior is built in camera space and normally hidden, so its
      // materials would only link on the first C press mid-race (multi-second freeze).
      // Show it while compiling here so every camera mode's shaders are ready up front.
      const cockpitGroups = [this.cameraRig, this.cameraRig2]
        .filter((rig): rig is CameraRig => !!rig)
        .map((rig) => rig.cockpit.group);
      for (const group of cockpitGroups) group.visible = true;
      try {
        await Promise.race([
          (async () => {
            await this.compileGroupsAsync([this.scene], this.cameraRig.camera);
            // The final output pass draws to the canvas (tone mapping + sRGB) while the
            // intermediate passes draw into a render target: compile both variants.
            if (postWarm && this.quality === 'high') {
              await this.compileGroupsAsync([postWarm.group], this.cameraRig.camera, true);
            }
          })(),
          new Promise<void>((resolve) => setTimeout(resolve, 25000)),
        ]);
      } finally {
        for (const group of cockpitGroups) group.visible = false;
      }
      postWarm?.dispose();
      if (task !== this.loadingOverlayTask) {
        this.releaseCompileHold();
        return;
      }
      this.setRaceLoading('Menyiapkan balapan', 'Siap!', 100, task);
      await nextFrame();
      if (task !== this.loadingOverlayTask) {
        this.releaseCompileHold();
        return;
      }
      this.raceStarting = false;
      this.raceReady = true;
      this.releaseCompileHold();
      this.hideRaceLoading();
      this.accumulator = 0;
      this.lastTime = performance.now();
    } catch (err) {
      if (task !== this.loadingOverlayTask) return;
      this.releaseCompileHold();
      this.raceStarting = false;
      this.raceReady = false;
      console.error('Gagal memulai balapan', err);
      const message = err instanceof Error ? err.message : String(err);
      this.showRaceLoadingError(`Gagal menyiapkan balapan: ${message}`);
    }
  }

  private setRaceLoading(title: string, step: string, pct: number, task: number) {
    if (task !== this.loadingOverlayTask) return;
    const root = document.getElementById('race-loading');
    if (!root) return;
    root.classList.remove('hidden');
    root.classList.remove('failed');
    const t = document.getElementById('race-loading-title');
    const s = document.getElementById('race-loading-step');
    const f = document.getElementById('race-loading-fill');
    const p = document.getElementById('race-loading-pct');
    const err = document.getElementById('race-loading-error');
    const actions = document.getElementById('race-loading-actions');
    if (t) t.textContent = title;
    if (s) s.textContent = step;
    if (f) f.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    if (p) p.textContent = `${Math.round(Math.max(0, Math.min(100, pct)))}%`;
    err?.classList.add('hidden');
    actions?.classList.add('hidden');
  }

  private showRaceLoadingError(message: string) {
    const root = document.getElementById('race-loading');
    if (!root) return;
    root.classList.remove('hidden');
    root.classList.add('failed');
    const t = document.getElementById('race-loading-title');
    const s = document.getElementById('race-loading-step');
    const err = document.getElementById('race-loading-error');
    const actions = document.getElementById('race-loading-actions');
    if (t) t.textContent = 'Balapan belum bisa dimulai';
    if (s) s.textContent = 'Aset lintasan atau mobil tidak selesai dimuat.';
    if (err) {
      err.textContent = message;
      err.classList.remove('hidden');
    }
    actions?.classList.remove('hidden');
  }

  private hideRaceLoading() {
    document.getElementById('race-loading')?.classList.add('hidden');
  }

  /** Local 2-player split-screen: P1 (WASD) vs P2 (Arrows), no AI. */
  async startVersus(car1: string, car2: string) {
    if (this.screen === 'race') return;
    this.exitVersus();
    this.screen = 'race';
    this.home = false;
    this.menu.setHidden(true);
    this.menuAudio.startRace();
    const task = ++this.loadingOverlayTask;
    this.raceReady = false;
    this.setRaceLoading('Menyiapkan 1 VS 1', 'Menyusun lintasan & mobil…', 40, task);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    this.ensureRaceWorld();
    document.getElementById('hud')?.classList.add('menu-open');
    document.getElementById('hud')?.classList.add('versus-on');
    document.getElementById('versus-hud')?.classList.remove('hidden');
    document.getElementById('versus-result')?.classList.add('hidden');
    document.getElementById('vs-p1-car')!.textContent = CAR_CONFIG_BY_ID[car1]?.name ?? car1;
    document.getElementById('vs-p2-car')!.textContent = CAR_CONFIG_BY_ID[car2]?.name ?? car2;
    this.restoreRaceRender();
    this.audio.setVersus(true);
    this.audio.setPaused(false);
    this.hud.setMuted(this.audio.muted);
    if (this.racers.length > 1) this.removeAiRacers();
    this.versus = true;
    this.versusDone = false;
    void this.setCarId(car1);

    if (!this.cameraRig2) {
      this.cameraRig2 = new CameraRig(window.innerWidth / 2 / window.innerHeight);
      this.scene.add(this.cameraRig2.camera);
    }
    const laps = glbMapDef(this.mapId)?.laps ?? TOTAL_LAPS;
    const race2 = new RaceState({ totalLaps: laps, checkpointCount: CHECKPOINT_COUNT });
    const p2 = this.createRacer('P2', 0xff5a1f, false, 2, race2, car2);
    this.player2 = p2;
    this.racers.push(p2);
    void this.loadRacerGlb(p2, car2);
    for (const r of this.racers) this.setCarVisible(r.visual, this.visualUsable(r.visual));
    this.restartRace();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    if (task === this.loadingOverlayTask) {
      this.hideRaceLoading();
      this.raceReady = true;
    }
    this.lastTime = performance.now();
    this.accumulator = 0;
    this.maximizeCameraRig();
  }

  private maximizeCameraRig() {
    this.cameraRig.resize(window.innerWidth / 2 / window.innerHeight);
  }

  private startCelebration(kind: 'solo-win' | 'solo-lose' | 'versus', winner: Racer, versusWinner: 1 | 2 = 1, position = 1) {
    if (this.celebration) return;
    this.celebrationDone = true;
    const duration = kind === 'solo-lose' ? 2.8 : 5;
    this.celebration = { t: 0, duration, kind, winner, versusWinner, position };
    const set = (id: string, text: string) => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };
    if (kind === 'versus') {
      set('cel-kicker', '1 VS 1 · FINISH');
      set('cel-title', `P${versusWinner} WINS`);
      set('cel-sub', `${winner.name} · MENANG`);
    } else if (kind === 'solo-win') {
      set('cel-kicker', 'FINISH');
      set('cel-title', 'JUARA 1');
      set('cel-sub', `${winner.name} · FINISH`);
    } else {
      set('cel-kicker', 'FINISH');
      set('cel-title', `POSISI ${position}`);
      set('cel-sub', `${winner.name} · SELESAI`);
    }
    const banner = document.querySelector<HTMLElement>('.celebration-banner');
    if (banner) {
      banner.style.animation = 'none';
      void banner.offsetWidth;
      banner.style.animation = '';
    }
    document.getElementById('celebration')?.classList.remove('hidden');
    document.getElementById('hud')?.classList.add('cel-on');
    document.getElementById('versus-hud')?.classList.add('cel-on');
    this.hud.setResultsSuppressed(true);
    if (!this.celebrationFx) {
      const canvas = document.getElementById('celebration-canvas') as HTMLCanvasElement | null;
      if (canvas) this.celebrationFx = new CelebrationFx(canvas);
    }
    this.celebrationFx?.start(kind !== 'solo-lose');
  }

  private endCelebration(showResults = true) {
    if (!this.celebration) return;
    const c = this.celebration;
    this.celebration = null;
    this.celebrationFx?.stop();
    document.getElementById('celebration')?.classList.add('hidden');
    document.getElementById('hud')?.classList.remove('cel-on');
    document.getElementById('versus-hud')?.classList.remove('cel-on');
    this.hud.setResultsSuppressed(false);
    if (showResults && c.kind === 'versus') {
      document.getElementById('versus-result')?.classList.remove('hidden');
    }
  }

  private updateCelebration(dt: number) {
    if (!this.celebration) return;
    this.celebration.t += dt;
    if (this.celebration.t >= this.celebration.duration) this.endCelebration();
  }

  private updateCelebrationCamera(dt: number) {
    if (!this.celebration) return;
    const r = this.celebration.winner;
    const p = r.renderPos;
    const t = this.celebration.t;
    const fadeIn = Math.min(1, t / 1.1);
    const ease = fadeIn * fadeIn * (3 - 2 * fadeIn);
    const crowd = r.forward;
    const angle = 0.7 + t * 0.42;
    const radius = 7.2 - ease * 1.2;
    const cam = this.cameraRig.camera;
    const wx = p.x + Math.sin(angle) * radius + crowd.x * 0.8;
    const wz = p.z + Math.cos(angle) * radius + crowd.z * 0.8;
    const wy = p.y + 1.5 + Math.sin(t * 0.55) * 0.35;
    cam.position.set(wx, wy, wz);
    cam.lookAt(p.x, p.y + 0.55, p.z);
    cam.fov = 42 + Math.sin(t * 0.4) * 2;
    cam.updateProjectionMatrix();
    void dt;
  }

  private restartRace() {
    this.endCelebration(false);
    this.celebrationDone = false;
    this.hud.hideResults();
    this.versusDone = false;
    this.p2LastSpeed = 0;
    document.getElementById('versus-result')?.classList.add('hidden');
    this.audio.resetEvents();
    for (let i = 0; i < this.racers.length; i++) {
      const r = this.racers[i];
      r.race.reset();
      const slot = this.track.grid[r.isPlayer ? PLAYER_SLOT : i - 1];
      r.vehicle.reset(slot.pos.x, slot.pos.y, slot.pos.z, slot.yaw);
      r.ground.lastGroundY = slot.pos.y;
      r.ground.groundY = slot.pos.y;
      r.ground.hit = false;
      r.hintIndex = nearestSampleIndex(this.track, slot.pos.x, slot.pos.z);
      r.braking = false;
      r.brakeLightsOn = false;
      r.lastFrameSpeed = 0;
      r.ai?.reset();
    }
    this.afterTeleport();
    this.hud.setResultsNote('');
    if (this.paused) this.setPaused(false);
  }

  /** Place a racer on the road at their last checkpoint, velocity zeroed and ground state fresh. */
  private respawnRacerAtCheckpoint(r: Racer): void {
    const cp = this.track.checkpoints[r.race.lastCheckpoint];
    const expectedY = roadHeightAt(this.track, cp.s);
    const groundY = sampleGroundHeightAt(this.world, r.vehicle.body, cp.pos.x, cp.pos.z, expectedY, this.surfaces);
    const yaw = Math.atan2(cp.tangent.x, cp.tangent.z);
    r.vehicle.reset(cp.pos.x, groundY + 0.75, cp.pos.z, yaw);
    r.ground.lastGroundY = groundY;
    r.ground.groundY = groundY;
    r.ground.hit = true;
    r.race.wrongWay = false;
    r.race.wrongWayTimer = 0;
  }

  private resetToCheckpoint() {
    this.respawnRacerAtCheckpoint(this.player);
    this.afterTeleport();
  }

  /** Put one racer back on their last checkpoint without touching lap progress or the other player. */
  private resetRacerToCheckpoint(r: Racer) {
    this.respawnRacerAtCheckpoint(r);
    r.outOfBoundsTime = 0;
    this.readAllTransforms(true);
    if (r === this.player) {
      this.cameraRig.snap();
    } else {
      this.cameraRig2?.snap();
    }
    this.accumulator = 0;
    r.braking = false;
    r.brakeLightsOn = false;
    r.hintIndex = nearestSampleIndex(this.track, r.curPos.x, r.curPos.z);
    this.updateStandings();
  }

  private afterTeleport() {
    this.readAllTransforms(true);
    this.cameraRig.snap();
    this.accumulator = 0;
    this.player.braking = false;
    this.player.brakeLightsOn = false;
    this.player.hintIndex = nearestSampleIndex(this.track, this.player.curPos.x, this.player.curPos.z);
    this.updateStandings();
  }

  private toggleAudioMute() {
    this.audio.toggleMute();
    this.menuAudio.setMuted(this.audio.muted);
    this.hud.setMuted(this.audio.muted);
  }

  private handleHotkeys() {
    if (!document.body.classList.contains('boot-done')) return;
    if (this.promo.busy) {
      if (this.input.wasPressed('KeyP') || this.input.wasPressed('Escape')) {
        this.exitPromo();
      } else if (this.input.wasPressed('KeyR')) {
        this.promo.toggleRecording();
      }
      return;
    }
    if (this.input.wasPressed('KeyP')) {
      void this.enterPromo();
      return;
    }
    if (this.screen !== 'race') {
      if (this.input.wasPressed('KeyM')) {
        this.toggleAudioMute();
      }
      return;
    }
    if (this.input.wasPressed('F3')) this.hud.toggleDiagnostics();
    if (this.home) return;
    if (this.versus) {
      if (this.input.actionPressed('p1', 'camera')) {
        this.cameraRig.cycle();
        this.hud.setCamera(CAMERA_MODE_LABELS[this.cameraRig.mode], this.cameraRig.mode);
        this.audio.uiClick();
      }
      if (this.input.actionPressed('p2', 'camera')) {
        this.cameraRig2?.cycle();
        this.audio.uiClick();
      }
    } else if (this.input.actionPressed('solo', 'camera')) {
      this.cameraRig.cycle();
      this.hud.setCamera(CAMERA_MODE_LABELS[this.cameraRig.mode], this.cameraRig.mode);
      this.audio.uiClick();
    }
    if (this.input.wasPressed('KeyM')) {
      this.toggleAudioMute();
    }
    if (this.versus) {
      if (this.input.actionPressed('p1', 'reset') && this.player2 && !this.race.finished) {
        this.resetRacerToCheckpoint(this.player);
        this.audio.uiClick();
      }
      if (this.input.actionPressed('p2', 'reset') && this.player2 && !this.player2.race.finished) {
        this.resetRacerToCheckpoint(this.player2);
        this.audio.uiClick();
      }
    } else if (this.input.actionPressed('solo', 'reset')) {
      if (this.race.finished) this.restartRace();
      else this.resetToCheckpoint();
      this.audio.uiClick();
    }
    if (this.input.wasPressed('Escape')) this.setPaused(!this.paused);
    if (this.input.wasPressed('F3')) this.hud.toggleDiagnostics();
    if (this.input.wasPressed('KeyN')) {
      const next = GLB_MAP_ORDER[(GLB_MAP_ORDER.indexOf(this.mapId) + 1) % GLB_MAP_ORDER.length];
      this.setMap(next);
    }
  }

  /** Enter the cinematic promo trailer: hides the game HUD and runs 5 scripted shots. */
  async enterPromo() {
    if (this.promoReturn || this.promo.busy) return;
    this.promoReturn = { screen: this.screen, paused: this.paused };
    if (this.screen === 'race') {
      this.paused = true;
      this.hud.setPaused(false);
      this.audio.setPaused(true);
    }
    this.menu?.setHidden(true);
    document.getElementById('versus-hud')?.classList.add('hidden');
    document.getElementById('hud')?.classList.add('menu-open');
    this.audio.uiClick();
    await this.promo.start();
  }

  /** Leave promo mode and restore whichever menu/race state was active before. */
  private exitPromo() {
    if (!this.promoReturn) return;
    const ret = this.promoReturn;
    this.promoReturn = null;
    this.promo.stop();
    if (ret.screen === 'race' && this.screen === 'race') {
      this.paused = false;
      this.hud.setPaused(false);
      document.getElementById('hud')?.classList.remove('menu-open');
      if (this.versus) document.getElementById('versus-hud')?.classList.remove('hidden');
      this.audio.setPaused(false);
      this.lastTime = performance.now();
      this.accumulator = 0;
      this.cameraRig.snap();
    } else {
      this.enterMenu(ret.screen === 'race' ? 'home' : ret.screen);
    }
  }

  /** Rebuild the player's physics body so the chosen car's stats take effect. */
  private recreatePlayerVehicle(carId: string) {
    const slot = this.track.grid[PLAYER_SLOT];
    this.world.removeRigidBody(this.player.vehicle.body);
    this.player.vehicle = new Vehicle(
      this.world,
      { x: slot.pos.x, y: slot.pos.y, z: slot.pos.z, yaw: slot.yaw },
      vehicleConfigForCar(carId, VEHICLE_CONFIG),
      (handle) => this.surfaces.get(handle),
    );
    this.vehicle = this.player.vehicle;
    this.afterTeleport();
  }

  private carHudLabel(id: string): string {
    const config = (CAR_CONFIG_BY_ID as Record<string, { name: string; class: string }>)[id];
    return config ? `${config.name} · Class ${config.class}` : id;
  }

  /** Swap the GLB car visual from the pre-race garage menu. */
  async setCarId(id: string) {
    const config = (CAR_CONFIG_BY_ID as Record<string, { id: string }>)[id];
    if (!config) return;
    if (id === this.carId && this.player.visual.id === id) return;
    this.carId = id;
    this.garage.setCurrent(id);
    this.hud.setCarName(this.carHudLabel(id));
    this.recreatePlayerVehicle(id);
    this.persistLobby();
    const seq = ++this.carLoadSeq;
    const cached = isCarCached(id) || this.carVisuals.has(id);
    if (!cached) {
      this.hud.setCarLoading(true);
      this.garage.setLoading(id);
      this.menu?.setCarLoading(true);
    }
    try {
      let visual = this.carVisuals.get(id);
      if (!visual) {
        visual = await getCarVisual(id);
        this.carVisuals.set(id, visual);
      }
      if (seq !== this.carLoadSeq) return;
      if (visual !== this.player.visual) {
        this.scene.remove(this.player.visual.group);
        this.nosVfx.release(this.player.visual);
        this.player.visual = visual;
        this.scene.add(visual.group);
        this.nosVfx.ensure(visual);
        // GLB PBR materials need the sky environment to pick up reflections.
        this.scene.environment = this.envTexture;
        this.effects.reset();
        this.nosVfx.reset();
        this.showcaseVisual = null;
        this.showcaseBoxT = 2;
      }
      this.menu?.setCarFailed(false);
      // Every gameplay car is warmed behind the boot screen, so only a lazily
      // loaded car still needs a compile here. Rivals are warmed on their own.
      if (this.home) this.warmUpVisual(visual.group, false);
    } catch (err) {
      console.error(`Gagal memuat model mobil ${id}`, err);
      if (seq === this.carLoadSeq) {
        // Keep a drivable, visible fallback car on the showcase turntable.
        this.player.visual.fallback = true;
        if (!this.player.visual.group.parent) this.scene.add(this.player.visual.group);
        this.setCarVisible(this.player.visual, true);
        this.menu?.setCarFailed(true);
        if (this.screen === 'race') this.hud.flashNotice(`Gagal memuat ${this.carHudLabel(id)}`);
      }
    } finally {
      if (seq === this.carLoadSeq) {
        this.hud.setCarLoading(false);
        this.garage.setLoading(null);
        this.menu?.setCarLoading(false);
      }
    }
  }

  private applyQuality(level: QualityLevel) {
    this.quality = level;
    const dpr = window.devicePixelRatio || 1;
    const pr = level === 'high' ? Math.min(dpr, MAX_PIXEL_RATIO) : level === 'medium' ? Math.min(dpr, 1) : Math.min(dpr, 0.7);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(window.innerWidth, window.innerHeight);
    // Toggling shadow casting would recompile every material, so lower levels shrink
    // the shadow map and update it less often instead of turning shadows off.
    this.renderer.shadowMap.autoUpdate = level === 'high';
    const shadowSize = level === 'high' ? 2048 : 1024;
    const shadow = this.lights.sun.shadow;
    if (shadow.mapSize.x !== shadowSize) {
      shadow.mapSize.set(shadowSize, shadowSize);
      shadow.map?.dispose();
      shadow.map = null as unknown as THREE.WebGLRenderTarget;
    }
    shadow.needsUpdate = true;
    this.mapVisual?.setLightBudget(level === 'high' ? 6 : level === 'medium' ? 2 : 1);
    this.applyCarLightQuality();
    this.perfTime = 0;
    this.perfFrames = 0;
    this.perfGood = 0;
    this.updateQualityLabel();
  }

  private cycleQuality() {
    const next = QUALITY_ORDER[(QUALITY_ORDER.indexOf(this.qualitySetting) + 1) % QUALITY_ORDER.length];
    this.qualitySetting = next;
    try {
      localStorage.setItem(QUALITY_KEY, next);
    } catch {
      /* storage unavailable */
    }
    if (next !== 'auto') this.applyQuality(next);
    else this.updateQualityLabel();
    this.hud.flashNotice(`Kualitas grafis: ${QUALITY_LABEL[next]}`);
  }

  private updateQualityLabel() {
    const el = document.getElementById('pause-quality');
    if (el) el.textContent = `⚙ Kualitas Grafis: ${QUALITY_LABEL[this.qualitySetting]}`;
  }

  /**
   * Rival headlights/underglow are the most expensive dynamic lights; keep them lit
   * on high only. Lights stay visible at intensity 0 so the scene's light count
   * never changes (which would recompile every material).
   */
  private applyCarLightQuality() {
    const on = this.quality === 'high';
    for (const r of this.racers) {
      if (r.isPlayer) continue;
      if (r.visual.headlight) r.visual.headlight.intensity = on ? 120 : 0;
      if (r.visual.underglow) r.visual.underglow.intensity = on ? 2 : 0;
    }
  }

  /** Warm the HTTP cache of the other maps in the current tier while the player browses. */
  private prefetchTierMaps() {
    if (this.prefetching) return;
    this.prefetching = true;
    const ids = (trackTiers()[this.difficulty] ?? GLB_MAP_ORDER).filter((id) => id !== this.mapId);
    void scheduleIdle(async () => {
      try {
        for (const id of ids) {
          if (this.screen === 'race' || this.prefetchStop) return;
          const def = glbMapDef(id);
          if (!def) continue;
          try { await fetch(def.glb, { priority: 'low' } as RequestInit); } catch { /* offline/cached */ }
          await new Promise((res) => window.setTimeout(res, 600));
        }
      } finally {
        this.prefetching = false;
      }
    }, 3);
  }

  /** Adapt the quality level to the measured frame rate (auto mode only). */
  private trackAutoQuality(dt: number) {
    if (this.qualitySetting !== 'auto') return;
    this.perfTime += dt;
    this.perfFrames++;
    if (this.perfTime < 1.5) return;
    const fps = this.perfFrames / this.perfTime;
    this.perfTime = 0;
    this.perfFrames = 0;
    const idx = QUALITY_LEVELS.indexOf(this.quality);
    if (fps < 30 && idx > 0) {
      this.perfGood = 0;
      this.perfUpgradeAt = performance.now() + 20000;
      this.applyQuality(QUALITY_LEVELS[idx - 1]);
    } else if (fps > 56) {
      this.perfGood++;
      if (this.perfGood >= 4 && idx < QUALITY_LEVELS.length - 1 && performance.now() >= this.perfUpgradeAt) {
        this.applyQuality(QUALITY_LEVELS[idx + 1]);
      }
    } else {
      this.perfGood = 0;
    }
  }

  /** Fetch the GLB map the player is browsing so race start is near-instant. */
  preloadMap(id: string) {
    const def = glbMapDef(id);
    if (!def) return;
    if (this.mapVisual?.id === id) {
      this.warmUpRacers();
      this.menu?.setTrackLoading(id, false);
      return;
    }
    if (this.mapVisualCache.has(id)) {
      this.mapPreloadId = id;
      this.menu?.setTrackLoading(id, false);
      return;
    }
    if (this.mapPreloadId === id) return;
    this.mapPreloadId = id;
    const pending = preloadGlbMap(def, def.theme.envIntensity, def.theme.lampScale, this.renderer.capabilities.getMaxAnisotropy());
    this.prefetchTierMaps();
    pending
      .then(() => {
        if (this.mapPreloadId !== id || this.mapVisual?.id === id) return;
        // Keep the prebuilt scene cached; shader warm-up happens behind the race
        // loading overlay so browsing tracks never blocks the main thread.
        this.menu?.setTrackLoading(id, false);
      })
      .catch(() => {});
  }

  /**
   * Warm every racer's visual with the full race light set (all cars visible) so
   * the first race frame does not recompile every material.
   */
  private warmUpRacers(before?: () => void) {
    if (this.screen === 'race') return;
    // Wait until every rival has its real model so the light set is final.
    if (this.racers.some((r) => !r.isPlayer && r.visual.placeholder && !r.visual.fallback)) return;
    const hidden: CarVisual[] = [];
    for (const r of this.racers) {
      if (this.carBodySaved.has(r.visual)) {
        this.setCarVisible(r.visual, true);
        hidden.push(r.visual);
      }
    }
    try {
      before?.();
      for (const r of this.racers) {
        if (!r.isPlayer) this.warmUpVisual(r.visual.group, true, true);
      }
    } finally {
      for (const v of hidden) this.setCarVisible(v, false);
    }
  }

  /** Compile a car's shaders asynchronously so geometry and pipelines are ready before it is shown. */
  private warmUpVisual(group: THREE.Object3D, atOrigin = false, force = false) {
    if (this.warmed.has(group) && !force) return;
    this.warmed.add(group);
    const wasVisible = group.visible;
    const pos = group.position.clone();
    group.visible = true;
    if (atOrigin) group.position.set(0, 0, 0);
    const added = !group.parent;
    if (added) this.scene.add(group);
    void this.compileGroupsAsync([group], this.cameraRig.camera).finally(() => {
      if (atOrigin) group.position.copy(pos);
      group.visible = wasVisible;
      if (added) this.scene.remove(group);
    });
  }

  /** Compile the map's shaders asynchronously ahead of the first visible frame. */
  private warmUpMap(visual: LoadedGlbMap) {
    const group = visual.group;
    const prev = this.mapVisual;
    if (prev && prev.id !== visual.id) prev.group.visible = false;
    const wasVisible = group.visible;
    const added = !group.parent;
    group.visible = true;
    if (added) this.scene.add(group);
    visual.update(0.02, 0, new THREE.Vector3(0, 0, 0));
    void this.compileGroupsAsync([group], this.cameraRig.camera).finally(() => {
      group.visible = wasVisible;
      if (added) group.removeFromParent();
      if (prev) prev.group.visible = true;
    });
  }

  private renderFrame() {
    if (this.quality === 'high') this.composer.render();
    else this.renderer.render(this.scene, this.cameraRig.camera);
  }

  /** Switch to another GLB map (config-driven track + GLB world). */
  setMap(id: string) {
    const def = glbMapDef(id);
    if (!def || def.id === this.mapId) return;
    this.mapId = def.id;
    this.refreshPauseMeta();
    this.persistLobby();
    if (this.screen === 'race') {
      this.rebuildTrack(def);
      this.restartRace();
      this.hud.flashNotice(`Trek: ${def.name}`);
      return;
    }
    // Browsing tracks: debounce rapid arrow-key changes and only swap the 3D map
    // preview. Physics, colliders and racers are built once when the race starts.
    window.clearTimeout(this.mapDebounce);
    this.mapDebounce = window.setTimeout(() => {
      if (this.screen === 'race' || this.mapId !== def.id) return;
      void this.applyMenuMapPreview(def);
    }, 160);
  }

  private async applyMenuMapPreview(def: GlbMapDef) {
    const seq = ++this.mapLoadSeq;
    this.menu?.setTrackLoading(def.id, true);
    try {
      const visual = await this.acquireMapVisual(def);
      if (seq !== this.mapLoadSeq) return;
      this.showMapVisual(def, visual);
      this.menu?.setTrackLoading(def.id, false);
    } catch (err) {
      console.error(`Gagal memuat peta ${def.id}`, err);
      this.menu?.setTrackLoading(def.id, false);
    }
  }

  private async acquireMapVisual(def: GlbMapDef): Promise<LoadedGlbMap> {
    const cached = this.mapVisualCache.get(def.id);
    if (cached) {
      this.mapVisualCache.delete(def.id);
      this.mapVisualCache.set(def.id, cached);
      return cached;
    }
    const visual = await loadGlbMap(def, def.theme.envIntensity, def.theme.lampScale, this.renderer.capabilities.getMaxAnisotropy());
    this.mapVisualCache.set(def.id, visual);
    for (const [id, cachedVisual] of [...this.mapVisualCache]) {
      if (this.mapVisualCache.size <= 6) break;
      if (id === def.id || id === this.mapId) continue;
      this.mapVisualCache.delete(id);
      if (cachedVisual !== this.mapVisual) cachedVisual.dispose();
    }
    return visual;
  }

  private showMapVisual(def: GlbMapDef, visual: LoadedGlbMap) {
    void def;
    if (this.mapVisual === visual) {
      visual.setLightBudget(this.quality === 'high' ? 6 : this.quality === 'medium' ? 4 : 2);
      return;
    }
    if (this.mapVisual) this.scene.remove(this.mapVisual.group);
    this.mapVisual = visual;
    visual.setLightBudget(this.quality === 'high' ? 6 : this.quality === 'medium' ? 4 : 2);
    this.scene.add(visual.group);
    // Only compile the full map during race preparation (behind the loading overlay);
    // the menu preview renders it lazily without a blocking warm-up pass.
    if (this.screen === 'race') this.warmUpMap(visual);
  }

  /** Make sure the physics world matches the currently selected map before a race starts. */
  private ensureRaceWorld() {
    const def = glbMapDef(this.mapId);
    if (!def) return;
    if (this.builtMapId !== def.id) {
      this.rebuildWorld(def);
      this.builtMapId = def.id;
    }
    if (!this.mapVisual || this.mapVisual.id !== def.id) {
      if (this.screen === 'race') this.mapVisualTask = this.loadMapVisual();
    }
  }

  /** Rebuild the circuit geometry, colliders and racers for the active map. */
  private rebuildTrack(def: GlbMapDef) {
    if (this.mapVisual) {
      this.mapVisualCache.delete(this.mapVisual.id);
      this.mapVisual.dispose();
      this.mapVisual = null;
    }
    this.rebuildWorld(def);
    this.mapVisualTask = this.loadMapVisual();
  }

  /** Rebuild physics world, colliders and racers for the active map, keeping the map visual. */
  private rebuildWorld(def: GlbMapDef) {
    for (const r of this.racers) {
      this.scene.remove(r.visual.group);
      this.nosVfx.release(r.visual);
      disposeCarMesh(r.visual);
      releaseCarVisual(r.visual);
      this.world.removeRigidBody(r.vehicle.body);
    }
    this.racers.length = 0;

    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = FIXED_DT;
    this.surfaces = new SurfaceRegistry();
    this.track = buildTrackData(def.id);
    addTrackColliders(this.world, this.track, this.surfaces, getGlbRoadSurface(def.id));
    this.hazards = new HazardManager(this.world, this.track.hazards, this.mapVisual);
    this.hazardTime = 0;
    this.applyMapAtmosphere(def.theme);
    this.checkpoints = createCheckpoints(this.track);
    this.hud.setTrack(this.track);

    const playerRace = new RaceState({ totalLaps: def.laps, checkpointCount: CHECKPOINT_COUNT });
    this.race = playerRace;
    this.player = this.createRacer('Kamu', 0xffffff, true, PLAYER_SLOT, playerRace, this.carId);
    this.racers.push(this.player);
    this.vehicle = this.player.vehicle;
    if (this.mode === 'race') this.spawnAiRacers();
    this.applyCarLightQuality();
    for (const r of this.racers) this.setCarVisible(r.visual, (!this.home || r.isPlayer) && this.visualUsable(r.visual));
    void this.setCarId(this.carId);
    this.effects.reset();
    this.nosVfx.reset();
    this.readAllTransforms(true);
    this.updateStandings();
    this.cameraRig.snap();
    this.builtMapId = def.id;
  }

  /** Load the GLB world for the active map; stale loads are discarded. */
  private async loadMapVisual(): Promise<void> {
    const seq = ++this.mapLoadSeq;
    const def = glbMapDef(this.mapId);
    if (!def) return;
    this.mapLoadError = '';
    if (this.screen === 'race') this.hud.setMapLoading(true);
    try {
      const visual = await this.acquireMapVisual(def);
      if (seq !== this.mapLoadSeq) return;
      if (this.mapPreloadId === def.id) this.mapPreloadId = '';
      this.showMapVisual(def, visual);
      this.menu?.setTrackLoading(def.id, false);
      if (this.screen === 'race') this.hud.setMapLoading(false);
      const detectedHazards = registerGlbHazardMeshes(def.id, visual.hazards).length;
      const hazardsChanged = this.track.hazards.length !== getMapHazards(def.id).length;
      if (visual.road && (!getGlbRoadSurface(def.id) || detectedHazards > 0 || hazardsChanged)) {
        // Measure the visible road so colliders match the GLB road/barriers, then rebuild
        // physics + racers against it (the map visual we just loaded is kept).
        if (!getGlbRoadSurface(def.id)) {
          applyGlbRoadMetrics(def.id, visual.road, computeGlbRoadMetrics(visual.road, this.track));
        }
        if (this.mapId === def.id) {
          this.rebuildWorld(def);
          if (this.screen === 'race') this.restartRace();
        }
      }
    } catch (err) {
      console.error(`Gagal memuat peta ${def.id}`, err);
      if (seq === this.mapLoadSeq) {
        this.mapLoadError = `Peta ${def.name} gagal dimuat.`;
        if (this.screen === 'race') this.hud.setMapLoading(false);
        this.hud.flashNotice(`Gagal memuat peta ${def.name}`);
      }
    }
  }

  private applyMapAtmosphere(theme: MapAtmosphere) {
    this.baseExposure = theme.exposure;
    this.scene.fog = new THREE.FogExp2(theme.fog, theme.fogDensity);
    const sky = createNightEnvironmentTexture(theme);
    sky.mapping = THREE.EquirectangularReflectionMapping;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const oldEnv = this.envTexture;
    const oldSky = this.skyTexture;
    this.envTexture = pmrem.fromEquirectangular(sky).texture;
    pmrem.dispose();
    this.scene.environment = this.envTexture;
    this.scene.environmentIntensity = theme.envIntensity;
    this.scene.background = sky;
    this.skyTexture = sky;
    oldEnv.dispose();
    oldSky?.dispose();
    this.autoExposure.setBase(theme.exposure);
    this.lights.hemi.color.setHex(theme.hemi[0]);
    this.lights.hemi.groundColor.setHex(theme.hemi[1]);
    this.lights.hemi.intensity = theme.hemi[2];
    this.lights.sun.color.setHex(theme.moon);
    this.lights.sun.intensity = theme.sunIntensity;
    this.lights.setSunDirection(theme.sunDirection[0], theme.sunDirection[1], theme.sunDirection[2]);
    this.bloom.strength = theme.bloom.strength;
    this.bloom.radius = theme.bloom.radius;
    this.bloom.threshold = theme.bloom.threshold;
  }

  private surfaceSummary(): string {
    const names = ['FL', 'FR', 'RL', 'RR'];
    const t = this.vehicle.telemetry;
    const parts: string[] = [];
    for (let i = 0; i < 4; i++) {
      const kind = t.surfaces[i];
      parts.push(`${names[i]} ${kind ? SURFACES[kind].label : 'udara'} ${t.surfaceGrips[i].toFixed(2)}`);
    }
    return `${parts[0]}   ${parts[1]}
${parts[2]}   ${parts[3]}`;
  }

  private rubberBandFor(ai: Racer): number {
    if (ai.race.finished || this.player.race.finished) return 1;
    const gap = this.player.distance - ai.distance;
    return rubberBandFactor(gap, this.track.length, 0.05);
  }

  private updateStandings() {
    const items = this.racers.map((r) => ({
      finished: r.race.finished,
      totalTime: r.race.totalTime,
      distance: r.distance,
    }));
    this.order = rankRacers(items);
  }

  private fixedStep() {
    const dt = FIXED_DT;
    const before = this.racers.map((r) => {
      const t = r.vehicle.body.translation();
      return { x: t.x, y: t.y, z: t.z };
    });
    const snap = before.map((b, i) => ({ x: b.x, z: b.z, speed: this.racers[i].vehicle.telemetry.signedSpeed }));
    const inputs: VehicleInput[] = [];

    for (let i = 0; i < this.racers.length; i++) {
      const r = this.racers[i];
      const locked = r.isPlayer || (this.player2 !== null && r === this.player2) ? r.race.locked : r.race.phase === 'countdown';
      const v = r.vehicle.body.linvel();
      const prog = progressAt(this.track, before[i].x, before[i].z, r.hintIndex);
      r.hintIndex = prog.index;
      const vAlong = v.x * prog.tangent.x + v.z * prog.tangent.z;
      if (this.raceReady) r.race.fixedUpdate(dt, vAlong);

      let input: VehicleInput;
      if (locked) {
        input = NEUTRAL_INPUT;
      } else if (this.player2 && r === this.player2) {
        input = this.input.vehicleInput('p2');
      } else if (r.isPlayer) {
        input = this.input.vehicleInput(this.versus ? 'p1' : 'solo');
      } else {
        const others = snap.filter((_, j) => j !== i);
        const rb = this.rubberBand && this.mode === 'race' ? this.rubberBandFor(r) : 1;
        input = r.ai!.update(dt, others, rb);
      }
      r.braking = !locked && (input.brake > 0 || input.handbrake);
      inputs.push(input);
    }

    const fast = this.racers.map((r) => {
      const lv = r.vehicle.body.linvel();
      return Math.hypot(lv.x, lv.z) > 45;
    });
    const fastest = this.racers.reduce((m, r, i) => {
      const lv = r.vehicle.body.linvel();
      return fast[i] ? Math.max(m, Math.hypot(lv.x, lv.z)) : m;
    }, 0);
    // NOS-speed cars sub-step so one 1/60 s step cannot skip a barrier edge or road seam.
    const subSteps = fastest > 70 ? 3 : fastest > 45 ? 2 : 1;
    const subDt = dt / subSteps;
    this.world.timestep = subDt;
    this.hazardTime += dt;
    if (this.hazards) {
      for (const r of this.racers) this.hazards.applyZones(r.vehicle, this.hazardTime, dt);
    }
    for (let k = 0; k < subSteps; k++) {
      for (let i = 0; i < this.racers.length; i++) {
        if (k > 0 && !fast[i]) continue;
        this.racers[i].vehicle.step(subDt, inputs[i]);
      }
      this.world.step();
      this.clampRacersToGround();
      this.preventCarClimb();
    }
    if (this.hazards) {
      this.hazards.updateRamps(this.racers, this.hazardTime);
      this.hazards.syncVisuals();
    }

    for (let i = 0; i < this.racers.length; i++) {
      const r = this.racers[i];
      const after = r.vehicle.body.translation();
      const jumped = Math.hypot(after.x - before[i].x, after.z - before[i].z) > 12;
      if (!jumped) {
        this.stepFrom.set(before[i].x, before[i].y, before[i].z);
        this.stepTo.set(after.x, after.y, after.z);
        const crossed = this.checkpoints.crossing(this.stepFrom, this.stepTo);
        if (crossed >= 0) {
          const cp = this.track.checkpoints[crossed];
          const vel = r.vehicle.body.linvel();
          const vAlong = vel.x * cp.tangent.x + vel.z * cp.tangent.z;
          const accepted = r.race.passCheckpoint(crossed, vAlong);
          const crossedFinish = crossed === 0 && vAlong > 0.5;
          const rescuedFinish = !accepted && crossedFinish && r.race.finishAtLine();
          if (accepted || rescuedFinish) {
            if (r.isPlayer || r === this.player2) {
              if (r.race.finished) this.audio.finish();
              else if (crossed === 0) this.audio.lapComplete();
              else this.audio.checkpoint();
              if (r.isPlayer && crossed === 0 && r.race.bestLap != null) saveBestLap(this.mapId, r.race.bestLap);
            }
          } else if (!accepted && crossedFinish && r.race.shouldResetForMissedGate() && (r.isPlayer || r === this.player2)) {
            // Missed an earlier gate this lap: go back to the last one taken instead of
            // letting the racer loop forever without progress.
            this.resetRacerToCheckpoint(r);
            this.hud.flashNotice('Cekpoin terlewat — kembali ke cekpoin');
          }
        }
      }
      const p2 = progressAt(this.track, after.x, after.z, r.hintIndex);
      r.hintIndex = p2.index;
      r.progressS = p2.s;
      r.distance = computeRaceDistance(this.track, r.race, p2.s);
    }

    this.updateStandings();
    if (this.race.phase === 'racing') this.guardTrackLimits();
  }

  /**
   * Hard floor clamp against the actual road/ground colliders.
   *
   * The old `roadY[sample] + 0.82` snap measured the centerline height only: on a
   * banked/cresty GLB road, or after a hard landing, the body could fall below the
   * mesh under its wheels, so tyres and body sank into the map. The shared probe
   * raycasts down at all four wheel positions, takes the highest road/ground hit and
   * snaps the chassis so the bottom of the tyres can never go below it.
   */
  private clampRacersToGround() {
    for (const r of this.racers) {
      const body = r.vehicle.body;
      clampVehicleToGround(this.world, body, r.vehicle.wheelPositions, this.surfaces, r.ground, r.vehicle.config.chassis.halfHeight + CHASSIS_FLOOR_MARGIN);
      // Ceiling: no car (player or AI) may float above the road. Ramp launches stay
      // under the barrier top, so a jump can never clear the wall and fly off-track.
      const p = body.translation();
      const ceilingY = r.ground.groundY + MAX_CAR_ALTITUDE;
      if (p.y > ceilingY) {
        body.setTranslation({ x: p.x, y: ceilingY, z: p.z }, true);
        const lv = body.linvel();
        if (lv.y > 0) body.setLinvel({ x: lv.x, y: 0, z: lv.z }, true);
      }
    }
  }

  /**
   * Cars must bump each other bumper-to-bumper, never ride up and over. A box-box
   * contact between a pitched chassis and another car can point upward, launching one
   * car onto the other; cap that vertical kick and keep the body at bumper height.
   */
  private preventCarClimb() {
    preventVehicleClimb(
      this.world,
      this.racers.map((r) => ({ body: r.vehicle.body, collider: r.vehicle.collider, ground: r.ground })),
    )
  }

  /** Safety net: any racer outside the track corridor goes back to its last checkpoint. */
  private guardTrackLimits() {
    const samples = this.track.samples;
    const n = samples.length;
    for (const r of this.racers) {
      const p = r.vehicle.body.translation();
      let best = 0;
      let bestD = Infinity;
      for (let i = 0; i < n; i++) {
        const q = samples[i].pos;
        const d = (q.x - p.x) * (q.x - p.x) + (q.z - p.z) * (q.z - p.z);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      r.hintIndex = best;
      const prog = progressAt(this.track, p.x, p.z, best);
      const sm = samples[prog.index];
      const lat = (p.x - sm.pos.x) * sm.right.x + (p.z - sm.pos.z) * sm.right.z;
      const nearShortcut = this.track.shortcut !== null && distanceToShortcut(this.track, p.x, p.z) <= this.track.shortcut.halfWidth + 3.5;
      const limit = barrierOffsetAt(this.track, prog.s) + 2.2;
      const roadY = this.track.roadY?.[prog.index] ?? sm.pos.y;
      const localY = r.ground.hit ? r.ground.groundY : roadY;
      const tooHigh = p.y > localY + MAX_CAR_ALTITUDE + 0.6;
      const sideOut = Math.abs(lat) > limit + 0.8 && !nearShortcut;
      if (!sideOut && !tooHigh) {
        r.outOfBoundsTime = 0;
        continue;
      }
      r.outOfBoundsTime += FIXED_DT;
      if (Math.abs(lat) > limit + 2.5 || tooHigh || p.y < roadY - 5 || r.outOfBoundsTime >= 0.25) {
        r.outOfBoundsTime = 0;
        this.resetRacerToCheckpoint(r);
        if (r.isPlayer || r === this.player2) this.hud.flashNotice('Kembali ke lintasan');
      }
    }
  }

  /** Menu background: show the selected car on a slow turntable camera. */
  private frameMenu(dt: number) {
    this.nosVfx.reset();
    this.menuTime += dt;
    this.mapVisual?.update(dt, performance.now() / 1000, this.player?.renderPos);
    for (const r of this.racers) {
      if (r.isPlayer) {
        updateCarVisual(r.visual, r.vehicle, r.renderPos, r.renderQuat, false);
        if (!r.visual.group.parent) this.scene.add(r.visual.group);
        this.setCarVisible(r.visual, this.visualUsable(r.visual));
      } else {
        this.setCarVisible(r.visual, false);
      }
    }
    // Frame the showcase from the car's own bounding box so every model (GLB or
    // procedural fallback) is always centred and fully in view.
    const cam = this.cameraRig.camera;
    const center = new THREE.Vector3();
    let radius = 5.8;
    if (this.showcaseBoxT > 1 || this.showcaseVisual !== this.player.visual) {
      this.showcaseVisual = this.player.visual;
      this.showcaseBoxT = 0;
      this.showcaseBox.copy(visualBox(this.player.visual.group));
    } else {
      this.showcaseBoxT += dt;
    }
    if (!this.showcaseBox.isEmpty()) {
      this.showcaseBox.getCenter(center);
      const size = this.showcaseBox.getSize(new THREE.Vector3());
      radius = Math.max(4.4, Math.max(size.x, size.z, size.y * 1.2) * 1.05 + 1.1);
    } else {
      center.copy(this.player.renderPos);
      center.y += 0.15;
    }
    const a = this.menuTime * 0.28 + 0.9;
    cam.up.set(0, 1, 0);
    cam.position.set(center.x + Math.cos(a) * radius, center.y + Math.max(0.9, radius * 0.26), center.z + Math.sin(a) * radius);
    cam.lookAt(center.x, center.y, center.z);
    cam.fov = 42;
    cam.updateProjectionMatrix();
    this.renderer.info.reset();
    this.renderer.render(this.scene, cam);
    this.fpsFrames++;
    this.fpsTime += dt;
    if (this.fpsTime >= 0.5) {
      this.hud.setFps(this.fpsFrames / this.fpsTime);
      this.fpsFrames = 0;
      this.fpsTime = 0;
    }
  }

  /** Closest rival running behind the player, for the look-back HUD panel. */
  private buildRearInfo(): RearCarInfo | null {
    let best: Racer | null = null;
    let bestGap = Infinity;
    for (const r of this.racers) {
      if (r.isPlayer) continue;
      const gap = this.player.distance - r.distance;
      if (gap < 0 || gap >= bestGap) continue;
      best = r;
      bestGap = gap;
    }
    if (!best) return null;
    return {
      name: best.name,
      color: best.color,
      position: this.order.indexOf(this.racers.indexOf(best)) + 1,
      gapMeters: bestGap,
      closing: best.vehicle.telemetry.signedSpeed - this.vehicle.telemetry.signedSpeed,
    };
  }

  private updateVersusCamera(dt: number) {
    const p2 = this.player2!;
    const rig2 = this.cameraRig2!;
    rig2.setLookBack(false);
    rig2.update(dt, p2.vehicle, p2.renderPos, p2.renderQuat);
    const p2Nos = p2.vehicle.telemetry.nitroActive;
    p2.visual.underglow.intensity = p2Nos ? 16 : 7;
    p2.visual.underglow.color.setHex(p2Nos ? 0xff9a3c : 0x38e8ff);
    this.setCarVisible(p2.visual, true);
    this.updateVersusHud(p2);
  }

  private updateVersusHud(p2: Racer) {
    const set = (id: string, text: string) => {
      const el = document.getElementById(id);
      if (el && el.textContent !== text) el.textContent = text;
    };
    const fmt = (r: RaceState) => {
      const ms = Math.floor(r.totalTime * 1000);
      const m = Math.floor(ms / 60000);
      const sec = Math.floor((ms % 60000) / 1000);
      const rest = ms % 1000;
      return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(rest).padStart(3, '0')}`;
    };
    const t1 = this.vehicle.telemetry;
    const t2 = p2.vehicle.telemetry;
    set('vs-p1-speed', String(Math.round(t1.speedKmh)));
    set('vs-p2-speed', String(Math.round(t2.speedKmh)));
    set('vs-p1-gear', t1.gear === 0 ? 'R' : String(t1.gear));
    set('vs-p2-gear', t2.gear === 0 ? 'R' : String(t2.gear));
    set('vs-p1-lap', `${this.race.lap}/${this.race.totalLaps}`);
    const p1Pos = this.player.distance >= p2.distance ? 1 : 2;
    set('vs-p1-pos', String(p1Pos));
    set('vs-p2-pos', String(p1Pos === 1 ? 2 : 1));
    set('vs-p2-lap', `${p2.race.lap}/${p2.race.totalLaps}`);
    set('vs-p1-time', fmt(this.race));
    set('vs-p2-time', fmt(p2.race));
    const n1 = document.getElementById('vs-p1-nitro');
    const n2 = document.getElementById('vs-p2-nitro');
    if (n1) n1.style.width = `${Math.round(Math.max(0, Math.min(1, t1.nitro)) * 100)}%`;
    if (n2) n2.style.width = `${Math.round(Math.max(0, Math.min(1, t2.nitro)) * 100)}%`;
    this.hud.drawVersusMinimaps(
      { x: this.player.renderPos.x, z: this.player.renderPos.z, fx: this.player.forward.x, fz: this.player.forward.z },
      { x: p2.renderPos.x, z: p2.renderPos.z, fx: p2.forward.x, fz: p2.forward.z },
    );
    const msg = document.getElementById('vs-msg');
    if (msg) {
      const m = this.race.centerMessage;
      msg.textContent = m ? m.text : '';
      msg.classList.toggle('go', m?.kind === 'go');
    }
    if (this.versusDone || this.race.finished || p2.race.finished) {
      if (!this.versusDone) {
        this.versusDone = true;
        const winner = this.race.finished ? (p2.race.finished ? (this.race.totalTime <= p2.race.totalTime ? 1 : 2) : 1) : 2;
        const w = document.getElementById('vs-winner');
        if (w) w.textContent = winner === 1 ? 'P1 MENANG' : 'P2 MENANG';
        const line = document.getElementById('vs-result-line');
        if (line) {
          line.textContent = `P1 ${fmt(this.race)}  ·  P2 ${fmt(p2.race)}`;
        }
        const winRacer = winner === 1 ? this.player : p2;
        this.startCelebration('versus', winRacer, winner);
        this.audio.finish();
      }
    }
  }

  private renderVersus() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const r = this.renderer;
    r.setScissorTest(true);
    r.setViewport(0, 0, w / 2, h);
    r.setScissor(0, 0, w / 2, h);
    r.render(this.scene, this.cameraRig.camera);
    r.setViewport(w / 2, 0, w / 2, h);
    r.setScissor(w / 2, 0, w / 2, h);
    r.render(this.scene, this.cameraRig2!.camera);
    r.setScissorTest(false);
  }

  private buildRaceView(): RaceView {
    const standings = this.order.map((racerIndex, i) => {
      const r = this.racers[racerIndex];
      return {
        position: i + 1,
        name: r.name,
        color: r.color,
        isPlayer: r.isPlayer,
        finished: r.race.finished,
        totalTime: r.race.finished ? r.race.totalTime : null,
        bestLap: r.race.bestLap,
      };
    });
    return {
      mode: this.mode,
      position: this.order.indexOf(0) + 1,
      totalRacers: this.racers.length,
      cars: this.racers.map((r) => ({
        x: r.renderPos.x,
        z: r.renderPos.z,
        color: r.color,
        isPlayer: r.isPlayer,
      })),
      standings,
    };
  }

  private frame(nowMs: number) {
    if (this.contextLost) return;
    try {
      this.frameBody(nowMs);
    } catch (err) {
      const now = performance.now();
      if (now - this.lastFrameErrorAt > 1000) {
        this.lastFrameErrorAt = now;
        this.frameErrorCount++;
        console.error('Kesalahan render frame', err);
        try {
          this.hud.flashNotice('Kesalahan grafis terdeteksi — mencoba lanjut…');
        } catch {
          /* HUD unavailable */
        }
      }
    }
  }

  private frameBody(nowMs: number) {
    const dt = Math.min(0.1, Math.max(0, (nowMs - this.lastTime) / 1000));
    this.lastTime = nowMs;

    this.handleHotkeys();

    if (this.promo.busy) {
      this.promo.update(nowMs);
      this.input.endFrame();
      return;
    }

    if (this.compiling) {
      this.input.endFrame();
      return;
    }

    if (this.screen !== 'race') {
      this.frameMenu(dt);
      this.input.endFrame();
      return;
    }

    if (!this.paused && !this.home) {
      this.accumulator += dt;
      for (const r of this.racers) {
        r.prevPos.copy(r.curPos);
        r.prevQuat.copy(r.curQuat);
      }

      let steps = 0;
      while (this.accumulator >= FIXED_DT && steps < MAX_STEPS_PER_FRAME) {
        this.fixedStep();
        this.accumulator -= FIXED_DT;
        steps++;
      }
      if (steps === MAX_STEPS_PER_FRAME) this.accumulator = 0;

      for (const r of this.racers) this.readRacerTransform(r);
    }

    const frozen = this.paused || this.home;
    const alpha = frozen ? 1 : Math.min(1, this.accumulator / FIXED_DT);
    for (const r of this.racers) {
      r.renderPos.lerpVectors(r.prevPos, r.curPos, alpha);
      r.renderQuat.slerpQuaternions(r.prevQuat, r.curQuat, alpha);
      r.forward.set(0, 0, 1).applyQuaternion(r.renderQuat);
    }

    this.lights.follow(this.player.renderPos);
    this.mapVisual?.update(dt, performance.now() / 1000, this.player?.renderPos);
    const speedNow = this.vehicle.telemetry.signedSpeed;
    const decel = dt > 1e-4 && !this.paused ? (this.player.lastFrameSpeed - speedNow) / dt : 0;
    this.player.lastFrameSpeed = speedNow;
    // Hysteresis: keeps the brake lights from blinking when the deceleration hovers at the threshold.
    if (this.paused) this.player.brakeLightsOn = false;
    else if (this.player.braking || decel > 4.5) this.player.brakeLightsOn = true;
    else if (decel < 2.5) this.player.brakeLightsOn = false;

    for (const r of this.racers) {
      if (r.isPlayer) {
        r.brakeLightsOn = this.player.brakeLightsOn;
        updateCarVisual(r.visual, r.vehicle, r.renderPos, r.renderQuat, r.brakeLightsOn);
        this.setCarVisible(r.visual, this.cameraRig.mode !== 'cockpit' && this.visualUsable(r.visual));
        const nos = r.vehicle.telemetry.nitroActive;
        r.visual.underglow.intensity = nos ? 16 : 7;
        r.visual.underglow.color.setHex(nos ? 0xff9a3c : 0x38e8ff);
      } else {
        updateCarVisual(r.visual, r.vehicle, r.renderPos, r.renderQuat, !this.paused && r.braking);
        this.setCarVisible(r.visual, this.visualUsable(r.visual));
      }
    }
    this.effects.update(dt, this.vehicle, this.player.renderPos, this.player.renderQuat, this.player.visual, this.player.brakeLightsOn);
    const p1Input = this.input.vehicleInput(this.versus ? 'p1' : 'solo');
    for (const r of this.racers) {
      const isP2 = this.versus && r === this.player2;
      const isHuman = r.isPlayer || isP2;
      const throttle = r.isPlayer ? p1Input.throttle : isP2 ? this.input.vehicleInput('p2').throttle : r.vehicle.telemetry.nitroActive ? 1 : 0;
      this.nosVfx.update(dt, {
        visual: r.visual,
        pos: r.renderPos,
        quat: r.renderQuat,
        telemetry: r.vehicle.telemetry,
        throttle,
        isHuman,
      }, this.quality);
    }
    this.nosVfx.updatePools(dt, this.cameraRig.camera.quaternion);
    const topSpeed = this.vehicle.config.engine.topSpeed;
    const speedRatio = Math.abs(this.vehicle.telemetry.signedSpeed) / Math.max(1, topSpeed);
    this.hud.setSpeedFx(this.vehicle.telemetry.nitroActive && !this.paused && speedRatio > 0.85);
    this.cameraRig.setLookBack(this.input.isDown('KeyB') && !this.paused && !this.home);
    if (this.celebration) this.updateCelebration(dt);
    const feelOn = !this.paused && !this.home && !this.celebration && !this.race.finished && this.screen === 'race';
    const feelTarget = feelOn ? speedFeelTarget(this.vehicle.telemetry.speedKmh, this.vehicle.telemetry.nitroActive) : 0;
    const useShaderFeel = this.quality === 'high' && !(this.versus && this.player2 && this.cameraRig2);
    this.speedFeel.update(dt, feelTarget, useShaderFeel);
    if (!this.celebration) this.cameraRig.update(dt, this.vehicle, this.player.renderPos, this.player.renderQuat, this.speedFeel.value);
    this.hud.setLookingBack(this.cameraRig.lookingBack);
    this.hud.updateRear(this.buildRearInfo(), this.mode === 'race' || this.cameraRig.lookingBack);
    this.hud.update(this.vehicle.telemetry);
    const playerInput = this.input.vehicleInput(this.versus ? 'p1' : 'solo');
    const impact = !this.paused && this.race.phase === 'racing' && !this.player.braking && speedNow > 4 && decel > 10
      ? Math.min(1, (decel - 10) / 30)
      : 0;
    this.audio.update({
      telemetry: this.vehicle.telemetry,
      throttle: playerInput.throttle,
      handbrake: playerInput.handbrake,
      paused: this.paused,
      countdown: this.race.countdown,
      countdownSeconds: this.race.countdownSeconds,
      phase: this.race.phase,
      impact,
    });
    if (this.versus && this.player2) {
      const p2 = this.player2;
      const t2 = p2.vehicle.telemetry;
      const p2Input = this.input.vehicleInput('p2');
      const p2Decel = dt > 1e-4 && !this.paused ? (this.p2LastSpeed - t2.signedSpeed) / dt : 0;
      this.p2LastSpeed = t2.signedSpeed;
      const p2Impact = !this.paused && p2.race.phase === 'racing' && !p2.braking && t2.signedSpeed > 4 && p2Decel > 10
        ? Math.min(1, (p2Decel - 10) / 30)
        : 0;
      this.audio.updateSecondary({
        telemetry: t2,
        throttle: p2Input.throttle,
        handbrake: p2Input.handbrake,
        paused: this.paused,
        countdown: p2.race.countdown,
        countdownSeconds: p2.race.countdownSeconds,
        phase: p2.race.phase,
        impact: p2Impact,
      });
    }
    if (!this.versus && this.race.finished && !this.celebration && !this.celebrationDone) {
      const position = this.order.indexOf(0) + 1;
      this.startCelebration(position === 1 ? 'solo-win' : 'solo-lose', this.player, 1, position);
    }
    this.hud.updateRace(
      this.race,
      this.player.renderPos.x,
      this.player.renderPos.z,
      this.player.forward.x,
      this.player.forward.z,
      this.buildRaceView(),
    );

    if (this.quality === 'medium') {
      this.shadowFrame = (this.shadowFrame + 1) % 2;
      this.lights.sun.shadow.needsUpdate = this.shadowFrame === 0;
    }
    this.renderer.info.reset();
    if (this.versus && this.player2 && this.cameraRig2) this.updateVersusCamera(dt);
    if (this.celebration) {
      this.updateCelebrationCamera(dt);
      this.renderer.setScissorTest(false);
      this.renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
      this.composer.render();
    } else if (this.versus && this.player2 && this.cameraRig2) {
      this.renderVersus();
    } else {
      this.renderFrame();
    }
    if (!this.paused && !this.home) this.trackAutoQuality(dt);
    this.autoExposure.update(dt, this.renderer.domElement);

    this.fpsFrames++;
    this.fpsTime += dt;
    this.diagTime += dt;
    if (this.fpsTime >= 0.5) {
      this.hud.setFps(this.fpsFrames / this.fpsTime);
      this.fpsFrames = 0;
      this.fpsTime = 0;
    }
    if (this.diagTime >= 0.15) {
      this.hud.updateDiagnostics({
        calls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        bufferWidth: this.renderer.getContext().drawingBufferWidth,
        bufferHeight: this.renderer.getContext().drawingBufferHeight,
        scale: this.renderer.getPixelRatio(),
        surface: this.surfaceSummary(),
      });
      this.diagTime = 0;
    }

    this.input.endFrame();
  }
}
