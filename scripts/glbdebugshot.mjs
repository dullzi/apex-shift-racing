// Opens a GLB map race, toggles the F4 physics overlay, verifies R reset, saves a screenshot.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const exe = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const url = process.argv[2] ?? 'http://127.0.0.1:5188/';
const mapId = process.argv[3] ?? 'harbor_terminal';
const out = process.argv[4] ?? '.scratch/debug-overlay.png';
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 60000 });
await page.evaluate((id) => {
  localStorage.setItem('neonapex.lobby', JSON.stringify({ carId: 'silver-lightning', trackId: id, mode: 'timetrial', difficulty: 'normal', rubberBand: false }));
}, mapId);
await page.reload({ waitUntil: 'load' });
await page.waitForFunction((id) => {
  const g = window.__neonApex;
  return g && g.mapId === id && g.mapVisual && g.mapVisual.id === id && !!g.track.barrierOffsets;
}, mapId, { timeout: 120000 });
await page.evaluate(() => window.__neonApex.startRaceFromMenu());
await page.waitForFunction(() => window.__neonApex.race.phase === 'racing', null, { timeout: 20000 });
await page.keyboard.down('w');
await page.waitForTimeout(2500);
await page.keyboard.press('F4');
await page.waitForTimeout(300);
await page.screenshot({ path: out });
const dbg = await page.evaluate(() => {
  const g = window.__neonApex;
  const p = g.vehicle.body.translation();
  return { visible: g.debugOverlay.visible, pos: [p.x, p.y, p.z], speed: g.vehicle.telemetry.speedKmh };
});
await page.keyboard.up('w');
// R reset: drive off-track then check reset puts us on a checkpoint.
await page.evaluate(() => {
  const g = window.__neonApex;
  g.vehicle.reset(g.track.samples[10].pos.x + 60, 40, g.track.samples[10].pos.z, 0);
});
await page.waitForTimeout(300);
const before = await page.evaluate(() => { const p = window.__neonApex.vehicle.body.translation(); return [p.x, p.y, p.z]; });
await page.keyboard.press('r');
await page.waitForTimeout(400);
const after = await page.evaluate(() => {
  const g = window.__neonApex; const p = g.vehicle.body.translation();
  return { pos: [p.x, p.y, p.z], v: g.vehicle.body.linvel(), phase: g.race.phase };
});
console.log(JSON.stringify({ mapId, dbg, before, after, errors }));
await browser.close();
