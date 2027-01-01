import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { getCarVisual, releaseCarById, visualBox } from '../graphics/glbCars';
import { getAssetFraction, subscribeAssetProgress } from '../core/assetProgress';
import { scheduleIdle } from '../core/preloadQueue';

export type PreviewStatus = 'loading' | 'ready' | 'failed';

interface PreparedCar {
  group: THREE.Group;
  /** Height correction that rests the model on the showroom platform. */
  offsetY: number;
}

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
  /** One prepared preview group per car; switching never re-clones or re-uploads. */
  private prepared = new Map<string, PreparedCar>();
  private preparing = new Map<string, Promise<PreparedCar>>();
  private preloadQueue: string[] = [];
  private preloading = false;
  private preloadAllPromise: Promise<void> | null = null;
  private preloadAllDone: (() => void) | null = null;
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
  private progressUnsub: (() => void) | null = null;

  onStatus: (status: PreviewStatus, carId: string) => void = () => {};
  onProgress: (carId: string, fraction: number) => void = () => {};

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

  private prepare(id: string): Promise<PreparedCar> {
    const ready = this.prepared.get(id);
    if (ready) return Promise.resolve(ready);
    const inflight = this.preparing.get(id);
    if (inflight) return inflight;
    const task = getCarVisual(id)
      .then(async (visual) => {
        const group = visual.group;
        // Drop the gameplay lights baked into the car group; the showroom has its own.
        const lights: THREE.Object3D[] = [];
        group.traverse((o) => {
          if ((o as THREE.Light).isLight) lights.push(o);
          if ((o as THREE.SkinnedMesh).isSkinnedMesh) o.frustumCulled = false;
        });
        for (const l of lights) l.parent?.remove(l);
        group.position.set(0, 0, 0);
        group.rotation.set(0, 0, 0);
        // Rest the model on the platform instead of sinking its origin into the disc.
        const bounds = visualBox(group);
        const prepared: PreparedCar = { group, offsetY: -0.01 - bounds.min.y };
        group.position.y = prepared.offsetY;
        await this.warm(group);
        this.prepared.set(id, prepared);
        this.preparing.delete(id);
        return prepared;
      })
      .catch((err) => {
        this.preparing.delete(id);
        throw err;
      });
    this.preparing.set(id, task);
    return task;
  }

  /**
   * Upload geometry, textures and shaders once so the first visible frame never hitches.
   * Compiles asynchronously (KHR_parallel_shader_compile) so the boot screen never
   * freezes while shaders link; renders to the canvas so the on-screen colour
   * space/tone mapping variant matches what the showroom will draw.
   */
  private warm(group: THREE.Group): Promise<void> {
    const alreadyShown = group === this.currentGroup;
    if (!alreadyShown) this.pivot.add(group);
    const prev = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(null);
    return this.renderer
      .compileAsync(this.scene, this.camera)
      .then(() => undefined)
      .catch(() => {
        // Warm-up is best-effort; the scene still renders on the next frame.
      })
      .finally(() => {
        this.renderer.setRenderTarget(prev);
        if (!alreadyShown) this.pivot.remove(group);
      });
  }

  /**
   * Load and prepare every listed car, reporting progress. Used while the Garage
   * loading state is visible so switching afterwards is an instant swap.
   */
  async prepareRemaining(ids: string[], onProgress?: (done: number, total: number) => void): Promise<void> {
    const total = ids.length;
    let done = 0;
    onProgress?.(0, total);
    for (const id of ids) {
      try {
        await this.prepare(id);
      } catch {
        // A failed model keeps its fallback; the remaining cars still prepare.
      }
      done++;
      onProgress?.(done, total);
    }
  }

  /** Parse a car in the background so its switch becomes instant. */
  preload(id: string) {
    if (this.prepared.has(id) || this.preparing.has(id)) return;
    void this.prepare(id).catch(() => {});
  }

  /** Preload every car one by one on idle callbacks so parsing never blocks the UI. */
  preloadAll(ids: string[]): Promise<void> {
    const queued = ids.filter((id) => !this.prepared.has(id) && !this.preparing.has(id) && !this.preloadQueue.includes(id));
    this.preloadQueue.push(...queued);
    if (!this.preloadQueue.length) return Promise.resolve();
    if (!this.preloadAllPromise) {
      let resolve!: () => void;
      this.preloadAllPromise = new Promise<void>((r) => (resolve = r));
      this.preloadAllDone = resolve;
    }
    if (!this.preloading) {
      this.preloading = true;
      this.pumpPreload();
    }
    return this.preloadAllPromise;
  }

  private pumpPreload() {
    const next = this.preloadQueue.shift();
    if (!next) {
      this.preloading = false;
      this.finishPreload();
      return;
    }
    void scheduleIdle(() => this.prepare(next).catch(() => {}), 2).then(() => {
      if (this.preloadQueue.length) this.pumpPreload();
      else {
        this.preloading = false;
        this.finishPreload();
      }
    });
  }

  private finishPreload() {
    if (this.preloadQueue.length || this.preloading) return;
    this.preloadAllPromise = null;
    this.preloadAllDone?.();
    this.preloadAllDone = null;
  }

  setCar(id: string) {
    if (id === this.currentId) return;
    this.currentId = id;
    const seq = ++this.seq;
    const ready = this.prepared.get(id);
    if (ready) {
      this.show(id, ready);
      return;
    }
    // Jump the queue so the car the player asked for loads next.
    this.preloadQueue = this.preloadQueue.filter((q) => q !== id);
    this.preload(id);
    // Once a car is on the turntable, keep it there while the next one resolves
    // instead of flashing a loading overlay over the preview.
    if (!this.currentGroup) {
      this.onStatus('loading', id);
      this.watchProgress(id);
    }
    this.prepare(id)
      .then((prepared) => {
        if (seq !== this.seq) return;
        this.show(id, prepared);
      })
      .catch(() => {
        if (seq === this.seq) {
          this.clearProgress();
          if (!this.currentGroup) this.onStatus('failed', id);
        }
      });
  }

  private watchProgress(id: string) {
    this.progressUnsub?.();
    const key = `car:${id}`;
    const emit = () => this.onProgress(id, getAssetFraction(key));
    emit();
    this.progressUnsub = subscribeAssetProgress(() => {
      if (this.currentId !== id) return;
      emit();
    });
  }

  private clearProgress() {
    this.progressUnsub?.();
    this.progressUnsub = null;
  }

  private show(id: string, prepared: PreparedCar) {
    this.clearProgress();
    if (this.currentGroup) this.pivot.remove(this.currentGroup);
    prepared.group.position.set(0, prepared.offsetY, 0);
    prepared.group.rotation.set(0, 0, 0);
    prepared.group.visible = true;
    this.currentGroup = prepared.group;
    this.pivot.add(prepared.group);
    this.onStatus('ready', id);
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
    this.preloadQueue = [];
    this.preloading = false;
    this.finishPreload();
    for (const id of this.prepared.keys()) releaseCarById(id);
    this.prepared.clear();
    this.resizeObserver.disconnect();
    this.renderer.dispose();
    this.envTexture.dispose();
    this.pmrem.dispose();
    this.renderer.domElement.remove();
  }
}
