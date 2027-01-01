import { chromium } from 'playwright-core';

const exe = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const base = process.env.APP_URL || 'http://127.0.0.1:5173/';
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--ignore-gpu-blocklist'] });
const W = +(process.env.VIEW_W || 1280);
const H = +(process.env.VIEW_H || 720);
const page = await browser.newPage({ viewport: { width: W, height: H } });
const errs = [];
page.on('pageerror', (e) => errs.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('[console.error] ' + m.text()); });
const quality = process.env.QUALITY || 'high';
await page.addInitScript((q) => { localStorage.setItem('neon-apex:quality', q); }, quality);

await page.goto(base, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 40000 });
await page.waitForFunction(() => window.__neonApex.player?.visual?.id, null, { timeout: 60000 });
await page.waitForFunction(() => window.__neonApex.mapVisual?.id, null, { timeout: 60000 });
await page.click('[data-action="tracks"]');
await page.waitForSelector('.menu-screen.active[data-screen="tracks"]');
await page.click('.track-card');
await page.waitForTimeout(400);
await page.click('[data-action="start"]');
await page.waitForFunction(() => window.__neonApex.race?.phase === 'racing', null, { timeout: 45000 });
await page.keyboard.down('ArrowUp');
await page.keyboard.down('ShiftLeft');
await page.waitForTimeout(2200);
console.log('speedKmh before cycling:', await page.evaluate(() => Math.round(window.__neonApex.vehicle.telemetry.speedKmh)));

const res = await page.evaluate(async () => {
  const g = window.__neonApex;
  const gaps = [];
  let last = performance.now();
  let run = true;
  const longTasks = [];
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) longTasks.push(Math.round(e.duration)); }).observe({ entryTypes: ['longtask'] });
  } catch {}
  function tick(now) {
    gaps.push(now - last);
    last = now;
    if (run) requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
  await new Promise((r) => setTimeout(r, 300));
  gaps.length = 0;
  await new Promise((r) => setTimeout(r, 1200));
  const baselineMax = Math.max(...gaps);
  const out = [];
  const modes = ['chase', 'chaseClose', 'hood', 'cockpit'];
  const presses = 8;
  for (let i = 0; i < presses; i++) {
    const before = gaps.length;
    gaps.length = 0;
    const programsBefore = g.renderer.info.programs?.length ?? 0;
    const modeBefore = g.cameraRig.mode;
    await new Promise((r) => setTimeout(r, 90));
    gaps.length = 0;
    const t0 = performance.now();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyC', key: 'c', bubbles: true }));
    await new Promise((r) => setTimeout(r, 16));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyC', key: 'c', bubbles: true }));
    await new Promise((r) => setTimeout(r, 700));
    const maxGap = Math.max(...gaps);
    const sorted = [...gaps].sort((a, b) => a - b);
    out.push({
      i,
      from: modeBefore,
      to: g.cameraRig.mode,
      pressHandled: g.cameraRig.mode !== modeBefore,
      maxGap: +maxGap.toFixed(1),
      p95: +(sorted[Math.floor(sorted.length * 0.95)] ?? 0).toFixed(1),
      programs: `${programsBefore}->${g.renderer.info.programs?.length ?? 0}`,
      frames: gaps.length,
    });
  }
  run = false;
  return { baselineMax: +baselineMax.toFixed(1), out, longTasks };
});
await page.keyboard.up('ArrowUp');
await page.keyboard.up('ShiftLeft');
const worst = Math.max(...res.out.map((r) => r.maxGap));
console.log(`baselineMax=${res.baselineMax}ms worstSwitchMax=${worst}ms`);
for (const r of res.out) console.log(`${r.from}->${r.to} max=${r.maxGap}ms p95=${r.p95}ms programs=${r.programs} frames=${r.frames}`);
console.log('errors:', errs.length ? errs.slice(0, 10) : 'none');
await browser.close();
