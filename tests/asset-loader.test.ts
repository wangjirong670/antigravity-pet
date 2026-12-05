import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AssetLoader, createAssetResponse, parseAssetRequestUrl } from '@main/asset-loader';
import type { AnimationManifest, PetAssetsUpdate } from '@shared/types';

const tempDirs: string[] = [];

function createFixtureDirs(): { builtinDir: string; customDir: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agp-assets-'));
  tempDirs.push(root);
  const builtinDir = path.join(root, 'builtin');
  const customDir = path.join(root, 'custom');
  fs.mkdirSync(path.join(builtinDir, 'animations'), { recursive: true });
  fs.mkdirSync(path.join(customDir, 'animations'), { recursive: true });

  const manifest: AnimationManifest = {
    schema_version: '2.0',
    canvas: { width: 720, height: 720 },
    anchor: { centerX: 360, footYStand: 670, footYSit: 670 },
    chains: {},
    animations: [
      {
        name: '01_idle__stand_loop',
        file: '01_idle__stand_loop.webm',
        group: 'idle',
        chain: 'core_idle',
        chain_order: 1,
        role: 'loop',
        loop: true,
        prev_states: ['any_stand_end'],
        next_states: [],
        desc: '待机',
        fps: 24,
        frames: 143,
        duration_sec: 5.96,
        canvas_size: [720, 720],
        anchor_center_x: 360,
        anchor_foot_y_stand: 670,
        anchor_foot_y_sit: 670
      }
    ]
  };

  fs.writeFileSync(path.join(builtinDir, 'animations', 'manifest.json'), JSON.stringify(manifest));
  return { builtinDir, customDir };
}

describe('AssetLoader WebM animation resolution & hot-reload', () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('prioritizes custom .webm over builtin .webm with fallback chain and ignores non-webm files', () => {
    const { builtinDir, customDir } = createFixtureDirs();
    fs.writeFileSync(path.join(builtinDir, 'animations', '01_idle__stand_loop.webm'), 'builtin-webm');
    fs.writeFileSync(path.join(customDir, 'animations', '01_idle__stand_loop.webm'), 'custom-webm');
    fs.writeFileSync(path.join(customDir, 'animations', '01_idle__stand_loop.webp'), 'ignored-webp');

    const loader = new AssetLoader({ builtinCharacterDir: builtinDir, customDir });
    const { animations } = loader.resolveAllAnimations();

    const idle = animations['01_idle__stand_loop'];
    expect(idle).toBeDefined();
    expect(idle.primary.source).toBe('custom');
    expect(idle.primary.format).toBe('webm');
    expect(idle.primary.file).toBe('01_idle__stand_loop.webm');
    expect(idle.primary.url).toMatch(/^pet-asset:\/\/animations\/custom\/01_idle__stand_loop\.webm\?v=\d+-\d+$/);

    expect(idle.fallbacks.map((c) => `${c.source}:${c.file}`)).toEqual([
      'builtin:01_idle__stand_loop.webm'
    ]);
  });

  it('skips zero-byte partial files and flags hasEmptyFiles', () => {
    const { builtinDir, customDir } = createFixtureDirs();
    fs.writeFileSync(path.join(builtinDir, 'animations', '01_idle__stand_loop.webm'), 'builtin-webm');
    fs.writeFileSync(path.join(customDir, 'animations', '01_idle__stand_loop.webm'), '');

    const loader = new AssetLoader({ builtinCharacterDir: builtinDir, customDir });
    const { animations, hasEmptyFiles } = loader.resolveAllAnimations();

    expect(hasEmptyFiles).toBe(true);
    expect(animations['01_idle__stand_loop'].primary.source).toBe('builtin');
    expect(animations['01_idle__stand_loop'].primary.format).toBe('webm');
  });

  it('parses pet-asset://animations URLs safely and rejects path traversal or unknown collections', () => {
    expect(
      parseAssetRequestUrl('pet-asset://animations/custom/01_idle__stand_loop.webm?v=123')
    ).toEqual({
      collection: 'animations',
      source: 'custom',
      fileName: '01_idle__stand_loop.webm'
    });
    expect(parseAssetRequestUrl('pet-asset://animations/01_idle__stand_loop.webm')).toEqual({
      collection: 'animations',
      fileName: '01_idle__stand_loop.webm'
    });
    expect(parseAssetRequestUrl('pet-asset://animations/custom/..%2Fsecret.webm')).toBeNull();
    expect(parseAssetRequestUrl('pet-asset://animations/unknown/01_idle__stand_loop.webm')).toBeNull();
    expect(parseAssetRequestUrl('pet-asset://sprites/builtin/idle_smile.webp')).toBeNull();
  });

  it('serves streaming Range 206, full 200, and 416 responses with no-store cache headers', async () => {
    const { builtinDir } = createFixtureDirs();
    const webmPath = path.join(builtinDir, 'animations', 'sample.webm');
    fs.writeFileSync(webmPath, '0123456789abcdef');

    const fullRes = createAssetResponse(
      webmPath,
      new Request('pet-asset://animations/builtin/sample.webm')
    );
    expect(fullRes.status).toBe(200);
    expect(fullRes.headers.get('content-type')).toBe('video/webm');
    expect(fullRes.headers.get('accept-ranges')).toBe('bytes');
    expect(fullRes.headers.get('cache-control')).toContain('no-store');
    expect(await fullRes.text()).toBe('0123456789abcdef');

    const rangeRes = createAssetResponse(
      webmPath,
      new Request('pet-asset://animations/builtin/sample.webm', {
        headers: { Range: 'bytes=4-9' }
      })
    );
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get('content-range')).toBe('bytes 4-9/16');
    expect(rangeRes.headers.get('content-length')).toBe('6');
    expect(await rangeRes.text()).toBe('456789');

    const invalidRangeRes = createAssetResponse(
      webmPath,
      new Request('pet-asset://animations/builtin/sample.webm', {
        headers: { Range: 'bytes=99-120' }
      })
    );
    expect(invalidRangeRes.status).toBe(416);
  });

  it('debounces hot-replacement animation changes and emits updated mtime URLs', async () => {
    const { builtinDir, customDir } = createFixtureDirs();
    fs.writeFileSync(path.join(builtinDir, 'animations', '01_idle__stand_loop.webm'), 'builtin-webm');

    const loader = new AssetLoader({ builtinCharacterDir: builtinDir, customDir });
    const updates: PetAssetsUpdate[] = [];
    const dispose = loader.watchAnimations(
      (update) => {
        updates.push(update);
      },
      { debounceMs: 80, retryEmptyMs: 80 }
    );

    try {
      const target = path.join(customDir, 'animations', '01_idle__stand_loop.webm');
      fs.writeFileSync(target, 'first-pass');
      await new Promise((r) => setTimeout(r, 25));
      fs.writeFileSync(target, 'second-pass-complete');

      await new Promise<void>((resolve, reject) => {
        const deadline = Date.now() + 2500;
        const poll = () => {
          if (updates.length > 0) {
            resolve();
            return;
          }
          if (Date.now() > deadline) {
            reject(new Error('Timed out waiting for hot-reload update'));
            return;
          }
          setTimeout(poll, 30);
        };
        poll();
      });

      const last = updates[updates.length - 1];
      expect(last.animations['01_idle__stand_loop'].primary.format).toBe('webm');
      expect(last.animations['01_idle__stand_loop'].primary.source).toBe('custom');
      expect(last.changedKeys).toContain('01_idle__stand_loop');
    } finally {
      dispose();
    }
  });

  it('loads all 19 builtin 720p VP9 WebM animations', () => {
    const loader = new AssetLoader({
      builtinCharacterDir: path.resolve(process.cwd(), 'character')
    });
    const animManifest = loader.loadAnimationManifest();
    expect(animManifest).not.toBeNull();
    expect(animManifest!.animations.length).toBe(19);
    expect(animManifest!.canvas).toEqual({ width: 720, height: 720 });

    const { animations, hasEmptyFiles } = loader.resolveAllAnimations(animManifest);
    expect(hasEmptyFiles).toBe(false);
    expect(Object.keys(animations).length).toBe(19);
    expect(animations['01_idle__stand_loop'].primary.format).toBe('webm');
    expect(animations['01_idle__stand_loop'].primary.url).toMatch(
      /^pet-asset:\/\/animations\/builtin\/01_idle__stand_loop\.webm\?v=\d+-\d+$/
    );
    expect(Object.values(animations).every((a) => a.primary.format === 'webm')).toBe(true);
  });
});
