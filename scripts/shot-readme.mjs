import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const exe = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const base = process.env.APP_URL || 'http://127.0.0.1:5173/';
const out = process.env.OUT_DIR || 'docs/screenshots';
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('pageerror', (e) => errs.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('[console.error] ' + m.text()); });

await page.goto(base, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 60000 });
await page.waitForFunction(() => {
  const el = document.getElementById('boot-loading');
  if (!el) return true;
  const cs = getComputedStyle(el);
  return el.classList.contains('hidden') || cs.display === 'none' || cs.opacity === '0' || cs.visibility === 'hidden';
}, null, { timeout: 90000 });
await page.waitForFunction(() => window.__neonApex.player?.visual?.id && window.__neonApex.mapVisual?.id, null, { timeout: 60000 });
await page.waitForTimeout(2500);

await page.screenshot({ path: `${out}/menu.jpg`, type: 'jpeg', quality: 82 });
console.log('menu done');

await page.click('[data-action="cars"]');
await page.waitForSelector('.menu-screen.active[data-screen="cars"]');
await page.click('.car-card[data-car="amg-gt3"]');
await page.waitForFunction(() => window.__neonApex.player?.visual?.id === 'amg-gt3', null, { timeout: 30000 });
await page.waitForTimeout(2500);
await page.screenshot({ path: `${out}/garage.jpg`, type: 'jpeg', quality: 82 });
console.log('garage done');

await page.click('.menu-screen.active [data-action="difficulty"]');
await page.waitForSelector('.menu-screen.active[data-screen="difficulty"]');
await page.click('.menu-screen.active [data-action="tracks"]');
await page.waitForSelector('.menu-screen.active[data-screen="tracks"]');
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}/tracks.jpg`, type: 'jpeg', quality: 82 });
console.log('tracks done');

await page.click('.track-card[data-track="harbor_terminal"]');
await page.waitForTimeout(600);
await page.click('[data-action="start"]');
await page.waitForFunction(() => window.__neonApex.race?.phase === 'racing', null, { timeout: 60000 });
await page.waitForTimeout(400);
await page.keyboard.down('ArrowUp');
await page.waitForFunction(() => Number(document.getElementById('hud-speed')?.textContent) > 70, null, { timeout: 25000 });
await page.waitForTimeout(500);
await page.screenshot({ path: `${out}/race.jpg`, type: 'jpeg', quality: 82 });
console.log('race done');

await page.keyboard.down('ShiftLeft');
await page.waitForTimeout(900);
await page.screenshot({ path: `${out}/race-nitro.jpg`, type: 'jpeg', quality: 82 });
await page.keyboard.up('ShiftLeft');
await page.keyboard.up('ArrowUp');
console.log('errors:', errs.length ? errs.slice(0, 5) : 'none');
await browser.close();
