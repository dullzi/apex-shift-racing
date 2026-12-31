import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type Rng = () => number;

export function createSeededRng(seed: number): Rng {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function makeCanvasTexture(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  opts: { srgb?: boolean; repeat?: boolean; anisotropy?: number } = {},
): THREE.CanvasTexture {
  const { srgb = true, repeat = true, anisotropy = 8 } = opts;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(c);
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  } else {
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
  }
  tex.anisotropy = anisotropy;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------------------
// 1. Wet Asphalt PBR Maps (1024x1024)
// ---------------------------------------------------------------------------
export interface AsphaltMaps {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

export function createWetAsphaltMaps(
  opts: {
    baseColor?: string;
    anisotropy?: number;
    rng?: Rng;
    centerLineColor?: string;
    dashedCenter?: boolean;
  } = {},
): AsphaltMaps {
  const {
    baseColor = '#17191f',
    anisotropy = 8,
    rng = createSeededRng(4242),
    centerLineColor = 'rgba(226, 218, 185, 0.82)',
    dashedCenter = true,
  } = opts;

  const S = 1024;

  const map = makeCanvasTexture(
    S,
    S,
    (ctx) => {
      ctx.fillStyle = baseColor;
      ctx.fillRect(0, 0, S, S);

      // Fine mineral aggregate
      for (let i = 0; i < 65000; i++) {
        const x = rng() * S;
        const y = rng() * S;
        const v = 22 + rng() * 44;
        ctx.fillStyle = `rgba(${v + 4},${v + 5},${v + 9},${0.22 + rng() * 0.38})`;
        ctx.fillRect(x, y, 1, 1);
      }

      // Subtle longitudinal tire wear & skid streaks
      for (const lane of [0.23, 0.36, 0.64, 0.77]) {
        const g = ctx.createLinearGradient((lane - 0.055) * S, 0, (lane + 0.055) * S, 0);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(0.5, 'rgba(6,7,10,0.42)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect((lane - 0.055) * S, 0, 0.11 * S, S);
      }

      // Fine tar-sealed cracks
      ctx.strokeStyle = 'rgba(6,7,10,0.65)';
      ctx.lineWidth = 1.1;
      for (let c = 0; c < 14; c++) {
        let x = rng() * S;
        let y = rng() * S;
        ctx.beginPath();
        ctx.moveTo(x, y);
        for (let k = 0; k < 18; k++) {
          x += (rng() - 0.5) * 30;
          y += 8 + rng() * 20;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      // Crisp road markings: outer white edge lines + center line
      ctx.fillStyle = 'rgba(220, 226, 234, 0.78)';
      ctx.fillRect(0.038 * S, 0, 0.018 * S, S);
      ctx.fillRect(0.944 * S, 0, 0.018 * S, S);

      ctx.fillStyle = centerLineColor;
      if (dashedCenter) {
        for (let y = 0; y < 2; y++) {
          ctx.fillRect(0.493 * S, y * (S / 2) + S * 0.1, 0.014 * S, S * 0.24);
        }
      } else {
        ctx.fillRect(0.493 * S, 0, 0.014 * S, S);
      }

      // Subtle wear over paint lines
      for (let i = 0; i < 4500; i++) {
        const x = rng() * S;
        const y = rng() * S;
        if (x > 0.07 * S && x < 0.93 * S && Math.abs(x - 0.5 * S) > 0.02 * S) continue;
        ctx.fillStyle = `rgba(20,22,26,${0.12 + rng() * 0.35})`;
        ctx.fillRect(x, y, 1 + rng() * 3, 2 + rng() * 5);
      }

      // Dark wet puddle patches
      for (let i = 0; i < 16; i++) {
        const x = rng() * S;
        const y = rng() * S;
        const r = 36 + rng() * 95;
        const g = ctx.createRadialGradient(x, y, 2, x, y, r);
        g.addColorStop(0, 'rgba(5,7,11,0.48)');
        g.addColorStop(1, 'rgba(5,7,11,0)');
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(0.65 + rng() * 0.5, 1.1 + rng() * 1.3);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    },
    { srgb: true, repeat: true, anisotropy },
  );

  const roughnessMap = makeCanvasTexture(
    S,
    S,
    (ctx) => {
      // Base damp asphalt (~0.62 roughness)
      ctx.fillStyle = 'rgb(162,162,162)';
      ctx.fillRect(0, 0, S, S);

      // Damp sheen variations
      for (let i = 0; i < 55; i++) {
        const x = rng() * S;
        const y = rng() * S;
        const r = 45 + rng() * 150;
        const g = ctx.createRadialGradient(x, y, 2, x, y, r);
        g.addColorStop(0, 'rgba(68,68,68,0.75)');
        g.addColorStop(1, 'rgba(68,68,68,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
      }

      // Glossy mirror-like puddles (roughness ~0.07 - 0.14)
      for (let i = 0; i < 24; i++) {
        const x = rng() * S;
        const y = rng() * S;
        const r = 34 + rng() * 110;
        const g = ctx.createRadialGradient(x, y, 2, x, y, r);
        const v = 16 + Math.floor(rng() * 18);
        g.addColorStop(0, `rgba(${v},${v},${v},0.98)`);
        g.addColorStop(0.68, `rgba(${v + 20},${v + 20},${v + 20},0.88)`);
        g.addColorStop(1, 'rgba(130,130,130,0)');
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(0.65 + rng() * 0.5, 1.2 + rng() * 1.4);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Glossy tire tracks
      for (const lane of [0.24, 0.37, 0.63, 0.76]) {
        const g = ctx.createLinearGradient((lane - 0.045) * S, 0, (lane + 0.045) * S, 0);
        g.addColorStop(0, 'rgba(56,56,56,0)');
        g.addColorStop(0.5, 'rgba(56,56,56,0.72)');
        g.addColorStop(1, 'rgba(56,56,56,0)');
        ctx.fillStyle = g;
        ctx.fillRect((lane - 0.045) * S, 0, 0.09 * S, S);
      }
    },
    { srgb: false, repeat: true, anisotropy },
  );

  const bumpMap = makeCanvasTexture(
    512,
    512,
    (ctx) => {
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 24000; i++) {
        const v = 96 + Math.floor(rng() * 76);
        ctx.fillStyle = `rgba(${v},${v},${v},0.55)`;
        ctx.fillRect(rng() * 512, rng() * 512, 1, 1);
      }
      ctx.strokeStyle = 'rgba(26,26,26,0.85)';
      ctx.lineWidth = 1;
      for (let c = 0; c < 10; c++) {
        let x = rng() * 512;
        let y = rng() * 512;
        ctx.beginPath();
        ctx.moveTo(x, y);
        for (let k = 0; k < 10; k++) {
          x += (rng() - 0.5) * 24;
          y += 10 + rng() * 12;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    },
    { srgb: false, repeat: true, anisotropy },
  );

  return { map, roughnessMap, bumpMap };
}

// ---------------------------------------------------------------------------
// 2. High-Res Architectural Building Facades (1024x2048)
// ---------------------------------------------------------------------------
export interface BuildingFacadeMaps {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

export function createBuildingFacadeMaps(seed: number, rng: Rng, anisotropy = 8): BuildingFacadeMaps {
  const W = 1024;
  const H = 2048;
  const cols = 28;
  const rows = 72;
  const cw = W / cols;
  const rh = H / rows;
  const padX = cw * 0.22;
  const padY = rh * 0.28;

  // Pre-compute room states so albedo, emissive, and roughness match exactly
  const total = cols * rows;
  const states = new Uint8Array(total); // 0=dark glass, 1=warm lit, 2=cool lit, 3=sky-reflecting
  const alphas = new Float32Array(total);
  for (let r = 0; r < rows; r++) {
    const floorLitBias = rng() > 0.72 ? 0.22 : 0.06;
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      const roll = rng();
      if (roll < floorLitBias) {
        states[idx] = rng() > 0.35 ? 1 : 2;
        alphas[idx] = 0.45 + rng() * 0.45;
      } else if (roll < floorLitBias + 0.08) {
        states[idx] = 3;
        alphas[idx] = 0.3 + rng() * 0.25;
      } else {
        states[idx] = 0;
        alphas[idx] = 0.8 + rng() * 0.2;
      }
    }
  }

  const hue = 216 + (seed % 3) * 6;

  const map = makeCanvasTexture(
    W,
    H,
    (ctx) => {
      // Concrete/steel cladding frame
      ctx.fillStyle = `hsl(${hue}, 14%, 12%)`;
      ctx.fillRect(0, 0, W, H);

      // Subtle vertical pilasters & horizontal floor spandrels
      ctx.fillStyle = `hsl(${hue}, 12%, 16%)`;
      for (let c = 0; c < cols; c += 4) {
        ctx.fillRect(c * cw - 1, 0, 3, H);
      }
      for (let r = 0; r < rows; r++) {
        ctx.fillStyle = r % 6 === 0 ? 'rgba(18,22,30,0.85)' : 'rgba(10,12,18,0.6)';
        ctx.fillRect(0, r * rh, W, r % 6 === 0 ? 4 : 2);
      }

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          const x = c * cw + padX / 2;
          const y = r * rh + padY / 2;
          const ww = cw - padX;
          const wh = rh - padY;
          const st = states[idx];
          const a = alphas[idx];

          if (st === 1) {
            ctx.fillStyle = `rgba(255, 206, 142, ${a})`;
            ctx.fillRect(x, y, ww, wh);
            // subtle blind/mullion detail
            ctx.fillStyle = 'rgba(40, 28, 16, 0.28)';
            ctx.fillRect(x, y + wh * 0.48, ww, 1.2);
          } else if (st === 2) {
            ctx.fillStyle = `rgba(174, 212, 248, ${a})`;
            ctx.fillRect(x, y, ww, wh);
            ctx.fillStyle = 'rgba(18, 28, 42, 0.25)';
            ctx.fillRect(x, y + wh * 0.48, ww, 1.2);
          } else if (st === 3) {
            ctx.fillStyle = `rgba(92, 118, 156, ${a})`;
            ctx.fillRect(x, y, ww, wh);
          } else {
            // Dark reflective glass with subtle vertical sky gradient
            const g = ctx.createLinearGradient(0, y, 0, y + wh);
            g.addColorStop(0, 'rgb(20, 28, 44)');
            g.addColorStop(1, 'rgb(10, 14, 22)');
            ctx.fillStyle = g;
            ctx.fillRect(x, y, ww, wh);
          }
        }
      }
    },
    { srgb: true, repeat: true, anisotropy },
  );

  const emissiveMap = makeCanvasTexture(
    W,
    H,
    (ctx) => {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, W, H);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          const st = states[idx];
          if (st !== 1 && st !== 2) continue;
          const x = c * cw + padX / 2;
          const y = r * rh + padY / 2;
          const ww = cw - padX;
          const wh = rh - padY;
          const a = alphas[idx];
          ctx.fillStyle = st === 1 ? `rgba(255, 196, 122, ${a})` : `rgba(155, 204, 255, ${a})`;
          ctx.fillRect(x, y, ww, wh);
        }
      }
    },
    { srgb: true, repeat: true, anisotropy },
  );

  const roughnessMap = makeCanvasTexture(
    W,
    H,
    (ctx) => {
      // Matte concrete mullions
      ctx.fillStyle = 'rgb(225, 225, 225)';
      ctx.fillRect(0, 0, W, H);
      // Glossy glass panes
      ctx.fillStyle = 'rgb(42, 42, 42)';
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = c * cw + padX / 2;
          const y = r * rh + padY / 2;
          ctx.fillRect(x, y, cw - padX, rh - padY);
        }
      }
    },
    { srgb: false, repeat: true, anisotropy },
  );

  return { map, emissiveMap, roughnessMap };
}

// ---------------------------------------------------------------------------
// 3. Guardrail, Kerb, Chain-Link, Chevron, Highway Sign, Billboards
// ---------------------------------------------------------------------------
export function createChainLinkTexture(anisotropy = 8): THREE.CanvasTexture {
  return makeCanvasTexture(
    256,
    256,
    (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(175, 184, 196, 0.88)';
      ctx.lineWidth = 2.6;
      const step = 28;
      for (let i = -h; i < w + h; i += step) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i + h, h);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(i + h, 0);
        ctx.lineTo(i, h);
        ctx.stroke();
      }
    },
    { srgb: true, repeat: true, anisotropy },
  );
}

export function createGuardrailBumpTexture(anisotropy = 8): THREE.CanvasTexture {
  return makeCanvasTexture(
    256,
    128,
    (ctx, w, h) => {
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, w, h);
      // W-beam horizontal corrugation shading
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0.0, '#404040');
      grad.addColorStop(0.22, '#e0e0e0');
      grad.addColorStop(0.5, '#383838');
      grad.addColorStop(0.78, '#e0e0e0');
      grad.addColorStop(1.0, '#404040');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      // Bolt heads
      ctx.fillStyle = '#ffffff';
      for (const bx of [w * 0.25, w * 0.75]) {
        ctx.beginPath();
        ctx.arc(bx, h * 0.5, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    { srgb: false, repeat: true, anisotropy },
  );
}

export function createKerbTexture(rng: Rng, anisotropy = 8): THREE.CanvasTexture {
  return makeCanvasTexture(
    256,
    512,
    (ctx, w, h) => {
      ctx.fillStyle = '#842426';
      ctx.fillRect(0, 0, w, h / 2);
      ctx.fillStyle = '#c4bfb2';
      ctx.fillRect(0, h / 2, w, h / 2);

      // Concrete aggregate + tire scuffing
      for (let i = 0; i < 3500; i++) {
        ctx.fillStyle = `rgba(${18 + rng() * 32},${16 + rng() * 26},${16 + rng() * 24},${0.1 + rng() * 0.28})`;
        ctx.fillRect(rng() * w, rng() * h, 2 + rng() * 8, 2 + rng() * 5);
      }
      // Seam shadow between blocks
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.fillRect(0, h / 2 - 3, w, 6);
      ctx.fillRect(0, 0, w, 3);
    },
    { srgb: true, repeat: true, anisotropy },
  );
}

export function createChevronTexture(anisotropy = 8): THREE.CanvasTexture {
  return makeCanvasTexture(
    256,
    128,
    (ctx, w, h) => {
      ctx.fillStyle = '#14151a';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#eab308';
      for (const dx of [-64, 0, 64, 128]) {
        ctx.beginPath();
        ctx.moveTo(12 + dx, 10);
        ctx.lineTo(74 + dx, h / 2);
        ctx.lineTo(12 + dx, h - 10);
        ctx.lineTo(48 + dx, h - 10);
        ctx.lineTo(110 + dx, h / 2);
        ctx.lineTo(48 + dx, 10);
        ctx.closePath();
        ctx.fill();
      }
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      ctx.lineWidth = 6;
      ctx.strokeRect(0, 0, w, h);
    },
    { srgb: true, repeat: false, anisotropy },
  );
}

export function createHighwaySignTexture(text: string, anisotropy = 8): THREE.CanvasTexture {
  return makeCanvasTexture(
    1024,
    320,
    (ctx, w, h) => {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, '#0c5938');
      grad.addColorStop(1, '#084229');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = '#e5ece8';
      ctx.lineWidth = 10;
      ctx.strokeRect(14, 14, w - 28, h - 28);

      // Route badge
      ctx.fillStyle = '#e5ece8';
      ctx.fillRect(48, 56, 110, 76);
      ctx.fillStyle = '#0a2e1f';
      ctx.font = 'bold 42px Segoe UI, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('M-01', 103, 96);

      ctx.fillStyle = '#f3f7f4';
      ctx.font = 'bold 64px Segoe UI, sans-serif';
      ctx.fillText(text, w * 0.56, h * 0.4);

      ctx.font = 'bold 44px Segoe UI, sans-serif';
      ctx.fillStyle = '#cde7da';
      ctx.fillText('↓   2 km   ·   CITY CENTER   ↓', w * 0.52, h * 0.74);
    },
    { srgb: true, repeat: false, anisotropy },
  );
}

export function createBillboardTexture(
  title: string,
  subtitle: string,
  accent: string,
  rng: Rng,
  anisotropy = 8,
): THREE.CanvasTexture {
  return makeCanvasTexture(
    512,
    256,
    (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#0b0e18');
      g.addColorStop(1, '#181f33');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      // Diagonal accent stripe
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.22;
      ctx.beginPath();
      ctx.moveTo(w * 0.62, 0);
      ctx.lineTo(w, 0);
      ctx.lineTo(w, h);
      ctx.lineTo(w * 0.42, h);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;

      ctx.strokeStyle = accent;
      ctx.lineWidth = 6;
      ctx.strokeRect(8, 8, w - 16, h - 16);

      // Subtle scanlines
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 1.5);

      ctx.fillStyle = accent;
      ctx.font = '900 78px Segoe UI, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(title, 36, h * 0.42);

      ctx.fillStyle = '#dce6f5';
      ctx.font = '600 28px Segoe UI, sans-serif';
      ctx.fillText(subtitle, 38, h * 0.74);

      if (rng() > 0.5) {
        ctx.fillStyle = accent;
        ctx.fillRect(36, h * 0.58, 120, 4);
      }
    },
    { srgb: true, repeat: false, anisotropy },
  );
}

// ---------------------------------------------------------------------------
// 4. Night Sky Equirectangular Environment (2048x1024)
// ---------------------------------------------------------------------------
export function createRichNightSkyTexture(
  skyStops: [string, string, string, string],
  rng: Rng,
): THREE.CanvasTexture {
  const tex = makeCanvasTexture(
    2048,
    1024,
    (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, skyStops[0]);
      g.addColorStop(0.36, skyStops[1]);
      g.addColorStop(0.5, skyStops[2]);
      g.addColorStop(0.56, skyStops[3]);
      g.addColorStop(1, skyStops[3]);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      // Subtle stars high in the sky (1px crisp points, no large orbs)
      for (let i = 0; i < 180; i++) {
        const x = rng() * w;
        const y = rng() * h * 0.34;
        const a = 0.12 + rng() * 0.38;
        ctx.fillStyle = `rgba(215, 228, 255, ${a})`;
        ctx.fillRect(x, y, 1, 1);
      }

      // Overcast night cloud layers
      for (let i = 0; i < 110; i++) {
        const x = rng() * w;
        const y = rng() * h * 0.48;
        const r = 40 + rng() * 180;
        const cg = ctx.createRadialGradient(x, y, 2, x, y, r);
        cg.addColorStop(0, rng() > 0.5 ? 'rgba(72, 84, 122, 0.14)' : 'rgba(22, 26, 44, 0.22)');
        cg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = cg;
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
      }

      // City horizon light pollution glow (gives realistic wet-road reflections)
      for (let i = 0; i < 48; i++) {
        const x = rng() * w;
        const r = 55 + rng() * 130;
        const cg = ctx.createRadialGradient(x, h * 0.5, 2, x, h * 0.5, r);
        const warm = rng() > 0.45;
        cg.addColorStop(0, warm ? 'rgba(255, 178, 96, 0.32)' : 'rgba(110, 168, 245, 0.26)');
        cg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = cg;
        ctx.fillRect(x - r, h * 0.5 - r, r * 2, r * 2);
      }
    },
    { srgb: true, repeat: false, anisotropy: 1 },
  );
  tex.mapping = THREE.EquirectangularReflectionMapping;
  return tex;
}

// ---------------------------------------------------------------------------
// 5. Ground Biome Textures
// ---------------------------------------------------------------------------
export function createGroundTexture(
  kind: 'urban' | 'coastal' | 'mountain' | 'desert',
  baseHex: string,
  rng: Rng,
  anisotropy = 8,
): THREE.CanvasTexture {
  return makeCanvasTexture(
    512,
    512,
    (ctx, w, h) => {
      ctx.fillStyle = baseHex;
      ctx.fillRect(0, 0, w, h);

      const count = kind === 'desert' ? 16000 : 22000;
      for (let i = 0; i < count; i++) {
        const x = rng() * w;
        const y = rng() * h;
        if (kind === 'urban') {
          const v = 16 + rng() * 26;
          ctx.fillStyle = `rgba(${v},${v + 4},${v + 6},${0.2 + rng() * 0.35})`;
        } else if (kind === 'coastal') {
          const v = 14 + rng() * 24;
          ctx.fillStyle = `rgba(${v},${v + 8},${v + 16},${0.2 + rng() * 0.35})`;
        } else if (kind === 'mountain') {
          const v = 14 + rng() * 24;
          ctx.fillStyle = `rgba(${v},${v + 10},${v + 4},${0.22 + rng() * 0.38})`;
        } else {
          const v = 28 + rng() * 34;
          ctx.fillStyle = `rgba(${v + 10},${v + 2},${v - 6},${0.2 + rng() * 0.35})`;
        }
        ctx.fillRect(x, y, 1 + rng() * 2, 1 + rng() * 2);
      }

      if (kind === 'desert') {
        // subtle wind ripples
        ctx.strokeStyle = 'rgba(42, 30, 20, 0.25)';
        ctx.lineWidth = 2;
        for (let y = 16; y < h; y += 28) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.bezierCurveTo(w * 0.33, y + 6, w * 0.66, y - 6, w, y);
          ctx.stroke();
        }
      }
    },
    { srgb: true, repeat: true, anisotropy },
  );
}

// ---------------------------------------------------------------------------
// 6. Realistic Alpha-Tested Foliage (replaces Roblox spheres & cones!)
// ---------------------------------------------------------------------------
function makeLeafClusterTexture(rng: Rng, tint: [number, number, number]): THREE.CanvasTexture {
  return makeCanvasTexture(
    512,
    512,
    (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      // Twigs
      ctx.strokeStyle = '#2a2118';
      ctx.lineWidth = 5;
      for (let i = 0; i < 6; i++) {
        ctx.beginPath();
        ctx.moveTo(w / 2, h * 0.9);
        ctx.quadraticCurveTo(w * (0.3 + rng() * 0.4), h * 0.5, w * (0.15 + rng() * 0.7), h * (0.15 + rng() * 0.4));
        ctx.stroke();
      }
      // Hundreds of individual leaves
      for (let i = 0; i < 240; i++) {
        const ang = rng() * Math.PI * 2;
        const rad = Math.pow(rng(), 0.65) * w * 0.42;
        const x = w / 2 + Math.cos(ang) * rad;
        const y = h * 0.48 + Math.sin(ang) * rad * 0.86;
        const shade = 0.65 + rng() * 0.6;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rng() * Math.PI * 2);
        ctx.fillStyle = `rgb(${Math.min(255, Math.round(tint[0] * shade))},${Math.min(255, Math.round(tint[1] * shade))},${Math.min(255, Math.round(tint[2] * shade))})`;
        ctx.beginPath();
        ctx.ellipse(0, 0, 12 + rng() * 12, 6 + rng() * 6, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    },
    { srgb: true, repeat: false, anisotropy: 4 },
  );
}

function makePalmFrondTexture(rng: Rng): THREE.CanvasTexture {
  return makeCanvasTexture(
    512,
    256,
    (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      // Central rachis
      ctx.strokeStyle = '#3c4a26';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(0, h * 0.5);
      ctx.quadraticCurveTo(w * 0.5, h * 0.42, w, h * 0.55);
      ctx.stroke();

      // Feather leaflets
      for (let x = 24; x < w - 12; x += 11) {
        const t = x / w;
        const cy = h * (0.46 + 0.06 * Math.sin(t * Math.PI));
        const len = (1 - Math.abs(t - 0.45) * 1.3) * 105;
        if (len < 16) continue;
        for (const dir of [-1, 1]) {
          const g = Math.round(52 + rng() * 26);
          ctx.fillStyle = `rgb(${Math.round(g * 0.55)},${g},${Math.round(g * 0.48)})`;
          ctx.beginPath();
          ctx.moveTo(x, cy);
          ctx.quadraticCurveTo(x + 18, cy + dir * len * 0.6, x + 32, cy + dir * len);
          ctx.quadraticCurveTo(x + 10, cy + dir * len * 0.5, x - 4, cy);
          ctx.fill();
        }
      }
    },
    { srgb: true, repeat: false, anisotropy: 4 },
  );
}

function makePineBoughTexture(rng: Rng): THREE.CanvasTexture {
  return makeCanvasTexture(
    512,
    512,
    (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      for (let i = 0; i < 320; i++) {
        const ang = rng() * Math.PI * 2;
        const rad = rng() * w * 0.44;
        const x = w / 2 + Math.cos(ang) * rad;
        const y = h / 2 + Math.sin(ang) * rad;
        const g = Math.round(42 + rng() * 28);
        ctx.strokeStyle = `rgb(${Math.round(g * 0.45)},${g},${Math.round(g * 0.55)})`;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + Math.cos(ang) * (16 + rng() * 14), y + Math.sin(ang) * (16 + rng() * 14));
        ctx.stroke();
      }
    },
    { srgb: true, repeat: false, anisotropy: 4 },
  );
}

export interface RealisticTreeResources {
  trunkGeo: THREE.BufferGeometry;
  trunkMat: THREE.MeshStandardMaterial;
  canopyGeo: THREE.BufferGeometry;
  canopyMat: THREE.MeshStandardMaterial;
}

export function createRealisticTreeResources(
  kind: 'leafy' | 'palm' | 'pine' | 'scrub',
  rng: Rng,
): RealisticTreeResources {
  const trunkMat = new THREE.MeshStandardMaterial({
    color: kind === 'palm' ? 0x4b4238 : 0x2f251d,
    roughness: 0.95,
    metalness: 0.0,
  });

  if (kind === 'palm') {
    // Slightly curved segmented trunk
    const segs: THREE.BufferGeometry[] = [];
    let x = 0;
    let y = 0;
    for (let i = 0; i < 6; i++) {
      const s = new THREE.CylinderGeometry(0.18 - i * 0.015, 0.22 - i * 0.015, 1.15, 7);
      s.translate(x, y + 0.55, 0);
      s.rotateZ(0.03 * i);
      segs.push(s);
      y += 1.05;
      x += 0.04 * i;
    }
    const trunkGeo = mergeGeometries(segs, false)!;
    segs.forEach((s) => s.dispose());

    // 10 arching palm fronds
    const fronds: THREE.BufferGeometry[] = [];
    const count = 10;
    for (let i = 0; i < count; i++) {
      const f = new THREE.PlaneGeometry(3.2, 1.4, 4, 1);
      // Droop the tip
      const pos = f.attributes.position as THREE.BufferAttribute;
      for (let v = 0; v < pos.count; v++) {
        const px = pos.getX(v);
        const u = (px + 1.6) / 3.2; // 0 at base, 1 at tip
        pos.setX(v, u * 3.1);
        pos.setY(v, pos.getY(v) * 0.45);
        pos.setZ(v, Math.sin(u * Math.PI * 0.85) * 0.65 - u * u * 1.1);
      }
      f.computeVertexNormals();
      f.rotateX(-Math.PI / 2);
      f.rotateY((i / count) * Math.PI * 2 + (i % 2) * 0.15);
      f.translate(x, y + (i % 2) * 0.22, 0);
      fronds.push(f);
    }
    const canopyGeo = mergeGeometries(fronds, false)!;
    fronds.forEach((f) => f.dispose());

    const canopyMat = new THREE.MeshStandardMaterial({
      map: makePalmFrondTexture(rng),
      alphaTest: 0.35,
      side: THREE.DoubleSide,
      roughness: 0.78,
    });
    return { trunkGeo, trunkMat, canopyGeo, canopyMat };
  }

  if (kind === 'pine') {
    const trunkGeo = new THREE.CylinderGeometry(0.1, 0.28, 5.2, 7);
    trunkGeo.translate(0, 2.6, 0);

    const tiers: THREE.BufferGeometry[] = [];
    for (let t = 0; t < 5; t++) {
      const radius = 2.1 - t * 0.32;
      const ty = 2.0 + t * 0.85;
      for (let a = 0; a < 3; a++) {
        const p = new THREE.PlaneGeometry(radius * 2, radius * 1.15);
        p.translate(0, ty, 0);
        p.rotateY((a / 3) * Math.PI + t * 0.4);
        tiers.push(p);
      }
      const cap = new THREE.PlaneGeometry(radius * 1.9, radius * 1.9);
      cap.rotateX(-Math.PI / 2);
      cap.translate(0, ty + 0.1, 0);
      tiers.push(cap);
    }
    const canopyGeo = mergeGeometries(tiers, false)!;
    tiers.forEach((t) => t.dispose());

    const canopyMat = new THREE.MeshStandardMaterial({
      map: makePineBoughTexture(rng),
      alphaTest: 0.35,
      side: THREE.DoubleSide,
      roughness: 0.9,
    });
    return { trunkGeo, trunkMat, canopyGeo, canopyMat };
  }

  if (kind === 'scrub') {
    const trunkGeo = new THREE.CylinderGeometry(0.06, 0.14, 0.9, 6);
    trunkGeo.translate(0, 0.45, 0);
    const cards: THREE.BufferGeometry[] = [];
    for (let a = 0; a < 4; a++) {
      const p = new THREE.PlaneGeometry(1.9, 1.3);
      p.translate(0, 0.85, 0);
      p.rotateY((a / 4) * Math.PI);
      cards.push(p);
    }
    const canopyGeo = mergeGeometries(cards, false)!;
    cards.forEach((c) => c.dispose());
    const canopyMat = new THREE.MeshStandardMaterial({
      map: makeLeafClusterTexture(rng, [68, 66, 42]),
      alphaTest: 0.35,
      side: THREE.DoubleSide,
      roughness: 0.95,
    });
    return { trunkGeo, trunkMat, canopyGeo, canopyMat };
  }

  // 'leafy' (Downtown / Urban trees): tapered trunk + multi-plane leaf cluster canopy
  const trunkGeo = new THREE.CylinderGeometry(0.14, 0.24, 3.2, 7);
  trunkGeo.translate(0, 1.6, 0);
  const cards: THREE.BufferGeometry[] = [];
  const offsets: [number, number, number, number][] = [
    [0, 3.8, 0, 3.6],
    [0.65, 3.4, 0.4, 2.7],
    [-0.6, 3.5, -0.4, 2.7],
    [0, 4.4, 0, 2.6],
  ];
  for (const [ox, oy, oz, sz] of offsets) {
    for (let a = 0; a < 3; a++) {
      const p = new THREE.PlaneGeometry(sz, sz * 0.9);
      p.rotateY((a / 3) * Math.PI + ox);
      p.translate(ox, oy, oz);
      cards.push(p);
    }
  }
  const canopyGeo = mergeGeometries(cards, false)!;
  cards.forEach((c) => c.dispose());
  const canopyMat = new THREE.MeshStandardMaterial({
    map: makeLeafClusterTexture(rng, [34, 58, 36]),
    alphaTest: 0.38,
    side: THREE.DoubleSide,
    roughness: 0.88,
  });
  return { trunkGeo, trunkMat, canopyGeo, canopyMat };
}
