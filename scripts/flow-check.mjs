import { chromium } from 'playwright-core';

const exe = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const base = process.env.APP_URL || 'http://127.0.0.1:5173/';
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('pageerror', (e) => errs.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('[console.error] ' + m.text()); });
await page.addInitScript(() => { localStorage.setItem('neon-apex:quality', 'medium'); });

const mem = () => page.evaluate(() => {
  const g = window.__neonApex;
  return {
    geo: g.renderer.info.memory.geometries,
    tex: g.renderer.info.memory.textures,
    programs: g.renderer.info.programs?.length ?? 0,
    heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
    cars: g.racers.length,
  };
});

const t0 = Date.now();
await page.goto(base, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 40000 });
const firstSeenProgress = await page.evaluate(() => document.getElementById('car-preview-loading')?.textContent ?? '');
await page.waitForFunction(() => window.__neonApex.player?.visual?.id, null, { timeout: 60000 });
const firstCarMs = Date.now() - t0;
console.log('first car ready ms:', firstCarMs, 'overlay text sample:', JSON.stringify(firstSeenProgress));
await page.waitForFunction(() => window.__neonApex.mapVisual?.id, null, { timeout: 60000 });
console.log('background map ready ms:', Date.now() - t0);

const cycles = [];
for (let cycle = 1; cycle <= 3; cycle++) {
  await page.click('[data-action="cars"]');
  await page.waitForSelector('.menu-screen.active[data-screen="cars"]');
  await page.waitForTimeout(3500);
  for (const id of ['amg-gt3', 'w17', 'stylized', 'silver-lightning']) {
    const start = Date.now();
    await page.click(`.car-card[data-car="${id}"]`);
    await page.waitForFunction((cid) => window.__neonApex.player?.visual?.id === cid, id, { timeout: 30000 });
    const ms = Date.now() - start;
    if (ms > 50) console.log(`cycle ${cycle} car ${id} switch ${ms}ms (cold)`);
  }
  await page.click('.menu-screen.active .menu-back');
  await page.click('[data-action="tracks"]');
  await page.waitForSelector('.menu-screen.active[data-screen="tracks"]');
  await page.click('.track-card');
  await page.waitForTimeout(500);
  await page.click('[data-action="start"]');
  await page.waitForFunction(() => window.__neonApex.race?.phase === 'racing', null, { timeout: 30000 });
  await page.keyboard.down('w');
  await page.waitForTimeout(900);
  await page.keyboard.up('w');
  // restart + back home
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  await page.click('#pause-restart');
  await page.waitForTimeout(350);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  await page.click('#pause-home');
  await page.waitForFunction(() => window.__neonApex.screen === 'home', null, { timeout: 15000 });
  await page.waitForTimeout(700);
  cycles.push({ cycle, ...(await mem()) });
  console.log('cycle', cycle, JSON.stringify(cycles[cycles.length - 1]));
}
console.log('errors:', errs.length ? errs.slice(0, 5) : 'none');
await browser.close();
