import type { VehicleTelemetry } from '../vehicle/Vehicle';
import { formatRaceTime, type RaceState } from '../core/raceState';
import type { TrackData } from '../world/track';

function el(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!node) throw new Error(`HUD element #${id} not found`);
  return node;
}

class Minimap {
  private ctx: CanvasRenderingContext2D;
  private bg: HTMLCanvasElement;
  private scale: number;
  private offX: number;
  private offY: number;
  private size: number;

  constructor(canvas: HTMLCanvasElement, track: TrackData) {
    this.size = canvas.width;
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
    c.strokeStyle = 'rgba(61, 242, 255, 0.24)';
    c.lineWidth = 14;
    c.stroke();
    c.strokeStyle = 'rgba(214, 234, 255, 0.82)';
    c.lineWidth = 4.5;
    c.stroke();

    const st = track.start;
    c.strokeStyle = '#ff3bd4';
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

  draw(carX: number, carZ: number, fx: number, fz: number) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.size, this.size);
    ctx.drawImage(this.bg, 0, 0);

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
    ctx.fillStyle = '#ffd54a';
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
  private nitroTag = document.querySelector('.nitro-tag') as HTMLElement;
  private hudRoot = el('hud');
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
  private centerMsg = el('center-msg');
  private wrongWay = el('wrong-way');
  private notice = el('notice');
  private results = el('results');
  private resTotal = el('res-total');
  private resBest = el('res-best');
  private resLaps = el('res-laps');
  private retryBtn = el('res-retry');
  private minimap: Minimap;

  private lastSpeed = -1;
  private lastGear = '';
  private lastDrift = false;
  private lastNitroActive = false;
  private lastCenter = '';
  private resultsShown = false;
  private noticeTimer = 0;

  constructor(track: TrackData) {
    const canvas = el('minimap') as HTMLCanvasElement;
    this.minimap = new Minimap(canvas, track);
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
      this.nitroTag.textContent = t.nitroActive ? 'NOS' : 'SHIFT';
      this.lastNitroActive = t.nitroActive;
    }

    if (t.sliding !== this.lastDrift) {
      this.drift.classList.toggle('on', t.sliding);
      this.lastDrift = t.sliding;
    }
  }

  updateRace(race: RaceState, carX: number, carZ: number, fx: number, fz: number) {
    this.lap.textContent = `${race.lap}/${race.totalLaps}`;
    this.total.textContent = formatRaceTime(race.totalTime);
    this.lapTime.textContent = formatRaceTime(race.lapTime);
    this.best.textContent = race.bestLap === null ? '--:--.---' : formatRaceTime(race.bestLap);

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

    if (race.finished && !this.resultsShown) {
      this.resultsShown = true;
      this.resTotal.textContent = formatRaceTime(race.totalTime);
      this.resBest.textContent = race.bestLap === null ? '--:--.---' : formatRaceTime(race.bestLap);
      this.resLaps.textContent = race.lapTimes.map((t) => formatRaceTime(t)).join(' · ');
      this.results.classList.remove('hidden');
    } else if (!race.finished && this.resultsShown) {
      this.resultsShown = false;
      this.results.classList.add('hidden');
    }

    this.minimap.draw(carX, carZ, fx, fz);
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

  setCarName(label: string) {
    this.carName.textContent = label;
  }

  setFps(fps: number) {
    this.fps.textContent = `${Math.round(fps)} FPS`;
  }

  setPaused(paused: boolean) {
    this.pause.classList.toggle('hidden', !paused);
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
