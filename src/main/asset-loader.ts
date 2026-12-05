import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type {
  AnimationAssetFormat,
  AnimationAssetSource,
  AnimationManifest,
  PersonaData,
  PetAssetsUpdate,
  ResolvedAnimationAsset
} from '@shared/types';

export interface AssetLoaderOptions {
  builtinCharacterDir?: string;
  customDir?: string;
}

export interface AnimationWatchOptions {
  debounceMs?: number;
  retryEmptyMs?: number;
  ensureCustomDir?: boolean;
}

interface ScannedAnimationFile {
  stem: string;
  file: string;
  format: AnimationAssetFormat;
  source: AnimationAssetSource;
  mtimeMs: number;
  size: number;
}

export function getAnimationFormat(fileName: string): AnimationAssetFormat | null {
  const ext = path.extname(fileName).toLowerCase().replace(/^\./, '');
  return ext === 'webm' ? 'webm' : null;
}

export function getAssetMimeType(filePath: string): string {
  return getAnimationFormat(filePath) === 'webm' ? 'video/webm' : 'application/octet-stream';
}

export function buildAnimationAssetUrl(
  source: AnimationAssetSource,
  fileName: string,
  mtimeMs: number,
  size?: number
): string {
  const version = size !== undefined ? `${Math.round(mtimeMs)}-${size}` : `${Math.round(mtimeMs)}`;
  return `pet-asset://animations/${source}/${encodeURIComponent(fileName)}?v=${version}`;
}

export function parseAssetRequestUrl(
  rawUrl: string
): { collection: 'animations'; source?: AnimationAssetSource; fileName: string } | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'pet-asset:' || parsed.hostname !== 'animations') return null;

    const rawSegments = parsed.pathname.split('/').filter(Boolean);
    if (rawSegments.length === 0) return null;

    const decoded = rawSegments.map((seg) => decodeURIComponent(seg));
    for (const seg of decoded) {
      if (!seg || seg === '.' || seg === '..' || seg.includes('/') || seg.includes('\\')) {
        return null;
      }
    }

    if (decoded.length === 1) {
      return { collection: 'animations', fileName: decoded[0] };
    }
    if (decoded.length === 2 && (decoded[0] === 'custom' || decoded[0] === 'builtin')) {
      return { collection: 'animations', source: decoded[0], fileName: decoded[1] };
    }
    return null;
  } catch {
    return null;
  }
}

export function createAssetResponse(filePath: string, request: Request): Response {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
    if (!stat.isFile()) {
      return new Response('Not Found', { status: 404 });
    }
  } catch {
    return new Response('Not Found', { status: 404 });
  }

  const totalSize = stat.size;
  const contentType = getAssetMimeType(filePath);
  const baseHeaders: Record<string, string> = {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    Pragma: 'no-cache'
  };

  if (totalSize === 0) {
    return new Response(null, {
      status: 200,
      headers: { ...baseHeaders, 'Content-Length': '0' }
    });
  }

  const rangeHeader = request.headers.get('range');
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
    if (!match || (!match[1] && !match[2])) {
      return new Response('Range Not Satisfiable', {
        status: 416,
        headers: { ...baseHeaders, 'Content-Range': `bytes */${totalSize}` }
      });
    }

    let start: number;
    let end: number;
    if (!match[1] && match[2]) {
      const suffixLen = Number.parseInt(match[2], 10);
      if (!Number.isFinite(suffixLen) || suffixLen <= 0) {
        return new Response('Range Not Satisfiable', {
          status: 416,
          headers: { ...baseHeaders, 'Content-Range': `bytes */${totalSize}` }
        });
      }
      start = Math.max(0, totalSize - suffixLen);
      end = totalSize - 1;
    } else {
      start = Number.parseInt(match[1], 10);
      end = match[2] ? Math.min(totalSize - 1, Number.parseInt(match[2], 10)) : totalSize - 1;
    }

    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= totalSize) {
      return new Response('Range Not Satisfiable', {
        status: 416,
        headers: { ...baseHeaders, 'Content-Range': `bytes */${totalSize}` }
      });
    }

    const chunkSize = end - start + 1;
    const headers = {
      ...baseHeaders,
      'Content-Range': `bytes ${start}-${end}/${totalSize}`,
      'Content-Length': String(chunkSize)
    };
    if (request.method === 'HEAD') {
      return new Response(null, { status: 206, headers });
    }
    const stream = fs.createReadStream(filePath, { start, end });
    return new Response(Readable.toWeb(stream) as ReadableStream, { status: 206, headers });
  }

  const headers = {
    ...baseHeaders,
    'Content-Length': String(totalSize)
  };
  if (request.method === 'HEAD') {
    return new Response(null, { status: 200, headers });
  }
  const stream = fs.createReadStream(filePath);
  return new Response(Readable.toWeb(stream) as ReadableStream, { status: 200, headers });
}

export function resolveBuiltinCharacterDir(): string {
  const candidates: string[] = [];
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'character'));
  }
  candidates.push(path.resolve(__dirname, '../../character'));
  candidates.push(path.resolve(process.cwd(), 'character'));

  for (const dir of candidates) {
    if (
      fs.existsSync(path.join(dir, 'persona.json')) ||
      fs.existsSync(path.join(dir, 'animations', 'manifest.json'))
    ) {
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

  get builtinAnimationsDir(): string {
    return path.join(this.builtinDir, 'animations');
  }

  get customAnimationsDir(): string | undefined {
    return this.customDir ? path.join(this.customDir, 'animations') : undefined;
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

  loadAnimationManifest(): AnimationManifest | null {
    if (this.customAnimationsDir) {
      const customPath = path.join(this.customAnimationsDir, 'manifest.json');
      if (fs.existsSync(customPath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(customPath, 'utf8')) as AnimationManifest;
          if (parsed && Array.isArray(parsed.animations) && parsed.canvas) {
            return parsed;
          }
        } catch {
          // fallback to builtin animation manifest
        }
      }
    }

    const builtinPath = path.join(this.builtinAnimationsDir, 'manifest.json');
    if (!fs.existsSync(builtinPath)) {
      return null;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(builtinPath, 'utf8')) as AnimationManifest;
      if (parsed && Array.isArray(parsed.animations) && parsed.canvas) {
        return parsed;
      }
    } catch {
      return null;
    }
    return null;
  }

  resolveAnimationPath(fileName: string, source?: AnimationAssetSource): string | null {
    const safeName = path.basename(fileName);
    if (!safeName || safeName !== fileName || safeName === '.' || safeName === '..') {
      return null;
    }

    if (source === 'custom') {
      if (!this.customAnimationsDir) return null;
      const customFile = path.join(this.customAnimationsDir, safeName);
      return fs.existsSync(customFile) ? customFile : null;
    }

    if (source === 'builtin') {
      const builtinFile = path.join(this.builtinAnimationsDir, safeName);
      return fs.existsSync(builtinFile) ? builtinFile : null;
    }

    if (this.customAnimationsDir) {
      const customFile = path.join(this.customAnimationsDir, safeName);
      if (fs.existsSync(customFile)) {
        return customFile;
      }
    }

    const builtinFile = path.join(this.builtinAnimationsDir, safeName);
    return fs.existsSync(builtinFile) ? builtinFile : null;
  }

  private scanAnimationsDirectory(
    dir: string | undefined,
    source: AnimationAssetSource
  ): {
    byStem: Map<string, ScannedAnimationFile>;
    byFile: Map<string, ScannedAnimationFile>;
    hasEmptyFiles: boolean;
  } {
    const byStem = new Map<string, ScannedAnimationFile>();
    const byFile = new Map<string, ScannedAnimationFile>();
    let hasEmptyFiles = false;

    if (!dir || !fs.existsSync(dir)) {
      return { byStem, byFile, hasEmptyFiles };
    }

    let entries: string[];
    try {
      entries = fs.readdirSync(dir);
    } catch {
      return { byStem, byFile, hasEmptyFiles };
    }

    for (const file of entries) {
      if (!file || file.startsWith('_') || file.startsWith('.')) continue;
      const format = getAnimationFormat(file);
      if (!format) continue;

      const fullPath = path.join(dir, file);
      let stat: fs.Stats;
      try {
        stat = fs.statSync(fullPath);
      } catch {
        continue;
      }
      if (!stat.isFile()) continue;
      if (stat.size <= 0) {
        hasEmptyFiles = true;
        continue;
      }

      const stem = path.basename(file, path.extname(file));
      const scanned: ScannedAnimationFile = {
        stem,
        file,
        format,
        source,
        mtimeMs: Math.round(stat.mtimeMs),
        size: stat.size
      };
      byFile.set(file, scanned);
      byStem.set(stem, scanned);
    }

    return { byStem, byFile, hasEmptyFiles };
  }

  resolveAllAnimations(animManifest = this.loadAnimationManifest()): {
    animations: Record<string, ResolvedAnimationAsset>;
    hasEmptyFiles: boolean;
  } {
    const customScan = this.scanAnimationsDirectory(this.customAnimationsDir, 'custom');
    const builtinScan = this.scanAnimationsDirectory(this.builtinAnimationsDir, 'builtin');

    const keys = new Set<string>([
      ...(animManifest ? animManifest.animations.map((a) => a.name) : []),
      ...customScan.byStem.keys(),
      ...builtinScan.byStem.keys()
    ]);

    const animations: Record<string, ResolvedAnimationAsset> = {};

    for (const key of keys) {
      const meta = animManifest?.animations.find((a) => a.name === key);
      const candidates: ResolvedAnimationAsset['primary'][] = [];
      const seen = new Set<string>();

      const pushScanned = (scanned: ScannedAnimationFile | undefined) => {
        if (!scanned) return;
        const id = `${scanned.source}:${scanned.file}`;
        if (seen.has(id)) return;
        seen.add(id);
        candidates.push({
          file: scanned.file,
          format: scanned.format,
          source: scanned.source,
          mtimeMs: scanned.mtimeMs,
          url: buildAnimationAssetUrl(scanned.source, scanned.file, scanned.mtimeMs, scanned.size)
        });
      };

      pushScanned(customScan.byStem.get(key));
      if (meta?.file) {
        pushScanned(customScan.byFile.get(path.basename(meta.file)));
      }
      pushScanned(builtinScan.byStem.get(key));
      if (meta?.file) {
        pushScanned(builtinScan.byFile.get(path.basename(meta.file)));
      }

      if (candidates.length > 0) {
        animations[key] = {
          key,
          primary: candidates[0],
          fallbacks: candidates.slice(1)
        };
      }
    }

    return {
      animations,
      hasEmptyFiles: customScan.hasEmptyFiles || builtinScan.hasEmptyFiles
    };
  }

  watchAnimations(
    onChange: (update: PetAssetsUpdate) => void,
    options: AnimationWatchOptions = {}
  ): () => void {
    const debounceMs = options.debounceMs ?? 150;
    const retryEmptyMs = options.retryEmptyMs ?? 200;
    const ensureCustomDir = options.ensureCustomDir ?? true;

    const dirsToWatch: string[] = [];
    if (fs.existsSync(this.builtinAnimationsDir)) {
      dirsToWatch.push(this.builtinAnimationsDir);
    }
    if (this.customAnimationsDir) {
      if (ensureCustomDir && !fs.existsSync(this.customAnimationsDir)) {
        try {
          fs.mkdirSync(this.customAnimationsDir, { recursive: true });
        } catch {
          // ignore if custom dir cannot be created
        }
      }
      if (fs.existsSync(this.customAnimationsDir)) {
        dirsToWatch.push(this.customAnimationsDir);
      }
    }

    let disposed = false;
    let revision = 1;
    let debounceTimer: NodeJS.Timeout | null = null;
    let emptyRetryTimer: NodeJS.Timeout | null = null;
    const pendingKeys = new Set<string>();
    let fullRefreshPending = false;

    const buildSignature = (
      animationManifest: AnimationManifest | null,
      animations: Record<string, ResolvedAnimationAsset>
    ): { manifestSig: string; animSigs: Map<string, string> } => {
      const animSigs = new Map<string, string>();
      for (const [key, item] of Object.entries(animations)) {
        const urls = [item.primary.url, ...item.fallbacks.map((f) => f.url)].join('|');
        animSigs.set(key, urls);
      }
      return {
        manifestSig: JSON.stringify(animationManifest),
        animSigs
      };
    };

    let lastAnimManifest = this.loadAnimationManifest();
    let lastAnimations = this.resolveAllAnimations(lastAnimManifest).animations;
    let lastSig = buildSignature(lastAnimManifest, lastAnimations);

    const flush = () => {
      debounceTimer = null;
      if (disposed) return;

      const forceFull = fullRefreshPending;
      const hintKeys = new Set(pendingKeys);
      pendingKeys.clear();
      fullRefreshPending = false;

      const nextAnimManifest = this.loadAnimationManifest();
      const { animations: nextAnimations, hasEmptyFiles } = this.resolveAllAnimations(nextAnimManifest);
      const nextSig = buildSignature(nextAnimManifest, nextAnimations);

      const manifestChanged = nextSig.manifestSig !== lastSig.manifestSig;
      const changedKeys: string[] = [];
      const allKeys = new Set([...lastSig.animSigs.keys(), ...nextSig.animSigs.keys()]);
      for (const key of allKeys) {
        if (lastSig.animSigs.get(key) !== nextSig.animSigs.get(key)) {
          changedKeys.push(key);
        }
      }

      if (manifestChanged || changedKeys.length > 0) {
        revision += 1;
        lastAnimManifest = nextAnimManifest;
        lastAnimations = nextAnimations;
        lastSig = nextSig;

        const reportedKeys =
          manifestChanged || forceFull
            ? undefined
            : Array.from(
                new Set(
                  [...changedKeys, ...hintKeys].filter((k) => nextAnimations[k] || changedKeys.includes(k))
                )
              );

        onChange({
          animationManifest: nextAnimManifest,
          animations: nextAnimations,
          ...(reportedKeys && reportedKeys.length > 0 ? { changedKeys: reportedKeys } : {}),
          revision
        });
      }

      if (hasEmptyFiles && !emptyRetryTimer) {
        emptyRetryTimer = setTimeout(() => {
          emptyRetryTimer = null;
          flush();
        }, retryEmptyMs);
      }
    };

    const scheduleFlush = (fileName: string | Buffer | null) => {
      if (disposed) return;
      const name = fileName ? String(fileName) : '';
      if (!name) {
        fullRefreshPending = true;
      } else {
        const base = path.basename(name);
        if (base.toLowerCase() === 'manifest.json') {
          fullRefreshPending = true;
        } else {
          const fmt = getAnimationFormat(base);
          if (!fmt) return;
          pendingKeys.add(path.basename(base, path.extname(base)));
        }
      }

      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(flush, debounceMs);
    };

    const watchers: fs.FSWatcher[] = [];
    for (const dir of dirsToWatch) {
      try {
        const watcher = fs.watch(dir, { persistent: false }, (_eventType, fileName) => {
          scheduleFlush(fileName);
        });
        watcher.on('error', () => {
          // ignore transient watcher errors on Windows directory updates
        });
        watchers.push(watcher);
      } catch {
        // ignore unwatched directory
      }
    }

    return () => {
      disposed = true;
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      if (emptyRetryTimer) {
        clearTimeout(emptyRetryTimer);
        emptyRetryTimer = null;
      }
      for (const watcher of watchers) {
        try {
          watcher.close();
        } catch {
          // ignore close error
        }
      }
    };
  }
}
