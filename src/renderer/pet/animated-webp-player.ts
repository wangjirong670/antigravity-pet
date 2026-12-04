import type { AnimationId, PetClipEventReport } from '@shared/types';

interface VideoFrameLike {
  readonly displayWidth: number;
  readonly displayHeight: number;
  readonly duration: number | null; // microseconds
  close(): void;
}

interface ImageTrackLike {
  readonly frameCount: number;
}

interface ImageDecoderLike {
  readonly tracks: {
    readonly ready: Promise<void>;
    readonly selectedTrack: ImageTrackLike | null;
  };
  decode(options?: { frameIndex?: number; completeFramesOnly?: boolean }): Promise<{
    image: VideoFrameLike;
    complete: boolean;
  }>;
  close(): void;
}

type ImageDecoderCtor = new (init: { data: BufferSource; type: string }) => ImageDecoderLike;

export interface AnimatedWebpPlayerOptions {
  clipId: AnimationId;
  instanceId: number;
  url: string;
  loop: boolean;
  holdLastFrame: boolean;
  defaultFps?: number;
  canvas?: HTMLCanvasElement;
  displayPixelSize?: { width: number; height: number };
  onClipEvent?: (event: PetClipEventReport) => void;
}

// Keep a tiny compressed-buffer cache for the core idle loop and up to 2 chained next-clips
// so chain transitions (coding / reading / sleep) switch with zero disk I/O stall.
let cachedIdleUrl = '';
let cachedIdleBuffer: ArrayBuffer | null = null;
const MAX_CHAIN_PREFETCH_ENTRIES = 2;
const prefetchedChainCache = new Map<string, { url: string; buffer: ArrayBuffer }>();
const inFlightPrefetches = new Map<string, Promise<ArrayBuffer | null>>();

function storeChainPrefetch(clipId: AnimationId, url: string, buffer: ArrayBuffer): void {
  if (clipId === '01_idle__stand_loop') {
    cachedIdleUrl = url;
    cachedIdleBuffer = buffer;
    return;
  }
  prefetchedChainCache.delete(clipId);
  prefetchedChainCache.set(clipId, { url, buffer });
  while (prefetchedChainCache.size > MAX_CHAIN_PREFETCH_ENTRIES) {
    const oldestKey = prefetchedChainCache.keys().next().value;
    if (oldestKey === undefined) break;
    prefetchedChainCache.delete(oldestKey);
  }
}

export function prefetchAnimatedWebp(clipId: AnimationId, url: string): void {
  if (!isImageDecoderSupported() || !url) return;
  if (clipId === '01_idle__stand_loop' && cachedIdleUrl === url && cachedIdleBuffer) return;
  const cached = prefetchedChainCache.get(clipId);
  if (cached && cached.url === url) return;
  if (inFlightPrefetches.has(url)) return;

  const task = fetch(url, { cache: 'no-store' })
    .then(async (response) => {
      if (!response.ok) return null;
      const buf = await response.arrayBuffer();
      if (buf.byteLength === 0) return null;
      storeChainPrefetch(clipId, url, buf);
      return buf;
    })
    .catch(() => null)
    .finally(() => {
      if (inFlightPrefetches.get(url) === task) {
        inFlightPrefetches.delete(url);
      }
    });

  inFlightPrefetches.set(url, task);
}

export function clearAnimatedWebpCache(): void {
  cachedIdleUrl = '';
  cachedIdleBuffer = null;
  prefetchedChainCache.clear();
  inFlightPrefetches.clear();
}

export function isImageDecoderSupported(): boolean {
  return typeof (globalThis as { ImageDecoder?: unknown }).ImageDecoder === 'function';
}

export class AnimatedWebpPlayer {
  readonly clipId: AnimationId;
  readonly instanceId: number;
  readonly url: string;
  readonly loop: boolean;
  readonly holdLastFrame: boolean;
  readonly canvas: HTMLCanvasElement;

  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly defaultFrameMs: number;
  private readonly onClipEvent?: (event: PetClipEventReport) => void;

  private decoder: ImageDecoderLike | null = null;
  private frameCount = 1;
  private naturalWidth = 0;
  private naturalHeight = 0;
  private targetPixelWidth = 0;
  private targetPixelHeight = 0;
  private mipmapCanvas: HTMLCanvasElement | null = null;
  private mipmapCtx: CanvasRenderingContext2D | null = null;

  private currentFrameIndex = 0;
  private currentFrameDurationMs: number;
  private accumulatorMs = 0;
  private lastTickAt: number | null = null;

  private prefetchedIndex: number | null = null;
  private prefetchedFrame: VideoFrameLike | null = null;
  private prefetchInFlight = false;
  private prefetchFailCount = 0;

  private paused = false;
  private ended = false;
  private disposed = false;

  constructor(options: AnimatedWebpPlayerOptions) {
    this.clipId = options.clipId;
    this.instanceId = options.instanceId;
    this.url = options.url;
    this.loop = options.loop;
    this.holdLastFrame = options.holdLastFrame;
    this.canvas = options.canvas ?? document.createElement('canvas');
    this.canvas.className = 'pet-media-el';
    this.canvas.setAttribute('draggable', 'false');
    this.ctx = this.canvas.getContext('2d');
    this.defaultFrameMs = 1000 / Math.max(1, options.defaultFps ?? 24);
    this.currentFrameDurationMs = this.defaultFrameMs;
    this.onClipEvent = options.onClipEvent;
    if (options.displayPixelSize) {
      this.targetPixelWidth = Math.max(0, Math.round(options.displayPixelSize.width));
      this.targetPixelHeight = Math.max(0, Math.round(options.displayPixelSize.height));
    }
  }

  getNaturalSize(): { width: number; height: number } {
    return { width: this.naturalWidth, height: this.naturalHeight };
  }

  setDisplayPixelSize(width: number, height: number): void {
    const nextW = Math.max(0, Math.round(width));
    const nextH = Math.max(0, Math.round(height));
    if (nextW === this.targetPixelWidth && nextH === this.targetPixelHeight) {
      return;
    }
    this.targetPixelWidth = nextW;
    this.targetPixelHeight = nextH;

    // If holding a static final frame or paused while decoder is still alive, re-decode current frame cleanly
    if (!this.disposed && this.decoder && this.naturalWidth > 0 && this.naturalHeight > 0 && (this.ended || this.paused)) {
      const idx = this.currentFrameIndex;
      const decoder = this.decoder;
      void decoder
        .decode({ frameIndex: idx, completeFramesOnly: true })
        .then(({ image }) => {
          if (this.disposed || this.decoder !== decoder) {
            image.close();
            return;
          }
          this.drawFrame(image, idx);
          image.close();
        })
        .catch(() => {});
    }
  }

  getProgress(): number {
    if (this.frameCount <= 1) return 1;
    return Math.min(1, Math.max(0, this.currentFrameIndex / (this.frameCount - 1)));
  }

  async load(): Promise<boolean> {
    if (!isImageDecoderSupported() || !this.ctx || this.disposed) {
      return false;
    }

    try {
      let buffer: ArrayBuffer | null = null;
      if (this.clipId === '01_idle__stand_loop' && cachedIdleUrl === this.url && cachedIdleBuffer) {
        buffer = cachedIdleBuffer;
      } else {
        const cachedChain = prefetchedChainCache.get(this.clipId);
        if (cachedChain && cachedChain.url === this.url) {
          buffer = cachedChain.buffer;
        } else {
          const pending = inFlightPrefetches.get(this.url);
          if (pending) {
            buffer = await pending;
            if (this.disposed) return false;
          }
        }
      }

      if (!buffer) {
        const response = await fetch(this.url, { cache: 'no-store' });
        if (!response.ok || this.disposed) return false;
        buffer = await response.arrayBuffer();
        if (this.disposed || buffer.byteLength === 0) return false;
        if (this.clipId === '01_idle__stand_loop') {
          cachedIdleUrl = this.url;
          cachedIdleBuffer = buffer;
        }
      }

      const Decoder = (globalThis as unknown as { ImageDecoder: ImageDecoderCtor }).ImageDecoder;
      const decoder = new Decoder({ data: buffer, type: 'image/webp' });
      await decoder.tracks.ready;
      if (this.disposed) {
        decoder.close();
        return false;
      }

      const track = decoder.tracks.selectedTrack;
      this.decoder = decoder;
      this.frameCount = Math.max(1, track?.frameCount ?? 1);

      const first = await decoder.decode({ frameIndex: 0, completeFramesOnly: true });
      if (this.disposed) {
        first.image.close();
        this.closeDecoder();
        return false;
      }

      this.drawFrame(first.image, 0);
      first.image.close();

      if (this.frameCount > 1) {
        this.prefetchFrame(1);
      } else if (!this.loop) {
        this.ended = true;
        if (this.holdLastFrame) {
          this.closeDecoder();
        }
      }

      return this.naturalWidth > 0 && this.naturalHeight > 0;
    } catch {
      this.dispose();
      return false;
    }
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) {
      this.lastTickAt = null;
    }
  }

  tick(nowMs: number): void {
    if (this.disposed || this.paused || this.ended || !this.decoder) {
      this.lastTickAt = null;
      return;
    }

    if (this.lastTickAt === null) {
      this.lastTickAt = nowMs;
      return;
    }

    const dt = Math.min(100, Math.max(0, nowMs - this.lastTickAt));
    this.lastTickAt = nowMs;
    this.accumulatorMs += dt;

    if (this.accumulatorMs < this.currentFrameDurationMs) {
      return;
    }

    // Handle completion after the final frame has been shown for its full duration
    if (this.currentFrameIndex >= this.frameCount - 1) {
      if (!this.loop) {
        this.ended = true;
        if (this.holdLastFrame) {
          this.closeDecoder();
        }
        this.onClipEvent?.({
          type: 'ended',
          clipId: this.clipId,
          instanceId: this.instanceId,
          progress: 1
        });
        return;
      }

      // Loop boundary: swap to prefetched frame 0 and notify state machine
      if (this.prefetchedFrame && this.prefetchedIndex === 0) {
        const frame = this.prefetchedFrame;
        this.prefetchedFrame = null;
        this.prefetchedIndex = null;
        this.prefetchFailCount = 0;
        this.accumulatorMs = Math.max(0, this.accumulatorMs - this.currentFrameDurationMs);
        this.drawFrame(frame, 0);
        frame.close();
        if (this.frameCount > 1) {
          this.prefetchFrame(1);
        }
        this.onClipEvent?.({
          type: 'loop_boundary',
          clipId: this.clipId,
          instanceId: this.instanceId,
          progress: 1
        });
      } else if (!this.prefetchInFlight) {
        this.prefetchFrame(0);
      }
      return;
    }

    const targetIndex = this.currentFrameIndex + 1;
    if (this.prefetchedFrame && this.prefetchedIndex === targetIndex) {
      const frame = this.prefetchedFrame;
      this.prefetchedFrame = null;
      this.prefetchedIndex = null;
      this.prefetchFailCount = 0;
      this.accumulatorMs = Math.max(0, this.accumulatorMs - this.currentFrameDurationMs);
      this.drawFrame(frame, targetIndex);
      frame.close();

      if (targetIndex < this.frameCount - 1) {
        this.prefetchFrame(targetIndex + 1);
      } else if (this.loop) {
        this.prefetchFrame(0);
      }
    } else if (!this.prefetchInFlight) {
      if (this.prefetchFailCount >= 2) {
        // Skip corrupt/unreadable frame instead of stalling forever
        this.prefetchFailCount = 0;
        this.currentFrameIndex = targetIndex;
        this.accumulatorMs = 0;
        const nextIdx = targetIndex < this.frameCount - 1 ? targetIndex + 1 : this.loop ? 0 : -1;
        if (nextIdx >= 0) this.prefetchFrame(nextIdx);
      } else {
        this.prefetchFrame(targetIndex);
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    this.releasePrefetchedFrame();
    this.closeDecoder();
    if (this.mipmapCanvas) {
      this.mipmapCanvas.width = 0;
      this.mipmapCanvas.height = 0;
      this.mipmapCanvas = null;
      this.mipmapCtx = null;
    }
  }

  private drawFrame(frame: VideoFrameLike, frameIndex: number): void {
    if (!this.ctx) return;
    const srcW = frame.displayWidth;
    const srcH = frame.displayHeight;
    if (srcW <= 0 || srcH <= 0) return;

    this.naturalWidth = srcW;
    this.naturalHeight = srcH;

    // Match the physical display pixel backing store 1:1 when downscaling (e.g. 1080p @ 1x DPR)
    // so Chromium does NOT apply single-pass bilinear texture scaling to a 720x938 canvas.
    const useScaledTarget =
      this.targetPixelWidth >= 32 &&
      this.targetPixelHeight >= 32 &&
      this.targetPixelWidth < srcW &&
      this.targetPixelHeight < srcH;
    const dstW = useScaledTarget ? this.targetPixelWidth : srcW;
    const dstH = useScaledTarget ? this.targetPixelHeight : srcH;

    if (this.canvas.width !== dstW || this.canvas.height !== dstH) {
      this.canvas.width = dstW;
      this.canvas.height = dstH;
    }

    this.ctx.clearRect(0, 0, dstW, dstH);
    this.ctx.imageSmoothingEnabled = true;
    this.ctx.imageSmoothingQuality = 'high';

    // Two-stage pyramid downscale when shrink ratio > 1.75x (keeps 2D cel lineart razor sharp at 1080p!)
    const shrinkRatio = Math.max(srcW / dstW, srcH / dstH);
    if (shrinkRatio > 1.75) {
      const midW = Math.min(srcW, dstW * 2);
      const midH = Math.min(srcH, dstH * 2);
      if (!this.mipmapCanvas) {
        this.mipmapCanvas = document.createElement('canvas');
        this.mipmapCtx = this.mipmapCanvas.getContext('2d');
      }
      if (this.mipmapCanvas && this.mipmapCtx) {
        if (this.mipmapCanvas.width !== midW || this.mipmapCanvas.height !== midH) {
          this.mipmapCanvas.width = midW;
          this.mipmapCanvas.height = midH;
        }
        this.mipmapCtx.clearRect(0, 0, midW, midH);
        this.mipmapCtx.imageSmoothingEnabled = true;
        this.mipmapCtx.imageSmoothingQuality = 'high';
        this.mipmapCtx.drawImage(frame as unknown as CanvasImageSource, 0, 0, midW, midH);
        this.ctx.drawImage(this.mipmapCanvas, 0, 0, midW, midH, 0, 0, dstW, dstH);
      } else {
        this.ctx.drawImage(frame as unknown as CanvasImageSource, 0, 0, dstW, dstH);
      }
    } else {
      this.ctx.drawImage(frame as unknown as CanvasImageSource, 0, 0, dstW, dstH);
    }

    this.currentFrameIndex = frameIndex;
    const durUs = frame.duration;
    this.currentFrameDurationMs =
      typeof durUs === 'number' && durUs > 0 ? Math.max(16, durUs / 1000) : this.defaultFrameMs;
  }

  private prefetchFrame(frameIndex: number): void {
    if (this.disposed || !this.decoder || this.prefetchInFlight) return;
    this.releasePrefetchedFrame();
    this.prefetchInFlight = true;
    const decoder = this.decoder;

    void decoder
      .decode({ frameIndex, completeFramesOnly: true })
      .then(({ image }) => {
        this.prefetchInFlight = false;
        if (this.disposed || this.decoder !== decoder) {
          image.close();
          return;
        }
        this.prefetchedIndex = frameIndex;
        this.prefetchedFrame = image;
      })
      .catch(() => {
        this.prefetchInFlight = false;
        this.prefetchFailCount += 1;
      });
  }

  private releasePrefetchedFrame(): void {
    if (this.prefetchedFrame) {
      try {
        this.prefetchedFrame.close();
      } catch {
        // ignore close error
      }
      this.prefetchedFrame = null;
      this.prefetchedIndex = null;
    }
  }

  private closeDecoder(): void {
    if (this.decoder) {
      try {
        this.decoder.close();
      } catch {
        // ignore close error
      }
      this.decoder = null;
    }
  }
}
