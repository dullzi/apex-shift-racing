import {
  CONTROL_ACTIONS,
  Controls,
  SCHEME_LABEL,
  SCHEME_ORDER,
  keyLabel,
  type ControlAction,
  type SchemeName,
} from '../core/controls';
import { CAR_CONFIGS, type CarConfig } from '../graphics/glbCars';
import { GLB_MAP_ORDER, GLB_MAPS, glbMapTheme } from '../world/glbMaps';
import type { MapTheme } from '../world/mapThemes';
import { buildTrackData } from '../world/track';
import { CarPreview, type PreviewStatus } from './carPreview';
import { TIER_DESCRIPTION, TIER_LABEL, TIER_ORDER, tierOfTrack, trackTiers } from './trackTiers';

export type MenuScreen = 'home' | 'cars' | 'tracks' | 'difficulty' | 'controls' | 'goodbye';
export type RaceMode = 'race' | 'timetrial';
export type Difficulty = 'easy' | 'normal' | 'hard';

export interface LobbyState {
  carId: string;
  trackId: string;
  mode: RaceMode;
  difficulty: Difficulty;
  rubberBand: boolean;
}

export interface MenuCallbacks {
  onStart: () => void;
  onScreen?: (screen: MenuScreen) => void;
  onUiSound?: (kind: 'tick' | 'confirm' | 'back') => void;
  onToggleAudio?: () => void;
  onStartVersus: (car1: string, car2: string) => void;
  onPromo: () => void;
  onCar: (id: string) => void;
  onTrack: (id: string) => void;
  onMode: (mode: RaceMode) => void;
  onDifficulty: (diff: Difficulty) => void;
  onRubberBand: (on: boolean) => void;
  onUiClick: () => void;
  /** Fired while a rebind capture swallows a key so gameplay hotkeys stay quiet. */
  onCaptureKey?: () => void;
  /** Called when the player points at a track so its GLB can be fetched ahead of time. */
  onPreloadTrack?: (id: string) => void;
}

const STAT_ROWS: Array<{ key: keyof CarConfig['stats']; label: string }> = [
  { key: 'topSpeed', label: 'KECEPATAN' },
  { key: 'accel', label: 'AKSELERASI' },
  { key: 'handling', label: 'DRIFT' },
  { key: 'nitro', label: 'NOS' },
];

const TRACK_INFO: Record<string, { name: string; subtitle: string; difficulty: string; laps: number; accent: string; accent2: string }> = Object.fromEntries(
  GLB_MAPS.map((m) => [m.id, { name: m.name, subtitle: m.subtitle, difficulty: m.difficulty, laps: m.laps, accent: m.accent, accent2: m.accent2 }]),
);

const PREVIEW_W = 300;
const PREVIEW_H = 150;

interface TrackPreview {
  path: string;
  shortcut: string;
  start: string;
  lengthM: number;
}

const previewCache = new Map<string, TrackPreview>();

/** Top-down circuit outline derived from the map's own TrackData. */
function trackPreview(id: string): TrackPreview {
  const cached = previewCache.get(id);
  if (cached) return cached;
  const track = buildTrackData(id);
  const b = track.bounds;
  const pad = 20;
  const scale = Math.min((PREVIEW_W - pad * 2) / (b.maxX - b.minX), (PREVIEW_H - pad * 2) / (b.maxZ - b.minZ));
  const offX = (PREVIEW_W - (b.maxX - b.minX) * scale) / 2 - b.minX * scale;
  const offY = (PREVIEW_H - (b.maxZ - b.minZ) * scale) / 2 - b.minZ * scale;
  const px = (x: number) => (x * scale + offX).toFixed(1);
  const py = (z: number) => (z * scale + offY).toFixed(1);
  const step = Math.max(1, Math.floor(track.samples.length / 180));
  const parts: string[] = [];
  for (let i = 0; i < track.samples.length; i += step) {
    const p = track.samples[i].pos;
    parts.push(`${i === 0 ? 'M' : 'L'}${px(p.x)} ${py(p.z)}`);
  }
  parts.push('Z');
  const sc = track.shortcut?.points ?? [];
  const shortcut = sc
    .filter((_, i) => i % 4 === 0 || i === sc.length - 1)
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${px(p.x)} ${py(p.z)}`)
    .join(' ');
  const st = track.start;
  const half = track.halfWidth * 0.9;
  const start = `M${px(st.pos.x - st.right.x * half)} ${py(st.pos.z - st.right.z * half)} L${px(st.pos.x + st.right.x * half)} ${py(st.pos.z + st.right.z * half)}`;
  const preview: TrackPreview = { path: parts.join(' '), shortcut, start, lengthM: Math.round(track.length / 10) * 10 };
  previewCache.set(id, preview);
  return preview;
}

/** Small biome backdrop (sky + terrain silhouette) for each map preview. */
function biomeBackdrop(id: string, theme: MapTheme): string {
  const sky = `<defs><linearGradient id="sky-${id}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${theme.sky[0]}"/>
      <stop offset="55%" stop-color="${theme.sky[1]}"/>
      <stop offset="100%" stop-color="${theme.sky[2]}"/>
    </linearGradient></defs>
    <rect width="${PREVIEW_W}" height="${PREVIEW_H}" fill="url(#sky-${id})"/>`;
  if (id === 'downtown') {
    const win: string[] = [];
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let x = 8; x < PREVIEW_W - 10; x += 18) {
      const h = 26 + rnd() * 46;
      win.push(`<rect x="${x}" y="${PREVIEW_H - h}" width="${13 + rnd() * 5}" height="${h}" fill="#101426"/>`);
      for (let k = 0; k < 5; k++) {
        if (rnd() > 0.45) win.push(`<rect x="${x + 3 + (k % 2) * 6}" y="${PREVIEW_H - h + 5 + Math.floor(k / 2) * 9}" width="3" height="4" fill="${rnd() > 0.4 ? '#ffd18a' : '#8fd8ff'}" opacity="0.8"/>`);
      }
    }
    return `${sky}<ellipse cx="150" cy="${PREVIEW_H - 6}" rx="170" ry="22" fill="${theme.sky[3]}" opacity="0.75"/>${win.join('')}`;
  }
  if (id === 'coastal') {
    return `${sky}<ellipse cx="40" cy="26" rx="34" ry="8" fill="#9be6ff" opacity="0.18"/>
      <path d="M0 ${PREVIEW_H - 42} Q75 ${PREVIEW_H - 56} 150 ${PREVIEW_H - 44} T300 ${PREVIEW_H - 50} V150 H0 Z" fill="#0d2136"/>
      <path d="M0 ${PREVIEW_H - 26} Q90 ${PREVIEW_H - 38} 180 ${PREVIEW_H - 24} T300 ${PREVIEW_H - 32} V150 H0 Z" fill="#0a1828"/>
      <g fill="#04121f" opacity="0.65"><path d="M262 ${PREVIEW_H - 30} l4 -34 l3 34 z"/><path d="M269 ${PREVIEW_H - 30} l2 -24 l3 24 z"/></g>`;
  }
  if (id === 'mountain') {
    return `${sky}<path d="M-10 150 L60 72 L112 118 L170 48 L230 112 L280 70 L310 150 Z" fill="#0e1a26"/>
      <path d="M-10 150 L48 104 L108 134 L170 84 L228 128 L296 96 L310 150 Z" fill="#0a121b"/>
      <circle cx="238" cy="26" r="13" fill="#cfe1ff" opacity="0.75"/>`;
  }
  return `${sky}<circle cx="236" cy="28" r="15" fill="#ffd48a" opacity="0.65"/>
    <path d="M0 118 Q70 96 140 116 T300 108 V150 H0 Z" fill="#2a1e1c"/>
    <path d="M0 134 Q90 118 180 134 T300 128 V150 H0 Z" fill="#1c1413"/>`;
}

function trackPreviewSvg(id: string, theme: MapTheme, accent: string, accent2: string): string {
  const p = trackPreview(id);
  return `<svg class="tc-map" viewBox="0 0 ${PREVIEW_W} ${PREVIEW_H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Preview trek ${theme.label}">
    ${biomeBackdrop(id, theme)}
    <path d="${p.path}" fill="none" stroke="${accent2}" stroke-opacity="0.35" stroke-width="8" stroke-linejoin="round" stroke-linecap="round"/>
    <path d="${p.path}" fill="none" stroke="#eaf4ff" stroke-opacity="0.92" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round"/>
    <path d="${p.shortcut}" fill="none" stroke="${accent}" stroke-width="2" stroke-dasharray="4 4" stroke-linecap="round" opacity="0.9"/>
    <path d="${p.start}" fill="none" stroke="${accent2}" stroke-width="4" stroke-linecap="round"/>
  </svg>`;
}

function formatLap(sec: number | null): string {
  if (sec == null) return '--:--.---';
  const ms = Math.floor(sec * 1000);
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(r).padStart(3, '0')}`;
}

function readBestLaps(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem('neonapex.bestLaps') || '{}');
  } catch {
    return {};
  }
}

export function saveBestLap(trackId: string, seconds: number) {
  const best = readBestLaps();
  if (best[trackId] == null || seconds < best[trackId]) {
    best[trackId] = seconds;
    try {
      localStorage.setItem('neonapex.bestLaps', JSON.stringify(best));
    } catch {
      /* storage unavailable */
    }
  }
}

export class MenuFlow {
  readonly root: HTMLElement;
  private screens: Record<string, HTMLElement>;
  private state: LobbyState;
  private cb: MenuCallbacks;
  private carFocus = 0;
  private screenName: MenuScreen = 'home';
  private previewStatus: 'ready' | 'loading' | 'failed' = 'ready';
  private previewPercent = 0;
  private preview: CarPreview;
  private pendingTrackFix = false;
  private versusP1: string;
  private versusP2: string;
  private versusStage: 'off' | 'p1' | 'p2' | 'final' | 'controls-p1' | 'controls-p2' = 'off';
  private hidden = true;
  private garageReady: Promise<void> = Promise.resolve();
  private garageLoaded = false;
  private garageLoadingNow = false;
  private controls: Controls;
  private controlsScheme: SchemeName = 'solo';
  private controlsReturn: MenuScreen = 'home';
  private binding: { scheme: SchemeName; action: ControlAction } | null = null;

  constructor(state: LobbyState, callbacks: MenuCallbacks, controls: Controls) {
    this.state = { ...state };
    this.cb = callbacks;
    this.controls = controls;
    this.versusP1 = state.carId;
    this.versusP2 = CAR_CONFIGS.find((c) => c.id !== state.carId)?.id ?? CAR_CONFIGS[0].id;
    const root = document.createElement('div');
    root.id = 'menu-root';
    root.innerHTML = `
      <section class="menu-screen" data-screen="home">
        <div class="menu-home-left">
          <div class="menu-kicker">Midnight Arcade Racing</div>
          <h1 class="menu-title">NEON<span>APEX</span></h1>
          <p class="menu-tagline">Kebut malam di kota neon. Pilih mobil, pilih trek, gas sampai finish.</p>
          <nav class="menu-nav">
            <button type="button" class="menu-item selected" data-action="race">SOLO RACE</button>
            <button type="button" class="menu-item" data-action="versus">1 VS 1 VERSUS</button>
            <button type="button" class="menu-item" data-action="cars">GARAGE</button>
            <button type="button" class="menu-item" data-action="tracks">TRACKS</button>
            <button type="button" class="menu-item promo" data-action="promo">PROMO TRAILER</button>
            <button type="button" class="menu-item" data-action="controls">CUSTOMIZE KONTROL</button>
          </nav>
          <div class="menu-hint"><kbd>↑</kbd><kbd>↓</kbd> pilih · <kbd>Enter</kbd> buka · <kbd>Esc</kbd> kembali</div>
        </div>
        <div class="home-car-loading" id="home-car-loading">◌ Memuat model mobil…</div>
        <div class="telemetry-strip">
          <span class="ts-group"><b id="home-car-name">—</b><i>|</i><span id="home-car-class">CLASS —</span></span>
          <span class="ts-sep"></span>
          <span class="ts-group"><span class="ts-label">TRACK</span><b id="home-track-name">—</b></span>
          <span class="ts-sep"></span>
          <span class="ts-group"><span class="ts-label">MODE</span><b id="home-mode">SOLO RACE</b></span>
        </div>
      </section>

      <section class="menu-screen" data-screen="cars">
        <div class="menu-head">
          <div>
            <div class="menu-kicker" id="cars-kicker">Langkah 1 · Garasi · 8 Mobil</div>
            <h1 class="menu-title small">PILIH <span id="cars-title-accent">MOBIL</span></h1>
            <div class="vs-turn-tag hidden" id="cars-turn-tag">P1 · MERAH</div>
          </div>
          <button type="button" class="menu-back" data-action="back">← Kembali</button>
        </div>
        <div class="garage-loading hidden" id="garage-loading">
          <div class="gl-kicker">Garage · 8 Mobil</div>
          <div class="gl-title">MENYIAPKAN <span>GARASI</span></div>
          <div class="gl-bar"><i id="garage-loading-bar"></i></div>
          <div class="gl-pct" id="garage-loading-pct">0%</div>
        </div>
        <div class="cars-layout">
          <div class="garage-main">
            <div class="car-preview-wrap">
              <div class="car-preview" id="car-preview">
                <div class="car-preview-loading" id="car-preview-loading">
                  <div class="cpl-text" id="car-preview-loading-text">◌ Memuat model 3D…</div>
                  <div class="cpl-bar"><i id="car-preview-bar"></i></div>
                  <div class="cpl-pct" id="car-preview-pct">0%</div>
                </div>
              </div>
            </div>
            <div class="menu-card car-stats" id="car-stats"></div>
          </div>
          <div class="cars-bottom">
            <div class="car-strip" id="car-strip"></div>
          </div>
        </div>
        <div class="menu-actions-row">
          <button type="button" class="menu-btn primary" id="cars-next-btn" data-action="difficulty">LANJUT KE KESULITAN ▶</button>
          <div class="menu-hint"><kbd>←</kbd><kbd>→</kbd> ganti mobil · seret untuk memutar · <kbd>Enter</kbd> lanjut · <kbd>Esc</kbd> kembali</div>
        </div>
      </section>

      <section class="menu-screen" data-screen="difficulty">
        <div class="menu-head">
          <div>
            <div class="menu-kicker">Langkah 2 · Mode & Kesulitan</div>
            <h1 class="menu-title small">PILIH <span>KESULITAN</span></h1>
          </div>
          <button type="button" class="menu-back" data-action="back">← Kembali</button>
        </div>
        <div class="diff-layout">
          <div class="diff-grid" id="diff-grid">
            ${TIER_ORDER.map(
              (tier) => `
              <button type="button" class="diff-card tier-${tier}" data-diff="${tier}">
                <span class="diff-tier">${TIER_LABEL[tier]}</span>
                <span class="diff-en">${tier.toUpperCase()}</span>
                <span class="diff-desc">${TIER_DESCRIPTION[tier]}</span>
                <span class="diff-count" id="diff-count-${tier}"></span>
              </button>`,
            ).join('')}
          </div>
          <div class="menu-card settings-card setup-card">
            <div class="mode-row">
              <span class="mode-label">MODE</span>
              <div class="seg-group" id="menu-mode-group">
                <button type="button" class="seg" data-mode="race">Balapan</button>
                <button type="button" class="seg" data-mode="timetrial">Time Trial</button>
              </div>
            </div>
            <label class="rb-row"><input type="checkbox" id="menu-rb-toggle" /> Rubber band (maks ±5%)</label>
            <p class="settings-note">Kesulitan menentukan grup trek yang tersedia dan kecepatan AI. Rubber band & kesulitan berlaku untuk mode Balapan. Tekan <kbd>M</kbd> di dalam balapan untuk bisu suara.</p>
            <div class="diff-summary">
              <div><span class="lc-label">Mobil</span><b id="diff-car-name">—</b></div>
              <div><span class="lc-label">Trek</span><b id="diff-track-name">—</b></div>
            </div>
          </div>
        </div>
        <div class="menu-actions-row">
          <button type="button" class="menu-btn primary" data-action="tracks">LANJUT KE TREK ▶</button>
          <div class="menu-hint"><kbd>←</kbd><kbd>→</kbd> ubah kesulitan · <kbd>Enter</kbd> lanjut · <kbd>Esc</kbd> kembali</div>
        </div>
      </section>

      <section class="menu-screen" data-screen="tracks">
        <div class="menu-head">
          <div>
            <div class="menu-kicker" id="track-kicker">Sirkuit</div>
            <h1 class="menu-title small">PILIH <span id="track-title-accent">TREK</span></h1>
            <div class="vs-turn-tag hidden" id="tracks-turn-tag">1 VS 1</div>
          </div>
          <button type="button" class="menu-back" data-action="back">← Kembali</button>
        </div>
        <div class="track-grid" id="track-grid"></div>
        <div class="track-actions">
          <div class="tracks-versus-line hidden" id="tracks-versus-line"></div>
          <button type="button" class="menu-btn primary" id="tracks-start-btn" data-action="start">▶ MULAI BALAP</button>
          <button type="button" class="menu-btn ghost" id="tracks-controls-btn" data-action="controls">✎ Customize Kontrol</button>
          <div class="track-loading hidden" id="track-loading">◌ Menyiapkan trek…</div>
          <div class="menu-hint"><kbd>←</kbd><kbd>→</kbd><kbd>↑</kbd><kbd>↓</kbd> pilih trek · <kbd>Enter</kbd> mulai · <kbd>Esc</kbd> kembali</div>
        </div>
      </section>

      <section class="menu-screen" data-screen="controls">
        <div class="menu-head">
          <div>
            <div class="menu-kicker" id="controls-kicker">Customize Kontrol</div>
            <h1 class="menu-title small">CUSTOMIZE <span>KONTROL</span></h1>
            <div class="vs-turn-tag hidden" id="controls-turn-tag">1 VS 1</div>
          </div>
          <button type="button" class="menu-back" data-action="back">← Kembali</button>
        </div>
        <div class="controls-layout">
          <div class="menu-card customize-card">
            <div class="scheme-tabs" id="scheme-tabs">
              ${SCHEME_ORDER.map((s) => `<button type="button" class="seg" data-scheme="${s}">${SCHEME_LABEL[s]}</button>`).join('')}
            </div>
            <p class="customize-note" id="controls-note">Klik tombol aksi lalu tekan tombol baru. Tekan <kbd>Esc</kbd> untuk batal.</p>
            <div class="rebind-grid" id="rebind-grid"></div>
            <div class="rebind-foot">
              <button type="button" class="menu-btn ghost" data-action="controls-reset" id="controls-reset">↺ Reset Default</button>
              <button type="button" class="menu-btn primary" data-action="controls-done" id="controls-done">Selesai</button>
            </div>
          </div>
          <div class="menu-card controls-card">
            <div class="controls-grid">
              <div class="ctrl-row"><span class="keys"><kbd>C</kbd></span><span>Ganti kamera · VS AI / P1 (P2: <kbd>V</kbd>)</span></div>
              <div class="ctrl-row"><span class="keys"><kbd>B</kbd></span><span>Tahan untuk lihat ke belakang</span></div>
              <div class="ctrl-row"><span class="keys"><kbd>M</kbd></span><span>Suara on / off</span></div>
              <div class="ctrl-row"><span class="keys"><kbd>P</kbd></span><span>Mode Promo · trailer sinematik</span></div>
              <div class="ctrl-row"><span class="keys"><kbd>N</kbd></span><span>Ganti peta</span></div>
              <div class="ctrl-row"><span class="keys"><kbd>R</kbd></span><span>Reset ke checkpoint · VS AI / P1</span></div>
              <div class="ctrl-row"><span class="keys"><kbd>Ctrl Kanan</kbd></span><span>Reset ke checkpoint · 1 VS 1 P2 (bisa diubah di atas)</span></div>
              <div class="ctrl-row"><span class="keys"><kbd>Esc</kbd></span><span>Jeda / lanjut</span></div>
            </div>
            <p class="settings-note">Mapping Gas · Rem · Kiri · Kanan · Nitro · Drift tersimpan otomatis di perangkat ini. Hint HUD mengikuti mapping yang dipakai.</p>
          </div>
        </div>
      </section>

      <section class="menu-screen" data-screen="goodbye">
        <div class="menu-card goodbye-card">
          <h1 class="menu-title small">SEMOGA <span>BERKELIAR</span></h1>
          <p class="menu-tagline">Sampai jumpa di lintasan malam. Tutup tab ini atau kembali ke garasi.</p>
          <button type="button" class="menu-btn primary" data-action="home">← KEMBALI KE BERANDA</button>
        </div>
      </section>
      <button type="button" class="audio-indicator" id="audio-indicator" title="Suara On/Off (M)">AUDIO: OFF</button>
    `;
    document.body.appendChild(root);
    this.root = root;
    this.screens = {};
    root.querySelectorAll<HTMLElement>('.menu-screen').forEach((s) => {
      this.screens[s.dataset.screen!] = s;
    });
    this.preview = new CarPreview(this.root.querySelector<HTMLElement>('#car-preview')!);
    this.preview.onStatus = (status: PreviewStatus) => this.setPreviewStatus(status);
    this.preview.onProgress = (_carId, fraction) => this.setPreviewProgress(fraction);
    // Warm every garage model while the boot screen is still up.
    this.garageReady = this.preview.preloadAll(CAR_CONFIGS.map((c) => c.id));
    this.bindEvents();
    this.renderCarStats();
    this.renderCarStrip();
    this.renderDifficulty();
    this.renderTracks();
    this.sync();
  }

  get currentScreen() {
    return this.screenName;
  }

  private bindEvents() {
    this.root.addEventListener('pointerover', (e) => {
      const card = (e.target as HTMLElement).closest<HTMLElement>('.track-card');
      if (card?.dataset.track) this.cb.onPreloadTrack?.(card.dataset.track);
      const item = (e.target as HTMLElement).closest<HTMLElement>('.menu-item');
      if (item && this.screenName === 'home') {
        const buttons = Array.from(this.screens['home'].querySelectorAll<HTMLElement>('.menu-item'));
        const idx = buttons.indexOf(item);
        if (idx >= 0) this.selectHomeItem(idx);
      }
    });
    this.root.addEventListener('click', (e) => {
      if (!document.body.classList.contains('boot-done')) return;
      if ((e.target as HTMLElement).closest('#audio-indicator')) {
        this.cb.onToggleAudio?.();
        return;
      }
      const target = (e.target as HTMLElement).closest<HTMLElement>('[data-action], [data-car], [data-track], [data-mode], [data-diff], [data-scheme], [data-bind]');
      if (!target) return;
      if (target.dataset.scheme) {
        this.controlsScheme = target.dataset.scheme as SchemeName;
        this.binding = null;
        this.cb.onUiClick();
        this.renderControls();
        return;
      }
      if (target.dataset.bind) {
        this.binding = { scheme: this.activeControlsScheme(), action: target.dataset.bind as ControlAction };
        this.cb.onUiClick();
        (document.activeElement as HTMLElement | null)?.blur();
        this.renderControls();
        return;
      }
      if (target.dataset.car) {
        const idx = CAR_CONFIGS.findIndex((c) => c.id === target.dataset.car);
        if (idx >= 0) this.focusCar(idx, true);
        return;
      }
      if (target.dataset.track) {
        this.cb.onTrack(target.dataset.track);
        return;
      }
      if (target.dataset.mode) {
        this.cb.onMode(target.dataset.mode as RaceMode);
        return;
      }
      if (target.dataset.diff) {
        this.cb.onDifficulty(target.dataset.diff as Difficulty);
        return;
      }
      const action = target.dataset.action;
      if (!action) return;
      this.cb.onUiClick();
      if (action === 'start') {
        if (this.versusStage === 'final') this.cb.onStartVersus(this.versusP1, this.versusP2);
        else this.cb.onStart();
      }
      else if (action === 'promo') this.cb.onPromo();
      else if (action === 'versus') this.startVersusFlow();
      else if (action === 'race' || action === 'cars') this.show('cars');
      else if (action === 'difficulty') {
        if (this.versusStage === 'p1' || this.versusStage === 'p2') this.advanceVersusCars();
        else this.show('difficulty');
      }
      else if (action === 'tracks') {
        if (this.versusStage === 'p2') this.advanceVersusCars();
        else this.show('tracks');
      }
      else if (action === 'controls') {
        if (this.screenName !== 'controls') this.controlsReturn = this.screenName;
        this.controlsScheme = 'solo';
        this.show('controls');
      }
      else if (action === 'controls-reset') {
        this.controls.reset(this.activeControlsScheme());
        this.binding = null;
        this.renderControls();
      }
      else if (action === 'controls-done') this.finishControls();
      else if (action === 'quit') this.show('goodbye');
      else if (action === 'home') this.show('home');
      else if (action === 'back') {
        this.cb.onUiSound?.('back');
        this.back();
      }
    });

    const rb = this.root.querySelector<HTMLInputElement>('#menu-rb-toggle')!;
    rb.addEventListener('change', () => this.cb.onRubberBand(rb.checked));

    window.addEventListener('keydown', (e) => {
      if (this.hidden || !document.body.classList.contains('boot-done')) return;
      if (this.binding) {
        e.preventDefault();
        e.stopPropagation();
        this.cb.onCaptureKey?.();
        const { scheme, action } = this.binding;
        this.binding = null;
        if (e.code !== 'Escape') this.controls.bind(scheme, action, e.code);
        this.renderControls();
        return;
      }
      const visible = this.screenName;
      if (visible === 'home' || visible === 'goodbye') {
        const buttons = visible === 'home'
          ? Array.from(this.screens['home'].querySelectorAll<HTMLElement>('.menu-item'))
          : Array.from(this.screens[visible].querySelectorAll<HTMLElement>('button'));
        if (!buttons.length) return;
        const activeClass = visible === 'home' ? 'selected' : 'kbd-focus';
        let idx = buttons.findIndex((b) => b.classList.contains(activeClass));
        if (e.code === 'ArrowDown') {
          e.preventDefault();
          idx = (idx + 1 + buttons.length) % buttons.length;
          if (visible === 'home') this.selectHomeItem(idx);
          else buttons.forEach((b, i) => b.classList.toggle('kbd-focus', i === idx));
          this.cb.onUiSound?.('tick');
        } else if (e.code === 'ArrowUp') {
          e.preventDefault();
          idx = (idx - 1 + buttons.length) % buttons.length;
          if (visible === 'home') this.selectHomeItem(idx);
          else buttons.forEach((b, i) => b.classList.toggle('kbd-focus', i === idx));
          this.cb.onUiSound?.('tick');
        } else if (e.code === 'Enter') {
          e.preventDefault();
          (buttons[Math.max(0, idx)] as HTMLElement).click();
        }
      } else if (e.code === 'Escape') {
        e.preventDefault();
        this.cb.onUiClick();
        this.back();
      } else if (visible === 'cars') {
        if (e.code === 'ArrowRight') {
          e.preventDefault();
          this.focusCar((this.carFocus + 1) % CAR_CONFIGS.length, true);
          this.cb.onUiSound?.('tick');
        } else if (e.code === 'ArrowLeft') {
          e.preventDefault();
          this.focusCar((this.carFocus - 1 + CAR_CONFIGS.length) % CAR_CONFIGS.length, true);
          this.cb.onUiSound?.('tick');
        } else if (e.code === 'Enter') {
          e.preventDefault();
          this.cb.onUiClick();
          if (this.versusStage === 'p1' || this.versusStage === 'p2') this.advanceVersusCars();
          else this.show('difficulty');
        } else if (/^Digit[1-8]$/.test(e.code)) {
          const idx = Number(e.code.slice(5)) - 1;
          if (idx < CAR_CONFIGS.length) this.focusCar(idx, true);
        }
      } else if (visible === 'difficulty') {
        if (e.code === 'ArrowRight' || e.code === 'ArrowLeft') {
          e.preventDefault();
          const dir = e.code === 'ArrowRight' ? 1 : -1;
          const idx = TIER_ORDER.indexOf(this.state.difficulty);
          const next = TIER_ORDER[(idx + dir + TIER_ORDER.length) % TIER_ORDER.length];
          this.cb.onDifficulty(next);
        } else if (e.code === 'Enter') {
          e.preventDefault();
          this.cb.onUiClick();
          this.show('tracks');
        }
      } else if (visible === 'tracks') {
        const tier = this.tierTracks();
        const idx = Math.max(0, tier.indexOf(this.state.trackId));
        const pickTrack = (next: string | undefined) => {
          if (!next || next === this.state.trackId) return;
          this.cb.onUiSound?.('tick');
          this.cb.onTrack(next);
          this.cb.onPreloadTrack?.(next);
        };
        if (e.code === 'ArrowRight' || e.code === 'ArrowLeft') {
          e.preventDefault();
          const dir = e.code === 'ArrowRight' ? 1 : -1;
          pickTrack(tier[(idx + dir + tier.length) % tier.length]);
        } else if (e.code === 'ArrowUp' || e.code === 'ArrowDown') {
          e.preventDefault();
          const grid = this.root.querySelector<HTMLElement>('#track-grid');
          const cards = Array.from(this.root.querySelectorAll<HTMLElement>('#track-grid .track-card'));
          if (grid && cards.length) {
            const top = cards[0].offsetTop;
            const cols = Math.max(1, cards.filter((c) => c.offsetTop === top).length);
            const rows = Math.ceil(cards.length / cols);
            const row = Math.floor(idx / cols);
            const col = idx % cols;
            let targetRow = row + (e.code === 'ArrowDown' ? 1 : -1);
            if (targetRow < 0) targetRow = rows - 1;
            else if (targetRow >= rows) targetRow = 0;
            let target = targetRow * cols + col;
            if (target >= cards.length) target = cards.length - 1;
            pickTrack(cards[target]?.dataset.track);
          }
        } else if (e.code === 'Enter') {
          e.preventDefault();
          this.cb.onUiClick();
          this.show('tracks');
          if (this.versusStage === 'final') this.cb.onStartVersus(this.versusP1, this.versusP2);
          else this.cb.onStart();
        }
      }
    });
  }

  private selectHomeItem(index: number) {
    const buttons = Array.from(this.screens['home'].querySelectorAll<HTMLElement>('.menu-item'));
    buttons.forEach((b, i) => b.classList.toggle('selected', i === index));
  }

  private focusCar(index: number, apply: boolean) {
    this.carFocus = index;
    const car = CAR_CONFIGS[index];
    this.renderCarStats();
    this.renderCarStrip();
    if (this.screenName === 'cars') this.preview.setCar(car.id);
    else this.preview.preload(car.id);
    if (apply) this.cb.onCar(car.id);
  }

  private tierTracks(): string[] {
    return trackTiers()[this.state.difficulty] ?? GLB_MAP_ORDER;
  }

  private ensureTrackInTier() {
    if (this.pendingTrackFix) return;
    const tier = this.tierTracks();
    if (!tier.length || tier.includes(this.state.trackId)) return;
    this.pendingTrackFix = true;
    this.cb.onTrack(tier[0]);
    this.pendingTrackFix = false;
  }

  private back() {
    if (this.screenName === 'controls' && this.versusStage === 'controls-p2') {
      this.versusStage = 'controls-p1';
      this.controlsScheme = 'p1';
      this.binding = null;
      this.show('controls');
      return;
    }
    if (this.screenName === 'controls' && this.versusStage === 'controls-p1') {
      this.versusStage = 'off';
      this.binding = null;
      this.show('home');
      return;
    }
    if (this.screenName === 'cars' && this.versusStage === 'p2') {
      this.versusStage = 'p1';
      this.focusCar(Math.max(0, CAR_CONFIGS.findIndex((c) => c.id === this.versusP1)), true);
      this.show('cars');
      return;
    }
    if (this.screenName === 'cars' && this.versusStage === 'p1') {
      this.versusStage = 'off';
      this.show('home');
      return;
    }
    if (this.screenName === 'tracks' && this.versusStage === 'final') {
      this.versusStage = 'p2';
      this.focusCar(Math.max(0, CAR_CONFIGS.findIndex((c) => c.id === this.versusP2)), true);
      this.show('cars');
      return;
    }
    if (this.screenName === 'controls') {
      this.show(this.controlsReturn);
      return;
    }
    if (this.screenName === 'cars') this.show('home');
    else if (this.screenName === 'difficulty') this.show('cars');
    else if (this.screenName === 'tracks') this.show('difficulty');
    else this.show('home');
  }

  private startVersusFlow() {
    this.versusP1 = this.state.carId;
    this.versusP2 = CAR_CONFIGS.find((c) => c.id !== this.state.carId)?.id ?? CAR_CONFIGS[0].id;
    this.versusStage = 'controls-p1';
    this.controlsScheme = 'p1';
    this.binding = null;
    this.show('controls');
  }

  private activeControlsScheme(): SchemeName {
    if (this.versusStage === 'controls-p1') return 'p1';
    if (this.versusStage === 'controls-p2') return 'p2';
    return this.controlsScheme;
  }

  /** Overlapping P1/P2 key conflicts block the 1v1 setup until they are changed. */
  private versusConflict(): string | null {
    const p1 = this.controls.get('p1');
    const p2 = this.controls.get('p2');
    for (const a of CONTROL_ACTIONS) {
      for (const b of CONTROL_ACTIONS) {
        if (p1[a.action] === p2[b.action]) {
          return `${keyLabel(p1[a.action])} dipakai P1 (${a.label}) dan P2 (${b.label}). Ubah salah satu dulu.`;
        }
      }
    }
    return null;
  }

  private finishControls() {
    if (this.versusStage === 'controls-p1') {
      this.versusStage = 'controls-p2';
      this.controlsScheme = 'p2';
      this.binding = null;
      this.show('controls');
      return;
    }
    if (this.versusStage === 'controls-p2') {
      const conflict = this.versusConflict();
      if (conflict) {
        this.renderControls(conflict);
        return;
      }
      this.versusStage = 'p1';
      this.controlsScheme = 'p1';
      this.focusCar(Math.max(0, CAR_CONFIGS.findIndex((c) => c.id === this.versusP1)), false);
      this.show('cars');
      return;
    }
    this.show(this.controlsReturn);
  }

  private renderControls(warning?: string) {
    const scheme = this.activeControlsScheme();
    const locked = this.versusStage === 'controls-p1' || this.versusStage === 'controls-p2';
    const tabs = this.root.querySelector<HTMLElement>('#scheme-tabs');
    if (tabs) tabs.classList.toggle('hidden', locked);
    this.root.querySelectorAll<HTMLElement>('#scheme-tabs [data-scheme]').forEach((b) => {
      b.classList.toggle('on', b.dataset.scheme === scheme);
    });
    const turnTag = this.root.querySelector<HTMLElement>('#controls-turn-tag');
    if (turnTag) {
      turnTag.classList.toggle('hidden', !locked);
      turnTag.classList.toggle('p2', scheme === 'p2');
      turnTag.textContent = scheme === 'p1' ? '1 VS 1 · KONTROL P1' : '1 VS 1 · KONTROL P2';
    }
    const kicker = this.root.querySelector<HTMLElement>('#controls-kicker');
    if (kicker) kicker.textContent = locked ? `Wajib atur kontrol · ${SCHEME_LABEL[scheme]}` : 'Customize Kontrol · tersimpan otomatis';
    const note = this.root.querySelector<HTMLElement>('#controls-note');
    if (note) {
      if (warning) note.textContent = warning;
      else if (this.binding) note.textContent = `Tekan tombol baru untuk ${CONTROL_ACTIONS.find((a) => a.action === this.binding!.action)?.label} · Esc untuk batal.`;
      else if (locked) note.textContent = `Mode 1 VS 1 wajib atur kontrol P1 dan P2 dulu. Klik tombol aksi lalu tekan tombol baru.`;
      else note.textContent = 'Klik tombol aksi lalu tekan tombol baru. Tekan Esc untuk batal.';
      note.classList.toggle('warn', Boolean(warning) || Boolean(this.binding));
    }
    const grid = this.root.querySelector<HTMLElement>('#rebind-grid');
    if (grid) {
      const map = this.controls.get(scheme);
      grid.innerHTML = CONTROL_ACTIONS.map(({ action, label }) => {
        const capturing = this.binding?.scheme === scheme && this.binding?.action === action;
        return `<button type="button" class="rebind-row${capturing ? ' capturing' : ''}" data-bind="${action}">
          <span class="rb-action">${label}</span>
          <kbd class="rb-key">${capturing ? 'Tekan tombol…' : keyLabel(map[action])}</kbd>
        </button>`;
      }).join('');
    }
    const done = this.root.querySelector<HTMLElement>('#controls-done');
    if (done) {
      done.textContent =
        this.versusStage === 'controls-p1' ? 'Lanjut ke Kontrol P2 ▶' : this.versusStage === 'controls-p2' ? 'Lanjut Pilih Mobil ▶' : 'Selesai';
    }
    const reset = this.root.querySelector<HTMLElement>('#controls-reset');
    if (reset) reset.textContent = locked ? `↺ Reset Default ${scheme === 'p1' ? 'P1' : 'P2'}` : '↺ Reset Default';
  }

  private advanceVersusCars() {
    if (this.versusStage === 'p1') {
      this.versusP1 = this.state.carId;
      this.versusStage = 'p2';
      const idx = Math.max(0, CAR_CONFIGS.findIndex((c) => c.id === this.versusP2));
      this.focusCar(idx, true);
      this.show('cars');
    } else if (this.versusStage === 'p2') {
      this.versusP2 = this.state.carId;
      this.versusStage = 'final';
      this.show('tracks');
    }
  }

  private syncVersusStageUi() {
    const turnTag = this.root.querySelector<HTMLElement>('#cars-turn-tag');
    const kicker = this.root.querySelector<HTMLElement>('#cars-kicker');
    const accent = this.root.querySelector<HTMLElement>('#cars-title-accent');
    const nextBtn = this.root.querySelector<HTMLElement>('#cars-next-btn');
    const trackTag = this.root.querySelector<HTMLElement>('#tracks-turn-tag');
    const trackLine = this.root.querySelector<HTMLElement>('#tracks-versus-line');
    const trackAccent = this.root.querySelector<HTMLElement>('#track-title-accent');
    const startBtn = this.root.querySelector<HTMLElement>('#tracks-start-btn');
    const carName = (id: string) => CAR_CONFIGS.find((c) => c.id === id)?.name.toUpperCase() ?? '—';
    const vs = this.versusStage !== 'off';
    if (turnTag) {
      turnTag.classList.toggle('hidden', !vs);
      turnTag.classList.toggle('p2', this.versusStage === 'p2');
      turnTag.textContent = this.versusStage === 'p1' ? 'P1 · MERAH' : this.versusStage === 'p2' ? 'P2 · BIRU' : '';
    }
    if (kicker) kicker.textContent = vs
      ? this.versusStage === 'p1' ? '1 VS 1 · GILIRAN P1' : '1 VS 1 · GILIRAN P2'
      : 'Langkah 1 · Garasi · 8 Mobil';
    if (accent) accent.textContent = vs ? (this.versusStage === 'p1' ? 'P1' : 'P2') : 'MOBIL';
    if (nextBtn) {
      const label = nextBtn.querySelector('span') ?? nextBtn;
      nextBtn.textContent = this.versusStage === 'p1' ? 'LANJUT KE P2 ▶' : this.versusStage === 'p2' ? 'LANJUT KE TREK ▶' : 'LANJUT KE KESULITAN ▶';
      void label;
    }
    if (trackTag) {
      trackTag.classList.toggle('hidden', this.versusStage !== 'final');
      trackTag.textContent = `1 VS 1 · ${carName(this.versusP1)} VS ${carName(this.versusP2)}`;
    }
    if (trackAccent) trackAccent.textContent = this.versusStage === 'final' ? 'TREK' : 'TREK';
    if (trackLine) {
      trackLine.classList.toggle('hidden', this.versusStage !== 'final');
      trackLine.innerHTML = this.versusStage === 'final'
        ? `<span class="tv-p1">P1 ${carName(this.versusP1)}</span><i>VS</i><span class="tv-p2">P2 ${carName(this.versusP2)}</span>`
        : '';
    }
    if (startBtn) startBtn.textContent = this.versusStage === 'final' ? '▶ MULAI 1 VS 1' : '▶ MULAI BALAP';
  }

  private async loadGarageThenShow(carId: string) {
    if (this.garageLoadingNow) return;
    this.garageLoadingNow = true;
    const screen = this.screens['cars'];
    const overlay = this.root.querySelector<HTMLElement>('#garage-loading');
    const bar = this.root.querySelector<HTMLElement>('#garage-loading-bar');
    const pct = this.root.querySelector<HTMLElement>('#garage-loading-pct');
    overlay?.classList.remove('hidden');
    screen?.classList.add('garage-loading-on');
    const setPct = (fraction: number) => {
      const p = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
      if (bar) bar.style.width = `${p}%`;
      if (pct) pct.textContent = `${p}%`;
    };
    setPct(0);
    try {
      await this.preview.prepareRemaining(
        CAR_CONFIGS.map((c) => c.id),
        (done, total) => setPct(total ? done / total : 1),
      );
      this.garageLoaded = true;
    } finally {
      this.garageLoadingNow = false;
      overlay?.classList.add('hidden');
      screen?.classList.remove('garage-loading-on');
    }
    if (this.screenName !== 'cars') return;
    const car = CAR_CONFIGS[this.carFocus] ?? CAR_CONFIGS[0];
    this.preview.setCar(car?.id ?? carId);
  }

  private setPreviewStatus(status: PreviewStatus) {
    this.previewStatus = status;
    const overlay = this.root.querySelector<HTMLElement>('#car-preview-loading');
    if (overlay) {
      overlay.classList.toggle('hidden', status === 'ready');
      const label = this.root.querySelector<HTMLElement>('#car-preview-loading-text');
      const text =
        status === 'loading' ? '◌ Memuat model 3D…' : status === 'failed' ? '⚠ Model 3D gagal dimuat' : '';
      if (label) label.textContent = text;
      else overlay.textContent = text;
    }
    if (status === 'loading') this.setPreviewProgress(0);
    this.refreshStatus();
  }

  private setPreviewProgress(fraction: number) {
    if (this.previewStatus !== 'loading') return;
    const pct = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
    if (pct === this.previewPercent) return;
    this.previewPercent = pct;
    const pctEl = this.root.querySelector<HTMLElement>('#car-preview-pct');
    const bar = this.root.querySelector<HTMLElement>('#car-preview-bar');
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (bar) bar.style.width = `${pct}%`;
    this.refreshStatus();
  }

  private renderCarStats() {
    const car = CAR_CONFIGS[this.carFocus] ?? CAR_CONFIGS[0];
    const el = this.root.querySelector('#car-stats');
    if (!el) return;
    el.innerHTML = `
      <div class="cs-top">
        <span class="gc-class class-${car.class.replace('+', 'plus')}">Class ${car.class}</span>
        <span class="cs-year">${car.year} · ${car.classLabel}</span>
      </div>
      <div class="cs-name">${car.name}</div>
      <div class="cs-model">${car.modelName}</div>
      <div class="cs-stats">
        ${STAT_ROWS.map(
          (row) => `
          <div class="cs-stat">
            <span class="cs-label">${row.label}</span>
            <span class="cs-bar"><i style="width:${car.stats[row.key]}%"></i></span>
            <span class="cs-val">${car.stats[row.key]}</span>
          </div>`,
        ).join('')}
      </div>
      <div class="cs-foot" id="car-preview-status">${this.statusText()}</div>
    `;
  }

  private statusText(): string {
    if (this.previewStatus === 'loading') return `◌ Memuat model 3D… ${this.previewPercent}%`;
    if (this.previewStatus === 'failed') return '⚠ Model 3D gagal dimuat — pratinjau cadangan';
    const car = CAR_CONFIGS.find((c) => c.id === this.state.carId);
    return car && car.id === this.state.carId ? '● Mobil terpasang · seret pratinjau untuk memutar' : 'Pilih mobil ini untuk dipakai';
  }

  private refreshStatus() {
    const el = this.root.querySelector('#car-preview-status');
    if (el) el.textContent = this.statusText();
  }

  setCarLoading(loading: boolean) {
    if (loading) {
      this.previewStatus = 'loading';
      this.previewPercent = 0;
    } else if (this.previewStatus === 'loading') this.previewStatus = 'ready';
    this.root.querySelector('#home-car-loading')?.classList.toggle('hidden', !loading);
    this.refreshStatus();
  }

  setCarFailed(failed: boolean) {
    this.previewStatus = failed ? 'failed' : 'ready';
    this.root.querySelector('#home-car-loading')?.classList.add('hidden');
    this.refreshStatus();
  }

  private renderCarStrip() {
    const strip = this.root.querySelector('#car-strip');
    if (!strip) return;
    const cards = strip.querySelectorAll<HTMLElement>('.car-card');
    if (cards.length === CAR_CONFIGS.length) {
      cards.forEach((card, i) => {
        const car = CAR_CONFIGS[i];
        card.classList.toggle('selected', car.id === this.state.carId);
        card.classList.toggle('focused', i === this.carFocus);
      });
      return;
    }
    strip.innerHTML = CAR_CONFIGS.map(
      (car, i) => `
      <button type="button" class="car-card ${car.id === this.state.carId ? 'selected' : ''} ${i === this.carFocus ? 'focused' : ''}" data-car="${car.id}">
        <div class="cc-class class-${car.class.replace('+', 'plus')}">${car.class}</div>
        <div class="cc-name">${car.name}</div>
        <div class="cc-model">${car.classLabel}</div>
        <div class="cc-mini">
          ${STAT_ROWS.map((row) => `<span><i style="height:${car.stats[row.key]}%"></i></span>`).join('')}
        </div>
      </button>`,
    ).join('');
  }

  private renderDifficulty() {
    const tiers = trackTiers();
    this.root.querySelectorAll<HTMLElement>('#diff-grid .diff-card').forEach((card) => {
      const tier = card.dataset.diff as Difficulty;
      card.classList.toggle('on', tier === this.state.difficulty);
      const count = card.querySelector('.diff-count');
      if (count) count.textContent = `${tiers[tier].length} trek tersedia`;
    });
  }

  private renderTracks() {
    const grid = this.root.querySelector('#track-grid');
    if (!grid) return;
    const tier = this.tierTracks();
    const kicker = this.root.querySelector('#track-kicker');
    if (kicker) kicker.textContent = `Kesulitan ${TIER_LABEL[this.state.difficulty].toLowerCase()} · ${tier.length} trek`;
    const best = readBestLaps();
    grid.innerHTML = tier.map((id) => {
      const info = TRACK_INFO[id] ?? { name: glbMapTheme(id).label, subtitle: '', difficulty: 'Sedang', laps: 3, accent: '#3df2ff', accent2: '#ff3bd4' };
      const theme = glbMapTheme(id);
      const bg = theme.sky[0];
      const fg = theme.sky[2];
      return `
      <button type="button" class="track-card ${id === this.state.trackId ? 'selected' : ''}" data-track="${id}" style="--ta:${info.accent};--tb:${info.accent2}">
        <div class="tc-thumb" style="--bg:${bg};--fg:${fg}">
          ${trackPreviewSvg(id, theme, info.accent, info.accent2)}
          <span class="tc-best">BEST ${formatLap(best[id] ?? null)}</span>
          <span class="tc-length">${trackPreview(id).lengthM} m</span>
        </div>
        <div class="tc-body">
          <div class="tc-name">${info.name}</div>
          <div class="tc-sub">${info.subtitle}</div>
          <div class="tc-meta">
            <span><b>${info.laps}</b> lap</span>
            <span><b>Kesulitan ${TIER_LABEL[tierOfTrack(id)]}</b></span>
            <span class="tc-theme">Tema ${theme.label}</span>
          </div>
        </div>
      </button>`;
    }).join('');
  }

  setState(state: Partial<LobbyState>) {
    const prevDifficulty = this.state.difficulty;
    this.state = { ...this.state, ...state };
    const idx = CAR_CONFIGS.findIndex((c) => c.id === this.state.carId);
    if (idx >= 0) this.carFocus = idx;
    if (state.difficulty && state.difficulty !== prevDifficulty) this.ensureTrackInTier();
    this.renderCarStats();
    this.renderCarStrip();
    this.renderDifficulty();
    this.renderTracks();
    this.sync();
  }

  private sync() {
    const car = CAR_CONFIGS.find((c) => c.id === this.state.carId) ?? CAR_CONFIGS[0];
    const info = TRACK_INFO[this.state.trackId] ?? { name: glbMapTheme(this.state.trackId).label, difficulty: 'Sedang', laps: 3 };
    const set = (sel: string, text: string) => {
      const el = this.root.querySelector(sel);
      if (el) el.textContent = text;
    };
    set('#home-car-name', car.name.toUpperCase());
    set('#home-car-class', `CLASS ${car.class}`);
    set('#home-track-name', info.name.toUpperCase());
    set('#home-mode', this.state.mode === 'race' ? 'SOLO RACE' : 'TIME TRIAL');
    set('#diff-car-name', `${car.name} · Class ${car.class}`);
    set('#diff-track-name', `${info.name} · ${TIER_LABEL[tierOfTrack(this.state.trackId)]}`);
    set('#setup-car-name', car.name);
    set('#setup-car-class', `${car.modelName}`);
    const pill = this.root.querySelector('#setup-car-class-pill');
    if (pill) {
      pill.textContent = `Class ${car.class}`;
      pill.className = `gc-class class-${car.class.replace('+', 'plus')}`;
    }
    const setupStats = this.root.querySelector('#setup-car-stats');
    if (setupStats) {
      setupStats.innerHTML = STAT_ROWS.map(
        (row) => `
        <div class="cs-stat">
          <span class="cs-label">${row.label}<span class="cs-val">${car.stats[row.key]}</span></span>
          <span class="cs-bar"><i style="width:${car.stats[row.key]}%"></i></span>
        </div>`,
      ).join('');
    }
    set('#setup-track-name', info.name);
    set('#setup-track-meta', `${info.difficulty} · ${info.laps} lap`);
    const thumb = this.root.querySelector<HTMLElement>('#setup-track-thumb');
    if (thumb) {
      const theme = glbMapTheme(this.state.trackId);
      const ti = TRACK_INFO[this.state.trackId] ?? { accent: '#3df2ff', accent2: '#ff3bd4' };
      thumb.style.setProperty('--ta', ti.accent);
      thumb.style.setProperty('--tb', ti.accent2);
      thumb.style.setProperty('--bg', theme.sky[0]);
      thumb.style.setProperty('--fg', theme.sky[2]);
    }
    set('#setup-car-name', car.name);
    set('#setup-car-class', `${car.modelName} · Class ${car.class}`);
    set('#setup-track-name', info.name);
    set('#setup-track-meta', `${info.difficulty} · ${info.laps} lap · ${glbMapTheme(this.state.trackId).label}`);
    this.root.querySelectorAll<HTMLElement>('#menu-mode-group .seg').forEach((b) => b.classList.toggle('on', b.dataset.mode === this.state.mode));
    this.root.querySelectorAll<HTMLElement>('#menu-diff-group .seg').forEach((b) => b.classList.toggle('on', b.dataset.diff === this.state.difficulty));
    const rb = this.root.querySelector<HTMLInputElement>('#menu-rb-toggle');
    if (rb) rb.checked = this.state.rubberBand;
  }

  show(screen: MenuScreen) {
    this.screenName = screen;
    for (const [name, el] of Object.entries(this.screens)) {
      el.classList.toggle('active', name === screen);
    }
    this.syncVersusStageUi();
    this.cb.onScreen?.(screen);
    if (screen === 'tracks') {
      this.ensureTrackInTier();
      this.renderTracks();
      this.cb.onPreloadTrack?.(this.state.trackId);
      this.setTrackLoading(this.state.trackId, true);
    }
    if (screen === 'difficulty') this.renderDifficulty();
    if (screen === 'controls') {
      this.binding = null;
      this.renderControls();
    }
    if (screen === 'cars') {
      this.renderCarStats();
      this.renderCarStrip();
      const car = CAR_CONFIGS[this.carFocus] ?? CAR_CONFIGS[0];
      this.preview.start();
      if (!this.garageLoaded) {
        void this.loadGarageThenShow(car.id);
      } else {
        this.preview.setCar(car.id);
      }
    } else {
      this.preview.stop();
    }
  }

  /** Show/hide the "preparing track" hint on the track-select screen. */
  setTrackLoading(id: string, loading: boolean) {
    const el = this.root.querySelector<HTMLElement>('#track-loading');
    if (!el) return;
    const active = this.screenName === 'tracks' && this.state.trackId === id;
    el.classList.toggle('hidden', !(active && loading));
    el.classList.toggle('ready', !loading);
  }

  /** Resolves once every garage preview is prepared and warmed on the GPU. */
  waitForGarageReady(): Promise<void> {
    return this.garageReady;
  }

  /** Boot-screen preparation: parse and cache every garage car, then mark the garage ready. */
  async prepareGarageForBoot(onProgress?: (done: number, total: number) => void): Promise<void> {
    await this.preview.prepareRemaining(
      CAR_CONFIGS.map((c) => c.id),
      onProgress,
    );
    this.garageLoaded = true;
  }

  setHidden(hidden: boolean) {
    this.hidden = hidden;
    this.root.classList.toggle('hidden', hidden);
  }
}
