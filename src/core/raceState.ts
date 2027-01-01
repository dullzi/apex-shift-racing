export type RacePhase = 'countdown' | 'racing' | 'finished';

export interface RaceConfig {
  totalLaps: number;
  checkpointCount: number;
  countdownSeconds?: number;
  wrongWayDelay?: number;
  wrongWaySpeed?: number;
}

/**
 * Pure race logic: phase, timers, checkpoint order, lap counting and wrong-way detection.
 * It has no rendering or physics dependencies so it can be unit tested.
 *
 * Checkpoint 0 is the start/finish line. After the flag, `nextCheckpoint` starts at 1 and
 * only the expected checkpoint in sequence advances progress, so skipping checkpoints
 * (cutting the track) or crossing the line backwards never counts as a lap.
 */
export class RaceState {
  readonly totalLaps: number;
  readonly checkpointCount: number;
  readonly countdownSeconds: number;
  readonly wrongWayDelay: number;
  readonly wrongWaySpeed: number;

  phase: RacePhase = 'countdown';
  countdown = 0;
  goFlash = 0;

  lap = 1;
  totalTime = 0;
  lapTime = 0;
  bestLap: number | null = null;
  lapTimes: number[] = [];

  nextCheckpoint = 1;
  lastCheckpoint = 0;
  /** Gates accepted on the current lap; 0 right after start/restart or a finish-line crossing. */
  lapGatesPassed = 0;

  wrongWay = false;
  wrongWayTimer = 0;

  constructor(config: RaceConfig) {
    this.totalLaps = config.totalLaps;
    this.checkpointCount = config.checkpointCount;
    this.countdownSeconds = config.countdownSeconds ?? 3;
    this.wrongWayDelay = config.wrongWayDelay ?? 2;
    this.wrongWaySpeed = config.wrongWaySpeed ?? 2;
    this.reset();
  }

  reset() {
    this.phase = 'countdown';
    this.countdown = this.countdownSeconds;
    this.goFlash = 0;
    this.lap = 1;
    this.totalTime = 0;
    this.lapTime = 0;
    this.bestLap = null;
    this.lapTimes = [];
    this.nextCheckpoint = 1;
    this.lastCheckpoint = 0;
    this.lapGatesPassed = 0;
    this.wrongWay = false;
    this.wrongWayTimer = 0;
  }

  /** True while driving is locked (countdown and results). */
  get locked(): boolean {
    return this.phase !== 'racing';
  }

  get finished(): boolean {
    return this.phase === 'finished';
  }

  /**
   * Advance timers by one fixed physics step.
   * @param vAlong car velocity projected onto the track's forward direction (m/s), null if unknown.
   */
  fixedUpdate(dt: number, vAlong: number | null) {
    if (this.phase === 'countdown') {
      this.countdown -= dt;
      if (this.countdown <= 0) {
        this.countdown = 0;
        this.phase = 'racing';
        this.goFlash = 0.9;
      }
      return;
    }

    if (this.phase !== 'racing') return;

    this.totalTime += dt;
    this.lapTime += dt;
    if (this.goFlash > 0) this.goFlash = Math.max(0, this.goFlash - dt);

    if (vAlong !== null) {
      if (vAlong < -this.wrongWaySpeed) {
        this.wrongWayTimer += dt;
        if (this.wrongWayTimer >= this.wrongWayDelay) this.wrongWay = true;
      } else if (vAlong > -0.5) {
        this.wrongWayTimer = 0;
        this.wrongWay = false;
      }
    }
  }

  /**
   * Called when a checkpoint sensor is entered.
   * @param index checkpoint index (0 = start/finish)
   * @param vAlong car velocity along the checkpoint's forward direction (m/s)
   * @returns true when the checkpoint was accepted
   */
  passCheckpoint(index: number, vAlong: number): boolean {
    if (this.phase !== 'racing') return false;
    if (index !== this.nextCheckpoint) return false;
    if (vAlong <= 0.5) return false;

    this.lastCheckpoint = index;

    if (index === 0) {
      this.lapTimes.push(this.lapTime);
      if (this.bestLap === null || this.lapTime < this.bestLap) this.bestLap = this.lapTime;
      this.lapGatesPassed = 0;
      if (this.lap >= this.totalLaps) {
        this.phase = 'finished';
      } else {
        this.lap += 1;
        this.lapTime = 0;
        this.nextCheckpoint = 1;
      }
    } else {
      this.lapGatesPassed += 1;
      this.nextCheckpoint = (index + 1) % this.checkpointCount;
    }
    return true;
  }

  /**
   * Final-lap finish-line rescue: a racer who crossed the finish line forward on the last
   * lap after missing a gate still finishes instead of being stuck in the racing phase.
   */
  finishAtLine(): boolean {
    if (this.phase !== 'racing' || this.lap < this.totalLaps) return false;
    if (this.lapGatesPassed === 0) return false;
    this.lapTimes.push(this.lapTime);
    if (this.bestLap === null || this.lapTime < this.bestLap) this.bestLap = this.lapTime;
    this.phase = 'finished';
    return true;
  }

  /**
   * True when crossing the finish line out of order should send the racer back to their last
   * checkpoint. Requires at least one gate taken this lap, so the start-line crossing right
   * after the grid (and a fresh restart) never triggers a false "checkpoint missed" reset.
   */
  shouldResetForMissedGate(): boolean {
    return this.phase === 'racing' && this.lapGatesPassed > 0;
  }

  /** Text shown big in the middle of the screen, or null. */
  get centerMessage(): { text: string; kind: 'count' | 'go' } | null {
    if (this.phase === 'countdown') {
      return { text: String(Math.max(1, Math.ceil(this.countdown))), kind: 'count' };
    }
    if (this.goFlash > 0) return { text: 'GO!', kind: 'go' };
    return null;
  }
}

export function formatRaceTime(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const totalMs = Math.floor(clamped * 1000 + 1e-6);
  const ms = totalMs % 1000;
  const totalSeconds = Math.floor(totalMs / 1000);
  const sec = totalSeconds % 60;
  const min = Math.floor(totalSeconds / 60);
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}
