import { chromium } from 'playwright-core';
const exe = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const url = process.argv[2] ?? 'http://127.0.0.1:5173/';
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__neonApex, null, { timeout: 30000 });
await page.waitForTimeout(500);

const info = await page.evaluate(() => {
  const g = window.__neonApex;
  const gl = g.renderer.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return {
    renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    dpr: window.devicePixelRatio,
    drawingBuffer: [gl.drawingBufferWidth, gl.drawingBufferHeight],
    pixelRatio: g.renderer.getPixelRatio(),
  };
});
console.log('GPU info:', JSON.stringify(info));

async function measure(label) {
  return page.evaluate(async (label) => {
    const g = window.__neonApex;
    let frames = 0;
    const start = performance.now();
    await new Promise((resolve) => {
      function tick() { frames++; if (performance.now() - start < 3000) requestAnimationFrame(tick); else resolve(); }
      requestAnimationFrame(tick);
    });
    const secs = (performance.now() - start) / 1000;
    const r = g.renderer.info.render;
    return { label, fps: +(frames / secs).toFixed(1), calls: r.calls, tris: r.triangles, points: r.points, lines: r.lines, geometries: g.renderer.info.memory.geometries, textures: g.renderer.info.memory.textures };
  }, label);
}

console.log(JSON.stringify(await measure('baseline idle')));
// drive a bit: throttle
await page.keyboard.down('w');
await page.waitForTimeout(1500);
console.log(JSON.stringify(await measure('throttle')));
await page.keyboard.up('w');

// variant tests via page evaluation
const variants = {
  'no-backdrop-filter': () => { document.querySelectorAll('.top-right.help,.dash,.chip').forEach((el) => { el.style.backdropFilter = 'none'; }); },
  'shadow-off': () => { const g = window.__neonApex; g.renderer.shadowMap.enabled = false; g.scene.traverse((o) => { if (o.isLight) o.castShadow = false; }); },
  'pixelratio-1': () => { window.__neonApex.renderer.setPixelRatio(1); window.__neonApex.renderer.setSize(window.innerWidth, window.innerHeight); },
  'pointlights-off': () => { window.__neonApex.scene.traverse((o) => { if (o.isPointLight) o.visible = false; }); },
};
for (const [name, fn] of Object.entries(variants)) {
  await page.evaluate(fn);
  await page.waitForTimeout(300);
  console.log(JSON.stringify(await measure('after ' + name)));
}
console.log('errors:', errs.length ? errs : 'none');
await browser.close();
