import * as THREE from 'three';

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tileable value noise on a `period` lattice, smoothstep-interpolated. */
function valueNoise(x: number, y: number, period: number, grid: Float32Array): number {
  const gx = ((x % period) + period) % period;
  const gy = ((y % period) + period) % period;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const fx = gx - x0;
  const fy = gy - y0;
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = grid[y0 * period + x0];
  const b = grid[y0 * period + x1];
  const c = grid[y1 * period + x0];
  const d = grid[y1 * period + x1];
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}

function makeLattice(period: number, seed: number): Float32Array {
  const rnd = mulberry32(seed);
  const grid = new Float32Array(period * period);
  for (let i = 0; i < grid.length; i++) grid[i] = rnd();
  return grid;
}

/** Fractal value noise field over a unit square, seamless at the borders. */
function fbmField(size: number, basePeriod: number, octaves: number, seed: number, persistence = 0.5): Float32Array {
  const out = new Float32Array(size * size);
  let amp = 1;
  let norm = 0;
  let period = basePeriod;
  let s = seed;
  for (let o = 0; o < octaves; o++) {
    const grid = makeLattice(period, s);
    for (let y = 0; y < size; y++) {
      const ny = (y / size) * period;
      for (let x = 0; x < size; x++) {
        out[y * size + x] += amp * valueNoise((x / size) * period, ny, period, grid);
      }
    }
    norm += amp;
    amp *= persistence;
    period *= 2;
    s += 101;
  }
  for (let i = 0; i < out.length; i++) out[i] /= norm;
  return out;
}

function normalFromHeight(height: Float32Array, size: number, strength: number): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const at = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      data[i] = Math.round((-dx / len) * 0.5 * 255 + 127.5);
      data[i + 1] = Math.round((-dy / len) * 0.5 * 255 + 127.5);
      data[i + 2] = Math.round((1 / len) * 0.5 * 255 + 127.5);
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function roughFromField(field: Float32Array, size: number, lo: number, hi: number): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const v = Math.round((lo + (hi - lo) * field[i]) * 255);
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export interface SurfaceTextures {
  asphaltNormal: THREE.DataTexture;
  asphaltRough: THREE.DataTexture;
  concreteNormal: THREE.DataTexture;
  concreteRough: THREE.DataTexture;
  panelNormal: THREE.DataTexture;
  panelRough: THREE.DataTexture;
  facadeNormal: THREE.DataTexture;
  facadeRough: THREE.DataTexture;
  curbNormal: THREE.DataTexture;
}

function asphaltTextures(size: number) {
  const fine = fbmField(size, 64, 2, 11, 0.55);
  const coarse = fbmField(size, 8, 3, 23, 0.5);
  const h = new Float32Array(size * size);
  for (let i = 0; i < h.length; i++) h[i] = fine[i] * 0.78 + coarse[i] * 0.22;
  const rough = new Float32Array(size * size);
  for (let i = 0; i < rough.length; i++) rough[i] = coarse[i] * 0.65 + fine[i] * 0.35;
  return { normal: normalFromHeight(h, size, 9), rough: roughFromField(rough, size, 0.55, 1.0) };
}

function concreteTextures(size: number) {
  const base = fbmField(size, 8, 4, 41, 0.55);
  const grain = fbmField(size, 48, 2, 57, 0.5);
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      // Horizontal formwork seams + pitted aggregate.
      const seam = y % (size / 4) < 3 ? -0.35 : 0;
      h[i] = base[i] * 0.7 + grain[i] * 0.3 + seam;
    }
  }
  const rough = new Float32Array(size * size);
  for (let i = 0; i < rough.length; i++) rough[i] = base[i] * 0.7 + grain[i] * 0.3;
  return { normal: normalFromHeight(h, size, 7), rough: roughFromField(rough, size, 0.6, 1.0) };
}

function panelTextures(size: number) {
  // Gentle orange-peel + fine grain: subtle clearcoat waviness on car panels.
  const wave = fbmField(size, 6, 3, 71, 0.5);
  const grain = fbmField(size, 40, 2, 89, 0.5);
  const h = new Float32Array(size * size);
  for (let i = 0; i < h.length; i++) h[i] = wave[i] * 0.8 + grain[i] * 0.2;
  const rough = new Float32Array(size * size);
  for (let i = 0; i < rough.length; i++) rough[i] = wave[i] * 0.45 + grain[i] * 0.55;
  return { normal: normalFromHeight(h, size, 3.2), rough: roughFromField(rough, size, 0.75, 1.0) };
}

function facadeTextures(size: number) {
  const base = fbmField(size, 12, 3, 103, 0.55);
  const grain = fbmField(size, 48, 2, 131, 0.5);
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      // Concrete cladding panels: shallow seams every 1/8 tile and grain.
      const sx = x % (size / 8) < 2 ? -0.3 : 0;
      const sy = y % (size / 8) < 2 ? -0.3 : 0;
      h[i] = base[i] * 0.6 + grain[i] * 0.4 + sx + sy;
    }
  }
  const rough = new Float32Array(size * size);
  for (let i = 0; i < rough.length; i++) rough[i] = base[i] * 0.7 + grain[i] * 0.3;
  return { normal: normalFromHeight(h, size, 6), rough: roughFromField(rough, size, 0.62, 1.0) };
}

function curbTextures(size: number) {
  const grain = fbmField(size, 40, 3, 151, 0.55);
  return normalFromHeight(grain, size, 5);
}

export function createSurfaceTextures(): SurfaceTextures {
  const asphalt = asphaltTextures(256);
  const concrete = concreteTextures(256);
  const panel = panelTextures(128);
  const facade = facadeTextures(256);
  return {
    asphaltNormal: asphalt.normal,
    asphaltRough: asphalt.rough,
    concreteNormal: concrete.normal,
    concreteRough: concrete.rough,
    panelNormal: panel.normal,
    panelRough: panel.rough,
    facadeNormal: facade.normal,
    facadeRough: facade.rough,
    curbNormal: curbTextures(128),
  };
}
