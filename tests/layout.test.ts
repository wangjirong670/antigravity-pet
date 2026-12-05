import { describe, expect, it } from 'vitest';
import {
  clampPetWindowPosition,
  computeGroundedWindowY,
  computePetWindowMetrics,
  computeStageLayout,
  getAnimationLogicalGroundY,
  getContainHeightRect,
  isPetWindowWithinSafeArea,
  mapAnimationPointToLogical
} from '@shared/layout';

describe('unified 1024x1280 logical canvas layout', () => {
  it('computes consistent window and stage dimensions for medium preset', () => {
    const animManifest = {
      canvas: { width: 720, height: 720 },
      anchor: { centerX: 360, footYStand: 670, footYSit: 670 }
    };
    const metrics = computePetWindowMetrics({ sizePreset: 'medium', scale: 1 }, animManifest);
    const stage = computeStageLayout(metrics.width, metrics.height, getAnimationLogicalGroundY(animManifest));

    expect(stage.canvasWidth / stage.canvasHeight).toBeCloseTo(0.8, 4);
    expect(stage.canvasHeight).toBeGreaterThan(330);
    expect(stage.canvasHeight).toBeLessThan(336);
  });

  it('compensates bottom padding when grounding while never overflowing screen bottom', () => {
    // Normal desktop with 48px taskbar (workArea bottom = 1032, display bottom = 1080)
    const groundedWithTaskbar = computeGroundedWindowY(
      { y: 0, height: 1032 },
      { y: 0, height: 1080 },
      380,
      36
    );
    expect(groundedWithTaskbar).toBe(1032 - 380 + 36);

    // Auto-hidden taskbar (workArea bottom === display bottom === 1080): clamped to display bottom
    const groundedWithoutTaskbar = computeGroundedWindowY(
      { y: 0, height: 1080 },
      { y: 0, height: 1080 },
      380,
      36
    );
    expect(groundedWithoutTaskbar).toBe(1080 - 380);
  });

  it('fits 720x720 animation canvas bottom-aligned into 1024x1280 without distortion', () => {
    const rect = getContainHeightRect(720, 720);
    expect(rect.left).toBe(0);
    expect(rect.width).toBe(1);
    expect(rect.height).toBeCloseTo(0.8, 6);
    expect(rect.top).toBeCloseTo(0.2, 6);

    const foot = mapAnimationPointToLogical(360, 670, { width: 720, height: 720 });
    expect(foot.x).toBeCloseTo(512, 4);
    expect(foot.y).toBeCloseTo((0.2 + (670 / 720) * 0.8) * 1280, 4);

    const groundY = getAnimationLogicalGroundY({
      canvas: { width: 720, height: 720 },
      anchor: { centerX: 360, footYStand: 670, footYSit: 670 }
    });
    expect(groundY).toBeCloseTo(foot.y, 4);
  });

  it('allows free placement anywhere on primary or secondary displays while clamping off-screen overflow', () => {
    const win = { width: 280, height: 360 };
    const workArea = { x: 0, y: 0, width: 1920, height: 1032 };
    const displayBounds = { x: 0, y: 0, width: 1920, height: 1080 };

    for (const pos of [
      { x: 40, y: 20 },
      { x: 820, y: 340 },
      { x: 900, y: -30 },
      { x: 1500, y: 740 }
    ]) {
      expect(isPetWindowWithinSafeArea(pos, win, workArea, displayBounds)).toBe(true);
      expect(clampPetWindowPosition(pos, win, workArea, displayBounds)).toEqual(pos);
    }

    expect(clampPetWindowPosition({ x: -500, y: -400 }, win, workArea, displayBounds)).toEqual({
      x: -70,
      y: -54
    });
    expect(clampPetWindowPosition({ x: 2500, y: 1500 }, win, workArea, displayBounds)).toEqual({
      x: 1920 - 210,
      y: 1080 - 270
    });

    const secWork = { x: -1920, y: 0, width: 1920, height: 1032 };
    const secBounds = { x: -1920, y: 0, width: 1920, height: 1080 };
    const secPos = { x: -1000, y: 220 };
    expect(isPetWindowWithinSafeArea(secPos, win, secWork, secBounds)).toBe(true);
    expect(clampPetWindowPosition(secPos, win, secWork, secBounds)).toEqual(secPos);
    expect(isPetWindowWithinSafeArea(secPos, win, workArea, displayBounds)).toBe(false);
  });
});
