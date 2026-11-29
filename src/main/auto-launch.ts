import { execFileSync } from 'node:child_process';
import { app } from 'electron';

const WINDOWS_RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const LEGACY_ELECTRON_VALUE = 'electron.app.Electron';

function removeLegacyElectronStartup(): void {
  let command = '';
  try {
    command = execFileSync('reg.exe', ['query', WINDOWS_RUN_KEY, '/v', LEGACY_ELECTRON_VALUE], {
      encoding: 'utf8'
    });
  } catch {
    return;
  }

  if (!/[\\/]node_modules[\\/]electron[\\/]dist[\\/]electron\.exe/i.test(command)) {
    return;
  }
  try {
    execFileSync('reg.exe', ['delete', WINDOWS_RUN_KEY, '/v', LEGACY_ELECTRON_VALUE, '/f']);
  } catch {
    console.warn('[AutoLaunch] Failed to remove legacy Electron startup entry');
  }
}

export function syncAutoLaunch(enabled: boolean): void {
  if (!app.isPackaged) {
    return;
  }

  if (process.platform === 'win32') {
    removeLegacyElectronStartup();
  }

  app.setLoginItemSettings({
    openAtLogin: enabled,
    ...(process.platform === 'win32' ? { path: process.execPath, args: [] } : {})
  });
}
