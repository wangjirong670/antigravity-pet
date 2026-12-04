import { LOGICAL_CANVAS, SIZE_PRESETS } from './constants';
import type {
  AnimationManifest,
  AppConfig,
  SpriteBox,
  SpriteLayoutMode,
  SpriteManifest
} from './types';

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

export const LEGACY_INSET_RECT: NormalizedAssetRect = {
  left: LOGICAL_CANVAS.insetLeft / LOGICAL_CANVAS.width, // 0.125 (12.5%)
  top: LOGICAL_CANVAS.insetTop / LOGICAL_CANVAS.height, // 0.125 (12.5%)
  width: LOGICAL_CANVAS.legacyWidth / LOGICAL_CANVAS.width, // 0.75 (75%)
  height: LOGICAL_CANVAS.legacyHeight / LOGICAL_CANVAS.height // 0.8 (80%)
};

export const FULL_CANVAS_RECT: NormalizedAssetRect = {
  left: 0,
  top: 0,
  width: 1,
  height: 1
};

export const DEFAULT_ANIMATION_CANVAS = {
  width: 720,
  height: 938,
  anchorCenterX: 360,
  anchorFootYStand: 868,
  anchorFootYSit: 881
} as const;

export function getContainHeightRect(
  sourceWidth: number = DEFAULT_ANIMATION_CANVAS.width,
  sourceHeight: number = DEFAULT_ANIMATION_CANVAS.height
): NormalizedAssetRect {
  if (sourceWidth <= 0 || sourceHeight <= 0) {
    return FULL_CANVAS_RECT;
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

export const ANIMATION_CONTAIN_RECT: NormalizedAssetRect = getContainHeightRect();

const ASPECT_SPLIT_THRESHOLD = 0.775; // midpoint between 3:4 (0.75) and 4:5 (0.80)

export function isLegacyManifestCanvas(canvas: { width: number; height: number }): boolean {
  if (canvas.width <= 0 || canvas.height <= 0) return true;
  return canvas.width / canvas.height < ASPECT_SPLIT_THRESHOLD;
}

export function resolveAssetLayoutMode(
  naturalWidth: number,
  naturalHeight: number,
  explicitLayout?: SpriteLayoutMode
): SpriteLayoutMode {
  if (
    explicitLayout === 'full' ||
    explicitLayout === 'legacy-inset' ||
    explicitLayout === 'contain-height'
  ) {
    return explicitLayout;
  }
  if (naturalWidth <= 0 || naturalHeight <= 0) {
    return 'legacy-inset';
  }
  const aspect = naturalWidth / naturalHeight;
  return aspect >= ASPECT_SPLIT_THRESHOLD ? 'full' : 'legacy-inset';
}

export function getNormalizedAssetRect(
  layoutMode: SpriteLayoutMode,
  sourceSize?: { width: number; height: number }
): NormalizedAssetRect {
  if (layoutMode === 'contain-height') {
    return sourceSize
      ? getContainHeightRect(sourceSize.width, sourceSize.height)
      : ANIMATION_CONTAIN_RECT;
  }
  return layoutMode === 'full' ? FULL_CANVAS_RECT : LEGACY_INSET_RECT;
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

export function mapManifestPointToLogical(
  x: number,
  y: number,
  manifestCanvas: { width: number; height: number }
): { x: number; y: number } {
  if (manifestCanvas.width <= 0 || manifestCanvas.height <= 0) {
    return { x, y };
  }
  if (isLegacyManifestCanvas(manifestCanvas)) {
    return {
      x: LOGICAL_CANVAS.insetLeft + (x / manifestCanvas.width) * LOGICAL_CANVAS.legacyWidth,
      y: LOGICAL_CANVAS.insetTop + (y / manifestCanvas.height) * LOGICAL_CANVAS.legacyHeight
    };
  }
  return {
    x: (x / manifestCanvas.width) * LOGICAL_CANVAS.width,
    y: (y / manifestCanvas.height) * LOGICAL_CANVAS.height
  };
}

export function mapManifestBoxToLogical(
  box: SpriteBox,
  manifestCanvas: { width: number; height: number }
): SpriteBox {
  const tl = mapManifestPointToLogical(box.x, box.y, manifestCanvas);
  const br = mapManifestPointToLogical(box.x + box.width, box.y + box.height, manifestCanvas);
  return {
    x: tl.x,
    y: tl.y,
    width: br.x - tl.x,
    height: br.y - tl.y
  };
}

export function getLogicalGroundY(manifest?: Pick<SpriteManifest, 'canvas' | 'anchor'>): number {
  if (!manifest) {
    return LOGICAL_CANVAS.insetTop + (766 / 800) * LOGICAL_CANVAS.legacyHeight;
  }
  return mapManifestPointToLogical(manifest.anchor.x, manifest.anchor.groundY, manifest.canvas).y;
}

export function computePetWindowMetrics(
  config: Pick<AppConfig, 'sizePreset' | 'scale'>,
  manifest?: Pick<SpriteManifest, 'canvas' | 'anchor'>,
  animManifest?: Pick<AnimationManifest, 'canvas' | 'anchor'> | null
): PetWindowMetrics {
  const petHeight = Math.round(SIZE_PRESETS[config.sizePreset] * config.scale);
  const legacyGroundRatio =
    manifest && isLegacyManifestCanvas(manifest.canvas) && manifest.canvas.height > 0
      ? manifest.anchor.groundY / manifest.canvas.height
      : 766 / 800;

  // Match the previous visual character size on screen while expanding the logical canvas to 1024x1280
  const innerHeight = (petHeight + 35) / legacyGroundRatio;
  const canvasHeight = Math.round(innerHeight / LEGACY_INSET_RECT.height);
  const canvasWidth = Math.round(canvasHeight * (LOGICAL_CANVAS.width / LOGICAL_CANVAS.height));

  const topMargin = 44;
  const bottomPad = 2;
  const sidePad = 20;
  const width = Math.max(260, canvasWidth + sidePad * 2);
  const height = canvasHeight + topMargin + bottomPad;

  const logicalGroundY = animManifest
    ? getAnimationLogicalGroundY(animManifest)
    : getLogicalGroundY(manifest);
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
