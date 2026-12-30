import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errs = [];
page.on('pageerror', (e) => errs.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('[console.error] ' + m.text()); });
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 40000 });
await page.waitForFunction(() => window.__neonApex.race.phase === 'racing', null, { timeout: 15000 });
await page.waitForTimeout(500);
await page.evaluate(() => {
  window.__neonApex.renderer.setAnimationLoop(null);
  document.getElementById('hud').style.display = 'none';
});

const cars = ['jdm', 'hypercar', 'muscle', 'rally'];
for (const type of cars) {
  await page.evaluate((type) => {
    const g = window.__neonApex;
    g.setCarType(type);
    g.lastTime = performance.now() - 16;
    g.frame(performance.now());
  }, type);
  // wait for the GLB swap (or fall back to the procedural mesh after 25 s)
  const got = await page
    .waitForFunction(() => !!window.__neonApex.player.visual.group.getObjectByName('glb-parts'), null, { timeout: 25000 })
    .then(() => true)
    .catch(() => false);
  await page.evaluate(() => {
    const g = window.__neonApex;
    g.lastTime = performance.now() - 16;
    g.frame(performance.now());
    const t = g.player.vehicle.body.translation();
    const cam = g.cameraRig.camera;
    cam.position.set(t.x + 3.4, t.y + 1.15, t.z - 4.6);
    cam.lookAt(t.x, t.y + 0.1, t.z);
    g.renderer.info.reset();
    g.composer.render();
  });
  await page.screenshot({ path: `.scratch/60-car-${type}.png` });
  await page.evaluate(() => {
    const g = window.__neonApex;
    const t = g.player.vehicle.body.translation();
    const cam = g.cameraRig.camera;
    cam.position.set(t.x - 4.6, t.y + 0.6, t.z + 0.3);
    cam.lookAt(t.x, t.y + 0.05, t.z);
    g.composer.render();
  });
  await page.screenshot({ path: `.scratch/61-side-${type}.png` });
  console.log(type, 'glb:', got);
}
console.log('errors:', errs.length ? errs.slice(0, 6) : 'none');
await browser.close();
