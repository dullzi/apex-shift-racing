/**
 * Content-shot tour renderer for all 16 GLB maps (3 shots per map: hero / road / action).
 * Drives the real game in headless Chrome: loads each map as a race, forces high quality,
 * hides the HUD/cars for scenic frames and renders from a free cinematic camera, or lets the
 * race run and shoots a chase-style action frame with the cars in view.
 *
 *   node scripts/shot-all-maps-tour.mjs --url http://127.0.0.1:5190/ --out .scratch/tour
 *   node scripts/shot-all-maps-tour.mjs --url ... --spec spec.json --out dir
 *   node scripts/shot-all-maps-tour.mjs --explore --maps desert_canyon_run --out .scratch/explore
 *
 * spec.json: { "shots": [{ "map": "...", "name": "...", "pos": [x,y,z], "look": [x,y,z], "fov": 50 }] }
 * Action shots use: { "map": "...", "name": "...", "action": { "back": 7, "up": 2.4, "side": 2, "fov": 55, "hud": true, "warm": 8000 } }
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const arg = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const flag = (name) => args.includes(`--${name}`);
const url = arg('url', 'http://127.0.0.1:5190/');
const outDir = arg('out', '.scratch/tour');
const specFile = arg('spec', '');
const width = Number(arg('w', 1920));
const height = Number(arg('h', 1080));
const only = arg('maps', '');
const explore = flag('explore');
fs.mkdirSync(outDir, { recursive: true });

const ALL_MAPS = [
  'alpine_village_track', 'arctic_outpost', 'coastal_highway', 'desert_canyon_run',
  'dragon_citadel', 'dragon_hoard', 'harbor_terminal', 'isekai_battlefield',
  'kyoto_track', 'map-gunung', 'map-pantai-lengkap', 'quarry_labyrinth',
  'rainforest_track', 'skyreach_sanctum', 'sunken_dam', 'times-square',
];

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--ignore-gpu-blocklist', '--disable-frame-rate-limit', '--force-device-scale-factor=1'] });
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('[console] ' + m.text()); });

await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 60000 });
await page.waitForTimeout(1500);

await page.evaluate(() => {
  const add = (id, text) => {
    const style = document.createElement('style');
    style.id = id;
    style.textContent = text;
    document.head.appendChild(style);
  };
  add('shot-hide-menu', '#menu-root,#versus-hud,#promo-ui,#boot-loading,#race-loading,.menu-screen,#garage-root,#toast,#pause,#countdown{display:none!important}');
  add('shot-hide-hud', '#hud{display:none!important}');
});

let currentMap = null;
async function loadMap(id) {
  if (currentMap === id) return;
  if (currentMap) {
    await page.evaluate(() => { const g = window.__neonApex; g.renderer.setAnimationLoop(null); });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    await page.evaluate(() => document.querySelector('#pause-home')?.click());
    await page.waitForFunction(() => window.__neonApex.screen === 'home', null, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(500);
  }
  await page.evaluate((id) => window.__neonApex.setMap(id), id);
  await page.waitForTimeout(2600);
  await page.evaluate(() => { const g = window.__neonApex; if (g.screen !== 'race') g.startRaceFromMenu(); });
  await page.waitForFunction((id) => { const g = window.__neonApex; return g.screen === 'race' && g.mapId === id && g.mapVisual && g.mapVisual.id === id; }, id, { timeout: 120000 });
  await page.evaluate(() => {
    const g = window.__neonApex;
    try { g.applyQuality('high'); } catch { /* private */ }
    for (const r of g.racers) r.visual.group.visible = false;
  });
  // Let the scene warm up (shadows, shader variants, harbor cranes / water).
  await page.waitForTimeout(4200);
  currentMap = id;
}

async function capture(name) {
  const res = await page.evaluate(async () => {
    const g = window.__neonApex;
    g.renderer.setAnimationLoop(null);
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    for (let i = 0; i < 3; i++) g.composer.render();
    const dataUrl = g.renderer.domElement.toDataURL('image/png');
    return { dataUrl, cam: g.cameraRig.camera.position.toArray().map((v) => +v.toFixed(1)), calls: g.renderer.info.render.calls, tris: g.renderer.info.render.triangles };
  });
  const file = path.join(outDir, `${name}.png`);
  fs.writeFileSync(file, Buffer.from(res.dataUrl.split(',')[1], 'base64'));
  console.log(`shot ${name} cam=${JSON.stringify(res.cam)} calls=${res.calls} tris=${res.tris} -> ${file}`);
}

async function shootStatic(s) {
  await page.evaluate(async (s) => {
    const g = window.__neonApex;
    const style = document.getElementById('shot-hide-hud');
    if (style) style.disabled = false;
    for (const r of g.racers) r.visual.group.visible = false;
    let pos = s.pos, look = s.look;
    if (s.road) {
      const samples = g.track.samples;
      const idx = Math.floor(samples.length * s.road.at) % samples.length;
      const ahead = samples[(idx + (s.road.ahead ?? 12)) % samples.length];
      const here = samples[idx];
      pos = [here.pos.x + (s.road.dx ?? 0), here.pos.y + (s.road.up ?? 3), here.pos.z + (s.road.dz ?? 0)];
      look = [ahead.pos.x + (s.road.lookDx ?? 0), ahead.pos.y + (s.road.lookUp ?? 2), ahead.pos.z + (s.road.lookDz ?? 0)];
    }
    const cam = g.cameraRig.camera;
    cam.fov = s.fov ?? 50;
    cam.near = s.near ?? 0.3;
    cam.far = s.far ?? 6000;
    cam.position.set(pos[0], pos[1], pos[2]);
    cam.lookAt(look[0], look[1], look[2]);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }, s);
  await capture(s.name);
  await page.evaluate(() => { const st = document.getElementById('shot-hide-hud'); if (st) st.disabled = false; });
}

async function shootAction(s) {
  const a = s.action ?? {};
  await page.evaluate(async (a) => {
    const g = window.__neonApex;
    const style = document.getElementById('shot-hide-hud');
    if (style) style.disabled = !!a.hud;
    const samples = g.track.samples;
    const N = samples.length;
    const place = (r, frac, lateral) => {
      const idx = ((Math.floor(frac * N) % N) + N) % N;
      const smp = samples[idx];
      const p = smp.pos.clone();
      p.x += smp.right.x * lateral;
      p.z += smp.right.z * lateral;
      const yaw = Math.atan2(smp.tangent.x, smp.tangent.z);
      r.vehicle.reset(p.x, p.y + 0.75, p.z, yaw);
      const q = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
      r.visual.group.quaternion.set(q.x, q.y, q.z, q.w);
      r.visual.group.visible = true;
      r.renderPos.set(p.x, p.y + 0.75, p.z);
      r.renderQuat.set(q.x, q.y, q.z, q.w);
      r.prevQuat.set(q.x, q.y, q.z, q.w);
      r.curQuat.set(q.x, q.y, q.z, q.w);
      r.prevPos.copy(r.renderPos);
      r.curPos.copy(r.renderPos);
      r.forward.copy(smp.tangent).setY(0).normalize();
    };
    const others = a.others ?? [];
    g.racers.forEach((r, i) => {
      if (i === 0) place(r, a.at ?? 0.4, a.lateral ?? 0);
      else if (others[i - 1]) place(r, (a.at ?? 0.4) + others[i - 1].df, others[i - 1].lat ?? 0);
      else r.visual.group.visible = false;
    });
    // Two real game frames so the car visuals (wheels, headlights, body pose) sync from physics.
    const t = performance.now();
    g.frame(t);
    g.frame(t + 16);
    for (let i = 0; i < 2; i++) await new Promise((res) => requestAnimationFrame(res));
    const r = g.racers[a.car ?? 0];
    const p = r.renderPos.clone();
    const f = r.forward.clone();
    f.y = 0;
    f.normalize();
    const right = { x: -f.z, z: f.x };
    const cam = g.cameraRig.camera;
    cam.fov = a.fov ?? 52;
    cam.near = 0.2;
    cam.far = 6000;
    const back = a.back ?? 6.5, up = a.up ?? 2.2, side = a.side ?? 0;
    cam.position.set(p.x - f.x * back + right.x * side, p.y + up, p.z - f.z * back + right.z * side);
    const ahead = a.ahead ?? 12, lookUp = a.lookUp ?? 1.0;
    cam.lookAt(p.x + f.x * ahead + right.x * side * 0.4, p.y + lookUp, p.z + f.z * ahead + right.z * side * 0.4);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }, a);
  await capture(s.name);
  await page.evaluate(() => {
    const style = document.getElementById('shot-hide-hud');
    if (style) style.disabled = false;
    for (const r of window.__neonApex.racers) r.visual.group.visible = false;
  });
}

if (explore) {
  const maps = only ? only.split(',') : ALL_MAPS;
  const allInfo = {};
  for (const map of maps) {
    await loadMap(map);
    const info = await page.evaluate(() => {
      const g = window.__neonApex;
      const t = g.track;
      let minY = Infinity, maxY = -Infinity;
      for (const s of t.samples) { minY = Math.min(minY, s.pos.y); maxY = Math.max(maxY, s.pos.y); }
      return { length: t.length, samples: t.samples.length, halfWidth: t.halfWidth, bounds: t.bounds, minY, maxY, start: t.start.pos.toArray() };
    });
    console.log('INFO', map, JSON.stringify(info));
    allInfo[map] = info;
    const cx = (info.bounds.minX + info.bounds.maxX) / 2;
    const cz = (info.bounds.minZ + info.bounds.maxZ) / 2;
    const span = Math.max(info.bounds.maxX - info.bounds.minX, info.bounds.maxZ - info.bounds.minZ);
    await shootStatic({ name: `${map}--top`, pos: [cx, info.maxY + span * 0.7, cz + 1], look: [cx, info.maxY, cz], fov: 55 });
    for (let k = 0; k < 4; k++) {
      const ang = (Math.PI / 2) * k + Math.PI / 4;
      const r = span * 0.62;
      await shootStatic({
        name: `${map}--ring${k}`,
        pos: [cx + Math.cos(ang) * r, info.maxY + span * 0.28, cz + Math.sin(ang) * r],
        look: [cx, info.maxY * 0.6, cz],
        fov: 55,
      });
    }
    const road = await page.evaluate(() => {
      const g = window.__neonApex;
      return g.track.samples.map((s, i) => ({ i, pos: s.pos.toArray(), tan: s.tangent.toArray() }));
    });
    for (const frac of [0.12, 0.37, 0.62, 0.87]) {
      const idx = Math.floor(road.length * frac) % road.length;
      const ahead = road[(idx + 12) % road.length];
      const here = road[idx];
      await shootStatic({
        name: `${map}--road-${Math.round(frac * 100)}`,
        pos: [here.pos[0], here.pos[1] + 3.0, here.pos[2]],
        look: [ahead.pos[0], ahead.pos[1] + 2.0, ahead.pos[2]],
        fov: 60,
      });
    }
    fs.writeFileSync(path.join(outDir, 'info.json'), JSON.stringify(allInfo, null, 2));
  }
  console.log('errors:', errors.length ? errors.slice(0, 6) : 'none');
  await browser.close();
  process.exit(0);
}

let shots;
if (specFile) {
  shots = JSON.parse(fs.readFileSync(specFile, 'utf8')).shots;
} else {
  const mod = await import('./shot-all-maps-tour-sights.mjs');
  shots = mod.SHOTS;
}
if (only) shots = shots.filter((s) => only.split(',').includes(s.map));

const byMap = new Map();
for (const s of shots) { if (!byMap.has(s.map)) byMap.set(s.map, []); byMap.get(s.map).push(s); }

for (const [map, list] of byMap) {
  await loadMap(map);
  for (const s of list) {
    if (s.action) await shootAction(s);
    else await shootStatic(s);
  }
}
console.log('errors:', errors.length ? errors.slice(0, 6) : 'none');
await browser.close();
