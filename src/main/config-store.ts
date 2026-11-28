import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_APP_CONFIG } from '@shared/constants';
import type { AppConfig, SizePreset } from '@shared/types';

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.min(max, Math.max(min, val));
}

function sanitizeConfig(raw: unknown): AppConfig {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const def = DEFAULT_APP_CONFIG;

  const sizePreset: SizePreset =
    input.sizePreset === 'small' || input.sizePreset === 'medium' || input.sizePreset === 'large'
      ? input.sizePreset
      : def.sizePreset;

  const pretoolDecision =
    input.pretoolDecision === 'allow' || input.pretoolDecision === 'empty'
      ? input.pretoolDecision
      : def.pretoolDecision;

  const userRef =
    typeof input.userRef === 'string' && input.userRef.trim().length > 0
      ? input.userRef.trim().slice(0, 24)
      : def.userRef;

  const displayPositions: Record<string, { x: number; y: number }> = {};
  if (input.displayPositions && typeof input.displayPositions === 'object' && !Array.isArray(input.displayPositions)) {
    for (const [key, pos] of Object.entries(input.displayPositions as Record<string, unknown>)) {
      if (
        pos &&
        typeof pos === 'object' &&
        typeof (pos as { x?: unknown }).x === 'number' &&
        typeof (pos as { y?: unknown }).y === 'number' &&
        Number.isFinite((pos as { x: number }).x) &&
        Number.isFinite((pos as { y: number }).y)
      ) {
        displayPositions[key] = {
          x: Math.round((pos as { x: number }).x),
          y: Math.round((pos as { y: number }).y)
        };
      }
    }
  }

  return {
    schemaVersion: def.schemaVersion,
    userRef,
    port: Math.round(clampNumber(input.port, 1024, 65535, def.port)),
    sizePreset,
    scale: clampNumber(input.scale, 0.5, 2.5, def.scale),
    gravityEnabled: typeof input.gravityEnabled === 'boolean' ? input.gravityEnabled : def.gravityEnabled,
    doNotDisturb: typeof input.doNotDisturb === 'boolean' ? input.doNotDisturb : def.doNotDisturb,
    streamSafeMode: typeof input.streamSafeMode === 'boolean' ? input.streamSafeMode : def.streamSafeMode,
    waitingMaybeTimeoutMs: Math.round(
      clampNumber(input.waitingMaybeTimeoutMs, 3000, 120_000, def.waitingMaybeTimeoutMs)
    ),
    sleepAfterMs: Math.round(clampNumber(input.sleepAfterMs, 30_000, 3_600_000, def.sleepAfterMs)),
    autoLaunch: typeof input.autoLaunch === 'boolean' ? input.autoLaunch : def.autoLaunch,
    pretoolDecision,
    displayPositions
  };
}

export class ConfigStore {
  readonly filePath: string;
  private current: AppConfig;

  constructor(filePath: string) {
    this.filePath = path.resolve(filePath);
    this.current = this.loadFromDisk();
  }

  get(): AppConfig {
    return {
      ...this.current,
      displayPositions: { ...this.current.displayPositions }
    };
  }

  update(patch: Partial<AppConfig>): AppConfig {
    const merged = {
      ...this.current,
      ...patch,
      displayPositions: patch.displayPositions
        ? { ...this.current.displayPositions, ...patch.displayPositions }
        : this.current.displayPositions
    };
    this.current = sanitizeConfig(merged);
    this.writeAtomic(this.current);
    return this.get();
  }

  reset(): AppConfig {
    this.current = sanitizeConfig(DEFAULT_APP_CONFIG);
    this.writeAtomic(this.current);
    return this.get();
  }

  private loadFromDisk(): AppConfig {
    if (!fs.existsSync(this.filePath)) {
      const initial = sanitizeConfig(DEFAULT_APP_CONFIG);
      this.writeAtomic(initial);
      return initial;
    }

    try {
      const rawText = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(rawText);
      const clean = sanitizeConfig(parsed);
      return clean;
    } catch {
      const backupPath = `${this.filePath}.bak.${Date.now()}`;
      try {
        fs.copyFileSync(this.filePath, backupPath);
      } catch {
        // ignore backup error
      }
      const fallback = sanitizeConfig(DEFAULT_APP_CONFIG);
      this.writeAtomic(fallback);
      return fallback;
    }
  }

  private writeAtomic(config: AppConfig): void {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }
}
