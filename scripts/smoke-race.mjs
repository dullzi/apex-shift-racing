import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('pageerror', (e) => errs.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('[console.error] ' + m.text()); });
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 40000 });
await page.waitForTimeout(500);

const st = () => page.evaluate(() => {
  const g = window.__neonApex, r = g.race, p = g.vehicle.body.translation();
  return {
    phase: r.phase, lap: r.lap, next: r.nextCheckpoint, total: +r.totalTime.toFixed(2), lapT: +r.lapTime.toFixed(2),
    best: r.bestLap ? +r.bestLap.toFixed(2) : null, v: +g.vehicle.telemetry.speedKmh.toFixed(0),
    pos: [+p.x.toFixed(1), +p.z.toFixed(1)], centerMsg: document.getElementById('center-msg').textContent,
    centerOn: document.getElementById('center-msg').classList.contains('on'),
    wrongWay: !document.getElementById('wrong-way').classList.contains('hidden'),
    results: !document.getElementById('results').classList.contains('hidden'),
    lapText: document.getElementById('hud-lap').textContent,
    totalText: document.getElementById('hud-total').textContent,
    fps: document.getElementById('hud-fps').textContent,
  };
});

console.log('countdown:', JSON.stringify(await st()));
await page.screenshot({ path: '.scratch/20-countdown.png' });
await page.waitForFunction(() => window.__neonApex.race.phase === 'racing', null, { timeout: 15000 });
await page.waitForTimeout(250);
console.log('after GO:', JSON.stringify(await st()));

// drive
await page.keyboard.down('w');
await page.waitForTimeout(2200);
console.log('driving:', JSON.stringify(await st()));
await page.screenshot({ path: '.scratch/21-racing.png' });

// pause freezes clock
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
const p1 = await st();
await page.waitForTimeout(1200);
const p2 = await st();
console.log(`pause: total ${p1.total} -> ${p2.total} (frozen=${p1.total === p2.total}), paused overlay=${await page.evaluate(() => !document.getElementById('pause').classList.contains('hidden'))}`);
await page.screenshot({ path: '.scratch/22-pause.png' });
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
await page.keyboard.up('w');

// reset via R (should go to last checkpoint = start line)
await page.keyboard.press('r');
await page.waitForTimeout(400);
console.log('after R:', JSON.stringify(await st()));

// wrong way: face backwards and accelerate
await page.evaluate(() => {
  const g = window.__neonApex; const cp = g.track.checkpoints[2];
  const yaw = Math.atan2(-cp.tangent.x, -cp.tangent.z);
  g.vehicle.reset(cp.pos.x, cp.pos.y + 0.75, cp.pos.z, yaw);
});
await page.keyboard.down('w');
await page.waitForTimeout(2600);
console.log('wrong-way test:', JSON.stringify(await st()));
await page.screenshot({ path: '.scratch/23-wrongway.png' });
await page.keyboard.up('w');

// hit checkpoints in order by teleporting through them
await page.evaluate(() => {
  window.__tp = (idx) => {
    const g = window.__neonApex; const cp = g.track.checkpoints[idx];
    const yaw = Math.atan2(cp.tangent.x, cp.tangent.z);
    g.vehicle.reset(cp.pos.x, cp.pos.y + 0.75, cp.pos.z, yaw);
    g.vehicle.body.setLinvel({ x: cp.tangent.x * 16, y: 0, z: cp.tangent.z * 16 }, true);
  };
});
for (let lap = 0; lap < 3; lap++) {
  for (let i = 1; i < 12; i++) { await page.evaluate((i) => window.__tp(i), i); await page.waitForTimeout(140); }
  await page.evaluate(() => window.__tp(0));
  await page.waitForTimeout(200);
  console.log(`after finish crossing ${lap + 1}:`, JSON.stringify(await st()));
}
await page.waitForTimeout(300);
await page.screenshot({ path: '.scratch/24-results.png' });

// retry button
await page.click('#res-retry');
await page.waitForTimeout(400);
console.log('after retry click:', JSON.stringify(await st()));

console.log('errors:', errs.length ? errs.slice(0, 8) : 'none');
await browser.close();
