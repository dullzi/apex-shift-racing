import * as THREE from 'three';

/**
 * Eye-adaptation style auto exposure: samples the rendered canvas at a tiny
 * resolution a few times per second and nudges renderer.toneMappingExposure
 * around the map preset so bright/dark stretches stay readable.
 */
export class AutoExposure {
  private readonly sample = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D;
  private accum = 0;
  private current = 1;
  private base = 1;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly options = { midGray: 0.32, minScale: 0.75, maxScale: 1.3, speed: 1.6 },
  ) {
    this.sample.width = 32;
    this.sample.height = 18;
    this.ctx = this.sample.getContext('2d', { willReadFrequently: true })!;
  }

  /** Reset smoothing to a map's base exposure (when the theme changes). */
  setBase(exposure: number) {
    this.base = exposure;
    this.current = exposure;
    this.accum = 0;
    this.renderer.toneMappingExposure = exposure;
  }

  /** Feed the live WebGL canvas; call right after the frame is composited. */
  sampleFrame(source: HTMLCanvasElement) {
    const w = this.sample.width;
    const h = this.sample.height;
    this.ctx.drawImage(source, 0, 0, w, h);
    const data = this.ctx.getImageData(0, 0, w, h).data;
    let logSum = 0;
    let n = 0;
    for (let i = 0; i < data.length; i += 4) {
      const lum = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
      logSum += Math.log(Math.max(lum, 0.002));
      n++;
    }
    return Math.exp(logSum / Math.max(1, n));
  }

  update(dt: number, source: HTMLCanvasElement) {
    if (dt <= 0) return;
    this.accum += dt;
    // Reading the WebGL canvas back stalls the GPU; about once a second is plenty.
    if (this.accum < 1.2) return;
    const elapsed = this.accum;
    const avg = Math.min(0.95, Math.max(0.03, this.sampleFrame(source)));
    this.accum = 0;
    const scale = Math.min(this.options.maxScale, Math.max(this.options.minScale, this.options.midGray / avg));
    const target = this.base * scale;
    const k = 1 - Math.exp(-this.options.speed * elapsed);
    this.current += (target - this.current) * k;
    this.renderer.toneMappingExposure = this.current;
  }
}
