import type { PetVisualSnapshot } from '@shared/types';

export interface MotionTransform {
  offsetX: number;
  offsetY: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
}

export class Spring1D {
  x = 0;
  v = 0;
  target = 0;

  constructor(
    public stiffness: number,
    public damping: number
  ) {}

  impulse(dv: number): void {
    this.v += dv;
  }

  update(dt: number): void {
    const steps = dt > 1 / 50 ? 2 : 1;
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      const accel = (this.target - this.x) * this.stiffness - this.v * this.damping;
      this.v += accel * h;
      this.x += this.v * h;
    }
  }
}

interface Hop {
  delay: number;
  height: number;
  duration: number;
  landed: boolean;
}

const MAX_ROTATION = 0.21;
const DEG = Math.PI / 180;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export class PetMotionController {
  private time = 0;
  private initialized = false;

  private readonly scaleXSpring = new Spring1D(1000, 28);
  private readonly scaleYSpring = new Spring1D(1000, 28);
  private readonly rotSpring = new Spring1D(140, 9);

  private prevPose = '';
  private prevExpr = '';
  private prevState = '';
  private prevInteraction = '';

  private shakeAge = Infinity;
  private shakeDur = 0;
  private shakeAmp = 0;
  private shakeFreq = 34;

  private hops: Hop[] = [];
  private hopClock = 0;

  private tiltTimer = 0;
  private tiltTarget = 0;

  private waitingHopTimer = 0;

  private startShake(amp: number, dur: number, freq: number): void {
    this.shakeAge = 0;
    this.shakeAmp = amp;
    this.shakeDur = dur;
    this.shakeFreq = freq;
  }

  triggerPress(): void {
    this.scaleYSpring.target = -0.06;
    this.scaleXSpring.target = 0.045;
  }

  releasePress(): void {
    this.scaleYSpring.target = 0;
    this.scaleXSpring.target = 0;
  }

  triggerPokeSquash(): void {
    this.releasePress();
    this.scaleYSpring.x = clamp(this.scaleYSpring.x - 0.055, -0.24, 0.16);
    this.scaleXSpring.x = clamp(this.scaleXSpring.x + 0.04, -0.16, 0.2);
    this.scaleYSpring.v = clamp(this.scaleYSpring.v - 3.6, -9.5, 9.5);
    this.scaleXSpring.v = clamp(this.scaleXSpring.v + 2.7, -8.0, 8.0);
    this.startShake(2.0, 0.22, 34);
  }

  private queueHop(delay: number, height: number, duration: number): void {
    this.hops.push({ delay, height, duration, landed: false });
    if (this.hops.length === 1) this.hopClock = 0;
  }

  update(
    dtSec: number,
    snapshot: PetVisualSnapshot,
    dragVelocityX: number,
    animatedClipActive = false
  ): MotionTransform {
    const dt = clamp(dtSec, 0, 0.05);
    this.time += dt;

    const { pose, expr, state } = snapshot;
    const interaction = snapshot.interaction ?? '';
    const isDragged = interaction === 'dragged';

    if (!this.initialized) {
      this.initialized = true;
    } else if (!animatedClipActive) {
      if (pose !== this.prevPose || expr !== this.prevExpr) {
        // Pop-in: tiny squash impulse, underdamped settle in ~180ms
        this.scaleYSpring.impulse(-2.0);
        this.scaleXSpring.impulse(1.2);
      }

      if (interaction !== this.prevInteraction) {
        if (interaction === 'petted') {
          this.scaleYSpring.impulse(1.7);
          this.tiltTimer = 0.55;
          this.tiltTarget = (Math.random() < 0.5 ? -1 : 1) * 2.5 * DEG;
        } else if (interaction === 'angry') {
          this.queueHop(0, 3, 0.16);
          this.queueHop(0.26, 3, 0.16);
          this.startShake(1.4, 0.3, 30);
        }
      }

      if (state !== this.prevState) {
        if (state === 'waiting_user') {
          this.waitingHopTimer = 0.45;
        } else if (state === 'error') {
          this.startShake(3, 0.35, 38);
        } else if (state === 'celebrate') {
          this.queueHop(0, 8, 0.36);
        } else if (state === 'celebrate_big') {
          this.queueHop(0, 10, 0.38);
          this.queueHop(0.52, 10, 0.38);
          this.scaleYSpring.impulse(2.0);
          this.scaleXSpring.impulse(1.0);
        }
      }
    }

    this.prevPose = pose;
    this.prevExpr = expr;
    this.prevState = state;
    this.prevInteraction = interaction;

    // Reminder hop for waiting_user (legacy static sprites only)
    if (!animatedClipActive && state === 'waiting_user' && !interaction) {
      this.waitingHopTimer -= dt;
      if (this.waitingHopTimer <= 0) {
        this.queueHop(0, 6 + Math.random() * 2, 0.34);
        this.waitingHopTimer = 1.8;
      }
    }

    // Scripted hops with landing squash
    let hopOffsetY = 0;
    if (this.hops.length > 0) {
      this.hopClock += dt;
      for (const hop of this.hops) {
        const t = this.hopClock - hop.delay;
        if (t >= 0 && t < hop.duration) {
          hopOffsetY -= hop.height * Math.sin((Math.PI * t) / hop.duration);
        } else if (t >= hop.duration && !hop.landed) {
          hop.landed = true;
          this.scaleYSpring.impulse(-1.1);
          this.scaleXSpring.impulse(0.7);
        }
      }
      this.hops = this.hops.filter((h) => this.hopClock - h.delay < h.duration + 0.05);
    }

    // Decaying horizontal shake (poke / angry / error burst)
    let shakeX = 0;
    if (this.shakeAge < this.shakeDur) {
      const decay = 1 - this.shakeAge / this.shakeDur;
      shakeX = Math.sin(this.shakeAge * this.shakeFreq) * this.shakeAmp * decay;
      this.shakeAge += dt;
    }

    // Rotation: damped pendulum while dragged, gentle tilt otherwise
    if (isDragged) {
      this.rotSpring.stiffness = 170;
      this.rotSpring.damping = 14;
      this.rotSpring.target = clamp(dragVelocityX * 0.0007, -MAX_ROTATION, MAX_ROTATION);
    } else {
      this.rotSpring.stiffness = 140;
      this.rotSpring.damping = 9;
      if (this.tiltTimer > 0) {
        this.tiltTimer -= dt;
        this.rotSpring.target = this.tiltTarget;
      } else if (!animatedClipActive && state === 'waiting_user_maybe' && !interaction) {
        this.rotSpring.target = Math.sin(this.time * 1.3) * 2.6 * DEG;
      } else {
        this.rotSpring.target = 0;
      }
    }

    // Breathing & micro-float (suppressed on active 24fps animated clips; keep gentle sleep breathing)
    let breathDev = 0;
    let floatY = 0;
    if (!isDragged) {
      if (animatedClipActive) {
        if (state === 'sleep') {
          breathDev = Math.sin(this.time * 1.1) * 0.008;
        }
      } else if (state === 'sleep') {
        breathDev = Math.sin(this.time * 1.2) * 0.012;
      } else if (state === 'error') {
        breathDev = Math.sin(this.time * 4.6) * 0.006;
        floatY = Math.sin(this.time * 2.4) * 0.6;
      } else {
        breathDev = Math.sin(this.time * 2.3) * 0.008;
        floatY = Math.sin(this.time * 1.8) * 1.2;
      }
    }

    this.scaleXSpring.update(dt);
    this.scaleYSpring.update(dt);
    this.rotSpring.update(dt);

    const springX = clamp(this.scaleXSpring.x, -0.18, 0.22);
    const springY = clamp(this.scaleYSpring.x, -0.25, 0.16);

    return {
      offsetX: shakeX,
      offsetY: floatY + hopOffsetY,
      scaleX: (1 - breathDev) * (1 + springX),
      scaleY: (1 + breathDev) * (1 + springY),
      rotation: clamp(this.rotSpring.x, -MAX_ROTATION, MAX_ROTATION)
    };
  }
}