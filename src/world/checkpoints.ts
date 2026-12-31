import * as THREE from 'three';
import type { TrackData } from './track';

export interface CheckpointSystem {
  /**
   * Index of the checkpoint gate the car crossed moving forward from `prev` to `next`,
   * or -1 when no gate was crossed. Purely geometric: no physics sensor can touch the
   * wheel raycasts and lift the car.
   */
  crossing(prev: THREE.Vector3, next: THREE.Vector3): number;
}

/**
 * One gate plane per checkpoint, spanning the road width and up to the car's jump height.
 * Checkpoint 0 sits on the start/finish line.
 */
export function createCheckpoints(track: TrackData): CheckpointSystem {
  const gates = track.checkpoints.map((cp) => ({
    index: cp.index,
    pos: cp.pos,
    tangent: cp.tangent,
    right: new THREE.Vector3(-cp.tangent.z, 0, cp.tangent.x),
  }));
  const lateralLimit = track.halfWidth + 1.6;

  return {
    crossing(prev, next) {
      for (const g of gates) {
        const dPrev = (prev.x - g.pos.x) * g.tangent.x + (prev.z - g.pos.z) * g.tangent.z;
        const dNext = (next.x - g.pos.x) * g.tangent.x + (next.z - g.pos.z) * g.tangent.z;
        if (dPrev >= 0 || dNext < 0) continue;
        const lateral = (next.x - g.pos.x) * g.right.x + (next.z - g.pos.z) * g.right.z;
        if (Math.abs(lateral) > lateralLimit) continue;
        // The gate plane is unbounded; make sure the crossing actually happens at this gate,
        // not where another part of the circuit crosses the same extended line.
        const u = dPrev / (dPrev - dNext);
        const px = prev.x + (next.x - prev.x) * u;
        const pz = prev.z + (next.z - prev.z) * u;
        if (Math.hypot(px - g.pos.x, pz - g.pos.z) > lateralLimit + 2.5) continue;
        return g.index;
      }
      return -1;
    },
  };
}
