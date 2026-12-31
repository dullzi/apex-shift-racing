import './style.css';
import './menu.css';
import './promo/promo.css';
import RAPIER from '@dimforge/rapier3d-compat';
import { Game } from './core/Game';

async function boot() {
  const canvas = document.getElementById('game') as HTMLCanvasElement | null;
  if (!canvas) throw new Error('Canvas #game tidak ditemukan');

  await RAPIER.init();
  const game = new Game(canvas);
  (window as unknown as { __neonApex?: Game }).__neonApex = game;

  await Promise.race([game.waitForAssets(), new Promise((resolve) => setTimeout(resolve, 20000))]);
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
