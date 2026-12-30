import { chromium } from 'playwright-core';
const exe = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--ignore-gpu-blocklist'] });
for (const [w, h, dpr] of [[1280, 720, 1], [1920, 1080, 1], [1920, 1080, 2], [2560, 1440, 1], [1280, 720, 2]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:5173/', { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 30000 });
  await page.waitForTimeout(600);
  await page.keyboard.down('w');
  await page.waitForTimeout(1200);
  const m = await page.evaluate(async () => {
    const g = window.__neonApex;
    let frames = 0; const start = performance.now();
    await new Promise((res) => { const tick = () => { frames++; performance.now() - start < 3000 ? requestAnimationFrame(tick) : res(); }; requestAnimationFrame(tick); });
    const gl = g.renderer.getContext();
    return { fps: +(frames / ((performance.now() - start) / 1000)).toFixed(1), buffer: [gl.drawingBufferWidth, gl.drawingBufferHeight], pixelRatio: g.renderer.getPixelRatio(), calls: g.renderer.info.render.calls, tris: g.renderer.info.render.triangles };
  });
  console.log(`${w}x${h}@${dpr}`, JSON.stringify(m));
  await ctx.close();
}
await browser.close();
