// Headless check: GLB car wheels really spin with the car (delta angle ≈ distance / wheel radius).
// Usage: node scripts/wheelrotationtest.mjs [url]
import { chromium } from 'playwright-core';

const exe = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const url = process.argv[2] ?? 'http://127.0.0.1:5173/';
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 960, height: 640 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(e.message));

await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 60000 });

const pivotCounts = await page.evaluate(async () => {
  const mod = await import('/src/graphics/glbCars.ts');
  const out = {};
  for (const cfg of mod.CAR_CONFIGS) {
    const v = await mod.getCarVisual(cfg.id);
    out[cfg.id] = (v.glbWheels || []).length;
  }
  return out;
});
console.log('wheel pivots per car:', JSON.stringify(pivotCounts));

await page.evaluate(() => {
  localStorage.setItem('neonapex.lobby', JSON.stringify({ carId: 'amg-gt3', trackId: 'times-square', mode: 'race', difficulty: 'normal', rubberBand: false }));
});
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 60000 });
await page.waitForFunction(() => {
  const g = window.__neonApex;
  return g.mapId === 'times-square' && g.mapVisual && g.mapVisual.id === 'times-square' && !!g.track.barrierOffsets;
}, null, { timeout: 120000 });
await page.evaluate(() => window.__neonApex.startRaceFromMenu());
await page.waitForFunction(() => window.__neonApex.screen === 'race', null, { timeout: 20000 });

const result = await page.evaluate(async () => {
  const g = window.__neonApex;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const angleOf = (q) => 2 * Math.acos(Math.min(1, Math.abs(q.w)));
  const qInv = (q) => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });
  const qMul = (a, b) => ({
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  });
  const delta = (q0, q1) => angleOf(qMul(qInv(q0), q1));
  // Wait for countdown to finish so both player and AI can move.
  while (g.race.phase !== 'racing') await wait(50);
  const racers = g.racers.filter((r) => r.visual.glbWheels && r.visual.glbWheels.length);
  const prevQ = racers.map((r) => r.visual.glbWheels.map((w) => ({ x: w.node.quaternion.x, y: w.node.quaternion.y, z: w.node.quaternion.z, w: w.node.quaternion.w })));
  const spin = racers.map(() => [0, 0, 0, 0]);
  const start = racers.map((r) => { const p = r.vehicle.body.translation(); return { x: p.x, z: p.z }; });
  let dist = racers.map(() => 0);
  const last = start.map((p) => ({ ...p }));
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'w', bubbles: true }));
  for (let f = 0; f < 150; f++) {
    await new Promise((r) => requestAnimationFrame(r));
    racers.forEach((r, i) => {
      const p = r.vehicle.body.translation();
      dist[i] += Math.hypot(p.x - last[i].x, p.z - last[i].z);
      last[i] = { x: p.x, z: p.z };
      r.visual.glbWheels.forEach((w, k) => {
        const q = w.node.quaternion;
        const cur = { x: q.x, y: q.y, z: q.z, w: q.w };
        spin[i][k] += delta(prevQ[i][k], cur);
        prevQ[i][k] = cur;
      });
    });
  }
  window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', key: 'w', bubbles: true }));
  const out = racers.map((r, i) => {
    const deltas = spin[i];
    const expected = dist[i] / 0.36;
    return {
      name: r.name,
      wheels: r.visual.glbWheels.length,
      distance: +dist[i].toFixed(2),
      deltaAvg: +(deltas.reduce((a, b) => a + b, 0) / deltas.length).toFixed(2),
      deltaMin: +Math.min(...deltas).toFixed(2),
      expected: +expected.toFixed(2),
      ratio: +(deltas.reduce((a, b) => a + b, 0) / deltas.length / Math.max(expected, 1e-6)).toFixed(3),
    };
  });
  // Steering check: front pivots should rotate around Y when steering while moving.
  const player = g.racers[0];
  const p0 = player.visual.glbWheels[0].node.quaternion.clone();
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'w', bubbles: true }));
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA', key: 'a', bubbles: true }));
  for (let f = 0; f < 25; f++) await new Promise((r) => requestAnimationFrame(r));
  window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyA', key: 'a', bubbles: true }));
  window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', key: 'w', bubbles: true }));
  const p1 = player.visual.glbWheels[0].node.quaternion.clone();
  return { out, steerDelta: +delta(p0, p1).toFixed(2), playerSteerAngle: +player.vehicle.steerAngle.toFixed(3) };
});

console.log(JSON.stringify(result, null, 1));
console.log('console errors:', errors.length ? errors.slice(0, 5) : 'none');
await browser.close();

let failed = errors.length > 0;
for (const [id, n] of Object.entries(pivotCounts)) {
  if (!['w17', 'old-rusty', 'stylized'].includes(id) && n !== 4) failed = true;
}
for (const r of result.out) {
  if (!(r.deltaAvg > 0) || !(r.deltaMin > 0)) failed = true;
  if (r.distance > 3 && (r.ratio < 0.7 || r.ratio > 1.3)) failed = true;
}
if (result.out.length < 2) failed = true;
console.log(failed ? 'FAIL' : 'OK: wheels spin with car speed on player and AI');
process.exit(failed ? 1 : 0);
