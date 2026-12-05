import './style.css';
import { LOGICAL_CANVAS } from '@shared/constants';
import {
  DEFAULT_ANIMATION_CANVAS,
  computeStageLayout,
  getAnimationLogicalGroundY,
  mapAnimationBoxToLogical,
  type StageLayoutMetrics
} from '@shared/layout';
import type {
  AnimationManifest,
  BubbleMessage,
  PetAssetsUpdate,
  PetClipEventReport,
  PetVisualSnapshot,
  ResolvedAnimationAsset,
  SpriteBox
} from '@shared/types';
import { PetEffectsLayer, type EffectAnchors } from './effects';
import { PetMediaStage } from './media-stage';
import { PetMotionController, type MotionTransform } from './motion';

const DEFAULT_HEAD_BOX: SpriteBox = { x: 200, y: 80, width: 320, height: 280 };
const DEFAULT_BODY_BOX: SpriteBox = { x: 140, y: 70, width: 440, height: 600 };

function getLogicalBoxes(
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
  const fallbackCanvas = animManifest?.canvas ?? DEFAULT_ANIMATION_CANVAS;
  return {
    headBox: mapAnimationBoxToLogical(DEFAULT_HEAD_BOX, fallbackCanvas),
    bbox: mapAnimationBoxToLogical(DEFAULT_BODY_BOX, fallbackCanvas)
  };
}

async function bootstrap(): Promise<void> {
  const initial = await window.petApi.getInitialState();
  let animationManifest: AnimationManifest | null = initial.animationManifest ?? null;
  let animationsMap: Record<string, ResolvedAnimationAsset> = initial.animations ?? {};
  let currentVisual: PetVisualSnapshot = initial.visual;

  const getActiveLogicalGroundY = (): number => getAnimationLogicalGroundY(animationManifest);

  const stageEl = document.getElementById('stage') as HTMLDivElement;
  const bubbleEl = document.getElementById('bubble') as HTMLDivElement;
  const tooltipEl = document.getElementById('tooltip') as HTMLDivElement;

  const mediaStage = new PetMediaStage(stageEl);
  const effects = new PetEffectsLayer();
  stageEl.appendChild(effects.canvas);

  const motion = new PetMotionController();

  let configScale = initial.config.scale;
  let activeClipKey = currentVisual.clip?.clipId ?? '01_idle__stand_loop';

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

  function positionBubble(): void {
    const stageH = stageEl.clientHeight || window.innerHeight;
    const { headBox } = getLogicalBoxes(animationManifest, currentVisual.clip?.clipId);
    const headTopY = currentLayout.canvasTop + headBox.y * currentLayout.scale;
    const bubbleH = bubbleEl.offsetHeight || 36;
    const targetBottomY = Math.max(6 + bubbleH, headTopY - 12);
    bubbleEl.style.bottom = `${Math.round(stageH - targetBottomY)}px`;
  }

  function syncViewportSize(): void {
    const w = stageEl.clientWidth || window.innerWidth;
    const h = stageEl.clientHeight || window.innerHeight;
    effects.resize(w, h, window.devicePixelRatio || 1);
    currentLayout = computeStageLayout(w, h, getActiveLogicalGroundY());
    mediaStage.applyLayout(currentLayout, currentMotion);
    positionBubble();
  }

  function handleClipEvent(event: PetClipEventReport): void {
    window.petApi.reportClipEvent(event);
  }

  function applyCurrentMedia(force = false): void {
    const clip = currentVisual.clip;
    if (!clip) return;
    const animAsset = animationsMap[clip.clipId] ?? animationsMap['01_idle__stand_loop'];
    if (!animAsset) return;
    activeClipKey = clip.clipId;
    void mediaStage.showAnimationClip(clip, animAsset, { force, onClipEvent: handleClipEvent });
  }

  syncViewportSize();
  if (currentVisual.clip) {
    const initialAsset =
      animationsMap[currentVisual.clip.clipId] ?? animationsMap['01_idle__stand_loop'];
    if (initialAsset) {
      activeClipKey = currentVisual.clip.clipId;
      await mediaStage.showAnimationClip(currentVisual.clip, initialAsset, {
        force: true,
        onClipEvent: handleClipEvent
      });
    }
  }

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

    const w = stageEl.clientWidth || window.innerWidth;
    const h = stageEl.clientHeight || window.innerHeight;
    currentLayout = computeStageLayout(w, h, getActiveLogicalGroundY());
    effects.resize(w, h, window.devicePixelRatio || 1);

    currentMotion = motion.update(dt, currentVisual);
    mediaStage.applyLayout(currentLayout, currentMotion);

    const { headBox: hb, bbox: bb } = getLogicalBoxes(animationManifest, currentVisual.clip?.clipId);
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
    positionBubble();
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
    return !clipId || clipId === '01_idle__stand_loop';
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
    animationManifest = update.animationManifest;
    animationsMap = update.animations ?? {};

    const changedSet = update.changedKeys ? new Set(update.changedKeys) : null;
    if (!changedSet || changedSet.has(activeClipKey)) {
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

  function isOpaqueAt(clientX: number, clientY: number): boolean {
    if (!bubbleEl.classList.contains('hidden')) {
      const rect = bubbleEl.getBoundingClientRect();
      if (clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom) {
        return true;
      }
    }

    const coords = toLogicalCoords(clientX, clientY);
    if (!coords) return false;
    const { bbox } = getLogicalBoxes(animationManifest, currentVisual.clip?.clipId);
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
    winOriginX = window.screenX;
    winOriginY = window.screenY;
    if (isIdleVisualReady()) {
      motion.triggerPress();
    }
  });

  function triggerPokeInteraction(): void {
    const clipId = currentVisual.clip?.clipId;

    // Waking from sleep (sleep_enter / sleep_holding): avoid stacking poke squash on the wake transition.
    if (clipId === '02_sleep__01_doze_off') {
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
    activeClipKey = '01_idle__stand_loop';

    const switchPromise = mediaStage.showAnimationClip(
      {
        clipId: '01_idle__stand_loop',
        instanceId: interruptedInstanceId,
        loop: true,
        holdLastFrame: false,
        transition: 'cut'
      },
      idleAsset,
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
