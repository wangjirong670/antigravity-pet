import fs from 'node:fs';
import path from 'node:path';
import type { PersonaData, SpriteManifest } from '@shared/types';

export interface AssetLoaderOptions {
  builtinCharacterDir?: string;
  customDir?: string;
}

export function resolveBuiltinCharacterDir(): string {
  const candidates: string[] = [];
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'character'));
  }
  candidates.push(path.resolve(__dirname, '../../character'));
  candidates.push(path.resolve(process.cwd(), 'character'));

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'persona.json')) || fs.existsSync(path.join(dir, 'sprites', 'manifest.json'))) {
      return dir;
    }
  }
  return candidates[candidates.length - 1];
}

export class AssetLoader {
  readonly builtinDir: string;
  readonly customDir?: string;

  constructor(options: AssetLoaderOptions = {}) {
    this.builtinDir = options.builtinCharacterDir
      ? path.resolve(options.builtinCharacterDir)
      : resolveBuiltinCharacterDir();
    this.customDir = options.customDir ? path.resolve(options.customDir) : undefined;
  }

  loadPersona(): PersonaData {
    if (this.customDir) {
      const customPath = path.join(this.customDir, 'persona.json');
      if (fs.existsSync(customPath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(customPath, 'utf8')) as PersonaData;
          if (parsed && parsed.meta && parsed.lines) {
            return parsed;
          }
        } catch {
          // fallback to builtin persona
        }
      }
    }

    const builtinPath = path.join(this.builtinDir, 'persona.json');
    return JSON.parse(fs.readFileSync(builtinPath, 'utf8')) as PersonaData;
  }

  loadManifest(): SpriteManifest {
    if (this.customDir) {
      const customPath = path.join(this.customDir, 'sprites', 'manifest.json');
      if (fs.existsSync(customPath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(customPath, 'utf8')) as SpriteManifest;
          if (parsed && parsed.sprites && parsed.poses) {
            return parsed;
          }
        } catch {
          // fallback to builtin manifest
        }
      }
    }

    const builtinPath = path.join(this.builtinDir, 'sprites', 'manifest.json');
    return JSON.parse(fs.readFileSync(builtinPath, 'utf8')) as SpriteManifest;
  }

  resolveSpritePath(fileName: string): string | null {
    const safeName = path.basename(fileName);
    if (!safeName || safeName !== fileName) {
      return null;
    }

    if (this.customDir) {
      const customFile = path.join(this.customDir, 'sprites', safeName);
      if (fs.existsSync(customFile)) {
        return customFile;
      }
    }

    const builtinFile = path.join(this.builtinDir, 'sprites', safeName);
    if (fs.existsSync(builtinFile)) {
      return builtinFile;
    }

    return null;
  }
}
