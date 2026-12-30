import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { Vehicle, NEUTRAL_INPUT } from '../vehicle/Vehicle';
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
import { SurfaceRegistry, SURFACES } from '../world/surfaces';
import { createCarMesh, updateCarVisual, disposeCarMesh, carLabel, type CarVisual } from '../graphics/carMesh';
import { CAR_TYPE_ORDER, type CarType } from '../graphics/carModels';
import { DriveEffects } from '../graphics/effects';
import { CameraRig, CAMERA_MODE_LABELS } from '../graphics/cameraRig';
import { RaceState } from './raceState';
import { Input } from './input';
import { Hud } from '../ui/hud';

const FIXED_DT = 1 / 60;
const MAX_STEPS_PER_FRAME = 5;
const MAX_PIXEL_RATIO = 1.5;
const TOTAL_LAPS = 3;

export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly world: RAPIER.World;
  readonly track: TrackData;
  readonly checkpoints: CheckpointSystem;
  readonly surfaces: SurfaceRegistry;
  readonly race: RaceState;
  readonly vehicle: Vehicle;
  private carVisual: CarVisual;
  private carType: CarType = 'hypercar';
  readonly effects: DriveEffects;
  readonly cameraRig: CameraRig;
  readonly input = new Input();
  readonly hud: Hud;

  private readonly lights: SceneLights;
  private readonly city: CityEnvironment;
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly stepFrom = new THREE.Vector3();
  private readonly stepTo = new THREE.Vector3();

  private paused = false;
  private accumulator = 0;
  private lastTime = 0;
  private braking = false;
  private brakeLightsOn = false;
  private hintIndex = -1;
  private outOfBoundsTime = 0;

  private prevPos = new THREE.Vector3();
  private prevQuat = new THREE.Quaternion();
  private curPos = new THREE.Vector3();
  private curQuat = new THREE.Quaternion();
  private renderPos = new THREE.Vector3();
  private renderQuat = new THREE.Quaternion();
  private forward = new THREE.Vector3();

  private fpsFrames = 0;
  private fpsTime = 0;
  private diagTime = 0;
  private lastFrameSpeed = 0;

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
    const nightSky = createNightEnvironmentTexture();
    this.scene.environment = pmrem.fromEquirectangular(nightSky).texture;
    this.scene.environmentIntensity = 0.75;
    nightSky.dispose();
    pmrem.dispose();

    this.lights = createSceneLights(this.scene);

    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = FIXED_DT;

    this.surfaces = new SurfaceRegistry();
    this.track = buildTrackData();
    addTrackColliders(this.world, this.track, this.surfaces);
    this.scene.add(createTrackVisuals(this.track, this.renderer));
    this.city = createCityEnvironment(this.track, this.renderer);
    this.scene.add(this.city.group);
    this.checkpoints = createCheckpoints(this.track);

    const slot = this.track.grid[0];
    this.vehicle = new Vehicle(
      this.world,
      { x: slot.pos.x, y: slot.pos.y, z: slot.pos.z, yaw: slot.yaw },
      VEHICLE_CONFIG,
      (handle) => this.surfaces.get(handle),
    );
    this.race = new RaceState({ totalLaps: TOTAL_LAPS, checkpointCount: CHECKPOINT_COUNT });

    this.carVisual = createCarMesh(this.carType);
    this.scene.add(this.carVisual.group);
    this.effects = new DriveEffects(this.scene);

    this.cameraRig = new CameraRig(window.innerWidth / window.innerHeight);
    this.scene.add(this.cameraRig.camera);
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.cameraRig.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth * 0.6, window.innerHeight * 0.6), 0.4, 0.5, 0.85);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.hud = new Hud(this.track);
    this.hud.setGpu(gpuName);
    this.hud.setCamera(CAMERA_MODE_LABELS[this.cameraRig.mode], this.cameraRig.mode);
    this.hud.setCarName(carLabel(this.carType));
    this.hud.setRetryHandler(() => this.restartRace());

    this.readBodyTransform();
    this.prevPos.copy(this.curPos);
    this.prevQuat.copy(this.curQuat);
    this.renderPos.copy(this.curPos);
    this.renderQuat.copy(this.curQuat);

    window.addEventListener('resize', () => this.onResize());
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

  private readBodyTransform() {
    const t = this.vehicle.body.translation();
    const q = this.vehicle.body.rotation();
    this.curPos.set(t.x, t.y, t.z);
    this.curQuat.set(q.x, q.y, q.z, q.w);
  }

  private setPaused(paused: boolean) {
    if (this.paused === paused) return;
    this.paused = paused;
    this.hud.setPaused(paused);
    if (!paused) this.lastTime = performance.now();
    this.accumulator = 0;
  }

  private restartRace() {
    this.race.reset();
    this.placeCarAtGrid();
    if (this.paused) this.setPaused(false);
  }

  private placeCarAtGrid() {
    const slot = this.track.grid[0];
    this.vehicle.reset(slot.pos.x, slot.pos.y, slot.pos.z, slot.yaw);
    this.afterTeleport(slot.pos.x, slot.pos.z);
  }

  private resetToCheckpoint() {
    const cp = this.track.checkpoints[this.race.lastCheckpoint];
    const yaw = Math.atan2(cp.tangent.x, cp.tangent.z);
    this.vehicle.reset(cp.pos.x, cp.pos.y + 0.75, cp.pos.z, yaw);
    this.race.wrongWay = false;
    this.race.wrongWayTimer = 0;
    this.afterTeleport(cp.pos.x, cp.pos.z);
  }

  private afterTeleport(x: number, z: number) {
    this.readBodyTransform();
    this.prevPos.copy(this.curPos);
    this.prevQuat.copy(this.curQuat);
    this.cameraRig.snap();
    this.accumulator = 0;
    this.braking = false;
    this.brakeLightsOn = false;
    this.hintIndex = nearestSampleIndex(this.track, x, z);
    this.outOfBoundsTime = 0;
  }

  private handleHotkeys() {
    if (this.input.wasPressed('KeyC')) {
      this.cameraRig.cycle();
      this.hud.setCamera(CAMERA_MODE_LABELS[this.cameraRig.mode], this.cameraRig.mode);
    }
    if (this.input.wasPressed('KeyR')) {
      if (this.race.finished) this.restartRace();
      else this.resetToCheckpoint();
    }
    if (this.input.wasPressed('Escape')) this.setPaused(!this.paused);
    if (this.input.wasPressed('F3')) this.hud.toggleDiagnostics();
    for (let i = 0; i < CAR_TYPE_ORDER.length; i++) {
      if (this.input.wasPressed(`Digit${i + 1}`)) this.setCarType(CAR_TYPE_ORDER[i]);
    }
  }

  /** Swap the visual car model (keys 1-4). Physics stays identical. */
  setCarType(type: CarType) {
    if (type === this.carType) return;
    this.carType = type;
    this.scene.remove(this.carVisual.group);
    disposeCarMesh(this.carVisual);
    this.carVisual = createCarMesh(type);
    this.scene.add(this.carVisual.group);
    this.effects.reset();
    this.hud.setCarName(carLabel(type));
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

  private trackVelocityAlong(): number {
    const t = this.vehicle.body.translation();
    const prog = progressAt(this.track, t.x, t.z, this.hintIndex);
    this.hintIndex = prog.index;
    const v = this.vehicle.body.linvel();
    return v.x * prog.tangent.x + v.z * prog.tangent.z;
  }

  private fixedStep() {
    const locked = this.race.locked;
    const input = locked ? NEUTRAL_INPUT : this.input.vehicleInput();
    this.braking = !locked && (input.brake > 0 || input.handbrake);

    const vAlong = this.race.phase === 'racing' ? this.trackVelocityAlong() : null;
    this.race.fixedUpdate(FIXED_DT, vAlong);

    const before = this.vehicle.body.translation();
    this.stepFrom.set(before.x, before.y, before.z);
    this.vehicle.step(FIXED_DT, input);
    this.world.step();
    const after = this.vehicle.body.translation();
    this.stepTo.set(after.x, after.y, after.z);

    const crossed = this.checkpoints.crossing(this.stepFrom, this.stepTo);
    if (crossed >= 0) {
      const cp = this.track.checkpoints[crossed];
      const v = this.vehicle.body.linvel();
      this.race.passCheckpoint(crossed, v.x * cp.tangent.x + v.z * cp.tangent.z);
    }

    if (this.race.phase === 'racing') this.guardTrackLimits();
  }

  /** Safety net: if the car ever ends up outside the barriers, put it back on the road. */
  private guardTrackLimits() {
    const p = this.vehicle.body.translation();
    const prog = progressAt(this.track, p.x, p.z, this.hintIndex);
    this.hintIndex = prog.index;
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

  private frame(nowMs: number) {
    const dt = Math.min(0.1, Math.max(0, (nowMs - this.lastTime) / 1000));
    this.lastTime = nowMs;

    this.handleHotkeys();

    if (!this.paused) {
      this.accumulator += dt;
      this.prevPos.copy(this.curPos);
      this.prevQuat.copy(this.curQuat);

      let steps = 0;
      while (this.accumulator >= FIXED_DT && steps < MAX_STEPS_PER_FRAME) {
        this.fixedStep();
        this.accumulator -= FIXED_DT;
        steps++;
      }
      if (steps === MAX_STEPS_PER_FRAME) this.accumulator = 0;

      this.readBodyTransform();
    }

    const alpha = this.paused ? 1 : Math.min(1, this.accumulator / FIXED_DT);
    this.renderPos.lerpVectors(this.prevPos, this.curPos, alpha);
    this.renderQuat.slerpQuaternions(this.prevQuat, this.curQuat, alpha);
    this.forward.set(0, 0, 1).applyQuaternion(this.renderQuat);

    this.lights.follow(this.renderPos);
    this.city.update(this.renderPos);
    const speedNow = this.vehicle.telemetry.signedSpeed;
    const decel = dt > 1e-4 && !this.paused ? (this.lastFrameSpeed - speedNow) / dt : 0;
    this.lastFrameSpeed = speedNow;
    // Hysteresis: keeps the brake lights from blinking when the deceleration hovers at the threshold.
    if (this.paused) this.brakeLightsOn = false;
    else if (this.braking || decel > 4.5) this.brakeLightsOn = true;
    else if (decel < 2.5) this.brakeLightsOn = false;
    const brakeLights = this.brakeLightsOn;
    updateCarVisual(this.carVisual, this.vehicle, this.renderPos, this.renderQuat, brakeLights);
    this.carVisual.group.visible = this.cameraRig.mode !== 'cockpit';
    const nos = this.vehicle.telemetry.nitroActive;
    this.carVisual.underglow.intensity = nos ? 16 : 7;
    this.carVisual.underglow.color.setHex(nos ? 0xff9a3c : 0x38e8ff);
    this.effects.update(dt, this.vehicle, this.renderPos, this.renderQuat, this.carVisual, brakeLights);
    this.cameraRig.update(dt, this.vehicle);
    this.hud.update(this.vehicle.telemetry);
    this.hud.updateRace(this.race, this.renderPos.x, this.renderPos.z, this.forward.x, this.forward.z);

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
