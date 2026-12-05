import { LOGICAL_CANVAS, SIZE_PRESETS } from './constants';
import type { AnimationManifest, AppConfig, SpriteBox } from './types';

export interface PetWindowMetrics {
  width: number;
  height: number;
  canvasWidth: number;
  canvasHeight: number;
  topMargin: number;
  bottomPad: number;
  groundOffsetFromBottom: number;
}

export interface StageLayoutMetrics {
  scale: number;
  canvasWidth: number;
  canvasHeight: number;
  canvasLeft: number;
  canvasTop: number;
  pivotX: number;
  pivotY: number;
  logicalGroundY: number;
}

export interface NormalizedAssetRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const DEFAULT_ANIMATION_CANVAS = {
  width: 720,
  height: 720,
  anchorCenterX: 360,
  anchorFootYStand: 670,
  anchorFootYSit: 670
} as const;

const BASELINE_GROUND_RATIO = 766 / 800;
const BASELINE_INNER_HEIGHT_RATIO = 0.8;

export function getContainHeightRect(
  sourceWidth: number = DEFAULT_ANIMATION_CANVAS.width,
  sourceHeight: number = DEFAULT_ANIMATION_CANVAS.height
): NormalizedAssetRect {
  if (sourceWidth <= 0 || sourceHeight <= 0) {
    return { left: 0, top: 0, width: 1, height: 1 };
  }
  const sourceAspect = sourceWidth / sourceHeight;
  const logicalAspect = LOGICAL_CANVAS.width / LOGICAL_CANVAS.height;
  if (sourceAspect <= logicalAspect) {
    const widthRatio = sourceAspect / logicalAspect;
    return {
      left: (1 - widthRatio) * 0.5,
      top: 0,
      width: widthRatio,
      height: 1
    };
  }
  const heightRatio = logicalAspect / sourceAspect;
  return {
    left: 0,
    top: 1 - heightRatio,
    width: 1,
    height: heightRatio
  };
}

export function mapAnimationPointToLogical(
  x: number,
  y: number,
  animCanvas: { width: number; height: number }
): { x: number; y: number } {
  if (animCanvas.width <= 0 || animCanvas.height <= 0) {
    return { x, y };
  }
  const rect = getContainHeightRect(animCanvas.width, animCanvas.height);
  return {
    x: (rect.left + (x / animCanvas.width) * rect.width) * LOGICAL_CANVAS.width,
    y: (rect.top + (y / animCanvas.height) * rect.height) * LOGICAL_CANVAS.height
  };
}

export function mapAnimationBoxToLogical(
  box: SpriteBox,
  animCanvas: { width: number; height: number }
): SpriteBox {
  const tl = mapAnimationPointToLogical(box.x, box.y, animCanvas);
  const br = mapAnimationPointToLogical(box.x + box.width, box.y + box.height, animCanvas);
  return {
    x: tl.x,
    y: tl.y,
    width: br.x - tl.x,
    height: br.y - tl.y
  };
}

export function getAnimationLogicalGroundY(
  animManifest?: Pick<AnimationManifest, 'canvas' | 'anchor'> | null
): number {
  if (!animManifest || animManifest.canvas.height <= 0) {
    return mapAnimationPointToLogical(
      DEFAULT_ANIMATION_CANVAS.anchorCenterX,
      DEFAULT_ANIMATION_CANVAS.anchorFootYStand,
      DEFAULT_ANIMATION_CANVAS
    ).y;
  }
  return mapAnimationPointToLogical(
    animManifest.anchor.centerX,
    animManifest.anchor.footYStand,
    animManifest.canvas
  ).y;
}

export function computePetWindowMetrics(
  config: Pick<AppConfig, 'sizePreset' | 'scale'>,
  animManifest?: Pick<AnimationManifest, 'canvas' | 'anchor'> | null
): PetWindowMetrics {
  const petHeight = Math.round(SIZE_PRESETS[config.sizePreset] * config.scale);
  const innerHeight = (petHeight + 35) / BASELINE_GROUND_RATIO;
  const canvasHeight = Math.round(innerHeight / BASELINE_INNER_HEIGHT_RATIO);
  const canvasWidth = Math.round(canvasHeight * (LOGICAL_CANVAS.width / LOGICAL_CANVAS.height));

  const topMargin = 44;
  const bottomPad = 2;
  const sidePad = 20;
  const width = Math.max(260, canvasWidth + sidePad * 2);
  const height = canvasHeight + topMargin + bottomPad;

  const logicalGroundY = getAnimationLogicalGroundY(animManifest);
  const belowGroundRatio = Math.max(0, 1 - logicalGroundY / LOGICAL_CANVAS.height);
  const groundOffsetFromBottom = Math.round(canvasHeight * belowGroundRatio) + bottomPad;

  return {
    width,
    height,
    canvasWidth,
    canvasHeight,
    topMargin,
    bottomPad,
    groundOffsetFromBottom
  };
}

export function computeGroundedWindowY(
  workArea: { y: number; height: number },
  displayBounds: { y: number; height: number },
  windowHeight: number,
  groundOffsetFromBottom: number
): number {
  const desiredY = workArea.y + workArea.height - windowHeight + groundOffsetFromBottom;
  const maxAllowedY = displayBounds.y + displayBounds.height - windowHeight;
  return Math.min(desiredY, maxAllowedY);
}

export interface ScreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function getPetSafeBounds(
  windowSize: { width: number; height: number },
  workArea: ScreenRect,
  displayBounds: ScreenRect
): { minX: number; maxX: number; minY: number; maxY: number } {
  const minX = workArea.x - Math.round(windowSize.width * 0.25);
  const maxX = Math.max(minX, workArea.x + workArea.width - Math.round(windowSize.width * 0.75));
  const minY = workArea.y - Math.round(windowSize.height * 0.15);
  const maxY = Math.max(
    minY,
    displayBounds.y + displayBounds.height - Math.round(windowSize.height * 0.75)
  );
  return { minX, maxX, minY, maxY };
}

export function clampPetWindowPosition(
  pos: { x: number; y: number },
  windowSize: { width: number; height: number },
  workArea: ScreenRect,
  displayBounds: ScreenRect
): { x: number; y: number } {
  const { minX, maxX, minY, maxY } = getPetSafeBounds(windowSize, workArea, displayBounds);
  return {
    x: Math.min(maxX, Math.max(minX, Math.round(pos.x))),
    y: Math.min(maxY, Math.max(minY, Math.round(pos.y)))
  };
}

export function isPetWindowWithinSafeArea(
  pos: { x: number; y: number },
  windowSize: { width: number; height: number },
  workArea: ScreenRect,
  displayBounds: ScreenRect
): boolean {
  const { minX, maxX, minY, maxY } = getPetSafeBounds(windowSize, workArea, displayBounds);
  return pos.x >= minX && pos.x <= maxX && pos.y >= minY && pos.y <= maxY;
}

export function computeStageLayout(
  stageWidth: number,
  stageHeight: number,
  logicalGroundY: number
): StageLayoutMetrics {
  const topMargin = 44;
  const bottomPad = 2;
  const availH = Math.max(80, stageHeight - topMargin - bottomPad);
  const scale = Math.min(stageWidth / LOGICAL_CANVAS.width, availH / LOGICAL_CANVAS.height);
  const canvasWidth = LOGICAL_CANVAS.width * scale;
  const canvasHeight = LOGICAL_CANVAS.height * scale;
  const canvasLeft = (stageWidth - canvasWidth) * 0.5;
  const canvasTop = stageHeight - bottomPad - canvasHeight;
  const pivotX = canvasLeft + canvasWidth * 0.5;
  const pivotY = canvasTop + logicalGroundY * scale;

  return {
    scale,
    canvasWidth,
    canvasHeight,
    canvasLeft,
    canvasTop,
    pivotX,
    pivotY,
    logicalGroundY
  };
}
