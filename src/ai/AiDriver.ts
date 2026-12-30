import { sampleAtDistance, progressAt, nearestSampleIndex, wrapS, type TrackData } from '../world/track';
import { SURFACES } from '../world/surfaces';
import { NEUTRAL_INPUT, type Vehicle, type VehicleInput } from '../vehicle/Vehicle';
import type { RaceState } from '../core/raceState';

export type AiStyle = 'aggressive' | 'stable' | 'cautious';
export type Difficulty = 'easy' | 'normal' | 'hard';

export interface AiDriverOptions {
  style: AiStyle;
  difficulty: Difficulty;
  seed: number;
}

const DIFFICULTY_PACE: Record<Difficulty, number> = {
  easy: 0.79,
  normal: 0.87,
  hard: 0.98,
};

interface StyleTuning {
  pace: number;
  cornerGrip: number;
  brakeUse: number;
  mistakeRate: number;
  shortcutChance: number;
  lookaheadBase: number;
  lookaheadPerSpeed: number;
}

const STYLE: Record<AiStyle, StyleTuning> = {
  aggressive: { pace: 1.05, cornerGrip: 1.06, brakeUse: 0.34, mistakeRate: 0.05, shortcutChance: 0.5, lookaheadBase: 8.5, lookaheadPerSpeed: 0.38 },
  stable: { pace: 1.0, cornerGrip: 1.0, brakeUse: 0.3, mistakeRate: 0.028, shortcutChance: 0, lookaheadBase: 9, lookaheadPerSpeed: 0.42 },
  cautious: { pace: 0.94, cornerGrip: 0.93, brakeUse: 0.24, mistakeRate: 0.02, shortcutChance: 0, lookaheadBase: 9.5, lookaheadPerSpeed: 0.45 },
};

/** Arcade lateral grip used as the cornering-speed reference (m/s^2 at grip = 1). */
const BASE_LAT_ACCEL = 12.5;
const TOP_SPEED = 76;
const LINE_MARGIN = 2.2;
const STUCK_RESET_TIME = 3;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const norm = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface ShortcutPath {
  points: { x: number; z: number }[];
  stepDist: number;
}

export interface OpponentPos {
  x: number;
  z: number;
  /** Signed forward speed in m/s, used to decide whether to slow behind or pass. */
  speed?: number;
}

/**
 * Drives one car through the same `Vehicle` physics the player uses: the AI only produces
 * throttle / brake / steer / nitro inputs from the track samples, its own telemetry and the
 * measured braking capability of the car.
 */
export class AiDriver {
  readonly style: AiStyle;
  resets = 0;
  resetReasons = { stuck: 0, flipped: 0, missedCheckpoint: 0 };
  difficulty: Difficulty;

  private readonly vehicle: Vehicle;
  private readonly track: TrackData;
  private readonly race: RaceState;
  private readonly styleTuning: StyleTuning;
  private readonly rng: () => number;
  private readonly brakeDecel: number;
  private readonly baseLatAccel: number;

  private pace = 1;
  private lineOffset: number[] = [];
  private lineX: number[] = [];
  private lineZ: number[] = [];
  private allowed: number[] = [];
  private surfaceGrip: number[] = [];
  private shortcutPath: ShortcutPath | null = null;

  private hintIndex = -1;
  private stuckTime = 0;
  private flipTime = 0;

  private mistakeType: 'none' | 'wobble' | 'lift' | 'brakeTap' = 'none';
  private mistakeTime = 0;
  private mistakeCooldown = 2;

  private shortcutActive = false;
  private shortcutIndex = 0;
  private shortcutRolledLap = -1;
  private shortcutTake = false;

  private readonly input: VehicleInput = { ...NEUTRAL_INPUT };
  private lastProgressS = 0;
  private lastIndex = 0;

  constructor(
    vehicle: Vehicle,
    track: TrackData,
    race: RaceState,
    options: AiDriverOptions,
    brakeDecel: number,
    baseLatAccel = BASE_LAT_ACCEL,
  ) {
    this.vehicle = vehicle;
    this.track = track;
    this.race = race;
    this.style = options.style;
    this.difficulty = options.difficulty;
    this.styleTuning = STYLE[options.style];
    this.rng = mulberry32(options.seed);
    this.brakeDecel = brakeDecel;
    this.baseLatAccel = baseLatAccel;
    this.buildLine();
    this.rebuildProfile();
    this.buildShortcutPath();
  }

  get progressS(): number {
    return this.lastProgressS;
  }

  get sampleIndex(): number {
    return this.lastIndex;
  }

  setDifficulty(difficulty: Difficulty) {
    this.difficulty = difficulty;
    this.rebuildProfile();
  }

  reset() {
    this.hintIndex = -1;
    this.stuckTime = 0;
    this.flipTime = 0;
    this.mistakeType = 'none';
    this.mistakeTime = 0;
    this.mistakeCooldown = 2;
    this.shortcutActive = false;
    this.shortcutRolledLap = -1;
    this.shortcutTake = false;
    this.lastProgressS = 0;
    this.lastIndex = 0;
  }

  /** Rebuild the racing line (inside of corners) and the corner/brake speed profile. */
  private rebuildProfile() {
    const { track } = this;
    const n = track.samples.length;
    const t = this.styleTuning;
    this.pace = t.pace * DIFFICULTY_PACE[this.difficulty];

    if (this.surfaceGrip.length !== n) {
      this.surfaceGrip = new Array(n).fill(1);
      for (const range of track.roadRanges) {
        const grip = SURFACES[range.surface].grip;
        for (let i = range.fromIndex; i < range.toIndex && i < n; i++) this.surfaceGrip[i] = grip;
      }
    }

    this.allowed = new Array(n).fill(TOP_SPEED * this.pace);
    for (let i = 0; i < n; i++) {
      const k = Math.max(1e-4, Math.abs(track.samples[i].curvature));
      const aLat = this.baseLatAccel * this.surfaceGrip[i] * t.cornerGrip;
      const vCorner = Math.min(TOP_SPEED, Math.sqrt(aLat / k)) * this.pace;
      this.allowed[i] = vCorner;
    }
    // Backward pass: every sample must be slow enough to brake down from the next one.
    for (let pass = 0; pass < 2; pass++) {
      for (let i = n - 1; i >= 0; i--) {
        const j = (i + 1) % n;
        const aBrake = this.brakeDecel * t.brakeUse * this.surfaceGrip[i];
        const vNext = Math.sqrt(this.allowed[j] * this.allowed[j] + 2 * aBrake * track.ds);
        if (vNext < this.allowed[i]) this.allowed[i] = vNext;
      }
    }
  }

  private buildLine() {
    const { track } = this;
    const n = track.samples.length;
    const maxOffset = track.halfWidth - LINE_MARGIN;
    const gain = 95;
    this.lineOffset = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      let sum = 0;
      let weight = 0;
      for (let k = -8; k <= 8; k++) {
        const c = track.samples[((i + k) % n + n) % n].curvature;
        const w = 1 - Math.abs(k) / 9;
        sum += c * w;
        weight += w;
      }
      const smooth = sum / weight;
      // Positive curvature turns left, so the inside of the corner is on the negative `right` side.
      this.lineOffset[i] = clamp(-smooth * gain, -maxOffset, maxOffset);
    }
    this.lineX = new Array(n);
    this.lineZ = new Array(n);
    for (let i = 0; i < n; i++) {
      const s = track.samples[i];
      this.lineX[i] = s.pos.x + s.right.x * this.lineOffset[i];
      this.lineZ[i] = s.pos.z + s.right.z * this.lineOffset[i];
    }
  }

  private buildShortcutPath() {
    const pts = this.track.shortcut.curve.getSpacedPoints(80);
    const points = pts.map((p) => ({ x: p.x, z: p.z }));
    let len = 0;
    for (let i = 1; i < points.length; i++) len += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
    this.shortcutPath = { points, stepDist: len / Math.max(1, points.length - 1) };
  }

  private linePoint(s: number): { x: number; z: number } {
    const { track } = this;
    const n = track.samples.length;
    const wrapped = wrapS(track, s);
    const f = wrapped / track.ds;
    const i0 = Math.floor(f) % n;
    const i1 = (i0 + 1) % n;
    const t = f - Math.floor(f);
    return {
      x: this.lineX[i0] + (this.lineX[i1] - this.lineX[i0]) * t,
      z: this.lineZ[i0] + (this.lineZ[i1] - this.lineZ[i0]) * t,
    };
  }

  /** Called once per fixed step while the race is running. Returns the inputs for the vehicle. */
  update(dt: number, others: OpponentPos[], rubberBand = 1): VehicleInput {
    const { track, vehicle, race } = this;
    const body = this.vehicle.body;
    const pos = body.translation();
    const vel = body.linvel();
    const speed = Math.max(0, vehicle.telemetry.signedSpeed);
    const fwd = vehicle.forward;
    const heading = Math.atan2(fwd.x, fwd.z);
    const input = this.input;
    input.throttle = 0;
    input.brake = 0;
    input.steer = 0;
    input.handbrake = false;
    input.nitro = false;

    // --- Recovery: stuck or flipped -------------------------------------
    if (!race.finished) {
      const up = vehicle.up;
      if (speed < 1.5) this.stuckTime += dt;
      else this.stuckTime = 0;
      if (up.y < 0.3) this.flipTime += dt;
      else this.flipTime = 0;
      if (this.stuckTime > STUCK_RESET_TIME || this.flipTime > 1.2) {
        this.resetToCheckpoint(this.stuckTime > STUCK_RESET_TIME ? 'stuck' : 'flipped');
        this.stuckTime = 0;
        this.flipTime = 0;
        return input;
      }
    }

    // --- Shortcut (aggressive only, occasionally) ------------------------
    if (this.shortcutActive) {
      this.driveShortcut(dt, speed, heading, input, rubberBand);
      return input;
    }

    const prog = progressAt(track, pos.x, pos.z, this.hintIndex);
    this.hintIndex = prog.index;
    this.lastIndex = prog.index;
    this.lastProgressS = prog.s;

    // Missed a checkpoint gate (e.g. pushed wide in traffic): go back and take it again.
    if (!race.finished) {
      const expected = track.checkpoints[race.nextCheckpoint];
      const beyond = wrapS(track, prog.s - expected.s);
      if (beyond > 30 && beyond < track.length * 0.45) {
        this.resetToCheckpoint('missedCheckpoint');
        return input;
      }
    }

    if (
      this.styleTuning.shortcutChance > 0 &&
      !race.finished &&
      prog.s >= track.shortcut.entryS - 34 &&
      prog.s <= track.shortcut.entryS + 4 &&
      this.shortcutRolledLap !== race.lap
    ) {
      this.shortcutRolledLap = race.lap;
      this.shortcutTake = this.rng() < this.styleTuning.shortcutChance;
    }
    const trafficNear = others.some((o) => Math.hypot(o.x - pos.x, o.z - pos.z) < 18);
    if (this.shortcutTake && !trafficNear && prog.s >= track.shortcut.entryS - 16 && prog.s <= track.shortcut.entryS + 6) {
      this.shortcutTake = false;
      this.shortcutActive = true;
      this.shortcutIndex = this.nearestShortcutIndex(pos.x, pos.z);
      this.driveShortcut(dt, speed, heading, input, rubberBand);
      return input;
    }

    // --- Steering toward the racing line + overtaking -------------------
    const t = this.styleTuning;
    const lookahead = t.lookaheadBase + speed * t.lookaheadPerSpeed;
    const targetS = prog.s + lookahead;
    let targetX = this.linePoint(targetS).x;
    let targetZ = this.linePoint(targetS).z;

    let targetLat: number | null = null;
    let trafficCap = Infinity;
    const sm = sampleAtDistance(track, prog.s + Math.min(8, lookahead * 0.5));
    const myLineLat = this.lineOffset[sm.index];
    for (const o of others) {
      const dx = o.x - pos.x;
      const dz = o.z - pos.z;
      const ahead = dx * fwd.x + dz * fwd.z;
      if (ahead < 0.5 || ahead > 20) continue;
      const rightX = -fwd.z;
      const rightZ = fwd.x;
      const side = dx * rightX + dz * rightZ;
      if (Math.abs(side) > 2.6) continue;
      const otherLat = (o.x - sm.pos.x) * sm.right.x + (o.z - sm.pos.z) * sm.right.z;
      const otherSpeed = o.speed ?? speed;
      const tightCorner = Math.abs(track.samples[prog.index].curvature) > 0.012;
      if (tightCorner) {
        // In the hairpin / chicanes, queue behind the car ahead instead of going three-wide.
        if (ahead < 7 && Math.abs(side) < 2.4 && speed > otherSpeed + 0.5) {
          trafficCap = Math.min(trafficCap, Math.max(2, otherSpeed - 0.3));
        }
        continue;
      }
      // Pick the side away from where the other car sits, then move a full car width further.
      const passRight = otherLat < myLineLat - 0.2 ? true : otherLat > myLineLat + 0.2 ? false : side < 0;
      targetLat = clamp(otherLat + (passRight ? 2.8 : -2.8), -(track.halfWidth - 2.1), track.halfWidth - 2.1);
      if (ahead < 3.2 && speed > otherSpeed + 0.5) {
        trafficCap = Math.min(trafficCap, Math.max(2, otherSpeed - 0.3));
      }
    }
    if (targetLat !== null) {
      const row = sampleAtDistance(track, targetS);
      targetX = row.pos.x + row.right.x * targetLat;
      targetZ = row.pos.z + row.right.z * targetLat;
    }

    const desired = Math.atan2(targetX - pos.x, targetZ - pos.z);
    let steer = clamp(-norm(desired - heading) * 2.0, -1, 1);

    // --- Speed control ---------------------------------------------------
    let targetSpeed = this.allowed[prog.index];
    // Look slightly ahead too: a sharper corner a few metres ahead may need a lower speed.
    for (let d = 6; d <= 6 + speed * 1.4; d += 6) {
      const idx = (prog.index + Math.round(d / track.ds)) % track.samples.length;
      const aBrake = this.brakeDecel * t.brakeUse * this.surfaceGrip[idx];
      const vAllowed = Math.sqrt(this.allowed[idx] * this.allowed[idx] + 2 * aBrake * Math.max(0, d - 2));
      if (vAllowed < targetSpeed) targetSpeed = vAllowed;
    }
    targetSpeed = Math.min(targetSpeed, trafficCap) * rubberBand;

    let throttle = 1;
    let brake = 0;
    if (speed > targetSpeed + 1.2) {
      throttle = 0;
      brake = clamp((speed - targetSpeed) / 3.5, 0, 1);
    } else if (speed > targetSpeed - 0.5) {
      throttle = 0.35;
    }
    if (rubberBand < 1) throttle *= rubberBand;

    // --- Occasional small mistakes --------------------------------------
    this.mistakeCooldown -= dt;
    if (this.mistakeType === 'none' && this.mistakeCooldown <= 0 && speed > 12 && this.rng() < t.mistakeRate * dt) {
      const roll = this.rng();
      this.mistakeType = roll < 0.45 ? 'wobble' : roll < 0.78 ? 'lift' : 'brakeTap';
      this.mistakeTime = this.mistakeType === 'brakeTap' ? 0.35 : 0.55 + this.rng() * 0.55;
      this.mistakeCooldown = 6 + this.rng() * 8;
    }
    if (this.mistakeType !== 'none') {
      this.mistakeTime -= dt;
      if (this.mistakeType === 'wobble') {
        steer = clamp(steer + Math.sin(this.mistakeTime * 17) * 0.22, -1, 1);
      } else if (this.mistakeType === 'lift') {
        throttle = Math.min(throttle, 0.15);
      } else {
        throttle = 0;
        brake = Math.max(brake, 0.3);
      }
      if (this.mistakeTime <= 0) this.mistakeType = 'none';
    }

    input.throttle = clamp(throttle, 0, 1);
    input.brake = clamp(brake, 0, 1);
    input.steer = steer;

    // Keep speed below the corner limit with nitro only when calm and straight.
    if (vehicle.nitro > 0.4 && Math.abs(steer) < 0.12 && targetSpeed > speed + 3 && this.mistakeType === 'none') {
      input.nitro = true;
    }
    void vel;
    return input;
  }

  private driveShortcut(dt: number, speed: number, heading: number, input: VehicleInput, rubberBand: number) {
    const path = this.shortcutPath!;
    const pts = path.points;
    const body = this.vehicle.body;
    const pos = body.translation();
    const prog = nearestShortcutProbe(pts, pos.x, pos.z, this.shortcutIndex, 14);
    this.shortcutIndex = Math.max(this.shortcutIndex, prog);

    if (this.shortcutIndex >= pts.length - 3) {
      this.shortcutActive = false;
      this.hintIndex = nearestSampleIndex(this.track, pos.x, pos.z, -1);
      this.lastIndex = this.hintIndex;
      return;
    }

    const lookPts = clamp(Math.round((4 + speed * 0.24) / Math.max(0.5, path.stepDist)), 1, 9);
    const ti = Math.min(pts.length - 1, this.shortcutIndex + lookPts);
    const target = pts[ti];
    const desired = Math.atan2(target.x - pos.x, target.z - pos.z);
    let steer = clamp(-norm(desired - heading) * 2.1, -1, 1);

    // Speed limit from the curvature of the gravel path itself.
    const t = this.styleTuning;
    const gravelGrip = SURFACES.gravel.grip;
    let targetSpeed = 34 * this.pace;
    const aBrake = this.brakeDecel * t.brakeUse * gravelGrip;
    for (let k = 0; k < 10; k++) {
      const i = Math.min(pts.length - 2, this.shortcutIndex + k);
      const a = pts[i];
      const b = pts[i + 1];
      const c = pts[Math.min(pts.length - 1, i + 2)];
      const h1 = Math.atan2(b.x - a.x, b.z - a.z);
      const h2 = Math.atan2(c.x - b.x, c.z - b.z);
      const kappa = Math.abs(norm(h2 - h1)) / Math.max(0.5, path.stepDist);
      if (kappa > 1e-4) {
        const vCorner = Math.sqrt((this.baseLatAccel * gravelGrip * t.cornerGrip) / kappa) * this.pace;
        const d = k * path.stepDist;
        targetSpeed = Math.min(targetSpeed, Math.sqrt(vCorner * vCorner + 2 * aBrake * d));
      }
    }
    targetSpeed *= rubberBand;

    let throttle = 1;
    let brake = 0;
    if (speed > targetSpeed + 1.2) {
      throttle = 0;
      brake = clamp((speed - targetSpeed) / 3.5, 0, 1);
    }
    if (rubberBand < 1) throttle *= rubberBand;

    if (this.mistakeType === 'wobble') {
      steer = clamp(steer + Math.sin(this.mistakeTime * 17) * 0.2, -1, 1);
      this.mistakeTime -= dt;
      if (this.mistakeTime <= 0) this.mistakeType = 'none';
    }
    input.throttle = clamp(throttle, 0, 1);
    input.brake = clamp(brake, 0, 1);
    input.steer = steer;
    input.nitro = false;
  }

  private nearestShortcutIndex(x: number, z: number): number {
    const pts = this.shortcutPath!.points;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const d = (pts[i].x - x) * (pts[i].x - x) + (pts[i].z - z) * (pts[i].z - z);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  private resetToCheckpoint(reason: 'stuck' | 'flipped' | 'missedCheckpoint') {
    const { track, race, vehicle } = this;
    const cp = track.checkpoints[race.lastCheckpoint];
    const yaw = Math.atan2(cp.tangent.x, cp.tangent.z);
    vehicle.reset(cp.pos.x, cp.pos.y + 0.75, cp.pos.z, yaw);
    race.wrongWay = false;
    race.wrongWayTimer = 0;
    this.resets++;
    this.resetReasons[reason]++;
    this.hintIndex = -1;
    this.shortcutActive = false;
    this.mistakeType = 'none';
  }
}

function nearestShortcutProbe(pts: { x: number; z: number }[], x: number, z: number, from: number, window: number): number {
  let best = from;
  let bestD = Infinity;
  const end = Math.min(pts.length, from + window);
  for (let i = from; i < end; i++) {
    const d = (pts[i].x - x) * (pts[i].x - x) + (pts[i].z - z) * (pts[i].z - z);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  if (bestD > 36) {
    // Fell far behind the window: search globally so the driver can re-join the path.
    for (let i = 0; i < pts.length; i++) {
      const d = (pts[i].x - x) * (pts[i].x - x) + (pts[i].z - z) * (pts[i].z - z);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
  }
  return best;
}
