import { CONTROL_ACTIONS, keyLabel, type ControlAction, type Controls, type KeyMap, type SchemeName } from '../core/controls';
import type { VehicleTelemetry } from '../vehicle/Vehicle';
import { formatRaceTime, type RaceState } from '../core/raceState';
import type { TrackData } from '../world/track';

function el(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!node) throw new Error(`HUD element #${id} not found`);
  return node;
}

export interface MinimapCar {
  x: number;
  z: number;
  color: number;
  isPlayer: boolean;
}

export interface StandingRow {
  position: number;
  name: string;
  color: number;
  isPlayer: boolean;
  finished: boolean;
  totalTime: number | null;
  bestLap: number | null;
}

export interface RaceView {
  mode: 'race' | 'timetrial';
  position: number;
  totalRacers: number;
  cars: MinimapCar[];
  standings: StandingRow[];
}

export interface RearCarInfo {
  name: string;
  color: number;
  position: number;
  gapMeters: number;
  closing: number;
}

function closingState(closing: number) {
  if (closing > 1.5) return 'close';
  if (closing < -1.5) return 'far';
  return 'steady';
}

function closingLabel(closing: number) {
  if (closing > 1.5) return `Mendekat ${closing.toFixed(0)} m/s`;
  if (closing < -1.5) return `Menjauh ${Math.abs(closing).toFixed(0)} m/s`;
  return 'Stabil';
}

export class Minimap {
  private ctx: CanvasRenderingContext2D;
  private bg: HTMLCanvasElement;
  private scale: number;
  private offX: number;
  private offY: number;
  private size: number;
  private dpr: number;

  constructor(canvas: HTMLCanvasElement, track: TrackData) {
    this.size = 360;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = this.size * this.dpr;
    canvas.height = this.size * this.dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Minimap 2D context unavailable');
    this.ctx = ctx;

    const b = track.bounds;
    const pad = 24;
    this.scale = Math.min(
      (this.size - pad * 2) / (b.maxX - b.minX),
      (this.size - pad * 2) / (b.maxZ - b.minZ),
    );
    const w = (b.maxX - b.minX) * this.scale;
    const h = (b.maxZ - b.minZ) * this.scale;
    this.offX = (this.size - w) / 2 - b.minX * this.scale;
    this.offY = (this.size - h) / 2 - b.minZ * this.scale;

    this.bg = document.createElement('canvas');
    this.bg.width = this.size;
    this.bg.height = this.size;
    const c = this.bg.getContext('2d')!;
    c.lineJoin = 'round';
    c.lineCap = 'round';
    c.beginPath();
    const step = Math.max(1, Math.floor(track.samples.length / 260));
    let first = true;
    for (let i = 0; i < track.samples.length; i += step) {
      const p = track.samples[i].pos;
      const x = this.px(p.x);
      const y = this.py(p.z);
      if (first) {
        c.moveTo(x, y);
        first = false;
      } else c.lineTo(x, y);
    }
    c.closePath();
    c.strokeStyle = 'rgba(255, 90, 31, 0.26)';
    c.lineWidth = 14;
    c.stroke();
    c.strokeStyle = 'rgba(245, 245, 245, 0.85)';
    c.lineWidth = 4.5;
    c.stroke();

    const st = track.start;
    c.strokeStyle = '#ff5a1f';
    c.lineWidth = 4;
    c.beginPath();
    c.moveTo(this.px(st.pos.x - st.right.x * 7), this.py(st.pos.z - st.right.z * 7));
    c.lineTo(this.px(st.pos.x + st.right.x * 7), this.py(st.pos.z + st.right.z * 7));
    c.stroke();
  }

  private px(wx: number) {
    return wx * this.scale + this.offX;
  }

  private py(wz: number) {
    return wz * this.scale + this.offY;
  }

  draw(carX: number, carZ: number, fx: number, fz: number, cars: MinimapCar[] = [], arrowColor = '#ff5a1f') {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.size, this.size);
    ctx.drawImage(this.bg, 0, 0);

    for (const car of cars) {
      if (car.isPlayer) continue;
      const x = this.px(car.x);
      const y = this.py(car.z);
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.fillStyle = `#${car.color.toString(16).padStart(6, '0')}`;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    const px = this.px(carX);
    const py = this.py(carZ);
    const len = 16;
    const perp = 8;
    const flen = Math.hypot(fx, fz) || 1;
    const dx = fx / flen;
    const dy = fz / flen;
    const nx = -dy;
    const ny = dx;
    ctx.beginPath();
    ctx.moveTo(px + dx * len, py + dy * len);
    ctx.lineTo(px - dx * len * 0.65 + nx * perp, py - dy * len * 0.65 + ny * perp);
    ctx.lineTo(px - dx * len * 0.65 - nx * perp, py - dy * len * 0.65 - ny * perp);
    ctx.closePath();
    ctx.fillStyle = arrowColor;
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

export class Hud {
  private speed = el('hud-speed');
  private rpm = el('hud-rpm');
  private gear = el('hud-gear');
  private nitro = el('hud-nitro');
  private nitroTag = el('hud-nitro-tag');
  private nitroKeyLabel = 'SHIFT';
  private pauseGrid = el('pause-controls-grid');
  private hudRoot = el('hud');
  private soundChip = el('hud-sound');
  private camera = el('hud-camera');
  private carName = el('hud-car');
  private fps = el('hud-fps');
  private drift = el('drift-badge');
  private pause = el('pause');
  private diag = el('hud-diag');
  private diagGpu = el('diag-gpu');
  private diagCalls = el('diag-calls');
  private diagTris = el('diag-tris');
  private diagBuf = el('diag-buf');
  private diagScale = el('diag-scale');
  private diagSurface = el('diag-surface');

  private lap = el('hud-lap');
  private total = el('hud-total');
  private lapTime = el('hud-laptime');
  private best = el('hud-best');
  private posCell = el('pos-cell');
  private posText = el('hud-pos');
  private centerMsg = el('center-msg');
  private wrongWay = el('wrong-way');
  private notice = el('notice');
  private results = el('results');
  private resTotal = el('res-total');
  private resBest = el('res-best');
  private resLaps = el('res-laps');
  private resTable = el('res-table');
  private resBody = el('res-body');
  private resSolo = el('res-solo');
  private resNote = el('res-note');
  private retryBtn = el('res-retry');
  private pauseMeta = el('pause-meta');
  private pauseHelp = el('pause-help');
  private pauseControls = el('pause-controls');
  private pauseRebind = el('pause-rebind');
  private pauseRebindBody = el('pause-rebind-body');
  private pauseCustomize = el('pause-customize');
  private controlsRef: Controls | null = null;
  private pauseCapture: { scheme: SchemeName; action: ControlAction } | null = null;
  private pauseCaptureClear: (() => void) | null = null;
  private pauseSchemes: SchemeName[] = ['solo'];
  private minimap: Minimap;
  private mapP1: Minimap | null = null;
  private mapP2: Minimap | null = null;
  private lookBackChip = el('hud-lookback');
  private rearRoot = el('rear-info');
  private rearKicker = el('rear-kicker');
  private rearPos = el('rear-pos');
  private rearDot = el('rear-dot');
  private rearName = el('rear-name');
  private rearGap = el('rear-gap');
  private rearTrend = el('rear-trend');
  private lastRearKey = '';
  private lastLookingBack = false;

  private lastSpeed = -1;
  private lastGear = '';
  private lastDrift = false;
  private lastNitroActive = false;
  private speedFxOn = false;
  private lastCenter = '';
  private lastPos = '';
  private lastResKey = '';
  private resultsShown = false;
  private resultsSuppressed = false;
  private noticeTimer = 0;

  constructor(track: TrackData) {
    const canvas = el('minimap') as HTMLCanvasElement;
    this.minimap = new Minimap(canvas, track);
    this.setupVersusMaps(track);
  }

  setTrack(track: TrackData) {
    const canvas = el('minimap') as HTMLCanvasElement;
    this.minimap = new Minimap(canvas, track);
    this.setupVersusMaps(track);
  }

  private setupVersusMaps(track: TrackData) {
    const c1 = document.getElementById('vs-map-p1') as HTMLCanvasElement | null;
    const c2 = document.getElementById('vs-map-p2') as HTMLCanvasElement | null;
    if (c1) this.mapP1 = new Minimap(c1, track);
    if (c2) this.mapP2 = new Minimap(c2, track);
  }

  drawVersusMinimaps(
    p1: { x: number; z: number; fx: number; fz: number },
    p2: { x: number; z: number; fx: number; fz: number },
  ) {
    if (!this.mapP1 || !this.mapP2) return;
    this.mapP1.draw(
      p1.x, p1.z, p1.fx, p1.fz,
      [{ x: p2.x, z: p2.z, color: 0xf5f5f5, isPlayer: false }],
      '#ff5a1f',
    );
    this.mapP2.draw(
      p2.x, p2.z, p2.fx, p2.fz,
      [{ x: p1.x, z: p1.z, color: 0xff5a1f, isPlayer: false }],
      '#f5f5f5',
    );
  }

  setPauseMeta(text: string) {
    this.pauseMeta.textContent = text;
  }

  /** In-race pause panel rebind UI, sharing the same Controls store as the menu. */
  initPauseRebind(controls: Controls, onCaptureKey: () => void) {
    this.controlsRef = controls;
    this.pauseCaptureClear = onCaptureKey;
    this.pauseCustomize.addEventListener('click', () => {
      const open = this.pauseRebind.classList.toggle('hidden') === false;
      this.pauseCustomize.classList.toggle('active', open);
      if (open) {
        this.pauseControls.classList.add('hidden');
        this.pauseHelp.classList.remove('active');
        this.pauseHelp.textContent = 'Kontrol';
      }
      this.pauseCapture = null;
      this.renderPauseRebind();
    });
    this.pauseRebindBody.addEventListener('click', (e) => {
      const target = (e.target as HTMLElement).closest<HTMLElement>('[data-pbind], [data-preset]');
      if (!target || !this.controlsRef) return;
      if (target.dataset.preset) {
        this.controlsRef.reset(target.dataset.preset as SchemeName);
        this.pauseCapture = null;
      } else {
        const [scheme, action] = target.dataset.pbind!.split(':') as [SchemeName, ControlAction];
        this.pauseCapture = { scheme, action };
        (document.activeElement as HTMLElement | null)?.blur();
      }
      this.renderPauseRebind();
    });
    window.addEventListener(
      'keydown',
      (e) => {
        if (!this.pauseCapture || this.pause.classList.contains('hidden')) return;
        e.preventDefault();
        e.stopPropagation();
        this.pauseCaptureClear?.();
        const { scheme, action } = this.pauseCapture;
        this.pauseCapture = null;
        if (e.code !== 'Escape' && this.controlsRef) this.controlsRef.bind(scheme, action, e.code);
        this.renderPauseRebind();
      },
      true,
    );
  }

  setPauseRebindSchemes(schemes: SchemeName[]) {
    this.pauseSchemes = schemes;
    this.pauseCapture = null;
    this.renderPauseRebind();
  }

  private renderPauseRebind() {
    const controls = this.controlsRef;
    if (!controls) return;
    const labelFor = (scheme: SchemeName) => (scheme === 'solo' ? 'VS AI' : scheme === 'p1' ? '1 VS 1 · P1' : '1 VS 1 · P2');
    this.pauseRebindBody.innerHTML = this.pauseSchemes
      .map((scheme) => {
        const map = controls.get(scheme);
        const rows = CONTROL_ACTIONS.map(({ action, label }) => {
          const capturing = this.pauseCapture?.scheme === scheme && this.pauseCapture?.action === action;
          return `<button type="button" class="rebind-row${capturing ? ' capturing' : ''}" data-pbind="${scheme}:${action}">
            <span class="rb-action">${label}</span>
            <kbd class="rb-key">${capturing ? 'Tekan tombol…' : keyLabel(map[action])}</kbd>
          </button>`;
        }).join('');
        return `<div class="pause-rebind-scheme"><span>${labelFor(scheme)}</span><button type="button" class="btn ghost pause-rebind-reset" data-preset="${scheme}">↺ Reset Default</button></div>
          <div class="pause-rebind-grid">${rows}</div>`;
      })
      .join('');
  }

  setPositionVisible(visible: boolean) {
    this.posCell.classList.toggle('hidden', !visible);
  }

  setPauseHandlers(handlers: {
    onResume: () => void;
    onRestart: () => void;
    onHome: () => void;
  }) {
    el('pause-resume').addEventListener('click', handlers.onResume);
    el('pause-restart').addEventListener('click', handlers.onRestart);
    el('pause-home').addEventListener('click', handlers.onHome);
    this.pauseHelp.addEventListener('click', () => {
      const open = this.pauseControls.classList.toggle('hidden') === false;
      this.pauseHelp.classList.toggle('active', open);
      this.pauseHelp.textContent = open ? 'Tutup Kontrol' : 'Kontrol';
    });
  }

  setResultsNote(text: string) {
    this.resNote.textContent = text;
    this.resNote.classList.toggle('hidden', !text);
  }

  setResultsSuppressed(suppressed: boolean) {
    this.resultsSuppressed = suppressed;
    if (suppressed) {
      this.resultsShown = false;
      this.results.classList.add('hidden');
    }
  }

  hideResults() {
    this.resultsSuppressed = false;
    this.resultsShown = false;
    this.lastResKey = '';
    this.results.classList.add('hidden');
  }

  update(t: VehicleTelemetry) {
    const kmh = Math.round(t.speedKmh);
    if (kmh !== this.lastSpeed) {
      this.speed.textContent = String(kmh);
      this.lastSpeed = kmh;
    }

    const gear = t.gear === 0 ? 'R' : String(t.gear);
    if (gear !== this.lastGear) {
      this.gear.textContent = gear;
      this.lastGear = gear;
    }

    this.rpm.style.width = `${Math.round(Math.max(0.08, Math.min(1, t.rpm)) * 100)}%`;
    this.nitro.style.width = `${Math.round(Math.max(0, Math.min(1, t.nitro)) * 100)}%`;

    if (t.nitroActive !== this.lastNitroActive) {
      this.nitro.classList.toggle('active', t.nitroActive);
      this.hudRoot.classList.toggle('nitro-on', t.nitroActive);
      this.nitroTag.textContent = t.nitroActive ? 'NOS' : this.nitroKeyLabel;
      this.lastNitroActive = t.nitroActive;
    }

    if (t.sliding !== this.lastDrift) {
      this.drift.classList.toggle('on', t.sliding);
      this.lastDrift = t.sliding;
    }
  }

  /** Radial speed lines + chromatic vignette above 85% top speed on NOS. */
  setSpeedFx(on: boolean) {
    if (on === this.speedFxOn) return;
    this.speedFxOn = on;
    this.hudRoot.classList.toggle('speed-fx-on', on);
  }

  updateRace(race: RaceState, carX: number, carZ: number, fx: number, fz: number, view?: RaceView) {
    this.lap.textContent = `${race.lap}/${race.totalLaps}`;
    this.total.textContent = formatRaceTime(race.totalTime);
    this.lapTime.textContent = formatRaceTime(race.lapTime);
    this.best.textContent = race.bestLap === null ? '--:--.---' : formatRaceTime(race.bestLap);

    if (view && view.mode === 'race') {
      const posKey = `${view.position}/${view.totalRacers}`;
      if (posKey !== this.lastPos) {
        this.lastPos = posKey;
        this.posText.textContent = posKey;
      }
    }

    const msg = race.centerMessage;
    const centerKey = msg ? `${msg.kind}:${msg.text}` : '';
    if (centerKey !== this.lastCenter) {
      this.lastCenter = centerKey;
      if (msg) {
        this.centerMsg.textContent = msg.text;
        this.centerMsg.classList.add('on');
        this.centerMsg.classList.toggle('go', msg.kind === 'go');
      } else {
        this.centerMsg.classList.remove('on');
      }
    }

    this.wrongWay.classList.toggle('hidden', !race.wrongWay);

    if (view) this.renderResults(race, view);

    this.minimap.draw(carX, carZ, fx, fz, view?.cars ?? []);
  }

  private renderResults(race: RaceState, view: RaceView) {
    const isRace = view.mode === 'race';
    if (race.finished && !this.resultsShown && !this.resultsSuppressed) {
      this.resultsShown = true;
      this.results.classList.remove('hidden');
    } else if ((!race.finished || this.resultsSuppressed) && this.resultsShown) {
      this.resultsShown = false;
      this.results.classList.add('hidden');
    }
    if (!this.resultsShown) return;

    this.resTotal.textContent = formatRaceTime(race.totalTime);
    this.resBest.textContent = race.bestLap === null ? '--:--.---' : formatRaceTime(race.bestLap);
    this.resLaps.textContent = race.lapTimes.map((t) => formatRaceTime(t)).join(' · ');
    this.resTable.classList.toggle('hidden', !isRace);
    this.resSolo.classList.toggle('hidden', isRace);
    if (!isRace) return;

    const key = view.standings
      .map((s) => `${s.position}:${s.name}:${s.finished ? s.totalTime?.toFixed(3) : '-'}:${s.bestLap?.toFixed(3) ?? '-'}`)
      .join('|');
    if (key === this.lastResKey) return;
    this.lastResKey = key;

    const rows = view.standings.map((s) => {
      const tr = document.createElement('tr');
      if (s.isPlayer) tr.className = 'me';
      const pos = document.createElement('td');
      pos.textContent = String(s.position);
      const name = document.createElement('td');
      const dot = document.createElement('span');
      dot.className = 'res-dot';
      dot.style.background = s.isPlayer ? '#ffd54a' : `#${s.color.toString(16).padStart(6, '0')}`;
      name.appendChild(dot);
      name.appendChild(document.createTextNode(s.isPlayer ? `${s.name} (kamu)` : s.name));
      const total = document.createElement('td');
      total.textContent = s.finished && s.totalTime !== null ? formatRaceTime(s.totalTime) : 'berjalan…';
      const best = document.createElement('td');
      best.textContent = s.bestLap === null ? '--:--.---' : formatRaceTime(s.bestLap);
      tr.append(pos, name, total, best);
      return tr;
    });
    this.resBody.replaceChildren(...rows);
  }

  setRetryHandler(fn: () => void) {
    this.retryBtn.addEventListener('click', fn);
  }

  flashNotice(text: string, ms = 1800) {
    this.notice.textContent = text;
    this.notice.classList.remove('hidden');
    window.clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => this.notice.classList.add('hidden'), ms);
  }

  setCamera(label: string, mode: string) {
    this.camera.textContent = label;
    el('hud').classList.toggle('mode-cockpit', mode === 'cockpit');
  }

  setLookingBack(active: boolean) {
    if (active === this.lastLookingBack) return;
    this.lastLookingBack = active;
    this.lookBackChip.classList.toggle('active', active);
    this.rearRoot.classList.toggle('looking', active);
    this.rearKicker.textContent = active ? 'Lihat Belakang' : 'Mobil Belakang';
  }

  /** Panel under the race bar: nearest rival chasing the player from behind. */
  updateRear(rear: RearCarInfo | null, visible: boolean) {
    this.rearRoot.classList.toggle('hidden', !visible);
    if (!visible) return;
    const key = rear
      ? `${rear.name}:${rear.position}:${Math.round(rear.gapMeters)}:${closingLabel(rear.closing)}:${rear.color}`
      : 'empty';
    if (key === this.lastRearKey) return;
    this.lastRearKey = key;
    if (!rear) {
      this.rearPos.textContent = '—';
      this.rearDot.style.background = 'transparent';
      this.rearName.textContent = 'Belakang kosong';
      this.rearGap.textContent = '—';
      this.rearTrend.textContent = 'Belum ada mobil di belakang';
      this.rearTrend.className = 'rear-trend';
      this.rearRoot.classList.remove('danger');
      return;
    }
    this.rearPos.textContent = `P${rear.position}`;
    this.rearDot.style.background = `#${rear.color.toString(16).padStart(6, '0')}`;
    this.rearName.textContent = rear.name;
    this.rearGap.textContent = `${Math.max(0, Math.round(rear.gapMeters))} m`;
    this.rearTrend.textContent = closingLabel(rear.closing);
    this.rearTrend.className = `rear-trend ${closingState(rear.closing)}`;
    this.rearRoot.classList.toggle('danger', closingState(rear.closing) === 'close');
  }

  setCarName(label: string) {
    this.carName.textContent = label;
  }

  /** Keeps the nitro tag and pause-panel key hints in sync with the solo/vs-AI mapping. */
  setControlHints(map: KeyMap) {
    this.nitroKeyLabel = keyLabel(map.nitro).toUpperCase();
    if (!this.lastNitroActive) this.nitroTag.textContent = this.nitroKeyLabel;
    const rows: Array<[string, string[]]> = CONTROL_ACTIONS.map(({ action, label }) => [label, [map[action]]]);
    rows.push(
      ['Ganti kamera', ['KeyC']],
      ['Tahan lihat belakang', ['KeyB']],
      ['Suara on / off', ['KeyM']],
      ['Mode Promo', ['KeyP']],
      ['Ganti peta', ['KeyN']],
      ['Reset checkpoint', ['KeyR']],
      ['Jeda / lanjut', ['Escape']],
    );
    this.pauseGrid.replaceChildren(
      ...rows.map(([label, codes]) => {
        const row = document.createElement('div');
        row.className = 'pc-row';
        const keys = document.createElement('span');
        keys.className = 'keys';
        for (const code of codes) {
          const kbd = document.createElement('kbd');
          kbd.textContent = keyLabel(code);
          keys.appendChild(kbd);
        }
        const text = document.createElement('span');
        text.textContent = label;
        row.append(keys, text);
        return row;
      }),
    );
  }

  /** Split-screen hint lines under each P1/P2 panel. */
  setVersusKeys(p1: KeyMap, p2: KeyMap) {
    const line = (map: KeyMap) =>
      `Gas ${keyLabel(map.throttle)} · Rem ${keyLabel(map.brake)} · Kiri ${keyLabel(map.left)} · Kanan ${keyLabel(map.right)} · Nitro ${keyLabel(map.nitro)} · Drift ${keyLabel(map.drift)}`;
    const a = document.getElementById('vs-p1-keys');
    const b = document.getElementById('vs-p2-keys');
    if (a) a.textContent = line(p1);
    if (b) b.textContent = line(p2);
  }

  setCarLoading(loading: boolean) {
    const node = el('hud-car-loading');
    node.classList.toggle('hidden', !loading);
    if (loading) node.textContent = 'Memuat model…';
  }

  setMapLoading(loading: boolean) {
    const node = el('hud-map-loading');
    node.classList.toggle('hidden', !loading);
    if (loading) node.textContent = 'Memuat lintasan…';
  }


  setFps(fps: number) {
    this.fps.textContent = `${Math.round(fps)} FPS`;
  }

  setPaused(paused: boolean) {
    this.pause.classList.toggle('hidden', !paused);
    if (!paused) {
      this.pauseControls.classList.add('hidden');
      this.pauseHelp.classList.remove('active');
      this.pauseHelp.textContent = 'Kontrol';
      this.pauseRebind.classList.add('hidden');
      this.pauseCustomize.classList.remove('active');
      this.pauseCapture = null;
    }
  }

  setMuted(muted: boolean) {
    const label = muted ? 'Suara · Bisu' : 'Suara · On';
    this.soundChip.textContent = label;
    this.soundChip.classList.toggle('muted', muted);
    const versusChip = document.getElementById('vs-sound');
    if (versusChip) {
      versusChip.textContent = label;
      versusChip.classList.toggle('muted', muted);
    }
  }

  setGpu(name: string) {
    this.diagGpu.textContent = name;
  }

  updateDiagnostics(d: {
    calls: number;
    triangles: number;
    bufferWidth: number;
    bufferHeight: number;
    scale: number;
    surface: string;
  }) {
    this.diagSurface.textContent = d.surface;
    this.diagCalls.textContent = String(d.calls);
    this.diagTris.textContent = d.triangles >= 1000 ? `${(d.triangles / 1000).toFixed(1)}k` : String(d.triangles);
    this.diagBuf.textContent = `${d.bufferWidth}×${d.bufferHeight}`;
    this.diagScale.textContent = d.scale.toFixed(2);
  }

  toggleDiagnostics() {
    this.diag.classList.toggle('hidden');
  }
}
