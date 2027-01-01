// Screenshots for the wheel audit: a car turning at low speed and at NOS speed,
// plus close-ups of the 3 cars whose wheels used to be merged into shared meshes.
// Usage: node scripts/shot-wheels.mjs [url] [outDir]
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const exe = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const url = process.argv[2] ?? 'http://127.0.0.1:5173/';
const outDir = process.argv[3] ?? '.scratch/wheelshots';
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 60000 });
await page.evaluate(() => {
  localStorage.setItem(
    'neonapex.lobby',
    JSON.stringify({ carId: 'w17', trackId: 'times-square', mode: 'race', difficulty: 'normal', rubberBand: false }),
  );
});
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 60000 });
await page.waitForFunction(
  () => {
    const g = window.__neonApex;
    return g.mapId === 'times-square' && g.mapVisual && g.mapVisual.id === 'times-square' && !!g.track.barrierOffsets;
  },
  null,
  { timeout: 120000 },
);
await page.evaluate(() => window.__neonApex.startRaceFromMenu());
await page.waitForFunction(() => window.__neonApex.screen === 'race', null, { timeout: 20000 });

const shots = [
  { name: 'slk55-turning-left', car: 'slk55', keys: ['ArrowUp', 'ArrowLeft'], frames: 45, mode: 'chase' },
  { name: 'slk55-nos-speed', car: 'slk55', keys: ['ArrowUp', 'ShiftLeft'], frames: 45, mode: 'chase' },
  { name: 'amg-gt3-turning-right', car: 'amg-gt3', keys: ['ArrowUp', 'ArrowRight'], frames: 45, mode: 'chase' },
  { name: 'amg-gt3-nos-speed', car: 'amg-gt3', keys: ['ArrowUp', 'ShiftLeft'], frames: 45, mode: 'chase' },
  { name: 'w17-wheel-closeup', car: 'w17', keys: ['ArrowUp', 'ArrowLeft'], frames: 35, mode: 'wheel' },
  { name: 'old-rusty-wheel-closeup', car: 'old-rusty', keys: ['ArrowUp', 'ArrowRight'], frames: 35, mode: 'wheel' },
  { name: 'stylized-wheel-closeup', car: 'stylized', keys: ['ArrowUp', 'ArrowLeft'], frames: 35, mode: 'wheel' },
];

for (const s of shots) {
  await page.evaluate(async (s) => {
    const g = window.__neonApex;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    const kd = (code) => window.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, bubbles: true }));
    const ku = (code) => window.dispatchEvent(new KeyboardEvent('keyup', { code, key: code, bubbles: true }));
    for (const c of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'KeyR']) ku(c);
    await g.setCarId(s.car);
    for (let i = 0; i < 120 && g.player.visual.id !== s.car; i++) await wait(50);
    if (g.race.phase !== 'racing') while (g.race.phase !== 'racing') await wait(50);
    g.resetToCheckpoint();
    for (let f = 0; f < 20; f++) await frame();
    for (const k of s.keys) kd(k);
    for (let f = 0; f < s.frames; f++) await frame();
    g.renderer.setAnimationLoop(null);
    const group = g.player.visual.group;
    group.updateMatrixWorld(true);
    const c = group.position;
    const q = group.quaternion;
    const rot = (x, y, z) => {
      // rotate offset by the car's quaternion (yaw-only cars, but do it properly)
      const ix = q.w * x + q.y * z - q.z * y;
      const iy = q.w * y + q.z * x - q.x * z;
      const iz = q.w * z + q.x * y - q.y * x;
      const iw = -q.x * x - q.y * y - q.z * z;
      return [
        ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
        iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z,
        iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x,
      ];
    };
    const off = s.mode === 'wheel' ? [-2.6, 0.35, 2.7] : [3.2, 1.3, -5.4];
    const look = s.mode === 'wheel' ? [-0.8, -0.25, 1.2] : [0, 0.1, 1.6];
    const o = rot(...off);
    const l = rot(...look);
    const cam = g.cameraRig.camera;
    cam.position.set(c.x + o[0], c.y + o[1], c.z + o[2]);
    cam.lookAt(c.x + l[0], c.y + l[1], c.z + l[2]);
    g.renderer.render(g.scene, cam);
    for (const k of s.keys) ku(k);
  }, s);
  await page.screenshot({ path: `${outDir}/${s.name}.png` });
  console.log('shot', s.name);
  // resume the loop for the next shot
  await page.evaluate(() => {
    const g = window.__neonApex;
    g.renderer.setAnimationLoop((now) => g.frame(now));
  });
  await page.waitForTimeout(150);
}
console.log('errors:', errors.length ? errors.slice(0, 5) : 'none');
await browser.close();
