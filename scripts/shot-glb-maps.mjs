import { chromium } from 'playwright-core';
import fs from 'node:fs';

const url = process.argv[2] ?? 'http://127.0.0.1:5290/';
const outDir = process.argv[3] ?? '.scratch/glb-maps';
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errs = [];
page.on('pageerror', (e) => errs.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('[console.error] ' + m.text()); });

await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 40000 });
await page.evaluate(() => {
  const g = window.__neonApex;
  if (g.screen !== 'race') g.startRaceFromMenu();
});
await page.waitForFunction(() => window.__neonApex.race.phase === 'countdown' || window.__neonApex.race.phase === 'racing', null, { timeout: 30000 });
await page.waitForTimeout(1200);

const ids = await page.evaluate(async () => {
  const g = window.__neonApex;
  g.renderer.setAnimationLoop(null);
  const mod = await import('/src/graphics/glbCars.ts');
  return mod.CAR_IDS;
});

// --- GLB cars: one 3/4 rear shot and one side shot per car -------------------
await page.evaluate(() => { document.getElementById('hud').style.display = 'none'; });
for (const id of ids) {
  await page.evaluate(async (id) => {
    const g = window.__neonApex;
    await g.setCarId(id);
    const t = g.vehicle.body.translation();
    const q = g.vehicle.body.rotation();
    g.player.visual.group.position.set(t.x, t.y, t.z);
    g.player.visual.group.quaternion.set(q.x, q.y, q.z, q.w);
    const cam = g.cameraRig.camera;
    cam.position.set(t.x + 3.2, t.y + 1.3, t.z - 5.0);
    cam.lookAt(t.x, t.y + 0.1, t.z);
    cam.updateMatrixWorld();
    g.composer.render();
  }, id);
  await page.screenshot({ path: `${outDir}/car-${id}.png` });
}

// --- Map themes: full HUD with the PETA selector -----------------------------
await page.evaluate(() => { document.getElementById('hud').style.display = ''; });
for (const mapId of ['downtown', 'coastal', 'mountain', 'desert']) {
  await page.evaluate((mapId) => {
    const g = window.__neonApex;
    g.setMap(mapId);
    const t = g.vehicle.body.translation();
    const cam = g.cameraRig.camera;
    cam.position.set(t.x + 1.2, t.y + 2.3, t.z - 7.5);
    cam.lookAt(t.x, t.y + 0.6, t.z + 14);
    g.cameraRig.camera.updateMatrixWorld();
    g.composer.render();
  }, mapId);
  await page.waitForTimeout(120);
  await page.screenshot({ path: `${outDir}/map-${mapId}.png` });
}

const state = await page.evaluate(() => {
  const g = window.__neonApex;
  return {
    map: g.mapId,
    visualId: g.player.visual.id,
    drawCalls: g.renderer.info.render.calls,
    tris: g.renderer.info.render.triangles,
  };
});
console.log('state:', JSON.stringify(state));
console.log('errors:', errs.length ? errs.slice(0, 8) : 'none');
await browser.close();
