import { chromium } from 'playwright-core';

const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('pageerror', (e) => errs.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('[console.error] ' + m.text()); });
await page.goto(process.env.APP_URL ?? 'http://127.0.0.1:5173/', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 40000 });
await page.waitForTimeout(600);

const snapshot = () => page.evaluate(() => {
  const g = window.__neonApex;
  return {
    mode: g.mode,
    difficulty: g.difficulty,
    rubberBand: g.rubberBand,
    racers: g.racers.map((r) => ({ name: r.name, isPlayer: r.isPlayer, color: r.color })),
    pos: document.getElementById('hud-pos').textContent,
    posHidden: document.getElementById('pos-cell').classList.contains('hidden'),
    lap: document.getElementById('hud-lap').textContent,
    phase: g.race.phase,
    fps: document.getElementById('hud-fps').textContent,
    resultRows: document.querySelectorAll('#res-body tr').length,
    resultsVisible: !document.getElementById('results').classList.contains('hidden'),
  };
});

console.log('awal:', JSON.stringify(await snapshot()));
await page.screenshot({ path: '.scratch/40-grid.png' });

await page.waitForFunction(() => window.__neonApex.race.phase === 'racing', null, { timeout: 15000 });
await page.waitForTimeout(4000);
const driving = await snapshot();
console.log('setelah 4 dtk balapan:', JSON.stringify({ pos: driving.pos, racers: driving.racers.length, fps: driving.fps }));
await page.screenshot({ path: '.scratch/41-race.png' });

// Race for a few seconds and check positions/movement of all cars
await page.waitForTimeout(4000);
const moves = await page.evaluate(() => window.__neonApex.racers.map((r) => ({ name: r.name, kmh: Math.round(r.vehicle.telemetry.speedKmh), s: Math.round(r.progressS), resets: r.ai ? r.ai.resets : 0 })));
console.log('mobil setelah 8 dtk:', JSON.stringify(moves));

// FPS sample over 5s
const fpsSamples = [];
for (let i = 0; i < 10; i++) {
  await page.waitForTimeout(500);
  fpsSamples.push(await page.evaluate(() => document.getElementById('hud-fps').textContent));
}
console.log('FPS samples:', fpsSamples.join(' '));
await page.screenshot({ path: '.scratch/42-race-later.png' });

// Rubber band toggle
await page.click('#rb-toggle');
const rbOff = await page.evaluate(() => window.__neonApex.rubberBand);
await page.click('#rb-toggle');
const rbOn = await page.evaluate(() => window.__neonApex.rubberBand);
console.log(`rubber band toggle: off=${rbOff} on=${rbOn}`);

// Difficulty switch restarts the race
await page.click('button[data-diff="hard"]');
await page.waitForTimeout(300);
console.log('setelah pilih Sulit:', JSON.stringify(await page.evaluate(() => ({ diff: window.__neonApex.difficulty, phase: window.__neonApex.race.phase, aiDiff: window.__neonApex.racers[1].ai?.difficulty }))));
await page.click('button[data-diff="normal"]');
await page.waitForTimeout(200);

// Time trial: no AI, position hidden
await page.click('button[data-mode="timetrial"]');
await page.waitForTimeout(400);
console.log('time trial:', JSON.stringify(await snapshot()));
await page.screenshot({ path: '.scratch/43-timetrial.png' });

// Back to race and finish the player quickly by warping through checkpoints
await page.click('button[data-mode="race"]');
await page.waitForTimeout(300);
await page.waitForFunction(() => window.__neonApex.race.phase === 'racing', null, { timeout: 15000 });
await page.evaluate(() => {
  const g = window.__neonApex;
  for (let lap = 0; lap < 3; lap++) {
    for (let i = 1; i < 12; i++) g.race.passCheckpoint(i, 20);
    g.race.passCheckpoint(0, 20);
  }
});
await page.waitForTimeout(500);
const final = await snapshot();
console.log('finish:', JSON.stringify({ resultsVisible: final.resultsVisible, resultRows: final.resultRows, pos: final.pos }));
const table = await page.evaluate(() => Array.from(document.querySelectorAll('#res-body tr')).map((tr) => tr.textContent.replace(/\s+/g, ' ').trim()));
console.log('tabel hasil:', JSON.stringify(table));
await page.screenshot({ path: '.scratch/44-results-race.png' });

// Retry
await page.click('#res-retry');
await page.waitForTimeout(400);
console.log('setelah Ulang:', JSON.stringify({ phase: await page.evaluate(() => window.__neonApex.race.phase), resultsVisible: await page.evaluate(() => !document.getElementById('results').classList.contains('hidden')) }));

console.log('errors:', errs.length ? errs.slice(0, 8) : 'none');
await browser.close();
