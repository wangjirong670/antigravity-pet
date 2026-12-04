import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ConfigStore } from '@main/config-store';

const tempDirs: string[] = [];

function createTempConfigPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'antigravity-pet-config-'));
  tempDirs.push(dir);
  return path.join(dir, 'config.json');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('ConfigStore backward compatibility & displayPositions', () => {
  it('loads legacy config.json containing removed gravityEnabled without error and preserves displayPositions', () => {
    const filePath = createTempConfigPath();
    fs.writeFileSync(
      filePath,
      JSON.stringify({
        schemaVersion: 1,
        userRef: '荣影',
        sizePreset: 'large',
        scale: 1.25,
        gravityEnabled: true,
        displayPositions: {
          '101': { x: 420, y: 120 },
          '202': { x: -800, y: 310 }
        }
      }),
      'utf8'
    );

    const store = new ConfigStore(filePath);
    const loaded = store.get();

    expect(loaded.userRef).toBe('荣影');
    expect(loaded.sizePreset).toBe('large');
    expect(loaded.scale).toBe(1.25);
    expect(loaded.displayPositions).toEqual({
      '101': { x: 420, y: 120 },
      '202': { x: -800, y: 310 }
    });
    expect('gravityEnabled' in loaded).toBe(false);

    // Updating a display position merges cleanly and strips obsolete fields on disk
    const updated = store.update({
      displayPositions: { '101': { x: 640, y: 95 } }
    });
    expect(updated.displayPositions).toEqual({
      '101': { x: 640, y: 95 },
      '202': { x: -800, y: 310 }
    });

    const persisted = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown>;
    expect('gravityEnabled' in persisted).toBe(false);
  });
});
