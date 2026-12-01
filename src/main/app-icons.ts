import fs from 'node:fs';
import path from 'node:path';
import type { PetVisualSnapshot } from '@shared/types';

export interface ResolveIconsDirOptions {
  resourcesPath?: string;
  mainDir?: string;
  cwd?: string;
}

const ICON_CANDIDATES = ['icon.ico', 'icon-256.png', 'icon.png', 'icon-128.png', 'icon-64.png'];

export function resolveIconsDir(options: ResolveIconsDirOptions = {}): string {
  const resourcesPath = options.resourcesPath ?? process.resourcesPath;
  const mainDir = options.mainDir ?? __dirname;
  const cwd = options.cwd ?? process.cwd();

  const candidates: string[] = [];
  if (resourcesPath) {
    candidates.push(path.join(resourcesPath, 'icons'));
  }
  candidates.push(path.resolve(mainDir, '../../build'));
  candidates.push(path.resolve(cwd, 'build'));

  for (const dir of candidates) {
    if (ICON_CANDIDATES.some((file) => fs.existsSync(path.join(dir, file)))) {
      return dir;
    }
  }
  return candidates[candidates.length - 1];
}

export function resolveWindowIconPath(
  iconsDir: string,
  platform: NodeJS.Platform = process.platform
): string | null {
  const order =
    platform === 'win32'
      ? ['icon.ico', 'icon-256.png', 'icon.png', 'icon-128.png']
      : ['icon-256.png', 'icon.png', 'icon-128.png', 'icon.ico'];

  for (const file of order) {
    const candidate = path.join(iconsDir, file);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function resolveTrayIconPath(
  iconsDir: string,
  platform: NodeJS.Platform = process.platform
): string | null {
  const order =
    platform === 'darwin'
      ? ['icon-64.png', 'icon-128.png', 'icon-256.png', 'icon.png']
      : ['icon-64.png', 'icon-128.png', 'icon-256.png', 'icon.ico', 'icon.png'];

  for (const file of order) {
    const candidate = path.join(iconsDir, file);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function resolveAppIconPath(iconsDir: string): string | null {
  for (const file of ['icon.png', 'icon-256.png', 'icon-128.png', 'icon.ico']) {
    const candidate = path.join(iconsDir, file);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function getTrayBadgeColorForState(
  state: PetVisualSnapshot['state']
): [number, number, number] | null {
  if (state === 'waiting_user' || state === 'waiting_user_maybe') return [250, 204, 21];
  if (state === 'error') return [248, 113, 113];
  if (state === 'celebrate' || state === 'celebrate_big') return [74, 222, 128];
  if (state === 'sleep') return [148, 163, 184];
  return null;
}

/**
 * Composites a circular status badge onto the bottom-right corner of a BGRA bitmap buffer.
 */
export function compositeStatusBadgeBgra(
  sourceBgra: Buffer,
  width: number,
  height: number,
  badgeRgb: [number, number, number]
): Buffer {
  const out = Buffer.from(sourceBgra);
  if (width <= 0 || height <= 0 || out.length < width * height * 4) {
    return out;
  }

  const minSide = Math.min(width, height);
  const outerRadius = Math.max(4, minSide * 0.21);
  const innerRadius = Math.max(2.5, outerRadius * 0.68);
  const cx = width - outerRadius - Math.max(1, minSide * 0.02);
  const cy = height - outerRadius - Math.max(1, minSide * 0.02);

  const [r, g, b] = badgeRgb;
  // Dark ring matching the icon's night-sky palette
  const ringR = 11;
  const ringG = 16;
  const ringB = 34;

  const minX = Math.max(0, Math.floor(cx - outerRadius - 1));
  const maxX = Math.min(width - 1, Math.ceil(cx + outerRadius + 1));
  const minY = Math.max(0, Math.floor(cy - outerRadius - 1));
  const maxY = Math.min(height - 1, Math.ceil(cy + outerRadius + 1));

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const dist = Math.hypot(x - cx, y - cy);
      if (dist > outerRadius + 0.75) continue;

      const idx = (y * width + x) * 4;
      const outerAlpha = Math.max(0, Math.min(1, outerRadius + 0.5 - dist));
      const innerBlend = Math.max(0, Math.min(1, innerRadius + 0.5 - dist));

      const srcR = Math.round(ringR * (1 - innerBlend) + r * innerBlend);
      const srcG = Math.round(ringG * (1 - innerBlend) + g * innerBlend);
      const srcB = Math.round(ringB * (1 - innerBlend) + b * innerBlend);

      const dstB = out[idx];
      const dstG = out[idx + 1];
      const dstR = out[idx + 2];
      const dstA = out[idx + 3];

      out[idx] = Math.round(srcB * outerAlpha + dstB * (1 - outerAlpha));
      out[idx + 1] = Math.round(srcG * outerAlpha + dstG * (1 - outerAlpha));
      out[idx + 2] = Math.round(srcR * outerAlpha + dstR * (1 - outerAlpha));
      out[idx + 3] = Math.min(255, Math.round(outerAlpha * 255 + dstA * (1 - outerAlpha)));
    }
  }

  return out;
}
