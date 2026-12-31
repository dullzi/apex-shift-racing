import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { getCarVisual } from '../graphics/glbCars';

export type PreviewStatus = 'loading' | 'ready' | 'failed';

/** Small self-contained showroom scene for the pre-race garage. */
export class CarPreview {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private pivot: THREE.Group;
  private pmrem: THREE.PMREMGenerator;
  private envTexture: THREE.Texture;
  private currentGroup: THREE.Group | null = null;
  private currentId = '';
  private seq = 0;
  private yaw = -0.7;
  private spinVel = 0;
  private dragging = false;
  private lastX = 0;
  private lastMove = 0;
  private raf = 0;
  private lastTime = 0;
  private active = false;
  private resizeObserver: ResizeObserver;

  onStatus: (status: PreviewStatus, carId: string) => void = () => {};

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.domElement.className = 'car-preview-canvas';
    host.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTexture = this.pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.envTexture;

    this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
    this.camera.position.set(4.2, 1.85, 5.0);
    this.camera.lookAt(0, 0.5, 0);

    const hemi = new THREE.HemisphereLight(0xbfe6ff, 0x0a1020, 1.1);
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffffff, 2.6);
    key.position.set(4, 7, 5);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xff5a1f, 1.8);
    rim.position.set(-5, 3, -4);
    this.scene.add(rim);
    const fill = new THREE.DirectionalLight(0xffffff, 1.0);
    fill.position.set(-3, 1.5, 5);
    this.scene.add(fill);

    const platform = new THREE.Mesh(
      new THREE.CylinderGeometry(2.85, 2.95, 0.09, 64),
      new THREE.MeshStandardMaterial({ color: 0x060a12, metalness: 0.1, roughness: 0.85, envMapIntensity: 0.2 }),
    );
    platform.position.y = -0.055;
    this.scene.add(platform);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(2.9, 0.025, 10, 80),
      new THREE.MeshBasicMaterial({ color: 0xff5a1f }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.005;
    this.scene.add(ring);

    this.pivot = new THREE.Group();
    this.scene.add(this.pivot);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);

    host.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    host.addEventListener('pointermove', (e) => this.onPointerMove(e));
    host.addEventListener('pointerup', (e) => this.onPointerUp(e));
    host.addEventListener('pointercancel', (e) => this.onPointerUp(e));
  }

  setCar(id: string) {
    if (id === this.currentId) return;
    this.currentId = id;
    const seq = ++this.seq;
    this.onStatus('loading', id);
    getCarVisual(id)
      .then((visual) => {
        if (seq !== this.seq) return;
        if (this.currentGroup) this.pivot.remove(this.currentGroup);
        // Drop the gameplay lights baked into the car group; the showroom has its own.
        const lights: THREE.Object3D[] = [];
        visual.group.traverse((o) => {
          if ((o as THREE.Light).isLight) lights.push(o);
        });
        for (const l of lights) l.parent?.remove(l);
        visual.group.position.set(0, 0, 0);
        visual.group.rotation.set(0, 0, 0);
        // Rest the model on the platform instead of sinking its origin into the disc.
        const bounds = new THREE.Box3().setFromObject(visual.group);
        visual.group.position.y = -0.01 - bounds.min.y;
        this.currentGroup = visual.group;
        this.pivot.add(visual.group);
        this.onStatus('ready', id);
      })
      .catch(() => {
        if (seq === this.seq) this.onStatus('failed', id);
      });
  }

  private onPointerDown(e: PointerEvent) {
    this.dragging = true;
    this.lastX = e.clientX;
    this.lastMove = performance.now();
    this.spinVel = 0;
    this.host.setPointerCapture?.(e.pointerId);
    this.host.classList.add('dragging');
  }

  private onPointerMove(e: PointerEvent) {
    if (!this.dragging) return;
    const now = performance.now();
    const dx = e.clientX - this.lastX;
    this.lastX = e.clientX;
    const dt = Math.max(0.008, (now - this.lastMove) / 1000);
    this.lastMove = now;
    const delta = dx * 0.011;
    this.yaw += delta;
    this.spinVel = Math.max(-6, Math.min(6, (delta / dt) * 0.55));
  }

  private onPointerUp(e: PointerEvent) {
    if (!this.dragging) return;
    this.dragging = false;
    this.host.releasePointerCapture?.(e.pointerId);
    this.host.classList.remove('dragging');
  }

  private resize() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  start() {
    if (this.active) return;
    this.active = true;
    this.resize();
    this.lastTime = performance.now();
    const tick = (now: number) => {
      if (!this.active) return;
      const dt = Math.min(0.05, (now - this.lastTime) / 1000);
      this.lastTime = now;
      if (!this.dragging) {
        this.yaw += (0.42 + this.spinVel) * dt;
        this.spinVel *= Math.exp(-2.6 * dt);
      }
      this.pivot.rotation.y = this.yaw;
      this.renderer.render(this.scene, this.camera);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop() {
    this.active = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  dispose() {
    this.stop();
    this.resizeObserver.disconnect();
    this.renderer.dispose();
    this.envTexture.dispose();
    this.pmrem.dispose();
    this.renderer.domElement.remove();
  }
}
