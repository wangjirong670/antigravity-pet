import { LOGICAL_CANVAS } from '@shared/constants';
import {
  getContainHeightRect,
  getNormalizedAssetRect,
  resolveAssetLayoutMode,
  type StageLayoutMetrics
} from '@shared/layout';
import type {
  ActiveClipDirective,
  AnimationClipMeta,
  AnimationId,
  PetClipEventReport,
  ResolvedSpriteAsset,
  SpriteAssetCandidate,
  SpriteBox,
  SpriteLayoutMode
} from '@shared/types';
import {
  AnimatedWebpPlayer,
  clearAnimatedWebpCache,
  isImageDecoderSupported,
  prefetchAnimatedWebp
} from './animated-webp-player';
import type { MotionTransform } from './motion';

interface AlphaMask {
  width: number;
  height: number;
  alpha: Uint8Array;
}

interface VideoClipBinding {
  clipId: AnimationId;
  instanceId: number;
  loop: boolean;
  holdLastFrame: boolean;
  onClipEvent?: (event: PetClipEventReport) => void;
}

interface MediaSlot {
  root: HTMLDivElement;
  img: HTMLImageElement;
  video: HTMLVideoElement;
  canvas: HTMLCanvasElement;
  animPlayer: AnimatedWebpPlayer | null;
  kind: 'none' | 'image' | 'video' | 'animated-canvas';
  gen: number;
  naturalSize?: { width: number; height: number };
  layoutMode?: SpriteLayoutMode;
  videoClipBinding: VideoClipBinding | null;
  videoClipCleanup: (() => void) | null;
}

const ALPHA_MASK_MAX_WIDTH = 256;
const ALPHA_CACHE_LIMIT = 64;
const VIDEO_SAMPLE_WIDTH = 128;
const VIDEO_SAMPLE_HEIGHT = 160;
const VIDEO_SAMPLE_INTERVAL_MS = 60;
const IMAGE_LOAD_TIMEOUT_MS = 3500;
const VIDEO_LOAD_TIMEOUT_MS = 4500;
const PRIMARY_RETRY_DELAY_MS = 250;
const PRIMARY_MAX_RETRIES = 2;

function createMediaSlot(): MediaSlot {
  const root = document.createElement('div');
  root.className = 'media-slot';

  const img = document.createElement('img');
  img.className = 'pet-media-el hidden';
  img.draggable = false;
  img.decoding = 'async';
  img.alt = '';
  img.crossOrigin = 'anonymous';

  const video = document.createElement('video');
  video.className = 'pet-media-el hidden';
  video.autoplay = true;
  video.loop = true;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';
  video.disablePictureInPicture = true;
  video.setAttribute('autoplay', '');
  video.setAttribute('loop', '');
  video.setAttribute('muted', '');
  video.setAttribute('playsinline', '');
  video.setAttribute('draggable', 'false');

  const canvas = document.createElement('canvas');
  canvas.className = 'pet-media-el hidden';
  canvas.setAttribute('draggable', 'false');

  root.appendChild(img);
  root.appendChild(video);
  root.appendChild(canvas);

  return {
    root,
    img,
    video,
    canvas,
    animPlayer: null,
    kind: 'none',
    gen: 0,
    videoClipBinding: null,
    videoClipCleanup: null
  };
}

function snapToDevicePixel(val: number, dpr: number): number {
  return Math.round(val * dpr) / dpr;
}

function applyLayoutClass(
  el: HTMLElement,
  layoutMode: SpriteLayoutMode,
  naturalSize?: { width: number; height: number },
  stageCanvasSize?: { width: number; height: number }
): void {
  el.classList.toggle('layout-full', layoutMode === 'full');
  el.classList.toggle('layout-legacy-inset', layoutMode === 'legacy-inset');
  el.classList.toggle('layout-contain-height', layoutMode === 'contain-height');
  if (layoutMode === 'contain-height' && naturalSize && naturalSize.width > 0 && naturalSize.height > 0) {
    const rect = getContainHeightRect(naturalSize.width, naturalSize.height);
    if (stageCanvasSize && stageCanvasSize.width > 0 && stageCanvasSize.height > 0) {
      const dpr = window.devicePixelRatio || 1;
      const cssW = snapToDevicePixel(stageCanvasSize.width * rect.width, dpr);
      const cssH = snapToDevicePixel(stageCanvasSize.height * rect.height, dpr);
      const cssL = snapToDevicePixel((stageCanvasSize.width - cssW) * 0.5, dpr);
      const cssT = snapToDevicePixel(stageCanvasSize.height * rect.top, dpr);
      el.style.left = `${cssL}px`;
      el.style.top = `${cssT}px`;
      el.style.width = `${cssW}px`;
      el.style.height = `${cssH}px`;
    } else {
      el.style.left = `${(rect.left * 100).toFixed(4)}%`;
      el.style.top = `${(rect.top * 100).toFixed(4)}%`;
      el.style.width = `${(rect.width * 100).toFixed(4)}%`;
      el.style.height = `${(rect.height * 100).toFixed(4)}%`;
    }
  } else {
    el.style.left = '';
    el.style.top = '';
    el.style.width = '';
    el.style.height = '';
  }
}

function buildRetryUrl(baseUrl: string, attempt: number): string {
  const sep = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${sep}retry=${attempt}_${Date.now()}`;
}

export class PetMediaStage {
  readonly rigEl: HTMLDivElement;
  readonly canvasEl: HTMLDivElement;

  private readonly slots: [MediaSlot, MediaSlot];
  private activeSlotIndex: 0 | 1 = 0;
  private hasRenderedAny = false;
  private loadSeq = 0;
  private paused = false;

  private displayedKey = '';
  private displayedUrl = '';
  private displayedClipInstanceId: number | null = null;
  private inFlightRequestSig = '';
  private inFlightClipId: string | null = null;
  private inFlightClipInstanceId: number | null = null;
  private inFlightPrimaryUrl = '';
  private activeCandidate: SpriteAssetCandidate | null = null;
  private activeLayoutMode: SpriteLayoutMode = 'legacy-inset';
  private activeNaturalSize: { width: number; height: number } | undefined;
  private lastStageCanvasSize: { width: number; height: number } | undefined;
  private isFallbackActive = false;
  private retryTimer: number | null = null;

  private readonly alphaCache = new Map<string, AlphaMask>();
  private readonly sampleCanvas: HTMLCanvasElement;
  private readonly sampleCtx: CanvasRenderingContext2D | null;
  private readonly videoSampleCanvas: HTMLCanvasElement;
  private readonly videoSampleCtx: CanvasRenderingContext2D | null;
  private videoSampleAlpha: Uint8Array | null = null;
  private lastVideoSampleAt = 0;

  constructor(container: HTMLElement) {
    this.rigEl = document.createElement('div');
    this.rigEl.className = 'pet-rig';

    this.canvasEl = document.createElement('div');
    this.canvasEl.className = 'pet-canvas';

    this.slots = [createMediaSlot(), createMediaSlot()];
    this.canvasEl.appendChild(this.slots[0].root);
    this.canvasEl.appendChild(this.slots[1].root);
    this.rigEl.appendChild(this.canvasEl);
    container.appendChild(this.rigEl);

    this.sampleCanvas = document.createElement('canvas');
    this.sampleCtx = this.sampleCanvas.getContext('2d', { willReadFrequently: true });

    this.videoSampleCanvas = document.createElement('canvas');
    this.videoSampleCanvas.width = VIDEO_SAMPLE_WIDTH;
    this.videoSampleCanvas.height = VIDEO_SAMPLE_HEIGHT;
    this.videoSampleCtx = this.videoSampleCanvas.getContext('2d', { willReadFrequently: true });
  }

  getActiveFormat(): SpriteAssetCandidate['format'] | null {
    return this.activeCandidate?.format ?? null;
  }

  isVideoActive(): boolean {
    return this.activeCandidate?.format === 'webm';
  }

  isAnimatedClipActive(): boolean {
    const slot = this.slots[this.activeSlotIndex];
    return slot.kind === 'animated-canvas' || slot.kind === 'video';
  }

  warmAnimationClip(clipId: AnimationId, asset: ResolvedSpriteAsset): void {
    if (asset.primary.format === 'webp' && isImageDecoderSupported()) {
      prefetchAnimatedWebp(clipId, asset.primary.url);
    }
  }

  tick(nowMs: number): void {
    const activeSlot = this.slots[this.activeSlotIndex];
    if (activeSlot.kind === 'animated-canvas' && activeSlot.animPlayer) {
      activeSlot.animPlayer.tick(nowMs);
    }
  }

  private computeDisplayPixelSize(naturalSize?: { width: number; height: number }): { width: number; height: number } | undefined {
    const stage = this.lastStageCanvasSize;
    if (!stage || stage.width <= 0 || stage.height <= 0) return undefined;
    const dpr = window.devicePixelRatio || 1;
    const rect = getContainHeightRect(naturalSize?.width, naturalSize?.height);
    return {
      width: Math.max(32, Math.round(stage.width * rect.width * dpr)),
      height: Math.max(32, Math.round(stage.height * rect.height * dpr))
    };
  }

  applyLayout(layout: StageLayoutMetrics, motion: MotionTransform): void {
    const dpr = window.devicePixelRatio || 1;
    const snappedLeft = snapToDevicePixel(layout.canvasLeft, dpr);
    const snappedTop = snapToDevicePixel(layout.canvasTop, dpr);
    const snappedWidth = snapToDevicePixel(layout.canvasWidth, dpr);
    const snappedHeight = snapToDevicePixel(layout.canvasHeight, dpr);

    const stageChanged =
      !this.lastStageCanvasSize ||
      Math.abs(this.lastStageCanvasSize.width - snappedWidth) > 0.01 ||
      Math.abs(this.lastStageCanvasSize.height - snappedHeight) > 0.01;
    this.lastStageCanvasSize = { width: snappedWidth, height: snappedHeight };

    this.rigEl.style.left = `${snappedLeft}px`;
    this.rigEl.style.top = `${snappedTop}px`;
    this.rigEl.style.width = `${snappedWidth}px`;
    this.rigEl.style.height = `${snappedHeight}px`;

    const isIdentity =
      Math.abs(motion.offsetX) < 0.01 &&
      Math.abs(motion.offsetY) < 0.01 &&
      Math.abs(motion.rotation) < 1e-4 &&
      Math.abs(motion.scaleX - 1) < 1e-4 &&
      Math.abs(motion.scaleY - 1) < 1e-4;

    if (isIdentity) {
      this.rigEl.style.transform = 'none';
    } else {
      const originX = layout.pivotX - snappedLeft;
      const originY = layout.pivotY - snappedTop;
      this.rigEl.style.transformOrigin = `${originX}px ${originY}px`;
      this.rigEl.style.transform = `translate3d(${motion.offsetX}px, ${motion.offsetY}px, 0) rotate(${motion.rotation}rad) scale(${motion.scaleX}, ${motion.scaleY})`;
    }

    // Keep contain-height media elements pixel-snapped and sync physical pixel target to animated players
    for (const slot of this.slots) {
      if (slot.kind === 'animated-canvas' && slot.animPlayer) {
        const nat = slot.animPlayer.getNaturalSize();
        const disp = this.computeDisplayPixelSize(nat);
        if (disp) {
          slot.animPlayer.setDisplayPixelSize(disp.width, disp.height);
        }
        if (stageChanged && (slot.layoutMode ?? this.activeLayoutMode) === 'contain-height') {
          applyLayoutClass(slot.canvas, 'contain-height', nat, this.lastStageCanvasSize);
        }
      } else if (stageChanged && slot.kind === 'video' && slot.layoutMode === 'contain-height' && slot.naturalSize) {
        applyLayoutClass(slot.video, 'contain-height', slot.naturalSize, this.lastStageCanvasSize);
      } else if (stageChanged && slot.kind === 'image' && slot.layoutMode === 'contain-height' && slot.naturalSize) {
        applyLayoutClass(slot.img, 'contain-height', slot.naturalSize, this.lastStageCanvasSize);
      }
    }
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    const activeSlot = this.slots[this.activeSlotIndex];
    if (activeSlot.kind === 'video') {
      if (paused) {
        activeSlot.video.pause();
      } else {
        void activeSlot.video.play().catch(() => {});
      }
    } else if (activeSlot.kind === 'animated-canvas' && activeSlot.animPlayer) {
      activeSlot.animPlayer.setPaused(paused);
    }
  }

  pruneAlphaCache(validUrls: Set<string>): void {
    for (const url of this.alphaCache.keys()) {
      if (!validUrls.has(url)) {
        this.alphaCache.delete(url);
      }
    }
  }

  warmImageAsset(candidate: SpriteAssetCandidate): void {
    if (candidate.format === 'webm') return;
    if (this.alphaCache.has(candidate.url)) return;

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        this.cacheImageAlpha(candidate.url, img);
      }
    };
    img.src = candidate.url;
  }

  /**
   * Synchronizes clip instanceId when an optimistic local switch (such as poke
   * interrupting a non-idle clip back to 01_idle__stand_loop) is confirmed by
   * the main-process visual snapshot, avoiding a duplicate decode/frame-0 reset.
   */
  adoptClipInstanceIfMatching(clipId: string, instanceId: number): boolean {
    if (this.inFlightClipId === clipId) {
      this.inFlightClipInstanceId = instanceId;
      if (this.inFlightPrimaryUrl) {
        this.inFlightRequestSig = `clip|${clipId}|${instanceId}|${this.inFlightPrimaryUrl}`;
      }
      return true;
    }
    if (
      this.hasRenderedAny &&
      this.displayedKey === clipId &&
      this.displayedClipInstanceId !== null &&
      !this.isFallbackActive
    ) {
      this.displayedClipInstanceId = instanceId;
      const activeSlot = this.slots[this.activeSlotIndex];
      if (activeSlot.videoClipBinding && activeSlot.videoClipBinding.clipId === clipId) {
        activeSlot.videoClipBinding.instanceId = instanceId;
      }
      return true;
    }
    return false;
  }

  async showAnimationClip(
    directive: ActiveClipDirective,
    asset: ResolvedSpriteAsset,
    meta?: AnimationClipMeta,
    options: { force?: boolean; onClipEvent?: (event: PetClipEventReport) => void } = {}
  ): Promise<boolean> {
    const requestSig = `clip|${directive.clipId}|${directive.instanceId}|${asset.primary.url}`;
    if (
      !options.force &&
      ((this.hasRenderedAny &&
        this.displayedKey === directive.clipId &&
        this.displayedClipInstanceId === directive.instanceId &&
        this.displayedUrl === asset.primary.url &&
        !this.isFallbackActive) ||
        this.inFlightRequestSig === requestSig)
    ) {
      return true;
    }

    this.clearRetryTimer();
    const seq = ++this.loadSeq;
    this.inFlightRequestSig = requestSig;
    this.inFlightClipId = directive.clipId;
    this.inFlightClipInstanceId = directive.instanceId;
    this.inFlightPrimaryUrl = asset.primary.url;
    const candidates = [asset.primary, ...asset.fallbacks];

    for (let i = 0; i < candidates.length; i++) {
      if (seq !== this.loadSeq) return false;
      const candidate = candidates[i];

      // 1. Prefer isolated AnimatedWebpPlayer (touches ZERO slot DOM while decoding!)
      if (candidate.format === 'webp' && isImageDecoderSupported()) {
        const metaSize =
          meta?.canvas_size && meta.canvas_size.length === 2
            ? { width: meta.canvas_size[0], height: meta.canvas_size[1] }
            : undefined;
        const player = new AnimatedWebpPlayer({
          clipId: directive.clipId,
          instanceId: directive.instanceId,
          url: candidate.url,
          loop: directive.loop,
          holdLastFrame: directive.holdLastFrame,
          defaultFps: meta?.fps ?? 24,
          displayPixelSize: this.computeDisplayPixelSize(metaSize),
          onClipEvent: options.onClipEvent
        });

        const ok = await player.load();
        if (!ok || seq !== this.loadSeq) {
          player.dispose();
          if (seq !== this.loadSeq) return false;
        } else {
          const standbyIndex: 0 | 1 = this.hasRenderedAny ? (this.activeSlotIndex === 0 ? 1 : 0) : 0;
          const standbySlot = this.slots[standbyIndex];
          const naturalSize = player.getNaturalSize();
          const layoutMode = resolveAssetLayoutMode(
            naturalSize.width,
            naturalSize.height,
            candidate.layout ?? 'contain-height'
          );
          this.mountAnimatedPlayerIntoSlot(standbySlot, player, layoutMode, naturalSize);
          const committedInstanceId =
            this.inFlightClipId === directive.clipId && this.inFlightClipInstanceId !== null
              ? this.inFlightClipInstanceId
              : directive.instanceId;
          this.inFlightRequestSig = '';
          this.inFlightClipId = null;
          this.inFlightClipInstanceId = null;
          this.inFlightPrimaryUrl = '';
          const effectiveTransition: 'cut' | 'crossfade' =
            directive.transition === 'crossfade' || this.activeCandidate?.format === 'webm'
              ? 'crossfade'
              : 'cut';
          this.commitSlot(
            standbyIndex,
            directive.clipId,
            candidate,
            layoutMode,
            i > 0,
            committedInstanceId,
            naturalSize,
            effectiveTransition
          );
          return true;
        }
      }

      // 2. Native <video> (VP9+Alpha WebM primary path) or standard <img> on standby slot
      if (seq !== this.loadSeq) return false;
      const standbyIndex: 0 | 1 = this.hasRenderedAny ? (this.activeSlotIndex === 0 ? 1 : 0) : 0;
      const clipBinding: VideoClipBinding = {
        clipId: directive.clipId,
        instanceId: directive.instanceId,
        loop: directive.loop,
        holdLastFrame: directive.holdLastFrame,
        onClipEvent: options.onClipEvent
      };
      const loaded = await this.loadCandidateIntoSlot(standbyIndex, candidate, candidate.url, seq, clipBinding);
      if (seq !== this.loadSeq) {
        return false;
      }

      if (loaded) {
        const committedInstanceId =
          this.inFlightClipId === directive.clipId && this.inFlightClipInstanceId !== null
            ? this.inFlightClipInstanceId
            : directive.instanceId;
        this.inFlightRequestSig = '';
        this.inFlightClipId = null;
        this.inFlightClipInstanceId = null;
        this.inFlightPrimaryUrl = '';
        const effectiveTransition: 'cut' | 'crossfade' =
          directive.transition === 'crossfade' ||
          candidate.format === 'webm' ||
          this.activeCandidate?.format === 'webm'
            ? 'crossfade'
            : 'cut';
        this.commitSlot(
          standbyIndex,
          directive.clipId,
          candidate,
          loaded.layoutMode,
          i > 0,
          committedInstanceId,
          loaded.naturalSize,
          effectiveTransition
        );
        return true;
      }
    }

    if (seq === this.loadSeq) {
      this.inFlightRequestSig = '';
      this.inFlightClipId = null;
      this.inFlightClipInstanceId = null;
      this.inFlightPrimaryUrl = '';
    }
    return false;
  }

  async showAsset(
    key: string,
    asset: ResolvedSpriteAsset,
    options: { force?: boolean; retryAttempt?: number } = {}
  ): Promise<boolean> {
    const retryAttempt = options.retryAttempt ?? 0;
    const requestSig = `asset|${key}|${asset.primary.url}`;
    if (
      !options.force &&
      ((this.hasRenderedAny &&
        this.displayedKey === key &&
        this.displayedClipInstanceId === null &&
        this.displayedUrl === asset.primary.url &&
        !this.isFallbackActive) ||
        this.inFlightRequestSig === requestSig)
    ) {
      return true;
    }

    this.clearRetryTimer();
    const seq = ++this.loadSeq;
    this.inFlightRequestSig = requestSig;
    this.inFlightClipId = null;
    this.inFlightClipInstanceId = null;
    this.inFlightPrimaryUrl = '';
    const candidates = [asset.primary, ...asset.fallbacks];

    for (let i = 0; i < candidates.length; i++) {
      if (seq !== this.loadSeq) return false;
      const candidate = candidates[i];
      const requestUrl =
        i === 0 && retryAttempt > 0 ? buildRetryUrl(candidate.url, retryAttempt) : candidate.url;

      const standbyIndex: 0 | 1 = this.hasRenderedAny ? (this.activeSlotIndex === 0 ? 1 : 0) : 0;
      const loaded = await this.loadCandidateIntoSlot(standbyIndex, candidate, requestUrl, seq);
      if (seq !== this.loadSeq) {
        return false;
      }

      if (loaded) {
        this.inFlightRequestSig = '';
        this.commitSlot(
          standbyIndex,
          key,
          candidate,
          loaded.layoutMode,
          i > 0,
          null,
          loaded.naturalSize,
          'cut'
        );
        if (i > 0 && retryAttempt < PRIMARY_MAX_RETRIES) {
          this.schedulePrimaryRetry(key, asset, retryAttempt + 1);
        }
        return true;
      }
    }

    if (seq === this.loadSeq) {
      this.inFlightRequestSig = '';
    }
    return false;
  }

  isOpaqueAtLogical(lx: number, ly: number, fallbackBox?: SpriteBox): boolean {
    if (!this.hasRenderedAny) return false;
    if (lx < 0 || ly < 0 || lx >= LOGICAL_CANVAS.width || ly >= LOGICAL_CANVAS.height) {
      return false;
    }

    const rect = getNormalizedAssetRect(this.activeLayoutMode, this.activeNaturalSize);
    const nx = lx / LOGICAL_CANVAS.width;
    const ny = ly / LOGICAL_CANVAS.height;
    const u = (nx - rect.left) / rect.width;
    const v = (ny - rect.top) / rect.height;
    if (u < 0 || u >= 1 || v < 0 || v >= 1) {
      return false;
    }

    const activeSlot = this.slots[this.activeSlotIndex];
    if (activeSlot.kind === 'animated-canvas') {
      const alpha = this.sampleDynamicCanvasAlpha(activeSlot.canvas);
      if (alpha) {
        const ix = Math.min(VIDEO_SAMPLE_WIDTH - 1, Math.max(0, Math.floor(u * VIDEO_SAMPLE_WIDTH)));
        const iy = Math.min(VIDEO_SAMPLE_HEIGHT - 1, Math.max(0, Math.floor(v * VIDEO_SAMPLE_HEIGHT)));
        return alpha[iy * VIDEO_SAMPLE_WIDTH + ix] > 16;
      }
    } else if (activeSlot.kind === 'image') {
      let mask = this.alphaCache.get(this.displayedUrl);
      if (!mask && activeSlot.img.complete && activeSlot.img.naturalWidth > 0) {
        mask = this.cacheImageAlpha(this.displayedUrl, activeSlot.img) ?? undefined;
      }
      if (mask) {
        const ix = Math.min(mask.width - 1, Math.max(0, Math.floor(u * mask.width)));
        const iy = Math.min(mask.height - 1, Math.max(0, Math.floor(v * mask.height)));
        return mask.alpha[iy * mask.width + ix] > 16;
      }
    } else if (activeSlot.kind === 'video') {
      const alpha = this.sampleVideoAlpha(activeSlot.video);
      if (alpha) {
        const ix = Math.min(VIDEO_SAMPLE_WIDTH - 1, Math.max(0, Math.floor(u * VIDEO_SAMPLE_WIDTH)));
        const iy = Math.min(VIDEO_SAMPLE_HEIGHT - 1, Math.max(0, Math.floor(v * VIDEO_SAMPLE_HEIGHT)));
        return alpha[iy * VIDEO_SAMPLE_WIDTH + ix] > 16;
      }
    }

    if (fallbackBox) {
      return (
        lx >= fallbackBox.x &&
        lx <= fallbackBox.x + fallbackBox.width &&
        ly >= fallbackBox.y &&
        ly <= fallbackBox.y + fallbackBox.height
      );
    }
    return true;
  }

  dispose(): void {
    this.clearRetryTimer();
    this.loadSeq += 1;
    this.inFlightRequestSig = '';
    this.inFlightClipId = null;
    this.inFlightClipInstanceId = null;
    this.inFlightPrimaryUrl = '';
    this.resetSlot(this.slots[0]);
    this.resetSlot(this.slots[1]);
    this.alphaCache.clear();
    clearAnimatedWebpCache();
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private schedulePrimaryRetry(key: string, asset: ResolvedSpriteAsset, nextAttempt: number): void {
    this.clearRetryTimer();
    const expectedUrl = asset.primary.url;
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = null;
      if (this.displayedKey !== key || !this.isFallbackActive) return;
      if (asset.primary.url !== expectedUrl) return;
      void this.showAsset(key, asset, { force: true, retryAttempt: nextAttempt });
    }, PRIMARY_RETRY_DELAY_MS * nextAttempt);
  }

  private commitSlot(
    nextIndex: 0 | 1,
    key: string,
    candidate: SpriteAssetCandidate,
    layoutMode: SpriteLayoutMode,
    isFallback: boolean,
    clipInstanceId: number | null,
    naturalSize?: { width: number; height: number },
    transition: 'cut' | 'crossfade' = 'cut'
  ): void {
    const prevIndex = this.activeSlotIndex;
    const nextSlot = this.slots[nextIndex];
    const prevSlot = this.slots[prevIndex];

    const useCrossfade = transition === 'crossfade' && this.hasRenderedAny && prevIndex !== nextIndex;

    nextSlot.gen += 1;
    const nextGen = nextSlot.gen;

    if (useCrossfade) {
      // Keep prevSlot fully opaque underneath (z-index: 1) while nextSlot fades in on top (z-index: 2).
      // This eliminates both the visibility:hidden instant-vanish flash and 50/50 alpha dip transparency.
      const prevGen = prevSlot.gen;
      prevSlot.root.classList.remove('active', 'crossfade');
      prevSlot.root.classList.add('leaving');

      nextSlot.root.classList.remove('leaving', 'active', 'crossfade');
      void nextSlot.root.offsetWidth;
      nextSlot.root.classList.add('crossfade', 'active');

      const toRelease = prevSlot;
      window.setTimeout(() => {
        if (toRelease.gen === prevGen && !toRelease.root.classList.contains('active')) {
          toRelease.root.classList.remove('leaving', 'crossfade');
          this.releaseSlotMedia(toRelease);
        }
        if (nextSlot.gen === nextGen && nextSlot.root.classList.contains('active')) {
          nextSlot.root.classList.remove('crossfade');
        }
      }, 215);
    } else {
      nextSlot.root.classList.remove('leaving', 'crossfade');
      nextSlot.root.classList.add('active');
      if (this.hasRenderedAny && prevIndex !== nextIndex) {
        prevSlot.root.classList.remove('active', 'leaving', 'crossfade');
        this.releaseSlotMedia(prevSlot);
      }
    }

    this.activeSlotIndex = nextIndex;
    this.hasRenderedAny = true;
    this.displayedKey = key;
    this.displayedUrl = candidate.url;
    this.displayedClipInstanceId = clipInstanceId;
    this.activeCandidate = candidate;
    this.activeLayoutMode = layoutMode;
    this.activeNaturalSize = naturalSize;
    this.isFallbackActive = isFallback;
    this.videoSampleAlpha = null;
    this.lastVideoSampleAt = 0;

    if (nextSlot.kind === 'video') {
      if (clipInstanceId !== null && nextSlot.videoClipBinding) {
        nextSlot.videoClipBinding.instanceId = clipInstanceId;
      }
      if (this.paused) {
        nextSlot.video.pause();
      } else {
        void nextSlot.video.play().catch(() => {});
      }
    } else if (nextSlot.kind === 'animated-canvas' && nextSlot.animPlayer) {
      nextSlot.animPlayer.setPaused(this.paused);
    }
  }

  private clearSlotVideoBinding(slot: MediaSlot): void {
    if (slot.videoClipCleanup) {
      slot.videoClipCleanup();
      slot.videoClipCleanup = null;
    }
    slot.videoClipBinding = null;
  }

  private releaseSlotMedia(slot: MediaSlot): void {
    this.clearSlotVideoBinding(slot);
    if (slot.animPlayer) {
      slot.animPlayer.dispose();
      slot.animPlayer = null;
    }
    if (slot.kind === 'video') {
      slot.video.pause();
      slot.video.removeAttribute('src');
      slot.video.load();
    }
    slot.naturalSize = undefined;
    slot.layoutMode = undefined;
  }

  private resetSlot(slot: MediaSlot): void {
    this.clearSlotVideoBinding(slot);
    slot.root.classList.remove('active', 'leaving', 'crossfade');
    slot.img.classList.add('hidden');
    slot.video.classList.add('hidden');
    slot.canvas.classList.add('hidden');
    if (slot.animPlayer) {
      slot.animPlayer.dispose();
      slot.animPlayer = null;
    }
    slot.video.pause();
    slot.video.removeAttribute('src');
    slot.video.load();
    slot.kind = 'none';
    slot.naturalSize = undefined;
    slot.layoutMode = undefined;
  }

  private mountAnimatedPlayerIntoSlot(
    slot: MediaSlot,
    player: AnimatedWebpPlayer,
    layoutMode: SpriteLayoutMode,
    naturalSize: { width: number; height: number }
  ): void {
    slot.gen += 1;
    slot.root.classList.remove('leaving', 'crossfade');
    this.clearSlotVideoBinding(slot);
    if (slot.animPlayer) {
      slot.animPlayer.dispose();
      slot.animPlayer = null;
    }
    slot.img.classList.add('hidden');
    slot.video.pause();
    slot.video.classList.add('hidden');
    slot.video.removeAttribute('src');
    slot.video.load();

    applyLayoutClass(player.canvas, layoutMode, naturalSize, this.lastStageCanvasSize);
    const disp = this.computeDisplayPixelSize(naturalSize);
    if (disp) {
      player.setDisplayPixelSize(disp.width, disp.height);
    }
    player.canvas.classList.remove('hidden');
    if (slot.canvas.parentElement === slot.root) {
      slot.root.replaceChild(player.canvas, slot.canvas);
    } else {
      slot.root.appendChild(player.canvas);
    }
    slot.canvas = player.canvas;
    slot.animPlayer = player;
    slot.kind = 'animated-canvas';
    slot.naturalSize = naturalSize;
    slot.layoutMode = layoutMode;
  }

  private loadCandidateIntoSlot(
    slotIndex: 0 | 1,
    candidate: SpriteAssetCandidate,
    requestUrl: string,
    seq: number,
    clipBinding?: VideoClipBinding
  ): Promise<{ layoutMode: SpriteLayoutMode; naturalSize?: { width: number; height: number } } | null> {
    const slot = this.slots[slotIndex];
    if (candidate.format === 'webm') {
      return this.loadVideoIntoSlot(slot, candidate, requestUrl, seq, clipBinding);
    }
    return this.loadImageIntoSlot(slot, candidate, requestUrl, seq);
  }

  private loadImageIntoSlot(
    slot: MediaSlot,
    candidate: SpriteAssetCandidate,
    requestUrl: string,
    seq: number
  ): Promise<{ layoutMode: SpriteLayoutMode; naturalSize?: { width: number; height: number } } | null> {
    return new Promise((resolve) => {
      this.clearSlotVideoBinding(slot);
      if (slot.animPlayer) {
        slot.animPlayer.dispose();
        slot.animPlayer = null;
      }
      slot.canvas.classList.add('hidden');
      slot.video.pause();
      slot.video.classList.add('hidden');
      slot.video.removeAttribute('src');
      slot.video.load();

      const img = slot.img;
      let settled = false;
      const cleanup = () => {
        img.onload = null;
        img.onerror = null;
        window.clearTimeout(timer);
      };
      const finish = (
        result: { layoutMode: SpriteLayoutMode; naturalSize?: { width: number; height: number } } | null
      ) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(result);
      };

      const timer = window.setTimeout(() => finish(null), IMAGE_LOAD_TIMEOUT_MS);

      img.onload = async () => {
        if (seq !== this.loadSeq) {
          finish(null);
          return;
        }
        try {
          if (typeof img.decode === 'function') {
            await img.decode();
          }
        } catch {
          // decode() may reject on animated WebP in some engines even when drawable; keep going if dimensions are valid
        }
        if (seq !== this.loadSeq || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
          finish(null);
          return;
        }
        const naturalSize = { width: img.naturalWidth, height: img.naturalHeight };
        const layoutMode = resolveAssetLayoutMode(
          img.naturalWidth,
          img.naturalHeight,
          candidate.layout
        );
        applyLayoutClass(img, layoutMode, naturalSize, this.lastStageCanvasSize);
        img.classList.remove('hidden');
        slot.kind = 'image';
        slot.naturalSize = naturalSize;
        slot.layoutMode = layoutMode;
        this.cacheImageAlpha(candidate.url, img);
        finish({ layoutMode, naturalSize });
      };

      img.onerror = () => finish(null);

      // Force reload when reusing the same URL after a hot update or retry
      if (img.src === requestUrl) {
        img.removeAttribute('src');
      }
      img.src = requestUrl;
    });
  }

  private loadVideoIntoSlot(
    slot: MediaSlot,
    candidate: SpriteAssetCandidate,
    requestUrl: string,
    seq: number,
    clipBinding?: VideoClipBinding
  ): Promise<{ layoutMode: SpriteLayoutMode; naturalSize?: { width: number; height: number } } | null> {
    return new Promise((resolve) => {
      this.clearSlotVideoBinding(slot);
      if (slot.animPlayer) {
        slot.animPlayer.dispose();
        slot.animPlayer = null;
      }
      slot.canvas.classList.add('hidden');
      slot.img.classList.add('hidden');

      const video = slot.video;
      let settled = false;
      const cleanup = () => {
        video.oncanplay = null;
        video.onloadeddata = null;
        video.onerror = null;
        window.clearTimeout(timer);
      };
      const finish = (
        result: { layoutMode: SpriteLayoutMode; naturalSize?: { width: number; height: number } } | null
      ) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(result);
      };

      const timer = window.setTimeout(() => finish(null), VIDEO_LOAD_TIMEOUT_MS);

      const handleReady = async () => {
        if (seq !== this.loadSeq) {
          finish(null);
          return;
        }
        if (video.videoWidth <= 0 || video.videoHeight <= 0) {
          return;
        }
        const naturalSize = { width: video.videoWidth, height: video.videoHeight };
        const layoutMode = resolveAssetLayoutMode(
          video.videoWidth,
          video.videoHeight,
          candidate.layout
        );
        applyLayoutClass(video, layoutMode, naturalSize, this.lastStageCanvasSize);
        video.classList.remove('hidden');
        slot.kind = 'video';
        slot.naturalSize = naturalSize;
        slot.layoutMode = layoutMode;

        if (clipBinding) {
          const binding: VideoClipBinding = { ...clipBinding };
          slot.videoClipBinding = binding;
          let lastTime = 0;

          const onEnded = () => {
            if (slot.videoClipBinding !== binding) return;
            binding.onClipEvent?.({
              type: 'ended',
              clipId: binding.clipId,
              instanceId: binding.instanceId
            });
          };

          const onTimeUpdate = () => {
            if (slot.videoClipBinding !== binding) return;
            const cur = video.currentTime;
            const dur = video.duration;
            if (binding.loop && Number.isFinite(dur) && dur > 0.5 && lastTime > dur * 0.6 && cur < lastTime - 0.4) {
              binding.onClipEvent?.({
                type: 'loop_boundary',
                clipId: binding.clipId,
                instanceId: binding.instanceId
              });
            }
            lastTime = cur;
          };

          if (!binding.loop) {
            video.addEventListener('ended', onEnded);
          } else {
            video.addEventListener('timeupdate', onTimeUpdate);
          }
          slot.videoClipCleanup = () => {
            video.removeEventListener('ended', onEnded);
            video.removeEventListener('timeupdate', onTimeUpdate);
          };
        }

        if (!this.paused) {
          try {
            await video.play();
          } catch {
            // muted autoplay can occasionally reject transiently; video frame is still ready
          }
          // Wait for Chromium to commit the first decoded video frame to the compositor before fading in
          if (seq === this.loadSeq && typeof video.requestVideoFrameCallback === 'function') {
            await new Promise<void>((r) => {
              let done = false;
              const complete = () => {
                if (done) return;
                done = true;
                window.clearTimeout(rvfcTimer);
                r();
              };
              const rvfcTimer = window.setTimeout(complete, 120);
              video.requestVideoFrameCallback(() => complete());
            });
          }
        }
        if (seq !== this.loadSeq) {
          finish(null);
          return;
        }
        finish({ layoutMode, naturalSize });
      };

      video.oncanplay = () => {
        void handleReady();
      };
      video.onloadeddata = () => {
        if (video.readyState >= 2) {
          void handleReady();
        }
      };
      video.onerror = () => finish(null);

      video.pause();
      video.muted = true;
      video.loop = clipBinding ? clipBinding.loop : true;
      video.autoplay = true;
      video.playsInline = true;
      video.src = requestUrl;
      video.load();
    });
  }

  private cacheImageAlpha(url: string, img: HTMLImageElement): AlphaMask | null {
    if (this.alphaCache.has(url)) {
      return this.alphaCache.get(url)!;
    }
    const ctx = this.sampleCtx;
    if (!ctx || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
      return null;
    }

    const scale = Math.min(1, ALPHA_MASK_MAX_WIDTH / img.naturalWidth);
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    this.sampleCanvas.width = w;
    this.sampleCanvas.height = h;
    ctx.clearRect(0, 0, w, h);

    try {
      ctx.drawImage(img, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h).data;
      const alpha = new Uint8Array(w * h);
      for (let i = 0; i < alpha.length; i++) {
        alpha[i] = data[i * 4 + 3];
      }
      const mask: AlphaMask = { width: w, height: h, alpha };

      if (this.alphaCache.size >= ALPHA_CACHE_LIMIT) {
        const oldestKey = this.alphaCache.keys().next().value;
        if (oldestKey) this.alphaCache.delete(oldestKey);
      }
      this.alphaCache.set(url, mask);
      return mask;
    } catch {
      return null;
    }
  }

  private sampleDynamicCanvasAlpha(sourceCanvas: HTMLCanvasElement): Uint8Array | null {
    const ctx = this.videoSampleCtx;
    if (!ctx || sourceCanvas.width <= 0 || sourceCanvas.height <= 0) {
      return this.videoSampleAlpha;
    }

    const now = performance.now();
    if (this.videoSampleAlpha && now - this.lastVideoSampleAt < VIDEO_SAMPLE_INTERVAL_MS) {
      return this.videoSampleAlpha;
    }

    try {
      ctx.clearRect(0, 0, VIDEO_SAMPLE_WIDTH, VIDEO_SAMPLE_HEIGHT);
      ctx.drawImage(sourceCanvas, 0, 0, VIDEO_SAMPLE_WIDTH, VIDEO_SAMPLE_HEIGHT);
      const data = ctx.getImageData(0, 0, VIDEO_SAMPLE_WIDTH, VIDEO_SAMPLE_HEIGHT).data;
      const alpha = this.videoSampleAlpha ?? new Uint8Array(VIDEO_SAMPLE_WIDTH * VIDEO_SAMPLE_HEIGHT);
      for (let i = 0; i < alpha.length; i++) {
        alpha[i] = data[i * 4 + 3];
      }
      this.videoSampleAlpha = alpha;
      this.lastVideoSampleAt = now;
      return alpha;
    } catch {
      return this.videoSampleAlpha;
    }
  }

  private sampleVideoAlpha(video: HTMLVideoElement): Uint8Array | null {
    const ctx = this.videoSampleCtx;
    if (!ctx || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
      return this.videoSampleAlpha;
    }

    const now = performance.now();
    if (this.videoSampleAlpha && now - this.lastVideoSampleAt < VIDEO_SAMPLE_INTERVAL_MS) {
      return this.videoSampleAlpha;
    }

    try {
      ctx.clearRect(0, 0, VIDEO_SAMPLE_WIDTH, VIDEO_SAMPLE_HEIGHT);
      ctx.drawImage(video, 0, 0, VIDEO_SAMPLE_WIDTH, VIDEO_SAMPLE_HEIGHT);
      const data = ctx.getImageData(0, 0, VIDEO_SAMPLE_WIDTH, VIDEO_SAMPLE_HEIGHT).data;
      const alpha = this.videoSampleAlpha ?? new Uint8Array(VIDEO_SAMPLE_WIDTH * VIDEO_SAMPLE_HEIGHT);
      for (let i = 0; i < alpha.length; i++) {
        alpha[i] = data[i * 4 + 3];
      }
      this.videoSampleAlpha = alpha;
      this.lastVideoSampleAt = now;
      return alpha;
    } catch {
      return this.videoSampleAlpha;
    }
  }
}
