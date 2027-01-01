import './style.css';
import './menu.css';
import './promo/promo.css';
import RAPIER from '@dimforge/rapier3d-compat';
import { Game } from './core/Game';
import { subscribeAssetProgress } from './core/assetProgress';

async function boot() {
  const canvas = document.getElementById('game') as HTMLCanvasElement | null;
  if (!canvas) throw new Error('Canvas #game tidak ditemukan');

  const pctEl = document.getElementById('boot-pct');
  const barEl = document.getElementById('boot-bar-fill');
  const subEl = document.getElementById('boot-sub');
  const renderBoot = (fraction: number, label?: string) => {
    const pct = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (barEl) barEl.style.width = `${pct}%`;
    if (subEl && label) subEl.textContent = `Memuat ${label}…`;
  };
  const unsubscribe = subscribeAssetProgress((snap) => renderBoot(snap.fraction, snap.label));
  renderBoot(0, 'aset');

  await RAPIER.init();
  const game = new Game(canvas);
  (window as unknown as { __neonApex?: Game }).__neonApex = game;

  await Promise.race([
    game.bootPrepare((done, total, label) => renderBoot(done / Math.max(1, total), label)),
    new Promise((resolve) => setTimeout(resolve, 60000)),
  ]);
  await Promise.race([game.waitForAssets(), new Promise((resolve) => setTimeout(resolve, 15000))]);
  // Every awaited asset has settled: land on a real 100% before entering the menu.
  renderBoot(1, 'selesai');
  unsubscribe();
  await new Promise((resolve) => setTimeout(resolve, 220));
  game.start();
  document.body.classList.add('app-ready');
  document.getElementById('boot-loading')?.remove();
}

boot().catch((err) => {
  console.error(err);
  const msg = document.createElement('pre');
  msg.style.cssText = 'position:fixed;inset:20px;color:#ff7b9c;z-index:99;white-space:pre-wrap;';
  msg.textContent = `Gagal memuat Neon Apex:\n${err instanceof Error ? err.stack ?? err.message : String(err)}`;
  document.body.appendChild(msg);
});
