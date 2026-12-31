import { chromium } from 'playwright-core';
import fs from 'node:fs';

const exe = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const url = process.argv[2] ?? 'http://127.0.0.1:5188/';
const outDir = process.argv[3] ?? '.scratch/glb-maps';
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[error] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));

await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 40000 });
const ids = await page.evaluate(async () => {
  const m = await import('/src/world/glbMaps.ts');
  return m.GLB_MAP_ORDER;
});
console.log('maps:', ids.length);

// Open PILIH TREK from the home screen.
await page.click('button[data-action="tracks"]');
await page.waitForSelector('#track-grid .track-card');
await page.waitForTimeout(600);
await page.screenshot({ path: `${outDir}/00-pilih-trek.png` });
const cardCount = await page.locator('#track-grid .track-card').count();
console.log('track cards:', cardCount);

const results = [];
for (const id of ids) {
  const t0 = Date.now();
  // Pick the map from the real PILIH TREK card.
  await page.evaluate((mapId) => {
    const card = document.querySelector(`#track-grid .track-card[data-track="${mapId}"]`);
    card?.scrollIntoView({ block: 'nearest' });
  }, id);
  await page.click(`#track-grid .track-card[data-track="${id}"]`);
  // Wait for the GLB to finish loading into the scene.
  let loaded = true;
  try {
    await page.waitForFunction((mapId) => {
      const g = window.__neonApex;
      return g.mapId === mapId && g.mapVisual && g.mapVisual.id === mapId;
    }, id, { timeout: 90000 });
  } catch {
    loaded = false;
  }
  const loadMs = Date.now() - t0;
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${outDir}/${id}--select.png` });

  // Continue to setup and start the race, then drive with W for 2.5s.
  await page.click('.menu-screen[data-screen="tracks"].active button[data-action="setup"]');
  await page.waitForSelector('.menu-screen[data-screen="setup"].active');
  await page.click('.menu-screen[data-screen="setup"].active button[data-action="start"]');
  await page.waitForFunction(() => window.__neonApex.screen === 'race', null, { timeout: 15000 });
  await page.waitForTimeout(3500);
  await page.keyboard.down('w');
  await page.waitForTimeout(3000);
  await page.keyboard.up('w');
  const info = await page.evaluate(() => {
    const g = window.__neonApex;
    const t = g.vehicle.telemetry;
    return {
      calls: g.renderer.info.render.calls,
      triangles: g.renderer.info.render.triangles,
      fps: Number(document.getElementById('hud-fps')?.textContent || 0),
      speed: Math.round(t.speedKmh),
      phase: g.race.phase,
      map: g.mapId,
    };
  });
  await page.screenshot({ path: `${outDir}/${id}--race.png` });
  results.push({ id, loaded, loadMs, ...info });
  console.log(JSON.stringify(results[results.length - 1]));
  // Back to the home screen for the next pick.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await page.evaluate(() => document.querySelector('#pause-home')?.click());
  await page.waitForFunction(() => window.__neonApex.screen === 'home', null, { timeout: 10000 });
  await page.click('button[data-action="tracks"]');
  await page.waitForSelector('#track-grid .track-card');
}

console.log('errors:', errors.length ? errors.slice(0, 10) : 'none');
fs.writeFileSync(`${outDir}/results.json`, JSON.stringify({ results, errors }, null, 2));
await browser.close();
