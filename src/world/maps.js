import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

// ===========================================================================
// Midnight Overdrive — maps.js
// buildMap(scene, mapId, options) builds a realistic wet night-street
// environment for one of four ids: 'downtown' | 'coastal' | 'mountain' | 'desert'.
// ===========================================================================

export const BLOOM_SETTINGS = { threshold: 1.0, strength: 0.24, radius: 0.36 };

export const MAPS = {
  downtown: {
    label: 'Downtown',
    sky: ['#0a0d1c', '#171a30', '#2b2438', '#0a0c16'],
    fog: 0x151627,
    fogDensity: 0.0082,
    asphalt: '#17191f',
    asphaltTint: '#23262d',
    ground: 0x0d0f14,
    rail: 0x8f979f,
    buildings: { near: 40, far: 120, minH: 22, maxH: 82, setback: 0.45 },
    trees: 26,
    treeKind: 'leafy',
    lamps: 0xffb454,
    hemi: [0x4a5a8c, 0x1c1814, 0.95],
    moon: 0x9db8ff,
    overpassText: 'DOWNTOWN · EXIT 2',
  },
  coastal: {
    label: 'Coastal',
    sky: ['#08101c', '#101d33', '#1d2a44', '#080e18'],
    fog: 0x0f1a2c,
    fogDensity: 0.0076,
    asphalt: '#15181e',
    asphaltTint: '#1d232b',
    ground: 0x0a1018,
    rail: 0x8b939c,
    buildings: { near: 20, far: 46, minH: 12, maxH: 44, setback: 0.3 },
    trees: 60,
    treeKind: 'palm',
    lamps: 0xffb454,
    hemi: [0x3d5688, 0x161c22, 0.95],
    moon: 0x9ec6ff,
    overpassText: 'HARBOR LOOP · EXIT 7',
  },
  mountain: {
    label: 'Mountain',
    sky: ['#080c14', '#111a28', '#1b2636', '#070a10'],
    fog: 0x101720,
    fogDensity: 0.0088,
    asphalt: '#181a1e',
    asphaltTint: '#20242a',
    ground: 0x0b0f12,
    rail: 0x939aa0,
    buildings: { near: 6, far: 14, minH: 9, maxH: 18, setback: 0.15 },
    trees: 120,
    treeKind: 'pine',
    lamps: 0xffb454,
    hemi: [0x3a4f76, 0x141a1e, 0.9],
    moon: 0x9db8ff,
    overpassText: 'SUMMIT PASS · 4 km',
  },
  desert: {
    label: 'Desert',
    sky: ['#0c0b14', '#181627', '#2a2030', '#0b0910'],
    fog: 0x1a1522,
    fogDensity: 0.0078,
    asphalt: '#221f1d',
    asphaltTint: '#2c2622',
    ground: 0x18130f,
    rail: 0x8c8880,
    buildings: { near: 8, far: 18, minH: 8, maxH: 20, setback: 0.2 },
    trees: 30,
    treeKind: 'scrub',
    lamps: 0xffb454,
    hemi: [0x4a4168, 0x221a14, 0.92],
    moon: 0xb0b8ff,
    overpassText: 'DUST VALLEY · 12 km',
  },
};

const TILE_M = 16; // metres of road per texture tile

// ---------------------------------------------------------------------------
// Deterministic random so each map looks the same on every load
// ---------------------------------------------------------------------------
function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function canvasTexture(w, h, draw, { srgb = true, repeat = true } = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(c);
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------------------
// Procedural textures
// ---------------------------------------------------------------------------

/** Wet-asphalt albedo: grain, cracks, tire marks, faded paint, puddles. */
function makeAsphaltTextures(theme, rng) {
  const S = 1024;
  const height = document.createElement('canvas');
  height.width = height.height = 512;
  const hctx = height.getContext('2d');
  hctx.fillStyle = '#808080';
  hctx.fillRect(0, 0, 512, 512);

  const albedo = canvasTexture(S, S, (ctx) => {
    ctx.fillStyle = theme.asphalt;
    ctx.fillRect(0, 0, S, S);

    // gravel grain
    for (let i = 0; i < 42000; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const v = 28 + rng() * 46;
      ctx.fillStyle = `rgba(${v + 6},${v + 6},${v + 10},${0.25 + rng() * 0.4})`;
      const r = rng() < 0.85 ? 1 : 2;
      ctx.fillRect(x, y, r, r);
    }
    // fine cracks
    ctx.strokeStyle = 'rgba(6,7,10,0.55)';
    ctx.lineWidth = 1.2;
    for (let c = 0; c < 14; c++) {
      let x = rng() * S;
      let y = rng() * S;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let k = 0; k < 16; k++) {
        x += (rng() - 0.5) * 34;
        y += 8 + rng() * 22;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    // dark tire marks along the racing lanes
    for (const lane of [0.3, 0.42, 0.58, 0.7]) {
      const g = ctx.createLinearGradient((lane - 0.045) * S, 0, (lane + 0.045) * S, 0);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(0.5, 'rgba(4,4,6,0.42)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect((lane - 0.05) * S, 0, 0.1 * S, S);
    }
    // faded white edge lines + dashed centre line
    ctx.fillStyle = 'rgba(214,216,214,0.72)';
    ctx.fillRect(0.045 * S, 0, 0.022 * S, S);
    ctx.fillRect(0.933 * S, 0, 0.022 * S, S);
    ctx.fillStyle = 'rgba(226,214,170,0.78)';
    for (let y = 0; y < 2; y++) ctx.fillRect(0.492 * S, y * (S / 2) + S * 0.14, 0.016 * S, S * 0.2);
    // wear the paint with grain blob noise
    for (let i = 0; i < 5000; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const onLine = x < 0.08 * S || x > 0.92 * S || Math.abs(x - 0.5 * S) < 0.02 * S;
      if (!onLine) continue;
      ctx.fillStyle = `rgba(20,22,26,${0.15 + rng() * 0.45})`;
      ctx.fillRect(x, y, 2 + rng() * 5, 2 + rng() * 7);
    }
    // puddles (mirror-dark in albedo)
    for (let i = 0; i < 18; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 24 + rng() * 80;
      const ry = 40 + rng() * 150;
      const g = ctx.createRadialGradient(x, y, 2, x, y, Math.max(rx, ry));
      g.addColorStop(0, 'rgba(6,8,12,0.5)');
      g.addColorStop(1, 'rgba(6,8,12,0)');
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(rx / Math.max(rx, ry), ry / Math.max(rx, ry));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(rx, ry), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  });

  // roughness map: light = rough/dry, dark = puddle (roughness ~0.10)
  const roughness = canvasTexture(S, S, (ctx) => {
    ctx.fillStyle = 'rgb(198,198,198)';
    ctx.fillRect(0, 0, S, S);
    // wet sheen patches
    for (let i = 0; i < 60; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const r = 50 + rng() * 160;
      const g = ctx.createRadialGradient(x, y, 1, x, y, r);
      g.addColorStop(0, 'rgba(110,110,110,0.75)');
      g.addColorStop(1, 'rgba(70,70,70,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // puddles: soft wet gloss (roughness kept above ~0.25 to avoid a mirror)
    for (let i = 0; i < 26; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const r = 30 + rng() * 120;
      const g = ctx.createRadialGradient(x, y, 1, x, y, r);
      const val = 74 + Math.floor(rng() * 22);
      g.addColorStop(0, `rgba(${val},${val},${val},0.98)`);
      g.addColorStop(0.7, `rgba(${val + 18},${val + 18},${val + 18},0.9)`);
      g.addColorStop(1, 'rgba(120,120,120,0)');
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(0.7 + rng() * 0.5, 1.2 + rng() * 1.4);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    // wet ruts along driving lanes
    for (const lane of [0.33, 0.44, 0.56, 0.67]) {
      const g = ctx.createLinearGradient((lane - 0.05) * S, 0, (lane + 0.05) * S, 0);
      g.addColorStop(0, 'rgba(52,52,52,0)');
      g.addColorStop(0.5, 'rgba(52,52,52,0.7)');
      g.addColorStop(1, 'rgba(52,52,52,0)');
      ctx.fillStyle = g;
      ctx.fillRect((lane - 0.05) * S, 0, 0.1 * S, S);
    }
  }, { srgb: false });

  // bump map from grain + cracks + puddles smoothed out
  for (let i = 0; i < 6000; i++) {
    const x = rng() * 512;
    const y = rng() * 512;
    const v = 90 + Math.floor(rng() * 90);
    hctx.fillStyle = `rgba(${v},${v},${v},0.5)`;
    hctx.fillRect(x, y, 1 + rng() * 2, 1 + rng() * 2);
  }
  hctx.strokeStyle = 'rgba(30,30,30,0.8)';
  hctx.lineWidth = 1;
  for (let c = 0; c < 10; c++) {
    let x = rng() * 512;
    let y = rng() * 512;
    hctx.beginPath();
    hctx.moveTo(x, y);
    for (let k = 0; k < 10; k++) {
      x += (rng() - 0.5) * 24;
      y += 10 + rng() * 12;
      hctx.lineTo(x, y);
    }
    hctx.stroke();
  }
  for (let i = 0; i < 18; i++) {
    const x = rng() * 512;
    const y = rng() * 512;
    const r = 14 + rng() * 44;
    const g = hctx.createRadialGradient(x, y, 1, x, y, r);
    g.addColorStop(0, 'rgba(128,128,128,0.95)');
    g.addColorStop(1, 'rgba(128,128,128,0)');
    hctx.fillStyle = g;
    hctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const bump = new THREE.CanvasTexture(height);
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;

  return { map: albedo, roughnessMap: roughness, bumpMap: bump };
}

function makeKerbTexture(rng) {
  return canvasTexture(128, 256, (ctx, w, h) => {
    const dirty = (base) => {
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 900; i++) {
        ctx.fillStyle = `rgba(${20 + rng() * 40},${18 + rng() * 30},${16 + rng() * 24},${0.12 + rng() * 0.3})`;
        ctx.fillRect(rng() * w, rng() * h, 2 + rng() * 7, 2 + rng() * 5);
      }
    };
    // weathered red top half, grimy white bottom half
    dirty('#7d2526');
    ctx.fillStyle = '#b9b4a6';
    ctx.fillRect(0, h / 2, w, h / 2);
    for (let i = 0; i < 1400; i++) {
      ctx.fillStyle = `rgba(24,20,16,${0.15 + rng() * 0.4})`;
      ctx.fillRect(rng() * w, (rng() < 0.5 ? 0 : h / 2) + rng() * (h / 2), 2 + rng() * 8, 2 + rng() * 6);
    }
    ctx.fillStyle = 'rgba(10,10,10,0.5)';
    ctx.fillRect(0, h / 2 - 2, w, 4);
  });
}

function makeChevronTexture() {
  return canvasTexture(256, 128, (ctx, w, h) => {
    ctx.fillStyle = '#111008';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#d9a21b';
    for (const dx of [-70, 0, 70, 140]) {
      ctx.beginPath();
      ctx.moveTo(10 + dx, 8);
      ctx.lineTo(78 + dx, h / 2);
      ctx.lineTo(10 + dx, h - 8);
      ctx.lineTo(52 + dx, h - 8);
      ctx.lineTo(120 + dx, h / 2);
      ctx.lineTo(52 + dx, 8);
      ctx.closePath();
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 6;
    ctx.strokeRect(0, 0, w, h);
  }, { repeat: false });
}

function makeChainLinkTexture() {
  return canvasTexture(128, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(150,158,168,0.85)';
    ctx.lineWidth = 2.4;
    for (let i = -h; i < w + h; i += 22) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + h, h);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(i + h, 0);
      ctx.lineTo(i, h);
      ctx.stroke();
    }
  });
}

/** Dense small windows: ~88% dark/reflecting sky, 12% dim warm / cold light. */
function makeWindowTexture(seed, rng) {
  return canvasTexture(512, 1024, (ctx, w, h) => {
    ctx.fillStyle = `hsl(${218 + (seed % 3) * 4}, 16%, 9%)`;
    ctx.fillRect(0, 0, w, h);

    const cols = 16;
    const rows = 44;
    const cw = w / cols;
    const rh = h / rows;
    const padX = cw * 0.24;
    const padY = rh * 0.3;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const roll = rng();
        const x = c * cw + padX / 2;
        const y = r * rh + padY / 2;
        const ww = cw - padX;
        const wh = rh - padY;
        if (roll > 0.885) {
          // dim occupied room
          const warm = rng() > 0.36;
          const a = 0.28 + rng() * 0.32;
          ctx.fillStyle = warm
            ? `rgba(255,204,140,${a})`
            : `rgba(176,206,236,${a})`;
        } else if (roll > 0.86) {
          ctx.fillStyle = `rgba(120,140,176,${0.3 + rng() * 0.2})`;
        } else {
          const v = 14 + Math.floor(rng() * 12);
          ctx.fillStyle = `rgba(${v + 4},${v + 8},${v + 18},0.96)`;
        }
        ctx.fillRect(x, y, ww, wh);
      }
      // floor slab line
      ctx.fillStyle = 'rgba(8,10,16,0.5)';
      ctx.fillRect(0, r * rh, w, 1.5);
    }
  });
}

function makeConcreteTexture(rng) {
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#5c5f66';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 4000; i++) {
      const v = 60 + rng() * 70;
      ctx.fillStyle = `rgba(${v},${v},${v + 2},${0.08 + rng() * 0.25})`;
      ctx.fillRect(rng() * w, rng() * h, 1 + rng() * 3, 1 + rng() * 3);
    }
    for (let i = 0; i < 12; i++) {
      ctx.strokeStyle = 'rgba(24,24,26,0.4)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(rng() * w, 0);
      ctx.lineTo(rng() * w, h);
      ctx.stroke();
    }
  });
}

function makeGrimeTexture(rng) {
  return canvasTexture(256, 128, (ctx, w, h) => {
    ctx.fillStyle = 'rgba(96,100,106,1)';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 1800; i++) {
      const v = 60 + rng() * 70;
      ctx.fillStyle = `rgba(${v},${v},${v},${0.15 + rng() * 0.35})`;
      ctx.fillRect(rng() * w, rng() * h, 3 + rng() * 14, 1 + rng() * 3);
    }
    for (let i = 0; i < 20; i++) {
      ctx.fillStyle = 'rgba(42,30,18,0.28)';
      ctx.fillRect(rng() * w, h * 0.6 + rng() * h * 0.4, 4 + rng() * 16, 4 + rng() * 18);
    }
  });
}

function makeBillboardTexture(text, accent, rng) {
  return canvasTexture(512, 256, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#0c0f18');
    g.addColorStop(1, '#141926');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = accent;
    ctx.globalAlpha = 0.25;
    ctx.beginPath();
    ctx.arc(w * 0.78, h * 0.46, h * 0.38, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#e8e4d8';
    ctx.font = 'bold 76px "Segoe UI", Arial, sans-serif';
    ctx.fillText(text, 38, 128);
    ctx.fillStyle = accent;
    ctx.fillRect(40, 152, 180, 6);
    ctx.fillStyle = 'rgba(200,205,215,0.55)';
    ctx.font = '22px "Segoe UI", Arial, sans-serif';
    ctx.fillText('MIDNIGHT OVERDRIVE SERIES', 40, 198);
    // grime
    for (let i = 0; i < 400; i++) {
      ctx.fillStyle = `rgba(0,0,0,${0.05 + rng() * 0.12})`;
      ctx.fillRect(rng() * w, rng() * h, 2 + rng() * 8, 2 + rng() * 4);
    }
  }, { repeat: false });
}

function makeHighwaySignTexture(text) {
  return canvasTexture(512, 160, (ctx, w, h) => {
    ctx.fillStyle = '#0f5132';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#e6f0e8';
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, w - 16, h - 16);
    ctx.fillStyle = '#eef5ee';
    ctx.font = 'bold 46px "Segoe UI", Arial, sans-serif';
    ctx.fillText(text, 32, 74);
    ctx.font = '30px "Segoe UI", Arial, sans-serif';
    ctx.fillText('↑  2 km     →  CITY', 32, 124);
  }, { repeat: false });
}

function makeGlowTexture(inner, outer) {
  return canvasTexture(128, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const g = ctx.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    g.addColorStop(0, inner);
    g.addColorStop(0.55, inner.replace(/[\d.]+\)$/, '0.28)'));
    g.addColorStop(1, outer);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }, { srgb: true, repeat: false });
}

function makeHeadlightBeamTexture() {
  return canvasTexture(64, 128, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(210,230,255,0.75)');
    g.addColorStop(0.5, 'rgba(190,220,255,0.22)');
    g.addColorStop(1, 'rgba(180,210,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }, { srgb: true, repeat: false });
}

// ---------------------------------------------------------------------------
// Default demo circuit (closed Catmull-Rom loop, ~1 km)
// ---------------------------------------------------------------------------
export function createDemoPath() {
  const pts = [
    [0, 0], [120, 0], [210, -40], [260, -120], [250, -220], [170, -280],
    [60, -270], [-40, -300], [-140, -290], [-220, -210], [-230, -90],
    [-170, -10], [-80, 40],
  ].map(([x, z]) => new THREE.Vector3(x, 0, z));
  const curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.5);
  const length = curve.getLength();
  const n = Math.round(length / 4);
  const raw = curve.getSpacedPoints(n);
  const samples = [];
  let s = 0;
  for (let i = 0; i < n; i++) {
    const p = raw[i];
    const prev = raw[(i - 1 + n) % n];
    const next = raw[(i + 1) % n];
    const tx0 = next.x - prev.x;
    const tz0 = next.z - prev.z;
    const tl = Math.hypot(tx0, tz0) || 1;
    const tx = tx0 / tl;
    const tz = tz0 / tl;
    if (i > 0) s += Math.hypot(p.x - raw[i - 1].x, p.z - raw[i - 1].z);
    samples.push({ x: p.x, y: 0, z: p.z, tx, tz, rx: -tz, rz: tx, s, curvature: 0 });
  }
  for (let i = 0; i < n; i++) {
    const a = samples[(i - 2 + n) % n];
    const b = samples[(i + 2) % n];
    const cross = a.tx * b.tz - a.tz * b.tx;
    samples[i].curvature = cross / 16;
  }
  return { samples, length: s, halfWidth: 7.5 };
}

// ---------------------------------------------------------------------------
// Ribbon geometry helpers
// ---------------------------------------------------------------------------
function buildRibbon(path, aOff, bOff, yLift, metresPerTile) {
  const { samples, length } = path;
  const n = samples.length;
  const pos = new Float32Array((n + 1) * 6);
  const uv = new Float32Array((n + 1) * 4);
  const idx = [];
  for (let k = 0; k <= n; k++) {
    const s = samples[k % n];
    const y = s.y + yLift;
    pos.set([s.x + s.rx * aOff, y, s.z + s.rz * aOff, s.x + s.rx * bOff, y, s.z + s.rz * bOff], k * 6);
    const v = (k === n ? length : s.s) / metresPerTile;
    uv.set([0, v, 1, v], k * 4);
    if (k < n) {
      const i = k * 2;
      idx.push(i, i + 2, i + 1, i + 1, i + 2, i + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function buildVerticalRibbon(path, off, yLow, yHigh, tileM) {
  const { samples, length } = path;
  const n = samples.length;
  const pos = new Float32Array((n + 1) * 6);
  const uv = new Float32Array((n + 1) * 4);
  const idx = [];
  for (let k = 0; k <= n; k++) {
    const s = samples[k % n];
    const x = s.x + s.rx * off;
    const z = s.z + s.rz * off;
    pos.set([x, s.y + yLow, z, x, s.y + yHigh, z], k * 6);
    const u = (k === n ? length : s.s) / tileM;
    uv.set([u, 0, u, 1], k * 4);
    if (k < n) {
      const i = k * 2;
      idx.push(i, i + 2, i + 1, i + 1, i + 2, i + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** Extrudes a 2D cross-section profile (lateral offset, height) along the path. */
function extrudeProfile(path, profile, centreOffset, tileM) {
  const { samples, length } = path;
  const n = samples.length;
  const m = profile.length;
  const pos = new Float32Array((n + 1) * m * 3);
  const uv = new Float32Array((n + 1) * m * 2);
  const idx = [];
  const uScale = [];
  let acc = 0;
  for (let j = 0; j < m; j++) {
    if (j > 0) acc += Math.hypot(profile[j][0] - profile[j - 1][0], profile[j][1] - profile[j - 1][1]);
    uScale.push(acc);
  }
  for (let k = 0; k <= n; k++) {
    const s = samples[k % n];
    const v = (k === n ? length : s.s) / tileM;
    for (let j = 0; j < m; j++) {
      const [lo, hi] = profile[j];
      const lat = centreOffset + lo;
      pos.set([s.x + s.rx * lat, s.y + hi, s.z + s.rz * lat], (k * m + j) * 3);
      uv.set([uScale[j], v], (k * m + j) * 2);
    }
    if (k < n) {
      for (let j = 0; j < m - 1; j++) {
        const a = k * m + j;
        const b = a + 1;
        const c = a + m;
        const d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function buildingGeometry(w, h, d, tileW, tileH) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(0, h / 2, 0);
  const uv = g.getAttribute('uv');
  const uSpan = [d, d, w, w, w, w];
  for (let f = 0; f < 6; f++) {
    const uRepeat = Math.max(1, Math.round(uSpan[f] / tileW));
    const vRepeat = f === 2 || f === 3 ? 1 : Math.max(1, Math.round(h / tileH));
    for (let i = 0; i < 4; i++) {
      const idx = f * 4 + i;
      uv.setXY(idx, uv.getX(idx) * uRepeat, uv.getY(idx) * vRepeat);
    }
  }
  return g;
}

// ---------------------------------------------------------------------------
// Sky + environment
// ---------------------------------------------------------------------------
function makeSkyTexture(theme, rng) {
  return canvasTexture(1024, 512, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, theme.sky[0]);
    g.addColorStop(0.36, theme.sky[1]);
    g.addColorStop(0.5, theme.sky[2]);
    g.addColorStop(0.56, theme.sky[3]);
    g.addColorStop(1, theme.sky[3]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    // overcast cloud masses
    for (let i = 0; i < 90; i++) {
      const x = rng() * w;
      const y = rng() * h * 0.48;
      const r = 30 + rng() * 130;
      const cg = ctx.createRadialGradient(x, y, 1, x, y, r);
      const lightC = rng() > 0.5 ? 'rgba(86,92,128,0.16)' : 'rgba(30,32,52,0.22)';
      cg.addColorStop(0, lightC);
      cg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = cg;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // dim warm city glow along the horizon
    for (let i = 0; i < 34; i++) {
      const x = rng() * w;
      const r = 30 + rng() * 90;
      const cg = ctx.createRadialGradient(x, h * 0.5, 2, x, h * 0.5, r);
      cg.addColorStop(0, rng() > 0.55 ? 'rgba(255,170,90,0.34)' : 'rgba(120,150,220,0.24)');
      cg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = cg;
      ctx.fillRect(x - r, h * 0.5 - r, r * 2, r * 2);
    }
  }, { srgb: true, repeat: false });
}

// ---------------------------------------------------------------------------
// Main entry
// ---------------------------------------------------------------------------
export function buildMap(scene, mapId = 'downtown', options = {}) {
  const id = MAPS[mapId] ? mapId : 'downtown';
  const theme = MAPS[id];
  const rng = makeRng(id.split('').reduce((a, c) => a + c.charCodeAt(0), 1337));
  const path = options.path || createDemoPath();
  const halfW = options.halfWidth ?? path.halfWidth ?? 7.5;
  const renderer = options.renderer || null;

  // Clean previous map
  const prev = scene.userData.__activeMap;
  if (prev && typeof prev.dispose === 'function') prev.dispose();

  const group = new THREE.Group();
  group.name = `Map_${id}`;
  const disposables = [];
  const track_ = (d) => { disposables.push(d); return d; };

  // --- Sky, fog, reflection environment --------------------------------
  const skyTex = track_(makeSkyTexture(theme, rng));
  skyTex.mapping = THREE.EquirectangularReflectionMapping;
  scene.background = skyTex;
  scene.fog = new THREE.FogExp2(theme.fog, theme.fogDensity);
  if (renderer) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromEquirectangular(skyTex).texture;
    scene.environmentIntensity = 0.7;
    pmrem.dispose();
  }

  // --- Lights ------------------------------------------------------------
  const hemi = new THREE.HemisphereLight(theme.hemi[0], theme.hemi[1], theme.hemi[2]);
  group.add(hemi);
  const moon = new THREE.DirectionalLight(theme.moon, 1.1);
  moon.position.set(-120, 200, -90);
  group.add(moon);

  // --- Ground ------------------------------------------------------------
  const ground = new THREE.Mesh(
    track_(new THREE.PlaneGeometry(2400, 2400)),
    track_(new THREE.MeshStandardMaterial({ color: theme.ground, roughness: 1, metalness: 0 })),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.06;
  group.add(ground);

  // --- Road: wet asphalt PBR ----------------------------------------------
  const roadMaps = makeAsphaltTextures(theme, rng);
  for (const key of ['map', 'roughnessMap', 'bumpMap']) {
    track_(roadMaps[key]);
    roadMaps[key].anisotropy = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 4;
  }
  const roadMat = track_(new THREE.MeshStandardMaterial({
    map: roadMaps.map,
    roughnessMap: roadMaps.roughnessMap,
    bumpMap: roadMaps.bumpMap,
    bumpScale: 0.035,
    roughness: 1,
    metalness: 0.06,
    color: 0xd4d8e0,
    envMapIntensity: 1.0,
  }));
  const road = new THREE.Mesh(track_(buildRibbon(path, -halfW, halfW, 0.02, TILE_M)), roadMat);
  road.receiveShadow = true;
  group.add(road);

  // --- Kerbs (dirty red/white) -------------------------------------------
  const kerbTex = track_(makeKerbTexture(rng));
  kerbTex.repeat.set(1, 1);
  const kerbMat = track_(new THREE.MeshStandardMaterial({ map: kerbTex, roughness: 0.82, metalness: 0.04 }));
  for (const side of [-1, 1]) {
    const inner = (halfW - 0.12) * side;
    const outer = (halfW + 0.6) * side;
    const geo = buildRibbon(path, Math.min(inner, outer), Math.max(inner, outer), 0.05, 1.6);
    group.add(new THREE.Mesh(track_(geo), kerbMat));
  }

  // --- Concrete median barrier (jersey profile, centre of road) -----------
  const concreteTex = track_(makeConcreteTexture(rng));
  concreteTex.repeat.set(0.5, 1);
  const concreteMat = track_(new THREE.MeshStandardMaterial({ map: concreteTex, roughness: 0.86, metalness: 0.02 }));
  const jersey = [
    [-0.34, 0], [-0.34, 0.16], [-0.13, 0.42], [-0.1, 0.74],
    [0.1, 0.74], [0.13, 0.42], [0.34, 0.16], [0.34, 0],
  ];
  group.add(new THREE.Mesh(track_(extrudeProfile(path, jersey, 0, 4)), concreteMat));

  // --- Guardrails (dull metal) + posts -----------------------------------
  const railOffset = halfW + 1.25;
  const grimeTex = track_(makeGrimeTexture(rng));
  const railMat = track_(new THREE.MeshStandardMaterial({
    color: theme.rail,
    metalness: 0.8,
    roughness: 0.4,
    roughnessMap: grimeTex,
    bumpMap: grimeTex,
    bumpScale: 0.008,
    envMapIntensity: 0.9,
  }));
  for (const side of [-1, 1]) {
    for (const [y0, y1] of [[0.46, 0.7], [0.74, 0.98]]) {
      group.add(new THREE.Mesh(track_(buildVerticalRibbon(path, side * railOffset, y0, y1, 6)), railMat));
    }
  }
  const postSites = [];
  for (let s = 0; s < path.length; s += 8) {
    const sm = path.samples[Math.min(path.samples.length - 1, Math.floor(s / (path.length / path.samples.length)))];
    for (const side of [-1, 1]) {
      postSites.push({
        x: sm.x + sm.rx * side * (railOffset + 0.12),
        y: sm.y,
        z: sm.z + sm.rz * side * (railOffset + 0.12),
        yaw: Math.atan2(sm.tx, sm.tz),
      });
    }
  }
  const dummy = new THREE.Object3D();
  const postGeo = track_(new THREE.BoxGeometry(0.12, 1.1, 0.12));
  postGeo.translate(0, 0.55, 0);
  const posts = new THREE.InstancedMesh(postGeo, track_(new THREE.MeshStandardMaterial({ color: 0x4c525c, metalness: 0.7, roughness: 0.55 })), postSites.length);
  postSites.forEach((p, i) => {
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(0, p.yaw, 0);
    dummy.updateMatrix();
    posts.setMatrixAt(i, dummy.matrix);
  });
  posts.instanceMatrix.needsUpdate = true;
  group.add(posts);

  // --- Chain-link fence behind the guardrail -----------------------------
  const fenceTex = track_(makeChainLinkTexture());
  fenceTex.repeat.set(1, 1);
  const fenceMat = track_(new THREE.MeshStandardMaterial({
    map: fenceTex,
    alphaMap: fenceTex,
    transparent: true,
    alphaTest: 0.28,
    side: THREE.DoubleSide,
    color: 0x9aa2ac,
    metalness: 0.5,
    roughness: 0.6,
    depthWrite: false,
  }));
  const fenceOffset = railOffset + 0.9;
  const fenceGeo = track_(buildVerticalRibbon(path, fenceOffset, 0, 2.6, 2.6));
  const fenceGeoR = track_(buildVerticalRibbon(path, -fenceOffset, 0, 2.6, 2.6));
  group.add(new THREE.Mesh(fenceGeo, fenceMat));
  group.add(new THREE.Mesh(fenceGeoR, fenceMat));
  const fencePostSites = [];
  for (let s = 0; s < path.length; s += 12) {
    const sm = path.samples[Math.min(path.samples.length - 1, Math.floor(s / (path.length / path.samples.length)))];
    for (const side of [-1, 1]) {
      fencePostSites.push({
        x: sm.x + sm.rx * side * fenceOffset,
        y: sm.y,
        z: sm.z + sm.rz * side * fenceOffset,
        yaw: Math.atan2(sm.tx, sm.tz),
      });
    }
  }
  const fencePostGeo = track_(new THREE.CylinderGeometry(0.05, 0.05, 2.7, 6));
  fencePostGeo.translate(0, 1.35, 0);
  const fencePosts = new THREE.InstancedMesh(fencePostGeo, track_(new THREE.MeshStandardMaterial({ color: 0x59606a, metalness: 0.6, roughness: 0.5 })), fencePostSites.length);
  fencePostSites.forEach((p, i) => {
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(0, p.yaw, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    fencePosts.setMatrixAt(i, dummy.matrix);
  });
  fencePosts.instanceMatrix.needsUpdate = true;
  group.add(fencePosts);

  // --- Chevron boards only at corners ------------------------------------
  const chevronTex = track_(makeChevronTexture());
  const chevronMat = track_(new THREE.MeshStandardMaterial({
    map: chevronTex,
    emissiveMap: chevronTex,
    emissive: 0xffffff,
    emissiveIntensity: 0.32,
    roughness: 0.6,
    side: THREE.DoubleSide,
  }));
  const chevronSites = [];
  for (let i = 0; i < path.samples.length; i += 6) {
    const sm = path.samples[i];
    if (Math.abs(sm.curvature) < 0.004) continue;
    const outer = sm.curvature > 0 ? -1 : 1;
    const off = outer * (railOffset + 0.55);
    chevronSites.push({
      x: sm.x + sm.rx * off,
      y: sm.y + 1.55,
      z: sm.z + sm.rz * off,
      lx: sm.x, lz: sm.z,
      yaw: Math.atan2(sm.tx, sm.tz),
    });
  }
  if (chevronSites.length) {
    const chevGeo = track_(new THREE.PlaneGeometry(1.5, 0.72));
    const chevrons = new THREE.InstancedMesh(chevGeo, chevronMat, chevronSites.length);
    chevronSites.forEach((c, i) => {
      dummy.position.set(c.x, c.y, c.z);
      dummy.lookAt(c.lx, c.y, c.lz);
      dummy.updateMatrix();
      chevrons.setMatrixAt(i, dummy.matrix);
    });
    chevrons.instanceMatrix.needsUpdate = true;
    group.add(chevrons);
  }

  // --- Buildings with small dense windows --------------------------------
  const windowTextures = [0, 1, 2].map((k) => track_(makeWindowTexture(k, rng)));
  for (const t of windowTextures) {
    t.anisotropy = 4;
  }
  const buckets = [[], [], []];
  const farBuckets = [[], [], []];
  const billboardSites = [];
  const antennaSites = [];
  const beaconSites = [];
  const billboardTexts = [['NITRO', '#ff6a3d'], ['AERO', '#5ea8ff'], ['KAIJU', '#c9d14a'], ['FM 98.7', '#ff4d8d']];

  const clearOfTrack = (x, z, radius) => {
    for (let i = 0; i < path.samples.length; i += 4) {
      const p = path.samples[i];
      const dx = p.x - x;
      const dz = p.z - z;
      if (dx * dx + dz * dz < radius * radius) return false;
    }
    return true;
  };

  const addBuilding = (x, z, w, h, d, yaw, faceX, faceZ, far) => {
    const bucket = Math.floor(rng() * 3);
    const geo = buildingGeometry(w, h, d, 20, 52);
    geo.applyMatrix4(new THREE.Matrix4().makeRotationY(yaw).setPosition(x, 0, z));
    (far ? farBuckets : buckets)[bucket].push(track_(geo));

    // setback: smaller upper tier on part of the buildings
    if (rng() < theme.buildings.setback && !far) {
      const upH = h * (0.25 + rng() * 0.3);
      const up = buildingGeometry(w * 0.62, upH, d * 0.62, 20, 52);
      up.applyMatrix4(new THREE.Matrix4().makeRotationY(yaw).setPosition(x, h, z));
      buckets[bucket].push(track_(up));
      if (rng() < 0.6) {
        const mastH = 6 + rng() * 10;
        antennaSites.push({ x, y: h + upH + mastH / 2, z, h: mastH });
        if (rng() < 0.7) beaconSites.push({ x, y: h + upH + mastH + 0.2, z });
      } else if (rng() < 0.5) {
        beaconSites.push({ x, y: h + upH + 0.3, z });
      }
    } else if (rng() < 0.35) {
      antennaSites.push({ x, y: h + 2.5, z, h: 5 + rng() * 4 });
      beaconSites.push({ x, y: h + 5.2, z });
    }
    if (!far && rng() < 0.42 && billboardSites.length < 30) {
      const len = Math.hypot(faceX, faceZ) || 1;
      const dx = faceX / len;
      const dz = faceZ / len;
      const half = Math.abs(dx * Math.cos(yaw) - dz * Math.sin(yaw)) * (w / 2) + Math.abs(dx * Math.sin(yaw) + dz * Math.cos(yaw)) * (d / 2);
      billboardSites.push({
        x: x + dx * (half + 0.2),
        y: 6 + rng() * Math.min(16, h * 0.5),
        z: z + dz * (half + 0.2),
        yaw: Math.atan2(dx, dz),
        kind: Math.floor(rng() * billboardTexts.length),
      });
    }
  };

  const spacing = Math.max(10, path.length / theme.buildings.near);
  const sl = path.samples.length;
  for (let s = 0; s < path.length; s += spacing) {
    const idx = Math.floor(s / (path.length / sl)) % sl;
    const sm = path.samples[idx];
    for (const side of [-1, 1]) {
      if (rng() < 0.25) continue;
      const w = 12 + rng() * 16;
      const d = 12 + rng() * 14;
      const dist = halfW + 20 + rng() * 24 + Math.max(w, d) * 0.5;
      const x = sm.x + sm.rx * side * dist;
      const z = sm.z + sm.rz * side * dist;
      if (!clearOfTrack(x, z, 16 + Math.max(w, d) * 0.7)) continue;
      const h = theme.buildings.minH + rng() * (theme.buildings.maxH - theme.buildings.minH);
      addBuilding(x, z, w, h, d, rng() * Math.PI, sm.x - x, sm.z - z, false);
    }
  }
  // distant skyline
  const xs = path.samples.map((p) => p.x);
  const zs = path.samples.map((p) => p.z);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minZ = Math.min(...zs);
  const maxZ = Math.max(...zs);
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  for (let i = 0; i < theme.buildings.far; i++) {
    const ang = rng() * Math.PI * 2;
    const rx = (maxX - minX) / 2 + 120 + rng() * 320;
    const rz = (maxZ - minZ) / 2 + 120 + rng() * 320;
    const x = cx + Math.cos(ang) * rx;
    const z = cz + Math.sin(ang) * rz;
    if (!clearOfTrack(x, z, 80)) continue;
    addBuilding(x, z, 18 + rng() * 20, 34 + rng() * (theme.buildings.maxH + 30), 18 + rng() * 20, rng() * Math.PI, 0, 0, true);
  }

  const buildingMats = windowTextures.map((tex) => track_(new THREE.MeshStandardMaterial({
    map: tex,
    emissiveMap: tex,
    emissive: 0xffffff,
    emissiveIntensity: 0.4,
    color: 0x70798a,
    roughness: 0.86,
    metalness: 0.1,
  })));
  const skylineMats = windowTextures.map((tex) => track_(new THREE.MeshBasicMaterial({ map: tex, color: 0x5c6478, fog: true })));
  [[buckets, buildingMats], [farBuckets, skylineMats]].forEach(([lists, mats]) => {
    lists.forEach((geos, i) => {
      if (!geos.length) return;
      const merged = mergeGeometries(geos, false);
      geos.forEach((g) => g.dispose());
      if (!merged) return;
      const mesh = new THREE.Mesh(track_(merged), mats[i]);
      mesh.frustumCulled = false;
      group.add(mesh);
    });
  });

  // Rooftop antennas + red beacons
  if (antennaSites.length) {
    const aGeo = track_(new THREE.CylinderGeometry(0.12, 0.22, 1, 5));
    const antennas = new THREE.InstancedMesh(aGeo, track_(new THREE.MeshStandardMaterial({ color: 0x2c3039, metalness: 0.7, roughness: 0.5 })), antennaSites.length);
    antennaSites.forEach((a, i) => {
      dummy.position.set(a.x, a.y, a.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, a.h, 1);
      dummy.updateMatrix();
      antennas.setMatrixAt(i, dummy.matrix);
    });
    antennas.instanceMatrix.needsUpdate = true;
    group.add(antennas);
  }
  if (beaconSites.length) {
    const bGeo = track_(new THREE.SphereGeometry(0.34, 6, 6));
    const beaconMat = track_(new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff2a1a).multiplyScalar(2.4), fog: false }));
    const beacons = new THREE.InstancedMesh(bGeo, beaconMat, beaconSites.length);
    beaconSites.forEach((b, i) => {
      dummy.position.set(b.x, b.y, b.z);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      beacons.setMatrixAt(i, dummy.matrix);
    });
    beacons.instanceMatrix.needsUpdate = true;
    group.add(beacons);
  }

  // --- Billboards (dim adverts) --------------------------------------------
  const billTex = billboardTexts.map(([t, c]) => track_(makeBillboardTexture(t, c, rng)));
  const billGeo = track_(new THREE.PlaneGeometry(7.4, 3.7));
  const billMats = billTex.map((tex) => track_(new THREE.MeshStandardMaterial({
    map: tex,
    emissiveMap: tex,
    emissive: 0xffffff,
    emissiveIntensity: 0.45,
    roughness: 0.5,
    side: THREE.DoubleSide,
  })));
  const billboardMeshes = billboardTexts.map(() => []);
  billboardSites.forEach((p) => billboardMeshes[p.kind].push(p));
  billboardMeshes.forEach((sites, k) => {
    if (!sites.length) return;
    const mesh = new THREE.InstancedMesh(billGeo, billMats[k], sites.length);
    sites.forEach((p, i) => {
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  });

  // --- Trees behind the fence ----------------------------------------------
  if (theme.trees > 0) {
    const treeSites = [];
    for (let s = 0; s < path.length; s += Math.max(6, path.length / theme.trees)) {
      const idx = Math.floor(s / (path.length / sl)) % sl;
      const sm = path.samples[idx];
      for (const side of [-1, 1]) {
        if (rng() < 0.35) continue;
        const off = side * (fenceOffset + 2 + rng() * 8);
        treeSites.push({ x: sm.x + sm.rx * off, y: sm.y, z: sm.z + sm.rz * off, s: 0.75 + rng() * 0.6 });
      }
    }
    const trunkGeo = track_(new THREE.CylinderGeometry(0.14, 0.22, 2.4, 5));
    trunkGeo.translate(0, 1.2, 0);
    const trunks = new THREE.InstancedMesh(trunkGeo, track_(new THREE.MeshStandardMaterial({ color: 0x2a2018, roughness: 1 })), treeSites.length);
    let foliageGeo;
    if (theme.treeKind === 'palm') foliageGeo = new THREE.SphereGeometry(1.7, 6, 4);
    else if (theme.treeKind === 'pine') foliageGeo = new THREE.ConeGeometry(1.5, 4.6, 6);
    else if (theme.treeKind === 'scrub') foliageGeo = new THREE.IcosahedronGeometry(1.0, 0);
    else foliageGeo = new THREE.IcosahedronGeometry(1.7, 1);
    track_(foliageGeo);
    const fMat = track_(new THREE.MeshStandardMaterial({ color: theme.treeKind === 'scrub' ? 0x3a3524 : 0x16281a, roughness: 0.95 }));
    const foliage = new THREE.InstancedMesh(foliageGeo, fMat, treeSites.length);
    treeSites.forEach((t, i) => {
      dummy.position.set(t.x, t.y, t.z);
      dummy.rotation.set(0, rng() * Math.PI, 0);
      dummy.scale.setScalar(t.s);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      const lift = theme.treeKind === 'pine' ? 3.0 : theme.treeKind === 'palm' ? 2.8 : theme.treeKind === 'scrub' ? 0.8 : 2.6;
      dummy.position.y += lift * t.s;
      dummy.updateMatrix();
      foliage.setMatrixAt(i, dummy.matrix);
    });
    trunks.instanceMatrix.needsUpdate = true;
    foliage.instanceMatrix.needsUpdate = true;
    group.add(trunks, foliage);
  }

  // --- Streetlights ----------------------------------------------------------
  const lampSites = [];
  for (let s = 18; s < path.length; s += 42) {
    const idx = Math.floor(s / (path.length / sl)) % sl;
    const sm = path.samples[idx];
    for (const side of [-1, 1]) {
      const off = side * (railOffset + 0.75);
      lampSites.push({
        x: sm.x + sm.rx * off,
        y: sm.y,
        z: sm.z + sm.rz * off,
        yaw: Math.atan2(-sm.rx * -side, -sm.rz * -side) + Math.PI,
        side,
        rx: sm.rx,
        rz: sm.rz,
      });
    }
  }
  const poleGeo = track_(new THREE.CylinderGeometry(0.09, 0.14, 8, 6));
  poleGeo.translate(0, 4, 0);
  const armGeo = track_(new THREE.BoxGeometry(2.4, 0.1, 0.1));
  armGeo.translate(1.1, 7.85, 0);
  const headGeo = track_(new THREE.BoxGeometry(0.7, 0.1, 0.3));
  headGeo.translate(2.1, 7.74, 0);
  const poleMat = track_(new THREE.MeshStandardMaterial({ color: 0x2a2e35, metalness: 0.6, roughness: 0.5 }));
  const bulbMat = track_(new THREE.MeshBasicMaterial({ color: new THREE.Color(theme.lamps).multiplyScalar(2.6), fog: false }));
  const poles = new THREE.InstancedMesh(poleGeo, poleMat, lampSites.length);
  const arms = new THREE.InstancedMesh(armGeo, poleMat, lampSites.length);
  const heads = new THREE.InstancedMesh(headGeo, bulbMat, lampSites.length);
  const lampHeads = [];
  lampSites.forEach((l, i) => {
    const yaw = Math.atan2(-l.rx * l.side, -l.rz * l.side);
    dummy.position.set(l.x, l.y, l.z);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    poles.setMatrixAt(i, dummy.matrix);
    arms.setMatrixAt(i, dummy.matrix);
    heads.setMatrixAt(i, dummy.matrix);
    const dx = Math.cos(yaw);
    const dz = -Math.sin(yaw);
    lampHeads.push(new THREE.Vector3(l.x + dx * 2.1, l.y + 7.4, l.z + dz * 2.1));
  });
  for (const m of [poles, arms, heads]) {
    m.instanceMatrix.needsUpdate = true;
    group.add(m);
  }
  const lampGlowTex = track_(makeGlowTexture('rgba(255,190,120,0.9)', 'rgba(255,170,90,0)'));
  const glowGeo = track_(new THREE.PlaneGeometry(2.6, 2.6));
  const glowMat = track_(new THREE.MeshBasicMaterial({ map: lampGlowTex, color: new THREE.Color(theme.lamps), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  const glows = new THREE.InstancedMesh(glowGeo, glowMat, lampHeads.length);
  lampHeads.forEach((p, i) => {
    dummy.position.copy(p);
    dummy.position.y -= 0.12;
    dummy.rotation.set(-Math.PI / 2, 0, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    glows.setMatrixAt(i, dummy.matrix);
  });
  glows.instanceMatrix.needsUpdate = true;
  group.add(glows);

  // pool of amber point lights re-assigned to the nearest lamps
  const LIGHT_POOL = 4;
  const lights = [];
  for (let i = 0; i < LIGHT_POOL; i++) {
    const l = new THREE.PointLight(theme.lamps, 0, 38, 1.7);
    group.add(l);
    lights.push(l);
  }

  // --- Overpass with green highway sign -------------------------------------
  for (const frac of [0.16, 0.58]) {
    const idx = Math.floor(frac * path.length / (path.length / sl)) % sl;
    const sm = path.samples[idx];
    const yaw = Math.atan2(sm.tx, sm.tz);
    const bridge = new THREE.Group();
    bridge.position.set(sm.x, sm.y, sm.z);
    bridge.rotation.y = yaw;
    const span = (halfW + 12) * 2;
    const deckMat = track_(new THREE.MeshStandardMaterial({ color: 0x3c4350, roughness: 0.85, metalness: 0.1 }));
    const deck = new THREE.Mesh(track_(new THREE.BoxGeometry(span, 1.4, 9)), deckMat);
    deck.position.y = 8.4;
    bridge.add(deck);
    const railM = track_(new THREE.MeshStandardMaterial({ color: 0x555d6a, roughness: 0.5, metalness: 0.7 }));
    for (const dz of [-4.4, 4.4]) {
      const rail = new THREE.Mesh(track_(new THREE.BoxGeometry(span, 1.1, 0.25)), railM);
      rail.position.set(0, 9.6, dz);
      bridge.add(rail);
    }
    for (const side of [-1, 1]) {
      const pillar = new THREE.Mesh(track_(new THREE.BoxGeometry(1.5, 7.7, 7)), deckMat);
      pillar.position.set(side * (halfW + 7), 3.85, 0);
      bridge.add(pillar);
    }
    const signTex = track_(makeHighwaySignTexture(theme.overpassText));
    const signMat = track_(new THREE.MeshStandardMaterial({ map: signTex, emissiveMap: signTex, emissive: 0xffffff, emissiveIntensity: 0.55, roughness: 0.6 }));
    const sign = new THREE.Mesh(track_(new THREE.PlaneGeometry(9.5, 3)), signMat);
    sign.position.set(0, 7.3, 4.85);
    sign.rotation.y = Math.PI;
    bridge.add(sign);
    const underLight = new THREE.Mesh(
      track_(new THREE.BoxGeometry(span * 0.5, 0.08, 0.3)),
      track_(new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffd6a0).multiplyScalar(2.2), fog: false })),
    );
    underLight.position.set(0, 7.66, 0);
    bridge.add(underLight);
    group.add(bridge);
  }

  scene.add(group);

  const mapApi = {
    id,
    theme,
    group,
    path,
    update(target) {
      const nearest = [];
      for (let i = 0; i < lampHeads.length; i++) {
        const p = lampHeads[i];
        const d = (p.x - target.x) * (p.x - target.x) + (p.z - target.z) * (p.z - target.z);
        if (nearest.length < LIGHT_POOL) nearest.push({ i, d }), nearest.sort((a, b) => a.d - b.d);
        else if (d < nearest[LIGHT_POOL - 1].d) {
          nearest[LIGHT_POOL - 1] = { i, d };
          nearest.sort((a, b) => a.d - b.d);
        }
      }
      lights.forEach((l, k) => {
        const hit = nearest[k];
        if (!hit) { l.intensity = 0; return; }
        l.position.copy(lampHeads[hit.i]);
        l.intensity = 120;
      });
    },
    dispose() {
      scene.remove(group);
      group.traverse((o) => {
        if (o.isMesh || o.isInstancedMesh) {
          if (o.geometry) o.geometry.dispose();
        }
      });
      for (const d of disposables) {
        if (d && typeof d.dispose === 'function') d.dispose();
      }
      if (scene.userData.__activeMap === mapApi) scene.userData.__activeMap = null;
    },
  };
  scene.userData.__activeMap = mapApi;
  return mapApi;
}

// ---------------------------------------------------------------------------
// Post-processing: soft bloom on the brightest lights only
// ---------------------------------------------------------------------------
export function createPostFX(renderer, scene, camera, overrides = {}) {
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const s = { ...BLOOM_SETTINGS, ...overrides };
  const bloom = new UnrealBloomPass(new THREE.Vector2(renderer.domElement.width * 0.5, renderer.domElement.height * 0.5), s.strength, s.radius, s.threshold);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  return { composer, bloom, setSize(w, h) { composer.setSize(w, h); }, render(dt) { composer.render(dt); } };
}

// ---------------------------------------------------------------------------
// Hero car: clearcoat body, tail-light bar washing the wet road, headlight
// beams, thin blue underglow.
// ---------------------------------------------------------------------------
export function createHeroCar({ color = 0x8c1822 } = {}) {
  const group = new THREE.Group();
  group.name = 'HeroCar';
  const disposables = [];
  const own = (d) => { disposables.push(d); return d; };

  // Body shell from a side silhouette
  const shape = new THREE.Shape();
  const pts = [
    [-2.15, 0.16], [-2.18, 0.5], [-1.92, 0.66], [-1.1, 0.74], [-0.55, 1.1],
    [0.55, 1.14], [1.2, 0.8], [2.02, 0.64], [2.18, 0.42], [2.12, 0.16],
  ];
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
  shape.closePath();
  const bodyGeo = own(new THREE.ExtrudeGeometry(shape, {
    depth: 1.86,
    bevelEnabled: true,
    bevelThickness: 0.09,
    bevelSize: 0.09,
    bevelSegments: 3,
  }));
  bodyGeo.translate(0, 0, -0.93);
  bodyGeo.rotateY(-Math.PI / 2);
  const paint = own(new THREE.MeshPhysicalMaterial({
    color,
    metalness: 0.62,
    roughness: 0.28,
    clearcoat: 1,
    clearcoatRoughness: 0.05,
    envMapIntensity: 1.5,
  }));
  const body = new THREE.Mesh(bodyGeo, paint);
  group.add(body);

  // Glass canopy
  const glassGeo = own(new THREE.BoxGeometry(1.56, 0.34, 1.5));
  const glass = new THREE.Mesh(glassGeo, own(new THREE.MeshPhysicalMaterial({
    color: 0x0a0e14, metalness: 0.4, roughness: 0.08, clearcoat: 1, transparent: true, opacity: 0.88,
  })));
  glass.position.set(0, 1.0, -0.05);
  glass.rotation.x = -0.06;
  group.add(glass);

  // Wheels
  const wheelGeo = own(new THREE.CylinderGeometry(0.37, 0.37, 0.3, 16));
  wheelGeo.rotateZ(Math.PI / 2);
  const rubber = own(new THREE.MeshStandardMaterial({ color: 0x0b0b0d, roughness: 0.92 }));
  const rimMat = own(new THREE.MeshStandardMaterial({ color: 0x9aa0aa, metalness: 0.9, roughness: 0.3 }));
  const wheelPos = [[-0.92, 0.37, 1.32], [0.92, 0.37, 1.32], [-0.92, 0.37, -1.28], [0.92, 0.37, -1.28]];
  const wheels = [];
  for (const [x, y, z] of wheelPos) {
    const w = new THREE.Mesh(wheelGeo, rubber);
    w.position.set(x, y, z);
    const rim = new THREE.Mesh(own(new THREE.CylinderGeometry(0.22, 0.22, 0.32, 8)), rimMat);
    rim.rotation.x = Math.PI / 2;
    w.add(rim);
    group.add(w);
    wheels.push(w);
  }

  // Tail-light bar + red spill light + road decal
  const tailMat = own(new THREE.MeshStandardMaterial({ color: 0x220307, emissive: 0xff1626, emissiveIntensity: 2.1, roughness: 0.3 }));
  const tail = new THREE.Mesh(own(new THREE.BoxGeometry(1.7, 0.1, 0.08)), tailMat);
  tail.position.set(0, 0.64, -2.17);
  group.add(tail);
  const tailLight = new THREE.PointLight(0xff1e2e, 3, 9, 2);
  tailLight.position.set(0, 0.62, -2.7);
  group.add(tailLight);
  const glow = (tex, color, w, h, op) => {
    const m = new THREE.Mesh(
      own(new THREE.PlaneGeometry(w, h)),
      own(new THREE.MeshBasicMaterial({ map: tex, color, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })),
    );
    m.rotation.x = -Math.PI / 2;
    return m;
  };
  const redGlowTex = own(makeGlowTexture('rgba(255,50,60,0.95)', 'rgba(255,20,40,0)'));
  const tailGlow = glow(redGlowTex, 0xff2a3a, 2.8, 1.8, 0.26);
  tailGlow.position.set(0, 0.03, -3.1);
  group.add(tailGlow);

  // Headlights: two spots + tapered beam cones
  const beamTex = own(makeHeadlightBeamTexture());
  const beamMat = own(new THREE.MeshBasicMaterial({ map: beamTex, transparent: true, opacity: 0.14, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  const beamGeo = own(new THREE.ConeGeometry(1.9, 13, 20, 1, true));
  beamGeo.rotateX(Math.PI / 2);
  beamGeo.translate(0, 0, 6.5);
  for (const sx of [-0.66, 0.66]) {
    const lamp = new THREE.Mesh(own(new THREE.BoxGeometry(0.42, 0.12, 0.08)), own(new THREE.MeshStandardMaterial({ color: 0x10161c, emissive: 0xcfe6ff, emissiveIntensity: 1.8, roughness: 0.2 })));
    lamp.position.set(sx, 0.68, 2.1);
    group.add(lamp);
    const spot = new THREE.SpotLight(0xd6e6ff, 100, 55, 0.46, 0.7, 1.5);
    spot.position.set(sx, 0.68, 2.0);
    spot.target.position.set(sx * 1.4, -1.3, 26);
    group.add(spot, spot.target);
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(sx, 0.6, 2.05);
    beam.rotation.x = 0.04;
    group.add(beam);
  }

  // Underglow: thin blue light + floor glow
  const underLight = new THREE.PointLight(0x2f7dff, 4, 6, 1.8);
  underLight.position.set(0, 0.22, 0);
  group.add(underLight);
  const blueGlowTex = own(makeGlowTexture('rgba(70,140,255,0.9)', 'rgba(40,90,255,0)'));
  const underGlow = glow(blueGlowTex, 0x3f8cff, 2.6, 4.6, 0.5);
  underGlow.position.set(0, 0.025, 0);
  group.add(underGlow);

  return {
    group,
    update({ braking = false, speed = 0, dt = 0 } = {}) {
      tailMat.emissiveIntensity = braking ? 3.8 : 1.9;
      tailLight.intensity = braking ? 13 : 6;
      tailGlow.material.opacity = braking ? 0.42 : 0.26;
      for (const w of wheels) w.rotation.x += speed * dt / 0.37;
    },
    dispose() {
      for (const d of disposables) if (d && typeof d.dispose === 'function') d.dispose();
    },
  };
}
