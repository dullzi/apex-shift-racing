import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { Vehicle, NEUTRAL_INPUT, type VehicleInput } from '../vehicle/Vehicle';
import { VEHICLE_CONFIG } from '../vehicle/config';
import {
  buildTrackData,
  addTrackColliders,
  createTrackVisuals,
  createSceneLights,
  progressAt,
  nearestSampleIndex,
  barrierOffsetAt,
  distanceToShortcut,
  CHECKPOINT_COUNT,
  type TrackData,
  type SceneLights,
} from '../world/track';
import { createCheckpoints, type CheckpointSystem } from '../world/checkpoints';
import { createCityEnvironment, createNightEnvironmentTexture, type CityEnvironment } from '../world/environment';
import { MAP_ORDER, mapTheme, type MapId, type MapTheme } from '../world/mapThemes';
import { SurfaceRegistry, SURFACES } from '../world/surfaces';
import { createCarMesh, disposeCarMesh, updateCarVisual, type CarVisual } from '../graphics/carMesh';
import type { CarType } from '../graphics/carModels';
import { CAR_CONFIGS, CAR_CONFIG_BY_ID, getCarVisual, isCarCached } from '../graphics/glbCars';
import { DriveEffects } from '../graphics/effects';
import { CameraRig, CAMERA_MODE_LABELS } from '../graphics/cameraRig';
import { RaceState } from './raceState';
import { Input } from './input';
import { Hud, type RaceView } from '../ui/hud';
import { AudioEngine } from '../audio/audio';
import { AiDriver, type AiStyle, type Difficulty } from '../ai/AiDriver';
import { measureBrakeDecel } from '../ai/braking';
import { computeRaceDistance, rankRacers, rubberBandFactor } from '../ai/standings';
import { GarageUI } from '../ui/garage';

const FIXED_DT = 1 / 60;
const MAX_STEPS_PER_FRAME = 5;
const MAX_PIXEL_RATIO = 2;
const TOTAL_LAPS = 3;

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
}

export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly world: RAPIER.World;
  readonly track: TrackData;
  readonly checkpoints: CheckpointSystem;
  readonly surfaces: SurfaceRegistry;
  readonly race: RaceState;
  readonly vehicle: Vehicle;
  readonly racers: Racer[] = [];
  mode: RaceMode = 'race';
  difficulty: Difficulty = 'normal';
  rubberBand = true;
  readonly brakeDecel: number;
  private carId: string = CAR_CONFIGS[0].id;
  private carLoadSeq = 0;
  private envTexture: THREE.Texture;
  private skyTexture: THREE.Texture | null = null;
  private mapId: MapId = 'downtown';
  private garage!: GarageUI;
  readonly effects: DriveEffects;
  readonly cameraRig: CameraRig;
  readonly input = new Input();
  readonly hud: Hud;
  readonly audio: AudioEngine;

  private readonly player: Racer;
  private order: number[] = [0];
  private carType: CarType = 'hypercar';
  private readonly lights: SceneLights;
  private city: CityEnvironment;
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly stepFrom = new THREE.Vector3();
  private readonly stepTo = new THREE.Vector3();

  private paused = false;
  home = false;
  private accumulator = 0;
  private lastTime = 0;
  private outOfBoundsTime = 0;

  private fpsFrames = 0;
  private fpsTime = 0;
  private diagTime = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    // 2x on a 1080p display means a 4K buffer (measured 41 FPS on this GPU); 1.5x keeps 60.
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.info.autoReset = false;

    const gl = this.renderer.getContext();
    const gpuInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const gpuName = String(gpuInfo ? gl.getParameter(gpuInfo.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x14162a);
    this.scene.fog = new THREE.FogExp2(0x151627, 0.0078);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const nightSky = createNightEnvironmentTexture(mapTheme(this.mapId));
    nightSky.mapping = THREE.EquirectangularReflectionMapping;
    this.envTexture = pmrem.fromEquirectangular(nightSky).texture;
    this.scene.environment = this.envTexture;
    this.scene.environmentIntensity = 0.75;
    this.scene.background = nightSky;
    pmrem.dispose();
    this.skyTexture = nightSky;

    this.lights = createSceneLights(this.scene);

    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = FIXED_DT;

    this.surfaces = new SurfaceRegistry();
    this.track = buildTrackData();
    addTrackColliders(this.world, this.track, this.surfaces);
    this.scene.add(createTrackVisuals(this.track, this.renderer));
    this.city = createCityEnvironment(this.track, this.renderer, mapTheme(this.mapId));
    this.scene.add(this.city.group);
    this.checkpoints = createCheckpoints(this.track);

    this.brakeDecel = measureBrakeDecel(VEHICLE_CONFIG);

    const playerRace = new RaceState({ totalLaps: TOTAL_LAPS, checkpointCount: CHECKPOINT_COUNT });
    this.race = playerRace;
    this.player = this.createRacer('Kamu', 0xffffff, true, PLAYER_SLOT, playerRace);
    this.racers.push(this.player);
    this.vehicle = this.player.vehicle;

    this.effects = new DriveEffects(this.scene);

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
    this.bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth * 0.6, window.innerHeight * 0.6), 0.4, 0.5, 0.85);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.hud = new Hud(this.track);
    this.audio = new AudioEngine();
    this.hud.setGpu(gpuName);
    this.hud.setCamera(CAMERA_MODE_LABELS[this.cameraRig.mode], this.cameraRig.mode);
    this.garage = new GarageUI();
    this.garage.onSelect = (id) => {
      void this.setCarId(id);
    };
    this.hud.setCarName(this.carHudLabel(this.carId));
    this.hud.setRetryHandler(() => this.restartRace());
    this.hud.setModeHandlers(
      (mode) => this.setMode(mode),
      (diff) => this.setDifficulty(diff),
      (on) => this.setRubberBand(on),
    );
    this.hud.setRaceMode(this.mode, this.difficulty, this.rubberBand);
    this.hud.setCarType(this.carId);
    this.hud.setPauseHandlers({
      onResume: () => this.setPaused(false),
      onRestart: () => this.restartRace(),
      onHome: () => this.goHome(),
      onStart: () => this.startFromHome(),
      onMode: (mode) => this.setMode(mode),
      onDifficulty: (diff) => this.setDifficulty(diff),
      onRubberBand: (on) => this.setRubberBand(on),
      onCar: (id) => {
        void this.setCarId(id);
      },
    });
    this.hud.setMapHandlers((id) => this.setMap(id));
    this.applyMapAtmosphere(mapTheme(this.mapId));
    this.hud.setMap(this.mapId);
    void this.setCarId(this.carId);

    this.spawnAiRacers();
    this.readAllTransforms(true);
    this.updateStandings();

    window.addEventListener('resize', () => this.onResize());
  }

  private createRacer(name: string, color: number, isPlayer: boolean, slotIndex: number, race: RaceState): Racer {
    const slot = this.track.grid[slotIndex];
    const vehicle = new Vehicle(
      this.world,
      { x: slot.pos.x, y: slot.pos.y, z: slot.pos.z, yaw: slot.yaw },
      VEHICLE_CONFIG,
      (handle) => this.surfaces.get(handle),
    );
    const visual = createCarMesh(this.carType, isPlayer ? undefined : color);
    this.scene.add(visual.group);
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
    };
  }

  private spawnAiRacers() {
    if (this.racers.length > 1) return;
    for (let i = 0; i < AI_LINEUP.length; i++) {
      const setup = AI_LINEUP[i];
      const race = new RaceState({ totalLaps: TOTAL_LAPS, checkpointCount: CHECKPOINT_COUNT });
      const racer = this.createRacer(setup.name, setup.color, false, i, race);
      racer.ai = new AiDriver(
        racer.vehicle,
        this.track,
        race,
        { style: setup.style, difficulty: this.difficulty, seed: setup.seed },
        this.brakeDecel,
      );
      this.racers.push(racer);
    }
  }

  private removeAiRacers() {
    if (this.racers.length <= 1) return;
    for (const racer of this.racers.slice(1)) {
      this.scene.remove(racer.visual.group);
      disposeCarMesh(racer.visual);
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

  private onResize() {
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.composer.setSize(window.innerWidth, window.innerHeight);
    this.cameraRig.resize(window.innerWidth / window.innerHeight);
  }

  setMode(mode: RaceMode) {
    if (mode === this.mode) return;
    this.mode = mode;
    if (mode === 'race') this.spawnAiRacers();
    else this.removeAiRacers();
    this.hud.setRaceMode(this.mode, this.difficulty, this.rubberBand);
    this.restartRace();
  }

  setDifficulty(difficulty: Difficulty) {
    if (difficulty === this.difficulty) return;
    this.difficulty = difficulty;
    for (const r of this.racers) r.ai?.setDifficulty(difficulty);
    this.hud.setRaceMode(this.mode, this.difficulty, this.rubberBand);
    this.hud.setResultsNote(`Kesulitan ${difficulty === 'easy' ? 'Mudah' : difficulty === 'normal' ? 'Normal' : 'Sulit'} · balapan dimulai ulang`);
    this.restartRace();
  }

  setRubberBand(on: boolean) {
    this.rubberBand = on;
    this.hud.setRaceMode(this.mode, this.difficulty, this.rubberBand);
  }

  private setPaused(paused: boolean) {
    if (this.paused === paused) return;
    this.paused = paused;
    this.hud.setPaused(paused);
    this.audio.setPaused(paused);
    this.audio.uiClick();
    if (!paused) this.lastTime = performance.now();
    this.accumulator = 0;
  }

  private goHome() {
    this.restartRace();
    this.home = true;
    this.hud.setHome(true);
    this.hud.setPaused(false);
  }

  private startFromHome() {
    if (!this.home) return;
    this.home = false;
    this.hud.setHome(false);
    this.restartRace();
    this.lastTime = performance.now();
  }

  private restartRace() {
    this.hud.hideResults();
    this.audio.resetEvents();
    for (let i = 0; i < this.racers.length; i++) {
      const r = this.racers[i];
      r.race.reset();
      const slot = this.track.grid[r.isPlayer ? PLAYER_SLOT : i - 1];
      r.vehicle.reset(slot.pos.x, slot.pos.y, slot.pos.z, slot.yaw);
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

  private resetToCheckpoint() {
    const cp = this.track.checkpoints[this.race.lastCheckpoint];
    const yaw = Math.atan2(cp.tangent.x, cp.tangent.z);
    this.vehicle.reset(cp.pos.x, cp.pos.y + 0.75, cp.pos.z, yaw);
    this.race.wrongWay = false;
    this.race.wrongWayTimer = 0;
    this.afterTeleport();
  }

  private afterTeleport() {
    this.readAllTransforms(true);
    this.cameraRig.snap();
    this.accumulator = 0;
    this.player.braking = false;
    this.player.brakeLightsOn = false;
    this.player.hintIndex = nearestSampleIndex(this.track, this.player.curPos.x, this.player.curPos.z);
    this.outOfBoundsTime = 0;
    this.updateStandings();
  }

  private handleHotkeys() {
    if (this.input.wasPressed('F3')) this.hud.toggleDiagnostics();
    if (this.home) return;
    if (this.input.wasPressed('KeyC')) {
      this.cameraRig.cycle();
      this.hud.setCamera(CAMERA_MODE_LABELS[this.cameraRig.mode], this.cameraRig.mode);
      this.audio.uiClick();
    }
    if (this.input.wasPressed('KeyM')) {
      this.audio.toggleMute();
      this.hud.setMuted(this.audio.muted);
    }
    if (this.input.wasPressed('KeyR')) {
      if (this.race.finished) this.restartRace();
      else this.resetToCheckpoint();
      this.audio.uiClick();
    }
    if (this.input.wasPressed('KeyG')) {
      this.setGarageOpen(!this.garage.isOpen);
      return;
    }
    if (this.garage.isOpen) {
      if (this.input.wasPressed('Escape')) this.setGarageOpen(false);
      if (this.input.wasPressed('ArrowLeft')) this.garage.moveFocus(-1);
      if (this.input.wasPressed('ArrowRight')) this.garage.moveFocus(1);
      if (this.input.wasPressed('Enter')) this.garage.selectFocused();
      for (let i = 0; i < CAR_CONFIGS.length; i++) {
        if (this.input.wasPressed(`Digit${i + 1}`)) void this.setCarId(CAR_CONFIGS[i].id);
      }
      return;
    }
    if (this.input.wasPressed('Escape')) this.setPaused(!this.paused);
    if (this.input.wasPressed('F3')) this.hud.toggleDiagnostics();
    if (this.input.wasPressed('KeyP')) {
      const next = MAP_ORDER[(MAP_ORDER.indexOf(this.mapId) + 1) % MAP_ORDER.length];
      this.setMap(next);
    }
    for (let i = 0; i < CAR_CONFIGS.length; i++) {
      if (this.input.wasPressed(`Digit${i + 1}`)) void this.setCarId(CAR_CONFIGS[i].id);
    }
  }

  private carHudLabel(id: string): string {
    const config = (CAR_CONFIG_BY_ID as Record<string, { name: string; class: string }>)[id];
    return config ? `${config.name} · Class ${config.class}` : id;
  }

  private setGarageOpen(open: boolean) {
    if (open) {
      this.garage.open(this.carId);
      this.setPaused(true);
    } else {
      this.garage.close();
      this.setPaused(false);
    }
  }

  /** Swap the GLB car visual (keys 1-8 / garage). Physics stays identical. */
  async setCarId(id: string) {
    const config = (CAR_CONFIG_BY_ID as Record<string, { id: string }>)[id];
    if (!config) return;
    if (id === this.carId && this.player.visual.id === id) return;
    this.carId = id;
    this.garage.setCurrent(id);
    this.hud.setCarType(id);
    this.hud.setCarName(this.carHudLabel(id));
    const seq = ++this.carLoadSeq;
    const cached = isCarCached(id);
    if (!cached) {
      this.hud.setCarLoading(true);
      this.garage.setLoading(id);
    }
    try {
      const visual = await getCarVisual(id);
      if (seq !== this.carLoadSeq) return;
      if (visual !== this.player.visual) {
        this.scene.remove(this.player.visual.group);
        this.player.visual = visual;
        this.scene.add(visual.group);
        // GLB PBR materials need the sky environment to pick up reflections.
        this.scene.environment = this.envTexture;
        this.effects.reset();
      }
    } catch (err) {
      console.error(`Gagal memuat model mobil ${id}`, err);
      if (seq === this.carLoadSeq) this.hud.flashNotice(`Gagal memuat ${this.carHudLabel(id)}`);
    } finally {
      if (seq === this.carLoadSeq) {
        this.hud.setCarLoading(false);
        this.garage.setLoading(null);
      }
    }
  }

  /** Switch map theme (Downtown / Coastal / Mountain / Desert). Physics untouched. */
  setMap(id: string) {
    const theme = mapTheme(id);
    if (theme.id === this.mapId) return;
    this.mapId = theme.id;
    this.applyMapAtmosphere(theme);
    this.scene.remove(this.city.group);
    this.city.dispose();
    this.city = createCityEnvironment(this.track, this.renderer, theme);
    this.scene.add(this.city.group);
    this.hud.setMap(theme.id);
    this.hud.flashNotice(`Peta: ${theme.label}`);
  }

  private applyMapAtmosphere(theme: MapTheme) {
    this.scene.fog = new THREE.FogExp2(theme.fog, theme.fogDensity);
    const sky = createNightEnvironmentTexture(theme);
    sky.mapping = THREE.EquirectangularReflectionMapping;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const oldEnv = this.envTexture;
    const oldSky = this.skyTexture;
    this.envTexture = pmrem.fromEquirectangular(sky).texture;
    pmrem.dispose();
    this.scene.environment = this.envTexture;
    this.scene.background = sky;
    this.skyTexture = sky;
    oldEnv.dispose();
    oldSky?.dispose();
    this.lights.hemi.color.setHex(theme.hemi[0]);
    this.lights.hemi.groundColor.setHex(theme.hemi[1]);
    this.lights.hemi.intensity = theme.hemi[2];
    this.lights.sun.color.setHex(theme.moon);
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
      const locked = r.isPlayer ? r.race.locked : r.race.phase === 'countdown';
      const v = r.vehicle.body.linvel();
      const prog = progressAt(this.track, before[i].x, before[i].z, r.hintIndex);
      r.hintIndex = prog.index;
      const vAlong = v.x * prog.tangent.x + v.z * prog.tangent.z;
      r.race.fixedUpdate(dt, vAlong);

      let input: VehicleInput;
      if (locked) {
        input = NEUTRAL_INPUT;
      } else if (r.isPlayer) {
        input = this.input.vehicleInput();
      } else {
        const others = snap.filter((_, j) => j !== i);
        const rb = this.rubberBand && this.mode === 'race' ? this.rubberBandFor(r) : 1;
        input = r.ai!.update(dt, others, rb);
      }
      r.braking = !locked && (input.brake > 0 || input.handbrake);
      inputs.push(input);
    }

    for (let i = 0; i < this.racers.length; i++) this.racers[i].vehicle.step(dt, inputs[i]);
    this.world.step();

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
          const accepted = r.race.passCheckpoint(crossed, vel.x * cp.tangent.x + vel.z * cp.tangent.z);
          if (accepted && r.isPlayer) {
            if (r.race.finished) this.audio.finish();
            else if (crossed === 0) this.audio.lapComplete();
            else this.audio.checkpoint();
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

  /** Safety net: if the player ever ends up outside the barriers, put it back on the road. */
  private guardTrackLimits() {
    const p = this.vehicle.body.translation();
    const prog = progressAt(this.track, p.x, p.z, this.player.hintIndex);
    this.player.hintIndex = prog.index;
    const sm = this.track.samples[prog.index];
    const lat = (p.x - sm.pos.x) * sm.right.x + (p.z - sm.pos.z) * sm.right.z;
    const nearShortcut = distanceToShortcut(this.track, p.x, p.z) <= this.track.shortcut.halfWidth + 3.5;
    const onTrack = Math.abs(lat) <= barrierOffsetAt(this.track, prog.s) + 3 || nearShortcut;
    if (onTrack) {
      this.outOfBoundsTime = 0;
      return;
    }
    this.outOfBoundsTime += FIXED_DT;
    if (this.outOfBoundsTime >= 1) {
      this.outOfBoundsTime = 0;
      this.resetToCheckpoint();
      this.hud.flashNotice('Kembali ke lintasan');
    }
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
    const dt = Math.min(0.1, Math.max(0, (nowMs - this.lastTime) / 1000));
    this.lastTime = nowMs;

    this.handleHotkeys();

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
    this.city.update(this.player.renderPos);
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
        r.visual.group.visible = this.cameraRig.mode !== 'cockpit';
        const nos = r.vehicle.telemetry.nitroActive;
        r.visual.underglow.intensity = nos ? 16 : 7;
        r.visual.underglow.color.setHex(nos ? 0xff9a3c : 0x38e8ff);
      } else {
        updateCarVisual(r.visual, r.vehicle, r.renderPos, r.renderQuat, !this.paused && r.braking);
        r.visual.group.visible = true;
      }
    }
    this.effects.update(dt, this.vehicle, this.player.renderPos, this.player.renderQuat, this.player.visual, this.player.brakeLightsOn);
    this.cameraRig.update(dt, this.vehicle);
    this.hud.update(this.vehicle.telemetry);
    const playerInput = this.input.vehicleInput();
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
    this.hud.updateRace(
      this.race,
      this.player.renderPos.x,
      this.player.renderPos.z,
      this.player.forward.x,
      this.player.forward.z,
      this.buildRaceView(),
    );

    this.renderer.info.reset();
    this.composer.render();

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
