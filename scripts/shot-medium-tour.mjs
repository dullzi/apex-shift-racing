/**
 * Beauty-shot tour renderer for the Medium (Normal) tier maps.
 * Drives the real game in headless Chrome: loads each map as a race, forces high quality,
 * hides the HUD, stops the render loop and renders from a free cinematic camera.
 *
 *   node scripts/shot-medium-tour.mjs --url http://127.0.0.1:5190/ --out .scratch/tour
 *   node scripts/shot-medium-tour.mjs --url ... --spec spec.json --out dir   (exploration)
 *
 * spec.json: { "shots": [{ "map": "desert_canyon_run", "name": "a1", "pos": [x,y,z], "look": [x,y,z], "fov": 50 }] }
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const arg = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const url = arg('url', 'http://127.0.0.1:5190/');
const outDir = arg('out', '.scratch/tour');
const specFile = arg('spec', '');
const width = Number(arg('w', 1920));
const height = Number(arg('h', 1080));
const only = arg('maps', '');
fs.mkdirSync(outDir, { recursive: true });

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--ignore-gpu-blocklist', '--disable-frame-rate-limit', '--force-device-scale-factor=1'] });
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('[console] ' + m.text()); });

await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 60000 });
await page.waitForTimeout(1500);

let shots;
if (specFile) {
  shots = JSON.parse(fs.readFileSync(specFile, 'utf8')).shots;
  if (only) shots = shots.filter((s) => only.split(',').includes(s.map));
} else {
  const mod = await import('./shot-medium-tour-sights.mjs');
  shots = mod.SHOTS;
  if (only) shots = shots.filter((s) => only.split(',').includes(s.map));
}

const byMap = new Map();
for (const s of shots) { if (!byMap.has(s.map)) byMap.set(s.map, []); byMap.get(s.map).push(s); }

let currentMap = null;
async function loadMap(id) {
  if (currentMap === id) return;
  if (currentMap) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    await page.evaluate(() => document.querySelector('#pause-home')?.click());
    await page.waitForFunction(() => window.__neonApex.screen === 'home', null, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(500);
  }
  await page.evaluate((id) => window.__neonApex.setMap(id), id);
  await page.waitForTimeout(2600);
  await page.evaluate(() => { const g = window.__neonApex; if (g.screen !== 'race') g.startRaceFromMenu(); });
  await page.waitForFunction((id) => { const g = window.__neonApex; return g.screen === 'race' && g.mapId === id && g.mapVisual && g.mapVisual.id === id; }, id, { timeout: 120000 });
  // Force the strongest quality tier (high: full post FX, 2048 shadows, 6 street lights) and let the
  // scene warm up (harbor cranes / water, shadow atlas, shader variants).
  await page.evaluate(() => {
    const g = window.__neonApex;
    try { g.applyQuality('high'); } catch { /* private */ }
    let style = document.getElementById('shot-hide-ui');
    if (!style) {
      style = document.createElement('style');
      style.id = 'shot-hide-ui';
      style.textContent = '#hud,#menu-root,#versus-hud,#promo-ui,#boot-loading,#race-loading,.menu-screen,#garage-root,#toast,#pause{display:none!important}';
      document.head.appendChild(style);
    }
    for (const r of g.racers) r.visual.group.visible = false;
  });
  await page.waitForTimeout(4200);
  currentMap = id;
}

let n = 0;
for (const [map, list] of byMap) {
  await loadMap(map);
  for (const s of list) {
    const res = await page.evaluate(async (s) => {
      const g = window.__neonApex;
      g.renderer.setAnimationLoop(null);
      // Drain any frame the game loop already queued so it cannot repaint over the shot later.
      for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
      for (const r of g.racers) r.visual.group.visible = false;
      const cam = g.cameraRig.camera;
      cam.fov = s.fov ?? 50;
      cam.near = s.near ?? 0.3;
      cam.far = s.far ?? 6000;
      cam.position.set(s.pos[0], s.pos[1], s.pos[2]);
      cam.lookAt(s.look[0], s.look[1], s.look[2]);
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld();
      for (let i = 0; i < 3; i++) g.composer.render();
      // Read the drawing buffer in the same task as the last render: immune to later repaints.
      const dataUrl = g.renderer.domElement.toDataURL('image/png');
      return { dataUrl, cam: cam.position.toArray().map((v) => +v.toFixed(1)), calls: g.renderer.info.render.calls, tris: g.renderer.info.render.triangles };
    }, s);
    const file = path.join(outDir, `${s.name}.png`);
    fs.writeFileSync(file, Buffer.from(res.dataUrl.split(',')[1], 'base64'));
    n++;
    console.log(`shot ${s.name} (${map}) cam=${JSON.stringify(res.cam)} calls=${res.calls} tris=${res.tris} -> ${file}`);
  }
}
console.log('errors:', errors.length ? errors.slice(0, 6) : 'none');
await browser.close();
