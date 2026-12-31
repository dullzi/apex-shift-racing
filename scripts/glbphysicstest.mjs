// Headless end-to-end physics check on real GLB maps: barrier containment, no launch, no sink.
// Usage: node scripts/glbphysicstest.mjs [url] [mapId ...]
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const exe = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const url = process.argv[2] ?? 'http://127.0.0.1:5188/';
const defaultMaps = ['harbor_terminal', 'kyoto_track', 'alpine_village_track', 'sunken_dam', 'desert_canyon_run'];
const maps = process.argv.slice(3).length ? process.argv.slice(3) : defaultMaps;

const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(e.message));

await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 60000 });

async function injectHelper() {
  await page.evaluate(() => {
    window.__roadY = (road, x, z) => {
      const p = road.positions;
      const ix = road.indices;
      let best = -Infinity;
      for (let t = 0; t < ix.length; t += 3) {
        const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3;
        const ax = p[a], az = p[a + 2], bx = p[b], bz = p[b + 2], cx = p[c], cz = p[c + 2];
        const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
        if (Math.abs(d) < 1e-12) continue;
        const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d;
        const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
        const w = 1 - u - v;
        if (u < -0.001 || v < -0.001 || w < -0.001) continue;
        const y = u * p[a + 1] + v * p[b + 1] + w * p[c + 1];
        if (y > best) best = y;
      }
      return best;
    };
  });
}

const report = [];
for (const id of maps) {
  await page.evaluate((mapId) => {
    localStorage.setItem('neonapex.lobby', JSON.stringify({ carId: 'amg-gt3', trackId: mapId, mode: 'timetrial', difficulty: 'normal', rubberBand: false }));
  }, id);
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 60000 });
  await page.waitForFunction(
    (mapId) => {
      const g = window.__neonApex;
      return g.mapId === mapId && g.mapVisual && g.mapVisual.id === mapId && !!g.track.barrierOffsets && !!g.mapVisual.road;
    },
    id,
    { timeout: 120000 },
  );
  await injectHelper();
  await page.evaluate(() => window.__neonApex.startRaceFromMenu());
  await page.waitForFunction(() => window.__neonApex.screen === 'race', null, { timeout: 15000 });

  const result = await page.evaluate(async (mapId) => {
    const g = window.__neonApex;
    const track = g.track;
    const road = g.mapVisual.road;
    const n = track.samples.length;
    const barrier = (s) => {
      const i = ((Math.round((((s % track.length) + track.length) % track.length) / track.ds) % n) + n) % n;
      return track.barrierOffsets[i];
    };
    const roadYAt = (s) => {
      const i = ((Math.round((((s % track.length) + track.length) % track.length) / track.ds) % n) + n) % n;
      return track.roadY[i];
    };
    const sampleAt = (s) => {
      const f = (((s % track.length) + track.length) % track.length) / track.ds;
      const i0 = Math.floor(f) % n, i1 = (i0 + 1) % n, t = f - Math.floor(f);
      const a = track.samples[i0], b = track.samples[i1];
      return {
        x: a.pos.x + (b.pos.x - a.pos.x) * t,
        z: a.pos.z + (b.pos.z - a.pos.z) * t,
        y: a.pos.y + (b.pos.y - a.pos.y) * t,
        tx: a.tangent.x + (b.tangent.x - a.tangent.x) * t,
        tz: a.tangent.z + (b.tangent.z - a.tangent.z) * t,
        rx: a.right.x, rz: a.right.z,
      };
    };
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const maxLat = [], maxAlt = [], sink = [], visGap = [];
    let maxBarrierOvershoot = -Infinity;
    const tests = [];
    const positions = [];
    for (let k = 0; k < 8; k++) positions.push((k + 0.5) * track.length / 8);

    for (const s of positions) {
      for (const side of [-1, 1]) {
        const sm = sampleAt(s);
        const yaw = Math.atan2(sm.rx * side, sm.rz * side);
        const speed = 68;
        g.vehicle.reset(sm.x, roadYAt(s) + 0.75, sm.z, yaw);
        g.vehicle.body.setLinvel({ x: Math.sin(yaw) * speed, y: 0, z: Math.cos(yaw) * speed }, true);
        let peakLat = 0, peakAlt = -Infinity, minGap = Infinity, lastGap = null;
        let hint = -1;
        let overshoot = -Infinity;
        const frames = 70;
        for (let f = 0; f < frames; f++) {
          await new Promise((r) => requestAnimationFrame(r));
          const p = g.vehicle.body.translation();
          // nearest sample
          let best = 0, bd = Infinity;
          for (let i = 0; i < n; i++) {
            const q = track.samples[i].pos;
            const d = (q.x - p.x) ** 2 + (q.z - p.z) ** 2;
            if (d < bd) { bd = d; best = i; }
          }
          hint = best;
          const smp = track.samples[hint];
          const lat = Math.abs((p.x - smp.pos.x) * smp.right.x + (p.z - smp.pos.z) * smp.right.z);
          const lim = track.barrierOffsets[hint];
          if (lat > peakLat) peakLat = lat;
          if (lat - lim > overshoot) overshoot = lat - lim;
          const alt = p.y - track.roadY[hint];
          if (alt > peakAlt) peakAlt = alt;
          // visible road height under the car
          const vy = window.__roadY(road, p.x, p.z);
          if (Number.isFinite(vy)) {
            const gap = p.y - vy;
            if (gap < minGap) minGap = gap;
            lastGap = gap;
            if (vy !== null) visGap.push(gap);
          }
        }
        tests.push({ s: Math.round(s), side, peakLat: +peakLat.toFixed(2), lim: +barrier(s).toFixed(2), overshoot: +overshoot.toFixed(2), peakAlt: +peakAlt.toFixed(2), minGap: +minGap.toFixed(2) });
        maxBarrierOvershoot = Math.max(maxBarrierOvershoot, overshoot);
        maxLat.push(peakLat);
        maxAlt.push(peakAlt);
        sink.push(minGap);
      }
    }
    // Full-throttle NOS lap segment to check no flying over seams.
    let nosAlt = -Infinity, nosSink = Infinity;
    g.vehicle.reset(track.samples[0].pos.x, track.roadY[0] + 0.75, track.samples[0].pos.z, Math.atan2(track.samples[0].tangent.x, track.samples[0].tangent.z));
    const keys = (type) => {
      window.dispatchEvent(new KeyboardEvent(type, { code: 'KeyW', key: 'w', bubbles: true }));
    };
    keys('keydown');
    for (let f = 0; f < 240; f++) {
      await new Promise((r) => requestAnimationFrame(r));
      const p = g.vehicle.body.translation();
      const vy = window.__roadY(road, p.x, p.z);
      if (Number.isFinite(vy)) {
        nosAlt = Math.max(nosAlt, p.y - vy);
        nosSink = Math.min(nosSink, p.y - vy);
      }
    }
    keys('keyup');
    return {
      mapId,
      barrierLimits: { min: +Math.min(...track.barrierOffsets).toFixed(2), max: +Math.max(...track.barrierOffsets).toFixed(2) },
      halfWidth: +track.halfWidth.toFixed(2),
      maxBarrierOvershoot: +maxBarrierOvershoot.toFixed(2),
      maxAlt: +Math.max(...maxAlt).toFixed(2),
      minBodyGapAboveVisibleRoad: +Math.min(...sink).toFixed(2),
      nosMaxAlt: +nosAlt.toFixed(2),
      nosMinGap: +nosSink.toFixed(2),
      tests: tests.length,
      passes: tests.filter((t) => t.overshoot <= 0.6 && t.peakAlt <= 3.0 && t.minGap >= 0.15).length,
      worst: tests.sort((a, b) => b.overshoot - a.overshoot).slice(0, 2),
    };
  }, id);
  console.log(JSON.stringify(result));
  report.push(result);
}

await browser.close();
fs.mkdirSync('.scratch', { recursive: true });
fs.writeFileSync('.scratch/glbphysics.json', JSON.stringify({ report, errors }, null, 2));
if (errors.length) console.log('console errors:', errors.slice(0, 5));
let failed = 0;
for (const r of report) {
  if (r.maxBarrierOvershoot > 0.6 || r.maxAlt > 3.0 || r.minBodyGapAboveVisibleRoad < 0.15) failed++;
}
console.log(failed ? `FAIL: ${failed} map(s)` : 'OK: all GLB maps contained at high speed, no launch, no sink');
process.exit(failed ? 1 : 0);
