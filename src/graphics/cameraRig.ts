import * as THREE from 'three';
import type { Vehicle } from '../vehicle/Vehicle';

export type CameraMode = 'chase' | 'hood' | 'interior';

export const CAMERA_MODE_LABELS: Record<CameraMode, string> = {
  chase: 'Chase',
  hood: 'Kap Mesin',
  interior: 'Dalam Kabin',
};

const MODE_ORDER: CameraMode[] = ['chase', 'hood', 'interior'];

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  mode: CameraMode = 'chase';

  private smoothedPos = new THREE.Vector3();
  private smoothedLook = new THREE.Vector3();
  private smoothedFov = 62;
  private initialized = false;
  private shakeTime = 0;

  private forward = new THREE.Vector3();
  private up = new THREE.Vector3();
  private targetPos = new THREE.Vector3();
  private targetLook = new THREE.Vector3();
  private flatForward = new THREE.Vector3();
  private carPos = new THREE.Vector3();

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(62, aspect, 0.08, 900);
    this.camera.position.set(0, 6, -12);
  }

  cycle() {
    const i = MODE_ORDER.indexOf(this.mode);
    this.mode = MODE_ORDER[(i + 1) % MODE_ORDER.length];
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

    const speed = Math.abs(vehicle.telemetry.signedSpeed);
    const nitro = vehicle.telemetry.nitroActive ? 1 : 0;
    const baseFov = this.mode === 'chase' ? 62 : 70;
    const targetFov = baseFov + Math.min(1, speed / 70) * 8 + nitro * 10;
    const fovLambda = nitro ? 4 : 2.5;

    if (this.mode === 'chase') {
      this.flatForward.set(this.forward.x, 0, this.forward.z);
      if (this.flatForward.lengthSq() < 1e-5) this.flatForward.set(0, 0, 1);
      this.flatForward.normalize();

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
    } else {
      const offset = this.mode === 'hood' ? { x: 0, y: 0.44, z: 0.55 } : { x: 0, y: 0.5, z: -0.18 };
      this.targetPos
        .copy(this.carPos)
        .addScaledVector(this.forward, offset.z)
        .addScaledVector(this.up, offset.y);
      this.camera.position.copy(this.targetPos);
      this.targetLook
        .copy(this.carPos)
        .addScaledVector(this.forward, 24)
        .addScaledVector(this.up, this.mode === 'hood' ? 0.3 : 0.42);
      this.camera.lookAt(this.targetLook);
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
      const amp = 0.12 * shake;
      const ox = Math.sin(t * 1.31) * 0.6 + Math.sin(t * 2.17 + 1.3) * 0.4;
      const oy = Math.sin(t * 1.73 + 0.7) * 0.6 + Math.sin(t * 2.61 + 2.1) * 0.4;
      const oz = Math.sin(t * 1.53 + 2.2) * 0.5;
      this.camera.position.x += ox * amp;
      this.camera.position.y += oy * amp * 0.8;
      this.camera.position.z += oz * amp;
      this.camera.rotateZ(Math.sin(t * 0.9) * amp * 0.05);
    }
  }
}
