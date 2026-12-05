const fs = require('node:fs');
const path = require('node:path');

const KEEP_LOCALES = new Set(['zh-CN.pak', 'en-US.pak']);

/**
 * Electron Builder afterPack hook: prune unused Chromium locale .pak files
 * to shave ~38 MB unpacked (~15 MB compressed) off Windows/Linux packages.
 */
exports.default = async function afterPack(context) {
  const localesDir = path.join(context.appOutDir, 'locales');
  if (!fs.existsSync(localesDir)) return;

  let removed = 0;
  let freedBytes = 0;
  for (const file of fs.readdirSync(localesDir)) {
    if (!file.endsWith('.pak') || KEEP_LOCALES.has(file)) continue;
    const fullPath = path.join(localesDir, file);
    try {
      const stat = fs.statSync(fullPath);
      if (stat.isFile()) {
        fs.unlinkSync(fullPath);
        removed += 1;
        freedBytes += stat.size;
      }
    } catch {
      // ignore non-critical cleanup error
    }
  }

  console.log(
    `[afterPack] Pruned ${removed} unused Chromium locale pack(s), saved ${(freedBytes / (1024 * 1024)).toFixed(2)} MB unpacked`
  );
};
