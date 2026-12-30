import { chromium } from 'playwright-core';

const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('pageerror', (e) => errs.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('[console.error] ' + m.text()); });
await page.goto(process.env.APP_URL ?? 'http://127.0.0.1:5173/', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 40000 });
await page.waitForFunction(() => window.__neonApex.race.phase === 'racing', null, { timeout: 15000 });
await page.waitForTimeout(1500);

const state = () => page.evaluate(() => {
  const g = window.__neonApex;
  return {
    paused: g.paused,
    home: g.home,
    phase: g.race.phase,
    lap: g.race.lap,
    totalTime: g.race.totalTime,
    car: document.getElementById('hud-car').textContent,
    rubberBand: g.rubberBand,
    pauseVisible: !document.getElementById('pause').classList.contains('hidden'),
    homeVisible: !document.getElementById('home').classList.contains('hidden'),
    resultsVisible: !document.getElementById('results').classList.contains('hidden'),
  };
});

// 1. Pause with Esc; simulation and clock must freeze.
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
const p1 = await state();
await page.screenshot({ path: '.scratch/50-pause.png' });
await page.waitForTimeout(800);
const p2 = await state();
console.log('pause visible:', p1.pauseVisible, 'paused:', p1.paused, 'clock frozen:', p1.totalTime === p2.totalTime);

// 2. Resume button.
await page.click('#pause-resume');
await page.waitForTimeout(700);
const r1 = await state();
console.log('resume: pauseVisible=', r1.pauseVisible, 'clock running=', r1.totalTime > p2.totalTime);

// 3. Restart from pause resets lap, timer, phase and closes pause.
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
await page.click('#pause-restart');
await page.waitForTimeout(300);
const rs = await state();
console.log('restart: phase=', rs.phase, 'lap=', rs.lap, 'time=', rs.totalTime.toFixed(3), 'pauseVisible=', rs.pauseVisible);

// 4. Pause settings: car, rubber band, difficulty, mode.
await page.waitForFunction(() => window.__neonApex.race.phase === 'racing', null, { timeout: 15000 });
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
await page.click('#pause-car-group button[data-car="jdm"]');
await page.waitForTimeout(100);
await page.click('#pause-rb-toggle');
const sc = await state();
console.log('car via pause:', sc.car, '| rubberBand:', sc.rubberBand);
await page.click('#pause-rb-toggle');
await page.click('#pause-diff-group button[data-diff="hard"]');
await page.waitForTimeout(300);
const sd = await state();
console.log('difficulty via pause:', await page.evaluate(() => window.__neonApex.difficulty), 'pauseVisible=', sd.pauseVisible, 'phase=', sd.phase);
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
await page.click('#pause-mode-group button[data-mode="timetrial"]');
await page.waitForTimeout(300);
console.log('mode via pause:', await page.evaluate(() => ({ mode: window.__neonApex.mode, racers: window.__neonApex.racers.length })));
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
await page.click('#pause-mode-group button[data-mode="race"]');
await page.waitForTimeout(200);
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
await page.click('#pause-diff-group button[data-diff="normal"]');
await page.waitForTimeout(300);

// 5. Home from pause: overlay shown, game frozen; Start returns to a fresh race.
await page.waitForFunction(() => window.__neonApex.race.phase === 'racing', null, { timeout: 15000 });
await page.waitForTimeout(600);
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
await page.click('#pause-home');
await page.waitForTimeout(150);
const h1 = await state();
await page.screenshot({ path: '.scratch/51-home.png' });
await page.waitForTimeout(800);
const h2 = await state();
console.log('home: visible=', h1.homeVisible, 'pauseVisible=', h1.pauseVisible, 'frozen=', h1.totalTime === h2.totalTime, 'phase=', h2.phase);
await page.click('#home-start');
await page.waitForTimeout(300);
const h3 = await state();
console.log('start from home: homeVisible=', h3.homeVisible, 'phase=', h3.phase, 'lap=', h3.lap, 'time=', h3.totalTime.toFixed(3));
await page.waitForFunction(() => window.__neonApex.race.phase === 'racing', null, { timeout: 15000 });

console.log('errors:', errs.length ? errs.slice(0, 8) : 'none');
await browser.close();
