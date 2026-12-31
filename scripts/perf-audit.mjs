import { chromium } from 'playwright-core';

const exe = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const base = process.env.APP_URL || 'http://127.0.0.1:5173/';
const maps = (process.argv[2] ?? 'rainforest_track,arctic_outpost,alpine_village_track,sunken_dam').split(',');
const quality = process.argv[3] ?? 'medium';
const drive = process.argv[4] !== 'idle';

const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--ignore-gpu-blocklist'] });
const results = [];
for (const map of maps) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.addInitScript(([q, m]) => {
    localStorage.setItem('neon-apex:quality', q);
    localStorage.setItem('neonapex.lobby', JSON.stringify({ carId: 'gt3', trackId: m, mode: 'race', difficulty: 'normal', rubberBand: true }));
  }, [quality, map]);
  const t0 = Date.now();
  await page.goto(base, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 40000 });
  await page.waitForFunction((m) => window.__neonApex.mapVisual?.id === m, map, { timeout: 60000 });
  await page.evaluate((m) => window.__neonApex.preloadMap(m), map).catch(() => {});
  await page.waitForTimeout(900);
  const loadMs = Date.now() - t0;
  await page.evaluate(() => window.__neonApex.startRaceFromMenu());
  await page.waitForFunction(() => window.__neonApex.race?.phase === 'racing', null, { timeout: 20000 });
  if (drive) await page.keyboard.down('w');
  await page.waitForTimeout(1200);
  const m = await page.evaluate(async () => {
    const g = window.__neonApex;
    let frames = 0;
    const start = performance.now();
    await new Promise((res) => {
      const tick = () => { frames++; if (performance.now() - start < 4000) requestAnimationFrame(tick); else res(); };
      requestAnimationFrame(tick);
    });
    const secs = (performance.now() - start) / 1000;
    const r = g.renderer.info.render;
    const gl = g.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    let transparent = 0, shadowCasters = 0, meshes = 0, lights = 0;
    g.scene.traverse((o) => {
      if (o.isLight) lights++;
      if (o.isMesh) {
        meshes++;
        if (o.castShadow) shadowCasters++;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const mt of mats) if (mt && mt.transparent && mt.opacity < 0.999) transparent++;
      }
    });
    return {
      fps: +(frames / secs).toFixed(1),
      calls: r.calls,
      tris: r.triangles,
      quality: g.quality,
      pixelRatio: g.renderer.getPixelRatio(),
      buffer: [gl.drawingBufferWidth, gl.drawingBufferHeight],
      geo: g.renderer.info.memory.geometries,
      tex: g.renderer.info.memory.textures,
      programs: g.renderer.info.programs?.length ?? 0,
      transparentMeshes: transparent,
      shadowCasters,
      meshes,
      lights,
      gpu: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
    };
  });
  results.push({ map, loadMs, ...m, errors: errs.length });
  console.log(JSON.stringify({ map, loadMs, ...m, errors: errs.slice(0, 3) }));
  await ctx.close();
}
await browser.close();
