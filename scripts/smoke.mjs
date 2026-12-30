import { chromium } from 'playwright-core';
import fs from 'node:fs';

const exe = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const url = process.argv[2] ?? 'http://127.0.0.1:5173/';
const outDir = '.scratch';
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: exe,
  headless: true,
  args: ['--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));

await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 30000 });
await page.waitForTimeout(1500);

const state = () => page.evaluate(() => {
  const g = window.__neonApex;
  const t = g.vehicle.telemetry;
  return {
    speed: +t.speedKmh.toFixed(1), gear: t.gear, nitro: +t.nitro.toFixed(2), sliding: t.sliding,
    slipDeg: +(t.slipAngle * 57.3).toFixed(1), cam: g.cameraRig.mode,
    pos: g.vehicle.body.translation(), yaw: +(Math.atan2(2 * g.vehicle.body.rotation().y * g.vehicle.body.rotation().w, 1 - 2 * g.vehicle.body.rotation().y ** 2) * 57.3).toFixed(0),
    fps: document.getElementById('hud-fps').textContent, paused: !document.getElementById('pause').classList.contains('hidden'),
    speedText: document.getElementById('hud-speed').textContent,
  };
});

console.log('boot:', JSON.stringify(await state()));
await page.screenshot({ path: `${outDir}/01-boot.png` });

// accelerate straight
await page.keyboard.down('w');
await page.waitForTimeout(3000);
console.log('throttle 3s:', JSON.stringify(await state()));
await page.screenshot({ path: `${outDir}/02-accel.png` });

// steer right
await page.keyboard.down('d');
await page.waitForTimeout(900);
console.log('steer right 0.9s:', JSON.stringify(await state()));
await page.screenshot({ path: `${outDir}/03-turn.png` });
await page.keyboard.up('d');

// handbrake drift
await page.keyboard.down('a');
await page.waitForTimeout(120);
await page.keyboard.down(' ');
await page.waitForTimeout(450);
console.log('handbrake drift:', JSON.stringify(await state()));
await page.screenshot({ path: `${outDir}/04-drift.png` });
await page.keyboard.up(' ');
await page.waitForTimeout(600);
console.log('drift hold:', JSON.stringify(await state()));
await page.keyboard.up('a');
await page.keyboard.up('w');
await page.waitForTimeout(800);

// camera modes
await page.keyboard.press('c');
await page.waitForTimeout(400);
console.log('camera 2:', JSON.stringify(await state()));
await page.screenshot({ path: `${outDir}/05-hood.png` });
await page.keyboard.press('c');
await page.waitForTimeout(400);
console.log('camera 3:', JSON.stringify(await state()));
await page.screenshot({ path: `${outDir}/06-interior.png` });
await page.keyboard.press('c');

// nitro
await page.keyboard.down('w');
await page.waitForTimeout(1500);
await page.keyboard.down('Shift');
await page.waitForTimeout(700);
console.log('nitro:', JSON.stringify(await state()));
await page.keyboard.up('Shift');
await page.keyboard.up('w');

// pause
await page.keyboard.press('Escape');
await page.waitForTimeout(250);
console.log('paused:', JSON.stringify(await state()));
await page.screenshot({ path: `${outDir}/07-pause.png` });
await page.keyboard.press('Escape');
await page.waitForTimeout(200);

// reset
await page.keyboard.press('r');
await page.waitForTimeout(300);
console.log('after reset:', JSON.stringify(await state()));

console.log('console errors/warnings:', errors.length ? errors.slice(0, 10) : 'none');
await browser.close();
