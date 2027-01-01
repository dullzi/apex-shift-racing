/**
 * Lightweight pre-race audio: menu ambient synth loop, garage engine idle/rev and
 * menu UI SFX. Uses the Web Audio API only (no asset downloads) and unlocks on the
 * first user gesture per browser autoplay rules.
 */
export class MenuAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private idleGain: GainNode | null = null;
  private idleOsc: OscillatorNode | null = null;
  private idleFilter: BiquadFilterNode | null = null;
  private unlocked = false;
  private inMenu = true;
  private garageActive = false;
  private musicOn = false;
  private arpTimer = 0;
  private arpStep = 0;
  muted = false;
  onMuteChange: (muted: boolean, unlocked: boolean) => void = () => {};

  constructor() {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      this.ctx = new Ctor();
    } catch {
      return;
    }
    this.build();
    const unlock = () => this.unlock();
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
  }

  private build() {
    const ctx = this.ctx;
    if (!ctx) return;
    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    this.master = master;

    // --- Menu synthwave pad + pulsing bass ---
    const music = ctx.createGain();
    music.gain.value = 0;
    music.connect(master);
    this.musicGain = music;

    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.value = 820;
    padFilter.Q.value = 1.2;
    padFilter.connect(music);
    const padLfo = ctx.createOscillator();
    padLfo.frequency.value = 0.07;
    const padLfoGain = ctx.createGain();
    padLfoGain.gain.value = 240;
    padLfo.connect(padLfoGain).connect(padFilter.frequency);
    padLfo.start();
    for (const [freq, detune] of [[55, -6], [82.41, 5], [110, 2], [164.81, -3]] as const) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = freq;
      o.detune.value = detune;
      const g = ctx.createGain();
      g.gain.value = freq < 100 ? 0.16 : 0.07;
      o.connect(g).connect(padFilter);
      o.start();
    }

    // Pulsing bass: 55 Hz triangle gated by a 0.5 Hz LFO.
    const bass = ctx.createOscillator();
    bass.type = 'triangle';
    bass.frequency.value = 55;
    const bassGain = ctx.createGain();
    bassGain.gain.value = 0.0001;
    const pulse = ctx.createOscillator();
    pulse.frequency.value = 0.5;
    const pulseDepth = ctx.createGain();
    pulseDepth.gain.value = 0.14;
    pulse.connect(pulseDepth).connect(bassGain.gain);
    pulse.start();
    bass.connect(bassGain).connect(music);
    bass.start();

    // --- Garage engine idle -------------------------------------------------
    const idle = ctx.createGain();
    idle.gain.value = 0;
    idle.connect(master);
    this.idleGain = idle;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 190;
    filter.Q.value = 2.2;
    filter.connect(idle);
    this.idleFilter = filter;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 42;
    const osc2 = ctx.createOscillator();
    osc2.type = 'square';
    osc2.frequency.value = 21;
    const oscGain = ctx.createGain();
    oscGain.gain.value = 0.11;
    const osc2Gain = ctx.createGain();
    osc2Gain.gain.value = 0.05;
    osc.connect(oscGain).connect(filter);
    osc2.connect(osc2Gain).connect(filter);
    const idleLfo = ctx.createOscillator();
    idleLfo.frequency.value = 5.4;
    const idleLfoGain = ctx.createGain();
    idleLfoGain.gain.value = 0.025;
    idleLfo.connect(idleLfoGain).connect(idle.gain);
    idleLfo.start();
    osc.start();
    osc2.start();
    this.idleOsc = osc;
  }

  private unlock() {
    if (!this.ctx || this.unlocked) return;
    this.unlocked = true;
    void this.ctx.resume().then(() => this.applyState(false));
    this.onMuteChange(this.muted, true);
  }

  /** Call when a race begins so the menu bed fades out (~0.8 s) and stays quiet. */
  enterMenu() {
    this.inMenu = true;
    this.applyState(false);
  }

  startRace() {
    this.inMenu = false;
    this.garageActive = false;
    this.musicOn = false;
    this.stopArp();
    this.fadeMusic(false, 0.8);
    this.stopIdle(0.3);
    this.swoosh();
    this.rev(0.95);
  }

  setScreen(screen: string) {
    this.garageActive = this.inMenu && screen === 'cars';
    if (!this.garageActive) this.stopIdle(0.2);
    else this.startIdle();
    this.applyState(false);
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    this.applyMaster();
    this.onMuteChange(muted, this.unlocked);
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  private applyMaster() {
    if (!this.ctx || !this.master) return;
    const target = this.unlocked && !this.muted ? 1 : 0;
    this.master.gain.setTargetAtTime(target, this.ctx.currentTime, 0.04);
  }

  private applyState(_fadeInMusic: boolean) {
    this.applyMaster();
    const wantMusic = this.unlocked && !this.muted && this.inMenu;
    if (wantMusic && !this.musicOn) {
      this.musicOn = true;
      this.fadeMusic(true, 1.2);
      this.startArp();
    } else if (!wantMusic && this.musicOn) {
      this.musicOn = false;
      this.fadeMusic(false, 0.6);
      this.stopArp();
    }
    if (this.garageActive && this.unlocked && !this.muted) this.startIdle();
  }

  private fadeMusic(on: boolean, seconds: number) {
    if (!this.ctx || !this.musicGain) return;
    const t = this.ctx.currentTime;
    const level = on ? 0.3 : 0.0001;
    this.musicGain.gain.cancelScheduledValues(t);
    this.musicGain.gain.setTargetAtTime(level, t, Math.max(0.05, seconds / 3));
  }

  private startArp() {
    this.stopArp();
    const notes = [220, 261.63, 329.63, 392, 329.63, 261.63, 196, 246.94];
    const tick = () => {
      if (!this.ctx || !this.musicGain || !this.musicOn || this.muted) return;
      const t = this.ctx.currentTime;
      const freq = notes[this.arpStep % notes.length];
      this.arpStep++;
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'triangle';
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.055, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
      o.connect(g).connect(this.musicGain);
      o.start(t);
      o.stop(t + 0.3);
    };
    this.arpTimer = window.setInterval(tick, 280);
  }

  private stopArp() {
    if (this.arpTimer) window.clearInterval(this.arpTimer);
    this.arpTimer = 0;
  }

  private startIdle() {
    if (!this.ctx || !this.idleGain) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    this.idleGain.gain.setTargetAtTime(0.55, this.ctx.currentTime, 0.25);
  }

  private stopIdle(seconds = 0.25) {
    if (!this.ctx || !this.idleGain) return;
    this.idleGain.gain.setTargetAtTime(0, this.ctx.currentTime, Math.max(0.05, seconds / 3));
  }

  /** Change the idle character per car and play a short rev when a car is chosen. */
  setCar(index: number, rev = true) {
    if (!this.ctx || !this.idleOsc) return;
    const base = 38 + (index % 8) * 2.4;
    this.idleOsc.frequency.setTargetAtTime(base, this.ctx.currentTime, 0.12);
    if (this.idleFilter) this.idleFilter.frequency.setTargetAtTime(150 + (index % 8) * 28, this.ctx.currentTime, 0.12);
    if (rev) this.rev(0.4);
  }

  /** Engine rev blip (~0.4 s default). */
  rev(duration = 0.4) {
    if (!this.ctx || !this.unlocked || this.muted || !this.idleGain || !this.idleOsc) return;
    const t = this.ctx.currentTime;
    const base = this.idleOsc.frequency.value;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.55, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    const o = this.ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(base * 1.8, t);
    o.frequency.exponentialRampToValueAtTime(base * 5.2, t + duration * 0.45);
    o.frequency.exponentialRampToValueAtTime(base * 2.2, t + duration);
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 620;
    o.connect(f).connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + duration + 0.05);
  }

  private tone(freq: number, dur: number, gain: number, type: OscillatorType, when = 0, slideTo?: number) {
    if (!this.ctx || !this.unlocked || this.muted) return;
    const t = this.ctx.currentTime + when;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private noise(dur: number, gain: number, fromFreq: number, toFreq: number) {
    if (!this.ctx || !this.unlocked || this.muted) return;
    const t = this.ctx.currentTime;
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(fromFreq, t);
    f.frequency.exponentialRampToValueAtTime(toFreq, t + dur);
    f.Q.value = 1.2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master!);
    src.start(t);
  }

  /** Sharp short menu tick (~35 ms). */
  tick() {
    this.tone(1240, 0.035, 0.06, 'square', 0, 900);
  }

  /** Confirm / Enter click with a short synthetic reverb tail. */
  confirm() {
    this.tone(520, 0.07, 0.09, 'triangle', 0, 780);
    this.tone(780, 0.16, 0.045, 'sine', 0.04);
    this.tone(1170, 0.18, 0.02, 'sine', 0.08);
  }

  /** Back / Esc soft downward whoosh. */
  back() {
    this.noise(0.2, 0.09, 320, 70);
    this.tone(340, 0.16, 0.04, 'sine', 0, 140);
  }

  swoosh() {
    this.noise(0.8, 0.14, 120, 2600);
  }
}
