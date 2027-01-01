import './style.css';
import './menu.css';
import './promo/promo.css';
import RAPIER from '@dimforge/rapier3d-compat';
import { Game } from './core/Game';
import { subscribeAssetProgress } from './core/assetProgress';

async function boot() {
  const canvas = document.getElementById('game') as HTMLCanvasElement | null;
  if (!canvas) throw new Error('Canvas #game tidak ditemukan');

  const bootEl = document.getElementById('boot-loading');
  const pctEl = document.getElementById('boot-pct');
  const subEl = document.getElementById('boot-sub');
  const segEls = Array.from(document.querySelectorAll<HTMLElement>('#boot-segs .boot-seg'));
  const sysEls = new Map<string, HTMLElement>();
  document.querySelectorAll<HTMLElement>('#boot-sys li').forEach((li) => sysEls.set(li.dataset.sys ?? '', li));
  const setSys = (key: string, ok: boolean) => {
    const li = sysEls.get(key);
    if (!li || li.classList.contains('ok') === ok) return;
    li.classList.toggle('ok', ok);
    const tag = li.querySelector('b');
    if (tag) tag.textContent = ok ? '[OK]' : '[..]';
  };
  const renderBoot = (fraction: number, label?: string) => {
    const ratio = Math.max(0, Math.min(1, fraction));
    const pct = Math.round(ratio * 100);
    if (pctEl) pctEl.textContent = `${pct}`;
    const lit = Math.round(ratio * segEls.length);
    for (let i = 0; i < segEls.length; i++) segEls[i].classList.toggle('lit', i < lit);
    if (subEl && label) subEl.textContent = `Memuat ${label}…`;
    setSys('shaders', pct >= 35);
    setSys('vehicle', pct >= 70);
  };
  const unsubscribe = subscribeAssetProgress((snap) => renderBoot(snap.fraction, snap.label));
  renderBoot(0, 'aset');

  await RAPIER.init();
  setSys('engine', true);
  const game = new Game(canvas);
  (window as unknown as { __neonApex?: Game }).__neonApex = game;

  await Promise.race([
    game.bootPrepare((done, total, label) => renderBoot((done / Math.max(1, total)) * 0.8, label)),
    new Promise((resolve) => setTimeout(resolve, 60000)),
  ]);
  await Promise.race([game.waitForAssets(), new Promise((resolve) => setTimeout(resolve, 15000))]);
  // Let the menu render loop go live behind the boot screen, then compile every
  // garage car in the gameplay renderer before the boot screen lifts.
  game.start();
  await Promise.race([
    game.warmGarageCars((done, total) => renderBoot(0.8 + 0.2 * (done / Math.max(1, total)), 'model mobil')),
    new Promise((resolve) => setTimeout(resolve, 90000)),
  ]);
  // Every awaited asset has settled: land on a real 100% before entering the menu.
  renderBoot(1);
  unsubscribe();
  setSys('shaders', true);
  setSys('vehicle', true);
  if (subEl) {
    subEl.textContent = 'READY TO RACE';
    subEl.classList.add('boot-ready');
  }
  await new Promise((resolve) => setTimeout(resolve, 260));
  bootEl?.classList.add('boot-exit');
  document.body.classList.add('app-ready');
  await new Promise((resolve) => setTimeout(resolve, 480));
  bootEl?.remove();
}

boot().catch((err) => {
  console.error(err);
  const msg = document.createElement('pre');
  msg.style.cssText = 'position:fixed;inset:20px;color:#ff7b9c;z-index:99;white-space:pre-wrap;';
  msg.textContent = `Gagal memuat Neon Apex:\n${err instanceof Error ? err.stack ?? err.message : String(err)}`;
  document.body.appendChild(msg);
});
