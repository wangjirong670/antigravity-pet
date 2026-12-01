import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  compositeStatusBadgeBgra,
  getTrayBadgeColorForState,
  resolveAppIconPath,
  resolveIconsDir,
  resolveTrayIconPath,
  resolveWindowIconPath
} from '@main/app-icons';

const tempDirs: string[] = [];

function createTempIconDir(files: string[]): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agp-icons-'));
  tempDirs.push(dir);
  for (const file of files) {
    const target = path.join(dir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, 'stub');
  }
  return dir;
}

describe('app-icons', () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('prefers packaged resources/icons before dev build directory', () => {
    const root = createTempIconDir([
      'resources/icons/icon.ico',
      'build/icon.ico'
    ]);
    const resolved = resolveIconsDir({
      resourcesPath: path.join(root, 'resources'),
      mainDir: path.join(root, 'out', 'main'),
      cwd: root
    });
    expect(resolved).toBe(path.join(root, 'resources', 'icons'));
  });

  it('resolves repo build icons directory in development', () => {
    const repoBuild = resolveIconsDir({
      resourcesPath: '',
      mainDir: path.resolve(__dirname, '../out/main'),
      cwd: path.resolve(__dirname, '..')
    });
    expect(fs.existsSync(path.join(repoBuild, 'icon.ico'))).toBe(true);
    expect(fs.existsSync(path.join(repoBuild, 'icon.png'))).toBe(true);
    expect(fs.existsSync(path.join(repoBuild, 'icon-256.png'))).toBe(true);
    expect(fs.existsSync(path.join(repoBuild, 'icon-128.png'))).toBe(true);
  });

  it('selects platform-appropriate window, tray, and app icons', () => {
    const dir = createTempIconDir(['icon.ico', 'icon.png', 'icon-256.png', 'icon-128.png', 'icon-64.png']);

    expect(resolveWindowIconPath(dir, 'win32')).toBe(path.join(dir, 'icon.ico'));
    expect(resolveWindowIconPath(dir, 'darwin')).toBe(path.join(dir, 'icon-256.png'));
    expect(resolveWindowIconPath(dir, 'linux')).toBe(path.join(dir, 'icon-256.png'));

    expect(resolveTrayIconPath(dir, 'win32')).toBe(path.join(dir, 'icon-64.png'));
    expect(resolveTrayIconPath(dir, 'darwin')).toBe(path.join(dir, 'icon-64.png'));

    expect(resolveAppIconPath(dir)).toBe(path.join(dir, 'icon.png'));
  });

  it('returns null badge in idle/working states and alert colors for special states', () => {
    expect(getTrayBadgeColorForState('idle')).toBeNull();
    expect(getTrayBadgeColorForState('thinking')).toBeNull();
    expect(getTrayBadgeColorForState('waiting_user')).toEqual([250, 204, 21]);
    expect(getTrayBadgeColorForState('error')).toEqual([248, 113, 113]);
    expect(getTrayBadgeColorForState('celebrate')).toEqual([74, 222, 128]);
    expect(getTrayBadgeColorForState('sleep')).toEqual([148, 163, 184]);
  });

  it('composites a status badge in the bottom-right corner without mutating the source buffer', () => {
    const size = 32;
    const src = Buffer.alloc(size * size * 4, 0);
    const out = compositeStatusBadgeBgra(src, size, size, [250, 204, 21]);

    // Source remains untouched
    expect(src.every((b) => b === 0)).toBe(true);

    // Top-left remains transparent
    expect(out[3]).toBe(0);

    // Center of bottom-right badge has yellow BGRA pixel
    const outerRadius = size * 0.21;
    const cx = Math.round(size - outerRadius - Math.max(1, size * 0.02));
    const cy = cx;
    const idx = (cy * size + cx) * 4;
    expect(out[idx]).toBe(21); // B
    expect(out[idx + 1]).toBe(204); // G
    expect(out[idx + 2]).toBe(250); // R
    expect(out[idx + 3]).toBe(255); // A
  });
});
