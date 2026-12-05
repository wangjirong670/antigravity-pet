import './style.css';
import { LOGICAL_CANVAS } from '@shared/constants';
import {
  computeStageLayout,
  getAnimationLogicalGroundY,
  getLogicalGroundY,
  mapAnimationBoxToLogical,
  mapManifestBoxToLogical,
  type StageLayoutMetrics
} from '@shared/layout';
import type {
  AnimationClipMeta,
  AnimationId,
  AnimationManifest,
  BubbleMessage,
  PetAssetsUpdate,
  PetClipEventReport,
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
  key: string,
  animManifest?: AnimationManifest | null,
  clipId?: string
): { headBox: SpriteBox; bbox: SpriteBox } {
  if (animManifest && clipId) {
    const animMeta = animManifest.animations.find((a) => a.name === clipId);
    if (animMeta?.bbox && animMeta?.headBox) {
      const clipCanvas =
        animMeta.canvas_size && animMeta.canvas_size[0] > 0 && animMeta.canvas_size[1] > 0
          ? { width: animMeta.canvas_size[0], height: animMeta.canvas_size[1] }
          : animManifest.canvas;
      return {
        headBox: mapAnimationBoxToLogical(animMeta.headBox, clipCanvas),
        bbox: mapAnimationBoxToLogical(animMeta.bbox, clipCanvas)
      };
    }
  }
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
  let animationManifest: AnimationManifest | null = initial.animationManifest ?? null;
  let animationsMap: Record<string, ResolvedSpriteAsset> = initial.animations ?? {};
  let currentVisual: PetVisualSnapshot = initial.visual;

  const getAnimMeta = (clipId: string): AnimationClipMeta | undefined =>
    animationManifest?.animations.find((a) => a.name === clipId);

  const getActiveLogicalGroundY = (): number =>
    animationManifest ? getAnimationLogicalGroundY(animationManifest) : getLogicalGroundY(manifest);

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
    getActiveLogicalGroundY()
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
    currentLayout = computeStageLayout(w, h, getActiveLogicalGroundY());
    mediaStage.applyLayout(currentLayout, currentMotion);
  }

  function warmStaticAssets(): void {
    if (animationManifest && Object.keys(animationsMap).length > 0) return;
    for (const resolved of Object.values(assetsMap)) {
      if (resolved.primary.format !== 'webm') {
        mediaStage.warmImageAsset(resolved.primary);
      }
    }
  }

  function handleClipEvent(event: PetClipEventReport): void {
    window.petApi.reportClipEvent(event);
  }

  const CHAIN_PREFETCH_NEXT: Partial<Record<AnimationId, AnimationId>> = {
    '02_coding__01_enter_from_stand': '02_coding__02_loop',
    '02_coding__02_loop': '02_coding__03_exit_to_stand',
    '03_reading__01_enter_from_stand': '03_reading__02_loop',
    '03_reading__02_loop': '03_reading__03_exit_to_stand',
    '04_sleep__01_enter_from_stand': '04_sleep__02_exit_to_stand'
  };

  function prefetchNextChainClip(clipId: AnimationId): void {
    const nextClipId = CHAIN_PREFETCH_NEXT[clipId];
    if (!nextClipId) return;
    const nextAsset = animationsMap[nextClipId];
    if (nextAsset) {
      mediaStage.warmAnimationClip(nextClipId, nextAsset);
    }
  }

  function applyCurrentMedia(force = false): void {
    if (currentVisual.clip) {
      const animAsset = animationsMap[currentVisual.clip.clipId];
      if (animAsset) {
        activeSpriteKey = currentVisual.clip.clipId;
        prefetchNextChainClip(currentVisual.clip.clipId);
        void mediaStage.showAnimationClip(
          currentVisual.clip,
          animAsset,
          getAnimMeta(currentVisual.clip.clipId),
          { force, onClipEvent: handleClipEvent }
        );
        return;
      }
    }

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
  if (currentVisual.clip && animationsMap[currentVisual.clip.clipId]) {
    activeSpriteKey = currentVisual.clip.clipId;
    await mediaStage.showAnimationClip(
      currentVisual.clip,
      animationsMap[currentVisual.clip.clipId],
      getAnimMeta(currentVisual.clip.clipId),
      { force: true, onClipEvent: handleClipEvent }
    );
  } else {
    const firstAsset = resolveSpriteAsset(manifest, assetsMap, activeSpriteKey);
    if (firstAsset) {
      await mediaStage.showAsset(activeSpriteKey, firstAsset, { force: true });
    }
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

    mediaStage.tick(now);

    const animatedActive = Boolean(currentVisual.clip && animationsMap[currentVisual.clip.clipId]);
    if (!animatedActive) {
      if (!isBlinking && now >= nextBlinkAt) {
        isBlinking = true;
        blinkEndAt = now + 130;
        applyCurrentMedia();
      } else if (isBlinking && now >= blinkEndAt) {
        isBlinking = false;
        nextBlinkAt = now + 3200 + Math.random() * 2800;
        applyCurrentMedia();
      }
    }

    const w = stageEl.clientWidth || window.innerWidth;
    const h = stageEl.clientHeight || window.innerHeight;
    currentLayout = computeStageLayout(w, h, getActiveLogicalGroundY());
    effects.resize(w, h, window.devicePixelRatio || 1);

    currentMotion = motion.update(dt, currentVisual, dragVelocityX, animatedActive);
    dragVelocityX *= Math.exp(-6 * dt);
    mediaStage.applyLayout(currentLayout, currentMotion);

    const { headBox: hb, bbox: bb } = getLogicalBoxes(
      manifest,
      activeSpriteKey,
      animationManifest,
      currentVisual.clip?.clipId
    );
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

  interface PendingIdlePoke {
    seq: number;
    interruptedClipId: string;
    interruptedInstanceId: number | null;
    awaitingVisualSync: boolean;
    committed: boolean;
    promise: Promise<boolean>;
  }

  let pokeSquashSeq = 0;
  let pendingIdlePoke: PendingIdlePoke | null = null;

  function isIdleVisualReady(): boolean {
    if (pendingIdlePoke) {
      return pendingIdlePoke.committed;
    }
    const clipId = currentVisual.clip?.clipId;
    const hasAnimatedClip = Boolean(clipId && animationsMap[clipId]);
    return !hasAnimatedClip || clipId === '01_idle__stand_loop';
  }

  window.petApi.onVisualUpdate((snapshot: PetVisualSnapshot) => {
    if (
      pendingIdlePoke &&
      pendingIdlePoke.awaitingVisualSync &&
      snapshot.clip?.clipId === pendingIdlePoke.interruptedClipId &&
      snapshot.clip?.instanceId === pendingIdlePoke.interruptedInstanceId
    ) {
      tooltipEl.textContent = snapshot.tooltipText;
      return;
    }

    currentVisual = snapshot;
    tooltipEl.textContent = snapshot.tooltipText;

    if (
      pendingIdlePoke &&
      snapshot.clip?.clipId === '01_idle__stand_loop' &&
      animationsMap['01_idle__stand_loop'] &&
      mediaStage.adoptClipInstanceIfMatching('01_idle__stand_loop', snapshot.clip.instanceId)
    ) {
      pendingIdlePoke.awaitingVisualSync = false;
      if (pendingIdlePoke.committed) {
        pendingIdlePoke = null;
      }
      return;
    }

    if (pendingIdlePoke && snapshot.clip?.clipId !== '01_idle__stand_loop') {
      pendingIdlePoke = null;
      pokeSquashSeq += 1;
    }

    applyCurrentMedia();
  });

  window.petApi.onAssetsUpdate((update: PetAssetsUpdate) => {
    manifest = update.manifest;
    assetsMap = update.assets ?? {};
    if (update.animationManifest !== undefined) {
      animationManifest = update.animationManifest;
    }
    if (update.animations !== undefined) {
      animationsMap = update.animations;
    }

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
  let pointerMode: 'none' | 'down' | 'drag' = 'none';
  let activePointerId: number | null = null;
  let downClientX = 0;
  let downClientY = 0;
  let downScreenX = 0;
  let downScreenY = 0;
  let winOriginX = 0;
  let winOriginY = 0;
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
    const { bbox } = getLogicalBoxes(
      manifest,
      activeSpriteKey,
      animationManifest,
      currentVisual.clip?.clipId
    );
    return mediaStage.isOpaqueAtLogical(coords.lx, coords.ly, bbox);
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
      pokeSquashSeq += 1;
      pendingIdlePoke = null;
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
    downScreenX = e.screenX;
    downScreenY = e.screenY;
    lastDragScreenX = e.screenX;
    lastDragMoveAt = performance.now();
    winOriginX = window.screenX;
    winOriginY = window.screenY;
    if (isIdleVisualReady()) {
      motion.triggerPress();
    }
  });

  function triggerPokeInteraction(): void {
    const clipId = currentVisual.clip?.clipId;
    const hasAnimatedClip = Boolean(clipId && animationsMap[clipId]);

    // Waking from sleep (sleep_enter / sleep_holding): avoid stacking poke squash on the wake transition.
    if (hasAnimatedClip && clipId === '04_sleep__01_enter_from_stand') {
      window.petApi.reportInteraction({ type: 'poke' });
      return;
    }

    if (isIdleVisualReady()) {
      motion.triggerPokeSquash();
      window.petApi.reportInteraction({ type: 'poke' });
      return;
    }

    // Rapid second click while the first interrupt switch to 01_idle__stand_loop is still decoding
    if (pendingIdlePoke && !pendingIdlePoke.committed) {
      const seq = ++pokeSquashSeq;
      const inFlight = pendingIdlePoke;
      window.petApi.reportInteraction({ type: 'poke' });
      void inFlight.promise.then((ok) => {
        if (ok && seq === pokeSquashSeq && !externallyPaused) {
          motion.triggerPokeSquash();
        }
      });
      return;
    }

    const idleAsset = animationsMap['01_idle__stand_loop'];
    window.petApi.reportInteraction({ type: 'poke' });
    if (!idleAsset || !currentVisual.clip) {
      motion.triggerPokeSquash();
      return;
    }

    const seq = ++pokeSquashSeq;
    const interruptedClipId = currentVisual.clip.clipId;
    const interruptedInstanceId = currentVisual.clip.instanceId;
    activeSpriteKey = '01_idle__stand_loop';

    const switchPromise = mediaStage.showAnimationClip(
      {
        clipId: '01_idle__stand_loop',
        instanceId: interruptedInstanceId,
        loop: true,
        holdLastFrame: false,
        transition: 'cut'
      },
      idleAsset,
      getAnimMeta('01_idle__stand_loop'),
      { force: true, onClipEvent: handleClipEvent }
    );

    const entry: PendingIdlePoke = {
      seq,
      interruptedClipId,
      interruptedInstanceId,
      awaitingVisualSync: true,
      committed: false,
      promise: switchPromise
    };
    pendingIdlePoke = entry;

    void switchPromise.then((ok) => {
      if (pendingIdlePoke === entry) {
        entry.committed = ok;
        if (!ok || !entry.awaitingVisualSync) {
          pendingIdlePoke = null;
        }
      }
      if (!ok) {
        if (!entry.awaitingVisualSync && !externallyPaused) {
          applyCurrentMedia(true);
        }
        return;
      }
      if (seq === pokeSquashSeq && !externallyPaused) {
        motion.triggerPokeSquash();
      }
    });
  }

  function finishPointerInteraction(e: PointerEvent, allowPoke: boolean): void {
    if (pointerMode === 'drag') {
      motion.releasePress();
      const nextX = winOriginX + (e.screenX - downScreenX);
      const nextY = winOriginY + (e.screenY - downScreenY);
      window.petApi.moveWindow(nextX, nextY, true);
      window.petApi.reportInteraction({ type: 'drag_end' });
      dragVelocityX = 0;
    } else if (pointerMode === 'down' && allowPoke) {
      triggerPokeInteraction();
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

  // Re-sync 1:1 physical pixel canvas resolution when dragged across 4K <-> 1080p monitors
  let removeDprWatcher: (() => void) | null = null;
  const watchDprChange = () => {
    removeDprWatcher?.();
    const dpr = window.devicePixelRatio || 1;
    const mq = window.matchMedia(`(resolution: ${dpr}dppx)`);
    const onDprChange = () => {
      syncViewportSize();
      watchDprChange();
    };
    mq.addEventListener('change', onDprChange, { once: true });
    removeDprWatcher = () => mq.removeEventListener('change', onDprChange);
  };
  watchDprChange();

  window.petApi.onConfigUpdate((config) => {
    configScale = config.scale;
    if (wheelTimer === null) {
      wheelScale = config.scale;
    }
    window.requestAnimationFrame(() => syncViewportSize());
  });
}

void bootstrap();
