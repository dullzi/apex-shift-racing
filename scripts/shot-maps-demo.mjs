import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

mkdirSync('.scratch', { recursive: true });
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push(`[error] ${m.text()}`); });
await page.goto('http://127.0.0.1:5199/maps-demo.html', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__mapsDemo, null, { timeout: 30000 });
await page.waitForTimeout(1500);
const maps = ['downtown', 'coastal', 'mountain', 'desert'];
for (const id of maps) {
  await page.evaluate((m) => { window.__mapsDemo.setMap(m); window.__mapsDemo.setDist(120); }, id);
  await page.waitForTimeout(2200);
  await page.screenshot({ path: `.scratch/map-${id}.png` });
}
console.log('errs:', errs.length ? errs.slice(0, 8) : 'none');
await browser.close();
