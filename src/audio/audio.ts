import type { VehicleTelemetry } from '../vehicle/Vehicle';

export interface AudioFrame {
  telemetry: VehicleTelemetry;
  throttle: number;
  handbrake: boolean;
  paused: boolean;
  countdown: number;
  countdownSeconds: number;
  phase: 'countdown' | 'racing' | 'finished';
  impact: number;
}

interface CarChannel {
  panner: StereoPannerNode;
  engineGain: GainNode;
  engineOsc1: OscillatorNode;
  engineOsc2: OscillatorNode;
  engineFilter: BiquadFilterNode;
  nitroWhine: OscillatorNode;
  nitroWhineGain: GainNode;
  hissGain: GainNode;
  screechGain: GainNode;
  screechFilter: BiquadFilterNode;
  nitroWasActive: boolean;
}

/**
 * Fully synthesized Web Audio layer: engine, nitro whoosh/hiss, tyre screech,
 * collision thumps, race chimes and a quiet synth pad. No audio assets.
 *
 * Two car channels share one graph so split-screen 1 vs 1 pans P1 left and
 * P2 right while solo keeps the single centre channel.
 */
export class AudioEngine {
  readonly ctx: AudioContext | null = null;
  muted = false;
  /** One-shot trigger counters, handy for verification/debugging. */
  readonly events = { whoosh: 0, blowoff: 0, crackle: 0, thump: 0, beep: 0, checkpoint: 0, lap: 0, finish: 0, click: 0 };

  private master: GainNode | null = null;
  private padGain: GainNode | null = null;
  private car1: CarChannel | null = null;
  private car2: CarChannel | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private unlocked = false;
  private paused = false;
  private lastCount = -1;
  private lastPhase: AudioFrame['phase'] | null = null;

  constructor() {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      this.ctx = new Ctor();
    } catch {
      return;
    }
    this.buildGraph(this.ctx);
    const unlock = () => {
      this.unlocked = true;
      void this.ctx?.resume();
      this.applyMaster();
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
  }

  private buildGraph(ctx: AudioContext) {
    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    this.master = master;

    // White-noise buffer reused by hiss, screech, whoosh and impacts.
    const len = Math.floor(ctx.sampleRate * 1.5);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuffer = buf;

    this.car1 = this.createCarChannel(ctx, master, buf, 0);
    this.car2 = this.createCarChannel(ctx, master, buf, 0);

    // --- Subtle synthwave pad (very low level) ---
    const padGain = ctx.createGain();
    padGain.gain.value = 0.0001;
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.value = 520;
    padFilter.Q.value = 1.5;
    for (const [freq, detune] of [[55, -7], [82.4, 6], [110, 3]] as const) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = freq;
      o.detune.value = detune;
      o.connect(padFilter);
      o.start();
    }
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.09;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 160;
    lfo.connect(lfoGain).connect(padFilter.frequency);
    lfo.start();
    padFilter.connect(padGain).connect(master);
    this.padGain = padGain;
  }

  private createCarChannel(ctx: AudioContext, master: GainNode, buf: AudioBuffer, pan: number): CarChannel {
    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;
    panner.connect(master);

    // --- Engine: two detuned saws through a low-pass that follows load ---
    const engineGain = ctx.createGain();
    engineGain.gain.value = 0.0001;
    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 380;
    engineFilter.Q.value = 1.2;
    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.value = 52;
    const osc2 = ctx.createOscillator();
    osc2.type = 'square';
    osc2.frequency.value = 26;
    const osc2Gain = ctx.createGain();
    osc2Gain.gain.value = 0.45;
    osc1.connect(engineFilter);
    osc2.connect(osc2Gain).connect(engineFilter);
    engineFilter.connect(engineGain).connect(panner);
    osc1.start();
    osc2.start();

    // Nitro whine: bright gust above the engine tone.
    const whine = ctx.createOscillator();
    whine.type = 'sawtooth';
    whine.frequency.value = 880;
    const whineGain = ctx.createGain();
    whineGain.gain.value = 0.0001;
    const whineFilter = ctx.createBiquadFilter();
    whineFilter.type = 'bandpass';
    whineFilter.frequency.value = 1800;
    whineFilter.Q.value = 2.5;
    whine.connect(whineFilter).connect(whineGain).connect(panner);
    whine.start();

    // Nitro hiss: broadband noise through a high band-pass.
    const hiss = ctx.createBufferSource();
    hiss.buffer = buf;
    hiss.loop = true;
    const hissFilter = ctx.createBiquadFilter();
    hissFilter.type = 'bandpass';
    hissFilter.frequency.value = 3200;
    hissFilter.Q.value = 0.7;
    const hissGain = ctx.createGain();
    hissGain.gain.value = 0.0001;
    hiss.connect(hissFilter).connect(hissGain).connect(panner);
    hiss.start();

    // Tyre screech: narrow noise band that opens up while sliding.
    const screech = ctx.createBufferSource();
    screech.buffer = buf;
    screech.loop = true;
    const screechFilter = ctx.createBiquadFilter();
    screechFilter.type = 'bandpass';
    screechFilter.frequency.value = 1750;
    screechFilter.Q.value = 9;
    const screechGain = ctx.createGain();
    screechGain.gain.value = 0.0001;
    screech.connect(screechFilter).connect(screechGain).connect(panner);
    screech.start();

    return {
      panner,
      engineGain,
      engineOsc1: osc1,
      engineOsc2: osc2,
      engineFilter,
      nitroWhine: whine,
      nitroWhineGain: whineGain,
      hissGain,
      screechGain,
      screechFilter,
      nitroWasActive: false,
    };
  }

  private updateCarChannel(ch: CarChannel, frame: AudioFrame, active: boolean) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const { telemetry: tel } = frame;

    // --- Engine tone follows revs, throttle and boost ---
    const rpm01 = Math.max(0, Math.min(1, (tel.rpm - 0.14) / 0.86));
    const speed01 = Math.min(1, Math.abs(tel.signedSpeed) / 75);
    const boost = tel.nitroActive ? 1 : 0;
    const baseFreq = 46 + rpm01 * 165 + speed01 * 22 + boost * 38;
    ch.engineOsc1.frequency.setTargetAtTime(baseFreq, t, 0.035);
    ch.engineOsc2.frequency.setTargetAtTime(baseFreq * 0.5, t, 0.035);
    const cutoff = 280 + rpm01 * 1250 + frame.throttle * 620 + boost * 900;
    ch.engineFilter.frequency.setTargetAtTime(cutoff, t, 0.05);
    const engineLevel = active ? 0.035 + rpm01 * 0.045 + frame.throttle * 0.05 + boost * 0.025 : 0;
    ch.engineGain.gain.setTargetAtTime(Math.max(0.0001, engineLevel), t, 0.06);

    ch.nitroWhine.frequency.setTargetAtTime(760 + speed01 * 520 + rpm01 * 160, t, 0.08);
    ch.nitroWhineGain.gain.setTargetAtTime(active && boost ? 0.022 : 0.0001, t, 0.08);
    ch.hissGain.gain.setTargetAtTime(active && boost ? 0.075 : 0.0001, t, 0.07);

    // --- Tyre screech while sliding or handbraking at speed ---
    const sliding = tel.sliding || frame.handbrake;
    const screechLevel = active && sliding && speed01 > 0.06
      ? Math.min(0.14, 0.035 + Math.min(1, Math.abs(tel.slipAngle)) * 0.08 + (frame.handbrake ? 0.04 : 0))
      : 0;
    ch.screechGain.gain.setTargetAtTime(Math.max(0.0001, screechLevel), t, 0.07);
    ch.screechFilter.frequency.setTargetAtTime(1500 + Math.min(1, Math.abs(tel.slipAngle)) * 600 + speed01 * 400, t, 0.1);

    // --- Nitro ignition whoosh (rising edge) and blow-off/crackle (release) ---
    if (tel.nitroActive && !ch.nitroWasActive && active) {
      this.playWhoosh();
    } else if (!tel.nitroActive && ch.nitroWasActive && active) {
      this.playBlowOff();
    }
    ch.nitroWasActive = tel.nitroActive;

    // --- Collision / wall thump ---
    if (frame.impact > 0.05 && active) this.playThump(frame.impact);
  }

  private applyMaster() {
    if (!this.ctx || !this.master) return;
    const target = this.unlocked && !this.muted && !this.paused ? 0.85 : 0;
    this.master.gain.setTargetAtTime(target, this.ctx.currentTime, 0.04);
  }

  toggleMute() {
    this.muted = !this.muted;
    this.applyMaster();
    if (this.ctx) void this.ctx.resume();
    return this.muted;
  }

  setPaused(paused: boolean) {
    this.paused = paused;
    this.applyMaster();
  }

  /** Split-screen balance: P1 panned left, P2 right; off restores centre and silences P2. */
  setVersus(enabled: boolean) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.car1?.panner.pan.setTargetAtTime(enabled ? -0.45 : 0, t, 0.05);
    this.car2?.panner.pan.setTargetAtTime(enabled ? 0.45 : 0, t, 0.05);
    if (!enabled) this.silenceChannel(this.car2);
  }

  private silenceChannel(ch: CarChannel | null) {
    if (!this.ctx || !ch) return;
    const t = this.ctx.currentTime;
    ch.nitroWasActive = false;
    ch.engineGain.gain.setTargetAtTime(0.0001, t, 0.03);
    ch.nitroWhineGain.gain.setTargetAtTime(0.0001, t, 0.03);
    ch.hissGain.gain.setTargetAtTime(0.0001, t, 0.03);
    ch.screechGain.gain.setTargetAtTime(0.0001, t, 0.03);
  }

  /** Clear transient state so a restart/countdown starts silent. */
  resetEvents() {
    this.lastCount = -1;
    this.lastPhase = null;
    this.silenceChannel(this.car1);
    this.silenceChannel(this.car2);
  }

  /** One continuous update per rendered frame for the primary (P1) car, plus race chimes and pad. */
  update(frame: AudioFrame) {
    if (!this.ctx || !this.master || !this.car1) return;
    const t = this.ctx.currentTime;
    const active = !frame.paused && !this.muted;

    this.updateCarChannel(this.car1, frame, active);

    // --- Countdown beeps and GO ---
    if (frame.phase === 'countdown') {
      const n = Math.max(1, Math.ceil(frame.countdown));
      if (n !== this.lastCount) {
        this.lastCount = n;
        if (active) this.playBeep(false);
      }
    } else if (this.lastPhase === 'countdown' && frame.phase === 'racing') {
      if (active) this.playBeep(true);
    }
    this.lastPhase = frame.phase;

    // --- Pad swells gently once racing ---
    const padLevel = active ? (frame.phase === 'countdown' ? 0.018 : 0.03) : 0;
    this.padGain?.gain.setTargetAtTime(padLevel, t, 0.4);
  }

  /** Split-screen P2 car layer: engine, nitro, tyre and impact sounds only. */
  updateSecondary(frame: AudioFrame) {
    if (!this.ctx || !this.master || !this.car2) return;
    const active = !frame.paused && !this.muted;
    this.updateCarChannel(this.car2, frame, active);
  }

  // --- One-shot helpers ---------------------------------------------------

  private noiseBurst(duration: number, gainPeak: number, type: BiquadFilterType, freq: number, sweepTo?: number) {
    if (!this.ctx || !this.master || !this.noiseBuffer) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(freq, t);
    if (sweepTo !== undefined) filter.frequency.exponentialRampToValueAtTime(Math.max(40, sweepTo), t + duration);
    filter.Q.value = type === 'bandpass' ? 1.4 : 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gainPeak), t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    src.connect(filter).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + duration + 0.05);
  }

  private tone(freq: number, duration: number, gainPeak: number, type: OscillatorType = 'triangle', delay = 0, endFreq?: number) {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (endFreq !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + duration);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gainPeak), t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + duration + 0.05);
  }

  private playWhoosh() {
    this.events.whoosh++;
    this.noiseBurst(0.7, 0.34, 'bandpass', 260, 4200);
    this.noiseBurst(0.4, 0.16, 'highpass', 2200);
    this.tone(180, 0.28, 0.07, 'sawtooth', 0, 560);
  }

  private playBlowOff() {
    this.events.blowoff++;
    this.noiseBurst(0.34, 0.24, 'bandpass', 2600, 420);
    this.noiseBurst(0.16, 0.12, 'highpass', 3400);
    // A few soft exhaust crackles right after lifting off.
    for (let i = 0; i < 3; i++) {
      this.noiseBurst(0.05, 0.09 - i * 0.02, 'bandpass', 900 + Math.random() * 900);
      this.events.crackle++;
    }
  }

  private playThump(strength: number) {
    this.events.thump++;
    const s = Math.max(0.1, Math.min(1, strength));
    this.noiseBurst(0.22, 0.35 * s, 'lowpass', 320, 90);
    this.tone(74, 0.26, 0.3 * s, 'sine', 0, 34);
  }

  private playBeep(go: boolean) {
    this.events.beep++;
    if (go) {
      this.tone(880, 0.5, 0.16, 'triangle');
      this.tone(1320, 0.5, 0.09, 'sine', 0.02);
    } else {
      this.tone(520, 0.16, 0.14, 'triangle');
    }
  }

  checkpoint() {
    this.events.checkpoint++;
    this.tone(760, 0.14, 0.07, 'sine');
    this.tone(1140, 0.18, 0.06, 'sine', 0.08);
  }

  lapComplete() {
    this.events.lap++;
    [660, 880, 1320].forEach((f, i) => this.tone(f, 0.3, 0.09, 'triangle', i * 0.09));
  }

  finish() {
    this.events.finish++;
    [523, 659, 784, 1046, 1318, 1568].forEach((f, i) => {
      this.tone(f, 0.55, 0.09, 'triangle', i * 0.11);
      this.tone(f * 0.5, 0.55, 0.05, 'sine', i * 0.11);
    });
  }

  uiClick() {
    this.events.click++;
    this.tone(680, 0.055, 0.06, 'square', 0, 460);
  }
}
