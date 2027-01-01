// Regression test for the black 3D screen bug: start/restart, first NOS, mid-race
// and WebGL context loss. Verifies the scene light count and shader program count
// stay stable during a race (dynamic light visibility used to force a full shader
// recompile), the frame still renders non-black pixels, and context loss is handled.
import { chromium } from 'playwright-core';

const exe = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const base = process.env.APP_URL || 'http://127.0.0.1:5173/';
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('pageerror', (e) => errs.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('[console.error] ' + m.text()); });

let failed = 0;
const check = (label, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
};

await page.goto(base, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 120000 });
await page.waitForFunction(() => document.body.classList.contains('app-ready'), null, { timeout: 180000 });

const state = () => page.evaluate(() => {
  const g = window.__neonApex;
  let lights = 0;
  g.scene.traverse((o) => { if (o.isLight && o.visible) lights++; });
  return {
    screen: g.screen,
    phase: g.race.phase,
    programs: g.renderer.info.programs.length,
    lights,
    lost: g.renderer.getContext().isContextLost(),
    contextLostFlag: g.contextLost === true,
    nitro: g.vehicle.telemetry.nitroActive,
    kmh: Math.round(g.vehicle.telemetry.speedKmh),
    paused: g.paused,
  };
});

const sampleCanvas = () => page.evaluate(() => {
  const g = window.__neonApex;
  g.renderer.setAnimationLoop(null);
  const was = g.paused;
  g.paused = true;
  g.renderer.setRenderTarget(null);
  if (g.quality === 'high') g.composer.render();
  else g.renderer.render(g.scene, g.cameraRig.camera);
  const gl = g.renderer.getContext();
  const w = gl.drawingBufferWidth;
  const h = gl.drawingBufferHeight;
  const buf = new Uint8Array(4 * 9);
  const pts = [[0.5, 0.5], [0.25, 0.35], [0.75, 0.35], [0.5, 0.75], [0.2, 0.7], [0.8, 0.7], [0.35, 0.5], [0.65, 0.5], [0.5, 0.2]];
  let sum = 0;
  let nonBlack = 0;
  for (let i = 0; i < pts.length; i++) {
    gl.readPixels(Math.floor(w * pts[i][0]), Math.floor(h * pts[i][1]), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf.subarray(i * 4, i * 4 + 4));
    const v = buf[i * 4] + buf[i * 4 + 1] + buf[i * 4 + 2];
    sum += v;
    if (v > 24) nonBlack++;
  }
  g.paused = was;
  g.lastTime = performance.now();
  g.start();
  return { sum, nonBlack, lost: gl.isContextLost() };
});

const startRace = async () => {
  await page.evaluate(() => window.__neonApex.startRaceFromMenu());
  await page.waitForFunction(() => window.__neonApex.screen === 'race' && window.__neonApex.race.phase === 'racing', null, { timeout: 90000 });
  await page.waitForTimeout(400);
};

const driveAndNos = async () => {
  await page.keyboard.down('ArrowUp');
  let kmh = 0;
  for (let i = 0; i < 24; i++) {
    await page.waitForTimeout(250);
    kmh = (await state()).kmh;
    if (kmh > 60) break;
  }
  const before = await state();
  await page.keyboard.down('ShiftLeft');
  await page.waitForFunction(() => window.__neonApex.vehicle.telemetry.nitroActive, null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(600);
  const during = await state();
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.up('ArrowUp');
  await page.waitForTimeout(300);
  return { kmh, before, during };
};

// --- 1. Menu baseline, start race, light + shader stability ---
const menuState = await state();
await startRace();
const raceState = await state();
check('lights constant from menu to race start', menuState.lights === raceState.lights, `${menuState.lights} -> ${raceState.lights}`);
check('context alive after race start', !raceState.lost);

const programsAtStart = raceState.programs;
const drive = await driveAndNos();
check('NOS activates', drive.during.nitro === true, `kmh=${drive.kmh}`);
check('light count unchanged when NOS activates', drive.during.lights === raceState.lights, `${raceState.lights} -> ${drive.during.lights}`);
check('first NOS does not recompile the track (<=5 new programs)', drive.during.programs - drive.before.programs <= 5,
  `${drive.before.programs} -> ${drive.during.programs}`);
check('programs stable from race start through NOS', drive.during.programs - programsAtStart <= 5, `${programsAtStart} -> ${drive.during.programs}`);
const sample = await sampleCanvas();
check('race canvas renders non-black pixels', !sample.lost && sample.nonBlack >= 5, `nonBlack=${sample.nonBlack}/9 sum=${sample.sum}`);
check('context alive after NOS', !(await state()).lost);

// --- 2. Repeated restart (second/third attempt) ---
for (let attempt = 2; attempt <= 3; attempt++) {
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  await page.click('#pause-restart');
  await page.waitForTimeout(400);
  const beforeLight = (await state()).lights;
  await page.waitForFunction(() => window.__neonApex.race.phase === 'racing', null, { timeout: 20000 });
  await page.waitForTimeout(300);
  const s = await state();
  const d = await driveAndNos();
  check(`attempt ${attempt}: still renders and no context loss`, !s.lost && (await state()).lost === false);
  check(`attempt ${attempt}: light count stable`, beforeLight === s.lights && d.during.lights === s.lights,
    `${beforeLight} / ${s.lights} / ${d.during.lights}`);
  check(`attempt ${attempt}: first NOS does not recompile`, d.during.programs - d.before.programs <= 5,
    `${d.before.programs} -> ${d.during.programs}`);
  const smp = await sampleCanvas();
  check(`attempt ${attempt}: canvas non-black`, !smp.lost && smp.nonBlack >= 5, `nonBlack=${smp.nonBlack}/9`);
}

// --- 3. Mid-race quality switch must not recompile everything ---
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
const qBefore = await state();
await page.click('#pause-quality'); // auto -> high
await page.waitForTimeout(300);
const qAfter = await state();
check('quality toggle keeps light count stable', qBefore.lights === qAfter.lights, `${qBefore.lights} -> ${qAfter.lights}`);
await page.click('#pause-quality'); // high -> medium
await page.waitForTimeout(300);
check('quality switch keeps light count stable (medium)', (await state()).lights === qAfter.lights);
await page.click('#pause-resume');
await page.waitForTimeout(300);

// --- 4. WebGL context loss + restore handling ---
const lostResult = await page.evaluate(async () => {
  const g = window.__neonApex;
  const gl = g.renderer.getContext();
  const ext = gl.getExtension('WEBGL_lose_context');
  if (!ext) return { supported: false };
  ext.loseContext();
  await new Promise((r) => setTimeout(r, 500));
  const lost = gl.isContextLost();
  const flagged = g.contextLost === true;
  const paused = g.paused;
  ext.restoreContext();
  const t0 = performance.now();
  while ((gl.isContextLost() || g.contextLost) && performance.now() - t0 < 15000) {
    await new Promise((r) => setTimeout(r, 100));
  }
  await new Promise((r) => setTimeout(r, 500));
  return { supported: true, lost, flagged, paused, restored: !gl.isContextLost(), flagCleared: !g.contextLost, resumed: !g.paused };
});
if (lostResult.supported) {
  check('context loss pauses and flags the game', lostResult.lost && lostResult.flagged && lostResult.paused, JSON.stringify(lostResult));
  check('context restore resumes rendering', lostResult.restored && lostResult.flagCleared && lostResult.resumed, JSON.stringify(lostResult));
  const restoredState = await state();
  check('no context loss after restore', !restoredState.lost);
  const smp = await sampleCanvas();
  check('canvas renders after context restore', !smp.lost && smp.nonBlack >= 4, `nonBlack=${smp.nonBlack}/9`);
} else {
  console.log('SKIP  WEBGL_lose_context unsupported in this browser');
}

check('no console/page errors', errs.length === 0, errs.slice(0, 5).join(' | '));

await browser.close();
console.log(failed ? `FAILED: ${failed} check(s)` : 'OK: black-screen regression checks passed');
process.exit(failed ? 1 : 0);
