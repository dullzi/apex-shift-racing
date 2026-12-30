import * as THREE from 'three';
import type { Vehicle } from '../vehicle/Vehicle';
import { Cockpit } from './cockpit';

export type CameraMode = 'chase' | 'hood' | 'cockpit';

export const CAMERA_MODE_LABELS: Record<CameraMode, string> = {
  chase: 'Chase',
  hood: 'Kap Mesin',
  cockpit: 'Kokpit Pengendara',
};

const MODE_ORDER: CameraMode[] = ['chase', 'hood', 'cockpit'];

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  readonly cockpit: Cockpit;
  mode: CameraMode = 'chase';

  private smoothedPos = new THREE.Vector3();
  private smoothedLook = new THREE.Vector3();
  private smoothedFov = 62;
  private initialized = false;
  private shakeTime = 0;

  private forward = new THREE.Vector3();
  private up = new THREE.Vector3();
  private right = new THREE.Vector3();
  private targetPos = new THREE.Vector3();
  private targetLook = new THREE.Vector3();
  private flatForward = new THREE.Vector3();
  private carPos = new THREE.Vector3();

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(62, aspect, 0.08, 900);
    this.camera.position.set(0, 6, -12);
    this.cockpit = new Cockpit();
    this.camera.add(this.cockpit.group);
  }

  cycle() {
    const i = MODE_ORDER.indexOf(this.mode);
    this.mode = MODE_ORDER[(i + 1) % MODE_ORDER.length];
    this.snap();
  }

  snap() {
    this.initialized = false;
  }

  resize(aspect: number) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  update(dt: number, vehicle: Vehicle) {
    const t = vehicle.body.translation();
    const q = vehicle.body.rotation();
    this.carPos.set(t.x, t.y, t.z);
    this.forward.set(0, 0, 1).applyQuaternion(q as unknown as THREE.Quaternion);
    this.up.set(0, 1, 0).applyQuaternion(q as unknown as THREE.Quaternion);
    this.right.crossVectors(this.up, this.forward).normalize();

    const speed = Math.abs(vehicle.telemetry.signedSpeed);
    const nitro = vehicle.telemetry.nitroActive ? 1 : 0;
    const baseFov = this.mode === 'chase' ? 62 : this.mode === 'hood' ? 70 : 74;
    const targetFov = baseFov + Math.min(1, speed / 70) * 8 + nitro * 10;
    const fovLambda = nitro ? 4 : 2.5;

    this.cockpit.group.visible = this.mode === 'cockpit';

    if (this.mode === 'chase') {
      this.flatForward.set(this.forward.x, 0, this.forward.z);
      if (this.flatForward.lengthSq() < 1e-5) this.flatForward.set(0, 0, 1);
      this.flatForward.normalize();

      this.camera.up.set(0, 1, 0);
      const dist = 7.4 + Math.min(1, speed / 70) * 1.6;
      const height = 2.9;
      this.targetPos.copy(this.carPos).addScaledVector(this.flatForward, -dist);
      this.targetPos.y = this.carPos.y + height;
      this.targetLook.copy(this.carPos).addScaledVector(this.flatForward, 4.5);
      this.targetLook.y = this.carPos.y + 1.05;

      if (!this.initialized) {
        this.smoothedPos.copy(this.targetPos);
        this.smoothedLook.copy(this.targetLook);
        this.smoothedFov = targetFov;
        this.initialized = true;
      }
      const posLambda = 6.5;
      const lookLambda = 9;
      this.smoothedPos.lerp(this.targetPos, 1 - Math.exp(-posLambda * dt));
      this.smoothedLook.lerp(this.targetLook, 1 - Math.exp(-lookLambda * dt));

      this.camera.position.copy(this.smoothedPos);
      this.camera.lookAt(this.smoothedLook);
    } else if (this.mode === 'hood') {
      this.camera.up.set(0, 1, 0);
      this.targetPos
        .copy(this.carPos)
        .addScaledVector(this.forward, 0.55)
        .addScaledVector(this.up, 0.44);
      this.camera.position.copy(this.targetPos);
      this.targetLook
        .copy(this.carPos)
        .addScaledVector(this.forward, 24)
        .addScaledVector(this.up, 0.3);
      this.camera.lookAt(this.targetLook);
    } else {
      // Driver's eye point: left-hand seat inside the cabin, rigid to the body.
      this.camera.up.copy(this.up);
      this.targetPos
        .copy(this.carPos)
        .addScaledVector(this.right, -0.34)
        .addScaledVector(this.up, 0.22)
        .addScaledVector(this.forward, -0.34);
      this.camera.position.copy(this.targetPos);
      this.targetLook
        .copy(this.carPos)
        .addScaledVector(this.forward, 30)
        .addScaledVector(this.up, 0.28);
      this.camera.lookAt(this.targetLook);
      this.cockpit.update({
        speedKmh: vehicle.telemetry.speedKmh,
        rpm: vehicle.telemetry.rpm,
        gear: vehicle.telemetry.gear,
        nitro: vehicle.telemetry.nitro,
        nitroActive: vehicle.telemetry.nitroActive,
        steerAngle: vehicle.steerAngle,
      });
    }

    this.smoothedFov += (targetFov - this.smoothedFov) * (1 - Math.exp(-fovLambda * dt));
    if (Math.abs(this.camera.fov - this.smoothedFov) > 0.01) {
      this.camera.fov = this.smoothedFov;
      this.camera.updateProjectionMatrix();
    }

    // Surface shake (concrete rattle, gravel/grass rumble): scales with speed.
    const shake = vehicle.telemetry.shake * Math.min(1, speed / 45);
    if (shake > 0.001) {
      this.shakeTime += dt * (16 + speed * 0.55);
      const t = this.shakeTime;
      const amp = (this.mode === 'cockpit' ? 0.03 : 0.12) * shake;
      const ox = Math.sin(t * 1.31) * 0.6 + Math.sin(t * 2.17 + 1.3) * 0.4;
      const oy = Math.sin(t * 1.73 + 0.7) * 0.6 + Math.sin(t * 2.61 + 2.1) * 0.4;
      const oz = Math.sin(t * 1.53 + 2.2) * 0.5;
      this.camera.position.x += ox * amp;
      this.camera.position.y += oy * amp * 0.8;
      this.camera.position.z += oz * amp;
      this.camera.rotateZ(Math.sin(t * 0.9) * amp * (this.mode === 'cockpit' ? 0.4 : 0.05));
    }
  }
}
