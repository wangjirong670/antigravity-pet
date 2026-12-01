import './style.css';
import { Application, Sprite, Texture } from 'pixi.js';
import type { BubbleMessage, PetVisualSnapshot, SpriteEntry, SpriteManifest } from '@shared/types';
import { PetMotionController } from './motion';
import { PetEffectsLayer, type EffectAnchors } from './effects';

interface LoadedSprite {
  entry: SpriteEntry;
  texture: Texture;
  alpha: Uint8Array;
  width: number;
  height: number;
}

async function loadSpriteEntry(entry: SpriteEntry): Promise<LoadedSprite> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = `pet-asset://sprites/${entry.file}`;
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error(`Failed to load sprite: ${entry.file}`));
  });

  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  const alpha = new Uint8Array(img.naturalWidth * img.naturalHeight);
  if (ctx) {
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, img.naturalWidth, img.naturalHeight).data;
    for (let i = 0; i < alpha.length; i++) {
      alpha[i] = data[i * 4 + 3];
    }
  }

  return {
    entry,
    texture: Texture.from(img),
    alpha,
    width: img.naturalWidth,
    height: img.naturalHeight
  };
}

function resolveSpriteKey(manifest: SpriteManifest, pose: string, expr: string): string {
  const exact = `${pose}_${expr}`;
  if (manifest.sprites[exact]) return exact;
  const poseMeta = manifest.poses[pose];
  if (poseMeta) {
    const fallback = `${pose}_${poseMeta.defaultExpr}`;
    if (manifest.sprites[fallback]) return fallback;
  }
  return 'idle_smile';
}

async function bootstrap(): Promise<void> {
  const initial = await window.petApi.getInitialState();
  const manifest = initial.manifest;
  let currentVisual: PetVisualSnapshot = initial.visual;

  const stageEl = document.getElementById('stage') as HTMLDivElement;
  const bubbleEl = document.getElementById('bubble') as HTMLDivElement;
  const tooltipEl = document.getElementById('tooltip') as HTMLDivElement;

  const app = new Application();
  await app.init({
    resizeTo: stageEl,
    backgroundAlpha: 0,
    antialias: true,
    resolution: window.devicePixelRatio || 1,
    autoDensity: true
  });
  stageEl.appendChild(app.canvas);

  const spriteCache = new Map<string, LoadedSprite>();
  const firstKey = resolveSpriteKey(manifest, currentVisual.pose, currentVisual.expr);
  if (manifest.sprites[firstKey]) {
    spriteCache.set(firstKey, await loadSpriteEntry(manifest.sprites[firstKey]));
  }

  // Warm-load remaining sprites in background
  void Promise.all(
    Object.entries(manifest.sprites).map(async ([key, entry]) => {
      if (!spriteCache.has(key)) {
        try {
          spriteCache.set(key, await loadSpriteEntry(entry));
        } catch {
          // ignore individual asset error
        }
      }
    })
  );

  const anchorY = manifest.anchor.groundY / manifest.canvas.height;
  const petSprite = new Sprite(spriteCache.get(firstKey)?.texture ?? Texture.EMPTY);
  petSprite.anchor.set(0.5, anchorY);
  app.stage.addChild(petSprite);

  const motion = new PetMotionController();
  const effects = new PetEffectsLayer();
  app.stage.addChild(effects.container);

  let dragVelocityX = 0;
  let configScale = initial.config.scale;

  let activeSpriteKey = firstKey;
  let isBlinking = false;
  let nextBlinkAt = performance.now() + 3000 + Math.random() * 2500;
  let blinkEndAt = 0;

  function applyCurrentTexture(): void {
    const poseMeta = manifest.poses[currentVisual.pose];
    const targetExpr =
      isBlinking && poseMeta?.blinkExpr && !currentVisual.interaction
        ? poseMeta.blinkExpr
        : currentVisual.expr;
    const key = resolveSpriteKey(manifest, currentVisual.pose, targetExpr);
    if (key !== activeSpriteKey && spriteCache.has(key)) {
      activeSpriteKey = key;
      petSprite.texture = spriteCache.get(key)!.texture;
    } else if (!spriteCache.has(key) && manifest.sprites[key]) {
      void loadSpriteEntry(manifest.sprites[key]).then((loaded) => {
        spriteCache.set(key, loaded);
        activeSpriteKey = key;
        petSprite.texture = loaded.texture;
      });
    }
  }

  function updateLayout(): { scale: number; spriteX: number; spriteY: number } {
    const w = app.screen.width;
    const h = app.screen.height;
    const topMargin = 78;
    const bottomPad = 2;
    const availH = Math.max(80, h - topMargin - bottomPad);
    const scale = Math.min(w / manifest.canvas.width, availH / manifest.anchor.groundY);
    const spriteX = w * 0.5;
    const spriteY = h - bottomPad;
    return { scale, spriteX, spriteY };
  }

  function toScreenCoords(cx: number, cy: number): { x: number; y: number } {
    const lx = (cx - manifest.canvas.width * 0.5) * petSprite.scale.x;
    const ly = (cy - manifest.canvas.height * anchorY) * petSprite.scale.y;
    const cos = Math.cos(petSprite.rotation);
    const sin = Math.sin(petSprite.rotation);
    return { x: petSprite.x + lx * cos - ly * sin, y: petSprite.y + lx * sin + ly * cos };
  }

  app.ticker.add((ticker) => {
    const now = performance.now();
    const dt = Math.min(ticker.deltaMS / 1000, 0.05);

    if (!isBlinking && now >= nextBlinkAt) {
      isBlinking = true;
      blinkEndAt = now + 130;
      applyCurrentTexture();
    } else if (isBlinking && now >= blinkEndAt) {
      isBlinking = false;
      nextBlinkAt = now + 3200 + Math.random() * 2800;
      applyCurrentTexture();
    }

    const { scale, spriteX, spriteY } = updateLayout();
    const m = motion.update(dt, currentVisual, dragVelocityX);
    dragVelocityX *= Math.exp(-6 * dt);

    petSprite.position.set(spriteX + m.offsetX, spriteY + m.offsetY);
    petSprite.scale.set(scale * m.scaleX, scale * m.scaleY);
    petSprite.rotation = m.rotation;

    const loaded = spriteCache.get(activeSpriteKey);
    const hb = loaded?.entry.headBox ?? { x: 150, y: 0, width: 300, height: 280 };
    const bb = loaded?.entry.bbox ?? { x: 80, y: 0, width: 440, height: 760 };
    const headTop = toScreenCoords(hb.x + hb.width * 0.5, hb.y + 6);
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
  });

  let externallyPaused = false;
  function syncTickerState(): void {
    if (document.hidden || externallyPaused) {
      app.ticker.stop();
    } else {
      app.ticker.start();
    }
  }

  document.addEventListener('visibilitychange', syncTickerState);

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
    applyCurrentTexture();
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

  function toCanvasCoords(clientX: number, clientY: number): { cx: number; cy: number } | null {
    const scaleX = petSprite.scale.x;
    const scaleY = petSprite.scale.y;
    if (scaleX <= 0 || scaleY <= 0) return null;
    const dx = clientX - petSprite.x;
    const dy = clientY - petSprite.y;
    const cos = Math.cos(petSprite.rotation);
    const sin = Math.sin(petSprite.rotation);
    const rx = dx * cos + dy * sin;
    const ry = -dx * sin + dy * cos;
    const cx = rx / scaleX + manifest.canvas.width * 0.5;
    const cy = ry / scaleY + manifest.canvas.height * anchorY;
    if (cx < 0 || cy < 0 || cx >= manifest.canvas.width || cy >= manifest.canvas.height) {
      return null;
    }
    return { cx, cy };
  }

  function isOpaqueAt(clientX: number, clientY: number): boolean {
    if (!bubbleEl.classList.contains('hidden')) {
      const rect = bubbleEl.getBoundingClientRect();
      if (clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom) {
        return true;
      }
    }

    const loaded = spriteCache.get(activeSpriteKey);
    const coords = toCanvasCoords(clientX, clientY);
    if (!loaded || !coords) return false;
    const ix = Math.min(loaded.width - 1, Math.max(0, Math.floor(coords.cx)));
    const iy = Math.min(loaded.height - 1, Math.max(0, Math.floor(coords.cy)));
    return loaded.alpha[iy * loaded.width + ix] > 16;
  }

  function isInHeadBox(clientX: number, clientY: number): boolean {
    const loaded = spriteCache.get(activeSpriteKey);
    const coords = toCanvasCoords(clientX, clientY);
    if (!loaded || !coords) return false;
    const hb = loaded.entry.headBox;
    return coords.cx >= hb.x && coords.cx <= hb.x + hb.width && coords.cy >= hb.y && coords.cy <= hb.y + hb.height;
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
    syncTickerState();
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
      if (isInHeadBox(downClientX, downClientY) && Math.abs(e.clientX - downClientX) > Math.abs(e.clientY - downClientY) * 1.4) {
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
    app.resize();
  });

  window.petApi.onConfigUpdate((config) => {
    configScale = config.scale;
    if (wheelTimer === null) {
      wheelScale = config.scale;
    }
    window.requestAnimationFrame(() => app.resize());
  });
}

void bootstrap();
