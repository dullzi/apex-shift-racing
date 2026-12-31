const COLORS = ['#ff5a1f', '#ff8a4a', '#ffc9a8', '#f5f5f5', '#ffffff'];

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vr: number;
  w: number;
  h: number;
  color: string;
  life: number;
  maxLife: number;
  gravity: number;
  shape: 'rect' | 'spark';
}

/** Lightweight 2D confetti + firework overlay for the finish celebration. */
export class CelebrationFx {
  private ctx: CanvasRenderingContext2D | null;
  private particles: Particle[] = [];
  private raf = 0;
  private last = 0;
  private burstTimer = 0;
  private active = false;
  private intensity = 1;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d');
  }

  start(strong: boolean) {
    this.stop();
    this.intensity = strong ? 1 : 0.45;
    this.particles = [];
    this.burstTimer = 0;
    this.active = true;
    this.resize();
    this.emitConfetti(strong ? 170 : 70);
    this.last = performance.now();
    const tick = (now: number) => {
      if (!this.active) return;
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      this.update(dt);
      this.draw();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop() {
    this.active = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.particles = [];
    this.ctx?.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  private resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(window.innerWidth * dpr);
    this.canvas.height = Math.floor(window.innerHeight * dpr);
    this.ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private emitConfetti(count: number) {
    const w = window.innerWidth;
    for (let i = 0; i < count; i++) {
      const fromLeft = Math.random() < 0.5;
      this.particles.push({
        x: fromLeft ? -20 + Math.random() * w * 0.2 : w + 20 - Math.random() * w * 0.2,
        y: -10 + Math.random() * window.innerHeight * 0.25,
        vx: (fromLeft ? 1 : -1) * (60 + Math.random() * 300),
        vy: 40 + Math.random() * 130,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 9,
        w: 7 + Math.random() * 9,
        h: 3 + Math.random() * 5,
        color: COLORS[Math.floor(Math.random() * COLORS.length)],
        life: 0,
        maxLife: 3.2 + Math.random() * 2.2,
        gravity: 95 + Math.random() * 60,
        shape: 'rect',
      });
    }
  }

  private emitFirework() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const cx = w * (0.15 + Math.random() * 0.7);
    const cy = h * (0.12 + Math.random() * 0.4);
    const color = COLORS[Math.floor(Math.random() * COLORS.length)];
    const count = 46;
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.1;
      const speed = 90 + Math.random() * 190;
      this.particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        rot: 0,
        vr: 0,
        w: 2.4,
        h: 2.4,
        color: Math.random() < 0.5 ? color : '#ffffff',
        life: 0,
        maxLife: 0.9 + Math.random() * 0.6,
        gravity: 120,
        shape: 'spark',
      });
    }
  }

  private update(dt: number) {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.burstTimer -= dt;
    if (this.burstTimer <= 0) {
      this.burstTimer = (0.45 + Math.random() * 0.55) / this.intensity;
      for (let i = 0; i < Math.round(2 * this.intensity); i++) this.emitFirework();
    }
    const alive: Particle[] = [];
    for (const p of this.particles) {
      p.life += dt;
      if (p.life >= p.maxLife) continue;
      p.vy += p.gravity * dt;
      p.vx *= Math.exp(-0.35 * dt);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      if (p.y > h + 30 || p.x < -60 || p.x > w + 60) continue;
      alive.push(p);
    }
    this.particles = alive;
  }

  private draw() {
    const ctx = this.ctx;
    if (!ctx) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    ctx.clearRect(0, 0, w, h);
    for (const p of this.particles) {
      const fade = Math.min(1, (p.maxLife - p.life) / 0.5);
      ctx.globalAlpha = Math.max(0, fade);
      ctx.fillStyle = p.color;
      if (p.shape === 'rect') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.w, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }
}
