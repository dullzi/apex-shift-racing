import { CAR_CONFIGS, type CarConfig } from '../graphics/glbCars';
import { MAP_ORDER, mapTheme } from '../world/mapThemes';

export type MenuScreen = 'home' | 'cars' | 'tracks' | 'setup' | 'controls' | 'goodbye';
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
  onCar: (id: string) => void;
  onTrack: (id: string) => void;
  onMode: (mode: RaceMode) => void;
  onDifficulty: (diff: Difficulty) => void;
  onRubberBand: (on: boolean) => void;
  onUiClick: () => void;
}

const STAT_ROWS: Array<{ key: keyof CarConfig['stats']; label: string }> = [
  { key: 'topSpeed', label: 'KECEPATAN' },
  { key: 'accel', label: 'AKSELERASI' },
  { key: 'handling', label: 'DRIFT' },
  { key: 'nitro', label: 'NOS' },
];

const TRACK_INFO: Record<string, { name: string; subtitle: string; difficulty: string; laps: number; accent: string; accent2: string }> = {
  downtown: { name: 'Downtown Night', subtitle: 'Jalan kota neon · tikungan padat', difficulty: 'Sedang', laps: 3, accent: '#3df2ff', accent2: '#ff3bd4' },
  coastal: { name: 'Neon Harbor', subtitle: 'Sirkuit pelabuhan · udara basah', difficulty: 'Mudah', laps: 3, accent: '#38e8ff', accent2: '#2e7bff' },
  mountain: { name: 'Midnight Mountain', subtitle: 'Lereng pinus · kabut tipis', difficulty: 'Sulit', laps: 4, accent: '#9dff8a', accent2: '#3df2ff' },
  desert: { name: 'Crimson Desert', subtitle: 'Gurun panas · kecepatan tinggi', difficulty: 'Sulit', laps: 4, accent: '#ffc34a', accent2: '#ff3bd4' },
};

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

  constructor(state: LobbyState, callbacks: MenuCallbacks) {
    this.state = { ...state };
    this.cb = callbacks;
    const root = document.createElement('div');
    root.id = 'menu-root';
    root.innerHTML = `
      <section class="menu-screen" data-screen="home">
        <div class="menu-home-left">
          <div class="menu-kicker">Midnight Arcade Racing</div>
          <h1 class="menu-title">NEON<span>APEX</span></h1>
          <p class="menu-tagline">Kebut malam di kota neon. Pilih mobil, pilih trek, gas sampai finish.</p>
          <nav class="menu-nav">
            <button type="button" class="menu-btn primary" data-action="race"><span class="mb-key">▶</span> BALAP</button>
            <button type="button" class="menu-btn" data-action="cars"><span class="mb-key">01</span> PILIH MOBIL</button>
            <button type="button" class="menu-btn" data-action="tracks"><span class="mb-key">02</span> PILIH TREK</button>
            <button type="button" class="menu-btn" data-action="controls"><span class="mb-key">03</span> KONTROL</button>
            <button type="button" class="menu-btn ghost" data-action="quit"><span class="mb-key">✕</span> KELUAR</button>
          </nav>
          <div class="menu-hint"><kbd>↑</kbd><kbd>↓</kbd> pilih · <kbd>Enter</kbd> buka · <kbd>Esc</kbd> kembali</div>
        </div>
        <div class="menu-home-right">
          <div class="menu-card lobby-card">
            <div class="lc-label">Armada Terpilih</div>
            <div class="lc-car" id="home-car-name">—</div>
            <div class="lc-sub" id="home-car-class">—</div>
            <div class="lc-divider"></div>
            <div class="lc-label">Trek</div>
            <div class="lc-track" id="home-track-name">—</div>
            <div class="lc-sub" id="home-track-meta">—</div>
            <div class="lc-divider"></div>
            <div class="lc-row"><span>Mode</span><b id="home-mode">Balapan</b></div>
            <div class="lc-row"><span>Kesulitan</span><b id="home-diff">Normal</b></div>
            <div class="lc-row"><span>Rubber band</span><b id="home-rb">Aktif</b></div>
          </div>
        </div>
      </section>

      <section class="menu-screen" data-screen="cars">
        <div class="menu-head">
          <div>
            <div class="menu-kicker">Garage · 8 Mobil</div>
            <h1 class="menu-title small">PILIH <span>MOBIL</span></h1>
          </div>
          <button type="button" class="menu-back" data-action="back">← Kembali</button>
        </div>
        <div class="cars-layout">
          <div class="menu-card car-stats" id="car-stats"></div>
          <div class="cars-bottom">
            <div class="car-strip" id="car-strip"></div>
          </div>
        </div>
        <div class="menu-actions-row">
          <button type="button" class="menu-btn primary" data-action="setup">LANJUT KE SETELAN ▶</button>
          <div class="menu-hint"><kbd>←</kbd><kbd>→</kbd> ganti mobil · <kbd>Enter</kbd> lanjut · <kbd>Esc</kbd> kembali</div>
        </div>
      </section>

      <section class="menu-screen" data-screen="tracks">
        <div class="menu-head">
          <div>
            <div class="menu-kicker">Sirkuit · ${MAP_ORDER.length} Trek</div>
            <h1 class="menu-title small">PILIH <span>TREK</span></h1>
          </div>
          <button type="button" class="menu-back" data-action="back">← Kembali</button>
        </div>
        <div class="track-grid" id="track-grid"></div>
        <div class="track-actions">
          <button type="button" class="menu-btn primary" data-action="setup">LANJUT KE SETELAN ▶</button>
          <div class="menu-hint"><kbd>←</kbd><kbd>→</kbd> pilih trek · <kbd>Enter</kbd> lanjut · <kbd>Esc</kbd> kembali</div>
        </div>
      </section>

      <section class="menu-screen" data-screen="setup">
        <div class="menu-head">
          <div>
            <div class="menu-kicker">Siap Balap · Mode & Kesulitan</div>
            <h1 class="menu-title small">SIAP <span>BALAP</span></h1>
          </div>
          <button type="button" class="menu-back" data-action="back">← Kembali</button>
        </div>
        <div class="setup-layout">
          <div class="menu-card setup-summary">
            <div class="setup-card-head">
              <span class="lc-label">Mobil</span>
              <span class="gc-class" id="setup-car-class-pill">Class —</span>
            </div>
            <div class="lc-car" id="setup-car-name">—</div>
            <div class="lc-sub" id="setup-car-class">—</div>
            <div class="setup-stats" id="setup-car-stats"></div>
          </div>
          <div class="menu-card setup-track">
            <div class="setup-track-thumb" id="setup-track-thumb"><span class="tc-thumb-road"></span></div>
            <div class="setup-card-head">
              <span class="lc-label">Trek</span>
              <span class="lc-sub" id="setup-track-meta">—</span>
            </div>
            <div class="lc-track" id="setup-track-name">—</div>
          </div>
          <div class="menu-card settings-card setup-card">
            <div class="mode-row">
              <span class="mode-label">MODE</span>
              <div class="seg-group" id="menu-mode-group">
                <button type="button" class="seg" data-mode="race">Balapan</button>
                <button type="button" class="seg" data-mode="timetrial">Time Trial</button>
              </div>
            </div>
            <div class="mode-row">
              <span class="mode-label">KESULITAN</span>
              <div class="seg-group" id="menu-diff-group">
                <button type="button" class="seg" data-diff="easy">Mudah</button>
                <button type="button" class="seg" data-diff="normal">Normal</button>
                <button type="button" class="seg" data-diff="hard">Sulit</button>
              </div>
            </div>
            <label class="rb-row"><input type="checkbox" id="menu-rb-toggle" /> Rubber band (maks ±5%)</label>
            <p class="settings-note">Kesulitan & rubber band berlaku untuk mode Balapan. Tekan <kbd>M</kbd> di dalam balapan untuk bisu suara.</p>
          </div>
        </div>
        <div class="setup-actions">
          <button type="button" class="menu-btn primary" data-action="start">▶ MULAI BALAP</button>
          <div class="menu-hint"><kbd>←</kbd><kbd>→</kbd> ubah · <kbd>Enter</kbd> mulai · <kbd>Esc</kbd> kembali</div>
        </div>
      </section>

      <section class="menu-screen" data-screen="controls">
        <div class="menu-head">
          <div>
            <div class="menu-kicker">Cara Bermain</div>
            <h1 class="menu-title small">KONTROL</h1>
          </div>
          <button type="button" class="menu-back" data-action="back">← Kembali</button>
        </div>
        <div class="menu-card controls-card">
          <div class="controls-grid">
            <div class="ctrl-row"><span class="keys"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> / <kbd>↑</kbd><kbd>←</kbd><kbd>↓</kbd><kbd>→</kbd></span><span>Gas · belok · rem</span></div>
            <div class="ctrl-row"><span class="keys"><kbd>Space</kbd></span><span>Handbrake / drift</span></div>
            <div class="ctrl-row"><span class="keys"><kbd>Shift</kbd></span><span>Nitro</span></div>
            <div class="ctrl-row"><span class="keys"><kbd>C</kbd></span><span>Ganti kamera (Chase · Hood · Cockpit)</span></div>
            <div class="ctrl-row"><span class="keys"><kbd>M</kbd></span><span>Suara on / off</span></div>
            <div class="ctrl-row"><span class="keys"><kbd>P</kbd></span><span>Ganti peta (4 tema)</span></div>
            <div class="ctrl-row"><span class="keys"><kbd>R</kbd></span><span>Reset ke checkpoint</span></div>
            <div class="ctrl-row"><span class="keys"><kbd>Esc</kbd></span><span>Jeda / lanjut</span></div>
          </div>
          <p class="settings-note">Semua kontrol juga bisa dibuka dari tombol <b>Kontrol</b> di panel jeda.</p>
        </div>
      </section>

      <section class="menu-screen" data-screen="goodbye">
        <div class="menu-card goodbye-card">
          <h1 class="menu-title small">SEMOGA <span>BERKELIAR</span></h1>
          <p class="menu-tagline">Sampai jumpa di lintasan malam. Tutup tab ini atau kembali ke garasi.</p>
          <button type="button" class="menu-btn primary" data-action="home">← KEMBALI KE BERANDA</button>
        </div>
      </section>
    `;
    document.body.appendChild(root);
    this.root = root;
    this.screens = {};
    root.querySelectorAll<HTMLElement>('.menu-screen').forEach((s) => {
      this.screens[s.dataset.screen!] = s;
    });
    this.bindEvents();
    this.renderCarStats();
    this.renderCarStrip();
    this.renderTracks();
    this.sync();
  }

  get currentScreen() {
    return this.screenName;
  }

  private bindEvents() {
    this.root.addEventListener('click', (e) => {
      const target = (e.target as HTMLElement).closest<HTMLElement>('[data-action], [data-car], [data-track], [data-mode], [data-diff]');
      if (!target) return;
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
      if (action === 'start') this.cb.onStart();
      else if (action === 'race' || action === 'setup') this.show('setup');
      else if (action === 'cars') this.show('cars');
      else if (action === 'tracks') this.show('tracks');
      else if (action === 'controls') this.show('controls');
      else if (action === 'quit') this.show('goodbye');
      else if (action === 'home') this.show('home');
      else if (action === 'back') this.show('home');
    });

    const rb = this.root.querySelector<HTMLInputElement>('#menu-rb-toggle')!;
    rb.addEventListener('change', () => this.cb.onRubberBand(rb.checked));

    window.addEventListener('keydown', (e) => {
      const visible = this.screenName;
      if (visible === 'home' || visible === 'goodbye') {
        const buttons = Array.from(this.screens[visible].querySelectorAll<HTMLElement>('button'));
        if (!buttons.length) return;
        let idx = buttons.findIndex((b) => b.classList.contains('kbd-focus'));
        if (e.code === 'ArrowDown') {
          e.preventDefault();
          idx = (idx + 1 + buttons.length) % buttons.length;
          buttons.forEach((b, i) => b.classList.toggle('kbd-focus', i === idx));
        } else if (e.code === 'ArrowUp') {
          e.preventDefault();
          idx = (idx - 1 + buttons.length) % buttons.length;
          buttons.forEach((b, i) => b.classList.toggle('kbd-focus', i === idx));
        } else if (e.code === 'Enter') {
          e.preventDefault();
          (buttons[Math.max(0, idx)] as HTMLElement).click();
        }
      } else if (e.code === 'Escape') {
        e.preventDefault();
        this.cb.onUiClick();
        this.show('home');
      } else if (visible === 'cars') {
        if (e.code === 'ArrowRight') {
          e.preventDefault();
          this.focusCar((this.carFocus + 1) % CAR_CONFIGS.length, true);
        } else if (e.code === 'ArrowLeft') {
          e.preventDefault();
          this.focusCar((this.carFocus - 1 + CAR_CONFIGS.length) % CAR_CONFIGS.length, true);
        } else if (e.code === 'Enter') {
          e.preventDefault();
          this.cb.onUiClick();
          this.show('setup');
        } else if (/^Digit[1-8]$/.test(e.code)) {
          const idx = Number(e.code.slice(5)) - 1;
          if (idx < CAR_CONFIGS.length) this.focusCar(idx, true);
        }
      } else if (visible === 'tracks') {
        const idx = MAP_ORDER.indexOf(this.state.trackId as (typeof MAP_ORDER)[number]);
        if (e.code === 'ArrowRight' || e.code === 'ArrowLeft') {
          e.preventDefault();
          const dir = e.code === 'ArrowRight' ? 1 : -1;
          const next = MAP_ORDER[(idx + dir + MAP_ORDER.length) % MAP_ORDER.length];
          this.cb.onTrack(next);
        } else if (e.code === 'Enter') {
          e.preventDefault();
          this.cb.onUiClick();
          this.show('setup');
        }
      } else if (visible === 'setup') {
        const buttons = Array.from(this.screens[visible].querySelectorAll<HTMLElement>('.seg'));
        let idx = buttons.findIndex((b) => b.classList.contains('kbd-focus'));
        if (e.code === 'ArrowRight' || e.code === 'ArrowDown') {
          e.preventDefault();
          idx = idx < 0 ? 0 : (idx + 1) % buttons.length;
          buttons.forEach((b, i) => b.classList.toggle('kbd-focus', i === idx));
        } else if (e.code === 'ArrowLeft' || e.code === 'ArrowUp') {
          e.preventDefault();
          idx = idx < 0 ? buttons.length - 1 : (idx - 1 + buttons.length) % buttons.length;
          buttons.forEach((b, i) => b.classList.toggle('kbd-focus', i === idx));
        } else if (e.code === 'Enter' && idx >= 0) {
          e.preventDefault();
          buttons[idx].click();
        }
      }
    });
  }

  private focusCar(index: number, apply: boolean) {
    this.carFocus = index;
    const car = CAR_CONFIGS[index];
    this.renderCarStats();
    this.renderCarStrip();
    if (apply) this.cb.onCar(car.id);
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
    if (this.previewStatus === 'loading') return '◌ Memuat model 3D…';
    if (this.previewStatus === 'failed') return '⚠ Model 3D gagal dimuat — pratinjau cadangan';
    const car = CAR_CONFIGS.find((c) => c.id === this.state.carId);
    return car && car.id === this.state.carId ? '● Mobil terpasang' : 'Klik / Enter untuk memakai mobil ini';
  }

  private refreshStatus() {
    const el = this.root.querySelector('#car-preview-status');
    if (el) el.textContent = this.statusText();
  }

  setCarLoading(loading: boolean) {
    if (loading) this.previewStatus = 'loading';
    else if (this.previewStatus === 'loading') this.previewStatus = 'ready';
    this.refreshStatus();
  }

  setCarFailed(failed: boolean) {
    this.previewStatus = failed ? 'failed' : 'ready';
    this.refreshStatus();
  }

  private renderCarStrip() {
    const strip = this.root.querySelector('#car-strip');
    if (!strip) return;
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

  private renderTracks() {
    const grid = this.root.querySelector('#track-grid');
    if (!grid) return;
    const best = readBestLaps();
    grid.innerHTML = MAP_ORDER.map((id) => {
      const info = TRACK_INFO[id] ?? { name: mapTheme(id).label, subtitle: '', difficulty: 'Sedang', laps: 3, accent: '#3df2ff', accent2: '#ff3bd4' };
      const theme = mapTheme(id);
      const bg = theme.sky[0];
      const fg = theme.sky[2];
      return `
      <button type="button" class="track-card ${id === this.state.trackId ? 'selected' : ''}" data-track="${id}" style="--ta:${info.accent};--tb:${info.accent2}">
        <div class="tc-thumb" style="--bg:${bg};--fg:${fg}">
          <span class="tc-thumb-road"></span>
          <span class="tc-best">BEST ${formatLap(best[id] ?? null)}</span>
        </div>
        <div class="tc-body">
          <div class="tc-name">${info.name}</div>
          <div class="tc-sub">${info.subtitle}</div>
          <div class="tc-meta">
            <span><b>${info.laps}</b> lap</span>
            <span><b>${info.difficulty}</b></span>
            <span class="tc-theme">Tema ${theme.label}</span>
          </div>
        </div>
      </button>`;
    }).join('');
  }

  setState(state: Partial<LobbyState>) {
    this.state = { ...this.state, ...state };
    const idx = CAR_CONFIGS.findIndex((c) => c.id === this.state.carId);
    if (idx >= 0) this.carFocus = idx;
    this.renderCarStats();
    this.renderCarStrip();
    this.renderTracks();
    this.sync();
  }

  private sync() {
    const car = CAR_CONFIGS.find((c) => c.id === this.state.carId) ?? CAR_CONFIGS[0];
    const info = TRACK_INFO[this.state.trackId] ?? { name: mapTheme(this.state.trackId).label, difficulty: 'Sedang', laps: 3 };
    const set = (sel: string, text: string) => {
      const el = this.root.querySelector(sel);
      if (el) el.textContent = text;
    };
    set('#home-car-name', car.name);
    set('#home-car-class', `${car.modelName} · Class ${car.class}`);
    set('#home-track-name', info.name);
    set('#home-track-meta', `${info.difficulty} · ${info.laps} lap · ${mapTheme(this.state.trackId).label}`);
    set('#home-mode', this.state.mode === 'race' ? 'Balapan' : 'Time Trial');
    set('#home-diff', this.state.difficulty === 'easy' ? 'Mudah' : this.state.difficulty === 'normal' ? 'Normal' : 'Sulit');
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
      const theme = mapTheme(this.state.trackId);
      const ti = TRACK_INFO[this.state.trackId] ?? { accent: '#3df2ff', accent2: '#ff3bd4' };
      thumb.style.setProperty('--ta', ti.accent);
      thumb.style.setProperty('--tb', ti.accent2);
      thumb.style.setProperty('--bg', theme.sky[0]);
      thumb.style.setProperty('--fg', theme.sky[2]);
    }
    set('#home-rb', this.state.rubberBand ? 'Aktif' : 'Nonaktif');
    set('#setup-car-name', car.name);
    set('#setup-car-class', `${car.modelName} · Class ${car.class}`);
    set('#setup-track-name', info.name);
    set('#setup-track-meta', `${info.difficulty} · ${info.laps} lap · ${mapTheme(this.state.trackId).label}`);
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
    if (screen === 'tracks') this.renderTracks();
    if (screen === 'cars') {
      this.renderCarStats();
      this.renderCarStrip();
    }
  }

  setHidden(hidden: boolean) {
    this.root.classList.toggle('hidden', hidden);
  }
}
