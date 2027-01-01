import RAPIER from '@dimforge/rapier3d-compat';
import { VEHICLE_CONFIG, type VehicleConfig } from './config';
import { SURFACES, DEFAULT_SURFACE, type SurfaceKind, type SurfaceChangeEvent } from '../world/surfaces';

export interface VehicleInput {
  throttle: number;
  brake: number;
  steer: number;
  handbrake: boolean;
  nitro: boolean;
}

export const NEUTRAL_INPUT: VehicleInput = {
  throttle: 0,
  brake: 0,
  steer: 0,
  handbrake: false,
  nitro: false,
};

export interface VehicleTelemetry {
  speedKmh: number;
  signedSpeed: number;
  gear: number;
  rpm: number;
  nitro: number;
  sliding: boolean;
  slipAngle: number;
  nitroActive: boolean;
  airborne: boolean;
  groundedWheels: number;
  lateralG: number;
  /** Surface under each wheel (FL, FR, RL, RR); null while that wheel is airborne. */
  surfaces: (SurfaceKind | null)[];
  /** Smoothed surface grip multiplier currently applied to each wheel. */
  surfaceGrips: number[];
  /** Strongest camera shake request across grounded wheels (0..1). */
  shake: number;
  /** Average extra rolling resistance load across grounded wheels (0 on asphalt). */
  rollingLoad: number;
  /** Active map-hazard grip multiplier (1 = none). */
  hazardGrip: number;
  /** Active map-hazard extra rolling load (0 = none). */
  hazardDrag: number;
}

interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Hard vertical-speed caps so a road-mesh seam or kerb can never launch the car off the track. */
const MAX_RISE_SPEED = 4;
const MAX_FALL_SPEED = 40;
/** After a jump the suspension rebound must not relaunch the car; cap upward speed while it settles. */
const LANDING_RISE_CAP = 0.5;
const LANDING_SETTLE_TIME = 0.5;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const moveTowards = (current: number, target: number, maxDelta: number) => {
  const delta = target - current;
  if (Math.abs(delta) <= maxDelta) return target;
  return current + Math.sign(delta) * maxDelta;
};

function rotateByQuat(v: { x: number; y: number; z: number }, q: Quat) {
  const ix = q.w * v.x + q.y * v.z - q.z * v.y;
  const iy = q.w * v.y + q.z * v.x - q.x * v.z;
  const iz = q.w * v.z + q.x * v.y - q.y * v.x;
  const iw = -q.x * v.x - q.y * v.y - q.z * v.z;
  return {
    x: ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
    y: iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z,
    z: iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x,
  };
}

export class Vehicle {
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  readonly controller: RAPIER.DynamicRayCastVehicleController;
  readonly config: VehicleConfig;

  readonly wheelCount = 4;
  readonly wheelPositions: { x: number; y: number; z: number }[] = [];
  readonly wheelSpin: number[] = [0, 0, 0, 0];
  readonly wheelContact: boolean[] = [false, false, false, false];
  readonly surfaceGrip: number[] = [1, 1, 1, 1];
  readonly wheelSurface: (SurfaceKind | null)[] = [null, null, null, null];
  private readonly lastSurfaceKind: (SurfaceKind | null)[] = [null, null, null, null];
  private readonly surfaceListeners: ((e: SurfaceChangeEvent) => void)[] = [];
  private readonly surfaceOf: (colliderHandle: number) => SurfaceKind;
  private rollingLoad = 0;
  private shakeLevel = 0;
  private hazardGrip = 1;
  private hazardDrag = 0;
  private launchTimer = 0;
  private landingTimer = 0;
  private airTime = 0;
  private wasAirborne = false;

  steerAngle = 0;
  nitro = 0.35;
  telemetry: VehicleTelemetry = {
    speedKmh: 0,
    signedSpeed: 0,
    gear: 1,
    rpm: 0.14,
    nitro: 0.35,
    sliding: false,
    slipAngle: 0,
    nitroActive: false,
    airborne: false,
    groundedWheels: 4,
    lateralG: 0,
    surfaces: [null, null, null, null],
    surfaceGrips: [1, 1, 1, 1],
    shake: 0,
    rollingLoad: 0,
    hazardGrip: 1,
    hazardDrag: 0,
  };

  private rearGrip: number;
  private nitroActive = false;
  private wasHandbrake = false;
  private pendingYawKick = 0;
  private lastLateralSpeed = 0;

  constructor(
    world: RAPIER.World,
    spawn: { x: number; y: number; z: number; yaw?: number },
    config: VehicleConfig = VEHICLE_CONFIG,
    surfaceOf?: (colliderHandle: number) => SurfaceKind,
  ) {
    this.config = config;
    this.surfaceOf = surfaceOf ?? (() => DEFAULT_SURFACE);
    const c = config;
    const yaw = spawn.yaw ?? 0;
    this.rearGrip = c.grip.rear;

    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(spawn.x, spawn.y, spawn.z)
        .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
        .setLinearDamping(0.02)
        .setAngularDamping(c.assist.angularDamping)
        .setCanSleep(false)
        .setCcdEnabled(true),
    );

    this.collider = world.createCollider(
      RAPIER.ColliderDesc.cuboid(c.chassis.halfWidth, c.chassis.halfHeight, c.chassis.halfLength)
        .setMass(c.chassis.mass)
        .setFriction(0.25)
        .setRestitution(0.15),
      this.body,
    );

    this.controller = world.createVehicleController(this.body);
    this.controller.indexUpAxis = 1;
    (this.controller as unknown as { setIndexForwardAxis: number }).setIndexForwardAxis = 2;

    const w = c.wheels;
    for (let i = 0; i < 4; i++) {
      const p = w.positions[i];
      // Rapier derives the rolling direction from `contactNormal x axle`, so every
      // wheel needs the same axle vector or half of them would push the wrong way.
      this.controller.addWheel(
        { x: p[0], y: p[1], z: p[2] },
        { x: 0, y: -1, z: 0 },
        { x: -1, y: 0, z: 0 },
        w.suspensionRestLength,
        w.radius,
      );
      this.controller.setWheelSuspensionStiffness(i, w.suspensionStiffness);
      this.controller.setWheelSuspensionCompression(i, w.suspensionCompression);
      this.controller.setWheelSuspensionRelaxation(i, w.suspensionRelaxation);
      this.controller.setWheelMaxSuspensionTravel(i, w.maxSuspensionTravel);
      this.controller.setWheelMaxSuspensionForce(i, w.maxSuspensionForce);
      this.controller.setWheelSideFrictionStiffness(i, w.sideFrictionStiffness);
      this.controller.setWheelFrictionSlip(i, i < 2 ? c.grip.front : c.grip.rear);
      this.wheelPositions.push({ x: p[0], y: p[1], z: p[2] });
    }
  }

  /** Set by the map hazard system right before `step`: grip multiplier and extra rolling load. */
  setHazardEffect(grip: number, drag: number) {
    this.hazardGrip = grip;
    this.hazardDrag = drag;
  }

  /** Give the car an upward launch impulse (jump ramp), bypassing the normal rise-speed cap briefly. */
  launch(upSpeed: number) {
    const v = this.body.linvel();
    this.body.setLinvel({ x: v.x, y: Math.max(v.y, upSpeed), z: v.z }, true);
    this.launchTimer = 0.45;
  }

  reset(x: number, y: number, z: number, yaw = 0) {
    this.body.setTranslation({ x, y, z }, true);
    this.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.steerAngle = 0;
    this.rearGrip = this.config.grip.rear;
    this.nitroActive = false;
    for (let i = 0; i < 4; i++) {
      this.surfaceGrip[i] = 1;
      this.wheelSurface[i] = null;
      this.lastSurfaceKind[i] = null;
    }
    this.rollingLoad = 0;
    this.shakeLevel = 0;
    this.hazardGrip = 1;
    this.hazardDrag = 0;
    this.launchTimer = 0;
    this.landingTimer = 0;
    this.airTime = 0;
    this.wasAirborne = false;
  }

  /** Subscribe to "wheel rolled onto a different surface" events (particles Tahap 6, audio Tahap 7). */
  addSurfaceListener(fn: (e: SurfaceChangeEvent) => void) {
    this.surfaceListeners.push(fn);
  }

  get forward() {
    const q = this.body.rotation();
    return rotateByQuat({ x: 0, y: 0, z: 1 }, q);
  }

  get up() {
    const q = this.body.rotation();
    return rotateByQuat({ x: 0, y: 1, z: 0 }, q);
  }

  step(dt: number, input: VehicleInput) {
    const c = this.config;
    const body = this.body;
    const q = body.rotation();
    const rawVel = body.linvel();
    const riseCap = this.launchTimer > 0 ? 30 : MAX_RISE_SPEED;
    if (this.launchTimer > 0) this.launchTimer = Math.max(0, this.launchTimer - dt);
    const linvel = { x: rawVel.x, y: clamp(rawVel.y, -MAX_FALL_SPEED, riseCap), z: rawVel.z };
    if (linvel.y !== rawVel.y) body.setLinvel(linvel, true);

    const forward = rotateByQuat({ x: 0, y: 0, z: 1 }, q);
    const right = rotateByQuat({ x: 1, y: 0, z: 0 }, q);
    const up = rotateByQuat({ x: 0, y: 1, z: 0 }, q);

    const fwdSpeed = linvel.x * forward.x + linvel.y * forward.y + linvel.z * forward.z;
    const latSpeed = linvel.x * right.x + linvel.y * right.y + linvel.z * right.z;
    const speedAbs = Math.abs(fwdSpeed);

    this.telemetry.groundedWheels = 0;
    for (let i = 0; i < 4; i++) {
      const contact = this.controller.wheelIsInContact(i);
      this.wheelContact[i] = contact;
      if (contact) this.telemetry.groundedWheels++;
    }
    const grounded = this.telemetry.groundedWheels > 0;
    if (!grounded) {
      this.airTime += dt;
      if (this.airTime > 0.1) this.wasAirborne = true;
    } else {
      this.airTime = 0;
      if (this.wasAirborne) {
        this.wasAirborne = false;
        this.landingTimer = LANDING_SETTLE_TIME;
      }
    }

    // --- Surface under each wheel (from the wheel raycast hit) ------------
    // The controller's contact info is from the previous step, which is fine:
    // the grip multiplier is smoothed over ~0.1 s anyway.
    this.rollingLoad = 0;
    this.shakeLevel = 0;
    let groundedCount = 0;
    const smoothK = 1 - Math.exp(-dt / Math.max(0.001, c.surface.gripResponseTime));
    for (let i = 0; i < 4; i++) {
      let kind: SurfaceKind | null = null;
      if (this.wheelContact[i]) {
        const ground = this.controller.wheelGroundObject(i);
        kind = ground ? this.surfaceOf(ground.handle) : DEFAULT_SURFACE;
      }
      this.wheelSurface[i] = kind;
      if (kind) {
        const def = SURFACES[kind];
        this.surfaceGrip[i] += (def.grip - this.surfaceGrip[i]) * smoothK;
        this.rollingLoad += def.rolling - 1;
        this.shakeLevel = Math.max(this.shakeLevel, def.shake);
        groundedCount++;
      }
      if (kind !== this.lastSurfaceKind[i]) {
        const tr = this.body.translation();
        const event: SurfaceChangeEvent = {
          wheel: i,
          previous: this.lastSurfaceKind[i],
          current: kind,
          position: { x: tr.x, y: tr.y, z: tr.z },
          speedKmh: speedAbs * 3.6,
        };
        this.lastSurfaceKind[i] = kind;
        for (const fn of this.surfaceListeners) fn(event);
      }
    }
    if (groundedCount > 0) this.rollingLoad /= groundedCount;
    this.rollingLoad += this.hazardDrag;

    // --- Steering ---------------------------------------------------------
    const speedT = clamp(speedAbs / c.steering.fullEffectSpeed, 0, 1);
    const eased = speedT * speedT * (3 - 2 * speedT);
    const limit = lerp(c.steering.maxAngle, c.steering.highSpeedAngle, eased) * (input.handbrake ? c.steering.handbrakeBoost : 1);
    const targetSteer = -clamp(input.steer, -1, 1) * limit;
    const turningIn = input.steer !== 0 && Math.sign(targetSteer) !== Math.sign(this.steerAngle);
    const rate = turningIn || Math.abs(targetSteer) > Math.abs(this.steerAngle) ? c.steering.response : c.steering.returnResponse;
    this.steerAngle = moveTowards(this.steerAngle, targetSteer, rate * dt);

    // --- Engine & brakes --------------------------------------------------
    let driveForce = 0;
    let brakeForce = 0;
    let reverse = false;

    if (input.throttle > 0) {
      if (fwdSpeed < -0.5) {
        brakeForce = c.brake.force * input.throttle;
      } else {
        const ratio = clamp(fwdSpeed / c.engine.topSpeed, 0, 1);
        driveForce = input.throttle * c.engine.maxForce * (1 - ratio * ratio);
      }
    }

    if (input.brake > 0) {
      if (fwdSpeed > 0.5) {
        brakeForce = Math.max(brakeForce, c.brake.force * input.brake);
      } else {
        reverse = true;
        const ratio = clamp(-fwdSpeed / c.engine.reverseTopSpeed, 0, 1);
        driveForce = -input.brake * c.engine.reverseForce * (1 - ratio);
      }
    }

    // --- Nitro ------------------------------------------------------------
    const wantsNitro = input.nitro && input.throttle > 0 && fwdSpeed > 1;
    this.nitroActive = wantsNitro && (this.nitro > 0 || this.nitroActive) && this.nitro > 0;
    if (this.nitroActive) {
      driveForce += Math.max(0, 1 - fwdSpeed / (c.engine.topSpeed * 1.12)) * c.nitro.force;
      this.nitro = Math.max(0, this.nitro - c.nitro.drainPerSecond * dt);
      if (this.nitro <= 0) this.nitroActive = false;
    }

    // --- Drift state ------------------------------------------------------
    const hb = input.handbrake;
    const absLat = Math.abs(latSpeed);
    const slipAngle = speedAbs > 2 ? Math.atan2(absLat, speedAbs) : 0;
    const slideT = clamp(
      (slipAngle - c.assist.slideStartSlip) / (c.assist.slideFullSlip - c.assist.slideStartSlip),
      0,
      1,
    );
    const sliding = grounded && speedAbs > c.drift.minSpeed && slipAngle > c.drift.minSlipAngle;
    if (sliding && !this.nitroActive) {
      const bonus = 1 + slideT * c.drift.nitroMaxSlipBonus;
      this.nitro = Math.min(1, this.nitro + c.drift.nitroFillPerSecond * bonus * dt);
    }
    if (sliding && !hb && input.throttle > 0) {
      driveForce *= c.grip.driftThrottleBoost;
    }

    // Handbrake + steering gives an immediate yaw kick so the slide starts
    // even at moderate speeds where locking the rears alone would not rotate the car.
    this.pendingYawKick = 0;
    if (hb && !this.wasHandbrake && Math.abs(input.steer) > 0.25 && speedAbs > 7) {
      const steerDir = -clamp(input.steer, -1, 1);
      this.pendingYawKick = steerDir * c.drift.handbrakeKick * clamp(speedAbs / 25, 0.45, 1);
    }
    this.wasHandbrake = hb;

    // --- Rear grip: handbrake kicks the tail out, throttle sustains it ----
    let rearTarget = c.grip.rear;
    if (hb) rearTarget = c.grip.handbrakeRear;
    else if (sliding && input.throttle > 0.1) rearTarget = lerp(c.grip.rear, c.grip.driftRear, slideT);
    this.rearGrip = moveTowards(this.rearGrip, rearTarget, c.grip.handbrakeRecoverRate * dt);
    // Per-wheel friction: base grip (front / rear with drift logic) x surface grip.
    this.controller.setWheelFrictionSlip(0, c.grip.front * this.surfaceGrip[0] * this.hazardGrip);
    this.controller.setWheelFrictionSlip(1, c.grip.front * this.surfaceGrip[1] * this.hazardGrip);
    this.controller.setWheelFrictionSlip(2, this.rearGrip * this.surfaceGrip[2] * this.hazardGrip);
    this.controller.setWheelFrictionSlip(3, this.rearGrip * this.surfaceGrip[3] * this.hazardGrip);

    // --- Wheel forces -----------------------------------------------------
    const frontEngine = driveForce * c.engine.frontTorqueBias * 0.5;
    const rearEngine = driveForce * c.engine.rearTorqueBias * 0.5;
    const frontBrake = brakeForce * c.brake.frontBias * 0.5;
    const rearBrake = brakeForce * (1 - c.brake.frontBias) * 0.5;

    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      let engine = front ? frontEngine : rearEngine;
      let brake = front ? frontBrake : rearBrake;
      if (!front && hb) {
        brake = Math.max(brake, c.brake.handbrake);
        engine = 0;
      }
      this.controller.setWheelEngineForce(i, engine);
      this.controller.setWheelBrake(i, brake);
      if (front) this.controller.setWheelSteering(i, this.steerAngle);
    }

    this.controller.updateVehicle(dt);

    // A hard landing compresses the suspension and its rebound can throw the car
    // back off the road for half a second. While settling after a jump, keep
    // upward speed damped so the springs absorb the impact instead of relaunching.
    if (this.landingTimer > 0) {
      this.landingTimer = Math.max(0, this.landingTimer - dt);
      if (grounded && this.launchTimer <= 0) {
        const settleV = body.linvel();
        if (settleV.y > LANDING_RISE_CAP) body.setLinvel({ x: settleV.x, y: LANDING_RISE_CAP, z: settleV.z }, true);
      }
    }

    // Forces persist between Rapier steps, so clear last frame's assists first.
    body.resetForces(false);
    body.resetTorques(false);

    // --- Extra forces (downforce, drag) ----------------------------------
    const speed2 = linvel.x * linvel.x + linvel.y * linvel.y + linvel.z * linvel.z;
    if (speed2 > 0.01) {
      const speed = Math.sqrt(speed2);
      const fd = -c.aero.drag * speed;
      body.addForce({ x: linvel.x * fd, y: linvel.y * fd, z: linvel.z * fd }, true);
    }
    const vertSpeed = Math.abs(fwdSpeed) * (grounded ? 1 : 0.35);
    const df = -c.aero.downforce * vertSpeed * Math.abs(vertSpeed);
    body.addForce({ x: up.x * df, y: up.y * df, z: up.z * df }, true);

    // Extra rolling resistance on wet / gravel / grass (asphalt adds nothing).
    if (grounded && this.rollingLoad > 0.001) {
      const horiz = Math.hypot(linvel.x, linvel.z);
      if (horiz > 0.3) {
        const accel = c.surface.rollingDecel * this.rollingLoad * (1 + horiz / c.surface.rollingRefSpeed);
        const f = -(accel * c.chassis.mass) / horiz;
        body.addForce({ x: linvel.x * f, y: 0, z: linvel.z * f }, true);
      }
    }

    // --- Assists ----------------------------------------------------------
    // Read again: the vehicle controller just applied its impulses to the body.
    const postAngVel = body.angvel();
    const angvelNow = postAngVel;
    let ax = angvelNow.x;
    let ay = angvelNow.y;
    let az = angvelNow.z;

    // Damp roll/pitch to stop the car from flipping while keeping yaw free.
    const rollDamp = grounded ? c.assist.groundedRollDamping : c.assist.airRollDamping;
    const localAngVel = rotateByQuat(angvelNow, { x: -q.x, y: -q.y, z: -q.z, w: q.w });
    const dampedLocal = {
      x: localAngVel.x * (1 - rollDamp),
      y: localAngVel.y,
      z: localAngVel.z * (1 - rollDamp),
    };
    const dampedWorld = rotateByQuat(dampedLocal, q);
    ax = dampedWorld.x;
    ay = dampedWorld.y;
    az = dampedWorld.z;

    ay += this.pendingYawKick;

    // While sliding, nudge the yaw rate toward what the steering asks for.
    // Hold steer to keep the angle, counter-steer to straighten, release to stop spinning.
    if (grounded && slideT > 0) {
      const steerDir = -clamp(input.steer, -1, 1);
      const speedScale = clamp(speedAbs / c.drift.yawAssistRefSpeed, 0.4, 1);
      const targetYaw = steerDir * c.drift.yawAssistRate * speedScale;
      const k = clamp(c.drift.yawAssistResponse * slideT * dt, 0, 1);
      ay += (targetYaw - ay) * k;
    }
    if (ax !== angvelNow.x || ay !== angvelNow.y || az !== angvelNow.z) {
      body.setAngvel({ x: ax, y: ay, z: az }, true);
    }

    // Righting torque when the car is tipped (arcade anti-flip).
    if (up.y < 0.92 && speedAbs < 25) {
      const tiltAxis = { x: up.z, y: 0, z: -up.x };
      const tilt = Math.sqrt(tiltAxis.x * tiltAxis.x + tiltAxis.z * tiltAxis.z);
      if (tilt > 0.001) {
        const strength = c.assist.uprightTorque * (0.92 - up.y);
        // torque that rotates `up` toward world up: axis = up x worldUp
        const tx = up.y * 0 - up.z * 1;
        const tz = up.x * 1 - up.y * 0;
        body.addTorque({ x: tx * strength, y: 0, z: tz * strength }, true);
      }
    }

    // --- Telemetry --------------------------------------------------------
    const topSpeeds = c.gear.topSpeedsKmh;
    let gear = 1;
    if (reverse) {
      gear = 0;
    } else {
      for (let g = 0; g < topSpeeds.length; g++) {
        gear = g + 1;
        if (fwdSpeed * 3.6 < topSpeeds[g]) break;
      }
    }
    const gearTop = reverse ? c.engine.reverseTopSpeed : topSpeeds[gear - 1] / 3.6;
    const rpmT = clamp(Math.abs(fwdSpeed) / Math.max(gearTop, 1), 0, 1);
    const rpm = lerp(c.gear.idleRpm, c.gear.maxRpm, rpmT);

    const lateralAccel = (latSpeed - this.lastLateralSpeed) / Math.max(dt, 1e-4);
    this.lastLateralSpeed = latSpeed;

    this.telemetry.speedKmh = Math.abs(fwdSpeed) * 3.6;
    this.telemetry.signedSpeed = fwdSpeed;
    this.telemetry.gear = gear;
    this.telemetry.rpm = rpm;
    this.telemetry.nitro = this.nitro;
    this.telemetry.sliding = sliding;
    this.telemetry.slipAngle = slipAngle;
    this.telemetry.nitroActive = this.nitroActive;
    this.telemetry.airborne = !grounded;
    this.telemetry.lateralG = lateralAccel / 9.81;
    this.telemetry.shake = grounded ? this.shakeLevel : 0;
    this.telemetry.rollingLoad = this.rollingLoad;
    this.telemetry.hazardGrip = this.hazardGrip;
    this.telemetry.hazardDrag = this.hazardDrag;
    for (let i = 0; i < 4; i++) {
      this.telemetry.surfaces[i] = this.wheelSurface[i];
      this.telemetry.surfaceGrips[i] = this.surfaceGrip[i];
    }

    for (let i = 0; i < 4; i++) {
      this.wheelSpin[i] += (fwdSpeed / c.wheels.radius) * dt;
    }

    return this.telemetry;
  }
}
