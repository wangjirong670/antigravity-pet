import { LOGICAL_CANVAS, SIZE_PRESETS } from './constants';
import type { AppConfig, SpriteBox, SpriteLayoutMode, SpriteManifest } from './types';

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
  if (explicitLayout === 'full' || explicitLayout === 'legacy-inset') {
    return explicitLayout;
  }
  if (naturalWidth <= 0 || naturalHeight <= 0) {
    return 'legacy-inset';
  }
  const aspect = naturalWidth / naturalHeight;
  return aspect >= ASPECT_SPLIT_THRESHOLD ? 'full' : 'legacy-inset';
}

export function getNormalizedAssetRect(layoutMode: SpriteLayoutMode): NormalizedAssetRect {
  return layoutMode === 'full' ? FULL_CANVAS_RECT : LEGACY_INSET_RECT;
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
  manifest?: Pick<SpriteManifest, 'canvas' | 'anchor'>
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

  const logicalGroundY = getLogicalGroundY(manifest);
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
