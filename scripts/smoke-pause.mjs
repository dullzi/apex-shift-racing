import { chromium } from 'playwright-core';

const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('pageerror', (e) => errs.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('[console.error] ' + m.text()); });
await page.goto(process.env.APP_URL ?? 'http://127.0.0.1:5173/', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 40000 });
await page.waitForTimeout(600);

const state = () => page.evaluate(() => {
  const g = window.__neonApex;
  return {
    screen: g.screen,
    paused: g.paused,
    home: g.home,
    phase: g.race.phase,
    lap: g.race.lap,
    totalTime: g.race.totalTime,
    car: document.getElementById('hud-car').textContent,
    mode: g.mode,
    difficulty: g.difficulty,
    rubberBand: g.rubberBand,
    pauseVisible: !document.getElementById('pause').classList.contains('hidden'),
    menuVisible: !document.getElementById('menu-root').classList.contains('hidden'),
    menuScreen: document.querySelector('.menu-screen.active')?.dataset.screen ?? null,
    resultsVisible: !document.getElementById('results').classList.contains('hidden'),
    hudModePanel: document.querySelectorAll('#hud .mode-panel, #hud .help').length,
  };
});

// 1. New pre-race flow: Home -> pilih mobil -> setup -> difficulty -> start.
const home = await state();
console.log('home: screen=', home.menuScreen, 'gameScreen=', home.screen, 'hudOldPanels=', home.hudModePanel);
await page.click('.menu-screen.active [data-action="cars"]');
await page.waitForTimeout(150);
await page.click('#car-strip button[data-car="amg-gt3"]');
await page.waitForTimeout(200);
await page.click('.menu-screen.active [data-action="setup"]');
await page.waitForTimeout(150);
const setup = await state();
console.log('setup: screen=', setup.menuScreen, 'car=', setup.car);
await page.click('#menu-diff-group button[data-diff="hard"]');
await page.click('#menu-rb-toggle');
await page.waitForTimeout(120);
const setup2 = await state();
console.log('setup changed: difficulty=', setup2.difficulty, 'rubberBand=', setup2.rubberBand);
await page.click('#menu-rb-toggle');
await page.click('#menu-diff-group button[data-diff="normal"]');
await page.waitForTimeout(100);
await page.screenshot({ path: '.scratch/49-setup.png' });
await page.click('.menu-screen.active [data-action="start"]');
await page.waitForFunction(() => window.__neonApex.screen === 'race' && window.__neonApex.race.phase === 'racing', null, { timeout: 20000 });
await page.waitForTimeout(800);
const race = await state();
console.log('race: screen=', race.screen, 'menuVisible=', race.menuVisible, 'hudOldPanels=', race.hudModePanel);

// 2. Pause with Esc; simulation and clock freeze.
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
const p1 = await state();
await page.screenshot({ path: '.scratch/50-pause.png' });
await page.waitForTimeout(700);
const p2 = await state();
console.log('pause visible:', p1.pauseVisible, 'paused:', p1.paused, 'clock frozen:', p1.totalTime === p2.totalTime);
console.log('pause has old controls:', await page.evaluate(() => !!document.querySelector('#pause-mode-group, #pause-diff-group, #pause-rb-toggle')));

// 3. Kontrol toggle inside pause.
await page.click('#pause-help');
await page.waitForTimeout(120);
const ctrlOpen = await page.evaluate(() => !document.getElementById('pause-controls').classList.contains('hidden'));
await page.screenshot({ path: '.scratch/50b-pause-kontrol.png' });
await page.click('#pause-help');
const ctrlClosed = await page.evaluate(() => document.getElementById('pause-controls').classList.contains('hidden'));
console.log('kontrol toggle:', ctrlOpen, '->', ctrlClosed);

// 4. Car switch from pause, then resume.
await page.click('#pause-car-group button[data-car="stylized"]');
await page.waitForTimeout(150);
const sc = await state();
console.log('car via pause:', sc.car);
await page.click('#pause-resume');
await page.waitForTimeout(700);
const r1 = await state();
console.log('resume: pauseVisible=', r1.pauseVisible, 'clock running=', r1.totalTime > p2.totalTime);

// 5. Restart from pause resets lap, timer, phase and closes pause.
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
await page.click('#pause-restart');
await page.waitForTimeout(300);
const rs = await state();
console.log('restart: phase=', rs.phase, 'lap=', rs.lap, 'time=', rs.totalTime.toFixed(3), 'pauseVisible=', rs.pauseVisible);

// 6. Home from pause returns to menu flow; BALAP goes to setup, start returns fresh race.
await page.waitForFunction(() => window.__neonApex.race.phase === 'racing', null, { timeout: 15000 });
await page.waitForTimeout(500);
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
await page.click('#pause-home');
await page.waitForTimeout(200);
const h1 = await state();
await page.screenshot({ path: '.scratch/51-home.png' });
await page.waitForTimeout(600);
const h2 = await state();
console.log('home: menuScreen=', h1.menuScreen, 'menuVisible=', h1.menuVisible, 'pauseVisible=', h1.pauseVisible, 'frozen=', h1.totalTime === h2.totalTime);
await page.click('.menu-screen.active [data-action="race"]');
await page.waitForTimeout(150);
const h3 = await state();
console.log('balap -> screen:', h3.menuScreen);
await page.click('.menu-screen.active [data-action="start"]');
await page.waitForTimeout(300);
const h4 = await state();
console.log('start: screen=', h4.screen, 'menuVisible=', h4.menuVisible, 'phase=', h4.phase, 'lap=', h4.lap, 'time=', h4.totalTime.toFixed(3));

// 7. Controls screen from home.
await page.waitForFunction(() => window.__neonApex.race.phase === 'racing', null, { timeout: 15000 });
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
await page.click('#pause-home');
await page.waitForTimeout(150);
await page.click('.menu-screen.active [data-action="controls"]');
await page.waitForTimeout(150);
console.log('controls screen:', (await state()).menuScreen);
await page.screenshot({ path: '.scratch/52-kontrol.png' });
console.log('errors:', errs.length ? errs.slice(0, 8) : 'none');
await browser.close();
