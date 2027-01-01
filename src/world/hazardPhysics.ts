import type * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { Vehicle } from '../vehicle/Vehicle';
import { insideHazard, hazardWorldToLocalOffset, type TrackHazard } from './hazards';

export interface HazardVisualRoot {
  /** Resolve a GLB node by its original node name for dynamic prop sync. */
  getHazardNode(name: string): THREE.Object3D | null;
}

interface SolidBody {
  hazard: TrackHazard;
  body: RAPIER.RigidBody;
  node: THREE.Object3D | null;
  initialLocal: THREE.Vector3 | null;
  initialBody: { x: number; y: number; z: number };
  dynamic: boolean;
}

interface RacerLike {
  vehicle: Vehicle;
}

function isActive(h: TrackHazard, time: number): boolean {
  if (h.period === undefined || h.activeSec === undefined) return true;
  const phase = (((time + (h.phase ?? 0)) % h.period) + h.period) % h.period;
  return phase < h.activeSec;
}

/**
 * Runtime for map hazards:
 *  - slippery / slow zones override tyre grip and rolling drag per racer,
 *  - solid props get Rapier bodies (dynamic ones can be knocked around),
 *  - force zones push the car sideways,
 *  - ramps launch the car upward when crossed at speed.
 */
export class HazardManager {
  readonly hazards: TrackHazard[];
  private solids: SolidBody[] = [];
  private rampInside = new Map<string, Set<string>>();

  constructor(world: RAPIER.World, hazards: TrackHazard[], visualRoot?: HazardVisualRoot | null) {
    this.hazards = hazards;
    for (const h of hazards) {
      if (h.kind !== 'solid') continue;
      const node = h.node && visualRoot ? visualRoot.getHazardNode(h.node) : null;
      const halfH = Math.max(0.3, (h.height ?? 1.0) / 2);
      const y = h.y + halfH + 0.05;
      const dynamic = h.dynamic !== false;
      const bodyDesc = dynamic
        ? RAPIER.RigidBodyDesc.dynamic()
            .setTranslation(h.x, y, h.z)
            .setLinearDamping(0.35)
            .setAngularDamping(1.2)
        : RAPIER.RigidBodyDesc.fixed().setTranslation(h.x, y, h.z);
      if (dynamic) {
        const yaw = h.fx !== undefined && h.fz !== undefined ? Math.atan2(h.fx, h.fz) : 0;
        bodyDesc.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) });
      }
      const body = world.createRigidBody(bodyDesc);
      const colliderDesc =
        h.halfWidth !== undefined && h.halfLength !== undefined
          ? RAPIER.ColliderDesc.cuboid(h.halfWidth, halfH, h.halfLength)
          : RAPIER.ColliderDesc.cylinder(halfH, h.radius ?? 0.55);
      colliderDesc
        .setMass(dynamic ? (h.type.includes('log') ? 220 : 110) : 400)
        .setFriction(0.55)
        .setRestitution(0.25);
      world.createCollider(colliderDesc, body);
      this.solids.push({
        hazard: h,
        body,
        node,
        initialLocal: node ? node.position.clone() : null,
        initialBody: { x: h.x, y, z: h.z },
        dynamic,
      });
      if (node) {
        node.matrixAutoUpdate = true;
      }
    }
  }

  /** Apply slippery/slow/force zones for one vehicle at the given sim time. */
  applyZones(vehicle: Vehicle, time: number, dt: number): void {
    const p = vehicle.body.translation();
    let grip = 1;
    let drag = 0;
    for (const h of this.hazards) {
      if (h.kind !== 'slippery' && h.kind !== 'slow' && h.kind !== 'force') continue;
      if (!isActive(h, time)) continue;
      if (!insideHazard(h, p.x, p.z)) continue;
      if (h.kind === 'slippery') {
        grip = Math.min(grip, h.gripMultiplier ?? 0.5);
        // Mild additional rolling resistance so an oil/water patch bleeds a little speed.
        drag = Math.max(drag, 0.12);
      } else if (h.kind === 'slow') {
        const sm = h.speedMultiplier ?? 0.9;
        drag = Math.max(drag, Math.max(0, (1 / sm - 1) * 0.9));
      } else if (h.kind === 'force' && h.forceStrength) {
        const dir = h.forceX !== undefined && h.forceZ !== undefined ? { x: h.forceX, z: h.forceZ } : { x: 1, z: 0 };
        const v = vehicle.body.linvel();
        const push = h.forceStrength * dt;
        vehicle.body.setLinvel({ x: v.x + dir.x * push, y: v.y, z: v.z + dir.z * push }, true);
      }
    }
    vehicle.setHazardEffect(grip, drag);
  }

  /** Launch cars that cross a ramp trigger at speed; returns how many launched. */
  updateRamps(racers: RacerLike[], _time: number): number {
    let launches = 0;
    for (const r of racers) {
      const body = r.vehicle.body;
      const p = body.translation();
      const v = body.linvel();
      const speed = Math.hypot(v.x, v.z);
      const key = vehicleKey(r.vehicle);
      let inside = this.rampInside.get(key);
      if (!inside) {
        inside = new Set();
        this.rampInside.set(key, inside);
      }
      const grounded = r.vehicle.wheelContact.some(Boolean);
      const nowInside = new Set<string>();
      for (const h of this.hazards) {
        if (h.kind !== 'ramp') continue;
        if (!insideHazard(h, p.x, p.z)) continue;
        nowInside.add(h.id);
        // A car that already sits in the footprint (e.g. it landed short on the
        // ramp) must leave before the ramp can launch it again.
        if (inside.has(h.id)) continue;
        if (Math.abs(p.y - h.y) > 3.5) continue;
        if (!grounded) continue;
        if (speed < 6) continue;
        // Only launch a car travelling along the ramp, never one crossing it
        // sideways or reversing into its back.
        if (h.fx !== undefined && h.fz !== undefined && (v.x * h.fx + v.z * h.fz) / speed < 0.5) continue;
        const vy = Math.max(3.2, Math.min(11, speed * 0.27 + 2.0));
        r.vehicle.launch(vy);
        launches++;
      }
      this.rampInside.set(key, nowInside);
    }
    return launches;
  }

  /** Current world positions of solid hazard bodies (used by tests/diagnostics). */
  solidStates(): Array<{ type: string; x: number; y: number; z: number; dynamic: boolean }> {
    return this.solids.map((s) => {
      const t = s.body.translation();
      return { type: s.hazard.type, x: t.x, y: t.y, z: t.z, dynamic: s.dynamic };
    });
  }

  /** Move the GLB nodes attached to dynamic props so knocked barrels/logs visibly move. */
  syncVisuals(): void {
    for (const s of this.solids) {
      if (!s.dynamic || !s.node || !s.initialLocal || !s.node.parent) continue;
      const t = s.body.translation();
      const off = hazardWorldToLocalOffset(
        s.node.parent,
        t.x - s.initialBody.x,
        t.y - s.initialBody.y,
        t.z - s.initialBody.z,
      );
      s.node.position.copy(s.initialLocal).add(off);
      s.node.updateMatrix();
    }
  }
}

function vehicleKey(v: Vehicle): string {
  return `${v.body.handle}`;
}
