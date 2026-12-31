import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';
import { buildTrackData, createSceneLights, sampleAtDistance, type SceneLights, type TrackData } from '../world/track';
import { createNightEnvironmentTexture } from '../world/environment';
import { glbMapDef, type MapAtmosphere } from '../world/glbMaps';
import { loadGlbMap, type LoadedGlbMap } from '../world/glbMapScene';
import { getCarVisual } from '../graphics/glbCars';
import { BODY_ORIGIN_HEIGHT, WHEEL_RADIUS } from '../graphics/carModels';
import type { CarVisual } from '../graphics/carMesh';
import { PromoFx } from './promoParticles';

export interface PromoShotDef {
  id: string;
  label: string;
  mapId: string;
  duration: number;
  cars: string[];
  wet?: boolean;
}

export const PROMO_SHOTS: PromoShotDef[] = [
  { id: 'cold-open', label: 'COLD OPEN', mapId: 'kyoto_track', duration: 8, cars: ['w17', 'amg-gt3'], wet: true },
  { id: 'drift', label: 'AGGRESSIVE DRIFT', mapId: 'alpine_village_track', duration: 12, cars: ['amg-gt-black-series', 'c63-dtm'], wet: true },
  { id: 'wheel-to-wheel', label: 'WHEEL TO WHEEL', mapId: 'harbor_terminal', duration: 15, cars: ['w17', 'amg-gt3', 'c63-dtm', 'amg-gt-black-series'] },
  { id: 'nos-climax', label: 'NOS CLIMAX', mapId: 'skyreach_sanctum', duration: 13, cars: ['w17', 'amg-gt3', 'amg-gt-black-series'] },
  { id: 'title', label: 'NEON APEX', mapId: '', duration: 7, cars: [] },
];

export const PROMO_TOTAL_DURATION = PROMO_SHOTS.reduce((sum, s) => sum + s.duration, 0);

interface WheelRef {
  node: THREE.Object3D;
  base: THREE.Quaternion;
}

interface PromoActor {
  id: string;
  visual: CarVisual;
  group: THREE.Group;
  wheels: WheelRef[];
  spin: number;
  lastS: number;
}

interface ShotCurves {
  cam: THREE.CatmullRomCurve3;
  look: THREE.CatmullRomCurve3;
  camB?: THREE.CatmullRomCurve3;
  lookB?: THREE.CatmullRomCurve3;
  times: number[];
  timesB?: number[];
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

function findWheels(root: THREE.Object3D): WheelRef[] {
  const out: WheelRef[] = [];
  root.traverse((o) => {
    if (!o.name) return;
    if (/(?:3D)?Wheel\s+(?:Front|Rear)\s+[LR]\b/i.test(o.name)) {
      out.push({ node: o, base: o.quaternion.clone() });
    }
  });
  return out;
}

export class PromoMode {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly composer: EffectComposer;
  readonly bloom: UnrealBloomPass;
  readonly bokeh: BokehPass;

  loading = false;
  active = false;
  shotIndex = 0;
  shotTime = 0;
  totalTime = 0;

  private readonly lights: SceneLights;
  private readonly fx: PromoFx;
  private envTexture: THREE.Texture | null = null;
  private skyTexture: THREE.Texture | null = null;
  private track: TrackData | null = null;
  private mapVisual: LoadedGlbMap | null = null;
  private actors: PromoActor[] = [];
  private curves: ShotCurves | null = null;
  private carVisuals = new Map<string, CarVisual>();
  private maps = new Map<string, LoadedGlbMap>();
  private loaded = false;
  private loadToken = 0;
  private lastMs = 0;
  private smokeAccum = 0;
  private skidAccum = 0;
  private flameAccum = 0;

  private ui: HTMLDivElement;
  private loaderEl: HTMLDivElement;
  private loaderBar: HTMLElement;
  private loaderTitle: HTMLElement;
  private captionNo: HTMLElement;
  private captionName: HTMLElement;
  private fadeEl: HTMLElement;
  private titleEl: HTMLElement;
  private speedEl: HTMLElement;
  private recEl: HTMLElement;
  private hintEl: HTMLElement;

  private recorder: MediaRecorder | null = null;
  private recChunks: Blob[] = [];
  private recMime = '';

  private _xAxis = new THREE.Vector3(1, 0, 0);
  private _q = new THREE.Quaternion();
  private _tmp = new THREE.Vector3();
  private _tmp2 = new THREE.Vector3();
  private _focus = new THREE.Vector3();

  onFinished: (() => void) | null = null;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0a0a0c);
    this.scene.fog = new THREE.FogExp2(0x0a0a0c, 0.004);

    this.camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.05, 1400);
    this.camera.position.set(0, 2, -10);
    this.scene.add(this.camera);

    this.lights = createSceneLights(this.scene);
    this.fx = new PromoFx(this.scene);

    const msaaTarget = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    this.composer = new EffectComposer(this.renderer, msaaTarget);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bokeh = new BokehPass(this.scene, this.camera, { focus: 8, aperture: 0.0002, maxblur: 0.003 });
    this.bokeh.enabled = false;
    this.composer.addPass(this.bokeh);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.4, 0.5, 0.85);
    this.bloom.threshold = 0.85;
    this.bloom.strength = 0.4;
    this.bloom.radius = 0.5;
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.composer.addPass(new SMAAPass());

    const built = this.buildUi();
    this.ui = built.ui;
    this.loaderEl = built.loader;
    this.loaderBar = built.loaderBar;
    this.loaderTitle = built.loaderTitle;
    this.captionNo = built.captionNo;
    this.captionName = built.captionName;
    this.fadeEl = built.fade;
    this.titleEl = built.title;
    this.speedEl = built.speed;
    this.recEl = built.rec;
    this.hintEl = built.hint;
    document.body.appendChild(this.ui);

    window.addEventListener('resize', () => this.onResize());
  }

  get busy() {
    return this.loading || this.active;
  }

  get recording() {
    return this.recorder !== null && this.recorder.state === 'recording';
  }

  get state() {
    const shot = PROMO_SHOTS[this.shotIndex];
    return {
      busy: this.busy,
      loading: this.loading,
      active: this.active,
      shotIndex: this.shotIndex,
      shotId: shot?.id ?? '',
      shotTime: this.shotTime,
      shotDuration: shot?.duration ?? 0,
      totalTime: this.totalTime,
      totalDuration: PROMO_TOTAL_DURATION,
      recording: this.recording,
    };
  }

  private buildUi() {
    const ui = document.createElement('div');
    ui.id = 'promo-ui';
    ui.innerHTML = `
      <div class="promo-bars"><i class="top"></i><i class="bottom"></i></div>
      <div id="promo-speedlines"></div>
      <div id="promo-vignette"></div>
      <div id="promo-flash"></div>
      <div id="promo-caption"><span class="pc-no" id="promo-shot-no">01</span><span class="pc-sep"></span><span class="pc-name" id="promo-shot-name">COLD OPEN</span></div>
      <div id="promo-hint"><kbd>P</kbd> keluar <span>·</span> <kbd>R</kbd> rekam</div>
      <div id="promo-rec"><i></i>REC</div>
      <div id="promo-fade"></div>
      <div id="promo-title">
        <div class="pt-kicker">MIDNIGHT ARCADE RACING</div>
        <h1 class="pt-logo">NEON<span>APEX</span></h1>
        <div class="pt-rule"></div>
        <div class="pt-sub">VIDEO PROMOSI · CINEMATIC TRAILER</div>
      </div>
      <div id="promo-loader">
        <div class="pl-kicker">NEON APEX</div>
        <div class="pl-title" id="promo-loader-title">MEMUAT PROMO…</div>
        <div class="pl-bar"><i id="promo-loader-bar"></i></div>
        <div class="pl-note">Menyiapkan 5 shot sinematik · model mobil &amp; peta</div>
      </div>
    `;
    const q = <T extends HTMLElement>(id: string) => ui.querySelector<T>(`#${id}`)!;
    return {
      ui,
      loader: q<HTMLDivElement>('promo-loader'),
      loaderBar: q<HTMLElement>('promo-loader-bar'),
      loaderTitle: q<HTMLElement>('promo-loader-title'),
      captionNo: q<HTMLElement>('promo-shot-no'),
      captionName: q<HTMLElement>('promo-shot-name'),
      fade: q<HTMLElement>('promo-fade'),
      title: q<HTMLElement>('promo-title'),
      speed: q<HTMLElement>('promo-speedlines'),
      rec: q<HTMLElement>('promo-rec'),
      hint: q<HTMLElement>('promo-hint'),
    };
  }

  private onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.composer.setSize(w, h);
  }

  async start() {
    if (this.busy) return;
    this.loading = true;
    this.active = false;
    this.shotIndex = 0;
    this.shotTime = 0;
    this.totalTime = 0;
    const token = ++this.loadToken;
    document.body.classList.add('promo-on');
    this.loaderEl.classList.remove('hidden');
    this.loaderTitle.textContent = 'MEMUAT PROMO…';
    this.loaderBar.style.width = '0%';
    this.titleEl.style.opacity = '0';
    this.titleEl.classList.remove('on');
    this.speedEl.style.opacity = '0';
    this.fadeEl.style.opacity = '0';
    this.hintEl.classList.remove('hidden');

    if (!this.loaded) {
      try {
        await this.loadAssets((f) => {
          if (token === this.loadToken) this.loaderBar.style.width = `${Math.round(f * 100)}%`;
        });
        this.loaded = true;
      } catch (err) {
        if (token !== this.loadToken) return;
        console.warn('Promo mode gagal memuat aset', err);
        this.loading = false;
        this.loaderTitle.textContent = 'GAGAL MEMUAT PROMO';
        this.renderer.domElement.style.opacity = '1';
        window.setTimeout(() => {
          if (token === this.loadToken) this.finish();
        }, 1200);
        return;
      }
    }
    if (token !== this.loadToken) return;

    this.loaderEl.classList.add('hidden');
    this.loading = false;
    this.active = true;
    this.lastMs = performance.now();
    this.applyShot(0, true);
    this.startRecording(true);
  }

  private async loadAssets(onProgress: (fraction: number) => void) {
    const carIds = [...new Set(PROMO_SHOTS.flatMap((s) => s.cars))];
    const mapIds = [...new Set(PROMO_SHOTS.map((s) => s.mapId).filter(Boolean))];
    const total = carIds.length + mapIds.length;
    let done = 0;
    const aniso = this.renderer.capabilities.getMaxAnisotropy();
    await Promise.all([
      ...carIds.map(async (id) => {
        const visual = await getCarVisual(id);
        visual.group.visible = false;
        this.carVisuals.set(id, visual);
        onProgress(++done / total);
      }),
      ...mapIds.map(async (id) => {
        const def = glbMapDef(id);
        if (!def) return;
        const map = await loadGlbMap(def, def.theme.envIntensity, def.theme.lampScale, aniso);
        map.group.visible = false;
        this.maps.set(id, map);
        onProgress(++done / total);
      }),
    ]);
  }

  stop() {
    this.loadToken++;
    if (this.recorder) this.stopRecording(false);
    this.loading = false;
    this.active = false;
    document.body.classList.remove('promo-on');
    this.cleanupScene();
    this.loaderEl.classList.add('hidden');
    this.titleEl.style.opacity = '0';
    this.hintEl.classList.add('hidden');
    this.recEl.classList.add('hidden');
    this.speedEl.style.opacity = '0';
  }

  private finish() {
    if (this.recorder) this.stopRecording(true);
    this.active = false;
    this.loading = false;
    document.body.classList.remove('promo-on');
    this.cleanupScene();
    this.loaderEl.classList.add('hidden');
    this.titleEl.style.opacity = '0';
    this.onFinished?.();
  }

  private cleanupScene() {
    for (const a of this.actors) {
      a.group.visible = false;
      if (a.group.parent) this.scene.remove(a.group);
    }
    this.actors = [];
    if (this.mapVisual) {
      if (this.mapVisual.group.parent) this.scene.remove(this.mapVisual.group);
      this.mapVisual = null;
    }
    this.track = null;
    this.fx.clear();
    this.fx.setRain(false, this.camera);
    this.envTexture?.dispose();
    this.envTexture = null;
    this.skyTexture?.dispose();
    this.skyTexture = null;
    this.bokeh.enabled = false;
  }

  update(nowMs: number) {
    if (!this.busy) return;
    if (!this.active) {
      this.lastMs = nowMs;
      return;
    }
    const dt = Math.min(0.1, Math.max(0, (nowMs - this.lastMs) / 1000));
    this.lastMs = nowMs;
    this.totalTime += dt;
    this.shotTime += dt;

    const shot = PROMO_SHOTS[this.shotIndex];
    if (this.shotIndex === PROMO_SHOTS.length - 1) {
      this.updateTitle(dt);
      if (this.shotTime >= shot.duration) {
        this.finish();
        return;
      }
    } else {
      this.updateShot(dt);
      if (this.shotTime >= shot.duration) {
        this.shotIndex++;
        this.shotTime = 0;
        if (this.shotIndex === PROMO_SHOTS.length - 1) this.enterTitle();
        else this.applyShot(this.shotIndex, false);
      }
    }

    this.fx.update(dt);
    if (this.mapVisual) {
      this._focus.copy(this.camera.position);
      this.mapVisual.update(dt, this.totalTime, this._focus);
    }
    this.renderer.info.reset();
    this.composer.render();
  }

  private applyTheme(theme: MapAtmosphere, wet: boolean) {
    this.envTexture?.dispose();
    this.skyTexture?.dispose();
    const sky = createNightEnvironmentTexture(theme);
    sky.mapping = THREE.EquirectangularReflectionMapping;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTexture = pmrem.fromEquirectangular(sky).texture;
    pmrem.dispose();
    this.skyTexture = sky;
    this.scene.environment = this.envTexture;
    this.scene.environmentIntensity = theme.envIntensity * (wet ? 1.25 : 1.0);
    this.scene.background = sky;
    this.scene.fog = new THREE.FogExp2(theme.fog, Math.max(0.0022, theme.fogDensity) * (wet ? 1.15 : 1.0));
    this.lights.hemi.color.setHex(theme.hemi[0]);
    this.lights.hemi.groundColor.setHex(theme.hemi[1]);
    this.lights.hemi.intensity = theme.hemi[2];
    this.lights.sun.color.setHex(theme.moon);
    this.lights.sun.intensity = theme.sunIntensity;
    this.lights.setSunDirection(theme.sunDirection[0], theme.sunDirection[1], theme.sunDirection[2]);
    this.renderer.toneMappingExposure = theme.exposure * 1.08;
    this.bloom.threshold = 0.85;
    this.bloom.strength = 0.4;
    this.bloom.radius = 0.5;
    if (this.mapVisual) {
      const boost = wet ? 1.8 : 1.0;
      this.mapVisual.group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          const std = m as THREE.MeshStandardMaterial;
          if (std && std.isMeshStandardMaterial) std.envMapIntensity = theme.envIntensity * boost;
        }
      });
    }
  }

  private addActor(carId: string): PromoActor {
    const visual = this.carVisuals.get(carId);
    if (!visual) throw new Error(`Promo car missing: ${carId}`);
    const group = visual.group;
    group.visible = true;
    group.position.set(0, 0, 0);
    group.rotation.order = 'YXZ';
    group.rotation.set(0, 0, 0);
    if (!group.parent) this.scene.add(group);
    const wheels: WheelRef[] = visual.glbWheels?.length
      ? visual.glbWheels.map((w) => ({ node: w.node, base: w.base }))
      : findWheels(group);
    const actor: PromoActor = {
      id: carId,
      visual,
      group,
      wheels,
      spin: 0,
      lastS: NaN,
    };
    this.actors.push(actor);
    return actor;
  }

  private applyShot(index: number, first: boolean) {
    const def = PROMO_SHOTS[index];
    // cleanup previous shot map + actors
    for (const a of this.actors) {
      a.group.visible = false;
      if (a.group.parent) this.scene.remove(a.group);
    }
    this.actors = [];
    if (this.mapVisual) {
      if (this.mapVisual.group.parent) this.scene.remove(this.mapVisual.group);
      this.mapVisual = null;
    }
    this.fx.clear();
    this.smokeAccum = 0;
    this.skidAccum = 0;
    this.flameAccum = 0;
    this.bokeh.enabled = false;
    this.speedEl.style.opacity = '0';

    this.track = buildTrackData(def.mapId);
    const map = this.maps.get(def.mapId);
    if (!map) return;
    this.mapVisual = map;
    map.group.visible = true;
    this.scene.add(map.group);

    const theme = glbMapDef(def.mapId)!.theme;
    this.applyTheme(theme, !!def.wet);
    this.fx.setRain(!!def.wet, this.camera);

    for (const carId of def.cars) this.addActor(carId);

    this.captionNo.textContent = String(index + 1).padStart(2, '0');
    this.captionName.textContent = def.label;
    const cap = this.ui.querySelector<HTMLElement>('#promo-caption');
    if (cap) {
      cap.classList.remove('tick');
      void cap.offsetWidth;
      cap.classList.add('tick');
    }

    const track = this.track;
    switch (index) {
      case 0: {
        const sW = (t: number) => {
          const tau = Math.max(0, t - 5.1);
          return 20 + (tau > 0 ? 2.2 * tau * tau + 1.0 * tau : 0);
        };
        const camKeys: Array<[number, number, number, number]> = [
          [0.0, 10.8, -3.5, 0.34],
          [1.6, 14.2, -4.0, 0.44],
          [3.1, 18.0, -4.0, 0.52],
          [4.2, 22.2, -3.8, 0.5],
          [5.1, 26.6, -3.6, 0.5],
          [5.9, sW(5.9) + 3.0, -3.4, 0.46],
          [6.8, sW(6.8) + 4.0, -3.2, 0.52],
          [7.5, sW(7.5) - 1.0, 3.6, 0.44],
          [8.0, sW(8.0) + 2.0, 4.2, 0.62],
        ];
        this.curves = {
          cam: this.curve(camKeys.map(([, s, lat, h]) => this.trackPoint(track, s, lat, h))),
          look: this.curve(camKeys.map(([, s, lat]) => this.trackPoint(track, s + 1, lat * 0.2, 0.7))),
          times: camKeys.map(([t]) => t),
        };
        break;
      }
      case 1: {
        const sLead = (t: number) => 385 + 14.5 * t;
        const keys: Array<[number, number, number, number]> = [
          [0, -5.5, -5.3, 0.62],
          [2, -3.5, -4.8, 0.72],
          [4, -1.5, -4.2, 0.62],
          [6, 0.0, -4.4, 0.56],
          [8, -1.8, -4.8, 0.62],
          [10, -4.0, -4.4, 0.7],
          [12, -6.0, -3.8, 0.8],
        ];
        this.curves = {
          cam: this.curve(keys.map(([t, ds, lat, h]) => this.trackPoint(track, sLead(t) + ds, lat, h))),
          look: this.curve(keys.map(([t]) => this.trackPoint(track, sLead(t) + 2.5, 0, 0.8))),
          times: keys.map(([t]) => t),
        };
        break;
      }
      case 2: {
        const leadS = (t: number) => 600 + 23 * t;
        const wLat = (t: number) => 5.6 * Math.sin(0.55 * t);
        const wS = (t: number) => 600 + 23 * t - 6;
        const aerialKeys: Array<[number, number, number, number]> = [
          [0, 585, -11, 24],
          [2.5, 626, 8, 19],
          [5, 670, 10, 14],
          [7, 708, 3, 8],
          [8.4, 742, -2, 3.2],
          [15, 600 + 23 * 15 + 2, -2, 2.6],
        ];
        const bumperTimes = [8, 9.5, 11, 12.5, 14, 15];
        const bumperCam = bumperTimes.map((t) => this.trackPoint(track, wS(t) + 3.2, wLat(t), 1.02));
        const bumperLook = bumperTimes.map((t) => this.trackPoint(track, wS(t) + 24, wLat(t + 0.4), 0.85));
        const aerialLookTimes = [0, 2.5, 5, 7, 8.4, 15];
        this.curves = {
          cam: this.curve(aerialKeys.map(([, s, lat, h]) => this.trackPoint(track, s, lat, h))),
          look: this.curve(aerialLookTimes.map((t) => this.trackPoint(track, leadS(t) + 6, 0, 0.8))),
          camB: this.curve(bumperCam),
          lookB: this.curve(bumperLook),
          times: aerialKeys.map(([t]) => t),
          timesB: bumperTimes,
        };
        break;
      }
      case 3: {
        const leadS = (t: number) => 2500 + 52 * t + 1.2 * t * t;
        const keys: Array<[number, number, number, number]> = [
          [0, -11, -5.5, 1.05],
          [2.5, -8, -6.4, 0.8],
          [5, -4.5, -5.2, 0.66],
          [7.2, -6, 0.5, 0.6],
          [9, -7.2, 5.2, 0.56],
          [11, -8.2, 5.0, 0.55],
          [12.2, -6, 1.8, 0.42],
          [13, -3.6, -0.4, 0.4],
        ];
        this.curves = {
          cam: this.curve(keys.map(([t, ds, lat, h]) => this.trackPoint(track, leadS(t) + ds, lat, h))),
          look: this.curve(keys.map(([t]) => this.trackPoint(track, leadS(t) + 1.5, 1.4 * Math.sin(0.45 * t), 0.72))),
          times: keys.map(([t]) => t),
        };
        break;
      }
      default:
        this.curves = null;
    }

    if (!first) {
      this.fadeEl.style.transition = 'none';
      this.fadeEl.style.opacity = '1';
      window.requestAnimationFrame(() => {
        this.fadeEl.style.transition = 'opacity 0.55s ease';
        this.fadeEl.style.opacity = '0';
      });
    }
  }

  private enterTitle() {
    for (const a of this.actors) {
      a.group.visible = false;
    }
    this.fx.clear();
    this.fx.setRain(false, this.camera);
    this.bokeh.enabled = false;
    this.speedEl.style.opacity = '0';
    this.captionNo.textContent = '05';
    this.captionName.textContent = 'NEON APEX';
    this.fadeEl.style.transition = 'opacity 0.3s ease';
    this.fadeEl.style.opacity = '0';
  }

  private updateTitle(dt: number) {
    // keep the last frame gently breathing behind the fade-to-black title card
    this._focus.copy(this.camera.position);
    this.mapVisual?.update(dt, this.totalTime, this._focus);
    const t = this.shotTime;
    const show = smoothstep(0.45, 1.1, t) * (1 - smoothstep(6.2, 6.9, t));
    this.titleEl.style.opacity = String(show);
    this.titleEl.classList.toggle('on', t > 0.6);
  }

  private updateShot(dt: number) {
    const track = this.track!;
    const curves = this.curves;
    if (!track || !curves) return;
    const t = this.shotTime;
    const idx = this.shotIndex;

    this._tmp.set(0, 0, 0);
    this._tmp2.set(0, 0, 0);

    if (idx === 0) {
      const tau = Math.max(0, t - 5.1);
      const dist = tau > 0 ? 2.2 * tau * tau + 1.0 * tau : 0;
      const sW = 20 + dist;
      const sA = 29 + (tau > 0 ? 2.2 * tau * tau + 1.15 * tau : 0);
      this.placeActor(this.actors[0], sW, -1.3, {
        drift: 0.12 - Math.min(0.32, tau * 0.12),
        roll: -Math.min(0.045, tau * 0.016),
        pitch: -Math.min(0.035, tau * 0.013),
        lift: tau > 0 ? Math.abs(Math.sin(tau * 11)) * 0.02 : 0,
      });
      this.placeActor(this.actors[1], sA, 1.6, {
        drift: -0.1 + Math.min(0.28, tau * 0.1),
        roll: Math.min(0.04, tau * 0.013),
        pitch: -Math.min(0.03, tau * 0.011),
      });

      const cam = this.samplePath(curves.cam, curves.times, t);
      if (tau > 0 && tau < 2.3) {
        const amp = 0.028 * Math.sin(Math.PI * clamp01(tau / 2.3));
        cam.x += Math.sin(t * 37) * amp;
        cam.y += Math.sin(t * 43 + 1.1) * amp * 0.7;
        cam.z += Math.sin(t * 31 + 2.2) * amp;
      }
      this.camera.position.copy(cam);
      let look: THREE.Vector3;
      if (t < 5.1) {
        const k = smoothstep(2.6, 4.5, t);
        look = this.trackPoint(track, 20.9 + k * 7.8, -1.3 + k * 2.9, 0.74);
      } else {
        look = this.trackPoint(track, sW + 1.6, -1.3 + 0.4, 0.68);
      }
      this.camera.lookAt(look);
      this.camera.fov = 34 + 9 * clamp01(t / 5.1) + (tau > 0 ? Math.min(26, tau * 15) : 0);
      this.camera.updateProjectionMatrix();

      if (tau > 0.1) {
        this.emitNitro(this.actors[0], dt, 0.8);
        this.emitNitro(this.actors[1], dt, 0.6);
      }
    } else if (idx === 1) {
      const s0 = 385 + 14.5 * t + 2.2 * Math.sin(t * 0.8);
      const s1 = s0 + 9.5 + 1.5 * Math.sin(t * 0.7 + 1);
      const lat0 = -1.7 + 0.9 * Math.sin(t * 0.95);
      const lat1 = 1.9 + 0.8 * Math.sin(t * 0.85 + 2.1);
      const drift0 = 0.42 * Math.sin(t * 1.05 + 0.3);
      const drift1 = -0.38 * Math.sin(t * 1.05 + 0.9);
      this.placeActor(this.actors[0], s0, lat0, { drift: drift0, roll: 0.05 * Math.sin(t * 1.05), pitch: -0.015 });
      this.placeActor(this.actors[1], s1, lat1, { drift: drift1, roll: -0.045 * Math.sin(t * 1.05 + 0.6), pitch: -0.012 });

      const cam = this.samplePath(curves.cam, curves.times, t);
      const shake = 0.05 * smoothstep(0.8, 2.5, t) * (1 - smoothstep(10.8, 12, t));
      cam.x += Math.sin(t * 29) * shake + Math.sin(t * 47 + 1.3) * shake * 0.4;
      cam.y += Math.sin(t * 33 + 0.7) * shake * 0.8 + Math.abs(Math.sin(t * 19)) * shake * 0.35;
      cam.z += Math.sin(t * 31 + 2.1) * shake;
      this.camera.position.copy(cam);
      const midS = (s0 + s1) * 0.5 + 1.8;
      const midLat = (lat0 + lat1) * 0.5;
      this.camera.lookAt(this.trackPoint(track, midS, midLat, 0.78));
      this.camera.fov = 47 + 12 * smoothstep(1.5, 7, t);
      this.camera.updateProjectionMatrix();
      this.camera.rotation.z += Math.sin(t * 24) * 0.004 * shake * 20;

      const intensity = smoothstep(0.8, 2.2, t) * (1 - smoothstep(10.6, 12, t));
      if (intensity > 0) {
        this.emitDrift(this.actors[0], dt, intensity, true);
        this.emitDrift(this.actors[1], dt, intensity, true);
      }
    } else if (idx === 2) {
      const phases = [0, 2.2, 4.1, 1.1];
      const offs = [-6, 0.6, 8.5, 14.5];
      const ss: number[] = [];
      const lats: number[] = [];
      for (let i = 0; i < 4; i++) {
        const s = 600 + 23 * t + offs[i] + 1.2 * Math.sin(t * 0.9 + i * 0.7);
        const lat = 5.8 * Math.sin(0.55 * t + phases[i]);
        ss.push(s);
        lats.push(lat);
        this.placeActor(this.actors[i], s, lat, {
          drift: -0.22 * Math.cos(0.55 * t + phases[i]),
          roll: 0.035 * Math.sin(0.55 * t + phases[i]),
        });
      }
      const blend = smoothstep(7.9, 9.6, t);
      const camA = this.samplePath(curves.cam, curves.times, t);
      const camB = this.samplePath(curves.camB!, curves.timesB!, t);
      camA.lerp(camB, blend);
      if (blend > 0.5) {
        const sh = 0.028 * smoothstep(0.5, 1, blend) * (1 - smoothstep(13.6, 15, t));
        camA.x += Math.sin(t * 41) * sh;
        camA.y += Math.sin(t * 47 + 1.2) * sh * 0.8;
      }
      this.camera.position.copy(camA);
      const lookA = this.samplePath(curves.look, curves.times, t);
      const lookB = this.samplePath(curves.lookB!, curves.timesB!, t);
      lookA.lerp(lookB, blend);
      this.camera.lookAt(lookA);
      this.camera.fov = 42 + 30 * blend;
      this.camera.updateProjectionMatrix();

      if (blend > 0.05) {
        for (let i = 0; i < 2; i++) this.emitDrift(this.actors[i], dt, 0.7 * blend, false);
      }
    } else if (idx === 3) {
      const sL = 2500 + 52 * t + 1.2 * t * t;
      const latL = 1.4 * Math.sin(0.45 * t);
      this.placeActor(this.actors[0], sL, latL, {
        drift: -0.06 * Math.cos(0.45 * t),
        roll: 0.025 * Math.sin(0.45 * t),
        pitch: -0.012,
      });
      this.placeActor(this.actors[1], sL - 4.5 - 1.2 * Math.sin(0.8 * t), -2.8 + 1.6 * Math.sin(0.5 * t + 0.6), {
        drift: 0.05 * Math.cos(0.5 * t + 0.6),
        roll: 0.02 * Math.sin(0.5 * t + 0.6),
      });
      this.placeActor(this.actors[2], sL + 0.8 * Math.sin(0.7 * t + 1), 2.9 + 1.4 * Math.sin(0.43 * t + 1.7), {
        drift: -0.04 * Math.cos(0.43 * t + 1.7),
        roll: 0.02 * Math.sin(0.43 * t + 1.7),
      });

      const cam = this.samplePath(curves.cam, curves.times, t);
      const sh = 0.02 + 0.035 * smoothstep(9.5, 12.5, t);
      cam.x += Math.sin(t * 43) * sh;
      cam.y += Math.sin(t * 49 + 1.3) * sh * 0.8;
      cam.z += Math.sin(t * 37 + 2.2) * sh;
      this.camera.position.copy(cam);
      const look = this.samplePath(curves.look, curves.times, t);
      this.camera.lookAt(look);
      const fovK = smoothstep(2, 9, t);
      this.camera.fov = 48 + 26 * fovK + 20 * smoothstep(9.5, 12.8, t) * (1 - smoothstep(12.8, 13, t));
      this.camera.updateProjectionMatrix();

      this.emitNitro(this.actors[0], dt, t > 2.2 ? 1.4 : 0);
      this.emitNitro(this.actors[1], dt, t > 6.5 ? 1.2 : 0);
      this.emitNitro(this.actors[2], dt, t > 10 && t < 12.2 ? 1.0 : 0);

      const sp = smoothstep(1.5, 7.5, t) * (0.4 + 0.6 * smoothstep(9.5, 12, t));
      this.speedEl.style.opacity = String(sp * 0.85);
      this.speedEl.style.transform = `scale(${1.12 + 0.08 * Math.sin(t * 13.0)}) rotate(${(t * 5) % 360}deg)`;

      const dist = this.camera.position.distanceTo(this.actors[0].group.position);
      const bu = this.bokeh.uniforms as Record<string, { value: number }>;
      bu.focus.value = dist;
      bu.aperture.value = 0.00035;
      bu.maxblur.value = 0.0035;
    }
  }

  private samplePath(curve: THREE.CatmullRomCurve3, times: number[], t: number): THREE.Vector3 {
    const n = times.length - 1;
    if (n <= 0) return curve.getPoint(0);
    if (t <= times[0]) return curve.getPoint(0);
    if (t >= times[n]) return curve.getPoint(1);
    let i = 0;
    while (i < n - 1 && t > times[i + 1]) i++;
    const k = (t - times[i]) / (times[i + 1] - times[i]);
    return curve.getPoint((i + k) / n);
  }

  private curve(points: THREE.Vector3[]): THREE.CatmullRomCurve3 {
    return new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.5);
  }

  private trackPoint(track: TrackData, s: number, lat: number, h: number): THREE.Vector3 {
    const sm = sampleAtDistance(track, s);
    return new THREE.Vector3(sm.pos.x + sm.right.x * lat, sm.pos.y + h, sm.pos.z + sm.right.z * lat);
  }

  private placeActor(a: PromoActor, s: number, lat: number, o: { drift?: number; roll?: number; pitch?: number; lift?: number } = {}) {
    const track = this.track!;
    const sm = sampleAtDistance(track, s);
    const x = sm.pos.x + sm.right.x * lat;
    const z = sm.pos.z + sm.right.z * lat;
    const y = sm.pos.y + (o.lift ?? 0) + BODY_ORIGIN_HEIGHT;
    if (Number.isNaN(a.lastS)) a.lastS = s;
    let ds = s - a.lastS;
    if (ds > track.length * 0.5) ds -= track.length;
    if (ds < -track.length * 0.5) ds += track.length;
    a.lastS = s;
    a.spin += ds / WHEEL_RADIUS;
    a.group.position.set(x, y, z);
    a.group.rotation.order = 'YXZ';
    a.group.rotation.set(o.pitch ?? 0, Math.atan2(sm.tangent.x, sm.tangent.z) + (o.drift ?? 0), o.roll ?? 0);
    if (a.wheels.length) {
      this._q.setFromAxisAngle(this._xAxis, a.spin);
      for (const w of a.wheels) w.node.quaternion.copy(w.base).multiply(this._q);
    }
  }

  private localToWorld(a: PromoActor, lx: number, ly: number, lz: number, out: THREE.Vector3) {
    out.set(lx, ly, lz).applyQuaternion(a.group.quaternion).add(a.group.position);
    return out;
  }

  private emitDrift(a: PromoActor, dt: number, intensity: number, sparks: boolean) {
    const groundY = a.group.position.y - BODY_ORIGIN_HEIGHT;
    const yaw = a.group.rotation.y;
    const fwdX = Math.sin(yaw);
    const fwdZ = Math.cos(yaw);
    this.smokeAccum += dt * 42 * intensity;
    while (this.smokeAccum >= 1) {
      this.smokeAccum -= 1;
      const side = Math.random() < 0.5 ? -1 : 1;
      this.localToWorld(a, side * 0.85, -BODY_ORIGIN_HEIGHT + 0.22, -1.35, this._tmp);
      this.fx.emitSmoke(
        this._tmp.x + (Math.random() - 0.5) * 0.3,
        this._tmp.y + 0.1,
        this._tmp.z + (Math.random() - 0.5) * 0.3,
        -fwdX * 2.5 + (Math.random() - 0.5) * 1.6,
        0.6 + Math.random() * 1.1,
        -fwdZ * 2.5 + (Math.random() - 0.5) * 1.6,
        1 + intensity * 0.35,
      );
    }
    this.skidAccum += dt * 60;
    while (this.skidAccum >= 1) {
      this.skidAccum -= 1;
      for (const side of [-1, 1]) {
        this.localToWorld(a, side * 0.85, -BODY_ORIGIN_HEIGHT + 0.02, -1.35, this._tmp2);
        this.fx.addSkid(this._tmp2.x, groundY, this._tmp2.z, yaw);
      }
    }
    if (sparks && Math.random() < dt * 16 * intensity) {
      const side = Math.random() < 0.5 ? -1 : 1;
      this.localToWorld(a, side * 1.0, -BODY_ORIGIN_HEIGHT + 0.12, -1.25, this._tmp);
      for (let i = 0; i < 4; i++) {
        this.fx.emitSpark(
          this._tmp.x, this._tmp.y, this._tmp.z,
          (Math.random() - 0.5) * 5 + side * 1.5,
          0.6 + Math.random() * 2.4,
          (Math.random() - 0.5) * 5 + fwdZ * 2,
        );
      }
    }
  }

  private emitNitro(a: PromoActor, dt: number, intensity: number) {
    if (intensity <= 0) return;
    const yaw = a.group.rotation.y;
    const fwdX = Math.sin(yaw);
    const fwdZ = Math.cos(yaw);
    const exhausts = a.visual.exhausts.length ? a.visual.exhausts : [new THREE.Vector3(-0.3, -0.3, -2.2), new THREE.Vector3(0.3, -0.3, -2.2)];
    this.flameAccum += dt * 190 * intensity;
    while (this.flameAccum >= 1) {
      this.flameAccum -= 1;
      for (const local of exhausts) {
        this.localToWorld(a, local.x, local.y + 0.15, local.z - 0.15, this._tmp);
        this.fx.emitFlame(
          this._tmp.x, this._tmp.y, this._tmp.z,
          -fwdX * (9 + Math.random() * 10) + (Math.random() - 0.5) * 1.4,
          0.3 + Math.random() * 0.9,
          -fwdZ * (9 + Math.random() * 10) + (Math.random() - 0.5) * 1.4,
        );
      }
    }
  }

  toggleRecording() {
    if (this.recording) this.stopRecording(true);
    else this.startRecording(false);
  }

  startRecording(silent: boolean) {
    if (this.recording) return;
    const canvas = this.renderer.domElement as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream };
    if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
      if (!silent) this.flashHint('MediaRecorder tidak didukung browser ini');
      return;
    }
    try {
      const stream = canvas.captureStream(60);
      const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
      const mime = candidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 12_000_000 } : undefined);
      this.recChunks = [];
      this.recMime = mime;
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) this.recChunks.push(e.data);
      };
      rec.onstop = () => {
        this.downloadRecording();
        stream.getTracks().forEach((tr) => tr.stop());
        this.recorder = null;
        this.recEl.classList.add('hidden');
      };
      rec.start(1000);
      this.recorder = rec;
      this.recEl.classList.remove('hidden');
    } catch (err) {
      console.warn('Perekaman promo tidak tersedia', err);
      if (!silent) this.flashHint('Perekaman tidak tersedia');
    }
  }

  stopRecording(download: boolean) {
    const rec = this.recorder;
    if (!rec) return;
    this.recorder = null;
    if (!download) this.recChunks = [];
    try {
      if (rec.state !== 'inactive') rec.stop();
    } catch {
      /* ignore */
    }
  }

  private downloadRecording() {
    const chunks = this.recChunks;
    this.recChunks = [];
    if (!chunks.length) return;
    const type = this.recMime || 'video/webm';
    const blob = new Blob(chunks, { type });
    const ext = type.includes('mp4') ? 'mp4' : 'webm';
    const name = `neon-apex-promo-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.${ext}`;
    try {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      this.flashHint(`Rekaman tersimpan · ${name}`);
    } catch {
      /* download unavailable */
    }
  }

  private flashHint(text: string) {
    this.hintEl.textContent = text;
    this.hintEl.classList.remove('hidden');
    window.setTimeout(() => {
      this.hintEl.innerHTML = '<kbd>P</kbd> keluar <span>·</span> <kbd>R</kbd> rekam';
    }, 2200);
  }
}
