import { chromium } from 'playwright-core';
const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
  args: ['--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 30000 });
await page.waitForTimeout(1000);
const st = () => page.evaluate(() => { const g = window.__neonApex, t = g.vehicle.telemetry; return { v: +t.speedKmh.toFixed(0), slip: +(t.slipAngle * 57.3).toFixed(0), sliding: t.sliding, nitro: +t.nitro.toFixed(2), y: +g.vehicle.body.translation().y.toFixed(2), z: +g.vehicle.body.translation().z.toFixed(1), up: +g.vehicle.up.y.toFixed(2) }; });
// give the car speed directly, then drift
await page.evaluate(() => { const g = window.__neonApex; g.vehicle.body.setLinvel({ x: 0, y: 0, z: 32 }, true); });
await page.keyboard.down('w');
await page.keyboard.down('a');
await page.waitForTimeout(100);
await page.keyboard.down(' ');
await page.waitForTimeout(350);
console.log('hb:', JSON.stringify(await st()));
await page.screenshot({ path: '.scratch/08-drift-on.png' });
await page.keyboard.up(' ');
await page.waitForTimeout(600);
console.log('hold:', JSON.stringify(await st()));
await page.screenshot({ path: '.scratch/09-drift-hold.png' });
await page.keyboard.up('a');
await page.keyboard.down('d');
await page.waitForTimeout(500);
console.log('counter:', JSON.stringify(await st()));
await page.keyboard.up('d');
await page.keyboard.up('w');
// ramp jump: teleport to z=12 at 30 m/s
await page.evaluate(() => { const g = window.__neonApex; g.vehicle.reset(0, 0.8, 8, 0); g.vehicle.body.setLinvel({ x: 0, y: 0, z: 34 }, true); g.cameraRig.snap(); });
await page.keyboard.down('w');
let maxY = 0;
for (let i = 0; i < 25; i++) { await page.waitForTimeout(80); const s = await st(); if (s.y > maxY) maxY = s.y; if (i === 14) await page.screenshot({ path: '.scratch/10-ramp.png' }); }
console.log('ramp maxY:', maxY, 'end:', JSON.stringify(await st()));
await page.keyboard.up('w');
console.log('pageerrors:', errs.length ? errs : 'none');
await browser.close();
