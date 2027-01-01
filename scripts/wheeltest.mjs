// Headless wheel audit for all 8 GLB cars: pivot presence, spin vs distance,
// spin sign, front-only steering with the physics sign, and wheel placement
// (no drift from the arch) while driving, turning, at NOS speed, in the air and
// after a checkpoint reset.
// Usage: node scripts/wheeltest.mjs [url]
import { chromium } from 'playwright-core';

const exe = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const url = process.argv[2] ?? 'http://127.0.0.1:5173/';
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 960, height: 640 } });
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

const result = await page.evaluate(async () => {
  const g = window.__neonApex;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  const kd = (code) => window.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, bubbles: true }));
  const ku = (code) => window.dispatchEvent(new KeyboardEvent('keyup', { code, key: code, bubbles: true }));
  const releaseAll = () => ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'KeyR'].forEach(ku);

  const qmul = (a, b) => ({
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  });
  const qinv = (q) => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });
  const qFromAxis = (ax, ay, az, angle) => {
    const s = Math.sin(angle / 2);
    return { x: ax * s, y: ay * s, z: az * s, w: Math.cos(angle / 2) };
  };
  const qAngleX = (dq) => 2 * Math.atan2(dq.x, Math.abs(dq.w) < 1e-9 ? 1e-9 : dq.w);
  const qAngleY = (dq) => 2 * Math.atan2(dq.y, dq.w);
  const yawOf = (q) => Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
  const angleWrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const qOf = (node) => ({ x: node.quaternion.x, y: node.quaternion.y, z: node.quaternion.z, w: node.quaternion.w });

  const racer = g.player;
  let veh = racer.vehicle;
  const visual = () => racer.visual;
  const localCenters = () => {
    const grp = visual().group;
    grp.updateMatrixWorld(true);
    return visual().glbWheels.map((w) => {
      const p = w.node.getWorldPosition(w.node.position.clone());
      const l = grp.worldToLocal(p);
      return { x: l.x, y: l.y, z: l.z };
    });
  };
  const maxCenterDelta = (a, b) => Math.max(...a.map((p, i) => Math.hypot(p.x - b[i].x, p.y - b[i].y, p.z - b[i].z)));

  // Sample n frames while keys are held; returns spin per wheel (rad, signed
  // about the wheel's local X), distance travelled, and placement drift.
  const sample = async (keys, n, opts = {}) => {
    const wheels = visual().glbWheels;
    const rest = localCenters();
    let prevQ = wheels.map((w) => qOf(w.node));
    let prev = veh.body.translation();
    const startPos = { x: prev.x, z: prev.z };
    const startYaw = yawOf(veh.body.rotation());
    let dist = 0;
    let fwdDist = 0;
    let drift = 0;
    let steerMid = null;
    let steerAngleMid;
    let yaw0 = yawOf(veh.body.rotation());
    let yaw = 0;
    let nit = false;
    const prevWheelSpin = veh.wheelSpin.slice();
    let quatErr = 0;
    const expectedQ = (w, i) => {
      const steer = w.front ? clamp(veh.steerAngle, -0.32, 0.32) : 0;
      const spin = veh.wheelSpin[i] * (veh.config.wheels.radius / w.radius);
      return qmul(qmul(w.base, qFromAxis(0, 1, 0, steer)), qFromAxis(1, 0, 0, spin));
    };
    const quatAngle = (a, b) => {
      const dot = Math.min(1, Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w));
      return 2 * Math.acos(dot);
    };
    for (const k of keys) kd(k);
    for (let f = 0; f < n; f++) {
      await frame();
      const cur = veh.body.translation();
      const step = Math.hypot(cur.x - prev.x, cur.z - prev.z);
      dist += step;
      prev = { x: cur.x, y: cur.y, z: cur.z };
      wheels.forEach((w, i) => {
        const q = qOf(w.node);
        const dq = qmul(qinv(prevQ[i]), q);
        spinAcc[i] += qAngleX(dq);
        prevQ[i] = q;
        quatErr = Math.max(quatErr, quatAngle(q, expectedQ(w, i)));
      });
      const y = yawOf(veh.body.rotation());
      yaw += angleWrap(y - yaw0);
      yaw0 = y;
      drift = Math.max(drift, maxCenterDelta(rest, localCenters()));
      if (opts.onFrame) opts.onFrame(f);
      if (opts.midSteer && f === Math.floor(n / 2)) {
        steerAngleMid = veh.steerAngle;
        steerMid = wheels.map((w, i) => {
          const spin = qFromAxis(1, 0, 0, veh.wheelSpin[i] * (veh.config.wheels.radius / w.radius));
          const qSteer = qmul(qOf(w.node), qinv(spin));
          const rel = qmul(qinv(w.base), qSteer);
          return { angle: qAngleY(rel), x: rel.x, z: rel.z };
        });
        nit = veh.nitroActive;
      }
    }
    for (const k of keys) ku(k);
    const physSpin = veh.wheelSpin.map((v, i) => v - prevWheelSpin[i]);
    const endPos = veh.body.translation();
    // let steering relax before the next step
    for (let f = 0; f < 8; f++) await frame();
    const dx = endPos.x - startPos.x;
    const dz = endPos.z - startPos.z;
    const net = Math.hypot(dx, dz);
    const signedNet = dx * Math.sin(startYaw) + dz * Math.cos(startYaw);
    return {
      dist,
      net,
      straightness: net / Math.max(dist, 1e-6),
      signedNet,
      fwdDist,
      physSpin,
      quatErr,
      yaw,
      drift,
      spin: spinAcc.slice(),
      steerMid,
      steerAngleMid,
      nitroActive: nit,
      speedKmh: veh.telemetry.speedKmh,
    };
  };
  let spinAcc = [0, 0, 0, 0];

  const cars = ['silver-lightning', 'c63-dtm', 'amg-gt3', 'amg-gt-black-series', 'w17', 'slk55', 'old-rusty', 'stylized'];
  const out = [];
  for (const id of cars) {
    releaseAll();
    await g.setCarId(id);
    for (let i = 0; i < 120 && visual().id !== id; i++) await wait(50);
    if (visual().id !== id) {
      out.push({ id, error: `visual did not switch (still ${visual().id})` });
      continue;
    }
    veh = racer.vehicle;
    if (g.race.phase !== 'racing') {
      while (g.race.phase !== 'racing') await wait(50);
    }
    g.restartRace();
    while (g.race.phase !== 'racing') await wait(50);
    for (let f = 0; f < 30; f++) await frame();
    const wheels = visual().glbWheels || [];
    const entry = {
      id,
      wheels: wheels.length,
      fronts: wheels.map((w) => w.front),
      radii: wheels.map((w) => +w.radius.toFixed(3)),
      rest: localCenters().map((p) => [+p.x.toFixed(3), +p.y.toFixed(3), +p.z.toFixed(3)]),
      checks: {},
    };
    if (wheels.length !== 4) {
      entry.error = 'missing wheel pivots';
      out.push(entry);
      continue;
    }
    const avgSpin = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    const spinMatch = (r) => {
      let sum = 0;
      let count = 0;
      r.spin.forEach((s, i) => {
        const expect = r.physSpin[i] * (veh.config.wheels.radius / wheels[i].radius);
        if (Math.abs(expect) > 1e-3) {
          sum += s / expect;
          count++;
        }
      });
      return +(count ? sum / count : 1).toFixed(3);
    };
    const matchAll = (r) =>
      r.spin.every((s, i) => Math.abs(s - r.physSpin[i] * (veh.config.wheels.radius / wheels[i].radius)) < 0.02 + 0.01 * Math.abs(s));
    const restCenters = localCenters();

    // 1) accelerate straight
    spinAcc = [0, 0, 0, 0];
    const fwd = await sample(['ArrowUp'], 32);
    entry.forward = {
      dist: +fwd.dist.toFixed(2),
      spin: +avgSpin(fwd.spin).toFixed(2),
      ratio: +(avgSpin(fwd.spin) / Math.max(fwd.dist / wheels[0].radius, 1e-6)).toFixed(3),
      quatErr: +fwd.quatErr.toFixed(5),
      straightness: +fwd.straightness.toFixed(3),
      allPositive: fwd.spin.every((s) => s > 0),
      drift: +fwd.drift.toFixed(4),
    };

    // 2) reverse from standstill
    g.restartRace();
    while (g.race.phase !== 'racing') await wait(50);
    for (let f = 0; f < 15; f++) await frame();
    spinAcc = [0, 0, 0, 0];
    const rev = await sample(['ArrowDown'], 30);
    entry.reverse = {
      dist: +rev.dist.toFixed(2),
      spin: +avgSpin(rev.spin).toFixed(2),
      ratio: +(Math.abs(avgSpin(rev.spin)) / Math.max(rev.dist / wheels[0].radius, 1e-6)).toFixed(3),
      quatErr: +rev.quatErr.toFixed(5),
      straightness: +rev.straightness.toFixed(3),
      signedNet: +rev.signedNet.toFixed(2),
      allNegative: rev.spin.every((s) => s < 0),
      drift: +rev.drift.toFixed(4),
    };

    // 3) steer left while moving
    g.restartRace();
    while (g.race.phase !== 'racing') await wait(50);
    for (let f = 0; f < 10; f++) await frame();
    spinAcc = [0, 0, 0, 0];
    const left = await sample(['ArrowUp', 'ArrowLeft'], 60, { midSteer: true });
    entry.left = {
      steerAngle: +left.steerAngleMid.toFixed(3),
      yaw: +left.yaw.toFixed(3),
      wheelSteer: left.steerMid.map((s) => +s.angle.toFixed(3)),
      rearSteer: Math.max(...left.steerMid.slice(2).map((s) => Math.abs(s.angle))),
      expectedFront: +clamp(left.steerAngleMid, -0.32, 0.32).toFixed(3),
      drift: +left.drift.toFixed(4),
      ratio: +(avgSpin(left.spin) / Math.max(Math.abs(left.dist) / wheels[0].radius, 1e-6)).toFixed(3),
      quatErr: +left.quatErr.toFixed(5),
    };

    // 4) steer right while moving
    g.restartRace();
    while (g.race.phase !== 'racing') await wait(50);
    for (let f = 0; f < 10; f++) await frame();
    spinAcc = [0, 0, 0, 0];
    const right = await sample(['ArrowUp', 'ArrowRight'], 60, { midSteer: true });
    entry.right = {
      steerAngle: +right.steerAngleMid.toFixed(3),
      yaw: +right.yaw.toFixed(3),
      wheelSteer: right.steerMid.map((s) => +s.angle.toFixed(3)),
      rearSteer: Math.max(...right.steerMid.slice(2).map((s) => Math.abs(s.angle))),
      expectedFront: +clamp(right.steerAngleMid, -0.32, 0.32).toFixed(3),
      drift: +right.drift.toFixed(4),
      ratio: +(avgSpin(right.spin) / Math.max(Math.abs(right.dist) / wheels[0].radius, 1e-6)).toFixed(3),
      quatErr: +right.quatErr.toFixed(5),
    };

    // 5) NOS burst from the grid
    g.restartRace();
    while (g.race.phase !== 'racing') await wait(50);
    for (let f = 0; f < 10; f++) await frame();
    spinAcc = [0, 0, 0, 0];
    const nos = await sample(['ArrowUp', 'ShiftLeft'], 55, { midSteer: true });
    entry.nos = {
      nitro: nos.nitroActive,
      speedKmh: +nos.speedKmh.toFixed(0),
      ratio: +(avgSpin(nos.spin) / Math.max(Math.abs(nos.dist) / wheels[0].radius, 1e-6)).toFixed(3),
      quatErr: +nos.quatErr.toFixed(5),
      drift: +nos.drift.toFixed(4),
      allPositive: nos.spin.every((s) => s > 0),
    };

    // 6) ramp-style launch (upward impulse while driving), then landing
    spinAcc = [0, 0, 0, 0];
    let airborne = false;
    let launchDrift = 0;
    const rest2 = localCenters();
    kd('ArrowUp');
    await frame();
    veh.launch(6);
    for (let f = 0; f < 70; f++) {
      await frame();
      if (veh.telemetry.airborne) airborne = true;
      launchDrift = Math.max(launchDrift, maxCenterDelta(rest2, localCenters()));
    }
    ku('ArrowUp');
    entry.jump = {
      airborne,
      drift: +launchDrift.toFixed(4),
      afterAirborne: veh.telemetry.airborne,
      finite: visual().glbWheels.every((w) => Number.isFinite(w.node.quaternion.x + w.node.quaternion.y + w.node.quaternion.z + w.node.quaternion.w)),
    };
    for (let f = 0; f < 30; f++) await frame();

    // 7) reset checkpoint
    kd('KeyR');
    await frame();
    ku('KeyR');
    for (let f = 0; f < 20; f++) await frame();
    entry.reset = {
      drift: +maxCenterDelta(restCenters, localCenters()).toFixed(4),
      steerAngle: +veh.steerAngle.toFixed(3),
      finite: visual().glbWheels.every((w) => Number.isFinite(w.node.quaternion.x + w.node.quaternion.y + w.node.quaternion.z + w.node.quaternion.w)),
    };
    out.push(entry);
  }
  releaseAll();
  return out;
});

const checks = [];
const push = (ok, msg) => checks.push({ ok, msg });
for (const e of result) {
  if (e.error) {
    push(false, `${e.id}: ${e.error}`);
    continue;
  }
  push(e.wheels === 4, `${e.id}: 4 wheel pivots (got ${e.wheels})`);
  push(e.fronts.join() === 'true,true,false,false', `${e.id}: front flags front-only`);
  const f = e.forward;
  push(f.dist > 1, `${e.id}: drove forward (${f.dist} m)`);
  push(f.allPositive && f.quatErr < 0.005, `${e.id}: forward quaternion matches spin formula (err ${f.quatErr} rad)`);
  push(f.straightness < 0.9 || (f.ratio > 0.8 && f.ratio < 1.2), `${e.id}: straight-line spin matches distance (ratio ${f.ratio}, straightness ${f.straightness})`);
  push(f.drift < 0.002, `${e.id}: wheels stay put while driving (drift ${f.drift})`);
  const r = e.reverse;
  const revSignOk = r.signedNet < 0 ? r.allNegative : r.allPositive;
  push(revSignOk && r.quatErr < 0.005, `${e.id}: reverse-motion quaternion matches spin formula (err ${r.quatErr} rad, signedNet ${r.signedNet})`);
  push(r.straightness < 0.9 || (r.ratio > 0.75 && r.ratio < 1.25), `${e.id}: reverse-motion spin matches distance (ratio ${r.ratio}, straightness ${r.straightness})`);
  for (const side of ['left', 'right']) {
    const t = e[side];
    const want = side === 'left' ? 1 : -1;
    push(Math.sign(t.steerAngle) === want, `${e.id}: ${side} steerAngle sign (${t.steerAngle})`);
    push(Math.sign(t.yaw) === want, `${e.id}: ${side} turns that way (yaw ${t.yaw})`);
    push(Math.abs(t.wheelSteer[0] - t.expectedFront) < 0.02 && Math.abs(t.wheelSteer[1] - t.expectedFront) < 0.02, `${e.id}: ${side} front wheel steer matches physics (${t.wheelSteer[0]},${t.wheelSteer[1]} vs ${t.expectedFront})`);
    push(t.rearSteer < 0.02, `${e.id}: ${side} rear wheels do not steer (${t.rearSteer})`);
    push(t.drift < 0.002, `${e.id}: ${side} wheels stay put while turning (drift ${t.drift})`);
  }
  push(e.nos.quatErr < 0.005 && e.nos.allPositive, `${e.id}: NOS quaternion matches spin formula (err ${e.nos.quatErr} rad, ${e.nos.speedKmh} km/h, nitro ${e.nos.nitro})`);
  push(e.nos.drift < 0.002, `${e.id}: wheels stay put at NOS speed (drift ${e.nos.drift})`);
  push(e.jump.finite && e.jump.drift < 0.002, `${e.id}: wheels stay attached through launch/landing (drift ${e.jump.drift})`);
  push(e.reset.finite && e.reset.drift < 0.002 && Math.abs(e.reset.steerAngle) < 0.01, `${e.id}: wheels stay attached after reset (drift ${e.reset.drift}, steer ${e.reset.steerAngle})`);
}
push(errors.length === 0, `no console/page errors (${errors.length})`);

console.log(JSON.stringify(result, null, 1));
const failed = checks.filter((c) => !c.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
for (const c of checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.msg}`);
if (errors.length) console.log('errors:', errors.slice(0, 10));
await browser.close();
process.exit(failed.length ? 1 : 0);
