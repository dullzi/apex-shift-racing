import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 40000 });
await page.waitForFunction(() => window.__neonApex.race.phase === 'racing', null, { timeout: 15000 });
const shotAt = async (s, name, speed = 22, wait = 500) => {
  await page.evaluate(({ s, speed }) => {
    const g = window.__neonApex;
    const sm = g.constructor === Object ? null : null;
    // sample track at distance s using its own samples
    const track = g.track; const i = Math.floor((((s % track.length) + track.length) % track.length) / track.ds);
    const p = track.samples[i];
    const yaw = Math.atan2(p.tangent.x, p.tangent.z);
    g.vehicle.reset(p.pos.x - p.tangent.x * 4, p.pos.y + 0.75, p.pos.z - p.tangent.z * 4, yaw);
    g.vehicle.body.setLinvel({ x: p.tangent.x * speed, y: 0, z: p.tangent.z * speed }, true);
    g.cameraRig.snap();
  }, { s, speed });
  await page.waitForTimeout(wait);
  await page.screenshot({ path: `.scratch/${name}.png` });
};
await shotAt(1250, '25-tunnel-entry', 26, 450);
await shotAt(1340, '26-tunnel-inside', 26, 450);
await shotAt(250, '27-jump', 42, 700);
await shotAt(780, '28-chicane', 28, 500);
console.log('done');
await browser.close();
