import { LOGICAL_CANVAS } from '@shared/constants';
import {
  getNormalizedAssetRect,
  resolveAssetLayoutMode,
  type StageLayoutMetrics
} from '@shared/layout';
import type {
  ResolvedSpriteAsset,
  SpriteAssetCandidate,
  SpriteBox,
  SpriteLayoutMode
} from '@shared/types';
import type { MotionTransform } from './motion';

interface AlphaMask {
  width: number;
  height: number;
  alpha: Uint8Array;
}

interface MediaSlot {
  root: HTMLDivElement;
  img: HTMLImageElement;
  video: HTMLVideoElement;
  kind: 'none' | 'image' | 'video';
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

  root.appendChild(img);
  root.appendChild(video);

  return { root, img, video, kind: 'none' };
}

function applyLayoutClass(el: HTMLElement, layoutMode: SpriteLayoutMode): void {
  el.classList.toggle('layout-full', layoutMode === 'full');
  el.classList.toggle('layout-legacy-inset', layoutMode === 'legacy-inset');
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
  private activeCandidate: SpriteAssetCandidate | null = null;
  private activeLayoutMode: SpriteLayoutMode = 'legacy-inset';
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

  applyLayout(layout: StageLayoutMetrics, motion: MotionTransform): void {
    this.rigEl.style.left = `${layout.canvasLeft}px`;
    this.rigEl.style.top = `${layout.canvasTop}px`;
    this.rigEl.style.width = `${layout.canvasWidth}px`;
    this.rigEl.style.height = `${layout.canvasHeight}px`;

    const originX = layout.pivotX - layout.canvasLeft;
    const originY = layout.pivotY - layout.canvasTop;
    this.rigEl.style.transformOrigin = `${originX}px ${originY}px`;
    this.rigEl.style.transform = `translate3d(${motion.offsetX}px, ${motion.offsetY}px, 0) rotate(${motion.rotation}rad) scale(${motion.scaleX}, ${motion.scaleY})`;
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

  async showAsset(
    key: string,
    asset: ResolvedSpriteAsset,
    options: { force?: boolean; retryAttempt?: number } = {}
  ): Promise<boolean> {
    const retryAttempt = options.retryAttempt ?? 0;
    if (
      !options.force &&
      this.hasRenderedAny &&
      this.displayedKey === key &&
      this.displayedUrl === asset.primary.url &&
      !this.isFallbackActive
    ) {
      return true;
    }

    this.clearRetryTimer();
    const seq = ++this.loadSeq;
    const candidates = [asset.primary, ...asset.fallbacks];
    const standbyIndex: 0 | 1 = this.hasRenderedAny ? (this.activeSlotIndex === 0 ? 1 : 0) : 0;

    for (let i = 0; i < candidates.length; i++) {
      if (seq !== this.loadSeq) return false;
      const candidate = candidates[i];
      const requestUrl =
        i === 0 && retryAttempt > 0 ? buildRetryUrl(candidate.url, retryAttempt) : candidate.url;

      const loaded = await this.loadCandidateIntoSlot(standbyIndex, candidate, requestUrl, seq);
      if (seq !== this.loadSeq) {
        this.resetSlot(this.slots[standbyIndex]);
        return false;
      }

      if (loaded) {
        this.commitSlot(standbyIndex, key, candidate, loaded.layoutMode, i > 0);
        if (i > 0 && retryAttempt < PRIMARY_MAX_RETRIES) {
          this.schedulePrimaryRetry(key, asset, retryAttempt + 1);
        }
        return true;
      }
    }

    return false;
  }

  isOpaqueAtLogical(lx: number, ly: number, fallbackBox?: SpriteBox): boolean {
    if (!this.hasRenderedAny) return false;
    if (lx < 0 || ly < 0 || lx >= LOGICAL_CANVAS.width || ly >= LOGICAL_CANVAS.height) {
      return false;
    }

    const rect = getNormalizedAssetRect(this.activeLayoutMode);
    const nx = lx / LOGICAL_CANVAS.width;
    const ny = ly / LOGICAL_CANVAS.height;
    const u = (nx - rect.left) / rect.width;
    const v = (ny - rect.top) / rect.height;
    if (u < 0 || u >= 1 || v < 0 || v >= 1) {
      return false;
    }

    const activeSlot = this.slots[this.activeSlotIndex];
    if (activeSlot.kind === 'image') {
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
    this.resetSlot(this.slots[0]);
    this.resetSlot(this.slots[1]);
    this.alphaCache.clear();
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
    isFallback: boolean
  ): void {
    const prevIndex = this.activeSlotIndex;
    const nextSlot = this.slots[nextIndex];
    const prevSlot = this.slots[prevIndex];

    nextSlot.root.classList.add('active');
    if (this.hasRenderedAny && prevIndex !== nextIndex) {
      prevSlot.root.classList.remove('active');
      this.releaseSlotMedia(prevSlot);
    }

    this.activeSlotIndex = nextIndex;
    this.hasRenderedAny = true;
    this.displayedKey = key;
    this.displayedUrl = candidate.url;
    this.activeCandidate = candidate;
    this.activeLayoutMode = layoutMode;
    this.isFallbackActive = isFallback;
    this.videoSampleAlpha = null;
    this.lastVideoSampleAt = 0;

    if (nextSlot.kind === 'video') {
      if (this.paused) {
        nextSlot.video.pause();
      } else {
        void nextSlot.video.play().catch(() => {});
      }
    }
  }

  private releaseSlotMedia(slot: MediaSlot): void {
    if (slot.kind === 'video') {
      slot.video.pause();
      slot.video.removeAttribute('src');
      slot.video.load();
    }
  }

  private resetSlot(slot: MediaSlot): void {
    slot.root.classList.remove('active');
    slot.img.classList.add('hidden');
    slot.video.classList.add('hidden');
    slot.video.pause();
    slot.video.removeAttribute('src');
    slot.video.load();
    slot.kind = 'none';
  }

  private loadCandidateIntoSlot(
    slotIndex: 0 | 1,
    candidate: SpriteAssetCandidate,
    requestUrl: string,
    seq: number
  ): Promise<{ layoutMode: SpriteLayoutMode } | null> {
    const slot = this.slots[slotIndex];
    if (candidate.format === 'webm') {
      return this.loadVideoIntoSlot(slot, candidate, requestUrl, seq);
    }
    return this.loadImageIntoSlot(slot, candidate, requestUrl, seq);
  }

  private loadImageIntoSlot(
    slot: MediaSlot,
    candidate: SpriteAssetCandidate,
    requestUrl: string,
    seq: number
  ): Promise<{ layoutMode: SpriteLayoutMode } | null> {
    return new Promise((resolve) => {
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
      const finish = (result: { layoutMode: SpriteLayoutMode } | null) => {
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
        const layoutMode = resolveAssetLayoutMode(
          img.naturalWidth,
          img.naturalHeight,
          candidate.layout
        );
        applyLayoutClass(img, layoutMode);
        img.classList.remove('hidden');
        slot.kind = 'image';
        this.cacheImageAlpha(candidate.url, img);
        finish({ layoutMode });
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
    seq: number
  ): Promise<{ layoutMode: SpriteLayoutMode } | null> {
    return new Promise((resolve) => {
      slot.img.classList.add('hidden');

      const video = slot.video;
      let settled = false;
      const cleanup = () => {
        video.oncanplay = null;
        video.onloadeddata = null;
        video.onerror = null;
        window.clearTimeout(timer);
      };
      const finish = (result: { layoutMode: SpriteLayoutMode } | null) => {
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
        const layoutMode = resolveAssetLayoutMode(
          video.videoWidth,
          video.videoHeight,
          candidate.layout
        );
        applyLayoutClass(video, layoutMode);
        video.classList.remove('hidden');
        slot.kind = 'video';
        if (!this.paused) {
          try {
            await video.play();
          } catch {
            // muted autoplay can occasionally reject transiently; video frame is still ready
          }
        }
        finish({ layoutMode });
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
      video.loop = true;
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
