import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AssetLoader,
  createSpriteAssetResponse,
  parseAssetRequestUrl,
  parseSpriteAssetRequestUrl
} from '@main/asset-loader';
import type { PetAssetsUpdate, SpriteManifest } from '@shared/types';

const tempDirs: string[] = [];

function createFixtureDirs(): { builtinDir: string; customDir: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agp-assets-'));
  tempDirs.push(root);
  const builtinDir = path.join(root, 'builtin');
  const customDir = path.join(root, 'custom');
  fs.mkdirSync(path.join(builtinDir, 'sprites'), { recursive: true });
  fs.mkdirSync(path.join(customDir, 'sprites'), { recursive: true });

  const manifest: SpriteManifest = {
    version: 1,
    canvas: { width: 600, height: 800 },
    anchor: { x: 300, groundY: 766 },
    poses: {
      idle: { defaultExpr: 'smile', blinkExpr: 'closed', exprs: ['smile', 'closed'] },
      coding: { defaultExpr: 'serious', blinkExpr: null, exprs: ['serious'] }
    },
    sprites: {
      idle_smile: {
        pose: 'idle',
        expr: 'smile',
        file: 'idle_smile.webp',
        bbox: { x: 80, y: 10, width: 440, height: 756 },
        headBox: { x: 150, y: 10, width: 300, height: 270 }
      },
      coding_serious: {
        pose: 'coding',
        expr: 'serious',
        file: 'coding_serious.png',
        bbox: { x: 80, y: 10, width: 440, height: 756 },
        headBox: { x: 150, y: 10, width: 300, height: 270 }
      }
    }
  };

  fs.writeFileSync(path.join(builtinDir, 'sprites', 'manifest.json'), JSON.stringify(manifest));
  return { builtinDir, customDir };
}

describe('AssetLoader hot-reload & multi-format resolution', () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('prioritizes .webm > .webp > .png and custom > builtin with full fallback chain', () => {
    const { builtinDir, customDir } = createFixtureDirs();
    fs.writeFileSync(path.join(builtinDir, 'sprites', 'idle_smile.png'), 'builtin-png');
    fs.writeFileSync(path.join(builtinDir, 'sprites', 'idle_smile.webp'), 'builtin-webp');
    fs.writeFileSync(path.join(customDir, 'sprites', 'idle_smile.webp'), 'custom-webp');
    fs.writeFileSync(path.join(customDir, 'sprites', 'idle_smile.webm'), 'custom-webm');

    const loader = new AssetLoader({ builtinCharacterDir: builtinDir, customDir });
    const { assets } = loader.resolveAllSprites();

    const idle = assets.idle_smile;
    expect(idle).toBeDefined();
    expect(idle.primary.source).toBe('custom');
    expect(idle.primary.format).toBe('webm');
    expect(idle.primary.file).toBe('idle_smile.webm');
    expect(idle.primary.url).toMatch(/^pet-asset:\/\/sprites\/custom\/idle_smile\.webm\?v=\d+-\d+$/);

    expect(idle.fallbacks.map((c) => `${c.source}:${c.file}`)).toEqual([
      'custom:idle_smile.webp',
      'builtin:idle_smile.webp',
      'builtin:idle_smile.png'
    ]);
  });

  it('skips zero-byte partial files and flags hasEmptyFiles', () => {
    const { builtinDir, customDir } = createFixtureDirs();
    fs.writeFileSync(path.join(builtinDir, 'sprites', 'idle_smile.webp'), 'builtin-webp');
    fs.writeFileSync(path.join(customDir, 'sprites', 'idle_smile.webm'), '');

    const loader = new AssetLoader({ builtinCharacterDir: builtinDir, customDir });
    const { assets, hasEmptyFiles } = loader.resolveAllSprites();

    expect(hasEmptyFiles).toBe(true);
    expect(assets.idle_smile.primary.source).toBe('builtin');
    expect(assets.idle_smile.primary.format).toBe('webp');
  });

  it('parses pet-asset URLs safely and rejects path traversal', () => {
    expect(parseSpriteAssetRequestUrl('pet-asset://sprites/custom/idle_smile.webm?v=123')).toEqual({
      source: 'custom',
      fileName: 'idle_smile.webm'
    });
    expect(parseSpriteAssetRequestUrl('pet-asset://sprites/idle_smile.webp')).toEqual({
      fileName: 'idle_smile.webp'
    });
    expect(parseSpriteAssetRequestUrl('pet-asset://sprites/custom/..%2Fsecret.png')).toBeNull();
    expect(parseSpriteAssetRequestUrl('pet-asset://sprites/unknown/idle_smile.png')).toBeNull();
  });

  it('serves streaming Range 206, full 200, and 416 responses with no-store cache headers', async () => {
    const { builtinDir } = createFixtureDirs();
    const webmPath = path.join(builtinDir, 'sprites', 'sample.webm');
    fs.writeFileSync(webmPath, '0123456789abcdef');

    const fullRes = createSpriteAssetResponse(
      webmPath,
      new Request('pet-asset://sprites/builtin/sample.webm')
    );
    expect(fullRes.status).toBe(200);
    expect(fullRes.headers.get('content-type')).toBe('video/webm');
    expect(fullRes.headers.get('accept-ranges')).toBe('bytes');
    expect(fullRes.headers.get('cache-control')).toContain('no-store');
    expect(await fullRes.text()).toBe('0123456789abcdef');

    const rangeRes = createSpriteAssetResponse(
      webmPath,
      new Request('pet-asset://sprites/builtin/sample.webm', {
        headers: { Range: 'bytes=4-9' }
      })
    );
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get('content-range')).toBe('bytes 4-9/16');
    expect(rangeRes.headers.get('content-length')).toBe('6');
    expect(await rangeRes.text()).toBe('456789');

    const invalidRangeRes = createSpriteAssetResponse(
      webmPath,
      new Request('pet-asset://sprites/builtin/sample.webm', {
        headers: { Range: 'bytes=99-120' }
      })
    );
    expect(invalidRangeRes.status).toBe(416);
  });

  it('debounces hot-replacement file changes and emits updated mtime URLs', async () => {
    const { builtinDir, customDir } = createFixtureDirs();
    fs.writeFileSync(path.join(builtinDir, 'sprites', 'idle_smile.webp'), 'builtin-webp');

    const loader = new AssetLoader({ builtinCharacterDir: builtinDir, customDir });
    const updates: PetAssetsUpdate[] = [];
    const dispose = loader.watchSprites(
      (update) => {
        updates.push(update);
      },
      { debounceMs: 80, retryEmptyMs: 80 }
    );

    try {
      const target = path.join(customDir, 'sprites', 'idle_smile.webm');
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
      expect(last.assets.idle_smile.primary.format).toBe('webm');
      expect(last.assets.idle_smile.primary.source).toBe('custom');
      expect(last.changedKeys).toContain('idle_smile');
    } finally {
      dispose();
    }
  });

  it('loads all 19 builtin animations and resolves pet-asset://animations URLs safely', () => {
    expect(
      parseAssetRequestUrl('pet-asset://animations/builtin/01_idle__stand_loop.webp?v=1')
    ).toEqual({
      collection: 'animations',
      source: 'builtin',
      fileName: '01_idle__stand_loop.webp'
    });
    expect(parseAssetRequestUrl('pet-asset://animations/builtin/..%2Fbad.webp')).toBeNull();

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
    expect(animations['01_idle__stand_loop'].primary.layout).toBe('contain-height');
    expect(animations['01_idle__stand_loop'].primary.format).toBe('webm');
    expect(animations['01_idle__stand_loop'].primary.url).toMatch(
      /^pet-asset:\/\/animations\/builtin\/01_idle__stand_loop\.webm\?v=\d+-\d+$/
    );
    expect(Object.values(animations).every((a) => a.primary.format === 'webm')).toBe(true);
  });
});
