import type { GlbRoadMetrics } from './glbMaps';
import type { TrackData } from './track';

/** World-space triangle mesh of the drivable road inside a loaded GLB map. */
export interface GlbRoadSurface {
  positions: Float32Array;
  indices: Uint32Array;
}

/**
 * Measure the GLB road around the JSON centerline: barrier line flush with the visible road
 * edge, visible road height per sample, and the median road half-width.
 */
export function computeGlbRoadMetrics(road: GlbRoadSurface, track: TrackData): GlbRoadMetrics {
  const samples = track.samples;
  const n = samples.length;
  const sx = new Float32Array(n);
  const sz = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    sx[i] = samples[i].pos.x;
    sz[i] = samples[i].pos.z;
  }
  const maxLat = new Float32Array(n);
  const ySum = new Float64Array(n);
  const yCnt = new Uint32Array(n);
  const p = road.positions;
  for (let k = 0; k + 2 < p.length; k += 3) {
    const x = p[k];
    const y = p[k + 1];
    const z = p[k + 2];
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < n; i++) {
      const dx = x - sx[i];
      const dz = z - sz[i];
      const d = dx * dx + dz * dz;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    const lat = Math.sqrt(bestD);
    if (lat > maxLat[best]) maxLat[best] = lat;
    ySum[best] += y;
    yCnt[best]++;
  }

  // Fill sparse buckets from neighbouring samples and take the local maximum so a barrier
  // never cuts into the road at a corner.
  const span = Math.max(1, Math.round(4 / track.ds));
  const edge = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let m = 0;
    for (let j = -span; j <= span; j++) {
      const v = maxLat[((i + j) % n + n) % n];
      if (v > m) m = v;
    }
    edge[i] = m;
  }
  const valid = Array.from(edge).filter((v) => v > 0.5).sort((a, b) => a - b);
  const median = valid.length ? valid[Math.floor(valid.length / 2)] : track.halfWidth;
  const barrierOffsets: number[] = new Array(n);
  const roadY: number[] = new Array(n);
  let lastEdge = median;
  let lastY = samples[0]?.pos.y ?? 0;
  for (let i = 0; i < n; i++) {
    if (edge[i] > 0.5) lastEdge = edge[i];
    barrierOffsets[i] = Math.max(3.0, lastEdge + 0.1);
    if (yCnt[i] > 0) lastY = ySum[i] / yCnt[i];
    roadY[i] = lastY;
  }
  return { barrierOffsets, roadY, halfWidth: Math.max(3.0, median) };
}
