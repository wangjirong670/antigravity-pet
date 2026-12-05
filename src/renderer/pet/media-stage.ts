import { LOGICAL_CANVAS } from '@shared/constants';
import { getContainHeightRect, type StageLayoutMetrics } from '@shared/layout';
import type {
  ActiveClipDirective,
  AnimationAssetCandidate,
  AnimationId,
  PetClipEventReport,
  ResolvedAnimationAsset,
  SpriteBox
} from '@shared/types';
import type { MotionTransform } from './motion';

interface VideoClipBinding {
  clipId: AnimationId;
  instanceId: number;
  loop: boolean;
  holdLastFrame: boolean;
  onClipEvent?: (event: PetClipEventReport) => void;
}

interface MediaSlot {
  root: HTMLDivElement;
  video: HTMLVideoElement;
  hasVideo: boolean;
  gen: number;
  naturalSize?: { width: number; height: number };
  videoClipBinding: VideoClipBinding | null;
  videoClipCleanup: (() => void) | null;
}

const VIDEO_SAMPLE_WIDTH = 128;
const VIDEO_SAMPLE_HEIGHT = 160;
const VIDEO_SAMPLE_INTERVAL_MS = 60;
const VIDEO_LOAD_TIMEOUT_MS = 4500;

function createMediaSlot(): MediaSlot {
  const root = document.createElement('div');
  root.className = 'media-slot';

  const video = document.createElement('video');
  video.className = 'pet-media-el layout-contain-height hidden';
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

  root.appendChild(video);

  return {
    root,
    video,
    hasVideo: false,
    gen: 0,
    videoClipBinding: null,
    videoClipCleanup: null
  };
}

function snapToDevicePixel(val: number, dpr: number): number {
  return Math.round(val * dpr) / dpr;
}

function applyContainHeightRect(
  el: HTMLElement,
  naturalSize?: { width: number; height: number },
  stageCanvasSize?: { width: number; height: number }
): void {
  if (!naturalSize || naturalSize.width <= 0 || naturalSize.height <= 0) {
    el.style.left = '';
    el.style.top = '';
    el.style.width = '';
    el.style.height = '';
    return;
  }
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
  private activeNaturalSize: { width: number; height: number } | undefined;
  private lastStageCanvasSize: { width: number; height: number } | undefined;
  private isFallbackActive = false;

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

    this.videoSampleCanvas = document.createElement('canvas');
    this.videoSampleCanvas.width = VIDEO_SAMPLE_WIDTH;
    this.videoSampleCanvas.height = VIDEO_SAMPLE_HEIGHT;
    this.videoSampleCtx = this.videoSampleCanvas.getContext('2d', { willReadFrequently: true });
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
      this.rigEl.style.transform = 'translate3d(0, 0, 0)';
    } else {
      const originX = layout.pivotX - snappedLeft;
      const originY = layout.pivotY - snappedTop;
      this.rigEl.style.transformOrigin = `${originX}px ${originY}px`;
      this.rigEl.style.transform = `translate3d(${motion.offsetX}px, ${motion.offsetY}px, 0) rotate(${motion.rotation}rad) scale(${motion.scaleX}, ${motion.scaleY})`;
    }

    if (stageChanged) {
      for (const slot of this.slots) {
        if (slot.hasVideo && slot.naturalSize) {
          applyContainHeightRect(slot.video, slot.naturalSize, this.lastStageCanvasSize);
        }
      }
    }
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    const activeSlot = this.slots[this.activeSlotIndex];
    if (!activeSlot.hasVideo) return;
    if (paused) {
      activeSlot.video.pause();
    } else if (!(activeSlot.videoClipBinding?.holdLastFrame && activeSlot.video.ended)) {
      void activeSlot.video.play().catch(() => {});
    }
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
    asset: ResolvedAnimationAsset,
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

    const seq = ++this.loadSeq;
    this.inFlightRequestSig = requestSig;
    this.inFlightClipId = directive.clipId;
    this.inFlightClipInstanceId = directive.instanceId;
    this.inFlightPrimaryUrl = asset.primary.url;
    const candidates = [asset.primary, ...asset.fallbacks];

    for (let i = 0; i < candidates.length; i++) {
      if (seq !== this.loadSeq) return false;
      const candidate = candidates[i];
      const standbyIndex: 0 | 1 = this.hasRenderedAny ? (this.activeSlotIndex === 0 ? 1 : 0) : 0;
      const clipBinding: VideoClipBinding = {
        clipId: directive.clipId,
        instanceId: directive.instanceId,
        loop: directive.loop,
        holdLastFrame: directive.holdLastFrame,
        onClipEvent: options.onClipEvent
      };
      const loaded = await this.loadVideoIntoSlot(
        this.slots[standbyIndex],
        candidate.url,
        seq,
        clipBinding
      );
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
        this.commitSlot(
          standbyIndex,
          directive.clipId,
          candidate,
          i > 0,
          committedInstanceId,
          loaded.naturalSize,
          directive.transition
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

  isOpaqueAtLogical(lx: number, ly: number, fallbackBox?: SpriteBox): boolean {
    if (!this.hasRenderedAny) return false;
    if (lx < 0 || ly < 0 || lx >= LOGICAL_CANVAS.width || ly >= LOGICAL_CANVAS.height) {
      return false;
    }

    const rect = this.activeNaturalSize
      ? getContainHeightRect(this.activeNaturalSize.width, this.activeNaturalSize.height)
      : getContainHeightRect();
    const nx = lx / LOGICAL_CANVAS.width;
    const ny = ly / LOGICAL_CANVAS.height;
    const u = (nx - rect.left) / rect.width;
    const v = (ny - rect.top) / rect.height;
    if (u < 0 || u >= 1 || v < 0 || v >= 1) {
      return false;
    }

    const activeSlot = this.slots[this.activeSlotIndex];
    if (activeSlot.hasVideo) {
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
    this.loadSeq += 1;
    this.inFlightRequestSig = '';
    this.inFlightClipId = null;
    this.inFlightClipInstanceId = null;
    this.inFlightPrimaryUrl = '';
    this.resetSlot(this.slots[0]);
    this.resetSlot(this.slots[1]);
  }

  private commitSlot(
    nextIndex: 0 | 1,
    key: string,
    candidate: AnimationAssetCandidate,
    isFallback: boolean,
    clipInstanceId: number,
    naturalSize: { width: number; height: number },
    transition: 'cut' | 'crossfade' = 'crossfade'
  ): void {
    const prevIndex = this.activeSlotIndex;
    const nextSlot = this.slots[nextIndex];
    const prevSlot = this.slots[prevIndex];

    const useCrossfade = transition === 'crossfade' && this.hasRenderedAny && prevIndex !== nextIndex;

    nextSlot.gen += 1;
    const nextGen = nextSlot.gen;

    if (useCrossfade) {
      // Short 75ms crossfade for explicit mid-action transitions (e.g. early sleep wake).
      const prevGen = prevSlot.gen;
      prevSlot.root.classList.remove('active', 'crossfade', 'prewarm', 'fade-out');
      prevSlot.root.classList.add('leaving');

      nextSlot.root.classList.remove('prewarm', 'leaving', 'fade-out', 'active', 'crossfade');
      void nextSlot.root.offsetWidth;
      nextSlot.root.classList.add('crossfade', 'active');

      const toRelease = prevSlot;
      window.setTimeout(() => {
        if (toRelease.gen === prevGen && !toRelease.root.classList.contains('active')) {
          toRelease.root.classList.add('fade-out');
        }
      }, 75);
      window.setTimeout(() => {
        if (toRelease.gen === prevGen && !toRelease.root.classList.contains('active')) {
          toRelease.root.classList.remove('leaving', 'fade-out', 'crossfade', 'prewarm');
          this.releaseSlotMedia(toRelease);
        }
        if (nextSlot.gen === nextGen && nextSlot.root.classList.contains('active')) {
          nextSlot.root.classList.remove('crossfade');
        }
      }, 125);
    } else {
      // Atomic same-frame cut once prewarmed first frame is committed: zero ghosting, zero white flash.
      const prevGen = prevSlot.gen;
      nextSlot.root.classList.remove('prewarm', 'leaving', 'fade-out', 'crossfade');
      nextSlot.root.classList.add('active');
      if (this.hasRenderedAny && prevIndex !== nextIndex) {
        prevSlot.root.classList.remove('active', 'leaving', 'fade-out', 'crossfade', 'prewarm');
        const toRelease = prevSlot;
        window.requestAnimationFrame(() => {
          if (toRelease.gen === prevGen && !toRelease.root.classList.contains('active')) {
            this.releaseSlotMedia(toRelease);
          }
        });
      }
    }

    this.activeSlotIndex = nextIndex;
    this.hasRenderedAny = true;
    this.displayedKey = key;
    this.displayedUrl = candidate.url;
    this.displayedClipInstanceId = clipInstanceId;
    this.activeNaturalSize = naturalSize;
    this.isFallbackActive = isFallback;
    this.videoSampleAlpha = null;
    this.lastVideoSampleAt = 0;

    if (nextSlot.videoClipBinding) {
      nextSlot.videoClipBinding.instanceId = clipInstanceId;
    }
    if (this.paused) {
      nextSlot.video.pause();
    } else if (!(nextSlot.videoClipBinding?.holdLastFrame && nextSlot.video.ended)) {
      void nextSlot.video.play().catch(() => {});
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
    if (slot.hasVideo) {
      slot.video.pause();
      slot.video.removeAttribute('src');
      slot.video.load();
    }
    slot.hasVideo = false;
    slot.naturalSize = undefined;
  }

  private resetSlot(slot: MediaSlot): void {
    slot.gen += 1;
    this.clearSlotVideoBinding(slot);
    slot.root.classList.remove('active', 'leaving', 'fade-out', 'crossfade', 'prewarm');
    slot.video.classList.add('hidden');
    slot.video.pause();
    slot.video.removeAttribute('src');
    slot.video.load();
    slot.hasVideo = false;
    slot.naturalSize = undefined;
  }

  private loadVideoIntoSlot(
    slot: MediaSlot,
    requestUrl: string,
    seq: number,
    clipBinding: VideoClipBinding
  ): Promise<{ naturalSize: { width: number; height: number } } | null> {
    return new Promise((resolve) => {
      // Claim slot generation immediately so any pending release timer from a prior switch cannot wipe it.
      slot.gen += 1;
      this.clearSlotVideoBinding(slot);
      slot.root.classList.remove('active', 'leaving', 'fade-out', 'crossfade', 'prewarm');

      const video = slot.video;
      let readyStarted = false;
      let settled = false;
      const cleanup = () => {
        video.oncanplay = null;
        video.onloadeddata = null;
        video.onerror = null;
        window.clearTimeout(timer);
      };
      const finish = (result: { naturalSize: { width: number; height: number } } | null) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (!result) {
          slot.root.classList.remove('prewarm');
        }
        resolve(result);
      };

      const timer = window.setTimeout(() => finish(null), VIDEO_LOAD_TIMEOUT_MS);

      const handleReady = async () => {
        if (readyStarted || settled) return;
        if (seq !== this.loadSeq) {
          finish(null);
          return;
        }
        if (video.videoWidth <= 0 || video.videoHeight <= 0) {
          return;
        }
        readyStarted = true;
        const naturalSize = { width: video.videoWidth, height: video.videoHeight };
        applyContainHeightRect(video, naturalSize, this.lastStageCanvasSize);
        video.classList.remove('hidden');
        slot.hasVideo = true;
        slot.naturalSize = naturalSize;
        // Prewarm with non-zero opacity behind the active slot so Chromium uploads the filtered first video frame immediately.
        slot.root.classList.add('prewarm');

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
        finish({ naturalSize });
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
      video.loop = clipBinding.loop;
      video.autoplay = true;
      video.playsInline = true;
      video.src = requestUrl;
      video.load();
    });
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
