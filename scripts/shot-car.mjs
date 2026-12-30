import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('pageerror', (e) => errs.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('[console.error] ' + m.text()); });
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 40000 });
await page.waitForFunction(() => window.__neonApex.race.phase === 'racing', null, { timeout: 15000 });
await page.waitForTimeout(600);
// freeze and render from several angles around the car
const views = [
  ['40-front34', [3.4, 1.15, 4.9], [0, 0.22, 0.1]],
  ['41-rear34', [-3.2, 1.35, -4.9], [0, 0.2, -0.1]],
  ['42-side', [5.4, 0.85, 0.1], [0, 0.18, 0]],
  ['43-front', [0.0, 0.9, 6.2], [0, 0.2, 0]],
  ['44-wheel', [1.7, 0.25, 2.3], [0.9, -0.15, 1.3]],
];
await page.evaluate(() => window.__neonApex.renderer.setAnimationLoop(null));
for (const [name, off, look] of views) {
  await page.evaluate(({ off, look }) => {
    const g = window.__neonApex;
    const c = g.vehicle.body.translation();
    const cam = g.cameraRig.camera;
    cam.position.set(c.x + off[0], c.y + off[1], c.z + off[2]);
    cam.lookAt(c.x + look[0], c.y + look[1], c.z + look[2]);
    g.renderer.render(g.scene, cam);
  }, { off, look });
  await page.screenshot({ path: `.scratch/${name}.png` });
}
console.log('errors:', errs.length ? errs.slice(0, 5) : 'none');
await browser.close();
