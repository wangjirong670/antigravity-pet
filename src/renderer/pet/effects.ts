import { Container, Graphics } from 'pixi.js';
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

const OUTLINE = 0x2a2344;
const VIOLET = 0xa78bfa;
const INDIGO = 0x818cf8;
const GOLD_LIGHT = 0xfde68a;
const GOLD = 0xfcd34d;
const PINK = 0xf9a8d4;
const SLEEP_LAVENDER = 0xc4b5fd;
const SWEAT_BLUE = 0x93c5fd;

const STROKE = { width: 1.7, color: OUTLINE, join: 'round' as const };
const MAX_ELEMENTS = 16;

type Kind = 'z' | 'heart' | 'star' | 'alert' | 'sweat';

interface Particle {
  g: Graphics;
  kind: Kind;
  age: number;
  ttl: number;
  x0: number;
  y0: number;
  vx: number;
  vy: number;
  spin: number;
  seed: number;
  baseScale: number;
  fading: boolean;
  fade: number;
}

function drawShape(g: Graphics, kind: Kind, variant: number): void {
  g.clear();
  switch (kind) {
    case 'z': {
      g.poly([-6.5, -7, 6.5, -7, -2, 3, 6.5, 3, 6.5, 7, -6.5, 7, 2, -3, -6.5, -3])
        .fill(SLEEP_LAVENDER)
        .stroke(STROKE);
      break;
    }
    case 'heart': {
      g.moveTo(0, 6)
        .bezierCurveTo(-9, -2, -5, -10, 0, -4)
        .bezierCurveTo(5, -10, 9, -2, 0, 6)
        .fill(PINK)
        .stroke(STROKE);
      g.ellipse(-3, -4, 1.4, 2).fill({ color: 0xffffff, alpha: 0.8 });
      break;
    }
    case 'star': {
      const colors = [VIOLET, INDIGO, GOLD_LIGHT, GOLD];
      g.poly([0, -8, 2.6, -2.6, 8, 0, 2.6, 2.6, 0, 8, -2.6, 2.6, -8, 0, -2.6, -2.6])
        .fill(colors[variant % colors.length])
        .stroke(STROKE);
      g.circle(-1.4, -1.6, 1.1).fill({ color: 0xffffff, alpha: 0.55 });
      break;
    }
    case 'alert': {
      g.poly([-3, 5, 4, 5, 1, 12]).fill(GOLD_LIGHT).stroke(STROKE);
      g.roundRect(-8, -11, 16, 19, 6).fill(GOLD_LIGHT).stroke(STROKE);
      g.roundRect(-1.6, -7, 3.2, 8, 1.5).fill(OUTLINE);
      g.circle(0, 4.2, 1.7).fill(OUTLINE);
      break;
    }
    case 'sweat': {
      g.moveTo(0, -7)
        .bezierCurveTo(3.5, -2.5, 5, 0.5, 5, 2.5)
        .bezierCurveTo(5, 5.8, 2.8, 8, 0, 8)
        .bezierCurveTo(-2.8, 8, -5, 5.8, -5, 2.5)
        .bezierCurveTo(-5, 0.5, -3.5, -2.5, 0, -7)
        .fill(SWEAT_BLUE)
        .stroke(STROKE);
      g.ellipse(-1.8, 2.2, 1.1, 1.9).fill({ color: 0xffffff, alpha: 0.7 });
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
  readonly container = new Container();

  private readonly active: Particle[] = [];
  private readonly free: Graphics[] = [];
  private initialized = false;
  private prevState = '';
  private prevInteraction = '';
  private sleepZTimer = 0;
  private alert: Particle | null = null;

  private spawn(kind: Kind, x: number, y: number, opts: Partial<Particle> = {}): Particle | null {
    if (this.active.length >= MAX_ELEMENTS) return null;
    const g = this.free.pop() ?? new Graphics();
    drawShape(g, kind, Math.floor(Math.random() * 4));
    const p: Particle = {
      g,
      kind,
      age: 0,
      ttl: 1.5,
      x0: x,
      y0: y,
      vx: 0,
      vy: 0,
      spin: 0,
      seed: Math.random() * Math.PI * 2,
      baseScale: 1,
      fading: false,
      fade: 1,
      ...opts
    };
    g.position.set(x, y);
    g.alpha = 0;
    this.container.addChild(g);
    this.active.push(p);
    return p;
  }

  private recycle(index: number): void {
    const p = this.active[index];
    if (this.alert === p) this.alert = null;
    this.container.removeChild(p.g);
    this.free.push(p.g);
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
      const g = p.g;
      let dead = false;

      switch (p.kind) {
        case 'z': {
          const t = p.age / p.ttl;
          g.position.set(
            p.x0 + 14 * t + 6 * Math.sin(p.age * 2 + p.seed),
            p.y0 - 20 * easeOutQuad(t)
          );
          g.scale.set(p.baseScale * (0.55 + 0.6 * easeOutQuad(t)));
          g.rotation = -0.12 + 0.08 * Math.sin(p.age * 1.5 + p.seed);
          g.alpha = fadeInOut(t, 0.15, 0.65);
          dead = t >= 1;
          break;
        }
        case 'heart': {
          const t = p.age / p.ttl;
          const pop = Math.min(1, p.age / 0.18);
          const popScale = pop < 1 ? 1.25 * pop - 0.25 * pop * pop : 1;
          g.position.set(p.x0 + 3 * Math.sin(p.age * 3 + p.seed), p.y0 - 25 * easeOutQuad(t));
          g.scale.set(p.baseScale * popScale);
          g.rotation = 0.1 * Math.sin(p.age * 2.4 + p.seed);
          g.alpha = fadeInOut(t, 0.1, 0.6);
          dead = t >= 1;
          break;
        }
        case 'star': {
          const t = p.age / p.ttl;
          p.vy += 150 * dt;
          g.x += p.vx * dt;
          g.y += p.vy * dt;
          g.rotation += p.spin * dt;
          g.scale.set(p.baseScale);
          g.alpha = fadeInOut(t, 0.08, 0.7);
          dead = t >= 1;
          break;
        }
        case 'alert': {
          g.position.set(a.headRightX + 12, a.headRightY - 14);
          g.scale.set(1 + 0.06 * Math.sin(p.age * 3.2));
          let alpha = Math.min(1, p.age / 0.2);
          if (p.fading) {
            p.fade -= dt / 0.25;
            alpha *= Math.max(0, p.fade);
            dead = p.fade <= 0;
          }
          g.alpha = alpha;
          break;
        }
        case 'sweat': {
          const t = p.age / p.ttl;
          g.position.set(p.x0, p.y0 + 12 * t * t);
          g.scale.set(p.baseScale * (0.9 + 0.1 * t));
          g.alpha = fadeInOut(t, 0.15, 0.6);
          dead = t >= 1;
          break;
        }
      }

      if (dead) this.recycle(i);
    }
  }
}