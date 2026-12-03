import './style.css';
import { LOGICAL_CANVAS } from '@shared/constants';
import {
  computeStageLayout,
  getLogicalGroundY,
  mapManifestBoxToLogical,
  type StageLayoutMetrics
} from '@shared/layout';
import type {
  BubbleMessage,
  PetAssetsUpdate,
  PetVisualSnapshot,
  ResolvedSpriteAsset,
  SpriteBox,
  SpriteManifest
} from '@shared/types';
import { PetEffectsLayer, type EffectAnchors } from './effects';
import { PetMediaStage } from './media-stage';
import { PetMotionController, type MotionTransform } from './motion';

function resolveSpriteKey(
  manifest: SpriteManifest,
  assets: Record<string, ResolvedSpriteAsset>,
  pose: string,
  expr: string
): string {
  const exact = `${pose}_${expr}`;
  if (assets[exact] || manifest.sprites[exact]) return exact;
  const poseMeta = manifest.poses[pose];
  if (poseMeta) {
    const fallback = `${pose}_${poseMeta.defaultExpr}`;
    if (assets[fallback] || manifest.sprites[fallback]) return fallback;
  }
  return 'idle_smile';
}

function resolveSpriteAsset(
  manifest: SpriteManifest,
  assets: Record<string, ResolvedSpriteAsset>,
  key: string
): ResolvedSpriteAsset | null {
  if (assets[key]) return assets[key];
  const entry = manifest.sprites[key];
  if (!entry) return null;
  const lower = entry.file.toLowerCase();
  const format = lower.endsWith('.webm') ? 'webm' : lower.endsWith('.png') ? 'png' : 'webp';
  return {
    key,
    primary: {
      file: entry.file,
      format,
      source: 'builtin',
      mtimeMs: 0,
      url: `pet-asset://sprites/${encodeURIComponent(entry.file)}`,
      ...(entry.layout ? { layout: entry.layout } : {})
    },
    fallbacks: []
  };
}

function getLogicalBoxes(
  manifest: SpriteManifest,
  key: string
): { headBox: SpriteBox; bbox: SpriteBox } {
  const entry = manifest.sprites[key];
  const rawHead = entry?.headBox ?? { x: 150, y: 0, width: 300, height: 280 };
  const rawBbox = entry?.bbox ?? { x: 80, y: 0, width: 440, height: 760 };
  return {
    headBox: mapManifestBoxToLogical(rawHead, manifest.canvas),
    bbox: mapManifestBoxToLogical(rawBbox, manifest.canvas)
  };
}

async function bootstrap(): Promise<void> {
  const initial = await window.petApi.getInitialState();
  let manifest: SpriteManifest = initial.manifest;
  let assetsMap: Record<string, ResolvedSpriteAsset> = initial.assets ?? {};
  let currentVisual: PetVisualSnapshot = initial.visual;

  const stageEl = document.getElementById('stage') as HTMLDivElement;
  const bubbleEl = document.getElementById('bubble') as HTMLDivElement;
  const tooltipEl = document.getElementById('tooltip') as HTMLDivElement;

  const mediaStage = new PetMediaStage(stageEl);
  const effects = new PetEffectsLayer();
  stageEl.appendChild(effects.canvas);

  const motion = new PetMotionController();

  let dragVelocityX = 0;
  let configScale = initial.config.scale;

  let activeSpriteKey = resolveSpriteKey(manifest, assetsMap, currentVisual.pose, currentVisual.expr);
  let isBlinking = false;
  let nextBlinkAt = performance.now() + 3000 + Math.random() * 2500;
  let blinkEndAt = 0;

  let currentLayout: StageLayoutMetrics = computeStageLayout(
    stageEl.clientWidth || window.innerWidth,
    stageEl.clientHeight || window.innerHeight,
    getLogicalGroundY(manifest)
  );
  let currentMotion: MotionTransform = {
    offsetX: 0,
    offsetY: 0,
    scaleX: 1,
    scaleY: 1,
    rotation: 0
  };

  function syncViewportSize(): void {
    const w = stageEl.clientWidth || window.innerWidth;
    const h = stageEl.clientHeight || window.innerHeight;
    effects.resize(w, h, window.devicePixelRatio || 1);
    currentLayout = computeStageLayout(w, h, getLogicalGroundY(manifest));
    mediaStage.applyLayout(currentLayout, currentMotion);
  }

  function warmStaticAssets(): void {
    for (const resolved of Object.values(assetsMap)) {
      if (resolved.primary.format !== 'webm') {
        mediaStage.warmImageAsset(resolved.primary);
      }
    }
  }

  function applyCurrentMedia(force = false): void {
    const poseMeta = manifest.poses[currentVisual.pose];
    const baseKey = resolveSpriteKey(manifest, assetsMap, currentVisual.pose, currentVisual.expr);
    const baseAsset = resolveSpriteAsset(manifest, assetsMap, baseKey);
    const suppressBlink = baseAsset?.primary.format === 'webm';
    const targetExpr =
      !suppressBlink && isBlinking && poseMeta?.blinkExpr && !currentVisual.interaction
        ? poseMeta.blinkExpr
        : currentVisual.expr;

    const key = resolveSpriteKey(manifest, assetsMap, currentVisual.pose, targetExpr);
    const resolved = resolveSpriteAsset(manifest, assetsMap, key);
    if (!resolved) return;

    activeSpriteKey = key;
    void mediaStage.showAsset(key, resolved, { force });
  }

  syncViewportSize();
  const firstAsset = resolveSpriteAsset(manifest, assetsMap, activeSpriteKey);
  if (firstAsset) {
    await mediaStage.showAsset(activeSpriteKey, firstAsset, { force: true });
  }
  warmStaticAssets();

  function toScreenCoords(lx: number, ly: number): { x: number; y: number } {
    const dx = (lx - LOGICAL_CANVAS.width * 0.5) * currentLayout.scale * currentMotion.scaleX;
    const dy = (ly - currentLayout.logicalGroundY) * currentLayout.scale * currentMotion.scaleY;
    const cos = Math.cos(currentMotion.rotation);
    const sin = Math.sin(currentMotion.rotation);
    return {
      x: currentLayout.pivotX + currentMotion.offsetX + dx * cos - dy * sin,
      y: currentLayout.pivotY + currentMotion.offsetY + dx * sin + dy * cos
    };
  }

  function toLogicalCoords(clientX: number, clientY: number): { lx: number; ly: number } | null {
    const scaleX = currentLayout.scale * currentMotion.scaleX;
    const scaleY = currentLayout.scale * currentMotion.scaleY;
    if (scaleX <= 0 || scaleY <= 0) return null;

    const dx = clientX - (currentLayout.pivotX + currentMotion.offsetX);
    const dy = clientY - (currentLayout.pivotY + currentMotion.offsetY);
    const cos = Math.cos(currentMotion.rotation);
    const sin = Math.sin(currentMotion.rotation);
    const ux = dx * cos + dy * sin;
    const uy = -dx * sin + dy * cos;

    const lx = ux / scaleX + LOGICAL_CANVAS.width * 0.5;
    const ly = uy / scaleY + currentLayout.logicalGroundY;
    if (lx < 0 || ly < 0 || lx >= LOGICAL_CANVAS.width || ly >= LOGICAL_CANVAS.height) {
      return null;
    }
    return { lx, ly };
  }

  let externallyPaused = false;
  let rafId: number | null = null;
  let lastFrameTime = performance.now();

  function tickFrame(now: number): void {
    rafId = null;
    if (document.hidden || externallyPaused) return;

    const dt = Math.min(Math.max((now - lastFrameTime) / 1000, 0), 0.05);
    lastFrameTime = now;

    if (!isBlinking && now >= nextBlinkAt) {
      isBlinking = true;
      blinkEndAt = now + 130;
      applyCurrentMedia();
    } else if (isBlinking && now >= blinkEndAt) {
      isBlinking = false;
      nextBlinkAt = now + 3200 + Math.random() * 2800;
      applyCurrentMedia();
    }

    const w = stageEl.clientWidth || window.innerWidth;
    const h = stageEl.clientHeight || window.innerHeight;
    currentLayout = computeStageLayout(w, h, getLogicalGroundY(manifest));
    effects.resize(w, h, window.devicePixelRatio || 1);

    currentMotion = motion.update(dt, currentVisual, dragVelocityX);
    dragVelocityX *= Math.exp(-6 * dt);
    mediaStage.applyLayout(currentLayout, currentMotion);

    const { headBox: hb, bbox: bb } = getLogicalBoxes(manifest, activeSpriteKey);
    const headTop = toScreenCoords(hb.x + hb.width * 0.5, hb.y + 8);
    const headRight = toScreenCoords(hb.x + hb.width * 0.92, hb.y + hb.height * 0.12);
    const headLeft = toScreenCoords(hb.x + hb.width * 0.08, hb.y + hb.height * 0.18);
    const center = toScreenCoords(bb.x + bb.width * 0.5, bb.y + bb.height * 0.45);
    const anchors: EffectAnchors = {
      headTopX: headTop.x,
      headTopY: headTop.y,
      headRightX: headRight.x,
      headRightY: headRight.y,
      headLeftX: headLeft.x,
      headLeftY: headLeft.y,
      centerX: center.x,
      centerY: center.y
    };
    effects.update(dt, currentVisual, anchors);

    rafId = window.requestAnimationFrame(tickFrame);
  }

  function syncLoopState(): void {
    const shouldPause = document.hidden || externallyPaused;
    mediaStage.setPaused(shouldPause);
    if (shouldPause) {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    } else if (rafId === null) {
      lastFrameTime = performance.now();
      rafId = window.requestAnimationFrame(tickFrame);
    }
  }

  document.addEventListener('visibilitychange', syncLoopState);
  syncLoopState();

  // Bubble timer
  let bubbleTimer: number | null = null;
  window.petApi.onBubbleShow((bubble: BubbleMessage) => {
    if (externallyPaused) return;
    bubbleEl.textContent = bubble.text;
    bubbleEl.classList.remove('hidden');
    if (bubbleTimer !== null) window.clearTimeout(bubbleTimer);
    bubbleTimer = window.setTimeout(() => {
      bubbleEl.classList.add('hidden');
      bubbleTimer = null;
    }, bubble.durationMs);
  });

  window.petApi.onVisualUpdate((snapshot: PetVisualSnapshot) => {
    currentVisual = snapshot;
    tooltipEl.textContent = snapshot.tooltipText;
    applyCurrentMedia();
  });

  window.petApi.onAssetsUpdate((update: PetAssetsUpdate) => {
    manifest = update.manifest;
    assetsMap = update.assets ?? {};

    const validUrls = new Set<string>();
    for (const item of Object.values(assetsMap)) {
      validUrls.add(item.primary.url);
      for (const fb of item.fallbacks) {
        validUrls.add(fb.url);
      }
    }
    mediaStage.pruneAlphaCache(validUrls);

    const changedSet = update.changedKeys ? new Set(update.changedKeys) : null;
    if (!changedSet) {
      warmStaticAssets();
      applyCurrentMedia(true);
      return;
    }

    for (const key of changedSet) {
      const resolved = assetsMap[key];
      if (resolved && resolved.primary.format !== 'webm') {
        mediaStage.warmImageAsset(resolved.primary);
      }
    }

    const baseKey = resolveSpriteKey(manifest, assetsMap, currentVisual.pose, currentVisual.expr);
    if (changedSet.has(activeSpriteKey) || changedSet.has(baseKey)) {
      applyCurrentMedia(true);
    }
  });

  // Pixel-level hit testing & interactions
  let lastIgnoreMouse = true;
  let hoverTimer: number | null = null;
  let pointerMode: 'none' | 'down' | 'drag' | 'pet' = 'none';
  let activePointerId: number | null = null;
  let downClientX = 0;
  let downClientY = 0;
  let downScreenX = 0;
  let downScreenY = 0;
  let winOriginX = 0;
  let winOriginY = 0;
  let petTravel = 0;
  let lastMoveClientX = 0;
  let lastDragScreenX = 0;
  let lastDragMoveAt = 0;

  function isOpaqueAt(clientX: number, clientY: number): boolean {
    if (!bubbleEl.classList.contains('hidden')) {
      const rect = bubbleEl.getBoundingClientRect();
      if (clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom) {
        return true;
      }
    }

    const coords = toLogicalCoords(clientX, clientY);
    if (!coords) return false;
    const { bbox } = getLogicalBoxes(manifest, activeSpriteKey);
    return mediaStage.isOpaqueAtLogical(coords.lx, coords.ly, bbox);
  }

  function isInHeadBox(clientX: number, clientY: number): boolean {
    const coords = toLogicalCoords(clientX, clientY);
    if (!coords) return false;
    const { headBox: hb } = getLogicalBoxes(manifest, activeSpriteKey);
    return (
      coords.lx >= hb.x &&
      coords.lx <= hb.x + hb.width &&
      coords.ly >= hb.y &&
      coords.ly <= hb.y + hb.height
    );
  }

  function updateMousePassThrough(ignore: boolean): void {
    if (ignore !== lastIgnoreMouse) {
      lastIgnoreMouse = ignore;
      window.petApi.setIgnoreMouseEvents(ignore);
    }
  }

  function releaseDragCapture(): void {
    if (activePointerId !== null) {
      try {
        if (stageEl.hasPointerCapture(activePointerId)) {
          stageEl.releasePointerCapture(activePointerId);
        }
      } catch {
        // ignore capture release error
      }
      activePointerId = null;
    }
  }

  window.petApi.onPausedChange((paused: boolean) => {
    externallyPaused = paused;
    syncLoopState();
    if (paused) {
      if (bubbleTimer !== null) {
        window.clearTimeout(bubbleTimer);
        bubbleTimer = null;
      }
      if (hoverTimer !== null) {
        window.clearTimeout(hoverTimer);
        hoverTimer = null;
      }
      bubbleEl.classList.add('hidden');
      tooltipEl.classList.add('hidden');
      releaseDragCapture();
      pointerMode = 'none';
      motion.releasePress();
      updateMousePassThrough(true);
    }
  });

  window.addEventListener('pointermove', (e) => {
    if (pointerMode === 'drag') {
      const nextX = winOriginX + (e.screenX - downScreenX);
      const nextY = winOriginY + (e.screenY - downScreenY);
      window.petApi.moveWindow(nextX, nextY, false);
      const nowT = performance.now();
      const dtm = (nowT - lastDragMoveAt) / 1000;
      if (dtm > 0.004) {
        const instVx = (e.screenX - lastDragScreenX) / dtm;
        dragVelocityX = dragVelocityX * 0.5 + instVx * 0.5;
        lastDragScreenX = e.screenX;
        lastDragMoveAt = nowT;
      }
      return;
    }

    if (pointerMode === 'down') {
      const dist = Math.hypot(e.clientX - downClientX, e.clientY - downClientY);
      if (
        isInHeadBox(downClientX, downClientY) &&
        Math.abs(e.clientX - downClientX) > Math.abs(e.clientY - downClientY) * 1.4
      ) {
        petTravel += Math.abs(e.clientX - lastMoveClientX);
        lastMoveClientX = e.clientX;
        if (petTravel >= 28) {
          pointerMode = 'pet';
          motion.releasePress();
          window.petApi.reportInteraction({ type: 'pet' });
          return;
        }
      }
      if (dist >= 8) {
        pointerMode = 'drag';
        motion.releasePress();
        if (activePointerId !== null) {
          try {
            stageEl.setPointerCapture(activePointerId);
          } catch {
            // ignore pointer capture error
          }
        }
        window.petApi.reportInteraction({ type: 'drag_start' });
        return;
      }
    }

    if (pointerMode === 'pet') {
      return;
    }

    const hit = isOpaqueAt(e.clientX, e.clientY);
    updateMousePassThrough(!hit);

    if (hit) {
      if (hoverTimer === null && tooltipEl.classList.contains('hidden')) {
        hoverTimer = window.setTimeout(() => {
          tooltipEl.textContent = currentVisual.tooltipText;
          tooltipEl.classList.remove('hidden');
        }, 1000);
      }
    } else {
      if (hoverTimer !== null) {
        window.clearTimeout(hoverTimer);
        hoverTimer = null;
      }
      tooltipEl.classList.add('hidden');
    }
  });

  window.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (!isOpaqueAt(e.clientX, e.clientY)) return;
    pointerMode = 'down';
    activePointerId = e.pointerId;
    downClientX = e.clientX;
    downClientY = e.clientY;
    lastMoveClientX = e.clientX;
    downScreenX = e.screenX;
    downScreenY = e.screenY;
    lastDragScreenX = e.screenX;
    lastDragMoveAt = performance.now();
    winOriginX = window.screenX;
    winOriginY = window.screenY;
    petTravel = 0;
    motion.triggerPress();
  });

  function finishPointerInteraction(e: PointerEvent, allowPoke: boolean): void {
    if (pointerMode === 'drag') {
      motion.releasePress();
      const nextX = winOriginX + (e.screenX - downScreenX);
      const nextY = winOriginY + (e.screenY - downScreenY);
      window.petApi.moveWindow(nextX, nextY, true);
      window.petApi.reportInteraction({ type: 'drag_end' });
      dragVelocityX = 0;
    } else if (pointerMode === 'down' && allowPoke) {
      motion.triggerPokeSquash();
      window.petApi.reportInteraction({ type: 'poke' });
    } else {
      motion.releasePress();
    }
    releaseDragCapture();
    pointerMode = 'none';
  }

  window.addEventListener('pointerup', (e) => {
    if (e.button !== 0) return;
    finishPointerInteraction(e, true);
  });

  window.addEventListener('pointercancel', (e) => {
    finishPointerInteraction(e, false);
  });

  window.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (isOpaqueAt(e.clientX, e.clientY)) {
      window.petApi.reportInteraction({ type: 'open_context_menu' });
    }
  });

  // Ctrl+wheel live scaling (throttled config updates, main process resizes & re-grounds)
  let wheelScale = configScale;
  let lastWheelSendAt = 0;
  let wheelTimer: number | null = null;

  function sendWheelScale(): void {
    wheelTimer = null;
    lastWheelSendAt = performance.now();
    void window.petApi.updateConfig({ scale: wheelScale });
  }

  window.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey) return;
      if (!isOpaqueAt(e.clientX, e.clientY)) return;
      e.preventDefault();
      const dir = e.deltaY < 0 ? 1 : -1;
      wheelScale = Math.min(1.8, Math.max(0.6, Math.round((wheelScale + dir * 0.05) * 100) / 100));
      const elapsed = performance.now() - lastWheelSendAt;
      if (elapsed >= 80) {
        sendWheelScale();
      } else if (wheelTimer === null) {
        wheelTimer = window.setTimeout(sendWheelScale, 80 - elapsed);
      }
    },
    { passive: false }
  );

  window.addEventListener('resize', () => {
    syncViewportSize();
  });

  window.petApi.onConfigUpdate((config) => {
    configScale = config.scale;
    if (wheelTimer === null) {
      wheelScale = config.scale;
    }
    window.requestAnimationFrame(() => syncViewportSize());
  });
}

void bootstrap();
