import { describe, expect, it } from 'vitest';
import { LOGICAL_CANVAS } from '@shared/constants';
import {
  LEGACY_INSET_RECT,
  clampPetWindowPosition,
  computeGroundedWindowY,
  computePetWindowMetrics,
  computeStageLayout,
  getAnimationLogicalGroundY,
  getContainHeightRect,
  getLogicalGroundY,
  isPetWindowWithinSafeArea,
  mapAnimationPointToLogical,
  mapManifestBoxToLogical,
  mapManifestPointToLogical,
  resolveAssetLayoutMode
} from '@shared/layout';

describe('unified 1024x1280 logical canvas layout', () => {
  it('computes exact legacy inset percentages for 768x1024 inside 1024x1280', () => {
    expect(LEGACY_INSET_RECT.left).toBeCloseTo(0.125, 6);
    expect(LEGACY_INSET_RECT.top).toBeCloseTo(0.125, 6);
    expect(LEGACY_INSET_RECT.width).toBeCloseTo(0.75, 6);
    expect(LEGACY_INSET_RECT.height).toBeCloseTo(0.8, 6);
  });

  it('auto-detects layout mode for 768x1024 / 600x800 static images vs 1024x1280 expanded media', () => {
    expect(resolveAssetLayoutMode(768, 1024)).toBe('legacy-inset');
    expect(resolveAssetLayoutMode(600, 800)).toBe('legacy-inset');
    expect(resolveAssetLayoutMode(1024, 1280)).toBe('full');
    expect(resolveAssetLayoutMode(512, 640)).toBe('full');
    expect(resolveAssetLayoutMode(768, 1024, 'full')).toBe('full');
    expect(resolveAssetLayoutMode(1024, 1280, 'legacy-inset')).toBe('legacy-inset');
  });

  it('maps legacy 600x800 manifest anchor and boxes into 1024x1280 without drift', () => {
    const legacyCanvas = { width: 600, height: 800 };
    const anchor = mapManifestPointToLogical(300, 766, legacyCanvas);
    expect(anchor.x).toBeCloseTo(512, 4);
    expect(anchor.y).toBeCloseTo(160 + (766 / 800) * 1024, 4);

    const box = mapManifestBoxToLogical({ x: 0, y: 0, width: 600, height: 800 }, legacyCanvas);
    expect(box).toEqual({ x: 128, y: 160, width: 768, height: 1024 });

    // Already-expanded 1024x1280 manifest passes through without double inset
    const fullBox = mapManifestBoxToLogical(
      { x: 128, y: 160, width: 768, height: 1024 },
      { width: LOGICAL_CANVAS.width, height: LOGICAL_CANVAS.height }
    );
    expect(fullBox).toEqual({ x: 128, y: 160, width: 768, height: 1024 });
  });

  it('preserves on-screen character size while expanding window for 1024x1280 padding', () => {
    const manifest = { canvas: { width: 600, height: 800 }, anchor: { x: 300, groundY: 766 } };
    const metrics = computePetWindowMetrics({ sizePreset: 'medium', scale: 1 }, manifest);
    const stage = computeStageLayout(metrics.width, metrics.height, getLogicalGroundY(manifest));

    // Legacy medium inner height was ~266.3px; check that 80% of 1024x1280 matches within 2px
    const innerScreenHeight = stage.canvasHeight * LEGACY_INSET_RECT.height;
    const innerScreenWidth = stage.canvasWidth * LEGACY_INSET_RECT.width;
    expect(innerScreenHeight).toBeGreaterThan(264);
    expect(innerScreenHeight).toBeLessThan(268);
    expect(innerScreenWidth / innerScreenHeight).toBeCloseTo(0.75, 4);
    expect(stage.canvasWidth / stage.canvasHeight).toBeCloseTo(0.8, 4);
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

  it('fits 720x938 animation canvas into 1024x1280 without distortion and aligns standing foot anchor', () => {
    const rect = getContainHeightRect(720, 938);
    expect(rect.top).toBe(0);
    expect(rect.height).toBe(1);
    expect(rect.width).toBeCloseTo((720 / 938) / (1024 / 1280), 6);
    expect(rect.left).toBeCloseTo((1 - rect.width) / 2, 6);

    const foot = mapAnimationPointToLogical(360, 868, { width: 720, height: 938 });
    expect(foot.x).toBeCloseTo(512, 4);
    expect(foot.y).toBeCloseTo((868 / 938) * 1280, 4);

    const groundY = getAnimationLogicalGroundY({
      canvas: { width: 720, height: 938 },
      anchor: { centerX: 360, footYStand: 868, footYSit: 881 }
    });
    expect(groundY).toBeCloseTo((868 / 938) * 1280, 4);
  });

  it('allows free placement anywhere on primary or secondary displays while clamping off-screen overflow', () => {
    const win = { width: 280, height: 360 };
    const workArea = { x: 0, y: 0, width: 1920, height: 1032 };
    const displayBounds = { x: 0, y: 0, width: 1920, height: 1080 };

    // Upper-left, center, top-edge (with transparent headroom), and taskbar-hovering placements stay untouched
    for (const pos of [
      { x: 40, y: 20 },
      { x: 820, y: 340 },
      { x: 900, y: -30 },
      { x: 1500, y: 740 }
    ]) {
      expect(isPetWindowWithinSafeArea(pos, win, workArea, displayBounds)).toBe(true);
      expect(clampPetWindowPosition(pos, win, workArea, displayBounds)).toEqual(pos);
    }

    // Extreme off-screen drags are gently clamped so the character remains visible and draggable
    expect(clampPetWindowPosition({ x: -500, y: -400 }, win, workArea, displayBounds)).toEqual({
      x: -70,
      y: -54
    });
    expect(clampPetWindowPosition({ x: 2500, y: 1500 }, win, workArea, displayBounds)).toEqual({
      x: 1920 - 210,
      y: 1080 - 270
    });

    // Secondary monitor with negative X coordinates works identically
    const secWork = { x: -1920, y: 0, width: 1920, height: 1032 };
    const secBounds = { x: -1920, y: 0, width: 1920, height: 1080 };
    const secPos = { x: -1000, y: 220 };
    expect(isPetWindowWithinSafeArea(secPos, win, secWork, secBounds)).toBe(true);
    expect(clampPetWindowPosition(secPos, win, secWork, secBounds)).toEqual(secPos);
    expect(isPetWindowWithinSafeArea(secPos, win, workArea, displayBounds)).toBe(false);
  });
});
