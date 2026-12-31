import { GLB_MAP_ORDER } from '../world/glbMaps';
import { buildTrackData, type TrackData } from '../world/track';
import type { Difficulty } from './menuFlow';

export const TIER_ORDER: Difficulty[] = ['easy', 'normal', 'hard'];

export const TIER_LABEL: Record<Difficulty, string> = {
  easy: 'Mudah',
  normal: 'Normal',
  hard: 'Sulit',
};

export const TIER_DESCRIPTION: Record<Difficulty, string> = {
  easy: 'Trek pendek dan lengang. AI melaju pelan tanpa nitro.',
  normal: 'Trek menengah dengan tikungan padat. AI bersaing dengan nitro terbatas.',
  hard: 'Trek panjang dan berkelok. AI agresif memakai nitro penuh.',
};

export interface TrackComplexity {
  id: string;
  lengthM: number;
  turnRad: number;
  score: number;
}

/** Length (km) plus total heading change (radians) — derived from each map's own centreline. */
export function measureTrackComplexity(track: TrackData): { lengthM: number; turnRad: number; score: number } {
  const s = track.samples;
  let turn = 0;
  if (s.length > 2) {
    let prev = Math.atan2(s[1].pos.x - s[0].pos.x, s[1].pos.z - s[0].pos.z);
    for (let i = 2; i < s.length; i++) {
      const dx = s[i].pos.x - s[i - 1].pos.x;
      const dz = s[i].pos.z - s[i - 1].pos.z;
      const h = Math.atan2(dx, dz);
      let d = h - prev;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      turn += Math.abs(d);
      prev = h;
    }
  }
  const lengthM = track.length;
  const score = lengthM / 1000 + 0.35 * turn;
  return { lengthM, turnRad: turn, score };
}

let cachedTiers: Record<Difficulty, string[]> | null = null;
let cachedMetrics: TrackComplexity[] | null = null;

export function trackComplexities(): TrackComplexity[] {
  if (cachedMetrics) return cachedMetrics;
  cachedMetrics = GLB_MAP_ORDER.map((id) => {
    const m = measureTrackComplexity(buildTrackData(id));
    return { id, ...m };
  }).sort((a, b) => a.score - b.score);
  return cachedMetrics;
}

/**
 * Split the 16 maps by measured complexity: 5 easiest → Mudah, 6 middle → Normal,
 * 5 hardest → Sulit. Uses rank order so the groups stay balanced if maps change.
 */
export function trackTiers(): Record<Difficulty, string[]> {
  if (cachedTiers) return cachedTiers;
  const sorted = trackComplexities();
  const easyCount = 5;
  const normalCount = 6;
  cachedTiers = {
    easy: sorted.slice(0, easyCount).map((m) => m.id),
    normal: sorted.slice(easyCount, easyCount + normalCount).map((m) => m.id),
    hard: sorted.slice(easyCount + normalCount).map((m) => m.id),
  };
  return cachedTiers;
}

export function tierOfTrack(id: string): Difficulty {
  const tiers = trackTiers();
  for (const tier of TIER_ORDER) {
    if (tiers[tier].includes(id)) return tier;
  }
  return 'normal';
}
