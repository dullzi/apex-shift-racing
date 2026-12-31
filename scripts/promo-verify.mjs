import { chromium } from 'playwright-core';
import fs from 'node:fs';

const exe = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const url = process.argv[2] ?? 'http://127.0.0.1:5173/';
const outDir = '.scratch/promo';
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));

await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 30000 });
await page.waitForTimeout(1200);
await page.screenshot({ path: `${outDir}/00-menu.png` });

const hudState = () => page.evaluate(() => {
  const h = document.getElementById('hud');
  const menu = document.getElementById('menu-root');
  return {
    hudDisplay: getComputedStyle(h).display,
    menuDisplay: menu ? getComputedStyle(menu).display : 'none',
    promoOn: document.body.classList.contains('promo-on'),
    screen: window.__neonApex.screen,
  };
});

// --- Enter promo from the home menu via P ---
await page.keyboard.press('p');
await page.waitForFunction(() => window.__neonApex.promo.busy || window.__neonApex.promo.active, null, { timeout: 5000 });
const duringLoading = await hudState();
await page.waitForFunction(() => window.__neonApex.promo.active, null, { timeout: 180000 });
console.log('entered promo (loading):', JSON.stringify(duringLoading));
console.log('promo ready:', JSON.stringify(await page.evaluate(() => window.__neonApex.promo.state)));

const seen = new Set();
const shotLog = [];
const taken = new Set();
const targets = { 0: 3.6, 1: 6.5, 2: 4.2, 2.5: 11.5, 3: 6.5, 4: 3.2 };
const started = Date.now();
let lastTotal = 0;
while (Date.now() - started < 90000) {
  const st = await page.evaluate(() => window.__neonApex.promo.state);
  if (!st.busy) break;
  seen.add(st.shotIndex);
  if (shotLog[shotLog.length - 1]?.index !== st.shotIndex) shotLog.push({ index: st.shotIndex, id: st.shotId, at: +st.totalTime.toFixed(2) });
  const target = targets[st.shotIndex];
  if (target !== undefined && !taken.has(st.shotIndex) && st.shotTime >= target) {
    taken.add(st.shotIndex);
    await page.screenshot({ path: `${outDir}/shot-${st.shotIndex + 1}-${st.shotId}.png` });
    console.log(`screenshot shot ${st.shotIndex + 1} ${st.shotId} @ ${st.shotTime.toFixed(2)}s (total ${st.totalTime.toFixed(2)}s)`);
    if (st.shotIndex === 2) {
      const target2 = 11.6;
      await page.waitForFunction((tt) => window.__neonApex.promo.state.shotIndex !== 2 || window.__neonApex.promo.state.shotTime >= tt, target2, { timeout: 20000 }).catch(() => {});
      const st2 = await page.evaluate(() => window.__neonApex.promo.state);
      if (st2.shotIndex === 2) {
        await page.screenshot({ path: `${outDir}/shot-3-bumper.png` });
        console.log(`screenshot shot 3 bumper @ ${st2.shotTime.toFixed(2)}s`);
      }
    }
  }
  lastTotal = st.totalTime;
  await page.waitForTimeout(200);
}

const afterAuto = await hudState();
const stateAfter = await page.evaluate(() => ({ state: window.__neonApex.promo.state, screen: window.__neonApex.screen, promoReturn: window.__neonApex.promoReturn }));
console.log('after auto-finish:', JSON.stringify(afterAuto));
console.log('shots seen:', JSON.stringify([...seen].sort()), 'total:', lastTotal.toFixed(2), 'state:', JSON.stringify(stateAfter.state));
console.log('shot log:', JSON.stringify(shotLog));

// --- Enter promo from an active race, then exit early with P ---
await page.evaluate(() => window.__neonApex.startRaceFromMenu());
await page.waitForTimeout(1500);
await page.keyboard.press('p');
await page.waitForFunction(() => window.__neonApex.promo.active, null, { timeout: 60000 });
await page.waitForTimeout(800);
const racePromo = await hudState();
await page.keyboard.press('p');
await page.waitForFunction(() => !window.__neonApex.promo.busy, null, { timeout: 5000 });
await page.waitForTimeout(800);
const raceRestored = await hudState();
await page.keyboard.down('w');
await page.waitForTimeout(900);
await page.keyboard.up('w');
const drivable = await page.evaluate(() => ({ speed: window.__neonApex.vehicle.telemetry.speedKmh, screen: window.__neonApex.screen }));
await page.screenshot({ path: `${outDir}/99-race-restored.png` });
console.log('race promo hidden:', JSON.stringify(racePromo));
console.log('race restored:', JSON.stringify(raceRestored), 'drivable:', JSON.stringify(drivable));

console.log('errors:', errors.length ? JSON.stringify(errors.slice(0, 10)) : 'none');
await browser.close();
