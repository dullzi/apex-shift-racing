import * as THREE from 'three';

export interface CockpitTelemetry {
  speedKmh: number;
  rpm: number;
  gear: number;
  nitro: number;
  nitroActive: boolean;
  steerAngle: number;
}

function box(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.position.set(x, y, z);
  return mesh;
}

/**
 * First-person cockpit interior, built in camera space so it stays locked to the
 * driver's eye point in every car model. Only visible in the 'cockpit' camera mode.
 */
export class Cockpit {
  readonly group = new THREE.Group();
  private wheel = new THREE.Group();
  private displayCanvas: HTMLCanvasElement;
  private displayCtx: CanvasRenderingContext2D;
  private displayTexture: THREE.CanvasTexture;
  private lastSpeed = -1;
  private lastGear = -1;
  private lastRpm = -1;
  private lastNitro = -1;
  private lastNitroActive = false;

  constructor() {
    this.group.visible = false;
    this.buildShell();
    this.buildWheel();
    this.displayCanvas = document.createElement('canvas');
    this.displayCanvas.width = 512;
    this.displayCanvas.height = 256;
    this.displayCtx = this.displayCanvas.getContext('2d')!;
    this.displayTexture = new THREE.CanvasTexture(this.displayCanvas);
    this.displayTexture.colorSpace = THREE.SRGBColorSpace;
    this.buildDisplay();
    this.drawDisplay(0, 0, 1, 0, false);
  }

  private buildShell() {
    const dash = new THREE.MeshStandardMaterial({ color: 0x1a1d2a, roughness: 0.78, metalness: 0.12 });
    const trim = new THREE.MeshStandardMaterial({ color: 0x0c0e16, roughness: 0.6, metalness: 0.3 });
    const accent = new THREE.MeshStandardMaterial({
      color: 0x123b46,
      emissive: 0x2be7ff,
      emissiveIntensity: 0.7,
      roughness: 0.4,
    });
    const hoodMat = new THREE.MeshStandardMaterial({ color: 0x232838, roughness: 0.3, metalness: 0.72 });

    // Dashboard: a gentle shelf receding toward the windshield, plus the face the driver sees.
    const dashTop = box(2.7, 0.07, 0.62, dash, 0, -0.29, -1.16);
    dashTop.rotation.x = 0.16;
    this.group.add(dashTop);
    const dashFace = box(2.5, 0.5, 0.1, dash, 0, -0.67, -0.82);
    dashFace.rotation.x = -0.12;
    this.group.add(dashFace);
    // Thin ambient light strip along the dash lip.
    const strip = box(2.1, 0.014, 0.014, accent, 0, -0.265, -0.87);
    strip.rotation.x = -0.12;
    this.group.add(strip);

    // Instrument binnacle hood above the cluster, behind the steering wheel.
    const binnacle = box(0.6, 0.05, 0.24, trim, -0.3, -0.24, -0.85);
    binnacle.rotation.x = -0.28;
    this.group.add(binnacle);

    // Centre console with a small glowing screen.
    const console3d = box(0.44, 0.28, 0.34, trim, 0.6, -0.43, -1.02);
    console3d.rotation.y = -0.32;
    console3d.rotation.x = 0.4;
    this.group.add(console3d);
    const screen = box(0.26, 0.12, 0.012, accent, 0.6, -0.36, -1.09);
    screen.rotation.y = -0.32;
    screen.rotation.x = 0.4;
    this.group.add(screen);

    // A-pillars, roof header and roof lining frame the windshield.
    for (const sx of [-1, 1]) {
      const ap = box(0.065, 1.02, 0.065, trim, sx * 0.9, 0.04, -0.82);
      ap.rotation.z = sx * 0.24;
      ap.rotation.x = 0.08;
      this.group.add(ap);
      this.group.add(box(1.0, 0.04, 0.1, trim, sx * 1.32, -0.26, -0.82));
    }
    const header = box(2.1, 0.07, 0.1, trim, 0, 0.43, -0.82);
    header.rotation.x = 0.1;
    this.group.add(header);
    this.group.add(box(2.6, 0.3, 0.1, trim, 0, 0.62, -0.82));

    // Rear-view mirror hanging from the header.
    this.group.add(box(0.045, 0.08, 0.045, trim, 0, 0.38, -0.82));
    const mirror = box(0.32, 0.075, 0.03, new THREE.MeshStandardMaterial({
      color: 0x101a28,
      roughness: 0.12,
      metalness: 0.9,
      emissive: 0x0c2d48,
      emissiveIntensity: 0.8,
    }), 0, 0.33, -0.82);
    mirror.rotation.x = -0.08;
    this.group.add(mirror);

    // Hood visible past the windshield base.
    const hood = box(1.9, 0.03, 0.95, hoodMat, 0, -0.4, -1.66);
    hood.rotation.x = -0.2;
    this.group.add(hood);
    const hoodTrim = box(0.05, 0.034, 0.95, accent, 0, -0.398, -1.66);
    hoodTrim.rotation.x = -0.2;
    this.group.add(hoodTrim);

    // Soft cabin fill light so the dark interior reads against the night scene.
    const cabinLight = new THREE.PointLight(0xa8c8ff, 0.55, 3.2, 2);
    cabinLight.position.set(0.1, 0.3, 0.25);
    this.group.add(cabinLight);
  }

  private buildWheel() {
    this.wheel.position.set(-0.3, -0.36, -0.68);
    this.wheel.rotation.x = 0.36;

    const rimMat = new THREE.MeshStandardMaterial({ color: 0x15161f, roughness: 0.42, metalness: 0.35 });
    const spokeMat = new THREE.MeshStandardMaterial({ color: 0x8b93a6, roughness: 0.32, metalness: 0.82 });
    const accent = new THREE.MeshStandardMaterial({
      color: 0x123b46,
      emissive: 0x2be7ff,
      emissiveIntensity: 0.8,
      roughness: 0.4,
    });

    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.021, 14, 44), rimMat);
    this.wheel.add(rim);

    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.05, 20), spokeMat);
    hub.rotation.x = Math.PI / 2;
    this.wheel.add(hub);
    const hubCap = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.055, 16), accent);
    hubCap.rotation.x = Math.PI / 2;
    this.wheel.add(hubCap);

    for (const sx of [-1, 1]) {
      const spoke = box(0.135, 0.022, 0.016, spokeMat, sx * 0.085, -0.02, 0);
      spoke.rotation.z = sx * -0.2;
      this.wheel.add(spoke);
    }
    this.wheel.add(box(0.024, 0.125, 0.016, spokeMat, 0, -0.085, 0));

    this.group.add(this.wheel);
  }

  private buildDisplay() {
    const mat = new THREE.MeshBasicMaterial({ map: this.displayTexture, toneMapped: false });
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.16), mat);
    screen.position.set(-0.3, -0.39, -0.75);
    screen.rotation.x = 0.1;
    this.group.add(screen);
  }

  private drawDisplay(speedKmh: number, rpm: number, gear: number, nitro: number, nitroActive: boolean) {
    const c = this.displayCtx;
    const W = 512;
    const H = 256;
    c.fillStyle = '#04080f';
    c.fillRect(0, 0, W, H);
    c.strokeStyle = 'rgba(61,242,255,0.65)';
    c.lineWidth = 6;
    c.strokeRect(8, 8, W - 16, H - 16);

    c.fillStyle = '#3df2ff';
    c.font = '700 26px "Segoe UI", sans-serif';
    c.fillText('KM/JAM', 34, 58);
    c.fillStyle = '#ffffff';
    c.font = '800 118px "Segoe UI", sans-serif';
    c.textAlign = 'right';
    c.fillText(String(Math.round(speedKmh)), 356, 176);
    c.textAlign = 'left';

    c.fillStyle = '#ff3bd4';
    c.font = '800 84px "Segoe UI", sans-serif';
    c.fillText(gear === 0 ? 'R' : String(gear), 392, 150);

    const barX = 34;
    const barY = 206;
    const barW = W - 68;
    c.fillStyle = 'rgba(255,255,255,0.1)';
    c.fillRect(barX, barY, barW, 18);
    const grad = c.createLinearGradient(barX, 0, barX + barW, 0);
    grad.addColorStop(0, '#2ee6ff');
    grad.addColorStop(0.68, '#7a7dff');
    grad.addColorStop(1, '#ff3bd4');
    c.fillStyle = grad;
    c.fillRect(barX, barY, barW * Math.max(0.05, Math.min(1, rpm)), 18);

    c.fillStyle = nitroActive ? '#ffc34a' : '#2e7bff';
    c.fillRect(barX, 234, barW * Math.max(0, Math.min(1, nitro)), 6);
  }

  update(t: CockpitTelemetry) {
    this.wheel.rotation.z = -t.steerAngle * 2.4;

    const speed = Math.round(t.speedKmh);
    const gear = t.gear;
    const rpm = Math.round(t.rpm * 40);
    const nitro = Math.round(t.nitro * 20);
    if (
      speed === this.lastSpeed &&
      gear === this.lastGear &&
      rpm === this.lastRpm &&
      nitro === this.lastNitro &&
      t.nitroActive === this.lastNitroActive
    ) {
      return;
    }
    this.lastSpeed = speed;
    this.lastGear = gear;
    this.lastRpm = rpm;
    this.lastNitro = nitro;
    this.lastNitroActive = t.nitroActive;
    this.drawDisplay(t.speedKmh, t.rpm, t.gear, t.nitro, t.nitroActive);
    this.displayTexture.needsUpdate = true;
  }
}
