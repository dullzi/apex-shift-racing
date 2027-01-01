import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

export const SPEED_FEEL_START_KMH = 120;
export const SPEED_FEEL_FULL_KMH = 275;

/** 0 below 120 km/h, easing to 1 near 275 km/h; nitro pushes it a little past full. */
export function speedFeelTarget(speedKmh: number, nitro: boolean): number {
  const t = THREE.MathUtils.clamp((speedKmh - SPEED_FEEL_START_KMH) / (SPEED_FEEL_FULL_KMH - SPEED_FEEL_START_KMH), 0, 1);
  const eased = t * t * (3 - 2 * t);
  return Math.min(1, eased * (nitro ? 1.15 : 1));
}

const SpeedFeelShader = {
  name: 'SpeedFeelShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uIntensity: { value: 0 },
    uTime: { value: 0 },
    uAspect: { value: 1 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uIntensity;
    uniform float uTime;
    uniform float uAspect;
    varying vec2 vUv;

    float hash11(float p) {
      p = fract(p * 0.1031);
      p *= p + 33.33;
      p *= p + p;
      return fract(p);
    }

    void main() {
      vec2 dir = vUv - 0.5;
      vec2 c = dir * vec2(uAspect, 1.0);
      float r = length(c);
      float edge = smoothstep(0.30, 0.92, r);

      // Radial blur: samples slide toward the centre, so the middle stays sharp.
      float amt = uIntensity * edge * 0.085;
      vec3 col = vec3(0.0);
      const int SAMPLES = 9;
      for (int i = 0; i < SAMPLES; i++) {
        float s = 1.0 - amt * float(i) / float(SAMPLES - 1);
        col += texture2D(tDiffuse, 0.5 + dir * s).rgb;
      }
      col /= float(SAMPLES);

      // Subtle chromatic fringe at the edges.
      float fringe = uIntensity * edge * 0.012;
      col.r = mix(col.r, texture2D(tDiffuse, 0.5 + dir * (1.0 + fringe)).r, edge * uIntensity);
      col.b = mix(col.b, texture2D(tDiffuse, 0.5 + dir * (1.0 - fringe)).b, edge * uIntensity);

      // Tunnel vignette.
      col *= 1.0 - uIntensity * smoothstep(0.45, 1.05, r) * 0.5;

      // Animated radial speed streaks near the rim.
      float ang = atan(c.y, c.x) / 6.2831853 + 0.5;
      float cells = 36.0;
      float cell = floor(ang * cells);
      float h = hash11(cell + 1.7);
      float sub = fract(ang * cells) - 0.5;
      float line = smoothstep(0.16, 0.0, abs(sub)) * step(0.58, h);
      float along = fract(h * 5.0 - uTime * (0.9 + h * 1.3) + r * 0.8);
      float streak = line * smoothstep(0.55, 0.98, along) * smoothstep(0.42, 0.9, r);
      col += vec3(0.62, 0.82, 1.0) * streak * edge * uIntensity * 0.22;

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

/**
 * High-speed "feel": radial blur + edge tunnel + streaks for the composer path,
 * and a cheap CSS overlay (vignette + speed lines) for medium/low direct render.
 */
export class SpeedFeel {
  readonly pass: ShaderPass;
  private intensity = 0;
  private time = 0;
  private readonly overlay: HTMLElement | null;

  constructor() {
    this.pass = new ShaderPass(SpeedFeelShader);
    this.pass.enabled = false;
    this.overlay = document.getElementById('speed-fx');
  }

  get value() {
    return this.intensity;
  }

  update(dt: number, target: number, useShader: boolean) {
    const rate = target > this.intensity ? 3.0 : 4.5;
    this.intensity += (target - this.intensity) * (1 - Math.exp(-rate * dt));
    if (this.intensity < 0.001) this.intensity = 0;
    this.time += dt;

    const u = this.pass.uniforms;
    u.uIntensity.value = this.intensity;
    u.uTime.value = this.time;
    u.uAspect.value = window.innerWidth / Math.max(1, window.innerHeight);
    this.pass.enabled = this.intensity > 0.001;

    const css = useShader ? 0 : this.intensity;
    if (this.overlay) {
      if (css > 0.001) {
        this.overlay.style.display = '';
        this.overlay.style.opacity = css.toFixed(3);
        this.overlay.style.setProperty('--speed', css.toFixed(3));
      } else {
        this.overlay.style.display = 'none';
      }
    }
  }

  reset() {
    this.intensity = 0;
    this.pass.enabled = false;
    this.pass.uniforms.uIntensity.value = 0;
    if (this.overlay) this.overlay.style.display = 'none';
  }
}
