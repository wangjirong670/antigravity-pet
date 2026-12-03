import type { PetVisualSnapshot } from '@shared/types';

export interface EffectAnchors {
  headTopX: number;
  headTopY: number;
  headRightX: number;
  headRightY: number;
  headLeftX: number;
  headLeftY: number;
  centerX: number;
  centerY: number;
}

const OUTLINE = '#2a2344';
const VIOLET = '#a78bfa';
const INDIGO = '#818cf8';
const GOLD_LIGHT = '#fde68a';
const GOLD = '#fcd34d';
const PINK = '#f9a8d4';
const SLEEP_LAVENDER = '#c4b5fd';
const SWEAT_BLUE = '#93c5fd';
const STAR_COLORS = [VIOLET, INDIGO, GOLD_LIGHT, GOLD] as const;

const STROKE_WIDTH = 1.7;
const MAX_ELEMENTS = 16;

type Kind = 'z' | 'heart' | 'star' | 'alert' | 'sweat';

interface Particle {
  kind: Kind;
  variant: number;
  age: number;
  ttl: number;
  x0: number;
  y0: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  scale: number;
  rotation: number;
  alpha: number;
  spin: number;
  seed: number;
  baseScale: number;
  fading: boolean;
  fade: number;
}

function drawPolygon(ctx: CanvasRenderingContext2D, points: readonly number[]): void {
  if (points.length < 4) return;
  ctx.beginPath();
  ctx.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) {
    ctx.lineTo(points[i], points[i + 1]);
  }
  ctx.closePath();
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawShape(ctx: CanvasRenderingContext2D, kind: Kind, variant: number): void {
  ctx.lineWidth = STROKE_WIDTH;
  ctx.strokeStyle = OUTLINE;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  switch (kind) {
    case 'z': {
      drawPolygon(ctx, [-6.5, -7, 6.5, -7, -2, 3, 6.5, 3, 6.5, 7, -6.5, 7, 2, -3, -6.5, -3]);
      ctx.fillStyle = SLEEP_LAVENDER;
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'heart': {
      ctx.beginPath();
      ctx.moveTo(0, 6);
      ctx.bezierCurveTo(-9, -2, -5, -10, 0, -4);
      ctx.bezierCurveTo(5, -10, 9, -2, 0, 6);
      ctx.closePath();
      ctx.fillStyle = PINK;
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.ellipse(-3, -4, 1.4, 2, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
      ctx.fill();
      break;
    }
    case 'star': {
      drawPolygon(ctx, [0, -8, 2.6, -2.6, 8, 0, 2.6, 2.6, 0, 8, -2.6, 2.6, -8, 0, -2.6, -2.6]);
      ctx.fillStyle = STAR_COLORS[variant % STAR_COLORS.length];
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(-1.4, -1.6, 1.1, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.fill();
      break;
    }
    case 'alert': {
      drawPolygon(ctx, [-3, 5, 4, 5, 1, 12]);
      ctx.fillStyle = GOLD_LIGHT;
      ctx.fill();
      ctx.stroke();

      drawRoundedRect(ctx, -8, -11, 16, 19, 6);
      ctx.fillStyle = GOLD_LIGHT;
      ctx.fill();
      ctx.stroke();

      drawRoundedRect(ctx, -1.6, -7, 3.2, 8, 1.5);
      ctx.fillStyle = OUTLINE;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(0, 4.2, 1.7, 0, Math.PI * 2);
      ctx.fillStyle = OUTLINE;
      ctx.fill();
      break;
    }
    case 'sweat': {
      ctx.beginPath();
      ctx.moveTo(0, -7);
      ctx.bezierCurveTo(3.5, -2.5, 5, 0.5, 5, 2.5);
      ctx.bezierCurveTo(5, 5.8, 2.8, 8, 0, 8);
      ctx.bezierCurveTo(-2.8, 8, -5, 5.8, -5, 2.5);
      ctx.bezierCurveTo(-5, 0.5, -3.5, -2.5, 0, -7);
      ctx.closePath();
      ctx.fillStyle = SWEAT_BLUE;
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.ellipse(-1.8, 2.2, 1.1, 1.9, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
      ctx.fill();
      break;
    }
  }
}

function easeOutQuad(t: number): number {
  return 1 - (1 - t) * (1 - t);
}

function fadeInOut(p: number, inEnd: number, outStart: number): number {
  if (p < inEnd) return p / inEnd;
  if (p > outStart) return Math.max(0, (1 - p) / (1 - outStart));
  return 1;
}

export class PetEffectsLayer {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly active: Particle[] = [];
  private width = 0;
  private height = 0;
  private dpr = 1;
  private dirty = false;
  private initialized = false;
  private prevState = '';
  private prevInteraction = '';
  private sleepZTimer = 0;
  private alert: Particle | null = null;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'effects-canvas';
    this.ctx = this.canvas.getContext('2d');
  }

  resize(width: number, height: number, dpr = window.devicePixelRatio || 1): void {
    const nextW = Math.max(1, Math.round(width));
    const nextH = Math.max(1, Math.round(height));
    const nextDpr = Math.max(1, dpr);
    if (nextW === this.width && nextH === this.height && nextDpr === this.dpr) return;

    this.width = nextW;
    this.height = nextH;
    this.dpr = nextDpr;
    this.canvas.width = Math.round(nextW * nextDpr);
    this.canvas.height = Math.round(nextH * nextDpr);
    this.canvas.style.width = `${nextW}px`;
    this.canvas.style.height = `${nextH}px`;
    this.dirty = true;
  }

  private spawn(kind: Kind, x: number, y: number, opts: Partial<Particle> = {}): Particle | null {
    if (this.active.length >= MAX_ELEMENTS) return null;
    const p: Particle = {
      kind,
      variant: Math.floor(Math.random() * 4),
      age: 0,
      ttl: 1.5,
      x0: x,
      y0: y,
      x,
      y,
      vx: 0,
      vy: 0,
      scale: 1,
      rotation: 0,
      alpha: 0,
      spin: 0,
      seed: Math.random() * Math.PI * 2,
      baseScale: 1,
      fading: false,
      fade: 1,
      ...opts
    };
    this.active.push(p);
    return p;
  }

  private recycle(index: number): void {
    const p = this.active[index];
    if (this.alert === p) this.alert = null;
    this.active[index] = this.active[this.active.length - 1];
    this.active.pop();
  }

  private burstHearts(a: EffectAnchors): void {
    const count = 2 + Math.floor(Math.random() * 2);
    const spots = [
      { x: a.headLeftX, y: a.headLeftY },
      { x: a.headRightX, y: a.headRightY },
      { x: a.headTopX, y: a.headTopY - 6 }
    ];
    for (let i = 0; i < count; i++) {
      const s = spots[i % spots.length];
      this.spawn('heart', s.x + (Math.random() - 0.5) * 8, s.y - 4 + (Math.random() - 0.5) * 6, {
        ttl: 1.4 + Math.random() * 0.3,
        baseScale: 0.8 + Math.random() * 0.35
      });
    }
  }

  private burstStars(a: EffectAnchors, big: boolean): void {
    const count = big ? 9 : 6;
    for (let i = 0; i < count; i++) {
      const ang = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
      const speed = 55 + Math.random() * 55;
      this.spawn(
        'star',
        a.centerX + (Math.random() - 0.5) * 90,
        a.centerY - 20 + (Math.random() - 0.5) * 50,
        {
          ttl: 1.4 + Math.random() * 0.4,
          vx: Math.cos(ang) * speed,
          vy: Math.sin(ang) * speed,
          spin: (Math.random() - 0.5) * 4,
          baseScale: (big ? 0.9 : 0.75) + Math.random() * 0.4
        }
      );
    }
  }

  update(dtSec: number, snapshot: PetVisualSnapshot, a: EffectAnchors): void {
    const dt = Math.min(Math.max(dtSec, 0), 0.05);
    const state = snapshot.state;
    const interaction = snapshot.interaction ?? '';

    if (!this.initialized) {
      this.initialized = true;
      this.sleepZTimer = 0.6;
    } else {
      if (interaction !== this.prevInteraction && interaction === 'petted') {
        this.burstHearts(a);
      }
      if (state !== this.prevState) {
        if (state === 'celebrate') this.burstStars(a, false);
        else if (state === 'celebrate_big') this.burstStars(a, true);
        else if (state === 'error') {
          this.spawn('sweat', a.headRightX + 4, a.headRightY - 6, { ttl: 1.0 });
        } else if (state === 'sleep') {
          this.sleepZTimer = 0.6;
        }
      }
    }
    this.prevState = state;
    this.prevInteraction = interaction;

    if (state === 'sleep') {
      this.sleepZTimer -= dt;
      if (this.sleepZTimer <= 0) {
        this.spawn('z', a.headRightX + 2, a.headRightY - 8, { ttl: 2.8 });
        this.sleepZTimer = 1.8;
      }
    }

    if (state === 'waiting_user') {
      if (!this.alert) {
        this.alert = this.spawn('alert', a.headRightX + 12, a.headRightY - 14, { ttl: Infinity });
      } else {
        this.alert.fading = false;
        this.alert.fade = 1;
      }
    } else if (this.alert) {
      this.alert.fading = true;
    }

    for (let i = this.active.length - 1; i >= 0; i--) {
      const p = this.active[i];
      p.age += dt;
      let dead = false;

      switch (p.kind) {
        case 'z': {
          const t = p.age / p.ttl;
          p.x = p.x0 + 14 * t + 6 * Math.sin(p.age * 2 + p.seed);
          p.y = p.y0 - 20 * easeOutQuad(t);
          p.scale = p.baseScale * (0.55 + 0.6 * easeOutQuad(t));
          p.rotation = -0.12 + 0.08 * Math.sin(p.age * 1.5 + p.seed);
          p.alpha = fadeInOut(t, 0.15, 0.65);
          dead = t >= 1;
          break;
        }
        case 'heart': {
          const t = p.age / p.ttl;
          const pop = Math.min(1, p.age / 0.18);
          const popScale = pop < 1 ? 1.25 * pop - 0.25 * pop * pop : 1;
          p.x = p.x0 + 3 * Math.sin(p.age * 3 + p.seed);
          p.y = p.y0 - 25 * easeOutQuad(t);
          p.scale = p.baseScale * popScale;
          p.rotation = 0.1 * Math.sin(p.age * 2.4 + p.seed);
          p.alpha = fadeInOut(t, 0.1, 0.6);
          dead = t >= 1;
          break;
        }
        case 'star': {
          const t = p.age / p.ttl;
          p.vy += 150 * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.rotation += p.spin * dt;
          p.scale = p.baseScale;
          p.alpha = fadeInOut(t, 0.08, 0.7);
          dead = t >= 1;
          break;
        }
        case 'alert': {
          p.x = a.headRightX + 12;
          p.y = a.headRightY - 14;
          p.scale = 1 + 0.06 * Math.sin(p.age * 3.2);
          let alpha = Math.min(1, p.age / 0.2);
          if (p.fading) {
            p.fade -= dt / 0.25;
            alpha *= Math.max(0, p.fade);
            dead = p.fade <= 0;
          }
          p.alpha = alpha;
          break;
        }
        case 'sweat': {
          const t = p.age / p.ttl;
          p.x = p.x0;
          p.y = p.y0 + 12 * t * t;
          p.scale = p.baseScale * (0.9 + 0.1 * t);
          p.alpha = fadeInOut(t, 0.15, 0.6);
          dead = t >= 1;
          break;
        }
      }

      if (dead) this.recycle(i);
    }

    this.render();
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx || this.width <= 0 || this.height <= 0) return;

    if (this.active.length === 0) {
      if (this.dirty) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this.dirty = false;
      }
      return;
    }

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);

    for (const p of this.active) {
      if (p.alpha <= 0.001) continue;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, p.alpha));
      ctx.translate(p.x, p.y);
      if (p.rotation !== 0) ctx.rotate(p.rotation);
      if (p.scale !== 1) ctx.scale(p.scale, p.scale);
      drawShape(ctx, p.kind, p.variant);
      ctx.restore();
    }

    this.dirty = true;
  }
}
