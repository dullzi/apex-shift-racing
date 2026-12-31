import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { barrierOffsetAt, type TrackData } from './track';
import { VEHICLE_CONFIG } from '../vehicle/config';

const RAY_COLOR: [number, number, number] = [1, 0.85, 0.15];
const LEFT_COLOR: [number, number, number] = [0.2, 0.9, 1];
const RIGHT_COLOR: [number, number, number] = [1, 0.3, 0.85];
const POST_COLOR: [number, number, number] = [1, 1, 1];

/**
 * F4 overlay: draws the downward ground raycast along with the barrier collision lines on
 * both sides of the car, so ground contact and wall placement can be checked visually.
 */
export class PhysicsDebugOverlay {
  readonly group = new THREE.Group();
  visible = false;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly positions = new Float32Array(4096 * 3);
  private readonly colors = new Float32Array(4096 * 3);
  private readonly carBox: THREE.LineSegments;
  private count = 0;

  constructor(scene: THREE.Scene) {
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    const lines = new THREE.LineSegments(
      this.geometry,
      new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, opacity: 0.95 }),
    );
    lines.frustumCulled = false;
    lines.renderOrder = 999;
    const c = VEHICLE_CONFIG.chassis;
    const box = new THREE.EdgesGeometry(
      new THREE.BoxGeometry(c.halfWidth * 2, c.halfHeight * 2, c.halfLength * 2),
    );
    this.carBox = new THREE.LineSegments(
      box,
      new THREE.LineBasicMaterial({ color: 0x7cff5a, depthTest: false, transparent: true, opacity: 0.95 }),
    );
    this.carBox.frustumCulled = false;
    this.carBox.renderOrder = 999;
    this.group.add(lines, this.carBox);
    this.group.visible = false;
    scene.add(this.group);
  }

  toggle() {
    this.visible = !this.visible;
    this.group.visible = this.visible;
  }

  private segment(a: THREE.Vector3, b: THREE.Vector3, color: [number, number, number]) {
    if (this.count >= 4096) return;
    const i = this.count * 6;
    this.positions[i] = a.x;
    this.positions[i + 1] = a.y;
    this.positions[i + 2] = a.z;
    this.positions[i + 3] = b.x;
    this.positions[i + 4] = b.y;
    this.positions[i + 5] = b.z;
    for (let k = 0; k < 2; k++) {
      this.colors[i + k * 3] = color[0];
      this.colors[i + k * 3 + 1] = color[1];
      this.colors[i + k * 3 + 2] = color[2];
    }
    this.count++;
  }

  update(
    track: TrackData,
    world: RAPIER.World,
    body: RAPIER.RigidBody,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion,
    hintIndex: number,
  ) {
    if (!this.visible) return;
    this.count = 0;
    const n = track.samples.length;
    const half = 60;
    const left = new THREE.Vector3();
    const right = new THREE.Vector3();
    const prevL = new THREE.Vector3();
    const prevR = new THREE.Vector3();
    const top = new THREE.Vector3();
    for (let k = -half; k <= half; k++) {
      const idx = ((hintIndex + k) % n + n) % n;
      const sm = track.samples[idx];
      const off = barrierOffsetAt(track, sm.s);
      const baseY = (track.roadY?.[idx] ?? sm.pos.y) + 0.08;
      left.set(sm.pos.x - sm.right.x * off, baseY, sm.pos.z - sm.right.z * off);
      right.set(sm.pos.x + sm.right.x * off, baseY, sm.pos.z + sm.right.z * off);
      if (k > -half) {
        this.segment(prevL, left, LEFT_COLOR);
        this.segment(prevR, right, RIGHT_COLOR);
      }
      if ((k + half) % 10 === 0) {
        top.copy(left);
        top.y += 1.4;
        this.segment(left, top, POST_COLOR);
        top.copy(right);
        top.y += 1.4;
        this.segment(right, top, POST_COLOR);
      }
      prevL.copy(left);
      prevR.copy(right);
    }

    const origin = new THREE.Vector3(carPos.x, carPos.y + 3, carPos.z);
    const ray = new RAPIER.Ray(origin, { x: 0, y: -1, z: 0 });
    const hit = world.castRay(ray, 30, true, undefined, undefined, undefined, body);
    if (hit) {
      const ground = new THREE.Vector3(origin.x, origin.y - hit.timeOfImpact, origin.z);
      this.segment(origin, ground, RAY_COLOR);
      this.segment(
        new THREE.Vector3(ground.x - 0.3, ground.y, ground.z),
        new THREE.Vector3(ground.x + 0.3, ground.y, ground.z),
        RAY_COLOR,
      );
    }

    this.geometry.setDrawRange(0, this.count * 2);
    (this.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    this.carBox.position.copy(carPos);
    this.carBox.quaternion.copy(carQuat);
  }
}
