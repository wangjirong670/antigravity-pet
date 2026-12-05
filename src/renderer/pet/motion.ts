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

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export class PetMotionController {
  private time = 0;
  private readonly scaleXSpring = new Spring1D(1000, 28);
  private readonly scaleYSpring = new Spring1D(1000, 28);

  private shakeAge = Infinity;
  private shakeDur = 0;
  private shakeAmp = 0;
  private shakeFreq = 34;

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

  update(dtSec: number, snapshot: PetVisualSnapshot): MotionTransform {
    const dt = clamp(dtSec, 0, 0.05);
    this.time += dt;

    let shakeX = 0;
    if (this.shakeAge < this.shakeDur) {
      const decay = 1 - this.shakeAge / this.shakeDur;
      shakeX = Math.sin(this.shakeAge * this.shakeFreq) * this.shakeAmp * decay;
      this.shakeAge += dt;
    }

    // Gentle chest-breathing on held sleep frame
    const breathDev = snapshot.state === 'sleep' ? Math.sin(this.time * 1.1) * 0.008 : 0;

    this.scaleXSpring.update(dt);
    this.scaleYSpring.update(dt);

    const springX = clamp(this.scaleXSpring.x, -0.18, 0.22);
    const springY = clamp(this.scaleYSpring.x, -0.25, 0.16);

    return {
      offsetX: shakeX,
      offsetY: 0,
      scaleX: (1 - breathDev) * (1 + springX),
      scaleY: (1 + breathDev) * (1 + springY),
      rotation: 0
    };
  }
}
