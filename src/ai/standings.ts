import type { RaceState } from '../core/raceState';
import type { TrackData } from '../world/track';

export interface RacerProgress {
  finished: boolean;
  totalTime: number;
  distance: number;
}

/**
 * Race distance used for live positions: completed checkpoints count for full lap segments
 * (so a car one lap ahead always ranks higher) plus the distance since the last checkpoint.
 */
export function computeRaceDistance(track: TrackData, race: RaceState, sNow: number): number {
  const length = track.length;
  if (race.phase === 'finished') return race.totalLaps * length + (100000 - race.totalTime);
  const cp = track.checkpoints[race.lastCheckpoint];
  let delta = sNow - cp.s;
  delta = ((delta + length / 2) % length + length) % length - length / 2;
  const passedThisLap = race.nextCheckpoint === 0 ? race.checkpointCount - 1 : race.nextCheckpoint - 1;
  const completedLaps = race.lap - 1;
  const spacing = length / race.checkpointCount;
  return (completedLaps * race.checkpointCount + passedThisLap) * spacing + delta;
}

/** Returns racer indices ordered from 1st to last. */
export function rankRacers(items: RacerProgress[]): number[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      if (a.item.finished !== b.item.finished) return a.item.finished ? -1 : 1;
      if (a.item.finished && b.item.finished) return a.item.totalTime - b.item.totalTime;
      return b.item.distance - a.item.distance;
    })
    .map((entry) => entry.index);
}

/**
 * Light rubber banding for AI power: at most +-5% (configurable clamp), proportional to the
 * distance gap to the player over one lap. Positive gap (AI behind the player) gives a small
 * boost; negative gives a small handicap.
 */
export function rubberBandFactor(gapToPlayer: number, trackLength: number, maxDelta = 0.05): number {
  const raw = 1 + (gapToPlayer / Math.max(1, trackLength)) * 0.55;
  return Math.min(1 + maxDelta, Math.max(1 - maxDelta, raw));
}
