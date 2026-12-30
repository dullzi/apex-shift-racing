import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('pageerror', (e) => errs.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('[console.error] ' + m.text()); });
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 40000 });
await page.waitForFunction(() => window.__neonApex.race.phase === 'racing', null, { timeout: 15000 });

const place = (s, lateral, speed, yawFlip = false) => page.evaluate(({ s, lateral, speed, yawFlip }) => {
  const g = window.__neonApex, track = g.track;
  const i = Math.floor((((s % track.length) + track.length) % track.length) / track.ds);
  const sm = track.samples[i];
  const x = sm.pos.x + sm.right.x * lateral, z = sm.pos.z + sm.right.z * lateral;
  const yaw = Math.atan2(sm.tangent.x * (yawFlip ? -1 : 1), sm.tangent.z * (yawFlip ? -1 : 1));
  g.vehicle.reset(x, sm.pos.y + 0.75, z, yaw);
  g.vehicle.body.setLinvel({ x: sm.tangent.x * speed, y: 0, z: sm.tangent.z * speed }, true);
  g.cameraRig.snap();
}, { s, lateral, speed, yawFlip });

const read = () => page.evaluate(() => {
  const g = window.__neonApex, t = g.vehicle.telemetry;
  return { v: +t.speedKmh.toFixed(0), surfs: t.surfaces.join(','), grips: t.surfaceGrips.map((x) => x.toFixed(2)).join(','), shake: +t.shake.toFixed(2), diag: document.getElementById('diag-surface').textContent, fps: document.getElementById('hud-fps').textContent };
});

// wet zone
await place(380, 0, 25); await page.waitForTimeout(500);
console.log('wet  :', JSON.stringify(await read()));
await page.screenshot({ path: '.scratch/30-wet.png' });
// tunnel (concrete)
await place(1330, 0, 25); await page.waitForTimeout(500);
console.log('tunnel:', JSON.stringify(await read()));
// grass edge (grass range 560..730, barrier pushed out to ~11.4 m)
await place(640, 8.5, 18); await page.waitForTimeout(500);
console.log('grass:', JSON.stringify(await read()));
await page.screenshot({ path: '.scratch/31-grass.png' });
// gravel shortcut midpoint
await page.evaluate(() => {
  const g = window.__neonApex;
  const p = g.track.shortcut.curve.getPointAt(0.5);
  const t = g.track.shortcut.curve.getTangentAt(0.5);
  g.vehicle.reset(p.x, 0.8, p.z, Math.atan2(t.x, t.z));
  g.vehicle.body.setLinvel({ x: t.x * 18, y: 0, z: t.z * 18 }, true);
  g.cameraRig.snap();
});
await page.waitForTimeout(500);
console.log('gravel:', JSON.stringify(await read()));
await page.screenshot({ path: '.scratch/32-gravel.png' });
// shortcut entry looking down the shortcut
await place(1470, 0.5, 22); await page.waitForTimeout(450);
await page.screenshot({ path: '.scratch/33-shortcut-entry.png' });
console.log('entry:', JSON.stringify(await read()));
console.log('errors:', errs.length ? errs.slice(0, 5) : 'none');
await browser.close();
